import { useEffect, useState } from 'react';

/** Tailwind's `sm`: below it the builder is held in one hand. */
const QUERY = '(max-width: 639px)';

const query = () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(QUERY) : null);

/** True on a phone-sized screen, kept current when it is turned or resized. */
export default function useNarrow() {
  const [narrow, setNarrow] = useState(() => Boolean(query()?.matches));
  useEffect(() => {
    const mq = query();
    if (!mq) return undefined;
    const update = () => setNarrow(mq.matches);
    update();
    mq.addEventListener?.('change', update);
    return () => mq.removeEventListener?.('change', update);
  }, []);
  return narrow;
}
