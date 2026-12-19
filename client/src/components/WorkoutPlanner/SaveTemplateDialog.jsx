import React, { useEffect, useState } from 'react';
import ReactDOM from 'react-dom';
import { XMarkIcon, BookmarkIcon } from '@heroicons/react/24/outline';
import { useTranslation } from '../../i18n';
import Trans from '../../i18n/Trans';

/**
 * Saving a session as a template used to be a browser prompt for the name;
 * the category came silently from the plan and the description with it,
 * whether or not that was wanted. This asks for the three things a template
 * is filed by — name, category, description — with the plan's values ready.
 */
export default function SaveTemplateDialog({
  initialName = '', initialCategory = '', initialDescription = '', initialComment = '',
  categories = [], saving = false, onSave, onClose,
  // Saving from a finished activity also files the template by difficulty and
  // lets the sport be corrected; the plan modal knows both and passes neither.
  initialDifficulty = null, difficulties = [], initialSport = '', sportOptions = [],
  note = null,
}) {
  const { t } = useTranslation('planner');
  const [name, setName] = useState(initialName);
  const [category, setCategory] = useState(initialCategory || '');
  const [description, setDescription] = useState(initialDescription || '');
  const [comment, setComment] = useState(initialComment || '');
  const [difficulty, setDifficulty] = useState(initialDifficulty || '');
  const [sport, setSport] = useState(initialSport || '');

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose?.(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const submit = (e) => {
    e?.preventDefault?.();
    if (!name.trim() || saving) return;
    onSave?.({
      name: name.trim(), category: category || '', description: description.trim(), comment: comment.trim(),
      ...(difficulties.length ? { difficulty: difficulty || '' } : {}),
      ...(sportOptions.length ? { sport: sport || initialSport } : {}),
    });
  };

  const field = 'w-full text-sm px-3 py-2 rounded-xl border border-slate-200 bg-white text-slate-800 outline-none focus:border-primary/40 focus:ring-2 focus:ring-primary/20';
  return ReactDOM.createPortal(
    <div
      className="fixed inset-0 flex items-center justify-center bg-slate-900/40 p-4"
      // Above the plan modal it opens from (that one sits at 99998).
      style={{ pointerEvents: 'auto', zIndex: 99999 }}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={t('saveTemplate.title')}
    >
      <form
        className="w-full max-w-sm max-h-[90vh] overflow-y-auto rounded-2xl bg-white shadow-2xl ring-1 ring-slate-200"
        onClick={(e) => e.stopPropagation()}
        onSubmit={submit}
      >
        <div className="flex items-center gap-2 px-4 pt-4 pb-3 border-b border-slate-100">
          <BookmarkIcon className="w-4 h-4 text-primary" />
          <h3 className="text-sm font-bold text-slate-900 flex-1">{t('saveTemplate.title')}</h3>
          <button type="button" onClick={onClose} aria-label={t('common:actions.close')} className="p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100">
            <XMarkIcon className="w-4 h-4" />
          </button>
        </div>
        <div className="px-4 py-3 space-y-3">
          <label className="block">
            <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1">{t('common:people.name')}</span>
            <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder={t('saveTemplate.namePlaceholder')} className={field} />
          </label>
          {sportOptions.length > 0 && (
            <label className="block">
              <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1">{t('saveTemplate.sport')}</span>
              <select value={sport} onChange={(e) => setSport(e.target.value)} className={field}>
                {sportOptions.map((s) => <option key={s} value={s}>{t(`sports.${s}`)}</option>)}
              </select>
            </label>
          )}
          {difficulties.length > 0 && (
            <div>
              <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1">{t('saveTemplate.difficulty')}</span>
              <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label={t('saveTemplate.difficulty')}>
                {difficulties.map((d) => (
                  <button
                    key={d}
                    type="button"
                    role="radio"
                    aria-checked={difficulty === d}
                    onClick={() => setDifficulty(difficulty === d ? '' : d)}
                    className={`px-2 py-2 rounded-xl border text-xs font-semibold ${difficulty === d ? 'border-primary bg-primary/10 text-primary' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}
                  >
                    {t(`saveTemplate.difficulties.${d}`)}
                  </button>
                ))}
              </div>
            </div>
          )}
          <label className="block">
            <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1">{t('saveTemplate.category')}</span>
            <select value={category} onChange={(e) => setCategory(e.target.value)} className={field}>
              <option value="">{t('saveTemplate.noCategory')}</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select>
          </label>
          <label className="block">
            <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1">{t('common:people.description')}</span>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
              placeholder={t('saveTemplate.descriptionPlaceholder')}
              className={`${field} resize-y`}
            />
            <span className="block text-[10px] text-slate-400 mt-1">{t('saveTemplate.descriptionHint')}</span>
          </label>
          <label className="block">
            <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1"><Trans i18nKey="planner:saveTemplate.commentLabel" components={{ hint: <span className="normal-case font-normal text-slate-300" /> }} /></span>
            <textarea
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              rows={2}
              placeholder={t('saveTemplate.commentPlaceholder')}
              className={`${field} resize-y`}
            />
          </label>
        </div>
        {note && <p className="px-4 pb-2 text-[11px] text-slate-500">{note}</p>}
        <div className="px-4 pb-4 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50">{t('common:actions.cancel')}</button>
          <button type="submit" disabled={!name.trim() || saving} className="px-3 py-2 rounded-xl bg-primary text-white text-xs font-semibold hover:opacity-90 disabled:opacity-40">
            {saving ? t('common:actions.saving') : t('saveTemplate.save')}
          </button>
        </div>
      </form>
    </div>,
    document.getElementById('app-modal-root') || document.body,
  );
}
