/**
 * The interactive island. Owns the main FluidSim instance, pointer
 * input (brush + water tool), tool state, the palette, and composes the
 * Toolbar and PaletteMixer.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FluidSim } from '../lib/fluidSim';
import { hexToKS } from '../lib/spectralMix';
import Toolbar from './Toolbar';
import PaletteMixer, { type MixerApi } from './PaletteMixer';
import '../styles/app.css';

const DEFAULT_PALETTE = [
  '#1a1a18', // lamp black
  '#8b4a2b', // burnt sienna
  '#c9973a', // yellow ochre
  '#1f3a52', // prussian blue
  '#3b5c3a', // sap green
  '#f0ede6', // titanium white
];

const BRUSH_MIN = 0.018;
const BRUSH_MAX = 0.13;
const BRUSH_DEFAULT = 0.048;
const WATER_RADIUS_SCALE = 1.6;
const STORAGE_KEY = 'nijimi:swatches';

export type Tool = 'paint' | 'water';

interface DragGhost {
  hex: string;
  x: number;
  y: number;
}

function loadSwatches(): string[] {
  if (typeof window === 'undefined') return DEFAULT_PALETTE;
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as string[];
      if (Array.isArray(parsed) && parsed.length >= DEFAULT_PALETTE.length) return parsed;
    }
  } catch {
    /* session storage unavailable — defaults are fine */
  }
  return DEFAULT_PALETTE;
}

