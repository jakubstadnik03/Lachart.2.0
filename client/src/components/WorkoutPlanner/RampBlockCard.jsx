import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from '../../i18n';
import { RAMP_MIN_STEPS, RAMP_MAX_STEPS } from './rampBlock';

/** A field that commits as it is typed when the text is already a value, and tidies up on leaving. */
function LiveField({ value, parse, isComplete, onCommit, label, inputMode = 'numeric', className = '', placeholder }) {
  const [text, setText] = useState(value);
  const editing = useRef(false);
  useEffect(() => { if (!editing.current) setText(value); }, [value]);

  const commit = (raw) => {
    const v = parse(raw);
    if (v > 0) onCommit(v);
  };

  return (
    <input
      type="text"
      inputMode={inputMode}
      aria-label={label}
      value={text}
      placeholder={placeholder}
      onFocus={(e) => { editing.current = true; e.target.select(); }}
      onChange={(e) => {
        setText(e.target.value);
        // On a phone, tapping Save does not take the focus out of the field
        // first, so waiting for blur would save the previous number.
        if (isComplete(e.target.value)) commit(e.target.value);
      }}
      onBlur={(e) => {
        editing.current = false;
        if (e.target.value !== value && !isComplete(e.target.value)) commit(e.target.value);
        setText(value);
      }}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
      className={`text-base font-bold text-center tabular-nums bg-transparent text-slate-800 focus:outline-none ${className}`}
    />
  );
}

function Nudge({ label, disabled, onClick, children }) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="w-10 h-10 shrink-0 text-lg font-bold text-slate-500 hover:bg-slate-100 active:bg-slate-200 disabled:opacity-30"
    >
      {children}
    </button>
  );
}

const boxClass = 'flex items-center rounded-lg border border-slate-200 bg-slate-50 overflow-hidden focus-within:ring-2 focus-within:ring-primary/30';

/**
 * A warm-up, cool-down or build as one box: how many steps, how long each,
 * from what to what. It moves, and is deleted, as a whole.
 *
 * @param {object} ramp      from readRamp()
 * @param {object} intensity {unit, format(value), parse(text), isComplete(text)}
 * @param {object} length    {format, parse, isComplete, step, min} for one step
 * @param {ReactNode} children the steps themselves, shown when asked for or
 *                             when they no longer form an even ramp
 */
export default function RampBlockCard({
  title, summary, color, ramp, intensity, length, onChange,
  dragHandle, reorder, highlighted = false, stepIds = [], children,
}) {
  const { t: tr } = useTranslation('planner');
  const [open, setOpen] = useState(false);
  const showSteps = open || !ramp.even;

  return (
    <div
      data-block-steps={stepIds.join(' ')}
      className={`rounded-xl border-2 bg-white overflow-hidden shadow-xs transition-all duration-300 ${
        highlighted ? 'ring-2 ring-primary ring-offset-1 shadow-md' : ''
      }`}
      style={{ borderColor: `${color.bg}66` }}
    >
      <div className="px-3 py-2.5 flex flex-col gap-3">
        <div className="flex items-center gap-1.5 min-w-0">
          {dragHandle}
          <div className="flex-1 min-w-0">
            <div className="text-sm font-bold truncate" style={{ color: color.text }}>{title}</div>
            <div className="text-xs text-slate-500 truncate">{summary}</div>
          </div>
          {reorder}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="min-w-0">
            <div className="text-[11px] font-semibold text-slate-500 mb-1">{tr('builder.steps')}</div>
            <div className={boxClass}>
              <Nudge label={tr('builder.rampStepFewer')} disabled={ramp.count <= RAMP_MIN_STEPS}
                onClick={() => onChange({ count: ramp.count - 1 })}>−</Nudge>
              <span className="flex-1 min-w-0 text-base font-bold text-center tabular-nums text-slate-800">{ramp.count}</span>
              <Nudge label={tr('builder.rampStepMore')} disabled={ramp.count >= RAMP_MAX_STEPS}
                onClick={() => onChange({ count: ramp.count + 1 })}>+</Nudge>
            </div>
          </div>

          {ramp.even && (
            <div className="min-w-0">
              <div className="text-[11px] font-semibold text-slate-500 mb-1">{tr('ramp.each')}</div>
              <div className={boxClass}>
                <Nudge label={tr('builder.shorter')} disabled={ramp.each <= length.min}
                  onClick={() => onChange({ each: Math.max(length.min, ramp.each - length.step) })}>−</Nudge>
                <LiveField label={tr('builder.rampStepDuration')} value={length.format(ramp.each)}
                  parse={length.parse} isComplete={length.isComplete} inputMode="text"
                  onCommit={(v) => onChange({ each: v })} className="flex-1 min-w-0 w-0 py-2"/>
                <Nudge label={tr('builder.longer')} onClick={() => onChange({ each: ramp.each + length.step })}>+</Nudge>
              </div>
            </div>
          )}

          {ramp.even && [['from', tr('builder.from')], ['to', tr('builder.to')]].map(([end, label]) => (
            <div key={end} className="min-w-0">
              <div className="text-[11px] font-semibold text-slate-500 mb-1">{label}</div>
              <div className={`${boxClass} px-3`}>
                <LiveField label={`${title}: ${label}`} value={ramp[end] ? intensity.format(ramp[end]) : ''}
                  parse={intensity.parse} isComplete={intensity.isComplete} inputMode={intensity.inputMode}
                  placeholder="–" onCommit={(v) => onChange({ [end]: v })} className="flex-1 min-w-0 w-0 py-2"/>
                <span className="text-xs font-semibold text-slate-400 shrink-0">{intensity.unit}</span>
              </div>
            </div>
          ))}
        </div>

        {ramp.even ? (
          <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open}
            className="self-start text-xs font-semibold text-slate-500 hover:text-slate-700 py-3 -my-2 sm:py-1 sm:my-0">
            {open ? tr('builder.hideSteps') : tr('builder.editSteps')}
          </button>
        ) : (
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-xs text-slate-500">{tr('builder.rampTuned')}</span>
            <button type="button" onClick={() => { setOpen(false); onChange({ even: true }); }}
              className="text-xs font-semibold text-primary hover:bg-primary/5 px-2 py-1 rounded-lg">
              {tr('builder.rampEven')}
            </button>
          </div>
        )}
      </div>

      {showSteps && <div className="px-2 pb-2 flex flex-col gap-1.5">{children}</div>}
    </div>
  );
}
