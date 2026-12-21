import React, { useRef } from 'react';
import { Link } from 'react-router-dom';
import { Helmet } from 'react-helmet';
import { LC, STYLE, Eyebrow, useReveal } from '../components/About/marketingKit';
import {
  APP_CARDS_STYLE, PhotoShowcase, CalendarCard, SessionListCard, WeekTssCard,
  FormCard, TrainingHistoryCard, WorkoutGraphCard, LapsTableCard, PowerRadarCard,
  ProgressCard, IntervalTrainingsCard, ThresholdTrendCard,
} from '../components/About/appCards';
import SiteNav from '../components/About/SiteNav';
import AppDemoCarousel from '../components/guide/AppDemoCarousel';
import SiteFooter from '../components/About/SiteFooter';

/**
 * Landing page for coaching a roster (/for-coaches).
 *
 * This page used to sell two jobs at once — testing clients and coaching
 * athletes — and the two readers want opposite things. Testing now has
 * /for-testers, so this one is free to be what a coach with athletes on the
 * books actually needs: their training arriving on its own, analysed, and the
 * week going back out to their watch.
 *
 * Lactate is still here, because it is what makes the zones worth anything —
 * but as the anchor under the coaching, not as the product. A visitor who only
 * tests is pointed at the other page rather than sold a calendar.
 *
 * Uses the shared marketing design kit so all three job pages render as one
 * system.
 */

const CANONICAL = 'https://lachart.net/for-coaches';

const STEPS = [
  { n: '1', t: 'Add them', d: 'Invite an athlete or create them yourself. They connect Strava, Garmin or Apple Health once and every ride, run and swim lands in your workspace from then on.' },
  { n: '2', t: 'Set the zones', d: 'From a lactate test rather than a percentage of an estimate — yours, or one a studio ran. Every number downstream is anchored to those two thresholds.' },
  { n: '3', t: 'Build the week', d: 'Structured sessions with targets in watts, pace, heart rate or their own zones, dropped straight onto the athlete’s calendar.' },
  { n: '4', t: 'It reaches the watch', d: 'The session is written into their Garmin Connect calendar as a structured workout — the steps become laps, with targets, on the device.' },
  { n: '5', t: 'Read what happened', d: 'Planned against completed, load and form, laps and intervals, and the same session compared with every previous attempt at it.' },
];

const FEATURES = [
  { t: 'One workspace, every athlete', d: 'Switch between athletes in a tap. Status dots show at a glance who is training, who has gone quiet and who is due to be retested.' },
  { t: 'Their data arrives on its own', d: 'Strava, Garmin and Apple Health sync in the background — power, pace, heart rate, cadence, laps and per-second streams. Nothing to upload, nothing to chase.' },
  { t: 'Load, form and fitness', d: 'TSS per session, CTL, ATL and TSB per athlete, with a plain-English read on whether they are fresh, productive or digging a hole.' },
  { t: 'The same session, every time they did it', d: 'Repeat workouts are recognised and grouped, so 5×8min in August sits beside the same session in March — power, heart rate and what moved between them.' },
  { t: 'Structured workouts onto their watch', d: 'Build the session once and it appears in their Garmin Connect calendar with every step and target intact. They press start; you see it come back.' },
  { t: 'Planned versus completed', d: 'Duration, distance, load and average power side by side with what you asked for — per session and across the week.' },
  { t: 'Zones out of a real test', d: 'LT1 and LT2 by six methods with the measured points on top, and power, pace and heart-rate zones generated from them.' },
  { t: 'The season, not just the week', d: 'An annual structure with blocks and target load, races with a countdown and taper, and a weekly review you write once and keep.' },
  { t: 'Talk about the session itself', d: 'Comments live on the training, not in a separate thread — the athlete asks about Tuesday under Tuesday.' },
];

/* The checklist a coach arrives with when they are already on TrainingPeaks
   or Coachbox. Every line maps to something the app ships — the calendar and
   builder in WorkoutPlanner, CTL/ATL/TSB in FormFitnessChart, peak curves in
   ActivityPeaksTab, the season plan in ATP, laps and streams in FitAnalysis. */
