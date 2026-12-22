interface Entry {
  promise: Promise<string>;
  objectURL?: string;
  timer?: number;
}

const entries = new Map<string, Entry>();
const maxEntries = 24;
const lifetime = 10 * 60 * 1000;

function discard(url: string, entry: Entry) {
  if (entries.get(url) !== entry) return;
  entries.delete(url);
  if (entry.timer !== undefined) window.clearTimeout(entry.timer);
  if (entry.objectURL) URL.revokeObjectURL(entry.objectURL);
}

export function cachedPhotoURL(url: string): Promise<string> {
  const cached = entries.get(url);
  if (cached) {
    entries.delete(url);
    entries.set(url, cached);
    return cached.promise;
  }

  const entry: Entry = {
    promise: fetch(url, { credentials: 'omit', cache: 'default' })
      .then(function (response) {
        if (!response.ok) throw new Error('Zdjęcie jest niedostępne.');
        return response.blob();
      })
      .then(function (blob) {
        if (entries.get(url) !== entry) return url;
        entry.objectURL = URL.createObjectURL(blob);
        entry.timer = window.setTimeout(function () { discard(url, entry); }, lifetime);
        return entry.objectURL;
      })
      .catch(function () {
        discard(url, entry);
        return url;
      }),
  };
  entries.set(url, entry);
  while (entries.size > maxEntries) {
    const oldest = entries.entries().next().value;
    if (oldest) discard(oldest[0], oldest[1]);
  }
  return entry.promise;
}

export function clearPhotoCache() {
  entries.forEach(function (entry, url) { discard(url, entry); });
}
