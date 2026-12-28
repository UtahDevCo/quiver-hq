import { useMemo, useState } from 'react';
import { Pencil, Star } from 'lucide-react';
import type { SongSummary } from '@music-core';
import { deleteSong } from '@/api/client.ts';
import { pretty } from '@/lib/music-text.ts';
import { navigate, songPath } from '@/lib/router.ts';
import { useSession } from '@/state/session.tsx';
import { useRename } from '@/state/use-rename.ts';
import { Link } from '@/ui/link.tsx';
import { NameForm } from '@/ui/name-form.tsx';
import { useLibrary } from './use-library.ts';

type SortKey = 'title' | 'artist' | 'keySignature' | 'tempo' | 'capo';

const COLUMNS: Array<{ key: SortKey; label: string; width: string }> = [
  { key: 'title', label: 'Song', width: 'w-[36%]' },
  { key: 'artist', label: 'Artist', width: 'w-[20%]' },
  { key: 'keySignature', label: 'Key', width: 'w-[8%]' },
  { key: 'tempo', label: 'BPM', width: 'w-[9%]' },
  { key: 'capo', label: 'Capo', width: 'w-[8%]' },
];
const FIRST_PAGE = 12;

export function StarButton({ song }: { song: SongSummary }) {
  const { library, toggleFavorite } = useLibrary();
  const on = library.favoriteSongIds.includes(song.id);
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={`Favorite ${song.title}`}
      onClick={() => toggleFavorite(song.id)}
      className="flex size-12 items-center justify-center"
    >
      <Star aria-hidden className={`size-6 ${on ? 'fill-red text-red' : ''}`} strokeWidth={2} />
    </button>
  );
}

export function SongTable({ songs }: { songs: SongSummary[] }) {
  const { signedIn } = useSession();
  const [sort, setSort] = useState<SortKey | null>(null);
  const [all, setAll] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [naming, setNaming] = useState<string | null>(null);
  const rename = useRename();
  const sorted = useMemo(() => {
    if (!sort) return songs;
    return [...songs].sort((a, b) => {
      const [x, y] = [a[sort], b[sort]];
      return typeof x === 'number' ? x - (y as number) : String(x).localeCompare(String(y));
    });
  }, [songs, sort]);
  // One hidden row would cost a click and save nothing.
  const visible = all || sorted.length <= FIRST_PAGE + 1 ? sorted : sorted.slice(0, FIRST_PAGE);
  return (
    <>
      <table className="w-full table-fixed border-collapse text-left">
        <thead>
          <tr className="border-b-3 border-navy">
            <th className="w-[6%]">
              <span className="sr-only">Favorite</span>
            </th>
            {COLUMNS.map((c) => (
              <th key={c.key} aria-sort={sort === c.key ? 'ascending' : undefined} className={c.width}>
                <button
                  type="button"
                  onClick={() => setSort(sort === c.key ? null : c.key)}
                  className={`min-h-12 min-w-12 text-left font-extrabold ${sort === c.key ? 'underline decoration-3 underline-offset-6' : ''}`}
                >
                  {c.label}
                </button>
              </th>
            ))}
            {signedIn && <th className="w-[13%] font-extrabold">Folder</th>}
            {signedIn && (
              <th className="w-12">
                <span className="sr-only">Edit name</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {visible.map((s) => naming === s.id ? (
            <tr key={s.id} className="border-b border-line bg-blue-hover">
              <td colSpan={COLUMNS.length + 3} className="px-4 py-3">
                <NameForm wide song={s} onSave={async (names) => void (await rename(s.id, names))} onClose={() => setNaming(null)} />
              </td>
            </tr>
          ) : (
            <tr
              key={s.id}
              onClick={(e) => {
                if (!(e.target as Element).closest('a, button, input, label')) navigate(songPath(s.id));
              }}
              className={`h-[60px] cursor-pointer border-b border-line hover:bg-blue-hover ${editing === s.id ? 'bg-blue-hover' : ''}`}
            >
              <td>{signedIn && <StarButton song={s} />}</td>
              <td className="pr-4">
                <Link href={songPath(s.id)} className="block py-3 text-row leading-tight font-extrabold">
                  {s.title}
                </Link>
              </td>
              <td className="pr-4 leading-tight">{s.artist}</td>
              <td>{pretty(s.keySignature)}</td>
              <td className="tabular-nums">{Math.round(s.tempo)}</td>
              <td>{s.capo > 0 ? s.capo : 'None'}</td>
              {signedIn && (
                <td>
                  <FolderCell song={s} open={editing === s.id} onOpen={() => setEditing(s.id)} onClose={() => setEditing(null)} />
                </td>
              )}
              {signedIn && (
                <td>
                  <button type="button" aria-label={`Edit name of ${s.title}`} onClick={() => setNaming(s.id)} className="flex size-12 items-center justify-center">
                    <Pencil aria-hidden className="size-5" strokeWidth={2} />
                  </button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      {visible.length < sorted.length && (
        <button type="button" onClick={() => setAll(true)} className="btn-quiet mt-3">
          Show {sorted.length - visible.length} more
        </button>
      )}
    </>
  );
}

interface FolderCellProps {
  song: SongSummary;
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
}

function FolderCell({ song, open, onOpen, onClose }: FolderCellProps) {
  const { reloadSongs } = useSession();
  const { library, toggleInFolder } = useLibrary();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inside = library.folders.filter((f) => f.songIds.includes(song.id));
  if (!open) {
    return (
      <button
        type="button"
        aria-label={`Folders for ${song.title}`}
        onClick={onOpen}
        className={`min-h-12 w-full text-left leading-tight ${inside.length === 0 ? 'font-semibold underline underline-offset-4' : ''}`}
      >
        {inside.length > 0 ? inside.map((f) => f.name).join(', ') : 'Add'}
      </button>
    );
  }
  const remove = async () => {
    try {
      await deleteSong(song.id);
      await reloadSongs();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <div className="py-2" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      {library.folders.length === 0 && <p className="mb-2 leading-snug">Make a folder from the list on the left first.</p>}
      {library.folders.map((f) => (
        <label key={f.id} className="flex min-h-11 items-center gap-2.5 leading-tight">
          <input type="checkbox" className="tick shrink-0" checked={f.songIds.includes(song.id)} onChange={() => toggleInFolder(f.id, song.id)} />
          {f.name}
        </label>
      ))}
      <button type="button" autoFocus onClick={onClose} className="h-11 bg-navy px-4 font-extrabold text-white">
        Done
      </button>
      {!song.publicDomain && (
        <button type="button" onClick={() => (confirming ? void remove() : setConfirming(true))} className={`btn-quiet block ${confirming ? 'text-red' : ''}`}>
          {confirming ? 'Delete for good' : 'Delete song'}
        </button>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
