# Spike: Studio generation on ZeroGPU

> **Scope change (2026-09-26): the app is local-only**, calling the private Studio Space
> `Delta247/haircut-studio` (`server/`) with the developer's own token through the Vite proxy, so
> every generation bills his account (SPEC §6). The spike is finished. Its findings stand as
> measured; the logged-out and hosting findings (sections 6 and 12) apply again only if the app is
> ever hosted. The Spaces as they now stand are under "Not done", below.

**Since the fifth cut (2026-09-26 to 2026-09-28), through the Studio Space:** buzz on six seeds
and a second wording, then dropped (sections 14, 15; ADR 0007); the textured quiff through three
wordings to Q1s pinned at seed 4 (section 16; ADR 0008); and **the three-angle judgement
reopened** (sections 11 and 16), then checked (section 17): **Long curtains is verified**
(seeds 0 and 1, spike frames and an app capture); crop fade fails on both inputs (on the app's
front, an upside-down V, the same artefact as the quiff's seed 2); the quiff fails on the spike
frames but holds on the app capture with a different, gelled look. **Finding: the input photo
changes the result**, which no wording verdict had tested (section 17).

**Status: fifth cut (2026-09-24). Pick: FLUX.2-klein-4B** (section 5). Covered: the model
survey; how ZeroGPU actually behaves; 3 generations per model on one front photo, judged by the
developer; where klein's wait goes (section 7); cold-start options (section 8); identity spread
over six seeds (section 9); prompt wording for length, six seeds per wording, judged by the
worst result (section 10); the curtains decision (section 10); a plan for the three-angle set
(section 11, **run**: 9 of 9, 31 s, judged by the developer, with like-for-like same-angle
baselines); whose quota the drain test would use, and a plan for a separate public Space with no
image input to answer it (section 12); what is actually retained when an image is sent
(section 13). The failure-mode inputs and
the logged-out drain test have **not** been run.

This is measurement, not architecture. No decision in `docs/SPEC.md` is proposed or amended here.
Privacy decisions the reporter has taken about Studio's capture, approval and download flow are in
`docs/studio-privacy-decisions.md`, also outside SPEC.

Tools: `tools/studio-spike/` (`space/` is the Space, `run.py` drives it, `identity.py` scores it,
`hair_length.py` measures length, `sheet.py` builds labelled sheets, `prep_inputs.py` cuts
inputs). **Images are not in git.** `.gitignore` excludes images of real
people (`captures/`, `generated/`); every image linked below is on the developer's disk only.

## Whose face

Only the developer's. Every input is cut from `local-webcam-static`, `local-webcam-motion` or
`dark-blonde` (confirmed by the developer to be him, an earlier and shorter cut). The other camera
fixtures are real people recorded for local Mirror testing; their consent covers local use, not
transmission to a GPU, so **no other fixture was uploaded or will be**, even where one would fill a
gap (`thin-receding-grey` for very short hair was proposed and declined for this reason). Hats are
out of scope; glasses are untested by decision (testers can take them off).

## 1. Candidates

Weights are the sum of diffusers component files from the Hub API (bf16; duplicate single-file
checkpoints excluded). ZeroGPU `large` is half an RTX Pro 6000 Blackwell, 48 GB.

| Model | Licence | Weights | ZeroGPU |
|---|---|---|---|
| Qwen-Image-Edit-2511 (+ Lightning 8-step LoRA 0.8 GB) | Apache-2.0 | 57.5 GB | runs only with `size="xlarge"` set explicitly, at 2x quota (see 2) |
| FLUX.2-klein-4B (4-step distilled) | Apache-2.0 | 16.0 GB | `large`, 1x quota |
| FLUX.1-Kontext-dev | FLUX non-commercial | 33.7 GB | fits `large` |
| FLUX.2-klein-9B | FLUX non-commercial | 34.7 GB | fits `large` |
| FLUX.2-dev | FLUX non-commercial | 112.8 GB | no |
| Step1X-Edit v1.2 | Apache-2.0 | 41.8 GB | fits `large`, near the 42 GiB line |
| OmniGen2 | Apache-2.0 | 31.2 GB | fits `large` |
| LongCat-Image-Edit | Apache-2.0 | 29.3 GB | fits `large` |
| HiDream-E1.1 | MIT | 47.2 GB | over 48 GB with activations; would need `xlarge` |
| HairFastGAN | MIT | 7.1 GB | GAN, needs a reference hairstyle image and FFHQ alignment |
| Stable-Hair v1 | Apache-2.0 | Google Drive | reference-image transfer, SD1.5-era |
| Stable-Hair v2 (multi-view) | no licence file | Google Drive | not tested |
| HairFusion | CC BY-NC-SA 4.0 | Google Drive | not tested |
| HairPort (SIGGRAPH 2026) | CC BY-NC-ND 4.0 | FLUX + SDXL + several | 24 GB recommended; not tested |

Chosen for the first cut: **Qwen-Image-Edit-2511** and **FLUX.2-klein-4B**. Both are Apache-2.0,
both take a text instruction (no reference hairstyle photo needed), both have official ZeroGPU
Spaces, and they bracket the cost range. The hair-specific research models are non-commercial,
unlicensed, or reference-image GAN transfer.

Not used from the official Qwen Space: its prompt rewriter sends the uploaded photo to Alibaba's
dashscope API. That is a third-party endpoint and is excluded.

## 2. How Qwen fits: it takes the whole card, at 2x quota

Read from the source of `spaces` 0.51.3, the package ZeroGPU runs (`spaces/zero/__init__.py`,
`client.py`, `configs.json`):

- At startup, every tensor placed on `cuda` is packed and its total size summed
  (`torch.pack()`). If that exceeds **45,097,156,608 bytes (42 GiB)** on the RTX Pro 6000 config,
  the default GPU size for every `@spaces.GPU` call becomes **`xlarge`**, the full 96 GB card.
- There is **no quantisation and no offload**. Qwen runs at full bf16 on a full card, so there is
  no quality cost and no speed cost.
- The cost is quota: `xlarge` bills 2x, and the pre-flight quota check doubles the requested
  duration too (`requested *= 2 if gpu_size == 'xlarge'`).
- On `large`, the declared duration is multiplied by `duration_factor` 1.5 before scheduling.

What was measured on this account (free, 2026-09-19): **the automatic step-up did not happen.**

- Startup packed 57.7 GB (log: "ZeroGPU tensors packing: 57.7G"), yet calls were granted `large`
  (`MIG 2g.48gb`, 50.9 GB total) and failed with CUDA OOM while moving the pack onto the GPU:
  **0 of 3** generations. The installed `spaces` version could not be read (`spaces.__version__`
  is absent), so why the step-up did not fire is not known.
- With `@spaces.GPU(size="xlarge")` set explicitly, the same code ran: `MIG 4g.96gb`, 102.0 GB
  total, **peak 62.2 GB allocated**, 3 of 3. A free account can get `xlarge`.

**Answer: Qwen fits by taking the whole card, requested explicitly, at 2x quota.** No quality or
speed cost. It is not unproven, but it is only workable with `size="xlarge"` in the decorator.

**Failed calls are billed.** The 7 failed Qwen calls (3 generations, 4 probes, all OOM) moved
remaining quota from 278 s to 240 s: 38 s, about 5.4 s each, for no image.

Consequence for the official Qwen Space as written: it declares `duration=180`, which on `xlarge`
is 360 s requested. That is more than a free account's whole day (300 s), so a free account cannot
start a generation there. It was also said to exceed a logged-out visitor's day (120 s); **that rests
on the documented 2 min, which R1 showed does not describe an IP-token caller (section 12), so for a
logged-out visitor it is unknown.**

## 3. ZeroGPU quota — documented

From https://huggingface.co/docs/hub/spaces-zerogpu (read 2026-09-19): logged out 2 min/day, free
account 5 min/day, PRO 40 min/day. Resets 24 h after first use. Remaining quota lowers queue
priority. A free account can host 2 ZeroGPU Spaces if it is over 30 days old with a verified
email. PyTorch 2.8+ only; no `torch.compile` (AoT compile only).

Refusal texts, from `client.py`:

- logged in, out of quota: "You have exceeded your free ZeroGPU quota (Ns requested vs. Ms left).
  Try again in H:MM:SS."
- request with no ZeroGPU token: "Space app has reached its GPU limit." Which callers arrive
  with no token is not measured. The drain test would measure it.
- declared duration above the caller's per-task maximum: "The requested GPU duration (Ns) is
  larger than the maximum allowed". Measured on a free account: 315 s requested is refused as over
  the maximum, and 298 s is accepted for scheduling. That fits the maximum being the 300 s daily
  allowance.

Measured: the reset time given at 18:49:31 ("Try again in 23:57:42") points to 18:47:13, the
first GPU call of the day. That confirms the reset is 24 h from first use, not a fixed clock time.

### Two ways to read quota, counting from opposite ends

- **The probe (this doc's instrument): seconds *left*.** A GPU call declared above what is left is
  refused, and the refusal states "(Ns requested vs. Ms left)". Every quota figure in this doc is
  this reading.
- **The account page (read by the developer, 2026-09-24): minutes *used*.** It showed ZeroGPU
  quota as **0.6 of 5 minutes used**. That is a second instrument, counting up from zero rather
  than down from 300 s, and rounded to a tenth of a minute (6 s). **Do not mix the two** in one
  calculation or one table. If read on the same quota day as the fifth cut's 267 s left (33 s
  used), 0.6 min (36 s) agrees within that rounding; the page read's time was not recorded, so
  this is a consistency check, not a second measurement.

### What the probe does at a full allowance (found in the log, 2026-09-24)

**The probe is not always refused.** `generated/log.jsonl`, 52 probe records:
- 2026-09-24 21:06:10: declared 199 s (298 s requested) at the start of a fresh day. It was
  **granted**. The next probe read 298 s left, so the granted probe **cost 2 s**.
- 21:07:03: **298 s requested vs 298 s left: refused.** So a request **equal** to what is left is
  refused. One observation of the equality case.
- Requests of 315, 450 and 600 s: refused as "larger than the maximum allowed", with no numbers.
  298 s was never refused that way. So on a free account the per-task maximum is **between 298 and
  314 s**.

**A second fresh-day grant (2026-09-26, 09:36:59 NZST), through the Studio proxy.** The account's
first GPU call of a new day (its last use was R3 on 24 September, so the day had reset) was a quota
check requesting **300 s**, the whole documented free-account allowance. It was **granted**. So on
both fresh days a check at or near the whole allowance was admitted (298 s on 24 September, 300 s
today), while a request *equal* to what was left was refused twice later in a day (298 vs 298,
267 vs 267). Either the fresh-day allowance is more than 300 s, or a day with no usage yet is
admitted differently. Its cost was not read at the time (the check stopped there by its stop
rule). **Two minutes later the re-run read 299 s left** (09:38:54), and that refusal's "Try again in
23:58:04" dates the day's start to 09:36:58, the granted check itself. If the day began at 300 s,
the grant cost **1 s** (24 September's cost 2 s on the same assumption). That reading fits a 300 s
day better than a larger one, but it rests on the start being 300, which nothing read. **So which
of the two explanations holds is still not settled.** The pattern is: **the first GPU call of a
day is admitted even when it asks for the whole allowance, and costs 1-2 s.** **So a quota
check requesting the documented allowance is not refused on a fresh day on either tier:** the
"refused by construction" claim for account callers (`tools/billing-probe/space/app.py`) holds
only after the day's first spend. The code is unchanged.

**Does any reported charge include that 2 s? No** (checked against the log, 2026-09-24). The granted
probe (21:06:10) was followed by a refused probe reading 298 s (21:07:03) *before* the first
generation, and section 11's charges (13 + 9 + 9 = 31 s) are all read from 298 onwards. The 2 s sits
in a gap with no generation in it. No probe on 19 September was granted: every numbered probe was
refused, and the 400 / 300 / 210 s probes were refused as illegal durations. One assumption remains
in the 19 September figures: section 5's first-cut "300 → 278" takes the day's start as 300 because
the quota was fresh. No reading was taken before those three generations.

Read together: a call is **admitted only when requested < left**. A probe is always refused only if
its requested duration is **at least the whole allowance** and **no more than the per-task
maximum**. 298 s met that for a 300 s account only once some quota had been spent. Earlier lines in
this doc that say the probe "is always refused" are true only after the first spend of the day.

## 4. Identity score calibration

ArcFace (insightface buffalo_l, local CPU) cosine against `captures/front.png`. Real frames only:

| Pair | Cosine |
|---|---|
| Second real front frame, other clip | 0.94 |
| Simulated low light / warm cast of the same frame (weak evidence, see below) | 0.94 / 0.99 |
| Earlier shorter cut, 640x480 phone footage (`dark-blonde`) | 0.81 |
| Right / left three-quarter | 0.73 / 0.67 |
| Profiles | 0.58–0.63 |
| Five other people (fixtures), max over 10 pairs among them | 0.14 |
| Developer vs the five other people, max | 0.12 |

A generated front image near 0.8 or above is in the range of the developer's own photos; near
0.14 is a stranger.

The two lighting variants are simulated in linear light from one frame (x0.125 with noise; a
warm per-channel gain). They are **weak evidence**: they do not reproduce a real dim room,
mixed sources, or a camera's own exposure and noise processing, and do not answer the real
lighting question.

## 5. First cut: 3 generations per model, front photo

Input: `captures/front.png` (1024x1024, cut from `local-webcam-static` frame 90). Seed 0, output
1024x1024. The prompts are the three `STYLES` in `run.py`: buzz cut; textured French crop with skin
fade; medium curtains falling to the ears. Each ends with an instruction to change only the hair.

**Images (local only, gitignored):** `tools/studio-spike/generated/first-cut-sheet.jpg` is the
comparison sheet, built by `sheet.py first-cut`. Every tile is labelled on the sheet, with length
and identity printed under it. One row per model; the input comes first, then buzz, crop fade,
curtains. Full-size PNGs are in `tools/studio-spike/generated/haircut-spike-klein/` and
`tools/studio-spike/generated/haircut-spike-qwen/`.

| Model | Style | Result | End to end | In GPU function | Identity |
|---|---|---|---|---|---|
| klein | buzz | ok (first call after restart) | 27.4 s | 5.57 s | 0.859 |
| klein | crop fade | ok | 29.9 s | 4.15 s | 0.890 |
| klein | curtains | ok | 28.1 s | 4.50 s | 0.702 |
| Qwen `xlarge` | buzz | ok (first call after rebuild) | 36.4 s | 8.36 s | 0.861 |
| Qwen `xlarge` | crop fade | ok | 29.6 s | 5.60 s | 0.885 |
| Qwen `xlarge` | curtains | ok | 42.1 s | 5.60 s | 0.876 |

Success: klein 3 of 3. Qwen 3 of 3 on `xlarge`, and 0 of 3 on the runtime's default (section 2).

Identity is ArcFace cosine against the input. The developer's own second real front frame scores
0.94 and strangers score at most 0.14 (section 4). All six fall within the range of the
developer's own photos. The lowest, 0.70 (klein, curtains), matches his own three-quarter views.

**Cold start**, measured from restart to first image. The container re-downloads every weight on
each start (the log shows the full 57.7 GB fetched again), so this is also the wake-from-sleep cost.

| Model | Restart to RUNNING | First call | Total |
|---|---|---|---|
| klein | 68.8 s | 27.4 s | **100.4 s**, one sequence |
| Qwen | 148.3 s | 36.4 s | **about 185 s**, composed from two runs. The 148.3 s restart was on the `large` configuration, whose calls then failed. The 36.4 s first call followed a rebuild (126.9 s to RUNNING). |

**Most of the end-to-end time is spent outside the GPU function.** Warm calls took 28–42 s, of
which 4–6 s was inside the GPU function. A refused probe round-trips in 1.7 s, so plain request
latency is not the cause. The candidates are uploading and downloading two 1024 PNGs, waiting for
a GPU slice, and moving the weights onto the granted GPU. This cut does not separate them.

**GPU seconds charged**, read from the remaining-quota probe. The probe requests 298 s and a
refused call spends nothing. (It is refused whenever less than 300 s is left. On a fresh 300 s
day it was once granted and cost 2 s: see section 3, "What the probe does at a full allowance".)

| Span | Quota left, before → after | Charged |
|---|---|---|
| klein, 3 generations (1 cold, 2 warm) | 300 → 278 | 22 s, **7.3 s per generation** |
| Qwen, 7 failed calls on `large` | 278 → 240 | 38 s, for nothing |
| Qwen `xlarge`, first call after rebuild | 240 → 213 | **27 s** |
| Qwen `xlarge`, warm | 213 → 202 | **11 s** |
| Qwen `xlarge`, warm | 202 → 190 | **12 s** |

Qwen's warm charges are 2x its 5.6 s in-function time, as `xlarge` billing predicts. klein's
7.3 s average is above its 4.2–5.6 s in-function time, so klein is also charged for time outside
the function, probably moving weights onto the GPU. klein's per-call split is not known: the
probes between those calls declared more than the per-task maximum and returned no numbers.

**Judged by eye by the developer (2026-09-19):** all six images look like him. Every haircut
matches its name except **Qwen's crop fade, which has pale spiky strands over the top and reads
as a different cut**. That is confirmed by eye, and it is the speckle artefact noted below. klein's
crop fade is good.

Things noted before that judgement (not measured):
- klein's buzz and crop fade lifted the hair to a greyer, lighter shade than the input.
- Qwen's crop fade has bright speckles in the hair (since confirmed by eye, above).
- Both models made "curtains falling to the ears" shoulder-length.
- Both kept the framing, background, shirt and lighting.

### Pick: FLUX.2-klein-4B

**klein is the pick on these numbers:** 3 of 3, every cut matching its name by eye, 7.3 s of quota
per image on `large` (1x billing), and "about 11 logged-out images a day" as deployed at the time
(30 s declared). **Every per-day image figure is VOID** (section 6): they were derived from
seconds, and R4 found a runs limit that caps a logged-out caller independently of seconds
(section 12).

Qwen-Image-Edit-2511 is kept as a note only:
- it needs `@spaces.GPU(size="xlarge")` set explicitly (0 of 3 without it, and the failures are billed);
- it bills 2x;
- it gave "about 1 logged-out generation a day" on the 120 s assumption (void, section 6);
- its crop fade read as a different cut.

## 6. Generations per visitor per day

**VOID (2026-09-24, R4): every per-day image figure in this section, in both columns.** Each was
derived from seconds: allowance ÷ charge per image. R4 found that a logged-out caller is also capped
by a **runs limit**: refused with "You have exceeded your ZeroGPU runs limit" straight after its
third admitted GPU run of the day, with 178 s left before that run (about 169–171 s after it,
estimated from R3's account-tier charges; not read) (section 12). A count of runs, not seconds, set how many
generations it got. So seconds ÷ charge does not give images a day for a logged-out visitor.
**These are void, not revised: no replacement number is given.** The free-account column is void on
the same grounds: it is the same derivation, and whether accounts have a runs limit is not known.
What is known is that the developer's account made at least 14 admitted GPU runs on 24 September
(nine angle generations, a granted probe, four R3 burns) without meeting one. The old numbers stay
in brackets as the record of what was claimed; none of them may be quoted.

The earlier correction, kept for its reasoning: **every logged-out figure was already UNKNOWN
(2026-09-24, R1).** They were computed
from the documented 2 min/day (120 s). On 24 September a quota check requesting 120 s was
**granted** to an IP-token caller twice, from Chrome on a third-party site and from the Python client
logged out (section 12, R1). A call is admitted only when requested < left (section 3), so that
caller had more than 120 s left, and the documented 2 min does not describe it. How much more is not
measured. The old numbers stay below in brackets, as the record of what was claimed; none of them
should be quoted. The free-account column is unaffected: 267 s left was read on the account after
both grants.

This is computed from:
- the measured charges above;
- the documented allowances (logged out 120 s, **now known not to apply to an IP-token caller**;
  free account 300 s);
- the pre-flight rule in section 3: a call is refused when its requested duration is more than the
  seconds left. Requested is the declared duration x1.5 on `large` and x2 on `xlarge`.

When this section was written, klein declared 30 s (45 s requested) and Qwen declared 60 s
(120 s requested). **klein now declares 20 s (30 s requested)**: see "Settings" below. **The klein
rows of the next table are superseded** by the per-setting table after it. They are kept because
the first cut's commits quote them.

| | Charge per image | Logged out | Free account (300 s) |
|---|---|---|---|
| klein at 30 s declared (first-cut charges) | 7.3 s | **void** [was 11] | **void** [was 35] |
| Qwen `xlarge` at 60 s declared | 27 s first, then about 12 s | **void** [was 1] | **void** [was 14] |
| klein, if the declared duration were tight (untested when written) | 7.3 s | **void** [was 16] | **void** [was 41] |
| Qwen, if the declared duration were tight (not tested) | 27 s first, then about 12 s | **void** [was 8] | **void** [was 23] |

### Settings: which reserved GPU time each number was measured at

The declared duration ("reserved GPU time") changes the pre-flight check, not the charge: a call
needs `declared x 1.5` seconds left on `large` (x2 on `xlarge`), and is charged for what it uses.

| Numbers | Declared (requested) | Where |
|---|---|---|
| klein first cut: 3 images, 22 s charged (7.3 s mean), 3 of 3 | 30 s (45 s) | section 5 |
| Qwen on `large`: 0 of 3, 7 failed calls charged 38 s | 60 s (90 s) | section 2 |
| Qwen on `xlarge`: 27 / 11 / 12 s, 3 of 3 | 60 s (120 s) | section 5 |
| klein, 20 instrumented images (sections 7, 9 and 10: seeds, wordings, one cold call, and cm/landmarks seeds 2–5): **3–9 s, mean 5.55 s** | 30 s (45 s) | sections 7, 9, 10 |
| klein, earlobe row: **6–10 s, mean 7.0 s** (10 s on the call after a restart) | **20 s (30 s)** | section 10 |
| Quota probes: refused, 0 s, except once: granted on a fresh 300 s day, 2 s (section 3). No reported charge includes it | 199 s (298 s) | all |
| Upload timeouts (client side, 3 of them): 0 s | 30 s (45 s) | sections 7, 10 |
| Per-day counts in the table above | klein 30 s, Qwen 60 s | this section |
| Per-day counts in section 7 (**void**: were 13 logged out / 43 free, at a 6.0 s mean) | 30 s (45 s) | section 7 |
| Billing-probe quota checks, IP-token caller: **granted twice**, cost not measured (probably a couple of seconds each, as the one measured grant cost 2 s) | 80 s (120 s) | section 12 |

**Per day, each setting at its own measured mean charge** (arithmetic from seconds, like every
per-day figure here, and **void** for that reason; the charges themselves still stand):

| Setting | Measured charge | Logged out | Free account (300 s) |
|---|---|---|---|
| 30 s declared (45 s requested) | 5.55 s mean, 20 calls | **void** [was 14] | **void** [was 46] |
| 20 s declared (30 s requested), 19 Sep only | 7.0 s mean, 6 calls | **void** [was 13] | **void** [was 39] |
| 20 s declared, all 15 calls to date | 4.87 s mean | **void** [was 19] | **void** [was 56] |
| 20 s declared, the 9 angle calls of 24 Sep | 3.4 s mean | **void** [was 27] | **void** [was 79] |

**Logged-out images a day at 20 s: void.** The old "13–19" was seconds ÷ charge, and a runs limit
caps a logged-out caller independently of seconds (section 12, R4). No number replaces it. Whether
Studio gives a logged-out visitor a usable number of images a day depends on what the runs limit
counts and over what window, which is unknown. The per-image charge spread still holds: the 7.0 s mean comes from the six calls of
19 September and **includes a cold call** (10 s, the first after a restart); the nine angle calls of
24 September cost 3.4 s each, because the runtime reused the worker on 8 of 9, which is its decision
and not something the app controls.

20 s has now run 15 of 15, one of them cold (section 10). Still one cold sample.

Caveats:
- **Both columns are void** (above). No logged-out generation has been run.
- **Qwen's old "1"** assumed the check admits a request exactly equal to what is left (120 vs 120).
  On the account tier it does not (298 vs 298 was refused, section 3).
- **The "tight" rows are untested.** They assume the declared duration could be cut to just above
  the cold call's GPU-held time (13.5 s for Qwen) without the runtime killing the call. Every
  generation that fails is still billed.

**Can a friend without a Hugging Face account use Studio?**
- **With klein: yes.** A browser on a third-party site is billed to its own network's IP allowance
  (section 12, R1). **How many images a day: unknown.** The old 13–19 is void: a runs limit stopped
  a logged-out caller after its third admitted run of the day (section 12, R4), and whether that
  limit is per day or a short window is not known. Each took 8.5–34 s end to end warm, depending on the uplink that evening (sections 7 and 11).
  **After a restart**, restart to first image was about 100 s (section 5). **After real sleep** it
  can be much worse: the one observed wake sat in `APP_STARTING` for more than 14 minutes and never
  came up (section 8). So "about 100 s if asleep" was a restart figure, not a sleep figure.
- **With Qwen as deployed: no.** One image a day at most, possibly none.

Of the two unmeasured things that could have changed the klein answer, one is now measured: a
browser visitor on a third-party site **is** billed per IP (Chrome 153, one network; section 12).
The IP allowance is not 120 s and its size is unknown. A call with no token has not been seen.

## 7. Where klein's 28 s goes (second cut, 2026-09-19)

The Space was instrumented (`space/app.py`). Hooks in the ZeroGPU runtime time the scheduler call
and the weight move. The GPU function times its own pipeline. A plain handler around it times the
whole server side. On the client, `run.py` records when each queue state is first seen. The
numbers below cover 12 generations on the front photo (the section 8 and 9 runs, plus one cold call).

| Stage | Median | Range | Removable? |
|---|---|---|---|
| Upload of the 930 KB input PNG, and queue join (client start to PROCESSING) | 17.6 s | 15.2–23.9 s | **Mostly.** See below |
| Scheduler round trip (queue for a GPU slice) | 0.12 s | 0.11–5.73 s | No; the 5.73 s was one call |
| Weight move onto the GPU | 1.07 s | 0–2.25 s | No. It is 0 when the runtime reuses the worker (3 of 12), which is its decision |
| Dispatch to the worker, other | 0.74 s | 0.01–1.87 s | No; about 0.01 s when the worker is reused |
| **Generation (pipeline)** | **4.05 s** | 2.93–6.01 s | Only through model, steps or resolution. 2.93–3.01 s on a reused worker |
| Result back to the handler | 0.06 s | 0.06–0.18 s | No |
| **Server side in total** | **6.55 s** | 3.15–12.86 s | |
| FINISHED to image in hand (1.15 MB PNG download, plus client) | 3.4 s | 3.1–9.9 s | Partly |
| **End to end** | **28.0 s** | 21.1–34.0 s | |

**The dominant cost is the upload, and it is this connection.** Raw uploads with curl, outside Python:

| Upload from this machine | Time | Rate |
|---|---|---|
| The 930 KB input PNG, to the Space, 3 runs | 17.9 / 26.7 / 18.8 s | 35–52 KB/s |
| 930 KB of random bytes, to the Space | 14.4 s | 65 KB/s |
| 930 KB of random bytes, to Cloudflare's speed-test endpoint | 15.1 s | 62 KB/s |
| The same input as JPEG q90 (125 KB), to the Space | 2.9 s | 43 KB/s |

This machine's upstream is about 0.5 Mbit/s whatever the destination, so this is not Hugging
Face. Download runs at 706 KB/s: 1.15 MB from Cloudflare took 1.6 s. A visitor on a faster uplink
would lose most of the 17.6 s anyway. **On this link, the input format is the biggest lever:**
- JPEG q90 is 125 KB and WebP q90 is 67 KB, against 930 KB for the PNG.
- That takes the upload from 14–27 s to about 3 s (JPEG, measured) or about 1 s (WebP, pro rata,
  not measured).
- The output as JPEG or WebP (72–125 KB instead of 1.15 MB) would save about 1.5 s of download.

Whether JPEG or WebP input changes the generated image is not tested.

**What cannot be removed from here:** the server side, 3.2 s on a reused worker and about 6.5 s
otherwise. Worker reuse is the runtime's decision. On this link, the floor with small image
formats is roughly 3 s up plus 6.5 s server plus 1–2 s down: **about 11 s**. That is an estimate
from the parts, not a measurement.

**Quota per image, from 12 more charges:** 6–9 s when weights moved (9 calls), and **3 s when the
worker was reused** (3 calls). The mean is 6.0 s. At 6.0 s and klein's 45 s requested duration,
that was "43 free-account images a day" (section 6 used 7.3 s and gave 35). **Both that and the
logged-out figure given here (13) are void** (section 6): derived from seconds, and a runs limit caps
a logged-out caller independently of them.
A failed upload (a client-side "write operation timed out") was charged 0 s.

## 8. Cold start: what it is, and what reduces or hides it

**What it is.** Four restart-to-RUNNING samples without preload: 68.8 s and 59.4 s (klein), 148.3 s
(Qwen). Inside that, the app's own load is 34–45 s of klein's time: `boot_seconds`, which is the
16 GB weight download plus `from_pretrained`, logged by the app. The rest is the platform starting
the container. **The first call after a restart is not slower than a warm one:** 27.4, 33.9 and
32.7 s, against 21–34 s warm. So the whole cold penalty is the container start. Restart to first
image: 100.4 s and 97.5 s.

**Measured on 2026-09-24, after 5 days idle: a wake from real sleep is much worse than a restart.**
Both Spaces had gone to sleep. The first request (a quota probe, which needs no GPU) timed out, and
the Space went from `SLEEPING` to `APP_STARTING`, so **a plain API request does wake a sleeping
Space** — previously assumed, now seen. It then sat in `APP_STARTING` for **more than 14 minutes**
with no log line after "Application Startup", and never reached RUNNING. A redeploy (which also
removed the token endpoint) reached RUNNING 233 s later, including a rebuild, and the app's own
load was 25.7 s.

So the wake-up was abandoned rather than timed: **at least 14 minutes, outcome unknown**, against
59–69 s for a restart. One observation only, and what it was doing is not known: the container
logged nothing, and Hugging Face's own startup timeout is 30 minutes. A visitor arriving at a slept
Space could therefore wait minutes, not the ~100 s that section 5's restart numbers suggest. The
options below were measured against restarts, so they understate the problem this creates.

| Option | Numbers | Status |
|---|---|---|
| `preload_from_hub` (weights baked into the image at build time) | In-app load 34–45 s → **4.7 s**, but restart to RUNNING **101.0 s and 111.5 s**, against 59.4 and 68.8 s without. Build time 86 s → 276 s | **Measured: worse.** Pulling a 16 GB larger image costs more than the download it saves. Reverted |
| Hide it: wake the Space when the page loads, so the start overlaps with the visitor using Mirror | 59–69 s to RUNNING **on a restart**. But the one real wake from sleep ran past 14 minutes and never came up (above) | **Undermined by that observation.** A request does wake a sleeping Space, but if waking can take minutes, a page-load ping cannot hide it: the visitor reaches Studio long before the Space is ready. One observation; it needs a second before this option is written off |
| Keep it from sleeping: any request within 48 h resets the idle timer | The documented timer is 48 h. A request once a day would mean visitors never meet a sleep at all. It uses no GPU quota: a non-GPU endpoint such as `/boot` spends nothing | **Now the main defence**, since hiding a wake-up is unreliable. **Still untested:** neither the ping nor its effect on the timer has been tried. Restarts Hugging Face triggers for its own reasons would still happen, at an unknown rate |
| Smaller weights (an fp8 klein-4B) | The download is most of the 34–45 s in-app load, so a checkpoint half the size should roughly halve that part | Not tested. No fp8 klein-4B was found in the Hub listing (fp8 exists for klein-9B) |
| Paid options (replicas, persistent storage, never-sleep hardware) | — | Excluded: the project constraint is zero cost. Persistent storage is also documented as no longer available |

## 9. Identity spread: klein, same prompt, six seeds

Prompt: `curtains` (unchanged), front photo, seeds 0–5. Seed 0 is from the first cut. Seed 4's first
attempt failed on upload ("write operation timed out", charged 0 s), and it was rerun.

| Seed | 0 | 1 | 2 | 3 | 4 | 5 |
|---|---|---|---|---|---|---|
| Identity | 0.70 | 0.75 | 0.68 | 0.69 | 0.76 | 0.80 |

**The 0.70 was not a one-off.** Mean 0.73, range 0.68–0.80: consistently below buzz and crop fade
(0.86–0.89 in the first cut) and around the level of the developer's own three-quarter views.
Identity rises as the hair gets shorter. The landmarks and cm images in section 10 score
0.77–0.91, and the shortest score highest. That fits hair over the forehead and cheeks lowering the ArcFace
score, rather than the face itself changing, but the score cannot tell those apart. The
developer's eye has to.

## 10. Prompt wording for length (curtains)

### The length scale

**Length is measured on one scale throughout this doc: 0 = eye level, 1.0 = chin.** It is
`(lowest hair row − eye row) / (chin row − eye row)`, where:
- the hair mask comes from the segmentation model Mirror uses (`selfie_multiclass_256x256`,
  category hair);
- the eye row is the mean of the two eye centres from insightface's detector;
- the chin row is the lowest point of insightface's 106-point face contour;
- the lowest hair row is the lowest row with at least 12 hair pixels.

Negative would be above the eyes, and above 1.0 is below the chin. Script: `hair_length.py`.

**Correction (2026-09-19).** The second cut used the detector's face-box bottom as the chin. That
sits 5–8 px above the contour chin in these images, so every length it reported was 0.1–2.6%
too high. All lengths in this doc are now recomputed on the scale above. The second cut's commit
message (`5be510d`) quotes the old values. Old → new:

| | Old | New |
|---|---|---|
| Input photo | 0.24 | 0.23 |
| Original `curtains`, six seeds | 1.05–1.18 | 1.04–1.16 |
| `curtains-landmarks` s0 / s1 | 0.27 / 0.76 | 0.26 / 0.75 |
| `curtains-short-back` s0 / s1 | 0.15 / 0.20 | 0.15 / 0.19 |
| `curtains-cm` s0 / s1 | 0.80 / 0.84 | 0.78 / 0.83 |
| First cut, klein buzz / crop fade / curtains (seed 0) | 0.10 / 0.11 / 1.08 | 0.09 / 0.11 / 1.07 |
| First cut, Qwen buzz / crop fade / curtains (seed 0) | 0.14 / 0.09 / 1.32 | 0.14 / 0.08 / 1.30 |

### Wordings

Rewordings of `curtains` (`run.py` `STYLES`), each followed by the same keep-everything suffix:

| Wording | Prompt |
|---|---|
| original `curtains` | "medium-length curtain hair parted in the middle, falling to his ears" |
| `curtains-landmarks` | "...The fringe ends at his cheekbones, the sides end halfway down his ears, and no hair reaches his jaw." |
| `curtains-cm` | "...about 10 centimetres long on top and 3 centimetres on the sides." |
| `curtains-short-back` (**dropped**) | "...short curtains haircut: middle parting, fringe to his eyebrows, short back and sides with the ears showing." |

**`curtains-short-back` is dropped.** The developer judged seeds 0 and 1 and liked neither:
seed 1 looks like all the hair combed forward. It was not run further. Its two results (length
0.15 / 0.19, identity 0.88 / 0.91) stay recorded here, and it is off the sheet.

**Developer's judgement of seeds 0 and 1:**
- original: seed 1 best; all six close to each other.
- landmarks: seed 1 much better; seed 0 too plain.
- cm: seed 1 best, close to landmarks seed 1 but slightly longer; seed 0 a good shorter curtains.

Seed 1 won in three of the four rows, so the seed is doing much of the work, not only the wording.
That is why the remaining wordings were run on the same six seeds and are judged by their worst
result: a user gets one image and cannot pick the seed.

### Six seeds each, judged by the worst result

Seeds 0–5 on the front photo. landmarks and cm seeds 2–5 were run for this. cm seed 5 failed twice
on upload (a client timeout, charged 0 s); it ran after the client timeout was raised to 120 s.

| Wording | Seed 0 | Seed 1 | Seed 2 | Seed 3 | Seed 4 | Seed 5 | Length spread | Identity range |
|---|---|---|---|---|---|---|---|---|
| original | 1.07 | 1.16 | 1.10 | 1.11 | 1.04 | 1.14 | **1.04–1.16** | 0.68–0.80 |
| landmarks | 0.26 | 0.75 | 0.23 | 0.20 | 0.24 | 0.21 | **0.20–0.75** | 0.77–0.91 |
| cm | 0.78 | 0.83 | 0.88 | 0.22 | 0.83 | 0.82 | **0.22–0.88** | 0.77–0.89 |

**Developer's judgement of the six-seed sheet (2026-09-19). This replaces Claude's earlier flags.**

- **original:** all six are curtains at about jaw length. The only failure is length: longer than
  the asked "to his ears" on every seed.
- **cm: curtains on all 6 seeds.** Seed 3 is curtains, just short. The only failure is length.
- **landmarks:**
  - seed 1 is curtains;
  - seed 5 is short curtains;
  - seeds 0 and 2 are hair combed forward with a slight middle part, so only slightly curtains;
  - seeds 3 and 4 are combed forward, not curtains.

**The length metric and the developer's eye disagreed on two seeds.** Claude's flags, which leaned
on the length numbers, called **cm seed 3** (0.22) and **landmarks seed 5** (0.21) different cuts,
because both sit far below their row's curtains and at about the input's own length (0.23). The
developer's eye says both are curtains, just short. So a low length is not evidence that the style
was lost. The length metric measures length only, and it does not stand in for judging the style.

**By the worst result (on the developer's judgement):**
- **original:** every seed is curtains. The worst is too long (1.16).
- **cm:** every seed is curtains. The worst is too short (0.22, above the earlobe) or too long
  (0.88, below it). Its spread, 0.22–0.88, is much wider than original's 1.04–1.16.
- **landmarks:** 2 of 6 are curtains (1 full, 1 short), 2 slightly, and 2 not at all.
  **Dropped from further runs.** Its results stay recorded here and on the sheet.

### Where the earlobe sits

**The developer's earlobe is at 0.48–0.56 on the length scale** (0 = eye level, 1.0 = chin),
measured on the input photo's clip.

**How the earlobe was located:** by eye. Neither face model marks it: insightface's 106 points and
MediaPipe's face mesh both stop at the face contour and the tragus. For each frame, both ears were
cropped from the 1024 square, enlarged 3x, and ruled every 5 px with labelled rows. The lobe
bottom was read as the lowest row of the lobe, where it meets the jaw line or the background. Each
frame's eye and chin rows come from insightface, as for hair length. Reading error is about
±2 px, which is ±0.007 on the scale.

| Frame | Eye row | Chin row | His right ear (image left) | His left ear (image right) |
|---|---|---|---|---|
| static, frame 0 | 371.2 | 668.7 | 515 → 0.48 | 528 → 0.53 |
| static, frame 45 | 370.0 | 667.6 | 514 → 0.48 | 528 → 0.53 |
| static, frame 90 (the input photo) | 369.0 | 668.2 | 516 → 0.49 | 527 → 0.53 |
| static, frame 135 | 368.0 | 667.3 | 516 → 0.49 | 527 → 0.53 |
| static, frame 179 | 368.1 | 667.2 | 515 → 0.49 | 527 → 0.53 |
| motion, frame 30 | 345.8 | 638.5 | 509 → 0.56 | 501 → 0.53 |

The five static frames are nearly motionless (eye row 368–371), so they are close to repeat
readings. The motion frame is the one different pose, and it moves his right ear from 0.48–0.49 to
0.56. The two ears differ by about 0.04 on the static frames.

### Earlobe-target wording (six seeds)

`curtains-earlobe`: the original wording with only the target moved shorter, "falling to his
ears" → "falling to his earlobes". Same suffix, seeds 0–5.

| Wording | Seed 0 | Seed 1 | Seed 2 | Seed 3 | Seed 4 | Seed 5 | Length spread | Identity range |
|---|---|---|---|---|---|---|---|---|
| original ("to his ears") | 1.07 | 1.16 | 1.10 | 1.11 | 1.04 | 1.14 | 1.04–1.16 | 0.68–0.80 |
| **earlobe ("to his earlobes")** | 1.04 | 1.14 | 1.10 | 1.04 | 1.04 | 1.14 | **1.04–1.14** | 0.69–0.81 |

**Moving the target to the earlobe made no measurable difference.** Aimed at 0.48–0.56, it landed
at 1.04–1.14, twice the target and within the original's spread. On the sheet (Claude's reading,
not yet the developer's), each seed produces nearly the same haircut as the original row's same
seed, and identity per seed moves by at most 0.02. The seed decides the image; this one-word
change to the target barely registers. For reference, `curtains-cm` is the only wording that has
moved length at all (0.22–0.88). On this scale bigger means lower, so cm's five seeds at 0.78–0.88
end **below** the earlobe (0.48–0.56), and seed 3 (0.22) ends above it. None reaches it.

**Run note.** With 79 s of quota left, six calls at 45 s requested each were not certain to fit:
at the worst charge seen (9 s), the sixth would be refused. The declared GPU duration was lowered
from 30 s to 20 s (requested 45 s → 30 s) before the row was started. Charges were 10, 6, 7, 6, 6
and 7 s. The sixth call started with 44 s left, so it **would have been refused at the old
setting**. No call exceeded the tighter limit. This is the first test of a tighter declared
duration (section 6): 6 of 6 at 20 s declared. The klein Space is left at 20 s.

**20 s on a cold call: one sample only.** Changing the setting restarted the container (log:
"Application Startup" at 21:21:32), so earlobe seed 0 was the first call after a restart. It held
the GPU for about 7.8 s: 2.47 s moving weights plus 5.35 s in the function. That is under the
30 s the runtime allows at 20 s declared (20 x 1.5 on `large`). It is one cold call, so treat 20 s
on a cold call as essentially untested. Nothing yet shows how a cold call behaves when queueing or
the weight move is slow; the slowest move seen so far is 2.47 s, and the slowest schedule 5.73 s.

**Developer's judgement of the earlobe row (2026-09-19):** each "earlobes" seed looks the same as
the original's same seed.

**Decision (developer, 2026-09-19): the curtains preset keeps the original wording and is renamed
"Long curtains"**, to match what it produces: measured 1.04–1.16, around chin length. Length
control is left to the v2 sliders. This is a note in this doc only: no UI or code has changed, and
no SPEC decision is amended.

**The scale runs downwards: bigger means lower.** 0 is eye level and 1.0 is the chin, so 0.78 ends
below 0.56. cm's 0.78–0.88 is **below** the earlobe (0.48–0.56), not at it. **No wording tested
reaches the earlobe:**
- original 1.04–1.16 and earlobe 1.04–1.14, both well below it;
- cm 0.78–0.88 on five seeds, below it, and 0.22 on one, above it;
- landmarks 0.20–0.26 on five seeds, above it, and 0.75 on one, below it.
Any earlier line in this doc or its commits that says cm "gets the length right", "hits the asked
length" or lands "at ear length" is wrong. This section's cm entries are corrected, and the second
cut's commit (`5be510d`) and the six-seed commit (`ce9ecad`) contain such claims.

**Wording work on curtains stops here.**

An earlier version of this section said the length metric disagreed with the eye on landmarks
seed 0. On the labelled sheet its sides end near the top of the ear, which is consistent with its
0.26. That statement is withdrawn.

**Images (local only):** `tools/studio-spike/generated/curtains-sheet.jpg`, built by
`sheet.py curtains`. There is one row per wording (original, landmarks, cm, earlobe) and one column per
seed (0–5, the same order in every row), with the input first. Every tile is labelled on the
sheet with its wording and seed, and has its length and identity printed under it.

## 11. Three-angle set (run 2026-09-24): 9 of 9; consistency reopened (2026-09-28)

**Inputs: the developer's frames only.** All three come from one clip (`local-webcam-motion`), so the
lighting, room and camera are the same, and only the angle changes:

| Angle | Input | Frame |
|---|---|---|
| front | `captures/front-motionclip.png` | 30 |
| left three-quarter | `captures/left34.png` | 12 |
| right three-quarter | `captures/right34.png` | 56 |

These are the same two three-quarter frames that produced the 0.67 and 0.73 baselines in section 4
(rescored before the run: 0.6716 and 0.7285, unchanged), so the baselines need no restating.

**Styles:** buzz, crop fade, and the original curtains wording ("Long curtains"). **Seed 0 for every
image,** the same seed across all three angles. **9 generations** (3 angles x 3 styles), run style by
style: buzz on all three angles, then crop fade, then curtains.

### Result: 9 of 9, 31 s of quota

Ran 2026-09-24 at 20 s declared, `run.py angles`, which stops on any failure and checks quota
before each style row. Nothing failed, so the stop rule was never exercised. Charged 13 s for the
first three (one weight move) and 9 s for each later group of three: **31 s for 9 images, 3.4 s
each**, against the 50–63 s expected. The worker was reused on 8 of 9 calls.

**End to end was 8.5–12.8 s**, not the 28–34 s of 19 September. The generation itself was 2.9–4.7 s.
The difference is the upload: the same 930 KB input that took 15–27 s to upload then went up in
about 3 s tonight. Section 7's breakdown was measured on a congested evening; the link, not the
model or the Space, is what changed.

**This is network variation on the developer's uplink, and it is large: the same file, the same
Space and the same model gave 28–34 s and 8.5–12.8 s five days apart.** A visitor's wait cannot be
predicted from these numbers. **The UI should show progress, not a time estimate.** (Recorded here
as a measurement consequence; no UI work is proposed or done.)

| Style | Angle | Length | id(front) | Bar for that angle | id(same angle) |
|---|---|---|---|---|---|
| buzz | front | 0.15 | 0.81 | 0.94 | 0.84 |
| buzz | left 3/4 | 0.07 | 0.61 | 0.67 | 0.80 |
| buzz | right 3/4 | 0.09 | 0.60 | 0.73 | 0.77 |
| crop fade | front | 0.17 | 0.82 | 0.94 | 0.85 |
| crop fade | left 3/4 | 0.61 | 0.62 | 0.67 | 0.86 |
| crop fade | right 3/4 | 0.08 | 0.59 | 0.73 | 0.79 |
| Long curtains | front | 1.10 | 0.70 | 0.94 | 0.72 |
| Long curtains | left 3/4 | 1.07 | 0.49 | 0.67 | 0.71 |
| Long curtains | right 3/4 | 1.13 | 0.50 | 0.73 | 0.66 |

`id(front)` is ArcFace against `captures/front.png`; the bar is what the developer's own real frame
at that angle scores against the same reference. `id(same angle)` is against that angle's own input
frame, where real neighbouring frames reach 0.95–0.98.

**The bars in the table above are not like-for-like, and the comparison they invite is wrong.**
0.94, 0.67 and 0.73 are real frames scored **against the front reference**, while `id(same angle)`
scores a generated image **against a real frame at its own angle**. Comparing the two mixes a
turn-of-the-head penalty into one side only. The instruction to use those bars came from the
developer (2026-09-19, "compare identity for each angle against my real photo from the same
angle... front 0.94, three-quarters 0.67–0.73"); the mismatch is that instruction's, and it was
followed without being caught here. The like-for-like bars are measured below, and the
three-quarter results are restated against them.

**Corrected reading:** with a real same-angle bar, buzz and crop fade are at or above it at both
three-quarters, and only Long curtains falls below. See "Same-angle baselines" next.

**Consistency across the three angles (Claude's reading on the contact sheet, then agreed by the
developer on the same sheet; both REOPENED 2026-09-28: at full size crop fade is not consistent,
section 16):** within
each style the three angles look like the same haircut. Buzz is short and even at all three angles.
Crop fade keeps its faded sides and textured top. Long curtains keeps its middle part and
jaw-length fall, and its darker-than-input colour, at all three angles.

**Length is not comparable across angles.** Crop fade measures 0.61 at the left three-quarter
against 0.17 and 0.08 at the other two, because a turned head puts the back of the hair lower in
frame; the metric takes the lowest hair row wherever it is. The input frames show the same effect:
the same head measures 0.32 at the front, 0.69 at the left three-quarter and 0.76 at the right.
Compare lengths within an angle, not across angles.

**Images (local only):** `tools/studio-spike/generated/angles-sheet.jpg`, built by `sheet.py angles`.
One row per style, one column per angle, the input frames in the top row, and every tile labelled
with its length and both identity scores. The sheet prints the old front-reference bars; read them
with the correction above.

### Same-angle baselines: real photo vs real photo, same angle (2026-09-24)

Measured locally on CPU, no GPU and no quota. Head yaw comes from insightface, so the frames are
matched by angle rather than by eye: the inputs are yaw −51.7° (left three-quarter) and +53.6°
(right three-quarter).

> **These yaws are insightface's. Studio's angle targets are MediaPipe's** (PROGRESS, "Studio UI,
> first build"): MediaPipe reads these same two frames at −45.7° and +43.8°, and the front input
> (`front-motionclip`) at −0.4°. The two instruments differ by 6–10° on a turned head; never mix
> them.

| Baseline | Yaw | Score vs the input frame |
|---|---|---|
| **Same clip, well separated** — motion frames 124 / 126 / 128 vs the right input (frame 56), ~70 frames and a full head turn apart | +61 / +57 / +52 | **0.87 / 0.90 / 0.89** |
| Same clip, left three-quarter | — | **Not available.** The clip turns left once only, so every other left-¾ frame is adjacent to the input |
| **Different clip** — `dark-blonde` frames 41 / 43 / 45 vs the left input | −48 / −52 / −57 | **0.69 / 0.70 / 0.70** |
| **Different clip** — `dark-blonde` frames 140 / 142 / 144 vs the right input | +51 / +55 / +59 | **0.74 / 0.75 / 0.76** |
| For scale: `dark-blonde` frame 0 vs `captures/front.png`, both front | −2 | 0.81 |
| Neighbouring frames (n±1, n±2), same capture | — | 0.95–0.98 |

The different-clip rows are a different day, different lighting **and a different, shorter
haircut**, so they carry a real-world change of appearance as well as the angle. They are the
closest thing available to "another photo of him at this angle". The same-clip row is a cleaner
angle-only baseline but exists for the right side only.

**Three-quarter results restated against these bars:**

| Style | Left ¾ vs its input | Left bar (different clip) | Right ¾ vs its input | Right bars (same clip / different clip) |
|---|---|---|---|---|
| buzz | 0.80 | 0.69–0.70 | 0.77 | 0.87–0.90 / 0.74–0.76 |
| crop fade | 0.86 | 0.69–0.70 | 0.79 | 0.87–0.90 / 0.74–0.76 |
| Long curtains | 0.71 | 0.69–0.70 | 0.66 | 0.87–0.90 / 0.74–0.76 |

- **buzz and crop fade clear the different-clip bar at both three-quarters** (0.77–0.86 against
  0.69–0.76): as recognisable as a real photo of him at that angle taken on another day.
- **They sit below the same-clip right bar** (0.87–0.90), which holds lighting, day and haircut
  fixed and so is the stricter test.
- **Long curtains is at the different-clip bar on the left (0.71 against 0.69–0.70) and below it on
  the right (0.66 against 0.74–0.76).**
- For scale at the front: a real cross-clip front pair scores 0.81, and the generated fronts score
  0.81 (buzz) and 0.85 (crop fade) against their own input. Long curtains scores 0.72.

**REOPENED (2026-09-28): this judgement was made on a small contact sheet**, the kind that hid the
pointy buzz (section 14), and at full size the reporter now sees crop fade's three-quarters swept
over where its front is not (section 16). Read what follows as the record, not as settled.

**Developer's judgement of the sheet (2026-09-24): all three angles look like him, and look like
the same haircut, for all three styles.** Where the scores sit below a bar, his eye says the
identity holds; the score is reading hair over the face, not a changed face. That judgement is on
**one person and one clip**, which is all the consent covers.

**This answers the SPEC §8 open question** "whether Studio consistency across three angles is
acceptable, or needs seed/reference pinning": **acceptable as is, no pinning needed**, on one
person's judgement of one clip. **SPEC §8 was amended to match on 2026-09-24**; SPEC §3's UI caveat
on consistency stands (one person, one clip, one seed).

### The plan as written before the run

Kept for the quota plan and the run rules, which still describe how the run was guarded. Its
identity bars are **superseded** by the same-angle baselines above.

**Quota planned at 20 s declared (30 s requested per call):** expected 9 x 5.5–7.0 s = 50–63 s,
worst case 9 x 10 s = 90 s. **Actual: 31 s.**

**If a call is killed.** At 20 s declared, the runtime allows 30 s on `large` (20 x 1.5). At that
point it shows "GPU task is exceeding its requested duration and might be aborted", and the kill
itself comes from Hugging Face's side and arrives as "GPU task aborted" (`spaces/zero/wrappers.py`).
The longest GPU-held time seen is about 8.3 s, so 30 s leaves roughly 3.6x headroom, but cold calls
at 20 s have one sample. Whether a killed call is billed is not in the source. Failed calls have
been billed (38 s for 7 Qwen OOM calls), so assume a killed call can cost up to its 30 s.
**Rule for the run:**
- On any failure (a killed call, an error, or an upload timeout), stop the plan, record it and
  report. No automatic retry.
- A style row is only started if its three calls fit: at least 3 x 10 s + 30 s = 60 s left.
- A row cut short is reported as incomplete, not filled in later without asking.

**Identity, as planned (superseded).** The plan scored every image against `captures/front.png`
and used the developer's real frames at each angle, scored against that same front reference, as
the bars: front 0.94, left three-quarter 0.67, right three-quarter 0.73. **Those bars are not
like-for-like** (a real three-quarter frame against a front reference carries a head-turn penalty
that a same-angle score does not), and they are replaced by the same-angle baselines above. The
second view the plan added, each output against its own input frame, is the `id(same angle)`
column in the results; its ceiling is real neighbouring frames, 0.95–0.98 (n±1 and n±2,
near-duplicates of the input, so "same capture" rather than an independent photo).

**Consistency across angles** (SPEC §8's open question on three-angle consistency) is judged by eye on a labelled sheet: one
row per style and one column per angle, each output next to its input, with length and both
identity scores printed under each image. Length on three-quarter views uses the same metric, but
the chin and eye points move with the head turn, so lengths are comparable within an angle more
than across angles.

## 12. The logged-out drain test: whose quota it uses

> **FINISHED (2026-09-26, scope change).** The app is now local-only: it calls klein with the
> developer's own token, so the logged-out billing this section measured no longer applies to it.
> Every finding here stands as measured, and applies again if the app is ever hosted. The probe
> Space (`haircut-billing-probe`) has since become the Studio Space, `haircut-studio` (2026-09-26);
> the Cloudflare page is unused.

> **HEADLINE (settled by the developer, 2026-09-26): the limit that bites a logged-out visitor is
> the RUNS limit, not seconds.** In the developer's hand test, 3 burns ran back to back and the 4th
> was refused with **"You have exceeded your ZeroGPU runs limit"**, with seconds still unspent (the
> developer's figure: about 160 s). Together with R4 (24 September), **both days show the same
> count: three admitted runs, then the runs limit.** So:
> - **every per-day image figure derived from seconds is VOID**, not revised;
> - **the seconds allowance is near-irrelevant for a logged-out visitor**: the runs cap bites first;
> - **the drain measured the wrong limit**: it measures seconds.
>
> **Still open, and the developer is testing it by hand: how long until runs become available
> again.** Nothing is built for it. Details: "Hand test, 2026-09-26" below.
>
> **Earlier headline (R4, 2026-09-24), kept as the first sighting:** a logged-out caller hit a RUNS
> limit, not a seconds limit. The
> drain ran **one** burn, and the next two calls were refused with **"You have exceeded your ZeroGPU
> runs limit."** It had 178 s left before that burn (roughly 169–171 s after it, going by R3's 7–9 s
> charges; not read). That was the IP's **third** admitted GPU run of its day: R1's granted check and
> the logged-out Python control's granted check came first. **So a count of runs caps a logged-out
> visitor, not only seconds.** What is counted, and over what window, is unknown. **Every per-day
> image figure in this doc was derived from seconds and is VOID.** The documented "logged out
> 2 min/day" is wrong for an IP-token caller: at least 178 s. **Option B assumed visitors get a
> usable number of images a day; that assumption is now unverified.** Details: "R4 result" below.
>
> The question it left (per day, or a short window?) is now "how long until runs come back"
> (above).

**Short answer: not the developer's account quota.** A logged-out call carries no account, so it
cannot be billed to one. What it is billed to instead is not verified. The pieces:

- **What the runtime bills.** `spaces` charges the identity in the `X-IP-Token` request header, a
  signed token (`client.py`: `TOKEN_HEADER = 'X-IP-Token'`). A request with no token takes a
  separate path, whose refusal is "Space app has reached its GPU limit". The package does not issue
  the token: Hugging Face's front end attaches it before the request reaches the Space.
- **Measured, logged in (2026-09-19).** A CPU-only endpoint (`/quota_identity`, which spends no GPU
  quota) decoded the token on a logged-in script call. The token was present, with fields `ip`,
  `user` (an encrypted value), `uuid` (null), `error` (null) and `exp`. So a logged-in call is tied
  to the user as well as the IP. That matches the refusals so far, which quoted "your free ZeroGPU
  quota".
- **Not measured, logged out.** The Space is private, so a logged-out call is refused before it
  reaches the app: 401, "Repository Not Found". Making it public is part of the drain test, which is
  waiting on the go-ahead.
- **Documented.** Logged out gets 2 min/day and a free account 5 min/day, as separate tiers. For
  logged-out visitors the tier is, by the docs' wording, IP-based ("Falling back to IP-based quotas"
  is the runtime's own message when a token has an error).

**So:** a logged-out drain from this machine should use the logged-out allowance tied to this IP,
separate from the developer's account's 5 minutes. Two things were unverified:
- whether a logged-out *script* call gets an IP token at all. **Answered 2026-09-24: it does**
  (`identity` = `ip`, "R1 and the controls" below);
- whether spending the IP's logged-out allowance affects the account. **Partly answered:** after
  two granted IP-token checks the account still read 267 s, unchanged. That covers two small spends,
  not a drain.

**The documented 2 min/day does not describe an IP-token caller** (R1, below): a 120 s request was
admitted, so that caller had more than 120 s left.

**The token endpoint has been removed** from the klein Space (2026-09-24) at the developer's
instruction. The klein Space is **private today**. SPEC §8's condition is that a consent flow and
retention policy come **before** any public deployment of something that takes face images, and
the `privacy-boundary` skill says the same. Option B is decided
(`docs/studio-privacy-decisions.md`): the Space goes public **last**, after the consent flow is
built and the privacy statement published. Not before.

### Planned: a separate public Space to answer the quota question (not built)

Waiting on the developer's go-ahead. It would be a **second, throwaway ZeroGPU Space that never
accepts an image**, so SPEC §8's bar does not apply to it: there is no face, no upload, nothing to
consent to or retain.

- **No image input anywhere in the app.** Inputs are a number; outputs are text and numbers.
- **`GET`-like identity endpoint, CPU only, no GPU:** returns *only* a classification —
  `"user"`, `"ip"`, or `"none"` — derived from the token's fields. **It never returns, logs or
  stores the token, the IP, or the user value.** That is the whole of its output.
- **One GPU function that holds the GPU for about 6 s** (`time.sleep` on the GPU worker, no model
  loaded), declaring 10 s (15 s requested on `large`). About 6 s matches klein's measured charge, so
  the drain reflects real per-image cost.
- **A quota probe**, as in the klein Space, to read the seconds left without spending them.
- It would host no weights, so cold start should be seconds, not minutes.

**Quota it would use, if the drain is later approved:**
- The identity check: **0 s**, it never reaches a GPU. A *refused* quota check: 0 s. **A granted
  quota check is not free:** the one measured grant cost 2 s (section 3), and two IP-token checks
  were granted on 24 September, cost unmeasured (R1, below).
- A logged-out drain from this machine: it stops when the IP allowance runs out, **whose size is
  unknown** (more than 120 s: R1). The old "about 120 s, roughly 15–20 calls" rested on the
  documented 2 min and does not hold.
- The developer's account: **0 s**, unless a logged-in call is made deliberately to compare. One
  logged-in probe costs 0 s; one logged-in 6 s call would cost about 6 s.
- A free account may host 2 ZeroGPU Spaces. qwen was **paused on 2026-09-24** to make room.
  **Whether a paused Space still counts against the limit is not documented.** The ZeroGPU docs
  state only the limit. The one statement found is from Hugging Face staff in December 2023 ("In the
  future we will probably only count the active ones so you'd only have to pause a ZeroGPU Space
  to get one more", zero-gpu-explorers/README discussion 4), which is an intention, not current
  policy. Unverified until a second ZeroGPU Space is actually created.
- **The account's compute usage page (read by the developer, 2026-09-24)** lists both Spaces with
  ZeroGPU hardware: klein **Active**, qwen **Paused, still ZeroGPU**. Cost $0.00 for both. Pausing
  did not change the hardware type, so **both slots are likely still taken** and a third ZeroGPU
  Space will likely be refused. "Likely": the page shows hardware, not slot accounting.
- **Step 0, run 2026-09-24: a third ZeroGPU Space is refused, and the paused one counts.** Three
  calls, each refused with 402 Payment Required, and nothing changed:
  1. Creating the probe Space on CPU first (to request ZeroGPU as a second step): **"Static Spaces
     are free for everyone, but hosting Gradio and Docker Spaces on free cpu-basic requires a PRO
     subscription."** So **a free account cannot host a Gradio Space on CPU at all.**
  2. Creating it with ZeroGPU in the create call: **"Free users are limited to 2 ZeroGPU Spaces."**
     With klein running and qwen paused, that answers the question: **a paused Space still holds
     its slot.**
  3. The approved fallback, qwen to CPU basic (not deletion): **"Without a PRO subscription, you
     can't downgrade this Space to cpu-basic. Pause it instead to stop hardware charges."** So the
     2023 workaround (move an idle Space to CPU to free its slot) is not open to a free account.

  Afterwards: the probe Space does not exist; klein RUNNING, ZeroGPU, private; qwen PAUSED,
  requested hardware ZeroGPU, private. **On a free account, the only way to free a slot is to
  delete a ZeroGPU Space** (or to reuse one: swap its code).
- **Decided (developer, 2026-09-24): reuse qwen's Space, renamed to `haircut-billing-probe`.**
  Nothing deleted; how to restore qwen is under "Where qwen went" at the end of this doc. Done the
  same day, in this order, all by `tools/billing-probe/deploy.py`:
  1. `reuse`: renamed while paused and private; `GRADIO_ANALYTICS_ENABLED=False` set as a Space
     variable before any probe code reached it (qwen's Space had never had it).
  2. `upload`: the probe's `space/`, including a `requirements.txt` that installs nothing, so the
     qwen dependencies are not built.
  3. `start`: unpaused; **RUNNING after 95.3 s**, still private. Hardware ZeroGPU. Gradio
     **6.28.0**, API prefix `/gradio_api`. Endpoints `identity`, `quota_check`, `burn`; components
     button, JSON and Markdown only, **no image or file input**. It started without torch.
  4. **Telemetry off, checked the same three ways as klein:** the Space variable; `setdefault`
     before `gradio` is imported in the probe's `app.py`; `setdefault` in the local client
     (`control.py`). **[measured]** `/config` reports `analytics_enabled: False`, read with the
     token while private and again **without a token after going public**.
  5. `public`: public, RUNNING. The page's Space address (`delta247-haircut-billing-probe.hf.space`)
     needed no change, because the rename kept the planned name.

  R1 and R2 have since been run, with Python controls: see "R1 and R2, with the Python controls"
  below.

  **Consequence beyond the probe:** the Space that serves Studio under option B also needs one of
  the two slots, and any helper Space (a keep-awake target, say) cannot be a CPU Gradio Space on
  this account. The keep-awake endpoint has to live inside the ZeroGPU Space it keeps awake, as a
  CPU-only function (section 8's `/boot`-style endpoint).

**What it would answer:** whether a logged-out call is billed to an IP allowance, to nothing, or is
refused outright; whether draining the IP allowance touches the account's 5 minutes; and what a
visitor sees when the allowance is gone.

### Built and deployed (2026-09-24), R1 and R2 run, revised for drain-and-count: `tools/billing-probe/`

The plan above, plus a static page on Cloudflare Pages that calls the Space from a browser. That
adds two questions the Python client cannot answer: **whether CORS works from a third-party site**,
and **whether a browser call carries a quota token at all**.

- `space/app.py`: three endpoints, no image input, telemetry off, nothing written or printed per
  request. **Identity** (CPU): `user` / `ip` / `none`, plus the calling origin and the Gradio and
  `spaces` versions. **Quota check**: refused by construction for an account caller; since R1,
  no GPU call at all for an `ip` caller (revised instrument, below). **Burn**: declared 10 s (15 s
  requested), holds ~6 s with no model. On identity `none` neither GPU endpoint calls the GPU.
- `page/`: plain HTML and `fetch` against Gradio's HTTP API, no build, no dependencies. A
  Content-Security-Policy allows connections to the probe Space only; camera and microphone are
  disabled by header. It shows the browser and its version, and keeps its log in the tab (copied
  only on a button press). Identity is called twice, without and with cookies. **Drain** asks
  first, runs only on identity `ip`, and stops at the first refusal, any failure, or a safety
  limit (100 burns since the revision below; it was 40, sized on 120 s).
- `deploy.py`: one command per step. `create` makes the Space **private** and asks for ZeroGPU
  separately, so the slot question is answered before anything is public. `free-slot` switches
  qwen to CPU basic and re-pauses it (never deletes). `public` / `private` flip visibility.
- `control.py`: the same identity and quota calls through the Python client, logged in and
  logged out. The known path, as the control for the browser runs. No burn.

**The quota check was designed to be always refused. R1 broke that for `ip` callers** (below): the
120 s request was granted. The design as written, kept because R1 is read against it:

Section 3 measured that a call is admitted only
when requested < left, and that a request above the per-task maximum is refused with no numbers.
So a check that requests **at least the caller's whole allowance** is refused at every point in a
drain, fresh day included, because what is left never exceeds the allowance. The old probe's 298 s
is wrong in both directions: on the developer's 300 s account it was granted on a fresh day (section
3), and for a 120 s visitor it is far above an allowance whose per-task maximum may itself be about
120 s, in which case every check is refused as "illegal duration" and reads nothing. The Space
therefore picks the request **from the token on the same request**, not from the page:
- `ip`: requests **120 s** (declared 80 s x 1.5), the documented logged-out allowance;
- `user`: requests **300 s** (declared 200 s), the documented free-account allowance;
- `none`: no GPU call.
If the maximum for that caller is below the request, the refusal is "illegal duration" with no
numbers: still refused, but unread. **What would break it:** a caller whose allowance is larger
than documented (PRO, or a more generous logged-out tier than the docs state). The check would then
be admitted. It returns at once (the one granted probe so far cost 2 s), says `GRANTED`, and the
page halts.

**R4 drains the logged-out allowance for the developer's whole home IP** (recorded 2026-09-24,
before any run). Logged-out ZeroGPU quota is tied to the IP, so for 24 hours after R4 **anyone else
on that network** who uses any ZeroGPU Space logged out has what is left of that allowance, possibly
nothing. Logged-in users on the network have their own account quota; whether the account shares
anything with its IP's allowance is one of the things R4 measures.

**Run order, set by the developer:** step 0, stop; upload and public, stop; R1 and R2 only, stop
for his judgement before R3 or R4. **If R1 shows a browser call carries no quota token, that sinks
option B** (a visitor from our site could not be billed for their own quota), and R3 and R4 become
pointless.

**R2's cookie result is for one browser only.** Whether a Hugging Face sign-in carries to a call
from another site depends on the browser's third-party cookie policy, which differs between
browsers and versions. The page prints the browser and version, and R2 is recorded as "this
browser only", naming them.

### R1 and R2, with the Python controls (run 2026-09-24)

**Setup.** The page was deployed by the developer through Cloudflare's dashboard and served from a
`*.workers.dev` address on his Cloudflare account; every call's `origin` field shows that address,
so every call was cross-site. **Browser: Google Chrome 153.0.8010.53, Windows** (the page's
`fullVersionList`). Network: the developer's home connection. Times are NZST.

| # | When | Path | Call | Credentials | Result |
|---|---|---|---|---|---|
| R1 | 22:51 | Chrome, incognito, not signed in | identity | omit | **`ip`**, `token_error` false; 1198 ms; Gradio 6.28.0, `spaces` 0.51.3 |
| R1 | 22:51 | same | identity | include | **fetch failed** ("TypeError: Failed to fetch"), 198 ms |
| R1 | 22:51 | same | quota check | omit | identity `ip`, requested 120 s (declared 80): **GRANTED**. The page halted |
| R2 | 22:52 | Chrome, normal window, signed in to Hugging Face | identity | omit | **`ip`**, `token_error` false; 1080 ms |
| R2 | 22:52 | same | identity | include | **fetch failed**, 199 ms |
| control | 22:56 | Python client, token | identity | n/a | **`user`** |
| control | 22:56 | Python client, no token | identity | n/a | **`ip`** |
| control | 22:56 | Python client, token | quota check | n/a | refused: **"(300s requested vs. 267s left)"**, tier "free ZeroGPU" |
| control | 22:56 | Python client, no token | quota check | n/a | requested 120 s: **GRANTED** |
| control | 22:56 | Python client, token | quota check | n/a | refused: **"(300s requested vs. 267s left)"**, again |
| check | 22:57 | `curl`, CORS preflight from the page's origin | `OPTIONS` on `/gradio_api/call/identity` | n/a | 200; `access-control-allow-origin` = the page's origin; `allow-methods: POST`; `allow-headers: content-type`; **no `access-control-allow-credentials`** |

**What the controls rule out.**
- **A broken endpoint.** `identity` returns `user` with a token and `ip` without, from the same
  machine, so it discriminates. The browser's `ip` is a real reading, not a default.
- **A wrong duration factor.** The logged-in refusal prints "300s requested" for 200 s declared, so
  this Space multiplies by 1.5 as klein does. R1's check really did request 120 s, not 80 s.
- **A browser-only effect.** The logged-out Python call was granted too.
- **Spending from the account.** The account read 267 s before and after both grants: the same
  figure as at the end of the fifth cut. The grants came out of the IP allowance.

**Conclusions (the developer's, 2026-09-24, checked against the controls):**
1. **A browser call from a third-party site carries an IP token, so a visitor is billed to their own
   network.** Option B's assumption holds, **for this origin, this browser (Chrome 153.0.8010.53 on
   Windows) and this network.** Other browsers, networks and countries are untested.
2. **`credentials: include` fails at CORS, so a visitor's Hugging Face sign-in cannot reach the
   Space from our site.** The preflight shows why: the Space (Gradio and Hugging Face's front end,
   not our code) echoes the origin but sends no `Access-Control-Allow-Credentials`, and a browser
   refuses a credentialed response without it. **R2 did not test what it was meant to test.** It
   never got as far as a third-party cookie policy, because the request was refused before any cookie
   could matter. So R2's reading is **"this browser only" (Chrome 153.0.8010.53, Windows), and says
   only that a signed-in visitor using a plain cross-site `fetch` is billed as `ip`.** Everyone
   calling from our site is billed as an IP. Carrying a sign-in would need Hugging Face OAuth, which
   nothing has planned.
3. **The IP allowance is more than 120 s,** so the documented "logged out 2 min/day" does not
   describe an IP-token caller. This follows from the admission rule measured on the account tier
   (admitted only when requested < left). If the IP tier admitted a request equal to what is left,
   it would be "at least 120 s". Its size is **unknown**. Every per-day figure that rested on 120 s
   is marked unknown (sections 5, 6, 7 and this one).

**Granted checks are not free.** Two IP-token quota checks were granted (R1 and the logged-out
control). Their cost was not measured; going by the one measured grant (2 s, section 3), each
probably spent a couple of seconds of the home IP's allowance. The quota check's "0 s" holds only
when it is refused.

### How the probe could read an IP caller's remaining seconds

**Decided (developer, 2026-09-24): drain and count, not search down.** Each granted check spends
about 2 s of the very allowance it is measuring, so a search that can be granted eats what it
measures. Drain-and-count spends only what R4 was always going to spend. The options as they were
put, for the record:

Asking for the documented allowance no longer guarantees a refusal, so the design has to change
before R3 or R4. Measured so far: a request **above the per-task maximum** is refused as "illegal
duration", with no numbers and, as far as the account tier shows, no cost. A request **at or above
what is left, but within the maximum**, is refused with "Ms left". A request **below what is left**
is granted and costs a couple of seconds. The IP tier's maximum and its allowance are both unknown.

- **Search downwards from above the maximum.** Request, say, 600 s, then step down (450, 300,
  240, 180, 150). Each "illegal duration" is a refusal that spends nothing. The first answer that
  is not "illegal" is either a refusal with "Ms left", which is the reading wanted and also bounds the
  maximum, or a grant, which says left is above that request and costs a couple of seconds. It needs
  the request chosen by the caller for this search, not by the Space from the token, so it would be
  a separate, explicitly named endpoint. **It fails when the allowance exceeds the maximum** (as on
  the account tier's fresh day, section 3): then every legal request is below what is left and is
  granted. That case cannot be read without spending.
- **Read it after spending.** Once some of the allowance has gone, left is below the maximum and
  the search above reads it. The drain itself does this: after the first burns, a check at the
  bound the search found is refused with numbers.
- **Count the drain instead of reading it.** Burn until refused and sum what was held. That gives
  the allowance to within the per-call rounding, without any check, but only by spending all of it,
  which is R4's cost for the whole home IP.
- **Read "Try again in".** Every "exceeded" refusal gives the reset time, which dates the IP's first
  spend of the day. It says when, not how much.

### The instrument, revised for drain-and-count (2026-09-24, not yet run)

Everything that rested on 120 s is changed. The Space was re-uploaded (commit `9f7e21be…`, RUNNING
after 122.3 s, `/config` still `analytics_enabled: False`, still no image or file component). The
page needs re-deploying.

- **Space, quota check:** for an `ip` caller it makes **no GPU call** and answers
  `not-attempted-allowance-unknown`. No request can be known to be refused when the allowance is
  unknown, and a granted one spends what is being measured. `ALLOWANCE_S` keeps only `user`
  (300 s), which stays refused by construction for a free account.
- **Page, Burn once:** one burn, nothing else. The quota checks either side of it are gone.
- **Page, Drain:** an identity call first (CPU, free; must be `ip`), then burns only, until the
  runtime refuses. **No quota checks during the drain.** It ends with a `drain-summary` log entry:
  burns run, total GPU time held, wall time, what it stopped on, and **the seconds left read from the
  refused burn** ("(15s requested vs. Ms left)"). The confirm dialog says it spends this network's
  whole allowance for 24 hours, that the size is unknown, and that everyone on the network shares it.
- **Page, safety limit: 100 burns.** It is a safety limit with a stated reason, not an estimate of
  the allowance. 100 burns hold about 600 s of GPU, twice the largest free allowance Hugging Face
  documents (a free account's 300 s), and take about 15 minutes. Reaching it means the calls are
  billed to something far more generous than any free tier, or somewhere unexpected; either way the
  page halts rather than keep spending.

**What the drain can and cannot make exact** (first version, superseded by the next subsection).
The allowance is **the sum of what each burn was charged, plus the seconds left at the refusal.**
The per-burn *charge* is not observed on the IP tier by burns alone: the page records the GPU time
held inside the function (~6 s), but the runtime also bills time outside it (on klein, charges ran
3–10 s with worker reuse, sections 5–7). So a drain of plain burns gives a burn count, not seconds.

### Second revision (2026-09-24, not yet run): readings inside the drain, R3, a stop rule

The developer's two changes: **don't assume every burn costs the same** (klein's charges varied
3–10 s with worker reuse), so log the seconds left at every point the drain can read them; and
**stop on any failed or erroring burn**, because a failed call can still be billed. Plus R3, run
**before** R4, not instead of it.

**Where an IP caller's seconds left can be read.** Only in a refusal for asking more than is left,
and a quota check that asks too little is granted and spends. So **the burn itself is now the
reading instrument.** The burn takes a declared duration (10–400 s). The declared duration decides
admission, not the charge (section 6), and the burn holds the GPU ~6 s whatever it declares. A burn
declared high is therefore either:
- **admitted**: an ordinary burn, one the drain was going to spend anyway; or
- **refused for asking more than is left**: the refusal states the seconds left, **for free**; or
- **refused as an illegal duration** (above the per-task maximum): free, no numbers.

This is not the search-down the developer rejected. That one wasted granted checks. Here nothing
spends except burns, and every admitted call is a burn the drain needed.

**The drain, step by step** (`page/probe.js`):
1. Identity (CPU, free); it must be `ip`.
2. **Find the reading rung.** Reading burns declared 400, 300, 200, 160, 120, 100, 80, 60, 40, 20 s
   (600 down to 30 s requested), highest first. Illegal refusals step down, free. The first rung
   that is not illegal is kept.
3. **Each step:** a reading burn at that rung. Admitted: counted as a burn, no reading. Refused
   with seconds left: a reading, then **one ordinary burn** (declared 10 s), then the next step's
   reading brackets it.
4. **End:** when an ordinary burn is refused, its refusal is the final reading.
5. A `drain-summary` records every burn (declared, held, seconds left before and after where known),
   every reading, the per-burn costs of every bracketed burn, the count of burns before the first
   reading, and the wall time.

**What this can and cannot read, plainly:**
- **Readings exist only once the seconds left fall below the reading rung.** Until then reading
  burns are admitted, and **those burns can be counted but not costed individually.** Their total is
  (allowance − first reading), which is unknown unless the allowance is.
- **From the first reading on, every burn is bracketed by two readings**, so its cost is measured in
  the drain itself, burn by burn, on the IP tier, rather than taken from R3's sample.
- **If the IP tier's per-task maximum is at least its allowance**, the first legal rung is refused
  before anything is spent, and **that first reading is the whole allowance, exactly**, with every
  burn after it costed. The summary's `allowance_s_if_read_before_spending` says whether this
  happened.
- **If it is not** (as on the account tier on a fresh day: 298 s requested was granted with 300 s
  left, section 3), the burns before the first reading are only counted. Then the allowance is the
  first reading plus those burns' charges, estimated from the bracketed burns later in the same
  drain. That is an estimate, and it will be labelled one.

**Stop rule.** Any outcome other than `ran`, `refused-exceeded` or (while stepping down the rungs)
`refused-illegal-duration`, or any identity other than `ip`, **stops the drain at once**: an error,
a failed fetch, a Gradio error, a queue timeout, anything unexpected. Nothing more is sent after it,
because a failed call can still be billed. The page halts and asks for the log.

**The safety limit** (100 burns, reason above) is unchanged. A call limit bounds the loop as well:
the rungs plus one reading and one burn per burn allowed.

**Two assumptions this rests on, both tested by R3 before R4:**
- an illegal-duration refusal costs nothing (so the rung search is free);
- a burn declared high but admitted costs the same as an ordinary burn (so admitted reading burns
  are ordinary burns).

**A page bug, found by the developer before R4 (2026-09-24). Nothing was sent or spent.** The
second revision gave `call()` a `data` parameter while the same block still declared its own
`const { event, data }` further down. So every call threw `ReferenceError: Cannot access 'data'
before initialization` before any request left the browser (0 ms). `node --check` had passed it,
because a syntax check does not run the code. Fixed by renaming. The page also mislabelled every
failure as "CORS or network", this one included. It now reports only what it observed:
- `fetch-rejected`: the browser rejected a fetch and gave no response. It says which step (POST or
  result GET) and that the page cannot see the reason.
- `page-error`: an exception in the page's own code, with `request_sent` saying whether anything
  had left the browser.

**`tools/billing-probe/simulate.mjs` now runs the real page against a simulated Space** in node,
with no network, following the measured rules (admitted only when requested < left, illegal above
the maximum, refusals free). Four checks, all passing on the fixed page:
- identity: `ip` without cookies, and `fetch-rejected` with them;
- a drain where the allowance is above the maximum: burns before the first reading are counted
  only, and every later burn is costed with exactly the charge the fake applied;
- a drain where the maximum is at least the allowance: the allowance is read before spending, and
  the costs plus the remainder add up to it;
- a failed burn: the drain stops and halts, and nothing is sent after it.

Pointed at the broken page (`PROBE_JS=...`), it fails at the first identity call. Run it after
any change to the page.

### R3, redefined: calibrate the burn on the account tier (built 2026-09-24, not run)

`python tools/billing-probe/control.py r3`. **Logged in only**, so it spends the developer's account
quota and **never** the network's IP allowance. On the account tier a free reading exists at every
point: a quota check requesting 300 s is always refused for a free account (300 s is legal there:
the logged-in control of 24 September was refused with "300s requested"). Steps, each followed by
a free reading:
1. **Illegal test:** a burn declared 400 s (600 s requested). Expected: refused as illegal. Measures
   whether that costs anything.
2. **Reading-burn test:** a burn declared so that it requests at least the seconds left. Expected:
   refused, stating the same seconds left as the quota check. Validates the burn as a reading
   instrument.
3. **Three ordinary burns** (declared 10 s). Each one's cost, and its GPU time held.
4. **One high-declared burn that is admitted** (declared up to 100 s, requesting less than is
   left). Its cost against the ordinary ones: does the declared duration change the charge?

It does not start with less than 60 s of account quota left, and it has the **same stop rule**: at
the first unexpected outcome it stops. It then takes **one more reading**, which is a refused check
and cannot spend, to measure what the failure cost. Every call and an `r3-summary` go to
`tools/billing-probe/generated/log.jsonl`.

**Cost:** four burns, about 6 s held each plus whatever the runtime bills outside the function.
Estimated **25–40 s of the account's 300 s** (an estimate: this is what R3 measures). The readings
and the two refusals should cost nothing; R3 checks that too.

### R3 result (run 2026-09-24, 23:27:44–23:28:38 NZST): complete, 30 s spent

Run with `control.py r3`, logged in, on the developer's account. No stop. Every reading is a quota
check requesting 300 s, refused, stating the seconds left. **Charges are whole seconds**, read as the
drop between the readings either side.

| Step | Call | Requested | Outcome | GPU held | Handler time | Seconds left after | **Charged** |
|---|---|---|---|---|---|---|---|
| start | reading | 300 s | refused | – | – | 267 | – |
| 1 | burn, declared 400 | 600 s | **refused: illegal duration** | – | 0.05 s | 267 | **0 s** |
| 2 | burn, declared 178 (reading burn) | 267 s | **refused: "267s requested vs. 267s left"** | – | 0.06 s | 267 | **0 s** |
| 3a | ordinary burn, declared 10 | 15 s | ran | 6.00 s | 7.05 s | 260 | **7 s** |
| 3b | ordinary burn, declared 10 | 15 s | ran | 6.01 s | 7.43 s | 253 | **7 s** |
| 3c | ordinary burn, declared 10 | 15 s | ran | 6.01 s | 8.77 s | 244 | **9 s** |
| 4 | burn declared 100, admitted | 150 s | ran | 6.01 s | 12.57 s | 237 | **7 s** |

Handler time is the Space's own clock around the GPU call (scheduling, dispatch, the hold). **Total
spent: 30 s** (267 → 237), inside the 25–40 s estimate. The account resets 24 h after the day's
first GPU call; the refusal said "Try again in 21:37:30" at 23:28:38, so about 21:06 on 25 September.

**What it shows (one run, one sample per test except the ordinary burns):**
- **An illegal-duration refusal costs nothing** (step 1: 0 s). The drain's rung search is free.
- **A burn can read the quota for free.** Step 2 stated exactly what the quota check read (267 s)
  and cost 0 s. It is also a **second observation that a request equal to what is left is refused**
  (267 vs 267; the first was 298 vs 298, section 3).
- **Identical burns are not charged the same: 7, 7 and 9 s for the same ~6.0 s hold.** The runtime
  bills 1–3 s over the hold. So the developer's caution was right: a drain cannot take one burn's
  cost and multiply.
- **Declaring high did not change the charge** (step 4: 7 s, inside the ordinary burns' 7–9 s). But
  its handler time was 12.57 s against 7.05–8.77 s: about 4–5 s more wall time that was **not
  billed**. The likeliest reading is queueing (Hugging Face's docs say shorter declared durations get
  better queue priority), but nothing here separates the scheduler's wait from the rest, so it is
  unexplained. For the drain it means reading burns admitted before the first reading may be slower,
  not dearer.
- **The charge does not follow the handler time either:** 9 s for 8.77 s, but 7 s for 12.57 s. What
  sets the 1–3 s overhead is not measured.

**Both assumptions the drain rests on held** (illegal refusals are free; an admitted high-declared
burn costs what an ordinary burn does), on one sample each. On the account tier, at these numbers,
an ordinary burn is **7–9 s** (mean 7.7 s over three). That is the account tier; R4 costs the IP
tier's burns in the drain itself.

### R4 result (run 2026-09-24, 23:57:35–23:58:03 NZST): stopped by a runs limit after one burn

Page on the `*.workers.dev` origin, **Chrome 153.0.8010.53, Windows**, the developer's home network,
logged out. Times below are NZST (the log's are UTC, 12 h earlier).

| # | When | Call | Requested | Outcome | Seconds left stated | Handler |
|---|---|---|---|---|---|---|
| 2, 4 | 23:57:02, 23:57:35 | identity (omit) | – | `ip`, `token_error` false | – | – |
| 3 | 23:57:02 | identity (include) | – | `fetch-rejected` at the POST (as in R1: CORS) | – | – |
| 5–8 | 23:57:36–38 | reading burns, declared 400 / 300 / 200 / 160 | 600 / 450 / 300 / 240 s | refused: **illegal duration** | – | 0.04–0.05 s |
| 9 | 23:57:38 | reading burn, declared 120 | 180 s | refused: **"(180s requested vs. 178s left). Try again in 22:53:38"**, tier "ZeroGPU" | **178** | 0.04 s |
| 10 | 23:58:02 | ordinary burn, declared 10 | 15 s | **ran**, held 6.01 s | – | **23.43 s** |
| 11 | 23:58:02 | reading burn, declared 120 | 180 s | refused: **"You have exceeded your ZeroGPU runs limit."** | none | 0.04 s |
| 12 | 23:58:03 | ordinary burn, declared 10 | 15 s | refused: **runs limit**, same text | none | 0.05 s |

**What it shows:**
- **A runs limit exists for an IP-token caller, separate from seconds.** Both refusals after the burn
  name runs, not seconds, and give no "Try again in". **[source]** `spaces/zero/client.py`: that text
  is chosen when Hugging Face's scheduler answers with `wait == 0`, instead of the usual "(Ns
  requested vs. Ms left). Try again in …". The package does not say what is counted or over what
  window; the scheduler is Hugging Face's.
- **It tripped on the IP's third admitted run of its day**: R1's granted quota check (10:51 UTC),
  the logged-out Python control's granted check (10:56 UTC), then this burn (11:57 UTC). Two of
  those three held the GPU for almost nothing, so if runs are what is counted, a near-empty run
  counts. Whether the limit is three a day, three per some window, or something else is not known.
- **The IP's day began with R1's granted check.** "Try again in 22:53:38" at 11:57:38 UTC points to
  10:51:16 UTC, which is when R1's quota check was sent. So that grant did spend from the IP, as
  assumed.
- **The logged-out allowance is at least 178 s**, read after the two granted checks had already
  spent something (unmeasured). The documented 2 min/day does not describe this caller.
- **The logged-out per-task maximum is between 180 and 239 s requested** (180 was legal; 240 was
  illegal). That is close to the allowance, as on the account tier (maximum 298–314 s, allowance
  300 s). Not a conclusion, a pattern with one sample.
- **The one burn's handler time was 23.43 s** for a 6.01 s hold, against 7.05–12.57 s on the account
  in R3. Logged-out callers have the lowest queue priority (Hugging Face's docs), which fits, but
  nothing here separates the wait.

**The drain never measured a per-burn cost.** The burn was bracketed on one side only: the reading
after it was refused by the runs limit, which states no seconds. `per_burn_cost_s` is empty.

**Two instrument faults this run exposed** (recorded; not fixed, per the developer):
- **The Space files the runs-limit refusal as `refused-exceeded`** (its parser matches "exceeded
  your"), with no seconds. The drain therefore treated call 12 as its ordinary final refusal and
  wrote `finished: true, stopped_on: "final refusal"`. **It was not**: it was a different limit.
  Until this is fixed, a runs-limit refusal must be read from the `message` field, not `outcome`.
  The fix would be a separate `refused-runs-limit` outcome that stops the drain.
- **`allowance_s_if_read_before_spending: 178` is mislabelled.** It means "before spending *in
  this drain*". The IP had already spent on two granted checks that day, so 178 s is a lower bound
  on the allowance, not the allowance.

**What it would take to get a per-burn cost on the IP tier now.** A burn has to be bracketed by two
readings, and while the runs limit is in force even a reading is refused (call 11), so the question
comes first. Once the runs limit's behaviour is known:
- if it clears after a short window: reading, one burn, wait out the window, reading. Each such
  cycle costs one run and one burn's seconds, and **only holds if nothing else on the network
  spends** in between (the allowance is shared);
- if it is per day: at most two or three bracketed burns a day, one run each, with the reading
  after the last burn coming from the next reading that the runs limit allows, if any;
- either way, R3's account-tier costs (7, 7, 9 s) remain the only per-burn charges measured, and
  they are the account tier's.

### Hand test, 2026-09-26: three runs, then the runs limit (the headline)

Run by the developer by hand from the page, logged out, on the home network. **As reported:**
- **3 burns ran back to back**, with **no refusals before them** that day;
- **the 4th was refused: "You have exceeded your ZeroGPU runs limit"**;
- **seconds were still unspent**: the developer's figure is "about 160 s of the 178 s".

**The log is not yet in this doc.** It was not attached when this was recorded. It is to be added
here, and the times, outcomes and any stated seconds are to be taken from it rather than from this
summary.

**Two things to settle from the log:**
- **Where "about 160 s" comes from.** If a refusal stated it, it is a reading. If it is 178 − 3 × 6 s,
  it is an estimate on two counts:
  - 178 s is not the allowance. It was read on 24 September *after* two runs had spent from that
    IP-day, so it is a lower bound.
  - 6 s is the GPU time held, not what is billed. R3 billed 7–9 s per burn on the account tier.

  Either way the conclusion stands: seconds were left when runs ran out.
- **When the first burn ran.** R4's refusal was at 23:58 NZST on 24 September. Runs were available
  again by the first burn of this test, so that time bounds from above how long the runs limit
  lasts. It is a bound, not a measurement of the window.

**Both days agree: three admitted runs, then the runs limit.**

| Day | Admitted GPU runs before the refusal | Refusals before them | Then |
|---|---|---|---|
| 24 Sep (IP-day from 22:51 NZST) | 3: R1's granted quota check, the Python control's granted check, the drain's one burn | 5 (four illegal durations, one seconds refusal), all before the burn | runs limit |
| 26 Sep (hand test) | 3 burns, back to back | none | runs limit |

The 24 September count includes two granted quota checks that held the GPU for almost nothing. So
**a near-empty admitted run counts as a run.** The limit counts runs, not GPU time.

**Consequences (recorded, not solved):**
- **Every per-day image figure derived from seconds is void, not revised** (sections 5, 6, 7 and
  the skill). No replacement is given.
- **The seconds allowance is near-irrelevant for a logged-out visitor**: the runs cap bites first,
  with most of the seconds unspent.
- **The drain measures seconds, and therefore measured the wrong limit.** Its method (count the
  burns, read the remainder) answers a question that does not decide what a visitor gets.
- **For Studio:** a three-angle set is three generations, so three runs, which is the whole count
  seen on both days. And the allowance belongs to the network, not the person: one visitor's set
  can use up the runs for everyone behind that IP until they come back. How long that takes is
  the open question.

**A wrong theory, recorded so it is not repeated:** that the drain's refused calls had used up the
runs budget. The data does not fit it:
- today's 3 runs came with **no refusals beforehand**;
- on 24 September the refusals (five of them) came in the same burst as the last run and did not
  stop it running.

What does fit both days is **three admitted runs**. Refusals do not appear to count. **Do not carry
the refused-calls explanation forward.**

**Still open, and being tested by hand: how long until runs become available again.** Nothing is
built for it.

**Restart times of the probe Space**, for the record: 95.3 s (first start), 122.3 s and 421.4 s
(after re-uploads). No weights are loaded, so the spread is the platform's.

### A product fact, not a bug: the allowance belongs to the network, not the person

The allowance is **per IP**, so everyone behind one public IP address shares one day's quota.
**Two friends on the same wifi share one day's images.** What that means for Studio (recorded, not
solved):

- **A visitor can arrive with the day already spent** by someone else on their network: a flatmate,
  a colleague, a café's other customers. Their first press can meet "quota exceeded".
- **Shared public IPs are common.** Offices, schools, universities and cafés put many people behind
  one address, and mobile carriers often do the same (carrier-grade NAT), so a phone on mobile data
  may share with strangers. Unmeasured here; it is how those networks are commonly built.
- **Presumably the pool is shared across all ZeroGPU Spaces**, as an account's quota is, so anyone
  on the network using any ZeroGPU Space draws from it. Not measured.
- **The reset time is the network's, not the visitor's**: 24 hours from the IP's first spend of the
  day, which a visitor may not have made.
- **Showing Studio to several people on one network** (in person, on one wifi) runs them all from
  one allowance.
- **The copy has to say this.** A quota-exhausted screen that says "you have used your images" is
  wrong for the visitor who has not. It is the network's allowance, not theirs. Signing in does not
  help from our site (conclusion 2 above).

## 13. What is retained when an image is sent (investigated 2026-09-24)

Written so the retention policy can be drafted from facts rather than assumptions. Every item is
labelled **[source]** (read in the library's code), **[docs]** (Hugging Face's own documentation)
or **[measured]** (observed here). Nothing was generated for this section.

**This section describes the spike Space as it is.** Decided since (2026-09-24, decision 5 in
`docs/studio-privacy-decisions.md`): the Space that serves Studio deletes both the uploaded and the
generated file in the handler, immediately after generation, rather than leaving them to Gradio's
2–3 minute cache pruning. Not built.

**Everything in this doc was measured through the Python `gradio_client`, never a browser.** Every
upload, every end-to-end timing and every file path below came from a script. Real visitors would
use a browser, whose upload path, caching and timing are **unmeasured**. Where browser behaviour
differs, this section says so.

### On the Space

| What | Finding | Source |
|---|---|---|
| The uploaded photo | **Written to the Space's disk** at `<GRADIO_TEMP_DIR or /tmp>/gradio/<hash>/<name>` before the handler runs | **[source]** `gradio/routes.py:2091` (`upload_file` to `app.uploaded_file_dir`, then `move_uploaded_files_to_cache`); the directory is `gradio/utils.py:1666` |
| The uploaded photo, seen | The Space's own reply to an upload was `["/tmp/gradio/76cfcd2b…/front.png"]` — its path on the Space's disk, keeping the original filename | **[measured]** 2026-09-19, a `curl` POST to `/gradio_api/upload` |
| The generated image | **Also written to disk** before it is returned: `<cache>/<hash>/image.png` | **[source]** `gradio/processing_utils.py:191` (`save_pil_to_cache`), cache set at `gradio/blocks.py:155` |
| Our own app | Writes nothing itself: no file-writing call anywhere in it | **[source]** `tools/studio-spike/space/app.py`. Its header comment used to claim nothing was written to disk at all, which was misleading; corrected 2026-09-24 |
| How long they stay | `delete_cache=(60, 120)`: a background task runs every 60 s and deletes files older than 120 s, so **roughly 2–3 minutes on disk**. Both images are covered: the uploaded-file set is in the deletion list | **[source]** `gradio/route_utils.py:1106` and `:1079`; `gradio/blocks.py:1443`. **Not measured** — confirming it would need a generation |
| On restart | "The cache will be deleted entirely when the server restarts" | **[source]** `gradio/blocks.py:1363` |

### On the visitor's machine

| What | Finding | Source |
|---|---|---|
| The Python client (`gradio_client`) | Saves **every downloaded result** to `GRADIO_TEMP_DIR` or `<system temp>/gradio`, and nothing in our code cleans it up | **[source]** `gradio_client/client.py:56, 89, 137, 1487-1509` |
| That cache, on this machine | **40 files, 44 MB** under the developer's local temp directory, dated 19 and 24 September | **[measured]** 2026-09-24 |
| **Who this applies to** | **The developer's own machine only.** That cache exists because the spike drives the Space with the Python client. A visitor using a browser has no such cache: the browser holds the result in the page, plus whatever the user chooses to download. **This is not a visitor-side fact and must not be written into the retention policy as one** | **[measured]** here; browser behaviour is **unmeasured** |
| Sending a file | Makes no extra local copy | **[source]** `gradio_client/utils.py:1344` |

### Hugging Face's side

| What | Finding | Source |
|---|---|---|
| Space disk | "This disk space is ephemeral, meaning its content will be lost if your Space restarts or is stopped." The overview page calls it "50GB of (not persistent) disk space" | **[docs]** https://huggingface.co/docs/hub/spaces-storage and https://huggingface.co/docs/hub/spaces-overview |
| The privacy policy | **Says nothing specific about Spaces.** It covers general logging — "information about your Use of the Services, your session (date, location), your IP address" — and retention only as "as long as necessary to deliver the Services". **Whether request contents to a Space are stored, and for how long, is not stated** | **[docs]** https://huggingface.co/privacy |
| Log retention | The docs describe streaming build and container logs but **never state how long they are kept**. No retention period was found | **[docs]** absence; the logs endpoints are documented at https://huggingface.co/docs/hub/spaces-gpus |
| What the Space's own log holds | **0 of 103 lines** mention a request, an upload or a filename: only model progress bars and the app's startup line | **[measured]** 2026-09-24 |
| Where the Space runs | **In the United States.** For accounts not on a Team or Enterprise plan, "repositories are always stored in the US", and for Spaces "both Spaces's storage and runtime use the chosen region". A personal account has no region to choose, so the runtime is the US default. That last step is an inference from two sentences of the docs, not something the docs state for personal Spaces | **[docs]** https://huggingface.co/docs/hub/storage-regions (read 2026-09-24). Not measured |

### What survives a restart

| What | Finding | Source |
|---|---|---|
| Images | **Nothing.** The file the Space wrote on 19 September returns **403** after the restarts since | **[measured]** 2026-09-24. A 403 proves it is unreachable, not that the bytes were erased |
| The disk generally | Every container start re-downloads all 16 GB of weights, which is the same fact from the other side | **[measured]**, run logs |
| The repo | Persists, but holds only code. **No image has ever been committed** | **[measured]**, `.gitignore` plus the staged-file check before every commit here |

### Gradio telemetry: was on, now off

**[source]** `gradio/analytics.py:31, 42-46`: Gradio posts to `https://api.gradio.app/` unless
`GRADIO_ANALYTICS_ENABLED=False`. It sends version, component and event metadata
(`analytics.py:117-195`) and **error message text** (`analytics.py:263`). No image content, but an
error string can carry a filename or a path.

**[measured]** On 2026-09-24 the Space reported `analytics_enabled: True` — it was on for every run
recorded in this doc.

**Turned off on 2026-09-24**, on the Space (a `GRADIO_ANALYTICS_ENABLED=False` Space variable set by
`deploy.py`, plus an `os.environ.setdefault` before `gradio` is imported in `app.py`) and in the
local client (`run.py`). **[measured]** the Space now reports `analytics_enabled: False`.

**Why:** the `privacy-boundary` skill forbids third-party endpoints in this project, and requires
that no frame goes "to any third-party endpoint not named in the consent copy". `api.gradio.app` is
a third-party endpoint that nothing names, and its error-text payload is the kind of thing that
leaks paths. It was never sending image data, so this is a precaution, not a breach found.

### What this cannot cover

- **Hugging Face's own infrastructure logs** — proxy, CDN, request records — are invisible from
  here, and their retention is undocumented. A retention promise can only cover what the app and
  the Space container do, not what Hugging Face keeps.
- **Deletion timing is from the source, not measured.**
- **Browser behaviour is unmeasured**, as stated at the top of this section.

## 14. Buzz on the front photo, six seeds, through the Studio Space (2026-09-26)

**Why:** the reporter's first close look at a front buzz (in the app) was wrong: "pointy and longer
in the middle, not one length all over; the sides are fine". The angles sheet had been judged at
tile size. Six seeds, same wording (the spike found the seed moves the result more than the
wording does, section 10), so the judgement is on the worst result.

**Run:** `run.py studio Delta247/haircut-studio front buzz 0-5`: the Studio Space (`server/`, the one
the app calls), `captures/front.png`, the app's buzz prompt (identical to `run.py` `STYLES["buzz"]`),
seeds 0-5, 20 s declared. Identity `user`; quota read before the first call and after each call
(all refused, free). **6 of 6 ran. Charged 6, 6, 3, 4, 3, 9 s = 31 s** (251 → 220 s left). End to
end 25.6-39.1 s each (this uplink).

| Seed | 0 | 1 | 2 | 3 | 4 | 5 |
|---|---|---|---|---|---|---|
| Length (0 = eyes, 1.0 = chin) | 0.09 | 0.07 | 0.06 | 0.05 | 0.07 | 0.06 |
| Identity vs the input | 0.859 | 0.824 | 0.800 | 0.848 | 0.858 | 0.849 |

- **The length metric cannot see this fault.** It reads the lowest hair row, so a buzz that is
  longer and pointed on top reads the same as an even one. This is for the eye only.
- **Seed 0 is bit-identical to the first cut's seed 0** (2026-09-19, spike Space): mean absolute
  difference 0.0 over every pixel. Same model, steps, size, prompt, seed and input give the same
  image, so the pipeline is deterministic and the two Spaces agree. That image was judged "matches
  its name" at sheet size on 19 September.
- **The metrics were re-run in a fresh environment** (insightface 2.0, mediapipe 1.0.1,
  opencv 5.0; the originals were no longer installed) and **reproduce the recorded values
  exactly**: front photo length 0.23, first-cut buzz 0.09 / identity 0.8593, crop fade identity
  0.8895.

**Sheet (local only):** `tools/studio-spike/generated/buzz-seeds-sheet.jpg`, built by
`sheet.py buzz-seeds`. Row 1: input, then seeds 0-5 from the Studio Space. Row 2: the first cut's
seed 0, for reference (seeds 1-5 never run there). Every tile labelled with length and identity.

**Reporter (2026-09-26):** the input photo has no point and no rise in the hair, so **the model is
adding it**. The front result first judged wrong was the reporter's own crop in the app, and the
app's framing is fine. **Next: new buzz wordings aimed at even length all over with no height on
top**, proposed, one to be picked, then run on seeds 0-5 on the front photo and judged at full
size.

### Wording B (run 2026-09-26, 22:36-22:41 NZST): 4 of 6, stopped at seed 4

Reporter's pick, edited: "Clip his hair to about 6 millimetres all over, so it lies flat against
his scalp, the same length on the top, the sides and the back." + the usual keep-everything
suffix (`run.py` `STYLES["buzz-b"]`). No style name, no negations; "follows the shape of his head"
dropped by the reporter, as it could tell the model to keep the shape being removed. Same photo,
same Space, seeds 0-5 as the current wording's row.

| Seed | 0 | 1 | 2 | 3 | 4 | 5 |
|---|---|---|---|---|---|---|
| Current wording: length | 0.09 | 0.07 | 0.06 | 0.05 | 0.07 | 0.06 |
| **B: length** | **0.10** | **0.11** | **0.08** | **0.09** | — | — |
| Current wording: identity | 0.859 | 0.824 | 0.800 | 0.848 | 0.858 | 0.849 |
| **B: identity** | **0.867** | **0.822** | **0.800** | **0.854** | — | — |
| B: charged | 6 s | 6 s | 6 s | 3 s | 3 s | not run |

- **Seed 4 ran on the Space and was charged 3 s, but the result's download broke off** ("peer
  closed connection", 783,441 of 1,146,772 bytes). The stop rule halted the run, so **seed 5 did
  not run**. Not refilled without asking (section 11's rule for a row cut short).
- **24 s charged** (220 → 196 s). End to end 35.1-49.3 s for the four that completed (this uplink);
  seed 4's call took 130.2 s before the download failed.
- As before, the length metric reads the lowest hair and cannot see height on top: B's lengths are
  0.01-0.04 longer at the bottom on every seed, which says nothing about the fault being judged.

**Sheet (local only):** `generated/buzz-wording-sheet.jpg` (`sheet.py buzz-wording`): current
wording above, B below, same seed per column, input first, seed 4's cell labelled with what
happened. Full-size images: `generated/haircut-studio/front__buzz__s<n>.png` and
`front__buzz-b__s<n>.png`.

**Reporter's judgement (2026-09-26, full size): both wordings fail the same way, still pointy on
all four seeds.** B is only slightly better: seed 0 best, then 2, 3, 1 worst. Seeds 4 and 5 not
run, by decision (four seeds across two wordings is enough). Buzz's fate is not yet decided.
The reporter also saw a larger forehead on these results: section 15.

**Style testing, decided (2026-09-26): level A.** A new style (or wording) is six seeds on the
front photo, judged by the worst result (as section 10), then the three angles at seed 0 (as
section 11): 9 generations, about 45 s at the ~5 s mean charge (27-90 s at 3-10 s). Each wording
that fails its front row adds 6. Not level B (six seeds at every angle, 18).

## 15. A klein behaviour: the hairline moves back on buzz (recorded 2026-09-26)

**Seen by the reporter, at full size, on the buzz results of section 14:** a noticeably larger
forehead, so the model moves the hairline back despite "Change only the hair". Recorded as a
behaviour of klein, not of the buzz wording: no wording asked for it.

**Measured** (`hairline.py`, local CPU, nothing generated): forehead = (eye row − hairline row) /
(chin row − eye row), the hairline being the median, over the columns between the eye centres, of
the lowest hair pixel above the eyes. Same hair mask and face model as `hair_length.py`.

**The input cannot answer it on its own:** its fringe covers the forehead, so its hairline reads
where the fringe ends (0.449 on `front.png`, 0.461 on `front-motionclip`), and any shorter cut
must show more forehead than that. **The reference is the developer's real hairline**, from his
earlier shorter cut (`dark-blonde`, where it is visible): every 6th frame, the near-frontal ones
(insightface |yaw| ≤ 10°, n = 6) read **0.550-0.571, median 0.552**.

| Result | Forehead | Against the real 0.550-0.571 |
|---|---|---|
| crop fade, seed 0, `front.png` | 0.535 | below |
| crop fade, seed 0, `front-motionclip` | 0.525 | below |
| buzz, seed 0, `front-motionclip` (angles set) | 0.555 | inside |
| buzz, current wording, seeds 0-5, `front.png` | 0.564, 0.609, 0.623, 0.580, 0.601, 0.593 | 1 inside, **5 above** |
| buzz, wording B, seeds 0-3, `front.png` | 0.583, 0.615, 0.636, 0.582 | **4 above** |

- **On buzz it is there:** 9 of the 10 `front.png` buzz results sit above the real range, by up to
  0.065 (0.636 against 0.571), about 20 px at this scale.
- **On crop fade it is not visible:** both results sit *below* the real range. **That does not
  clear klein**, because crop fade's textured top comes forward over the forehead, so a hairline
  moved back would be hidden under it. A cut that exposes the hairline (slick back, among the
  styles wanted) would be the clean test.
- **TO DO WHEN SLICK BACK'S TURN COMES:** run `hairline.py` on its six-seed front row and compare
  against the real 0.550-0.571. Inside the range on the worst seed: the effect is specific to
  very short cuts. Above it: the effect is general to klein, and every style that shows the
  forehead inherits it.
- **Buzz is dropped from v1 on this and section 14's evidence** (ADR 0007).
- **Early read from the textured quiff (section 16): not seen.** Its front is swept up off the
  forehead, so the hairline is exposed, and all six seeds read 0.505-0.539, *below* the real range
  (the measured line checked by eye on full-resolution crops: it sits at the roots). One style,
  six seeds; slick back remains the planned clean test.
- **The forehead measure is not valid on a middle parting.** Long curtains reads 0.645-0.682
  because its parting exposes scalp in exactly the columns measured. Do not read those as a
  hairline.
- **Caveats:** the reference is another day, camera (640x480 phone footage, upscaled) and head
  pitch; the ratio moves with pitch, and pitch was not controlled. Crop fade is n = 2, one seed.
  The `dark-blonde` frames have a dark band across the eyes; the eye row still lands at eye level.
- **Sheet (local only):** `generated/forehead-sheet.jpg` (`hairline.py --crops`): full-resolution
  forehead crops, measured hairline in red and eye row in orange, the real short cut first.

## 16. Textured quiff, wording Q1, six seeds (run 2026-09-26, 23:17-23:23 NZST)

The first of the four new v1 styles (SPEC §8), level A: six seeds on the front photo, judged by
the worst result. Reporter's pick, Q1: "Give him a textured quiff: short tapered sides, and the
hair on top left longer and swept up and back at the front, with a matte, messy texture." + the
keep-everything suffix (`run.py` `STYLES["quiff"]`). Not Q2 (centimetres): that wording gave
curtains its widest spread (section 10), and a quiff is judged on its worst of six.

**6 of 6 ran. Charged 7, 7, 6, 8, 3, 6 s = 37 s** (196 → 159 s). End to end 27.2-31.5 s, except
seed 5 at 116.1 s (not separated: upload or queue).

| Seed | 0 | 1 | 2 | 3 | 4 | 5 |
|---|---|---|---|---|---|---|
| Length (0 = eyes, 1.0 = chin) | 0.11 | 0.14 | 0.10 | 0.10 | 0.14 | 0.10 |
| Identity vs the input | 0.904 | 0.871 | 0.865 | 0.884 | 0.882 | 0.898 |
| Forehead (real 0.550-0.571) | 0.505 | 0.532 | 0.539 | 0.511 | 0.506 | 0.518 |

- **Identity 0.865-0.904** is the highest of any style so far (buzz 0.800-0.859, crop fade 0.890,
  Long curtains 0.68-0.80).
- **Forehead: all six below the real range**, on hairlines checked by eye (section 15).
- **No rise figure.** A rise measure (how high the hair reaches above the eyes) was built and
  checked first against known images, and **it failed**: buzz read 0.839-0.955, Long curtains
  0.940-0.982, overlapping (buzz seeds 2 and 4 read above curtains seed 0). It reads the skull's
  height, which the hair barely changes. It stays in `hairline.py` as `rise`, flagged, and is not
  reported.

**Sheet (local only):** `generated/quiff-sheet.jpg` (`sheet.py quiff`): input first, seeds 0-5, each
labelled with length, identity and forehead. Forehead crops with the measured line:
`generated/forehead-quiff.jpg`.

**Reporter's judgement (2026-09-26, full size): not good enough, all six need redoing.** One
problem, seen on every seed: **it builds height straight up instead of sweeping up and back, and
the front is too even and smooth**, one smooth wall where it should be messier, hair of varied
lengths falling forward in clumps. Worst seed 2, then seed 3 (high in the middle, dropping to the
sides at the front), then seed 1 (swept a different direction to the others, probably the seed).
The hair may also be slightly too long. **Forehead is good**: all six below the real range, which
answers the hairline question for this style whatever the wording becomes.

**A klein behaviour, the same one that sank buzz: it adds height on top.** On buzz it made a point
the input did not have (section 14); here the height is wanted but overdone, and straight up
rather than back. Next: two wordings aimed at a sweep back rather than height, varied messier
front texture, slightly shorter on top.

### Wording W1 (run 2026-09-26, 23:48-23:52 NZST): 6 of 6

Reporter's pick of two (W2, the same without the name "quiff", held back: if W1 still builds
straight up, the name is the suspect and W2 tests it). "Give him a short textured quiff: tapered
sides, and the hair on top brushed back off his forehead with just a little lift at the front,
messy and piecey, with uneven strands falling forward in loose clumps." + the keep-everything
suffix (`run.py` `STYLES["quiff-w1"]`). Against Q1: "up" dropped, lift limited to "a little",
the front described as uneven clumps instead of "matte, messy texture", "short" added.

**6 of 6 ran. Charged 7, 7, 6, 6, 3, 3 s = 32 s** (159 → 127 s). End to end 24.8-30.2 s.

| Seed | 0 | 1 | 2 | 3 | 4 | 5 |
|---|---|---|---|---|---|---|
| Length | 0.09 | 0.15 | 0.09 | 0.10 | 0.13 | 0.09 |
| Identity vs the input | 0.863 | 0.866 | 0.854 | 0.873 | 0.878 | 0.889 |
| Forehead (real 0.550-0.571) | 0.513 | 0.549 | **0.326, not a hairline** | 0.532 | 0.523 | 0.552 |

- **The flagged risk, "brushed back" against "falling forward": partly realised, as long single
  strands, not a fringe.** On seed 2 several long strands hang down the forehead to the brows, and
  its 0.326 is those strands, not the hairline. Seeds 0 and 3 each have one long strand falling
  onto the forehead; the median over the eye-centre columns is not moved by one strand, and their
  lines sit at the roots (checked on `generated/forehead-quiff-w1.jpg`).
- **Forehead elsewhere 0.513-0.552**: seed 5 at the bottom of the real range, the rest below it.
  Still none above.
- Identity 0.854-0.889, against Q1's 0.865-0.904.

**Sheet (local only):** `generated/quiff-wording-sheet.jpg` (`sheet.py quiff-wording`): Q1 above,
W1 below, same seed per column, input first, length, identity and forehead on every tile.

**Reporter's judgement (2026-09-27): W1 is worse than Q1.** The hanging strands are the problem;
there should be no hair hanging down at all, and "uneven strands falling forward in loose clumps"
caused them. **That idea is dropped entirely.** W2 (no name) is not run: W1's failure is the
falling-forward clause, not the name. **Q1 had the right shape and was only too tall and too
long**, so the next wording is Q1 with one change.

### Wording Q1s: Q1 without "left longer" (run 2026-09-27, 00:18-00:21 NZST): 6 of 6

"Give him a textured quiff: short tapered sides, and the hair on top swept up and back at the
front, with a matte, messy texture." + the keep-everything suffix (`run.py`
`STYLES["quiff-q1s"]`). Q1 exactly, "swept up and back" included, with "left longer" removed to
make the top shorter. Not a measurement: the smaller change first, as the centimetre wording
widened curtains' spread across seeds (section 10). If this is not short enough, a measurement is
next.

**6 of 6 ran. Charged 6, 6, 4, 3, 3, 3 s = 25 s** (127 → 102 s; every quota read refused and free,
the day had not reset). End to end 11.1-16.5 s.

| Seed | 0 | 1 | 2 | 3 | 4 | 5 |
|---|---|---|---|---|---|---|
| Q1: length | 0.11 | 0.14 | 0.10 | 0.10 | 0.14 | 0.10 |
| **Q1s: length** | **0.10** | **0.11** | **0.09** | **0.10** | **0.12** | **0.10** |
| Q1: identity | 0.904 | 0.871 | 0.865 | 0.884 | 0.882 | 0.898 |
| **Q1s: identity** | **0.900** | **0.852** | **0.840** | **0.862** | **0.874** | **0.869** |
| Q1: forehead | 0.505 | 0.532 | 0.539 | 0.511 | 0.506 | 0.518 |
| **Q1s: forehead** | **0.517** | **0.543** | **0.550** | **0.519** | **0.512** | **0.539** |

- **No hanging strands on any seed** (checked on `generated/forehead-quiff-q1s.jpg`): the hair
  goes up and back from the roots, and the measured line sits at them on all six.
- **Forehead 0.512-0.550**: seed 2 at the bottom edge of the real range, the rest below. None above.
- **Nothing here measures the height on top**: length reads the lowest hair, and rise failed its
  check. Whether the top is shorter is for the eye.

**Sheet (local only):** `generated/quiff-q1s-sheet.jpg` (`sheet.py quiff-q1s`): Q1 above, Q1s below,
same seed per column, input first.

**Reporter's judgement (2026-09-27, full size): better on both faults.** The top is shorter,
standing straight up is reduced, and the front is less smooth. **Seed 2 fails (an upside-down V)**
and is not good enough to ship. **Seed 4 best, seed 3 next.**

**Decided: the quiff ships at Q1s, pinned to seed 4** (ADR 0008). By the worst-of-six rule it
would not pass; it ships on its best seed, with seed 2 recorded as an accepted failure. The pin
is tied to this exact wording, and seed 4 is unverified at the three-quarter angles (section 11
judged seed 0): verified next.

### The pin on the three-quarter angles (run 2026-09-27, 00:44-00:45 NZST)

Q1s at seed 4 on `left34` and `right34`, the three-angle set's frames (section 11). **2 of 2
ran. Charged 6 s (left) and 3 s (right) = 9 s** (102 → 93 s). End to end 15.0 and 18.3 s.

| Angle | Length (input) | id(same) | Real same-angle bar |
|---|---|---|---|
| front (`front.png`, the judged seed 4) | 0.12 (0.23) | 0.874 | cross-clip front 0.81 |
| left three-quarter | **0.69 (0.69)** | 0.905 | other clip 0.69-0.70 |
| right three-quarter | 0.18 (0.76) | 0.814 | other clip 0.74-0.76; same clip 0.87-0.90 |

- **Identity clears the other-clip bar at both angles**, and on the left is the highest
  three-quarter score recorded (section 11's best left was crop fade's 0.86).
- **The left three-quarter's lowest hair row did not move** (0.69, the same as its input), where
  the right's went from 0.76 to 0.18. Length is not comparable across angles (section 11), but
  within an angle it is: on the left, the lowest hair is where it was before the cut. Whether
  that is uncut hair at the back or side is for the eye.
- The front column is `front.png`; section 11's angle set used `front-motionclip` for its front.

**Sheet (local only):** `generated/quiff-q1s-s4-angles-sheet.jpg` (`sheet.py pinned quiff-q1s 4
...`): inputs above, seed 4 below, each labelled with length, id(same) and the real bar.

**Reporter's judgement (2026-09-28): the pin fails at the angles.** All three look like
different quiffs: the same person, a different haircut. The right three-quarter has hair going
forward with some curling back, which looks wrong and should be one direction; the left is
alright but a bit too straight up and long.

**FINDING: the quiff at seed 4 is not consistent across the three angles** (judged on this
contact sheet, not at full size). That breaks Studio's promise of one haircut seen from three
sides (SPEC §3). *Amended 2026-09-28: this line first said the consistency "held for buzz, crop
fade and Long curtains at seed 0" in section 11. It did not: at full size crop fade is
inconsistent, and buzz was only ever judged on section 11's contact sheet (below).*

**Not comparable with the seed 0 row below:** this row's front is `front.png`, the judged front
from the six-seed run; the seed 0 row's front is `front-motionclip`, section 11's. Across the
two rows the front input changed as well as the seed.

### Which cause: seed 0 on the three angles (run 2026-09-28, 12:27 NZST)

Two candidate causes: **the seed** (seed 4 was picked on the best front, not on the angles; if
seed 0 is consistent, a seed must be picked on angle consistency) or **the style** (a quiff has a
direction the model decides per angle; if seed 0 is inconsistent too, side part and slick back,
which also have a direction, are exposed as well). Q1s at seed 0 on section 11's frames,
`front-motionclip`, `left34`, `right34`; wording unchanged.

**3 of 3 ran. Charged 7, 4, 3 s = 14 s, plus about 2 s for the day's first quota read, which was
granted** (it started the day; the next read said 298 s; 300 → 284 s). End to end 8.6-14.3 s.

| | front | left three-quarter | right three-quarter |
|---|---|---|---|
| Q1s seed 0, id(same) | 0.894 | 0.878 | 0.794 |
| Q1s seed 4, id(same) (front: `front.png`) | 0.874 | 0.905 | 0.814 |
| crop fade seed 0 (section 11, consistent), id(same) | 0.850 | 0.858 | 0.788 |

Identity scores each angle against its own input and says nothing about consistency across
angles; that is for the eye.

**WITHDRAWN (2026-09-28): Claude's reading of this sheet, and the mechanism it proposed.** The
reading was that seed 0 fails in the same pattern as seed 4, so the style and not the seed is the
cause, and it rested on crop fade as a consistent reference, which it is not (below). It also
compared a seed 4 row whose front is a different photo (`front.png`) with a seed 0 row on
`front-motionclip`. The mechanism offered with it was never tested and is withdrawn with it; it
is not a finding and nothing should build on it. No mechanism is proposed for what separates
consistent styles from inconsistent ones.

**Sheet (local only):** `generated/quiff-consistency-sheet.jpg` (`sheet.py consistency`): inputs,
then Q1s seed 0, Q1s seed 4, and crop fade seed 0 as the consistent reference; one row per
condition, one column per angle.

**Reporter's judgement (2026-09-28), which does not match Claude's reading above:**
- **Quiff seed 0:** the left three-quarter is close to the front; **the right three-quarter is
  clearly a different haircut**, smoother and more structured.
- **Crop fade is not consistent either:** left and right are both swept over, while the front is
  short and not swept. **So crop fade does not work as the consistent reference** Claude's
  argument rested on; the argument and its mechanism are withdrawn (above). Seed versus style is
  **not settled** by this run.
- **These quiff verdicts are contact-sheet judgements**, as is the seed 4 one above; the quiff
  has not been judged at full size.

**Consequence: the three-angle judgement of section 11 is reopened.** It was judged on a small
contact sheet (`angles-sheet.jpg`, 360 px tiles), which is the same thing that hid the pointy
buzz (section 14). "All three angles look like him and like the same haircut, for all three
styles" and the SPEC §8 resolution that followed ("acceptable as is, no pinning") are **in
doubt, not settled**. Next: crop fade and Long curtains at seed 0, all three angles, judged at
full size, one angle at a time (existing images, nothing generated): `generated/fullsize-1-
front-motionclip.png`, `fullsize-2-left34.png`, `fullsize-3-right34.png` (`sheet.py fullsize`),
each the input then both styles at 1024 px, lossless, labelled with length and id(same).

**Reporter's judgement at full size (2026-09-28), one angle at a time:**
- **Long curtains: the same haircut across all three angles.** **The first style verified
  consistent at full size** rather than on a contact sheet.
- **Crop fade: inconsistent**, as judged on the quiff sheet: the front short and not swept, both
  three-quarters swept over. **It ships in the app without keeping the three-angle promise.**

**Open question, not an answer: what separates Long curtains from crop fade and the quiff?**
Long curtains has a direction too (a middle parting), so "styles with a direction break across
angles" does not explain it. Unknown. No mechanism is proposed without a way to test it.

**What "consistent" means (reporter, 2026-09-28): would a barber say these three photos show the
same haircut?** Judged by the reporter, at full size, one angle at a time. No numeric threshold:
the rise measure (above) showed what inventing one costs. A contact sheet is not a consistency
judgement.

**What these verdicts rest on:** the spike's three frames from one clip (`front-motionclip`,
`left34`, `right34`), never a set captured in the app; and for Long curtains, one seed (0).

**Date of the section 11 approval, checked against the commits:** the run is `a914f8b`
(2026-09-24 21:14 +1200), the judgement was recorded in `297ef9a` (2026-09-24 21:26 +1200), and
SPEC §8 was marked resolved in `c22b9bf` (2026-09-24 22:29 +1200). **24 September, as the docs
say**; nothing on the 25th.

## 17. Verification of the shipped styles (2026-09-28)

Not new styles: the reporter's order (PROGRESS, "What is next") is to verify what the app offers.
Judged by the barber test (section 16): would a barber say the three photos show the same
haircut, at full size, one angle at a time.

### A three-angle set captured in the app (reporter, 2026-09-28)

The reporter captured front, left ¾ and right ¾ in the app and generated all three styles at the
app's seeds (crop fade 0, Long curtains 0, quiff 4): **9 generations, 31 s** (284 s left after
12:27, 253 s at 13:28 before anything else ran; the app was the only spend in between, so this
is the app set's charge, read across two readings rather than per call). The downloads are
`studio-<angle>-<style>-seed<n>.png`; copies in `generated/app-set-2026-09-28/`, and a
`.gitignore` rule keeps the originals out of git wherever they land.

- **The app downloads the result only, not the captured frame**, so these images have no input
  tile and no id(same). Length only (lowest hair; not comparable across angles):

| | front | left ¾ | right ¾ |
|---|---|---|---|
| crop fade, seed 0 | 0.09 | 0.55 | 0.52 |
| Long curtains, seed 0 | 1.11 | 0.99 | 0.90 |
| textured quiff, seed 4 | 0.09 | 0.66 | 0.61 |

- Framing is the app's own crop (centred on the landmark mean), not the spike's by-eye centre.

**Images (local only):** `generated/fullsize-app-{1-front,2-left,3-right}.png` (`sheet.py
fullsize-app`): one file per angle, the three styles at 1024 px, lossless, each labelled with
style, seed and length.

**Reporter's judgement (2026-09-28, full size, one angle at a time, barber test):**
- **Crop fade: not consistent.** Left and right ¾ are the same haircut; the front differs, **an
  upside-down V spiking up in the middle** where the sides are relatively flat. **The same
  artefact as the quiff's seed 2 on `front.png`** (section 16), so it is a pattern on front
  angles across two styles, not a one-off. (On the spike frames crop fade also failed, differently:
  front short and not swept, both ¾ swept over.)
- **Long curtains: consistent**, roughly the same haircut at all three angles. Holds again, on a
  new capture.
- **Textured quiff: consistent**, the same haircut at all three angles, **but it does not look
  like the quiffs from the spike testing: much more gelled and spiked up.**

### FINDING: the input photo changes the result, and that was never tested (2026-09-28)

**Same wording (Q1s), same seed (4), a different result**: on the spike's frames the quiff at seed
4 was judged the best of six on the front and came out as three different quiffs across the
angles; on the reporter's app capture it is consistent across the angles but a different look,
gelled and spiked. The pipeline is deterministic for a fixed input (section 14), so what changed
is the input photo: the reporter's app capture instead of the spike's frame (the framing, room,
light and hair on the day all come with it; which of those matters is not separated). ADR 0008
wrote this down as a cost of pinning ("a new capture is a new input: the pinned seed does not give
the judged image, only the judged seed"); it is now observed.

**Consequences, recorded (reporter):**
1. **Every wording verdict so far was made on one input photo and may not transfer.** The
   curtains wordings (section 10), buzz (section 14) and the quiff wordings (section 16) were
   each judged on `front.png` alone; the three-angle checks on section 11's frames from one clip.
   A wording or a seed that passes on one photo is not shown to pass on another.
2. **The crop-centre decision qualifies for revisiting.** It was accepted on 2026-09-26 with
   "revisit only if the output looks wrong" (PROGRESS, handoff): the app centres the square on
   the landmark mean, up to 157 px of 1024 off the spike's by-eye centre on a ¾ turn. The output
   now differs from the spike's on the same wording and seed. Framing is one of the things the
   new input changed, not shown to be the cause.

Nothing was changed or generated on this finding (reporter: wait).

### Long curtains on a second seed (run 2026-09-28, 13:28-13:29 NZST): 3 of 3, 12 s

`run.py studio` on section 11's three frames (`front-motionclip`, `left34`, `right34`), seed 1,
the app's Long curtains prompt, Studio Space. **Seed 1 is the reporter's earlier best for the
original curtains wording**: the 19 September judgement of seeds 0 and 1 (section 10) reads
"original: seed 1 best"; the later six-seed judgement named no best. *(Corrected 2026-09-28: this
section and the commit that added it, `89859e0`, first called seed 1 arbitrary.)* Identity `user`
each time; every quota read refused and free. **Charged 6, 3,
3 s = 12 s** (253 → 241 s). End to end 12.1, 8.6, 8.8 s.

Seed 0 is section 11's images from the spike Space; the two Spaces give bit-identical images for
the same input, prompt and seed (section 14), so only the seed differs between the rows.

| | front | left ¾ | right ¾ |
|---|---|---|---|
| seed 0: length / id(same) | 1.10 / 0.72 | 1.07 / 0.71 | 1.13 / 0.66 |
| **seed 1: length / id(same)** | **1.29 / 0.72** | **1.22 / 0.58** | **1.17 / 0.66** |
| real same-angle bar (section 11) | cross-clip front 0.81 | other clip 0.69-0.70 | 0.74-0.76 other clip / 0.87-0.90 same clip |

- **Control:** the seed 0 values, re-measured in the same run, reproduce section 11 exactly.
  Metrics environment: insightface 2.0, mediapipe 1.0.1, opencv 5.0 (as section 14).
- Seed 1's left ¾ id(same) 0.58 is below that angle's other-clip bar; seed 0's 0.71 was at it.
  Identity says nothing about consistency across angles; that is for the eye.
- Seed 1's front length, 1.29, is longer than any of section 10's six seeds (1.04-1.16), but those
  were on `front.png`, a different photo, so the two are not comparable.

**Images (local only):** `generated/fullsize-curtains-seeds-{1-front-motionclip,2-left34,3-right34}.png`
(`sheet.py fullsize-curtains-seeds`): one file per angle, input then seed 0 then seed 1 at 1024 px,
lossless, labelled with length and id(same).

**Reporter's judgement (2026-09-28, full size, barber test): Long curtains holds across the three
angles on seed 1 as well as seed 0.** Seed 1's low left ¾ identity (0.58) did not show as a
different haircut.

**Long curtains is VERIFIED consistent across angles**, no longer resting on one seed: three
full-size judgements (spike frames at seed 0 and at seed 1; the app capture at seed 0), plus the
24 September contact sheet. It is the only v1 style that is.

**Metrics environment, now permanent:** `tools/studio-spike/requirements-metrics.txt` pins the
venv every figure since section 14 was measured in (Python 3.11.9, insightface 2.0, mediapipe
1.0.1, opencv 5.0.0.93), with the model files' sha256 and the control values a new environment
must reproduce. `run.py` runs on the system Python (gradio_client 2.7.1, huggingface_hub 1.21.0).

## 18. Suggested styles for the reporter to look at (run 2026-10-18, 22:32-22:38 NZST)

An aside from the verification work, at the reporter's request: Claude picked twelve styles across
lengths from his front photo (light brown, straight, medium-short, side-swept fringe) and generated
each once. **Exploratory: one seed (0), one photo (`front.png`); not judged as v1 styles, not level
A**, and section 17 found the input photo changes the result. Prompts: `run.py` `STYLES["sug-*"]`.

- **The Studio Space was SLEEPING** (idle since 2026-09-28). A restart reached RUNNING in **48.9 s**
  (the restart range was 59-69 s); not woken by a request, given the 14-minute wake in section 8.
- **12 of 12 ran. Charged 10, 6, 6, 4, 3, 3, 3, 3, 4, 6, 3, 3 s = 54 s** (298 → 244 s), plus about
  2 s for the day's first quota read, granted (300 → 298). End to end 10.4-23.2 s.
- **Metrics environment rebuilt from `requirements-metrics.txt`**: the scratchpad venv had lost its
  `pyvenv.cfg`. The new `tools/studio-spike/.venv-metrics` (gitignored) reproduced every control
  value exactly.

| # | Style | Length | Identity vs input |
|---|---|---|---|
| 1 | short side part | 0.16 | 0.918 |
| 2 | Ivy League | 0.11 | 0.901 |
| 3 | Caesar cut | 0.10 | 0.913 |
| 4 | slick back | 0.10 | 0.858 |
| 5 | pompadour | 0.10 | 0.839 |
| 6 | undercut, long top | 0.10 | 0.897 |
| 7 | curly fringe, low taper | 0.23 | 0.775 |
| 8 | messy medium | 0.91 | 0.796 |
| 9 | modern mullet | 1.07 | 0.905 |
| 10 | mid-length flow | 1.11 | 0.805 |
| 11 | shoulder-length layers | 1.39 | 0.709 |
| 12 | long hair, man bun | 1.00 | 0.831 |

**Images (local only):** `generated/suggestions/` (`sheet.py suggestions`): `00-overview-sheet.jpg`,
input first and every tile labelled, and `01-…` to `12-…` at full 1024 px.

### The model's own pick: one open prompt, eight seeds (run 2026-10-18)

At the reporter's request, klein chose the style itself: "Give him a completely new, stylish
haircut that suits his face, a style very different from his current hair." + the keep-everything
suffix (`run.py` `STYLES["sug-open"]`), no style named, `front.png`, seeds 0-7. **8 of 8 ran.
Charged 7, 3, 3, 7, 6, 3, 3, 3 s = 35 s** (244 → 209 s). End to end 12.0-22.9 s.

| Seed | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 |
|---|---|---|---|---|---|---|---|---|
| Length | 0.11 | 0.13 | 0.09 | 0.09 | 0.13 | 0.09 | 0.16 | 0.09 |
| Identity vs input | 0.834 | 0.840 | 0.749 | 0.838 | 0.846 | 0.853 | 0.846 | 0.826 |

**Claude's reading, not the reporter's judgement: klein suggests one haircut.** All eight are
variations on short faded sides with a dark, textured top swept up into spikes; the seed changes
the details, not the style. Asked to choose, it reaches for height on top, the tendency already
seen on buzz and the quiff (sections 14, 16), and darkens the hair. So an open prompt does not
give a range of suggestions from this model; variety has to be named in the prompt.

**Images (local only):** `generated/suggestions/open/` (`sheet.py suggestions-open`):
`00-open-sheet.jpg`, input first and every tile labelled with seed, length and identity, and
`open-seed0.png` to `open-seed7.png` at full size.

## Not done

Held until the developer asks: the failure-mode inputs (profiles, the 480p shorter cut, simulated
lighting), other seeds for the other styles and angles, and the logged-out drain test, which needs
the separate no-image Space planned in section 12.

Quota left at the end of the fifth cut (2026-09-24): 267 s of 300 s. The day's quota had reset
before this cut; it resets 24 h after the first GPU call of the day (section 3), so no fixed reset
time is recorded here.

**Spaces (updated 2026-09-26).** Both of the free account's ZeroGPU slots are taken:
- `Delta247/haircut-spike-klein`: the spike Space. Private, declares 20 s, no token-reading
  endpoint (removed 2026-09-24). Idle ZeroGPU Spaces cost nothing, and they sleep after 48 h.
- `Delta247/haircut-studio`, **formerly `haircut-billing-probe`, formerly `haircut-spike-qwen`**:
  the Studio Space, `server/` (klein only, no instrumentation). Made **private** before the rename
  (the billing probe had been public), then overwritten on 2026-09-26. Nothing was deleted. See
  "Where qwen went" below. **The billing probe Space no longer exists**, and
  `tools/billing-probe/` scripts target its old name, which Hugging Face resolves to
  `haircut-studio`: do not run them.

**Neither Space is public, and none will be under the local-only scope.** Option B
(`docs/studio-privacy-decisions.md`) is off; if the app is ever hosted, SPEC §8's bar (consent
flow and retention policy before any public deployment of something taking face images) applies
again.

### Where qwen went, and how to restore it

**The slot qwen held is now the Studio Space (2026-09-26).** The chain: `haircut-spike-qwen` was
paused, renamed `haircut-billing-probe` and reused for the billing probe, then made private,
renamed `haircut-studio` and overwritten with `server/` (the clean klein app). Nothing was deleted,
but the repo's head is now the Studio app, and its variables are the Studio's (qwen's `MODEL`,
`GPU_DURATION=60` and `GPU_SIZE=xlarge` were removed at the takeover).

**qwen's restore path is its code in git:** `tools/studio-spike/space/` with `MODEL=qwen`, deployed
by `tools/studio-spike/deploy.py`. For the record only, the Space's history still holds commit
`65fe5cacaec3760b46522b286aec17432c8aac59`, the last qwen commit exactly as it ran (now in
`Delta247/haircut-studio`'s history); the git copy is the one to use.

**Every Qwen result stays in this doc** (sections 1, 2, 5 and 6), and nothing depended on the Space
running.

**To restore it** it needs a ZeroGPU slot, and on this free account both are taken (klein spike and
the Studio Space), so one of those would have to go first. Then:
`python tools/studio-spike/deploy.py Delta247/haircut-spike-qwen qwen 60 xlarge`, which creates the
Space private, sets its variables and uploads `tools/studio-spike/space/`. Expect the full cold
start: every start re-downloads 57.7 GB, and a restart measured 148.3 s to RUNNING (section 5).
