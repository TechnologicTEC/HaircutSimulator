import { describe, expect, it } from 'vitest';
import { chroma, hueDegrees, okLabToLinearRgb } from '../src/colour/lms';
import {
  HAIR_TARGETS,
  MIN_LIGHTNESS_RANGE,
  RAMP_SIZE,
  buildRamp,
  rampEntry,
  rampHigh,
  rampLow,
  rampSample,
  usableRange,
} from '../src/colour/ramp';

function targetNamed(id: string) {
  const found = HAIR_TARGETS.find((t) => t.id === id);
  if (found === undefined) throw new Error(`No preset "${id}"`);
  return found;
}

const BLONDE = targetNamed('blonde');
const JET = targetNamed('jet');

/**
 * Presets off the 0.368 width anchor, and why. Everything else sits at it, at
 * the level it was judged at by eye.
 *
 * silver - perceptual: at peak chroma 0.011 lightness carries the whole shade,
 * and 0.46-0.68 was judged to read as mousy brown. It cannot spend level to buy
 * contrast.
 *
 * jet, darkbrown - display: their floors fell below what 8-bit sRGB can resolve,
 * taking the ramp extension with them. Derived in `minimumFloor` below.
 */
const WIDTH_ANCHOR = 0.354;

/**
 * Silver: off the anchor for a perceptual reason, not a display one. Its width
 * follows the anchor (decided 2026-09-17): 0.220 x 0.354/0.368, highlight held.
 */
const SILVER_WIDTH = (0.22 * WIDTH_ANCHOR) / 0.368;

/**
 * The two presets the display bound was DERIVED FROM and is APPLIED TO.
 *
 * SCOPE IS PART OF THE FINDING. The bound came from jet and dark brown clipping
 * at the display floor -- those are the two that were reported, measured and
 * diagnosed. It was briefly applied ladder-wide because that is the cleaner
 * rule, and doing so moved chestnut, auburn and platinum, which had been judged
 * by eye and were fine. That is a correction applied beyond the variation it was
 * derived from, which is ADR 0004's error in a new place.
 *
 * Preset values are the one part of this project that is not derivable. A rule
 * that overrides an approved eye judgement is not a better rule; it is a rule
 * out of scope. Every other preset keeps the width anchor and the level it was
 * judged at.
 */
const DISPLAY_BOUNDED = new Set(['jet', 'darkbrown']);

/**
 * Per fixture, all in OKLab lightness unless a name says otherwise.
 *
 * `spread`   - dark-tail spread, SPEC 4.6: session mean. OKLab L.
 * `depthP95` - max over readings of that reading's p95 below-window depth. OKLab L.
 * `windowW`  - that fixture's own SMOOTHED RAW window span. OKLab L.
 *
 * RAW SPACE since SPEC 8 step 4 (2026-09-19), from step 3's two `window.spec.ts`
 * runs: spread the mean of the two runs, depth the larger run maximum, window
 * the mean smoothed raw span. The span, not the per-reading width, because it
 * is what the shader divides a pixel's offset by and what the 0.354 anchor
 * uses; per-reading raw width would put jet at 0.1576 and dark brown at 0.1799.
 * The previous inputs, normalised, reproduce the old floors 0.15727 / 0.1795.
 *
 * `depthP95 / windowW` is the depth in WINDOW WIDTHS (t), which is what the
 * equation needs. UNITS ARE SPELLED OUT BECAUSE THEY WERE CONFUSED ONCE: a
 * report put 0.025 (a depth in OKLab L) beside 0.025t (a mean depth in window
 * widths) and the two read as one number with two meanings.
 *
 * `thin-receding-grey` IS EXCLUDED FROM THE DEPTH TERM, and the reason is the
 * same one that excludes it from the width anchor rather than a new one. Depth
 * in window widths is depth divided by that fixture's own window, and grey's
 * window is the narrowest in the set (0.257 against ~0.37) precisely because the
 * hair is sparse and the window is unrepresentative. Roughly half its 0.673t
 * outlier is the narrow denominator rather than genuinely deeper hair: at a
 * typical window its depth would read 0.468t. Including it demands a dark brown
 * floor of 0.2196, above chestnut's judged 0.202, which inverts the ladder --
 * so the exclusion is also forced, but it stands on its own terms.
 *
 * p95 rather than mean, max or p99. Mean-of-clamped is the statistic SPEC 4.6
 * criticises for sizing a mechanism against the typical case when the symptom is
 * a worst case. The single deepest pixel is n=1, and one sample driving a
 * decision is what closed D7. p99 collapses onto that max when a reading has few
 * clamped samples, and `belowCount` runs as low as 1-11 on the thinnest
 * readings, so p99 reintroduces the same objection. p95 and p99 give the same
 * practical ladder (SPEC 4.9), so the criterion decides nothing here; p95 is
 * taken because it costs less contrast and has more samples behind it.
 */
const DARK_END_FIXTURES = [
  { id: 'thick-straight-dark', spread: 0.00475, depthP95: 0.037, windowW: 0.3468 },
  { id: 'thin-receding-grey', spread: 0.02735, depthP95: 0.159, windowW: 0.23915 },
  { id: 'dark-blonde', spread: 0.01195, depthP95: 0.06, windowW: 0.3685 },
  { id: 'blonde', spread: 0.02225, depthP95: 0.098, windowW: 0.35925 },
  { id: 'curly-blonde', spread: 0.0089, depthP95: 0.073, windowW: 0.386 },
  { id: 'long-brown', spread: 0.01895, depthP95: 0.13, windowW: 0.34225 },
] as const;

function srgb8(channel: number): number {
  const x = Math.min(1, Math.max(0, channel));
  const encoded = x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
  return Math.round(encoded * 255);
}

/** The rendered 8-bit triple for a lightness, at jet's own near-neutral chroma. */
function screenCode(L: number, chromaValue = 0.011, hueDegValue = 53): string {
  const radians = (hueDegValue * Math.PI) / 180;
  const { r, g, b } = okLabToLinearRgb({
    L,
    a: chromaValue * Math.cos(radians),
    b: chromaValue * Math.sin(radians),
  });
  return `${srgb8(r)},${srgb8(g)},${srgb8(b)}`;
}

