import { afterEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse, startApp } from '../helpers.js';

let app;
afterEach(async () => app && (await app.close()));

const DEVICE = '123e4567-e89b-12d3-a456-426614174000';
const OTHER = '999e4567-e89b-12d3-a456-426614174999';
const ID = '223e4567-e89b-12d3-a456-426614174001';
const env = { SUPABASE_URL: 'https://proj.supabase.co', SUPABASE_SERVICE_KEY: 'service-secret' };
const withHeader = (device, extra = {}) => ({ headers: { 'X-Device-Id': device, ...extra } });
const json = (device, body) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-Device-Id': device },
  body: JSON.stringify(body),
});

describe('device ID transport: header first, legacy still supported', () => {
  it('GET reads the ID from X-Device-Id (no query string needed)', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse([{ id: ID, name: 'Mia', type: 'child' }]));
    app = await startApp({ env, fetchImpl });
    const res = await app.request('/api/family', withHeader(DEVICE));
    expect(await res.json()).toMatchObject({ enabled: true, items: [{ name: 'Mia' }] });
    expect(fetchImpl.mock.calls[0][0]).toContain(`device_id=eq.${DEVICE}`);
  });

  it('POST and DELETE work with the header alone (ID is not in the body or URL)', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse([]))
      .mockResolvedValueOnce(jsonResponse([{ id: ID, name: 'Mia', type: 'child' }], 201))
      .mockResolvedValueOnce(jsonResponse([{ id: ID }]));
    app = await startApp({ env, fetchImpl });
    const created = await app.request('/api/family', json(DEVICE, { name: 'Mia', type: 'child' }));
    expect(created.status).toBe(201);
    const removed = await app.request(`/api/family/${ID}`, {
      method: 'DELETE',
      ...withHeader(DEVICE),
    });
    expect(removed.status).toBe(200);
    expect(fetchImpl.mock.calls[2][0]).toContain(`profiles?id=eq.${ID}&device_id=eq.${DEVICE}`);
  });

  it('the legacy query/body forms keep working for frontends deployed before the change', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse([]));
    app = await startApp({ env, fetchImpl });
    expect((await app.request(`/api/family?device=${DEVICE}`)).status).toBe(200);
    expect(
      (await app.request(`/api/family/${ID}?device=${DEVICE}`, { method: 'DELETE' })).status,
    ).toBe(404);
    const legacyPost = await app.post('/api/family', { device: DEVICE, name: 'A', type: 'adult' });
    expect(legacyPost.status).not.toBe(400);
  });

  it('the header wins over a conflicting legacy parameter', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse([]));
    app = await startApp({ env, fetchImpl });
    await app.request(`/api/family?device=${OTHER}`, withHeader(DEVICE));
    expect(fetchImpl.mock.calls[0][0]).toContain(`device_id=eq.${DEVICE}`);
    expect(fetchImpl.mock.calls[0][0]).not.toContain(OTHER);
  });

  it('an INVALID header is rejected and never silently replaced by a valid query value', async () => {
    const fetchImpl = vi.fn();
    app = await startApp({ env, fetchImpl });
    const res = await app.request(`/api/family?device=${DEVICE}`, withHeader('not-a-uuid'));
    expect(res.status).toBe(400);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('profiles cannot be reached across devices or by guessing', () => {
  it('a request without any device ID is rejected before reaching Supabase', async () => {
    const fetchImpl = vi.fn();
    app = await startApp({ env, fetchImpl });
    expect((await app.request('/api/family')).status).toBe(400);
    expect((await app.post('/api/family', { name: 'A', type: 'adult' })).status).toBe(400);
    expect((await app.request(`/api/family/${ID}`, { method: 'DELETE' })).status).toBe(400);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('every Supabase query is filtered by the caller\u2019s device, so knowing a profile ID is not enough', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse([]));
    app = await startApp({ env, fetchImpl });
    await app.request(`/api/family/${ID}`, { method: 'DELETE', ...withHeader(OTHER) });
    const url = fetchImpl.mock.calls[0][0];
    expect(url).toContain(`id=eq.${ID}&device_id=eq.${OTHER}`);
  });

  it('PostgREST filter-injection through the header is rejected by UUID validation', async () => {
    const fetchImpl = vi.fn();
    app = await startApp({ env, fetchImpl });
    for (const bad of [
      `${DEVICE}&select=*`,
      `${DEVICE},or=(id.neq.0)`,
      '*',
      `${DEVICE}) or (1=1`,
    ]) {
      expect((await app.request('/api/family', withHeader(bad))).status).toBe(400);
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('only the public profile fields are ever returned (never device_id or the service key)', async () => {
    const row = { id: ID, name: 'Mia', type: 'child', device_id: DEVICE };
    app = await startApp({
      env,
      fetchImpl: vi
        .fn()
        .mockResolvedValueOnce(jsonResponse([]))
        .mockResolvedValueOnce(jsonResponse([row], 201)),
    });
    const res = await app.request('/api/family', json(DEVICE, { name: 'Mia', type: 'child' }));
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ item: { id: ID, name: 'Mia', type: 'child' } });
    expect(text).not.toContain(DEVICE);
    expect(text).not.toContain('service-secret');
  });

  it('the list query asks Supabase for only id, name and type', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse([]));
    app = await startApp({ env, fetchImpl });
    await app.request('/api/family', withHeader(DEVICE));
    expect(fetchImpl.mock.calls[0][0]).toContain('select=id,name,type');
    expect(fetchImpl.mock.calls[0][0]).not.toContain('device_id,');
  });

  it('family responses are never cached and the ID header is not echoed back', async () => {
    app = await startApp({ env, fetchImpl: vi.fn(async () => jsonResponse([])) });
    const res = await app.request('/api/family', withHeader(DEVICE));
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-device-id')).toBeNull();
  });
});
