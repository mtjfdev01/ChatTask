import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { registerServiceWorker } from './services/serviceWorkerRegistration';
import { consumeShellHandoffToken } from './utils/shellLinks';
import { dmsApi } from './services/dmsApi';

// Exchange a temporary DMS handoff token for an HttpOnly API session cookie.
const handoffToken = consumeShellHandoffToken();
const root = createRoot(document.getElementById('root')!);
const sessionInitialization = handoffToken
  ? dmsApi.establishShellHandoffSession(handoffToken)
  : dmsApi.ensureAuthenticated();
sessionInitialization
  .catch((error) => {
    if (handoffToken) {
      console.error('[ChatTask] Could not complete DMS session handoff:', error);
    }
  })
  .finally(() => root.render(<App />));

// Initialize PWA Service Worker
if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    registerServiceWorker();
  });
}
