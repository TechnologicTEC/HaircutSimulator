# Hairstyle try-on — architecture spec

Status: draft 1, written after Spike 2 (hair mask feasibility).
Everything in "Findings" is measured. Everything in "Decisions" traces to a finding.

---

## 1. What this is

A web app where a user can see what different haircuts and hair colours look like on
them, using their own camera. Male styles for v1.

Two audiences, in this order:

1. The author, and friends, actually deciding on a haircut.
2. Internship reviewers reading the repo.

The second audience means the reasoning has to be legible, not just the code. Decisions
get written down (see `docs/decisions/`), including the ones that closed off features.

---

## 2. The constraint that shapes the whole product

The camera shows the user's **real hair**. Any restyle has to either cover it or delete it.

- **Covering** is cheap. Draw longer hair over shorter hair and the original is hidden.
- **Deleting** is expensive. Showing a buzz cut on someone with medium hair requires
  reconstructing the scalp, hairline, ears, and background behind where hair used to be,
  temporally stable, in ~33ms per frame. That is not achievable on consumer hardware.

Most of the styles this product cares about (buzz, fade, taper, crop) are **shorter** than
what a typical user arrives with. So deletion is the main case, not an edge case.

This is why the product has two modes rather than one.

---

## 3. Product shape

### Mirror mode — live, client-side, free, unlimited

Real-time camera preview. Runs entirely in the browser. No network calls, no server, no quota.

- Multi-tone hair recolouring, tracking the head at any angle
- Current hair colour detection. No suggestion in v1: the picker opens unselected (D7, D11)
- Framing and quality guidance
- (v2) 3D overlay styles that are *longer* than the user's current hair

### Studio mode — frozen frames, server-side, quota-limited

User captures still frames, which are sent for generative restyling. Returns in seconds.

- All styles, including everything shorter than current hair
- Multi-angle: capture three frames (front, left ¾, right ¾) while the user turns, generate
  each. Delivers "see it from the side" without any real-time requirement.
- Consistency across the three frames is imperfect. Say so in the UI rather than hiding it.

### The framing users see

Mirror is the **mirror**. Studio is the **photo shoot**. That maps onto how a real barber
consultation works, so the split reads as designed rather than apologetic.

---

## 4. Findings from Spike 2

Measured with `tools/hair-mask-spike.html`, MediaPipe Tasks Vision ImageSegmenter,
`selfie_multiclass_256x256`, hair = class 1. 640×480 input.

| Subject | Coverage | Jitter (30f CV) | FPS | Verdict |
|---|---|---|---|---|
| Author, thick dark hair, varying distance | 5.1% – 21.8% | 0.6 – 1.1% | 36–38 | pass |
| Coily dark hair | 14.2% | 1.1% | 30 | pass |
| White/grey, receding, thin | 1.3 – 1.5% | 3.9 – 8.4% | 32–33 | unstable |
| Author + JS feather 6px + max smoothing | 20.3% | — | 13 | too slow |

Additional observations:

- **Returned mask resolution is 640×480**, matching input. The model runs at 256×256
  internally and MediaPipe upscales. Do not assume 256×256 downstream.
- **Edge softness reads 0.0% on the raw mask.** The category mask is strictly binary —
  every pixel is fully hair or fully not. Real hair edges are not.
- **Coverage varies 4× on the same head** purely from camera distance, because it is
  measured against frame area.
- **Jitter is misleading as a relative number.** Thick hair: ~43,600 hair px, 1.1% CV ≈ 480px
  of wobble. Thin hair: ~4,600 px, 8.4% CV ≈ 390px. Nearly identical *absolute* instability.
  Mask area grows faster than perimeter, and instability lives at the perimeter, so sparse
  hair is maximally exposed. This is geometry, not a model defect — swapping segmentation
  models will not fix it.
- **Two different subjects produced the same colour.** Dark-haired subject cluster 4:
  `#96796d`. Grey-haired subject cluster 3: `#97796d`. One unit apart in one channel.
- **Warm bias scales with lightness.** Dark-hair clusters, red minus blue: 18, 22, 32, 41.
  Brighter pixels are warmer. That is the signature of reflected illuminant, not pigment.
- **Grey hair reported as brown.** Every cluster on the grey-haired subject was warm; no
  neutral value appeared anywhere in the output.
- **Background changed the reading.** Same person, same hair; dark background vs mixed
  background produced materially different clusters and an extra near-white cluster.
- **Hue rotation had no visible effect** on grey hair or on dark hair.
- **Sample counts fell to 74–75** for a k=4 fit at low coverage.

## 4.1 Pre-shader baseline

Measured in the scaffolded app (not the spike), 640×480, GPU delegate, camera negotiated
at 30fps so the frame budget is 33.3ms. This is the state of the CPU-overlay
implementation immediately before the WebGL2 pipeline replaced it.

Clock comparison, where "clock" is what drives the segmentation loop:

| Clock | fps | Iteration mean | Iteration worst |
|---|---|---|---|
| rAF, skip repeat frames | 20 | — | — |
| rAF, every tick | 27–28 | 34.8ms | 47.0ms |
| requestVideoFrameCallback | 20 | 50.2ms | 73.2ms |

The pipeline was 1.5ms (4%) over the 33.3ms budget, so every iteration overran its frame
and caught the one after. That is why the frame-skipping clock sat at 20 rather than 30.
Scheduling was not the cause and rVFC could not recover it — the work did not fit either
way.

Phase split, from the every-tick clock:

| Phase | Mean ms | Share |
|---|---|---|
| iteration (total) | 30.34 | |
| `getAsUint8Array` | 25.66 | 85% |
| inference | 2.39 | 8% |
| overlay (alpha loop + canvas blit) | 1.68 | 6% |

With the overlay disabled, readback fell only to 24.02ms. The mask was reported as
arriving in texture storage, and `getAsUint8Array` returned a freshly allocated array on
100% of frames. See the amendment to D1.

**The 36–38fps in §4 is not a comparable baseline.** `tools/hair-mask-spike.html` has no
duplicate-frame guard and counts inference passes inside the segmentation callback,
including repeat passes on a frame it had already segmented. The numbers above count
distinct camera frames. Do not compare the two figures without accounting for this.

### What was not established

- The bias risk on coily hair did **not** appear, but n=1. Not a general claim.
- Illuminant vs camera-processing as the cause of the colour shift is not separated. The
  white-paper test was invalid (introducing a white sheet changes the scene, so auto white
  balance re-converges on it). Not blocking — see D6.

## 4.2 Colour measurement across the fixture set

**The chroma, lightness and verdict columns are point estimates and are SUPERSEDED by §4.4.**
Each is a single reading taken 3s into a clip, and the spread of that measurement on one
subject turned out to be wider than the differences between subjects. Do not calibrate
anything against them. They are kept because ADR 0002 was built on them and the record has to
show what it was built on. The sample-count, grid and density columns are unaffected.

Measured in the app at 640×480, GPU delegate, colour at 3Hz, sampled 3s into each clip.
Chroma and lightness are **after** the D6 normalisation against face-skin, in OKLab.

| Fixture | Chroma | Lightness | Samples | Grid | Density | D7 verdict |
|---|---|---|---|---|---|---|
| `thick-straight-dark` (black) | 0.017 | 0.489 | 984 | 47 | 52% | uncertain |
| `thin-receding-grey` | 0.021 | 0.572 | 966 | 49 | 44% | **neutral** |
| `dark-blonde` | 0.026 | 0.286 | 982 | 52 | 49% | chromatic |
| `curly-blonde` | 0.050 | 0.615 | 996 | 44 | 53% | chromatic |
| `long-brown` | 0.050 | 0.478 | 1018 | 43 | 57% | chromatic |
| `blonde` | 0.060 | 0.539 | 969 | 46 | 49% | chromatic |

Run-to-run variation on chroma is roughly ±0.01, because the head moves and the sampling
instant differs. Any threshold within 0.01 of a fixture's value is not a real boundary.

**Black hair has the lowest chroma in the set — below the grey-haired subject.** This is
the finding that amends D7, and it is physical rather than a defect: chroma is
colourfulness, and white hair and black hair are both achromatic. See the D7 amendment.

*Superseded by §4.4.* Measured as distributions rather than points, black and grey have the
**same** chroma — 0.016 against 0.017, with overlapping ranges. The gap described above does
not exist; it was an artifact of which moment of each clip got sampled. ADR 0003.

**Sampling density (D8).** Restricting sampling to the hair's own bounding box lifts local
density to 44–57% on every fixture, against 1.5% of frame area for `thin-receding-grey`.
The adaptive grid then holds valid samples between 966 and 1018 across a 5.7× range of hair
coverage — against 74 in the spike. The bounding box does most of the work; the grid is the
fine adjustment that keeps the count flat.

**A single bounding rectangle is sufficient.** The concern was long hair either side of a
face making the box large and sparse. Measured: `long-brown` 57% and `curly-blonde` 53%,
the two highest in the set. No tiled fallback is needed.

**Face-skin class 3 includes lips, eyes and brows.** Measured directly: of the sample slots
landing inside a facial feature, essentially all were classified face-skin. Their medians
sit 0.02–0.36 from the feature-excluded median in OKLab, lips and eyes worst. The median
estimator absorbs most of it — excluding features moves the reference by 0.002–0.012 — but
that is up to 40% of the D7 neutral chroma threshold, so the exclusion is kept.

**Face detection rate is not uniform.** The landmarker finds a face on 97–100% of calls on
four fixtures, but **56% on `curly-blonde` and 63% on `long-brown`** — long hair across the
face. Face area is a denominator for D2 and a sampling hint for D6, so it is held for up to
2s after a miss rather than published as "no face"; without that, coverage read as missing
intermittently on exactly those two clips.

**Cost.** 0.03ms per frame for the GPU gather and 0.40ms for the CPU fit and readback poll,
amortised — 0.43ms of a 33.3ms budget. Per invocation the gather is 0.32ms. Frame rate is
unchanged at the camera ceiling (30.03fps), and `unaccounted` is +0.11ms.

## 4.3 Why the landmarker loses the face on long hair

Investigated because long hair is a first-class case for this product, not an edge case, and
because D2 coverage and D10 gating both take face area as a denominator.

Hit rate is **cumulative since start**, sampled at 8s so a full loop of the longest clip is
inside the average. `?facethresh` sets all three of MediaPipe's confidence options together.

| Fixture | 30Hz | 10Hz | conf 0.3 | conf 0.15 |
|---|---|---|---|---|
| `thick-straight-dark` | 0.99 | **1.00** | 1.00 | 1.00 |
| `curly-blonde` | 0.55 | 0.46 | 0.49 | 0.51 |
| `long-brown` | 0.71 | 0.58 | 0.64 | 0.63 |

**It is mostly the model, not how we call it.** At the best configuration measured — 30Hz,
default confidence — `curly-blonde` still reaches only 0.55 and `long-brown` 0.71. Cadence is
worth roughly 10 points; confidence thresholds are worth nothing outside noise.

**Cadence has a real but secondary effect.** MediaPipe's VIDEO mode tracks between calls, and
a 100ms gap is a harder track than 33ms. Recovering those 10 points is not affordable, though:
a *miss* costs a full re-detection rather than a track, so retrying per-frame while the face is
lost produced a re-detection storm — **27.47ms mean and 233ms worst on `curly-blonde`**,
against a 33.3ms budget, to move it from 0.46 to 0.55. The per-invocation figure of 8.93ms in
§4.1 is the cost of a successful track; a failure is an order of magnitude more.

So the landmarker stays at a fixed 10Hz and face area is held for 2s after a miss.

**The likely fix is a different denominator, not a better-tuned landmarker.** The segmenter
already emits face-skin as class 3, in the same inference pass, with no tracking to lose. Its
area is a candidate denominator for D2 and D10 that does not depend on the landmarker at all.
Not attempted here — it needs its own measurement against the landmark polygon.

### The measurement was wrong first

The first version of this table reported cadence nearly doubling the hit rate — 0.36 to 0.62
on `curly-blonde`, 0.50 to 0.87 on `long-brown` — and concluded that half the problem was
self-inflicted. It was an artifact.

Hit rate was a rolling 120-sample `Stat`. At 10Hz that is a 12-second window holding about 30
samples after a 3-second settle, i.e. **half of a 6-second clip**. Face visibility varies
across a clip, so the number reported which part of the clip the window happened to hold. The
same configuration measured 0.36 and 0.72 on consecutive runs.

Fixed by making the rate cumulative since start and sampling after a full clip period. See the
`camera-testing` skill.

---

## 4.4 Colour measurement stability, as distributions

The §4.2 numbers are single readings. These are distributions over 14 seconds — two loops of
the longest clip — at 6Hz, ~80 readings per fixture. `npm run test:cam -- stability`.

| Fixture | Chroma mean ± sd | Chroma range | Lightness mean ± sd | Lightness range |
|---|---|---|---|---|
| `thick-straight-dark` | 0.016 ± 0.0019 | [0.011, 0.020] | 0.477 ± 0.0264 | [0.435, 0.511] |
| `thin-receding-grey` | 0.017 ± 0.0049 | [0.009, 0.025] | 0.591 ± 0.0183 | [0.562, 0.621] |
| `dark-blonde` | 0.043 ± 0.0108 | [0.024, 0.058] | 0.330 ± 0.0410 | [0.279, 0.399] |
| `blonde` | 0.064 ± 0.0041 | [0.057, 0.073] | 0.595 ± 0.0522 | [0.515, 0.676] |
| `curly-blonde` | 0.025 ± 0.0119 | [0.011, 0.057] | 0.488 ± 0.0855 | [0.319, 0.624] |
| `long-brown` | 0.049 ± 0.0073 | [0.032, 0.062] | 0.480 ± 0.0750 | [0.385, 0.712] |

**The bands overlap, and D7 is unsupportable on these axes.** Chroma does not separate grey
from black (0.017 against 0.016); lightness does not separate grey from blonde (0.591 against
0.595); and `curly-blonde` overlaps grey on **both** axes, so a pigmented subject can satisfy
every neutral condition at once. Lightness does separate grey from black cleanly, which is the
only part of the ADR 0002 fix that survives. Full reasoning in
`docs/decisions/0003-d7-is-unsupportable-on-these-axes.md`.

### Where the variance comes from

Three candidates, separated by measurement rather than argument.

**Not sample-set variance.** Each reading is a median over ~1000 samples, so the sampling
standard error is `within_sd / sqrt(n)` ≈ 0.0003–0.0006. Observed between-gather sd is
0.0019–0.0119 — **6 to 21× larger**. Which pixels land on hair is not what moves the reading.

**Not cancelled exposure drift.** If auto-exposure were moving and D6 were cancelling it, the
normalised reading would be *steadier* than the raw one. It is the opposite, on every fixture:

| Fixture | Raw hair level sd | Normalised lightness sd |
|---|---|---|
| `thick-straight-dark` | 0.0233 | 0.0264 |
| `thin-receding-grey` | 0.0119 | 0.0183 |
| `dark-blonde` | 0.0251 | 0.0410 |
| `blonde` | 0.0427 | 0.0522 |
| `curly-blonde` | 0.0375 | **0.0855** |
| `long-brown` | 0.0467 | 0.0750 |

**It is the skin reference.** Normalising makes the measurement more variable every time,
which is what dividing by a moving reference does. Skin lightness sd runs 0.0091–0.0649, and
the two worst fixtures for normalised variance — `curly-blonde` and `long-brown` — are the two
where the landmarker finds a face on only 46–71% of calls (§4.3). The skin region is defined
by the face oval, so an absent or stale face gathers the reference from the wrong place.

> face detection unreliable on long hair → skin region stale or wrong → skin reference
> wanders → normalised hair colour wanders → no threshold can separate the subjects.

**Amended by ADR 0004.** The diagnosis above is right that the reference injects variance and
wrong about why. D6 is a between-condition correction being measured within a clip, where the
illuminant is fixed and the residual variation is pose and shading — independent between hair
and face, so two variances add. Measured within-clip correlation runs -0.10 to 0.65, and the
criterion `r > sd_skin / (2 * sd_hair)` predicts the observed direction on five of six
fixtures. Replacing the denominator was tried and does not help; see §4.5.

## 4.5 Three denominator fixes that did not work

Recorded because each was the obvious next step and each was measured rather than argued.
Full reasoning in ADR 0004.

**Class 3 area as the denominator** (the §8 proposal). Ratio to the landmark polygon is not
constant: 0.82-1.68 across fixtures, sd 14-57% of mean within one. Coefficient of variation,
class 3 against polygon, with the face hold disabled so the comparison is fair:

| Fixture | class 3 CV | polygon CV | face hit rate |
|---|---|---|---|
| `thick-straight-dark` | 0.146 | 0.347 | 100% |
| `thin-receding-grey` | 0.101 | 0.252 | 93% |
| `dark-blonde` | 0.170 | 0.361 | 86% |
| `blonde` | 0.113 | 0.201 | 100% |
| `curly-blonde` | 0.622 | 0.150 | 49% |
| `long-brown` | 0.342 | 0.171 | 70% |

Better on the four easy fixtures, worse on the two the swap was meant to fix. The confound
predicted in §8 step 5 dominates: hair over the face leaves almost no visible skin, and
`curly-blonde` face-skin measures **1,946px against 19,047px² of polygon**.

**Removing the landmark bound from the skin gather.** Frame-wide sampling starved the fixed
48x48 grid — ~200 valid samples against ~1400 inside the oval — and the noisier median made
the reference worse. Giving class 3 its own bounding box and D8's adaptive grid restored ~1000
samples and removed the landmark dependency, but left stability unchanged.

**Smoothing the reference.** Helps: normalised sd fell 18% on grey, 15% on blonde, 20% on
curly-blonde. Bounded, though — smoothing drives the reference's variance toward zero, which
makes normalisation variance-neutral at best and never variance-reducing. Measured values
approached raw and never crossed it. Worth keeping as a tidy-up, not a fix.

The distinction §8 missed: **area and colour need different things.** Area needs a stable
region, which class 3 does not give on long hair. Colour needs enough valid pixels for a
robust median, which class 3 gives easily. Conflating them sent the fix at the wrong target.

### The unstable window also breaks D9's rendering

Found by looking at live output: with a colour applied, one side of a head rendered as a flat
blob while the rest kept strand detail. Measured against the smoothed window the shader
actually uses, not against the current p5–p95:

| Fixture | Clamped low | Clamped left / right | Window vs actual hair |
|---|---|---|---|
| `curly-blonde` | **60.0%** | **85.6% / 30.3%** | 0.363–0.975 vs 0.255–0.692 |
| `blonde` | 34.5% | 48.6% / 11.1% | 0.446–0.828 vs 0.397–0.746 |
| `thick-straight-dark` | 20.3% | 20.1% / 30.5% | 0.389–0.771 vs 0.368–0.803 |
| `dark-blonde` | 5.6% | 17.9% / 7.0% | 0.222–0.589 vs 0.220–0.580 |
| `thin-receding-grey` | 6.9% | 4.1% / 10.7% | 0.464–0.713 vs 0.456–0.697 |
| `long-brown` | 3.5% | 4.3% / 10.8% | 0.347–0.697 vs 0.331–0.678 |

`[p5, p95]` implies 10% clamped by construction. The measured figures reach **60%**, and 86% of
one side of a head, because the window is smoothed and therefore lags a measurement that the
unstable skin reference keeps moving. Where the window is misaligned, every pixel outside it
collapsed onto a single ramp entry — which renders as a flat region rather than as hair.

