const FALLBACK_PALETTE = ['#A855F7', '#F5C451', '#6D28D9', '#F472B6', '#34D399'];

function pick(palette: string[], index: number): string {
  const list = palette.length > 0 ? palette : FALLBACK_PALETTE;
  return list[index % list.length];
}

function hashSeed(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

export interface PlaceholderOptions {
  seed: string;
  title: string;
  label: string;
  palette?: string[];
  isCover?: boolean;
}

/**
 * Colourful offline stand-in used ONLY when no image API is reachable.
 * It is always labelled as a placeholder so it can never pass for AI art.
 */
export function placeholderSvg(options: PlaceholderOptions): string {
  const palette = options.palette && options.palette.length > 0 ? options.palette : FALLBACK_PALETTE;
  const rand = hashSeed(options.seed);
  const skyA = pick(palette, rand % palette.length);
  const skyB = pick(palette, (rand + 2) % palette.length);
  const hillA = pick(palette, (rand + 1) % palette.length);
  const hillB = pick(palette, (rand + 3) % palette.length);
  const stars = Array.from({ length: 26 }, (_, i) => {
    const x = ((rand >> (i % 12)) * (i + 7)) % 1024;
    const y = ((rand >> ((i + 3) % 12)) * (i + 11)) % 620;
    const r = 2 + ((i * 5 + rand) % 5);
    const fill = i % 3 === 0 ? '#F5C451' : '#FFFFFF';
    return `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" opacity="${0.35 + (i % 5) * 0.12}"/>`;
  }).join('');
  const safeTitle = escapeXml(options.title.slice(0, 60));
  const safeLabel = escapeXml(options.label);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024" role="img" aria-label="${safeLabel}">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0.4" y2="1">
      <stop offset="0" stop-color="${skyA}"/>
      <stop offset="1" stop-color="${skyB}"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.5" cy="0.62" r="0.5">
      <stop offset="0" stop-color="#FFF6D8" stop-opacity="0.95"/>
      <stop offset="1" stop-color="#F5C451" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="hillA" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${hillA}"/><stop offset="1" stop-color="#140B24"/>
    </linearGradient>
  </defs>
  <rect width="1024" height="1024" fill="#140B24"/>
  <rect width="1024" height="1024" fill="url(#sky)" opacity="0.85"/>
  ${stars}
  <circle cx="512" cy="640" r="330" fill="url(#glow)"/>
  <path d="M0 780 Q 256 660 512 760 T 1024 720 L1024 1024 L0 1024 Z" fill="url(#hillA)" opacity="0.95"/>
  <path d="M0 880 Q 320 800 640 880 T 1024 850 L1024 1024 L0 1024 Z" fill="${hillB}" opacity="0.75"/>
  <g transform="translate(512 660)">
    <path d="M-210 40 L-210 -70 Q -105 -120 0 -70 L0 40 Q -105 -10 -210 40 Z" fill="#FFF8E7" stroke="#F5C451" stroke-width="7"/>
    <path d="M210 40 L210 -70 Q 105 -120 0 -70 L0 40 Q 105 -10 210 40 Z" fill="#FFFDF5" stroke="#F5C451" stroke-width="7"/>
    <path d="M-210 40 Q -105 -10 0 40 Q 105 -10 210 40 L210 62 Q 105 12 0 62 Q -105 12 -210 62 Z" fill="#A855F7"/>
    <g stroke="#C4B5FD" stroke-width="6" stroke-linecap="round" opacity="0.8">
      <path d="M-170 -40 L-40 -18"/><path d="M-170 -10 L-40 12"/><path d="M40 -18 L170 -40"/><path d="M40 12 L170 -10"/>
    </g>
  </g>
  <g fill="#F5C451">
    <path d="M512 250 l16 44 44 16 -44 16 -16 44 -16 -44 -44 -16 44 -16 z" opacity="0.95"/>
    <path d="M300 330 l10 26 26 10 -26 10 -10 26 -10 -26 -26 -10 26 -10 z" opacity="0.8"/>
    <path d="M740 300 l10 26 26 10 -26 10 -10 26 -10 -26 -26 -10 26 -10 z" opacity="0.8"/>
  </g>
  <text x="512" y="${options.isCover ? 190 : 170}" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-size="${options.isCover ? 62 : 46}" fill="#FFF8E7" opacity="0.96">${safeTitle}</text>
  <rect x="112" y="932" width="800" height="58" rx="29" fill="#140B24" opacity="0.72"/>
  <text x="512" y="970" text-anchor="middle" font-family="Helvetica, Arial, sans-serif" font-size="26" fill="#F5C451">${safeLabel}</text>
</svg>`;
}

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}