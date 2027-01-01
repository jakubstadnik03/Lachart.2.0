import React, { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { XMarkIcon } from '@heroicons/react/24/outline';
import { useTranslation } from '../../i18n';
import { getYearInSport } from '../../services/api';
import { trackEvent } from '../../utils/analytics';
import { getReturnSession } from '../../utils/impersonation';
import { storyOffer, writeStoryState } from '../../utils/yearInSport';
import SHARE_LOGO_URI from '../sharing/shareLogoUri';
import { INK, LILAC, field } from './palette';

/** Long enough for Home to be there first. */
const SETTLE_MS = 1200;
const GIVE_UP_MS = 20000;

/** Something else has the screen, or someone is typing: not now. */
function screenTaken() {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '');
  return typing || document.hidden || Boolean(document.querySelector('[role="dialog"], [aria-modal="true"]'));
}

/**
 * January on Home: the story opens by itself the first time, then stays as a
 * card until it is put away. Renders nothing for anyone without a year to tell.
 *
 * @param {boolean} ownDashboard false when a coach is looking at an athlete
 * @param {boolean} blocked      Home is showing one of its own modals
 */
export default function YearInSportPrompt({ user, ownDashboard, blocked = false, className = '' }) {
  const { t } = useTranslation('yearInSport');
  const navigate = useNavigate();
  const { search } = useLocation();
  const [story, setStory] = useState(null);
  const [dismissed, setDismissed] = useState(false);
  const offer = useMemo(
    () => storyOffer({ user, ownDashboard, impersonating: Boolean(getReturnSession()), search }),
    [user, ownDashboard, search],
  );
  const { card, autoOpen, year } = offer;
  const wanted = card || autoOpen;

  useEffect(() => {
    if (!wanted) return undefined;
    let alive = true;
    // Home has its own requests to make first.
    const timer = setTimeout(() => {
      getYearInSport(year)
        .then((s) => { if (alive && s?.hasStory) setStory(s); })
        .catch((e) => console.warn('[yearInSport] not offered:', e?.message));
    }, SETTLE_MS);
    return () => { alive = false; clearTimeout(timer); };
  }, [wanted, year]);

  useEffect(() => {
    if (!story || !autoOpen || blocked) return undefined;
    const until = Date.now() + GIVE_UP_MS;
    const timer = setInterval(() => {
      if (Date.now() > until) { clearInterval(timer); return; }
      if (screenTaken()) return;
      clearInterval(timer);
      navigate('/year-in-sport', { state: { story, source: 'auto' } });
    }, 500);
    return () => clearInterval(timer);
  }, [story, autoOpen, blocked, navigate]);

  if (!story || !card || dismissed) return null;

  const dismiss = () => {
    setDismissed(true);
    writeStoryState(user._id, year, { dismissed: true });
    trackEvent('year_in_sport_card_dismissed', { year });
  };

  return (
    <div className={`relative overflow-hidden rounded-2xl text-white ${className}`} style={{ background: field('intro') }}>
      <img src={SHARE_LOGO_URI} alt="" className="absolute right-6 bottom-5 w-[104px] h-auto" draggable={false} />
      <button type="button" onClick={() => navigate('/year-in-sport', { state: { story, source: 'card' } })} className="relative block w-full text-left p-5 pr-14 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-white">
        <span className="block text-[22px] font-semibold leading-tight tracking-tight">{t('card.title', { year })}</span>
        <span className="block mt-1 text-[15px] leading-snug max-w-[30ch]" style={{ color: LILAC }}>{t('card.body')}</span>
        <span className="inline-block mt-4 rounded-lg bg-white px-4 py-2 text-[15px] font-semibold" style={{ color: INK }}>{t('card.cta')}</span>
      </button>
      <button type="button" onClick={dismiss} aria-label={t('card.dismiss')} className="absolute top-1.5 right-1.5 w-11 h-11 grid place-items-center rounded-full text-white/80">
        <XMarkIcon className="w-5 h-5" />
      </button>
    </div>
  );
}
