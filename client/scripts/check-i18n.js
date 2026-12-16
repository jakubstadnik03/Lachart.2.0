/* eslint-disable */
/**
 * Translation consistency check. Run from client/: `node scripts/check-i18n.js`
 *   --strict   also fail when a language is missing keys English has
 *
 * Fails on: a key used in code that English lacks, a key in another language
 * that English lacks, mismatched {{placeholders}} or <tags>, invalid JSON.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', 'src');
const LOCALES = path.join(ROOT, 'locales');
const LANGS = ['pt-BR', 'de', 'es', 'cs'];
const PLURAL = /_(zero|one|two|few|many|other)$/;
const strict = process.argv.includes('--strict');
let errors = 0;
const err = (m) => { errors += 1; console.log(`ERROR ${m}`); };

function flatten(obj, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) flatten(v, key, out);
    else out[key] = v;
  }
  return out;
}
function load(lang) {
  const dir = path.join(LOCALES, lang);
  const out = {};
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json'))) {
    try { out[f.replace(/\.json$/, '')] = flatten(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))); }
    catch (e) { err(`${lang}/${f}: invalid JSON (${e.message})`); out[f.replace(/\.json$/, '')] = {}; }
  }
  return out;
}
const tokens = (s, re) => (typeof s === 'string' ? (s.match(re) || []).map((x) => x.replace(/\s/g, '')).sort().join(',') : '');

const en = load('en');
const hasEn = (ns, key) => {
  const b = en[ns];
  if (!b) return false;
  if (key in b) return true;
  if (Object.keys(b).some((k) => k.startsWith(`${key}_`) && PLURAL.test(k) && k.replace(PLURAL, '') === key)) return true;
  return Object.keys(b).some((k) => k.startsWith(`${key}.`)); // returnObjects on a subtree
};

// ── content.json: the English sentence is the key (see src/i18n/content.js) ──
const content = {};
const placeholders = (s) => tokens(s, /\{\{\s*[\w.]+\s*\}\}/g);
for (const lang of LANGS) {
  const file = path.join(LOCALES, lang, 'content.json');
  try { content[lang] = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { err(`${lang}/content.json: ${e.message}`); content[lang] = {}; }
}
const sentences = new Set(LANGS.flatMap((l) => Object.keys(content[l])));
for (const lang of LANGS) {
  for (const s of sentences) {
    if (!content[lang][s]) err(`${lang}/content: missing "${s}"`);
    else if (placeholders(s) !== placeholders(content[lang][s])) err(`${lang}/content: placeholders differ in "${s}"`);
  }
}

// ── languages vs English ────────────────────────────────────────────────────
const summary = [];
for (const lang of LANGS) {
  const tr = load(lang);
  delete tr.content;
  let missing = 0; let total = 0; const missingByNs = {};
  for (const [ns, keys] of Object.entries(en)) {
    for (const [key, value] of Object.entries(keys)) {
      total += 1;
      const base = key.replace(PLURAL, '');
      const other = tr[ns] || {};
      const present = key in other || (PLURAL.test(key) && Object.keys(other).some((k) => k.replace(PLURAL, '') === base));
      if (!present) { missing += 1; missingByNs[ns] = (missingByNs[ns] || 0) + 1; if (strict) err(`${lang}/${ns}: missing ${key}`); continue; }
      const theirs = other[key];
      if (theirs === undefined) continue;
      if (tokens(value, /\{\{\s*[\w.]+\s*\}\}/g) !== tokens(theirs, /\{\{\s*[\w.]+\s*\}\}/g) && !PLURAL.test(key)) err(`${lang}/${ns}:${key} placeholders differ from English`);
      if (tokens(value, /<\/?\w+\s*\/?>/g) !== tokens(theirs, /<\/?\w+\s*\/?>/g)) err(`${lang}/${ns}:${key} tags differ from English`);
    }
  }
  for (const [ns, keys] of Object.entries(tr)) {
    for (const key of Object.keys(keys)) {
      const base = key.replace(PLURAL, '');
      const known = en[ns] && (key in en[ns] || (PLURAL.test(key) && Object.keys(en[ns]).some((k) => k.replace(PLURAL, '') === base)));
      if (!known) err(`${lang}/${ns}: key "${key}" does not exist in English`);
    }
  }
  summary.push(`${lang}: ${total - missing}/${total} translated${missing ? `  (missing: ${Object.entries(missingByNs).map(([n, c]) => `${n} ${c}`).join(', ')})` : ''}`);
}

// ── keys used in code ───────────────────────────────────────────────────────
function walk(dir, out = []) {
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    if (p === LOCALES || p === path.join(ROOT, 'i18n')) continue;
    const s = fs.statSync(p);
    if (s.isDirectory()) walk(p, out);
    else if (/\.(jsx?|tsx?)$/.test(f) && !/\.test\./.test(f)) out.push(p);
  }
  return out;
}
let used = 0; let dynamic = 0; let files = 0;
for (const file of walk(ROOT)) {
  const src = fs.readFileSync(file, 'utf8');
  if (!/i18n/.test(src)) continue;
  files += 1;
  const rel = path.relative(ROOT, file);
  const bound = new Set(['common']);
  for (const m of src.matchAll(/(?:useTranslation|getFixedT)\(\s*['"]([\w-]+)['"]\s*\)/g)) bound.add(m[1]);
  const check = (raw, where) => {
    used += 1;
    let ns = null; let key = raw;
    const sep = raw.indexOf(':');
    if (sep > 0 && /^[\w-]+$/.test(raw.slice(0, sep))) { ns = raw.slice(0, sep); key = raw.slice(sep + 1); }
    const ok = ns ? hasEn(ns, key) : [...bound].some((b) => hasEn(b, key));
    if (!ok) err(`${rel}: ${where} "${raw}" is not in English (${ns || [...bound].join('|')})`);
  };
  for (const m of src.matchAll(/(?<![\w.$])(?:i18n\.)?tr?\(\s*(['"])((?:(?!\1)[^\\\n]|\\.)+)\1\s*[,)]/g)) check(m[2], 't()');
  for (const m of src.matchAll(/i18nKey=(?:\{\s*)?(['"])([^'"\n]+)\1/g)) check(m[2], 'i18nKey');
  for (const m of src.matchAll(/(?<![\w.$])tc\(\s*(?:'((?:[^'\\\n]|\\.)+)'|"((?:[^"\\\n]|\\.)+)")\s*[,)]/g)) {
    const sentence = (m[1] || m[2]).replace(/\\(['"])/g, '$1');
    used += 1;
    if (!sentences.has(sentence)) err(`${rel}: tc() "${sentence}" is in no content.json`);
  }
  dynamic += (src.match(/(?<![\w.$])(?:i18n\.)?tr?\(\s*`/g) || []).length;
}

console.log(summary.join('\n'));
console.log(`code: ${used} static keys in ${files} files checked, ${dynamic} dynamic (template) keys not checked`);
console.log(errors ? `\n${errors} error(s)` : '\nOK');
process.exit(errors ? 1 : 0);
