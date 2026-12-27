/**
 * When a planned workout happens: the day, the hour, and whether it repeats.
 * One block for both forms — the phone sheet and the planner window — so the
 * same three questions are asked the same way in each.
 */
import React from 'react';
import { ChevronDownIcon } from '@heroicons/react/24/outline';
import { useTranslation } from '../../i18n';
import { formatDate } from '../../i18n/format';
import { REPEAT_EVERY, addDays, defaultUntil, repeatDates } from '../../utils/planRepeat';

const LABEL = 'text-[10px] font-semibold text-slate-400 uppercase tracking-wide mb-1 block';
// 16px on the phone: anything smaller makes iOS zoom the page on focus.
// Flex only on iOS, where a block date field pins its value to the top; in
// Chrome flex pulls the picker icon away from the right edge.
const BOX = 'block supports-[-webkit-touch-callout:none]:flex items-center w-full min-w-0 h-[42px] px-2.5 rounded-xl border border-slate-200 bg-white text-[16px] sm:text-[13px] font-semibold text-slate-900 text-left tabular-nums appearance-none outline-none focus:border-primary [&::-webkit-date-and-time-value]:text-left';

// Hides the browser's own "--:--" until the field is being filled in; our
// "No set time" stands in its place.
const EMPTY_TIME = '[&:not(:focus)::-webkit-datetime-edit]:opacity-0 [&:not(:focus)::-webkit-date-and-time-value]:opacity-0';

/** 'Mon 22 Feb' for a YYYY-MM-DD key, whatever time zone it is read in. */
export function dayLabel(key) {
  return key
    ? formatDate(`${key}T12:00:00Z`, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }, 'en-GB')
    : '';
}

export default function PlanWhenFields({ date, onDate, time, onTime, repeat, onRepeat, children = null }) {
  const { t } = useTranslation('planner');
  const every = repeat?.every || 0;
  const dates = repeatDates(date, every, repeat?.until);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex gap-2">
        <label className="min-w-0 flex-[1.4]">
          <span className={LABEL}>{t('common:time.date')}</span>
          <input
            type="date"
            value={date}
            onChange={(e) => { if (e.target.value) onDate(e.target.value); }}
            className={BOX}
          />
        </label>
        <div className="min-w-0 flex-1">
          <label htmlFor="plan-start-time" className={LABEL}>{t('when.time')}</label>
          <div className="relative">
            <input
              id="plan-start-time"
              type="time"
              value={time}
              onChange={(e) => onTime(e.target.value)}
              title={t('modal.startTimeTitle')}
              className={`${BOX} ${time ? 'pr-9' : EMPTY_TIME} peer`}
            />
            {/* An empty time field is a blank box on iOS and dashes elsewhere.
                Neither says that leaving it empty is a choice. */}
            {!time && (
              <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[13px] font-semibold text-slate-400 peer-focus:hidden">
                {t('when.noTime')}
              </span>
            )}
            {time && (
              <button
                type="button"
                onClick={() => onTime('')}
                aria-label={t('when.clearTime')}
                className="absolute right-0 top-0 h-[42px] w-9 flex items-center justify-center text-slate-400 text-lg leading-none bg-transparent"
              >
                ×
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="flex gap-2">
        <label className="min-w-0 flex-[1.4]">
          <span className={LABEL}>{t('when.repeat')}</span>
          <span className="relative block">
          <select
            id="plan-repeat"
            value={every}
            onChange={(e) => {
              const next = Number(e.target.value);
              onRepeat({ every: next, until: next ? defaultUntil(date, next) : '' });
            }}
            className={`${BOX} pr-8`}
          >
            {REPEAT_EVERY.map((n) => <option key={n} value={n}>{t(`when.every${n}`)}</option>)}
          </select>
          <ChevronDownIcon className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
          </span>
        </label>
        {every > 0 ? (
          <label className="min-w-0 flex-1">
            <span className={LABEL}>{t('when.until')}</span>
            <input
              type="date"
              value={repeat.until}
              min={addDays(date, every)}
              onChange={(e) => { if (e.target.value) onRepeat({ every, until: e.target.value }); }}
              className={BOX}
            />
          </label>
        ) : <div className="flex-1" />}
      </div>

      {every > 0 && (
        <p className="text-[12px] leading-snug text-slate-500">
          {dates.length
            ? t('when.preview', { count: dates.length, date: dayLabel(dates[dates.length - 1]) })
            : t('when.tooEarly')}
        </p>
      )}
      {children}
    </div>
  );
}
