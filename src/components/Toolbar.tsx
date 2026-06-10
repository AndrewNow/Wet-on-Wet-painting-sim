import type { PointerEvent } from 'react';
import type { Tool } from './PaintCanvas';

interface ToolbarProps {
  swatches: string[];
  activeColor: string;
  tool: Tool;
  onToolChange: (tool: Tool) => void;
  onSwatchPointerDown: (hex: string, e: PointerEvent) => void;
  /** Brush size mapped to 0..1. */
  brushNorm: number;
  onBrushNormChange: (t: number) => void;
  autoFlow: boolean;
  onAutoFlowToggle: () => void;
  onClear: () => void;
}

const toolButton =
  'inline-flex h-7 min-w-7 cursor-pointer items-center justify-center rounded-full border-none bg-transparent px-2 text-ink-soft transition-colors duration-200 hover:text-ink-strong';
const toolButtonActive = ' bg-[rgba(58,50,40,0.1)] text-ink-strong';
const textButton = ' whitespace-nowrap font-serif-display text-[11px] uppercase tracking-[0.18em]';

export default function Toolbar({
  swatches,
  activeColor,
  tool,
  onToolChange,
  onSwatchPointerDown,
  brushNorm,
  onBrushNormChange,
  autoFlow,
  onAutoFlowToggle,
  onClear,
}: ToolbarProps) {
  return (
    <nav
      className="fixed bottom-[26px] left-1/2 z-40 flex -translate-x-1/2 items-center gap-3 rounded-full border border-chrome-border bg-chrome px-[18px] py-2.5 shadow-[0_6px_24px_rgba(45,38,28,0.07)] backdrop-blur-md max-md:max-w-[calc(100vw-20px)] max-md:gap-2 max-md:overflow-x-auto max-md:px-3 max-md:py-2"
      aria-label="painting tools"
    >
      <div className="flex items-center gap-[9px]">
        {swatches.map((hex) => (
          <button
            key={hex}
            type="button"
            className={`h-[21px] w-[21px] cursor-pointer touch-none rounded-full border border-[rgba(58,50,40,0.18)] p-0 transition-[transform,box-shadow] duration-200 hover:scale-[1.12]${
              hex === activeColor && tool === 'paint'
                ? ' shadow-[0_0_0_2px_rgba(245,240,229,0.9),0_0_0_3.5px_rgba(58,50,40,0.55)]'
                : ''
            }`}
            style={{ backgroundColor: hex }}
            onPointerDown={(e) => onSwatchPointerDown(hex, e)}
            aria-label={`pigment ${hex}`}
          />
        ))}
      </div>

      <span className="h-[18px] w-px bg-[rgba(58,50,40,0.14)]" />

      <button
        type="button"
        className={toolButton + (tool === 'water' ? toolButtonActive : '')}
        onClick={() => onToolChange(tool === 'water' ? 'paint' : 'water')}
        aria-label="water brush"
        aria-pressed={tool === 'water'}
      >
        <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
          <path
            d="M12 2.6c-2 3-6.4 8-6.4 12a6.4 6.4 0 0 0 12.8 0c0-4-4.4-9-6.4-12z"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
        </svg>
      </button>

      <label className="inline-flex cursor-pointer items-center gap-[9px]" aria-label="brush size">
        <span
          className="h-3.5 w-3.5 shrink-0 rounded-full bg-[rgba(58,50,40,0.4)] transition-transform duration-150"
          style={{ transform: `scale(${0.45 + brushNorm * 0.9})` }}
        />
        <input
          type="range"
          className="brush-range"
          min={0}
          max={1}
          step={0.01}
          value={brushNorm}
          onChange={(e) => onBrushNormChange(parseFloat(e.target.value))}
        />
      </label>

      <span className="h-[18px] w-px bg-[rgba(58,50,40,0.14)]" />

      <button
        type="button"
        className={toolButton + textButton + (autoFlow ? toolButtonActive : '')}
        onClick={onAutoFlowToggle}
        aria-pressed={autoFlow}
        aria-label="auto-flow"
      >
        flow
      </button>

      <button
        type="button"
        className={toolButton + textButton}
        onClick={onClear}
        aria-label="clear canvas"
      >
        wash away
      </button>
    </nav>
  );
}
