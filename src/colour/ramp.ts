/**
 * D9 — the colour ramp a recolour maps hair onto.
 *
 * The rejected approach was rotating the existing chroma vector towards a
 * target hue. It failed at both ends of the range: grey and near-black hair
 * have near-zero chroma, and rotating a zero-length vector leaves it zero, so
 * the hue slider did nothing on either subject (SPEC section 4). Setting chroma
 * from the target instead works regardless of what the hair started with.
 *
 * A single flat colour would look like paint. Real hair reads as hair because
 * its lightness varies strand to strand, and that variation carries the shine
 * and the depth. So the target is a **ramp** rather than a colour: dark strands
 * take the lowlight end, bright strands take the highlight end, and the
 * per-pixel position along the ramp comes from that pixel's own lightness.
 *
 * MULTI-TONE: hue varies along the ramp, not just lightness and chroma.
 *
 * The first version gave each preset one hue and one peak chroma, and scaled
 * that chroma by a fixed curve. That curve encoded two things hair really does
 * — chroma rises with lightness, then falls at the very top where highlights
 * are specular and take the colour of the light rather than the hair. Both are
 * kept. What it could not express is the third, which is most of why a
 * single-hue ramp reads as dyed:
 *
 *   **Real hair changes hue from root to tip.** Lowlights sit cooler and
 *   duller, midtones carry the colour the shade is named for, and highlights
 *   run warmer as well as lighter. A ramp holding one hue across its whole
 *   range is a colour swatch stretched over a head.
 *
 * So a target is now a short list of stops, each with its own lightness, hue
 * and chroma, interpolated between. The two effects the old curve encoded are
 * expressed directly in the stop values instead of being applied on top, which
 * is strictly more expressive and keeps them visible where they are set.
 *
 * Interpolation is polar — lightness, chroma and hue each interpolated
 * separately — rather than Cartesian in a/b. Interpolating a and b directly
 * between two hues passes near the neutral axis and desaturates through the
 * middle of the transition. The arcs here are small, so the difference is
 * subtle, but it is subtle in the direction of looking washed out.
 *
 * The ramp is built on the CPU and uploaded as a 64-entry lookup texture. It
 * changes when the user picks a different colour and at no other time — see
 * the note on the boundary in recolour.frag.
 */

import { okLabToLinearRgb } from './lms';
import type { OkLab } from './lms';

/** One point along a target's ramp. */
export interface RampStop {
  /** Position, 0 at the deepest lowlight and 1 at the brightest highlight. */
  readonly t: number;
  readonly L: number;
  /** OKLab hue angle in degrees. Meaningless where chroma is ~0, e.g. silver. */
  readonly hueDeg: number;
  readonly chroma: number;
}

export interface HairTarget {
  readonly id: string;
  readonly name: string;
  /**
   * Ordered by `t`, starting at 0 and ending at 1.
   *
   * Lightness must increase strictly from stop to stop. That is not a style
   * rule — the recolour maps each pixel's relative lightness to a ramp
   * position, so a non-monotonic ramp swaps two strands over and the hair reads
   * as noise instead of depth. `tests/ramp.test.ts` asserts it on every preset.
   */
  readonly stops: readonly RampStop[];
}