const PARITY = [
  ['Unlimited athletes', 'One workspace, switch between them in a tap.'],
  ['Training calendar', 'Plan and completed on one grid, per athlete.'],
  ['Structured workout builder', 'Steps, ramps, repeats and groups with real targets.'],
  ['Workout library', 'Save a session as a template and reuse it across the roster.'],
  ['Push to Garmin', 'The session lands on their watch as a structured workout.'],
  ['Planned vs completed', 'Duration, distance, load and power against what you asked for.'],
  ['TSS, IF and work', 'Load per session and per week, on power, pace or heart rate.'],
  ['Fitness / fatigue / form', 'CTL, ATL and TSB per athlete across the season.'],
  ['Annual training plan', 'Periodised blocks, target load, races and taper.'],
  ['Peak power & pace curves', '5 s to 5 h, this block against all time.'],
  ['Laps & stream analysis', 'Every lap and every channel, drag to zoom and measure.'],
  ['Workout comparison', 'The same session against every previous attempt.'],
  ['Time in zones', 'Per session and per period, from measured thresholds.'],
  ['Strava, Garmin & Apple Health', 'Automatic sync, plus .FIT upload.'],
  ['Automatic categorisation', 'Sessions sorted into endurance, LT1, LT2 and VO₂max.'],
  ['Comments on the session', 'The athlete asks about Tuesday under Tuesday.'],
  ['Health monitoring', 'Sleep, HRV, resting HR, illness and injury episodes.'],
  ['Branded PDF reports', 'Your logo on the test report the athlete keeps.'],
];

const Check = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={LC.primary} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}><path d="M20 6 9 17l-5-5" /></svg>
);

