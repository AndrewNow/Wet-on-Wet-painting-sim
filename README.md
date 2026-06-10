# Nijimi — wet-on-wet paint simulator

An interactive wet-on-wet painting surface: ink and pigment that bleed slowly,
hold their shape with weight, and dry into something fixed. Suminagashi meets
high-viscosity acrylic.

## Stack

- **Astro** shell with a single React island (`client:only`)
- **Tailwind CSS v4** for the UI chrome (toolbar, mixer, typography)
- **Three.js / WebGL** — Jos Stam stable fluids on GPU ping-pong render targets
- **Kubelka-Munk spectral mixing** — the dye field stores pigment in K/S
  (absorption/scattering) space, so GPU advection and diffusion blend pigments
  the way real paint mixes: blue + yellow makes green, not grey

## The medium

Three coupled GPU fields drive the feel:

| Field    | Resolution | Contents                                  |
| -------- | ---------- | ----------------------------------------- |
| velocity | sim res    | flow, texels/sec                          |
| dye      | dye res    | K/S pigment premultiplied by concentration |
| wetness  | sim res    | 0 = dry … 1 = saturated                    |

Wetness gates everything. Wet regions flow and diffuse freely; dry regions lock
pigment in place with near-total velocity dissipation. The wetness field decays
non-uniformly (~1.6%/s, modulated by low-frequency paper noise), edges dry
before pools, and pigment drifts toward drying boundaries to form watercolor
tide lines.

## Interactions

- **Drag** to paint. Slow strokes bloom heavy deposits; fast strokes leave thin
  energetic trails. Every stroke carries a little moisture.
- **Scroll** (or the toolbar slider) to resize the brush.
- **Water tool** (droplet) wets the paper without pigment — pre-wet ahead of a
  stroke, or re-wet dried paint to set it bleeding again. Wetness compounds
  toward a saturation ceiling, and saturated zones dry ~3.5x slower.
- **Bleach tool** (burst) lifts pigment toward bare paper with an outward
  radial bloom — wet zones spread dramatically wider before lifting.
- **Sponge tool** absorbs pigment and moisture together with an irregular
  footprint. Slow passes absorb more; dry paint barely lifts.
- **Mixing well** (bottom right): click to deposit the selected pigment, or
  drag swatches in — they physically swirl together via the same fluid sim.
  The water tool dilutes the well (lighter, thinner). Sample the blend with
  the eyedropper to save a custom swatch that carries its dilution into
  strokes (persists for the session).
- **Flow (auto-flow)**: a low-amplitude curl-noise field gently stirs wet paint
  on its own.
- **Wash away**: clear the sheet.

## Develop

```sh
npm install
npm run dev      # http://localhost:4321
npm run build
npm run check    # astro + typescript diagnostics
```

## Structure

```
src/
  components/
    PaintCanvas.tsx    # the island: sim lifecycle, pointer input, tool state
    Toolbar.tsx        # pill toolbar: swatches, water, brush size, flow, clear
    PaletteMixer.tsx   # circular mixing well (its own always-wet sim)
  shaders/
    advect.frag        # wetness-gated semi-Lagrangian advection + diffusion
    divergence.frag    # ∇·u with no-slip boundaries
    pressure.frag      # Jacobi relaxation
    gradient.frag      # pressure gradient subtraction
    splat.frag         # noise-ragged additive deposits (dye/velocity/wetness)
    wetness.frag       # non-uniform drying tick
    forces.frag        # auto-flow curl noise
    display.frag       # K/S -> reflectance, paper grain, sheen, tide lines
  lib/
    fluidSim.ts        # simulation loop, ping-pong buffers, pass ordering
    spectralMix.ts     # Kubelka-Munk color math (hex <-> K/S)
    wetness.ts         # drying parameters
  pages/
    index.astro        # near-empty shell, dark body, the island
```
