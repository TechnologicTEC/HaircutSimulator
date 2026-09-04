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
- Current hair colour detection with a correctable suggestion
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

**D6 — Hair colour is measured relative to skin sampled from the same frame.**
Face-skin is class 3 from the same model, free. Skin chromaticity is constrained across all
human skin tones, making it a usable illuminant reference. A ratio against skin cancels any
shared multiplicative factor — illuminant, exposure, white balance — so it is correct
regardless of which of those is the actual cause.

**D7 — Neutrality is detected and reported explicitly.**
After normalisation, chroma below threshold reports "grey / white / unpigmented". Emitting
`#553f33` for grey hair is a confident wrong answer, not a near miss.

**D8 — Sampling density scales inversely with coverage.**
74 samples for a k=4 fit is too thin to trust.

**D9 — Recolour sets chroma from the target, scaled by per-pixel lightness. It does not
rotate existing chroma.**
Rotating a near-zero chroma vector leaves it near zero, which is why the hue slider did
nothing on both grey and dark hair — the two ends of the range this feature most needs.

**D10 — Sparse masks route to Studio mode.**
When face-normalised coverage falls below the gate, Mirror does not degrade silently into a
flickering mess. It says the hair is too fine for a live preview and hands off to Studio,
which has no stability requirement.

**D11 — The colour suggestion is always correctable, never a silent default.**
Given the measurement error demonstrated above, presenting detection as confident would be
a bad call.

---

## 6. Stack

| Layer | Choice | Why |
|---|---|---|
| Frontend | TypeScript + Vite + React | React for the UI shell only |
| Vision | MediaPipe Tasks Vision (Apache-2.0) | In-browser, free, unlimited, no server |
| Pixel pipeline | Raw WebGL2 fragment shaders | D1. Not three.js — this is 2D compositing in v1 |
| Frontend host | Cloudflare Pages or GitHub Pages | Static, free, HTTPS (required for `getUserMedia`) |
| Studio backend | Hugging Face Space, ZeroGPU | Only free source of real GPU; quota bills the *visitor* |
| Model | Diffusion hair transfer (Stable-Hair class) | Confirmed viable in Spike 1 |

ZeroGPU quota, current as of writing: unauthenticated visitors 2 min/day, free accounts
5 min/day, PRO 40 min/day. Free personal accounts may host up to 2 ZeroGPU Spaces
(verified email, account older than 30 days). Spaces sleep after 48h idle on free CPU.

---

## 7. Scope

**v1** — Mirror mode with colour. Studio mode with preset cuts. Multi-angle capture.
Colour detection with correctable suggestion.

**v2** — Sliders (length, curl, thickness, mess, volume), implemented as prompt weights with
an explicit Apply, not live drag. 3D overlay styles for longer-than-current hair.

**Not doing** — Real-time generative restyle. 3D photogrammetric head reconstruction.
Both are documented in `docs/decisions/` with the reasoning, because the rejections are
part of what the project demonstrates.

---

## 8. Open

- Preset library scope. Blocks the `style-catalog` skill.
- Whether Studio consistency across three angles is acceptable, or needs seed/reference pinning.
- Privacy: Studio sends face images off-device. Consent flow and retention policy required
  before any public deployment. See the `privacy-boundary` skill.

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

- **Two measurement traps have now been hit twice each**, both producing numbers that were
  wrong rather than merely noisy: warmup inside the measured window, and averaging two
  quantities over different denominators. Check both when adding any new timing. Written up in
  the `camera-testing` skill.
