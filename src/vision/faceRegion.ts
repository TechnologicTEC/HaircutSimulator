import { FaceLandmarker } from '@mediapipe/tasks-vision';
import type { NormalizedLandmark } from '@mediapipe/tasks-vision';

/**
 * Face area from landmarks — the denominator D2 requires.
 *
 * D2 exists because frame-relative coverage is meaningless: it varied 4x on one
 * head purely from camera distance (SPEC section 4), since it measures how
 * close someone is sitting rather than how much hair they have. Face area moves
 * with distance in the same way, so the ratio cancels it.
 */

/**
 * Indices around the face oval, in order.
 *
 * FACE_LANDMARKS_FACE_OVAL is a list of {start, end} edges, not an ordered
 * ring, so the edges are walked into a cycle. Order matters: the shoelace
 * formula on an unordered point set returns a self-intersecting polygon's
 * signed area, which is not the face.
 */
function ovalRing(): number[] {
  const next = new Map<number, number>();
  for (const edge of FaceLandmarker.FACE_LANDMARKS_FACE_OVAL) {
    next.set(edge.start, edge.end);
  }

  const first = FaceLandmarker.FACE_LANDMARKS_FACE_OVAL[0]?.start;
  if (first === undefined) return [];

  const ring: number[] = [first];
  const seen = new Set<number>([first]);
  let cursor = first;

  for (;;) {
    const following = next.get(cursor);
    if (following === undefined || seen.has(following)) break;
    ring.push(following);
    seen.add(following);
    cursor = following;
  }

  return ring;
}

const OVAL_RING = ovalRing();

export interface FaceRegion {
  /** Polygon area in pixels squared. */
  readonly areaPx: number;
  /** Bounding box of the oval, in pixels. Useful for framing checks. */
  readonly width: number;
  readonly height: number;
}

/**
 * Signed polygon area by the shoelace formula, taken absolute.
 *
 * Landmarks arrive normalised to 0..1, so they are scaled to pixels before the
 * area is taken — an area in normalised units would silently change meaning if
 * the capture resolution ever did.
 */
export function faceRegionFrom(
  landmarks: readonly NormalizedLandmark[],
  frameWidth: number,
  frameHeight: number,
): FaceRegion | null {
  if (OVAL_RING.length < 3) return null;

  let twiceArea = 0;
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (let i = 0; i < OVAL_RING.length; i++) {
    const current = landmarks[OVAL_RING[i]];
    const following = landmarks[OVAL_RING[(i + 1) % OVAL_RING.length]];
    if (current === undefined || following === undefined) return null;

    const x0 = current.x * frameWidth;
    const y0 = current.y * frameHeight;
    const x1 = following.x * frameWidth;
    const y1 = following.y * frameHeight;

    twiceArea += x0 * y1 - x1 * y0;

    if (x0 < minX) minX = x0;
    if (x0 > maxX) maxX = x0;
    if (y0 < minY) minY = y0;
    if (y0 > maxY) maxY = y0;
  }

  const areaPx = Math.abs(twiceArea) / 2;
  if (!Number.isFinite(areaPx) || areaPx <= 0) return null;

  return { areaPx, width: maxX - minX, height: maxY - minY };
}

/**
 * Face-normalised coverage (D2): hair area as a multiple of face area.
 *
 * Not a percentage of the frame. A value near 1 means the hair occupies about
 * as many pixels as the face does.
 */
export function faceNormalisedCoverage(hairPixels: number, region: FaceRegion): number {
  return hairPixels / region.areaPx;
}
