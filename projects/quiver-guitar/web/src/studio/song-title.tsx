import { Pencil } from 'lucide-react';
import type { Studio } from './use-studio.ts';

export function SongTitle({ studio }: { studio: Studio }) {
  const { song, canSave, panel, openPanel } = studio;
  if (!canSave) return song.title;
  return (
    <button
      type="button"
      aria-expanded={panel === 'name'}
      title={`${song.title}. Edit the name and artist`}
      onClick={(e) => openPanel('name', e.currentTarget)}
      className="flex min-h-12 max-w-full items-center gap-2 text-left"
    >
      <span className="truncate">{song.title}</span>
      <Pencil aria-hidden className="size-5 shrink-0" strokeWidth={2.25} />
    </button>
  );
}
