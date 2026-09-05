# 0005 — No colour verdict is claimed; Mirror opens on the picker

**Decision:** D7 (final), D11 (endpoint)
**Status:** Accepted
**Date:** 2026-09-05
**Supersedes:** `0003-d7-is-unsupportable-on-these-axes.md`, which deferred the question pending
a denominator fix. ADR 0004 established there is no denominator fix to wait for.

---

## The decision

**Mirror claims nothing about the user's hair colour.** No neutrality verdict, no suggested
preset, no pre-selection, no ordering of presets by measured proximity. The mode opens on the
picker and the user chooses.

The colour measurement stays, instrumented and visible in diagnostics. It is evidence, it
drives the D9 render window, and the distributions remain worth seeing. What it stops doing is
telling anyone what colour their hair is.

---

## Why: the deciding argument

Not `d′ = 0.88`, and not the 16% false-neutral rate. Those are bad numbers, and bad numbers can
be improved.

**The error rate for the class the feature exists to detect is unmeasured, at n=1.**

D7 exists to stop the app telling a grey-haired person their hair is brown. The fixture set
contains exactly one grey-haired subject. Every error rate below is *within-session* noise
measured on that one person. Session averaging collapses within-session noise — ~80 readings
cuts the sd by √80 — so within-session error is not the binding constraint and never was. The
binding constraint is **between-subject** variance for unpigmented hair, and we have no
estimate of it, because you cannot estimate a variance from one sample.

So the honest answer to "at what error rate can this be claimed?" is not "high". It is
**unknown, for the exact case the feature was built for.**

Shipping a claim about someone's appearance with no ability to state how often it is wrong is
not acceptable. Option C is worse than option B on this axis rather than better: it converts a
known harmful error into an unquantifiable one, and an unquantifiable error rate cannot be
weighed, monitored, or improved against.

## The options, with measured error rates

Per-reading rates, normal approximation over the §4.4 distributions.

| | Option | Grey correct | Worst false claim | Verdict |
|---|---|---|---|---|
| A | Chroma threshold alone (D7 as originally written) | ≥50% by construction | **black hair read as unpigmented on 70–98% of readings** | Fails |
| B | Two axes, per reading (ADR 0002, shipped until now) | 98% | **curly-blonde read as unpigmented on ~16% of readings** | Fails |
| C | Two axes, session distribution, 2sd margin | fires | 0 observed on 5 pigmented fixtures — but see below | Fails |
| D | **Claim nothing, open on the picker** | n/a | none, by construction | **Accepted** |
| E | Order presets by measured proximity, no categorical claim | n/a | implicit, unevaluable | Rejected |

**A** fails because chroma is colourfulness and both white and black hair are achromatic. Black
measures *lower* chroma than the grey subject (0.016 against 0.017), so any threshold high
enough to catch grey catches black first. This is the ADR 0002 finding.

**B** fails on the third subject rather than the second. Adding a lightness gate (`L > 0.54`)
excludes black — false-neutral drops to 0.8% — but `curly-blonde` (chroma 0.025 ± 0.0119,
L 0.488 ± 0.0855) straddles both thresholds: `P(c < 0.028) = 0.60`, `P(L > 0.54) = 0.27`, so
~16% of readings. At the 3Hz colour cadence that is a pigmented blonde person told "little or
no pigment" several times a minute.

**C** passes on this data and cannot be trusted to. Grey clears the chroma bar by **0.0012 —
4% of the 0.028 threshold, well inside the ±0.01 run-to-run drift §4.4 records.** Its zero
false-positive rate also leans on `curly-blonde`'s *large* sd inflating `mean + 2sd` past the
line; a steadier pigmented subject at 0.022 ± 0.003 lands exactly on it. And the false-negative
rate is unestimable for the reason above. It passes partly by luck, and the luck is not
measurable.

**D** has no error rate to state because it makes no claim.

