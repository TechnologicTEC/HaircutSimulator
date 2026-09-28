---
name: gpu-budget
description: How to design and implement Studio mode against a scarce free GPU quota on Hugging Face ZeroGPU. Use this skill whenever writing anything that triggers a generation, calls the Space, handles its response, or shapes the UI around it — including sliders, previews, retries, loading states and error handling. Also use when adding any feature that would regenerate an image, since the natural implementation almost always assumes unlimited GPU and is wrong here. Check this before writing generation-triggering UI, not after.
---

# GPU budget

**v1 is local-only** (scope change 2026-09-26, SPEC §6). The app runs on the Vite dev server on
the developer's machine. Studio calls the private Space `Delta247/haircut-studio` (`server/`)
through the dev-server proxy at `/studio-space/*`, which adds the developer's `HF_TOKEN` on the
Node side. **Every generation bills the developer's own free account: 300 s of ZeroGPU a day**,
shared with every other ZeroGPU call the account makes (the spike Space included). There is one
user and one budget, and it is small.

Measured facts this rests on (spike doc = `docs/spikes/studio-generation.md`):

- A browser call through the proxy arrives as the account: `identity` = `user`, and the seconds
  left drop by the call's charge (PROGRESS, piece 1: 299 → 292 s for one 7 s burn).
- klein at 20 s declared is charged **3–10 s per image** (3.4 s when the runtime reuses the
  worker, 6–10 s when the weights move; spike doc sections 6, 7, 11). The Studio Space's first
  call was charged 6 s (PROGRESS, piece 2). The app does not control worker reuse.
- **Admission is stricter than the charge.** A call is admitted only when `declared × 1.5`
  (30 s at 20 s declared) is **less than** the seconds left (spike doc section 3). So a
  generation can be refused with up to 30 s still showing.
- **Failed calls can be billed** (38 s for 7 failed Qwen calls, spike doc section 2). A refusal
  at admission costs 0 s.
- The day resets **24 h after the day's first GPU call**, not at midnight (spike doc section 3).
- **Whether an account has a runs limit is unknown.** The account made at least 14 admitted runs
  on 2026-09-24 without meeting one. Decided (2026-09-26): not tested; revisit only if one is
  hit. The refusal text is distinct ("You have exceeded your ZeroGPU runs limit"), so it is its
  own state if it ever appears.
- The free account holds two ZeroGPU Spaces and both slots are taken (`haircut-spike-klein`,
  `haircut-studio`). A paused Space still holds its slot. Any new Space means removing one first.

## The default to resist

Left alone, the natural implementation of every feature here assumes unlimited GPU: regenerate
on slider change, live preview, retry on failure, a set of variations to choose from,
pre-generate on hover. Each is normal practice and each would spend the day's 300 s in minutes.

Assume scarcity by default.

## Rules

**One generation per deliberate press of Generate.** Never on change, debounce, mount, tab
switch or capture. **Capture and Generate are separate presses** (decided 2026-09-26): capture →
review (retake freely) → Generate. A misjudged angle costs nothing.

**Style is picked after capture**, so one captured frame can be generated in another style
without recapturing. Each is its own Generate press.

**Sliders never trigger generation** (v2). They set parameters; an Apply button spends quota.

**Cache in page memory only, keyed by frame + style + seed.** Flipping back to a style already
generated for that frame costs nothing. Never `localStorage`, `IndexedDB`, Cache Storage, a
service worker or the clipboard: the `privacy-boundary` skill forbids writing frames to storage.
A result reaches disk only through the user's own download.

**No blind retries.** A failure is shown with a retry the user chooses. An automatic retry loop
can drain the day and hides why.

**Each style carries its own fixed seed, the one it was judged on** (reporter, 2026-09-27; ADR
0008): crop fade 0, Long curtains 0, textured quiff **4**. The seed lives with the prompt in
`src/studio/styles.ts`; the user cannot pick one, and the same seed is used at every angle. **Do
not reset the quiff to seed 0**: it was pinned to seed 4 on purpose, as its best of six on the
front photo. A seed belongs to one exact wording (the pipeline is deterministic, spike doc
section 14), so rewording a style invalidates its seed.

**Three-angle consistency is verified for Long curtains only** (SPEC §8, 2026-09-28: seeds 0 and
1 on the spike frames and seed 0 on an app capture, full size). Crop fade fails on both inputs.
The quiff fails on the spike frames and holds on an app capture, with a different look. **The
input photo changes the result** for the same wording and seed, so a seed judged on one photo
does not promise the judged image on the next capture.

