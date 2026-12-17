import tc, { tcFn } from './content';
import { setLanguage, __addResources, __resetI18nForTests } from './index';
import { COACHING_STYLES, READINESS_META, READINESS_STATES } from '../constants/coachingStyles';
import { FREE_FEATURES, PLAN_FEATURES, TRACKS } from '../constants/planFeatures';
import { TSB_STATUS_BANDS } from '../utils/formFitnessMetrics';
import { DAILY_LESSONS } from '../content/dailyLessons';
import cs from '../locales/cs';
import de from '../locales/de';
import es from '../locales/es';
import ptBR from '../locales/pt-BR';

const BUNDLES = { cs, de, es, 'pt-BR': ptBR };

function everySentence() {
  const out = [];
  COACHING_STYLES.forEach((s) => {
    out.push(s.label, s.blurb, s.greeting('{{name}}'), s.greeting(''), ...s.restLine);
    READINESS_STATES.forEach((k) => out.push(...s.headline[k], ...s.frame[k]));
    out.push(
      s.hardOnTired.strained('{{title}}'), s.hardOnTired.productive('{{title}}'),
      s.bodySays.high('{{reasons}}'), s.bodySays.watch('{{reasons}}', '{{title}}'),
    );
  });
  READINESS_STATES.forEach((k) => out.push(READINESS_META[k].label, READINESS_META[k].fact));
  TSB_STATUS_BANDS.forEach((b) => out.push(b.label, b.hint));
  out.push(...Object.values(TRACKS).map((t) => t.label), ...FREE_FEATURES);
  Object.values(PLAN_FEATURES).forEach((p) => {
    out.push(...p.valueLines.map((v) => v.text));
    p.groups.forEach((g) => out.push(...g.items));
  });
  DAILY_LESSONS.forEach((l) => out.push(l.tag, l.title, l.body));
  return [...new Set(out.filter(Boolean))];
}

beforeEach(() => { __resetI18nForTests(); localStorage.clear(); });

test.each(Object.keys(BUNDLES))('%s translates every sentence in the data modules', (lang) => {
  const missing = everySentence().filter((s) => !BUNDLES[lang].content[s]);
  expect(missing).toEqual([]);
});

test('English passes through, other languages translate and interpolate', async () => {
  const vars = { pct: 12 };
  expect(tc('HRV {{pct}}% below your usual', vars)).toBe('HRV 12% below your usual');
  __addResources('cs', cs);
  await setLanguage('cs');
  expect(tc('HRV {{pct}}% below your usual', vars)).toBe('HRV o 12 % pod vaším běžným');
  expect(tc('a sentence nobody translated')).toBe('a sentence nobody translated');
  expect(tcFn((name) => `Good morning, ${name}!`, 'name', 'Eva')).toBe('Dobré ráno, Eva!');
});
