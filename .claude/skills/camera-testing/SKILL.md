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

Fixtures live in `tests/fixtures/camera/`. They are video of real people's faces and they are
~83MB each, so they are **gitignored and never committed** — not to the main tree, not to LFS.
`tests/fixtures/camera/fixtures.md` describes each clip and records the exact per-clip ffmpeg
command, so the set is rebuildable from the source footage without the footage being in the
repo.

## Estimate to decide what to measure, not what to build

**Four plans in this project have rested on an estimate that measurement then moved.** Each
estimate was reasonable and each was wrong by enough to change the decision:

| Estimated | Measured | What changed |
|---|---|---|
| Adaptive landmark rate would be cheap | 27.47ms mean, 233ms worst | Built, measured, reverted |
| Half the landmarker miss rate was self-inflicted | ~10 points, not a doubling | A rolling window held half the clip |
| Clamping cost 60% / 85.6% | 0.186 ± 0.217 / 0.300 ± 0.323 | Those were near the maximum; the knee's justification shrank |
| Suite time was ~16–20 min of startup | 20.3 min settle, ~6.3 min startup | The planned fix attacked the smaller half |

The rule: **an estimate is for deciding what to measure, not what to build.** It is legitimate
to estimate in order to rank candidates, and illegitimate to carry that number into a design.
The tell is a plan whose shape depends on a figure nobody has read off an instrument.

Cheap to obey, because measurement is usually far cheaper than the build it would justify: the
suite decomposition above took two greps and some arithmetic against a run that had already
happened, and it redirected the whole change.

## Two scopes: assertions, and the diagnostics

**The gate is `baselineFrameRate.spec.ts`, `mirror.spec.ts` and `display.spec.ts`. Two more
specs assert but run in the full suite only: `displayIdentity.spec.ts` and `rendered.spec.ts`,**
which hold a frozen frame for 20s per fixture, frozen on a frame with a face (`freezeOnFace`).
The second compares on-screen output against `rampSample` on grey and coloured patches for
chestnut and jet, and it is the instrument to reach for before believing any claim about what
the recolour looks like. Every other spec contains zero `expect()` calls — they are diagnostic
printers that generate the tables in `docs/SPEC.md` §4. `fullRunReporter.ts` names both lists,
and a gate run prints which full-only assertions it skipped. **A new spec with an `expect()` goes
on one of those two lists in the same change** — the gate list and `test:cam:fast` together, or
the full-only list — or a pass stops meaning what it says.

`tests/camera/displayHarness.ts` (D12) is the machinery to reuse for anything about rendered
output. It wraps
`getUserMedia` in an init script so the test can paint a marker into the camera stream before the
app sees it, reads the result back from a screenshot decoded in-page, and freezes the stream to
compare measurements on an identical frame. Two lessons from building it: compare means against a
no-toggle control rather than ranges of different sizes, and plant the bug you are testing for
**in the code path that actually runs** before believing a pass — one plant here went into the
startup warmup call and proved nothing.

| | Command | Covers | Time |
|---|---|---|---|
| Gate | `npm run test:cam:fast` | `baselineFrameRate` + `display` + `mirror`, six fixtures | ~10 min |
| Full | `npm run test:cam` | both phases below, serial first | **~26 min** |
| Full, serial phase | `npm run test:cam:serial` | `@serial` only: both frame-rate gates, the timing table, the cadence sweep. One worker | ~11 min |
| Full, parallel phase | `npm run test:cam:parallel` | everything else, 3 workers | ~14 min |
| Sustained | `npm run test:cam:soak` | five minutes of chestnut, baseline fixture, report-only | ~6 min |
| Identity noise | `npm run test:cam:noise` | the D12 statistic unplanted, 4 frames x 4 cycles x 6, report-only | ~70 min |

**A full run is two phases and prints two coverage lines** (2026-09-18). `@serial` marks the
tests that measure time; parallel browsers share one GPU, so running those alongside anything
else measures the contention. Everything else asserts values: the same 126 value tests passed
serially (33.9 min) and three-wide (14.4 min), with no test changing outcome. What did change is
the D12 identity statistic's noise, which ran up to ~2x its serial maximum on one fixture — so
an absolute limit for that check has to be sized in the phase it runs in.

`test:cam` keeps meaning the full run and the number that goes in commit messages. Renaming it
to the fast subset would re-introduce exactly the drift the section below exists to stop.

