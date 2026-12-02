import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CloudEventQueue, redactPayload } from '../src/main/cloud/eventQueue';
import { ageBandFor, telemetryEvents } from '../src/shared/telemetry';

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), 'bushi-telemetry-'));
}

describe('telemetry identifiers and privacy', () => {
  it('stamps installation and activation group instead of a workspace mode', () => {
    const dir = tempDir();
    try {
      const queue = new CloudEventQueue({ userDataDir: dir, sender: async () => {}, autoFlush: false });
      const event = queue.enqueue({
        type: 'book_completed',
        installationId: 'inst_1',
        activationGroupId: 'grp_1',
        payload: { pageCount: 8 },
      });
      expect(event).toMatchObject({ installationId: 'inst_1', activationGroupId: 'grp_1' });
      expect(event).not.toHaveProperty('mode');
      const persisted = readFileSync(join(dir, 'event-queue.json'), 'utf8');
      expect(persisted).not.toContain('"mode"');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('normalizes a legacy queued event that still carries a workspace mode', () => {
    const dir = tempDir();
    try {
      writeFileSync(
        join(dir, 'event-queue.json'),
        JSON.stringify({
          events: [{ eventId: 'e1', type: 'mode.selected', timestamp: '2026-01-01T00:00:00.000Z', mode: 'teacher' }],
          failures: 0,
          nextAttemptAt: 0,
        }),
        'utf8',
      );
      const queue = new CloudEventQueue({ userDataDir: dir, sender: async () => {}, autoFlush: false });
      expect(queue.size).toBe(1);
      queue.enqueue({ type: 'app_opened', installationId: 'inst_1' });
      const persisted = JSON.parse(readFileSync(join(dir, 'event-queue.json'), 'utf8')) as { events: unknown[] };
      expect(JSON.stringify(persisted)).not.toContain('teacher');
      expect(JSON.stringify(persisted)).not.toContain('"mode"');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('drops story content, recordings, transcripts and child profile details', () => {
    const payload = redactPayload({
      task: 'stt',
      status: 'ok',
      durationMs: 1200,
      transcript: 'a child spoken story idea',
      recording: 'data:audio/webm;base64,AAAA',
      audioData: 'data:audio/webm;base64,AAAA',
      storyText: 'Once upon a time',
      prompt: 'write a story',
      childName: 'Layla',
      age: 7,
      profile: { name: 'Layla', age: 7 },
      pdf: '/Users/someone/book.pdf',
      pageCount: 8,
    });
    expect(payload).toMatchObject({ task: 'stt', status: 'ok', durationMs: 1200, pageCount: 8 });
    const serialized = JSON.stringify(payload);
    for (const forbidden of ['transcript', 'recording', 'audioData', 'storyText', 'prompt', 'childName', 'age', 'profile', 'pdf']) {
      expect(serialized).not.toContain(`"${forbidden}":`);
    }
    expect(serialized).not.toContain('Layla');
  });

  it('drops skill prompt text and organizer display names from skill events', () => {
    const payload = redactPayload({
      skillId: 'skill-1',
      selected: true,
      rawText: 'make a pirate skill',
      instruction: 'Always write about pirates and treasure',
      displayName: 'Sara',
      child_name: 'Omar',
      story_text: 'Once upon a time',
      compiled: { title: 'Pirates', instruction: 'Always write about pirates', appliesTo: ['story'] },
    });
    expect(payload).toMatchObject({ skillId: 'skill-1', selected: true });
    expect((payload?.compiled as Record<string, unknown>)?.title).toBe('Pirates');
    const serialized = JSON.stringify(payload);
    for (const forbidden of ['pirates and treasure', 'make a pirate skill', 'Sara', 'Omar', 'Once upon a time', '"instruction"', '"rawText"', '"displayName"', '"child_name"', '"story_text"']) {
      expect(serialized).not.toContain(forbidden);
    }
  });

  it('redacts secrets, codes, tokens, emails and local paths before persistence', () => {
    const dir = tempDir();
    try {
      const queue = new CloudEventQueue({ userDataDir: dir, sender: async () => {}, autoFlush: false });
      queue.enqueue({
        type: 'generation_failed',
        installationId: 'inst_1',
        payload: {
          detail: 'key sk-abcdef123456 token bb_inst_secret BUSHI-ABCD-1234 owner@example.com /Users/abudayah/library/book.json',
        },
      });
      const persisted = readFileSync(join(dir, 'event-queue.json'), 'utf8');
      expect(persisted).not.toContain('sk-abcdef123456');
      expect(persisted).not.toContain('bb_inst_secret');
      expect(persisted).not.toContain('BUSHI-ABCD-1234');
      expect(persisted).not.toContain('owner@example.com');
      expect(persisted).not.toContain('/Users/abudayah');
      expect(persisted).toContain('[REDACTED_KEY]');
      expect(persisted).toContain('[REDACTED_PATH]');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('closed-loop funnel events survive the payload denylist', () => {
  it('maps a raw age to a coarse band', () => {
    expect(ageBandFor(2)).toBe('toddler');
    expect(ageBandFor(5)).toBe('early');
    expect(ageBandFor(8)).toBe('middle');
    expect(ageBandFor(12)).toBe('older');
    expect(ageBandFor(undefined)).toBe('middle');
  });

  it('never drops a key from any emitted funnel payload', () => {
    const events = [
      telemetryEvents.sessionStart({ uiLanguage: 'ar', appTheme: 'ink', colorMode: 'dark', online: true, bookCount: 3 }),
      telemetryEvents.wizardCompleted({ stepIndex: 2, ageBand: 'middle', bookLanguage: 'en', pageCount: 8, layoutChoice: 'text-and-picture' }),
      telemetryEvents.wizardAbandoned({ stepIndex: 1, ageBand: 'early', bookLanguage: 'ar', pageCount: 10, layoutChoice: 'comic-book' }),
      telemetryEvents.generationStarted({ bookId: 'b1', bookLanguage: 'ar', ageBand: 'middle', pageCount: 8 }),
      telemetryEvents.generationCompleted({ bookId: 'b1', bookLanguage: 'ar', ageBand: 'middle', pageCount: 8, durationMs: 30000, imageCount: 5 }),
      telemetryEvents.generationFailed({ bookId: 'b1', bookLanguage: 'ar', ageBand: 'middle', pageCount: 8, durationMs: 12000, errorCode: 'quota_exceeded' }),
      telemetryEvents.generationCancelled({ bookId: 'b1', bookLanguage: 'ar', ageBand: 'middle', pageCount: 8, durationMs: 4000 }),
      telemetryEvents.readerOpened({ bookId: 'b1', bookLanguage: 'ar', totalSpreads: 6 }),
      telemetryEvents.readerCompleted({ bookId: 'b1', bookLanguage: 'ar', maxSpreadIndex: 5, totalSpreads: 6, dwellMs: 240000, usedFullscreen: true, usedReadAloud: true }),
      telemetryEvents.ttsPlayed({ bookId: 'b1', bookLanguage: 'ar', pageIndex: 3, durationMs: 9500 }),
      telemetryEvents.ttsError({ bookId: 'b1', bookLanguage: 'ar', pageIndex: 3, errorCode: 'audio_playback_failed' }),
      telemetryEvents.sttUsed({ bookLanguage: 'ar', durationMs: 4200 }),
      telemetryEvents.sttError({ bookLanguage: 'ar', errorCode: 'transcription_failed' }),
      telemetryEvents.pdfExported({ bookId: 'b1', bookLanguage: 'ar', durationMs: 1500 }),
      telemetryEvents.crash({ process: 'renderer', errorName: 'TypeError', errorSummary: 'at App.tsx:10 | at render', screen: 'reader' }),
    ];

    for (const event of events) {
      const redacted = redactPayload(event.payload);
      expect(Object.keys(redacted ?? {}).sort(), event.type).toEqual(Object.keys(event.payload ?? {}).sort());
    }
  });
});

describe('settings, reader and developer-mode contract', () => {
  const renderer = fileURLToPath(new URL('../src/renderer', import.meta.url));
  const shared = fileURLToPath(new URL('../src/shared', import.meta.url));
  const main = fileURLToPath(new URL('../src/main', import.meta.url));
  const read = (root: string, file: string) => readFileSync(join(root, file), 'utf8');

  it('offers only user-facing settings sections', () => {
    const settings = read(renderer, 'screens/DadSettings.tsx');
    expect(settings).toContain('settings.tab.appearance');
    expect(settings).toContain('settings.tab.limits');
    expect(settings).toContain('settings.tab.reading');
    expect(settings).toContain('settings.tab.updates');
    expect(settings).not.toContain('ApiTab');
    expect(settings).not.toContain('settings.tab.api');
    expect(settings).not.toContain('PinPad');
    expect(settings).toContain('capabilities.developerModeEnabled');
  });

  it('shows server policy read-only in Safety & Limits', () => {
    const limits = read(renderer, 'screens/settings/LimitsTab.tsx');
    expect(limits).toContain('limits.readOnlyHint');
    expect(limits).not.toContain('config:update');
    expect(limits).not.toContain('saveLimits');
    expect(limits).toContain('cloudStatus?.quota');
  });

  it('exposes no provider configuration channel to the renderer', () => {
    const ipc = read(shared, 'ipc.ts');
    expect(ipc).not.toContain("'config:update'");
    expect(ipc).not.toContain("'config:test'");
    expect(ipc).not.toContain("'config:testGemini'");
    const apiTabExists = read(renderer, 'screens/settings/ReadingTab.tsx');
    expect(apiTabExists).toContain('ReadingPreferencesFields');
  });

  it('keeps voice and speed in a compact popover used by both readers', () => {
    const controls = read(renderer, 'components/ReadAloudControls.tsx');
    expect(controls).toContain('aria-haspopup="dialog"');
    expect(controls).toContain('ReadingPreferencesFields');
    expect(read(renderer, 'screens/ReaderScreen.tsx')).toContain('<ReadAloudControls');
    const fullscreen = read(renderer, 'screens/FullScreenReader.tsx');
    expect(fullscreen).toContain('<ReadAloudControls');
    // macOS traffic lights must not overlap the full-screen book title.
    expect(fullscreen).toContain("api.platform === 'darwin' ? 'pl-24' : ''");
  });

  it('persists reading preferences separately from provider configuration', () => {
    const hook = read(renderer, 'lib/useReadAloud.ts');
    expect(hook).toContain('aiEnabled');
    expect(hook).not.toContain('hasGeminiApiKey');
    expect(read(renderer, 'components/ReadingPreferencesFields.tsx')).toContain("setPreferences({ reading:");
  });

  it('gates diagnostics on the server Developer Mode entitlement, not a PIN', () => {
    const ipc = read(main, 'ipc.ts');
    expect(ipc).toContain('function assertDeveloperMode');
    expect(ipc).toContain('capabilities.developerModeEnabled');
    const report = ipc.slice(ipc.indexOf("handle('diagnostics:report'"), ipc.indexOf("handle('diagnostics:export'"));
    expect(report).toContain('assertDeveloperMode(services)');
    expect(report).not.toContain('session.require');
  });

  it('routes a main-process denial to the same notice instead of a raw error string', () => {
    const context = read(renderer, 'state/AppContext.tsx');
    expect(context).toContain('parseAccessDenied');
    expect(context).toContain('reportAiError');
    for (const file of [
      'App.tsx',
      'components/VoiceInput.tsx',
      'components/ReadingPreferencesFields.tsx',
      'screens/FullScreenReader.tsx',
    ]) {
      expect(read(renderer, file), file).toContain('reportAiError(');
    }
  });

  it('prompts before opening the microphone and before explaining a word', () => {
    expect(read(renderer, 'components/VoiceInput.tsx')).toContain("requestAi('transcribeVoice')");
    expect(read(renderer, 'screens/FullScreenReader.tsx')).toContain("requestAi('explainWord')");
  });
});