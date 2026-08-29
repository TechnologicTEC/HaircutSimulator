import type { ClassMask } from '../vision/mask';

/**
 * TODO(D1): temporary CPU overlay. Delete this file when the WebGL2 pipeline
 * lands in src/pipeline/.
 *
 * D1 says per-pixel work runs in a fragment shader, never a JS loop. There is
 * no shader yet — that is the next task — and this exists only so the mask is
 * visible before then. It is deliberately the cheapest thing that can work:
 *
 *   - one Float32 -> alpha byte write per mask pixel, nothing else
 *   - no blur, no OKLab, no colour arithmetic. Those are precisely what cost
 *     the measured 36fps -> 13fps in SPEC §4, and none of them happen here
 *   - RGB is written once when the buffer is allocated, not per frame
 *   - the ImageData is retained across frames, not reallocated
 *   - scaling and compositing are handed to the browser's accelerated canvas
 *
 * Note the upscale in the final drawImage bilinearly softens the mask edge.
 * That is display interpolation, not feathering. Feathering (D3) is still
 * entirely unimplemented and belongs in the shader.
 */

/** Overlay tint. Reads clearly on hair of any colour, dark or light. */
const TINT = { r: 111, g: 215, b: 224 } as const;
const STRENGTH = 0.55;

/**
 * Split so the two halves can be attributed separately: `alphaMs` is a JS loop
 * over mask pixels, `blitMs` is canvas work. They have completely different
 * fixes, so a single "overlay" number would not say which to pursue.
 *
 * `blitMs` measures command submission, not GPU completion — see the hazard
 * note in phases.ts.
 */
export interface OverlayTiming {
  alphaMs: number;
  blitMs: number;
}

export class MaskOverlayRenderer {
  private readonly buffer: HTMLCanvasElement = document.createElement('canvas');
  private readonly bufferCtx: CanvasRenderingContext2D;
  private image: ImageData | null = null;

  constructor() {
    const ctx = this.buffer.getContext('2d');
    if (ctx === null) {
      throw new Error('2D canvas context unavailable.');
    }
    this.bufferCtx = ctx;
  }

  private ensureBuffer(width: number, height: number): ImageData {
    if (this.image !== null && this.image.width === width && this.image.height === height) {
      return this.image;
    }

    this.buffer.width = width;
    this.buffer.height = height;

    const image = this.bufferCtx.createImageData(width, height);
    // RGB never changes, so pay for it once per resize rather than per frame.
    const px = image.data;
    for (let p = 0; p < px.length; p += 4) {
      px[p] = TINT.r;
      px[p + 1] = TINT.g;
      px[p + 2] = TINT.b;
    }
    this.image = image;
    return image;
  }

  /**
   * Draw the camera frame with the mask laid over it.
   *
   * Horizontally flipped, because this is the Mirror. An unflipped self-view
   * reads as video of someone else, not as a mirror.
   */
  draw(target: CanvasRenderingContext2D, frame: CanvasImageSource, mask: ClassMask): OverlayTiming {
    const image = this.ensureBuffer(mask.width, mask.height);
    const px = image.data;
    const values = mask.data;

    const t0 = performance.now();
    for (let i = 0, p = 3; i < values.length; i++, p += 4) {
      px[p] = values[i] * STRENGTH * 255;
    }
    const t1 = performance.now();

    this.bufferCtx.putImageData(image, 0, 0);

    const { canvas } = target;
    target.setTransform(-1, 0, 0, 1, canvas.width, 0);
    target.drawImage(frame, 0, 0, canvas.width, canvas.height);
    target.drawImage(this.buffer, 0, 0, canvas.width, canvas.height);
    target.setTransform(1, 0, 0, 1, 0, 0);
    const t2 = performance.now();

    return { alphaMs: t1 - t0, blitMs: t2 - t1 };
  }

  /** Draw the camera frame only. The control for ?overlay=off. */
  drawFrameOnly(target: CanvasRenderingContext2D, frame: CanvasImageSource): number {
    const t0 = performance.now();
    const { canvas } = target;
    target.setTransform(-1, 0, 0, 1, canvas.width, 0);
    target.drawImage(frame, 0, 0, canvas.width, canvas.height);
    target.setTransform(1, 0, 0, 1, 0, 0);
    return performance.now() - t0;
  }
}
