# Studio privacy decisions (recorded 2026-09-24, not yet in SPEC)

Decisions taken by the reporter about how Studio handles the user's face. **None of these is in
`docs/SPEC.md` yet, and none is implemented**: `src/studio/` and `server/` are still empty. This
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

## Open, and deliberately not decided here

- The consent copy itself, and the retention policy it must state truthfully.
- How "adults only" is asserted to the user, and where.
- What the approval step looks like, and whether a rejected frame is discarded immediately.
- Whether the three views are captured in one flow or one at a time, and what the quota cost of
  three generations is told to the user (see the spike doc, sections 6 and 11).
- **Retention facts** are recorded in `docs/spikes/studio-generation.md`, section 13: what the
  Space writes to disk and for how long, what survives a restart, what Hugging Face documents and
  what it does not. The consent copy has to match those facts, and the honest gap in them is that
  Hugging Face's own infrastructure logs are invisible from here.

- **The v1 deployment path: decided, option B.** See "v1 deployment" below. The problem it solves:
  the Space is private, so every call needs a secret token, and a static frontend cannot hold a
  secret — anything shipped to the browser is readable by whoever loads the page.

- **Access control: a simple password gate is the reporter's choice.** Recorded as decided.
  **A password checked in the browser is deterrence, not security** — the check, and anything it
  guards that the page already holds, are both in the user's hands. It keeps casual visitors out;
  it does not protect a secret token and it is not an authentication boundary. What it can and
  cannot be relied on for is open.

## v1 deployment

The frontend is a static site (SPEC §6: Cloudflare Pages or GitHub Pages). The Space is private, so
calls to it carry a secret token, and a static page cannot keep a secret. Three ways out were put
up; **option B is decided**.

| | What it needs built | Quota cost | Which rule it satisfies or strains |
|---|---|---|---|
| **A. Local only** — run the app for people shown in person, publish nothing | Nothing beyond the app itself: it runs from `npm run dev` or `dev:lan`, calling the private Space with the developer's own token | **Every generation bills the developer's own 5 min/day.** Three angles for one visitor is ~10 s of it (spike §11), so the day's quota is a handful of visitors | Satisfies SPEC §8 (no public deployment, so consent flow and retention policy are not yet due) and the `privacy-boundary` skill by avoiding the question. **Strains SPEC §6**, which assumes quota bills the visitor. Not a product, a demo |
| **B. Public Space (decided)** — publish the static site, make the Space public once the copy exists | Consent flow, retention policy, privacy statement. Then the Space's visibility flips to public and the token disappears from the frontend entirely | **Each visitor's own quota is billed**, as SPEC §6 assumes: 2 min/day logged out, 5 min free account. Costs the developer nothing | **This is what SPEC §6 describes.** SPEC §8 allows it only after "consent flow and retention policy required before any public deployment", which is exactly the order below. The `privacy-boundary` skill's Studio rules apply in full: explicit consent, deliberate capture, stated retention that is true, no third-party endpoint unnamed in the copy |
| **C. Proxy holding the token** — static site stays public, Space stays private, a free proxy in between | A proxy service, its own deployment and secret storage, plus rate limiting so the token is not abused | Every generation bills **whatever account the token belongs to** — the developer's 5 min/day — because the visitor is invisible behind the proxy. **Directly contradicts SPEC §6** | **The proxy would see every image.** That makes it a third party in the path, which the `privacy-boundary` skill permits only if named in the consent copy, and adds a second place where frames could be logged or retained — with no way to verify what it does. Strains the boundary hardest of the three |

### Decision: B, and the order matters

**Option B is chosen because the quota bills each visitor, as SPEC §6 assumes.** Neither A nor C
does: both spend the developer's own 5 minutes a day, which does not scale past a handful of
people.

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

Both drafts below are **for the reporter to review and rewrite**. Nothing here is wired to
anything. Every factual claim is tagged with the item in `docs/spikes/studio-generation.md`
section 13 that supports it; claims section 13 cannot support are marked, or left out.

### 1. Studio consent, shown before the first send

> **Studio sends your photo to another company's computer.**
>
> To restyle your hair, Studio sends the photo you approve to Hugging Face, which runs the graphics
> card that does the work. Your photo leaves your device. There is no way to do this part on your
> device.
>
> **You approve every photo first.** Studio shows you each shot before anything is sent. If you do
> not approve it, it is not sent.
>
> **What happens to the photo:** it is written to a temporary disk on the server while the work
> runs, and is deleted about two or three minutes later. Restarting the server wipes it. It is
> never added to our code, and we never keep it for training, for debugging, or for anything else.
> The restyled picture comes back to your browser for you to download. We do not store it.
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
> [ Cancel ]  [ I understand — send this photo ]

