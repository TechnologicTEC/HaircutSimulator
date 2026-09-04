/**
 * Colour spaces, and the one conversion order that makes D6 work.
 *
 * Three spaces matter here:
 *
 *   sRGB        what the camera hands us. Gamma-encoded. Never do arithmetic in it.
 *   LMS         linear cone response. The illuminant acts here, as a per-channel gain.
 *   OKLab       perceptually uniform. Clustering, chroma and thresholds live here.
 *
 * OKLab is built on LMS: linear sRGB -> LMS -> cube root -> a 3x3 matrix. The
 * cube root is what makes the space uniform, and it is also what makes the
 * order of operations load-bearing for D6. See `divideByReference` below.
 */

export interface Lms {
  readonly l: number;
  readonly m: number;
  readonly s: number;
}

export interface OkLab {
  readonly L: number;
  readonly a: number;
  readonly b: number;
}

/** sRGB transfer function, 0..1 encoded to 0..1 linear. */
export function srgbToLinear(channel: number): number {
  return channel <= 0.04045 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4);
}

export function linearToSrgb(channel: number): number {
  return channel <= 0.0031308 ? channel * 12.92 : 1.055 * Math.pow(channel, 1 / 2.4) - 0.055;
}

/** Linear sRGB to LMS cone response. Ottosson's matrix. */
export function linearRgbToLms(r: number, g: number, b: number): Lms {
  return {
    l: 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b,
    m: 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b,
    s: 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b,
  };
}

/**
 * LMS to OKLab. The cube root happens here, which is why it must happen
 * *after* any illuminant division.
 */
export function lmsToOkLab({ l, m, s }: Lms): OkLab {
  const lRoot = Math.cbrt(l);
  const mRoot = Math.cbrt(m);
  const sRoot = Math.cbrt(s);

  return {
    L: 0.2104542553 * lRoot + 0.793617785 * mRoot - 0.0040720468 * sRoot,
    a: 1.9779984951 * lRoot - 2.428592205 * mRoot + 0.4505937099 * sRoot,
    b: 0.0259040371 * lRoot + 0.7827717662 * mRoot - 0.808675766 * sRoot,
  };
}

export function okLabToLinearRgb({ L, a, b }: OkLab): { r: number; g: number; b: number } {
  const lRoot = L + 0.3963377774 * a + 0.2158037573 * b;
  const mRoot = L - 0.1055613458 * a - 0.0638541728 * b;
  const sRoot = L - 0.0894841775 * a - 1.291485548 * b;

  const l = lRoot * lRoot * lRoot;
  const m = mRoot * mRoot * mRoot;
  const s = sRoot * sRoot * sRoot;

  return {
    r: 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    g: -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    b: -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  };
}

export function srgbToOkLab(r: number, g: number, b: number): OkLab {
  return lmsToOkLab(linearRgbToLms(srgbToLinear(r), srgbToLinear(g), srgbToLinear(b)));
}

/** Chroma: distance from the neutral axis. This is the quantity D7 thresholds. */
export function chroma({ a, b }: OkLab): number {
  return Math.hypot(a, b);
}

/** Hue angle in degrees, 0..360. Meaningless at low chroma — check `chroma` first. */
export function hueDegrees({ a, b }: OkLab): number {
  const degrees = (Math.atan2(b, a) * 180) / Math.PI;
  return degrees < 0 ? degrees + 360 : degrees;
}

