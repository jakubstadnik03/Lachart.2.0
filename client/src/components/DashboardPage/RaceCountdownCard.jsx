/**
 * RaceCountdownCard — TrainingPeaks-style race planning on the dashboard.
 * Shows the countdown to the next race, its fitness (CTL) target vs the
 * athlete's current fitness, taper hints, and a list of upcoming races.
 */
import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { XMarkIcon } from '@heroicons/react/24/outline';
import { getRaceEvents, createRaceEvent, deleteRaceEvent, updateRaceEvent, getRaceTaperPreview, applyRaceTaper } from '../../services/api';
import { useAuth } from '../../context/AuthProvider';
import { syncRaceLocalNotifications } from '../../utils/raceLocalNotifications';
import { daysUntilRace, recommendedTaperTss, sumWeekPlannedTss } from '../../utils/trainingInsights';
import RaceDetailModal from '../Calendar/RaceDetailModal';
import i18n, { useTranslation } from '../../i18n';
import { getLocale } from '../../i18n/format';

const SPORTS = ['run', 'bike', 'swim', 'triathlon', 'hyrox', 'other'];
/** Label for a race's stored sport; values outside the closed set are shown as stored. */
function sportLabel(sport, t) {
  return SPORTS.includes(sport) ? t(`race.sports.${sport}`) : sport;
}
const PRIORITY_COLOR = { A: '#E05347', B: '#F59E0B', C: '#599FD0' };

function daysUntil(dateStr) {
  return daysUntilRace(dateStr);
}

function fmtDate(dateStr) {
  return new Date(dateStr).toLocaleDateString(getLocale('en-GB'), { day: 'numeric', month: 'short', year: 'numeric' });
}

function formatForm(tsb) {
  if (tsb == null || Number.isNaN(Number(tsb))) return null;
  const n = Math.round(Number(tsb));
  return n >= 0 ? `+${n}` : `${n}`;
}

function formPillStyle(form) {
  const n = Number(form);
  if (Number.isNaN(n)) return { background: 'var(--lc-fill-100)', color: 'var(--lc-text-500)', border: '1px solid var(--lc-line-200)' };
  if (n <= -30) return { background: 'var(--lc-red-tint)', color: '#DC2626', border: '1px solid var(--lc-red-line)' };
  if (n <= -10) return { background: 'var(--lc-orange-tint)', color: '#EA580C', border: '1px solid var(--lc-orange-line)' };
  if (n < 10) return { background: 'var(--lc-fill-100)', color: 'var(--lc-text-500)', border: '1px solid var(--lc-line-200)' };
  return { background: 'var(--lc-green-tint-2)', color: '#16A34A', border: '1px solid var(--lc-green-line)' };
}

function FormPill({ form }) {
  const { t } = useTranslation('dashboard');
  const label = formatForm(form);
  if (!label) return null;
  const style = formPillStyle(form);
  return (
    <span
      style={{
        ...style,
        fontSize: 10.5,
        fontWeight: 700,
        borderRadius: 999,
        padding: '2px 8px',
        whiteSpace: 'nowrap',
        flexShrink: 0,
      }}
    >
      {t('race.form', { value: label })}
    </span>
  );
}

