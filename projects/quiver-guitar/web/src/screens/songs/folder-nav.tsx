import { useMemo, useState, type FormEvent } from 'react';
import type { SongSummary } from '@music-core';
import { dedupeSongs } from '@/api/client.ts';
import { plural } from '@/lib/music-text.ts';
import { openAccount } from '@/lib/router.ts';
import { Link } from '@/ui/link.tsx';
import { useSession } from '@/state/session.tsx';
import { useLibrary } from './use-library.ts';

/** "all", "favorites" or a folder's id. */
export type Collection = string;

interface FolderNavProps {
  collection: Collection | null;
  onChange: (next: Collection) => void;
}

const LINK = 'min-h-12 shrink-0 px-6 text-left font-semibold underline underline-offset-4 whitespace-nowrap';

export function FolderNav({ collection, onChange }: FolderNavProps) {
  const { signedIn, songs } = useSession();
  const { library, error, addFolder, renameFolder, deleteFolder } = useLibrary();
  const [naming, setNaming] = useState<'new' | 'rename' | null>(null);
  const known = useMemo(() => new Set((songs ?? []).map((s) => s.id)), [songs]);
  const count = (ids: string[]) => ids.filter((id) => known.has(id)).length;
  const folder = library.folders.find((f) => f.id === collection);

  const item = (id: Collection, label: string, n: number) => (
    <button
      key={id}
      type="button"
      aria-pressed={collection === id}
      onClick={() => onChange(id)}
      className={`flex min-h-[52px] w-full shrink-0 items-center justify-between gap-4 px-6 text-left font-bold max-lg:w-auto ${collection === id ? 'bg-navy text-white' : ''}`}
    >
      <span className="truncate">{label}</span>
      <span className="font-medium tabular-nums">{n}</span>
    </button>
  );
  return (
    <nav
      aria-label="Song folders"
      className="flex w-sidebar shrink-0 flex-col overflow-y-auto bg-blue py-5 no-scrollbar max-lg:w-full max-lg:flex-row max-lg:items-center max-lg:overflow-x-auto max-lg:py-0"
    >
      {item('all', 'All songs', songs?.length ?? 0)}
      {signedIn ? (
        <>
          {item('favorites', 'Favorites', count(library.favoriteSongIds))}
          {library.folders.map((f) => item(f.id, f.name, count(f.songIds)))}
          {naming ? (
            <NameForm
              key={naming}
              initial={naming === 'rename' ? (folder?.name ?? '') : ''}
              onDone={(name) => {
                if (name && naming === 'new') addFolder(name);
                if (name && naming === 'rename' && folder) renameFolder(folder.id, name);
                setNaming(null);
              }}
            />
          ) : (
            <button type="button" onClick={() => setNaming('new')} className={LINK}>
              New folder
            </button>
          )}
          {folder && !naming && (
            <>
              <Link href={`/singalongs?folder=${encodeURIComponent(folder.id)}`} className={`${LINK} flex items-center`}>
                Share as a singalong
              </Link>
              <button type="button" onClick={() => setNaming('rename')} className={LINK}>
                Rename folder
              </button>
              <button
                type="button"
                onClick={() => {
                  deleteFolder(folder.id);
                  onChange('all');
                }}
                className={LINK}
              >
                Delete folder
              </button>
            </>
          )}
          <Link href="/singalongs" className={`${LINK} flex items-center`}>
            Singalongs
          </Link>
          <Duplicates songs={songs ?? []} />
          {error && (
            <p role="alert" className="mx-6 my-2 bg-pink p-3 font-semibold">
              {error}
            </p>
          )}
        </>
      ) : (
        <div className="px-6 py-4 max-lg:flex max-lg:items-center max-lg:gap-4 max-lg:py-2">
          <p className="leading-normal max-lg:max-w-[46ch] max-lg:leading-snug">
            Every song here is free to play. Sign in to add your own and keep favorites and folders.
          </p>
          <button type="button" onClick={() => openAccount()} className="btn-second mt-3.5 w-full max-lg:mt-0 max-lg:w-auto max-lg:shrink-0">
            Sign in
          </button>
        </div>
      )}
    </nav>
  );
}

function NameForm({ initial, onDone }: { initial: string; onDone: (name: string | null) => void }) {
  const [name, setName] = useState(initial);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onDone(name.trim() || null);
  };
  return (
    <form onSubmit={submit} className="flex shrink-0 px-6 py-2">
      <input
        autoFocus
        aria-label="Folder name"
        placeholder="Folder name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && onDone(null)}
        className="field w-0 min-w-32 flex-1"
      />
      <button type="submit" className="bg-navy px-4 font-extrabold text-white">
        Save
      </button>
    </form>
  );
}

function countDuplicates(songs: SongSummary[]): number {
  const clean = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return songs.length - new Set(songs.map((s) => `${clean(s.title)}|${clean(s.artist)}`)).size;
}

function Duplicates({ songs }: { songs: SongSummary[] }) {
  const { reloadSongs } = useSession();
  const [state, setState] = useState<'idle' | 'found' | 'working' | string>('idle');
  const extra = countDuplicates(songs);
  const remove = async () => {
    setState('working');
    try {
      const { removed } = await dedupeSongs();
      await reloadSongs();
      setState(removed > 0 ? `Removed ${plural(removed, 'duplicate')}.` : 'No duplicates left to remove.');
    } catch (e) {
      setState((e as Error).message);
    }
  };
  if (state === 'found') {
    return (
      <div role="status" className="mx-6 my-2 shrink-0 bg-white p-4 max-lg:flex max-lg:items-center max-lg:gap-3 max-lg:py-1">
        <p className="leading-snug">We found {plural(extra, 'duplicate')}. The most complete copy is kept.</p>
        <button type="button" onClick={() => void remove()} className="btn-second mt-3 w-full max-lg:mt-0">
          Remove
        </button>
        <button type="button" onClick={() => setState('idle')} className="btn-quiet w-full text-center">
          Keep them
        </button>
      </div>
    );
  }
  return (
    <>
      <button
        type="button"
        disabled={state === 'working'}
        onClick={() => setState(extra > 0 ? 'found' : 'No duplicates found.')}
        className={LINK}
      >
        Find duplicates
      </button>
      {state !== 'idle' && state !== 'working' && (
        <p role="status" className="shrink-0 px-6">
          {state}
        </p>
      )}
    </>
  );
}
