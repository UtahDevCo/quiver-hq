import type { Singalong } from '@/api/client.ts';
import { removeApp, saveApp } from './app-cache.ts';
import { keptUntil, type KeepFor } from './keep-for.ts';

export interface Download {
  code: string;
  set: Singalong;
  bytes: number;
  savedAt: string;
  keptUntil: string;
}

const STORE = 'singalongs';

function openStore(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('quiver-offline', 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'code' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openStore();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const request = run(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = tx.onerror = () => reject(tx.error ?? request.error);
    });
  } finally {
    db.close();
  }
}

export function setBytes(set: Singalong): number {
  return new Blob([JSON.stringify(set)]).size;
}

const isCurrent = (d: Download) => new Date(d.keptUntil) > new Date();

export async function readDownload(code: string): Promise<Download | null> {
  const found = await withStore<Download | undefined>('readonly', (s) => s.get(code));
  return found && isCurrent(found) ? found : null;
}

export async function listDownloads(): Promise<Download[]> {
  const all = await withStore<Download[]>('readonly', (s) => s.getAll());
  return all.filter(isCurrent).sort((a, b) => b.savedAt.localeCompare(a.savedAt));
}

export async function saveDownload(set: Singalong, choice: KeepFor): Promise<Download> {
  const now = new Date();
  const download: Download = {
    code: set.code,
    set,
    bytes: setBytes(set),
    savedAt: now.toISOString(),
    keptUntil: keptUntil(now, choice).toISOString(),
  };
  await saveApp();
  await withStore('readwrite', (s) => s.put(download));
  void navigator.storage?.persist?.().catch(() => undefined);
  return download;
}

/** Swaps in the owner's latest songs. How long it's kept doesn't change. */
export async function refreshDownload(old: Download, set: Singalong): Promise<Download> {
  const next = { ...old, set, bytes: setBytes(set) };
  await withStore('readwrite', (s) => s.put(next));
  return next;
}

export async function deleteDownload(code: string): Promise<void> {
  await withStore('readwrite', (s) => s.delete(code));
  if ((await listDownloads()).length === 0) await removeApp();
}

/** Runs once when the app opens. Clears what has run out, and keeps the saved app on the current release. */
export async function tidyDownloads(): Promise<void> {
  const all = await withStore<Download[]>('readonly', (s) => s.getAll());
  if (all.length === 0) return;
  for (const d of all) if (!isCurrent(d)) await deleteDownload(d.code);
  if (navigator.onLine && all.some(isCurrent)) await saveApp();
}
