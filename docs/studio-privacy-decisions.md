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

- **The v1 deployment path is unresolved.** The Space is private, so every call to it needs a
  secret token, and a static frontend cannot hold a secret: anything shipped to the browser is
  readable by whoever loads the page. Making the Space public is blocked for anything that takes
  face images (SPEC §8). So how a deployed Studio reaches the GPU at all is an open question, not a
  detail. Not solved here.

- **Access control: a simple password gate is the reporter's choice.** Recorded as decided.
  **A password checked in the browser is deterrence, not security** — the check, and anything it
  guards that the page already holds, are both in the user's hands. It keeps casual visitors out;
  it does not protect a secret token and it is not an authentication boundary. What it can and
  cannot be relied on for is open.
