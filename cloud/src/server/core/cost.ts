import type {
  AiProvider,
  AiTaskType,
  ModelPricing,
  StoredTelemetryEvent,
  UsageLogRecord,
  UsageRouteAttempt,
} from './types';

export const DEFAULT_MODEL_PRICING: Record<string, ModelPricing> = {
  'qwen4-max': { inputPerMillionUsd: 1.2, cachedInputPerMillionUsd: 0.3, outputPerMillionUsd: 6.0 },
  'qwen3.8-max': { inputPerMillionUsd: 1.2, cachedInputPerMillionUsd: 0.3, outputPerMillionUsd: 6.0 },
  'qwen3.8-flash': { inputPerMillionUsd: 0.15, cachedInputPerMillionUsd: 0.04, outputPerMillionUsd: 0.6 },
  'qwen3.7-plus': { inputPerMillionUsd: 0.4, cachedInputPerMillionUsd: 0.1, outputPerMillionUsd: 1.2 },
  'qwen3.7-max': { inputPerMillionUsd: 1.2, cachedInputPerMillionUsd: 0.3, outputPerMillionUsd: 6.0 },
  'qwen3.6-flash': { inputPerMillionUsd: 0.1, cachedInputPerMillionUsd: 0.025, outputPerMillionUsd: 0.4 },
  auto: { inputPerMillionUsd: 0.4, cachedInputPerMillionUsd: 0.1, outputPerMillionUsd: 1.2 },
  'wan2.7-image-pro': { perImageUsd: 0.05, perRefImageUsd: 0.05 },
  'wan2.7-image': { perImageUsd: 0.03, perRefImageUsd: 0.03 },
  'qwen-image-3.0-pro': { perImageUsd: 0.04, perRefImageUsd: 0.04 },
  'qwen-audio-3.0-tts-plus': { charsPerMillionUsd: 15.0 },
  'qwen-audio-3.0-asr-flash': { audioTokensPerMillionUsd: 1.0 },
  'gemini-3.8-flash': {
    inputPerMillionUsd: 0.3,
    cachedInputPerMillionUsd: 0.075,
    outputPerMillionUsd: 2.5,
    audioTokensPerMillionUsd: 1.0,
  },
  'gemini-2.5-flash-preview-tts': {
    inputPerMillionUsd: 0.5,
    outputPerMillionUsd: 10.0,
    audioTokensPerMillionUsd: 10.0,
  },
  'gemini-3.1-flash-image': { perImageUsd: 0.039, perRefImageUsd: 0.039 },
  'gemini-2.5-flash-image': { perImageUsd: 0.039, perRefImageUsd: 0.039 },
  // AWS Bedrock Converse models
  'global.amazon.ergo-1.0': { inputPerMillionUsd: 1.0, cachedInputPerMillionUsd: 0.03, outputPerMillionUsd: 3.0 },
  'global.anthropic.claude-sonnet-4-5-20250929-v1:0': {
    inputPerMillionUsd: 3.0,
    cachedInputPerMillionUsd: 0.3,
    outputPerMillionUsd: 15.0,
  },
  'global.anthropic.claude-haiku-4-5-20251001-v1:0': {
    inputPerMillionUsd: 1.0,
    cachedInputPerMillionUsd: 0.1,
    outputPerMillionUsd: 5.0,
  },
  'global.anthropic.claude-sonnet-5-5': {
    inputPerMillionUsd: 2.0,
    cachedInputPerMillionUsd: 0.1,
    outputPerMillionUsd: 10.0,
  },
  'global.anthropic.claude-haiku-5-5': {
    inputPerMillionUsd: 0.1,
    cachedInputPerMillionUsd: 0.01,
    outputPerMillionUsd: 0.5,
  },
  // Black Forest Labs FLUX
  'flux-2-klein-9b': { perImageUsd: 0.015, perRefImageUsd: 0.002 },
  'flux-2-klein-4b': { perImageUsd: 0.014, perRefImageUsd: 0.001 },
  'flux-2-pro': { perImageUsd: 0.03, perRefImageUsd: 0.005 },
  // Recraft
  recraftv4_1_flash: { perImageUsd: 0.007 },
  recraftv4: { perImageUsd: 0.04 },
  recraftv4_pro: { perImageUsd: 0.08 },
  recraftv3: { perImageUsd: 0.04 },
  // Inworld TTS
  'inworld-tts-2-flash': { charsPerMillionUsd: 15.0 },
  'inworld-tts-2': { charsPerMillionUsd: 25.0 },
};

export function roundUsd(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value * 1_000_000) / 1_000_000;
}

export function pricingForModel(
  model: string,
  customPricing?: Record<string, ModelPricing>,
): ModelPricing | undefined {
  return customPricing?.[model] ?? DEFAULT_MODEL_PRICING[model];
}

