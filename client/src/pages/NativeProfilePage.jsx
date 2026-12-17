import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';

import {
  SportTile, LacValueChip, ThresholdChip, KpiTile, GlassCard, SectionTitle,
  normSport, SPORT_TINT, NativeSkeletonRows,
} from '../components/native/shared/Tiles';
import api, { getTestingsByAthleteId, updateUserProfile, updateAthleteProfile, fetchStravaStatus, fetchGarminStatus, fetchWatchStatus } from '../services/api';
import { useAthleteSelection } from '../context/AthleteSelectionContext';
import {
  NATIVE_DASHBOARD_KEYFRAMES, cardEntry,
} from '../components/NativeDashboard/animations';
import EditProfileModal from '../components/Profile/EditProfileModal';
import { useNotification } from '../context/NotificationContext';
import { calculateZonesFromTest } from '../components/Testing-page/zoneCalculator';
import {
  extractLactateThresholds,
  formatThresholdIntensity,
  isPaceLactateSport,
} from '../utils/extractLactateThresholds';
import { formatZonesPaceForUser } from '../utils/unitsConverter';
import { formatProfileFullName } from '../utils/profileName';
import { ltZoneBounds, zonesFromBounds } from '../utils/trainingZoneBounds';
import { paceToViewer, viewerPaceSuffix } from '../utils/viewerUnits';
import { maybePromptAthleteZonesSetup, requestTrainingZonesModal, ATHLETE_PROFILE_UPDATED_EVENT } from '../utils/trainingZonesSetup';
import { saveUserToStorage } from '../utils/userStorage';
import { useTranslation, getLanguage } from '../i18n';
import Trans from '../i18n/Trans';
import { getLocale } from '../i18n/format';

// These dates used the device's own locale; English keeps doing so.
const deviceOrAppLocale = () => (getLanguage() === 'en' ? undefined : getLocale());

const KNOWN_ROLES = ['athlete', 'coach', 'admin', 'tester', 'testing'];
const LAB_TEST_TITLE_KEYS = { bike: 'native.labTests.bike', run: 'native.labTests.run', swim: 'native.labTests.swim' };

// ─── helpers ──────────────────────────────────────────────────────────────────

function isPaceSport(s) { return isPaceLactateSport(s); }

const extractThresholds = extractLactateThresholds;


// ─── component ────────────────────────────────────────────────────────────────

/**
 * Where the numbers on this page come from.
 *
 * The profile shows thresholds, zones and tests; every one of them is built
 * from sessions that arrive through Garmin or Strava. When that link breaks the
 * page keeps showing the same numbers, quietly going stale, and the only place
 * that said so was Settings → Integrations, which nobody opens unless they
 * already suspect something. The reconnect state the server now records is
 * therefore surfaced here, next to the numbers it affects.
 */