Left/right lightness sd does differ genuinely (0.055 against 0.155 on `curly-blonde`), so some
of the asymmetry is real shading. The clamping asymmetry is far larger and dominates.

**Every number in that table is a single reading taken 9s in, and none of them is
representative.** See §4.6, which re-measures the same quantity as a distribution and reaches a
different conclusion about what the soft knee is worth. The table is kept because it is what
the knee was designed against, and because the correction is the point.

One part of the asymmetry is real regardless: left/right lightness sd genuinely differs (0.055
against 0.155 on `curly-blonde`), which is shading rather than a measurement artifact.

## 4.6 The clamp, as a distribution

The figures above are point estimates of a moving quantity. The window is smoothed and
therefore lags the hair, so the clamped fraction is not a property of a fixture — it is a
property of a fixture *at an instant*. Measured across a full clip at 3Hz instead, mean ± sd
[min, max]:

| Fixture | Clamped low | Clamped high | Clamped left | Clamped right |
|---|---|---|---|---|
| `thick-straight-dark` | 0.079 ± 0.093 [0.000, 0.299] | 0.056 ± 0.023 | 0.137 ± 0.057 | 0.115 ± 0.136 |
| `thin-receding-grey` | 0.070 ± 0.039 [0.013, 0.155] | 0.064 ± 0.058 | 0.111 ± 0.066 | 0.143 ± 0.067 |
| `dark-blonde` | 0.076 ± 0.053 [0.011, 0.170] | 0.054 ± 0.017 | 0.125 ± 0.041 | 0.136 ± 0.069 |
| `blonde` | 0.083 ± 0.099 [0.001, 0.359] | 0.063 ± 0.065 | 0.164 ± 0.138 | 0.138 ± 0.095 |
| `curly-blonde` | **0.186 ± 0.217 [0.000, 0.622]** | 0.052 ± 0.052 | **0.300 ± 0.323 [0.000, 0.889]** | 0.140 ± 0.082 |
| `long-brown` | 0.062 ± 0.064 [0.005, 0.296] | 0.057 ± 0.035 | 0.093 ± 0.093 | 0.141 ± 0.047 |

**The 60.0% and 85.6% were near the maximum of their ranges, not typical of them.**
`curly-blonde` clamps low at 0.186 on average against a 0.622 maximum, and its left side at
0.300 against 0.889. The earlier "re-measured at 17.5%" was not a contradiction to explain
away — both readings were samples from a distribution spanning 0 to 0.62, and neither was
wrong.

Three things follow.

- **On five of six fixtures the clamp is close to what `[p5, p95]` implies by construction.**
  Mean low + high runs 0.12–0.15 against a designed 0.10. There is very little for a knee to
  recover there.
- **`curly-blonde` is genuinely worse** — 0.238 combined — but its sd is the finding, not its
  mean. Clamped-left has a coefficient of variation above 1 (0.323 on a mean of 0.300) and
  spans 0% to 89%. That is not a steadily misaligned window that a differently-shaped mapping
  corrects. It is a window that intermittently loses the hair altogether.
- **So the soft knee is worth much less than the point estimate implied**, and it addresses the
  wrong term on the one fixture that needs help. A knee changes the *shape* of the mapping; the
  measured problem is the window's *tracking*. The knee is still worth having as a bound on the
  worst instant — 89% of one side on a single ramp entry is a visible flat blob whether or not
  it is typical — but it should be described as capping a tail, not as fixing the blob.

ADR 0004 already settled that the tracking will not improve: within-clip stability is not
something D6 can deliver, and the three denominator fixes are recorded in §4.5 as dead ends.
The remaining lever is smoothing the *reading* rather than the reference (D4's argument applied
to colour), which is untried.

### Multi-tone raised the cost of clamping

Observed live, after multi-tone landed: with a colour applied, one side of a head reads almost
skin-coloured and the other reads yellow — same head, same frame. Before multi-tone the two
sides differed only in *flatness*, because every ramp entry shared one hue. Now the ramp varies
hue along its length, so a side pinned to `t=0` renders at the lowlight hue and low chroma
while the other spans to the highlight, and the asymmetry shows up as a **hue split across one
head** rather than as a flat patch.

That is worse than what §4.6 measured. It is also **not something the soft knee fixes**, and
the first version of this paragraph claimed otherwise.

Working it through: a knee reserves a margin at each end of the ramp and compresses the tails
into it, so a side pinned at `t=0` spreads across roughly `t ∈ [0, 0.06]` instead of landing on
one entry. That restores *ordering and texture* within the pinned region — which is the flat
blob, and is worth having. But `t = 0.03` and `t = 0` sit at essentially the same hue, so the
pinned side still renders at the lowlight hue. The left-right split survives the knee intact.

The split has a different cause: the lowlight stops travel a long way from the midtones in both
hue and chroma. Blonde's lowlight is chroma 0.028 at hue 56° against a highlight of 0.045 at
76°, and at L 0.60 that lowlight reads as a desaturated brown — close to skin. So a side
sitting in the tail does not merely go flat, it goes a *different colour*. Two candidate fixes,
neither attempted:

- **Reduce the hue and chroma travel at the lowlight end**, keeping most of the multi-tone
  variation in the upper half of the ramp where it does the work. Cheap, and testable by eye.
- **Fix the window tracking**, which §8's stale-face question may bear on and ADR 0004 says D6
  cannot deliver.

Not yet quantified either way: the `clampedLeft`/`clampedRight` distributions say how many
pixels are pinned, not how far apart in hue the two sides land. The number that would size this
is the hue distance between the ramp positions each side actually occupies, and nothing records
it.

**So the knee is justified by the flat blob alone** — 89% of one side on a single ramp entry —
and that is the whole of its scope. It is a tail cap. It does not fix the tracking and it does
not fix the hue split.

*Superseded by the tail measurement below.* The scoping held; the end it was aimed at did not.

### The tail was measured before the knee was built, and it pointed the other way

The knee was scoped as a tail cap and justified by the flat blob. Both were right. What was
wrong was which tail.

`clampedLow` and `clampedLeft` say how many pixels land on one ramp entry. They do not say
whether those pixels differed from each other beforehand, and that is the question a knee turns
on: a knee redistributes the tail across the ramp, so it can only give back variation the tail
still holds. Nothing recorded that, so it was measured — tail depth (mean distance past the
window edge) and tail spread (sd of lightness among the clamped samples), as session
distributions, 60-63 readings per fixture.

| Fixture | Window | Clamp low | Below spread | / width | Clamp high | Above spread | / width |
|---|---|---|---|---|---|---|---|
| thick-straight-dark | 0.388 | 0.066 | 0.005 | **1%** | 0.054 | 0.068 | **18%** |
| thin-receding-grey | 0.262 | 0.064 | 0.030 | 11% | 0.061 | 0.029 | 11% |
| dark-blonde | 0.363 | 0.065 | 0.012 | **3%** | 0.058 | 0.053 | **15%** |
| blonde | 0.368 | 0.119 | 0.025 | 7% | 0.055 | 0.041 | 11% |
| curly-blonde | 0.549 | 0.167 | 0.016 | 3% | 0.047 | 0.053 | 10% |
| long-brown | 0.334 | 0.057 | 0.022 | 7% | 0.059 | 0.036 | 11% |

Mean tail depth is 0.008-0.034 below the window and 0.044-0.095 above. **The bright tail is
around four times deeper than the dark one, and carries far more of its own variation.** On
`thick-straight-dark` the dark tail's spread is 1% of the window width — there is essentially
nothing down there to recover — while its bright tail is 18%.

This inverts the assumption the entire knee discussion rested on. Everything, in this spec and
in the conversation around it, was aimed at the dark end, because that is where the 89% figure
and the "pinned side reads as skin" symptom were. A symmetric knee sized for the dark end would
have spent in-window contrast to buy back almost nothing on the two darkest fixtures, one of
which is the primary judgement fixture.

It also fits the photographic evidence better: the flat blocks reported on a short-haired
subject are on the upper crown where the light falls, not in the shadowed roots. That is
specular clipping, which is exactly where the depth is.

### What shipped instead: extension, not compression

A knee compresses the tail into a slice of the ramp and pays for it by compressing everything
inside the window too — roughly 16% of contrast across five fixtures for the version previously
scoped. Since what it buys back is bounded by the tail spread above, that trade is bad at the
dark end and merely acceptable at the bright one.

So the clamp was replaced with a **continuous extension** rather than a knee. Outside the
window, hue holds at the endpoint and both lightness and chroma continue at the slope the ramp
already has at that end. Written as `rampSample` in `src/colour/ramp.ts`, which is the
specification `recolour.frag` implements and `tests/ramp.test.ts` asserts against.

- **It costs the in-window pixels nothing.** There is no compression, so the 85-95% of pixels
  inside the window render exactly as before.
- **The two ends size themselves independently, without a constant.** The effect at each end is
  that end's tail depth times that end's ramp slope. Nothing is tuned. Interior stops are linear
  between the endpoints, so the end slope *is* the envelope width: 0.180–0.260 when this shipped,
  since §8 step 4 (2026-09-19) 0.354 on five presets, 0.254 and 0.312 on jet and dark brown (the
  §4.9 display bound) and 0.2116 on silver (D9). `tests/ramp.test.ts`
  fails any preset whose end segment goes flat, because that would silently disable the mechanism
  for that preset alone. The tail figures in the table below were measured against the narrower
  ramps, so at the same tail depth the extension now reaches about 1.4–2.0× as far on the
  anchor-wide presets.
- **Continuity is the point.** The same slope either side of the window edge leaves no kink, and
  no coefficient to pick by eye.
- **The four end slopes travel as a uniform, not as extra texture reads.** The first version
  read them back out of the ramp texture, two fetches per out-of-window pixel. That measured
  free on a GPU at full clock and was not free once the GPU had downclocked under sustained
  load — which is exactly the state the frame-rate gate runs in. `rampEndSlopes` computes them
  from the same stops `buildRamp` walks, so there is no second source of truth, and they upload
  on user input with the ramp.

Restored lightness sd, where a hard clamp gave exactly zero, using the `darkblonde` preset:

| Fixture | Below (% of px) | sd gained | Above (% of px) | sd gained |
|---|---|---|---|---|
| thick-straight-dark | 6.6% | 0.0032 | 5.4% | **0.0438** |
| thin-receding-grey | 6.4% | 0.0288 | 6.1% | 0.0277 |
| dark-blonde | 6.5% | 0.0083 | 5.8% | **0.0365** |
| blonde | 11.9% | 0.0171 | 5.5% | 0.0279 |
| curly-blonde | 16.7% | 0.0073 | 4.7% | 0.0241 |
| long-brown | 5.7% | 0.0165 | 5.9% | 0.0269 |

On `dark-blonde` the bright tail now carries 0.0365 of lightness sd against a ramp spanning 0.25
in total — 15% of the ramp's whole range, in a region that was one flat value. The dark end does
almost nothing on the two darkest fixtures, which is correct behaviour rather than a shortfall:
there was nothing there. It is kept because on `thin-receding-grey` it restores 0.0288,
comparable to that fixture's bright end, and because costing nothing it does not have to earn
its place on every head.

### Chroma continues falling, or the fix would have been worse than the fault

`p5-p95` discards specular highlights deliberately, and the bright tail is where they live.
Recovering them at the ramp's endpoint chroma would render shine as hair colour — the failure
the specular rolloff above t=0.8 exists to prevent. Holding chroma at the endpoint does not undo
that rolloff, but it freezes it at exactly the point it should keep going: a pixel past the
window is further into the specular regime, not level with it.

So chroma extends along its own end slope too, with hue held exactly — a and b scale together,
so only the vector's length moves. Both ends desaturate, for two different physical reasons that
need no separate code: chroma rises from the lowlight into the midtone, so extending downward
reduces it, and the specular rolloff reduces it going up.

A pixel at each fixture's mean bright-tail depth, `darkblonde`:

| Fixture | Overflow | Lightness | Chroma | |
|---|---|---|---|---|
| thick-straight-dark | +0.245t | 0.710 -> 0.800 | 0.0340 -> 0.0144 | 58% desaturated |
| dark-blonde | +0.187t | 0.710 -> 0.779 | 0.0340 -> 0.0190 | 44% desaturated |
| blonde | +0.163t | 0.710 -> 0.770 | 0.0340 -> 0.0210 | 38% desaturated |
| curly-blonde | +0.144t | 0.710 -> 0.763 | 0.0340 -> 0.0225 | 34% desaturated |
| long-brown | +0.132t | 0.710 -> 0.759 | 0.0340 -> 0.0235 | 31% desaturated |
| thin-receding-grey | +0.118t | 0.710 -> 0.753 | 0.0340 -> 0.0245 | 28% desaturated |

The lightness column is recomputed from the widened envelope (`darkblonde` end slope 0.250 →
0.368), not re-measured — it is arithmetic on the preset data, `high + overflow × slope`. The
overflow and chroma columns are unchanged: overflow is in `t`, which the window sets rather than
the envelope, and no chroma stop moved.

Brighter and less saturated together, which is the trajectory of light rather than of pigment.
A genuine blowout reaches fully neutral at +0.42t past the window on most presets, +0.24t on
platinum, which starts nearly neutral. Under the hard clamp every one of these pixels sat at
exactly L 0.710, chroma 0.0340.

### What this does not fix

Extension gives back the variation the tail still contains. Where the source is genuinely flat
it will stay flat: `thick-straight-dark`'s dark tail spread of 0.005 is not a clamping artefact,
and no remapping puts texture into it. **A flat region that survives this change is evidence
about the mask or the source, not about the ramp**, and should be investigated as such rather
than by reshaping the mapping again.

It also does not fix window *tracking*. `curly-blonde` still clamps 0.167 low with the sd that
says the window intermittently loses the hair rather than sitting steadily off it, and that
remains ADR 0004's problem, not this one.

**Instrument note.** This is the third time a point estimate of a moving quantity has produced
a number that drove a design decision, after the ADR 0002 threshold table and the rolling-window
face-rate error. The clamp fractions now accumulate as session distributions beside chroma and
lightness, and `tests/camera/window.spec.ts` prints the distribution and the latest single
reading together so the gap between them is visible rather than inferred.

---

## 4.7 Resolution: what it costs, and what 640×480 was actually costing

Every number above was measured at 640×480, which came from Spike 2 and was never revisited.
It is not a camera limit. It is a `getUserMedia` constraint this app sends, and the pipeline
sizes itself off whatever comes back — the mask arrives at input resolution, the feather
targets and the canvas backing store are both sized from it.

**Two measurement failures came first, and both would have produced a confident wrong answer.**

Chrome's fake-capture device is hard-capped at the Y4M file's native size: `getCapabilities()`
reports max 640×480 and `{width:{exact:1280}}` throws `OverconstrainedError`. The six shipping
fixtures cannot exercise a higher resolution at all, so the sweep needed purpose-built fixtures
— the same 90 frames of `dark-blonde.y4m` scaled to three sizes, so the only variable in a row
is pixel count.

Then, with those fixtures in place, **the first sweep came back flat because every rung
negotiated 640×480.** The app asks `width: { ideal: 640 }`, and Chrome honours that by scaling
a 1080p source *down*. The app's own constraint had silently defeated the measurement. It was
caught only because the sweep printed the negotiated size and the canvas size beside each
timing rather than trusting the fixture filename. **A sweep over an input the code overrides
measures the override.** `?res=` exists so the constraint is a variable rather than a constant.

### Cost per resolution

`dark-blonde`, GPU delegate, 12s settle, two passes per rung: the diagnostic tint and the D9
recolour. 1080p is 6.75x the pixels of 640x480.

| | 640x480 | 1280x720 | 1920x1080 |
|---|---|---|---|
| GPU inference — mask | 18.07ms | 18.69ms | 19.66ms |
| GPU inference — recolour | 17.81ms | 19.43ms | 19.40ms |
| GPU render — mask | 0.204ms | 0.476ms | 0.683ms |
| GPU render — recolour | 0.217ms | 0.526ms | 0.718ms |
| CPU iteration mean — mask / recolour | 16.56 / 16.73ms | 16.93 / 17.47ms | 16.40 / 16.36ms |
| fps — mask / recolour | 29.8 / 30.1 | 28.1 / 26.4 | 28.6 / 28.4 |

- **Inference does not scale with resolution.** +1.6ms across 6.75x the pixels. The model runs
  at 256x256 whatever the input, so all that grows is the input resize and the mask upscale.
- **Render scales and does not matter.** 3.3x growth, landing at 0.72ms. Sub-millisecond at
  every rung.
- **Total GPU at 1080p with recolour is 20.1ms of the 33.3ms budget, against 18.0ms at
  640x480.** 2.1ms buys 6.75x the pixels.

The consequence: **segmenting at 640 and compositing at full resolution is unnecessary.** It
was the right thing to consider — it is the standard answer when inference scales — but
inference does not scale here, so the complexity would buy nothing.

Three caveats. These are single readings per cell, so the fps column wobbles: 1280/recolour
reading 26.4 is noise, not a trend, since 1080p beat it in the same sweep. Inference reads
~18ms here against section 4.1's 11.69ms because that was `thick-straight-dark` on a different
day; the sweep is internally consistent, which is what a comparison across rungs requires. And
the CPU phases are submission, not completion (section 4.1).

### The softness is display upscale, not only camera resolution

The canvas backing store is `video.videoWidth`; CSS stretches it to fit. At 640x480 in a
1600px viewport the canvas displays at 958 CSS px — **1.50x upscale at devicePixelRatio 1**.
At the DPR 1.5-2 of a typical laptop that is 2.25-3.0x before the image reaches the eye.

This is arithmetic, not a judgement, and it means the perceived sharpness problem has two
independent factors: what the camera is asked for, and how far the result is stretched. Raising
the first without checking the second would have fixed part of it and left the rest
unexplained.

### What the hardware offers is not what it negotiated

`readCameraSettings` reports the negotiation. Only `getCapabilities()` reports the ceiling, and
until now the app read neither. "Camera negotiated 640x480" and "the camera is 640x480" are
different claims, and the diagnostics strip could only ever make the first. The **Camera
ceiling** row now reads the second; `?res=max` asks for 4K, which any camera answers with its
own maximum, and `?res=any` sends no size constraint at all as a cross-check.

**Measured on the target machine: ceiling 1920x1080 @ 30fps, negotiated 1920x1080 @ 30fps.**
So 640x480 was never a hardware limit — it was this app's own constraint, carried unrevisited
from Spike 2. The default is now 1920x1080 `ideal`, capped there rather than asking for the
maximum, because 1080p is the resolution that was actually measured and 4K is four times these
pixels with nothing behind it.

The fixtures are unaffected and so is every other number in section 4: Chrome's fake capture
cannot exceed its file's own size, and the six fixtures are 640x480. The suite still measures
640x480. **Section 4's numbers therefore no longer describe what the app negotiates on real
hardware**, which is a gap to close when a fixture set at 1080p exists, not a contradiction to
resolve now.

**Confirmed by eye on a real head.** 1080p is visibly sharper, and the flat colour blocks the
short-haired subject reported are gone. Colours read well across the presets. That is the
judgement the measurements existed to enable and it is the only way this part of the product can
be assessed — no fixture test asserts sharpness, and none can, since the fixtures are 640x480
files and Chrome's fake capture cannot exceed a file's own size.

**The ceiling row is only trustworthy under `?res=max`.** Measured on the same hardware,
`?res=any` reported a ceiling of 640x480 while negotiating 1920x1080 — a ceiling below the
negotiated size, which cannot be true. Chrome appears to report the device's default format
rather than its capabilities when no size is constrained. This is a second instance of the
shape in section 4.7's own lesson: what an API reports depends on what was asked of it.

