---
name: gpu-budget
description: How to design and implement Studio mode against a scarce free GPU quota on Hugging Face ZeroGPU. Use this skill whenever writing anything that triggers a generation, calls the Space, handles its response, or shapes the UI around it — including sliders, previews, retries, loading states and error handling. Also use when adding any feature that would regenerate an image, since the natural implementation almost always assumes unlimited GPU and is wrong here. Check this before writing generation-triggering UI, not after.
---

# GPU budget

Studio mode runs on Hugging Face ZeroGPU. The quota is small, and it bills the **visitor**,
not the project owner. That is good — a reviewer trying the demo spends their own allowance,
not yours — but it means every visitor arrives with only a few minutes.

Current quotas: unauthenticated 2 min/day, free account 5 min/day, PRO 40 min/day. Free
personal accounts may host up to 2 ZeroGPU Spaces. Spaces sleep after 48h idle on free CPU.
Verify these before relying on them; they change.

At realistic generation times that is roughly a handful of images per visitor per day.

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

**Cache aggressively and keyed correctly.** Same input frame plus same style plus same
parameters returns the cached result without touching the GPU. Cache client-side; a user
flipping back to a style they already tried should cost nothing.

**No blind retries.** A failure is surfaced to the user with a retry they choose. An automatic
retry loop can drain a quota in seconds and the user never sees why.

**Multi-angle costs three generations.** Front, left ¾, right ¾ is three-quarters of an
unauthenticated visitor's entire daily budget in one action. Make that cost visible before
they commit, and consider making the extra angles opt-in rather than default.

## States to build

Quota exhaustion is a designed state, not an error. Each of these needs real copy and a real
screen:

- **Cold start.** The Space was asleep. First request can take a while. Fire a warmup ping on
  page load so the wait overlaps with the user reading the page rather than waiting on a
  spinner. A reviewer who hits a cold start with no explanation closes the tab.
- **Queue.** ZeroGPU queues, and remaining quota affects priority. Show position if available.
- **Quota exhausted.** Explain what happened, when it resets (24h from first use, not
  midnight), and that signing in to Hugging Face raises the limit. Do not present this as a
  failure of the app.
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
