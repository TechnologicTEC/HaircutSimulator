"""Cut the spike's input stills from the developer's own webcam clips.

Writes to tools/studio-spike/captures/ (gitignored: images of real people are never committed).
Each input is a full-height square from the frame, centred on the head,
resized to 1024. The two lighting inputs are SIMULATED from the front still and are named so.

    python tools/studio-spike/prep_inputs.py
"""

import pathlib
import subprocess

import numpy as np
from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parents[2]
CAM = ROOT / "tests" / "fixtures" / "camera"
OUT = pathlib.Path(__file__).resolve().parent / "captures"

# name: (clip, frame, head-centre x in source pixels; read off a contact sheet by eye)
STILLS = {
    "front": ("local-webcam-static.y4m", 90, 930),
    "front-motionclip": ("local-webcam-motion.y4m", 30, 896),
    "left34": ("local-webcam-motion.y4m", 12, 864),
    "right34": ("local-webcam-motion.y4m", 56, 944),
    "profile-left": ("local-webcam-motion.y4m", 0, 864),
    "profile-right": ("local-webcam-motion.y4m", 72, 1008),
    # Same person, earlier and shorter cut, 640x480 phone footage: a real shorter-hair reference
    # and a low-resolution input (480 source pixels upscaled to 1024).
    "shorthair-front-480p": ("dark-blonde.y4m", 0, 370),
}


def frame(clip: str, n: int) -> Image.Image:
    raw = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", str(CAM / clip), "-vf", f"select=eq(n\\,{n})",
         "-frames:v", "1", "-f", "image2pipe", "-vcodec", "png", "-"],
        capture_output=True, check=True,
    ).stdout
    import io
    return Image.open(io.BytesIO(raw)).convert("RGB")


def square(img: Image.Image, cx: int) -> Image.Image:
    side = img.height
    x0 = min(max(cx - side // 2, 0), img.width - side)
    return img.crop((x0, 0, x0 + side, side)).resize((1024, 1024), Image.Resampling.LANCZOS)


def to_lin(a):
    return np.where(a <= 0.04045, a / 12.92, ((a + 0.055) / 1.055) ** 2.4)


def to_srgb(a):
    a = np.clip(a, 0, 1)
    return np.where(a <= 0.0031308, a * 12.92, 1.055 * a ** (1 / 2.4) - 0.055)


def simulate(img: Image.Image, gain, noise, seed=0) -> Image.Image:
    rng = np.random.default_rng(seed)
    lin = to_lin(np.asarray(img, dtype=np.float64) / 255) * np.asarray(gain)
    lin = lin + rng.normal(0, noise, lin.shape) * np.sqrt(np.maximum(lin, 1e-4))
    return Image.fromarray((to_srgb(lin) * 255 + 0.5).astype(np.uint8))


def main():
    OUT.mkdir(exist_ok=True)
    for name, (clip, n, cx) in STILLS.items():
        square(frame(clip, n), cx).save(OUT / f"{name}.png")
    front = Image.open(OUT / "front.png")
    # 3 stops under (x0.125 linear) with shot-like noise: a dim room at night.
    simulate(front, [0.125] * 3, 0.03).save(OUT / "sim-lowlight.png")
    # Tungsten-like cast: red up, blue down, 1 stop under.
    simulate(front, [0.62, 0.48, 0.26], 0.01).save(OUT / "sim-warmcast.png")
    print("\n".join(sorted(p.name for p in OUT.iterdir())))


if __name__ == "__main__":
    main()
