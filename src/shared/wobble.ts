/**
 * Absolute boundary wobble (D5).
 *
 * Standard deviation of the hair pixel count across a window, **in pixels**,
 * never as a coefficient of variation.
 *
 * The reason is measured (SPEC section 4): thick hair showed ~43,600 px of mask
 * at 1.1% CV, about 480px of wobble; sparse hair ~4,600 px at 8.4% CV, about
 * 390px. Nearly identical absolute instability, wildly different relative
 * numbers, because mask area grows faster than perimeter and instability lives
 * at the perimeter. A relative measure therefore penalises small masks for
 * being small, which is exactly backwards for the users most at risk.
 */
export class WobbleMeter {
  private readonly samples: number[] = [];

  /** 30 samples is a second at camera rate, matching the jitter window in SPEC section 4. */
  constructor(private readonly capacity = 30) {}

  push(hairPixels: number): void {
    this.samples.push(hairPixels);
    if (this.samples.length > this.capacity) {
      this.samples.shift();
    }
  }

  get mean(): number {
    if (this.samples.length === 0) return 0;
    let total = 0;
    for (const value of this.samples) total += value;
    return total / this.samples.length;
  }

  /** Standard deviation in pixels. Zero until there are at least two samples. */
  get wobblePx(): number {
    if (this.samples.length < 2) return 0;
    const mean = this.mean;
    let sumSq = 0;
    for (const value of this.samples) {
      const delta = value - mean;
      sumSq += delta * delta;
    }
    return Math.sqrt(sumSq / this.samples.length);
  }

  get count(): number {
    return this.samples.length;
  }

  reset(): void {
    this.samples.length = 0;
  }
}
