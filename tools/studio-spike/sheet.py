"""Labelled comparison sheets for judging by eye. Local only: output goes to generated/ (gitignored).

Every tile is labelled on the sheet: row name and seed above, measured values below. One row per
prompt wording (or style), one column per seed, same seed order in every row, and the input photo
in the first column of every row. A seed a row does not have is left as an empty, labelled cell.

    python tools/studio-spike/sheet.py curtains
    python tools/studio-spike/sheet.py angles
    python tools/studio-spike/sheet.py first-cut
    python tools/studio-spike/sheet.py buzz-seeds
    python tools/studio-spike/sheet.py buzz-wording
    python tools/studio-spike/sheet.py quiff
    python tools/studio-spike/sheet.py quiff-wording
    python tools/studio-spike/sheet.py quiff-q1s
    python tools/studio-spike/sheet.py pinned quiff-q1s 4 "textured quiff Q1s"
    python tools/studio-spike/sheet.py consistency
    python tools/studio-spike/sheet.py fullsize
    python tools/studio-spike/sheet.py fullsize-curtains-seeds
    python tools/studio-spike/sheet.py fullsize-app
    python tools/studio-spike/sheet.py suggestions
    python tools/studio-spike/sheet.py suggestions-open
"""

import pathlib
import sys

from PIL import Image, ImageDraw, ImageFont

import hair_length
import identity

HERE = pathlib.Path(__file__).resolve().parent
GEN = HERE / "generated"
TILE = 360
HEAD = 30
FOOT = 30
PAD = 8
ROW_LABEL_W = 250

SHEETS = {
    # (row label, space dir, style, seeds) ; seeds are the columns after the input
    "curtains": {
        "title": "klein, curtains: prompt wording x seed.  Length: 0 = eye level, 1.0 = chin.",
        "columns": [0, 1, 2, 3, 4, 5],
        "rows": [
            ("original: \"falling to his ears\"", "haircut-spike-klein", "curtains"),
            ("landmarks: cheekbones / half the ears / not the jaw", "haircut-spike-klein", "curtains-landmarks"),
            ("cm: 10 cm on top, 3 cm on the sides", "haircut-spike-klein", "curtains-cm"),
            ("earlobe: \"falling to his earlobes\" (earlobe = 0.48-0.56)", "haircut-spike-klein", "curtains-earlobe"),
        ],
    },
    "buzz-seeds": {
        "title": "buzz on the front photo, seeds 0-5, through the Studio Space (2026-09-26).  "
                 "Length: 0 = eye level, 1.0 = chin (lowest hair; it cannot see the top).",
        "columns": [0, 1, 2, 3, 4, 5],
        "rows": [
            ("buzz, Studio Space (haircut-studio), the app's prompt, 2026-09-26", "haircut-studio", "buzz"),
            ("buzz, spike Space, first cut 2026-09-19 (seed 0 only; the rest were never run)",
             "haircut-spike-klein", "buzz"),
        ],
    },
    "buzz-wording": {
        "title": "buzz on the front photo, seeds 0-5, Studio Space: today's wording above, wording B "
                 "below.  Length: 0 = eye level, 1.0 = chin (lowest hair; it cannot see the top).",
        "columns": [0, 1, 2, 3, 4, 5],
        "rows": [
            ("CURRENT: \"a very short buzz cut, number 2 clippers all over\"", "haircut-studio", "buzz"),
            ("B: \"about 6 millimetres all over, lies flat against his scalp, same length top, "
             "sides and back\"", "haircut-studio", "buzz-b"),
        ],
        # Cells with no image, and why (2026-09-26 run).
        "notes": {("buzz-b", 4): "ran, charged 3 s; download broke off", ("buzz-b", 5): "not run: stopped at seed 4"},
    },
    "quiff": {
        "title": "textured quiff (Q1) on the front photo, seeds 0-5, Studio Space.  Length: 0 = eye level, "
                 "1.0 = chin.  Forehead: your real hairline reads 0.550-0.571 (bigger = more forehead).",
        "columns": [0, 1, 2, 3, 4, 5],
        "rows": [
            ("Q1: \"textured quiff: short tapered sides, top longer, swept up and back at the front, "
             "matte, messy\"", "haircut-studio", "quiff"),
        ],
        "forehead": True,
    },
    "quiff-wording": {
        "title": "textured quiff on the front photo, seeds 0-5, Studio Space: Q1 above, W1 below.  Length: 0 = "
                 "eye level, 1.0 = chin.  Forehead: your real hairline reads 0.550-0.571.",
        "columns": [0, 1, 2, 3, 4, 5],
        "rows": [
            ("Q1: \"short tapered sides, top longer, swept up and back at the front, matte, messy\"",
             "haircut-studio", "quiff"),
            ("W1: \"short quiff, brushed back off his forehead, just a little lift, messy and piecey, "
             "uneven strands falling forward in loose clumps\"", "haircut-studio", "quiff-w1"),
        ],
        "forehead": True,
    },
    "quiff-q1s": {
        "title": "textured quiff on the front photo, seeds 0-5, Studio Space: Q1 above, Q1 without \"left "
                 "longer\" below.  Length: 0 = eye level, 1.0 = chin.  Forehead: your real hairline reads "
                 "0.550-0.571.",
        "columns": [0, 1, 2, 3, 4, 5],
        "rows": [
            ("Q1: \"...and the hair on top left longer and swept up and back at the front...\"",
             "haircut-studio", "quiff"),
            ("Q1s: \"...and the hair on top swept up and back at the front...\" (\"left longer\" "
             "removed)", "haircut-studio", "quiff-q1s"),
        ],
        "forehead": True,
    },
    "first-cut": {
        "title": "First cut, seed 0.  Length: 0 = eye level, 1.0 = chin.",
        "columns": ["buzz", "cropfade", "curtains"],
        "rows": [
            ("FLUX.2-klein-4B", "haircut-spike-klein", None),
            ("Qwen-Image-Edit-2511 (xlarge)", "haircut-spike-qwen", None),
        ],
    },
}


