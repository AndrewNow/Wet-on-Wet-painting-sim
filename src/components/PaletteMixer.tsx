/**
 * A circular mixing well driven by its own always-wet FluidSim instance —
 * a medium-aware palette. Pigment concentration drives value and body:
 *
 *  - Click with a pigment selected to deposit a concentrated mass.
 *  - Click/drag with the water tool to dilute — lighter, thinner, and the
 *    dilution carries into strokes painted with a sampled swatch.
 *  - Drag to stir. Dye lives in K/S space, so blending is Kubelka-Munk.
 *  - The eyedropper samples the blend (color + dilution) as a new swatch.
 */

import { useEffect, useRef, useState, type RefObject } from 'react';
import { FluidSim } from '../lib/fluidSim';
import { hexToKS, rgbToHex } from '../lib/spectralMix';
import { MIXER_WETNESS } from '../lib/wetness';
import type { Swatch, Tool } from './PaintCanvas';

export interface MixerApi {
  addPigment(hex: string): void;
  getWellRect(): DOMRect | null;
}

interface PaletteMixerProps {
  apiRef: RefObject<MixerApi | null>;
  onSample: (swatch: Swatch) => void;
  tool: Tool;
  activeSwatch: Swatch;
}

/** Pigment deposited by a click into the well. */
const DEPOSIT_AMOUNT = 1.5;
/** Dye thinning per dilution splat. */
const DILUTE_STRENGTH = 0.16;

