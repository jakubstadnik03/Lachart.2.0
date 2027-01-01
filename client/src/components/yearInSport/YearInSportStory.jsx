import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { animate, motion, useMotionValue, useReducedMotion, useTransform } from 'framer-motion';
import { renderToStaticMarkup } from 'react-dom/server';
import { ArrowUpTrayIcon, PauseIcon, PlayIcon, XMarkIcon } from '@heroicons/react/24/solid';
import { useTranslation } from '../../i18n';
import { haptic } from '../../utils/haptics';
import { trackEvent } from '../../utils/analytics';
import { applyStatusBar } from '../../utils/themeMode';
import { storySlides } from '../../utils/yearInSport';
import { shareImage, svgToPng } from '../sharing/shareImage';
import SHARE_LOGO_URI from '../sharing/shareLogoUri';
import { BrandGradient } from './charts';
import { IntroSlide, Slide } from './Slide';
import ShareCard from './ShareCard';
import { INK, field } from './palette';

const SLIDE_MS = 8000;
/** A press longer than this was a pause, not a tap. */
const HOLD_MS = 300;

/** The line of the LaChart mark, left to right, as heights 0–1; its two dots sit at LT1 and LT2. */
const MARK = [0.06, 0.1, 0.19, 0.3, 0.36, 0.37, 0.33, 0.28, 0.27, 0.32, 0.42, 0.56, 0.75, 0.98];
const DOTS = [0.72, 0.97];
function markY(x) {
  const at = Math.min(0.9999, Math.max(0, x)) * (MARK.length - 1);
  const i = Math.floor(at);
  const k = at - i;
  const [p0, p1, p2, p3] = [MARK[Math.max(0, i - 1)], MARK[i], MARK[i + 1], MARK[Math.min(MARK.length - 1, i + 2)]];
  return 0.5 * (2 * p1 + (p2 - p0) * k + (2 * p0 - 5 * p1 + 4 * p2 - p3) * k * k + (3 * p1 - p0 - 3 * p2 + p3) * k ** 3);
}
const CURVE = Array.from({ length: 91 }, (_, i) => `${i ? 'L' : 'M'}${(i / 90) * 100} ${100 - markY(i / 90) * 92}`).join('');

/** The mark draws itself under the whole story, a little further with every page. */
function MarkProgress({ progress }) {
  const still = useReducedMotion();
  const at = useMotionValue(progress);
  useEffect(() => {
    if (still) { at.set(progress); return undefined; }
    const run = animate(at, progress, { duration: 1.1, ease: [0.16, 1, 0.3, 1] });
    return () => run.stop();
  }, [at, progress, still]);
  const clipPath = useTransform(at, (v) => `inset(-20px ${(1 - v) * 100}% -20px -20px)`);
  const left = useTransform(at, (v) => `${v * 100}%`);
  const top = useTransform(at, (v) => `${100 - markY(v) * 92}%`);
  return (
    <div className="absolute inset-x-0 bottom-0 h-[92px] pointer-events-none" aria-hidden="true">
      <motion.div style={{ clipPath }} className="absolute inset-0">
        <svg className="absolute inset-0 w-full h-full" viewBox="0 0 100 100" preserveAspectRatio="none">
          <defs>
            <BrandGradient id="lcYisMark" />
            <linearGradient id="lcYisFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#6FA0FF" stopOpacity=".32" /><stop offset="1" stopColor="#6FA0FF" stopOpacity="0" /></linearGradient>
          </defs>
          <path d={`${CURVE}L100 100L0 100Z`} fill="url(#lcYisFill)" />
          <path d={CURVE} fill="none" stroke="url(#lcYisMark)" strokeWidth="4" vectorEffect="non-scaling-stroke" strokeLinecap="round" />
        </svg>
        {DOTS.map((x) => <span key={x} className="absolute w-4 h-4 -ml-2 -mt-2 rounded-full" style={{ left: `${x * 100}%`, top: `${100 - markY(x) * 92}%`, background: '#7390FF' }} />)}
      </motion.div>
      <motion.span className="absolute w-3 h-3 -ml-1.5 -mt-1.5 rounded-full bg-[#fff]" style={{ left, top, boxShadow: '0 0 0 4px rgba(255,255,255,.22)' }} />
    </div>
  );
}

