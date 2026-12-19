/**
 * Saving a finished activity as a template asks for sport and difficulty too;
 * the plan modal's save asks for neither and must keep sending what it did.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import SaveTemplateDialog from './SaveTemplateDialog';

let container;
let root;
beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = '';
});

const show = (ui) => root.render(ui);

const submit = () => {
  const form = document.body.querySelector('form');
  act(() => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
};

test('from an activity: sport and difficulty are asked and sent', () => {
  const saved = [];
  act(() => {
    show(
      <SaveTemplateDialog
        initialName="Bike LT2 5×8min"
        initialCategory="lt2"
        categories={[{ id: 'lt2', label: 'LT2' }]}
        initialSport="bike"
        sportOptions={['bike', 'run', 'swim']}
        initialDifficulty="moderate"
        difficulties={['easy', 'moderate', 'hard']}
        note="Steps: 4"
        onSave={(p) => saved.push(p)}
        onClose={() => {}}
      />,
    );
  });
  const radios = [...document.body.querySelectorAll('[role="radio"]')];
  expect(radios).toHaveLength(3);
  expect(radios[1].getAttribute('aria-checked')).toBe('true');
  act(() => { radios[2].click(); });
  expect(document.body.textContent).toContain('Steps: 4');

  submit();
  expect(saved).toEqual([{
    name: 'Bike LT2 5×8min', category: 'lt2', description: '', comment: '',
    difficulty: 'hard', sport: 'bike',
  }]);
});

test('from the plan modal: nothing new is asked or sent', () => {
  const saved = [];
  act(() => {
    show(<SaveTemplateDialog initialName="Tempo" onSave={(p) => saved.push(p)} onClose={() => {}} />);
  });
  expect(document.body.querySelectorAll('[role="radio"]')).toHaveLength(0);
  submit();
  expect(saved).toEqual([{ name: 'Tempo', category: '', description: '', comment: '' }]);
});
