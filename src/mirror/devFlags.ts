import { DEFAULT_CLOCK } from '../vision/frameSource';
import type { FrameClock } from '../vision/frameSource';

/**
 * Diagnostic switches, read from the query string so a comparison is a reload
 * rather than an edit-and-revert.
 *
 *   ?clock=guarded|unguarded|video   what drives the loop; see frameSource.ts
 *   ?overlay=off                     composite the camera frame without the mask
 *   ?feather=N                       feather radius in mask pixels (D3)
 *   ?sync=1                          finish() after compositing, timed as its
 *                                    own phase, so queued GPU work is
 *                                    attributed to the frame that caused it
 *   ?flipmask=0|1                    mirror the mask vertically
 *   ?flipmaskx=0|1                   mirror the mask horizontally
 *
 * The two flip flags exist because MediaPipe's mask orientation was derived by
 * reading their bundle and the derivation was wrong. Defaults below are the
 * corrected orientation; the flags are what makes the correction checkable in
 * one page load instead of another round of argument.
 */
export interface DevFlags {
  clock: FrameClock;
  overlay: boolean;
  featherRadius: number;
  sync: boolean;
  flipMaskY: boolean;
  flipMaskX: boolean;
}

/** D3 makes feathering mandatory. This is the default amount, not whether to do it. */
export const DEFAULT_FEATHER_RADIUS = 3;
const MAX_FEATHER_RADIUS = 32; // matches MAX_RADIUS in the feather shaders

/**
 * Vertical flip defaults ON: with no flip the mask landed on the chin and
 * mouth while the video was upright, so the mask texture is the opposite
 * orientation to the assumption. Horizontal defaults OFF — untested, which is
 * exactly why ?flipmaskx exists.
 */
const DEFAULT_FLIP_MASK_Y = true;
const DEFAULT_FLIP_MASK_X = false;

function readBooleanFlag(raw: string | null, fallback: boolean): boolean {
  if (raw === '1' || raw === 'true') return true;
  if (raw === '0' || raw === 'false') return false;
  return fallback;
}

export function readDevFlags(search: string): DevFlags {
  const params = new URLSearchParams(search);

  const clock = params.get('clock');
  const feather = Number.parseFloat(params.get('feather') ?? '');

  return {
    clock:
      clock === 'unguarded' || clock === 'video' || clock === 'guarded' ? clock : DEFAULT_CLOCK,
    overlay: params.get('overlay') !== 'off',
    featherRadius: Number.isFinite(feather)
      ? Math.min(Math.max(feather, 0), MAX_FEATHER_RADIUS)
      : DEFAULT_FEATHER_RADIUS,
    sync: params.get('sync') === '1',
    flipMaskY: readBooleanFlag(params.get('flipmask'), DEFAULT_FLIP_MASK_Y),
    flipMaskX: readBooleanFlag(params.get('flipmaskx'), DEFAULT_FLIP_MASK_X),
  };
}