Use `test:cam:fast` while iterating; `test:cam` before committing, and whenever a §4 table is
being regenerated. A single fixture is `CAM_PARTIAL=1 npx playwright test mirror --project=<name>`,
about a minute — never quote its count.

**Measured, so the trade is known.** Of the 26.6 min full run, **20.3 min is settle** — the
`waitForTimeout` constants, read from source — and ~6.3 min is browser launch, page load,
MediaPipe init and every assertion together, over ~174 page loads at ~2.2s each. Settle is
76% of the runtime. Anything that attacks startup instead is attacking the smaller half.

Two things deliberately **not** done:

- **Parallel fixtures.** `workers: 1` is load-bearing. Two runs that overlapped with someone
  using the app failed the frame-rate gate *and* the colour-drift invariant, and the same suite
  passed 139/139 idle. Parallel fixtures would make the frame-rate assertion meaningless and
  inject drift into every colour reading.
- **Shorter settles.** Every constant traces to a measured error: 3s because Chrome loops the
  fake-capture file and sampling across the loop point moved wobble from 800px to 4,400px; 14s
  is two loops of the longest fixture; 8s because a rolling window read 36% and 72% for the
  same config.

## The pass count means all six fixtures, or nothing

`npm run test:cam` runs one project per fixture and its pass count goes into commit messages.
A `--project=` filter reports a smaller number **in the same shape**, and so does a run with a
missing Y4M, where the fixture's tests skip rather than fail. "61 passed" and "139 passed" were
the same suite. That is the denominator trap in miniature: a count that changes meaning between
runs.

`tests/camera/fullRunReporter.ts` closes it. Every run ends with one canonical line —
`test:cam — 6/6 fixtures, 139 passed, 5 skipped. Comparable.` — and a run that does not cover
all six **fails**, whatever the tests did. For a deliberate single-fixture debug run set
`CAM_PARTIAL=1`; it prints the same line marked PARTIAL and exits clean. **Never quote a
PARTIAL count in a commit message.**

The 5 skips are by design, not missing footage: the frame-rate gate is baseline-only.

**Never grep across `tests/fixtures/camera/`.** The `.y4m` files are ~83MB of binary that
matches almost any pattern; a repo-wide search that includes them returns tens of megabytes of
noise. Scope searches with a glob or exclude that directory.

### Framing constraint

**The crop must preserve the top of the head.** A fixture that clips the hairline removes mask
area that should be there, which silently invalidates every coverage assertion made against it
— the mask is not wrong, the fixture is. This is why the conversion commands differ per clip
and why they have to be recorded rather than regenerated from a single template.

## Current fixture set

Every fixture is 640×480, 30fps, a head roughly centred and moving slightly.

| Fixture | Covers |
|---|---|
| `thick-straight-dark.y4m` | baseline (black hair). **Backlit** — see fixtures.md |
| `thin-receding-grey.y4m` | sparse mask instability, and neutral colour |
| `dark-blonde.y4m` | mid-chroma — the case where D9 rotation *would* have worked, so it is the control against the two ends where it failed |
| `blonde.y4m` | high lightness, low chroma |
| `curly-blonde.y4m` | texture, light |
| `long-brown.y4m` | high coverage, large mask |

The grey fixture is the important one in this set. It is where the measured failures live —
sparse-mask instability (D4, D5) and the Studio handoff (D10). It is also **the only
unpigmented subject**, which is why D7 claims nothing: one subject gives no between-subject
variance, so no error rate can be stated for the case that feature existed to handle.

## Missing from the set

These are gaps, not slots filled by something near enough. Each names a failure mode that is
currently **untested**:

- **No coily / afro-textured fixture.** `curly-blonde` is *not* a substitute: different texture
  and different chroma, so it exercises neither the texture-coverage question nor the dark-hair
  case. The coily result in `docs/SPEC.md` §4 remains **n=1 and unresolved**, and nothing in
  this set moves it. Do not describe texture coverage as tested.
- **No bald fixture.** The no-hair path and suggestion suppression (D11) are untested.
- **No dark-hair-on-dark-background fixture.** Low contrast at the mask boundary is untested,
  and SPEC §4 records that background alone changed the colour reading.
- **No fast-movement fixture.** Temporal smoothing lag (D4) is untested.
- **No static-subject fixture.** This is what blocks the wobble gate. Every current fixture has
  a moving head, so the measured wobble (2,000–2,600px) is mostly subject motion rather than
  boundary instability — against ~480px in `docs/SPEC.md` §4 for a near-static subject. Until
  this exists, or wobble is normalised against landmark motion, D5 can only be asserted finite
  and non-negative, not thresholded.

