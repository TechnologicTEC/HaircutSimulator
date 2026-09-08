# Progress

Entry point for a reviewer, and the handoff into a new conversation. Updated in the same commit
as any task that changes what works, what is open, or what is next — so `git log -1 --
docs/PROGRESS.md` dates it, and a task whose commit did not touch this file has left it stale.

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
| Preset envelopes | **Awaiting eye** | Anchor 0.368; jet and darkbrown bounded below by 8-bit sRGB, six others as judged (D9, §4.9) |
| Colour picker | Done | Opens unselected. No suggestion, no ordering, no verdict (D7, ADR 0005) |
| Camera resolution | Done | 1920×1080; inference does not scale with it, +1.6ms for 6.75× the pixels |
| Studio mode | **Not started** | `src/studio/` and `server/` are empty |

**Judged by eye on a real head**, which is the only way most of this can be assessed: 1080p is
visibly sharper, the flat colour blocks are gone, and colours read well across the presets —
though that last was judged before the envelope widening and is pending a re-look. No
fixture test asserts sharpness and none can — the fixtures are 640×480 files and Chrome's fake
capture cannot exceed a file's own size.

**Test suites.**

- `npm test` — 48 unit tests, ~2s. Colour maths, ramp construction, mask handling, fps meter.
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

**Awaiting judgement by eye (blocks the next colour change).**

- **jet and darkbrown were re-derived against the display floor; the other six are exactly as
  you judged them.** Applied, tested, not yet seen on a head. jet 0.15727–0.41 (width 0.253),
  darkbrown 0.17950–0.49 (0.311). chestnut, auburn, darkblonde, platinum, blonde and silver are
  byte-identical to the approved round. Derivation in SPEC §4.9.

  **The bound was briefly applied ladder-wide and that was reverted.** One rule reading
  `min(anchor, high − floor(high))` is cleaner than a list of exemptions, but it moved chestnut,
  auburn and platinum — already judged and fine — to fix two that had been reported, and made
  `chestnut`/`auburn` worse than it had ever been. **ADR 0004's error in a new place: a
  correction applied beyond the variation it was derived from.** Preset values are the one part
  of this project that is not derivable, so a rule that overrides an approved eye judgement is
  out of scope rather than better.

  **What scoping costs, both recorded:** `thin-receding-grey` leaves the depth term, because
  including it demands a darkbrown floor above chestnut's approved 0.202 and inverts the ladder
  — forced, though it also stands on the same reasoning that excludes grey from the width anchor.
  And the tightest pair is now `darkbrown → chestnut` at rendered gap 9, where uniform
  application had put `chestnut → auburn` at 9 instead. Both arrangements have a gap-9 pair;
  this one keeps the approved values.

  **What to look at:**
  1. **jet and darkbrown on the shadowed side** — the reported fault. Rendered gap 7 → 11
     (7 read alike, 13 read as different).
  2. **`darkbrown → chestnut`**, the new tightest pair at 9.
  3. **jet and darkbrown are narrower than the anchor** — 0.253 and 0.311 against 0.368 — so
     there is less strand contrast on those two than on the rest of the ladder.

- **Hue and chroma were tried as the separator and measured negative.** Recorded so it is not
  proposed again: both `jet`/`darkbrown` and `chestnut`/`auburn` get exactly 5 rendered codes from
  chroma+hue, and what makes the working pair work is its ΔL. Holding lightness equal, that axis
  yields 5–8 codes at every lightness from 0.127 to 0.50. Pushing every anchored limit moved the
  gap by zero codes. SPEC §4.9.

- **Two symptoms reported after the ladder work have no mechanism in the diff, measured twice.**
  Recorded because a null result reported once tends to be re-asked.

  *The mask.* Re-run of `masktarget.spec.ts` against the pre-session commit and against HEAD,
  same fixture, same session block: `hairPixels` grand means 18749.5 (old) against 18748.9
  (new), on a within-phase sd of ~4150; `coverage` 0.98–1.03 against 0.93–1.02. The mask is
  unchanged. It is also unchangeable from here: `stats.measure` runs on `graph.featheredMask`,
  the output of render passes 1–2, while the recolour is pass 3 reading that same texture, so
  the preset is strictly downstream of what counts as hair.

  *The instrument cannot reach the picture.* The added depth percentiles sort `belowValues`
  twice per reading, which is real CPU inside the colour fit, and the smoothed window that work
  sits beside is what the shader divides by for **every** preset — a genuine candidate mechanism.
  Measured: `colourCost` 1.91–2.64ms old against 1.73–2.33ms new (new is *lower*, so the added
  cost is under the run-to-run noise floor), and `recolourWidth` 0.3754 old against 0.3743 new,
  a 0.3% difference on a within-phase sd of 0.013–0.016. Unchanged.

  **What this does not cover**: the fixture is `thick-straight-dark`, not a live head, and
  "static subject" remains one of the five failure modes with no fixture. What did change is the
  contrast at which mask errors render — every dark preset's floor is darker than pre-session, so
  a misclassified region that used to read as dark grey now reads closer to black. That is a
  prediction consistent with the measurement, not a second measurement.

