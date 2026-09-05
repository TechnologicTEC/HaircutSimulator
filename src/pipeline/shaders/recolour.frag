#version 300 es
precision highp float;

// D9 — recolour, and the final draw to the screen.
//
// Sets chroma from the target rather than rotating what is already there.
// Rotation was tried in the spike and did nothing visible on either grey or
// near-black hair, because rotating a near-zero chroma vector leaves it near
// zero — and those are the two ends of the range this feature most needs to
// work on (SPEC section 4).
//
// WHAT CROSSES THE CPU/GPU BOUNDARY, AND HOW OFTEN
//
// Per frame: nothing. This pass reads the camera frame, the feathered mask, and
// a 64-entry ramp texture. The ramp and uRange are uploaded when the user picks
// a different colour, and at no other time.
//
// It would be easy to rebuild the ramp from the live measurement every time a
// colour reading lands, which is a few times a second. That is wrong twice
// over: it re-uploads constantly for no visible gain, and a ramp that moves at
// 3Hz makes the recolour shimmer as the measurement wanders.
//
// The measured colour supplies uRange — where the hair's lightness sits — and
// nothing else. It does not choose or suggest the target: D7 claims nothing
// (ADR 0005), so the target is whatever the user picked and only that.

uniform sampler2D uFrame;
uniform sampler2D uMask;
uniform sampler2D uRamp;

// Lightness window the hair actually occupies: [p5, p95] of the measured
// samples, widened if too narrow. See usableRange in src/colour/ramp.ts.
uniform vec2 uRange;
// 0 shows the untouched camera frame, 1 the full recolour. The mask scales this
// per pixel, so feathered edges blend rather than cut.
uniform float uAmount;

in vec2 vUv;
out vec4 fragColour;

float srgbToLinear(float c) {
  return c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4);
}

float linearToSrgb(float c) {
  return c <= 0.0031308 ? c * 12.92 : 1.055 * pow(c, 1.0 / 2.4) - 0.055;
}

vec3 linearToOkLab(vec3 lin) {
  float l = 0.4122214708 * lin.r + 0.5363325363 * lin.g + 0.0514459929 * lin.b;
  float m = 0.2119034982 * lin.r + 0.6806995451 * lin.g + 0.1073969566 * lin.b;
  float s = 0.0883024619 * lin.r + 0.2817188376 * lin.g + 0.6299787005 * lin.b;

  float lr = pow(max(l, 0.0), 1.0 / 3.0);
  float mr = pow(max(m, 0.0), 1.0 / 3.0);
  float sr = pow(max(s, 0.0), 1.0 / 3.0);

  return vec3(
    0.2104542553 * lr + 0.7936177850 * mr - 0.0040720468 * sr,
    1.9779984951 * lr - 2.4285922050 * mr + 0.4505937099 * sr,
    0.0259040371 * lr + 0.7827717662 * mr - 0.8086757660 * sr
  );
}

vec3 okLabToLinear(vec3 lab) {
  float lr = lab.x + 0.3963377774 * lab.y + 0.2158037573 * lab.z;
  float mr = lab.x - 0.1055613458 * lab.y - 0.0638541728 * lab.z;
  float sr = lab.x - 0.0894841775 * lab.y - 1.2914855480 * lab.z;

  float l = lr * lr * lr;
  float m = mr * mr * mr;
  float s = sr * sr * sr;

  return vec3(
     4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s
  );
}

void main() {
  vec3 srgb = texture(uFrame, vUv).rgb;
  float coverage = texture(uMask, vUv).r;

  vec3 lin = vec3(srgbToLinear(srgb.r), srgbToLinear(srgb.g), srgbToLinear(srgb.b));

  // Nothing to do outside the hair. Skipping the round trip here also avoids
  // the pow() cost on most of the frame.
  float strength = coverage * uAmount;
  if (strength <= 0.001) {
    fragColour = vec4(srgb, 1.0);
    return;
  }

  vec3 lab = linearToOkLab(lin);

  // Where this pixel sits within the hair's own lightness range. This is the
  // strand detail: the ordering and relative spacing of lightness across the
  // hair is what reads as shine and depth, and carrying it through as a ramp
  // position preserves it while letting the absolute lightness change.
  //
  // Preserving absolute lightness instead would mean black hair recoloured
  // blonde stays black, which is the single most likely real request for this
  // app. See the D9 amendment in docs/SPEC.md.
  //
  // HARD CLAMP. 10% of pixels sit outside a p5-p95 window by construction, and
  // measured as a distribution the smoothed window pins 12-15% on five of six
  // fixtures — close to that, and not much for a soft knee to recover (SPEC
  // section 4.6).
  //
  // The exception is curly-blonde at 0.186 +/- 0.217 low, 0.300 +/- 0.323 on
  // one side. That sd, not that mean, is the finding: the window intermittently
  // loses the hair rather than sitting steadily off it, and a knee reshapes the
  // mapping without changing its tracking. Still worth adding as a cap on the
  // worst instant, since 89% of one side on a single ramp entry is a visible
  // flat blob. Not yet applied.
  float t = clamp((lab.x - uRange.x) / max(uRange.y - uRange.x, 1e-4), 0.0, 1.0);

  // Half-texel inset so the first and last ramp entries are reachable rather
  // than half-blended with the clamp.
  float rampU = mix(0.5 / 64.0, 1.0 - 0.5 / 64.0, t);
  vec3 target = texture(uRamp, vec2(rampU, 0.5)).rgb;

  vec3 recoloured = okLabToLinear(target);
  vec3 blended = mix(lin, recoloured, strength);

  fragColour = vec4(
    linearToSrgb(blended.r),
    linearToSrgb(blended.g),
    linearToSrgb(blended.b),
    1.0
  );
}
