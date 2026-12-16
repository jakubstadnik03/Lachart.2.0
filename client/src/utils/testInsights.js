/**
 * The lactate test, said out loud.
 *
 * Everything under this file already exists as numbers: hrPowerProfile reads
 * every session since the test against that test's own HR–demand curve, and
 * the drift endpoint returns where LT1 and LT2 have moved to, on what
 * evidence, with what confidence. What has never existed is a sentence.
 *
 * That gap matters more than it sounds. Most people who reach LaChart come
 * from a lactate test somebody else ran on them: they have a curve, two
 * thresholds and no idea what to do next. A chart of estimated LT2 against
 * date does not answer "is my training working?" — it asks the athlete to
 * answer it themselves from a line. This module answers it.
 *
 * Three rules the sentences are held to:
 *
 *   · **Nothing is said that is not measured.** Every insight carries the
 *     sessions and minutes behind it, and a low-confidence read says so in the
 *     sentence rather than in a chip nobody reads.
 *   · **A missing answer is an answer.** "No heart rate on any session since
 *     your test" is more useful than a blank panel, and it tells the athlete
 *     what to fix.
 *   · **It never claims to have replaced a test.** The strongest thing it
 *     says is "go and test again".
 *
 * Deterministic on purpose. These sentences are generated on every page load,
 * offline, for free, and an athlete can trace each one back to the sessions
 * that produced it — none of which is true of a model writing prose about
 * numbers it cannot verify.
 */

import { sportKind, thresholdToDemand } from './hrPowerProfile';
import {
  fmtAge, fmtDemand, fmtDemandDelta, fmtDemandMagnitude, fmtHours, fmtShortDate,
} from './thresholdFormat';
import { getFixedT, getLanguage } from '../i18n';
import { getLocale } from '../i18n/format';

const tr = getFixedT('insights');

/** Below this a threshold has not moved; it has wobbled. */
const MEANINGFUL_PCT = 1.5;
/** Above this, in either direction, a training block has visibly done something. */
const STRONG_PCT = 4;
/** A test older than this is describing an athlete who has since changed. */
const STALE_TEST_DAYS = 120;
/** Time near threshold below which "what drove it" has no honest answer. */
const MIN_THRESHOLD_MINUTES = 45;

const THRESHOLD_NAME = { lt1: 'LT1', lt2: 'LT2' };

function daysBetween(a, b) {
  const x = new Date(a).getTime();
  const y = new Date(b).getTime();
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return (y - x) / 86400000;
}

function pct(n, digits = 1) {
  const v = Math.abs(Number(n) || 0);
  if (getLanguage() === 'en') return `${v.toFixed(digits)}%`;
  return (v / 100).toLocaleString(getLocale('en-GB'), {
    style: 'percent', minimumFractionDigits: digits, maximumFractionDigits: digits,
  });
}

/**
 * Sentences are translated whole and joined here. Building one out of clauses
 * would fix English word order for every other language.
 */
const say = (...sentences) => sentences.filter(Boolean).join(' ');

/** "3 × no usable stream" — the server's reason codes, in words. */
function unreadableLine(unreadable) {
  return Object.entries(unreadable || {})
    .map(([reason, n]) => `${n} × ${tr(`why.${reason}`, { defaultValue: reason.replace(/-/g, ' ') })}`)
    .join('   ') || null;
}

/**
 * One insight.
 *
 * `tone` drives colour and nothing else — a falling threshold in a deliberate
 * base block is not a failure, so 'warn' is reserved for things the athlete
 * should act on, not for every negative number.
 *
 * @typedef {{
 *   id: string,
 *   tone: 'good'|'warn'|'neutral'|'info',
 *   title: string,
 *   body: string,
 *   evidence?: string,
 *   confidence?: 'low'|'medium'|'high'|null,
 * }} Insight
 */

// ── The individual reads ───────────────────────────────────────────────────

/**
 * Where the thresholds sit now.
 *
 * The headline, and the only insight that gets to state a number as the
 * answer. LT2 leads when both are available: it is the one every zone is hung
 * off and the one athletes recognise.
 */
