import { useState } from 'react';
import { initial, tabTitle } from './names';
import { useHost } from './useHost';

/** The site's icon, or a letter where there is none. Its drawn size comes from the stylesheet. */
export function Favicon({ url, title, large }: { url: string; title: string; large: boolean }) {
  const src = useHost().faviconUrl(url, large ? 64 : 32); // twice the drawn size, for dense screens
  const [failed, setFailed] = useState<string>();
  if (failed === src) return <span className="favicon" data-letter={initial(tabTitle({ url, title }))} aria-hidden="true" />;
  return <img className="favicon" src={src} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setFailed(src)} />;
}
