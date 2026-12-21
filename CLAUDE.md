# CLAUDE.md

**This project was stopped on 2026-12-22.** It is unfinished and not maintained. Do not pick up
open items or start new work unless the developer explicitly asks. The rules below still apply
to any change that is made.

Virtual hairstyle try-on. Browser app, camera-based. Male styles, v1.

**Start with `docs/PROGRESS.md`.** It is the entry point: what works, what is open, what is
next, and an index of the six measurement traps. It is the handoff into a new conversation, so
**keep it current** — when a task lands, update it in the same commit rather than letting it
drift into a document nobody trusts.

Read `docs/SPEC.md` before starting work on anything architectural. It contains the measured
findings and the decisions that follow from them, each labelled D1–D12. Reference decisions
by label in commits and PRs.

## Two modes, and why

The camera shows the user's real hair. Covering it with longer hair is cheap; deleting it to
show a shorter cut is not achievable in real time. So:

- **Mirror** — live camera, fully client-side, free, unlimited. Colour work only in v1.
- **Studio** — frozen frames sent to a GPU for generative restyle. Handles short cuts.

Never blur this line. If a feature needs deletion, it belongs in Studio.

## Hard rules

These are non-negotiable and each has its own skill with the detail:

1. **No frame from Mirror mode leaves the device.** Ever. See the `privacy-boundary` skill.
2. **Per-pixel work goes in a fragment shader, not a JS loop.** D1. Measured at 25fps cost.
   See the `hair-pipeline` skill.
3. **GPU is scarce.** v1 is local-only: Studio bills the developer's own free account, 300 s
   of ZeroGPU a day, 3–10 s per image. Never regenerate on slider change, never retry blindly.
   See the `gpu-budget` skill.
4. **Colour is measured relative to skin, never absolutely.** D6. See the `hair-pipeline` skill.

## Layout

```
src/
  vision/       MediaPipe setup, mask extraction, landmarks
  pipeline/     WebGL2 shaders and the render graph — all per-pixel work lives here
  colour/       measurement, clustering, neutrality detection
  mirror/       live mode UI
  studio/       capture, upload, generation UI
  shared/
server/         Hugging Face Space (separate deploy)
tools/          spikes and diagnostics, not shipped
docs/
  PROGRESS.md   the entry point and handoff
  SPEC.md
  decisions/    one ADR per significant call, including rejected approaches
  spikes/       measurement records (studio-generation.md: the Studio model, quota and styles)
  studio-privacy-decisions.md   parked with hosting, except decision 1
```

## Commands

```
npm run dev            # vite on localhost — a secure context, so plain http is fine
npm run dev:lan        # https over the LAN, for a phone; Mirror only: the Studio proxy is off
                       # on it (it would spend the account's quota for the whole LAN)
npm run test           # unit
npm run test:cam:fast  # the camera gate, and the default check
npm run test:cam       # full camera run, ~26 min: only when a step is done, and announced
npm run test:studio    # Studio UI against a mock Space; never calls the real one
npm run build
```

Camera suites are described in the camera-testing skill and in PROGRESS ("Test suites").

## Conventions

- TypeScript strict. No `any` in `vision/` or `pipeline/`.
- Colour maths in OKLab. Never do colour arithmetic in sRGB.
- Masks are `Float32Array` in 0..1, never binary booleans, even before feathering.
- Anything measured gets a number in the commit message, not an adjective.

## Working style

- Small PRs. One decision per PR.
- When a change contradicts a decision in `docs/SPEC.md`, say so and propose amending the
  spec. Do not silently diverge.
- The rejected approaches in `docs/decisions/` are load-bearing for this project's purpose.
  Do not delete them as dead weight.

## Commits

Commit at the end of each task, before reporting back. One task, one
commit. Include the measured number in the message where the task
produced one — "34.8ms mean" not "improved performance".

Push to origin/main after committing.

Don't commit mid-task or bundle unrelated changes. If a task produced
no working state, say so instead of committing something broken.

Update `docs/PROGRESS.md` in the same commit when a task changes what
works, what is open, or what is next. Updating it is part of the task,
not a separate one — a stale handoff file is worse than none.

Then stop and report back: what happened, what worked, what didn't,
what's next, and anything needed. Don't roll straight into the next
item on a priority list. Much of this project can only be judged by
eye on a real head, so there has to be room to look and redirect.