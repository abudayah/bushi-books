import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getVersion: () => '1.0.15',
    getAppPath: () => process.cwd(),
    getPath: () => '',
  },
  ipcMain: { handle: vi.fn() },
  shell: { openPath: vi.fn(async () => '') },
  systemPreferences: { askForMediaAccess: vi.fn(async () => true) },
}));

import { CLOUD_CONFIG_STALE_MS, isCloudConfigStale } from '../src/main/ipc';
import { dictionaries } from '../src/renderer/i18n/core';
import type { CachedCloudConfig } from '../src/main/cloud/configCache';

function cached(updatedAt: string): CachedCloudConfig {
  return { config: {}, etag: null, quota: null, updatedAt };
}

describe('automatic cloud config sync staleness', () => {
  const now = Date.parse('2026-11-29T12:00:00Z');

  it('treats a missing cache as stale', () => {
    expect(isCloudConfigStale(null, now)).toBe(true);
  });

  it('treats a fresh cache as current', () => {
    expect(isCloudConfigStale(cached(new Date(now - 60_000).toISOString()), now)).toBe(false);
  });

  it('treats caches older than the stale window as stale', () => {
    expect(isCloudConfigStale(cached(new Date(now - CLOUD_CONFIG_STALE_MS - 1).toISOString()), now)).toBe(true);
  });

  it('treats an unparseable timestamp as stale', () => {
    expect(isCloudConfigStale(cached('not-a-date'), now)).toBe(true);
    expect(isCloudConfigStale(cached(''), now)).toBe(true);
  });
});

describe('unified home, activation copy, and auto-sync labels', () => {
  it('greets the reader bilingually without asking for a persona', () => {
    expect(dictionaries.en['home.welcome']).toBe('Welcome to Bushi Books');
    expect(dictionaries.en['home.welcomeBack']).toContain('{name}');
    expect(dictionaries.ar['home.welcomeBack']).toContain('{name}');
    expect(dictionaries.ar['home.welcome']).not.toBe(dictionaries.en['home.welcome']);
  });

  it('provides bilingual collection filters and access notices', () => {
    for (const key of [
      'home.filterAll',
      'home.filterStarter',
      'home.filterMine',
      'accessPrompt.title',
      'accessPrompt.activate',
      'accessPrompt.keepReading',
      'accessPrompt.offlineBody',
      'activation.displayNameLabel',
      'activation.errorDisplayNameRequired',
    ] as const) {
      expect(dictionaries.en[key].trim().length).toBeGreaterThan(0);
      expect(dictionaries.ar[key].trim().length).toBeGreaterThan(0);
      expect(dictionaries.ar[key]).not.toBe(dictionaries.en[key]);
    }
  });

  it('drops every workspace-mode, classroom, server-URL and developer-bypass string', () => {
    const keys = Object.keys(dictionaries.en);
    for (const prefix of ['mode.', 'modeSelect.', 'teacher.']) {
      expect(keys.filter((key) => key.startsWith(prefix))).toEqual([]);
    }
    for (const key of [
      'activation.serverToggle',
      'activation.serverLabel',
      'activation.localDevLink',
      'activation.backToFamily',
      'settings.workspaceModeTitle',
      'settings.modeTeacher',
      'settings.modeFamily',
      'library.classroomFilter',
    ]) {
      expect(keys).not.toContain(key);
    }
    expect(Object.keys(dictionaries.ar).sort()).toEqual([...keys].sort());
  });

  it('replaces the manual sync button with read-only auto-sync status copy', () => {
    expect(Object.keys(dictionaries.en)).not.toContain('settings.managedSync');
    expect(dictionaries.en['settings.autoSyncLast']).toContain('{time}');
    expect(dictionaries.ar['settings.autoSyncLast']).toContain('{time}');
  });
});

describe('renderer emoji-free guarantee', () => {
  const rendererRoot = fileURLToPath(new URL('../src/renderer', import.meta.url));
  const emojiPattern = /[\u{1F300}-\u{1FAFF}\u2600-\u27BF✕✓✦✧★☆⚠]|\uFE0F/u;

  function collectFiles(dir: string): string[] {
    const out: string[] = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) out.push(...collectFiles(full));
      else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) out.push(full);
    }
    return out;
  }

  it('has zero emoji or decorative symbol glyphs in any renderer source file', () => {
    const offenders: string[] = [];
    for (const file of collectFiles(rendererRoot)) {
      const lines = readFileSync(file, 'utf8').split('\n');
      lines.forEach((line, index) => {
        if (emojiPattern.test(line)) offenders.push(`${file}:${index + 1}`);
      });
    }
    expect(offenders).toEqual([]);
  });
});