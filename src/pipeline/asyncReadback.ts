/**
 * Reading pixels back from the GPU without stalling.
 *
 * `readPixels` into client memory blocks until the GPU has drained. That is the
 * 25.66ms-of-a-30.34ms-frame cost recorded in
 * docs/decisions/0001-mask-never-leaves-the-gpu.md, and D1 prohibits it.
 *
 * The non-blocking form is three steps:
 *
 *   1. readPixels into a PIXEL_PACK_BUFFER, which queues rather than blocks
 *   2. a fence, which signals when that queued copy has actually happened
 *   3. getBufferSubData, only once the fence says the data is there
 *
 * The result arrives a few frames late. Every consumer here is a ratio, a
 * trend or a colour — none of them frame-exact quantities — so latency is free
 * and a stall is not.
 *
 * Buffers are recycled through a small ring. If the ring runs dry the sample is
 * dropped rather than waited on: blocking to make room would reintroduce
 * exactly the stall this exists to avoid.
 */

/**
 * Time spent inside `poll()` across every AsyncReadback on the page: the
 * zero-timeout fence checks and the getBufferSubData copies. A frame-time
 * instrument, read and reset by the render loop. It is already inside the
 * `reduce`, `gather` and `colour` phases, so it is reported as a part of them,
 * not beside them.
 */
let pollMs = 0;
let copies = 0;

/** Readback time and completed copies since the last call. */
export function takeReadbackCost(): { ms: number; copies: number } {
  const out = { ms: pollMs, copies };
  pollMs = 0;
  copies = 0;
  return out;
}

interface Pending<M> {
  buffer: WebGLBuffer;
  fence: WebGLSync;
  floats: number;
  meta: M;
}

export interface ReadbackResult<M> {
  readonly data: Float32Array;
  readonly meta: M;
}

export class AsyncReadback<M> {
  private readonly pending: Pending<M>[] = [];
  private readonly free: WebGLBuffer[] = [];
  private scratch = new Float32Array(0);
  private result: ReadbackResult<M> | null = null;

  /** Readbacks dropped because the ring was empty. A rising count means the GPU is behind. */
  private dropped = 0;

  constructor(
    private readonly gl: WebGL2RenderingContext,
    ringSize = 3,
  ) {
    for (let i = 0; i < ringSize; i++) {
      const buffer = gl.createBuffer();
      if (buffer !== null) this.free.push(buffer);
    }
  }

  /**
   * Queue a read of the currently bound framebuffer's colour attachment.
   *
   * The caller binds the framebuffer and is responsible for its own GL state;
   * this leaves PIXEL_PACK_BUFFER unbound and touches nothing else.
   */
  request(x: number, y: number, width: number, height: number, meta: M): void {
    const { gl } = this;
    const floats = width * height * 4;

    const buffer = this.free.pop();
    if (buffer === undefined) {
      this.dropped += 1;
      return;
    }

    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, floats * 4, gl.STREAM_READ);
    gl.readPixels(x, y, width, height, gl.RGBA, gl.FLOAT, 0);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);

    const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (fence === null) {
      this.free.push(buffer);
      return;
    }

    this.pending.push({ buffer, fence, floats, meta });
  }

  /**
   * Retire finished readbacks. Never blocks.
   *
   * Returns the newest result that has landed, or null if nothing new has.
   * The returned array is reused between calls — copy it if you need to keep it.
   */
  poll(): ReadbackResult<M> | null {
    const { gl } = this;
    let updated = false;
    const started = performance.now();

    while (this.pending.length > 0) {
      const head = this.pending[0];
      // Zero timeout: ask whether it is done, never wait for it to be.
      const status = gl.clientWaitSync(head.fence, gl.SYNC_FLUSH_COMMANDS_BIT, 0);

      if (status === gl.ALREADY_SIGNALED || status === gl.CONDITION_SATISFIED) {
        if (this.scratch.length < head.floats) {
          this.scratch = new Float32Array(head.floats);
        }
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, head.buffer);
        gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, this.scratch, 0, head.floats);
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);

        this.result = { data: this.scratch.subarray(0, head.floats), meta: head.meta };
        updated = true;
        copies += 1;

        gl.deleteSync(head.fence);
        this.free.push(head.buffer);
        this.pending.shift();
      } else if (status === gl.WAIT_FAILED) {
        gl.deleteSync(head.fence);
        this.free.push(head.buffer);
        this.pending.shift();
      } else {
        break; // fences signal in order, so a pending head means the rest are too
      }
    }

    pollMs += performance.now() - started;
    return updated ? this.result : null;
  }

  /** The most recent completed result, whether or not it landed this call. */
  get latest(): ReadbackResult<M> | null {
    return this.result;
  }

  get droppedCount(): number {
    return this.dropped;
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
    this.result = null;
  }
}
