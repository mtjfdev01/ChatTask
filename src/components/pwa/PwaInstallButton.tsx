import React, { useEffect, useState } from 'react';
import { Download, X } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

type InstallPromptListener = (event: BeforeInstallPromptEvent | null) => void;
type InstalledListener = () => void;

let pendingInstallPrompt: BeforeInstallPromptEvent | null = null;
let appInstalled = false;
const installPromptListeners = new Set<InstallPromptListener>();
const installedListeners = new Set<InstalledListener>();

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    pendingInstallPrompt = event as BeforeInstallPromptEvent;
    installPromptListeners.forEach((listener) => listener(pendingInstallPrompt));
  });
  window.addEventListener('appinstalled', () => {
    appInstalled = true;
    pendingInstallPrompt = null;
    installedListeners.forEach((listener) => listener());
  });
}

const getInstallInstructions = (): string[] => {
  const userAgent = navigator.userAgent.toLowerCase();

  if (/iphone|ipad|ipod/.test(userAgent)) {
    return [
      'Open this page in Safari.',
      'Tap the Share button.',
      'Choose Add to Home Screen, then tap Add.',
    ];
  }

  if (/android/.test(userAgent)) {
    return [
      'Open this page in Chrome.',
      'Tap the three-dot menu.',
      'Choose Install app or Add to Home screen.',
    ];
  }

  if (/windows/.test(userAgent)) {
    return [
      'Open this page in Microsoft Edge.',
      'Open the three-dot menu and choose Apps.',
      'Choose Install this site as an app.',
    ];
  }

  return [
    'Open this page in a browser that supports installing web apps, such as Chrome or Edge.',
    'Open the browser menu and choose Install app.',
  ];
};

export const PwaInstallButton: React.FC = () => {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [showInstructions, setShowInstructions] = useState(false);

  useEffect(() => {
    const standaloneQuery = window.matchMedia('(display-mode: standalone)');
    const handleInstallPrompt = (event: BeforeInstallPromptEvent | null) => {
      setDeferredPrompt(event);
    };
    const handleInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };
    const updateInstalledState = () => {
      const isStandalone =
        standaloneQuery.matches ||
        (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
      setIsInstalled(isStandalone || appInstalled);
    };

    installPromptListeners.add(handleInstallPrompt);
    installedListeners.add(handleInstalled);
    updateInstalledState();
    handleInstallPrompt(pendingInstallPrompt);
    standaloneQuery.addEventListener('change', updateInstalledState);

    return () => {
      installPromptListeners.delete(handleInstallPrompt);
      installedListeners.delete(handleInstalled);
      standaloneQuery.removeEventListener('change', updateInstalledState);
    };
  }, []);

  const handleInstall = async () => {
    const prompt = deferredPrompt || pendingInstallPrompt;
    if (!prompt) {
      setShowInstructions(true);
      return;
    }

    try {
      pendingInstallPrompt = null;
      setDeferredPrompt(null);
      await prompt.prompt();
      const choice = await prompt.userChoice;
      if (choice.outcome === 'accepted') {
        appInstalled = true;
        setIsInstalled(true);
      }
    } catch (error) {
      console.warn('[ChatTask PWA] Install prompt failed:', error);
      setShowInstructions(true);
    }
  };

  if (isInstalled) {
    return null;
  }

  return (
    <>
      <button
        type="button"
        onClick={handleInstall}
        className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 transition-colors cursor-pointer"
      >
        <Download className="w-3.5 h-3.5" />
        Install app
      </button>

      {showInstructions && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4"
          onClick={() => setShowInstructions(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="pwa-install-title"
            className="w-full max-w-sm rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 text-slate-900 dark:text-slate-100 shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 id="pwa-install-title" className="text-sm font-bold">
                Add ChatTask to your apps
              </h2>
              <button
                type="button"
                onClick={() => setShowInstructions(false)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                aria-label="Close install instructions"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <ol className="list-decimal space-y-2 pl-5 text-xs text-slate-600 dark:text-slate-300">
              {getInstallInstructions().map((instruction) => (
                <li key={instruction}>{instruction}</li>
              ))}
            </ol>
            <button
              type="button"
              onClick={() => setShowInstructions(false)}
              className="mt-5 w-full rounded-xl bg-emerald-700 py-2 text-xs font-bold text-white hover:bg-emerald-800 transition-colors cursor-pointer"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
};