/**
 * Starting presets. These are eyeball values and expected to be tuned by
 * looking at them, which is the only way this particular thing can be judged —
 * the instruments can confirm the chroma was set, not that the result reads as
 * hair.
 *
 * Three revisions so far, all from live viewing:
 *
 *   1. Silver and platinum read as neon and came down substantially in
 *      lightness. Nobody's hair, dyed included, reaches the lightness the first
 *      values used. Jet was too black and came up.
 *   2. **Silver was blue.** It sat at hue 250°, which in OKLab is −a/−b, and it
 *      read as slate. The reasoning behind the first revision was that "cool"
 *      is the opposite of "neon warm", and for a light achromatic shade that is
 *      simply wrong: silver hair is achromatic or very slightly warm, and blue
 *      is the one hue that reads unmistakably as fake.
 *   3. **Two corrections that the blue had been hiding**, below.
 *
 * SILVER WAS ALSO TOO DARK, and nobody could see it while it was blue.
 *
 * Removing the blue did not change silver's lightness — the envelope stayed at
 * 0.46–0.68 and the rendered greys matched to within a hex digit. What changed
 * is that a blue-grey against warm skin reads as metallic, and the same
 * lightness in warm grey reads as mousy brown. So the fix exposed a second
 * fault rather than causing one: at 0.46–0.68 silver is a mid-DARK grey, close
 * enough to jet's highlight (L 0.41) that a frame where the window drifts one
 * way for each can read as inverted. Raised to 0.52–0.74, which is a change to
 * an approved value made on purpose: it was approved while blue, and the blue
 * was concealing it.
 *
 * THE WARM PRESETS CARRIED ROUGHLY TWICE THE CHROMA OF REAL HAIR.
 *
 * Blonde read as yellow and dark blonde as mustard, which is what too much
 * chroma for the lightness looks like. Platinum was the only shade judged to
 * read as hair, so it is the reference here rather than a candidate for tuning:
 * peak chroma 0.024 at L 0.75, a ratio of about 0.032. Blonde was at 0.14 and
 * dark blonde at 0.15 — four times that.
 *
 * The anchor is measured rather than chosen. Hair chroma across the fixture set
 * runs 0.016 to 0.064, with the grey subject at 0.017 and the blonde subject at
 * 0.064 (SPEC section 4.4). Peak chroma per preset is now set near the measured
 * value for hair of that shade: blonde 0.066 against a measured 0.064, dark
 * blonde 0.050 against 0.043, silver 0.011 against grey's 0.017. Previously
 * blonde peaked at 0.104 and dark blonde at 0.090.
 *
 * ROOT-TO-TIP TRAVEL IS ANCHORED TOO, AND THE OLD COEFFICIENT WAS REASONED.
 *
 * The chroma curve this replaced was `0.3 + 0.7t`, putting the lowlight at 30%
 * of peak, from the principle that a strand in shadow shows less of its colour.
 * Directionally right, and about half of what hair does. Measured from the
 * k-means end clusters, which are ordered lowlight to highlight by
 * construction (the table under D9 in docs/SPEC.md):
 *
 *   blonde        84 readings   +11.2deg +/- 2.4   ratio 0.883
 *   long-brown    85 readings   +13.9deg +/- 3.0   ratio 0.689
 *   dark-blonde   64 readings   +22.4deg +/- 7.5   ratio 0.529
 *   curly-blonde  18 readings   +20.9deg +/- 5.2   ratio 0.486
 *
 * So hue travel is 11-22deg where presets did 20-24, and lowlight-to-peak
 * chroma is 0.49-0.88 where every preset sat at 0.42 -- below the whole
 * measured range, making preset lowlights MORE desaturated than real hair's
 * darkest tone. That is why a side pinned to t=0 read as skin rather than as
 * dark hair. Presets now travel 14deg and hold a ratio of 0.62.
 *
 * The achromatic fixtures are excluded and must stay excluded: hue is
 * atan2(b, a), and thick-straight-dark reported -16.9deg, hair cooling towards
 * the tip, which is not a thing. The ratio is also measured between cluster
 * centroids near p12 and p88 while the ramp spans p5-p95, so the true endpoint
 * ratio is more extreme and 0.62 is conservative.
 *
 * Lightness envelopes stayed fixed through this revision as well, so the travel
 * change can be judged on its own.
 *
 * LIGHTNESS ENVELOPE WIDTH IS ANCHORED. LEVEL IS NOT, AND CANNOT BE.
 *
 * Every preset used to span 0.18-0.26 of lightness. Five now span the anchor,
 * 0.354 since SECTION 8 step 4 (2026-09-19), widened downward with the highlight
 * held, because WIDTH is the one thing about an envelope that a measurement can
 * fix. Jet and dark brown are narrower, on the display bound below. Silver is
 * exempt, at 0.220 x 0.354/0.368 = 0.2116; its reason is beside the preset.
 *
 * SINCE SECTION 8 STEP 2 (2026-09-17) THE SHADER DIVIDES BY THE RAW WINDOW.
 *
 * `uRange` is now the smoothed raw p5-p95, so the realised slope is
 * `envelope width / smoothed raw span`. D9's unit slope is decided as FRAME
 * space. Step 3 re-read that span on the four sound fixtures at 0.354 (0.368
 * rendered at 1.039), and step 4 moved the anchor to it. The paragraphs below
 * are the state before step 2, kept because they are why the re-derivation was
 * owed.
 *
 * 0.368 IS THE NORMALISED COLUMN OF SPEC SECTION 4.8, AND THAT WAS THE ONE THE
 * SHADER DIVIDED BY.
 *
 * `uRange` comes from `hair.lightnessLow/High`, which are percentiles of the
 * D6-NORMALISED samples. Their mean across the four sound pigmented fixtures --
 * excluding grey as sparse and curly-blonde as defective -- is 0.368. The raw
 * mean is 0.349. Since the shader computes
 *
 *     u = (raw pixel L - uRange.low) / (uRange.high - uRange.low)
 *
 * and the ramp spans the envelope linearly over u, the slope with respect to the
 * actual frame pixels is `envelope width / normalised window width`. At 0.368
 * that is exactly 1.000 today.
 *
 * FIRST SHIPPED AT 0.350, WHICH WAS AN ESTIMATE THAT COINCIDED WITH THE RAW MEAN.
 *
 * Kept here because how the number was nearly set matters more than the number.
 * 0.350 was carried forward from a "~0.35" that predated the measurement -- the
 * floors were computed as `high - 0.35` and the table was then read as agreeing
 * rather than as the source. It landed on the raw column (0.349) by coincidence
 * and not on the normalised one, giving a realised slope of 0.95: compressive,
 * and presented as unit slope. That is SPEC's trap 5 inside the change written
 * to avoid it, and the tell was that the number existed before the instrument
 * did. Approving it by eye would have ratified an estimate and left eight values
 * anchored to nothing.
 *
 * WHAT SECTION 8 DOES TO THIS, STATED PRECISELY, BECAUSE IT IS NOT SYMMETRIC.
 *
 * There is no width that is correct both before and after the section 8 fix; the
 * two differ by the 4.8 ratio, about 5%. What 0.368 buys is that the value being
 * judged is correct in the state it is being judged in.
 *
 * After the fix the shader compares like with like, so the denominator becomes
 * the RAW width 0.349 -- whether the fix normalises the pixel or de-normalises
 * the window, the arithmetic is the same -- and 0.368 would render at slope
 * 1.054, mildly amplifying, where 0.350 would render at 1.003. So section 8 still
 * triggers a re-check; it flips the error from compressive to amplifying rather
 * than removing it.
 *
 * The one reading under which 0.368 needs no re-check is if contrast should be
 * preserved in NORMALISED space rather than in the frame's own -- restoring the
 * hair's contrast rather than the room's, which is what D6 exists to do
 * elsewhere. That is a real position and it is not the one recorded here, since
 * per-pixel contrast has always meant contrast against the source frame. Settle
 * it when section 8 is settled; it is the same decision.
 *
 * Why width is anchorable: the shader divides a pixel's offset into the window
 * by the window's width and reads the ramp at that position, so
 *
 *     envelope width / window width  =  the mapping's slope
 *
 * and slope 1 is the value that passes per-pixel contrast through unchanged.
 * Below 1 the recolour compresses strand-to-strand difference, above 1 it
 * amplifies it. At 0.18-0.26 against windows of 0.33-0.39 the presets were
 * compressing everything by roughly a third. That is the justification — NOT
 * "real hair spans 0.35", which is an appeal to a measurement in the wrong
 * space and would be wrong for the reason immediately below.
 *
 * Why level is not anchorable, measured: raw p5 across three blonde fixtures
 * spans 0.211-0.398, wider than the gap between shades, so within-shade spread
 * exceeds the between-shade signal. p5 is how deep the shadows in a clip go, not
 * how much pigment the hair has -- the backlit black-haired fixture measures
 * LIGHTER than dark blonde. Envelope levels therefore stay at the values
 * approved by eye, and only their floors move.
 *
 * THE TWO WIDTHS DIFFER BY THE SKIN RESIDUAL, WHICH IS WHY THE COLUMN MATTERS.
 *
 * An envelope is absolute output lightness in OKLab; a window width is p5-p95 of
 * D6-NORMALISED lightness. The two differ by the subject's own skin residual --
 * `subject skin / canonical skin`, which SPEC section 8 records as unquantified
 * and larger in L. It is multiplicative, so it SCALES a width rather than
 * offsetting it, and the ratio of the two widths is the whole of the gap.
 * Measured per fixture as a session distribution (raw / normalised, then ratio):
 *
 *   thick-straight-dark  0.354 / 0.370   0.954 +/- 0.012
 *   thin-receding-grey   0.236 / 0.257   0.918 +/- 0.022
 *   dark-blonde          0.361 / 0.365   0.991 +/- 0.016
 *   blonde               0.348 / 0.392   0.889 +/- 0.046
 *   curly-blonde         0.371 / 0.562   0.663 +/- 0.065
 *   long-brown           0.331 / 0.341   0.970 +/- 0.036
 *
 * The ratio's own sd is far smaller than either width's, which is the
 * multiplicative model confirming itself: the two widths move together. Two
 * independent six-fixture runs agree to within 0.010 on every fixture.
 *
 * curly-blonde is the exception at 0.663, and its RAW width (0.371) is in line
 * with the other five -- the inflation is in the normalised width. That is its
 * skin reference, already the worst in the set on every other measure (SPEC
 * sections 4.4, 4.6 and 8), not a property of the subject.
 *
 * THE DISPLAY BOUNDS WHERE THE ANCHOR CAN BE APPLIED. TWO PRESETS ARE EXEMPT.
 *
 * The anchor is stated in OKLab, which is perceptually uniform. The screen is
 * 8-bit sRGB, which is not: the encode runs out of codes near black, so below
 * some lightness a step OKLab calls visible lands on no code at all. That is a
 * constraint from the DISPLAY, not an anchor to hair. It does not replace the
 * width anchor; it bounds where the anchor can be applied.
 *
 * Derived, not chosen, and it is ONE equation rather than two constraints --
 * width IS the end slope, so narrowing an envelope also shrinks the drop the
 * extension takes below the floor, which changes the headroom needed:
 *
 *     floor - depth * (high - floor)  >=  L*
 *     =>  floor  >=  (L* + depth * high) / (1 + depth)
 *
 * L* is the lowest OKLab L at which a step of dL still moves at least one 8-bit
 * channel. dL is each fixture's own measured dark-tail spread (SPEC 4.6) and
 * `depth` its own deepest tail, in window widths (SPEC 4.9). EACH FIXTURE IS
 * PAIRED WITH ITS OWN TWO TERMS -- one head at a time -- and the bound is the
 * max across them. It is not assembled from the worst of each, which would
 * describe no actual head and would be tighter: for jet, 0.247 rather than
 * 0.283.
 *
 *   fixture              spread  L*      depth   jet min floor  jet max width
 *   thick-straight-dark  0.005   0.1075  0.068t  0.12679        0.2832   <- binds
 *   thin-receding-grey   0.030   0.0375  0.225t  0.10587        0.3041
 *   dark-blonde          0.012   0.0740  0.133t  0.11348        0.2965
 *   blonde               0.025   0.0375  0.114t  0.07560        0.3344
 *   curly-blonde         0.016   0.0600  0.160t  0.10828        0.3017
 *   long-brown           0.022   0.0600  0.174t  0.11198        0.2980
 *
 * thick-straight-dark binds, and ALONE gives the identical number, so the other
 * five cost nothing. It is also the fixture the dark presets exist for. Two
 * independent step sizes agree on L*: the measured spread 0.005 gives 0.1075 and
 * the ramp texture's own step 0.368/63 = 0.00584 gives 0.1073.
 *
 * Code density off the transfer curve, for scale: ~50 codes per unit L at
 * L 0.02, 100 at 0.06-0.08, 200 at 0.10-0.15, 250-300 at 0.20-0.50.
 *
 * DEPTH IS p95, BECAUSE BOTH ENDS OF THE MEAN/MAX PAIR ARE KNOWN-WRONG.
 *
 * The mean depth of the clamped set is the statistic SPEC 4.6 criticises: it
 * sizes a mechanism against the typical case when the symptom is a worst case.
 * The single deepest pixel is n=1, and one sample driving a decision is what
 * closed D7 -- grey's deepest pixel sits 1.10 window widths below its floor and
 * would alone have forced a 52% exemption on jet. p99 is no fix either: on a
 * reading with few clamped samples it collapses onto that max, and `belowCount`
 * runs as low as 1-11 on the thinnest readings.
 *
 * p95 and p99 were both measured and derived through, and they give the SAME
 * practical ladder -- so the criterion decides nothing, which is the useful
 * result. p95 is taken because it costs less contrast and has more samples
 * behind it. Every fixture is included: a percentile absorbs a single extreme
 * sample without needing an exclusion, so grey needed no special handling here
 * even though it is excluded from the WIDTH anchor for being sparse. Exclusions
 * earn their justification separately each time, and this one did not exist.
 *
 * UNITS, BECAUSE THEY WERE CONFUSED ONCE. Spreads, depths and window widths are
 * all OKLab lightness. Depth divided by that fixture's own window width is in
 * WINDOW WIDTHS and is written `t`. A previous report put 0.025 (a depth in
 * OKLab L) beside 0.025t (a mean depth in window widths); same digits, two
 * meanings, and it made the bound look like it used a mean when it did not.
 *
 * SCOPE: DERIVED FROM JET AND DARK BROWN, APPLIED THERE, AND NOWHERE ELSE.
 *
 * It was briefly applied ladder-wide, because one rule reading
 * `min(anchor, high - floor(high))` is cleaner than a list of exemptions. That
 * moved chestnut, auburn and platinum -- three presets that had been judged by
 * eye and were fine -- to fix two that had been reported, and it made
 * chestnut/auburn worse than it had ever been. Reverted.
 *
 * The rule was not wrong; it was out of scope. This is ADR 0004's error in a new
 * place: a correction applied beyond the variation it was derived from. Preset
 * values are the one part of this project that is not derivable -- the
 * instruments can confirm a value was set, never that it reads as hair -- so a
 * rule that overrides an approved eye judgement is not a better rule.
 *
 *   preset      floor     width    source (step 4, 2026-09-19; highlights held)
 *   jet         0.15632   0.2537   display bound, raw-space inputs
 *   darkbrown   0.17834   0.3117   display bound, raw-space inputs
 *   chestnut    0.216     0.354    anchor
 *   auburn      0.246     0.354    anchor
 *   darkblonde  0.356     0.354    anchor
 *   platinum    0.436     0.354    anchor
 *   blonde      0.506     0.354    anchor
 *   silver      0.5284    0.2116   perceptual exemption, width follows the anchor
 *
 * The bound's depth is in RAW window widths since step 4, divided by each
 * fixture's smoothed raw span (tests/ramp.test.ts DARK_END_FIXTURES).
 *
 * WHAT SCOPING COSTS, RECORDED RATHER THAN HIDDEN. Two things.
 *
 * First, `thin-receding-grey` has to leave the depth term. Including it demands
 * a dark brown floor of 0.2196, above chestnut's judged 0.202, which inverts the
 * ladder -- and ordering is correctness, not taste, since a non-monotonic ladder
 * swaps two shades over. The exclusion is forced, but it also stands on its own:
 * depth in window widths divides by that fixture's own window, grey's is the
 * narrowest in the set (0.257 against ~0.37) exactly because the hair is sparse
 * and the window unrepresentative, and at a typical window its 0.673t would read
 * 0.468t. That is the same reason it leaves the width anchor, not a new one.
 *
 * Second, the tightest pair on the ladder is now dark brown -> chestnut at a
 * rendered gap of 9, where uniform application had put chestnut -> auburn at 9
 * instead. Both arrangements have a gap-9 pair somewhere; this one keeps the six
 * approved presets. Jet -> dark brown, the pair that was actually reported, goes
 * from 7 to 11. For scale: 7 is what read alike and 13 is what read as different.
 *
 * Raising the highlights instead was rejected: jet would need 0.495 to keep
 * width 0.368, and 0.41 is an approved value already raised once for being too
 * black. That is a different preset, not a wider one.
 *
 * HUE AND CHROMA CANNOT SUBSTITUTE FOR THIS. MEASURED, AND THE RESULT IS
 * NEGATIVE.
 *
 * Recorded because it is the fix that will otherwise be proposed again. Jet and
 * dark brown are NOT near-identical in hue and chroma: they differ by chroma
 * 0.017-0.026 and hue 5-7deg, against chestnut/auburn's 0.015-0.022 and
 * 12-13deg. Decomposed at the shadowed end, where the fault was:
 *
 *   pair               total gap   from dL alone   from chroma+hue alone
 *   jet/darkbrown          7             1                  5
 *   chestnut/auburn       13             7                  5
 *
 * BOTH PAIRS GET EXACTLY 5 CODES FROM CHROMA+HUE. What makes chestnut/auburn
 * work is its dL of 0.030, not its 12deg of hue. Holding L equal, the chroma+hue
 * axis delivers 5-8 codes at EVERY lightness from 0.127 to 0.50 -- a weak axis
 * everywhere, not only near black. And exhausting the anchored limits changes
 * nothing measurable: dark brown's chroma raised to long-brown's measured 0.049,
 * its hue moved to chestnut's 40deg, jet's hue raised to 65deg -- the gap stays
 * at 7 in every combination. Zero codes gained. Lightness is the axis, and the
 * answer was to make lightness available again rather than to find another one.
 *
 * HOW THIS WENT UNNOTICED. The extension's guarantee -- that pixels below the
 * window stay distinct instead of collapsing onto one entry -- was asserted
 * against BLONDE alone. The flat block D9 was amended to remove came back at the
 * dark end on the dark presets, and nothing failed. The test now runs on every
 * preset, and asserts on the 8-BIT CODE rather than on float lightness: float
 * distinctness was never the claim. Lightness differing in the fourth decimal
 * that lands on the same code is a flat block on screen and a pass in a float
 * test.
 *
 * THE ANCHOR WAS CONDITIONAL ON THE SECTION 8 SPACE MISMATCH, WHICH IS NOW FIXED.
 *
 * The shader compared a RAW pixel lightness against a NORMALISED window, so the
 * slope it realised was `envelope / normalised window` and 0.368 is that
 * normalised width. Section 8 step 2 made the denominator the raw width, so
 * these envelopes had to be re-derived -- by up to 11% on five fixtures and
 * 34% on curly-blonde. Step 4 did that (2026-09-19); the widths are pending the
 * eye check in step 5.
 *
 * HUE CEILING TIGHTENS AS CHROMA RISES.
 *
 * The 20–100° bound that fixed silver's blue is too loose for a saturated
 * shade: at chroma 0.10, hue 90° is unmistakably yellow, while at chroma 0.013
 * the hue barely shows at all. That is why platinum can sit at 88° and look
 * right where blonde could not. So anything peaking above chroma 0.03 stays
 * within 25–80° — real blonde is a desaturated gold-brown, not a yellow — and
 * the near-achromatic shades keep the wider band. `tests/ramp.test.ts` asserts
 * both.
 *
 * Interior stops sit linearly between the endpoints, so an envelope is fully
 * described by its floor and ceiling and the end slope the extension reads is
 * the envelope width itself — 0.354 on five presets, 0.254 and 0.312 on jet and
 * dark brown, 0.2116 on silver, where the range was 0.180 to 0.260 before.
 *
 * An earlier draft widened all eight envelopes by 0.02–0.06 for no reason and
 * the tests caught it, because jet's highlight rose far enough to stop being
 * darker than blonde's lowlight. This widening is the opposite case: the amount
 * is derived rather than picked, and the highlights do not move at all.
 *
 * DARK BROWN IS SEPARATED FROM JET ON THE LIGHTNESS AXIS.
 *
 * They read alike, and most of why was width: at 0.18 and 0.21 their envelopes
 * differed by 0.03 at the lowlight — the end where they collided — against 0.06
 * at the highlight. Equal widths make that offset constant along the whole ramp,
 * which is most of the fix.
 *
 * The rest is a level change: 0.47 -> 0.49, the midpoint of jet's 0.41 and
 * chestnut's 0.57, so dark brown sits 0.08 from each instead of 0.06 from one
 * and 0.10 from the other.
 *
 * THAT 0.49 IS A SPACING CONVENTION, NOT AN ANCHOR. Nothing measures it and
 * nothing could -- level is the quantity these fixtures cannot settle. It is an
 * even-spacing rule applied to one preset because that preset had a reported
 * fault, and the other seven floors do not obey it: sorted, they gap 0.080 /
 * 0.080 / 0.030 / 0.110 / 0.080 / 0.070 / 0.028. Read it as a tie-break between
 * plausible values; if it reads wrong by eye there is no measurement to defend
 * it.
 *
 * Chroma does not move: at peak 0.045 it is already at what `long-brown`
 * measures (0.049), and tuning chroma up by eye is the drift the anchor exists
 * to stop.
 */
