#version 300 es
precision highp float;

// Feather pass 1 (D3): turn class indices into a hair mask and blur it
// horizontally.
//
// Classification happens per tap, here, rather than once into an intermediate
// texture, because it has to happen before any interpolation. See isTarget.

uniform sampler2D uMask;
uniform vec2 uTexel;
uniform float uRadius;
uniform float uTargetClass;

// Per-axis mirror of the mask's UVs, 0 or 1 each. Set from ?flipmask= and
// ?flipmaskx=, because the orientation MediaPipe hands back is a fact to be
// observed rather than derived — reading it off their bundle got it wrong.
// Applied here, at the only place the raw mask is sampled, so the feather
// targets and the composite downstream are already video-aligned.
uniform vec2 uMaskFlip;

in vec2 vUv;
out vec4 fragColour;

const int MAX_RADIUS = 32;

// The category mask stores one class index per texel as a byte, so a
// normalised sample reads back as index/255.
//
// uMask MUST be sampled NEAREST. Linear filtering between class 0
// (background) and class 2 (body-skin) averages to exactly 1.0 — the hair
// class — so a smoothed sampler would synthesise a rim of hair along every
// background/shoulder boundary in the frame.
float isTarget(vec2 uv) {
  float index = texture(uMask, uv).r * 255.0;
  return abs(index - uTargetClass) < 0.5 ? 1.0 : 0.0;
}

void main() {
  int radius = int(ceil(uRadius));

  // Mirroring only negates the tap direction, and the kernel is symmetric, so
  // orienting once up front is equivalent to orienting every tap.
  vec2 base = mix(vUv, 1.0 - vUv, uMaskFlip);

  float sum = isTarget(base);
  float weight = 1.0;

  if (radius > 0) {
    float sigma = uRadius * 0.5;
    float denom = 2.0 * sigma * sigma;

    // Fixed bound with an early break: a loop whose limit is a uniform is
    // legal in GLSL ES 3.00 but unrolls badly on some drivers.
    for (int i = 1; i <= MAX_RADIUS; i++) {
      if (i > radius) break;
      float offset = float(i) * uTexel.x;
      float w = exp(-float(i * i) / denom);
      sum += (isTarget(base + vec2(offset, 0.0)) + isTarget(base - vec2(offset, 0.0))) * w;
      weight += 2.0 * w;
    }
  }

  fragColour = vec4(sum / weight, 0.0, 0.0, 1.0);
}
