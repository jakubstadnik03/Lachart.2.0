import React, { useState, useEffect, useCallback } from 'react';
import Modal from '../Modal';
import {
  heightLabel,
  weightLabel,
  resolveDistanceUnitSystem,
  paceSecondsToDisplaySeconds,
  paceSecondsFromDisplaySeconds,
} from '../../utils/unitsConverter';
import { parsePaceSeconds, formatPaceClock } from '../../utils/paceText';
import { getEditProfileZonesPrefs, setEditProfileZonesPrefs } from '../../utils/uiPrefs';
import { ltZones, TOP_FACTOR } from '../../utils/trainingZoneBounds';

import { splitProfileNameFields } from '../../utils/profileName';
import { useTranslation } from '../../i18n';

// Zones share their edges, so each description names the boundary pair it
// spans. The previous wording ("100% LT1 - 95% LT2", "96%-104% LT2") described
// independently computed edges, which is what left gaps between the zones.
const ZONE_DESCRIPTIONS = {
  zone1: '70-90% LT1 (recovery, reference wide zone)',
  zone2: '90%-100% LT1',
  zone3: 'LT1 - LT2 (tempo)',
  zone4: 'LT2 - 104% LT2 (threshold)',
  zone5: '104-120% LT2 (sprint/VO2max+ reference)',
};

/**
 * Watts and beats are whole numbers to everyone who reads them.
 *
 * A threshold that came from a lactate test arrives as 460.63364406900365 and
 * the form printed every digit of it. Pace is not rounded here, though it is
 * the worst offender: it is shown as m:ss, which rounds it for the eye, and
 * rounding the stored second as well would move a mile pace by one second
 * against every other screen — which is the mismatch this is fixing. A pace
 * the athlete edits is stored whole; one they leave alone keeps its precision.
 * Lactate is left alone too: it is genuinely fractional.
 */
function roundWholeUnits(form) {
  const round = (v) => (v !== '' && v !== null && v !== undefined && Number.isFinite(Number(v))
    ? String(Math.round(Number(v)))
    : v);
  const roundZones = (sport) => {
    if (!sport) return;
    for (const field of ['lt1', 'lt2', 'maxHeartRate']) {
      if (sport[field] !== undefined) sport[field] = round(sport[field]);
    }
    for (let i = 1; i <= 5; i += 1) {
      const zone = sport[`zone${i}`];
      if (!zone) continue;
      zone.min = round(zone.min);
      zone.max = round(zone.max);
    }
  };
  roundZones(form.powerZones?.cycling);
  for (const sport of Object.values(form.heartRateZones || {})) roundZones(sport);
  return form;
}

const withZoneDescriptions = (zones) =>
  zones && Object.fromEntries(
    Object.entries(zones).map(([key, z]) => [key, { ...z, description: ZONE_DESCRIPTIONS[key] }])
  );

/**
 * A pace field that talks in the profile's own units.
 *
 * Pace is stored one way — seconds per kilometre, seconds per 100 m — and this
 * form used to put that stored number straight into the box and label it
 * "/mile": an athlete on miles read 460 seconds as "7:41 /mile" while every
 * other screen in the app said 12:21/mi for the same threshold. Neither the
 * number nor the unit was what it claimed to be.
 *
 * So the box shows m:ss in the unit the profile is set to, and hands back
 * whole stored seconds. While the athlete is still typing the text is theirs;
 * it is translated once they leave the field, because "12:2" is not a pace and
 * must not be read as one.
 */
function PaceField({ value, onChange, paceSport, unitSystem, className, placeholder, ariaLabel }) {
  const [draft, setDraft] = useState(null);
  const toDisplay = (v) => paceSecondsToDisplaySeconds(v, { sport: paceSport, unitSystem });
  const fromDisplay = (v) => paceSecondsFromDisplaySeconds(v, { sport: paceSport, unitSystem });
  // Round the seconds BEFORE splitting them into m:ss — 719.99 seconds is
  // twelve minutes, not "11:60".
  const shown = draft != null ? draft : formatPaceClock(Math.round(toDisplay(Number(value))));

  const commit = () => {
    if (draft == null) return;
    const typed = parsePaceSeconds(draft);
    // A whole second per mile is not a whole second per kilometre — 12:00/mi
    // is 447.4, and rounding that to 447 would read back as 11:59. One decimal
    // is enough to hold what was typed and still keep a metric profile's
    // seconds whole.
    const stored = typed != null ? Math.round(fromDisplay(typed) * 10) / 10 : null;
    onChange(stored != null ? String(stored) : '');
    setDraft(null);
  };

  return (
    <input
      type="text"
      inputMode="numeric"
      value={shown}
      aria-label={ariaLabel}
      placeholder={placeholder}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } }}
      className={className}
    />
  );
}