export const HAIR_TARGETS: readonly HairTarget[] = [
  {
    // Width 0.2537, from the sRGB floor bound above rather than from the anchor
    // (0.2527 before step 4). Not an exemption in its own right -- the bound is
    // one rule, applied to jet and dark brown. Binding fixture: long-brown.
    id: 'jet',
    name: 'Jet black',
    stops: [
      { t: 0.0, L: 0.15632, hueDeg: 53, chroma: 0.011 },
      { t: 0.45, L: 0.27048, hueDeg: 57, chroma: 0.015 },
      { t: 0.8, L: 0.35926, hueDeg: 62, chroma: 0.018 },
      { t: 1.0, L: 0.41, hueDeg: 67, chroma: 0.011 },
    ],
  },
  {
    // Width 0.3117, from the sRGB floor bound (0.3105 before step 4). Its
    // separation from jet is an output of the bound rather than a spacing
    // convention: 0.022 of lightness at the floor, 0.08 at the highlight, a
    // minimum rendered gap of 11 against the 7 that read alike. The 0.49
    // highlight remains a spacing convention (the midpoint of jet's 0.41 and
    // chestnut's 0.57) and nothing measures it.
    id: 'darkbrown',
    name: 'Dark brown',
    stops: [
      { t: 0.0, L: 0.17834, hueDeg: 46, chroma: 0.028 },
      { t: 0.45, L: 0.31859, hueDeg: 52, chroma: 0.038 },
      { t: 0.8, L: 0.42767, hueDeg: 56, chroma: 0.045 },
      { t: 1.0, L: 0.49, hueDeg: 60, chroma: 0.031 },
    ],
  },
  {
    id: 'chestnut',
    name: 'Chestnut',
    stops: [
      { t: 0.0, L: 0.216, hueDeg: 40, chroma: 0.038 },
      { t: 0.45, L: 0.3753, hueDeg: 45, chroma: 0.052 },
      { t: 0.8, L: 0.4992, hueDeg: 49, chroma: 0.062 },
      { t: 1.0, L: 0.57, hueDeg: 54, chroma: 0.042 },
    ],
  },
  {
    id: 'auburn',
    name: 'Auburn',
    stops: [
      { t: 0.0, L: 0.246, hueDeg: 28, chroma: 0.053 },
      { t: 0.45, L: 0.4053, hueDeg: 32, chroma: 0.071 },
      { t: 0.8, L: 0.5292, hueDeg: 37, chroma: 0.085 },
      { t: 1.0, L: 0.6, hueDeg: 42, chroma: 0.058 },
    ],
  },
  {
    // CHOSEN BY EYE on the reporter's own head (2026-09-19, ADR 0006), against
    // the measured checks: it renders black and brown hair darker. Level is the
    // eye choice (SPEC 4.8). Width 0.354 (anchor); peak chroma 0.043, the
    // dark-blonde fixture's measured mean; lowlight 0.62 x peak; travel 14deg.
    // Base and interior hues and the highlight chroma are inherited from the
    // preset it was split from, not anchored (SPEC 8 known debt).
    id: 'darkblonde',
    name: 'Dark blonde',
    stops: [
      { t: 0.0, L: 0.274, hueDeg: 56, chroma: 0.027 },
      { t: 0.45, L: 0.4333, hueDeg: 62, chroma: 0.036 },
      { t: 0.8, L: 0.5572, hueDeg: 66, chroma: 0.043 },
      { t: 1.0, L: 0.628, hueDeg: 70, chroma: 0.029 },
    ],
  },
  {
    // Was 'Dark blonde' (step 4 values), relabelled unchanged by eye judgement
    // (2026-09-19, ADR 0006) when the 0.506 blonde was removed as too light in
    // use. It does not lighten dark hair: see the lightening-promise tests.
    id: 'blonde',
    name: 'Blonde',
    stops: [
      { t: 0.0, L: 0.356, hueDeg: 56, chroma: 0.031 },
      { t: 0.45, L: 0.5153, hueDeg: 62, chroma: 0.042 },
      { t: 0.8, L: 0.6392, hueDeg: 66, chroma: 0.05 },
      { t: 1.0, L: 0.71, hueDeg: 70, chroma: 0.034 },
    ],
  },
  // Platinum anchors the chroma-to-lightness ratio the warm presets were
  // rescaled against: peak 0.024 at L 0.75, about 0.032. It is the one preset
  // judged by eye to read as hair.
  //
  // Its travel changed with the rest, from 24deg to 14 and from a 0.42 lowlight
  // ratio to 0.62, because the anchor is measured hair rather than this preset.
  // At peak chroma 0.024 hue is barely visible -- which is why it read correctly
  // at 88deg where blonde did not -- so the change should be small here. Worth a
  // second look regardless: it is the reference.
  {
    id: 'platinum',
    name: 'Platinum',
    stops: [
      { t: 0.0, L: 0.436, hueDeg: 72, chroma: 0.015 },
      { t: 0.45, L: 0.5953, hueDeg: 77, chroma: 0.02 },
      { t: 0.8, L: 0.7192, hueDeg: 82, chroma: 0.024 },
      { t: 1.0, L: 0.79, hueDeg: 86, chroma: 0.013 },
    ],
  },
  // SILVER IS THE ONE EXEMPTION FROM THE WIDTH ANCHOR. Since step 4 its width
  // follows the anchor, 0.220 x 0.354/0.368 = 0.2116, highlight held at 0.74,
  // floor 0.5284 -- allowed only while that floor stays at or above 0.52.
  //
  // Its envelope was raised from 0.46-0.68 to 0.52-0.74 on a recorded finding:
  // the lower range read as mousy brown against warm skin. SPEC D9 says of that
  // finding that perceptual lightness moved while measured lightness did not, so
  // no instrument would have caught it and no test could have been written in
  // advance -- only looking at it. Widening to 0.368 would have put the floor at
  // 0.372, BELOW a value already judged wrong, and rediscovering it by eye is
  // the one outcome that is certainly not worth a judgement round.
  //
  // The exemption has a physical case rather than being a carve-out for a value
  // someone liked. At peak chroma 0.011 there is almost no pigment to read, so
  // lightness carries the entire perception of the shade and the level-to-
  // perception coupling is far tighter than on a pigmented preset. Contrast is
  // what the anchor buys, and a shade whose identity is its level cannot spend
  // level to buy it.
  //
  // Jet is NOT exempted, though its floor moved 0.23 -> 0.042 and it too was
  // raised once for being too black: it has chroma to carry it, and what happens
  // past its floor is the ramp extension's behaviour rather than the envelope's.
  {
    id: 'silver',
    name: 'Silver',
    stops: [
      { t: 0.0, L: 0.5284, hueDeg: 59, chroma: 0.007 },
      { t: 0.45, L: 0.62362, hueDeg: 63, chroma: 0.009 },
      { t: 0.8, L: 0.69768, hueDeg: 68, chroma: 0.011 },
      { t: 1.0, L: 0.74, hueDeg: 73, chroma: 0.007 },
    ],
  },
];

