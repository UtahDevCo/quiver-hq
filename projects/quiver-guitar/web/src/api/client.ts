import type {
  Annotation,
  BarTakeResult,
  GuitarProfile,
  Measure,
  MeasureMastery,
  MeasurePatch,
  PdfStrip,
  PracticeQueueResponse,
  PracticeSession,
  SongAST,
  Songbook,
  SongbookTOCEntry,
  SongSummary,
  Voicing,
} from '@music-core';
import { getCurrentIdToken } from '@/firebase.ts';
import type { AIProvider } from '@/utils/aiProviders.ts';

export interface HealthResponse {
  status: string;
  mode: string;
  version: string;
}

export interface MediaUploadResponse {
  filename: string;
  url: string;
}

export interface ShareCreateRequest {
  songId: string;
  mode: 'unlisted' | 'e2ee';
  encryptedBlob?: string;
}

export interface ShareCreateResponse {
  token: string;
  shareUrl: string;
  mode: string;
}

export interface ShareSnapshotResponse {
  id: string;
  songId: string;
  mode: string;
  encryptedBlob?: string;
  payloadJson?: string;
  createdAt: string;
}

export interface AgentRequest {
  prompt: string;
  barStart: number;
  barEnd: number;
  tuningName?: string;
  capo?: number;
}

export interface AgentResponse {
  explanation: string;
  validationIssues: string[];
  patch?: MeasurePatch;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | undefined,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function toApiError(res: Response): Promise<ApiError> {
  const text = await res.text().catch(() => '');
  try {
    const body = JSON.parse(text) as { error?: string; code?: string };
    if (body.error) return new ApiError(res.status, body.code, body.error);
  } catch {
    // A proxy in front of the API answers with HTML.
  }
  if (res.status === 413) {
    return new ApiError(413, 'too_large', 'That file is too big to upload. The limit is 32 MB.');
  }
  return new ApiError(res.status, undefined, `The server answered ${res.status}. Try again.`);
}

async function requestWithAuth(url: string, init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers);
  const token = await getCurrentIdToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const res = await fetch(url, { ...init, headers });
  if (!res.ok) throw await toApiError(res);
  return res;
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await requestWithAuth(url, init);
  return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
}

/**
 * Uploads, PDF pages and recordings belong to one account, so an <img> or <audio> URL cannot load them.
 * An answer can't be over 32 MB, so a server that names the file's size is sending it in pieces.
 */
export async function fetchPrivateFile(url: string): Promise<Blob> {
  const pieces: Blob[] = [];
  let have = 0;
  let total = 0;
  do {
    const res = await requestWithAuth(`${url}?from=${have}`);
    const piece = await res.blob();
    total = Number(res.headers.get('X-File-Size') ?? piece.size);
    if (piece.size === 0 && have < total) throw new Error('The file stopped part way. Try again.');
    pieces.push(piece);
    have += piece.size;
  } while (have < total);
  return new Blob(pieces, { type: pieces[0].type });
}

export function getHealth(): Promise<HealthResponse> {
  return requestJson<HealthResponse>('/api/health');
}

export function listSongs(q?: string): Promise<SongSummary[]> {
  const params = new URLSearchParams();
  if (q && q.trim().length > 0) {
    params.set('q', q.trim());
  }
  const qs = params.toString();
  return requestJson<SongSummary[]>(`/api/songs${qs ? `?${qs}` : ''}`);
}

export function getSong(id: string): Promise<SongAST> {
  return requestJson<SongAST>(`/api/songs/${encodeURIComponent(id)}`);
}

export function dedupeSongs(): Promise<{ removed: number; kept: number; songs: SongSummary[] }> {
  return requestJson<{ removed: number; kept: number; songs: SongSummary[] }>('/api/songs/dedupe', {
    method: 'POST',
  });
}

export function createSong(song: SongAST): Promise<SongAST> {
  return requestJson<SongAST>('/api/songs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(song),
  });
}

export function importSongFile(file: File): Promise<SongAST> {
  const form = new FormData();
  form.append('file', file);
  return requestJson<SongAST>('/api/songs', {
    method: 'POST',
    body: form,
  });
}

export function updateSong(song: SongAST): Promise<SongAST> {
  return requestJson<SongAST>(`/api/songs/${encodeURIComponent(song.id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(song),
  });
}

export interface SongNames {
  title: string;
  artist: string;
}

export function renameSong(id: string, names: SongNames): Promise<SongAST> {
  return requestJson<SongAST>(`/api/songs/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(names),
  });
}

