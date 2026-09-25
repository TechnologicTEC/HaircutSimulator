# Studio Space: FLUX.2-klein-4B hair restyling on ZeroGPU (SPEC §6). Private; called only by the
# local app through the Vite dev-server proxy, with the developer's own token.
#
# This is the spike's klein app (tools/studio-spike/space/app.py) without its measurement
# instrumentation: no hooks into the ZeroGPU runtime, no timing report, klein only. Two small CPU
# endpoints stay from the billing probe, because Studio needs them: `identity` (does a call arrive
# as the account?) and `quota_check` (the account's seconds left, for showing the quota).
#
# What is written: this file writes nothing itself, but Gradio does. The uploaded image and the
# generated image go to Gradio's cache (/tmp/gradio/<hash>/), pruned every 60 s once older than
# 120 s, and a restart clears it (docs/spikes/studio-generation.md section 13). Deleting both in the
# handler was decided for a hosted app and is parked with the rest of that work (scope change
# 2026-09-26).

import os

# Gradio phones home to https://api.gradio.app/ unless this is set, which the privacy-boundary
# skill forbids. Set before gradio is imported. server/deploy.py also sets it as a Space variable.
os.environ.setdefault("GRADIO_ANALYTICS_ENABLED", "False")

import base64
import json
import re

import gradio as gr
import spaces
import torch
from diffusers import Flux2KleinPipeline
from PIL import Image

pipe = Flux2KleinPipeline.from_pretrained("black-forest-labs/FLUX.2-klein-4B", torch_dtype=torch.bfloat16)
pipe.to("cuda")

STEPS = 4            # the distilled model's step count, as in every spike measurement
SIZE = 1024          # as in every spike measurement
# Declared GPU seconds per generation. The runtime multiplies it by 1.5 on `large` and admits the
# call only when that is less than the seconds left. 20 s ran 15 of 15 in the spike, cold included,
# and the longest GPU-held time seen was about 8.3 s (section 11).
GPU_DURATION_S = int(os.environ.get("GPU_DURATION", "20"))


@spaces.GPU(duration=GPU_DURATION_S)
def _generate_gpu(image: Image.Image, prompt: str, seed: int) -> Image.Image:
    image = image.convert("RGB").resize((SIZE, SIZE), Image.Resampling.LANCZOS)
    g = torch.Generator(device="cuda").manual_seed(int(seed))
    return pipe(
        image=[image], prompt=prompt, num_inference_steps=STEPS, guidance_scale=1.0,
        generator=g, height=SIZE, width=SIZE,
    ).images[0]


def generate(image: Image.Image, prompt: str, seed: int) -> Image.Image:
    if image is None:
        raise gr.Error("No image.")
    if not prompt or not prompt.strip():
        raise gr.Error("No prompt.")
    return _generate_gpu(image, prompt, int(seed))


# --- account checks (CPU, and one GPU-declared no-op) --------------------------------------------

def _identity(request: gr.Request) -> str:
    """Which quota a call bills, from X-IP-Token: "user", "ip" or "none". The token never leaves."""
    token = request.headers.get("x-ip-token") if request is not None else None
    if token is None:
        return "none"
    try:
        payload = json.loads(base64.urlsafe_b64decode(token.split(".")[1] + "=="))
    except Exception:
        return "ip"
    return "user" if payload.get("user") and not payload.get("error") else "ip"


def identity(request: gr.Request):
    return {"identity": _identity(request)}


@spaces.GPU(duration=200)
def _quota_gpu():
    return "granted"


def quota_check(request: gr.Request):
    # Requests 300 s (200 declared x 1.5), a free account's whole allowance. Once the day has
    # started it is refused and states the seconds left, for free. On the day's first GPU call it
    # is GRANTED instead (seen twice, 1-2 s; studio-generation.md section 3), which starts the day.
    who = _identity(request)
    if who != "user":
        return {"identity": who, "outcome": "not-attempted", "note": "account callers only"}
    try:
        _quota_gpu()
    except Exception as e:
        msg = str(e)
        m = re.search(r"\((\d+)s requested vs\. ([\d.]+)s left\)", msg)
        r = re.search(r"Try again in ([\d:]+)", msg)
        runs = "runs limit" in msg
        return {
            "identity": who,
            "outcome": "refused-runs-limit" if runs else "refused-exceeded" if m else "error-other",
            "left_s": float(m.group(2)) if m else None,
            "retry_in": r.group(1) if r else None,
            "message": msg[:300],
        }
    return {"identity": who, "outcome": "GRANTED", "note": "the day's first GPU call; about 1-2 s"}


with gr.Blocks(title="haircut studio", delete_cache=(60, 120)) as demo:
    img = gr.Image(type="pil", label="input")
    prompt = gr.Textbox(label="prompt")
    seed = gr.Number(value=0, precision=0, label="seed")
    out_img = gr.Image(type="pil", format="png", label="result")
    gr.Button("generate").click(generate, [img, prompt, seed], out_img, api_name="generate")
    out = gr.JSON()
    gr.Button("identity").click(identity, None, out, api_name="identity")
    gr.Button("quota check").click(quota_check, None, out, api_name="quota_check")

demo.queue(default_concurrency_limit=1).launch()