/**
 * Lowest OKLab L above which a step of `dL` always moves at least one channel.
 *
 * Computed off the transfer curve rather than stored as a constant, so it tracks
 * the encode instead of a number someone wrote down once.
 */
function resolvableFrom(dL: number): number {
  let worst = 0;
  for (let L = 0; L <= 0.6; L += 0.0005) {
    if (screenCode(L) === screenCode(L + dL)) worst = L + dL;
  }
  return worst;
}

/** The floor a preset with this highlight needs, and which fixture demands it. */
function minimumFloor(high: number): { floor: number; by: string } {
  let floor = 0;
  let by = '';
  for (const fixture of DARK_END_FIXTURES) {
    if (fixture.id === 'thin-receding-grey') continue;
    const depthT = fixture.depthP95 / fixture.windowW;
    const needed = (resolvableFrom(fixture.spread) + depthT * high) / (1 + depthT);
    if (needed > floor) {
      floor = needed;
      by = fixture.id;
    }
  }
  return { floor, by };
}

/**
 * The width a preset takes: the anchor, unless the display bound allows less.
 *
 * Applied only to the presets in `DISPLAY_BOUNDED`; everything else takes the
 * anchor. Applying it ladder-wide was tried and reverted -- see that constant.
 *
 * Scoping it this way costs something real and it is recorded rather than
 * hidden: dark brown's floor cannot reach what the whole fixture set demands
 * (0.2196) without rising above chestnut's approved 0.202 and inverting the
 * ladder. Ordering is a correctness property -- a non-monotonic ladder swaps two
 * shades over -- so the depth term drops `thin-receding-grey`, which is the
 * fixture that demands it. See `DARK_END_FIXTURES` for why that exclusion is
 * defensible on its own terms rather than merely convenient.
 */
function expectedWidth(id: string, high: number): number {
  if (id === 'silver') return SILVER_WIDTH;
  if (!DISPLAY_BOUNDED.has(id)) return WIDTH_ANCHOR;
  return Math.min(WIDTH_ANCHOR, high - minimumFloor(high).floor);
}

/**
 * What the shader does to one pixel.
 *
 * `rampPosition` is shared with the shader by construction — the GLSL performs
 * the same arithmetic — so this exercises the real mapping rather than a
 * paraphrase of it.
 */
const chromaOf = (c: { a: number; b: number }): number => Math.hypot(c.a, c.b);
const hueDeg = (c: { a: number; b: number }): number =>
  ((Math.atan2(c.b, c.a) * 180) / Math.PI + 360) % 360;

function recolourPixel(
  lightness: number,
  range: { low: number; high: number },
  target: typeof BLONDE,
) {
  return rampSample(target, lightness, range.low, range.high);
}

