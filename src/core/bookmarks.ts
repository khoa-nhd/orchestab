import { isAllowedUrl } from './schema';

interface Folder { title: string; links: { url: string; title: string }[] }

/** Larger files are not read. */
export const MAX_BOOKMARKS = 10 * 1024 * 1024;

const textOf = (element: Element) => (element.textContent ?? '').replace(/\s+/g, ' ').trim();

function hostname(url: string): string {
  return new URL(url).hostname || url;
}

/**
 * The folders of an exported bookmark file, each named after the way to it; a folder comes before those in it. Empty for
 * anything else.
 */
export function parseBookmarks(html: string, parse: (html: string) => Document): Folder[] {
  if (html.length > MAX_BOOKMARKS) return [];
  const doc = parse(html);
  if (doc.doctype?.name.toLowerCase() !== 'netscape-bookmark-file-1') return [];
  const folders: Folder[] = [];

  /** The tags around a folder's list are seldom closed, so what lies between it and its links is only passed through. */
  const readList = (list: Element, path: string[]): void => {
    const folder: Folder = { title: path.join(' / ') || 'Bookmarks', links: [] };
    const known = new Set<string>();
    folders.push(folder);
    let name: string | undefined; // of the list that follows
    const visit = (element: Element): void => {
      for (const child of element.children) {
        if (child.tagName === 'H3') {
          name = textOf(child) || 'Untitled';
        } else if (child.tagName === 'DL') {
          readList(child, name === undefined ? path : [...path, name]);
          name = undefined;
        } else if (child.tagName === 'A') {
          const url = child.getAttribute('href')?.trim() ?? '';
          if (!isAllowedUrl(url) || known.has(url)) continue;
          known.add(url);
          folder.links.push({ url, title: textOf(child) || hostname(url) });
        } else {
          visit(child);
        }
      }
    };
    visit(list);
  };

  const root = doc.querySelector('dl');
  if (root) readList(root, []);
  return folders.filter((f) => f.links.length > 0);
}
