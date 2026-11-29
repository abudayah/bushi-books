/** Chromium rejects large media data: URLs with "Media load rejected by URL safety check", so play via a blob. */
export function audioDataUrlToBlobUrl(dataUrl: string): string {
  const comma = dataUrl.indexOf(',');
  if (!dataUrl.startsWith('data:') || comma < 0) {
    throw new Error('Unsupported preview audio format.');
  }
  const mimeType = dataUrl.slice(5, comma).split(';')[0] || 'audio/wav';
  const bytes = Uint8Array.from(atob(dataUrl.slice(comma + 1)), (char) => char.charCodeAt(0));
  return URL.createObjectURL(new Blob([bytes], { type: mimeType }));
}