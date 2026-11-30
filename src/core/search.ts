import { isAllowedUrl } from './schema';

// A name with a dot and a top-level domain of letters, not preceded by a user ("me@example.com").
const HOST = /^(?:[\p{L}\p{N}_-]+\.)+(?:\p{L}{2,}|xn--[a-z0-9-]+)\.?(?::\d{1,5})?(?:[/?#]|$)/iu;
const LOCAL = /^(?:localhost|\d{1,3}(?:\.\d{1,3}){3}|\[[0-9a-f:]+\])(?::\d{1,5})?(?:[/?#]|$)/i;

/** The address the text stands for, else a Google search for it. */
export function resolveInput(text: string): string {
  const input = text.trim();
  const isUrl = (url: string) => isAllowedUrl(url) && (!/\s/.test(url) || url.includes('://'));
  if (isUrl(input)) return input;
  if (LOCAL.test(input) && isUrl(`http://${input}`)) return `http://${input}`;
  if (HOST.test(input) && isUrl(`https://${input}`)) return `https://${input}`;
  return `https://www.google.com/search?q=${encodeURIComponent(input)}`;
}
