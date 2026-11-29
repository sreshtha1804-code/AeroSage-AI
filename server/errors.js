/** Errors with a stable `code` so routes can map them to HTTP responses without string matching. */

export class UpstreamError extends Error {
  /**
   * @param {'timeout'|'network'|'http'|'invalid_response'} code
   * @param {string} message
   * @param {{ status?: number }} [details]
   */
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'UpstreamError';
    this.code = code;
    this.status = details.status;
  }

  /** Transient failures worth retrying (never client-side 4xx errors, never malformed payloads). */
  get isRetryable() {
    if (this.code === 'timeout' || this.code === 'network') {
      return true;
    }
    return this.code === 'http' && (this.status === 429 || (this.status ?? 0) >= 500);
  }
}

export class CityNotFoundError extends Error {
  constructor(city) {
    super(`Could not find "${city}".`);
    this.name = 'CityNotFoundError';
    this.city = city;
  }
}

/** Invalid or unsafe server configuration. Raised at startup so a bad deployment fails loudly, not silently. */
export class ConfigError extends Error {
  /** @param {string[]} problems human-readable descriptions of every problem found */
  constructor(problems) {
    super(`Invalid server configuration:\n - ${problems.join('\n - ')}`);
    this.name = 'ConfigError';
    this.problems = problems;
  }
}
