import React, { useState, useEffect } from 'react';
import { RefreshCw, Sparkles, X, Loader2, CheckCircle2 } from 'lucide-react';
import {
  onPwaUpdateAvailable,
  activateWaitingServiceWorker,
} from '../../services/serviceWorkerRegistration';

type UpdatePhase = 'idle' | 'updating' | 'reloading';

export const PwaUpdatePrompt: React.FC = () => {
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [phase, setPhase] = useState<UpdatePhase>('idle');
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    const unsubscribe = onPwaUpdateAvailable(() => {
      setUpdateAvailable(true);
      setPhase('idle');
      setProgress(0);
    });
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (phase !== 'updating' && phase !== 'reloading') return;

    // Visual progress while SW activates + page reloads
    const started = Date.now();
    const timer = window.setInterval(() => {
      const elapsed = Date.now() - started;
      const next = Math.min(92, Math.round((elapsed / 1400) * 92));
      setProgress(next);
    }, 80);

    return () => window.clearInterval(timer);
  }, [phase]);

  const handleUpdate = async () => {
    if (phase !== 'idle') return;
    setPhase('updating');
    setProgress(8);
    try {
      // Brief pause so the user sees the progress UI before reload
      await new Promise((r) => setTimeout(r, 250));
      setPhase('reloading');
      setProgress(96);
      await activateWaitingServiceWorker();
      // activateWaitingServiceWorker reloads; if it returns without reload, force one
      window.setTimeout(() => {
        window.location.reload();
      }, 2000);
    } catch (err) {
      console.warn('[ChatTask] Update failed, forcing reload:', err);
      window.location.reload();
    }
  };

  if (!updateAvailable) return null;

  const busy = phase !== 'idle';

  return (
    <div className="fixed bottom-20 sm:bottom-6 right-4 sm:right-6 z-50 animate-in slide-in-from-bottom duration-300">
      <div className="bg-slate-900 dark:bg-slate-800 text-white border border-slate-700/80 rounded-2xl p-4 shadow-2xl w-[min(100vw-2rem,22rem)] flex flex-col gap-3">
        <div className="flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-xl bg-emerald-600/30 border border-emerald-500/40 flex items-center justify-center text-emerald-400 shrink-0">
            {phase === 'reloading' ? (
              <CheckCircle2 className="w-5 h-5" />
            ) : (
              <Sparkles className="w-5 h-5" />
            )}
          </div>

          <div className="flex flex-col min-w-0 flex-1">
            <h4 className="text-xs font-bold text-white leading-tight">
              {phase === 'idle'
                ? 'Update Available'
                : phase === 'updating'
                  ? 'Installing update…'
                  : 'Restarting app…'}
            </h4>
            <p className="text-[11px] text-slate-300 leading-tight mt-0.5">
              {phase === 'idle'
                ? 'A new version of ChatTask is ready.'
                : 'Please wait — the app will refresh automatically.'}
            </p>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleUpdate}
              disabled={busy}
              className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-70 disabled:cursor-wait rounded-lg text-xs font-bold text-white flex items-center gap-1 transition-colors cursor-pointer"
            >
              {busy ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <RefreshCw className="w-3 h-3" />
              )}
              <span>{busy ? 'Updating' : 'Update'}</span>
            </button>
            {!busy && (
              <button
                type="button"
                onClick={() => setUpdateAvailable(false)}
                className="w-7 h-7 rounded-lg hover:bg-slate-700/60 flex items-center justify-center text-slate-400 hover:text-white transition-colors cursor-pointer"
                aria-label="Dismiss update"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {busy && (
          <div className="w-full h-1.5 rounded-full bg-slate-700/80 overflow-hidden">
            <div
              className="h-full rounded-full bg-emerald-500 transition-[width] duration-150 ease-out"
              style={{ width: `${progress}%` }}
            />
          </div>
        )}
      </div>
    </div>
  );
};
