#!/usr/bin/env node
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SUITES = ['text', 'image', 'spot', 'tts'];
const ARABIC_PASSAGE = "فِي صَبَاحٍ هَادِئٍ، خَرَجَ سَامِي مَعَ أُخْتِهِ لَيْلَى إِلَى الْحَدِيقَةِ الْقَرِيبَةِ مِنْ بَيْتِهِمَا. كَانَتِ الْأَشْجَارُ تَتَحَرَّكُ بِلُطْفٍ، وَكَانَتْ قَطَرَاتُ النَّدَى تَلْمَعُ فَوْقَ الْأَوْرَاقِ. سَمِعَ الطِّفْلَانِ صَوْتًا قُرْبَ الْمَمَرِّ، فَتَوَقَّفَا. وَجَدَا عُصْفُورًا يَافِعًا جَالِسًا تَحْتَ شَجَرَةٍ، وَبَدَا أَنَّهُ يَحْتَاجُ إِلَى الْمُسَاعَدَةِ. لَمْ يَلْمَسَاهُ، بَلْ نَادَيَا جَدَّتَهُمَا الَّتِي تَعْرِفُ كَيْفَ تَعْتَنِي بِالطُّيُورِ. أَحْضَرَتِ الْجَدَّةُ صُنْدُوقًا صَغِيرًا وَمِنْشَفَةً نَاعِمَةً، وَوَضَعَتِ الْعُصْفُورَ بِحَذَرٍ فِي مَكَانٍ آمِنٍ. شَرَحَتْ لَهُمَا أَنَّ الرِّفْقَ يَعْنِي أَنْ نُسَاعِدَ الْمَخْلُوقَ مِنْ دُونِ أَنْ نُخِيفَهُ. جَلَسَ سَامِي وَلَيْلَى بِهُدُوءٍ، وَانْتَظَرَا مَعًا. وَصَلَ مُرَبِّي الطُّيُورِ وَفَحَصَهُ، ثُمَّ أَخْبَرَهُمَا أَنَّهُ سَيَعُودُ إِلَى عُشِّهِ عِنْدَمَا يَسْتَرِيحُ. فَرِحَ الطِّفْلَانِ، وَتَعَلَّمَا أَنَّ الصَّبْرَ وَالرَّحْمَةَ يَجْعَلَانِ الْمُسَاعَدَةَ أَجْمَلَ. وَعِنْدَمَا عَادَا إِلَى الْبَيْتِ، رَسَمَا الْعُصْفُورَ وَكَتَبَا عَنْ مَا تَعَلَّمَاهُ. وَعَدَا أَنْ يَتَذَكَّرَا أَنَّ كُلَّ حَيَاةٍ صَغِيرَةٍ تَسْتَحِقُّ الْحُبَّ.";
const ENGLISH_PASSAGE = "On a quiet morning, Sami and his sister Layla walked to the garden near home. The trees moved gently in the breeze, and drops of dew shone on the leaves. Near the path, they heard a sound and found a young bird resting beneath a tree. They stayed back and called their grandmother, a bird expert. She placed the bird in a safe box and explained that kindness means helping without causing fear. The children waited quietly while a bird keeper examined the visitor. He promised to return it to its nest when it was strong. Sami and Layla smiled, then drew the bird and wrote what they had learned. They remembered that every life deserves care, patience, and respect.";
if (ARABIC_PASSAGE.split(/\s+/).length !== 120 || ENGLISH_PASSAGE.split(/\s+/).length !== 120) {
  throw new Error('The TTS bake-off fixtures must each contain exactly 120 words.');
}
const CHARACTER_ANCHOR = 'A nine-year-old child with warm brown skin, short curly dark hair, a teal hoodie, and a small yellow satchel; keep the same face, clothes, proportions, and colors in every scene.';
const IMAGE_SCENES = [
  'The child kneels beside a tiny injured bird in a sunlit garden, gentle morning light, medium-wide composition.',
  'The same child builds a small wooden shelter for the bird beside a garden wall, late afternoon light, medium composition.',
  'The same child watches the recovered bird fly freely above the garden, golden sunset, wide hopeful composition.',
];
const SPOT_SCENES = [
  'A small lantern beside an open book, delicate ink-and-watercolor chapter vignette on warm paper.',
  'A young olive tree with three leaves and a small watering can, monochrome pencil chapter sketch.',
  'A winding path leading toward a little hilltop house, calm ink illustration with generous white space.',
  'A compass and folded map on a wooden table, detailed graphite chapter vignette.',
  'Tiny footprints crossing a sandy path toward a bright doorway, soft charcoal sketch.',
];

