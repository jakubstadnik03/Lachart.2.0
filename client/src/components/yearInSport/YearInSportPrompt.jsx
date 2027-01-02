import React, { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from '../../i18n';
import { getYearInSport } from '../../services/api';
import { getReturnSession } from '../../utils/impersonation';
import { storyOffer } from '../../utils/yearInSport';
import SHARE_LOGO_URI from '../sharing/shareLogoUri';

/** Long enough for Home to be there first. */
const SETTLE_MS = 1200;
const GIVE_UP_MS = 20000;

const CARD = {
  background: 'linear-gradient(100deg, rgba(102,233,251,.14), rgba(123,130,255,.16)), rgba(var(--lc-glass-rgb),.65)',
  border: '1px solid rgba(var(--lc-glass-rgb),.7)',
  boxShadow: 'var(--lc-card-shadow)',
};

/** Something else has the screen, or someone is typing: not now. */
function screenTaken() {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '');
  return typing || document.hidden || Boolean(document.querySelector('[role="dialog"], [aria-modal="true"]'));
}

/**
 * January on Home: the story opens by itself the first time, then stays as a
 * card for the rest of the month. Renders nothing for anyone without a year to tell.
 *
 * @param {boolean} ownDashboard false when a coach is looking at an athlete
 * @param {boolean} blocked      Home is showing one of its own modals
 */
export default function YearInSportPrompt({ user, ownDashboard, blocked = false, className = '' }) {
  const { t } = useTranslation('yearInSport');
  const navigate = useNavigate();
  const { search } = useLocation();
  const [story, setStory] = useState(null);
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

  if (!story || !card) return null;

  // A card among the others, in their colours: only the tint is the story's.
  return (
    <button
      type="button"
      onClick={() => navigate('/year-in-sport', { state: { story, source: 'card' } })}
      className={`flex w-full items-center gap-3 rounded-[18px] p-3.5 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#767EB5] ${className}`}
      style={CARD}
    >
      <img src={SHARE_LOGO_URI} alt="" className="h-auto w-11 shrink-0" draggable={false} />
      <span className="min-w-0 flex-1">
        <span className="block text-[16px] font-bold leading-tight" style={{ color: 'var(--lc-ink)' }}>{t('card.title', { year })}</span>
        <span className="mt-0.5 block text-[13px] leading-snug" style={{ color: 'var(--lc-text-500)' }}>{t('card.body')}</span>
      </span>
      <span className="shrink-0 rounded-full px-3.5 py-1.5 text-[14px] font-semibold" style={{ background: 'rgba(var(--lc-brand-rgb),.16)', color: 'var(--lc-brand-ink)' }}>{t('card.cta')}</span>
    </button>
  );
}
