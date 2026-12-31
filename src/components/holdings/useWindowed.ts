import { useCallback, useEffect, useState } from 'react';

/** Rows kept ready above and below the screen. */
const SPARE = 12;

/** Which of many equally tall rows are near the screen, so a long list stays quick. */
export function useWindowed(count: number, rowHeight: number) {
  const [list, setList] = useState<HTMLElement | null>(null);
  const [range, setRange] = useState({ start: 0, end: SPARE * 3 });
  const measure = useCallback(() => {
    if (!list) return;
    const above = -list.getBoundingClientRect().top;
    const start = Math.max(0, Math.floor(above / rowHeight) - SPARE);
    const end = Math.ceil((above + window.innerHeight) / rowHeight) + SPARE;
    setRange((old) => (old.start === start && old.end === end ? old : { start, end }));
  }, [list, rowHeight]);
  useEffect(() => {
    measure();
    window.addEventListener('scroll', measure, { passive: true });
    window.addEventListener('resize', measure);
    return () => { window.removeEventListener('scroll', measure); window.removeEventListener('resize', measure); };
  }, [measure, count]);
  const start = Math.min(range.start, Math.max(0, count - 1));
  const end = Math.min(count, Math.max(range.end, start + 1));
  return { ref: setList, start, end, before: start * rowHeight, after: (count - end) * rowHeight };
}
