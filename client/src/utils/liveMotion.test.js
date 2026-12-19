import React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { useCountUp } from './liveMotion';

function Shown({ value }) {
  return <span>{String(useCountUp(value))}</span>;
}

test('count-up lands on the value; non-numbers pass through', () => {
  const el = document.createElement('div');
  const root = createRoot(el);
  const show = (ui) => root.render(ui);
  act(() => { show(<Shown value={42} />); });
  expect(el.textContent).toBe('42');
  act(() => { show(<Shown value="–" />); });
  expect(el.textContent).toBe('–');
  act(() => { root.unmount(); });
});
