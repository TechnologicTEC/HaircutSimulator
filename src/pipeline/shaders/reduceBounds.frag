#version 300 es
precision highp float;

// One step of a min/max reduction: the bounding box of the mask.
//
// D8 makes sampling density scale inversely with coverage, and the single most
// effective way to raise density is to stop sampling the whole frame. On the
// thin-receding-grey fixture hair is ~1.5% of the frame, so a grid over the
// frame throws away 98.5% of its slots — which is how the spike ended up with
// 74 samples for a k=4 fit. Sampling inside the hair's own bounding box raises
// local density by more than an order of magnitude for the same slot count.
//
// Output is vec4(minX, minY, maxX, maxY) in source pixels.

uniform sampler2D uSource;
uniform ivec2 uSourceSize;
// Level 0 reads the single-channel mask; later levels read boxes emitted here.
uniform bool uFirstLevel;
// Mask values below this are not hair. Feathered edge texels are blends, and
// including them would grow the box by the feather radius on every side.
uniform float uThreshold;

out vec4 fragColour;

const int TILE = 8;

// Finite sentinel rather than infinity: an empty tile has to survive being
// written to a float texture, read back, and compared, and inf does not do that
// reliably across drivers. Any real coordinate is far below this.
const float EMPTY = 1.0e9;

void main() {
  ivec2 base = ivec2(gl_FragCoord.xy) * TILE;

  vec2 lo = vec2(EMPTY);
  vec2 hi = vec2(-EMPTY);

  for (int y = 0; y < TILE; y++) {
    for (int x = 0; x < TILE; x++) {
      ivec2 coord = base + ivec2(x, y);
      // Explicit bounds guard rather than CLAMP_TO_EDGE, which would re-read
      // edge texels for out-of-range taps wherever a dimension is not a
      // multiple of TILE.
      if (coord.x >= uSourceSize.x || coord.y >= uSourceSize.y) continue;

      if (uFirstLevel) {
        if (texelFetch(uSource, coord, 0).r >= uThreshold) {
          lo = min(lo, vec2(coord));
          hi = max(hi, vec2(coord));
        }
      } else {
        vec4 box = texelFetch(uSource, coord, 0);
        // Skip tiles that found nothing, or their sentinel becomes the answer.
        if (box.x < EMPTY * 0.5) {
          lo = min(lo, box.xy);
          hi = max(hi, box.zw);
        }
      }
    }
  }

  fragColour = vec4(lo, hi);
}
