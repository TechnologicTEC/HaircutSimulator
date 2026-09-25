import { useEffect, useState } from 'react';
import { HAIR_TARGETS, swatchHex } from '../colour/ramp';
import { readDevFlags } from './devFlags';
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
  gather: 'colour gather (amortised)',
  colour: 'colour fit (amortised)',
  sync: 'finish() [?sync=1]',
} as const;

const ms = (value: number): string => value.toFixed(2);

/** Three decimals: chroma differences that decide D7 live in the third place. */
const lab = (value: number): string => value.toFixed(3);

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

export function MirrorView({ autoStart = false }: { autoStart?: boolean }) {
  const { state, videoRef, canvasRef, start, stop, setTarget, setMirrored } = useMirror();

  // Coming back from the Studio tab restarts the camera without the button
  // (App). On mount only. Under StrictMode's mount-unmount-mount the first start
  // is superseded by the teardown between them and releases what it opened.
  const [startOnMount] = useState(autoStart);
  useEffect(() => {
    if (startOnMount) start();
  }, [startOnMount]);

  const failure = state.failure === null ? null : failureCopy(state.failure);
  const { camera, cameraCapabilities: caps, phases } = state;
  // Read once per render from the URL, which does not change without a reload.
  const { showDiagnostics } = readDevFlags(window.location.search);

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
          {/*
            D9 picker, and as of D7 the whole of how a colour gets chosen.

            Nothing is pre-selected and nothing is ordered by measured proximity.
            That is the decision, not a placeholder: a top-ranked swatch reads as
            a recommendation, and the error rate behind any recommendation we
            could make is unmeasured at n=1. See
            docs/decisions/0005-no-colour-verdict-is-claimed.md.

            Deliberately plain, because the point of this control is to let a
            recolour be judged by eye on a real head — which is both the only way
            this feature can be judged and, per D11, a better identification than
            the measurement can make.

            "Mask" is not "off" — it is the diagnostic tint every measurement so
            far was taken against, kept as the comparison point.
          */}
          <div className="targets" data-diag="targetId" data-value={state.targetId ?? ''}>
            <button
              type="button"
              className={state.targetId === null ? 'target target--on' : 'target'}
              onClick={() => setTarget(null)}
            >
              Mask
            </button>
            {HAIR_TARGETS.map((target) => (
              <button
                key={target.id}
                type="button"
                className={state.targetId === target.id ? 'target target--on' : 'target'}
                onClick={() => setTarget(target.id)}
                data-target={target.id}
              >
                <span className="target__swatch" style={{ background: swatchHex(target) }} />
                {target.name}
              </button>
            ))}
          </div>

          {/*
            D12. Display handedness, and nothing else: the mask, the landmarks and
            every colour measurement run in unmirrored frame space whichever is
            chosen. Mirrored is the default because that is what a self-view is
            expected to be; the other lets someone see the cut the way everyone
            else will. Not remembered between sessions.
          */}
          <div
            className="targets"
            role="group"
            aria-label="View"
            data-diag="mirrored"
            data-value={state.mirrored ? '1' : '0'}
          >
            <button
              type="button"
              className={state.mirrored ? 'target target--on' : 'target'}
              aria-pressed={state.mirrored}
              onClick={() => setMirrored(true)}
            >
              Mirrored
            </button>
            <button
              type="button"
              className={state.mirrored ? 'target' : 'target target--on'}
              aria-pressed={!state.mirrored}
              onClick={() => setMirrored(false)}
            >
              As others see you
            </button>
          </div>

          {/*
            The diagnostics panel. Dev server only, behind ?diag=1: every
            measurement in this project is read from it, and none of it is for
            the person in front of the camera.
          */}
          {showDiagnostics ? (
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
                {/*
                  Negotiated is what we asked for and got. This is what was on
                  offer. The two being equal is not evidence the camera is limited —
                  it is evidence the ask was honoured, which is a different claim.
                  ?res=max to see the ceiling.

                  This row is only trustworthy under ?res=max. Measured on real
                  hardware: ?res=max reports ceiling 1920x1080 and negotiates
                  1920x1080, but ?res=any reports a ceiling of 640x480 while
                  negotiating 1920x1080 — a ceiling below the negotiated size, which
                  cannot be true. Chrome appears to describe the device's default
                  format rather than its capabilities when no size is constrained.
                  Read the ceiling from a ?res=max run and nothing else.
                */}
                <Diag
                  label="Camera ceiling"
                  name="cameraCeiling"
                  value={
                    caps === null
                      ? 'unreported'
                      : `${caps.maxWidth ?? '?'}x${caps.maxHeight ?? '?'} @ ${
                          caps.maxFrameRate === null ? '?' : caps.maxFrameRate.toFixed(0)
                        }fps`
                  }
                  raw={caps === null ? '' : `${caps.maxWidth ?? 0}x${caps.maxHeight ?? 0}@${caps.maxFrameRate ?? 0}`}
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
                  label="Frame budget (5s)"
                  name="frameBudget"
                  value={
                    state.frameBudget === null || state.frameBudget.frames === 0
                      ? 'waiting'
                      : `${state.frameBudget.interval.mean.toFixed(1)} ms = body ` +
                        `${state.frameBudget.body.mean.toFixed(1)} + gap ${state.frameBudget.gap.mean.toFixed(1)}`
                  }
                  raw={state.frameBudget === null ? '' : JSON.stringify(state.frameBudget)}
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
                  label="Face detection rate"
                  name="faceHitRate"
                  value={
                    state.landmarkHz === 0 ? '—' : `${(state.faceHitRate * 100).toFixed(0)}% of calls`
                  }
                  raw={state.faceHitRate}
                  bad={state.landmarkHz > 0 && state.faceHitRate < 0.5}
                />
                <Diag
                  label="Face-skin px (class 3)"
                  name="faceSkinPx"
                  value={
                    state.faceSkinPx === null ? '—' : Math.round(state.faceSkinPx).toLocaleString()
                  }
                  raw={state.faceSkinPx ?? ''}
                />
                <Diag
                  label="Skin / polygon ratio"
                  name="skinRatio"
                  value={
                    state.skinRatio === null || state.skinRatio.count < 2
                      ? '—'
                      : `${state.skinRatio.mean.toFixed(3)} sd ${state.skinRatio.sd.toFixed(3)}`
                  }
                  raw={state.skinRatio?.mean ?? ''}
                />
                <Diag
                  label="Denominator CV (skin / polygon)"
                  name="denominatorCv"
                  value={
                    state.skinAreaDist === null ||
                    state.faceAreaDist === null ||
                    state.skinAreaDist.count < 2
                      ? '—'
                      : `${(state.skinAreaDist.sd / Math.max(1, state.skinAreaDist.mean)).toFixed(4)} / ${(state.faceAreaDist.sd / Math.max(1, state.faceAreaDist.mean)).toFixed(4)}`
                  }
                  raw={
                    state.skinAreaDist === null || state.skinAreaDist.count < 2
                      ? ''
                      : state.skinAreaDist.sd / Math.max(1, state.skinAreaDist.mean)
                  }
                />
                <Diag
                  label="Skin without polygon"
                  name="skinOnlyCount"
                  value={String(state.skinOnlyCount)}
                  raw={state.skinOnlyCount}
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
                  label="Colour rate"
                  name="colourHz"
                  value={state.colourHz === 0 ? 'off' : `${state.colourHz} Hz`}
                  raw={state.colourHz}
                />
                <Diag
                  label="Hair box (D8 denominator)"
                  name="hairBoxAreaPx"
                  value={
                    state.hairBoxAreaPx === null
                      ? '—'
                      : `${Math.round(state.hairBoxAreaPx).toLocaleString()} px²`
                  }
                  raw={state.hairBoxAreaPx ?? ''}
                />
                <Diag
                  label="Sample grid"
                  name="sampleGrid"
                  value={state.colour === null ? '—' : `${state.colour.grid}x${state.colour.grid}`}
                  raw={state.colour?.grid ?? ''}
                />
                <Diag
                  label="Valid hair samples"
                  name="hairSamples"
                  value={
                    state.colour === null
                      ? '—'
                      : `${state.colour.hairSamples}${state.colour.insufficient ? ' (insufficient)' : ''}`
                  }
                  raw={state.colour?.hairSamples ?? ''}
                  bad={state.colour?.insufficient === true}
                />
                <Diag
                  label="Skin samples (clean / feature)"
                  name="skinSamples"
                  value={
                    state.colour === null
                      ? '—'
                      : `${state.colour.skin.count} / ${state.colour.skin.featureCount}`
                  }
                  raw={state.colour?.skin.count ?? ''}
                />
                <Diag
                  label="Slots inside a feature"
                  name="slotsInFeature"
                  value={
                    state.colour === null
                      ? '—'
                      : `${state.colour.skin.slotsInFeature} (${state.colour.skin.featureCount} classed skin)`
                  }
                  raw={state.colour?.skin.slotsInFeature ?? ''}
                />
                <Diag
                  label="Feature exclusion shift"
                  name="exclusionShift"
                  value={state.colour === null ? '—' : lab(state.colour.skin.exclusionShift)}
                  raw={state.colour?.skin.exclusionShift ?? ''}
                />
                <Diag
                  label="Hair chroma (normalised)"
                  name="hairChroma"
                  value={state.colour?.hair == null ? '—' : lab(state.colour.hair.chroma)}
                  raw={state.colour?.hair?.chroma ?? ''}
                />
                <Diag
                  label="Hair lightness (median)"
                  name="hairL"
                  value={state.colour?.hair == null ? '—' : lab(state.colour.hair.representative.L)}
                  raw={state.colour?.hair?.representative.L ?? ''}
                />
                {/*
                  There is no D7 verdict here, and adding one back is a decision
                  rather than an oversight. See
                  docs/decisions/0005-no-colour-verdict-is-claimed.md — the chroma
                  and lightness above are the measurement, and turning them into a
                  statement about the person was wrong twice, aimed at a different
                  group each time.
                */}
                <Diag
                  label="Reading available"
                  name="colourReading"
                  value={
                    state.colour === null
                      ? '—'
                      : state.colour.insufficient
                        ? 'no reading — too few samples'
                        : 'measured'
                  }
                  raw={
                    state.colour === null ? '' : state.colour.insufficient ? 'insufficient' : 'measured'
                  }
                />
                <Diag
                  label="Clamped by window (lo/hi)"
                  name="clampedFraction"
                  value={
                    state.colour?.window == null
                      ? '—'
                      : `${(state.colour.window.belowFraction * 100).toFixed(1)}% / ${(state.colour.window.aboveFraction * 100).toFixed(1)}%`
                  }
                  raw={state.colour?.window?.belowFraction ?? ''}
                  bad={(state.colour?.window?.belowFraction ?? 0) > 0.2}
                />
                <Diag
                  label="Clamped left / right"
                  name="clampedSides"
                  value={
                    state.colour?.window == null
                      ? '—'
                      : `${(state.colour.window.leftClamped * 100).toFixed(1)}% / ${(state.colour.window.rightClamped * 100).toFixed(1)}%`
                  }
                  raw={state.colour?.window?.leftClamped ?? ''}
                />
                {/*
                  Latest reading, full precision, for the D12 test: it checks these
                  are unchanged by the display toggle on a frozen frame. The
                  distributions are the instrument for anything else -- these lag.
                */}
                <Diag
                  label="Clamped right (latest)"
                  name="clampedRight"
                  value={
                    state.colour?.window == null
                      ? '—'
                      : `${(state.colour.window.rightClamped * 100).toFixed(1)}%`
                  }
                  raw={state.colour?.window?.rightClamped ?? ''}
                />
                <Diag
                  label="Window offset lo / hi (latest)"
                  name="windowOffsetLow"
                  value={
                    state.colour?.hair == null
                      ? '—'
                      : `${(state.colour.hair.lightnessLow - state.colour.rawWindow.low).toFixed(4)} / ${(state.colour.hair.lightnessHigh - state.colour.rawWindow.high).toFixed(4)}`
                  }
                  raw={
                    state.colour?.hair == null
                      ? ''
                      : state.colour.hair.lightnessLow - state.colour.rawWindow.low
                  }
                />
                <Diag
                  label="Window offset hi (latest)"
                  name="windowOffsetHigh"
                  value={
                    state.colour?.hair == null
                      ? '—'
                      : (state.colour.hair.lightnessHigh - state.colour.rawWindow.high).toFixed(4)
                  }
                  raw={
                    state.colour?.hair == null
                      ? ''
                      : state.colour.hair.lightnessHigh - state.colour.rawWindow.high
                  }
                />
                <Diag
                  label="Lightness sd left / right"
                  name="sideSd"
                  value={
                    state.colour?.window == null
                      ? '—'
                      : `${state.colour.window.leftSd.toFixed(3)} / ${state.colour.window.rightSd.toFixed(3)}`
                  }
                  raw={state.colour?.window?.leftSd ?? ''}
                />
                <Diag
                  label="Drawn with"
                  name="drawnTargetId"
                  value={state.drawnTargetId === '' ? 'mask view' : state.drawnTargetId}
                  raw={state.drawnTargetId}
                />
                <Diag
                  label="Recolour range (smoothed)"
                  name="recolourRange"
                  value={
                    state.recolourRange === null
                      ? 'waiting for a reading'
                      : `${lab(state.recolourRange.low)} – ${lab(state.recolourRange.high)}`
                  }
                  raw={state.recolourRange?.low ?? ''}
                />
                {/*
                  Its own row rather than widening recolourRange's raw value, which
                  feedback.spec.ts parses as a single number. This is the denominator
                  every tail figure is read against: a tail spread of 0.02 means
                  something different across a 0.09 window than across a 0.25 one.
                */}
                <Diag
                  label="Recolour window width"
                  name="recolourWidth"
                  value={
                    state.recolourRange === null
                      ? '—'
                      : lab(state.recolourRange.high - state.recolourRange.low)
                  }
                  raw={
                    state.recolourRange === null
                      ? ''
                      : state.recolourRange.high - state.recolourRange.low
                  }
                />
                <Diag
                  label="Hair lightness (p5–p95)"
                  name="hairLightness"
                  value={
                    state.colour?.hair == null
                      ? '—'
                      : `${lab(state.colour.hair.lightnessLow)} – ${lab(state.colour.hair.lightnessHigh)}`
                  }
                  raw={state.colour?.hair?.lightnessLow ?? ''}
                />
                {/*
                  The same percentiles without the D6 division. Normalised lightness
                  is relative to the subject's own skin, so it cannot say how light
                  hair of a given shade actually is — the backlit black-haired
                  fixture normalises to a p5 of 0.386 against dark blonde's 0.213,
                  an impossible ordering. This row is what a preset's lightness
                  envelope is anchored against.
                */}
                <Diag
                  label="Hair lightness raw (p5–p95)"
                  name="hairLightnessRaw"
                  value={
                    state.colour == null
                      ? '—'
                      : `${lab(state.colour.rawWindow.low)} – ${lab(state.colour.rawWindow.high)}`
                  }
                  raw={state.colour == null ? '' : state.colour.rawWindow.low}
                />
                <Diag
                  label="Colour cost (per call)"
                  name="colourCost"
                  value={
                    state.colourHz === 0
                      ? '—'
                      : `gather ${state.gatherCostMs.mean.toFixed(2)} / fit ${state.colourCostMs.mean.toFixed(2)} ms`
                  }
                  raw={state.gatherCostMs.mean}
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

              {state.stability !== null && state.stability.chroma.count > 1 ? (
                <table className="phases">
                  <caption>
                    Distribution of every colour reading this session, not the latest one. Any
                    number derived from a reading has to be read against the spread here — the
                    point estimates in this table&apos;s place are what made ADR 0002 look
                    validated. &quot;within&quot; is the spread across samples inside one gather:
                    if the between-gather sd is much larger than within/sqrt(n), the reading is
                    moving because the scene is, not because different pixels were sampled. The
                    clamp rows are the D9 window, whose smoothing lags the hair. The tail rows
                    say what the clamp destroys rather than how much of it it does: depth is how
                    far past the window edge the clamped samples sit, spread is how much they
                    differ from each other. Read both against the window width. A knee can only
                    give back the variation in spread. The last three rows are the same p5–p95
                    window measured either side of the D6 division: the preset lightness
                    envelopes are anchored on window width, the width that anchors them was
                    measured normalised, and an envelope is absolute — so the ratio is how far
                    apart those two spaces are. p50 and p95 are session percentiles: min and max
                    are both one reading, which says a thing can happen and not how often, and
                    how often is what decides whether a symptom is a fault. The side rows give
                    each half&apos;s own p5 and median against the same reading&apos;s window, which
                    the clamped fractions cannot — a lagging window clamps both halves alike, so
                    only the medians separate a side that is genuinely dark from a window that is
                    chasing the hair.
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">Quantity</th>
                      <th scope="col">Mean</th>
                      <th scope="col">sd</th>
                      <th scope="col">p50</th>
                      <th scope="col">p95</th>
                      <th scope="col">Min</th>
                      <th scope="col">Max</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(
                      [
                        ['hair chroma', state.stability.chroma],
                        ['hair lightness', state.stability.lightness],
                        ['skin chroma', state.stability.skinChroma],
                        ['skin lightness', state.stability.skinLightness],
                        ['raw hair level', state.stability.rawHair],
                        ['raw skin level', state.stability.rawSkin],
                        ['clamped low', state.stability.clampedLow],
                        ['clamped high', state.stability.clampedHigh],
                        ['clamped left', state.stability.clampedLeft],
                        ['clamped right', state.stability.clampedRight],
                        ['window low', state.stability.windowLow],
                        ['window high', state.stability.windowHigh],
                        ['left p5', state.stability.leftP5],
                        ['left p50', state.stability.leftP50],
                        ['right p5', state.stability.rightP5],
                        ['right p50', state.stability.rightP50],
                        ['left sd', state.stability.leftSd],
                        ['right sd', state.stability.rightSd],
                        ['tail below depth', state.stability.tailBelowDepth],
                        ['tail below max depth', state.stability.tailBelowMaxDepth],
                        ['tail below p95', state.stability.tailBelowP95],
                        ['tail below p99', state.stability.tailBelowP99],
                        ['tail below count', state.stability.tailBelowCount],
                        ['tail below spread', state.stability.tailBelowSpread],
                        ['tail above depth', state.stability.tailAboveDepth],
                        ['tail above spread', state.stability.tailAboveSpread],
                        ['hue travel deg', state.stability.hueTravel],
                        ['chroma lowlight', state.stability.chromaLowlight],
                        ['chroma highlight', state.stability.chromaHighlight],
                        ['chroma ratio', state.stability.chromaRatio],
                        ['raw window width', state.stability.rawWindowWidth],
                        ['norm window width', state.stability.normWindowWidth],
                        ['window width ratio', state.stability.windowWidthRatio],
                        ['window offset low', state.stability.windowOffsetLow],
                        ['window offset high', state.stability.windowOffsetHigh],
                      ] as const
                    ).map(([label, dist]) => (
                      <tr key={label}>
                        <th scope="row">{label}</th>
                        <td data-diag={`dist-${label.replace(/ /g, '-')}-mean`} data-value={dist.mean}>
                          {lab(dist.mean)}
                        </td>
                        <td data-diag={`dist-${label.replace(/ /g, '-')}-sd`} data-value={dist.sd}>
                          {dist.sd.toFixed(4)}
                        </td>
                        <td data-diag={`dist-${label.replace(/ /g, '-')}-p50`} data-value={dist.p50}>
                          {lab(dist.p50)}
                        </td>
                        <td data-diag={`dist-${label.replace(/ /g, '-')}-p95`} data-value={dist.p95}>
                          {lab(dist.p95)}
                        </td>
                        <td>{lab(dist.min)}</td>
                        <td>{lab(dist.max)}</td>
                      </tr>
                    ))}
                    <tr className="phases__rest">
                      <th scope="row">within-gather sd</th>
                      <td
                        data-diag="withinChromaSd"
                        data-value={state.stability.withinChromaSd}
                        colSpan={3}
                      >
                        chroma {state.stability.withinChromaSd.toFixed(4)}
                      </td>
                      <td
                        data-diag="withinLightnessSd"
                        data-value={state.stability.withinLightnessSd}
                        colSpan={3}
                      >
                        L {state.stability.withinLightnessSd.toFixed(4)}
                      </td>
                    </tr>
                    <tr className="phases__rest">
                      <th scope="row">hair/skin correlation</th>
                      <td
                        data-diag="rawCorrelation"
                        data-value={state.stability.rawCorrelation}
                        colSpan={6}
                      >
                        r = {state.stability.rawCorrelation.toFixed(3)} over{' '}
                        {state.stability.rawCorrelationCount} readings — D6 only cancels variance
                        the two share
                      </td>
                    </tr>
                    <tr className="phases__rest">
                      <th scope="row">travel readings</th>
                      <td data-diag="travelCount" data-value={state.stability.travelCount} colSpan={6}>
                        {state.stability.travelCount} counted, {state.stability.travelSkipped} below
                        the 0.02 chroma floor — hue is atan2(b,a) and is noise on achromatic hair, so
                        read the travel rows against this
                      </td>
                    </tr>
                    <tr className="phases__rest">
                      <th scope="row">readings</th>
                      <td data-diag="readingCount" data-value={state.stability.chroma.count} colSpan={6}>
                        {state.stability.chroma.count}
                      </td>
                    </tr>
                  </tbody>
                </table>
              ) : null}

              {state.colour !== null ? (
                <table className="phases">
                  <caption>
                    What the face-skin class actually covers. A high count against a facial feature
                    means the segmenter classes that feature as skin, and leaving it in would bias
                    the D6 reference by the distance shown. Distance is OKLab, against the
                    feature-excluded median.
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">Region</th>
                      <th scope="col">Samples</th>
                      <th scope="col">Distance</th>
                    </tr>
                  </thead>
                  <tbody>
                    {state.colour.skin.audit.map((entry) => (
                      <tr key={entry.feature}>
                        <th scope="row">{entry.feature}</th>
                        <td data-diag={`skinFeature-${entry.feature}`} data-value={entry.count}>
                          {entry.count}
                        </td>
                        <td
                          data-diag={`skinFeatureDistance-${entry.feature}`}
                          data-value={entry.distance}
                        >
                          {entry.medianOkLab === null ? '—' : lab(entry.distance)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : null}
            </>
          ) : null}
        </>
      ) : null}
    </main>
  );
}
