# Translations

Languages: `en` (source and fallback), `pt-BR`, `de`, `es`, `cs`. One folder per
language, one JSON file per namespace (`common`, `nav`, `auth`, `settings`, …).
A key missing in a language falls back to English; a key missing in English
shows the key and warns in the dev console.

## Using it

```jsx
import { useTranslation } from '../i18n';          // path relative to src/i18n
import Trans from '../i18n/Trans';
import { formatDate, formatNumber, getLocale } from '../i18n/format';

function Card({ count }) {
  const { t } = useTranslation('planner');          // bound namespace
  return (
    <>
      <h2>{t('week.title')}</h2>                     {/* planner:week.title */}
      <button>{t('common:actions.save')}</button>    {/* another namespace */}
      <p>{t('week.sessions', { count })}</p>         {/* week.sessions_one / _other (cs: _few, _many) */}
      <p>{t('week.greeting', { name: 'Ana' })}</p>   {/* "Hi {{name}}" */}
      <Trans i18nKey="planner:week.help" components={{ b: <strong /> }} />
      <span>{formatDate(new Date(), { day: 'numeric', month: 'short' })}</span>
    </>
  );
}
```

Outside React (utils, services): `import i18n from '../i18n'; i18n.t('planner:week.title')`.
Call it when the text is needed, never at module load: a constant built at
import time is frozen in whatever language was active then.

Rules:

- Every component that shows translated text calls `useTranslation` itself, so
  it re-renders when the language changes.
- Never translate values that are stored, compared or sent to the API
  (`sport: 'bike'`, `category: 'endurance'`, zone ids, enum values). Translate
  only the label shown for them.
- Dates and numbers: `formatDate` / `formatNumber` / `getLocale('en-GB')`
  instead of a hard-coded `'en-US'`. Pass the English locale the call site used
  before, so English output stays as it was.
- Adding a namespace: add `<ns>.json` to every language folder and list it in
  each `index.js`.
- `node scripts/check-i18n.js` checks that every key used in code exists in
  English, that no language has keys English lacks, that `{{placeholders}}` and
  `<tags>` match, and prints what is still untranslated.

## Voice

Short, plain, the way a coach talks to an athlete. Informal address: `du` (de),
`tú` (es), `você` (pt-BR); Czech uses polite `vy` forms in lower case, or
neutral phrasing where it reads better. No exclamation marks unless English has
one. Buttons are verbs in the infinitive (cs "Uložit", de "Speichern",
es "Guardar", pt-BR "Salvar").

## Glossary

Never translated: LaChart, LT1, LT2, LTP1, LTP2, OBLA, IAT, Dmax, FTP, CP, W′,
TSS, IF, NP, CTL, ATL, TSB, VO2max (es/pt-BR may write VO2máx), VLamax, HRV in
de/cs/en (es/pt-BR: VFC), RPE (pt-BR: PSE), W, W/kg, bpm, mmol/L, km/h, min/km,
Strava, Garmin, Zwift, Apple Health, Premium, sweet spot.

| English | pt-BR | de | es | cs |
|---|---|---|---|---|
| lactate test | teste de lactato | Laktattest | test de lactato | laktátový test |
| step test / ramp | teste incremental | Stufentest | test incremental | stupňovaný test |
| stage / step (of a test) | estágio | Stufe | escalón | stupeň |
| lactate threshold | limiar de lactato | Laktatschwelle | umbral de lactato | laktátový práh |
| aerobic threshold (LT1) | limiar aeróbio (LT1) | aerobe Schwelle (LT1) | umbral aeróbico (LT1) | aerobní práh (LT1) |
| anaerobic threshold (LT2) | limiar anaeróbio (LT2) | anaerobe Schwelle (LT2) | umbral anaeróbico (LT2) | anaerobní práh (LT2) |
| lactate curve | curva de lactato | Laktatkurve | curva de lactato | laktátová křivka |
| baseline lactate | lactato basal | Basislaktat | lactato basal | klidový laktát |
| training zones | zonas de treino | Trainingszonen | zonas de entrenamiento | tréninkové zóny |
| heart rate (HR) | frequência cardíaca (FC) | Herzfrequenz (HF) | frecuencia cardíaca (FC) | tepová frekvence (TF) |
| power | potência | Leistung | potencia | výkon |
| pace | pace (ritmo only in running prose) | Pace | ritmo | tempo |
| tempo (intensity) | tempo | Tempo | tempo | tempo |
| endurance (zone 2) | endurance | Grundlage (GA1) | resistencia / fondo | vytrvalost |
| threshold (session) | limiar | Schwelle | umbral | práh |
| recovery | recuperação | Erholung / Regeneration | recuperación | regenerace |
| training load | carga de treino | Trainingsbelastung | carga de entrenamiento | tréninková zátěž |
| fitness / fatigue / form | condicionamento / fadiga / forma | Fitness / Ermüdung / Form | forma física / fatiga / forma | kondice / únava / forma |
| workout / session | treino / sessão | Einheit / Training | entrenamiento / sesión | trénink |
| planned workout | treino planejado | geplante Einheit | entrenamiento planificado | plánovaný trénink |
| warm-up / cool-down | aquecimento / desaquecimento | Einfahren, Einlaufen (generic: Warm-up) / Ausfahren, Auslaufen (generic: Cool-down) | calentamiento / vuelta a la calma | rozcvičení (kolo: rozjetí) / vyklusání (kolo: vyjetí); generic: zahřátí / zklidnění |
| interval / rest | intervalo / descanso | Intervall / Pause | intervalo / descanso | interval / pauza |
| lap | volta | Runde | vuelta | kolo (úsek) |
| cadence | cadência | Trittfrequenz (run: Schrittfrequenz) | cadencia | kadence |
| elevation gain | altimetria / ganho de elevação | Höhenmeter | desnivel positivo | převýšení |
| athlete | atleta | Athlet | deportista | sportovec |
| coach | treinador | Trainer | entrenador | trenér |
| calendar | calendário | Kalender | calendario | kalendář |
| dashboard | painel | Dashboard | panel | přehled |
| settings | configurações | Einstellungen | ajustes | nastavení |
| subscription | assinatura | Abo | suscripción | předplatné |
| free trial | teste grátis | kostenlose Testphase | prueba gratuita | zkušební verze zdarma |
| sign in / sign up / sign out | entrar / criar conta / sair | anmelden / registrieren / abmelden | iniciar sesión / crear cuenta / cerrar sesión | přihlásit se / registrovat se / odhlásit se |
| cycling / running / swimming | ciclismo / corrida / natação | Radfahren / Laufen / Schwimmen | ciclismo / carrera / natación | kolo / běh / plavání |
| race | prova | Wettkampf | competición / carrera | závod |

## Prose in data modules: `content.json`

Coaching voices, daily lessons, plan features, readiness reasons and similar
sentences live in plain modules and pure helpers. They use
`tc('English sentence', vars)` from `src/i18n/content.js`; the English sentence
is the key in `locales/<lang>/content.json` (there is no English file). Edit the
English sentence and you must rename the key in all four files, otherwise that
line falls back to English. Use this only for such modules: interface text in
components belongs in `t()` keys. `check-i18n.js` compares the four files and
literal `tc()` calls; `src/i18n/content.test.js` covers the data modules.
