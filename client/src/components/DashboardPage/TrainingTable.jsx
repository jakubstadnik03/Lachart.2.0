import React, { useState, useRef, useEffect, useMemo } from "react";
import { toDateTimeInput } from '../../utils/stravaClock';
import { EllipsisVerticalIcon } from "@heroicons/react/24/outline";
import { useNavigate } from "react-router-dom";
import { useAuth } from '../../context/AuthProvider';
import { resolveDistanceUnitSystem, paceUnit } from '../../utils/unitsConverter';
import { useTranslation, getLanguage } from '../../i18n';
import { getLocale } from '../../i18n/format';

// English keeps the browser's own date format, as before translations existed.
const displayLocale = () => (getLanguage() === 'en' ? undefined : getLocale());

const isCyclingSport = (sportRaw) => {
  const sport = String(sportRaw || '').toLowerCase();
  return (
    sport === 'cycling' ||
    sport === 'bike' ||
    sport === 'ride' ||
    sport === 'virtualride' ||
    sport === 'mountainbikeride' ||
    sport === 'mountainbike' ||
    sport === 'gravelride' ||
    sport === 'ebikeride'
  );
};

const getSportDisplayName = (sportRaw, t) => {
  const sport = String(sportRaw || '').toLowerCase();
  if (sport === 'cycling') return t('common:sports.bike');
  if (sport === 'running') return t('common:sports.run');
  if (sport === 'swimming') return t('common:sports.swim');
  if (sport === 'highintensityintervaltraining') return 'HIIT';
  if (sport === 'mountainbikeride') return t('table.sports.mountainBikeRide');
  if (sport === 'virtualride') return t('table.sports.virtualRide');
  if (sport === 'gravelride') return t('table.sports.gravelRide');
  if (sport === 'ebikeride') return t('table.sports.eBikeRide');
  return sportRaw ? String(sportRaw).charAt(0).toUpperCase() + String(sportRaw).slice(1) : '-';
};

function TrainingRow({ training, activity, trainingId, sport, date, averagePace, status, onTrainingClick }) {
  const { t } = useTranslation('dashboardCharts');
  // Omezíme délku názvu tréninku na 20 znaků
  const truncatedTraining = training.length > 18 ? training.substring(0, 18) + '..' : training;
  
  const handleClick = () => {
    // Pass the full activity object if available, otherwise use trainingId
    if (activity) {
      onTrainingClick(activity);
    } else if (trainingId) {
      onTrainingClick({ _id: trainingId, title: training });
    }
  };

  const getStatusIcon = (status) => {
    const icons = {
      up: "https://cdn.builder.io/api/v1/image/assets/069fe6e63e3c490cb6056c51644919ef/ca42b61d339a69e3bb2cc02efb61369c67cfc2f39658e99e5d576df14fcdfcd9?",
      down: "https://cdn.builder.io/api/v1/image/assets/069fe6e63e3c490cb6056c51644919ef/03f5e1c239b86d526fe7a81e7008e0b47bb861a21531b26f903e6750497c90ce?",
    };
    return icons[status];
  };

  const getBackgroundColor = (status) => {
    const colors = {
      // Tailwind-safe color classes
      up: "bg-green-500 text-green-600 bg-opacity-10",
      down: "bg-red-500 text-red-600 bg-opacity-10",
      same: "bg-gray-200 text-gray-600"
    };
    return colors[status];
  };

  return (
    <>
      <div className="flex flex-col flex-1 shrink justify-center self-stretch my-auto basis-0">
        <div 
          className="self-stretch py-1.5 sm:py-2.5 px-1 w-full text-xs sm:text-sm font-semibold border-b text-center border-gray-200 cursor-pointer hover:bg-blue-50 hover:text-secondary transition-colors duration-200"
          onClick={handleClick}
        >
          {truncatedTraining}
        </div>
      </div>
      <div className="flex flex-col flex-1 shrink justify-center self-stretch my-auto whitespace-nowrap basis-0">
        <div className="self-stretch px-1 sm:px-4 py-1.5 sm:py-2.5 w-full border-b text-center border-gray-200 text-xs sm:text-sm">
          {getSportDisplayName(sport, t)}
        </div>
      </div>
      <div className="flex flex-col flex-1 shrink justify-center self-stretch my-auto basis-0">
        <div className="self-stretch px-1 sm:px-4 py-1.5 sm:py-2.5 w-full border-b text-center border-gray-200 text-xs sm:text-sm">
          {date}
        </div>
      </div>
      <div className="flex flex-col flex-1 shrink justify-center self-stretch my-auto text-xs sm:text-sm text-green-600 basis-0">
        <div className="flex justify-center items-center py-1.5 sm:py-1.5 w-full text-center border-b border-gray-200">
          <div
            className={`flex gap-1 items-center self-stretch p-0.5 sm:p-1 my-auto rounded-md ${getBackgroundColor(
              status
            )}`}
          >
            {status !== "same" && (
              <img
                loading="lazy"
                src={getStatusIcon(status)}
                alt=""
                className="object-contain shrink-0 self-stretch my-auto w-2 sm:w-3 aspect-square"
              />
            )}
            <div className="self-stretch my-auto text-xs sm:text-sm">{averagePace}</div>
          </div>
        </div>
      </div>
    </>
  );
}

