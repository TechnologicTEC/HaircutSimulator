# 0007 — Buzz is dropped from v1 Studio

**Decision:** SPEC §8 (the style list)
**Status:** Accepted
**Date:** 2026-09-26

---

## The decision

**Studio does not offer a buzz cut in v1.** The v1 styles are crop fade and Long curtains, with
textured quiff, side part, messy medium and slick back to be tested (level A: six seeds on the
front photo, then the three angles at seed 0).

Nothing measured is removed. The buzz prompts stay in `tools/studio-spike/run.py` (`buzz`,
`buzz-b`), every image stays on the developer's disk, and the hairline measure
(`tools/studio-spike/hairline.py`) stays in the tree: it is the instrument for the question this
decision leaves open.

---

## Why

**Two wordings fail the same way, and the fault is measured, not only seen.**

- **The reporter's judgement at full size** (spike doc section 14): the current wording ("a very
  short buzz cut, number 2 clippers all over") and wording B ("about 6 millimetres all over, lies
  flat against his scalp, the same length on the top, the sides and the back") are both pointy and
  longer in the middle on every seed judged: six and four. B was only slightly better. The input
  photo has no point and no rise, so the model adds it.
- **The hairline measure agrees** (spike doc section 15): against the developer's real hairline
  (his earlier short cut, near-frontal, forehead 0.550-0.571), **9 of 10 front buzz results sit
  above it, by up to 0.065**. The model moves the hairline back on buzz, which "Change only the
  hair" does not stop.
- **The wordings were far apart**, a named cut with a clipper grade against a physical description
  with no style name and no negations, and they failed alike. The spike had already found that the
  seed moves klein more than the wording does (section 10: "falling to his earlobes" landed within
  the original's spread). A third wording would be a guess at what has not moved the result twice.

---

## The same kind of call as ADR 0005

ADR 0005 stopped claiming a colour verdict rather than tuning thresholds against a measurement
that could not support one. This stops offering a buzz rather than rewording against a model that
has twice produced the same fault. In both, the evidence says the feature cannot be delivered with
what exists, and the honest move is to cut it and keep the measurements, not to keep adjusting
the input until something passes by chance on six seeds.

---

## What stays open

**Whether the hairline effect is buzz-specific or general to klein.** Both crop fade results sit
below the developer's real range (0.535, 0.525), but crop fade's textured top comes forward over
the forehead and would hide a moved hairline, so it clears nothing. **Slick back exposes the
hairline**, so its front row is the clean test: measure its forehead with `hairline.py` against
0.550-0.571 when its turn comes. If slick back moves the hairline too, the effect is klein's, and
every style that shows the forehead inherits it.

## What would reopen buzz

A different model, or a klein control that holds the hairline (a reference image or a mask on the
face), measured the same way: forehead within the real range on the worst of six seeds, and not
pointy by eye at full size.
