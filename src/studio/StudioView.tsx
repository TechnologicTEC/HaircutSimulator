import { useEffect, useState } from 'react';
import type { CameraFailure } from '../vision/camera';
import { angleById, onTarget, STUDIO_ANGLES, YAW_TOLERANCE_DEG } from './angles';
import { squareCrop } from './crop';
import type { GenerationStatus, QuotaState, Shot, StudioSession } from './session';
import { ADMISSION_S, SPACE_PAGE_URL, type Failure, type Stage } from './space';
import { STUDIO_STYLES, type StudioStyle } from './styles';
import { useStudioCamera } from './useStudioCamera';

const fmtYaw = (yaw: number): string => `${yaw > 0 ? '+' : yaw < 0 ? '−' : ''}${Math.abs(yaw).toFixed(1)}°`;

const fmtClock = (ms: number): string => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

const CAMERA_COPY: Record<CameraFailure, string> = {
  'insecure-context': 'The camera needs localhost or HTTPS.',
  unsupported: 'This browser cannot capture from a camera.',
  denied: 'Camera permission was refused. Allow it in the address bar, then switch tabs to retry.',
  'not-found': 'No camera was found.',
  'in-use': 'Another application is using the camera. Close it, then switch tabs to retry.',
  'unusable-constraints': 'The camera could not provide a usable picture size.',
  disconnected: 'The camera stopped.',
  unknown: 'The camera failed to start.',
};

const STAGE_LABEL: Record<Stage, string> = {
  checking: 'Checking the Space is billing your account',
  uploading: 'Uploading the photo',
  generating: 'Waiting for the Space to generate',
  downloading: 'Downloading the result',
};

/** A failure, in words, and whether a chosen retry makes sense. */
function failureCopy(failure: Failure): { title: string; body: string; retry: boolean; link: boolean } {
  switch (failure.kind) {
    case 'proxy-off':
      return {
        title: 'Studio cannot reach the Space',
        body: `The dev-server proxy is off: ${failure.reason}. Nothing was sent.`,
        retry: false,
        link: false,
      };
    case 'space-unavailable':
      return {
        title: `The Space answered HTTP ${failure.status}`,
        body:
          'It is probably asleep, starting or down. Open it on Hugging Face, wait until it says ' +
          'Running, then press Generate again.',
        retry: true,
        link: true,
      };
    case 'network':
      return {
        title: 'No response from the dev server',
        body: `Is npm run dev still running? (${failure.detail})`,
        retry: true,
        link: false,
      };
    case 'timeout':
      return {
        title: `No answer from the Space in ${fmtClock(failure.afterMs)}`,
        body:
          `Stopped while: ${STAGE_LABEL[failure.stage].toLowerCase()}. The Space is probably ` +
          'asleep. Open it on Hugging Face, wait until it says Running, then press Generate again.' +
          (failure.stage === 'generating' || failure.stage === 'downloading'
            ? ' The generation may have started, so it may still have been charged.'
            : ''),
        retry: true,
        link: true,
      };
    case 'not-account':
      return {
        title: 'The Space did not see your account',
        body:
          `It identified this call as "${failure.identity}", not your token, so no photo was ` +
          'sent. Check HF_TOKEN in .env.local and restart npm run dev.',
        retry: false,
        link: false,
      };
    case 'quota':
      return {
        title: 'Not enough GPU time left today',
        body:
          `A generation needs ${failure.requestedS} s left to start; the account has ` +
          `${failure.leftS} s.` +
          (failure.retryIn !== null ? ` The day resets in ${failure.retryIn}.` : '') +
          ' A refused call costs nothing.',
        retry: false,
        link: false,
      };
    case 'runs-limit':
      return {
        title: 'The account hit a ZeroGPU runs limit',
        body:
          'Hugging Face gives no reset time for this one, and it has not been seen on this ' +
          'account before. Mirror still works.',
        retry: false,
        link: false,
      };
    case 'gpu-aborted':
      return {
        title: 'The GPU task was aborted',
        body: 'Hugging Face stopped it on their side. A failed call may still have been charged.',
        retry: true,
        link: false,
      };
    case 'unsigned':
      return {
        title: 'The call reached the Space without your token',
        body: 'It would not be billed to your account, so nothing more is sent. Check the proxy.',
        retry: false,
        link: false,
      };
    case 'failed':
      return {
        title: 'The generation failed',
        body:
          `${failure.message ?? 'The Space gave no reason.'} A failed call may still have been ` +
          'charged.',
        retry: true,
        link: false,
      };
  }
}

