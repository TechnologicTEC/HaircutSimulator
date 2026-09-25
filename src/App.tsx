import { Profiler, useState } from 'react';
import type { ProfilerOnRenderCallback } from 'react';
import { MirrorView } from './mirror/MirrorView';
import { recordCommit } from './mirror/frameBudget';
import { useStudioSession } from './studio/session';
import { StudioView } from './studio/StudioView';

// React render cost of the Mirror view, for the frame budget: it runs between
// loop iterations, where the loop's own timers cannot see it. React calls this
// only in development and profiling builds.
const onRender: ProfilerOnRenderCallback = (_id, _phase, actualDuration) => {
  recordCommit(actualDuration);
};

type Tab = 'mirror' | 'studio';

/**
 * Two tabs, and only one of them is mounted. Leaving a tab unmounts it, and an
 * unmounted view has released its camera (Mirror's teardown, Studio's effect
 * cleanup), so the two never hold the camera at once and Studio's capture path
 * never touches a frame Mirror had (privacy note, decision 1). Returning to
 * Mirror starts its camera again without the button (reporter, 2026-09-26);
 * the first visit still waits for "Turn on camera", as before.
 *
 * Studio's session (captures, results, quota) lives here, so it survives a trip
 * to Mirror and back.
 */
export function App() {
  const [tab, setTab] = useState<Tab>('mirror');
  const [returnedToMirror, setReturnedToMirror] = useState(false);
  const studio = useStudioSession();

  const choose = (next: Tab): void => {
    if (next === tab) return;
    if (next === 'mirror') setReturnedToMirror(true);
    setTab(next);
  };

  return (
    <>
      <nav className="tabs" role="tablist" aria-label="Mode">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'mirror'}
          className={tab === 'mirror' ? 'tab tab--on' : 'tab'}
          onClick={() => choose('mirror')}
        >
          Mirror
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'studio'}
          className={tab === 'studio' ? 'tab tab--on' : 'tab'}
          onClick={() => choose('studio')}
        >
          Studio
        </button>
      </nav>
      {tab === 'mirror' ? (
        <Profiler id="mirror" onRender={onRender}>
          <MirrorView autoStart={returnedToMirror} />
        </Profiler>
      ) : (
        <StudioView session={studio} />
      )}
    </>
  );
}
