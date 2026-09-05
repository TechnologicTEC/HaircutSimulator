# 0002 — Neutrality is two-dimensional

**Decision:** D7
**Status:** Accepted, and amended in the course of implementing it
**Date:** 2026-09-05
**Supersedes:** the original D7 rationale in `docs/SPEC.md` §5

---

## The decision

Hair is reported as unpigmented — grey or white — only when the normalised measurement is
**achromatic AND light**. Chroma alone is not sufficient. The verdict has three outcomes,
not two: `neutral`, `uncertain`, `chromatic`.

The intent of D7 is unchanged: never emit a confident colour for hair that has none. The
test it prescribed turned out to fail in the same way it was written to prevent, against a
different group of people, and that is why this ADR exists rather than a one-line amendment.

---

## Context: what D7 originally claimed

Spike 2 measured a grey-haired subject whose every cluster came back warm, reported as a
brown hex, and concluded:

> **D7** — Neutrality is detected and reported explicitly.
> After normalisation, chroma below threshold reports "grey / white / unpigmented". Emitting
> `#553f33` for grey hair is a confident wrong answer, not a near miss.

The implied model is a one-dimensional scale: pigment produces chroma, so little chroma means
little pigment. Put a threshold on it. That model is intuitive, it matches the observed
failure, and it is wrong in a way that a single grey-haired subject could not reveal.

The spike had one grey-haired subject and one dark-haired subject, and it never got as far as
a working threshold — the whole point of §4 is that the measurement was contaminated before
any threshold could be applied. So the rule was written from the failure it needed to prevent
rather than from a distribution of measurements. There was no data that could have contradicted
it.

## What was measured

Six fixtures, in the app, 640×480, GPU delegate, colour at 3Hz, sampled 3s into each clip.
Chroma and lightness are **after** the D6 normalisation against face-skin, in OKLab. Full
table in `docs/SPEC.md` §4.2.

| Fixture | Chroma | Lightness |
|---|---|---|
| `thick-straight-dark` (black) | **0.017** | 0.489 |
| `thin-receding-grey` | **0.021** | 0.572 |
| `dark-blonde` | 0.026 | 0.286 |
| `curly-blonde` | 0.050 | 0.615 |
| `long-brown` | 0.050 | 0.478 |
| `blonde` | 0.060 | 0.539 |

**Black hair has the lowest chroma in the set.** Lower than the grey-haired subject, by 0.004.

Run-to-run variation on the same fixture is roughly ±0.01, because the head moves and the
sampling instant differs. So the black-to-grey separation is a quarter of the noise, and the
grey-to-nearest-pigmented separation — 0.005, grey 0.021 to dark blonde 0.026 — is half of it.

## Why chroma alone cannot work

Order the set by chroma and the grey subject is **second**. Any threshold placed above grey,
so that grey reports neutral, is also above black. The rule as specified would tell someone
with black hair that their hair is grey, white or unpigmented.

That is the same class of failure D7 was written to prevent — a confident wrong answer about
whether someone has pigment in their hair — delivered to a different person. It would have
shipped, because the fixture that exposes it is the *baseline*, the clip everything else is
read against, and nobody had ever asked it this particular question.

The cause is not a measurement defect. It is what chroma is:

> Chroma is colourfulness. White hair and black hair are both achromatic.

Neither has a hue to report. They differ in **lightness**, which is a separate axis and was
not being consulted. A one-dimensional test on a two-dimensional quantity cannot separate
them, however the threshold is tuned, and no improvement to the measurement changes that —
the two cases genuinely coincide on the axis being measured.

Lightness alone fails symmetrically: grey reads 0.572 and blonde reads 0.539, 0.033 apart,
and blonde is pigmented. Light hair is not the same as unpigmented hair either.

## The fix

Unpigmented requires both halves:

```
neutral    chroma < 0.028  AND  lightness > 0.54
chromatic  chroma > 0.040  OR   lightness < 0.45
uncertain  everything else
```

Applied to the set: grey reports **neutral**, four fixtures report **chromatic**, and black
reports **uncertain** with the specific wording *"very dark with little colour — could be
black or unpigmented"*.

Black landing in `uncertain` is the correct outcome, not a miss. The measurement genuinely
cannot distinguish very dark pigmented hair from unpigmented hair on the evidence available;
saying so is the honest result, and it is what D11 needs in order to present a question
rather than a statement.

### Why three outcomes rather than a better boundary

The band is wide because the evidence is thin, and each of these is independent:

- **The grey side is n=1.** One grey-haired subject. A threshold calibrated on one person is
  a threshold calibrated on that person.
- **The gap is inside the noise.** 0.005 between grey and the nearest pigmented fixture,
  against ±0.01 run-to-run on the same clip.
- **D6 leaves a residual correlated with skin tone.** Cancelling the illuminant requires
  re-imposing a canonical skin, and what survives is the subject's skin divided into that
  canonical value (see `src/colour/lms.ts`). Part of it lands in chroma — the quantity being
  thresholded — and it is larger the further a subject's skin is from the reference.
- **The darkest fixture is also the backlit one.** `thick-straight-dark` is noted in
  `fixtures.md` as backlit, so the lowest chroma in the set was measured under the least
  favourable lighting in it.

A narrow band would encode a confidence none of that supports. The width *is* the finding.