export default function RaceCountdownCard({
  athleteId,
  currentCTL = null,
  currentForm = null,
  plannedWorkouts = [],
  activities = [],
  userProfile = null,
  editable = true,
  onTaperApplied = null,
  /** Race to open on mount — set from ?openRace= when a "Fitness vs. race
   *  target" notification is tapped, so the tap lands on the numbers the
   *  notification was about instead of a dashboard the user has to search. */
  focusRaceId = null,
  onFocusHandled = null,
  /**
   * Phone-sized: the countdown, the race and the form, and nothing else.
   *
   * The planning half — fitness against the race's CTL target, the hint pills,
   * the taper suggestion — is what a coach works through sitting down. On a
   * phone it pushed the week's numbers below the fold to answer a question
   * nobody asks while standing in a kitchen. It is all still on the web
   * dashboard, and one tap into the race opens it here too.
   */
  compact = false,
}) {
  const { user } = useAuth();
  const { t } = useTranslation('dashboard');
  const [races, setRaces] = useState([]);
  const [loading, setLoading] = useState(true);
  const [adding, setAdding] = useState(false);
  const [selectedRace, setSelectedRace] = useState(null);
  const [form, setForm] = useState({ name: '', date: '', sport: 'run', priority: 'A', targetCTL: '' });
  const [saving, setSaving] = useState(false);
  const [taperPreview, setTaperPreview] = useState(null);
  const [taperOpen, setTaperOpen] = useState(false);
  const [taperLoading, setTaperLoading] = useState(false);
  const [taperApplying, setTaperApplying] = useState(false);

  const load = useCallback(async () => {
    try {
      const todayIso = new Date(new Date().setHours(0, 0, 0, 0)).toISOString();
      const { data } = await getRaceEvents(athleteId, { from: todayIso });
      const list = Array.isArray(data) ? data : [];
      setRaces(list);
      syncRaceLocalNotifications(list, user?.notifications).catch(() => {});
    } catch {
      setRaces([]);
    } finally {
      setLoading(false);
    }
  }, [athleteId, user?.notifications]);

  useEffect(() => {
    setLoading(true);
    load();
  }, [load]);

  // Open the deep-linked race once its data has arrived. Guarded by a ref so
  // closing the modal doesn't immediately reopen it.
  const focusHandledRef = useRef(null);
  useEffect(() => {
    if (!focusRaceId || loading || !races.length) return;
    if (focusHandledRef.current === String(focusRaceId)) return;
    const match = races.find((r) => String(r._id) === String(focusRaceId));
    focusHandledRef.current = String(focusRaceId);
    if (match) setSelectedRace(match);
    onFocusHandled?.(!!match);
  }, [focusRaceId, loading, races, onFocusHandled]);

  const next = races[0] || null;
  const rest = races.slice(1, 5);
  const days = next ? daysUntil(next.date) : null;

  const hints = useMemo(() => {
    if (!next) return [];
    const out = [];
    if (next.targetCTL != null && currentCTL != null) {
      const gap = Math.round(Number(next.targetCTL) - Number(currentCTL));
      if (gap > 3) out.push({ kind: 'ctl', text: t('race.hints.ctlToTarget', { gap }) });
      else if (gap < -3) out.push({ kind: 'ctl', text: t('race.hints.ctlAboveTarget', { ctl: Math.round(currentCTL), target: Math.round(next.targetCTL) }) });
    }
    if (next.priority === 'A' && days != null && days <= 14 && days >= 0) {
      const weekTss = sumWeekPlannedTss(plannedWorkouts);
      if (weekTss > 0) {
        const rec = recommendedTaperTss(weekTss);
        if (weekTss > rec * 1.1) {
          out.push({ kind: 'taper', text: t('race.hints.taper', { tss: Math.round(weekTss), rec }) });
        }
      }
    }
    return out;
  }, [next, currentCTL, days, plannedWorkouts, t]);

  const showTaperCta = next?.priority === 'A' && days != null && days > 0 && days <= 21;

  const openTaperPreview = async () => {
    if (!next?._id) return;
    setTaperOpen(true);
    setTaperLoading(true);
    try {
      const { data } = await getRaceTaperPreview(next._id, athleteId);
      setTaperPreview(data);
    } catch {
      setTaperPreview(null);
    } finally {
      setTaperLoading(false);
    }
  };

  const applyTaper = async () => {
    if (!next?._id) return;
    setTaperApplying(true);
    try {
      await applyRaceTaper(next._id, athleteId, { createPeriod: true });
      setTaperOpen(false);
      setTaperPreview(null);
      onTaperApplied && onTaperApplied();
    } catch {
      /* ignore */
    } finally {
      setTaperApplying(false);
    }
  };

  const submit = async (e) => {
    e.preventDefault();
    if (!form.name || !form.date) return;
    setSaving(true);
    try {
      await createRaceEvent(
        {
          name: form.name.trim(),
          date: form.date,
          sport: form.sport,
          priority: form.priority,
          targetCTL: form.targetCTL ? Number(form.targetCTL) : null,
        },
        athleteId
      );
      setForm({ name: '', date: '', sport: 'run', priority: 'A', targetCTL: '' });
      setAdding(false);
      await load();
    } catch {
      /* ignore */
    } finally {
      setSaving(false);
    }
  };

  const remove = async (id) => {
    try {
      await deleteRaceEvent(id);
      if (String(selectedRace?._id) === String(id)) setSelectedRace(null);
      await load();
    } catch {
      /* ignore */
    }
  };

  const saveRace = async (payload) => {
    if (!selectedRace?._id) return;
    await updateRaceEvent(selectedRace._id, payload);
    setSelectedRace(null);
    await load();
  };

  const raceTapStyle = {
    width: '100%',
    textAlign: 'left',
    background: 'transparent',
    border: 'none',
    padding: 0,
    cursor: 'pointer',
    WebkitTapHighlightColor: 'transparent',
  };

  // Hide the whole card when there are no races (users can add from Calendar).
  if (races.length === 0 && !adding) return null;

  const addForm = adding && (
        <form
          onSubmit={submit}
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            marginBottom: 12,
            padding: 12,
            background: 'var(--lc-fill-soft-2)',
            borderRadius: 12,
          }}
        >
          <input
            required
            placeholder={t('race.addForm.name')}
            value={form.name}
            onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
            style={inputStyle}
          />
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input
              required
              type="date"
              value={form.date}
              onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))}
              style={{ ...inputStyle, flex: '1 1 140px', minWidth: 0 }}
            />
            <select
              value={form.sport}
              onChange={(e) => setForm((f) => ({ ...f, sport: e.target.value }))}
              style={{ ...inputStyle, flex: '1 1 120px', minWidth: 0 }}
            >
              {SPORTS.map((s) => (
                <option key={s} value={s}>
                  {sportLabel(s, t)}
                </option>
              ))}
            </select>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <select
              value={form.priority}
              onChange={(e) => setForm((f) => ({ ...f, priority: e.target.value }))}
              style={inputStyle}
            >
              <option value="A">{t('race.addForm.priorityA')}</option>
              <option value="B">{t('race.addForm.priorityB')}</option>
              <option value="C">{t('race.addForm.priorityC')}</option>
            </select>
            <input
              type="number"
              placeholder={t('race.addForm.targetCtl')}
              value={form.targetCTL}
              onChange={(e) => setForm((f) => ({ ...f, targetCTL: e.target.value }))}
              style={inputStyle}
            />
          </div>
          <button
            type="submit"
            disabled={saving}
            style={{
              fontSize: 13,
              fontWeight: 700,
              color: '#fff',
              background: '#767EB5',
              border: 'none',
              borderRadius: 10,
              padding: '8px',
              cursor: 'pointer',
              opacity: saving ? 0.6 : 1,
            }}
          >
            {saving ? t('common:actions.saving') : t('race.addRace')}
          </button>
        </form>
  );

  const raceModal = selectedRace && (
    <RaceDetailModal
      race={selectedRace}
      activities={activities}
      serverCtl={currentCTL}
      serverForm={currentForm}
      plannedWorkouts={plannedWorkouts}
      userProfile={userProfile}
      user={user}
      editable={editable}
      onClose={() => setSelectedRace(null)}
      onSave={saveRace}
      onDelete={() => remove(selectedRace._id)}
    />
  );

  if (compact && !loading && next) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <CompactRaceHero
          race={next}
          days={days}
          currentForm={currentForm}
          onOpen={() => setSelectedRace(next)}
          onAdd={() => setAdding((v) => !v)}
          adding={adding}
          editable={editable}
          rest={rest}
          onOpenRace={setSelectedRace}
        />
        {addForm && <div style={{ background: 'var(--lc-surface)', borderRadius: 16, border: '1px solid var(--lc-line-200)', padding: 4 }}>{addForm}</div>}
        {raceModal}
      </div>
    );
  }

  return (
    <div
      style={{
        background: 'var(--lc-surface)',
        border: '1px solid var(--lc-line-200)',
        borderRadius: 16,
        padding: '12px 16px 12px',
        boxShadow: '0 1px 2px rgba(15,23,42,.04)',
        // The hint pills ("+26 CTL to target", "Week 620 TSS → taper") sit last
        // and were being sliced in half by the card's bottom edge on desktop.
        // This card is a flex child of a `flex flex-col` column, so it inherits
        // flex-shrink:1 and gets squeezed when the column is short on room —
        // and overflow:hidden then cut the overflowing pills off rather than
        // letting them show. Refuse to shrink, and clip nothing: the rounded
        // corners have no square-cornered children to contain.
        overflow: 'visible',
        flexShrink: 0,
        minWidth: 0,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
        <span
          style={{
            fontSize: 12,
            fontWeight: 800,
            color: 'var(--lc-ink)',
            letterSpacing: '0.04em',
            textTransform: 'uppercase',
          }}
        >
          {t('race.upcoming')}
        </span>
        {editable && (
          <button
            onClick={() => setAdding((a) => !a)}
            style={{
              fontSize: 12,
              fontWeight: 700,
              color: 'var(--lc-brand-ink-2)',
              background: 'transparent',
              border: '1px solid #767EB555',
              borderRadius: 999,
              padding: '3px 10px',
              cursor: 'pointer',
            }}
          >
            {adding ? t('common:actions.cancel') : t('race.addRacePlus')}
          </button>
        )}
      </div>

      {addForm}

      {loading ? (
        <div style={{ fontSize: 12, color: 'var(--lc-text-400)', padding: '8px 0' }}>{t('common:status.loading')}</div>
      ) : !next ? (
        <div style={{ fontSize: 12.5, color: 'var(--lc-text-400)', padding: '6px 0' }}>
          {editable ? t('race.noRacesEditable') : t('race.noRaces')}
        </div>
      ) : (
        <>
          <button
            type="button"
            onClick={() => setSelectedRace(next)}
            style={{ ...raceTapStyle, position: 'relative' }}
          >
            {/* Priority badge pinned to the corner so the row layout below stays clean. */}
            <span
              style={{
                position: 'absolute',
                top: 0,
                right: 0,
                fontSize: 10,
                fontWeight: 800,
                color: '#fff',
                background: PRIORITY_COLOR[next.priority] || '#767EB5',
                borderRadius: 6,
                padding: '2px 7px',
              }}
            >
              {next.priority}
            </span>
            {/* Stacks on mobile, single row on wide screens. */}
            <div className="flex flex-col lg:flex-row lg:items-center gap-1 lg:gap-6 pr-8">
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }} className="shrink-0">
                <span style={{ fontSize: 26, fontWeight: 800, color: 'var(--lc-ink)', lineHeight: 1 }}>
                  {Math.max(0, days)}
                </span>
                <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--lc-text-500)' }}>
                  {days === 0 ? t('race.raceDayLower') : t('race.daysUntil', { count: Math.max(0, days) })}
                </span>
              </div>
              <div className="min-w-0 lg:flex-1">
                <div style={{ fontSize: 15, fontWeight: 800, color: 'var(--lc-ink)' }} className="truncate">{next.name}</div>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    flexWrap: 'wrap',
                    marginTop: 2,
                    minWidth: 0,
                  }}
                >
                  <span style={{ fontSize: 11.5, color: 'var(--lc-text-500)' }}>
                    {fmtDate(next.date)}
                    {next.sport ? ` · ${sportLabel(next.sport, t)}` : ''}
                    {next.location ? ` · ${next.location}` : ''}
                  </span>
                  <FormPill form={currentForm} />
                </div>
              </div>
              {next.targetCTL != null && !compact && (
                <div
                  className="shrink-0"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    flexWrap: 'wrap',
                    minWidth: 0,
                    fontSize: 12,
                  }}
                >
                  {currentCTL != null && (
                    <span style={{ color: 'var(--lc-text-500)', whiteSpace: 'nowrap' }}>
                      {t('common:metrics.fitness')} <b style={{ color: 'var(--lc-ink)' }}>{Math.round(currentCTL)}</b>
                      <span style={{ margin: '0 3px' }}>→</span>
                    </span>
                  )}
                  <span style={{ fontWeight: 700, color: 'var(--lc-brand-ink-2)', whiteSpace: 'nowrap' }}>
                    {t('race.targetCtl', { ctl: Math.round(next.targetCTL) })}
                  </span>
                </div>
              )}
            </div>
          </button>
          {hints.length > 0 && !compact && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
              {hints.map((h) => (
                <span
                  key={h.kind + h.text}
                  style={{
                    fontSize: 10.5,
                    fontWeight: 700,
                    color: h.kind === 'taper' ? 'var(--lc-amber-ink)' : 'var(--lc-text-700)',
                    background: h.kind === 'taper' ? 'var(--lc-amber-tint)' : 'var(--lc-fill-100)',
                    borderRadius: 999,
                    padding: '3px 9px',
                    border: h.kind === 'taper' ? '1px solid var(--lc-amber-line)' : '1px solid var(--lc-line-200)',
                  }}
                >
                  {h.text}
                </span>
              ))}
            </div>
          )}

          {showTaperCta && editable && !compact && (
            <div style={{ marginTop: 12 }}>
              {!taperOpen ? (
                <button
                  type="button"
                  onClick={openTaperPreview}
                  style={{
                    width: '100%',
                    fontSize: 12,
                    fontWeight: 700,
                    color: 'var(--lc-amber-ink-2)',
                    background: 'var(--lc-amber-tint)',
                    border: '1px solid var(--lc-amber-line)',
                    borderRadius: 10,
                    padding: '8px 10px',
                    cursor: 'pointer',
                  }}
                >
                  {t('race.taper.apply')}
                </button>
              ) : (
                <div style={{ padding: 10, background: 'var(--lc-amber-tint)', borderRadius: 10, border: '1px solid var(--lc-amber-line)' }}>
                  {taperLoading ? (
                    <div style={{ fontSize: 12, color: 'var(--lc-amber-ink-2)' }}>{t('race.taper.calculating')}</div>
                  ) : taperPreview?.changes?.length ? (
                    <>
                      <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--lc-amber-ink-2)', marginBottom: 6 }}>
                        {t('race.taper.summary', { count: Number(taperPreview.summary.workouts) || 0, before: taperPreview.summary.tssBefore, after: taperPreview.summary.tssAfter })}
                      </div>
                      <ul style={{ margin: '0 0 8px', paddingLeft: 16, fontSize: 11, color: 'var(--lc-amber-ink-3)' }}>
                        {taperPreview.changes.slice(0, 4).map((c) => (
                          <li key={c.id}>
                            {c.date}: {c.title} ({c.before.targetTss || '—'} → {c.after.targetTss || '—'} TSS)
                          </li>
                        ))}
                      </ul>
                      {taperPreview.suggestedPeriod && (
                        <div style={{ fontSize: 10.5, color: 'var(--lc-amber-ink-4)', marginBottom: 8 }}>
                          {t('race.taper.period', { start: taperPreview.suggestedPeriod.startDate, end: taperPreview.suggestedPeriod.endDate })}
                        </div>
                      )}
                      <div style={{ display: 'flex', gap: 8 }}>
                        <button
                          type="button"
                          disabled={taperApplying}
                          onClick={applyTaper}
                          style={{
                            flex: 1,
                            fontSize: 12,
                            fontWeight: 700,
                            color: '#fff',
                            background: '#D97706',
                            border: 'none',
                            borderRadius: 8,
                            padding: '7px',
                            cursor: 'pointer',
                            opacity: taperApplying ? 0.6 : 1,
                          }}
                        >
                          {taperApplying ? t('common:actions.saving') : t('race.taper.reschedule')}
                        </button>
                        <button
                          type="button"
                          onClick={() => { setTaperOpen(false); setTaperPreview(null); }}
                          style={{
                            fontSize: 12,
                            fontWeight: 600,
                            color: 'var(--lc-amber-ink-2)',
                            background: 'transparent',
                            border: '1px solid var(--lc-amber-line)',
                            borderRadius: 8,
                            padding: '7px 12px',
                            cursor: 'pointer',
                          }}
                        >
                          {t('common:actions.cancel')}
                        </button>
                      </div>
                    </>
                  ) : (
                    <div style={{ fontSize: 12, color: 'var(--lc-amber-ink-2)' }}>
                      {taperPreview?.alreadyTapered ? t('race.taper.already') : t('race.taper.nothing')}
                      <button type="button" onClick={() => setTaperOpen(false)} style={{ marginLeft: 8, fontWeight: 700, background: 'none', border: 'none', color: 'var(--lc-amber-ink)', cursor: 'pointer' }}>{t('common:actions.ok')}</button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {rest.length > 0 && (
            <div
              style={{
                marginTop: 12,
                borderTop: '1px solid var(--lc-fill-100)',
                paddingTop: 8,
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              {rest.map((r) => (
                <div key={r._id} style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                  <button
                    type="button"
                    onClick={() => setSelectedRace(r)}
                    style={{
                      ...raceTapStyle,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      flex: 1,
                      minWidth: 0,
                    }}
                  >
                    <span
                      style={{
                        width: 6,
                        height: 6,
                        borderRadius: '50%',
                        background: PRIORITY_COLOR[r.priority] || '#767EB5',
                        flexShrink: 0,
                      }}
                    />
                    <span
                      style={{
                        fontSize: 12,
                        fontWeight: 600,
                        color: 'var(--lc-ink)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                        minWidth: 0,
                        flex: 1,
                        textAlign: 'left',
                      }}
                    >
                      {r.name}
                    </span>
                    <span style={{ fontSize: 11, color: 'var(--lc-text-400)', flexShrink: 0, whiteSpace: 'nowrap' }}>
                      {t('race.daysShort', { n: Math.max(0, daysUntil(r.date)) })}
                    </span>
                  </button>
                  {editable && (
                    <button
                      onClick={() => remove(r._id)}
                      aria-label={t('common:actions.delete')}
                      style={{
                        background: 'transparent',
                        border: 'none',
                        color: 'var(--lc-line-300)',
                        cursor: 'pointer',
                        padding: 2,
                        flexShrink: 0,
                        display: 'flex',
                        alignItems: 'center',
                      }}
                    >
                      <XMarkIcon style={{ width: 14, height: 14 }} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {raceModal}
    </div>
  );
}

const inputStyle = {
  fontSize: 13,
  padding: '7px 9px',
  borderRadius: 8,
  border: '1px solid var(--lc-line-200)',
  background: 'var(--lc-surface)',
  color: 'var(--lc-ink)',
  fontFamily: 'inherit',
  outline: 'none',
  boxSizing: 'border-box',
  width: '100%',
  maxWidth: '100%',
};

// ─── Compact hero (phone) ─────────────────────────────────────────────────────

/** Where the athlete is on the road to the race, by days left. */
export function racePhase(days) {
  if (days == null) return null;
  if (days <= 0) return { key: 'race', label: i18n.t('dashboard:race.phase.raceDay'), note: i18n.t('dashboard:race.phase.raceDayNote') };
  if (days <= 7) return { key: 'raceweek', label: i18n.t('dashboard:race.phase.raceWeek'), note: i18n.t('dashboard:race.phase.raceWeekNote') };
  if (days <= 14) return { key: 'taper', label: i18n.t('dashboard:race.phase.taper'), note: i18n.t('dashboard:race.phase.taperNote', { count: days - 7 }) };
  return { key: 'build', label: i18n.t('dashboard:race.phase.build'), note: i18n.t('dashboard:race.phase.buildNote', { count: days - 14 }) };
}

/** "2 weeks 4 days", or just days under a week. */
export function weeksAndDays(days) {
  if (days == null || days < 7) return null;
  const w = Math.floor(days / 7);
  const d = days % 7;
  return `${i18n.t('common:time.weeks', { count: w })}${d ? ` ${i18n.t('common:time.days', { count: d })}` : ''}`;
}

const HERO_ACCENT = { A: ['#F97362', '#E05347'], B: ['#FBBF24', '#F59E0B'], C: ['#7BC2EB', '#599FD0'] };
const TRACK_DAYS = 42; // the last six weeks — the part of a block a phone needs to show

/**
 * The next race, quietly: days to go, the race, and where today sits between
 * build, taper and race week. Same glass card as everything around it — the
 * number carries it, the card does not need to shout. A race has a date but
 * no start time, so it counts days; hours would be invented.
 */
function CompactRaceHero({ race, days, currentForm, onOpen, onAdd, adding, editable, rest, onOpenRace }) {
  const { t } = useTranslation('dashboard');
  const [c1] = HERO_ACCENT[race.priority] || ['#9AA1D6'];
  const phase = racePhase(days);
  const left = Math.max(0, days);
  const pos = Math.min(1, Math.max(0, 1 - left / TRACK_DAYS)); // 0 = six weeks out, 1 = race day
  const segments = [
    { key: 'build', flex: TRACK_DAYS - 14 },
    { key: 'taper', flex: 7 },
    { key: 'raceweek', flex: 7 },
  ];
  const form = formatForm(currentForm);
  const activeKey = phase?.key === 'race' ? 'raceweek' : phase?.key;

  return (
    <div style={{
      background: 'rgba(var(--lc-glass-rgb),.65)',
      backdropFilter: 'blur(22px) saturate(170%)', WebkitBackdropFilter: 'blur(22px) saturate(170%)',
      border: '1px solid rgba(var(--lc-glass-rgb),.7)',
      boxShadow: 'var(--lc-card-shadow)',
      borderRadius: 18, padding: '14px 16px',
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
        <button type="button" onClick={onOpen} style={{
          display: 'flex', alignItems: 'center', gap: 14, flex: 1, minWidth: 0, background: 'transparent',
          border: 'none', padding: 0, textAlign: 'left', color: 'inherit', cursor: 'pointer', WebkitTapHighlightColor: 'transparent',
        }}>
          <div style={{ textAlign: 'center', flexShrink: 0, minWidth: 48 }}>
            <div style={{ fontSize: 30, fontWeight: 800, lineHeight: 1, letterSpacing: '-0.03em', color: 'var(--lc-ink)', fontVariantNumeric: 'tabular-nums' }}>
              {left}
            </div>
            <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--lc-text-400)', marginTop: 3 }}>
              {left === 0 ? t('race.todayLower') : t('race.daysUnit', { count: left })}
            </div>
          </div>
          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ width: 7, height: 7, borderRadius: 4, background: c1, flexShrink: 0 }} />
              <span style={{ fontSize: 15, fontWeight: 700, color: 'var(--lc-ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {race.name}
              </span>
            </div>
            <div style={{ fontSize: 12, color: 'var(--lc-text-500)', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {fmtDate(race.date)}{race.sport ? ` · ${sportLabel(race.sport, t)}` : ''}{form ? ` · ${t('race.form', { value: form })}` : ''}
            </div>
          </div>
        </button>
        {editable && (
          <button type="button" onClick={onAdd} aria-label={adding ? t('common:actions.cancel') : t('race.addRace')} style={{
            flexShrink: 0, width: 28, height: 28, borderRadius: 14, border: '1px solid var(--lc-line-200)',
            background: 'var(--lc-surface)', color: 'var(--lc-brand-ink)', fontSize: 16, lineHeight: '24px', padding: 0,
            cursor: 'pointer', WebkitTapHighlightColor: 'transparent',
          }}>
            {adding ? '×' : '+'}
          </button>
        )}
      </div>

      {/* Road to the race: build → taper → race week, today marked */}
      <div style={{ position: 'relative', display: 'flex', gap: 3, height: 4, marginTop: 14 }}>
        {segments.map((sg) => (
          <div key={sg.key} style={{
            flex: sg.flex, borderRadius: 2,
            background: sg.key === activeKey ? 'var(--lc-brand-ink)' : 'var(--lc-line-200)',
          }} />
        ))}
        <div aria-hidden="true" style={{
          position: 'absolute', top: -3, left: `calc(${pos * 100}% - 5px)`, width: 10, height: 10,
          borderRadius: 5, background: 'var(--lc-surface)', border: '2px solid var(--lc-brand-ink)', boxSizing: 'border-box',
        }} />
      </div>
      <div style={{ fontSize: 12, color: 'var(--lc-text-500)', marginTop: 8, lineHeight: 1.4 }}>
        <b style={{ color: 'var(--lc-ink)', fontWeight: 600 }}>{phase?.label}</b> · {phase?.note}
      </div>

      {rest.length > 0 && (
        <div style={{ marginTop: 10, paddingTop: 8, borderTop: '1px solid rgba(15,23,42,.06)', display: 'flex', flexDirection: 'column', gap: 6 }}>
          {rest.map((r) => (
            <button key={r._id} type="button" onClick={() => onOpenRace(r)} style={{
              display: 'flex', alignItems: 'center', gap: 8, width: '100%', background: 'transparent', border: 'none',
              padding: 0, color: 'var(--lc-ink)', cursor: 'pointer', textAlign: 'left', WebkitTapHighlightColor: 'transparent',
            }}>
              <span style={{ width: 6, height: 6, borderRadius: 3, flexShrink: 0, background: (HERO_ACCENT[r.priority] || ['#9AA1D6'])[0] }} />
              <span style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.name}</span>
              <span style={{ fontSize: 12, color: 'var(--lc-text-400)', fontVariantNumeric: 'tabular-nums' }}>{t('race.daysShortSpaced', { n: Math.max(0, daysUntil(r.date)) })}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
