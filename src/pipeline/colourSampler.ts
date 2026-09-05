import fullscreenVert from './shaders/fullscreen.vert?raw';
import gatherFrag from './shaders/gather.frag?raw';
import { createProgram, drawFullscreen, uniforms } from './gl';
import type { UniformMap } from './gl';
import { AsyncReadback } from './asyncReadback';
import { createFloatTarget, hasFloatTargets } from './reduction';
import type { ReduceTarget } from './reduction';
import type { FaceMap } from '../vision/faceContours';

/**
 * Colour samples, gathered on the GPU and read back without stalling (D8).
 *
 * k-means needs samples on the CPU, which means some readback. This is how much
 * and how often: one small texture per measurement, at a few Hz, through the
 * same PBO-and-fence path the mask count uses. The frame itself never comes
 * back — 640x480 RGBA is 1.2MB and reading it synchronously is the 25.66ms
 * stall from ADR 0001.
 */

/** UV rectangle, in the frame texture's coordinate space. */
export interface Region {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

export interface SampleSet {
  /** Four floats per slot: linear LMS, then validity weight. */
  readonly data: Float32Array;
  readonly grid: number;
  readonly region: Region;
  /** Slots whose weight came back 1. This is the number D8 is about. */
  readonly valid: number;
  /**
   * The face geometry these samples were gathered against, carried with them.
   *
   * Not read from the live landmarks at interpretation time. Two reasons, one
   * of which cost a wrong measurement: the landmarker misses a face on the odd
   * frame, and when it did, the skin reference silently stopped excluding lips
   * and brows instead of saying so. The samples also arrive a few frames after
   * they were gathered, by which time the head has moved. Both go away if the
   * geometry travels with the data it describes.
   */
  readonly faceMap: FaceMap | null;
}

/**
 * Target number of valid samples.
 *
 * The spike fitted k=4 to 74 samples on sparse hair and the clusters were not
 * trustworthy. 1024 is comfortably past the point where a 4-way fit in 3D is
 * stable, and it is cheap: 1024 slots is a 16KB readback.
 */
const TARGET_SAMPLES = 1024;

/**
 * Below this many valid samples we decline to report a colour at all.
 *
 * Which is also the D10 signal. If there is not enough hair to measure, saying
 * so and handing off to Studio is the honest outcome; inventing a colour from
 * 74 pixels is how the spike produced confident wrong answers.
 */
export const MIN_USABLE_SAMPLES = 256;

const MIN_GRID = 32;
/** 128x128 is a 256KB readback. Past here the cost stops being free. */
const MAX_GRID = 128;

/**
 * Fixed grid for skin, used when no density is supplied.
 *
 * Adequate inside the landmark face oval, where skin is dense. Not adequate over
 * a whole frame: measured, a fixed grid there returns ~200 valid samples against
 * ~1400 inside the oval, and the noisier median destabilises the whole D6
 * reference. Pass a density to size it properly instead.
 */
const SKIN_GRID = 48;

/** Feathered-mask value above which a sample counts as hair. Matches MaskBounds. */
const HAIR_THRESHOLD = 0.9;

/**
 * Grid side for a given local density (D8, stated as arithmetic rather than as
 * a constant).
 *
 * density is hair pixels per pixel of the sampled region. Slots scale as
 * 1/density so the count of *valid* samples stays near target regardless of how
 * sparse the hair is — which is the whole of D8.
 */
export function gridSideFor(density: number): number {
  if (!Number.isFinite(density) || density <= 0) return MAX_GRID;
  const ideal = Math.ceil(Math.sqrt(TARGET_SAMPLES / density));
  return Math.min(MAX_GRID, Math.max(MIN_GRID, ideal));
}

/** Frame-texture UV of a sample slot, for anything the CPU needs to locate. */
export function slotUv(set: SampleSet, index: number): { u: number; v: number } {
  const col = index % set.grid;
  const row = Math.floor(index / set.grid);
  const fx = (col + 0.5) / set.grid;
  const fy = (row + 0.5) / set.grid;
  return {
    u: set.region.x0 + (set.region.x1 - set.region.x0) * fx,
    v: set.region.y0 + (set.region.y1 - set.region.y0) * fy,
  };
}

interface Meta {
  grid: number;
  region: Region;
  faceMap: FaceMap | null;
}

export class ColourSampler {
  private readonly program: WebGLProgram | null;
  private readonly locations: UniformMap;
  private readonly vao: WebGLVertexArrayObject | null;
  private target: ReduceTarget | null = null;

  private readonly hairReadback: AsyncReadback<Meta> | null;
  private readonly skinReadback: AsyncReadback<Meta> | null;

  private hairSamples: SampleSet | null = null;
  private skinSamples: SampleSet | null = null;

  readonly available: boolean;
  readonly unavailableReason: string;