function whereYouAreNow({ projection, kind, storageMode, testAgeDays }) {
  if (!projection) return null;
  const est = projection.lt2 || projection.lt1;
  if (!est) return null;
  const which = projection.lt2 ? 'lt2' : 'lt1';

  const moved = Math.abs(est.shiftPct) >= MEANINGFUL_PCT;
  const up = est.shift > 0;
  const delta = fmtDemandMagnitude(est.shift, est.toDemand, kind, storageMode);
  const to = fmtDemand(est.toDemand, kind, storageMode);
  const from = fmtDemand(est.fromDemand, kind, storageMode);
  const age = testAgeDays != null ? fmtAge(testAgeDays) : null;
  const lt = THRESHOLD_NAME[which];
  const strong = Math.abs(est.shiftPct) >= STRONG_PCT;
  const evidence = tr('near', { blocks: est.blocks, minutes: est.minutes, lt });

  if (!moved) {
    return {
      id: 'now',
      tone: 'neutral',
      title: tr('now.holdTitle', { lt, from }),
      body: say(
        tr(age ? 'now.holdBodyAge' : 'now.holdBody', { pct: pct(est.shiftPct), from, age }),
        tr('now.holdMeaning'),
      ),
      evidence,
      confidence: est.confidence,
    };
  }

  const upKey = which === 'lt1' ? 'now.upLt1' : 'now.upLt2';
  return {
    id: 'now',
    tone: up ? 'good' : 'warn',
    title: tr(up ? 'now.upTitle' : 'now.downTitle', { lt, to, delta }),
    body: up
      ? say(
        tr('now.upBody1'),
        tr(age ? `${upKey}Age` : upKey, { from, to, age }),
        tr(strong ? 'now.upStrong' : 'now.upSmall'),
      )
      : say(
        tr('now.downBody1', { lt, from, to }),
        tr('now.downBody2'),
        tr(strong ? 'now.downStrong' : 'now.downSmall'),
      ),
    evidence,
    confidence: est.confidence,
  };
}

/**
 * Which way it has been going, from the weekly re-estimates.
 *
 * A single number says where the athlete is; the timeline says whether they
 * are going anywhere. The difference matters because the two can contradict:
 * a threshold that reads below the test but has climbed for six straight weeks
 * is a block that is working from a low start.
 */
function directionOfTravel({ timeline, kind, storageMode }) {
  const pts = (timeline || []).filter((p) => Number.isFinite(p.lt2) || Number.isFinite(p.lt1));
  if (pts.length < 3) return null;
  const key = pts.some((p) => Number.isFinite(p.lt2)) ? 'lt2' : 'lt1';
  const usable = pts.filter((p) => Number.isFinite(p[key]));
  if (usable.length < 3) return null;

  const first = usable[0];
  const last = usable[usable.length - 1];
  const weeks = Math.max(1, Math.round((daysBetween(first.date, last.date) || 0) / 7));
  const change = last[key] - first[key];
  const changePct = (change / first[key]) * 100;

  if (Math.abs(changePct) < MEANINGFUL_PCT) {
    return {
      id: 'direction',
      tone: 'neutral',
      title: tr('dir.flatTitle', { weeks }),
      body: say(
        Math.abs(changePct) < 0.1 ? tr('dir.flatNone') : tr('dir.flatIn', { pct: pct(changePct) }),
        tr('dir.plateau'),
      ),
      evidence: tr('dir.weekly', { n: usable.length }),
    };
  }

  const up = change > 0;
  return {
    id: 'direction',
    tone: up ? 'good' : 'info',
    title: tr(up ? 'dir.upTitle' : 'dir.downTitle', { weeks }),
    body: say(
      tr('dir.body', {
        lt: THRESHOLD_NAME[key],
        from: fmtDemand(first[key], kind, storageMode),
        to: fmtDemand(last[key], kind, storageMode),
        delta: fmtDemandDelta(change, last[key], kind, storageMode),
        pct: pct(changePct),
      }),
      tr(up ? 'dir.up' : 'dir.down'),
    ),
    evidence: tr('dir.weekly', { n: usable.length }),
  };
}

/**
 * LT1 and LT2 moving by different amounts.
 *
 * The single most coachable thing in the whole panel, and the reason the two
 * thresholds are estimated separately rather than one being scaled off the
 * other. Base work slides the bottom of the curve right while the top stays
 * put; threshold work does the reverse. Which one moved tells the athlete what
 * their last block actually trained — which is usually not what they thought.
 */
