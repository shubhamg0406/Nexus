/** Some ad blockers remove window.open or replace it, so opening a window can fail in ways other than returning nothing. */
export function canOpenWindow() {
  return typeof window.open === 'function';
}

/** Opens a window, or returns null when the browser or an extension stops it. */
export function openWindow(url: string, name: string, features: string): Window | null {
  if (!canOpenWindow()) return null;
  try {
    return window.open(url, name, features) ?? null;
  } catch {
    return null;
  }
}

export const windowStoppedMessage = (service: string) =>
  `Your browser or an ad blocker stopped the ${service} window. Allow pop-ups for this site, then try again.`;
