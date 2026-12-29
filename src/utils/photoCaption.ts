import { webpExif } from './webpExif';
import { nearbyPlace } from './nearbyPlace';
import type { PhotoItem } from '../types';

export type Caption = Pick<PhotoItem, 'takenDate' | 'location'>;

// Preserve the calendar day recorded by the camera, regardless of viewer timezone.
function originalDay(value: unknown): string | undefined {
  if (typeof value !== 'string') return;
  // IPTC IIM stores Date Created as YYYYMMDD, XMP uses ISO dates.
  const normalized = value.trim().replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
  const match = /^(\d{4})[:-](\d{2})[:-](\d{2})(?:[ T]|$)/.exec(normalized);
  if (!match) return;
  const [, year, month, day] = match;
  const iso = year + '-' + month + '-' + day;
  const date = new Date(iso);
  if (+year >= 1800 && Number.isFinite(date.getTime()) && date.toISOString().startsWith(iso)) return iso;
}

export async function readCaption(blob: Blob): Promise<Caption> {
  try {
    const { parse } = await import('exifr');
    const input = blob.type === 'image/webp' ? await webpExif(blob) : blob;
    if (!input) return {};
    const tags = await parse(input, {
      mergeOutput: false,
      gps: true, reviveValues: false, exif: { pick: ['DateTimeOriginal'] },
      iptc: { pick: ['City', 'DateCreated'] }, xmp: true,
    });
    const city = [tags?.photoshop?.City, tags?.iptc?.City]
      .find(value => typeof value === 'string' && value.trim() && value.length <= 100 && !/\d/.test(value));
    // Some writers put the original capture tag (0x9003) in IFD0.
    // Never substitute modification, digitization, upload or GPS fix dates.
    const takenDate = originalDay(tags?.exif?.DateTimeOriginal)
      || originalDay(tags?.ifd0?.[0x9003])
      || originalDay(tags?.photoshop?.DateCreated)
      || originalDay(tags?.iptc?.DateCreated);
    return {
      takenDate,
      location: city?.trim() || await nearbyPlace(tags?.gps || {}),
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
