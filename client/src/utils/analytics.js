// Enhanced Google Analytics (gtag) helper with comprehensive tracking

import { API_BASE_URL } from '../config/api.config';
import { installNativeGtag } from './nativeAnalyticsTransport';

let initialized = false;

/** 'ios' | 'android' | 'web' — Capacitor injects window.Capacitor in the app. */
function detectPlatform() {
  try {
    const p = window.Capacitor?.getPlatform?.();
    return p === 'ios' || p === 'android' ? p : 'web';
  } catch {
    return 'web';
  }
}

/**
 * Platform & native-app enhancements, applied on every init (web + app):
 *  - user property `app_platform` (web/ios/android) so GA4 reports can segment
 *    the Capacitor app from the browser (GA otherwise shows everything as WEB),
 *  - on native, a stable client_id persisted in localStorage — WKWebView
 *    cookie behaviour on capacitor://localhost is unreliable, and without this
 *    every app launch can look like a brand-new user.
 */
function applyPlatformConfig() {
  const platform = detectPlatform();
  const isNativeApp = platform !== 'web';
  window.gtag('set', 'user_properties', {
    app_platform: platform,
    app_mode: isNativeApp ? 'native_app' : 'web',
  });
  if (isNativeApp) {
    let cid = null;
    try {
      cid = localStorage.getItem('lachart_ga_client_id');
      if (!cid) {
        cid = (window.crypto?.randomUUID?.() || `${Date.now()}.${Math.floor(Math.random() * 1e9)}`);
        localStorage.setItem('lachart_ga_client_id', cid);
      }
    } catch { /* private mode — a per-launch id is still better than none */ }
    // gtag.js cannot send from capacitor://localhost (0 iOS users in GA against
    // 68 in the database), so the app's events go through our server instead.
    installNativeGtag({
      apiBaseUrl: API_BASE_URL,
      clientId: cid || `${Date.now()}.${Math.floor(Math.random() * 1e9)}`,
      userProperties: { app_platform: platform, app_mode: 'native_app' },
    });
  }
}

export function initAnalytics(measurementId) {
  if (initialized || !measurementId) return;
  try {
    // gtag may already be loaded from the HTML snippet — still apply the
    // platform enhancements below (the old code returned early here, which
    // left the native app untagged).
    if (!window.gtag) {
      // Inject gtag script
      const script1 = document.createElement('script');
      script1.async = true;
      script1.src = `https://www.googletagmanager.com/gtag/js?id=${measurementId}`;
      document.head.appendChild(script1);

      const script2 = document.createElement('script');
      script2.innerHTML = `
        window.dataLayer = window.dataLayer || [];
        function gtag(){dataLayer.push(arguments);}
        gtag('js', new Date());
        gtag('config', '${measurementId}', {
          send_page_view: false,
          custom_map: {
            'custom_parameter_1': 'user_type',
            'custom_parameter_2': 'conversion_funnel'
          }
        });
      `;
      document.head.appendChild(script2);
    }

    applyPlatformConfig();
    initialized = true;
  } catch (e) {
    console.error('Analytics initialization failed:', e);
  }
}

// ── Reddit Pixel (paid-ads conversion tracking) ────────────────────────────
// The pixel ID is public (it ships in the client bundle, exactly like the GA
// measurement ID), so we hardcode it as the default — no build-env dependency,
// works on the next deploy. An env var can still override it if needed. Once
// live, Reddit Ads can optimise for real conversions because we fire SignUp on
// registration and Purchase on checkout success — not just clicks.
const REDDIT_PIXEL_ID = process.env.REACT_APP_REDDIT_PIXEL_ID || 'a2_iuvlnwg8sdrk';
let redditInitialized = false;

export function initRedditPixel() {
  if (redditInitialized || !REDDIT_PIXEL_ID) return;
  try {
    /* eslint-disable */
    !function(w,d){if(!w.rdt){var p=w.rdt=function(){p.sendEvent?p.sendEvent.apply(p,arguments):p.callQueue.push(arguments)};p.callQueue=[];var t=d.createElement("script");t.src="https://www.redditstatic.com/ads/pixel.js";t.async=!0;var s=d.getElementsByTagName("script")[0];s.parentNode.insertBefore(t,s)}}(window,document);
    /* eslint-enable */
    window.rdt('init', REDDIT_PIXEL_ID);
    window.rdt('track', 'PageVisit');
    redditInitialized = true;
  } catch (e) {
    console.error('Reddit pixel init failed:', e);
  }
}

/** Fire a Reddit conversion event (no-op until the pixel is initialised). */
export function trackRedditEvent(eventName, params) {
  if (!redditInitialized || !window.rdt) return;
  try {
    if (params) window.rdt('track', eventName, params);
    else window.rdt('track', eventName);
  } catch { /* ignore */ }
}

