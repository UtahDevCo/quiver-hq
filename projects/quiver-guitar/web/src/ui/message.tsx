import type { ReactNode } from 'react';

interface MessageProps {
  title: string;
  children?: ReactNode;
  action?: string;
  onAction?: () => void;
  /** "problem" is pink and announced. "empty" is a plain outlined box. */
  kind?: 'problem' | 'empty';
}

export function Message({ title, children, action, onAction, kind = 'problem' }: MessageProps) {
  return (
    <div
      role={kind === 'problem' ? 'alert' : undefined}
      className={`p-5 outline-2 -outline-offset-2 outline-navy ${kind === 'problem' ? 'bg-pink' : 'bg-white'}`}
    >
      <p className="text-row leading-tight font-black">{title}</p>
      {children && <div className="mt-1.5 leading-normal">{children}</div>}
      {action && (
        <button type="button" onClick={onAction} className="btn-second mt-3.5">
          {action}
        </button>
      )}
    </div>
  );
}
