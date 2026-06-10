precision highp float;

/*
 * Semi-Lagrangian advection (Stam), shared by the velocity and dye fields.
 *
 * Wetness gating is the heart of the medium:
 *  - uWetGate = 1 (dye): transport and diffusion are scaled by local wetness,
 *    so pigment in dry regions is locked in place.
 *  - uWetGate = 0 (velocity): the field always advects, but dissipation is
 *    interpolated between a wet rate and a brutal dry rate.
 *
 * uEdgeDrift pulls still-mobile pigment toward drier neighbours, which
 * concentrates it at the perimeter of a drying pool (tide-line build-up).
 */

varying vec2 vUv;

uniform sampler2D uSource;
uniform sampler2D uVelocity;
uniform sampler2D uWetness;
uniform vec2 uTexelSize;
uniform float uDt;
uniform float uDissipationWet;
uniform float uDissipationDry;
uniform float uDiffusionRate;
uniform float uWetGate;
uniform float uEdgeDrift;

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
  float wet = texture2D(uWetness, vUv).r;
  // Wetness -> mobility. Near-dry paper still locks pigment, but the ramp is
  // gentle past the threshold so an ordinary wet stroke (~0.4) runs at roughly
  // half the field velocity — heavy water, not a liquify smear.
  float flow = pow(clamp((wet - 0.03) / 0.72, 0.0, 1.0), 1.35);

  // Static paper-fibre grain, same frequency as the capillary channels in
  // wetness.frag so pigment striations align with the fingering wet front.
  // Squared: most fibres carry weakly, a sparse few carry hard.
  float fibre = noise(vUv * 150.0);
  float grain = 0.3 + 1.7 * fibre * fibre;

  vec2 vel = texture2D(uVelocity, vUv).xy;
  float mobility = mix(1.0, flow, uWetGate);
  vec2 coord = vUv - uDt * vel * uTexelSize * mobility;

  if (uEdgeDrift > 0.0) {
    float wl = texture2D(uWetness, vUv - vec2(uTexelSize.x * 2.0, 0.0)).r;
    float wr = texture2D(uWetness, vUv + vec2(uTexelSize.x * 2.0, 0.0)).r;
    float wb = texture2D(uWetness, vUv - vec2(0.0, uTexelSize.y * 2.0)).r;
    float wt = texture2D(uWetness, vUv + vec2(0.0, uTexelSize.y * 2.0)).r;
    vec2 wetGrad = vec2(wr - wl, wt - wb);
    // Drift downhill on the wetness field while the region is still mobile.
    // Grain-modulated: strong fibres pull pigment hard toward the dry edge,
    // weak ones barely move it — striated, branching tide lines.
    coord += wetGrad * uTexelSize * uEdgeDrift * flow * (1.0 - wet) * uDt * 60.0 * grain;
  }

  vec4 result = texture2D(uSource, coord);

  // Dye diffusion is channelled through the same fibre grain so feathered
  // edges spread unevenly; momentum diffusion (uWetGate = 0) stays smooth.
  float diffuse = clamp(uDiffusionRate * flow * uDt * mix(1.0, grain, uWetGate), 0.0, 1.0);
  if (diffuse > 0.0005) {
    vec4 sum =
      texture2D(uSource, coord + vec2(uTexelSize.x, 0.0)) +
      texture2D(uSource, coord - vec2(uTexelSize.x, 0.0)) +
      texture2D(uSource, coord + vec2(0.0, uTexelSize.y)) +
      texture2D(uSource, coord - vec2(0.0, uTexelSize.y));
    result = mix(result, (result * 4.0 + sum) * 0.125, diffuse);
  }

  // Gate dissipation on dampness rather than mobility: once the paper is
  // properly damp the fluid keeps its momentum and continues to run after the
  // stroke ends, while near-dry regions still kill velocity almost instantly.
  float damp = smoothstep(0.05, 0.4, wet);
  float dissipation = mix(uDissipationDry, uDissipationWet, damp);
  gl_FragColor = result * exp(-dissipation * uDt);
}