ANGLES = [("front-motionclip", "front"), ("left34", "left 3/4"), ("right34", "right 3/4")]
ANGLE_STYLES = [("buzz", "buzz"), ("cropfade", "crop fade"), ("curtains", "Long curtains")]
# Each angle's own real frame scored against captures/front.png: the bar for that angle.
ANGLE_BAR = {"front-motionclip": 0.94, "left34": 0.67, "right34": 0.73}


def build_angles():
    """Three angles x three styles, seed 0. Row 1 is the input frames; then one row per style.

    Under each output: length, identity against captures/front.png (with that angle's real-photo
    bar), and identity against its own input frame.
    """
    import identity, hair_length
    front = identity.embed_path(HERE / "captures" / "front.png")[0]
    # (style key, row label); the key is the filename part, the label is what the sheet shows.
    rows = [(None, "INPUT (your photo)")] + ANGLE_STYLES
    cell_h = HEAD + TILE + FOOT + 18
    title_h = 58
    W = ROW_LABEL_W + len(ANGLES) * (TILE + PAD) + PAD
    sheet = Image.new("RGB", (W, title_h + len(rows) * (cell_h + PAD) + PAD), "white")
    d = ImageDraw.Draw(sheet)
    f_title, f_lab, f_row = font(22, True), font(18), font(18, True)
    d.text((PAD, 8), "klein, seed 0: three angles x three styles.  Length: 0 = eye level, 1.0 = chin.",
           fill="black", font=f_title)
    d.text((PAD, 30), "id(front) = against your front photo, with that angle's real-photo bar.  "
                      "id(same) = against this angle's own input frame.", fill="black", font=f_lab)
    for r, (style, row_label) in enumerate(rows):
        y = title_h + r * (cell_h + PAD)
        d.text((PAD, y + HEAD + 10), row_label, fill="black", font=f_row)
        if style is not None:
            d.text((PAD, y + HEAD + 34), "seed 0", fill="black", font=f_lab)
        for c, (ang, ang_label) in enumerate(ANGLES):
            x = ROW_LABEL_W + PAD + c * (TILE + PAD)
            inp = HERE / "captures" / f"{ang}.png"
            if style is None:
                path, top = inp, f"{ang_label} input"
                bottom = [f"length {hair_length.measure(inp)['drop']}",
                          f"id(front) {ANGLE_BAR[ang]}  <- the bar for this angle"]
            else:
                path = GEN / "haircut-spike-klein" / f"{ang}__{style}__s0.png"
                top = f"{style}, {ang_label}"
                if path.exists():
                    e = identity.embed_path(path)[0]
                    bottom = [f"length {hair_length.measure(path)['drop']}   "
                              f"id(front) {identity.cos(front, e)} (bar {ANGLE_BAR[ang]})",
                              f"id(same) {identity.cos(identity.embed_path(inp)[0], e)}"]
                else:
                    path, bottom = None, ["not run", ""]
            d.text((x, y + 5), top, fill="black", font=f_lab)
            if path is not None:
                sheet.paste(Image.open(path).convert("RGB").resize((TILE, TILE), Image.Resampling.LANCZOS), (x, y + HEAD))
            else:
                d.rectangle((x, y + HEAD, x + TILE, y + HEAD + TILE), outline="#bbbbbb", fill="#f2f2f2")
            for k, line in enumerate(bottom):
                d.text((x, y + HEAD + TILE + 5 + k * 20), line, fill="black", font=f_lab)
    out = GEN / "angles-sheet.jpg"
    sheet.save(out, quality=90)
    print(out)


