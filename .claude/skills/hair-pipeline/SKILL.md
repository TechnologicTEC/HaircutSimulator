---
name: hair-pipeline
description: Conventions for hair segmentation masks, colour measurement, recolouring, and the WebGL pixel pipeline in this repo. Use this skill whenever touching anything under src/vision/, src/pipeline/ or src/colour/, whenever writing or changing a shader, whenever handling a segmentation mask, and whenever reading or applying hair colour — including when the task sounds like ordinary frontend work but happens to touch the camera pipeline. These conventions come from measured findings; violating them reintroduces bugs that were already diagnosed.
---

# Hair pipeline

All of this traces to measurements in `docs/SPEC.md` §4. If you want to change a rule here,
re-run the measurement first.

## Segmentation

Model is MediaPipe Tasks Vision `ImageSegmenter` with `selfie_multiclass_256x256`.
Classes: `0` background, `1` hair, `2` body-skin, `3` face-skin, `4` clothes, `5` other.

- The returned category mask is **at input resolution**, not 256×256. MediaPipe upscales.
  Read `categoryMask.width/height`; never hardcode.
- Always `result.close()`. Leaking these will stall the pipeline.
- Class `3` (face-skin) is not incidental. It is the illuminant reference — see Colour below.

## Mask representation

Masks are `Float32Array` in 0..1, always. Never booleans, never `Uint8Array`, even
immediately after extraction where every value happens to be 0 or 1.

The raw category mask is strictly binary — measured edge softness on the unprocessed mask is
0.0%. Real hair edges are semi-transparent, so **feathering is mandatory, not optional** (D3).
Applying a hard mask produces a cut-out-with-scissors edge where the recolour stops dead.

## Temporal smoothing

Exponential moving average across frames, with the smoothing factor **scaled by mask size** (D4).

Sparse hair is almost entirely boundary with no stable interior, so it needs substantially
more smoothing than thick hair to reach the same absolute stability. Measured: thick hair
~480px of wobble at 1.1% CV; sparse hair ~390px at 8.4% CV. Nearly identical absolute
instability, wildly different relative numbers. A fixed constant is wrong at one end.

## Quality gating

Gate on **face-normalised coverage plus absolute boundary wobble** (D2, D5).

Never gate on frame-relative coverage. Coverage varied 4× on one head purely from camera
distance. Never gate on relative CV — it penalises small masks for being small.

When the gate fails, do not degrade silently. Route the user to Studio mode with an
explanation (D10). A flickering mask is worse than an honest handoff.

## The pixel pipeline

**All per-pixel work runs in a WebGL2 fragment shader.** Never a JS loop over `ImageData` (D1).

Measured: a JS box blur plus OKLab round-trips dropped the pipeline from 36fps to 13fps.
Both operations are effectively free on the GPU. This covers feathering, recolouring,
compositing, and anything added later.

If you find yourself writing `for` over `imageData.data`, stop and write a shader.

## Colour measurement

**Measure hair colour relative to face-skin sampled from the same frame** (D6). Never absolutely.

The evidence: a dark-haired subject and a grey-haired subject produced `#96796d` and
`#97796d` — one unit apart in one channel. Two genuinely different inputs converged on an
identical output, meaning the measurement was dominated by what they shared (room, camera)
rather than what distinguished them. Warm bias also scaled with lightness (R−B of 18, 22, 32,
41 across clusters), the signature of reflected illuminant rather than pigment. Changing only
the background changed the reading.

A ratio against skin cancels any shared multiplicative factor — illuminant, exposure, white
balance — so it is correct without needing to know which one is responsible.

Other rules:

- All colour arithmetic in **OKLab**. Never sRGB.
- **Sampling density scales inversely with coverage** (D8). A fixed stride gave 74 samples for
  a k=4 fit on sparse hair. Too thin to trust.
- k-means seeded by luminance spread, so clusters map lowlight → highlight in order.
- **Detect neutrality explicitly** (D7). After normalisation, chroma below threshold reports
  "grey / white / unpigmented". Never emit a brown hex for grey hair — that is a confident
  wrong answer, and it lands on exactly the users who most need care.
- The detected colour is a **suggestion the user can correct**, never a silent default (D11).

## Recolouring

**Set chroma from the target colour, scaled by per-pixel lightness. Do not rotate existing
chroma** (D9).

Rotation was tried and fails at both ends of the range: grey and near-black hair have
near-zero chroma, and rotating a zero-length vector leaves it zero. The hue slider had no
visible effect on either subject.

Preserve per-pixel **lightness** unchanged. That is what keeps strand detail and shine
readable. Multi-tone colour comes from mapping the lightness histogram onto a colour ramp, so
dark strands take the lowlight and bright strands take the highlight.

## Known-unresolved

- Coily hair passed the mask test at n=1. That is not a general claim. Widen the sample before
  asserting anything about texture coverage.
- Illuminant vs camera processing is not separated as the cause of the colour shift. The fix
  above is robust either way, so this is not blocking, but do not write copy claiming to know.
