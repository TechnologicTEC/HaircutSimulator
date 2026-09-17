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
// samples, widened if too narrow, smoothed. RAW lightness, the same space as
// lab.x below (SPEC section 8 step 2); it was the D6-normalised window until
// 2026-09-17. See usableRange in src/colour/ramp.ts.
uniform vec2 uRange;
// The ramp's slopes at its two ends: [dL/dt low, dC/dt low, dL/dt high, dC/dt high].
// Uploaded with the ramp, on user input. See rampEndSlopes in src/colour/ramp.ts.
uniform vec4 uEndSlope;
// 0 shows the untouched camera frame, 1 the full recolour. The mask scales this
// per pixel, so feathered edges blend rather than cut.
uniform float uAmount;
// Display handedness, shared with composite.frag. See the comment there. The
// two passes once disagreed -- composite mirrored, this one did not -- so
// picking a preset flipped the view left-for-right. Both now read this.
uniform float uMirror;
// 1 recolours every pixel as if it were hair. An instrument (?coverall=1) for
// comparing rendered output against rampSample on known patches; 0 always in use.
uniform float uCoverAll;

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

const float RAMP_STEP = 1.0 / 64.0;

// The ramp at position t, with the half-texel inset that makes the first and
// last entries reachable rather than half-blended with the edge clamp.
vec3 rampAt(float t) {
  float u = mix(0.5 * RAMP_STEP, 1.0 - 0.5 * RAMP_STEP, t);
  return texture(uRamp, vec2(u, 0.5)).rgb;
}

void main() {
  vec2 uv = vec2(mix(vUv.x, 1.0 - vUv.x, uMirror), vUv.y);
  vec3 srgb = texture(uFrame, uv).rgb;
  float coverage = max(texture(uMask, uv).r, uCoverAll);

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
  // NO HARD CLAMP. Outside the window, hue holds at the endpoint while lightness
  // and chroma each continue at the slope the ramp already has at that end.
  //
  // The clamp this replaces pinned every out-of-window pixel to one ramp entry,
  // which is what a flat block is: many pixels reading the SAME entry, so
  // varying the ramp cannot help there. Measured, the smoothed window pins
  // 5.7-16.7% low and 4.7-6.1% high (SPEC section 4.6).
  //
  // WHY EXTENSION RATHER THAN A KNEE. A knee compresses the tail into a slice
  // of the ramp and pays for it by compressing everything inside the window
  // too. What it buys back is bounded by how much the tail still varies, and
  // that was measured before choosing: below the window the tail spread is
  // 1-11% of the window width -- 1% on thick-straight-dark, 3% on dark-blonde
  // -- while above it, it is 10-18%. A knee sized for the dark end would spend
  // in-window contrast to recover almost nothing. Extension costs the in-window
  // pixels nothing at all, and its effect at each end is automatically
  // proportional to the tail that is actually there.
  //
  // The slopes arrive as a uniform, computed from the same stops that built the
  // ramp. Reading them back out of the ramp texture instead costs two extra
  // fetches per out-of-window pixel, which measured free on a GPU at full clock
  // and not free once it had downclocked under sustained load. Continuity is the
  // point: the same slope either side of the window edge leaves no kink to see
  // and nothing to tune.
  //
  // `rampSample` in src/colour/ramp.ts is the written specification of what
  // follows, and tests/ramp.test.ts asserts against it. Change one, change both.
  float span = max(uRange.y - uRange.x, 1e-4);
  float tRaw = (lab.x - uRange.x) / span;
  float t = clamp(tRaw, 0.0, 1.0);

  vec3 target = rampAt(t);

  float overflow = tRaw - t;
  if (overflow != 0.0) {
    // Whichever end we left. Both slopes run in the increasing-t direction;
    // `overflow` carries the sign, so one expression serves either end.
    vec2 slope = overflow < 0.0 ? uEndSlope.xy : uEndSlope.zw;

    // Bounded only by the sRGB range. A pixel far outside the window is a
    // specular highlight or a deep shadow, and both should read as one.
    target.x = clamp(target.x + overflow * slope.x, 0.0, 1.0);

    // Chroma continues along its end slope too, and both ends fall. Holding it
    // at the endpoint would freeze the specular rolloff exactly where it should
    // keep going -- above t=0.8 a preset's chroma drops because the brightest
    // pixels on hair are specular, and shine at full pigment reads as dyed
    // plastic. A pixel past the window is further into that, not level with it.
    // Scaling a and b together holds hue exactly; only the length moves.
    float chromaEnd = length(target.yz);
    float chroma = max(0.0, chromaEnd + overflow * slope.y);
    target.yz *= chromaEnd > 1e-6 ? chroma / chromaEnd : 0.0;
  }

  vec3 recoloured = okLabToLinear(target);
  vec3 blended = mix(lin, recoloured, strength);

  fragColour = vec4(
    linearToSrgb(blended.r),
    linearToSrgb(blended.g),
    linearToSrgb(blended.b),
    1.0
  );
}