export async function deleteSong(id: string): Promise<void> {
  await requestJson<void>(`/api/songs/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function getProfile(): Promise<GuitarProfile> {
  return requestJson<GuitarProfile>('/api/profile');
}

export function updateProfile(profile: GuitarProfile): Promise<GuitarProfile> {
  return requestJson<GuitarProfile>('/api/profile', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(profile),
  });
}

export function listVoicings(chord?: string, tuning?: string): Promise<Voicing[]> {
  const params = new URLSearchParams();
  if (chord) params.set('chord', chord);
  if (tuning) params.set('tuning', tuning);
  const qs = params.toString();
  return requestJson<Voicing[]>(`/api/voicings${qs ? `?${qs}` : ''}`);
}

export function listAnnotations(songId: string): Promise<Annotation[]> {
  return requestJson<Annotation[]>(`/api/songs/${encodeURIComponent(songId)}/annotations`);
}

export function createAnnotation(
  songId: string,
  ann: Omit<Annotation, 'id' | 'songId' | 'createdAt'>,
): Promise<Annotation> {
  return requestJson<Annotation>(`/api/songs/${encodeURIComponent(songId)}/annotations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(ann),
  });
}

export async function deleteAnnotation(songId: string, annId: string): Promise<void> {
  await requestJson<void>(
    `/api/songs/${encodeURIComponent(songId)}/annotations/${encodeURIComponent(annId)}`,
    { method: 'DELETE' },
  );
}

export function updatePatchStatus(
  songId: string,
  patchId: string,
  status: 'applied' | 'declined',
): Promise<MeasurePatch> {
  return requestJson<MeasurePatch>(
    `/api/songs/${encodeURIComponent(songId)}/patches/${encodeURIComponent(patchId)}`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    },
  );
}

export function runScoringAgent(
  songId: string,
  req: AgentRequest,
): Promise<AgentResponse> {
  return requestJson<AgentResponse>(`/api/songs/${encodeURIComponent(songId)}/agent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
  });
}

export function createShare(req: ShareCreateRequest): Promise<ShareCreateResponse> {
  return requestJson<ShareCreateResponse>('/api/shares', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
  });
}

export interface SongShare {
  id: string;
  songId: string;
  mode: string;
  createdAt: string;
}

export function listSongShares(songId: string): Promise<SongShare[]> {
  return requestJson<SongShare[]>(`/api/songs/${encodeURIComponent(songId)}/shares`);
}

export function revokeShare(token: string): Promise<void> {
  return requestJson<void>(`/api/shares/${encodeURIComponent(token)}`, { method: 'DELETE' });
}

export function getShare(token: string): Promise<ShareSnapshotResponse> {
  return requestJson<ShareSnapshotResponse>(`/api/shares/${encodeURIComponent(token)}`);
}

export interface Singalong {
  code: string;
  title: string;
  songs: SongAST[];
  createdAt: string;
  updatedAt: string;
}

/** A singalong as its owner's library lists it. */
export interface SingalongRecord {
  code: string;
  title: string;
  songIds: string[];
  createdAt: string;
  updatedAt: string;
}

export function getSingalong(code: string): Promise<Singalong> {
  return requestJson<Singalong>(`/api/singalongs/${encodeURIComponent(code)}`);
}

export function listSingalongs(): Promise<SingalongRecord[]> {
  return requestJson<SingalongRecord[]>('/api/singalongs');
}

/** Saving one that has a code keeps its link and swaps the songs behind it. */
export function saveSingalong({ code, ...body }: { code?: string; title: string; songIds: string[] }): Promise<SingalongRecord> {
  return requestJson<SingalongRecord>(code ? `/api/singalongs/${encodeURIComponent(code)}` : '/api/singalongs', {
    method: code ? 'PUT' : 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export function deleteSingalong(code: string): Promise<void> {
  return requestJson<void>(`/api/singalongs/${encodeURIComponent(code)}`, { method: 'DELETE' });
}

export function uploadMedia(file: File): Promise<MediaUploadResponse> {
  const form = new FormData();
  form.append('file', file);
  return requestJson<MediaUploadResponse>('/api/media/upload', {
    method: 'POST',
    body: form,
  });
}

export function listSongbooks(): Promise<Songbook[]> {
  return requestJson<Songbook[]>('/api/songbooks');
}

/** Hosting refuses a request over 32 MB, and the rest of the request needs a little room. */
const MAX_REQUEST_BYTES = 31 * 1024 * 1024;

export async function uploadSongbook(file: File, onProgress: (sent: number) => void): Promise<Songbook> {
  if (file.size > MAX_REQUEST_BYTES) {
    const { id, uploadUrl } = await requestJson<{ id: string; uploadUrl: string }>('/api/songbooks/uploads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ size: file.size }),
    });
    if (uploadUrl) {
      await sendFile(uploadUrl, file, onProgress);
      return requestJson<Songbook>(`/api/songbooks/uploads/${id}/finish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename: file.name }),
      });
    }
  }
  const form = new FormData();
  form.append('file', file);
  return requestJson<Songbook>('/api/songbooks/upload', {
    method: 'POST',
    body: form,
  });
}

