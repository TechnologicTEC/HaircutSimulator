import { failureCopy } from './failureCopy';
import { PHASE_NAMES, unaccountedMs } from './phases';
import { useMirror } from './useMirror';

const FPS_GATE = 24;

const TIMING_LABEL = {
  'video-frame': 'rVFC',
  'animation-frame': 'rAF guarded',
  'animation-frame-unguarded': 'rAF unguarded',
} as const;

const PHASE_LABEL = {
  iteration: 'iteration (total)',
  inference: 'inference',
  readback: 'getAsUint8Array',
  extract: 'extract to Float32',
  alpha: 'overlay: alpha loop',
  blit: 'overlay: canvas blit',
} as const;

const ms = (value: number): string => value.toFixed(2);

export function MirrorView() {
  const { state, videoRef, canvasRef, start, stop } = useMirror();

  const failure = state.failure === null ? null : failureCopy(state.failure);
  const { camera, phases } = state;

  return (
    <main className="mirror">
      <header className="mirror__bar">
        <h1>Mirror</h1>

        {state.phase === 'running' ? (
          <>
            <span
              className={state.fps >= FPS_GATE ? 'readout readout--ok' : 'readout readout--warn'}
            >
              {state.fps.toFixed(1)} fps
            </span>
            <button type="button" onClick={stop}>
              Stop
            </button>
          </>
        ) : null}
      </header>

      <div className="stage">
        {/* Segmenter input, never shown. What the user sees is the canvas. */}
        <video ref={videoRef} className="stage__source" playsInline muted />
        <canvas ref={canvasRef} className="stage__canvas" />

        {state.phase === 'idle' ? (
          <div className="panel">
            <h2>See your hair mask</h2>
            <p>
              This turns on your camera and outlines your hair in real time. Your camera video
              stays on your device — it is processed here in the browser and never uploaded.
            </p>
            <button type="button" className="primary" onClick={start}>
              Turn on camera
            </button>
          </div>
        ) : null}

        {state.phase === 'starting' ? (
          <div className="panel">
            <h2>{state.step === 'model' ? 'Loading the model' : 'Waiting for the camera'}</h2>
            <p>
              {state.step === 'model'
                ? 'Reading the segmentation model. This happens once per page load.'
                : 'Your browser is asking whether to allow the camera. Choose Allow to continue.'}
            </p>
          </div>
        ) : null}

        {failure !== null ? (
          <div className="panel panel--error">
            <h2>{failure.title}</h2>
            <p>{failure.body}</p>
            {state.detail !== null ? <p className="detail">{state.detail}</p> : null}
            {failure.retryable ? (
              <button type="button" className="primary" onClick={start}>
                Try again
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      {state.phase === 'running' ? (
        <>
          <dl className="diag">
            <div>
              <dt>Camera negotiated</dt>
              <dd>
                {camera === null
                  ? 'unavailable'
                  : `${camera.width ?? '?'}x${camera.height ?? '?'} @ ${
                      camera.frameRate === null ? '?' : camera.frameRate.toFixed(0)
                    }fps`}
              </dd>
            </div>
            <div>
              <dt>Mask returned</dt>
              <dd>{state.maskSize ?? '—'}</dd>
            </div>
            <div>
              <dt>Frame interval</dt>
              <dd>
                {state.meanIntervalMs.toFixed(1)} / {state.worstIntervalMs.toFixed(1)} ms
              </dd>
            </div>
            <div>
              <dt>Clock</dt>
              <dd>{state.timing === null ? '—' : TIMING_LABEL[state.timing]}</dd>
            </div>
            <div>
              <dt>Overlay</dt>
              <dd>{state.overlay ? 'on' : 'off (control)'}</dd>
            </div>
            <div>
              <dt>Delegate</dt>
              <dd>{state.delegate ?? '—'}</dd>
            </div>
            <div>
              <dt>Mask arrived as</dt>
              <dd>{state.maskStorage === null || state.maskStorage === '' ? '—' : state.maskStorage}</dd>
            </div>
            <div>
              <dt>Readback allocates</dt>
              <dd className={state.readbackAllocShare > 0.5 ? 'bad' : undefined}>
                {(state.readbackAllocShare * 100).toFixed(0)}% of frames
              </dd>
            </div>
            <div>
              <dt>Float32 buffer allocs</dt>
              <dd className={state.maskAllocations > 1 ? 'bad' : undefined}>
                {state.maskAllocations}
              </dd>
            </div>
            <div>
              <dt>Live segmenters</dt>
              <dd className={state.segmenters > 1 ? 'bad' : undefined}>{state.segmenters}</dd>
            </div>
          </dl>

          {phases !== null ? (
            <table className="phases">
              <caption>
                Per-frame cost by phase. Canvas commands are queued, not completed, when
                drawImage returns — the blit&apos;s real cost can surface inside a later phase
                that forces a GPU sync. Compare against ?overlay=off before attributing.
              </caption>
              <thead>
                <tr>
                  <th scope="col">Phase</th>
                  <th scope="col">Mean ms</th>
                  <th scope="col">Worst ms</th>
                </tr>
              </thead>
              <tbody>
                {PHASE_NAMES.map((name) => (
                  <tr key={name} className={name === 'iteration' ? 'phases__total' : undefined}>
                    <th scope="row">{PHASE_LABEL[name]}</th>
                    <td>{ms(phases[name].mean)}</td>
                    <td>{ms(phases[name].worst)}</td>
                  </tr>
                ))}
                <tr className="phases__rest">
                  <th scope="row">unaccounted</th>
                  <td>{ms(unaccountedMs(phases))}</td>
                  <td>—</td>
                </tr>
              </tbody>
            </table>
          ) : null}
        </>
      ) : null}
    </main>
  );
}
