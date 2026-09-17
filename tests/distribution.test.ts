import { describe, expect, it } from 'vitest';
import { Distribution } from '../src/shared/distribution';

/**
 * The percentiles are read from a sorted array kept sorted on insert, because
 * sorting on read made the diagnostics panel's cost grow with session length
 * (docs/PROGRESS.md, 2026-09-18). These pin the behaviour that change had to
 * preserve: same estimator, same answers, whatever order values arrive in.
 */

/** The estimator the class documents: nearest rank over the retained values. */
function naive(values: readonly number[], fraction: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(fraction * (sorted.length - 1))))];
}

describe('Distribution percentiles', () => {
  it('agrees with sorting on read, whatever the order', () => {
    // Deterministic, and deliberately not monotonic: ascending input would pass
    // even if insertion appended.
    const values: number[] = [];
    let x = 0.5;
    for (let i = 0; i < 500; i++) {
      x = (x * 7919 + 0.137) % 1;
      values.push(x);
    }
    const dist = new Distribution();
    for (const value of values) dist.push(value);

    for (const fraction of [0, 0.05, 0.5, 0.95, 1]) {
      expect(dist.percentile(fraction)).toBe(naive(values, fraction));
    }
    expect(dist.p50).toBe(naive(values, 0.5));
    expect(dist.p95).toBe(naive(values, 0.95));
    expect(dist.min).toBe(Math.min(...values));
    expect(dist.max).toBe(Math.max(...values));
    expect(dist.count).toBe(values.length);
  });

  it('keeps mean and sd streaming, and ignores non-finite values', () => {
    const dist = new Distribution();
    for (const value of [1, 2, 3, 4]) dist.push(value);
    dist.push(Number.NaN);
    dist.push(Number.POSITIVE_INFINITY);
    expect(dist.count).toBe(4);
    expect(dist.mean).toBeCloseTo(2.5, 12);
    expect(dist.sd).toBeCloseTo(Math.sqrt(5 / 3), 12);
    expect(dist.p50).toBe(3);
  });

  it('reports nothing rather than zero when empty', () => {
    const dist = new Distribution();
    expect(Number.isNaN(dist.p50)).toBe(true);
    expect(dist.mean).toBe(0);
  });
});