  constructor(private readonly gl: WebGL2RenderingContext) {
    if (!hasFloatTargets(gl)) {
      this.available = false;
      this.unavailableReason = 'EXT_color_buffer_float unavailable';
      this.program = null;
      this.locations = {};
      this.vao = null;
      this.hairReadback = null;
      this.skinReadback = null;
      return;
    }

    this.program = createProgram(gl, fullscreenVert, gatherFrag, 'gather');
    this.locations = uniforms(gl, this.program, [
      'uFrame',
      'uSelector',
      'uRegion',
      'uGrid',
      'uUseCategory',
      'uTargetClass',
      'uThreshold',
      'uMaskFlip',
    ]);
    this.vao = gl.createVertexArray();
    // One target at the maximum size, drawn into as a sub-viewport. The grid
    // changes with coverage every few frames and reallocating a render target
    // that often would cost more than the unused texels.
    this.target = createFloatTarget(gl, MAX_GRID, MAX_GRID);
    this.hairReadback = new AsyncReadback<Meta>(gl);
    this.skinReadback = new AsyncReadback<Meta>(gl);
    this.available = true;
    this.unavailableReason = '';
  }

  private gather(
    frameTexture: WebGLTexture,
    selector: WebGLTexture,
    region: Region,
    grid: number,
    options: {
      useCategory: boolean;
      targetClass: number;
      threshold: number;
      flip: [number, number];
      faceMap: FaceMap | null;
    },
    readback: AsyncReadback<Meta>,
  ): void {
    const { gl, program, target } = this;
    if (program === null || target === null) return;

    gl.bindVertexArray(this.vao);
    gl.disable(gl.BLEND);
    gl.disable(gl.SCISSOR_TEST);
    gl.useProgram(program);

    gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
    gl.viewport(0, 0, grid, grid);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, frameTexture);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, selector);
    if (options.useCategory) {
      // Same requirement as classify.frag: interpolating class 0 against class
      // 2 averages to exactly 1.0, which is hair.
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    }

    gl.uniform1i(this.locations.uFrame ?? null, 0);
    gl.uniform1i(this.locations.uSelector ?? null, 1);
    gl.uniform4f(this.locations.uRegion ?? null, region.x0, region.y0, region.x1, region.y1);
    gl.uniform2i(this.locations.uGrid ?? null, grid, grid);
    gl.uniform1i(this.locations.uUseCategory ?? null, options.useCategory ? 1 : 0);
    gl.uniform1f(this.locations.uTargetClass ?? null, options.targetClass);
    gl.uniform1f(this.locations.uThreshold ?? null, options.threshold);
    gl.uniform2f(this.locations.uMaskFlip ?? null, options.flip[0], options.flip[1]);

    drawFullscreen(gl);

    readback.request(0, 0, grid, grid, { grid, region, faceMap: options.faceMap });
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /** Gather hair samples inside `region`, with the grid sized from measured density. */
  measureHair(
    frameTexture: WebGLTexture,
    featheredMask: WebGLTexture,
    region: Region,
    density: number,
  ): number {
    if (this.hairReadback === null) return 0;
    const grid = gridSideFor(density);
    this.gather(
      frameTexture,
      featheredMask,
      region,
      grid,
      { useCategory: false, targetClass: 0, threshold: HAIR_THRESHOLD, flip: [0, 0], faceMap: null },
      this.hairReadback,
    );
    return grid;
  }

  /** Gather face-skin samples inside `region`, selected by class rather than by mask. */
  measureSkin(
    frameTexture: WebGLTexture,
    categoryMask: WebGLTexture,
    region: Region,
    targetClass: number,
    flip: [number, number],
    faceMap: FaceMap | null,
    /** Class-3 pixels per pixel of `region`. Omit to use the fixed grid. */
    density?: number,
  ): number {
    if (this.skinReadback === null) return 0;
    const grid = density === undefined ? SKIN_GRID : gridSideFor(density);
    this.gather(
      frameTexture,
      categoryMask,
      region,
      grid,
      { useCategory: true, targetClass, threshold: 0, flip, faceMap },
      this.skinReadback,
    );
    return grid;
  }

  /**
   * Retire finished readbacks. Never blocks. Call once per frame.
   *
   * Returns true when new samples landed, so the caller can re-fit only then
   * rather than re-running k-means on data it has already clustered.
   */
  collect(): boolean {
    let landed = false;

    const hair = this.hairReadback?.poll();
    if (hair !== undefined && hair !== null) {
      this.hairSamples = toSampleSet(hair.data, hair.meta);
      landed = true;
    }
    const skin = this.skinReadback?.poll();
    if (skin !== undefined && skin !== null) {
      this.skinSamples = toSampleSet(skin.data, skin.meta);
      landed = true;
    }

    return landed;
  }

  get hair(): SampleSet | null {
    return this.hairSamples;
  }

  get skin(): SampleSet | null {
    return this.skinSamples;
  }

  dispose(): void {
    const { gl } = this;
    this.hairReadback?.dispose();
    this.skinReadback?.dispose();
    if (this.target !== null) {
      gl.deleteFramebuffer(this.target.framebuffer);
      gl.deleteTexture(this.target.texture);
      this.target = null;
    }
    if (this.vao !== null) gl.deleteVertexArray(this.vao);
    if (this.program !== null) gl.deleteProgram(this.program);
  }
}

function toSampleSet(data: Float32Array, meta: Meta): SampleSet {
  let valid = 0;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] > 0.5) valid += 1;
  }
  // Copied, not aliased: AsyncReadback reuses its scratch buffer between polls.
  return {
    data: data.slice(),
    grid: meta.grid,
    region: meta.region,
    valid,
    faceMap: meta.faceMap,
  };
}
