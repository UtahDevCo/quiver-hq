import { useState, type FormEvent } from 'react';
import type { SongNames } from '@/api/client.ts';

const NO_ARTIST = /^unknown artist$/i;
const MAX_LENGTH = 200;

interface NameFormProps {
  song: SongNames;
  onSave: (names: SongNames) => Promise<void>;
  onClose: () => void;
  /** Side by side where there's room, for a table row or a bar. */
  wide?: boolean;
}

export function NameForm({ song, onSave, onClose, wide }: NameFormProps) {
  const [title, setTitle] = useState(song.title);
  const [artist, setArtist] = useState(NO_ARTIST.test(song.artist) ? '' : song.artist);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await onSave({ title: title.trim(), artist: artist.trim() });
      onClose();
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  };
  return (
    <form
      onSubmit={(e) => void save(e)}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        onClose();
      }}
      className={wide ? 'flex flex-wrap items-end gap-3' : 'flex flex-col gap-4'}
    >
      <label className={`font-bold ${wide ? 'min-w-52 flex-1' : ''}`}>
        Song
        <input autoFocus maxLength={MAX_LENGTH} value={title} onChange={(e) => setTitle(e.target.value)} className="field mt-1.5 block w-full" />
      </label>
      <label className={`font-bold ${wide ? 'min-w-52 flex-1' : ''}`}>
        Artist
        <input maxLength={MAX_LENGTH} value={artist} onChange={(e) => setArtist(e.target.value)} placeholder="Unknown" className="field mt-1.5 block w-full" />
      </label>
      <div className="flex gap-2">
        <button type="submit" disabled={saving || !title.trim()} className="btn-second min-h-12">
          {saving ? 'Saving' : 'Save'}
        </button>
        <button type="button" onClick={onClose} className="btn-quiet px-3">
          Cancel
        </button>
      </div>
      {error && (
        <p role="alert" className="w-full font-bold">
          {error}
        </p>
      )}
    </form>
  );
}
