/**
 * RacePlanWizard — which race, how much time, how fit. The rest is worked out.
 *
 * Three short steps rather than one long form: the race, the hours and level,
 * the week. Every answer arrives filled in from the athlete's own training, so
 * someone who trusts the numbers only has to name a race.
 *
 * Builds a draft and hands it over; nothing here writes to the server. A race
 * typed in here is saved together with the plan, not before it.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CheckIcon, MinusIcon, PlusIcon } from '@heroicons/react/24/outline';
import SportIcon from '../shared/SportIcon';
import { useTranslation } from '../../i18n';
import { formatDate, formatNumber, weekdayNames } from '../../i18n/format';
import { getRaceEvents } from '../../services/api';
import { localCalendarDateKey } from '../../utils/calendarDateKeys';
import {
  LEVELS, LEVEL_DEFAULTS, MAX_PLAN_WEEKS, MIN_PLAN_WEEKS, PLAN_SPORTS, RACE_LENGTHS, RAMPS,
  buildRacePlanDraft, defaultStart, estimateLevel, weeksToRace,
} from '../../utils/racePlan';
import { setLabel } from '../../utils/raceSessionSets';

const RACE_SPORTS = ['run', 'bike', 'swim', 'triathlon', 'other'];
const HOURS_PER_SESSION = { bike: 1.6, run: 0.95, swim: 0.9 };

/** The least the race sport gets of the week's hours. */
const RACE_SPORT_SHARE = 0.45;

const half = (x) => Math.max(0.5, Math.round(x * 2) / 2);
const keyOf = (r) => String(r._id || r.localId);
/** A race stored at midnight UTC and one typed as a plain date are the same day. */
const raceDay = (r) => (/^\d{4}-\d{2}-\d{2}$/.test(String(r.date)) ? r.date : localCalendarDateKey(new Date(r.date)));

function Stepper({ value, onChange, step = 1, min = 0, max = 40, suffix, label }) {
  const set = (v) => onChange(Math.max(min, Math.min(max, Math.round(v * 10) / 10)));
  const btn = 'w-9 h-9 flex items-center justify-center rounded-lg text-gray-600 hover:bg-gray-100 disabled:opacity-30 touch-manipulation';
  return (
    <div className="inline-flex items-center rounded-xl border border-gray-200 bg-white" role="group" aria-label={label}>
      <button type="button" className={btn} onClick={() => set(value - step)} disabled={value <= min} aria-label={`${label} −`}>
        <MinusIcon className="w-4 h-4" />
      </button>
      <span className="min-w-[3.25rem] text-center text-sm font-semibold text-gray-900 tabular-nums">{formatNumber(value)}{suffix}</span>
      <button type="button" className={btn} onClick={() => set(value + step)} disabled={value >= max} aria-label={`${label} +`}>
        <PlusIcon className="w-4 h-4" />
      </button>
    </div>
  );
}

function Choice({ options, value, onChange, label }) {
  return (
    <div className={options.length === 4 ? 'grid grid-cols-2 sm:grid-cols-4 gap-1.5' : 'flex flex-wrap gap-1.5'} role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={value === o.id}
          onClick={() => onChange(o.id)}
          className={`flex-1 min-w-[5.5rem] rounded-xl border px-2 py-2 text-center touch-manipulation transition-colors ${
            value === o.id
              ? 'border-primary bg-primary/10 text-primary'
              : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300'
          }`}
        >
          <span className="block text-xs font-semibold leading-tight">{o.label}</span>
          {o.hint ? <span className="block text-[10px] opacity-70 leading-tight mt-0.5">{o.hint}</span> : null}
        </button>
      ))}
    </div>
  );
}

const Heading = ({ children }) => (
  <div className="text-xs font-semibold text-gray-700 mb-1.5">{children}</div>
);

