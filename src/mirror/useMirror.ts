import { useCallback, useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import {
  CameraError,
  attachStream,
  openCamera,
  readCameraSettings,
  stopStream,
} from '../vision/camera';
import type { CameraFailure, CameraSettings } from '../vision/camera';
import { createHairSegmenter, liveSegmenterCount } from '../vision/segmenter';
import type { HairSegmenter, SegmenterDelegate } from '../vision/segmenter';
import { onEachVideoFrame } from '../vision/frameSource';
import type { FrameSource, FrameTiming } from '../vision/frameSource';
import { describeMaskStorage } from '../vision/maskStorage';
import { SelfieClass } from '../vision/classes';
import { acquireGl } from '../pipeline/gl';
import { RenderGraph, liveRenderGraphCount } from '../pipeline/renderGraph';
import { GpuTimer } from '../pipeline/gpuProbe';
import { FpsMeter } from '../shared/fps';
import { PhaseTimer } from './phases';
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
}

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
};

/** Publish to React at 4Hz. Re-rendering per frame would distort the number being measured. */
const READOUT_INTERVAL_MS = 250;

export function useMirror(): {
  state: MirrorState;
  videoRef: RefObject<HTMLVideoElement | null>;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  start: () => void;
  stop: () => void;
} {
  const [state, setState] = useState<MirrorState>(INITIAL);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const streamRef = useRef<MediaStream | null>(null);
  const segmenterRef = useRef<HairSegmenter | null>(null);
  const sourceRef = useRef<FrameSource | null>(null);
  const graphRef = useRef<RenderGraph | null>(null);
  const gpuTimerRef = useRef<GpuTimer | null>(null);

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

    setState({ ...INITIAL, phase: 'starting', step: 'model' });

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
      stream = await openCamera();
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
    const flags = readDevFlags(window.location.search);

    const meter = new FpsMeter();
    // Counted separately from loop iterations. With ?clock=unguarded the loop
    // runs at display rate while the camera delivers at its own, so a gap
    // between these two is inference being spent on frames already segmented.
    const frameMeter = new FpsMeter();
    const timer = new PhaseTimer();
    const gpuTimer = new GpuTimer(gl);
    gpuTimerRef.current = gpuTimer;

    let lastReadout = 0;
    let maskSize = '';
    let maskStorage = '';
    let lastVideoTime = -1;
    let framesInFlight = 0;

    const onFrame = (): void => {
      const tStart = performance.now();

      if (video.currentTime !== lastVideoTime) {
        lastVideoTime = video.currentTime;
        frameMeter.tick(tStart);
      }

      gpuTimer.poll();
      // Two sequential spans, never nested: this one ends the moment the
      // callback is entered, before the render span begins.
      gpuTimer.begin('inference');

      segmenter.segmenter.segmentForVideo(video, tStart, (result) => {
        const tCallback = performance.now();
        gpuTimer.end();
        timer.record('inference', tCallback - tStart);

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

          gpuTimer.begin('render');
          const drawn = graph.render(video, maskTexture, width, height, SelfieClass.Hair, {
            featherRadius: flags.featherRadius,
            showMask: flags.overlay,
            sync: flags.sync,
            flipMaskX: flags.flipMaskX,
            flipMaskY: flags.flipMaskY,
          });
          gpuTimer.end();

          timer.record('feather', drawn.featherMs);
          timer.record('composite', drawn.compositeMs);
          timer.record('sync', drawn.syncMs);
          framesInFlight = drawn.framesInFlight;
        } finally {
          // Unconditional, and after every use of the texture: close() releases
          // the mask's GPU resources.
          result.close();
        }
      });

      // Only fires if the callback never ran; leaving a query open would block
      // every later begin() and silently stop all GPU timing.
      gpuTimer.end();

      const now = performance.now();
      timer.record('iteration', now - tStart);
      meter.tick(now);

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
              }
            : prev,
        );
      }
    };

    const source = onEachVideoFrame(video, onFrame, flags.clock);
    sourceRef.current = source;

    setState((prev) => ({
      ...prev,
      phase: 'running',
      step: null,
      camera,
      timing: source.timing,
      overlay: flags.overlay,
      featherRadius: flags.featherRadius,
      sync: flags.sync,
      flipMaskX: flags.flipMaskX,
      flipMaskY: flags.flipMaskY,
      gpuTimingAvailable: gpuTimer.available,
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

  return {
    state,
    videoRef,
    canvasRef,
    start: () => {
      void start();
    },
    stop,
  };
}
