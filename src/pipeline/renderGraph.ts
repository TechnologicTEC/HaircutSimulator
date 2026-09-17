import fullscreenVert from './shaders/fullscreen.vert?raw';
import classifyFrag from './shaders/classify.frag?raw';
import blurFrag from './shaders/blur.frag?raw';
import compositeFrag from './shaders/composite.frag?raw';
import recolourFrag from './shaders/recolour.frag?raw';
import { RAMP_SIZE } from '../colour/ramp';
import {
  createFrameTexture,
  createProgram,
  createRenderTarget,
  deleteRenderTarget,
  drawFullscreen,
  uniforms,
} from './gl';
import type { RenderTarget, UniformMap } from './gl';
import { FenceTracker } from './gpuProbe';
import type { GpuSpans } from './gpuProbe';

/**
 * The Mirror render graph. Three passes, no CPU round-trip.
 *
 *   1 classify + feather-H   category mask -> hair mask, blurred horizontally
 *   2 feather-V              vertical half of the separable blur
 *   3 composite              camera frame tinted by the mask, to the screen
 *
 * The mask arrives as a WebGLTexture from MPMask.getAsWebGLTexture() and never
 * touches the CPU. That is the whole point: the measured pre-shader cost was
 * 25.66ms of a 30.34ms frame spent inside getAsUint8Array, which is a forced
 * GPU->CPU sync, not arithmetic (SPEC D1).
 */

/** Overlay tint, matching what the CPU path used. */
const TINT: readonly [number, number, number] = [111 / 255, 215 / 255, 224 / 255];
const STRENGTH = 0.55;

export interface RenderOptions {
  /** Feather radius in mask pixels (D3). Zero still runs the pass; the mask is never hard. */
  featherRadius: number;
  /** False draws the camera frame alone — the control for attributing GPU cost. */
  showMask: boolean;
  /** Call finish() and time it, so queued GPU work is attributed to this frame. */
  sync: boolean;
  /** Per-axis mirror of the mask before classification. See devFlags. */
  flipMaskX: boolean;
  flipMaskY: boolean;
  /**
   * D9. Null draws the diagnostic mask tint instead, which is what every
   * measurement so far was taken against.
   */
  recolour: RecolourOptions | null;
  /**
   * Display handedness for pass 3: true shows a mirror, false shows the image
   * as others see it. D12.
   *
   * DISPLAY ONLY, and only pass 3 reads it. Passes 1-2, the mask reductions and
   * the colour gather all work on `frame` and the mask in unmirrored frame
   * space, so no measurement can depend on this -- the per-side rows in SPEC
   * section 4.10 keep their meaning either way. It is set in exactly one place
   * below, after whichever pass-3 program is bound, so composite and recolour
   * can never disagree about it again.
   */
  mirror: boolean;
}

export interface RecolourOptions {
  /** Lightness window the hair occupies, from the D8 samples. */
  rangeLow: number;
  rangeHigh: number;
  /** 0 shows the camera untouched, 1 the full recolour. */
  amount: number;
  /**
   * Treat every pixel as hair. An instrument (`?coverall=1`), so a test can
   * compare rendered output against `rampSample` on pixels it painted itself.
   * Pass 3 only: the feathered mask the measurements read is untouched.
   */
  coverAll: boolean;
}

export interface RenderTiming {
  /** The camera frame's texImage2D. Submission, like the rest. */
  uploadMs: number;
  /** pass1Ms + pass2Ms. */
  featherMs: number;
  pass1Ms: number;
  pass2Ms: number;
  /** Pass 3. */
  compositeMs: number;
  syncMs: number;
  /** GPU commands submitted but not yet completed, from the fence tracker. */
  framesInFlight: number;
}

/** Live instances, so a leak in teardown/restart shows up as a number rather than as heat. */
let live = 0;

export function liveRenderGraphCount(): number {
  return live;
}

export class RenderGraph {
  private readonly classifyProgram: WebGLProgram;
  private readonly blurProgram: WebGLProgram;
  private readonly compositeProgram: WebGLProgram;
  private readonly recolourProgram: WebGLProgram;

  private readonly classifyUniforms: UniformMap;
  private readonly blurUniforms: UniformMap;
  private readonly compositeUniforms: UniformMap;
  private readonly recolourUniforms: UniformMap;

  private readonly vao: WebGLVertexArrayObject;
  private readonly frameTexture: WebGLTexture;
  private readonly rampTexture: WebGLTexture;

  private readonly fences: FenceTracker;

