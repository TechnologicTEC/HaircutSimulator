# 0008 — The textured quiff ships at wording Q1s, pinned to seed 4

**Decision:** SPEC §8 (the style list); the per-style seed in `src/studio/styles.ts`
**Status:** Accepted; **the pin fails at the angles** (2026-09-28, below)
**Date:** 2026-09-27
**Relates to:** `0006-blonde-ladder-chosen-by-eye-against-the-checks.md`, whose way of recording
an accepted exception this follows. Spike doc section 16 has the runs.

---

## The decision

Made by the reporter, judged at full size on his own front photo:

1. **The textured quiff ships at wording Q1s:** "Give him a textured quiff: short tapered sides,
   and the hair on top swept up and back at the front, with a matte, messy texture." plus the
   keep-everything suffix. It is Q1 with "left longer" removed.
2. **It is pinned to seed 4**, the best of six (seed 3 next).
3. **Each style holds its own seed.** The app no longer uses one seed for everything: crop fade
   and Long curtains stay on seed 0, which is what they were judged on; the quiff is on 4.

---

## The accepted exception

**Seed 2 fails: an upside-down V at the front.** Not good enough to ship, and not fixed. It is
accepted as a failure the wording produces on other seeds, recorded here rather than worded
away, as ADR 0006 records the blonde checks it fails.

The app never shows it, because the seed is pinned. What the pin does not do is make Q1s good on
every seed: on the worst-of-six rule the style would not pass, and it ships on its best seed
instead. That is a different rule from the one crop fade and Long curtains were judged by, and
it is taken knowingly.

---

## What pinning costs, written out

- **Seed 4 is the best of six on one photo.** It is not known to be good on another photo of the
  same person, and a new capture is a new input: in the app every capture is different, so the
  pinned seed does not give the judged image, only the judged seed.
- **Seed 4 is not known to work at the three-quarter angles.** The three-angle consistency
  judgement (spike doc section 11) was made at seed 0. The pin is verified on the left and right
  three-quarter inputs at seed 4 as the next step, and until that is judged the quiff's angles
  are unverified.
- **The pin is tied to Q1s's exact wording.** The pipeline is deterministic (section 14: seed 0
  reproduced bit for bit), so a seed selects one image for one wording. Change a word and seed 4
  gives a different image, which may not be the good one. Any rewording re-opens the seed.

---

## Verified at the angles, and it fails (2026-09-28)

Seed 4 on the left and right three-quarter inputs: **all three angles look like different quiffs**
(reporter, on a contact sheet, not at full size). That breaks Studio's promise of one haircut from
three sides. Seed 0 was run on the three angles to tell the seed from the style as the cause
(spike doc section 16). Claude read seed 0 as failing the same way, which would have made it the
style; **the reporter's judgement differs** (at seed 0 the left is close to the front, the right a
different haircut) and **crop fade, the reference that reading leaned on, is not consistent
either**. That reading and the untested mechanism offered with it are withdrawn. The two rows
were also never comparable: seed 4's front is `front.png`, seed 0's is `front-motionclip`.
Seed versus style is not settled, and the three-angle judgement for every style is reopened
(SPEC §8). **The app still offers the quiff at seed 4**; nothing has been changed.

*Amended 2026-09-28: this section first said "the consistency that held for buzz, crop fade and
Long curtains at seed 0 does not hold here". At full size crop fade does not hold, and buzz was
only ever judged on a contact sheet.*

## On a capture from the app, the pin gives a different quiff (2026-09-28)

The reporter's own three-angle set, captured in the app, at Q1s and seed 4: **consistent across
the three angles, but not the quiff that was judged**: much more gelled and spiked up than the
spike's quiffs. Same wording, same seed; only the input photo changed. This is the first cost
listed above ("the pinned seed does not give the judged image, only the judged seed"), now
observed. The pin was chosen on one photo, and what it selects on another is not known in
advance. Nothing is changed yet (spike doc section 17, SPEC §8).

## What the forehead says

All six Q1s seeds sit at or below the developer's real forehead range (0.512-0.550 against
0.550-0.571), with the measured line checked at the roots. The quiff does not move the hairline
back, which is the klein behaviour that dropped buzz (ADR 0007). That answer holds for this style
whatever its wording becomes; slick back remains the general test.
