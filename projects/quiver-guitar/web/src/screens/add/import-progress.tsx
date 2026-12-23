import { plural } from '@/lib/music-text.ts';
import { navigate, songPath } from '@/lib/router.ts';
import { useTranscriptions, type TranscriptionJob } from '@/state/transcriptions.tsx';
import { Link } from '@/ui/link.tsx';
import { progressText } from '@/ui/progress-strip.tsx';
import type { ImportedSong } from './use-import.ts';

interface Line {
  percent: number;
  text: string;
  settled: boolean;
  added: boolean;
}

function lineFor(song: ImportedSong, job: TranscriptionJob | undefined, transcribe: boolean): Line {
  if (song.error) return { percent: 0, text: song.error, settled: true, added: false };
  if (!song.songId) return { percent: 0, text: 'Waiting', settled: false, added: false };
  if (!transcribe) return { percent: 100, text: 'Added', settled: true, added: true };
  if (!job || job.state === 'done') return { percent: 100, text: 'Added', settled: true, added: true };
  if (job.state === 'failed') return { percent: 0, text: `Added, but not transcribed. ${job.error ?? ''}`, settled: true, added: true };
  if (job.state === 'waiting') return { percent: 0, text: 'Waiting', settled: false, added: true };
  return { percent: job.progress?.percent ?? 0, text: progressText(job), settled: false, added: true };
}

export function ImportProgress({ songs, transcribe }: { songs: ImportedSong[]; transcribe: boolean }) {
  const { jobFor } = useTranscriptions();
  const lines = songs.map((song) => ({ song, ...lineFor(song, song.songId ? jobFor(song.songId) : undefined, transcribe) }));
  const done = lines.every((l) => l.settled);
  const splitting = songs.some((s) => !s.songId && !s.error);
  const added = lines.filter((l) => l.added).length;
  return (
    <main className="max-w-[1040px] px-8 py-8 max-sm:px-[18px]">
      <h2 role="status" className="type-heading text-page">
        {done ? `${plural(added, 'song')} added` : `Importing ${plural(songs.length, 'song')}`}
      </h2>
      <p className="mt-1.5 mb-5 text-[18px]">
        {done
          ? 'They’re in your songs.'
          : splitting
            ? 'Keep this page open while we split the pages.'
            : 'You can leave this page. Progress stays at the top of every screen while the app is open.'}
      </p>
      <div className="border-t-3 border-navy">
        {lines.map((l, i) => (
          <div key={i} className="grid min-h-[68px] grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,0.8fr)] items-center gap-x-6 border-b border-line py-2 max-sm:grid-cols-1">
            {l.song.songId ? (
              <Link href={songPath(l.song.songId)} className="py-2 text-row leading-tight font-extrabold">
                {l.song.title}
              </Link>
            ) : (
              <b className="text-row leading-tight font-extrabold">{l.song.title}</b>
            )}
            <span aria-hidden className="h-3 bg-pdf">
              <span className={`block h-3 ${l.settled ? 'bg-navy' : 'bg-red'}`} style={{ width: `${l.percent}%` }} />
            </span>
            <span className="leading-snug">{l.text}</span>
          </div>
        ))}
      </div>
      {done && (
        <button type="button" onClick={() => navigate('/')} className="btn-main mt-6">
          Go to songs
        </button>
      )}
    </main>
  );
}
