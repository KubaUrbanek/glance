import { createRequire } from 'node:module';
import type { Plugin } from 'vite';

// One global asset. A regional filename would disclose information about the photo.
export function photoPlaces(): Plugin {
  const fileName = 'assets/places-1.1.67.json';
  function generate() {
    const cities: typeof import('cities.json') = createRequire(import.meta.url)('cities.json');
    const bands: Record<number, string[]> = {};
    for (const { lat, lng, name, country } of cities) {
      const y = Math.round(Number(lat) * 1000);
      const x = Math.round(Number(lng) * 1000);
      (bands[Math.floor(y / 100)] ??= []).push(y + ',' + x + ',' + (country === 'PL' && name === 'Warsaw' ? 'Warszawa' : name));
    }
    // Keep unused latitude bands as strings to avoid allocating 170k objects on phones.
    return JSON.stringify({
      credit: 'GeoNames https://www.geonames.org/ via https://github.com/lutangar/cities.json 1.1.67, CC BY 4.0 https://creativecommons.org/licenses/by/4.0/ — selected fields, Polish capital name localized, rounded coordinates, grouped by latitude.',
      bands: Object.fromEntries(Object.entries(bands).map(([key, rows]) => [key, rows.join('\n')])),
    });
  }
  return {
    name: 'photo-places',
    generateBundle(options) {
      if (options.format === 'es') this.emitFile({ type: 'asset', fileName, source: generate() });
    },
    configureServer(server) {
      server.middlewares.use('/' + fileName, (_, res) => {
        res.setHeader('Content-Type', 'application/json');
        res.end(generate());
      });
    },
  };
}
