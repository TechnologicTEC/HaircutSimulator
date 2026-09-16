import { existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

/**
 * On-demand clips from the developer's own webcam.
 *
 * DELIBERATELY NOT IN `tests/camera/fixtures.ts`. These are not members of the
 * standing six and must never join `FIXTURES`:
 *
 * - Adding them would put two more Playwright projects into every run of the
 *   main suite, at ~1 minute each on files 6.7x the size of the others.
 * - `fullRunReporter` derives its expected coverage from `FIXTURES`, so adding
 *   them would change the denominator of the pass count that goes into commit
 *   messages -- the exact drift that reporter exists to prevent.
 * - Their numbers are not comparable to the six anyway: different camera,
 *   1920x1080 rather than 640x480, and FULL rather than LIMITED colour range. A
 *   row for either of them in the SPEC section 4.4 or 4.6 tables would be
 *   misleading rather than informative.
 *
 * They answer a different question: does the pipeline still behave on the
 * hardware the developer actually uses, after a change has passed on the six.
 * Run them after the main suite, never instead of it.
 *
 * See `tests/fixtures/camera/fixtures.md` for the shoot conditions, the
 * conversion commands, and what each clip can and cannot be used to claim.
 */

export const CLIP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../fixtures/camera');

export interface LocalClip {
  /** Project name, and what `--project=` selects on. */
  readonly name: string;
  readonly file: string;
  readonly frames: number;
  readonly width: number;
  readonly height: number;
  /**
   * Y4M header length in bytes, MEASURED from the file rather than computed.
   *
   * It varies with the header's own text: these read 77 bytes where the
   * standing six read 78, because `W1920 H1080` is two characters longer than
   * `W640 H480` while `XCOLORRANGE=FULL` is four shorter than `=LIMITED`.
   * Anything that assumes one constant across a set is wrong the moment the set
   * stops being uniform.
   */
  readonly headerBytes: number;
  readonly covers: string;
}

export const LOCAL_CLIPS: readonly LocalClip[] = [
  {
    name: 'static',
    file: 'local-webcam-static.y4m',
    frames: 180,
    width: 1920,
    height: 1080,
    headerBytes: 77,
    covers: 'boundary instability with subject motion removed',
  },
  {
    name: 'motion',
    file: 'local-webcam-motion.y4m',
    frames: 180,
    width: 1920,
    height: 1080,
    headerBytes: 77,
    covers: 'tracking, face detection under rotation, smoothing lag, recolour at angles',
  },
];

export function clipPath(clip: LocalClip): string {
  return resolve(CLIP_DIR, clip.file);
}

export function clipExists(clip: LocalClip): boolean {
  return existsSync(clipPath(clip));
}

export function clipNamed(name: string): LocalClip {
  const found = LOCAL_CLIPS.find((clip) => clip.name === name);
  if (found === undefined) throw new Error(`No local clip "${name}"`);
  return found;
}

/**
 * Expected byte count, from this clip's own dimensions.
 *
 * Computed per clip rather than from a module-level constant, which is what the
 * standing harness does and why it cannot currently hold a fixture that is not
 * 640x480. That generalisation is deliberately NOT being made over there yet.
 */
export function expectedBytes(clip: LocalClip): number {
  const bytesPerFrame = (clip.width * clip.height * 3) / 2 + 6;
  return clip.headerBytes + clip.frames * bytesPerFrame;
}

export function actualBytes(clip: LocalClip): number {
  return statSync(clipPath(clip)).size;
}
