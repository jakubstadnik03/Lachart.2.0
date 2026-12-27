/**
 * WorkoutTemplateLibrary — left panel of the Workout Planner: the coach's own
 * saved templates and every built-in workout, filtered by sport and category
 * (menus) or a word from the name. Drag one onto a day to plan it; click one
 * to open it in the builder.
 *
 * The built-ins used to appear only until the first template was saved, and
 * then the whole catalogue vanished — the planner's library had thirteen
 * bike/run/swim starters or the coach's three, never both.
 *
 * Drag payload is set on `application/x-lachart-template` as JSON so the day
 * columns can read it on drop.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import ReactDOM from 'react-dom';
import { MagnifyingGlassIcon, ChevronLeftIcon } from '@heroicons/react/24/outline';
import { PlannerSportIcon, plannerSportKey, plannerSportColor } from './WorkoutPlanModal';
import { PRESET_CATALOG, PRESET_CATEGORY_LABELS, buildPresetSteps } from './WorkoutBuilder';
import { WorkoutStepsSummary } from './WorkoutStepsPreview';
import HoverCard from '../shared/HoverCard';
import { useCategories } from '../../context/CategoryContext';
import { useTranslation } from '../../i18n';
import Trans from '../../i18n/Trans';
import tc from '../../i18n/content';

const SPORT_ORDER = ['bike', 'run', 'swim', 'strength', 'hike', 'ski', 'walk', 'brick', 'rowing', 'other'];
const SPORT_LABELS = {
  bike: 'Bike', run: 'Run', swim: 'Swim', strength: 'Strength', hike: 'Hike', ski: 'Ski',
  walk: 'Walk', brick: 'Brick', rowing: 'Rowing', mtbike: 'MTB', crosstrain: 'Cross-training',
  lactate: 'Lactate test', other: 'Other',
};

function stepSecs(steps) {
  if (!Array.isArray(steps)) return 0;
  const visited = new Set();
  let total = 0;
  steps.forEach((s) => {
    if (!s.groupId) { total += Number(s.durationSeconds) || 0; return; }
    if (visited.has(s.groupId)) return;
    visited.add(s.groupId);
    const group = steps.filter((x) => x.groupId === s.groupId);
    const reps = (group.find((x) => x.isGroupHeader)?.groupRepeat) || 1;
    group.forEach((gs) => { total += (Number(gs.durationSeconds) || 0) * reps; });
  });
  return total;
}
function fmtDur(secs) {
  if (!secs) return '';
  const h = Math.floor(secs / 3600), m = Math.round((secs % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

/** One draggable, clickable row: hover shows the laps, a click opens it in the planner. */
function TemplateRow({ item, onOpen, onDelete, categoryLabel }) {
  const { t } = useTranslation('planner');
  const dur = fmtDur(stepSecs(item.steps));
  const meta = [
    SPORT_LABELS[item.sportKey] ? t(`sports.${item.sportKey}`) : item.sportKey, dur,
    item.category ? categoryLabel(item.category) : null,
    item.difficulty ? t(`saveTemplate.difficulties.${item.difficulty}`) : null,
  ]
    .filter(Boolean).join(' · ');
  return (
    <HoverCard content={<WorkoutStepsSummary title={item.name} sport={item.sport} steps={item.steps} note={!item.builtIn && item.desc ? item.desc : t('library.dragHint')} />}>
    <div
      draggable
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'copy';
        e.dataTransfer.setData(
          'application/x-lachart-template',
          JSON.stringify({ name: item.name, sport: item.sport, steps: item.steps, description: item.builtIn ? '' : item.desc, comment: item.builtIn ? '' : (item.comment || ''), category: item.category || '' }),
        );
      }}
      onClick={() => onOpen?.(item)}
      title={item.desc ? t('library.rowTitleDesc', { desc: item.desc }) : t('library.rowTitle')}
      className="group flex items-center gap-2 pl-2 pr-2.5 py-2 rounded-xl ring-1 ring-slate-200/70 bg-white hover:ring-primary/40 hover:shadow-sm cursor-pointer transition-all"
      style={{ borderLeft: `3px solid ${item.color || plannerSportColor(item.sport)}` }}
    >
      <span className="w-5 h-5 shrink-0 flex items-center justify-center">
        <PlannerSportIcon sport={item.sport} size={14} color={plannerSportColor(item.sport)} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-[12.5px] font-semibold text-slate-800 truncate">{item.name}</div>
        <div className="text-[10.5px] text-slate-400 truncate">{meta}</div>
      </div>
      {onDelete && !item.builtIn && (
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onDelete(item); }}
          aria-label={t('library.deleteAria', { name: item.name })}
          title={t('library.deleteTitle')}
          className="hidden group-hover:flex w-5 h-5 items-center justify-center rounded text-slate-300 hover:text-red-500 hover:bg-red-50 shrink-0"
        >
          <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12h10l1-12M9 7V4h6v3" /></svg>
        </button>
      )}
      <svg className="w-3.5 h-3.5 text-slate-300 group-hover:text-primary/50 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <circle cx="9" cy="6" r="1" /><circle cx="15" cy="6" r="1" />
        <circle cx="9" cy="12" r="1" /><circle cx="15" cy="12" r="1" />
        <circle cx="9" cy="18" r="1" /><circle cx="15" cy="18" r="1" />
      </svg>
    </div>
    </HoverCard>
  );
}

