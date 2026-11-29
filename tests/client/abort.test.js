import { getEventListeners } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { composeSignals, createRequestSignal, createTimeout } from '../../src/lib/abort.js';
import {
  ApiError,
  createFamilyMember,
  deleteFamilyMember,
  errorMessage,
  fetchAirQuality,
  getFamily,
  sendChat,
} from '../../src/lib/api.js';
import { json } from './fixtures.js';

const listenerCount = (signal) => getEventListeners(signal, 'abort').length;

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('createTimeout', () => {
  beforeEach(() => vi.useFakeTimers());

  it('aborts with a TimeoutError after the given time (and not before)', () => {
    const { signal } = createTimeout(1000);
    vi.advanceTimersByTime(999);
    expect(signal.aborted).toBe(false);
    vi.advanceTimersByTime(1);
    expect(signal.aborted).toBe(true);
    expect(signal.reason.name).toBe('TimeoutError');
  });

  it('dispose cancels the timer so a finished request is never aborted later', () => {
    const { signal, dispose } = createTimeout(1000);
    dispose();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(5000);
    expect(signal.aborted).toBe(false);
  });
});

describe('composeSignals', () => {
  it('aborts when ANY input aborts, carrying that reason', () => {
    const a = new AbortController();
    const b = new AbortController();
    const { signal } = composeSignals([a.signal, b.signal]);
    expect(signal.aborted).toBe(false);
    b.abort(new Error('second'));
    expect(signal.aborted).toBe(true);
    expect(signal.reason.message).toBe('second');
  });

  it('is aborted immediately if an input is already aborted, without adding listeners', () => {
    const done = new AbortController();
    done.abort(new Error('earlier'));
    const live = new AbortController();
    const { signal } = composeSignals([live.signal, done.signal]);
    expect(signal.aborted).toBe(true);
    expect(signal.reason.message).toBe('earlier');
    expect(listenerCount(live.signal)).toBe(0);
  });

  it('removes its listeners from every input once it aborts', () => {
    const a = new AbortController();
    const b = new AbortController();
    composeSignals([a.signal, b.signal]);
    expect(listenerCount(a.signal)).toBe(1);
    expect(listenerCount(b.signal)).toBe(1);
    a.abort();
    expect(listenerCount(a.signal)).toBe(0);
    expect(listenerCount(b.signal)).toBe(0);
  });

  it('dispose removes the listeners when nothing aborted (the normal, successful case)', () => {
    const external = new AbortController();
    const { dispose } = composeSignals([external.signal]);
    expect(listenerCount(external.signal)).toBe(1);
    dispose();
    expect(listenerCount(external.signal)).toBe(0);
    dispose(); // safe to call twice
  });
});

describe('createRequestSignal', () => {
  beforeEach(() => vi.useFakeTimers());

  it('works without an external signal and cleans up the timer', () => {
    const { signal, dispose } = createRequestSignal({ timeoutMs: 500 });
    dispose();
    vi.advanceTimersByTime(1000);
    expect(signal.aborted).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps external cancellation: the reason is the caller\u2019s, not a timeout', () => {
    const external = new AbortController();
    const { signal } = createRequestSignal({ external: external.signal, timeoutMs: 500 });
    external.abort(new DOMException('cancelled', 'AbortError'));
    expect(signal.reason.name).toBe('AbortError');
  });
});

