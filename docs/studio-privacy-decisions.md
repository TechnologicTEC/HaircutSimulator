# Studio privacy decisions (recorded 2026-09-24, not yet in SPEC)

> **PARKED (2026-09-26): out of scope for v1, revisit only if this is ever hosted.** Scope change by
> the reporter: the app is **local-only, for the developer on his own machine**. No hosting, no
> public Space, no other users. So the consent flow, the privacy statement, the retention policy,
> the deployment options and the pre-launch checklist below are **parked, not deleted**. Every
> measured finding they rest on stays as recorded (spike doc sections 12 and 13).
>
> What the scope change settles:
> - **Option B is off.** Nothing goes public. The app runs locally and calls klein with the
>   developer's own token, so generations bill **his account's 300 s a day**, not the logged-out
>   runs limit. A browser call through the Vite proxy is measured to bill the account (PROGRESS,
>   piece 1); whether accounts have a runs limit of their own is unknown.
> - **The billing probe is finished.** Its Space slot is now the private Studio Space
>   `Delta247/haircut-studio` (PROGRESS, piece 2). The Cloudflare page is no longer used.
> - **`server/` does not delete frames in the handler** (decision 5 is parked): Gradio keeps both
>   images about 2–3 minutes, and a restart clears them.
> - **Mirror's rule still stands: no frame, no derived image and no mask leaves the device in
>   Mirror mode.** That is a product claim, not a legal one, and the `privacy-boundary` skill's
>   camera-path rules keep applying to it.
>
> **Kept live, not parked (reporter, 2026-09-26):** decision 1 (Studio's capture path kept separate
> from Mirror's) and checklist item 5 (the camera-path grep). Both exist to protect Mirror's claim,
> which stands. Everything else below is parked.

Decisions taken by the reporter about how Studio handles the user's face. **None of these is in
`docs/SPEC.md` yet, and none is implemented**: `src/studio/` is still empty, and `server/` (built
2026-09-26) implements none of them. This
note exists so the decisions are written down before the consent copy and the retention policy are
drafted. Promoting them to SPEC or to an ADR in `docs/decisions/` is a separate task.

Background measurements are in `docs/spikes/studio-generation.md`. The rules these decisions sit
under are in the `privacy-boundary` skill.

## The decisions

1. **Studio has its own camera capture, separate from Mirror.** It captures the three views
   (front, left three-quarter, right three-quarter) itself. It does not reach into Mirror for them.
2. **Each frame is shown to the user for approval before it is sent.** Capture and send are
   separate steps: the user sees the exact frame that would leave the device, and approves it.
3. **Results are download-only in v1.** No sharing, no upload-to-anywhere, no gallery, no link
   generation. The user can save the image they get back, and that is all.
4. **The app is for adults only.**
5. **Retention: the Space deletes both files in the handler, immediately after generation**
   (decided 2026-09-24). Both the uploaded photo and the generated image, not left to Gradio's
   2–3 minute cache pruning (spike doc section 13). This is so the `privacy-boundary` rule
   ("frames are deleted server-side after generation") holds as written, and the copy needs no
   2–3 minute claim. Deletion runs on the error path too, not only on success.
6. **Consent once per session, approval every frame** (decided 2026-09-24). The consent screen is
   shown once per session, before the first send. Frame approval (decision 2) is a separate step,
   shown for every frame. The two are not merged into one button.
7. **SPEC §3's UI caveat on angle consistency stands** (decided 2026-09-24). The reporter judged
   all three angles consistent (spike doc section 11), but on one person, one clip and one seed,
   so the UI still says consistency across the three views is imperfect.
8. **The privacy copy says the photo is processed overseas** (decided 2026-09-24). The
   `privacy-boundary` skill cites the NZ Privacy Act 2020, which has rules on disclosure outside
   New Zealand. The copy states where the processing happens as a fact. It gives no legal opinion.

## What these do not change

**Mirror's rule is untouched: no frame, no derived image and no mask leaves the device in Mirror
mode.** Studio remains the only path that transmits, and only after the explicit approval in
decision 2.

**Studio's capture path must not reuse Mirror's frames.** Not the video element's frames, not the
segmentation masks, not any buffer or canvas Mirror has touched. The two capture paths stay
separate in the code, so that a frame which entered the app for Mirror can never be the frame that
leaves it. This is the implementation constraint that decision 1 exists to create; a shared frame
buffer would break it silently, which is exactly the accident the `privacy-boundary` skill warns
about.

## Implementation constraint on decision 5 (found while recording it)

**The handler cannot delete the generated file as things stand, because it does not exist yet.**
Gradio writes an image output to its cache *after* the handler returns, during postprocessing
(`gradio/processing_utils.py:191`, `save_pil_to_cache`; spike doc section 13). The uploaded file is
different: Gradio writes it *before* the handler runs, so the handler can delete it (in a `finally`,
so a failed generation deletes it too).

So for decision 5 to hold for the generated image, the Space has to return it in a way Gradio does
not write to disk, for example as encoded bytes in a non-file output, or delete it after delivery
by some other mechanism. Which one is not decided. Either way, **the copy below is only true once
this is built and measured**: one generation (the developer's face only), then a request for both
file URLs, expecting both to be gone.

Also to check at that point: Gradio moves the upload from its upload directory into the cache
(`routes.py:2091`, read in source). If that is a copy rather than a move, a second file remains
that the handler does not know about.

## Also decided

- **The v1 deployment path: option B.** See "v1 deployment" below. The problem it solves: the Space
  is private, so every call needs a secret token, and a static frontend cannot hold a secret.
  Anything shipped to the browser is readable by whoever loads the page.
- **Access control: a simple password gate is the reporter's choice.** **A password checked in the
  browser is deterrence, not security.** The check, and anything it guards that the page already
  holds, are both in the user's hands. It keeps casual visitors out; it does not protect a secret
  token and it is not an authentication boundary. What it can and cannot be relied on for is open.

## Open, and deliberately not decided here

- The consent copy and privacy statement: **drafted below, for the reporter's review.**
- How "adults only" is asserted to the user, and where.
- What the approval step looks like, and whether a rejected frame is discarded immediately.
- Whether the three views are captured in one flow or one at a time, and what the quota cost of
  three generations is told to the user (see the spike doc, sections 6 and 11).
- How decision 5 is implemented for the generated image (above).
- **Retention facts** are recorded in `docs/spikes/studio-generation.md`, section 13: what the
  Space writes to disk and for how long, what survives a restart, what Hugging Face documents and
  what it does not. The consent copy has to match those facts, and the honest gap in them is that
  Hugging Face's own infrastructure logs are invisible from here.

## v1 deployment

The frontend is a static site (SPEC §6: Cloudflare Pages or GitHub Pages). The Space is private, so
calls to it carry a secret token, and a static page cannot keep a secret. Three ways out were put
up; **option B is decided**.

| | What it needs built | Quota cost | Which rule it satisfies or strains |
|---|---|---|---|
| **A. Local only** — run the app for people shown in person, publish nothing | Nothing beyond the app itself: it runs from `npm run dev` or `dev:lan`, calling the private Space with the developer's own token | **Every generation bills the developer's own 5 min/day.** Three angles for one visitor is ~10 s of it (spike §11), so the day's quota is a handful of visitors | Satisfies SPEC §8 (no public deployment, so consent flow and retention policy are not yet due) and the `privacy-boundary` skill by avoiding the question. **Strains SPEC §6**, which assumes quota bills the visitor. Not a product, a demo |
| **B. Public Space (decided)** — publish the static site, make the Space public once the copy exists | Consent flow, retention policy, privacy statement. Then the Space's visibility flips to public and the token disappears from the frontend entirely | **Each visitor's own network is billed**, as SPEC §6 assumes: **measured 2026-09-24** from a third-party site in Chrome 153 (spike doc section 12, R1): the call carries an IP token. The IP allowance is at least 178 s; a visitor's Hugging Face sign-in never reaches the Space from our site (CORS), so everyone is billed as their IP. **But a logged-out caller also meets a runs limit** (R4: refused after its third admitted run of the day with ~170 s left), so **whether a visitor gets a usable number of images a day is unverified**. Costs the developer nothing | **This is what SPEC §6 describes.** SPEC §8 allows it only after "consent flow and retention policy required before any public deployment", which is exactly the order below. The `privacy-boundary` skill's Studio rules apply in full: explicit consent, deliberate capture, stated retention that is true, no third-party endpoint unnamed in the copy |
| **C. Proxy holding the token** — static site stays public, Space stays private, a free proxy in between | A proxy service, its own deployment and secret storage, plus rate limiting so the token is not abused | Every generation bills **whatever account the token belongs to** — the developer's 5 min/day — because the visitor is invisible behind the proxy. **Directly contradicts SPEC §6** | **The proxy would see every image.** That makes it a third party in the path, which the `privacy-boundary` skill permits only if named in the consent copy, and adds a second place where frames could be logged or retained — with no way to verify what it does. Strains the boundary hardest of the three |

### Decision: B, and the order matters

**Option B is chosen because the quota bills each visitor, as SPEC §6 assumes.** Neither A nor C
does: both spend the developer's own 5 minutes a day, which does not scale past a handful of
people. **Since (2026-09-24, spike doc section 12, R4): option B's further assumption, that a visitor gets a usable number of images a day, is UNVERIFIED.** A logged-out caller was refused by a runs limit straight after its third admitted GPU run of the day, with seconds still left. Whether that limit is per day or a short window is the open question. **Measured before that (R1):** a browser call from another
site carries an IP token and is billed to the visitor's network, for that origin, Chrome
153.0.8010.53 and that network. Other browsers and networks are untested.

**The Space goes public last.** The order is: consent copy written and implemented, privacy
statement published, *then* the Space's visibility changes. Not before. This is SPEC §8's condition
("consent flow and retention policy required before any public deployment") and it is the reason
nothing here makes the Space public today.

**A public Space can be called directly, so the password gate protects the site, not the images.**
Once the Space is public, its endpoint answers anyone who finds it; the password on the static site
does not stand in front of it. The gate keeps casual visitors off the *site*. It does not protect
the Space, the quota, or anything sent to it. **The consent copy must not imply that a password
protects the photo**, and the privacy statement must not describe the app as private or protected.

---

## DRAFT for review — not implemented, not in any UI

All three drafts below are **for the reporter to review and rewrite**. Nothing here is wired to
anything. Every factual claim is tagged with the item in `docs/spikes/studio-generation.md`
section 13, or the decision in this note, that supports it; claims that neither can support are
marked, or left out.

**Revised 2026-09-24** for decisions 5, 6 and 8: the 2–3 minute deletion is gone (the Space now
deletes in the handler); consent and frame approval are two separate screens; the overseas
processing is stated.

### 1a. Studio consent, shown once per session, before the first send

> **Studio sends your photos to another company's computer.**
>
> To restyle your hair, Studio sends the photos you approve to Hugging Face, which runs the
> graphics card that does the work. Hugging Face's servers are in the United States, so your photos
> are processed outside New Zealand. There is no way to do this part on your device.
>
> **You approve every photo first.** Studio shows you each shot before anything is sent. If you do
> not approve it, it is not sent.
>
> **What happens to a photo you send:** the server deletes it, and the restyled picture it makes,
> as soon as the restyle is done. Neither is ever added to our code, and we never keep them for
> training, for debugging, or for anything else. The restyled picture comes back to your browser
> for you to download.
>
> **What we cannot promise:** Hugging Face keeps its own records of requests to its servers. It does
> not publish what those records contain or how long it keeps them, so we cannot tell you, and we
> will not pretend otherwise.
>
> **Mirror mode is different.** Your camera video never leaves your device in Mirror. Only Studio
> sends anything, and only the shots you approve.
>
> Studio is for adults.
>
> [ Not now ]  [ I understand ]

### 1b. Frame approval, shown for every frame

> *[the captured frame, exactly as it would be sent]*
>
> **Send this photo?** This is exactly what will be sent to Hugging Face.
>
> [ Retake ]  [ Send ]

What "Retake" does with the rejected frame is still open (above).

**Claim by claim (1a and 1b):**

| Claim in the copy | Supported by |
|---|---|
| The photos leave the device, to Hugging Face | §13 "On the Space"; Hugging Face named as the third party per the `privacy-boundary` skill |
| Hugging Face's servers are in the United States; processed outside New Zealand | §13 "Hugging Face's side", "Where the Space runs": **[docs]**, and an inference from two sentences of the docs (personal accounts store in the US; a Space's runtime uses its storage region). Not measured. Decision 8 |
| You approve each photo first; not sent if not approved | Decisions 2 and 6. **Not built yet**: the copy cannot ship before the approval step does |
| This is exactly what will be sent (1b) | Decision 2. True only if the frame shown is the bytes sent, after any crop or re-encode. **Not built yet** |
| The server deletes the photo and the restyled picture as soon as the restyle is done | **Decision 5. Not built, and not yet possible for the generated image as the Space stands** (see "Implementation constraint on decision 5"). Must be measured before the copy ships: one generation, then both file URLs requested and gone |
| Never added to our code | §13 "What survives a restart", repo row: no image has ever been committed **[measured]** |
| Never kept for training, debugging or anything else | A promise about our own behaviour, matching §13 "Our own app" (writes nothing). It binds us, not Hugging Face, which the next paragraph says |
| The result comes back to your browser to download | Decision 3 |
| Hugging Face's records are undocumented | §13 "Hugging Face's side" and "What this cannot cover" **[docs]**, by absence |
| Mirror: camera video never leaves the device | Mirror's existing rule, unchanged. Not a §13 claim, and deliberately kept separate |
| Studio is for adults | Decision 4 |

**Left out on purpose, because section 13 cannot support it:** anything about what the *browser*
keeps. Every measurement in the spike went through the Python client, so browser caching is
unmeasured (§13, top). The copy therefore says the picture "comes back to your browser" and stops
there. **Also left out:** "restarting the server wipes it". With deletion in the handler it adds
nothing, and it is **[source]** only (below).

### 2. Privacy statement

> **Privacy**
>
> This app has two modes, and they treat your camera differently.
>
> **Mirror: nothing leaves your device.** Mirror shows your own camera with a hair colour applied.
> The video, the pictures it makes and everything worked out from them stay in your browser. They
> are not uploaded, not logged and not sent anywhere.
>
> **Studio: your photo is sent to Hugging Face, in the United States.** Studio restyles hair using
> a graphics card we do not own. When you approve a shot, that photo is sent to a Hugging Face
> Space — Hugging Face is a company that hosts machine-learning apps. Its servers are in the United
> States, so your photo is processed outside New Zealand. The work happens there and the restyled
> picture comes back to your browser.
>
> **How long your photo exists there.** The server deletes your photo, and the restyled picture it
> made, as soon as the restyle is done. The disk they are written to is also wiped whenever the
> server restarts. Nothing is written to a database, and no photo is ever added to our code or our
> repository.
>
> **What we do not do.** We do not keep your photos. We do not use them to train anything. We do
> not keep them to debug problems. We do not share them, publish them or sell them. The restyled
> picture is yours to download; we do not keep a copy.
>
> **What we cannot see or promise.** Hugging Face runs the servers and keeps its own records of
> requests, in the ordinary way any web service does. It does not publish what those records hold
> or how long it keeps them. We cannot inspect them and we will not make promises about them. If
> that matters to you, do not use Studio: Mirror works without sending anything.
>
> **Who this is for.** This app is for adults.
>
> **Questions.** [contact — to be decided]

**Claim by claim:**

| Claim | Supported by |
|---|---|
| Mirror sends nothing | Mirror's rule, unchanged, and the `privacy-boundary` skill's forbidden list for the camera path. **Its pre-launch check, the camera-path grep, is still open** (below) |
| Studio sends the approved photo to a Hugging Face Space | §13 "On the Space" |
| In the United States; processed outside New Zealand | §13 "Where the Space runs" **[docs]** plus inference, not measured. Decision 8 |
| Deleted, with the restyled picture, as soon as the restyle is done | **Decision 5, not built**; see the constraint above and the measurement it needs |
| Disk wiped on restart | §13 "On restart": "The cache will be deleted entirely when the server restarts", `gradio/blocks.py:1363` **[source]**. What was *measured* is narrower: the 19 Sep file returns 403 after restarts, which proves it is unreachable, not that it was erased. So this claim is **[source], not [measured]** |
| Nothing written to a database | True of the app: it writes nothing (§13 "Our own app"). There is no database in the stack (SPEC §6) |
| No photo added to code or repository | §13, repo row **[measured]** |
| We do not keep, train on, debug with, share, publish or sell photos | A promise about our own behaviour. Bounded by the next paragraph |
| Hugging Face's records are undocumented and outside our promises | §13 "Hugging Face's side", "What this cannot cover" |
| Adults only | Decision 4 |

**Not in these drafts, deliberately:** any mention of the password gate protecting photos. The
password protects the site only, and once the Space is public it can be called directly (above).
Also not in them: any legal characterisation of the overseas transfer (decision 8 states the fact
only).

---

## Pre-launch checklist (`privacy-boundary` skill): what is still open

The skill lists five things before any public deployment. Not done here, and not to be started
without the reporter's say-so:

1. **Consent flow implemented and tested** — copy drafted above, nothing built.
2. **Retention policy written, matching actual server behaviour** — decision 5 sets the policy
   (delete both files in the handler). It is not built, the generated image needs the change in
   "Implementation constraint on decision 5", and it must be measured on the running Space before
   the copy ships.
3. **Privacy statement published** — drafted above, not published.
4. **Self-hosted models and fonts** — **open, not checked.** MediaPipe's model files are already
   vendored into `public/models/` by `npm run vendor`, but no one has verified that the built app
   loads no font, script or style from a CDN at runtime.
5. **A grep of the camera path for the forbidden list** — **open, never run.** `src/mirror/`,
   `src/vision/`, `src/pipeline/` and everything they import, checked for `fetch`,
   `XMLHttpRequest`, `WebSocket`, `sendBeacon`, remote `Image.src`, analytics, error-reporting SDKs,
   CDN fonts or scripts, `console.log` of pixel data, and writes of frames to storage.

Items 4 and 5 are the two that can be done today, without the Space and without any generation.
