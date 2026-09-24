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

async function post(api, credentials) {
  const tryPrefix = async (p) =>
    fetch(`${SPACE}${p}/call/${api}`, {
      method: "POST",
      credentials,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ data: [] }),
    });
  if (prefix !== null) return [await tryPrefix(prefix), prefix];
  let r = await tryPrefix("/gradio_api");
  if (r.status !== 404) return [r, "/gradio_api"];
  r = await tryPrefix("");
  return [r, ""];
}

// One call to one endpoint. Returns the endpoint's JSON, or a description of what failed.
async function call(api, credentials = "omit") {
  const t0 = performance.now();
  try {
    const [r, p] = await post(api, credentials);
    if (!r.ok) {
      return record(api, credentials, { outcome: "http-error", status: r.status, body: (await r.text()).slice(0, 300) },
        Math.round(performance.now() - t0));
    }
    prefix = p;
    const { event_id } = await r.json();
    const s = await fetch(`${SPACE}${p}/call/${api}/${event_id}`, { credentials });
    const { event, data } = parseSse(await s.text());
    const ms = Math.round(performance.now() - t0);
    if (event === "complete") {
      const parsed = JSON.parse(data);
      return record(api, credentials, { gradio_prefix: p, ...parsed[0] }, ms);
    }
    return record(api, credentials, { outcome: "gradio-error", event, data: (data || "").slice(0, 400) }, ms);
  } catch (e) {
    // A CORS refusal and a network failure look the same to a page: "TypeError: Failed to fetch".
    // The browser console names which one it was.
    return record(api, credentials, {
      outcome: "fetch-failed", error: String(e),
      note: "CORS or network: the browser console says which",
    }, Math.round(performance.now() - t0));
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
  const b = await call("burn");
  setState(`Burn: ${b.outcome}${b.held_s ? `, ${b.held_s} s held` : ""}, identity ${b.identity}.`);
  setBusy(false);
};

// Drain and count: burn until the runtime refuses, then read the remainder from that refusal
// ("(15s requested vs. Ms left)"). The allowance is what the burns were charged plus that
// remainder. Nothing but burns is sent, so the instrument spends nothing the drain does not.
$("drain").onclick = async () => {
  const ok = confirm(
    "Drain: burn ~6 s of GPU at a time until the runtime refuses, then record the refusal.\n\n" +
    "It runs only if the calls are billed as logged out (identity \"ip\"), and spends this " +
    "network's WHOLE logged-out ZeroGPU allowance for the next 24 hours. Its size is unknown " +
    "(more than 120 s). Everyone on this network shares it, and presumably for every ZeroGPU " +
    "Space, not only this one (not measured).\n\n" +
    `Stops at the first refusal, any failure, or a safety limit of ${DRAIN_CAP} burns. Continue?`);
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
  let ran = 0;
  let held = 0;
  let stop = null;
  for (let i = 0; i < DRAIN_CAP; i++) {
    setState(`Draining: ${ran} burns so far, ${held.toFixed(1)} s held…`);
    const b = await call("burn");
    if (b.outcome !== "ran" || b.identity !== "ip") { stop = b; break; }
    ran += 1;
    held += b.held_s || 0;
  }
  const summary = {
    burns_ran: ran,
    held_s_total: Number(held.toFixed(2)),
    wall_s: Math.round((performance.now() - t0) / 1000),
    stopped_on: stop ? stop.outcome : `safety limit (${DRAIN_CAP} burns)`,
    left_s_at_refusal: stop?.left_s ?? null,
    requested_s_at_refusal: stop?.requested_s_in_message ?? null,
    retry_in: stop?.retry_in ?? null,
    tier_in_message: stop?.tier_in_message ?? null,
  };
  record("drain-summary", null, summary, 0);
  if (!stop) halt(`the drain reached its safety limit of ${DRAIN_CAP} burns without a refusal`);
  else if (stop.outcome !== "refused-exceeded") {
    setState(`Drain stopped after ${ran} burns on ${stop.outcome}, not the expected quota refusal. Copy the log and report.`);
  } else {
    setState(`Drain finished: ${ran} burns, ${held.toFixed(1)} s held, refused with ${stop.left_s} s left. Copy the log.`);
  }
  setBusy(false);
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
