import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  createFamilyMember,
  deleteFamilyMember,
  errorMessage,
  fetchAirQuality,
  getFamily,
  sendChat,
} from '../../src/lib/api.js';
import { getDeviceId, loadFamily, saveFamily, uid } from '../../src/lib/storage.js';
import { json } from './fixtures.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('api client', () => {
  it('encodes the city and adds the demo flag', async () => {
    const f = vi.fn(async () => json({ ok: 1 }));
    vi.stubGlobal('fetch', f);
    await fetchAirQuality('New Delhi & co', { demo: true });
    expect(f.mock.calls[0][0]).toBe('/api/aqi?city=New%20Delhi%20%26%20co&demo=1');
  });

  it('throws ApiError with the server body on non-2xx', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json({ error: 'Nope', canDemo: true }, 502)),
    );
    const err = await fetchAirQuality('x').catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(502);
    expect(err.body.canDemo).toBe(true);
    expect(errorMessage(err)).toBe('Nope');
  });

  it('sends JSON for POST/DELETE helpers, with the device ID in a header', async () => {
    const f = vi.fn(async () => json({}));
    vi.stubGlobal('fetch', f);
    await sendChat({ message: 'hi' });
    await createFamilyMember('dev', { name: 'n', type: 'child' });
    await deleteFamilyMember('id 1', 'dev');
    await getFamily('dev');
    expect(f.mock.calls[0][1]).toMatchObject({ method: 'POST', body: '{"message":"hi"}' });
    expect(f.mock.calls[0][1].headers).toEqual({ 'Content-Type': 'application/json' });
    expect(f.mock.calls[1][1].headers).toEqual({
      'Content-Type': 'application/json',
      'X-Device-Id': 'dev',
    });
    expect(f.mock.calls[2][0]).toBe('/api/family/id%201');
    expect(f.mock.calls[2][1]).toMatchObject({
      method: 'DELETE',
      headers: { 'X-Device-Id': 'dev' },
    });
    expect(f.mock.calls[3][0]).toBe('/api/family');
  });

  it('tolerates a non-JSON error body', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: false,
        status: 500,
        json: async () => {
          throw new Error('x');
        },
      })),
    );
    expect((await fetchAirQuality('x').catch((e) => e)).message).toBe('Request failed');
  });

  it('cancels an in-flight request when the caller aborts (without AbortSignal.any)', async () => {
    const original = AbortSignal.any;
    AbortSignal.any = undefined;
    try {
      let seen;
      let release;
      vi.stubGlobal(
        'fetch',
        vi.fn((_url, init) => {
          seen = init.signal;
          return new Promise((resolve) => {
            release = () => resolve(json({}));
          });
        }),
      );
      const controller = new AbortController();
      const pending = fetchAirQuality('x', { signal: controller.signal });
      expect(seen.aborted).toBe(false);
      controller.abort();
      expect(seen.aborted).toBe(true);
      release();
      await pending;
    } finally {
      AbortSignal.any = original;
    }
  });

  it('detaches from the caller\u2019s signal once the request has finished', async () => {
    let seen;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url, init) => {
        seen = init.signal;
        return json({});
      }),
    );
    const controller = new AbortController();
    await fetchAirQuality('x', { signal: controller.signal });
    controller.abort();
    expect(seen.aborted).toBe(false); // a completed request is no longer affected (and holds no listener)
  });

  it('still works when AbortSignal.timeout is unavailable (older browsers)', async () => {
    const original = AbortSignal.timeout;
    AbortSignal.timeout = undefined;
    try {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => json({ ok: true })),
      );
      expect(await fetchAirQuality('x')).toEqual({ ok: true });
    } finally {
      AbortSignal.timeout = original;
    }
  });

  it('maps network errors and timeouts to friendly messages', () => {
    expect(errorMessage(new TypeError('Failed to fetch'))).toMatch(/Cannot reach the server/);
    expect(errorMessage(Object.assign(new Error('t'), { name: 'TimeoutError' }))).toMatch(
      /too long/,
    );
  });
});

describe('storage', () => {
  it('creates and reuses a device id', () => {
    const first = getDeviceId();
    expect(first).toMatch(/\S{10,}/);
    expect(getDeviceId()).toBe(first);
    expect(uid()).not.toBe(uid());
  });
  it('round-trips family profiles and survives corrupt data', () => {
    saveFamily([{ id: '1', name: 'Mia', type: 'child' }]);
    expect(loadFamily()).toEqual([{ id: '1', name: 'Mia', type: 'child' }]);
    localStorage.setItem('aerosage_family', '{not json');
    expect(loadFamily()).toEqual([]);
    localStorage.setItem('aerosage_family', '{"a":1}');
    expect(loadFamily()).toEqual([]);
  });
  it('works when localStorage throws (private mode)', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('denied');
    });
    expect(getDeviceId()).toBeTruthy();
    expect(loadFamily()).toEqual([]);
    expect(() => saveFamily([])).not.toThrow();
  });
  it('uid falls back when crypto.randomUUID is missing', () => {
    vi.stubGlobal('crypto', {});
    expect(uid()).toMatch(/-/);
  });
});
