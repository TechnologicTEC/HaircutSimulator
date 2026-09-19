# Studio spike Space. Measurement only — not the Studio server.
#
# One model per Space, chosen by the MODEL variable, because a free account may host two
# ZeroGPU Spaces and each candidate should be timed without the other's weights resident.
#
#   MODEL=qwen   Qwen-Image-Edit-2511 + Lightning 8-step LoRA   (Apache-2.0)
#   MODEL=klein  FLUX.2-klein-4B, distilled 4-step              (Apache-2.0)
#
# Nothing is written to disk by this file. Gradio's upload cache is pruned by delete_cache.
#
# Every generate call reports where its server-side time went: the scheduler round trip, the
# weight move onto the granted GPU (only when a new worker was forked), and the pipeline.

import os
import time

import gradio as gr
import spaces
import torch
from PIL import Image

MODEL = os.environ.get("MODEL", "klein")
DTYPE = torch.bfloat16
BOOT_T0 = time.time()

# --- timing hooks into the ZeroGPU runtime (spaces package internals; spike only) ---------------
_T = {}
try:
    import spaces.zero.client as _zclient
    import spaces.zero.torch.patching as _zpatch

    _schedule = _zclient.schedule

    def _timed_schedule(*a, **k):
        t = time.time()
        r = _schedule(*a, **k)
        _T["schedule_s"] = time.time() - t
        _T["worker_reusable"] = bool(getattr(r, "idle", False))
        return r

    _zclient.schedule = _timed_schedule

    _pack_to_cuda = _zpatch.pack_to_cuda

    def _timed_pack(*a, **k):
        # Runs in the forked GPU worker, before the decorated function; the function reads it.
        t = time.time()
        r = _pack_to_cuda(*a, **k)
        _T["move_start"], _T["move_end"] = t, time.time()
        return r

    _zpatch.pack_to_cuda = _timed_pack
    HOOKS = True
except Exception as e:  # not on ZeroGPU, or internals moved
    HOOKS = f"no hooks: {e}"
# ------------------------------------------------------------------------------------------------

if MODEL == "qwen":
    from diffusers import QwenImageEditPlusPipeline

    pipe = QwenImageEditPlusPipeline.from_pretrained("Qwen/Qwen-Image-Edit-2511", torch_dtype=DTYPE)
    pipe.load_lora_weights(
        "lightx2v/Qwen-Image-Edit-2511-Lightning",
        weight_name="Qwen-Image-Edit-2511-Lightning-8steps-V1.0-bf16.safetensors",
    )
    pipe.fuse_lora()
    pipe.unload_lora_weights()
    DEFAULT_STEPS = 8
elif MODEL == "klein":
    from diffusers import Flux2KleinPipeline

    pipe = Flux2KleinPipeline.from_pretrained("black-forest-labs/FLUX.2-klein-4B", torch_dtype=DTYPE)
    DEFAULT_STEPS = 4
else:
    raise ValueError(f"unknown MODEL {MODEL}")

pipe.to("cuda")
BOOT_SECONDS = time.time() - BOOT_T0
# GPU_SIZE unset leaves the runtime's own choice (which should step up to xlarge above 42 GiB).
GPU_SIZE = os.environ.get("GPU_SIZE") or None
print(f"spike: hooks={HOOKS}, GPU_SIZE={GPU_SIZE}, boot {BOOT_SECONDS:.1f}s", flush=True)


def _duration(image, prompt, seed, steps, size):
    # Declared duration is checked against the caller's remaining quota before the GPU is
    # granted, so it is kept close to measured runtime rather than generous.
    return int(os.environ.get("GPU_DURATION", "60"))


