import { GlassCard, SectionTitle } from '../native/shared/Tiles';
import { useRetest } from '../../hooks/useRetest';
import { retestIntervalChoices, retestDueAt } from '../../utils/retestPlan';
import { useTranslation, getLanguage } from '../../i18n';
import { getLocale } from '../../i18n/format';

/**
 * The retest card, phone rendering.
 *
 * Same behaviour as components/Testing-page/RetestCard (both drive the
 * useRetest hook, so the rules cannot drift) in this page's own style
 * vocabulary — GlassCard and inline styles rather than Tailwind.
 *
 * Why the loop exists, and why its reminders are in-app and push rather than
 * email, is in client/src/utils/retestPlan.js.
 */

const BTN = {
  padding: '8px 12px', borderRadius: 10,
  background: 'rgba(var(--lc-glass-rgb),.6)',
  border: '1.5px solid var(--lc-brand-ink-2)', color: 'var(--lc-brand-ink)',
  fontFamily: 'inherit', fontSize: 12, fontWeight: 700,
  cursor: 'pointer', WebkitTapHighlightColor: 'transparent', touchAction: 'manipulation',
};

const BTN_PRIMARY = {
  ...BTN, background: '#767EB5', color: '#fff', border: '1.5px solid var(--lc-brand-ink-2)',
};

const LINK = {
  background: 'none', border: 'none', padding: '8px 4px',
  color: 'var(--lc-text-500)', fontFamily: 'inherit', fontSize: 11.5, fontWeight: 600,
  cursor: 'pointer', WebkitTapHighlightColor: 'transparent',
};

export default function NativeRetestCard({ test, newerTestAt = null, onChanged, onAddTest }) {
  const {
    status, days, retest, busy, error, picking, setPicking,
    schedule, dismiss, clear, hidden,
  } = useRetest(test, newerTestAt, onChanged);
  const { t } = useTranslation('testing');

  if (hidden) return null;

  const fmt = (d) => {
    if (!d) return '';
    try {
      return new Date(d).toLocaleDateString(getLanguage() === 'en' ? undefined : getLocale(), { day: 'numeric', month: 'short' });
    } catch { return ''; }
  };

  const Err = error
    ? <div style={{ marginTop: 8, fontSize: 11, color: 'var(--lc-red-ink-3)' }}>{error}</div>
    : null;

  if (status === 'scheduled' && !picking) {
    return (
      <GlassCard>
        <SectionTitle>{t('retest.nextTest')}</SectionTitle>
        <div style={{ marginTop: 6, fontSize: 13, fontWeight: 700, color: 'var(--lc-ink)' }}>
          {fmt(retest.dueAt)}
        </div>
        <div style={{ marginTop: 2, fontSize: 11.5, color: 'var(--lc-text-500)' }}>
          {t('retest.remindHere', { when: days === 0 ? t('common:time.today') : t('retest.inDays', { count: days }) })}
        </div>
        <div style={{ display: 'flex', gap: 10, marginTop: 6 }}>
          <button type="button" style={{ ...LINK, color: 'var(--lc-brand-ink)' }} onClick={() => setPicking(true)} disabled={busy}>
            {t('retest.change')}
          </button>
          <button type="button" style={LINK} onClick={clear} disabled={busy}>{t('common:actions.remove')}</button>
        </div>
        {Err}
      </GlassCard>
    );
  }

  if (status === 'due' && !picking) {
    const overdue = typeof days === 'number' && days < 0;
    return (
      <GlassCard>
        <SectionTitle>{overdue ? t('retest.nativeDue') : t('retest.nativeToday')}</SectionTitle>
        <div style={{ marginTop: 6, fontSize: 11.5, color: 'var(--lc-text-600)', lineHeight: 1.45 }}>
          {t('retest.nativeDueBody')}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
          {onAddTest && (
            <button type="button" style={BTN_PRIMARY} onClick={onAddTest} disabled={busy}>{t('retest.addTest')}</button>
          )}
          <button type="button" style={BTN} onClick={() => setPicking(true)} disabled={busy}>{t('retest.nativePushBack')}</button>
          <button type="button" style={LINK} onClick={dismiss} disabled={busy}>{t('retest.notNow')}</button>
        </div>
        {Err}
      </GlassCard>
    );
  }

  // none / overdue / picking — offer the intervals.
  return (
    <GlassCard>
      <SectionTitle>{t('retest.askTitle')}</SectionTitle>
      <div style={{ marginTop: 6, fontSize: 11.5, color: 'var(--lc-text-600)', lineHeight: 1.45 }}>
        {t('retest.nativeAskBody')}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
        {retestIntervalChoices().map((d) => {
          const due = retestDueAt(test.date, d);
          return (
            <button key={d} type="button" style={BTN} onClick={() => schedule(d)} disabled={busy}
              title={due ? t('retest.dueOn', { date: fmt(due) }) : undefined}>
              {t('retest.weeks', { count: d / 7 })}
            </button>
          );
        })}
        {status !== 'overdue' && (
          <button type="button" style={LINK} onClick={dismiss} disabled={busy}>{t('retest.notNow')}</button>
        )}
      </div>
      {Err}
    </GlassCard>
  );
}
