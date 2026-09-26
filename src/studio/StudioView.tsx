import { useEffect, useState } from 'react';
import type { CameraFailure } from '../vision/camera';
import { angleById, onTarget, STUDIO_ANGLES, YAW_TOLERANCE_DEG, type AngleId } from './angles';
import { squareCrop } from './crop';
import type { GenerationStatus, QuotaState, StudioSession } from './session';
import { ADMISSION_S, SPACE_PAGE_URL, type Failure, type Stage } from './space';
import { STUDIO_SEED, STUDIO_STYLES, type StudioStyle } from './styles';
import { useStudioCamera } from './useStudioCamera';

/**
 * Studio: capture one angle, review it, pick a style, press Generate.
 *
 * Capture, review and Generate are separate steps (reporter, 2026-09-26): the
 * shutter and Retake cost nothing, and only the Generate press reaches the
 * Space. The preview is mirrored; the captured frame and its result are shown
 * unmirrored, as the frame is sent.
 */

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

export function StudioView({ session }: { session: StudioSession }) {
  const { current, results, status, quota } = session;
  const [angleId, setAngleId] = useState<AngleId>('front');
  const [style, setStyle] = useState<StudioStyle | null>(null);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const { videoRef, camera, guidance, guidanceError, capture } = useStudioCamera(current === null);

  const angle = angleById(angleId);
  const working = status.phase === 'working';
  const cached = current !== null && style !== null ? session.resultFor(current, style) : null;
  const shownResult = cached;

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
    session.setCurrent({
      id: session.nextShotId(),
      angle: angleId,
      blob: shot.blob,
      url: URL.createObjectURL(shot.blob),
      yaw: shot.yaw,
      onTarget: onTarget(shot.yaw, angle),
    });
    setStyle(null);
  };

  const failureHere =
    status.phase === 'failed' && current !== null && style !== null &&
    status.key.startsWith(`${current.id}|${style.id}|`)
      ? failureCopy(status.failure)
      : null;

  // The crop the shutter would take, drawn over the mirrored preview.
  const crop =
    camera.phase === 'running' ? squareCrop(camera.width, camera.height, guidance.centreX) : null;

  return (
    <main className="studio" data-studio-phase={current === null ? 'live' : 'review'}>
      <header className="mirror__bar">
        <h1>Studio</h1>
        <QuotaReadout quota={quota} />
      </header>

      <p className="studio__note">
        Each angle is generated separately, so the same style can come out slightly different
        from one angle to the next.
      </p>

      <div className="studio__angles" role="group" aria-label="Angle">
        {STUDIO_ANGLES.map((a) => (
          <button
            key={a.id}
            type="button"
            className={a.id === angleId ? 'target target--on' : 'target'}
            aria-pressed={a.id === angleId}
            disabled={current !== null}
            onClick={() => setAngleId(a.id)}
          >
            {a.label}
          </button>
        ))}
      </div>

      <div className="studio__stage" hidden={current !== null}>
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

      {current === null ? (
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
          <button
            type="button"
            className="primary"
            disabled={camera.phase !== 'running'}
            onClick={() => void onCapture()}
          >
            Capture
          </button>
          {captureError !== null ? (
            <p className="readout readout--warn" data-capture-error>
              Capture failed: {captureError}
            </p>
          ) : null}
          <p className="studio__hint">Capturing sends nothing. You review the photo first.</p>
        </section>
      ) : (
        <section className="studio__review">
          <div className="studio__pair">
            <figure>
              <img src={current.url} alt="Captured photo, unmirrored" />
              <figcaption>
                {angleById(current.angle).label}, as sent (unmirrored) ·{' '}
                {current.yaw === null ? 'no face found' : `yaw ${fmtYaw(current.yaw)}`} ·{' '}
                {current.onTarget ? 'on target' : 'off target'}
              </figcaption>
            </figure>
            {shownResult !== null ? (
              <figure>
                <img src={shownResult.url} alt={`${shownResult.style.label} result`} />
                <figcaption>
                  {shownResult.style.label} · seed {shownResult.seed} ·{' '}
                  <a
                    href={shownResult.url}
                    download={`studio-${current.angle}-${shownResult.style.id}-seed${shownResult.seed}.png`}
                  >
                    Download
                  </a>
                </figcaption>
              </figure>
            ) : null}
          </div>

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

          <div className="studio__actions">
            <button type="button" disabled={working} onClick={() => session.setCurrent(null)}>
              Retake
            </button>
            <button
              type="button"
              className="primary"
              disabled={style === null || working || cached !== null}
              onClick={() => style !== null && session.generate(current, style)}
            >
              Generate
            </button>
            {status.phase === 'working' ? (
              <span className="studio__status" data-stage={status.stage}>
                {STAGE_LABEL[status.stage]} · <Elapsed status={status} />
              </span>
            ) : null}
          </div>
          <p className="studio__hint">
            {cached !== null
              ? 'Already generated for this photo: shown from memory, nothing is sent.'
              : `Generate sends this photo and spends about 3–10 s of your account's 300 s a day ` +
                `(it needs ${ADMISSION_S} s left to start). Seed ${STUDIO_SEED}.`}
          </p>

          {failureHere !== null && status.phase === 'failed' ? (
            <div className="panel panel--error studio__failure" data-failure={status.failure.kind}>
              <h2>{failureHere.title}</h2>
              <p>{failureHere.body}</p>
              {failureHere.link ? (
                <p>
                  <a href={SPACE_PAGE_URL} target="_blank" rel="noreferrer">
                    Open the Space on Hugging Face
                  </a>
                </p>
              ) : null}
              {failureHere.retry && style !== null ? (
                <button type="button" onClick={() => session.generate(current, style)}>
                  Try again
                </button>
              ) : null}
            </div>
          ) : null}
        </section>
      )}

      {results.length > 0 ? (
        <section className="studio__results">
          <h2>This session</h2>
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