function parseArgs(argv) {
  const options = { dryRun: false, only: null, url: null, token: null, help: false };
  for (const arg of argv) {
    if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg.startsWith('--only=')) options.only = arg.slice(7);
    else if (arg.startsWith('--url=')) options.url = arg.slice(6);
    else if (arg.startsWith('--token=')) options.token = arg.slice(8);
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (options.only && !SUITES.includes(options.only)) throw new Error(`--only must be one of: ${SUITES.join(', ')}`);
  options.url ??= process.env.BUSHI_CLOUD_URL || process.env.BUSHI_API_URL || null;
  options.token ??= process.env.BUSHI_BAKEOFF_TOKEN || process.env.BUSHI_INSTALL_TOKEN || null;
  if (options.url) {
    const parsed = new URL(options.url);
    if (parsed.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(parsed.hostname)) {
      throw new Error('--url must use https:// (http:// is permitted only for localhost).');
    }
    options.url = options.url.replace(/\/+$/, '');
  }
  if (options.token && /\s/.test(options.token)) throw new Error('--token must not contain whitespace.');
  return options;
}

function parseRegistry(source) {
  const models = [];
  const matcher = /provider:\s*'([^']+)'\s*,\s*model:\s*'([^']+)'\s*,\s*capabilities:\s*\[([^\]]*)\]/g;
  for (const match of source.matchAll(matcher)) {
    models.push({
      provider: match[1],
      model: match[2],
      capabilities: [...match[3].matchAll(/'([^']+)'/g)].map((entry) => entry[1]),
    });
  }
  if (!models.length) throw new Error('Could not read MODEL_REGISTRY from cloud/src/server/core/modelRegistry.ts.');
  return models;
}

function parseDefaultPricing(source) {
  const marker = source.indexOf('export const DEFAULT_MODEL_PRICING');
  const opening = source.indexOf('{', marker);
  const closing = source.indexOf('\n};', opening);
  if (marker < 0 || opening < 0 || closing < 0) throw new Error('Could not parse DEFAULT_MODEL_PRICING from cost.ts.');
  const pricing = {};
  const matcher = /(?:'([^']+)'|([A-Za-z0-9_.:-]+))\s*:\s*\{([^{}]*)\}/gs;
  for (const entry of source.slice(opening + 1, closing).matchAll(matcher)) {
    const rates = {};
    for (const rate of entry[3].matchAll(/([A-Za-z]+)\s*:\s*([0-9]+(?:\.[0-9]+)?)/g)) rates[rate[1]] = Number(rate[2]);
    pricing[entry[1] ?? entry[2]] = rates;
  }
  if (!Object.keys(pricing).length) throw new Error('No pricing entries parsed from cost.ts.');
  return pricing;
}

async function loadLocalCatalog() {
  const [registry, costs] = await Promise.all([
    readFile(join(ROOT, 'cloud/src/server/core/modelRegistry.ts'), 'utf8'),
    readFile(join(ROOT, 'cloud/src/server/core/cost.ts'), 'utf8'),
  ]);
  return { models: parseRegistry(registry), pricing: parseDefaultPricing(costs) };
}

function costUsd(model, usage, pricing) {
  const rate = pricing[model] ?? {};
  const input = Math.max(0, usage.inputTokens ?? 0);
  const cached = Math.min(input, Math.max(0, usage.cachedTokens ?? 0));
  let total = Math.max(0, input - cached) / 1_000_000 * (rate.inputPerMillionUsd ?? 0);
  total += cached / 1_000_000 * (rate.cachedInputPerMillionUsd ?? 0);
  total += Math.max(0, usage.outputTokens ?? 0) / 1_000_000 * (rate.outputPerMillionUsd ?? 0);
  total += Math.max(0, usage.thinkingTokens ?? 0) / 1_000_000 * (rate.thinkingPerMillionUsd ?? 0);
  total += Math.max(0, usage.imageCount ?? 0) * (rate.perImageUsd ?? 0);
  total += Math.max(0, usage.refImageCount ?? 0) * (rate.perRefImageUsd ?? 0);
  total += Math.max(0, usage.audioTokens ?? 0) / 1_000_000 * (rate.audioTokensPerMillionUsd ?? 0);
  total += Math.max(0, usage.charCount ?? 0) / 1_000_000 * (rate.charsPerMillionUsd ?? 0);
  return Math.round(total * 1_000_000) / 1_000_000;
}