### Unrelated lead, recorded rather than chased

`mask sum (GPU reduce)` is the largest phase in the loop at 6.1-6.6ms mean, and it is **flat
across all three resolutions**. A reduction over WxH that does not scale with WxH is
submission-bound or hiding a synchronisation. Not investigated — it is not a resolution
finding, and it was found while measuring something else.

---

## 4.8 How far apart the two lightness spaces are

The preset lightness envelopes are anchored on window *width* (D9). The widths that anchor them
— §4.6 — are p5–p95 of **D6-normalised** lightness. An envelope is **absolute output lightness
in OKLab**. Sizing that gap before choosing the number was cheap, because both quantities were
already retained: `readColour` computes `rawWindow` from the same sample set through the same
`percentile`, so the only difference between the two widths is the division itself.

Session distributions, `npx playwright test window.spec.ts`, ~60 readings per fixture:

| Fixture | raw p5–p95 width | normalised width | **ratio raw / norm** |
|---|---|---|---|
| `thick-straight-dark` | 0.354 ± 0.055 | 0.370 ± 0.055 | **0.954 ± 0.012** [0.933, 0.984] |
| `thin-receding-grey` | 0.236 ± 0.024 | 0.257 ± 0.028 | **0.918 ± 0.022** [0.859, 0.948] |
| `dark-blonde` | 0.361 ± 0.022 | 0.365 ± 0.023 | **0.991 ± 0.016** [0.942, 1.019] |
| `blonde` | 0.348 ± 0.038 | 0.392 ± 0.047 | **0.889 ± 0.046** [0.814, 0.958] |
| `curly-blonde` | 0.371 ± 0.053 | 0.562 ± 0.080 | **0.663 ± 0.065** [0.535, 0.760] |
| `long-brown` | 0.331 ± 0.047 | 0.341 ± 0.044 | **0.970 ± 0.036** [0.879, 1.030] |

**Means across the four sound fixtures — excluding grey as sparse and `curly-blonde` as
defective — are 0.349 raw and 0.368 normalised.** Which of those is the anchor's target is not a
matter of taste: the shader divides by `uRange`, which is percentiles of the *normalised*
samples, so **0.368 is the denominator today** and 0.349 is what it becomes once §8 is fixed.

**The residual is multiplicative, so it scales widths rather than offsetting them.** D6 divides
every hair sample by one skin value per reading and re-imposes a canonical skin, so a width is
scaled by roughly `(subject skin / canonical skin)^⅓` and the ratio of the two widths is the
whole of the gap. The measurement bears that out on its own: the ratio's sd is far smaller than
either width's — 0.012 against 0.058 on `thick-straight-dark` — which is what two quantities
moving together look like. Had the residual been an offset, the ratio would have wandered as the
widths did.

**Near 1 on five of six, 0.889 to 0.991.** So the anchor carries between the spaces and the §8
shader fix is a re-check rather than a re-derivation: it would move envelope widths by at most
11% on those five.

**`curly-blonde` is the exception at 0.663, and it is a defect rather than a subject property.**
Its *raw* width, 0.371, sits inside the range every other fixture occupies (0.236–0.371). The
inflation is entirely in the normalised width, 0.562 — the same skin reference that gives it the
worst normalised lightness sd in the set (§4.4), the worst clamp tracking (§4.6), and the worst
face detection rate (§4.3). One cause, now visible on a fourth instrument.

### The same instrument sizes §8, which was an unquantified prediction until now

D6 is multiplicative in L, so the width ratio is a **whole-window scale, not just a width
difference**: at 0.95 the normalised window sits about 5% above the raw pixels the shader
compares against, at both edges. That puts pixels low in the window, which clamps the dark end
harder than the bright one — exactly §8's predicted signature, and the measured clamp asymmetry
is 0.057–0.167 below against 0.047–0.061 above.

The offset was **measured rather than derived from the ratio**. Multiplying the ratio by an
assumed window position gives it to within a few thousandths, and an estimate standing in for a
measurement is this project's most-repeated error — the edges were already computed, so there was
no reason to infer them. `normalised edge − raw edge`, same run, same readings:

| Fixture | offset at low edge | offset at high edge | low offset as % of window |
|---|---|---|---|
| `thick-straight-dark` | 0.018 ± 0.005 | 0.035 ± 0.008 | 4.9% |
| `thin-receding-grey` | 0.038 ± 0.011 | 0.059 ± 0.017 | 14.8% |
| `dark-blonde` | 0.002 ± 0.004 | 0.006 ± 0.009 | 0.5% |
| `blonde` | 0.052 ± 0.025 | 0.096 ± 0.046 | 13.3% |
| `curly-blonde` | 0.121 ± 0.042 | 0.313 ± 0.093 | 21.5% |
| `long-brown` | 0.009 ± 0.011 | 0.019 ± 0.023 | 2.6% |

**Every offset is positive, and the high edge is displaced further than the low one on every
fixture** — the signature of a scale about zero rather than a constant bias, consistent with the
multiplicative model. This is the **first independent support for the §8 hypothesis**, from an
instrument built to size the anchor rather than to test it, and it puts a bound on the effect:
the window sits 0.5–14.8% of its own width above the pixels on five fixtures and 21.5% on
`curly-blonde`, which is also the fixture with the worst clamp tracking.

**The offset is strongly subject-dependent, which a single figure would have hidden.**
`dark-blonde` is 0.002 — the mismatch is very nearly harmless there — while `blonde` is 0.052 on
a comparable window. An estimate of "~6% across the board" would have understated `blonde` and
`thin-receding-grey` by a factor of two and overstated `dark-blonde` by an order of magnitude.
That spread is the skin-tone residual §8 records as unquantified, now bounded.

**Reproducibility.** The width ratios above come from two independent six-fixture runs and agree
to within 0.010 on every fixture (0.954/0.954, 0.918/0.918, 0.992/0.991, 0.886/0.889,
0.653/0.663, 0.967/0.970). The table reports the second run, which carries the offsets too.

Deliberately **not** scoped here: what the offset does to *rendered output*. That needs an
instrument comparing rendered pixels against the source frame, which nothing has, and it is
ADR-sized. This bounds the input to that question, not its answer.

---

## 5. Decisions

**D1 — Per-pixel work runs in a fragment shader, never a JS loop over ImageData.**
JS feather plus OKLab round-trips cost 25fps. Both are free on the GPU. Applies to
feathering, recolouring, compositing, and any future per-pixel operation.

*Amended after the phase split in §4.1. Full reasoning, including the false starts, is in
`docs/decisions/0001-mask-never-leaves-the-gpu.md`.* The original rationale named the arithmetic as
the cost, and that was measured but secondary. The dominant cost is the **forced GPU→CPU
sync**: under the GPU delegate the mask is produced as a WebGL texture, and
`getAsUint8Array()` blocks until the GPU drains so it can copy 307,200 bytes into a fresh
allocation. That was 25.66ms of a 30.34ms frame — 85% — against 1.68ms for all the
per-pixel JS in the overlay combined. Disabling the overlay moved the readback only
25.66 → 24.02ms, so it was not absorbing queued compositing work; the stall is the
readback itself.

So the operative rule is stronger and simpler than "do the arithmetic on the GPU":
**any CPU touch of the mask stalls the pipeline, so the mask must never leave the GPU.**
Use `getAsWebGLTexture()` and sample it in a shader. This is why colour measurement (D6)
cannot be implemented by reading mask pixels back per frame — it needs a GPU reduction or
a sampling strategy that does not run every frame.

**D2 — Coverage is normalised against face area from landmarks, never frame area.**
The 4× spread on one head makes frame-relative coverage useless as a signal, including for
the baldness check.

**D3 — Feathering is mandatory, not optional.**
The raw mask is binary. Some feather is always applied; the only question is how much.

**D4 — Temporal smoothing scales with mask size.**
Sparse hair needs substantially more smoothing than thick hair to reach the same absolute
stability. A fixed constant is wrong for one end of the range or the other.

**D5 — Quality gating uses face-normalised coverage plus absolute boundary wobble.**
Relative CV penalises small masks for being small.

**D6 — Hair colour is measured relative to skin sampled from the same frame. Scope:
between-condition correction only.**

*Scope added after it was applied outside it. See
`docs/decisions/0004-a-correction-is-valid-only-over-its-own-variation.md`.* D6 cancels an
illuminant that differs between one capture and another — the variation §4 measured, where the
same person against a different background read differently and two subjects converged on
`#96796d`. It does **not** stabilise a reading within a single capture, and cannot: a ratio
reduces variance only when numerator and denominator co-vary, `r > σ_s / (2·σ_h)`, and within
a clip the illuminant is fixed while pose and shading vary independently between hair and
face. Measured within-clip correlation is weak and variable (r from −0.10 to 0.65), and the
criterion predicts the observed direction on five of six fixtures.

**A correction is valid only over the variation it was derived from.** That range is stated
here because it was not stated originally, and the omission cost three fixes built against the
wrong premise.
Face-skin is class 3 from the same model, free. Skin chromaticity is constrained across all
human skin tones, making it a usable illuminant reference. A ratio against skin cancels any
shared multiplicative factor — illuminant, exposure, white balance — so it is correct
regardless of which of those is the actual cause.

*Clarified during implementation. The division happens in **LMS**, before the cube root —
not as a subtraction in OKLab.* The illuminant is a per-channel gain on linear cone
response, so `(k·hair) / (k·skin) = hair/skin` cancels it exactly. OKLab is a linear
transform of LMS^(1/3), so the same operation done there does **not** cancel:
`(k·h)^⅓ − (k·s)^⅓ = k^⅓(h^⅓ − s^⅓)`. The `k^⅓` survives and the measurement stays
contaminated by the room. The subtraction is the obvious reading of "relative to skin" plus
"arithmetic in OKLab" and it is wrong; `tests/colour.test.ts` fails if anyone reintroduces
it. Clustering and thresholds still happen in OKLab, after the division.

Dividing by skin also divides out skin's own colour, so the ratio is multiplied by a
canonical skin value to put neutral back at neutral. What survives is the subject's skin
divided into the canonical one — **a residual correlated with skin tone**, small in chroma
because skin chromaticity varies far less across people than skin lightness, larger in L.
The reported lightness is therefore "relative to this person's skin", not absolute
reflectance. This is the main argument for D7's uncertain band.

**D7 — No colour verdict is claimed. Mirror opens on the picker.**

*Final. See `docs/decisions/0005-no-colour-verdict-is-claimed.md`, which supersedes ADR 0003
and closes out ADR 0002.*

No neutrality verdict, no suggested preset, no pre-selection, no ordering of presets by
measured proximity. The user picks. The measurement stays — it is instrumented, it drives D9's
render window, and its distributions are evidence — but nothing derives a statement about the
user from it.

Three versions were measured and all three fail:

- **Chroma alone** (as originally written): black hair measures *lower* chroma than the grey
  subject (0.016 against 0.017), so any threshold catching grey reads black hair as unpigmented
  on 70–98% of readings.
- **Two axes** (ADR 0002, shipped until now): the lightness gate excludes black, but
  `curly-blonde` straddles both thresholds and reads as unpigmented on **~16% of readings** — at
  3Hz, a pigmented blonde person told "little or no pigment" several times a minute.
- **Session distribution with a 2sd margin**: zero false positives on the five pigmented
  fixtures, but grey clears the chroma bar by 0.0012 — 4% of the threshold, inside the ±0.01
  run-to-run drift — and its safety leans on `curly-blonde` being noisy. It passes partly by
  luck.

**The deciding argument is not any of those rates.** Within-session noise collapses under
averaging and was never the binding constraint. The binding constraint is between-subject
variance for unpigmented hair, and it is **unmeasured at n=1**: the fixture set has exactly one
grey-haired subject. A claim about someone's appearance whose error rate cannot be stated is
not a conservative claim, it is an unmeasured one — and the session-distribution version is
worse than the per-reading one on that axis, because it converts a known error into an
unquantifiable one.

Ordering presets by proximity without a categorical verdict was considered and rejected: a
top-ranked swatch reads as a recommendation, and with lightness sd of 0.02–0.10 the ordering
reshuffles visibly within a session. Implicit claim, unstable behaviour, no way to evaluate it.

Reopening this needs more unpigmented subjects and a between-subject variance estimate, not a
better threshold. §8 records what that takes.

**D8 — Sampling density scales inversely with coverage.**
74 samples for a k=4 fit is too thin to trust.

*Implemented as two mechanisms, measured in §4.2.* Sampling is restricted to the hair's own
bounding box, computed by a GPU min/max reduction — this raises local density from 1.5% of
frame area to 44–57% and does most of the work. The sample grid is then sized from measured
density to target ~1024 valid samples, which holds the count between 966 and 1018 across a
5.7× range of coverage. Below 256 valid samples no colour is reported at all, which is also
the D10 handoff signal.

**D9 — Recolour sets chroma from the target, scaled by per-pixel lightness. It does not
rotate existing chroma.**
Rotating a near-zero chroma vector leaves it near zero, which is why the hue slider did
nothing on both grey and dark hair — the two ends of the range this feature most needs.

*Clarified during implementation: lightness is remapped, not preserved.* The original wording
— and the `hair-pipeline` skill — said to preserve per-pixel lightness unchanged, so that
strand detail survives. Taken literally that makes the headline use case impossible: black
hair recoloured blonde stays black with a faint warm tint, and dark hair asking to see itself
blonde is the most likely real request this app receives.

What actually has to survive is the **relative** lightness across the hair — the ordering and
spacing of strand to strand, which is what reads as shine and depth. So each pixel's position
within the measured `[p5, p95]` window is carried through to a position on the target ramp,
and the ramp supplies the absolute lightness. Detail survives; the range moves. Percentiles
rather than min/max because the extremes are specular highlights and shadowed roots, and
stretching a ramp across those spends most of it on pixels that barely exist.

Two guards, both measured into `tests/ramp.test.ts`: the window is widened to a minimum span
before use, because uniform hair can measure a `[p5, p95]` of almost nothing and stretching a
full ramp across that amplifies sensor noise into banding; and every preset keeps a non-flat
segment at each end of its ramp, because that end slope is what the mapping extends along
outside the window.

*Amended: positions no longer clamp.* 10% of pixels sit outside the window by construction, and
a hard clamp gave all of them one ramp entry — which is precisely what a flat block is, and why
multi-tone could not fix one. Outside the window hue holds at the endpoint while lightness and
chroma each continue at the ramp's own end slope, so those pixels stay distinct from one another
at no cost to the pixels inside. The tail was measured before the mechanism was chosen, and it
overturned the assumption that the dark end was the problem: see §4.6.

*Extended to multi-tone.* A target is a short list of stops — lightness, hue and chroma each —
interpolated along the ramp, rather than one hue with a fixed chroma curve. The curve encoded
two real effects (chroma rises with lightness, then falls at the top where highlights are
specular) and both are kept, expressed directly in the stop values. What it could not express
is the third and most visible: **real hair changes hue from root to tip**, cooler and duller in
the lowlights, warmest at the highlights. One hue across the range is a swatch stretched over a
head. Interpolation is polar, since interpolating `a`/`b` directly passes near the neutral axis
and desaturates through the middle of a transition.

Nothing crosses the CPU/GPU boundary that did not before: the ramp is still 64 OKLab texels
uploaded on preset change only.

**Preset chroma is set from measured hair, with platinum as the reference ratio.** This is a
rule, not a one-off correction: peak chroma per preset sits near what real hair of that shade
measures in §4.4, and platinum — the only shade judged to read as hair — anchors the
chroma-to-lightness ratio at about 0.032. Blonde and dark blonde had drifted to 0.104 and 0.090
against measured 0.064 and 0.043, and rendered as yellow and mustard; **mustard is what too
much chroma for the lightness looks like.** Auburn has no fixture and is allowed past the
measured maximum, capped at 0.09. Do not tune chroma upward by eye without re-anchoring it.

The corollary is that **the hue ceiling tightens as chroma rises**. At chroma 0.013 hue barely
shows, which is why platinum reads correctly at 88°; at 0.10, hue 90° is unmistakably yellow.
Presets peaking above chroma 0.03 stay at or below 80°.

**Root-to-tip travel is anchored the same way, and the original coefficient was reasoned rather
than measured.** `chromaScaleAt` was `0.3 + 0.7t`, putting the lowlight at **30%** of peak
chroma, from the principle that a strand in shadow shows less of its colour. The principle is
directionally right and quantitatively about half of what hair does. Measured from the k-means
end clusters, which are ordered lowlight to highlight by construction:

| Fixture | qualifying readings | hue travel | chroma low → high | ratio |
|---|---|---|---|---|
| `blonde` | 84 | +11.2° ± 2.4 | 0.059 → 0.067 | 0.883 |
| `long-brown` | 85 | +13.9° ± 3.0 | 0.037 → 0.055 | 0.689 |
| `dark-blonde` | 64 | +22.4° ± 7.5 | 0.030 → 0.065 | 0.529 |
| `curly-blonde` | 18 | +20.9° ± 5.2 | 0.014 → 0.047 | 0.486 |

So hue travel is **11–22°** where presets did 20–24°, and the chroma ratio is **0.49–0.88**
where every preset sat at 0.42 — *below the entire measured range*. Presets now travel **14°**
and hold a ratio of **0.62**, both inside the measured range rather than chosen.

Two things about how to read that table. **The achromatic fixtures are excluded and must stay
excluded**: hue is `atan2(b, a)`, and at the chroma black and grey measure the angle is noise —
`thick-straight-dark` reported −16.9°, hair cooling towards the tip, which is not a thing.
Only readings where both end clusters clear a 0.02 chroma floor are counted, and the counts are
in the table because `curly-blonde`'s 18 is worth far less than `blonde`'s 84.

And **the ratio is measured between cluster centroids, near p12 and p88, while the ramp spans
p5–p95.** The true endpoint ratio is therefore somewhat more extreme than these figures, which
makes 0.62 conservative rather than aggressive. It does not close a factor of two.

**This is the second principle on this project that sounded right and measured wrong**, after
D6's scope (ADR 0004). Both were written from reasoning about the physics, both were plausible,
and both were applied without anyone reading a number off an instrument. Where a coefficient
encodes a claim about what hair does, the claim is measurable and should be measured.

**Silver shipped blue**, at hue 250° — in OKLab that is `−a/−b`, and it rendered as slate. The
reasoning was that "cool" is the opposite of the "neon warm" it was being corrected from, which
is wrong for hair: pigment lives in the warm quadrant, and blue is the one hue that reads
unmistakably as fake. Every stop on every preset is now constrained to 20–100°, asserted in
`tests/ramp.test.ts`. Silver peaks at chroma 0.011, below the 0.017 the grey-haired subject
measured (§4.4), so it reads as unpigmented rather than as a pale tint.

**Silver was also too dark, and the blue was hiding it.** Removing the blue changed no
lightness — the envelope stayed at 0.46–0.68 and the rendered greys matched to within a hex
digit — but a blue-grey against warm skin reads as metallic where the same lightness in warm
grey reads as mousy brown. At 0.46–0.68 silver sat close enough to jet's highlight (L 0.41)
that window drift could make the two read as inverted. Raised to 0.52–0.74, with a test that
silver's floor clears jet's ceiling by 0.08. The general shape of the finding is worth keeping:
**perceptual lightness moved while measured lightness did not**, so no instrument would have
caught it and no test could have been written in advance — only looking at it.

