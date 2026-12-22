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
      URL.revokeObjectURL(oldest[1]);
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
  if (prepare) {
    if (prefill) URL.revokeObjectURL(prefill.url);
    prefill = { source, url };
  } else {
    remember(source, url);
  }
  return url;
}

export function clearPhotoCache() {
  history.forEach(function (url) { URL.revokeObjectURL(url); });
  history.clear();
  if (prefill) URL.revokeObjectURL(prefill.url);
  prefill = undefined;
}