/**
 * D6, and the reason this module exists.
 *
 * The illuminant, the exposure and the white balance all act as a single
 * per-channel multiplicative gain on linear cone response. Dividing a measured
 * colour by a reference measured under the same gain cancels it exactly:
 *
 *     (k * hair) / (k * skin) = hair / skin
 *
 * ---
 *
 * DO NOT "simplify" this to a subtraction in OKLab.
 *
 * It is the obvious reading of "measure hair relative to skin" combined with
 * "do colour arithmetic in OKLab", and it does not work. OKLab is a linear
 * transform of the CUBE ROOT of LMS, so a gain that divides out cleanly before
 * the cube root only becomes a scale factor after it:
 *
 *     (k * hair)^(1/3) - (k * skin)^(1/3) = k^(1/3) * (hair^(1/3) - skin^(1/3))
 *
 * The k^(1/3) survives. The measurement stays contaminated by the room, which
 * is the exact failure D6 exists to fix — SPEC section 4 records a dark-haired
 * and a grey-haired subject converging on #96796d and #97796d, one unit apart
 * in one channel, because the reading was dominated by what they shared rather
 * than what distinguished them.
 *
 * So: divide in LMS, convert to OKLab afterwards, and cluster and threshold
 * there. The "arithmetic in OKLab" rule prohibits sRGB; it does not mean the
 * illuminant division belongs after the cube root.
 */
export function divideByReference(sample: Lms, reference: Lms): Lms {
  // A reference channel at or below zero means no usable skin signal in that
  // channel. Guarded rather than allowed to produce Infinity, which would
  // propagate silently through clustering as a plausible-looking outlier.
  const guard = 1e-6;
  return {
    l: sample.l / Math.max(reference.l, guard),
    m: sample.m / Math.max(reference.m, guard),
    s: sample.s / Math.max(reference.s, guard),
  };
}

/**
 * Canonical skin, as linear-light LMS: a mid skin tone under neutral light.
 *
 * The ratio against skin cancels the illuminant, but it also divides out skin's
 * own colour — so a genuinely neutral grey, divided by warm skin, comes back
 * strongly blue. That would make D7 fire on nothing and never on grey hair.
 * Multiplying by a canonical skin value puts a reference skin colour back in
 * place of the subject's, which restores neutral to neutral.
 *
 * The value is stated in sRGB and converted here, because an sRGB triple is
 * checkable by eye against a real face and an LMS triple is not.
 */
const CANONICAL_SKIN_SRGB: readonly [number, number, number] = [194 / 255, 144 / 255, 124 / 255];

export const CANONICAL_SKIN_LMS: Lms = linearRgbToLms(
  srgbToLinear(CANONICAL_SKIN_SRGB[0]),
  srgbToLinear(CANONICAL_SKIN_SRGB[1]),
  srgbToLinear(CANONICAL_SKIN_SRGB[2]),
);

/**
 * Normalised hair colour (D6): cancel the illuminant, then re-impose a
 * canonical skin so the result reads as a colour rather than as a ratio.
 *
 *     (k * hair) / (k * skin) * canonical  =  hair * (canonical / skin)
 *
 * The illuminant `k` cancels exactly, whatever it is. What survives is the
 * subject's own skin divided into the canonical value, and that is a real and
 * unavoidable limitation rather than a rounding error:
 *
 *   - If the subject's skin matches the canonical value, the measurement is
 *     exact.
 *   - The further their skin is from it, the more of their skin's colour leaks
 *     into the reported hair colour.
 *
 * Skin *chromaticity* varies far less across people than skin lightness does —
 * melanin mostly changes how much light comes back, not its hue — so the leak
 * is small in a and b and larger in L. That is the right way round for us,
 * because D7 thresholds on chroma and D9 takes per-pixel lightness from the
 * frame rather than from here.
 *
 * It is not zero, though, and it is correlated with skin tone. That is a
 * fairness-relevant error, and it is the strongest argument for D7 reporting
 * "uncertain" rather than a confident verdict near the boundary.
 */
export function normaliseAgainstSkin(sample: Lms, reference: Lms): OkLab {
  const ratio = divideByReference(sample, reference);
  return lmsToOkLab({
    l: ratio.l * CANONICAL_SKIN_LMS.l,
    m: ratio.m * CANONICAL_SKIN_LMS.m,
    s: ratio.s * CANONICAL_SKIN_LMS.s,
  });
}
