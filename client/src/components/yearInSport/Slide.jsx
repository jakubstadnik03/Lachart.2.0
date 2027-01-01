import React, { useEffect, useState } from 'react';
import { animate, motion, useReducedMotion } from 'framer-motion';
import { useTranslation } from '../../i18n';
import { W } from './charts';
import { describe } from './describe';
import { int } from './format';
import { CORAL, LILAC } from './palette';
import SHARE_LOGO_URI from '../sharing/shareLogoUri';

const EASE = [0.16, 1, 0.3, 1];

/** Lines arrive one after the other; with reduced motion they are simply there. */
function Rise({ i = 0, className = '', style, children }) {
  const still = useReducedMotion();
  return (
    <motion.div
      className={className} style={style}
      initial={still ? false : { opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.7, delay: 0.06 + i * 0.1, ease: EASE }}
    >
      {children}
    </motion.div>
  );
}

/** Uncovered from left to right, the way a line is drawn. */
function Wipe({ delay, className, children }) {
  const still = useReducedMotion();
  return (
    <motion.div
      className={className}
      initial={still ? false : { clipPath: 'inset(-8px 100% -8px -8px)' }} animate={{ clipPath: 'inset(-8px -8px -8px -8px)' }}
      transition={{ duration: 1.1, delay, ease: 'easeInOut' }}
    >
      {children}
    </motion.div>
  );
}

function CountUp({ value }) {
  const still = useReducedMotion();
  const [shown, setShown] = useState(still ? value : 0);
  useEffect(() => {
    if (still) { setShown(value); return undefined; }
    const run = animate(0, value, { duration: 1.4, ease: EASE, onUpdate: setShown });
    return () => run.stop();
  }, [value, still]);
  // The real number for screen readers, the moving one for the eye.
  return <><span aria-hidden="true" className="tabular-nums">{int(shown)}</span><span className="sr-only">{int(value)}</span></>;
}

/** As large as the text allows, never wider than the page. */
const bigSize = (text) => `min(${Math.min(30, 158 / Math.max(3, text.length))}vw, ${Math.min(168, 900 / Math.max(3, text.length))}px)`;

export function IntroSlide({ story, name }) {
  const { t } = useTranslation('yearInSport');
  return (
    <div>
      <Wipe delay={0.1}><img src={SHARE_LOGO_URI} alt="LaChart" className="w-[132px] sm:w-[160px] h-auto" draggable={false} /></Wipe>
      <Rise i={5} className="mt-7 font-semibold leading-[0.85] tracking-[-0.045em]" style={{ fontSize: 'min(37vw, 210px)' }}>{story.year}</Rise>
      <Rise i={7} className="mt-6 text-[28px] sm:text-[34px] font-medium leading-[1.15] tracking-tight text-balance">
        {name ? t('intro.line', { name }) : t('intro.noName')}
      </Rise>
      <Rise i={10} className="mt-4 text-[15px]" style={{ color: LILAC }}>{t('intro.hint')}</Rise>
    </div>
  );
}

export function Slide({ id, story }) {
  const page = describe(id, story);
  const chart = page.chart && (
    <Wipe delay={0.35} className={page.rows ? 'mt-6' : 'mt-7'}>
      <svg viewBox={`0 0 ${W} ${page.chart.h}`} className="w-full h-auto overflow-visible" aria-hidden="true">{page.chart.node}</svg>
    </Wipe>
  );
  const lines = page.lines.length > 0 && (
    <div className="mt-4 space-y-1">
      {page.lines.map((line, i) => <Rise key={line} i={3 + i} className="text-[17px] sm:text-[18px] leading-snug" style={{ color: LILAC }}>{line}</Rise>)}
    </div>
  );
  return (
    <div>
      {page.heading && <Rise className={`${page.big ? 'mb-5 text-[19px] sm:text-[21px]' : 'text-[28px] sm:text-[34px]'} font-medium leading-tight tracking-tight text-balance`}>{page.heading}</Rise>}
      {page.big && (
        <Rise className="font-semibold leading-[0.95] tracking-[-0.04em] whitespace-nowrap" style={{ fontSize: bigSize(page.big) }}>
          {page.count != null ? <CountUp value={page.count} /> : page.big}
        </Rise>
      )}
      {page.title && <Rise i={1} className="mt-2 text-[22px] sm:text-[27px] font-medium leading-tight tracking-tight text-balance">{page.title}</Rise>}
      {page.chartFirst ? <>{chart}{lines}</> : <>{lines}{chart}</>}
      {page.rows && (
        <div className="mt-5">
          {page.rows.map((r, i) => (
            <Rise key={r.label} i={2 + i} className={`flex items-center justify-between gap-4 border-t border-white/15 ${page.tall ? 'py-5' : 'py-3'}`}>
              <div className="min-w-0">
                <div className="flex items-center gap-2.5 text-[17px] font-medium leading-tight">
                  {r.color && <span aria-hidden="true" className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: r.color }} />}{r.label}
                </div>
                {r.note && <div className="mt-1 text-[14px] leading-snug line-clamp-2 break-words" style={{ color: LILAC }}>{r.note}</div>}
              </div>
              <div className={`shrink-0 font-semibold tracking-[-0.03em] leading-none whitespace-nowrap ${page.tall ? 'text-[38px] sm:text-[46px]' : 'text-[26px] sm:text-[30px]'}`}>{r.value}</div>
            </Rise>
          ))}
        </div>
      )}
      {(page.foot || page.after) && (
        <Rise i={8} className="mt-4 space-y-1 text-[15px] leading-snug" style={{ color: LILAC }}>
          {page.foot && <div>{page.footMark && <span aria-hidden="true" className="inline-block w-2.5 h-2.5 rounded-[2px] mr-2" style={{ background: CORAL }} />}{page.foot}</div>}
          {page.after && <div>{page.after}</div>}
        </Rise>
      )}
    </div>
  );
}