/** Sports, their share of the hours and sessions, from what the athlete does. */
function sportsFrom(profile, raceSport, hours) {
  const bySport = new Map((profile?.sports || []).map((s) => [s.sport, s]));
  const wanted = PLAN_SPORTS.filter((s) => (raceSport === 'triathlon' ? true : s === raceSport)
    || (bySport.get(s)?.share || 0) >= 10);
  const enabled = wanted.length ? wanted : ['run'];
  const raw = Object.fromEntries(PLAN_SPORTS.map((s) => {
    if (!enabled.includes(s)) return [s, 0];
    const cold = raceSport === 'triathlon' ? { bike: 50, run: 30, swim: 20 }[s] : s === raceSport ? 60 : 20;
    return [s, bySport.get(s)?.share || cold];
  }));
  // A plan for a running race has to be mostly about running, whatever the
  // athlete has been doing: the race sport gets a fair part of the hours.
  const others = PLAN_SPORTS.reduce((n, s) => n + (s === raceSport ? 0 : raw[s]), 0);
  if (enabled.includes(raceSport) && others > 0) {
    raw[raceSport] = Math.max(raw[raceSport], (others * RACE_SPORT_SHARE) / (1 - RACE_SPORT_SHARE));
  }
  const sum = Object.values(raw).reduce((a, b) => a + b, 0) || 1;
  return PLAN_SPORTS.map((sport) => {
    const share = Math.round((raw[sport] / sum) * 20) * 5;
    const known = bySport.get(sport)?.sessionsPerWeek;
    const guess = Math.floor((hours * (share || 20)) / 100 / HOURS_PER_SESSION[sport]);
    return {
      sport,
      enabled: enabled.includes(sport),
      share: enabled.includes(sport) ? Math.max(5, share) : 20,
      sessions: Math.max(sport === raceSport ? 3 : 1, Math.min(6, Math.round(sport === raceSport ? Math.max(known || 0, guess) : guess))),
    };
  });
}

