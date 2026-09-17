import { Stat } from '../shared/stat';

/**
 * Non-blocking GPU probes.
 *
 * The problem these exist to solve: every CPU-side timing in the render graph
 * measures command submission, so a stall shows up wherever the driver happens
 * to block next rather than where the work is. Forcing a sync to get honest
 * numbers changes the thing being measured. Both of these observe without
 * stalling.
 */

/**
 * Frames in flight, via fences.
 *
 * A fence inserted after the last draw signals when the GPU has finished
 * everything submitted before it. Polling with a zero timeout never blocks, so
 * the count of unsignalled fences is queue depth, and the delay until one
 * signals is how far behind the display is running.
 *
 * This is the direct test for "commands accumulate because nothing drains the
 * queue any more".
 */
export class FenceTracker {
  private readonly pending: { fence: WebGLSync; at: number }[] = [];
  readonly latency = new Stat();
  private worstDepth = 0;

  constructor(
    private readonly gl: WebGL2RenderingContext,
    private readonly maxPending = 16,
  ) {}

  /** Insert a fence after the frame's last draw. */
  submit(now: number): void {
    if (this.pending.length >= this.maxPending) {
      const oldest = this.pending.shift();
      if (oldest !== undefined) this.gl.deleteSync(oldest.fence);
    }

    const fence = this.gl.fenceSync(this.gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (fence !== null) {
      this.pending.push({ fence, at: now });
    }
  }

  /** Retire whatever has completed. Never blocks. Returns current queue depth. */
  poll(now: number): number {
    const { gl } = this;

    while (this.pending.length > 0) {
      const head = this.pending[0];
      // SYNC_FLUSH_COMMANDS_BIT with a zero timeout flushes without waiting,
      // which is what stops a fence sitting unsignalled in an unflushed buffer.
      const status = gl.clientWaitSync(head.fence, gl.SYNC_FLUSH_COMMANDS_BIT, 0);

      if (status === gl.ALREADY_SIGNALED || status === gl.CONDITION_SATISFIED) {
        this.latency.push(now - head.at);
        gl.deleteSync(head.fence);
        this.pending.shift();
      } else if (status === gl.WAIT_FAILED) {
        gl.deleteSync(head.fence);
        this.pending.shift();
      } else {
        // TIMEOUT_EXPIRED. Fences signal in submission order, so nothing
        // behind this one can be ready either.
        break;
      }
    }

    if (this.pending.length > this.worstDepth) {
      this.worstDepth = this.pending.length;
    }
    return this.pending.length;
  }

  get depthWorst(): number {
    return this.worstDepth;
  }

  dispose(): void {
    for (const entry of this.pending) {
      this.gl.deleteSync(entry.fence);
    }
    this.pending.length = 0;
  }
}

/**
 * The spans we time on the GPU. They are measured sequentially, never nested:
 * the extension allows one active query at a time.
 *
 *   inference  segmentForVideo, entry to callback
 *   upload     the camera frame's texImage2D
 *   pass1      classify + horizontal blur
 *   pass2      vertical blur
 *   pass3      composite or recolour, to the screen
 *   reduce     the hair-count reduction (MaskStats)
 *   gather     the colour work at its own cadence: bounds, class 3, samplers
 *
 * `render` is not a span. It is upload + pass1 + pass2 + pass3, the span the
 * `gpuRender` diagnostic measured when it was one query.
 */
export const GPU_SLOTS = ['inference', 'upload', 'pass1', 'pass2', 'pass3', 'reduce', 'gather'] as const;
export type GpuSlot = (typeof GPU_SLOTS)[number];

/** What a render pass needs to open and close its own GPU span. */
export interface GpuSpans {
  begin(slot: GpuSlot): void;
  end(): void;
}

interface TimerExtension {
  readonly TIME_ELAPSED_EXT: GLenum;
  readonly GPU_DISJOINT_EXT: GLenum;
}

function readTimerExtension(gl: WebGL2RenderingContext): TimerExtension | null {
  const raw: unknown = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  if (raw === null || typeof raw !== 'object') return null;

  const candidate = raw as Partial<TimerExtension>;
  if (
    typeof candidate.TIME_ELAPSED_EXT !== 'number' ||
    typeof candidate.GPU_DISJOINT_EXT !== 'number'
  ) {
    return null;
  }
  return { TIME_ELAPSED_EXT: candidate.TIME_ELAPSED_EXT, GPU_DISJOINT_EXT: candidate.GPU_DISJOINT_EXT };
}

/**
 * True GPU time per span, using EXT_disjoint_timer_query_webgl2.
 *
 * This is the only instrument that answers "how long did the GPU actually
 * spend", as opposed to how long the CPU spent queuing or waiting. Results
 * arrive a few frames late, which is why they are polled rather than read.
 *
 * The extension is frequently unavailable — browsers disable it for timing
 * side-channel reasons — so `available` is reported rather than assumed.
 */
export class GpuTimer implements GpuSpans {
  private readonly ext: TimerExtension | null;
  private readonly pending: { slot: GpuSlot; query: WebGLQuery }[] = [];
  private readonly stats = Object.fromEntries(GPU_SLOTS.map((slot) => [slot, new Stat()])) as Record<
    GpuSlot,
    Stat
  >;
  private active = false;

