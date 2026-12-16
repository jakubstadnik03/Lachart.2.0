import React, { useCallback, useEffect, useState } from 'react';
import ReactDOM from 'react-dom';
import { Link } from 'react-router-dom';
import { BeakerIcon, BoltIcon, XMarkIcon } from '@heroicons/react/24/outline';
import {
  getIntegrationStatus,
  getPendingLactateActivities,
  getFieldLactateMeasurements,
  createFieldLactateMeasurement,
  deleteFieldLactateMeasurement,
} from '../../services/api';
import RecordLactateModal from './RecordLactateModal';
import AssignLactateModal from './AssignLactateModal';
import { scoreIntervalSession, LIKELY_TEST_SCORE, LIKELY_INTERVALS_SCORE } from '../../utils/intervalSessionScore';
import { sortPendingRows, sportLabel } from '../../utils/fieldLactateRows';
import { getFixedT, useTranslation } from '../../i18n';
import { getLocale } from '../../i18n/format';

const tr = getFixedT('training');

function formatWhen(iso) {
  if (!iso) return '—';
  try {
    const d = new Date(iso);
    return d.toLocaleDateString(getLocale('en-US'), { weekday: 'short', day: 'numeric', month: 'short' });
  } catch { return '—'; }
}

function formatTime(iso) {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString(getLocale('en-US'), { hour: '2-digit', minute: '2-digit', hour12: false });
  } catch { return ''; }
}

function formatDuration(seconds) {
  if (!seconds) return null;
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

// The scoring table moved to utils/intervalSessionScore so the dashboard can
// apply the same "is this an interval session?" judgement when it decides which
// Strava/Garmin activities to chart. This panel's badges are unchanged.
const scoreActivity = scoreIntervalSession;

function ConfidenceBadge({ score }) {
  if (score >= LIKELY_TEST_SCORE) return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-violet-100 text-violet-700 border border-violet-200 shrink-0">
      {tr('field.likelyTest')}
    </span>
  );
  if (score >= LIKELY_INTERVALS_SCORE) return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-700 border border-amber-200 shrink-0">
      <BoltIcon className="w-3 h-3" /> {tr('field.intervals')}
    </span>
  );
  return null;
}

