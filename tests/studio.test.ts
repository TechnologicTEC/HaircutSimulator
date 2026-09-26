import { describe, expect, it } from 'vitest';
import { onTarget, STUDIO_ANGLES, angleById } from '../src/studio/angles';
import { squareCrop } from '../src/studio/crop';
import { resultKey } from '../src/studio/session';
import { classifyMessage, errorMessageFromData, readQuota, SseParser } from '../src/studio/space';
import { STUDIO_STYLES } from '../src/studio/styles';
import { faceCentreX, yawFromMatrix } from '../src/studio/yaw';

// Refusal texts exactly as spaces 0.51.3 builds them (zero/client.py) for an account caller.
const QUOTA =
  'You have exceeded your free ZeroGPU quota (30s requested vs. 12.5s left). Try again in 3:04:05. ' +
  'Subscribe to Hugging Face PRO to get 25 min of ZeroGPU quota a day - https://hf.co/subscribe/pro';
const RUNS = 'You have exceeded your ZeroGPU runs limit. ';

describe('classifyMessage', () => {
  it('reads the quota refusal: requested, left and the reset', () => {
    expect(classifyMessage(QUOTA)).toEqual({
      kind: 'quota',
      requestedS: 30,
      leftS: 12.5,
      retryIn: '3:04:05',
    });
  });

  it('tells the runs limit from the quota refusal', () => {
    expect(classifyMessage(RUNS).kind).toBe('runs-limit');
  });

  it('names an aborted GPU task, a call with no token, and anything else', () => {
    expect(classifyMessage('GPU task aborted').kind).toBe('gpu-aborted');
    expect(classifyMessage('Space app has reached its GPU limit. Retry later').kind).toBe('unsigned');
    expect(classifyMessage('No image.')).toEqual({ kind: 'failed', message: 'No image.' });
  });

  it('says there was no reason when the Space gave none', () => {
    expect(classifyMessage(null)).toEqual({ kind: 'failed', message: null });
  });
});

describe('errorMessageFromData', () => {
  it('takes the message from a gr.Error payload, and null from an uncaught exception', () => {
    expect(errorMessageFromData({ error: RUNS, title: 'ZeroGPU quota exceeded' })).toBe(RUNS);
    expect(errorMessageFromData({ error: null })).toBeNull();
    expect(errorMessageFromData('bare text')).toBe('bare text');
    expect(errorMessageFromData(null)).toBeNull();
  });
});

describe('SseParser', () => {
  it('returns events only once their block is complete, across chunk boundaries', () => {
    const p = new SseParser();
    expect(p.push('event: heartbeat\ndata: null\n\nevent: comp')).toEqual([
      { event: 'heartbeat', data: 'null' },
    ]);
    expect(p.push('lete\r\ndata: [{"path": "/x.png"}]\r\n\r\n')).toEqual([
      { event: 'complete', data: '[{"path": "/x.png"}]' },
    ]);
  });

  it('flushes a final block with no trailing blank line', () => {
    const p = new SseParser();
    expect(p.push('event: error\ndata: {"error": null}')).toEqual([]);
    expect(p.flush()).toEqual([{ event: 'error', data: '{"error": null}' }]);
  });
});

describe('readQuota', () => {
  it('reads server/app.py quota_check outcomes', () => {
    expect(readQuota({ outcome: 'refused-exceeded', left_s: 286, retry_in: '23:10:00' })).toEqual({
      outcome: 'refused-exceeded',
      leftS: 286,
      retryIn: '23:10:00',
    });
    expect(readQuota({ outcome: 'GRANTED' }).leftS).toBeNull();
  });
});

describe('squareCrop', () => {
  it('matches the spike: full height, centred, clamped inside the frame', () => {
    // prep_inputs.py left34: cx 864 on 1920x1080 -> x0 = 864 - 540 = 324.
    expect(squareCrop(1920, 1080, 864 / 1920)).toEqual({ sx: 324, sy: 0, side: 1080 });
    expect(squareCrop(1920, 1080, 0.02)).toEqual({ sx: 0, sy: 0, side: 1080 });
    expect(squareCrop(1920, 1080, 0.99)).toEqual({ sx: 840, sy: 0, side: 1080 });
    expect(squareCrop(640, 480, null)).toEqual({ sx: 80, sy: 0, side: 480 });
  });
});

/** A rotation about y by `deg`, as a column-major 4x4 like MediaPipe's Matrix.data. */
function rotY(deg: number): number[] {
  const t = (deg * Math.PI) / 180;
  const c = Math.cos(t);
  const s = Math.sin(t);
  // columns: x axis, y axis, z axis (forward), translation
  return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, -50, 1];
}

describe('yaw', () => {
  it('reads the forward axis angle, with the sign measured on the spike frames', () => {
    expect(yawFromMatrix(rotY(-45.7))).toBeCloseTo(-45.7, 6);
    expect(yawFromMatrix(rotY(43.8))).toBeCloseTo(43.8, 6);
    expect(yawFromMatrix(rotY(0))).toBeCloseTo(0, 6);
  });

  it('centres on the mean landmark x, and has none without a face', () => {
    expect(faceCentreX([{ x: 0.4, y: 0 }, { x: 0.6, y: 1 }])).toBeCloseTo(0.5, 9);
    expect(faceCentreX([])).toBeNull();
  });

  it('is on target within ±10 degrees of the MediaPipe targets', () => {
    const left = angleById('left');
    expect(onTarget(-45.7 + 10, left)).toBe(true);
    expect(onTarget(-45.7 + 10.1, left)).toBe(false);
    expect(onTarget(null, angleById('front'))).toBe(false);
    // MediaPipe on the spike's front-motionclip / left34 / right34, never insightface's numbers.
    expect(STUDIO_ANGLES.map((a) => a.targetYaw)).toEqual([-0.4, -45.7, 43.8]);
  });
});

describe('styles', () => {
  it('are the spike prompts, verbatim, each with the seed it was judged on', () => {
    // Buzz dropped from v1 (ADR 0007).
    expect(STUDIO_STYLES.map((s) => [s.label, s.seed])).toEqual([
      ['Crop fade', 0],
      ['Long curtains', 0],
      ['Textured quiff', 4], // ADR 0008: pinned to seed 4, tied to this exact wording
    ]);
    // run.py STYLES["curtains"] + KEEP
    expect(STUDIO_STYLES[1]?.prompt).toBe(
      'Give him medium-length curtain hair parted in the middle, falling to his ears. Change only ' +
        'the hair. Keep his face, facial features, expression, skin, ears, clothes, background, ' +
        'framing and lighting exactly the same.',
    );
    // run.py STYLES["quiff-q1s"] + KEEP: the wording seed 4 was judged on
    expect(STUDIO_STYLES[2]?.prompt).toBe(
      'Give him a textured quiff: short tapered sides, and the hair on top swept up and back at the ' +
        'front, with a matte, messy texture. Change only the hair. Keep his face, facial features, ' +
        'expression, skin, ears, clothes, background, framing and lighting exactly the same.',
    );
    expect(resultKey(3, 'quiff', 4)).toBe('3|quiff|4');
  });
});
