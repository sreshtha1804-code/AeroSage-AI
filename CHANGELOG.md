# Changelog

## 3.0.1

### Fixed
- **Production CORS failed open.** With `CORS_ORIGIN` unset the API reflected every origin and only logged a warning, and "production" was detected solely from `NODE_ENV`. The server now refuses to start in production (`NODE_ENV=production` or `RENDER=true`) without valid origins; wildcards and malformed entries are rejected; the middleware itself denies cross-origin access in production as a second layer. Local development is unchanged.
- **Browser timeout fallback never fired** (it returned a signal that could not abort), and abort listeners on caller signals were never removed. One code path (`AbortController` + `setTimeout`) now provides the timeout and composition, always disposed when the request settles; external cancellation is preserved.
- **A provider "current" time outside its own hourly data selected the oldest hour as "now".** The parser now validates this and rejects the response (safe 502) instead of mislabelling data.
- **AQI rounding at exact half-points** (e.g. PM2.5 = 5.1 gives exactly 8.5) rounded down because of floating-point error. Found by comparing against an independent exact-arithmetic CPCB reference over ~40,000 sampled concentrations.
- **Time budgets were not true caps:** Gemini could take 46.5 s against a 40 s budget and one `/api/aqi` request up to 32.6 s against a 20 s browser timeout. Every attempt now receives only the remaining budget (Gemini 40 s; Open-Meteo 9 s per call, about 18 s per request).
- `/api/health` did not send `Cache-Control: no-store`, contradicting the documentation.
- The home button's accessible name read "AeroSage AIhome".
- The "Poor" and "Very Poor" AQI text colours were slightly below 4.5:1 on the highlighted category pill (4.44 and 4.498).
- A provider outage marked the city field `aria-invalid`; only genuine input problems do now.

### Added
- **Failure cooldown** (30 s): during a provider outage requests are answered from the last good reading (or the same error) rather than hitting the provider each time.
- **Device-ID privacy:** the anonymous ID travels in an `X-Device-Id` header instead of the URL (legacy query/body still accepted), is generated with `crypto.getRandomValues` (no weak fallback), and the family form suggests nicknames.
- Strict TypeScript checking (`npm run typecheck`) of the JSDoc-typed logic modules, which also fixed several null-safety gaps.
- Tests: independent CPCB reference verification, mutation-style regression coverage for every fix above, keyboard-only user journeys, alpha-blended colour-contrast checks, real-process startup tests, render-count tests.

### Changed
- The clock that powers "5 min ago" and staleness only ticks while a live reading is shown (idle screens no longer re-render every minute); trend and planner charts are memoised (typing in the city field no longer redraws the 96-point chart).
- The browser request timeout is 45 s (was 20 s) so a sleeping free-tier backend can wake up.
- AQI is described as "estimated" in screen-reader announcements, the family report and indoor advice.

## 3.0.0

### Environmental accuracy
- Full CPCB-style estimate: PM2.5, PM10, NO₂, SO₂, O₃ and CO sub-indices; 24-hour means and 8-hour running maxima; the 16-valid-hour coverage rule; the "at least one particulate" rule; dominant pollutant and sub-indices exposed.
- Provider units are read and converted (CO to mg/m³ for CPCB); unsupported units are rejected.
- Strict validation of geocoding and air-quality responses.
- City-local time handled as text; the planner no longer depends on the browser time zone.

### Transparency
- Provider, data type, city, model time (with time zone), retrieval time and AQI method are shown; the AQI is labelled an estimate and says how many pollutants it used.
- Observed (model) and forecast values are separated in chart, tables and text.

### Smart refresh
- 15-minute auto-refresh (visible tab only), manual refresh, stale indicators, request cancellation, server-side cache, in-flight de-duplication, geocode memory, and stale-while-error.
- Fixed: one click on the landing page sent two air-quality requests.

### Gemini
- Exponential backoff with jitter and `Retry-After`, a total time budget, richer prompt (scope, data rules, glossaries, answer style, safety), reply validation, and truncation flags.

### Security
- Redacting logger, `no-store` API responses, enforced CSP/HSTS on the frontend, extended prompt-context whitelisting.

### Code quality
- Backend split into domain / services / routes / middleware; single-purpose constants and config; frontend split into hooks and focused components with descriptive names.
- ESLint quality gates (complexity, depth, params, no-console, braces) and repository-invariant tests.

### Tooling
- Vite 6, Vitest 5; 0 `npm audit` findings.
