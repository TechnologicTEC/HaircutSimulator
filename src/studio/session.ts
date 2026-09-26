import { useCallback, useRef, useState } from 'react';
import { STUDIO_ANGLES, type AngleId } from './angles';
import {
  callApi,
  fetchFile,
  readQuota,
  SpaceError,
  uploadImage,
  type Failure,
  type QuotaReading,
  type Stage,
} from './space';
import { STUDIO_SEED, type StudioStyle } from './styles';

/**
 * Studio's session: the set of three angles being captured, what has been
 * generated, and what the account's quota was last read as.
 *
 * The flow (reporter, 2026-09-26): capture walks front, left ¾, right ¾, each
 * reviewed and kept or retaken; all capturing comes before any generating, but
 * a set can be generated incomplete (front only is the normal case for trying a
 * new style). One style for the set, picked after capture; one Generate press
 * per angle, one generation each.
 *
 * Held by App rather than by StudioView, so switching to Mirror and back (which
 * unmounts Studio, releasing its camera) keeps the results. Page memory only,
 * never storage (gpu-budget and privacy-boundary skills): it dies with the tab,
 * and a result reaches disk only through the user's own download.
 *
 * Every call to the Space starts from `generate`, which runs only on a press of
 * Generate. Nothing here runs on mount, on a timer, or on a retry of its own.
 */

/**
 * The visible timeout for one press of Generate, from the first request to the
 * result in hand. A CHOSEN value, not a measured one: a restart measured about
 * 100 s from restart to first image (spike doc section 5), warm calls 7.6-34 s
 * end to end, and one wake from real sleep never came up in 14 minutes
 * (section 8). 150 s covers a restart with some margin and says "probably
 * asleep" well before 14 minutes. `?studioTimeout=<ms>` overrides it on the dev
 * server, for tests.
 */
export const SPACE_TIMEOUT_MS = 150_000;
const QUOTA_READ_TIMEOUT_MS = 30_000;

export function spaceTimeoutMs(search: string): number {
  if (import.meta.env.DEV) {
    const override = Number(new URLSearchParams(search).get('studioTimeout'));
    if (Number.isFinite(override) && override > 0) return override;
  }
  return SPACE_TIMEOUT_MS;
}

export interface Shot {
  readonly id: number;
  readonly angle: AngleId;
  readonly blob: Blob;
  readonly url: string;
  /** Yaw when the shutter was pressed, or null with no face. */
  readonly yaw: number | null;
  readonly onTarget: boolean;
}

export interface StudioResult {
  readonly key: string;
  readonly shot: Shot;
  readonly style: StudioStyle;
  readonly seed: number;
  readonly url: string;
  readonly bytes: number;
}

export type GenerationStatus =
  | { readonly phase: 'idle' }
  | {
      readonly phase: 'working';
      readonly stage: Stage;
      readonly startedAt: number;
      readonly timeoutMs: number;
      readonly key: string;
    }
  | { readonly phase: 'failed'; readonly failure: Failure; readonly key: string };

export interface QuotaState extends QuotaReading {
  /** When it was read, and by what. */
  readonly at: number;
  readonly source: 'after-generation' | 'refusal';
  readonly note: string | null;
}

/** Same frame + same style + same seed is the same image: never generated twice. */
export function resultKey(shotId: number, styleId: string, seed: number): string {
  return `${shotId}|${styleId}|${seed}`;
}

export type StudioStage = 'capture' | 'generate';
export type Slots = Readonly<Record<AngleId, Shot | null>>;

const ORDER: readonly AngleId[] = STUDIO_ANGLES.map((a) => a.id);
const EMPTY: Slots = { front: null, left: null, right: null };

