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
  texture: 'getAsWebGLTexture',
  feather: 'feather (2 passes)',
  composite: 'composite',
  sync: 'finish() [?sync=1]',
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
              <dd>
                {state.maskStorage === null || state.maskStorage === '' ? '—' : state.maskStorage}
              </dd>
            </div>
            <div>
              <dt>Feather radius</dt>
              <dd>
                {state.featherRadius.toFixed(1)} px{state.sync ? ' · sync' : ''}
              </dd>
            </div>
            <div>
              <dt>Mask flip</dt>
              <dd>
                {state.flipMaskY ? 'Y' : '—'} / {state.flipMaskX ? 'X' : '—'}
              </dd>
            </div>
            <div>
              <dt>Iterations vs frames</dt>
              <dd
                className={
                  state.distinctFramesPerSecond > 0 &&
                  state.iterationsPerSecond > state.distinctFramesPerSecond * 1.25
                    ? 'bad'
                    : undefined
                }
              >
                {state.iterationsPerSecond.toFixed(1)} / {state.distinctFramesPerSecond.toFixed(1)}
                {' per s'}
              </dd>
            </div>
            <div>
              <dt>Frames in flight</dt>
              <dd className={state.worstFramesInFlight > 2 ? 'bad' : undefined}>
                {state.framesInFlight} now, {state.worstFramesInFlight} worst
              </dd>
            </div>
            <div>
              <dt>GPU latency (fence)</dt>
              <dd>
                {state.gpuLatencyMs.mean.toFixed(2)} / {state.gpuLatencyMs.worst.toFixed(2)} ms
              </dd>
            </div>
            <div>
              <dt>GPU time: inference</dt>
              <dd>
                {state.gpuTimingAvailable
                  ? `${state.gpuInferenceMs.mean.toFixed(2)} / ${state.gpuInferenceMs.worst.toFixed(2)} ms`
                  : 'unavailable'}
              </dd>
            </div>
            <div>
              <dt>GPU time: render</dt>
              <dd>
                {state.gpuTimingAvailable
                  ? `${state.gpuRenderMs.mean.toFixed(2)} / ${state.gpuRenderMs.worst.toFixed(2)} ms`
                  : 'unavailable'}
              </dd>
            </div>
            <div>
              <dt>Live segmenters</dt>
              <dd className={state.segmenters > 1 ? 'bad' : undefined}>{state.segmenters}</dd>
            </div>
            <div>
              <dt>Live render graphs</dt>
              <dd className={state.renderGraphs > 1 ? 'bad' : undefined}>{state.renderGraphs}</dd>
            </div>
          </dl>

          {phases !== null ? (
            <table className="phases">
              <caption>
                Per-frame cost by phase. GL calls queue work rather than completing it, so
                feather and composite measure submission — the real GPU cost appears in
                finish() under ?sync=1, and is otherwise visible only in the frame interval.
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
