// Billing probe page. Measurement only: see docs/spikes/studio-generation.md, section 12.
//
// Calls the probe Space through Gradio's plain HTTP API with fetch, so a cross-site (CORS) failure
// shows up as itself instead of being hidden inside a client library. The request carries a JSON
// body, so the browser sends a CORS preflight first, as a real Studio page would.
//
// Nothing is stored: the log lives in this tab and is gone when it closes. "Copy log" writes it to
// the clipboard only when pressed.

"use strict";

const SPACE = "https://delta247-haircut-billing-probe.hf.space";
// Safety limit on the drain, not an estimate of the allowance (which is unknown: more than 120 s,
// studio-generation.md section 12). 100 burns hold about 600 s of GPU, twice the largest free
// allowance Hugging Face documents (a free account's 300 s), and take roughly 15 minutes. Reaching
// it means the calls are billed to something far more generous than any free tier, or somewhere
// unexpected, and either way the right move is to stop and look rather than keep spending.
const DRAIN_CAP = 100;
// The ordinary burn: declared 10 s, 15 s requested.
const LOW_DECLARED = 10;
// Reading-burn rungs, declared seconds, highest first (requested = 1.5x: 600, 450, 300, 240, 180,
// 150, 120, 90, 60, 30 s). 400 is above every per-task maximum seen, so the top is refused as
// illegal (free) and the drain steps down to the first legal rung.
const HIGH_LADDER = [400, 300, 200, 160, 120, 100, 80, 60, 40, 20];
// Bounds the loop: the ladder, plus at most one reading and one burn per burn allowed.
const CALL_LIMIT = HIGH_LADDER.length + 2 * DRAIN_CAP + 1;

const log = [];
let prefix = null; // "/gradio_api" on Gradio 5+, "" on Gradio 4; found on first call
let busy = false;
let halted = false;

const $ = (id) => document.getElementById(id);

function record(kind, credentials, result, ms) {
  const entry = { n: log.length + 1, at: new Date().toISOString(), kind, credentials, ms, ...result };
  log.push(entry);
  $("log").textContent = log.map((e) => JSON.stringify(e)).join("\n");
  return entry;
}

function setState(text, isHalt = false) {
  $("state").textContent = text;
  $("state").className = isHalt ? "halted" : "";
}

function setBusy(b) {
  busy = b;
  for (const id of ["identity", "quota", "burn", "drain"]) $(id).disabled = b || halted;
}

function halt(why) {
  halted = true;
  setBusy(false);
  setState(`HALTED: ${why}. Nothing more will be sent from this tab. Copy the log and report.`, true);
}

// Parse a Gradio SSE result stream into its last event and data.
function parseSse(text) {
  let event = null;
  let data = null;
  for (const line of text.split("\n")) {
    if (line.startsWith("event:")) event = line.slice(6).trim();
    else if (line.startsWith("data:")) data = line.slice(5).trim();
  }
  return { event, data };
}

// A fetch that the browser rejected (no response at all). Kept apart from errors in this page's
// own code, so the log never blames the network or the Space for a bug here.
class FetchRejected extends Error {
  constructor(step, cause) {
    super(`${cause.name}: ${cause.message}`);
    this.step = step;
  }
}

async function send(step, trace, url, opts) {
  trace.sent = true; // from here on, a request may have left the browser
  try {
    return await fetch(url, opts);
  } catch (e) {
    throw new FetchRejected(step, e);
  }
}

async function post(api, credentials, payload, trace) {
  const tryPrefix = (p) =>
    send("POST", trace, `${SPACE}${p}/call/${api}`, {
      method: "POST",
      credentials,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ data: payload }),
    });
  if (prefix !== null) return [await tryPrefix(prefix), prefix];
  let r = await tryPrefix("/gradio_api");
  if (r.status !== 404) return [r, "/gradio_api"];
  r = await tryPrefix("");
  return [r, ""];
}