describe('ramp construction', () => {
  it('spans the target lightness range end to end', () => {
    for (const target of HAIR_TARGETS) {
      expect(rampEntry(target, 0).L).toBeCloseTo(rampLow(target), 6);
      expect(rampEntry(target, 1).L).toBeCloseTo(rampHigh(target), 6);
    }
  });

  it('starts at t=0 and ends at t=1, with stops in order', () => {
    // rampEntry brackets a position by searching the stop list. Out-of-order or
    // short-spanned stops would not throw; they would silently interpolate the
    // wrong pair and the ramp would be subtly wrong in a way only visible on a
    // head.
    for (const target of HAIR_TARGETS) {
      expect(target.stops.length, target.id).toBeGreaterThanOrEqual(2);
      expect(target.stops[0].t, target.id).toBe(0);
      expect(target.stops[target.stops.length - 1].t, target.id).toBe(1);
      for (let i = 1; i < target.stops.length; i++) {
        expect(target.stops[i].t, `${target.id} stop ${i}`).toBeGreaterThan(target.stops[i - 1].t);
      }
    }
  });

  it('rises monotonically in lightness, so strand ordering survives', () => {
    // The recolour maps each pixel's relative lightness to a ramp position. If
    // the ramp were not monotonic, two strands would swap places and the hair
    // would read as noise rather than as depth. With multi-tone stops this is a
    // constraint on the preset data, not on the interpolation: linear
    // interpolation between increasing stops is increasing.
    for (const target of HAIR_TARGETS) {
      let previous = -Infinity;
      for (let i = 0; i < RAMP_SIZE; i++) {
        const { L } = rampEntry(target, i / (RAMP_SIZE - 1));
        expect(L, target.id).toBeGreaterThan(previous);
        previous = L;
      }
    }
  });

  it('scales chroma with lightness and eases it off at the highlight', () => {
    // D9: chroma comes from the target, scaled by per-pixel lightness. Lowlights
    // carry less of it, and the very brightest pixels are specular — the colour
    // of the light, not the hair.
    //
    // Asserted on the preset data rather than on a shared curve. Multi-tone sets
    // chroma per stop, so this is now a property each preset has to have rather
    // than one the code enforces for it.
    for (const target of HAIR_TARGETS) {
      const low = chroma(rampEntry(target, 0));
      const mid = chroma(rampEntry(target, 0.5));
      const peak = chroma(rampEntry(target, 0.8));
      const tip = chroma(rampEntry(target, 1));

      expect(low, `${target.id} lowlight`).toBeLessThan(mid);
      expect(mid, `${target.id} midtone`).toBeLessThan(peak);
      expect(tip, `${target.id} specular tip`).toBeLessThan(peak);
    }
  });

  it('warms from lowlight to highlight on every preset', () => {
    // The multi-tone point. Real hair shifts hue root to tip; a ramp holding one
    // hue across its range is a swatch stretched over a head. Warmer here means
    // a larger OKLab hue angle across 26-90deg, which runs red -> orange ->
    // yellow. Asserted on every preset because a flat-hue preset is exactly the
    // thing this replaced, and it would look like an oversight rather than a
    // regression.
    for (const target of HAIR_TARGETS) {
      const low = hueDegrees(rampEntry(target, 0));
      const high = hueDegrees(rampEntry(target, 1));
      expect(high, `${target.id} should warm towards the tip`).toBeGreaterThan(low);
    }
  });

  it('tightens the hue ceiling as chroma rises', () => {
    // The 20-100deg bound that fixed silver's blue is too loose for a saturated
    // shade. At chroma 0.10, hue 90deg is unmistakably yellow; at chroma 0.013
    // the hue barely shows. That is why platinum reads right at 88deg where
    // blonde read as yellow — and blonde and dark blonde came out as mustard,
    // which is what too much chroma for the lightness looks like.
    //
    // So the CEILING is conditional: anything actually carrying colour stays
    // below yellow, and near-achromatic shades keep the wider band. Only the
    // ceiling — the finding was about yellow, and nothing was observed about the
    // red end. Auburn's lowlight sits at 24deg because a red's deepest tone
    // legitimately does; the floor stays with the general 20deg bound below,
    // which is there to keep presets out of magenta.
    for (const target of HAIR_TARGETS) {
      const peak = Math.max(...target.stops.map((stop) => stop.chroma));
      if (peak <= 0.03) continue;
      for (const stop of target.stops) {
        expect(stop.hueDeg, `${target.id} @ t=${stop.t} (peak chroma ${peak})`).toBeLessThanOrEqual(
          80,
        );
      }
    }
  });

  it('keeps preset chroma near what real hair measures', () => {
    // Hair chroma across the fixture set runs 0.016 to 0.064, with the blonde
    // subject at the top (SPEC 4.4). Presets carrying twice that reads as dye,
    // and did: blonde peaked at 0.104 and dark blonde at 0.090 before this
    // bound, against measured 0.064 and 0.043.
    //
    // 0.09 rather than 0.064 because auburn has no fixture and a red dye job
    // legitimately exceeds anything in the set. It still has to stay inside the
    // same order of magnitude.
    for (const target of HAIR_TARGETS) {
      const peak = Math.max(...target.stops.map((stop) => stop.chroma));
      expect(peak, `${target.id} peak chroma`).toBeLessThanOrEqual(0.09);
    }
  });

  it('travels root to tip by as much as real hair does, and no more', () => {
    // Measured from the k-means end clusters across the four pigmented fixtures
    // (SPEC 4.7): hue travel 11.2-22.4deg. Presets were at 20-24, at or above
    // the top of that, and now sit at 14.
    //
    // The bound is the measured range rather than 14 exactly, so a new preset
    // has room without being able to wander outside what hair does.
    for (const target of HAIR_TARGETS) {
      const travel = target.stops[target.stops.length - 1].hueDeg - target.stops[0].hueDeg;
      expect(travel, `${target.id} hue travel`).toBeGreaterThanOrEqual(11);
      expect(travel, `${target.id} hue travel`).toBeLessThanOrEqual(22);
    }
  });

  it('keeps the lowlight as chromatic as real hair keeps it', () => {
    // The one that was backwards. Every preset sat at 0.42 of peak chroma at the
    // lowlight, below the whole measured range of 0.49-0.88 -- so preset
    // lowlights were MORE desaturated than real hair's darkest tone, which is
    // why a pinned side read as skin rather than as dark hair.
    //
    // The old coefficient, 0.3 + 0.7t, was reasoned from "a strand in shadow
    // shows less of its colour" and never measured. Right in direction, about
    // half in size.
    for (const target of HAIR_TARGETS) {
      const peak = Math.max(...target.stops.map((stop) => stop.chroma));
      const ratio = target.stops[0].chroma / peak;
      expect(ratio, `${target.id} lowlight/peak chroma`).toBeGreaterThanOrEqual(0.55);
      expect(ratio, `${target.id} lowlight/peak chroma`).toBeLessThanOrEqual(0.9);
    }
  });

  it('spans as much lightness as the window it maps from, so slope is 1', () => {
    // The width anchor. Envelope width over window width is the mapping's slope,
    // and slope 1 is what passes per-pixel contrast through unchanged — below it
    // the recolour compresses strand-to-strand difference, above it amplifies.
    // At 0.18-0.26 against windows of 0.33-0.39 every preset was compressing by
    // about a third.
    //
    // NOT "real hair spans 0.35" — that is a claim about level, in a space these
    // numbers are not in, and it is false: raw p5 across three blonde fixtures
    // spans 0.211-0.398, wider than the gap between shades. Only WIDTH is
    // anchorable here.
    //
    // 0.354 since SPEC 8 step 4 (2026-09-19): the smoothed RAW span, mean of the
    // four sound pigmented fixtures, re-read in step 3. Since step 2 uRange is
    // the smoothed raw window, so that span is the slope's denominator. Before,
    // uRange was normalised and the anchor was the normalised mean, 0.368 --
    // the history below is kept for that.
    //
    // This first shipped at 0.350 — the raw mean, and reached by carrying an
    // estimate forward rather than by reading the table, which put the realised
    // slope at 0.95 while calling it 1.00. See ramp.ts; the episode is kept as a
    // trap-5 entry. SPEC section 8 still forces a re-check, in the other
    // direction: after the fix the denominator becomes the raw 0.349 and this
    // renders at 1.054.
    for (const target of HAIR_TARGETS) {
      if (target.id === 'silver') continue;
      const width = rampHigh(target) - rampLow(target);
      expect(width, `${target.id} envelope width`).toBeCloseTo(
        expectedWidth(target.id, rampHigh(target)),
        3,
      );
    }
  });

  it('exempts silver, on a perceptual reason rather than a display one', () => {
    // The one preset off the rule above. At peak chroma 0.011 lightness carries
    // the whole perception of the shade, and 0.46-0.68 was judged to read as
    // mousy brown - a finding SPEC records as one no instrument would have
    // caught and no test could have anticipated. It cannot spend level to buy
    // contrast. A different reason from the display bound, so a separate test.
    const silver = targetNamed('silver');
    expect(rampHigh(silver) - rampLow(silver), 'silver width').toBeCloseTo(SILVER_WIDTH, 3);
    expect(rampLow(silver), 'silver floor').toBeGreaterThanOrEqual(0.52);
  });

  it('keeps every preset floor above what 8-bit sRGB can resolve', () => {
    // A CONSTRAINT FROM THE DISPLAY, not an anchor to hair. The width anchor is
    // stated in OKLab, which is perceptually uniform; the screen is 8-bit sRGB,
    // which is not. Near black the encode runs out of codes, so an OKLab step
    // that should be visible lands on no code and the dark end goes flat.
    //
    // ONE EQUATION, NOT TWO CONSTRAINTS. Width IS the ramp's end slope, so
    // narrowing an envelope also shrinks the drop the extension takes below the
    // floor. The floor it needs therefore depends on the width being fixed:
    //
    //     floor - depth * (high - floor) >= L*
    //     =>  floor >= (L* + depth * high) / (1 + depth)
    //
    // Each fixture is paired with ITS OWN spread and ITS OWN depth — one head at
    // a time — and the bound is the max across them. Not the worst of each,
    // which would describe no real head and bind harder.
    // Asserted on the bounded presets only. The others were judged by eye at
    // levels that predate this bound and are not required to satisfy it -- the
    // bound describes where jet and dark brown clip, and was not derived from
    // them. Chestnut's floor 0.202 does clear it anyway; auburn's 0.232 clears
    // it comfortably. That is worth knowing and is not what is being enforced.
    for (const target of HAIR_TARGETS) {
      if (!DISPLAY_BOUNDED.has(target.id)) continue;
      const bound = minimumFloor(rampHigh(target));
      expect(rampLow(target), `${target.id} floor vs sRGB bound (${bound.by})`).toBeGreaterThanOrEqual(
        bound.floor,
      );
    }
  });

  it('exempts silver from the width anchor, at the floor already judged right', () => {
    // The one carve-out, and it is enforced rather than merely recorded.
    //
    // Silver was raised from 0.46-0.68 to 0.52-0.74 because the lower range read
    // as MOUSY BROWN against warm skin. SPEC D9 records that perceptual
    // lightness moved while measured lightness did not, so no instrument would
    // have caught it and no test could have been written in advance — only
    // looking at it. Widening to 0.368 puts the floor at 0.372, below a value
    // already judged wrong, and this test exists so that cannot happen again by
    // arithmetic.
    //
    // The exemption is physical, not a carve-out for a liked value: at peak
    // chroma 0.011 there is no pigment to read, so lightness carries the whole
    // perception of the shade. Contrast is what the anchor buys, and a shade
    // whose identity IS its level cannot spend level to buy it.
    const silver = targetNamed('silver');
    expect(rampLow(silver), 'silver floor, mousy-brown finding').toBeGreaterThanOrEqual(0.52);
    expect(rampHigh(silver) - rampLow(silver), 'silver width').toBeLessThan(0.368);
  });

  it('keeps the whole ladder strictly ordered at every ramp position', () => {
    // WE NO LONGER SET THE SPACING, SO WE NO LONGER ASSERT A VALUE FOR IT.
    // Floors fall out of the display bound, which is affine in the highlight, so
    // equally spaced highlights give equally spaced floors. The superseded
    // version asserted a 0.07 lightness margin between jet and dark brown - a
    // convention invented to describe an equal-width ladder, unsatisfiable the
    // moment widths stopped being equal.
    const ladder = ['jet', 'darkbrown', 'chestnut', 'auburn', 'darkblonde', 'blonde'];
    for (let i = 1; i < ladder.length; i++) {
      const darker = targetNamed(ladder[i - 1]);
      const lighter = targetNamed(ladder[i]);
      for (let k = 0; k < RAMP_SIZE; k++) {
        const t = k / (RAMP_SIZE - 1);
        expect(
          rampEntry(lighter, t).L,
          `${ladder[i]} must stay lighter than ${ladder[i - 1]} @ t=${t}`,
        ).toBeGreaterThan(rampEntry(darker, t).L);
      }
    }
  });

  it('keeps jet and dark brown clear of the gap that read alike', () => {
    // They read alike, and most of why was width: at 0.18 and 0.21 wide their
    // envelopes differed by 0.03 at the lowlight — the end where they collided —
    // against 0.06 at the highlight. Equal widths make the offset constant.
    //
    // The remaining separation is a level change, which no instrument can
    // settle: dark brown is by name the shade between black and chestnut, so it
    // sits at the midpoint of their highlights rather than 0.06 from one and
    // 0.10 from the other. Chroma is deliberately not the lever — at peak 0.045
    // it is already at what `long-brown` measures.
    // Grounded in judgement rather than in a convention, at both ends: the
    // state judged to read ALIKE measured a minimum rendered gap of 7 between
    // jet and dark brown, and the state judged to read as DIFFERENT measured 13.
    // Anything at or below 7 is known to fail, so that is the floor asserted.
    // The bound currently yields 14 at the shadowed end; that is an outcome and
    // is deliberately not the threshold, since fitting a bound to its own output
    // asserts nothing.
    const darkbrown = targetNamed('darkbrown');
    const enc = (channel: number): number => {
      const x = Math.min(1, Math.max(0, channel));
      const v = x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
      return Math.round(v * 255);
    };
    const codes = (lab: { L: number; a: number; b: number }): readonly number[] => {
      const { r, g, b } = okLabToLinearRgb(lab);
      return [enc(r), enc(g), enc(b)];
    };
    for (let i = 0; i < RAMP_SIZE; i++) {
      const t = i / (RAMP_SIZE - 1);
      const a = codes(rampEntry(darkbrown, t));
      const b = codes(rampEntry(JET, t));
      const gap = Math.max(...a.map((v, j) => Math.abs(v - b[j])));
      expect(gap, `darkbrown vs jet rendered gap @ t=${t}`).toBeGreaterThan(7);
    }
  });

  it('keeps silver clear of jet, so the two cannot read as inverted', () => {
    // Silver rendered as mousy brown once its blue was removed, and close enough
    // to jet's highlight that window drift could make it look darker. The blue
    // had been masking the lightness, not supplying it.
    //
    // RESTATED, because the original form asserted `silver floor > jet ceiling +
    // 0.08` and most envelopes are now anchor-wide (0.354). Disjoint envelopes are no
    // longer available to any adjacent pair: equal widths mean equal spans, so
    // two presets differ by an offset and shades this close necessarily overlap.
    //
    // The comparison that matters is per-position, and it is the one the
    // rendering actually makes. Both presets read the SAME window on the SAME
    // frame, so a given strand takes the same `t` under each, and what decides
    // whether silver can read darker than jet is silver(t) against jet(t). Equal
    // widths make that difference constant along the whole ramp, which is a
    // stronger guarantee than the floor-vs-ceiling one at the position it is
    // checked and a weaker one across positions — and across positions is
    // comparing a lowlight under one preset against a highlight under the other,
    // which nothing on a head does.
    const silver = targetNamed('silver');
    for (let i = 0; i < RAMP_SIZE; i++) {
      const t = i / (RAMP_SIZE - 1);
      expect(rampEntry(silver, t).L, `silver vs jet @ t=${t}`).toBeGreaterThan(
        rampEntry(JET, t).L + 0.08,
      );
    }

    // AND the original absolute bound, restored. The old assertion carried two
    // purposes — shade ordering, and the mousy-brown perceptual finding that set
    // silver's floor — and only ordering survived the move to per-position. This
    // is the second purpose, kept as its own claim: silver's floor clears jet's
    // ceiling outright, which is available only because silver is exempt from
    // the width anchor. Delete this and the exemption becomes decorative.
    expect(rampLow(silver), 'silver floor vs jet ceiling').toBeGreaterThan(rampHigh(JET) + 0.08);
  });

  it('keeps every preset out of the blue half of the wheel', () => {
    // Silver shipped at hue 250deg, which in OKLab is -a/-b, and it rendered as
    // slate blue. The reasoning behind it was that "cool" is the opposite of
    // "neon warm"; for hair that is wrong, and blue is the specific hue that
    // reads as fake. Hair pigment lives in the warm quadrant — reds through
    // yellows — so every stop on every preset belongs in 20-100deg.
    for (const target of HAIR_TARGETS) {
      for (const stop of target.stops) {
        expect(stop.hueDeg, `${target.id} @ t=${stop.t}`).toBeGreaterThanOrEqual(20);
        expect(stop.hueDeg, `${target.id} @ t=${stop.t}`).toBeLessThanOrEqual(100);
      }
    }
  });

  it('keeps the achromatic presets below real grey hair', () => {
    // Silver and platinum have to read as unpigmented, not as a pale tint. The
    // scale for that is measured, not chosen: hair chroma across the fixture set
    // runs 0.016-0.064 and the grey-haired subject measured 0.017 (SPEC 4.4). A
    // silver preset carrying more chroma than real grey hair is a dye job.
    for (const id of ['silver', 'platinum']) {
      const target = targetNamed(id);
      for (let i = 0; i < RAMP_SIZE; i++) {
        expect(chroma(rampEntry(target, i / (RAMP_SIZE - 1))), id).toBeLessThan(0.026);
      }
    }
    for (let i = 0; i < RAMP_SIZE; i++) {
      expect(chroma(rampEntry(targetNamed('silver'), i / (RAMP_SIZE - 1))), 'silver').toBeLessThan(
        0.017,
      );
    }
  });

  it('packs RAMP_SIZE OKLab entries', () => {
    const data = buildRamp(BLONDE);
    expect(data.length).toBe(RAMP_SIZE * 4);
    expect(data[0]).toBeCloseTo(rampLow(BLONDE), 6);
    expect(data[(RAMP_SIZE - 1) * 4]).toBeCloseTo(rampHigh(BLONDE), 6);
  });
});

