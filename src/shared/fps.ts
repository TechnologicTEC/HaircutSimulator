/**
 * Frame rate over a trailing window, as a real number.
 *
 * An integer count of stamps inside a 1s window — which is what this used to
 * return, and what tools/hair-mask-spike.html still returns — cannot resolve
 * 19.6 from 20.4. That gap is the difference between a scheduling artefact and
 * a coincidence, so the count is divided by the actual elapsed span instead.
 *
 * `worstIntervalMs` is here because a mean hides stalls. A steady 50ms and a
 * mix of 33ms with periodic 100ms hitches produce the same average and have
 * completely different causes.
 */
export class FpsMeter {
  private readonly stamps: number[] = [];

  constructor(private readonly windowMs = 1000) {}

  tick(now: number): void {
    this.stamps.push(now);
    // Keep at least two stamps, or there is no interval to measure.
    while (this.stamps.length > 2 && now - this.stamps[0] > this.windowMs) {
      this.stamps.shift();
    }
  }

  get fps(): number {
    const span = this.spanMs;
    if (span <= 0) return 0;
    return ((this.stamps.length - 1) * 1000) / span;
  }

  get meanIntervalMs(): number {
    const span = this.spanMs;
    if (span <= 0) return 0;
    return span / (this.stamps.length - 1);
  }

  get worstIntervalMs(): number {
    let worst = 0;
    for (let i = 1; i < this.stamps.length; i++) {
      const gap = this.stamps[i] - this.stamps[i - 1];
      if (gap > worst) worst = gap;
    }
    return worst;
  }

  private get spanMs(): number {
    if (this.stamps.length < 2) return 0;
    return this.stamps[this.stamps.length - 1] - this.stamps[0];
  }

  reset(): void {
    this.stamps.length = 0;
  }
}
