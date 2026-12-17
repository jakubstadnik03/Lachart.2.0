import React from 'react';
import {
  extractLactateThresholds,
  formatThresholdIntensity,
} from '../../utils/extractLactateThresholds';
import { useTranslation } from '../../i18n';

/**
 * LT1/LT2 read off a test, for the native tracker-connect prompts.
 *
 * The prompt's whole argument is "here are your numbers and nothing is being
 * measured against them", so the numbers have to be on the sheet. A test too
 * sparse to fit a curve renders nothing and the prompt still works without it,
 * rather than showing a row of dashes.
 */
export default function TrackerPromptThresholds({ test, caption }) {
  const { t } = useTranslation('nativeDashboard');
  if (!test) return null;
  let thresholds = null;
  try {
    thresholds = extractLactateThresholds(test);
  } catch {
    return null;
  }
  const sport = thresholds?.sport;
  const lt1 = thresholds?.lt1 != null ? formatThresholdIntensity(thresholds.lt1, test, sport) : null;
  const lt2 = thresholds?.lt2 != null ? formatThresholdIntensity(thresholds.lt2, test, sport) : null;
  if (!lt1 && !lt2) return null;

  const cell = (label, value, hr) => (
    <div style={{ flex: 1, minWidth: 0 }}>
      <div style={{ fontSize: 11, color: 'var(--lc-text-500)', marginBottom: 2 }}>{label}</div>
      <div style={{ fontSize: 17, fontWeight: 700, color: 'var(--lc-text-900)', fontVariantNumeric: 'tabular-nums' }}>
        {value}
      </div>
      {hr ? (
        <div style={{ fontSize: 11, color: 'var(--lc-text-500)', fontVariantNumeric: 'tabular-nums' }}>{hr} bpm</div>
      ) : null}
    </div>
  );

  return (
    <div style={{ background: 'var(--lc-fill-50)', border: '1px solid var(--lc-line-200)', borderRadius: 14, padding: 14 }}>
      <div style={{
        fontSize: 10, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase',
        color: 'var(--lc-text-400)', marginBottom: 10,
      }}>
        {caption === undefined ? t('trackerPrompt.caption') : caption}
      </div>
      <div style={{ display: 'flex', gap: 12 }}>
        {lt1 ? cell(t('trackerPrompt.lt1'), lt1, thresholds?.lt1Hr) : null}
        {lt2 ? cell(t('trackerPrompt.lt2'), lt2, thresholds?.lt2Hr) : null}
      </div>
    </div>
  );
}
