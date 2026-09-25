// Piece 1 check: a signed-in call from a browser, through the Vite dev-server proxy.
//
//     node tools/studio-proxy/check.mjs --mock   # a local fake Space: no network, no token, no quota
//     node tools/studio-proxy/check.mjs          # the real thing: HF_TOKEN from .env.local
//
// Starts the dev server from vite.config.ts on port 5199, opens Chromium on a same-origin page that
// runs no app code (so the camera is never touched), and makes each call with fetch from inside the
// page, the way Studio will. Targets STUDIO_SPACE_URL, or the billing probe by default.
//
// Real run, in order, stopping at the first unexpected answer:
//   1. identity      CPU only, free. Must be "user" (the token), or nothing else is sent.
//   2. quota_check   Refused for an account once the day has started, stating the seconds left
//                    (free). On the day's first GPU call it is GRANTED instead (~2 s, no seconds
//                    stated); that is logged and the reading is taken again.
//   3. burn          ONE admitted GPU run, ~6 s held, billed to whoever step 1 named.
//   4. quota_check   Seconds left after, so step 3's charge is read, not assumed.
// The token is never printed or logged. Results go to tools/studio-proxy/generated/log.jsonl
// (gitignored).

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { chromium } from '@playwright/test';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const LOG = path.join(ROOT, 'tools/studio-proxy/generated/log.jsonl');
const PORT = 5199;
const MOCK = process.argv.includes('--mock');
const MOCK_TOKEN = 'hf_mock_not_a_real_token';

// --- a fake Space for --mock: Gradio's HTTP call API, and a record of the headers it received ----
function startMock() {
  const seen = [];
  const results = new Map();
  let left = 250;
  let id = 0;
  const server = http.createServer((req, res) => {
    seen.push({ method: req.method, url: req.url, headers: { ...req.headers } });
    const m = req.url.match(/^\/gradio_api\/call\/(\w+)(?:\/(\d+))?$/);
    if (!m) { res.statusCode = 404; return res.end('not found'); }
    const [, api, eventId] = m;
    if (req.method === 'POST') {
      const user = req.headers.authorization === `Bearer ${MOCK_TOKEN}`;
      let r;
      if (api === 'identity') r = { identity: user ? 'user' : 'ip' };
      else if (api === 'quota_check') {
        r = { identity: 'user', outcome: 'refused-exceeded', left_s: left, tier_in_message: 'free ZeroGPU' };
      } else if (api === 'burn') { left -= 7; r = { identity: 'user', outcome: 'ran', held_s: 6.0 }; }
      results.set(String(++id), r);
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ event_id: String(id) }));
    }
    res.setHeader('Content-Type', 'text/event-stream');
    res.end(`event: complete\ndata: ${JSON.stringify([results.get(eventId)])}\n\n`);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, seen })));
}

function log(rec) {
  fs.mkdirSync(path.dirname(LOG), { recursive: true });
  const line = { t: new Date().toISOString(), mock: MOCK, ...rec };
  fs.appendFileSync(LOG, JSON.stringify(line) + '\n');
  console.log(JSON.stringify(line));
  return line;
}

let mock = null;
if (MOCK) {
  mock = await startMock();
  process.env.STUDIO_SPACE_URL = `http://127.0.0.1:${mock.server.address().port}`;
  process.env.HF_TOKEN = MOCK_TOKEN;
} else {
  // Say whether the token is there, never what it is.
  const envFile = path.join(ROOT, '.env.local');
  const has = fs.existsSync(envFile) && /^HF_TOKEN=\S+/m.test(fs.readFileSync(envFile, 'utf8'));
  if (!has) {
    console.error('HF_TOKEN is not set in .env.local; nothing was sent.');
    process.exit(2);
  }
}