export const RAMP_SIZE = 64;

/** Lightness at the ramp's lowlight end. */
export function rampLow(target: HairTarget): number {
  return target.stops[0].L;
}

/** Lightness at the ramp's highlight end. */
export function rampHigh(target: HairTarget): number {
  return target.stops[target.stops.length - 1].L;
}

/**
 * Interpolate a hue angle the short way round.
 *
 * Plain linear interpolation between, say, 350° and 10° travels backwards
 * through the whole colour wheel and passes through cyan on the way. No preset
 * here spans a wrap, but a warm shade whose lowlight crosses 0° is an obvious
 * thing to add later, and the failure would show up as a stripe of the wrong
 * colour partway along the ramp rather than as anything that looks like a bug.
 */
function lerpHue(from: number, to: number, k: number): number {
  const delta = (((to - from) % 360) + 540) % 360 - 180;
  return from + delta * k;
}

/** One ramp entry as OKLab. Exposed for tests and for showing swatches. */
export function rampEntry(target: HairTarget, t: number): OkLab {
  const { stops } = target;
  const clamped = Math.min(1, Math.max(0, t));

  let upper = 1;
  while (upper < stops.length - 1 && stops[upper].t < clamped) upper += 1;
  const a = stops[upper - 1];
  const b = stops[upper];

  const span = b.t - a.t;
  const k = span <= 0 ? 0 : Math.min(1, Math.max(0, (clamped - a.t) / span));

  const L = a.L + (b.L - a.L) * k;
  const chroma = a.chroma + (b.chroma - a.chroma) * k;
  const radians = (lerpHue(a.hueDeg, b.hueDeg, k) * Math.PI) / 180;

  return { L, a: chroma * Math.cos(radians), b: chroma * Math.sin(radians) };
}

