# 0003 — D7 is unsupportable on these axes

**Decision:** D7
**Status:** Accepted. Supersedes ADR 0002.
**Date:** 2026-09-05
**Supersedes:** `0002-neutrality-is-two-dimensional.md`

---

## The decision

Neutrality detection as specified — a threshold on measured colour separating unpigmented
hair from pigmented hair — **is not supported by the measurements.** Neither chroma, nor
lightness, nor the two combined separate the subjects in the fixture set once each subject's
own distribution is taken into account.

This is not a threshold to tune. No threshold exists on these axes, because the distributions
overlap.

The forward path is to fix the measurement before designing any verdict: the instability
traces to D6's denominator, and re-measuring on a stable denominator has to come first. What
D7 can honestly claim is deferred until then, and the answer may be nothing.

---

## What ADR 0002 got wrong, and why

ADR 0002 corrected a real defect: chroma alone would have reported black hair as grey. The
fix — requiring achromatic **and** light — was sound reasoning applied to numbers that were
wrong.

It was validated against a table of **single readings sampled 3 seconds into each clip**:

| Fixture | Chroma (point estimate) | Chroma (distribution) |
|---|---|---|
| `thick-straight-dark` (black) | 0.017 | **0.016** sd 0.0019, [0.011, 0.020] |
| `thin-receding-grey` | 0.021 | **0.017** sd 0.0049, [0.009, 0.025] |

The 0.004 gap that the two-axis fix was built to explain **does not exist**. Black and grey
have the same chroma distribution. The apparent difference was which moment of each clip got
sampled.

### The part worth dwelling on

This is the same class of error the `camera-testing` skill had already recorded twice, and
which a third entry was added for *in the same week*: a measurement whose window is shorter
than the variation of the thing being measured. The landmarker investigation was caught by
re-running one configuration and seeing 0.36 and 0.72.

The fixture colour table was never re-run that way. It was produced before that lesson, used
to justify ADR 0002, and then carried forward unchallenged — partly because the ADR built on
it was correct in its *reasoning*, which made it look validated. **A fix aimed at exactly
this class of error did not prompt a re-check of the numbers that motivated it.**

The general lesson, now in the skill: when a measurement trap is found, re-check every
existing number produced by the same instrument, not only the one that exposed it.

## What the distributions show

Measured over 14 seconds — two loops of the longest clip — at 6Hz, ~80 readings per fixture.
Full table in `docs/SPEC.md` §4.4.

| Fixture | Chroma mean ± sd | Chroma range | Lightness mean ± sd | Lightness range |
|---|---|---|---|---|
| `thick-straight-dark` | 0.016 ± 0.0019 | [0.011, 0.020] | 0.477 ± 0.0264 | [0.435, 0.511] |
| `thin-receding-grey` | 0.017 ± 0.0049 | [0.009, 0.025] | 0.591 ± 0.0183 | [0.562, 0.621] |
| `dark-blonde` | 0.043 ± 0.0108 | [0.024, 0.058] | 0.330 ± 0.0410 | [0.279, 0.399] |
| `blonde` | 0.064 ± 0.0041 | [0.057, 0.073] | 0.595 ± 0.0522 | [0.515, 0.676] |
| `curly-blonde` | 0.025 ± 0.0119 | [0.011, 0.057] | 0.488 ± 0.0855 | [0.319, 0.624] |
| `long-brown` | 0.049 ± 0.0073 | [0.032, 0.062] | 0.480 ± 0.0750 | [0.385, 0.712] |

Three separate failures, any one of which is fatal:

1. **Chroma does not separate grey from black.** 0.017 against 0.016, ranges overlapping.
   This was the entire basis of the original D7.
2. **Lightness does not separate grey from blonde.** 0.591 against 0.595 — closer than chroma
   was.
3. **`curly-blonde` overlaps grey on both axes at once.** Chroma [0.011, 0.057] against
   grey's [0.009, 0.025]; lightness [0.319, 0.624] against [0.562, 0.621]. A pigmented blonde
   subject can satisfy every neutral condition simultaneously, so the two-axis test fails in
   the same way the one-axis test did.