export default function PaletteMixer({ apiRef, onSample, tool, activeSwatch }: PaletteMixerProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const simRef = useRef<FluidSim | null>(null);
  const [eyedropper, setEyedropper] = useState(false);

  // Concentration bookkeeping: dilution = water / (water + pigment).
  const pigmentRef = useRef(0);
  const waterRef = useRef(0);

  const eyedropperRef = useRef(eyedropper);
  eyedropperRef.current = eyedropper;
  const onSampleRef = useRef(onSample);
  onSampleRef.current = onSample;
  const liveRef = useRef({ tool, activeSwatch });
  liveRef.current = { tool, activeSwatch };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const sim = new FluidSim({
      canvas,
      simRes: 72,
      dyeRes: 224,
      preserveDrawingBuffer: true,
      params: {
        wetness: MIXER_WETNESS,
        autoFlow: true,
        autoFlowAmplitude: 30,
        diffusion: 14,
        dissipationWet: 1.0,
        splatForce: 900,
        edgeNoise: 0.35,
        tideStrength: 0,
        edgeDrift: 0,
      },
    });
    sim.saturate(1);
    sim.start();
    simRef.current = sim;

    const wellDilution = () => {
      const total = pigmentRef.current + waterRef.current;
      return total <= 0 ? 0 : Math.min(0.85, waterRef.current / total);
    };

    apiRef.current = {
      addPigment(hex: string) {
        const ks = hexToKS(hex);
        for (let i = 0; i < 3; i++) {
          const angle = Math.random() * Math.PI * 2;
          const r = 0.1 + Math.random() * 0.2;
          const x = 0.5 + Math.cos(angle) * r;
          const y = 0.5 + Math.sin(angle) * r;
          // Nudge the deposit toward the centre so colors meet and mingle.
          sim.splatPaint(x, y, (0.5 - x) * 0.02, (0.5 - y) * 0.02, ks, 0.16, 0.8, 0);
        }
        pigmentRef.current += 3 * 0.8;
      },
      getWellRect() {
        return canvasRef.current?.getBoundingClientRect() ?? null;
      },
    };

    let stirring = false;
    let last = { x: 0, y: 0 };

    const toUv = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      return {
        x: (e.clientX - rect.left) / rect.width,
        y: 1 - (e.clientY - rect.top) / rect.height,
      };
    };

    const onPointerDown = (e: PointerEvent) => {
      const uv = toUv(e);
      const { tool: liveTool, activeSwatch: liveSwatch } = liveRef.current;

      if (eyedropperRef.current) {
        const [r, g, b] = sim.samplePixel(uv.x, uv.y);
        onSampleRef.current({
          hex: rgbToHex([r / 255, g / 255, b / 255]),
          dilution: wellDilution(),
        });
        setEyedropper(false);
        return;
      }

      canvas.setPointerCapture(e.pointerId);
      stirring = true;
      last = uv;

      if (liveTool === 'water') {
        // Water dilutes: concentration drops, value lightens.
        sim.splatDilute(uv.x, uv.y, 0, 0, 0.16, DILUTE_STRENGTH);
        waterRef.current += DILUTE_STRENGTH;
      } else if (liveTool === 'paint') {
        // Deposit the selected pigment as a concentrated mass at the click.
        const ks = hexToKS(liveSwatch.hex);
        sim.splatPaint(uv.x, uv.y, 0, 0, ks, 0.09, DEPOSIT_AMOUNT, 0);
        pigmentRef.current += DEPOSIT_AMOUNT * (1 - liveSwatch.dilution);
        waterRef.current += DEPOSIT_AMOUNT * liveSwatch.dilution;
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!stirring) return;
      const uv = toUv(e);
      if (liveRef.current.tool === 'water') {
        sim.splatDilute(uv.x, uv.y, uv.x - last.x, uv.y - last.y, 0.12, DILUTE_STRENGTH * 0.4);
        waterRef.current += DILUTE_STRENGTH * 0.4;
      } else {
        sim.splatWater(uv.x, uv.y, uv.x - last.x, uv.y - last.y, 0.12, 0);
      }
      last = uv;
    };

    const onPointerUp = (e: PointerEvent) => {
      stirring = false;
      if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
    };

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', onPointerUp);

    return () => {
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerUp);
      apiRef.current = null;
      sim.dispose();
      simRef.current = null;
    };
  }, [apiRef]);

  const handleClearWell = () => {
    const sim = simRef.current;
    if (!sim) return;
    sim.clear();
    sim.saturate(1);
    pigmentRef.current = 0;
    waterRef.current = 0;
  };

  const mixerButton =
    'inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-full border border-chrome-border bg-chrome text-ink-soft backdrop-blur-sm transition-colors duration-200 hover:text-ink-strong';

  return (
    <aside
      className="group fixed bottom-[104px] right-7 z-40 flex flex-col items-center gap-[7px] max-md:bottom-[92px] max-md:right-3.5"
      aria-label="palette mixer"
    >
      <div
        className={`flex gap-1.5 transition-opacity duration-300 group-hover:opacity-100 ${eyedropper ? 'opacity-100' : 'opacity-0'}`}
      >
        <button
          type="button"
          className={`${mixerButton}${eyedropper ? ' bg-[rgba(58,50,40,0.12)] text-ink-strong' : ''}`}
          onClick={() => setEyedropper((v) => !v)}
          aria-label="eyedropper"
          aria-pressed={eyedropper}
        >
          <svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true">
            <path
              d="M19.6 4.4a2.6 2.6 0 0 0-3.7 0l-2.4 2.4-1-1-1.5 1.5 1 1-7.6 7.6-.8 3.7a.7.7 0 0 0 .8.8l3.7-.8 7.6-7.6 1 1 1.5-1.5-1-1 2.4-2.4a2.6 2.6 0 0 0 0-3.7z"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinejoin="round"
            />
          </svg>
        </button>
        <button type="button" className={mixerButton} onClick={handleClearWell} aria-label="rinse well">
          <svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true">
            <path
              d="M4.5 9a8 8 0 1 1-1 6M4.5 9V4m0 5h5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
            />
          </svg>
        </button>
      </div>
      <canvas
        ref={canvasRef}
        className={`h-[148px] w-[148px] touch-none rounded-full border border-[rgba(58,50,40,0.14)] max-md:h-[110px] max-md:w-[110px] ${
          eyedropper
            ? 'cursor-copy shadow-[inset_0_2px_10px_rgba(45,38,28,0.14),0_0_0_2px_rgba(58,50,40,0.28)]'
            : 'cursor-crosshair shadow-[inset_0_2px_10px_rgba(45,38,28,0.14),0_4px_18px_rgba(45,38,28,0.08)]'
        }`}
        width={300}
        height={300}
      />
      <span className="pointer-events-none text-[9px] uppercase tracking-[0.5em] text-ink-faint [text-indent:0.5em]">
        mix
      </span>
    </aside>
  );
}
