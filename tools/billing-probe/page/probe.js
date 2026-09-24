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
// Sanity cap on the drain. At ~6 s per burn a 120 s allowance runs out in about 18; 40 would be
// 240 s, so reaching the cap means the allowance is not what the docs say, and the drain stops.
const DRAIN_CAP = 40;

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

$("burn").onclick = async () => {
  setBusy(true);
  await quotaCheck();
  if (!halted) await call("burn");
  if (!halted) await quotaCheck();
  if (!halted) setState("Burn done.");
  setBusy(false);
};

$("drain").onclick = async () => {
  const ok = confirm(
    "Drain: burn ~6 s at a time until the runtime refuses, with a quota check between burns.\n\n" +
    "It runs only if the calls are billed as logged out (identity \"ip\"), and spends up to that " +
    "whole daily allowance, about 120 s tied to this network. Stops at the first refusal, " +
    `any failure, or ${DRAIN_CAP} burns. Continue?`);
  if (!ok) return;
  setBusy(true);
  let ran = 0;
  let held = 0;
  const first = await quotaCheck();
  // The drain is for the logged-out allowance only. On "user" it would drain an account's quota.
  if (halted || first.identity !== "ip") {
    if (!halted) setState(`Drain not started: it runs only on identity "ip"; the first quota check returned ${first.outcome}, identity ${first.identity}.`);
    setBusy(false);
    return;
  }
  let stop = null;
  for (let i = 0; i < DRAIN_CAP && !halted; i++) {
    setState(`Draining: ${ran} burns so far…`);
    const b = await call("burn");
    if (b.outcome !== "ran" || b.identity !== "ip") { stop = b; break; }
    ran += 1;
    held += b.held_s || 0;
    await quotaCheck();
  }
  if (!halted) {
    if (!stop) halt(`the drain reached its cap of ${DRAIN_CAP} burns without a refusal`);
    else setState(`Drain stopped after ${ran} burns (${held.toFixed(1)} s held): ${stop.outcome}.`);
  }
  if (!halted) await quotaCheck();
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