function whatMoved({ projection, kind, storageMode }) {
  const lt1 = projection?.lt1;
  const lt2 = projection?.lt2;
  if (!lt1 || !lt2) return null;
  if (lt1.confidence === 'low' && lt2.confidence === 'low') return null;

  const gap = lt1.shiftPct - lt2.shiftPct;
  const a = fmtDemandDelta(lt1.shift, lt1.toDemand, kind, storageMode);
  const b = fmtDemandDelta(lt2.shift, lt2.toDemand, kind, storageMode);
  const evidence = `LT1 ${a} · LT2 ${b}`;

  if (Math.abs(gap) < MEANINGFUL_PCT) {
    if (Math.abs(lt2.shiftPct) < MEANINGFUL_PCT) return null;
    // Both thresholds moved the same distance — but which way decides whether
    // this is the cleanest thing a training block can do or the clearest sign
    // something is wrong. The shape of the finding is the same; the reading of
    // it is not.
    const forward = lt2.shift > 0;
    return {
      id: 'split',
      tone: forward ? 'good' : 'info',
      title: tr(forward ? 'split.fwdTitle' : 'split.backTitle'),
      body: say(
        tr(forward ? 'split.fwd' : 'split.back', { a: pct(lt1.shiftPct), b: pct(lt2.shiftPct) }),
        tr(forward ? 'split.fwdMeaning' : 'split.backMeaning'),
      ),
      evidence,
    };
  }

  const aerobicLed = gap > 0;
  return {
    id: 'split',
    tone: 'info',
    title: tr(aerobicLed ? 'split.lt1Title' : 'split.lt2Title'),
    body: tr(aerobicLed ? 'split.lt1' : 'split.lt2', { a, b }),
    evidence: `${evidence}   ·   ${tr('split.conf', {
      a: tr(`conf.${lt1.confidence}`), b: tr(`conf.${lt2.confidence}`),
    })}`,
  };
}

/**
 * What the estimate is actually made of.
 *
 * An estimate nobody can trace back to the training behind it is a number to
 * be taken on faith, and this one asks the athlete to change how they train.
 */
function whatDroveIt({ contributors, projection }) {
  const rows = (contributors || []).filter((c) => c.minutes > 0);
  if (!rows.length) return null;
  const minutes = rows.reduce((s, c) => s + c.minutes, 0);
  if (minutes < MIN_THRESHOLD_MINUTES) return null;

  const biggest = rows.reduce((a, b) => (b.minutes > a.minutes ? b : a));
  const recent = rows.slice(0, 4);
  const span = daysBetween(rows[rows.length - 1].date, rows[0].date);
  const perWeek = span > 6 ? (rows.length / (span / 7)) : null;

  return {
    id: 'evidence',
    tone: 'neutral',
    title: tr('drove.title', { n: rows.length, minutes: Math.round(minutes) }),
    body: say(
      tr('drove.body'),
      perWeek ? tr('drove.perWeek', { n: perWeek.toFixed(1) }) : '',
      tr('drove.longest', {
        title: biggest.title || tr('drove.session'),
        date: fmtShortDate(biggest.date),
        minutes: biggest.minutes,
      }),
      tr(projection?.confidence === 'low' ? 'drove.thin' : 'drove.median'),
    ),
    evidence: recent.map((c) => `${fmtShortDate(c.date)} · ${c.minutes} min`).join('   '),
  };
}

/**
 * How the training since the test compares with the training that produced it.
 *
 * The comparison an athlete cannot make for themselves, and the one that
 * explains a threshold that has not moved: a block with half the volume and
 * none of the intensity of the one before the test was never going to move it.
 */
