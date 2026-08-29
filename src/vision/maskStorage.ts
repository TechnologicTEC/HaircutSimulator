/**
 * Which backing store MediaPipe is currently holding the mask in.
 *
 * This decides whether getAsUint8Array() is a cheap handoff or a GPU->CPU sync
 * plus a full-size allocation. With the GPU delegate the mask is produced as a
 * WebGL texture; asking for a Uint8Array forces a readback and allocates
 * width*height bytes, every frame. MPMask exposes no copy-into-my-buffer
 * variant, so there is no reusable-buffer fix on the CPU side — the zero-copy
 * path is getAsWebGLTexture(), which means never bringing the mask to the CPU
 * at all. That is the WebGL pipeline task, not a micro-optimisation.
 *
 * Probed structurally rather than against the declared type, so this compiles
 * regardless of which of these predicates the installed .d.ts exposes.
 */

function invokePredicate(host: object, method: string): boolean {
  if (!(method in host)) return false;
  const candidate = (host as Record<string, unknown>)[method];
  if (typeof candidate !== 'function') return false;
  return (candidate as () => unknown).call(host) === true;
}

/** e.g. "texture" or "uint8" or "texture+uint8". Empty string if nothing could be probed. */
export function describeMaskStorage(mask: object): string {
  const held: string[] = [];
  if (invokePredicate(mask, 'hasWebGLTexture')) held.push('texture');
  if (invokePredicate(mask, 'hasUint8Array')) held.push('uint8');
  if (invokePredicate(mask, 'hasFloat32Array')) held.push('float32');
  return held.join('+');
}