/**
 * The two extremes, which is where the [p5, p95] remapping either works or is
 * obviously broken. Blonde-on-black is also the single most likely real request
 * for this app: most of the styles it cares about are on people with darker
 * hair than the result they are asking to see.
 */
/**
 * THE LIGHTENING PROMISE, BY RECORDED SHADE (re-scoped 2026-09-19, SPEC 8).
 *
 * It replaced one strand-by-strand check of blonde against a single
 * `thick-straight-dark` window (0.38-0.52, a pre-step-2 normalised reading)
 * with a 0.1 lift carried over from nothing.
 *
 * GROUPS ARE BY RECORDED HAIR SHADE (tests/fixtures/camera/fixtures.md), never
 * by measured window: measured level mixes lighting with pigment -- the backlit
 * black fixture reads lighter than dark blonde (SPEC 4.8) -- so a rule on the
 * window would group by lighting. Rungs: black < brown < dark blonde < blonde
 * (blonde and light blonde) < platinum.
 *   dark hair   black, brown: thick-straight-dark, long-brown
 *   light hair  the blonde family: dark-blonde, blonde, curly-blonde
 *   excluded    thin-receding-grey (unpigmented, off the ladder, sparse window,
 *               as for the width anchor), and the local clips (not in the six)
 *
 * THRESHOLDS ARE THE REPORTER'S RECORDED JUDGEMENTS (SPEC 4.9): 13 rendered
 * codes read as different, 7 read alike. CAVEAT: those came from two PRESETS
 * compared side by side, not from a preset's output against its own input.
 * Using them here is an assumption, not a measurement of this comparison.
 *
 * Measured on the lightness axis as 8-bit codes of a neutral grey at that L,
 * over every strand from the darkest (the deepest per-reading p95 below the
 * window, the display bound's statistic) to the top of the window. Strands above
 * the window are left out: only a per-reading mean depth exists for them.
 *
 * Windows: raw smoothed window, mean of step 3's two window.spec runs.
 */
