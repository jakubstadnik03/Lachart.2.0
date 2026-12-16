import { useEffect, useRef, useSyncExternalStore } from 'react';
import { API_ENDPOINTS } from '../config/api.config';
import { saveUserToStorage } from '../utils/userStorage';
import { getReturnSession } from '../utils/impersonation';
import { AUTO, getLanguage, isAutoChosen, isExplicitChoice, matchLanguage, setLanguage, PENDING_KEY, subscribe } from './index';

async function saveLanguageToAccount(code) {
  const token = localStorage.getItem('token');
  if (!token) return;
  try {
    const response = await fetch(API_ENDPOINTS.EDIT_PROFILE, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ language: code }),
    });
    if (!response.ok) return;
    const updatedUser = await response.json();
    saveUserToStorage(updatedUser);
    window.dispatchEvent(new CustomEvent('userUpdated', { detail: updatedUser }));
  } catch {
    /* offline or an older server: the device keeps the choice anyway */
  }
}

/**
 * Keeps the device language and the account's saved language in step.
 *  - Account has a language and nobody just picked another one here → use it.
 *  - Someone picked a language while logged out → that wins, and is saved.
 *  - "Automatic" chosen here → this device follows itself, the account is left alone.
 *  - Account has none → every device follows its own language; only a language
 *    someone actually picked is saved.
 */
export default function useLanguageSync(user) {
  const userId = user?._id || null;
  const accountLanguage = matchLanguage(user?.language);
  const pushedFor = useRef(null);
  const shown = useSyncExternalStore(subscribe, getLanguage, getLanguage);
  const reported = useRef(shown);

  // Pushes follow the language on screen: tell the server when it changes.
  useEffect(() => {
    if (!userId || reported.current === shown) return;
    reported.current = shown;
    import('../utils/mobileAppSync').then((m) => m.syncMobileAppActivity({ force: true })).catch(() => {});
  }, [userId, shown]);

  useEffect(() => {
    if (!userId) return;
    // An admin looking at someone else's account keeps their own language and
    // must never write one into the borrowed account.
    if (getReturnSession()) return;
    let pending = false;
    try {
      pending = localStorage.getItem(PENDING_KEY) === '1';
      if (pending) localStorage.removeItem(PENDING_KEY);
    } catch {
      /* storage unavailable */
    }
    if (isAutoChosen()) {
      if (pending && accountLanguage) saveLanguageToAccount(null);
      return;
    }
    const current = getLanguage();
    if (pending) {
      if (accountLanguage !== current) saveLanguageToAccount(current);
      pushedFor.current = userId;
      return;
    }
    if (accountLanguage) {
      if (accountLanguage !== current) setLanguage(accountLanguage);
      return;
    }
    if (pushedFor.current !== userId && isExplicitChoice()) {
      pushedFor.current = userId;
      saveLanguageToAccount(current);
    }
  }, [userId, accountLanguage]);

  // The picker was used while logged in.
  useEffect(() => {
    if (!userId) return undefined;
    const onChosen = (e) => {
      const code = e.detail === AUTO ? null : matchLanguage(e.detail);
      if ((code || e.detail === AUTO) && !getReturnSession()) saveLanguageToAccount(code);
    };
    window.addEventListener('lachart:language-chosen', onChosen);
    return () => window.removeEventListener('lachart:language-chosen', onChosen);
  }, [userId]);
}
