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

void main() {
  float wet = texture2D(uWetness, vUv).r;
  float flow = smoothstep(0.04, 0.45, wet);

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
    coord += wetGrad * uTexelSize * uEdgeDrift * flow * (1.0 - wet) * uDt * 60.0;
  }

  vec4 result = texture2D(uSource, coord);

  float diffuse = clamp(uDiffusionRate * flow * uDt, 0.0, 1.0);
  if (diffuse > 0.0005) {
    vec4 sum =
      texture2D(uSource, coord + vec2(uTexelSize.x, 0.0)) +
      texture2D(uSource, coord - vec2(uTexelSize.x, 0.0)) +
      texture2D(uSource, coord + vec2(0.0, uTexelSize.y)) +
      texture2D(uSource, coord - vec2(0.0, uTexelSize.y));
    result = mix(result, (result * 4.0 + sum) * 0.125, diffuse);
  }

  float dissipation = mix(uDissipationDry, uDissipationWet, flow);
  gl_FragColor = result * exp(-dissipation * uDt);
}
