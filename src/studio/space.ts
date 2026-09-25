/**
 * The Studio Space client: Gradio's plain HTTP call API, through the dev-server
 * proxy at /studio-space (vite.config.ts), which adds the developer's token on
 * the Node side. Every call made here bills his account (SPEC §6), so nothing in
 * this file retries, polls or calls on its own: the caller decides every call.
 *
 * Protocol (Gradio 6.28.0, the Space's version; `tools/studio-proxy/check.mjs`
 * makes the same calls):
 *   POST /gradio_api/upload            multipart `files` -> ["<path on the Space>"]
 *   POST /gradio_api/call/<api>        {"data": [...]}   -> {"event_id": "..."}
 *   GET  /gradio_api/call/<api>/<id>   an event stream: `heartbeat`, then `complete`
 *                                      (data: the outputs) or `error`
 *   GET  /gradio_api/file=<path>       a result file
 *
 * The call stream carries no queue position (that needs /queue/join, which this
 * deliberately does not use: no @gradio/client dependency, reporter
 * 2026-09-26).
 *
 * What an `error` event carries, read in the source rather than assumed
 * (gradio/routes.py `simple_predict_get`, gradio/utils.py `error_payload`;
 * spaces 0.51.3 `zero/client.py`, `zero/gradio.py`): a gr.Error arrives as
 * {"error": <message>, "title": <title>, ...}; ZeroGPU raises its refusals as
 * gr.Error, so the quota and runs-limit texts arrive whole. Any other exception
 * arrives as {"error": null}: the Space gives no reason, and this says so.
 */

export const SPACE_PREFIX = '/studio-space';
export const SPACE_PAGE_URL = 'https://huggingface.co/spaces/Delta247/haircut-studio';

/** Seconds a generation needs left to be admitted: 20 s declared x 1.5 on `large`. */
export const ADMISSION_S = 30;

export type Failure =
  /** The dev-server proxy is off: no HF_TOKEN, or dev:lan. Nothing reached the Space. */
  | { readonly kind: 'proxy-off'; readonly reason: string }
  /** An HTTP error that did not come from our proxy: the Space is down, asleep or starting. */
  | { readonly kind: 'space-unavailable'; readonly status: number; readonly body: string }
  /** The browser got no response at all. */
  | { readonly kind: 'network'; readonly detail: string }
  /** No result within the visible timeout. */
  | { readonly kind: 'timeout'; readonly afterMs: number; readonly stage: Stage }
  /** `identity` did not say "user": the call is not billed to the account as expected. */
  | { readonly kind: 'not-account'; readonly identity: string }
  | {
      readonly kind: 'quota';
      readonly requestedS: number;
      readonly leftS: number;
      readonly retryIn: string | null;
    }
  | { readonly kind: 'runs-limit'; readonly message: string }
  | { readonly kind: 'gpu-aborted'; readonly message: string }
  /** "Space app has reached its GPU limit": a call arrived with no token at all. */
  | { readonly kind: 'unsigned'; readonly message: string }
  | { readonly kind: 'failed'; readonly message: string | null };

export type Stage = 'checking' | 'uploading' | 'generating' | 'downloading';

export class SpaceError extends Error {
  readonly failure: Failure;

  constructor(failure: Failure) {
    super(failure.kind);
    this.name = 'SpaceError';
    this.failure = failure;
  }
}

/** Sort a Space's error text into the states the UI designs for. */
export function classifyMessage(message: string | null): Failure {
  if (message === null || message.trim() === '') return { kind: 'failed', message: null };
  if (/runs limit/i.test(message)) return { kind: 'runs-limit', message };
  const quota = /exceeded your .*?quota \((\d+(?:\.\d+)?)s requested vs\. ([\d.]+)s left\)/i.exec(
    message,
  );
  if (quota !== null) {
    const retry = /Try again in ([\d:]+)/.exec(message);
    return {
      kind: 'quota',
      requestedS: Number(quota[1]),
      leftS: Number(quota[2]),
      retryIn: retry?.[1] ?? null,
    };
  }
  if (/GPU task aborted/i.test(message)) return { kind: 'gpu-aborted', message };
  if (/reached its GPU limit/i.test(message)) return { kind: 'unsigned', message };
  return { kind: 'failed', message };
}

/** The `data` of an `error` event: an error payload object, a bare string, or null. */
export function errorMessageFromData(data: unknown): string | null {
  if (typeof data === 'string') return data;
  if (data !== null && typeof data === 'object' && 'error' in data) {
    const error = (data as { error: unknown }).error;
    return typeof error === 'string' ? error : null;
  }
  return null;
}

export interface SseEvent {
  readonly event: string;
  readonly data: string;
}

/**
 * Incremental event-stream parser. Feed it text as it arrives; it returns the
 * complete events so far. Blocks end at a blank line; `data:` lines join with
 * newlines, per the event-stream format.
 */
export class SseParser {
  private buffer = '';

