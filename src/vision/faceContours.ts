import { FaceLandmarker } from '@mediapipe/tasks-vision';
import type { NormalizedLandmark } from '@mediapipe/tasks-vision';

/**
 * Face regions, used to decide where skin may be sampled from (D6).
 *
 * The segmenter's face-skin class is a region of the image, not a promise about
 * what is in it. Lips, brows and eyes sit inside the face and none of them are
 * skin; if the class includes them then a skin reference taken over the whole
 * class is dragged by whatever they contribute — lips especially, which are
 * both saturated and red. That would bias every hair colour measured against
 * it, in a direction that looks exactly like the warm bias D6 exists to remove.
 *
 * So this module exists to answer that empirically rather than assume it, and
 * to exclude the features if the answer says to.
 *
 * All coordinates here are video-normalised: x and y in 0..1 with y increasing
 * downward, matching what MediaPipe hands back. The frame texture's UV space
 * has v increasing upward, so callers convert.
 */

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Box {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

/**
 * Walk a connection list into an ordered ring.
 *
 * The contour constants are lists of {start, end} edges, not ordered rings, and
 * order matters for anything polygon-shaped. Shared with faceRegion.ts, which
 * needs it for the shoelace area.
 */
export function contourRing(connections: readonly { start: number; end: number }[]): number[] {
  const next = new Map<number, number>();
  for (const edge of connections) next.set(edge.start, edge.end);

  const first = connections[0]?.start;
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

/** Every distinct index a connection list mentions, ring or not. */
function indicesOf(connections: readonly { start: number; end: number }[]): number[] {
  const seen = new Set<number>();
  for (const edge of connections) {
    seen.add(edge.start);
    seen.add(edge.end);
  }
  return [...seen];
}

const OVAL_RING = contourRing(FaceLandmarker.FACE_LANDMARKS_FACE_OVAL);

/**
 * Feature groups excluded from skin sampling.
 *
 * Bounding boxes rather than polygons: the lip contour is two rings (outer and
 * inner) and walking it as one cycle would silently produce a wrong polygon. A
 * box is conservative — it excludes a little more than the feature — which is
 * the right direction for a reference measurement.
 */
const FEATURE_GROUPS: readonly (readonly { start: number; end: number }[])[] = [
  FaceLandmarker.FACE_LANDMARKS_LIPS,
  FaceLandmarker.FACE_LANDMARKS_LEFT_EYE,
  FaceLandmarker.FACE_LANDMARKS_RIGHT_EYE,
  FaceLandmarker.FACE_LANDMARKS_LEFT_EYEBROW,
  FaceLandmarker.FACE_LANDMARKS_RIGHT_EYEBROW,
];

const FEATURE_INDICES: readonly number[][] = FEATURE_GROUPS.map((group) => indicesOf(group));

export const FEATURE_NAMES = ['lips', 'leftEye', 'rightEye', 'leftBrow', 'rightBrow'] as const;
export type FeatureName = (typeof FEATURE_NAMES)[number];

/** Grow each feature box by this much of its own size, to catch the soft boundary. */
const FEATURE_MARGIN = 0.15;

export interface FaceMap {
  readonly oval: readonly Point[];
  readonly features: readonly Box[];
}

export function faceMapFrom(landmarks: readonly NormalizedLandmark[]): FaceMap | null {
  if (OVAL_RING.length < 3) return null;

  const oval: Point[] = [];
  for (const index of OVAL_RING) {
    const point = landmarks[index];
    if (point === undefined) return null;
    oval.push({ x: point.x, y: point.y });
  }

  const features: Box[] = [];
  for (const group of FEATURE_INDICES) {
    let x0 = Number.POSITIVE_INFINITY;
    let y0 = Number.POSITIVE_INFINITY;
    let x1 = Number.NEGATIVE_INFINITY;
    let y1 = Number.NEGATIVE_INFINITY;

    for (const index of group) {
      const point = landmarks[index];
      if (point === undefined) continue;
      if (point.x < x0) x0 = point.x;
      if (point.x > x1) x1 = point.x;
      if (point.y < y0) y0 = point.y;
      if (point.y > y1) y1 = point.y;
    }
    if (!Number.isFinite(x0)) continue;

    const padX = (x1 - x0) * FEATURE_MARGIN;
    const padY = (y1 - y0) * FEATURE_MARGIN;
    features.push({ x0: x0 - padX, y0: y0 - padY, x1: x1 + padX, y1: y1 + padY });
  }

  return { oval, features };
}

/** Bounding box of the face oval, in video-normalised coordinates. */
export function ovalBox(map: FaceMap): Box {
  let x0 = Number.POSITIVE_INFINITY;
  let y0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let y1 = Number.NEGATIVE_INFINITY;

  for (const point of map.oval) {
    if (point.x < x0) x0 = point.x;
    if (point.x > x1) x1 = point.x;
    if (point.y < y0) y0 = point.y;
    if (point.y > y1) y1 = point.y;
  }
  return { x0, y0, x1, y1 };
}

/** Ray-casting point-in-polygon. */
export function insidePolygon(polygon: readonly Point[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i];
    const b = polygon[j];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) {
      inside = !inside;
    }
  }
  return inside;
}

export function insideBox(box: Box, x: number, y: number): boolean {
  return x >= box.x0 && x <= box.x1 && y >= box.y0 && y <= box.y1;
}

/** Which feature a point falls in, or null for face skin proper. */
export function featureAt(map: FaceMap, x: number, y: number): FeatureName | null {
  for (let i = 0; i < map.features.length; i++) {
    if (insideBox(map.features[i], x, y)) return FEATURE_NAMES[i];
  }
  return null;
}
