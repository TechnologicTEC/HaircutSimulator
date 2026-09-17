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
/**
 * Cap on retained values, for the percentiles below.
 *
 * Every Distribution in this app is pushed at the colour cadence (~3Hz), not
 * per frame, so 20,000 is about 1.8 hours of continuous use. Past it retention
 * stops and the percentiles report themselves unavailable rather than
 * summarising the first 20,000 readings of a longer session — a statistic
 * computed over a window shorter than the thing it describes is the third
 * measurement trap, and it has already fired here once.
 */
const MAX_RETAINED = 20_000;

export class Distribution {
  private n = 0;
  private runningMean = 0;
  private m2 = 0;
  private low = Number.POSITIVE_INFINITY;
  private high = Number.NEGATIVE_INFINITY;

  /**
   * Every value, KEPT SORTED, for percentiles. Mean and sd stay streaming
   * (Welford) and do not read this — it exists only because `min` and `max` are
   * both n=1 statistics, which `src/colour/measure.ts` already says of the tail
   * rows they describe. A session maximum says a thing can happen; it does not
   * say how often, and "how often" is what decides whether a symptom is a fault.
   *
   * SORTED ON INSERT, NOT ON READ, and that is a measured decision rather than
   * a tidy one. `percentile` used to copy and sort this array on every call.
   * The diagnostics panel reads p50 and p95 of ~33 distributions on every React
   * commit, ~3.6 times a second, and the arrays grow all session — so the
   * panel's render cost grew with session length: 95.7ms per second in the
   * first minute of a five-minute session against 148.9 in the fifth, and a
   * third of that at minute one with the table not rendered at all. Insertion
   * is a binary search plus a splice on an array of at most MAX_RETAINED, once
   * per reading at the colour cadence; reads are then an index.
   */
  private readonly values: number[] = [];
  private overflowed = false;

  push(value: number): void {
    if (!Number.isFinite(value)) return;
    this.n += 1;
    const delta = value - this.runningMean;
    this.runningMean += delta / this.n;
    this.m2 += delta * (value - this.runningMean);
    if (value < this.low) this.low = value;
    if (value > this.high) this.high = value;
    if (this.values.length < MAX_RETAINED) this.insert(value);
    else this.overflowed = true;
  }

  /**
   * One session percentile, by nearest rank.
   *
   * Same estimator as `lightnessPercentile` in `src/colour/measure.ts`, so a
   * within-reading percentile and a session percentile of the same quantity are
   * computed the same way and can be read against each other.
   *
   * NaN when there is nothing to report or when retention overflowed, which is
   * deliberately not zero: a zero would render as a number and be read as one.
   */
  percentile(fraction: number): number {
    if (this.n === 0 || this.overflowed) return Number.NaN;
    const index = Math.min(
      this.values.length - 1,
      Math.max(0, Math.round(fraction * (this.values.length - 1))),
    );
    return this.values[index];
  }

  /** Binary search for the insertion point, so the array stays sorted. */
  private insert(value: number): void {
    let low = 0;
    let high = this.values.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (this.values[mid] < value) low = mid + 1;
      else high = mid;
    }
    this.values.splice(low, 0, value);
  }

  /** The typical reading. Read against `mean`: far apart means a skewed session. */
  get p50(): number {
    return this.percentile(0.5);
  }

  /**
   * The near-worst reading, with several behind it.
   *
   * The statistic to reach for when `max` would be one reading. At n=90 this is
   * the 86th value with four above it, which is thin but is not n=1 — read it
   * against the count.
   */
  get p95(): number {
    return this.percentile(0.95);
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