**Multi-angle is three Generate presses, one per angle**, never one press that sends three. At
3–10 s each, a full set is about 10–30 s of the 300 s. The set flow (2026-09-26): all three angles
are captured before any is generated, one style for the set, and a set may be generated with
front only (the normal case when trying a style). Show the cost of what is left to generate
before the first press.

## Calling the Space

- **Plain `/gradio_api/call/<api>`** through the proxy, with `fetch`; no `@gradio/client`
  dependency (decided 2026-09-26). Upload with `POST /studio-space/gradio_api/upload`, call
  `generate` with the returned path, read the event stream, fetch the result from
  `/studio-space/gradio_api/file=<path>`. `tools/studio-proxy/check.mjs` does exactly this.
- **`identity` once per Studio session**, before the first upload. It is a CPU call and costs
  nothing. Anything but `user` means the call is not being billed to the account as expected:
  stop and say so; send nothing.
- **`quota_check` only after a generation, never on opening Studio.** It is free once the day
  has started (refused, stating seconds left), but on the day's first GPU call it is **granted**,
  costs 1–2 s and starts the day's clock (spike doc section 3, seen twice). After a generation the
  day has always started.
- **The proxy returns 503 with a reason** when it is off: no `HF_TOKEN` in `.env.local`, or the
  app is on `dev:lan`. That is a state with its own copy, not a generation failure.
- Inputs: a **square crop, full frame height, centred on the face, sent as PNG** at 1024 × 1024
  (the spike's only judged inputs; `server/app.py` resizes whatever arrives to 1024 square
  without cropping, so a non-square frame would be squashed). A PNG vs JPEG comparison was
  approved on 2026-09-26 and **has not run** (checked 2026-09-28): the app encodes PNG only, and
  every logged spike generation used a PNG input. Until it runs, PNG.

## States to build

Each needs real copy and a real screen. None of them is an app failure.

- **Space starting or asleep.** Accept the wait (decided 2026-09-26, no keep-awake ping). A
  restart measured 59–69 s to RUNNING and ~100 s to the first image; one wake from 5 days of
  sleep sat in `APP_STARTING` for 14+ minutes and never came up (spike doc section 8). **Show
  progress, not a time estimate**, and after a **visible timeout** say the Space is probably
  asleep and to open it on Hugging Face. No second proxy route to read Space status.
- **Queued / generating.** The `/call` stream gives no queue position; show "queued" and
  "generating" without a number. End to end has measured 7.6–49.3 s, varying with the uplink alone,
  with outliers: one call took 116 s (spike doc section 16), and one took 130 s before its
  download broke off (section 14). Both are close to the app's 150 s timeout, which is a chosen
  value, not a measured one.
- **Quota refused.** "You have exceeded your free ZeroGPU quota (Ns requested vs. Ms left). Try
  again in H:MM:SS." Show the seconds left and the reset time from the message. Explain that a
  generation needs 30 s left to start, so it can be refused with seconds still showing.
- **Runs limit** (not yet seen on the account). Its message states no reset time.
- **GPU task aborted / generation failed.** Distinguish from quota. Offer a chosen retry, and
  say a failed call may have been charged.
- **Proxy off** (503): say which reason, from the body.

Mirror stays fully available in all of these. It costs nothing and has no quota.

## Show the quota

Show the seconds left after each generation (from `quota_check`) and what one image usually
costs (3–10 s). The user manages a budget fine when they can see it.

## Do not

- Do not add a paid fallback without discussing it. The project constraint is zero cost.
- Do not batch speculative generations to "have them ready".
- Do not raise the Space's declared duration without measuring: it raises the admission bar
  (`declared × 1.5` must fit in what is left), not the charge.

## If this is ever hosted

Everything above is for the local, account-tier case. A hosted app would bill each visitor's
**network (IP)**, not an account, and a logged-out caller meets a **runs limit after three
admitted runs**, with the seconds allowance near-irrelevant; the allowance is shared by everyone
on that IP, and a visitor's Hugging Face sign-in never reaches the Space from a third-party site
(CORS). Those findings, and the per-day image figures they voided, are in spike doc section 12.
Hosting is parked with the privacy work (`docs/studio-privacy-decisions.md`); read both before
designing for it.
