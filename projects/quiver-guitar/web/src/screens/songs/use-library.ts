import { useState } from 'react';
import { useSession } from '@/state/session.tsx';

export function useLibrary() {
  const { library, saveLibrary } = useSession();
  const [error, setError] = useState<string | null>(null);
  const save = (next: typeof library) => {
    setError(null);
    saveLibrary(next).catch(() => setError('That change didn’t save. Check your connection, then try again.'));
  };
  const toggle = (ids: string[], id: string) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);
  return {
    library,
    error,
    toggleFavorite: (songId: string) => save({ ...library, favoriteSongIds: toggle(library.favoriteSongIds, songId) }),
    toggleInFolder: (folderId: string, songId: string) =>
      save({ ...library, folders: library.folders.map((f) => (f.id === folderId ? { ...f, songIds: toggle(f.songIds, songId) } : f)) }),
    addFolder: (name: string) =>
      save({
        ...library,
        folders: [...library.folders, { id: crypto.randomUUID(), name, songIds: [], createdAt: new Date().toISOString() }],
      }),
    renameFolder: (id: string, name: string) =>
      save({ ...library, folders: library.folders.map((f) => (f.id === id ? { ...f, name } : f)) }),
    deleteFolder: (id: string) => save({ ...library, folders: library.folders.filter((f) => f.id !== id) }),
  };
}
