import type { ReactNode } from 'react';
import { ChevronLeft } from 'lucide-react';
import { Link } from './link.tsx';

export function BackLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="flex min-h-12 shrink-0 items-center gap-1.5 font-semibold">
      <ChevronLeft aria-hidden className="-ml-1 size-6" strokeWidth={2.5} />
      {children}
    </Link>
  );
}

interface HeaderBarProps {
  back: { href: string; label: string };
  title: string;
  children?: ReactNode;
}

export function HeaderBar({ back, title, children }: HeaderBarProps) {
  return (
    <header
      data-chrome
      className="flex min-h-header shrink-0 flex-wrap items-center gap-x-[22px] bg-red px-6 text-white max-sm:px-4 max-sm:pb-1.5"
    >
      <BackLink href={back.href}>{back.label}</BackLink>
      <h1 className="type-title text-title">{title}</h1>
      {children}
    </header>
  );
}
