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

### The ratio goes in LMS, not OKLab. Do not "simplify" it.

The illuminant is a per-channel gain on linear cone response, so the division has to happen
in LMS, **before** the cube root:

```
(k · hair) / (k · skin) = hair / skin          ✅ k cancels exactly
```

Doing the equivalent in OKLab — convert both, subtract — reads like the obvious combination
of "measure relative to skin" and "arithmetic in OKLab", and it does not work. OKLab is a
linear transform of LMS^(1/3), so:

```
(k·h)^⅓ − (k·s)^⅓ = k^⅓ · (h^⅓ − s^⅓)         ❌ k^⅓ survives
```

The measurement stays contaminated by the room, which is the exact failure D6 exists to fix.
`tests/colour.test.ts` demonstrates both halves with numbers and fails if the subtraction is
reintroduced. Cluster and threshold in OKLab, after the division.

Dividing by skin also divides out skin's own colour, so the ratio is multiplied by a
canonical skin value — otherwise a neutral grey divided by warm skin comes back blue, which is
wrong everywhere it is used. The residual is `subject skin / canonical skin`, which is
**correlated with skin tone**: small in chroma, larger in lightness. Reported lightness is
relative to the subject's skin, never absolute reflectance.

### Sample from face skin, not from the face-skin class

Measured: class 3 **includes lips, eyes and brows**. Their medians sit 0.02–0.36 from clean
skin in OKLab. Use the landmark contours to exclude them; a median estimator absorbs most of
the rest, but not all of it.

Other rules:

- All colour arithmetic in **OKLab**. Never sRGB. The LMS division above is upstream of
  OKLab, not an exception to this.
- **Sampling density scales inversely with coverage** (D8). A fixed stride gave 74 samples for
  a k=4 fit on sparse hair. Too thin to trust. Restrict sampling to the hair's own bounding
  box first — that lifts local density from 1.5% to ~50% and does most of the work — then
  size the grid from measured density to hold the valid-sample count near target.
- k-means seeded by luminance spread, so clusters map lowlight → highlight in order. Seeding
  by percentile also makes the fit **deterministic**, without which no fixture test can assert
  anything about the result.
- **No verdict is derived from the measurement** (D7, ADR 0005). No neutrality result, no
  suggested preset, no pre-selection, no ordering by measured proximity. Mirror opens on the
  picker and the user chooses. The measurement stays — it drives D9's window and it is the
  evidence base — but nothing turns it into a statement about the person.

  **Do not add one back on the strength of a threshold that separates the six fixtures.** Two
  versions of D7 did exactly that and each was wrong about a group not in the set: chroma alone
  reads *black* hair as unpigmented on 70–98% of readings (black measures lower chroma than the
  grey subject, 0.016 vs 0.017); the two-axis fix excludes black but reads `curly-blonde` as
  unpigmented on ~16%. The blocker is not the axes. It is that the error rate for unpigmented
  hair is **unmeasured at n=1** — one grey-haired subject in the whole set — and a claim whose
  error rate cannot be stated is unmeasured, not conservative. What reopening needs is in
  SPEC §8.
- Anything that does eventually suggest a colour is a **suggestion the user can correct**, never
  a silent default (D11). No suggestion is the limiting case of that, not an exception to it.

## Recolouring

**Set chroma from the target colour, scaled by per-pixel lightness. Do not rotate existing
chroma** (D9).

Rotation was tried and fails at both ends of the range: grey and near-black hair have
near-zero chroma, and rotating a zero-length vector leaves it zero. The hue slider had no
visible effect on either subject.

Preserve **relative** per-pixel lightness — the ordering and spacing of strand to strand.
That is what keeps strand detail and shine readable.

Do **not** preserve absolute lightness. It is the obvious reading, and it makes the headline
case impossible: black hair recoloured blonde stays black with a faint warm tint, and dark
hair asking to see itself blonde is the most likely real request this app receives.

The mechanism is the ramp. Each pixel's position within the hair's measured `[p5, p95]`
lightness window becomes its position on the target ramp, and the ramp supplies the absolute
lightness and the chroma. Dark strands take the lowlight, bright strands take the highlight,
and the whole range moves to where the target lives.

- Percentiles, not min/max. The extremes are specular highlights and shadowed roots, and a
  ramp stretched across those spends most of itself on pixels that barely exist.
