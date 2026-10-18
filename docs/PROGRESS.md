# Progress

Entry point for a reviewer, and the handoff into a new conversation. Updated in the same commit
as any task that changes what works, what is open, or what is next — so `git log -1 --
docs/PROGRESS.md` dates it, and a task whose commit did not touch this file has left it stale.

Read this first, then `CLAUDE.md` for the rules, then `docs/SPEC.md` for the measured
findings and the D1–D12 decisions they support. `docs/decisions/` holds one ADR per
significant call, including the rejected approaches — those are load-bearing and are not
dead weight.

**The one-line state:** Mirror mode works end to end at the camera frame rate. The app is
**local-only** (2026-09-26). Studio's backend is built: the Vite proxy signs calls with the
developer's token (piece 1), and `server/` runs FLUX.2-klein-4B as the private Space
`Delta247/haircut-studio` (piece 2). **The Studio UI is built and has been run against the real
Space by the reporter**, with the three-angle set flow and a seed per style. Styles offered:
crop fade, Long curtains, textured quiff (buzz dropped, ADR 0007). **Studio's promise of one
haircut from three sides is reopened (SPEC §8, 2026-09-28)**: **Long curtains is verified**
(two seeds, spike frames and an app capture); crop fade fails; the quiff fails on the spike
frames and holds on an app capture, looking different. **Finding: the input photo changes the
result**, so every wording verdict so far (one photo each) may not transfer, and the crop-centre
decision qualifies for revisiting. **Waiting on the reporter; no new styles** ("What is next"). Privacy, consent and hosting work is parked (`docs/studio-privacy-decisions.md`);
measurements are in `docs/spikes/studio-generation.md`. Everything in this project is decided by measurement, and the measurement
being wrong has been the most expensive failure mode by a wide margin — hence the traps
section below.

---

## Handoff (2026-09-26; Studio style and angle work since then is under "What is next", to 2026-09-28)