export interface EstimateCostInput {
  model: string;
  inputTokens?: number;
  outputTokens?: number;
  cachedTokens?: number;
  thinkingTokens?: number;
  imageCount?: number;
  refImageCount?: number;
  audioTokens?: number;
  charCount?: number;
  routeAttempts?: UsageRouteAttempt[];
}

export function estimateCallCostUsd(
  input: EstimateCostInput,
  customPricing?: Record<string, ModelPricing>,
): number {
  const pricing = pricingForModel(input.model, customPricing);
  let total = 0;

  if (pricing) {
    const inputTokens = Math.max(0, input.inputTokens ?? 0);
    const cachedTokens = Math.min(inputTokens, Math.max(0, input.cachedTokens ?? 0));
    const uncachedInputTokens = Math.max(0, inputTokens - cachedTokens);
    const outputTokens = Math.max(0, input.outputTokens ?? 0);
    const thinkingTokens = Math.max(0, input.thinkingTokens ?? 0);

    total += (uncachedInputTokens / 1_000_000) * (pricing.inputPerMillionUsd ?? 0);
    total += (cachedTokens / 1_000_000) * (pricing.cachedInputPerMillionUsd ?? 0);
    total += (outputTokens / 1_000_000) * (pricing.outputPerMillionUsd ?? 0);
    total += (thinkingTokens / 1_000_000) * (pricing.thinkingPerMillionUsd ?? 0);
    total += Math.max(0, input.imageCount ?? 0) * (pricing.perImageUsd ?? 0);
    total += Math.max(0, input.refImageCount ?? 0) * (pricing.perRefImageUsd ?? 0);
    total += (Math.max(0, input.audioTokens ?? 0) / 1_000_000) * (pricing.audioTokensPerMillionUsd ?? 0);
    total += (Math.max(0, input.charCount ?? 0) / 1_000_000) * (pricing.charsPerMillionUsd ?? 0);
  }

  if (input.routeAttempts) {
    for (const attempt of input.routeAttempts) {
      if (attempt.estimatedCostUsd !== undefined) {
        total += Math.max(0, attempt.estimatedCostUsd);
      } else if (
        attempt.outcome === 'error' &&
        ((attempt.inputTokens ?? 0) > 0 || (attempt.outputTokens ?? 0) > 0)
      ) {
        total += estimateCallCostUsd(
          {
            model: attempt.model,
            inputTokens: attempt.inputTokens,
            outputTokens: attempt.outputTokens,
            cachedTokens: attempt.cachedTokens,
          },
          customPricing,
        );
      }
    }
  }

  return roundUsd(total);
}

export type CostTaskCategory = 'text' | 'image' | 'tts' | 'stt';

export interface ModelCostSummaryItem {
  model: string;
  provider: AiProvider | 'unknown';
  calls: number;
  errors: number;
  totalUsd: number;
  avgUsdPerCall: number;
  avgLatencyMs: number;
}

export interface CostSummary {
  totalUsd7d: number;
  totalUsd30d: number;
  totalUsdAllTime: number;
  uniqueBooks: number;
  avgUsdPerBook: number;
  byTask: Record<CostTaskCategory, number>;
  byModel: ModelCostSummaryItem[];
}

export interface LatencySummaryItem {
  task: AiTaskType;
  count: number;
  p50Ms: number;
  p95Ms: number;
  errorRate: number;
  failoverRate: number;
}

export interface FunnelSummary {
  sessionStarts: number;
  generationStarted: number;
  generationCompleted: number;
  readerCompleted: number;
  crashes: number;
}

