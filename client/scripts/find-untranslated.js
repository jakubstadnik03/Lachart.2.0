/* eslint-disable */
/**
 * Lists user-visible English still hard-coded in JSX.
 *   node scripts/find-untranslated.js src/pages/LoginPage.jsx src/components/Auth
 *   node scripts/find-untranslated.js --summary src        (count per folder)
 * Heuristic: JSX text, common text attributes, and sentence-like string
 * literals. It over- and under-reports a little; read the lines it prints.
 */
const fs = require('fs');
const path = require('path');
const parser = require('@babel/parser');
const traverse = require('@babel/traverse').default;

const ATTRS = new Set(['placeholder', 'title', 'label', 'aria-label', 'alt', 'subtitle', 'description', 'text', 'message', 'heading', 'cta', 'tooltip', 'emptyText', 'confirmText', 'cancelText', 'hint', 'helperText', 'name' /* only sentence-like */]);
const args = process.argv.slice(2);
const summary = args.includes('--summary');
const targets = args.filter((a) => !a.startsWith('--'));
if (!targets.length) { console.log('usage: node scripts/find-untranslated.js [--summary] <file|dir>...'); process.exit(1); }

function walk(p, out = []) {
  const s = fs.statSync(p);
  if (s.isDirectory()) { for (const f of fs.readdirSync(p)) walk(path.join(p, f), out); }
  else if (/\.(jsx?|tsx?)$/.test(p) && !/\.test\./.test(p) && !p.includes(`${path.sep}locales${path.sep}`)) out.push(p);
  return out;
}
const wordy = (v) => /[A-Za-z]{2}/.test(v);
const sentence = (v) => /^[A-Z][a-z]+[a-z,']*( [A-Za-z0-9'’(),:%/&+-]+)+[.!?…:]?$/.test(v.trim());
const SKIP_CALLEES = /^(console\.|track|logEvent|gtag|require|import|navigate|addEventListener|removeEventListener|dispatchEvent|getItem|setItem|removeItem|t$|tr$|i18n\.t$|new Error)/;

const counts = {};
for (const file of targets.flatMap((t) => walk(t))) {
  let ast;
  try { ast = parser.parse(fs.readFileSync(file, 'utf8'), { sourceType: 'module', plugins: ['jsx', 'typescript'], errorRecovery: true }); }
  catch (e) { console.log(`${file}: parse error ${e.message}`); continue; }
  const hits = [];
  const add = (node, text) => hits.push(`${file}:${node.loc.start.line}: ${text.trim().replace(/\s+/g, ' ').slice(0, 100)}`);
  traverse(ast, {
    JSXText(p) { if (wordy(p.node.value)) add(p.node, p.node.value); },
    JSXAttribute(p) {
      const n = p.node.name.name; const v = p.node.value;
      if (!ATTRS.has(n) || !v || v.type !== 'StringLiteral' || !wordy(v.value)) return;
      if (n === 'name' || n === 'text' || n === 'message') { if (!sentence(v.value)) return; }
      add(p.node, `${n}="${v.value}"`);
    },
    StringLiteral(p) {
      if (p.parent.type === 'JSXAttribute' || p.parent.type === 'ImportDeclaration') return;
      if (!sentence(p.node.value)) return;
      const call = p.findParent((x) => x.isCallExpression());
      if (call && call.node.arguments.includes(p.node)) {
        const callee = call.get('callee').toString();
        if (SKIP_CALLEES.test(callee)) return;
      }
      if (p.parent.type === 'ObjectProperty' && p.parent.key === p.node) return;
      add(p.node, `'${p.node.value}'`);
    },
    TemplateLiteral(p) {
      const raw = p.node.quasis.map((q) => q.value.raw).join('…');
      if (!/[A-Z][a-z]+ [a-z]+ [a-z]+/.test(raw)) return;
      if (p.findParent((x) => x.isJSXAttribute() && x.node.name.name === 'className')) return;
      const call = p.findParent((x) => x.isCallExpression());
      if (call && SKIP_CALLEES.test(call.get('callee').toString())) return;
      add(p.node, `\`${raw}\``);
    },
  });
  if (summary) {
    const rel = path.relative(targets[0], file).split(path.sep);
    const key = rel.length > 2 ? rel.slice(0, 2).join('/') : rel.join('/');
    counts[key] = (counts[key] || 0) + hits.length;
  } else hits.forEach((h) => console.log(h));
}
if (summary) {
  const rows = Object.entries(counts).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  rows.forEach(([k, n]) => console.log(String(n).padStart(6), k));
  console.log(String(rows.reduce((s, [, n]) => s + n, 0)).padStart(6), 'TOTAL');
}
