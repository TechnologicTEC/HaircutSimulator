# Studio spike Space. Measurement only — not the Studio server.
#
# One model per Space, chosen by the MODEL variable, because a free account may host two
# ZeroGPU Spaces and each candidate should be timed without the other's weights resident.
#
#   MODEL=qwen   Qwen-Image-Edit-2511 + Lightning 8-step LoRA   (Apache-2.0)
#   MODEL=klein  FLUX.2-klein-4B, distilled 4-step              (Apache-2.0)
#
# Nothing is written to disk by this file. Gradio's upload cache is pruned by delete_cache.

import os
import time

import gradio as gr
import spaces
import torch
from PIL import Image

MODEL = os.environ.get("MODEL", "klein")
DTYPE = torch.bfloat16
BOOT_T0 = time.time()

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
print(f"spike: spaces {getattr(spaces, '__version__', '?')}, GPU_SIZE={GPU_SIZE}", flush=True)


def _duration(image, prompt, seed, steps, size):
    # Declared duration is checked against the caller's remaining quota before the GPU is
    # granted, so it is kept close to measured runtime rather than generous.
    return int(os.environ.get("GPU_DURATION", "60"))


@spaces.GPU(duration=_duration, size=GPU_SIZE)
def generate(image: Image.Image, prompt: str, seed: int, steps: int, size: int):
    t0 = time.time()
    torch.cuda.reset_peak_memory_stats()
    steps = int(steps) or DEFAULT_STEPS
    image = image.convert("RGB").resize((int(size), int(size)), Image.LANCZOS)
    g = torch.Generator(device="cuda").manual_seed(int(seed))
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
    stats = {
        "model": MODEL,
        "steps": steps,
        "size": int(size),
        "gpu_fn_seconds": round(time.time() - t0, 3),
        "peak_vram_gb": round(torch.cuda.max_memory_allocated() / 1e9, 2),
        "boot_seconds": round(BOOT_SECONDS, 1),
        "device": torch.cuda.get_device_name(0),
        "device_total_gb": round(torch.cuda.get_device_properties(0).total_memory / 1e9, 1),
    }
    stats["gpu_size_requested"] = GPU_SIZE
    return out, stats


@spaces.GPU(duration=lambda seconds: int(seconds), size=GPU_SIZE)
def probe_quota(seconds: int):
    # Called with a declared duration above the caller's remaining quota, it is refused before a
    # GPU is granted and the refusal states the seconds left. Too high and it is refused as an
    # "illegal duration" instead, with no numbers; if granted, it costs only its own runtime.
    return "granted"


with gr.Blocks(delete_cache=(60, 120)) as demo:
    img = gr.Image(type="pil")
    prompt = gr.Textbox()
    seed = gr.Number(value=0, precision=0)
    steps = gr.Number(value=0, precision=0)
    size = gr.Number(value=1024, precision=0)
    out_img = gr.Image(type="pil", format="png")
    out_stats = gr.JSON()
    gr.Button("generate").click(generate, [img, prompt, seed, steps, size], [out_img, out_stats], api_name="generate")
    probe_s = gr.Number(value=400, precision=0)
    probe_out = gr.Textbox()
    gr.Button("probe").click(probe_quota, probe_s, probe_out, api_name="probe_quota")
    gr.Button("boot").click(lambda: {"model": MODEL, "boot_seconds": round(BOOT_SECONDS, 1)}, None, out_stats, api_name="boot")

demo.queue(default_concurrency_limit=1).launch()