PINNED_ANGLES = [("front", "front (the judged photo)"), ("left34", "left 3/4"), ("right34", "right 3/4")]
# Real photo vs real photo at the same angle (spike doc section 11 and section 4): the bar for id(same).
PINNED_BAR = {"front": "real cross-clip front 0.81", "left34": "real, other clip 0.69-0.70",
              "right34": "real 0.74-0.76 other clip / 0.87-0.90 same clip"}


def build_pinned(style, seed, label):
    """One style at its pinned seed, on the three angles: inputs on top, results below.

    Under each result: length (not comparable across angles), id(same) against that angle's own
    input with the real same-angle bar, and forehead on the front only (the measure is checked
    only on frontal crops).
    """
    import identity, hair_length, hairline
    cell_h = HEAD + TILE + FOOT + 18
    title_h = 58
    W = ROW_LABEL_W + len(PINNED_ANGLES) * (TILE + PAD) + PAD
    sheet = Image.new("RGB", (W, title_h + 2 * (cell_h + PAD) + PAD), "white")
    d = ImageDraw.Draw(sheet)
    f_title, f_lab, f_row = font(22, True), font(18), font(18, True)
    d.text((PAD, 8), f"{label}, pinned seed {seed}, on the three angles (Studio Space).", fill="black", font=f_title)
    d.text((PAD, 30), "Length: 0 = eye level, 1.0 = chin; not comparable across angles.  id(same) = against "
                      "this angle's own input.  Forehead: real 0.550-0.571.", fill="black", font=f_lab)
    for r, row_label in enumerate(["INPUT (your photo)", f"{label}, seed {seed}"]):
        y = title_h + r * (cell_h + PAD)
        d.text((PAD, y + HEAD + 10), row_label, fill="black", font=f_row)
        for c, (ang, ang_label) in enumerate(PINNED_ANGLES):
            x = ROW_LABEL_W + PAD + c * (TILE + PAD)
            inp = HERE / "captures" / f"{ang}.png"
            if r == 0:
                path, top = inp, f"{ang_label} input"
                bottom = [f"length {hair_length.measure(inp)['drop']}", ""]
            else:
                path = GEN / "haircut-studio" / f"{ang}__{style}__s{seed}.png"
                top = f"{ang_label}, seed {seed}"
                e = identity.embed_path(path)[0]
                idn = identity.cos(identity.embed_path(inp)[0], e)
                fh = f"forehead {hairline.measure(path).get('forehead')};  " if ang == "front" else ""
                bottom = [f"length {hair_length.measure(path)['drop']}   id(same) {idn}",
                          f"{fh}bar: {PINNED_BAR[ang]}"]
            d.text((x, y + 5), top, fill="black", font=f_lab)
            sheet.paste(Image.open(path).convert("RGB").resize((TILE, TILE), Image.Resampling.LANCZOS), (x, y + HEAD))
            for k, line in enumerate(bottom):
                d.text((x, y + HEAD + TILE + 5 + k * 20), line, fill="black", font=f_lab)
    out = GEN / f"{style}-s{seed}-angles-sheet.jpg"
    sheet.save(out, quality=90)
    print(out)


