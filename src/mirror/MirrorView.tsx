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
  landmarks: 'face landmarks',
  texture: 'getAsWebGLTexture',
  feather: 'feather (2 passes)',
  reduce: 'mask sum (GPU reduce)',
  composite: 'composite',
  sync: 'finish() [?sync=1]',
} as const;

const ms = (value: number): string => value.toFixed(2);

/**
 * One diagnostics cell.
 *
 * `data-diag` and `data-value` are read by the camera fixture tests. They carry
 * the raw value rather than the formatted one, so the tests parse numbers and a
 * reworded label cannot silently break an assertion.
 */
function Diag({
  label,
  name,
  value,
  raw,
  bad = false,
}: {
  label: string;
  name: string;
  value: string;
  raw?: string | number;
  bad?: boolean;
}) {
  return (
    <div>
      <dt>{label}</dt>
      <dd data-diag={name} data-value={String(raw ?? value)} className={bad ? 'bad' : undefined}>
        {value}
      </dd>
    </div>
  );
}

export function MirrorView() {
  const { state, videoRef, canvasRef, start, stop } = useMirror();

  const failure = state.failure === null ? null : failureCopy(state.failure);
  const { camera, phases } = state;

  return (
    // data-mirror-phase is what the camera fixture tests wait on, rather than
    // racing a fixed timeout against model load plus camera acquisition.
    <main className="mirror" data-mirror-phase={state.phase}>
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
            <Diag
              label="Camera negotiated"
              name="cameraNegotiated"
              value={
                camera === null
                  ? 'unavailable'
                  : `${camera.width ?? '?'}x${camera.height ?? '?'} @ ${
                      camera.frameRate === null ? '?' : camera.frameRate.toFixed(0)
                    }fps`
              }
              raw={
                camera === null
                  ? ''
                  : `${camera.width ?? 0}x${camera.height ?? 0}@${camera.frameRate ?? 0}`
              }
            />
            <Diag label="Mask returned" name="maskSize" value={state.maskSize ?? '—'} />
            <Diag
              label="Frame interval"
              name="frameInterval"
              value={`${state.meanIntervalMs.toFixed(1)} / ${state.worstIntervalMs.toFixed(1)} ms`}
              raw={state.meanIntervalMs}
            />
            <Diag label="Frame rate" name="fps" value={`${state.fps.toFixed(1)} fps`} raw={state.fps} />
            <Diag
              label="Clock"
              name="clock"
              value={state.timing === null ? '—' : TIMING_LABEL[state.timing]}
              raw={state.timing ?? ''}
            />
            <Diag
              label="Overlay"
              name="overlay"
              value={state.overlay ? 'on' : 'off (control)'}
              raw={state.overlay ? 'on' : 'off'}
            />
            <Diag label="Delegate" name="delegate" value={state.delegate ?? '—'} />
            <Diag
              label="Mask arrived as"
              name="maskStorage"
              value={
                state.maskStorage === null || state.maskStorage === '' ? '—' : state.maskStorage
              }
              raw={state.maskStorage ?? ''}
            />
            <Diag
              label="Feather radius"
              name="featherRadius"
              value={`${state.featherRadius.toFixed(1)} px${state.sync ? ' · sync' : ''}`}
              raw={state.featherRadius}
            />
            <Diag
              label="Mask flip"
              name="maskFlip"
              value={`${state.flipMaskY ? 'Y' : '—'} / ${state.flipMaskX ? 'X' : '—'}`}
              raw={`${state.flipMaskY ? 'Y' : ''}${state.flipMaskX ? 'X' : ''}`}
            />
            <Diag
              label="Iterations vs frames"
              name="iterationsPerFrame"
              value={`${state.iterationsPerSecond.toFixed(1)} / ${state.distinctFramesPerSecond.toFixed(1)} per s`}
              raw={
                state.distinctFramesPerSecond > 0
                  ? state.iterationsPerSecond / state.distinctFramesPerSecond
                  : 0
              }
              bad={
                state.distinctFramesPerSecond > 0 &&
                state.iterationsPerSecond > state.distinctFramesPerSecond * 1.25
              }
            />
            <Diag
              label="Frames in flight"
              name="framesInFlight"
              value={`${state.framesInFlight} now, ${state.worstFramesInFlight} worst`}
              raw={state.worstFramesInFlight}
              bad={state.worstFramesInFlight > 2}
            />
            <Diag
              label="GPU latency (fence)"
              name="gpuLatency"
              value={`${state.gpuLatencyMs.mean.toFixed(2)} / ${state.gpuLatencyMs.worst.toFixed(2)} ms`}
              raw={state.gpuLatencyMs.mean}
            />
            <Diag
              label="GPU time: inference"
              name="gpuInference"
              value={
                state.gpuTimingAvailable
                  ? `${state.gpuInferenceMs.mean.toFixed(2)} / ${state.gpuInferenceMs.worst.toFixed(2)} ms`
                  : 'unavailable'
              }
              raw={state.gpuTimingAvailable ? state.gpuInferenceMs.mean : ''}
            />
            <Diag
              label="GPU time: render"
              name="gpuRender"
              value={
                state.gpuTimingAvailable
                  ? `${state.gpuRenderMs.mean.toFixed(2)} / ${state.gpuRenderMs.worst.toFixed(2)} ms`
                  : 'unavailable'
              }
              raw={state.gpuTimingAvailable ? state.gpuRenderMs.mean : ''}
            />
            <Diag
              label="Face area (landmarks)"
              name="faceAreaPx"
              value={
                state.landmarkHz === 0
                  ? 'landmarks off'
                  : state.faceAreaPx === null
                    ? 'no face'
                    : `${Math.round(state.faceAreaPx).toLocaleString()} px²`
              }
              raw={state.faceAreaPx ?? ''}
            />
            <Diag
              label="Hair pixels (GPU sum)"
              name="hairPixels"
              value={
                !state.maskStatsAvailable
                  ? `unavailable — ${state.maskStatsReason}`
                  : state.hairPixels === null
                    ? 'pending'
                    : Math.round(state.hairPixels).toLocaleString()
              }
              raw={state.hairPixels ?? ''}
            />
            <Diag
              label="Coverage (face-normalised)"
              name="coverage"
              value={
                state.faceNormalisedCoverage === null
                  ? '—'
                  : `${state.faceNormalisedCoverage.toFixed(3)}x face`
              }
              raw={state.faceNormalisedCoverage ?? ''}
            />
            <Diag
              label="Wobble (absolute)"
              name="wobblePx"
              value={`${state.wobblePx.toFixed(0)} px sd`}
              raw={state.wobblePx}
            />
            <Diag
              label="Landmark rate"
              name="landmarkHz"
              value={state.landmarkHz === 0 ? 'off' : `${state.landmarkHz} Hz`}
              raw={state.landmarkHz}
            />
            <Diag
              label="Landmark cost (per call)"
              name="landmarkCost"
              value={
                state.landmarkHz === 0
                  ? '—'
                  : `${state.landmarkCostMs.mean.toFixed(2)} / ${state.landmarkCostMs.worst.toFixed(2)} ms`
              }
              raw={state.landmarkCostMs.mean}
            />
            <Diag
              label="Live landmarkers"
              name="liveLandmarkers"
              value={String(state.landmarkers)}
              bad={state.landmarkers > 1}
            />
            <Diag
              label="Live segmenters"
              name="liveSegmenters"
              value={String(state.segmenters)}
              bad={state.segmenters > 1}
            />
            <Diag
              label="Live render graphs"
              name="liveRenderGraphs"
              value={String(state.renderGraphs)}
              bad={state.renderGraphs > 1}
            />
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
