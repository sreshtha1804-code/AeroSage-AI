import { API_TIMEOUT_MS, CHAT_TIMEOUT_MS } from '../constants.js';
import { createRequestSignal } from './abort.js';

const API_BASE_URL = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');

/** Error carrying the server's JSON body (e.g. `{ error, canDemo }`). */
export class ApiError extends Error {
  constructor(body, status) {
    super(body?.error || 'Request failed');
    this.body = body;
    this.status = status;
  }
}

/**
 * One JSON request with a timeout and optional caller cancellation. The timer and listeners are always
 * released when the request settles.
 * @param {string} path
 * @param {{ method?: string, body?: object, headers?: Record<string, string>, signal?: AbortSignal, timeoutMs?: number }} [options]
 */
const request = async (
  path,
  { method = 'GET', body, headers, signal, timeoutMs = API_TIMEOUT_MS } = {},
) => {
  const { signal: requestSignal, dispose } = createRequestSignal({ external: signal, timeoutMs });
  try {
    const response = await fetch(API_BASE_URL + path, {
      method,
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
      signal: requestSignal,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new ApiError(data, response.status);
    }
    return data;
  } finally {
    dispose();
  }
};

/** @param {string} city @param {{ demo?: boolean, signal?: AbortSignal }} [options] */
export const fetchAirQuality = (city, { demo = false, signal } = {}) =>
  request(`/api/aqi?city=${encodeURIComponent(city)}${demo ? '&demo=1' : ''}`, { signal });

// The assistant may retry on the server, so allow a longer client timeout.
export const sendChat = (payload) =>
  request('/api/chat', { method: 'POST', body: payload, timeoutMs: CHAT_TIMEOUT_MS });

// The anonymous device ID acts as a bearer secret, so it travels in a header and never in the URL
// (URLs end up in access logs and browser history).
const deviceHeaders = (deviceId) => ({ 'X-Device-Id': deviceId });

export const getFamily = (deviceId) => request('/api/family', { headers: deviceHeaders(deviceId) });
export const createFamilyMember = (deviceId, { name, type }) =>
  request('/api/family', {
    method: 'POST',
    body: { name, type },
    headers: deviceHeaders(deviceId),
  });
export const deleteFamilyMember = (id, deviceId) =>
  request(`/api/family/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: deviceHeaders(deviceId),
  });

/** Human-readable message for any error thrown by the helpers above. */
export const errorMessage = (error) => {
  if (error instanceof ApiError) {
    return error.message;
  }
  if (error?.name === 'TimeoutError') {
    return 'The server took too long to respond. Please try again.';
  }
  return 'Cannot reach the server. Please check your connection and try again.';
};
