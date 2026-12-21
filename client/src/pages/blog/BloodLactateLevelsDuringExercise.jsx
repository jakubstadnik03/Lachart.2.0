import React from 'react';
import { Link } from 'react-router-dom';
import BlogPostLayout from './BlogPostLayout';

const FAQS = [
  {
    q: 'What is a normal blood lactate level at rest?',
    a: 'At rest, blood lactate in a healthy person is typically about 0.5 to 2 mmol/L, most often around 1 mmol/L. Values outside that range at rest, especially high ones without exercise, are a medical question rather than a training one.',
  },
  {
    q: 'What lactate level is the lactate threshold?',
    a: 'There is no single number. The first threshold (LT1) usually falls somewhere around 1.5 to 2.5 mmol/L, often described as the first clear rise above baseline. The second threshold (LT2) commonly sits between about 2.5 and 5 mmol/L. The well-known 4 mmol/L value (OBLA) is a fixed convention, not each athlete\'s true threshold.',
  },
  {
    q: 'How high can lactate go during exercise?',
    a: 'After an all-out effort of one to a few minutes, values of 10 to 15 mmol/L are common in trained athletes, and some reach 20 mmol/L or more. How high it goes depends on the effort, the athlete\'s glycolytic capacity and the sampling time.',
  },
  {
    q: 'Is a high lactate level bad?',
    a: 'During hard exercise, no. Lactate is a fuel and a signal, not a waste product that causes soreness. A high peak value simply reflects a strong glycolytic system. What matters for endurance is the intensity at which lactate starts to rise, not the peak.',
  },
  {
    q: 'Why are my lactate values different from my friend\'s at the same pace?',
    a: 'Because lactate is individual. Fitness, muscle fibre type, glycolytic capacity (VLaMax), diet and glycogen stores, the analyzer and the sampling site all change the numbers. That is why zones come from your own curve rather than from fixed values.',
  },
];

const cell = 'border border-gray-200 px-3 py-2';

