import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useAqi } from '../../src/hooks/useAqi.js';
import { useNow } from '../../src/hooks/useNow.js';
import { getDeviceId, uid } from '../../src/lib/storage.js';
import { json, makeAqi, mockFetch } from './fixtures.js';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('useNow only ticks when asked to (no needless re-renders)', () => {
  beforeEach(() => vi.useFakeTimers({ now: new Date('2026-11-24T08:00:00Z') }));

  it('creates no timer while disabled and does not re-render', async () => {
    let renders = 0;
    renderHook(() => {
      renders += 1;
      return useNow(1000, false);
    });
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(vi.getTimerCount()).toBe(0);
    expect(renders).toBe(1);
  });

  it('starts ticking (and refreshes the time immediately) when enabled, and stops when disabled again', async () => {
    const { result, rerender } = renderHook(({ enabled }) => useNow(1000, enabled), {
      initialProps: { enabled: false },
    });
    const start = result.current;
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(result.current).toBe(start);
    rerender({ enabled: true });
    expect(result.current - start).toBe(5000); // caught up immediately
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(result.current - start).toBe(7000);
    rerender({ enabled: false });
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('useAqi keeps the clock off unless a live reading exists', () => {
  beforeEach(() => vi.useFakeTimers({ now: new Date('2026-11-24T08:00:00Z') }));

  it('no timers at all before data is loaded', () => {
    mockFetch({ '/api/aqi': makeAqi() });
    renderHook(() => useAqi());
    expect(vi.getTimerCount()).toBe(0);
  });

  it('live data: one auto-refresh timer plus the 1-minute clock; demo data: neither', async () => {
    mockFetch({ '/api/aqi': json(makeAqi()) });
    const live = renderHook(() => useAqi());
    await act(() => live.result.current.load());
    expect(vi.getTimerCount()).toBe(2);
    live.unmount();
    expect(vi.getTimerCount()).toBe(0);

    mockFetch({ '/api/aqi': json(makeAqi({ demo: true })) });
    const demo = renderHook(() => useAqi());
    await act(() => demo.result.current.load('X', true));
    expect(vi.getTimerCount()).toBe(0);
  });

  it('staleness still advances with the clock for live data', async () => {
    mockFetch({ '/api/aqi': makeAqi({ fetchedAt: '2026-11-24T08:00:00.000Z' }) });
    const { result } = renderHook(() => useAqi({ refreshIntervalMs: 0 }));
    await act(() => result.current.load());
    expect(result.current.isStale).toBe(false);
    await act(() => vi.advanceTimersByTimeAsync(31 * 60_000));
    expect(result.current.isStale).toBe(true);
  });
});

describe('device ID generation', () => {
  const V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

  it('is a valid random version-4 UUID using the native generator when available', () => {
    expect(uid()).toMatch(V4);
    expect(new Set(Array.from({ length: 200 }, uid)).size).toBe(200);
  });

  it('is STILL a cryptographically random v4 UUID when crypto.randomUUID is unavailable (insecure contexts)', () => {
    const nativeRandomValues = globalThis.crypto.getRandomValues.bind(globalThis.crypto); // captured BEFORE stubbing
    const getRandomValues = vi.fn((bytes) => nativeRandomValues(bytes));
    vi.stubGlobal('crypto', { getRandomValues });
    const ids = Array.from({ length: 200 }, uid);
    expect(getRandomValues).toHaveBeenCalledTimes(200);
    expect(ids.every((id) => V4.test(id))).toBe(true);
    expect(new Set(ids).size).toBe(200);
  });

  it('sets the version and variant bits correctly even for extreme random bytes', () => {
    for (const fill of [0x00, 0xff]) {
      vi.stubGlobal('crypto', { getRandomValues: (bytes) => bytes.fill(fill) });
      expect(uid()).toMatch(V4);
    }
  });

  it('still produces a well-formed ID on browsers with no Web Crypto at all', () => {
    vi.stubGlobal('crypto', undefined);
    expect(uid()).toMatch(V4);
  });

  it('the stored device ID is a UUID the server will accept, and is reused', () => {
    const id = getDeviceId();
    expect(id).toMatch(V4);
    expect(getDeviceId()).toBe(id);
  });
});
