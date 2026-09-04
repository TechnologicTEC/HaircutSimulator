#version 300 es
precision highp float;

// One step of a sum reduction over the mask.
//
// Each output texel is the sum of a TILE x TILE block of the input. Repeated,
// this collapses the mask to a single texel holding the total — the hair pixel
// count, in mask pixels, computed without the mask ever reaching the CPU.
//
// Why this exists rather than a readback and a JS loop: the count is needed for
// face-normalised coverage (D2) and absolute boundary wobble (D5), and reading
// the mask back to count it is the 25.66ms stall that D1 was amended to
// prohibit. See docs/decisions/0001-mask-never-leaves-the-gpu.md.

uniform sampler2D uSource;
uniform ivec2 uSourceSize;

out vec4 fragColour;

// Tile size sets the pass count, not the input size: every input texel is read
// exactly once whatever TILE is, so total work is constant and larger tiles
// just mean fewer framebuffer switches. 8 takes 640x480 to 1x1 in four passes
// (80x60, 10x8, 2x1, 1x1) with a 64-tap loop the compiler handles comfortably.
const int TILE = 8;

void main() {
  ivec2 base = ivec2(gl_FragCoord.xy) * TILE;
  float sum = 0.0;

  // texelFetch with an explicit bounds guard rather than clamped sampling.
  // CLAMP_TO_EDGE would re-read edge texels for out-of-range taps and inflate
  // the total wherever a dimension is not a multiple of TILE.
  for (int y = 0; y < TILE; y++) {
    for (int x = 0; x < TILE; x++) {
      ivec2 coord = base + ivec2(x, y);
      if (coord.x < uSourceSize.x && coord.y < uSourceSize.y) {
        sum += texelFetch(uSource, coord, 0).r;
      }
    }
  }

  fragColour = vec4(sum, 0.0, 0.0, 1.0);
}
