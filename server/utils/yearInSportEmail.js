'use strict';

/**
 * The January letter: one athlete's year, drawn with table cells so it looks
 * the same in Gmail, Apple Mail and Outlook. Everything here is a string from
 * buildYearInSport(); nothing touches the database.
 */

const KM_PER_MILE = 1.609344;
const EVEREST_M = 8849;

const C = {
  ink: '#0C1020', bar: '#39426B', violet: '#7B82FF', lilac: '#B9C0E0',
  coral: '#FF6B4A', text: '#1D2C4C', muted: '#5B6785', paper: '#FFFFFF', page: '#ECEEF5', line: '#E3E6F0',
};
const SPORT_COLOR = { bike: '#7B82FF', run: '#FF6B4A', swim: '#3FB6D9', walk: '#4BA87D', other: '#9AA3BD' };
const SPORT_NAME = { bike: 'Cycling', run: 'Running', swim: 'Swimming', walk: 'Walking & hiking', other: 'Everything else' };
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif";
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const int = (n) => Math.round(n).toLocaleString('en-US');
const plural = (n, word) => `${int(n)} ${word}${Math.round(n) === 1 ? '' : 's'}`;
const mmss = (sec) => `${Math.floor(Math.round(sec) / 60)}:${String(Math.round(sec) % 60).padStart(2, '0')}`;
const day = (key) => { const [, m, d] = key.split('-').map(Number); return `${d} ${MONTHS[m - 1]}`; };

function hm(seconds) {
  const minutes = Math.round(seconds / 60);
  const h = Math.floor(minutes / 60);
  return h ? `${int(h)} h${minutes % 60 ? ` ${minutes % 60} min` : ''}` : `${minutes} min`;
}

function units(imperial) {
  return {
    distance: (m) => {
      const v = m / 1000 / (imperial ? KM_PER_MILE : 1);
      return `${v < 100 ? Number(v.toFixed(1)) : int(v)} ${imperial ? 'mi' : 'km'}`;
    },
    climb: (m) => (imperial ? `${int(m * 3.28084)} ft` : `${int(m)} m`),
    pace: (sec, sport) => (sport === 'swim'
      ? `${mmss(imperial ? sec * 0.9144 : sec)} /100 ${imperial ? 'yd' : 'm'}`
      : `${mmss(imperial ? sec * KM_PER_MILE : sec)} /${imperial ? 'mi' : 'km'}`),
    speed: (mps) => (imperial ? `${(mps * 3.6 / KM_PER_MILE).toFixed(1)} mph` : `${(mps * 3.6).toFixed(1)} km/h`),
  };
}

/** The number a sport is measured by: watts on the bike, pace on foot and in the water. */
function sportAverage(s, u) {
  if (s.avgPower) return `${s.avgPower} W`;
  if (s.avgPaceSec) return u.pace(s.avgPaceSec, s.sport);
  if (s.avgSpeedMps) return u.speed(s.avgSpeedMps);
  return s.avgHr ? `${s.avgHr} bpm` : null;
}

function monthBars(months) {
  const max = Math.max(...months.map((m) => m.seconds));
  if (!max) return '';
  const cells = months.map((m) => {
    const h = m.seconds ? Math.max(4, Math.round((m.seconds / max) * 96)) : 2;
    const color = m.seconds === max ? C.violet : C.bar;
    return `<td valign="bottom" align="center" style="padding:0 2px;height:100px;"><div style="height:${h}px;line-height:${h}px;font-size:1px;background:${color};border-radius:3px 3px 0 0;">&nbsp;</div></td>`;
  }).join('');
  const names = months.map((m, i) => `<td align="center" style="padding:7px 0 0;font-size:11px;color:${C.lilac};">${MONTHS[i][0]}</td>`).join('');
  const best = months.find((m) => m.seconds === max);
  return `
    <tr><td style="padding:4px 32px 0;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="table-layout:fixed;"><tr>${cells}</tr><tr>${names}</tr></table></td></tr>
    <tr><td style="padding:12px 34px 32px;font-size:14px;line-height:1.5;color:${C.lilac};">${MONTHS[best.month - 1]} was your biggest month: ${hm(best.seconds)}.</td></tr>`;
}

