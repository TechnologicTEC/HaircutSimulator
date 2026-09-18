import { DEFAULT_CLOCK } from '../vision/frameSource';
import type { FrameClock } from '../vision/frameSource';
import { DEFAULT_RESOLUTION } from '../vision/camera';
import type { CameraResolution } from '../vision/camera';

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
 *   ?coverall=1                      recolour every pixel, not just the hair.
 *                                    An instrument, not a view: it lets
 *                                    tests/camera/rendered.spec.ts read the
 *                                    shader's output on known grey patches
 *                                    painted into the frame. Pass 3 only; the
 *                                    mask and every measurement are unchanged.
 *                                    DEV SERVER ONLY: a production build
 *                                    ignores it, because it recolours the
 *                                    whole picture.
 *   ?diag=1                          show the diagnostics panel: the readouts,
 *                                    the phase table and the session statistics.
 *                                    Every camera test reads its numbers from
 *                                    the panel's data-diag cells, so every test
 *                                    URL passes it. DEV SERVER ONLY, like
 *                                    coverall: a production build never renders
 *                                    the panel.
 *   ?res=WxH|max|any                 what resolution to ask the camera for.
 *                                    `max` asks for 4K, which any sane camera
 *                                    answers with its own ceiling; `any` sends
 *                                    no size constraint at all and takes the
 *                                    camera's default. Both are how you find out
 *                                    what the hardware offers, because the
 *                                    negotiated size is a function of the ask.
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
  /** Recolour pass treats every pixel as hair. Instrument only; see the list above. */
  coverAll: boolean;
  /** Render the diagnostics panel. Dev server only; see the list above. */
  showDiagnostics: boolean;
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
  /**
   * What resolution to ask the camera for. Null sends no size constraint.
   *
   * Every per-pixel cost in this pipeline is sized off the negotiated frame:
   * the mask arrives at input resolution, the feather targets and the canvas
   * are both sized from it. So this one flag scales the whole graph, which is
   * what makes a resolution sweep a reload rather than a rebuild.
   */
  resolution: CameraResolution | null;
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
    // Dev server only. Vite replaces DEV with false in a production build, so
    // the parse below is dead code there and the flag cannot be switched on.
    coverAll: import.meta.env.DEV && params.get('coverall') === '1',
    // Same gate as coverAll: dead code in a production build.
    showDiagnostics: import.meta.env.DEV && params.get('diag') === '1',
    faceHoldMs: readHold(params.get('facehold')),
    skinSmoothing: readSmoothing(params.get('skinsmooth')),
    resolution: readResolution(params.get('res')),
  };
}

/** Asking for 4K is how you ask for "the most you have" — `ideal` never fails. */
const MAX_RESOLUTION: CameraResolution = { width: 3840, height: 2160 };

function readResolution(raw: string | null): CameraResolution | null {
  if (raw === null) return DEFAULT_RESOLUTION;
  if (raw === 'any') return null;
  if (raw === 'max') return MAX_RESOLUTION;

  const match = /^(\d{2,5})x(\d{2,5})$/.exec(raw);
  if (match === null) return DEFAULT_RESOLUTION;
  return { width: Number(match[1]), height: Number(match[2]) };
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