export interface StudioSession {
  /** The kept photo for each angle. */
  readonly slots: Slots;
  readonly stage: StudioStage;
  /** The angle being captured. */
  readonly active: AngleId;
  /** A capture under review, not yet kept. */
  readonly review: Shot | null;
  readonly results: readonly StudioResult[];
  readonly status: GenerationStatus;
  readonly quota: QuotaState | null;
  setReview(shot: Shot): void;
  /** Retake: drop the photo under review, back to the live preview. */
  discardReview(): void;
  /** Keep the photo under review for its angle, then the next empty angle, or generating. */
  keep(): void;
  /** Capture (or recapture) one angle. Its kept photo stays until a new one is kept. */
  captureAngle(angle: AngleId): void;
  /** Stop capturing and generate with whatever is kept. */
  finishCapture(): void;
  nextShotId(): number;
  resultFor(shot: Shot, style: StudioStyle): StudioResult | null;
  generate(shot: Shot, style: StudioStyle): void;
}

export function useStudioSession(): StudioSession {
  const [slots, setSlots] = useState<Slots>(EMPTY);
  const [stage, setStage] = useState<StudioStage>('capture');
  const [active, setActive] = useState<AngleId>('front');
  const [review, setReviewState] = useState<Shot | null>(null);
  const [results, setResults] = useState<readonly StudioResult[]>([]);
  const [status, setStatus] = useState<GenerationStatus>({ phase: 'idle' });
  const [quota, setQuota] = useState<QuotaState | null>(null);

  const resultsRef = useRef(new Map<string, StudioResult>());
  const busyRef = useRef(false);
  // `identity` is asked once per session, before the first upload.
  const accountConfirmedRef = useRef(false);
  const shotIdRef = useRef(0);

  // Mirrors of the state, for callbacks that must see the latest value.
  const slotsRef = useRef<Slots>(EMPTY);
  const reviewRef = useRef<Shot | null>(null);

  /** A photo no slot, review or result still shows is released. */
  const release = useCallback((shot: Shot | null) => {
    if (shot === null) return;
    const used =
      [...resultsRef.current.values()].some((r) => r.shot.id === shot.id) ||
      Object.values(slotsRef.current).some((s) => s?.id === shot.id) ||
      reviewRef.current?.id === shot.id;
    if (!used) URL.revokeObjectURL(shot.url);
  }, []);

  const setReview = useCallback((shot: Shot) => {
    const prev = reviewRef.current;
    reviewRef.current = shot;
    setReviewState(shot);
    release(prev);
  }, [release]);

  const discardReview = useCallback(() => {
    const prev = reviewRef.current;
    reviewRef.current = null;
    setReviewState(null);
    release(prev);
  }, [release]);

  const keep = useCallback(() => {
    const shot = reviewRef.current;
    if (shot === null) return;
    const old = slotsRef.current[shot.angle];
    const next: Slots = { ...slotsRef.current, [shot.angle]: shot };
    slotsRef.current = next;
    reviewRef.current = null;
    setSlots(next);
    setReviewState(null);
    release(old);
    const after = ORDER.slice(ORDER.indexOf(shot.angle) + 1).find((id) => next[id] === null);
    if (after !== undefined) setActive(after);
    else setStage('generate');
  }, [release]);

  const captureAngle = useCallback((angle: AngleId) => {
    discardReview();
    setActive(angle);
    setStage('capture');
  }, [discardReview]);

  const finishCapture = useCallback(() => {
    if (ORDER.every((id) => slotsRef.current[id] === null)) return;
    discardReview();
    setStage('generate');
  }, [discardReview]);

  const nextShotId = useCallback(() => {
    shotIdRef.current += 1;
    return shotIdRef.current;
  }, []);

  const resultFor = useCallback(
    (shot: Shot, style: StudioStyle) =>
      resultsRef.current.get(resultKey(shot.id, style.id, STUDIO_SEED)) ?? null,
    [],
  );

  const readQuotaAfter = useCallback(async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), QUOTA_READ_TIMEOUT_MS);
    try {
      const reading = readQuota(await callApi('quota_check', [], controller.signal));
      setQuota({
        ...reading,
        at: Date.now(),
        source: 'after-generation',
        note:
          reading.outcome === 'GRANTED'
            ? 'The check was granted, so it stated no seconds (it cost 1-2 s).'
            : null,
      });
    } catch (err) {
      setQuota({
        leftS: null,
        retryIn: null,
        outcome: 'not-read',
        at: Date.now(),
        source: 'after-generation',
        note: controller.signal.aborted
          ? 'The quota check timed out.'
          : err instanceof SpaceError
            ? `The quota check failed (${err.failure.kind}).`
            : 'The quota check failed.',
      });
    } finally {
      clearTimeout(timer);
    }
  }, []);

  const generate = useCallback(
    (shot: Shot, style: StudioStyle) => {
      const key = resultKey(shot.id, style.id, STUDIO_SEED);
      // Already generated: shown from memory, no call.
      if (resultsRef.current.has(key) || busyRef.current) return;
      busyRef.current = true;

      const timeoutMs = spaceTimeoutMs(window.location.search);
      const startedAt = Date.now();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      let stage: Stage = 'checking';
      const enter = (next: Stage): void => {
        stage = next;
        setStatus({ phase: 'working', stage: next, startedAt, timeoutMs, key });
      };

      const run = async (): Promise<boolean> => {
        try {
          if (!accountConfirmedRef.current) {
            enter('checking');
            const who = (await callApi('identity', [], controller.signal)) as {
              identity?: unknown;
            } | null;
            const identity = typeof who?.identity === 'string' ? who.identity : 'unknown';
            if (identity !== 'user') throw new SpaceError({ kind: 'not-account', identity });
            accountConfirmedRef.current = true;
          }

          enter('uploading');
          const path = await uploadImage(shot.blob, `studio-${shot.angle}.png`, controller.signal);

          enter('generating');
          const output = (await callApi(
            'generate',
            [{ path, meta: { _type: 'gradio.FileData' } }, style.prompt, STUDIO_SEED],
            controller.signal,
          )) as { path?: unknown } | null;
          if (typeof output?.path !== 'string') {
            throw new SpaceError({ kind: 'failed', message: 'The Space returned no image.' });
          }

          enter('downloading');
          const blob = await fetchFile(output.path, controller.signal);
          const result: StudioResult = {
            key,
            shot,
            style,
            seed: STUDIO_SEED,
            url: URL.createObjectURL(blob),
            bytes: blob.size,
          };
          resultsRef.current.set(key, result);
          setResults((prev) => [result, ...prev]);
          setStatus({ phase: 'idle' });
          return true;
        } catch (err) {
          const failure: Failure = controller.signal.aborted
            ? { kind: 'timeout', afterMs: timeoutMs, stage }
            : err instanceof SpaceError
              ? err.failure
              : { kind: 'failed', message: err instanceof Error ? err.message : String(err) };
          if (failure.kind === 'quota') {
            // The refusal states the seconds left, for free.
            setQuota({
              leftS: failure.leftS,
              retryIn: failure.retryIn,
              outcome: 'refused-exceeded',
              at: Date.now(),
              source: 'refusal',
              note: null,
            });
          }
          setStatus({ phase: 'failed', failure, key });
          return false;
        } finally {
          clearTimeout(timer);
          busyRef.current = false;
        }
      };

      void run().then((ok) => {
        // After a generation the day has always started, so the check is
        // refused and free. Never before one: on the day's first GPU call it is
        // granted instead and costs 1-2 s (spike doc section 3).
        if (ok) void readQuotaAfter();
      });
    },
    [readQuotaAfter],
  );

  return {
    slots,
    stage,
    active,
    review,
    results,
    status,
    quota,
    setReview,
    discardReview,
    keep,
    captureAngle,
    finishCapture,
    nextShotId,
    resultFor,
    generate,
  };
}
