# Hairstyle try-on

> [!WARNING]
> **This project has been stopped.** Development ended in December 2026 and it was never
> finished. It is not maintained, and no fixes or new features are planned. The code and
> notes are left up as a record of the work.

A browser app for seeing what a haircut and hair colour would look like on you, using your
own camera. It was built to run locally, on the author's own machine, and has two modes:

- **Mirror** recolours your hair live in the camera view, entirely on your device.
- **Studio** sends still photos to an image model on a GPU, which generates a new haircut
  from the front and both sides.

## Where it stopped

- **Mirror works**, at the camera's 30fps.
- **Studio runs end to end, but is unfinished.** The aim was one haircut that looks the same
  from three angles. Of the three styles offered, only Long curtains was verified to do that.
  Crop fade does not, and textured quiff does on some photos but not others.
- **The last open finding:** the input photo changes the result, so wording tuned on one photo
  may not carry over to another.

## Reading the repo

- [docs/PROGRESS.md](docs/PROGRESS.md): the final state in detail, including what was left open.
- [docs/SPEC.md](docs/SPEC.md): the architecture and the measurements behind it.
- [docs/decisions/](docs/decisions/): the significant decisions, including the approaches that
  were tried and rejected.

## Running it

```
npm install     # also vendors the MediaPipe model and wasm into public/
npm run dev     # localhost is a secure context, so plain http is fine here
```

Then allow camera access when the browser asks. `npm run dev:lan` serves over HTTPS on your
local network instead, which is what you need to test Mirror from a phone.

Studio needs more setup: it calls a private Hugging Face Space, so you would need to deploy
your own from [server/](server/), then set `STUDIO_SPACE_URL` and `HF_TOKEN` in `.env.local`.

In Mirror, your camera video does not leave your device. In Studio, the photos you choose to
generate from are uploaded to that Space.