const ForCoaches = () => {
  const revealRefs = useRef([]);
  const pushRef = (el) => { if (el && !revealRefs.current.includes(el)) revealRefs.current.push(el); };
  useReveal(revealRefs.current);

  return (
    <div className="lc-page lc-page-in">
      <Helmet>
        <title>Coaching Software for Endurance Coaches | LaChart</title>
        <meta name="description" content="Your athletes connect Strava or Garmin; you read their load and form, build structured workouts that reach their watch, and set zones from a real lactate test." />
        <meta name="keywords" content="endurance coaching software, athlete management software, training plan software, structured workouts Garmin, TSS CTL ATL TSB, coaching platform, training load analysis, coach training calendar, lactate threshold zones" />
        <meta name="robots" content="index, follow, max-snippet:-1, max-image-preview:large" />
        <link rel="canonical" href={CANONICAL} />
        <meta property="og:title" content="Lactate Testing Software for Coaches | LaChart" />
        <meta property="og:description" content="Store tests, generate branded PDF reports with your logo, evaluate LT1/LT2, plan & analyse your athletes' training. 2 weeks free." />
        <meta property="og:type" content="website" />
        <meta property="og:url" content={CANONICAL} />
        <meta property="og:image" content="https://lachart.net/images/lactate-pdf-report.jpg" />
        <meta property="og:site_name" content="LaChart" />
        <meta name="twitter:card" content="summary_large_image" />
        <script type="application/ld+json">{JSON.stringify({
          '@context': 'https://schema.org',
          '@type': 'SoftwareApplication',
          name: 'LaChart — Lactate Testing Software for Coaches',
          applicationCategory: 'SportsApplication',
          operatingSystem: 'Web, iOS, Android',
          description: 'Lactate testing and endurance-coaching software: store tests, generate branded PDF reports, evaluate LT1/LT2, plan and analyse athlete training.',
          offers: { '@type': 'Offer', price: '14.99', priceCurrency: 'EUR', description: 'Coach plan — 2-week free trial' },
          url: CANONICAL,
        })}</script>
      </Helmet>

      <style>{STYLE}</style>
      <style>{APP_CARDS_STYLE}</style>

      <SiteNav ctaHref="/signup?plan=coach" />

      {/* Hero */}
      <header className="lc-sectpad" style={{ paddingBottom: 32 }}>
        <div className="lc-fc-hero" style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1.05fr) minmax(0,1fr)', gap: 48, alignItems: 'center' }}>
          <div ref={pushRef} className="lc-reveal">
            <Eyebrow>For coaches &amp; testing studios</Eyebrow>
            <h1 className="lc-huge" style={{ margin: '18px 0 18px' }}>Coach a team. <em>Without spreadsheets.</em></h1>
            <p className="lc-lead" style={{ maxWidth: 560 }}>
              Your athletes connect Strava or Garmin once and their training arrives on its own. You read
              it — load, form, laps, the same session against every previous attempt — build next week,
              and <strong style={{ color: LC.text }}>it lands on their watch</strong>. All of it anchored
              to zones from a real lactate test instead of a percentage of a guess.
            </p>
            <div style={{ display: 'flex', gap: 12, marginTop: 28, flexWrap: 'wrap', alignItems: 'center' }}>
              <Link to="/signup?plan=coach" className="lc-btn-primary">🎁 Start your 2-week free trial</Link>
              <a href="#pricing" className="lc-btn-ghost">See pricing</a>
            </div>
            <p style={{ color: LC.muted, fontSize: 13.5, marginTop: 14 }}>No charge today · cancel anytime · unlimited athletes</p>
          </div>
          <div ref={pushRef} className="lc-reveal right">
            <PhotoShowcase
              src="/marketing/coach-sceen.webp" ratio="4 / 3" priority
              alt="A coach at a standing desk reviewing an athlete's lactate test on two screens"
              width="1600" height="1067"
              cards={[<FormCard key="form" />]}
            />
          </div>
        </div>
        <style>{`@media (max-width: 900px){ .lc-fc-hero { grid-template-columns: 1fr !important; gap: 32px !important; } }`}</style>
      </header>

      {/* Testing-only readers belong on the other page — sending them into a
          calendar pitch is how a lab coach concludes this is not for them. */}
      <section className="lc-sectpad" style={{ paddingTop: 8, paddingBottom: 8 }}>
        <div ref={pushRef} className="lc-reveal lc-card" style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'space-between' }}>
          <p style={{ margin: 0, color: LC.muted, fontSize: 14.5, lineHeight: 1.55, maxWidth: 620 }}>
            <strong style={{ color: LC.ink }}>Only test people?</strong> If you run step tests for clients
            and hand back a report — no calendars, no athletes to follow — that is its own product.
          </p>
          <Link to="/for-testers" className="lc-btn-ghost">See LaChart for testers →</Link>
        </div>
      </section>

      {/* Workflow */}
      <section className="lc-sectpad" style={{ paddingTop: 24 }}>
        <div ref={pushRef} className="lc-reveal" style={{ marginBottom: 34 }}>
          <Eyebrow>The workflow</Eyebrow>
          <h2 className="lc-big" style={{ margin: '14px 0 8px' }}>From their watch to yours and back</h2>
          <p className="lc-lead">The loop a coach actually runs, per athlete, without a spreadsheet in the middle of it.</p>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 16 }}>
          {STEPS.map((s, i) => (
            <div key={s.n} ref={pushRef} className={`lc-reveal d${i + 1} lc-card`}>
              <div style={{ width: 30, height: 30, borderRadius: 9, background: LC.primary, color: '#fff', fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 14 }}>{s.n}</div>
              <h3 style={{ margin: '12px 0 6px', fontSize: 17, color: LC.ink }}>{s.t}</h3>
              <p style={{ margin: 0, fontSize: 14, color: LC.muted, lineHeight: 1.5 }}>{s.d}</p>
            </div>
          ))}
        </div>
      </section>

      {/* The workspace over the work — the calendar and the day that came back
          from it, laid on the photograph rather than beside it. */}
      {/* The iPhone app from the coach's side, recorded. */}
      <section id="app" className="lc-sectpad" style={{ paddingTop: 24 }}>
        <div ref={pushRef} className="lc-reveal" style={{ marginBottom: 26, textAlign: 'center' }}>
          <Eyebrow>On your phone</Eyebrow>
          <h2 className="lc-big" style={{ margin: '14px 0 8px' }}>Your whole team in your pocket</h2>
          <p className="lc-lead" style={{ margin: '0 auto', maxWidth: 640 }}>
            Switch athletes, read their zones and plan their week from the iPhone app. Swipe the phone to see more.
          </p>
        </div>
        <AppDemoCarousel audience="coach" />
      </section>

      <section className="lc-sectpad" style={{ paddingTop: 8, paddingBottom: 8 }}>
        <div ref={pushRef} className="lc-reveal">
          <PhotoShowcase
            src="/marketing/coach-graph.webp"
            alt="A coach reading an athlete’s week at a desk"
            width="1600" height="1067"
            cards={[<CalendarCard key="calendar" />, <SessionListCard key="sessions" />]}
          />
        </div>
        <div ref={pushRef} className="lc-reveal" style={{ marginTop: 20 }}>
          <PhotoShowcase
            src="/marketing/coach-athlete-phone.webp" ratio="21 / 9"
            alt="A coach and an athlete going through a session together after training"
            width="1600" height="1067"
            cards={[<WeekTssCard key="week" />, <ThresholdTrendCard key="trend" />]}
          />
        </div>
      </section>

      {/* The workspace itself, live. Not screenshots — the real components,
          with the toggles and filters wired up. */}
      <section className="lc-sectpad" style={{ paddingTop: 24 }}>
        <div ref={pushRef} className="lc-reveal" style={{ marginBottom: 30 }}>
          <Eyebrow>The analysis</Eyebrow>
          <h2 className="lc-big" style={{ margin: '14px 0 8px' }}>What a session turns into once it lands</h2>
          <p className="lc-lead">
            Every card below is the real component out of the app. Click them — or read them in detail
            under <Link to="/features/coaching" style={{ color: LC.primaryDark, fontWeight: 700 }}>coaching a roster</Link>,{' '}
            <Link to="/features/planning" style={{ color: LC.primaryDark, fontWeight: 700 }}>planning &amp; workouts</Link> and{' '}
            <Link to="/features/analytics" style={{ color: LC.primaryDark, fontWeight: 700 }}>workout analysis</Link>.
          </p>
        </div>
        <div ref={pushRef} className="lc-reveal" style={{ display: 'flex', flexWrap: 'wrap', gap: 20, justifyContent: 'center' }}>
          <WorkoutGraphCard />
          <TrainingHistoryCard />
          <IntervalTrainingsCard />
          <LapsTableCard />
          <PowerRadarCard />
          <ProgressCard />
        </div>
      </section>

      {/* The checklist a coach arrives with from another platform. */}
      <section className="lc-sectpad" style={{ paddingTop: 24 }}>
        <div ref={pushRef} className="lc-reveal" style={{ marginBottom: 26 }}>
          <Eyebrow>Coming from TrainingPeaks?</Eyebrow>
          <h2 className="lc-big" style={{ margin: '14px 0 8px' }}>Everything you coach with, plus the test underneath it</h2>
          <p className="lc-lead">
            The whole coaching platform is here. The difference is what the zones are made of — a
            measured lactate curve rather than a percentage of an estimate.
          </p>
        </div>
        <div ref={pushRef} className="lc-reveal" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 12 }}>
          {PARITY.map(([t, d]) => (
            <div key={t} style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
              <Check />
              <div>
                <div style={{ fontSize: 14.5, fontWeight: 700, color: LC.ink }}>{t}</div>
                <div style={{ fontSize: 13.5, color: LC.muted, lineHeight: 1.5 }}>{d}</div>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* The coach's first afternoon, step by step, in real screenshots of
          the web app (taken from a demo roster with invented athletes). */}
      <section className="lc-sectpad" style={{ paddingTop: 24 }}>
        <div ref={pushRef} className="lc-reveal" style={{ marginBottom: 30 }}>
          <Eyebrow>How it works</Eyebrow>
          <h2 className="lc-big" style={{ margin: '14px 0 8px' }}>From your first athlete to their watch, in four steps</h2>
          <p className="lc-lead">That is the whole setup. Everything else LaChart does is on the <Link to="/features" style={{ color: LC.primaryDark, fontWeight: 600 }}>features page</Link>.</p>
        </div>
        <div style={{ display: 'grid', gap: 40 }}>
          {[
            { n: 1, img: 'add-athlete', t: 'Add an athlete', d: 'Name, sport and, if you want, an email. With an email they get an invitation and see their own plan and zones; without one, you keep the profile yourself. Strava and Garmin sync start as soon as they connect.' },
            { n: 2, img: 'testing', t: 'Enter their lactate test', d: 'Stage by stage: power or pace, heart rate, lactate. The curve, LT1, LT2 and their training zones appear as you type, and every earlier test sits one tab away for comparison.' },
            { n: 3, img: 'planner', t: 'Plan the week', d: 'Drag a session from the library onto a day, or build your own. Targets come from the athlete’s own zones, the session goes to their Garmin, and what they actually did lands next to it.' },
            { n: 4, img: 'athletes', t: 'Keep the whole roster in view', d: 'Every athlete in one bar at the top of every screen, with who is due a retest. Switch athlete and the calendar, tests and charts follow.' },
          ].map((s) => (
            <div key={s.n} ref={pushRef} className="lc-reveal" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 28, alignItems: 'center' }}>
              <div>
                <div style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 34, height: 34, borderRadius: '50%', background: LC.primary, color: '#fff', fontWeight: 700, fontSize: 15 }}>{s.n}</div>
                <h3 style={{ color: LC.ink, fontSize: 22, fontWeight: 700, margin: '12px 0 8px' }}>{s.t}</h3>
                <p style={{ color: LC.muted, fontSize: 15.5, lineHeight: 1.6, margin: 0 }}>{s.d}</p>
              </div>
              <img
                src={`/screenshots/2026/coach-flow/${s.img}-960.webp`}
                srcSet={`/screenshots/2026/coach-flow/${s.img}-960.webp 960w, /screenshots/2026/coach-flow/${s.img}-1600.webp 1600w`}
                sizes="(max-width: 900px) 100vw, 640px"
                alt={`LaChart coach workspace: ${s.t.toLowerCase()}`}
                loading="lazy"
                style={{ display: 'block', width: '100%', height: 'auto', borderRadius: 12, border: '1px solid ' + LC.border, boxShadow: '0 24px 48px -28px rgba(15,23,41,.35)' }}
              />
            </div>
          ))}
        </div>
      </section>

      {/* Product gallery */}
      <section className="lc-sectpad" style={{ paddingTop: 24 }}>
        <div ref={pushRef} className="lc-reveal" style={{ marginBottom: 30 }}>
          <Eyebrow>Inside the workspace</Eyebrow>
          <h2 className="lc-big" style={{ margin: '14px 0 8px' }}>See what your athletes get</h2>
          <p className="lc-lead">A calendar they can follow, zones that came from their own physiology, and sessions that explain themselves.</p>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 20 }}>
          {/* Laptop-framed shots of the pages themselves — the frame is in
              the picture, so no browser chrome around it. */}
          {[
            { img: '/screenshots/2026/laptop/workout-planner-960.webp', label: 'Workout planner', cap: 'Build the week, push it to their Garmin, and see what came back against it.' },
            { img: '/screenshots/2026/laptop/training-laps-960.webp', label: 'Session analysis', cap: 'Laps, intervals, streams and load — and the same session every time they have done it.' },
            { img: '/screenshots/2026/laptop/threshold-analysis-960.webp', label: 'Thresholds & zones', cap: 'Power, heart-rate and pace zones straight from their lactate test.' },
          ].map((g, i) => (
            <div key={g.label} ref={pushRef} className={`lc-reveal d${i + 1}`}>
              <img src={g.img} alt={`LaChart ${g.label}`} loading="lazy" style={{ display: 'block', width: '100%', height: 'auto' }} />
              <p style={{ color: LC.ink, fontSize: 14, fontWeight: 700, margin: '10px 4px 0' }}>{g.label}</p>
              <p style={{ color: LC.muted, fontSize: 13.5, margin: '4px 4px 0', lineHeight: 1.5 }}>{g.cap}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Branded PDF showcase */}
      <section className="lc-sectpad" style={{ paddingTop: 24 }}>
        <div ref={pushRef} className="lc-reveal lc-card" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 36, alignItems: 'center', padding: 28 }}>
          <img src="/images/lactate-pdf-report.jpg" alt="Branded lactate test PDF report with a coach's logo, showing the lactate curve, LT1/LT2 thresholds and training zones" loading="lazy" style={{ width: '100%', borderRadius: 14, boxShadow: '0 24px 48px -24px rgba(15,23,41,.35)', border: '1px solid ' + LC.border }} />
          <div>
            <Eyebrow>Your brand, not ours</Eyebrow>
            <h2 className="lc-big" style={{ margin: '14px 0 10px' }}>A report that sells your service</h2>
            <p className="lc-lead" style={{ marginBottom: 20 }}>
              Every test exports as a clean PDF carrying <strong style={{ color: LC.text }}>your logo, studio name and contact details</strong> —
              the professional handout clients expect, with LT1, LT2, OBLA and their full power / heart-rate / pace zones.
            </p>
            <Link to="/signup?plan=coach" className="lc-btn-primary">Brand your first report</Link>
          </div>
        </div>
      </section>

      {/* Features */}
      <section className="lc-sectpad" style={{ paddingTop: 24 }}>
        <div ref={pushRef} className="lc-reveal" style={{ marginBottom: 34 }}>
          <Eyebrow>Everything in the Coach workspace</Eyebrow>
          <h2 className="lc-big" style={{ margin: '14px 0 8px' }}>Built for a roster, not one athlete</h2>
          <p className="lc-lead">The tools that turn testing into a coaching service.</p>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))', gap: 16 }}>
          {FEATURES.map((f, i) => (
            <div key={f.t} ref={pushRef} className={`lc-reveal d${(i % 3) + 1} lc-card`}>
              <h3 style={{ margin: '0 0 7px', fontSize: 17, color: LC.ink, display: 'flex', alignItems: 'center', gap: 8 }}><Check />{f.t}</h3>
              <p style={{ margin: 0, color: LC.muted, fontSize: 14.5, lineHeight: 1.55 }}>{f.d}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Testimonial */}
      <section className="lc-sectpad" style={{ paddingTop: 12 }}>
        <div ref={pushRef} className="lc-reveal lc-card" style={{ textAlign: 'center', padding: 'clamp(28px, 5vw, 48px)', background: 'linear-gradient(135deg, ' + LC.primaryTint + ', #fff)' }}>
          <p style={{ fontSize: 'clamp(19px, 2.6vw, 26px)', lineHeight: 1.4, fontWeight: 600, letterSpacing: '-.01em', margin: '0 auto 20px', maxWidth: 720, color: LC.ink }}>
            &ldquo;I coach 14 triathletes. The athlete switcher and the &lsquo;ready for lactate&rsquo; filter saved me two hours a week. Status dots are pure gold.&rdquo;
          </p>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 12 }}>
            <img src="/images/coach-avatar.webp" alt="Markus B." loading="lazy" style={{ width: 44, height: 44, borderRadius: '50%', objectFit: 'cover', border: '2px solid #fff', boxShadow: '0 2px 8px rgba(15,23,41,.15)' }} />
            <div style={{ color: LC.muted, fontSize: 14, fontWeight: 600, textAlign: 'left' }}>Markus B.<br /><span style={{ fontWeight: 500 }}>Triathlon coach · Innsbruck</span></div>
          </div>
        </div>
      </section>

      {/* Switching: the comparison pages had 10 visitors in 90 days because
          nothing on the coach page pointed at them. */}
      <section className="lc-sectpad" style={{ paddingTop: 12 }}>
        <div ref={pushRef} className="lc-reveal" style={{ marginBottom: 22 }}>
          <Eyebrow>Switching platforms</Eyebrow>
          <h2 className="lc-big" style={{ margin: '14px 0 8px' }}>Coming from TrainingPeaks or Coachbox?</h2>
          <p className="lc-lead">Your athletes&rsquo; history comes across through Strava or Garmin Connect, with the full streams. What changes, what you keep, and where we are honestly behind:</p>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 16 }}>
          {[
            { to: '/trainingpeaks-alternative', t: 'Leaving TrainingPeaks', d: 'Calendar, structured workouts to Garmin, load and form, with zones from a measured lactate curve. One price for unlimited athletes.' },
            { to: '/coachbox-alternative', t: 'Leaving Coachbox', d: 'Lactate testing that is never metered: no per-test charge and no test credits, however many athletes you test.' },
            { to: '/lachart-vs-trainingpeaks', t: 'LaChart vs TrainingPeaks', d: 'A line-by-line feature and price comparison, including the things TrainingPeaks still does better.' },
          ].map((c, i) => (
            <Link key={c.to} to={c.to} ref={pushRef} className={`lc-reveal d${(i % 3) + 1} lc-card`} style={{ textDecoration: 'none' }}>
              <h3 style={{ margin: '0 0 7px', fontSize: 17, color: LC.ink }}>{c.t} &rarr;</h3>
              <p style={{ margin: 0, color: LC.muted, fontSize: 14.5, lineHeight: 1.55 }}>{c.d}</p>
            </Link>
          ))}
        </div>
      </section>

      {/* Pricing */}
      <section id="pricing" className="lc-sectpad" style={{ paddingTop: 12 }}>
        <div ref={pushRef} className="lc-reveal" style={{ textAlign: 'center', marginBottom: 28 }}>
          <Eyebrow>Coach plan</Eyebrow>
          <h2 className="lc-big" style={{ margin: '14px 0 0' }}>Run your whole roster — 2 weeks free</h2>
        </div>
        <div ref={pushRef} className="lc-reveal scale lc-card" style={{ maxWidth: 460, margin: '0 auto', border: '2px solid ' + LC.primary, textAlign: 'center', padding: 32 }}>
          <span style={{ display: 'inline-block', background: LC.primaryTint, color: LC.primaryDark, fontWeight: 700, fontSize: 13, padding: '5px 12px', borderRadius: 20, marginBottom: 14 }}>🎁 2-week free trial</span>
          <div style={{ fontSize: 46, fontWeight: 800, letterSpacing: '-.03em', color: LC.ink }}>€14.99<span style={{ fontSize: 17, color: LC.muted, fontWeight: 600 }}> / month</span></div>
          <p style={{ color: LC.muted, fontSize: 14, margin: '6px 0 0' }}>No charge today · cancel anytime</p>
          <ul style={{ listStyle: 'none', padding: 0, margin: '20px 0 24px', textAlign: 'left', display: 'flex', flexDirection: 'column', gap: 10 }}>
            {['Unlimited athletes', 'Branded PDF reports — your logo', 'Test on your athletes’ behalf', 'Coach dashboard & athlete switcher', 'Plan workouts into their calendars', 'Full training analysis per athlete', 'Everything in the Athlete plan'].map((li) => (
              <li key={li} style={{ display: 'flex', gap: 10, fontSize: 14.5, color: LC.text }}><Check />{li}</li>
            ))}
          </ul>
          <Link to="/signup?plan=coach" className="lc-btn-primary" style={{ width: '100%', justifyContent: 'center' }}>Start your 2-week free trial</Link>
        </div>
      </section>

      <SiteFooter />
    </div>
  );
};

export default ForCoaches;
