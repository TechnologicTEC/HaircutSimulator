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

```
ffmpeg -i VID_20260903_195214.mp4 -vf "scale=640:480:force_original_aspect_ratio=increase,crop=640:480:(iw-640)/2:0" -pix_fmt yuv420p -an -t 6 tests\fixtures\camera\thick-straight-dark.y4m
```

### `thin-receding-grey.y4m` — sparse mask, neutral colour

Thin, receding, grey/white hair. The most important fixture in the set: it is where the
measured failures live. Exercises sparse-mask instability (D4, D5), neutrality detection (D7),
and the Studio handoff for masks too fine for a live preview (D10).

```
ffmpeg -i 20260904_171446.mp4 -vf "scale=640:480:force_original_aspect_ratio=increase,crop=640:480:0:150" -pix_fmt yuv420p -an -t 6 tests\fixtures\camera\thin-receding-grey.y4m
```

### `dark-blonde.y4m` — mid-chroma control

Mid-chroma hair: the case where the rejected D9 hue-rotation approach *would* have worked. It
is in the set specifically as the **control** against the two ends where rotation failed — grey
and near-black, both near-zero chroma, where rotating the chroma vector leaves it near zero.

Without this clip a recolouring test cannot distinguish "the implementation is broken" from
"this input has no chroma to rotate".

```
ffmpeg -i 20260904_172325.mp4 -vf "scale=640:480:force_original_aspect_ratio=increase,crop=640:480:0:250" -pix_fmt yuv420p -an -t 6 tests\fixtures\camera\dark-blonde.y4m
```

### `blonde.y4m` — high lightness, low chroma

High lightness with low chroma. Pairs with the grey fixture on the neutrality question from a
different direction: light but pigmented, rather than light and unpigmented.

```
ffmpeg -i 20260904_161039.mp4 -vf "scale=640:480:force_original_aspect_ratio=increase,crop=640:480:0:150" -pix_fmt yuv420p -an -t 6 tests\fixtures\camera\blonde.y4m
```

### `curly-blonde.y4m` — texture, light

Curly, light-coloured hair. Covers texture at the mask boundary.

**This is not a coily/afro-textured fixture and must not be used as one.** Different texture and
different chroma — see "Known gaps".

150 frames rather than 180. Any test asserting on frame counts or elapsed duration has to read
the clip's length rather than assume a shared one.

```
ffmpeg -i 20260904_172200.mp4 -vf "scale=640:480:force_original_aspect_ratio=increase,crop=640:480:0:210" -pix_fmt yuv420p -an -t 6 tests\fixtures\camera\curly-blonde.y4m
```

### `long-brown.y4m` — high coverage, large mask

Long brown hair. The high-coverage end of the range, and the counterweight to
`thin-receding-grey`: the two together span the mask-size axis that D4 scales temporal
smoothing against, and that D5 gates on.

```
ffmpeg -i 20260904_171701.mp4 -vf "scale=640:480:force_original_aspect_ratio=increase,crop=640:480:0:180" -pix_fmt yuv420p -an -t 6 tests\fixtures\camera\long-brown.y4m
```

---

## About the conversion commands

All six share a shape:

```sh
ffmpeg -i <source> \
  -vf "scale=640:480:force_original_aspect_ratio=increase,crop=640:480:<x>:<y>" \
  -pix_fmt yuv420p -an -t 6 <name>.y4m
```

`scale` with `force_original_aspect_ratio=increase` fills 640×480 and overflows one axis;
`crop` then takes the 640×480 window. **The crop offset is the per-clip part**, and it is
chosen to keep the hairline in frame — `y` runs from 0 to 250 across the set. No clip needs
`transpose`: the scale-and-crop handles both portrait and landscape sources.

Recording the command verbatim is what makes the set reproducible. Recording only the offsets
is not enough, because filter order changes what they mean.

### `curly-blonde` is shorter than its command asks for

Its command passes `-t 6`, but the fixture is 150 frames — 5.00s. The source clip ran out
before the 6-second limit, so the duration is a property of the source, not of the command.

This matters when rebuilding: **re-running that command against a longer re-shoot produces 180
frames, not 150**, and the integrity test in `tests/camera/mirror.spec.ts` will fail against the
recorded 150. That failure points at the fixture, which is correct, but the fix is to update the
frame count in this file and in `tests/camera/fixtures.ts` — not to re-cut the clip to match a
number that was only ever incidental.

---

## Derived fixtures: the resolution sweep

Not part of the standing set. These are generated on demand, measured, and deleted — they are
recorded here because the measurement in SPEC section 4.7 is otherwise unreproducible.

