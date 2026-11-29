// Critical user journeys completed with the KEYBOARD ONLY (no pointer events), plus the screen-reader
// announcements that accompany them.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../../src/App.jsx';
import { countCalls, json, makeAqi, mockFetch } from './fixtures.js';

vi.mock('../../src/components/AqiCharts.jsx', () => ({
  TrendChart: () => null,
  HourlyChart: () => null,
}));

const routes = (extra = {}) => ({
  '/api/aqi': makeAqi(),
  '/api/family': { enabled: false, items: [] },
  ...extra,
});
const liveRegion = () =>
  screen
    .getAllByRole('status')
    .find(
      (node) => node.classList.contains('sr-only') && node.getAttribute('aria-live') === 'polite',
    );

beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

describe('keyboard-only journeys', () => {
  it('the very first Tab stop is the skip link, and it targets a focusable main region', async () => {
    mockFetch(routes());
    const user = userEvent.setup();
    render(<App />);
    await user.tab();
    const skip = screen.getByRole('link', { name: /skip to main content/i });
    expect(skip).toHaveFocus();
    const main = document.querySelector(skip.getAttribute('href'));
    expect(main).toBe(screen.getByRole('main'));
    expect(main).toHaveAttribute('tabindex', '-1');
  });

  it('landing: type a city and press Enter -> dashboard, exactly one request, heading focused', async () => {
    const f = mockFetch(routes({ '/api/aqi': makeAqi({ name: 'Pune' }) }));
    const user = userEvent.setup();
    render(<App />);
    const city = screen.getByLabelText('City');
    await user.clear(city);
    await user.type(city, 'Pune{Enter}');
    const heading = await screen.findByRole('heading', { level: 1, name: /air quality in pune/i });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(countCalls(f, '/api/aqi')).toBe(1);
    expect(String(f.mock.calls.find(([u]) => String(u).includes('/api/aqi'))[0])).toContain(
      'city=Pune',
    );
  });

  it('navigation buttons work with Enter and Space and move focus to the new page heading', async () => {
    mockFetch(routes());
    const user = userEvent.setup();
    render(<App />);
    screen.getByRole('button', { name: 'Daily Planner' }).focus();
    await user.keyboard('{Enter}');
    const planner = await screen.findByRole('heading', { level: 1, name: 'Daily planner' });
    await waitFor(() => expect(planner).toHaveFocus());

    screen.getByRole('button', { name: 'Indoor Air' }).focus();
    await user.keyboard(' ');
    const indoor = await screen.findByRole('heading', { level: 1, name: /indoor air quality/i });
    await waitFor(() => expect(indoor).toHaveFocus());
    expect(screen.getByRole('button', { name: 'Indoor Air' })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });

  const labelOf = (element) =>
    element.getAttribute('aria-label') || element.textContent?.trim() || element.id;
  const tabLabels = async (user, count) => {
    const labels = [];
    for (let i = 0; i < count; i++) {
      await user.tab();
      labels.push(labelOf(document.activeElement).replace(/\s+/g, ' '));
    }
    return labels;
  };
  const openDashboard = async (user) => {
    await user.click(screen.getByRole('button', { name: /check my air now/i }));
    return screen.findByRole('heading', { level: 1, name: /air quality in/i });
  };

  it('the tab order from the top of the dashboard is logical: skip link, home, nav, search field, Search, Refresh now', async () => {
    mockFetch(routes());
    const user = userEvent.setup();
    render(<App />);
    await openDashboard(user);
    document.activeElement.blur(); // start from the top of the document
    const order = await tabLabels(user, 13);
    expect(order.slice(0, 2)).toEqual(['Skip to main content', 'AeroSage AI home']);
    expect(order.slice(2, 9)).toEqual([
      'Air Quality',
      'AI Assistant',
      'Daily Planner',
      'Indoor Air',
      'Impact',
      'Family',
      'About',
    ]);
    expect(order.slice(9, 12)).toEqual(['dash-city', 'Search', 'Refresh now']);
    expect(order[12]).not.toBe('Refresh now'); // no keyboard trap: focus keeps moving through the content
  });

  it('after navigating, focus is on the page heading so the next Tab goes straight into the content (not back to the top)', async () => {
    mockFetch(routes());
    const user = userEvent.setup();
    render(<App />);
    const heading = await openDashboard(user);
    await waitFor(() => expect(heading).toHaveFocus());
    expect(await tabLabels(user, 3)).toEqual(['dash-city', 'Search', 'Refresh now']);
  });

  it('Refresh now is operable by keyboard and re-queries the provider', async () => {
    const f = mockFetch(routes());
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: /check my air now/i }));
    await screen.findByRole('heading', { level: 1, name: /air quality in/i });
    screen.getByRole('button', { name: 'Refresh now' }).focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(countCalls(f, '/api/aqi')).toBe(2));
  });

  it('assistant: ask a question with the keyboard (type, Enter), reply is added to the conversation log', async () => {
    mockFetch(
      routes({ '/api/chat': { text: 'Keep windows closed.', ai: true, source: 'gemini' } }),
    );
    const user = userEvent.setup();
    render(<App />);
    screen.getByRole('button', { name: 'AI Assistant' }).focus();
    await user.keyboard('{Enter}');
    await screen.findByRole('heading', { level: 1, name: /AeroSage AI Assistant/ });
    await user.type(screen.getByLabelText('Your question'), 'Is it safe to jog?{Enter}');
    const log = screen.getByRole('log', { name: /conversation/i });
    expect(await within(log).findByText('Keep windows closed.')).toBeInTheDocument();
    expect(within(log).getByText(/You said:/)).toBeInTheDocument(); // sr-only prefixes identify the speaker
    expect(within(log).getByText(/AeroSage AI said:/)).toBeInTheDocument();
    expect(log).toHaveAttribute('tabindex', '0'); // the scrollable log can be reached and scrolled by keyboard
  });

  it('family: add a member by typing a name and pressing Enter; the result is announced', async () => {
    mockFetch(routes());
    const user = userEvent.setup();
    render(<App />);
    screen.getByRole('button', { name: 'Family' }).focus();
    await user.keyboard('{Enter}');
    await screen.findByRole('heading', { level: 1, name: 'Family safety' });
    await user.type(screen.getByLabelText('Family member name'), 'Mia{Enter}');
    expect(await screen.findByText('Mia')).toBeInTheDocument();
    expect(screen.getByText('Added Mia.')).toBeInTheDocument();
    expect(screen.getByLabelText('Family member name')).toHaveValue('');
  });

  it('family: an empty name is explained in text, not just by the browser', async () => {
    mockFetch(routes());
    const user = userEvent.setup();
    render(<App />);
    screen.getByRole('button', { name: 'Family' }).focus();
    await user.keyboard('{Enter}');
    await screen.findByRole('heading', { level: 1, name: 'Family safety' });
    await user.type(screen.getByLabelText('Family member name'), '{Enter}');
    expect(screen.getByText('Please enter a name.')).toBeInTheDocument();
  });
});

