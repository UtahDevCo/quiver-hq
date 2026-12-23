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
import { TUNING_PRESETS, type GuitarProfile, type GuitarTuning, type SongSummary, type Voicing } from '@music-core';
import {
  getHealth,
  getLibraryPrefs,
  getProfile,
  listSongs,
  listVoicings,
  updateLibraryPrefs,
  updateProfile,
  type UserLibraryPrefs,
} from '@/api/client.ts';
import { onAuthUserChange, type AuthUser } from '@/firebase.ts';
import { tuningOf } from '@/lib/music-text.ts';
import { openAccount } from '@/lib/router.ts';
import { readStored, writeStored } from '@/lib/storage.ts';

const VISITOR_PROFILE: GuitarProfile = {
  id: 'default',
  name: 'My guitar',
  tuningId: 'e-standard',
  tuningName: 'E Standard',
  strings: [...TUNING_PRESETS['e-standard'].strings],
  defaultCapoMode: 'compensate',
};
const VISITOR_PROFILE_KEY = 'visitor-guitar';
const NO_PREFS: UserLibraryPrefs = { favoriteSongIds: [], folders: [] };

interface Session {
  /** False until sign-in state is known. Screens wait for it so nobody sees the wrong library flash by. */
  ready: boolean;
  signedIn: boolean;
  email: string | null;
  songs: SongSummary[] | null;
  songsFailed: boolean;
  reloadSongs: () => Promise<void>;
  tuning: GuitarTuning;
  setTuning: (tuning: GuitarTuning) => void;
  voicings: Voicing[];
  library: UserLibraryPrefs;
  saveLibrary: (next: UserLibraryPrefs) => Promise<void>;
  /** Returns true when signed in. Otherwise opens Account, which comes back to this page afterwards. */
  requireAccount: () => boolean;
}

const SessionContext = createContext<Session | null>(null);

export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error('useSession needs a SessionProvider');
  return session;
}

function normalizePrefs(prefs: Partial<UserLibraryPrefs> | null): UserLibraryPrefs {
  return {
    favoriteSongIds: prefs?.favoriteSongIds ?? [],
    folders: (prefs?.folders ?? []).map((f) => ({ ...f, songIds: f.songIds ?? [] })),
    updatedAt: prefs?.updatedAt,
  };
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null | undefined>(undefined);
  const [localMode, setLocalMode] = useState<boolean | null>(null);
  const [songs, setSongs] = useState<SongSummary[] | null>(null);
  const [songsFailed, setSongsFailed] = useState(false);
  const [profile, setProfile] = useState<GuitarProfile>(VISITOR_PROFILE);
  const [voicings, setVoicings] = useState<Voicing[]>([]);
  const [library, setLibrary] = useState<UserLibraryPrefs>(NO_PREFS);
  const generation = useRef(0);

  useEffect(() => onAuthUserChange(setUser), []);
  useEffect(() => {
    getHealth()
      .then((h) => setLocalMode(h.mode !== 'saas'))
      .catch(() => setLocalMode(false));
  }, []);

  const ready = user !== undefined && localMode !== null;
  const signedIn = ready && (localMode === true || Boolean(user));
  const accountKey = ready ? (user?.uid ?? (localMode ? 'local' : 'visitor')) : null;

  const reloadSongs = useCallback(async () => {
    const mine = generation.current;
    try {
      const next = await listSongs();
      if (generation.current !== mine) return;
      setSongs(next);
      setSongsFailed(false);
    } catch {
      if (generation.current === mine) setSongsFailed(true);
    }
  }, []);

  useEffect(() => {
    if (accountKey === null) return;
    generation.current += 1;
    const mine = generation.current;
    const current = () => generation.current === mine;
    setSongs(null);
    setSongsFailed(false);
    void reloadSongs();
    listVoicings()
      .then((v) => current() && setVoicings(v ?? []))
      .catch(() => undefined);
    if (accountKey === 'visitor') {
      setProfile(readStored(VISITOR_PROFILE_KEY, VISITOR_PROFILE));
      setLibrary(NO_PREFS);
      return;
    }
    getProfile()
      .then((p) => current() && setProfile(p))
      .catch(() => undefined);
    getLibraryPrefs()
      .then((p) => current() && setLibrary(normalizePrefs(p)))
      .catch(() => undefined);
  }, [accountKey, reloadSongs]);

  const setTuning = useCallback(
    (tuning: GuitarTuning) => {
      const next: GuitarProfile = {
        ...profile,
        name: 'My guitar',
        tuningId: tuning.id,
        tuningName: tuning.name,
        strings: [...tuning.strings],
      };
      setProfile(next);
      if (signedIn) void updateProfile(next).catch(() => setProfile(profile));
      else writeStored(VISITOR_PROFILE_KEY, next);
    },
    [profile, signedIn],
  );

  const saveLibrary = useCallback(
    async (next: UserLibraryPrefs) => {
      const before = library;
      setLibrary(next);
      try {
        await updateLibraryPrefs(next);
      } catch (err) {
        setLibrary(before);
        throw err;
      }
    },
    [library],
  );

  const requireAccount = useCallback(() => {
    if (signedIn) return true;
    openAccount();
    return false;
  }, [signedIn]);

  const tuning = useMemo(() => tuningOf(profile), [profile]);
  const value = useMemo<Session>(
    () => ({
      ready,
      signedIn,
      email: user?.email ?? null,
      songs,
      songsFailed,
      reloadSongs,
      tuning,
      setTuning,
      voicings,
      library,
      saveLibrary,
      requireAccount,
    }),
    [ready, signedIn, user, songs, songsFailed, reloadSongs, tuning, setTuning, voicings, library, saveLibrary, requireAccount],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}