**Why they have to exist.** Chrome's fake-capture device is hard-capped at the Y4M file's own
size: `getCapabilities()` reports the file's dimensions as the maximum, and `{width:{exact:1280}}`
against a 640x480 file throws `OverconstrainedError`. The six standing fixtures are all 640x480,
so nothing in the set can exercise a higher resolution. Feeding an upscaled frame through an
offscreen canvas instead was rejected: it changes the texture-upload path, so the cost measured
would not be the cost that ships.

```
cd tests/fixtures/camera
for spec in 640x480 1280x720 1920x1080; do
  w=${spec%x*}; h=${spec#*x}
  ffmpeg -y -i dark-blonde.y4m -frames:v 90 -vf "scale=${w}:${h}:flags=lanczos" \
    -pix_fmt yuv420p "res-${spec}.y4m"
done
```

90 frames is three seconds, which loops. That is enough: the phase timers are rolling 120-sample
windows (~4s), and the loop discontinuity affects wobble, not per-frame cost. Sizes are 41MB,
124MB and 280MB.

`dark-blonde` is the source because it is the primary judgement fixture — short-haired male is
the target user. The 640x480 rung is regenerated from it rather than reusing `dark-blonde.y4m`
directly, so all three rungs are the same 90 frames through the same encoder and the only
variable in a row is pixel count.

**The 4:3 source is stretched to 16:9, not cropped.** Cropping to 16:9 would cut the top of the
head off, which is unusable in a hair app. The face is therefore wider than life in the two
upper rungs. That is a content artefact and does not affect what the sweep measures, because
per-pixel cost is a function of pixel count.

**Run them with `?res=`, or the sweep measures nothing.** The app asks for `width: { ideal: 640 }`
and Chrome honours that by scaling a 1080p source *down*, so without the flag all three rungs
negotiate 640x480 and return a flat table that looks like a finding. See trap 4 in the
`camera-testing` skill.

**Delete them when the measurement is done.** They are gitignored twice over — by the
`tests/fixtures/camera/*` block and by `*.y4m` — but they are 446MB of video of a real person
and there is no reason to keep them lying around between sweeps.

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

## On-demand local clips — NOT members of the standing six

`local-webcam-static.y4m` and `local-webcam-motion.y4m` are a pair shot on the developer's own
webcam. They are **not fixtures of the standing set** and must never be added to `FIXTURES` in
`tests/camera/fixtures.ts`.

Why they are kept separate:

- They would add two Playwright projects to every run of the main suite, on files 6.7× the size
  of the others.
- `fullRunReporter` derives its expected coverage from `FIXTURES`, so adding them would change
  the denominator of the pass count that goes into commit messages — the exact drift that
  reporter exists to prevent.
- **Their numbers are not comparable to the six.** Different camera, 1920×1080 rather than
  640×480, and FULL rather than LIMITED colour range. A row for either in the `docs/SPEC.md`
  §4.4 or §4.6 tables would be misleading rather than informative, and must not be added.

What they are for: checking that the pipeline still behaves on the hardware actually in use,
after a change has passed on the six.

```
npm run test:cam                       # the six, first — this is the gate
npm run test:cam:local                 # then both local clips
npm run test:cam:local -- --project=static
npm run test:cam:local -- --project=motion
```

Harness: `playwright.local.config.ts`, `tests/local/clip.ts`, `tests/local/webcam.spec.ts`. It
asserts only what holds on any clip — mask stays on the GPU (D1), a colour reading is produced,
one segmenter and one render graph, nothing leaves the device, frame rate above the 15fps hard
floor — and prints everything else rather than asserting it.

### What these clips do not establish

**Illuminant versus camera processing stays unresolved, because the phone control was not
shot.** The `hair-pipeline` skill records this as a known-unresolved item: SPEC §4 finds the
colour reading dominated by illuminant and camera processing rather than by pigment, and does
not separate the two. Separating them needs the same head, same room and same lighting recorded
on two cameras back to back, so that the illuminant is held constant and only the camera varies.
That pair was scoped and then not shot.

**So a difference between these clips and the other six is not attributable to the camera.**
Camera, resolution, colour range, room, lighting, day and subject all differ at once. Any
reading that differs is confounded across every one of those, and reporting it as a camera
finding would be wrong.

**They close no hair-coverage gap.** The subject's hair is dark blonde, a shade already
represented by `dark-blonde` in the standing set. These are camera-and-motion fixtures, not
hair-type fixtures, and none of the rows in "Known gaps" above is affected by them.

**They are the only fixtures in the tree that are not `XCOLORRANGE=LIMITED`.** FULL was kept
deliberately: these are not compared against the six, so there is no comparability benefit to
converting, and full→limited would discard roughly 15% of the code range for nothing. The
consequence is that decoded pixel values are not on the same scale as the six. **Anyone reading
a difference between these and the standing set is looking at an encoding difference before
they are looking at anything else.**

