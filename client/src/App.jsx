import React, { useState, useMemo, useEffect, Suspense, lazy } from 'react';
import { Helmet } from 'react-helmet';
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import { GoogleOAuthProvider } from '@react-oauth/google';
import { AuthProvider, useAuth } from './context/AuthProvider';
import useLanguageSync from './i18n/useLanguageSync';
import { NotificationProvider } from './context/NotificationContext';
import { WorkoutSessionProvider } from './context/WorkoutSessionContext';
import WorkoutResumeBanner from './components/WorkoutExecution/WorkoutResumeBanner';
import { TrainingProvider } from './context/TrainingContext';
import { CategoryProvider } from './context/CategoryContext';
import { AthleteSelectionProvider } from './context/AthleteSelectionContext';
import Layout from './components/Layout';
import ImpersonationBar from './components/ImpersonationBar';
import ProtectedRoute from './components/ProtectedRoute';
import { useLocation } from 'react-router-dom';
import { initAnalytics, initRedditPixel, trackPageView } from './utils/analytics';
import { isCapacitorNative } from './utils/isNativeApp';
import UpgradeModal from './components/UpgradeModal';
import { trackEvent } from './utils/analytics';
import { BRAND_LOGO_SRC } from './constants/brandLogo';
import './App.css';

/** Nativní Capacitor (iOS/Android) — `/` = login. Ve webovém prohlížeči zůstává About. */

