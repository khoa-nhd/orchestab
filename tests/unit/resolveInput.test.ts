import { describe, expect, it } from 'vitest';
import { resolveInput } from '../../src/core/search';

const google = (q: string) => `https://www.google.com/search?q=${encodeURIComponent(q)}`;

describe('resolveInput', () => {
  it.each([
    ['example.com', 'https://example.com'],
    ['  example.com/a?b=c ', 'https://example.com/a?b=c'],
    ['sub.example.com:8080/x', 'https://sub.example.com:8080/x'],
    ['đường.vn', 'https://đường.vn'],
    ['localhost', 'http://localhost'],
    ['localhost:3000/x', 'http://localhost:3000/x'],
    ['127.0.0.1:8080', 'http://127.0.0.1:8080'],
    ['https://example.com/a b', 'https://example.com/a b'],
    ['chrome://extensions', 'chrome://extensions'],
    ['about:blank', 'about:blank'],
    ['file:///C:/notes.txt', 'file:///C:/notes.txt'],
  ])('%s is an address', (text, url) => {
    expect(resolveInput(text)).toBe(url);
  });

  it.each([
    'cats', 'what is node.js', '3.14', 'me@example.com', 'javascript:alert(1)', 'data:text/html,x', 'http://', 'about: cats',
    '999.1.1.1', 'C# & .NET', '.com', 'a..b',
  ])('%s is a search', (text) => {
    expect(resolveInput(text)).toBe(google(text));
  });
});
