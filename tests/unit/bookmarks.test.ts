// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { parseBookmarks } from '../../src/core/bookmarks';

const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html');
const read = (html: string) => parseBookmarks(html, parse);
const file = (body: string) => `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<!-- This is an automatically generated file. -->
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
${body}
</DL><p>
`;
const a = (url: string, title: string) => `<DT><A HREF="${url}" ADD_DATE="1700000000" ICON="data:image/png;base64,AA">${title}</A>\n`;
const folder = (title: string, body: string) => `<DT><H3 ADD_DATE="1" LAST_MODIFIED="2">${title}</H3>\n<DL><p>\n${body}</DL><p>\n`;

describe('parseBookmarks', () => {
  it('parses nested folders into "Parent / Child" groups, loose links into "Bookmarks", skipping empty folders', () => {
    expect(read(file(
      `<DT><H3 PERSONAL_TOOLBAR_FOLDER="true">Bookmarks bar</H3>
       <DL><p>
       ${a('https://one.test/', 'One')}
       ${folder('Đọc sau', a('https://read.test/?a=1&amp;b=2', 'Tiếng Việt &amp; more') + folder('Deep', a('https://deep.test/', 'Deep')))}
       ${folder('Empty', folder('Also empty', ''))}
       ${a('https://two.test/', 'Two')}
       </DL><p>
       ${a('https://loose.test/', 'Loose')}`,
    ))).toEqual([
      { title: 'Bookmarks', links: [{ url: 'https://loose.test/', title: 'Loose' }] },
      { title: 'Bookmarks bar', links: [{ url: 'https://one.test/', title: 'One' }, { url: 'https://two.test/', title: 'Two' }] },
      { title: 'Bookmarks bar / Đọc sau', links: [{ url: 'https://read.test/?a=1&b=2', title: 'Tiếng Việt & more' }] },
      { title: 'Bookmarks bar / Đọc sau / Deep', links: [{ url: 'https://deep.test/', title: 'Deep' }] },
    ]);
  });

  it('drops javascript: bookmarks and returns [] for a non-bookmark file', () => { // Review Focus 3
    expect(read(file(
      a('javascript:alert(1)', 'Bookmarklet') + a(' JavaScript:alert(1)', 'Other') + a('data:text/html,x', 'Data') + a('chrome://settings/', 'Settings')
      + folder('Bad', a('javascript:void 0', 'x')) + '<DT><A>No address</A>' + a('not a url', 'x'),
    ))).toEqual([{ title: 'Bookmarks', links: [{ url: 'chrome://settings/', title: 'Settings' }] }]);
    for (const other of [
      '', 'hello', '{"a":1}', '<!doctype html><dl><dt><a href="https://x.test/">x</a></dl>', '<!DOCTYPE NETSCAPE-Bookmark-file-1>', file(''),
    ]) expect(read(other), other).toEqual([]);
  });

  it('trims titles, names what has none after its host, and keeps a repeated address once in a folder', () => {
    expect(read(file(
      a('https://x.test/a', '  Two \n  words ') + a('https://x.test/a', 'Again') + a('https://www.y.test/b', '  ') + a('file:///c:/x.txt', '')
      + folder('  ', a('https://x.test/a', 'Elsewhere')),
    ))).toEqual([
      { title: 'Bookmarks', links: [
        { url: 'https://x.test/a', title: 'Two words' }, { url: 'https://www.y.test/b', title: 'www.y.test' }, { url: 'file:///c:/x.txt', title: 'file:///c:/x.txt' },
      ] },
      { title: 'Untitled', links: [{ url: 'https://x.test/a', title: 'Elsewhere' }] },
    ]);
  });

  it('reads the descriptions of Firefox past, and keeps two folders of one name apart', () => {
    expect(read(file(
      '<DT><H3>Dev</H3>\n<DD>What I read\n<DL><p>\n' + a('https://one.test/', 'One') + '<DD>About one\n</DL><p>\n<HR>' + folder('Dev', a('https://two.test/', 'Two')),
    ))).toEqual([
      { title: 'Dev', links: [{ url: 'https://one.test/', title: 'One' }] }, { title: 'Dev', links: [{ url: 'https://two.test/', title: 'Two' }] },
    ]);
  });

  it('does not even parse a file of more than 10 MB', () => {
    const huge = file(a('https://x.test/', 'x')) + ' '.repeat(10 * 1024 * 1024);
    expect(parseBookmarks(huge, () => { throw new Error('parsed'); })).toEqual([]);
  });
});
