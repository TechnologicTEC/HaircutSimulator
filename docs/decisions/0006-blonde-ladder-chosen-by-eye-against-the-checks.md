# 0006 — The blonde end of the ladder is chosen by eye, against the measured checks

**Decision:** D9 (preset envelopes)
**Status:** Accepted
**Date:** 2026-09-19
**Relates to:** `0004-a-correction-is-valid-only-over-its-own-variation.md`, whose pattern this
decision knowingly repeats. SPEC §8 has the measurements.

---

## The decision

Made by the reporter on their own head, by eye:

1. **The 0.356 preset is relabelled "Blonde".** Values unchanged: 0.356–0.71, hue 56→70°, peak
   chroma 0.050. It was "Dark blonde" at the end of SPEC §8 step 4.
2. **The previous blonde (0.506–0.86) is removed.** It was judged too light in use.
3. **Dark blonde is a new preset at 0.274–0.628** (candidate A of three levels between auburn
   and the new blonde). Width 0.354 (the anchor), peak chroma 0.043 (the `dark-blonde`
   fixture's measured mean), lowlight 0.62 × peak, travel 14°. Base and interior hues and the
   highlight chroma are inherited from the preset it was split from, not anchored.

No other preset changed.

This was tried once the same day and reversed on the measurements below. It is now taken
anyway, **as a decision on the eye judgement, with the measured checks recorded as failing**.

---

## The consequences, written out

**Blonde does not lighten dark hair.** Under the lightening-promise test
(`tests/ramp.test.ts`, grouped by recorded shade, 13 codes read as different), the weakest
strand of black hair (`thick-straight-dark`) reads **−5 codes**, that is, darker than it went
in, and of brown (`long-brown`) **+8**, short of 13.

**Blonde renders blonde hair darker.** On the `blonde` fixture the most darkened strand reads
**16 codes darker**, against the 7 that read alike. Not in the reporter's list of consequences;
found when the tests ran.

**Dark blonde A darkens dark hair:** **−28 codes** on black, **−11** on brown. Not asserted: the
test's dark-hair promise covers presets on the blonde rung or lighter. It lightens the
`dark-blonde` fixture by at least 14 codes.

**Blonde's peak chroma is 0.04985 on the 64-entry ramp**, under the 0.05 the "blonde on black"
pigment check asks for.

**These presets lift the reporter's hair 1.5–3x more than they lift others.** The reporter's
window (low edge 0.249 on the static clip) sits below `long-brown`'s (0.316) although the
reporter's hair is lighter. That is lighting and camera, not pigment, and the ramp maps each
head's own window onto the envelope, so a low window is lifted further. The judgement "too
light" was made in that condition. Applying it to the whole ladder is the ADR 0004 pattern: a
correction from one head, applied beyond the variation it came from. It is accepted knowingly,
not overlooked.

**The window/lift investigation is deferred and still open** (SPEC §8: lift depends on the
window, so the same preset reads much brighter on some heads than others). No fix is proposed.

---

## How the tests carry it

The 13/7 thresholds and the grouping by recorded shade are unchanged. Each failing cell is an
**accepted exception** in `tests/ramp.test.ts`, with its measured number, this reason and this
date:

| Cell | Reads | Threshold |
|---|---|---|
| blonde on `thick-straight-dark` (black) | −5 codes | ≥ 13 |
| blonde on `long-brown` (brown) | +8 codes | ≥ 13 |
| blonde on `blonde` (blonde) | 16 codes darker | ≤ 7 |
| blonde peak ramp chroma | 0.04985 | > 0.05 |

Each is two tests: `it.fails` on the unchanged threshold, which goes red if the cell starts
passing (so the exception cannot outlive its reason), and a pin on the exact number, which goes
red if it drifts. A further test fails if an exception names a cell that no longer exists.
Revisiting this decision means deleting those entries, not moving a threshold.
