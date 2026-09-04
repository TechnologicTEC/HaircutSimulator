# Camera fixtures

The `.y4m` files in this directory are **video of real people's faces**. They are gitignored
and must never be committed, pushed, uploaded, or attached to an issue — not to the main tree,
not to Git LFS, not to a CI artefact store. See the `privacy-boundary` skill.

This file exists so the set is **reproducible without the footage being in the repo**. Anyone
with the source clips should be able to rebuild byte-comparable fixtures from what is recorded
here.

---

## Measured properties

Read directly from the Y4M headers and file sizes, not from the conversion commands.

All six share: `640×480`, `30fps`, progressive (`Ip`), `C420jpeg`, `XCOLORRANGE=LIMITED`,
78-byte header, 460,806 bytes per frame.

| Fixture | Bytes | Frames | Duration |
|---|---|---|---|
| `thick-straight-dark.y4m` | 82,945,158 | 180 | 6.00s |
| `thin-receding-grey.y4m` | 82,945,158 | 180 | 6.00s |
| `dark-blonde.y4m` | 82,945,158 | 180 | 6.00s |
| `blonde.y4m` | 82,945,158 | 180 | 6.00s |
| `long-brown.y4m` | 82,945,158 | 180 | 6.00s |
| `curly-blonde.y4m` | 69,120,978 | 150 | 5.00s |

Verify a rebuilt fixture against this table before trusting a test result from it:

```sh
head -c 90 tests/fixtures/camera/<name>.y4m   # header line
stat -c%s tests/fixtures/camera/<name>.y4m    # byte count
```

A byte count that differs by a whole multiple of 460,806 is a different frame count — usually a
different trim. A byte count off by a small amount is a different header, meaning different
colour range or aspect metadata, and the clip will not decode identically.

---

## The framing constraint

**The crop must preserve the top of the head.**

A crop that clips the hairline removes mask area that genuinely should be there. Every coverage
assertion made against that fixture is then measuring the crop, not the segmenter — and it
fails in the direction that looks like a segmentation bug, so it costs real time to diagnose.

This is the reason the conversion commands differ per clip and have to be recorded verbatim.
The sources were a mix of portrait and landscape phone footage, some carrying rotation
metadata, and each needed its own crop offset to keep the hairline inside the frame. A single
template command does not reproduce this set.

---

## Per-clip record

### `thick-straight-dark.y4m` — baseline

Black hair, thick and straight. The case everything is expected to work on, and the reference
the other five are read against.

**Lighting: backlit.** This matters and is easy to forget when reading a result from it. SPEC §4
records that hair colour measurement is dominated by the illuminant rather than by pigment, and
that changing only the background changed the reading. A backlit baseline is therefore not a
neutral-lighting reference — do not treat a colour result from this clip as the unbiased case.

<!-- TODO(fixture-cmd) -->
```
COMMAND NOT RECORDED — see "Missing conversion commands" below
```

### `thin-receding-grey.y4m` — sparse mask, neutral colour

Thin, receding, grey/white hair. The most important fixture in the set: it is where the
measured failures live. Exercises sparse-mask instability (D4, D5), neutrality detection (D7),
and the Studio handoff for masks too fine for a live preview (D10).

<!-- TODO(fixture-cmd) -->
```
COMMAND NOT RECORDED
```

### `dark-blonde.y4m` — mid-chroma control

Mid-chroma hair: the case where the rejected D9 hue-rotation approach *would* have worked. It
is in the set specifically as the **control** against the two ends where rotation failed — grey
and near-black, both near-zero chroma, where rotating the chroma vector leaves it near zero.

Without this clip a recolouring test cannot distinguish "the implementation is broken" from
"this input has no chroma to rotate".

<!-- TODO(fixture-cmd) -->
```
COMMAND NOT RECORDED
```

### `blonde.y4m` — high lightness, low chroma

High lightness with low chroma. Pairs with the grey fixture on the neutrality question from a
different direction: light but pigmented, rather than light and unpigmented.

<!-- TODO(fixture-cmd) -->
```
COMMAND NOT RECORDED
```

### `curly-blonde.y4m` — texture, light

Curly, light-coloured hair. Covers texture at the mask boundary.

**This is not a coily/afro-textured fixture and must not be used as one.** Different texture and
different chroma — see "Known gaps".

150 frames rather than 180. Any test asserting on frame counts or elapsed duration has to read
the clip's length rather than assume a shared one.

<!-- TODO(fixture-cmd) -->
```
COMMAND NOT RECORDED
```

### `long-brown.y4m` — high coverage, large mask

Long brown hair. The high-coverage end of the range, and the counterweight to
`thin-receding-grey`: the two together span the mask-size axis that D4 scales temporal
smoothing against, and that D5 gates on.

<!-- TODO(fixture-cmd) -->
```
COMMAND NOT RECORDED
```

---

## Missing conversion commands

The six `COMMAND NOT RECORDED` blocks above are **not** an oversight to be filled with a
plausible guess.

The conversion is lossy in the sense that matters here: source resolution, orientation,
rotation metadata and crop offset are all baked into the output and cannot be recovered from
the `.y4m`. Reconstructing them by inference would produce commands that look authoritative and
silently rebuild a *different* set — most likely with clipped hairlines, which is the exact
failure this document exists to prevent.

They need to be pasted in from the shell history of whoever ran them:

```sh
history | grep ffmpeg
```

For reference, the shape of the command and the flags involved:

```sh
ffmpeg -i <source> \
  -vf "transpose=<n>,crop=<w>:<h>:<x>:<y>,scale=640:480" \
  -pix_fmt yuv420p -r 30 -t <seconds> \
  <name>.y4m
```

- `transpose` / `-noautorotate` — for the portrait sources and those carrying rotation metadata
- `crop=w:h:x:y` — **the per-clip part**, chosen to keep the hairline in frame
- `-t` — 6s for five clips, 5s for `curly-blonde`

Recording the full command verbatim is what makes the set reproducible; recording only the crop
values is not enough, because the filter order changes what the offsets mean.

---

## Known gaps

Failure modes with **no fixture**, and therefore untested. Recorded here so the set is not
mistaken for complete. Also listed in the `camera-testing` skill.

| Missing | Leaves untested |
|---|---|
| coily / afro-textured hair | Texture coverage and the predicted bias risk. `docs/SPEC.md` §4 records this as **n=1 and unresolved**; nothing in this set changes that. `curly-blonde` is not a substitute. |
| bald | The no-hair path, and suggestion suppression (D11) |
| dark hair on a dark background | Low contrast at the mask boundary. SPEC §4 records background alone changing the colour reading. |
| fast movement | Temporal smoothing lag (D4) |

---

## Adding a fixture

1. Shoot or source a clip of a head, roughly centred, moving slightly.
2. Crop **keeping the top of the head in frame**, then scale to 640×480 at 30fps.
3. Add a section above with what it covers, its lighting, and the **exact** command.
4. Add its measured properties to the table.
5. Confirm it is gitignored before committing anything:
   `git check-ignore -v tests/fixtures/camera/<name>.y4m`
6. If it closes one of the gaps above, remove that row and update the `camera-testing` skill.
