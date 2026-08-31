# 0001 — The mask never leaves the GPU

**Decision:** D1
**Status:** Accepted, and amended in the course of implementing it
**Date:** 2026-08-31
**Supersedes:** the original D1 rationale in `docs/SPEC.md` §5

---

## The decision

Per-pixel work runs in a WebGL2 fragment shader, never a JS loop over `ImageData`.
The segmentation mask is obtained as a `WebGLTexture` and sampled in a shader. **It is
never brought to the CPU in the per-frame path.**

The rule is unchanged from the original D1. The *reason* for it turned out to be
substantially different from what was written down, and the corrected reason is stronger
and constrains more future work — which is why this ADR exists rather than a one-line
amendment.

---

## Context: what D1 originally claimed

Spike 2 measured a JS box-feather plus OKLab round-trips dropping the pipeline from 36–38fps
to 13fps, and concluded:

> **D1** — Per-pixel work runs in a fragment shader, never a JS loop over ImageData.
> JS feather plus OKLab round-trips cost 25fps. Both are free on the GPU.

The implied mechanism is **arithmetic cost**: per-pixel maths in JavaScript is slow, the same
maths on a GPU is fast, therefore move the maths. That is true, and it is not the main effect.

## What was measured

The scaffolded Mirror mode came in at 20fps against the 24fps gate in the `camera-testing`
skill, which is what started the investigation. Full numbers are recorded in `docs/SPEC.md`
§4.1; the load-bearing ones:

**Per-frame phase split**, 640×480, GPU delegate, camera negotiated at 30fps (33.3ms budget):

| Phase | Mean ms | Share |
|---|---|---|
| iteration (total) | 30.34 | |
| `getAsUint8Array` | 25.66 | **85%** |
| inference | 2.39 | 8% |
| overlay: alpha loop + canvas blit | 1.68 | 6% |

**All the per-pixel JavaScript in the pipeline came to 1.68ms.** The single call that copies
the mask to the CPU came to 25.66ms. The thing D1 was written to prevent was costing 6% of the
frame, and a call nobody had thought about was costing 85%.

### The control that ruled out attribution error

GL and canvas commands are queued, not completed, when they return. So a naive reading of the
table is unsafe: the overlay's real GPU cost could have been landing inside `getAsUint8Array`,
which forces a sync and would absorb any queued work that had not yet finished. The readback
would then look expensive while merely paying someone else's bill.

`?overlay=off` was added to test exactly this — draw the camera frame, skip the mask entirely.

| Run | `getAsUint8Array` mean |
|---|---|
| overlay on | 25.66ms |
| overlay off | 24.02ms |

Removing all compositing moved the readback by 1.64ms. It was not absorbing queued work. **The
stall is the readback itself.**

Two supporting probes agreed:

- The mask was reported as arriving in **texture** storage — it was already on the GPU.
- `getAsUint8Array` returned a **freshly allocated array on 100% of frames**, tested by object
  identity across frames, not inferred. 307,200 bytes per frame, 9.2MB/s of garbage at 30fps.

## The mechanism, corrected

Under the GPU delegate the mask is produced as a WebGL texture. `getAsUint8Array()` must
therefore:

1. block until the GPU has drained everything queued ahead of it, then
2. copy `width × height` bytes back across the bus, into
3. a fresh allocation, every frame.

Step 1 is the expensive one. It is a **pipeline stall**, not arithmetic. It costs the same
whether the subsequent JS loop is complex or trivial, because the money is spent before the
loop starts.

So the operative rule is stronger and simpler than "do the arithmetic on the GPU":

> **Any CPU touch of the mask stalls the pipeline. The mask must stay on the GPU.**

MediaPipe's `MPMask` offers no copy-into-a-caller's-buffer variant, so there is no
reusable-buffer fix on the CPU side of that API. The only zero-copy path is
`getAsWebGLTexture()`.

## Result

| | Before | After |
|---|---|---|
| Mask acquisition | 25.66ms | 0.01ms |
| Iteration, unguarded clock (like-for-like) | 30.34ms | 1.86ms |

