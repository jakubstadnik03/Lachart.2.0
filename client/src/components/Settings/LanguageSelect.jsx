import React, { useState } from 'react';
import { AUTO, getLanguagePreference, setAutoLanguage, useTranslation, PENDING_KEY } from '../../i18n';

/**
 * Language picker. The choice is stored on the device straight away; when
 * someone is logged in, useLanguageSync (mounted in App) also saves it to
 * their account so it follows them to other devices.
 */
export default function LanguageSelect({ className = '', compact = false, id = 'language-select' }) {
  const { t, languages, changeLanguage } = useTranslation('common');
  // "Automatic" may resolve to the language already on screen, which would not
  // re-render by itself.
  const [, refresh] = useState(0);

  const onChange = async (e) => {
    const code = e.target.value;
    try {
      // Picked while logged out: remember to push it to the account at login
      // instead of letting the account's older value overwrite it.
      if (!localStorage.getItem('token')) localStorage.setItem(PENDING_KEY, '1');
    } catch {
      /* storage unavailable */
    }
    if (code === AUTO) await setAutoLanguage();
    else await changeLanguage(code);
    refresh((n) => n + 1);
    window.dispatchEvent(new CustomEvent('lachart:language-chosen', { detail: code }));
  };

  return (
    <select
      id={id}
      value={getLanguagePreference()}
      onChange={onChange}
      aria-label={t('language')}
      className={
        className ||
        (compact
          ? 'text-xs bg-transparent border border-gray-300 rounded-md px-2 py-1 text-gray-600 focus:outline-none focus:ring-1 focus:ring-primary'
          : 'w-full sm:w-64 border border-gray-300 rounded-lg px-3 py-2 text-sm text-gray-900 bg-white focus:outline-none focus:ring-2 focus:ring-primary')
      }
    >
      <option value={AUTO}>{t('languageAuto')}</option>
      {languages.map((l) => (
        <option key={l.code} value={l.code}>
          {l.label}
        </option>
      ))}
    </select>
  );
}
