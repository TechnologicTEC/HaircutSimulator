import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';

/**
 * Studio's own face landmarker, for the yaw guidance.
 *
 * Not Mirror's instance and not `src/vision/faceLandmarker.ts`'s factory: Studio
 * keeps its capture path separate from Mirror's (privacy note, decision 1), and
 * it needs the facial transformation matrix, which Mirror switches off because
 * nothing there uses it. Same vendored runtime and model files, loaded from this
 * origin: no network call leaves the machine for them.
 *
 * Nothing it computes is sent anywhere. The guidance only shows the yaw; it
 * never fires the shutter (reporter, 2026-09-26).
 */

const WASM_DIR = '/mediapipe/wasm';
const MODEL_PATH = '/models/face_landmarker.task';

export async function createStudioLandmarker(
  runningMode: 'VIDEO' | 'IMAGE' = 'VIDEO',
): Promise<FaceLandmarker> {
  const fileset = await FilesetResolver.forVisionTasks(WASM_DIR);
  return await FaceLandmarker.createFromOptions(fileset, {
    canvas: new OffscreenCanvas(1, 1),
    baseOptions: { modelAssetPath: MODEL_PATH, delegate: 'GPU' },
    runningMode,
    numFaces: 1,
    outputFaceBlendshapes: false,
    outputFacialTransformationMatrixes: true,
  });
}