- Widen a window narrower than ~0.09 before using it. Uniform hair can measure almost no
  spread, and a full ramp across that turns sensor noise into banding.
- **Do not clamp outside the window — extend the ramp.** 10% of pixels sit outside it by
  construction, and a clamp gives every one of them the same ramp entry. That is the definition
  of a flat block, and it is why multi-tone cannot fix one: the block is many pixels reading a
  single entry, so how much the ramp varies elsewhere is irrelevant. Outside the window, hold
  hue at the endpoint and continue lightness and chroma along the slope the ramp already has at
  that end. `rampSample` in `src/colour/ramp.ts` is the specification; `recolour.frag`
  implements it.

  **Measure the tail before choosing how to treat it.** The clamped *fraction* says nothing
  about whether the clamped pixels differed from each other, and only their spread decides what
  any remapping can give back. Measured: the bright tail is ~4x deeper than the dark one and
  carries 10–18% of the window width in spread, against 1–11% below — 1% on
  `thick-straight-dark`, 3% on `dark-blonde`. Every prior discussion here, including the spec,
  had aimed the fix at the dark end. A symmetric knee sized for it would have compressed
  in-window contrast to recover nearly nothing on the two darkest fixtures.

  **Chroma has to keep falling out there, or shine renders as hair colour.** `p5–p95` discards
  specular highlights deliberately and the bright tail is where they live; freezing chroma at
  the endpoint stops the specular rolloff exactly where it should continue. Extending its slope
  desaturates 28–58% at the measured tail depths and reaches neutral at +0.42t.
- Chroma scales with lightness and eases off at the very top: the brightest pixels on hair are
  specular, and holding full chroma there looks like dyed plastic.
- **A target is multi-tone: stops of lightness, hue and chroma, interpolated along the ramp.**
  Real hair changes hue root to tip — cooler and duller in the lowlights, warmest at the
  highlights — and one hue across the range is a swatch stretched over a head. Interpolate
  polar (L, C, h), not Cartesian in a/b: interpolating a/b passes near the neutral axis and
  washes out through the middle of a transition. Interpolate hue the short way round.

### Preset lightness envelopes: width is anchored, level is not

**Rule: a preset's lightness envelope is as wide as the window it maps from, and its level stays
whatever was approved by eye.** Widen downward, hold the highlight. Seven presets sit at
**0.368**; silver is exempt, below.

**Know which width you are matching — there are two and they differ by 5%.** The shader divides
by `uRange`, percentiles of the **normalised** samples, mean **0.368** across the four sound
fixtures (SPEC §4.8). The raw mean is **0.349**. Since `u = (raw pixel L − uRange.low) / width`,
the slope against the actual frame pixels is envelope width over the *normalised* width, so
0.368 is unit slope today.

**This first shipped at 0.350 and that is a trap-5 entry, kept deliberately.** 0.350 was carried
forward from a "~0.35" that predated the measurement; the floors were computed from it and the
table was then read as agreeing rather than as the source. It coincides with the raw column, so
the realised slope was 0.95 while the write-up said 1.00. **The tell: the number existed before
the instrument did.** When a value survives a measurement unchanged, establish whether it was
derived from it or merely compatible with it, and say which.

**§8 still forces a re-check, in the other direction.** No width is correct both before and after
that fix. After it the denominator becomes the raw 0.349 and 0.368 renders at 1.054 — amplifying,
where 0.350 was compressive. 0.368 is chosen so the value being judged is correct in the state it
is judged in.

**Why width is anchorable.** Envelope width over window width *is* the mapping's slope, and unit
slope is what preserves per-pixel contrast instead of compressing or amplifying it. Presets
spanned 0.18–0.26 against windows of 0.33–0.39, so every recolour compressed strand-to-strand
contrast by about a third.

**The reason is NOT "real hair spans 0.35".** That is an appeal to a measurement in the wrong
space. The window width enters as the slope's denominator, not as a fact about hair.

**Why level cannot anchor, and what happens if you try.** Within-shade spread beats the
between-shade signal: raw p5 across three blonde fixtures runs **0.211–0.398**, and p5 is shadow
depth in a clip rather than pigment — the backlit black-haired fixture measures *lighter than
dark blonde* un-normalised. Anchor level from these numbers and you get dark blonde darker than
jet. Only width.

