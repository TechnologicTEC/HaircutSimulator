import type { SelfieClass } from './classes';

/**
 * A single-class mask at whatever resolution MediaPipe returned.
 *
 * `data` is always `Float32Array` in 0..1 — never a boolean array, never
 * `Uint8Array`, even here where every value happens to be exactly 0 or 1.
 * Measured edge softness on the raw category mask is 0.0% (SPEC §4): the model
 * output is strictly binary, and real hair edges are not. Feathering is
 * therefore mandatory rather than optional (D3), and it lands in the WebGL
 * pipeline. Typing the mask as float from the moment it is extracted is what
 * stops a binary assumption from being baked in before that happens.
 */
export interface ClassMask {
  readonly data: Float32Array;
  readonly width: number;
  readonly height: number;
}

/**
 * Turn MediaPipe's per-pixel class indices into a float mask for one class.
 *
 * NOT IN THE PER-FRAME PATH, and must not be put back into it. Reaching this
 * function means calling `getAsUint8Array()`, which forces a GPU->CPU sync
 * measured at 25.66ms of a 30.34ms frame — see the D1 amendment in
 * docs/SPEC.md. The live pipeline samples the mask as a texture and never
 * brings it to the CPU.
 *
 * Retained because colour measurement (D6) will need mask-aligned CPU samples
 * at some point, and that is a per-measurement cost rather than a per-frame
 * one. If that turns out not to be how D6 lands, delete this and its tests.
 *
 * `width`/`height` are always passed in from `categoryMask.width/height`. The
 * model runs at 256x256 internally but MediaPipe upscales the mask to input
 * resolution — measured at 640x480 for 640x480 input (SPEC §4). Nothing
 * downstream may assume 256x256.
 *
 * `into` lets the caller reuse one buffer across frames. At 640x480 a fresh
 * Float32Array is 1.2MB per frame; at 30fps that is 37MB/s of garbage for no
 * reason.
 */
export function extractClassMask(
  categories: Uint8Array,
  width: number,
  height: number,
  target: SelfieClass,
  into?: Float32Array,
): ClassMask {
  const length = width * height;

  if (categories.length < length) {
    throw new Error(
      `Category mask is ${categories.length} px, expected at least ${length} for ${width}x${height}.`,
    );
  }

  const data = into !== undefined && into.length === length ? into : new Float32Array(length);

  for (let i = 0; i < length; i++) {
    data[i] = categories[i] === target ? 1 : 0;
  }

  return { data, width, height };
}
