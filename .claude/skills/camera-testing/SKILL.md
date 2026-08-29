---
name: camera-testing
description: How to test camera-dependent features in this repo without a live webcam, using fake video device fixtures. Use this skill whenever writing, running or debugging tests that touch getUserMedia, the video element, MediaPipe segmentation, mask stability, or anything under src/vision/ — and whenever a change could plausibly affect what the camera pipeline produces, even if the change itself looks unrelated. Also use when a feature "works on my machine" but needs a reproducible check.
---

# Camera testing

A live webcam is not a test fixture. It varies by lighting, distance, and who is sitting in
front of it, which makes every result unreproducible. Use fake device input instead.

## Secure context

`getUserMedia` requires HTTPS or localhost. `file://` will not work. Local dev must be served,
not opened. `npm run dev` handles this.

## Fake webcam

Chrome accepts a video file as a camera:

```
--use-fake-ui-for-media-stream          # auto-grant permission, no prompt
--use-fake-device-for-media-stream
--use-file-for-fake-video-capture=<path>.y4m
```

The file must be Y4M. Convert with:

```
ffmpeg -i input.mp4 -pix_fmt yuv420p -s 640x480 output.y4m
```

Fixtures live in `tests/fixtures/camera/`. They are large — keep them in Git LFS or generate
them from source clips with a script; do not commit raw Y4M to the main tree.

## Required fixture set

Every fixture is a few seconds of a head, roughly centred, moving slightly. The set exists to
cover the failure modes actually found, not to be exhaustive.

| Fixture | Covers |
|---|---|
| `thick-straight-dark.y4m` | baseline; the case everything works on |
| `coily-dark.y4m` | texture coverage — the predicted bias risk |
| `thin-receding-grey.y4m` | sparse mask instability, and neutral colour |
| `dark-hair-dark-bg.y4m` | low contrast at the mask boundary |
| `bald.y4m` | the no-hair path, and the suggestion suppression |
| `moving-fast.y4m` | temporal smoothing lag |

The grey and coily fixtures are the important ones. They are where the measured failures live.

## Thresholds

From Spike 2, measured at 640×480. These are the current gates; change them only with a new
measurement.

- Frame rate ≥ 24fps on the baseline fixture. Below 15 is a hard failure.
- Absolute boundary wobble, not relative CV. Relative CV punishes small masks — see the
  `hair-pipeline` skill.
- Coverage is face-normalised, never frame-normalised. Frame-relative coverage varied 4× on
  one head from distance alone and is meaningless as an assertion.
- Colour assertions must be relative to sampled skin, never absolute hex. Absolute hex values
  are contaminated by illuminant and will pass or fail depending on the room the fixture was
  shot in.

## What to assert

Good assertions: mask is present, coverage is in range, wobble is under threshold, neutrality
detector fires on the grey fixture, suggestion is suppressed on the bald fixture, Studio
handoff triggers on the thin fixture.

Bad assertions: exact pixel counts, exact hex values, exact frame rates. All of these vary
with hardware and encoding.

## Regression rule

No change under `src/vision/` or `src/pipeline/` ships without running the full fixture set.
A change that improves the baseline while degrading the grey or coily fixture is a regression,
not an improvement — those are the cases the product is most at risk of failing.

## Manual pass

Some things the fixtures cannot check. Before shipping a camera change, once, by hand:

- Permission denial is handled and explained, not left as a blank screen.
- Camera in use by another app produces a useful message.
- Mobile Safari: check orientation and that the video actually plays inline.
- Reduced-motion preference is respected.

## Diagnostic tool

`tools/hair-mask-spike.html` is the original diagnostic. It shows live mask, edge, and
recolour views plus coverage, jitter and colour clusters. Use it to investigate a fixture
failure interactively. It is not shipped and does not follow repo conventions — it predates
them.
