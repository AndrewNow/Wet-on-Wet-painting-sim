precision highp float;

/*
 * Additive splat with a noise-modulated falloff so deposits read as
 * absorbent, slightly ragged marks rather than clean gaussian dots.
 * Used for dye (K/S-space pigment), velocity impulses, and wetness.
 */

varying vec2 vUv;

uniform sampler2D uTarget;
uniform float uAspect;
uniform vec3 uValue;
uniform float uValueW;
uniform vec2 uPoint;
uniform float uRadius;
uniform float uEdgeNoise;
uniform float uSeed;
uniform float uClampResult;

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

void main() {
  vec2 p = vUv - uPoint;
  p.x *= uAspect;
  float dist = length(p);

  // Perturb the effective radius angularly so the rim is irregular.
  float angle = atan(p.y, p.x);
  float rimNoise = noise(vec2(angle * 2.2 + uSeed * 13.0, uSeed * 7.0) + vUv * 30.0);
  float radius = uRadius * (1.0 - uEdgeNoise * 0.45 * rimNoise);

  float falloff = exp(-(dist * dist) / max(radius * radius * 0.45, 1e-8));

  // Micro speckle near the rim — pigment catching in the paper tooth.
  float core = smoothstep(radius * 1.35, radius * 0.55, dist);
  float speck = noise(vUv * 220.0 + uSeed * 31.0);
  falloff *= mix(1.0, 0.3 + 0.7 * speck, uEdgeNoise * (1.0 - core));

  vec4 base = texture2D(uTarget, vUv);
  vec4 result = base + vec4(uValue, uValueW) * falloff;
  if (uClampResult > 0.5) {
    result = clamp(result, 0.0, 1.0);
  }
  gl_FragColor = result;
}
