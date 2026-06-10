/**
 * GPU stable-fluids simulation (Jos Stam) on ping-pong render targets,
 * orchestrated through Three.js.
 *
 * Fields:
 *  - velocity  (sim res, RG)        — texels/sec
 *  - pressure  (sim res, R)         — Jacobi-relaxed each frame
 *  - dye       (dye res, RGBA)      — pigment in Kubelka-Munk K/S space,
 *                                     premultiplied by concentration (alpha)
 *  - wetness   (sim res, R)         — 0 dry .. 1 saturated
 *
 * Per frame: splats -> autoflow forces -> advect velocity -> projection
 * (divergence / pressure / gradient subtract) -> wetness tick -> advect dye
 * -> composite to screen.
 */

import * as THREE from 'three';
import { hexToKS, type Vec3 } from './spectralMix';
import { DEFAULT_WETNESS, type WetnessParams } from './wetness';

import baseVert from '../shaders/base.vert?raw';
import advectFrag from '../shaders/advect.frag?raw';
import divergenceFrag from '../shaders/divergence.frag?raw';
import pressureFrag from '../shaders/pressure.frag?raw';
import gradientFrag from '../shaders/gradient.frag?raw';
import splatFrag from '../shaders/splat.frag?raw';
import wetnessFrag from '../shaders/wetness.frag?raw';
import forcesFrag from '../shaders/forces.frag?raw';
import displayFrag from '../shaders/display.frag?raw';

export interface SimParams {
  /** Momentum diffusion: 0 = thin ink, 1 = heavy acrylic. */
  viscosity: number;
  /** Pigment spread per second in fully wet regions. */
  diffusion: number;
  /** Velocity decay per second while wet (keep high — paint, not water). */
  dissipationWet: number;
  /** Velocity decay per second when dry (near-total lock). */
  dissipationDry: number;
  /** Strength of pigment drift toward drying boundaries (tide-line build-up). */
  edgeDrift: number;
  /** Displayed tide-line darkening. */
  tideStrength: number;
  /** Velocity injected per uv-unit of stroke movement. */
  splatForce: number;
  /** Ragged-edge intensity of splats, 0..1. */
  edgeNoise: number;
  pressureIterations: number;
  autoFlow: boolean;
  autoFlowAmplitude: number;
  wetness: WetnessParams;
}

export const DEFAULT_PARAMS: SimParams = {
  viscosity: 0.85,
  diffusion: 9,
  dissipationWet: 1.7,
  dissipationDry: 14,
  edgeDrift: 9,
  tideStrength: 0.55,
  splatForce: 1500,
  edgeNoise: 0.7,
  pressureIterations: 22,
  autoFlow: false,
  autoFlowAmplitude: 42,
  wetness: DEFAULT_WETNESS,
};

export interface FluidSimOptions {
  canvas: HTMLCanvasElement;
  simRes?: number;
  dyeRes?: number;
  /** Required for pixel sampling (eyedropper). */
  preserveDrawingBuffer?: boolean;
  paperColorHex?: string;
  params?: Partial<SimParams>;
}

interface PaintSplat {
  kind: 'paint';
  x: number;
  y: number;
  dx: number;
  dy: number;
  ks: Vec3;
  amount: number;
  radius: number;
  wetAdd: number;
}

interface WaterSplat {
  kind: 'water';
  x: number;
  y: number;
  dx: number;
  dy: number;
  radius: number;
  wetAdd: number;
}

type Splat = PaintSplat | WaterSplat;

interface DoubleFBO {
  read: THREE.WebGLRenderTarget;
  write: THREE.WebGLRenderTarget;
  texelSize: THREE.Vector2;
  swap(): void;
}

function srgbChannelToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export class FluidSim {
  readonly canvas: HTMLCanvasElement;
  readonly params: SimParams;

  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.Camera;
  private mesh: THREE.Mesh;

  private velocity!: DoubleFBO;
  private pressure!: DoubleFBO;
  private dye!: DoubleFBO;
  private wetness!: DoubleFBO;
  private divergence!: THREE.WebGLRenderTarget;

  private materials: Record<string, THREE.RawShaderMaterial>;
  private splatQueue: Splat[] = [];

  private simRes: number;
  private dyeRes: number;
  private rafId = 0;
  private lastTime = 0;
  private elapsed = 0;
  private running = false;
  private disposed = false;

  constructor(options: FluidSimOptions) {
    this.canvas = options.canvas;
    this.simRes = options.simRes ?? 256;
    this.dyeRes = options.dyeRes ?? 1024;
    this.params = {
      ...DEFAULT_PARAMS,
      ...options.params,
      wetness: { ...DEFAULT_WETNESS, ...options.params?.wetness },
    };

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: false,
      alpha: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: options.preserveDrawingBuffer ?? false,
      powerPreference: 'high-performance',
    });
    this.renderer.autoClear = false;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

    this.scene = new THREE.Scene();
    this.camera = new THREE.Camera();
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);

    const paper = options.paperColorHex ?? '#f3ecdc';
    const paperLinear = [
      srgbChannelToLinear(parseInt(paper.slice(1, 3), 16) / 255),
      srgbChannelToLinear(parseInt(paper.slice(3, 5), 16) / 255),
      srgbChannelToLinear(parseInt(paper.slice(5, 7), 16) / 255),
    ];

    const make = (fragment: string, uniforms: Record<string, THREE.IUniform>) =>
      new THREE.RawShaderMaterial({
        vertexShader: baseVert,
        fragmentShader: fragment,
        uniforms,
        depthTest: false,
        depthWrite: false,
      });

    this.materials = {
      advect: make(advectFrag, {
        uSource: { value: null },
        uVelocity: { value: null },
        uWetness: { value: null },
        uTexelSize: { value: new THREE.Vector2() },
        uDt: { value: 0 },
        uDissipationWet: { value: 0 },
        uDissipationDry: { value: 0 },
        uDiffusionRate: { value: 0 },
        uWetGate: { value: 0 },
        uEdgeDrift: { value: 0 },
      }),
      divergence: make(divergenceFrag, {
        uVelocity: { value: null },
        uTexelSize: { value: new THREE.Vector2() },
      }),
      pressure: make(pressureFrag, {
        uPressure: { value: null },
        uDivergence: { value: null },
        uTexelSize: { value: new THREE.Vector2() },
      }),
      gradient: make(gradientFrag, {
        uPressure: { value: null },
        uVelocity: { value: null },
        uTexelSize: { value: new THREE.Vector2() },
      }),
      splat: make(splatFrag, {
        uTarget: { value: null },
        uAspect: { value: 1 },
        uValue: { value: new THREE.Vector3() },
        uValueW: { value: 0 },
        uPoint: { value: new THREE.Vector2() },
        uRadius: { value: 0.01 },
        uEdgeNoise: { value: 0.7 },
        uSeed: { value: 0 },
        uClampResult: { value: 0 },
      }),
      wetness: make(wetnessFrag, {
        uWetness: { value: null },
        uVelocity: { value: null },
        uTexelSize: { value: new THREE.Vector2() },
        uDt: { value: 0 },
        uDryingSpeed: { value: 0 },
        uTime: { value: 0 },
      }),
      forces: make(forcesFrag, {
        uVelocity: { value: null },
        uWetness: { value: null },
        uTime: { value: 0 },
        uAmplitude: { value: 0 },
        uDt: { value: 0 },
      }),
      display: make(displayFrag, {
        uDye: { value: null },
        uWetness: { value: null },
        uTexelSize: { value: new THREE.Vector2() },
        uTime: { value: 0 },
        uTideStrength: { value: 0.55 },
        uPaperColor: { value: new THREE.Vector3(...paperLinear) },
      }),
    };

    this.resize();
    this.initTargets();
  }

  // --- Public API ----------------------------------------------------------

  start(): void {
    if (this.running || this.disposed) return;
    this.running = true;
    this.lastTime = performance.now();
    const loop = (now: number) => {
      if (!this.running) return;
      const dt = Math.min((now - this.lastTime) / 1000, 1 / 30);
      this.lastTime = now;
      this.elapsed += dt;
      this.step(dt);
      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.rafId);
  }

  /**
   * Deposit pigment + a velocity impulse + carried moisture.
   * Coordinates and deltas in uv space (origin bottom-left).
   */
  splatPaint(
    x: number,
    y: number,
    dx: number,
    dy: number,
    ks: Vec3,
    radius: number,
    amount: number,
    wetAdd = this.params.wetness.brushWetness,
  ): void {
    this.splatQueue.push({ kind: 'paint', x, y, dx, dy, ks, radius, amount, wetAdd });
  }

  /** Inject wetness only — the water tool. Reactivates dried pigment. */
  splatWater(
    x: number,
    y: number,
    dx: number,
    dy: number,
    radius: number,
    wetAdd = this.params.wetness.waterToolWetness,
  ): void {
    this.splatQueue.push({ kind: 'water', x, y, dx, dy, radius, wetAdd });
  }

  /** Wash everything away. */
  clear(): void {
    this.fillTarget(this.velocity.read, 0, 0, 0, 0);
    this.fillTarget(this.velocity.write, 0, 0, 0, 0);
    this.fillTarget(this.pressure.read, 0, 0, 0, 0);
    this.fillTarget(this.pressure.write, 0, 0, 0, 0);
    this.fillTarget(this.dye.read, 0, 0, 0, 0);
    this.fillTarget(this.dye.write, 0, 0, 0, 0);
    this.fillTarget(this.wetness.read, 0, 0, 0, 0);
    this.fillTarget(this.wetness.write, 0, 0, 0, 0);
  }

  /** Saturate the entire sheet (used for always-wet mixing wells). */
  saturate(level = 1): void {
    this.fillTarget(this.wetness.read, level, 0, 0, 1);
    this.fillTarget(this.wetness.write, level, 0, 0, 1);
  }

  /**
   * Read the displayed color at uv coords. Requires the sim to have been
   * created with `preserveDrawingBuffer: true`.
   */
  samplePixel(u: number, v: number): [number, number, number] {
    const gl = this.renderer.getContext();
    const x = Math.floor(u * gl.drawingBufferWidth);
    const y = Math.floor(v * gl.drawingBufferHeight);
    const px = new Uint8Array(4);
    gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return [px[0], px[1], px[2]];
  }

  resize(): void {
    const width = this.canvas.clientWidth || 1;
    const height = this.canvas.clientHeight || 1;
    this.renderer.setSize(width, height, false);
  }

  get aspect(): number {
    return (this.canvas.clientWidth || 1) / (this.canvas.clientHeight || 1);
  }

  dispose(): void {
    this.stop();
    this.disposed = true;
    for (const fbo of [this.velocity, this.pressure, this.dye, this.wetness]) {
      fbo.read.dispose();
      fbo.write.dispose();
    }
    this.divergence.dispose();
    for (const mat of Object.values(this.materials)) mat.dispose();
    this.mesh.geometry.dispose();
    this.renderer.dispose();
  }

  // --- Internals -------------------------------------------------------------

  private createTarget(width: number, height: number): THREE.WebGLRenderTarget {
    return new THREE.WebGLRenderTarget(width, height, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      depthBuffer: false,
      generateMipmaps: false,
    });
  }

  private createDoubleFBO(width: number, height: number): DoubleFBO {
    const fbo = {
      read: this.createTarget(width, height),
      write: this.createTarget(width, height),
      texelSize: new THREE.Vector2(1 / width, 1 / height),
      swap() {
        const tmp = fbo.read;
        fbo.read = fbo.write;
        fbo.write = tmp;
      },
    };
    return fbo;
  }

  private resolution(base: number): { width: number; height: number } {
    const aspect = this.aspect;
    return aspect >= 1
      ? { width: Math.round(base * aspect), height: base }
      : { width: base, height: Math.round(base / aspect) };
  }

  private initTargets(): void {
    const sim = this.resolution(this.simRes);
    const dye = this.resolution(this.dyeRes);
    this.velocity = this.createDoubleFBO(sim.width, sim.height);
    this.pressure = this.createDoubleFBO(sim.width, sim.height);
    this.wetness = this.createDoubleFBO(sim.width, sim.height);
    this.dye = this.createDoubleFBO(dye.width, dye.height);
    this.divergence = this.createTarget(sim.width, sim.height);
  }

  private blit(material: THREE.RawShaderMaterial, target: THREE.WebGLRenderTarget | null): void {
    this.mesh.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.scene, this.camera);
  }

  private fillTarget(target: THREE.WebGLRenderTarget, r: number, g: number, b: number, a: number): void {
    this.renderer.setRenderTarget(target);
    this.renderer.setClearColor(new THREE.Color(r, g, b), a);
    this.renderer.clear(true, false, false);
  }

  private applySplat(
    fbo: DoubleFBO,
    x: number,
    y: number,
    value: [number, number, number],
    valueW: number,
    radius: number,
    edgeNoise: number,
    clampResult: boolean,
  ): void {
    const mat = this.materials.splat;
    mat.uniforms.uTarget.value = fbo.read.texture;
    mat.uniforms.uAspect.value = this.aspect;
    (mat.uniforms.uValue.value as THREE.Vector3).set(...value);
    mat.uniforms.uValueW.value = valueW;
    (mat.uniforms.uPoint.value as THREE.Vector2).set(x, y);
    mat.uniforms.uRadius.value = radius;
    mat.uniforms.uEdgeNoise.value = edgeNoise;
    mat.uniforms.uSeed.value = Math.random() * 100;
    mat.uniforms.uClampResult.value = clampResult ? 1 : 0;
    this.blit(mat, fbo.write);
    fbo.swap();
  }

  private flushSplats(): void {
    const p = this.params;
    for (const splat of this.splatQueue) {
      const force: [number, number, number] = [
        splat.dx * p.splatForce,
        splat.dy * p.splatForce,
        0,
      ];
      // Water pushes gently; paint carries momentum.
      const forceScale = splat.kind === 'water' ? 0.35 : 1;
      this.applySplat(
        this.velocity,
        splat.x,
        splat.y,
        [force[0] * forceScale, force[1] * forceScale, 0],
        0,
        splat.radius * 1.2,
        0.15,
        false,
      );

      if (splat.kind === 'paint') {
        this.applySplat(
          this.dye,
          splat.x,
          splat.y,
          [splat.ks[0] * splat.amount, splat.ks[1] * splat.amount, splat.ks[2] * splat.amount],
          splat.amount,
          splat.radius,
          p.edgeNoise,
          false,
        );
      }

      this.applySplat(
        this.wetness,
        splat.x,
        splat.y,
        [splat.wetAdd, 0, 0],
        0,
        splat.radius * (splat.kind === 'water' ? 1.15 : 0.9),
        0.35,
        true,
      );
    }
    this.splatQueue.length = 0;
  }

  private step(dt: number): void {
    const p = this.params;

    this.flushSplats();

    if (p.autoFlow) {
      const forces = this.materials.forces;
      forces.uniforms.uVelocity.value = this.velocity.read.texture;
      forces.uniforms.uWetness.value = this.wetness.read.texture;
      forces.uniforms.uTime.value = this.elapsed;
      forces.uniforms.uAmplitude.value = p.autoFlowAmplitude;
      forces.uniforms.uDt.value = dt;
      this.blit(forces, this.velocity.write);
      this.velocity.swap();
    }

    // Advect velocity. Viscosity maps to momentum diffusion + wet damping.
    const advect = this.materials.advect;
    advect.uniforms.uSource.value = this.velocity.read.texture;
    advect.uniforms.uVelocity.value = this.velocity.read.texture;
    advect.uniforms.uWetness.value = this.wetness.read.texture;
    (advect.uniforms.uTexelSize.value as THREE.Vector2).copy(this.velocity.texelSize);
    advect.uniforms.uDt.value = dt;
    advect.uniforms.uDissipationWet.value = p.dissipationWet * (1 + p.viscosity);
    advect.uniforms.uDissipationDry.value = p.dissipationDry;
    advect.uniforms.uDiffusionRate.value = p.viscosity * 6;
    advect.uniforms.uWetGate.value = 0;
    advect.uniforms.uEdgeDrift.value = 0;
    this.blit(advect, this.velocity.write);
    this.velocity.swap();

    // Projection: make the velocity field divergence-free.
    const div = this.materials.divergence;
    div.uniforms.uVelocity.value = this.velocity.read.texture;
    (div.uniforms.uTexelSize.value as THREE.Vector2).copy(this.velocity.texelSize);
    this.blit(div, this.divergence);

    const pressure = this.materials.pressure;
    pressure.uniforms.uDivergence.value = this.divergence.texture;
    (pressure.uniforms.uTexelSize.value as THREE.Vector2).copy(this.velocity.texelSize);
    for (let i = 0; i < p.pressureIterations; i++) {
      pressure.uniforms.uPressure.value = this.pressure.read.texture;
      this.blit(pressure, this.pressure.write);
      this.pressure.swap();
    }

    const gradient = this.materials.gradient;
    gradient.uniforms.uPressure.value = this.pressure.read.texture;
    gradient.uniforms.uVelocity.value = this.velocity.read.texture;
    (gradient.uniforms.uTexelSize.value as THREE.Vector2).copy(this.velocity.texelSize);
    this.blit(gradient, this.velocity.write);
    this.velocity.swap();

    // Wetness tick: advection + non-uniform drying.
    const wet = this.materials.wetness;
    wet.uniforms.uWetness.value = this.wetness.read.texture;
    wet.uniforms.uVelocity.value = this.velocity.read.texture;
    (wet.uniforms.uTexelSize.value as THREE.Vector2).copy(this.wetness.texelSize);
    wet.uniforms.uDt.value = dt;
    wet.uniforms.uDryingSpeed.value = p.wetness.dryingSpeed;
    wet.uniforms.uTime.value = this.elapsed;
    this.blit(wet, this.wetness.write);
    this.wetness.swap();

    // Advect dye: wet-gated transport, diffusion, and tide-line drift.
    advect.uniforms.uSource.value = this.dye.read.texture;
    advect.uniforms.uVelocity.value = this.velocity.read.texture;
    advect.uniforms.uWetness.value = this.wetness.read.texture;
    (advect.uniforms.uTexelSize.value as THREE.Vector2).copy(this.dye.texelSize);
    advect.uniforms.uDt.value = dt;
    advect.uniforms.uDissipationWet.value = 0.0;
    advect.uniforms.uDissipationDry.value = 0.0;
    advect.uniforms.uDiffusionRate.value = p.diffusion;
    advect.uniforms.uWetGate.value = 1;
    advect.uniforms.uEdgeDrift.value = p.edgeDrift;
    this.blit(advect, this.dye.write);
    this.dye.swap();

    // Composite.
    const display = this.materials.display;
    display.uniforms.uDye.value = this.dye.read.texture;
    display.uniforms.uWetness.value = this.wetness.read.texture;
    (display.uniforms.uTexelSize.value as THREE.Vector2).copy(this.dye.texelSize);
    display.uniforms.uTime.value = this.elapsed;
    display.uniforms.uTideStrength.value = p.tideStrength;
    this.blit(display, null);
  }
}

export { hexToKS };
