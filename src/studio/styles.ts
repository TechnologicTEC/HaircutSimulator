/**
 * The v1 Studio styles (SPEC §8): crop fade and Long curtains, with textured
 * quiff, side part, messy medium and slick back to be tested (level A).
 *
 * Prompts are copied verbatim from the spike (`tools/studio-spike/run.py`,
 * `STYLES` plus `KEEP`), because those exact strings are what was generated and
 * judged by eye (spike doc sections 5, 10, 11). "Long curtains" is the spike's
 * original `curtains` wording, renamed to match what it produces: 1.04-1.16 on
 * the length scale, around chin length (section 10). Rewording any of these is
 * a new measurement, not a copy edit.
 */

const KEEP =
  ' Change only the hair. Keep his face, facial features, expression, skin, ears, clothes,' +
  ' background, framing and lighting exactly the same.';

export interface StudioStyle {
  readonly id: string;
  readonly label: string;
  readonly prompt: string;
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
  },
  {
    id: 'curtains',
    label: 'Long curtains',
    prompt: 'Give him medium-length curtain hair parted in the middle, falling to his ears.' + KEEP,
  },
];

/**
 * Seed 0 for every image. The three-angle consistency judgement (spike doc
 * section 11) was made at seed 0 on all three angles; no other seed has been
 * judged across angles, and the user cannot pick one.
 */
export const STUDIO_SEED = 0;