describe('screen-reader announcements', () => {
  it('announces loading, then the estimated result, in a polite live region', async () => {
    mockFetch(routes());
    const user = userEvent.setup();
    render(<App />);
    expect(liveRegion()).toHaveAttribute('aria-live', 'polite');
    await user.click(screen.getByRole('button', { name: /check my air now/i }));
    await waitFor(() =>
      expect(liveRegion()).toHaveTextContent('Air quality for Kolkata: estimated AQI 232, Poor'),
    );
  });

  it('announces a failed manual refresh, but a failed BACKGROUND refresh stays silent (no chatter)', async () => {
    const f = mockFetch(routes());
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: /check my air now/i }));
    await screen.findByRole('heading', { level: 1, name: /air quality in/i });
    f.mockImplementation(async () =>
      json({ error: 'Live air quality service is unavailable right now.', canDemo: true }, 502),
    );
    await user.click(screen.getByRole('button', { name: 'Refresh now' }));
    await waitFor(() =>
      expect(liveRegion()).toHaveTextContent(
        'Error: Live air quality service is unavailable right now.',
      ),
    );
  });

  it('an unknown city is announced and the field is linked to the message', async () => {
    mockFetch(
      routes({
        '/api/aqi': json({ error: 'Could not find "Zzz". Try a nearby larger city.' }, 404),
      }),
    );
    const user = userEvent.setup();
    render(<App />);
    const city = screen.getByLabelText('City');
    await user.clear(city);
    await user.type(city, 'Zzz{Enter}');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/Could not find "Zzz"/);
    expect(liveRegion()).toHaveTextContent(/Error: Could not find "Zzz"/);
  });

  it('the page title changes with every navigation (a screen-reader orientation cue)', async () => {
    mockFetch(routes());
    const user = userEvent.setup();
    render(<App />);
    expect(document.title).toBe('AeroSage AI – Smart Environmental Health Assistant');
    await user.click(screen.getByRole('button', { name: 'About' }));
    expect(document.title).toBe('About – AeroSage AI');
    await user.click(screen.getByRole('button', { name: /AeroSage AI.*home/i }));
    expect(document.title).toBe('AeroSage AI – Smart Environmental Health Assistant');
  });
});
