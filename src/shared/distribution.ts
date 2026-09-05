/**
 * Running distribution: mean, standard deviation, min and max.
 *
 * Point estimates hid two separate problems in this repo already — a rolling
 * window that reported clip position, and a fixture table whose single values
 * turned out to be samples from a wide distribution. A measurement that decides
 * a threshold has to arrive with its own spread attached, so the threshold can
 * be compared against it.
 *
 * Welford's method rather than summing squares: the quantities here are small
 * (chroma around 0.02) and the naive form loses precision to cancellation
 * exactly where the decisions are being made.
 */
export class Distribution {
  private n = 0;
  private runningMean = 0;
  private m2 = 0;
  private low = Number.POSITIVE_INFINITY;
  private high = Number.NEGATIVE_INFINITY;

  push(value: number): void {
    if (!Number.isFinite(value)) return;
    this.n += 1;
    const delta = value - this.runningMean;
    this.runningMean += delta / this.n;
    this.m2 += delta * (value - this.runningMean);
    if (value < this.low) this.low = value;
    if (value > this.high) this.high = value;
  }

  get count(): number {
    return this.n;
  }

  get mean(): number {
    return this.n === 0 ? 0 : this.runningMean;
  }

  /** Sample standard deviation. Zero until there are two samples to spread. */
  get sd(): number {
    return this.n < 2 ? 0 : Math.sqrt(this.m2 / (this.n - 1));
  }

  get min(): number {
    return this.n === 0 ? 0 : this.low;
  }

  get max(): number {
    return this.n === 0 ? 0 : this.high;
  }

  /**
   * Standard error of the mean.
   *
   * The discriminating number when asking whether a reading moved because the
   * thing being measured moved, or because a different set of pixels happened
   * to be sampled.
   */
  get standardError(): number {
    return this.n < 2 ? 0 : this.sd / Math.sqrt(this.n);
  }

  summary(): string {
    return `${this.mean.toFixed(4)} sd ${this.sd.toFixed(4)} [${this.min.toFixed(4)}, ${this.max.toFixed(4)}] n=${this.n}`;
  }
}