## Thresholds

From Spike 2, measured at 640×480. These are the current gates; change them only with a new
measurement.

- **Frame rate is gated per fixture, against that fixture's own mask view, not against a flat
  number.** The recolour test reads mask view → recolour → mask view in one page and asserts
  `recolour / mean(mask before, mask after) ≥ 0.90`. That controls for mask size (same fixture)
  and for suite position and GPU clock (adjacent in time, bracketed so a linear drift cancels).

  A flat `fps ≥ 24` read once could not do either, and measurably did not: unmodified `HEAD`
  failed it twice in one session at 22.9 and 23.5fps while the same assertion run alone passed
  24/24. It was failing on where in the suite a fixture ran.

  Measured to set the floor: 6 fixtures × 3 repeats, median-of-5 sampling, mean ratio 0.983,
  and all 15 readings taken at ≤26.9ms inference fell in 0.965–1.045. The bug being caught is a
  per-frame readback, which cost 36fps → 13fps when it was real (D1) — a ratio near 0.36. Noise
  and signal are nowhere near each other.

  Two floors, selected by a measured fact rather than by taste: 0.90 normally, 0.75 when
  `gpuInference ≥ 30ms` or timer queries are unavailable, because a downclocked GPU with no
  headroom cannot resolve a small cost. The three readings outside the tight band (0.761, 0.822,
  1.070) were all at 33–37ms. The assertion message always says which floor applied and why.

  Sampling is the **median of five 1s windows**, not one read — single windows produced 16.1,
  17.6 and 18.4fps among otherwise clean 30fps runs. This follows the rule below: reduce the
  noise in the statistic rather than widen the bound.

- **Below 15fps is a hard failure, and 24fps absolute is asserted only on the baseline fixture
  and only when the GPU is not downclocked.** The absolute claim — that the pipeline runs at
  camera rate at all — is the one no relative measurement can make, and so the one most exposed
  to the environment. When it is not evaluated the test prints a line saying so with the
  measured inference time; a gate that quietly stops asserting is worse than one that fails.
- Absolute boundary wobble, not relative CV. Relative CV punishes small masks — see the
  `hair-pipeline` skill.
- Coverage is face-normalised, never frame-normalised. Frame-relative coverage varied 4× on
  one head from distance alone and is meaningless as an assertion.
- Colour assertions must be relative to sampled skin, never absolute hex. Absolute hex values
  are contaminated by illuminant and will pass or fail depending on the room the fixture was
  shot in.
- Face-normalised coverage measures 0.53–6.57 across the set. The assertion bound is 0.02–10,
  which catches a broken denominator and nothing finer.
- **Anything smoothed or accumulated must be measured as a distribution, never a point
  estimate.** Not just colour. Per-fixture spread is in `docs/SPEC.md` §4.4 and §4.6;
  `stability.spec.ts` and `window.spec.ts` produce it. On one subject the colour spread is
  wider than the differences between subjects, so a single reading cannot support any
  comparison between fixtures — and the D9 clamp fraction is worse, with a coefficient of
  variation above 1 on `curly-blonde` (0.300 ± 0.323, spanning 0% to 89%).

  This has now driven three wrong conclusions: ADR 0002's threshold table, the rolling-window
  face-rate error, and the 60% / 85.6% clamp figures that justified a soft knee. Each time the
  single reading was a real sample that happened to sit near one end of its range. **If a
  quantity is smoothed, lagged, or accumulated, a point estimate of it measures the lag at one
  instant.** Print the distribution and the latest reading together so the gap is visible.

- **A tolerance goes against the sd of the STATISTIC, not the sd of its inputs.** The
  feedback-invariant test compares two readings and was given a tolerance of "about 2× the
  worst measured drift", using a single reading's sd of 0.0855. A difference of two readings has
  sd `0.0855·√2 = 0.121`, so 0.2 was 1.65 sd and the test failed ~12% of the time — measured at
  one failure in eight runs, at 0.207.

  **The fix is never to widen the bound.** Widening it towards the effect being detected leaves
  the test unable to tell signal from noise, which is the only thing it exists to do. Reduce the
  noise in the statistic instead: averaging n readings cuts its sd by `√n`, which moved the same
  0.2 from 1.65 sd to over 3 and passed 8/8 on the two worst fixtures.
- **There is no D7 verdict to assert, and adding one is not a test change.** The bands overlap
  on both chroma and lightness, and the deciding problem is not the overlap — it is that the
  set holds one unpigmented subject, so the error rate for the case that matters is
  unmeasurable (ADR 0005). Assert the measurement, never a verdict derived from it.

