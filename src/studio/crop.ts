/**
 * The frame Studio sends: a full-height square from the camera frame, centred
 * on the face, at 1024 x 1024, as PNG.
 *
 * That is the shape of every input the spike generated from and judged
 * (`tools/studio-spike/prep_inputs.py`: `square()`), and it has to be square
 * here because `server/app.py` resizes whatever arrives to 1024 x 1024 without
 * cropping, which would squash a 16:9 frame. PNG until the approved PNG vs JPEG
 * comparison says otherwise (reporter, 2026-09-26); it has not run (2026-09-28).
 */

export const SEND_SIZE = 1024;

export interface CropRect {
  readonly sx: number;
  readonly sy: number;
  readonly side: number;
}

/**
 * Full frame height, centred on `centreX` (normalised, unmirrored), clamped so
 * the square stays inside the frame. With no face, the frame's own centre.
 * Same arithmetic as the spike's `square()`.
 */
export function squareCrop(width: number, height: number, centreX: number | null): CropRect {
  const side = Math.min(width, height);
  const cx = (centreX ?? 0.5) * width;
  const sx = Math.min(Math.max(Math.round(cx - side / 2), 0), width - side);
  const sy = Math.round((height - side) / 2);
  return { sx, sy, side };
}

/**
 * Draw the crop from the live video into a fresh canvas and encode it. The
 * canvas is Studio's own and never touches Mirror's (privacy note, decision 1).
 */
export async function captureSquare(video: HTMLVideoElement, rect: CropRect): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = SEND_SIZE;
  canvas.height = SEND_SIZE;
  const ctx = canvas.getContext('2d');
  if (ctx === null) throw new Error('No 2D context for the capture canvas.');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(video, rect.sx, rect.sy, rect.side, rect.side, 0, 0, SEND_SIZE, SEND_SIZE);
  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob === null) reject(new Error('The capture could not be encoded.'));
      else resolve(blob);
    }, 'image/png');
  });
}
