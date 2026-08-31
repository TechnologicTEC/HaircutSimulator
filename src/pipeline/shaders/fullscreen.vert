#version 300 es

// Full-screen triangle generated from gl_VertexID. No vertex buffer and no
// attribute pointers, which matters here: this context is shared with
// MediaPipe, so every piece of state we do not set is state we cannot trust.
// Generating geometry from the vertex index means there is none to collide.

out vec2 vUv;

void main() {
  vec2 corner = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = corner;
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}
