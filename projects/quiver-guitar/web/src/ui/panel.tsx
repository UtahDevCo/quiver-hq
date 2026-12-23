import { useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';

interface PanelProps {
  title: string;
  hint?: ReactNode;
  onClose: () => void;
  children?: ReactNode;
}

/** Sits beside the score, or above it on a tablet. Never on top of it. */
export function Panel({ title, hint, onClose, children }: PanelProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  return (
    <aside
      data-chrome
      aria-label={title}
      className="w-panel shrink-0 overflow-y-auto bg-blue px-[22px] pt-3 pb-6 max-lg:max-h-[45%] max-lg:w-full"
    >
      <div className="flex min-h-[52px] items-center justify-between gap-3">
        <h2 ref={heading} tabIndex={-1} className="type-heading text-panel outline-none">
          {title}
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label={`Close ${title}`}
          className="-mr-3 flex size-12 shrink-0 items-center justify-center"
        >
          <X aria-hidden className="size-6" strokeWidth={2.75} />
        </button>
      </div>
      {hint && <p className="mb-4 leading-snug">{hint}</p>}
      {children}
    </aside>
  );
}