function trainingMix({ zoneSplit }) {
  const after = zoneSplit?.after;
  if (!after || !(after.totalZoneSecs > 0)) return null;
  const before = zoneSplit?.before;

  const easy = after.aerobicPct;
  const hard = after.highIntensityPct;
  const tempo = Math.max(0, 100 - easy - hard);

  let title = tr('mix.title', { easy, tempo, hard });
  let tone = 'neutral';
  let body = '';

  if (hard < 5 && after.totalTime > 3600 * 5) {
    tone = 'info';
    body = tr('mix.noHard');
  } else if (easy < 60 && after.totalTime > 3600 * 5) {
    tone = 'warn';
    title = tr('mix.lowTitle', { easy });
    body = tr('mix.lowEasy');
  } else {
    body = tr('mix.good');
  }

  let evidence = tr('mix.across', { time: fmtHours(after.totalTime), n: after.totalSessions });
  if (before && before.totalTime > 0) {
    const ratio = after.totalTime / before.totalTime;
    const dEasy = easy - before.aerobicPct;
    const dHard = hard - before.highIntensityPct;
    const volume = ratio >= 1.15 ? tr('mix.volMore', { n: Math.round((ratio - 1) * 100) })
      : ratio <= 0.85 ? tr('mix.volLess', { n: Math.round((1 - ratio) * 100) })
        : tr('mix.volSame');
    const hardWork = Math.abs(dHard) < 3 ? tr('mix.hardSame')
      : tr(dHard > 0 ? 'mix.hardMore' : 'mix.hardLess', { n: Math.abs(Math.round(dHard)) });
    body = say(
      body,
      tr('mix.vs', { volume, hard: hardWork }),
      Math.abs(dEasy) >= 8
        ? tr(dEasy > 0 ? 'mix.easyUp' : 'mix.easyDown', { n: Math.abs(Math.round(dEasy)) })
        : '',
    );
    evidence += `   ·   ${tr('mix.before', { time: fmtHours(before.totalTime), easy: before.aerobicPct })}`;
  }

  return { id: 'mix', tone, title, body, evidence };
}

/**
 * Where the tests themselves say the athlete is heading.
 *
 * A second opinion that owes nothing to heart rate. When it agrees with the
 * training read the answer is strong; when it does not, the disagreement is
 * itself the finding — and it is stated rather than averaged away.
 */
function testHistoryRead({ history, projection, kind, storageMode }) {
  if (!history) return null;
  const est = history.lt2 || history.lt1;
  if (!est) return null;
  const which = history.lt2 ? 'lt2' : 'lt1';

  const perMonth = est.pctPerWeek * 4.33;
  const rising = est.shift > 0;
  const to = fmtDemand(est.toDemand, kind, storageMode);

  const trainingEst = projection?.[which];
  let agreement = '';
  let contradicted = false;
  if (trainingEst) {
    const sameWay = Math.sign(trainingEst.shift) === Math.sign(est.shift);
    const bothMoved = Math.abs(trainingEst.shiftPct) >= MEANINGFUL_PCT
      && Math.abs(est.shiftPct) >= MEANINGFUL_PCT;
    contradicted = !sameWay && bothMoved;
    const hr = fmtDemand(trainingEst.toDemand, kind, storageMode);
    if (bothMoved) agreement = sameWay ? tr('hist.agree', { hr, to }) : tr('hist.disagree', { hr });
  }

  const lt = THRESHOLD_NAME[which];
  const reach = fmtAge(history.reachDays);
  return {
    id: 'history',
    tone: contradicted ? 'info' : rising ? 'good' : 'info',
    title: tr(rising ? 'hist.upTitle' : 'hist.downTitle', {
      tests: history.tests, lt, pct: pct(Math.abs(perMonth)),
    }),
    body: say(
      tr('hist.body', { months: Math.round(history.spanDays / 30), reach, lt, to }),
      agreement,
    ),
    evidence: tr('hist.evidence', { tests: est.tests, r2: est.r2.toFixed(2), reach }),
    confidence: est.confidence,
  };
}

/** The test is old enough that everything above it is guesswork stacked on guesswork. */
function testAge({ testAgeDays, retest, advice, kind }) {
  if (testAgeDays == null) return null;
  // The zone card makes this same argument off the same evidence, and says
  // what to do about it. Two cards repeating one finding reads as padding.
  if (retest && !advice) {
    const up = retest.direction === 'up';
    const key = up ? 're.up' : 're.down';
    return {
      id: 'retest',
      tone: 'warn',
      title: tr('re.title'),
      body: say(
        tr(retest.testAgeDays ? `${key}Age` : key, {
          n: retest.sessions, pct: pct(retest.trendPct), age: fmtAge(retest.testAgeDays),
        }),
        tr(up ? 're.zonesEasy' : 're.zonesHard'),
      ),
      evidence: tr('re.evidence', { n: retest.sessions }),
    };
  }
  if (testAgeDays < STALE_TEST_DAYS) return null;
  return {
    id: 'retest',
    tone: 'info',
    title: tr(`re.old_${['bike', 'run', 'swim'].includes(kind) ? kind : 'any'}`, { age: fmtAge(testAgeDays) }),
    body: tr('re.oldBody'),
    evidence: null,
  };
}