  /** [dL/dt low, dC/dt low, dL/dt high, dC/dt high]. Zero until a target is picked. */
  private endSlopes: Float32Array<ArrayBufferLike> = new Float32Array(4);

  private ping: RenderTarget | null = null;
  private pong: RenderTarget | null = null;
  private classTarget: RenderTarget | null = null;
  private disposed = false;

  constructor(private readonly gl: WebGL2RenderingContext) {
    this.fences = new FenceTracker(gl);
    this.classifyProgram = createProgram(gl, fullscreenVert, classifyFrag, 'classify');
    this.blurProgram = createProgram(gl, fullscreenVert, blurFrag, 'blur');
    this.compositeProgram = createProgram(gl, fullscreenVert, compositeFrag, 'composite');
    this.recolourProgram = createProgram(gl, fullscreenVert, recolourFrag, 'recolour');

    this.classifyUniforms = uniforms(gl, this.classifyProgram, [
      'uMask',
      'uTexel',
      'uRadius',
      'uTargetClass',
      'uMaskFlip',
    ]);
    this.blurUniforms = uniforms(gl, this.blurProgram, ['uSource', 'uTexel', 'uRadius']);
    this.compositeUniforms = uniforms(gl, this.compositeProgram, [
      'uFrame',
      'uMask',
      'uTint',
      'uStrength',
      'uMaskAmount',
      'uMirror',
    ]);
    this.recolourUniforms = uniforms(gl, this.recolourProgram, [
      'uFrame',
      'uMask',
      'uRamp',
      'uRange',
      'uAmount',
      'uEndSlope',
      'uMirror',
      'uCoverAll',
    ]);

    const vao = gl.createVertexArray();
    if (vao === null) {
      throw new Error('Could not allocate a vertex array object.');
    }
    // Bound before every draw so MediaPipe's attribute state cannot leak in.
    this.vao = vao;
    this.frameTexture = createFrameTexture(gl);
    this.rampTexture = this.createRampTexture();

    live += 1;
  }

  /**
   * The 64x1 ramp lookup (D9).
   *
   * RGBA32F because the entries are OKLab, where a and b are small signed
   * numbers — quantising them to 8 bits would put visible steps in exactly the
   * low-chroma colours (platinum, silver, jet) this feature exists to handle.
   * LINEAR so the 64 entries interpolate into a smooth gradient rather than 64
   * visible bands across the hair.
   */
  private createRampTexture(): WebGLTexture {
    const { gl } = this;
    const texture = gl.createTexture();
    if (texture === null) throw new Error('Could not allocate the ramp texture.');

    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, RAMP_SIZE, 1, 0, gl.RGBA, gl.FLOAT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return texture;
  }