Lightness does separate grey from black cleanly — [0.562, 0.621] against [0.435, 0.511] —
which is the one part of ADR 0002 that survives. It is not sufficient on its own.

## The mechanism: D6's denominator is injecting the variance

The more useful finding, and the reason this is fixable rather than merely disappointing.

**It is not sampling noise.** Each reading is a median over ~1000 samples. The spread *across
samples within one gather* gives a standard error of `within_sd / sqrt(n)`, around
0.0003–0.0006. The observed between-gather sd is 0.0019–0.0119 — **6 to 21 times larger**.
Which pixels happen to land on hair does not explain the movement.

**It is not cancelled illuminant drift either.** If auto-exposure were moving and D6 were
cancelling it, the normalised reading would be steadier than the raw one. The opposite holds,
on every fixture:

| Fixture | Raw hair level sd | Normalised lightness sd |
|---|---|---|
| `thick-straight-dark` | 0.0233 | 0.0264 |
| `thin-receding-grey` | 0.0119 | 0.0183 |
| `dark-blonde` | 0.0251 | 0.0410 |
| `blonde` | 0.0427 | 0.0522 |
| `curly-blonde` | 0.0375 | **0.0855** |
| `long-brown` | 0.0467 | 0.0750 |

Normalising makes the measurement **more** variable every time. Dividing by a reference that
is itself moving injects the reference's variance into the result, and that is what is
happening: skin lightness sd runs 0.0091–0.0649 across the set.

**And it is worst exactly where face detection is worst.** The two fixtures with the largest
normalised variance, `curly-blonde` (0.0855) and `long-brown` (0.0750), are the two where the
landmarker finds a face on only 46–71% of calls (§4.3). The skin sampling region is defined by
the face oval, so a stale or missing face means the reference is gathered from the wrong place.

The causal chain is complete:

> face detection unreliable on long hair → skin region stale or wrong → skin reference
> wanders → normalised hair colour wanders → no threshold can separate the subjects.

## Consequences

- **D7 claims nothing until the denominator is fixed.** The code still emits the ADR 0002
  verdict so the diagnostics stay readable; it is marked unsupportable at the definition and
  must not be shown to a user as a confident statement.
- **The class-3 denominator in §8 is no longer a nice-to-have.** It was filed as an idea for
  removing a landmarker dependency. It is now the blocking fix for D6's stability, and
  therefore for D7 existing at all.
- **Re-measure before redesigning.** The separation question may look different on a stable
  denominator. Designing a verdict against these numbers would be designing against known
  contamination.
- **"We cannot reliably tell you your hair colour — pick one" is a valid product answer.** D11
  already requires the suggestion be correctable. Removing the suggestion entirely is a
  smaller step from there than it looks, and better than a confident wrong one.
- **Every colour threshold in the repo is suspect**, not only D7's. They were all set from the
  same point-estimate table.

## Rejected alternatives

| Alternative | Why not |
|---|---|
| Tune the thresholds against the distributions | There is no gap to place a threshold in. Grey and black share a chroma distribution; grey and curly blonde overlap on both axes. |
| Require a margin of N standard deviations before reporting a verdict | Implemented, and it does work on this data — but it is a verdict designed against numbers with a known defect in the denominator. Reverted unshipped, pending the fix. |
| Add a third axis | No candidate axis has been measured. Choosing one by intuition is how the first two got here. |
| Report the verdict but weaken the wording | The failure is that the verdict is wrong, not that it is worded too strongly. |
| Accept it and ship | The error lands on people with grey hair and people with black hair. That asymmetry is the reason D7 exists. |

## What would reopen this

The denominator fix. If class-3 face-skin gives a stable reference, the distributions must be
re-measured from scratch — every number in this ADR measures a contaminated signal, and the
separation between subjects may turn out larger, smaller, or differently shaped once the
reference stops moving.

Also, and independently: more grey-haired and white-haired subjects. One remains one however
good the denominator gets.
