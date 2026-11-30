import { useEffect, useState } from 'react';

const MINUTE = 60_000;

export function Clock({ format }: { format: '12h' | '24h' }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setTimeout(() => setNow(Date.now()), MINUTE - (now % MINUTE));
    return () => clearTimeout(timer);
  }, [now]);
  const text = new Date(now).toLocaleTimeString('en-US', format === '12h'
    ? { hour: 'numeric', minute: '2-digit' }
    : { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return <time className="clock">{text}</time>;
}
