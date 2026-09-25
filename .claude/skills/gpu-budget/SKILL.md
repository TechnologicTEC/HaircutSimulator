---
name: gpu-budget
description: How to design and implement Studio mode against a scarce free GPU quota on Hugging Face ZeroGPU. Use this skill whenever writing anything that triggers a generation, calls the Space, handles its response, or shapes the UI around it — including sliders, previews, retries, loading states and error handling. Also use when adding any feature that would regenerate an image, since the natural implementation almost always assumes unlimited GPU and is wrong here. Check this before writing generation-triggering UI, not after.
---

# GPU budget

Studio mode runs on Hugging Face ZeroGPU. The quota is small, and it bills the **visitor**,
not the project owner. That is good — a reviewer trying the demo spends their own allowance,
not yours — but it means every visitor arrives with only a few minutes.

Documented quotas: unauthenticated 2 min/day, free account 5 min/day, PRO 40 min/day. **Our
visitors are billed by IP, and the IP allowance is not 2 min:** from our site a browser call
carries an IP token (never the visitor's sign-in, see "Quota exhausted" below), and a 120 s
request was admitted for one, and R4 read 178 s left after two runs had already spent from it,
so it is at least 178 s (spike doc section 12, measured 2026-09-24 in Chrome 153 on one
network). Do not size anything on 2 min, and see the runs limit below. Free
personal accounts may host up to 2 ZeroGPU Spaces. **A paused ZeroGPU Space still holds its
slot, and a free account can neither move it to CPU nor host any Gradio Space on CPU**
(measured 2026-09-24, spike doc section 12: all three refused with 402). So on a free account,
every Gradio Space, helpers included, takes one of the two ZeroGPU slots. Spaces sleep after 48h
idle. Verify these before relying on them; they change.

**For a logged-out visitor the limit that bites is the RUNS limit, not seconds** (settled
2026-09-26, spike doc section 12). On two days a logged-out IP got **three admitted GPU runs**, then
"You have exceeded your ZeroGPU runs limit", with most of its seconds unspent. A near-empty run
counts as a run, and refused calls do not appear to count. **So the seconds allowance is
near-irrelevant for logged-out visitors**, and a three-angle set (three runs) is the whole count
seen. **How long until runs come back is unknown** and still being tested; it decides how usable
Studio is for logged-out visitors. The count is per IP, so it is shared by everyone on the
visitor's network. Every per-day
image figure derived from seconds (13, 16, 19 and the rest) is **void**. Do not size a flow,
a quota display or copy on any of them. The runs-limit refusal is its own designed state: it
states no reset time, unlike a quota refusal.

## The default to resist

Left alone, the natural implementation of every feature here assumes unlimited GPU:
regenerate on slider change, live preview, retry on failure, generate a set of variations to
choose from, pre-generate on hover. Each of those is normal good practice and each would burn
a visitor's entire daily quota in under a minute.

Assume scarcity by default.

## Rules

**One generation per deliberate user action.** An explicit button press. Never on change,
never on debounce, never on mount.

**Sliders never trigger generation.** They set parameters. An Apply button spends the quota.
This is why v2 sliders are specified with an explicit Apply rather than live drag.

**Cache aggressively and keyed correctly, in memory only.** Same input frame plus same style
plus same parameters returns the cached result without touching the GPU. Cache client-side; a
user flipping back to a style they already tried should cost nothing. **The cache lives in
page memory and dies with the tab**: never `localStorage`, `IndexedDB`, Cache Storage, a
service worker or the clipboard. The `privacy-boundary` skill forbids writing frames to
storage, and the privacy statement promises we keep no copy; a persisted cache would break
both. The only way a result reaches disk is the user's own download (v1 is download-only).

**No blind retries.** A failure is surfaced to the user with a retry they choose. An automatic
retry loop can drain a quota in seconds and the user never sees why.

**Multi-angle costs three generations.** Measured on klein at 20 s declared: 3.4–7.0 s of
quota per image, so front, left ¾ and right ¾ together cost **about 10–21 s** (spike doc,
sections 6 and 11; the low end is when the runtime reuses the worker, which the app does not
control). What fraction of a visitor's day that is is **unknown**, because the IP allowance is
more than the documented 120 s by an unmeasured amount (it was once put at "a sixth of the day
at worst" on 120 s; that no longer holds). **It is also three runs**, against a runs limit
whose size and window are unknown; a logged-out caller met that limit after three admitted runs
in one day (spike doc section 12, R4). It is still three generations for one press. Make the cost visible
before they commit, and consider making the extra angles opt-in rather than default. **The
pre-flight check is stricter than the charge:** each call needs its requested duration (20 s
declared × 1.5 = 30 s) left before it is admitted, so a visitor can be refused with quota
still showing.

## States to build

Quota exhaustion is a designed state, not an error. Each of these needs real copy and a real
screen:

- **Cold start.** The Space was restarted or asleep. A restart measured 59–69 s to RUNNING and
  about 100 s to the first image. **A wake from real sleep was far worse:** after 5 days idle the
  one observed wake sat in `APP_STARTING` for more than 14 minutes and never came up (spike doc
  section 8; one observation). So **a warmup ping on page load cannot hide a cold start** (the
  visitor reaches Studio long before the Space would be ready), and it would also tell Hugging
  Face that every visitor loaded the app, Mirror-only visitors included. **The main defence is a
  daily keep-awake ping** to a non-GPU endpoint, run from outside the visitor's browser, so the
  48 h sleep timer never fires. It is **still untested**. The cold-start screen is still needed for
  restarts Hugging Face triggers itself. Show progress, not a time estimate: end-to-end times for
  the same file varied 8.5–34 s with the uplink alone. A reviewer who hits a cold start with no
  explanation closes the tab.
- **Queue.** ZeroGPU queues, and remaining quota affects priority. Show position if available.
- **Quota exhausted.** Explain what happened and when it resets (24h from first use, not
  midnight). Do not present this as a failure of the app. **Do not tell visitors that signing in
  to Hugging Face raises the limit: from our site it does not.** A cross-site call with cookies
  fails at CORS (the Space sends no `Access-Control-Allow-Credentials`), so a signed-in visitor is
  still billed as their IP (spike doc section 12, Chrome 153). Carrying a sign-in would need
  Hugging Face OAuth, which nothing has planned. Also say the allowance is shared by everyone on
  the visitor's network: it is tied to the IP, not the person. **This is a product fact, not a
  bug** (spike doc section 12): two friends on one wifi share one day's images, a visitor can
  arrive with the day already spent by someone else on their network (offices, cafés, mobile
  carriers behind shared IPs), and the reset time is the network's. Never word this state as
  "you have used your images". It is not solved; design the screen for it.
- **Generation failed.** Distinguish from quota. Offer a chosen retry.

Mirror mode remains fully available in all of these. It costs nothing and has no quota. When
Studio is unavailable, say so and point at Mirror rather than showing a dead app.

## Sizing

Generation time is the thing being spent, so it is a first-class variable:

- Resolution costs directly. Do not generate larger than what is displayed.
- Prefer fewer diffusion steps where quality permits; measure the tradeoff rather than
  assuming.
- Send only the cropped head region, not the full frame, where the model allows it.

## Do not

- Do not add a paid fallback without discussing it. The project constraint is zero cost.
- Do not batch speculative generations to "have them ready".
- Do not hide the quota from the user. People manage a budget fine when they can see it.
