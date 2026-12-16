import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { usePremium } from '../hooks/usePremium';
import { isCapacitorNative } from '../utils/isNativeApp';
import { useTranslation } from '../i18n';

/**
 * Slim, dismissible reminder that the 2-week free trial exists.
 *
 * The welcome paywall fires once per user and is then gone forever, leaving
 * returning free users with no ambient nudge. This banner fills that gap:
 * shown to free web users, dismissible for the current browser session
 * (sessionStorage) so it reminds on return visits without nagging every render.
 * Hidden for premium users and on native iOS (App Store 3.1.1 — no external
 * purchase CTAs in-app).
 */
const DISMISS_KEY = 'trialBanner_dismissed';

const TrialBanner = () => {
  const { isPremium, premiumResolved } = usePremium();
  const navigate = useNavigate();
  const { t } = useTranslation('nav');
  const [dismissed, setDismissed] = useState(() => {
    try { return sessionStorage.getItem(DISMISS_KEY) === '1'; } catch { return false; }
  });

  // Wait for the profile to resolve before showing — otherwise the banner
  // flashes at paying users on every navigation (isPremium reads "free" until
  // the user object loads).
  if (!premiumResolved || isPremium || dismissed || isCapacitorNative()) return null;

  const dismiss = (e) => {
    e.stopPropagation();
    try { sessionStorage.setItem(DISMISS_KEY, '1'); } catch { /* ignore */ }
    setDismissed(true);
  };

  return (
    <div
      onClick={() => navigate('/settings?tab=subscription')}
      className="mb-4 flex items-center gap-3 rounded-xl border border-primary/20 bg-gradient-to-r from-primary/5 to-violet-50 px-4 py-3 cursor-pointer hover:from-primary/10 transition-colors"
      role="button"
    >
      <span className="text-lg shrink-0" aria-hidden>🎁</span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-gray-900">{t('trial.title')}</p>
        <p className="text-xs text-gray-500">{t('trial.text')}</p>
      </div>
      <span className="hidden sm:inline-flex items-center px-3 py-1.5 rounded-lg bg-primary text-white text-xs font-semibold shrink-0">
        {t('trial.cta')}
      </span>
      <button
        type="button"
        onClick={dismiss}
        aria-label={t('trial.dismiss')}
        className="shrink-0 text-gray-400 hover:text-gray-600 text-lg leading-none px-1"
      >
        ×
      </button>
    </div>
  );
};

export default TrialBanner;