// Lazy load all pages for code splitting and faster initial load
const LoginPage = lazy(() => import('./pages/LoginPage'));
const EmailLoginPage = lazy(() => import('./pages/EmailLoginPage'));
const Dashboard = lazy(() => import('./pages/DashboardPage'));
const Testing = lazy(() => import('./pages/TestingPage'));
const Training = lazy(() => import('./pages/TrainingPage'));
const Athletes = lazy(() => import('./pages/AthletesPage'));
const Profile = lazy(() => import('./pages/ProfilePage'));
const Settings = lazy(() => import('./pages/SettingsPage'));
const Support = lazy(() => import('./pages/SupportPage'));
const FeatureGuide = lazy(() => import('./pages/FeatureGuidePage'));
const SignUpPage = lazy(() => import('./pages/SignUpPage'));
const AthleteProfile = lazy(() => import('./components/AthleteProfile'));
const ForgotPasswordPage = lazy(() => import('./pages/ForgotPasswordPage'));
const ResetPasswordPage = lazy(() => import('./pages/ResetPasswordPage'));
const CompleteRegistrationPage = lazy(() => import('./pages/CompleteRegistrationPage'));
const VerifyEmailPage = lazy(() => import('./pages/VerifyEmailPage'));
const ResendVerificationPage = lazy(() => import('./pages/ResendVerificationPage'));
const AcceptInvitationPage = lazy(() => import('./pages/AcceptInvitationPage'));
const TrainingDetailPage = lazy(() => import('./pages/TrainingDetailPage'));
const TrainingHistory = lazy(() => import('./components/TrainingHistory'));
const AcceptCoachInvitation = lazy(() => import('./pages/AcceptCoachInvitation'));
const TestingWithoutLogin = lazy(() => import('./pages/TestingWithoutLogin'));
const About = lazy(() => import('./pages/About'));
const ForCoaches = lazy(() => import('./pages/ForCoaches'));
const Tutorials = lazy(() => import('./pages/Tutorials'));
const Documentation = lazy(() => import('./pages/Documentation'));
const LactateGuide = lazy(() => import('./pages/LactateGuide'));
const BlogIndex = lazy(() => import('./pages/blog/BlogIndex'));
const HowLaChartCalculates = lazy(() => import('./pages/blog/HowLaChartCalculates'));
const LactateTestingProtocolGuide = lazy(() => import('./pages/blog/LactateTestingProtocolGuide'));
const Lt1VsLt2TrainingZones = lazy(() => import('./pages/blog/Lt1VsLt2TrainingZones'));
const OblaDmaxIatMethodsCompared = lazy(() => import('./pages/blog/OblaDmaxIatMethodsCompared'));
const LactateTestAtHome = lazy(() => import('./pages/blog/LactateTestAtHome'));
const LactateTestInterpretation = lazy(() => import('./pages/blog/LactateTestInterpretation'));
const FtpVsLt2 = lazy(() => import('./pages/blog/FtpVsLt2'));
const BestLactateAnalyzer2026 = lazy(() => import('./pages/blog/BestLactateAnalyzer2026'));
const Zone2TrainingLactate = lazy(() => import('./pages/blog/Zone2TrainingLactate'));
const LactateThresholdHeartRate = lazy(() => import('./pages/blog/LactateThresholdHeartRate'));
const LactateTestingSoftwareForCoaches = lazy(() => import('./pages/blog/LactateTestingSoftwareForCoaches'));
const WhatIsVlamax = lazy(() => import('./pages/blog/WhatIsVlamax'));
const GarminLactateThresholdAccuracy = lazy(() => import('./pages/blog/GarminLactateThresholdAccuracy'));
const BloodLactateLevelsDuringExercise = lazy(() => import('./pages/blog/BloodLactateLevelsDuringExercise'));
const HowOftenLactateTest = lazy(() => import('./pages/blog/HowOftenLactateTest'));
const CriticalPowerVsFtpVsLthr = lazy(() => import('./pages/blog/CriticalPowerVsFtpVsLthr'));
const TrainingPeaksAlternatives = lazy(() => import('./pages/blog/TrainingPeaksAlternatives'));
const AdminDashboard = lazy(() => import('./pages/AdminDashboard'));
const WorkoutPlannerPage = lazy(() => import('./pages/WorkoutPlannerPage'));
const ForTestersPage = lazy(() => import('./pages/ForTesters'));
const ForAthletesPage = lazy(() => import('./pages/ForAthletes'));
const FeaturesIndex = lazy(() => import('./pages/features/FeaturesIndex'));
const FeaturePage = lazy(() => import('./pages/features/FeaturePage'));
const ComparisonPage = lazy(() => import('./pages/compare/ComparisonPage'));
const HealthPage = lazy(() => import('./pages/HealthPage'));
const AtpPage = lazy(() => import('./pages/AtpPage'));
const WorkoutExecutionPage = lazy(() => import('./pages/WorkoutExecutionPage'));
const FitAnalysisPage = lazy(() => import('./pages/FitAnalysisPage'));
const LactateTestingPage = lazy(() => import('./pages/LactateTestingPage'));
const LactateStatisticsPage = lazy(() => import('./pages/LactateStatisticsPage'));
const YearInSport = lazy(() => import('./pages/YearInSportPage'));
const Privacy = lazy(() => import('./pages/Privacy'));
const Terms = lazy(() => import('./pages/Terms'));
// Loading component for Suspense fallback
const PageLoader = () => (
  <div className="flex items-center justify-center min-h-screen bg-white">
    <div className="text-center">
      <img src={BRAND_LOGO_SRC} alt="LaChart" className="h-16 w-auto mx-auto mb-6 object-contain" />
      <div className="inline-block animate-spin rounded-full h-10 w-10 border-b-2 border-primary" />
      {isCapacitorNative() ? null : <p className="mt-4 text-gray-600">Loading...</p>}
    </div>
  </div>
);

/** Load Vercel trackers after idle so they do not compete with first paint / main bundle parse. */
function DeferredVercelTrackers() {
  const [mods, setMods] = useState(null);

  useEffect(() => {
    if (isCapacitorNative() || process.env.NODE_ENV !== 'production') return undefined;
    let cancelled = false;
    let idleId;
    let timeoutId;
    const load = () => {
      Promise.all([
        import('@vercel/analytics/react'),
        import('@vercel/speed-insights/react')
      ])
        .then(([a, s]) => {
          if (cancelled) return;
          setMods({ Analytics: a.Analytics, SpeedInsights: s.SpeedInsights });
        })
        .catch(() => {});
    };
    if (typeof requestIdleCallback !== 'undefined') {
      idleId = requestIdleCallback(() => load(), { timeout: 8000 });
    } else {
      timeoutId = setTimeout(load, 4000);
    }
    return () => {
      cancelled = true;
      if (idleId != null) cancelIdleCallback(idleId);
      if (timeoutId != null) clearTimeout(timeoutId);
    };
  }, []);

  if (isCapacitorNative() || !mods) return null;
  const { Analytics, SpeedInsights } = mods;
  return (
    <>
      <Analytics />
      <SpeedInsights />
    </>
  );
}