def build_consistency():
    """Is one quiff seen from three sides? Row per condition, column per angle, inputs first.

    Rows: the inputs; Q1s seed 0 (section 11's frames); Q1s seed 4 (front = front.png, the judged
    photo); crop fade seed 0 from section 11, the reference for what consistent looked like.
    Under each output: id(same) against that angle's own input. No length: not comparable across
    angles, and consistency is judged by eye.
    """
    import identity
    angles = [("front", "front"), ("left34", "left 3/4"), ("right34", "right 3/4")]
    rows = [
        ("INPUT (your photos)", None, {"front": "front-motionclip"}),
        ("textured quiff Q1s, seed 0", ("haircut-studio", "quiff-q1s", 0), {"front": "front-motionclip"}),
        ("textured quiff Q1s, seed 4 (front: front.png)", ("haircut-studio", "quiff-q1s", 4), {"front": "front"}),
        ("REFERENCE: crop fade, seed 0 (section 11, judged consistent)", ("haircut-spike-klein", "cropfade", 0),
         {"front": "front-motionclip"}),
    ]
    cell_h = HEAD + TILE + FOOT
    title_h = 44
    W = ROW_LABEL_W + len(angles) * (TILE + PAD) + PAD
    sheet = Image.new("RGB", (W, title_h + len(rows) * (cell_h + PAD) + PAD), "white")
    d = ImageDraw.Draw(sheet)
    f_title, f_lab, f_row = font(22, True), font(18), font(18, True)
    d.text((PAD, 10), "One haircut from three sides?  id(same) = against that angle's own input.",
           fill="black", font=f_title)
    for r, (row_label, gen, inputs) in enumerate(rows):
        y = title_h + r * (cell_h + PAD)
        words, lines, cur = row_label.split(), [], ""
        for w in words:
            if d.textlength(cur + " " + w, font=f_row) > ROW_LABEL_W - 2 * PAD:
                lines.append(cur); cur = w
            else:
                cur = (cur + " " + w).strip()
        lines.append(cur)
        for i, line in enumerate(lines):
            d.text((PAD, y + HEAD + 10 + i * 24), line, fill="black", font=f_row)
        for c, (ang, ang_label) in enumerate(angles):
            x = ROW_LABEL_W + PAD + c * (TILE + PAD)
            inp_name = inputs.get(ang, ang)
            inp = HERE / "captures" / f"{inp_name}.png"
            if gen is None:
                path, top, bottom = inp, f"{ang_label}: {inp_name}", ""
            else:
                space_dir, style, seed = gen
                path = GEN / space_dir / f"{inp_name}__{style}__s{seed}.png"
                top = f"{ang_label}, seed {seed}"
                bottom = (f"id(same) {identity.cos(identity.embed_path(inp)[0], identity.embed_path(path)[0])}"
                          if path.exists() else "not run")
            d.text((x, y + 5), top, fill="black", font=f_lab)
            if path.exists():
                sheet.paste(Image.open(path).convert("RGB").resize((TILE, TILE), Image.Resampling.LANCZOS), (x, y + HEAD))
            d.text((x, y + HEAD + TILE + 5), bottom, fill="black", font=f_lab)
    out = GEN / "quiff-consistency-sheet.jpg"
    sheet.save(out, quality=90)
    print(out)


def build_fullsize(styles, space_dir="haircut-spike-klein", seed=0):
    """One file per angle, every image at its full 1024 px (no downscaling), lossless PNG.

    For judging consistency at full size, one angle at a time: the input, then each style's result
    at that angle. A contact sheet hid the pointy buzz (spike doc section 14); this does not shrink.
    Above each image: what it is, and id(same) and length against that angle's own input (length
    compares within an angle, not across).
    """
    import identity, hair_length
    angles = [("front-motionclip", "FRONT"), ("left34", "LEFT 3/4"), ("right34", "RIGHT 3/4")]
    band, gap = 70, 16
    f_big, f_lab = font(30, True), font(24)
    for i, (ang, ang_label) in enumerate(angles, 1):
        inp = HERE / "captures" / f"{ang}.png"
        cells = [(inp, f"{ang_label}  -  INPUT (your photo)", f"length {hair_length.measure(inp)['drop']}")]
        for style, label in styles:
            path = GEN / space_dir / f"{ang}__{style}__s{seed}.png"
            idn = identity.cos(identity.embed_path(inp)[0], identity.embed_path(path)[0])
            cells.append((path, f"{ang_label}  -  {label}, seed {seed}",
                          f"length {hair_length.measure(path)['drop']}   id(same) {idn}"))
        W = len(cells) * 1024 + (len(cells) - 1) * gap
        sheet = Image.new("RGB", (W, band + 1024), "white")
        d = ImageDraw.Draw(sheet)
        for c, (path, top, bottom) in enumerate(cells):
            x = c * (1024 + gap)
            d.text((x + 6, 4), top, fill="black", font=f_big)
            d.text((x + 6, 40), bottom, fill="black", font=f_lab)
            sheet.paste(Image.open(path).convert("RGB"), (x, band))
        out = GEN / f"fullsize-{i}-{ang}.png"
        sheet.save(out)
        print(out)