### curly-blonde intermittently has no colour reading at all

Its hair sample count dips under `MIN_USABLE_SAMPLES` (256) from time to time, and the reading
declines rather than inventing a colour from too few pixels. **That is D8 and D10 working as
specified, not a fault** — but it means any assertion of the form "a colour is available right
now" will flake on that fixture, and three separate tests tripped over it in consecutive runs
before the cause was recognised as one thing rather than three flakes.

Assert that a reading *is produced* — poll for it — never that one exists at an arbitrary
instant. And put the observed values in the failure message: the first of those three failures
reported no numbers and passed on retry, so there was nothing left to diagnose.

### Face detection is not uniform across the set

The landmarker finds a face on ~100% of calls on four fixtures, but **46–55% on
`curly-blonde` and 58–71% on `long-brown`** — long hair across the face. Anything taking face
area as a denominator (D2 coverage, D10 gating, D6's skin region) will intermittently have
nothing to work with on those two clips.

Measured against both cadence and confidence (SPEC §4.3): it is the model, not how we call
it. `?facethresh` and `tests/camera/faceRate.spec.ts` exist to re-run that sweep if a
MediaPipe upgrade makes it worth rechecking.

The app holds the last face for 2s to bridge this. When writing a test that reads face area,
be aware you are reading a held value on those fixtures, and that a test asserting it is
present is really asserting the hold works.

## Measurement traps

Six mistakes, none of which produced a number that looked suspicious — they produced
confident, plausible, wrong numbers that were reported before being caught. The first two have
each been made twice. **Check all six whenever adding or changing a measurement.**

### 1. Warmup inside the measured window

A model's first inference costs ~1.9s against a steady-state ~1ms. If that sample lands inside
the averaging window, the mean is dominated by a cost that never recurs. This was reported as
19.02ms of inference; warming both models during startup moved it to **0.97ms** — a 20× error,
entirely fictional.

What exposed it was a cross-check, not inspection: the phase table's `unaccounted` row went
**negative**, which is arithmetically impossible. Keep a residual like that in any phase
breakdown. It is the only thing that catches this class of error automatically.

Warm every model before the measured window opens. This includes models added later — a second
model warms independently of the first.

### 2. Averaging two quantities over different denominators

`landmarks` was averaged over invocations while `iteration` was averaged over frames. With the
landmarker at 10Hz and the camera at 30fps those are different denominators, so subtracting one
from the other is meaningless — the phase table was summing per-call cost into a per-frame
total.

The fix is to pick one denominator and record a **zero** on frames where the work did not run,
which gives a valid amortised mean, and to publish the per-invocation cost as its own separate
figure. `unaccounted` returned to +0.25ms once this was right.

Any phase that runs at a rate other than once per frame has this problem. If two numbers are
ever added, subtracted, or compared, confirm they are averaged over the same thing first.

### 3. A rolling window shorter than the thing being measured

Face detection rate was a rolling 120-sample `Stat`. At 10Hz that is a 12-second window
holding about 30 samples after a 3-second settle — **half of a 6-second clip**. Face
visibility is not constant across a clip: the head turns, hair falls across the face. So the
number reported which part of the clip the window happened to hold.

The same configuration measured **0.36 and 0.72 on consecutive runs**, and a comparison built
on it produced a confident, wrong, and entirely plausible conclusion about cadence that
survived two separate sweeps before the variance gave it away.

A rolling window is right for a cost that is roughly stationary — frame interval, phase
timing. It is wrong for anything that varies over the clip. For those, count cumulatively
since start and settle for at least one full clip period before reading.

The tell is running the same configuration twice. If two runs disagree by more than the
effect being claimed, the instrument is measuring the clip position rather than the quantity.
Fixtures loop, so this is always available and costs one extra run.

**When you find this, re-check every number the same instrument produced — not just the one
that exposed it.** This trap was found in the face-detection measurement and fixed there, and
the colour fixture table was left alone because nothing about it looked wrong. It had the same
defect. Point estimates sampled 3s into each clip put black hair's chroma at 0.017 and grey's
at 0.021; measured as distributions they are 0.016 and 0.017 — the same value. A whole ADR had
been written to explain the gap. See `docs/decisions/0003-d7-is-unsupportable-on-these-axes.md`.

### 4. The variable did not vary, because the code under test overrode it

A resolution sweep ran three fixtures — the same footage at 640x480, 1280x720 and 1920x1080 —
and produced a flat table. Flat looked like the finding: the pipeline does not care about
resolution. It was not the finding. **Every rung negotiated 640x480**, because the app asks
`width: { ideal: 640 }` and Chrome honours that by scaling a 1080p source down. The measurement
was three identical runs with three different filenames.

Nothing about the output looked wrong. The costs were plausible, the variance was ordinary, and
the conclusion — resolution is free — happened to be the same conclusion the corrected sweep
reached. It would have been reported as measured when it was not measured at all.

What exposed it was printing `cameraNegotiated` and the canvas size **beside every timing**,
rather than labelling rows by the fixture that was fed in. The input to the pipeline is what
the pipeline negotiated, not what was on disk.

**Record the achieved value of the independent variable in every row, and check it varied
before reading the dependent one.** This generalises past resolution: any parameter the app
normalises, clamps, defaults or negotiates can absorb a sweep silently. The rate-limit case
below is the same shape — `?landmarks=30` achieving 15Hz — which is why intervals are set at
0.9x nominal.

The corollary is that a sweep needs a knob at the layer that actually decides. `?res=` exists
because the constraint had to become a variable before anything downstream of it could be
measured.

### 5. An estimate stood in for a measurement

Written up in full as **"Estimate to decide what to measure, not what to build"** near the top of
this file, because it governs planning rather than instrumentation. Restated here so the list is
complete: four separate plans on this project rested on an estimate that measurement then moved,
including a "16-20 min is pipeline startup" figure that turned out to be 6.3 of 26.6 minutes.
An estimate is for choosing what to measure. It is never the input to what gets built.

### 6. The benchmark did not run under the conditions of the thing it predicts

A shader change was A/B'd with a **fresh browser per measurement** and read 30fps on both
versions, so it was reported as costing nothing. The gate that was failing measures the **ninth
test in one browser**, where the GPU has downclocked and inference has stepped from ~12ms to
~25ms. At full clock a small cost is invisible because there is 20ms of headroom; at 25ms of a
33.3ms budget the same cost decides the assertion. The benchmark and the thing it was predicting
were in different regimes, so agreement between them was luck and disagreement was
uninterpretable.

**This is the same class as measuring a requested rate instead of an achieved one** (trap 4, and
the `?landmarks=30` case below): the instrument was measuring a quantity adjacent to the one that
mattered, and nothing in the output said so.

A benchmark has to reproduce the conditions of the thing it predicts — suite position, GPU clock
state, mask size, browser age — or state plainly which of them it does not control.

**The tell, and it is worth internalising because it was cheap and available the whole time:
the control run.** Run the *actual failing thing* against unmodified `HEAD` under the *same*
conditions. Here that was one 8-minute gate run on the committed code. It would have shown
immediately that `HEAD` failed the same assertion, ending the question before any A/B was
designed. Instead: three wrong diagnoses, several hours, and a real optimisation adopted for a
reason that turned out not to hold.

**Reach for the control run first.** When something fails after a change, the cheapest
discriminating experiment is almost always the unchanged code in the same harness, not a
purpose-built benchmark of the part you suspect. A purpose-built benchmark encodes your
hypothesis about the mechanism; the control does not, which is exactly why it is worth more when
the hypothesis is wrong.

**Corollary: calibrating a threshold is itself a measurement, and this trap applies to it.**
The replacement frame-rate gate had its floor calibrated from a bespoke harness — fresh browser
per reading, three repeats — which produced a tight 0.965–1.045 band and a 0.90 floor. The floor
then failed on a fixture at ratio 0.876 with a visibly clean environment, because the gate runs
at suite position 9 and the calibration ran at position 1. The same error, inside the fix for
the same error, within the hour.

What made it invisible was treating "calibrating the test" as meta-work rather than as a
measurement subject to the same rules. It is not meta-work. A threshold is a claim about a
distribution, and it inherits every condition that distribution depends on.

**Calibrate a gate from data the gate itself emits.** Log the statistic on pass as well as on
failure, run the suite a few times, and take the floor from those lines. That is in situ by
construction — same harness, same position, same clock state — and it keeps producing
calibration data for free every time the suite runs. The working floor here came from 18 such
readings across three full runs, not from the harness that got it wrong.

### The screensaver races the suite, and idle is exactly when it starts

On this machine the frame-rate assertion failed on four separate runs across one session, at
22.9, 23.5, 22.0, 21.0 and 20.8fps, drifting steadily downward while the code under it did not
change. The cause was `OLED Care Screensaver.scr`, measured at 9.1% GPU 3D plus 8% video
processing against a total of 22.1%.

The trap is that it is **self-inflicted by the way these runs are done**. The suite takes 7-9
minutes and nobody touches the keyboard while it runs, so Windows decides the machine is idle
and starts a GPU-bound screensaver partway through. The longer the run, the larger the fraction
of it that executes under contention — which is why failures drift downward within a session and
why the last fixtures in a run fail more often than the first. An interactive run, where someone
is watching and occasionally moving the mouse, never sees it.

**Stop it first, then keep it from restarting. In that order.**

```powershell
# 1. Dismiss the one already running. Equivalent to moving the mouse.
Get-Process -Name 'OLED Care Screensaver' -ErrorAction SilentlyContinue | Stop-Process -Force

# 2. Keep the next one from starting. Process-scoped; reverts when this exits.
Add-Type -Name Power -Namespace Win32 -MemberDefinition @'
[DllImport("kernel32.dll", SetLastError = true)]
public static extern uint SetThreadExecutionState(uint esFlags);
'@
# ES_CONTINUOUS | ES_DISPLAY_REQUIRED | ES_SYSTEM_REQUIRED
[void][Win32.Power]::SetThreadExecutionState(0x80000000 -bor 0x00000002 -bor 0x00000001)
Start-Sleep -Seconds 1200
```

**Order matters, and getting it wrong cost a whole extra debugging cycle here.**
`ES_DISPLAY_REQUIRED` stops a screensaver *starting*; it does nothing to one already running.
Setting the flag and immediately launching a run looked like a fix, produced a *worse* result --
five failures instead of three -- and briefly made a shader change look responsible for it. The
screensaver had simply never stopped. Verify with the counter below rather than assuming the
hold worked.

Do not disable the screensaver in the user's settings. Killing the process is what moving the
mouse would do and it restarts on the next idle; a settings change persists after the run.

**Check for it before blaming a change, and check again after any mitigation.**

```powershell
$s = (Get-Counter '\GPU Engine(*)\Utilization Percentage').CounterSamples
[math]::Round(($s | Measure-Object CookedValue -Sum).Sum, 1)   # total
$s | Where-Object CookedValue -gt 1 | Sort-Object CookedValue -Descending |
  Select-Object InstanceName, CookedValue     # InstanceName carries pid_NNNN
```

Measured here: **22.1% total with the screensaver running, 1.3-1.5% without.** Any GPU consumer
that is not the test browser invalidates the frame-rate numbers from that run. On the clean
machine the same paired A/B that had looked ambiguous came back 30.20 vs 30.54fps and 29.66 vs
30.14fps -- the change was free, and every frame-rate failure that session had been the
screensaver.

### The GPU downclocks over a long run, and the frame-rate gate is what notices

Separate from the screensaver, and the larger effect. Across ten consecutive page loads in one
browser on an idle machine, `gpuInference` steps from ~12ms on loads 1-4 to ~25ms from load 5
onward and stays there, with `gpuRender` doubling alongside. Frame rate holds at 30fps
throughout, because 25ms still fits a 33.3ms budget — so nothing looks wrong until the budget is
tight, and then the `>= 24fps` assertion fails on whichever fixtures happen to run late.

This is why the gate's failures cluster in the back half of a run, drift downward within a
session, and never reproduce when the failing test is re-run on its own. **It is not a leak.**
Live segmenter and render-graph counts return to zero, and frame rate does not decay across
page loads — only the GPU's clock does.

**The consequence: a single full-suite frame-rate failure proves nothing on its own.** Measured
here, the same assertion failed twice on unmodified `HEAD` code and once on a change, in the
same session, at 22-23fps — while a paired run of that assertion alone passed 24 times out of
24, twelve per version, across all six fixtures.

**Isolate the assertion to compare versions.** It costs about 90 seconds per version and is the
only comparison that is not dominated by thermal state:

```bash
CAM_PARTIAL=1 npx playwright test mirror.spec.ts -g "recolours without dropping the frame rate"
```

Alternate versions round by round rather than running a block of each, and restore the working
tree afterwards. If both versions pass in isolation and the full suite fails intermittently for
both, the change is not the cause and the suite's own length is.

### Related: the frame-rate gate reads machine load as a regression

The `>= 24fps` assertion is a real gate and it is also the most load-sensitive number in the
suite. Across one working session it failed at 22.0, 22.9 and 23.5fps on three separate runs and
passed on four others, with no code change explaining any of it. The tell is the whole-suite
duration: 6.7 minutes idle against 8.4-8.8 loaded, and `gpuInference` reading 11.6ms idle
against 29-31ms under load on the same fixture.

**Do not conclude anything from a frame-rate failure without one of these:**

- The suite's own wall-clock, compared against its idle baseline. A 25% longer run is a slower
  machine, not a slower pipeline.
- `gpuInference` on the baseline fixture, which should read ~11.7ms. Anything near 30ms means
  the GPU is shared with something else right now.
- An **alternating** A/B against the previous version of the changed file — old, new, old, new,
  not a block of each. Load drifts within a session, and blocked runs attribute that drift to
  the change. Three alternating pairs separated a shader change costing nothing (29.85 vs
  30.11fps, 0.1875 vs 0.1704ms of GPU render) from a machine that had been reading 22fps twenty
  minutes earlier.

Re-running the single failing test in isolation is weaker evidence than it looks: two tests are
a lighter load than sixty-seven, so it can pass for a reason unrelated to the fix.

### Where a frame's time goes: read the frame budget, not only `gpuInference`

**GPU inference does not predict the frame rate on its own.** The fixed 24fps gate read 26.2fps
at 24.1ms of inference and 22.1fps at 24.3ms; later the same test read 29.8fps at 26.6ms. So
"the GPU is downclocked" is not an explanation until the rest of the frame has been looked at.

`frameBudget` (src/mirror/frameBudget.ts, published as the `frameBudget` diagnostic) splits each
loop interval into the loop body and the gap before the next iteration, the body into CPU stages
(landmarks, inference, upload, pass1-3, reduce, gather, colour, and readback inside them), and
reports GPU time per span and React commit cost beside it. The gap is where GC, React commits and
style/layout land, and a page cannot time GC, so `tests/camera/frameBudget.ts` also takes a
short Chrome trace and summarises the renderer main thread, the GPU process main thread and the
compositors. The fixed gate prints both on every run, pass or fail, after it has measured.

Baseline, idle machine, 30fps: interval 33.4ms = body ~8.5 + gap ~25. Of the body, readback is
~4ms (inside `reduce`), landmarks ~3ms amortised. React commits ~90ms per second. GL object
counts are flat over five minutes; React commit cost is not (95 -> 142ms/s), see PROGRESS.

**The fixed gate runs first, in its own browser** (`baselineFrameRate.spec.ts`): the file name
sorts first and the test launches a browser rather than using the worker's. That controls
position; it does not control the machine.

### Every fixed wait in the harness, and which are slack

Measured 2026-09-18 (`[waits]` probe, six fixtures). A settle is either **slack** — waiting for
something that has already happened — or **the sample window itself**, and only the first kind
can become a condition wait. Most of this suite's runtime is the second kind.

| Wait | Where | Length | Why that length | Replaceable? |
|---|---|---|---|---|
| `FROZEN_SETTLE_MS` | `displayIdentity`, `rendered`, `identityNoise` | **13s** (was 20s) | range EMA within 1e-5 of the frozen frame's window: **4.4-8.8s** measured in the parallel phase, plus one decade of convergence at the slowest cadence (3.7s) | **Applied 2026-09-18.** Colour cadence there is 5.9-7.2 readings/s, not 10, so the serial audit's 4.7-5.9s did not hold |
| `AFTER_DRAWN_MS` | `setTarget` | poll `drawnTargetId`, then **250ms** (was a fixed 800ms after `targetId`) | the draw landed 470-2007ms after the click in the parallel phase, up to 432ms after `targetId`; 250ms is one readout for the drawn frame to reach the screen | **Applied 2026-09-18** |
| freeze confirmation | `freezeCamera` | returns after **1000ms with no frame** (was a fixed 500ms + 1500ms) | live streams in the parallel phase gap up to 467ms (18-44 frames in 4s at the element), so 1000ms is ~2x that; the in-flight frame lands 22-274ms after the freeze | **Applied 2026-09-18.** Fails if frames still arrive at 3s |
| `RESUME_MS` | `freezeOnFace` retry | 1.5s | let the clip advance before trying the next face | **Partly.** The tracked-face condition already gates the next freeze; only rare retries pay it |
| face hold + 2 readouts | `freezeOnFace` | 2.5s | must outlast the app's own 2s face hold, or a held face reads as a live one | **No.** It is the hold, not slack |
| `FACE_RECHECK_READOUTS` | `freezeOnFace` | 2.75s | same, after the settle | **No** |
| `SETTLE_BEFORE_SAMPLE_MS` | `mirror` frame rate | 2.5s | past the switch transient; `FpsMeter`'s window is 1s | **No.** Frame-rate measurement; shortening it measures the transient |
| `FPS_SAMPLE_GAP_MS` x5 | `medianFps` | 600ms | five separate 1s windows, so one GC pause cannot move the median | **No** |
| `SAMPLE_GAP_MS` x12 x4 | `identityStats.sample` | 600ms | spaced past the 250ms state publish | **No**, not without re-measuring the identity noise: the gap sets the autocorrelation the limit is sized against |
| `SETTLE_MS` 14s | `window`, `stability`, `skinregion`, `denominator` | 14s | two loops of the longest fixture | **No. This is the sample window** — it is what puts every part of the clip in the average (trap 3) |
| `SETTLE_MS` 8s | `faceRate` | 8s | one full loop of the longest clip | **No**, same reason |
| `SETTLE_MS` 4s + `SAMPLE_MS` 6s | `masktarget` | 10s per phase | phase separation plus a sampling window | **No** |
| 3s settle | `colour`, `measure`, `feedback`, `runMirror` | 3s | the readouts are rolling windows; reading at once samples the startup transient | **Partly**, and worth little: the rolling windows are 1s (fps) and ~4s (phase `Stat`) |
| `TRACE_MS` | frame-rate gate, soak | 3-4s | trace length, not a wait | **No** |

**Applied (2026-09-18)**, sized from a probe run three-wide, because both frozen-frame specs run
in the parallel phase and the serial numbers did not transfer there. Saving: 7s of settle and
~0.7s of freeze confirmation per freeze, so about 1.6 minutes of worker time across
`displayIdentity` and `rendered` on six fixtures. `setTarget` saves little and in the worst case
waits longer, because it now waits for the draw rather than a guess at it. The three-wide
identity + rendered + display run after the change: 18 passed, 5.0 min.

**The large settles are not slack**, so the way to make the suite faster is to run the specs that
do not measure time in parallel, which is what the two phases above do.

### Never edit source while a run is in flight

Vite serves the dev server the suite runs against, so a save mid-run hot-reloads into whichever
fixture is executing. Even a rename-only edit makes the pass count mean two things — part of it
tested one file, part another — which is the same defect `fullRunReporter` exists to prevent at
the fixture level. Finish the run, then edit. If an edit does land mid-run, discard that run's
count rather than reasoning about which tests it could not have affected.

**This rule was written down and then broken three times in the same session, which says the
prohibition on its own does not hold.** The reason is structural: a run is 7–9 minutes of
enforced waiting, it is backgrounded so nothing blocks, and the obvious way to use the time is
to work — on the very files under test. A rule that forbids the only available activity loses
to the next good idea.

So name the alternative. While a run is in flight, the safe work is anything the dev server does
not serve: `docs/`, `.claude/skills/`, commit messages, reading code, planning the next change,
or drafting an edit **without saving it**. If the next step genuinely requires touching `src/`
or `tests/`, the honest options are to wait or to kill the run — not to edit and hope. Deciding
which of those *before* starting the run is what actually prevents this, because the decision is
much harder to make well eight minutes in with a finished thought in hand.

### Related: rate limiting against a matching frame rate

`?landmarks=30` against a 30fps camera silently ran at ~15Hz, because a fixed 33.33ms interval
straddles the frame gap and every other frame misses. Intervals are set at 0.9× nominal for
this reason. Check the achieved rate rather than the requested one.

## What to assert

Good assertions: mask is present, coverage is in range, Studio handoff triggers on the thin
fixture, valid colour samples stay above the 74 the spike managed, the picker opens with
nothing selected.

**No fixture carries a pinned colour verdict, and none will.** D7 claims nothing (ADR 0005).
The two that used to — `thin-receding-grey` as neutral, `dark-blonde` as chromatic — passed
green against a rule that was wrong, and that green is most of why ADR 0002 looked validated
for as long as it did. Assert the *measurement* (chroma is finite, samples are sufficient) and
assert the *absence* of a claim; the second is the one that catches a regression, because the
failure being prevented is someone adding a verdict back, not a verdict coming out wrong.

**Wobble is not currently one of them.** It is the right gate in principle and D5 states it,
but no fixture isolates boundary instability from subject motion — see "Missing from the set".
Asserting a threshold today would gate on how much the person in the clip moved. It is
asserted finite and non-negative until a static-subject fixture exists.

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
