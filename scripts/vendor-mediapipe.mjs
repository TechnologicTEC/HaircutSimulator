// Vendors the MediaPipe runtime into public/ so the camera path makes no
// cross-origin requests at all.
//
// The privacy-boundary skill permits fetching model files from a CDN at load —
// it carries no user data — but also says to self-host before public launch so
// the request does not reveal usage to a third party. Doing it now is cheap and
// means the rule is never "yes, but". After this runs, the only origin the app
// talks to is its own.
//
// Runs on postinstall. Also available as `npm run vendor`.

import { cp, mkdir, stat, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const WASM_SRC = resolve(root, 'node_modules/@mediapipe/tasks-vision/wasm');
const WASM_DEST = resolve(root, 'public/mediapipe/wasm');

// Pinned to a version, not `latest`. A model that changes under you silently
// invalidates every measurement in docs/SPEC.md §4.
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/1/selfie_multiclass_256x256.tflite';
const MODEL_DEST = resolve(root, 'public/models/selfie_multiclass_256x256.tflite');

async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function vendorWasm() {
  if (!(await exists(WASM_SRC))) {
    throw new Error(
      `@mediapipe/tasks-vision wasm directory not found at ${WASM_SRC}.\n` +
        'Run `npm install` first.',
    );
  }
  await mkdir(dirname(WASM_DEST), { recursive: true });
  await cp(WASM_SRC, WASM_DEST, { recursive: true });
  console.log(`[vendor] wasm  -> public/mediapipe/wasm`);
}

async function vendorModel() {
  if (await exists(MODEL_DEST)) {
    console.log('[vendor] model -> already present, skipping download');
    return;
  }
  console.log('[vendor] model -> downloading selfie_multiclass_256x256.tflite');
  const res = await fetch(MODEL_URL);
  if (!res.ok) {
    throw new Error(`Model download failed: ${res.status} ${res.statusText}`);
  }
  await mkdir(dirname(MODEL_DEST), { recursive: true });
  await writeFile(MODEL_DEST, Buffer.from(await res.arrayBuffer()));
  console.log('[vendor] model -> public/models');
}

try {
  await vendorWasm();
  await vendorModel();
} catch (err) {
  console.error('\n[vendor] FAILED. The app cannot segment without these files.');
  console.error(`[vendor] ${err instanceof Error ? err.message : String(err)}`);
  console.error('[vendor] Fix the above and re-run `npm run vendor`.\n');
  process.exitCode = 1;
}
