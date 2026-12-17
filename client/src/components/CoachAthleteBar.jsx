import React, { useEffect, useState, useCallback, useRef } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { UserPlusIcon, ChevronDownIcon, ChevronUpIcon } from '@heroicons/react/24/outline';
import { useAuth } from '../context/AuthProvider';
import { athleteRouteFor, useAthleteSelection } from '../context/AthleteSelectionContext';
import api from '../services/api';
import { getAthleteAvatar, getAvatarBySportAndGender, onAvatarError } from '../utils/avatarUtils';
import { useTranslation } from '../i18n';
import Trans from '../i18n/Trans';

const isCoachRole = (user) =>
  ['coach', 'tester', 'testing', 'admin'].includes(user?.role) ||
  (user?.admin === true && user?.role !== 'athlete');

const SIX_WEEKS_MS = 6 * 7 * 24 * 60 * 60 * 1000;
const TWELVE_WEEKS_MS = 12 * 7 * 24 * 60 * 60 * 1000;

function getStatus(lastTestDate) {
  if (!lastTestDate) return 'red';
  const diff = Date.now() - new Date(lastTestDate).getTime();
  if (diff < SIX_WEEKS_MS) return 'green';
  if (diff < TWELVE_WEEKS_MS) return 'yellow';
  return 'red';
}

const STATUS_DOT = { green: 'bg-green-400', yellow: 'bg-yellow-400', red: 'bg-red-400' };
const STATUS_RING = { green: 'ring-green-300', yellow: 'ring-yellow-300', red: 'ring-red-200' };

