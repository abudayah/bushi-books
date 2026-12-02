import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const script = fileURLToPath(new URL('../scripts/bakeoff.mjs', import.meta.url));

function run(args: string[]) {
  return execFileSync(process.execPath, [script, ...args], {
    encoding: 'utf8',
    env: {
      ...process.env,
      BUSHI_CLOUD_URL: '',
      BUSHI_BAKEOFF_TOKEN: '',
      BUSHI_INSTALL_TOKEN: '',
      BUSHI_BAKEOFF_ALLOWED_MODELS: '',
    },
  });
}

describe('bakeoff CLI', () => {
  it('dry-runs with zero network requests and estimates the four standardized suites', () => {
    const output = JSON.parse(run(['--dry-run']));
    expect(output).toMatchObject({ mode: 'dry-run', networkRequests: 0 });
    expect(output.plannedRequests).toBeGreaterThan(0);
    expect(output.estimatedUsd).toBeGreaterThan(0);
    expect(output.suites.text.candidates).toContain('global.amazon.ergo-1.0');
    expect(output.suites.image.requests).toBeGreaterThan(0);
    expect(output.suites.spot.requests).toBeGreaterThan(0);
    expect(output.suites.tts.requests).toBeGreaterThan(0);
  });

  it('supports planning only the selected suite', () => {
    const output = JSON.parse(run(['--dry-run', '--only=text']));
    expect(Object.keys(output.suites)).toEqual(['text']);
    expect(output.plannedRequests).toBe(output.suites.text.requests);
  });

  it('rejects unsupported suite names before making requests', () => {
    expect(() => run(['--dry-run', '--only=video'])).toThrow(/--only must be one of/);
  });
});
