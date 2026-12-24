import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/archivo/wdth.css';
import './index.css';
import { App } from './app.tsx';
import { canSaveOffline } from './offline/app-cache.ts';
import { tidyDownloads } from './offline/downloads.ts';

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Root element #root not found');
}

// A tab left open across a release asks for parts that are gone. The new page has the right names.
window.addEventListener('vite:preloadError', () => {
  const last = Number(sessionStorage.getItem('reloaded-at') ?? 0);
  if (!navigator.onLine || Date.now() - last < 60_000) return;
  sessionStorage.setItem('reloaded-at', String(Date.now()));
  window.location.reload();
});

if (canSaveOffline) void tidyDownloads().catch(() => undefined);

createRoot(rootEl).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