Interior stops sit linearly between the envelope endpoints, so hue and chroma can be judged
without lightness having moved underneath them, and an envelope is fully described by its floor
and its ceiling. An early draft widened all eight envelopes for no reason and the tests caught
it.

**Envelope WIDTH is anchored. Envelope LEVEL is not, and cannot be.** This is the third quantity
on this preset set to move from chosen to measured, after peak chroma and root-to-tip travel, and
it is the one where the anchor had to be argued rather than read off a table.

*Why width is anchorable.* The shader divides a pixel's offset into the window by the window's
width and reads the ramp at that position, so

```
envelope width / window width  =  the mapping's slope
```

and **slope 1 is what passes per-pixel contrast through unchanged** — below it the recolour
compresses strand-to-strand difference, above it amplifies. Every preset spanned 0.18–0.26
against windows of 0.33–0.39, so the recolour was compressing contrast by about a third on every
head. **Five span the anchor, 0.354 since §8 step 4 (2026-09-19)**, widened downward with the
highlight held. Jet and dark brown are narrower, on the §4.9 display bound (0.254 and 0.312).
Silver is exempt at 0.220 × 0.354/0.368 = 0.2116, below. The line this replaces said "seven span
0.368", which was already wrong once §4.9 took jet and dark brown off the anchor.

*The justification is the slope, not "real hair spans 0.35".* That phrasing appears in earlier
notes and it is an appeal to a measurement in the wrong space. The window width enters the
argument as the **denominator of the slope**, not as a fact about hair.

**0.368 is the normalised column of §4.8, and that was the column the shader divided by** until
§8 step 2 (2026-09-18) moved the shader onto the raw window; step 4 re-derives from it.
`uRange` comes from `hair.lightnessLow/High`, percentiles of the D6-normalised samples, whose
mean across the four sound pigmented fixtures is 0.368 — grey excluded as sparse,
`curly-blonde` as defective. The raw mean is 0.349. Since the shader computes
`u = (raw pixel L − uRange.low) / (uRange.high − uRange.low)` and the ramp spans the envelope
linearly over `u`, the slope against the actual frame pixels is `envelope width / normalised
window width`, which at 0.368 is exactly **1.000 today**.

*This first shipped at 0.350, and the episode is kept rather than deleted.* 0.350 was carried
forward from a "~0.35" that predated the measurement — the floors were computed as `high − 0.35`
and §4.8 was then read as agreeing rather than as the source. It coincides with the **raw**
column and not the normalised one, so the realised slope was 0.95 while the write-up called it
unit slope. That is **trap 5 — an estimate standing in for a measurement — inside the change
written to avoid it**, and the tell was that the number existed before the instrument did.
Approving it by eye would have ratified an estimate and left eight values anchored to nothing.
How the number was nearly set is more useful than the number.

*What §8 does to this is not symmetric, and 0.368 does not escape it.* There is no width correct
both before and after the fix; the two differ by the §4.8 ratio, about 5%. What 0.368 buys is
that **the value being judged is correct in the state it is being judged in**. After the fix the
shader compares like with like, so the denominator becomes the raw 0.349 — whether the fix
normalises the pixel or de-normalises the window, the arithmetic is identical — and 0.368 would
render at slope **1.054**, mildly amplifying, where 0.350 would render at 1.003. §8 therefore
still triggers a re-check; it flips the error from compressive to amplifying rather than
removing it.

The one reading under which 0.368 needs no re-check is if contrast should be preserved in
**normalised** space rather than in the frame's own — restoring the hair's contrast rather than
the room's, which is what D6 exists to do elsewhere. That is a real position, and it is not the
one recorded here, since per-pixel contrast has meant contrast against the source frame
throughout. It is the same decision as §8 and should be settled with it.

*Why level cannot be anchored.* Raw p5 across three blonde fixtures spans **0.211–0.398**, so
within-shade spread exceeds the between-shade signal outright — and p5 is how deep the shadows in
a clip go, not how much pigment the hair carries. The backlit black-haired fixture measures
**lighter than dark blonde**, un-normalised, which settles it. Envelope levels therefore stay at
the values approved by eye and only their floors move. **Anyone anchoring level from these
numbers gets dark blonde darker than jet.**

*The space caveat.* An envelope is absolute output lightness; a window width is D6-normalised.
The residual between them is multiplicative, so it scales widths, and §4.8 measures the ratio per
fixture: **0.889–0.991 on five of six, 0.663 on `curly-blonde`**, whose raw width is normal and
whose normalised width is inflated by its already-known-bad skin reference. That gap is exactly
why the column has to be named: 0.368 and 0.349 are both "the window width".

*The anchor is conditional on the §8 space mismatch, and the fix triggers a re-check.* The shader
compares a **raw** pixel lightness against a **normalised** window, so the slope it realises is
`envelope / normalised window` and 0.368 is that normalised width. Fix §8 and the denominator
becomes the raw width, `t` is computed differently, and **these envelopes have to be re-derived**
— by up to 11% on five fixtures and 34% on `curly-blonde`. That is a re-derivation of values
approved by eye, so it needs a judgement round of its own. Do not close §8 without reopening
this.

### 4.9 The sRGB floor bound, and why hue cannot substitute for it

The width anchor is stated in OKLab, which is perceptually uniform. The screen is 8-bit sRGB,
which is not: near black the encode runs out of codes, so a step OKLab calls visible lands on no
code at all and the dark end goes flat. This is a constraint from the **display**. It does not
replace the width anchor; it bounds where the anchor can be applied.

**One equation, not two constraints.** Width *is* the ramp's end slope, so narrowing an envelope
also shrinks the drop the extension takes below the floor, which changes the headroom needed:

```
floor − depth · (high − floor)  ≥  L*        ⟹    floor ≥ (L* + depth · high) / (1 + depth)
```

`L*` is the lowest OKLab L at which a step of `dL` still moves at least one 8-bit channel. Each
fixture is paired with **its own** `dL` and **its own** depth — one head at a time — and the bound
is the max across them. Not the worst of each, which would describe no real head and bind harder.

**Units.** Spreads, depths and window widths are all OKLab lightness. Depth divided by that
fixture's own window width is in **window widths**, written `t`. An earlier report put 0.025 (a
depth in OKLab L) beside 0.025t (a mean depth in window widths); same digits, two meanings, and
it made the bound look as though it used a mean when it did not. State the unit.

**Depth is p95.** Both ends of the mean/max pair are known-wrong for reasons already in this
document. Mean-of-clamped is the statistic §4.6 criticises — sizing a mechanism against the
typical case when the symptom is a worst case. The single deepest pixel is n=1, and one sample
driving a decision is what closed D7: grey's deepest pixel sits **1.10 window widths** below its
floor and would alone have forced a 52% exemption on jet. p99 is no escape, because on a reading
with few clamped samples it collapses onto that max — `belowCount` runs as low as 1–11 on the
thinnest readings.

| Fixture | dark-tail spread | L* | p95 depth | p99 depth |
|---|---|---|---|---|
| `thick-straight-dark` | 0.005 | 0.1075 | 0.120t | 0.131t |
| `thin-receding-grey` | 0.030 | 0.0375 | 0.673t | 0.844t |
| `dark-blonde` | 0.012 | 0.0740 | 0.174t | 0.223t |
| `blonde` | 0.025 | 0.0375 | 0.383t | 0.454t |
| `curly-blonde` | 0.016 | 0.0600 | 0.229t | 0.256t |
| `long-brown` | 0.022 | 0.0600 | 0.385t | 0.452t |

**p95 and p99 give the same practical ladder**, so the criterion decides nothing — which is the
useful result. p95 is taken because it costs less contrast and has more samples behind it. Every
fixture is included: a percentile absorbs a single extreme sample without needing an exclusion,
so grey needs no special handling here even though it is excluded from the *width* anchor for
being sparse. That exclusion exists for a different reason and does not carry over.

Two independent step sizes agree on L\*: the measured spread 0.005 gives 0.1075, and the ramp
texture's own step 0.368/63 = 0.00584 gives 0.1073. Code density off the transfer curve, for
scale: ~50 codes per unit L at L 0.02, 100 at 0.06–0.08, 200 at 0.10–0.15, 250–300 at 0.20–0.50.

**Scope: derived from jet and dark brown, applied there, and nowhere else.** It was briefly
applied ladder-wide, because one rule reading `min(anchor, high − floor(high))` is cleaner than a
list of exemptions. That moved chestnut, auburn and platinum — three presets already judged by
eye and fine — to fix two that had been reported, and it made `chestnut`/`auburn` worse than it
had ever been. Reverted.

**The rule was not wrong; it was out of scope.** This is ADR 0004's error in a new place: a
correction applied beyond the variation it was derived from. Preset values are the one part of
this project that is not derivable — the instruments can confirm a value was set, never that it
reads as hair — so a rule that overrides an approved eye judgement is not a better rule.

| preset | floor | width | source |
|---|---|---|---|
| jet | 0.15727 | 0.253 | display bound |
| darkbrown | 0.17950 | 0.311 | display bound |
| chestnut | 0.202 | 0.368 | anchor, judged by eye |
| auburn | 0.232 | 0.368 | anchor, judged by eye |
| darkblonde | 0.342 | 0.368 | anchor, judged by eye |
| platinum | 0.422 | 0.368 | anchor, judged by eye |
| blonde | 0.492 | 0.368 | anchor, judged by eye |
| silver | 0.52 | 0.220 | perceptual exemption |

**What scoping costs, recorded rather than hidden.** Two things.

`thin-receding-grey` has to leave the depth term. Including it demands a dark brown floor of
0.2196, above chestnut's judged 0.202, which **inverts the ladder** — and ordering is correctness
rather than taste, since a non-monotonic ladder swaps two shades over. The exclusion is forced,
but it also stands on its own terms: depth in window widths divides by that fixture's own window,
grey's is the narrowest in the set (0.257 against ~0.37) precisely because the hair is sparse and
the window unrepresentative, and at a typical window its 0.673t would read 0.468t. That is the
same reason it leaves the width anchor, not a new one — an earlier note in this section claimed
the two reasons were different and that was wrong.

And the tightest pair is now `darkbrown → chestnut` at a rendered gap of **9**, where uniform
application had put `chestnut → auburn` at 9 instead. Both arrangements have a gap-9 pair
somewhere; this one keeps the six approved presets. `jet → darkbrown`, the pair actually
reported, goes from 7 to 11 (7 read alike, 13 read as different).

### Hue and chroma cannot substitute for lightness. Measured; the result is negative

Recorded because it is the fix that will otherwise be proposed again. Jet and dark brown are **not**
near-identical in hue and chroma: they differ by chroma 0.017–0.026 and hue 5–7°, against
`chestnut`/`auburn`'s 0.015–0.022 and 12–13°. Decomposed at the shadowed end, where the fault was:

| pair | total gap | from ΔL alone | from chroma+hue alone |
|---|---|---|---|
| jet / darkbrown | 7 | **1** | 5 |
| chestnut / auburn | 13 | **7** | 5 |

**Both pairs get exactly 5 codes from chroma+hue.** What makes `chestnut → auburn` work is its ΔL
of 0.030, not its 12° of hue. Holding L equal, the chroma+hue axis delivers **5–8 codes at every
lightness from 0.127 to 0.50** — it is a weak axis everywhere, not only near black. And
exhausting the anchored limits changes nothing measurable: dark brown's chroma raised to
`long-brown`'s measured 0.049, its hue moved to chestnut's 40°, jet's hue raised to 65° — the gap
stays at **7 in every combination**. Zero codes gained.

Lightness is the axis. The answer was to make lightness available again, not to find another one.

---

**Silver is the one exemption from the width anchor.** Its floor is held at 0.52, so it spans
0.22 and runs at slope 0.60. It was raised from 0.46–0.68 to 0.52–0.74 because the lower range
read as **mousy brown** against warm skin, and this spec records of that finding that perceptual
lightness moved while measured lightness did not — no instrument would have caught it and no test
could have been written in advance. Widening to 0.368 puts the floor at 0.372, *below a value
already judged wrong*, and rediscovering it by eye is the one outcome certainly not worth a
judgement round.

The exemption is physical rather than a carve-out for a liked value: at peak chroma 0.011 there
is almost no pigment to read, so lightness carries the entire perception of the shade and the
level-to-perception coupling is far tighter than on a pigmented preset. Contrast is what the
anchor buys, and a shade whose identity *is* its level cannot spend level to buy it.
`tests/ramp.test.ts` enforces the exemption rather than leaving it recorded.

**Jet is not exempted**, though its floor moved 0.23 → 0.042 and it too was raised once for being
too black. It has chroma to carry it, and what happens past its floor is the ramp extension's
behaviour rather than the envelope's — a separate question, left to be judged.

**Dark brown is separated from jet on the lightness axis.** They read alike, and most of why was
width: at 0.18 and 0.21 their envelopes differed by 0.03 at the lowlight — the end where they
collided — against 0.06 at the highlight. Equal widths make that offset constant along the whole
ramp, which is most of the fix.

The rest is a level change, 0.47 → 0.49, the midpoint of jet's 0.41 and chestnut's 0.57 so it is
0.08 from each rather than 0.06 from one and 0.10 from the other. **That 0.49 is a spacing
convention, not an anchor.** Nothing measures it and nothing could — level is precisely the
quantity these fixtures cannot settle — and it is an even-spacing rule applied to one preset
because that preset had a reported fault. The eight floors do not otherwise obey it: sorted, they
gap 0.080 / 0.080 / 0.030 / 0.110 / 0.080 / 0.070 / 0.028. Read it as a tie-break between plausible
values; if it reads wrong by eye there is no measurement to defend it. Chroma is deliberately not
the lever — at peak 0.045 it is already at what `long-brown` measures.

**Two assertions changed shape, because equal widths remove disjoint envelopes.** `silver floor >
jet ceiling + 0.08` and `every blonde output pixel above every black input pixel` were both free
while envelopes were narrower than the window, and neither is available at slope 1. Both are now
asserted per ramp position instead: silver exceeds jet at every `t`, and every strand comes out
of a blonde recolour lighter than it went in. **The old silver/jet assertion carried two
purposes** — shade ordering, and the mousy-brown perceptual finding that set silver's floor — and
only ordering migrated. The second is restored as a silver-specific test of the absolute bound,
available again because silver is exempt from the width anchor, so the exemption is enforced
rather than decorative. Per-position is the comparison the rendering actually makes — both presets read the same window on the same frame, so a strand takes the same
`t` under each. Comparing across positions is a lowlight under one preset against a highlight
under the other, which nothing on a head does.

**D10 — Sparse masks route to Studio mode.**
When face-normalised coverage falls below the gate, Mirror does not degrade silently into a
flickering mess. It says the hair is too fine for a live preview and hands off to Studio,
which has no stability requirement.

**D11 — The colour suggestion is always correctable, never a silent default. In v1 there is no
suggestion at all.**
Given the measurement error demonstrated above, presenting detection as confident would be
a bad call.

*Resolved to its limiting case by D7.* No suggestion is the most correctable a suggestion can
be, so D7's outcome satisfies D11 rather than retreating from it. The requirement stands
unchanged for anything that does eventually suggest a colour — Studio included, and D7 if more
unpigmented subjects ever reopen it.

The capability moves rather than disappearing. Mirror renders the recolour live, so someone
comparing themselves against a swatch in their own reflection is doing a better identification
than the measurement can: full colour vision, their own hair, the light they are actually
sitting in, and a correction loop that runs at the speed of looking.

**D12 — The self-view is mirrored by default. The user can switch to the view as others see
it. The switch is display only.**
Two buttons in Mirror mode: **Mirrored** (the default) and **As others see you**. Mirrored is the
default because a live self-view that is not mirrored reads as video of someone else — the
reasoning `composite.frag` already carried. The other view exists because a haircut is mostly
seen by other people, and the unflipped image is the one they get. The setting is not remembered:
every session opens mirrored.

*One flag, read by both pass-3 programs.* `RenderOptions.mirror` becomes the `uMirror` uniform,
written in one line of `renderGraph.ts` for whichever of `composite.frag` or `recolour.frag` is
bound. **This replaced a defect, not only a feature gap:** composite had a hardcoded flip and
recolour had none, so picking a preset flipped the picture left-for-right. Two copies of a
handedness rule disagreed, which is the same failure as two copies of any rule kept in step by
hand; now there is one.

*Display only, and why that is structural rather than a promise.* Only pass 3 reads the flag,
and pass 3 draws to the screen. Passes 1–2, the mask reductions, the colour gather, the
landmarks and every distribution in §4 work on the uploaded frame and the mask in unmirrored
frame space. So image-right is the subject's anatomical left **whichever view is chosen**, and
the per-side rows in §4.10 keep their meaning.

*Tested both ways, and the tests were shown to fail when they should.* `tests/camera/display.spec.ts`:

1. A magenta marker is painted into the camera stream at the frame's left edge, before the app
   sees it, and its screen position is read from screenshots in mask view and recolour view in
   both states. Mirrored puts it on the right in both views; as others see you puts it on the
   left in both.
2. On a frozen frame, the latest window offsets and per-side clamp fractions are sampled before,
   during and after toggling, against a control of the same samples with no toggle between.

*Results, six fixtures.* The marker's screen centroid is **0.944 mirrored and 0.055 as others
see you, in both mask and recolour view, on all six** (its frame-space centre is 0.055). On a
frozen frame, some fixtures measure **bit-identically** across the toggle and the rest jitter
slightly whether or not it moves; which ones depends on the frame the stream froze on
(`curly-blonde` was exact in one run and jittered in the next). `dark-blonde` and `long-brown`
were exact in all three runs. Where there is jitter, the toggle adds nothing beyond it:
`thick-straight-dark`'s offset read 0.011287 mirrored and 0.011297 unmirrored, while its left and
right clamps differ from each other by 0.106. **Across three six-fixture runs the toggle moved nothing
beyond noise on any fixture; the two runs under the final tolerance passed 24/24 tests.**

*The identity test was wrong once, and how.* It first compared the range of 24 samples across
the toggle with the range of 16 control samples. A range grows with sample count, so it failed on
exactly the three jittery fixtures with no effect present — the full-suite run was 154 passed,
3 failed for that reason alone. It now compares means. The tolerance is the larger of 4 standard
errors and 3× a no-toggle control difference, because readings on a frozen frame are
autocorrelated and the naive standard error understates the noise (a no-toggle control measured
4.5 SE on its own).

**Superseded 2026-09-19: the limits are absolute, and the check runs in the serial phase.**
`windowOffsetLow` 3.5e-4, `windowOffsetHigh` 1.0e-3, the two clamp rows 1e-6, with the first
sample after each toggle dropped. Why each part:
- *Absolute, not relative.* The SE is not a noise measure once an effect is present: one stale
  sample after the toggle sets it, which is why every planted fixture read 9.3-9.5 SE whatever
  the shift. And the relative limit broke on 2 of 96 unplanted cycles three-wide.
- *The offset numbers* are about 2x the unplanted serial maximum (1.66e-4 / 4.77e-4, 96 cycles,
  `test:cam:noise`). Predicted from recorded shifts: the skin plant clears them by 5.2x or more.
  **Measured by re-planting (2026-09-19): caught on all six, but the smallest margin is 3.8x**
  (table below), so the prediction was 1.4x optimistic on `thin-receding-grey`.
- *Serial.* Three-wide, a noise run's maximum was 1.10e-4 / 2.20e-4, but the one reading taken
  in the real parallel phase was 3.15e-4 / 6.27e-4, outside anything the noise run reproduced.
  A parallel limit would rest on that single reading and cut the plant margin to 2.9x. Serial
  limits come from 96 cycles in the conditions they now run in. Cost: about +5 min per full run.
