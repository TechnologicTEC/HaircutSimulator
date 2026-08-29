/**
 * Camera acquisition and the failure modes that actually happen.
 *
 * getUserMedia rejects with a DOMException whose `name` carries the useful
 * information and whose `message` is browser-specific prose. We map name to a
 * closed set of kinds so the UI can write real copy for each, rather than
 * printing a raw exception at the user.
 */

export type CameraFailure =
  /** Page is not on HTTPS or localhost, so the API is not exposed at all. */
  | 'insecure-context'
  /** Browser has no getUserMedia. */
  | 'unsupported'
  /** User said no, or a policy said no on their behalf. */
  | 'denied'
  /** No camera attached. */
  | 'not-found'
  /** Camera exists but another application is holding it. */
  | 'in-use'
  /** Camera exists but cannot satisfy the requested constraints. */
  | 'unusable-constraints'
  /** The stream started and then stopped — unplugged, or taken over. */
  | 'disconnected'
  | 'unknown';

export class CameraError extends Error {
  readonly kind: CameraFailure;

  constructor(kind: CameraFailure, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'CameraError';
    this.kind = kind;
  }
}

function classify(err: unknown): CameraFailure {
  if (!(err instanceof DOMException)) return 'unknown';

  switch (err.name) {
    // Firefox and Safari still emit the legacy aliases in some versions.
    case 'NotAllowedError':
    case 'PermissionDeniedError':
    case 'SecurityError':
      return 'denied';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return 'not-found';
    // NotReadableError is the camera-in-use case on Chrome and Firefox.
    // Windows in particular hands a camera to one process exclusively, so this
    // fires whenever Teams, Zoom or the Camera app got there first.
    case 'NotReadableError':
    case 'TrackStartError':
    case 'AbortError':
      return 'in-use';
    case 'OverconstrainedError':
    case 'ConstraintNotSatisfiedError':
      return 'unusable-constraints';
    default:
      return 'unknown';
  }
}

/** 640x480 is the resolution every number in SPEC §4 was measured at. */
export const CAMERA_CONSTRAINTS: MediaStreamConstraints = {
  video: {
    width: { ideal: 640 },
    height: { ideal: 480 },
    facingMode: 'user',
  },
  audio: false,
};

export async function openCamera(
  constraints: MediaStreamConstraints = CAMERA_CONSTRAINTS,
): Promise<MediaStream> {
  if (!window.isSecureContext) {
    throw new CameraError(
      'insecure-context',
      'Camera access needs a secure context. Serve the app over HTTPS or localhost.',
    );
  }

  if (typeof navigator.mediaDevices?.getUserMedia !== 'function') {
    throw new CameraError('unsupported', 'This browser does not support camera capture.');
  }

  try {
    return await navigator.mediaDevices.getUserMedia(constraints);
  } catch (err) {
    const kind = classify(err);
    throw new CameraError(kind, err instanceof Error ? err.message : 'Camera failed to open.', {
      cause: err,
    });
  }
}

export function stopStream(stream: MediaStream | null): void {
  stream?.getTracks().forEach((track) => track.stop());
}

/** What the camera actually negotiated, which is not necessarily what was asked for. */
export interface CameraSettings {
  width: number | null;
  height: number | null;
  frameRate: number | null;
}

/**
 * Read the negotiated track settings.
 *
 * CAMERA_CONSTRAINTS asks with `ideal`, which is a preference, not a
 * requirement — the camera is free to hand back something else and does. Frame
 * rate especially: many webcams drop to 15fps in low light to keep exposure up,
 * without telling anyone. Any statement about a frame-rate ceiling that has not
 * read this number is a guess.
 */
export function readCameraSettings(stream: MediaStream): CameraSettings | null {
  const track = stream.getVideoTracks()[0];
  if (track === undefined) return null;

  const settings = track.getSettings();
  return {
    width: settings.width ?? null,
    height: settings.height ?? null,
    frameRate: settings.frameRate ?? null,
  };
}

/**
 * Attach the stream to a video element and wait until it has real dimensions.
 *
 * `play()` resolving is not enough — videoWidth/videoHeight can still be 0 at
 * that point, and sizing a canvas to 0 produces a silently blank app.
 */
export async function attachStream(video: HTMLVideoElement, stream: MediaStream): Promise<void> {
  video.srcObject = stream;
  video.muted = true;
  video.playsInline = true;

  if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
    await new Promise<void>((resolve, reject) => {
      const onReady = (): void => {
        cleanup();
        resolve();
      };
      const onError = (): void => {
        cleanup();
        reject(new CameraError('unknown', 'The video element failed to load the camera stream.'));
      };
      const cleanup = (): void => {
        video.removeEventListener('loadeddata', onReady);
        video.removeEventListener('error', onError);
      };
      video.addEventListener('loadeddata', onReady, { once: true });
      video.addEventListener('error', onError, { once: true });
    });
  }

  await video.play();
}
