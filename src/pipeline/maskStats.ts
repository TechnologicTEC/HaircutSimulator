import fullscreenVert from './shaders/fullscreen.vert?raw';
import reduceFrag from './shaders/reduce.frag?raw';
import { createProgram, drawFullscreen, uniforms } from './gl';
import type { UniformMap } from './gl';

/**
 * Hair pixel count, computed on the GPU and read back without stalling.
 *
 * Face-normalised coverage (D2) and absolute boundary wobble (D5) both need the
 * mask's total. Summing it on the CPU means reading the mask back, which is the
 * 25.66ms-of-a-30.34ms-frame stall that D1 was amended to prohibit — see
 * docs/decisions/0001-mask-never-leaves-the-gpu.md.
 *
 * So the sum is reduced on the GPU to a single texel, then that one texel is
 * read asynchronously: readPixels into a pixel pack buffer, a fence, and
 * getBufferSubData once the fence signals a few frames later. Coverage is a
 * ratio and wobble is a trend; neither needs to be frame-exact, so latency is
 * free. A stall is not.
 */

const TILE = 8; // must match reduce.frag
const RING = 3; // readbacks in flight before the oldest is reused

interface ReduceTarget {
  readonly framebuffer: WebGLFramebuffer;
  readonly texture: WebGLTexture;
  readonly width: number;
  readonly height: number;
}

interface PendingRead {
  buffer: WebGLBuffer;
  fence: WebGLSync;
  /** Mask dimensions the sum was taken over, so coverage uses the right frame of reference. */
  maskPixels: number;
}

function createFloatTarget(
  gl: WebGL2RenderingContext,
  width: number,
  height: number,
): ReduceTarget {
  const texture = gl.createTexture();
  const framebuffer = gl.createFramebuffer();
  if (texture === null || framebuffer === null) {
    throw new Error('Could not allocate a reduction target.');
  }

  gl.bindTexture(gl.TEXTURE_2D, texture);
  // RGBA32F rather than R32F: readPixels format support for single-channel
  // float targets is implementation-defined, RGBA/FLOAT is not. At 80x60 and
  // below the extra channels cost nothing worth counting.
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
    throw new Error(`Reduction target incomplete (status 0x${status.toString(16)}).`);
  }

  return { framebuffer, texture, width, height };
}

export class MaskStats {
  private readonly program: WebGLProgram | null;
  private readonly locations: UniformMap;
  private readonly vao: WebGLVertexArrayObject | null;
  private readonly pending: PendingRead[] = [];
  private readonly free: WebGLBuffer[] = [];
  private targets: ReduceTarget[] = [];
  private sourceSize = { width: 0, height: 0 };
  private readonly scratch = new Float32Array(4);

  /** Latest completed count, in mask pixels. Null until the first readback lands. */
  private latest: number | null = null;

  readonly available: boolean;
  readonly unavailableReason: string;

  constructor(private readonly gl: WebGL2RenderingContext) {
    // Float render targets are what make an exact sum possible. An R8
    // reduction quantises the final average to 1/255, which across 307,200
    // pixels is ~1,200 pixels of step — larger than the ~400px wobble signal
    // being measured, so it would report quantisation as instability.
    const hasFloat = gl.getExtension('EXT_color_buffer_float') !== null;

    if (!hasFloat) {
      this.available = false;
      this.unavailableReason = 'EXT_color_buffer_float unavailable';
      this.program = null;
      this.locations = {};
      this.vao = null;
      return;
    }

    this.program = createProgram(gl, fullscreenVert, reduceFrag, 'reduce');
    this.locations = uniforms(gl, this.program, ['uSource', 'uSourceSize']);
    this.vao = gl.createVertexArray();
    for (let i = 0; i < RING; i++) {
      const buffer = gl.createBuffer();
      if (buffer !== null) this.free.push(buffer);
    }
    this.available = true;
    this.unavailableReason = '';
  }

