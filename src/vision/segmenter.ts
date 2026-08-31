import { FilesetResolver, ImageSegmenter } from '@mediapipe/tasks-vision';

/**
 * Both paths are same-origin: the WASM and the .tflite are vendored into
 * public/ by scripts/vendor-mediapipe.mjs. Nothing in the camera path talks to
 * another origin — see the privacy-boundary skill.
 */
const WASM_DIR = '/mediapipe/wasm';
const MODEL_PATH = '/models/selfie_multiclass_256x256.tflite';

export type SegmenterDelegate = 'GPU' | 'CPU';

export interface HairSegmenter {
  readonly segmenter: ImageSegmenter;
  /** Which delegate actually initialised. Worth surfacing — CPU is much slower. */
  readonly delegate: SegmenterDelegate;
  close(): void;
}

async function create(
  delegate: SegmenterDelegate,
  canvas: HTMLCanvasElement,
): Promise<ImageSegmenter> {
  const fileset = await FilesetResolver.forVisionTasks(WASM_DIR);

  return ImageSegmenter.createFromOptions(fileset, {
    // Binding the task to our visible canvas is what makes the mask usable
    // without a CPU round-trip: MediaPipe initialises WebGL2 on this canvas,
    // so getAsWebGLTexture() returns a texture in the context we render with.
    // WebGL has no way to share a texture between contexts, so this is not an
    // optimisation but the only route.
    //
    // The canvas must not already carry a 2D context — MediaPipe throws.
    canvas,
    baseOptions: {
      modelAssetPath: MODEL_PATH,
      delegate,
    },
    runningMode: 'VIDEO',
    outputCategoryMask: true,
    outputConfidenceMasks: false,
  });
}

/**
 * The GPU delegate is what makes the measured 30-38fps possible, but it fails
 * outright on some drivers and in software-rendered browsers. Falling back to
 * CPU keeps the app usable there instead of showing a load error; the caller
 * gets told which one it got so the UI can be honest about the framerate.
 */
/**
 * How many segmenters currently exist.
 *
 * Two of these means two inference passes competing for one GPU on the same
 * video, which halves throughput and is invisible in a profile — it just looks
 * like everything got slower. Cheap to count, so count it.
 */
let live = 0;

export function liveSegmenterCount(): number {
  return live;
}

export async function createHairSegmenter(canvas: HTMLCanvasElement): Promise<HairSegmenter> {
  let segmenter: ImageSegmenter;
  let delegate: SegmenterDelegate = 'GPU';

  try {
    segmenter = await create('GPU', canvas);
  } catch {
    // Still works: getAsWebGLTexture() uploads when the mask only exists as a
    // CPU array. It costs an upload per frame instead of costing nothing, so
    // the delegate is surfaced in the diagnostics rather than hidden.
    segmenter = await create('CPU', canvas);
    delegate = 'CPU';
  }

  live += 1;
  let closed = false;

  return {
    segmenter,
    delegate,
    close: () => {
      // Guard the decrement: close() gets called from teardown paths that can
      // legitimately run more than once, and a negative count would make the
      // diagnostic useless exactly when it is being trusted.
      if (closed) return;
      closed = true;
      live -= 1;
      segmenter.close();
    },
  };
}