// One call to one endpoint. Returns the endpoint's JSON, or a description of what failed, saying
// only what the page actually observed.
async function call(api, credentials = "omit", payload = []) {
  const t0 = performance.now();
  const trace = { sent: false };
  const ms = () => Math.round(performance.now() - t0);
  try {
    const [r, p] = await post(api, credentials, payload, trace);
    if (!r.ok) {
      return record(api, credentials, { outcome: "http-error", status: r.status, body: (await r.text()).slice(0, 300) }, ms());
    }
    prefix = p;
    const { event_id } = await r.json();
    const s = await send("result GET", trace, `${SPACE}${p}/call/${api}/${event_id}`, { credentials });
    const sse = parseSse(await s.text());
    if (sse.event === "complete") {
      const parsed = JSON.parse(sse.data);
      return record(api, credentials, { gradio_prefix: p, ...parsed[0] }, ms());
    }
    return record(api, credentials, { outcome: "gradio-error", event: sse.event, data: (sse.data || "").slice(0, 400) }, ms());
  } catch (e) {
    if (e instanceof FetchRejected) {
      // The browser gave the page no response, only this error. The page cannot see why.
      return record(api, credentials, {
        outcome: "fetch-rejected", step: e.step, error: e.message, request_sent: true,
        note: "the browser rejected the fetch without a response; the page cannot see the reason",
      }, ms());
    }
    // Anything else is an exception in this page's own code.
    return record(api, credentials, {
      outcome: "page-error", error: `${e.name}: ${e.message}`, request_sent: trace.sent,
      note: trace.sent ? "error in the page's own code after a request was sent"
                       : "error in the page's own code; no request was sent",
    }, ms());
  }
}

async function quotaCheck() {
  const e = await call("quota_check");
  if (e.outcome === "GRANTED") halt("the quota check was admitted, so the allowance is larger than assumed");
  return e;
}

$("identity").onclick = async () => {
  setBusy(true);
  // Without cookies first (what a plain cross-site call sends), then with them. With them, the
  // Space must answer with credentialed CORS headers or the browser blocks the response: that
  // outcome is a result too. The cookie answer is for THIS browser only.
  await call("identity", "omit");
  await call("identity", "include");
  setState("Identity done.");
  setBusy(false);
};

$("quota").onclick = async () => {
  setBusy(true);
  await quotaCheck();
  if (!halted) setState("Quota check done.");
  setBusy(false);
};

// No quota checks around a burn: for an IP caller any check could be granted and spend what it
// measures, so the Space no longer makes one (it answers "not-attempted-allowance-unknown").
$("burn").onclick = async () => {
  setBusy(true);
  const b = await call("burn", "omit", [LOW_DECLARED]);
  setState(`Burn: ${b.outcome}${b.held_s ? `, ${b.held_s} s held` : ""}, identity ${b.identity}.`);
  setBusy(false);
};