/** fetch can't report how much has been sent. */
function sendFile(url: string, file: File, onProgress: (sent: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const stopped = () => reject(new Error('The upload stopped part way. Check your connection, then try again.'));
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.upload.onprogress = (e) => onProgress(e.loaded / file.size);
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : stopped());
    xhr.onerror = stopped;
    xhr.send(file);
  });
}

export function updateSongbookTOC(id: string, toc: SongbookTOCEntry[]): Promise<Songbook> {
  return requestJson<Songbook>(`/api/songbooks/${encodeURIComponent(id)}/toc`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ toc }),
  });
}

export function splitSongbookEntry(
  id: string,
  entryIndex: number,
  options?: { transcribe?: boolean },
): Promise<{
  song: SongAST;
  strips: PdfStrip[];
  transcribed?: boolean;
  warning?: string;
  usage?: SongAST['transcriptionUsage'];
}> {
  return requestJson<{
    song: SongAST;
    strips: PdfStrip[];
    transcribed?: boolean;
    warning?: string;
    usage?: SongAST['transcriptionUsage'];
  }>(`/api/songbooks/${encodeURIComponent(id)}/split`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      entryIndex,
      ...(options?.transcribe !== undefined ? { transcribe: options.transcribe } : {}),
    }),
  });
}

export interface SourceInfoResponse {
  available: boolean;
  kind?: string;
  filename?: string;
  url?: string;
  startPage?: number;
  endPage?: number;
  pageCount?: number;
  focused?: boolean;
  originalRange?: string;
}

export interface AppSettingsResponse {
  hasGeminiApiKey: boolean;
  hasClaudeApiKey?: boolean;
  hasOpenaiApiKey?: boolean;
  keySource: 'env' | 'db' | 'none' | string;
  activeProvider?: AIProvider;
  activeModel?: string;
  geminiModel: string;
  claudeModel?: string;
  openaiModel?: string;
  keyStorageMode?: string;
  mode?: string;
  authenticated?: boolean;
}

export interface UpdateAppSettingsPayload {
  activeProvider?: AIProvider;
  geminiApiKey?: string;
  claudeApiKey?: string;
  openaiApiKey?: string;
  geminiModel?: string;
  claudeModel?: string;
  openaiModel?: string;
}

export function getAppSettings(): Promise<AppSettingsResponse> {
  return requestJson<AppSettingsResponse>('/api/settings');
}

export function updateAppSettings(
  payload: UpdateAppSettingsPayload,
): Promise<AppSettingsResponse> {
  return requestJson<AppSettingsResponse>('/api/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export interface TranscribeProgress {
  songId?: string;
  songTitle?: string;
  status: 'idle' | 'rendering' | 'slicing' | 'transcribing' | 'saving' | 'done' | 'error' | 'stopped';
  stageLabel: string;
  completedStrips: number;
  totalStrips: number;
  totalPages: number;
  percent: number;
  /** One letter per line of music: `.` queued, `r` being read, `w` waiting to ask again, `d` read, `x` unread. */
  lines?: string;
  retryAt?: string;
  startedAt?: string;
  measureCount?: number;
  model?: string;
  tokensSoFar?: number;
  costSoFarUsd?: number;
  error?: string;
}

export interface TranscribeRequest {
  /** Something the player wants the AI to know about this PDF. */
  note?: string;
  /** Reads every line again instead of keeping the ones already read. */
  fresh?: boolean;
}

/** Where a bar sits on a page, in that page's pixels. Lines and pages count from 1. */
export interface PrintedBar {
  page: number;
  line: number;
  pos: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** The barlines couldn't be found, so the box holds the whole line. */
  whole?: boolean;
}

export interface PrintedMusic {
  pages: Array<{ width: number; height: number }>;
  bars: PrintedBar[] | null;
  costPerBarUsd: number;
}

export function getPrintedMusic(songId: string): Promise<PrintedMusic> {
  return requestJson<PrintedMusic>(`/api/songs/${encodeURIComponent(songId)}/printed`);
}

export function getPrintedPage(songId: string, page: number): Promise<Blob> {
  return fetchPrivateFile(`/api/songs/${encodeURIComponent(songId)}/printed/pages/${page}`);
}

export interface BarReading {
  measure: Measure;
  costUsd: number;
}

/** Has the AI read one printed bar again. The song isn't changed. */
export function rereadBar(songId: string, printed: number, ask: { note?: string; harder?: boolean }, signal: AbortSignal): Promise<BarReading> {
  return requestJson<BarReading>(`/api/songs/${encodeURIComponent(songId)}/printed/bars/${printed}/read`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(ask),
    signal,
  });
}