// Root route ("/"). On web this is the marketing About page. In the native app
// "/" used to be the LoginPage unconditionally — so opening the app from the
// widget (which routes to "/?openActivity=…") briefly flashed the login screen
// even when signed in. This guards it: while the session is still hydrating we
// show the loader, when signed in we go straight to the dashboard (preserving
// any ?openActivity deep-link), and only show the login when truly logged out.
/** Keeps the app language and the account's saved language in step. */
function LanguageSync() {
  const { user } = useAuth();
  useLanguageSync(user);
  return null;
}

function NativeSplashGate() {
  const { loading } = useAuth();

  useEffect(() => {
    if (!isCapacitorNative() || loading) return;
    import('./native/initCapacitorShell')
      .then((m) => m.hideAppSplash?.())
      .catch(() => {});
  }, [loading]);

  return null;
}

function RootRoute() {
  const { isAuthenticated, loading } = useAuth();
  const location = useLocation();

  if (!isCapacitorNative()) return <About />;
  if (loading) return <PageLoader />;
  if (isAuthenticated) {
    if (location.search.includes('openActivity')) {
      return <Navigate to={`/dashboard${location.search}`} replace />;
    }
    let last = null;
    try { last = localStorage.getItem('lastRoute'); } catch { /* ignore */ }
    const target = last && !['/', '/login', '/signup'].includes(last) ? last : '/dashboard';
    return <Navigate to={target} replace />;
  }
  return <LoginPage />;
}

