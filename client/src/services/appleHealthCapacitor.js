/**
 * Apple Health (HealthKit) — iOS native shell only.
 * Uses in-app LaChartHealthPlugin (Capacitor 6). Falls back to @capgo/capacitor-health if present.
 */
import { Capacitor, registerPlugin } from '@capacitor/core';
import { getFixedT } from '../i18n';
import tc from '../i18n/content';

import { saveLocalEnergy } from './wellnessData';

const tr = getFixedT('settings');

export const LaChartHealth = registerPlugin('LaChartHealth');

export const APPLE_HEALTH_READ_TYPES = [
  'restingHeartRate',
  'sleep',
  'heartRateVariability',
  'respiratoryRate',
  'workouts',
  'heartRate',
  'activeEnergyBurned',
  'basalEnergyBurned',
];

/** Energy types added after launch — asked for once on their own (see appleHealthAutoSync). */
export const ENERGY_PERMISSION_IDS = ['activeEnergyBurned', 'basalEnergyBurned'];

/** One prompt for the energy types; iOS shows nothing for types already answered. */
export async function requestEnergyAuthorization() {
  if (!isAppleHealthSupported()) return { ok: false, reason: 'not_ios' };
  const { plugin: Health } = await getHealth();
  const result = await withTimeout(
    Health.requestAuthorization({ read: ENERGY_PERMISSION_IDS, write: [] }),
    12000,
    'Energy permission',
  );
  return { ok: true, ...result };
}

export function isAppleHealthSupported() {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'ios';
}

/** Reject if a native HealthKit call hangs (common on Simulator when the auth sheet is missed). */
function withTimeout(promise, ms, label = 'HealthKit') {
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      setTimeout(() => reject(new Error(tr('appleHealth.timedOut', { label, s: Math.round(ms / 1000) }))), ms);
    }),
  ]);
}

/** Capacitor bridge can register plugins slightly after the WebView loads. */
async function waitForBridge(maxMs = 3500) {
  const start = Date.now();
  while (Date.now() - start < maxMs) {
    if (Capacitor.isPluginAvailable('LaChartHealth') || Capacitor.isPluginAvailable('Health')) {
      return true;
    }
    await new Promise((r) => setTimeout(r, 120));
  }
  return false;
}

/** On iOS we ship LaChartHealthPlugin in-app — never route auth through Capgo (can hang). */
function iosHealthPlugin() {
  return LaChartHealth;
}

/**
 * Resolve the native Health plugin. Probes LaChartHealth with a real call — more
 * reliable than Capacitor.isPluginAvailable() right after mount.
 */
async function resolveHealthPlugin() {
  if (Capacitor.getPlatform() === 'ios') {
    try {
      const v = await Promise.race([
        LaChartHealth.getPluginVersion(),
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 5000)),
      ]);
      if (v?.version && v.version !== 'web') {
        return { plugin: LaChartHealth, name: 'LaChartHealth', version: v.version };
      }
    } catch {
      /* getPluginVersion slow — still use in-app plugin on device */
    }
    return { plugin: LaChartHealth, name: 'LaChartHealth', version: 'ios-native' };
  }

  try {
    const v = await Promise.race([
      LaChartHealth.getPluginVersion(),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 2500)),
    ]);
    if (v?.version && v.version !== 'web') {
      return { plugin: LaChartHealth, name: 'LaChartHealth', version: v.version };
    }
  } catch {
    /* LaChartHealth not responding yet */
  }

  if (Capacitor.isPluginAvailable('Health')) {
    try {
      const { Health } = await import('@capgo/capacitor-health');
      const v = await withTimeout(Health.getPluginVersion?.() ?? Promise.resolve({}), 3000, 'Health plugin');
      if (v?.version && v.version !== 'web') {
        return { plugin: Health, name: 'Health', version: v.version };
      }
    } catch {
      /* capgo fallback unavailable */
    }
  }

  return { plugin: null, name: 'none', version: null };
}

/**
 * IMPORTANT: never resolve an async function with a raw Capacitor plugin proxy.
 * The proxy is a thenable — `proxy.then` is a generated method wrapper — so the
 * promise-resolution procedure calls proxy.then(resolve, reject), the native
 * "then" method doesn't exist, resolve/reject are never invoked, and the
 * caller's `await` hangs forever. Always wrap the proxy in an object.
 */
async function getHealth() {
  if (Capacitor.getPlatform() === 'ios') {
    return { plugin: iosHealthPlugin() };
  }
  const resolved = await resolveHealthPlugin();
  if (resolved.plugin) return { plugin: resolved.plugin };
  if (Capacitor.isPluginAvailable('LaChartHealth')) return { plugin: LaChartHealth };
  const { Health } = await import('@capgo/capacitor-health');
  return { plugin: Health };
}

