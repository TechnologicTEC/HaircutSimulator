#version 300 es
precision highp float;

// Sample gathering for colour measurement (D6, D8).
//
// One output texel per sample slot. Each slot reads one pixel of the camera
// frame, decides whether it belongs to the region being measured, and emits its
// colour as linear-light LMS plus a validity weight.
//
// Why LMS and not sRGB, and not OKLab:
//
//   sRGB   is gamma-encoded. No arithmetic may happen in it.
//   LMS    is where the illuminant acts, as a per-channel gain, so it is where
//          the division against skin has to happen (D6). That division needs a
//          skin reference that is not known until the CPU has seen the skin
//          samples, so it cannot happen here.
//   OKLab  is LMS after a cube root. Converting here would put the cube root
//          before the division and leave a k^(1/3) factor of the illuminant
//          in the result — the exact failure D6 exists to fix. See
//          src/colour/lms.ts.
//
// So the shader stops at LMS and the CPU finishes the job. The sRGB decode and
// the 3x3 matrix are the per-pixel part, and they stay here (D1); what crosses
// to the CPU is a few thousand samples a second, not a frame.

uniform sampler2D uFrame;
uniform sampler2D uSelector;

// Region of the frame to sample, in UV. Sampling the frame instead of the
// subject's own bounding box is what left the spike with 74 samples for a k=4
// fit on sparse hair.
uniform vec4 uRegion;
uniform ivec2 uGrid;

// Two ways to decide a pixel is in the region being measured:
//   category mode  the raw class mask, tested against uTargetClass (skin)
//   mask mode      the feathered hair mask, tested against uThreshold (hair)
uniform bool uUseCategory;
uniform float uTargetClass;
uniform float uThreshold;
uniform vec2 uMaskFlip;

out vec4 fragColour;

float srgbToLinear(float c) {
  return c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4);
}

void main() {
  // gl_FragCoord is already half-texel offset, so this lands on cell centres.
  vec2 cell = gl_FragCoord.xy / vec2(uGrid);
  vec2 uv = mix(uRegion.xy, uRegion.zw, cell);

  float valid;
  if (uUseCategory) {
    // NEAREST sampling is mandatory here for the same reason as classify.frag:
    // interpolating between class 0 and class 2 lands on exactly 1.0.
    vec2 selectorUv = mix(uv, 1.0 - uv, uMaskFlip);
    float index = texture(uSelector, selectorUv).r * 255.0;
    valid = abs(index - uTargetClass) < 0.5 ? 1.0 : 0.0;
  } else {
    // Feathered edge texels are blends of hair and whatever is behind it.
    // Including them would mix background into the hair colour, which is a
    // quieter version of the contamination D6 exists to remove.
    valid = texture(uSelector, uv).r >= uThreshold ? 1.0 : 0.0;
  }

  vec3 srgb = texture(uFrame, uv).rgb;
  vec3 lin = vec3(srgbToLinear(srgb.r), srgbToLinear(srgb.g), srgbToLinear(srgb.b));

  vec3 lms = vec3(
    0.4122214708 * lin.r + 0.5363325363 * lin.g + 0.0514459929 * lin.b,
    0.2119034982 * lin.r + 0.6806995451 * lin.g + 0.1073969566 * lin.b,
    0.0883024619 * lin.r + 0.2817188376 * lin.g + 0.6299787005 * lin.b
  );

  fragColour = vec4(lms, valid);
}