const server = await createServer({
  root: ROOT,
  configFile: path.join(ROOT, 'vite.config.ts'),
  server: { port: PORT, strictPort: true },
  logLevel: 'error',
});
await server.listen();
const browser = await chromium.launch();
let exitCode = 0;
try {
  const page = await browser.newPage();
  // Same origin as the proxy, and runs no app code: the camera is never requested.
  await page.goto(`http://localhost:${PORT}/package.json`);
  if (MOCK) await page.evaluate(() => { document.cookie = 'mock_cookie=should_not_reach_the_space'; });

  const call = (api, data = []) => page.evaluate(async ({ api, data }) => {
    const t0 = performance.now();
    const post = await fetch(`/studio-space/gradio_api/call/${api}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ data }),
    });
    if (!post.ok) return { outcome: 'http-error', status: post.status, body: (await post.text()).slice(0, 300) };
    const { event_id } = await post.json();
    const text = await (await fetch(`/studio-space/gradio_api/call/${api}/${event_id}`)).text();
    let event = null; let payload = null;
    for (const line of text.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) payload = line.slice(5).trim();
    }
    const ms = Math.round(performance.now() - t0);
    if (event !== 'complete') return { outcome: 'gradio-error', event, data: (payload || '').slice(0, 300), ms };
    return { ...JSON.parse(payload)[0], ms };
  }, { api, data });

  const stop = (why, rec) => { log({ step: 'STOP', why, ...rec }); throw new Error(why); };

  // A reading asks for the account's whole documented allowance (300 s). On the day's first GPU call
  // that is GRANTED, not refused: seen on both fresh days so far (298 s on 24 Sep, 300 s on 26 Sep;
  // studio-generation.md section 3). So a grant is a valid outcome, not a stop: it costs about 2 s
  // (the one measured grant), states no seconds, and starts the day, so the next reading is refused
  // and does state them. Two grants in a row would be unexplained, and stop the check.
  const grants = [];
  const reading = async (label) => {
    for (let attempt = 1; attempt <= 2; attempt++) {
      const r = log({ step: `${label}${attempt > 1 ? ' (again, after a grant)' : ''}`, ...(await call('quota_check')) });
      if (r.outcome === 'GRANTED') { grants.push(label); continue; }
      if (r.outcome !== 'refused-exceeded' || r.left_s == null) stop(`${label}: ${r.outcome}, not a reading`, {});
      return r;
    }
    return stop(`${label}: granted twice in a row, which no data so far explains`, {});
  };

  const who = log({ step: 'identity', ...(await call('identity')) });
  if (who.identity !== 'user') stop(`identity was ${who.identity ?? who.outcome}, not "user"; nothing more sent`, {});
  const before = await reading('reading before');
  const burn = log({ step: 'burn', ...(await call('burn', [10])) });
  if (burn.outcome !== 'ran' || burn.identity !== 'user') stop(`burn gave ${burn.outcome}`, {});
  const after = await reading('reading after');
  log({
    step: 'summary', identity: who.identity, tier: before.tier_in_message,
    left_before_s: before.left_s, left_after_s: after.left_s, charged_s: before.left_s - after.left_s,
    held_s: burn.held_s,
    granted_readings: grants.length ? `${grants.join(', ')} (each ~2 s, cost not read)` : 'none',
  });

  if (MOCK) {
    // What the fake Space received: the token, and nothing from the browser.
    const bad = mock.seen.filter((r) =>
      r.headers.authorization !== `Bearer ${MOCK_TOKEN}` || r.headers.cookie || r.headers.origin || r.headers.referer);
    log({ step: 'mock headers', requests: mock.seen.length, all_carry_token: bad.length === 0,
      cookie_origin_referer_stripped: !mock.seen.some((r) => r.headers.cookie || r.headers.origin || r.headers.referer) });
    if (bad.length) { exitCode = 1; console.error('mock: a request reached the Space without the token, or with browser headers'); }
  }
} catch (e) {
  exitCode = 1;
  console.error(String(e.message || e));
} finally {
  await browser.close();
  await server.close();
  mock?.server.close();
}
process.exit(exitCode);
