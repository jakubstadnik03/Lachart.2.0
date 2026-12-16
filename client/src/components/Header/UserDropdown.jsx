import React, { useRef, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../context/AuthProvider';
import { motion, AnimatePresence } from 'framer-motion';
import { getAvatarBySportAndGender, onAvatarError } from '../../utils/avatarUtils';
import { useTranslation } from '../../i18n';

export const UserDropdown = ({ isOpen, setIsOpen, user: propUser, disabled }) => {
  const dropdownRef = useRef(null);
  const { user: authUser, logout } = useAuth();
  const { t } = useTranslation('nav');

  // For avatar/name in header always show logged-in user (coach sees own face, not athlete's)
  const displayUser = authUser || propUser;

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
        setIsOpen(false);
      }
    };

    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isOpen, setIsOpen]);

  const handleLogout = async () => {
    try {
      await logout();
      setIsOpen(false);
    } catch (error) {
      console.error('Logout error:', error);
    }
  };

  // Funkce pro určení avataru podle role a sportu
  const getAvatar = (user) => {
    // Default avatar for demo mode or when user data is empty
    if (!user || !user.role) {
      return '/images/triathlete-avatar.jpg';
    }

    // Use the new utility function
    return getAvatarBySportAndGender(user);
  };

  return (
    <div className="relative" ref={dropdownRef}>
      <button
        onClick={() => !disabled && setIsOpen(!isOpen)}
        className={`flex items-center space-x-2 sm:space-x-3 min-h-[44px] px-2 rounded-lg hover:bg-gray-100 transition-colors touch-manipulation ${
          disabled ? 'opacity-50 cursor-not-allowed' : ''
        }`}
        disabled={disabled}
      >
        <img
          src={getAvatar(displayUser)} onError={onAvatarError(displayUser)}
          alt={t('menu.avatarAlt')}
          className="w-8 h-8 rounded-full"
          key={displayUser?._id}
        />
        <div className="hidden lg:block text-left">
          <p className="text-sm font-medium text-gray-700">
            {displayUser?.name || 'Demo'} {displayUser?.surname || 'User'}
          </p>
          <p className="text-xs text-gray-500">{displayUser?.email || 'demo@example.com'}</p>
        </div>
      </button>

      <AnimatePresence>
        {isOpen && !disabled && (
          <motion.div
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.2 }}
            className="absolute right-0 mt-2 w-52 bg-white rounded-lg shadow-lg py-1 z-50"
          >
            <Link
              to="/profile"
              className="block px-4 py-3 sm:py-2 text-sm text-gray-700 hover:bg-gray-100 active:bg-gray-100"
              onClick={() => setIsOpen(false)}
            >
              {t('menu.profile')}
            </Link>
            <Link
              to="/settings"
              className="block px-4 py-3 sm:py-2 text-sm text-gray-700 hover:bg-gray-100 active:bg-gray-100"
              onClick={() => setIsOpen(false)}
            >
              {t('menu.settings')}
            </Link>
            <button
              onClick={handleLogout}
              className="block w-full text-left px-4 py-3 sm:py-2 text-sm text-red-600 hover:bg-gray-100 active:bg-gray-100"
            >
              {t('menu.logOut')}
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}; 