import { describe, expect, it } from 'vitest';
import { FpsMeter } from '../src/shared/fps';

/**
 * The whole perf investigation rests on this number, so it gets tests. The old
 * implementation returned an integer count and could not distinguish 19.6 from
 * 20.4 — which is exactly the distinction the investigation needs.
 */
describe('FpsMeter', () => {
  const feed = (meter: FpsMeter, intervalMs: number, count: number, from = 0): void => {
    for (let i = 0; i < count; i++) meter.tick(from + i * intervalMs);
  };

  it('reports a fractional rate, not an integer bucket', () => {
    const meter = new FpsMeter();
    // 51ms spacing is 19.6fps. An integer count over a 1s window would say 20.
    feed(meter, 51, 20);

    expect(meter.fps).toBeCloseTo(1000 / 51, 4);
    expect(meter.fps).not.toBe(20);
  });

  it('separates rates an integer count would collapse together', () => {
    const slow = new FpsMeter();
    const fast = new FpsMeter();
    feed(slow, 51, 20); // 19.6fps
    feed(fast, 49, 20); // 20.4fps

    expect(slow.fps).toBeLessThan(20);
    expect(fast.fps).toBeGreaterThan(20);
  });

  it('reports the worst interval, not just the mean', () => {
    const meter = new FpsMeter();
    meter.tick(0);
    meter.tick(16);
    meter.tick(32);
    meter.tick(132); // one 100ms stall

    expect(meter.worstIntervalMs).toBe(100);
    expect(meter.meanIntervalMs).toBeCloseTo(44, 5);
  });

  it('reports zero until it has an interval to measure', () => {
    const meter = new FpsMeter();
    expect(meter.fps).toBe(0);

    meter.tick(0);
    expect(meter.fps).toBe(0);
  });

  it('keeps enough samples to stay measurable after the window slides', () => {
    const meter = new FpsMeter(1000);
    // Intervals longer than the whole window must not empty the buffer.
    feed(meter, 2000, 5);

    expect(meter.fps).toBeCloseTo(0.5, 5);
  });
});
