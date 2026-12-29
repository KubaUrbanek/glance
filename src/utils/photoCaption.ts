import { nearbyPlace } from './nearbyPlace';
import type { PhotoItem } from '../types';

export type Caption = Pick<PhotoItem, 'takenDate' | 'location'>;

// Preserve the calendar day recorded by the camera, regardless of viewer timezone.
function originalDay(value: unknown): string | undefined {
  if (typeof value !== 'string') return;
  const match = /^(\d{4})[:-](\d{2})[:-](\d{2})(?:[ T]|$)/.exec(value);
  if (!match) return;
  const [, year, month, day] = match;
  const iso = year + '-' + month + '-' + day;
  const date = new Date(iso);
  if (+year >= 1800 && Number.isFinite(date.getTime()) && date.toISOString().startsWith(iso)) return iso;
}

export async function readCaption(blob: Blob): Promise<Caption> {
  try {
    const { parse } = await import('exifr');
    const tags = await parse(blob, {
      gps: true, reviveValues: false, exif: { pick: ['DateTimeOriginal'] },
      iptc: { pick: ['City'] }, xmp: true,
    });
    const city = typeof tags?.City === 'string' ? tags.City.trim() : '';
    return {
      takenDate: originalDay(tags?.DateTimeOriginal),
      location: city && city.length <= 100 && !/\d/.test(city)
        ? city
        : await nearbyPlace(tags || {}),
    };
  } catch {
    return {};
  }
}

export function formatPhotoDate(item: PhotoItem): string {
  const date = item.takenDate ? new Date(item.takenDate) : new Date(item.takenAt || NaN);
  if (!Number.isFinite(date.getTime())) return '';
  return date.toLocaleDateString('pl-PL', {
    day: 'numeric', month: 'long', year: 'numeric',
    timeZone: item.takenDate && item.takenDate.includes('-') ? 'UTC' : undefined,
  });
}