- **A reporting error worth not repeating: the "moved" column in the 575544d write-up was
  relative to the previous commit, not to the last state judged by eye.** Platinum showed as
  "unchanged" there while its floor had gone 0.60 → 0.44 → 0.422 across the session. Report
  preset movement against the last approved state, since that is what the reader is comparing to.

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
  be an ADR-sized change to D9. Full detail in SPEC §8.

  **Fixing it forces the preset envelopes to be re-derived**, because the width anchor's
  denominator is the normalised window and the fix makes it the raw one. The gap is already
  measured so this is a re-check rather than a rediscovery — SPEC §4.8 puts the ratio at
  0.889–0.991 on five fixtures and 0.663 on `curly-blonde`, so up to 11% on five and 34% on
  one. Budget a judgement round alongside the fix; it lands on values approved by eye.

  **§4.8 also supports and bounds the §8 hypothesis itself**, from an instrument built for the
  anchor rather than for this. The normalised window sits above the raw pixels at both edges on
  every fixture, by 0.5–14.8% of window width on five and 21.5% on `curly-blonde` — the
  direction that puts pixels low in the window and clamps the dark end harder, which is the
  predicted signature and matches the measured 0.057–0.167 below against 0.047–0.061 above. The
  offset is strongly subject-dependent (`dark-blonde` 0.002 against `blonde` 0.052), so it is
  the skin-tone residual, now bounded. What is still unmeasured is what it does to *rendered*
  output.

  Two things filed against it there, neither a conclusion: the standing offset may be part of
  `curly-blonde`'s window *tracking* rather than only its clamp asymmetry, which would narrow
  ADR 0004; and the offsets are a fifth instrument for the stale-face question, with the
  contradiction intact — `curly-blonde` worst again at 21.5%, `long-brown` at 2.6% despite the
  second-worst face rate.

- **`curly-blonde`'s skin reference is now bad on a fourth instrument.** Its raw p5–p95 width
  (0.364) is normal for the set; its normalised width (0.561) is not. Same fixture as the worst
  normalised lightness sd, the worst clamp tracking, and the worst face detection rate. That is
  four symptoms for the one cause SPEC §8 already has a four-step plan to test.

- **The canvas backing store is sized from the video, not from how large it is drawn.** So the
  display upscale is a ratio between two unrelated numbers. Raising the default to 1080p changed
  the arithmetic, not the principle: a large display, a maximised window, or a camera that
  negotiates lower all put the upscale back above 1 with nothing reporting it. Fix is to size
  the backing store to displayed size × `devicePixelRatio` and sample the video into it. Not
  started — SPEC §8.

- **The ramp extension cannot be confirmed by eye, and was not.** Judged on a real head: no
  visible difference. That is the predicted result — restored lightness sd at the dark end of
  the darkest fixtures is 0.003–0.008 — so it is an observation, not a defect. Those figures
  predate the width anchor; end slopes went 0.180–0.260 → 0.368 on seven presets, so at the same
  tail depth the extension now reaches 1.4–2.0× as far, which may put the bright end within
  reach of the eye. But looking
  cannot separate "working as designed, subtle" from "not reaching the shader": `ramp.test.ts`
  asserts `rampSample`, the TypeScript specification, while `recolour.frag` is what runs, and
  the two are kept in step by hand. A CPU/shader divergence of exactly that kind is the item
  above. Settling it needs rendered output compared against the source frame, which no current
  instrument does.
- **Possibly one stale-face cause behind four symptoms** — the face-area hold, colour
  instability, D9 window tracking, and now the inflated normalised window width above.
  `curly-blonde` is worst on all four. SPEC §8 has the four-step plan.
