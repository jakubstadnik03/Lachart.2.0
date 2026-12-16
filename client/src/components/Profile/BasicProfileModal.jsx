import React, { useState, useEffect } from 'react';
import Modal from '../Modal';
import { useAuth } from '../../context/AuthProvider';
import { heightLabel, weightLabel, resolveDistanceUnitSystem } from '../../utils/unitsConverter';
import { useTranslation } from '../../i18n';

const BasicProfileModal = ({ isOpen, onClose, onSubmit, userData }) => {
  const { t } = useTranslation('profile');
  const { user } = useAuth();
  const unitSystem = resolveDistanceUnitSystem(user);
  const [formData, setFormData] = useState({});
  const [error, setError] = useState('');

  // Re-sync form when modal opens or userData changes so existing profile values are shown
  useEffect(() => {
    if (isOpen && userData) {
      const initialFormData = {
        name: userData.name || '',
        dateOfBirth: userData.dateOfBirth ? formatDateForInput(userData.dateOfBirth) : '',
        address: userData.address || '',
        phone: userData.phone || '',
        height: userData.height ?? '',
        weight: userData.weight ?? '',
        sport: userData.sport || '',
        specialization: userData.specialization || '',
        gender: userData.gender || 'male',
        bio: userData.bio || '',
      };
      setFormData(initialFormData);
    }
  }, [userData, isOpen]);

  const formatDateForInput = (dateString) => {
    if (!dateString) return '';
    try {
      if (typeof dateString === 'string' && dateString.includes('.')) {
        const [day, month, year] = dateString.split('.');
        const fullYear = year && year.length === 2 ? `20${year}` : year;
        if (!fullYear || !month || !day) return '';
        const date = new Date(`${fullYear}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`);
        if (isNaN(date.getTime())) return '';
        return date.toISOString().split('T')[0];
      }
      const date = new Date(dateString);
      if (isNaN(date.getTime())) return '';
      const day = date.getDate().toString().padStart(2, '0');
      const month = (date.getMonth() + 1).toString().padStart(2, '0');
      const year = date.getFullYear();
      return `${year}-${month}-${day}`;
    } catch (error) {
      console.error('Error formatting date:', error);
      return '';
    }
  };

  const parseDateForSubmit = (dateString) => {
    if (!dateString) return '';
    try {
      const date = new Date(dateString + 'T00:00:00.000Z');
      if (isNaN(date.getTime())) return '';
      return date.toISOString();
    } catch (error) {
      console.error('Error parsing date:', error);
      return '';
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    setError('');

    if (!formData.name?.trim()) {
      setError(t('errors.nameRequired'));
      return;
    }

    const dataToSubmit = {
      ...formData,
      dateOfBirth: parseDateForSubmit(formData.dateOfBirth),
    };

    onSubmit(dataToSubmit);
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={t('basicModal.title')}>
      <form onSubmit={handleSubmit} className="space-y-4 sm:space-y-6">
        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700 sm:p-4 sm:text-sm">
            {error}
          </div>
        )}

        <p className="mb-3 text-xs leading-relaxed text-gray-600 sm:mb-4 sm:text-sm">
          {t('basicModal.intro')}
        </p>

        <div className="grid grid-cols-1 gap-3 min-w-0 md:grid-cols-2 md:gap-6">
          <div className="space-y-2">
            <label className="block text-sm font-semibold text-gray-700">{t('fields.dateOfBirthRequired')}</label>
            <input
              type="date"
              value={formData.dateOfBirth || ''}
              onChange={(e) => setFormData(prev => ({ ...prev, dateOfBirth: e.target.value }))}
              className="min-w-0 w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5 text-sm transition-all focus:border-transparent focus:outline-none focus:ring-2 focus:ring-primary sm:px-4 sm:py-3"
              required
            />
          </div>
          
          <div className="space-y-2">
            <label className="block text-sm font-semibold text-gray-700">{t('fields.address')}</label>
            <input
              type="text"
              value={formData.address || ''}
              onChange={(e) => setFormData(prev => ({ ...prev, address: e.target.value }))}
              className="min-w-0 w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5 text-sm transition-all focus:border-transparent focus:outline-none focus:ring-2 focus:ring-primary sm:px-4 sm:py-3"
              placeholder={t('placeholders.address')}
            />
          </div>

          <div className="space-y-2">
            <label className="block text-sm font-semibold text-gray-700">{t('fields.phone')}</label>
            <input
              type="tel"
              value={formData.phone || ''}
              onChange={(e) => setFormData(prev => ({ ...prev, phone: e.target.value }))}
              className="min-w-0 w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5 text-sm transition-all focus:border-transparent focus:outline-none focus:ring-2 focus:ring-primary sm:px-4 sm:py-3"
              placeholder="+420 123 456 789"
            />
          </div>

          <div className="space-y-2">
            <label className="block text-sm font-semibold text-gray-700">{t('fields.heightUnit', { unit: heightLabel(unitSystem) })}</label>
            <input
              type="number"
              value={formData.height || ''}
              onChange={(e) => setFormData(prev => ({ ...prev, height: e.target.value }))}
              className="min-w-0 w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5 text-sm transition-all focus:border-transparent focus:outline-none focus:ring-2 focus:ring-primary sm:px-4 sm:py-3"
              placeholder="175"
              min="0"
            />
          </div>

          <div className="space-y-2">
            <label className="block text-sm font-semibold text-gray-700">{t('fields.weightUnit', { unit: weightLabel(unitSystem) })}</label>
            <input
              type="number"
              value={formData.weight || ''}
              onChange={(e) => setFormData(prev => ({ ...prev, weight: e.target.value }))}
              className="min-w-0 w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5 text-sm transition-all focus:border-transparent focus:outline-none focus:ring-2 focus:ring-primary sm:px-4 sm:py-3"
              placeholder="70"
              min="0"
            />
          </div>

          <div className="space-y-2">
            <label className="block text-sm font-semibold text-gray-700">{t('fields.sportRequired')}</label>
            <select
              value={formData.sport || ''}
              onChange={(e) => setFormData(prev => ({ ...prev, sport: e.target.value }))}
              className="min-w-0 w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5 text-sm transition-all focus:border-transparent focus:outline-none focus:ring-2 focus:ring-primary sm:px-4 sm:py-3"
              required
            >
              <option value="">{t('placeholders.selectSport')}</option>
              <option value="triathlon">{t('common:sports.triathlon')}</option>
              <option value="cycling">{t('common:sports.bike')}</option>
              <option value="running">{t('common:sports.run')}</option>
              <option value="swimming">{t('common:sports.swim')}</option>
            </select>
          </div>

          <div className="space-y-2">
            <label className="block text-sm font-semibold text-gray-700">{t('fields.gender')}</label>
            <select
              value={formData.gender || 'male'}
              onChange={(e) => setFormData(prev => ({ ...prev, gender: e.target.value }))}
              className="min-w-0 w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5 text-sm transition-all focus:border-transparent focus:outline-none focus:ring-2 focus:ring-primary sm:px-4 sm:py-3"
            >
              <option value="male">{t('common:people.male')}</option>
              <option value="female">{t('common:people.female')}</option>
            </select>
          </div>

          <div className="space-y-2">
            <label className="block text-sm font-semibold text-gray-700">{t('fields.specialization')}</label>
            <input
              type="text"
              value={formData.specialization || ''}
              onChange={(e) => setFormData(prev => ({ ...prev, specialization: e.target.value }))}
              className="min-w-0 w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5 text-sm transition-all focus:border-transparent focus:outline-none focus:ring-2 focus:ring-primary sm:px-4 sm:py-3"
              placeholder={t('placeholders.specialization')}
            />
          </div>

          <div className="space-y-2 md:col-span-2">
            <label className="block text-sm font-semibold text-gray-700">{t('fields.bio')}</label>
            <textarea
              value={formData.bio || ''}
              onChange={(e) => setFormData(prev => ({ ...prev, bio: e.target.value }))}
              rows={4}
              className="min-w-0 w-full resize-none rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5 text-sm transition-all focus:border-transparent focus:outline-none focus:ring-2 focus:ring-primary sm:px-4 sm:py-3"
              placeholder={t('placeholders.bio')}
            />
          </div>
        </div>

        <div className="flex flex-col-reverse gap-2 border-t border-gray-200 pt-3 sm:flex-row sm:justify-end sm:gap-3 sm:pt-4">
          <button
            type="button"
            onClick={onClose}
            className="w-full rounded-xl border-2 border-gray-300 bg-white px-4 py-2.5 text-sm font-semibold text-gray-700 transition-all hover:bg-gray-50 sm:w-auto sm:px-6 sm:py-3"
          >
            {t('actions.skipForNow')}
          </button>
          <button
            type="submit"
            className="w-full rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-white shadow-md transition-all hover:bg-primary-dark hover:shadow-lg sm:w-auto sm:px-6 sm:py-3"
          >
            {t('common:actions.continue')}
          </button>
        </div>
      </form>
    </Modal>
  );
};

export default BasicProfileModal;
