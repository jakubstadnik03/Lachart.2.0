/**
 * WorkoutPlannerPage
 * ──────────────────
 * Weekly calendar view showing:
 *   • Planned workouts (with workout structure)
 *   • Completed trainings from the same week
 * Plus: create/edit planned workouts with WorkoutBuilder
 */
import React, { useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef, lazy, Suspense } from 'react';
import { useNavigate, useSearchParams, useLocation } from 'react-router-dom';
import { ChevronLeftIcon, ChevronRightIcon, RectangleStackIcon, ChartBarIcon } from '@heroicons/react/24/outline';
import { useAuth } from '../context/AuthProvider';
import { useAthleteSelection } from '../context/AthleteSelectionContext';
import { useNotification } from '../context/NotificationContext';
import WorkoutPlanModal, { stepTotalSecs, toLocalISO } from '../components/WorkoutPlanner/WorkoutPlanModal';
import PlannerWeekRow from '../components/WorkoutPlanner/PlannerWeekRow';
import PlannerProgressPanel from '../components/WorkoutPlanner/PlannerProgressPanel';
import PlanBlockPreview from '../components/WorkoutPlanner/PlanBlockPreview';
import PlannerIntake from '../components/WorkoutPlanner/PlannerIntake';
import RacePlanWizard from '../components/WorkoutPlanner/RacePlanWizard';
import {
  buildBlockDraft, deleteDraft, draftForAthlete, draftToPlannedWorkouts, saveDraft,
} from '../utils/planDraft';
import { startOfWeek, addDays, filterItemsForWeek, toLocalDateStr } from '../components/WorkoutPlanner/plannerWeekUtils';
import { buildTrainingHistoryProfile } from '../utils/trainingHistoryProfile';
import { computePmcFromActivities } from '../utils/formFitnessFromActivities';
import { attachStepsToPlannedWorkouts } from '../utils/planSessionSteps';
import {
  getPlannedWorkouts, createPlannedWorkout, updatePlannedWorkout,
  deletePlannedWorkout, getWorkoutTemplates, deleteWorkoutTemplate, savePeriod,
} from '../services/workoutPlannerApi';
import api, { createRaceEvent } from '../services/api';
import { usePlannedWorkoutEvents } from '../hooks/usePlannedWorkoutEvents';
import { useTranslation } from '../i18n';
import Trans from '../i18n/Trans';
import { getLocale } from '../i18n/format';
// Every other screen that changes a plan announces it; this page was the one
// that did not, so a workout saved here stayed invisible everywhere else —
// see the note on dropCalendarCaches for what that cost.
import {
  notifyPlannedWorkoutUpdated, notifyPlannedWorkoutDeleted, upsertPlannedWorkoutList,
} from '../utils/activityEventPatches';
import {
  fetchCalendarActivitiesForPmc,
  readCalendarActivitiesCache,
} from '../utils/calendarActivitiesForPmc';
import WorkoutTemplateLibrary from '../components/WorkoutPlanner/WorkoutTemplateLibrary';
import { getPlannerPanelsPrefs, setPlannerPanelsPrefs, plannerPanelsDefault } from '../utils/uiPrefs';
// Lazy — ActivityFullModal lives in the 8k-line CalendarView; don't pull it
// into the planner chunk unless an activity is actually opened.
const ActivityFullModal = lazy(() =>
  import('../components/Calendar/CalendarView').then(m => ({ default: m.ActivityFullModal }))
);

const VISIBLE_WEEKS = 8;
/**
 * Weeks kept behind the anchor, so the days already trained are still there.
 *
 * The planner used to start at the current week and run forward only: the
 * moment a session was done it fell off the top of the page, and there was no
 * way to scroll back to what the week had actually looked like. Planning the
 * week ahead is most of the job, but not being able to look at the one behind
 * makes it a worse tool than the calendar.
 */
const PAST_WEEKS = 4;
const NAV_SHIFT_WEEKS = 4;

/**
 * The edge a hidden panel folds to: a slim tab where the panel was, so the
 * way back is where the panel went — not only a button in the page header.
 */
function PanelRail({ side, label, title, Icon, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={title}
      className={`shrink-0 w-9 sticky top-0 h-screen flex flex-col items-center gap-2 pt-4 bg-white/70 text-slate-400 hover:text-primary hover:bg-primary/5 transition-colors ${
        side === 'left' ? 'border-r border-slate-200/70' : 'border-l border-slate-200/70'
      }`}
    >
      <Icon className="w-4 h-4" />
      <span className="text-[10px] font-bold uppercase tracking-wider" style={{ writingMode: 'vertical-rl' }}>{label}</span>
    </button>
  );
}

