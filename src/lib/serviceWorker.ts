/**
 * Offline support is optional: embedded browsers and private windows can refuse service workers,
 * and that must not surface as an app error.
 */
export function registerServiceWorker() {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch((error: unknown) => {
    console.info('Offline support is unavailable in this browser:', error);
  });
}