function TableHeader({ selectedSport }) {
  const { t } = useTranslation('dashboardCharts');
  // Dynamic header based on selected sport
  const getHeaderLabel = () => {
    if (selectedSport === 'all') return t('table.avgPace');
    const sport = selectedSport?.toLowerCase() || '';
    if (isCyclingSport(sport)) {
      return t('table.watts');
    } else if (sport === 'running' || sport === 'run') {
      return t('table.avgPace');
    } else if (sport === 'swimming' || sport === 'swim') {
      return t('table.avgPace');
    }
    return t('table.avgPace');
  };
  
  const headers = [t('common:metrics.training'), t('common:people.sport'), t('common:time.date'), getHeaderLabel()];
  
  return headers.map((header) => (
    <div key={header} className="flex flex-col flex-1 shrink justify-center self-stretch my-auto basis-0">
      <div className="flex gap-1 sm:gap-2.5 items-center py-1.5 sm:py-2.5 px-1 sm:px-4 w-full font-medium text-gray-900 whitespace-nowrap bg-white border-t border-b text-center justify-center border-gray-200 text-xs sm:text-sm">
        <div className="gap-1 self-stretch my-auto">{header}</div>
      </div>
    </div>
  ));
}

function convertPowerToPace(seconds, sport, unitSystem = 'metric') {
  if (!sport) return `${seconds}`;
  
  const sportLower = sport.toLowerCase();
  
  // Cycling - show watts
  if (isCyclingSport(sportLower)) {
    return `${seconds} W`;
  }

  // Running and Swimming - show tempo
  // Převeďme celkový čas v sekundách na minuty a sekundy
  const minutes = Math.floor(seconds / 60); // Celkové minuty
  const remainingSeconds = seconds % 60; // Zbytek sekund

  // Formátování na mm:ss (přidáme nulu, pokud jsou sekundy jednociferné)
  const formattedPace = `${minutes}:${remainingSeconds.toString().padStart(2, '0')}`;

  if (sportLower === "running" || sportLower === "run") {
    return `${formattedPace} ${paceUnit(unitSystem, sportLower)}`; // Pro běh
  } else if (sportLower === "swimming" || sportLower === "swim") {
    return `${formattedPace} ${paceUnit(unitSystem, sportLower)}`; // Pro plavání
  } else {
    return formattedPace; // Default pro jiné sporty
  }
}

