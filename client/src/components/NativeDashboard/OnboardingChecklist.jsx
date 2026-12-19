import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { GlassCard } from '../native/shared/Tiles';
import api, { getIntegrationStatus } from '../../services/api';
import { profileNeedsTrainingZones, requestTrainingZonesModal } from '../../utils/trainingZonesSetup';
import { useTranslation } from '../../i18n';

const DISMISS_KEY = 'onboardingChecklistDismissed';

/**
 * Getting-started checklist for the home dashboard. Drives the features that
 * data shows are under-discovered — connect a source (15%), set zones (the
 * two numbers that turn every session into time in zones and a TSS), plan a
 * workout (2%), and (coaches) invite an athlete. Auto-hides once every step
 * is done; dismissible with a persistent flag.
 *
 * Props:
 *   user, tests[], plannedWorkouts[], stravaConnected
 *   onConnect       — open the connect sheet
 *   onPlanWorkout   — (date) => void, open the planner
 */
export default function OnboardingChecklist({
  user = null,
  tests = [],
  plannedWorkouts = [],
  stravaConnected = false,
  /** True while the parent is still fetching tests / planned workouts. */
  dataLoading = false,
  onConnect,
  onPlanWorkout,
}) {
  const navigate = useNavigate();
  const { t } = useTranslation('nativeDashboard');
  const isCoach = String(user?.role || '').toLowerCase() === 'coach';
  const [dismissed, setDismissed] = useState(() => {
    try { return localStorage.getItem(DISMISS_KEY) === '1'; } catch { return false; }
  });
  // What the profile already says, so the step never reads "Connect" at
  // someone whose Strava has been syncing for days while the status request
  // is still on its way — or has failed.
  // /user/profile ships `garmin` only while a token exists, and `strava`
  // with its athleteId; either is the connection itself.
  const connectedOnProfile = Boolean(
    user?.strava?.athleteId || user?.strava?.accessToken
    || (user?.garmin && (user.garmin.connected || user.garmin.athleteId || user.garmin.accessToken))
    || user?.appleHealth?.connectedAt,
  );
  const [connected, setConnected] = useState(Boolean(stravaConnected) || connectedOnProfile);
  const [hasAthlete, setHasAthlete] = useState(null); // null = unknown yet
  // getIntegrationStatus is async, so `connected` starts false even for people
  // who connected long ago. Rendering before it answers flashed a "Connect a
  // data source" step at users who already had one, then yanked the whole card
  // away when the real status arrived.
  const [integrationChecked, setIntegrationChecked] = useState(false);

  // Live-check integration status (Strava OR Garmin OR Apple Health) and, for
  // coaches, whether they already have an athlete. Re-checks after a sync.
  useEffect(() => {
    let cancelled = false;
    const check = () => {
      getIntegrationStatus()
        .then((s) => {
          if (cancelled) return;
          setConnected(Boolean(s?.stravaConnected || s?.garminConnected || s?.appleHealthConnected) || connectedOnProfile);
          setIntegrationChecked(true);
        })
        // Mark checked on failure too — otherwise an offline start hides the
        // checklist permanently instead of falling back to the prop.
        .catch(() => { if (!cancelled) setIntegrationChecked(true); });
    };
    check();
    window.addEventListener('appleHealth:synced', check);
    window.addEventListener('garmin:synced', check);
    if (isCoach) {
      api.get('/user/coach/athletes')
        .then((r) => {
          if (cancelled) return;
          const list = Array.isArray(r.data) ? r.data : (r.data?.athletes || []);
          setHasAthlete(list.some((a) => !a.invitationPending && a.coachLinkStatus !== 'pending') || list.length > 0);
        })
        .catch(() => { if (!cancelled) setHasAthlete(false); });
    }
    return () => {
      cancelled = true;
      window.removeEventListener('appleHealth:synced', check);
      window.removeEventListener('garmin:synced', check);
    };
    // Re-asked when the signed-in user changes (sign in as someone else), not
    // only on mount — the answer is theirs, not the component's.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isCoach, user?._id]);

  const steps = useMemo(() => {
    const base = [
      {
        key: 'connect',
        label: t('checklist.connect.label'),
        desc: t('checklist.connect.desc'),
        done: connected,
        cta: t('common:actions.connect'),
        action: () => onConnect?.(),
      },
      {
        key: 'zones',
        label: t('checklist.zones.label'),
        desc: t('checklist.zones.desc'),
        done: Boolean(user) && !profileNeedsTrainingZones(user),
        cta: t('checklist.zones.cta'),
        action: () => requestTrainingZonesModal({ source: 'checklist', force: true }),
      },
      {
        key: 'plan',
        label: t('checklist.plan.label'),
        desc: t('checklist.plan.desc'),
        done: (plannedWorkouts?.length || 0) > 0,
        cta: t('checklist.plan.cta'),
        action: () => (onPlanWorkout ? onPlanWorkout(new Date()) : navigate('/workout-planner')),
      },
    ];
    if (isCoach) {
      base.push({
        key: 'athlete',
        label: t('checklist.athlete.label'),
        desc: t('checklist.athlete.desc'),
        done: hasAthlete === true,
        cta: t('checklist.athlete.cta'),
        action: () => navigate('/athletes'),
      });
    }
    return base;
  }, [connected, user, plannedWorkouts, isCoach, hasAthlete, navigate, onConnect, onPlanWorkout, t]);

  const doneCount = steps.filter((s) => s.done).length;
  const allDone = doneCount === steps.length;

  // Render nothing until every source of truth has answered. Any step whose
  // data is still loading would otherwise show as not-done for a moment, and a
  // checklist that appears half-empty and then vanishes reads as a bug.
  const pending = !integrationChecked
    || (isCoach && hasAthlete === null)
    || dataLoading;
  if (dismissed || allDone || pending) return null;

  const dismiss = () => {
    try { localStorage.setItem(DISMISS_KEY, '1'); } catch { /* ignore */ }
    setDismissed(true);
  };

  const pct = Math.round((doneCount / steps.length) * 100);

  return (
    <GlassCard style={{ padding: '14px 16px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
        <span style={{ fontSize: 16 }}>🚀</span>
        <span style={{ fontSize: 13, fontWeight: 800, color: 'var(--lc-ink)' }}>{t('checklist.title')}</span>
        <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--lc-text-500)' }}>{doneCount}/{steps.length}</span>
        <button
          type="button"
          onClick={dismiss}
          aria-label={t('dismiss')}
          style={{ marginLeft: 'auto', background: 'none', border: 'none', color: 'var(--lc-text-400)', cursor: 'pointer', padding: 2, WebkitTapHighlightColor: 'transparent' }}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
            <line x1="6" y1="6" x2="18" y2="18" /><line x1="18" y1="6" x2="6" y2="18" />
          </svg>
        </button>
      </div>

      {/* Progress bar */}
      <div style={{ height: 6, borderRadius: 999, background: 'rgba(var(--lc-brand2-rgb),.12)', overflow: 'hidden', marginBottom: 12 }}>
        <div style={{ width: `${pct}%`, height: '100%', background: 'linear-gradient(90deg,#5E6590,#767EB5)', borderRadius: 999, transition: 'width .3s ease' }} />
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {steps.map((s) => (
          <button
            key={s.key}
            type="button"
            onClick={s.done ? undefined : s.action}
            disabled={s.done}
            style={{
              display: 'flex', alignItems: 'center', gap: 11, width: '100%', textAlign: 'left',
              padding: '8px 10px', borderRadius: 12,
              background: s.done ? 'rgba(16,185,129,.06)' : 'rgba(var(--lc-brand-rgb),.06)',
              border: `1px solid ${s.done ? 'rgba(16,185,129,.18)' : 'rgba(var(--lc-brand-rgb),.14)'}`,
              cursor: s.done ? 'default' : 'pointer', fontFamily: 'inherit',
              WebkitTapHighlightColor: 'transparent',
            }}
          >
            <span style={{
              flexShrink: 0, width: 22, height: 22, borderRadius: '50%',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              background: s.done ? '#10b981' : 'var(--lc-surface)',
              border: s.done ? 'none' : '2px solid #C7CBE0',
            }}>
              {s.done && (
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M20 6L9 17l-5-5" />
                </svg>
              )}
            </span>
            <span style={{ flex: 1, minWidth: 0 }}>
              <span style={{ display: 'block', fontSize: 12.5, fontWeight: 700, color: s.done ? 'var(--lc-text-500)' : 'var(--lc-ink)', textDecoration: s.done ? 'line-through' : 'none' }}>{s.label}</span>
              {!s.done && <span style={{ display: 'block', fontSize: 10.5, color: 'var(--lc-text-400)' }}>{s.desc}</span>}
            </span>
            {!s.done && (
              <span style={{ flexShrink: 0, fontSize: 11, fontWeight: 800, color: '#fff', background: '#767EB5', borderRadius: 8, padding: '5px 11px' }}>
                {s.cta}
              </span>
            )}
          </button>
        ))}
      </div>
    </GlassCard>
  );
}
