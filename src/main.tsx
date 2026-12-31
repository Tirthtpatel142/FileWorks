import { createRoot } from 'react-dom/client';
import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import App from './App.tsx';
import './index.css';
import { detectCapacitorNative } from './utils/platformRuntime';
import { recoverFromStaleChunkOnce } from './utils/resilientLazy';
import { setPdfjsWorkerUrl } from './utils/pdfjsHelper';

setPdfjsWorkerUrl(pdfWorkerUrl);

if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();
    void recoverFromStaleChunkOnce();
  });
}

if (typeof window !== 'undefined' && 'serviceWorker' in navigator && !detectCapacitorNative()) {
  window.addEventListener('load', () => {
    const emitUpdateAvailable = (waitingWorker: ServiceWorker) => {
      window.dispatchEvent(
        new CustomEvent('fileworks-sw-update-available', { detail: { waitingWorker } })
      );
    };

    navigator.serviceWorker
      .register('./sw.js')
      .then((registration) => {
        if (registration.waiting) {
          emitUpdateAvailable(registration.waiting);
        }
        registration.addEventListener('updatefound', () => {
          const installing = registration.installing;
          if (!installing) return;
          installing.addEventListener('statechange', () => {
            if (installing.state === 'installed' && navigator.serviceWorker.controller) {
              emitUpdateAvailable(installing);
            }
          });
        });
        registration.update().catch(() => {});
      })
      .catch(() => {
        // Non-fatal in non-HTTPS or sandboxed preview contexts
      });
  });
}

if (typeof window !== 'undefined') {
  (window as unknown as { __fileworksBooted?: boolean }).__fileworksBooted = true;
}

createRoot(document.getElementById('root')!).render(<App />);
