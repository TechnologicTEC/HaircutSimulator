"""ArcFace identity similarity (insightface buffalo_l), local CPU only.

Cosine similarity between the largest face in each image and the largest face in a reference.
The number is only meaningful against the calibration this script also prints: the same person
across real frames (the ceiling a generation can reach) and different people (the floor).

    python tools/studio-spike/identity.py calibrate
    python tools/studio-spike/identity.py score <reference.png> <image.png> [...]

buffalo_l weights are licensed for non-commercial research; this is a measurement tool only.
"""

import io
import itertools
import json
import pathlib
import subprocess
import sys

import cv2
import numpy as np
from insightface.app import FaceAnalysis

HERE = pathlib.Path(__file__).resolve().parent
CAM = HERE.parents[1] / "tests" / "fixtures" / "camera"

_app = None


def app():
    global _app
    if _app is None:
        _app = FaceAnalysis(name="buffalo_l", providers=["CPUExecutionProvider"])
        _app.prepare(ctx_id=-1, det_size=(640, 640))
    return _app


def embed(img_bgr):
    faces = app().get(img_bgr)
    if not faces:
        return None, 0.0
    f = max(faces, key=lambda f: (f.bbox[2] - f.bbox[0]) * (f.bbox[3] - f.bbox[1]))
    return f.normed_embedding, float(f.det_score)


def embed_path(p):
    return embed(cv2.imread(str(p)))


def cos(a, b):
    return None if a is None or b is None else round(float(np.dot(a, b)), 4)


def fixture_frame(name, n=60):
    raw = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", str(CAM / f"{name}.y4m"), "-vf", f"select=eq(n\\,{n})",
         "-frames:v", "1", "-f", "image2pipe", "-vcodec", "png", "-"],
        capture_output=True, check=True).stdout
    return cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR)


def calibrate():
    caps = HERE / "captures"
    me = {p.stem: embed_path(p)[0] for p in sorted(caps.glob("*.png"))}
    print("same person, real frames, vs captures/front.png:")
    for k, e in me.items():
        print(f"  {k:18s} {cos(me['front'], e)}")
    others = ["blonde", "curly-blonde", "dark-blonde", "long-brown", "thick-straight-dark",
              "thin-receding-grey"]
    oe = {k: embed(fixture_frame(k))[0] for k in others}
    print("different people (standing fixtures, frame 60) vs captures/front.png:")
    for k, e in oe.items():
        print(f"  {k:18s} {cos(me['front'], e)}")
    pairs = [cos(a, b) for a, b in itertools.combinations([e for e in oe.values() if e is not None], 2)]
    print(f"different people, all {len(pairs)} fixture pairs: max {max(pairs)} mean {np.mean(pairs):.4f}")


def score(ref, paths):
    r = embed_path(ref)[0]
    for p in paths:
        e, det = embed_path(p)
        print(json.dumps({"image": str(p), "cos": cos(r, e), "det": round(det, 3)}))


if __name__ == "__main__":
    if sys.argv[1] == "calibrate":
        calibrate()
    else:
        score(sys.argv[2], sys.argv[3:])
