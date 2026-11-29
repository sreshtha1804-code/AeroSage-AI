import { CityNotFoundError, UpstreamError } from '../errors.js';
import { buildAirQualityPayload } from '../domain/airQualityPayload.js';

const MS_PER_SECOND = 1000;

/**
 * Air-quality lookups with four protections against needless or failing provider calls:
 *  1. a short-lived cache of complete payloads;
 *  2. de-duplication of identical in-flight requests;
 *  3. "stale while error": when the provider fails, the last good reading is returned and clearly
 *     flagged `stale: true` instead of failing or inventing data;
 *  4. a failure cooldown: after a failed call, requests within the cooldown are answered from the
 *     last good reading (or the same error) without hitting the struggling provider again.
 *
 * @param {object} deps
 * @param {ReturnType<import('./openMeteo.js').createOpenMeteoClient>} deps.client
 * @param {import('../utils/ttlCache.js').TtlCache<Record<string, any>>} deps.payloadCache
 * @param {import('../utils/ttlCache.js').TtlCache} deps.locationCache
 * @param {import('../utils/ttlCache.js').TtlCache} deps.failureCache remembers recent failures for the cooldown
 * @param {{ warn: Function }} deps.logger
 * @param {() => Date} [deps.now]
 */
export function createAirQualityService({
  client,
  payloadCache,
  locationCache,
  failureCache,
  logger,
  now = () => new Date(),
}) {
  const inFlight = new Map();

  const resolveLocation = async (city, key) => {
    const cached = locationCache.getFresh(key);
    if (cached) {
      return cached;
    }
    const location = await client.lookupCity(city);
    locationCache.set(key, location);
    return location;
  };

  /** The last good reading, labelled stale, or undefined when there is none. */
  const staleReading = (key) => {
    const stale = payloadCache.getStale(key);
    if (!stale) {
      return undefined;
    }
    return {
      ...stale.value,
      stale: true,
      staleReason: 'provider_unavailable',
      staleAgeSeconds: Math.round(stale.ageMs / MS_PER_SECOND),
    };
  };

  const fetchLive = async (city, key) => {
    try {
      const location = await resolveLocation(city, key);
      const air = await client.fetchAirQuality(location);
      const payload = buildAirQualityPayload(location, air, now());
      payloadCache.set(key, payload);
      failureCache.delete(key);
      return payload;
    } catch (error) {
      if (error instanceof CityNotFoundError) {
        throw error;
      }
      failureCache.set(key, error);
      const stale = staleReading(key);
      if (!stale) {
        throw error;
      }
      logger.warn('[AirQuality] provider unavailable, serving last good reading', {
        code: error instanceof UpstreamError ? error.code : 'unexpected',
      });
      return stale;
    }
  };

  return {
    /**
     * @param {string} city Already validated city name.
     * @throws {CityNotFoundError | import('../errors.js').UpstreamError}
     */
    async getAirQuality(city) {
      const key = city.toLowerCase();
      const fresh = payloadCache.getFresh(key);
      if (fresh) {
        return fresh;
      }

      const recentFailure = failureCache.getFresh(key);
      if (recentFailure) {
        const stale = staleReading(key);
        if (stale) {
          return stale;
        }
        throw recentFailure;
      }

      if (!inFlight.has(key)) {
        inFlight.set(
          key,
          fetchLive(city, key).finally(() => inFlight.delete(key)),
        );
      }
      return inFlight.get(key);
    },
  };
}
