import { GlError } from './gl';

/**
 * The target pyramid shared by every GPU reduction.
 *
 * A reduction collapses a full-resolution texture to a single texel by repeated
 * TILE x TILE gathers. Every input texel is read exactly once whatever TILE is,
 * so the tile size sets the number of passes rather than the amount of work.
 * 8 takes 640x480 to 1x1 in four passes: 80x60, 10x8, 2x1, 1x1.
 *
 * Targets are RGBA32F rather than R32F even where one channel would do:
 * readPixels support for single-channel float targets is implementation-defined
 * and RGBA/FLOAT is not. At 80x60 and below the unused channels cost nothing
 * worth counting.
 */

export const TILE = 8; // must match the reduction shaders

export interface ReduceTarget {
  readonly framebuffer: WebGLFramebuffer;
  readonly texture: WebGLTexture;
  readonly width: number;
  readonly height: number;
}

export function createFloatTarget(
  gl: WebGL2RenderingContext,
  width: number,
  height: number,
): ReduceTarget {
  const texture = gl.createTexture();
  const framebuffer = gl.createFramebuffer();
  if (texture === null || framebuffer === null) {
    throw new GlError('Could not allocate a reduction target.');
  }

  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, width, height, 0, gl.RGBA, gl.FLOAT, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);

  if (status !== gl.FRAMEBUFFER_COMPLETE) {
    gl.deleteTexture(texture);
    gl.deleteFramebuffer(framebuffer);
    throw new GlError(`Reduction target incomplete (status 0x${status.toString(16)}).`);
  }

  return { framebuffer, texture, width, height };
}

/** Lazily-sized chain of targets, rebuilt only when the source dimensions change. */
export class ReductionPyramid {
  private targets: ReduceTarget[] = [];
  private width = 0;
  private height = 0;

  constructor(private readonly gl: WebGL2RenderingContext) {}

  levels(width: number, height: number): readonly ReduceTarget[] {
    if (this.width === width && this.height === height) return this.targets;

    this.release();

    let w = width;
    let h = height;
    while (w > 1 || h > 1) {
      w = Math.max(1, Math.ceil(w / TILE));
      h = Math.max(1, Math.ceil(h / TILE));
      this.targets.push(createFloatTarget(this.gl, w, h));
    }

    this.width = width;
    this.height = height;
    return this.targets;
  }

  private release(): void {
    for (const target of this.targets) {
      this.gl.deleteFramebuffer(target.framebuffer);
      this.gl.deleteTexture(target.texture);
    }
    this.targets = [];
    this.width = 0;
    this.height = 0;
  }

  dispose(): void {
    this.release();
  }
}

/** True when the driver can render to float targets at all. Both reductions need it. */
export function hasFloatTargets(gl: WebGL2RenderingContext): boolean {
  return gl.getExtension('EXT_color_buffer_float') !== null;
}
