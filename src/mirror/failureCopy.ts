import type { MirrorFailure } from './useMirror';

export interface FailureCopy {
  title: string;
  body: string;
  /** Whether retrying in place is plausible, or the user has to go change something first. */
  retryable: boolean;
}

/**
 * Plain words, not exception text. Each of these is a state a real person
 * lands in, and a raw DOMException message tells them nothing about what to do
 * next — see the privacy-boundary skill on permission copy.
 */
export function failureCopy(failure: MirrorFailure): FailureCopy {
  switch (failure) {
    case 'denied':
      return {
        title: 'Camera access was blocked',
        body: 'Your browser is holding the camera permission for this site. Open the padlock or camera icon in the address bar, set the camera to Allow, then try again.',
        retryable: true,
      };
    case 'in-use':
      return {
        title: 'Another app is using the camera',
        body: 'Something else has the camera open — often Zoom, Teams, or the Camera app. Close it and try again. On Windows only one app can hold a camera at a time.',
        retryable: true,
      };
    case 'not-found':
      return {
        title: 'No camera found',
        body: 'This device does not appear to have a camera attached. Plug one in and try again.',
        retryable: true,
      };
    case 'insecure-context':
      return {
        title: 'This page is not on a secure origin',
        body: 'Browsers only hand out the camera over HTTPS or on localhost. Run the dev server with npm run dev, or npm run dev:lan to reach it from another device.',
        retryable: false,
      };
    case 'unsupported':
      return {
        title: 'This browser cannot capture video',
        body: 'It does not support the camera APIs this needs. A current Chrome, Edge, Firefox or Safari will work.',
        retryable: false,
      };
    case 'unusable-constraints':
      return {
        title: 'The camera cannot produce a usable video size',
        body: 'The attached camera could not provide a stream at a size this can work with.',
        retryable: true,
      };
    case 'disconnected':
      return {
        title: 'The camera stopped',
        body: 'The stream ended — the camera was unplugged, or another app took it. Try again once it is free.',
        retryable: true,
      };
    case 'model':
      return {
        title: 'The segmentation model did not load',
        body: 'The model files are missing or unreadable. Run npm run vendor to restore them, then reload.',
        retryable: false,
      };
    case 'webgl':
      return {
        title: 'WebGL2 is not available',
        body: 'The mask is composited on the GPU, so this needs WebGL2. It may be disabled in your browser settings, or unavailable on this hardware.',
        retryable: false,
      };
    case 'context-lost':
      return {
        title: 'The graphics context was lost',
        body: 'This usually follows a driver reset or the machine waking from sleep. It should recover on its own; if it does not, reload the page.',
        retryable: true,
      };
    case 'unknown':
      return {
        title: 'The camera would not start',
        body: 'Something went wrong opening the camera, and the browser did not say what.',
        retryable: true,
      };
  }
}