/** Why the panel is thinner than it should be, and what would fix it. */
function coverageGaps({ coverage, projection, sessionsSinceTest, zoneSplit }) {
  if (!coverage) return null;
  const considered = coverage.considered || 0;
  const compared = coverage.compared || 0;
  /** Training the app can see at all, even if the drift walk found none of it. */
  const anyTraining = (zoneSplit?.after?.totalTime || 0) > 0;

  if (!considered) {
    return anyTraining ? {
      id: 'coverage',
      tone: 'info',
      title: tr('cov.noneTitle'),
      body: tr('cov.noneBody'),
      evidence: null,
    } : {
      id: 'coverage',
      tone: 'info',
      title: tr('cov.syncTitle'),
      body: tr('cov.syncBody'),
      evidence: null,
    };
  }

  if (!compared) {
    return {
      id: 'coverage',
      tone: 'info',
      title: tr('cov.unreadTitle', { n: considered }),
      body: tr('cov.unreadBody'),
      evidence: unreadableLine(coverage.unreadable),
    };
  }

  // Everything worked well enough — only speak up when the shortfall is the
  // reason the estimate above is weak.
  if (projection && projection.confidence !== 'low') return null;
  const readablePct = Math.round((compared / considered) * 100);
  if (readablePct >= 60 && (sessionsSinceTest || 0) >= 6) return null;

  return {
    id: 'coverage',
    tone: 'info',
    title: tr('cov.someTitle', { a: compared, b: considered }),
    body: tr(readablePct < 60 ? 'cov.lowBody' : 'cov.okBody'),
    evidence: unreadableLine(coverage.unreadable),
  };
}

/** The zones every session is prescribed against no longer match the athlete. */
function zoneDrift({ advice, kind, storageMode }) {
  if (!advice) return null;
  const lt1 = advice.thresholds.lt1 ? fmtDemand(advice.thresholds.lt1, kind, storageMode) : null;
  const lt2 = advice.thresholds.lt2 ? fmtDemand(advice.thresholds.lt2, kind, storageMode) : null;
  const base = { n: advice.sessions, hours: Math.round(advice.minutes / 60) };
  const up = advice.direction === 'up';
  return {
    id: 'zones',
    tone: 'warn',
    title: tr('zones.title'),
    body: say(
      tr(up ? 'zones.up' : 'zones.down'),
      lt1 && lt2
        ? tr('zones.both', { ...base, lt1, lt2 })
        : tr('zones.one', { ...base, lt: lt1 ? 'LT1' : 'LT2', to: lt1 || lt2 }),
      advice.testAgeDays ? tr('zones.age', { age: fmtAge(advice.testAgeDays) }) : '',
      tr('zones.offer'),
    ),
    evidence: tr(up ? 'zones.above' : 'zones.below', { pct: pct(advice.biggestPct) }),
  };
}

/**
 * The block that produced the test.
 *
 * Not a read on anything current — context for the number at the top of the
 * page. A test is the output of the eight weeks before it, and an athlete
 * looking at a disappointing curve is usually looking at a training answer.
 */
function preTestContext({ zoneSplit, testDate }) {
  const before = zoneSplit?.before;
  if (!before || !(before.totalTime > 3600)) return null;
  // The window the caller actually asked for, not the number of calendar
  // months it happened to straddle — an 84-day block can touch four of them.
  const window = before.windowDays > 0 ? fmtAge(before.windowDays) : tr('pre.weeks');
  return {
    id: 'pre-test',
    tone: 'neutral',
    title: tr('pre.title', { time: fmtHours(before.totalTime), window }),
    body: tr('pre.body', {
      n: before.totalSessions,
      easy: before.aerobicPct,
      hard: before.highIntensityPct,
      date: fmtShortDate(testDate),
    }),
    evidence: [1, 2, 3, 4, 5]
      .map((z) => `Z${z} ${before.zonePcts?.[`z${z}`] ?? 0}%`).join('   '),
  };
}

// ── Assembly ───────────────────────────────────────────────────────────────

/**
 * Every insight the available data supports, most important first.
 *
 * @param {object} o
 * @param {object} o.anchor        extractLactateThresholds() output for the governing test
 * @param {object} o.test          the governing test document
 * @param {object} [o.drift]       the /api/threshold-drift response
 * @param {object} [o.history]     projectFromTestHistory() output
 * @param {object} [o.advice]      zoneAdviceFor() output
 * @param {object} [o.zoneSplit]   {before, after} zone distributions either side of the test
 * @param {Date}   [o.now]
 * @returns {Insight[]}
 */