@spaces.GPU(duration=_duration, size=GPU_SIZE)
def _generate_gpu(image: Image.Image, prompt: str, seed: int, steps: int, size: int):
    t_enter = time.time()
    torch.cuda.reset_peak_memory_stats()
    steps = int(steps) or DEFAULT_STEPS
    image = image.convert("RGB").resize((int(size), int(size)), Image.Resampling.LANCZOS)
    g = torch.Generator(device="cuda").manual_seed(int(seed))
    t_pipe = time.time()
    if MODEL == "qwen":
        out = pipe(
            image=[image], prompt=prompt, negative_prompt=" ", num_inference_steps=steps,
            true_cfg_scale=1.0, generator=g, height=int(size), width=int(size),
        ).images[0]
    else:
        out = pipe(
            image=[image], prompt=prompt, num_inference_steps=steps, guidance_scale=1.0,
            generator=g, height=int(size), width=int(size),
        ).images[0]
    torch.cuda.synchronize()
    t_exit = time.time()
    return out, {
        "model": MODEL,
        "steps": steps,
        "size": int(size),
        "gpu_fn_seconds": round(t_exit - t_enter, 3),
        "pipeline_s": round(t_exit - t_pipe, 3),
        "t_enter": t_enter,
        "t_exit": t_exit,
        "move_start": _T.get("move_start"),
        "move_end": _T.get("move_end"),
        "peak_vram_gb": round(torch.cuda.max_memory_allocated() / 1e9, 2),
        "device": torch.cuda.get_device_name(0),
        "device_total_gb": round(torch.cuda.get_device_properties(0).total_memory / 1e9, 1),
        "boot_seconds": round(BOOT_SECONDS, 1),
        "gpu_size_requested": GPU_SIZE,
    }


def generate(image: Image.Image, prompt: str, seed: int, steps: int, size: int):
    # Plain (CPU) handler around the GPU call, so the time before the GPU function starts and
    # after it returns can be measured on the server's own clock.
    _T.clear()
    t_handler = time.time()
    out, s = _generate_gpu(image, prompt, seed, steps, size)
    t_back = time.time()
    moved = s["move_start"] is not None and s["move_start"] >= t_handler
    s.update(
        handler_s=round(t_back - t_handler, 3),
        schedule_s=round(_T.get("schedule_s", float("nan")), 3),
        worker_reusable=_T.get("worker_reusable"),
        weights_moved=moved,
        move_s=round(s["move_end"] - s["move_start"], 3) if moved else 0.0,
        # handler start -> GPU function entry, minus the scheduler call and the weight move
        dispatch_other_s=round(s["t_enter"] - t_handler - _T.get("schedule_s", 0)
                               - ((s["move_end"] - s["move_start"]) if moved else 0), 3),
        # GPU function exit -> handler has the result back (pickling the image across processes)
        return_s=round(t_back - s["t_exit"], 3),
        input_px=list(image.size),
    )
    for k in ("t_enter", "t_exit", "move_start", "move_end"):
        s.pop(k)
    return out, s


@spaces.GPU(duration=lambda seconds: int(seconds), size=GPU_SIZE)
def probe_quota(seconds: int):
    # Called with a declared duration above the caller's remaining quota, it is refused before a
    # GPU is granted and the refusal states the seconds left. Too high and it is refused as an
    # "illegal duration" instead, with no numbers; if granted, it costs only its own runtime.
    return "granted"


def quota_identity(request: gr.Request):
    # CPU only, spends no GPU quota. Reports whose ZeroGPU quota a call from this caller would use:
    # the runtime bills the identity in the X-IP-Token JWT that Hugging Face's front end attaches.
    # IP addresses in the payload are masked; nothing is stored.
    tok = request.headers.get("x-ip-token")
    if tok is None:
        return {"x_ip_token": None}
    try:
        from spaces.zero.utils import jwt_payload
        payload = jwt_payload(tok)
    except Exception as e:
        return {"x_ip_token": "present", "decode_error": str(e)}
    masked = {k: ("<masked>" if "ip" in k.lower() else v) for k, v in payload.items()}
    return {"x_ip_token": "present", "payload": masked}


with gr.Blocks(delete_cache=(60, 120)) as demo:
    img = gr.Image(type="pil")
    prompt = gr.Textbox()
    seed = gr.Number(value=0, precision=0)
    steps = gr.Number(value=0, precision=0)
    size = gr.Number(value=1024, precision=0)
    out_img = gr.Image(type="pil", format="png")
    out_stats = gr.JSON()
    gr.Button("generate").click(generate, [img, prompt, seed, steps, size], [out_img, out_stats], api_name="generate")
    probe_s = gr.Number(value=199, precision=0)
    probe_out = gr.Textbox()
    gr.Button("probe").click(probe_quota, probe_s, probe_out, api_name="probe_quota")
    gr.Button("quota identity").click(quota_identity, None, out_stats, api_name="quota_identity")
    gr.Button("boot").click(lambda: {"model": MODEL, "boot_seconds": round(BOOT_SECONDS, 1)}, None, out_stats, api_name="boot")

demo.queue(default_concurrency_limit=1).launch()
