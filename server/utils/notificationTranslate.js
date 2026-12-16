/**
 * Notifications are written and stored in English; this turns one into the
 * reader's language. The server and the app carry the same file and the same
 * notificationTexts.json (client/src/utils and server/utils + server/data): the
 * server uses it for pushes, the app for the list and for notifications it
 * schedules on the device. A text it does not recognise is returned as it is,
 * so an activity name or a comment never gets touched.
 *
 * In the texts: {{n}} and friends are the parts that vary, and
 * [[den/dny/dní]] picks the form that goes with {{n}}.
 */
const data = require('../data/notificationTexts.json');

const NUMBERS = new Set(['n', 'tss', 'form', 'ctl', 'target', 'gap']);
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function slotPattern(name) {
  if (NUMBERS.has(name)) return '([+\\-−]?\\d+)';
  if (name === 'sport') return `(${Object.keys(data.words).join('|')})`;
  if (name === 'src') return `(${Object.keys(data.sources).join('|')})`;
  if (name === 'provider') return '(Strava|Garmin|Polar|COROS)';
  if (name === 'lt') return '(LT1|LT2)';
  return '(.+?)';
}

// Longest fixed text first: "… (12 Dec)" has to win over the same line without a date.
const TEMPLATES = Object.keys(data.texts)
  .map((text) => {
    const slots = [];
    const pattern = text.split(/(\{\{\w+\}\})/).map((part) => {
      const slot = /^\{\{(\w+)\}\}$/.exec(part);
      if (!slot) return escapeRegExp(part);
      slots.push(slot[1]);
      return slotPattern(slot[1]);
    }).join('');
    return { text, slots, re: new RegExp(`^${pattern}$`, 's'), fixed: text.replace(/\{\{\w+\}\}/g, '').length };
  })
  .sort((a, b) => b.fixed - a.fixed);

/** "Dec 12", "12 Dec" or "Thu, Dec 17" the way the reader writes it. */
function localDate(value, lang) {
  const m = /^(?:\w{3}, )?(?:([A-Za-z]{3,4}) (\d{1,2})|(\d{1,2}) ([A-Za-z]{3,4}))$/.exec(value);
  const month = m ? MONTHS.indexOf((m[1] || m[4]).slice(0, 3).toLowerCase()) : -1;
  if (month < 0) return value;
  try {
    return new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', timeZone: 'UTC' })
      .format(new Date(Date.UTC(2024, month, Number(m[2] || m[3]))));
  } catch {
    return value;
  }
}

function slotValue(name, value, lang) {
  if (name === 'sport' || name === 'kind') return data.words[value]?.[lang] || value;
  if (name === 'src') return data.sources[value]?.[lang] || value;
  if (name === 'name') return data.people[value]?.[lang] || value;
  if (name === 'date') return localDate(value, lang);
  return value;
}

function pluralForm(forms, n, lang) {
  const list = forms.split('/');
  let rule = 'other';
  try { rule = new Intl.PluralRules(lang).select(Math.abs(Number(n))); } catch { /* keep "other" */ }
  if (rule === 'one') return list[0];
  return rule === 'few' && list.length > 2 ? list[1] : list[list.length - 1];
}

function translateNotificationText(text, lang) {
  if (typeof text !== 'string' || !text || !lang || lang === 'en') return text;
  for (const { text: key, slots, re } of TEMPLATES) {
    const match = re.exec(text);
    const translated = match && data.texts[key][lang];
    if (translated) {
      const raw = {};
      slots.forEach((name, i) => { raw[name] = match[i + 1]; });
      // Forms first: a race called "[[x]]" must not be read as one of ours.
      return translated
        .replace(/\[\[([^\]]+)\]\]/g, (_, forms) => pluralForm(forms, raw.n, lang))
        .replace(/\{\{(\w+)\}\}/g, (_, name) => slotValue(name, raw[name], lang));
    }
  }
  return text;
}

/** `{ type, title, body, … }` with its title and body in `lang`. */
function translateNotification(notification, lang) {
  if (!notification || !lang || lang === 'en') return notification;
  const type = String(notification.type || notification.data?.type || '');
  let { body } = notification;
  if (type === 'race_feedback') {
    // "Jana — Livigno Trail: 1:42:10, RPE 8/10, felt good 👍 · “note”"
    const [head, ...note] = String(body || '').split(' · “');
    const phrase = Object.keys(data.raceFeedback).find((p) => head.endsWith(p));
    const said = phrase && data.raceFeedback[phrase][lang];
    if (said) body = [head.slice(0, -phrase.length) + said, ...note].join(' · “');
  } else if (!type.includes('comment')) {
    // The body of a comment is what somebody wrote.
    body = translateNotificationText(body, lang);
  }
  return { ...notification, title: translateNotificationText(notification.title, lang), body };
}

/** The language somebody's pushes should be in: their choice, else the one their phone shows. */
function notificationLanguage(user) {
  return user?.language || user?.mobileApp?.language || 'en';
}

module.exports = { translateNotification, translateNotificationText, notificationLanguage };