export function trackPageView(path) {
  if (!initialized || !window.gtag) return;
  window.gtag('event', 'page_view', {
    page_path: path,
    page_title: document.title,
    page_location: window.location.href
  });
}

export function trackEvent(action, params = {}) {
  if (!initialized || !window.gtag) return;
  window.gtag('event', action, {
    ...params,
    timestamp: new Date().toISOString()
  });
}

// --- Google Ads conversions / custom events ---

// Example: dedicated conversion for "Kontakt na ten stránky" from Google Ads
export function trackAdsConversionKontakt(params = {}) {
  if (!initialized || !window.gtag) return;
  window.gtag('event', 'ads_conversion_Kontakt_Na_ten_str_nky__1', {
    ...params,
  });
}

// Enhanced tracking functions for key metrics

export function trackUserRegistration(method, userRole = 'athlete') {
  trackEvent('user_registration', {
    method: method, // 'email', 'google', 'facebook'
    user_role: userRole,
    event_category: 'user_engagement',
    event_label: 'registration_completed'
  });
  // Reddit Ads conversion — every registration path funnels through here.
  trackRedditEvent('SignUp');
  // Google Ads conversion — fire once on a real conversion (registration),
  // not on every page view.
  trackAdsConversionKontakt();
}

export function trackDemoUsage(action, details = {}) {
  trackEvent('demo_usage', {
    action: action, // 'page_view', 'test_completed', 'cta_click'
    ...details,
    event_category: 'demo_engagement',
    user_type: 'anonymous'
  });
}

export function trackConversionFunnel(step, details = {}) {
  trackEvent('conversion_funnel', {
    funnel_step: step, // 'demo_view', 'demo_complete', 'signup_start', 'signup_complete', 'login'
    ...details,
    event_category: 'conversion',
    conversion_funnel: step
  });
}

export function trackLactateTestCompletion(testData = {}) {
  trackEvent('lactate_test_completed', {
    test_type: testData.sport || 'unknown',
    stages_count: testData.stages || 0,
    has_results: testData.hasResults || false,
    event_category: 'feature_usage',
    event_label: 'lactate_analysis'
  });
}

export function trackGuideInteraction(action, section = '') {
  trackEvent('guide_interaction', {
    action: action, // 'view', 'scroll', 'section_click', 'cta_click'
    section: section,
    event_category: 'content_engagement',
    event_label: 'lactate_guide'
  });
}

export function trackFeatureUsage(feature, action, details = {}) {
  trackEvent('feature_usage', {
    feature: feature, // 'dashboard', 'testing', 'training', 'athletes'
    action: action, // 'view', 'create', 'edit', 'delete'
    ...details,
    event_category: 'feature_engagement'
  });
}

export function trackError(error, context = {}) {
  trackEvent('error_occurred', {
    error_type: error.type || 'unknown',
    error_message: error.message || 'Unknown error',
    page: context.page || window.location.pathname,
    user_agent: navigator.userAgent,
    event_category: 'error_tracking'
  });
}

// ── Business events (subscription funnel + feature adoption) ────────────────

/** User clicked through to Stripe checkout. GA4 recommended event name. */
export function trackCheckoutStarted(plan, source) {
  trackEvent('begin_checkout', {
    plan: plan || 'pro',
    source, // 'upgrade_modal' | 'welcome_paywall' | 'about_page' | 'settings'
    event_category: 'subscription',
  });
}

/**
 * Checkout completed — user returned from Stripe with an active subscription.
 * GA4 recommended event name `purchase`. Closes the funnel:
 * paywall shown → begin_checkout → purchase.
 */
export function trackPurchase({ plan, value, currency = 'EUR' } = {}) {
  trackEvent('purchase', {
    plan: plan || 'unknown',
    value: Number.isFinite(Number(value)) ? Number(value) : undefined,
    currency,
    event_category: 'subscription',
  });
  // Reddit Ads conversion — lets Reddit optimise for paying subscribers.
  trackRedditEvent('Purchase', Number.isFinite(Number(value))
    ? { currency, value: Number(value) }
    : undefined);
}

/** Strava / Garmin / Apple Health successfully connected. */
export function trackIntegrationConnected(provider) {
  trackEvent('integration_connected', {
    provider, // 'strava' | 'garmin' | 'apple_health'
    event_category: 'feature_usage',
  });
}

/** Lactate report PDF downloaded; `branded` = coach logo/name applied. */
export function trackPdfReportExported({ branded = false } = {}) {
  trackEvent('pdf_report_exported', {
    branded: branded ? 'branded' : 'default',
    event_category: 'feature_usage',
  });
}

/** New-user feature tour finished or dismissed. */
export function trackFeatureTourClosed(lastStep) {
  trackEvent('feature_tour_closed', {
    last_step: lastStep ?? null,
    event_category: 'onboarding',
  });
}