function sportRows(sports, u) {
  return sports.slice(0, 4).map((s) => {
    const avg = sportAverage(s, u);
    const facts = [hm(s.seconds), plural(s.sessions, 'session'), s.distanceM ? u.distance(s.distanceM) : null].filter(Boolean).join(', ');
    const width = Math.max(3, Math.round(s.share * 100));
    return `
      <tr><td style="padding:16px 0;border-top:1px solid ${C.line};">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr>
          <td valign="top" style="font-size:17px;font-weight:700;color:${C.text};">${SPORT_NAME[s.sport]}
            <div style="padding-top:3px;font-size:14px;font-weight:400;line-height:1.45;color:${C.muted};">${facts}</div></td>
          ${avg ? `<td valign="top" align="right" style="white-space:nowrap;font-size:24px;font-weight:800;letter-spacing:-0.5px;color:${C.text};">${avg}
            <div style="padding-top:2px;font-size:12px;font-weight:400;letter-spacing:0;color:${C.muted};">your average</div></td>` : ''}
        </tr></table>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:10px;"><tr>
          <td width="${width}%" style="height:6px;line-height:6px;font-size:1px;background:${SPORT_COLOR[s.sport]};border-radius:3px;">&nbsp;</td>
          ${width < 100 ? '<td style="font-size:1px;line-height:6px;">&nbsp;</td>' : ''}
        </tr></table>
      </td></tr>`;
  }).join('');
}

function recordRows(story, u) {
  const { records: r, totals: t } = story;
  const rows = [];
  if (r.longest) rows.push(['Longest session', hm(r.longest.seconds), `${r.longest.title ? `${esc(r.longest.title)}, ` : ''}${day(r.longest.date)}`]);
  if (r.week) rows.push(['Biggest week', hm(r.week.seconds), `${plural(r.week.sessions, 'session')} from ${day(r.week.start)}; an average week was ${hm(r.averageWeekSeconds)}`]);
  if (r.day && r.day.sessions > 1) rows.push(['Biggest day', hm(r.day.seconds), `${plural(r.day.sessions, 'session')} on ${day(r.day.date)}`]);
  for (const [sport, label] of [['bike', 'Farthest ride'], ['run', 'Farthest run'], ['swim', 'Farthest swim']]) {
    const far = story.sports.find((s) => s.sport === sport)?.longest;
    if (far?.distanceM) rows.push([label, u.distance(far.distanceM), `${far.title ? `${esc(far.title)}, ` : ''}${day(far.date)}`]);
  }
  if (r.streak?.days >= 3) rows.push(['Longest streak', plural(r.streak.days, 'day'), `${day(r.streak.start)} to ${day(r.streak.end)}`]);
  if (t.elevationM >= 1000) {
    const everests = t.elevationM / EVEREST_M;
    rows.push(['Climbed', u.climb(t.elevationM), everests >= 1 ? `Mount Everest from sea level, ${everests.toFixed(1)} times` : `${Math.round(everests * 100)}% of the way up Mount Everest`]);
  }
  return rows.map(([label, value, note]) => `
    <tr>
      <td valign="top" style="padding:13px 12px 13px 0;border-top:1px solid ${C.line};font-size:15px;color:${C.text};">${label}<div style="padding-top:3px;font-size:13px;line-height:1.4;color:${C.muted};">${note}</div></td>
      <td valign="top" align="right" style="padding:13px 0;border-top:1px solid ${C.line};font-size:18px;font-weight:800;white-space:nowrap;color:${C.text};">${value}</td>
    </tr>`).join('');
}

const thresholdLoad = (t, sec, u) => (t.sport === 'bike' ? `${sec} W` : u.pace(sec, t.sport));

/** "+19 W" or "8 s /km faster"; a drop is stated as plainly as a gain. */
function gainSentence(t, imperial) {
  if (!t.first || t.lt2Gain == null) return null;
  if (t.lt2Gain === 0) return 'Exactly where it was.';
  const up = t.lt2Gain > 0;
  if (t.sport === 'bike') return `${Math.abs(t.lt2Gain)} W ${up ? 'higher' : 'lower'} than on ${day(t.first.date)} ${t.first.date.slice(0, 4)}.`;
  const scale = !imperial ? 1 : t.sport === 'swim' ? 0.9144 : KM_PER_MILE;
  const secs = Math.max(1, Math.round(Math.abs(t.lt2Gain) * scale));
  return `${secs} s ${up ? 'faster' : 'slower'} than on ${day(t.first.date)} ${t.first.date.slice(0, 4)}.`;
}