def save_fullsize(cells, out, band=70, gap=16):
    """cells: (image path, top label, bottom label). Every image at its full 1024 px, lossless."""
    f_big, f_lab = font(30, True), font(24)
    W = len(cells) * 1024 + (len(cells) - 1) * gap
    sheet = Image.new("RGB", (W, band + 1024), "white")
    d = ImageDraw.Draw(sheet)
    for c, (path, top, bottom) in enumerate(cells):
        x = c * (1024 + gap)
        d.text((x + 6, 4), top, fill="black", font=f_big)
        d.text((x + 6, 40), bottom, fill="black", font=f_lab)
        sheet.paste(Image.open(path).convert("RGB"), (x, band))
    sheet.save(out)
    print(out)


def build_fullsize_curtains_seeds():
    """Long curtains, seed 0 against seed 1, one file per angle, full size: input, seed 0, seed 1.

    Seed 0 is section 11's set (spike Space); seed 1 ran on the Studio Space (2026-09-28). The two
    Spaces give bit-identical images for the same inputs (section 14), so only the seed differs.
    Seed 1 is the reporter's earlier best for this wording (section 10, the 19 September judgement
    of seeds 0 and 1).
    """
    import identity, hair_length
    runs = [("haircut-spike-klein", 0), ("haircut-studio", 1)]
    for i, (ang, ang_label) in enumerate(
            [("front-motionclip", "FRONT"), ("left34", "LEFT 3/4"), ("right34", "RIGHT 3/4")], 1):
        inp = HERE / "captures" / f"{ang}.png"
        cells = [(inp, f"{ang_label}  -  INPUT (your photo)", f"length {hair_length.measure(inp)['drop']}")]
        for space_dir, seed in runs:
            path = GEN / space_dir / f"{ang}__curtains__s{seed}.png"
            idn = identity.cos(identity.embed_path(inp)[0], identity.embed_path(path)[0])
            cells.append((path, f"{ang_label}  -  Long curtains, seed {seed}",
                          f"length {hair_length.measure(path)['drop']}   id(same) {idn}"))
        save_fullsize(cells, GEN / f"fullsize-curtains-seeds-{i}-{ang}.png")


APP_SET = GEN / "app-set-2026-09-28"


def build_fullsize_app_set():
    """The reporter's own three-angle set, captured and generated in the app (2026-09-28).

    One file per angle, full size: crop fade (seed 0), Long curtains (seed 0), quiff (seed 4), the
    app's seeds. The app downloads only the result, so there is no input tile and no id(same);
    length only (not comparable across angles).
    """
    import hair_length
    styles = [("cropfade", 0, "crop fade"), ("curtains", 0, "Long curtains"), ("quiff", 4, "textured quiff")]
    for i, (ang, ang_label) in enumerate([("front", "FRONT"), ("left", "LEFT 3/4"), ("right", "RIGHT 3/4")], 1):
        cells = []
        for style, seed, label in styles:
            path = APP_SET / f"studio-{ang}-{style}-seed{seed}.png"
            cells.append((path, f"APP  {ang_label}  -  {label}, seed {seed}",
                          f"length {hair_length.measure(path)['drop']}   (no input: the app downloads the result only)"))
        save_fullsize(cells, GEN / f"fullsize-app-{i}-{ang}.png")


SUGGESTIONS = [
    ("sug-side-part", "short side part"), ("sug-ivy-league", "Ivy League"), ("sug-caesar", "Caesar cut"),
    ("sug-slick-back", "slick back"), ("sug-pompadour", "pompadour"), ("sug-undercut", "undercut, long top"),
    ("sug-curly-fringe", "curly fringe, low taper"), ("sug-messy-medium", "messy medium"),
    ("sug-mullet", "modern mullet"), ("sug-flow", "mid-length flow"),
    ("sug-shoulder-layers", "shoulder-length layers"), ("sug-man-bun", "long hair, man bun"),
]


