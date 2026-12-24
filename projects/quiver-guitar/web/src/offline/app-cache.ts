const CACHE = 'quiver-app';
const PAGE = '/index.html';

interface AppFiles {
  files: string[];
  bytes: number;
}

export const canSaveOffline = 'serviceWorker' in navigator && 'caches' in window && 'indexedDB' in window;

async function appFiles(): Promise<AppFiles> {
  const response = await fetch('/offline.json', { cache: 'no-store' });
  if (!response.ok) throw new Error('The app’s file list didn’t load.');
  return response.json() as Promise<AppFiles>;
}

/** What saving the app itself will add. Nothing after the first singalong. */
export async function appBytesToSave(): Promise<number> {
  return (await caches.has(CACHE)) ? 0 : (await appFiles()).bytes;
}

export async function saveApp(): Promise<number> {
  const { files, bytes } = await appFiles();
  const page = await fetch('/', { cache: 'no-store' });
  const html = await page.clone().text();
  // A release can land between the two requests, and a page without its files won't open.
  if (!page.ok || !files.some((f) => f.endsWith('.js') && html.includes(f))) {
    throw new Error('Quiver was just updated. Try again in a minute.');
  }
  const cache = await caches.open(CACHE);
  const have = new Set((await cache.keys()).map((r) => new URL(r.url).pathname));
  await cache.addAll(files.filter((f) => !have.has(f)));
  await cache.put(PAGE, page);
  await Promise.all([...have].filter((f) => f !== PAGE && !files.includes(f)).map((f) => cache.delete(f)));
  await navigator.serviceWorker.register('/sw.js');
  await navigator.serviceWorker.ready;
  return bytes;
}

export async function removeApp(): Promise<void> {
  const registration = await navigator.serviceWorker.getRegistration();
  await registration?.unregister();
  await caches.delete(CACHE);
}
