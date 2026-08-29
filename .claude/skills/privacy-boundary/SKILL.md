---
name: privacy-boundary
description: The rule that Mirror-mode camera frames never leave the user's device, and what is therefore forbidden inside the camera code path. Use this skill whenever adding any network call, analytics, error reporting, logging, third-party script, font, or SDK anywhere in this repo — and always when working under src/mirror/, src/vision/ or src/pipeline/. Also use when building anything in Studio mode that uploads a frame, or when writing consent, permission or retention copy. This boundary is easy to break by accident and hard to catch in review, so check it even when the change looks unrelated to privacy.
---

# Privacy boundary

This app processes images of people's faces. In New Zealand that is personal information
under the Privacy Act 2020. Beyond compliance, the client-side guarantee is a genuine
product claim and part of what the project demonstrates.

## The boundary

**Mirror mode is fully local. No frame, no derived image, and no mask ever leaves the device.**

Everything in Mirror — segmentation, colour measurement, recolouring — runs in the browser
via WASM and WebGL. There is no server in that path and there must never be one.

**Studio mode is the only path that transmits.** It sends explicitly captured still frames,
after explicit user action, to a GPU for generation.

## Forbidden inside the camera path

`src/mirror/`, `src/vision/`, `src/pipeline/` and anything they import:

- No `fetch`, `XMLHttpRequest`, `WebSocket`, `sendBeacon`, or `Image.src` to a remote origin
- No analytics or telemetry of any kind, including "anonymous" counters fired per frame
- No error reporting SDK that captures DOM, canvas contents, or session replay
- No third-party fonts, scripts, or CSS loaded from a CDN at runtime — self-host everything
- No `console.log` of pixel data, masks, or base64 frames
- No writing frames to `localStorage`, `IndexedDB`, or the clipboard without explicit user action

MediaPipe model files are fetched once at load. That is a static asset download and carries
no user data. It is the only permitted network call in this path, and the models should be
self-hosted before public launch so the request does not reveal usage to a third party.

## Why this needs a rule rather than judgement

None of the violations above look wrong in a diff. Adding Sentry, or a Google Font, or a
per-frame metric, is normal practice in most projects and would pass an ordinary code review.
The boundary is invisible unless you are specifically looking for it, which is why it is
written down rather than left to notice.

## Studio mode requirements

Transmission is permitted here, but conditionally:

- Consent is explicit, per session, and states plainly what is sent and what happens to it.
  Not a pre-ticked box, not buried in terms.
- The user acts deliberately to capture. No background or automatic upload.
- Frames are deleted server-side after generation. No retention for training, caching, or
  debugging. State the retention period in the consent copy and make it true.
- Generated results are returned to the user and not stored server-side beyond delivery.
- No frame is sent to any third-party endpoint not named in the consent copy.

## Copy

Permission and consent text is UX writing, not legal boilerplate. Say what happens in plain
words. "Your camera video stays on your device" is true for Mirror and worth saying clearly,
because it is unusual and users have no reason to assume it.

Do not claim it for Studio. Different mode, different promise.

## Before any public deployment

- Consent flow implemented and tested
- Retention policy written, and matching actual server behaviour
- Privacy statement published
- Self-hosted models and fonts
- A grep of the camera path for the forbidden list above
