import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Activity, Heart } from 'lucide-react';
import {
  collectAppleHealthWellness,
  collectAppleHealthWorkouts,
  getAppleHealthDiagnostics,
  getAppleHealthPermissionStatus,
  isAppleHealthSupported,
  openAppleHealthSettings,
  requestAppleHealthAccess,
  requestWellnessAuthorizationOnly,
  wellnessPermissionHint,
} from '../../services/appleHealthCapacitor';
import { clearFormFitnessCache } from '../../utils/uiPrefs';
import { getAppleHealthPrefs, setAppleHealthPref } from '../../utils/appleHealthPrefs';
import {
  deleteAppleHealthWorkouts,
  disconnectAppleHealth,
  getAppleHealthStatus,
  getAppleHealthWellness,
  syncAppleHealth,
  syncAppleHealthWellness,
} from '../../services/api';
import AppleHealthWorkoutList from './AppleHealthWorkoutList';
import {
  DoneCheck,
  RowButton,
  SettingsRow,
  SettingsSection,
  ToggleRow,
} from './HealthSettingsRows';
import i18n, { useTranslation } from '../../i18n';
import Trans from '../../i18n/Trans';
import { getLocale } from '../../i18n/format';

/** English keeps the device's own date format, as before translations. */
const uiLocale = () => (i18n.language === 'en' ? undefined : getLocale());

