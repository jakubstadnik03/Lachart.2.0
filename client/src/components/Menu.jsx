import React, { useState, useEffect, useRef, useCallback } from "react";
import { BRAND_LOGO_SRC } from "../constants/brandLogo";
import { NavLink, useNavigate, useLocation } from "react-router-dom";
import { useAuth } from '../context/AuthProvider';
import { athleteIdInPath, athleteRouteFor, useAthleteSelection } from '../context/AthleteSelectionContext';
import api from '../services/api';
import { motion, AnimatePresence } from 'framer-motion';
import { getAvatarBySportAndGender, onAvatarError } from '../utils/avatarUtils';
import { LAYOUT_DESKTOP_MIN_PX } from '../constants/layoutBreakpoints';
import { isCapacitorNative } from '../utils/isNativeApp';
import { usePremium } from '../hooks/usePremium';
import { GuestIntro, GuestMenuList, GuestMenuFooter } from './GuestMenu';
import { useTranslation } from '../i18n';

const SIX_WEEKS_MS = 6 * 7 * 24 * 60 * 60 * 1000;
const TWELVE_WEEKS_MS = 12 * 7 * 24 * 60 * 60 * 1000;
function getStatusDot(lastTestDate) {
  if (!lastTestDate) return 'bg-red-400';
  const diff = Date.now() - new Date(lastTestDate).getTime();
  if (diff < SIX_WEEKS_MS) return 'bg-green-400';
  if (diff < TWELVE_WEEKS_MS) return 'bg-yellow-400';
  return 'bg-red-400';
}