function unavailableUserHint({ platform, pluginVersion, reason, isSimulator, pluginName }) {
  if (isSimulator) {
    return tc('Apple Health is limited in the iOS Simulator. Use a physical iPhone for full sync (Xcode → Run on device).');
  }
  if (!pluginName || pluginName === 'none') {
    return 'Health plugin did not load. In terminal: cd client && npm run cap:sync:ios — then Xcode Product → Clean Build Folder → Run on iPhone.';
  }
  if (platform === 'web' || pluginVersion === 'web') {
    return 'Health plugin did not load in this build. Rebuild from Xcode on a physical iPhone (not an older TestFlight build).';
  }
  if (reason) return reason;
  return tc('Apple Health is not available on this device.');
}

export async function detectAppleHealthSimulator() {
  try {
    const { Device } = await import('@capacitor/device');
    const info = await Device.getInfo();
    return Boolean(info?.isVirtual);
  } catch {
    return false;
  }
}

/**
 * @returns {Promise<{ available: boolean, reason?: string, platform?: string, pluginLoaded?: boolean, pluginVersion?: string, pluginName?: string, hint?: string, isSimulator?: boolean }>}
 */
export async function getAppleHealthDiagnostics() {
  if (!isAppleHealthSupported()) {
    return {
      available: false,
      reason: 'not_ios',
      platform: 'unsupported',
      pluginLoaded: false,
      pluginVersion: null,
      pluginName: 'none',
      isSimulator: false,
      hint: tc('Open the LaChart iOS app on an iPhone.'),
    };
  }

  const isSimulator = await detectAppleHealthSimulator();
  await waitForBridge();

  const resolved = await resolveHealthPlugin();
  const pluginName = resolved.name;
  const pluginVersion = resolved.version;

  if (!resolved.plugin) {
    return {
      available: false,
      reason: 'plugin_not_loaded',
      platform: 'ios',
      pluginLoaded: false,
      pluginVersion: null,
      pluginName: 'none',
      isSimulator,
      hint: unavailableUserHint({ platform: 'ios', pluginVersion: null, isSimulator, pluginName: 'none' }),
    };
  }

  try {
    const Health = resolved.plugin;
    const result = await Health.isAvailable();
    const platform = result?.platform || 'ios';
    const nativeAvailable = Boolean(result?.available);
    // Our in-app plugin is always valid on iOS when it responds to getPluginVersion.
    const pluginLoaded = pluginName === 'LaChartHealth'
      || (pluginName === 'Health' && platform === 'ios' && pluginVersion !== 'web');
    const available = nativeAvailable && pluginLoaded;

    return {
      available,
      reason: !nativeAvailable ? (result?.reason || 'unavailable') : (!pluginLoaded ? 'plugin_not_loaded' : null),
      platform,
      pluginLoaded,
      pluginVersion,
      pluginName,
      isSimulator,
      hint: available
        ? (isSimulator ? unavailableUserHint({ isSimulator: true }) : null)
        : unavailableUserHint({ platform, pluginVersion, reason: result?.reason, isSimulator, pluginName }),
    };
  } catch (e) {
    return {
      available: false,
      reason: e?.message || 'plugin_error',
      platform: 'error',
      pluginLoaded: false,
      pluginVersion,
      pluginName,
      isSimulator,
      hint: unavailableUserHint({ platform: 'error', reason: e?.message, isSimulator, pluginName }),
    };
  }
}

export async function checkAppleHealthAvailable() {
  const { available } = await getAppleHealthDiagnostics();
  return available;
}

/** Wellness-only — registers Sleep / Resting HR / HRV in Health → Apps → LaChart (iPhone). */
export async function requestWellnessAuthorizationOnly() {
  if (!isAppleHealthSupported()) {
    return { ok: false, reason: 'not_ios' };
  }
  const Health = iosHealthPlugin();
  if (typeof Health.requestWellnessAuthorization === 'function') {
    const result = await withTimeout(
      Health.requestWellnessAuthorization(),
      10000,
      'Wellness permission',
    );
    return { ok: true, ...result };
  }
  const result = await withTimeout(
    Health.requestAuthorization({ read: WELLNESS_PERMISSION_IDS, write: [] }),
    10000,
    'Wellness permission',
  );
  return { ok: true, ...result };
}

