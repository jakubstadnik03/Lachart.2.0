import React, { useState, useEffect } from 'react';
import {
  ChevronDownIcon, ChevronUpIcon,
  EnvelopeIcon, BookOpenIcon, RocketLaunchIcon,
  BeakerIcon, ChartBarIcon, ArrowPathIcon,
  UserGroupIcon, CreditCardIcon, WrenchScrewdriverIcon,
  QuestionMarkCircleIcon, CheckCircleIcon,
} from '@heroicons/react/24/outline';
import { isCapacitorNative } from '../utils/isNativeApp';
import { ATHLETE_PLAN_PRICE_LABEL, COACH_PLAN_PRICE_LABEL } from '../constants/planPricing';
import { FREE_FEATURES, PLAN_FEATURES, trackLabel } from '../constants/planFeatures';
import { getFixedT, useTranslation } from '../i18n';
import tc from '../i18n/content';
import Trans from '../i18n/Trans';

const tr = getFixedT('support');

/* ── FAQ accordion item ─────────────────────────────────────────────────────── */
const FAQItem = ({ question, answer, isOpen, onClick }) => (
  <div className={`border border-gray-200 rounded-xl overflow-hidden transition-all ${isOpen ? 'shadow-sm' : ''}`}>
    <button
      className="w-full flex justify-between items-center px-5 py-4 text-left bg-white hover:bg-gray-50 transition-colors"
      onClick={onClick}
    >
      <span className="font-medium text-gray-900 pr-4 text-sm sm:text-base">{question}</span>
      {isOpen
        ? <ChevronUpIcon className="w-4 h-4 text-primary flex-shrink-0" />
        : <ChevronDownIcon className="w-4 h-4 text-gray-400 flex-shrink-0" />}
    </button>
    {isOpen && (
      <div className="px-5 pb-5 text-sm text-gray-600 leading-relaxed border-t border-gray-100 bg-white">
        <div className="pt-4">{answer}</div>
      </div>
    )}
  </div>
);

