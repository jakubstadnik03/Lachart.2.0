/**
 * Daily calories on Home: a strip at the foot of the day card (total, and a
 * bar split into basal / everyday / training) that opens a sheet with the
 * last two weeks. Numbers come from utils/dailyEnergy — the watch where it
 * measured, the profile and the sessions where it did not.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { animate, motion, useMotionValue, useTransform } from 'framer-motion';
import ReactDOM from 'react-dom';
import { XMarkIcon } from '@heroicons/react/24/outline';
import { useTranslation } from '../../i18n';
import { getLocale } from '../../i18n/format';
import { buildDailyEnergy, estimateBasalKcal } from '../../utils/dailyEnergy';
import { updateUserProfile } from '../../services/api';
import { activityOnLocalDay } from '../../utils/formFitnessFromActivities';
import { dedupeCalendarActivities } from '../../utils/calendarDayOrdering';

export const ENERGY_COLORS = {
  basal: '#60a5fa',
  everyday: '#fbbf24',
  training: '#f97316',
};

const fmtKcal = (v) => Math.round(v || 0).toLocaleString(getLocale('en-GB')).replace(/,/g, ' ');

function Flame({ size = 12 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path fill={ENERGY_COLORS.training} d="M12 2c.6 3.2-1.2 5-2.7 6.7C7.8 10.4 6 12.3 6 15.2 6 18.9 8.7 22 12 22s6-2.8 6-6.6c0-2.4-1.1-4.2-2.3-5.6-.3 1.5-1 2.5-2 3 .4-3.6-.6-7.6-1.7-10.8z" />
    </svg>
  );
}

/** Three-part bar: basal | everyday | training, widths by share of the total. */
export function EnergyBar({ energy, height = 6 }) {
  const total = energy?.total || 0;
  const parts = [
    ['basal', energy?.basal || 0],
    ['everyday', energy?.everyday || 0],
    ['training', energy?.training || 0],
  ];
  return (
    <div style={{ display: 'flex', height, borderRadius: height, overflow: 'hidden', background: 'rgba(var(--lc-ink-rgb),.08)', gap: 2 }}>
      {total > 0 && parts.map(([k, v]) => (v > 0 ? (
        <div key={k} style={{ flex: `${v} 0 0`, background: ENERGY_COLORS[k], transition: 'flex-grow .5s ease' }} />
      ) : null))}
    </div>
  );
}

/** Footer of the Home day card. */
export function DayEnergyStrip({ energy, onOpen }) {
  const { t: tr } = useTranslation('nativeDashboard');
  if (!energy) return null;
  const legend = [
    [tr('energy.basal'), energy.basal, ENERGY_COLORS.basal],
    [tr('energy.everyday'), energy.everyday, ENERGY_COLORS.everyday],
    [tr('energy.training'), energy.training, ENERGY_COLORS.training],
  ].filter(([, v]) => v > 0);
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={tr('energy.aria', { kcal: fmtKcal(energy.total) })}
      style={{
        display: 'block', width: '100%', textAlign: 'left', marginTop: 8, padding: '10px 2px 2px',
        border: 'none', borderTop: '1px solid rgba(var(--lc-ink-rgb),.07)', background: 'transparent',
        fontFamily: 'inherit', cursor: 'pointer', WebkitTapHighlightColor: 'transparent',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, marginBottom: 7 }}>
        <span style={{ alignSelf: 'center', display: 'flex' }}><Flame /></span>
        <span style={{ fontSize: 15, fontWeight: 800, color: 'var(--lc-ink)', fontVariantNumeric: 'tabular-nums' }}>
          {fmtKcal(energy.total)}
        </span>
        <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--lc-text-500)' }}>
          kcal · {energy.partial ? tr('energy.soFar') : tr('energy.burned')}
        </span>
        {energy.estimated ? (
          <span style={{ fontSize: 10, fontWeight: 700, color: 'var(--lc-text-400)', marginLeft: 'auto' }}>
            {energy.basalMeasured || energy.activeMeasured ? tr('energy.partEstimated') : tr('energy.estimated')}
          </span>
        ) : null}
        <span aria-hidden style={{ marginLeft: energy.estimated ? 4 : 'auto', color: 'var(--lc-text-400)', fontSize: 15, lineHeight: 1 }}>›</span>
      </div>
      <EnergyBar energy={energy} />
      <div style={{ display: 'flex', flexWrap: 'wrap', columnGap: 10, rowGap: 2, marginTop: 6, fontSize: 10.5, color: 'var(--lc-text-500)', fontVariantNumeric: 'tabular-nums' }}>
        {legend.map(([label, v, color]) => (
          <span key={label} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, whiteSpace: 'nowrap' }}>
            <span style={{ width: 6, height: 6, borderRadius: 2, background: color }} />
            {label} <b style={{ color: 'var(--lc-ink)', fontWeight: 700 }}>{fmtKcal(v)}</b>
          </span>
        ))}
      </div>
    </button>
  );
}

