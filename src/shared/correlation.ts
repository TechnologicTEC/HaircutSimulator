/**
 * Running Pearson correlation between two paired series.
 *
 * Exists to test D6's premise directly rather than infer it from whether a fix
 * helps. D6 divides hair by skin to cancel a shared illuminant, and the
 * variance of a ratio only falls when numerator and denominator move together.
 * So the premise is testable: hair and skin brightness should be correlated
 * over whatever variation the correction is meant to remove.
 *
 * If they correlate within a clip, normalising should stabilise the reading. If
 * they do not, normalising adds two independent variances instead of cancelling
 * one shared one — and no amount of tuning the reference will fix that, because
 * the correction is being applied to variation it was never derived from.
 */
export class Correlation {
  private n = 0;
  private sumX = 0;
  private sumY = 0;
  private sumXX = 0;
  private sumYY = 0;
  private sumXY = 0;

  push(x: number, y: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    this.n += 1;
    this.sumX += x;
    this.sumY += y;
    this.sumXX += x * x;
    this.sumYY += y * y;
    this.sumXY += x * y;
  }

  get count(): number {
    return this.n;
  }

  /** Pearson r, in -1..1. Zero when there are too few pairs to say anything. */
  get r(): number {
    if (this.n < 3) return 0;
    const covariance = this.sumXY / this.n - (this.sumX / this.n) * (this.sumY / this.n);
    const varianceX = this.sumXX / this.n - (this.sumX / this.n) ** 2;
    const varianceY = this.sumYY / this.n - (this.sumY / this.n) ** 2;
    const denominator = Math.sqrt(Math.max(varianceX, 0) * Math.max(varianceY, 0));
    return denominator < 1e-12 ? 0 : covariance / denominator;
  }
}