  push(text: string): SseEvent[] {
    this.buffer += text.replace(/\r\n/g, '\n');
    const events: SseEvent[] = [];
    let end = this.buffer.indexOf('\n\n');
    while (end >= 0) {
      const event = parseBlock(this.buffer.slice(0, end));
      if (event !== null) events.push(event);
      this.buffer = this.buffer.slice(end + 2);
      end = this.buffer.indexOf('\n\n');
    }
    return events;
  }

  /** Whatever is left when the stream closes without a final blank line. */
  flush(): SseEvent[] {
    const event = parseBlock(this.buffer);
    this.buffer = '';
    return event === null ? [] : [event];
  }
}

function parseBlock(block: string): SseEvent | null {
  let event: string | null = null;
  const data: string[] = [];
  for (const line of block.split('\n')) {
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) data.push(line.slice(5).trim());
  }
  return event === null ? null : { event, data: data.join('\n') };
}

/** A non-OK response, told apart: our proxy's own 503 says so in its body. */
async function httpFailure(res: Response): Promise<SpaceError> {
  const body = (await res.text().catch(() => '')).slice(0, 300);
  const off = /^Studio proxy is off: (.*)$/s.exec(body);
  if (res.status === 503 && off !== null) {
    return new SpaceError({ kind: 'proxy-off', reason: off[1] ?? body });
  }
  return new SpaceError({ kind: 'space-unavailable', status: res.status, body });
}

async function request(url: string, init: RequestInit): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch (err) {
    // An abort is the caller's timeout; let it through for the caller to name.
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw new SpaceError({
      kind: 'network',
      detail: err instanceof Error ? err.message : String(err),
    });
  }
  if (!res.ok) throw await httpFailure(res);
  return res;
}

/** One call to a named endpoint. Resolves to the first output. */
export async function callApi(
  api: string,
  data: readonly unknown[],
  signal: AbortSignal,
  onEvent?: (event: string) => void,
): Promise<unknown> {
  const post = await request(`${SPACE_PREFIX}/gradio_api/call/${api}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ data }),
    signal,
  });
  const { event_id: eventId } = (await post.json()) as { event_id?: string };
  if (typeof eventId !== 'string') {
    throw new SpaceError({ kind: 'failed', message: `No event id from ${api}.` });
  }

  const stream = await request(`${SPACE_PREFIX}/gradio_api/call/${api}/${eventId}`, { signal });
  const reader = stream.body?.getReader();
  if (reader === undefined) throw new SpaceError({ kind: 'failed', message: 'No response body.' });

  const parser = new SseParser();
  const decoder = new TextDecoder();
  const settle = (event: SseEvent): unknown => {
    if (event.event === 'error') {
      let parsed: unknown = event.data;
      try {
        parsed = JSON.parse(event.data);
      } catch {
        // A bare string; classify it as it is.
      }
      throw new SpaceError(classifyMessage(errorMessageFromData(parsed)));
    }
    const outputs = JSON.parse(event.data) as unknown;
    return Array.isArray(outputs) ? outputs[0] : outputs;
  };

  for (;;) {
    const { value, done } = await reader.read();
    const events = done ? parser.flush() : parser.push(decoder.decode(value, { stream: true }));
    for (const event of events) {
      onEvent?.(event.event);
      if (event.event === 'complete' || event.event === 'error') {
        void reader.cancel().catch(() => {});
        return settle(event);
      }
    }
    if (done) {
      throw new SpaceError({
        kind: 'failed',
        message: `The Space closed the ${api} stream without a result.`,
      });
    }
  }
}

export async function uploadImage(blob: Blob, name: string, signal: AbortSignal): Promise<string> {
  const form = new FormData();
  form.append('files', blob, name);
  const res = await request(`${SPACE_PREFIX}/gradio_api/upload`, {
    method: 'POST',
    body: form,
    signal,
  });
  const paths = (await res.json()) as unknown;
  if (!Array.isArray(paths) || typeof paths[0] !== 'string') {
    throw new SpaceError({ kind: 'failed', message: 'The upload returned no file path.' });
  }
  return paths[0];
}

/**
 * Fetch a result by its path on the Space, through the proxy. Never by the
 * `url` Gradio returns alongside it: that is the Space's own address, which
 * would bypass the proxy and its token.
 */
export async function fetchFile(path: string, signal: AbortSignal): Promise<Blob> {
  const res = await request(`${SPACE_PREFIX}/gradio_api/file=${path}`, { signal });
  return await res.blob();
}

export interface QuotaReading {
  /** Seconds left, when the Space stated them. */
  readonly leftS: number | null;
  readonly retryIn: string | null;
  /** The quota_check outcome, as `server/app.py` names it. */
  readonly outcome: string;
}

export function readQuota(result: unknown): QuotaReading {
  const r = (result ?? {}) as { outcome?: unknown; left_s?: unknown; retry_in?: unknown };
  return {
    outcome: typeof r.outcome === 'string' ? r.outcome : 'unknown',
    leftS: typeof r.left_s === 'number' ? r.left_s : null,
    retryIn: typeof r.retry_in === 'string' ? r.retry_in : null,
  };
}
