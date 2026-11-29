// Independent verification of the AQI methodology.
//
// The reference below is written in CPCB's *published layout* (one row per AQI category, one
// concentration range per pollutant) and uses a different algorithm from the production code
// (per-category lookup instead of per-pollutant band tables). The production implementation must
// agree with it everywhere, and satisfy mathematical properties that do not depend on either table.
import { describe, expect, it } from 'vitest';
import {
  categoryFor,
  dailyMean,
  evaluateAqiAt,
  maxEightHourMean,
  pollutantSubIndex,
  POLLUTANTS,
  subIndex,
  BREAKPOINTS,
} from '../../../server/domain/aqi.js';

// CPCB National AQI, categories in order: Good, Satisfactory, Moderate, Poor, Very Poor, Severe.
const CATEGORY_NAMES = ['Good', 'Satisfactory', 'Moderate', 'Poor', 'Very Poor', 'Severe'];
const INDEX_RANGE = [
  [0, 50],
  [51, 100],
  [101, 200],
  [201, 300],
  [301, 400],
  [401, 500],
];
// Concentration range per category. Severe is open-ended in CPCB's table; [low, assumedHigh] is used
// for interpolation (assumed high = low + width of the previous band) and results are capped at 500.
// CO is in mg/m3, the others in ug/m3.
const CPCB_TABLE = {
  pm25: [
    [0, 30],
    [31, 60],
    [61, 90],
    [91, 120],
    [121, 250],
    [251, 380],
  ],
  pm10: [
    [0, 50],
    [51, 100],
    [101, 250],
    [251, 350],
    [351, 430],
    [431, 510],
  ],
  no2: [
    [0, 40],
    [41, 80],
    [81, 180],
    [181, 280],
    [281, 400],
    [401, 520],
  ],
  so2: [
    [0, 40],
    [41, 80],
    [81, 380],
    [381, 800],
    [801, 1600],
    [1601, 2400],
  ],
  o3: [
    [0, 50],
    [51, 100],
    [101, 168],
    [169, 208],
    [209, 748],
    [749, 1287],
  ],
  co: [
    [0, 1],
    [1.1, 2],
    [2.1, 10],
    [10.1, 17],
    [17.1, 34],
    [34.1, 51],
  ],
};

/**
 * Reference sub-index in EXACT integer arithmetic (concentrations scaled by 1000, half-up integer
 * division), so it has no floating-point noise and ties round exactly as "nearest integer" demands.
 */
const SCALE = 1000;
const referenceSubIndex = (pollutant, concentration) => {
  const rows = CPCB_TABLE[pollutant];
  const scaled = Math.round(concentration * SCALE);
  let category = rows.findIndex(([, high]) => scaled <= Math.round(high * SCALE));
  if (category === -1) category = rows.length - 1;
  const low = Math.round(rows[category][0] * SCALE);
  const high = Math.round(rows[category][1] * SCALE);
  const [indexLow, indexHigh] = INDEX_RANGE[category];
  const clamped = Math.min(Math.max(scaled, low), high); // gaps between bands snap to the next band's start
  const numerator = (indexHigh - indexLow) * (clamped - low);
  const denominator = high - low;
  return indexLow + Math.floor((2 * numerator + denominator) / (2 * denominator)); // half-up
};

const grid = (maxConcentration, step) => {
  const values = [];
  for (let i = 0; i <= Math.round(maxConcentration / step); i++)
    values.push(Math.round(i * step * 1000) / 1000);
  return values;
};
const GRID_STEP = { pm25: 0.1, pm10: 0.1, no2: 0.1, so2: 0.5, o3: 0.25, co: 0.01 };

describe.each(POLLUTANTS)(
  '%s: production sub-index agrees with the independent CPCB reference',
  (pollutant) => {
    const maxConcentration = CPCB_TABLE[pollutant].at(-1)[1] * 1.6; // includes far beyond the severe band
    const samples = grid(maxConcentration, GRID_STEP[pollutant]);

    it(`matches at all ${samples.length} sampled concentrations (including gaps and beyond the top band)`, () => {
      const mismatches = samples.filter(
        (c) => subIndex(c, BREAKPOINTS[pollutant]) !== referenceSubIndex(pollutant, c),
      );
      expect(mismatches).toEqual([]);
    });

    it('is an integer within 0..500 and never decreases as concentration rises', () => {
      let previous = -1;
      for (const c of samples) {
        const value = subIndex(c, BREAKPOINTS[pollutant]);
        expect(Number.isInteger(value)).toBe(true);
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThanOrEqual(500);
        expect(value).toBeGreaterThanOrEqual(previous);
        previous = value;
      }
    });

    it('hits the published index at every category edge', () => {
      CPCB_TABLE[pollutant].forEach(([low, high], category) => {
        expect(
          subIndex(low, BREAKPOINTS[pollutant]),
          `${pollutant} ${low} (low of ${CATEGORY_NAMES[category]})`,
        ).toBe(INDEX_RANGE[category][0]);
        expect(
          subIndex(high, BREAKPOINTS[pollutant]),
          `${pollutant} ${high} (high of ${CATEGORY_NAMES[category]})`,
        ).toBe(INDEX_RANGE[category][1]);
      });
    });

    it('has no jump larger than 1 index point where one band ends and the next begins', () => {
      const rows = CPCB_TABLE[pollutant];
      for (let category = 0; category < rows.length - 1; category++) {
        const endOfBand = subIndex(rows[category][1], BREAKPOINTS[pollutant]);
        const startOfNext = subIndex(rows[category + 1][0], BREAKPOINTS[pollutant]);
        expect(startOfNext - endOfBand).toBeLessThanOrEqual(1);
      }
    });

    it('puts every concentration inside a published band into the matching AQI category name', () => {
      CPCB_TABLE[pollutant].forEach(([low, high], category) => {
        for (const c of grid(high - low, (high - low) / 40).map((offset) => low + offset)) {
          expect(categoryFor(subIndex(c, BREAKPOINTS[pollutant])), `${pollutant} ${c}`).toBe(
            CATEGORY_NAMES[category],
          );
        }
      });
    });

    it('is capped at 500 for extreme values and rejects invalid input', () => {
      expect(subIndex(maxConcentration * 100, BREAKPOINTS[pollutant])).toBe(500);
      for (const bad of [-0.001, -50, NaN, Infinity, null, undefined, '', 'abc'])
        expect(subIndex(bad, BREAKPOINTS[pollutant])).toBeNull();
    });
  },
);

