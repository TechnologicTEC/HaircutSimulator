/**
 * Head yaw and face centre from a MediaPipe face landmarker result.
 *
 * Yaw is the horizontal angle of the face's forward axis: the canonical face
 * model's +z axis, mapped into camera space by the facial transformation matrix.
 * Reading one axis rather than decomposing Euler angles keeps it free of any
 * rotation-order convention; pitch and roll move it only slightly.
 *
 * The matrix is 4x4, column-major (MediaPipe's `Matrix.data`), so row i, column
 * j is data[j * 4 + i] and the forward axis is column 2: (data[8], data[9],
 * data[10]).
 *
 * The frame it is measured on is the camera's own, unmirrored, which is also
 * the frame Studio sends. The user's left is negative, as in the spike's
 * insightface readings. Measured on the spike's own frames
 * (`tests/studio/yawCalibration.spec.ts`, 2026-09-26): the raw angle already has
 * that sign (left three-quarter -45.7, right +43.8, front 0.3 / -0.4), so the
 * sign is +1. MediaPipe reads those two frames 6.0 and 9.8 degrees lower than
 * insightface did (-51.7, +53.6); the angle targets are MediaPipe values
 * (`angles.ts`), and insightface numbers must not be compared against them.
 */

/** +1 or -1: which way MediaPipe's forward axis turns when the user turns left. */
export const YAW_SIGN = 1;

export function yawFromMatrix(data: ArrayLike<number>): number {
  const fx = data[8] ?? 0;
  const fz = data[10] ?? 1;
  return (YAW_SIGN * Math.atan2(fx, fz) * 180) / Math.PI;
}

export interface LandmarkPoint {
  readonly x: number;
  readonly y: number;
}

/**
 * Horizontal centre of the face, normalised 0..1 in the unmirrored frame: the
 * mean x of every landmark. The spike centred its crops on the head by eye
 * (`prep_inputs.py`). On its frames this sits within 2-28 px of that (of 1024)
 * facing the camera, but 108 px (left three-quarter, image-left of it) and
 * 157 px (right, image-right) off it on a turned head (calibration spec,
 * 2026-09-26). ACCEPTED, not corrected (reporter, 2026-09-26): the spike's
 * centre was placed by eye, so correcting to it would match a guess with code.
 * Revisit only if the output looks wrong.
 */
export function faceCentreX(landmarks: readonly LandmarkPoint[]): number | null {
  if (landmarks.length === 0) return null;
  let sum = 0;
  for (const p of landmarks) sum += p.x;
  return sum / landmarks.length;
}
