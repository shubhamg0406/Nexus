import { useSyncExternalStore } from 'react';

const KEY = 'nexus.hideAmounts';
const listeners = new Set<() => void>();
let isHidden = (() => {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(KEY) === 'yes';
  } catch {
    return false;
  }
})();

/** Always this long, so that it says nothing about the size of the amount. */
export const HIDDEN_DIGITS = '•••••';
export const areAmountsHidden = () => isHidden;

export function hideAmounts(next: boolean) {
  isHidden = next;
  try {
    window.localStorage.setItem(KEY, next ? 'yes' : 'no');
  } catch {
    // Storage can be blocked; it still holds for this visit.
  }
  listeners.forEach((listener) => listener());
}

/** Draws the page again when amounts are hidden or shown. */
export const useHiddenAmounts = () => useSyncExternalStore((onChange) => {
  listeners.add(onChange);
  return () => { listeners.delete(onChange); };
}, areAmountsHidden, areAmountsHidden);