export default function PaintCanvas() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const cursorRef = useRef<HTMLDivElement>(null);
  const simRef = useRef<FluidSim | null>(null);
  const mixerApiRef = useRef<MixerApi | null>(null);

  const [tool, setTool] = useState<Tool>('paint');
  const [color, setColor] = useState(DEFAULT_PALETTE[3]);
  const [brush, setBrush] = useState(BRUSH_DEFAULT);
  const [autoFlow, setAutoFlow] = useState(false);
  const [swatches, setSwatches] = useState<string[]>(loadSwatches);
  const [touched, setTouched] = useState(false);
  const [ghost, setGhost] = useState<DragGhost | null>(null);

  const colorKS = useMemo(() => hexToKS(color), [color]);

  // Live mirror so stable pointer handlers always read current tool state.
  const live = useRef({ tool, colorKS, brush });
  live.current = { tool, colorKS, brush };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const sim = new FluidSim({ canvas, simRes: 256, dyeRes: 1024 });
    simRef.current = sim;
    sim.start();

    let painting = false;
    let last = { x: 0, y: 0, t: 0 };

    const toUv = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      return {
        x: (e.clientX - rect.left) / rect.width,
        y: 1 - (e.clientY - rect.top) / rect.height,
      };
    };

    const updateCursor = (e: PointerEvent) => {
      const ring = cursorRef.current;
      if (!ring) return;
      const { tool: liveTool, brush: liveBrush } = live.current;
      const rect = canvas.getBoundingClientRect();
      const size = liveBrush * rect.height * (liveTool === 'water' ? WATER_RADIUS_SCALE : 1) * 1.5;
      ring.style.opacity = '1';
      ring.style.width = `${size}px`;
      ring.style.height = `${size}px`;
      ring.style.left = `${e.clientX}px`;
      ring.style.top = `${e.clientY}px`;
      ring.dataset.tool = liveTool;
    };

    const deposit = (e: PointerEvent, isStart: boolean) => {
      const { tool: liveTool, colorKS: ks, brush: liveBrush } = live.current;
      const uv = toUv(e);
      const now = performance.now();
      const dx = isStart ? 0 : uv.x - last.x;
      const dy = isStart ? 0 : uv.y - last.y;
      const dt = isStart ? 0 : (now - last.t) / 1000;
      const dist = Math.hypot(dx, dy);
      const speed = dt > 0 ? dist / dt : 0; // uv units per second
      const speedN = Math.min(speed / 1.6, 1);

      if (liveTool === 'water') {
        const radius = liveBrush * WATER_RADIUS_SCALE;
        const steps = Math.max(1, Math.min(10, Math.ceil(dist / (radius * 0.45))));
        for (let i = 1; i <= steps; i++) {
          const t = i / steps;
          sim.splatWater(last.x + dx * t, last.y + dy * t, dx / steps, dy / steps, radius);
        }
      } else {
        // Fast strokes: thinner, more energetic. Slow strokes: heavy blooms.
        const radius = liveBrush * (isStart ? 1.15 : 1.25 - 0.7 * speedN);
        const amount = isStart ? 1.0 : 0.85 - 0.55 * speedN;
        const steps = Math.max(1, Math.min(14, Math.ceil(dist / (radius * 0.4))));
        for (let i = 1; i <= steps; i++) {
          const t = i / steps;
          sim.splatPaint(
            last.x + dx * t,
            last.y + dy * t,
            dx / steps,
            dy / steps,
            ks,
            radius,
            amount,
          );
        }
      }
      last = { x: uv.x, y: uv.y, t: now };
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      canvas.setPointerCapture(e.pointerId);
      painting = true;
      setTouched(true);
      const uv = toUv(e);
      last = { x: uv.x, y: uv.y, t: performance.now() };
      deposit(e, true);
      updateCursor(e);
    };

    const onPointerMove = (e: PointerEvent) => {
      updateCursor(e);
      if (painting) deposit(e, false);
    };

    const onPointerUp = (e: PointerEvent) => {
      painting = false;
      if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
    };

    const onPointerLeave = () => {
      if (cursorRef.current) cursorRef.current.style.opacity = '0';
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      setBrush((b) => Math.min(BRUSH_MAX, Math.max(BRUSH_MIN, b * Math.exp(-e.deltaY * 0.0012))));
    };

    const onResize = () => sim.resize();
    const onVisibility = () => (document.hidden ? sim.stop() : sim.start());

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', onPointerUp);
    canvas.addEventListener('pointerleave', onPointerLeave);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('resize', onResize);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerUp);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      canvas.removeEventListener('wheel', onWheel);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onVisibility);
      sim.dispose();
      simRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (simRef.current) simRef.current.params.autoFlow = autoFlow;
  }, [autoFlow]);

  const handleSample = useCallback(
    (hex: string) => {
      setColor(hex);
      setTool('paint');
      setSwatches((prev) => {
        if (prev.includes(hex)) return prev;
        const next = [...prev, hex];
        try {
          window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next));
        } catch {
          /* non-fatal */
        }
        return next;
      });
    },
    [],
  );

  /** Click selects a swatch; dragging it onto the mixing well deposits pigment. */
  const handleSwatchPointerDown = useCallback((hex: string, e: React.PointerEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    let dragging = false;

    const onMove = (ev: PointerEvent) => {
      if (!dragging && Math.hypot(ev.clientX - startX, ev.clientY - startY) > 7) {
        dragging = true;
      }
      if (dragging) setGhost({ hex, x: ev.clientX, y: ev.clientY });
    };

    const onUp = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setGhost(null);
      if (dragging) {
        const api = mixerApiRef.current;
        const rect = api?.getWellRect();
        if (api && rect) {
          const cx = rect.left + rect.width / 2;
          const cy = rect.top + rect.height / 2;
          if (Math.hypot(ev.clientX - cx, ev.clientY - cy) <= rect.width / 2 + 8) {
            api.addPigment(hex);
          }
        }
      } else {
        setColor(hex);
        setTool('paint');
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }, []);

  const handleClear = useCallback(() => simRef.current?.clear(), []);

  const brushNorm = Math.log(brush / BRUSH_MIN) / Math.log(BRUSH_MAX / BRUSH_MIN);
  const handleBrushNorm = useCallback((t: number) => {
    setBrush(BRUSH_MIN * Math.pow(BRUSH_MAX / BRUSH_MIN, Math.min(1, Math.max(0, t))));
  }, []);

  return (
    <div className="fixed inset-0 select-none overflow-hidden font-serif-display">
      <canvas
        ref={canvasRef}
        className="absolute inset-0 block h-full w-full cursor-none touch-none"
      />
      <div
        ref={cursorRef}
        className="pointer-events-none fixed z-30 -translate-x-1/2 -translate-y-1/2 rounded-full border border-[rgba(58,50,40,0.38)] opacity-0 transition-opacity duration-300 data-[tool=water]:border-dashed data-[tool=water]:border-[rgba(74,96,116,0.5)]"
        aria-hidden="true"
      />

      <h1 className="pointer-events-none fixed left-[26px] top-[34px] z-20 m-0 flex gap-3.5 text-[17px] font-normal uppercase tracking-[0.42em] text-ink-soft [writing-mode:vertical-rl]">
        Nijimi
        <span className="self-start text-[8.5px] uppercase tracking-[0.55em] text-ink-faint">
          wet on wet
        </span>
      </h1>

      <p
        className={`pointer-events-none fixed left-1/2 top-1/2 z-20 m-0 flex -translate-x-1/2 -translate-y-1/2 flex-col gap-[18px] text-center text-[14px] uppercase tracking-[0.62em] text-ink-soft transition-opacity duration-[1400ms] [text-indent:0.62em]${touched ? ' opacity-0' : ''}`}
        aria-hidden={touched}
      >
        wet the paper, let it bleed
        <span className="text-[9.5px] uppercase tracking-[0.4em] text-[rgba(58,50,40,0.32)] [text-indent:0.4em]">
          drag to paint · scroll resizes the brush · water pre-wets the paper
        </span>
      </p>

      <PaletteMixer apiRef={mixerApiRef} onSample={handleSample} />

      <Toolbar
        swatches={swatches}
        activeColor={color}
        tool={tool}
        onToolChange={setTool}
        onSwatchPointerDown={handleSwatchPointerDown}
        brushNorm={brushNorm}
        onBrushNormChange={handleBrushNorm}
        autoFlow={autoFlow}
        onAutoFlowToggle={() => setAutoFlow((v) => !v)}
        onClear={handleClear}
      />

      {ghost && (
        <div
          className="pointer-events-none fixed z-[60] h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-[rgba(58,50,40,0.25)] shadow-[0_3px_10px_rgba(45,38,28,0.25)]"
          style={{ left: ghost.x, top: ghost.y, backgroundColor: ghost.hex }}
        />
      )}
    </div>
  );
}