**The space caveat.** Window widths are D6-normalised; envelopes are absolute output lightness.
The residual scales widths rather than offsetting them (it is multiplicative), and the ratio is
measured per fixture in SPEC §4.8: **0.889–0.991 on five of six, 0.663 on `curly-blonde`** —
whose raw width is normal and whose normalised width is inflated by the skin reference that is
already the worst thing about that fixture. Near 1, so the anchor carries between the spaces.

**The anchor is conditional on the current shader space mismatch (SPEC §8).** The shader compares
a raw pixel lightness against a normalised window, so 0.368 is that normalised width. If §8 is
fixed, `t` is computed differently, the denominator becomes the raw 0.349, and **the envelopes
must be re-derived in that same change** — up to 11% on five fixtures, 34% on `curly-blonde`. §8 says
so at its own end too, so the fix cannot silently invalidate this.

**8-bit sRGB bounds how dark a floor can go, and that bound applies only where it was derived.**
The encode runs out of codes near black, so an OKLab step that should be visible lands on no code
and the dark end goes flat. One equation, because width *is* the end slope:
`floor >= (L* + depth·high) / (1 + depth)`. Derivation in SPEC §4.9.

- **Scope it to the presets it was derived from.** It came from jet and dark brown clipping, and
  it is applied to jet and dark brown. Generalising it to `min(anchor, high − floor(high))` for
  every preset is cleaner and was tried — it moved chestnut, auburn and platinum, which had been
  judged by eye and were fine, and made a pair worse that nobody had reported. **That is ADR
  0004's error in a new place: a correction applied beyond the variation it was derived from.**
  Preset values are the one part of this project that is not derivable, so a rule that overrides
  an approved eye judgement is out of scope, not better.
- **Depth is p95.** Mean-of-clamped is the statistic §4.6 criticises; a single deepest pixel is
  n=1, which is what closed D7; p99 collapses onto the max when a reading has few clamped
  samples. p95 and p99 give the same practical ladder, so the criterion decides nothing.
- **`thin-receding-grey` leaves the depth term**, for the same reason it leaves the width anchor:
  depth in window widths divides by that fixture's own window, and grey's is the narrowest
  because the hair is sparse and the window unrepresentative.
- **Scoping moves the tight pair rather than removing it.** `darkbrown → chestnut` now sits at
  rendered gap 9, where uniform application put `chestnut → auburn` at 9. Both have a gap-9 pair;
  scoping keeps the approved values.
- **State units.** Spreads, depths and window widths are OKLab L; depth over that fixture's own
  window width is in window widths, written `t`. 0.025 and 0.025t were once printed side by side
  meaning different things.

**Hue and chroma cannot substitute for lightness — measured, negative, and it will be proposed
again.** Decomposed at the shadowed end, jet/darkbrown scores 7 (1 from ΔL, 5 from chroma+hue)
and chestnut/auburn scores 13 (7 from ΔL, 5 from chroma+hue). **Both pairs get exactly 5 codes
from chroma+hue.** Holding L equal, that axis yields 5–8 codes at every lightness from 0.127 to
0.50 — weak everywhere, not only near black. Pushing dark brown's chroma to `long-brown`'s
measured 0.049, its hue to chestnut's 40°, and jet's hue to 65° moved the gap by **zero codes**.

**Silver is exempt, and the exemption is enforced by a test.** Its floor is held at 0.52 because
0.46–0.68 read as **mousy brown** against warm skin — a finding SPEC records as one no instrument
would have caught and no test could have anticipated. Widening it would put the floor at 0.372,
below a value already judged wrong. The reason generalises: at peak chroma 0.011 lightness
carries the whole perception of the shade, so a near-achromatic preset cannot spend level to buy
contrast. Jet is *not* exempt despite the same shape of history — it has chroma to carry it.

**Level changes that are conventions must be labelled as conventions.** `darkbrown`'s highlight
sits at the midpoint of jet's and chestnut's because it is by name the shade between them. That
is a tie-break, not an anchor: no measurement supports it, the other floors do not obey the same
spacing, and it is defensible only until someone looks at it.

