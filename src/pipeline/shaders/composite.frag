#version 300 es
precision highp float;

// Final pass: camera frame tinted by the feathered hair mask, to the screen.
//
// Both textures are bottom-origin. The video is uploaded with
// UNPACK_FLIP_Y_WEBGL set, and MediaPipe uploads its own inputs the same way,
// so a single UV addresses both consistently.

uniform sampler2D uFrame;
uniform sampler2D uMask;
uniform vec3 uTint;
uniform float uStrength;
uniform float uMaskAmount;
// Display handedness: 1 mirrors the image left-for-right, 0 shows it as the
// camera sees it. Set from the same RenderOptions.mirror as recolour.frag, in
// the same line of renderGraph.ts, so the two pass-3 programs cannot disagree.
// Display only: nothing that measures reads this pass.
uniform float uMirror;

in vec2 vUv;
out vec4 fragColour;

void main() {
  vec2 uv = vec2(mix(vUv.x, 1.0 - vUv.x, uMirror), vUv.y);

  vec3 frame = texture(uFrame, uv).rgb;
  float hair = texture(uMask, uv).r * uStrength * uMaskAmount;

  fragColour = vec4(mix(frame, uTint, hair), 1.0);
}
