/**
 * What drives the segmentation loop.
 *
 * Three clocks, selectable at runtime with `?clock=` so the comparison is a
 * page reload rather than an edit-and-revert. The default is deliberately the
 * existing behaviour: changing the baseline during an investigation into that
 * baseline destroys the thing being measured.
 *
 *   ?clock=guarded    rAF, skip ticks where video.currentTime has not moved.
 *                     Current behaviour. One inference per distinct frame.
 *
 *   ?clock=unguarded  rAF, segment on every tick regardless. This is exactly
 *                     what tools/hair-mask-spike.html does, so its number and
 *                     this one are finally comparable. Counts inference passes,
 *                     including repeat passes on a frame already segmented.
 *
 *   ?clock=video      requestVideoFrameCallback: one callback per frame the
 *                     video element actually presents. No vsync quantisation,
 *                     no timestamp comparison needed. Candidate fix, not yet
 *                     the default — it has not earned that until the A/B says
 *                     what the problem actually is.
 */

/** Minimal shape of the rVFC API, so this compiles whether or not lib.dom declares it. */
interface VideoFrameScheduler {
  requestVideoFrameCallback(callback: (now: number) => void): number;
  cancelVideoFrameCallback(handle: number): void;
}

function hasVideoFrameCallback(
  video: HTMLVideoElement,
): video is HTMLVideoElement & VideoFrameScheduler {
  return 'requestVideoFrameCallback' in video;
}

export type FrameClock = 'guarded' | 'unguarded' | 'video';

export const DEFAULT_CLOCK: FrameClock = 'guarded';

/** What a source ended up on. Not always what was asked for — rVFC can be absent. */
export type FrameTiming = 'video-frame' | 'animation-frame' | 'animation-frame-unguarded';

export interface FrameSource {
  readonly timing: FrameTiming;
  /**
   * Clock callbacks so far, including the ones a guarded clock skipped because
   * the video had not moved. Against the loop's own count this separates "the
   * page is waiting for camera frames" from "the page is not getting ticks".
   */
  readonly ticks: number;
  stop(): void;
}

export function onEachVideoFrame(
  video: HTMLVideoElement,
  onFrame: () => void,
  clock: FrameClock = DEFAULT_CLOCK,
): FrameSource {
  let stopped = false;
  let ticks = 0;

  if (clock === 'video' && hasVideoFrameCallback(video)) {
    let handle = video.requestVideoFrameCallback(function tick(): void {
      if (stopped) return;
      ticks += 1;
      handle = video.requestVideoFrameCallback(tick);
      onFrame();
    });

    return {
      timing: 'video-frame',
      get ticks() {
        return ticks;
      },
      stop: () => {
        stopped = true;
        video.cancelVideoFrameCallback(handle);
      },
    };
  }

  const guarded = clock !== 'unguarded';
  let handle = 0;
  let lastVideoTime = -1;

  const tick = (): void => {
    if (stopped) return;
    ticks += 1;
    handle = requestAnimationFrame(tick);
    if (guarded) {
      if (video.currentTime === lastVideoTime) return;
      lastVideoTime = video.currentTime;
    }
    onFrame();
  };

  handle = requestAnimationFrame(tick);

  return {
    timing: guarded ? 'animation-frame' : 'animation-frame-unguarded',
    get ticks() {
      return ticks;
    },
    stop: () => {
      stopped = true;
      cancelAnimationFrame(handle);
    },
  };
}