**Equal widths remove disjoint envelopes.** Two presets now differ by an offset, and adjacent
shades necessarily overlap. Assert ordering per ramp position — `silver(t) > jet(t)` — not floor
against ceiling: both presets read the same window on the same frame, so a strand takes the same
`t` under each, and cross-position comparison is a lowlight under one against a highlight under
the other. **Check what else the old assertion was carrying before replacing it.** The silver/jet
bound held both shade ordering and the mousy-brown finding; only ordering survives the move to
per-position, and the perceptual half had to be re-asserted separately as a silver-specific
test.

### Preset chroma comes from measured hair, not from the eye

**Rule: a preset's peak chroma is set near what real hair of that shade measures, and platinum
is the reference for the chroma-to-lightness ratio.** Do not tune chroma upward by eye without
re-anchoring it — that is how it drifts back.

The measured anchors, from `docs/SPEC.md` §4.4: black 0.016, grey 0.017, curly-blonde 0.025,
dark-blonde 0.043, long-brown 0.049, blonde 0.064. Nothing in the fixture set exceeds 0.064.

Presets that ignored this read as dye. Blonde peaked at 0.104 and dark blonde at 0.090 —
roughly double the measured values — and rendered as yellow and mustard respectively.
**Mustard is what too much chroma for the lightness looks like.** Platinum was the only shade
judged to read as hair, at peak chroma 0.024 against grey's measured 0.017, a chroma-to-
lightness ratio of about 0.032; blonde was at 0.14, four times that.

Auburn is the one preset with no fixture, so it is allowed past the measured maximum — a red
dye job legitimately exceeds anything in the set — but stays inside the same order of
magnitude. `tests/ramp.test.ts` caps every preset at 0.09.

**Root-to-tip travel is anchored the same way.** Measured from the k-means end clusters, which
are ordered lowlight to highlight by construction: hue travel **11–22°**, lowlight-to-peak
chroma ratio **0.49–0.88**. Presets travel 14° and hold a ratio of 0.62.

Exclude the achromatic fixtures when measuring hue — `atan2(b, a)` is noise at the chroma black
and grey carry, and `thick-straight-dark` reported −16.9°, hair cooling towards the tip. Gate on
a 0.02 chroma floor and report the qualifying count beside the figure.

**The coefficient this replaced was reasoned, not measured.** `chromaScaleAt` was `0.3 + 0.7t` —
lowlight at 30% of peak, from "a strand in shadow shows less of its colour". True in direction,
about half the real value, and it made preset lowlights *more* desaturated than real hair's
darkest tone. That is the second principle here that sounded right and measured wrong, after
D6's scope. **Where a coefficient encodes a claim about what hair does, that claim is measurable
— measure it.**

The corollary is the hue ceiling: **it tightens as chroma rises.** At chroma 0.013 the hue
barely shows, which is why platinum reads right at 88°. At chroma 0.10, hue 90° is
unmistakably yellow. Anything peaking above chroma 0.03 stays at or below 80° — real blonde is
a desaturated gold-brown. Near-achromatic shades keep the wider band.

### Hair pigment lives in the warm quadrant

**Silver shipped at OKLab hue 250° and rendered as slate blue.** The reasoning was that "cool"
is the opposite of the "neon warm" it was being corrected away from. For hair that is wrong:
silver and white hair are achromatic or very slightly warm, and blue is the specific hue that
reads unmistakably as fake.

Keep every stop in **20–100°** — reds through oranges to yellows. `tests/ramp.test.ts` asserts
it on every preset. For achromatic shades the hue only decides which way a tiny residual leans,
so pick warm and keep chroma below what real unpigmented hair measures: the grey-haired subject
read 0.017 (SPEC §4.4), so silver peaks at 0.013.

When re-tuning presets, **change one axis at a time.** These are judged by eye, and a revision
that moves lightness and hue together cannot be judged on either. A multi-tone draft widened
all eight lightness envelopes while adding hue variation; the tests caught it because jet's
highlight stopped being darker than blonde's lowlight. The later width widening moved all eight
envelopes too, and was fine for the opposite reason: hue and chroma did not move at all, the
amount was derived rather than picked, and no highlight moved.

## Known-unresolved

- Coily hair passed the mask test at n=1. That is not a general claim. Widen the sample before
  asserting anything about texture coverage.
- Illuminant vs camera processing is not separated as the cause of the colour shift. The fix
  above is robust either way, so this is not blocking, but do not write copy claiming to know.
