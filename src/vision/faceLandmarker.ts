import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';

/**
 * Face landmarks, for the face-area denominator in D2 coverage.
 *
 * Deliberately on its own OffscreenCanvas rather than the visible one the
 * segmenter and render graph share.
 *
 * FaceLandmarkerResult is `NormalizedLandmark[][]` — plain numbers, with no
 * texture variant the way MPMask has one. So there is nothing here to share
 * with the render graph, and putting a second MediaPipe task on the visible
 * canvas's context would double the amount of global GL state the render graph
 * has to defend itself against every frame for no gain. Each task uploads the
 * video frame itself regardless, so a separate context costs no extra upload.
 */

const WASM_DIR = '/mediapipe/wasm';
const MODEL_PATH = '/models/face_landmarker.task';

export interface FaceLandmarks {
  readonly landmarker: FaceLandmarker;
  close(): void;
}

let live = 0;

export function liveLandmarkerCount(): number {
  return live;
}

export async function createFaceLandmarker(confidence = 0.5): Promise<FaceLandmarks> {
  const fileset = await FilesetResolver.forVisionTasks(WASM_DIR);

  const landmarker = await FaceLandmarker.createFromOptions(fileset, {
    canvas: new OffscreenCanvas(1, 1),
    baseOptions: {
      modelAssetPath: MODEL_PATH,
      delegate: 'GPU',
    },
    runningMode: 'VIDEO',
    numFaces: 1,
    // All three default to 0.5 and are set explicitly so ?facethresh can move
    // them. Detection finds a face from scratch; presence and tracking decide
    // whether an already-found face is still there, which is the path that
    // matters when the landmarker runs below frame rate.
    minFaceDetectionConfidence: confidence,
    minFacePresenceConfidence: confidence,
    minTrackingConfidence: confidence,
    // Both off. Blendshapes and the transformation matrix are additional
    // outputs to compute and transfer, and nothing needs them — the face
    // polygon is all D2 asks for.
    outputFaceBlendshapes: false,
    outputFacialTransformationMatrixes: false,
  });

  live += 1;
  let closed = false;

  return {
    landmarker,
    close: () => {
      if (closed) return;
      closed = true;
      live -= 1;
      landmarker.close();
    },
  };
}
