import { useEffect, useMemo, useState } from 'react';
import type { Songbook, SongbookTOCEntry } from '@music-core';
import {
  createSong,
  importSongFile,
  listSongbooks,
  splitSongbookEntry,
  updateSongbookTOC,
  uploadSongbook,
} from '@/api/client.ts';
import { navigate, songPath } from '@/lib/router.ts';
import { useSession } from '@/state/session.tsx';
import { useTranscriptions } from '@/state/transcriptions.tsx';

export interface Row extends SongbookTOCEntry {
  id: string;
  picked: boolean;
  known: boolean;
}

export interface ImportedSong {
  title: string;
  songId?: string;
  error?: string;
}

export type Step =
  | { name: 'choose' }
  | { name: 'reading'; file: string; sent?: number }
  | { name: 'review'; book: Songbook }
  | { name: 'importing'; songs: ImportedSong[]; transcribe: boolean };

export type FileProblem = { title: string; body: string };

const MAX_PDF_BYTES = 1024 ** 3;
const MAX_SONG_FILE_BYTES = 20 * 1024 * 1024;
/** One song rarely runs longer, so a longer PDF is a book whose contents we couldn't read. */
const LONGEST_SONG_PAGES = 12;
const GUITAR_PRO = /\.(gp|gp3|gp4|gp5|gpx)$/i;
const OPENS_DIRECTLY = /\.(json|musicxml|xml)$/i;
export const ACCEPT = '.json,.musicxml,.xml,.gp,.gp3,.gp4,.gp5,.gpx,.pdf';

export const songKey = (title: string, artist: string) =>
  `${title}|${artist}`.toLowerCase().replace(/[^\p{L}\p{N}|]+/gu, ' ').trim();

/** Parser messages mean nothing to a guitarist, so say what to do about the file. */
function readableProblem(file: File, error: Error): string {
  if (GUITAR_PRO.test(file.name)) return 'It may be damaged. Open it in Guitar Pro, save it again, then add that copy.';
  if (/^(failed to parse|invalid)/i.test(error.message)) return 'It may be damaged or cut short. Export it again, then add that copy.';
  return error.message;
}

export function useImport() {
  const { songs, reloadSongs } = useSession();
  const { enqueue } = useTranscriptions();
  const [step, setStep] = useState<Step>({ name: 'choose' });
  const [rows, setRows] = useState<Row[]>([]);
  const [books, setBooks] = useState<Songbook[]>([]);
  const [problem, setProblem] = useState<FileProblem | null>(null);
  const known = useMemo(() => new Set((songs ?? []).filter((s) => !s.publicDomain).map((s) => songKey(s.title, s.artist))), [songs]);

  useEffect(() => {
    listSongbooks()
      .then((b) => setBooks(b ?? []))
      .catch(() => undefined);
  }, [step.name]);

  const review = (book: Songbook) => {
    setProblem(null);
    setRows(
      (book.toc ?? []).map((entry) => {
        const have = known.has(songKey(entry.title, entry.artist));
        return { ...entry, id: crypto.randomUUID(), picked: !have, known: have };
      }),
    );
    setStep({ name: 'review', book });
  };

  const readFile = async (file: File) => {
    if (file.name.toLowerCase().endsWith('.pdf')) {
      const book = await uploadSongbook(file, (sent) => setStep({ name: 'reading', file: file.name, sent }));
      if ((book.toc ?? []).length !== 1 || book.pageCount > LONGEST_SONG_PAGES) return review(book);
      const { song } = await splitSongbookEntry(book.id, 0, { transcribe: false });
      void reloadSongs();
      return navigate(songPath(song.id, 'original'));
    }
    const song = GUITAR_PRO.test(file.name)
      ? await import('@/lib/guitar-pro.ts').then((m) => m.readGuitarPro(file)).then(createSong)
      : await importSongFile(file);
    void reloadSongs();
    navigate(songPath(song.id));
  };

  const open = async (file: File) => {
    setProblem(null);
    const isPdf = /\.pdf$/i.test(file.name);
    if (!isPdf && !GUITAR_PRO.test(file.name) && !OPENS_DIRECTLY.test(file.name)) {
      return setProblem({ title: 'This file can’t be opened', body: 'Use Guitar Pro, MusicXML, JSON or PDF.' });
    }
    if (isPdf && file.size > MAX_PDF_BYTES) {
      return setProblem({ title: 'This file is too big', body: 'The limit is 1 GB. Split the PDF into smaller files, then add them one at a time.' });
    }
    if (!isPdf && file.size > MAX_SONG_FILE_BYTES) {
      return setProblem({ title: 'This file is too big', body: 'The limit for a song file is 20 MB.' });
    }
    setStep({ name: 'reading', file: file.name });
    try {
      await readFile(file);
    } catch (e) {
      setStep({ name: 'choose' });
      setProblem({ title: 'This file can’t be opened', body: readableProblem(file, e as Error) });
    }
  };

  const importPicked = async (book: Songbook, transcribe: boolean) => {
    const picked = rows.filter((r) => r.picked);
    setProblem(null);
    const list: ImportedSong[] = picked.map((r) => ({ title: r.title }));
    try {
      await updateSongbookTOC(book.id, rows.map(({ id: _id, picked: _picked, known: _known, ...entry }) => entry));
    } catch (e) {
      return setProblem({ title: 'The import didn’t start', body: (e as Error).message });
    }
    setStep({ name: 'importing', songs: [...list], transcribe });
    for (const [i, row] of picked.entries()) {
      try {
        const { song } = await splitSongbookEntry(book.id, rows.indexOf(row), { transcribe: false });
        list[i] = { title: song.title, songId: song.id };
        if (transcribe) enqueue([{ songId: song.id, title: song.title }]);
      } catch (e) {
        list[i] = { title: row.title, error: (e as Error).message };
      }
      setStep({ name: 'importing', songs: [...list], transcribe });
    }
    void reloadSongs();
  };

  return { step, rows, setRows, books, problem, open, review, importPicked, restart: () => { setProblem(null); setStep({ name: 'choose' }); } };
}

export type SongImport = ReturnType<typeof useImport>;