  private ensureTargets(width: number, height: number): void {
    if (this.sourceSize.width === width && this.sourceSize.height === height) return;

    for (const target of this.targets) {
      this.gl.deleteFramebuffer(target.framebuffer);
      this.gl.deleteTexture(target.texture);
    }
    this.targets = [];

    let w = width;
    let h = height;
    while (w > 1 || h > 1) {
      w = Math.max(1, Math.ceil(w / TILE));
      h = Math.max(1, Math.ceil(h / TILE));
      this.targets.push(createFloatTarget(this.gl, w, h));
    }

    this.sourceSize = { width, height };
  }

  /**
   * Reduce `maskTexture` to its total and queue an async readback.
   *
   * Must be called with the caller's GL state already reset; it leaves the
   * framebuffer unbound and does not restore other state.
   */
  measure(maskTexture: WebGLTexture, width: number, height: number): void {
    const { gl, program } = this;
    if (!this.available || program === null) return;

    this.ensureTargets(width, height);
    this.collect();

    gl.bindVertexArray(this.vao);
    gl.disable(gl.BLEND);
    gl.disable(gl.SCISSOR_TEST);
    gl.useProgram(program);
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(this.locations.uSource ?? null, 0);

    let sourceTexture = maskTexture;
    let sourceWidth = width;
    let sourceHeight = height;

    for (const target of this.targets) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
      gl.viewport(0, 0, target.width, target.height);
      gl.bindTexture(gl.TEXTURE_2D, sourceTexture);
      gl.uniform2i(this.locations.uSourceSize ?? null, sourceWidth, sourceHeight);
      drawFullscreen(gl);

      sourceTexture = target.texture;
      sourceWidth = target.width;
      sourceHeight = target.height;
    }

    const final = this.targets[this.targets.length - 1];
    if (final === undefined) return;

    const buffer = this.free.pop();
    if (buffer === undefined) {
      // Ring exhausted: readbacks are not completing. Dropping this sample is
      // correct — blocking to make room is the stall this class exists to avoid.
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return;
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, final.framebuffer);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, 16, gl.STREAM_READ);
    // Reads into the bound pack buffer rather than to client memory, so it
    // queues instead of blocking.
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, 0);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (fence === null) {
      this.free.push(buffer);
      return;
    }
    this.pending.push({ buffer, fence, maskPixels: width * height });
  }

  /** Retire finished readbacks. Never blocks. */
  private collect(): void {
    const { gl } = this;

    while (this.pending.length > 0) {
      const head = this.pending[0];
      const status = gl.clientWaitSync(head.fence, gl.SYNC_FLUSH_COMMANDS_BIT, 0);

      if (status === gl.ALREADY_SIGNALED || status === gl.CONDITION_SATISFIED) {
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, head.buffer);
        gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, this.scratch);
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
        this.latest = this.scratch[0];
        gl.deleteSync(head.fence);
        this.free.push(head.buffer);
        this.pending.shift();
      } else if (status === gl.WAIT_FAILED) {
        gl.deleteSync(head.fence);
        this.free.push(head.buffer);
        this.pending.shift();
      } else {
        break; // fences signal in order
      }
    }
  }

  /** Hair pixels in the most recent completed readback, or null if none has landed. */
  get hairPixels(): number | null {
    return this.latest;
  }

  dispose(): void {
    const { gl } = this;
    for (const entry of this.pending) {
      gl.deleteSync(entry.fence);
      gl.deleteBuffer(entry.buffer);
    }
    this.pending.length = 0;
    for (const buffer of this.free) gl.deleteBuffer(buffer);
    this.free.length = 0;
    for (const target of this.targets) {
      gl.deleteFramebuffer(target.framebuffer);
      gl.deleteTexture(target.texture);
    }
    this.targets = [];
    if (this.vao !== null) gl.deleteVertexArray(this.vao);
    if (this.program !== null) gl.deleteProgram(this.program);
  }
}