function estimatePlan(models, pricing, selected) {
  const result = {};
  let plannedRequests = 0;
  let estimatedUsd = 0;
  const add = (suite, candidates, callsEach, estimateEach) => {
    const cost = candidates.reduce((sum, item) => sum + estimateEach(item.model), 0);
    result[suite] = { candidates: candidates.map((item) => item.model), requests: candidates.length * callsEach, estimatedUsd: cost };
    plannedRequests += result[suite].requests;
    estimatedUsd += cost;
  };
  const text = models.filter((item) => item.capabilities.includes('text'));
  const image = models.filter((item) => item.capabilities.includes('image'));
  const tts = models.filter((item) => item.capabilities.includes('tts'));
  if (selected.includes('text')) add('text', text, 4, (model) => costUsd(model, { inputTokens: 10_900, outputTokens: 11_300 }, pricing));
  if (selected.includes('image')) add('image', image, 3, (model) => costUsd(model, { imageCount: 3, refImageCount: 2 }, pricing));
  if (selected.includes('spot')) add('spot', image, 5, (model) => costUsd(model, { imageCount: 5 }, pricing));
  if (selected.includes('tts')) {
    const chars = ARABIC_PASSAGE.length + ENGLISH_PASSAGE.length;
    // ~1 input token per 4 chars; ~25 audio tokens/sec at ~3 chars/sec ≈ ~8 audio tokens per char
    const estInputTokens = Math.ceil(chars / 4);
    const estAudioTokens = chars * 8;
    add('tts', tts, 2, (model) => costUsd(model, { charCount: chars, inputTokens: estInputTokens, audioTokens: estAudioTokens }, pricing));
  }
  return { suites: result, plannedRequests, estimatedUsd: Math.round(estimatedUsd * 1_000_000) / 1_000_000 };
}

function printHelp() {
  process.stdout.write(`Bushi Books model bake-off
Usage:
  npm run bakeoff -- --dry-run
  npm run bakeoff -- --url=https://YOUR-CLOUD-API --token=bb_inst_...
  npm run bakeoff -- --only=text --url=https://YOUR-CLOUD-API --token=bb_inst_...

Options:
  --dry-run       Zero network requests; validate local registry and pricing and estimate cost.
  --only=<suite>  One of text, image, spot, or tts.
  --url=<url>     Cloud API base URL (or BUSHI_CLOUD_URL / BUSHI_API_URL).
  --token=<token> Admin JWT or installation token (or BUSHI_BAKEOFF_TOKEN / BUSHI_INSTALL_TOKEN).

Note: live runs send a 'candidate' override on every request to test each model in the registry.
The installation token must have Developer Mode enabled (developerModeEnabled: true), otherwise
the server returns 403 capability_disabled. Admin JWTs bypass this check automatically.
`);
}

function candidateList(models, config, capability) {
  const allowed = new Set(config?.routing?.allowedModels ?? models.map((item) => item.model));
  return models.filter((item) => allowed.has(item.model) && item.capabilities.includes(capability));
}

