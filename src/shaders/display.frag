precision highp float;

/*
 * Final composite.
 *
 * The dye field stores pigment in Kubelka-Munk K/S space, premultiplied by
 * concentration (rgb = sum of K/S * amount, a = total amount). Mixing is
 * therefore linear in K/S — the spectrally honest way to blend pigments —
 * and only here do we convert back to reflectance:
 *
 *   R = 1 + K/S - sqrt((K/S)^2 + 2 K/S)
 *
 * Thin paint multiplies its reflectance onto the paper (transparent wash);
 * heavy deposits gain body/hiding power so whites read as paint.
 *
 * Also handled here: procedural paper grain, the wet-sheen surface signal,
 * and the tide-line darkening at drying pigment boundaries.
 */

varying vec2 vUv;

uniform sampler2D uDye;
uniform sampler2D uWetness;
uniform vec2 uTexelSize;
uniform float uTime;
uniform float uTideStrength;
uniform vec3 uPaperColor; // linear space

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
  v += 0.25 * noise(p * 2.07);
  v += 0.125 * noise(p * 4.31);
  return v / 0.875;
}

vec3 ksToReflectance(vec3 ks) {
  return 1.0 + ks - sqrt(ks * ks + 2.0 * ks);
}

// Remap low densities so the ghost halo dissolves into the paper grain
// instead of floating on top of it.
float remapCoverage(float a) {
  return a * smoothstep(0.02, 0.15, a);
}

void main() {
  // --- Paper -------------------------------------------------------------
  float tooth = noise(vUv * 720.0);
  float mottle = fbm(vUv * 60.0);
  float fibers = fbm(vec2(vUv.x * 340.0, vUv.y * 96.0));
  float grain = 0.94 + 0.05 * mottle + 0.045 * tooth - 0.035 * fibers;
  vec3 paper = uPaperColor * grain;

  vec4 dye = texture2D(uDye, vUv);
  float amount = remapCoverage(dye.a);
  float wet = texture2D(uWetness, vUv).r;

  // --- Wet sheen: quiet darkening + desaturation of the surface -----------
  float sheen = smoothstep(0.06, 0.65, wet);
  float lum = dot(paper, vec3(0.2126, 0.7152, 0.0722));
  paper = mix(paper, mix(paper, vec3(lum), 0.3) * 0.962, sheen * 0.55);

  // --- Tide line: coverage gradient where the region has dried ------------
  float cl = remapCoverage(texture2D(uDye, vUv - vec2(uTexelSize.x * 1.5, 0.0)).a);
  float cr = remapCoverage(texture2D(uDye, vUv + vec2(uTexelSize.x * 1.5, 0.0)).a);
  float cb = remapCoverage(texture2D(uDye, vUv - vec2(0.0, uTexelSize.y * 1.5)).a);
  float ct = remapCoverage(texture2D(uDye, vUv + vec2(0.0, uTexelSize.y * 1.5)).a);
  float edge = length(vec2(cr - cl, ct - cb));
  float dryness = 1.0 - smoothstep(0.0, 0.5, wet);
  float tide = clamp(edge * 2.4, 0.0, 1.0) * dryness * uTideStrength;

  // --- Pigment -------------------------------------------------------------
  vec3 avgKS = dye.rgb / max(amount, 1e-4);

  // Pigment sits in the grain: concentration modulated by paper tooth,
  // boosted at drying boundaries.
  float concentration = amount * (0.82 + 0.36 * tooth) * (1.0 + tide * 1.5);

  vec3 wash = paper * ksToReflectance(avgKS * min(concentration * 2.4, 18.0));

  // Hiding power for heavy deposits (acrylic body, visible whites).
  float body = clamp(1.0 - exp(-amount * 1.9), 0.0, 0.82);
  vec3 bodyColor = ksToReflectance(avgKS) * (0.93 + 0.07 * grain);
  vec3 color = mix(wash, bodyColor, body * 0.55);

  // Dried boundary texture: a touch more contrast right at the tide line.
  color *= 1.0 - tide * 0.12;

  // Linear -> sRGB
  color = pow(clamp(color, 0.0, 1.0), vec3(1.0 / 2.2));
  gl_FragColor = vec4(color, 1.0);
}
