type Bands = Record<number, string>;
let index: Promise<Bands> | undefined;

async function loadIndex(): Promise<Bands> {
  const response = await fetch('/assets/places-1.1.67.json', { credentials: 'omit', mode: 'same-origin' });
  if (!response.ok) throw new Error('Brak bazy miejscowości');
  return (await response.json()).bands;
}

function degrees(value: unknown, ref: unknown, positive: string, negative: string, limit: number) {
  if (ref !== positive && ref !== negative) return;
  if (!Array.isArray(value) || value.length !== 3 ||
      !value.every(n => Number.isFinite(n) && n >= 0) || value[1] >= 60 || value[2] >= 60) return;
  const result = value[0] + value[1] / 60 + value[2] / 3600;
  if (result <= limit) return ref === negative ? -result : result;
}

export async function nearbyPlace(tags: Record<string, unknown>): Promise<string | undefined> {
  const lat = degrees(tags.GPSLatitude, tags.GPSLatitudeRef, 'N', 'S', 90);
  const lon = degrees(tags.GPSLongitude, tags.GPSLongitudeRef, 'E', 'W', 180);
  if (lat === undefined || lon === undefined || (!lat && !lon) || tags.GPSStatus === 'V') return;
  if (typeof tags.GPSHPositioningError === 'number' && tags.GPSHPositioningError > 500) return;

  try {
    const bands = await (index ??= loadIndex());
    const center = Math.floor(lat * 10);
    let best = Infinity, second = Infinity, name = '';
    const rad = Math.PI / 180;
    // Adjacent 0.1° latitude bands cover the entire search radius.
    for (let band = center - 1; band <= center + 1; band++) {
      if (!bands[band]) continue;
      for (const row of bands[band].split('\n')) {
        const [y, x, ...parts] = row.split(',');
        const other = Number(y) / 1000;
        const a = Math.sin((other - lat) * rad / 2) ** 2 +
          Math.cos(lat * rad) * Math.cos(other * rad) *
          Math.sin((Number(x) / 1000 - lon) * rad / 2) ** 2;
        const km = 12742 * Math.asin(Math.sqrt(a));
        if (km < best) {
          second = best;
          best = km;
          name = parts.join(',');
        } else if (km < second) {
          second = km;
        }
      }
    }
    if (name && best <= 5 && second - best >= (best < 0.3 ? 0.2 : 0.5)) return 'okolice ' + name;
  } catch {
    index = undefined; // Keep the date and allow a later photo to retry.
  }
}
