/**
 * A coach opening an athlete's ride saw it split by the coach's own zones.
 * The zones are those of whoever did the session.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import TimeInZonesBar from './TimeInZonesBar';
import { OPEN_TRAINING_ZONES_MODAL_EVENT, zonesProfileFor } from '../../utils/trainingZonesSetup';

const zones = (lt2) => ({
  lt2,
  zone1: { min: 0, max: lt2 * 0.55 },
  zone2: { min: lt2 * 0.55, max: lt2 * 0.75 },
  zone3: { min: lt2 * 0.75, max: lt2 * 0.9 },
  zone4: { min: lt2 * 0.9, max: lt2 * 1.05 },
  zone5: { min: lt2 * 1.05, max: lt2 * 2 },
});
const COACH = { _id: 'c1', role: 'coach', powerZones: { cycling: zones(400) } };
const ATHLETE = { _id: 'a1', powerZones: { cycling: zones(200) } };
// 200 W: the athlete's threshold, the coach's recovery.
const RIDE = Array.from({ length: 120 }, () => ({ power: 200 }));

let host; let root;
beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });
// eslint-disable-next-line testing-library/no-unnecessary-act -- react-dom root, not Testing Library
const show = (props) => act(() => root.render(<TimeInZonesBar records={RIDE} sport="Ride" {...props} />));

test('the session is read against the athlete, not the coach looking at it', () => {
  const profile = zonesProfileFor({ viewingSomeoneElse: true, athleteProfile: ATHLETE, viewer: COACH });
  show({ authUser: profile, athleteId: 'a1' });
  expect(host.textContent).toContain('FTP 200 W');
  expect(host.querySelector('[title^="Z4"]')).not.toBeNull();
  expect(host.querySelector('[title^="Z2"]')).toBeNull();
});

test('no athlete profile yet means no zones, never the viewer\'s', () => {
  expect(zonesProfileFor({ viewingSomeoneElse: true, athleteProfile: null, viewer: COACH })).toBeNull();
  expect(zonesProfileFor({ viewingSomeoneElse: false, athleteProfile: null, viewer: COACH })).toBe(COACH);
});

test('"set up zones" opens the athlete\'s zones', () => {
  const asked = [];
  const listen = (e) => asked.push(e.detail);
  window.addEventListener(OPEN_TRAINING_ZONES_MODAL_EVENT, listen);
  const bare = { _id: 'a1', powerZones: {} };
  show({ authUser: bare, athleteId: 'a1' });
  const buttons = host.querySelectorAll('button');
  act(() => { buttons[buttons.length - 1].click(); });
  window.removeEventListener(OPEN_TRAINING_ZONES_MODAL_EVENT, listen);
  expect(asked).toHaveLength(1);
  expect(asked[0]).toMatchObject({ athleteId: 'a1', profile: bare });
});