const BloodLactateLevelsDuringExercise = () => (
  <BlogPostLayout
    slug="blood-lactate-levels-during-exercise"
    title="Blood Lactate Levels During Exercise: What Is Normal? (With Chart)"
    subtitle="What your lactate reading means at rest, on an easy run, at threshold and after an all-out effort, why your numbers differ from anyone else's, and how to turn them into training zones."
    category="Training Science"
    date="2026-12-20"
    readTime="8 min"
    image="/images/lactate_curve.jpg"
    imageAlt="A blood lactate curve rising from resting values through LT1 and LT2 to maximal effort"
    description="Normal blood lactate levels at rest and during exercise, in mmol/L: a chart from easy to maximal effort, where LT1 and LT2 usually sit, and why your values are individual."
    keywords="blood lactate levels during exercise, normal lactate levels, lactate levels chart, lactate mmol/l, normal lactate during exercise, lactate threshold mmol, resting lactate level, high lactate exercise"
    relatedSlugs={['lactate-test-interpretation', 'obla-dmax-iat-methods-compared']}
    faqs={FAQS}
  >
    <p>
      You pricked a finger, the analyzer says <strong>3.1 mmol/L</strong>, and now
      what? Is that easy, threshold, or too hard? Lactate numbers only mean something
      against a reference, so here is the reference: typical blood lactate values from
      rest to maximal effort, and why your own curve matters more than any table.
    </p>

    <h2>Blood lactate levels by intensity</h2>
    <p>
      Values are in millimoles per litre (mmol/L), from capillary blood at the
      fingertip or earlobe. Ranges are typical for healthy, trained adults; your own
      numbers can sit outside them and still be normal for you.
    </p>

    <div className="not-prose my-6 overflow-x-auto">
      <table className="w-full text-sm border-collapse">
        <thead>
          <tr className="bg-gray-50 text-left">
            <th className={`${cell} font-semibold`}>State</th>
            <th className={`${cell} font-semibold`}>Typical lactate</th>
            <th className={`${cell} font-semibold`}>What it feels like</th>
          </tr>
        </thead>
        <tbody className="text-gray-700">
          <tr><td className={`${cell} font-semibold`}>Rest</td><td className={cell}>0.5–2 mmol/L (often ~1)</td><td className={cell}>Sitting still</td></tr>
          <tr><td className={`${cell} font-semibold`}>Easy endurance (below LT1)</td><td className={cell}>Close to resting, about 1–2</td><td className={cell}>Conversational, could go for hours</td></tr>
          <tr><td className={`${cell} font-semibold`}>First threshold (LT1)</td><td className={cell}>Usually ~1.5–2.5</td><td className={cell}>Top of easy; talking starts to take effort</td></tr>
          <tr><td className={`${cell} font-semibold`}>Tempo (between LT1 and LT2)</td><td className={cell}>~2–4</td><td className={cell}>Comfortably hard, short sentences</td></tr>
          <tr><td className={`${cell} font-semibold`}>Second threshold (LT2)</td><td className={cell}>Commonly ~2.5–5</td><td className={cell}>About an hour&apos;s maximal effort</td></tr>
          <tr><td className={`${cell} font-semibold`}>Above LT2 (VO2max intervals)</td><td className={cell}>~5–10, rising each minute</td><td className={cell}>Minutes, not more</td></tr>
          <tr><td className={`${cell} font-semibold`}>After an all-out effort</td><td className={cell}>~10–15, sometimes 20+</td><td className={cell}>Maximal, one to a few minutes</td></tr>
        </tbody>
      </table>
    </div>

    <h2>Why there is no universal threshold number</h2>
    <p>
      The famous <strong>4 mmol/L</strong> threshold (OBLA) comes from early
      research that found it to be a reasonable average. It is a convention, and for
      many athletes it misses: a well-trained endurance athlete can reach LT2 at
      3 mmol/L, while an athlete with a high glycolytic rate may sit above 4 well
      before their true threshold. Fixed values put the zones in the wrong place for
      exactly the athletes who test most. Individual methods such as D-max, which
      read the threshold from the shape of your own curve, avoid that. (See{' '}
      <Link to="/blog/obla-dmax-iat-methods-compared">OBLA, D-max and IAT compared</Link>.)
    </p>

    <h2>What changes your numbers</h2>
    <ul>
      <li><strong>Fitness.</strong> Training shifts the whole curve to the right: the same pace produces less lactate.</li>
      <li><strong>Glycolytic capacity.</strong> A high <Link to="/blog/what-is-vlamax">VLaMax</Link> produces more lactate at every intensity.</li>
      <li><strong>Carbohydrate and glycogen.</strong> Low glycogen lowers lactate readings and can make you look fitter than you are.</li>
      <li><strong>Sampling.</strong> Sweat on the skin, squeezing the finger, or wiping the first drop badly all distort the reading. Earlobe and fingertip values also differ slightly.</li>
      <li><strong>The analyzer.</strong> Different devices read a little differently. Compare tests made with the same one. (See <Link to="/blog/best-lactate-analyzer-2026">lactate analyzers compared</Link>.)</li>
      <li><strong>Stage length.</strong> Short stages may not let lactate settle, so the same pace reads lower than it would after a longer stage.</li>
    </ul>

    <h2>From single readings to training zones</h2>
    <p>
      One number tells you little. A <strong>step test</strong>, with a sample at the
      end of each stage of rising intensity, gives you a curve, and the curve gives
      you LT1, LT2 and the zones between them. To see yours, enter each stage&apos;s
      power or pace, heart rate and lactate in the{' '}
      <Link to="/lactate-curve-calculator">free lactate curve calculator</Link>: it
      draws the curve, marks LT1 and LT2, and you can compare the methods side by
      side. If you have not tested yet, the{' '}
      <Link to="/blog/lactate-testing-protocol-guide">protocol guide</Link> covers
      stage length, increments and when to sample.
    </p>

    <h2>The bottom line</h2>
    <p>
      Resting lactate is about 1 mmol/L, easy training stays close to it, LT1 is the
      first clear rise, LT2 commonly sits between about 2.5 and 5, and maximal
      efforts go well past 10. Those ranges are a guide, not a rule: your zones should
      come from your own curve, measured the same way each time.
    </p>
  </BlogPostLayout>
);

export default BloodLactateLevelsDuringExercise;