export default function FieldLactateTrainingPanel({
  integrationAthleteId,
  user,
  onAddLactate,
  onOpenMeasurementInForm = null,
  loadingActivityId = null,
  // Picking a session here points the history chart beside this panel at it.
  // The row selects; '+ Lactate' still goes where it always went.
  onSelectActivity = null,
  selectedActivityId = null,
}) {
  useTranslation('training'); // re-render on a language change
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  // Both, because either one can supply the activities this panel lists. Only
  // when neither is connected is there anything to tell the athlete.
  const [sourcesConnected, setSourcesConnected] = useState(null);
  const [rows, setRows] = useState([]);

  // Pending field measurements
  const [measurements, setMeasurements] = useState([]);
  const [measLoading, setMeasLoading] = useState(false);

  // Modals
  const [showRecord, setShowRecord] = useState(false);
  const [assignTarget, setAssignTarget] = useState(null); // measurement to assign

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [status, pending] = await Promise.all([
        getIntegrationStatus({ timeout: 15000, athleteId: integrationAthleteId || undefined }),
        getPendingLactateActivities(integrationAthleteId, { days: 21 }),
      ]);
      setSourcesConnected({
        strava: Boolean(status && status.stravaConnected),
        garmin: Boolean(status && status.garminConnected),
      });
      setRows(Array.isArray(pending?.activities) ? pending.activities : []);
    } catch (e) {
      setError(e?.response?.data?.error || e?.message || tr('field.loadFailed'));
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [integrationAthleteId]);

  const loadMeasurements = useCallback(async () => {
    setMeasLoading(true);
    try {
      const data = await getFieldLactateMeasurements(integrationAthleteId || null, 'pending');
      setMeasurements(Array.isArray(data) ? data : []);
    } catch {
      setMeasurements([]);
    } finally {
      setMeasLoading(false);
    }
  }, [integrationAthleteId]);

  useEffect(() => { load(); loadMeasurements(); }, [load, loadMeasurements]);

  const handleSaveMeasurement = async (data) => {
    await createFieldLactateMeasurement({
      ...data,
      athleteId: integrationAthleteId || undefined,
    });
    await loadMeasurements();
  };

  const handleDeleteMeasurement = async (id) => {
    try {
      await deleteFieldLactateMeasurement(id);
      setMeasurements(prev => prev.filter(m => m._id !== id));
    } catch { /* ignore */ }
  };

  const scored = sortPendingRows(rows.map(a => ({ ...a, ...scoreActivity(a) })));

  const calendarHref =
    user && ['coach', 'tester', 'testing', 'admin'].includes(String(user.role || '').toLowerCase()) &&
    integrationAthleteId && String(integrationAthleteId) !== String(user._id)
      ? `/training-calendar/${integrationAthleteId}`
      : '/training-calendar';

  return (
    <>
      <div
        id="field-lactate"
        className="flex flex-col h-full rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden scroll-mt-24"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-slate-100">
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-slate-900 leading-tight">{tr('field.title')}</h3>
            <p className="text-[11px] text-slate-400 mt-0.5">{tr('field.subtitle')}</p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {/* Record new measurement button */}
            <button
              type="button"
              onClick={() => setShowRecord(true)}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border-2 transition-colors"
              style={{ borderColor: '#7c3aed', color: '#7c3aed', backgroundColor: '#f5f3ff' }}
              title={tr('field.recordTip')}
            >
              <BeakerIcon className="w-3.5 h-3.5" />
              <span>{tr('field.record')}</span>
            </button>
            <button
              type="button"
              onClick={() => { load(); loadMeasurements(); }}
              className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-600 transition-colors"
              title={tr('field.refresh')}
            >
              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
            </button>
            <Link
              to={calendarHref}
              className="px-2.5 py-1 rounded-lg bg-primary text-white text-[11px] font-semibold hover:opacity-90 transition-all"
            >
              {tr('field.calendar')}
            </Link>
          </div>
        </div>

        {/* Body — scrollable, ~5 items visible */}
        <div className="flex-1 min-h-0 overflow-y-auto" style={{ maxHeight: '22.5rem' }}>

          {/* ── Pending measurements ── */}
          {(measLoading || measurements.length > 0) && (
            <div className="border-b border-violet-100 bg-violet-50/40">
              <div className="px-4 py-2 flex items-center gap-2">
                <BeakerIcon className="w-3.5 h-3.5 flex-shrink-0" style={{ color: '#7c3aed' }} />
                <span className="text-[11px] font-bold uppercase tracking-wide" style={{ color: '#7c3aed' }}>
                  {tr('field.pending')}
                </span>
              </div>
              {measLoading ? (
                <div className="flex items-center justify-center py-4">
                  <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-violet-600" />
                </div>
              ) : (
                <ul className="divide-y divide-violet-100">
                  {measurements.map(m => (
                    <li key={m._id}
                      className="px-4 py-3 flex items-center gap-3"
                      style={{ borderLeft: '3px solid #7c3aed' }}>
                      {/* Value badge */}
                      <div className="flex-shrink-0 rounded-xl px-2.5 py-1 text-center"
                        style={{ backgroundColor: '#ede9fe' }}>
                        <div className="text-base font-black leading-tight" style={{ color: '#7c3aed' }}>
                          {Number(m.value).toFixed(1)}
                        </div>
                        <div className="text-[9px] font-semibold" style={{ color: '#a78bfa' }}>mmol/L</div>
                      </div>

                      {/* Info */}
                      <div className="flex-1 min-w-0">
                        <div className="text-xs font-semibold text-slate-800">
                          {formatWhen(m.recordedAt)} {formatTime(m.recordedAt) && `· ${formatTime(m.recordedAt)}`}
                        </div>
                        {m.notes && (
                          <div className="text-[11px] text-slate-400 truncate mt-0.5">{m.notes}</div>
                        )}
                      </div>

                      {/* Actions */}
                      <div className="flex items-center gap-1 flex-shrink-0">
                        <button
                          onClick={() => setAssignTarget(m)}
                          className="px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors"
                          style={{ borderColor: '#7c3aed', color: '#7c3aed', backgroundColor: '#f5f3ff' }}
                        >
                          {tr('field.assign')}
                        </button>
                        <button
                          onClick={() => handleDeleteMeasurement(m._id)}
                          className="p-1 rounded-lg hover:bg-red-50 text-slate-400 hover:text-red-500 transition-colors"
                          title={tr('field.discard')}
                        >
                          <XMarkIcon className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* ── Activities needing lactate ──
              Only when neither service is connected. This used to fire on
              Strava alone, so an athlete whose watch talks to Garmin was told
              to connect something they had no need of, above a list the app
              was refusing to fill from the source they did have. */}
          {sourcesConnected && !sourcesConnected.strava && !sourcesConnected.garmin && (
            <div className="m-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              {tr('field.noSource')}{' '}
              <Link to="/settings" className="font-semibold underline">{tr('field.settingsLink')}</Link>
            </div>
          )}

          {loading && (
            <div className="flex items-center justify-center py-8">
              <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-primary" />
            </div>
          )}

          {error && !loading && (
            <p className="m-3 text-xs text-red-500 bg-red-50 rounded-lg px-3 py-2">{error}</p>
          )}

          {!loading && !error && scored.length === 0 && measurements.length === 0 && (
            <div className="flex flex-col items-center justify-center py-8 px-4 text-center">
              <span className="text-2xl mb-2">✅</span>
              <p className="text-xs text-slate-500">{tr('field.none')}</p>
            </div>
          )}

          {!loading && !error && scored.length > 0 && (
            <ul className="divide-y divide-slate-100">
              {scored.map((a) => {
                const isLoading = loadingActivityId != null && String(loadingActivityId) === String(a._id);
                const isSelected = selectedActivityId != null
                  && String(selectedActivityId) === String(a._id);
                const selectable = typeof onSelectActivity === 'function';
                return (
                  <li key={String(a._id)}
                    className={`px-4 py-2.5 transition-colors ${isSelected ? 'bg-indigo-50/70' : 'hover:bg-slate-50'}`}
                    style={isSelected ? { boxShadow: 'inset 3px 0 0 #767EB5' } : undefined}>
                    <div className="flex items-start justify-between gap-2">
                      <div
                        role={selectable ? 'button' : undefined}
                        tabIndex={selectable ? 0 : undefined}
                        onClick={selectable ? () => onSelectActivity(a) : undefined}
                        onKeyDown={selectable ? (e) => {
                          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelectActivity(a); }
                        } : undefined}
                        className={`min-w-0 flex-1 text-left ${selectable ? 'cursor-pointer' : ''}`}>
                        <div className="flex items-center gap-1.5 flex-wrap mb-0.5">
                          <ConfidenceBadge score={a.score} />
                          <span className="text-xs font-semibold text-slate-900 truncate">{a.name}</span>
                        </div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-[11px] text-slate-400">
                            {formatWhen(a.startDate)}
                            {a.sport ? ` · ${sportLabel(a.sport)}` : ''}
                            {a.lapCount > 0 ? ` · ${tr('field.nLaps', { count: a.lapCount })}` : ''}
                            {a.movingTime ? ` · ${formatDuration(a.movingTime)}` : ''}
                          </span>
                        </div>
                        {a.signals && a.signals.length > 0 && (
                          <div className="flex gap-1 mt-1 flex-wrap">
                            {a.signals.map((s, i) => (
                              <span key={i} className="text-[10px] text-slate-400 bg-slate-100 rounded px-1.5 py-0.5">{s}</span>
                            ))}
                          </div>
                        )}
                      </div>
                      {typeof onAddLactate === 'function' ? (
                        <button
                          type="button"
                          disabled={isLoading}
                          onClick={() => onAddLactate(a)}
                          className="shrink-0 rounded-lg border border-primary/30 bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-primary hover:bg-indigo-100 disabled:opacity-60 transition-colors"
                        >
                          {isLoading ? '…' : tr('field.addLactate')}
                        </button>
                      ) : (
                        <Link
                          to={a.openPath || `/training-calendar/strava-${a.stravaId}`}
                          className="shrink-0 rounded-lg border border-primary/30 bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-primary hover:bg-indigo-100 transition-colors"
                        >
                          {tr('field.addLactate')}
                        </Link>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>

      {/* Record Lactate modal — rendered into portal so it covers bottom tab bar */}
      {showRecord && ReactDOM.createPortal(
        <div style={{ position: 'fixed', inset: 0, zIndex: 9999, pointerEvents: 'auto' }}>
          <RecordLactateModal
            onClose={() => setShowRecord(false)}
            onSave={async (data) => { await handleSaveMeasurement(data); setShowRecord(false); }}
          />
        </div>,
        document.getElementById('app-modal-root') || document.body
      )}

      {/* Assign Lactate modal — rendered into portal so it covers bottom tab bar */}
      {assignTarget && ReactDOM.createPortal(
        <div style={{ position: 'fixed', inset: 0, zIndex: 9999, pointerEvents: 'auto' }}>
          <AssignLactateModal
            measurement={assignTarget}
            athleteId={integrationAthleteId || null}
            onClose={() => setAssignTarget(null)}
            onAssigned={() => { loadMeasurements(); load(); }}
            onOpenInForm={onOpenMeasurementInForm ? (activity) => {
              // Close the assign sheet and let the parent open
              // TrainingForm with this activity prefilled and the
              // measurement value stashed for post-save assignment.
              setAssignTarget(null);
              onOpenMeasurementInForm(assignTarget, activity);
            } : null}
          />
        </div>,
        document.getElementById('app-modal-root') || document.body
      )}
    </>
  );
}