export default function CoachAthleteBar() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const isCoach = isCoachRole(user);
  const { t } = useTranslation('nav');

  // Adopting the athlete named in the URL is AthleteSelectionProvider's job —
  // it watches the selection as well as the path, so a selection that moves
  // without routing gets the URL corrected instead of drifting.
  const { selectedAthleteId, setSelectedAthleteId } = useAthleteSelection();

  const [athletes, setAthletes] = useState([]);
  const [statuses, setStatuses] = useState({});
  const [loading, setLoading] = useState(true);
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem('coachAthleteBarCollapsed') === 'true'; } catch { return false; }
  });

  const touchStartY = useRef(null);

  const toggleCollapsed = (val) => {
    const next = val !== undefined ? val : !collapsed;
    setCollapsed(next);
    try { localStorage.setItem('coachAthleteBarCollapsed', String(next)); } catch {}
  };

  const handleTouchStart = (e) => { touchStartY.current = e.touches[0].clientY; };
  const handleTouchEnd = (e) => {
    if (touchStartY.current === null) return;
    const dy = touchStartY.current - e.changedTouches[0].clientY;
    if (dy > 24) toggleCollapsed(true);
    else if (dy < -24) toggleCollapsed(false);
    touchStartY.current = null;
  };

  const load = useCallback(async () => {
    if (!isCoach) return;
    try {
      setLoading(true);
      const res = await api.get('/user/coach/athletes');
      const list = res.data || [];
      setAthletes(list);
      if (list.length > 0) {
        Promise.allSettled(
          // An athlete who has not accepted the invitation shares no tests yet.
          list.filter(a => a.coachLinkStatus !== 'pending').slice(0, 20).map(a =>
            api.get(`/test/list/${a._id}`).then(r => ({ id: a._id, tests: r.data || [] }))
          )
        ).then(results => {
          const newStatuses = {};
          results.forEach(r => {
            if (r.status === 'fulfilled') {
              const { id, tests } = r.value;
              const sorted = [...tests].sort((a, b) => new Date(b.date || b.createdAt) - new Date(a.date || a.createdAt));
              const lastTestDate = sorted[0]?.date || sorted[0]?.createdAt || null;
              newStatuses[id] = { lastTestDate, status: getStatus(lastTestDate) };
            }
          });
          setStatuses(newStatuses);
        }).catch(() => {});
      }
    } catch (e) {
      console.error('CoachAthleteBar: failed to load athletes', e);
    } finally {
      setLoading(false);
    }
  }, [isCoach]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    const handler = () => load();
    window.addEventListener('coachAthletesUpdated', handler);
    window.addEventListener('athleteListUpdated', handler);
    return () => {
      window.removeEventListener('coachAthletesUpdated', handler);
      window.removeEventListener('athleteListUpdated', handler);
    };
  }, [load]);

  if (!isCoach) return null;

  /**
   * Point the URL at whoever is now selected, so the two cannot disagree.
   *
   * Every page that reads the athlete off the URL believes the URL over the
   * selection, so switching athlete without moving the URL left the menu
   * highlighting the old one and the panels showing their data. It looked
   * intermittent because it depended entirely on which page you were standing
   * on. athleteRouteFor is shared with the menu's athlete list, which used to
   * answer this question differently on the same screen.
   */
  const handleSelectAthlete = (athleteId) => {
    setSelectedAthleteId(athleteId);
    const to = athleteRouteFor(location.pathname, athleteId, user?._id);
    if (to) navigate(to, { replace: true });
  };

  const activeAthletes = athletes.filter(a => !(a.invitationPending || a.coachLinkStatus === 'pending'));
  const pendingCount = athletes.filter(a => a.invitationPending || a.coachLinkStatus === 'pending').length;
  const needsTestingCount = activeAthletes.filter(a => statuses[a._id] && statuses[a._id].status !== 'green').length;
  const isViewingSelf = String(selectedAthleteId) === String(user?._id);

  if (loading && athletes.length === 0) {
    return (
      <div className="shrink-0 border-b border-gray-100 bg-white px-3 sm:px-4 py-2 flex items-center gap-2 mt-[calc(env(safe-area-inset-top,0px)+3.5rem)] lg:mt-0">
        {[1, 2, 3].map(i => <div key={i} className="w-10 h-10 rounded-full bg-gray-100 animate-pulse" />)}
      </div>
    );
  }

  /* ── Collapsed: icon-only strip ── */
  if (collapsed) {
    return (
      <div
        className="shrink-0 border-b border-gray-100 bg-white/95 backdrop-blur-sm mt-[calc(env(safe-area-inset-top,0px)+3.5rem)] lg:mt-0"
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
      >
        <div className="flex items-center gap-1 px-3 py-1.5">
          {/* Me */}
          <button
            onClick={() => {
              // Me is an entry in this switcher, not a shortcut out of the
              // page. Sending it to /athlete meant a coach on the calendar
              // looking at an athlete could not switch back to their own week
              // without being thrown to their profile and navigating back.
              handleSelectAthlete(user?._id);
            }}
            className={`flex-shrink-0 relative rounded-full transition-all ${isViewingSelf ? 'ring-2 ring-primary/50' : ''}`}
          >
            <img src={getAvatarBySportAndGender(user)} alt={t('coachBar.me')}
              className={`w-6 h-6 rounded-full object-cover border ${isViewingSelf ? 'border-primary' : 'border-transparent'}`}
              onError={e => { e.currentTarget.src = '/images/coach-avatar.webp'; }} />
          </button>

          <div className="w-px h-4 bg-gray-200 flex-shrink-0 mx-0.5" />

          {/* Athlete icons */}
          <div className="flex items-center gap-1 overflow-x-auto scrollbar-hide flex-1"
            style={{ overflowX: 'auto', scrollbarWidth: 'none', touchAction: 'pan-x' }}>
            {activeAthletes.map(athlete => {
              const st = statuses[athlete._id];
              const statusKey = st?.status || 'red';
              const isSelected = String(selectedAthleteId) === String(athlete._id);
              return (
                <button key={athlete._id} onClick={() => handleSelectAthlete(athlete._id)}
                  className={`flex-shrink-0 relative rounded-full transition-all ${isSelected ? `ring-2 ${STATUS_RING[statusKey]}` : ''}`}>
                  <img src={getAthleteAvatar(athlete)} onError={onAvatarError(athlete)} alt={athlete.name}
                    className={`w-6 h-6 rounded-full object-cover border ${isSelected ? 'border-violet-400' : 'border-transparent'}`} />
                  {st !== undefined && (
                    <span className={`absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full border border-white ${STATUS_DOT[statusKey]}`} />
                  )}
                </button>
              );
            })}
          </div>

          {/* Manage + expand */}
          <div className="flex items-center gap-1 flex-shrink-0 ml-1">
            <button onClick={() => navigate('/athletes')} className="text-[10px] text-gray-400 hover:text-primary font-medium whitespace-nowrap">{t('coachBar.manage')}</button>
            <button onClick={() => toggleCollapsed(false)} className="p-0.5 text-gray-400 hover:text-gray-600 touch-manipulation">
              <ChevronDownIcon className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  /* ── One or two athletes: a single row. The two-row layout exists so a
        long list of chips can scroll under the counts; with one athlete it
        was ninety pixels of header for one name. ── */
  if (activeAthletes.length <= 2) {
    const chip = (key, { onClick, title, selected, ringClass, img, onImgError, name, dot, nameClass }) => (
      <button key={key} onClick={onClick} title={title}
        className={`flex-shrink-0 flex items-center gap-1.5 pl-1 pr-2.5 py-1 rounded-full transition-all ${selected ? `bg-violet-50 ring-2 ${ringClass}` : 'hover:bg-gray-50'}`}>
        <span className="relative">
          <img src={img} alt={name} onError={onImgError}
            className={`w-7 h-7 rounded-full object-cover ${selected ? 'ring-2 ring-violet-400' : ''}`} />
          {dot}
        </span>
        <span className={`text-[11px] font-semibold truncate max-w-[6rem] ${nameClass}`}>{name}</span>
      </button>
    );
    return (
      <div
        className="shrink-0 border-b border-gray-100 bg-white/95 backdrop-blur-sm px-2 sm:px-3 py-1 mt-[calc(env(safe-area-inset-top,0px)+3.5rem)] lg:mt-0"
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
      >
        <div className="flex items-center gap-1.5">
          {chip('me', {
            onClick: () => handleSelectAthlete(user?._id),
            title: t('coachBar.showMyData'),
            selected: isViewingSelf,
            ringClass: 'ring-primary/30',
            img: getAvatarBySportAndGender(user),
            onImgError: (e) => { e.currentTarget.src = '/images/coach-avatar.webp'; },
            name: user?.name || t('coachBar.me'),
            nameClass: isViewingSelf ? 'text-primary' : 'text-gray-600',
            dot: (
              <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-primary border-2 border-white flex items-center justify-center">
                <svg className="w-1.5 h-1.5 text-white" fill="currentColor" viewBox="0 0 20 20">
                  <path fillRule="evenodd" d="M10 9a3 3 0 100-6 3 3 0 000 6zm-7 9a7 7 0 1114 0H3z" clipRule="evenodd" />
                </svg>
              </span>
            ),
          })}
          <div className="w-px h-5 bg-gray-200 flex-shrink-0" />
          {activeAthletes.map((athlete) => {
            const st = statuses[athlete._id];
            const statusKey = st?.status || 'red';
            const isSelected = String(selectedAthleteId) === String(athlete._id);
            return chip(athlete._id, {
              onClick: () => handleSelectAthlete(athlete._id),
              title: st?.lastTestDate ? `${athlete.name} ${athlete.surname}` : t('coachBar.noTestData', { name: `${athlete.name} ${athlete.surname}` }),
              selected: isSelected,
              ringClass: STATUS_RING[statusKey],
              img: getAthleteAvatar(athlete),
              name: athlete.name,
              nameClass: isSelected ? 'text-violet-700' : 'text-gray-600',
              dot: st !== undefined ? (
                <span className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-white ${STATUS_DOT[statusKey]}`} />
              ) : null,
            });
          })}
          <button onClick={() => navigate('/athletes')} title={t('coachBar.addAthlete')}
            className="flex-shrink-0 w-7 h-7 rounded-full border-2 border-dashed border-gray-300 flex items-center justify-center text-gray-400 hover:border-primary hover:text-primary transition-colors">
            <UserPlusIcon className="w-3.5 h-3.5" />
          </button>
          <div className="ml-auto flex items-center gap-1.5 flex-shrink-0">
            {needsTestingCount > 0 && (
              <span className="hidden sm:flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-slate-100 text-slate-600 border border-slate-200 whitespace-nowrap">
                <span className="w-1.5 h-1.5 rounded-full bg-slate-400" />
                {t('coachBar.needTesting', { count: needsTestingCount })}
              </span>
            )}
            {pendingCount > 0 && (
              <span className="hidden sm:flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium bg-amber-50 text-amber-600 border border-amber-100 whitespace-nowrap">
                {t('coachBar.pending', { count: pendingCount })}
              </span>
            )}
            <button onClick={() => navigate('/athletes')} className="text-[11px] text-gray-400 hover:text-primary transition-colors font-medium whitespace-nowrap">
              {t('coachBar.manage')}
            </button>
            <button onClick={() => toggleCollapsed(true)} className="p-0.5 text-gray-400 hover:text-gray-600 touch-manipulation">
              <ChevronUpIcon className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  /* ── Expanded ── */
  return (
    <div
      className="shrink-0 border-b border-gray-100 bg-white/95 backdrop-blur-sm px-3 sm:px-4 py-2 space-y-1.5 mt-[calc(env(safe-area-inset-top,0px)+3.5rem)] lg:mt-0"
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      {/* Top row: stats + manage + collapse */}
      <div className="flex items-center gap-2">
        <span className="text-xs font-semibold text-gray-500">
          <Trans i18nKey="nav:coachBar.athletes" count={activeAthletes.length} components={{ b: <span className="text-gray-800" /> }} />
        </span>
        {/* A count, not an alarm: half a roster due for a retest is normal, and
            red on every load made the bar read as something broken. */}
        {needsTestingCount > 0 && (
          <span className="flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-slate-100 text-slate-600 border border-slate-200">
            <span className="w-1.5 h-1.5 rounded-full bg-slate-400" />
            {t('coachBar.needTesting', { count: needsTestingCount })}
          </span>
        )}
        {pendingCount > 0 && (
          <span className="flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-amber-50 text-amber-600 border border-amber-100">
            {t('coachBar.pending', { count: pendingCount })}
          </span>
        )}
        <button onClick={() => navigate('/athletes')} className="ml-auto text-xs text-gray-400 hover:text-primary transition-colors font-medium">
          {t('coachBar.manage')}
        </button>
        <button onClick={() => toggleCollapsed(true)} className="p-0.5 text-gray-400 hover:text-gray-600 touch-manipulation">
          <ChevronUpIcon className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Avatar chips row */}
      <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-hide pb-0.5 -mx-1 px-1"
        style={{ touchAction: 'pan-x' }}>
        {/* "Me" chip */}
        <button
          onClick={() => {
            handleSelectAthlete(user?._id);
          }}
          title={t('coachBar.showMyData')}
          className={`flex-shrink-0 flex flex-col items-center gap-0.5 px-2 py-1 rounded-xl transition-all ${isViewingSelf ? 'bg-primary/10 ring-2 ring-primary/30' : 'hover:bg-gray-100'}`}
        >
          <div className="relative">
            <img src={getAvatarBySportAndGender(user)} alt={t('coachBar.me')}
              className={`w-9 h-9 rounded-full object-cover border-2 ${isViewingSelf ? 'border-primary' : 'border-transparent'}`}
              onError={e => { e.currentTarget.src = '/images/coach-avatar.webp'; }} />
            <span className="absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full bg-primary border-2 border-white flex items-center justify-center">
              <svg className="w-2 h-2 text-white" fill="currentColor" viewBox="0 0 20 20">
                <path fillRule="evenodd" d="M10 9a3 3 0 100-6 3 3 0 000 6zm-7 9a7 7 0 1114 0H3z" clipRule="evenodd" />
              </svg>
            </span>
          </div>
          <span className={`text-[9px] font-semibold truncate max-w-[3.5rem] ${isViewingSelf ? 'text-primary' : 'text-gray-600'}`}>
            {user?.name || t('coachBar.me')}
          </span>
        </button>

        <div className="w-px h-7 bg-gray-200 flex-shrink-0" />

        {activeAthletes.map(athlete => {
          const st = statuses[athlete._id];
          const statusKey = st?.status || 'red';
          const isSelected = String(selectedAthleteId) === String(athlete._id);
          return (
            <button key={athlete._id} onClick={() => handleSelectAthlete(athlete._id)}
              title={st?.lastTestDate ? `${athlete.name} ${athlete.surname}` : t('coachBar.noTestData', { name: `${athlete.name} ${athlete.surname}` })}
              className={`flex-shrink-0 flex flex-col items-center gap-0.5 px-1.5 py-1 rounded-xl transition-all ${isSelected ? `bg-violet-50 ring-2 ${STATUS_RING[statusKey]}` : 'hover:bg-gray-50'}`}
            >
              <div className="relative">
                <img src={getAthleteAvatar(athlete)} onError={onAvatarError(athlete)} alt={athlete.name}
                  className={`w-8 h-8 rounded-full object-cover ${isSelected ? 'ring-2 ring-violet-400' : ''}`} />
                {st !== undefined && (
                  <span className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-white ${STATUS_DOT[statusKey]}`} />
                )}
              </div>
              <span className={`text-[9px] font-medium truncate max-w-[3.5rem] ${isSelected ? 'text-violet-700' : 'text-gray-500'}`}>
                {athlete.name}
              </span>
            </button>
          );
        })}

        {/* Add athlete */}
        <button onClick={() => navigate('/athletes')} title={t('coachBar.addAthlete')}
          className="flex-shrink-0 flex flex-col items-center gap-0.5 px-1.5 py-1 rounded-xl hover:bg-gray-50 transition-colors">
          <div className="w-8 h-8 rounded-full border-2 border-dashed border-gray-300 flex items-center justify-center text-gray-400 hover:border-primary hover:text-primary transition-colors">
            <UserPlusIcon className="w-3.5 h-3.5" />
          </div>
          <span className="text-[9px] text-gray-400">{t('coachBar.add')}</span>
        </button>
      </div>
    </div>
  );
}