On the shipping (guarded) clock: **29.5–30fps, at the camera ceiling**, 30.0 loop iterations
against 30.0 distinct camera frames, 1.31ms CPU per iteration, GPU inference 11.69ms and GPU
render 0.49ms against a 33.3ms budget.

---

## False starts

These are recorded because the route to the answer is the part worth reusing, and because
every one of them looked reasonable at the time.

### The baseline was not a baseline

The investigation opened by comparing 20fps against Spike 2's 36–38fps and asking where 18fps
had gone. The comparison was invalid. `tools/hair-mask-spike.html` has no duplicate-frame
guard and increments its counter inside the segmentation callback, so it counts **inference
passes, including repeat passes on a frame it had already segmented**. The scaffold counted
**distinct camera frames**. A 30fps camera cannot produce 38 distinct frames per second; part
of that 38 was the same frame segmented twice.

The comparison implied an 18fps shortfall. Measured against the real ceiling — the camera's
negotiated 30fps — the shortfall was 10fps. Nearly half the problem being investigated was a
units error. `docs/SPEC.md` §4.1 now carries a warning against this comparison.

### A precise claim from an imprecise instrument

An early hypothesis was that 20.0fps is exactly 1000/50ms, and 50ms is exactly three vsync
intervals at 60Hz — the signature of `requestAnimationFrame` quantisation.

The meter returned `stamps.length`, an **integer count** inside a one-second window. It cannot
distinguish 19.6 from 20.4, which is precisely the distinction the argument depended on. The
claim was withdrawn and the meter was rewritten to divide by the elapsed span. Tests in
`tests/fps.test.ts` now pin that it can separate 19.6 from 20.4.

*Lesson: check what the instrument can resolve before reasoning from its output.*

### An unchecked assumption underneath the whole argument

Every statement about a "frame rate ceiling" assumed a 30fps camera. Nobody had read
`track.getSettings()`. Webcams routinely drop to 15fps in low light without announcing it, and
if this one had negotiated 20fps there would have been no bug at all — the pipeline would have
been sitting exactly at its ceiling. It was 30fps, so the argument survived, but it survived
by luck rather than by verification. `readCameraSettings` now reports the negotiated width,
height and frame rate.

### requestVideoFrameCallback: the right instrument, the wrong problem

rVFC fires once per frame the video element actually presents, with no vsync quantisation, and
was a genuinely better clock than rAF-plus-a-timestamp-guard. It was also useless here:

| Clock | fps | Iteration mean |
|---|---|---|
| rAF, skip repeat frames | 20 | — |
| rAF, every tick | 27–28 | 34.8ms |
| rVFC | 20 | 50.2ms |

The pipeline needed 34.8ms against a 33.3ms budget — 1.5ms, 4% over. Every iteration overran
its frame and caught the one after. **No scheduler can recover work that does not fit in a
frame.** Better pacing cannot substitute for the work being too slow.

### A real bug that was not the bug

While looking for something "running twice", a genuine race turned up: the guard preventing a
second `start()` was set *after* two `await`s, leaving the entire model-load window unguarded.
Two clicks on "Turn on camera" would build two segmenters and two render loops against one
video stream — which would have halved throughput and looked exactly like the symptom under
investigation.

It was fixed (synchronous busy flag, plus a `runId` token so a start in flight detects it has
been superseded), and a `liveSegmenterCount()` probe was added so the question "is there more
than one of these?" is answered by a number rather than by argument. But it was **not** the
cause of the slowdown. Finding a real bug while hunting a different one is not the same as
finding the bug.

### Queue back-pressure: real, but a symptom

After the shader landed, the numbers went strange. Forcing `gl.finish()` every frame made the
pipeline appear **8× faster**:

| | iteration | inference | finish() |
|---|---|---|---|
| no sync | 13.20ms | 12.91ms | — |
| `?sync=1` | 1.56ms | 1.37ms | 0.01ms |