export async function requestAppleHealthAccess() {
  if (!isAppleHealthSupported()) {
    return { granted: false, reason: 'not_ios' };
  }
  const { plugin: Health } = await getHealth();
  let authWarning = null;

  try {
    await withTimeout(Health.isAvailable(), 5000, 'Health availability');
  } catch {
    // On device, continue even if availability probe is slow.
  }

  // Single authorization request — wellness + workouts together (Swift merges types).
  try {
    const result = await withTimeout(
      Health.requestAuthorization({
        read: APPLE_HEALTH_READ_TYPES,
        write: [],
      }),
      12000,
      'Health permission',
    );
    if (result?.timedOut) {
      authWarning = tc('Permission dialog timed out. Open Health → Profile → Apps → LaChart and enable Resting Heart Rate, Sleep and HRV (below workout types).');
    }
  } catch (e) {
    authWarning = e?.message || tc('Permission request incomplete — trying to read available data anyway.');
  }

  return { granted: true, warning: authWarning };
}

/** Which wellness types iOS has been asked about (not whether read succeeded). */
export async function getAppleHealthPermissionStatus() {
  if (!isAppleHealthSupported()) return { types: [] };
  try {
    const { plugin: Health } = await getHealth();
    if (!Health.getAuthorizationStatus) return { types: [] };
    const result = await withTimeout(Health.getAuthorizationStatus(), 5000, 'Permission status');
    return { types: result?.types || [] };
  } catch {
    return { types: [] };
  }
}

export const WELLNESS_PERMISSION_IDS = ['restingHeartRate', 'sleep', 'heartRateVariability'];

export function wellnessPermissionHint(types = []) {
  const byId = Object.fromEntries((types || []).map((t) => [t.id, t.status]));
  const missing = WELLNESS_PERMISSION_IDS.filter((id) => byId[id] === 'notDetermined' || byId[id] === 'denied');
  if (missing.length === 0) return null;
  const labels = {
    restingHeartRate: tc('Resting Heart Rate'),
    sleep: tc('Sleep'),
    heartRateVariability: tc('Heart Rate Variability'),
  };
  const names = missing.map((id) => labels[id] || id).join(', ');
  return tr('appleHealth.turnOn', { names });
}

