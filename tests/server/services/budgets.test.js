// The stated time budgets must be TRUE caps. These tests run the real clients with a fake clock and
// record the timeout each attempt is actually given, so the cap is proven on the real code path.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RETRY_POLICIES, TIMEOUTS_MS } from '../../../server/constants.js';
import { createGeminiClient } from '../../../server/services/gemini.js';
import { createOpenMeteoClient } from '../../../server/services/openMeteo.js';
import { withRetry } from '../../../server/utils/retry.js';
import {
  jsonResponse,
  silentLogger,
  startApp,
  routeFetch,
  geocodeOk,
  airResponse,
} from '../helpers.js';

afterEach(() => vi.restoreAllMocks());

/** Fake clock + a provider that always takes exactly as long as the timeout it was given, then times out. */
function slowProvider() {
  const clock = { ms: 0 };
  const timeouts = [];
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
    timeouts.push(ms);
    return new AbortController().signal;
  });
  const fetchImpl = vi.fn(async () => {
    clock.ms += timeouts.at(-1); // the attempt runs until its own timeout fires
    throw Object.assign(new Error('timed out'), { name: 'TimeoutError' });
  });
  const sleep = async (ms) => {
    clock.ms += ms;
  };
  return { clock, timeouts, fetchImpl, sleep, now: () => clock.ms };
}

describe('Gemini: the 40 s total budget is a hard cap', () => {
  it('shrinks the last attempt to what is left instead of overshooting (was 46.5 s)', async () => {
    const { clock, timeouts, fetchImpl, sleep, now } = slowProvider();
    const gemini = createGeminiClient({
      fetchImpl,
      apiKey: 'k',
      model: 'm',
      logger: silentLogger(),
      sleep,
      now,
      random: () => 0,
    });
    const outcome = await gemini.generate({ systemInstruction: 's', contents: [] });
    expect(outcome).toMatchObject({ ok: false, reason: 'timeout' });
    expect(timeouts).toEqual([15000, 15000, 8500]); // 15 + 0.5 wait + 15 + 1 wait + 8.5 = 40
    expect(clock.ms).toBeLessThanOrEqual(TIMEOUTS_MS.geminiTotalBudget);
    expect(clock.ms).toBe(40000);
  });

  it('skips a pointless final attempt when less than a second would remain', async () => {
    const { clock, timeouts, fetchImpl, sleep, now } = slowProvider();
    const gemini = createGeminiClient({
      fetchImpl,
      apiKey: 'k',
      model: 'm',
      logger: silentLogger(),
      sleep,
      now,
      random: () => 0,
      budgetMs: 31_000,
    });
    await gemini.generate({ systemInstruction: 's', contents: [] });
    expect(timeouts).toEqual([15000, 15000]); // after 31.5 s elapsed less than 1 s could remain for a third try
    expect(clock.ms).toBeLessThanOrEqual(31_000);
  });

  it('never exceeds the budget for any combination of attempt durations (property)', async () => {
    for (const duration of [1, 500, 4000, 9999, 15000]) {
      const clock = { ms: 0 };
      const spy = vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => ({ ms }));
      const fetchImpl = vi.fn(async (_url, { signal }) => {
        clock.ms += Math.min(duration, signal.ms);
        return jsonResponse({}, 503);
      });
      const gemini = createGeminiClient({
        fetchImpl,
        apiKey: 'k',
        model: 'm',
        logger: silentLogger(),
        sleep: async (ms) => {
          clock.ms += ms;
        },
        now: () => clock.ms,
        random: () => 1,
      });
      await gemini.generate({ systemInstruction: 's', contents: [] });
      expect(clock.ms, `attempts of ${duration} ms`).toBeLessThanOrEqual(
        TIMEOUTS_MS.geminiTotalBudget,
      );
      spy.mockRestore();
    }
  });
});

describe('Open-Meteo: one /api/aqi request fits comfortably inside the browser timeout', () => {
  const client = (deps) =>
    createOpenMeteoClient({ logger: silentLogger(), random: () => 0, ...deps });

  it('caps one provider call (retries and waits included) at the per-call budget', async () => {
    const { clock, timeouts, fetchImpl, sleep, now } = slowProvider();
    await expect(
      client({ fetchImpl, sleep, now }).fetchAirQuality({ latitude: 1, longitude: 1 }),
    ).rejects.toMatchObject({ code: 'timeout' });
    expect(timeouts).toEqual([6000, 2700]); // 6 s, 0.3 s wait, then only the 2.7 s that remain of 9 s
    expect(clock.ms).toBe(TIMEOUTS_MS.openMeteoCallBudget);
  });

  it('geocoding + air quality together stay under 18 s, far below the 45 s browser timeout', async () => {
    const { clock, fetchImpl, sleep, now } = slowProvider();
    const openMeteo = client({ fetchImpl, sleep, now });
    await openMeteo.lookupCity('Kolkata').catch(() => {});
    await openMeteo.fetchAirQuality({ latitude: 1, longitude: 1 }).catch(() => {});
    expect(clock.ms).toBeLessThanOrEqual(2 * TIMEOUTS_MS.openMeteoCallBudget);
    expect(2 * TIMEOUTS_MS.openMeteoCallBudget).toBeLessThanOrEqual(18_000);
  });

  it('a healthy but slowish response is not cut short by the budget', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(airResponse()));
    const air = await client({ fetchImpl, sleep: async () => {} }).fetchAirQuality({
      latitude: 1,
      longitude: 1,
    });
    expect(air.nowIndex).toBe(106);
  });
});

