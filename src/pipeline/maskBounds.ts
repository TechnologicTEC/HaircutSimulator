import fullscreenVert from './shaders/fullscreen.vert?raw';
import reduceBoundsFrag from './shaders/reduceBounds.frag?raw';
import { createProgram, drawFullscreen, uniforms } from './gl';
import type { UniformMap } from './gl';
import { AsyncReadback } from './asyncReadback';
import { ReductionPyramid, hasFloatTargets } from './reduction';

/**
 * Bounding box of the hair mask, computed on the GPU and read back async.
 *
 * This is what makes D8 achievable rather than aspirational: it tells the
 * sampler where the hair actually is, so a fixed number of sample slots can be
 * spent inside that region instead of scattered across a frame that is mostly
 * background.
 *
 * Runs at the colour cadence (a few Hz), not per frame. A bounding box moves
 * with the head, which is slow, and the sampler tolerates a stale box: a box
 * lagging the head by a frame or two costs a few samples at one edge.
 */

/** Matches EMPTY in reduceBounds.frag; anything above half of it is the no-hair sentinel. */
const EMPTY_SENTINEL = 5.0e8;

/**
 * Mask value above which a texel counts as hair for the box.
 *
 * Deliberately higher than "not zero". The mask is feathered (D3), so its edge
 * is a gradient; a threshold near zero would grow the box by the feather radius
 * on every side and dilute exactly the density this exists to raise.
 */
const HAIR_THRESHOLD = 0.5;

export interface MaskBox {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly width: number;
  readonly height: number;
  readonly areaPx: number;
}

export class MaskBounds {
  private readonly program: WebGLProgram | null;
  private readonly locations: UniformMap;
  private readonly pyramid: ReductionPyramid | null;
  private readonly readback: AsyncReadback<null> | null;
  private readonly vao: WebGLVertexArrayObject | null;
  private box: MaskBox | null = null;

  readonly available: boolean;

  constructor(private readonly gl: WebGL2RenderingContext) {
    if (!hasFloatTargets(gl)) {
      this.available = false;
      this.program = null;
      this.locations = {};
      this.pyramid = null;
      this.readback = null;
      this.vao = null;
      return;
    }

    this.program = createProgram(gl, fullscreenVert, reduceBoundsFrag, 'reduceBounds');
    this.locations = uniforms(gl, this.program, [
      'uSource',
      'uSourceSize',
      'uFirstLevel',
      'uThreshold',
    ]);
    this.pyramid = new ReductionPyramid(gl);
    this.readback = new AsyncReadback<null>(gl);
    this.vao = gl.createVertexArray();
    this.available = true;
  }

  /** Run the reduction and queue a readback. Caller resets its own GL state after. */
  measure(maskTexture: WebGLTexture, width: number, height: number): void {
    const { gl, program, pyramid, readback } = this;
    if (program === null || pyramid === null || readback === null) return;

    this.collect();

    const levels = pyramid.levels(width, height);
    if (levels.length === 0) return;

    gl.bindVertexArray(this.vao);
    gl.disable(gl.BLEND);
    gl.disable(gl.SCISSOR_TEST);
    gl.useProgram(program);
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(this.locations.uSource ?? null, 0);
    gl.uniform1f(this.locations.uThreshold ?? null, HAIR_THRESHOLD);

    let sourceTexture = maskTexture;
    let sourceWidth = width;
    let sourceHeight = height;

    for (let i = 0; i < levels.length; i++) {
      const target = levels[i];
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
      gl.viewport(0, 0, target.width, target.height);
      gl.bindTexture(gl.TEXTURE_2D, sourceTexture);
      gl.uniform2i(this.locations.uSourceSize ?? null, sourceWidth, sourceHeight);
      gl.uniform1i(this.locations.uFirstLevel ?? null, i === 0 ? 1 : 0);
      drawFullscreen(gl);

      sourceTexture = target.texture;
      sourceWidth = target.width;
      sourceHeight = target.height;
    }

    const final = levels[levels.length - 1];
    gl.bindFramebuffer(gl.FRAMEBUFFER, final.framebuffer);
    readback.request(0, 0, 1, 1, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  private collect(): void {
    const landed = this.readback?.poll();
    if (landed === undefined || landed === null) return;

    const [minX, minY, maxX, maxY] = landed.data;
    if (minX >= EMPTY_SENTINEL || maxX < minX) {
      this.box = null;
      return;
    }

    // Inclusive pixel coordinates, so a single-pixel box is 1x1 rather than 0x0.
    const width = maxX - minX + 1;
    const height = maxY - minY + 1;
    this.box = { minX, minY, maxX, maxY, width, height, areaPx: width * height };
  }

  /** Latest completed box, or null when no hair was found or nothing has landed yet. */
  get latest(): MaskBox | null {
    return this.box;
  }

  dispose(): void {
    this.readback?.dispose();
    this.pyramid?.dispose();
    if (this.vao !== null) this.gl.deleteVertexArray(this.vao);
    if (this.program !== null) this.gl.deleteProgram(this.program);
  }
}
