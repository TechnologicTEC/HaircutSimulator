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

in vec2 vUv;
out vec4 fragColour;

void main() {
  // Mirror horizontally. An unflipped self-view reads as video of someone
  // else rather than as a mirror.
  vec2 uv = vec2(1.0 - vUv.x, vUv.y);

  vec3 frame = texture(uFrame, uv).rgb;
  float hair = texture(uMask, uv).r * uStrength * uMaskAmount;

  fragColour = vec4(mix(frame, uTint, hair), 1.0);
}
