// Verifies the render-efficiency fix on the REAL chart module: recharts is replaced by counters, so we
// can see exactly how often the chart tree is rendered.
import { Suspense } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const renders = vi.hoisted(() => ({ area: 0, bar: 0 }));
vi.mock('recharts', () => {
  const Nothing = () => null;
  return {
    ResponsiveContainer: ({ children }) => <div data-testid="chart">{children}</div>,
    AreaChart: ({ children }) => {
      renders.area += 1;
      return <div>{children}</div>;
    },
    BarChart: ({ children }) => {
      renders.bar += 1;
      return <div>{children}</div>;
    },
    Area: Nothing,
    Bar: Nothing,
    Cell: Nothing,
    ReferenceLine: Nothing,
    Tooltip: Nothing,
    XAxis: Nothing,
    YAxis: Nothing,
  };
});

import Dash from '../../src/components/Dash.jsx';
import Plan from '../../src/components/Plan.jsx';
import { makeAqi } from './fixtures.js';

const state = {
  loading: false,
  refreshing: false,
  isStale: false,
  dataAgeMs: 0,
  error: null,
  refresh: vi.fn(),
  load: vi.fn(),
};

describe('charts are not redrawn when unrelated state changes', () => {
  it('typing in the city field re-renders the page but NOT the 96-point trend chart', async () => {
    const airQuality = makeAqi();
    const Harness = ({ city }) => (
      <Suspense fallback="loading">
        <Dash airQuality={airQuality} aqiState={state} citySearch={{ city, setCity: vi.fn() }} />
      </Suspense>
    );
    const { rerender } = render(<Harness city="K" />);
    await waitFor(() => expect(screen.getByTestId('chart')).toBeInTheDocument());
    const initial = renders.area;
    expect(initial).toBeGreaterThanOrEqual(1);
    for (const city of ['Ko', 'Kol', 'Kolk', 'Kolka', 'Kolkat', 'Kolkata']) {
      rerender(<Harness city={city} />);
    }
    expect(screen.getByLabelText('Search a city')).toHaveValue('Kolkata'); // the page itself did update
    expect(renders.area).toBe(initial); // six keystrokes, zero chart re-renders
  });

  it('the chart DOES redraw when the data really changes (memoisation does not freeze it)', async () => {
    const Harness = ({ airQuality }) => (
      <Suspense fallback="loading">
        <Dash
          airQuality={airQuality}
          aqiState={state}
          citySearch={{ city: 'K', setCity: vi.fn() }}
        />
      </Suspense>
    );
    const { rerender } = render(<Harness airQuality={makeAqi()} />);
    await waitFor(() => expect(screen.getByTestId('chart')).toBeInTheDocument());
    const before = renders.area;
    rerender(<Harness airQuality={makeAqi({ aqi: 120 })} />);
    expect(renders.area).toBeGreaterThan(before);
  });

  it('the hourly planner chart renders at most once per page render', async () => {
    const airQuality = makeAqi();
    const Harness = ({ tick }) => (
      <Suspense fallback="loading">
        <div data-tick={tick}>
          <Plan airQuality={airQuality} />
        </div>
      </Suspense>
    );
    const { rerender } = render(<Harness tick={0} />);
    await waitFor(() => expect(screen.getByTestId('chart')).toBeInTheDocument());
    const before = renders.bar;
    rerender(<Harness tick={1} />);
    expect(renders.bar - before).toBeLessThanOrEqual(1);
  });

  it('typing still works (the search input stays fully functional)', async () => {
    const setCity = vi.fn();
    render(
      <Suspense fallback="loading">
        <Dash airQuality={makeAqi()} aqiState={state} citySearch={{ city: '', setCity }} />
      </Suspense>,
    );
    await userEvent.setup().type(screen.getByLabelText('Search a city'), 'P');
    expect(setCity).toHaveBeenCalledWith('P');
  });
});
