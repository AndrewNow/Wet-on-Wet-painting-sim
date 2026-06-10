precision highp float;

/*
 * Wetness field update: gentle advection by the flow, then non-uniform
 * decay. Low-frequency noise varies the drying rate across the sheet, and
 * a neighbourhood average makes pooled regions hold moisture while thin
 * edges dry first — mimicking real paper.
 */

varying vec2 vUv;

uniform sampler2D uWetness;
uniform sampler2D uVelocity;
uniform vec2 uTexelSize;
uniform float uDt;
uniform float uDryingSpeed;
uniform float uTime;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}

float fbm(vec2 p) {
  float v = 0.0;
  v += 0.5 * noise(p);
  v += 0.25 * noise(p * 2.13);
  v += 0.125 * noise(p * 4.41);
  return v / 0.875;
}

void main() {
  vec2 vel = texture2D(uVelocity, vUv).xy;
  vec2 coord = vUv - uDt * vel * uTexelSize * 0.55;
  float wet = texture2D(uWetness, coord).r;

  float sum =
    texture2D(uWetness, vUv + vec2(uTexelSize.x * 3.0, 0.0)).r +
    texture2D(uWetness, vUv - vec2(uTexelSize.x * 3.0, 0.0)).r +
    texture2D(uWetness, vUv + vec2(0.0, uTexelSize.y * 3.0)).r +
    texture2D(uWetness, vUv - vec2(0.0, uTexelSize.y * 3.0)).r;
  float neighbourhood = sum * 0.25;

  float drift = fbm(vUv * 5.0 + uTime * 0.015);
  float rate = uDryingSpeed * (0.6 + 0.8 * drift);

  // Pooled areas (wet neighbourhood) dry slower; exposed edges dry faster.
  rate *= mix(1.35, 0.6, smoothstep(0.05, 0.85, neighbourhood));

  wet -= rate * uDt;
  gl_FragColor = vec4(clamp(wet, 0.0, 1.0), 0.0, 0.0, 1.0);
}