- *Clamp rows at the floor.* Since §8 step 2 they are bit-identical on a frozen frame (max
  1.4e-16 in either phase), so 1e-6 is noise-free and 5.5e4x below the planted left/right swap.

**The skin-reference plant, re-run against the absolute limits (2026-09-19).** Same plant as
below (the `oval` skin sample's mask mirrored whenever the view is unmirrored), serial, one run,
face at 48/48 on all six. **Caught 6/6, every one on `windowOffsetLow`.** Margin is the asserted
statistic (first sample after each toggle dropped) over the limit:

| Fixture | `windowOffsetLow` | margin | `windowOffsetHigh` | margin |
|---|---|---|---|---|
| `thick-straight-dark` | 2.46e-2 | 70x | 4.52e-2 | 45x |
| `thin-receding-grey` | 1.33e-3 | **3.8x** | 2.01e-3 | **2.0x** |
| `dark-blonde` | 2.89e-3 | 8.3x | 7.25e-3 | 7.3x |
| `blonde` | 7.00e-3 | 20x | 1.28e-2 | 13x |
| `curly-blonde` | 1.91e-2 | 55x | 4.75e-2 | 48x |
| `long-brown` | 2.64e-1 | 754x | 5.03e-1 | 503x |

The clamp rows do not move under this plant (≤8e-17), as they should not: they compare raw
samples with the raw window, and neither depends on the skin reference. They are the check for
the left/right swap, not the skin detector. `thin-receding-grey` is the thin one, at 3.8x, one
run; the shift varies between frozen frames, so a smaller one is possible on another frame.

*Both tests were shown to fail when they should*, by planting the bugs they exist to catch and
reverting them. Recolour left unmirrored: the marker lands at 0.055 in mirrored recolour view
against 0.944 in mask view, and the handedness test fails. A gather that reads the flag,
sampling the mirror-image region while labelling sides from the unflipped one — the real form of
a measurement leaking display state — moves `thick-straight-dark`'s offset by 1.66e-3 (9 SE,
28× the control) and its left clamp by 0.055 (9 SE), and the identity test fails.

*The skin-reference plant, redone where it runs.* The bug it targets: **the D6 skin sample reading
the display flag** — the face-skin class mask mirrored against the frame whenever the view is
unmirrored. That would move the skin reference with the toggle, and through it every normalised
hair value, which is what `windowOffset` measures. **The first two attempts never executed and
proved nothing.** One went into the `bbox` skin branch and one into the startup warmup call, but
the default `?skinregion` is `oval`, the third branch. So the dark-blonde "detection" from the
first attempt was not a detection: it was a false alarm from the range comparison that was
replaced above. Planted in the `oval` branch, the identity test (`displayIdentity.spec.ts`) fails
on five of six fixtures, with offset low moving by:

| Fixture | offset low, mirrored → as others | shift | SE | result |
|---|---|---|---|---|
| `thick-straight-dark` | 0.0172 → 0.0002 | 1.70e-2 | 1.81e-3 | caught |
| `thin-receding-grey` | 0.0370 → 0.0334 | 3.65e-3 | 3.88e-4 | caught |
| `dark-blonde` | 0.0017 → −0.0013 | 2.99e-3 | 3.16e-4 | caught |
| `blonde` | 0.0529 → 0.0318 | 2.11e-2 | 2.23e-3 | caught |
| `curly-blonde` | 0.0607 → 0.0607 | 0 | 0 | **missed** |
| `long-brown` | 0.0141 → 0.0601 | 4.60e-2 | 4.90e-3 | caught |

**The `curly-blonde` miss is the plant not running, not the test failing to see it — verified.**
The spec now prints how many samples had a face present, because the `oval` branch only runs when
there is one. Rerun with the plant: `curly-blonde` had a face at **0 of 48** samples and passed, and
so did `long-brown` this time (0 of 48), although it was caught in the earlier run.
`thick-straight-dark` and `dark-blonde` had a face at **48 of 48** and both failed (offset shifts
1.28e-2 and 2.02e-3). Over every planted run, **all 7 fixture-runs with a face failed, and the 3
without one could not have**. Whether a frozen frame has a face depends on the moment it froze.
Without the plant, the spec passes on all six.

**What that leaves uncovered:** a skin-path bug is caught only on runs where the frozen frame has
a face. **Closed 2026-09-17 by freezing only on a face** (`freezeOnFace`, `displayHarness.ts`):
it freezes only while the face is tracked live (a new face area on three consecutive readouts),
and the face must then be reported on four consecutive readouts after the 2s hold has run out, so
it was found on the frozen frame itself. The settle happens inside it, and the face is checked
again afterwards over longer than the hold, because the landmarker can drop a face on a frozen
frame it has already found one in (`dark-blonde`, 0 of 48 samples after a confirmed face). Any
miss resumes the stream and retries, failing after 90s with the cause named. Every sampling block must still have a face, for the case the
landmarker loses one on a frame it found one in. A no-face plant fails 6/6 at the timeout.

**The skin plant, re-run under it: caught on all six** (2026-09-17), face 48/48 on each.
`windowOffsetLow` shift and SE:

| Fixture | shift | SE | result |
|---|---|---|---|
| `thick-straight-dark` | 6.59e-3 | 7.0e-4 | caught |
| `thin-receding-grey` | 1.85e-3 | 2.0e-4 | caught |
| `dark-blonde` | 1.83e-3 | 2.0e-4 | caught |
| `blonde` | 2.08e-2 | 2.2e-3 | caught |
| `curly-blonde` | 4.47e-2 | 4.7e-3 | **caught**, first time |
| `long-brown` | 5.24e-3 | 5.6e-4 | **caught**, first time |

The retry was shown by planting one plain grey frame on the first freeze: all six recovered on
the 2nd or 3rd freeze with a face at 48 of 48 samples. (A first version of that plant filled the
canvas outside its painter and never reached the stream; a screenshot probe showed the frozen
frame was not grey, and the plant was moved into the painter.) With the final helper,
`thick-straight-dark` then failed the comparison on noise, 2.29e-5 against a 4 SE limit of
2.10e-5 with a control of 7.3e-7: the autocorrelation weakness described above, at 4.4 SE and
300x below the skin plant on that fixture. Final helper, unplanted, three six-fixture runs: 18/18
identity checks with a face at 48 of 48 samples. Before the
tracked-live condition existed, the same plant left `long-brown` failing after ten freezes: once
the grey frame had reset tracking, freezing on the first new detection landed on frames where the
face was not tracked.

**The SE count is not a margin (2026-09-18).** Every fixture scored 9.3-9.5 SE under the skin
plant while the shift varied 25x. The first sample after each toggle still describes the state
before it (confirmed on `long-brown`: those samples sit a whole shift, 5.64e-3, from the rest of
their blocks), and one such sample in each 12-sample block gives toggle / SE = 9.39 whatever the
shift. With it dropped the SE is 5.0e-6 and the plant ~1,100 SE. Unplanted, over 96 cycles on
the six (`npm run test:cam:noise`), the toggle difference peaks at 1.66e-4 on `windowOffsetLow`
and 4.77e-4 on `windowOffsetHigh`, both `dark-blonde`, and never exceeded the current limit.
**Proposed, not applied:** absolute limits at about twice those maxima (3.5e-4, 1.0e-3; clamps
2.5e-3, 3.5e-3) and skipping the first sample after a toggle; the skin plant then clears the
limit by 5.2x (`dark-blonde`) to 128x (`curly-blonde`). Table in PROGRESS.

**Noisier in parallel (2026-09-18).** The suite's value phase runs three-wide; on `blonde` the
unplanted toggle difference then read 3.15e-4 (`windowOffsetLow`) against a serial maximum of
1.66e-4 over 96 cycles. The check still passed — its limit is relative — but any absolute limit
has to be measured in the phase the check runs in.

**Detection limit:** an effect below roughly 4 SE — about 1e-4 of offset on the jittery
fixtures, anything at all on the bit-identical ones — would pass, and so would any effect on a
code path that the frozen frame does not exercise.

*Frame rate.* The relative gate passed on all six in the full run, ratios **0.969–1.030** against
the 0.90 floor, with `gpuInference` at 14.3–23.4ms and machine GPU load at 0.6% before the run.
The shader change is one uniform read and a `mix` per fragment on the pass-3 path.

**What nothing tests:** that a real person reads the mirrored view as a mirror, and that the
buttons are understandable. That is a judgement by eye.

---

### 4.10 The §8 displacement, measured on the reporter's own camera — and what it is not

`npm run test:cam:local`, both clips, 90 colour readings each, session distributions. These are
the developer's own webcam and own hair — the same camera and the same head the black-block
fault was reported on — which is what makes them able to answer a question the standing six
cannot. They are **not** comparable to the six (different camera, 1920×1080, `XCOLORRANGE=FULL`);
nothing here belongs in the §4.4, §4.6 or §4.8 tables.

**The measurement the fault item asked for.** `window offset low` is `normalised edge − raw
edge`, the §8 mismatch as a number:

| Clip | window offset low | offset high | norm window width | as % of window | face hit rate |
|---|---|---|---|---|---|
| `static` | **0.0143 ± 0.0009** [0.013, 0.016] | 0.0376 ± 0.0022 | 0.4280 | **3.3%** | 1.00 |
| `motion` | **−0.0024 ± 0.0184** [−0.043, 0.036] | −0.0048 ± 0.0400 | 0.3411 | **−0.7%** | 0.77 |

**On this subject the displacement is at the benign end of the range §4.8 measured**, which runs
0.5% (`dark-blonde`) to 21.5% (`curly-blonde`). `static` sits third-lowest. On `motion` it is
**centred on zero** and its worst single reading in either direction is 0.043.

**This also contradicts the face-rate chain, from a fifth direction.** The `motion` clip runs at
a 0.77 face hit rate against `static`'s 1.00 — the stale-reference regime §8 proposes as the
cause of `curly-blonde`'s 21.5% — and the offset does not grow. It goes to zero mean with wider
spread. That is the same contradiction `long-brown` already supplies, on the same quantity, and
it is now two fixtures against the chain rather than one.

#### What the displacement does to a rendered pixel, which is what was actually unknown

The shader compares a raw `lab.x` against the normalised window, so a pixel's excursion below
the window edge is `E = offsetLow + d_norm / k`, where `d_norm` is its measured depth below the
normalised edge and `k` is the width ratio. Both terms are measured. Passing `E` through
`rampSample` — the written specification of `recolour.frag` — and encoding to 8-bit sRGB gives
the rendered code, which nothing had done before:

| Excursion below the window | jet | darkbrown | chestnut | auburn | darkblonde | blonde |
|---|---|---|---|---|---|---|
| `static`, at the floor (E=0) | 17,11,8 | 28,13,7 | 37,16,9 | 50,18,15 | 69,52,41 | 115,92,74 |
| `static`, mean max depth (E=0.090) | 6,3,2 | 11,3,1 | 16,3,1 | 27,4,3 | 47,34,25 | 90,71,57 |
| `static`, **§8 fixed** (E=0.076) | 7,4,3 | 14,4,2 | 19,4,2 | 31,6,4 | 50,37,27 | 94,75,59 |
| `static`, worst max depth (E=0.142) | 2,1,1 | 4,1,0 | 6,0,0 | 15,1,0 | 35,24,16 | 76,60,47 |
| `static`, **§8 fixed** (E=0.128) | 3,2,1 | 6,1,0 | 8,1,0 | 19,1,1 | 38,27,19 | 80,63,50 |
| `motion`, worst p95 depth (E=0.124) | 2,1,0 | 3,0,0 | 4,0,0 | 12,0,0 | 32,22,14 | 73,57,45 |
| `motion`, worst max depth (E=0.177) | **0,0,0** | **0,0,0** | **0,0,0** | 2,0,0 | 18,10,5 | 56,44,34 |
| `motion`, **§8 fixed** (E=0.180) | **0,0,0** | **0,0,0** | **0,0,0** | 2,0,0 | 17,9,5 | 55,43,33 |

**Fixing §8 is worth at most three sRGB codes, and on `motion` it is worth −1.** The offset is
negative there, so correcting the space makes the deepest pixel marginally darker. A three-code
change does not turn strand detail into a flat black block, and a mechanism that cannot reach
the symptom is not the cause of it however well the story fits.

**What does reach it is the extension's own depth.** At `motion`'s worst excursion, jet,
darkbrown and chestnut all render **0,0,0** while darkblonde renders 18,10,5 and blonde 56,44,34
— which is the reported split exactly: four darkest black, lighter presets unaffected. The
excursion that produces it is 0.177 of lightness against a window only 0.341 wide, and it is
reached because the smoothed window intermittently sits well above the hair: `clamped low` on
`motion` is 0.0851 ± 0.1144 with a **maximum of 0.508**, and `tail below count` reaches 449 of
~1035 samples. Half the hair below a p5 edge is a window that has lost the hair, not a dark tail.

**A lit region is reached the same way.** §8 was preferred because it was the only candidate that
could darken lit hair. A window-tracking excursion does it too, and more easily: when the window
sits above the *whole* head, every pixel is below it, not just the shadowed ones. That removes
the observation that ruled the other candidates out.

**The floor bound (§4.9) does not govern this, which is the gap.** It bounds where an envelope's
*floor* may sit in 8-bit sRGB. The extension goes *below* that floor by design, by up to 0.19 of
lightness here, and nothing bounds how far. Two of three channels are already at 0–3 by E=0.09 on
chestnut — the block arrives by 8-bit quantisation and the chroma rolloff well before the L=0
clamp does anything.

**The side asymmetry is real, is on the reported side, and §8 cannot produce it.** `clamped right`
runs 0.1555 ± 0.0101 against `clamped left` 0.0529 ± 0.0074 on `static`, and 0.2167 ± 0.1581
against 0.0618 ± 0.0340 on `motion` — ~3× on the same side in both clips. `windowFit` measures
`u` in unmirrored frame space, so image-right is the subject's anatomical left. A multiplicative
whole-window displacement scales both sides alike and cannot produce a one-sided symptom.

**Read against the six, the `motion` clip is a deliberate-rotation clip.** It establishes that the
mechanism reaches 0,0,0 on this subject's hardware. It does not establish how often those
episodes occur in ordinary use, and the deepest figures are `belowMaxDepth`, which is n=1 — the
p95 row is there because it has ~22 samples behind it and is already at 4,0,0 on chestnut.

#### The static clamp asymmetry is a standing illumination split, not the lag

The 3x side asymmetry survives on a clip whose window does not move: `window low` is
0.2644 +/- 0.0006 over 91 readings, a window fixed to within 0.14% of its own width. Lag cannot
produce a standing 3x split against a window that is not moving, so the static and motion
effects are two things and are recorded as two things.

Per-side percentiles, `static`, 91 readings, normalised lightness -- the same space as the
window, so they are read against it directly:

| Quantity | left half | right half | window |
|---|---|---|---|
| p5 | 0.3191 +/- 0.0052 | 0.2467 +/- 0.0033 | low **0.2644** |
| p50 | 0.4919 +/- 0.0042 | 0.3682 +/- 0.0037 | high **0.6931** |
| sd | 0.1041 +/- 0.0020 | 0.1446 +/- 0.0019 | width 0.4285 |
| `clamped` | 0.0521 | 0.1558 | |

**Neither median is below the window, so no side "sits below a whole-head window".** What the
numbers show instead is a whole-window *position* problem: the right half's median sits at
t = 0.242 and the left half's at t = 0.531, a standing separation of 0.124 of lightness, or
**29% of window width**. The window is centred on a head whose two halves occupy different parts
of it, so the darker half's lower tail is clipped (p5 0.0177 *below* the low edge) while the
lighter half's is nowhere near it (p5 0.0547 *above*). That is the whole of the 0.0521 against
0.1558 clamp split, and it is a property of how the subject is lit, not of the smoothing.

**The detail is in the source on the darker side.** `right sd` is 0.1446 against `left sd`
0.1041 -- the clipped half has *more* lightness spread, not less. So a flat render there is the
mapping discarding variation that the frame contains, which is the case a knee or a bound can
actually address. It is the opposite of the `thick-straight-dark` finding in §4.6, where the
dark tail had almost nothing left to recover.

**Not established here:** whether the 29% separation is lighting, head geometry, or the mask
taking more shadowed pixels on one side. One clip, one subject, one room. It is a standing
property of *this* recording, and nothing in it says the split generalises.

#### How often a near-black result happens, rather than whether it can

The 0,0,0 figures above are `belowMaxDepth` at its session maximum -- one pixel in one reading,
twice n=1. Session percentiles now exist on every row, so the same `rampSample` encoding can be
read at the typical and near-worst reading instead. Excursion is `offsetLow(p50) + depth / k`
with the clip's own p50 window; only the depth percentile varies down the table, because
compounding two p95s would describe a reading that never occurred.

| Clip, depth statistic | jet | darkbrown | chestnut | auburn | darkblonde | blonde |
|---|---|---|---|---|---|---|
| `motion`, within-reading p95, at session p50 (E=0.042) | 10,6,4 | 18,6,3 | 25,7,3 | 37,9,7 | 56,42,32 | 100,80,64 |
| `motion`, max depth, at session p50 (E=0.057) | 8,5,3 | 15,5,2 | 21,5,2 | 32,6,5 | 52,38,28 | 95,76,60 |
| `motion`, within-reading p95, at session p95 (E=0.114) | 2,1,1 | 4,1,0 | 6,0,0 | 16,1,1 | 35,24,17 | 77,61,48 |
| `motion`, max depth, at session p95 (E=0.129) | 1,1,0 | 3,0,0 | 4,0,0 | 12,0,0 | 31,21,14 | 72,57,45 |
| `motion`, max depth, at session max (E=0.178) | **0,0,0** | **0,0,0** | **0,0,0** | 2,0,0 | 18,10,5 | 57,44,34 |
| `static`, max depth, at session p50 (E=0.092) | 5,3,2 | 11,3,1 | 16,3,1 | 27,4,3 | 47,34,25 | 90,71,56 |
| `static`, max depth, at session p95 (E=0.127) | 3,2,1 | 6,1,0 | 8,1,0 | 19,1,1 | 38,27,19 | 80,63,50 |
| `static`, max depth, at session max (E=0.146) | 2,1,1 | 4,1,0 | 5,0,0 | 14,0,0 | 34,23,15 | 75,59,47 |

**Fully black is the worst case, not the typical one.** On the median `motion` reading chestnut's
deepest pixel renders 21,5,2 -- dark, not black. 0,0,0 appears only at the session maximum.

**The frequency is in `clamped low`, and it is bimodal.** On `motion` its p50 is 0.0504 -- exactly
what a p5 edge gives by construction, i.e. the median reading is textbook -- while its p95 is
0.4441 and its max 0.514. So roughly one reading in twenty has ~45% of the hair below the window,
and at ~3Hz that is an episode every few seconds *during deliberate rotation*. On `static` the
same row is 0.0506 +/- 0.0041 with a maximum of 0.059: the episodes do not occur at all.

**This is what a small, intermittent dark patch looks like as a number**, and it matches the
revised judgement by eye recorded in `docs/PROGRESS.md` -- occasional small dark patches rather
than persistent blocks.

**Instrument cost: none measurable.** Four extra nearest-rank percentiles per reading over the
two half-sets. `colourCost` reads 0.999ms against 1.034ms before the change, so the added work is
under the run-to-run noise floor rather than free by argument.