/** What the same heart rate bought in winter and in autumn. */
function fitnessBlock(fitness, u) {
  if (!fitness?.length) return '';
  const rows = fitness.map((f) => {
    const load = (v) => (f.sport === 'bike' ? `${v} W` : u.pace(v, f.sport));
    const pct = Math.round(Math.abs(f.changePct));
    const up = f.changePct > 0;
    const verdict = f.steady ? 'Steady all year' : f.sport === 'bike' ? `${pct}% ${up ? 'more' : 'less'} power` : `${pct}% ${up ? 'faster' : 'slower'}`;
    return `
    <tr>
      <td valign="top" style="padding:13px 12px 13px 0;border-top:1px solid ${C.line};font-size:15px;color:${C.text};">${SPORT_NAME[f.sport]} at ${f.hr} bpm<div style="padding-top:3px;font-size:13px;line-height:1.4;color:${C.muted};">${verdict}</div></td>
      <td valign="top" align="right" style="padding:13px 0;border-top:1px solid ${C.line};font-size:18px;font-weight:800;white-space:nowrap;color:${C.text};">${load(f.from)} &rarr; ${load(f.to)}</td>
    </tr>`;
  }).join('');
  return `<tr><td style="padding:16px 32px 28px;">
    <div style="font-size:20px;font-weight:800;color:${C.text};">At the same heart rate</div>
    <div style="padding:4px 0 14px;font-size:14px;line-height:1.5;color:${C.muted};">January to March against October to December.</div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0">${rows}</table>
  </td></tr>`;
}

function lactateBlock(lactate, u, imperial) {
  if (!lactate) return '';
  const t = lactate.thresholds[0];
  const counted = lactate.tests
    ? `${plural(lactate.tests, 'lactate test')}, ${plural(lactate.samples, 'sample')}`
    : `${plural(lactate.samples, 'lactate sample')}`;
  const main = t ? `
      <div style="padding-top:14px;font-size:14px;color:#FFFFFF;">${SPORT_NAME[t.sport]} LT2</div>
      <div style="padding-top:2px;font-size:34px;line-height:1.15;font-weight:800;letter-spacing:-1px;color:#FFFFFF;">${t.first ? `${thresholdLoad(t, t.first.lt2, u)} &rarr; ` : ''}${thresholdLoad(t, t.last.lt2, u)}</div>
      ${gainSentence(t, imperial) ? `<div style="padding-top:6px;font-size:15px;color:#FFFFFF;">${gainSentence(t, imperial)}</div>` : ''}` : '';
  return `
    <tr><td style="padding:28px 32px 30px;background:${C.ink};">
      <div style="font-size:20px;line-height:1.3;font-weight:800;color:#FFFFFF;">${counted}</div>${main}
      <div style="padding-top:14px;font-size:14px;line-height:1.5;color:#FFFFFF;">Highest reading of the year: ${lactate.peak.value} mmol/L on ${day(lactate.peak.date)}.</div>
    </td></tr>`;
}

function subjectFor(story) {
  const hours = Math.round(story.totals.seconds / 3600);
  return hours >= 2 ? `Your ${story.year} in sport: ${int(hours)} hours` : `Your ${story.year} in sport`;
}