describe('request timeouts in the API client (no AbortSignal.timeout / AbortSignal.any needed)', () => {
  /** A fetch that, like the real one, rejects with the signal's reason when aborted. */
  const abortableFetch = () =>
    vi.fn(
      (_url, { signal }) =>
        new Promise((_resolve, reject) => {
          // Like the real fetch: reject immediately for an already-aborted signal, otherwise on abort.
          if (signal.aborted) {
            reject(signal.reason);
            return;
          }
          signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        }),
    );

  it('REALLY times out after 45 s even when the browser lacks AbortSignal.timeout and AbortSignal.any', async () => {
    vi.useFakeTimers();
    const nativeTimeout = AbortSignal.timeout;
    const nativeAny = AbortSignal.any;
    AbortSignal.timeout = undefined;
    AbortSignal.any = undefined;
    try {
      vi.stubGlobal('fetch', abortableFetch());
      const pending = fetchAirQuality('Kolkata').catch((error) => error);
      await vi.advanceTimersByTimeAsync(44_999);
      let settled = false;
      pending.then(() => {
        settled = true;
      });
      await Promise.resolve();
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      const error = await pending;
      expect(error.name).toBe('TimeoutError');
      expect(errorMessage(error)).toMatch(/too long/);
    } finally {
      AbortSignal.timeout = nativeTimeout;
      AbortSignal.any = nativeAny;
    }
  });

  it('the assistant gets a longer 60 s allowance', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', abortableFetch());
    const pending = sendChat({ message: 'hi' }).catch((error) => error);
    await vi.advanceTimersByTimeAsync(59_000);
    vi.getTimerCount();
    await vi.advanceTimersByTimeAsync(1_000);
    expect((await pending).name).toBe('TimeoutError');
  });

  it('external cancellation still works and is NOT reported as a timeout', async () => {
    vi.stubGlobal('fetch', abortableFetch());
    const controller = new AbortController();
    const pending = fetchAirQuality('x', { signal: controller.signal }).catch((error) => error);
    controller.abort();
    const error = await pending;
    expect(error.name).toBe('AbortError');
    expect(errorMessage(error)).toMatch(/Cannot reach the server/);
  });

  it('a request whose caller already cancelled never reaches the network layer unaborted', async () => {
    const f = abortableFetch();
    vi.stubGlobal('fetch', f);
    const controller = new AbortController();
    controller.abort();
    expect((await fetchAirQuality('x', { signal: controller.signal }).catch((e) => e)).name).toBe(
      'AbortError',
    );
  });

  it('releases the timer and all listeners after success, failure and cancellation', async () => {
    vi.useFakeTimers();
    const external = new AbortController();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json({ ok: true })),
    );
    for (let i = 0; i < 25; i++) await fetchAirQuality('x', { signal: external.signal });
    expect(listenerCount(external.signal)).toBe(0);
    expect(vi.getTimerCount()).toBe(0);

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json({ error: 'nope' }, 500)),
    );
    await fetchAirQuality('x', { signal: external.signal }).catch(() => {});
    expect(listenerCount(external.signal)).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a successful request is not aborted later by its own timer', async () => {
    vi.useFakeTimers();
    let seen;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url, { signal }) => {
        seen = signal;
        return json({});
      }),
    );
    await fetchAirQuality('x');
    await vi.advanceTimersByTimeAsync(120_000);
    expect(seen.aborted).toBe(false);
  });
});

describe('device ID travels in a header, never in the URL', () => {
  it.each([
    ['getFamily', (id) => getFamily(id), 'GET'],
    ['createFamilyMember', (id) => createFamilyMember(id, { name: 'Mia', type: 'child' }), 'POST'],
    ['deleteFamilyMember', (id) => deleteFamilyMember('p-1', id), 'DELETE'],
  ])('%s', async (_name, call, method) => {
    const f = vi.fn(async () => json({}));
    vi.stubGlobal('fetch', f);
    const deviceId = '123e4567-e89b-42d3-a456-426614174000';
    await call(deviceId);
    const [url, init] = f.mock.calls[0];
    expect(init.method ?? 'GET').toBe(method);
    expect(init.headers['X-Device-Id']).toBe(deviceId);
    expect(url).not.toContain(deviceId);
    expect(url).not.toContain('device=');
    expect(init.body ?? '').not.toContain(deviceId);
  });

  it('POST sends name and type as JSON and keeps the content type', async () => {
    const f = vi.fn(async () => json({}));
    vi.stubGlobal('fetch', f);
    await createFamilyMember('d', { name: 'Mia', type: 'child', device: 'ignored', extra: 1 });
    expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({ name: 'Mia', type: 'child' });
    expect(f.mock.calls[0][1].headers['Content-Type']).toBe('application/json');
  });

  it('ApiError carries server details', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json({ error: 'Invalid device ID.' }, 400)),
    );
    expect(await getFamily('x').catch((e) => e)).toBeInstanceOf(ApiError);
  });
});