**Claim by claim:**

| Claim in the copy | Supported by |
|---|---|
| The photo leaves the device, to Hugging Face | §13 "On the Space"; Hugging Face named as the third party per the `privacy-boundary` skill |
| You approve each photo first | Decision 2 in this note. **Not built yet** — the copy cannot ship before the approval step does |
| Written to a temporary disk while the work runs | §13 "On the Space": both images are written by Gradio, `routes.py:2091`, `processing_utils.py:191` |
| Deleted about two or three minutes later | §13 "On the Space": `delete_cache=(60, 120)`, every 60 s for files older than 120 s. **Read in the source, not measured.** If this sentence stays, the timing should be measured first — one generation and a poll of the file URL would do it |
| Restarting wipes it | §13 "What survives a restart": measured, the 19 Sep file now 403s; plus `blocks.py:1363` |
| Never added to our code | §13 "What survives a restart", repo row: no image has ever been committed |
| Never kept for training, debugging or anything else | A promise about our own behaviour, matching §13 "Our own app" (writes nothing). It binds us, not Hugging Face — which the next paragraph says |
| The result comes back to your browser to download; we do not store it | Decision 3 in this note, plus §13: the generated image is in the same pruned cache |
| Hugging Face's records are undocumented | §13 "Hugging Face's side" and "What this cannot cover" |
| Mirror: camera video never leaves the device | Mirror's existing rule, unchanged. Not a §13 claim, and deliberately kept separate |
| Studio is for adults | Decision 4 in this note |

**Left out on purpose, because section 13 cannot support it:** anything about what the *browser*
keeps. Every measurement in the spike went through the Python client, so browser caching is
unmeasured (§13, top). The copy therefore says the picture "comes back to your browser" and stops
there.

### 2. Privacy statement

> **Privacy**
>
> This app has two modes, and they treat your camera differently.
>
> **Mirror: nothing leaves your device.** Mirror shows your own camera with a hair colour applied.
> The video, the pictures it makes and everything worked out from them stay in your browser. They
> are not uploaded, not logged and not sent anywhere.
>
> **Studio: your photo is sent to Hugging Face.** Studio restyles hair using a graphics card we do
> not own. When you approve a shot, that photo is sent to a Hugging Face Space — Hugging Face is a
> company that hosts machine-learning apps. The work happens there and the restyled picture comes
> back to your browser.
>
> **How long your photo exists there.** It is written to a temporary disk while the work runs and
> deleted about two or three minutes later. That disk is wiped whenever the server restarts.
> Nothing is written to a database, and no photo is ever added to our code or our repository.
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
| Temporary disk, about two or three minutes | §13 "On the Space" — source, not measured (see the flag above) |
| Wiped on restart | §13 "What survives a restart" — measured |
| Nothing written to a database | True of the app: it writes nothing (§13 "Our own app"). There is no database in the stack (SPEC §6) |
| No photo added to code or repository | §13, repo row — measured |
| We do not keep, train on, debug with, share, publish or sell photos | A promise about our own behaviour. Bounded by the next paragraph |
| Hugging Face's records are undocumented and outside our promises | §13 "Hugging Face's side", "What this cannot cover" |
| Adults only | Decision 4 |

**Unverified, and marked as such rather than claimed:** the two- to three-minute deletion is read
from Gradio's source, not timed on the running Space. Either measure it before publishing, or
soften both drafts to "shortly after" and keep the restart claim, which is measured.

**Not in these drafts, deliberately:** any mention of the password gate protecting photos. The
password protects the site only, and once the Space is public it can be called directly (above).

---

## Pre-launch checklist (`privacy-boundary` skill): what is still open

The skill lists five things before any public deployment. Not done here, and not to be started
without the reporter's say-so:

1. **Consent flow implemented and tested** — copy drafted above, nothing built.
2. **Retention policy written, matching actual server behaviour** — the facts are in §13; the
   policy drafted above still needs the deletion timing measured.
3. **Privacy statement published** — drafted above, not published.
4. **Self-hosted models and fonts** — **open, not checked.** MediaPipe's model files are already
   vendored into `public/models/` by `npm run vendor`, but no one has verified that the built app
   loads no font, script or style from a CDN at runtime.
5. **A grep of the camera path for the forbidden list** — **open, never run.** `src/mirror/`,
   `src/vision/`, `src/pipeline/` and everything they import, checked for `fetch`,
   `XMLHttpRequest`, `WebSocket`, `sendBeacon`, remote `Image.src`, analytics, error-reporting SDKs,
   CDN fonts or scripts, `console.log` of pixel data, and writes of frames to storage.

Items 4 and 5 are the two that can be done today, without the Space and without any generation.
