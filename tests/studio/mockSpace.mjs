// A fake Studio Space for the Studio UI tests: Gradio's HTTP call API as server/app.py exposes
// it (upload, call/<api>, file=), with no network, no token and no quota. Tests never call the
// real Space (PROGRESS, Studio build decision 8).
//
// It records every request it receives, so a test can assert what reached "the Space": how many
// GPU calls a press made, and that each carried the token and none of the browser's own headers.
// The result it returns is the uploaded PNG, byte for byte, so a round trip is checkable.
//
// Control, from the test (never through the proxy):
//   POST /__mock/reset   {"generate": "ok" | "quota" | "runs" | "null-error" | "aborted" | "hang",
//                         "delayMs": 300}
//   GET  /__mock/state   {"calls": {...}, "badHeaders": n, "lastUploadBytes": n}
//   GET  /__mock/ping    "mock-space"   (serve.mjs checks the proxy reaches this before any test)

import http from 'node:http';

export const MOCK_TOKEN = 'hf_mock_not_a_real_token';

// Texts as spaces 0.51.3 builds them (zero/client.py), after the account's "free ZeroGPU" label.
const QUOTA_MESSAGE =
  'You have exceeded your free ZeroGPU quota (30s requested vs. 12s left). Try again in 3:04:05. ';
const RUNS_MESSAGE = 'You have exceeded your ZeroGPU runs limit. ';
const ABORTED_MESSAGE = 'GPU task aborted';

function fresh() {
  return {
    mode: 'ok',
    delayMs: 300,
    left: 250,
    calls: { identity: 0, upload: 0, generate: 0, quota_check: 0, file: 0 },
    badHeaders: 0,
    upload: null,
    // What each generate call asked for: [{ prompt, seed }], in order.
    generated: [],
    results: new Map(),
    nextId: 0,
  };
}

/** The file part of a multipart body, without parsing anything else. */
function filePart(body, contentType) {
  const boundary = /boundary=(?:"([^"]+)"|([^;]+))/.exec(contentType ?? '');
  if (!boundary) return null;
  const marker = Buffer.from(`--${boundary[1] ?? boundary[2]}`);
  const start = body.indexOf(marker);
  if (start < 0) return null;
  const headersEnd = body.indexOf('\r\n\r\n', start);
  const end = body.indexOf(Buffer.concat([Buffer.from('\r\n'), marker]), headersEnd);
  if (headersEnd < 0 || end < 0) return null;
  return body.subarray(headersEnd + 4, end);
}

export function startMockSpace(port) {
  let s = fresh();

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => handle(req, res, Buffer.concat(chunks)));
  });

  function json(res, value, status = 200) {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(value));
  }

  function handle(req, res, body) {
    const url = req.url ?? '';

    if (url.startsWith('/__mock/')) {
      if (url === '/__mock/ping') return res.end('mock-space');
      if (url === '/__mock/state') {
        return json(res, {
          calls: s.calls,
          badHeaders: s.badHeaders,
          lastUploadBytes: s.upload?.length ?? 0,
          generated: s.generated,
          left: s.left,
        });
      }
      if (url === '/__mock/reset' && req.method === 'POST') {
        const opts = body.length ? JSON.parse(body.toString()) : {};
        s = fresh();
        if (opts.generate) s.mode = opts.generate;
        if (typeof opts.delayMs === 'number') s.delayMs = opts.delayMs;
        return json(res, { ok: true });
      }
      res.statusCode = 404;
      return res.end('no such control');
    }

    // What reached "the Space": the token, and nothing from the browser.
    const h = req.headers;
    if (h.authorization !== `Bearer ${MOCK_TOKEN}` || h.cookie || h.origin || h.referer) {
      s.badHeaders += 1;
    }

    if (req.method === 'POST' && url.startsWith('/gradio_api/upload')) {
      s.calls.upload += 1;
      s.upload = filePart(body, h['content-type']);
      return json(res, ['/tmp/gradio/mock/studio.png']);
    }

    if (req.method === 'GET' && url.startsWith('/gradio_api/file=')) {
      s.calls.file += 1;
      res.setHeader('Content-Type', 'image/png');
      return res.end(s.upload ?? Buffer.alloc(0));
    }

    const m = /^\/gradio_api\/call\/(\w+)(?:\/(\d+))?$/.exec(url);
    if (!m) {
      res.statusCode = 404;
      return res.end('not found');
    }
    const [, api, eventId] = m;

    if (req.method === 'POST') {
      if (api in s.calls) s.calls[api] += 1;
      if (api === 'generate') {
        const data = JSON.parse(body.toString()).data ?? [];
        s.generated.push({ prompt: data[1], seed: data[2] });
      }
      const id = String(++s.nextId);
      s.results.set(id, { api });
      return json(res, { event_id: id });
    }

    const pending = s.results.get(eventId);
    if (!pending) {
      res.statusCode = 404;
      return res.end('no such event');
    }
    res.setHeader('Content-Type', 'text/event-stream');
    const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

    if (pending.api === 'identity') {
      send('complete', [{ identity: h.authorization === `Bearer ${MOCK_TOKEN}` ? 'user' : 'ip' }]);
      return res.end();
    }
    if (pending.api === 'quota_check') {
      send('complete', [{ identity: 'user', outcome: 'refused-exceeded', left_s: s.left, retry_in: '23:10:00' }]);
      return res.end();
    }

    // generate
    const heartbeat = setInterval(() => send('heartbeat', null), 1000);
    req.on('close', () => clearInterval(heartbeat));
    if (s.mode === 'hang') return; // heartbeats until the client gives up
    setTimeout(() => {
      clearInterval(heartbeat);
      if (s.mode === 'ok') {
        s.left -= 7;
        send('complete', [
          {
            path: '/tmp/gradio/mock/result.png',
            url: 'https://example.invalid/gradio_api/file=/tmp/gradio/mock/result.png',
            meta: { _type: 'gradio.FileData' },
          },
        ]);
      } else if (s.mode === 'quota') {
        send('error', { error: QUOTA_MESSAGE, title: 'ZeroGPU quota exceeded', visible: true });
      } else if (s.mode === 'runs') {
        send('error', { error: RUNS_MESSAGE, title: 'ZeroGPU quota exceeded', visible: true });
      } else if (s.mode === 'aborted') {
        send('error', { error: ABORTED_MESSAGE, title: 'ZeroGPU worker error', visible: true });
      } else {
        // An uncaught exception in the handler: Gradio sends no reason.
        send('error', { error: null });
      }
      res.end();
    }, s.delayMs);
  }

  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}