describe('withRetry budget semantics', () => {
  const policy = {
    maxAttempts: 5,
    baseDelayMs: 100,
    maxDelayMs: 1000,
    shouldRetry: () => true,
    random: () => 0,
  };

  it('tells every attempt how much budget remains, decreasing over time', async () => {
    let clock = 0;
    const seen = [];
    await withRetry(
      async (_n, { remainingMs }) => {
        seen.push(remainingMs);
        clock += 1000;
        return { ok: false };
      },
      {
        ...policy,
        budgetMs: 4000,
        now: () => clock,
        sleep: async (ms) => {
          clock += ms;
        },
      },
    );
    expect(seen[0]).toBe(4000);
    expect(seen.every((value, index) => index === 0 || value < seen[index - 1])).toBe(true);
    expect(clock).toBeLessThanOrEqual(4000 + 1000); // the last attempt may run to the end of the budget but not beyond what it was told
  });

  it('reports Infinity remaining when no budget is set', async () => {
    let remaining;
    await withRetry(
      async (_n, { remainingMs }) => {
        remaining = remainingMs;
        return { ok: true };
      },
      { ...policy },
    );
    expect(remaining).toBe(Infinity);
  });

  it('honours minAttemptMs: no new attempt when too little would remain after the wait', async () => {
    let clock = 0;
    const attempt = vi.fn(async () => {
      clock += 900;
      return { ok: false };
    });
    await withRetry(attempt, {
      ...policy,
      budgetMs: 1500,
      minAttemptMs: 600,
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
    });
    expect(attempt).toHaveBeenCalledTimes(1); // 600 left - 100 wait = 500 < 600
  });
});

describe('HTTP behaviour under a struggling provider', () => {
  let app;
  afterEach(async () => app && (await app.close()));

  it('five requests during an outage cause ONE round of provider attempts, not five', async () => {
    let failing = false;
    const fetchImpl = routeFetch({
      'geocoding-api': () => jsonResponse(geocodeOk),
      'air-quality-api': () => (failing ? jsonResponse({}, 503) : jsonResponse(airResponse())),
    });
    app = await startApp({
      fetchImpl,
      overrides: { airQualityCache: { freshMs: 0 }, failureCooldownMs: 60_000 },
    });
    await app.request('/api/aqi?city=Kolkata'); // one good reading to fall back on
    failing = true;
    const before = fetchImpl.mock.calls.filter(([url]) =>
      String(url).includes('air-quality-api'),
    ).length;
    const responses = [];
    for (let i = 0; i < 5; i++)
      responses.push(await (await app.request('/api/aqi?city=Kolkata')).json());
    const attempts =
      fetchImpl.mock.calls.filter(([url]) => String(url).includes('air-quality-api')).length -
      before;
    expect(attempts).toBe(2); // the first outage request: initial attempt + one retry; the other four: none
    expect(
      responses.every((r) => r.stale === true && r.staleReason === 'provider_unavailable'),
    ).toBe(true);
  });

  it('with no reading to fall back on, the outage answers fast with a safe 502 and a demo hint', async () => {
    const fetchImpl = routeFetch({
      'geocoding-api': () => jsonResponse(geocodeOk),
      'air-quality-api': () => jsonResponse({}, 503),
    });
    app = await startApp({ fetchImpl, overrides: { failureCooldownMs: 60_000 } });
    for (let i = 0; i < 4; i++) {
      const res = await app.request('/api/aqi?city=Kolkata');
      expect(res.status).toBe(502);
      expect(await res.json()).toMatchObject({ canDemo: true });
    }
    expect(
      fetchImpl.mock.calls.filter(([url]) => String(url).includes('air-quality-api')),
    ).toHaveLength(2);
  });

  it('every API response, including the health check, is no-store (matches the documentation)', async () => {
    app = await startApp();
    for (const path of ['/api/health', '/api/aqi?city=x&demo=1', '/api/family', '/api/nope']) {
      expect((await app.request(path)).headers.get('cache-control'), path).toBe('no-store');
    }
    expect((await app.post('/api/chat', { message: 'hi' })).headers.get('cache-control')).toBe(
      'no-store',
    );
  });

  it('the cooldown constants and budgets stay consistent with each other', () => {
    expect(RETRY_POLICIES.gemini.maxAttempts).toBe(3);
    expect(TIMEOUTS_MS.openMeteoCallBudget).toBeGreaterThan(TIMEOUTS_MS.openMeteo);
  });
});
