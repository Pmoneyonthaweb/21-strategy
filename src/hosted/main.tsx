import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { HostedApp } from './HostedApp';
import '../styles.css';
import './hosted.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <HostedApp />
  </StrictMode>,
);

// The service worker caches the static shell and hashed assets only; every /api/ request stays online (see public/sw.js).
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  });
}
