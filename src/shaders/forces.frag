precision highp float;

/*
 * Auto-flow: a low-amplitude, time-varying curl-noise force field.
 * Curl of a scalar noise potential is divergence-free, so the stirring
 * never fights the pressure solve. Force is gated by wetness — dry paint
 * does not drift.
 */

varying vec2 vUv;

uniform sampler2D uVelocity;
uniform sampler2D uWetness;
uniform float uTime;
uniform float uAmplitude;
uniform float uDt;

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

vec2 curlNoise(vec2 p) {
  const float e = 0.04;
  float n1 = noise(p + vec2(0.0, e));
  float n2 = noise(p - vec2(0.0, e));
  float n3 = noise(p + vec2(e, 0.0));
  float n4 = noise(p - vec2(e, 0.0));
  return vec2(n1 - n2, n4 - n3) / (2.0 * e);
}

void main() {
  vec2 velocity = texture2D(uVelocity, vUv).xy;
  float wet = texture2D(uWetness, vUv).r;

  vec2 p = vUv * 3.2 + vec2(uTime * 0.045, -uTime * 0.034);
  vec2 force = curlNoise(p);

  velocity += force * uAmplitude * uDt * smoothstep(0.04, 0.4, wet);
  gl_FragColor = vec4(velocity, 0.0, 1.0);
}
