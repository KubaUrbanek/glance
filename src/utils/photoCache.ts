import { readCaption, type Caption } from './photoCaption';

// The same blob backs both the visible image and its lazy, in-memory caption.
const entries = new Map<string, { blob: Blob; caption?: Promise<Caption> }>();

export function photoCaption(url: string) {
  const entry = entries.get(url);
  if (!entry) return Promise.resolve<Caption>({});
  return entry.caption ??= readCaption(entry.blob);
}

function release(url: string) {
  entries.delete(url);
  URL.revokeObjectURL(url);
}

const history = new Map<string, string>();
// The visible QNAP frame has one image. Retain up to five earlier images.
const maxShown = 6;
let prefill: { source: string; url: string } | undefined;

export function findCachedPhoto(source: string): string | undefined {
  return history.get(source) || (prefill?.source === source ? prefill.url : undefined);
}

function remember(source: string, url: string) {
  history.delete(source);
  history.set(source, url);
  while (history.size > maxShown) {
    const oldest = history.entries().next().value;
    if (oldest) {
      history.delete(oldest[0]);
      release(oldest[1]);
    }
  }
}

export async function loadPhoto(source: string, signal: AbortSignal, prepare = false): Promise<string> {
  const existing = findCachedPhoto(source);
  if (existing) {
    if (!prepare) {
      if (prefill?.source === source) prefill = undefined;
      remember(source, existing);
    }
    return existing;
  }

  const response = await fetch(source, { credentials: 'omit', cache: 'no-store', signal });
  if (!response.ok) throw new Error('Zdjęcie jest niedostępne.');
  const blob = await response.blob();
  if (signal.aborted || document.hidden) throw new DOMException('Przerwano pobieranie', 'AbortError');
  const current = findCachedPhoto(source);
  if (current) return current;

  const url = URL.createObjectURL(blob);
  entries.set(url, { blob });
  if (prepare) {
    if (prefill) release(prefill.url);
    prefill = { source, url };
  } else {
    remember(source, url);
  }
  return url;
}

export function clearPhotoCache() {
  history.forEach(function (url) { release(url); });
  history.clear();
  if (prefill) release(prefill.url);
  prefill = undefined;
}
