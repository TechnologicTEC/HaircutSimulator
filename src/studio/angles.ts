/**
 * The three Studio angles and their yaw targets (SPEC §3, reporter 2026-09-26).
 *
 * The three-quarter targets are the yaw insightface measured on the spike's
 * judged inputs (spike doc section 11): -51.7 degrees for the left
 * three-quarter frame, +53.6 for the right. Front is 0. All within +/-10.
 * "Left" is the user's own left, as in the spike's frames.
 *
 * These are insightface readings; the guidance measures yaw with MediaPipe's
 * face landmarker (`yaw.ts`). On the same two frames MediaPipe reads -45.7 and
 * +43.8 (`tests/studio/yawCalibration.spec.ts`, 2026-09-26), so a head held
 * where the spike's frames were reads 6.0 and 9.8 degrees short of these
 * targets. Held as approved pending the reporter's decision; not re-derived.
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
  { id: 'front', label: 'Front', targetYaw: 0, instruction: 'Face the camera.' },
  {
    id: 'left',
    label: 'Left ¾',
    targetYaw: -51.7,
    instruction: 'Turn your head to your left.',
  },
  {
    id: 'right',
    label: 'Right ¾',
    targetYaw: 53.6,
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