**E** is rejected for the record, because it is the tempting middle and it is not one. Ordering
by proximity is still a claim — a top-ranked swatch reads as a recommendation whatever the
copy around it says. With lightness sd between 0.02 and 0.10 across the set, the ordering
reshuffles visibly on `curly-blonde` within a single session. That is an implicit claim with
unpredictable behaviour and no way to evaluate whether it was right: D's honesty problem
without D's cleanliness.

### Discriminability, for completeness

Between the grey subject and the nearest pigmented one on chroma:

```
d′ = |0.025 − 0.017| / √((0.0049² + 0.0119²)/2) = 0.88
```

Best achievable single-reading accuracy at any operating point is `Φ(d′/2) ≈ 67%` — one in
three wrong. This is a supporting number, not the deciding one. It is fixable in principle by
aggregating readings; the n=1 problem is not.

## Why this is not a retreat from D11

D11 says the colour suggestion must always be correctable and never a silent default. **No
suggestion is the limiting case of correctable**, not an abandonment of the requirement.

The capability moves rather than disappearing. Mirror already renders the recolour live, so a
user comparing themselves against a swatch in their own reflection performs an identification
the measurement cannot match — full colour vision, their own hair, in the light they are
actually sitting in, with a correction loop that runs at the speed of looking. The measurement
was competing with that and losing.

## Consequences

- `src/colour/neutrality.ts` is deleted, along with the `neutrality` field on `ColourReading`
  and its diagnostics readout. There is no path from a measurement to a claim about the user.
- The picker opens with nothing selected. `useMirror` already initialises `targetId: null` and
  nothing auto-selects; `tests/camera/mirror.spec.ts` now locks that, because nothing else
  prevented an auto-selection being added later.
- The measurement instrumentation stays: `hairChroma`, `hairL`, the raw levels, the
  correlation and distribution tooling. All of it is evidence for these ADRs and all of it
  still feeds D9's render window.
- **D9 is unblocked.** It never depended on the verdict, only on the window, and ADR 0004
  settled that the window is as stable as it is going to get.

## Rejected alternatives

| Alternative | Why not |
|---|---|
| Ship B with softer copy | The copy is not the problem. "Possibly grey" delivered to a blonde person 16% of the time is still a wrong statement about their appearance, and hedged copy makes the error rate harder to notice, not smaller. |
| Ship C and widen the fixture set later | C's safety is unmeasurable now. Shipping first and measuring later inverts the order that produced every correct result in this project. |
| Ship E as a compromise | Rejected above: implicit claim, unstable ordering, unevaluable. |
| Keep the verdict behind a dev flag | The flag would rot against a measurement nobody is checking, and a diagnostic that reads as a verdict is how ADR 0002 came to look validated. The distributions are the diagnostic. |
| Drop the colour measurement entirely | It is correct within its scope (ADR 0004), it drives D9, and it is the evidence base. The measurement was never the problem — the claim built on it was. |

## What would reopen this

Not a better threshold. There is no gap to place one in on these axes, and the axes are not the
limiting factor anyway.

1. **Multiple grey-haired and white-haired subjects.** Enough to estimate between-subject
   variance rather than within-session noise — the missing quantity, and the one that decides
   whether any threshold generalises. Three or four is a start; one is what we have.
2. **A between-subject variance estimate, stated as such.** Session-averaged readings from each
   subject, then the spread *across* subjects. Within-session distributions like §4.4 do not
   answer this question and should not be presented as if they do.
3. Only then, a discriminability figure computed on that spread. If `d′` on between-subject
   variance is genuinely large, this is worth revisiting. If it is not, D stands permanently
   and that is a fine outcome.

`bald` and the additional unpigmented subjects are the same fixture gap, tracked in §8 and in
`tests/fixtures/camera/fixtures.md`.

## The general point

This is the second time a feature designed to prevent a confident wrong answer produced one,
each time aimed at a group invisible until another subject existed (ADR 0002, then ADR 0003).
The pattern is not bad luck. It is what happens when a claim's error rate is estimated on the
variation that happened to be in the fixture set rather than the variation the claim will meet.

**A claim you cannot state an error rate for is not a conservative claim. It is an
unmeasured one.** Hedged copy makes it less legible, not less wrong.