function taskCategory(task: AiTaskType): CostTaskCategory {
  if (task === 'cover' || task === 'page_image' || task === 'spot_image') return 'image';
  if (task === 'tts') return 'tts';
  if (task === 'stt') return 'stt';
  return 'text';
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

export function summarizeAnalytics(
  usage: readonly UsageLogRecord[],
  events: readonly StoredTelemetryEvent[],
  now: Date,
  customPricing?: Record<string, ModelPricing>,
): {
  costSummary: CostSummary;
  latencySummary: LatencySummaryItem[];
  funnelSummary: FunnelSummary;
} {
  const nowMs = now.getTime();
  const ms7d = nowMs - 7 * 24 * 60 * 60 * 1000;
  const ms30d = nowMs - 30 * 24 * 60 * 60 * 1000;

  let totalUsd7d = 0;
  let totalUsd30d = 0;
  let totalUsdAllTime = 0;
  const uniqueBookIds = new Set<string>();
  const byTask: Record<CostTaskCategory, number> = { text: 0, image: 0, tts: 0, stt: 0 };

  const modelMap = new Map<
    string,
    {
      model: string;
      provider: AiProvider | 'unknown';
      calls: number;
      errors: number;
      totalUsd: number;
      totalDurationMs: number;
    }
  >();

  const taskMap = new Map<
    AiTaskType,
    { durations: number[]; errors: number; failovers: number }
  >();

  for (const record of usage) {
    const cost =
      record.estimatedCostUsd !== undefined
        ? record.estimatedCostUsd
        : estimateCallCostUsd(
            {
              model: record.model,
              inputTokens: record.inputTokens,
              outputTokens: record.outputTokens,
              cachedTokens: record.cachedTokens,
              imageCount: record.imageCount,
              charCount: record.charCount,
              routeAttempts: record.routeAttempts,
            },
            customPricing,
          );

    totalUsdAllTime += cost;
    const createdMs = Date.parse(record.createdAt);
    if (Number.isFinite(createdMs)) {
      if (createdMs >= ms7d && createdMs <= nowMs) totalUsd7d += cost;
      if (createdMs >= ms30d && createdMs <= nowMs) totalUsd30d += cost;
    }

    if (record.bookId) uniqueBookIds.add(record.bookId);
    const cat = taskCategory(record.task);
    byTask[cat] += cost;

    const modelEntry = modelMap.get(record.model) ?? {
      model: record.model,
      provider: record.provider ?? 'unknown',
      calls: 0,
      errors: 0,
      totalUsd: 0,
      totalDurationMs: 0,
    };
    modelEntry.calls += 1;
    if (record.status === 'error') modelEntry.errors += 1;
    modelEntry.totalUsd += cost;
    modelEntry.totalDurationMs += record.durationMs;
    if (modelEntry.provider === 'unknown' && record.provider) {
      modelEntry.provider = record.provider;
    }
    modelMap.set(record.model, modelEntry);

    const taskEntry = taskMap.get(record.task) ?? { durations: [], errors: 0, failovers: 0 };
    taskEntry.durations.push(record.durationMs);
    if (record.status === 'error') taskEntry.errors += 1;
    if ((record.routeAttempts?.length ?? 0) > 1) taskEntry.failovers += 1;
    taskMap.set(record.task, taskEntry);
  }

  const uniqueBooks = uniqueBookIds.size;
  const byModel: ModelCostSummaryItem[] = [...modelMap.values()]
    .map((entry) => ({
      model: entry.model,
      provider: entry.provider,
      calls: entry.calls,
      errors: entry.errors,
      totalUsd: roundUsd(entry.totalUsd),
      avgUsdPerCall: entry.calls > 0 ? roundUsd(entry.totalUsd / entry.calls) : 0,
      avgLatencyMs: entry.calls > 0 ? Math.round(entry.totalDurationMs / entry.calls) : 0,
    }))
    .sort((a, b) => b.totalUsd - a.totalUsd);

  const latencySummary: LatencySummaryItem[] = [...taskMap.entries()]
    .map(([task, entry]) => {
      const sorted = [...entry.durations].sort((a, b) => a - b);
      const count = sorted.length;
      return {
        task,
        count,
        p50Ms: percentile(sorted, 50),
        p95Ms: percentile(sorted, 95),
        errorRate: count > 0 ? Math.round((entry.errors / count) * 1000) / 1000 : 0,
        failoverRate: count > 0 ? Math.round((entry.failovers / count) * 1000) / 1000 : 0,
      };
    })
    .sort((a, b) => b.count - a.count);

  const funnelSummary: FunnelSummary = {
    sessionStarts: 0,
    generationStarted: 0,
    generationCompleted: 0,
    readerCompleted: 0,
    crashes: 0,
  };
  for (const ev of events) {
    if (ev.type === 'app.session_start') funnelSummary.sessionStarts += 1;
    else if (ev.type === 'generation.started') funnelSummary.generationStarted += 1;
    else if (ev.type === 'generation.completed') funnelSummary.generationCompleted += 1;
    else if (ev.type === 'reader.completed') funnelSummary.readerCompleted += 1;
    else if (ev.type === 'app.crash') funnelSummary.crashes += 1;
  }

  return {
    costSummary: {
      totalUsd7d: roundUsd(totalUsd7d),
      totalUsd30d: roundUsd(totalUsd30d),
      totalUsdAllTime: roundUsd(totalUsdAllTime),
      uniqueBooks,
      avgUsdPerBook: uniqueBooks > 0 ? roundUsd(totalUsdAllTime / uniqueBooks) : 0,
      byTask: {
        text: roundUsd(byTask.text),
        image: roundUsd(byTask.image),
        tts: roundUsd(byTask.tts),
        stt: roundUsd(byTask.stt),
      },
      byModel,
    },
    latencySummary,
    funnelSummary,
  };
}