const EditProfileModal = ({ isOpen, onClose, onSubmit, userData, zonesOnly = false }) => {
  const { t } = useTranslation('profile');
  const [formData, setFormData] = useState({});
  const [error, setError] = useState('');
  const [selectedSport, setSelectedSport] = useState(() => getEditProfileZonesPrefs()?.sport || 'cycling');
  const [zoneMetricTab, setZoneMetricTab] = useState(() => getEditProfileZonesPrefs()?.tab || 'power');

  const unitSystem = resolveDistanceUnitSystem({ units: formData.units || userData?.units });

  const formatDateForInput = (dateString) => {
    if (!dateString) return '';
    try {
      console.log('Formatting date for input:', dateString);
      
      // Pokud je datum ve formátu DD.MM.YY
      if (typeof dateString === 'string' && dateString.includes('.')) {
        const [day, month, year] = dateString.split('.');
        // Přidáme 20 před rok, pokud je rok ve formátu YY
        const fullYear = year && year.length === 2 ? `20${year}` : year;
        if (!fullYear || !month || !day) return '';
        const date = new Date(`${fullYear}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`);
        if (isNaN(date.getTime())) return ''; // Invalid date
        return date.toISOString().split('T')[0];
      }
      
      // Pro ostatní formáty (ISO string, Date object, etc.)
      const date = new Date(dateString);
      if (isNaN(date.getTime())) return ''; // Invalid date
      
      const day = date.getDate().toString().padStart(2, '0');
      const month = (date.getMonth() + 1).toString().padStart(2, '0');
      const year = date.getFullYear();
      
      const formattedDate = `${year}-${month}-${day}`;
      console.log('Formatted date for input:', formattedDate);
      return formattedDate;
    } catch (error) {
      console.error('Error formatting date:', error);
      return '';
    }
  };

  const parseDateForSubmit = (dateString) => {
    if (!dateString) return '';
    try {
      console.log('Parsing date for submit:', dateString);
      // Vytvoříme datum s časem nastaveným na půlnoc UTC
      const date = new Date(dateString + 'T00:00:00.000Z');
      if (isNaN(date.getTime())) return ''; // Invalid date
      
      const isoDate = date.toISOString();
      console.log('Parsed date for submit:', isoDate);
      return isoDate;
    } catch (error) {
      console.error('Error parsing date:', error);
      return '';
    }
  };

  const toStringOrEmpty = (value) => (value === undefined || value === null ? '' : String(value));
  const toNumberOrUndefined = (value) => {
    if (value === '' || value === null || value === undefined) return undefined;
    const n = Number(value);
    return Number.isFinite(n) ? n : undefined;
  };

  const normalizeLactateForForm = useCallback((zone = {}) => ({
    min: toStringOrEmpty(zone?.lactate?.min),
    max: toStringOrEmpty(zone?.lactate?.max),
  }), []);

  const DEFAULT_TRAINING_ZONE_DESCRIPTIONS = {
    1: '< 90% LT1 (recovery / easy)',
    2: '90%–100% LT1',
    3: '100% LT1 – 95% LT2',
    4: '96%–104% LT2 (threshold)',
    5: '> 105% LT2 (VO₂max+ / sprint)'
  };

  const mapPowerZoneForSubmit = (zone = {}, zoneNum) => {
    const lactateMin = toNumberOrUndefined(zone?.lactate?.min);
    const lactateMax = toNumberOrUndefined(zone?.lactate?.max);
    const hasLactate = lactateMin !== undefined || lactateMax !== undefined;
    const defaultDescription = DEFAULT_TRAINING_ZONE_DESCRIPTIONS[zoneNum];
    return {
      min: toNumberOrUndefined(zone?.min),
      max: toNumberOrUndefined(zone?.max),
      description: zone?.description?.trim?.() || defaultDescription || undefined,
      lactate: hasLactate ? { min: lactateMin, max: lactateMax } : undefined
    };
  };

  useEffect(() => {
    if (!isOpen) return;
    setEditProfileZonesPrefs({ sport: selectedSport, tab: zoneMetricTab });
  }, [isOpen, selectedSport, zoneMetricTab]);

  useEffect(() => {
    if (userData) {
      try {
        // Auto-select sport if provided from TrainingZonesGenerator
        if (userData._selectedSport) {
          setSelectedSport(userData._selectedSport);
        }
        const cyclingZones = userData.powerZones?.cycling || {};
        const runningZones = userData.powerZones?.running || {};
        const swimmingZones = userData.powerZones?.swimming || {};
        const cyclingHrZones = userData.heartRateZones?.cycling || {};
        const runningHrZones = userData.heartRateZones?.running || {};
        const swimmingHrZones = userData.heartRateZones?.swimming || {};
        const { name: profileName, surname: profileSurname } = splitProfileNameFields(userData);
        const initialFormData = {
          name: profileName,
          surname: profileSurname,
          dateOfBirth: formatDateForInput(userData.dateOfBirth),
          address: userData.address || '',
          phone: userData.phone || '',
          height: userData.height || '',
          weight: userData.weight || '',
          sport: userData.sport || '',
          specialization: userData.specialization || '',
          gender: userData.gender || 'male',
          bio: userData.bio || '',
          units: userData.units || { distance: 'metric', weight: 'kg', temperature: 'celsius' },
          powerZones: {
            cycling: {
              zone1: { min: cyclingZones.zone1?.min || '', max: cyclingZones.zone1?.max || '', description: cyclingZones.zone1?.description || '' },
              zone2: { min: cyclingZones.zone2?.min || '', max: cyclingZones.zone2?.max || '', description: cyclingZones.zone2?.description || '' },
              zone3: { min: cyclingZones.zone3?.min || '', max: cyclingZones.zone3?.max || '', description: cyclingZones.zone3?.description || '' },
              zone4: { min: cyclingZones.zone4?.min || '', max: cyclingZones.zone4?.max || '', description: cyclingZones.zone4?.description || '' },
              zone5: { min: cyclingZones.zone5?.min || '', max: cyclingZones.zone5?.max || '', description: cyclingZones.zone5?.description || '' },
              // Older profiles stored only the zone bands. Show (and so save)
              // the thresholds those bands were built from, or LTP1/LTP2 sit
              // empty and every save writes the zones without them.
              lt1: cyclingZones.lt1 || cyclingZones.zone3?.min || '',
              lt2: cyclingZones.lt2 || cyclingZones.zone4?.min || ''
            },
            running: {
              zone1: { 
                min: runningZones.zone1?.min !== undefined && runningZones.zone1?.min !== null ? String(runningZones.zone1.min) : '', 
                max: runningZones.zone1?.max !== undefined && runningZones.zone1?.max !== null ? String(runningZones.zone1.max) : '', 
                description: runningZones.zone1?.description || '' 
              },
              zone2: { 
                min: runningZones.zone2?.min !== undefined && runningZones.zone2?.min !== null ? String(runningZones.zone2.min) : '', 
                max: runningZones.zone2?.max !== undefined && runningZones.zone2?.max !== null ? String(runningZones.zone2.max) : '', 
                description: runningZones.zone2?.description || '' 
              },
              zone3: { 
                min: runningZones.zone3?.min !== undefined && runningZones.zone3?.min !== null ? String(runningZones.zone3.min) : '', 
                max: runningZones.zone3?.max !== undefined && runningZones.zone3?.max !== null ? String(runningZones.zone3.max) : '', 
                description: runningZones.zone3?.description || '' 
              },
              zone4: { 
                min: runningZones.zone4?.min !== undefined && runningZones.zone4?.min !== null ? String(runningZones.zone4.min) : '', 
                max: runningZones.zone4?.max !== undefined && runningZones.zone4?.max !== null ? String(runningZones.zone4.max) : '', 
                description: runningZones.zone4?.description || '' 
              },
              zone5: { 
                min: runningZones.zone5?.min !== undefined && runningZones.zone5?.min !== null ? String(runningZones.zone5.min) : '', 
                max: runningZones.zone5?.max !== undefined && runningZones.zone5?.max !== null ? String(runningZones.zone5.max) : '', 
                description: runningZones.zone5?.description || '' 
              },
              lt1: runningZones.lt1 || '',
              lt2: runningZones.lt2 || ''
            },
            swimming: {
              zone1: { 
                min: swimmingZones.zone1?.min !== undefined && swimmingZones.zone1?.min !== null ? String(swimmingZones.zone1.min) : '', 
                max: swimmingZones.zone1?.max !== undefined && swimmingZones.zone1?.max !== null ? String(swimmingZones.zone1.max) : '', 
                description: swimmingZones.zone1?.description || '' 
              },
              zone2: { 
                min: swimmingZones.zone2?.min !== undefined && swimmingZones.zone2?.min !== null ? String(swimmingZones.zone2.min) : '', 
                max: swimmingZones.zone2?.max !== undefined && swimmingZones.zone2?.max !== null ? String(swimmingZones.zone2.max) : '', 
                description: swimmingZones.zone2?.description || '' 
              },
              zone3: { 
                min: swimmingZones.zone3?.min !== undefined && swimmingZones.zone3?.min !== null ? String(swimmingZones.zone3.min) : '', 
                max: swimmingZones.zone3?.max !== undefined && swimmingZones.zone3?.max !== null ? String(swimmingZones.zone3.max) : '', 
                description: swimmingZones.zone3?.description || '' 
              },
              zone4: { 
                min: swimmingZones.zone4?.min !== undefined && swimmingZones.zone4?.min !== null ? String(swimmingZones.zone4.min) : '', 
                max: swimmingZones.zone4?.max !== undefined && swimmingZones.zone4?.max !== null ? String(swimmingZones.zone4.max) : '', 
                description: swimmingZones.zone4?.description || '' 
              },
              zone5: { 
                min: swimmingZones.zone5?.min !== undefined && swimmingZones.zone5?.min !== null ? String(swimmingZones.zone5.min) : '', 
                max: swimmingZones.zone5?.max !== undefined && swimmingZones.zone5?.max !== null ? String(swimmingZones.zone5.max) : '', 
                description: swimmingZones.zone5?.description || '' 
              },
              lt1: swimmingZones.lt1 || '',
              lt2: swimmingZones.lt2 || ''
            }
          },
          heartRateZones: {
            cycling: {
              zone1: { min: cyclingHrZones.zone1?.min || '', max: cyclingHrZones.zone1?.max || '', description: cyclingHrZones.zone1?.description || '' },
              zone2: { min: cyclingHrZones.zone2?.min || '', max: cyclingHrZones.zone2?.max || '', description: cyclingHrZones.zone2?.description || '' },
              zone3: { min: cyclingHrZones.zone3?.min || '', max: cyclingHrZones.zone3?.max || '', description: cyclingHrZones.zone3?.description || '' },
              zone4: { min: cyclingHrZones.zone4?.min || '', max: cyclingHrZones.zone4?.max || '', description: cyclingHrZones.zone4?.description || '' },
              zone5: { min: cyclingHrZones.zone5?.min || '', max: cyclingHrZones.zone5?.max || '', description: cyclingHrZones.zone5?.description || '' },
              maxHeartRate: cyclingHrZones.maxHeartRate || ''
            },
            running: {
              zone1: { min: runningHrZones.zone1?.min || '', max: runningHrZones.zone1?.max || '', description: runningHrZones.zone1?.description || '' },
              zone2: { min: runningHrZones.zone2?.min || '', max: runningHrZones.zone2?.max || '', description: runningHrZones.zone2?.description || '' },
              zone3: { min: runningHrZones.zone3?.min || '', max: runningHrZones.zone3?.max || '', description: runningHrZones.zone3?.description || '' },
              zone4: { min: runningHrZones.zone4?.min || '', max: runningHrZones.zone4?.max || '', description: runningHrZones.zone4?.description || '' },
              zone5: { min: runningHrZones.zone5?.min || '', max: runningHrZones.zone5?.max || '', description: runningHrZones.zone5?.description || '' },
              maxHeartRate: runningHrZones.maxHeartRate || ''
            },
            swimming: {
              zone1: { min: swimmingHrZones.zone1?.min || '', max: swimmingHrZones.zone1?.max || '', description: swimmingHrZones.zone1?.description || '' },
              zone2: { min: swimmingHrZones.zone2?.min || '', max: swimmingHrZones.zone2?.max || '', description: swimmingHrZones.zone2?.description || '' },
              zone3: { min: swimmingHrZones.zone3?.min || '', max: swimmingHrZones.zone3?.max || '', description: swimmingHrZones.zone3?.description || '' },
              zone4: { min: swimmingHrZones.zone4?.min || '', max: swimmingHrZones.zone4?.max || '', description: swimmingHrZones.zone4?.description || '' },
              zone5: { min: swimmingHrZones.zone5?.min || '', max: swimmingHrZones.zone5?.max || '', description: swimmingHrZones.zone5?.description || '' },
              maxHeartRate: swimmingHrZones.maxHeartRate || ''
            }
          }
        };
        ['cycling', 'running', 'swimming'].forEach((sport) => {
          for (let i = 1; i <= 5; i += 1) {
            const key = `zone${i}`;
            const sourceZones = sport === 'cycling' ? cyclingZones : sport === 'running' ? runningZones : swimmingZones;
            const sourceZone = sourceZones?.[key] || {};
            initialFormData.powerZones[sport][key].lactate = normalizeLactateForForm(sourceZone);
          }
        });
        roundWholeUnits(initialFormData);
        console.log('Initial formData:', initialFormData);
        setFormData(initialFormData);
      } catch (error) {
        console.error('Error setting form data:', error);
        setFormData({
          name: splitProfileNameFields(userData).name,
          surname: splitProfileNameFields(userData).surname,
          dateOfBirth: '',
          address: userData.address || '',
          phone: userData.phone || '',
          height: userData.height || '',
          weight: userData.weight || '',
          sport: userData.sport || '',
          specialization: userData.specialization || '',
          gender: userData.gender || 'male',
          bio: userData.bio || '',
          units: userData.units || { distance: 'metric', weight: 'kg', temperature: 'celsius' },
          powerZones: {
            cycling: {
              zone1: { min: '', max: '', description: '' },
              zone2: { min: '', max: '', description: '' },
              zone3: { min: '', max: '', description: '' },
              zone4: { min: '', max: '', description: '' },
              zone5: { min: '', max: '', description: '' },
              lt1: '',
              lt2: ''
            },
            running: {
              zone1: { min: '', max: '', description: '' },
              zone2: { min: '', max: '', description: '' },
              zone3: { min: '', max: '', description: '' },
              zone4: { min: '', max: '', description: '' },
              zone5: { min: '', max: '', description: '' },
              lt1: '',
              lt2: ''
            }
          }
        });
      }
    }
  }, [userData, normalizeLactateForForm]);

  const handleSubmit = (e) => {
    e.preventDefault();
    setError('');

    if (!zonesOnly && !formData.name?.trim()) {
      setError(t('errors.nameRequired'));
      return;
    }
    if (!zonesOnly && !formData.surname?.trim()) {
      setError(t('errors.surnameRequired'));
      return;
    }

    // Převedení data zpět do ISO formátu před odesláním
    const dataToSubmit = {
      ...formData,
      name: formData.name?.trim() || '',
      surname: formData.surname?.trim() || '',
      dateOfBirth: parseDateForSubmit(formData.dateOfBirth),
      units: formData.units || { distance: 'metric', weight: 'kg', temperature: 'celsius' },
      // Převést power zones na správný formát (čísla místo stringů)
      powerZones: formData.powerZones ? {
        cycling: formData.powerZones.cycling ? {
          zone1: mapPowerZoneForSubmit(formData.powerZones.cycling.zone1, 1),
          zone2: mapPowerZoneForSubmit(formData.powerZones.cycling.zone2, 2),
          zone3: mapPowerZoneForSubmit(formData.powerZones.cycling.zone3, 3),
          zone4: mapPowerZoneForSubmit(formData.powerZones.cycling.zone4, 4),
          zone5: mapPowerZoneForSubmit(formData.powerZones.cycling.zone5, 5),
          lt1: formData.powerZones.cycling.lt1 ? Number(formData.powerZones.cycling.lt1) : undefined,
          lt2: formData.powerZones.cycling.lt2 ? Number(formData.powerZones.cycling.lt2) : undefined,
          lastUpdated: new Date()
        } : undefined,
        running: formData.powerZones.running ? {
          zone1: mapPowerZoneForSubmit(formData.powerZones.running.zone1, 1),
          zone2: mapPowerZoneForSubmit(formData.powerZones.running.zone2, 2),
          zone3: mapPowerZoneForSubmit(formData.powerZones.running.zone3, 3),
          zone4: mapPowerZoneForSubmit(formData.powerZones.running.zone4, 4),
          zone5: mapPowerZoneForSubmit(formData.powerZones.running.zone5, 5),
          lt1: formData.powerZones.running.lt1 ? Number(formData.powerZones.running.lt1) : undefined,
          lt2: formData.powerZones.running.lt2 ? Number(formData.powerZones.running.lt2) : undefined,
          lastUpdated: new Date()
        } : undefined,
        swimming: formData.powerZones.swimming ? {
          zone1: mapPowerZoneForSubmit(formData.powerZones.swimming.zone1, 1),
          zone2: mapPowerZoneForSubmit(formData.powerZones.swimming.zone2, 2),
          zone3: mapPowerZoneForSubmit(formData.powerZones.swimming.zone3, 3),
          zone4: mapPowerZoneForSubmit(formData.powerZones.swimming.zone4, 4),
          zone5: mapPowerZoneForSubmit(formData.powerZones.swimming.zone5, 5),
          lt1: formData.powerZones.swimming.lt1 ? Number(formData.powerZones.swimming.lt1) : undefined,
          lt2: formData.powerZones.swimming.lt2 ? Number(formData.powerZones.swimming.lt2) : undefined,
          lastUpdated: new Date()
        } : undefined
      } : undefined,
      heartRateZones: formData.heartRateZones ? {
        cycling: formData.heartRateZones.cycling ? {
          zone1: {
            min: formData.heartRateZones.cycling.zone1.min ? Number(formData.heartRateZones.cycling.zone1.min) : undefined,
            max: formData.heartRateZones.cycling.zone1.max ? Number(formData.heartRateZones.cycling.zone1.max) : undefined,
            description: formData.heartRateZones.cycling.zone1.description || undefined
          },
          zone2: {
            min: formData.heartRateZones.cycling.zone2.min ? Number(formData.heartRateZones.cycling.zone2.min) : undefined,
            max: formData.heartRateZones.cycling.zone2.max ? Number(formData.heartRateZones.cycling.zone2.max) : undefined,
            description: formData.heartRateZones.cycling.zone2.description || undefined
          },
          zone3: {
            min: formData.heartRateZones.cycling.zone3.min ? Number(formData.heartRateZones.cycling.zone3.min) : undefined,
            max: formData.heartRateZones.cycling.zone3.max ? Number(formData.heartRateZones.cycling.zone3.max) : undefined,
            description: formData.heartRateZones.cycling.zone3.description || undefined
          },
          zone4: {
            min: formData.heartRateZones.cycling.zone4.min ? Number(formData.heartRateZones.cycling.zone4.min) : undefined,
            max: formData.heartRateZones.cycling.zone4.max ? Number(formData.heartRateZones.cycling.zone4.max) : undefined,
            description: formData.heartRateZones.cycling.zone4.description || undefined
          },
          zone5: {
            min: formData.heartRateZones.cycling.zone5.min ? Number(formData.heartRateZones.cycling.zone5.min) : undefined,
            max: formData.heartRateZones.cycling.zone5.max ? Number(formData.heartRateZones.cycling.zone5.max) : undefined,
            description: formData.heartRateZones.cycling.zone5.description || undefined
          },
          maxHeartRate: formData.heartRateZones.cycling.maxHeartRate ? Number(formData.heartRateZones.cycling.maxHeartRate) : undefined,
          lastUpdated: formData.heartRateZones.cycling.lastUpdated || new Date()
        } : undefined,
        running: formData.heartRateZones.running ? {
          zone1: {
            min: formData.heartRateZones.running.zone1.min ? Number(formData.heartRateZones.running.zone1.min) : undefined,
            max: formData.heartRateZones.running.zone1.max ? Number(formData.heartRateZones.running.zone1.max) : undefined,
            description: formData.heartRateZones.running.zone1.description || undefined
          },
          zone2: {
            min: formData.heartRateZones.running.zone2.min ? Number(formData.heartRateZones.running.zone2.min) : undefined,
            max: formData.heartRateZones.running.zone2.max ? Number(formData.heartRateZones.running.zone2.max) : undefined,
            description: formData.heartRateZones.running.zone2.description || undefined
          },
          zone3: {
            min: formData.heartRateZones.running.zone3.min ? Number(formData.heartRateZones.running.zone3.min) : undefined,
            max: formData.heartRateZones.running.zone3.max ? Number(formData.heartRateZones.running.zone3.max) : undefined,
            description: formData.heartRateZones.running.zone3.description || undefined
          },
          zone4: {
            min: formData.heartRateZones.running.zone4.min ? Number(formData.heartRateZones.running.zone4.min) : undefined,
            max: formData.heartRateZones.running.zone4.max ? Number(formData.heartRateZones.running.zone4.max) : undefined,
            description: formData.heartRateZones.running.zone4.description || undefined
          },
          zone5: {
            min: formData.heartRateZones.running.zone5.min ? Number(formData.heartRateZones.running.zone5.min) : undefined,
            max: formData.heartRateZones.running.zone5.max ? Number(formData.heartRateZones.running.zone5.max) : undefined,
            description: formData.heartRateZones.running.zone5.description || undefined
          },
          maxHeartRate: formData.heartRateZones.running.maxHeartRate ? Number(formData.heartRateZones.running.maxHeartRate) : undefined,
          lastUpdated: formData.heartRateZones.running.lastUpdated || new Date()
        } : undefined,
        swimming: formData.heartRateZones.swimming ? {
          zone1: {
            min: formData.heartRateZones.swimming.zone1.min ? Number(formData.heartRateZones.swimming.zone1.min) : undefined,
            max: formData.heartRateZones.swimming.zone1.max ? Number(formData.heartRateZones.swimming.zone1.max) : undefined,
            description: formData.heartRateZones.swimming.zone1.description || undefined
          },
          zone2: {
            min: formData.heartRateZones.swimming.zone2.min ? Number(formData.heartRateZones.swimming.zone2.min) : undefined,
            max: formData.heartRateZones.swimming.zone2.max ? Number(formData.heartRateZones.swimming.zone2.max) : undefined,
            description: formData.heartRateZones.swimming.zone2.description || undefined
          },
          zone3: {
            min: formData.heartRateZones.swimming.zone3.min ? Number(formData.heartRateZones.swimming.zone3.min) : undefined,
            max: formData.heartRateZones.swimming.zone3.max ? Number(formData.heartRateZones.swimming.zone3.max) : undefined,
            description: formData.heartRateZones.swimming.zone3.description || undefined
          },
          zone4: {
            min: formData.heartRateZones.swimming.zone4.min ? Number(formData.heartRateZones.swimming.zone4.min) : undefined,
            max: formData.heartRateZones.swimming.zone4.max ? Number(formData.heartRateZones.swimming.zone4.max) : undefined,
            description: formData.heartRateZones.swimming.zone4.description || undefined
          },
          zone5: {
            min: formData.heartRateZones.swimming.zone5.min ? Number(formData.heartRateZones.swimming.zone5.min) : undefined,
            max: formData.heartRateZones.swimming.zone5.max ? Number(formData.heartRateZones.swimming.zone5.max) : undefined,
            description: formData.heartRateZones.swimming.zone5.description || undefined
          },
          maxHeartRate: formData.heartRateZones.swimming.maxHeartRate ? Number(formData.heartRateZones.swimming.maxHeartRate) : undefined,
          lastUpdated: formData.heartRateZones.swimming.lastUpdated || new Date()
        } : undefined
      } : undefined
    };

    console.log('Submitting form data:', dataToSubmit);
    onSubmit(dataToSubmit);
  };

  const handleDateChange = (e) => {
    const newDate = e.target.value;
    console.log('Date changed:', newDate);
    setFormData(prev => ({ ...prev, dateOfBirth: newDate }));
  };

  // Generate zones from LTP1 and LTP2
  const generateZones = (sport) => {
    const lt1 = parseFloat(formData.powerZones?.[sport]?.lt1);
    const lt2 = parseFloat(formData.powerZones?.[sport]?.lt2);

    if (!lt1 || !lt2 || isNaN(lt1) || isNaN(lt2)) {
      const sportName = sport === 'cycling' ? t('sportLower.cycling') : sport === 'running' ? t('sportLower.running') : t('sportLower.swimming');
      setError(t('editModal.errors.needBoth', { sport: sportName }));
      return;
    }

    if (sport === 'cycling') {
      // For cycling: LTP2 > LTP1 (power in watts)
      if (lt2 <= lt1) {
        setError(t('editModal.errors.lt2Greater'));
        return;
      }

      const zones = withZoneDescriptions(ltZones({
        lt1, lt2, ascending: true, topFactor: TOP_FACTOR.power,
      }));

      setFormData(prev => ({
        ...prev,
        powerZones: {
          ...prev.powerZones,
          cycling: {
            ...prev.powerZones?.cycling,
            zone1: { ...zones.zone1, lactate: prev.powerZones?.cycling?.zone1?.lactate || { min: '', max: '' } },
            zone2: { ...zones.zone2, lactate: prev.powerZones?.cycling?.zone2?.lactate || { min: '', max: '' } },
            zone3: { ...zones.zone3, lactate: prev.powerZones?.cycling?.zone3?.lactate || { min: '', max: '' } },
            zone4: { ...zones.zone4, lactate: prev.powerZones?.cycling?.zone4?.lactate || { min: '', max: '' } },
            zone5: { ...zones.zone5, lactate: prev.powerZones?.cycling?.zone5?.lactate || { min: '', max: '' } },
            lt1: lt1,
            lt2: lt2
          }
        }
      }));
    } else if (sport === 'running' || sport === 'swimming') {
      // For running and swimming: LTP2 < LTP1 (pace in seconds - faster pace = lower seconds)
      // Swimming pace is typically per 100m
      if (lt2 >= lt1) {
        const sportName = sport === 'running' ? t('sportLower.running') : t('sportLower.swimming');
        setError(t('editModal.errors.lt2Less', { sport: sportName }));
        return;
      }

      // Pace seconds run backwards — the helper divides instead of multiplying.
      // They are left unrounded, as the server leaves its own: a whole second
      // per kilometre is not a whole second per mile, so rounding here would
      // hand a mile athlete a zone edge one second off the threshold they just
      // typed.
      const zones = withZoneDescriptions(ltZones({
        lt1, lt2, ascending: false, topFactor: TOP_FACTOR.pace, round: false,
      }));

      setFormData(prev => ({
        ...prev,
        powerZones: {
          ...prev.powerZones,
          [sport]: {
            ...prev.powerZones?.[sport],
            zone1: { ...zones.zone1, lactate: prev.powerZones?.[sport]?.zone1?.lactate || { min: '', max: '' } },
            zone2: { ...zones.zone2, lactate: prev.powerZones?.[sport]?.zone2?.lactate || { min: '', max: '' } },
            zone3: { ...zones.zone3, lactate: prev.powerZones?.[sport]?.zone3?.lactate || { min: '', max: '' } },
            zone4: { ...zones.zone4, lactate: prev.powerZones?.[sport]?.zone4?.lactate || { min: '', max: '' } },
            zone5: { ...zones.zone5, lactate: prev.powerZones?.[sport]?.zone5?.lactate || { min: '', max: '' } },
            lt1: lt1,
            lt2: lt2
          }
        }
      }));
    }

    setError('');
  };

  // Generate heart rate zones from max HR
  const generateHeartRateZones = (sport) => {
    const maxHR = parseFloat(formData.heartRateZones?.[sport]?.maxHeartRate);
    
    if (!maxHR || isNaN(maxHR) || maxHR <= 0) {
      const sportName = sport === 'cycling' ? t('sportLower.cycling') : sport === 'running' ? t('sportLower.running') : t('sportLower.swimming');
      setError(t('editModal.errors.maxHrInvalid', { sport: sportName }));
      return;
    }

    // Standard percentage-based HR zones - min should be lower, max should be higher
    const zones = {
      zone1: {
        min: Math.round(maxHR * 0.50),
        max: Math.round(maxHR * 0.60),
        description: '50–60% Max HR (Recovery)'
      },
      zone2: {
        min: Math.round(maxHR * 0.60),
        max: Math.round(maxHR * 0.70),
        description: '60–70% Max HR (Aerobic)'
      },
      zone3: {
        min: Math.round(maxHR * 0.70),
        max: Math.round(maxHR * 0.80),
        description: '70–80% Max HR (Tempo)'
      },
      zone4: {
        min: Math.round(maxHR * 0.80),
        max: Math.round(maxHR * 0.90),
        description: '80–90% Max HR (Threshold)'
      },
      zone5: {
        min: Math.round(maxHR * 0.90),
        max: Math.round(maxHR * 1.00),
        description: '90–100% Max HR (VO2max)'
      }
    };
    
    // Ensure min < max for all zones
    Object.keys(zones).forEach(zoneKey => {
      if (zones[zoneKey].min > zones[zoneKey].max) {
        const temp = zones[zoneKey].min;
        zones[zoneKey].min = zones[zoneKey].max;
        zones[zoneKey].max = temp;
      }
    });

    setFormData(prev => ({
      ...prev,
      heartRateZones: {
        ...prev.heartRateZones,
        [sport]: {
          ...prev.heartRateZones?.[sport],
          ...zones,
          maxHeartRate: maxHR,
          lastUpdated: new Date()
        }
      }
    }));

    setError('');
  };

  // unitSystem is derived at the top of the component (line 10) from formData.units
  
  // Stored per km / per 100 m, typed and shown in the profile's own unit — the
  // two are not the same number, and this form used to print the stored one
  // under a "/mile".
  const paceSportOf = (sport) => (sport === 'swimming' ? 'swim' : 'run');
  const getPaceUnit = (sport) => {
    if (sport === 'swimming') {
      return unitSystem === 'imperial' ? '/100yd' : '/100m';
    }
    return unitSystem === 'imperial' ? '/mile' : '/km';
  };

  const isPaceSport = selectedSport !== 'cycling';
  const paceSport = paceSportOf(selectedSport);
  const paceUnit = getPaceUnit(selectedSport);
  // A placeholder in the profile's unit: 4:00/km, or whatever that is per mile.
  const pacePlaceholder = (metricSeconds) => formatPaceClock(
    paceSecondsToDisplaySeconds(metricSeconds, { sport: paceSport, unitSystem }),
  );

  const zoneBadgeClass = (zoneNum) => (
    zoneNum === 1 ? 'bg-blue-100 text-blue-700' :
    zoneNum === 2 ? 'bg-green-100 text-green-700' :
    zoneNum === 3 ? 'bg-yellow-100 text-yellow-700' :
    zoneNum === 4 ? 'bg-orange-100 text-orange-700' :
    'bg-red-100 text-red-700'
  );

  const powerMetricLabel = selectedSport === 'cycling' ? t('zones.powerW') : t('zones.paceUnit', { unit: paceUnit });
  const zoneInputClass = 'w-full min-w-0 rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-sm tabular-nums focus:border-transparent focus:outline-none focus:ring-2 focus:ring-primary';
  const ltInputClass = 'min-w-0 w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5 text-sm tabular-nums transition-all focus:border-transparent focus:outline-none focus:ring-2 focus:ring-primary sm:px-4 sm:py-3';

  const setLtValue = (which, value) => setFormData((prev) => ({
    ...prev,
    powerZones: {
      ...prev.powerZones,
      [selectedSport]: { ...prev.powerZones?.[selectedSport], [which]: value },
    },
  }));

  const setZoneBound = (zoneNum, field, value) => setFormData((prev) => ({
    ...prev,
    powerZones: {
      ...prev.powerZones,
      [selectedSport]: {
        ...prev.powerZones?.[selectedSport],
        [`zone${zoneNum}`]: { ...prev.powerZones?.[selectedSport]?.[`zone${zoneNum}`], [field]: value },
      },
    },
  }));




  return (
    <Modal isOpen={isOpen} onClose={onClose} title={zonesOnly ? t('editModal.titleZones') : t('editModal.title')}>
      <form onSubmit={handleSubmit} className="w-full min-w-0 space-y-4 overflow-x-hidden sm:space-y-6">
        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700 sm:p-4 sm:text-sm">
            {error}
          </div>
        )}

        {!zonesOnly && <div className="grid grid-cols-1 gap-3 min-w-0 sm:grid-cols-2 sm:gap-6">
          <div className="space-y-2">
            <label className="block text-sm font-semibold text-gray-700">{t('fields.name')}</label>
            <input
              type="text"
              value={formData.name || ''}
              onChange={(e) => setFormData(prev => ({ ...prev, name: e.target.value }))}
              className="min-w-0 w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5 text-sm transition-all focus:border-transparent focus:outline-none focus:ring-2 focus:ring-primary sm:px-4 sm:py-3"
              placeholder={t('common:people.firstName')}
              autoComplete="given-name"
            />
          </div>

          <div className="space-y-2">
            <label className="block text-sm font-semibold text-gray-700">{t('fields.surname')}</label>
            <input
              type="text"
              value={formData.surname || ''}
              onChange={(e) => setFormData(prev => ({ ...prev, surname: e.target.value }))}
              className="min-w-0 w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5 text-sm transition-all focus:border-transparent focus:outline-none focus:ring-2 focus:ring-primary sm:px-4 sm:py-3"
              placeholder={t('common:people.lastName')}
              autoComplete="family-name"
            />
          </div>

          <div className="space-y-2">
            <label className="block text-sm font-semibold text-gray-700">{t('fields.dateOfBirth')}</label>
            <input
              type="date"
              value={formData.dateOfBirth || ''}
              onChange={handleDateChange}
              className="min-w-0 w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5 text-sm transition-all focus:border-transparent focus:outline-none focus:ring-2 focus:ring-primary sm:px-4 sm:py-3"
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
            <label className="block text-sm font-semibold text-gray-700">{t('fields.sport')}</label>
            <select
              value={formData.sport || ''}
              onChange={(e) => setFormData(prev => ({ ...prev, sport: e.target.value }))}
              className="min-w-0 w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5 text-sm transition-all focus:border-transparent focus:outline-none focus:ring-2 focus:ring-primary sm:px-4 sm:py-3"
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

          <div className="min-w-0 space-y-2 sm:col-span-2">
            <label className="block text-sm font-semibold text-gray-700">{t('fields.bio')}</label>
            <textarea
              value={formData.bio || ''}
              onChange={(e) => setFormData(prev => ({ ...prev, bio: e.target.value }))}
              rows={4}
              className="min-w-0 w-full resize-none rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5 text-sm transition-all focus:border-transparent focus:outline-none focus:ring-2 focus:ring-primary sm:px-4 sm:py-3"
              placeholder={t('placeholders.bio')}
            />
          </div>
        </div>}

        {!zonesOnly && <div className="mt-6 border-t border-gray-200 pt-4 sm:mt-8 sm:pt-6">
          <h3 className="mb-4 text-lg font-bold text-gray-900 sm:mb-6 sm:text-xl">{t('units.title')}</h3>
          <div className="grid grid-cols-1 gap-4 min-w-0 sm:grid-cols-3 sm:gap-6">
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-2">{t('common:metrics.distance')}</label>
              <div className="flex flex-col gap-2">
                <label className="flex items-center">
                  <input
                    type="radio"
                    name="distance"
                    value="metric"
                    checked={formData.units?.distance === 'metric'}
                    onChange={(e) => setFormData(prev => ({
                      ...prev,
                      units: { ...prev.units, distance: e.target.value }
                    }))}
                    className="mr-2"
                  />
                  <span className="text-sm text-gray-600">{t('units.metric')}</span>
                </label>
                <label className="flex items-center">
                  <input
                    type="radio"
                    name="distance"
                    value="imperial"
                    checked={formData.units?.distance === 'imperial'}
                    onChange={(e) => setFormData(prev => ({
                      ...prev,
                      units: { ...prev.units, distance: e.target.value }
                    }))}
                    className="mr-2"
                  />
                  <span className="text-sm text-gray-600">{t('units.imperial')}</span>
                </label>
              </div>
            </div>

            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-2">{t('common:metrics.weight')}</label>
              <div className="flex flex-col gap-2">
                <label className="flex items-center">
                  <input
                    type="radio"
                    name="weight"
                    value="kg"
                    checked={formData.units?.weight === 'kg'}
                    onChange={(e) => setFormData(prev => ({
                      ...prev,
                      units: { ...prev.units, weight: e.target.value }
                    }))}
                    className="mr-2"
                  />
                  <span className="text-sm text-gray-600">{t('units.kilograms')}</span>
                </label>
                <label className="flex items-center">
                  <input
                    type="radio"
                    name="weight"
                    value="lbs"
                    checked={formData.units?.weight === 'lbs'}
                    onChange={(e) => setFormData(prev => ({
                      ...prev,
                      units: { ...prev.units, weight: e.target.value }
                    }))}
                    className="mr-2"
                  />
                  <span className="text-sm text-gray-600">{t('units.pounds')}</span>
                </label>
              </div>
            </div>

            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-2">{t('common:metrics.temperature')}</label>
              <div className="flex flex-col gap-2">
                <label className="flex items-center">
                  <input
                    type="radio"
                    name="temperature"
                    value="celsius"
                    checked={formData.units?.temperature === 'celsius'}
                    onChange={(e) => setFormData(prev => ({
                      ...prev,
                      units: { ...prev.units, temperature: e.target.value }
                    }))}
                    className="mr-2"
                  />
                  <span className="text-sm text-gray-600">{t('units.celsius')}</span>
                </label>
                <label className="flex items-center">
                  <input
                    type="radio"
                    name="temperature"
                    value="fahrenheit"
                    checked={formData.units?.temperature === 'fahrenheit'}
                    onChange={(e) => setFormData(prev => ({
                      ...prev,
                      units: { ...prev.units, temperature: e.target.value }
                    }))}
                    className="mr-2"
                  />
                  <span className="text-sm text-gray-600">{t('units.fahrenheit')}</span>
                </label>
              </div>
            </div>
          </div>
        </div>}

        {/* Power Zones Section */}
        <div className="mt-6 border-t border-gray-200 pt-4 sm:mt-8 sm:pt-6">
          <div className="mb-4 flex flex-col gap-3 sm:mb-6 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
            <h3 className="text-lg font-bold text-gray-900 sm:text-xl">{t('zones.title')}</h3>
            <div className="flex min-w-0 flex-wrap gap-1.5 sm:gap-2">
              <button
                type="button"
                onClick={() => setSelectedSport('cycling')}
                className={`rounded-xl px-3 py-2 text-xs font-semibold transition-all sm:px-4 sm:py-2.5 sm:text-sm ${
                  selectedSport === 'cycling'
                    ? 'bg-primary text-white shadow-md'
                    : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                }`}
              >
                {t('common:sports.bike')}
              </button>
              <button
                type="button"
                onClick={() => setSelectedSport('running')}
                className={`rounded-xl px-3 py-2 text-xs font-semibold transition-all sm:px-4 sm:py-2.5 sm:text-sm ${
                  selectedSport === 'running'
                    ? 'bg-primary text-white shadow-md'
                    : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                }`}
              >
                {t('common:sports.run')}
              </button>
              <button
                type="button"
                onClick={() => setSelectedSport('swimming')}
                className={`rounded-xl px-3 py-2 text-xs font-semibold transition-all sm:px-4 sm:py-2.5 sm:text-sm ${
                  selectedSport === 'swimming'
                    ? 'bg-primary text-white shadow-md'
                    : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                }`}
              >
                {t('common:sports.swim')}
              </button>
            </div>
          </div>
          
          <p className="mb-3 rounded-xl border border-blue-100 bg-blue-50 p-2.5 text-xs leading-relaxed text-gray-600 sm:mb-6 sm:p-4 sm:text-sm">
            {selectedSport === 'cycling'
              ? t('editModal.hintPower')
              : t('editModal.hintPace', { unit: paceUnit, example: pacePlaceholder(selectedSport === 'running' ? 240 : 90) })}
          </p>
          
          <div className="space-y-3 sm:space-y-6">
            {/* LTP1, LTP2 and Max Heart Rate — compact row */}
            <div className="grid grid-cols-3 gap-2 min-w-0 sm:gap-4">
              <div className="min-w-0 space-y-1">
                <label className="block text-[11px] font-semibold leading-tight text-gray-700 sm:text-sm">
                  LTP1 {selectedSport === 'cycling' ? '(W)' : `(min${paceUnit})`}
                </label>
                {isPaceSport ? (
                  <PaceField
                    value={formData.powerZones?.[selectedSport]?.lt1 || ''}
                    onChange={(v) => setLtValue('lt1', v)}
                    paceSport={paceSport}
                    unitSystem={unitSystem}
                    ariaLabel={t('editModal.aria.ltp1Pace')}
                    placeholder={pacePlaceholder(selectedSport === 'running' ? 240 : 90)}
                    className={ltInputClass}
                  />
                ) : (
                  <input
                    type="number"
                    value={formData.powerZones?.cycling?.lt1 || ''}
                    onChange={(e) => setLtValue('lt1', e.target.value)}
                    className={ltInputClass}
                    placeholder={t('editModal.egValue', { value: 200 })}
                  />
                )}
              </div>
              <div className="min-w-0 space-y-1">
                <label className="block text-[11px] font-semibold leading-tight text-gray-700 sm:text-sm">
                  LTP2 {selectedSport === 'cycling' ? '(W)' : `(min${paceUnit})`}
                </label>
                {isPaceSport ? (
                  <PaceField
                    value={formData.powerZones?.[selectedSport]?.lt2 || ''}
                    onChange={(v) => setLtValue('lt2', v)}
                    paceSport={paceSport}
                    unitSystem={unitSystem}
                    ariaLabel={t('editModal.aria.ltp2Pace')}
                    placeholder={pacePlaceholder(selectedSport === 'running' ? 200 : 75)}
                    className={ltInputClass}
                  />
                ) : (
                  <input
                    type="number"
                    value={formData.powerZones?.cycling?.lt2 || ''}
                    onChange={(e) => setLtValue('lt2', e.target.value)}
                    className={ltInputClass}
                    placeholder={t('editModal.egValue', { value: 280 })}
                  />
                )}
              </div>
              <div className="min-w-0 space-y-1">
                <label className="block text-[11px] font-semibold leading-tight text-gray-700 sm:text-sm">
                  {t('common:metrics.maxHr')}
                </label>
                <input
                  type="number"
                  value={formData.heartRateZones?.[selectedSport]?.maxHeartRate || ''}
                  onChange={(e) => setFormData(prev => ({
                    ...prev,
                    heartRateZones: {
                      ...prev.heartRateZones,
                      [selectedSport]: {
                        ...prev.heartRateZones?.[selectedSport],
                        maxHeartRate: e.target.value
                      }
                    }
                  }))}
                  className="min-w-0 w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5 text-sm transition-all focus:border-transparent focus:outline-none focus:ring-2 focus:ring-primary sm:px-4 sm:py-3"
                  placeholder={t('editModal.egValue', { value: 190 })}
                />
              </div>
            </div>

            {/* Generate Zones Buttons */}
            <div className="grid grid-cols-2 gap-2 min-w-0">
              <button
                type="button"
                onClick={() => generateZones(selectedSport)}
                className="w-full rounded-xl bg-primary px-2 py-2 text-[11px] font-semibold text-white shadow-md transition-all hover:bg-primary-dark sm:px-4 sm:py-2.5 sm:text-sm"
              >
                {selectedSport === 'cycling' ? t('editModal.generatePower') : t('editModal.generatePace')}
              </button>
              <button
                type="button"
                onClick={() => generateHeartRateZones(selectedSport)}
                className="w-full rounded-xl bg-green-600 px-2 py-2 text-[11px] font-semibold text-white shadow-md transition-all hover:bg-green-700 sm:px-4 sm:py-2.5 sm:text-sm"
              >
                {t('editModal.generateHr')}
              </button>
            </div>

            {/* Zone editor — one metric at a time to save vertical space */}
            <div className="space-y-2">
              <div className="flex gap-1 rounded-xl bg-gray-100 p-1">
                {[
                  { id: 'power', label: powerMetricLabel },
                  { id: 'hr', label: t('common:metrics.heartRate') },
                  { id: 'lactate', label: t('common:metrics.lactate') },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setZoneMetricTab(tab.id)}
                    className={`min-w-0 flex-1 rounded-lg px-2 py-2 text-[11px] font-semibold transition-all sm:text-xs ${
                      zoneMetricTab === tab.id
                        ? 'bg-white text-gray-900 shadow-sm'
                        : 'text-gray-600 hover:text-gray-800'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="overflow-hidden rounded-xl border border-gray-200">
                <div className="grid grid-cols-[32px_1fr_1fr] items-center gap-2 bg-gray-50 px-2 py-2 text-[10px] font-bold uppercase tracking-wide text-gray-500">
                  <div>{t('common:metrics.zone')}</div>
                  <div className="text-center">{t('common:metrics.min')}</div>
                  <div className="text-center">{t('common:metrics.max')}</div>
                </div>

                {[1, 2, 3, 4, 5].map((zoneNum) => (
                  <div
                    key={`${zoneMetricTab}-${zoneNum}`}
                    className="grid grid-cols-[32px_1fr_1fr] items-start gap-2 border-t border-gray-100 px-2 py-2"
                  >
                    <span className={`mt-1 inline-flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-bold ${zoneBadgeClass(zoneNum)}`}>
                      {zoneNum}
                    </span>

                    {zoneMetricTab === 'power' && (['min', 'max'].map((field) => (
                      <div className="min-w-0" key={field}>
                        {isPaceSport ? (
                          <PaceField
                            value={formData.powerZones?.[selectedSport]?.[`zone${zoneNum}`]?.[field] || ''}
                            onChange={(v) => setZoneBound(zoneNum, field, v)}
                            paceSport={paceSport}
                            unitSystem={unitSystem}
                            ariaLabel={t(field === 'min' ? 'editModal.aria.zoneMinPace' : 'editModal.aria.zoneMaxPace', { n: zoneNum })}
                            placeholder={field === 'max' && zoneNum === 5 ? '∞' : field === 'min' ? t('common:metrics.min') : t('common:metrics.max')}
                            className={zoneInputClass}
                          />
                        ) : (
                          <input
                            type="number"
                            value={formData.powerZones?.cycling?.[`zone${zoneNum}`]?.[field] || ''}
                            onChange={(e) => setZoneBound(zoneNum, field, e.target.value)}
                            className={zoneInputClass}
                            placeholder={field === 'max' && zoneNum === 5 ? '∞' : field === 'min' ? t('common:metrics.min') : t('common:metrics.max')}
                          />
                        )}
                      </div>
                    )))}

                    {zoneMetricTab === 'hr' && (
                      <>
                        <div className="min-w-0">
                          <input
                            type="number"
                            value={formData.heartRateZones?.[selectedSport]?.[`zone${zoneNum}`]?.min || ''}
                            onChange={(e) => setFormData((prev) => ({
                              ...prev,
                              heartRateZones: {
                                ...prev.heartRateZones,
                                [selectedSport]: {
                                  ...prev.heartRateZones?.[selectedSport],
                                  [`zone${zoneNum}`]: {
                                    ...prev.heartRateZones?.[selectedSport]?.[`zone${zoneNum}`],
                                    min: e.target.value,
                                  },
                                },
                              },
                            }))}
                            className={zoneInputClass}
                            placeholder={t('common:metrics.min')}
                          />
                        </div>
                        <div className="min-w-0">
                          <input
                            type="number"
                            value={formData.heartRateZones?.[selectedSport]?.[`zone${zoneNum}`]?.max || ''}
                            onChange={(e) => setFormData((prev) => ({
                              ...prev,
                              heartRateZones: {
                                ...prev.heartRateZones,
                                [selectedSport]: {
                                  ...prev.heartRateZones?.[selectedSport],
                                  [`zone${zoneNum}`]: {
                                    ...prev.heartRateZones?.[selectedSport]?.[`zone${zoneNum}`],
                                    max: e.target.value,
                                  },
                                },
                              },
                            }))}
                            className={zoneInputClass}
                            placeholder={zoneNum === 5 ? '∞' : t('common:metrics.max')}
                          />
                        </div>
                      </>
                    )}

                    {zoneMetricTab === 'lactate' && (
                      <>
                        <div className="min-w-0">
                          <input
                            type="number"
                            step="0.1"
                            value={formData.powerZones?.[selectedSport]?.[`zone${zoneNum}`]?.lactate?.min || ''}
                            onChange={(e) => setFormData((prev) => ({
                              ...prev,
                              powerZones: {
                                ...prev.powerZones,
                                [selectedSport]: {
                                  ...prev.powerZones?.[selectedSport],
                                  [`zone${zoneNum}`]: {
                                    ...prev.powerZones?.[selectedSport]?.[`zone${zoneNum}`],
                                    lactate: {
                                      ...prev.powerZones?.[selectedSport]?.[`zone${zoneNum}`]?.lactate,
                                      min: e.target.value,
                                    },
                                  },
                                },
                              },
                            }))}
                            className={zoneInputClass}
                            placeholder={t('common:metrics.min')}
                          />
                        </div>
                        <div className="min-w-0">
                          <input
                            type="number"
                            step="0.1"
                            value={formData.powerZones?.[selectedSport]?.[`zone${zoneNum}`]?.lactate?.max || ''}
                            onChange={(e) => setFormData((prev) => ({
                              ...prev,
                              powerZones: {
                                ...prev.powerZones,
                                [selectedSport]: {
                                  ...prev.powerZones?.[selectedSport],
                                  [`zone${zoneNum}`]: {
                                    ...prev.powerZones?.[selectedSport]?.[`zone${zoneNum}`],
                                    lactate: {
                                      ...prev.powerZones?.[selectedSport]?.[`zone${zoneNum}`]?.lactate,
                                      max: e.target.value,
                                    },
                                  },
                                },
                              },
                            }))}
                            className={zoneInputClass}
                            placeholder={zoneNum === 5 ? '∞' : t('common:metrics.max')}
                          />
                        </div>
                      </>
                    )}
                  </div>
                ))}
              </div>

              <p className="text-[11px] leading-relaxed text-gray-500">
                {zoneMetricTab === 'power' && (selectedSport === 'cycling'
                  ? t('editModal.footPower')
                  : t('editModal.footPace', { unit: paceUnit }))}
                {zoneMetricTab === 'hr' && t('editModal.footHr')}
                {zoneMetricTab === 'lactate' && t('editModal.footLactate')}
              </p>
            </div>
          </div>
        </div>


        <div
          className="sticky bottom-0 z-10 -mx-4 flex flex-col-reverse gap-2 border-t border-gray-200 bg-white/95 px-4 pt-3 backdrop-blur-sm sm:-mx-6 sm:flex-row sm:justify-end sm:gap-3 sm:px-6 sm:pt-4"
          style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom, 0px))' }}
        >
          <button
            type="button"
            onClick={onClose}
            className="w-full rounded-xl border-2 border-gray-300 bg-white px-4 py-2.5 text-sm font-semibold text-gray-700 transition-all hover:bg-gray-50 sm:w-auto sm:px-6 sm:py-3"
          >
            {t('common:actions.cancel')}
          </button>
          <button
            type="submit"
            className="w-full rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-white shadow-md transition-all hover:bg-primary-dark hover:shadow-lg sm:w-auto sm:px-6 sm:py-3"
          >
            {t('actions.saveChanges')}
          </button>
        </div>
      </form>
    </Modal>
  );
};

export default EditProfileModal; 