const selectClass = 'w-full text-xs font-semibold px-2 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-slate-700 outline-none focus:border-primary/40 focus:bg-white transition-colors appearance-none';
const SELECT_ARROW = {
  backgroundImage: "url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%2394a3b8' stroke-width='2.5' stroke-linecap='round' stroke-linejoin='round'><path d='M6 9l6 6 6-6'/></svg>\")",
  backgroundRepeat: 'no-repeat',
  backgroundPosition: 'right 8px center',
  paddingRight: 24,
};

function nudgeScroll(clientY) {
  let scroller = document.querySelector('[data-planner-day]');
  while (scroller && scroller !== document.documentElement) {
    const oy = getComputedStyle(scroller).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && scroller.scrollHeight > scroller.clientHeight + 1) break;
    scroller = scroller.parentElement;
  }
  const target = scroller && scroller !== document.documentElement ? scroller : document.scrollingElement;
  if (!target) return;
  const rect = target === document.scrollingElement
    ? { top: 0, bottom: window.innerHeight }
    : target.getBoundingClientRect();
  const edge = 72;
  if (clientY > rect.bottom - edge) target.scrollTop += 18;
  else if (clientY < rect.top + edge) target.scrollTop -= 18;
}

function dayUnderPoint(x, y) {
  const hit = document.elementFromPoint(x, y);
  return hit?.closest?.('[data-planner-day]')?.getAttribute('data-planner-day') || null;
}