function renderYearInSportEmail({ story, firstName = null, imperial = false, storyUrl, logoUrl, unsubscribeUrl, settingsUrl }) {
  const u = units(imperial);
  const t = story.totals;
  const hours = t.seconds / 3600;
  const trained = t.sessions > 0;
  const name = firstName ? `${esc(firstName)}, ` : '';
  const change = story.previous?.seconds ? Math.round((t.seconds / story.previous.seconds - 1) * 100) : null;
  const headline = trained
    ? `${name}${firstName ? 'you' : 'You'} trained for ${hours >= 2 ? `${int(hours)} hours` : hm(t.seconds)}.`
    : `${name}${firstName ? 'you' : 'You'} put your threshold to the test.`;
  const sub = trained
    ? [
      hours >= 48 ? `That is ${Number((hours / 24).toFixed(hours < 240 ? 1 : 0))} days without stopping.` : null,
      `${plural(t.sessions, 'session')} on ${plural(t.activeDays, 'day')}${t.distanceM >= 1000 ? `, ${u.distance(t.distanceM)} in total` : ''}.`,
      change != null && Math.abs(change) >= 1 && Math.abs(change) <= 300 ? `${Math.abs(change)}% ${change > 0 ? 'more' : 'less'} time than in ${story.year - 1}.` : null,
    ].filter(Boolean).join(' ')
    : '';
  const records = trained ? recordRows(story, u) : '';

  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(subjectFor(story))}</title></head>
<body style="margin:0;padding:0;background:${C.page};font-family:${FONT};color:${C.text};">
<div style="display:none;max-height:0;overflow:hidden;">${trained ? `${plural(t.sessions, 'session')}, your averages, your records and your thresholds.` : 'Your lactate tests and where your threshold stands.'}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:${C.page};"><tr><td align="center" style="padding:24px 12px 40px;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:580px;background:${C.paper};border-radius:18px;overflow:hidden;">
  <tr><td style="background:${C.ink};"><table role="presentation" width="100%" cellspacing="0" cellpadding="0">
    <tr><td style="padding:28px 32px 0;"><table role="presentation" cellspacing="0" cellpadding="0"><tr>
      ${logoUrl ? `<td style="padding-right:10px;"><img src="${logoUrl}" width="46" height="32" alt="" style="display:block;border:0;"></td>` : ''}
      <td style="font-size:20px;font-weight:700;letter-spacing:-0.3px;color:#FFFFFF;">LaChart</td></tr></table></td></tr>
    <tr><td style="padding:18px 32px 0;font-size:104px;line-height:0.95;font-weight:800;letter-spacing:-5px;color:#FFFFFF;">${story.year}</td></tr>
    <tr><td style="padding:14px 32px 0;font-size:30px;line-height:1.18;font-weight:800;letter-spacing:-0.6px;color:#FFFFFF;">${headline}</td></tr>
    <tr><td style="padding:12px 32px 26px;font-size:16px;line-height:1.55;color:${C.lilac};">${sub}</td></tr>
    ${trained ? monthBars(story.months) : ''}
  </table></td></tr>
  ${trained ? `<tr><td style="padding:26px 32px 12px;">
    <div style="padding-bottom:14px;font-size:20px;font-weight:800;color:${C.text};">Your sports</div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0">${sportRows(story.sports, u)}</table>
  </td></tr>` : ''}
  ${fitnessBlock(story.fitness, u)}
  ${lactateBlock(story.lactate, u, imperial)}
  ${records ? `<tr><td style="padding:28px 32px 6px;">
    <div style="padding-bottom:14px;font-size:20px;font-weight:800;color:${C.text};">The ones to remember</div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0">${records}</table>
  </td></tr>` : ''}
  <tr><td align="center" style="padding:28px 32px 36px;">
    <a href="${storyUrl}" style="display:inline-block;padding:16px 30px;border-radius:12px;background:${C.ink};color:#FFFFFF;font-size:16px;font-weight:700;text-decoration:none;">Play my ${story.year}</a>
    <div style="padding-top:12px;font-size:13px;line-height:1.5;color:${C.muted};">Full screen, with a picture to share from every page.</div>
  </td></tr>
</table>
<p style="max-width:540px;margin:20px auto 0;text-align:center;font-size:12px;line-height:1.7;color:${C.muted};">
  Counted from the sessions and tests in your LaChart account.<br>
  <a href="${unsubscribeUrl}" style="color:${C.muted};">Unsubscribe</a> &nbsp;|&nbsp; <a href="${settingsUrl}" style="color:${C.muted};">Notification settings</a>
</p>
</td></tr></table>
</body></html>`;
}

module.exports = { renderYearInSportEmail, subjectFor };
