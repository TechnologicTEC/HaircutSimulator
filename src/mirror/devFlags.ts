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
 *   ?landmarks=N|off                 face landmarker rate in Hz (D2, D5)
 *   ?colour=N|off                    colour measurement rate in Hz (D6, D7, D8)
 *   ?skinregion=oval|frame|bbox      where D6 gathers its skin reference
 *   ?skinsmooth=0..1                 EMA factor for the D6 skin reference
 *   ?facehold=N                      ms a missing face is held; 0 to disable,
 *                                    which is what any fair measurement of the
 *                                    landmark path needs
 *   ?facethresh=0..1                 landmarker confidence, all three options at
 *                                    once. Measured as having no useful effect
 *                                    (SPEC 4.3); kept so that sweep can be
 *                                    re-run against a future MediaPipe release.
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
  /** Landmarker rate in Hz. 0 disables it, which also disables D2 coverage. */
  landmarkHz: number;
  /** Colour measurement rate in Hz. 0 disables D6/D7 entirely. */
  colourHz: number;
  /** Landmarker detection/presence/tracking confidence. MediaPipe's default is 0.5. */
  faceConfidence: number;
  /**
   * Where skin samples are gathered from.
   *
   *   oval   inside the landmark face oval's bounding box
   *   frame  the whole frame, fixed grid
   *   bbox   inside class 3's own bounding box, grid sized from its density —
   *          the same treatment D8 gives hair, with no landmark involvement
   *
   * The gather already selects on class 3, so the oval only bounds where it
   * looks. That bound is also the landmark dependency that makes the D6
   * reference wander when detection fails (ADR 0003), so 'frame' tests whether
   * dropping it stabilises the reference. It costs the facial-feature exclusion,
   * which needs landmarks — measured at 0.002-0.012 of reference shift, against
   * the instability being chased.
   */
  skinRegion: 'oval' | 'frame' | 'bbox';
  /**
   * How long a missing face is held, in ms. 0 disables the hold.
   *
   * The hold exists because detection drops out on long hair, but it flatters
   * any measurement of the landmark path: a frozen value has no variance, so
   * comparing its stability against something measured fresh every time is not
   * a fair comparison. Set 0 when measuring.
   */
  faceHoldMs: number;
  /**
   * EMA factor for the D6 skin reference, 0..1. 1 disables smoothing.
   *
   * The illuminant changes on the timescale of someone turning towards a
   * window. Pose and shading change every frame. Smoothing the reference keeps
   * the first and stops the second being injected into every hair reading.
   */
  skinSmoothing: number;
}

/**
 * 3Hz.
 *
 * Colour changes more slowly than anything else measured here — more slowly
 * than face geometry, which already runs at 10Hz. What moves it is the person
 * turning towards a window, not the frame advancing.
 *
 * The cadence is also the whole cost story. Sampling is a GPU gather plus an
 * async readback of a few tens of KB; at 3Hz that is well under a millisecond
 * of amortised per-frame cost, and none of it is a stall. Running it per frame
 * would buy nothing, because the answer would be the same answer 30 times.
 */
export const DEFAULT_COLOUR_HZ = 3;

/**
 * 10Hz, chosen after measuring rather than assumed.
 *
 * The landmarker costs 8.93ms per invocation (worst 13.5ms) on the baseline
 * fixture — 27% of a 33.3ms frame budget. Frame rate holds at the camera
 * ceiling either way, so this is not a stall; it is headroom spent on nothing.
 * Face geometry changes far more slowly than 30Hz, and the face area it feeds
 * is a denominator, so a third of the samples costs the coverage figure
 * essentially nothing.
 *
 * `?landmarks=30` restores per-frame, `?landmarks=off` disables it and with it
 * D2 coverage.
 */
export const DEFAULT_LANDMARK_HZ = 10;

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
    landmarkHz: readLandmarkHz(params.get('landmarks')),
    colourHz: readRateFlag(params.get('colour'), DEFAULT_COLOUR_HZ),
    faceConfidence: readConfidence(params.get('facethresh')),
    skinRegion: readSkinRegion(params.get('skinregion')),
    faceHoldMs: readHold(params.get('facehold')),
    skinSmoothing: readSmoothing(params.get('skinsmooth')),
  };
}

function readSmoothing(raw: string | null): number {
  const parsed = Number.parseFloat(raw ?? '');
  return Number.isFinite(parsed) && parsed > 0 && parsed <= 1 ? parsed : 1;
}

function readHold(raw: string | null): number {
  const parsed = Number.parseFloat(raw ?? '');
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 2000;
}

function readSkinRegion(raw: string | null): DevFlags['skinRegion'] {
  return raw === 'frame' || raw === 'bbox' ? raw : 'oval';
}

function readConfidence(raw: string | null): number {
  const parsed = Number.parseFloat(raw ?? '');
  return Number.isFinite(parsed) && parsed > 0 && parsed < 1 ? parsed : 0.5;
}

function readLandmarkHz(raw: string | null): number {
  return readRateFlag(raw, DEFAULT_LANDMARK_HZ);
}

function readRateFlag(raw: string | null, fallback: number): number {
  if (raw === null) return fallback;
  if (raw === 'off' || raw === '0') return 0;
  const parsed = Number.parseFloat(raw);
  return Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, 60) : fallback;
}
