import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  ApiError,
  listActiveTranscriptions,
  startSongTranscriptionAsync,
  waitForTranscribeProgress,
  type TranscribeProgress,
} from '@/api/client.ts';
import { readStored, writeStored } from '@/lib/storage.ts';
import { useSession } from './session.tsx';

export interface TranscriptionJob {
  songId: string;
  title: string;
  state: 'waiting' | 'running' | 'done' | 'failed';
  progress?: TranscribeProgress;
  error?: string;
}

interface Transcriptions {
  jobs: TranscriptionJob[];
  jobFor: (songId: string) => TranscriptionJob | undefined;
  /** Adds songs to the line. They run one at a time and carry on while the player does something else. */
  enqueue: (songs: Array<{ songId: string; title: string }>) => void;
  dismiss: (songId: string) => void;
}

const TranscriptionContext = createContext<Transcriptions | null>(null);
const STORE_KEY = 'transcriptions';
const RETRY_MS = 3000;
const MAX_FAILED_POLLS = 20;

export function useTranscriptions(): Transcriptions {
  const value = useContext(TranscriptionContext);
  if (!value) throw new Error('useTranscriptions needs a TranscriptionProvider');
  return value;
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function followJob(
  songId: string,
  signal: AbortSignal,
  onProgress: (p: TranscribeProgress) => void,
): Promise<TranscribeProgress> {
  let failures = 0;
  while (!signal.aborted) {
    try {
      const progress = await waitForTranscribeProgress(songId, signal);
      failures = 0;
      onProgress(progress);
      if (progress.status === 'done' || progress.status === 'error' || progress.status === 'idle') return progress;
    } catch (err) {
      if (signal.aborted) break;
      const refused = err instanceof ApiError && err.status >= 400 && err.status < 500;
      failures += 1;
      if (refused || failures > MAX_FAILED_POLLS) throw err;
      await pause(RETRY_MS);
    }
  }
  throw new DOMException('Stopped following', 'AbortError');
}

export function TranscriptionProvider({ children }: { children: ReactNode }) {
  const { signedIn, email, reloadSongs } = useSession();
  const storeKey = `${STORE_KEY}:${email ?? 'local'}`;
  const [jobs, setJobs] = useState<TranscriptionJob[]>([]);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const running = useRef<string | null>(null);
  const abort = useRef<AbortController | null>(null);

  const patchJob = useCallback((songId: string, patch: Partial<TranscriptionJob>) => {
    setJobs((prev) => prev.map((j) => (j.songId === songId ? { ...j, ...patch } : j)));
  }, []);

  useEffect(() => {
    abort.current?.abort();
    running.current = null;
    if (!signedIn) {
      setJobs([]);
      setLoadedKey(null);
      return;
    }
    let cancelled = false;
    const stored = readStored<TranscriptionJob[]>(storeKey, []);
    setJobs(stored);
    listActiveTranscriptions()
      .then((active) => {
        if (cancelled) return;
        setJobs((prev) => {
          const known = new Set(prev.map((j) => j.songId));
          const found = (active ?? [])
            .filter((p) => p.songId && !known.has(p.songId))
            .map<TranscriptionJob>((p) => ({
              songId: p.songId!,
              title: p.songTitle ?? 'Your song',
              state: 'running',
              progress: p,
            }));
          return found.length > 0 ? [...prev, ...found] : prev;
        });
      })
      .catch(() => undefined)
      .finally(() => !cancelled && setLoadedKey(storeKey));
    return () => {
      cancelled = true;
      abort.current?.abort();
    };
  }, [signedIn, storeKey]);

  useEffect(() => {
    if (loadedKey === storeKey) writeStored(storeKey, jobs);
  }, [jobs, loadedKey, storeKey]);

  const nextJob = jobs.find((j) => j.state === 'running') ?? jobs.find((j) => j.state === 'waiting');
  const nextId = nextJob?.songId;

  useEffect(() => {
    if (loadedKey !== storeKey || !nextId || running.current === nextId) return;
    const job = jobs.find((j) => j.songId === nextId)!;
    const controller = new AbortController();
    abort.current = controller;
    running.current = nextId;

    const run = async () => {
      if (job.state === 'waiting') {
        const { progress } = await startSongTranscriptionAsync(nextId);
        patchJob(nextId, { state: 'running', progress });
      }
      const last = await followJob(nextId, controller.signal, (progress) => patchJob(nextId, { progress }));
      if (last.status === 'done') {
        patchJob(nextId, { state: 'done' });
        void reloadSongs();
      } else {
        patchJob(nextId, {
          state: 'failed',
          error: last.error ?? 'The server restarted before it finished. Start it again.',
        });
      }
    };
    run()
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        patchJob(nextId, { state: 'failed', error: err instanceof Error ? err.message : 'Something went wrong.' });
      })
      .finally(() => {
        if (running.current === nextId) running.current = null;
      });
    // `jobs` changes on every progress tick; the job's id is what starts a run.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nextId, loadedKey, storeKey]);

  const enqueue = useCallback((songs: Array<{ songId: string; title: string }>) => {
    setJobs((prev) => [
      ...prev.filter((j) => !songs.some((s) => s.songId === j.songId)),
      ...songs.map<TranscriptionJob>((s) => ({ ...s, state: 'waiting' })),
    ]);
  }, []);
  const dismiss = useCallback((songId: string) => {
    setJobs((prev) => prev.filter((j) => j.songId !== songId));
  }, []);

  const value = useMemo<Transcriptions>(
    () => ({ jobs, jobFor: (id) => jobs.find((j) => j.songId === id), enqueue, dismiss }),
    [jobs, enqueue, dismiss],
  );
  return <TranscriptionContext.Provider value={value}>{children}</TranscriptionContext.Provider>;
}