function QuotaReadout({ quota }: { quota: QuotaState | null }) {
  if (quota === null) {
    return <span className="readout readout--dim">GPU today: not read yet</span>;
  }
  if (quota.leftS === null) {
    return (
      <span className="readout readout--dim" title={quota.note ?? undefined}>
        GPU today: not read
      </span>
    );
  }
  return (
    <span
      className={quota.leftS > ADMISSION_S ? 'readout readout--ok' : 'readout readout--warn'}
      data-quota-left={quota.leftS}
    >
      GPU today: {quota.leftS} s of 300 s left
      {quota.retryIn !== null ? ` · resets in ${quota.retryIn}` : ''}
    </span>
  );
}

function Elapsed({ status }: { status: Extract<GenerationStatus, { phase: 'working' }> }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, []);
  return (
    <span className="readout">
      {fmtClock(now - status.startedAt)} · gives up at {fmtClock(status.timeoutMs)}
    </span>
  );
}

const CONSISTENCY_NOTE =
  'Each angle is generated separately, so the same style can come out slightly different from ' +
  'one angle to the next.';

/** The three angles of the set: kept photo or empty, and which one is being captured. */
function SlotStrip({ session }: { session: StudioSession }) {
  const { slots, stage, active, status } = session;
  return (
    <div className="studio__slots" role="group" aria-label="Angles">
      {STUDIO_ANGLES.map((a, i) => {
        const shot = slots[a.id];
        const current = stage === 'capture' && active === a.id;
        return (
          <button
            key={a.id}
            type="button"
            className={current ? 'studio__slot studio__slot--on' : 'studio__slot'}
            data-slot={a.id}
            data-filled={shot !== null}
            aria-pressed={current}
            disabled={status.phase === 'working'}
            onClick={() => session.captureAngle(a.id)}
          >
            {shot !== null ? <img src={shot.url} alt={`${a.label} kept`} /> : <span>empty</span>}
            <span>
              {i + 1}. {a.label}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** Capturing one angle: live preview with yaw guidance, then review. Owns the camera. */
function CaptureStage({ session }: { session: StudioSession }) {
  const { slots, active, review } = session;
  const angle = angleById(active);
  const { videoRef, camera, guidance, guidanceError, capture } = useStudioCamera(review === null);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const kept = STUDIO_ANGLES.filter((a) => slots[a.id] !== null).length;

  const onCapture = async (): Promise<void> => {
    setCaptureError(null);
    let shot;
    try {
      shot = await capture();
    } catch (err) {
      setCaptureError(err instanceof Error ? err.message : String(err));
      return;
    }
    if (shot === null) {
      setCaptureError('The camera had no frame to capture yet.');
      return;
    }
    session.setReview({
      id: session.nextShotId(),
      angle: active,
      blob: shot.blob,
      url: URL.createObjectURL(shot.blob),
      yaw: shot.yaw,
      onTarget: onTarget(shot.yaw, angle),
    });
  };

  // The crop the shutter would take, drawn over the mirrored preview.
  const crop =
    camera.phase === 'running' ? squareCrop(camera.width, camera.height, guidance.centreX) : null;

  return (
    <>
      <div className="studio__stage" hidden={review !== null}>
        {/* Mirrored for the user; the capture reads the unmirrored frame. */}
        <video ref={videoRef} className="studio__video" playsInline muted />
        {crop !== null && camera.phase === 'running' ? (
          <div
            className="studio__crop"
            style={{
              left: `${(1 - (crop.sx + crop.side) / camera.width) * 100}%`,
              width: `${(crop.side / camera.width) * 100}%`,
            }}
          />
        ) : null}
        {camera.phase === 'starting' ? <div className="panel">Starting the camera…</div> : null}
        {camera.phase === 'error' ? (
          <div className="panel panel--error">
            <h2>Camera</h2>
            <p>{CAMERA_COPY[camera.kind]}</p>
            <p className="detail">{camera.detail}</p>
          </div>
        ) : null}
      </div>

      {review === null ? (
        <section className="studio__live">
          <p>
            <strong>{angle.label}</strong>: {angle.instruction} Target {fmtYaw(angle.targetYaw)} ±
            {YAW_TOLERANCE_DEG}°.
          </p>
          <p data-yaw={guidance.yaw ?? ''}>
            {guidanceError !== null ? (
              <span className="readout readout--warn">No yaw guidance: {guidanceError}</span>
            ) : guidance.yaw === null ? (
              <span className="readout readout--dim">No face found</span>
            ) : (
              <span
                className={
                  onTarget(guidance.yaw, angle) ? 'readout readout--ok' : 'readout readout--warn'
                }
              >
                Yaw now {fmtYaw(guidance.yaw)} ·{' '}
                {onTarget(guidance.yaw, angle) ? 'on target' : 'off target'}
              </span>
            )}
          </p>
          <div className="studio__actions">
            <button
              type="button"
              className="primary"
              disabled={camera.phase !== 'running'}
              onClick={() => void onCapture()}
            >
              Capture
            </button>
            <button type="button" disabled={kept === 0} onClick={session.finishCapture}>
              Done capturing ({kept} of 3)
            </button>
          </div>
          {captureError !== null ? (
            <p className="readout readout--warn" data-capture-error>
              Capture failed: {captureError}
            </p>
          ) : null}
          <p className="studio__hint">
            Capturing sends nothing. You review each photo, then generate once the set is done. A
            set can be generated with front only.
          </p>
        </section>
      ) : (
        <section className="studio__review">
          <figure className="studio__single">
            <img src={review.url} alt="Captured photo, unmirrored" />
            <figcaption>
              {angle.label}, as it would be sent (unmirrored) ·{' '}
              {review.yaw === null ? 'no face found' : `yaw ${fmtYaw(review.yaw)}`} ·{' '}
              {review.onTarget ? 'on target' : 'off target'}
            </figcaption>
          </figure>
          <div className="studio__actions">
            <button type="button" onClick={session.discardReview}>
              Retake
            </button>
            <button type="button" className="primary" onClick={session.keep}>
              Keep
            </button>
          </div>
        </section>
      )}
    </>
  );
}

/** The set, one style, one Generate press per angle. No camera here. */
function SetStage({ session }: { session: StudioSession }) {
  const { slots, status } = session;
  const [style, setStyle] = useState<StudioStyle | null>(null);
  const working = status.phase === 'working';
  const kept = STUDIO_ANGLES.map((a) => slots[a.id]).filter((s): s is Shot => s !== null);
  const toGenerate =
    style === null ? kept.length : kept.filter((s) => session.resultFor(s, style) === null).length;

  return (
    <section className="studio__setstage">
      <div className="studio__styles" role="radiogroup" aria-label="Style">
        {STUDIO_STYLES.map((s) => (
          <button
            key={s.id}
            type="button"
            role="radio"
            aria-checked={style?.id === s.id}
            className={style?.id === s.id ? 'target target--on' : 'target'}
            disabled={working}
            onClick={() => setStyle(s)}
          >
            {s.label}
          </button>
        ))}
      </div>
      <p className="studio__hint">
        {style === null
          ? 'Pick a style for the set. Picking costs nothing.'
          : toGenerate === 0
            ? 'Every photo in the set has this style already: shown from memory, nothing is sent.'
            : `Each Generate press sends one photo and spends about 3–10 s of your account's 300 s ` +
              `a day (it needs ${ADMISSION_S} s left to start). ${toGenerate} to go: about ` +
              `${toGenerate * 3}–${toGenerate * 10} s. Seed ${style.seed}, the one this style was judged on.`}
      </p>
      <p className="studio__note">{CONSISTENCY_NOTE}</p>

      <div className="studio__set">
        {STUDIO_ANGLES.map((a) => {
          const shot = slots[a.id];
          const result = shot !== null && style !== null ? session.resultFor(shot, style) : null;
          const key = shot !== null && style !== null ? `${shot.id}|${style.id}|` : null;
          const mine = key !== null && status.phase !== 'idle' && status.key.startsWith(key);
          const failure = mine && status.phase === 'failed' ? failureCopy(status.failure) : null;
          return (
            <div key={a.id} className="studio__column" data-column={a.id}>
              <h3>{a.label}</h3>
              {shot === null ? (
                <div className="studio__empty">
                  <p>Not captured.</p>
                  <button
                    type="button"
                    disabled={working}
                    onClick={() => session.captureAngle(a.id)}
                  >
                    Capture {a.label}
                  </button>
                </div>
              ) : (
                <>
                  <figure>
                    <img src={shot.url} alt={`${a.label} input`} />
                    <figcaption>
                      Input, unmirrored ·{' '}
                      {shot.yaw === null ? 'no face' : `yaw ${fmtYaw(shot.yaw)}`} ·{' '}
                      <button
                        type="button"
                        className="studio__link"
                        disabled={working}
                        onClick={() => session.captureAngle(a.id)}
                      >
                        Retake {a.label}
                      </button>
                    </figcaption>
                  </figure>
                  {result !== null ? (
                    <figure>
                      <img src={result.url} alt={`${result.style.label} result, ${a.label}`} />
                      <figcaption>
                        {result.style.label} · seed {result.seed} ·{' '}
                        <a
                          href={result.url}
                          download={`studio-${a.id}-${result.style.id}-seed${result.seed}.png`}
                        >
                          Download
                        </a>
                      </figcaption>
                    </figure>
                  ) : (
                    <div className="studio__generate">
                      <button
                        type="button"
                        className="primary"
                        aria-label={`Generate ${a.label}`}
                        disabled={style === null || working}
                        onClick={() => style !== null && session.generate(shot, style)}
                      >
                        Generate
                      </button>
                      {mine && status.phase === 'working' ? (
                        <p className="studio__status" data-stage={status.stage}>
                          {STAGE_LABEL[status.stage]} · <Elapsed status={status} />
                        </p>
                      ) : null}
                    </div>
                  )}
                  {failure !== null && status.phase === 'failed' ? (
                    <div
                      className="panel panel--error studio__failure"
                      data-failure={status.failure.kind}
                    >
                      <h2>{failure.title}</h2>
                      <p>{failure.body}</p>
                      {failure.link ? (
                        <p>
                          <a href={SPACE_PAGE_URL} target="_blank" rel="noreferrer">
                            Open the Space on Hugging Face
                          </a>
                        </p>
                      ) : null}
                      {failure.retry && style !== null ? (
                        <button type="button" onClick={() => session.generate(shot, style)}>
                          Try again
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

/**
 * Studio: capture a set of up to three angles, then generate each with one
 * style (reporter, 2026-09-26). Capture, review and Generate are separate
 * steps: the shutter, Keep and Retake cost nothing, and only a Generate press
 * reaches the Space, one angle per press. All capturing comes before any
 * generating, but a set can be generated incomplete (front only is the normal
 * case for trying a new style). The preview is mirrored; the captured frames
 * and their results are shown unmirrored, as they are sent. The camera is open
 * only while capturing.
 */
export function StudioView({ session }: { session: StudioSession }) {
  const { stage, review, results, quota } = session;
  const phase = stage === 'generate' ? 'generate' : review === null ? 'live' : 'review';

  return (
    <main className="studio" data-studio-phase={phase}>
      <header className="mirror__bar">
        <h1>Studio</h1>
        <QuotaReadout quota={quota} />
      </header>

      <SlotStrip session={session} />

      {stage === 'capture' ? <CaptureStage session={session} /> : <SetStage session={session} />}

      {results.length > 0 ? (
        <section className="studio__results">
          <h2>Everything generated this session</h2>
          {results.map((r) => (
            <div key={r.key} className="studio__pair" data-result={r.key}>
              <figure>
                <img src={r.shot.url} alt={`${angleById(r.shot.angle).label} input`} />
                <figcaption>{angleById(r.shot.angle).label} input</figcaption>
              </figure>
              <figure>
                <img src={r.url} alt={`${r.style.label} result`} />
                <figcaption>
                  {r.style.label} · seed {r.seed} ·{' '}
                  <a
                    href={r.url}
                    download={`studio-${r.shot.angle}-${r.style.id}-seed${r.seed}.png`}
                  >
                    Download
                  </a>
                </figcaption>
              </figure>
            </div>
          ))}
        </section>
      ) : null}
    </main>
  );
}