function ConnectedAccountsCard({ hidden = false }) {
  const { t } = useTranslation('profile');
  const navigate = useNavigate();
  const [state, setState] = useState({ loading: true, strava: null, garmin: null, polar: null, coros: null });

  useEffect(() => {
    if (hidden) return undefined;
    let cancelled = false;
    Promise.all([
      fetchStravaStatus().catch(() => null),
      fetchGarminStatus().catch(() => null),
      fetchWatchStatus('polar').catch(() => null),
      fetchWatchStatus('coros').catch(() => null),
    ]).then(([strava, garmin, polar, coros]) => {
      if (!cancelled) setState({ loading: false, strava, garmin, polar, coros });
    });
    return () => { cancelled = true; };
  }, [hidden]);

  if (hidden) return null;

  const rows = [
    { key: 'garmin', label: 'Garmin', status: state.garmin },
    { key: 'strava', label: 'Strava', status: state.strava },
    { key: 'polar', label: 'Polar', status: state.polar },
    { key: 'coros', label: 'COROS', status: state.coros },
  ];
  // Nothing connected and nothing broken: the card would be four words of
  // "Not connected", which is noise on a page about training numbers.
  const anything = rows.some((r) => r.status?.connected || r.status?.needsReconnect);
  if (!state.loading && !anything) return null;

  const fmtWhen = (iso) => {
    if (!iso) return null;
    const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
    if (!Number.isFinite(days)) return null;
    if (days <= 0) return t('accounts.lastSyncToday');
    if (days === 1) return t('accounts.lastSyncYesterday');
    if (days < 30) return t('accounts.lastSyncDaysAgo', { count: days });
    return t('accounts.lastSyncOn', { date: new Date(iso).toLocaleDateString(deviceOrAppLocale()) });
  };

  return (
    <GlassCard>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 9 }}>
        <SectionTitle>{t('accounts.title')}</SectionTitle>
        <button onClick={() => navigate('/settings?tab=integrations')} style={styles.linkBtn}>
          {t('accounts.manage')}
        </button>
      </div>

      {state.loading ? (
        <NativeSkeletonRows rows={2} />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {rows.map(({ key, label, status }) => {
            if (!status?.connected && !status?.needsReconnect) return null;
            const broken = !!status?.needsReconnect;
            const last = fmtWhen(status?.lastSyncDate);
            return (
              <div key={key} style={{
                display: 'flex', alignItems: 'center', gap: 9,
                padding: '8px 10px', borderRadius: 11,
                background: broken ? 'rgba(224,83,71,.07)' : 'rgba(var(--lc-glass-rgb),.45)',
                border: `1px solid ${broken ? 'rgba(224,83,71,.28)' : 'rgba(var(--lc-brand-rgb),.14)'}`,
              }}>
                <span style={{
                  width: 8, height: 8, borderRadius: '50%', flexShrink: 0,
                  background: broken ? '#E05347' : '#4BA87D',
                }} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--lc-ink)' }}>{label}</div>
                  <div style={{ fontSize: 10.5, color: broken ? '#B4322A' : 'var(--lc-text-500)', marginTop: 1 }}>
                    {broken
                      ? t('accounts.notSyncing')
                      : last ? last : t('common:status.connected')}
                  </div>
                </div>
                {broken && (
                  <button
                    onClick={() => navigate('/settings?tab=integrations')}
                    style={{
                      padding: '4px 10px', borderRadius: 9999, border: 'none',
                      background: '#E05347', color: '#fff',
                      fontSize: 10.5, fontWeight: 800, flexShrink: 0,
                    }}
                  >
                    {t('accounts.fix')}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </GlassCard>
  );
}

export default function NativeProfilePage({ user, userInfo, calendarData = [], onProfileUpdated }) {
  const { t } = useTranslation('profile');
  const navigate = useNavigate();
  const { addNotification } = useNotification();
  // Inline profile-edit modal — previously the Edit button navigated to
  // /profile-edit which has no registered route, so nothing happened.
  const [isEditOpen, setIsEditOpen] = useState(false);
  const handleProfileUpdate = async (updatedData) => {
    try {
      const payload = {
        ...updatedData,
        name: updatedData.name?.trim() || '',
        surname: updatedData.surname?.trim() || '',
      };
      if (isViewingOtherAthlete) {
        // A coach editing an athlete: the coach endpoint, then the page
        // re-reads the athlete so the header and cards show the change.
        await updateAthleteProfile(effectiveAthleteId, payload);
        addNotification(t('native.athleteUpdated'), 'success');
        setIsEditOpen(false);
        setAthleteLoadTick((t) => t + 1);
        window.dispatchEvent(new CustomEvent('coachAthletesUpdated'));
        return;
      }
      await updateUserProfile(payload);
      addNotification(t('native.profileUpdated'), 'success');
      setIsEditOpen(false);
      onProfileUpdated?.();
      window.dispatchEvent(new CustomEvent('lachart-user-updated'));
    } catch (err) {
      addNotification(
        err?.response?.data?.message || err?.message || t('native.updateFailed'),
        'error',
      );
    }
  };
  // Logged-in user (coach or athlete)
  const me = userInfo || user || {};
  const myId = String(me._id || me.id || '');
  const isCoachLike = ['coach', 'admin', 'tester', 'testing'].includes(me.role);

  // When a coach has an athlete selected via NativeAthleteBar, view that athlete.
  // Athletes always view their own profile.
  const { selectedAthleteId, setSelectedAthleteId } = useAthleteSelection();
  const effectiveAthleteId = isCoachLike && selectedAthleteId
    ? String(selectedAthleteId)
    : myId;
  const isViewingOtherAthlete = effectiveAthleteId && effectiveAthleteId !== myId;

  // Loaded athlete profile (only fetched when coach is viewing another athlete).
  // For the logged-in-self case, we just use `userInfo` straight from props.
  const [athleteProfile, setAthleteProfile] = useState(null);
  /**
   * Why the athlete could not be loaded, if that is what happened.
   *
   * This used to be a bare `.catch(() => setAthleteProfile(null))`, and the
   * line below then fell back to `me` — so a coach who tapped an athlete and
   * hit a 403 or a dropped connection was shown their OWN profile, with the
   * athlete still selected everywhere else and nothing on screen saying so.
   * "It doesn't show his profile" and "nothing is wrong" looked identical.
   */
  const [athleteError, setAthleteError] = useState(null);
  /**
   * The invitation this athlete has not answered, when that is the reason.
   *
   * The server refuses the profile of an athlete who has not accepted the
   * coach's invitation. That is not a failure to report, it is a state to
   * show: who was invited, where, and the two things the coach can do about
   * it. The name and address come from the coach's own athlete list, which
   * is the one thing about a pending athlete the coach is allowed to see.
   */
  const [pendingInvite, setPendingInvite] = useState(null);
  const [athleteLoadTick, setAthleteLoadTick] = useState(0);
  useEffect(() => {
    if (!isViewingOtherAthlete) { setAthleteProfile(null); setAthleteError(null); setPendingInvite(null); return undefined; }
    let active = true;
    setAthleteError(null);
    setPendingInvite(null);
    // Hit the /profile variant so we receive powerZones + heartRateZones —
    // the bare /user/athlete/:id endpoint strips them, which is why FTP,
    // MAX HR and the training-zones panel read empty for coach-viewed athletes.
    api.get(`/user/athlete/${effectiveAthleteId}/profile`)
      .then(res => {
        if (!active) return;
        setAthleteProfile(res?.data || null);
        if (!res?.data) setAthleteError(t('native.errors.noProfile'));
        // A coach on an athlete who has no zones yet is asked for them here,
        // on the profile where every card would otherwise read "not set".
        else maybePromptAthleteZonesSetup(me, res.data);
      })
      .catch(async (err) => {
        if (!active) return;
        setAthleteProfile(null);
        if (err?.response?.status === 403 && err?.response?.data?.code === 'INVITATION_PENDING') {
          let listed = null;
          try {
            const list = await api.get('/user/coach/athletes');
            listed = (Array.isArray(list?.data) ? list.data : []).find(a => String(a._id) === String(effectiveAthleteId)) || null;
          } catch { /* the card still renders without a name */ }
          if (active) setPendingInvite({ athleteId: effectiveAthleteId, athlete: listed });
          return;
        }
        setAthleteError(
          err?.response?.data?.error
          || (err?.response?.status ? t('native.errors.loadStatus', { status: err.response.status }) : null)
          || t('native.errors.load')
        );
      });
    return () => { active = false; };
    // `me` only matters for who is asking; the request is keyed on the athlete.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isViewingOtherAthlete, effectiveAthleteId, athleteLoadTick, t]);

  // Zones saved for this athlete from the modal — show them.
  useEffect(() => {
    const onSaved = (e) => {
      if (String(e?.detail?.athleteId || '') === String(effectiveAthleteId)) setAthleteLoadTick((t) => t + 1);
    };
    window.addEventListener(ATHLETE_PROFILE_UPDATED_EVENT, onSaved);
    return () => window.removeEventListener(ATHLETE_PROFILE_UPDATED_EVENT, onSaved);
  }, [effectiveAthleteId]);

  const [inviteBusy, setInviteBusy] = useState(false);
  const resendInvitation = async () => {
    if (!pendingInvite || inviteBusy) return;
    setInviteBusy(true);
    try {
      const res = await api.post(`/user/coach/resend-invitation/${pendingInvite.athleteId}`);
      addNotification(res?.data?.emailSent === false
        ? t('native.pending.mailNotConfigured')
        : t('native.pending.resent'), res?.data?.emailSent === false ? 'error' : 'success');
    } catch (err) {
      addNotification(err?.response?.data?.message || err?.response?.data?.error || t('native.pending.resendFailed'), 'error');
    } finally {
      setInviteBusy(false);
    }
  };
  const withdrawInvitation = async () => {
    if (!pendingInvite || inviteBusy) return;
    setInviteBusy(true);
    try {
      await api.delete(`/user/coach/remove-athlete/${pendingInvite.athleteId}`);
      window.dispatchEvent(new CustomEvent('coachAthletesUpdated'));
      window.dispatchEvent(new CustomEvent('athleteListUpdated'));
      addNotification(t('native.pending.withdrawn'), 'success');
      setSelectedAthleteId(myId);
    } catch (err) {
      addNotification(err?.response?.data?.error || t('native.pending.withdrawFailed'), 'error');
    } finally {
      setInviteBusy(false);
    }
  };

  // Display profile = the loaded athlete profile (when coach is viewing other),
  // otherwise the logged-in-self info. Never the coach's data under an
  // athlete's name — see athleteError above.
  const u = (isViewingOtherAthlete && athleteProfile) ? athleteProfile : me;
  const showingWrongPerson = isViewingOtherAthlete && !athleteProfile;

  const [tests, setTests] = useState([]);
  const [loading, setLoading] = useState(true);

  // Load tests for the EFFECTIVE athlete — auto-reloads when coach switches
  useEffect(() => {
    if (!effectiveAthleteId) { setLoading(false); return; }
    let active = true;
    setLoading(true);
    getTestingsByAthleteId(effectiveAthleteId)
      .then(data => { if (active) setTests(Array.isArray(data) ? data : (data?.data || [])); })
      .catch(() => { if (active) setTests([]); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [effectiveAthleteId]);

  // ── Aggregate stats by sport from calendarData ─────────────────────────────
  const stats = useMemo(() => {
    const out = { totalSecs: 0, totalDist: 0, sessions: calendarData.length, bySport: {} };
    for (const a of calendarData) {
      const s = normSport(a.sport);
      const secs = Number(a.totalTime || a.duration || a.movingTime || 0);
      const dist = Number(a.distance || 0);
      out.totalSecs += secs;
      out.totalDist += dist;
      if (!out.bySport[s]) out.bySport[s] = { secs: 0, dist: 0, count: 0 };
      out.bySport[s].secs  += secs;
      out.bySport[s].dist  += dist;
      out.bySport[s].count += 1;
    }
    return out;
  }, [calendarData]);

  // ── Group tests by sport, newest first ─────────────────────────────────────
  const testsBySport = useMemo(() => {
    const m = {};
    for (const t of tests) {
      const sp = normSport(t.sport);
      if (sp === 'other') continue;
      if (!m[sp]) m[sp] = [];
      m[sp].push(t);
    }
    Object.keys(m).forEach(sp => {
      m[sp].sort((a, b) => new Date(b.date || b.testDate || 0) - new Date(a.date || a.testDate || 0));
    });
    return m;
  }, [tests]);

  // Scroll-snap so each card lands cleanly under the top bar when scrolling.
  // The page header is also a snap point so the very top is always reachable.
  const pageRef = useRef(null);
  useEffect(() => {
    const el = pageRef.current;
    if (!el) return;
    let node = el.parentElement;
    while (node && node !== document.body) {
      const cs = window.getComputedStyle(node);
      if (cs.overflowY === 'auto' || cs.overflowY === 'scroll') break;
      node = node.parentElement;
    }
    if (!node || node === document.body) return;
    const prev = {
      st: node.style.scrollSnapType,
      sp: node.style.scrollPaddingTop,
      sb: node.style.scrollBehavior,
    };
    node.style.scrollSnapType   = 'y proximity';
    node.style.scrollPaddingTop = '8px';
    node.style.scrollBehavior   = 'smooth';
    node.scrollTop = 0;
    return () => {
      node.style.scrollSnapType   = prev.st || '';
      node.style.scrollPaddingTop = prev.sp || '';
      node.style.scrollBehavior   = prev.sb || '';
    };
  }, []);
  const snap = { scrollSnapAlign: 'start', scrollSnapStop: 'normal' };

  // ── Display values ─────────────────────────────────────────────────────────
  const fullName  = formatProfileFullName(u);
  const initials  = fullName.split(' ').map(s => s.charAt(0).toUpperCase()).slice(0, 2).join('') || 'A';
  const avatarUrl = u.profilePicture || u.avatar || null;

  /**
   * Same crop-and-shrink as the web picker: a centre square at 256 px, JPEG.
   * Phone photos are several megabytes and the profile endpoint refuses
   * anything over 400 KB, so resizing here is what makes the upload possible
   * at all rather than a nicety.
   */
  const [photoBusy, setPhotoBusy] = useState(false);
  const onPickPhoto = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !/^image\//.test(file.type)) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = async () => {
        const side = Math.min(img.naturalWidth || img.width, img.naturalHeight || img.height);
        if (!side) return;
        const SIZE = 256;
        const canvas = document.createElement('canvas');
        canvas.width = SIZE; canvas.height = SIZE;
        canvas.getContext('2d').drawImage(
          img,
          ((img.naturalWidth || img.width) - side) / 2,
          ((img.naturalHeight || img.height) - side) / 2,
          side, side, 0, 0, SIZE, SIZE,
        );
        const avatar = canvas.toDataURL('image/jpeg', 0.86);
        setPhotoBusy(true);
        try {
          const res = await updateUserProfile({ avatar });
          const updated = res?.data?.user || res?.data;
          const next = updated && updated._id ? updated : { ...u, avatar };
          saveUserToStorage(next);
          window.dispatchEvent(new CustomEvent('userUpdated', { detail: next }));
        } catch (_) {
          /* the picture simply stays as it was */
        } finally {
          setPhotoBusy(false);
        }
      };
      img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
  };
  const role      = u.role || 'Athlete';
  // The stored role stays as it is; only its label is translated.
  const roleLabel = KNOWN_ROLES.includes(String(role).toLowerCase())
    ? t(`roles.${String(role).toLowerCase()}`)
    : role.charAt(0).toUpperCase() + role.slice(1);
  const ftp       = u.ftp || u.powerZones?.cycling?.lt2 || null;
  const restingHR = u.restingHR || u.restingHeartRate || null;
  const maxHR     = u.maxHR || u.maxHeartRate || null;
  const weight    = u.weight || null;

  const sportsActive = Object.keys(stats.bySport)
    .filter(s => stats.bySport[s].count > 0 && s !== 'other')
    .sort((a, b) => stats.bySport[b].count - stats.bySport[a].count);

  // The selected athlete has not accepted the invitation: show that, and
  // nothing of anyone else's underneath it.
  if (isViewingOtherAthlete && pendingInvite) {
    const a = pendingInvite.athlete || {};
    const pendingName = formatProfileFullName(a, t('common:people.athlete')) || t('thisAthleteCap');
    const pendingInitials = pendingName.split(' ').map(s => s.charAt(0).toUpperCase()).slice(0, 2).join('') || '?';
    return (
      <>
        <style>{NATIVE_DASHBOARD_KEYFRAMES}</style>
        <div ref={pageRef} style={styles.page}>
          <div style={{ ...styles.header, ...cardEntry(0) }}>
            <div style={{ ...styles.avatar, background: 'linear-gradient(160deg,var(--lc-line-indigo-2),var(--lc-muted-indigo-4))' }}>
              {a.avatar || a.profilePicture
                ? <img src={a.avatar || a.profilePicture} alt={pendingName} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                : <span style={{ fontSize: 22, fontWeight: 800, color: '#fff' }}>{pendingInitials}</span>}
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={styles.name}>{pendingName}</div>
              <div style={{ ...styles.role, textTransform: 'none', color: '#B25000' }}>{t('native.pending.status')}</div>
            </div>
          </div>
          <div style={styles.body}>
            <div style={cardEntry(1)}>
              <GlassCard>
                <div style={{ marginBottom: 6 }}>
                  <SectionTitle>{t('native.pending.title')}</SectionTitle>
                </div>
                <p style={{ margin: 0, fontSize: 13, lineHeight: 1.5, color: 'var(--lc-ios-label-2)' }}>
                  {a.email ? (
                    <Trans
                      i18nKey="profile:native.pending.bodyEmail"
                      values={{ name: pendingName, email: a.email }}
                      components={{ b: <b style={{ fontWeight: 700 }} /> }}
                    />
                  ) : t('native.pending.body', { name: pendingName })}
                </p>
                <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
                  <button
                    type="button"
                    onClick={resendInvitation}
                    disabled={inviteBusy || !a.email}
                    style={{
                      ...styles.editBtn, flex: 1, padding: '10px 14px', fontSize: 13,
                      background: '#5E6590', color: '#fff', border: '1px solid transparent',
                      opacity: inviteBusy || !a.email ? .6 : 1,
                    }}
                  >
                    {inviteBusy ? t('native.pending.sending') : t('native.pending.resend')}
                  </button>
                  <button
                    type="button"
                    onClick={withdrawInvitation}
                    disabled={inviteBusy}
                    style={{ ...styles.editBtn, flex: 1, padding: '10px 14px', fontSize: 13, color: '#B42318', opacity: inviteBusy ? .6 : 1 }}
                  >
                    {t('native.pending.withdraw')}
                  </button>
                </div>
              </GlassCard>
            </div>
          </div>
        </div>
      </>
    );
  }

  // Selected, but could not be loaded — a plain answer with a way to retry,
  // rather than the coach's own profile under the athlete's name.
  if (isViewingOtherAthlete && athleteError) {
    return (
      <>
        <style>{NATIVE_DASHBOARD_KEYFRAMES}</style>
        <div ref={pageRef} style={styles.page}>
          <div style={styles.body}>
            <div style={{ ...cardEntry(0), marginTop: 14 }}>
              <GlassCard>
                <div style={{ marginBottom: 6 }}>
                  <SectionTitle>{t('native.errors.title')}</SectionTitle>
                </div>
                <p style={{ margin: 0, fontSize: 13, lineHeight: 1.5, color: 'var(--lc-ios-label-2)' }}>{athleteError}</p>
                <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
                  <button type="button" onClick={() => setAthleteLoadTick(t => t + 1)} style={{ ...styles.editBtn, flex: 1, padding: '10px 14px', fontSize: 13 }}>
                    {t('common:actions.retry')}
                  </button>
                  <button type="button" onClick={() => setSelectedAthleteId(myId)} style={{ ...styles.editBtn, flex: 1, padding: '10px 14px', fontSize: 13 }}>
                    {t('native.backToMine')}
                  </button>
                </div>
              </GlassCard>
            </div>
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <style>{NATIVE_DASHBOARD_KEYFRAMES}</style>
      <div ref={pageRef} style={styles.page}>
        {/* "Viewing athlete" pill removed — the active avatar in the
            top NativeAthleteBar already signals which athlete you're
            looking at, so this was visual noise. */}

        {/* An athlete is selected and still loading. Everything below is
            the coach's own data until it lands, and saying so is the
            difference between a bug the athlete can report and one they
            cannot see. Errors take the page over above instead. */}
        {showingWrongPerson && (
          <div style={{
            margin: '10px 14px 0', padding: '10px 12px', borderRadius: 14,
            background: 'rgba(255,149,0,.12)', color: '#B25000',
            fontSize: 12, fontWeight: 600, lineHeight: 1.45,
          }}>
            {t('native.loadingAthlete')}
          </div>
        )}

        {/* ─── Header — avatar + name + role ─── */}
        <div style={{ ...styles.header, ...cardEntry(0), ...snap }}>
          {/* Tapping the avatar changes it, the same as on the web. A coach
              looking at somebody else's profile gets the plain picture: their
              photo is theirs to change, not the coach's. */}
          {isViewingOtherAthlete ? (
            <div style={styles.avatar}>
              {avatarUrl
                ? <img src={avatarUrl} alt={fullName} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                : <span style={{ fontSize: 22, fontWeight: 800, color: '#fff' }}>{initials}</span>}
            </div>
          ) : (
            <label
              style={{ ...styles.avatar, position: 'relative', cursor: 'pointer', WebkitTapHighlightColor: 'transparent' }}
              aria-label={t('native.changePhoto')}
            >
              {avatarUrl
                ? <img src={avatarUrl} alt={fullName} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                : <span style={{ fontSize: 22, fontWeight: 800, color: '#fff' }}>{initials}</span>}
              <span style={{
                position: 'absolute', right: -1, bottom: -1,
                width: 20, height: 20, borderRadius: '50%',
                background: '#5E6590', border: '2px solid var(--lc-surface)',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                opacity: photoBusy ? 0.5 : 1,
              }}>
                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round">
                  <path d="M12 5v14M5 12h14" />
                </svg>
              </span>
              <input
                type="file"
                accept="image/*"
                disabled={photoBusy}
                onChange={onPickPhoto}
                style={{ position: 'absolute', inset: 0, opacity: 0, width: '100%', height: '100%' }}
              />
            </label>
          )}
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={styles.name}>{fullName}</div>
            <div style={styles.role}>{roleLabel}</div>
            {/* Sport icon row */}
            {sportsActive.length > 0 && !isViewingOtherAthlete && (
              <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                {sportsActive.slice(0, 3).map(s => (
                  <SportTile key={s} sport={s} size={20} />
                ))}
              </div>
            )}
          </div>
          {/* Edit — one's own profile, or an athlete's when a coach is looking */}
          {(!isViewingOtherAthlete || (isCoachLike && athleteProfile)) && (
            <button
              onClick={() => setIsEditOpen(true)}
              onMouseDown={(e) => { e.currentTarget.style.transform = 'scale(.94)'; }}
              onMouseUp={(e)   => { e.currentTarget.style.transform = ''; }}
              onMouseLeave={(e)=> { e.currentTarget.style.transform = ''; }}
              onTouchStart={(e)=> { e.currentTarget.style.transform = 'scale(.94)'; }}
              onTouchEnd={(e)  => { e.currentTarget.style.transform = ''; }}
              style={styles.editBtn}
            >
              {t('common:actions.edit')}
            </button>
          )}
        </div>

        <div style={styles.body}>
          {/* ─── Athlete metrics ─── */}
          <div style={{ ...cardEntry(1), ...snap }}>
            <GlassCard>
              <div style={{ marginBottom: 9 }}>
                <SectionTitle>{t('native.athleteProfile')}</SectionTitle>
              </div>
              {/* An unset metric is a prompt, not a dash. Three of these four are
                  usually empty on a new account, and a row of "—" says only that
                  something is missing, not that the reader is the one who can
                  fill it in. Tapping an empty tile opens the same editor the
                  header's Edit button does; a filled one is just a number. */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 7 }}>
                {[
                  { label: 'FTP',     value: ftp ? `${Math.round(ftp)} W` : null },
                  { label: t('common:metrics.maxHr'),  value: maxHR ? `${maxHR} bpm` : null },
                  { label: t('native.restHr'), value: restingHR ? `${restingHR} bpm` : null },
                  { label: t('common:metrics.weight'),  value: weight ? `${weight} kg` : null },
                ].map(({ label, value }, idx) => {
                  const canEdit = !isViewingOtherAthlete || (isCoachLike && athleteProfile);
                  // "Set" in the value slot read as the value itself ("FTP: Set").
                  const tile = <KpiTile label={label} value={value ?? (canEdit ? t('native.addValue') : '—')} />;
                  return (
                    <div key={label} style={{ animation: `ndPopIn .45s ${idx * 60}ms cubic-bezier(.22,1.4,.36,1) both` }}>
                      {value == null && canEdit ? (
                        <button
                          type="button"
                          onClick={() => setIsEditOpen(true)}
                          aria-label={t('native.setMetric', { label })}
                          style={{
                            display: 'block', width: '100%', padding: 0,
                            background: 'none', border: 'none', textAlign: 'inherit',
                            opacity: 0.72,
                          }}
                        >
                          {tile}
                        </button>
                      ) : tile}
                    </div>
                  );
                })}
              </div>
            </GlassCard>
          </div>

          {/* ─── Training zones per sport (editable) ───
              Now visible to coaches viewing their athletes too — save flow
              routes through PUT /user/coach/edit-athlete/:id when an athleteId
              is supplied, so changes persist on the right user document. */}
          <div style={{ ...cardEntry(2), ...snap }}>
            <TrainingZonesSection
              user={u}
              tests={tests}
              athleteId={isViewingOtherAthlete ? effectiveAthleteId : null}
            />
          </div>

          {/* ─── Lab tests by sport ─── */}
          <div style={{ ...cardEntry(3), ...snap }}>
            <GlassCard>
              <div style={{
                display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                marginBottom: 11,
              }}>
                <SectionTitle>{t('native.labTests.title')}</SectionTitle>
                {tests.length > 0 && (
                  <button
                    onClick={() => navigate('/testing')}
                    onMouseDown={(e) => { e.currentTarget.style.transform = 'scale(.94)'; }}
                    onMouseUp={(e)   => { e.currentTarget.style.transform = ''; }}
                    onMouseLeave={(e)=> { e.currentTarget.style.transform = ''; }}
                    style={styles.linkBtn}
                  >
                    {t('native.labTests.viewAll')}
                  </button>
                )}
              </div>

              {loading && tests.length === 0 ? (
                <div style={{ padding: '2px 0' }}>
                  <NativeSkeletonRows rows={3} />
                </div>
              ) : tests.length === 0 ? (
                <div style={{ padding: '14px 0', textAlign: 'center', color: 'var(--lc-text-400)', fontSize: 12, fontWeight: 600 }}>
                  {t('native.labTests.empty')}
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {Object.keys(testsBySport).map((sp, idx) => {
                    const last = testsBySport[sp][0];
                    const th = extractThresholds(last);
                    const date = new Date(last.date || last.testDate || 0);
                    const dateStr = date.toLocaleDateString(getLocale('en'), { day: 'numeric', month: 'short', year: 'numeric' });
                    const count = testsBySport[sp].length;
                    const tint = SPORT_TINT[sp];
                    return (
                      <button
                        key={sp}
                        onClick={() => navigate(`/testing?testId=${encodeURIComponent(last._id || last.id)}`)}
                        onMouseDown={(e) => { e.currentTarget.style.transform = 'scale(.985)'; }}
                        onMouseUp={(e)   => { e.currentTarget.style.transform = ''; }}
                        onMouseLeave={(e)=> { e.currentTarget.style.transform = ''; }}
                        onTouchStart={(e)=> { e.currentTarget.style.transform = 'scale(.985)'; }}
                        onTouchEnd={(e)  => { e.currentTarget.style.transform = ''; }}
                        style={{
                          display: 'flex', alignItems: 'center', gap: 10,
                          width: '100%', padding: '10px 11px', borderRadius: 13,
                          background: 'rgba(var(--lc-glass-rgb),.55)',
                          border: '1px solid rgba(var(--lc-glass-rgb),.6)',
                          borderLeft: `3px solid ${tint}`,
                          textAlign: 'left',
                          cursor: 'pointer',
                          fontFamily: 'inherit',
                          animation: `ndFadeIn .4s ${idx * 70}ms cubic-bezier(.22,1,.36,1) both`,
                          transition: 'transform .15s ease',
                          WebkitTapHighlightColor: 'transparent',
                        }}
                      >
                        <SportTile sport={sp} size={36} />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--lc-ink)', textTransform: 'capitalize' }}>
                            {LAB_TEST_TITLE_KEYS[sp] ? t(LAB_TEST_TITLE_KEYS[sp]) : t('native.labTests.other', { sport: sp })}
                          </div>
                          <div style={{ fontSize: 10.5, color: 'var(--lc-text-500)', marginTop: 1, fontVariantNumeric: 'tabular-nums' }}>
                            {t('native.labTests.summary', { date: dateStr, count })}
                          </div>
                          {/* LT chips inline */}
                          {th && (th.lt1 != null || th.lt2 != null) && (
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                              {th.lt1 != null && (
                                <ThresholdChip
                                  label="LT1"
                                  value={formatThresholdIntensity(th.lt1, last, sp)}
                                  unit=""
                                  color="#4BA87D"
                                />
                              )}
                              {th.lt2 != null && (
                                <ThresholdChip
                                  label="LT2"
                                  value={formatThresholdIntensity(th.lt2, last, sp)}
                                  unit=""
                                  color="#E05347"
                                />
                              )}
                            </div>
                          )}
                        </div>
                        <span style={{ fontSize: 14, color: 'var(--lc-text-400)', flexShrink: 0 }}>›</span>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Latest lactate values, if any */}
              {(() => {
                const newest = tests.slice().sort((a, b) =>
                  new Date(b.date || b.testDate || 0) - new Date(a.date || a.testDate || 0))[0];
                if (!newest) return null;
                const th = extractThresholds(newest);
                if (!th || (th.lt1Lac == null && th.lt2Lac == null)) return null;
                return (
                  <div style={{ display: 'flex', gap: 8, marginTop: 11 }}>
                    {th.lt1Lac != null && (
                      <LacValueChip label="LT1" value={th.lt1Lac} color="#4BA87D" />
                    )}
                    {th.lt2Lac != null && (
                      <LacValueChip label="LT2" value={th.lt2Lac} color="#E05347" />
                    )}
                  </div>
                );
              })()}
            </GlassCard>
          </div>

          {/* ─── Connected accounts ─── */}
          <div style={{ ...cardEntry(4), ...snap }}>
            <ConnectedAccountsCard hidden={isViewingOtherAthlete} />
          </div>

          <div style={{ height: 32 }} />
        </div>
      </div>

      {/* Profile edit modal — opens from the Edit button in the header.
          Routes to /user/edit-profile via updateUserProfile on submit. */}
      {isEditOpen && (
        <EditProfileModal
          isOpen={isEditOpen}
          onClose={() => setIsEditOpen(false)}
          onSubmit={handleProfileUpdate}
          userData={u}
        />
      )}
    </>
  );
}

const styles = {
  page: {
    display: 'flex', flexDirection: 'column', minHeight: '100%',
    background: 'linear-gradient(160deg, var(--lc-page-a) 0%, var(--lc-page-b) 100%)',
    fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", sans-serif',
  },
  header: {
    display: 'flex', alignItems: 'center', gap: 12,
    padding: '22px 18px 10px',
  },
  avatar: {
    width: 56, height: 56, borderRadius: '50%',
    background: 'linear-gradient(160deg,var(--lc-brand-ink),var(--lc-brand-ink-2))',
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    overflow: 'hidden', flexShrink: 0,
    boxShadow: '0 4px 12px -4px rgba(94,101,144,.4)',
  },
  name: {
    fontSize: 19, fontWeight: 800, color: 'var(--lc-ink)',
    letterSpacing: '-0.02em', lineHeight: 1.2,
    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
  },
  role: {
    fontSize: 11, fontWeight: 600, color: 'var(--lc-text-500)',
    marginTop: 1, textTransform: 'capitalize',
  },
  editBtn: {
    fontFamily: 'inherit', cursor: 'pointer',
    fontSize: 11, fontWeight: 700,
    padding: '6px 14px', borderRadius: 9999,
    background: 'rgba(var(--lc-glass-rgb),.65)',
    border: '1px solid rgba(var(--lc-brand-rgb),.2)',
    color: 'var(--lc-brand-ink)',
    transition: 'transform .12s ease',
    WebkitTapHighlightColor: 'transparent', touchAction: 'manipulation',
    flexShrink: 0,
  },
  body: {
    flex: 1,
    padding: '8px 14px 0',
    display: 'flex', flexDirection: 'column', gap: 10,
  },
  linkBtn: {
    background: 'none', border: 'none',
    fontFamily: 'inherit', fontSize: 11, fontWeight: 700,
    color: 'var(--lc-brand-ink-2)', cursor: 'pointer', padding: 0,
    transition: 'transform .12s ease',
    WebkitTapHighlightColor: 'transparent',
  },
};

// ─── TrainingZonesSection — editable LT1/LT2/MaxHR per sport ─────────────────
// Shows the current power/pace + heart-rate zones derived from the user's
// thresholds for each sport. "Edit" expands an inline form where the user can
// override LT1, LT2 and MaxHR; on save we recompute the 5 zones and PUT the
// full powerZones + heartRateZones objects to the user via /user/edit-profile.

const ZONE_DEFS = [
  { key: 'zone1', labelKey: 'nativeZones.z1', color: '#60A5FA' },
  { key: 'zone2', labelKey: 'nativeZones.z2', color: '#34D399' },
  { key: 'zone3', labelKey: 'nativeZones.z3', color: '#FBBF24' },
  { key: 'zone4', labelKey: 'nativeZones.z4', color: '#F97316' },
  { key: 'zone5', labelKey: 'nativeZones.z5', color: '#F43F5E' },
];

// Server keys are 'cycling' / 'running' / 'swimming' but native pages use
// 'bike' / 'run' / 'swim'. Map both ways.
const SHORT_TO_LONG = { bike: 'cycling', run: 'running', swim: 'swimming' };

// Compute power/pace + HR zones from raw threshold inputs (mirrors zoneCalculator).
function computeZonesFromThresholds({ sport, lt1, lt2, hr1, hr2 }) {
  const v = (n) => Number.isFinite(Number(n)) && Number(n) > 0 ? Number(n) : null;
  const lt1v = v(lt1); const lt2v = v(lt2);
  const hr1v = v(hr1); const hr2v = v(hr2);
  // These are typed-in thresholds with no test attached, so there is no
  // measured max HR to cap Z5 with — 1.10x LT2 HR is the fallback. The old
  // 1.30x drew Z5 well past any heart rate the athlete had actually reached.
  const hrBounds = (hr1v && hr2v)
    ? ltZoneBounds({ lt1: hr1v, lt2: hr2v, ascending: true, floorFactor: 0.50, topFactor: 1.10 })
    : null;
  const heartRateZones = hrBounds
    ? { ...zonesFromBounds(hrBounds), maxHeartRate: hrBounds[5] }
    : null;
  if (!lt1v || !lt2v) return { primary: null, heartRateZones };
  // run / swim store pace seconds, where smaller means faster.
  const primaryZones = zonesFromBounds(ltZoneBounds({
    lt1: lt1v, lt2: lt2v, ascending: sport === 'bike',
    floorFactor: 0.50, topFactor: sport === 'bike' ? 1.30 : 1.10,
  }));
  return {
    primary: primaryZones ? { ...primaryZones, lt1: lt1v, lt2: lt2v } : null,
    heartRateZones,
  };
}

// Pick best initial threshold values: explicit user override → latest test extract.
function pickInitialThresholds(user, tests, sport) {
  const longKey = SHORT_TO_LONG[sport];
  const userPZ = user?.powerZones?.[longKey];
  const userHR = user?.heartRateZones?.[longKey];
  let lt1 = userPZ?.lt1 ?? null;
  let lt2 = userPZ?.lt2 ?? null;
  let hr1 = userHR?.lt1 ?? null;
  let hr2 = userHR?.lt2 ?? userHR?.maxHeartRate ?? null;
  if (lt1 == null || lt2 == null || hr1 == null || hr2 == null) {
    const sportTests = (tests || [])
      .filter(t => normSport(t?.sport) === sport)
      .sort((a, b) => new Date(b?.date || b?.testDate || 0) - new Date(a?.date || a?.testDate || 0));
    const latest = sportTests[0];
    if (latest) {
      const th = extractThresholds(latest);
      if (th) {
        if (lt1 == null) lt1 = th.lt1;
        if (lt2 == null) lt2 = th.lt2;
        if (hr1 == null) hr1 = th.lt1Hr;
        if (hr2 == null) hr2 = th.lt2Hr;
      }
    }
  }
  return { lt1, lt2, hr1, hr2 };
}

/** Stored seconds per km / per 100 m → m:ss in the viewer's unit. */
function fmtPaceVal(sec, sport = 'run') {
  if (!sec) return '—';
  const v = paceToViewer(sec, sport);
  return `${Math.floor(v / 60)}:${String(Math.round(v % 60)).padStart(2, '0')}`;
}

const ZONE_PROFILE_KEY = { bike: 'cycling', run: 'running', swim: 'swimming' };

function TrainingZonesSection({ user, tests, athleteId = null }) {
  const { t } = useTranslation('profile');
  // { bike: {primary, heartRateZones}, ... } — what the modal just saved,
  // shown at once rather than after the next profile fetch.
  const [overrides, setOverrides] = useState({});

  // The same editor everywhere: Edit opens the zones modal on this sport,
  // for the athlete being viewed (a coach saves to their profile) or for
  // oneself. The inline form it replaces is gone with it.
  const openEditor = (sport) => {
    requestTrainingZonesModal({
      source: 'profile',
      force: true,
      sport: ZONE_PROFILE_KEY[sport],
      ...(athleteId ? { athleteId: String(athleteId), profile: user } : {}),
    });
  };

  // What the modal saved comes back as the whole profile — take the zones.
  useEffect(() => {
    const apply = (profile) => {
      if (!profile) return;
      setOverrides((prev) => {
        const next = { ...prev };
        Object.entries(ZONE_PROFILE_KEY).forEach(([sport, key]) => {
          const primary = profile.powerZones?.[key];
          const hr = profile.heartRateZones?.[key];
          if (primary || hr) next[sport] = { primary: primary || null, heartRateZones: hr || null };
        });
        return next;
      });
    };
    const onSelf = (e) => { if (!athleteId) apply(e?.detail); };
    const onAthlete = (e) => {
      if (athleteId && String(e?.detail?.athleteId || '') === String(athleteId)) apply(e?.detail?.profile);
    };
    window.addEventListener('userUpdated', onSelf);
    window.addEventListener(ATHLETE_PROFILE_UPDATED_EVENT, onAthlete);
    return () => {
      window.removeEventListener('userUpdated', onSelf);
      window.removeEventListener(ATHLETE_PROFILE_UPDATED_EVENT, onAthlete);
    };
  }, [athleteId]);

  return (
    <GlassCard>
      <div style={{ marginBottom: 9 }}>
        <SectionTitle>{athleteId ? t('native.zonesTitleAthlete') : t('native.zonesTitle')}</SectionTitle>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {['bike', 'run', 'swim'].map(sport => (
          <SportZonesBlock
            key={sport}
            sport={sport}
            user={user}
            tests={tests}
            athleteId={athleteId}
            override={overrides[sport]}
            onEdit={() => openEditor(sport)}
          />
        ))}
      </div>
    </GlassCard>
  );
}

function SportZonesBlock({ sport, user, tests, athleteId = null, override, onEdit }) {
  const { t } = useTranslation('profile');
  const isPace = isPaceSport(sport);
  const tint = SPORT_TINT[sport];
  const initial = useMemo(() => pickInitialThresholds(user, tests, sport), [user, tests, sport]);

  const latestTest = useMemo(() => {
    const sportTests = (tests || [])
      .filter((t) => normSport(t?.sport) === sport)
      .sort((a, b) => new Date(b?.date || b?.testDate || 0) - new Date(a?.date || a?.testDate || 0));
    return sportTests[0] || null;
  }, [tests, sport]);

  const latestTh = useMemo(
    () => (latestTest ? extractThresholds(latestTest) : null),
    [latestTest],
  );

  // Pace zones from a test come as "m:ss" strings in the test's own unit;
  // they are converted to the viewer's before anything prints them.
  const zonesFromLatestTest = useMemo(
    () => (latestTest ? formatZonesPaceForUser(calculateZonesFromTest(latestTest), latestTest, user, sport) : null),
    [latestTest, user, sport],
  );

  // Prefer zones from the latest lab test when it is newer than saved profile zones.
  const display = useMemo(() => {
    if (override?.primary || override?.heartRateZones) return override;

    const longKey = SHORT_TO_LONG[sport];
    const userPZ = user?.powerZones?.[longKey];
    const userHR = user?.heartRateZones?.[longKey];
    const hasUserPrimary = userPZ?.zone1 && userPZ?.zone1.min != null;
    const hasUserHR = userHR?.zone1 && userHR?.zone1.min != null;

    // The profile's zones are what the planner, TSS and statistics use, on
    // the web and on the server. Showing a newer, never-applied test here
    // instead made the same athlete "LT1 327 / LT2 412" on the phone and
    // "318 / 402" everywhere else. A newer test is offered below, not swapped in.
    const preferTestZones = zonesFromLatestTest && !hasUserPrimary;

    const packFromTest = () => {
      if (!zonesFromLatestTest) return null;
      const primaryRaw = sport === 'bike' ? zonesFromLatestTest.power : zonesFromLatestTest.pace;
      if (!primaryRaw) return null;
      return {
        primary: {
          ...primaryRaw,
          lt1: latestTh?.lt1,
          lt2: latestTh?.lt2,
        },
        heartRateZones: zonesFromLatestTest.heartRate || (hasUserHR ? userHR : null),
      };
    };

    if (preferTestZones) {
      const packed = packFromTest();
      if (packed) return packed;
    }

    if (hasUserPrimary || hasUserHR) {
      return {
        primary: hasUserPrimary ? userPZ : null,
        heartRateZones: hasUserHR ? userHR : null,
      };
    }

    const packed = packFromTest();
    if (packed) return packed;

    return computeZonesFromThresholds({
      sport,
      lt1: initial.lt1,
      lt2: initial.lt2,
      hr1: initial.hr1,
      hr2: initial.hr2,
    });
  }, [override, user, sport, initial, latestTh, zonesFromLatestTest]);

  const fmtLtLabel = (value) => {
    if (value == null) return '—';
    if (latestTest) return formatThresholdIntensity(value, latestTest, sport);
    return isPace ? `${fmtPaceVal(value, sport)}${viewerPaceSuffix(sport)}` : `${Math.round(value)} W`;
  };

  // Thresholds shown are those of the zones shown. Profile bands written
  // before lt1/lt2 were stored fall back to their edges, as utils/zoneContext does.
  const showingProfile = !override && display?.primary && display.primary === user?.powerZones?.[SHORT_TO_LONG[sport]];
  const profileLt1 = showingProfile ? (display.primary.lt1 || display.primary.zone3?.min || null) : null;
  const profileLt2 = showingProfile ? (display.primary.lt2 || display.primary.zone4?.min || null) : null;
  const lt1Show = showingProfile ? profileLt1 : (latestTh?.lt1 ?? display?.primary?.lt1 ?? initial.lt1);
  const lt2Show = showingProfile ? profileLt2 : (latestTh?.lt2 ?? display?.primary?.lt2 ?? initial.lt2);
  const fmtShownLt = (value) => {
    if (value == null) return '—';
    if (showingProfile) return isPace ? `${fmtPaceVal(value, sport)}${viewerPaceSuffix(sport)}` : `${Math.round(value)} W`;
    return fmtLtLabel(value);
  };
  // A test newer than the profile zones whose thresholds differ by more than
  // 2 % — worth saying so, and pointing at the editor that applies it.
  const newerTestHint = (() => {
    if (!showingProfile || !latestTest || !latestTh) return null;
    const testDate = new Date(latestTest.date || latestTest.testDate || 0).getTime();
    const zonesUpdated = display.primary?.lastUpdated ? new Date(display.primary.lastUpdated).getTime() : 0;
    if (!(testDate > zonesUpdated)) return null;
    const differs = (a, b) => Number(a) > 0 && Number(b) > 0 && Math.abs(Number(a) - Number(b)) / Number(b) > 0.02;
    if (!differs(latestTh.lt1, profileLt1) && !differs(latestTh.lt2, profileLt2)) return null;
    const when = new Date(testDate).toLocaleDateString(getLocale('en-GB'), { day: 'numeric', month: 'short', year: 'numeric' });
    return t('native.newerTest', { date: when, lt1: fmtLtLabel(latestTh.lt1), lt2: fmtLtLabel(latestTh.lt2) });
  })();

  const hasAnything = display?.primary || display?.heartRateZones;
  return (
    <div style={{
      borderRadius: 12,
      background: 'rgba(var(--lc-glass-rgb),.55)',
      border: `1px solid ${tint}26`,
      borderLeft: `3px solid ${tint}`,
      overflow: 'hidden',
    }}>
      {/* Header */}
      <div style={{
        display: 'flex', alignItems: 'center', gap: 10,
        padding: '8px 11px',
      }}>
        <SportTile sport={sport} size={28} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 12, fontWeight: 800, color: 'var(--lc-ink)', textTransform: 'capitalize' }}>
            {t(`nativeSport.${sport}`)}
          </div>
          <div style={{ fontSize: 10, color: 'var(--lc-text-400)', fontWeight: 600 }}>
            {hasAnything && (lt1Show != null || lt2Show != null)
              ? `LT1 ${fmtShownLt(lt1Show)} · LT2 ${fmtShownLt(lt2Show)}`
              : t('native.noThresholds')}
          </div>
        </div>
        <button
          onClick={onEdit}
          style={{
            padding: '4px 10px', borderRadius: 9999,
            background: `${tint}1f`,
            color: tint,
            border: 'none', fontFamily: 'inherit',
            fontSize: 10.5, fontWeight: 800, cursor: 'pointer',
            WebkitTapHighlightColor: 'transparent', touchAction: 'manipulation',
          }}
        >
          {t('common:actions.edit')}
        </button>
      </div>

      {newerTestHint && (
        <button
          type="button"
          onClick={onEdit}
          style={{
            display: 'block', width: 'calc(100% - 22px)', margin: '0 11px 6px',
            padding: '6px 9px', borderRadius: 8, textAlign: 'left',
            background: 'var(--lc-amber-tint)', border: '1px solid var(--lc-amber-line)', color: 'var(--lc-amber-ink-2)',
            fontSize: 10.5, fontWeight: 600, lineHeight: 1.35, fontFamily: 'inherit',
            cursor: 'pointer', WebkitTapHighlightColor: 'transparent',
          }}
        >
          {newerTestHint} <span style={{ fontWeight: 800, textDecoration: 'underline' }}>{t('native.editZones')}</span>
        </button>
      )}

      {/* Zones table */}
      {hasAnything && (
        <div style={{ padding: '0 11px 8px' }}>
          {ZONE_DEFS.map((z, i) => {
            const p = display.primary?.[z.key];
            const h = display.heartRateZones?.[z.key];
            // Profile zones are stored seconds; test zones already read "m:ss".
            const showP = (v) => (typeof v === 'number' ? fmtPaceVal(v, sport) : v);
            const primaryStr = p
              ? (isPace ? `${showP(p.min)}–${showP(p.max)}` : `${p.min}–${p.max} W`)
              : '—';
            const hrStr = h ? `${h.min}–${h.max} bpm` : '—';
            return (
              <div key={z.key} style={{
                display: 'grid',
                gridTemplateColumns: '90px 1fr 80px',
                gap: 6, alignItems: 'center',
                padding: '4px 0',
                borderTop: i === 0 ? '1px solid rgba(var(--lc-brand-rgb),.1)' : 'none',
                borderBottom: i < ZONE_DEFS.length - 1 ? '1px solid rgba(var(--lc-brand-rgb),.07)' : 'none',
              }}>
                <span style={{
                  display: 'inline-flex', alignItems: 'center', gap: 4,
                  fontSize: 10, fontWeight: 800, color: z.color,
                }}>
                  <span style={{ width: 6, height: 6, borderRadius: '50%', background: z.color, flexShrink: 0 }} />
                  {t(z.labelKey)}
                </span>
                <span style={{
                  fontSize: 10.5, fontWeight: 700, color: 'var(--lc-ink)',
                  fontVariantNumeric: 'tabular-nums', textAlign: 'right',
                }}>{primaryStr}</span>
                <span style={{
                  fontSize: 10.5, fontWeight: 700, color: 'var(--lc-red-ink-3)',
                  fontVariantNumeric: 'tabular-nums', textAlign: 'right',
                }}>{hrStr}</span>
              </div>
            );
          })}
        </div>
      )}

    </div>
  );
}
