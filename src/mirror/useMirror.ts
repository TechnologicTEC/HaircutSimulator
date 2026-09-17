import { useCallback, useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import {
  CameraError,
  attachStream,
  cameraConstraints,
  openCamera,
  readCameraCapabilities,
  readCameraSettings,
  stopStream,
} from '../vision/camera';
import type { CameraCapabilities, CameraFailure, CameraSettings } from '../vision/camera';
import { createHairSegmenter, liveSegmenterCount } from '../vision/segmenter';
import type { HairSegmenter, SegmenterDelegate } from '../vision/segmenter';
import { onEachVideoFrame } from '../vision/frameSource';
import type { FrameSource, FrameTiming } from '../vision/frameSource';
import { describeMaskStorage } from '../vision/maskStorage';
import { SelfieClass } from '../vision/classes';
import { acquireGl } from '../pipeline/gl';
import { RenderGraph, liveRenderGraphCount } from '../pipeline/renderGraph';
import { GpuTimer } from '../pipeline/gpuProbe';
import { takeReadbackCost } from '../pipeline/asyncReadback';
import { MaskStats } from '../pipeline/maskStats';
import { createFaceLandmarker, liveLandmarkerCount } from '../vision/faceLandmarker';
import type { FaceLandmarks } from '../vision/faceLandmarker';
import { faceNormalisedCoverage, faceRegionFrom } from '../vision/faceRegion';
import { faceMapFrom, ovalBox } from '../vision/faceContours';
import type { FaceMap } from '../vision/faceContours';
import { MaskBounds } from '../pipeline/maskBounds';
import { ColourSampler } from '../pipeline/colourSampler';
import { readColour } from '../colour/measure';
import type { ColourReading } from '../colour/measure';
import { HAIR_TARGETS, buildRamp, rampEndSlopes, usableRange } from '../colour/ramp';
import type { HairTarget } from '../colour/ramp';
import { WobbleMeter } from '../shared/wobble';
import { FpsMeter } from '../shared/fps';
import { Stat } from '../shared/stat';
import { Distribution } from '../shared/distribution';
import { Correlation } from '../shared/correlation';
import { chroma as chromaOf, hueDegrees } from '../colour/lms';
import { PhaseTimer } from './phases';
import { FrameBudget, emptyStages } from './frameBudget';
import type { FrameBudgetReport } from './frameBudget';
import type { PhaseReport } from './phases';
import { readDevFlags } from './devFlags';

export type MirrorPhase = 'idle' | 'starting' | 'running' | 'error';

export type MirrorFailure = CameraFailure | 'model' | 'webgl' | 'context-lost';

export interface MirrorState {
  phase: MirrorPhase;
  step: 'model' | 'camera' | null;
  failure: MirrorFailure | null;
  detail: string | null;
  delegate: SegmenterDelegate | null;
  fps: number;
  meanIntervalMs: number;
  worstIntervalMs: number;
  maskSize: string | null;
  camera: CameraSettings | null;
  /** The camera's own ceiling, which is not what it negotiated. Null where unreported. */
  cameraCapabilities: CameraCapabilities | null;
  timing: FrameTiming | null;
  segmenters: number;
  renderGraphs: number;
  overlay: boolean;
  featherRadius: number;
  sync: boolean;
  flipMaskX: boolean;
  flipMaskY: boolean;
  phases: PhaseReport | null;
  /** Which backing store the mask arrived in, probed before we touch it. */
  maskStorage: string | null;
  /** Loop iterations per second — with ?clock=unguarded this exceeds the camera rate. */
  iterationsPerSecond: number;
  /** Distinct camera frames per second, counted regardless of which clock drives the loop. */
  distinctFramesPerSecond: number;
  /** GPU commands submitted but not yet completed. Rising means the queue is backing up. */
  framesInFlight: number;
  worstFramesInFlight: number;
  gpuLatencyMs: { mean: number; worst: number };
  /** True GPU time, when EXT_disjoint_timer_query_webgl2 is available. */
  gpuTimingAvailable: boolean;
  gpuInferenceMs: { mean: number; worst: number };
  gpuRenderMs: { mean: number; worst: number };
  /** Where a frame's wall time goes, including between loop iterations. Report-only. */
  frameBudget: FrameBudgetReport | null;
  /** Landmarker rate in Hz, 0 when disabled. */
  landmarkHz: number;
  landmarkers: number;
  /** Face polygon area in px², from the landmark oval. Null when no face is detected. */
  faceAreaPx: number | null;
  /** Fraction of landmark invocations that found a face, 0..1. */
  faceHitRate: number;
  /** Face-skin (class 3) pixel count from the GPU reduction. Candidate denominator. */
  faceSkinPx: number | null;
  /** Distribution of faceSkinPx / faceAreaPx. A stable ratio is what makes the swap safe. */
  skinRatio: Distribution | null;
  /** Distributions of each denominator on its own, for comparing their stability. */
  skinAreaDist: Distribution | null;
  faceAreaDist: Distribution | null;
  /** Readings where class 3 was available but the landmark polygon was not. */
  skinOnlyCount: number;
  /** Hair pixels, from the GPU reduction. Null until the first async readback lands. */
  hairPixels: number | null;
  /** D2: hair area as a multiple of face area. Never frame-relative. */
  faceNormalisedCoverage: number | null;
  /** D5: standard deviation of the hair pixel count, in pixels, never a CV. */
  wobblePx: number;
  /** Per-invocation landmarker cost, as opposed to the amortised phase mean. */
  landmarkCostMs: { mean: number; worst: number };
  maskStatsAvailable: boolean;
  maskStatsReason: string;
  /** Colour measurement rate in Hz, 0 when disabled. */
  colourHz: number;
  /** Latest colour reading (D6, D7, D8). Null until the first sample set lands. */
  colour: ColourReading | null;
  /** Hair bounding box area in mask pixels — the denominator for sampling density (D8). */
  hairBoxAreaPx: number | null;
  /** Per-invocation colour costs, as opposed to the amortised phase means. */
  gatherCostMs: { mean: number; worst: number };
  colourCostMs: { mean: number; worst: number };
  /** D9: the target the user picked, or null for the diagnostic mask view. */
  targetId: string | null;
  /** D12: true shows a mirror (the default), false the view as others see it. Display only. */
  mirrored: boolean;
  /**
   * The target the loop last drew with, '' for the mask view. What is on the
   * screen, as opposed to `targetId`, which is what the picker shows. The two
   * disagreed after a stop and restart until the target was reset on start.
   */
  drawnTargetId: string;
  /** Smoothed lightness window the recolour is mapping from. */
  recolourRange: { low: number; high: number } | null;
  /**
   * Distribution of every colour reading since start, not the latest one.
   *
   * A threshold has to be compared against the spread of the thing it is
   * thresholding, and the fixture table in ADR 0002 was single point estimates.
   * See docs/SPEC.md section 4.4.
   */
  stability: ColourStability | null;
}

export interface ColourStability {
  readonly chroma: Distribution;
  readonly lightness: Distribution;
  /** Spread across samples WITHIN one gather, averaged over gathers. */
  readonly withinChromaSd: number;
  readonly withinLightnessSd: number;
  /** Pre-normalisation levels, for separating exposure drift from the rest. */
  readonly rawHair: Distribution;
  readonly rawSkin: Distribution;
  /** The skin reference's own colour, in case the denominator is what moves. */
  readonly skinLightness: Distribution;
  readonly skinChroma: Distribution;
  /**
   * Correlation between raw hair and raw skin level within this session.
   *
   * D6's premise, stated as a number. The ratio only cancels variance the two
   * share, so this says whether the correction is being applied to variation it
   * was derived from.
   */
  readonly rawCorrelation: number;
  readonly rawCorrelationCount: number;
  /**
   * How much of the hair the D9 window clamps, over the whole session.
   *
   * The 60% / 85.6% figures the soft knee was designed against were single
   * readings taken 9s in. The window is smoothed and therefore lags the hair, so
   * the clamped fraction is a moving quantity and a point estimate of it is
   * exactly the instrument error that produced ADR 0002's threshold table. A
   * knee tuned against one reading would be tuned against the lag at that
   * instant.
   */
  readonly clampedLow: Distribution;
  readonly clampedHigh: Distribution;
  /** Per-side, because a flat blob on one side is the symptom being chased. */
  readonly clampedLeft: Distribution;
  readonly clampedRight: Distribution;
  /**
   * Where each side's own lightness distribution sits against the window.
   *
   * The clamp fractions above cannot separate "the window is chasing the hair"
   * from "this side is genuinely darker than a whole-head window can cover",
   * because a lagging window clamps both halves and the split between them is
   * the geometry at that instant. These can: on a clip where the window is
   * steady — `windowOffsetLow` sd 0.0009 on the static clip — a half whose
   * MEDIAN sits near the low edge is a standing property of the subject, and a
   * half whose median is well inside it with only its p5 tail out is an
   * ordinary shaded side.
   *
   * Read them against `windowLow`/`windowHigh`, which are the same reading's
   * window in the same space. See SPEC §4.10.
   */
  readonly leftP5: Distribution;
  readonly leftP50: Distribution;
  readonly rightP5: Distribution;
  readonly rightP50: Distribution;
  /** Per-side spread, as a distribution rather than the latest-reading `sideSd`. */
  readonly leftSd: Distribution;
  readonly rightSd: Distribution;
  /** The smoothed render window itself, so the percentiles above have a scale. */
  readonly windowLow: Distribution;
  readonly windowHigh: Distribution;
  /**
   * What the clamp destroys, beside how much of it it does.
   *
   * `clampedLow` counts pixels landing on one ramp entry. These say whether
   * those pixels differed from each other first. A soft knee redistributes the
   * tail across the ramp, so it recovers exactly the variation the tail still
   * holds and no more — if the spread is near zero the tail was already uniform
   * and a knee is the wrong fix, however convincing the clamped fraction looks.
   *
   * Read `spread` against the window width in `recolourRange`, and `depth`
   * against the same, since depth sizes how far a knee has to reach.
   */
  readonly tailBelowDepth: Distribution;
  /** Deepest single below-window sample, not the mean of them. Sizes the D9 floor bound. */
  readonly tailBelowMaxDepth: Distribution;
  /** p95 and p99 of below-window depth. Both ends of the mean/max pair are wrong; these are not. */
  readonly tailBelowP95: Distribution;
  readonly tailBelowP99: Distribution;
  /** Clamped samples per reading, so p99 can be read against how many back it. */
  readonly tailBelowCount: Distribution;
  readonly tailBelowSpread: Distribution;
  readonly tailAboveDepth: Distribution;
  readonly tailAboveSpread: Distribution;
  /**
   * How far real hair travels in hue and chroma from its darkest tone to its
   * brightest — the anchor for how far a D9 preset's stops should travel.
   *
   * k-means is seeded by lightness percentiles, so clusters come out ordered
   * lowlight to highlight and the first and last are exactly the two ends the
   * ramp models. Preset chroma is already anchored to measured hair; this is
   * the same treatment for the shape of the ramp rather than its peak.
   *
   * GATED ON A CHROMA FLOOR. Hue is `atan2(b, a)`, and at the chroma black
   * (0.016) and grey (0.017) measure, a and b are small enough that the angle is
   * mostly noise. Averaging six numbers of which two are noise, then anchoring
   * preset hue to the result, is the ADR 0002 error in a new place. Only
   * readings where BOTH endpoint clusters clear the floor are counted, and
   * `travelCount` says how many did — read the travel figures against it.
   */
  readonly hueTravel: Distribution;
  readonly chromaLowlight: Distribution;
  readonly chromaHighlight: Distribution;
  /** Lowlight chroma as a fraction of highlight chroma. Gated on the same floor. */
  readonly chromaRatio: Distribution;
  /**
   * The same p5-p95 window measured in both spaces, and the ratio between them.
   *
   * D9's preset lightness envelopes are anchored on window WIDTH — envelope
   * width over window width is the mapping's slope, and unit slope is what
   * leaves per-pixel contrast unchanged. The window widths that anchor it come
   * from the D6-NORMALISED samples (SPEC section 4.6), while an envelope is
   * absolute output lightness in OKLab. The two differ by the subject's own
   * skin residual, which section 8 records as unquantified and larger in L.
   *
   * The residual is multiplicative — `subject skin / canonical skin` divides
   * into every sample alike — so it scales a width rather than offsetting it,
   * and the ratio of the two widths is the whole of the gap. Both come from the
   * same sample set through the same `percentile`, so the only difference
   * between them is the division.
   *
   * Near 1 and the anchor transfers between the spaces and the section 8 shader
   * fix is a re-check. Materially off and the anchor is provisional, because the
   * fix changes which width is the denominator.
   */
  readonly rawWindowWidth: Distribution;
  readonly normWindowWidth: Distribution;
  /** raw width / normalised width, per reading. */
  readonly windowWidthRatio: Distribution;
  /**
   * Where the normalised window sits relative to the raw pixels, per edge.
   *
   * `normalised edge - raw edge`: D6's skin residual as a distance. Until SPEC
   * section 8 step 2 (2026-09-17) the shader compared a raw pixel against the
   * normalised window, so this was also the window sitting off the pixels, and
   * positive meant pixels sat low in the window. The render now uses the raw
   * window, so this row describes the measurement and no longer the picture.
   *
   * Measured rather than derived from the width ratio. The ratio plus an assumed
   * window position would give this to within a few thousandths, and an estimate
   * standing in for a measurement is the one error this project has made most
   * often — the edges are already computed, so there is no reason to infer them.
   *
   * A bound on the offset, not a claim about rendered output. What the offset
   * does to a rendered pixel still needs an instrument comparing output against
   * the source frame, which nothing has.
   */
  readonly windowOffsetLow: Distribution;
  readonly windowOffsetHigh: Distribution;
  readonly travelCount: number;
  readonly travelSkipped: number;
}

/**
 * Chroma below which a cluster's hue angle is not worth reading.
 *
 * Set just above the 0.017 the grey-haired subject measures, so the two
 * achromatic fixtures are excluded rather than contributing noise.
 */
const HUE_FLOOR = 0.02;

const NO_STAT = { mean: 0, worst: 0 } as const;

const INITIAL: MirrorState = {
  phase: 'idle',
  step: null,
  failure: null,
  detail: null,
  delegate: null,
  fps: 0,
  meanIntervalMs: 0,
  worstIntervalMs: 0,
  maskSize: null,
  camera: null,
  cameraCapabilities: null,
  timing: null,
  segmenters: 0,
  renderGraphs: 0,
  overlay: true,
  featherRadius: 0,
  sync: false,
  flipMaskX: false,
  flipMaskY: false,
  phases: null,
  maskStorage: null,
  iterationsPerSecond: 0,
  distinctFramesPerSecond: 0,
  framesInFlight: 0,
  worstFramesInFlight: 0,
  gpuLatencyMs: NO_STAT,
  gpuTimingAvailable: false,
  gpuInferenceMs: NO_STAT,
  gpuRenderMs: NO_STAT,
  frameBudget: null,
  landmarkHz: 0,
  landmarkers: 0,
  faceAreaPx: null,
  faceHitRate: 0,
  faceSkinPx: null,
  skinRatio: null,
  skinAreaDist: null,
  faceAreaDist: null,
  skinOnlyCount: 0,
  hairPixels: null,
  faceNormalisedCoverage: null,
  wobblePx: 0,
  landmarkCostMs: NO_STAT,
  maskStatsAvailable: false,
  maskStatsReason: '',
  colourHz: 0,
  colour: null,
  hairBoxAreaPx: null,
  gatherCostMs: NO_STAT,
  colourCostMs: NO_STAT,
  targetId: null,
  mirrored: true,
  drawnTargetId: '',
  recolourRange: null,
  stability: null,
};

/**
 * How fast the lightness window follows the measurement.
 *
 * The window comes from the D8 samples and lands a few times a second, and it
 * wanders — the head moves, the light changes. Feeding it straight to the
 * shader makes the recolour shimmer, because every pixel's ramp position shifts
 * whenever the window does. At 3Hz this is roughly a three-second constant:
 * fast enough to follow someone turning towards a window, slow enough to be
 * invisible frame to frame.
 */
const RANGE_SMOOTHING = 0.1;

/** Publish to React at 4Hz. Re-rendering per frame would distort the number being measured. */
const READOUT_INTERVAL_MS = 250;

/**
 * The default hold is in devFlags (`?facehold=`), because any measurement of
 * the landmark path has to be able to switch it off: a held value has no
 * variance, so a comparison against something measured fresh is not fair.
 *
 * Set from the measured detection rate rather than picked. The landmarker finds
 * a face on 97-100% of calls on four fixtures but only 46-55% on curly-blonde
 * and 58-71% on long-brown — long hair across the face, not a flicker. At 10Hz
 * that means runs of misses well past half a second.
 */

export function useMirror(): {
  state: MirrorState;
  videoRef: RefObject<HTMLVideoElement | null>;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  start: () => void;
  stop: () => void;
  setTarget: (id: string | null) => void;
  setMirrored: (mirrored: boolean) => void;
} {
  const [state, setState] = useState<MirrorState>(INITIAL);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const streamRef = useRef<MediaStream | null>(null);
  const segmenterRef = useRef<HairSegmenter | null>(null);
  const sourceRef = useRef<FrameSource | null>(null);
  const graphRef = useRef<RenderGraph | null>(null);
  const gpuTimerRef = useRef<GpuTimer | null>(null);
  const statsRef = useRef<MaskStats | null>(null);
  const skinStatsRef = useRef<MaskStats | null>(null);
  const landmarkerRef = useRef<FaceLandmarks | null>(null);
  const boundsRef = useRef<MaskBounds | null>(null);
  const skinBoundsRef = useRef<MaskBounds | null>(null);
  const samplerRef = useRef<ColourSampler | null>(null);

  // D9 target. Held in a ref as well as state because the render loop reads it
  // every frame and must not be rebuilt when it changes.
  const targetRef = useRef<HairTarget | null>(null);
  // D12 display handedness, read by the loop every frame like the target. Not
  // persisted: every session opens mirrored.
  const mirroredRef = useRef(true);
  // Ramps are uploaded from inside the render loop, never from the click
  // handler: this GL context is shared with MediaPipe, and touching it from
  // outside the loop means writing texture bindings in the middle of whatever
  // the segmenter is doing.
  const pendingRampRef = useRef<{ ramp: Float32Array; endSlopes: Float32Array } | null>(null);

  const busyRef = useRef(false);
  const runIdRef = useRef(0);
  // Lets the context-restored listener, which is attached once on mount, call
  // the current start without re-registering itself on every render.
  const startRef = useRef<() => void>(() => {});

  const teardown = useCallback(() => {
    runIdRef.current += 1;
    busyRef.current = false;

    sourceRef.current?.stop();
    sourceRef.current = null;

    stopStream(streamRef.current);
    streamRef.current = null;

    // Order matters. The render graph holds GL objects in the context the
    // segmenter owns, so it is released first; the segmenter's close() is what
    // decrements liveSegmenterCount, and both counters are expected to read 0
    // between a stop and the next start.
    gpuTimerRef.current?.dispose();
    gpuTimerRef.current = null;

    landmarkerRef.current?.close();
    landmarkerRef.current = null;

    samplerRef.current?.dispose();
    samplerRef.current = null;

    skinBoundsRef.current?.dispose();
    skinBoundsRef.current = null;

    boundsRef.current?.dispose();
    boundsRef.current = null;

    skinStatsRef.current?.dispose();
    skinStatsRef.current = null;

    statsRef.current?.dispose();
    statsRef.current = null;

    graphRef.current?.dispose();
    graphRef.current = null;

    segmenterRef.current?.close();
    segmenterRef.current = null;

    const video = videoRef.current;
    if (video !== null) {
      video.srcObject = null;
    }
  }, []);

  const stop = useCallback(() => {
    teardown();
    setState(INITIAL);
  }, [teardown]);

  const start = useCallback(async () => {
    if (busyRef.current) return;
    busyRef.current = true;

    const runId = runIdRef.current;
    const superseded = (): boolean => runIdRef.current !== runId;

    const fail = (failure: MirrorFailure, detail: string): void => {
      teardown();
      setState({ ...INITIAL, phase: 'error', failure, detail });
    };

    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (video === null || canvas === null) {
      busyRef.current = false;
      return;
    }

    // Read before the camera opens, not after: ?res= is a getUserMedia
    // constraint, and the constraint is what decides the negotiated size.
    const flags = readDevFlags(window.location.search);

    setState({ ...INITIAL, phase: 'starting', step: 'model' });
    // Reset with the state they mirror, so the controls and the picture cannot
    // disagree after a restart. The target was once missed here: the picker
    // reopened on "Mask" while the loop kept the old target and recoloured as
    // soon as a window existed. Each session opens unselected (D7) and
    // mirrored (D12).
    targetRef.current = null;
    pendingRampRef.current = null;
    mirroredRef.current = INITIAL.mirrored;

    // Claim the WebGL2 context before MediaPipe does, so the attributes are
    // ours. MediaPipe's own getContext('webgl2') then returns this same object.
    let gl: WebGL2RenderingContext;
    try {
      gl = acquireGl(canvas);
    } catch (err) {
      fail('webgl', err instanceof Error ? err.message : String(err));
      return;
    }

    let segmenter: HairSegmenter;
    try {
      segmenter = await createHairSegmenter(canvas);
    } catch (err) {
      if (superseded()) return;
      fail('model', err instanceof Error ? err.message : String(err));
      return;
    }
    if (superseded()) {
      segmenter.close();
      return;
    }
    segmenterRef.current = segmenter;

    setState((prev) => ({ ...prev, step: 'camera', delegate: segmenter.delegate }));

    let stream: MediaStream;
    try {
      stream = await openCamera(cameraConstraints(flags.resolution));
    } catch (err) {
      if (superseded()) return;
      fail(
        err instanceof CameraError ? err.kind : 'unknown',
        err instanceof Error ? err.message : String(err),
      );
      return;
    }
    if (superseded()) {
      stopStream(stream);
      return;
    }
    streamRef.current = stream;

    try {
      await attachStream(video, stream);
    } catch (err) {
      if (superseded()) return;
      fail('unknown', err instanceof Error ? err.message : String(err));
      return;
    }
    if (superseded()) return;

    stream.getVideoTracks().forEach((track) => {
      track.addEventListener('ended', () => {
        if (superseded()) return;
        fail('disconnected', 'The camera stream ended.');
      });
    });

    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;

    let graph: RenderGraph;
    try {
      graph = new RenderGraph(gl);
    } catch (err) {
      if (superseded()) return;
      fail('webgl', err instanceof Error ? err.message : String(err));
      return;
    }
    graphRef.current = graph;

    const camera = readCameraSettings(stream);
    const cameraCapabilities = readCameraCapabilities(stream);

    let landmarks: FaceLandmarks | null = null;
    if (flags.landmarkHz > 0) {
      try {
        landmarks = await createFaceLandmarker(flags.faceConfidence);
      } catch (err) {
        if (superseded()) return;
        fail('model', err instanceof Error ? err.message : String(err));
        return;
      }
      if (superseded()) {
        landmarks.close();
        return;
      }
      landmarkerRef.current = landmarks;

      // Warm up before the loop starts. The first detectForVideo pays model
      // initialisation — measured at ~1.9s — and leaving that inside the
      // measured window poisons the mean badly enough to make `unaccounted` go
      // negative. It is a cost that has to be paid either way; paying it here
      // puts it in the startup phase the user is already waiting through.
      try {
        landmarks.landmarker.detectForVideo(video, performance.now());
      } catch {
        // A failed warmup is not fatal — the per-frame path reports its own
        // failures, and coverage degrades to unavailable rather than wrong.
      }
      if (superseded()) return;
    }

    const stats = new MaskStats(gl);
    statsRef.current = stats;

    // Second reduction, over class 3 rather than class 1. Candidate replacement
    // for the landmark polygon as D2's and D6's denominator: it comes from the
    // same inference pass and has no tracking to lose (SPEC section 8).
    const skinStats = new MaskStats(gl);
    skinStatsRef.current = skinStats;

    const bounds = new MaskBounds(gl);
    boundsRef.current = bounds;

    // Class 3's own bounding box, so the skin gather can be sized the way D8
    // sizes the hair gather instead of depending on the landmark oval.
    const skinBounds = new MaskBounds(gl);
    skinBoundsRef.current = skinBounds;

    const sampler = new ColourSampler(gl);
    samplerRef.current = sampler;

    const meter = new FpsMeter();
    // Counted separately from loop iterations. With ?clock=unguarded the loop
    // runs at display rate while the camera delivers at its own, so a gap
    // between these two is inference being spent on frames already segmented.
    const frameMeter = new FpsMeter();
    const timer = new PhaseTimer();
    const gpuTimer = new GpuTimer(gl);
    gpuTimerRef.current = gpuTimer;
    const budget = new FrameBudget();
    // Assigned once the loop starts; read by the loop for its tick count.
    let clock: FrameSource | null = null;

    const wobble = new WobbleMeter();
    /** Per-invocation costs, separate from the amortised phase means. */
    const landmarkCost = new Stat();
    // Fraction of landmark invocations that found a face. D2's denominator
    // depends on this, so a fixture where it is low is a fixture where coverage
    // is unreliable — worth knowing rather than discovering as a flaky test.
    //
    // Cumulative since start, not a rolling window. A rolling Stat holds ~30
    // samples at 10Hz, which is 3 seconds of a 6-second clip, so it reports
    // whichever part of the clip happens to be in the window: the same
    // configuration read 36% and 72% on consecutive runs. Face visibility
    // varies across a clip, so the only stable figure is one that averages over
    // all of it.
    let faceAttempts = 0;
    let faceFound = 0;
    const gatherCost = new Stat();
    const colourCost = new Stat();

    let lastReadout = 0;
    let maskSize = '';
    let maskStorage = '';
    let lastVideoTime = -1;
    let framesInFlight = 0;
    let faceAreaPx: number | null = null;
    let drawnTargetId = '';
    let lastLandmarkAt = 0;
    let lastHairPixels: number | null = null;
    let faceMap: FaceMap | null = null;
    let lastFaceAt = 0;
    let lastColourAt = 0;
    let colour: ColourReading | null = null;
    let range: { low: number; high: number } | null = null;

    // Accumulated over the whole session, so the spread of the measurement is
    // available beside the measurement. Every threshold in D7 has to be read
    // against these.
    const chromaDist = new Distribution();
    const lightnessDist = new Distribution();
    const rawHairDist = new Distribution();
    const rawSkinDist = new Distribution();
    const skinLightnessDist = new Distribution();
    const skinChromaDist = new Distribution();
    const clampedLowDist = new Distribution();
    const clampedHighDist = new Distribution();
    const clampedLeftDist = new Distribution();
    const clampedRightDist = new Distribution();
    const leftP5Dist = new Distribution();
    const leftP50Dist = new Distribution();
    const rightP5Dist = new Distribution();
    const rightP50Dist = new Distribution();
    const leftSdDist = new Distribution();
    const rightSdDist = new Distribution();
    const windowLowDist = new Distribution();
    const windowHighDist = new Distribution();
    const tailBelowDepthDist = new Distribution();
    const tailBelowMaxDepthDist = new Distribution();
    const tailBelowP95Dist = new Distribution();
    const tailBelowP99Dist = new Distribution();
    const tailBelowCountDist = new Distribution();
    const tailBelowSpreadDist = new Distribution();
    const tailAboveDepthDist = new Distribution();
    const tailAboveSpreadDist = new Distribution();
    const hueTravelDist = new Distribution();
    const chromaLowDist = new Distribution();
    const chromaHighDist = new Distribution();
    const chromaRatioDist = new Distribution();
    const rawWidthDist = new Distribution();
    const normWidthDist = new Distribution();
    const widthRatioDist = new Distribution();
    const offsetLowDist = new Distribution();
    const offsetHighDist = new Distribution();
    let travelCount = 0;
    let travelSkipped = 0;
    const withinChroma = new Stat();
    const withinLightness = new Stat();
    const skinRatioDist = new Distribution();
    const skinAreaDist = new Distribution();
    const faceAreaDist = new Distribution();
    let skinOnlyCount = 0;
    let smoothedSkin: { l: number; m: number; s: number } | null = null;
    const rawCorrelation = new Correlation();

    // Same 0.9 factor as the landmarker, for the same reason: an exact interval
    // test against a frame gap that straddles it silently halves the rate.
    const colourIntervalMs = flags.colourHz > 0 ? (1000 / flags.colourHz) * 0.9 : Infinity;

    // 0.9 of the nominal interval. At landmarkHz=30 against a 30fps camera the
    // frame gap lands either side of 33.33ms, so an exact test fails on roughly
    // half the frames and 30Hz silently becomes 15Hz — which then reads as the
    // landmarker being cheaper than it is.
    const landmarkIntervalMs = flags.landmarkHz > 0 ? (1000 / flags.landmarkHz) * 0.9 : Infinity;

    const onFrame = (): void => {
      const tStart = performance.now();
      const stages = emptyStages();
      let tCallbackEnd = -1;

      if (video.currentTime !== lastVideoTime) {
        lastVideoTime = video.currentTime;
        frameMeter.tick(tStart);
      }

      // Landmarks before segmentation, so its cost is measured on its own
      // rather than folded into the inference span. Rate-limited: face geometry
      // changes far more slowly than 30Hz, and this is a second full model
      // inside a 33.3ms budget.
      // Fixed rate, after measuring the alternative. MediaPipe's VIDEO mode
      // tracks a face between calls and that tracking degrades across a 100ms
      // gap — long-brown finds a face on 87% of calls at 30Hz against 50% at
      // 10Hz — so running per-frame while the face is lost looks like the
      // obvious fix. It is not: a miss costs a full re-detection rather than a
      // track, so retrying every frame on a subject that keeps failing cost
      // 27.47ms mean and 233ms worst on curly-blonde, against a 33.3ms budget,
      // to move its hit rate from 36% to 46%. See SPEC section 4.3.
      if (landmarks !== null && tStart - lastLandmarkAt >= landmarkIntervalMs) {
        lastLandmarkAt = tStart;
        const result = landmarks.landmarker.detectForVideo(video, tStart);
        const face = result.faceLandmarks[0];
        const area =
          face === undefined
            ? null
            : (faceRegionFrom(face, video.videoWidth, video.videoHeight)?.areaPx ?? null);
        // The same landmarks also bound where skin may be sampled from (D6).
        const map = face === undefined ? null : faceMapFrom(face);

        // A miss is held rather than propagated. The detector drops a face on
        // the odd frame — measured on three of six fixtures — and a face does
        // not actually vanish for 100ms and come back. Publishing the miss
        // makes coverage read "no face" intermittently and, before the sample
        // sets carried their own geometry, silently disabled the D6 feature
        // exclusion for that reading. Cleared only after a sustained absence,
        // which is someone genuinely leaving the frame.
        faceAttempts += 1;
        if (area !== null) faceFound += 1;

        if (area !== null) {
          faceAreaPx = area;
          faceMap = map;
          lastFaceAt = tStart;
        } else if (tStart - lastFaceAt > flags.faceHoldMs) {
          faceAreaPx = null;
          faceMap = null;
        }
        const cost = performance.now() - tStart;
        landmarkCost.push(cost);
        timer.record('landmarks', cost);
        stages.landmarks = cost;
      } else {
        // Recorded as zero on frames it does not run, so the phase mean is the
        // amortised per-frame cost rather than the per-invocation cost. Mixing
        // the two makes `unaccounted` arithmetically invalid — it went negative
        // — because `iteration` averages over every frame. Per-invocation cost
        // is reported separately.
        timer.record('landmarks', 0);
      }

      const tInferenceStart = performance.now();
      gpuTimer.poll();
      // Two sequential spans, never nested: this one ends the moment the
      // callback is entered, before the render span begins.
      gpuTimer.begin('inference');

      segmenter.segmenter.segmentForVideo(video, tInferenceStart, (result) => {
        const tCallback = performance.now();
        gpuTimer.end();
        timer.record('inference', tCallback - tInferenceStart);
        stages.inference = tCallback - tInferenceStart;

        try {
          const categoryMask = result.categoryMask;
          if (categoryMask === undefined) return;

          if (maskStorage === '') {
            maskStorage = describeMaskStorage(categoryMask);
          }

          // Never hardcode 256x256. The model runs at 256x256 internally but
          // MediaPipe upscales to input resolution (SPEC section 4).
          const width = categoryMask.width;
          const height = categoryMask.height;
          maskSize = `${width}x${height}`;

          const tTexture = performance.now();
          const maskTexture = categoryMask.getAsWebGLTexture();
          timer.record('texture', performance.now() - tTexture);
          stages.texture = performance.now() - tTexture;

          // Uploaded here rather than from the picker's click handler, so the
          // only code writing GL state is the code that owns the loop.
          const pendingRamp = pendingRampRef.current;
          if (pendingRamp !== null) {
            graph.setRamp(pendingRamp.ramp, pendingRamp.endSlopes);
            pendingRampRef.current = null;
          }

          const target = targetRef.current;

          const recolour =
            target === null || range === null
              ? null
              : { rangeLow: range.low, rangeHigh: range.high, amount: 1, coverAll: flags.coverAll };
          drawnTargetId = recolour === null || target === null ? '' : target.id;

          const drawn = graph.render(
            video,
            maskTexture,
            width,
            height,
            SelfieClass.Hair,
            {
              featherRadius: flags.featherRadius,
              showMask: flags.overlay,
              sync: flags.sync,
              flipMaskX: flags.flipMaskX,
              flipMaskY: flags.flipMaskY,
              // Recolour needs a measured lightness window to map from, so it
              // waits for the first colour reading rather than guessing one.
              recolour,
              mirror: mirroredRef.current,
            },
            // Per-pass GPU spans (upload, pass1-3), sequential with the rest.
            gpuTimer,
          );

          timer.record('feather', drawn.featherMs);
          timer.record('composite', drawn.compositeMs);
          timer.record('sync', drawn.syncMs);
          stages.upload = drawn.uploadMs;
          stages.pass1 = drawn.pass1Ms;
          stages.pass2 = drawn.pass2Ms;
          stages.pass3 = drawn.compositeMs;
          framesInFlight = drawn.framesInFlight;

          // Sum the mask on the GPU and queue an async readback. The count
          // feeds D2 coverage and D5 wobble; doing it on the CPU would be the
          // readback D1 prohibits.
          const feathered = graph.featheredMask;
          if (feathered !== null) {
            const tReduce = performance.now();
            gpuTimer.begin('reduce');
            stats.measure(feathered, width, height);
            gpuTimer.end();
            timer.record('reduce', performance.now() - tReduce);
            stages.reduce = performance.now() - tReduce;
          }

          const counted = stats.hairPixels;
          if (counted !== null && counted !== lastHairPixels) {
            lastHairPixels = counted;
            wobble.push(counted);
          }

          // Colour (D6, D7, D8). Two halves on two clocks: the GPU gather runs
          // at the colour cadence, and the CPU fit runs whenever a readback
          // lands, which is a few frames later.
          const tGather = performance.now();
          let gathered = false;

          if (flags.colourHz > 0 && feathered !== null && tGather - lastColourAt >= colourIntervalMs) {
            lastColourAt = tGather;
            gathered = true;
            gpuTimer.begin('gather');

            // Queue the next box, then sample inside the previous one. A box is
            // a frame or two stale; a head does not move far in 60ms, and the
            // alternative is a stall.
            bounds.measure(feathered, width, height);
            const box = bounds.latest;

            // Class 3 area, the candidate denominator. Same cadence as the rest
            // of the colour work, so it costs one classify pass and one
            // reduction a few times a second.
            const skinMask = graph.classifyInto(
              maskTexture,
              width,
              height,
              SelfieClass.FaceSkin,
              flags.flipMaskX,
              flags.flipMaskY,
            );
            if (skinMask !== null) {
              skinStats.measure(skinMask, width, height);
              skinBounds.measure(skinMask, width, height);
            }

            const skinPx = skinStats.hairPixels;
            if (skinPx !== null && skinPx > 0) {
              skinAreaDist.push(skinPx);
              if (faceAreaPx !== null && faceAreaPx > 0) {
                faceAreaDist.push(faceAreaPx);
                skinRatioDist.push(skinPx / faceAreaPx);
              } else {
                // Class 3 present where the landmarker had nothing. If this
                // never happens, the two fail together and class 3 is not an
                // independent signal.
                skinOnlyCount += 1;
              }
            }

            if (box !== null && counted !== null && counted > 0) {
              sampler.measureHair(
                graph.frame,
                feathered,
                {
                  x0: box.minX / width,
                  y0: box.minY / height,
                  x1: (box.maxX + 1) / width,
                  y1: (box.maxY + 1) / height,
                },
                counted / box.areaPx,
              );
            }

            // Class 3's own box, sized from its own density — the same treatment
            // D8 gives hair, and with no landmark involvement at all.
            const skinBox = skinBounds.latest;
            const skinPixels = skinStats.hairPixels;
            if (flags.skinRegion === 'bbox' && skinBox !== null && skinPixels !== null && skinPixels > 0) {
              sampler.measureSkin(
                graph.frame,
                maskTexture,
                {
                  x0: skinBox.minX / width,
                  y0: skinBox.minY / height,
                  x1: (skinBox.maxX + 1) / width,
                  y1: (skinBox.maxY + 1) / height,
                },
                SelfieClass.FaceSkin,
                [flags.flipMaskX ? 1 : 0, flags.flipMaskY ? 1 : 0],
                faceMap,
                skinPixels / skinBox.areaPx,
              );
            } else if (flags.skinRegion === 'frame') {
              sampler.measureSkin(
                graph.frame,
                maskTexture,
                { x0: 0, y0: 0, x1: 1, y1: 1 },
                SelfieClass.FaceSkin,
                [flags.flipMaskX ? 1 : 0, flags.flipMaskY ? 1 : 0],
                faceMap,
              );
            } else if (faceMap !== null) {
              // Landmarks are video coordinates with y down; the frame texture
              // is uploaded flipped, so v runs the other way. The conversion
              // happens here, at the one place the two spaces meet.
              const face = ovalBox(faceMap);
              sampler.measureSkin(
                graph.frame,
                maskTexture,
                { x0: face.x0, y0: 1 - face.y1, x1: face.x1, y1: 1 - face.y0 },
                SelfieClass.FaceSkin,
                [flags.flipMaskX ? 1 : 0, flags.flipMaskY ? 1 : 0],
                faceMap,
              );
            }
            gpuTimer.end();
          }

          const gatherMs = gathered ? performance.now() - tGather : 0;
          stages.gather = gatherMs;
          if (gathered) gatherCost.push(gatherMs);
          // Recorded on every frame, zero on the ones it did not run: the phase
          // mean has to share `iteration`'s per-frame denominator.
          timer.record('gather', gatherMs);

          const tColour = performance.now();
          const landed = sampler.collect();
          if (landed && sampler.hair !== null && sampler.skin !== null) {
            colour = readColour(
              sampler.hair,
              sampler.skin,
              range ?? undefined,
              smoothedSkin ?? undefined,
            );

            // Smoothed after use, so a reading is never normalised against a
            // reference that already contains it.
            if (colour?.skin.lms != null) {
              const fresh = colour.skin.lms;
              const k = flags.skinSmoothing;
              smoothedSkin =
                smoothedSkin === null
                  ? fresh
                  : {
                      l: smoothedSkin.l + (fresh.l - smoothedSkin.l) * k,
                      m: smoothedSkin.m + (fresh.m - smoothedSkin.m) * k,
                      s: smoothedSkin.s + (fresh.s - smoothedSkin.s) * k,
                    };
            }

            if (colour !== null) {
              rawHairDist.push(colour.rawHairLevel);
              rawSkinDist.push(colour.rawSkinLevel);
              rawCorrelation.push(colour.rawHairLevel, colour.rawSkinLevel);
              if (colour.skin.okLab !== null) {
                skinLightnessDist.push(colour.skin.okLab.L);
                skinChromaDist.push(chromaOf(colour.skin.okLab));
              }
              if (colour.hair !== null) {
                chromaDist.push(colour.hair.chroma);
                lightnessDist.push(colour.hair.representative.L);
                withinChroma.push(colour.hair.chromaSd);
                withinLightness.push(colour.hair.lightnessSd);

                // The same percentiles either side of the D6 division, so the
                // ratio isolates the division and nothing else. Both widths are
                // p5-p95 of one gather's samples, unsmoothed — this sizes the
                // gap between the two spaces, not the window's tracking.
                const rawWidth = colour.rawWindow.high - colour.rawWindow.low;
                const normWidth = colour.hair.lightnessHigh - colour.hair.lightnessLow;
                rawWidthDist.push(rawWidth);
                normWidthDist.push(normWidth);
                // A degenerate window is a reading with nothing in it, not a
                // ratio of zero; averaging one in would drag the mean.
                if (normWidth > 1e-4) widthRatioDist.push(rawWidth / normWidth);

                // Each edge on its own: how far the normalised edges sit from
                // the raw ones, which is D6's skin residual stated as a
                // distance. Until section 8 step 2 this was also how far the
                // render window sat off the pixels; the render now uses the raw
                // edges, so it describes the measurement, not the picture.
                offsetLowDist.push(colour.hair.lightnessLow - colour.rawWindow.low);
                offsetHighDist.push(colour.hair.lightnessHigh - colour.rawWindow.high);
              }
              // Root-to-tip travel, from the two end clusters.
              const clusters = colour.hair?.clusters ?? [];
              if (clusters.length >= 2) {
                const low = clusters[0].okLab;
                const high = clusters[clusters.length - 1].okLab;
                const lowC = chromaOf(low);
                const highC = chromaOf(high);
                chromaLowDist.push(lowC);
                chromaHighDist.push(highC);

                if (lowC >= HUE_FLOOR && highC >= HUE_FLOOR) {
                  // Shortest arc, so a pair straddling 0deg does not read as 350.
                  const delta = (((hueDegrees(high) - hueDegrees(low)) % 360) + 540) % 360 - 180;
                  hueTravelDist.push(delta);
                  chromaRatioDist.push(lowC / highC);
                  travelCount += 1;
                } else {
                  travelSkipped += 1;
                }
              }

              if (colour.window !== null) {
                clampedLowDist.push(colour.window.belowFraction);
                clampedHighDist.push(colour.window.aboveFraction);
                clampedLeftDist.push(colour.window.leftClamped);
                clampedRightDist.push(colour.window.rightClamped);
                // Unconditional, unlike the tail rows below: a side always has
                // a position in the window, whereas a tail only exists on
                // readings that have one. Skipping these on quiet readings
                // would average "sat inside the window" out of the record.
                leftP5Dist.push(colour.window.leftP5);
                leftP50Dist.push(colour.window.leftP50);
                rightP5Dist.push(colour.window.rightP5);
                rightP50Dist.push(colour.window.rightP50);
                leftSdDist.push(colour.window.leftSd);
                rightSdDist.push(colour.window.rightSd);
                windowLowDist.push(colour.window.low);
                windowHighDist.push(colour.window.high);
                // Only when there is a tail to describe. Pushing a zero for a
                // reading with nothing clamped would average "no tail" together
                // with "a flat tail", which are different findings.
                if (colour.window.belowFraction > 0) {
                  tailBelowDepthDist.push(colour.window.belowDepth);
                  tailBelowMaxDepthDist.push(colour.window.belowMaxDepth);
                  tailBelowP95Dist.push(colour.window.belowDepthP95);
                  tailBelowP99Dist.push(colour.window.belowDepthP99);
                  tailBelowCountDist.push(colour.window.belowCount);
                  tailBelowSpreadDist.push(colour.window.belowSpread);
                }
                if (colour.window.aboveFraction > 0) {
                  tailAboveDepthDist.push(colour.window.aboveDepth);
                  tailAboveSpreadDist.push(colour.window.aboveSpread);
                }
              }
            }

            // The lightness window D9 maps from, smoothed. Widened first if the
            // hair has too little tonal variation to stretch a ramp across.
            //
            // RAW p5-p95, not the D6-normalised one (SPEC section 8, step 2).
            // The shader compares each pixel's lightness straight off the frame
            // against this window, so the window has to be in that space too.
            // It was the normalised window until 2026-09-17, which put it off
            // the pixels by the subject's skin residual (0.5-21.5% of its width
            // on the six). The normalised percentiles are still measured and
            // still drive the colour reading; they no longer reach the render.
            // `hair != null` still gates it: an insufficient reading has no
            // raw window either.
            if (colour?.hair != null) {
              const measured = usableRange(colour.rawWindow.low, colour.rawWindow.high);
              range =
                range === null
                  ? measured
                  : {
                      low: range.low + (measured.low - range.low) * RANGE_SMOOTHING,
                      high: range.high + (measured.high - range.high) * RANGE_SMOOTHING,
                    };
            }
          }
          const colourMs = performance.now() - tColour;
          if (landed) colourCost.push(colourMs);
          timer.record('colour', colourMs);
          stages.colour = colourMs;
        } finally {
          // Unconditional, and after every use of the texture: close() releases
          // the mask's GPU resources.
          result.close();
          tCallbackEnd = performance.now();
        }
      });
      // What segmentForVideo does after our callback returns.
      if (tCallbackEnd >= 0) stages.afterCallback = performance.now() - tCallbackEnd;

      // Only fires if the callback never ran; leaving a query open would block
      // every later begin() and silently stop all GPU timing.
      gpuTimer.end();

      const now = performance.now();
      timer.record('iteration', now - tStart);
      meter.tick(now);
      budget.record(tStart, now - tStart, clock?.ticks ?? 0, stages, takeReadbackCost());

      if (now - lastReadout > READOUT_INTERVAL_MS) {
        lastReadout = now;
        const gpu = gpuTimer.snapshot();
        setState((prev) =>
          prev.phase === 'running'
            ? {
                ...prev,
                fps: meter.fps,
                meanIntervalMs: meter.meanIntervalMs,
                worstIntervalMs: meter.worstIntervalMs,
                maskSize,
                maskStorage: maskStorage === '' ? null : maskStorage,
                phases: timer.snapshot(),
                segmenters: liveSegmenterCount(),
                renderGraphs: liveRenderGraphCount(),
                iterationsPerSecond: meter.fps,
                distinctFramesPerSecond: frameMeter.fps,
                framesInFlight,
                worstFramesInFlight: graph.worstFramesInFlight,
                gpuLatencyMs: graph.gpuLatency,
                gpuTimingAvailable: gpuTimer.available,
                gpuInferenceMs: gpu.inference,
                gpuRenderMs: gpu.render,
                frameBudget: budget.report(gpuTimer.available ? gpu : null),
                faceAreaPx,
                faceHitRate: faceAttempts === 0 ? 0 : faceFound / faceAttempts,
                faceSkinPx: skinStats.hairPixels,
                skinRatio: skinRatioDist,
                skinAreaDist,
                faceAreaDist,
                skinOnlyCount,
                hairPixels: stats.hairPixels,
                faceNormalisedCoverage:
                  stats.hairPixels !== null && faceAreaPx !== null && faceAreaPx > 0
                    ? faceNormalisedCoverage(stats.hairPixels, {
                        areaPx: faceAreaPx,
                        width: 0,
                        height: 0,
                      })
                    : null,
                wobblePx: wobble.wobblePx,
                landmarkCostMs: { mean: landmarkCost.mean, worst: landmarkCost.worst },
                landmarkers: liveLandmarkerCount(),
                colour,
                hairBoxAreaPx: bounds.latest?.areaPx ?? null,
                gatherCostMs: { mean: gatherCost.mean, worst: gatherCost.worst },
                colourCostMs: { mean: colourCost.mean, worst: colourCost.worst },
                recolourRange: range,
                drawnTargetId,
                stability: {
                  chroma: chromaDist,
                  lightness: lightnessDist,
                  withinChromaSd: withinChroma.mean,
                  withinLightnessSd: withinLightness.mean,
                  rawHair: rawHairDist,
                  rawSkin: rawSkinDist,
                  skinLightness: skinLightnessDist,
                  skinChroma: skinChromaDist,
                  rawCorrelation: rawCorrelation.r,
                  rawCorrelationCount: rawCorrelation.count,
                  leftP5: leftP5Dist,
                  leftP50: leftP50Dist,
                  rightP5: rightP5Dist,
                  rightP50: rightP50Dist,
                  leftSd: leftSdDist,
                  rightSd: rightSdDist,
                  windowLow: windowLowDist,
                  windowHigh: windowHighDist,
                  clampedLow: clampedLowDist,
                  clampedHigh: clampedHighDist,
                  clampedLeft: clampedLeftDist,
                  clampedRight: clampedRightDist,
                  tailBelowDepth: tailBelowDepthDist,
                  tailBelowMaxDepth: tailBelowMaxDepthDist,
                  tailBelowP95: tailBelowP95Dist,
                  tailBelowP99: tailBelowP99Dist,
                  tailBelowCount: tailBelowCountDist,
                  tailBelowSpread: tailBelowSpreadDist,
                  tailAboveDepth: tailAboveDepthDist,
                  tailAboveSpread: tailAboveSpreadDist,
                  hueTravel: hueTravelDist,
                  chromaLowlight: chromaLowDist,
                  chromaHighlight: chromaHighDist,
                  chromaRatio: chromaRatioDist,
                  rawWindowWidth: rawWidthDist,
                  normWindowWidth: normWidthDist,
                  windowWidthRatio: widthRatioDist,
                  windowOffsetLow: offsetLowDist,
                  windowOffsetHigh: offsetHighDist,
                  travelCount,
                  travelSkipped,
                },
              }
            : prev,
        );
      }
    };

    // Warm the whole pipeline, for the same reason as the landmarker: the first
    // segmentForVideo pays initialisation (~1.9s worst observed) and leaving it
    // inside the measured window makes the inference mean unreadable.
    //
    // This warms more than the segmenter. The first run of every GPU path pays
    // one-off costs — program link, render target allocation, the first PBO and
    // the first fence — and the colour gather has all four. Paying them here
    // puts them in the startup the user is already waiting through, and keeps
    // them out of the phase means.
    try {
      segmenter.segmenter.segmentForVideo(video, performance.now(), (result) => {
        try {
          const categoryMask = result.categoryMask;
          if (categoryMask === undefined) return;

          const width = categoryMask.width;
          const height = categoryMask.height;
          graph.render(video, categoryMask.getAsWebGLTexture(), width, height, SelfieClass.Hair, {
            featherRadius: flags.featherRadius,
            showMask: flags.overlay,
            sync: false,
            flipMaskX: flags.flipMaskX,
            flipMaskY: flags.flipMaskY,
            // Warmup draws the diagnostic view: no target is picked yet, and no
            // colour reading exists to supply a lightness window.
            recolour: null,
            mirror: mirroredRef.current,
          });

          const feathered = graph.featheredMask;
          if (feathered === null) return;

          stats.measure(feathered, width, height);
          bounds.measure(feathered, width, height);
          sampler.measureHair(graph.frame, feathered, { x0: 0, y0: 0, x1: 1, y1: 1 }, 1);
          sampler.measureSkin(
            graph.frame,
            categoryMask.getAsWebGLTexture(),
            { x0: 0, y0: 0, x1: 1, y1: 1 },
            SelfieClass.FaceSkin,
            [flags.flipMaskX ? 1 : 0, flags.flipMaskY ? 1 : 0],
            null,
          );
        } finally {
          result.close();
        }
      });
    } catch {
      // Non-fatal; the loop reports its own failures.
    }
    if (superseded()) return;

    const source = onEachVideoFrame(video, onFrame, flags.clock);
    clock = source;
    sourceRef.current = source;

    setState((prev) => ({
      ...prev,
      phase: 'running',
      step: null,
      camera,
      cameraCapabilities,
      timing: source.timing,
      overlay: flags.overlay,
      featherRadius: flags.featherRadius,
      sync: flags.sync,
      flipMaskX: flags.flipMaskX,
      flipMaskY: flags.flipMaskY,
      gpuTimingAvailable: gpuTimer.available,
      landmarkHz: flags.landmarkHz,
      landmarkers: liveLandmarkerCount(),
      colourHz: sampler.available ? flags.colourHz : 0,
      maskStatsAvailable: stats.available,
      maskStatsReason: stats.unavailableReason,
      segmenters: liveSegmenterCount(),
      renderGraphs: liveRenderGraphCount(),
    }));
  }, [teardown]);

  startRef.current = () => {
    void start();
  };

  /**
   * Context loss takes the segmenter with it.
   *
   * MediaPipe's GL context is this canvas's context, so a lost context
   * invalidates its internal resources as well as ours. Partial recovery would
   * mean reasoning about which half of someone else's state survived, so this
   * tears down completely and restarts. The camera permission is already
   * granted, so the restart does not re-prompt.
   */
  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;

    const onLost = (event: Event): void => {
      // Without preventDefault the context is never restored at all.
      event.preventDefault();
      teardown();
      setState({
        ...INITIAL,
        phase: 'error',
        failure: 'context-lost',
        detail: 'The WebGL context was lost.',
      });
    };

    const onRestored = (): void => {
      startRef.current();
    };

    canvas.addEventListener('webglcontextlost', onLost);
    canvas.addEventListener('webglcontextrestored', onRestored);

    return () => {
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', onRestored);
    };
  }, [teardown]);

  useEffect(() => teardown, [teardown]);

  const setTarget = useCallback((id: string | null) => {
    const target = id === null ? null : (HAIR_TARGETS.find((entry) => entry.id === id) ?? null);
    targetRef.current = target;
    // Queued, not uploaded. The render loop owns the GL context.
    pendingRampRef.current =
      target === null ? null : { ramp: buildRamp(target), endSlopes: rampEndSlopes(target) };
    setState((prev) => ({ ...prev, targetId: target?.id ?? null }));
  }, []);

  // Display only (D12). Nothing queued and no GL touched here: the loop reads
  // the ref on its next frame, and nothing on the measurement path reads it.
  const setMirrored = useCallback((mirrored: boolean) => {
    mirroredRef.current = mirrored;
    setState((prev) => ({ ...prev, mirrored }));
  }, []);

  return {
    state,
    videoRef,
    canvasRef,
    start: () => {
      void start();
    },
    stop,
    setTarget,
    setMirrored,
  };
}
