// Run with node --experimental-strip-types --test scripts/nearbyPlace.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nearbyPlace } from '../src/utils/nearbyPlace.ts';

test('only usable GPS loads one global index, and ambiguous or remote points stay unnamed', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({
    bands: { 500: '50000,10000,Testowo\n50000,10040,Drugie' },
  }));
  const point = {
    GPSLatitude: [50, 0, 0], GPSLatitudeRef: 'N',
    GPSLongitude: [10, 0, 0], GPSLongitudeRef: 'E',
  };
  assert.equal(await nearbyPlace({}), undefined);
  assert.equal(await nearbyPlace({ ...point, GPSLatitudeRef: '' }), undefined);
  assert.equal(await nearbyPlace({ ...point, GPSHPositioningError: 900 }), undefined);
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(await nearbyPlace(point), 'okolice Testowo');
  assert.equal(await nearbyPlace({ ...point, GPSLongitude: [10, 1, 12] }), undefined);
  assert.equal(await nearbyPlace({ ...point, GPSLatitude: [50, 4, 0] }), undefined);
  assert.equal(await nearbyPlace({ ...point, GPSLongitudeRef: 'W' }), undefined);
  assert.equal(fetch.mock.callCount(), 1);
  assert.deepEqual(fetch.mock.calls[0].arguments, [
    '/assets/places-1.1.67.json', { credentials: 'omit', mode: 'same-origin' },
  ]);
});