**Reproducibility.** `static` was read twice within one session (45 readings at mask view, 90
after chestnut) and the offsets agree to 0.0001. The distributions are preset-independent by
construction — `windowFit` runs on the smoothed render window, which is built whether or not a
target is selected — so the second block is a superset of the first rather than a second sample.

---

## 6. Stack

| Layer | Choice | Why |
|---|---|---|
| Frontend | TypeScript + Vite + React | React for the UI shell only |
| Vision | MediaPipe Tasks Vision (Apache-2.0) | In-browser, free, unlimited, no server |
| Pixel pipeline | Raw WebGL2 fragment shaders | D1. Not three.js — this is 2D compositing in v1 |
| Frontend host | **Local only: the Vite dev server (`npm run dev`) on the developer's machine** | v1 is a local app for one user; no hosting (scope change 2026-09-26). `localhost` is a secure context, so `getUserMedia` works over plain HTTP. *Amended 2026-09-26; was "Cloudflare Pages or GitHub Pages: static, free, HTTPS".* |
| Studio backend | Hugging Face Space, ZeroGPU, private, called with the developer's own token through the Vite dev-server proxy | Only free source of real GPU. **Generations bill the developer's account** (free: 5 min/day), not a visitor. The token lives in `.env.local` and is added by the proxy on the Node side, so it never reaches the page or a build. *Amended 2026-09-26; was "quota bills the visitor's IP: a browser call from our site carries an IP token, never the visitor's sign-in", which still describes a hosted deployment (spike doc §12).* |
| Model | FLUX.2-klein-4B (Apache-2.0): instruction-based image editing, 4-step distilled, runs on ZeroGPU `large` at 1× quota | Picked in the Studio spike (`docs/spikes/studio-generation.md` §5): 3 of 3, cuts match by eye, 3.4–7.0 s of quota per image at 20 s declared. Not a hair-transfer model; the Stable-Hair class was not tested. *Amended 2026-09-24; was "Diffusion hair transfer (Stable-Hair class), confirmed viable in Spike 1".* |

ZeroGPU quota, as documented: unauthenticated visitors 2 min/day, free accounts 5 min/day, PRO
40 min/day. **v1 uses the account tier only** (local, own token). *Amended 2026-09-26.* Measured on
the logged-out tier, and relevant only if the app is ever hosted: an IP-token caller's seconds
allowance is at least 178 s, and **the binding limit is a runs limit** (three admitted runs, then
refused, on two days, with most seconds unspent), so images per day cannot be derived from seconds
(§12 of the spike doc). Whether the account tier has a runs limit is unknown: the account made at
least 14 admitted runs on 2026-09-24 without meeting one. Free personal accounts may host up to 2 ZeroGPU Spaces
(verified email, account older than 30 days). **A paused ZeroGPU Space still counts, and a free
account cannot host a Gradio Space on CPU** (402, measured 2026-09-24,
`docs/spikes/studio-generation.md` §12), so every Gradio Space on the account takes one of the two
slots. *Amended 2026-09-24.* Spaces sleep after 48h idle on free CPU.

---

## 7. Scope

**v1** — Mirror mode with colour. Studio mode with preset cuts. Multi-angle capture.
Colour picker with no suggestion (D11, resolved by D7). Any future suggestion must be
correctable (D11). *Amended 2026-09-24, with the §3 Mirror bullet; both said "correctable
suggestion", which D7 and D11 had already ruled out for v1.*

**v2** — Sliders (length, curl, thickness, mess, volume), implemented as prompt weights with
an explicit Apply, not live drag. 3D overlay styles for longer-than-current hair.

**Not doing** — Real-time generative restyle. 3D photogrammetric head reconstruction.
Both are documented in `docs/decisions/` with the reasoning, because the rejections are
part of what the project demonstrates.

---

## 8. Open

**State at handoff (2026-09-19).** The D9 colour work is closed: the raw/normalised fix (below) is
done, all eight presets are accepted by eye, and the ladder is ADR 0006. **Preset values are frozen
for the UI design work unless the reporter says otherwise.** Open and unscheduled: the window/lift
dependence (the same preset lifts some heads far more than others; deferred, no fix proposed),
the MediaPipe slowdown in long sessions (landmarks 4.0 -> 19.9ms and inference 15.6 -> 30.5ms per
frame over five minutes), the still-head per-side lighting split (§4.10), window tracking
(parked), and the canvas backing-store fix (below). The list follows.

- Preset library scope. Blocks the `style-catalog` skill.
- ~~Whether Studio consistency across three angles is acceptable, or needs seed/reference
  pinning.~~ **Resolved 2026-09-24: judged acceptable by eye, no seed or reference pinning**
  (`docs/spikes/studio-generation.md` §11). One person, one clip, one seed, so §3's UI caveat
  stands.
- **PARKED (2026-09-26): out of scope for v1, revisit only if this is ever hosted.** v1 is
  local-only, for the developer (§6). The item as it stood, kept: Privacy: Studio sends face images
  off-device. Consent flow and retention policy required
  before any public deployment. See the `privacy-boundary` skill.

- **THE D9 WINDOW INTERMITTENTLY LOSES THE HAIR, AND THE EXTENSION BELOW IT IS UNBOUNDED.**
  **Status (2026-09-17): the blocks are accepted by eye and not fixed. The extension bound is
  dropped; the window tracking is parked.** Kept here for the mechanism and the numbers, which
  still apply if anything later widens the extension or narrows a window.

  **A separate effect, open: per-side lighting on a still head.** On the static clip the window
  is steady (`window low` sd 0.0006), yet the two halves of the head sit 29% of window width
  apart in it (§4.10). That is not lag. It is not explained and not scheduled.

  *The measured cause of the black-block fault, at the head of this list because it is what the*
  *reporter can see. §4.10 on the reporter's own camera: `clamped low` on the motion clip is*
  *0.0851 ± 0.1144 with a maximum of **0.508**, and `tail below count` reaches 449 of ~1035*
  *samples. Half the hair below a p5 edge is a smoothed window sitting above the hair, not a*
  *dark tail — p5 puts 5% there by construction.*

  *At that excursion (E = 0.177 against a 0.341 window) `rampSample` renders jet, darkbrown and*
  *chestnut at **0,0,0** and auburn at 2,0,0, while darkblonde renders 18,10,5 and blonde*
  *56,44,34. That is the reported split exactly, it reaches a lit region because the window sits*
  *above the whole head rather than above one side of it, and it needs nothing changed about any*
  *preset value to happen.*

  *Two separable defects, and they should be separated before either is fixed:*

  1. *The **window tracking**. `RANGE_SMOOTHING` lags the hair, and the lag is worst where the*
     *subject moves. This is ADR 0004's territory and the same quantity §4.6 attributes*
     *`curly-blonde`'s clamp behaviour to.*
  2. *The **unbounded extension**. §4.9's sRGB floor bound governs where an envelope's floor may*
     *sit. The extension goes below that floor by design — here by up to 0.19 of lightness — and*
     *nothing bounds how far. Two of three channels are at 0–3 by E = 0.09 on chestnut, so the*
     *block arrives by 8-bit quantisation and the chroma rolloff well before the L = 0 clamp*
     *does anything. D9 chose extension over a knee on measured grounds (§4.6) and that choice*
     *is not in question; what was never bounded is how far it may run.*

  *Not yet measured: how often the deep episodes occur in ordinary use. §4.10's worst figures*
  *come from a clip shot with deliberate rotation, and `belowMaxDepth` is n = 1 — though the*
  *p95 row, with ~22 samples behind it, is already at 4,0,0 on chestnut. **Do not tune a preset*
  *floor against this.** A floor raised to survive an excursion the window should not have*
  *produced compensates for the tracking defect and is bound to it.*