def build_suggestions(cols=4):
    """Styles Claude suggested from the front photo (2026-10-18), seed 0, Studio Space: the input
    first, then one tile per style, short to long. Each tile labelled with its name, length and
    identity against the input. Also copies each full-size result to generated/suggestions/."""
    import shutil
    out_dir = GEN / "suggestions"
    out_dir.mkdir(exist_ok=True)
    ref = HERE / "captures" / "front.png"
    e_ref = identity.embed_path(ref)[0]
    cells = [(ref, "INPUT (your photo)", f"length {hair_length.measure(ref)['drop']}")]
    for n, (style, label) in enumerate(SUGGESTIONS, 1):
        path = GEN / "haircut-studio" / f"front__{style}__s0.png"
        if path.exists():
            shutil.copy(path, out_dir / f"{n:02d}-{style[4:]}.png")
            bottom = (f"length {hair_length.measure(path)['drop']}   "
                      f"identity {identity.cos(e_ref, identity.embed_path(path)[0])}")
        else:
            path, bottom = None, "not run"
        cells.append((path, f"{n}. {label}, seed 0", bottom))
    grid(cells, "Suggested styles on your front photo, seed 0, Studio Space (2026-10-18).  "
                "Length: 0 = eye level, 1.0 = chin.", out_dir / "00-overview-sheet.jpg", cols)


def build_open_suggestions(seeds=range(8), cols=3):
    """The model's own picks (2026-10-18): one open prompt naming no style ("sug-open"), seeds 0-7
    on the front photo. Input first; each tile labelled with its seed, length and identity. Copies
    each full-size result to generated/suggestions/open/."""
    import shutil
    out_dir = GEN / "suggestions" / "open"
    out_dir.mkdir(parents=True, exist_ok=True)
    ref = HERE / "captures" / "front.png"
    e_ref = identity.embed_path(ref)[0]
    cells = [(ref, "INPUT (your photo)", f"length {hair_length.measure(ref)['drop']}")]
    for s in seeds:
        path = GEN / "haircut-studio" / f"front__sug-open__s{s}.png"
        shutil.copy(path, out_dir / f"open-seed{s}.png")
        cells.append((path, f"the model's pick, seed {s}",
                      f"length {hair_length.measure(path)['drop']}   "
                      f"identity {identity.cos(e_ref, identity.embed_path(path)[0])}"))
    grid(cells, "The model's own picks: \"a completely new, stylish haircut that suits his face, very "
                "different from his current hair\", one prompt, seeds 0-7 (2026-10-18).",
         out_dir / "00-open-sheet.jpg", cols)