### Shared conditions

Both clips, one sitting, nothing changed between them:

| | |
|---|---|
| Camera | USB2.0 FHD UVC WebCam, 1080p 16:9 30fps mode |
| Capture | Windows Camera app |
| Settle | camera left running ~30s before each take, so AE/AWB had converged |
| Recorded | ~20s per take; first 5s dropped again at conversion (`-ss 5`) |
| Source | `yuvj420p`, `color_range=pc` (full), **variable frame rate** — `r_frame_rate` 60/1 against `avg_frame_rate` 29.5 (static) and 29.6 (motion) |
| Subject | dark blonde hair |

The source being VFR is not optional to fix: Y4M declares a single rate in its header, so a
variable-rate source has to be conformed on the way in. That is what `-fps_mode cfr -r 30` does.

### Measured properties

Read from the Y4M headers and file sizes, not from the conversion commands.

Both share: `1920×1080`, `30fps`, progressive (`Ip`), `A1:1`, `C420jpeg`, **`XCOLORRANGE=FULL`**,
**77-byte header**, 3,110,406 bytes per frame.

| Clip | Bytes | Frames | Duration |
|---|---|---|---|
| `local-webcam-static.y4m` | 559,873,157 | 180 | 6.00s |
| `local-webcam-motion.y4m` | 559,873,157 | 180 | 6.00s |

The header is **77 bytes against the standing six's 78**, because `W1920 H1080` is two
characters longer than `W640 H480` while `XCOLORRANGE=FULL` is four shorter than `=LIMITED`.
Header length is measured per clip in `tests/local/clip.ts`; nothing may assume one constant
across a set that is no longer uniform.

### `local-webcam-static.y4m` — boundary instability, motion removed

Sitting still: natural breathing, no gross head motion, same pose at the start and end of the
take so the loop point is continuous.

This is the clip that **separates boundary instability from subject motion**, which no fixture
in the standing set can do — every one of the six has a moving head, so the wobble they measure
(2,000–2,600px) is mostly the subject.

**It gives a wobble floor for this camera at this resolution only.** Mask pixel counts scale
with resolution and absolute wobble scales with perimeter, so a floor measured at 1920×1080 is
not in the same units as the six at 640×480 and **does not transfer to them**. The recorded gap
in "Known gaps" — no static-subject fixture, so D5 cannot be thresholded across the set —
**stays open**, and its row must not be removed on account of this clip. What this gives is the
first number on the project that isolates boundary instability at all, in one regime.

```
ffmpeg -ss 5 -i <source>.mp4 -vf "scale=in_range=full:out_range=full" -pix_fmt yuv420p -fps_mode cfr -r 30 -an -t 6 tests/fixtures/camera/local-webcam-static.y4m
```

### `local-webcam-motion.y4m` — tracking, rotation, smoothing lag

Slow head turns side to side and up and down — the movement of someone checking a haircut in a
mirror. Covers tracking, face detection under rotation, temporal smoothing lag (D4), and whether
the recolour holds at angles.

**This is not a wobble floor and must not be used as one.** Its wobble is subject motion by
design, which is the confound the static clip exists to remove.

```
ffmpeg -ss 5 -i <source>.mp4 -vf "scale=in_range=full:out_range=full" -pix_fmt yuv420p -fps_mode cfr -r 30 -an -t 6 tests/fixtures/camera/local-webcam-motion.y4m
```

### Notes on the conversion

- **`scale=in_range=full:out_range=full` converts nothing** — it states the range explicitly at
  both ends so ffmpeg guesses neither, and the Y4M is tagged to match the samples it contains.
- **Never use `-color_range tv` here.** It sets the tag without touching the samples, so
  full-range data would be mislabelled, the decoder would expand 16–235 a second time, and the
  result is crushed blacks and clipped whites that read as a camera characteristic.
- **`-fps_mode cfr` rather than `-vsync cfr`.** `-vsync` was removed in ffmpeg 8; the commands
  for the standing six predate that and do not resample at all, so they are unaffected.
- No scale and no crop: the point of these clips is the resolution and quality actually in use,
  and changing either defeats it. The framing constraint therefore had to be met while
  recording — there is no crop to fix a clipped hairline afterwards.

---

## Adding a fixture

1. Shoot or source a clip of a head, roughly centred, moving slightly.
2. Crop **keeping the top of the head in frame**, then scale to 640×480 at 30fps.
3. Add a section above with what it covers, its lighting, and the **exact** command.
4. Add its measured properties to the table.
5. Confirm it is gitignored before committing anything:
   `git check-ignore -v tests/fixtures/camera/<name>.y4m`
6. If it closes one of the gaps above, remove that row and update the `camera-testing` skill.
