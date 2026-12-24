import { useState, type FormEvent } from 'react';
import { ArrowUp, X } from 'lucide-react';
import type { SongSummary } from '@music-core';
import { plural } from '@/lib/music-text.ts';
import { useSession } from '@/state/session.tsx';
import { Message } from '@/ui/message.tsx';

export interface Draft {
  code?: string;
  title: string;
  songIds: string[];
}

interface SingalongEditorProps {
  draft: Draft;
  onSave: (next: Draft) => Promise<void>;
  onCancel: () => void;
}

const MAX_SONGS = 100;
const ICON = 'flex size-12 shrink-0 items-center justify-center disabled:opacity-30';

export function SingalongEditor({ draft, onSave, onCancel }: SingalongEditorProps) {
  const { songs, library } = useSession();
  const [title, setTitle] = useState(draft.title);
  const [ids, setIds] = useState(draft.songIds);
  const [query, setQuery] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const all = songs ?? [];
  const byId = new Map(all.map((s) => [s.id, s]));
  const wanted = query.trim().toLowerCase();
  const found = all.filter((s) => `${s.title} ${s.artist}`.toLowerCase().includes(wanted)).sort((a, b) => a.title.localeCompare(b.title));
  const wordless = ids.filter((id) => byId.get(id)?.hasWords === false).length;

  const toggle = (id: string) => setIds(ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);
  const addAll = (more: string[]) => setIds([...new Set([...ids, ...more.filter((id) => byId.has(id))])]);
  const moveUp = (i: number) => setIds(ids.map((id, j) => (j === i - 1 ? ids[i] : j === i ? ids[i - 1] : id)));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await onSave({ code: draft.code, title: title.trim(), songIds: ids });
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="flex h-dvh flex-col max-lg:h-auto max-lg:min-h-dvh">
      <header data-chrome className="flex min-h-header shrink-0 items-center gap-6 bg-red px-6 text-white max-sm:px-4">
        <button type="button" onClick={onCancel} className="min-h-12 font-semibold">
          Cancel
        </button>
        <h1 className="type-title min-w-0 truncate text-title">{draft.code ? 'Edit singalong' : 'New singalong'}</h1>
      </header>
      <div className="flex min-h-0 flex-1 max-lg:flex-col">
        <section aria-label="In this singalong" className="w-[42%] shrink-0 overflow-y-auto bg-blue px-8 py-6 max-lg:w-full max-sm:px-[18px]">
          <label className="block font-semibold">
            Name
            <input value={title} maxLength={80} placeholder="Friday campfire" onChange={(e) => setTitle(e.target.value)} className="field mt-1.5 block w-full" />
          </label>
          <h2 className="type-heading mt-6 text-[24px]">{ids.length === 0 ? 'No songs yet' : plural(ids.length, 'song')}</h2>
          {ids.length === 0 && <p className="mt-1">Tick songs in the list to add them.</p>}
          {wordless > 0 && (
            <p className="mt-1 leading-snug">
              {wordless === 1 ? 'One has' : `${wordless} have`} no words yet, so there’s nothing to sing from.
            </p>
          )}
          <ol className="mt-3">
            {ids.map((id, i) => {
              const song = byId.get(id);
              return (
                <li key={id} className="flex min-h-14 items-center border-t-2 border-navy">
                  <span className="min-w-0 flex-1 leading-tight">
                    <b>{song?.title}</b>
                    {song?.hasWords === false && <span className="block">No words yet</span>}
                  </span>
                  <button type="button" aria-label={`Move ${song?.title} up`} disabled={i === 0} onClick={() => moveUp(i)} className={ICON}>
                    <ArrowUp aria-hidden className="size-6" />
                  </button>
                  <button type="button" aria-label={`Remove ${song?.title}`} onClick={() => toggle(id)} className={ICON}>
                    <X aria-hidden className="size-6" />
                  </button>
                </li>
              );
            })}
          </ol>
          {error && (
            <div className="mt-4">
              <Message title="It didn’t save">{error}</Message>
            </div>
          )}
          {ids.length > MAX_SONGS && <p role="alert" className="mt-4 bg-pink p-3 font-semibold">A singalong can hold up to {MAX_SONGS} songs.</p>}
          <button type="submit" disabled={saving || ids.length === 0 || ids.length > MAX_SONGS} className="btn-main mt-5 w-full max-lg:hidden">
            {saving ? 'Saving' : draft.code ? 'Save changes' : 'Make the link'}
          </button>
        </section>
        <section aria-label="Your songs" className="min-w-0 flex-1 overflow-y-auto px-8 py-6 max-sm:px-[18px]">
          <div className="flex flex-wrap gap-3">
            <input type="search" aria-label="Find a song" placeholder="Find a song" value={query} onChange={(e) => setQuery(e.target.value)} className="field min-w-[200px] flex-1" />
            {library.folders.length > 0 && (
              <select
                aria-label="Add a folder"
                value=""
                onChange={(e) => addAll(library.folders.find((f) => f.id === e.target.value)?.songIds ?? [])}
                className="field font-bold"
              >
                <option value="">Add a folder</option>
                {library.folders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            )}
          </div>
          <div className="mt-3">
            {found.map((s) => (
              <SongChoice key={s.id} song={s} picked={ids.includes(s.id)} onToggle={() => toggle(s.id)} />
            ))}
            {songs && found.length === 0 && <p className="py-4">Nothing matches “{query}”.</p>}
            {!songs && <p role="status" className="py-4">Loading</p>}
          </div>
        </section>
      </div>
      <footer className="sticky bottom-0 hidden bg-navy p-3 max-lg:block">
        <button type="submit" disabled={saving || ids.length === 0 || ids.length > MAX_SONGS} className="btn-main w-full">
          {saving ? 'Saving' : `${draft.code ? 'Save changes' : 'Make the link'}${ids.length > 0 ? ` (${plural(ids.length, 'song')})` : ''}`}
        </button>
      </footer>
    </form>
  );
}

function SongChoice({ song, picked, onToggle }: { song: SongSummary; picked: boolean; onToggle: () => void }) {
  return (
    <label className="flex min-h-[60px] cursor-pointer items-center gap-4 border-b border-line py-2 hover:bg-blue-hover">
      <input type="checkbox" className="tick shrink-0" checked={picked} onChange={onToggle} />
      <span className="min-w-0 flex-1 leading-tight">
        <b className="block text-[19px] font-extrabold">{song.title}</b>
        {song.artist}
      </span>
      {song.hasWords === false && <span className="shrink-0">No words yet</span>}
    </label>
  );
}
