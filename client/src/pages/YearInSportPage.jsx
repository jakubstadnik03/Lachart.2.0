import React, { useCallback, useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import YearInSportStory from '../components/yearInSport/YearInSportStory';
import { INK } from '../components/yearInSport/palette';
import { useAuth } from '../context/AuthProvider';
import { useTranslation } from '../i18n';
import { getYearInSport, updateUserProfile } from '../services/api';
import { trackEvent } from '../utils/analytics';
import { getReturnSession } from '../utils/impersonation';
import { storyYear, writeStoryState } from '../utils/yearInSport';

/** /year-in-sport — the whole screen is the story. The yearly email links here. */
export default function YearInSportPage() {
  const { user } = useAuth();
  const { t } = useTranslation('yearInSport');
  const navigate = useNavigate();
  const location = useLocation();
  const [year] = useState(() => storyYear());
  const [story, setStory] = useState(location.state?.story || null);
  const [failed, setFailed] = useState(false);
  const userId = user?._id;

  const load = useCallback(() => {
    setFailed(false);
    getYearInSport(year).then(setStory).catch((e) => {
      console.error('[yearInSport] load failed', e);
      setFailed(true);
    });
  }, [year]);

  useEffect(() => { if (!story) load(); }, [story, load]);

  const ready = Boolean(story?.hasStory);
  const source = location.state?.source || 'link';
  useEffect(() => {
    if (!ready || !userId) return;
    trackEvent('year_in_sport_opened', { year, source });
    writeStoryState(userId, year, { seen: true });
    // An admin looking through someone's account must not use up their first time.
    if (getReturnSession()) return;
    updateUserProfile({ onboarding: { yearInSportSeen: year } })
      .then((res) => {
        const updated = res?.data ?? res;
        if (updated?._id) window.dispatchEvent(new CustomEvent('userUpdated', { detail: updated }));
      })
      .catch((e) => console.warn('[yearInSport] could not save as seen:', e?.message));
  }, [ready, userId, year, source]);

  // Back to where it was opened from; straight from an email there is nothing behind it.
  const close = useCallback(() => {
    if (location.state?.source) navigate(-1);
    else navigate('/dashboard', { replace: true });
  }, [location.state, navigate]);

  if (ready) {
    return <YearInSportStory story={story} name={String(user?.name || '').trim()} onClose={close} />;
  }
  return (
    <div className="fixed inset-0 flex flex-col items-center justify-center gap-5 px-8 text-center text-white" style={{ background: INK }}>
      <p role="status" className="text-[20px] font-semibold text-balance max-w-sm">
        {failed ? t('page.failed') : story ? t('page.empty', { year }) : t('page.loading', { year })}
      </p>
      {(failed || story) && (
        <div className="flex gap-2.5">
          {failed && <button type="button" onClick={load} className="h-12 px-6 rounded-xl bg-[#fff] font-bold" style={{ color: INK }}>{t('page.retry')}</button>}
          <button type="button" onClick={close} className="h-12 px-6 rounded-xl border border-white/40 font-semibold">{t('page.back')}</button>
        </div>
      )}
    </div>
  );
}
