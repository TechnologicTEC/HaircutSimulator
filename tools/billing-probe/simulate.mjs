// Runs page/probe.js against a simulated Space, in node, with no network. Nothing is sent and no
// quota is spent. It exists because `node --check` passed a page that threw on its first call
// (a `data` variable used before its declaration); a syntax check does not run the code.
//
//     node tools/billing-probe/simulate.mjs
//
// The fake Space follows the measured rules (studio-generation.md sections 3 and 12): a call is
// admitted only when requested < left; above the per-task maximum it is refused as illegal;
// refusals cost nothing; an admitted burn is charged whatever the scenario says.

import fs from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

// PROBE_JS overrides the file under test (used once to confirm this catches the old bug).
const SRC = fs.readFileSync(process.env.PROBE_JS ?? new URL("./page/probe.js", import.meta.url), "utf8");

function fakeSpace({ left, maxRequested, charges, failOnBurn = null, rejectCredentialed = false }) {
  const results = new Map();
  let id = 0;
  let burnCount = 0;
  let chargeIdx = 0;
  const log = [];
  const respond = (api, data) => {
    if (api === "identity") return { identity: "ip", token_error: false };
    if (api === "quota_check") return { identity: "ip", outcome: "not-attempted-allowance-unknown" };
    if (api !== "burn") throw new Error(`unexpected api ${api}`);
    burnCount += 1;
    if (failOnBurn === burnCount) return { identity: "ip", outcome: "error-other", message: "simulated failure" };
    const declared = data[0];
    const requested = Math.round(declared * 1.5);
    if (requested > maxRequested) return { identity: "ip", declared_s: declared, outcome: "refused-illegal-duration" };
    if (requested >= left) {
      return { identity: "ip", declared_s: declared, outcome: "refused-exceeded", left_s: left, requested_s_in_message: requested };
    }
    const charge = charges[chargeIdx++ % charges.length];
    left -= charge;
    log.push({ declared, charge, leftAfter: left });
    return { identity: "ip", declared_s: declared, outcome: "ran", held_s: 6.0 };
  };
  const fetch = async (url, opts = {}) => {
    if (rejectCredentialed && opts.credentials === "include") throw new TypeError("Failed to fetch");
    const m = url.match(/\/gradio_api\/call\/(\w+)(?:\/(\d+))?$/);
    assert.ok(m, `unexpected url ${url}`);
    const [, api, eventId] = m;
    if (opts.method === "POST") {
      const { data } = JSON.parse(opts.body);
      assert.ok(Array.isArray(data), "POST body must carry a data array");
      results.set(String(++id), respond(api, data));
      return { ok: true, status: 200, json: async () => ({ event_id: String(id) }), text: async () => "" };
    }
    const r = results.get(eventId);
    return { ok: true, status: 200, text: async () => `event: complete\ndata: ${JSON.stringify([r])}\n\n` };
  };
  return { fetch, charged: log, get left() { return left; } };
}

async function runPage(space, button) {
  const els = new Map();
  const el = (id) => {
    if (!els.has(id)) els.set(id, { textContent: "", className: "", disabled: false, onclick: null });
    return els.get(id);
  };
  const ctx = vm.createContext({
    document: { getElementById: el },
    navigator: { userAgent: "simulate.mjs", cookieEnabled: true, clipboard: { writeText: async () => {} } },
    location: { origin: "https://simulated.example" },
    performance, confirm: () => true, fetch: space.fetch, console, JSON, Math, Number, String, Date,
  });
  vm.runInContext(SRC, ctx);
  await new Promise((r) => setTimeout(r, 0)); // let the browser-info IIFE finish
  await el(button).onclick();
  const lines = el("log").textContent.split("\n").filter(Boolean).map((l) => JSON.parse(l));
  return { lines, state: el("state").textContent };
}

const summaryOf = (lines) => lines.find((l) => l.kind === "drain-summary");

// 1. Identity: both calls reach the Space; a rejected credentialed fetch is labelled as such.
{
  const space = fakeSpace({ left: 200, maxRequested: 300, charges: [7], rejectCredentialed: true });
  const { lines } = await runPage(space, "identity");
  const [omit, include] = lines.filter((l) => l.kind === "identity");
  assert.equal(omit.identity, "ip");
  assert.equal(include.outcome, "fetch-rejected");
  assert.equal(include.request_sent, true);
  assert.ok(!JSON.stringify(lines).includes("CORS or network"));
  console.log("identity: ok (omit -> ip; include -> fetch-rejected, request_sent true)");
}

// 2. Allowance above the per-task maximum: burns before the first reading are counted only; every
//    burn after it is costed with the charge the fake applied.
{
  const charges = [7, 7, 9];
  const space = fakeSpace({ left: 400, maxRequested: 300, charges });
  const { lines } = await runPage(space, "drain");
  const s = summaryOf(lines);
  assert.equal(s.finished, true);
  assert.equal(s.reading_rung_declared_s, 200); // 600 and 450 illegal, 300 legal
  assert.equal(s.allowance_s_if_read_before_spending, null);
  const bracketed = s.burns.filter((b) => b.left_before !== null && b.left_after !== null);
  const expected = bracketed.map((b) => space.charged[b.n - 1].charge);
  assert.deepEqual(s.per_burn_cost_s, expected);
  assert.equal(s.final_left_s, space.left);
  assert.ok(s.final_left_s <= 15);
  const counted = s.burns_before_first_reading;
  const spentBefore = space.charged.slice(0, counted).reduce((a, x) => a + x.charge, 0);
  assert.equal(400 - spentBefore, s.first_reading_left_s);
  console.log(`drain, allowance > maximum: ok (${s.burns_ran} burns, ${counted} counted only, ` +
    `${s.per_burn_cost_s.length} costed, first reading ${s.first_reading_left_s}, final ${s.final_left_s})`);
}

// 3. Maximum at least the allowance: the first reading comes before any spend and is the allowance.
{
  const space = fakeSpace({ left: 250, maxRequested: 600, charges: [7, 8, 9] });
  const { lines } = await runPage(space, "drain");
  const s = summaryOf(lines);
  assert.equal(s.finished, true);
  assert.equal(s.allowance_s_if_read_before_spending, 250);
  assert.equal(s.per_burn_cost_s.length, s.burns_ran);
  assert.equal(s.per_burn_cost_s.reduce((a, x) => a + x, 0) + s.final_left_s, 250);
  console.log(`drain, maximum >= allowance: ok (allowance read as ${s.allowance_s_if_read_before_spending} ` +
    `before spending; ${s.burns_ran} burns all costed; costs + remainder = 250)`);
}

// 4. Stop rule: a failed burn stops the drain and nothing more is sent.
{
  const space = fakeSpace({ left: 400, maxRequested: 300, charges: [7], failOnBurn: 6 });
  const { lines, state } = await runPage(space, "drain");
  const s = summaryOf(lines);
  assert.equal(s.finished, false);
  assert.match(s.stopped_on, /^FAILURE: error-other/);
  const burnsAfterFailure = lines.slice(lines.findIndex((l) => l.outcome === "error-other") + 1)
    .filter((l) => l.kind === "burn");
  assert.equal(burnsAfterFailure.length, 0);
  assert.match(state, /HALTED/);
  console.log("drain, failed burn: ok (stopped, halted, nothing sent after the failure)");
}

console.log("all simulations passed");
