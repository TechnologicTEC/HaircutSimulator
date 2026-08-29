import { describe, expect, it } from 'vitest';
import { extractClassMask } from '../src/vision/mask';
import { SelfieClass } from '../src/vision/classes';

const { Background, Hair, FaceSkin } = SelfieClass;

describe('extractClassMask', () => {
  it('selects only the target class', () => {
    const categories = new Uint8Array([Background, Hair, FaceSkin, Hair]);
    const mask = extractClassMask(categories, 2, 2, Hair);

    expect(Array.from(mask.data)).toEqual([0, 1, 0, 1]);
  });

  it('returns a Float32Array, not a boolean or byte array', () => {
    const mask = extractClassMask(new Uint8Array([Hair]), 1, 1, Hair);

    // Masks are Float32Array 0..1 everywhere, even at extraction where every
    // value is still exactly 0 or 1. Feathering (D3) needs somewhere to write.
    expect(mask.data).toBeInstanceOf(Float32Array);
  });

  it('carries the dimensions it was given rather than assuming 256x256', () => {
    const mask = extractClassMask(new Uint8Array(640 * 480), 640, 480, Hair);

    expect(mask.width).toBe(640);
    expect(mask.height).toBe(480);
    expect(mask.data.length).toBe(640 * 480);
  });

  it('reuses a supplied buffer instead of allocating', () => {
    const buffer = new Float32Array(4);
    const mask = extractClassMask(new Uint8Array([Hair, Background, Hair, Background]), 2, 2, Hair, buffer);

    expect(mask.data).toBe(buffer);
  });

  it('ignores a supplied buffer of the wrong length', () => {
    const buffer = new Float32Array(9);
    const mask = extractClassMask(new Uint8Array([Hair, Background, Hair, Background]), 2, 2, Hair, buffer);

    expect(mask.data).not.toBe(buffer);
    expect(mask.data.length).toBe(4);
  });

  it('clears stale values from a reused buffer', () => {
    const buffer = new Float32Array([1, 1, 1, 1]);
    const mask = extractClassMask(new Uint8Array([Background, Background, Background, Background]), 2, 2, Hair, buffer);

    expect(Array.from(mask.data)).toEqual([0, 0, 0, 0]);
  });

  it('rejects a category array too small for the stated dimensions', () => {
    expect(() => extractClassMask(new Uint8Array(3), 2, 2, Hair)).toThrow(/expected at least 4/);
  });
});
