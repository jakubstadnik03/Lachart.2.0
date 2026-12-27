/**
 * "This session repeats": how many are still ahead, and the two things people
 * want to do to all of them at once — change them, or drop them.
 */
import React, { useEffect, useState } from 'react';
import { useTranslation } from '../../i18n';
import { planDateKey } from '../../utils/planRepeat';
import { deleteFollowing, loadFollowing } from '../../services/planSeries';
import { dayLabel } from './PlanWhenFields';

/** The later sessions of a plan's series; `reload` after writing to them. */
export function usePlanSeries(plan) {
  const [following, setFollowing] = useState([]);
  const [tick, setTick] = useState(0);
  const id = plan?._id;
  const seriesId = plan?.seriesId;
  const day = planDateKey(plan?.date);
  useEffect(() => {
    let live = true;
    if (!id || !seriesId) { setFollowing([]); return undefined; }
    loadFollowing(plan).then((list) => { if (live) setFollowing(list); }).catch(() => {});
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, seriesId, day, tick]);
  return { following, reload: () => setTick((n) => n + 1) };
}

/**
 * onApply  – a button that writes the change now (the phone sheet saves as you type)
 * apply / onApplyChange – a checkbox that goes with Save (the planner window)
 */
export default function PlanSeriesActions({ plan, series, onApply = null, apply = false, onApplyChange = null, onResult }) {
  const { t } = useTranslation('planner');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const { following, reload } = series;
  if (!following.length) return null;
  const last = planDateKey(following[following.length - 1].date);

  const run = async (kind, work) => {
    setBusy(true);
    try {
      onResult(kind, await work());
    } finally {
      setBusy(false);
      setConfirming(false);
      reload();
    }
  };

  const btn = 'min-h-[40px] px-3 py-2 rounded-xl text-[12px] font-semibold border disabled:opacity-50';
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 flex flex-col gap-2">
      <p className="text-[12px] leading-snug text-slate-600">
        {t('when.inSeries', { count: following.length, date: dayLabel(last) })}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {onApplyChange && (
          <label className="flex items-center gap-2 min-h-[40px] text-[12px] font-semibold text-slate-700">
            <input type="checkbox" className="w-4 h-4" checked={apply} onChange={(e) => onApplyChange(e.target.checked)} />
            {t('when.applyCheck')}
          </label>
        )}
        {onApply && (
          <button type="button" disabled={busy} onClick={() => run('apply', () => onApply(following))}
            className={`${btn} border-slate-200 bg-white text-slate-700`}>
            {t('when.applyButton')}
          </button>
        )}
        <button
          type="button"
          disabled={busy}
          onClick={() => { if (!confirming) setConfirming(true); else run('delete', () => deleteFollowing(plan, following)); }}
          className={`${btn} ${confirming ? 'bg-red-500 border-red-500 text-white' : 'border-red-200 bg-red-50 text-red-500'}`}
        >
          {confirming ? t('when.deleteConfirm', { count: following.length }) : t('when.deleteFollowing')}
        </button>
      </div>
    </div>
  );
}
