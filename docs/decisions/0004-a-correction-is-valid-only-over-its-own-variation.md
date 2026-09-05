# 0004 — A correction is valid only over the variation it was derived from

**Decision:** D6 (scope), and a general rule for the project
**Status:** Accepted
**Date:** 2026-09-05
**Amends:** D6 in `docs/SPEC.md` §5 — the decision stands, its scope is now stated

---

## The decision

D6 is correct and stays. Its scope is **between-condition** correction: cancelling an
illuminant that differs between one capture and another. That is the variation it was derived
from and the variation it removes.

It does **not** stabilise a reading within a single capture, and cannot. Applying it there and
then measuring it there is how it came to look broken.

**The general rule, which is the part worth reusing:** a correction is only valid over the
variation it was derived from. State that variation when the correction is recorded, because
without it the correction will eventually be applied — and judged — outside its range, and
neither the application nor the judgement will look obviously wrong.

---

## What happened

D6 was derived from a between-condition observation. `docs/SPEC.md` §4, from Spike 2:

- A dark-haired and a grey-haired subject, in different sessions, converged on `#96796d` and
  `#97796d`.
- The same person against a different background produced materially different clusters.

Both are *between-condition* variation: different rooms, different illuminants, different
sessions. Dividing by skin cancels a gain shared by hair and face, and across those conditions
the gain genuinely is shared. D6 fixes that, exactly as intended, and
`tests/colour.test.ts` demonstrates the cancellation is algebraically exact.

ADR 0003 then measured D7's instability **within** single clips and traced it to the D6
denominator, on the evidence that normalised lightness was more variable than raw on every
fixture. The diagnosis was correct as far as it went. The conclusion drawn from it — that the
denominator was defective and needed replacing — was not.

## Why it could not have helped within a clip

For a ratio, the normalised variance is

```
Var(log h − log s) = Var(log h) + Var(log s) − 2·r·σ_h·σ_s
```

so normalising reduces variance only when

```
r > σ_s / (2·σ_h)
```

It is not enough for the two to share *a* factor. They have to *co-vary over the variation
being measured*. Within a clip the illuminant is fixed; what varies is pose and shading, and
that is independent between the hair and the face. Two independent variances add.

Measured within-clip correlation between raw hair and raw skin level, ~80 readings per
fixture:

| Fixture | r | σ_s/(2σ_h) | Predicted | Observed (raw → normalised sd) |
|---|---|---|---|---|
| `long-brown` | 0.650 | 0.145 | helps | 0.0493 → 0.0359 ✓ |
| `thick-straight-dark` | 0.450 | 0.202 | helps | 0.0245 → 0.0237 ✓ |
| `thin-receding-grey` | 0.323 | 0.374 | hurts | 0.0187 → 0.0206 ✓ |
| `blonde` | 0.255 | 0.175 | helps | 0.0408 → 0.0486 ✗ |
| `dark-blonde` | 0.049 | 0.167 | hurts | 0.0314 → 0.0398 ✓ |
| `curly-blonde` | −0.102 | 0.758 | hurts badly | 0.0401 → 0.0984 ✓ |

The criterion predicts the direction on **five of six**. It helps where hair and skin move
together and hurts where they do not, which is what the algebra says it must do.

Correlation is not near zero — it is weak (mean ≈ 0.27) and, more importantly, **variable**.
That is the fatal property: a correction whose benefit swings between +27% and −145% depending
on the subject cannot be relied on for within-clip stability whatever its average.

## What this rules out

Three fixes were built and measured against the wrong premise. All are recorded because each
looked like the obvious next step:

- **Replacing the denominator with class 3 area.** Measured (§4.4, §8): 2–2.5× more stable on
  four fixtures, 2–4× worse on the two long-hair ones, where hair over the face leaves almost
  no visible skin — `curly-blonde` face-skin is 1,946px against 19,047px² of face polygon.
- **Removing the landmark bound from the skin gather.** Frame-wide sampling starved the grid:
  ~200 valid samples against ~1400. Adding class 3's own bounding box and D8's adaptive grid
  restored the count to ~1000 and left stability unchanged. Neither flipped the sign anywhere.
- **Smoothing the reference.** This one *does* help — normalised sd fell 18% on grey, 15% on
  blonde, 20% on curly-blonde — but the algebra bounds it: smoothing drives σ_s toward zero,
  which makes normalisation **variance-neutral at best, never variance-reducing**. Measured
  values approached raw and never crossed it, exactly as predicted.

Smoothing is worth keeping on that basis alone — variance-neutral beats variance-adding — but
it is a tidy-up and must not be described as a fix.

## Consequences

- **D6 keeps its scope written down.** It cancels between-condition illuminant. It makes no
  claim about within-capture stability.
- **Within-clip stability has to come from somewhere else.** If a steady reading is wanted,
  the thing to smooth is the *reading*, not the reference — the same argument D4 already makes
  for the mask, applied to colour.
- **ADR 0003's diagnosis is amended, not withdrawn.** D7 is still unsupportable and the
  distributions still overlap. What changes is the cause: not a defective denominator, but a
  correction being asked for something it was never built to do.
- **Every other correction in this project needs its range stated.** D2 normalises coverage
  against face area to cancel camera distance — derived from a 4× spread over distance, so it
  is valid over distance and says nothing about, for instance, head rotation. D4's smoothing
  is scaled by mask size, derived from two subjects at the ends of that range. Neither has its
  range recorded. Both should.

## Rejected alternatives

| Alternative | Why not |
|---|---|
| Drop D6 | It fixes a real, measured, between-condition failure. Removing it reinstates the `#96796d` convergence. |
| Keep D6 and keep expecting within-clip stability from it | The algebra says it cannot deliver that, and six fixtures agree. |
| Replace the denominator | Measured. Better on easy cases, worse on the hard ones, and it addresses the wrong term. |
| Rely on reference smoothing as the fix | Bounded at variance-neutral. Worth having, not worth calling a fix. |
| Treat this as a D7 problem only | The scope omission is general. D2 and D4 have the same gap and have not been challenged yet. |

## What would reopen this

A capture where the illuminant genuinely varies *within* the clip — someone turning towards a
window, a cloud passing. There, hair and skin should co-vary strongly and D6 should reduce
variance within a single capture. No fixture in the set has that, so the prediction is
untested. It is the one case where within-clip and between-condition variation coincide, and
it would be worth shooting deliberately.