The proposed explanation was that `getAsUint8Array` had been implicitly draining the GPU queue
every frame; removing it let commands accumulate, and MediaPipe's next call blocked waiting —
with that block miscounted as inference.

Back-pressure was real and measurable: fences showed **15 frames in flight** and **172ms of GPU
latency**. But it was a symptom, not the cause, and one number argued against it as the
explanation: `finish()` returned in **0.01ms**. A deep queue would have made `finish()` block
for milliseconds. The GPU was already idle when asked.

The actual cause was that **the readback had been acting as an accidental throttle**. All these
runs used `?clock=unguarded`, a diagnostic clock that segments on every display tick regardless
of whether the camera produced a new frame. Pre-shader, the 25.66ms stall capped that loop at
~28 iterations/sec, coincidentally near the camera rate. Remove the stall and nothing paced the
loop, so it ran at display rate — and the display is above 60Hz, making the effect larger than
a 60Hz assumption implied.

Confirmed by counting loop iterations separately from distinct camera frames: **55.4 iterations
against 29.6 frames.** Nearly half the inference was being spent re-segmenting frames already
segmented. `?sync=1` "helped" because a stall paced the loop back toward the camera rate and so
did *less total work*.

On the guarded clock the ratio is **30.0 / 30.0** and the anomaly does not exist.

*Two lessons. A stall can be load-bearing by accident, and removing it can expose an
over-submission problem that was previously hidden. And a fix that makes things faster by
adding a stall deserves suspicion, not adoption — no fence or sync was added to the normal
path.*

### Deriving a fact that should have been observed

The mask texture's vertical orientation was determined by grepping MediaPipe's bundle for
`UNPACK_FLIP_Y_WEBGL` usage and reasoning from it. The derivation was clean and wrong: the mask
rendered upside down, painted across the chin and mouth of an upright video.

Replaced with `?flipmask=0|1` and `?flipmaskx=0|1`, settled visually in one page load, and
verified on both axes with a head-tilt test. A plausible derivation from a third party's source
is not evidence about that third party's runtime behaviour.

---

## Consequences

- **Colour measurement (D6) cannot read mask pixels back per frame.** It needs a GPU reduction,
  or sampling at a cadence far below frame rate. This is the main forward constraint and the
  reason the corrected mechanism matters more than the corrected number.
- **The mask sampler must be `NEAREST`.** Linear filtering between class 0 (background) and
  class 2 (body-skin) averages to exactly 1.0 — the hair class — so a smoothed sampler
  synthesises a rim of hair along every background/shoulder boundary. This would read as a
  segmentation failure, not a filtering bug.
- **We share a GL context with MediaPipe**, because binding the task to our canvas is what makes
  the texture usable at all. Every pass resets the state it depends on, and
  `UNPACK_FLIP_Y_WEBGL` is set per upload rather than once.
- **Context loss couples the two.** Their context is our context, so a lost context invalidates
  the segmenter's resources too. Recovery is a full teardown and restart.
- **The CPU delegate still works** but pays an upload per frame, so the delegate is surfaced in
  the diagnostics rather than hidden.
- `extractClassMask` is retained for future non-per-frame use and marked as out of the per-frame
  path, so it is not reintroduced by accident.

## Rejected alternatives

| Alternative | Why not |
|---|---|
| Reuse a caller-supplied buffer for the readback | `MPMask` exposes no copy-into-buffer variant. Not available. |
| Keep the readback, optimise the JS loop | Addresses 6% of the frame. The loop was never the problem. |
| Accept 20fps and lower the gate | 4% over budget, with a known and removable cause. |
| Fix pacing with rVFC | Cannot recover work that does not fit in a frame. |
| Ship `?sync=1` as a permanent workaround | Treats a symptom of over-submission, and the over-submission only existed on a diagnostic clock. |

## What would reopen this

A MediaPipe release exposing a copy-into-buffer readback, or evidence that the GPU→CPU sync
cost has changed materially on target hardware. Neither changes the shader decision; both would
change how strictly the "never touch the mask on the CPU" corollary needs to be enforced.
