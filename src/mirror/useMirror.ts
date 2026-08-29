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
import { extractClassMask } from '../vision/mask';
import { FpsMeter } from '../shared/fps';
import { PhaseTimer } from './phases';
import type { PhaseReport } from './phases';
import { readDevFlags } from './devFlags';
import { MaskOverlayRenderer } from './maskOverlay';

export type MirrorPhase = 'idle' | 'starting' | 'running' | 'error';

export type MirrorFailure = CameraFailure | 'model';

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
  overlay: boolean;
  phases: PhaseReport | null;
  /** Which backing store the mask arrived in, probed before we touch it. */
  maskStorage: string | null;
  /** Share of frames where getAsUint8Array handed back a different object. */
  readbackAllocShare: number;
  /** Times the Float32 mask buffer was reallocated. Should be 1, at startup. */
  maskAllocations: number;
}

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
  overlay: true,
  phases: null,
  maskStorage: null,
  readbackAllocShare: 0,
  maskAllocations: 0,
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
  const maskBufferRef = useRef<Float32Array | null>(null);
  const rendererRef = useRef<MaskOverlayRenderer | null>(null);

  // Set synchronously on entry to start(), unlike the old liveRef which was
  // only set after two awaits — leaving the whole model-load window unguarded.
  const busyRef = useRef(false);
  // Bumped by every teardown, so a start() in flight can detect it was
  // superseded and bail rather than leaving an orphan running.
  const runIdRef = useRef(0);

  const teardown = useCallback(() => {
    runIdRef.current += 1;
    busyRef.current = false;

    sourceRef.current?.stop();
    sourceRef.current = null;

    stopStream(streamRef.current);
    streamRef.current = null;

    segmenterRef.current?.close();
    segmenterRef.current = null;

    const video = videoRef.current;
    if (video !== null) {
      video.srcObject = null;
    }

    maskBufferRef.current = null;
    rendererRef.current = null;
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

    setState({ ...INITIAL, phase: 'starting', step: 'model' });

    let segmenter: HairSegmenter;
    try {
      segmenter = await createHairSegmenter();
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

    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (video === null || canvas === null) {
      teardown();
      return;
    }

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

    const ctx = canvas.getContext('2d');
    if (ctx === null) {
      fail('unknown', '2D canvas context unavailable.');
      return;
    }

    const camera = readCameraSettings(stream);
    const flags = readDevFlags(window.location.search);

    const renderer = new MaskOverlayRenderer();
    rendererRef.current = renderer;

    const meter = new FpsMeter();
    const timer = new PhaseTimer();

    let lastReadout = 0;
    let maskSize = '';
    let maskStorage = '';

    // Allocation probe. If MediaPipe hands back a different object every frame,
    // that is 307,200 bytes of garbage per frame and there is no reusable-buffer
    // fix on this side of the API. Holding one previous reference is enough to
    // compare identity and costs one array's worth of retention.
    let lastBytes: Uint8Array | null = null;
    let frames = 0;
    let freshBuffers = 0;
    let maskAllocations = 0;

    const onFrame = (): void => {
      const tStart = performance.now();

      segmenter.segmenter.segmentForVideo(video, tStart, (result) => {
        const tCallback = performance.now();
        timer.record('inference', tCallback - tStart);

        try {
          const categoryMask = result.categoryMask;
          if (categoryMask === undefined) return;

          // Probe before touching the mask: getAsUint8Array populates the CPU
          // store, so asking afterwards would always answer "uint8" and tell us
          // nothing about where it started.
          if (maskStorage === '') {
            maskStorage = describeMaskStorage(categoryMask);
          }

          // Never hardcode 256x256. The model runs at 256x256 internally but
          // MediaPipe upscales to input resolution (SPEC §4).
          const width = categoryMask.width;
          const height = categoryMask.height;

          const tReadback = performance.now();
          const bytes = categoryMask.getAsUint8Array();
          timer.record('readback', performance.now() - tReadback);

          frames += 1;
          if (bytes !== lastBytes) {
            freshBuffers += 1;
            lastBytes = bytes;
          }

          const previousBuffer = maskBufferRef.current;
          const tExtract = performance.now();
          const mask = extractClassMask(
            bytes,
            width,
            height,
            SelfieClass.Hair,
            previousBuffer ?? undefined,
          );
          timer.record('extract', performance.now() - tExtract);

          if (mask.data !== previousBuffer) {
            maskAllocations += 1;
          }
          maskBufferRef.current = mask.data;
          maskSize = `${width}x${height}`;

          if (flags.overlay) {
            const overlayTiming = renderer.draw(ctx, video, mask);
            timer.record('alpha', overlayTiming.alphaMs);
            timer.record('blit', overlayTiming.blitMs);
          } else {
            timer.record('alpha', 0);
            timer.record('blit', renderer.drawFrameOnly(ctx, video));
          }
        } finally {
          // Unconditional. Leaking these stalls the pipeline within seconds.
          result.close();
        }
      });

      const now = performance.now();
      timer.record('iteration', now - tStart);
      meter.tick(now);

      if (now - lastReadout > READOUT_INTERVAL_MS) {
        lastReadout = now;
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
                readbackAllocShare: frames === 0 ? 0 : freshBuffers / frames,
                maskAllocations,
                segmenters: liveSegmenterCount(),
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
      segmenters: liveSegmenterCount(),
    }));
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
