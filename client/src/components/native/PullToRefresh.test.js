import React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import PullToRefresh from './PullToRefresh';

jest.mock('../../utils/haptics', () => ({ haptic: jest.fn() }));

let host;
let root;
let card;
let gap;
let scroller;

function fire(type, x, y) {
  const e = new Event(type, { bubbles: true });
  e.touches = type === 'touchend' ? [] : [{ clientX: x, clientY: y }];
  act(() => { card.dispatchEvent(e); });
}
function pull(toX, toY) {
  fire('touchstart', 100, 100);
  fire('touchmove', (100 + toX) / 2, (100 + toY) / 2);
  fire('touchmove', toX, toY);
  fire('touchend');
}
function setup(onRefresh) {
  // eslint-disable-next-line testing-library/no-unnecessary-act -- this is react-dom, not Testing Library
  act(() => { root.render(<div id="nl-content-scroll"><div><PullToRefresh onRefresh={onRefresh} /><p>card</p></div></div>); });
  card = host.querySelector('p');
  gap = host.querySelector('[data-testid="pull-to-refresh"]');
  scroller = host.querySelector('#nl-content-scroll');
}
const busy = () => gap.getAttribute('aria-busy');

beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  jest.useFakeTimers();
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  jest.useRealTimers();
});

it('refreshes once per pull and holds the gap open until it is done', async () => {
  let finish;
  const onRefresh = jest.fn(() => new Promise((r) => { finish = r; }));
  setup(onRefresh);
  pull(102, 210);
  expect(onRefresh).toHaveBeenCalledTimes(1);
  expect(busy()).toBe('true');
  expect(gap.style.height).toBe('56px');
  pull(102, 210);
  expect(onRefresh).toHaveBeenCalledTimes(1);
  await act(async () => { finish(); jest.advanceTimersByTime(700); });
  expect(busy()).toBe('false');
  expect(gap.style.height).toBe('0px');
  pull(102, 210);
  expect(onRefresh).toHaveBeenCalledTimes(2);
});

it('leaves a short pull, a sideways swipe and a scrolled page alone', () => {
  const onRefresh = jest.fn(() => Promise.resolve());
  setup(onRefresh);
  pull(100, 150);
  pull(300, 220);
  scroller.scrollTop = 40;
  pull(100, 260);
  expect(onRefresh).not.toHaveBeenCalled();
});

it('closes the gap after a refresh that failed', async () => {
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  setup(() => Promise.reject(new Error('offline')));
  pull(100, 220);
  await act(async () => { jest.advanceTimersByTime(700); });
  expect(busy()).toBe('false');
  warn.mockRestore();
});