> **SCOPE CHANGE (reporter, 2026-09-26): the app is LOCAL-ONLY, for the developer on his own
> machine.** No hosting, no public Space, no other users.
> - **Parked, out of scope for v1, revisit only if this is ever hosted:** all privacy, consent,
>   retention and deployment work (`docs/studio-privacy-decisions.md`, banner at its top; "What is
>   next" items 4, 6 and 7 below). Nothing deleted; every measured finding stays as recorded.
> - **Option B is off.** The app runs locally and calls klein with the developer's own token, so
>   generations bill **his account's 300 s a day**, not the logged-out runs limit. A browser call
>   through the proxy is now measured to bill the account (piece 1 below). **Whether accounts have
>   a runs limit is unknown**; the account made at least 14 admitted GPU runs on 24 September
>   without meeting one, and it is not being tested (decided, piece 1).
> - **The billing probe is finished.** Its Space slot is now the Studio Space (piece 2). **The
>   Cloudflare page is no longer used.**
> - **Mirror's rule still stands**: no frame leaves the device in Mirror mode. A product claim, not
>   a legal one; the `privacy-boundary` skill's camera-path rules keep applying.
> - **Answered (reporter, 2026-09-26): privacy decision 1 (Studio's separate capture path) and the
>   camera-path grep (checklist item 5) stay LIVE, not parked**, because both protect Mirror's
>   claim, which stands.
>
> **Studio build decisions (reporter, 2026-09-26).** `server/` holds the Studio Space (piece 2);
> `src/studio/` holds the first UI ("Studio UI, first build" below). The pieces, as decided:
> 1. **Token path:** a Vite dev-server proxy adds the token on the Node side; the token lives in
>    `.env.local`, put there by the reporter. **Built 2026-09-26; see "Piece 1" below.**
> 2. **Studio Space:** a clean `server/` Space (klein only, no spike instrumentation) in the
>    billing probe's slot, **overwriting the probe**. qwen's restore path is its code in git
>    (`tools/studio-spike/`), not the Space's history. **Sleep: accept the wait, no keep-awake
>    ping.** **Built 2026-09-26; see "Piece 2" below.**
> 3. **Capture:** a manual capture button, **one angle at a time, with retake.** The landmarker
>    shows the angle; it does not fire the shutter.
> 4. **Styles for v1, for now:** buzz, crop fade, Long curtains. **Superseded 2026-09-26: buzz
>    dropped (ADR 0007); crop fade and Long curtains, plus textured quiff, side part, messy medium
>    and slick back to test** (SPEC §8).
> 5. **One press makes one angle.** A **PNG vs JPEG input comparison** on the reporter's face, same
>    seed and prompt, is approved, to see whether input format changes the result.
> 6. **Results:** each angle's result next to its input, **with a download button.**
> 7. **Mirror releases the camera before Studio opens it. D10 is out of v1.**
> 8. **Tests never call the real Space**; generation is tested against a simulated Space.
> 9. Decision 1 and the camera-path grep stay live (above).
>    (Items 3 and 5 are refined by "Studio UI decisions" below: capture, review and Generate are
>    three separate steps.)
> 10. The reporter deletes the Cloudflare project himself.
>
> **Piece 1, the proxy: BUILT AND ANSWERED (2026-09-26): Studio bills the developer's account.**
> - `vite.config.ts`: `/studio-space/*` on the dev server is proxied to the Studio Space
>   (`STUDIO_SPACE_URL`, default the billing probe until piece 2). The proxy adds
>   `Authorization: Bearer $HF_TOKEN` on the Node side and strips the browser's cookie, origin and
>   referer. `HF_TOKEN` lives in `.env.local` (gitignored by `*.local`) and has no `VITE_` prefix,
>   so it never reaches the page or a build.
> - **Off, with a 503 that says why, in two cases:** no `HF_TOKEN` (so a Studio call can never go
>   out unsigned and silently bill the network's logged-out allowance), and `dev:lan` (it serves the
>   whole LAN, and the proxy spends the account's quota).
> - `tools/studio-proxy/check.mjs` makes the calls from Chromium through the proxy: identity (must
>   be `user` or nothing else is sent), a free reading, **one burn**, a free reading. `--mock` runs
>   it against a local fake Space. **Verified 2026-09-26, no network:** all 8 requests reached the
>   fake Space with the token, cookie / origin / referer stripped; no token gives 503 "HF_TOKEN is
>   not set in .env.local"; `dev:lan` with a token gives 503; the real check with no token exits
>   without sending anything. `tsc` clean, unit tests 73 passed. Camera suite not run (the change
>   adds one route Mirror never uses).
> - **One call cannot answer whether the account has a runs limit.** What is known: the account made
>   at least 14 admitted runs on 24 September without meeting one.
> - **Decided (reporter, 2026-09-26): no runs-limit test on the account.** 14 admitted runs on
>   24 September with no limit is enough for local use; revisit only if one is hit.
> - **Signed-in check run 2026-09-26, 09:36:57 NZST: stopped at step 2, the burn did not run.**
>   - **identity = `user`** through the browser and the proxy: the token reaches the Space as a user
>     token.
>   - **The first reading (300 s requested) was GRANTED**, not refused. It was the account's first
>     GPU call of a new day, and the same happened on 24 September's fresh day (298 s granted).
>     Either the fresh-day allowance exceeds 300 s or a fresh day is admitted differently; not
>     known (spike doc section 3). Its cost was not read. The check's stop rule halted it, so
>     **there is no before-reading and no charged figure yet.** Now that the day has started, a
>     re-run's first reading should be refused and state the seconds left; not re-run without the
>     reporter's say-so.
>   - **Rule fixed (reporter, 2026-09-26):** a granted reading is the pattern on a day's first call,
>     not an anomaly, so `check.mjs` now logs it (~2 s, cost not read) and reads again; only two
>     grants in a row stop it.
>   - **Re-run 2026-09-26, 09:38:53 NZST, complete:** identity **`user`**; reading before **299 s**
>     (refused, "free ZeroGPU"); one burn ran, held 6.00 s, handler 7.16 s; reading after
>     **292 s**. **The burn was charged 7 s**, inside R3's 7-9 s. The first run's fresh-day grant
>     started the day ("Try again in" dates it) and, if the day began at 300 s, cost 1 s.
> - **PIECE 1's ANSWER: a browser call through the proxy reaches the Space as the developer's
>   signed-in token, so Studio bills his account.** Identity `user`, the refusals name "free
>   ZeroGPU", and the account's seconds dropped by exactly the one burn's charge.
> - **Note for Studio: an account quota "check" is not free on the day's first call.** A request at
>   the whole allowance is granted then (twice seen, 1-2 s each). After the first spend of the day
>   a check is refused and free.
>
> **Piece 2, the Studio Space: BUILT AND CHECKED (2026-09-26).**
> - **`server/`** is the spike's klein app without its instrumentation: no hooks into the ZeroGPU
>   runtime, no timing report, klein only (`FLUX.2-klein-4B`, 4 steps, 1024 px, 20 s declared, seed
>   as a parameter; steps and size fixed at the values every spike measurement used). It keeps two
>   CPU endpoints Studio needs: `identity` and `quota_check` (which now reports a runs-limit refusal
>   as its own outcome, the fix the billing probe lacked). Telemetry off: `setdefault` in `app.py`
>   and a Space variable. `server/deploy.py` deploys it, one step per command.
> - **It took the billing probe's slot:** the probe was made **private first** (it was public and
>   this Space takes photos), renamed **`Delta247/haircut-studio`**, qwen's stale variables removed,
>   and `server/` uploaded over it. Nothing deleted. **The billing probe Space no longer exists**;
>   `tools/billing-probe/` stays in git as the record, and its scripts point at a Space that is gone.
>   qwen's restore path is `tools/studio-spike/` in git (spike doc, "Where qwen went").
> - **Start:** RUNNING **79.1 s** after the upload finished (build plus klein's 16 GB weights).
>   `/config`: `analytics_enabled: False`, Gradio 6.28.0, endpoints `generate`, `identity`,
>   `quota_check`.
> - **The proxy now points at `haircut-studio`** (`vite.config.ts` default). `check.mjs`'s GPU step
>   is now a real `generate`: a synthetic mid-grey 1024 x 1024 PNG (no face, nothing personal) is
>   uploaded through the proxy, and the result is fetched back through the proxy. The mock run
>   covers the new path: 10 of 10 requests carried the token, browser headers stripped.
> - **Check run 2026-09-26, 09:47 NZST, the Space's first generation since it started:**
>   - **identity `user`**: it still reaches the Space as the developer's token;
>   - reading before **292 s**, reading after **286 s**: **the first real call was charged 6 s**;
>   - `generate` took **7.6 s** end to end from the browser (24.7 KB upload); the 912 KB PNG result
>     came back through the proxy in 3.3 s.
>   - Caveats: one call; a grey input, not a face (content should not change the pipeline's cost,
>     but a face has not been timed through this path); and with the instrumentation gone, whether
>     this first call moved the weights onto the GPU is not visible. The spike's first calls after a
>     start were charged 6-10 s (sections 5, 7, 10), so 6 s sits at the low end.
> - **Both ZeroGPU slots are now taken:** `Delta247/haircut-spike-klein` (the spike, private) and
>   `Delta247/haircut-studio` (the Studio Space, private). A free account has two, a paused Space
>   still holds its slot, and a free account cannot move a Space to CPU (SPEC §6). **Any new Space
>   (a test Space, qwen back) means deleting or overwriting one of these first.**
> - **`tools/billing-probe/` scripts point at a Space that no longer exists**
>   (`Delta247/haircut-billing-probe`, now `haircut-studio`). They are kept in git as the record of
>   R1-R4 and R3. **Do not run them.** Hugging Face's API follows a renamed repo (the old qwen name
>   resolved to the renamed Space when checked on 2026-09-24), so `tools/billing-probe/deploy.py`
>   run on the old name would act on `haircut-studio`: `deploy.py public` could make the Studio
>   Space, which takes photos, public.
> - Studio UI (pieces 3-7): first build done, below.
>
> **Studio UI decisions (reporter, 2026-09-26), for pieces 3-7. Built (first build below).**
> - **Tabs** between Mirror and Studio. Mirror releases the camera before Studio opens its own;
>   **returning to Mirror restarts the camera automatically.**
> - **Capture → review → a separate Generate press.** Retake is free; a misjudged angle costs no
>   quota. **Style is picked after capture**, so one frame can be generated again in another style
>   without recapturing.
> - **Angle targets (decided 2026-09-26, after the calibration below): front −0.4°, left ¾
>   −45.7°, right ¾ +43.8°, all ±10°. These are MEDIAPIPE values**, read by Studio's own
>   landmarker on the spike's judged three-angle frames (front-motionclip, left34, right34).
>   **insightface reads the same ¾ frames 6-10° further round (−51.7°, +53.6°), so the two
>   instruments must never be mixed.** (The targets were first set as insightface numbers, 0° /
>   −51.7° / +53.6°, and replaced.) "Left" is the user's own left, matching the spike's frames.
>   **The current yaw is shown; capture is never automatic.**
> - **Preview mirrored; each result shown unmirrored beside its unmirrored input**, with a
>   download button.
> - **PNG input for now.** The PNG vs JPEG comparison is the first real use of the UI.
>   **It has not run (checked 2026-09-28):** the app encodes PNG only (`src/studio/crop.ts`), and
>   every generation in the spike log (81 records with an input) used a PNG capture.
> - **SPEC §3's "consistency across angles is imperfect" caveat is shown in the UI.**
> - **Cold start: a visible timeout, then say the Space is probably asleep and to open it on
>   Hugging Face.** No second proxy route.
> - **Approved defaults:** a full-height square crop centred on the face, sent at 1024 (the spike's
>   judged inputs; `server/app.py` squashes a non-square frame); the spike's prompts copied verbatim
>   into `src/studio/` (`run.py` `STYLES` + `KEEP`, "Long curtains" = `curtains`); **seed 0** for
>   every image (**superseded 2026-09-27: each style carries its own seed, the quiff 4; ADR
>   0008**); `identity` once per session and nothing sent unless it is `user`; `quota_check`
>   only after a generation (it is not free on the day's first call); plain `/gradio_api/call/*`
>   with `fetch`, no `@gradio/client`, so no queue position; each refusal (quota, runs limit, GPU
>   aborted, upload failure, proxy 503) its own state; results in page memory keyed by frame +
>   style + seed, download as the returned PNG; tests against a mock Space (as `check.mjs --mock`)
>   with a synthetic or developer-only camera fixture.
> - The `gpu-budget` skill was rewritten for this local, account-tier case on 2026-09-26; its
>   hosted-visitor findings are a closing section pointing at spike doc section 12.
>
> **Studio UI, first build (2026-09-26): BUILT, tested against a mock Space, and since run
> against the real Space by the reporter** ("What is next"). The smallest thing end to end, in
> `src/studio/`:
> - **Tabs** (`App.tsx`): only one view is mounted; Mirror's teardown releases the camera before
>   Studio opens its own, and returning to Mirror starts it without the button (`MirrorView`
>   `autoStart`; the first visit still waits for "Turn on camera").
> - **Capture with yaw guidance** (`useStudioCamera.ts`, `landmarker.ts`, `yaw.ts`): Studio's own
>   stream, video element, MediaPipe landmarker (with the transformation matrix) and capture
>   canvas; yaw at ~10 Hz against the chosen angle's target; a dashed box on the mirrored preview
>   shows the square the shutter takes. Capture is a button, never automatic.
> - **Review and retake**: the capture is shown unmirrored, as sent, with its yaw and on/off
>   target. **Style is picked after capture**; **Generate** is its own press.
> - **One Generate press** (`session.ts`, `space.ts`): `identity` once per session (nothing sent
>   unless `user`), upload the 1024 PNG, `generate` at seed 0 with the spike's prompt, fetch the
>   result through the proxy, then `quota_check` (after, never before). Plain `/gradio_api/call/*`,
>   no `@gradio/client`. Results in page memory keyed by photo + style + seed; a repeat is shown
>   from memory with no call.
> - **Result beside its input, both unmirrored, with Download** (`studio-<angle>-<style>-seed0.png`),
>   plus a session list. The "consistency is imperfect" caveat is on the page.
> - **States**: working (stage + elapsed + "gives up at"), proxy off, Space HTTP error, network,
>   **timeout → "probably asleep", with a link to the Space on Hugging Face**, not the account,
>   quota (seconds left and reset from the refusal), runs limit, GPU aborted, unsigned, failed with
>   no reason. A chosen "Try again" only where a retry can help; nothing retries on its own.
> - **The error texts were read in source, not assumed**: Gradio 6.28.0's `/call` stream sends a
>   gr.Error as `{"error": message, "title": ...}` and any other exception as `{"error": null}`;
>   `spaces` 0.51.3 raises every ZeroGPU refusal as a gr.Error.
>
> **Measured on the spike's own frames** (`tests/studio/yawCalibration.spec.ts`, MediaPipe,
> nothing sent). **Both findings decided by the reporter, 2026-09-26.**
>
> | Frame | insightface yaw (spike) | MediaPipe yaw | face centre vs the spike's head centre |
> |---|---|---|---|
> | front | — | +0.3 | −2 px of 1024 |
> | front-motionclip | — | −0.4 | +28 px |
> | left34 | **−51.7** | **−45.7** | **−108 px** |
> | right34 | **+53.6** | **+43.8** | **+157 px** |
> | profile-left / right | — | −57.5 / +72.9 | −165 / +165 px |
>
> 1. **Yaw targets: DECIDED, MediaPipe values.** MediaPipe reads the judged ¾ frames 6.0° and
>    9.8° lower than insightface, so the insightface targets would have steered the user further
>    round than the judged frames (the right one's own frame sat 0.2° inside the window). **Now
>    front −0.4° (front-motionclip; the first cut's `front.png` reads +0.3°), left −45.7°, right
>    +43.8°, ±10°.** Never compare an insightface number with these.
> 2. **Crop centre: ACCEPTED, not corrected.** The crop centres on the landmark mean, which is
>    **108 px (left ¾) and 157 px (right ¾) of 1024** off the spike's head centre on a turned head,
>    **−2 / +28 px** facing the camera: a ¾ capture is framed up to ~15% off the judged inputs.
>    The spike's centre was placed by eye, so correcting to it would match a guess with code.
>    **Revisit only if the output looks wrong.** **That condition is now met (2026-09-28):** the
>    same wording and seed gave a different quiff on an app capture than on the spike's frame
>    ("What is next", FINDING). Framing is one thing the new input changed, not shown to be the
>    cause. Not revisited yet.
> - The sign was measured, not chosen: MediaPipe's raw angle is negative on the left ¾, as
>   insightface's is (`YAW_SIGN` = +1).
> - On `dark-blonde` (the developer's clip) the guidance found a face in 19 of 20 samples over 2 s,
>   yaw −54.6 to +50.4 as the head turns.
> - **Capture speed (found by the mock suite going intermittently red, 2026-09-26):** with the
>   landmarker running at 10 Hz beside the PNG encode, Capture → review took **1.4-1.6 s, and
>   7.9-8.6 s in 2 of 6**. The guidance loop now pauses while the shutter encodes: **median ~180 ms
>   (146-212 ms in 9 of 12), still 1.4-2.2 s in 3 of 12**. Why those three are slow is not measured
>   (a guess, untested: the landmarker's own GPU start-up overlapping the first capture). A capture
>   that fails or finds no frame now says so on the page instead of doing nothing.
> - **The 150 s generation timeout is a CHOSEN value**, not measured: a restart measured ~100 s to
>   the first image, one real wake never came up in 14 minutes.
> - `src/colour/measure.ts`'s comment no longer calls `insufficient` the D10 hand-off (D10 is out of
>   v1). **The same stale claim is in `src/pipeline/colourSampler.ts` (`MIN_USABLE_SAMPLES`), left
>   alone**: it is under `src/pipeline/`, where any change is meant to run the full fixture set.
>
> **Tests.** `npm run test:studio` (new config; the standing camera suite is untouched): the mock
> Space (`tests/studio/mockSpace.mjs`) behind the app's real proxy; `serve.mjs` refuses to start
> unless a request through the proxy reaches the mock. **9 passed**: camera handover both ways (no
> Mirror track live when Studio asks for the camera, and none of Studio's when Mirror asks back);
> capture and retake send nothing; one press = identity 1, upload 1, generate 1, file 1,
> quota_check 1, every request signed and stripped of browser headers, result bytes = uploaded
> bytes, download named; a repeat sends nothing; a second style is one more generate with no second
> identity; quota / runs / aborted / no-reason refusals shown and not retried, with no quota read;
> a chosen retry works; the timeout says "probably asleep" and links the Space. Unit tests **86**
> (13 new).
>
> **Mirror fast gate (the change touches `App.tsx` and `MirrorView`): 6/6 fixtures, 79 passed,
> 5 skipped, 11.3 min. The fixed gate read 25.5 fps**, above 24 but below the 29.1-30.2 of the
> last four runs, with every stage up together (inference 18.7 ms against ~13.6, landmarks 7.0
> against ~3.1, React commits 179 ms/s against ~88). **The control says the machine, not the
> change**: the fixed gate alone, alternating, unmodified HEAD **26.6 / 26.6 fps** (inference 18.7 /
> 18.3 ms) against this change **26.0 / 27.3 fps** (18.7 / 18.5 ms), React commits 168-181 ms/s on
> both. The machine was in a slower state that day than in earlier sessions; if it persists, the
> frame budget has the numbers. (A first gate run was discarded: a stray `find /` of mine was using
> the CPU during it, fixed gate 19.6 fps.)
>
> **SPEC amended (2026-09-26, approved):** §6 frontend host is local only (the Vite dev server);
> §6 Studio backend is a private Space called with the developer's token through the proxy,
> billing his account; §6 quota note says v1 uses the account tier, with the logged-out findings
> relevant only if hosted; §8's privacy item is parked. **Later the same day:** §3's multi-angle
> bullet is manual capture, one angle per press, with the yaw targets above; **D10 is out of v1**;
> §8's preset-library item records v1's three styles and that no `style-catalog` skill exists.
> Also that day: CLAUDE.md hard rule 3 now states the account's 300 s, and the `privacy-boundary`
> skill's Studio requirements carry a parked note matching `server/app.py` (no in-handler delete).

Two threads: the colour work, closed on 2026-09-19, and the Studio spike and privacy work,
2026-09-19 to 2026-09-26. Studio is the more recent.

### Colour work: closed (2026-09-19)

**The colour work is closed. UI design work is starting, so preset values are FROZEN: do not
change any preset value unless the reporter says otherwise.**

**All eight presets are judged by eye and accepted. There is no open preset work.** The current
ladder is **ADR 0006** (`docs/decisions/0006-blonde-ladder-chosen-by-eye-against-the-checks.md`):

| Preset | Envelope (floor-high) | Width | Set by |
|---|---|---|---|
| jet | 0.15632-0.41 | 0.2537 | §4.9 display bound, raw-space inputs |
| darkbrown | 0.17834-0.49 | 0.3117 | §4.9 display bound, raw-space inputs |
| chestnut | 0.216-0.57 | 0.354 | anchor |
| auburn | 0.246-0.60 | 0.354 | anchor |
| darkblonde | 0.274-0.628 | 0.354 | anchor; level by eye (ADR 0006) |
| blonde | 0.356-0.71 | 0.354 | anchor; level by eye (ADR 0006) |
| platinum | 0.436-0.79 | 0.354 | anchor |
| silver | 0.5284-0.74 | 0.2116 | perceptual exemption, width follows the anchor |

Anchor 0.354 is the smoothed raw span (SPEC §8 step 3). Values no measurement sets are listed in
SPEC §8 as known unanchored debt and held as approved.

**ADR 0006's accepted exceptions** (`tests/ramp.test.ts`, the lightening promise by recorded
shade, thresholds 13 / 7 codes unchanged): blonde on black −5 codes, on brown +8 (≥ 13 needed),
16 codes darker on the `blonde` fixture (≤ 7 allowed), and peak ramp chroma 0.04985 (> 0.05
needed). Each is an `it.fails` on the unchanged threshold plus a pin on the exact number, so it
goes red if the cell ever passes or its number drifts. Dark blonde reads −28 / −11 on black /
brown (not asserted). Revisiting the decision means deleting those entries, not moving a
threshold.

**Open items, none scheduled:**

1. **Window/lift, deferred.** The ramp maps each head's own window onto the envelope, so the same
   preset reads much brighter on some heads than others: blonde (0.506, since removed) lifted the
   reporter's static clip 0.20-0.27 and `thick-straight-dark` 0.13-0.14; the reporter's window
   (0.249) sits below `long-brown`'s (0.316) despite lighter hair. Level is not anchorable across
   heads (SPEC §4.8). No fix proposed.
2. **MediaPipe slowdown in long sessions.** Over a five-minute soak the landmarker went 4.0 ->
   19.9ms per frame and GPU inference 15.6 -> 30.5ms, dropping minutes 4-5 to 24fps (minimum
   15.0); reduce, readback and our own passes held flat. Not acted on.
3. **Still-head per-side lighting split.** On the static local clip the two halves of the head sit
   29% of window width apart with the window steady (SPEC §4.10). Not explained.
4. **Window tracking (`RANGE_SMOOTHING` lag), parked.** Measured (SPEC §4.10); the episodes it
   causes are the accepted black patches.
5. **Canvas backing-store fix.** The backing store is sized from the video rather than displayed
   size x `devicePixelRatio`. Scoped in SPEC §8, not started, independent of the colour work.

### Studio: spike and privacy (2026-09-19 to 2026-09-24)

*History, kept as recorded. Superseded by the 2026-09-26 handoff above where they differ: option B
is off (local-only), all privacy, consent, retention and deployment work is parked, and the daily
keep-awake ping is dropped (piece 2: accept the wait). **The three-angle "acceptable as is" below
is REOPENED (2026-09-28)**: it was judged on a contact sheet ("What is next"). The `gpu-budget` skill described below was
rewritten again on 2026-09-26 for the local case.*

**Studio spike, second cut (2026-09-19). Pick: FLUX.2-klein-4B**, recorded in
`docs/spikes/studio-generation.md` (tools in `tools/studio-spike/`; images gitignored and local).
- The reporter judged the first cut by eye: all six images look like him, and every cut matches
  its name except Qwen's crop fade (pale spiky strands, a different cut).
- Qwen is a note only: it needs `size="xlarge"`, bills 2x, and gives about 1 logged-out image a day.
- klein's 28 s median wait:
  - 17.6 s is uploading a 930 KB PNG over this machine's 0.5 Mbit/s uplink (the same to Cloudflare);
    JPEG q90 input uploads in 2.9 s.
  - The server side is 6.55 s: generation 4.05 s, weight move 1.07 s, dispatch 0.74 s.
  - When the runtime reuses the worker (3 of 12), the server side is 3.2 s and costs 3 s of quota
    instead of 6–9 s.
- Cold start is 59–69 s from restart to RUNNING. The first call is no slower than a warm one.
  `preload_from_hub` made restarts worse (101 and 111.5 s) and was reverted.
- Curtains identity over six seeds is 0.68–0.80, so the 0.70 was not a one-off.
- Curtains wording, six seeds each (spike doc section 10; length 0 = eye level, 1.0 = chin), with
  the reporter's judgement recorded:
  - original: 1.04–1.16, curtains on every seed, always too long;
  - cm: 0.22–0.88, curtains on all 6 (seed 3 just short);
  - landmarks: 2 of 6 curtains, dropped;
  - short-back: dropped.
  The length metric wrongly flagged cm seed 3 and landmarks seed 5 as different cuts.
- The reporter's earlobe is at 0.48–0.56 (by eye on ruled ear crops, 6 frames). "Falling to his
  earlobes" landed at 1.04–1.14, no different from "to his ears": the seed decides the image, and
  the one-word target change barely registers. The klein Space now declares 20 s (was 30 s):
  6 of 6 calls ran under it, one of them cold.
- **Decision (reporter):** the curtains preset keeps the original wording and is renamed
  "Long curtains" (1.04–1.16, around chin length). Length control goes to the v2 sliders. This is a
  doc note only; no UI or code has changed. Curtains wording work has stopped. No wording reached
  the earlobe: cm's 0.78–0.88 is below it (bigger = lower).
- **Three angles, run 2026-09-24 (spike doc section 11): 9 of 9, 31 s of quota, 3.4 s per image.**
  **Judged by the reporter: all three angles look like him and like the same haircut, for all three
  styles.** That answers the SPEC §8 open question on three-angle consistency — **acceptable as is,
  no seed or reference pinning** — on one person and one clip, which is all the consent covers.
  SPEC §8 was amended to match on 2026-09-24; §3's UI caveat stands.
- The first identity bars were not like-for-like (real ¾ frames scored against the *front*
  reference, from the reporter's 2026-09-19 instruction). Measured since, same angle vs same angle:
  right ¾ 0.87–0.90 within the clip, and 0.69–0.70 (left) / 0.74–0.76 (right) across clips. Against
  those, buzz and crop fade clear the cross-clip bar at both ¾ angles; Long curtains is at it on the
  left and below on the right. Length is not comparable across angles.
- **End to end was 8.5–12.8 s on 24 Sep**, against 28–34 s on 19 Sep. The difference is the
  reporter's upload speed that evening, not the model or the Space.
- **A wake from real sleep is much worse than a restart:** after 5 days idle, a request woke the
  Space but it sat in APP_STARTING for over 14 minutes and never reached RUNNING; a redeploy fixed
  it in 233 s. One observation, outcome unknown, and it needs a second. It undermines hiding cold
  start with a page-load wake; **the daily keep-awake ping is now the main defence, and is still
  untested.**
- End-to-end times vary with the reporter's uplink (28–34 s vs 8.5–12.8 s for the same file five
  days apart), so **the UI should show progress, not a time estimate**. No UI work proposed or done.
- **`haircut-spike-qwen` is now `haircut-billing-probe`** (2026-09-24): renamed and reused for the
  billing probe, nothing deleted. qwen's code is in git and in the Space's history, its results in
  the spike doc, and the restore steps are at the end of the spike doc ("Where qwen went"). Before
  that it was paused, meant to free one of the two ZeroGPU
  slots. **Whether a paused Space still counts against the limit is not documented** (spike doc
  section 12: the only statement found is a 2023 staff intention). **The account's compute usage
  page still lists qwen as ZeroGPU hardware (paused), klein as Active, $0.00 each.** **Confirmed by
  step 0 (2026-09-24): a paused ZeroGPU Space holds its slot**, and a free account can neither
  move it to CPU nor host any Gradio Space on CPU. All Qwen results stay in the spike doc.
- **Two quota instruments, not to be mixed** (spike doc section 3): the probe reads seconds *left*;
  the account page shows minutes *used* (0.6 of 5 when read on 2026-09-24).
- **The quota probe is not always refused** (found in the spike log, section 3): 298 s requested was
  **granted** at a fresh 300 s and cost 2 s; 298 vs 298 was refused. A call is admitted only when
  requested < left. The billing probe's quota check is designed on that (section 12).
- **Studio privacy decisions recorded** in `docs/studio-privacy-decisions.md` (not in SPEC, not
  implemented): Studio captures the three views itself, each frame is approved by the user before
  it is sent, results are download-only in v1, and the app is adults only. **Mirror's rule is
  untouched, and Studio's capture path must not reuse Mirror's frames** — the two paths stay
  separate in the code.
- **What is retained is now recorded** (spike doc section 13), each item labelled source / docs /
  measured: on the spike Space as it stands (decision 5 below replaces this for Studio), both images
  are written to the Space's disk and pruned after about 2-3 minutes, nothing
  survives a restart (a 19 Sep file now 403s), no image is ever committed, and Hugging Face
  documents neither log retention nor whether request contents are stored. The 44 MB local Gradio
  cache is the reporter's own machine, created by the Python client the spike uses — **not a
  visitor-side fact**. Everything in the spike was measured through that Python client, so
  **browser behaviour is unmeasured**.
- **Gradio telemetry is off** (`GRADIO_ANALYTICS_ENABLED=False` on the Space and in `run.py`;
  the Space reports `analytics_enabled: False`). It had been on for every earlier run, sending
  config metadata and error text to `api.gradio.app`, a third-party endpoint the `privacy-boundary`
  skill does not allow. No image data was ever sent.
- **v1 deployment: option B decided** (docs/studio-privacy-decisions.md). Public Space, because
  the quota then bills each visitor as SPEC §6 assumes; local-only and a token-holding proxy both
  spend the reporter's own 5 min/day, and the proxy would see every image. **Order: consent copy
  and privacy statement first, the Space goes public last** (SPEC §8's condition). A public Space
  answers direct calls, so the password gate protects the site, not the images, and the copy must
  not imply otherwise.
- **Consent copy and privacy statement are DRAFTED for the reporter's review** in that note, not in
  any UI and not implemented. Every claim is tagged to spike doc section 13 or a decision in the
  note. Revised 2026-09-24 for the four decisions below.
- **Four more decisions recorded (2026-09-24)** in `docs/studio-privacy-decisions.md`:
  - **5. Retention:** the Space deletes both the uploaded and the generated file in the handler,
    immediately after generation, so the `privacy-boundary` rule holds as written. The drafts no
    longer claim 2–3 minutes. **Constraint found:** Gradio writes the generated image to disk
    *after* the handler returns, so the handler cannot delete it as the Space stands; the output
    has to avoid Gradio's file cache. How is open. Must be measured before the copy ships.
  - **6. Consent once per session** before the first send; **frame approval separately, every
    frame.** The drafts are now two screens.
  - **7. SPEC §3's UI caveat on angle consistency stands**: the angle judgement was one person, one
    clip, one seed.
  - **8. The copy states the photo is processed overseas** (Hugging Face's servers are in the US:
    **[docs]** plus an inference, not measured; spike doc section 13), as a fact, not a legal opinion.
- **"Restarting the server wipes it" is [source], not [measured].** What was measured is a 403,
  which proves the file is unreachable, not that it was erased. Relabelled in the claims tables.
- **The `gpu-budget` skill is updated (2026-09-24)** on three stale points: a page-load warmup ping
  cannot hide a >14-minute wake, so the daily keep-awake ping is the main defence; three angles
  cost 10–21 s, measured (what share of a visitor's day is unknown: the IP allowance is more than
  120 s, below); the client-side result cache is in memory only.
- **Pre-launch checklist still open:** self-hosted models and fonts (unchecked), and the camera-path
  grep for the forbidden list (never run). Both can be done without the Space or any generation.
- **The token-reading endpoint has been removed** from the klein Space. The Space is private today.
  SPEC §8's condition is that consent and retention come **before** any public deployment of
  something taking face images; under option B it goes public last. A separate public Space with no
  image input is planned (not built) to answer whose quota a logged-out call uses (section 12).
- **Held until asked:** angles, failure inputs, the logged-out drain. Only the reporter's own face
  is ever uploaded.

Also still true: the D12 identity check runs `@serial` with absolute
limits; the fixed fps gate read 29.1-30.2 over four runs to 2026-09-19, then **25.5 on
2026-09-26**, with the control showing the machine rather than the change (handoff, "Mirror fast
gate"); a full `test:cam` has not been run since bfbb0df, only targeted specs and the fast gate.

---

## History of the SPEC §8 work (2026-09-17 to 2026-09-19)

**Where it stopped (2026-09-19): SPEC §8 steps 1-5 done; blonde end of the ladder chosen by
eye, ADR 0006.** Eye check passed jet, darkbrown, chestnut, auburn, platinum, silver at the step 4
values. Then, by the reporter's eye judgement on their own head and against the measured checks:
the 0.356 preset is relabelled **Blonde** (values unchanged), the 0.506 blonde is **removed**, and
**Dark blonde** is new at **0.274-0.628** (candidate A). Consequences in the ADR: blonde does not
lighten dark hair (−5 codes black, +8 brown) and renders the `blonde` fixture 16 codes darker;
dark blonde darkens dark hair (−28, −11); the reporter's window (0.249) is lower than
`long-brown`'s despite lighter hair, so these presets lift that hair 1.5-3x more (ADR 0004
pattern, accepted knowingly). The same change had been reversed once earlier that day on those
numbers (SPEC §8 keeps the record). Do not restore the September dark blonde (0.342 / 0.368).

**Open, no fix proposed: lift depends on the window,** so the same preset reads much brighter on
some heads than others (blonde lifts the reporter's static clip 0.20-0.27, `thick-straight-dark`
0.13-0.14).

**The blonde test is re-scoped** (`tests/ramp.test.ts`, "the lightening promise, by recorded
shade"): fixtures grouped by recorded shade, not measured window; thresholds 13 / 7 codes from
the reporter's judgements, with the caveat that those were preset-vs-preset, not input-vs-output.
One test per cell. Platinum passes (+16 / +27). **Blonde's three failing cells (−5, +8, 16) and
its peak chroma (0.04985 against 0.05, a separate check) are accepted exceptions** under ADR 0006:
each is an `it.fails` on the unchanged threshold plus a pin on the exact number, so the numbers
stay visible and an exception goes red if the cell ever passes. Readings in SPEC §8.

**Fixed fps gate: 29.1 on 2026-09-19 against 30.2 the run before, with no render change** (only
preset values and a dev-only picker flag). Still above 24, ratios 0.970-1.042. The next run
read **30.1** (ratios 0.994-1.015), so it was one reading, not a trend. If it drops again,
investigate with the frame budget it prints.

**Before that (2026-09-19):** SPEC §8 fix, **step 4 applied, step 5 (the eye check on all
eight) next.** Floors re-derived at anchor 0.354, highlights, hues and chroma untouched (table
below). The values no measurement sets are held as approved and listed in SPEC §8 as known
unanchored debt. Rendered check 6/6 (max 1 code), fast gate 6/6. The identity limits are
decided and applied, and the skin plant was re-run against them. Before that, **step 3 done.** Step 3 (2026-09-18) re-read
the anchor at **0.354** from the smoothed raw span, below 0.368, so silver's option (b) stands
(width 0.2116, floor 0.5284). The realised slope today is 1.039 on the sound four. It also
re-measured the identity limits in the parallel phase, with a proposal waiting on a decision
(below). Results in SPEC §8 under "Step 3 result". Step 2 (2026-09-18) moved the shader onto the
smoothed raw window; no preset value has changed since the 2026-09-16 approval.

Before that: step 1
(`rendered.spec.ts`) showed the shader's on-screen output matching `rampSample` within 1 sRGB code,
both extensions included. Before step 2, the checks around it were tightened (2026-09-17): the
identity and rendered specs freeze only on a frame with a face, the rendered spec covers coloured
input and jet, `?coverall=1` is dev only, the fixed 24fps gate runs first in a fresh browser, and a
frame-time breakdown and a sustained run exist. Step 2 is the fix itself: feed the shader a
smoothed *raw* window, now done. The plan is in SPEC §8 under "The fix: plan". Each step is its
own commit and its own stop.

**Decisions in force, all made by the reporter on a real head or on the numbers:**

| Decision | Detail |
|---|---|
| D9 unit slope | **Frame space** (`Δout/Δraw = 1`). |
| Anchor | **0.354 raw, re-read in step 3** (2026-09-18) from the smoothed raw span, same instrument, fixtures and reduction as 0.368, two runs 0.3533 / 0.3552. Replaces the provisional 0.349, a per-reading mean. |
| Silver in step 4 | **Option (b), width follows the anchor** (decided 2026-09-17): width = 0.220 × (re-read anchor ÷ 0.368), highlight held at 0.74, floor = 0.74 − width. At 0.354 that is **0.2116 / floor 0.5284**, above the 0.52 bound. Then an eye check, **pass/fail only**: it is not a tuning round. |
| Extension bound | **Dropped.** Not to be built. |
| Window tracking (`RANGE_SMOOTHING` lag) | **Parked.** Measured (SPEC §4.10), not to be changed now. |
| Black blocks | **Accepted by eye, not fixed.** The mechanism stays recorded; no preset floor is raised against it. |
| Still-head per-side lighting | **Open.** The static clip's standing 29% left/right separation within the window (SPEC §4.10). Not explained, not acted on. |
| Presets | **All eight accepted by eye (2026-09-19); frozen for UI work.** Six at step 4 values; blonde and dark blonde under **ADR 0006**, against the measured checks. |

**Settled 2026-09-17: silver's width follows the anchor.** If step 3 moves the anchor off 0.349,
silver's width is recomputed from the re-read number, not held at 0.2086. One edge to check in
step 4: (b) was allowed because its floor stays above silver's 0.52 bound, which holds only while
the re-read anchor is at most 0.368. A re-read above 0.368 puts the floor below 0.52 and goes back
to the reporter before anything is applied.

**The suite runs in two phases now (2026-09-18), and a full run is 26 minutes instead of 48.**
`@serial` marks the tests that measure time — both frame-rate gates, the per-phase timing table,
the landmark cadence sweep — and they run on one worker, because parallel browsers share one GPU
and would measure the contention. Everything else asserts values and runs three-wide.

| Phase | Command | Tests | Time |
|---|---|---|---|
| serial | `npm run test:cam:serial` | 43 passed, 5 skipped | 11.2 min |
| parallel | `npm run test:cam:parallel` | 126 passed | 14.4 min |
| both | `npm run test:cam` | 174 | **25.6 min** (was 48.3) |

**Same results either way, measured rather than assumed.** The same 126 value tests were run
serially (33.9 min) and three-wide (14.4 min): **126 passed in both**, no test changed outcome.
The rendered check's largest mismatch moved between 0 and 1 code on three fixtures, inside the
±1 it has always shown. **One thing did move: the identity statistic is noisier in parallel.**
On `blonde` the toggle difference read 3.15e-4 on `windowOffsetLow` and 6.27e-4 on
`windowOffsetHigh` against serial maxima of 1.66e-4 and 4.77e-4 from 96 unplanted cycles.
**Re-measured in step 3, and the answer is awkward** (SPEC §8, step 3): 96 cycles three-wide
have a doubled median but a *lower* maximum (1.10e-4 / 2.20e-4), so three noise pages side by
side are not the phase's conditions, and that one full-phase reading sits 2.9x above them. The
current relative limit broke on 2 of the 96 (about one six-fixture run in eight would flake).
**Decided and applied (2026-09-19):** `displayIdentity` is `@serial`, with absolute limits
`windowOffsetLow` 3.5e-4, `windowOffsetHigh` 1.0e-3, clamp rows at the 1e-6 floor, first sample
after each toggle dropped (`identityStats.ts` `LIMITS`; reasons under SPEC D12). Serially on all
six: 6 passed, face 48/48, largest `dark-blonde` 1.13e-4 / 3.13e-4 (about a third of the
limits), clamp rows at most 1.1e-16. **Re-planted against the new limits (2026-09-19): the
skin plant is caught on all six**, face 48/48, all on `windowOffsetLow`, margins 70x / **3.8x** /
8.3x / 20x / 55x / 754x (tsd / grey / dark-blonde / blonde / curly / long-brown). Grey's 3.8x is
under the 5.2x predicted from the older shifts, so the prediction did not hold (SPEC D12).

**Step 4, applied (2026-09-19).** Five presets sit at the anchor, not seven: jet and darkbrown
are on the §4.9 display bound and silver is exempt. The stale "seven span 0.368" lines (SPEC,
`ramp.ts`, the test) and the widths beside jet (0.223) and darkbrown (0.270) are corrected.
Against the values approved on 2026-09-16 (jet and darkbrown rounded up by 1e-5 against the
table first reported, 0.15632 / 0.17834, so they clear the exact bounds 0.15631104 / 0.17833327):

| Preset | now: floor-high (width) | at 0.354: floor (width) | floor moves | anchor behind the width |
|---|---|---|---|---|
| jet | 0.15727-0.41 (0.2527) | 0.15631 (0.2537) | -0.0010 | §4.9 bound, raw-space inputs, `long-brown` binds |
| darkbrown | 0.1795-0.49 (0.3105) | 0.17833 (0.3117) | -0.0012 | same |
| chestnut | 0.202-0.57 (0.368) | 0.216 (0.354) | +0.014 | anchor |
| auburn | 0.232-0.60 (0.368) | 0.246 (0.354) | +0.014 | anchor |
| darkblonde | 0.342-0.71 (0.368) | 0.356 (0.354) | +0.014 | anchor |
| platinum | 0.422-0.79 (0.368) | 0.436 (0.354) | +0.014 | anchor |
| blonde | 0.492-0.86 (0.368) | 0.506 (0.354) | +0.014 | anchor |
| silver | 0.52-0.74 (0.220) | 0.5284 (0.2116) | +0.0084 | 0.220 x 0.354/0.368, highlight held |

Highlights held on all eight. The bound's inputs moved into raw window widths from step 3's
window runs (depth p95 max, mean dark-tail spread, smoothed raw span). With the old inputs the
same code reproduces today's 0.15727 / 0.1795 exactly. With per-reading raw width as the
denominator instead of the smoothed span, jet would be 0.1576 and darkbrown 0.1799.

Minimum rendered gap between neighbours: jet → darkbrown 11 (11 before), darkbrown → chestnut
**13 (9 before, the old tightest pair)**, chestnut → auburn 13 (13). The bound divides by the
smoothed raw span because it is what the shader divides by and what the anchor uses.

**Known unanchored debt, held as approved** (reporter's decision, 2026-09-19; listed in SPEC §8
under the step 4 result): highlight chroma fall-off (0.54-0.69 of peak), interior hue stops, peak
chroma on auburn / chestnut / jet, the eight highlight levels and darkbrown's 0.49. Level cannot
be anchored (SPEC §4.8). Step 4 touched none of them.

**Fixed waits are mostly not slack.** The 14s and 8s settles in the diagnostic specs are the
sample window — they exist so a whole clip loop is in the average — and cannot become condition
waits without changing what is measured. **The three slack ones were cut (2026-09-18)**, sized
from a probe run three-wide, because both frozen-frame specs now run in the parallel phase and
the earlier serial numbers did not transfer: colour cadence there is 5.9-7.2 readings/s, not 10.
Frozen settle **20s -> 13s** (need 4.4-8.8s to 1e-5, plus one decade of the EMA at the slowest
cadence, 3.7s). Preset click: **poll `drawnTargetId`, then 250ms**, instead of 800ms after the
pick (the draw landed up to 2007ms after the click, 432ms after `targetId`). Freeze
confirmation: **returns after 1000ms with no frame** instead of a fixed 2s (live gaps reach
467ms). Identity + rendered + display three-wide afterwards: 18 passed, rendered max 1 code,
drift 0.000, clamp rows still bit-identical. Full table in the `camera-testing` skill.

**The diagnostics panel's growth is fixed (2026-09-18).** `Distribution` now keeps its values
sorted on insert, so a percentile is an index read rather than a copy-and-sort of up to 20,000
values per row per render. Same five-minute soak: React commits **95.3, 46.4, 36.9, 40.9, 44.5
ms/s** by minute, against **95.7 -> 148.9** before, so the growth is gone; script outside rAF
113 -> 56 ms/s. `tests/distribution.test.ts` pins the percentiles against sorting on read.
**Why this rather than hiding the panel in production:** the panel renders in development too,
which is where every measurement in this project is taken, so hiding it would have left our own
instruments paying a cost that grows with session length. **Since 2026-09-18 the panel is also
dev-only, behind `?diag=1`** (same gate as `?coverall=1`: parsed behind `import.meta.env.DEV`,
so a production build carries none of it; checked by grepping the bundle). Every camera test
URL passes `diag=1`, so every instrument sees the page it saw before.

**The slow state finally appeared under instrumentation, and it is the models.** Minutes 4-5 of
that soak dropped to 24fps (minimum 15.0) with the loop body at 21.5 and 26.9ms. Per stage, per
frame: **landmarks 3.97-4.17ms in minutes 1-3 -> 14.87 -> 19.92ms**, and GPU inference
15.6 -> 26.4 -> 30.5ms. Everything else held: reduce 4.3-4.8ms, readback 4.6-4.9ms, our own
render passes 0.2ms of GPU. So the 22fps readings are the two MediaPipe models slowing down —
the landmarker call blocks the loop — and not the pipeline around them. Not acted on.

**Known gaps, stated so a pass is not over-read:**

- **The D12 skin-path check freezes on a face, and now catches the skin plant on all six.**
  `freezeOnFace` (`displayHarness.ts`) waits until the face is tracked live (a new face area on 3
  consecutive readouts), freezes, waits out the 2s face hold, requires the face on 4 consecutive
  readouts of the frozen frame, runs the caller's settle, and requires the face again on 11
  readouts (longer than the hold). Any miss resumes the stream and retries; after 90s it fails
  naming the cause. Any sampling block with no face still fails too.
  - **Final helper, three consecutive six-fixture runs of the identity and rendered specs: 36/36**,
    face 48/48 in every identity run; 2 of 36 freezes needed a retry, both natural.
  - The settle re-check exists because an intermediate version confirmed a face on `dark-blonde`
    and then had none at 48 of 48 samples after the settle: the landmarker can drop a face on a
    frozen frame it has already found one in.
  - **Skin-reference plant (skin mask flipped whenever the view is unmirrored, `oval` branch):
    caught 6/6**, face 48/48 on every fixture. `windowOffsetLow` shift / SE: `thick-straight-dark`
    6.59e-3 / 7.0e-4, `thin-receding-grey` 1.85e-3 / 2.0e-4, `dark-blonde` 1.83e-3 / 2.0e-4,
    `blonde` 2.08e-2 / 2.2e-3, **`curly-blonde` 4.47e-2 / 4.7e-3, `long-brown` 5.24e-3 / 5.6e-4**
    - the two that had never been caught, because they never had a face when it was planted.
  - **No face on the first freeze only (plant: the first freeze paints one plain grey frame):**
    the retry recovers on all six, each on the 2nd or 3rd freeze, face 48/48 afterwards. With the
    final helper, 5 passed and `thick-straight-dark` failed the identity comparison itself, not the
    freeze: `windowOffsetLow` toggle |d| 2.29e-5 against a limit of 2.10e-5 (4 SE), control 7.3e-7.
    That is noise at 4.4 SE, 300x below the skin plant's 6.59e-3 on that fixture, and it is the
    autocorrelation weakness SPEC D12 already records; the tolerance is unchanged. Before the
    tracked-live condition, the same plant left `long-brown` failing after ten freezes.
  - No-face plant (`?landmarks=off`): 6/6 failed at the then 60s timeout, "the landmarker never
    reported a face on the live stream". Not re-run with the final helper; that path never sees
    a face, so the changed lines are not reached, and it now fails at 90s instead.
  - **A plant that did not run, caught by a probe.** The first "blank first freeze" plant filled
    the canvas outside its animation-frame painter, and the fill never reached the stream: the
    frozen frame's screen centre read 153,146,136 (sd 33), not grey. That run's retries were
    natural ones. The plant now paints inside the painter, and the probe read 128,128,128 (sd 0.0)
    with no face. A plant proves nothing until something shows it executed.
- **The identity check's statistic, measured with nothing planted, and why its SE count is not a
  margin** (2026-09-18, `npm run test:cam:noise`: 6 fixtures x 4 frozen frames x 4 toggle cycles,
  96 cycles, a face in every sample).
  - **The 9.3-9.5 SE on every fixture is set by n and a stale sample, not by noise.** The first
    sample after each toggle still describes the state before it. Shown with the skin plant on
    `long-brown`: the first sample of the unmirrored block sat -5.64e-3 from the rest of that
    block and the first sample of the next mirrored block +5.64e-3, the whole shift both times.
    One stale sample in each of those 12-sample blocks gives toggle / SE = 9.39 for any shift
    size, because both the difference and the SE are then proportional to the shift. Dropping
    that sample: SE 5.0e-6 and the plant at ~1,100 SE. So margin is reported as **shift / noise
    limit** below.
  - **Unplanted toggle |d|, maximum per fixture (16 cycles each):**

    | Fixture | `windowOffsetLow` | `windowOffsetHigh` | `clampedSides` | `clampedRight` |
    |---|---|---|---|---|
    | `thick-straight-dark` | 2.25e-5 | 3.93e-5 | 1.15e-3 | 1.01e-3 |
    | `thin-receding-grey` | 2.70e-5 | 4.49e-5 | 9.41e-4 | 8.64e-4 |
    | `dark-blonde` | **1.66e-4** | **4.77e-4** | 8.93e-4 | **1.76e-3** |
    | `blonde` | 7.91e-5 | 1.14e-4 | 5.53e-4 | 9.82e-4 |
    | `curly-blonde` | 2.95e-5 | 1.00e-4 | 7.89e-4 | 6.94e-4 |
    | `long-brown` | 1.25e-4 | 2.60e-4 | 4.86e-4 | 8.03e-4 |
    | all 96: median / p95 | 1.17e-5 / 1.03e-4 | 2.58e-5 / 2.60e-4 | 2.26e-4 / 7.96e-4 | 2.26e-4 / 9.82e-4 |

    The current relative limit was exceeded 0 times in 96 cycles x 4 metrics. The tail is
    frame-driven (`dark-blonde`'s 1.66e-4 is one of its four frozen frames; the others read
    1.3e-5 to 4.2e-5), so four frames per fixture sizes it only roughly.
  - **Proposed, not applied:** absolute limits at about 2x the unplanted maximum,
    `windowOffsetLow` 3.5e-4, `windowOffsetHigh` 1.0e-3, `clampedSides` 2.5e-3, `clampedRight`
    3.5e-3, and skip the first sample after each toggle. **Margin of the skin plant (shift /
    limit, best metric):** `thick-straight-dark` 18.8x, `thin-receding-grey` 5.3x, `dark-blonde`
    5.2x, `blonde` 59x, `curly-blonde` 128x, `long-brown` 15x. The offsets carry that; the clamp
    rows reach at most 1.0x on four fixtures, so they are not the skin detector. They are there
    for the left/right swap (0.055, 22x the proposed `clampedSides` limit). Measured before §8
    step 2. **After step 2 the clamp rows read bit-identical on a frozen frame** (~1e-17), so the
    clamp limits above were sized on noise that no longer exists. **Re-measured in step 3,
    three-wide:** clamp rows max 1.4e-16 (so the 1e-6 floor), offsets 1.10e-4 / 2.20e-4 max,
    which does not cover the one full-phase reading (3.15e-4 / 6.27e-4). The proposal and the
    decision it needs are in the handoff above.
- **The rendered check covers chestnut and jet, on 15 greys and 15 coloured patches.** Other
  presets are still unchecked. Coloured input arrives exactly as painted (sd 0.0). Under
  `coverall` the output depends on input only through its L, so the coloured row tests the
  shader's lightness maths away from the neutral axis, not any chroma path.
- **The "after the fix" slope column in SPEC §8 used per-reading raw width** as a stand-in for the
  smoothed raw span. Closed by step 3: the smoothed raw span is measured, and the anchor re-read
  from it is 0.354 against the per-reading 0.349.

**The fixed 24fps gate: the slow state did not recur, so which stage grows in it is still
unmeasured.** The 22fps readings (22.1 in the full run, 22.0 in fast-gate order) came with 24-26ms
of GPU inference, but so did a 26.2fps fresh reading, so inference alone does not explain them.
A frame budget was added (`src/mirror/frameBudget.ts`, report-only): each loop interval =
previous loop body + gap before the next iteration, the body split into CPU stages, GPU time per
span (inference, upload, pass1-3, reduce, gather), readback inside the body, React commit cost,
and a 4s Chrome trace of the renderer main thread, GPU main thread and compositors for GC and the
rest. Ten instrumented runs on `thick-straight-dark`, five fresh and five as the 14th test in
fast-gate order, one pair of them straight after a five-minute sustained run:

| Mean [range] | fresh (5) | 14th (5) |
|---|---|---|
| fps | 30.00 [29.7-30.2] | 30.08 [29.8-30.3] |
| GPU inference ms | 13.6 [11.8-15.6] | 17.0 [13.7-**26.6**] |
| interval ms = body + gap | 33.36 = 8.51 + 24.85 | 33.58 = 9.22 + 24.37 |
| landmarks (CPU, amortised) | 3.14 [2.97-3.31] | 3.89 [3.24-6.25] |
| reduce, of which readback | 3.73, 3.81 | 3.72, 3.84 |
| React commits ms/s | 87.6 | 89.7 |
| renderer main busy ms/s (rAF / script outside rAF) | 385 (261 / 97) | 394 (270 / 99) |
| GC ms/s | 2.5 | 1.8 |
| GPU process main busy ms/s | 233 | 252 [239-291] |

Every run passed at 29.7-30.3fps. **One 14th-position run had 26.6ms inference and held
29.8fps**, so inference is not what sets the frame rate. The control, the committed code at the
14th position, read 30.0fps too: the earlier 22fps was the machine's state at that time, not the
code and not the instrument. No stage grows between fresh and 14th in this state beyond
run-to-run spread. The gate prints the budget and trace on every run now, so the next slow
occurrence will say where the time went.

What the budget shows regardless: at 30fps the loop body is ~8.5ms and the rest of the 33.3ms is
waiting for the next camera frame. **Readback is ~3.8ms per frame, nearly half the body**, inside
`reduce`: the per-frame 1x1 MaskStats readback's `getBufferSubData`, 45 copies/s. React commits
cost ~90ms per second.

**The fixed gate now runs first, in a fresh browser** (`baselineFrameRate.spec.ts`, moved out of
`mirror.spec.ts`, unchanged apart from where it runs): the file sorts first and the test launches
its own browser. Threshold unchanged. Fast gate after the move: 6/6, 79 passed, 5 skipped, 9.9 min,
the gate first at 30.0fps.

**Sustained run, report-only** (`npm run test:cam:soak`, five minutes of chestnut on the baseline):
fps median 30.0-30.2 each minute (minimum 27.6, minute 5). **GL objects flat** (1,118 textures,
~30.9 MB estimated, 26 buffers, 27 framebuffers, 131 programs), so no GL leak. **React commit cost
grows: 94.6, 71.0, 86.4, 110.9, 141.9 ms/s** by minute, and the trace agrees (script outside rAF
118 -> 175 ms/s); JS heap 15.0 -> 46.7 MB.

**Cause confirmed (2026-09-18): the session statistics table in the diagnostics panel.** Same
soak, after §8 step 2, a control and then a run with only that table not rendered (a temporary
edit, reverted):

| Minute | 1 | 2 | 3 | 4 | 5 |
|---|---|---|---|---|---|
| React commits ms/s, control | 95.7 | 72.9 | 90.6 | 116.7 | **148.9** |
| React commits ms/s, table off | 32.1 | 20.0 | 16.8 | 15.8 | **16.0** |
| script outside rAF ms/s, control | 123 | 100 | 121 | 147 | 181 |
| script outside rAF ms/s, table off | 45 | 30 | 30 | 30 | 25 |
| heap MB (one reading each), control | 26.7 | 22.8 | 29.5 | 21.5 | 41.6 |
| heap MB, table off | 31.2 | 21.1 | 13.9 | 23.6 | 24.9 |

With the table off the React cost is a third of the control's at minute 1 and does not grow;
the control reproduced the growth. The mechanism is the one suspected: each row's p50 and p95
call `Distribution.percentile`, which copies and sorts every retained value (up to 20,000), for
~33 rows, on every commit (3.6/s). fps held 29.6-30.3 median in both runs; the control's
minute-5 minimum was 27.4. Heap readings are single points between GCs and do not settle the
heap question alone. One instrument outlier: the table-off run's minute-1 GPU inference mean
read 682ms, from one sample; every other minute read 14-18ms.

**The table no longer ships.** The diagnostics panel, this table included, renders only on the
dev server with `?diag=1` (2026-09-18). GPU memory is
not readable from a page; the texture figure is an estimate from texImage2D/texStorage2D sizes.

**`rendered.spec.ts` window drift limit (0.5 codes).** Set before any drift was measured, as half an
8-bit step. Readings before freezing on a face (66): median 0.003, p95 0.059, max 0.418
(`dark-blonde`). Freezing on a face (84 readings across the helper versions, 36 with the final
one): median 0.007, p95 0.080, max 0.218 (`blonde`); final helper alone max 0.136. Per fixture in
SPEC §8 step 1. **Proposed, not applied: keep 0.5, as a calibrated value rather than a chosen
one.** It is 2.3x the largest face-frozen reading and above all 150 readings, while an 8-bit step
is still twice it. **Since §8 step 2 the drift reads 0.000 on all 12 readings** (the raw window does
not move on a frozen frame), so the tail this limit was sized against came from the normalised
window and may be gone; re-read it in step 3 before deciding.

**Suite state.** Wait cuts and `?diag=1` (2026-09-18): fast gate 6/6, 79 passed, 5 skipped,
9.7 min, fixed gate 30.1fps; identity + rendered + display three-wide 18 passed. Full `test:cam` at bfbb0df: 6/6, 168 passed, 5 skipped, 1 failed (the fixed fps
gate, 22.1fps), 48.3 min. Since then, targeted runs only (no full run, per the testing rule): fast
gate 6/6, 79 passed, 5 skipped; `displayIdentity.spec.ts` + `rendered.spec.ts` with the final
helper, 3 x 6, 36/36; plant runs as listed above. Unit tests 52 passed.

---

## What works

**Mirror mode, live, entirely on-device.** Camera → MediaPipe segmentation → WebGL2 shader
pipeline → recoloured canvas, at 30fps (the camera's ceiling) on a 33.3ms budget.

| Piece | State | Key numbers |
|---|---|---|
| Mask pipeline | Done | 30.34ms → 1.86ms per iteration after moving per-pixel work to shaders (D1) |
| Mask stays on the GPU | Done | The readback it replaced was 25.66ms of a 30.34ms frame (ADR 0001) |
| Feathering | Done | Mandatory, not optional — raw mask edge softness measures 0.0% (D3) |
| Face landmarks | Done | 10Hz, 8.93ms per call; per-frame was measured and rejected (§4.3) |
| Colour measurement | Done | Skin-relative in LMS before the cube root (D6), adaptive sampling (D8) |
| Recolour | Done | Multi-tone ramp, chroma from the target, ramp extended past the window (D9). Window in raw space since §8 step 2 |
| Preset envelopes | **Judged by eye (2026-09-19)** | Anchor 0.354 (smoothed raw span, §8 step 3); jet and darkbrown bounded below by 8-bit sRGB (D9, §4.9); silver 0.2116; blonde 0.356 and dark blonde 0.274 chosen by eye (ADR 0006), with failing lightening checks kept as accepted exceptions |
| Colour picker | Done | Opens unselected. No suggestion, no ordering, no verdict (D7, ADR 0005) |
| View handedness | Done | "Mirrored" (default) / "As others see you". One flag for both screen passes; display only (D12) |
| Stop / restart | Done | A restart reopens unselected and mirrored, and the picture agrees: the loop's target is reset too. `drawnTargetId` reports what was actually drawn |
| Camera resolution | Done | 1920×1080; inference does not scale with it, +1.6ms for 6.75× the pixels |
| Studio mode | **LOCAL-ONLY (own token); proxy (piece 1), Studio Space (piece 2) and the UI (pieces 3-7) built and run against the real Space; three-angle consistency REOPENED** | Tabs, capture with yaw guidance, the three-angle set flow, review/retake, style after capture, one Generate press per angle, results beside inputs with download, a seed per style (`src/studio/`); `npm run test:studio` 11 passed against a mock. First real call through the proxy: 7.6 s end to end, charged 6 s. Three angles (full size, barber test): Long curtains verified (seeds 0 and 1, spike frames and an app capture); crop fade does not hold on either input; the quiff fails on the spike frames and holds on an app capture with a different look. The input photo changes the result (SPEC §8). Measurements in `docs/spikes/studio-generation.md`; parked privacy decisions and draft copy in `docs/studio-privacy-decisions.md` (decision 1 live) |

**Judged by eye on a real head**, which is the only way most of this can be assessed: 1080p is
visibly sharper. **The flat colour blocks are accepted, not gone.** They came back on the four
darkest presets, and small intermittent dark patches remain, but the reporter judged them
acceptable on a real head; the mechanism is recorded under "What is open". Do not read the earlier
"blocks are gone" as current. No fixture test asserts
sharpness and none can — the fixtures are 640×480 files and Chrome's fake capture cannot exceed a
file's own size.

**Test suites.**

- `npm test` — 86 unit tests (86 passed, 2026-09-26, Studio UI first build), ~2s.
- `npm run test:studio` — the Studio UI against a **mock** Space behind the real proxy, fake camera
  `dark-blonde` (the developer's own clip), plus the yaw calibration printer. 11 tests at the last
  recorded run (f1dd8d3, 2026-09-27), ~2 min.
  Never calls the real Space. Colour maths, ramp construction, mask handling, fps meter.
- `npm run test:cam:fast` — the gate, and the default check. 6 fixtures,
  `baselineFrameRate.spec.ts` (the fixed 24fps gate, first, in its own browser), `display.spec.ts`
  (D12 handedness) and `mirror.spec.ts`, ~10min, 79 passed / 5 skipped. **Not every assertion:** `displayIdentity.spec.ts`
  (the D12 display-only check, a 13s frozen settle per fixture) runs in the full suite only, and
  the gate's summary line names it as not run. Same for `rendered.spec.ts` (§8 step 1: the
  shader's on-screen output against `rampSample`).
- `npm run test:cam` — full run, **two phases, ~26min** (serial 11.2 + parallel 14.4). Also
  regenerates the SPEC §4 diagnostic tables, in the parallel phase. Run only when a step is about
  to be marked done, and announced first. `npm run test:cam:serial` and `npm run test:cam:parallel`
  run one phase each.
- `npm run test:cam:noise` — **not a gate.** The D12 identity statistic with nothing planted, 4
  frozen frames x 4 toggle cycles per fixture, ~70 min. Sizes that check's limit.
- `npm run test:cam:soak` — **not a gate.** Five minutes of chestnut on the baseline fixture,
  printing fps, the frame budget, GL object counts, the JS heap and a trace every minute.
- `npm run test:cam:local` — **not a gate.** Two clips from the developer's own 1080p webcam,
  run on demand *after* the six pass. `-- --project=static` or `--project=motion` for one.
  Prints session distributions with p50/p95 and per-side window percentiles; the latest-reading
  block beside them is labelled and must not be tuned against.

The fixture videos are real people and are gitignored. `tests/fixtures/camera/fixtures.md` is
the written record that makes the set reproducible without the footage, and it carries the local
clips' limitations in full.

**The frame-rate gate is relative, per fixture.** It measures mask view → recolour → mask view
in one page and asserts the ratio ≥ 0.90, so mask size and suite position both cancel. It
replaced a flat `fps ≥ 24` that could not tell a regression from where in the suite a fixture
ran — unmodified `HEAD` failed that twice in one session while the same assertion run alone
passed 24/24.

---

## What is open

Ordered roughly by how much it blocks.

**JUDGED ACCEPTABLE BY EYE. No longer blocking. Kept for the mechanism and the numbers.**

**Read this first: the reporter re-judged on a real head and the blocks are no longer a fault.**
*"chestnut, dark brown, and jet black are looking good enough now. There are little bits of dark
patches but I think that's fine and acceptable behaviour. I think the patches/blocks are fixed."*

**Nothing in `src/` changed between the two judgements** - the intervening commit was docs and
test instruments only. So what moved is the viewing conditions, not the code, and that is itself
the strongest confirmation of the measurement: the symptom is an *episode* rather than a standing
state. SPEC §4.10 puts `clamped low` on the motion clip at p50 0.0504 (textbook) against p95
0.4441, so roughly one reading in twenty is bad and nineteen are not. A fault that comes and goes
with how much the head moves is what that distribution predicts, and it is what was seen twice.

**Auburn was judged separately afterwards: good, no changes.** It was the fourth preset in the
original report and was not covered by the revision above, so it was looked at on its own. All
four presets from the report are now judged acceptable on a real head.

**What this changes, as decided 2026-09-17:** the extension bound (b) below is **dropped**, and
the window tracking (a) is **parked**. The blocks are accepted, not fixed. **Do not raise a preset
floor against a symptom the reporter has accepted.**

---

**The original fault, its mechanism, and the numbers that settled it.** Retained because the
mechanism is real, is unfixed, and will resurface if anything widens the extension or narrows a
window.

- **Black blocks with no strand detail, on the four darkest presets.** Reported on a real head:
  *"black colour blocks with no strand detail on my left side and at the top front of my head,
  on auburn, chestnut, darkbrown and jet. Lighter presets unaffected."* Jet doing it is not
  considered a problem by the person looking at it; the other three are.

  **The cause is the D9 window intermittently losing the hair, plus an extension below it that
  nothing bounds. It is NOT the SPEC §8 space mismatch**, which was the leading candidate and
  has been measured and ruled out. Full arithmetic in SPEC §4.10; the item is now at the head of
  SPEC §8.

  **What settled it.** `npm run test:cam:local`, both clips, 90 colour readings each, session
  distributions - the reporter's own camera and own hair, which is what the clips exist for.

  | Quantity | `static` | `motion` |
  |---|---|---|
  | `window offset low` (the §8 displacement) | 0.0143 +/- 0.0009 | -0.0024 +/- 0.0184 |
  | as % of window width | 3.3% | -0.7% |
  | `clamped low` | 0.0509 +/- 0.0048 | 0.0851 +/- 0.1144, **max 0.508** |
  | `clamped left` / `clamped right` | 0.0521 / **0.1558** | 0.0629 / **0.2138** |
  | `clamped low`, p50 / p95 / max | 0.0506 / 0.0580 / 0.059 | **0.0504 / 0.4441 / 0.514** |
  | `tail below max depth`, p50 / p95 | 0.0819 / 0.1191 | 0.0579 / 0.1289 |
  | `window low` sd | **0.0006** | 0.0097 |
  | face hit rate | 1.00 | 0.77 |

  **Static and motion are two separate effects and are recorded as two.** The static clip's
  window is fixed to within 0.14% of its own width (`window low` sd 0.0006), so lag cannot
  produce its standing 3x side split. Per-side percentiles, static, against a window of
  [0.2644, 0.6931]: left p5 **0.3191** / p50 **0.4919**, right p5 **0.2467** / p50 **0.3682**.
  **Neither median is below the window** - the right half's median sits at t = 0.242 and the
  left half's at t = 0.531, a standing separation of 29% of window width. So one half occupies
  the bottom quarter of the window and the other the middle, the darker half's lower tail is
  clipped and the lighter half's is nowhere near an edge. That is an illumination split, not
  smoothing. And `right sd` 0.1446 exceeds `left sd` 0.1041, so the clipped half has *more*
  spread: the detail is in the source and the mapping is discarding it.

  **How often, not whether.** The 0,0,0 figures below are `belowMaxDepth` at its session maximum
  - one pixel, one reading. At the median motion reading chestnut's deepest pixel renders
  **21,5,2**; at the session p95 it renders 4,0,0; only at the session maximum is it 0,0,0.
  Full encoding table in SPEC §4.10.

  1. **The §8 displacement on this subject is 3.3% of window width, at the benign end of the
     0.5-21.5% §4.8 measured on the six.** Passed through `rampSample` and encoded to 8-bit
     sRGB, **fixing it is worth at most three sRGB codes** - and on `motion` it is worth -1,
     because the offset there is negative. That cannot turn strand detail into a flat block.
  2. **The extension's own depth does reach it.** At `motion`'s worst excursion jet, darkbrown
     and chestnut render **0,0,0** and auburn 2,0,0, while darkblonde renders 18,10,5 and blonde
     56,44,34 - the reported four-vs-rest split exactly, with no preset value changed.
  3. **It reaches the lit top-front region**, which is what ruled the earlier candidates out:
     when the smoothed window sits above the *whole* head, every pixel is below it. `clamped low`
     hitting 0.508 is that condition - p5 puts 5% below by construction.
  4. **The side asymmetry is real and on the reported side.** `clamped right` is ~3x `clamped
     left` on both clips, and `windowFit` measures `u` in unmirrored frame space, so image-right
     is the subject's anatomical left. A multiplicative whole-window displacement scales both
     sides alike and cannot produce a one-sided symptom; §8 fails this test too.

  **Two separable defects, to be separated before either is fixed.** (a) `RANGE_SMOOTHING` lags
  the hair and the lag is worst under motion - ADR 0004's territory. (b) §4.9's sRGB floor bound
  governs where an envelope's *floor* may sit; the extension goes *below* that floor by design,
  here by up to 0.19 of lightness, and nothing bounds how far. Two of three channels are at 0-3
  by an excursion of 0.09 on chestnut, so the block arrives by 8-bit quantisation and the chroma
  rolloff well before the L = 0 clamp does anything.

  **Do not tune a preset floor against this.** A floor raised to survive an excursion the window
  should not have produced compensates for the tracking defect and is then bound to it - the
  same error as tuning against §8, in a new place.

  **What is not measured**: how often the deep episodes occur in ordinary use. The worst figures
  come from a clip shot with deliberate rotation, and `belowMaxDepth` is n = 1 - though the p95
  row, with ~22 samples behind it, is already at 4,0,0 on chestnut.

  **A prediction that was right in form and wrong in cause, recorded because it nearly cost a
  tuning round.** §8 predicted "window sits above the pixels, pixels run down the extension, flat
  black". The form is exactly what happens. The cause is the smoothed window's tracking, not the
  raw-versus-normalised space gap. A story that explains every observation is not thereby the
  only story that does, and this one was preferred for being the only candidate that reached a
  lit region - when a second candidate reaches it more easily.

**Incidental, found while attributing the side asymmetry, and since fixed by D12: the recolour
pass was not mirrored and the mask view was**, so picking a preset flipped the picture
left-for-right. **Read the original report with that in mind** - "my left side" was named while
looking at an unmirrored recolour view. The measurement side is unaffected: `windowFit` works in
frame space, where image-right is the anatomical left, and the 3x clamp asymmetry is on that side.

**Judged by eye and approved (2026-09-16). No longer blocking.** jet and darkbrown were judged
"good enough" with the chestnut revision above, and auburn separately as "good, no changes". With
the six from the earlier approved round, every preset has now been approved on a real head at its
current value. **These are the values any later change is reported against.** The history below
is kept because it records why two of them sit where they do.

- **jet and darkbrown were re-derived against the display floor; the other six are exactly as
  you judged them.** Applied, tested, and since approved by eye. jet 0.15727–0.41 (width 0.253),
  darkbrown 0.17950–0.49 (0.311). chestnut, auburn, darkblonde, platinum, blonde and silver are
  byte-identical to the approved round. Derivation in SPEC §4.9.

  **The bound was briefly applied ladder-wide and that was reverted.** One rule reading
  `min(anchor, high − floor(high))` is cleaner than a list of exemptions, but it moved chestnut,
  auburn and platinum — already judged and fine — to fix two that had been reported, and made
  `chestnut`/`auburn` worse than it had ever been. **ADR 0004's error in a new place: a
  correction applied beyond the variation it was derived from.** Preset values are the one part
  of this project that is not derivable, so a rule that overrides an approved eye judgement is
  out of scope rather than better.

  **What scoping costs, both recorded:** `thin-receding-grey` leaves the depth term, because
  including it demands a darkbrown floor above chestnut's approved 0.202 and inverts the ladder
  — forced, though it also stands on the same reasoning that excludes grey from the width anchor.
  And the tightest pair is now `darkbrown → chestnut` at rendered gap 9, where uniform
  application had put `chestnut → auburn` at 9 instead. Both arrangements have a gap-9 pair;
  this one keeps the approved values.

  **Superseded in part by the open fault above.** That report covers jet and darkbrown on the
  shadowed side, which was item 1 here, and extends it to chestnut and auburn and to a lit
  region. Read the fault item first; what remains open here is whether these two values are
  right *once the fault is fixed*, which cannot be judged until it is.

  **What to look at, after the fault:**
  1. **jet and darkbrown on the shadowed side** — the reported fault. Rendered gap 7 → 11
     (7 read alike, 13 read as different).
  2. **`darkbrown → chestnut`**, the new tightest pair at 9.
  3. **jet and darkbrown are narrower than the anchor** — 0.253 and 0.311 against 0.368 — so
     there is less strand contrast on those two than on the rest of the ladder.

- **Hue and chroma were tried as the separator and measured negative.** Recorded so it is not
  proposed again: both `jet`/`darkbrown` and `chestnut`/`auburn` get exactly 5 rendered codes from
  chroma+hue, and what makes the working pair work is its ΔL. Holding lightness equal, that axis
  yields 5–8 codes at every lightness from 0.127 to 0.50. Pushing every anchored limit moved the
  gap by zero codes. SPEC §4.9.

- **Two symptoms reported after the ladder work have no mechanism in the diff, measured twice.**
  Recorded because a null result reported once tends to be re-asked.

  *The mask.* Re-run of `masktarget.spec.ts` against the pre-session commit and against HEAD,
  same fixture, same session block: `hairPixels` grand means 18749.5 (old) against 18748.9
  (new), on a within-phase sd of ~4150; `coverage` 0.98–1.03 against 0.93–1.02. The mask is
  unchanged. It is also unchangeable from here: `stats.measure` runs on `graph.featheredMask`,
  the output of render passes 1–2, while the recolour is pass 3 reading that same texture, so
  the preset is strictly downstream of what counts as hair.

  *The instrument cannot reach the picture.* The added depth percentiles sort `belowValues`
  twice per reading, which is real CPU inside the colour fit, and the smoothed window that work
  sits beside is what the shader divides by for **every** preset — a genuine candidate mechanism.
  Measured: `colourCost` 1.91–2.64ms old against 1.73–2.33ms new (new is *lower*, so the added
  cost is under the run-to-run noise floor), and `recolourWidth` 0.3754 old against 0.3743 new,
  a 0.3% difference on a within-phase sd of 0.013–0.016. Unchanged.

  **What this does not cover**: the fixture is `thick-straight-dark`, not a live head, and
  "static subject" remains one of the five failure modes with no fixture. What did change is the
  contrast at which mask errors render — every dark preset's floor is darker than pre-session, so
  a misclassified region that used to read as dark grey now reads closer to black. That is a
  prediction consistent with the measurement, not a second measurement.

- **A reporting error worth not repeating: the "moved" column in the 575544d write-up was
  relative to the previous commit, not to the last state judged by eye.** Platinum showed as
  "unchanged" there while its floor had gone 0.60 → 0.44 → 0.422 across the session. Report
  preset movement against the last approved state, since that is what the reader is comparing to.

**Known gaps, not blocking.**

- **Studio's three-angle promise is unverified in the app** (reopened 2026-09-28; "What is
  next"). Studio is the half of the product that handles shorter cuts, which Mirror structurally
  cannot: covering hair is cheap, deleting it is not. See the `gpu-budget` and `privacy-boundary`
  skills before starting — every generation spends the developer's own 300 s a day, and Studio is
  the only place a frame legitimately leaves the device.
- **Studio is desktop-only, and phone testing is PARKED (reporter, 2026-09-26: one user, on a
  desktop).** It was a side effect, not a product decision: `dev:lan` (the only way a phone
  reaches the app) turns the Studio proxy off, because it serves the whole LAN and the proxy
  spends the account's quota. If it is ever wanted: **Android over USB with `adb reverse tcp:5173
  tcp:5173`**, so the phone's `localhost:5173` is the desktop's plain `npm run dev` with the proxy
  on and nothing exposed on the LAN (`localhost` is a secure context; the phone camera, orientation
  and the square crop are untested). An iPhone, or Android without a cable, would need **a LAN
  gate on the proxy, which is its own decision because it touches the token path.** Neither is
  built.
- **Five failure modes have no fixture**: coily/afro hair, bald, dark hair on a dark background,
  fast movement, and a static subject. Do not describe any of these as tested. The coily result
  in §4 is n=1. **The static-subject row stays open despite the local clip below** — that clip is
  1080p on a different camera, and absolute wobble scales with perimeter, so its floor is not in
  the same units as the six at 640×480 and does not transfer to them.
- **Wobble (D5) is measured but not gated.** It currently conflates boundary instability with
  the subject moving, and a threshold would gate on how much the person in the clip moved.
  Blocked on a static-subject fixture *for the standing set*; the local static clip gives a floor
  for one camera at one resolution and does not unblock the gate.

- **Two local webcam clips exist, and they are not part of the standing six.**
  `local-webcam-static.y4m` and `local-webcam-motion.y4m`, 1920×1080, 180 frames, gitignored.
  Run with `npm run test:cam:local` *after* `npm run test:cam` passes, never instead of it.
  Harness is `playwright.local.config.ts`, `tests/local/clip.ts`, `tests/local/webcam.spec.ts`;
  nothing of theirs touches `FIXTURES`, so the main suite still reports exactly 6/6.

  **What they cannot be used to claim, all recorded in `fixtures.md`:**

  - **Illuminant versus camera processing stays unresolved**, because the phone control was not
    shot. A difference between these clips and the six is confounded across camera, resolution,
    colour range, room, lighting, day and subject at once, and **is not attributable to the
    camera**.
  - They are the **only fixtures in the tree that are not `XCOLORRANGE=LIMITED`** — FULL was kept
    deliberately, so decoded values are not on the same scale as the six. An encoding difference
    is what a reader hits before anything else.
  - The subject's hair is **dark blonde**, a shade already represented, so they close no
    hair-coverage gap. They are camera-and-motion fixtures.
  - `static` is a wobble floor for that camera and resolution only. `motion` is **not** a wobble
    floor and must not be used as one — its wobble is subject motion by design.

  **Numbers have now been taken from both**, and they settled the open fault - SPEC §4.10 and the
  fault item at the top of this file. `tests/local/webcam.spec.ts` prints the session
  distributions as well as the latest readings; the two blocks are labelled and must not be
  mixed. Note the distributions are **preset-independent and are not reset by picking a preset**
  - `windowFit` runs on the smoothed render window, which is built whether or not a target is
  selected - so the recolour block is a superset of the mask-view block, not a second sample.
- **D7 is closed, not merely deferred.** Reopening needs several more grey- and white-haired
  subjects plus a between-subject variance estimate — not a threshold that happens to separate
  the current six. Two versions of D7 did exactly that and each was wrong about a group not in
  the set. The ordered requirements are in SPEC §8.
- **The recolour shader compares a raw pixel lightness against a D6-normalised window.** Those
  are different spaces. Predicted consequence is the window sitting off the pixels, and the
  measured clamp is indeed consistently heavier at the low end. Full detail in SPEC §8, where it
  has been moved to the head of the list.

  **It was the leading candidate for the open fault and it has been measured and ruled out.**
  On the reporter's own camera the displacement is 3.3% of window width on the static clip and
  −0.7% on the motion clip, and rendering the measured excursions through `rampSample` puts the
  fix at **at most three sRGB codes** — −1 on the motion clip, where the offset is negative.
  SPEC §4.10 has the table. Read the fault item at the top of this file for what the cause turned
  out to be. This stays open as an ordinary correctness item: the *investigation* of the fix is
  still unstarted and it is still an ADR-sized change to D9.

  **Fixing it changes `t` for every pixel, so the preset envelopes must be re-derived in the same
  change.** `t = (lab.x − uRange.x) / span`, and the fix moves both terms from the normalised
  window to the raw one — on the static clip, a low edge 0.0143 lower and a span 0.428 → 0.405.
  The gap is already measured so this is a re-check rather than a rediscovery — SPEC §4.8 puts
  the ratio at 0.889–0.991 on five fixtures and 0.663 on `curly-blonde`, so up to 11% on five and
  34% on one. Budget a judgement round alongside the fix; it lands on values approved by eye.
  **The envelopes get one derivation, after this lands** — not one now against the black-block
  fault and another afterwards.

  **§4.8 also supports and bounds the §8 hypothesis itself**, from an instrument built for the
  anchor rather than for this. The normalised window sits above the raw pixels at both edges on
  every fixture, by 0.5–14.8% of window width on five and 21.5% on `curly-blonde` — the
  direction that puts pixels low in the window and clamps the dark end harder, which is the
  predicted signature and matches the measured 0.057–0.167 below against 0.047–0.061 above. The
  offset is strongly subject-dependent (`dark-blonde` 0.002 against `blonde` 0.052), so it is
  the skin-tone residual, now bounded. **What it does to *rendered* output is now measured too,
  on the local clips rather than the six** — SPEC §4.10 — and the answer is three sRGB codes.

  Two things filed against it there, neither a conclusion: the standing offset may be part of
  `curly-blonde`'s window *tracking* rather than only its clamp asymmetry, which would narrow
  ADR 0004; and the offsets are a fifth instrument for the stale-face question, with the
  contradiction intact — `curly-blonde` worst again at 21.5%, `long-brown` at 2.6% despite the
  second-worst face rate.

- **`curly-blonde`'s skin reference is now bad on a fourth instrument.** Its raw p5–p95 width
  (0.364) is normal for the set; its normalised width (0.561) is not. Same fixture as the worst
  normalised lightness sd, the worst clamp tracking, and the worst face detection rate. That is
  four symptoms for the one cause SPEC §8 already has a four-step plan to test.

- **The canvas backing store is sized from the video, not from how large it is drawn.** So the
  display upscale is a ratio between two unrelated numbers. Raising the default to 1080p changed
  the arithmetic, not the principle: a large display, a maximised window, or a camera that
  negotiates lower all put the upscale back above 1 with nothing reporting it. Fix is to size
  the backing store to displayed size × `devicePixelRatio` and sample the video into it. Not
  started — SPEC §8.

- **The ramp extension cannot be confirmed by eye, and was not.** Judged on a real head: no
  visible difference. That is the predicted result — restored lightness sd at the dark end of
  the darkest fixtures is 0.003–0.008 — so it is an observation, not a defect. Those figures
  predate the width anchor; end slopes went 0.180–0.260 → 0.368 on seven presets, so at the same
  tail depth the extension now reaches 1.4–2.0× as far, which may put the bright end within
  reach of the eye. But looking
  cannot separate "working as designed, subtle" from "not reaching the shader": `ramp.test.ts`
  asserts `rampSample`, the TypeScript specification, while `recolour.frag` is what runs, and
  the two are kept in step by hand. **Now settled:** `rendered.spec.ts` (§8 step 1) shows the
  extension reaching the screen, matching `rampSample` within 1 code on both sides of the
  window. It is subtle, not missing.
- **Possibly one stale-face cause behind four symptoms** — the face-area hold, colour
  instability, D9 window tracking, and now the inflated normalised window width above.
  `curly-blonde` is worst on all four. SPEC §8 has the four-step plan.
- **The camera suite's shared-page optimisation** was scoped and deferred: worth ~3.7min with
  real state-leak risk across accumulating distributions, a persisted target, and the smoothed
  window.

---

## What is next

**Nothing here is blocking.** The black blocks were accepted by eye. Decisions are in the
handoff at the top.

**Open (2026-09-26, after the reporter's first real run):**
- **Buzz from the front is wrong** (reporter: pointy and longer in the middle; sides fine). Buzz
  seeds 0-5 on the front photo, through the Studio Space, are on a labelled sheet (spike doc
  section 14: 6 of 6, 31 s charged, 251 → 220 s). **The input has no point or rise, so the model
  adds it**; the app's framing is fine. **Wording B** ("about 6 millimetres all over, lies flat
  against his scalp, the same length on the top, the sides and the back") **ran 4 of 6** (24 s):
  seed 4 was generated and charged but its download broke off, seed 5 not run. **Judged: both
  wordings fail the same way, still pointy on all four seeds** (B slightly better). **Buzz is
  DROPPED from v1 (ADR 0007)**, the same kind of call as ADR 0005: cut on evidence rather than
  keep rewording. Its prompts, images and the hairline script stay.
- **A klein behaviour, not a buzz one: the hairline moves back** (reporter, full size; spike doc
  section 15). Measured against the developer's real hairline (`dark-blonde`, 0.550-0.571): 9 of
  10 front buzz results above it, by up to 0.065; both crop fade results below it, **but crop
  fade's forward top would hide a moved hairline**, so it neither confirms nor clears klein.
  **When slick back's turn comes, measure its front row's forehead against 0.550-0.571**: that
  is the clean test of whether the effect is general to klein or specific to very short cuts.
- **The three-angle set flow: DECIDED and BUILT (2026-09-26).** Capture walks front, left ¾,
  right ¾ (each reviewed, kept or retaken); all capturing before any generating; "Done
  capturing" generates an incomplete set (front only is the normal case for trying a style). One
  style for the set, one Generate press per angle, the three shown together with inputs above
  results; retaking an angle clears only its result. The camera is open only while capturing.
  `npm run test:studio` 10 passed twice (a full set: 3 presses = identity 1, upload 3, generate 3;
  a retake of left leaves front and right).
- **v1 styles (SPEC §8): crop fade and Long curtains (which stays as is), plus four to test:
  textured quiff, side part, messy medium, slick back**, one at a time, textured quiff first.
  **Textured quiff Q1 ran 6 of 6** (37 s, 196 → 159 s): identity 0.865-0.904, forehead
  0.505-0.539 (below the real range: the hairline effect not seen on a style that exposes it).
  **Judged: all six need redoing** (height straight up instead of a sweep back; front too even
  and smooth; maybe slightly long). Forehead good. **Klein adds height on top**, the tendency that
  sank buzz, here overdone and in the wrong direction (spike doc section 16). **W1 ran 6 of 6**
  (32 s, 159 → 127 s): "brushed back… a little lift… uneven strands falling forward". The flagged
  risk partly realised as long single strands (seed 2's strands reach the brows; its forehead
  0.326 is the strands, not a hairline). **Judged worse than Q1; the falling-forward idea is
  dropped.** **Q1s** (Q1 with "left longer" removed, everything else kept) **ran 6 of 6** (25 s,
  127 → 102 s): no hanging strands, forehead 0.512-0.550. **Judged better; seed 4 best, seed 2
  fails (upside-down V). SHIPS at Q1s pinned to seed 4 (ADR 0008)**, seed 2 an accepted failure.
  **The app now holds a seed per style** (crop fade 0, Long curtains 0, quiff 4); the mock suite
  checks each seed reaches the Space. Pin costs, recorded: best of six on one photo, tied to this
  exact wording, **unverified at the ¾ angles**. **Verification run** (9 s, 102 → 93 s): seed 4
  on the left and right ¾ frames, id(same) 0.905 / 0.814, both above the other-clip bars; the
  left ¾'s lowest hair row unchanged from its input (0.69). **Judged, on a contact sheet: the pin
  FAILS at the angles** (three different quiffs; right goes forward and curls back), **breaking
  Studio's one-haircut-three-sides promise for the quiff.** Seed 0 on the three angles run to
  tell seed from style (14 s + ~2 s for the day's first read, granted; 300 → 284 s).
  **Reporter's judgement differs from Claude's reading:** at seed 0 the left ¾ is close to the
  front, the right ¾ a different haircut (smoother, more structured); and **crop fade is not
  consistent either** (both ¾ swept over, the front short and not swept), so it fails as the
  reference and seed-versus-style is not settled. **Claude's reading and the untested mechanism
  offered with it are withdrawn** (spike doc section 16). **The two quiff rows were never
  comparable:** seed 4's front is `front.png`, seed 0's is `front-motionclip`, so the input
  changed with the seed. Both quiff verdicts are contact-sheet judgements, not full size. **The
  app still offers the quiff at seed 4; app and quiff unchanged.**
- **THE THREE-ANGLE JUDGEMENT IS REOPENED (SPEC §8, 2026-09-28).** The 24 September "acceptable as
  is" was judged on a small contact sheet, the same thing that hid the pointy buzz. Studio's
  one-haircut-three-sides promise is unverified for every style. **Before any more style work:**
  crop fade and Long curtains, seed 0, all three angles, at full size one angle at a time
  (`tools/studio-spike/generated/fullsize-{1-front-motionclip,2-left34,3-right34}.png`, existing
  images). **Judged: Long curtains is consistent across all three angles**, the first style
  verified at full size; **crop fade is inconsistent** (front short and not swept, both ¾ swept
  over) **and ships in the app despite not keeping the promise.** Open, no mechanism proposed:
  what separates curtains (which has a direction too, a middle parting) from crop fade and the
  quiff. The §11 approval's date checked against the commits: 24 September (`297ef9a`), as
  recorded. A rise measure was built and failed
  its check (buzz and Long curtains overlap), so it is not reported. **Testing level A, decided:** six seeds on the
  front photo by the worst result, then the three angles at seed 0: 9 generations, ~45 s
  (27-90 s) per style if its first wording passes, +6 per failed wording. No wording written,
  nothing generated. **On hold: no new styles until what exists is verified (below).**
- **What "consistent" means (reporter, 2026-09-28): would a barber say these three photos show
  the same haircut?** Judged by the reporter, at full size, one angle at a time. No numeric
  threshold: the failed rise measure showed what inventing one costs. A contact sheet is not a
  consistency judgement. Recorded in SPEC §8.

**NEXT (reporter, 2026-09-28): verify what exists, not new styles. In order, each costed and
approved before anything runs:**
1. **Judge a three-angle set captured in the actual app.** Every verdict so far used the spike's
   three frames from one clip; the app crops differently (up to 157 px of 1024 off the spike's
   centre on a ¾ turn, accepted 2026-09-26) and captures a new frame each time. Style is picked
   after capture, so one captured set serves every style. Cost at 3-10 s per image: **one style,
   3 generations, 9-30 s** (measured three-angle sets cost 9-14 s: section 11's rows 13 / 9 / 9 s,
   the quiff's seed 0 row 14 s); **all three styles, 9 generations, 27-90 s** (section 11's nine:
   31 s). Judged at full size, one angle at a time, from the downloads.
2. **Long curtains on a second seed, three angles.** Its consistency rests on one seed and one
   clip. `run.py` on `front-motionclip`, `left34`, `right34` (the seed 0 set's own frames, so
   only the seed changes): **3 generations, 9-30 s.** No existing image can stand in: section 10's
   other seeds are on `front.png`, which is exactly the mismatch the quiff rows had.

**Both RAN and JUDGED (2026-09-28, full size, barber test; spike doc section 17):**
1. **App set: generated by the reporter, all three styles from one captured set, 9 generations,
   31 s** (284 → 253 s). Full-size images, one per angle: `generated/fullsize-app-{1-front,
   2-left,3-right}.png`. **The app downloads results only, not the captured frames**, so there is
   no input tile and no id(same); length only. The downloads (`studio-*-seed*.png`) are gitignored
   wherever they land; copies in `generated/app-set-2026-09-28/`. **Judged:**
   - **Crop fade: not consistent.** ¾ views the same haircut; the front has **an upside-down V
     spiking up in the middle**, the same artefact as the quiff's seed 2: **a pattern on front
     angles across two styles.**
   - **Long curtains: consistent** again.
   - **Textured quiff: consistent across the angles, but much more gelled and spiked up** than
     the spike's quiffs.
2. **Long curtains seed 1: 3 of 3, 12 s charged (6, 3, 3; 253 → 241 s).** Seed 1 is **the
   reporter's earlier best for the original curtains wording** (section 10, 19 September:
   "original: seed 1 best"). *(Corrected: `89859e0` first recorded it as arbitrary.)* id(same)
   0.72 / **0.58** / 0.66 (seed 0: 0.72 / 0.71 / 0.66; the seed 0 control reproduced section 11
   exactly). Full size, input then seed 0 then seed 1: `generated/fullsize-curtains-seeds-
   {1-front-motionclip,2-left34,3-right34}.png`. **Judged: holds across the angles on seed 1 as
   well.**

**Long curtains is VERIFIED consistent**: three full-size judgements (spike frames at seeds 0 and
1, an app capture at seed 0) plus the 24 September contact sheet. The only v1 style that is.

**FINDING: the input photo changes the result, and it was never tested.** The quiff at the same
wording (Q1s) and the same seed (4) came out differently on the reporter's app capture than on
the spike's frame; the pipeline is deterministic for a fixed input, so the photo is what
changed. Consequences (reporter): **every wording verdict so far was made on one input photo
(`front.png`) and may not transfer**, and **the crop-centre decision ("revisit only if the output
looks wrong", handoff) now qualifies for revisiting.** **Nothing changed or generated on it yet
(reporter: wait).**

**Metrics environment now permanent:** `tools/studio-spike/requirements-metrics.txt` (pinned
freeze, Python 3.11.9, model hashes, and the control values a new environment must reproduce).
The venv it was taken from sat in a temporary scratchpad, and by 2026-10-18 it was broken; it is
rebuilt from the file as `tools/studio-spike/.venv-metrics` (gitignored), controls exact.

**Aside (2026-10-18, reporter's request): twelve suggested styles** on the front photo, seed 0,
12 of 12, **54 s** (spike doc section 18; images in `generated/suggestions/`). Exploratory, not
v1 style work. The Space had been asleep; a restart reached RUNNING in 48.9 s. Then **the model's
own pick**, an open prompt naming no style, seeds 0-7: 8 of 8, **35 s**; all eight are the same
haircut (short faded sides, dark spiky top), so an open prompt gives this model's one default,
not a range (Claude's reading; `generated/suggestions/open/`).
- Quota: **209 s left on 2026-10-18** after both runs; the day resets about 22:32 NZST on
  2026-10-19 (24 h after its first GPU call). Admission needs 30 s left per call.
- **The verification work is paused, not finished**, at the reporter's say-so; it resumes from
  the FINDING above, with nothing changed on it yet.

**Done: the Studio UI's first run against the real Space, by the reporter** (one Generate press:
about 3-10 s of the account's 300 s). The yaw targets and the crop centre are decided (handoff,
"Studio UI, first build"). **The approved PNG vs JPEG input comparison on the reporter's face
has NOT run** (checked 2026-09-28): the app encodes PNG only and every logged spike generation
used a PNG input. It is not in the verification order above. (The list below keeps its numbering
because the handoff cites items 4, 6 and 7.)

1. **UI design work, started 2026-09-19.** Preset values are frozen unless the reporter says
   otherwise. What has been done since is not recorded here; the Mirror open items are in the
   handoff at the top, none scheduled.
2. **Not scheduled, measured 2026-09-18:** readback is ~4ms of an ~8.5ms loop body; the landmarker is what grows in the slow state (~4ms to ~20ms per
   frame).
3. **The canvas backing-store fix.** Sized from the video rather than from displayed size x
   `devicePixelRatio`. Scoped in SPEC §8, not started, and independent of the colour work.
4. **FINISHED, and its deployment purpose PARKED (scope change 2026-09-26): the no-image billing
   probe. R1-R4 run. HEADLINE: a logged-out caller hits a RUNS limit** (2026-09-24,
   `tools/billing-probe/`, spike doc section 12). A public ZeroGPU Space with no image input, plus a
   static page on Cloudflare Pages that calls it from a browser, to measure whom a browser call is
   billed to, whether CORS works from a third-party site, and what a logged-out visitor gets per
   day. Option B rests on that billing, and it is unmeasured. **Step 0 ran (2026-09-24) and is
   blocked:** a third ZeroGPU Space is refused ("Free users are limited to 2 ZeroGPU Spaces"), so
   the paused qwen still holds its slot; the qwen-to-CPU fallback is refused ("Without a PRO
   subscription, you can't downgrade this Space to cpu-basic"); and a free account cannot host a
   Gradio Space on CPU at all. **Resolved by the reporter: qwen's Space is reused, renamed
   `haircut-billing-probe`.** Uploaded, started (RUNNING after 95.3 s, Gradio 6.28.0, no image or
   file input), telemetry off checked three ways and `/config` reporting `analytics_enabled: False`
   before and after going public, and **public since 2026-09-24**. No endpoint called yet. **Next:
   the reporter deploys `tools/billing-probe/page/` to Cloudflare Pages, then R1 and R2 only, then
   stop.** **Done 2026-09-24** (spike doc section 12, "R1 and R2, with the Python controls"):
   - **A browser call from a third-party site carries an IP token**: visitors are billed to their
     own network. Option B's assumption holds for this origin, Chrome 153.0.8010.53 on Windows,
     and this network. Controls: `identity` gives `user` with a token and `ip` without, so the
     endpoint discriminates.
   - **`credentials: include` fails at CORS** (the Space sends no
     `Access-Control-Allow-Credentials`), so a visitor's Hugging Face sign-in never reaches the
     Space from our site. R2 did not test what it was meant to; recorded as "this browser only".
     Everyone is billed as an IP. `gpu-budget`'s "sign in to raise the limit" is corrected: it
     would need HF OAuth, which nothing has planned.
   - **The IP allowance is more than 120 s**: a 120 s quota check was granted twice (browser and
     Python, logged out; the logged-in control confirms the 1.5 factor, so it really was 120 s).
     The documented 2 min does not describe an IP-token caller. **Every per-day figure that
     rested on 120 s is marked unknown.** The account read 267 s before and after, unchanged.
   - **Granted checks are not free**: each probably spent a couple of seconds of the home IP's
     allowance (unmeasured).
   - **Decided: drain and count, not search down** (a granted check spends ~2 s of the allowance
     it measures). **Instrument revised and the Space re-uploaded** (2026-09-24, telemetry still
     off): the quota check makes no GPU call for an `ip` caller; Burn and Drain send burns only;
     the drain reads the remainder from the refused burn and logs a summary; its cap is a
     **safety limit of 100 burns** (~600 s, twice the largest documented free allowance), not an
     estimate. **The page must be re-deployed** before any run.
   - **Second revision (2026-09-24, built, not run; Space re-uploaded, telemetry still off,
     restart 421.4 s):** the burn takes a declared duration, and **the drain reads the seconds
     left wherever the runtime states them**: a burn declared high is either an ordinary burn
     (admitted) or a free reading (refused for asking more than is left). Readings exist only once
     the seconds left fall below the reading rung; burns before that are counted, not costed, and
     the doc says so plainly. Every burn after the first reading is costed in the drain itself.
     **Stop rule: any failed or erroring burn stops the drain**, since a failed call can still be
     billed.
   - **R3 redefined and built** (`control.py r3`, logged in only, account quota, never the IP's):
     illegal-refusal cost, reading-burn check, three ordinary burns and one high-declared admitted
     burn, each bracketed by free readings; same stop rule; needs 60 s of account quota to start.
     Estimated 25-40 s of the account's 300 s. **R3 runs before R4, not instead of it.**
   - **R3 run 2026-09-24, complete, 30 s spent** (267 → 237 s; spike doc section 12, "R3 result").
     Illegal-duration refusal **0 s**; reading burn stated 267 s, the same as the quota check, **0 s**
     (and a second observation that requested = left is refused); ordinary burns charged **7, 7
     and 9 s** for the same ~6.0 s hold, so burns are not charged alike; a burn declared 100 s but
     admitted charged **7 s**, so declaring high did not change the charge, though its handler took
     12.57 s against 7.05-8.77 s (unbilled, unexplained, likely queueing). Both drain assumptions
     held, one sample each. **R4 waits for the reporter's go-ahead** on a day this network's
     allowance is not needed.
   - **Page bug fixed (2026-09-24), nothing sent or spent:** every call threw `ReferenceError`
     (a `data` variable used before its declaration, introduced in the second revision; `node
     --check` passed it). Failures are now labelled by what the page observed (`fetch-rejected` /
     `page-error` with `request_sent`), not "CORS or network". **`node
     tools/billing-probe/simulate.mjs`** runs the real page against a simulated Space with no
     network (identity, both drain cases, the stop rule): all pass, and it fails on the broken
     page. **The page is ready to re-upload.**
   - **R4 run 2026-09-24 (23:57 NZST): stopped by a RUNS limit after one burn.** The drain read
     178 s left (reading burn at 180 s requested; 240 s was illegal, so the logged-out per-task
     maximum is 180-239 s), ran one burn (held 6.01 s, handler 23.43 s), and the next two calls
     were refused: **"You have exceeded your ZeroGPU runs limit."**, no seconds, no reset time.
     It was the IP's third admitted run of its day (R1's and the Python control's granted checks
     came first; "Try again in" dates the IP's day to R1). **Consequences, recorded:** every
     per-day image figure (13, 16, 19 and the rest, both columns) was derived from seconds and
     is **VOID**, not revised; the documented "logged out 2 min/day" is wrong for an IP-token
     caller (at least 178 s); **option B's assumption that visitors get a usable number of images
     a day is UNVERIFIED.** The drain measured **no per-burn cost** (the reading after the burn
     was refused by the runs limit). Two instrument faults found, not fixed: the Space files the
     runs-limit refusal as `refused-exceeded`, so the drain wrongly logged `finished: true`; and
     `allowance_s_if_read_before_spending` means "before this drain", not the day.
   - **SETTLED (reporter, 2026-09-26): the limit that bites a logged-out visitor is the RUNS limit,
     not seconds.** Hand test: 3 burns back to back, the 4th refused with the runs-limit message,
     seconds unspent (reporter's figure ~160 s; whether read or computed is to be confirmed from
     the log, which is not yet in the doc). **Both days show three admitted runs, then the limit**
     (24 Sep: two granted checks and one burn). Recorded as consequences: per-day image figures
     from seconds are **void**; the seconds allowance is **near-irrelevant** for logged-out
     visitors; **the drain measured the wrong limit** (it measures seconds). **Wrong theory, not
     to repeat:** that refused calls used up the runs budget (today's 3 runs had no refusals
     before them; on 24 Sep the refusals came in the same burst and did not stop the run).
   - **PARKED with hosting (2026-09-26), was open: how long until a logged-out caller's runs come
     back.** It matters only to a hosted app. Nothing is built for it. (`server/app.py`'s
     `quota_check` files a runs-limit refusal as its own outcome; the billing probe's own parser,
     noted next, was never fixed.) (Hand-test note: until the parser is fixed, read a refusal's
     `message`, not its `outcome`.)
   - **Product fact, not a bug: the allowance is per IP**, so everyone on one network shares it; two
     friends on the same wifi share one day's images. Consequences for Studio (visitors arriving
     with the day spent, shared IPs at offices, cafés and mobile carriers, the reset being the
     network's, the copy) are in the spike doc, section 12. Not solved. R2's cookie result is "this browser only".
   **R4 drains the logged-out allowance for the reporter's whole home IP: anyone else on that
   network is affected for 24 hours.** If R1 shows a browser call carries no quota token, option B
   is sunk and R3/R4 are pointless. The failure-mode inputs stay held.
5. **SPEC amended (2026-09-24, approved by the reporter):** §6's model row is now FLUX.2-klein-4B
   (instruction-based, not Stable-Hair class); §3's Mirror bullet and §7's v1 line now say no colour
   suggestion in v1, matching D7/D11; §8's three-angle item is resolved (acceptable, no pinning;
   §3's UI caveat stands). Later the same day, §6's quota note: a paused ZeroGPU Space still
   counts, and a free account cannot host a Gradio Space on CPU (402, measured). Then §6's Studio
   backend row and quota note: visitors are billed by IP (a browser call from our site never carries
   a sign-in), and the IP allowance is more than the documented 2 min, size unknown. Each amended
   line carries its date.
6. **RESOLVED (2026-09-26): the probe's slot was taken over for the Studio Space**
   (`haircut-studio`, piece 2). Both slots are now taken: `haircut-spike-klein` and
   `haircut-studio`. The analysis as it was recorded before that:
   **Open, not solved: the production Studio Space needs a ZeroGPU slot** (recorded 2026-09-24). A
   free account has two, every Gradio Space takes one (SPEC §6), and today they hold klein (the
   spike) and the billing probe. The choices:
   - **Reuse klein**: turn `haircut-spike-klein` into the Studio server (instrumentation stripped,
     decision 5's deletion built, the three styles, then public last). Costs: no new slot; but the
     spike Space is gone as a measuring instrument, so any later model or timing test has to share
     the production Space or wait for the probe's slot. Its repo history, including the removed
     token endpoint, becomes part of a public Space.
   - **Replace klein**: delete it and create a fresh production Space from `server/`. Costs: a
     clean repo and a name that says what it is; loses nothing measured (all in the spike doc and
     git), but deletion is irreversible, and the rebuild and first cold start (~60-100 s, 16 GB of
     weights) are paid again.
   - **Free a slot**: after the probe runs, delete or reuse the probe Space (ex-qwen) for
     production, keeping klein as the spike. Costs: qwen can then only come back by giving up
     another slot; while production and klein coexist, there is no slot for any other test Space.
   - PRO (10 slots) is excluded by the zero-cost constraint.
7. **PARKED, out of scope for v1, revisit only if this is ever hosted (2026-09-26).** Kept as it
   was, except that **checklist item 5 (the camera-path grep) and decision 1 stay live**
   (reporter, 2026-09-26: both protect Mirror's claim, which stands). The grep has not been run.
   **Studio privacy, pre-launch** (`docs/studio-privacy-decisions.md`), none started, each needing
   the reporter's say-so:
   - checklist items 4 and 5 (self-hosted fonts and scripts; the camera-path grep), which need no
     Space and no generation;
   - decision 5's implementation for the generated image, then one generation to measure that both
     files are gone;
   - review of the drafts (consent, frame approval, privacy statement);
   - promoting decisions 1–8 from the note to SPEC or an ADR;
   - still open: how "adults only" is asserted, what a rejected frame does, one flow or three, the
     privacy contact.

**Parked or dropped, so they are not picked up by accident:** all Studio privacy, consent,
retention and deployment work is parked (scope change, 2026-09-26; revisit only if hosted). The
billing probe is finished. The extension bound is dropped.
Window tracking is parked. The still-head per-side lighting split is open but not scheduled.

Judged by eye and closed: 1080p is visibly sharper. The flat colour blocks are **accepted**, not
gone: small intermittent dark patches remain, and the reporter judged them acceptable. The
ramp extension is confirmed on screen by `rendered.spec.ts`; it was subtle, not missing.

---

## The six measurement traps

Every one of these produced a confident, plausible, wrong number that was reported before it
was caught. Several were made twice. Full write-ups with the numbers are in the
`camera-testing` skill; this is the index.

**1. Warmup inside the measured window.** A model's first inference costs ~1.9s against a
steady-state ~1ms. Reported as 19.02ms; warming the models first moved it to 0.97ms — a 20×
error. Caught only because a phase table's residual went arithmetically negative. Keep a
residual in any breakdown.

**2. Averaging two quantities over different denominators.** `landmarks` was averaged over
invocations while `iteration` was averaged over frames, at 10Hz against 30fps, and the two were
being subtracted. Record a zero on frames where the work did not run, and publish per-invocation
cost separately.

**3. A rolling window shorter than the thing being measured.** Face-detection rate used a
120-sample window holding half a clip, so it reported which part of the clip the window happened
to sit in — 0.36 and 0.72 on consecutive identical runs. **When you find this, re-check every
number the same instrument produced**: the colour fixture table had the same defect and a whole
ADR had been written to explain the gap it created.

**4. The variable did not vary, because the code under test overrode it.** A resolution sweep
across three fixtures returned a flat table. It was flat because the app asks for
`width: { ideal: 640 }` and Chrome honours that by scaling a 1080p source *down* — three
identical runs with three different filenames. Record the *achieved* value of the independent
variable in every row and check it varied before reading the dependent one.

**5. An estimate stood in for a measurement.** Four separate plans rested on estimates that
measurement then moved, including "16–20 min is pipeline startup" which measured 6.3 of 26.6
minutes. An estimate is for deciding *what to measure*. It is never the input to what gets
built.

**This fired again, inside the task written to avoid it.** The preset width anchor first shipped
at 0.350, a "~0.35" carried forward from before the measurement existed — the floors were
computed as `high − 0.35` and the table was then read as agreeing rather than as the source. It
coincides with the raw p5–p95 mean (0.349) and *not* with the normalised mean (0.368) the shader
actually divides by, so the realised slope was 0.95 while the write-up called it 1.00. Corrected
to 0.368 before it was ever judged by eye, which is the only reason it cost nothing:
**approving an estimate by eye ratifies it**, and eight approved values anchored to nothing is a
worse state than eight unapproved ones. **The tell: the number existed before the instrument
did.** When a value survives a measurement
unchanged, check whether it was derived from it or merely compatible with it — and say which in
the write-up, because a coincidence presented as an anchor is worse than an admitted estimate.

**6. The benchmark did not run under the conditions of the thing it predicts.** A shader change
was A/B'd with a fresh browser per measurement, read 30fps on both versions, and was reported as
free. The gate that was failing measures the ninth test in one browser, where the GPU has
downclocked and inference has stepped from ~12ms to ~25ms — at full clock a small cost is
invisible, at 25ms of a 33.3ms budget it decides the assertion. **The tell: the control run —
the actual failing thing, on unmodified `HEAD`, under the same conditions — was available the
whole time and would have settled it first.** Reach for the control before building a benchmark;
a purpose-built benchmark encodes your hypothesis about the mechanism, and the control does not.

Its corollary was learned the hard way an hour later: **calibrating a threshold is itself a
measurement and this trap applies to it.** The replacement frame-rate gate had its floor set from
a fresh-browser harness, and the floor then failed at suite position 9 — the same error, inside
the fix for the same error. Calibrate a gate from data the gate itself emits: log the statistic
on pass as well as failure and take the floor from real runs.

### Two environment effects that look exactly like regressions

Not traps in the same sense, but they cost hours here and they will recur on this machine.

- **The GPU downclocks over a long run.** `gpuInference` steps from ~12ms to ~25ms after a few
  page loads and stays there. Frame rate holds at 30 until the budget is tight, so the failures
  cluster in the back half of a run and never reproduce in isolation.
- **A GPU-bound screensaver starts *because* an unattended suite run looks idle.** Measured at
  9.8% GPU 3D plus 8.3% video processing, 22.1% total against 1.3% clean. Stop the running
  process first, *then* set the display-awake flag — that flag prevents a screensaver starting
  and does nothing to one already running, and getting the order wrong made a shader change look
  responsible for five failures.

---

## Conventions that are easy to violate by accident

The full set is in `CLAUDE.md` and the four skills. The ones most often broken in practice:

- **Never edit source while a suite run is in flight.** Vite hot-reloads into whichever fixture
  is executing, and the pass count then means two things. This was violated three times in one
  session *after* being written down, which says the prohibition alone does not hold: a run is
  7–9 minutes of enforced waiting and the obvious way to use it is to work on the files under
  test. While a run is in flight the safe work is anything the dev server does not serve —
  `docs/`, `.claude/skills/`, commit messages, reading, planning. Decide before starting the run
  whether the next step needs `src/`, because that decision is much harder to make well eight
  minutes in with a finished thought in hand.
- **Anything smoothed, lagged or accumulated gets measured as a distribution, never a point
  estimate.** Three wrong conclusions have come from single readings that happened to sit near
  the end of their range.

  **Its corollary, learned settling the black-block fault: check the instrument can see the
  thing before you run it.** The written next step for that fault was to read `clampedFraction`
  and `clampedSides`. Both are latest-reading diagnostics of a lagged quantity — the first half
  of the error — but the deeper problem is that `windowFit` compares *normalised* samples against
  the *normalised* window, so those statistics are internally consistent and **blind by
  construction to the raw-versus-normalised mismatch they were nominated to test**. They would
  have produced a number, it would have looked like evidence, and it would have been about
  something else. The instruments that could see it, `windowOffsetLow/High`, already existed and
  were printed only by `window.spec.ts`, which runs against the six.

  **Say which quantity an instrument is in before nominating it as the test for a hypothesis**,
  the same way `docs/SPEC.md` §4.8 says which space a width is in before anchoring to it.
- **Check what space a number is in before anchoring anything to it.** The preset envelopes are
  absolute output lightness; the widths that anchor them are D6-normalised. They are close
  enough to look interchangeable and are not (SPEC §4.8). The related trap is anchoring the
  wrong *quantity*: level cannot be anchored from these fixtures at all — within-shade raw p5
  spans 0.211–0.398 and the backlit black-haired fixture measures lighter than dark blonde —
  and only width can.
- **A tolerance goes against the sd of the statistic, not of its inputs — and the fix is never
  to widen the bound.** Reduce the noise instead; averaging n readings cuts its sd by `√n`.
- **Colour arithmetic in OKLab, never sRGB.** The D6 division is the exception that proves it:
  it happens in LMS *before* the cube root, because doing it in OKLab leaves a `k^⅓` term and
  the measurement stays contaminated by the room.
- **No frame from Mirror mode leaves the device, ever.** See the `privacy-boundary` skill.
