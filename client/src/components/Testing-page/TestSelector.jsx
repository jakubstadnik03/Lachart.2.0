import React, { useState, useEffect } from 'react';
import { useAuth } from '../../context/AuthProvider';
import { resolveDistanceUnitSystem } from '../../utils/unitsConverter';
import { resolveLtAnchorsFromTest } from './zoneCalculator';
import { ScaleIcon } from '@heroicons/react/24/outline';
import TestSection from './TestSection';
import { useTranslation, getLanguage } from '../../i18n';
import { getLocale } from '../../i18n/format';

const TestSelector = ({ tests = [], selectedTests = [], onTestSelect, selectedSport = 'all' }) => {
  const { user } = useAuth();
  const { t } = useTranslation('testing');
  // Stored sport ids stay as they are; only the word shown for them is translated.
  const sportWord = (s) => (s === 'run' ? t('sportLower.run') : s === 'bike' ? t('sportLower.bike') : s === 'swim' ? t('sportLower.swim') : s);
  const [localSportFilter, setLocalSportFilter] = useState('all');
  const [currentPage, setCurrentPage] = useState(1);
  const [expanded, setExpanded] = useState(false);
  const [isMobile, setIsMobile] = useState(window.innerWidth < 768);
  const testsPerPage = 3;
  
  // Get unitSystem from user profile
  const unitSystem = resolveDistanceUnitSystem(user, 'metric');
  
  // Detect mobile
  useEffect(() => {
    const handleResize = () => {
      setIsMobile(window.innerWidth < 768);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);
  
  // Format pace for display (seconds to mm:ss)
  const formatPace = (seconds) => {
    if (!seconds || seconds === 0 || isNaN(seconds)) return 'N/A';
    const minutes = Math.floor(seconds / 60);
    const secs = Math.round(seconds % 60);
    return `${minutes}:${secs.toString().padStart(2, '0')}`;
  };
  
  // Get pace unit based on unitSystem
  const getPaceUnit = () => {
    return unitSystem === 'imperial' ? '/mile' : '/km';
  };
  
  // Convert power to pace for running (simplified conversion)
  // This is a rough estimation - in reality, power to pace conversion depends on many factors
  const powerToPace = (power) => {
    if (!power || power <= 0 || isNaN(power)) return null;
    // Rough estimation: higher power = faster pace (lower seconds per km)
    // This is a simplified formula - adjust based on your needs
    // Example: 300W might be around 4:00/km, 200W around 5:00/km
    // Using a linear approximation: pace = 600 - (power * 0.5) seconds per km
    // This is just an example - you might want to use actual conversion tables
    const basePace = 600; // 10:00/km base
    const paceSeconds = Math.max(180, Math.min(600, basePace - (power * 0.5)));
    return paceSeconds;
  };
  
  // Get max value from test results
  const getMaxValue = (test) => {
    if (!test.results || test.results.length === 0) return null;
    
    if (test.sport === 'run') {
      // Use real LT2 anchor when available (pace in sec/km), fallback to rough conversion.
      const anchors = resolveLtAnchorsFromTest(test);
      const lt2 = Number(anchors?.lt2_value);
      if (Number.isFinite(lt2) && lt2 > 0) {
        return formatPace(lt2);
      }
      const paces = test.results
        .map(r => r.power ? powerToPace(r.power) : null)
        .filter(p => p !== null);
      if (paces.length === 0) return null;
      return formatPace(Math.min(...paces));
    } else {
      // For bike/swim, get max power
      const powers = test.results
        .map(r => r.power)
        .filter(p => p !== null && p !== undefined && !isNaN(p));
      if (powers.length === 0) return null;
      return Math.max(...powers);
    }
  };
  
  // Ensure tests is an array
  const validTests = Array.isArray(tests) ? tests : [];
  
  // Filter by local sport filter
  const filteredBySport = localSportFilter === 'all' 
    ? validTests 
    : validTests.filter(test => test.sport === localSportFilter);
  
  // Sort by date (newest first)
  const sortedTests = [...filteredBySport].sort((a, b) => 
    new Date(b.date) - new Date(a.date)
  );
  
  // Pagination or show all if expanded
  const startIndex = expanded ? 0 : (currentPage - 1) * testsPerPage;
  const endIndex = expanded ? sortedTests.length : startIndex + testsPerPage;
  const displayedTests = sortedTests.slice(startIndex, endIndex);
  
  const totalPages = Math.ceil(sortedTests.length / testsPerPage);
  const hasMore = sortedTests.length > testsPerPage;

  const handleTestSelect = (test) => {
    try {
      console.log('Test clicked:', test);
      console.log('Current selected tests:', selectedTests);
      
      if (!test) {
        console.error('[TestSelector] Test is null or undefined');
        return;
      }
      
      if (!test._id) {
        console.error('[TestSelector] Test missing _id:', test);
        return;
      }

      // Validate test structure
      if (typeof test._id !== 'string' && typeof test._id !== 'object') {
        console.error('[TestSelector] Invalid test._id type:', typeof test._id, test);
        return;
      }

      // Check if test is already selected
      const isSelected = selectedTests.some(t => t && t._id && t._id === test._id);
      console.log('Is test already selected?', isSelected);
      
      if (isSelected) {
        // Remove test from selection
        const newSelection = selectedTests.filter(t => t && t._id && t._id !== test._id);
        console.log('Removing test, new selection:', newSelection);
        onTestSelect(newSelection);
      } else {
        // Check if we can add this test (same sport)
        if (selectedTests.length === 0 || (selectedTests[0] && selectedTests[0].sport === test.sport)) {
          const newSelection = [...selectedTests, test];
          console.log('Adding test, new selection:', newSelection);
          onTestSelect(newSelection);
        } else {
          console.log('Cannot add test - different sport');
          alert(t('selector.sameSportOnly'));
        }
      }
    } catch (error) {
      console.error('[TestSelector] Error in handleTestSelect:', error, test);
      // Don't crash the app, just log the error
    }
  };

  const sportFilter = (
          <div className={`flex ${isMobile ? 'gap-1' : 'gap-1.5'} ${isMobile ? 'flex-wrap' : ''}`}>
            <button
              onClick={() => {
                setLocalSportFilter('all');
                setCurrentPage(1);
                setExpanded(false);
              }}
              className={`${isMobile ? 'px-2 py-1 text-[10px]' : 'px-3 py-1.5 text-xs'} font-medium ${isMobile ? 'rounded-md' : 'rounded-lg'} transition-all ${
                localSportFilter === 'all'
                  ? 'bg-primary text-white'
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
            >
              {t('selector.filterAll')}
            </button>
            <button
              onClick={() => {
                setLocalSportFilter('run');
                setCurrentPage(1);
                setExpanded(false);
              }}
              className={`${isMobile ? 'px-2 py-1 text-[10px]' : 'px-3 py-1.5 text-xs'} font-medium ${isMobile ? 'rounded-md' : 'rounded-lg'} transition-all ${
                localSportFilter === 'run'
                  ? 'bg-primary text-white'
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
            >
              {t('selector.filterRun')}
            </button>
            <button
              onClick={() => {
                setLocalSportFilter('bike');
                setCurrentPage(1);
                setExpanded(false);
              }}
              className={`${isMobile ? 'px-2 py-1 text-[10px]' : 'px-3 py-1.5 text-xs'} font-medium ${isMobile ? 'rounded-md' : 'rounded-lg'} transition-all ${
                localSportFilter === 'bike'
                  ? 'bg-primary text-white'
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
            >
              {t('selector.filterBike')}
            </button>
            <button
              onClick={() => {
                setLocalSportFilter('swim');
                setCurrentPage(1);
                setExpanded(false);
              }}
              className={`${isMobile ? 'px-2 py-1 text-[10px]' : 'px-3 py-1.5 text-xs'} font-medium ${isMobile ? 'rounded-md' : 'rounded-lg'} transition-all ${
                localSportFilter === 'swim'
                  ? 'bg-primary text-white'
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
            >
              {t('selector.filterSwim')}
            </button>
          </div>
  );

  return (
    <TestSection
      id="compare-tests"
      icon={ScaleIcon}
      tint="sky"
      title={t('selector.title')}
      subtitle={t('selector.subtitle')}
      meta={selectedTests.length > 0 ? (selectedTests[0]?.sport ? t('selector.selectedSport', { count: selectedTests.length, sport: sportWord(selectedTests[0].sport) }) : t('selector.selected', { count: selectedTests.length })) : null}
      actions={sportFilter}
      collapsible
    >
      {sortedTests.length === 0 ? (
        <p className={`${isMobile ? 'text-xs' : 'text-sm'} text-gray-500 text-center ${isMobile ? 'py-2' : 'py-4'}`}>
          {localSportFilter === 'all' ? t('selector.noTestsAny') : t('selector.noTestsSport', { sport: sportWord(localSportFilter) })}
        </p>
      ) : (
        <>
        <div className={`${isMobile ? 'space-y-2' : 'space-y-4'}`}>
            {displayedTests.map((test, index) => {
              // Ensure unique key - use index as fallback if _id is missing or duplicate
              const uniqueKey = test && test._id ? `${test._id}_${index}` : `test_${index}`;
              
              if (!test) {
                console.warn(`[TestSelector] Test at index ${index} is null or undefined, skipping`);
                return null;
              }
              
              const maxValue = getMaxValue(test);
              return (
            <div 
              key={uniqueKey} 
              onClick={() => handleTestSelect(test)}
              className={`border ${isMobile ? 'rounded-md p-2' : 'rounded-lg p-4'} cursor-pointer transition-colors
                ${selectedTests.some(t => t._id === test._id)
                  ? 'border-primary bg-primary/5' 
                  : selectedTests.length > 0 && selectedTests[0] && selectedTests[0].sport !== test.sport
                    ? 'border-gray-200 opacity-50 cursor-not-allowed'
                    : 'border-gray-200 hover:bg-gray-50'}`}
            >
              <div className={`flex ${isMobile ? 'flex-col' : 'items-center justify-between'} ${isMobile ? 'gap-2' : ''}`}>
                <div className={`flex items-center ${isMobile ? 'gap-2' : 'gap-3'}`}>
                  <div className={`${isMobile ? 'p-1.5' : 'p-2'} bg-gray-100 ${isMobile ? 'rounded-md' : 'rounded-lg'}`}>
                    <img
                      src={`/icon/${test.sport}.svg`}
                      alt={test.sport}
                      className={isMobile ? 'w-4 h-4' : 'w-5 h-5'}
                    />
                  </div>
                  <div className="flex-1 min-w-0">
                    {test.title && (
                      <h3 className={`${isMobile ? 'text-sm' : 'text-base'} font-medium truncate`}>{test.title}</h3>
                    )}
                    {test.description && (
                      <p className={`${isMobile ? 'text-xs' : 'text-sm'} text-gray-600 ${test.title ? 'mt-0.5' : ''} truncate`}>
                        {test.description}
                      </p>
                    )}
                    <p className={`${isMobile ? 'text-xs' : 'text-sm'} text-gray-500 ${(test.title || test.description) ? 'mt-0.5' : ''}`}>
                      {sportWord(test.sport)} • {new Date(test.date).toLocaleDateString(getLanguage() === 'en' ? undefined : getLocale())}
                    </p>
                  </div>
                </div>
                <div className={`flex items-center ${isMobile ? 'justify-between w-full' : 'gap-4'}`}>
                  <div className={`${isMobile ? 'text-left' : 'text-right'}`}>
                    <p className={`${isMobile ? 'text-xs' : 'text-sm'} font-medium`}>
                      {maxValue !== null
                        ? (
                          test.sport === 'run'
                            ? `${maxValue}${getPaceUnit()}`
                            : `${Math.round(maxValue)}W`
                        )
                        : 'N/A'}
                    </p>
                    <p className={`${isMobile ? 'text-[10px]' : 'text-xs'} text-gray-500`}>
                      {t(isMobile ? 'selector.baseShort' : 'selector.baseLong', { value: test.baseLactate || 'N/A' })}
                    </p>
                  </div>
                  <div className={`${isMobile ? 'w-5 h-5' : 'w-6 h-6'} rounded-full border-2 transition-colors flex-shrink-0
                    ${selectedTests.some(t => t._id === test._id)
                      ? 'border-primary bg-primary'
                      : 'border-gray-300'
                    }`}
                  >
                    {selectedTests.some(t => t._id === test._id) && (
                      <svg className={`${isMobile ? 'w-4 h-4' : 'w-5 h-5'} text-white`} viewBox="0 0 20 20" fill="currentColor">
                        <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                      </svg>
                    )}
                  </div>
                </div>
              </div>
            </div>
          );
          })}
        </div>
          
          {/* Pagination / Expand Controls */}
          {hasMore && !expanded && (
            <div className={`flex ${isMobile ? 'flex-col' : 'items-center justify-center'} ${isMobile ? 'gap-2' : 'gap-4'} ${isMobile ? 'mt-2' : 'mt-4'}`}>
              <button
                onClick={() => setExpanded(true)}
                className={`${isMobile ? 'px-3 py-1.5 text-xs w-full' : 'px-4 py-2 text-sm'} font-medium text-primary hover:text-primary-dark hover:bg-primary/10 ${isMobile ? 'rounded-md' : 'rounded-lg'} transition-all`}
              >
                {t('selector.showAll', { count: sortedTests.length })}
              </button>
              {totalPages > 1 && (
                <div className={`flex items-center ${isMobile ? 'justify-between w-full' : 'gap-2'}`}>
                  <button
                    onClick={() => setCurrentPage(prev => Math.max(1, prev - 1))}
                    disabled={currentPage === 1}
                    className={`${isMobile ? 'px-2.5 py-1 text-xs flex-1' : 'px-3 py-1.5 text-sm'} font-medium text-gray-700 bg-gray-100 ${isMobile ? 'rounded-md' : 'rounded-lg'} hover:bg-gray-200 disabled:opacity-50 disabled:cursor-not-allowed transition-all`}
                  >
                    {t('selector.previous')}
                  </button>
                  <span className={`${isMobile ? 'text-xs' : 'text-sm'} text-gray-600 ${isMobile ? 'px-2' : ''}`}>
                    {t('selector.pageOf', { page: currentPage, total: totalPages })}
                  </span>
                  <button
                    onClick={() => setCurrentPage(prev => Math.min(totalPages, prev + 1))}
                    disabled={currentPage === totalPages}
                    className={`${isMobile ? 'px-2.5 py-1 text-xs flex-1' : 'px-3 py-1.5 text-sm'} font-medium text-gray-700 bg-gray-100 ${isMobile ? 'rounded-md' : 'rounded-lg'} hover:bg-gray-200 disabled:opacity-50 disabled:cursor-not-allowed transition-all`}
                  >
                    {t('common:actions.next')}
                  </button>
                </div>
              )}
            </div>
          )}
          {expanded && hasMore && (
            <div className={`flex justify-center ${isMobile ? 'mt-2' : 'mt-4'}`}>
              <button
                onClick={() => setExpanded(false)}
                className={`${isMobile ? 'px-3 py-1.5 text-xs w-full' : 'px-4 py-2 text-sm'} font-medium text-primary hover:text-primary-dark hover:bg-primary/10 ${isMobile ? 'rounded-md' : 'rounded-lg'} transition-all`}
              >
                {t('selector.showLess')}
              </button>
            </div>
          )}
        </>
      )}
    </TestSection>
  );
};

export default TestSelector;