function AppRoutes() {
  const [isMenuOpen, setIsMenuOpen] = useState(true);
  const location = useLocation();

  // A paid feature the server refused (services/api.js raises the event for
  // any 403 the calling screen does not handle itself). This used to navigate
  // the web to the subscription tab — throwing away whatever the athlete was
  // in the middle of — and on iOS to do nothing at all, so the moment someone
  // reached for a paid feature was the one moment no offer was made. The
  // upgrade sheet now opens in place on both; on iOS it sells through the
  // App Store.
  const [premiumOffer, setPremiumOffer] = useState(null);
  React.useEffect(() => {
    const offer = (e) => {
      const d = e?.detail || {};
      const feature = premiumFeatureName(d);
      const requiredPlan = d.suggestedPlan === 'pro' ? 'pro' : d.suggestedPlan ? 'coach' : 'pro';
      setPremiumOffer({ feature, requiredPlan });
      trackEvent('premium_gate_shown', { feature: d.feature || d.quota || 'unknown', code: d.code || null });
    };
    window.addEventListener('app:premium-required', offer);
    return () => window.removeEventListener('app:premium-required', offer);
  }, []);

  // Memoize the Layout component to prevent unnecessary re-renders
  const LayoutWithProps = useMemo(() => (
    <Layout isMenuOpen={isMenuOpen} setIsMenuOpen={setIsMenuOpen} />
  ), [isMenuOpen]);

  // Track page views on route change. (The Google Ads conversion is NOT fired
  // here — it used to fire on every /dashboard|/testing|/training view, i.e.
  // once per page load, which flooded the conversion with ~1.7k false hits.
  // It now fires once, on a real conversion: see trackUserRegistration.)
  React.useEffect(() => {
    trackPageView(location.pathname + location.search);
  }, [location.pathname, location.search]);

  // Browser-style scroll-to-top on route change. Without this, clicking
  // "Sign up" from the bottom of /about lands /signup pre-scrolled to the
  // same Y offset, which reads as "the page didn't load". Skip when the URL
  // includes a `#hash` — those navigations are explicitly targeting an
  // anchor on the same page (e.g. About's "App", "Pricing" nav links).
  React.useEffect(() => {
    if (location.hash) return;
    // RAF so the scroll happens after React has committed the new route's
    // DOM — otherwise the browser scrolls the OUTGOING page right before
    // it unmounts, which is invisible to the user.
    requestAnimationFrame(() => window.scrollTo(0, 0));
  }, [location.pathname, location.hash]);

  // Save current route to localStorage (only for protected routes)
  React.useEffect(() => {
    const publicRoutes = [
      '/',
      '/about',
      '/privacy',
      '/login',
      '/signup',
      '/lactate-curve-calculator',
      '/ftp-calculator',
      '/vo2max-calculator',
      '/race-predictor',
      '/tss-calculator',
      '/training-zones-calculator',
      '/zone2-calculator',
      '/heat-altitude-calculator',
      '/weight-calculator',
      '/forgot-password',
      '/documentation',
      '/lactate-guide',
    ];
    
    const isPublicRoute = publicRoutes.some(route => 
      location.pathname === route || 
      location.pathname.startsWith('/reset-password/') ||
      location.pathname.startsWith('/blog/') ||
      location.pathname.startsWith('/verify-email/') ||
      location.pathname === '/resend-verification' ||
      location.pathname.startsWith('/complete-registration/') ||
      location.pathname.startsWith('/accept-invitation/') ||
      location.pathname.startsWith('/accept-coach-invitation/')
    );

    // Only save protected routes. The yearly story is something you open, not
    // a place the app should reopen on.
    if (!isPublicRoute && location.pathname !== '/year-in-sport') {
      const routeToSave = location.pathname + location.search;
      localStorage.setItem('lastRoute', routeToSave);
    }
  }, [location.pathname, location.search]);


  return (
    <Suspense 
      fallback={<PageLoader />}
    >
      <Routes>
        {/* Veřejné routy */}
        <Route path="/" element={<RootRoute />} />
        <Route path="/about" element={<About />} />
        <Route path="/for-testers" element={<ForTestersPage />} />
        <Route path="/for-athletes" element={<ForAthletesPage />} />
        <Route path="/for-coaches" element={<ForCoaches />} />
        <Route path="/features" element={<FeaturesIndex />} />
        <Route path="/features/:slug" element={<FeaturePage />} />
        {/* Comparison pages own a top-level URL each, so the search term the
            reader typed is the path they land on. Add new ones to
            comparisonCatalog, then to PRERENDER_ROUTES and sitemap-main.xml. */}
        <Route path="/trainingpeaks-alternative" element={<ComparisonPage slug="trainingpeaks-alternative" />} />
        <Route path="/coachbox-alternative" element={<ComparisonPage slug="coachbox-alternative" />} />
        <Route path="/lachart-vs-trainingpeaks" element={<ComparisonPage slug="lachart-vs-trainingpeaks" />} />
        <Route path="/how-to-use" element={<Tutorials />} />
        <Route path="/tutorials" element={<Tutorials />} />
        <Route path="/privacy" element={<Privacy />} />
        <Route path="/terms" element={<Terms />} />
        <Route path="/login" element={<LoginPage />} />
        {/* One-click sign-in landing for email CTAs — reads the token from the
            URL fragment, then forwards to the page the email promised. */}
        <Route path="/auth/email-login" element={<EmailLoginPage />} />
        <Route path="/signup" element={<SignUpPage />} />
        <Route path="/lactate-curve-calculator" element={<TestingWithoutLogin />} />
        <Route path="/ftp-calculator" element={<TestingWithoutLogin />} />
        <Route path="/vo2max-calculator" element={<TestingWithoutLogin />} />
        <Route path="/race-predictor" element={<TestingWithoutLogin />} />
        <Route path="/tss-calculator" element={<TestingWithoutLogin />} />
        <Route path="/training-zones-calculator" element={<TestingWithoutLogin />} />
        <Route path="/zone2-calculator" element={<TestingWithoutLogin />} />
        <Route path="/heat-altitude-calculator" element={<TestingWithoutLogin />} />
        <Route path="/weight-calculator" element={<TestingWithoutLogin />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password/:token" element={<ResetPasswordPage />} />
        <Route path="/verify-email/:token" element={<VerifyEmailPage />} />
        <Route path="/resend-verification" element={<ResendVerificationPage />} />
        <Route path="/complete-registration/:token" element={<CompleteRegistrationPage />} />
        <Route path="/accept-invitation/:token" element={<AcceptInvitationPage />} />
        <Route path="/accept-coach-invitation/:token" element={<AcceptCoachInvitation />} />
        <Route path="/documentation" element={<Documentation />} />
        <Route path="/lactate-guide" element={<BlogIndex />} />
        <Route path="/lactate-guide/classic" element={<LactateGuide />} />
        <Route path="/blog/how-lachart-calculates-lt1-lt2" element={<HowLaChartCalculates />} />
        <Route path="/blog/lactate-testing-protocol-guide" element={<LactateTestingProtocolGuide />} />
        <Route path="/blog/lt1-vs-lt2-training-zones" element={<Lt1VsLt2TrainingZones />} />
        <Route path="/blog/obla-dmax-iat-methods-compared" element={<OblaDmaxIatMethodsCompared />} />
        <Route path="/blog/lactate-test-at-home" element={<LactateTestAtHome />} />
        <Route path="/blog/lactate-test-interpretation" element={<LactateTestInterpretation />} />
        <Route path="/blog/ftp-vs-lt2" element={<FtpVsLt2 />} />
        <Route path="/blog/best-lactate-analyzer-2026" element={<BestLactateAnalyzer2026 />} />
        <Route path="/blog/zone-2-training-lactate" element={<Zone2TrainingLactate />} />
        <Route path="/blog/lactate-threshold-heart-rate" element={<LactateThresholdHeartRate />} />
        <Route path="/blog/lactate-testing-software-for-coaches" element={<LactateTestingSoftwareForCoaches />} />
        <Route path="/blog/what-is-vlamax" element={<WhatIsVlamax />} />
        <Route path="/blog/garmin-lactate-threshold-accuracy" element={<GarminLactateThresholdAccuracy />} />
        <Route path="/blog/blood-lactate-levels-during-exercise" element={<BloodLactateLevelsDuringExercise />} />
        <Route path="/blog/how-often-lactate-test" element={<HowOftenLactateTest />} />
        <Route path="/blog/critical-power-vs-ftp-vs-lthr" element={<CriticalPowerVsFtpVsLthr />} />
        <Route path="/blog/trainingpeaks-alternatives" element={<TrainingPeaksAlternatives />} />

        {/* Full screen, so outside the Layout: no menu, no tab bar */}
        <Route path="/year-in-sport" element={<ProtectedRoute><YearInSport /></ProtectedRoute>} />

        {/* Chráněné routy s Layoutem */}
        <Route
          element={
            <ProtectedRoute>
              {LayoutWithProps}
            </ProtectedRoute>
          }
        >
          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/profile" element={<Profile />} />
          <Route path="/profile/:athleteId" element={<Profile />} />
          <Route 
            path="/training-comparison/:title" 
            element={
              <ProtectedRoute allowedRoles={['coach', 'athlete']}>
                <TrainingDetailPage />
              </ProtectedRoute>
            } 
          />
          <Route 
            path="/training" 
            element={
              <ProtectedRoute allowedRoles={['coach', 'athlete', 'tester', 'testing']}>
                <Training />
              </ProtectedRoute>
            } 
          />
          <Route path="/testing" element={<Testing />} />
          <Route 
            path="/lactate-testing" 
            element={
              <ProtectedRoute allowedRoles={['admin']}>
                <LactateTestingPage />
              </ProtectedRoute>
            } 
          />
          {/* Coach viewing athlete: /training-calendar/:athleteId/:activityId — must be before single-param route */}
          <Route
            path="/training-calendar/:athleteId/:activityId"
            element={
              <ProtectedRoute allowedRoles={['coach', 'athlete', 'tester', 'testing']}>
                <FitAnalysisPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/training-calendar/:activityId?"
            element={
              <ProtectedRoute allowedRoles={['coach', 'athlete', 'tester', 'testing']}>
                <FitAnalysisPage />
              </ProtectedRoute>
            }
          />
          <Route 
            path="/lactate-statistics" 
            element={<LactateStatisticsPage />}
          />
          <Route path="/workout-planner" element={<WorkoutPlannerPage />} />
          <Route path="/annual-training-plan" element={<AtpPage />} />
          <Route path="/workout-execution/:plannedWorkoutId" element={<WorkoutExecutionPage />} />
          <Route path="/health" element={<HealthPage />} />
          <Route path="/athletes" element={<Athletes />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="/support" element={<Support />} />
          <Route path="/guide" element={<FeatureGuide />} />
          <Route path="/admin" element={<AdminDashboard />} />
          <Route path="/athlete-profile/:id" element={<Profile />} />
          <Route path="/dashboard/:athleteId?" element={<Dashboard />} />
          <Route 
            path="/training/:athleteId?" 
            element={
              <ProtectedRoute allowedRoles={['coach', 'athlete', 'tester', 'testing']}>
                <Training />
              </ProtectedRoute>
            } 
          />
          <Route path="/testing/:athleteId?" element={<Testing />} />
          <Route 
            path="/athlete/:athleteId" 
            element={
              <ProtectedRoute allowedRoles={['coach', 'testing', 'tester']}>
                <AthleteProfile />
              </ProtectedRoute>
            } 
          />
          <Route 
            path="/training-history/:title" 
            element={
              <ProtectedRoute allowedRoles={['coach', 'athlete']}>
                <TrainingHistory />
              </ProtectedRoute>
            } 
          />
        </Route>

        {/* Fallback route */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <UpgradeModal
        isOpen={premiumOffer != null}
        onClose={() => setPremiumOffer(null)}
        feature={premiumOffer?.feature}
        requiredPlan={premiumOffer?.requiredPlan || 'pro'}
      />
    </Suspense>
  );
}

/** Server gate key → the feature name UpgradeModal shows (keys in content.json). */
const PREMIUM_FEATURE_NAMES = {
  plan_workouts: 'Workout Planning',
  plan_for_athletes: 'Workout Planning',
  unlimited_tests: 'Unlimited lactate tests',
  test_history: 'Test History',
  pdf_export: 'PDF Report Export',
  unlimited_pdf: 'Unlimited PDF report generation',
  pdf_branding: 'PDF Report Branding',
  manage_athletes: 'Multiple Athletes',
  coach_dashboard: 'Multiple Athletes',
};

function premiumFeatureName(detail) {
  return PREMIUM_FEATURE_NAMES[detail.feature]
    || (detail.code === 'QUOTA_EXCEEDED' && /test/i.test(String(detail.quota || '')) ? 'Unlimited lactate tests' : null)
    || 'This feature';
}

/**
 * Site-wide <head> defaults, and the thing that makes react-helmet work at all.
 *
 * Every page-level <Helmet> in this app lives inside a React.lazy route
 * component. react-helmet (via react-side-effect) does not flush to the DOM
 * when its first-ever instance mounts inside a Suspense boundary during
 * hydration — so the very first Helmet on a cold page load was silently
 * dropped. On a normal SPA visit nobody noticed, because the *next* navigation
 * flushed fine. On a pre-render, though, there is only ever that first mount:
 * every file scripts/prerender.js wrote shipped the static index.html <title>,
 * no canonical and no per-route description — exactly the failure that script
 * exists to prevent.
 *
 * This instance mounts eagerly, outside the lazy boundary, and primes the side
 * effect. Page-level Helmets still win by depth, so nothing here overrides a
 * route that sets its own; routes that set none inherit these values instead of
 * whatever the previously-visited route left behind.
 *
 * Keep the values in step with public/index.html's og:* tags. Do not remove
 * without re-checking a pre-rendered file for a per-route <title>.
 */
function HeadDefaults() {
  return (
    <Helmet>
      <title>LaChart – Lactate Curve Calculator &amp; Testing App</title>
      <meta
        name="description"
        content="Professional lactate testing and analysis for athletes and coaches. Calculate lactate thresholds (LT1, LT2, OBLA, IAT) and discover optimal training zones."
      />
      {/* These used to sit statically in public/index.html, where react-helmet
          could not replace them — it appends, so every page that set its own
          og:title ended up with two, the generic one first. Social crawlers
          take the first match, so every LaChart URL shared to Facebook,
          LinkedIn, Slack or X previewed as the homepage. Managed here, helmet
          dedupes by property and a page's own tags win. */}
      <meta property="og:type" content="website" />
      <meta property="og:site_name" content="LaChart" />
      <meta property="og:title" content="LaChart – Lactate Curve Calculator &amp; Testing App" />
      <meta property="og:description" content="Professional lactate testing and analysis for athletes and coaches. Calculate lactate thresholds (LT1, LT2, OBLA, IAT) and discover optimal training zones." />
      <meta property="og:image" content="https://lachart.net/images/lachart-og.png" />
      <meta property="og:image:width" content="1200" />
      <meta property="og:image:height" content="630" />
      <meta property="og:image:alt" content="LaChart — lactate curve and training platform" />
      <meta property="og:url" content="https://lachart.net/" />
      <meta name="twitter:card" content="summary_large_image" />
      <meta name="twitter:title" content="LaChart – Lactate Curve Calculator &amp; Testing App" />
      <meta name="twitter:description" content="Professional lactate testing and analysis for athletes and coaches. Calculate lactate thresholds and discover optimal training zones." />
      <meta name="twitter:image" content="https://lachart.net/images/lachart-og.png" />
    </Helmet>
  );
}

function App() {
  const isProd = process.env.NODE_ENV === 'production';

  useEffect(() => {
    let cancelled = false;
    if (!isCapacitorNative()) return undefined;
    document.documentElement.classList.add('capacitor-native');
    import('./native/initCapacitorShell')
      .then((m) => {
        if (!cancelled) return m.initCapacitorShell();
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // Memoize the GoogleOAuthProvider configuration
  const googleOAuthConfig = useMemo(() => ({
    clientId: process.env.REACT_APP_GOOGLE_CLIENT_ID,
    onScriptLoadError: () => console.error('Failed to load Google OAuth script'),
    // Don't log success every time to keep console clean
    onScriptLoadSuccess: () => {},
    auto_select: false,
    cancel_on_tap_outside: true,
    useOneTap: false,
    nonce: crypto.randomUUID()
  }), []);

  const coreApp = (
    <CategoryProvider>
      <HeadDefaults />
      <NotificationProvider>
        <AuthProvider>
          <NativeSplashGate />
          <LanguageSync />
          <AthleteSelectionProvider>
          <TrainingProvider>
            <WorkoutSessionProvider>
              {/* GA runs in the native app too — analytics.js tags hits with
                  app_platform (ios/android/web) and a stable client_id. */}
              {isProd && initAnalytics('G-HNHPQH30BL')}
              {isProd && initRedditPixel()}
              {/* Above every page, so it is never unclear whose account is on
                  screen while an admin is borrowing one. */}
              <ImpersonationBar />
              <AppRoutes />
              {/* Floating "return to active workout" pill — renders only when
                  a session is live and the user is on a non-execution route.
                  Lives at app root so it shows above every page including
                  the native shell layout. */}
              <WorkoutResumeBanner />
              {isProd && <DeferredVercelTrackers />}
            </WorkoutSessionProvider>
          </TrainingProvider>
          </AthleteSelectionProvider>
        </AuthProvider>
      </NotificationProvider>
    </CategoryProvider>
  );

  return (
    <Router>
      {isCapacitorNative() ? (
        coreApp
      ) : (
        <GoogleOAuthProvider {...googleOAuthConfig}>{coreApp}</GoogleOAuthProvider>
      )}
    </Router>
  );
}

export default App; 