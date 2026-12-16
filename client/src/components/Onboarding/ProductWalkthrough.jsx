import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Joyride, { ACTIONS, EVENTS, STATUS } from 'react-joyride';
import { useNavigate } from 'react-router-dom';
import api from '../../services/api';
import { LAYOUT_DESKTOP_MIN_PX } from '../../constants/layoutBreakpoints';
import { useTranslation } from '../../i18n';

const COACH_LIKE = ['coach', 'tester', 'testing'];
const WALKTHROUGH_DISMISSED_KEY = 'lachart:walkthroughDismissed';

async function persistWalkthroughDone() {
  try {
    const res = await api.put('/user/edit-profile', { onboarding: { walkthroughDone: true } });
    if (res.data) {
      window.dispatchEvent(new CustomEvent('userUpdated', { detail: res.data }));
    }
  } catch (e) {
    console.error('Tour: could not save completion', e);
  }
}

function stepContent(title, body) {
  return (
    <div className="text-left max-w-sm">
      {title ? <p className="font-bold text-gray-900 mb-2">{title}</p> : null}
      <p className="text-sm text-gray-700 leading-relaxed">{body}</p>
    </div>
  );
}

/**
 * Interactive app tour (react-joyride). Copy lives in locales/<lang>/onboarding.json. Tooltips point at real UI (`data-tour` targets).
 * Overlay is disabled so the page is not dimmed and stays fully clickable during the tour.
 * Completion: user.onboarding.walkthroughDone (server).
 */
