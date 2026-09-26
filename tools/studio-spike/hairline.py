"""Forehead height: how far the hairline sits above the eyes, relative to the face. Local CPU only.

Same instruments as hair_length.py: the hair mask is MediaPipe selfie_multiclass_256x256 (the
model Mirror uses; category 1 = hair), the eyes and chin are insightface buffalo_l.

    forehead = (eye row - hairline row) / (chin row - eye row)

    rise = (eye row - top hair row) / (chin row - eye row)

Rise is how high the hair reaches above the eyes: the top hair row is the highest row with at least
MIN_PX hair pixels (as hair_length.py takes the lowest). FAILED ITS CHECK (2026-09-26): it does not
separate buzz (0.839-0.955) from Long curtains (0.940-0.982); it reads the skull's height. Kept for
the record; do not report it. It includes the skull, so it is only
comparable across images of the same head; it reads 'top' when hair touches the frame's top edge,
where it can only be a lower bound.

The hairline row is, for each column between the two eye centres, the lowest hair pixel above the
eye row; the median over those columns is taken, so a stray strand does not decide it. Bigger
means more forehead. A fringe over the forehead is hair to the mask, so on a photo with a fringe
this measures where the fringe ends, not where the hair grows from.

    python tools/studio-spike/hairline.py <image.png> [...]
    python tools/studio-spike/hairline.py --crops <out.jpg> <label>=<image.png> [...]
        # a labelled strip of full-resolution forehead crops, measured hairline drawn in red
"""

import json
import sys

import cv2
import numpy as np

import hair_length
import identity


def measure(path):
    bgr = cv2.imread(str(path))
    rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
    import mediapipe as mp
    res = hair_length.segmenter().segment(mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb))
    hair = res.category_mask.numpy_view() == hair_length.HAIR
    faces = identity.app().get(bgr)
    if not faces:
        return {"image": str(path), "forehead": None, "why": "no face"}
    f = max(faces, key=lambda f: (f.bbox[2] - f.bbox[0]) * (f.bbox[3] - f.bbox[1]))
    (lx, ly), (rx, ry) = f.kps[0], f.kps[1]
    eye_y = float((ly + ry) / 2)
    chin_y = float(f.landmark_2d_106[:, 1].max())
    x0, x1 = int(min(lx, rx)), int(max(lx, rx))
    rows = np.where(hair.sum(axis=1) >= hair_length.MIN_PX)[0]
    rise = None if not len(rows) else round((eye_y - rows.min()) / (chin_y - eye_y), 3)
    rise_note = "top" if len(rows) and rows.min() == 0 else ""
    lines = []
    for x in range(x0, x1 + 1):
        above = np.where(hair[: int(eye_y), x])[0]
        if len(above):
            lines.append(int(above.max()))
    if len(lines) < (x1 - x0 + 1) / 2:
        return {"image": str(path), "forehead": None, "why": "no hair above the eyes in most columns",
                "columns_with_hair": len(lines), "columns": x1 - x0 + 1, "rise": rise,
                "rise_note": rise_note}
    hairline_y = float(np.median(lines))
    return {"image": str(path), "forehead": round((eye_y - hairline_y) / (chin_y - eye_y), 3),
            "rise": rise, "rise_note": rise_note,
            "hairline_y": round(hairline_y, 1), "eye_y": round(eye_y, 1), "chin_y": round(chin_y, 1),
            "x0": x0, "x1": x1, "size": bgr.shape[1]}


def crops(out, items):
    """Full-resolution forehead crops, side by side, each labelled with its measurement."""
    tiles = []
    for label, path in items:
        m = measure(path)
        img = cv2.imread(str(path))
        h, w = img.shape[:2]
        if m.get("forehead") is None:
            tile = cv2.resize(img, (480, 480))
            text2 = f"forehead: {m.get('why')}"
        else:
            eye, chin = m["eye_y"], m["chin_y"]
            span = chin - eye
            cx = (m["x0"] + m["x1"]) // 2
            top = max(int(eye - 1.6 * span), 0)
            bot = min(int(eye + 0.25 * span), h)
            half = (bot - top) // 2
            left = min(max(cx - half, 0), w - 2 * half)
            tile = img[top:bot, left:left + 2 * half].copy()
            y = int(m["hairline_y"] - top)
            cv2.line(tile, (int(m["x0"] - left), y), (int(m["x1"] - left), y), (0, 0, 255), 2)
            cv2.line(tile, (int(m["x0"] - left), int(eye - top)), (int(m["x1"] - left), int(eye - top)),
                     (255, 160, 0), 1)
            tile = cv2.resize(tile, (480, 480), interpolation=cv2.INTER_AREA if tile.shape[0] > 480
                              else cv2.INTER_CUBIC)
            text2 = f"forehead {m['forehead']}"
        band = np.full((64, 480, 3), 255, np.uint8)
        cv2.putText(band, label, (6, 24), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (0, 0, 0), 1, cv2.LINE_AA)
        cv2.putText(band, text2, (6, 52), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (0, 0, 0), 1, cv2.LINE_AA)
        tiles.append(np.vstack([band, tile]))
        print(json.dumps({"label": label, **m}))
    sheet = np.hstack([np.hstack([t, np.full((t.shape[0], 8, 3), 255, np.uint8)]) for t in tiles])
    title = np.full((40, sheet.shape[1], 3), 255, np.uint8)
    cv2.putText(title, "Forehead crops at full resolution. Red: measured hairline (median lowest hair "
                "above the eyes, between the eye centres). Orange: eye row. forehead = "
                "(eye - hairline) / (chin - eye).", (6, 26), cv2.FONT_HERSHEY_SIMPLEX, 0.55, (0, 0, 0),
                1, cv2.LINE_AA)
    cv2.imwrite(str(out), np.vstack([title, sheet]), [cv2.IMWRITE_JPEG_QUALITY, 92])
    print(out)


if __name__ == "__main__":
    if sys.argv[1] == "--crops":
        crops(sys.argv[2], [a.split("=", 1) for a in sys.argv[3:]])
    else:
        for p in sys.argv[1:]:
            print(json.dumps(measure(p)))
