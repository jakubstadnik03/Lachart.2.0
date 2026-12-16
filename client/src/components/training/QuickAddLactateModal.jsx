import React, { useState, useEffect, useRef } from 'react';
import { motion } from 'framer-motion';
import { BeakerIcon, ChevronDownIcon } from '@heroicons/react/24/outline';
import BottomSheet from '../shared/BottomSheet';
import { sanitizeLactateInput, parseLactateValue } from '../../utils/lactateInput';
import tc from '../../i18n/content';
import { getFixedT, useTranslation } from '../../i18n';
import { getLocale } from '../../i18n/format';

const tr = getFixedT('training');

const SPORT_LABELS = { bike: 'Bike', run: 'Run', swim: 'Swim' };

function formatDate(dateStr) {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString(getLocale('en-GB'), { day: '2-digit', month: 'short', year: 'numeric' });
}

export default function QuickAddLactateModal({ isOpen, onClose, trainings = [], onSave }) {
  useTranslation('training'); // re-render on a language change
  const [lactateValue, setLactateValue] = useState('');
  const [blockTitle, setBlockTitle] = useState('');
  const [selectedTrainingId, setSelectedTrainingId] = useState('');
  const [selectedIntervalIdx, setSelectedIntervalIdx] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');
  const lactateInputRef = useRef(null);

  const sortedTrainings = [...trainings]
    .filter(t => t._id)
    .sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0))
    .slice(0, 50);

  const selectedTraining = sortedTrainings.find(t => t._id === selectedTrainingId);
  const intervals = selectedTraining?.results || [];

  useEffect(() => {
    if (isOpen) setTimeout(() => lactateInputRef.current?.focus(), 120);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) {
      setLactateValue('');
      setBlockTitle('');
      setSelectedTrainingId('');
      setSelectedIntervalIdx('');
      setError('');
      setIsSaving(false);
    }
  }, [isOpen]);

  useEffect(() => { setSelectedIntervalIdx(''); }, [selectedTrainingId]);

  const handleSave = async () => {
    const parsed = parseLactateValue(lactateValue);
    if (parsed == null) {
      setError(tr('quick.invalid'));
      return;
    }
    setError('');
    setIsSaving(true);
    try {
      await onSave({
        lactateValue: parsed,
        blockTitle: blockTitle.trim(),
        trainingId: selectedTrainingId || null,
        intervalIndex: selectedIntervalIdx !== '' ? parseInt(selectedIntervalIdx) : null,
      });
      onClose();
    } catch (e) {
      setError(e?.response?.data?.message || e?.message || 'Save failed. Please try again.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) handleSave();
    if (e.key === 'Escape') onClose();
  };

  return (
    <BottomSheet
      open={isOpen}
      onClose={onClose}
      title={tr('quick.title')}
      icon={<BeakerIcon className="w-4 h-4 text-primary" />}
      maxWidth="sm:max-w-md"
    >
      <div className="px-5 py-4 space-y-4" onKeyDown={handleKeyDown}>
        {/* Lactate value */}
        <div>
          <label className="block text-xs font-semibold text-gray-700 mb-1.5">
            {tr('quick.value')} <span className="text-red-400">*</span>
            <span className="ml-1 font-normal text-gray-400">(mmol/L)</span>
          </label>
          <div className="relative">
            <input
              ref={lactateInputRef}
              type="text"
              inputMode="decimal"
              placeholder="e.g. 2.5"
              value={lactateValue}
              onChange={e => setLactateValue(sanitizeLactateInput(e.target.value))}
              className="w-full h-12 px-4 text-lg font-semibold rounded-2xl border border-gray-200 focus:border-primary focus:ring-2 focus:ring-primary/20 outline-none transition-all bg-gray-50 focus:bg-white"
            />
            <span className="absolute right-4 top-1/2 -translate-y-1/2 text-sm font-medium text-gray-400">mmol/L</span>
          </div>
        </div>

        {/* Block / interval title */}
        <div>
          <label className="block text-xs font-semibold text-gray-700 mb-1.5">
            {tr('quick.block')}
            <span className="ml-1 font-normal text-gray-400">{tr('quick.optional')}</span>
          </label>
          <input
            type="text"
            placeholder={tr('quick.blockPlaceholder')}
            value={blockTitle}
            onChange={e => setBlockTitle(e.target.value)}
            className="w-full h-10 px-3.5 text-sm rounded-2xl border border-gray-200 focus:border-primary focus:ring-2 focus:ring-primary/20 outline-none transition-all bg-gray-50 focus:bg-white"
          />
        </div>

        {/* Training selector */}
        <div>
          <label className="block text-xs font-semibold text-gray-700 mb-1.5">
            {tr('quick.assignTraining')}
            <span className="ml-1 font-normal text-gray-400">{tr('quick.optional')}</span>
          </label>
          <div className="relative">
            <select
              value={selectedTrainingId}
              onChange={e => setSelectedTrainingId(e.target.value)}
              className="w-full h-10 pl-3.5 pr-8 text-sm rounded-2xl border border-gray-200 focus:border-primary focus:ring-2 focus:ring-primary/20 outline-none transition-all bg-gray-50 focus:bg-white appearance-none cursor-pointer"
            >
              <option value="">{tr('quick.noTraining')}</option>
              {sortedTrainings.map(t => (
                <option key={t._id} value={t._id}>
                  {tc(SPORT_LABELS[t.sport]) || t.sport} &nbsp;
                  {t.title || 'Untitled'} &nbsp;·&nbsp; {formatDate(t.date)}
                </option>
              ))}
            </select>
            <ChevronDownIcon className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 pointer-events-none" />
          </div>
        </div>

        {/* Interval selector */}
        {selectedTraining && intervals.length > 0 && (
          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1.5">
              {tr('quick.assignInterval')}
              <span className="ml-1 font-normal text-gray-400">{tr('quick.optionalNew')}</span>
            </label>
            <div className="relative">
              <select
                value={selectedIntervalIdx}
                onChange={e => setSelectedIntervalIdx(e.target.value)}
                className="w-full h-10 pl-3.5 pr-8 text-sm rounded-2xl border border-gray-200 focus:border-primary focus:ring-2 focus:ring-primary/20 outline-none transition-all bg-gray-50 focus:bg-white appearance-none cursor-pointer"
              >
                <option value="">{tr('quick.newInterval')}</option>
                {intervals.map((r, idx) => (
                  <option key={idx} value={idx}>
                    {tr('quick.intervalN', { n: r.interval || idx + 1 })}
                    {r.lactate ? ` ${tr('quick.current', { value: r.lactate }).trim()}` : ''}
                    {r.duration ? ` · ${r.duration}` : ''}
                    {r.power ? ` · ${r.power}` : ''}
                  </option>
                ))}
              </select>
              <ChevronDownIcon className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 pointer-events-none" />
            </div>
          </div>
        )}

        {error && (
          <p className="text-xs text-red-600 bg-red-50 border border-red-100 rounded-xl px-3 py-2">
            {error}
          </p>
        )}

        {/* Actions */}
        <div className="flex items-center gap-3 pb-2">
          <button
            onClick={onClose}
            className="flex-1 h-11 rounded-2xl border border-gray-200 text-sm font-medium text-gray-600 hover:bg-gray-50 transition-colors"
          >
            {tr('cancel')}
          </button>
          <motion.button
            whileTap={{ scale: 0.97 }}
            onClick={handleSave}
            disabled={isSaving || !lactateValue}
            className="flex-[2] h-11 rounded-2xl bg-primary text-white text-sm font-semibold hover:bg-primary/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
          >
            {isSaving ? (
              <>
                <div className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" />
                {tr('savingDots')}
              </>
            ) : (
              <>
                <BeakerIcon className="w-4 h-4" />
                {tr('quick.save')}
              </>
            )}
          </motion.button>
        </div>
      </div>
    </BottomSheet>
  );
}
