const USED_EVENTS = ['pointerdown', 'keydown', 'input', 'drop'] as const;
const RELOADED_KEY = 'nexus.reloadedForNewVersion';

/**
 * Offline support is optional: embedded browsers and private windows can refuse service workers,
 * and that must not surface as an app error.
 */
export function registerServiceWorker() {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  showNewVersions();
  navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch((error: unknown) => {
    console.info('Offline support is unavailable in this browser:', error);
  });
}

/**
 * A page opens from the saved copy, and a new version takes over a moment later. Show it at once if
 * nobody has touched the page. After any click or typing there may be an import or an unsaved form,
 * so leave the page alone and offer a button.
 */
export function showNewVersions(reload = () => window.location.reload()) {
  const worker = navigator.serviceWorker;
  let hadVersion = Boolean(worker.controller);
  // Coming back from Upstox shows its result once, and a reload would lose it.
  let used = new URLSearchParams(window.location.search).has('upstox');
  const markUsed = () => { used = true; };
  USED_EVENTS.forEach((name) => window.addEventListener(name, markUsed, { capture: true, passive: true }));

  worker.addEventListener('controllerchange', () => {
    // The very first visit also gets here, but it already shows this version.
    if (!hadVersion) {
      hadVersion = true;
      return;
    }
    if (used || !mayReload()) showNotice(reload);
    else reload();
  });
}

/** At most one automatic reload a minute, so a fault can never reload the page over and over. */
function mayReload() {
  try {
    if (Date.now() - Number(window.sessionStorage.getItem(RELOADED_KEY) || 0) < 60_000) return false;
    window.sessionStorage.setItem(RELOADED_KEY, String(Date.now()));
    return true;
  } catch {
    return false;
  }
}

function showNotice(reload: () => void) {
  if (document.getElementById('nexus-new-version')) return;
  const notice = document.createElement('div');
  notice.id = 'nexus-new-version';
  notice.setAttribute('role', 'status');
  notice.className = 'fixed inset-x-4 bottom-24 z-[1000] md:bottom-4 mx-auto flex w-fit items-center gap-3 rounded-full bg-slate-900 py-2 pl-5 pr-2 text-sm font-medium text-white shadow-lg dark:bg-slate-100 dark:text-slate-900';
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = 'Reload';
  button.className = 'min-h-11 rounded-full bg-white px-4 font-semibold text-slate-900 dark:bg-slate-900 dark:text-white';
  button.addEventListener('click', reload);
  notice.append('New version ready.', button);
  document.body.appendChild(notice);
}
