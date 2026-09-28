/**
 * The v1 Studio styles (SPEC §8): crop fade, Long curtains and textured quiff,
 * with side part, messy medium and slick back still to be tested (level A).
 *
 * Prompts are copied verbatim from the spike (`tools/studio-spike/run.py`,
 * `STYLES` plus `KEEP`), because those exact strings are what was generated and
 * judged by eye (spike doc sections 5, 10, 11, 16). "Long curtains" is the
 * spike's original `curtains` wording, renamed to match what it produces:
 * 1.04-1.16 on the length scale, around chin length (section 10). Rewording any
 * of these is a new measurement, not a copy edit.
 *
 * EACH STYLE CARRIES ITS OWN SEED (reporter, 2026-09-27), the seed it was judged
 * on. The user cannot pick one. A prompt and its seed go together: the pipeline
 * is deterministic (spike doc section 14: the same seed reproduced bit for bit),
 * so a seed picks one image for one wording, and a changed wording makes the
 * seed's image a different one.
 */

const KEEP =
  ' Change only the hair. Keep his face, facial features, expression, skin, ears, clothes,' +
  ' background, framing and lighting exactly the same.';

export interface StudioStyle {
  readonly id: string;
  readonly label: string;
  readonly prompt: string;
  /** The seed this style was judged on. Changing the prompt invalidates it. */
  readonly seed: number;
}

/**
 * Buzz is not offered: dropped from v1 (ADR 0007). Two wordings put a point and
 * height on top the input does not have, and moved the hairline back on 9 of 10
 * front results (spike doc sections 14-15). Its prompts stay in `run.py`.
 */
export const STUDIO_STYLES: readonly StudioStyle[] = [
  {
    id: 'cropfade',
    label: 'Crop fade',
    prompt: 'Give him a short textured French crop with a skin fade on the sides.' + KEEP,
    // Judged at seed 0 on the front photo (section 5). NOT consistent across the three angles at
    // full size (2026-09-28: front short and not swept, both 3/4 swept over; SPEC §8). Ships anyway.
    seed: 0,
  },
  {
    id: 'curtains',
    label: 'Long curtains',
    prompt: 'Give him medium-length curtain hair parted in the middle, falling to his ears.' + KEEP,
    // Judged on seeds 0-5 on the front photo (section 10). Consistent across the three angles at
    // seed 0, judged at full size (2026-09-28): the first style verified that way. One seed, and
    // the spike's frames, not a set captured in the app.
    seed: 0,
  },
  {
    id: 'quiff',
    label: 'Textured quiff',
    // Q1s (section 16, `run.py` `STYLES["quiff-q1s"]`). ADR 0008: pinned to seed 4, the best of
    // six on the front photo. Q1s fails on seed 2 (an upside-down V), an accepted failure of the
    // wording that the app never shows, since it always uses seed 4. NOT consistent across the
    // three angles at seeds 4 or 0, judged on contact sheets only (SPEC §8).
    prompt:
      'Give him a textured quiff: short tapered sides, and the hair on top swept up and back at the' +
      ' front, with a matte, messy texture.' +
      KEEP,
    seed: 4,
  },
];