export default function RacePlanWizard({
  profile = null,
  ctl = null,
  /** The training history is still on its way: do not call it missing yet. */
  loading = false,
  athleteId = null,
  lastTestDate = null,
  initial = null,
  initialRaceId = null,
  isMobile = false,
  onBuild,
  onCancel,
  /** The next questions start at the top, not where the last ones ended. */
  onStep,
}) {
  const { t } = useTranslation('planner');
  const estimate = useMemo(() => estimateLevel(profile, ctl), [profile, ctl]);
  const now = profile?.perWeek?.hours || null;
  const startDate = useMemo(() => defaultStart(), []);

  const [step, setStepState] = useState(0);
  const setStep = (next) => { setStepState(next); onStep?.(); };
  const [races, setRaces] = useState(initial?.newRaces || []);
  const [racesLoaded, setRacesLoaded] = useState(false);
  const [mainId, setMainId] = useState(initial?.mainId || null);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ name: '', date: '', sport: 'run' });

  const startLevel = initial?.level || estimate?.level || 'beginner';
  const hoursFor = (level) => (now
    ? [half(now * 0.85), half(Math.max(now * 1.35, profile?.biggestWeekHours || 0, now + 1))]
    : LEVEL_DEFAULTS[level].hours);
  const [level, setLevel] = useState(startLevel);
  const [raceLength, setRaceLength] = useState(initial?.raceLength || 'medium');
  const [hours, setHours] = useState(initial?.hours || hoursFor(startLevel));
  const [ramp, setRamp] = useState(initial?.ramp || (startLevel === 'beginner' ? 'careful' : 'normal'));
  const [recoveryEvery, setRecoveryEvery] = useState(initial?.recoveryEvery || LEVEL_DEFAULTS[startLevel].recoveryEvery);
  const [sports, setSports] = useState(initial?.sports || null);
  const [restDays, setRestDays] = useState(initial?.restDays || [0]);
  const [longDay, setLongDay] = useState(initial?.longDay ?? 5);
  const [tests, setTests] = useState(initial?.tests ?? true);

  // What the athlete has changed by hand stays; a better guess arriving with
  // the training history replaces only what they have not touched.
  const touched = useRef(new Set(initial ? ['level', 'hours', 'sports', 'pace'] : []));
  const applyLevel = (next) => {
    setLevel(next);
    if (!touched.current.has('hours')) setHours(hoursFor(next));
    if (!touched.current.has('pace')) {
      setRamp(next === 'beginner' ? 'careful' : 'normal');
      setRecoveryEvery(LEVEL_DEFAULTS[next].recoveryEvery);
    }
  };
  const estimated = estimate?.level || null;
  useEffect(() => {
    if (touched.current.has('level') || !estimated) return;
    applyLevel(estimated);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [estimated, now]);

  useEffect(() => {
    let alive = true;
    getRaceEvents(athleteId, { from: new Date(new Date().setHours(0, 0, 0, 0)).toISOString() })
      .then(({ data }) => {
        if (!alive) return;
        const saved = (Array.isArray(data) ? data : []).filter((r) => r?.date);
        setRaces((prev) => [...saved, ...prev.filter((r) => r.localId)]);
        setMainId((cur) => {
          if (cur) return cur;
          const pick = saved.find((r) => String(r._id) === String(initialRaceId))
            || saved.find((r) => r.priority === 'A') || saved[0];
          return pick ? String(pick._id) : null;
        });
      })
      .catch(() => {})
      .finally(() => { if (alive) setRacesLoaded(true); });
    return () => { alive = false; };
  }, [athleteId, initialRaceId]);

  const sorted = useMemo(() => [...races].sort((a, b) => raceDay(a).localeCompare(raceDay(b))), [races]);
  const main = races.find((r) => keyOf(r) === mainId) || null;
  const raceSport = RACE_SPORTS.includes(main?.sport) ? main.sport : 'other';
  const total = main ? weeksToRace(startDate, raceDay(main)) : 0;
  // A race further off than a plan can be long starts its plan later.
  const planStart = useMemo(() => {
    if (total <= MAX_PLAN_WEEKS) return startDate;
    const d = new Date(`${startDate}T12:00:00`);
    d.setDate(d.getDate() + (total - MAX_PLAN_WEEKS) * 7);
    return localCalendarDateKey(d);
  }, [startDate, total]);
  const tooClose = Boolean(main) && total < MIN_PLAN_WEEKS;

  const guessedSports = useMemo(() => sportsFrom(profile, raceSport, hours[1]), [profile, raceSport, hours]);
  const rows = sports || guessedSports;
  const active = rows.filter((r) => r.enabled);
  // Said out loud when the plan asks for clearly more of a sport than they do now.
  const habit = profile?.sports?.find((s) => s.sport === raceSport)?.share || 0;
  const raceRow = active.find((r) => r.sport === raceSport);
  const moreThanNow = Boolean(!sports && now && raceRow && raceRow.share >= habit + 10);
  const patchSport = (sport, next) => {
    touched.current.add('sports');
    setSports(rows.map((r) => (r.sport === sport ? { ...r, ...next } : r)));
  };
  const shareSum = active.reduce((n, r) => n + r.share, 0) || 1;

  const addRace = () => {
    if (!form.name.trim() || !form.date) return;
    const race = { localId: `new-${Date.now()}`, name: form.name.trim(), date: form.date, sport: form.sport };
    setRaces((prev) => [...prev, race]);
    if (!main) setMainId(race.localId);
    setForm({ name: '', date: '', sport: form.sport });
    setAdding(false);
  };
  const formOpen = adding || (racesLoaded && races.length === 0);

  const titleOf = (s) => {
    const label = setLabel(s);
    if (label) return `${t(`racePlan.titles.${s.key}`)} ${label}`;
    if (s.key === 'test') return `${t('racePlan.titles.test')} · ${t(`raceSports.${s.testSport}`)}`;
    return t(`racePlan.titles.${s.sport}_${s.key}`);
  };

  const build = () => {
    const date = raceDay(main);
    const draft = buildRacePlanDraft({
      startDate: planStart,
      raceDate: date,
      raceName: main.name,
      name: t('racePlan.planName', { race: main.name }),
      raceSport,
      raceLength,
      level,
      minHours: hours[0],
      maxHours: hours[1],
      currentHours: now,
      ramp: RAMPS[ramp],
      recoveryEvery,
      sports: active,
      restDays,
      longDay,
      tests,
      lastTestDate,
      otherRaces: races.filter((r) => keyOf(r) !== mainId)
        .map((r) => ({ date: raceDay(r), priority: r.priority === 'C' ? 'C' : 'B' })),
      titleOf,
    });
    if (!draft) return;
    onBuild({
      ...draft,
      newRaces: races.filter((r) => r.localId).map((r) => ({
        name: r.name, date: r.date, sport: r.sport, priority: keyOf(r) === mainId ? 'A' : 'B',
      })),
      asked: { minHours: hours[0], maxHours: hours[1], currentHours: now },
      inputs: {
        mainId, newRaces: races.filter((r) => r.localId), level, raceLength, hours, ramp,
        recoveryEvery, sports: rows, restDays, longDay, tests,
      },
    });
  };

  const dayNames = weekdayNames('short', 'en-GB');
  const steps = [t('racePlan.steps.race'), t('racePlan.steps.level'), t('racePlan.steps.week')];
  const ready = [
    Boolean(main) && !tooClose,
    hours[1] >= hours[0],
    active.length > 0 && restDays.length < 7 && !restDays.includes(longDay),
  ];
  const field = 'rounded-lg border border-gray-200 bg-white text-gray-900 px-2.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30';

  return (
    <section className={`bg-white rounded-2xl border border-gray-200 ${isMobile ? 'p-3' : 'p-5'}`} aria-label={t('racePlan.title')}>
      <h3 className={`${isMobile ? 'text-base' : 'text-lg'} font-bold text-gray-900`}>{t('racePlan.title')}</h3>
      <ol className="mt-2 mb-4 flex gap-1.5">
        {steps.map((label, i) => (
          <li key={label} className="flex-1">
            <button
              type="button"
              onClick={() => setStep(i)}
              disabled={i > step && !ready.slice(0, i).every(Boolean)}
              aria-current={i === step ? 'step' : undefined}
              className="w-full text-left disabled:cursor-default"
            >
              <span className={`block h-1 rounded-full ${i <= step ? 'bg-primary' : 'bg-gray-200'}`} />
              <span className={`block mt-1 text-[11px] font-semibold ${i === step ? 'text-gray-900' : 'text-gray-400'}`}>{label}</span>
            </button>
          </li>
        ))}
      </ol>

      {step === 0 && (
        <div className="space-y-4">
          <div>
            <Heading>{t('racePlan.mainRace')}</Heading>
            <div className="space-y-1.5" role="radiogroup" aria-label={t('racePlan.mainRace')}>
              {sorted.map((r) => {
                const on = keyOf(r) === mainId;
                return (
                  <button
                    key={keyOf(r)}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => setMainId(keyOf(r))}
                    className={`w-full flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left touch-manipulation ${
                      on ? 'border-primary bg-primary/5' : 'border-gray-200 bg-white'
                    }`}
                  >
                    <span className={`w-5 h-5 shrink-0 rounded-full border flex items-center justify-center ${on ? 'border-primary bg-primary text-white' : 'border-gray-300'}`}>
                      {on ? <CheckIcon className="w-3.5 h-3.5" /> : null}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold text-gray-900 truncate">{r.name}</span>
                      <span className="block text-[11px] text-gray-500">
                        {formatDate(new Date(`${raceDay(r)}T12:00:00`), { day: 'numeric', month: 'long', year: 'numeric' })}
                        {r.sport ? ` · ${t(`raceSports.${r.sport}`)}` : ''}
                      </span>
                    </span>
                    <span className={`text-[10px] font-semibold shrink-0 ${on ? 'text-primary' : 'text-gray-400'}`}>
                      {on ? t('racePlan.main') : t('racePlan.secondary')}
                    </span>
                  </button>
                );
              })}
            </div>
            {sorted.length > 1 ? <p className="mt-1.5 text-[11px] text-gray-500">{t('racePlan.secondaryHint')}</p> : null}

            {formOpen ? (
              <div className="mt-2 rounded-xl bg-gray-50 p-3 space-y-2">
                <input
                  type="text"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder={t('racePlan.raceName')}
                  aria-label={t('racePlan.raceName')}
                  className={`w-full ${field}`}
                />
                <div className="flex gap-2">
                  <input
                    type="date"
                    value={form.date}
                    min={localCalendarDateKey(new Date())}
                    onChange={(e) => setForm({ ...form, date: e.target.value })}
                    aria-label={t('racePlan.raceDate')}
                    className={`flex-1 min-w-0 ${field}`}
                  />
                  <select
                    value={form.sport}
                    onChange={(e) => setForm({ ...form, sport: e.target.value })}
                    aria-label={t('racePlan.raceSport')}
                    className={`flex-1 min-w-0 ${field}`}
                  >
                    {RACE_SPORTS.map((s) => <option key={s} value={s}>{t(`raceSports.${s}`)}</option>)}
                  </select>
                </div>
                <div className="flex justify-end gap-2">
                  {races.length > 0 ? (
                    <button type="button" onClick={() => setAdding(false)} className="px-3 py-1.5 text-xs font-semibold text-gray-500">
                      {t('common:actions.cancel')}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={addRace}
                    disabled={!form.name.trim() || !form.date}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-primary text-white disabled:opacity-40"
                  >
                    {t('racePlan.addRace')}
                  </button>
                </div>
              </div>
            ) : (
              <button type="button" onClick={() => setAdding(true)} className="mt-2 text-xs font-semibold text-primary">
                + {t('racePlan.addAnother')}
              </button>
            )}
          </div>

          <div>
            <Heading>{t('racePlan.raceLength')}</Heading>
            <Choice
              label={t('racePlan.raceLength')}
              value={raceLength}
              onChange={setRaceLength}
              options={RACE_LENGTHS.map((id) => ({ id, label: t(`racePlan.lengths.${id}`) }))}
            />
          </div>

          {tooClose ? (
            <p className="text-xs text-amber-600">{t('racePlan.tooClose', { count: MIN_PLAN_WEEKS })}</p>
          ) : main ? (
            <p className="text-xs text-gray-500">
              {t('racePlan.span', {
                count: Math.min(total, MAX_PLAN_WEEKS),
                date: formatDate(new Date(`${planStart}T12:00:00`), { day: 'numeric', month: 'long' }),
              })}
            </p>
          ) : null}
        </div>
      )}

      {step === 1 && (
        <div className="space-y-4">
          <div>
            <Heading>{t('racePlan.level')}</Heading>
            <p className="text-xs text-gray-500 mb-2">
              {!estimate
                ? t(loading ? 'common:status.loading' : 'racePlan.noEstimate')
                : t(estimate.confident ? 'racePlan.estimate' : 'racePlan.estimateWeak', {
                  count: estimate.weeks,
                  level: t(`racePlan.levels.${estimate.level}`).toLowerCase(),
                  hours: formatNumber(estimate.hours, { maximumFractionDigits: 1 }),
                  tss: estimate.tss,
                })}
              {estimate?.ctl ? ` ${t('racePlan.estimateFitness', { ctl: estimate.ctl })}` : ''}
            </p>
            <Choice
              label={t('racePlan.level')}
              value={level}
              onChange={(id) => { touched.current.add('level'); applyLevel(id); }}
              options={LEVELS.map((id) => ({
                id,
                label: t(`racePlan.levels.${id}`),
                hint: id === estimate?.level ? t('racePlan.yourEstimate') : t(`racePlan.levelHints.${id}`),
              }))}
            />
          </div>

          <div className="flex flex-wrap gap-x-6 gap-y-3">
            {[0, 1].map((i) => (
              <div key={i}>
                <Heading>{t(i === 0 ? 'racePlan.minHours' : 'racePlan.maxHours')}</Heading>
                <Stepper
                  label={t(i === 0 ? 'racePlan.minHours' : 'racePlan.maxHours')}
                  value={hours[i]}
                  step={0.5}
                  min={1}
                  max={30}
                  suffix=" h"
                  onChange={(v) => {
                    touched.current.add('hours');
                    setHours(i === 0 ? [v, Math.max(v, hours[1])] : [Math.min(v, hours[0]), v]);
                  }}
                />
              </div>
            ))}
          </div>

          <div>
            <Heading>{t('racePlan.ramp')}</Heading>
            <Choice
              label={t('racePlan.ramp')}
              value={ramp}
              onChange={(id) => { touched.current.add('pace'); setRamp(id); }}
              options={Object.keys(RAMPS).map((id) => ({
                id,
                label: t(`racePlan.ramps.${id}`),
                hint: t('racePlan.rampHint', { pct: Math.round(RAMPS[id] * 100) }),
              }))}
            />
          </div>

          <div>
            <Heading>{t('racePlan.recovery')}</Heading>
            <Choice
              label={t('racePlan.recovery')}
              value={recoveryEvery}
              onChange={(id) => { touched.current.add('pace'); setRecoveryEvery(id); }}
              options={[3, 4].map((id) => ({ id, label: t(`racePlan.recoveryEvery${id}`) }))}
            />
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="space-y-4">
          <div>
            <Heading>{t('racePlan.sports')}</Heading>
            <div className="space-y-1.5">
              {rows.map((r) => (
                <div key={r.sport} className={`rounded-xl border px-3 py-2 ${r.enabled ? 'border-gray-200 bg-white' : 'border-gray-100 bg-gray-50'}`}>
                  <label className="flex items-center gap-2.5 cursor-pointer min-h-[2rem]">
                    <input
                      type="checkbox"
                      checked={r.enabled}
                      onChange={(e) => patchSport(r.sport, { enabled: e.target.checked })}
                      className="h-4 w-4 rounded border-gray-300 text-primary focus:ring-primary/40"
                    />
                    <SportIcon sport={r.sport} className="w-4 h-4" />
                    <span className="text-sm font-semibold text-gray-900 flex-1">{t(`sports.${r.sport}`)}</span>
                    {r.enabled ? (
                      <span className="text-[11px] text-gray-500 tabular-nums">
                        {t('racePlan.shareHours', { pct: Math.round((r.share / shareSum) * 100), hours: formatNumber((hours[1] * r.share) / shareSum, { maximumFractionDigits: 1 }) })}
                      </span>
                    ) : null}
                  </label>
                  {r.enabled ? (
                    <div className="mt-1.5 flex flex-wrap items-center gap-2">
                      <Stepper
                        label={t('racePlan.sessions')}
                        value={r.sessions}
                        min={1}
                        max={Math.max(1, 7 - restDays.length)}
                        suffix="×"
                        onChange={(v) => patchSport(r.sport, { sessions: v })}
                      />
                      <span className="text-[11px] text-gray-500 mr-2">{t('racePlan.perWeek')}</span>
                      {active.length > 1 ? (
                        <input
                          type="range"
                          min={5}
                          max={90}
                          step={5}
                          value={r.share}
                          onChange={(e) => patchSport(r.sport, { share: Number(e.target.value) })}
                          aria-label={t('racePlan.share', { sport: t(`sports.${r.sport}`) })}
                          className="flex-1 min-w-[7rem] accent-primary"
                        />
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
            {moreThanNow ? (
              <p className="mt-1.5 text-[11px] text-amber-700">
                {t('racePlan.moreThanNow', { sport: t(`raceSports.${raceSport}`), now: Math.round(habit), plan: raceRow.share })}
              </p>
            ) : null}
          </div>

          <div>
            <Heading>{t('racePlan.trainingDays')}</Heading>
            <div className="grid grid-cols-7 gap-1">
              {dayNames.map((name, d) => {
                const off = restDays.includes(d);
                return (
                  <button
                    key={name}
                    type="button"
                    aria-pressed={!off}
                    onClick={() => {
                      const next = off ? restDays.filter((x) => x !== d) : [...restDays, d];
                      if (next.length === 7) return;
                      setRestDays(next);
                      if (next.includes(longDay)) setLongDay([5, 6, 4, 3, 2, 1, 0].find((x) => !next.includes(x)));
                    }}
                    className={`py-2.5 rounded-lg text-xs font-semibold touch-manipulation ${off ? 'bg-gray-100 text-gray-400' : 'bg-primary/10 text-primary'}`}
                  >
                    {name}
                  </button>
                );
              })}
            </div>
            <p className="mt-1 text-[11px] text-gray-500">{t('racePlan.trainingDaysHint')}</p>
          </div>

          <label className="flex items-center justify-between gap-3">
            <span className="text-xs font-semibold text-gray-700">{t('racePlan.longDay')}</span>
            <select value={longDay} onChange={(e) => setLongDay(Number(e.target.value))} className={field}>
              {dayNames.map((name, d) => (restDays.includes(d) ? null : <option key={name} value={d}>{weekdayNames('long', 'en-GB')[d]}</option>))}
            </select>
          </label>

          <label className="flex items-start gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={tests}
              onChange={(e) => setTests(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-gray-300 text-primary focus:ring-primary/40"
            />
            <span>
              <span className="block text-xs font-semibold text-gray-700">{t('racePlan.tests')}</span>
              <span className="block text-[11px] text-gray-500">{t('racePlan.testsHint')}</span>
            </span>
          </label>
        </div>
      )}

      <div className="mt-5 pt-3 border-t border-gray-100 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => (step === 0 ? onCancel?.() : setStep(step - 1))}
          className="px-3 py-2 text-sm font-semibold text-gray-500 hover:text-gray-700"
        >
          {step === 0 ? t('common:actions.cancel') : t('common:actions.back')}
        </button>
        <button
          type="button"
          onClick={() => (step < 2 ? setStep(step + 1) : build())}
          disabled={!ready[step] || (step === 2 && !ready.every(Boolean))}
          className="px-5 py-2.5 rounded-xl text-sm font-semibold bg-primary text-white hover:bg-primary-dark disabled:opacity-40"
        >
          {step < 2 ? t('common:actions.next') : t('racePlan.build')}
        </button>
      </div>
    </section>
  );
}
