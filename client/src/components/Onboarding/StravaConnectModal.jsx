import React, { useState } from 'react';
import Modal from '../Modal';
import { getStravaAuthUrl } from '../../services/api';
import { useNotification } from '../../context/NotificationContext';
import { useTranslation } from '../../i18n';
import Trans from '../../i18n/Trans';

const StravaConnectModal = ({ isOpen, onClose, onSkip }) => {
  const [isConnecting, setIsConnecting] = useState(false);
  const { addNotification } = useNotification();
  const { t } = useTranslation('onboarding');

  const handleConnect = async () => {
    try {
      setIsConnecting(true);
      const url = await getStravaAuthUrl();
      window.location.href = url;
    } catch (error) {
      console.error('Strava connect error:', error);
      addNotification(t('stravaModal.connectFailed'), 'error');
      setIsConnecting(false);
    }
  };

  const handleSkip = () => {
    if (onSkip) {
      onSkip();
    } else {
      onClose();
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={handleSkip} title={t('stravaModal.title')}>
      <div className="space-y-6">
        <div className="text-center">
          <div className="mx-auto w-16 h-16 bg-orange-100 rounded-full flex items-center justify-center mb-4">
            <img src="/icon/strava.png" alt="Strava" className="w-8 h-8" />
          </div>
          <h3 className="text-xl font-bold text-gray-900 mb-2">{t('stravaModal.heading')}</h3>
          <p className="text-sm text-gray-600">
            {t('stravaModal.lead')}
          </p>
        </div>

        <div className="bg-gradient-to-r from-orange-50 to-orange-100 border-2 border-orange-300 rounded-xl p-5">
          <h4 className="text-base font-bold text-gray-900 mb-3 flex items-center gap-2">
            <span className="text-orange-600">✨</span> {t('stravaModal.unlock')}
          </h4>
          <ul className="text-sm text-gray-800 space-y-2">
            <li className="flex items-start gap-2">
              <span className="text-orange-600 font-bold mt-0.5">✓</span>
              <div>
                <Trans i18nKey="onboarding:stravaModal.features.import" components={{ b: <strong /> }} />
              </div>
            </li>
            <li className="flex items-start gap-2">
              <span className="text-orange-600 font-bold mt-0.5">✓</span>
              <div>
                <Trans i18nKey="onboarding:stravaModal.features.recommendations" components={{ b: <strong /> }} />
              </div>
            </li>
            <li className="flex items-start gap-2">
              <span className="text-orange-600 font-bold mt-0.5">✓</span>
              <div>
                <Trans i18nKey="onboarding:stravaModal.features.progress" components={{ b: <strong /> }} />
              </div>
            </li>
            <li className="flex items-start gap-2">
              <span className="text-orange-600 font-bold mt-0.5">✓</span>
              <div>
                <Trans i18nKey="onboarding:stravaModal.features.load" components={{ b: <strong /> }} />
              </div>
            </li>
            <li className="flex items-start gap-2">
              <span className="text-orange-600 font-bold mt-0.5">✓</span>
              <div>
                <Trans i18nKey="onboarding:stravaModal.features.profile" components={{ b: <strong /> }} />
              </div>
            </li>
          </ul>
        </div>
        
        <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
          <p className="text-sm text-blue-800">
            <Trans i18nKey="onboarding:stravaModal.tip" components={{ b: <strong /> }} />
          </p>
        </div>

        <div className="flex flex-col sm:flex-row gap-3 pt-4">
          <button
            type="button"
            onClick={handleSkip}
            className="flex-1 px-6 py-3 text-sm font-semibold text-gray-700 bg-white border-2 border-gray-300 rounded-xl hover:bg-gray-50 transition-all"
          >
            {t('stravaModal.skip')}
          </button>
          <button
            type="button"
            onClick={handleConnect}
            disabled={isConnecting}
            className="flex-1 px-6 py-3 text-sm font-semibold text-white bg-orange-600 rounded-xl hover:bg-orange-700 shadow-md hover:shadow-lg transition-all disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isConnecting ? t('stravaModal.connecting') : t('stravaModal.connect')}
          </button>
        </div>
      </div>
    </Modal>
  );
};

export default StravaConnectModal;

