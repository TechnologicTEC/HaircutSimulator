import fullscreenVert from './shaders/fullscreen.vert?raw';
import reduceFrag from './shaders/reduce.frag?raw';
import { createProgram, drawFullscreen, uniforms } from './gl';
import type { UniformMap } from './gl';
import { AsyncReadback } from './asyncReadback';
import { ReductionPyramid, hasFloatTargets } from './reduction';

/**
 * Hair pixel count, computed on the GPU and read back without stalling.
 *
 * Face-normalised coverage (D2) and absolute boundary wobble (D5) both need the
 * mask's total. Summing it on the CPU means reading the mask back, which is the
 * 25.66ms-of-a-30.34ms-frame stall that D1 was amended to prohibit — see
 * docs/decisions/0001-mask-never-leaves-the-gpu.md.
 *
 * The pyramid and the non-blocking readback both live in their own modules now;
 * MaskBounds and ColourSampler use the same two.
 */
export class MaskStats {
  private readonly program: WebGLProgram | null;
  private readonly locations: UniformMap;
  private readonly pyramid: ReductionPyramid | null;
  private readonly readback: AsyncReadback<null> | null;
  private readonly vao: WebGLVertexArrayObject | null;

  private latestCount: number | null = null;

  readonly available: boolean;
  readonly unavailableReason: string;

  constructor(private readonly gl: WebGL2RenderingContext) {
    // Float render targets are what make an exact sum possible. An R8
    // reduction quantises the final average to 1/255, which across 307,200
    // pixels is ~1,200 pixels of step — larger than the ~400px wobble signal
    // being measured, so it would report quantisation as instability.
    if (!hasFloatTargets(gl)) {
      this.available = false;
      this.unavailableReason = 'EXT_color_buffer_float unavailable';
      this.program = null;
      this.locations = {};
      this.pyramid = null;
      this.readback = null;
      this.vao = null;
      return;
    }

    this.program = createProgram(gl, fullscreenVert, reduceFrag, 'reduce');
    this.locations = uniforms(gl, this.program, ['uSource', 'uSourceSize']);
    this.pyramid = new ReductionPyramid(gl);
    this.readback = new AsyncReadback<null>(gl);
    this.vao = gl.createVertexArray();
    this.available = true;
    this.unavailableReason = '';
  }

  /**
   * Reduce `maskTexture` to its total and queue an async readback.
   *
   * Must be called with the caller's GL state already reset; it leaves the
   * framebuffer unbound and does not restore other state.
   */
  measure(maskTexture: WebGLTexture, width: number, height: number): void {
    const { gl, program, pyramid, readback } = this;
    if (program === null || pyramid === null || readback === null) return;

    const landed = readback.poll();
    if (landed !== null) this.latestCount = landed.data[0];

    const levels = pyramid.levels(width, height);
    if (levels.length === 0) return;

    gl.bindVertexArray(this.vao);
    gl.disable(gl.BLEND);
    gl.disable(gl.SCISSOR_TEST);
    gl.useProgram(program);
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(this.locations.uSource ?? null, 0);

    let sourceTexture = maskTexture;
    let sourceWidth = width;
    let sourceHeight = height;

    for (const target of levels) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
      gl.viewport(0, 0, target.width, target.height);
      gl.bindTexture(gl.TEXTURE_2D, sourceTexture);
      gl.uniform2i(this.locations.uSourceSize ?? null, sourceWidth, sourceHeight);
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

  /** Hair pixels in the most recent completed readback, or null if none has landed. */
  get hairPixels(): number | null {
    return this.latestCount;
  }

  dispose(): void {
    this.readback?.dispose();
    this.pyramid?.dispose();
    if (this.vao !== null) this.gl.deleteVertexArray(this.vao);
    if (this.program !== null) this.gl.deleteProgram(this.program);
  }
}