  /**
   * Upload a ramp. Call when the user picks a colour, not per frame.
   *
   * This is the entire CPU-to-GPU traffic for D9: 64 texels, on user input.
   */
  setRamp(ramp: Float32Array, endSlopes: Float32Array<ArrayBufferLike>): void {
    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D, this.rampTexture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, RAMP_SIZE, 1, gl.RGBA, gl.FLOAT, ramp);
    // Held rather than uploaded here: uniforms belong to a program, and the
    // recolour program is not current at this point in the frame.
    this.endSlopes = endSlopes;
  }

  private ensureTargets(width: number, height: number): { ping: RenderTarget; pong: RenderTarget } {
    if (
      this.ping !== null &&
      this.pong !== null &&
      this.ping.width === width &&
      this.ping.height === height
    ) {
      return { ping: this.ping, pong: this.pong };
    }

    if (this.ping !== null) deleteRenderTarget(this.gl, this.ping);
    if (this.pong !== null) deleteRenderTarget(this.gl, this.pong);

    this.ping = createRenderTarget(this.gl, width, height);
    this.pong = createRenderTarget(this.gl, width, height);
    return { ping: this.ping, pong: this.pong };
  }

  /**
   * Reset the state this graph depends on.
   *
   * Everything here is global GL state that MediaPipe also writes. Not
   * resetting it produces failures that look like shader bugs — a blank frame
   * because scissor is still enabled from someone else's pass, for instance.
   */
  private resetState(): void {
    const { gl } = this;
    gl.bindVertexArray(this.vao);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.STENCIL_TEST);
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);
    gl.colorMask(true, true, true, true);
  }

  private uploadFrame(frame: HTMLVideoElement): void {
    const { gl } = this;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.frameTexture);

    // MediaPipe toggles this flag around its own uploads, so it is set here
    // every frame rather than once. Bottom-origin matches the mask texture.
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, frame);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  }

  render(
    frame: HTMLVideoElement,
    maskTexture: WebGLTexture,
    maskWidth: number,
    maskHeight: number,
    targetClass: number,
    options: RenderOptions,
    spans?: GpuSpans,
  ): RenderTiming {
    if (this.disposed) {
      throw new Error('RenderGraph used after dispose().');
    }

    const { gl } = this;
    const { ping, pong } = this.ensureTargets(maskWidth, maskHeight);

    this.resetState();
    const uploadStart = performance.now();
    spans?.begin('upload');
    this.uploadFrame(frame);
    spans?.end();

    const featherStart = performance.now();
    spans?.begin('pass1');

    // Pass 1 — classify and blur horizontally.
    gl.bindFramebuffer(gl.FRAMEBUFFER, ping.framebuffer);
    gl.viewport(0, 0, maskWidth, maskHeight);
    gl.useProgram(this.classifyProgram);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, maskTexture);
    // NEAREST is load-bearing: interpolating class 0 against class 2 lands on
    // exactly 1.0, the hair class. See classify.frag.
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.uniform1i(this.classifyUniforms.uMask ?? null, 0);
    gl.uniform2f(this.classifyUniforms.uTexel ?? null, 1 / maskWidth, 1 / maskHeight);
    gl.uniform1f(this.classifyUniforms.uRadius ?? null, options.featherRadius);
    gl.uniform1f(this.classifyUniforms.uTargetClass ?? null, targetClass);
    gl.uniform2f(
      this.classifyUniforms.uMaskFlip ?? null,
      options.flipMaskX ? 1 : 0,
      options.flipMaskY ? 1 : 0,
    );
    drawFullscreen(gl);
    spans?.end();
    const pass1End = performance.now();

    // Pass 2 — blur vertically.
    spans?.begin('pass2');
    gl.bindFramebuffer(gl.FRAMEBUFFER, pong.framebuffer);
    gl.viewport(0, 0, maskWidth, maskHeight);
    gl.useProgram(this.blurProgram);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, ping.texture);
    gl.uniform1i(this.blurUniforms.uSource ?? null, 0);
    gl.uniform2f(this.blurUniforms.uTexel ?? null, 1 / maskWidth, 1 / maskHeight);
    gl.uniform1f(this.blurUniforms.uRadius ?? null, options.featherRadius);
    drawFullscreen(gl);
    spans?.end();

    const featherEnd = performance.now();
    spans?.begin('pass3');

    // Pass 3 — to the screen. Either the D9 recolour or the diagnostic tint;
    // both read the same two textures and differ only in what they do with them.
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.frameTexture);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, pong.texture);

    if (options.recolour !== null) {
      gl.useProgram(this.recolourProgram);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, this.rampTexture);
      gl.uniform1i(this.recolourUniforms.uFrame ?? null, 0);
      gl.uniform1i(this.recolourUniforms.uMask ?? null, 1);
      gl.uniform1i(this.recolourUniforms.uRamp ?? null, 2);
      gl.uniform2f(
        this.recolourUniforms.uRange ?? null,
        options.recolour.rangeLow,
        options.recolour.rangeHigh,
      );
      gl.uniform1f(this.recolourUniforms.uAmount ?? null, options.recolour.amount);
      gl.uniform4fv(this.recolourUniforms.uEndSlope ?? null, this.endSlopes);
      gl.uniform1f(this.recolourUniforms.uCoverAll ?? null, options.recolour.coverAll ? 1 : 0);
    } else {
      gl.useProgram(this.compositeProgram);
      gl.uniform1i(this.compositeUniforms.uFrame ?? null, 0);
      gl.uniform1i(this.compositeUniforms.uMask ?? null, 1);
      gl.uniform3f(this.compositeUniforms.uTint ?? null, TINT[0], TINT[1], TINT[2]);
      gl.uniform1f(this.compositeUniforms.uStrength ?? null, STRENGTH);
      gl.uniform1f(this.compositeUniforms.uMaskAmount ?? null, options.showMask ? 1 : 0);
    }
    // One write, for whichever pass-3 program is bound.
    const displayUniforms =
      options.recolour !== null ? this.recolourUniforms : this.compositeUniforms;
    gl.uniform1f(displayUniforms.uMirror ?? null, options.mirror ? 1 : 0);
    drawFullscreen(gl);
    spans?.end();

    const compositeEnd = performance.now();

    // Fence goes in after the last draw and before any optional stall, so it
    // measures the queue this frame actually built rather than one finish()
    // has already emptied.
    this.fences.submit(compositeEnd);
    const framesInFlight = this.fences.poll(compositeEnd);

    // Every number above is command submission, not GPU completion. finish()
    // blocks until the queue drains, so the difference between a ?sync=1 run
    // and a normal one is the real GPU cost.
    let syncMs = 0;
    if (options.sync) {
      gl.finish();
      syncMs = performance.now() - compositeEnd;
    }

    gl.bindVertexArray(null);

    return {
      uploadMs: featherStart - uploadStart,
      featherMs: featherEnd - featherStart,
      pass1Ms: pass1End - featherStart,
      pass2Ms: featherEnd - pass1End,
      compositeMs: compositeEnd - featherEnd,
      syncMs,
      framesInFlight,
    };
  }

  /**
   * The feathered hair mask from the last render — values in 0..1, one channel.
   *
   * This, not the category mask, is what a pixel count must be taken over: the
   * raw mask holds class indices, so summing it would add up 0s, 1s, 2s and 3s
   * and produce a number with no meaning.
   */
  get featheredMask(): WebGLTexture | null {
    return this.pong?.texture ?? null;
  }

  /**
   * Classify one class into its own mask, for measuring its area (D6).
   *
   * The same classify shader as pass 1, run with radius 0 so it classifies
   * without feathering — an area measurement wants a hard boundary, and the
   * feather would add a radius-dependent rim to the total.
   *
   * Runs at the colour cadence rather than per frame, so it costs a pass and a
   * reduction a few times a second. Returns a texture the caller can reduce; it
   * is overwritten on the next call.
   */
  classifyInto(
    maskTexture: WebGLTexture,
    maskWidth: number,
    maskHeight: number,
    targetClass: number,
    flipX: boolean,
    flipY: boolean,
  ): WebGLTexture | null {
    const { gl } = this;
    if (this.disposed) return null;

    if (
      this.classTarget === null ||
      this.classTarget.width !== maskWidth ||
      this.classTarget.height !== maskHeight
    ) {
      if (this.classTarget !== null) deleteRenderTarget(gl, this.classTarget);
      this.classTarget = createRenderTarget(gl, maskWidth, maskHeight);
    }

    this.resetState();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.classTarget.framebuffer);
    gl.viewport(0, 0, maskWidth, maskHeight);
    gl.useProgram(this.classifyProgram);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, maskTexture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.uniform1i(this.classifyUniforms.uMask ?? null, 0);
    gl.uniform2f(this.classifyUniforms.uTexel ?? null, 1 / maskWidth, 1 / maskHeight);
    gl.uniform1f(this.classifyUniforms.uRadius ?? null, 0);
    gl.uniform1f(this.classifyUniforms.uTargetClass ?? null, targetClass);
    gl.uniform2f(this.classifyUniforms.uMaskFlip ?? null, flipX ? 1 : 0, flipY ? 1 : 0);
    drawFullscreen(gl);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindVertexArray(null);
    return this.classTarget.texture;
  }

  /**
   * The camera frame as uploaded for this render.
   *
   * Exposed so colour sampling reads the same texture the composite drew from,
   * rather than uploading the video a second time. Shares the composite's UV
   * convention: v=0 is the bottom of the video, because the upload flips Y.
   */
  get frame(): WebGLTexture {
    return this.frameTexture;
  }

  /** Fence latency: submission to GPU completion, in ms. */
  get gpuLatency(): { mean: number; worst: number } {
    return { mean: this.fences.latency.mean, worst: this.fences.latency.worst };
  }

  get worstFramesInFlight(): number {
    return this.fences.depthWorst;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    const { gl } = this;
    this.fences.dispose();
    if (this.ping !== null) deleteRenderTarget(gl, this.ping);
    if (this.pong !== null) deleteRenderTarget(gl, this.pong);
    if (this.classTarget !== null) deleteRenderTarget(gl, this.classTarget);
    this.ping = null;
    this.pong = null;
    this.classTarget = null;

    gl.deleteTexture(this.frameTexture);
    gl.deleteTexture(this.rampTexture);
    gl.deleteVertexArray(this.vao);
    gl.deleteProgram(this.classifyProgram);
    gl.deleteProgram(this.blurProgram);
    gl.deleteProgram(this.compositeProgram);
    gl.deleteProgram(this.recolourProgram);

    live -= 1;
  }
}