- **The camera suite's shared-page optimisation** was scoped and deferred: worth ~3.7min with
  real state-leak risk across accumulating distributions, a persisted target, and the smoothed
  window.

---

## What is next

1. **Look at the widened envelopes on a real head**, against the three risks listed above.
   Nothing else in the colour work moves until this does. The change is applied, not proposed —
   what is open is whether it reads right, and silver is the most likely thing to have to walk
   back.

2. **The canvas backing-store fix.** Sized from the video rather than from displayed size ×
   `devicePixelRatio`. Scoped in SPEC §8, not started, and independent of the colour work.

3. **Start Studio**, once Mirror's colour work settles. Nothing exists yet; `src/studio/` and
   `server/` are empty. Read the `gpu-budget` and `privacy-boundary` skills first.

Judged by eye and closed: 1080p is visibly sharper, the flat colour blocks are gone, and colours
read well across presets. The ramp extension was not distinguishable by eye, which is the
predicted result rather than a fault — see the open item above for why that is not the same as
confirming it works. **That judgement was made on the narrow envelopes**, so "colours read well
across the presets" is now a statement about superseded values.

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

**This fired again, inside the task written to avoid it.** The preset width anchor first shipped
at 0.350, a "~0.35" carried forward from before the measurement existed — the floors were
computed as `high − 0.35` and the table was then read as agreeing rather than as the source. It
coincides with the raw p5–p95 mean (0.349) and *not* with the normalised mean (0.368) the shader
actually divides by, so the realised slope was 0.95 while the write-up called it 1.00. Corrected
to 0.368 before it was ever judged by eye, which is the only reason it cost nothing:
**approving an estimate by eye ratifies it**, and eight approved values anchored to nothing is a
worse state than eight unapproved ones. **The tell: the number existed before the instrument
did.** When a value survives a measurement
unchanged, check whether it was derived from it or merely compatible with it — and say which in
the write-up, because a coincidence presented as an anchor is worse than an admitted estimate.

**6. The benchmark did not run under the conditions of the thing it predicts.** A shader change
was A/B'd with a fresh browser per measurement, read 30fps on both versions, and was reported as
free. The gate that was failing measures the ninth test in one browser, where the GPU has
downclocked and inference has stepped from ~12ms to ~25ms — at full clock a small cost is
invisible, at 25ms of a 33.3ms budget it decides the assertion. **The tell: the control run —
the actual failing thing, on unmodified `HEAD`, under the same conditions — was available the
whole time and would have settled it first.** Reach for the control before building a benchmark;
a purpose-built benchmark encodes your hypothesis about the mechanism, and the control does not.

Its corollary was learned the hard way an hour later: **calibrating a threshold is itself a
measurement and this trap applies to it.** The replacement frame-rate gate had its floor set from
a fresh-browser harness, and the floor then failed at suite position 9 — the same error, inside
the fix for the same error. Calibrate a gate from data the gate itself emits: log the statistic
on pass as well as failure and take the floor from real runs.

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
  session *after* being written down, which says the prohibition alone does not hold: a run is
  7–9 minutes of enforced waiting and the obvious way to use it is to work on the files under
  test. While a run is in flight the safe work is anything the dev server does not serve —
  `docs/`, `.claude/skills/`, commit messages, reading, planning. Decide before starting the run
  whether the next step needs `src/`, because that decision is much harder to make well eight
  minutes in with a finished thought in hand.
- **Anything smoothed, lagged or accumulated gets measured as a distribution, never a point
  estimate.** Three wrong conclusions have come from single readings that happened to sit near
  the end of their range.
- **Check what space a number is in before anchoring anything to it.** The preset envelopes are
  absolute output lightness; the widths that anchor them are D6-normalised. They are close
  enough to look interchangeable and are not (SPEC §4.8). The related trap is anchoring the
  wrong *quantity*: level cannot be anchored from these fixtures at all — within-shade raw p5
  spans 0.211–0.398 and the backlit black-haired fixture measures lighter than dark blonde —
  and only width can.
- **A tolerance goes against the sd of the statistic, not of its inputs — and the fix is never
  to widen the bound.** Reduce the noise instead; averaging n readings cuts its sd by `√n`.
- **Colour arithmetic in OKLab, never sRGB.** The D6 division is the exception that proves it:
  it happens in LMS *before* the cube root, because doing it in OKLab leaves a `k^⅓` term and
  the measurement stays contaminated by the room.
- **No frame from Mirror mode leaves the device, ever.** See the `privacy-boundary` skill.
