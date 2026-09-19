"""Hair length relative to the face, local CPU only.

Hair mask: MediaPipe selfie_multiclass_256x256 (the model Mirror uses; category 1 = hair), from
public/models/. Face: insightface buffalo_l (eye centres from the detector's keypoints; chin from
the 106-point landmark model, its lowest contour point).

    drop = (lowest hair row - eye row) / (chin row - eye row)

0 is hair ending at eye level, 1.0 is hair reaching the chin, above 1.0 is below the chin.
(Until 2026-09-19 the chin was the detector's face-box bottom, which sits 5-8 px above the
landmark chin in these images, overstating every length by 0.1-2.6%.) The lowest hair
row is the lowest row with at least MIN_PX hair pixels, so a few stray mask pixels do not count.

    python tools/studio-spike/hair_length.py <image.png> [...]
"""

import json
import pathlib
import sys

import cv2
import mediapipe as mp
import numpy as np

import identity

ROOT = pathlib.Path(__file__).resolve().parents[2]
MODEL = ROOT / "public" / "models" / "selfie_multiclass_256x256.tflite"
HAIR = 1
MIN_PX = 12

_seg = None


def segmenter():
    global _seg
    if _seg is None:
        opts = mp.tasks.vision.ImageSegmenterOptions(
            base_options=mp.tasks.BaseOptions(model_asset_path=str(MODEL)),
            output_category_mask=True)
        _seg = mp.tasks.vision.ImageSegmenter.create_from_options(opts)
    return _seg


def measure(path):
    bgr = cv2.imread(str(path))
    rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
    res = segmenter().segment(mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb))
    hair = res.category_mask.numpy_view() == HAIR
    rows = np.where(hair.sum(axis=1) >= MIN_PX)[0]
    faces = identity.app().get(bgr)
    if not faces or not len(rows):
        return {"image": str(path), "drop": None}
    f = max(faces, key=lambda f: (f.bbox[2] - f.bbox[0]) * (f.bbox[3] - f.bbox[1]))
    eye_y = float((f.kps[0][1] + f.kps[1][1]) / 2)
    chin_y = float(f.landmark_2d_106[:, 1].max())
    return {"image": str(path), "drop": round((rows.max() - eye_y) / (chin_y - eye_y), 2),
            "hair_px": int(hair.sum())}


if __name__ == "__main__":
    for p in sys.argv[1:]:
        print(json.dumps(measure(p)))