def grid(cells, title, out, cols):
    """cells: (image path or None, label above, label below); input first, one tile per cell."""
    rows = -(-len(cells) // cols)
    cell_h = HEAD + TILE + FOOT
    W = cols * (TILE + PAD) + PAD
    f_title, f_lab = font(22, True), font(18)
    # Wrap the title to the sheet's width so a long prompt is printed whole, not clipped.
    probe = ImageDraw.Draw(Image.new("RGB", (1, 1)))
    lines, cur = [], ""
    for w in title.split():
        if probe.textlength((cur + " " + w).strip(), font=f_title) > W - 2 * PAD:
            lines.append(cur); cur = w
        else:
            cur = (cur + " " + w).strip()
    lines.append(cur)
    title_h = 14 + 28 * len(lines)
    sheet = Image.new("RGB", (W, title_h + rows * (cell_h + PAD) + PAD), "white")
    d = ImageDraw.Draw(sheet)
    for k, line in enumerate(lines):
        d.text((PAD, 8 + 28 * k), line, fill="black", font=f_title)
    for i, (path, top, bottom) in enumerate(cells):
        x = PAD + (i % cols) * (TILE + PAD)
        y = title_h + (i // cols) * (cell_h + PAD)
        d.text((x, y + 5), top, fill="black", font=f_lab)
        if path is not None:
            sheet.paste(Image.open(path).convert("RGB").resize((TILE, TILE), Image.Resampling.LANCZOS), (x, y + HEAD))
        else:
            d.rectangle((x, y + HEAD, x + TILE, y + HEAD + TILE), outline="#bbbbbb", fill="#f2f2f2")
        d.text((x, y + HEAD + TILE + 5), bottom, fill="black", font=f_lab)
    sheet.save(out, quality=92)
    print(out)


def font(size, bold=False):
    for name in (("arialbd.ttf" if bold else "arial.ttf"), "DejaVuSans.ttf"):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            pass
    return ImageFont.load_default()


def build(name):
    spec = SHEETS[name]
    cols = spec["columns"]
    n_cols = 1 + len(cols)
    cell_h = HEAD + TILE + FOOT
    title_h = 44
    W = ROW_LABEL_W + n_cols * (TILE + PAD) + PAD
    H = title_h + len(spec["rows"]) * (cell_h + PAD) + PAD
    sheet = Image.new("RGB", (W, H), "white")
    d = ImageDraw.Draw(sheet)
    f_title, f_lab, f_row = font(22, True), font(18), font(18, True)
    d.text((PAD, 10), spec["title"], fill="black", font=f_title)
    ref = HERE / "captures" / "front.png"
    ref_len = hair_length.measure(ref)["drop"]

    for r, (row_label, space_dir, style) in enumerate(spec["rows"]):
        y = title_h + r * (cell_h + PAD)
        # row label, wrapped to the label column
        words, lines, cur = row_label.split(), [], ""
        for w in words:
            if d.textlength(cur + " " + w, font=f_row) > ROW_LABEL_W - 2 * PAD:
                lines.append(cur); cur = w
            else:
                cur = (cur + " " + w).strip()
        lines.append(cur)
        for i, line in enumerate(lines):
            d.text((PAD, y + HEAD + 10 + i * 24), line, fill="black", font=f_row)

        for c in range(n_cols):
            x = ROW_LABEL_W + PAD + c * (TILE + PAD)
            if c == 0:
                path, top, bottom = ref, "INPUT (your photo)", f"length {ref_len}"
                if spec.get("forehead"):
                    import hairline
                    bottom += f"   forehead {hairline.measure(ref).get('forehead')} (fringe)"
            else:
                col = cols[c - 1]
                if style is None:  # first-cut: columns are styles, seed 0
                    path = GEN / space_dir / f"front__{col}__s0.png"
                    top = f"{col}, seed 0"
                else:
                    path = GEN / space_dir / f"front__{style}__s{col}.png"
                    top = f"{style}, seed {col}"
                if path.exists():
                    m = hair_length.measure(path)
                    idn = identity.cos(identity.embed_path(ref)[0], identity.embed_path(path)[0])
                    bottom = f"length {m['drop']}   identity {idn}"
                    if spec.get("forehead"):
                        import hairline
                        bottom += f"   forehead {hairline.measure(path).get('forehead')}"
                else:
                    path, bottom = None, spec.get("notes", {}).get((style, col), "not run")
            d.text((x, y + 5), top, fill="black", font=f_lab)
            if path is not None:
                sheet.paste(Image.open(path).convert("RGB").resize((TILE, TILE), Image.Resampling.LANCZOS),
                            (x, y + HEAD))
            else:
                d.rectangle((x, y + HEAD, x + TILE, y + HEAD + TILE), outline="#bbbbbb", fill="#f2f2f2")
            d.text((x, y + HEAD + TILE + 5), bottom, fill="black", font=f_lab)

    out = GEN / f"{name}-sheet.jpg"
    sheet.save(out, quality=90)
    print(out)


if __name__ == "__main__":
    if sys.argv[1] == "angles":
        build_angles()
    elif sys.argv[1] == "fullsize":  # crop fade and Long curtains, seed 0, one file per angle
        build_fullsize([("cropfade", "crop fade"), ("curtains", "Long curtains")])
    elif sys.argv[1] == "fullsize-curtains-seeds":  # Long curtains seed 0 vs seed 1, one file per angle
        build_fullsize_curtains_seeds()
    elif sys.argv[1] == "fullsize-app":  # the app-captured set, 2026-09-28, one file per angle
        build_fullsize_app_set()
    elif sys.argv[1] == "suggestions":  # the 2026-10-18 suggested styles, front photo, seed 0
        build_suggestions()
    elif sys.argv[1] == "suggestions-open":  # the model's own picks, one open prompt, seeds 0-7
        build_open_suggestions()
    elif sys.argv[1] == "consistency":
        build_consistency()
    elif sys.argv[1] == "pinned":  # sheet.py pinned <style> <seed> <label>
        build_pinned(sys.argv[2], int(sys.argv[3]), sys.argv[4])
    else:
        build(sys.argv[1])
