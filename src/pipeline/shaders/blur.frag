#version 300 es
precision highp float;

// Feather pass 2 (D3): vertical half of the separable blur.
//
// The source is already a continuous 0..1 mask from pass 1, so this one just
// filters — no classification, and linear sampling is fine here because there
// are no class indices left to average across.

uniform sampler2D uSource;
uniform vec2 uTexel;
uniform float uRadius;

in vec2 vUv;
out vec4 fragColour;

const int MAX_RADIUS = 32;

void main() {
  int radius = int(ceil(uRadius));

  float sum = texture(uSource, vUv).r;
  float weight = 1.0;

  if (radius > 0) {
    float sigma = uRadius * 0.5;
    float denom = 2.0 * sigma * sigma;

    for (int i = 1; i <= MAX_RADIUS; i++) {
      if (i > radius) break;
      float offset = float(i) * uTexel.y;
      float w = exp(-float(i * i) / denom);
      sum += (texture(uSource, vUv + vec2(0.0, offset)).r
            + texture(uSource, vUv - vec2(0.0, offset)).r) * w;
      weight += 2.0 * w;
    }
  }

  fragColour = vec4(sum / weight, 0.0, 0.0, 1.0);
}
