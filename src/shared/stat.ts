/**
 * Rolling mean and worst case over the last N samples.
 *
 * Worst is not decoration. A 34.8ms mean with a 47ms worst is a different
 * problem from a flat 34.8ms — the first has a tail to explain, the second is
 * uniform cost. Reporting only the mean loses the distinction that says which.
 */
export class Stat {
  private readonly samples: number[] = [];

  /** 120 samples is about four seconds at 30fps — long enough to catch a periodic tail. */
  constructor(private readonly capacity = 120) {}

  push(value: number): void {
    this.samples.push(value);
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

  get worst(): number {
    let worst = 0;
    for (const value of this.samples) {
      if (value > worst) worst = value;
    }
    return worst;
  }

  reset(): void {
    this.samples.length = 0;
  }
}