/* ── Quick-help card ─────────────────────────────────────────────────────────── */
const HelpCard = ({ icon: Icon, title, description, color, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className="flex flex-col items-start gap-3 p-5 bg-white rounded-2xl border border-gray-200 hover:border-primary/40 hover:shadow-md transition-all text-left group"
  >
    <div className={`p-2.5 rounded-xl ${color}`}>
      <Icon className="w-5 h-5" />
    </div>
    <div>
      <p className="font-semibold text-gray-900 text-sm group-hover:text-primary transition-colors">{title}</p>
      <p className="text-xs text-gray-500 mt-0.5 leading-relaxed">{description}</p>
    </div>
  </button>
);

/* ── Main component ──────────────────────────────────────────────────────────── */
const SupportPage = () => {
  useTranslation('support'); // re-render on a language change
  const [openQuestions, setOpenQuestions] = useState(new Set([0]));
  const [activeCategory, setActiveCategory] = useState('getting-started');
  const [isMobile, setIsMobile] = useState(window.innerWidth < 768);

  useEffect(() => {
    const h = () => setIsMobile(window.innerWidth < 768);
    window.addEventListener('resize', h);
    return () => window.removeEventListener('resize', h);
  }, []);

  const toggleQuestion = (index) => {
    const next = new Set(openQuestions);
    next.has(index) ? next.delete(index) : next.add(index);
    setOpenQuestions(next);
  };

  /* ── FAQ content ──
   *
   * App Store Review 3.1.1 requires NO mention of paid digital content on
   * iOS unless it's purchasable via Apple In-App Purchase. LaChart's web
   * has subscription tiers, but the iOS shell intentionally hides every
   * paid surface (UpgradeModal returns null on native, the Settings
   * Subscription tab is excluded). The "Plans & Pricing" FAQ category
   * below mentioned €6.99 / €14.99 / 30-day trial which an iOS reviewer
   * could navigate to — that's what caused submission 6d7103fa rejection.
   * Skipping the whole category (including the FAQ items it contained)
   * when running inside Capacitor keeps the iOS build paid-content-free.
   */
  const onNativeIos = isCapacitorNative();
  const faqCategories = [
    {
      id: 'getting-started',
      label: tr('c.start'),
      icon: RocketLaunchIcon,
      items: [
        {
          question: tr('q.what'),
          answer: (
            <div className="space-y-2">
              <p><Trans i18nKey="support:a.what" components={{ 0: <strong /> }} /></p>
              <ul className="list-disc pl-5 space-y-1 text-gray-600">
                <li>{tr('a.what1')}</li>
                <li>{tr('a.what2')}</li>
                <li>{tr('a.what3')}</li>
                <li>{tr('a.what4')}</li>
                <li>{tr('a.what5')}</li>
              </ul>
              <p className="text-gray-500 text-xs mt-2">{tr('a.what6')}</p>
            </div>
          ),
        },
        {
          question: tr('q.account'),
          answer: (
            <div className="space-y-2">
              <p>{tr('a.acc0')}</p>
              <ol className="list-decimal pl-5 space-y-1 text-gray-600">
                <li>{tr('a.acc1')}</li>
                <li><Trans i18nKey="support:a.acc2" components={{ 0: <strong />, 1: <strong /> }} /></li>
                <li><Trans i18nKey="support:a.acc3" components={{ 0: <strong /> }} /></li>
                <li>{tr('a.acc4')}</li>
                <li>{tr('a.acc5')}</li>
              </ol>
            </div>
          ),
        },
        {
          question: tr('q.sports'),
          answer: tr('a.sports'),
        },
        {
          question: tr('q.free'),
          answer: tr('a.free'),
        },
      ],
    },
    {
      id: 'lactate',
      label: tr('c.lactate'),
      icon: BeakerIcon,
      items: [
        {
          question: tr('q.test'),
          answer: (
            <div className="space-y-2">
              <p><Trans i18nKey="support:a.test0" components={{ 0: <strong /> }} /></p>
              <ul className="list-disc pl-5 space-y-1 text-gray-600">
                <li><Trans i18nKey="support:a.test1" components={{ 0: <strong /> }} /></li>
                <li><Trans i18nKey="support:a.test2" components={{ 0: <strong /> }} /></li>
                <li><Trans i18nKey="support:a.test3" components={{ 0: <strong /> }} /></li>
              </ul>
              <p>{tr('a.test4')}</p>
            </div>
          ),
        },
        {
          question: tr('q.methods'),
          answer: (
            <div className="space-y-2">
              <p>{tr('a.m0')}</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1 mt-1">
                {[
                  ["LT1 & LT2", tr('a.m1')],
                  ["LTP1 & LTP2", tr('a.m2')],
                  ["OBLA 2.0 – 3.5", tr('a.m3')],
                  ["IAT", tr('a.m4')],
                  ["Log-log", tr('a.m5')],
                  ["Bsln +0.5 / +1.0 / +1.5", tr('a.m6')],
                ].map(([term, def]) => (
                  <div key={term} className="flex gap-2 items-start py-0.5">
                    <CheckCircleIcon className="w-4 h-4 text-primary shrink-0 mt-0.5" />
                    <span><strong className="text-gray-800">{term}</strong> — {def}</span>
                  </div>
                ))}
              </div>
            </div>
          ),
        },
        {
          question: tr('q.zones'),
          answer: tr('a.zones'),
        },
        {
          question: tr('q.compare'),
          answer: tr('a.compare'),
        },
      ],
    },
    {
      id: 'training',
      label: tr('c.training'),
      icon: ChartBarIcon,
      items: [
        {
          question: tr('q.log'),
          answer: (
            <div className="space-y-2">
              <p>{tr('a.log0')}</p>
              <ul className="list-disc pl-5 space-y-1 text-gray-600">
                <li>{tr('a.log1')}</li>
                <li>{tr('a.log2')}</li>
                <li>{tr('a.log3')}</li>
                <li>{tr('a.log4')}</li>
              </ul>
            </div>
          ),
        },
        {
          question: tr('q.attach'),
          answer: tr('a.attach'),
        },
        {
          question: tr('q.history'),
          answer: tr('a.history'),
        },
        {
          question: tr('q.detect'),
          answer: tr('a.detect'),
        },
      ],
    },
    {
      id: 'integrations',
      label: tr('c.integrations'),
      icon: ArrowPathIcon,
      items: [
        {
          question: tr('q.strava'),
          answer: tr('a.strava'),
        },
        {
          question: tr('q.fit'),
          answer: tr('a.fit'),
        },
        {
          question: tr('q.sync'),
          answer: tr('a.sync'),
        },
        {
          question: tr('q.garmin'),
          answer: tr('a.garmin'),
        },
      ],
    },
    {
      id: 'coaches',
      label: tr('c.coaches'),
      icon: UserGroupIcon,
      items: [
        {
          question: tr('q.coach'),
          answer: tr('a.coach'),
        },
        {
          question: tr('q.add'),
          answer: tr('a.add'),
        },
        {
          question: tr('q.see'),
          answer: tr('a.see'),
        },
      ],
    },
    // ── Plans & Pricing ─────────────────────────────────────────────
    // Excluded entirely on native iOS (Capacitor) so the App Store
    // build contains zero references to paid digital content. The web
    // build keeps the category since it's billed through Stripe outside
    // Apple's IAP, which is permitted.
    ...(onNativeIos ? [] : [{
      id: 'pricing',
      label: tr('c.pricing'),
      icon: CreditCardIcon,
      items: [
        {
          question: tr('q.plans'),
          answer: (
            <div className="space-y-3">
              {/* Feature copy comes from constants/planFeatures.js. This answer
                  used to carry its own hand-written list and had drifted badly —
                  it promised "5 lactate tests/month" and capped Coach at 10
                  athletes, neither of which was ever true of the shipped plans. */}
              {[
                { name: "Free", price: "€0", groups: [{ track: null, items: FREE_FEATURES }] },
                { name: "Athlete", price: tr('perMo', { price: ATHLETE_PLAN_PRICE_LABEL }), ...PLAN_FEATURES.pro },
                { name: "Coach", price: tr('perMo', { price: COACH_PLAN_PRICE_LABEL }), ...PLAN_FEATURES.coach },
              ].map(plan => (
                <div key={plan.name} className="p-3 rounded-lg bg-gray-50 border border-gray-100">
                  <div className="flex items-baseline gap-2 mb-1.5">
                    <span className="font-semibold text-gray-900">{plan.name}</span>
                    <span className="text-sm font-medium text-primary">{plan.price}</span>
                  </div>
                  {plan.valueLines && (
                    <div className="mb-2 space-y-1">
                      {plan.valueLines.map(line => (
                        <p key={line.track} className="text-xs leading-snug text-gray-700">{tc(line.text)}</p>
                      ))}
                    </div>
                  )}
                  <div className="space-y-2">
                    {plan.groups.map((group, gi) => (
                      <div key={group.track ?? gi}>
                        {group.track && (
                          <p className="text-[10px] font-semibold uppercase tracking-wide text-gray-400 mb-0.5">
                            {tc(trackLabel(group.track))}
                          </p>
                        )}
                        <ul className="space-y-0.5">
                          {group.items.map(f => (
                            <li key={f} className="flex items-center gap-2 text-xs text-gray-600">
                              <CheckCircleIcon className="w-3.5 h-3.5 text-green-500 shrink-0" />{tc(f)}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ),
        },
        {
          question: tr('q.trial'),
          answer: tr('a.trial'),
        },
        {
          question: tr('q.cancel'),
          answer: tr('a.cancel'),
        },
      ],
    }]),
  ];

  const activeCat = faqCategories.find(c => c.id === activeCategory);

  const quickLinks = [
    { icon: RocketLaunchIcon, title: tr('c.start'), description: tr('l.start'), color: "bg-violet-50 text-violet-600", cat: "getting-started" },
    { icon: BeakerIcon, title: tr('l.tests'), description: tr('l.testsD'), color: "bg-amber-50 text-amber-600", cat: "lactate" },
    { icon: ChartBarIcon, title: tr('c.training'), description: tr('l.trainD'), color: "bg-sky-50 text-sky-600", cat: "training" },
    { icon: ArrowPathIcon, title: tr('c.integrations'), description: tr('l.intD'), color: "bg-green-50 text-green-600", cat: "integrations" },
    { icon: UserGroupIcon, title: tr('l.coach'), description: tr('l.coachD'), color: "bg-rose-50 text-rose-600", cat: "coaches" },
    // Plans & Pricing tile hidden on iOS — see faqCategories comment above.
    ...(onNativeIos ? [] : [{ icon: CreditCardIcon, title: tr('c.pricing'), description: tr('l.priceD'), color: "bg-indigo-50 text-indigo-600", cat: "pricing" }]),
  ];

  return (
    <div className={`${isMobile ? 'm-1 rounded-xl' : 'm-5 rounded-3xl'} bg-white border border-gray-100 shadow-sm overflow-hidden`}
         style={isMobile ? {} : { height: 'calc(100vh - 190px)' }}>
      <div className="h-full overflow-y-auto">

        {/* ── Hero ── */}
        <div className="bg-gradient-to-br from-violet-600 via-purple-600 to-indigo-700 px-6 sm:px-10 py-10 sm:py-14 text-white">
          <div className="max-w-3xl">
            <div className="inline-flex items-center gap-2 bg-white/15 rounded-full px-3 py-1 text-xs font-medium mb-4">
              <QuestionMarkCircleIcon className="w-3.5 h-3.5" />
              {tr('help')}
            </div>
            <h1 className="text-2xl sm:text-4xl font-bold mb-3 leading-tight">
              {tr('h1')}
            </h1>
            <p className="text-white/80 text-sm sm:text-base max-w-xl leading-relaxed">
              {tr('sub')}
            </p>
            <a
              href="mailto:lachart@lachart.net"
              className="inline-flex items-center gap-2 mt-6 px-5 py-2.5 bg-white text-primary font-semibold rounded-xl text-sm hover:bg-gray-50 transition-colors shadow-lg shadow-black/10"
            >
              <EnvelopeIcon className="w-4 h-4" />
              {tr('emailUs')}
            </a>
          </div>
        </div>

        <div className="max-w-6xl mx-auto px-4 sm:px-8 py-8 sm:py-10">

          {/* ── Quick links ── */}
          <div className="mb-10">
            <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-4">{tr('browse')}</h2>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              {quickLinks.map(q => (
                <HelpCard
                  key={q.cat}
                  icon={q.icon}
                  title={q.title}
                  description={q.description}
                  color={q.color}
                  onClick={() => { setActiveCategory(q.cat); setOpenQuestions(new Set([0])); }}
                />
              ))}
            </div>
          </div>

          {/* ── FAQ ── */}
          <div className="flex flex-col sm:flex-row gap-8">

            {/* Sidebar nav */}
            <aside className="sm:w-52 shrink-0">
              <h2 className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-3 px-1">{tr('cats')}</h2>
              <nav className="flex flex-row flex-wrap sm:flex-col gap-1">
                {faqCategories.map(cat => {
                  const Icon = cat.icon;
                  const active = cat.id === activeCategory;
                  return (
                    <button
                      key={cat.id}
                      onClick={() => { setActiveCategory(cat.id); setOpenQuestions(new Set([0])); }}
                      className={`flex items-center gap-2 px-3 py-2 rounded-xl text-sm font-medium transition-all text-left ${
                        active
                          ? 'bg-primary/10 text-primary'
                          : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900'
                      }`}
                    >
                      <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-primary' : 'text-gray-400'}`} />
                      <span className="truncate">{cat.label}</span>
                    </button>
                  );
                })}
              </nav>
            </aside>

            {/* FAQ items */}
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 mb-5">
                {activeCat && <activeCat.icon className="w-5 h-5 text-primary" />}
                <h2 className="text-lg font-bold text-gray-900">{activeCat?.label}</h2>
                <span className="ml-auto text-xs text-gray-400">{tr('nq', { n: activeCat?.items.length })}</span>
              </div>
              <div className="space-y-3">
                {activeCat?.items.map((faq, index) => (
                  <FAQItem
                    key={index}
                    question={faq.question}
                    answer={faq.answer}
                    isOpen={openQuestions.has(index)}
                    onClick={() => toggleQuestion(index)}
                  />
                ))}
              </div>
            </div>
          </div>

          {/* ── Contact banner ── */}
          <div className="mt-12 rounded-2xl bg-gray-50 border border-gray-200 p-6 sm:p-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="flex items-start gap-4">
              <div className="p-3 rounded-xl bg-white border border-gray-200 shadow-sm shrink-0">
                <WrenchScrewdriverIcon className="w-5 h-5 text-gray-600" />
              </div>
              <div>
                <h3 className="font-semibold text-gray-900">{tr('still')}</h3>
                <p className="text-sm text-gray-500 mt-0.5">{tr('respond')}</p>
              </div>
            </div>
            <div className="flex flex-wrap gap-3">
              <a
                href="mailto:lachart@lachart.net"
                className="inline-flex items-center gap-2 px-4 py-2.5 bg-primary text-white font-semibold rounded-xl text-sm hover:bg-primary/90 transition-colors shadow-sm"
              >
                <EnvelopeIcon className="w-4 h-4" />
                {tr('contact')}
              </a>
              <a
                href="https://lachart.net"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-4 py-2.5 bg-white text-gray-700 font-semibold rounded-xl text-sm border border-gray-200 hover:bg-gray-50 transition-colors"
              >
                <BookOpenIcon className="w-4 h-4" />
                {tr('visit')}
              </a>
            </div>
          </div>

        </div>
      </div>
    </div>
  );
};

export default SupportPage;