- **THE RECOLOUR SHADER COMPARES A RAW PIXEL LIGHTNESS AGAINST A D6-NORMALISED WINDOW.**
  **FIXED by step 2 (2026-09-18): the window is now the smoothed raw one. The envelopes are owed
  their re-derivation (steps 3-5). What follows is the record of the defect.**
  *Still a correctness defect and still owed a fix. **It is no longer the candidate for the***
  ***black-block fault — that was measured and it is not.** §4.10, on the reporter's own*
  *camera and hair: the displacement is 0.0143 (3.3% of window width) on the static clip and*
  *−0.0024 on the motion clip, against the 0.5–21.5% §4.8 measured on the six. Passed through*
  *`rampSample` and encoded to 8-bit sRGB, fixing it is worth at most three sRGB codes, and on*
  *the motion clip it is worth −1 because the offset there is negative. A three-code change*
  *does not turn strand detail into a flat black block.*

  ***What reaches the symptom is the extension's own depth under a window that has lost the***
  ***hair***: `clamped low` peaks at 0.508 of samples on the motion clip, and at that excursion
  *jet, darkbrown and chestnut all render 0,0,0 while darkblonde renders 18,10,5 — the reported*
  *four-vs-rest split exactly. That mechanism reaches a lit region too, so the observation that*
  *ruled the other candidates out no longer selects this one. Full table and the arithmetic in*
  *§4.10. The fault now belongs to D9 window tracking and to the unbounded extension below the*
  *§4.9 floor, not here.*

  *Recorded because the reasoning was sound and still lost: the mechanism was right in FORM —*
  *a window sitting above the pixels, running them down the extension — and wrong about the*
  *CAUSE of the displacement. A story that explains every observation is not thereby the only*
  *story that does, and this one was preferred for being the only candidate that reached a lit*
  *region when a second candidate reached it more easily.*

  are different spaces. `uRange` comes from `hair.lightnessLow/High`, which are percentiles of
  the *normalised* samples, while the shader's `lab.x` is OKLab straight off the frame. The
  predicted consequence is that the window sits off the pixels by the subject's own skin
  residual, and the measured clamp is consistently heavier at the low end (0.057-0.167 below
  against 0.047-0.061 above on five of six fixtures), which is the direction that offset would
  produce.

  **Now supported and bounded, from an instrument built for something else (§4.8).** D6 is
  multiplicative in L, so the width ratio is a whole-window scale: the normalised window sits
  above the raw pixels at both edges, by 0.002–0.052 at the low edge and 0.006–0.096 at the high
  one across five fixtures, and 0.121 / 0.313 on `curly-blonde`. As a fraction of window width
  that is 0.5–14.8% on the five and 21.5% on `curly-blonde` — which is also the fixture with the
  worst clamp tracking. Every offset is positive and the high edge is displaced further on every
  fixture, which is a scale about zero rather than a bias, and it is the direction that puts
  pixels low in the window. That is the predicted signature, and it is the first evidence for it
  rather than a restatement of the prediction. **The offset is strongly subject-dependent** —
  `dark-blonde` at 0.002 against `blonde` at 0.052 on a comparable window — so it is the skin-tone
  residual this section already records as unquantified, now bounded.

  **Candidate, not a finding: the offset may be part of `curly-blonde`'s window tracking rather
  than only of the clamp asymmetry.** §4.6 attributes its clamp behaviour to a window that
  "intermittently loses the hair" and files it under ADR 0004 as a tracking problem. But a 21.5%
  offset means the window sits a fifth of its own width above the pixels *as a standing
  condition*, which is a large fraction of what the tracking story is being asked to explain. If
  a substantial part of that is a space bug rather than instability, it is fixable here and ADR
  0004's conclusion is narrower than it reads. **Not established** — a standing offset and an
  intermittent one produce different signatures, and nothing has separated them. Recorded so the
  §8 fix is checked against `curly-blonde`'s tracking afterwards rather than only against clamp
  asymmetry.

  **The skin-tone ordering is a pattern and explicitly not a claim.** The offsets sort
  `dark-blonde` 0.5% and `long-brown` 2.6% at one end against `blonde` 13.3% and
  `thin-receding-grey` 14.8% at the other, which is the direction the residual
  `subject skin / canonical skin` would produce. No fixture in this set was shot to span skin
  tone — this section records that below — so n=6 supports a direction and nothing more. Do not
  quote it as a skin-tone effect.

  Still not investigated, and deliberately not fixed inside another task. Note that the clamp
  fractions above are computed on the CPU in `windowFit`, comparing normalised samples against
  the same normalised window — they are internally consistent and therefore say nothing about
  what the shader does. Measuring this properly means comparing rendered output against the
  source frame, which no current instrument does. It would be an ADR-sized change to D9.

  **Fixing this changes `t` for every pixel, so it invalidates the preset lightness envelopes and
  they must be re-derived in the same change.** `t = (lab.x − uRange.x) / span`, and the fix moves
  both `uRange.x` and `span` from the normalised window to the raw one — on §4.10's static clip
  that is a low edge 0.0143 lower and a span 0.428 → 0.405. So the envelopes must not be tuned
  before this lands and again after; they get one derivation, afterwards. D9 anchors envelope width so that `envelope width / window width` is 1, which
  is what passes per-pixel contrast through unchanged. The denominator today is the *normalised*
  window width, because that is what the shader divides by; fix the mismatch and the denominator
  becomes the *raw* width, `t` is computed differently, and the slope moves by the §4.8 ratio —
  0.889–0.991 on five fixtures, 0.663 on `curly-blonde`. The envelopes are set to **0.368**, the
  normalised mean, which is unit slope *today*; this fix moves the realised slope to **1.054**,
  mildly amplifying. There is no width correct in both states — they differ by the ratio — so the
  choice was to be correct in the state the presets are actually being judged in, and the
  re-derivation is owed when the fix lands. See D9, including the one reading (contrast preserved
  in normalised rather than frame space) under which 0.368 would need no re-check at all; that is
  the same decision as this one and should be settled with it. So this is not a free correctness fix:
  it lands on eight values that were approved by eye, and it needs a judgement round of its own
  budgeted alongside it. **The size of the gap is already measured (§4.8) so that this is a
  re-check rather than a rediscovery.** What is not measured is the consequence for rendered
  output, which is the ADR-sized part.


  **THE FIX: PLAN (2026-09-16).**

  **APPROVED (2026-09-16). DONE (2026-09-19): steps 1-5 complete, anchor 0.354. All eight presets
  judged by eye and accepted; the current ladder is ADR 0006, with its accepted exceptions. No open
  preset work. Preset values are frozen while UI design work runs, unless the reporter says
  otherwise.**

  **Decisions:** D9 unit slope is **frame space**. The anchor **0.349 raw is provisional**: re-read
  the number in step 3 from the smoothed raw span step 2 produces (reason below). Silver takes
  **option (b)** in step 4 (width 0.2086, highlight held at 0.74, floor 0.5314), followed by an
  eye check that is **pass/fail only**. **Decided (2026-09-17): silver's width follows the anchor**,
  width = 0.220 × (re-read anchor ÷ 0.368), highlight held at 0.74. 0.2086 is that formula at the
  provisional 0.349, not a fixed number. (b) stays valid only while the floor, 0.74 − width, is at
  or above 0.52, which is an anchor of at most 0.368; a re-read above that goes back for a decision.

  **Known gaps:** the "after fix" column below uses per-reading raw width as a stand-in for the
  smoothed raw span. `rendered.spec.ts` covers chestnut and jet only (greys and coloured input
  since 2026-09-17). The D12 skin-path check needs a face on the frozen frame, and since
  2026-09-17 it fails rather than passes when there is none.

  **What "slope about 1.00 in frame space today" rests on, per fixture.** The shader divides a
  raw pixel's offset by the *smoothed* normalised window, so today's frame-space slope is
  `envelope / (window high − window low)`. The spans below are from the full-suite run at
  de6fdc6: `window.spec.ts`, a chestnut session per fixture, means of the smoothed edges.

  | Fixture | smoothed span | 0.368 presets today | jet (0.253) | darkbrown (0.311) | silver (0.220) | 0.349 after fix (÷ raw width) |
  |---|---|---|---|---|---|---|
  | `thick-straight-dark` | 0.4010 | 0.918 | 0.630 | 0.774 | 0.549 | 0.946 |
  | `thin-receding-grey` | 0.2488 | 1.479 | 1.016 | 1.248 | 0.884 | 1.471 |
  | `dark-blonde` | 0.3649 | 1.008 | 0.693 | 0.851 | 0.603 | 0.961 |
  | `blonde` | 0.3943 | 0.933 | 0.641 | 0.787 | 0.558 | 1.020 |
  | `curly-blonde` | 0.5544 | 0.664 | 0.456 | 0.560 | 0.397 | 0.962 |
  | `long-brown` | 0.3492 | 1.054 | 0.724 | 0.889 | 0.630 | 1.034 |

  So "about 1.00" was a mean, and a generous one: **0.978** over the four sound fixtures
  (0.918–1.054), with grey at 1.48 and `curly-blonde` at 0.66. The last column uses the
  per-reading raw width as a stand-in for the smoothed raw span the fix will produce; its
  sound-four mean is 0.990.

  **Two things this changes about step 4.** First, the shader's denominator is the *smoothed*
  span, and that is not the per-reading width §4.8 averaged: 0.401 against 0.385 on
  `thick-straight-dark`. 0.349 is a per-reading raw mean. The anchor's *definition* is settled
  (frame space, raw); its *number* should be re-read in step 3 from the smoothed raw span that
  step 2 actually produces. Otherwise this is trap 5 again, the 0.350/0.368 mistake. Second,
  the fix moves `curly-blonde` the most, from 0.66 to about 0.96, because its normalised span is
  the inflated one. That is a visible contrast increase on that fixture, and a correct one.

  **Silver's 0.220 has no data behind it to re-derive from.** Both ends were set by eye.
  0.46–0.68 read as mousy brown against warm skin and was raised whole, by 0.06, to
  0.52–0.74; the width is what that shift left. Its exemption from the anchor is perceptual, not
  measured. In raw space nothing needs recomputing, because it is absolute output lightness judged
  on a head; what the fix changes is its frame slope, 0.549–0.630 on the sound fixtures today and
  0.597–0.652 after. Two options were put for step 4: (a) hold 0.52–0.74 and judge by eye;
  (b) scale the width by 0.349/0.368 to 0.2086 and hold the highlight, which puts the floor at
  0.531, keeps today's mean slope, and is allowed only because 0.531 is above the 0.52 bound.
  **Decided: (b)**, with the eye check pass/fail only. (a) had been recommended.

  **Step 1 result: the shader matches its specification on screen.**
  `tests/camera/rendered.spec.ts` (full suite only) paints 15 flat greys from 0 to 255 into the
  camera stream. It reads them back in mask view with `?overlay=off` as the shader's input, and
  in chestnut recolour with `?coverall=1` as its output, on a frozen frame, and compares the
  output with `rampSample` against the window the shader used.

  - **Within 1 sRGB code everywhere.** Three six-fixture runs, 270 patch comparisons: 267
    exact, 3 off by 1. Patches span t = −0.64 to +2.32, so both extensions are covered.
  - **The extension reaches the screen.** This was the open question from §8's "not
    distinguishable by eye" item. Below the window the output falls smoothly to black
    (13,2,0 at t = −0.25 on `dark-blonde`); above it, it desaturates to neutral (169,169,169 at
    t = +1.45).
  - **The capture stream delivers the painted greys exactly** (sd 0.0 on every patch), so the
    input side is not a source of error.
  - **It fails when it should.** With the extension replaced by a clamp, below-window patches
    miss by 4–37 codes and above-window ones by 14–159.
  - **Tolerance: 2 codes.** Calibrated from the spec's own first run (maximum 1 across 90
    patches), then confirmed by two more runs (maximum 1). The window-stability check bounds
    the change in the *expected output* between the window read before and after the
    screenshot, ≤ 0.5 codes. Measured: at most 0.052 codes.
  - **The 0.5-code drift limit was chosen, not calibrated.** It predates the measurement above. It
    is half an 8-bit step: window movement alone then cannot explain a whole-code disagreement.
    The sensitivity of the expected output to the window grows with |t|, so the brightest patches
    (t = 2.1 on `dark-blonde`) amplify a tiny move the most: the largest reading came from a
    window move of 0.0002 (low) and 0.0007 (high). Maximum drift per fixture, codes:

    | Fixture | not frozen on a face (66) | on a face, first helper (36) | intermediate (12) | final helper (36) |
    |---|---|---|---|---|
    | `thick-straight-dark` | 0.050 | 0.015 | 0.023 | 0.041 |
    | `thin-receding-grey` | 0.016 | 0.011 | 0.001 | 0.078 |
    | `dark-blonde` | **0.418** | **0.153** | 0.004 | **0.136** |
    | `blonde` | 0.099 | 0.021 | **0.218** | 0.081 |
    | `curly-blonde` | 0.048 | 0.011 | 0.003 | 0.024 |
    | `long-brown` | 0.026 | 0.053 | 0.031 | 0.052 |

    Not frozen on a face: median 0.003, p95 0.059, max 0.418. On a face, all 84: median 0.007,
    p95 0.080, max 0.218. The rendered spec freezes on a face since 2026-09-17, so every run
    measures the same kind of frame; that did not remove the tail. **Proposed, not applied: keep
    0.5 as a calibrated value.** It is 2.3x the largest face-frozen reading and above all 150,
    and still half an 8-bit step. The largest mismatch in every face-frozen run was 1 code, so the
    2-code tolerance keeps its margin.
  - **Scope.** One preset (chestnut), neutral inputs only, and 8-bit screenshots. A chroma bug
    that only shows on coloured input would not be caught.
  - **Widened before step 2 (2026-09-17): jet, and coloured input.** The strip is now two
    half-height rows over the same frame area: the 15 greys, and 15 coloured patches
    (primaries, secondaries, dark primaries, hair and skin tones). Each preset gets its own
    window reads. On all six fixtures the largest disagreement was **1 code**, on both presets and
    both rows, and the coloured patches arrived exactly as painted (sd 0.0). Under `coverall` the
    output depends on the input only through OKLab L, so the coloured row checks the lightness
    maths off the neutral axis; it cannot see a chroma path, because there is none from input to
    output. With the extension replaced by a clamp it still fails on all six: chestnut misses by
    37–159 codes on greys and 37–156 on colours, jet by 17–98 and 17–90.
  - **`?coverall=1` is dev-server only.** It is parsed behind `import.meta.env.DEV`, so a
    production build carries the constant `coverAll:!1` and nothing sets the uniform to 1.

  **Step 2 result (2026-09-18): the shader's window is the smoothed raw one.** `useMirror.ts`
  feeds `usableRange(rawWindow)` through the same `RANGE_SMOOTHING` into `uRange`, and
  `windowFit` measures raw samples against it. `recolour.frag` and `rampSample` are unchanged.
  `window offset` rows stay, now a diagnostic of D6's residual rather than of the render. No
  preset value moved, so the realised slope is `envelope / raw span`, about 5% above unit until
  step 4. `tests/measure.test.ts` pins the window fit: the same hair against the same raw window
  clamps identically whatever skin it is divided by (it failed on the old code, 0.009 against
  0.092 below the window).

  - **Rendered check, six fixtures: 6/6**, largest mismatch 1 code, chestnut and jet, greys and
    colours. **Window drift 0.000 codes on all 12 readings**, against a median of 0.007 and a
    maximum of 0.218 before. The raw window does not move on a frozen frame, because nothing in
    it depends on the skin reference or the landmarks; the old drift was skin-reference jitter
    reaching the render, the "new flicker source" row of the table below in reverse.
  - **Fast gate: 6/6, 79 passed, 5 skipped**, 9.9 min; fixed gate 30.2fps; relative ratios
    0.999-1.012.
  - **Identity check, six fixtures: 6/6**, face 48/48 on each. The clamp rows are now
    bit-identical from reading to reading on a frozen frame (differences ~1e-17, float
    rounding), because raw samples against a raw window depend on neither the skin reference
    nor the landmarks. The clamp limits proposed from the pre-step-2 noise (2.5e-3, 3.5e-3)
    were sized on jitter this step removed; the offset rows still carry D6 noise (toggle |d|
    5.1e-6 to 7.2e-5 here).
  - **Frozen-frame window widths moved as §4.8 predicts in direction, and not yet in size.**
    One frozen frame per fixture, so not the step 3 measurement: `curly-blonde` 0.638 -> 0.414
    (its inflated normalised width drops out), `thick-straight-dark` 0.428 -> 0.314,
    `thin-receding-grey` 0.262 -> 0.220, `long-brown` 0.475 -> 0.404, `dark-blonde` 0.346 ->
    0.368, `blonde` 0.356 -> 0.375. Before and after are different frames; step 3 re-reads the
    anchor from session distributions.

  **Step 3 result (2026-09-18): the anchor re-reads at 0.354.** Measurement only; nothing in
  `src/` changed and no preset moved.

  *How it was read, and exactly how far it is like-for-like with 0.368.* Same instrument
  (`window.spec.ts`), same flags (defaults, 3Hz colour), same sessions (chestnut, 14s, ~45
  readings per fixture), run serially as §4.8 was, twice, as §4.8 was. Same reduction: a session
  mean per fixture, then the plain mean over the same four sound fixtures (`thick-straight-dark`,
  `dark-blonde`, `blonde`, `long-brown`; grey excluded as sparse, `curly-blonde` as defective).
  **The quantity is deliberately not the same.** 0.368 is the mean of the *per-reading,
  normalised* p5-p95 width. The re-read is the mean of the *smoothed raw* span, `mean(window
  high) - mean(window low)` (the same reduction as the span table above), because since step 2
  that span is what the shader divides by. The same run reproduces both of 0.368's inputs as a
  control: per-reading raw width **0.3491** (§4.8: 0.349) and normalised **0.3716** (0.368), and
  the raw/normalised ratio per fixture within 0.001-0.02 of §4.8.

  | Fixture | smoothed raw span, runs 1 / 2 | per-reading raw width | realised slope at 0.368 today | at 0.354 |
  |---|---|---|---|---|
  | `thick-straight-dark` | 0.3458 / 0.3478 | 0.3520 | 1.061 | 1.021 |
  | `thin-receding-grey` | 0.2387 / 0.2396 | 0.2344 | 1.539 | 1.480 |
  | `dark-blonde` | 0.3659 / 0.3711 | 0.3625 | 0.999 | 0.961 |
  | `blonde` | 0.3597 / 0.3588 | 0.3456 | 1.024 | 0.985 |
  | `curly-blonde` | 0.3863 / 0.3857 | 0.3672 | 0.953 | 0.917 |
  | `long-brown` | 0.3416 / 0.3429 | 0.3363 | 1.075 | 1.034 |
  | **sound four** | **0.3533 / 0.3552, mean 0.3542** | 0.3491 | 1.039 | 0.999 |

  - **0.354, not 0.349.** The smoothed span runs above the per-reading width on `dark-blonde`,
    `blonde` and `long-brown` and below it on `thick-straight-dark`, so the provisional number was
    0.005 low: exactly the gap between a per-reading mean and the smoothed span that made it
    provisional. The realised slope today is **1.039** on the four, the "about 5% high" measured.
  - **Below 0.368, so silver's option (b) stands.** Width 0.220 x 0.354/0.368 = **0.2116**,
    floor 0.74 - 0.2116 = **0.5284**, above the 0.52 bound. Computed for step 4, not applied.
  - **`curly-blonde` after the space fix: the standing offset is gone and the intermittent
    clamping is not.** Its smoothed raw span (0.386) is now ordinary for the set, against 0.554
    normalised before. But `clamped low` is p50 0.013 / 0.049 against p95 0.417 / 0.481 (max
    0.503), and `clamped left` reaches 0.745 / 0.772 while `clamped right` stays at 0.12. Means
    0.106 / 0.157 against §4.6's 0.186, which is an older code state and not a controlled
    comparison. So the part of its clamp behaviour a space bug could explain was a standing
    offset, and what remains is episodic and one-sided: tracking, as ADR 0004 reads it. The §8
    candidate that ADR 0004 is narrower than it reads is **not supported**.
  - Not run in this step: the local clips. The rendered check was run after step 2's wait cuts
    (6/6, max 1 code, drift 0.000 on all 12 reads) and nothing it measures has changed since.

  **The D12 identity limits, re-measured in the parallel phase (2026-09-18).** `test:cam:noise`
  three-wide: the same 6 fixtures x 4 frozen frames x 4 cycles, 96 cycles, face in every sample,
  27.3 min. Unplanted toggle |d|:

  | | `windowOffsetLow` | `windowOffsetHigh` | `clampedSides` | `clampedRight` |
  |---|---|---|---|---|
  | parallel, median / p95 / max | 2.38e-5 / 7.75e-5 / **1.10e-4** | 3.94e-5 / 1.69e-4 / **2.20e-4** | max 5.6e-17 | max 1.4e-16 |
  | serial (before step 2), median / p95 / max | 1.17e-5 / 1.03e-4 / 1.66e-4 | 2.58e-5 / 2.60e-4 / 4.77e-4 | 1.15e-3 max | 1.76e-3 max |
  | the one full parallel-phase reading, `blonde` | 3.15e-4 | 6.27e-4 | | |

  - **Parallel is not simply noisier.** The median doubles and the maximum falls. And the one
    reading taken in the real parallel phase sits 2.9x above this run's maximum: three noise
    pages side by side are not the conditions of the phase, where the neighbours are
    `window`, `stability` and the rest. Trap 6 again, so this run cannot size the offset limits
    for that phase on its own.
  - **The current relative limit breaks in parallel:** 2 of 96 cycles (`thin-receding-grey`
    1.04x, `long-brown` 1.34x) against 0 of 96 serially. Roughly one six-fixture run in eight
    would flake.
  - **The clamp rows are bit-identical in either phase** (max 1.4e-16), so their limit is
    phase-independent and sits at the existing 1e-6 floor, 5.5e4x below the left/right swap
    (0.055).

  **Applied 2026-09-19** (decided by the reporter; the reasons are recorded under D12): clamp
  rows at the 1e-6 floor. For the offsets, recommended and taken: **moving
  `displayIdentity` to `@serial`** and applying the serial-sized limits (`windowOffsetLow`
  3.5e-4, `windowOffsetHigh` 1.0e-3, skip the first sample after each toggle): they come from a
  96-cycle distribution in the conditions they would run in, and keep the skin plant at 5.2x or
  more on every fixture. Cost: about +5 min on a full run. The alternative, staying parallel,
  needs limits over the full-phase reading (about 6.5e-4 / 1.3e-3), which is n = 1 and cuts the
  plant margin to 2.9x on `thin-receding-grey` and `dark-blonde`.

  **Step 4 result (2026-09-19): envelopes re-derived at anchor 0.354. Arithmetic only.** Every
  highlight, hue and chroma is unchanged; only floors, and the interior lightness stops that sit
  linearly between floor and highlight, moved.

  | Preset | approved 2026-09-16: floor–high (width) | step 4: floor (width) | floor moved | what sets the width |
  |---|---|---|---|---|
  | jet | 0.15727–0.41 (0.2527) | 0.15632 (0.2537) | −0.0010 | §4.9 display bound, `long-brown` binds |
  | darkbrown | 0.1795–0.49 (0.3105) | 0.17834 (0.3117) | −0.0012 | §4.9 display bound, `long-brown` binds |
  | chestnut | 0.202–0.57 (0.368) | 0.216 (0.354) | +0.014 | anchor |
  | auburn | 0.232–0.60 (0.368) | 0.246 (0.354) | +0.014 | anchor |
  | darkblonde | 0.342–0.71 (0.368) | 0.356 (0.354) | +0.014 | anchor |
  | platinum | 0.422–0.79 (0.368) | 0.436 (0.354) | +0.014 | anchor |
  | blonde | 0.492–0.86 (0.368) | 0.506 (0.354) | +0.014 | anchor |
  | silver | 0.52–0.74 (0.220) | 0.5284 (0.2116) | +0.0084 | 0.220 × 0.354/0.368, highlight held |

  - **The display bound's inputs moved to raw space**, from step 3's two `window.spec.ts` runs:
    mean dark-tail spread, the larger run's maximum per-reading p95 depth, and **depth divided
    by the smoothed raw span**. The span rather than the per-reading width, because it is what
    the shader divides a pixel's offset by and it is what the 0.354 anchor is. Per-reading raw
    width would put jet at 0.1576 and dark brown at 0.1799. Control: the same code on the old
    normalised inputs reproduces the approved 0.15727 / 0.1795 exactly. Exact bounds are
    0.15631104 and 0.17833327; the floors are rounded up at the fifth decimal so they clear them.
  - **`thin-receding-grey` still has to leave the depth term:** on raw inputs it demands a dark
    brown floor of 0.2181, above chestnut's new 0.216, which would still invert the ladder.
  - **Rendered separation, minimum over the ramp:** jet → darkbrown 11 codes (11 before);
    darkbrown → chestnut **13** (9 before, the tightest pair on the ladder until now); chestnut →
    auburn 13 (13).

  **Known unanchored debt: values no measurement sets, held because they were approved by eye.**
  Step 4 does not touch any of them. Listed so an approval is not read as a derivation:
  1. **Highlight chroma fall-off**, 0.54–0.69 of peak on the eight presets. The specular fall at
     the top is real; no measurement sizes it.
  2. **Base hue and interior hue stops, on every preset.** Only the 14° total travel is
     anchored (§5, D9 table); no measurement sets where a preset's hue starts (added
     2026-09-19, found while building the new dark blonde), and where the
     two middle stops sit along it is not.
  3. **Peak chroma on auburn, chestnut and jet** (0.085, 0.062, 0.018). Auburn has no fixture and
     sits under D9's 0.09 cap; no recorded measurement ties chestnut or jet to a shade.
  4. **The eight highlight levels, and dark brown's 0.49** (a spacing convention: the midpoint of
     jet's 0.41 and chestnut's 0.57). **Level cannot be anchored from these fixtures (§4.8):**
     within-shade raw p5 spans 0.211–0.398, wider than the gap between shades.

  **Step 5, eye check (2026-09-19): jet, darkbrown, chestnut, auburn, platinum, silver pass**,
  unchanged at the step 4 values. Darkblonde and blonde stay at their step 4 values after the
  ladder change below was reversed.

  **SUPERSEDED THE SAME DAY: the ladder change below was reversed and then TAKEN, as a decision on
  the eye judgement (ADR 0006, `docs/decisions/0006-blonde-ladder-chosen-by-eye-against-the-checks.md`).
  Current ladder: dark blonde 0.274–0.628 (candidate A), blonde 0.356–0.71 (the former dark
  blonde, unchanged), the 0.506 blonde removed.** Chosen by eye on the reporter's own head,
  against the measured checks. Consequences, stated in full in the ADR: blonde reads −5 codes on
  black and +8 on brown, so it does not lighten dark hair, and renders the `blonde` fixture 16
  codes darker; dark blonde A reads −28 on black and −11 on brown, so it darkens dark hair; the
  reporter's window (0.249) is lower than `long-brown`'s despite lighter hair, so these presets
  lift that hair 1.5–3x more than others (the ADR 0004 pattern, accepted knowingly); the
  window/lift investigation stays deferred and open. The failing test cells are accepted
  exceptions with their numbers; the 13/7 thresholds and the grouping did not move. The record
  of the reversal follows, kept because its reasons are the consequences above.

  **A ladder change was proposed and REVERSED the same day (2026-09-19).** The reporter judged
  blonde (0.506) too light in use, and the change removed it, relabelled dark blonde (0.356) as
  "Blonde" and built a new dark blonde below it (three level candidates, A 0.274 chosen). It
  was never committed. **The ladder stands as step 4 left it: darkblonde 0.356, blonde 0.506.**
  Reasons, as recorded by the reporter:
  - **The 0.356 preset is a dark blonde, not a blonde.** Under the re-scoped lightening test
    below it fails to lighten black hair (−5 codes on `thick-straight-dark`) or brown (+8 on
    `long-brown`), against the 13 codes that read as different.
  - **The "too light" judgement came from one head's window, and applying it to the ladder is the
    ADR 0004 pattern.** It was made on the reporter's own window (low edge 0.249), which sits
    below `long-brown`'s (0.316) although the reporter's hair is lighter. Presets lift that hair
    1.5–3x more than they lift others. That is lighting and camera, not pigment: a correction from
    one head, applied beyond the variation it came from.

  **Do not restore the September dark blonde (floor 0.342, width 0.368).** 0.368 is the
  normalised-space anchor from before step 2. The space bug itself is fixed in the shader and
  cannot come back through a preset value, but the shader now divides by the raw window, so a
  0.368 envelope renders about 4% over unit slope (1.039 on the sound four). Any new level takes
  the 0.354 width.

  **OPEN, no fix proposed: lift depends on the window, so the same preset reads much brighter on
  some heads than others.** The ramp maps each head's own p5–p95 onto the preset's envelope, so a
  head whose window sits low (dim light, a darker camera) is lifted further by the same preset.
  Measured: blonde 0.506 lifts the reporter's static clip by 0.195–0.267 and `thick-straight-dark`
  by 0.134–0.144. Level cannot be anchored across heads (§4.8), which is why this is not simply a
  calibration.

  **The blonde test, re-scoped (2026-09-19; `tests/ramp.test.ts`, "the lightening promise, by
  recorded shade").** It replaced one strand check of blonde against a stale window
  (`thick-straight-dark` 0.38–0.52, pre-step-2 normalised) with a 0.1 lift carried over. Neither
  loosened nor rewritten to fit a value:
  - **Grouped by recorded shade** (`fixtures.md`), never by measured window, because measured
    level mixes lighting with pigment. Dark hair: black, brown (`thick-straight-dark`,
    `long-brown`). Light hair: the blonde family (`dark-blonde`, `blonde`, `curly-blonde`).
    Excluded: `thin-receding-grey` (unpigmented, off the ladder, sparse window, as for the width
    anchor) and the local clips (not in the standing six).
  - **Thresholds are the reporter's recorded judgements (§4.9): 13 codes read as different, 7
    read alike. Caveat: both came from two presets compared side by side, not from a preset's
    output against its input.** Applying them here is an assumption.
  - Measured on the lightness axis, 8-bit codes of a neutral grey at that L, for every strand
    from the darkest (deepest per-reading p95 below the window) to the window top. Windows are
    the raw smoothed ones from step 3.
  - **Check 1:** presets on the blonde rung or lighter (blonde, platinum) lift every dark-hair
    strand by at least 13 codes. The promise is the blonde one, so dark blonde's reading is
    reported, not asserted. (First written as "0.356 is a dark blonde"; under ADR 0006 the 0.356
    preset is the blonde, is asserted, and fails as an accepted exception.)
  - **Check 2:** a preset at or above a light subject's rung renders no strand more than 7 codes
    darker.
  - **Shown to fail:** with blonde set back to 0.356, check 1 read −5 and check 2 read 16.

  Readings today, codes (weakest strand / strongest), per window. Asserted cells in bold:

  | Preset | `thick-straight-dark` | `long-brown` | `dark-blonde` | `blonde` | `curly-blonde` |
  |---|---|---|---|---|---|
  | jet | −90 / −47 | −71 / −18 | −48 / −6 | −102 / −44 | −57 / −8 |
  | darkbrown | −68 / −44 | −50 / −18 | −26 / −4 | −80 / −43 | −36 / −6 |
  | chestnut | −45 / −37 | −27 / −17 | −3 / +2 | −58 / −40 | −13 / −1 |
  | auburn | −36 / −30 | −18 / −14 | +6 / +9 | −49 / −35 | −4 / +6 |
  | darkblonde | −5 / −2 (not asserted) | +8 / +16 (not asserted) | **+34 / +40** | −16 / −10 | +29 / +33 |
  | blonde | **+36 / +45** | **+45 / +63** | **+73 / +87** | **+28 / +32** | **+70 / +77** |
  | platinum | **+16 / +23** | **+27 / +41** | **+54 / +65** | **+9 / +10** | **+51 / +56** |
  | silver | +7 / +47 | +25 / +66 | +48 / +86 | −6 / +45 | +39 / +84 |

  **Since ADR 0006** the darkblonde and blonde rows read: dark blonde A −28 / −11 on black and
  brown (not asserted), at least +14 on `dark-blonde` (asserted, passes); blonde (0.356) **−5 on
  black, +8 on brown, 16 codes darker on `blonde`: accepted exceptions**, and +34 / +29 on
  `dark-blonde` / `curly-blonde` (pass). The rows above are the step 4 ladder.

  darkblonde is asserted only on `dark-blonde`: a dark blonde sits below a blonde subject's
  rung, so check 2 does not apply to it on `blonde` or `curly-blonde`. Presets below dark blonde carry no promise in either
  check, and silver is off the pigment ladder.

  **Strand lift on the six, measured (2026-09-19), the evidence for the reversal.** In this
  table and the list under it, "new blonde" is the 0.356 preset, which stays darkblonde.
  `rampSample` over each fixture's raw
  smoothed window from the step 3 runs, extensions included. The darkest strand sits at the
  deepest per-reading p95 below the window (the display bound's statistic); the brightest at
  the largest per-reading mean depth above it (a weaker statistic, labelled as such). Lift is
  output L minus input L; negative means the strand renders darker than it went in.

  | Fixture (window) | new blonde 0.356: darkest / t=0 / t=1 / brightest | lift ≥ 0.1 | platinum 0.436 darkest / brightest | removed blonde 0.506 darkest / brightest |
  |---|---|---|---|---|
  | `thick-straight-dark` (0.371–0.718) | −0.016 / −0.016 / −0.008 / −0.006 | never | +0.064 / +0.074 | +0.134 / +0.144 |
  | `thin-receding-grey` (0.418–0.658) | **−0.139** / −0.062 / +0.052 / +0.077 | never | −0.059 / +0.157 (0.1 from t=0.72) | +0.011 / +0.227 (0.1 from t=0.11) |
  | `dark-blonde` (0.211–0.580) | +0.147 / +0.145 / +0.130 / +0.126 | everywhere | +0.227 / +0.206 | +0.297 / +0.276 |
  | `blonde` (0.400–0.759) | −0.043 / −0.044 / −0.049 / −0.051 | never | +0.037 / +0.029 | +0.107 / +0.099 |
  | `curly-blonde` (0.227–0.613) | +0.135 / +0.129 / +0.097 / +0.090 | up to t=0.91 | +0.215 / +0.170 | +0.285 / +0.240 |
  | `long-brown` (0.316–0.659) | +0.035 / +0.040 / +0.052 / +0.055 | never | +0.115 / +0.135 | +0.185 / +0.205 |

  - **On the black-haired fixture the new blonde does not lighten at all**: every strand
    renders 0.006–0.016 darker. The removed blonde lifted every strand by 0.13–0.14.
  - **The floor needed so no strand renders darker, all three presets being 0.354 wide (so it is
    one number for any of them): 0.495, bound by `thin-receding-grey`'s deepest tail** (t = −0.67).
    Without grey, excluded from the width anchor as sparse, **0.407, bound by the `blonde`
    fixture's brightest strands**; for the darkest strands alone 0.399; inside the window only
    0.405. Reported, not applied.
  - **On the reporter's own hair** (`test:cam:local`, recolour-view sessions, 91 and 89
    readings; static window 0.249–0.654, motion 0.281–0.627), darkest → brightest strand:
    new blonde +0.117 → +0.045 static, +0.072 → +0.085 motion; platinum +0.197 → +0.125 /
    +0.152 → +0.165; **removed blonde +0.267 → +0.195 / +0.222 → +0.235**; dark blonde A
    +0.035 → −0.037 / −0.010 → +0.003. The removed blonde, judged too light on this hair, lifted
    it by 0.2–0.27. The new blonde lifts it 1.5–3x what it lifts `long-brown`, because this
    window sits 0.067 lower than `long-brown`'s although the recorded shades run the other way:
    lighting and camera, not pigment.
  - **Dark blonde A on the dark fixtures:** −0.098 → −0.088 on `thick-straight-dark`, −0.047 →
    −0.027 on `long-brown`. It renders both darker than they went in.
  - **What this cannot say:** level is not anchorable (§4.8). `thick-straight-dark` is backlit
    and measures lighter than `dark-blonde`, so "black hair" here is that clip's lighting as much
    as its pigment, and the reporter's "too light" was judged on their own hair, which none of
    these windows is.

  *No preset value is kept unless step 5 approves it.*

  **The defect in one line.** `recolour.frag` computes `t = (lab.x − uRange.x) / span` with `lab.x`
  raw off the frame and `uRange` the smoothed p5–p95 of the D6-**normalised** samples.

  **Does fixing it change `t`? Yes, in both position and scale, for every pixel.** Under D6's
  multiplicative model `norm ≈ k · raw`, so today `dt/draw = 1/normSpan` and after the fix
  `dt/draw = 1/rawSpan` — a scale change by the §4.8 ratio (0.889–0.991 on five fixtures, 0.663 on
  `curly-blonde`, 0.946 on the local static clip). The low edge also moves by the measured offset
  (0.0143 on the static clip), so every pixel's position shifts too. The envelopes therefore get
  re-derived once, after the fix, not before it.

  **Two ways to fix it. Recommend A.**

  | | A — raw window to the shader | B — normalise the pixel in the shader |
  |---|---|---|
  | Change | `uRange` comes from a smoothed `rawWindow` instead of the normalised one | per-pixel D6: divide LMS by a skin uniform before the cube root |
  | Shader | unchanged | new maths per pixel, a skin uniform uploaded per reading |
  | Resulting `t` | `(raw − rawLow) / rawSpan` | ≈ the same, to the extent D6 is a pure scale in L |
  | Exposure change | pixel and window move together — correct | window steady, pixel normalised — also correct |
  | Skin reference noise | cannot reach the render | modulates every pixel's `t` at the colour cadence — a new flicker source, and it is `curly-blonde`'s worst property |
  | `curly-blonde` | its raw width is normal (0.371), so its inflated normalised width drops out | inherits the inflation |

  B's only advantage is keeping the window illuminant-invariant, which buys nothing within a session.
  A is a CPU change behind an unchanged shader, which also means `rampSample` and `recolour.frag`
  stay in step without edits.

  **One decision needed before anything is built: which space does D9's "unit slope" mean?**
  `src/colour/ramp.ts` records it as open. Frame space (`Δout/Δraw = 1`) is what a viewer sees as
  strand contrast, and it is what the current picture already delivers on average: today's slope
  against the frame is `0.368 / normSpan ≈ 1.00`. Keeping that after the fix means the anchor moves
  to the raw mean, **0.349** (§4.8). Normalised space would keep 0.368 and make the picture 5.4% more
  contrasty than what was approved. **Recommend frame space** — it is the reading under which the
  approved picture is preserved.

  **Steps, each its own commit and its own stop:**

  1. **Build the instrument first, on the current code.** Rendered output against `rampSample`,
     using the D12 marker technique: a dev flag that forces the hair mask to 1 everywhere, plus
     known grey patches painted into the stream by the test, read back by screenshot and compared
     with `rampSample(target, L, uRange)` to within a few sRGB codes. This settles the two open
     questions that nothing currently can — does the shader match its specification, and does the
     extension reach the screen — and it is the before-picture for step 3. *Cost:* one boolean
     uniform in `classify.frag` behind `?maskall=1`, one spec, a few hours. Cheaper than a GPU
     readback of pass 3, which would need the recolour maths duplicated into a gather-style pass
     and would itself become a second copy to keep in step.
  2. **Fix: approach A.** Smooth `rawWindow` with the same `RANGE_SMOOTHING` and `usableRange`,
     feed it to `uRange`. Move `windowFit` to raw samples against the raw window, so the clamp and
     tail instruments finally describe what the shader does rather than an internally consistent
     normalised twin. `window offset` rows stay, relabelled as a diagnostic of D6's residual rather
     than of the render. **No preset value changes in this step**, so the realised slope rises to
     ~1.054 until step 4.
  3. **Measure, and stop.** The step-1 instrument again; the six fixtures and both local clips for
     clamp low/high, side split, tail depth, and window-width distributions. Specifically check
     `curly-blonde`'s clamp tracking, which §8 flags as possibly part space bug rather than
     instability.
  4. **Re-derive the envelopes, and stop.** Anchor 0.368 → 0.349 on the five presets that sit at it
     (chestnut, auburn, darkblonde, platinum, blonde); jet and darkbrown re-run through the §4.9 display bound with depth in
     *raw* window widths; silver takes option (b), 0.220 × (anchor ÷ 0.368) holding the 0.74
     highlight. The anchor
     number is the one re-read in step 3, not a fixed 0.349. Widen downward, hold highlights, as
     before. Report every floor against the values approved on 2026-09-16.
  5. **Judge by eye.** The only step that can close this. Silver is pass/fail only.

  **What this does not touch:** window tracking (parked), the extension bound (dropped), and D6
  itself.


- **Wobble (D5) is measured but not gated.** As implemented it conflates boundary instability
  with the subject genuinely moving, and on the current fixtures the head moves: 2,000–2,600px
  against the ~480px §4 records for a near-static subject. A threshold on that number would be
  gating on how much the person in the clip moved, not on mask quality. Separating the two
  needs either a static-subject fixture or normalising against landmark motion. Until then
  `tests/camera/mirror.spec.ts` asserts only that it is finite and non-negative.

- **Coverage (D2) is gated broadly**, at 0.02–6× face area. That range catches a broken
  denominator or a wrongly-scaled numerator, which is what it is for. It is not a claim about
  how much hair anyone has, and tightening it needs fixtures with known ground truth.

- **Five failure modes have no fixture** and are therefore untested: coily/afro-textured hair,
  bald, dark hair on a dark background, fast movement, and a static subject. The first blocks
  the coily question below; the last blocks the wobble gate above. Full detail in
  `tests/fixtures/camera/fixtures.md` and the `camera-testing` skill — do not describe any of
  these as tested.

- **Coily hair result is n=1** (§4). Widen before claiming anything general. Nothing in the
  current fixture set moves it; `curly-blonde` is not a substitute.

- **Six measurement traps are now documented**, all of which produced numbers that were wrong
  rather than merely noisy, and the first two of which have been hit twice each: warmup inside
  the measured window, averaging two quantities over different denominators, a rolling window
  shorter than the thing being measured, a swept variable the code under test silently overrode
  (section 4.7), an estimate standing in for a measurement, and a benchmark run under different
  conditions from the thing it was predicting. Check all six when adding any new timing.
  Indexed in `docs/PROGRESS.md`, written up in full in the `camera-testing` skill.

- **What would make D7 reconsiderable.** D7 now claims nothing (ADR 0005), and the blocker is
  not the threshold — it is that the error rate for unpigmented hair is *unmeasured at n=1*.
  Reopening it needs, in order:

  1. **Three or four more grey-haired and white-haired subjects.** One is what we have, and one
     sample gives no variance. Same fixture gap as `bald`; see
     `tests/fixtures/camera/fixtures.md`.
  2. **A between-subject variance estimate, labelled as such.** Session-*averaged* chroma and L
     per subject, then the spread across subjects. The §4.4 distributions are within-session
     noise and answer a different question; presenting them as if they answered this one is how
     ADR 0002 came to look validated.
  3. **Discriminability computed on that spread.** Current within-session `d′` between grey and
     the nearest pigmented subject is 0.88 — ~67% best single-reading accuracy. The
     between-subject figure is the one that decides whether any threshold generalises, and if it
     is not large, D7 stays closed permanently. That is an acceptable outcome, not a failure.

  Do not reopen this on a threshold that separates the current six. Two versions of D7 have now
  done exactly that and both were wrong about a group not in the set.

- **The camera ceiling was measured: 1920x1080 @ 30fps, and the default now asks for it.**
  Section 4.7 has the cost table. What remains open is that section 4's numbers were all taken
  at 640x480 and the fixtures still are, so **section 4 no longer describes what the app
  negotiates on real hardware.** Closing that needs a fixture set shot at 1080p, which is a
  large amount of footage of real people for a benefit that is currently unquantified.

- **The canvas backing store is sized from the video, not from how big it is drawn.**
  `canvas.width = video.videoWidth`, and CSS then stretches the canvas to fit its box, so the
  display upscale is a ratio between two numbers that have nothing to do with each other.
  Measured at 640x480: a 958 CSS px wide canvas from a 640 px backing store, 1.50x at DPR 1 and
  2.25-3.0x at the DPR 1.5-2 of a typical laptop.

  Raising the default to 1080p (section 4.7) changed the arithmetic and not the principle. The
  upscale is now usually below 1 on a laptop-sized viewport, which is why the result reads as
  sharp, but it is still uncontrolled: a large display, a maximised window, or a camera that
  negotiates below 1080p all put it back above 1 without anything reporting that it happened.

  The fix is to size the backing store to the displayed size times `devicePixelRatio` rather
  than to the video, and to sample the video into it. That decouples what the segmenter is fed
  from what the viewer sees, which are two different requirements that currently share one
  number. Not started.

- **The ramp extension is not distinguishable by eye, which is the predicted result and also
  not a confirmation.** Judged on a real head after the D9 extension landed: no visible
  difference. Predicted restored lightness sd at the dark end of the darkest fixtures is
  0.003-0.008 (section 4.6), so invisible is exactly what the measurement said to expect, and
  the bright end where the effect is 10x larger is harder to isolate by eye against ordinary
  specular variation.

  **The honest position is that looking cannot separate "working as designed, subtle" from "not
  reaching the shader at all."** `tests/ramp.test.ts` asserts `rampSample`, which is the written
  TypeScript specification, not `recolour.frag`, which is the code that runs. The two are kept in
  step by hand. A CPU/shader divergence of exactly this kind is already recorded in the item
  below, so a second one is not far-fetched.

  What would settle it is comparing rendered output against the source frame for the same
  pixels. **Settled by §8 step 1 (2026-09-16):** `rendered.spec.ts` shows the extension on
  screen, matching `rampSample` within 1 sRGB code on both sides of the window. So the
  extension is working as designed and is subtle, not missing from the shader.

- **Is one stale-face cause behind the face-area hold, the colour instability and the D9
  window tracking?** `curly-blonde` is worst on all three: 46–55% face detection (§4.3), the
  worst normalised lightness sd (0.0401 → 0.0984, §4.5), and a clamped-left fraction with a
  coefficient of variation above 1 (0.300 ± 0.323, §4.6). There is a plausible chain: the face
  is lost → the 2s hold keeps a stale oval → the skin gather reads a region that is no longer
  the face → the D6 reference moves → normalised hair lightness moves → the p5–p95 window moves
  → the clamp fraction swings. That would make three separately-mitigated symptoms one cause,
  which is worth knowing before any of them is papered over individually.

  **`long-brown` contradicts it, which is why this is an investigation and not a conclusion.**
  It has the second-worst face detection (58–71%) and the *best* clamp figures in the set
  (0.062 low, 0.093 left). If stale geometry drove window tracking, it should be second worst.
  Either the chain is wrong, or something about `curly-blonde` — texture, or hair crossing the
  face — matters more than the detection rate.

  **What measuring it would take:**

  1. Log a per-reading flag for whether the face was live or held, which `faceMap` already
     carries into the sample set. Nothing new is needed to capture it.
  2. Split every distribution in §4.6 by that flag. If the chain holds, clamp variance under
     held geometry should be far higher than under live geometry, *within* a fixture — which
     controls for everything that differs between subjects.
  3. Re-run with `?facehold=0`. The hold is what makes stale geometry possible; without it a
     lost face means no reading at all. Fewer readings, but they should be tighter.
  4. Check `long-brown` specifically under (2). If its held-geometry readings are also tight,
     the hold is not the mechanism and the cause is something about hair crossing the face.

  **A fifth instrument, with the contradiction intact.** The §4.8 window edge offsets put
  `curly-blonde` worst again at 21.5% of window width, against 0.5–14.8% elsewhere — a fourth
  quantity on which it is the outlier. But `long-brown` reads **2.6%**, among the lowest in the
  set, despite having the second-worst face detection rate at 58–71%. That is evidence *against*
  face rate driving the chain, and it is the same contradiction this item already records for the
  clamp figures rather than a new one. Split the edge offsets by the live/held flag in step (2)
  alongside everything else; it costs nothing extra and it is a cleaner signal than the clamp
  fractions, being a standing quantity rather than a lagged one. **Not resolved here.**

  Cost is a boolean through the existing distribution plumbing plus two fixture runs. Do this
  before building anything that mitigates window tracking, colour drift, or face-area dropout
  separately — mitigating a shared cause three times is how it stays invisible.

- **D6's residual is correlated with skin tone.** The ratio cancels the illuminant exactly,
  but re-imposing a canonical skin leaves `subject skin / canonical skin` in the result —
  small in chroma, larger in L. Every fixture in the set would need to span skin tone to
  measure how large, and none of them was shot for that. Until then the reported lightness
  is relative to the subject's own skin and must not be presented as absolute.

- **The landmarker finds a face on only 46–55% of calls on `curly-blonde` and 58–71% on
  `long-brown`** (§4.3). Investigated: it is the model rather than our cadence or confidence
  settings, and the cadence fix that would recover ~10 points costs a re-detection storm.
  Mitigated by holding the last face for 2s. **This is a product problem, not a test problem**
  — long hair is a first-class case and D2 coverage and D10 gating both depend on face area.
  The candidate fix is to take the denominator from the segmenter's face-skin class instead,
  which has no tracking to lose.

  **What measuring that would take**, so it is a task rather than an idea:

  1. Reduce class 3 to a pixel count on the GPU. `MaskStats` already does exactly this for
     class 1 — it takes a target class, so this is a second instance, not new machinery.
  2. Log face-skin area beside landmark polygon area on all six fixtures, at the colour
     cadence. The question is whether they track each other, not whether they are equal:
     class 3 covers a different region from the oval, so a constant ratio is a pass and a
     drifting one is a fail.
  3. Check the ratio holds across camera distance, since that is what D2 exists to cancel.
     `thick-straight-dark` varies distance within the clip.
  4. Check behaviour where the landmarker fails. Class 3 should still be reported on
     `curly-blonde` and `long-brown` at the moments the polygon is missing — if it fails in
     the same places, it is not an independent signal and the idea is dead.
  5. Watch for the confound: hair across the face reduces visible face-skin as well as
     defeating the landmarker, so class 3 area may shrink at exactly those moments. That
     shrink is real occlusion rather than a detection failure, which makes it a *better*
     denominator, but only if it is smooth. Measure the variance, not just the mean.

  Cost is one extra reduction at the colour cadence, so roughly the 0.03ms the gather costs.
  If the ratio is stable, D2 and D10 lose their dependence on the landmarker entirely and
  the 2s hold can go.
