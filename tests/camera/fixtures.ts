import { existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

/**
 * The fixture manifest.
 *
 * Properties here are measured from the Y4M files, not asserted from the
 * conversion commands — see tests/fixtures/camera/fixtures.md, which is the
 * written record that makes this set reproducible without the footage being in
 * the repo. The footage is gitignored: video of real people never gets
 * committed.
 */

export const FIXTURE_DIR = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../fixtures/camera',
);

/** 640x480 4:2:0 frame plus the "FRAME\n" separator. */
export const BYTES_PER_FRAME = (640 * 480 * 3) / 2 + 6;
export const HEADER_BYTES = 78;

export interface Fixture {
  /** Project name, and the key tests select on. */
  readonly name: string;
  readonly file: string;
  readonly frames: number;
  readonly covers: string;
  /** The clip everything else is read against. Only it carries the frame-rate gate. */
  readonly baseline?: boolean;
}

export const FIXTURES: readonly Fixture[] = [
  {
    name: 'thick-straight-dark',
    file: 'thick-straight-dark.y4m',
    frames: 180,
    covers: 'baseline, black hair, backlit',
    baseline: true,
  },
  {
    name: 'thin-receding-grey',
    file: 'thin-receding-grey.y4m',
    frames: 180,
    covers: 'sparse mask, neutral colour',
  },
  {
    name: 'dark-blonde',
    file: 'dark-blonde.y4m',
    frames: 180,
    covers: 'mid-chroma control for the D9 failures',
  },
  { name: 'blonde', file: 'blonde.y4m', frames: 180, covers: 'high lightness, low chroma' },
  { name: 'curly-blonde', file: 'curly-blonde.y4m', frames: 150, covers: 'texture, light' },
  { name: 'long-brown', file: 'long-brown.y4m', frames: 180, covers: 'high coverage, large mask' },
];

export function fixturePath(fixture: Fixture): string {
  return resolve(FIXTURE_DIR, fixture.file);
}

export function fixtureExists(fixture: Fixture): boolean {
  return existsSync(fixturePath(fixture));
}

/**
 * Expected byte count for a fixture's declared frame count.
 *
 * A mismatch by a whole multiple of BYTES_PER_FRAME is a different trim; a
 * small mismatch is a different header, meaning different colour range or
 * aspect metadata, and the clip will not decode identically.
 */
export function expectedBytes(fixture: Fixture): number {
  return HEADER_BYTES + fixture.frames * BYTES_PER_FRAME;
}

export function actualBytes(fixture: Fixture): number {
  return statSync(fixturePath(fixture)).size;
}