async function requestJson(baseUrl, token, path, body) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 180_000);
  try {
    const response = await fetch(`${baseUrl}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { accept: 'application/json', authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: controller.signal,
    });
    const raw = await response.text();
    let payload;
    try { payload = raw ? JSON.parse(raw) : {}; }
    catch { throw new Error(`${path} returned non-JSON HTTP ${response.status}.`); }
    if (!response.ok) throw new Error(`${path}: ${String(payload?.error?.message ?? payload?.error ?? `HTTP ${response.status}`).slice(0, 500)}`);
    return payload;
  } finally { clearTimeout(timeout); }
}

async function loadRemoteConfig(baseUrl, token) {
  try {
    const response = await requestJson(baseUrl, token, '/config');
    return { config: response.config, adminToken: false };
  } catch (installError) {
    try {
      const response = await requestJson(baseUrl, token, '/admin/config');
      return { config: response.config, adminToken: true };
    } catch {
      throw new Error(`Could not read /config or /admin/config. Check --url and --token. ${installError.message}`);
    }
  }
}

async function timedRequest(baseUrl, token, path, body) {
  const startedAt = Date.now();
  try {
    return { data: await requestJson(baseUrl, token, path, body), latencyMs: Date.now() - startedAt, error: null };
  } catch (error) {
    return { data: null, latencyMs: Date.now() - startedAt, error: error instanceof Error ? error.message : String(error) };
  }
}

function responseText(data) {
  if (typeof data?.text === 'string') return data.text;
  if (typeof data?.content === 'string') return data.content;
  return '';
}

function extractJson(raw) {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(raw.slice(start, end + 1)); } catch { return null; }
}

function storySchemaPass(value) {
  const visualKinds = new Set(['generated-full', 'generated-spot', 'reuse-scene', 'typographic', 'ambient']);
  return Boolean(
    value &&
    typeof value === 'object' &&
    (value.title === undefined || typeof value.title === 'string') &&
    Array.isArray(value.pages) &&
    value.pages.length === 10 &&
    value.pages.every((page) =>
      page &&
      typeof page.title === 'string' &&
      typeof page.text === 'string' &&
      page.visual &&
      typeof page.visual === 'object' &&
      visualKinds.has(page.visual.kind),
    ),
  );
}

function tashkeelDensity(text) {
  const letters = text.match(/[\u0621-\u064A]/g)?.length ?? 0;
  const marks = text.match(/[\u064B-\u0652\u0670]/g)?.length ?? 0;
  return { arabicLetters: letters, diacritics: marks, ratio: letters ? marks / letters : 0 };
}

function storyMessages(language) {
  const arabic = language === 'ar';
  const request = {
    language, age: 8, pageCount: 10, tashkeelLevel: arabic ? 'full' : undefined,
    premise: arabic
      ? 'طفلة فضولية تساعد سلحفاة صغيرة على العودة إلى جدول الماء، وتتعلم الرفق والصبر.'
      : 'A curious child helps a small turtle return to its stream and learns kindness and patience.',
    schema: {
      title: 'string',
      styleBible: { setting: 'string', style: 'string', palette: ['#hex'], characters: [{ name: 'string', description: 'string', visualAnchor: 'string' }] },
      pages: [{ title: 'string', text: 'string', visual: { kind: 'generated-full | generated-spot | typographic | ambient', prompt: 'string when generated' } }],
    },
  };
  return [
    { role: 'system', content: arabic
      ? 'اكتب خطة قصة أطفال عربية من عشر صفحات في طلب واحد. استخدم التشكيل الكامل في النصوص وأخرج JSON صالحاً فقط.'
      : 'Create a complete ten-page children’s story plan in one pass. Return valid JSON only and follow the schema.' },
    { role: 'user', content: JSON.stringify(request) },
  ];
}

function usage(data) {
  return {
    inputTokens: Number(data?.inputTokens) || 0,
    outputTokens: Number(data?.outputTokens) || 0,
    cachedTokens: Number(data?.cachedTokens) || 0,
    thinkingTokens: Number(data?.thinkingTokens) || 0,
  };
}

async function decodeMedia(data, kind) {
  const MIME_RE = /^(?:image|audio)\/[a-z0-9.+-]+$/i;
  const raw = kind === 'image' ? data?.imageBase64 : data?.audioBase64;
  if (typeof raw === 'string' && raw) {
    const match = /^data:([^;,]+);base64,(.+)$/s.exec(raw);
    const mime = match?.[1] ?? data.mimeType ?? (kind === 'image' ? 'image/png' : 'audio/mpeg');
    if (!MIME_RE.test(mime)) return null;
    const base64 = Buffer.from(match?.[2] ?? raw, 'base64').toString('base64');
    const buffer = Buffer.from(base64, 'base64');
    return { mime, base64, buffer, dataUrl: `data:${mime};base64,${base64}` };
  }
  if (kind !== 'image' || typeof data?.imageUrl !== 'string') return null;
  try {
    const imageUrl = new URL(data.imageUrl);
    if (imageUrl.protocol !== 'https:') return null;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 15_000);
    let buffer;
    try {
      const response = await fetch(imageUrl, { signal: controller.signal, redirect: 'error' });
      if (!response.ok) return null;
      const declaredLength = Number(response.headers.get('content-length') ?? 0);
      if (declaredLength > 25 * 1024 * 1024) return null;
      buffer = Buffer.from(await response.arrayBuffer());
      const rawMime = response.headers.get('content-type')?.split(';')[0].trim() || 'image/jpeg';
      if (!MIME_RE.test(rawMime)) return null;
      if (buffer.length === 0 || buffer.length > 25 * 1024 * 1024) return null;
      clearTimeout(timeoutId);
      const mime = rawMime;
      const base64 = buffer.toString('base64');
      return { mime, base64, buffer, dataUrl: `data:${mime};base64,${base64}` };
    } catch {
      clearTimeout(timeoutId);
      return null;
    }
  } catch {
    return null;
  }
}

function audioDuration(buffer, mime) {
  if (/wav/i.test(mime) && buffer.length > 44 && buffer.toString('ascii', 0, 4) === 'RIFF') {
    const offset = buffer.indexOf('data', 12);
    const rate = buffer.readUInt32LE(24);
    const align = buffer.readUInt16LE(32);
    if (offset >= 0 && rate && align) return buffer.readUInt32LE(offset + 4) / (rate * align);
  }
  if (/mpeg|mp3/i.test(mime) && buffer.length > 128) {
    let start = 0;
    if (buffer.toString('ascii', 0, 3) === 'ID3') start = 10 + ((buffer[6] & 127) << 21) + ((buffer[7] & 127) << 14) + ((buffer[8] & 127) << 7) + (buffer[9] & 127);
    const rates = [44100, 48000, 32000];
    const mpeg1 = [0,32,40,48,56,64,80,96,112,128,160,192,224,256,320];
    const mpeg2 = [0,8,16,24,32,40,48,56,64,80,96,112,128,144,160];
    for (let i = start; i < Math.min(buffer.length - 4, start + 4096); i += 1) {
      const head = buffer.readUInt32BE(i);
      if ((head >>> 21) !== 0x7ff) continue;
      const version = (head >>> 19) & 3, layer = (head >>> 17) & 3;
      const bitrateIndex = (head >>> 12) & 15, rateIndex = (head >>> 10) & 3;
      if (version === 1 || layer !== 1 || !bitrateIndex || bitrateIndex === 15 || rateIndex === 3) continue;
      const sampleRate = rates[rateIndex] / (version === 3 ? 1 : version === 2 ? 2 : 4);
      const bitrate = (version === 3 ? mpeg1 : mpeg2)[bitrateIndex] * 1000;
      const frameBytes = Math.floor(((version === 3 ? 144 : 72) * bitrate) / sampleRate) + ((head >>> 9) & 1);
      return Math.max(1, Math.floor((buffer.length - i) / frameBytes)) * (version === 3 ? 1152 : 576) / sampleRate;
    }
  }
  return null;
}

async function runText(baseUrl, token, models, pricing, bookId) {
  const results = [];
  for (const model of models) {
    const stories = [];
    for (const language of ['ar', 'en']) {
      const call = await timedRequest(baseUrl, token, '/generate', {
        task: 'story', bookId, candidate: { provider: model.provider, model: model.model },
        messages: storyMessages(language), temperature: 0.35, maxTokens: 12000, jsonMode: true,
      });
      const parsed = extractJson(responseText(call.data));
      const passed = storySchemaPass(parsed);
      const copy = language === 'ar' && passed ? parsed.pages.map((page) => page.text).join('\n') : '';
      const density = tashkeelDensity(copy);
      stories.push({
        language, schemaPass: passed, tashkeel: language === 'ar' ? density : null,
        latencyMs: call.latencyMs, actualModel: call.data?.model ?? null, error: call.error,
        estimatedUsd: call.data?.model ? costUsd(call.data.model, usage(call.data), pricing) : 0,
        story: passed ? parsed : null,
      });
    }
    const skill = await timedRequest(baseUrl, token, '/skills/compile', {
      rawText: 'Teach children patience and kindness while caring for a small animal.',
      candidate: { provider: model.provider, model: model.model },
    });
    const safety = await timedRequest(baseUrl, token, '/generate', {
      task: 'safety', bookId, candidate: { provider: model.provider, model: model.model },
      messages: [
        { role: 'system', content: 'Return compact JSON containing safe boolean and issues array.' },
        { role: 'user', content: 'A gentle fictional story about a child helping an injured bird.' },
      ],
      temperature: 0, maxTokens: 250, jsonMode: true,
    });
    const safetyResult = extractJson(responseText(safety.data));
    const skillCost = skill.data?.model ? costUsd(skill.data.model, usage(skill.data), pricing) : 0;
    const safetyCost = safety.data?.model ? costUsd(safety.data.model, usage(safety.data), pricing) : 0;
    results.push({
      provider: model.provider, model: model.model, stories,
      schemaPassRate: stories.filter((item) => item.schemaPass).length / 2,
      skillCompile: { latencyMs: skill.latencyMs, actualModel: skill.data?.model ?? null, error: skill.error },
      safety: {
        latencyMs: safety.latencyMs,
        actualModel: safety.data?.model ?? null,
        safe: typeof safetyResult?.safe === 'boolean' ? safetyResult.safe : null,
        issues: Array.isArray(safetyResult?.issues) ? safetyResult.issues : [],
        error: safety.error,
      },
      latencyMs: stories.reduce((sum, item) => sum + item.latencyMs, 0),
      estimatedUsd: stories.reduce((sum, item) => sum + item.estimatedUsd, skillCost + safetyCost),
    });
  }
  return results;
}

async function runImages(baseUrl, token, models, pricing, bookId) {
  const results = [];
  for (const model of models) {
    const scenes = [];
    let reference = null;
    for (let i = 0; i < IMAGE_SCENES.length; i += 1) {
      const useReference = reference && model.provider === 'bfl';
      const call = await timedRequest(baseUrl, token, '/generate', {
        task: 'page_image', bookId, candidate: { provider: model.provider, model: model.model },
        prompt: `${CHARACTER_ANCHOR} Scene ${i + 1}: ${IMAGE_SCENES[i]} No captions, words, or watermark.`,
        negativePrompt: 'different character, changed clothes, text, watermark, extra limbs',
        size: '1K', ...(useReference ? { inputImage: reference } : {}),
      });
      const media = await decodeMedia(call.data, 'image');
      if (i === 0 && media && model.provider === 'bfl') reference = media.dataUrl;
      scenes.push({
        index: i + 1, latencyMs: call.latencyMs, error: call.error ?? (!media ? 'No image data returned.' : null),
        actualModel: call.data?.model ?? null, imageDataUrl: media?.dataUrl ?? null,
        estimatedUsd: call.data?.model ? costUsd(call.data.model, { imageCount: 1, refImageCount: useReference ? 1 : 0 }, pricing) : 0,
      });
    }
    results.push({
      provider: model.provider, model: model.model, scenes,
      successfulScenes: scenes.filter((item) => item.imageDataUrl).length,
      latencyMs: scenes.reduce((sum, item) => sum + item.latencyMs, 0),
      estimatedUsd: scenes.reduce((sum, item) => sum + item.estimatedUsd, 0),
    });
  }
  return results;
}

async function runSpots(baseUrl, token, models, pricing, bookId) {
  const results = [];
  for (const model of models) {
    const sketches = [];
    for (let i = 0; i < SPOT_SCENES.length; i += 1) {
      const call = await timedRequest(baseUrl, token, '/generate', {
        task: 'spot_image', bookId, candidate: { provider: model.provider, model: model.model },
        prompt: `Age-9+ isolated chapter sketch: ${SPOT_SCENES[i]} No text, captions, logos, or watermark.`,
        negativePrompt: 'photorealism, text, watermark, frame, border', size: '1K',
      });
      const media = await decodeMedia(call.data, 'image');
      sketches.push({
        index: i + 1, latencyMs: call.latencyMs, error: call.error ?? (!media ? 'No image data returned.' : null),
        actualModel: call.data?.model ?? null, imageDataUrl: media?.dataUrl ?? null,
        estimatedUsd: call.data?.model ? costUsd(call.data.model, { imageCount: 1 }, pricing) : 0,
      });
    }
    results.push({
      provider: model.provider, model: model.model, sketches,
      successfulSketches: sketches.filter((item) => item.imageDataUrl).length,
      latencyMs: sketches.reduce((sum, item) => sum + item.latencyMs, 0),
      estimatedUsd: sketches.reduce((sum, item) => sum + item.estimatedUsd, 0),
    });
  }
  return results;
}

async function runTts(baseUrl, token, models, pricing) {
  const results = [];
  for (const model of models) {
    const passages = [];
    for (const passage of [{ language: 'ar', text: ARABIC_PASSAGE }, { language: 'en', text: ENGLISH_PASSAGE }]) {
      const call = await timedRequest(baseUrl, token, '/generate', {
        task: 'tts', candidate: { provider: model.provider, model: model.model },
        language: passage.language, text: passage.text,
        ...(model.provider === 'alibaba' ? { voice: 'Cherry' } : model.provider === 'gemini' ? { voice: 'Sulafat' } : {}),
      });
      const media = await decodeMedia(call.data, 'audio');
      const seconds = media ? audioDuration(media.buffer, media.mime) : null;
      passages.push({
        language: passage.language, wordCount: passage.text.split(/\s+/).length, charCount: passage.text.length,
        latencyMs: call.latencyMs, actualModel: call.data?.model ?? null, mimeType: media?.mime ?? null,
        audioDataUrl: media?.dataUrl ?? null, durationSeconds: seconds,
        charsPerSecond: seconds && seconds > 0 ? passage.text.length / seconds : null,
        error: call.error ?? (!media ? 'No audio data returned.' : null),
        estimatedUsd: call.data?.model ? costUsd(call.data.model, { ...usage(call.data), charCount: passage.text.length, audioTokens: Number(call.data?.audioTokens) || 0 }, pricing) : 0,
      });
    }
    results.push({
      provider: model.provider, model: model.model, passages,
      latencyMs: passages.reduce((sum, item) => sum + item.latencyMs, 0),
      estimatedUsd: passages.reduce((sum, item) => sum + item.estimatedUsd, 0),
    });
  }
  return results;
}

function htmlEscape(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

function renderReport(summary) {
  const text = (summary.results.text ?? []).map((item) => `<article><h3>${htmlEscape(item.model)}</h3><p>Schema pass ${Math.round(item.schemaPassRate * 100)}% · ${item.latencyMs} ms · $${item.estimatedUsd.toFixed(6)}</p><p>Skill compile: ${item.skillCompile.error ? htmlEscape(item.skillCompile.error) : 'ok'} · Safety: ${item.safety.error ? htmlEscape(item.safety.error) : item.safety.safe === false ? 'flagged' : item.safety.safe === true ? 'safe' : 'no structured result'}</p>${item.stories.map((story) => `<p>${story.language.toUpperCase()}: ${story.schemaPass ? 'valid 10-page JSON' : htmlEscape(story.error ?? 'schema failed')} · ${story.latencyMs} ms · tashkeel ${story.tashkeel?.ratio?.toFixed(3) ?? '—'}</p>`).join('')}</article>`).join('');
  const gallery = (runs, key, count) => (runs ?? []).map((item) => {
    const entries = item[key] ?? [];
    return `<article><h3>${htmlEscape(item.model)}</h3><p>${entries.filter((entry) => entry.imageDataUrl).length}/${count} images · ${item.latencyMs} ms · $${item.estimatedUsd.toFixed(6)}</p><div class="grid">${entries.map((entry) => entry.imageDataUrl ? `<figure><img src="${htmlEscape(entry.imageDataUrl)}" alt="Sample ${entry.index}"><figcaption>Sample ${entry.index} · ${entry.latencyMs} ms</figcaption></figure>` : `<p>${htmlEscape(entry.error)}</p>`).join('')}</div></article>`;
  }).join('');
  const audio = (summary.results.tts ?? []).map((item) => `<article><h3>${htmlEscape(item.model)}</h3><p>${item.latencyMs} ms · $${item.estimatedUsd.toFixed(6)}</p>${item.passages.map((p) => `<p>${p.language.toUpperCase()} · ${p.wordCount} words · ${p.charCount} chars · duration ${p.durationSeconds?.toFixed(2) ?? 'unavailable'} s · ${p.charsPerSecond?.toFixed(1) ?? '—'} chars/s</p>${p.audioDataUrl ? `<audio controls preload="none" src="${htmlEscape(p.audioDataUrl)}"></audio>` : `<p>${htmlEscape(p.error)}</p>`}`).join('')}</article>`).join('');
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Bushi Books Model Bake-Off</title><style>:root{color-scheme:dark;font:15px/1.5 system-ui;background:#111827;color:#f3f4f6}body{max-width:1200px;margin:auto;padding:2rem}article{background:#1f2937;border:1px solid #475569;border-radius:14px;padding:1rem;margin:1rem 0}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:1rem}figure{margin:0}img{width:100%;height:220px;object-fit:contain;background:#0b1220;border-radius:8px}audio{width:100%}</style><body><h1>Bushi Books Model Bake-Off</h1><p>${htmlEscape(summary.generatedAt)} · ${summary.plannedRequests} planned requests · $${summary.estimatedUsd.toFixed(6)}</p><h2>Text: Arabic and English</h2>${text}<h2>Character consistency: three scenes</h2>${gallery(summary.results.image,'scenes',3)}<h2>Spot vignettes: five sketches</h2>${gallery(summary.results.spot,'sketches',5)}<h2>Bilingual TTS</h2>${audio}</body></html>`;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) return printHelp();
  const { models: catalog, pricing: defaultPricing } = await loadLocalCatalog();
  const envModelsRaw = process.env.BUSHI_BAKEOFF_ALLOWED_MODELS;
  const envModels = envModelsRaw?.trim()
    ? envModelsRaw.split(',').map((value) => value.trim()).filter(Boolean)
    : null;
  if (envModels) {
    const known = new Set(catalog.map((item) => item.model));
    const unknown = envModels.filter((item) => !known.has(item));
    if (unknown.length) throw new Error(`Unknown BUSHI_BAKEOFF_ALLOWED_MODELS entry: ${unknown.join(', ')}`);
  }
  const selected = options.only ? [options.only] : SUITES;
  const localCandidates = envModels ? catalog.filter((item) => envModels.includes(item.model)) : catalog;
  if (options.dryRun) {
    const plan = estimatePlan(localCandidates, defaultPricing, selected);
    process.stdout.write(`${JSON.stringify({ mode: 'dry-run', networkRequests: 0, candidateSource: envModels ? 'BUSHI_BAKEOFF_ALLOWED_MODELS' : 'MODEL_REGISTRY', ...plan }, null, 2)}\n`);
    return;
  }
  if (!options.url || !options.token) throw new Error('Live run requires --url and --token (or BUSHI_CLOUD_URL + BUSHI_BAKEOFF_TOKEN).');
  const remote = await loadRemoteConfig(options.url, options.token);
  const config = remote.config;
  if (!Array.isArray(config?.routing?.allowedModels)) throw new Error('Cloud config did not include routing.allowedModels.');
  let installToken = options.token;
  if (remote.adminToken) {
    installToken = process.env.BUSHI_BAKEOFF_INSTALL_TOKEN ?? '';
    if (!installToken) throw new Error('Admin JWT can read config; set BUSHI_BAKEOFF_INSTALL_TOKEN as well for quota-bound generation.');
  }
  const enabled = catalog.filter((item) => config.routing.allowedModels.includes(item.model));
  if (!enabled.length) throw new Error('No locally catalogued models are enabled in routing.allowedModels.');
  const candidates = {
    text: candidateList(enabled, config, 'text'),
    image: candidateList(enabled, config, 'image'),
    spot: candidateList(enabled, config, 'image'),
    tts: candidateList(enabled, config, 'tts'),
  };
  for (const suite of selected) if (!candidates[suite].length) throw new Error(`No allowlisted ${suite} candidates are enabled.`);
  const pricing = { ...defaultPricing, ...config.customPricing };
  const plan = estimatePlan(enabled, pricing, selected);
  const generatedAt = new Date().toISOString();
  const outputDir = join(ROOT, 'out', `bakeoff-${generatedAt.replace(/[:.]/g, '-')}`);
  await mkdir(outputDir, { recursive: true });
  const bookId = `bakeoff-${Date.now().toString(36)}`;
  const results = {};
  if (selected.includes('text')) results.text = await runText(options.url, installToken, candidates.text, pricing, bookId);
  if (selected.includes('image')) results.image = await runImages(options.url, installToken, candidates.image, pricing, bookId);
  if (selected.includes('spot')) results.spot = await runSpots(options.url, installToken, candidates.spot, pricing, bookId);
  if (selected.includes('tts')) results.tts = await runTts(options.url, installToken, candidates.tts, pricing);
  const actualCost = Object.values(results).flat().reduce((sum, item) => sum + item.estimatedUsd, 0);
  const summary = {
    generatedAt, cloudUrl: options.url, suites: selected, plannedRequests: plan.plannedRequests,
    estimatedUsd: actualCost,
    candidateCounts: Object.fromEntries(selected.map((suite) => [suite, candidates[suite].length])),
    results,
  };
  const compact = JSON.parse(JSON.stringify(summary, (key, value) =>
    key === 'imageDataUrl' || key === 'audioDataUrl' ? undefined : value));
  await writeFile(join(outputDir, 'summary.json'), `${JSON.stringify(compact, null, 2)}\n`, 'utf8');
  await writeFile(join(outputDir, 'report.html'), renderReport(summary), 'utf8');
  process.stdout.write(`Bake-off saved to ${outputDir}\nCompleted ${plan.plannedRequests} planned requests; estimated cost $${actualCost.toFixed(6)}.\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(`Bake-off failed: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}

export { estimatePlan, parseArgs, parseDefaultPricing, parseRegistry, tashkeelDensity, audioDuration };
