import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const html = readFileSync(fileURLToPath(new URL('../src/renderer/index.html', import.meta.url)), 'utf8');

function csp(): string {
  const match = html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/);
  expect(match, 'index.html must declare a Content-Security-Policy').not.toBeNull();
  return match![1];
}

function directive(policy: string, name: string): string[] {
  const part = policy
    .split(';')
    .map((s) => s.trim())
    .find((s) => s.startsWith(`${name} `));
  return part ? part.slice(name.length).trim().split(/\s+/) : [];
}

describe('Renderer Content-Security-Policy', () => {
  // Without an explicit media-src, <audio> inherits default-src 'self' and Chromium
  // refuses blob:/data:/bushi: sources as "no supported source was found".
  it('allows every audio source the app actually uses', () => {
    const media = directive(csp(), 'media-src');
    expect(media).toContain("'self'");
    expect(media).toContain('blob:');
    expect(media).toContain('data:');
    expect(media).toContain('bushi:');
  });

  it('still allows illustration sources', () => {
    const img = directive(csp(), 'img-src');
    for (const source of ["'self'", 'bushi:', 'data:', 'blob:']) {
      expect(img).toContain(source);
    }
  });

  it('keeps scripts locked to self', () => {
    expect(directive(csp(), 'script-src')).toEqual(["'self'"]);
  });
});