const SHADE_RUNG = { black: 0, brown: 1, 'dark blonde': 2, blonde: 3, platinum: 4 } as const;
type Shade = keyof typeof SHADE_RUNG;

const SHADE_WINDOWS: readonly { id: string; shade: Shade; low: number; high: number; below: number }[] = [
  { id: 'thick-straight-dark', shade: 'black', low: 0.3715, high: 0.7183, below: 0.037 },
  { id: 'long-brown', shade: 'brown', low: 0.31625, high: 0.6585, below: 0.13 },
  { id: 'dark-blonde', shade: 'dark blonde', low: 0.2111, high: 0.5796, below: 0.06 },
  { id: 'blonde', shade: 'blonde', low: 0.40015, high: 0.7594, below: 0.098 },
  { id: 'curly-blonde', shade: 'blonde', low: 0.2268, high: 0.6128, below: 0.073 },
];

/** The rung each preset's name claims. Presets not listed carry no promise here. */
const PRESET_RUNG: Record<string, number> = { darkblonde: 2, blonde: 3, platinum: 4 };

/** Clearly lighter: the gap that read as different. */
const READS_DIFFERENT_CODES = 13;
/** Not clearly darker: the gap that read alike. */
const READS_ALIKE_CODES = 7;

const greyCode = (L: number): number => {
  const x = Math.min(1, Math.max(0, L)) ** 3;
  return Math.round((x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055) * 255);
};

