import { DEFAULT_CLOCK } from '../vision/frameSource';
import type { FrameClock } from '../vision/frameSource';

/**
 * Diagnostic switches, read from the query string so a comparison is a reload
 * rather than an edit-and-revert.
 *
 *   ?clock=guarded|unguarded|video   what drives the loop; see frameSource.ts
 *   ?overlay=off                     draw the camera frame but not the mask
 *
 * `overlay=off` is the control for the GPU-async attribution problem. Canvas
 * commands are queued, not completed, when drawImage returns, so the overlay's
 * real cost can surface inside a later phase that forces a sync. Removing the
 * overlay and seeing which phases drop is the only way to tell whose time it is.
 */
export interface DevFlags {
  clock: FrameClock;
  overlay: boolean;
}

export function readDevFlags(search: string): DevFlags {
  const params = new URLSearchParams(search);

  const clock = params.get('clock');
  const overlay = params.get('overlay');

  return {
    clock:
      clock === 'unguarded' || clock === 'video' || clock === 'guarded' ? clock : DEFAULT_CLOCK,
    overlay: overlay !== 'off',
  };
}
