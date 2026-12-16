import React, { useState, useEffect } from 'react';
import { useParams, Link } from 'react-router-dom';
import { maybePromptAthleteZonesSetup } from '../utils/trainingZonesSetup';
import { useAuth } from '../context/AuthProvider';
import SpiderChart from './DashboardPage/SpiderChart';
import TrainingGraph from './DashboardPage/TrainingGraph';
import UserTrainingsTable from './Training-log/UserTrainingsTable';
import PreviousTestingComponent from './Testing-page/PreviousTestingComponent';
import SportsSelector from './Header/SportsSelector';
import TrainingZonesPanel from './Profile/TrainingZonesPanel';
import EditProfileModal from './Profile/EditProfileModal';
import api from '../services/api';
import { motion } from 'framer-motion';
import { XMarkIcon } from '@heroicons/react/24/outline';
import { useNotification } from '../context/NotificationContext';
import { getAthleteAvatar, onAvatarError } from '../utils/avatarUtils';
import { formatHeight, formatWeight, resolveDistanceUnitSystem, getUserUnits } from '../utils/unitsConverter';
import { useTranslation } from '../i18n';

const KNOWN_SPORT_VALUES = ['triathlon', 'cycling', 'running', 'swimming'];

export default function AthleteProfile() {
  const { t } = useTranslation('profile');
  // The stored sport value stays as it is; only its label is translated.
  const sportLabel = (value) => (KNOWN_SPORT_VALUES.includes(value) ? t(`sportLower.${value}`) : value);
  const { athleteId } = useParams();
  const { user } = useAuth();
  const unitSystem = resolveDistanceUnitSystem(user);
  const userUnits = getUserUnits(user);
  const [athlete, setAthlete] = useState(null);
  const [trainings, setTrainings] = useState([]);
  const [tests, setTests] = useState([]);
  const [selectedSport] = useState('bike');
  const [selectedTestingSport, setSelectedTestingSport] = useState('all');
  const [selectedTitle, setSelectedTitle] = useState(null);
  const [selectedTraining, setSelectedTraining] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  // The zones the coach coaches by. The bare athlete endpoint strips them, so
  // they come from /athlete/:id/profile alongside everything else here.
  const [athleteProfile, setAthleteProfile] = useState(null);
  const [isZonesModalOpen, setIsZonesModalOpen] = useState(false);
  const [formData, setFormData] = useState({
    name: '',
    surname: '',
    dateOfBirth: '',
    email: '',
    phone: '',
    address: '',
    weight: '',
    height: '',
    sport: '',
    specialization: '',
    gender: 'male',
    notes: '',
  });
  const { addNotification } = useNotification();

  useEffect(() => {
    const fetchAthleteData = async () => {
      try {
        setLoading(true);
        setError(null);

        // Načtení všech dat paralelně
        const [athleteData, trainingsData, testsData] = await Promise.all([
          api.get(`/user/athlete/${athleteId}`),
          api.get(`/user/athlete/${athleteId}/trainings`),
          api.get(`/test/list/${athleteId}`)
        ]);

        setAthlete(athleteData.data);
        setTrainings(trainingsData.data || []);
        setTests(testsData.data || []);

        // The bare athlete endpoint strips zones; the /profile one carries
        // them. A coach on an athlete with none is asked for them right here.
        api.get(`/user/athlete/${athleteId}/profile`)
          .then((res) => {
            if (!res?.data) return;
            setAthleteProfile(res.data);
            maybePromptAthleteZonesSetup(user, res.data);
          })
          .catch(() => {});
      } catch (error) {
        console.error('Error fetching athlete data:', error);
        // "Request failed with status code 403" told the coach nothing; the
        // server's own sentence says whether this is a refusal or an outage,
        // and a pending invitation is the one refusal that is normal.
        const data = error?.response?.data;
        if (error?.response?.status === 403 && data?.code === 'INVITATION_PENDING') {
          setError({ pending: true });
        } else {
          setError(data?.error || data?.message || error.message || t('athlete.loadFailed'));
        }
      } finally {
        setLoading(false);
      }
    };

    if (user?.role === 'coach' && athleteId) {
      fetchAthleteData();
    }
  }, [athleteId, user, t]);

  const handleInputChange = (e) => {
    const { name, value } = e.target;
    
    if (name === 'dateOfBirth') {
      if (value) {
        const [year, month, day] = value.split('-');
        const formattedDate = `${day}.${month}.${year}`;
        setFormData(prev => ({
          ...prev,
          [name]: formattedDate
        }));
      } else {
        setFormData(prev => ({
          ...prev,
          [name]: ''
        }));
      }
    } else {
      setFormData(prev => ({
        ...prev,
        [name]: value
      }));
    }
  };

  const handleEditAthlete = () => {
    setFormData({
      name: athlete.name,
      surname: athlete.surname,
      dateOfBirth: formatDate(athlete.dateOfBirth),
      email: athlete.email,
      phone: athlete.phone || '',
      address: athlete.address || '',
      weight: athlete.weight || '',
      height: athlete.height || '',
      sport: athlete.sport || '',
      specialization: athlete.specialization || '',
      gender: athlete.gender || 'male',
      notes: athlete.notes || '',
    });
    setIsModalOpen(true);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    try {
      const formattedDate = formData.dateOfBirth ? 
        formData.dateOfBirth.split('.').reverse().join('-') : 
        null;

      const response = await api.put(`/user/coach/edit-athlete/${athleteId}`, {
        ...formData,
        dateOfBirth: formattedDate
      });

      setAthlete(response.data.athlete);
      addNotification(t('athlete.updated'), 'success');
      setIsModalOpen(false);
    } catch (error) {
      console.error('Error updating athlete:', error);
      const errorMessage = error.response?.data?.error || error.response?.data?.message || t('athlete.updateFailed');
      addNotification(errorMessage, 'error');
    }
  };

  const handleZonesSubmit = async (updatedData) => {
    try {
      const { data } = await api.put(`/user/coach/edit-athlete/${athleteId}`, {
        powerZones: updatedData.powerZones,
        heartRateZones: updatedData.heartRateZones,
        zonesSource: 'coach',
      });
      const saved = data?.athlete || {};
      setAthleteProfile((prev) => ({
        ...(prev || {}),
        powerZones: saved.powerZones,
        heartRateZones: saved.heartRateZones,
      }));
      setIsZonesModalOpen(false);
      addNotification(t('athlete.zonesUpdated'), 'success');
    } catch (error) {
      const message = error.response?.data?.error || error.response?.data?.message || t('athlete.zonesUpdateFailed');
      addNotification(message, 'error');
    }
  };

  const resetForm = () => {
    setFormData({
      name: '',
      surname: '',
      dateOfBirth: '',
      email: '',
      phone: '',
      address: '',
      weight: '',
      height: '',
      sport: '',
      specialization: '',
      gender: 'male',
      notes: '',
    });
  };

  // Formátování data
  const formatDate = (dateString) => {
    if (!dateString) return t('notSet');
    const date = new Date(dateString);
    if (isNaN(date.getTime())) return t('notSet');
    
    const day = date.getDate().toString().padStart(2, '0');
    const month = (date.getMonth() + 1).toString().padStart(2, '0');
    const year = date.getFullYear().toString().slice(-2);
    return `${day}.${month}.${year}`;
  };


  if (loading) {
    return (
      <div className="flex justify-center items-center h-screen">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-violet-600"></div>
      </div>
    );
  }

  if (error?.pending) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center px-4">
        <div className="max-w-md w-full bg-white rounded-2xl border border-amber-100 shadow-sm p-6 text-center">
          <div className="text-xs font-semibold uppercase tracking-wide text-amber-600">{t('athlete.pending.badge')}</div>
          <h2 className="mt-2 text-lg font-bold text-gray-900">{t('athlete.pending.title')}</h2>
          <p className="mt-2 text-sm text-gray-500">
            {t('athlete.pending.body')}
          </p>
          <Link
            to="/athletes"
            className="inline-flex mt-5 px-4 py-2.5 rounded-xl bg-primary text-white text-sm font-semibold hover:bg-primary-dark transition-colors"
          >
            {t('athlete.pending.manage')}
          </Link>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex justify-center items-center h-screen text-red-600">
        {String(error)}
      </div>
    );
  }

  if (!athlete) {
    return (
      <div className="flex justify-center items-center h-screen">
        {t('athlete.noData')}
      </div>
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.5 }}
      className="min-h-screen bg-gray-100 px-2 sm:px-4 md:px-6"
    >
      <motion.div
        initial={{ y: -20, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ duration: 0.5, delay: 0.2 }}
        className="max-w-7xl mx-auto py-4 sm:py-6"
      >
        <motion.div
          initial={{ y: 20, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          transition={{ duration: 0.5, delay: 0.4 }}
          className="px-2 sm:px-4 py-4 sm:py-6"
        >
          <motion.div
            initial={{ scale: 0.95 }}
            animate={{ scale: 1 }}
            transition={{ duration: 0.5, delay: 0.6 }}
            className="bg-white rounded-lg shadow"
          >
            <motion.div
              initial={{ y: 20, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              transition={{ duration: 0.5, delay: 0.8 }}
              className="px-2 sm:px-4 py-4 sm:p-6"
            >
              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 mb-6 sm:mb-8">
                <motion.h1
                  initial={{ y: -10, opacity: 0 }}
                  animate={{ y: 0, opacity: 1 }}
                  transition={{ duration: 0.5, delay: 1 }}
                  className="text-xl sm:text-2xl font-bold text-gray-900"
                >
                  {t('athlete.title')}
                </motion.h1>
                {user?.role === 'coach' && (
                  <button
                    onClick={handleEditAthlete}
                    className="px-4 py-2 bg-primary text-white rounded-lg hover:bg-primary-dark transition-colors"
                  >
                    {t('editModal.title')}
                  </button>
                )}
              </div>

              <motion.div
                initial={{ y: 20, opacity: 0 }}
                animate={{ y: 0, opacity: 1 }}
                transition={{ duration: 0.5, delay: 1.2 }}
                className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6"
              >
                {/* Profile Card */}
                <motion.div
                  initial={{ y: 20, opacity: 0 }}
                  animate={{ y: 0, opacity: 1 }}
                  transition={{ duration: 0.5, delay: 1.4 }}
                  whileHover={{ scale: 1.02 }}
                  className="bg-white rounded-2xl sm:rounded-3xl shadow-sm overflow-hidden"
                >
                  <div className="h-24 sm:h-32 bg-gradient-to-r from-purple-100 to-purple-50 relative">
                    <div className="absolute top-2 sm:top-4 right-2 sm:right-4">
                      <motion.button
                        whileHover={{ scale: 1.1 }}
                        whileTap={{ scale: 0.9 }}
                        className="text-gray-600 hover:text-gray-800"
                      >
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
                          <path d="M13.586 3.586a2 2 0 112.828 2.828l-.793.793-2.828-2.828.793-.793zM11.379 5.793L3 14.172V17h2.828l8.38-8.379-2.83-2.828z" />
                        </svg>
                      </motion.button>
                    </div>
                  </div>
                  <div className="px-4 sm:px-6 pb-4 sm:pb-6">
                    <div className="flex justify-center -mt-12 sm:-mt-16">
                      <div className="w-24 h-24 sm:w-32 sm:h-32 rounded-full bg-gray-200 border-4 border-white overflow-hidden relative z-10">
                        <img
                          src={getAthleteAvatar(athlete)} onError={onAvatarError(athlete)}
                          alt={t('profileAlt')}
                          className="w-full h-full object-cover"
                        />
                      </div>
                    </div>
                    <div className="text-center mt-3 sm:mt-4">
                      <h3 className="text-lg sm:text-2xl font-bold text-gray-900">
                        {athlete.name} {athlete.surname}
                      </h3>
                      <p className="text-sm sm:text-base text-gray-500 mt-1">{athlete.specialization || t('common:people.athlete')}</p>
                    </div>
                    <div className="mt-4 sm:mt-6 grid grid-cols-2 gap-3 sm:gap-4">
                      <div className="bg-purple-50 rounded-xl sm:rounded-2xl p-3 sm:p-4">
                        <div className="text-base sm:text-xl font-semibold text-secondary">{athlete.sport ? sportLabel(athlete.sport) : t('notSet')}</div>
                        <div className="text-xs sm:text-sm text-gray-500 mt-1">{athlete.specialization || t('notSet')}</div>
                      </div>
                      <div className="bg-purple-50 rounded-xl sm:rounded-2xl p-3 sm:p-4">
                        <div className="text-base sm:text-xl font-semibold text-primary">{formatDate(athlete.dateOfBirth)}</div>
                        <div className="text-xs sm:text-sm text-gray-500 mt-1">{athlete.height ? formatHeight(athlete.height, unitSystem) : '—'} · {athlete.weight ? formatWeight(athlete.weight, userUnits.weight).formatted : '—'}</div>
                      </div>
                    </div>
                  </div>
                </motion.div>

                {/* Contact Information */}
                <motion.div
                  initial={{ y: 20, opacity: 0 }}
                  animate={{ y: 0, opacity: 1 }}
                  transition={{ duration: 0.5, delay: 1.6 }}
                  whileHover={{ scale: 1.02 }}
                  className="bg-white rounded-2xl sm:rounded-3xl shadow-sm overflow-hidden"
                >
                  <div className="h-24 sm:h-32 bg-gradient-to-r from-blue-100 to-blue-50" />
                  <div className="px-4 sm:px-6 pb-4 sm:pb-6">
                    <h3 className="text-lg sm:text-xl font-bold text-gray-900 mb-4">{t('athlete.contact')}</h3>
                    <div className="space-y-3">
                      <div className="flex items-center gap-2">
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 text-gray-500" viewBox="0 0 20 20" fill="currentColor">
                          <path d="M2.003 5.884L10 9.882l7.997-3.998A2 2 0 0016 4H4a2 2 0 00-1.997 1.884z" />
                          <path d="M18 8.118l-8 4-8-4V14a2 2 0 002 2h12a2 2 0 002-2V8.118z" />
                        </svg>
                        <span className="text-gray-700">{athlete.email || t('notSet')}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 text-gray-500" viewBox="0 0 20 20" fill="currentColor">
                          <path d="M2 3a1 1 0 011-1h2.153a1 1 0 01.986.836l.74 4.435a1 1 0 01-.54 1.06l-1.548.773a11.037 11.037 0 006.105 6.105l.774-1.548a1 1 0 011.059-.54l4.435.74a1 1 0 01.836.986V17a1 1 0 01-1 1h-2C7.82 18 2 12.18 2 5V3z" />
                        </svg>
                        <span className="text-gray-700">{athlete.phone || t('notSet')}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 text-gray-500" viewBox="0 0 20 20" fill="currentColor">
                          <path fillRule="evenodd" d="M5.05 4.05a7 7 0 119.9 9.9L10 18.9l-4.95-4.95a7 7 0 010-9.9zM10 11a2 2 0 100-4 2 2 0 000 4z" clipRule="evenodd" />
                        </svg>
                        <span className="text-gray-700">{athlete.address || t('notSet')}</span>
                      </div>
                    </div>
                  </div>
                </motion.div>

                {/* Bio Information */}
                <motion.div
                  initial={{ y: 20, opacity: 0 }}
                  animate={{ y: 0, opacity: 1 }}
                  transition={{ duration: 0.5, delay: 1.8 }}
                  whileHover={{ scale: 1.02 }}
                  className="bg-white rounded-2xl sm:rounded-3xl shadow-sm overflow-hidden"
                >
                  <div className="h-24 sm:h-32 bg-gradient-to-r from-green-100 to-green-50" />
                  <div className="px-4 sm:px-6 pb-4 sm:pb-6">
                    <h3 className="text-lg sm:text-xl font-bold text-gray-900 mb-4">{t('fields.bio')}</h3>
                    <p className="text-gray-700">{athlete.bio || t('athlete.noBio')}</p>
                  </div>
                </motion.div>
              </motion.div>

              {/* Training zones — the coach's, to read and to fix. */}
              <motion.div
                initial={{ y: 20, opacity: 0 }}
                animate={{ y: 0, opacity: 1 }}
                transition={{ duration: 0.5, delay: 1.9 }}
                className="mt-4 sm:mt-6"
              >
                <TrainingZonesPanel
                  powerZones={athleteProfile?.powerZones}
                  heartRateZones={athleteProfile?.heartRateZones}
                  onEdit={() => setIsZonesModalOpen(true)}
                  emptyHint={t('athlete.zonesEmpty', { name: athlete.name || t('thisAthlete') })}
                />
              </motion.div>
            </motion.div>
          </motion.div>
        </motion.div>
      </motion.div>

      {/* Training and Testing Section */}
      <motion.div
        initial={{ y: 20, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ duration: 0.5, delay: 2.0 }}
        className="mt-6"
      >
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 md:gap-6">
          <motion.div
            initial={{ opacity: 0, x: -20 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: 0.6 }}
          >
            <SpiderChart
              trainings={trainings}
              selectedSport={selectedSport}
              athleteId={athleteId}
              className="w-[400px]"
            />
          </motion.div>
          <motion.div
            initial={{ opacity: 0, x: 20 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: 0.7 }}
          >
            <TrainingGraph 
              trainingList={trainings}
              selectedSport={selectedSport}
              selectedTitle={selectedTitle}
              setSelectedTitle={setSelectedTitle}
              selectedTraining={selectedTraining}
              setSelectedTraining={setSelectedTraining}
            />
          </motion.div>

          <motion.div 
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.8 }}
            className='lg:col-span-2'
          >
            <UserTrainingsTable trainings={trainings} />
          </motion.div>
        </div>

        <motion.div 
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.9 }}
          className="lg:col-span-2 mt-6"
        >
          <div className="mb-4">
            <SportsSelector onSportChange={setSelectedTestingSport} />
          </div>
          <PreviousTestingComponent 
            selectedSport={selectedTestingSport}
            tests={tests}
            setTests={setTests}
            athleteId={athlete._id}
          />
        </motion.div>
      </motion.div>

      {isZonesModalOpen && (
        <EditProfileModal
          isOpen={isZonesModalOpen}
          onClose={() => setIsZonesModalOpen(false)}
          onSubmit={handleZonesSubmit}
          zonesOnly={true}
          userData={{
            ...(athleteProfile || athlete || {}),
            powerZones: athleteProfile?.powerZones,
            heartRateZones: athleteProfile?.heartRateZones,
          }}
        />
      )}

      {isModalOpen && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-2 sm:p-4">
          <div className="bg-white rounded-xl sm:rounded-3xl p-4 w-full max-w-2xl overflow-y-auto">
            <div className="flex justify-between items-center mb-4">
              <h2 className="text-2xl font-bold">{t('athlete.editTitle')}</h2>
              <button 
                onClick={() => {
                  setIsModalOpen(false);
                  resetForm();
                }}
                className="text-gray-500 hover:text-gray-700"
              >
                <XMarkIcon className="w-6 h-6" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-3">
              <div className="grid grid-cols-[200px_1fr] gap-4">
                {/* Left side - Profile Image */}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    {t('fields.profileImage')}
                  </label>
                  <div className="w-full aspect-square bg-gray-200 rounded-full overflow-hidden flex items-center justify-center">
                    {formData.sport || formData.gender ? (
                      <img
                        src={getAthleteAvatar({ sport: formData.sport, gender: formData.gender || 'male' })} onError={onAvatarError({ sport: formData.sport, gender: formData.gender || 'male' })}
                        alt={t('profileAlt')}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <p className="text-sm text-gray-500 text-center px-4">
                        {t('athlete.avatarHint')}
                      </p>
                    )}
                  </div>
                </div>

                {/* Right side - Basic Info */}
                <div className="space-y-2">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">
                      {t('fields.name')}<span className="text-orange-500">*</span>
                    </label>
                    <input
                      type="text"
                      name="name"
                      required
                      value={formData.name}
                      onChange={handleInputChange}
                      className="w-full p-2 border border-gray-300 rounded-lg"
                      placeholder={t('placeholders.name')}
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">
                      {t('fields.surname')}<span className="text-orange-500">*</span>
                    </label>
                    <input
                      type="text"
                      name="surname"
                      required
                      value={formData.surname}
                      onChange={handleInputChange}
                      className="w-full p-2 border border-gray-300 rounded-lg"
                      placeholder={t('placeholders.surname')}
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">
                      {t('fields.dateOfBirth')}
                    </label>
                    <input
                      type="date"
                      name="dateOfBirth"
                      value={formData.dateOfBirth ? formData.dateOfBirth.split('.').reverse().join('-') : ''}
                      onChange={handleInputChange}
                      className="w-full p-2 border border-gray-300 rounded-lg"
                      max={new Date().toISOString().split('T')[0]}
                    />
                  </div>
                </div>
              </div>

              {/* Bottom part of the form */}
              <div className="space-y-2 mt-3">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">
                      {t('common:people.email')}
                    </label>
                    <input
                      type="email"
                      name="email"
                      value={formData.email}
                      onChange={handleInputChange}
                      className="w-full p-2 border border-gray-300 rounded-lg"
                      placeholder={t('placeholders.email')}
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">
                      {t('fields.phone')}
                    </label>
                    <input
                      type="tel"
                      name="phone"
                      value={formData.phone}
                      onChange={handleInputChange}
                      className="w-full p-2 border border-gray-300 rounded-lg"
                      placeholder={t('placeholders.phone')}
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    {t('fields.address')}
                  </label>
                  <input
                    type="text"
                    name="address"
                    value={formData.address}
                    onChange={handleInputChange}
                    className="w-full p-2 border border-gray-300 rounded-lg"
                    placeholder={t('placeholders.address')}
                  />
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">
                      {t('common:metrics.weight')}
                    </label>
                    <input
                      type="text"
                      name="weight"
                      value={formData.weight}
                      onChange={handleInputChange}
                      className="w-full p-2 border border-gray-300 rounded-lg"
                      placeholder={t('placeholders.weight')}
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">
                      {t('common:metrics.height')}
                    </label>
                    <input
                      type="text"
                      name="height"
                      value={formData.height}
                      onChange={handleInputChange}
                      className="w-full p-2 border border-gray-300 rounded-lg"
                      placeholder={t('placeholders.height')}
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">
                      {t('fields.sports')}
                    </label>
                    <select
                      name="sport"
                      value={formData.sport}
                      onChange={handleInputChange}
                      className="w-full p-2 border border-gray-300 rounded-lg"
                    >
                      <option value="">{t('placeholders.selectSports')}</option>
                      <option value="triathlon">{t('common:sports.triathlon')}</option>
                      <option value="running">{t('common:sports.run')}</option>
                      <option value="swimming">{t('common:sports.swim')}</option>
                      <option value="cycling">{t('common:sports.bike')}</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    {t('fields.gender')}
                  </label>
                  <select
                    name="gender"
                    value={formData.gender}
                    onChange={handleInputChange}
                    className="w-full p-2 border border-gray-300 rounded-lg"
                  >
                    <option value="male">{t('common:people.male')}</option>
                    <option value="female">{t('common:people.female')}</option>
                  </select>
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    {t('fields.specialization')}
                  </label>
                  <input
                    type="text"
                    name="specialization"
                    value={formData.specialization}
                    onChange={handleInputChange}
                    className="w-full p-2 border border-gray-300 rounded-lg"
                    placeholder={t('placeholders.specializationLong')}
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    {t('common:people.notes')}
                  </label>
                  <textarea
                    name="notes"
                    value={formData.notes}
                    onChange={handleInputChange}
                    rows="3"
                    className="w-full p-2 border border-gray-300 rounded-lg"
                    placeholder={t('placeholders.notes')}
                  />
                </div>
              </div>

              <div className="flex justify-end gap-3 mt-6">
                <button
                  type="button"
                  onClick={() => {
                    setIsModalOpen(false);
                    resetForm();
                  }}
                  className="px-4 py-2 text-gray-700 bg-gray-100 rounded-lg hover:bg-gray-200"
                >
                  {t('common:actions.cancel')}
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-white bg-primary rounded-lg hover:bg-primary-dark"
                >
                  {t('actions.saveChanges')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </motion.div>
  );
}