export function buildTestInsights({
  anchor, test, drift = null, history = null, advice = null, zoneSplit = null, now = null,
}) {
  if (!anchor || !(anchor.lt2 > 0)) return [];
  const kind = sportKind(anchor.sport);
  const storageMode = anchor.storageMode;
  const testAgeDays = test?.date ? daysBetween(test.date, now || new Date()) : null;

  const ctx = {
    projection: drift?.projection || null,
    timeline: drift?.timeline || [],
    contributors: drift?.contributors || [],
    coverage: drift?.coverage || null,
    retest: drift?.retest || null,
    sessionsSinceTest: drift?.projection?.sessions || 0,
    history,
    advice,
    zoneSplit,
    kind,
    storageMode,
    testAgeDays,
    testDate: test?.date || null,
  };

  const coverage = coverageGaps(ctx);
  // Nothing could be read at all: that is the whole story, and every other
  // card is a footnote to it.
  const blocked = coverage && !ctx.projection;

  return [
    blocked ? coverage : null,
    whereYouAreNow(ctx),
    zoneDrift(ctx),
    testAge(ctx),
    directionOfTravel(ctx),
    whatMoved(ctx),
    testHistoryRead(ctx),
    trainingMix(ctx),
    whatDroveIt(ctx),
    blocked ? null : coverage,
    preTestContext(ctx),
  ].filter(Boolean);
}

/**
 * The one sentence worth putting above the fold.
 *
 * Dashboards and the native testing page have room for a line, not a panel.
 * This is the same read as the headline insight, compressed to something that
 * fits on a card.
 */
export function summariseTestInsight({ anchor, test, drift, now = null }) {
  if (!anchor || !(anchor.lt2 > 0)) return null;
  const kind = sportKind(anchor.sport);
  const storageMode = anchor.storageMode;
  const est = drift?.projection?.lt2 || drift?.projection?.lt1;
  const testAgeDays = test?.date ? daysBetween(test.date, now || new Date()) : null;

  if (!est) {
    if (!drift?.coverage) {
      return {
        tone: 'info',
        headline: tr('sum.failTitle'),
        detail: tr('sum.failBody'),
      };
    }
    const considered = drift.coverage.considered || 0;
    return {
      tone: 'info',
      headline: tr(considered ? 'sum.fewTitle' : 'cov.syncTitle'),
      detail: considered ? tr('sum.fewBody', { n: considered }) : tr('sum.syncBody'),
    };
  }

  const which = drift.projection.lt2 ? 'LT2' : 'LT1';
  const moved = Math.abs(est.shiftPct) >= MEANINGFUL_PCT;
  const to = fmtDemand(est.toDemand, kind, storageMode);
  const from = fmtDemand(est.fromDemand, kind, storageMode);

  return {
    tone: !moved ? 'neutral' : est.shift > 0 ? 'good' : 'warn',
    headline: moved
      ? tr(est.shift > 0 ? 'sum.up' : 'sum.down', {
        lt: which, to, delta: fmtDemandMagnitude(est.shift, est.toDemand, kind, storageMode),
      })
      : tr('sum.hold', { lt: which, from }),
    detail: tr(testAgeDays != null ? 'sum.fromAge' : 'sum.from', {
      blocks: est.blocks, minutes: est.minutes, age: testAgeDays != null ? fmtAge(testAgeDays) : '',
    }),
    confidence: est.confidence,
    thresholdDemand: est.toDemand,
    testDemand: est.fromDemand,
  };
}

/**
 * Thresholds from a test document in engine units, for the history fit.
 *
 * @param {Array} tests      test documents
 * @param {Function} extract extractLactateThresholds — injected so this module
 *                           stays free of the DataTable import chain
 * @param {string} kind
 */
export function testsToDemandRows(tests, extract, kind) {
  return (tests || [])
    .filter((t) => sportKind(t?.sport) === kind)
    .map((t) => {
      const a = extract(t);
      if (!a) return null;
      const toDemand = (v) => (v > 0 ? thresholdToDemand(v, { kind, storageMode: a.storageMode }) : null);
      const lt1 = toDemand(a.lt1);
      const lt2 = toDemand(a.lt2);
      if (!lt1 && !lt2) return null;
      return { id: String(t._id), date: t.date, title: t.title, lt1, lt2 };
    })
    .filter(Boolean)
    .sort((a, b) => new Date(a.date) - new Date(b.date));
}