describe('zero concentration is a valid reading, not "missing"', () => {
  it('all-zero PM gives AQI 0 (Good), not null', () => {
    const zeros = Array(30).fill(0);
    expect(evaluateAqiAt({ pm25: zeros, pm10: zeros }, 29)).toMatchObject({
      aqi: 0,
      basis: 'partial',
    });
    expect(categoryFor(0)).toBe('Good');
  });
});

describe('CO unit conversion matches the reference in mg/m3', () => {
  it.each(grid(60, 0.5))('%s mg/m3 (as %s ug/m3 from the provider)', (mgPerM3) => {
    expect(pollutantSubIndex('co', mgPerM3 * 1000)).toBe(referenceSubIndex('co', mgPerM3));
  });
});

describe('averaging windows and valid-sample requirements (exact boundaries)', () => {
  const day = (fill) => Array.from({ length: 24 }, (_, i) => fill(i));

  it('24-hour mean: 16 valid hours is enough, 15 is not, and the mean uses only valid hours', () => {
    const with16 = day((i) => (i < 16 ? 100 : null));
    const with15 = day((i) => (i < 15 ? 100 : null));
    expect(dailyMean(with16, 23)).toBe(100);
    expect(dailyMean(with15, 23)).toBeNull();
    expect(
      dailyMean(
        day((i) => (i % 2 === 0 ? 10 : 30)),
        23,
      ),
    ).toBe(20);
  });

  it('24-hour mean covers exactly the last 24 values (hour 25 back is ignored)', () => {
    const values = [9999, ...Array(24).fill(10)];
    expect(dailyMean(values, 24)).toBe(10);
  });

  it('8-hour mean: a window needs 6 of 8 valid values; with 5 it is ignored', () => {
    const base = day(() => 50);
    const sixOfEight = base.map((v, i) => (i >= 12 && i < 20 ? (i < 18 ? 400 : null) : v));
    const fiveOfEight = base.map((v, i) => (i >= 12 && i < 20 ? (i < 17 ? 400 : null) : v));
    expect(maxEightHourMean(sixOfEight, 23)).toBe(400);
    expect(maxEightHourMean(fiveOfEight, 23)).toBeLessThan(400);
  });

  it('8-hour result is the HIGHEST running mean, not the latest or the 24-hour mean', () => {
    const values = day((i) => (i >= 4 && i < 12 ? 300 : 20)); // peak early in the day, quiet now
    expect(maxEightHourMean(values, 23)).toBe(300);
    expect(dailyMean(values, 23)).toBeLessThan(150);
  });

  it('8-hour result is null unless 16 of the last 24 hours are valid (same coverage rule)', () => {
    expect(
      maxEightHourMean(
        day((i) => (i < 16 ? 100 : null)),
        23,
      ),
    ).toBe(100);
    expect(
      maxEightHourMean(
        day((i) => (i < 15 ? 100 : null)),
        23,
      ),
    ).toBeNull();
  });

  it('a pollutant with insufficient data contributes nothing instead of being treated as clean', () => {
    const hourly = {
      pm25: Array(30).fill(100),
      no2: Array(30).fill(null),
      so2: Array(30).fill(null),
    };
    const result = evaluateAqiAt(hourly, 29);
    expect(result.subIndices.no2).toBeNull();
    expect(result.pollutantsUsed).toBe(1);
    expect(result.basis).toBe('partial');
  });
});

describe('full versus partial reporting', () => {
  const steady = (value) => Array(30).fill(value);
  it('3+ pollutants including a particulate -> full', () => {
    expect(evaluateAqiAt({ pm25: steady(50), no2: steady(30), so2: steady(10) }, 29).basis).toBe(
      'full',
    );
    expect(evaluateAqiAt({ pm10: steady(80), o3: steady(40), co: steady(500) }, 29).basis).toBe(
      'full',
    );
  });
  it('fewer than 3 pollutants -> partial (still reported, but labelled)', () => {
    expect(evaluateAqiAt({ pm25: steady(50), no2: steady(30) }, 29).basis).toBe('partial');
  });
  it('gases only (no particulate) -> no AQI at all', () => {
    const result = evaluateAqiAt(
      { no2: steady(300), so2: steady(500), o3: steady(200), co: steady(5000) },
      29,
    );
    expect(result).toMatchObject({ aqi: null, basis: 'unavailable', dominant: null });
  });
  it('the overall AQI is never lower than any individual sub-index', () => {
    const result = evaluateAqiAt(
      {
        pm25: steady(80),
        pm10: steady(300),
        no2: steady(150),
        so2: steady(60),
        o3: steady(120),
        co: steady(4000),
      },
      29,
    );
    for (const value of Object.values(result.subIndices))
      expect(result.aqi).toBeGreaterThanOrEqual(value);
    expect(result.aqi).toBe(Math.max(...Object.values(result.subIndices)));
  });
});
