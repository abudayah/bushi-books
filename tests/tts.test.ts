import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DEFAULT_TTS_SPEED,
  DEFAULT_TTS_TONE,
  DEFAULT_TTS_VOICE,
  GEMINI_TTS_MODELS,
  GEMINI_TTS_PRIMARY_MODEL,
} from '../src/shared/catalog';
import {
  buildTtsPrompt,
  cleanSpeechText,
  normalizeTtsAudio,
  parseSampleRateFromMimeType,
  previewGeminiVoice,
  previewSampleText,
  synthesizeBookPageTts,
  synthesizeGeminiSpeech,
  ttsCacheFileName,
  ttsCacheHash,
  wrapPcmAsWav,
} from '../src/main/ai/ttsClient';
import { geminiGenerateContentEndpoint } from '../src/main/ai/textClient';
import { audioDataUrlToBlobUrl } from '../src/renderer/lib/audio';
import { LibraryStore, normalizeBook } from '../src/main/store/libraryStore';
import type { ApiConfig, Book, BookLanguage, TtsSpeed, TtsTone } from '../src/shared/types';

let root = '';
const originalFetch = globalThis.fetch;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'bushi-tts-'));
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  rmSync(root, { recursive: true, force: true });
});

function makeApi(overrides: Partial<ApiConfig> = {}): ApiConfig {
  return {
    apiKey: 'sk-alibaba-main-1234',
    baseUrl: 'https://token-plan.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1',
    imageApiKey: '',
    imageBaseUrl: '',
    timeoutMs: 30000,
    storyProvider: 'gemini',
    geminiApiKey: 'gm-key-1234',
    ttsProvider: 'gemini',
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function audioResponse(pcm: Buffer, mimeType = 'audio/L16;codec=pcm;rate=24000') {
  return {
    candidates: [
      { content: { parts: [{ inlineData: { mimeType, data: pcm.toString('base64') } }] } },
    ],
  };
}

function seedBook(library: LibraryStore, id = 'b1'): Book {
  const book = normalizeBook({
    id,
    title: 'The Star Lantern',
    author: 'Layla',
    format: 'picture',
    language: 'en',
    age: 5,
    pageCount: 4,
    outline: 'A warm adventure.',
  })!;
  library.save(book);
  return book;
}

function cacheParams(overrides: Partial<Parameters<typeof ttsCacheHash>[0]> = {}) {
  return {
    voice: DEFAULT_TTS_VOICE,
    tone: DEFAULT_TTS_TONE,
    customDirection: '',
    speed: DEFAULT_TTS_SPEED,
    model: GEMINI_TTS_PRIMARY_MODEL,
    language: 'en' as BookLanguage,
    text: 'Once upon a starry evening.',
    ...overrides,
  };
}

describe('Gemini PCM to WAV normalization', () => {
  it('reads the sample rate from the mime type and rejects out-of-range values', () => {
    expect(parseSampleRateFromMimeType()).toBe(24000);
    expect(parseSampleRateFromMimeType('audio/L16;codec=pcm;rate=48000')).toBe(48000);
    expect(parseSampleRateFromMimeType('audio/pcm; rate=16000')).toBe(16000);
    expect(parseSampleRateFromMimeType('audio/L16;rate=0')).toBe(24000);
    expect(parseSampleRateFromMimeType('audio/L16;rate=999999')).toBe(24000);
    expect(parseSampleRateFromMimeType('audio/L16;rate=abc')).toBe(24000);
  });

  it('writes a correct 44-byte RIFF header for 24kHz mono 16-bit PCM', () => {
    const pcm = Buffer.alloc(1000, 7);
    const wav = wrapPcmAsWav(pcm);

    expect(wav.byteLength).toBe(1044);
    expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
    expect(wav.toString('ascii', 8, 12)).toBe('WAVE');
    expect(wav.toString('ascii', 12, 16)).toBe('fmt ');
    expect(wav.toString('ascii', 36, 40)).toBe('data');
    expect(wav.readUInt32LE(4)).toBe(1036);
    expect(wav.readUInt32LE(16)).toBe(16);
    expect(wav.readUInt16LE(20)).toBe(1);
    expect(wav.readUInt16LE(22)).toBe(1);
    expect(wav.readUInt32LE(24)).toBe(24000);
    expect(wav.readUInt32LE(28)).toBe(48000);
    expect(wav.readUInt16LE(32)).toBe(2);
    expect(wav.readUInt16LE(34)).toBe(16);
    expect(wav.readUInt32LE(40)).toBe(1000);
    expect(wav.subarray(44).equals(pcm)).toBe(true);
  });

  it('computes byteRate and blockAlign for stereo 48kHz audio', () => {
    const wav = wrapPcmAsWav(Buffer.alloc(800), 48000, 2, 16);
    expect(wav.readUInt16LE(22)).toBe(2);
    expect(wav.readUInt32LE(24)).toBe(48000);
    expect(wav.readUInt32LE(28)).toBe(192000);
    expect(wav.readUInt16LE(32)).toBe(4);
  });

  it('falls back to safe defaults for invalid sample rate, channel count and bit depth', () => {
    const wav = wrapPcmAsWav(Buffer.alloc(100), 0, 5, 12);
    expect(wav.readUInt32LE(24)).toBe(24000);
    expect(wav.readUInt16LE(22)).toBe(1);
    expect(wav.readUInt16LE(34)).toBe(16);
  });

  it('passes wav and mp3 through untouched and wraps raw PCM', () => {
    const pcm = Buffer.alloc(256, 3);
    const wav = wrapPcmAsWav(pcm);

    const asWav = normalizeTtsAudio(wav, 'audio/wav');
    expect(asWav.buffer).toBe(wav);
    expect(asWav.extension).toBe('wav');

    // Gemini sometimes labels real RIFF bytes as PCM; the sniff must win.
    const sniffed = normalizeTtsAudio(wav, 'audio/L16;codec=pcm;rate=24000');
    expect(sniffed.buffer).toBe(wav);

    const mp3 = Buffer.from([0xff, 0xfb, 0x90, 0x00]);
    const asMp3 = normalizeTtsAudio(mp3, 'audio/mpeg');
    expect(asMp3.buffer).toBe(mp3);
    expect(asMp3.mimeType).toBe('audio/mpeg');
    expect(asMp3.extension).toBe('mp3');

    const wrapped = normalizeTtsAudio(pcm, 'audio/L16;codec=pcm;rate=48000;channels=2');
    expect(wrapped.mimeType).toBe('audio/wav');
    expect(wrapped.extension).toBe('wav');
    expect(wrapped.buffer.readUInt32LE(24)).toBe(48000);
    expect(wrapped.buffer.readUInt16LE(22)).toBe(2);
    expect(wrapped.buffer.byteLength).toBe(pcm.byteLength + 44);
  });
});

describe('Expressive reading instructions', () => {
  it('builds an English prompt with tone, speed and a speak-only-the-story guard', () => {
    const prompt = buildTtsPrompt({
      text: '  The lantern glowed.  ',
      language: 'en',
      tone: 'calm-bedtime',
      speed: 'slow',
    });

    expect(prompt).toContain('Language: English');
    expect(prompt).toContain('bedtime');
    expect(prompt).toContain('unhurried');
    expect(prompt).toContain('Speak ONLY the exact story text');
    expect(prompt.trimEnd().endsWith('The lantern glowed.')).toBe(true);
  });

  it('builds an Arabic prompt and includes a clamped custom narrator direction', () => {
    const prompt = buildTtsPrompt({
      text: 'أضاء الفانوس الصغير.',
      language: 'ar',
      tone: 'dramatic-adventure',
      speed: 'lively',
      customDirection: `  whisper   ${'x'.repeat(400)}  `,
    });

    expect(prompt).toContain('Language: Arabic');
    expect(prompt).toContain('adventure');
    const line = prompt.split('\n').find((l) => l.startsWith('Additional narrator direction:'))!;
    expect(line).toContain('whisper');
    expect(line.replace('Additional narrator direction: ', '').length).toBe(240);
    expect(prompt).not.toContain('whisper   ');
  });

  it('omits the direction line when no custom direction is given', () => {
    const prompt = buildTtsPrompt({ text: 'Hello.', language: 'en', tone: DEFAULT_TTS_TONE, speed: DEFAULT_TTS_SPEED });
    expect(prompt).not.toContain('Additional narrator direction');
  });

  it('normalizes whitespace without dropping paragraph breaks', () => {
    expect(cleanSpeechText('  a  \r\nb   \n\n\n\nc  ')).toBe('a\nb\n\nc');
  });

  it('offers a non-empty preview sample in both languages', () => {
    expect(previewSampleText('en')).not.toBe(previewSampleText('ar'));
    expect(previewSampleText('ar').length).toBeGreaterThan(20);
  });
});

describe('Per-page audio cache keys', () => {
  it('produces a stable 12-character hex hash that ignores incidental whitespace', () => {
    const hash = ttsCacheHash(cacheParams());
    expect(hash).toMatch(/^[0-9a-f]{12}$/);
    expect(ttsCacheHash(cacheParams())).toBe(hash);
    expect(ttsCacheHash(cacheParams({ text: '  Once upon a starry evening.  ' }))).toBe(hash);
  });

  it('changes the hash whenever voice, tone, direction, speed, model, language or text changes', () => {
    const base = ttsCacheHash(cacheParams());
    const variants = [
      cacheParams({ voice: 'Puck' }),
      cacheParams({ tone: 'calm-bedtime' as TtsTone }),
      cacheParams({ customDirection: 'whisper softly' }),
      cacheParams({ speed: 'slow' as TtsSpeed }),
      cacheParams({ model: 'gemini-2.5-pro-preview-tts' }),
      cacheParams({ language: 'ar' as BookLanguage }),
      cacheParams({ text: 'A different page.' }),
    ];
    for (const variant of variants) {
      expect(ttsCacheHash(variant)).not.toBe(base);
    }
  });

  it('builds safe page file names and clamps invalid page indexes', () => {
    expect(ttsCacheFileName(2, 'abc123def456')).toBe('page-2-abc123def456.wav');
    expect(ttsCacheFileName(2, 'abc123def456', 'mp3')).toBe('page-2-abc123def456.mp3');
    expect(ttsCacheFileName(-4, 'abc123def456')).toBe('page-0-abc123def456.wav');
    expect(ttsCacheFileName(Number.NaN, 'abc123def456')).toBe('page-0-abc123def456.wav');
    expect(ttsCacheFileName(1.9, 'abc123def456')).toBe('page-1-abc123def456.wav');
  });
});

describe('Gemini expressive TTS requests', () => {
  it('calls the verified TTS model once with AUDIO modality and the chosen voice', async () => {
    const pcm = Buffer.alloc(480, 9);
    const fetchMock = vi.fn(async () => jsonResponse(audioResponse(pcm)));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const result = await synthesizeGeminiSpeech(makeApi(), {
      text: 'The lantern glowed.',
      language: 'en',
      voice: 'Puck',
      tone: 'warm-playful',
      speed: 'normal',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(geminiGenerateContentEndpoint(GEMINI_TTS_PRIMARY_MODEL));
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('gm-key-1234');
    const body = JSON.parse(String(init.body));
    expect(body.generationConfig.responseModalities).toEqual(['AUDIO']);
    expect(body.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName).toBe('Puck');
    expect(body.contents[0].parts[0].text).toContain('The lantern glowed.');

    expect(result.model).toBe(GEMINI_TTS_PRIMARY_MODEL);
    expect(result.voice).toBe('Puck');
    expect(result.mimeType).toBe('audio/wav');
    expect(result.extension).toBe('wav');
    expect(result.buffer.toString('ascii', 0, 4)).toBe('RIFF');
  });

  it('routes TTS only to verified Gemini TTS model ids', () => {
    expect([...GEMINI_TTS_MODELS]).toEqual(['gemini-2.5-flash-preview-tts']);
  });

  it('fails fast without a Gemini key and never hits the network', async () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await expect(
      synthesizeGeminiSpeech(makeApi({ geminiApiKey: '  ' }), { text: 'Hello.', language: 'en' }),
    ).rejects.toThrow(/No Google Gemini API key/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects empty text before calling the API', async () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await expect(
      synthesizeGeminiSpeech(makeApi(), { text: '   ', language: 'en' }),
    ).rejects.toThrow(/no text to read/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('surfaces a rejected key without retrying other models', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ error: { message: 'API key not valid.' } }, 403));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await expect(
      synthesizeGeminiSpeech(makeApi(), { text: 'Hello.', language: 'en' }),
    ).rejects.toThrow(/API key was rejected/i);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('errors clearly when the response carries no audio part', async () => {
    globalThis.fetch = vi.fn(async () =>
      jsonResponse({ candidates: [{ content: { parts: [{ text: 'no audio here' }] } }] }),
    ) as unknown as typeof fetch;

    await expect(
      synthesizeGeminiSpeech(makeApi(), { text: 'Hello.', language: 'en' }),
    ).rejects.toThrow(/did not return audio data/i);
  });
});

describe('Book page synthesis, local caching and system-voice fallback', () => {
  it('defers to the system voice when Dad picked it, without any network call', async () => {
    const library = new LibraryStore(root);
    seedBook(library);
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const result = await synthesizeBookPageTts(makeApi({ ttsProvider: 'system' }), library, {
      bookId: 'b1',
      pageIndex: 0,
      text: 'The lantern glowed.',
      language: 'en',
    });

    expect(result.ok).toBe(false);
    expect(result.fallbackToSystem).toBe(true);
    expect(result.audioUrl).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('defers to the system voice when no Gemini key is configured', async () => {
    const library = new LibraryStore(root);
    seedBook(library);

    const result = await synthesizeBookPageTts(makeApi({ geminiApiKey: '' }), library, {
      bookId: 'b1',
      pageIndex: 0,
      text: 'The lantern glowed.',
      language: 'en',
    });

    expect(result.fallbackToSystem).toBe(true);
    expect(result.message).toMatch(/No read-aloud voice configured/i);
  });

  it('reports unreadable pages without falling back or calling the API', async () => {
    const library = new LibraryStore(root);
    seedBook(library);
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const result = await synthesizeBookPageTts(makeApi(), library, {
      bookId: 'b1',
      pageIndex: 0,
      text: '   ',
      language: 'en',
    });

    expect(result.ok).toBe(false);
    expect(result.fallbackToSystem).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses to synthesize for a book that is not in the library', async () => {
    const library = new LibraryStore(root);
    await expect(
      synthesizeBookPageTts(makeApi(), library, {
        bookId: 'missing',
        pageIndex: 0,
        text: 'Hello.',
        language: 'en',
      }),
    ).rejects.toThrow(/not in the library/i);
  });

  it('caches page audio on first read and replays it with zero extra requests', async () => {
    const library = new LibraryStore(root);
    seedBook(library);
    const pcm = Buffer.alloc(960, 4);
    const fetchMock = vi.fn(async () => jsonResponse(audioResponse(pcm)));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const req = { bookId: 'b1', pageIndex: 1, text: 'The lantern glowed.', language: 'en' as BookLanguage };
    const first = await synthesizeBookPageTts(makeApi(), library, req);

    expect(first.ok).toBe(true);
    expect(first.cached).toBe(false);
    expect(first.audioUrl).toContain('tts-cache/page-1-');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const relative = decodeURIComponent(first.audioUrl!.split('/library/b1/')[1]);
    const onDisk = library.assetPath('b1', relative);
    expect(existsSync(onDisk)).toBe(true);
    expect(readFileSync(onDisk).toString('ascii', 0, 4)).toBe('RIFF');

    const replay = await synthesizeBookPageTts(makeApi(), library, req);
    expect(replay.ok).toBe(true);
    expect(replay.cached).toBe(true);
    expect(replay.audioUrl).toBe(first.audioUrl);
    expect(replay.model).toBe(GEMINI_TTS_PRIMARY_MODEL);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('re-synthesizes when Dad changes the narrator voice', async () => {
    const library = new LibraryStore(root);
    seedBook(library);
    const fetchMock = vi.fn(async () => jsonResponse(audioResponse(Buffer.alloc(240, 1))));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const req = { bookId: 'b1', pageIndex: 0, text: 'The lantern glowed.', language: 'en' as BookLanguage };
    await synthesizeBookPageTts(makeApi({ ttsVoice: 'Sulafat' }), library, req);
    const changed = await synthesizeBookPageTts(makeApi({ ttsVoice: 'Puck' }), library, req);

    expect(changed.cached).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('falls back to the system voice with a readable message when the API fails', async () => {
    const library = new LibraryStore(root);
    seedBook(library);
    globalThis.fetch = vi.fn(async () =>
      jsonResponse({ error: { message: 'upstream unavailable' } }, 500),
    ) as unknown as typeof fetch;

    const result = await synthesizeBookPageTts(makeApi(), library, {
      bookId: 'b1',
      pageIndex: 0,
      text: 'The lantern glowed.',
      language: 'en',
    });

    expect(result.ok).toBe(false);
    expect(result.fallbackToSystem).toBe(true);
    expect(result.audioUrl).toBeNull();
    expect(result.message).toBeTruthy();
  });
});

describe('Dad Settings voice preview', () => {
  it('returns a playable data URL for the selected voice', async () => {
    globalThis.fetch = vi.fn(async () =>
      jsonResponse(audioResponse(Buffer.alloc(480, 2))),
    ) as unknown as typeof fetch;

    const result = await previewGeminiVoice(makeApi(), { language: 'ar', voice: 'Aoede' });

    expect(result.ok).toBe(true);
    expect(result.audioDataUrl!.startsWith('data:audio/wav;base64,')).toBe(true);
    expect(result.voice).toBe('Aoede');
    expect(result.model).toBe(GEMINI_TTS_PRIMARY_MODEL);
    expect(result.message).toContain('Aoede');
  });

  it('reports failures without an audio payload', async () => {
    globalThis.fetch = vi.fn(async () =>
      jsonResponse({ error: { message: 'API key not valid.' } }, 403),
    ) as unknown as typeof fetch;

    const result = await previewGeminiVoice(makeApi(), { language: 'en' });

    expect(result.ok).toBe(false);
    expect(result.audioDataUrl).toBeNull();
    expect(result.message).toMatch(/API key was rejected/i);
  });
});

describe('Preview playback source', () => {
  // Chromium rejects large media data: URLs ("Media load rejected by URL safety check"),
  // so a real Gemini clip must be replayed from a blob URL with identical bytes.
  it('converts a large preview data URL into a blob URL preserving every byte', async () => {
    const wav = wrapPcmAsWav(Buffer.alloc(600_000, 11));
    const dataUrl = `data:audio/wav;base64,${wav.toString('base64')}`;
    expect(dataUrl.length).toBeGreaterThan(500_000);

    const blobUrl = audioDataUrlToBlobUrl(dataUrl);
    expect(blobUrl.startsWith('blob:')).toBe(true);

    const roundTripped = Buffer.from(await (await fetch(blobUrl)).arrayBuffer());
    expect(roundTripped.byteLength).toBe(wav.byteLength);
    expect(roundTripped.equals(wav)).toBe(true);
    URL.revokeObjectURL(blobUrl);
  });

  it('keeps the declared mime type and rejects non-data URLs', async () => {
    const mp3 = Buffer.from([0xff, 0xfb, 0x90, 0x00]);
    const blobUrl = audioDataUrlToBlobUrl(`data:audio/mpeg;base64,${mp3.toString('base64')}`);
    const blob = await (await fetch(blobUrl)).blob();
    expect(blob.type).toBe('audio/mpeg');
    URL.revokeObjectURL(blobUrl);

    expect(() => audioDataUrlToBlobUrl('https://example.com/a.wav')).toThrow(/Unsupported preview audio/i);
    expect(() => audioDataUrlToBlobUrl('data:audio/wav')).toThrow(/Unsupported preview audio/i);
  });
});