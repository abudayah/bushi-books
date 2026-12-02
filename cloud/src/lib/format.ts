const DATE_FORMAT = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'UTC',
  hour12: false,
});

export function formatDateTime(iso?: string | null): string {
  if (!iso) return '—';
  const timestamp = Date.parse(iso);
  if (!Number.isFinite(timestamp)) return '—';
  return `${DATE_FORMAT.format(new Date(timestamp))} UTC`;
}

export function formatNumber(value: number | undefined | null): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return value.toLocaleString('en-US');
}

export function formatDuration(ms: number | undefined): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return '—';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(ms < 10000 ? 2 : 1)} s`;
}

export function formatTokens(input: number, output: number, cached: number): string {
  return `${formatNumber(input)} in · ${formatNumber(output)} out · ${formatNumber(cached)} cached`;
}

export function quotaPercent(used: number, limit: number): number {
  if (limit <= 0) return used > 0 ? 100 : 0;
  return Math.min(100, Math.round((used / limit) * 100));
}

export function quotaStatus(used: number, limit: number): 'in-progress' | 'success' | 'error' {
  const percent = quotaPercent(used, limit);
  if (percent >= 100) return 'error';
  if (percent > 0) return 'in-progress';
  return 'success';
}

export function relativeTime(iso?: string | null): string {
  if (!iso) return 'Never';
  const timestamp = Date.parse(iso);
  if (!Number.isFinite(timestamp)) return 'Never';
  const seconds = Math.round((Date.now() - timestamp) / 1000);
  if (seconds < 60) return 'Just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days} d ago`;
  return formatDateTime(iso);
}

const SLOT_LABELS: Record<string, string> = {
  outline: 'Outline',
  story: 'Story',
  cover: 'Cover image',
  pageImage: 'Page image',
  pageSpotImage: 'Page spot image',
  tts: 'Read aloud (TTS)',
  stt: 'Voice input (STT)',
  skillCompile: 'Skill compile',
  page_image: 'Page image',
  spot_image: 'Page spot image',
  skill_compile: 'Skill compile',
  explain: 'Explain',
  safety: 'Safety review',
};

export function slotLabel(slot: string): string {
  return SLOT_LABELS[slot] ?? slot;
}

export function ageBandLabel(band: string): string {
  switch (band) {
    case 'toddler':
      return '1–4';
    case 'early':
      return '5–8';
    case 'middle':
      return '9–11';
    case 'older':
      return '12+';
    default:
      return band;
  }
}

export function languageLabel(language: string): string {
  return language === 'ar' ? 'Arabic' : 'English';
}