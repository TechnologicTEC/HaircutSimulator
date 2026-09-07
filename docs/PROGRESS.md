# Progress

Entry point for a reviewer, and the handoff into a new conversation. Current as of
commit `82885f6`.

Read this first, then `CLAUDE.md` for the rules, then `docs/SPEC.md` for the measured
findings and the D1–D11 decisions they support. `docs/decisions/` holds one ADR per
significant call, including the rejected approaches — those are load-bearing and are not
dead weight.

**The one-line state:** Mirror mode works end to end at the camera frame rate. Studio mode
does not exist yet. Everything in this project is decided by measurement, and the measurement
being wrong has been the most expensive failure mode by a wide margin — hence the traps
section below.

---

## What works

**Mirror mode, live, entirely on-device.** Camera → MediaPipe segmentation → WebGL2 shader
pipeline → recoloured canvas, at 30fps (the camera's ceiling) on a 33.3ms budget.

| Piece | State | Key numbers |
|---|---|---|
| Mask pipeline | Done | 30.34ms → 1.86ms per iteration after moving per-pixel work to shaders (D1) |
| Mask stays on the GPU | Done | The readback it replaced was 25.66ms of a 30.34ms frame (ADR 0001) |
| Feathering | Done | Mandatory, not optional — raw mask edge softness measures 0.0% (D3) |
| Face landmarks | Done | 10Hz, 8.93ms per call; per-frame was measured and rejected (§4.3) |
| Colour measurement | Done | Skin-relative in LMS before the cube root (D6), adaptive sampling (D8) |
| Recolour | Done | Multi-tone ramp, chroma from the target, ramp extended past the window (D9) |
| Colour picker | Done | Opens unselected. No suggestion, no ordering, no verdict (D7, ADR 0005) |
| Camera resolution | Done | 1920×1080; inference does not scale with it, +1.6ms for 6.75× the pixels |
| Studio mode | **Not started** | `src/studio/` and `server/` are empty |

**Test suites.**

- `npm test` — 45 unit tests, ~2s. Colour maths, ramp construction, mask handling, fps meter.
- `npm run test:cam:fast` — the gate. 6 fixtures, assertions only, ~8min, 67 passed / 5 skipped.
- `npm run test:cam` — full run, ~27min. Also regenerates the SPEC §4 diagnostic tables.

The fixture videos are real people and are gitignored. `tests/fixtures/camera/fixtures.md` is
the written record that makes the set reproducible without the footage.

**The frame-rate gate is relative, per fixture.** It measures mask view → recolour → mask view
in one page and asserts the ratio ≥ 0.90, so mask size and suite position both cancel. It
replaced a flat `fps ≥ 24` that could not tell a regression from where in the suite a fixture
ran — unmodified `HEAD` failed that twice in one session while the same assertion run alone
passed 24/24.

---

## What is open

Ordered roughly by how much it blocks.

**Awaiting a decision (blocks the next commit).**

- **Preset lightness envelopes are too light and too narrow.** Measured: every preset spans
  0.18–0.26 of lightness where real hair spans ~0.35. The proposal is to widen downward,
  holding highlights and dropping lowlights. Open question is whether to change the two
  presets originally flagged (`blonde`, `darkblonde`) or all eight.
- **`darkbrown` reads as `jet`.** Not started. The width decision above changes how to approach
  it, since both are among the narrowest presets.

**Known gaps, not blocking.**

- **Studio mode is unbuilt.** It is the half of the product that handles shorter cuts, which
  Mirror structurally cannot: covering hair is cheap, deleting it is not. See the `gpu-budget`
  and `privacy-boundary` skills before starting — visitors have 2–5 minutes of daily GPU quota,
  and Studio is the only place a frame legitimately leaves the device.
- **Five failure modes have no fixture**: coily/afro hair, bald, dark hair on a dark background,
  fast movement, and a static subject. Do not describe any of these as tested. The coily result
  in §4 is n=1.
- **Wobble (D5) is measured but not gated.** It currently conflates boundary instability with
  the subject moving, and a threshold would gate on how much the person in the clip moved.
  Blocked on a static-subject fixture.
- **D7 is closed, not merely deferred.** Reopening needs several more grey- and white-haired
  subjects plus a between-subject variance estimate — not a threshold that happens to separate
  the current six. Two versions of D7 did exactly that and each was wrong about a group not in
  the set. The ordered requirements are in SPEC §8.
- **The recolour shader compares a raw pixel lightness against a D6-normalised window.** Those
  are different spaces. Predicted consequence is the window sitting off the pixels, and the
  measured clamp is indeed consistently heavier at the low end. Not yet investigated; it would
  be an ADR-sized change to D9.
- **Possibly one stale-face cause behind three symptoms** — the face-area hold, colour
  instability, and D9 window tracking. `curly-blonde` is worst on all three. SPEC §8 has the
  four-step plan.
- **The camera suite's shared-page optimisation** was scoped and deferred: worth ~3.7min with
  real state-leak risk across accumulating distributions, a persisted target, and the smoothed
  window.

---

## What is next

1. **Decide the preset width question** above, then apply it. Nothing else in the colour work
   moves until this does.
2. **Separate `darkbrown` from `jet`.**
3. **Judge the recent changes by eye** on a real head — the 1080p default and the ramp
   extension. Flat patches on the upper crown are the thing to look for; that is where the
   measured tail depth is.
4. **Start Studio**, once Mirror's colour work settles.

---

## The six measurement traps

Every one of these produced a confident, plausible, wrong number that was reported before it
was caught. Several were made twice. Full write-ups with the numbers are in the
`camera-testing` skill; this is the index.

**1. Warmup inside the measured window.** A model's first inference costs ~1.9s against a
steady-state ~1ms. Reported as 19.02ms; warming the models first moved it to 0.97ms — a 20×
error. Caught only because a phase table's residual went arithmetically negative. Keep a
residual in any breakdown.

**2. Averaging two quantities over different denominators.** `landmarks` was averaged over
invocations while `iteration` was averaged over frames, at 10Hz against 30fps, and the two were
being subtracted. Record a zero on frames where the work did not run, and publish per-invocation
cost separately.

**3. A rolling window shorter than the thing being measured.** Face-detection rate used a
120-sample window holding half a clip, so it reported which part of the clip the window happened
to sit in — 0.36 and 0.72 on consecutive identical runs. **When you find this, re-check every
number the same instrument produced**: the colour fixture table had the same defect and a whole
ADR had been written to explain the gap it created.

**4. The variable did not vary, because the code under test overrode it.** A resolution sweep
across three fixtures returned a flat table. It was flat because the app asks for
`width: { ideal: 640 }` and Chrome honours that by scaling a 1080p source *down* — three
identical runs with three different filenames. Record the *achieved* value of the independent
variable in every row and check it varied before reading the dependent one.

**5. An estimate stood in for a measurement.** Four separate plans rested on estimates that
measurement then moved, including "16–20 min is pipeline startup" which measured 6.3 of 26.6
minutes. An estimate is for deciding *what to measure*. It is never the input to what gets
built.

**6. The benchmark did not run under the conditions of the thing it predicts.** A shader change
was A/B'd with a fresh browser per measurement, read 30fps on both versions, and was reported as
free. The gate that was failing measures the ninth test in one browser, where the GPU has
downclocked and inference has stepped from ~12ms to ~25ms — at full clock a small cost is
invisible, at 25ms of a 33.3ms budget it decides the assertion. **The tell: the control run —
the actual failing thing, on unmodified `HEAD`, under the same conditions — was available the
whole time and would have settled it first.** Reach for the control before building a benchmark;
a purpose-built benchmark encodes your hypothesis about the mechanism, and the control does not.

### Two environment effects that look exactly like regressions

Not traps in the same sense, but they cost hours here and they will recur on this machine.

- **The GPU downclocks over a long run.** `gpuInference` steps from ~12ms to ~25ms after a few
  page loads and stays there. Frame rate holds at 30 until the budget is tight, so the failures
  cluster in the back half of a run and never reproduce in isolation.
- **A GPU-bound screensaver starts *because* an unattended suite run looks idle.** Measured at
  9.8% GPU 3D plus 8.3% video processing, 22.1% total against 1.3% clean. Stop the running
  process first, *then* set the display-awake flag — that flag prevents a screensaver starting
  and does nothing to one already running, and getting the order wrong made a shader change look
  responsible for five failures.

---

## Conventions that are easy to violate by accident

The full set is in `CLAUDE.md` and the four skills. The ones most often broken in practice:

- **Never edit source while a suite run is in flight.** Vite hot-reloads into whichever fixture
  is executing, and the pass count then means two things. This was violated three times in one
  session *after* being written down.
- **Anything smoothed, lagged or accumulated gets measured as a distribution, never a point
  estimate.** Three wrong conclusions have come from single readings that happened to sit near
  the end of their range.
- **A tolerance goes against the sd of the statistic, not of its inputs — and the fix is never
  to widen the bound.** Reduce the noise instead; averaging n readings cuts its sd by `√n`.
- **Colour arithmetic in OKLab, never sRGB.** The D6 division is the exception that proves it:
  it happens in LMS *before* the cube root, because doing it in OKLab leaves a `k^⅓` term and
  the measurement stays contaminated by the room.
- **No frame from Mirror mode leaves the device, ever.** See the `privacy-boundary` skill.
