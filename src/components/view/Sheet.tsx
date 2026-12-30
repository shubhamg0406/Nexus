import React, { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { cn } from '../../lib/utils';

/** A panel over the page: at the side on a computer, the whole screen on a phone. The browser keeps the focus in it. */
export function Sheet({ title, detail, logo, onClose, children, footer }: { title: string; detail?: string; logo?: React.ReactNode; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    const scrolled = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    return () => { document.documentElement.style.overflow = scrolled; element?.close(); };
  }, []);
  return (
    <dialog
      ref={dialog} aria-label={title} onCancel={(event) => { event.preventDefault(); onClose(); }} onClick={(event) => { if (event.target === dialog.current) onClose(); }}
      className={cn('fixed inset-y-0 left-auto right-0 m-0 h-dvh max-h-none w-full max-w-none bg-card p-0 text-base text-ink backdrop:bg-black/40 md:w-[440px] md:border-l md:border-line')}
    >
      <div className="flex h-full flex-col">
        <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
          {logo}
          <div className="min-w-0 flex-1"><h2 className="break-words text-xl font-semibold leading-snug">{title}</h2>{detail && <p className="text-mute">{detail}</p>}</div>
          <button type="button" aria-label="Close" onClick={onClose} className="-mr-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-mute hover:bg-page"><X className="h-5 w-5" /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4">{children}</div>
        {footer && <div className="border-t border-line px-5 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">{footer}</div>}
      </div>
    </dialog>
  );
}