  /**
   * Seven spans a frame, and results land a few frames late. 32 was sized for
   * two spans; at seven it would start refusing spans mid-frame.
   */
  constructor(
    private readonly gl: WebGL2RenderingContext,
    private readonly maxPending = 96,
  ) {
    this.ext = readTimerExtension(gl);
  }

  get available(): boolean {
    return this.ext !== null;
  }

  begin(slot: GpuSlot): void {
    if (this.ext === null || this.active) return;
    if (this.pending.length >= this.maxPending) return;

    const query = this.gl.createQuery();
    if (query === null) return;

    this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, query);
    this.pending.push({ slot, query });
    this.active = true;
  }

  end(): void {
    if (this.ext === null || !this.active) return;
    this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
    this.active = false;
  }

  /** Collect whatever has resolved. Never blocks. */
  poll(): void {
    const { gl, ext } = this;
    if (ext === null) return;

    // A disjoint event means the GPU was interrupted and every outstanding
    // result is untrustworthy, not just late.
    const disjoint = gl.getParameter(ext.GPU_DISJOINT_EXT) === true;

    for (let i = this.pending.length - 1; i >= 0; i--) {
      const entry = this.pending[i];
      if (this.active && i === this.pending.length - 1) continue;

      const ready = gl.getQueryParameter(entry.query, gl.QUERY_RESULT_AVAILABLE) === true;
      if (!ready && !disjoint) continue;

      if (ready && !disjoint) {
        const nanos: unknown = gl.getQueryParameter(entry.query, gl.QUERY_RESULT);
        if (typeof nanos === 'number') {
          this.stats[entry.slot].push(nanos / 1e6);
        }
      }
      gl.deleteQuery(entry.query);
      this.pending.splice(i, 1);
    }
  }

  snapshot(): Record<GpuSlot | 'render', { mean: number; worst: number }> {
    const out = {} as Record<GpuSlot | 'render', { mean: number; worst: number }>;
    for (const slot of GPU_SLOTS) {
      out[slot] = { mean: this.stats[slot].mean, worst: this.stats[slot].worst };
    }
    // Sum of means is the mean of sums. The worst is an upper bound, since the
    // four worst cases need not come from one frame.
    const parts = [out.upload, out.pass1, out.pass2, out.pass3];
    out.render = {
      mean: parts.reduce((total, part) => total + part.mean, 0),
      worst: parts.reduce((total, part) => total + part.worst, 0),
    };
    return out;
  }

  dispose(): void {
    if (this.active) this.end();
    for (const entry of this.pending) {
      this.gl.deleteQuery(entry.query);
    }
    this.pending.length = 0;
  }
}
