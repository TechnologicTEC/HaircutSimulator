import { Profiler } from 'react';
import type { ProfilerOnRenderCallback } from 'react';
import { MirrorView } from './mirror/MirrorView';
import { recordCommit } from './mirror/frameBudget';

// React render cost of the Mirror view, for the frame budget: it runs between
// loop iterations, where the loop's own timers cannot see it. React calls this
// only in development and profiling builds.
const onRender: ProfilerOnRenderCallback = (_id, _phase, actualDuration) => {
  recordCommit(actualDuration);
};

export function App() {
  return (
    <Profiler id="mirror" onRender={onRender}>
      <MirrorView />
    </Profiler>
  );
}
