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
const MODELS = [
  {
    url: 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/1/selfie_multiclass_256x256.tflite',
    dest: resolve(root, 'public/models/selfie_multiclass_256x256.tflite'),
    label: 'selfie_multiclass_256x256.tflite',
  },
  {
    // Face landmarks supply the face-area denominator for D2 coverage.
    url: 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
    dest: resolve(root, 'public/models/face_landmarker.task'),
    label: 'face_landmarker.task',
  },
];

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

async function vendorModels() {
  for (const model of MODELS) {
    if (await exists(model.dest)) {
      console.log(`[vendor] model -> ${model.label} already present`);
      continue;
    }
    console.log(`[vendor] model -> downloading ${model.label}`);
    const res = await fetch(model.url);
    if (!res.ok) {
      throw new Error(`${model.label} download failed: ${res.status} ${res.statusText}`);
    }
    await mkdir(dirname(model.dest), { recursive: true });
    await writeFile(model.dest, Buffer.from(await res.arrayBuffer()));
    console.log(`[vendor] model -> public/models/${model.label}`);
  }
}

try {
  await vendorWasm();
  await vendorModels();
} catch (err) {
  console.error('\n[vendor] FAILED. The app cannot segment without these files.');
  console.error(`[vendor] ${err instanceof Error ? err.message : String(err)}`);
  console.error('[vendor] Fix the above and re-run `npm run vendor`.\n');
  process.exitCode = 1;
}