// Drain and count, reading the seconds left wherever the runtime will state them.
//
// On an IP caller the only free reading is a refusal for asking more than is left. So every step
// starts with a READING BURN, declared high: admitted, it is an ordinary ~6 s burn (the declared
// duration decides admission, not the charge); refused, it states the seconds left for free.
// Declared above the per-task maximum it is refused as illegal (free, no numbers), so the drain
// steps down HIGH_LADDER to the first legal rung and keeps it.
//
// Until the seconds left fall below that rung, reading burns are admitted and no reading exists:
// those burns can only be counted. From then on each step is reading, ordinary burn, reading, so
// every later burn is bracketed and its cost is measured in the drain itself. If the first legal
// rung is refused before anything is spent, that first reading is the whole allowance.
//
// Stop rule: any outcome other than ran, refused-exceeded or (while stepping down) refused-illegal,
// or any identity other than "ip", stops the drain at once. A failed call can still be billed, so
// nothing more is sent after one.
$("drain").onclick = async () => {
  const ok = confirm(
    "Drain: burn ~6 s of GPU at a time until the runtime refuses, reading the seconds left " +
    "wherever the runtime states them.\n\n" +
    "It runs only if the calls are billed as logged out (identity \"ip\"), and spends this " +
    "network's WHOLE logged-out ZeroGPU allowance for the next 24 hours. Its size is unknown " +
    "(more than 120 s). Everyone on this network shares it, and presumably for every ZeroGPU " +
    "Space, not only this one (not measured).\n\n" +
    `Stops at the final refusal, at ANY failure, or at a safety limit of ${DRAIN_CAP} burns. Continue?`);
  if (!ok) return;
  setBusy(true);
  // Identity first (CPU only, free). The drain is for the logged-out allowance only: on "user" it
  // would drain an account's quota.
  const who = await call("identity");
  if (who.identity !== "ip") {
    setState(`Drain not started: it runs only on identity "ip"; identity returned ${who.identity ?? who.outcome}.`);
    setBusy(false);
    return;
  }
  const t0 = performance.now();
  const burns = [];      // { n, declared, held_s, left_before, left_after }
  const readings = [];   // { after_burns, left_s, declared }
  let rung = 0;
  let high = null;       // the first legal reading rung, once found
  let lastLeft = null;   // a reading taken since the last burn, if any
  let calls = 0;
  let stop = null;
  let finished = false;
  const acceptable = (b, allowIllegal) =>
    b.identity === "ip" &&
    (b.outcome === "ran" || b.outcome === "refused-exceeded" ||
     (allowIllegal && b.outcome === "refused-illegal-duration"));
  const read = (b, declared) => {
    const last = burns[burns.length - 1];
    if (last && last.left_after === null && lastLeft === null) last.left_after = b.left_s;
    readings.push({ after_burns: burns.length, left_s: b.left_s, declared });
    lastLeft = b.left_s;
  };
  const ran = (b, declared) => {
    burns.push({ n: burns.length + 1, declared, held_s: b.held_s, left_before: lastLeft, left_after: null });
    lastLeft = null;
  };

  while (burns.length < DRAIN_CAP && calls < CALL_LIMIT) {
    setState(`Draining: ${burns.length} burns, ${readings.length} readings…`);
    const declared = high ?? HIGH_LADDER[rung] ?? LOW_DECLARED;
    const b = await call("burn", "omit", [declared]); calls++;
    if (!acceptable(b, high === null && rung < HIGH_LADDER.length)) { stop = b; break; }
    if (b.outcome === "refused-illegal-duration") { rung++; continue; }
    if (high === null) high = declared;
    if (b.outcome === "ran") { ran(b, declared); continue; }
    read(b, declared);                                   // refused-exceeded: a free reading
    const lb = await call("burn", "omit", [LOW_DECLARED]); calls++;
    if (!acceptable(lb, false)) { stop = lb; break; }
    if (lb.outcome === "refused-exceeded") { read(lb, LOW_DECLARED); finished = true; break; }
    ran(lb, LOW_DECLARED);
  }

  const bracketed = burns.filter((x) => x.left_before !== null && x.left_after !== null);
  const summary = {
    finished,
    stopped_on: finished ? "final refusal" : stop ? `FAILURE: ${stop.outcome}` :
      calls >= CALL_LIMIT ? `call limit (${CALL_LIMIT})` : `safety limit (${DRAIN_CAP} burns)`,
    burns_ran: burns.length,
    held_s_total: Number(burns.reduce((a, x) => a + (x.held_s || 0), 0).toFixed(2)),
    reading_rung_declared_s: high,
    burns_before_first_reading: readings.length ? readings[0].after_burns : burns.length,
    first_reading_left_s: readings.length ? readings[0].left_s : null,
    final_left_s: finished ? readings[readings.length - 1].left_s : null,
    // Exact only when the first reading came before any burn: then it is the whole allowance.
    allowance_s_if_read_before_spending:
      readings.length && readings[0].after_burns === 0 ? readings[0].left_s : null,
    per_burn_cost_s: bracketed.map((x) => Number((x.left_before - x.left_after).toFixed(2))),
    burns,
    readings,
    retry_in: stop?.retry_in ?? null,
    wall_s: Math.round((performance.now() - t0) / 1000),
  };
  record("drain-summary", null, summary, 0);
  if (finished) {
    setState(`Drain finished: ${burns.length} burns, ${readings.length} readings, ` +
      `${summary.final_left_s} s left at the end. Copy the log.`);
    setBusy(false);
  } else if (stop) {
    halt(`the drain stopped on a failed call (${stop.outcome}); a failed call can still be billed`);
  } else {
    halt(summary.stopped_on);
  }
};

$("copy").onclick = async () => {
  await navigator.clipboard.writeText(JSON.stringify(log, null, 2));
  setState("Log copied.");
};

(async () => {
  const info = { userAgent: navigator.userAgent, cookieEnabled: navigator.cookieEnabled, page: location.origin };
  if (navigator.userAgentData?.getHighEntropyValues) {
    try {
      const h = await navigator.userAgentData.getHighEntropyValues(["fullVersionList", "platform", "platformVersion"]);
      info.fullVersionList = h.fullVersionList;
      info.platform = `${h.platform} ${h.platformVersion}`;
    } catch { /* not offered by this browser */ }
  }
  $("browser").textContent = JSON.stringify(info, null, 2);
  record("browser", null, info, 0);
})();