function dateKey(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const toDateInput = (v) => {
  const d = v ? new Date(v) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : '';
};

/**
 * Height, weight, birth date and sex — the inputs of the basal estimate —
 * saved straight to the profile. The resting figure updates as you type.
 */
function BodyEditor({ profile, onClose }) {
  const { t: tr } = useTranslation('nativeDashboard');
  const [height, setHeight] = useState(profile?.height ? String(profile.height) : '');
  const [weight, setWeight] = useState(profile?.weight ? String(profile.weight) : '');
  const [birth, setBirth] = useState(toDateInput(profile?.dateOfBirth));
  const [gender, setGender] = useState(profile?.gender === 'female' ? 'female' : 'male');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const draft = { height: Number(height), weight: Number(String(weight).replace(',', '.')), dateOfBirth: birth || null, gender };
  const preview = estimateBasalKcal(draft);
  const weightOk = draft.weight >= 30 && draft.weight <= 250;
  const heightOk = !height || (draft.height > 120 && draft.height < 230);

  const save = async () => {
    if (!weightOk || !heightOk) { setError(tr('energy.body.invalid')); return; }
    setSaving(true); setError(null);
    try {
      const payload = { weight: draft.weight, gender };
      if (height) payload.height = draft.height;
      if (birth) payload.dateOfBirth = birth;
      const res = await updateUserProfile(payload);
      if (res?.data) window.dispatchEvent(new CustomEvent('userUpdated', { detail: res.data }));
      onClose();
    } catch (e) {
      setError(e?.response?.data?.error || tr('energy.body.failed'));
    } finally {
      setSaving(false);
    }
  };

  const field = { display: 'block', width: '100%', minWidth: 0, maxWidth: '100%', WebkitAppearance: 'none', appearance: 'none', height: 44, lineHeight: '24px', textAlign: 'left', boxSizing: 'border-box', padding: '9px 10px', borderRadius: 10, border: '1px solid rgba(var(--lc-ink-rgb),.14)', background: 'rgba(var(--lc-ink-rgb),.04)', color: 'var(--lc-ink)', fontSize: 15, fontFamily: 'inherit', fontVariantNumeric: 'tabular-nums' };
  const label = { fontSize: 11, fontWeight: 700, color: 'var(--lc-text-500)', marginBottom: 4, display: 'block' };

  return (
    <div style={{ margin: '6px 0 4px', padding: 12, borderRadius: 14, background: 'rgba(var(--lc-brand-rgb),.06)', border: '1px solid rgba(var(--lc-brand-rgb),.16)' }}>
      {/* iOS draws the date centred and taller than other fields; line it up with them. */}
      <style>{'.lc-body-date::-webkit-date-and-time-value{text-align:left;margin:0;min-height:0;line-height:24px}'}</style>
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)', gap: 10 }}>
        <label style={{ minWidth: 0 }}>
          <span style={label}>{tr('energy.body.height')}</span>
          <input type="number" inputMode="numeric" value={height} onChange={(e) => setHeight(e.target.value)} placeholder="178" style={field} />
        </label>
        <label style={{ minWidth: 0 }}>
          <span style={label}>{tr('energy.body.weight')}</span>
          <input type="number" inputMode="decimal" step="0.1" value={weight} onChange={(e) => setWeight(e.target.value)} placeholder="72" style={field} />
        </label>
        <label style={{ minWidth: 0 }}>
          <span style={label}>{tr('energy.body.birth')}</span>
          <input type="date" className="lc-body-date" value={birth} onChange={(e) => setBirth(e.target.value)} style={field} />
        </label>
        <div style={{ minWidth: 0 }}>
          <span style={label}>{tr('energy.body.sex')}</span>
          <div role="radiogroup" style={{ display: 'flex', gap: 4, padding: 3, height: 44, boxSizing: 'border-box', borderRadius: 10, background: 'rgba(var(--lc-ink-rgb),.06)', border: '1px solid rgba(var(--lc-ink-rgb),.14)' }}>
            {['male', 'female'].map((g) => (
              <button
                key={g}
                type="button"
                role="radio"
                aria-checked={gender === g}
                onClick={() => setGender(g)}
                style={{
                  flex: 1, padding: 0, borderRadius: 7, border: 'none', fontFamily: 'inherit', fontSize: 13, fontWeight: 700,
                  background: gender === g ? 'rgba(var(--lc-glass-rgb),.95)' : 'transparent',
                  color: gender === g ? 'var(--lc-ink)' : 'var(--lc-text-500)',
                  boxShadow: gender === g ? '0 1px 3px rgba(0,0,0,.15)' : 'none',
                }}
              >
                {tr(`energy.body.${g}`)}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 12 }}>
        <span style={{ fontSize: 12, color: 'var(--lc-text-500)', flex: 1 }}>
          {preview != null ? tr('energy.body.preview', { kcal: fmtKcal(preview) }) : tr('energy.body.needWeight')}
        </span>
        <button type="button" onClick={onClose} style={{ padding: '8px 12px', borderRadius: 999, border: 'none', background: 'transparent', color: 'var(--lc-text-500)', fontSize: 13, fontWeight: 700, fontFamily: 'inherit' }}>
          {tr('energy.body.cancel')}
        </button>
        <button
          type="button"
          onClick={save}
          disabled={saving}
          style={{ padding: '8px 16px', borderRadius: 999, border: 'none', background: '#7c6cf0', color: '#fff', fontSize: 13, fontWeight: 800, fontFamily: 'inherit', opacity: saving ? 0.6 : 1 }}
        >
          {saving ? tr('energy.body.saving') : tr('energy.body.save')}
        </button>
      </div>
      {error ? <div role="alert" style={{ fontSize: 12, color: '#ef4444', marginTop: 8 }}>{error}</div> : null}
    </div>
  );
}

/** Two weeks of daily energy, stacked bars; tap a bar for its breakdown. */
export function EnergySheet({ open, onClose, wellnessByDate = {}, activities = [], profile = null, initialDate = null, canEditBody = false }) {
  const { t: tr } = useTranslation('nativeDashboard');
  const [selected, setSelected] = useState(null);
  const [editing, setEditing] = useState(false);
  useEffect(() => { if (!open) setEditing(false); }, [open]);

  // Slide up on open; follow the finger down from the top of the content and
  // let go past a third (or with a flick) to close, otherwise spring back.
  const y = useMotionValue(0);
  const backdrop = useTransform(y, [0, 700], [1, 0]);
  const scrollRef = useRef(null);
  const touch = useRef(null);
  const closing = useRef(false);
  const spring = { type: 'spring', stiffness: 420, damping: 38 };

  useEffect(() => {
    if (!open) return;
    closing.current = false;
    y.set(window.innerHeight);
    animate(y, 0, spring);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per opening
  }, [open]);

  const dismiss = useCallback((velocity = 0) => {
    if (closing.current) return;
    closing.current = true;
    animate(y, window.innerHeight, { type: 'tween', ease: [0.32, 0.72, 0, 1], duration: 0.28, velocity })
      .then(() => onClose());
  }, [y, onClose]);

  const onTouchStart = (e) => {
    const el = scrollRef.current;
    if (e.target.closest?.('input, textarea, select')) { touch.current = null; return; }
    touch.current = { startY: e.touches[0].clientY, lastY: e.touches[0].clientY, lastT: Date.now(), v: 0, atTop: !el || el.scrollTop <= 0, dragging: false };
  };
  const onTouchMove = (e) => {
    const t = touch.current;
    if (!t) return;
    const cy = e.touches[0].clientY;
    const dy = cy - t.startY;
    const now = Date.now();
    t.v = (cy - t.lastY) / Math.max(1, now - t.lastT) * 1000;
    t.lastY = cy; t.lastT = now;
    if (!t.dragging) {
      if (t.atTop && dy > 6) t.dragging = true;
      else return;
    }
    y.set(Math.max(0, dy));
  };
  const onTouchEnd = () => {
    const t = touch.current;
    touch.current = null;
    if (!t?.dragging) return;
    const h = window.innerHeight;
    if (y.get() > h * 0.22 || t.v > 700) dismiss(t.v);
    else animate(y, 0, spring);
  };

  const days = useMemo(() => {
    if (!open) return [];
    const now = new Date();
    const out = [];
    for (let i = 13; i >= 0; i -= 1) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
      const key = dateKey(d);
      const dayActs = dedupeCalendarActivities((activities || []).filter((a) => activityOnLocalDay(a, d)));
      out.push({ key, date: d, energy: buildDailyEnergy({ dayKey: key, wellness: wellnessByDate[key] || null, activities: dayActs, profile, now }) });
    }
    return out;
  }, [open, wellnessByDate, activities, profile]);

  useEffect(() => {
    if (!open) return;
    const want = initialDate ? dateKey(initialDate) : null;
    const idx = want ? days.findIndex((d) => d.key === want) : -1;
    setSelected(idx >= 0 ? idx : days.length - 1);
  }, [open, initialDate, days]);

  if (!open) return null;

  const full = days.filter((d) => d.energy && !d.energy.partial);
  const avg = full.length ? Math.round(full.reduce((s, d) => s + d.energy.total, 0) / full.length) : null;
  const max = Math.max(1, ...days.map((d) => d.energy?.total || 0));
  const sel = selected != null ? days[selected] : null;
  const e = sel?.energy || null;
  const locale = getLocale('en-GB');

  const row = (label, value, color, note = null, action = null) => (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '7px 0', borderTop: '1px solid rgba(var(--lc-ink-rgb),.06)' }}>
      <span style={{ width: 8, height: 8, borderRadius: 2, background: color, flexShrink: 0 }} />
      <span style={{ fontSize: 13, color: 'var(--lc-text-700)', flex: 1 }}>
        {label}
        {note ? <span style={{ fontSize: 11, color: 'var(--lc-text-400)' }}> · {note}</span> : null}
      </span>
      {action}
      <span style={{ fontSize: 14, fontWeight: 800, color: 'var(--lc-ink)', fontVariantNumeric: 'tabular-nums' }}>{fmtKcal(value)}</span>
    </div>
  );

  return ReactDOM.createPortal(
    <div className="fixed inset-0 z-[1200] flex items-end justify-center pointer-events-auto" role="dialog" aria-modal="true" aria-label={tr('energy.sheetTitle')}>
      <motion.div className="absolute inset-0 bg-black/40" style={{ opacity: backdrop }} onClick={() => dismiss()} />
      <motion.div
        ref={scrollRef}
        className="lc-themed relative bg-white w-full rounded-t-2xl shadow-xl max-h-[88vh] overflow-y-auto"
        style={{ y, paddingBottom: 'calc(env(safe-area-inset-bottom) + 16px)', overscrollBehavior: 'contain', touchAction: 'pan-y' }}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={onTouchEnd}
      >
        <div className="flex justify-center pt-2 pb-1"><div className="h-1 w-10 rounded-full bg-gray-300" /></div>
        <div style={{ display: 'flex', alignItems: 'center', padding: '4px 16px 10px' }}>
          <Flame size={16} />
          <span style={{ fontSize: 17, fontWeight: 800, color: 'var(--lc-ink)', marginLeft: 6, flex: 1 }}>{tr('energy.sheetTitle')}</span>
          <button type="button" onClick={() => dismiss()} aria-label={tr('energy.close')} className="w-8 h-8 flex items-center justify-center rounded-full text-gray-400">
            <XMarkIcon className="w-5 h-5" />
          </button>
        </div>

        <div style={{ padding: '0 16px' }}>
          {/* Selected day */}
          <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--lc-text-500)', textTransform: 'capitalize' }}>
            {sel ? sel.date.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' }) : ''}
          </div>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, margin: '2px 0 10px' }}>
            <span style={{ fontSize: 34, fontWeight: 900, color: 'var(--lc-ink)', fontVariantNumeric: 'tabular-nums', letterSpacing: '-0.02em' }}>
              {e ? fmtKcal(e.total) : '—'}
            </span>
            <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--lc-text-500)' }}>
              kcal{e?.partial ? ` · ${tr('energy.soFar')}` : ''}
            </span>
          </div>
          {e ? (
            <>
              <EnergyBar energy={e} height={10} />
              <div style={{ marginTop: 10 }}>
                {row(
                  tr('energy.basal'), e.basal, ENERGY_COLORS.basal,
                  e.basalMeasured ? tr('energy.fromWatch') : tr('energy.fromProfile'),
                  canEditBody && !editing ? (
                    <button
                      type="button"
                      onClick={() => setEditing(true)}
                      style={{ padding: '3px 9px', borderRadius: 999, border: '1px solid rgba(var(--lc-brand-rgb),.3)', background: 'rgba(var(--lc-brand-rgb),.08)', color: 'var(--lc-brand-ink)', fontSize: 11, fontWeight: 800, fontFamily: 'inherit' }}
                    >
                      {tr('energy.body.edit')}
                    </button>
                  ) : null,
                )}
                {editing ? <BodyEditor profile={profile} onClose={() => setEditing(false)} /> : null}
                {row(tr('energy.everyday'), e.everyday, ENERGY_COLORS.everyday, e.activeMeasured ? tr('energy.fromWatch') : tr('energy.estimate'))}
                {row(tr('energy.training'), e.training, ENERGY_COLORS.training, tr('energy.fromSessions'))}
                {(e.sessions || []).map((x, i) => (
                  // eslint-disable-next-line react/no-array-index-key -- a day's sessions, never reordered
                  <div key={i} style={{ display: 'flex', alignItems: 'baseline', gap: 8, padding: '3px 0 3px 16px' }}>
                    <span style={{ fontSize: 12, color: 'var(--lc-text-500)', flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {x.name || tr('energy.session')}
                      <span style={{ fontSize: 10.5, color: 'var(--lc-text-400)' }}> · {tr(`energy.basis.${x.basis}`)}</span>
                    </span>
                    <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--lc-text-700)', fontVariantNumeric: 'tabular-nums' }}>{fmtKcal(x.kcal)}</span>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <>
              <div style={{ fontSize: 13, color: 'var(--lc-text-500)', padding: '6px 0 4px' }}>{tr('energy.noData')}</div>
              {canEditBody ? <BodyEditor profile={profile} onClose={() => {}} /> : null}
            </>
          )}

          {/* Two weeks */}
          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginTop: 18, marginBottom: 8 }}>
            <span style={{ fontSize: 12, fontWeight: 800, color: 'var(--lc-text-700)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>{tr('energy.twoWeeks')}</span>
            {avg != null ? (
              <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--lc-text-500)', fontVariantNumeric: 'tabular-nums' }}>
                {tr('energy.avg', { kcal: fmtKcal(avg) })}
              </span>
            ) : null}
          </div>
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 4, height: 130 }}>
            {days.map((d, i) => {
              const en = d.energy;
              const h = en ? Math.max(4, (en.total / max) * 118) : 4;
              const active = i === selected;
              return (
                <button
                  key={d.key}
                  type="button"
                  onClick={() => setSelected(i)}
                  aria-label={`${d.date.toLocaleDateString(locale, { day: 'numeric', month: 'short' })}: ${en ? fmtKcal(en.total) : '—'} kcal`}
                  style={{
                    flex: 1, minWidth: 0, height: '100%', padding: 0, border: 'none', background: 'transparent',
                    display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', cursor: 'pointer',
                    WebkitTapHighlightColor: 'transparent', opacity: selected == null || active ? 1 : 0.55,
                  }}
                >
                  <div style={{
                    height: h, borderRadius: 5, overflow: 'hidden', display: 'flex', flexDirection: 'column-reverse',
                    background: en ? 'transparent' : 'rgba(var(--lc-ink-rgb),.08)',
                    outline: active ? '2px solid rgba(var(--lc-brand-rgb),.55)' : 'none', outlineOffset: 1,
                  }}>
                    {en ? (
                      <>
                        <div style={{ flex: `${en.basal} 0 0`, background: ENERGY_COLORS.basal }} />
                        <div style={{ flex: `${en.everyday} 0 0`, background: ENERGY_COLORS.everyday }} />
                        <div style={{ flex: `${en.training} 0 0`, background: ENERGY_COLORS.training }} />
                      </>
                    ) : null}
                  </div>
                </button>
              );
            })}
          </div>
          <div style={{ display: 'flex', gap: 4, marginTop: 4 }}>
            {days.map((d, i) => (
              <span key={d.key} style={{ flex: 1, textAlign: 'center', fontSize: 9, fontWeight: i === selected ? 800 : 600, color: i === selected ? 'var(--lc-ink)' : 'var(--lc-text-400)' }}>
                {d.date.toLocaleDateString(locale, { weekday: 'narrow' })}
              </span>
            ))}
          </div>

          <p style={{ fontSize: 11.5, lineHeight: 1.45, color: 'var(--lc-text-500)', marginTop: 16 }}>
            {tr('energy.how')}
          </p>
        </div>
      </motion.div>
    </div>,
    document.getElementById('app-modal-root') || document.body,
  );
}
