import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { lazy, Suspense } from 'react';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';

// Phone opened from "Acesso pelo celular": a light app of its own.
const RemoteApp = lazy(() => import('./remote/RemoteApp').then((m) => ({ default: m.RemoteApp })));
const isRemote = window.location.pathname === '/remoto' || window.location.pathname.startsWith('/remoto/');
// Self-hosted fonts: no request to Google Fonts, and they work offline.
import '@fontsource-variable/dm-sans/opsz.css';
import '@fontsource-variable/dm-sans/opsz-italic.css';
import '@fontsource-variable/jetbrains-mono/wght.css';
import './index.css';
import './styles/rusty-look.css';

if (import.meta.env.PROD) {
  registerSW({ immediate: true });
} else if ('serviceWorker' in navigator) {
  void navigator.serviceWorker.getRegistrations().then((registrations) => {
    for (const registration of registrations) {
      const scriptUrl =
        registration.active?.scriptURL ||
        registration.waiting?.scriptURL ||
        registration.installing?.scriptURL ||
        '';
      if (!scriptUrl.endsWith('/gdrive-stream-sw.js')) {
        void registration.unregister();
      }
    }
  });
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary screen>
    {isRemote ? (
      <Suspense fallback={null}>
        <RemoteApp />
      </Suspense>
    ) : (
      <App />
    )}
  </ErrorBoundary>
);
