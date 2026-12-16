import React from 'react';
import { useTranslation } from './index';

/**
 * A sentence with markup inside it:
 *   "agree": "I agree to the <terms>Terms</terms> and <privacy>Privacy Policy</privacy>."
 *   <Trans i18nKey="auth:agree" components={{ terms: <a href="/terms" />, privacy: <a href="/privacy" /> }} />
 * Tags may nest. Unknown tags render their text only.
 */
function build(text, components, keyPrefix = 'k') {
  const out = [];
  const re = /<(\w+)>([\s\S]*?)<\/\1>|<(\w+)\s*\/>/g;
  let last = 0;
  let match;
  let i = 0;
  while ((match = re.exec(text)) !== null) {
    if (match.index > last) out.push(text.slice(last, match.index));
    const name = match[1] || match[3];
    const inner = match[1] ? build(match[2], components, `${keyPrefix}-${i}`) : null;
    const el = components ? components[name] : null;
    const key = `${keyPrefix}-${i}`;
    if (React.isValidElement(el)) out.push(inner ? React.cloneElement(el, { key }, ...inner) : React.cloneElement(el, { key }));
    else if (inner) out.push(<React.Fragment key={key}>{inner}</React.Fragment>);
    last = match.index + match[0].length;
    i += 1;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export default function Trans({ i18nKey, ns, values, components, count }) {
  const { t } = useTranslation(ns);
  const text = t(i18nKey, { ...(values || {}), ...(typeof count === 'number' ? { count } : {}) });
  return <>{build(text, components)}</>;
}
