import { useEffect, useRef } from 'react';
import { useDragStore } from '../dnd/dragStore';

/** Calls `flush` whenever what it saves could be lost: when the page goes away, something is dragged, or it is unmounted. */
export function useFlush(flush: () => void): void {
  const drag = useDragStore();
  const latest = useRef(flush);
  latest.current = flush;
  useEffect(() => {
    const run = () => latest.current();
    const onVisibility = () => { if (document.visibilityState === 'hidden') run(); };
    window.addEventListener('pagehide', run);
    document.addEventListener('visibilitychange', onVisibility);
    const unsubscribe = drag.subscribeItem(() => { if (drag.item) run(); });
    return () => {
      window.removeEventListener('pagehide', run);
      document.removeEventListener('visibilitychange', onVisibility);
      unsubscribe();
      run();
    };
  }, [drag]);
}