/** Output code minus input code, for every strand from the darkest to the window top. */
function strandLifts(target: (typeof HAIR_TARGETS)[number], w: (typeof SHADE_WINDOWS)[number]): number[] {
  const span = w.high - w.low;
  const lifts: number[] = [];
  for (let t = -w.below / span; t <= 1 + 1e-9; t += 0.005) {
    const L = w.low + span * t;
    lifts.push(greyCode(rampSample(target, L, w.low, w.high).L) - greyCode(L));
  }
  return lifts;
}

/**
 * ACCEPTED EXCEPTIONS: cells that fail the check above and are kept by the
 * reporter's eye judgement (2026-09-19, docs/decisions/0006). The thresholds
 * and grouping are unchanged; each exception carries its measured number so it
 * stays visible. Two tests per exception: `it.fails` on the unchanged threshold
 * (goes red if the cell starts passing, so the exception cannot outlive its
 * reason) and a pin on the exact number (goes red if it drifts, which an
 * expected failure alone would hide).
 */
const LIGHTENING_EXCEPTIONS: Record<string, { value: number; reason: string }> = {
  'dark:blonde:thick-straight-dark': {
    value: -5,
    reason: 'blonde does not lighten black hair; chosen by eye 2026-09-19, ADR 0006',
  },
  'dark:blonde:long-brown': {
    value: 8,
    reason: 'blonde does not lighten brown hair clearly; chosen by eye 2026-09-19, ADR 0006',
  },
  'light:blonde:blonde': {
    value: 16,
    reason: 'blonde renders blonde hair darker; chosen by eye 2026-09-19, ADR 0006',
  },
};

interface LighteningCell {
  readonly key: string;
  readonly label: string;
  readonly value: number;
  readonly holds: (value: number) => void;
}

function lighteningCells(): LighteningCell[] {
  const cells: LighteningCell[] = [];
  for (const target of HAIR_TARGETS) {
    const rung = PRESET_RUNG[target.id];
    if (rung === undefined) continue;
    // Check 1: the blonde promise, for presets on the blonde rung or lighter.
    if (rung >= SHADE_RUNG.blonde) {
      for (const w of SHADE_WINDOWS.filter((x) => SHADE_RUNG[x.shade] <= SHADE_RUNG.brown)) {
        const value = Math.min(...strandLifts(target, w));
        cells.push({
          key: `dark:${target.id}:${w.id}`,
          label: `${target.id} lightens ${w.id} (${w.shade}) by >= ${READS_DIFFERENT_CODES} codes: weakest strand ${value}`,
          value,
          holds: (v) => expect(v).toBeGreaterThanOrEqual(READS_DIFFERENT_CODES),
        });
      }
    }
    // Check 2: not clearly darker on light hair, for a preset at or above its shade.
    for (const w of SHADE_WINDOWS.filter((x) => SHADE_RUNG[x.shade] >= SHADE_RUNG['dark blonde'])) {
      if (rung < SHADE_RUNG[w.shade]) continue;
      const value = -Math.min(...strandLifts(target, w));
      cells.push({
        key: `light:${target.id}:${w.id}`,
        label: `${target.id} darkens ${w.id} (${w.shade}) by <= ${READS_ALIKE_CODES} codes: most darkened ${value}`,
        value,
        holds: (v) => expect(v).toBeLessThanOrEqual(READS_ALIKE_CODES),
      });
    }
  }
  return cells;
}

describe('the lightening promise, by recorded shade', () => {
  const cells = lighteningCells();
  for (const cell of cells) {
    const exception = LIGHTENING_EXCEPTIONS[cell.key];
    if (exception === undefined) {
      it(cell.label, () => cell.holds(cell.value));
    } else {
      it.fails(`ACCEPTED EXCEPTION (${exception.reason}): ${cell.label}`, () => cell.holds(cell.value));
      it(`accepted exception still reads ${exception.value}: ${cell.key}`, () => {
        expect(cell.value).toBe(exception.value);
      });
    }
  }
  it('lists no exception for a cell that no longer exists', () => {
    const keys = new Set(cells.map((c) => c.key));
    for (const key of Object.keys(LIGHTENING_EXCEPTIONS)) expect(keys.has(key), key).toBe(true);
  });
});