// ═══════════════════════════════════════════════════════════════════════════
// WorkoutPlannerPage
// ═══════════════════════════════════════════════════════════════════════════
export default function WorkoutPlannerPage() {
  const { user } = useAuth();
  const { selectedAthleteId: globalAthleteId } = useAthleteSelection();
  const { addNotification } = useNotification();
  const { t: tr } = useTranslation('planner');
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const urlAthleteId = searchParams.get('athleteId');

  const isCoachLike = ['coach','tester','testing','admin'].includes(String(user?.role||'').toLowerCase());
  const athleteId   = urlAthleteId || (isCoachLike ? (globalAthleteId || user?._id) : user?._id);
  const coachAthleteId = isCoachLike && globalAthleteId && globalAthleteId !== user?._id ? globalAthleteId : null;

  const [anchorWeek, setAnchorWeek] = useState(() => startOfWeek(new Date()));
  const [planned,   setPlanned]   = useState([]);
  const [trainings, setTrainings] = useState([]);
  const [calendarActivities, setCalendarActivities] = useState([]);
  const [chartActivities, setChartActivities] = useState([]);
  const [templates, setTemplates] = useState([]);

  // "Save as template" on an activity files the template from inside the
  // activity sheet; it lands here without a reload of the planner data.
  useEffect(() => {
    const onSaved = (e) => {
      const tpl = e?.detail;
      if (tpl?._id) setTemplates((prev) => [tpl, ...prev.filter((t) => t._id !== tpl._id)]);
    };
    window.addEventListener('workoutTemplateSaved', onSaved);
    return () => window.removeEventListener('workoutTemplateSaved', onSaved);
  }, []);
  const [userProfile, setUserProfile] = useState(null);
  const [loading,   setLoading]   = useState(false);
  const [dragOverDay, setDragOverDay] = useState(null);   // dateStr currently hovered with a template drag

  // Mobile vs desktop: on phones we stack the planner into a vertical day list
  // and drop the drag-only template sidebar (HTML5 DnD doesn't work on touch).
  const [isMobile, setIsMobile] = useState(() => (typeof window !== 'undefined' ? window.innerWidth < 768 : false));
  const stickyRef = useRef(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [dayScrollMargin, setDayScrollMargin] = useState(88);
  useEffect(() => {
    const h = () => setIsMobile(window.innerWidth < 768);
    window.addEventListener('resize', h);
    window.addEventListener('orientationchange', h);
    return () => { window.removeEventListener('resize', h); window.removeEventListener('orientationchange', h); };
  }, []);
  useLayoutEffect(() => {
    if (!isMobile) return undefined;
    const el = stickyRef.current;
    if (!el) return undefined;
    const measure = () => setDayScrollMargin((el.offsetHeight || 0) + 12);
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [isMobile]);
  // The two side panels. Until the user has toggled one, what opens depends
  // on the width: the seven days come first, a panel only when it leaves them
  // room. A choice, once made, is kept.
  const [panels, setPanels] = useState(() => (
    getPlannerPanelsPrefs()
    || plannerPanelsDefault(typeof window !== 'undefined' ? window.innerWidth : 0)
  ));
  const togglePanel = (which) => setPanels((prev) => {
    const next = { ...prev, [which]: !prev[which] };
    setPlannerPanelsPrefs(next);
    return next;
  });
  const [modal, setModal] = useState(null); // { date, workout? }
  const [activityModal, setActivityModal] = useState(null); // { activity, plannedWorkout } — completed detail
  const [context, setContext] = useState({ ftp: 250, lt1Power: null, lt2Power: null });
  const [lastTestDate, setLastTestDate] = useState(null);

  // Arriving from a lactate test: the library is where the new templates
  // live, and the week they were written onto is the one to land on.
  const didFocusWeek = useRef(false);
  useEffect(() => {
    if (!location.state?.fromTest) return;
    setPanels((prev) => (prev.library ? prev : { ...prev, library: true }));
  }, [location.state?.fromTest]);
  useEffect(() => {
    const focus = location.state?.focusDate;
    if (!focus || didFocusWeek.current) return;
    const weekKey = toLocalDateStr(startOfWeek(new Date(`${focus}T12:00:00`)));
    const el = document.getElementById(`planner-week-${weekKey}`);
    if (!el) return;
    didFocusWeek.current = true;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [location.state?.focusDate, planned]);

  // Open the edit modal when navigated here with { editWorkout } state
  // (e.g. from PlannedWorkoutEditor's "Edit in Planner" button)
  useEffect(() => {
    const editWorkout = location.state?.editWorkout;
    if (!editWorkout) return;
    setModal({ date: editWorkout.date ? new Date(editWorkout.date) : new Date(), workout: editWorkout });
    // Clear the state so a back-nav doesn't re-open the modal
    navigate(location.pathname + location.search, { replace: true, state: {} });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.state?.editWorkout]);

  // Same calendar activity list as Dashboard — needed for matching CTL/ATL/TSB.
  useEffect(() => {
    if (!athleteId) {
      setCalendarActivities([]);
      return;
    }
    const cached = readCalendarActivitiesCache(athleteId);
    setCalendarActivities(cached);
    setHistoryLoading(!cached.length);
    fetchCalendarActivitiesForPmc(api, athleteId)
      .then((acts) => { if (acts.length) setCalendarActivities(acts); })
      .catch(() => { /* keep cache */ })
      .finally(() => setHistoryLoading(false));
  }, [athleteId]);

  const rangeStart = useMemo(() => addDays(anchorWeek, -PAST_WEEKS * 7), [anchorWeek]);
  const weekStarts = useMemo(
    () => Array.from({ length: PAST_WEEKS + VISIBLE_WEEKS }, (_, i) => addDays(rangeStart, i * 7)),
    [rangeStart],
  );
  const rangeEnd = addDays(anchorWeek, VISIBLE_WEEKS * 7 - 1);

  /**
   * Put today at the top of the screen, with the trained days above it.
   *
   * Opening on the first week drawn now means opening a month in the past,
   * which is the wrong end of the planner to land on. Today is where the work
   * is; the weeks behind it are there to be scrolled back to, not to be read
   * first.
   *
   * `scroll-margin-top` on the day cell handles the header rather than any
   * arithmetic here, so this does not need to know which element is doing the
   * scrolling or how tall the bar above it is.
   */
  const scrollToToday = useCallback(() => {
    const el = document.querySelector(`[data-planner-day="${toLocalDateStr(new Date())}"]`);
    if (!el) return false;
    requestAnimationFrame(() => el.scrollIntoView({ block: 'start', behavior: 'auto' }));
    return true;
  }, []);

  // Once the range has loaded, and once per range: the rows above today grow
  // as their sessions arrive, so scrolling before that lands short.
  const scrolledForRangeRef = useRef(null);
  useEffect(() => {
    if (loading) return;
    const key = rangeStart.toISOString();
    if (scrolledForRangeRef.current === key) return;
    scrolledForRangeRef.current = key;
    if (!wizardOpenRef.current) scrollToToday();
  }, [loading, rangeStart, scrollToToday]);

  // The library strip is measured after the first paint. Scroll again once its
  // height is known, otherwise today lands underneath it.
  const scrolledForStripRef = useRef(false);
  useEffect(() => {
    if (!isMobile || dayScrollMargin <= 88 || scrolledForStripRef.current) return;
    scrolledForStripRef.current = true;
    if (!wizardOpenRef.current) scrollToToday();
  }, [isMobile, dayScrollMargin, scrollToToday]);

  // ── Load athlete context: latest test thresholds + profile zone ranges ──────
  // The WorkoutBuilder uses `cyclingZones` (from the profile) as the primary
  // source for zone wattage so targets match what the athlete sees on their
  // Training Zones screen. Test-derived lt1Power/lt2Power are a fallback.
  useEffect(() => {
    if (!athleteId) return;
    const load = async () => {
      try {
        const [testRes, profileRes] = await Promise.all([
          api.get(`/test/list/${athleteId}`).catch(() => ({ data: [] })),
          api.get(`/user/athlete/${athleteId}/profile`).catch(() => ({ data: null })),
        ]);

        // ── Test-derived thresholds ───────────────────────────────────────────
        const tests = Array.isArray(testRes.data) ? testRes.data : [];
        const withPower = tests
          .filter(t => t.lt2Power || t.ltPower || t.lt2?.power || t.thresholds?.lt2Power || t.ftp)
          .sort((a, b) => new Date(b.date) - new Date(a.date));
        const latestTest = withPower[0];
        setLastTestDate(tests.map((x) => x?.date).filter(Boolean).sort((a, b) => new Date(b) - new Date(a))[0] || null);

        // ── Profile zone ranges ───────────────────────────────────────────────
        const pz = profileRes.data?.powerZones || {};
        const cyclingZones  = pz.cycling  || null;
        const runningZones  = pz.running  || null;
        const swimmingZones = pz.swimming || null;

        // LT2/LT1: prefer profile fields, fall back to test
        const lt2Power = cyclingZones?.lt2 || cyclingZones?.zone4?.min
          || latestTest?.lt2Power || latestTest?.lt2?.power || null;
        const lt1Power = cyclingZones?.lt1 || cyclingZones?.zone3?.min
          || latestTest?.ltPower  || latestTest?.lt1Power   || latestTest?.lt1?.power || null;
        const lt2Pace  = runningZones?.lt2  || runningZones?.zone4?.min  || null;
        const lt1Pace  = runningZones?.lt1  || runningZones?.zone3?.min  || null;

        setContext({
          ftp: lt2Power || latestTest?.ftp || 250,
          lt2Power,
          lt1Power,
          lt2Pace,
          lt1Pace,
          cyclingZones,
          runningZones,
          swimmingZones,
          athleteId,
        });
        setUserProfile(profileRes.data || null);
      } catch { /* ignore */ }
    };
    load();
  }, [athleteId]);

  // ── Load planned workouts + completed trainings for visible range ─────────
  const loadRange = useCallback(async (start) => {
    if (!athleteId) return;
    setLoading(true);
    try {
      // A week either side of what is drawn: the row above needs last week's
      // trainings to compare against, and a day can land just past the edge.
      const fetchStart = addDays(start, -(PAST_WEEKS + 1) * 7);
      const fetchEnd = addDays(start, VISIBLE_WEEKS * 7 - 1);
      const from = toLocalISO(fetchStart);
      const to = toLocalISO(fetchEnd);
      const params = { from, to };
      if (isCoachLike && globalAthleteId && globalAthleteId !== user?._id) {
        params.athleteId = globalAthleteId;
      }
      const [pw, tplResp, trainResp, extResp] = await Promise.all([
        getPlannedWorkouts(params),
        getWorkoutTemplates(),
        api.get(`/user/athlete/${athleteId}/trainings`).catch(() => ({ data: [] })),
        api.get('/api/integrations/activities', {
          params: { athleteId, summaryOnly: true, limit: 500 },
          cacheTtlMs: 60000,
        }).catch(() => ({ data: [] })),
      ]);
      setPlanned(Array.isArray(pw) ? pw : []);
      setTemplates(Array.isArray(tplResp) ? tplResp : []);

      const extList = Array.isArray(extResp.data) ? extResp.data
                    : (extResp.data?.activities || extResp.data?.data || []);
      const merged = [
        ...(Array.isArray(trainResp.data) ? trainResp.data : []),
        ...extList,
      ];
      const seen = new Set();
      const rangeEndExclusive = addDays(fetchStart, (PAST_WEEKS + VISIBLE_WEEKS + 2) * 7);
      const chartCutoff = addDays(new Date(), -120);
      const rangeTrainings = [];
      const chartList = [];
      merged.forEach((t) => {
        const id = String(t._id || t.id || t.stravaId || '');
        if (id && seen.has(id)) return;
        if (id) seen.add(id);
        const d = new Date(t.date || t.startDate || t.start_date);
        if (d >= fetchStart && d < rangeEndExclusive) rangeTrainings.push(t);
        if (d >= chartCutoff) chartList.push(t);
      });
      setTrainings(rangeTrainings);
      setChartActivities(chartList);
    } catch {
      addNotification(tr('page.loadFailed'), 'error');
    } finally {
      setLoading(false);
    }
  }, [athleteId, globalAthleteId, isCoachLike, user?._id, addNotification, tr]);

  useEffect(() => { loadRange(anchorWeek); }, [anchorWeek, loadRange]);

  // ── Draft block ───────────────────────────────────────────────────────────
  // A block is built and reviewed entirely in the browser; nothing reaches the
  // calendar until the athlete commits it. Unfinished drafts survive a reload.
  // A draft belongs to the athlete it was built for: a coach who switches to
  // someone else must not add the first athlete's plan to the second's calendar.
  const isSelf = String(athleteId || '') === String(user?._id || '');
  const [draft, setDraft] = useState(() => draftForAthlete(athleteId, isSelf));
  useEffect(() => {
    setDraft(draftForAthlete(athleteId, isSelf));
    setLastCommit(null);
    setIntakeOpen(false);
    setRaceWizard(null);
  }, [athleteId, isSelf]);
  const [committing, setCommitting] = useState(null); // { done, total }
  // What the last commit created, so it can be taken back off the calendar.
  const [lastCommit, setLastCommit] = useState(null); // { draft, ids, at, partial? }
  const [undoing, setUndoing] = useState(false);

  const updateDraft = useCallback((next) => {
    const own = next && athleteId && !next.athleteId
      ? { ...next, athleteId: String(athleteId), id: `${next.id}-${athleteId}` }
      : next;
    setDraft(own);
    if (own) saveDraft(own);
  }, [athleteId]);

  const [intakeOpen, setIntakeOpen] = useState(false);
  const planRef = useRef(null);
  const showPlan = useCallback(() => {
    requestAnimationFrame(() => {
      const el = planRef.current;
      if (!el) return;
      el.style.scrollMarginTop = '96px';
      el.scrollIntoView({ block: 'start', behavior: 'auto' });
      // On a phone the strip covers the top, and on the web a site header sits
      // above it: once it is stuck, its bottom edge says how much is hidden.
      const strip = stickyRef.current?.getBoundingClientRect();
      const hidden = strip ? strip.bottom + 8 - el.getBoundingClientRect().top : 0;
      if (hidden <= 0) return;
      el.style.scrollMarginTop = `${96 + hidden}px`;
      el.scrollIntoView({ block: 'start', behavior: 'auto' });
    });
  }, []);
  /** The race-plan wizard: null when closed, else what to open it with. */
  const [raceWizard, setRaceWizard] = useState(null);
  // Opening the wizard, or getting a plan out of it, brings it on screen.
  const wizardOpen = Boolean(raceWizard);
  // The same goes for "added, take it back": it has to be seen to be used.
  useEffect(() => { if (lastCommit) showPlan(); }, [lastCommit, showPlan]);
  const wizardOpenRef = useRef(false);
  useEffect(() => {
    if (wizardOpen || wizardOpenRef.current) showPlan();
    wizardOpenRef.current = wizardOpen;
  }, [wizardOpen, dayScrollMargin, showPlan]);
  // "Build a plan for this race" on the dashboard lands here.
  const wantedRace = location.state?.planRace;
  useEffect(() => {
    if (!wantedRace) return;
    setRaceWizard({ raceId: String(wantedRace) });
    navigate(location.pathname + location.search, { replace: true, state: {} });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantedRace]);

  /**
   * What the athlete has actually been doing, read from the activities the
   * page already holds — the intake form defaults from this rather than from
   * constants, so a block starts where the athlete is.
   */
  const historyProfile = useMemo(
    () => buildTrainingHistoryProfile(chartActivities, { userProfile, user }),
    [chartActivities, userProfile, user],
  );

  /**
   * Where the athlete's fitness actually is — the block projection continues
   * from the last point of this rather than starting from zero, so the forecast
   * joins the line they already know from the dashboard.
   */
  const pmcSeries = useMemo(() => {
    const acts = calendarActivities.length ? calendarActivities : chartActivities;
    if (!acts.length) return null;
    try {
      return computePmcFromActivities(acts, userProfile, { tssUser: user }).series;
    } catch {
      return null;
    }
  }, [calendarActivities, chartActivities, userProfile, user]);

  const startDraft = useCallback((opts) => {
    const built = buildBlockDraft(opts?.sports ? opts : {
      startDate: anchorWeek,
      weeks: 6,
      weeklyHours: 8,
      sessionsPerWeek: 5,
      recoveryEvery: 4,
      name: '6-week block',
    });
    if (!built) {
      addNotification(tr('page.blockBuildFailed'), 'error');
      return;
    }
    setIntakeOpen(false);
    updateDraft(built);
  }, [anchorWeek, updateDraft, addNotification, tr]);

  const discardDraft = useCallback(() => {
    if (draft && !window.confirm(tr('page.discardDraftConfirm'))) return;
    if (draft) deleteDraft(draft.id);
    setDraft(null);
  }, [draft, tr]);

  /**
   * What a race plan brings besides its sessions: races typed into the wizard,
   * and the taper marked on the calendar. The mark is also what tells "Apply
   * taper" on the race card that this plan already comes down before the race.
   */
  const saveRaceExtras = useCallback(async (plan) => {
    const taper = plan.weeks.filter((w) => w.phase === 'taper');
    const eve = addDays(new Date(`${plan.race.date}T12:00:00`), -1);
    const jobs = [
      ...(plan.newRaces || []).map((race) => createRaceEvent(race, coachAthleteId)),
      ...(taper.length && toLocalISO(eve) >= taper[0].startDate ? [savePeriod({
        type: 'Taper', startDate: taper[0].startDate, endDate: toLocalISO(eve), notes: plan.race.name, color: '#d97706',
      }, coachAthleteId)] : []),
    ];
    const results = await Promise.allSettled(jobs);
    if (results.some((x) => x.status === 'rejected')) addNotification(tr('racePlan.raceNotSaved'), 'warning');
  }, [coachAthleteId, addNotification, tr]);

  const commitDraft = useCallback(async () => {
    if (!draft) return;
    // Structure is attached here rather than in the draft: the preview is about
    // the shape of the block, and a session only needs its intervals once it is
    // a real workout someone might open.
    const payloads = attachStepsToPlannedWorkouts(draftToPlannedWorkouts(draft));
    setCommitting({ done: 0, total: payloads.length });
    const created = [];
    try {
      // One at a time so the progress bar reports something true, and so a
      // failure halfway leaves the sessions that did save rather than rolling
      // the whole block back with no record of what happened.
      for (const payload of payloads) {
        // eslint-disable-next-line no-await-in-loop
        const saved = await createPlannedWorkout(payload, coachAthleteId);
        created.push(saved);
        setCommitting({ done: created.length, total: payloads.length });
      }
      if (draft.kind === 'race') await saveRaceExtras(draft);
      setPlanned((prev) => [...prev, ...created]);
      created.forEach(notifyPlannedWorkoutUpdated);
      // Keep what was created, and the draft that produced it, so the whole
      // block can be taken back off the calendar in one action. Forty sessions
      // deleted one at a time is not an undo.
      setLastCommit({ draft, ids: created.map((c) => c._id).filter(Boolean), at: Date.now() });
      deleteDraft(draft.id);
      setDraft(null);
      addNotification(tr('page.sessionsAdded', { count: created.length }), 'success');
    } catch (err) {
      // Refused for the plan, not broken: the upgrade offer has already opened.
      if (!created.length && ['PREMIUM_REQUIRED', 'FEATURE_REQUIRES_UPGRADE'].includes(err?.response?.data?.code)) return;
      setPlanned((prev) => [...prev, ...created]);
      created.forEach(notifyPlannedWorkoutUpdated);
      setLastCommit(created.length
        ? { draft, ids: created.map((c) => c._id).filter(Boolean), at: Date.now(), partial: true }
        : null);
      addNotification(
        tr('page.savedPartial', { done: created.length, total: payloads.length }),
        'error',
      );
    } finally {
      setCommitting(null);
    }
  }, [draft, coachAthleteId, saveRaceExtras, addNotification, tr]);

  /**
   * Take the whole block back off the calendar.
   *
   * Deleting is best-effort per session: one that has already been edited or
   * removed elsewhere must not stop the other thirty-nine from going, and the
   * draft comes back either way so the block is not lost with it.
   */
  const undoCommit = useCallback(async () => {
    if (!lastCommit?.ids?.length) return;
    setUndoing(true);
    const removed = new Set();
    try {
      for (const id of lastCommit.ids) {
        try {
          // eslint-disable-next-line no-await-in-loop
          await deletePlannedWorkout(id, coachAthleteId);
          removed.add(String(id));
        } catch {
          // Already gone, or someone else's now — either way, not ours to fix.
        }
      }
      setPlanned((prev) => prev.filter((p) => !removed.has(String(p._id))));
      removed.forEach(notifyPlannedWorkoutDeleted);
      if (lastCommit.draft) {
        saveDraft(lastCommit.draft);
        setDraft(lastCommit.draft);
      }
      const missed = lastCommit.ids.length - removed.size;
      addNotification(
        missed === 0
          ? tr('page.undoDone', { count: removed.size })
          : tr('page.undoPartial', { removed: removed.size, missed }),
        missed === 0 ? 'success' : 'warning',
      );
      setLastCommit(null);
    } finally {
      setUndoing(false);
    }
  }, [lastCommit, coachAthleteId, addNotification, tr]);

  // Repetitions of a session are written outside this page's own handlers.
  usePlannedWorkoutEvents(setPlanned);

  // ── CRUD handlers ─────────────────────────────────────────────────────────
  const handleSave = async (data) => {
    // A failure is reported by the modal itself, next to its Save button —
    // a Free athlete's refused save says what it needs; a network error says
    // what it was.
    const saved = modal.workout?._id
      ? await updatePlannedWorkout(modal.workout._id, data, coachAthleteId, { inline: true })
      : await createPlannedWorkout(data, coachAthleteId, { inline: true });
    setPlanned(prev => upsertPlannedWorkoutList(prev, saved));
    notifyPlannedWorkoutUpdated(saved);
    setModal(null);
    addNotification(modal.workout?._id ? tr('page.workoutUpdated') : tr('page.workoutPlanned'), 'success');
    return saved;
  };

  // Drag-and-drop a template onto a day → save it straight away, no modal.
  const saveTemplateOnDay = async (day, tpl) => {
    try {
      const payload = {
        date: toLocalISO(day),
        sport: tpl.sport,
        title: tpl.name,
        steps: tpl.steps,
        description: tpl.description || undefined,
        comment: tpl.comment || undefined,
        category: tpl.category || undefined,
        plannedDuration: stepTotalSecs(tpl.steps) || undefined,
      };
      const created = await createPlannedWorkout(payload, coachAthleteId);
      setPlanned(prev => [...prev, created]);
      notifyPlannedWorkoutUpdated(created);
      addNotification(tr('page.workoutPlanned'), 'success');
    } catch {
      addNotification(tr('page.planFailed'), 'error');
    }
  };

  const handleDelete = async (pw) => {
    if (!window.confirm(tr('page.deleteConfirm'))) return;
    try {
      await deletePlannedWorkout(pw._id, coachAthleteId);
      setPlanned(prev => prev.filter(p => p._id !== pw._id));
      notifyPlannedWorkoutDeleted(pw._id);
      setModal(null);
      addNotification(tr('page.deleted'), 'success');
    } catch {
      addNotification(tr('page.deleteFailed'), 'error');
    }
  };

  // Resolve the prefixed activity id the detail modal needs to load Strava /
  // FIT / manual sources (same scheme the Training Calendar uses).
  const resolveActivityId = (t) => {
    let id = String(t.id || '');
    if (/^(strava|fit|training|regular|garmin)-/.test(id)) return id;
    const src = String(t.source || '').toLowerCase();
    if (t.stravaId) return `strava-${t.stravaId}`;
    if (src.includes('strava') && t.sourceId) return `strava-${t.sourceId}`;
    if (src.includes('garmin') && t.sourceId) return `garmin-${t.sourceId}`;
    if (t._id) return `training-${t._id}`;
    return id;
  };

  // Open a completed activity in the full (editable) detail modal — IN PLACE,
  // without leaving the planner. When it fulfils a planned workout, pass that
  // plan too so the modal shows planned + completed together (one box → one
  // combined modal).
  const openCompleted = (t, pw = null) => {
    const id = resolveActivityId(t);
    if (!id) return;
    setActivityModal({ activity: { ...t, id }, plannedWorkout: pw || null });
  };

  const handleComplete = async (pw) => {
    try {
      const updated = await updatePlannedWorkout(pw._id, { status: 'completed' }, coachAthleteId);
      setPlanned(prev => prev.map(p => p._id === updated._id ? updated : p));
      notifyPlannedWorkoutUpdated(updated);
      addNotification(tr('page.markedCompleted'), 'success');
    } catch {
      addNotification(tr('page.updateFailed'), 'error');
    }
  };

  // ── Render ────────────────────────────────────────────────────────────────
  const today = new Date();

  const weekRow = (ws) => (
      <div id={`planner-week-${toLocalDateStr(ws)}`} key={ws.toISOString()}>
      <PlannerWeekRow
        weekStart={ws}
        planned={planned}
        trainings={trainings}
        prevWeekTrainings={filterItemsForWeek(trainings, addDays(ws, -7))}
        context={context}
        user={user}
        userProfile={userProfile}
        isMobile={isMobile}
        today={today}
        dragOverDay={dragOverDay}
        setDragOverDay={setDragOverDay}
        onEdit={(day, pw) => setModal({ date: day, workout: pw })}
        onDelete={handleDelete}
        onComplete={handleComplete}
        onStart={(pw) => navigate(`/workout-execution/${pw._id}${urlAthleteId ? `?athleteId=${urlAthleteId}` : ''}`)}
        onOpenCompleted={openCompleted}
        onAddDay={(day) => setModal({ date: day, workout: null })}
        onDropTemplate={saveTemplateOnDay}
        scrollMarginTop={isMobile ? dayScrollMargin : 210 /* leaves the planning buttons in view */}
      />
      </div>
    );

  return (
    <div className="min-h-full bg-slate-50 flex">
      {/* Left: draggable template library — desktop only (drag-and-drop is a
          mouse affordance; on phones the planner goes full-width). */}
      {!isMobile && (panels.library ? (
        <WorkoutTemplateLibrary
          templates={templates}
          onClose={() => togglePanel('library')}
          onOpenTemplate={(tpl) => setModal({
            date: today,
            workout: {
              title: tpl.name, sport: tpl.sport, steps: tpl.steps,
              description: tpl.builtIn ? '' : (tpl.desc || ''),
              comment: tpl.builtIn ? '' : (tpl.comment || ''),
              category: tpl.category || '',
            },
          })}
          onDeleteTemplate={async (tpl) => {
            if (!window.confirm(tr('page.deleteTemplateConfirm', { name: tpl.name }))) return;
            try {
              await deleteWorkoutTemplate(tpl.id);
              setTemplates((prev) => prev.filter((t) => t._id !== tpl.id));
              addNotification(tr('page.templateDeleted'), 'success');
            } catch {
              addNotification(tr('page.templateDeleteFailed'), 'error');
            }
          }}
        />
      ) : (
        <PanelRail side="left" label={tr('page.library')} title={tr('page.showLibrary')} Icon={RectangleStackIcon} onClick={() => togglePanel('library')} />
      ))}

      {/* Planner + progress charts */}
      <div className={`flex-1 min-w-0 ${isMobile ? '' : 'flex'}`}>
      {/* Same switcher as the calendar. The Planner segment was added there
          without adding it here, which left the planner a dead end — the only
          way back was the bottom tab bar. Calendar and Charts are one page, so
          they navigate with the tab in the query string. */}
      {isMobile && (
        <div ref={stickyRef} className="sticky top-0 z-20 bg-slate-50/95 backdrop-blur-sm border-b border-slate-200/80">
          <div className="flex bg-gray-100 rounded-xl p-0.5 mx-3 mt-2 mb-2">
            {[['calendar', tr('page.tabCalendar')], ['charts', tr('page.tabCharts')], ['planner', tr('page.tabPlanner')]].map(([tab, label]) => (
              <button
                key={tab}
                onClick={() => {
                  if (tab === 'planner') {
                    setAnchorWeek(startOfWeek(new Date()));
                    scrollToToday();
                    return;
                  }
                  navigate(`/training-calendar?tab=${tab}`);
                }}
                className={`flex-1 py-1.5 text-sm font-semibold rounded-lg transition-all touch-manipulation ${
                  tab === 'planner' ? 'bg-white shadow text-gray-900' : 'text-gray-500'
                }`}
                style={{ WebkitTapHighlightColor: 'transparent' }}
              >{label}</button>
            ))}
          </div>
          <WorkoutTemplateLibrary
            variant="strip"
            action={(
              <button
                type="button"
                onClick={() => { if (!draft && !raceWizard) setRaceWizard({}); showPlan(); }}
                className="shrink-0 -my-1 py-1 text-xs font-semibold text-primary touch-manipulation"
              >
                {tr(draft ? 'racePlan.showDraft' : 'racePlan.open')}
              </button>
            )}
            templates={templates}
            setDragOverDay={setDragOverDay}
            onDropOnDay={saveTemplateOnDay}
            onOpenTemplate={(tpl) => setModal({
              date: today,
              workout: {
                title: tpl.name, sport: tpl.sport, steps: tpl.steps,
                description: tpl.builtIn ? '' : (tpl.desc || ''),
                comment: tpl.builtIn ? '' : (tpl.comment || ''),
                category: tpl.category || '',
              },
            })}
          />
        </div>
      )}
      <div className="flex-1 p-4 sm:p-6 min-w-0">
      {/* Header */}
      <div className={`mb-4 ${isMobile ? 'flex flex-col items-start gap-3' : 'flex items-end justify-between gap-4'}`}>
        <div className="min-w-0">
          <h1 className={`font-bold text-slate-900 leading-tight ${isMobile ? 'text-xl' : 'text-2xl'}`}>{tr('page.title')}</h1>
          <div className="flex items-center gap-2 mt-1 flex-wrap">
            <p className="text-sm font-medium text-slate-500 tabular-nums">
              {rangeStart.toLocaleDateString(getLocale('en-GB'), { day: 'numeric', month: 'short' })} –{' '}
              {rangeEnd.toLocaleDateString(getLocale('en-GB'), { day: 'numeric', month: 'short', year: 'numeric' })}
            </p>
            <span className="text-xs text-slate-400">· {tr('common:time.weeks', { count: PAST_WEEKS + VISIBLE_WEEKS })}</span>
            {loading && <div className="w-3.5 h-3.5 border-2 border-primary border-t-transparent rounded-full animate-spin" />}
          </div>
        </div>
        <div className="flex items-center gap-2 self-start">
        {!isMobile && (
          <div className="flex items-center gap-0.5 bg-white rounded-xl ring-1 ring-slate-200 shadow-sm p-1">
            {[
              ['library', tr('page.library'), RectangleStackIcon, tr('page.libraryHint')],
              ['progress', tr('page.progress'), ChartBarIcon, tr('page.progressHint')],
            ].map(([key, label, Icon, title]) => (
              <button
                key={key}
                type="button"
                onClick={() => togglePanel(key)}
                aria-pressed={panels[key]}
                title={title}
                className={`flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1.5 rounded-lg transition-colors ${
                  panels[key] ? 'bg-primary/10 text-primary' : 'text-slate-500 hover:bg-slate-100 hover:text-slate-700'
                }`}
              >
                <Icon className="w-4 h-4" />
                {label}
              </button>
            ))}
          </div>
        )}
        <div className="flex items-center gap-0.5 bg-white rounded-xl ring-1 ring-slate-200 shadow-sm p-1">
          <button
            type="button"
            onClick={() => setAnchorWeek((d) => startOfWeek(addDays(d, -NAV_SHIFT_WEEKS * 7)))}
            aria-label={tr('page.prevWeeks')}
            className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 transition-colors"
          >
            <ChevronLeftIcon className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              setAnchorWeek(startOfWeek(new Date()));
              // When the range is already this one nothing re-renders, so the
              // effect above never fires; this covers that and is harmless
              // otherwise.
              scrollToToday();
            }}
            className="text-xs font-semibold px-3 py-1.5 rounded-lg hover:bg-slate-100 text-slate-700 transition-colors"
          >
            {tr('common:time.today')}
          </button>
          <button
            type="button"
            onClick={() => setAnchorWeek((d) => startOfWeek(addDays(d, NAV_SHIFT_WEEKS * 7)))}
            aria-label={tr('page.nextWeeks')}
            className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 transition-colors"
          >
            <ChevronRightIcon className="w-4 h-4" />
          </button>
        </div>
        </div>
      </div>

      {/* Athlete context chips */}
      {(context.ftp || context.lt1Power || context.lt2Power) && (
        <div className="mb-4 flex flex-wrap items-center gap-1.5">
          {context.ftp && (
            <span className="text-[11px] px-2 py-0.5 rounded-full bg-primary/10 text-primary font-semibold">
              FTP {Math.round(context.ftp)} W
            </span>
          )}
          {context.lt1Power && (
            <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 font-semibold">
              LT1 {Math.round(context.lt1Power)} W
            </span>
          )}
          {context.lt2Power && (
            <span className="text-[11px] px-2 py-0.5 rounded-full bg-red-100 text-red-600 font-semibold">
              LT2 {Math.round(context.lt2Power)} W
            </span>
          )}
        </div>
      )}

      {/* Stacked weeks — each row: 7-day grid + right summary column */}
      {weekStarts.slice(0, PAST_WEEKS).map(weekRow)}

      {/* Right above this week, where the planner opens. At the top of the page
          it sat a month of past weeks away from anything on screen. */}
      <div ref={planRef}>
      {/* Draft block — review the whole thing before any of it is created. */}
      {raceWizard ? (
        <div className="mb-4">
          <RacePlanWizard
            profile={historyProfile}
            loading={historyLoading}
            ctl={pmcSeries?.length ? pmcSeries[pmcSeries.length - 1].Fitness : null}
            athleteId={coachAthleteId}
            lastTestDate={lastTestDate}
            initial={raceWizard.initial}
            initialRaceId={raceWizard.raceId}
            isMobile={isMobile}
            onBuild={(built) => {
              if (draft) deleteDraft(draft.id);
              setRaceWizard(null);
              updateDraft(built);
            }}
            onStep={showPlan}
            onCancel={() => setRaceWizard(null)}
          />
        </div>
      ) : draft ? (
        <div className="mb-4">
          <PlanBlockPreview
            key={draft.createdAt}
            onEditInputs={draft.inputs ? () => setRaceWizard({ initial: draft.inputs }) : null}
            draft={draft}
            existingPlanned={planned}
            onChange={updateDraft}
            onCommit={commitDraft}
            onDiscard={discardDraft}
            committing={committing}
            pmcSeries={pmcSeries}
          />
        </div>
      ) : lastCommit ? (
        /* The block is on the calendar. Until this is dismissed it can go back
           off it in one action — the alternative is deleting forty sessions by
           hand, which is not an undo. */
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-3 py-2.5">
          <div className="text-sm text-emerald-900 min-w-0">
            <Trans
              i18nKey={lastCommit.partial ? 'planner:page.committedPartial' : 'planner:page.committed'}
              count={lastCommit.ids.length}
              components={{ b: <span className="font-semibold" /> }}
            />
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={undoCommit}
              disabled={undoing}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-white border border-emerald-300 text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
            >
              {undoing ? tr('page.removing') : tr('page.undoRemove')}
            </button>
            <button
              type="button"
              onClick={() => setLastCommit(null)}
              disabled={undoing}
              className="px-2 py-1.5 text-xs font-semibold text-emerald-700 hover:text-emerald-900 disabled:opacity-50"
            >
              {tr('page.keep')}
            </button>
          </div>
        </div>
      ) : intakeOpen ? (
        <div className="mb-4">
          <PlannerIntake
            profile={historyProfile}
            startDate={anchorWeek}
            isMobile={isMobile}
            onBuild={startDraft}
            onCancel={() => setIntakeOpen(false)}
          />
        </div>
      ) : (
        <div className="mb-4 grid gap-2 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => setRaceWizard({})}
            className="rounded-2xl bg-primary/10 px-4 py-3 text-left hover:bg-primary/15 transition-colors"
          >
            <span className="block text-sm font-semibold text-primary">{tr('racePlan.open')}</span>
            <span className="block text-xs text-gray-500">{tr('racePlan.openHint')}</span>
          </button>
          <button
            type="button"
            onClick={() => setIntakeOpen(true)}
            className="rounded-2xl border-2 border-dashed border-gray-200 px-4 py-3 text-sm font-semibold text-gray-500 hover:border-primary/40 hover:text-primary transition-colors"
          >
            {tr('page.planBlock')}
          </button>
        </div>
      )}
      </div>

      {weekStarts.slice(PAST_WEEKS).map(weekRow)}

      {isMobile && (
        <PlannerProgressPanel
          weekStarts={weekStarts}
          planned={planned}
          trainings={trainings}
          calendarActivities={calendarActivities}
          chartActivities={chartActivities}
          context={context}
          user={user}
          userProfile={userProfile}
          compact
        />
      )}

      {/* Plan modal (shared component) */}
      {modal && (
        <WorkoutPlanModal
          date={modal.date}
          workout={modal.workout}
          context={context}
          templates={templates}
          onTemplateSaved={(tpl) => { if (tpl?._id) setTemplates((prev) => [tpl, ...prev.filter((t) => t._id !== tpl._id)]); }}
          onSave={handleSave}
          onDelete={handleDelete}
          onClose={() => setModal(null)}
        />
      )}

      {/* Completed-activity detail — opens in place over the planner. Passing
          plannedWorkout shows the planned + completed together. */}
      {activityModal && (
        <Suspense fallback={null}>
          <ActivityFullModal
            activity={activityModal.activity}
            plannedWorkout={activityModal.plannedWorkout}
            athleteId={coachAthleteId || athleteId}
            onClose={() => { setActivityModal(null); loadRange(anchorWeek); }}
            onDeleted={() => { setActivityModal(null); loadRange(anchorWeek); }}
            onPlannedSaved={() => { setActivityModal(null); loadRange(anchorWeek); }}
          />
        </Suspense>
      )}
      </div>

      {!isMobile && (panels.progress ? (
        <PlannerProgressPanel
          weekStarts={weekStarts}
          planned={planned}
          trainings={trainings}
          calendarActivities={calendarActivities}
          chartActivities={chartActivities}
          context={context}
          user={user}
          userProfile={userProfile}
          onClose={() => togglePanel('progress')}
        />
      ) : (
        <PanelRail side="right" label={tr('page.progress')} title={tr('page.showProgress')} Icon={ChartBarIcon} onClick={() => togglePanel('progress')} />
      ))}
      </div>
    </div>
  );
}