export default function TrainingTable({
  trainings = [],
  calendarData = [],
  selectedSport = 'all',
  onSportChange,
  onActivitySelect
}) {
  const { user } = useAuth();
  // `tr`: the activity objects below are called `t`.
  const { t: tr } = useTranslation('dashboardCharts');
  const unitSystem = resolveDistanceUnitSystem(user);

  // Normalize sport names - map different variants to unified names
  const normalizeSport = (sport) => {
    if (!sport) return null;
    const sportLower = sport.toLowerCase();
    // Cycling variants
    if (isCyclingSport(sportLower)) {
      return 'cycling';
    }
    // Running variants
    if (sportLower === 'running' || sportLower === 'run') {
      return 'running';
    }
    // Swimming variants
    if (sportLower === 'swimming' || sportLower === 'swim') {
      return 'swimming';
    }
    // Return lowercase version for other sports
    return sportLower;
  };

  // Combine trainings and calendarData (Strava + FIT activities)
  // and deduplicate so that:
  // - we prefer entries that have a category set
  // - the same session (stejný title/sport/den) se neukazuje 2× (např. Strava + Training)
  const allActivities = useMemo(() => {
    const combined = [];
    
    // Add FIT trainings (Training/FIT model)
    trainings.forEach(t => {
      combined.push({
        ...t,
        type: 'fit',
        _id: t._id,
        date: t.date || t.timestamp,
        title: t.title || t.titleManual || t.titleAuto || tr('table.untitledTraining'),
        sport: normalizeSport(t.sport),
        category: t.category
      });
    });
    
    // Add calendarData (Strava + FIT from calendar)
    calendarData.forEach(act => {
      // Skip if already added from trainings
      if (act.type === 'fit' && trainings.some(t => t._id === act._id)) {
        return;
      }
      combined.push({
        ...act,
        date: act.date || act.startDate || act.timestamp,
        title: act.title || act.titleManual || act.name || tr('table.untitledActivity'),
        sport: normalizeSport(act.sport),
        category: act.category
      });
    });
    
    // Group by (normalizedTitle + sport + day) to detect duplicates
    const groups = new Map();

    combined.forEach(item => {
      const rawTitle = (item.title || item.name || '').trim();
      const normalizedTitle = rawTitle.toLowerCase();
      const sportKey = normalizeSport(item.sport) || '';
      const d = item.date || item.startDate || item.timestamp;
      const dateObj = d ? new Date(d) : null;
      const dayKey = dateObj && !Number.isNaN(dateObj.getTime())
        ? toDateTimeInput(d).slice(0, 10)
        : 'unknown-day';

      const key = `${normalizedTitle}|${sportKey}|${dayKey}`;
      if (!groups.has(key)) {
        groups.set(key, []);
      }
      groups.get(key).push(item);
    });

    const deduped = [];

    groups.forEach(items => {
      // Prefer items that have a category
      const withCategory = items.filter(i => !!i.category);

      if (withCategory.length > 0) {
        // Show only trainings with category for this key
        withCategory.forEach(i => deduped.push(i));
      } else {
        // If none has category, keep only one representative (first)
        deduped.push(items[0]);
      }
    });
    
    return deduped;
  }, [trainings, calendarData, tr]);
  
  // Get available sports from all activities (normalized)
  const availableSports = [...new Set(allActivities.map(t => t.sport).filter(Boolean))].sort();
  // Get available categories from all activities
  const availableCategories = [...new Set(allActivities.map(t => t.category).filter(Boolean))];
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [displayCount, setDisplayCount] = useState(6);
  const [selectedCategory, setSelectedCategory] = useState('all');
  const settingsRef = useRef(null);
  const navigate = useNavigate();

  const handleSportChange = (sport) => {
    if (onSportChange) {
      onSportChange(sport);
    }
  };

  const handleTrainingClick = (activity) => {
    // If onActivitySelect callback is provided, use it to show in calendar
    if (onActivitySelect) {
      onActivitySelect(activity);
    } else {
      // Navigate to FitAnalysisPage with canonical URL format: /training-calendar/{activityId}
      if (activity.type === 'fit' && activity._id) {
        navigate(`/training-calendar/${encodeURIComponent(`fit-${activity._id}`)}`);
      } else if (activity.type === 'strava' && (activity.stravaId || activity.id)) {
        const stravaId = activity.stravaId || activity.id;
        navigate(`/training-calendar/${encodeURIComponent(`strava-${stravaId}`)}`);
      } else if (activity.type === 'regular' && activity._id) {
        navigate(`/training-calendar/${encodeURIComponent(`regular-${activity._id}`)}`);
      } else if (activity._id) {
        // For regular trainings (Training model), use trainingId
        navigate(`/training-calendar/${encodeURIComponent(`training-${activity._id}`)}`);
      }
    }
  };

  useEffect(() => {
    function handleClickOutside(event) {
      if (settingsRef.current && !settingsRef.current.contains(event.target)) {
        setIsSettingsOpen(false);
      }
    }

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Filtrujeme tréninky podle sportu, kategorie a seřadíme podle data
  // Normalize selectedSport for comparison
  const normalizedSelectedSport = selectedSport === 'all' ? 'all' : normalizeSport(selectedSport);
  
  // Always show the table structure, even if empty
  const filteredTrainings = (allActivities || [])
    .filter(t => {
      const sportMatch = normalizedSelectedSport === 'all' || t.sport === normalizedSelectedSport;
      const categoryMatch = selectedCategory === 'all' || t.category === selectedCategory;
      return sportMatch && categoryMatch;
    })
    .sort((a, b) => {
      const dateA = new Date(a.date || a.startDate || a.timestamp || 0);
      const dateB = new Date(b.date || b.startDate || b.timestamp || 0);
      return dateB - dateA;
    })
    .slice(0, displayCount);  // Použijeme nastavený počet tréninků

  // Parse pace from mm:ss format to seconds for comparison
  const parsePaceToSeconds = (paceValue) => {
    if (!paceValue) return null;
    if (typeof paceValue === 'number') return paceValue;
    if (typeof paceValue === 'string') {
      const parts = paceValue.split(':');
      if (parts.length === 2) {
        const minutes = parseInt(parts[0], 10);
        const seconds = parseInt(parts[1], 10);
        if (!isNaN(minutes) && !isNaN(seconds)) {
          return minutes * 60 + seconds;
        }
      }
      const num = Number(paceValue);
      if (!isNaN(num)) return num;
    }
    return null;
  };

  const formattedTrainings = filteredTrainings.map((item, index, array) => {
    // Calculate average value based on activity type
    let averageValue;
    
    const itemSport = item.sport?.toLowerCase() || '';
    const getSpeedMps = (obj) => {
      const v = obj?.avgSpeed ?? obj?.averageSpeed ?? obj?.average_speed ?? obj?.avg_speed;
      const n = Number(v);
      return !isNaN(n) && n > 0 ? n : null;
    };
    const getAvgPowerWatts = (obj) => {
      const v = obj?.avgPower ?? obj?.averagePower ?? obj?.average_watts ?? obj?.avg_power;
      const n = Number(v);
      return !isNaN(n) && n > 0 ? n : 0;
    };
    
    // Check if item has results/records (for both FIT and Strava with processed data)
    const hasResults = (item.results && item.results.length > 0) || (item.records && item.records.length > 0);
    const resultsToUse = item.results || item.records || [];
    
    if (hasResults && (itemSport === 'running' || itemSport === 'run' || itemSport === 'swimming' || itemSport === 'swim')) {
      // If we have results/records, calculate from them (same as TrainingStats)
      // For running/swimming: power field contains pace in mm:ss format
      const paces = resultsToUse
        .map(r => parsePaceToSeconds(r.power))
        .filter(p => p !== null && p > 0);
      if (paces.length > 0) {
        averageValue = Math.round(paces.reduce((sum, p) => sum + p, 0) / paces.length);
      } else {
        // Fallback for FIT/Strava records that don't have "power" as pace string
        // Prefer item-level avgSpeed/averageSpeed, otherwise average from records speed field
        const speedFromItem = getSpeedMps(item);
        const speeds = resultsToUse
          .map(r => Number(r.speed))
          .filter(s => !isNaN(s) && s > 0);
        const avgSpeedMps = speedFromItem || (speeds.length ? (speeds.reduce((a, b) => a + b, 0) / speeds.length) : null);
        if (avgSpeedMps) {
          averageValue = itemSport === 'swimming' || itemSport === 'swim'
            ? Math.round(100 / avgSpeedMps)
            : Math.round(1000 / avgSpeedMps);
        } else {
          averageValue = 0;
        }
      }
    } else if (item.type === 'strava') {
      // Strava activities without results - calculate from average_speed
      if (itemSport === 'running' || itemSport === 'run') {
        // For running, calculate pace from average_speed
        // Strava average_speed is in m/s, convert to pace (seconds per km)
        const speed = getSpeedMps(item);
        if (speed) {
          // Convert m/s to seconds per km: 1000 / (m/s) = seconds per km
          averageValue = Math.round(1000 / speed);
        } else if (item.averagePace) {
          // If averagePace is already in seconds, use it
          averageValue = typeof item.averagePace === 'number' ? item.averagePace : parsePaceToSeconds(item.averagePace) || 0;
        } else if (item.avgPace) {
          averageValue = typeof item.avgPace === 'number' ? item.avgPace : parsePaceToSeconds(item.avgPace) || 0;
        } else {
          averageValue = 0;
        }
      } else if (itemSport === 'swimming' || itemSport === 'swim') {
        // For swimming, calculate pace from average_speed
        const speed = getSpeedMps(item);
        if (speed) {
          // Convert m/s to seconds per 100m: 100 / (m/s) = seconds per 100m
          averageValue = Math.round(100 / speed);
        } else if (item.averagePace) {
          averageValue = typeof item.averagePace === 'number' ? item.averagePace : parsePaceToSeconds(item.averagePace) || 0;
        } else {
          averageValue = 0;
        }
      } else {
        // For cycling and other sports, use average power
        averageValue = getAvgPowerWatts(item);
      }
    } else {
      // FIT trainings - calculate from results (same logic as TrainingStats)
      if (itemSport === 'running' || itemSport === 'run') {
        // For running: power field contains pace in mm:ss format
        const paces = (item.results || [])
          .map(r => parsePaceToSeconds(r.power))
          .filter(p => p !== null && p > 0);
        if (paces.length > 0) {
          averageValue = Math.round(paces.reduce((sum, p) => sum + p, 0) / paces.length);
        } else {
          const speed = getSpeedMps(item);
          averageValue = speed ? Math.round(1000 / speed) : 0;
        }
      } else if (itemSport === 'swimming' || itemSport === 'swim') {
        // For swimming: power field contains pace in mm:ss format
        const paces = (item.results || [])
          .map(r => parsePaceToSeconds(r.power))
          .filter(p => p !== null && p > 0);
        if (paces.length > 0) {
          averageValue = Math.round(paces.reduce((sum, p) => sum + p, 0) / paces.length);
        } else {
          const speed = getSpeedMps(item);
          averageValue = speed ? Math.round(100 / speed) : 0;
        }
      } else {
        // For cycling and other sports: power field contains watts
        const results = item.results || [];
        const powers = results
          .map(r => Number(r.power))
          .filter(p => !isNaN(p) && p > 0);
        if (powers.length > 0) {
          averageValue = Math.round(powers.reduce((sum, p) => sum + p, 0) / powers.length);
        } else {
          averageValue = getAvgPowerWatts(item);
        }
      }
    }

    // Porovnání s předchozím tréninkem stejného typu
    const previousTraining = array
      .slice(index + 1)
      .find(t => (t.title === item.title || t.name === item.title) && t.sport === item.sport);
    
    let status = "same";
    if (previousTraining) {
      let previousValue;
      
      const prevSport = previousTraining.sport?.toLowerCase() || '';
      
      if (previousTraining.type === 'strava') {
        if (prevSport === 'running' || prevSport === 'run') {
          const speed = getSpeedMps(previousTraining);
          if (speed) {
            previousValue = Math.round(1000 / speed);
          } else {
            previousValue = typeof previousTraining.averagePace === 'number' 
              ? previousTraining.averagePace 
              : parsePaceToSeconds(previousTraining.averagePace || previousTraining.avgPace) || 0;
          }
        } else if (prevSport === 'swimming' || prevSport === 'swim') {
          const speed = getSpeedMps(previousTraining);
          if (speed) {
            previousValue = Math.round(100 / speed);
          } else {
            previousValue = typeof previousTraining.averagePace === 'number' 
              ? previousTraining.averagePace 
              : parsePaceToSeconds(previousTraining.averagePace || previousTraining.avgPace) || 0;
          }
        } else {
          previousValue = getAvgPowerWatts(previousTraining);
        }
      } else {
        if (prevSport === 'running' || prevSport === 'run' || prevSport === 'swimming' || prevSport === 'swim') {
          const previousPaces = (previousTraining.results || [])
            .map(r => parsePaceToSeconds(r.power))
            .filter(p => p !== null && p > 0);
          if (previousPaces.length > 0) {
            previousValue = Math.round(previousPaces.reduce((sum, p) => sum + p, 0) / previousPaces.length);
          } else {
            const speed = getSpeedMps(previousTraining);
            if (speed) {
              previousValue = prevSport === 'swimming' || prevSport === 'swim'
                ? Math.round(100 / speed)
                : Math.round(1000 / speed);
            } else {
              previousValue = 0;
            }
          }
        } else {
          const prevResults = previousTraining.results || [];
          if (prevResults.length > 0) {
            previousValue = Math.round(prevResults.reduce((sum, r) => sum + (parseFloat(r.power) || 0), 0) / prevResults.length);
          } else {
            previousValue = getAvgPowerWatts(previousTraining);
          }
        }
      }
      
      const isPaceSport = (itemSport === 'running' || itemSport === 'run' || itemSport === 'swimming' || itemSport === 'swim');
      const cur = Number(averageValue);
      const prev = Number(previousValue);

      // Only compare when both numbers are valid and > 0
      if (!isNaN(cur) && !isNaN(prev) && cur > 0 && prev > 0) {
        if (isPaceSport) {
          // Run/Swim pace: smaller seconds = faster = better => green "up"
          if (cur < prev) status = "up";
          else if (cur > prev) status = "down";
        } else {
          // Bike/others: bigger watts = better => green "up"
          if (cur > prev) status = "up";
          else if (cur < prev) status = "down";
        }
      } else {
        status = "same";
      }
    }

    // Format pace/power for display
    // Only format if we have a valid value
    const pace = averageValue > 0 ? convertPowerToPace(averageValue, item.sport, unitSystem) : '-';

    return {
      training: item.title || item.name || tr('table.untitled'),
      activity: item, // Pass full activity object for onActivitySelect
      sport: item.sport,
      date: new Date(item.date || item.startDate || item.timestamp || Date.now()).toLocaleDateString(displayLocale()),
      averagePace: pace,
      status,
    };
  });

  return (
    <div className="flex flex-col justify-start p-2 sm:p-5 bg-white rounded-3xl shadow-md h-full bg-white rounded-2xl p-4 sm:p-6 shadow-lg ">
      <div className="flex flex-col w-full max-md:max-w-full">
        <div className="flex flex-col px-2 sm:px-5 pb-2 sm:pb-3.5 w-full max-md:max-w-full">
          <div className="flex flex-wrap gap-3 sm:gap-10 items-center w-full max-md:max-w-full">
            <div className="flex-1 shrink self-stretch my-auto text-base sm:text-lg font-semibold leading-loose text-gray-900 basis-3.5">
              {selectedCategory === 'all' 
                ? tr('table.titleAll')
                : tr('table.titleCategory', { category: selectedCategory.charAt(0).toUpperCase() + selectedCategory.slice(1) })}
            </div>
            <div className="flex items-center gap-2 sm:gap-4">
             
              <button 
                onClick={() => window.location.href = "/training"}
                className="flex overflow-hidden gap-1 items-center self-stretch py-0.5  my-auto text-xs sm:text-base text-secondary bg-white rounded min-h-[24px] sm:min-h-[28px]"
              >
                <div className="self-stretch my-auto">{tr('table.viewMore')}</div>
                <img
                  loading="lazy"
                  src="https://cdn.builder.io/api/v1/image/assets/069fe6e63e3c490cb6056c51644919ef/d5620c00b89d258c2df851956089e1cf63163537c904e90b0ae529b03aba7f72?"
                  alt=""
                  className="object-contain shrink-0 self-stretch my-auto w-3 sm:w-4 aspect-square"
                />
              </button>
              <div className="relative" ref={settingsRef}>
                <button
                  onClick={() => setIsSettingsOpen(!isSettingsOpen)}
                  className="p-1 sm:p-2 hover:bg-gray-100 rounded-full"
                >
                  <EllipsisVerticalIcon className="w-4 h-4 sm:w-5 sm:h-5 text-gray-600" />
                </button>
                
                {isSettingsOpen && (
                  <div className="absolute right-0 mt-2 w-40 sm:w-48 bg-white rounded-lg shadow-lg border border-gray-200 z-50">
                    <div className="p-2">
                      <div className="mb-2 sm:mb-3">
                        <label className="block text-xs sm:text-sm font-medium text-gray-700 mb-1">{tr('filters.category')}</label>
                        <div className="relative">
                          <select 
                            className="w-full border border-gray-300 rounded-lg px-2 sm:px-3 py-1 text-gray-600 text-xs sm:text-sm bg-white appearance-none focus:outline-none focus:ring-2 focus:ring-primary focus:border-primary pr-8"
                            style={{ WebkitAppearance: 'none', appearance: 'none' }}
                            value={selectedCategory}
                            onChange={(e) => setSelectedCategory(e.target.value)}
                          >
                            <option value="all">{tr('filters.allCategories')}</option>
                            {availableCategories.map((category) => (
                              <option key={category} value={category}>
                                {category.charAt(0).toUpperCase() + category.slice(1)}
                              </option>
                            ))}
                          </select>
                          <div className="absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none">
                            <svg className="w-4 h-4 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                            </svg>
                          </div>
                        </div>
                      </div>
                      <div className="mb-2 sm:mb-3">
                        <label className="block text-xs sm:text-sm font-medium text-gray-700 mb-1">{tr('common:people.sport')}</label>
                        <div className="relative">
                          <select 
                            className="w-full border border-gray-300 rounded-lg px-2 sm:px-3 py-1 text-gray-600 text-xs sm:text-sm bg-white appearance-none focus:outline-none focus:ring-2 focus:ring-primary focus:border-primary pr-8"
                            style={{ WebkitAppearance: 'none', appearance: 'none' }}
                            value={selectedSport}
                            onChange={(e) => handleSportChange(e.target.value)}
                          >
                            {availableSports.length > 1 && (
                              <option value="all">{tr('filters.allSports')}</option>
                            )}
                            {availableSports.map((sport) => (
                              <option key={sport} value={sport}>
                                {getSportDisplayName(sport, tr)}
                              </option>
                            ))}
                          </select>
                          <div className="absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none">
                            <svg className="w-4 h-4 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                            </svg>
                          </div>
                        </div>
                      </div>
                      <div>
                        <label className="block text-xs sm:text-sm font-medium text-gray-700 mb-1">{tr('table.numberOfTrainings')}</label>
                        <div className="relative">
                          <select 
                            className="w-full border border-gray-300 rounded-lg px-2 sm:px-3 py-1 text-gray-600 text-xs sm:text-sm bg-white appearance-none focus:outline-none focus:ring-2 focus:ring-primary focus:border-primary pr-8"
                            style={{ WebkitAppearance: 'none', appearance: 'none' }}
                            value={displayCount}
                            onChange={(e) => setDisplayCount(Number(e.target.value))}
                          >
                            {[3, 6, 9, 12].map((count) => (
                              <option key={count} value={count}>
                                {tr('table.nTrainings', { count })}
                              </option>
                            ))}
                          </select>
                          <div className="absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none">
                            <svg className="w-4 h-4 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                            </svg>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
        <div className="grid grid-cols-4 gap-y-1 sm:gap-y-2 w-full text-xs sm:text-base text-gray-600">
          <TableHeader selectedSport={selectedSport} />
          {formattedTrainings.length > 0 ? (
            formattedTrainings.map((training, index) => (
            <TrainingRow 
              key={index} 
              {...training} 
              onTrainingClick={handleTrainingClick}
            />
            ))
          ) : (
            <div className="col-span-4 text-center py-8 text-gray-500">
              {tr('table.empty')}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