function fmtSleep(mins) {
  if (mins == null || mins <= 0) return '—';
  const h = Math.floor(mins / 60);
  const m = Math.round(mins % 60);
  if (h === 0) return `${m}m`;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

export default function AppleHealthCard({ isMobile = false, onStatusChange }) {
  const { t } = useTranslation('settings');
  const supported = isAppleHealthSupported();
  const [available, setAvailable] = useState(false);
  const [unavailableReason, setUnavailableReason] = useState(null);
  const [connected, setConnected] = useState(false);
  const [busyKind, setBusyKind] = useState(null); // null | 'wellness' | 'sync'
  const [syncStep, setSyncStep] = useState(null);
  const [error, setError] = useState(null);
  const [status, setStatus] = useState(null);
  const [latest, setLatest] = useState(null);
  const [diagInfo, setDiagInfo] = useState(null);
  // Bumped whenever an import/removal changes what LaChart holds, so the
  // workout list re-reads its per-row states instead of going stale.
  const [listRefreshKey, setListRefreshKey] = useState(0);
  // Automation settings — per device, see utils/appleHealthPrefs.
  const [prefs, setPrefs] = useState(() => getAppleHealthPrefs());
  const setPref = (key, value) => {
    setAppleHealthPref(key, value);
    setPrefs((p) => ({ ...p, [key]: value }));
  };
  const syncAbortRef = useRef(false);
  const syncStepRef = useRef(null);
  const syncing = busyKind != null;

  const step = useCallback((label) => {
    syncStepRef.current = label;
    setSyncStep(label);
  }, []);

  useEffect(() => {
    if (!busyKind) return undefined;
    // Worst honest path: auth 9s + wellness read 30s + upload 60s (Render cold
    // start) + workouts leg 45s — the watchdog is a last resort above all that.
    const watchdog = setTimeout(() => {
      syncAbortRef.current = true;
      setBusyKind(null);
      setSyncStep(null);
      setError(syncStepRef.current
        ? t('appleHealth.syncTooLongAt', { step: syncStepRef.current })
        : t('appleHealth.syncTooLong'));
    }, 150000);
    return () => clearTimeout(watchdog);
  }, [busyKind, t]);

  const refresh = useCallback(async () => {
    if (!supported) return;
    try {
      const [diag, st, wellness] = await Promise.all([
        getAppleHealthDiagnostics(),
        getAppleHealthStatus().catch(() => null),
        getAppleHealthWellness({ days: 7 }).catch(() => ({ days: [] })),
      ]);
      setDiagInfo(diag);
      setAvailable(diag.available);
      setUnavailableReason(diag.available ? null : (diag.hint || diag.reason || t('appleHealth.notAvailable')));
      setConnected(Boolean(st?.connected));
      setStatus(st);
      const days = wellness?.days || [];
      setLatest(days.length ? days[days.length - 1] : null);
      onStatusChange?.(Boolean(st?.connected));
    } catch (e) {
      setAvailable(false);
      setUnavailableReason(e?.message || t('appleHealth.checkFailed'));
    }
  }, [supported, onStatusChange, t]);

  useEffect(() => {
    refresh();
    // Bridge + Health plugin can register a moment after the WebView paints.
    const t1 = setTimeout(refresh, 600);
    const t2 = setTimeout(refresh, 2000);
    let resumeSub;
    (async () => {
      try {
        const { App } = await import('@capacitor/app');
        resumeSub = await App.addListener('appStateChange', ({ isActive }) => {
          if (isActive) refresh();
        });
      } catch { /* web */ }
    })();
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      resumeSub?.remove?.();
    };
  }, [refresh]);

  const runSync = async () => {
    syncAbortRef.current = false;
    setBusyKind('sync');
    setSyncStep(null);
    setError(null);
    try {
      step(t('appleHealth.steps.checking'));
      if (!available) {
        const diag = await getAppleHealthDiagnostics();
        if (syncAbortRef.current) return;
        setDiagInfo(diag);
        setAvailable(diag.available);
        setUnavailableReason(diag.available ? null : (diag.hint || diag.reason || t('appleHealth.notAvailable')));
        if (!diag.available) {
          setError(diag.hint || t('appleHealth.pluginNotReady'));
          return;
        }
        if (diag.isSimulator) {
          setError(t('appleHealth.simulatorHint'));
        }
      } else if (diagInfo?.isSimulator) {
        setError(null);
      }

      step(t('appleHealth.steps.requesting'));
      // Warm up the backend (Render cold start) while the permission dialog is up,
      // so the wellness upload below doesn't eat the whole 60s axios timeout.
      getAppleHealthStatus().catch(() => {});
      const authResult = await Promise.race([
        requestAppleHealthAccess(),
        new Promise((resolve) => {
          setTimeout(() => resolve({
            granted: true,
            warning: t('appleHealth.permissionSlow'),
          }), 9000);
        }),
      ]);
      const authWarning = authResult?.warning;
      if (syncAbortRef.current) return;

      // Wellness first, uploaded immediately — connecting must not depend on the
      // (slower, optional) workout import succeeding.
      step(t('appleHealth.steps.readingWellness'));
      // 90 days = the server-side history cap; gives the trend charts a
      // meaningful window on first connect.
      const wellness = await collectAppleHealthWellness(90);
      if (syncAbortRef.current) return;

      step(t('appleHealth.steps.uploadingWellness'));
      await syncAppleHealthWellness({
        wellness,
        markConnected: true,
      });
      if (syncAbortRef.current) return;

      const permStatus = await getAppleHealthPermissionStatus();
      const permHint = wellnessPermissionHint(permStatus.types);

      // Workout leg is best-effort AND opt-in: skipped entirely unless the user
      // turned on automatic import (recovery data is the common case, and Apple's
      // workouts usually duplicate Strava/Garmin). Individual sessions can still
      // be imported by hand from the workout list below.
      let workoutImported = 0;
      let workoutsFound = 0;
      let workoutWarning = null;
      if (prefs.importWorkouts) {
        try {
          step(t('appleHealth.steps.readingWorkouts'));
          const since = new Date(Date.now() - 90 * 24 * 3600 * 1000).toISOString();
          const workouts = await Promise.race([
            collectAppleHealthWorkouts(since, { enrichHeartRate: false }),
            new Promise((_, reject) => setTimeout(() => reject(new Error('workout_read_slow')), 45000)),
          ]);
          if (syncAbortRef.current) return;
          workoutsFound = workouts.length;
          if (workouts.length > 0) {
            step(t('appleHealth.steps.uploadingWorkouts'));
            const res = await syncAppleHealth({ workouts });
            workoutImported = res?.imported ?? 0;
          }
        } catch {
          workoutWarning = t('appleHealth.workoutImportSkipped');
        }
      }

      await refresh();
      setListRefreshKey((k) => k + 1);
      try {
        window.dispatchEvent(new CustomEvent('appleHealth:synced', { detail: { imported: workoutImported, wellnessDays: wellness.length } }));
      } catch { /* ignore */ }

      const wCount = wellness.length;
      const msg = [
        wCount ? t('appleHealth.wellnessDays', { count: wCount }) : null,
        prefs.importWorkouts && workoutsFound ? t('appleHealth.workoutsCount', { count: workoutImported }) : null,
      ].filter(Boolean).join(', ');

      if (authWarning) {
        setError(authWarning);
      } else if (permHint && wCount === 0) {
        setError(permHint);
      } else if (!msg) {
        setError(
          permHint
            || t('appleHealth.noWellnessFound'),
        );
      } else if (workoutWarning) {
        setError(t('appleHealth.syncedWithNote', { summary: msg, note: workoutWarning }));
      } else if (permHint) {
        setError(t('appleHealth.syncedWithNote', { summary: msg, note: permHint }));
      }
    } catch (e) {
      setError(e?.response?.data?.error || e?.message || t('shared.syncFailed'));
    } finally {
      setSyncStep(null);
      setBusyKind(null);
      syncAbortRef.current = false;
    }
  };

  const cancelSync = () => {
    syncAbortRef.current = true;
    setBusyKind(null);
    setSyncStep(null);
    setError(t('appleHealth.cancelled'));
  };

  const runWellnessAuth = async () => {
    setBusyKind('wellness');
    step(t('appleHealth.steps.requestingWellness'));
    setError(null);
    try {
      const result = await Promise.race([
        requestWellnessAuthorizationOnly(),
        new Promise((resolve) => setTimeout(() => resolve({ timedOut: true }), 12000)),
      ]);
      const types = result?.requestedTypes || result?.readAuthorized || [];
      if (result?.timedOut) {
        setError(
          t('appleHealth.permissionTimedOut'),
        );
      } else if (types.length > 0) {
        setError(
          t('appleHealth.wellnessRegistered'),
        );
      } else {
        setError(t('appleHealth.wellnessRegisterFailed'));
      }
    } catch (e) {
      setError(e?.message || t('appleHealth.wellnessPermissionFailed'));
    } finally {
      setSyncStep(null);
      setBusyKind(null);
    }
  };

  const handleRemoveWorkouts = async () => {
    if (!window.confirm(t('appleHealth.confirmRemoveWorkouts'))) return;
    setBusyKind('sync');
    setError(null);
    try {
      const result = await deleteAppleHealthWorkouts();
      setError(t('appleHealth.removedWorkouts', { count: result?.deleted ?? 0 }));
      // The calendar / Form & Fitness caches still hold the deleted workouts —
      // purge them and reload so every chart recomputes from the server.
      try {
        clearFormFitnessCache();
        const stale = [];
        for (let i = 0; i < localStorage.length; i += 1) {
          const k = localStorage.key(i);
          if (k && (k.startsWith('calendarData_') || k.startsWith('weeklyCalendar'))) stale.push(k);
        }
        stale.forEach((k) => localStorage.removeItem(k));
      } catch { /* ignore */ }
      setTimeout(() => { try { window.location.reload(); } catch { /* ignore */ } }, 800);
    } catch (e) {
      setError(e?.response?.data?.error || e?.message || t('appleHealth.removeFailed'));
      setBusyKind(null);
    }
  };

  const handleDisconnect = async () => {
    if (!window.confirm(t('appleHealth.confirmDisconnect'))) return;
    setBusyKind('sync');
    try {
      await disconnectAppleHealth();
      setConnected(false);
      setLatest(null);
      setStatus(null);
      setListRefreshKey((k) => k + 1);
      onStatusChange?.(false);
    } catch (e) {
      setError(e?.response?.data?.error || e?.message || t('appleHealth.disconnectFailed'));
    } finally {
      setBusyKind(null);
    }
  };

  if (!supported) {
    return (
      <div className={`bg-white ${isMobile ? 'rounded-md' : 'rounded-lg'} border border-gray-200 ${isMobile ? 'p-2.5' : 'p-6'}`}>
        <div className={`flex items-center justify-between ${isMobile ? 'mb-2' : 'mb-4'}`}>
          <div className="flex items-center gap-2">
            <div className={`flex items-center justify-center ${isMobile ? 'w-6 h-6' : 'w-8 h-8'} bg-rose-50 rounded-lg`}>
              <Heart className={`${isMobile ? 'w-3.5 h-3.5' : 'w-4 h-4'} text-rose-500`} />
            </div>
            <h4 className={`${isMobile ? 'text-xs' : 'text-lg'} font-semibold`}>Apple Health</h4>
          </div>
          <span className={`${isMobile ? 'text-[10px]' : 'text-sm'} font-medium text-gray-400`}>{t('appleHealth.iosOnly')}</span>
        </div>
        <p className={`${isMobile ? 'text-[9px]' : 'text-sm'} text-gray-600`}>
          {t('appleHealth.iosOnlyBody')}
        </p>
      </div>
    );
  }

  const hasWellness = Boolean(latest) || (status?.wellnessCount ?? 0) > 0;

  return (
    <div className={`md:col-span-2 bg-gray-50 ${isMobile ? 'rounded-md p-2.5' : 'rounded-lg p-4'} border border-gray-200`}>
      <div className={`flex items-center justify-between ${isMobile ? 'mb-2' : 'mb-4'}`}>
        <div className="flex items-center gap-2">
          <div className={`flex items-center justify-center ${isMobile ? 'w-6 h-6' : 'w-8 h-8'} bg-rose-50 rounded-lg`}>
            <Heart className={`${isMobile ? 'w-3.5 h-3.5' : 'w-4 h-4'} text-rose-500`} />
          </div>
          <h4 className={`${isMobile ? 'text-xs' : 'text-lg'} font-semibold`}>Apple Health</h4>
        </div>
        <span className={`${isMobile ? 'text-[10px]' : 'text-sm'} font-medium ${connected ? 'text-green-600' : available ? 'text-gray-500' : 'text-amber-600'}`}>
          {connected ? t('common:status.connected') : available ? t('common:status.notConnected') : t('shared.checking')}
        </span>
      </div>

      {!connected && (
        <p className={`${isMobile ? 'text-[9px] mb-2' : 'text-xs mb-3'} text-blue-900 bg-blue-50 border border-blue-200 rounded-lg px-2 py-1.5`}>
          <Trans i18nKey="settings:appleHealth.intro" components={{ b: <strong /> }} />
        </p>
      )}

      {!available && unavailableReason && (
        <p className={`${isMobile ? 'text-[9px] mb-2' : 'text-xs mb-3'} text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1.5`}>
          {unavailableReason}
        </p>
      )}

      {diagInfo?.isSimulator && available && (
        <p className={`${isMobile ? 'text-[9px] mb-2' : 'text-xs mb-3'} text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1.5`}>
          {t('appleHealth.simulatorLimited')}
        </p>
      )}

      <div className={isMobile ? 'space-y-2.5' : 'space-y-4'}>
        <SettingsSection title={t('appleHealth.permissionStatus')} isMobile={isMobile}>
          <SettingsRow
            isMobile={isMobile}
            icon={<Heart className={`${isMobile ? 'w-4 h-4' : 'w-5 h-5'} text-rose-500`} />}
            title={t('appleHealth.health')}
            subtitle={connected ? t('appleHealth.healthConnected') : t('appleHealth.healthNotConnected')}
            trailing={connected ? <DoneCheck isMobile={isMobile} label={t('common:status.connected')} /> : (
              <RowButton isMobile={isMobile} onClick={runSync} disabled={syncing}>
                {busyKind === 'sync' ? t('appleHealth.connecting') : t('common:actions.connect')}
              </RowButton>
            )}
          />
          <SettingsRow
            isMobile={isMobile}
            icon={<Activity className={`${isMobile ? 'w-4 h-4' : 'w-5 h-5'} text-gray-700`} />}
            title={t('appleHealth.recoveryData')}
            subtitle={hasWellness
              ? t('appleHealth.recoveryReading')
              : t('appleHealth.recoveryAllow')}
            trailing={hasWellness ? <DoneCheck isMobile={isMobile} label={t('appleHealth.allowed')} /> : (
              <RowButton isMobile={isMobile} variant="ghost" onClick={runWellnessAuth} disabled={syncing}>
                {busyKind === 'wellness' ? t('appleHealth.working') : t('appleHealth.enable')}
              </RowButton>
            )}
          />
        </SettingsSection>

        <SettingsSection title={t('appleHealth.automation')} isMobile={isMobile}>
          <ToggleRow
            isMobile={isMobile}
            title={t('appleHealth.autoImport.title')}
            subtitle={t('appleHealth.autoImport.subtitle')}
            checked={prefs.importWorkouts}
            disabled={syncing}
            onChange={(v) => setPref('importWorkouts', v)}
          />
          <ToggleRow
            isMobile={isMobile}
            title={t('appleHealth.syncRecovery.title')}
            subtitle={t('appleHealth.syncRecovery.subtitle')}
            checked={prefs.syncWellness}
            disabled={syncing}
            onChange={(v) => setPref('syncWellness', v)}
          />
          <ToggleRow
            isMobile={isMobile}
            title={t('appleHealth.notifyNew.title')}
            subtitle={t('appleHealth.notifyNew.subtitle')}
            checked={prefs.notifyImports}
            disabled={syncing}
            onChange={(v) => setPref('notifyImports', v)}
          />
        </SettingsSection>

        {latest && (
          <SettingsSection title={t('appleHealth.latestRecovery')} isMobile={isMobile}>
            <div className={`grid grid-cols-3 ${isMobile ? 'py-2' : 'py-3'} text-center divide-x divide-gray-100`}>
              <div>
                <div className={`${isMobile ? 'text-[8px]' : 'text-xs'} text-gray-500`}>{t('common:metrics.restingHr')}</div>
                <div className={`${isMobile ? 'text-sm' : 'text-base'} font-bold text-gray-900`}>
                  {latest.restingHeartRate != null ? `${latest.restingHeartRate}` : '—'}
                  {latest.restingHeartRate != null && <span className="text-[10px] font-normal text-gray-500"> bpm</span>}
                </div>
              </div>
              <div>
                <div className={`${isMobile ? 'text-[8px]' : 'text-xs'} text-gray-500`}>{t('common:metrics.sleep')}</div>
                <div className={`${isMobile ? 'text-sm' : 'text-base'} font-bold text-gray-900`}>{fmtSleep(latest.sleepMinutes)}</div>
              </div>
              <div>
                <div className={`${isMobile ? 'text-[8px]' : 'text-xs'} text-gray-500`}>{t('common:metrics.hrv')}</div>
                <div className={`${isMobile ? 'text-sm' : 'text-base'} font-bold text-gray-900`}>
                  {latest.hrvMs != null ? `${latest.hrvMs}` : '—'}
                  {latest.hrvMs != null && <span className="text-[10px] font-normal text-gray-500"> ms</span>}
                </div>
              </div>
            </div>
          </SettingsSection>
        )}

        <AppleHealthWorkoutList
          isMobile={isMobile}
          refreshKey={listRefreshKey}
          onImported={() => refresh()}
        />
      </div>

      {status?.lastWellnessSync && (
        <p className={`${isMobile ? 'text-[9px] mt-2' : 'text-xs mt-3'} text-gray-400`}>
          {status.workoutCount > 0
            ? t('appleHealth.lastSyncWithWorkouts', { date: new Date(status.lastWellnessSync).toLocaleString(uiLocale()), count: status.workoutCount })
            : t('appleHealth.lastSync', { date: new Date(status.lastWellnessSync).toLocaleString(uiLocale()) })}
        </p>
      )}

      {diagInfo && !available && process.env.NODE_ENV === 'development' && (
        <pre className={`${isMobile ? 'text-[8px] mt-2' : 'text-[10px] mt-3'} text-gray-500 bg-white border border-gray-100 rounded-lg p-2 overflow-x-auto whitespace-pre-wrap`}>
          {JSON.stringify(diagInfo, null, 2)}
        </pre>
      )}

      {syncStep && (
        <p className={`${isMobile ? 'text-[9px] mt-2' : 'text-xs mt-3'} text-primary font-medium`}>{syncStep}</p>
      )}

      {error && (
        <p className={`${isMobile ? 'text-[9px] mt-2' : 'text-xs mt-3'} text-red-600`}>{error}</p>
      )}

      <div className={`flex flex-wrap gap-2 ${isMobile ? 'mt-2' : 'mt-4'}`}>
        <button
          type="button"
          disabled={syncing}
          onClick={runSync}
          className={`${isMobile ? 'px-2.5 py-1.5 text-[10px] flex-1' : 'px-3 py-2 text-sm'} rounded-lg font-semibold bg-primary text-white hover:bg-primary-dark disabled:opacity-50`}
        >
          {busyKind === 'sync' ? (syncStep || t('appleHealth.syncing')) : connected ? t('appleHealth.syncNow') : t('appleHealth.connectAndSync')}
        </button>
        {syncing && (
          <button
            type="button"
            onClick={cancelSync}
            className={`${isMobile ? 'px-2.5 py-1.5 text-[10px]' : 'px-3 py-2 text-sm'} rounded-lg border border-gray-200 bg-white text-gray-600 hover:bg-gray-50`}
          >
            {t('common:actions.cancel')}
          </button>
        )}
        {!available && !syncing && (
          <button
            type="button"
            onClick={() => refresh()}
            className={`${isMobile ? 'px-2.5 py-1.5 text-[10px]' : 'px-3 py-2 text-sm'} rounded-lg border border-gray-200 bg-white text-gray-600 hover:bg-gray-50`}
          >
            {t('appleHealth.retry')}
          </button>
        )}
        <button
          type="button"
          disabled={syncing}
          onClick={() => openAppleHealthSettings()}
          className={`${isMobile ? 'px-2.5 py-1.5 text-[10px]' : 'px-3 py-2 text-sm'} rounded-lg border border-gray-200 bg-white text-gray-600 hover:bg-gray-50`}
        >
          {t('appleHealth.openHealth')}
        </button>
        {connected && (
          <>
            <button
              type="button"
              disabled={syncing}
              onClick={handleRemoveWorkouts}
              className={`${isMobile ? 'px-2.5 py-1.5 text-[10px]' : 'px-3 py-2 text-sm'} rounded-lg border border-gray-200 bg-white text-gray-600 hover:bg-gray-50`}
              title={t('appleHealth.removeImportedTitle')}
            >
              {t('appleHealth.removeImported')}
            </button>
            <button
              type="button"
              disabled={syncing}
              onClick={handleDisconnect}
              className={`${isMobile ? 'px-2.5 py-1.5 text-[10px]' : 'px-3 py-2 text-sm'} rounded-lg border border-red-200 bg-white text-red-600 hover:bg-red-50`}
            >
              {t('common:actions.disconnect')}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