const ProductWalkthrough = ({ open, onClose, userRole }) => {
  const navigate = useNavigate();
  const { t } = useTranslation('onboarding');
  const roleLower = String(userRole || '').toLowerCase();
  const isCoachLike = COACH_LIKE.includes(roleLower);

  // On phones/tablets the left navigation is an off-canvas drawer, so any tour
  // step that spotlights a sidebar element (e.g. the athlete list) would point
  // at a hidden, off-screen node and render a broken highlight. We detect the
  // small layout and swap those steps for centered, descriptive cards instead.
  const [isMobile, setIsMobile] = useState(
    typeof window !== 'undefined' ? window.innerWidth < LAYOUT_DESKTOP_MIN_PX : false
  );
  useEffect(() => {
    const onResize = () => setIsMobile(window.innerWidth < LAYOUT_DESKTOP_MIN_PX);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const steps = useMemo(() => {
    if (isCoachLike) {
      return [
        {
          target: 'body',
          placement: 'center',
          disableBeacon: true,
          content: stepContent(
            t('coachTour.welcome.title'),
            t('coachTour.welcome.body')
          ),
        },
        {
          target: '[data-tour="tour-add-athlete"]',
          placement: 'bottom',
          disableBeacon: true,
          spotlightClicks: true,
          content: stepContent(
            t('coachTour.addAthlete.title'),
            t('coachTour.addAthlete.body')
          ),
        },
        isMobile
          ? {
              target: 'body',
              placement: 'center',
              disableBeacon: true,
              content: stepContent(
                t('coachTour.selectAthlete.title'),
                t('coachTour.selectAthlete.bodyMobile')
              ),
            }
          : {
              target: '[data-tour="tour-athletes-sidebar"]',
              placement: 'right',
              disableBeacon: true,
              spotlightClicks: true,
              content: stepContent(
                t('coachTour.selectAthlete.title'),
                t('coachTour.selectAthlete.body')
              ),
            },
        {
          target: '[data-tour="tour-new-testing"]',
          placement: 'left',
          disableBeacon: true,
          spotlightClicks: true,
          content: stepContent(
            t('coachTour.newTesting.title'),
            t('coachTour.newTesting.body')
          ),
        },
        {
          target: '[data-tour="tour-create-test-form"]',
          placement: 'top',
          disableBeacon: true,
          spotlightClicks: true,
          content: stepContent(
            t('coachTour.createTest.title'),
            t('coachTour.createTest.body')
          ),
        },
        {
          target: '[data-tour="tour-live-curve-preview"]',
          placement: 'bottom',
          disableBeacon: true,
          spotlightClicks: true,
          content: stepContent(
            t('coachTour.liveCurve.title'),
            t('coachTour.liveCurve.body')
          ),
        },
        {
          target: '[data-tour="tour-test-details"]',
          placement: 'bottom',
          disableBeacon: true,
          spotlightClicks: true,
          content: stepContent(
            t('coachTour.testDetails.title'),
            t('coachTour.testDetails.body')
          ),
        },
        {
          target: '[data-tour="tour-measurements-table"]',
          placement: 'top',
          disableBeacon: true,
          spotlightClicks: true,
          content: stepContent(
            t('coachTour.rows.title'),
            t('coachTour.rows.body')
          ),
        },
        {
          target: '[data-tour="tour-add-interval"]',
          placement: 'top',
          disableBeacon: true,
          spotlightClicks: true,
          content: stepContent(
            t('coachTour.addInterval.title'),
            t('coachTour.addInterval.body')
          ),
        },
        {
          target: '[data-tour="tour-save-test"]',
          placement: 'top',
          disableBeacon: true,
          spotlightClicks: true,
          content: stepContent(
            t('coachTour.saveTest.title'),
            t('coachTour.saveTest.body')
          ),
        },
        {
          target: '[data-tour="tour-test-list"]',
          placement: 'top',
          disableBeacon: true,
          spotlightClicks: true,
          content: stepContent(
            t('coachTour.testList.title'),
            t('coachTour.testList.body')
          ),
        },
        {
          target: 'body',
          placement: 'center',
          disableBeacon: true,
          content: stepContent(
            t('coachTour.share.title'),
            t('coachTour.share.body')
          ),
        },
        {
          target: '[data-tour="tour-lactate-share"]',
          placement: 'left',
          disableBeacon: true,
          spotlightClicks: true,
          content: stepContent(
            t('coachTour.emailPdf.title'),
            t('coachTour.emailPdf.body')
          ),
        },
        {
          target: 'body',
          placement: 'center',
          disableBeacon: true,
          content: stepContent(
            t('coachTour.branding.title'),
            t('coachTour.branding.body')
          ),
        },
        {
          target: 'body',
          placement: 'center',
          disableBeacon: true,
          content: stepContent(
            t('coachTour.plan.title'),
            t('coachTour.plan.body')
          ),
        },
        {
          target: 'body',
          placement: 'center',
          disableBeacon: true,
          content: stepContent(
            t('coachTour.analyze.title'),
            t('coachTour.analyze.body')
          ),
        },
        {
          target: 'body',
          placement: 'center',
          disableBeacon: true,
          content: stepContent(
            t('coachTour.form.title'),
            t('coachTour.form.body')
          ),
        },
        {
          target: 'body',
          placement: 'center',
          disableBeacon: true,
          content: stepContent(
            t('coachTour.done.title'),
            t('coachTour.done.body')
          ),
        },
      ];
    }

    return [
      {
        target: 'body',
        placement: 'center',
        disableBeacon: true,
        content: stepContent(
          t('athleteTour.welcome.title'),
          t('athleteTour.welcome.body')
        ),
      },
      {
        target: '[data-tour="tour-strava-card"]',
        placement: 'left',
        disableBeacon: true,
        spotlightClicks: true,
        content: stepContent(
          t('athleteTour.strava.title'),
          t('athleteTour.strava.body')
        ),
      },
      {
        target: '[data-tour="tour-new-testing"]',
        placement: 'left',
        disableBeacon: true,
        spotlightClicks: true,
        content: stepContent(
          t('athleteTour.newTesting.title'),
          t('athleteTour.newTesting.body')
        ),
      },
      {
        target: '[data-tour="tour-create-test-form"]',
        placement: 'top',
        disableBeacon: true,
        spotlightClicks: true,
        content: stepContent(
          t('athleteTour.createTest.title'),
          t('athleteTour.createTest.body')
        ),
      },
      {
        target: '[data-tour="tour-live-curve-preview"]',
        placement: 'bottom',
        disableBeacon: true,
        spotlightClicks: true,
        content: stepContent(
          t('athleteTour.liveCurve.title'),
          t('athleteTour.liveCurve.body')
        ),
      },
      {
        target: '[data-tour="tour-test-details"]',
        placement: 'bottom',
        disableBeacon: true,
        spotlightClicks: true,
        content: stepContent(
          t('athleteTour.testDetails.title'),
          t('athleteTour.testDetails.body')
        ),
      },
      {
        target: '[data-tour="tour-measurements-table"]',
        placement: 'top',
        disableBeacon: true,
        spotlightClicks: true,
        content: stepContent(
          t('athleteTour.rows.title'),
          t('athleteTour.rows.body')
        ),
      },
      {
        target: '[data-tour="tour-add-interval"]',
        placement: 'top',
        disableBeacon: true,
        spotlightClicks: true,
        content: stepContent(
          t('athleteTour.addInterval.title'),
          t('athleteTour.addInterval.body')
        ),
      },
      {
        target: '[data-tour="tour-save-test"]',
        placement: 'top',
        disableBeacon: true,
        spotlightClicks: true,
        content: stepContent(
          t('athleteTour.saveTest.title'),
          t('athleteTour.saveTest.body')
        ),
      },
      {
        target: '[data-tour="tour-test-list"]',
        placement: 'top',
        disableBeacon: true,
        spotlightClicks: true,
        content: stepContent(
          t('athleteTour.testList.title'),
          t('athleteTour.testList.body')
        ),
      },
      {
        target: 'body',
        placement: 'center',
        disableBeacon: true,
        content: stepContent(
          t('athleteTour.share.title'),
          t('athleteTour.share.body')
        ),
      },
      {
        target: '[data-tour="tour-lactate-share"]',
        placement: 'left',
        disableBeacon: true,
        spotlightClicks: true,
        content: stepContent(
          t('athleteTour.emailPdf.title'),
          t('athleteTour.emailPdf.body')
        ),
      },
      {
        target: 'body',
        placement: 'center',
        disableBeacon: true,
        content: stepContent(
          t('athleteTour.analyze.title'),
          t('athleteTour.analyze.body')
        ),
      },
      {
        target: 'body',
        placement: 'center',
        disableBeacon: true,
        content: stepContent(
          t('athleteTour.plan.title'),
          t('athleteTour.plan.body')
        ),
      },
      {
        target: 'body',
        placement: 'center',
        disableBeacon: true,
        content: stepContent(
          t('athleteTour.form.title'),
          t('athleteTour.form.body')
        ),
      },
      {
        target: 'body',
        placement: 'center',
        disableBeacon: true,
        content: stepContent(
          t('athleteTour.done.title'),
          t('athleteTour.done.body')
        ),
      },
    ];
  }, [isCoachLike, isMobile, t]);

  const [run, setRun] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);

  const persistLocalDismiss = useCallback(() => {
    try {
      localStorage.setItem(WALKTHROUGH_DISMISSED_KEY, 'true');
    } catch {
      // Ignore storage errors.
    }
  }, []);

  useEffect(() => {
    if (open) {
      setStepIndex(0);
      setRun(true);
    } else {
      setRun(false);
      setStepIndex(0);
    }
  }, [open, userRole]);

  const afterClose = useCallback(async () => {
    // Make sure it never auto-opens again even if API persistence fails.
    persistLocalDismiss();
    await persistWalkthroughDone();
    onClose();
  }, [onClose, persistLocalDismiss]);

  const navigateForStepIndex = useCallback(
    (index) => {
      if (isCoachLike) {
        if (index === 1) navigate('/athletes');
        return;
      }
      if (index === 1) navigate('/settings?tab=integrations');
      else if (index === 2) navigate('/testing');
    },
    [navigate, isCoachLike]
  );

  const handleCallback = useCallback(
    (data) => {
      const { action, index, status, type } = data;

      if ([STATUS.FINISHED, STATUS.SKIPPED].includes(status)) {
        setRun(false);
        setStepIndex(0);
        afterClose();
        return;
      }

      if (type === EVENTS.TARGET_NOT_FOUND) {
        if (index >= steps.length - 1) return;
        setStepIndex(index + 1);
        return;
      }

      if (type === EVENTS.STEP_AFTER) {
        // With controlled `stepIndex`, Joyride does not set status to FINISHED on X / Esc — only STEP_AFTER + CLOSE.
        if (action === ACTIONS.CLOSE) {
          setRun(false);
          setStepIndex(0);
          afterClose();
          return;
        }
        if (action === ACTIONS.PREV) {
          setStepIndex(Math.max(0, index - 1));
          return;
        }
        if (action === ACTIONS.NEXT) {
          const next = index + 1;
          // Last step: primary button is "Finish" but Joyride still sends NEXT; controlled mode never reaches FINISHED status here.
          if (next >= steps.length) {
            setRun(false);
            setStepIndex(0);
            afterClose();
            return;
          }

          // Open New testing panel before create-test spotlight steps
          const openNewTestingStep =
            (!isCoachLike && index === 2) || (isCoachLike && index === 3);
          if (openNewTestingStep) {
            window.dispatchEvent(new CustomEvent('lachart:ensureNewTesting'));
            setTimeout(() => setStepIndex(next), 550);
            return;
          }

          const needsNav =
            (!isCoachLike && (index === 0 || index === 1)) ||
            (isCoachLike && (index === 0 || index === 2));

          if (needsNav) {
            if (index === 0) {
              navigateForStepIndex(1);
              setTimeout(() => setStepIndex(1), 450);
              return;
            }
            if (!isCoachLike && index === 1) {
              navigate('/testing');
              setTimeout(() => setStepIndex(2), 450);
              return;
            }
            if (isCoachLike && index === 2) {
              navigate('/testing');
              setTimeout(() => setStepIndex(3), 450);
              return;
            }
          }

          setStepIndex(next);
        }
      }
    },
    [steps.length, afterClose, navigateForStepIndex, isCoachLike, navigate]
  );

  const joyrideStyles = {
    options: {
      zIndex: 100000,
      primaryColor: '#0d9488',
      textColor: '#111827',
      overlayColor: 'transparent',
      arrowColor: '#fff',
    },
    tooltip: {
      borderRadius: 12,
      minWidth: 272,
      maxWidth: 320,
    },
    tooltipContent: {
      // Fixed min-height keeps the footer buttons at the same vertical
      // position on every step regardless of how much text the step has.
      minHeight: 80,
      padding: '8px 0 4px',
    },
    tooltipFooter: {
      marginTop: 0,
    },
    buttonNext: {
      backgroundColor: '#0d9488',
      fontSize: 14,
    },
    buttonBack: {
      color: '#475569',
      marginRight: 8,
    },
  };

  if (!open && !run) return null;

  return (
    <Joyride
      steps={steps}
      run={run}
      stepIndex={stepIndex}
      continuous
      showProgress
      showSkipButton
      scrollToFirstStep
      disableScrollParentFix
      disableOverlay
      spotlightClicks
      callback={handleCallback}
      styles={joyrideStyles}
      locale={{
        back: t('common:actions.back'),
        close: t('common:actions.close'),
        last: t('common:actions.finish'),
        next: t('common:actions.next'),
        skip: t('tourNav.skip'),
      }}
    />
  );
};

export default ProductWalkthrough;
