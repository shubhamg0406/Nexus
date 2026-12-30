import React, { useEffect, useRef, useState } from 'react';

/** Why sign-in failed, next to the button that was pressed. */
export function SignInNotice({ message, className = '' }: { message: string | null; className?: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (message) ref.current?.scrollIntoView?.({ block: 'nearest' });
  }, [message]);
  if (!message) return null;
  return (
    <p ref={ref} role="alert" className={`mx-auto max-w-2xl scroll-my-4 rounded-2xl border border-rose-200 bg-rose-50 px-5 py-4 text-center text-sm text-rose-700 ${className}`}>
      {message}
    </p>
  );
}

type Place = 'header' | 'top' | 'plan' | 'bottom';

/** A page can have several sign-in buttons. This remembers which one was pressed, so the message shows there. */
export function useSignInButtons(first: Place, authError: string | null | undefined, onLaunch: () => void) {
  const [place, setPlace] = useState(first);
  return {
    launchFrom: (next: Place) => () => { setPlace(next); onLaunch(); },
    messageAt: (candidate: Place) => (candidate === place ? authError ?? null : null),
  };
}
