/**
 * WebGL2 plumbing for the render graph.
 *
 * The context here is shared with MediaPipe: we hand our visible canvas to
 * ImageSegmenterOptions.canvas, MediaPipe initialises WebGL2 on it, and the
 * mask texture from getAsWebGLTexture() therefore lives in the same context we
 * draw with. No cross-context sharing, which WebGL does not offer anyway.
 *
 * The cost of sharing is that global GL state is not ours. MediaPipe changes
 * pixel store flags, bindings and enables around its own work. Every draw here
 * sets what it depends on rather than assuming a default.
 */

export class GlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GlError';
  }
}

/**
 * Get the WebGL2 context for the canvas we will also give to MediaPipe.
 *
 * Called before the segmenter is created, so the attributes are ours. A later
 * getContext('webgl2') — MediaPipe's — returns this same object. The canvas
 * must never have had a 2D context: MediaPipe throws if a different context
 * type already exists.
 */
export function acquireGl(canvas: HTMLCanvasElement): WebGL2RenderingContext {
  const gl = canvas.getContext('webgl2', {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    premultipliedAlpha: false,
    preserveDrawingBuffer: false,
  });

  if (gl === null) {
    throw new GlError('WebGL2 is not available in this browser.');
  }
  return gl;
}

function compile(
  gl: WebGL2RenderingContext,
  type: GLenum,
  source: string,
  label: string,
): WebGLShader {
  const shader = gl.createShader(type);
  if (shader === null) {
    throw new GlError(`Could not create shader for ${label}.`);
  }

  gl.shaderSource(shader, source);
  gl.compileShader(shader);

  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) ?? 'no log';
    gl.deleteShader(shader);
    throw new GlError(`${label} failed to compile: ${log}`);
  }
  return shader;
}

export function createProgram(
  gl: WebGL2RenderingContext,
  vertexSource: string,
  fragmentSource: string,
  label: string,
): WebGLProgram {
  const vertex = compile(gl, gl.VERTEX_SHADER, vertexSource, `${label} vertex shader`);
  const fragment = compile(gl, gl.FRAGMENT_SHADER, fragmentSource, `${label} fragment shader`);

  const program = gl.createProgram();
  if (program === null) {
    throw new GlError(`Could not create program for ${label}.`);
  }

  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);

  // Safe to drop once linked; the program holds its own reference.
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program) ?? 'no log';
    gl.deleteProgram(program);
    throw new GlError(`${label} failed to link: ${log}`);
  }
  return program;
}

export type UniformMap = Readonly<Record<string, WebGLUniformLocation | null>>;

/** Look up locations once. getUniformLocation every frame is a needless string lookup. */
export function uniforms(
  gl: WebGL2RenderingContext,
  program: WebGLProgram,
  names: readonly string[],
): UniformMap {
  const map: Record<string, WebGLUniformLocation | null> = {};
  for (const name of names) {
    map[name] = gl.getUniformLocation(program, name);
  }
  return map;
}

export interface RenderTarget {
  readonly framebuffer: WebGLFramebuffer;
  readonly texture: WebGLTexture;
  readonly width: number;
  readonly height: number;
}

/**
 * Single-channel 8-bit render target for the feather passes.
 *
 * R8 is colour-renderable in WebGL2, and the mask is one channel, so RGBA8
 * would move four times the bandwidth to carry the same information.
 */
export function createRenderTarget(
  gl: WebGL2RenderingContext,
  width: number,
  height: number,
): RenderTarget {
  const texture = gl.createTexture();
  const framebuffer = gl.createFramebuffer();
  if (texture === null || framebuffer === null) {
    throw new GlError('Could not allocate a render target.');
  }

  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, width, height, 0, gl.RED, gl.UNSIGNED_BYTE, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);

  const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);

  if (status !== gl.FRAMEBUFFER_COMPLETE) {
    gl.deleteTexture(texture);
    gl.deleteFramebuffer(framebuffer);
    throw new GlError(`Feather render target incomplete (status 0x${status.toString(16)}).`);
  }

  return { framebuffer, texture, width, height };
}

export function deleteRenderTarget(gl: WebGL2RenderingContext, target: RenderTarget): void {
  gl.deleteFramebuffer(target.framebuffer);
  gl.deleteTexture(target.texture);
}

/** RGBA8 texture for the camera frame. Linear, clamped, no mips. */
export function createFrameTexture(gl: WebGL2RenderingContext): WebGLTexture {
  const texture = gl.createTexture();
  if (texture === null) {
    throw new GlError('Could not allocate the frame texture.');
  }

  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return texture;
}

/** The three vertices of the full-screen triangle. Geometry comes from gl_VertexID. */
export function drawFullscreen(gl: WebGL2RenderingContext): void {
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}