/** Long pages on short phones get smaller instead of running under the header. */
function Fit({ children }) {
  const box = useRef(null);
  const page = useRef(null);
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const measure = () => {
      const room = box.current?.clientHeight;
      const need = page.current?.offsetHeight;
      if (room && need) setScale(Math.min(1, room / need));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const watch = new ResizeObserver(measure);
    watch.observe(box.current);
    watch.observe(page.current);
    return () => watch.disconnect();
  }, []);
  return (
    <div ref={box} aria-live="polite" className="flex-1 min-h-0 mt-2 flex flex-col justify-center">
      <div ref={page} className="shrink-0" style={{ transform: `scale(${scale})` }}>{children}</div>
    </div>
  );
}

const RING = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white';

function EndSlide({ story, busy, onShare, onReplay, onClose }) {
  const { t } = useTranslation('yearInSport');
  return (
    <div className="flex flex-col items-center">
      <h2 className="text-[26px] font-medium tracking-tight">{t('end.title', { year: story.year })}</h2>
      <div className="mt-4 rounded-2xl overflow-hidden ring-1 ring-white/20" style={{ height: 'min(58dvh, 580px)', aspectRatio: '9 / 16' }}>
        <ShareCard story={story} />
      </div>
      <div className="mt-5 flex flex-wrap justify-center gap-2.5 pointer-events-auto">
        <button type="button" onClick={onShare} disabled={busy} className={`h-12 px-7 rounded-xl bg-[#fff] font-semibold text-[16px] disabled:opacity-60 ${RING}`} style={{ color: INK }}>
          {busy ? t('end.sharing') : t('end.share')}
        </button>
        <button type="button" onClick={onReplay} className={`h-12 px-5 rounded-xl border border-white/30 font-medium text-[16px] ${RING}`}>{t('end.replay')}</button>
        <button type="button" onClick={onClose} className={`h-12 px-5 rounded-xl border border-white/30 font-medium text-[16px] ${RING}`}>{t('end.done')}</button>
      </div>
    </div>
  );
}

/**
 * The year, full screen: tap right to go on, left to go back, hold to pause.
 * With reduced motion nothing moves and nothing turns by itself.
 */
