import { getFixedT } from '../../i18n';
import { formatNumber, monthNames, weekdayNames } from '../../i18n/format';
import { headlineThreshold, trendThreshold } from '../../utils/yearInSport';
import { dayGrid, fitnessLine, lactateCurve, monthBars, shareBar, thresholdTrend, weekBars } from './charts';
import { fmtClimb, fmtDay, fmtDistance, fmtThreshold, fmtTime, int, sportAverage } from './format';
import { SPORT_COLOR } from './palette';

const t = getFixedT('yearInSport');
const EVEREST_M = 8849;
const LONG_DATE = { day: 'numeric', month: 'long', year: 'numeric' };
const sessions = (n) => t('sessions', { count: n, n: int(n) });
const list = (...parts) => parts.filter(Boolean).join(', ');
const sport = (s) => t(`sport.${s}`);

const PAGES = {
  hours(story) {
    const { totals, previous, months } = story;
    const hours = Math.round(totals.seconds / 3600);
    const days = Math.round(totals.seconds / 86400);
    const change = previous?.seconds ? Math.round((totals.seconds / previous.seconds - 1) * 100) : 0;
    const best = months.reduce((a, b) => (b.seconds > a.seconds ? b : a));
    return {
      count: hours,
      title: t('hours.title', { count: hours }),
      lines: [
        days > 0 && t('hours.nonstop', { count: days, n: int(days) }),
        list(sessions(totals.sessions), totals.distanceM && fmtDistance(totals.distanceM)),
        previous && (change > 0
          ? t('hours.more', { pct: int(change), year: story.year - 1 })
          : t('hours.before', { hours: int(previous.seconds / 3600), year: story.year - 1 })),
      ],
      chart: monthBars(story),
      foot: t('hours.best', { month: monthNames()[best.month - 1], time: fmtTime(best.seconds) }),
    };
  },

  week(story) {
    const { week, day, averageWeekSeconds } = story.records;
    return {
      big: fmtTime(week.seconds),
      title: t('week.title'),
      lines: [
        t('week.from', { date: fmtDay(week.start) }),
        list(sessions(week.sessions), week.distanceM && fmtDistance(week.distanceM)),
        averageWeekSeconds > 0 && t('week.average', { time: fmtTime(averageWeekSeconds) }),
      ],
      chart: weekBars(week),
      foot: day && t('week.day', { date: fmtDay(day.date), time: fmtTime(day.seconds) }),
    };
  },

  days(story) {
    const { totals, records } = story;
    const { streak, weekday } = records;
    return {
      count: totals.activeDays,
      title: t('days.title', { count: totals.activeDays }),
      chart: dayGrid(story),
      foot: streak?.days > 1 && t('days.streak', { count: streak.days, n: int(streak.days), from: fmtDay(streak.start), to: fmtDay(streak.end) }),
      footMark: true,
      after: weekday != null && t('days.weekday', { day: weekdayNames('long')[weekday] }),
    };
  },

  sports(story) {
    return {
      heading: t('sports.title'),
      chart: shareBar(story.sports),
      rows: story.sports.map((s) => ({
        color: SPORT_COLOR[s.sport],
        label: sport(s.sport),
        note: list(fmtTime(s.seconds), s.distanceM && fmtDistance(s.distanceM)),
        value: `${s.share < 0.01 ? '<1' : int(s.share * 100)}%`,
      })),
    };
  },

  averages(story) {
    const measured = story.sports.filter((s) => sportAverage(s));
    const main = measured.filter((s) => ['bike', 'run', 'swim'].includes(s.sport));
    return {
      heading: t('avg.title'),
      rows: (main.length ? main : measured).slice(0, 3).map((s) => ({
        color: SPORT_COLOR[s.sport],
        label: sport(s.sport),
        note: s.avgHr && (s.avgPower || s.avgPaceSec || s.avgSpeedMps) ? t('avg.hr', { hr: s.avgHr }) : null,
        value: sportAverage(s),
      })),
      tall: true,
    };
  },

  records(story) {
    const { longest } = story.records;
    const climbed = story.totals.elevationM;
    const farthest = ['bike', 'run', 'swim']
      .map((id) => story.sports.find((s) => s.sport === id))
      .filter((s) => s?.longest?.distanceM)
      .map((s) => ({
        label: t(`records.far.${s.sport}`),
        value: fmtDistance(s.longest.distanceM),
        note: list(s.longest.title, fmtDay(s.longest.date)),
      }));
    return {
      heading: t('records.title'),
      rows: [
        longest && { label: t('records.longest'), value: fmtTime(longest.seconds), note: list(longest.title, fmtDay(longest.date)) },
        ...farthest,
        climbed >= 1000 && { label: t('records.climbed'), value: fmtClimb(climbed), note: t('records.everest', { n: formatNumber(climbed / EVEREST_M, { maximumFractionDigits: 1 }) }) },
      ].filter(Boolean),
    };
  },

  fitness(story) {
    // The one that moved leads; a second sport is told in a line.
    const [f, other] = [...story.fitness].sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct));
    const verdict = (x) => {
      if (x.steady) return t('fitness.steady');
      const kind = `${x.changePct > 0 ? 'up' : 'down'}${x.sport === 'bike' ? 'W' : 'P'}`;
      return t(`fitness.${kind}`, { pct: int(Math.abs(x.changePct)) });
    };
    const value = (x, which) => fmtThreshold(x[which], x.sport);
    return {
      big: value(f, 'to'),
      title: t('fitness.title', { hr: f.hr, sport: sport(f.sport) }),
      lines: [t('fitness.from', { value: value(f, 'from') }), verdict(f)],
      chart: fitnessLine(f),
      foot: other && t('fitness.other', { sport: sport(other.sport), hr: other.hr, from: value(other, 'from'), to: value(other, 'to') }),
    };
  },

  lactate(story) {
    const { tests, samples, peak } = story.lactate;
    const threshold = headlineThreshold(story);
    const gain = threshold?.lt2Gain;
    const since = threshold?.first && fmtDay(threshold.first.date, LONG_DATE);
    return {
      heading: tests ? t('lactate.tests', { count: tests, n: int(tests) }) : t('lactate.samples', { count: samples, n: int(samples) }),
      big: threshold && fmtThreshold(threshold.last.lt2, threshold.sport),
      title: threshold && t('lactate.lt2', { sport: sport(threshold.sport) }),
      lines: [
        gain > 0 && (threshold.sport === 'bike'
          ? t('lactate.gainW', { value: int(gain), date: since })
          : t('lactate.gainS', { from: fmtThreshold(threshold.first.lt2, threshold.sport), date: since })),
      ],
      chart: threshold && lactateCurve(threshold),
      foot: list(tests > 0 && samples > 0 && t('lactate.samples', { count: samples, n: int(samples) })),
      after: peak && t('lactate.peak', { value: formatNumber(peak.value, { maximumFractionDigits: 1 }), date: fmtDay(peak.date) }),
    };
  },

  thresholds(story) {
    const threshold = trendThreshold(story);
    const { estimate } = threshold;
    const at = (key) => fmtThreshold(estimate[key].value, threshold.sport);
    const moved = estimate && ['lt2', 'lt1'].some((k) => estimate[k]?.changePct);
    return {
      heading: t('thresholds.title', { sport: sport(threshold.sport) }),
      chart: thresholdTrend(threshold),
      lines: [
        estimate && (moved
          ? t('thresholds.estimate', { lt2: at('lt2') })
          : t('thresholds.same')),
        estimate && t('thresholds.basis', { count: estimate.sessions, n: int(estimate.sessions) }),
      ],
      chartFirst: true,
    };
  },
};

/** One page in words and a drawing; the screen and the shared picture are both laid out from it. */
export function describe(id, story) {
  const page = PAGES[id](story);
  return { ...page, big: page.big || (page.count != null ? int(page.count) : null), lines: (page.lines || []).filter(Boolean) };
}
