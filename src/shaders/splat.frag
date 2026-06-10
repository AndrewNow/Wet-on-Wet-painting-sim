precision highp float;

/*
 * Additive splat with a noise-modulated, slow power-curve falloff so deposits
 * read as one continuous exhale from dense core to bare paper — no gap
 * between core and halo.
 *
 * Modes:
 *  - uSaturating: accumulate asymptotically toward 1 instead of linear add.
 *    Used for wetness so repeated water applications compound toward a
 *    saturation ceiling.
 *  - uRadialPush: inject an outward radial velocity impulse (uValue.x is the
 *    force magnitude), amplified by local wetness — the bleach bloom.
 */

varying vec2 vUv;

uniform sampler2D uTarget;
uniform sampler2D uWetness;
uniform float uAspect;
uniform vec3 uValue;
uniform float uValueW;
uniform vec2 uPoint;
uniform float uRadius;
uniform float uEdgeNoise;
uniform float uSeed;
uniform float uClampResult;
uniform float uSaturating;
uniform float uRadialPush;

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

  // Sub-1 exponent: density bleeds outward gradually before feathering,
  // rather than dropping off a gaussian cliff.
  float t = clamp(1.0 - dist / max(radius, 1e-6), 0.0, 1.0);
  float falloff = pow(t, 0.65);

  // Micro speckle near the rim — pigment catching in the paper tooth.
  float core = smoothstep(radius * 1.35, radius * 0.55, dist);
  float speck = noise(vUv * 220.0 + uSeed * 31.0);
  falloff *= mix(1.0, 0.3 + 0.7 * speck, uEdgeNoise * (1.0 - core));

  vec4 add = vec4(uValue, uValueW);
  if (uRadialPush > 0.5) {
    float wet = texture2D(uWetness, vUv).r;
    vec2 dir = dist > 1e-5 ? p / dist : vec2(0.0);
    // Wetness amplifies the bloom: wet zones spread dramatically wider.
    add = vec4(dir * uValue.x * (0.35 + 1.3 * wet), 0.0, 0.0);
  }

  vec4 base = texture2D(uTarget, vUv);
  vec4 result;
  if (uSaturating > 0.5) {
    result = base + (vec4(1.0) - base) * add * falloff;
  } else {
    result = base + add * falloff;
  }
  if (uClampResult > 0.5) {
    result = clamp(result, 0.0, 1.0);
  }
  gl_FragColor = result;
}
