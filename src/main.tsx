import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { prepareStorage } from './replay/historySync';
import './styles.css';

// History first, app second: the game store reads storage the moment it is created, so the disk copy (a fresh
// browser profile or origin gets its session and history back) must be in place before the app module loads.
// prepareStorage never throws and gives up on the disk after a few seconds, so the app always starts.
void prepareStorage().then(async () => {
  const { App } = await import('./App');
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
});

// Offline support for the installed PWA (production builds only – never in dev).
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      /* offline caching unavailable – app still works online */
    });
  });
}
