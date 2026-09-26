import { useCallback, useEffect, useRef, useState } from 'react';
import type { FaceLandmarker } from '@mediapipe/tasks-vision';
import {
  attachStream,
  CameraError,
  cameraConstraints,
  openCamera,
  stopStream,
  type CameraFailure,
} from '../vision/camera';
import { captureSquare, squareCrop, type CropRect } from './crop';
import { createStudioLandmarker } from './landmarker';
import { faceCentreX, yawFromMatrix } from './yaw';

/**
 * Studio's own camera: its own stream, video element, landmarker and capture
 * canvas (privacy note, decision 1). Opened on mount and released on unmount;
 * App unmounts Mirror before mounting Studio, so Mirror has released the camera
 * before this asks for it (reporter, 2026-09-26: D10 is out of v1, the modes do
 * not share a camera).
 *
 * `src/vision/camera.ts` is used for opening and attaching the stream: that is
 * code, not state, and nothing it holds is shared.
 */

/** Guidance cadence. Mirror's landmarker runs at 10 Hz for the same reason: a hint, not a measurement. */
const LANDMARK_INTERVAL_MS = 90;

export interface Guidance {
  /** Degrees, negative to the user's left; null when no face is found. */
  readonly yaw: number | null;
  /** Normalised face centre in the unmirrored frame, or null. */
  readonly centreX: number | null;
}

export type CameraPhase =
  | { readonly phase: 'starting' }
  | { readonly phase: 'running'; readonly width: number; readonly height: number }
  | { readonly phase: 'error'; readonly kind: CameraFailure; readonly detail: string };

export interface Captured {
  readonly blob: Blob;
  readonly yaw: number | null;
}

export function useStudioCamera(live: boolean) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const landmarkerRef = useRef<FaceLandmarker | null>(null);
  const guidanceRef = useRef<Guidance>({ yaw: null, centreX: null });
  // Set while the shutter encodes: the guidance loop stands aside (see capture).
  const capturingRef = useRef(false);
  const [camera, setCamera] = useState<CameraPhase>({ phase: 'starting' });
  const [guidance, setGuidance] = useState<Guidance>({ yaw: null, centreX: null });
  const [guidanceError, setGuidanceError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let stream: MediaStream | null = null;
    let landmarker: FaceLandmarker | null = null;

    const open = async (): Promise<void> => {
      try {
        stream = await openCamera(cameraConstraints());
        // Cleanup may have run while the camera was opening, with no stream
        // yet to stop: stop this one here, or it stays live.
        if (cancelled) {
          stopStream(stream);
          return;
        }
        const video = videoRef.current;
        if (video === null) return;
        await attachStream(video, stream);
        if (cancelled) return;
        setCamera({ phase: 'running', width: video.videoWidth, height: video.videoHeight });
      } catch (err) {
        if (cancelled) return;
        setCamera({
          phase: 'error',
          kind: err instanceof CameraError ? err.kind : 'unknown',
          detail: err instanceof Error ? err.message : String(err),
        });
        return;
      }
      try {
        landmarker = await createStudioLandmarker('VIDEO');
        if (cancelled) {
          landmarker.close();
          landmarker = null;
          return;
        }
        landmarkerRef.current = landmarker;
      } catch (err) {
        if (cancelled) return;
        // The camera still works; only the guidance is missing. Capture stays
        // available, centred on the frame.
        setGuidanceError(err instanceof Error ? err.message : String(err));
      }
    };
    void open();

    return () => {
      cancelled = true;
      landmarkerRef.current = null;
      landmarker?.close();
      stopStream(stream);
      const video = videoRef.current;
      if (video !== null) video.srcObject = null;
    };
  }, []);

  // The guidance loop runs only while the live preview is showing.
  useEffect(() => {
    if (!live || camera.phase !== 'running') return;
    let frame = 0;
    let last = 0;
    const tick = (now: number): void => {
      frame = requestAnimationFrame(tick);
      const video = videoRef.current;
      const landmarker = landmarkerRef.current;
      if (video === null || landmarker === null || now - last < LANDMARK_INTERVAL_MS) return;
      if (capturingRef.current) return;
      if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
      last = now;
      const result = landmarker.detectForVideo(video, now);
      const matrix = result.facialTransformationMatrixes?.[0];
      const points = result.faceLandmarks[0];
      const next: Guidance =
        matrix === undefined || points === undefined
          ? { yaw: null, centreX: null }
          : { yaw: yawFromMatrix(matrix.data), centreX: faceCentreX(points) };
      guidanceRef.current = next;
      setGuidance(next);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [live, camera.phase]);

  const cropRect = useCallback((): CropRect | null => {
    const video = videoRef.current;
    if (video === null || video.videoWidth === 0) return null;
    return squareCrop(video.videoWidth, video.videoHeight, guidanceRef.current.centreX);
  }, []);

  /**
   * One press of the shutter. Nothing is sent: this only makes the still for
   * review. The guidance loop is paused while the PNG encodes: with the
   * landmarker running at 10 Hz beside it, click-to-review measured 1.4-1.6 s
   * and up to 8.6 s on the mock suite (2026-09-26).
   */
  const capture = useCallback(async (): Promise<Captured | null> => {
    const video = videoRef.current;
    const rect = cropRect();
    if (video === null || rect === null) return null;
    const yaw = guidanceRef.current.yaw;
    capturingRef.current = true;
    try {
      return { blob: await captureSquare(video, rect), yaw };
    } finally {
      capturingRef.current = false;
    }
  }, [cropRect]);

  return { videoRef, camera, guidance, guidanceError, cropRect, capture };
}