---

## False starts

Recorded because the route matters, and because each of these looked right at the time.

### The re-scaling that undid the cancellation

The first `normaliseAgainstSkin` divided by skin in LMS — correct — and then multiplied the
ratio by the reference's own luminance to put the result back on a readable scale. But the
reference is the *illuminated* skin, so that multiplier carried the illuminant back in. The
division cancelled `k` and the very next line reintroduced it.

Caught immediately by a unit test asserting exact equality under three different illuminants,
which failed at the tenth decimal. The fix is a **constant** canonical value, not one derived
from the measurement. *A cancellation is only worth as much as what you do next with the
result.*

### Cancelling the illuminant is not the same as choosing a white point

With the ratio fixed, a genuinely neutral grey came back strongly blue. Dividing by skin
removes the illuminant, but it also divides out **skin's own colour**, so everything is
reported relative to a warm reference and neutral lands on its complement.

This is not a detail: with it unfixed, D7 would never have fired on anything, because nothing
achromatic could reach a low chroma. The fix is to multiply by a canonical skin value, which
re-imposes a reference skin colour in place of the subject's — and that is exactly where the
skin-tone-correlated residual documented above comes from. *The two purposes were conflated:
skin is being used as an illuminant probe, not as a white point.*

### Thresholds set from two fixtures

The first thresholds — `chroma < 0.02` neutral, `> 0.045` chromatic — were written after
measuring two clips, on the reasoning that the grey fixture and one pigmented fixture bracket
the interesting range. On those two it looked fine.

Running the full set put the grey fixture at 0.021, i.e. **`uncertain`** — the one case D7
exists for, failing to report. And it put black below grey, which is the finding above. Two
points cannot show you an ordering problem in six. *A threshold measured on a subset of the
fixtures is a threshold measured on nothing.*

### An audit that read all zeros, and nearly got believed

The face-skin audit — does class 3 include lips, eyes and brows? — came back with **zero**
samples in every facial feature on the first run. The obvious reading is that the segmenter
excludes them and no exclusion is needed.

It was wrong. `faceMap` was null at fit time, so every sample fell through the
`map === null` branch and was counted as clean. The samples had been *gathered* against a
valid face; the miss happened between gather and interpretation.

What separated the two explanations was adding a **control**: count slots that land inside a
feature box regardless of whether the segmenter called them skin. Zero of those means broken
geometry; a few hundred of those with zero classed as skin means genuine exclusion. It
measured 219–443 slots, essentially all classed face-skin — the class **does** include lips,
eyes and brows, and the exclusion is necessary.

*A zero is not a measurement until you have shown the instrument can produce a non-zero.*

This also produced the underlying fix: sample sets now carry the face geometry they were
gathered against, so a landmark miss cannot silently change how a reading is interpreted.

---

## Consequences

- **D11 has three states to present, not two.** "Uncertain" needs copy that asks rather than
  asserts. A binary UI cannot express the most common outcome for dark hair.
- **D9 must not depend on the neutrality verdict.** Recolour sets chroma from the target and
  takes lightness per-pixel from the frame, so it works identically whatever D7 concluded.
  A recolour path that branched on the verdict would inherit its uncertainty.
- **D10's gate and D7's verdict are different questions.** Too few samples to measure is not
  the same as measured and achromatic. Sparse hair reports `insufficient` and routes to
  Studio; black hair reports `uncertain` and stays in Mirror.
- **The thresholds are provisional and marked so in three places** — the constants, the ADR,
  and `docs/SPEC.md` §8. They are calibration, not architecture.
- **The fixture set now gates a user-visible claim.** Two verdicts are pinned in `test:cam`:
  grey must read neutral, dark-blonde must read chromatic. The other four are deliberately
  unasserted because their values sit within noise of a boundary.

## Rejected alternatives

| Alternative | Why not |
|---|---|
| Tune the chroma threshold lower to exclude black | Black is *below* grey by 0.004, a quarter of run-to-run noise. There is no threshold that separates them, tuned or otherwise. |
| Threshold on lightness alone | Grey 0.572 against blonde 0.539. Light is not the same as unpigmented. |
| Use hue instead of chroma | Hue is undefined as chroma approaches zero, which is the entire region of interest. Worse conditioned, not better. |
| Keep a binary verdict, accept the error rate | The error is not random. It falls on people with black hair and on people whose skin is far from the canonical reference — the same asymmetry D7 was written to prevent. |
| Report absolute chroma without normalisation | That is the spike's original failure, recorded in §4: two different subjects converged on `#96796d` / `#97796d`. |
| Raise k, or cluster differently | Both cases are achromatic in every cluster. More clusters describe the same two coincident points more precisely. |
| Skip detection, always ask the user | D11 already makes the answer correctable. Detection is the feature; declining to attempt it is not a threshold decision. |

## What would reopen this

More grey-haired and white-haired subjects — the single largest weakness, and the one that
would move the neutral boundary. A very dark-haired subject under neutral rather than backlit
lighting, to separate "black hair is achromatic" from "this clip is backlit". And any
measurement that separates illuminant from camera processing, which would bound the D6
residual and say how much of the uncertain band is measurement error rather than genuine
ambiguity.

None of those change the two-axis structure. All of them would change where the lines sit.