export function stopSongTranscription(songId: string): Promise<void> {
  return requestJson<void>(`/api/songs/${encodeURIComponent(songId)}/transcribe`, { method: 'DELETE' });
}

export function startSongTranscriptionAsync(
  songId: string,
  request: TranscribeRequest = {},
): Promise<{ status: string; progress: TranscribeProgress }> {
  return requestJson<{ status: string; progress: TranscribeProgress }>(
    `/api/songs/${encodeURIComponent(songId)}/transcribe?async=1`,
    {
      method: 'POST',
      body: JSON.stringify(request),
    },
  );
}

/** Holds the request open until something changes. The job only gets CPU while a request is open. */
export function waitForTranscribeProgress(
  songId: string,
  signal?: AbortSignal,
): Promise<TranscribeProgress> {
  return requestJson<TranscribeProgress>(
    `/api/songs/${encodeURIComponent(songId)}/transcribe/progress?wait=1`,
    { signal },
  );
}

export interface TranscriptionRun {
  id: string;
  songId: string;
  model: string;
  status: 'completed' | 'error';
  pagesProcessed: number;
  measureCount: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  durationMs: number;
  errorMessage?: string;
  createdAt: string;
}

export function listActiveTranscriptions(): Promise<TranscribeProgress[]> {
  return requestJson<TranscribeProgress[]>('/api/transcriptions/active');
}

export function listSongTranscriptions(songId: string): Promise<TranscriptionRun[]> {
  return requestJson<TranscriptionRun[]>(
    `/api/songs/${encodeURIComponent(songId)}/transcriptions`,
  );
}

export function getSongSourceInfo(songId: string): Promise<SourceInfoResponse> {
  return requestJson<SourceInfoResponse>(
    `/api/songs/${encodeURIComponent(songId)}/source-info`,
  );
}

export function getTranscriptionSpend(): Promise<{ songsUsd: number; contentsUsd: number }> {
  return requestJson('/api/transcriptions/spend');
}

/** Based on what this account's earlier pages used, once there are enough of them. */
export function getTranscriptionEstimate(model: string): Promise<{ costPerPageUsd: number; measured: boolean }> {
  return requestJson(`/api/transcriptions/estimate?model=${encodeURIComponent(model)}`);
}

export function listPdfStrips(songId: string): Promise<PdfStrip[]> {
  return requestJson<PdfStrip[]>(`/api/songs/${encodeURIComponent(songId)}/strips`);
}

export interface LogPracticeTakePayload {
  mode: 'wait' | 'listen' | 'micro-gym' | 'ladder';
  barStart: number;
  barEnd: number;
  tempoPct: number;
  accuracy: number;
  timingDriftMs: number;
  switchesPerMin?: number;
  barResults?: BarTakeResult[];
}

export function getSongMastery(
  songId: string,
): Promise<{ mastery: MeasureMastery[]; sessions: PracticeSession[] }> {
  return requestJson<{ mastery: MeasureMastery[]; sessions: PracticeSession[] }>(
    `/api/songs/${encodeURIComponent(songId)}/mastery`,
  );
}

export function logPracticeTake(
  songId: string,
  payload: LogPracticeTakePayload,
): Promise<{ session: PracticeSession; mastery: MeasureMastery[] }> {
  return requestJson<{ session: PracticeSession; mastery: MeasureMastery[] }>(
    `/api/songs/${encodeURIComponent(songId)}/practice-log`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
  );
}

export function getPracticeQueue(minutes = 15): Promise<PracticeQueueResponse> {
  const safeMinutes = Math.max(1, Math.round(minutes));
  return requestJson<PracticeQueueResponse>(
    `/api/practice/queue?minutes=${encodeURIComponent(String(safeMinutes))}`,
  );
}

export interface SongFolder {
  id: string;
  name: string;
  color?: string;
  songIds: string[];
  createdAt: string;
}

export interface UserLibraryPrefs {
  favoriteSongIds: string[];
  folders: SongFolder[];
  updatedAt?: string;
}

export function getLibraryPrefs(): Promise<UserLibraryPrefs> {
  return requestJson<UserLibraryPrefs>('/api/library/prefs');
}

export function updateLibraryPrefs(prefs: UserLibraryPrefs): Promise<UserLibraryPrefs> {
  return requestJson<UserLibraryPrefs>('/api/library/prefs', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(prefs),
  });
}

export function attachSongPdf(songId: string, file: File): Promise<SongAST> {
  const form = new FormData();
  form.append('file', file);
  return requestJson<SongAST>(`/api/songs/${encodeURIComponent(songId)}/source`, { method: 'PUT', body: form });
}

export function removeSongPdf(songId: string): Promise<SongAST> {
  return requestJson<SongAST>(`/api/songs/${encodeURIComponent(songId)}/source`, { method: 'DELETE' });
}