describe('D9 — the extremes of the lightness remap', () => {
  // Measured on thick-straight-dark: normalised p5 0.38, p95 ~0.52.
  const BLACK_HAIR = usableRange(0.38, 0.52);
  // Measured on blonde: p5 0.43, and the bright end runs to about 0.72.
  const BLONDE_HAIR = usableRange(0.43, 0.72);

  it('blonde on black actually comes out blonde', () => {
    // The failure this catches: preserving absolute per-pixel lightness, which
    // leaves black hair black with a faint warm tint. The whole point of
    // mapping through the ramp is that the output lands in the TARGET's
    // lightness range, not the input's.
    const darkest = recolourPixel(BLACK_HAIR.low, BLACK_HAIR, BLONDE);
    const brightest = recolourPixel(BLACK_HAIR.high, BLACK_HAIR, BLONDE);

    expect(darkest.L).toBeCloseTo(rampLow(BLONDE), 5);
    expect(brightest.L).toBeCloseTo(rampHigh(BLONDE), 5);

    // Whether every strand comes out lighter is no longer asserted here, on one
    // stale window with a 0.1 carried over. It is re-scoped (2026-09-19) to
    // real windows grouped by recorded shade, with thresholds from judgement:
    // see 'the lightening promise, by recorded shade' below.

    // And it has visible pigment, which near-black hair does not.
    //
    // Measured across the ramp rather than at t=1: the tip is deliberately the
    // least chromatic point, because the brightest pixels on hair are specular
    // and take the colour of the light. Asserting there was measuring the one
    // place chroma is designed to be low, and it broke as soon as the warm
    // presets came down to measured levels.
    // The peak-chroma half of this is an ACCEPTED EXCEPTION since 2026-09-19:
    // see the two tests below.
    expect(chroma(brightest)).toBeGreaterThan(0.03);
  });

  const blondePeakChroma = (): number =>
    Math.max(...Array.from({ length: RAMP_SIZE }, (_, i) => chroma(rampEntry(BLONDE, i / (RAMP_SIZE - 1)))));

  // ACCEPTED EXCEPTION (2026-09-19, docs/decisions/0006): the blonde chosen by
  // eye is the former dark blonde, peak stop 0.050, which peaks at 0.04985 on
  // the 64-entry ramp against this 0.05. Threshold unchanged.
  it.fails('ACCEPTED EXCEPTION (blonde chosen by eye 2026-09-19, ADR 0006): blonde peak chroma > 0.05', () => {
    expect(blondePeakChroma()).toBeGreaterThan(0.05);
  });
  it('accepted exception still reads 0.04985: blonde peak chroma', () => {
    expect(blondePeakChroma()).toBeCloseTo(0.04985, 5);
  });

  it('black on blonde actually comes out black', () => {
    const darkest = recolourPixel(BLONDE_HAIR.low, BLONDE_HAIR, JET);
    const brightest = recolourPixel(BLONDE_HAIR.high, BLONDE_HAIR, JET);

    expect(darkest.L).toBeCloseTo(rampLow(JET), 5);
    expect(brightest.L).toBeCloseTo(rampHigh(JET), 5);

    // Every output pixel is darker than every input pixel.
    expect(brightest.L).toBeLessThan(BLONDE_HAIR.low);

    // Jet black is nearly achromatic. Forcing chroma in would read as dye.
    expect(chroma(brightest)).toBeLessThan(0.02);
  });

  it('keeps relative strand detail through both extremes', () => {
    // Three strands, dark to light. Whatever the target, they must stay in
    // order and stay distinguishable — that separation IS the strand detail,
    // and flattening it is what makes a recolour look like paint.
    const strands = [0.40, 0.45, 0.50];

    for (const target of [BLONDE, JET]) {
      const out = strands.map((L) => recolourPixel(L, BLACK_HAIR, target).L);
      expect(out[0]).toBeLessThan(out[1]);
      expect(out[1]).toBeLessThan(out[2]);
      expect(out[2] - out[0]).toBeGreaterThan(0.05);
    }
  });

  it('keeps pixels below the window distinct, on EVERY preset', () => {
    // THE GAP THIS CLOSES: the test below asserted the extension's whole
    // guarantee against BLONDE alone. The guarantee is about the DARK end on the
    // DARK presets -- that is where the flat block D9 was amended to remove
    // lived -- and no preset that could fail it was ever exercised.
    //
    // Depth is measured, not picked. `tailBelowDepth` across the six fixtures
    // maxes at 0.058 of lightness on `thin-receding-grey` against a 0.258 window
    // = 0.225 window widths, so that is how far below the window real hair
    // reaches. The superseded version used -0.15 against a 0.14-wide window,
    // which is -1.07t: four times deeper than anything measured, and therefore
    // asserting about pixels no head produces.
    //
    // TWO ASSERTIONS, BECAUSE FLOAT DISTINCTNESS IS NOT THE CLAIM. The point of
    // extending rather than clamping is that those pixels look different from
    // each other. Lightness that differs in the fourth decimal and lands on the
    // same 8-bit code is a flat block on screen and a pass in a float test.
    const DEEPEST_TAIL_T = 0.225;
    const enc = (channel: number): number => {
      const x = Math.min(1, Math.max(0, channel));
      const s = x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
      return Math.round(s * 255);
    };
    const screen = (lab: { L: number; a: number; b: number }): string => {
      const { r, g, b } = okLabToLinearRgb(lab);
      return `${enc(r)},${enc(g)},${enc(b)}`;
    };

    // Window normalised to [0, 1], so an offset reads directly in window widths.
    for (const target of HAIR_TARGETS) {
      const steps = [0, -1 / 3, -2 / 3, -1].map((k) => k * DEEPEST_TAIL_T);
      const samples = steps.map((d) => rampSample(target, d, 0, 1));
      for (let i = 1; i < samples.length; i++) {
        expect(
          samples[i].L,
          `${target.id} at ${steps[i].toFixed(3)}t is not darker than ${steps[i - 1].toFixed(3)}t`,
        ).toBeLessThan(samples[i - 1].L);
        expect(
          screen(samples[i]),
          `${target.id} at ${steps[i].toFixed(3)}t renders identically to ${steps[
            i - 1
          ].toFixed(3)}t: rgb(${screen(samples[i])})`,
        ).not.toBe(screen(samples[i - 1]));
      }
    }
  });

  it('keeps pixels outside the window distinct from each other', () => {
    // This replaces a test that asserted the opposite, on that test's own
    // instruction: it documented the hard clamp and said to replace it if a
    // softer mapping landed.
    //
    // A flat block is many pixels reading ONE ramp entry, so varying the ramp
    // cannot help there — the fix has to be that they stop sharing an entry.
    // Outside the window, hue and chroma hold at the endpoint and lightness
    // continues at the ramp's own end slope.
    const edge = recolourPixel(BLACK_HAIR.low, BLACK_HAIR, BLONDE);
    const below = recolourPixel(BLACK_HAIR.low - 0.05, BLACK_HAIR, BLONDE);
    const wayBelow = recolourPixel(BLACK_HAIR.low - 0.15, BLACK_HAIR, BLONDE);

    expect(below.L).toBeLessThan(edge.L);
    expect(wayBelow.L).toBeLessThan(below.L);

    // Identity is the endpoint's: hue is unchanged, only length moves.
    expect(hueDeg(below)).toBeCloseTo(hueDeg(edge), 4);
    expect(hueDeg(wayBelow)).toBeCloseTo(hueDeg(edge), 4);
  });

  it('extends the bright end too, which is where the tail actually is', () => {
    // Measured, the bright tail is 4x deeper than the dark one and carries
    // 10-18% of the window width in spread against 1-11% below. On
    // thick-straight-dark the dark tail spread is 1% — nothing to recover —
    // while its bright tail is 18%. An extension applied at only the dark end
    // would have missed the half that matters. See SPEC section 4.6.
    const edge = recolourPixel(BLACK_HAIR.high, BLACK_HAIR, BLONDE);
    const above = recolourPixel(BLACK_HAIR.high + 0.05, BLACK_HAIR, BLONDE);

    expect(above.L).toBeGreaterThan(edge.L);
    expect(hueDeg(above)).toBeCloseTo(hueDeg(edge), 4);
  });

  it('keeps desaturating past the bright end, so shine reads as light', () => {
    // The specular rolloff above t=0.8 exists because the brightest pixels on
    // hair are specular and full pigment there reads as dyed plastic. Freezing
    // chroma at the endpoint would stop that rolloff exactly where it should
    // continue: a pixel past the window is further into the specular regime,
    // not level with it. Recovering the bright tail without this would render
    // shine as hair colour, which is worse than the flat block it replaces.
    const edge = recolourPixel(BLACK_HAIR.high, BLACK_HAIR, BLONDE);
    const above = recolourPixel(BLACK_HAIR.high + 0.05, BLACK_HAIR, BLONDE);
    const wayAbove = recolourPixel(BLACK_HAIR.high + 0.15, BLACK_HAIR, BLONDE);

    expect(chromaOf(above)).toBeLessThan(chromaOf(edge));
    expect(chromaOf(wayAbove)).toBeLessThan(chromaOf(above));
    // Never through zero, which would flip hue by 180 degrees.
    expect(chromaOf(wayAbove)).toBeGreaterThanOrEqual(0);
  });

  it('also desaturates past the dark end, where chroma rises into the midtone', () => {
    // Same arithmetic, same direction, for a different physical reason: a
    // strand deeper in shadow shows less of its colour. Both ends fall, and
    // neither is a special case in the code.
    const edge = recolourPixel(BLACK_HAIR.low, BLACK_HAIR, BLONDE);
    const below = recolourPixel(BLACK_HAIR.low - 0.15, BLACK_HAIR, BLONDE);

    expect(chromaOf(below)).toBeLessThan(chromaOf(edge));
    expect(chromaOf(below)).toBeGreaterThanOrEqual(0);
  });

  it('is continuous at the window edge, so there is no visible kink', () => {
    // The slope outside is the ramp's own slope at that end, which is what
    // makes this need no tuning constant. Approaching the edge from either
    // side has to converge on the same value and the same rate of change.
    const inside = recolourPixel(BLACK_HAIR.low + 0.001, BLACK_HAIR, BLONDE);
    const outside = recolourPixel(BLACK_HAIR.low - 0.001, BLACK_HAIR, BLONDE);
    const edge = recolourPixel(BLACK_HAIR.low, BLACK_HAIR, BLONDE);

    expect(inside.L - edge.L).toBeCloseTo(edge.L - outside.L, 4);
  });

  it('gives every preset a non-flat ramp end to extend along', () => {
    // The mechanism reads its slope from the ramp's first and last segments. A
    // preset with a flat end segment would extend by nothing and the flat block
    // would come back for that preset alone, silently. Interior stops are linear
    // between the endpoints, so the end slope IS the envelope width: 0.354 on
    // five presets since SPEC 8 step 4, 0.254 and 0.312 on jet and dark brown,
    // 0.2116 on silver, where the range was 0.180 to 0.260 before it.
    const step = 1 / RAMP_SIZE;
    for (const target of HAIR_TARGETS) {
      const low = (rampEntry(target, step).L - rampEntry(target, 0).L) / step;
      const high = (rampEntry(target, 1).L - rampEntry(target, 1 - step).L) / step;
      expect(low, `${target.id} low end slope`).toBeGreaterThan(0.05);
      expect(high, `${target.id} high end slope`).toBeGreaterThan(0.05);
    }
  });

});

describe('narrow lightness windows', () => {
  it('widens a window too tight to stretch a ramp across', () => {
    // Uniform hair can measure a p5..p95 of almost nothing. Mapping a full ramp
    // onto that amplifies sensor noise into banding: every scrap of shadow
    // becomes a lowlight.
    const widened = usableRange(0.5, 0.52);
    expect(widened.high - widened.low).toBeCloseTo(MIN_LIGHTNESS_RANGE, 6);
    // Widened around the middle, so the hair does not shift lighter or darker.
    expect((widened.low + widened.high) / 2).toBeCloseTo(0.51, 6);
  });

  it('leaves a usable window alone', () => {
    const kept = usableRange(0.3, 0.6);
    expect(kept.low).toBe(0.3);
    expect(kept.high).toBe(0.6);
  });
});
