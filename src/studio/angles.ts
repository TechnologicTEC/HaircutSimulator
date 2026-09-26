/**
 * The three Studio angles and their yaw targets (SPEC §3, reporter 2026-09-26).
 *
 * THESE ARE MEDIAPIPE VALUES: what Studio's own landmarker (`yaw.ts`) reads on
 * the spike's judged three-angle inputs (spike doc section 11;
 * `tests/studio/yawCalibration.spec.ts`, 2026-09-26): front-motionclip -0.4,
 * left34 -45.7, right34 +43.8. All within +/-10. "Left" is the user's own left.
 *
 * insightface, which the spike used, reads the same ¾ frames 6-10 degrees
 * further round (-51.7, +53.6). The two instruments must never be mixed: a
 * target from one checked against a reading from the other is off by that much.
 */

export type AngleId = 'front' | 'left' | 'right';

export interface StudioAngle {
  readonly id: AngleId;
  readonly label: string;
  /** Degrees. Negative is the user's left. */
  readonly targetYaw: number;
  /** How to get there, said to someone looking at a mirrored preview. */
  readonly instruction: string;
}

export const YAW_TOLERANCE_DEG = 10;

export const STUDIO_ANGLES: readonly StudioAngle[] = [
  { id: 'front', label: 'Front', targetYaw: -0.4, instruction: 'Face the camera.' },
  {
    id: 'left',
    label: 'Left ¾',
    targetYaw: -45.7,
    instruction: 'Turn your head to your left.',
  },
  {
    id: 'right',
    label: 'Right ¾',
    targetYaw: 43.8,
    instruction: 'Turn your head to your right.',
  },
];

export function angleById(id: AngleId): StudioAngle {
  const angle = STUDIO_ANGLES.find((a) => a.id === id);
  if (angle === undefined) throw new Error(`unknown angle ${id}`);
  return angle;
}

export function onTarget(yaw: number | null, angle: StudioAngle): boolean {
  return yaw !== null && Math.abs(yaw - angle.targetYaw) <= YAW_TOLERANCE_DEG;
}