const Menu = ({ isMenuOpen, setIsMenuOpen, user: propUser, token: propToken }) => {
  // FIRST: all hooks
  const { user: authUser, token: authToken, logout, loading } = useAuth();
  const { selectedAthleteId: globalSelectedAthleteId, setSelectedAthleteId: setGlobalAthleteId } = useAthleteSelection();
  const [athletes, setAthletes] = useState([]);
  const [athleteStatuses, setAthleteStatuses] = useState({});
  const [loadingAthletes, setLoadingAthletes] = useState(true);
  const [isDesktop, setIsDesktop] = useState(window.innerWidth >= LAYOUT_DESKTOP_MIN_PX);
  const menuRef = useRef(null);
  const navigate = useNavigate();
  const location = useLocation();
  const { isPremium, premiumResolved } = usePremium();
  const { t } = useTranslation('nav');
  const currentPath = location.pathname.split('/')[1];
  const currentAthleteIdFromUrl = location.pathname.split('/')[2];

  // A signed-in user wins over a page's placeholder: the free calculators
  // pass an empty user, and someone with an account should still get their
  // own sidebar there.
  const user = authUser || propUser;
  const token = authToken || propToken;
  // For avatar/name in sidebar always show logged-in user (coach sees own face, not athlete's)
  const displayUser = authUser || propUser;

  // All useEffects - move all up here
  // Note: Auto-opening menu is now handled by parent components (like TestingWithoutLogin)
  // This allows parent to control menu state, especially on mobile

  const loadAthletes = useCallback(async () => {
    if (!["coach", "tester", "testing"].includes(user?.role) || !token) {
      setLoadingAthletes(false);
      return;
    }
    try {
      setLoadingAthletes(true);
      const response = await api.get('/user/coach/athletes');
      const list = response.data || [];
      setAthletes(list);
      // Load test statuses in background (non-blocking, best-effort)
      if (list.length > 0) {
        Promise.allSettled(
          // An athlete who has not accepted the invitation shares no tests yet.
          list.filter(a => a.coachLinkStatus !== 'pending').slice(0, 15).map(a =>
            api.get(`/test/list/${a._id}`).then(r => ({ id: a._id, tests: r.data || [] }))
          )
        ).then(results => {
          const statuses = {};
          results.forEach(r => {
            if (r.status === 'fulfilled') {
              const { id, tests } = r.value;
              const sorted = [...tests].sort((a, b) => new Date(b.date || b.createdAt) - new Date(a.date || a.createdAt));
              statuses[id] = sorted[0]?.date || sorted[0]?.createdAt || null;
            }
          });
          setAthleteStatuses(statuses);
        }).catch(() => {});
      }
    } catch (error) {
      console.error('Error loading athletes:', error);
    } finally {
      setLoadingAthletes(false);
    }
  }, [user?.role, token]); // Only re-run if role/token changes

  useEffect(() => {
    loadAthletes();
  }, [loadAthletes]);

  useEffect(() => {
    const handleAthletesUpdated = () => {
      loadAthletes();
    };
    window.addEventListener('coachAthletesUpdated', handleAthletesUpdated);
    window.addEventListener('athleteListUpdated', handleAthletesUpdated);
    return () => {
      window.removeEventListener('coachAthletesUpdated', handleAthletesUpdated);
      window.removeEventListener('athleteListUpdated', handleAthletesUpdated);
    };
  }, [loadAthletes]);

  useEffect(() => {
    const handleResize = () => {
      setIsDesktop(window.innerWidth >= LAYOUT_DESKTOP_MIN_PX);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    // Close menu on mobile when pathname changes
    if (window.innerWidth < LAYOUT_DESKTOP_MIN_PX && typeof setIsMenuOpen === 'function') {
      // Use setTimeout to ensure menu closes after navigation
      const timer = setTimeout(() => {
      setIsMenuOpen(false);
      }, 100);
      return () => clearTimeout(timer);
    }
  }, [location.pathname, setIsMenuOpen]);

  // THEN: run loading check
  // Only hide menu if loading AND no user (to prevent flickering when user is already loaded)
  if (loading && !user) return null;

  // Pro trenéra: efektivně vybraný atlet — single source of truth from context
  let effectiveAthleteId = null;
  if (["coach", "tester", "testing"].includes(user?.role)) {
    // URL takes highest priority (so direct-link navigation is reflected immediately),
    // then fall back to the globally selected ID from context.
    // athleteIdInPath, not the raw second segment: on /training-calendar that
    // segment is an activity, and highlighting it as an athlete pointed every
    // nav link at an id no athlete has.
    effectiveAthleteId = athleteIdInPath(location.pathname)
      || globalSelectedAthleteId || user?._id || null;
  } else {
    effectiveAthleteId = currentAthleteIdFromUrl || null;
  }

  const handleMenuItemClick = (e) => {
    // Close menu immediately on mobile when clicking any link
    if (window.innerWidth < LAYOUT_DESKTOP_MIN_PX && typeof setIsMenuOpen === 'function') {
      setIsMenuOpen(false);
    }
  };

  const handleAthleteClick = async (athleteId) => {
    try {
      if (window.innerWidth < LAYOUT_DESKTOP_MIN_PX) {
        setIsMenuOpen(false);
      }

      // Globální volba atleta – sdílená napříč stránkami (context writes to localStorage + broadcasts)
      setGlobalAthleteId(athleteId);

      // FitAnalysisPage reads this key directly, so the calendar still needs
      // its own nudge on top of the context.
      if (currentPath === 'training-calendar') {
        localStorage.setItem('trainingCalendar_selectedAthleteId', athleteId);
        window.dispatchEvent(new CustomEvent('athleteSelected', { detail: { athleteId } }));
      }

      // One rule, shared with the coach's athlete bar, which used to answer
      // this differently on the same screen. null means the page reads the
      // athlete out of the context and takes no id — staying put is the whole
      // update, and navigating would hit the catch-all redirect.
      //
      // Clicking whoever is already selected used to strip the id back out of
      // the URL — a "deselect" that deselected nothing, because the line above
      // had already selected them. Half the app reads the URL, so the next
      // click put the id back, the one after took it away, and none of them
      // changed whose data was on screen.
      const to = athleteRouteFor(location.pathname, athleteId, user?._id);
      if (to) navigate(to, { replace: true });
    } catch (error) {
      console.error('Error changing athlete:', error);
    }
  };

  const handleLogout = async () => {
    try {
      // AuthProvider.logout už řeší volání API i přesměrování
      await logout();
      if (typeof setIsMenuOpen === 'function') {
      setIsMenuOpen(false);
      }
    } catch (error) {
      console.error('Logout error:', error);
    }
  };

  // Funkce pro určení avataru podle role a sportu
  const getAvatar = (user) => {
    // Default avatar for demo mode or when user data is empty
    if (!user || !user.role) {
      return '/images/triathlete-avatar.jpg';
    }

    // Use the new utility function
    return getAvatarBySportAndGender(user);
  };

  // Definice položek menu s dynamickými cestami pro trenéra
  const menuItems = [
    {
      name: "Dashboard",
      labelKey: "menu.dashboard",
      getPath: (athleteId) =>
        ["coach", "tester", "testing"].includes(user?.role) && athleteId
          ? `/dashboard/${athleteId}`
          : "/dashboard",
      icon: "/icon/dashboard.svg",
      iconWhite: "/icon/dashboard-white.svg",
      showFor: ["coach", "athlete", "tester", "testing"]
    },
    {
      name: "Testing",
      labelKey: "menu.testing",
      getPath: (athleteId) =>
        ["coach", "tester", "testing"].includes(user?.role) && athleteId
          ? `/testing/${athleteId}`
          : "/testing",
      icon: "/icon/testing.svg",
      iconWhite: "/icon/testing-white.svg",
      showFor: ["coach", "athlete", "tester", "testing"]
    },
    {
      name: "Training Calendar",
      labelKey: "menu.trainingCalendar",
      path: "/training-calendar",
      icon: "/icon/calendar.svg",
      iconWhite: "/icon/calendar-white.svg",
      showFor: ["coach", "athlete"]
     },
    {
      // Athletes plan their own weeks too (the page works for them and the
      // Athlete plan sells it), but the entry was coach-only, so the only way
      // in was a URL or a link buried in the calendar.
      name: "Workout Planner",
      labelKey: "menu.workoutPlanner",
      path: "/workout-planner",
      icon: "/icon/calendar.svg",
      iconWhite: "/icon/calendar-white.svg",
      showFor: ["athlete", "coach", "tester", "testing"]
    },
    {
      name: "Annual Plan",
      labelKey: "menu.annualPlan",
      path: "/annual-training-plan",
      icon: "/icon/calendar.svg",
      iconWhite: "/icon/calendar-white.svg",
      showFor: ["athlete", "coach", "tester", "testing", "admin"]
    },
    {
      name: "Lactate Statistics",
      labelKey: "menu.lactateStatistics",
      path: "/lactate-statistics",
      icon: "/icon/testing.svg",
      iconWhite: "/icon/testing-white.svg",
      showFor: ["coach", "athlete"]
    },
    {
      name: "Training",
      labelKey: "menu.training",
      getPath: (athleteId) => user?.role === "coach" && athleteId ? `/training/${athleteId}` : "/training",
      icon: "/icon/training.svg",
      iconWhite: "/icon/training-white.svg",
      showFor: ["coach", "athlete"]
    },
    {
      name: "Lactate Testing",
      labelKey: "menu.lactateTesting",
      path: "/lactate-testing",
      icon: "/icon/lactate-testing.svg",
      iconWhite: "/icon/lactate-testing-white.svg",
      showFor: ["admin"]
    },
    {
      name: "Athletes",
      labelKey: "menu.athletes",
      path: "/athletes",
      icon: "/icon/athletes.svg",
      iconWhite: "/icon/athletes-white.svg",
      showFor: ["coach", "testing", "tester"]
    },
    {
      name: "Profile",
      labelKey: "menu.profile",
      path: "/profile",
      icon: "/icon/profile.svg",
      iconWhite: "/icon/profile-white.svg",
      showFor: ["coach", "athlete", "tester", "testing"]
    },
    {
      name: "Admin Dashboard",
      labelKey: "menu.adminDashboard",
      path: "/admin",
      icon: "/icon/dashboard.svg",
      iconWhite: "/icon/dashboard-white.svg",
      showFor: ["admin"]
    },
  ];

  return (
    <>
      <motion.div 
        ref={menuRef}
        initial={isDesktop ? false : { x: -300, opacity: 0 }}
        animate={{ 
          x: isDesktop ? 0 : (isMenuOpen ? 0 : -300),
          opacity: isDesktop ? 1 : (isMenuOpen ? 1 : 0)
        }}
        transition={isDesktop ? { duration: 0 } : { 
          type: "spring", 
          stiffness: 300, 
          damping: 30,
          opacity: { duration: 0.2 }
        }}
        className={`safe-top fixed left-0 top-0 z-40 flex h-dvh max-h-dvh w-64 min-w-[16rem] flex-col overflow-hidden bg-white font-sans shadow-md lg:sticky ${!isDesktop && !isMenuOpen ? "pointer-events-none" : ""}`}
      >
        <div 
          className="flex items-center justify-center h-14 border-b border-gray-200 flex-shrink-0"
        >
          <img src={BRAND_LOGO_SRC} alt={t('menu.logoAlt')} className="h-8 w-auto mr-2 object-contain" />
          <span className="text-xl font-bold text-primary">LaChart</span>
        </div>

        {!user?.role ? (
          <GuestIntro />
        ) : (
          <div 
            className="p-4 flex items-center border-b border-gray-200 flex-shrink-0"
          >
            <img
              src={getAvatar(displayUser)} onError={onAvatarError(displayUser)}
              alt={t('menu.avatarAlt')}
              className="w-12 h-12 rounded-full"
              key={displayUser?._id}
            />
            <div className="ml-3">
              <p className="text-sm font-medium text-gray-800">
                {displayUser?.name} {displayUser?.surname}
              </p>
              <p className="text-xs text-gray-500">{displayUser?.email}</p>
            </div>
          </div>
        )}

        <motion.div
          initial={false}
          animate={{ opacity: 1 }}
          transition={{ duration: 0 }}
          className="p-3 pt-0 sm:p-4 sm:pt-0 flex-1 lg:flex-[3] overflow-y-auto min-h-0 [touch-action:pan-y] scrollbar-thin"
          style={{
            WebkitOverflowScrolling: 'touch',
            overscrollBehavior: 'contain',
            scrollbarWidth: 'thin',
            scrollbarColor: '#D1D5DB transparent',
          }}
        >
          {!user?.role ? (
            <GuestMenuList onItemClick={handleMenuItemClick} />
          ) : (
            <>
            <h2 className="mb-2 pt-2 text-base text-gray-700 sm:mb-3 sm:pt-4 sm:text-lg">{t('menu.heading')}</h2>
            <ul className="space-y-2 pb-2">
              {menuItems
                .filter(item => {
                  // Check if user has required role
                  if (item.showFor.includes(user.role)) return true;
                  // Check if item is admin-only and user is admin
                  if (item.showFor.includes("admin") && user?.admin === true) return true;
                  return false;
                })
                .map((item) => (
                  <li
                    key={item.name}
                    data-tour={item.name === 'Testing' ? 'tour-menu-testing' : undefined}
                  >
                    <NavLink
                      to={item.getPath ? item.getPath(effectiveAthleteId) : item.path}
                      onClick={handleMenuItemClick}
                      className={({ isActive }) =>
                        `flex items-center text-sm font-medium py-3 px-3 sm:p-3 rounded-lg touch-manipulation ${
                          isActive
                            ? "bg-primary text-white"
                            : "text-gray-700 hover:bg-gray-100"
                        }`
                      }
                    >
                      {({ isActive }) => (
                        <>
                          <img
                            src={isActive ? item.iconWhite : item.icon}
                            alt={t(item.labelKey)}
                            className="w-5 h-5 mr-2 sm:mr-3 flex-shrink-0"
                          />
                          {t(item.labelKey)}
                        </>
                      )}
                    </NavLink>
                  </li>
                ))}

              {/* The App Store link lives in the header's "Download app" button
                  and in the logged-out menu, where it is reaching someone who
                  does not have the app. Signed-in athletes had already made
                  that choice, so the sidebar no longer asks again. */}
            </ul>
            </>
          )}
        </motion.div>

        {["coach", "tester", "testing"].includes(user?.role) && (
          <div
            data-tour="tour-athletes-sidebar"
            className="p-3 pt-0 sm:p-4 border-t border-gray-200 max-lg:max-h-[min(32vh,14rem)] max-lg:flex-none lg:flex-1 lg:flex-[2] overflow-y-auto min-h-0 lg:max-h-none [touch-action:pan-y] scrollbar-thin"
            style={{
              WebkitOverflowScrolling: 'touch',
              overscrollBehavior: 'contain',
              scrollbarWidth: 'thin',
              scrollbarColor: '#D1D5DB transparent',
            }}
          >
            <h2 className="mb-3 pt-4 text-sm font-bold text-gray-700">{t('menu.athletes')}</h2>
            {loadingAthletes ? (
              <div className="flex items-center gap-2 text-sm text-gray-500 pb-2">
                <span className="inline-block w-3 h-3 border-2 border-primary border-r-transparent rounded-full animate-spin flex-shrink-0" />
                {t('menu.loadingAthletes')}
              </div>
            ) : athletes.length > 0 ? (
              <ul className="space-y-1 pb-2">
                {athletes.map((athlete) => {
                  const isSelected = effectiveAthleteId === athlete._id && currentPath !== 'athletes';
                  const lastTest = athleteStatuses[athlete._id]; // undefined = loading, null = no test
                  const isPending = athlete.invitationPending || athlete.coachLinkStatus === 'pending';
                  return (
                    <li key={athlete._id}>
                      <button
                        onClick={() => handleAthleteClick(athlete._id)}
                        className={`w-full text-left flex items-center gap-2 py-2 px-2 rounded-lg text-sm font-medium transition-colors duration-150 touch-manipulation ${
                          isSelected
                            ? "bg-violet-100 text-violet-700"
                            : "text-gray-700 hover:bg-gray-100"
                        }`}
                      >
                        <div className="relative shrink-0">
                          <img
                            src={getAvatar(athlete)} onError={onAvatarError(athlete)}
                            alt=""
                            className="w-6 h-6 rounded-full"
                          />
                          {/* Status dot — only if we have status data */}
                          {!isPending && lastTest !== undefined && (
                            <span
                              className={`absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full border border-white ${getStatusDot(lastTest)}`}
                            />
                          )}
                          {isPending && (
                            <span className="absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full border border-white bg-amber-400" />
                          )}
                        </div>
                        <span className="truncate min-w-0 flex-1">
                          {athlete.name} {athlete.surname}
                        </span>
                        {isPending && (
                          <span className="text-[9px] bg-amber-100 text-amber-600 rounded px-1 py-0.5 shrink-0">{t('menu.pending')}</span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <div className="text-xs text-gray-400 pb-2">
                {t('menu.noAthletes')}{' '}
                <button
                  onClick={() => { navigate('/athletes'); if (window.innerWidth < LAYOUT_DESKTOP_MIN_PX) setIsMenuOpen(false); }}
                  className="text-primary underline"
                >
                  {t('menu.addOne')}
                </button>
              </div>
            )}
          </div>
        )}

        <div
          className="mt-auto flex-shrink-0 border-t border-gray-200 bg-white lg:bg-transparent"
        >
          {!user?.role ? (
            <GuestMenuFooter onItemClick={handleMenuItemClick} />
          ) : (
            <div className="px-2 py-2 sm:p-4 sm:pt-3">
              {/* Persistent upgrade nudge for free web users — the only ambient
                  reminder that the 2-week trial exists (welcome modal is one-shot).
                  Hidden on native iOS (App Store 3.1.1: no external purchase CTA). */}
              {/* premiumResolved gates this: before the profile loads isPremium
                  is false, so this used to flash at paying users on every
                  navigation. Say nothing until we actually know. */}
              {premiumResolved && !isPremium && !isCapacitorNative() && (
                <button
                  type="button"
                  onClick={() => { navigate('/settings?tab=subscription'); setIsMenuOpen?.(false); }}
                  className="w-full mb-2 flex items-center justify-center gap-2 min-h-[44px] px-3 py-2.5 rounded-lg text-sm font-semibold text-white bg-gradient-to-r from-primary to-violet-500 hover:opacity-90 transition shadow-sm touch-manipulation"
                >
                  <span aria-hidden>🎁</span>
                  <span className="truncate">{t('menu.startTrial')}</span>
                </button>
              )}
              <ul className="grid max-lg:grid-cols-2 max-lg:gap-1 lg:space-y-2">
                <li data-tour="tour-menu-settings" className="min-w-0">
                  <NavLink
                    to="/settings"
                    className={({ isActive }) =>
                      `flex items-center justify-center gap-1.5 sm:justify-start text-xs sm:text-sm font-medium min-h-[44px] px-3 sm:p-3 rounded-lg touch-manipulation ${
                        isActive
                          ? "bg-primary text-white"
                          : "text-gray-700 hover:bg-gray-100"
                      }`
                    }
                  >
                    {({ isActive }) => (
                      <>
                        <img
                          src={isActive ? "/icon/settings-white.svg" : "/icon/settings.svg"}
                          alt=""
                          className="w-4 h-4 sm:w-5 sm:h-5 sm:mr-3 flex-shrink-0"
                        />
                        <span className="truncate">{t('menu.settings')}</span>
                      </>
                    )}
                  </NavLink>
                </li>
                <li className="min-w-0">
                  <NavLink
                    to="/support"
                    className={({ isActive }) =>
                      `flex items-center justify-center gap-1.5 sm:justify-start text-xs sm:text-sm font-medium min-h-[44px] px-3 sm:p-3 rounded-lg touch-manipulation ${
                        isActive
                          ? "bg-primary text-white"
                          : "text-gray-700 hover:bg-gray-100"
                      }`
                    }
                  >
                    {({ isActive }) => (
                      <>
                        <img
                          src={isActive ? "/icon/support-white.svg" : "/icon/support.svg"}
                          alt=""
                          className="w-4 h-4 sm:w-5 sm:h-5 sm:mr-3 flex-shrink-0"
                        />
                        <span className="truncate">{t('menu.support')}</span>
                      </>
                    )}
                  </NavLink>
                </li>
              </ul>
            </div>
          )}

          {user?.role && (
          <div 
            className="border-t border-gray-100 px-2 pb-[max(0.5rem,env(safe-area-inset-bottom,0px))] pt-0 sm:border-t-0 sm:p-4 sm:pb-4 sm:pt-1"
          >
            {(
              <button
                type="button"
                onClick={handleLogout}
                className="flex items-center w-full text-xs sm:text-sm font-medium min-h-[44px] px-3 sm:p-3 rounded-lg text-red-600 hover:bg-red-50 active:bg-red-100 touch-manipulation"
              >
                <img
                  src="/icon/logout.svg"
                  alt=""
                  className="w-4 h-4 sm:w-5 sm:h-5 mr-2 sm:mr-3 flex-shrink-0"
                />
                {t('menu.logOut')}
              </button>
            )}
          </div>
          )}
        </div>
      </motion.div>
      
      <AnimatePresence>
        {isMenuOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="fixed inset-0 bg-black bg-opacity-50 lg:hidden z-30 backdrop-blur-sm"
            onTouchStart={(e) => {
              // Record touch start position to distinguish tap from scroll
              e.currentTarget._touchStartX = e.touches[0]?.clientX ?? 0;
              e.currentTarget._touchStartY = e.touches[0]?.clientY ?? 0;
            }}
            onTouchEnd={(e) => {
              // Only close if the touch didn't move much (it was a tap, not a scroll)
              const dx = Math.abs((e.changedTouches[0]?.clientX ?? 0) - (e.currentTarget._touchStartX ?? 0));
              const dy = Math.abs((e.changedTouches[0]?.clientY ?? 0) - (e.currentTarget._touchStartY ?? 0));
              if (dx < 10 && dy < 10) setIsMenuOpen(false);
            }}
            onClick={() => setIsMenuOpen(false)}
          />
        )}
      </AnimatePresence>
    </>
  );
};

// Memoized: only re-renders if isMenuOpen, user identity, or token changes
export default React.memo(Menu, (prev, next) =>
  prev.isMenuOpen === next.isMenuOpen &&
  prev.token === next.token &&
  prev.user?._id === next.user?._id &&
  prev.user?.role === next.user?.role
);