export default function WorkoutTemplateLibrary({
  templates = [],
  onOpenTemplate = null,
  onDeleteTemplate = null,
  onClose = null,
  variant = 'panel',
  /** Strip only: something to press at the end of the hint line. */
  action = null,
  onDropOnDay = null,
  setDragOverDay = null,
}) {
  const { t: tr } = useTranslation('planner');
  const [sport, setSport] = useState('all');
  const [cat, setCat] = useState('all');
  const [q, setQ] = useState('');
  // "Saved only" drops the built-in catalogue so the coach sees just their own.
  const [savedOnly, setSavedOnly] = useState(false);
  // A click opens the workout in the planner — laps in the builder, the day
  // to plan it on in the header (today until changed).
  const openInPlanner = (item) => onOpenTemplate?.(item, 'plan');
  const { categories } = useCategories();
  const categoryLabel = (id) => tc((categories || []).find((c) => c.id === id)?.label) || (PRESET_CATEGORY_LABELS[id] ? tr(`presetCategories.${id}`) : id);

  // Built once: the steps of every preset, so scrolling the list costs nothing.
  const builtIn = useMemo(() => PRESET_CATALOG.map((p) => ({
    id: `preset-${p.key}`, name: p.name, sport: p.sport, sportKey: plannerSportKey(p.sport),
    category: p.cat || null, desc: p.desc, color: p.color, steps: buildPresetSteps(p.key), builtIn: true,
  })), []);
  const mine = useMemo(() => (templates || []).filter((t) => t && !t.isDefault).map((t) => ({
    id: t._id, name: t.name, sport: t.sport, sportKey: plannerSportKey(t.sport),
    category: (Array.isArray(t.tags) && t.tags[0]) || null,
    fromTest: Array.isArray(t.tags) && t.tags.includes('from-test'),
    desc: t.description || '', comment: t.comment || '', steps: t.steps || [], builtIn: false,
    difficulty: t.difficulty || null,
  })), [templates]);

  const sports = useMemo(() => {
    const present = new Set([...builtIn, ...mine].map((t) => t.sportKey));
    return SPORT_ORDER.filter((s) => present.has(s)).concat([...present].filter((s) => !SPORT_ORDER.includes(s)));
  }, [builtIn, mine]);

  const inSport = (t) => sport === 'all' || t.sportKey === sport;
  // The categories the chosen sport actually has, in the catalogue's order.
  const catOrder = Object.keys(PRESET_CATEGORY_LABELS);
  const cats = [...new Set([...builtIn, ...mine].filter(inSport).map((t) => t.category).filter(Boolean))]
    .sort((a, b) => {
      const ia = catOrder.indexOf(a), ib = catOrder.indexOf(b);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib) || String(a).localeCompare(String(b));
    });
  // A category that left with the sport switch means "all" again.
  const effectiveCat = cat !== 'all' && !cats.includes(cat) ? 'all' : cat;

  const needle = q.trim().toLowerCase();
  const matches = (t) => inSport(t)
    && (effectiveCat === 'all' || t.category === effectiveCat)
    && (!needle || `${t.name} ${t.desc || ''} ${t.category ? categoryLabel(t.category) : ''}`.toLowerCase().includes(needle));
  const mineShown = mine.filter(matches);
  const fromTestShown = mineShown.filter((t) => t.fromTest);
  const savedShown = mineShown.filter((t) => !t.fromTest);
  const builtInShown = savedOnly ? [] : builtIn.filter(matches);
  const stripItems = [...fromTestShown, ...savedShown, ...builtInShown];

  const dragRef = useRef(null);
  const [ghost, setGhost] = useState(null);

  useEffect(() => () => {
    const session = dragRef.current;
    if (session?.raf) cancelAnimationFrame(session.raf);
  }, []);

  const beginDrag = (item, x, y) => {
    const session = { item, x, y, over: null, raf: 0 };
    dragRef.current = session;
    setGhost({ x, y, name: item.name, color: item.color || plannerSportColor(item.sport) });
    document.body.style.touchAction = 'none';
    const loop = () => {
      const s = dragRef.current;
      if (!s) return;
      nudgeScroll(s.y);
      const day = dayUnderPoint(s.x, s.y);
      if (day !== s.over) {
        s.over = day;
        setDragOverDay?.(day);
      }
      s.raf = requestAnimationFrame(loop);
    };
    session.raf = requestAnimationFrame(loop);
    if (typeof navigator !== 'undefined' && navigator.vibrate) navigator.vibrate(12);
  };

  const finishDrag = () => {
    const session = dragRef.current;
    if (!session) return;
    cancelAnimationFrame(session.raf);
    const dateStr = dayUnderPoint(session.x, session.y);
    dragRef.current = null;
    setGhost(null);
    setDragOverDay?.(null);
    document.body.style.touchAction = '';
    if (!dateStr || !onDropOnDay) return;
    const item = session.item;
    onDropOnDay(new Date(`${dateStr}T12:00:00`), {
      name: item.name,
      sport: item.sport,
      steps: item.steps,
      description: item.builtIn ? '' : (item.desc || ''),
      comment: item.builtIn ? '' : (item.comment || ''),
      category: item.category || '',
    });
  };

  const pressChip = (e, item) => {
    if (e.button != null && e.button !== 0) return;
    const pointerId = e.pointerId;
    const startX = e.clientX;
    const startY = e.clientY;
    let mode = 'pending';
    const timer = setTimeout(() => {
      if (mode !== 'pending') return;
      mode = 'drag';
      beginDrag(item, startX, startY);
    }, 220);
    const onMove = (ev) => {
      if (ev.pointerId !== pointerId) return;
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (mode === 'pending' && Math.hypot(dx, dy) > 8) {
        clearTimeout(timer);
        mode = 'scroll';
      }
      if (mode === 'drag') {
        ev.preventDefault();
        const session = dragRef.current;
        if (!session) return;
        session.x = ev.clientX;
        session.y = ev.clientY;
        setGhost((g) => (g ? { ...g, x: ev.clientX, y: ev.clientY } : g));
      }
    };
    const onUp = (ev) => {
      if (ev.pointerId !== pointerId) return;
      clearTimeout(timer);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      if (mode === 'drag') finishDrag();
    };
    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  if (variant === 'strip') {
    return (
      <div className="px-3 pb-2">
        <div className="flex items-center gap-1.5">
          <div className="relative flex-1 min-w-0">
            <MagnifyingGlassIcon className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={tr('library.searchStrip')}
              className="w-full text-sm pl-8 pr-3 py-1.5 rounded-xl border border-slate-200 bg-white text-slate-800 outline-none focus:border-primary/40"
            />
          </div>
          <select
            value={sport}
            onChange={(e) => setSport(e.target.value)}
            className="text-xs font-semibold px-2 py-1.5 rounded-xl border border-slate-200 bg-white text-slate-700 max-w-[108px]"
            aria-label={tr('common:people.sport')}
          >
            <option value="all">{tr('common:sports.all')}</option>
            {sports.map((s) => <option key={s} value={s}>{SPORT_LABELS[s] ? tr(`sports.${s}`) : s}</option>)}
          </select>
        </div>
        <div
          className="mt-2 flex gap-2 overflow-x-auto pb-0.5 -mx-3 px-3"
          style={{ WebkitOverflowScrolling: 'touch', touchAction: 'pan-x' }}
        >
          {stripItems.length === 0 ? (
            <p className="text-[12px] text-slate-400 py-3">{tr('library.noMatchStrip')}</p>
          ) : stripItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onPointerDown={(e) => pressChip(e, item)}
              onContextMenu={(e) => e.preventDefault()}
              className="shrink-0 w-[148px] text-left rounded-xl bg-white ring-1 ring-slate-200 px-2.5 py-2 active:scale-[0.98]"
              style={{ borderLeft: `3px solid ${item.color || plannerSportColor(item.sport)}`, WebkitTouchCallout: 'none', WebkitUserSelect: 'none' }}
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <PlannerSportIcon sport={item.sport} size={14} color={plannerSportColor(item.sport)} />
                <span className="text-[12px] font-semibold text-slate-800 truncate">{item.name}</span>
              </div>
              <div className="mt-0.5 text-[10px] text-slate-400 truncate">
                {item.builtIn ? tr('library.builtIn') : tr('library.saved')}
                {fmtDur(stepSecs(item.steps)) ? ` · ${fmtDur(stepSecs(item.steps))}` : ''}
              </div>
            </button>
          ))}
        </div>
        <div className="mt-1 flex items-center justify-between gap-3">
          <p className="text-[10px] text-slate-400">{tr('library.holdHint')}</p>
          {action}
        </div>
        {ghost && ReactDOM.createPortal(
          <div
            className="fixed z-[10060] pointer-events-none rounded-xl bg-white shadow-xl ring-1 ring-primary/40 px-2.5 py-2 text-[12px] font-semibold text-slate-800 max-w-[180px] truncate"
            style={{ left: ghost.x + 14, top: ghost.y - 18, borderLeft: `3px solid ${ghost.color}` }}
          >
            {ghost.name}
          </div>,
          document.body,
        )}
      </div>
    );
  }

  return (
    <aside className="w-64 shrink-0 border-r border-slate-200/70 bg-white flex flex-col h-screen sticky top-0">
      <div className="p-3 border-b border-slate-100">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="text-xs font-bold uppercase tracking-wider text-slate-500">{tr('library.title')}</div>
            <p className="text-[10.5px] text-slate-400 mb-2.5">{tr('library.dragHint')}</p>
          </div>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label={tr('library.hide')}
              title={tr('library.hide')}
              className="-mr-1 -mt-1 p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors"
            >
              <ChevronLeftIcon className="w-4 h-4" />
            </button>
          )}
        </div>
        <div className="relative">
          <MagnifyingGlassIcon className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={tr('library.searchTitle')}
            className="w-full text-sm pl-8 pr-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-slate-800 outline-none focus:border-primary/40 focus:bg-white transition-colors"
          />
        </div>
        <div className="grid grid-cols-2 gap-1.5 mt-2">
          <label className="block">
            <span className="sr-only">{tr('common:people.sport')}</span>
            <select value={sport} onChange={(e) => setSport(e.target.value)} className={selectClass} style={SELECT_ARROW} aria-label={tr('common:people.sport')}>
              <option value="all">{tr('common:sports.all')}</option>
              {sports.map((s) => <option key={s} value={s}>{SPORT_LABELS[s] ? tr(`sports.${s}`) : s}</option>)}
            </select>
          </label>
          <label className="block">
            <span className="sr-only">{tr('saveTemplate.category')}</span>
            <select value={effectiveCat} onChange={(e) => setCat(e.target.value)} className={selectClass} style={SELECT_ARROW} aria-label={tr('saveTemplate.category')}>
              <option value="all">{tr('library.allCategories')}</option>
              {cats.map((c) => <option key={c} value={c}>{categoryLabel(c)}</option>)}
            </select>
          </label>
        </div>
        <label className="flex items-center gap-2 mt-2 text-[11px] font-semibold text-slate-500 select-none cursor-pointer">
          <input
            type="checkbox"
            checked={savedOnly}
            onChange={(e) => setSavedOnly(e.target.checked)}
            className="w-3.5 h-3.5 rounded border-slate-300 text-primary focus:ring-primary/30"
          />
          {tr('library.savedOnly')}
        </label>
      </div>

      <div className="flex-1 overflow-y-auto p-2 space-y-3">
        {fromTestShown.length === 0 && savedShown.length === 0 && builtInShown.length === 0 ? (
          <div className="text-[12px] text-slate-400 px-2 py-4 text-center">
            {savedOnly
              ? tr('library.emptySaved')
              : tr('library.emptyNoMatch')}
          </div>
        ) : (
          <>
            {fromTestShown.length > 0 && (
              <section>
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-1 mb-1.5">{tr('library.fromTest')}</p>
                <div className="space-y-1.5">
                  {fromTestShown.map((t) => <TemplateRow key={t.id} item={t} onOpen={openInPlanner} onDelete={onDeleteTemplate} categoryLabel={categoryLabel} />)}
                </div>
              </section>
            )}
            {savedShown.length > 0 && (
              <section>
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-1 mb-1.5">{tr('library.myTemplates')}</p>
                <div className="space-y-1.5">
                  {savedShown.map((t) => <TemplateRow key={t.id} item={t} onOpen={openInPlanner} onDelete={onDeleteTemplate} categoryLabel={categoryLabel} />)}
                </div>
              </section>
            )}
            {builtInShown.length > 0 && (
              <section>
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-1 mb-1.5">
                  <Trans i18nKey="planner:library.builtInWorkouts" values={{ count: builtInShown.length }} components={{ n: <span className="font-medium normal-case tracking-normal text-slate-300" /> }} />
                </p>
                <div className="space-y-1.5">
                  {builtInShown.map((t) => <TemplateRow key={t.id} item={t} onOpen={openInPlanner} categoryLabel={categoryLabel} />)}
                </div>
              </section>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
