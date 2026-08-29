# Hairstyle try-on

A browser app for seeing what a haircut and hair colour would look like on you, using your
own camera. It is early and incomplete — right now it does one thing, which is segment your
hair from the live camera feed and draw the mask over the video so you can see what the
model is actually picking up.

The architecture, the measurements behind it, and the things that were tried and rejected
are written up in [docs/SPEC.md](docs/SPEC.md). That document is currently ahead of the code
by some distance.

## Running it

```
npm install     # also vendors the MediaPipe model and wasm into public/
npm run dev     # localhost is a secure context, so plain http is fine here
```

Then allow camera access when the browser asks. `npm run dev:lan` serves over HTTPS on your
local network instead, which is what you need to test from a phone.

Your camera video does not leave your device.
