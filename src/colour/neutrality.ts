/**
 * D7 — is this hair unpigmented (grey/white), or is it coloured?
 *
 * The failure this prevents is specific and recorded: every cluster on the
 * grey-haired subject in SPEC section 4 came back warm, and the reported colour
 * was a brown hex. Not a near miss — a confident wrong answer, delivered to the
 * one person in the sample whose hair was unpigmented.
 *
 * ---
 *
 * CHROMA ALONE IS NOT ENOUGH, and the fixtures say so.
 *
 * D7 as originally written thresholds on chroma: below it, report grey. Measured
 * across the six fixtures (SPEC section 4.2), normalised chroma comes out:
 *
 *     black 0.017 < grey 0.023 < dark blonde 0.037
 *      < curly blonde 0.041 < long brown 0.052 < blonde 0.061
 *
 * Black hair has the LOWEST chroma of the set — below the grey-haired subject.
 * So any chroma threshold low enough to exclude pigmented hair, but high enough
 * to catch grey, catches black hair first. The rule as specified would tell
 * someone with black hair that it is grey, white or unpigmented: the same class
 * of confident wrong answer, aimed at a different person.
 *
 * The reason is physical rather than a measurement defect. Chroma is
 * colourfulness, and white hair and black hair are both achromatic. What
 * separates them is lightness. So the test is two-dimensional: unpigmented hair
 * is achromatic AND light. Neither half is sufficient — blonde is light and
 * pigmented (chroma 0.061, L 0.572), black is achromatic and dark.
 *
 * ---
 *
 * The verdict is three-way, which is a response to how thin the evidence is:
 *
 *   - The thresholds are calibrated on six clips, of which exactly one has grey
 *     hair. One grey-haired person is not a basis for a confident boundary.
 *   - D6's normalisation leaves a residual proportional to how far the
 *     subject's skin is from the canonical reference (see lms.ts). Part of that
 *     lands in chroma, which is being thresholded, and it is correlated with
 *     skin tone.
 *   - The darkest fixture is also the backlit one, so the low chroma of black
 *     hair here is measured under the least favourable lighting in the set.
 *
 * Near the boundary the honest output is "not sure", which D11 presents as a
 * question rather than a statement.
 *
 * Full reasoning and the false starts: docs/decisions/0002-neutrality-is-two-dimensional.md
 */

export type Neutrality = 'neutral' | 'uncertain' | 'chromatic';

export interface NeutralityVerdict {
  readonly verdict: Neutrality;
  readonly chroma: number;
  readonly lightness: number;
  /** Copy for the user, per D11 — always correctable, never a silent default. */
  readonly description: string;
}

/**
 * PROVISIONAL. Measured from six subjects, one of them grey-haired.
 *
 * The table these come from is in docs/SPEC.md section 4.2. Widening the
 * fixture set is expected to move them; the bands are deliberately generous
 * because a tight band would imply a confidence six clips cannot support.
 */
export const NEUTRAL_CHROMA_BELOW = 0.028;
export const NEUTRAL_LIGHTNESS_ABOVE = 0.54;
export const CHROMATIC_CHROMA_ABOVE = 0.04;
export const CHROMATIC_LIGHTNESS_BELOW = 0.45;

export function neutralityOf(chroma: number, lightness: number): NeutralityVerdict {
  const base = { chroma, lightness };

  // Unpigmented: achromatic AND light. Both halves required.
  if (chroma < NEUTRAL_CHROMA_BELOW && lightness > NEUTRAL_LIGHTNESS_ABOVE) {
    return { ...base, verdict: 'neutral', description: 'grey / white — little or no pigment' };
  }

  // Clearly coloured, either because there is chroma to see or because the hair
  // is too dark for a grey reading to be plausible.
  if (chroma > CHROMATIC_CHROMA_ABOVE || lightness < CHROMATIC_LIGHTNESS_BELOW) {
    return { ...base, verdict: 'chromatic', description: 'pigmented' };
  }

  // Achromatic but not light: black and very dark brown live here, and chroma
  // genuinely cannot tell them from unpigmented hair. Saying which is the one
  // thing this must not do.
  if (chroma < NEUTRAL_CHROMA_BELOW) {
    return {
      ...base,
      verdict: 'uncertain',
      description: 'very dark with little colour — could be black or unpigmented',
    };
  }

  return {
    ...base,
    verdict: 'uncertain',
    description: 'between grey and pigmented — not confident either way',
  };
}