/**
 * The ramp as a texture payload: RAMP_SIZE entries of OKLab, RGBA32F.
 *
 * OKLab rather than RGB, so the shader interpolates in the space the values
 * mean something in and does one conversion at the end.
 */
export function buildRamp(target: HairTarget): Float32Array {
  const data = new Float32Array(RAMP_SIZE * 4);
  for (let i = 0; i < RAMP_SIZE; i++) {
    const { L, a, b } = rampEntry(target, i / (RAMP_SIZE - 1));
    data[i * 4] = L;
    data[i * 4 + 1] = a;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = 1;
  }
  return data;
}

/**
 * The ramp's slopes at its two ends: [dL/dt low, dC/dt low, dL/dt high, dC/dt high].
 *
 * Uploaded as one vec4 beside the ramp itself, on user input and at no other
 * time. The shader needs these to extend the ramp outside the lightness window,
 * and it originally read them back out of the ramp texture — two extra fetches
 * per out-of-window pixel. Measured, that was free on a GPU at full clock and
 * not free once the GPU had downclocked under sustained load, which is exactly
 * where the frame budget is already tight. Four floats on a click costs nothing
 * in either state.
 *
 * Computed here, from the same stops `buildRamp` walks, so there is no second
 * source of truth to drift.
 */
export function rampEndSlopes(target: HairTarget): Float32Array {
  const step = 1 / RAMP_SIZE;
  const at = (t: number): OkLab => rampEntry(target, t);
  const chroma = (c: OkLab): number => Math.hypot(c.a, c.b);

  const low0 = at(0);
  const low1 = at(step);
  const high0 = at(1 - step);
  const high1 = at(1);

  return new Float32Array([
    (low1.L - low0.L) / step,
    (chroma(low1) - chroma(low0)) / step,
    (high1.L - high0.L) / step,
    (chroma(high1) - chroma(high0)) / step,
  ]);
}

