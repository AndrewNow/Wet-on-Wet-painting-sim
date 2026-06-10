precision highp float;

/*
 * Multiplicative removal — the inverse of a splat. Powers the bleach tool,
 * the sponge, and water dilution in the mixing well.
 *
 * The footprint is a power-curve falloff modulated by low-frequency fbm so
 * absorption is soft and uneven rather than a clean circle.
 *
 * uWetInfluence lerps between:
 *  - 0: lift regardless of moisture (bleach, dilution)
 *  - 1: lift gated by local wetness (sponge — you can't lift dry paint
 *    with a dry sponge)
 */

varying vec2 vUv;

uniform sampler2D uTarget;
uniform sampler2D uWetness;
uniform float uAspect;
uniform vec2 uPoint;
uniform float uRadius;
uniform float uStrength;
uniform float uWetInfluence;
uniform float uSeed;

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
  v += 0.125 * noise(p * 4.37);
  return v / 0.875;
}

void main() {
  vec2 p = vUv - uPoint;
  p.x *= uAspect;
  float dist = length(p);

  float t = clamp(1.0 - dist / max(uRadius, 1e-6), 0.0, 1.0);
  float mask = pow(t, 0.8);

  // Irregular, absorbent footprint.
  float n = fbm(vUv * 26.0 + uSeed * 17.0);
  mask *= mix(0.55, 1.15, n);

  float wet = texture2D(uWetness, vUv).r;
  float gate = mix(1.0, mix(0.05, 1.0, smoothstep(0.02, 0.6, wet)), uWetInfluence);

  float lift = clamp(uStrength * mask * gate, 0.0, 1.0);
  vec4 base = texture2D(uTarget, vUv);
  gl_FragColor = base * (1.0 - lift);
}
