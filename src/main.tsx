import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { registerServiceWorker } from './services/serviceWorkerRegistration';
import { consumeShellHandoffToken } from './utils/shellLinks';
import { dmsApi } from './services/dmsApi';

// DMS → ChatTask shell swap: adopt JWT before React auth init
const handoffToken = consumeShellHandoffToken();
if (handoffToken) {
  const email =
    typeof window !== 'undefined'
      ? localStorage.getItem('dms_user_email') || undefined
      : undefined;
  dmsApi.setToken(handoffToken, email || undefined);
}

createRoot(document.getElementById('root')!).render(<App />);

// Initialize PWA Service Worker
if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    registerServiceWorker();
  });
}
