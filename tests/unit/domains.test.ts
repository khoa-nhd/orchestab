import { describe, expect, it } from 'vitest';
import { isExemptDomain, normalizeDomain } from '../../src/core/autopilot';

describe('normalizeDomain', () => {
  it.each([
    ['https://www.GitHub.com/x', 'github.com'],
    ['GitHub.com', 'github.com'],
    ['  docs.google.com  ', 'docs.google.com'],
    ['http://localhost:5173/app', 'localhost'],
    ['www.example.co.uk/path?q=1', 'example.co.uk'],
    ['mail.google.com:443', 'mail.google.com'],
  ])('turns %s into %s', (input, domain) => {
    expect(normalizeDomain(input)).toBe(domain);
  });

  it.each(['', '   ', 'https://', 'not a domain', 'a..b', 'javascript:alert(1)', '-bad.com', 'www.'])('refuses %j', (input) => {
    expect(normalizeDomain(input)).toBeUndefined();
  });
});

describe('isExemptDomain', () => {
  it('matches an old entry written with www. and capitals', () => {
    expect(isExemptDomain(['www.GitHub.com'], 'https://github.com/a')).toBe(true);
    expect(isExemptDomain(['https://www.github.com/x'], 'https://gist.github.com/b')).toBe(true);
    expect(isExemptDomain(['www.github.com'], 'https://gitlab.com/')).toBe(false);
  });
});