function dateKeyFromIso(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export async function collectAppleHealthWellness(days = 14) {
  if (!isAppleHealthSupported()) return [];

  const { plugin: Health } = await getHealth();
  const end = new Date();
  const start = new Date(end);
  start.setDate(start.getDate() - days);
  const startIso = start.toISOString();
  const endIso = end.toISOString();

  const query = (dataType) => withTimeout(
    Health.queryAggregated({
      dataType,
      startDate: startIso,
      endDate: endIso,
      bucket: 'day',
      aggregation: dataType === 'sleep' ? 'sum' : 'average',
    }),
    30000,
    `Read ${dataType}`,
  ).catch(() => ({ samples: [] }));

  const sumQuery = (dataType) => withTimeout(
    Health.queryAggregated({ dataType, startDate: startIso, endDate: endIso, bucket: 'day', aggregation: 'sum' }),
    30000,
    `Read ${dataType}`,
  ).catch(() => ({ samples: [] }));

  const [rhrRes, sleepRes, hrvRes, minHrRes, activeRes, basalRes] = await Promise.all([
    query('restingHeartRate'),
    query('sleep'),
    query('heartRateVariability'),
    // Overnight low — the daily heart-rate minimum (Apple Vitals' "sleeping" HR).
    withTimeout(
      Health.queryAggregated({
        dataType: 'heartRate',
        startDate: startIso,
        endDate: endIso,
        bucket: 'day',
        aggregation: 'min',
      }),
      30000,
      'Read heartRate min',
    ).catch(() => ({ samples: [] })),
    sumQuery('activeEnergyBurned'),
    sumQuery('basalEnergyBurned'),
  ]);

  const byDate = new Map();

  const touch = (iso, patch) => {
    const key = dateKeyFromIso(iso);
    if (!key) return;
    const row = byDate.get(key) || { date: key };
    Object.assign(row, patch);
    byDate.set(key, row);
  };

  for (const s of rhrRes?.samples || []) {
    if (s.value > 0) touch(s.startDate, { restingHeartRate: Math.round(s.value) });
  }
  for (const s of sleepRes?.samples || []) {
    if (s.value > 0) {
      const mins = s.unit === 'second' || s.unit === 's'
        ? Math.round(s.value / 60)
        : Math.round(s.value);
      const patch = { sleepMinutes: mins };
      // Per-stage minutes from the native aggregator (core/deep/rem/awake).
      if (s.stages && typeof s.stages === 'object') {
        patch.sleepStages = {
          coreMin: Math.round(Number(s.stages.core) || 0),
          deepMin: Math.round(Number(s.stages.deep) || 0),
          remMin: Math.round(Number(s.stages.rem) || 0),
          awakeMin: Math.round(Number(s.stages.awake) || 0),
          unspecifiedMin: Math.round(Number(s.stages.unspecified) || 0),
        };
      }
      // Time-ordered hypnogram segments ({ t: stage, s: startMs, e: endMs }).
      if (Array.isArray(s.segments) && s.segments.length > 0) {
        patch.sleepSegments = s.segments
          .filter((seg) => seg && seg.e > seg.s)
          .map((seg) => ({ stage: String(seg.t), start: Number(seg.s), end: Number(seg.e) }));
      }
      touch(s.startDate, patch);
    }
  }
  for (const s of hrvRes?.samples || []) {
    if (s.value > 0) touch(s.startDate, { hrvMs: Math.round(s.value * 10) / 10 });
  }
  for (const s of minHrRes?.samples || []) {
    // Sanity band: a daily HR minimum outside 25–120 bpm is sensor noise.
    if (s.value >= 25 && s.value <= 120) touch(s.startDate, { sleepingHeartRate: Math.round(s.value) });
  }
  // Energy, kcal per calendar day. Sanity caps drop a broken source, not a big day.
  for (const s of activeRes?.samples || []) {
    if (s.value > 0 && s.value < 20000) touch(s.startDate, { activeKcal: Math.round(s.value) });
  }
  for (const s of basalRes?.samples || []) {
    if (s.value > 0 && s.value < 10000) touch(s.startDate, { basalKcal: Math.round(s.value) });
  }

  const rows = Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
  saveLocalEnergy(rows);
  return rows;
}

const WORKOUT_TYPE_MAP = {
  running: 'Running',
  run: 'Running',
  cycling: 'Cycling',
  bike: 'Cycling',
  swimming: 'Swimming',
  swim: 'Swimming',
  walking: 'Walking',
  walk: 'Walking',
  hiking: 'Hiking',
  rowing: 'Rowing',
  elliptical: 'Elliptical',
  stairClimbing: 'StairClimbing',
  crossTraining: 'CrossTraining',
};

async function avgHeartRateForWindow(Health, startIso, endIso) {
  if (!startIso || !endIso) return null;
  try {
    const { samples = [] } = await Health.queryAggregated({
      dataType: 'heartRate',
      startDate: startIso,
      endDate: endIso,
      bucket: 'hour',
      aggregation: 'average',
    });
    const vals = samples.map((s) => Number(s.value)).filter((v) => v > 0);
    if (vals.length === 0) return null;
    return Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
  } catch {
    return null;
  }
}

export async function collectAppleHealthWorkouts(sinceIso, opts = {}) {
  if (!isAppleHealthSupported()) return [];
  const { enrichHeartRate = false, enrichLimit = 25 } = opts;

  const { plugin: Health } = await getHealth();
  const { workouts = [] } = await withTimeout(
    Health.queryWorkouts({
      startDate: sinceIso,
      endDate: new Date().toISOString(),
      limit: 300,
      ascending: false,
    }),
    60000,
    'Read workouts',
  );

  const mapped = workouts.map((w) => {
    const rawType = String(w.workoutType || 'other').toLowerCase();
    const type = WORKOUT_TYPE_MAP[rawType] || 'Other';
    const start = w.startDate;
    const end = w.endDate || start;
    const durationSeconds = Number(w.duration) || Math.max(0, Math.round((new Date(end) - new Date(start)) / 1000));

    return {
      id: w.platformId || `${start}-${type}`,
      type,
      startDate: start,
      endDate: end,
      durationSeconds,
      distanceMeters: Math.round(Number(w.totalDistance) || 0),
      calories: Math.round(Number(w.totalEnergyBurned) || 0),
      avgHeartRate: null,
      sourceName: w.sourceName || 'Apple Health',
    };
  });

  if (enrichHeartRate && mapped.length > 0) {
    const toEnrich = mapped.slice(0, enrichLimit);
    // Sequential — parallel HR queries easily freeze the Simulator / block the UI thread.
    for (const m of toEnrich) {
      m.avgHeartRate = await avgHeartRateForWindow(Health, m.startDate, m.endDate);
    }
  }

  return mapped;
}

export async function openAppleHealthSettings() {
  if (!isAppleHealthSupported()) return;
  try {
    const { App } = await import('@capacitor/app');
    await App.openUrl({ url: 'x-apple-health://' });
  } catch {
    try {
      const { App } = await import('@capacitor/app');
      await App.openUrl({ url: 'app-settings:' });
    } catch { /* ignore */ }
  }
}
