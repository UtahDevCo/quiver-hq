import type { ReactNode } from 'react';
import { SwitchGlyph } from '@/ui/switch-glyph.tsx';

export type PanelName =
  | 'tuning'
  | 'tuner'
  | 'changes'
  | 'review'
  | 'backing'
  | 'shape'
  | 'next'
  | 'notes'
  | 'share'
  | 'export'
  | 'print';

/** A switch turns something on. A panel tool opens beside the score. A link goes to another screen. */
export type Tool =
  | { kind: 'switch'; label: string; on: boolean; onToggle: () => void }
  | { kind: 'panel'; label: string; panel: PanelName }
  | { kind: 'action'; label: string; onClick: () => void };

const BUTTON = 'flex min-h-12 shrink-0 items-center gap-[9px] px-3 font-bold whitespace-nowrap';

export function ToolRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div
      data-chrome
      role="group"
      aria-label={label}
      className="flex min-h-toolrow shrink-0 items-center gap-1 overflow-x-auto bg-blue px-3.5 no-scrollbar max-xl:flex-wrap"
    >
      {children}
    </div>
  );
}

interface ToolButtonProps {
  tool: Tool;
  openPanel: PanelName | null;
  onPanel: (panel: PanelName, opener: HTMLElement) => void;
}

export function ToolButton({ tool, openPanel, onPanel }: ToolButtonProps) {
  if (tool.kind === 'switch') {
    return (
      <button
        type="button"
        aria-pressed={tool.on}
        onClick={tool.onToggle}
        className={`${BUTTON} ${tool.on ? 'bg-navy text-white' : ''}`}
      >
        <SwitchGlyph on={tool.on} />
        {tool.label}
      </button>
    );
  }
  if (tool.kind === 'action') {
    return (
      <button type="button" onClick={tool.onClick} className={BUTTON}>
        {tool.label}
      </button>
    );
  }
  const open = openPanel === tool.panel;
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={(e) => onPanel(tool.panel, e.currentTarget)}
      className={`${BUTTON} ${open ? 'bg-navy text-white' : ''}`}
    >
      {tool.label}
    </button>
  );
}
