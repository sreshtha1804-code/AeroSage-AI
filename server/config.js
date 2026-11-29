import {
  AIR_QUALITY_CACHE,
  DEFAULT_PORT,
  GEMINI,
  LOCATION_CACHE,
  RATE_LIMITS,
  REQUEST_LIMITS,
} from './constants.js';
import { ConfigError } from './errors.js';

/**
 * Render always sets RENDER=true, so a hosted deployment is recognised even if NODE_ENV was not
 * configured. Treating it as production means the safe (restrictive) rules apply by default.
 */
const isProductionEnvironment = (env) => env.NODE_ENV === 'production' || env.RENDER === 'true';

/**
 * Parse CORS_ORIGIN into normalised origins (scheme + host + non-default port, no path or trailing slash).
 * Entries that are not plain http(s) origins (including "*") are reported, never silently accepted.
 * @returns {{ origins: string[], invalid: string[] }}
 */
export const parseOrigins = (value) => {
  const origins = [];
  const invalid = [];
  for (const entry of String(value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)) {
    try {
      const url = new URL(entry);
      const isPlainOrigin =
        ['http:', 'https:'].includes(url.protocol) &&
        url.pathname === '/' &&
        !url.search &&
        !url.hash &&
        !url.username;
      if (isPlainOrigin) {
        origins.push(url.origin);
      } else {
        invalid.push(entry);
      }
    } catch {
      invalid.push(entry);
    }
  }
  return { origins: [...new Set(origins)], invalid };
};

const positiveNumber = (value, fallback) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

/**
 * Read and normalise all environment configuration in one place.
 * Does not throw: call `assertValidConfig` to turn problems into a startup failure.
 * @param {Record<string, string | undefined>} env
 */
export function loadConfig(env = process.env) {
  const supabaseUrl = env.SUPABASE_URL?.trim().replace(/\/$/, '');
  const supabaseKey = env.SUPABASE_SERVICE_KEY?.trim();
  const { origins, invalid } = parseOrigins(env.CORS_ORIGIN);

  return {
    port: positiveNumber(env.PORT, DEFAULT_PORT),
    isProduction: isProductionEnvironment(env),
    corsOrigins: origins,
    invalidCorsOrigins: invalid,
    jsonBodyBytes: REQUEST_LIMITS.jsonBodyBytes,
    gemini: {
      apiKey: env.GEMINI_API_KEY?.trim() || undefined,
      model: env.GEMINI_MODEL?.trim() || GEMINI.defaultModel,
    },
    supabase: { url: supabaseUrl || undefined, key: supabaseKey || undefined },
    airQualityCache: {
      ...AIR_QUALITY_CACHE,
      freshMs: positiveNumber(env.AQI_CACHE_TTL_MS, AIR_QUALITY_CACHE.freshMs),
    },
    locationCache: LOCATION_CACHE,
    rateLimits: RATE_LIMITS,
    /** Values that must never appear in logs. */
    secrets: [env.GEMINI_API_KEY?.trim(), supabaseKey].filter(Boolean),
  };
}

/**
 * Fail closed on unsafe configuration.
 *  - Every CORS_ORIGIN entry must be a valid http(s) origin (no "*", no paths).
 *  - In production CORS_ORIGIN is required: the API never falls back to "allow every origin".
 *    (Local development may leave it empty.)
 * @throws {ConfigError}
 */
export function assertValidConfig(config) {
  const problems = config.invalidCorsOrigins.map(
    (entry) =>
      `CORS_ORIGIN contains "${entry}", which is not a valid http(s) origin such as https://app.example.com`,
  );
  if (config.isProduction && config.corsOrigins.length === 0) {
    problems.push(
      'CORS_ORIGIN must be set in production to the origin(s) of your frontend, e.g. https://app.example.com',
    );
  }
  if (problems.length) {
    throw new ConfigError(problems);
  }
  return config;
}