export default function YearInSportStory({ story, name, onClose }) {
  const { t } = useTranslation('yearInSport');
  const still = useReducedMotion();
  const slides = useMemo(() => storySlides(story), [story]);
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [holding, setHolding] = useState(false);
  const pressedAt = useRef(0);
  const rootRef = useRef(null);
  const id = slides[index];
  const isEnd = id === 'end';
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');

  useEffect(() => {
    if (!note) return undefined;
    const timer = setTimeout(() => setNote(''), 3500);
    return () => clearTimeout(timer);
  }, [note]);

  /** The page on the screen as a picture; the first and the last one share the whole year. */
  const share = async () => {
    if (busy) return;
    setBusy(true);
    setNote('');
    try {
      const { blob, dataUrl } = await svgToPng(renderToStaticMarkup(<ShareCard id={id} story={story} />), { width: 720, height: 1280, background: INK });
      const how = await shareImage(blob, dataUrl, `lachart-${story.year}-${id}.png`, { text: t('end.shareText', { year: story.year }), dialogTitle: t('end.share') });
      trackEvent('year_in_sport_shared', { year: story.year, page: id, how });
      if (how === 'downloaded') setNote(t('end.downloaded'));
    } catch (e) {
      if (e?.name !== 'AbortError' && !/cancel/i.test(e?.message || '')) {
        console.error('[yearInSport] share failed', e);
        setNote(t('end.shareFailed'));
      }
    } finally {
      setBusy(false);
    }
  };

  const go = useCallback((step) => {
    setIndex((i) => Math.min(slides.length - 1, Math.max(0, i + step)));
    haptic('selection');
  }, [slides.length]);

  useEffect(() => {
    rootRef.current?.focus({ preventScroll: true });
    applyStatusBar('dark');
    const { overflow } = document.body.style;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = overflow; applyStatusBar(); };
  }, []);

  useEffect(() => {
    if (isEnd) trackEvent('year_in_sport_finished', { year: story.year });
  }, [isEnd, story.year]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'ArrowRight') go(1);
      else if (e.key === 'ArrowLeft') go(-1);
      else if (e.key === 'Escape') onClose();
      else if (e.key === ' ' && !e.target.closest?.('button')) { e.preventDefault(); setPaused((p) => !p); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go, onClose]);

  const press = {
    onPointerDown: () => { pressedAt.current = Date.now(); setHolding(true); },
    onPointerUp: () => setHolding(false),
    onPointerCancel: () => setHolding(false),
    onPointerLeave: () => setHolding(false),
    onContextMenu: (e) => e.preventDefault(),
  };
  // A keyboard click has no pointer behind it (detail 0) and is never a hold.
  const tap = (step) => (e) => { if (e.detail === 0 || Date.now() - pressedAt.current < HOLD_MS) go(step); };

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={t('aria.story', { year: story.year })}
      className="fixed inset-0 overflow-hidden text-white select-none outline-none"
      style={{ zIndex: 12000, background: INK, WebkitTouchCallout: 'none' }}
    >
      <style>{'@keyframes lcYearBar{from{transform:scaleX(0)}to{transform:scaleX(1)}}'}</style>

      <motion.div
        key={`field-${id}`} aria-hidden="true" className="absolute inset-0" style={{ background: field(id) }}
        initial={still ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.8 }}
      />
      {!isEnd && <MarkProgress progress={(index + 1) / slides.length * 0.97} />}

      {/* Two halves of the screen that turn the page; real buttons, so they work from a keyboard too. */}
      <button type="button" aria-label={t('aria.prev')} disabled={index === 0} onClick={tap(-1)} {...press} className="absolute inset-y-0 left-0 w-[32%] outline-none focus-visible:bg-white/10" style={{ touchAction: 'manipulation' }} />
      {!isEnd && <button type="button" aria-label={t('aria.next')} onClick={tap(1)} {...press} className="absolute inset-y-0 right-0 w-[68%] outline-none focus-visible:bg-white/10" style={{ touchAction: 'manipulation' }} />}

      <div
        className="relative h-full mx-auto w-full max-w-[600px] px-6 flex flex-col pointer-events-none"
        style={{ paddingTop: 'calc(env(safe-area-inset-top, 0px) + 12px)', paddingBottom: isEnd ? 'calc(env(safe-area-inset-bottom, 0px) + 12px)' : 'calc(env(safe-area-inset-bottom, 0px) + 96px)' }}
      >
        <div className="flex gap-1" aria-hidden="true">
          {slides.map((s, i) => (
            <span key={s} className="flex-1 h-[3px] rounded-full bg-white/30 overflow-hidden">
              <span
                key={i === index ? `on-${index}` : 'off'}
                className="block h-full bg-[#fff] origin-left rounded-full"
                style={i === index && !still && !isEnd
                  ? { animation: `lcYearBar ${SLIDE_MS}ms linear forwards`, animationPlayState: paused || holding || busy ? 'paused' : 'running' }
                  : { transform: `scaleX(${i <= index ? 1 : 0})` }}
                onAnimationEnd={i === index ? () => go(1) : undefined}
              />
            </span>
          ))}
        </div>
        <div className="mt-2 flex items-center justify-between">
          <span className="flex items-center gap-2 text-[18px] font-semibold tracking-tight">
            <img src={SHARE_LOGO_URI} alt="" className="h-[22px] w-auto" draggable={false} />LaChart
          </span>
          <div className="flex -mr-2.5 pointer-events-auto">
            {!isEnd && (
              <button type="button" onClick={share} disabled={busy} aria-label={t('end.share')} className="w-11 h-11 grid place-items-center rounded-full disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white">
                <ArrowUpTrayIcon className="w-5 h-5" />
              </button>
            )}
            {!still && !isEnd && (
              <button type="button" onClick={() => setPaused((p) => !p)} aria-label={paused ? t('aria.play') : t('aria.pause')} className="w-11 h-11 grid place-items-center rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-white">
                {paused ? <PlayIcon className="w-5 h-5" /> : <PauseIcon className="w-5 h-5" />}
              </button>
            )}
            <button type="button" onClick={onClose} aria-label={t('aria.close')} className="w-11 h-11 grid place-items-center rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-white">
              <XMarkIcon className="w-6 h-6" />
            </button>
          </div>
        </div>
        <Fit key={id}>
          {isEnd && <EndSlide story={story} busy={busy} onShare={share} onReplay={() => setIndex(0)} onClose={onClose} />}
          {id === 'intro' && <IntroSlide story={story} name={name} />}
          {!isEnd && id !== 'intro' && <Slide id={id} story={story} />}
        </Fit>
      </div>
      <p role="status" className={`absolute left-1/2 -translate-x-1/2 px-4 py-2.5 rounded-xl bg-[#fff] text-[15px] font-medium pointer-events-none transition-opacity ${note ? 'opacity-100' : 'opacity-0'}`} style={{ color: INK, bottom: 'calc(env(safe-area-inset-bottom, 0px) + 20px)' }}>{note}</p>
    </div>
  );
}