/** Hex for a swatch. Display only — never a measurement, and never asserted on. */
export function swatchHex(target: HairTarget, t = 0.62): string {
  const { r, g, b } = okLabToLinearRgb(rampEntry(target, t));
  const encode = (channel: number): string => {
    const clamped = Math.min(1, Math.max(0, channel));
    const srgb = clamped <= 0.0031308 ? clamped * 12.92 : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
    return Math.round(srgb * 255)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${encode(r)}${encode(g)}${encode(b)}`;
}

/**
 * The lightness window the recolour maps from, widened if it is too narrow.
 *
 * `[p5, p95]` of the measured hair comes from the D8 samples. On hair with
 * little tonal variation that window can be very tight, and stretching a full
 * ramp across it amplifies sensor noise into visible banding — every scrap of
 * shadow becomes a lowlight and every scrap of shine a highlight. Widening
 * around the midpoint costs some contrast and avoids that.
 */
export const MIN_LIGHTNESS_RANGE = 0.09;

/**
 * Ramp position for a pixel at lightness `L`, given the render window.
 *
 * The exact arithmetic the shader performs, shared so the mapping most likely
 * to look wrong can be tested without a GPU.
 *
 * The clamp is retained on purpose, and the case against it is weaker than it
 * first looked. Measured as a distribution rather than as a single reading
 * (SPEC section 4.6), it pins 0.12-0.15 of samples on five of six fixtures —
 * close to the 0.10 that [p5, p95] implies by construction, leaving little for
 * a soft knee to recover. The 60% and 86% figures the knee was designed against
 * were near the maximum of their ranges, not typical: `curly-blonde` clamps low
 * at 0.186 +/- 0.217 and its left side at 0.300 +/- 0.323.
 *
 * That sd is the real finding. A coefficient of variation above 1 is not a
 * steadily misaligned window that a differently-shaped mapping corrects; it is
 * a window that intermittently loses the hair. A knee changes the shape of the
 * mapping, and the measured problem is its tracking.
 *
 * A knee is still worth having as a bound on the worst instant — 89% of one
 * side on a single ramp entry is a visible flat blob whether or not it is
 * typical — but it caps a tail rather than fixing the tracking, and should be
 * described that way.
 *
 * Multi-tone raised what clamping costs. The ramp now varies hue along its
 * length, so a side pinned to t=0 renders at the lowlight hue while the other
 * spans to the highlight, and the asymmetry reads as a hue split across one
 * head rather than as a flat patch. Same clamped fraction, more visible
 * failure. See SPEC section 4.6.
 */
export function rampPosition(L: number, low: number, high: number): number {
  const u = (L - low) / Math.max(high - low, 1e-4);
  return Math.min(1, Math.max(0, u));
}

/** Unclamped position, so a caller can see how far outside the window a pixel is. */
export function rampOverflow(L: number, low: number, high: number): number {
  const u = (L - low) / Math.max(high - low, 1e-4);
  return u - Math.min(1, Math.max(0, u));
}

/**
 * One pixel, recoloured. The specification `recolour.frag` implements.
 *
 * The shader computes this itself — per-pixel work belongs in a fragment shader
 * (D1) — so this is not called at render time. It exists so the mapping has one
 * written definition that `tests/ramp.test.ts` can assert against, the way
 * `rampPosition` already did. Change one and change the other.
 *
 * OUTSIDE THE WINDOW THE RAMP IS EXTENDED, NOT CLAMPED. Hue holds at the
 * endpoint, so identity is the endpoint's colour; lightness and chroma each
 * continue at the slope the ramp already has at that end, so pixels out there
 * still differ from each other. A hard clamp gave every one of them the same value, which is what
 * a flat block is — many pixels reading one ramp entry, so a ramp that varies
 * along its length cannot help.
 *
 * The slope is taken from the ramp rather than chosen, which makes the mapping
 * continuous at the window edge: no kink, and no coefficient to tune. What it
 * recovers at each end is whatever the tail still varies by, which was measured
 * before this was built — 1-11% of the window width below, 10-18% above (SPEC
 * section 4.6). A knee would have compressed the in-window pixels to buy back
 * the same variation, and on the two darkest fixtures the dark tail had almost
 * none to buy.
 */
export function rampSample(
  target: HairTarget,
  L: number,
  low: number,
  high: number,
): OkLab {
  const entry = rampEntry(target, rampPosition(L, low, high));
  const overflow = rampOverflow(L, low, high);
  if (overflow === 0) return entry;

  // The same four numbers the shader receives as a uniform, so the written
  // specification and the executing code cannot disagree about the slope.
  const slopes = rampEndSlopes(target);
  const lightnessSlope = overflow < 0 ? slopes[0] : slopes[2];
  const chromaSlopeAtEnd = overflow < 0 ? slopes[1] : slopes[3];

  const lightness = Math.min(1, Math.max(0, entry.L + overflow * lightnessSlope));

  // Chroma continues along its own end slope as well, and both ends fall.
  //
  // Holding chroma at the endpoint would have left the specular rolloff frozen
  // at exactly the point it is meant to keep going: above t=0.8 a preset's
  // chroma drops because the brightest pixels on hair are specular, and shine
  // rendered at full pigment reads as dyed plastic. A pixel past the window is
  // further into that regime, not level with it. Extending the slope means a
  // blown highlight lands brighter AND less saturated than the ramp's top —
  // which is the difference between rendering it as light and rendering it as
  // hair colour.
  //
  // At the dark end the same arithmetic desaturates too, because chroma rises
  // from the lowlight into the midtone, so a deeper shadow shows less of its
  // colour. Both ends are correct for the same reason and neither is a
  // separate case.
  //
  // Scaling a and b together holds hue exactly: only the vector's length moves.
  const chromaEnd = Math.hypot(entry.a, entry.b);
  const chroma = Math.max(0, chromaEnd + overflow * chromaSlopeAtEnd);
  const scale = chromaEnd > 1e-6 ? chroma / chromaEnd : 0;

  return { L: lightness, a: entry.a * scale, b: entry.b * scale };
}

export function usableRange(low: number, high: number): { low: number; high: number } {
  const span = high - low;
  if (span >= MIN_LIGHTNESS_RANGE) return { low, high };
  const middle = (low + high) / 2;
  return { low: middle - MIN_LIGHTNESS_RANGE / 2, high: middle + MIN_LIGHTNESS_RANGE / 2 };
}
