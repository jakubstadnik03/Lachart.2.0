import React, { useState, useEffect, useRef } from 'react';
import ReactDOM from 'react-dom';
import { XMarkIcon, ChevronDownIcon } from '@heroicons/react/24/outline';
import { useTranslation } from '../../i18n';

// Organize terms by category
const GLOSSARY_CATEGORIES = {
  'Training': [
    'Form & Fitness',
    'Training Load',
    'Training Status',
    'Training Stress Score® (TSS)',
    'Intensity Factor® (IF)',
    'Training Impulse (TRIMP)',
    'Heart Rate Stress Score (hrTSS)',
  ],
  'Power & Performance': [
    'Normalized Power® (NP)',
    'Maximum Power',
    'Functional Threshold Power (FTP)',
    'Variability Index',
    'Efficiency Factor',
    'Power to Weight Ratio',
    'Power Profile',
    'Power Curve Recency',
  ],
  'Lactate': [
    'Lactate Threshold',
    'Lactate Threshold 1 (LT1)',
    'Lactate Threshold 2 (LT2)',
    'OBLA (Onset of Blood Lactate Accumulation)',
    'Baseline Lactate',
    'Lactate Curve',
    'Lactate Testing',
    'Training Zones',
  ],
  'Other': [
    'Aerobic Decoupling',
  ]
};

// The English names above stay as ids (callers pass them as initialTerm); the
// text shown for each comes from dashboardCharts:glossaryTerms.<key>.*
const CATEGORY_KEYS = {
  'Training': 'training',
  'Power & Performance': 'power',
  'Lactate': 'lactate',
  'Other': 'other',
};

const ALL_GLOSSARY_TERMS = {
  'Form & Fitness': { key: 'formFitness', definitions: ['fitness', 'fatigue', 'form'] },
  'Training Load': { key: 'trainingLoad', additional: true },
  'Training Status': {
    key: 'trainingStatus',
    statuses: [
      { id: 'overreaching', color: 'bg-red-500' },
      { id: 'productive', color: 'bg-green-500' },
      { id: 'maintaining', color: 'bg-blue-500' },
      { id: 'recovery', color: 'bg-orange-500' },
      { id: 'detraining', color: 'bg-gray-800' },
    ],
  },
  'Normalized Power® (NP)': { key: 'np' },
  'Maximum Power': { key: 'maxPower' },
  'Functional Threshold Power (FTP)': { key: 'ftp' },
  'Training Stress Score® (TSS)': { key: 'tss', additional: true },
  'Intensity Factor® (IF)': { key: 'intensityFactor' },
  'Variability Index': { key: 'variabilityIndex' },
  'Efficiency Factor': { key: 'efficiencyFactor' },
  'Aerobic Decoupling': { key: 'aerobicDecoupling' },
  'Heart Rate Stress Score (hrTSS)': { key: 'hrTss' },
  'Training Impulse (TRIMP)': { key: 'trimp' },
  'Power to Weight Ratio': { key: 'powerToWeight' },
  'Power Profile': { key: 'powerProfile' },
  'Power Curve Recency': { key: 'powerCurveRecency' },
  'Lactate Threshold': { key: 'lactateThreshold' },
  'Lactate Threshold 1 (LT1)': { key: 'lt1' },
  'Lactate Threshold 2 (LT2)': { key: 'lt2' },
  'OBLA (Onset of Blood Lactate Accumulation)': { key: 'obla' },
  'Baseline Lactate': { key: 'baselineLactate' },
  'Lactate Curve': { key: 'lactateCurve' },
  'Lactate Testing': { key: 'lactateTesting' },
  'Training Zones': { key: 'trainingZones' },
};


const TrainingGlossary = ({ isOpen, onClose, initialTerm = 'Form & Fitness', initialCategory = null }) => {
  const { t } = useTranslation('dashboardCharts');
  const [selectedTerm, setSelectedTerm] = useState(initialTerm);
  const [selectedCategory, setSelectedCategory] = useState(initialCategory || 'Training');
  const selectedTermRef = useRef(null);
  const [isMobile, setIsMobile] = useState(window.innerWidth < 768);
  
  // Detect mobile
  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth < 768);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);
  
  // Update selectedTerm and category when initialTerm changes
  useEffect(() => {
    if (initialTerm && isOpen) {
      setSelectedTerm(initialTerm);
      // Find and set the category for the initial term
      for (const [category, terms] of Object.entries(GLOSSARY_CATEGORIES)) {
        if (terms.includes(initialTerm)) {
          setSelectedCategory(category);
          break;
        }
      }
    }
  }, [initialTerm, isOpen]);

  // Scroll selected term into view
  useEffect(() => {
    if (selectedTermRef.current && isOpen) {
      selectedTermRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [selectedTerm, isOpen]);

  const termTitle = (term) => t(`glossaryTerms.${ALL_GLOSSARY_TERMS[term].key}.title`);
  const currentEntry = ALL_GLOSSARY_TERMS[selectedTerm] || ALL_GLOSSARY_TERMS['Form & Fitness'];
  const termKey = `glossaryTerms.${currentEntry.key}`;
  const currentContent = {
    title: t(`${termKey}.title`),
    description: t(`${termKey}.description`),
    calculation: t(`${termKey}.calculation`),
    additional: currentEntry.additional ? t(`${termKey}.additional`) : null,
    definitions: (currentEntry.definitions || []).map((id) => ({
      term: t(`${termKey}.${id}Term`),
      definition: t(`${termKey}.${id}Def`),
    })),
    statuses: (currentEntry.statuses || []).map((status) => ({
      name: t(`${termKey}.${status.id}Name`),
      color: status.color,
      description: t(`${termKey}.${status.id}Desc`),
    })),
  };
  
  // Get terms for selected category
  const categoryTerms = GLOSSARY_CATEGORIES[selectedCategory] || GLOSSARY_CATEGORIES['Training'];

  if (!isOpen) return null;

  // Render modal using React Portal to document.body to ensure it's always on top
  return ReactDOM.createPortal(
    <div
      className={`fixed inset-0 bg-black bg-opacity-50 z-[9999] flex items-center justify-center ${isMobile ? 'p-0' : 'p-4'}`}
      onClick={onClose}
    >
      <div
        className={`bg-white w-full flex flex-col ${isMobile ? 'h-[100dvh] max-h-[100dvh] rounded-none' : 'rounded-lg max-w-5xl max-h-[90vh]'}`}
        style={isMobile ? { paddingTop: 'env(safe-area-inset-top)', paddingBottom: 'env(safe-area-inset-bottom)' } : undefined}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className={`sticky bg-white border-b border-gray-200 z-10 ${isMobile ? 'p-3 top-[env(safe-area-inset-top)]' : 'p-4 top-0'}`}>
          <div className="flex items-center justify-between mb-3">
            <h2 className={`${isMobile ? 'text-base' : 'text-xl'} font-semibold text-gray-900`}>{t('glossary.title')}</h2>
            <button
              onClick={onClose}
              className="p-1 hover:bg-gray-100 rounded-full transition-colors"
              aria-label={t('common:actions.close')}
            >
              <XMarkIcon className="w-6 h-6 text-gray-500" />
            </button>
          </div>
          
          {/* Category Tabs */}
          <div className={`flex gap-2 overflow-x-auto pb-2 ${isMobile ? '[-webkit-overflow-scrolling:touch]' : ''}`}>
            {Object.keys(GLOSSARY_CATEGORIES).map((category) => (
              <button
                key={category}
                onClick={() => {
                  setSelectedCategory(category);
                  // Select first term in category
                  const firstTerm = GLOSSARY_CATEGORIES[category][0];
                  if (firstTerm && ALL_GLOSSARY_TERMS[firstTerm]) {
                    setSelectedTerm(firstTerm);
                  }
                }}
                className={`px-3 py-2 rounded-lg ${isMobile ? 'text-xs' : 'text-sm'} font-medium whitespace-nowrap transition-colors ${
                  selectedCategory === category
                    ? 'bg-red-500 text-white'
                    : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                }`}
              >
                {t(`glossary.categories.${CATEGORY_KEYS[category]}`)}
              </button>
            ))}
          </div>

          {/* Mobile: Term selector instead of left sidebar */}
          {isMobile && (
            <div className="mt-2">
              <label className="block text-xs font-semibold text-gray-700 mb-1">{t('glossary.term')}</label>
              <div className="relative">
                <select
                  value={selectedTerm}
                  onChange={(e) => setSelectedTerm(e.target.value)}
                  className="appearance-none w-full pl-3 pr-9 py-2 h-10 border border-gray-300 rounded-lg bg-white text-gray-800 focus:outline-none focus:ring-2 focus:ring-red-500"
                >
                  {categoryTerms.map((term) => (
                    ALL_GLOSSARY_TERMS[term] ? (
                      <option key={term} value={term}>{termTitle(term)}</option>
                    ) : null
                  ))}
                </select>
                <ChevronDownIcon className="w-4 h-4 text-gray-400 pointer-events-none absolute right-2 top-1/2 -translate-y-1/2" />
              </div>
            </div>
          )}
        </div>

        {/* Content */}
        <div className={`flex flex-1 overflow-hidden ${isMobile ? 'flex-col' : ''}`}>
          {/* Left side - Term list */}
          {!isMobile && (
          <div className="w-64 border-r border-gray-200 overflow-y-auto bg-gray-50">
            <div className="p-4 space-y-1">
              {categoryTerms.map((term) => {
                if (!ALL_GLOSSARY_TERMS[term]) return null;
                const isSelected = selectedTerm === term;
                return (
                  <button
                    key={term}
                    ref={isSelected ? selectedTermRef : null}
                    onClick={() => setSelectedTerm(term)}
                    className={`w-full text-left px-3 py-2 rounded-lg transition-all duration-200 ${
                      isSelected
                        ? 'bg-red-500 text-white font-medium shadow-md'
                        : 'text-gray-700 hover:bg-gray-200 hover:shadow-sm'
                    }`}
                  >
                    {termTitle(term)}
                  </button>
                );
              })}
            </div>
          </div>
          )}

          {/* Right side - Content */}
          <div className="flex-1 overflow-y-auto bg-white">
            <div className={`${isMobile ? 'p-4' : 'p-6'}`}>
              {currentContent ? (
                <>
                  <h3 className={`${isMobile ? 'text-lg' : 'text-2xl'} font-semibold text-gray-900 mb-3`}>{currentContent.title}</h3>
                  
                  {currentContent.description && (
                    <div className="mb-6">
                      <p className={`${isMobile ? 'text-sm' : 'text-base'} text-gray-700 leading-relaxed`}>{currentContent.description}</p>
                    </div>
                  )}
                  
                  {currentContent.calculation && (
                    <div className="mb-6 p-4 bg-blue-50 rounded-lg border-l-4 border-blue-500">
                      <h4 className="font-semibold text-gray-900 mb-2">{t('glossary.calculation')}</h4>
                      <p className={`${isMobile ? 'text-sm' : 'text-base'} text-gray-700 leading-relaxed whitespace-pre-line`}>{currentContent.calculation}</p>
                    </div>
                  )}
                  
                  {currentContent.additional && (
                    <div className="mb-6 p-4 bg-gray-50 rounded-lg">
                      <p className={`${isMobile ? 'text-sm' : 'text-base'} text-gray-700 whitespace-pre-line leading-relaxed`}>{currentContent.additional}</p>
                    </div>
                  )}

                  {currentContent.definitions && currentContent.definitions.length > 0 && (
                    <div className="space-y-4 mb-6">
                      <h4 className="font-semibold text-gray-900 text-lg mb-3">{t('glossary.definitions')}</h4>
                      {currentContent.definitions.map((def, index) => (
                        <div key={index} className="border-l-4 border-red-500 pl-4 py-2 bg-red-50 rounded-r-lg">
                          <h5 className="font-semibold text-gray-900 mb-2">{def.term}</h5>
                          <p className={`${isMobile ? 'text-sm' : 'text-base'} text-gray-700 leading-relaxed`}>{def.definition}</p>
                        </div>
                      ))}
                    </div>
                  )}

                  {currentContent.statuses && currentContent.statuses.length > 0 && (
                    <div className="space-y-4">
                      <h4 className="font-semibold text-gray-900 text-lg mb-3">{t('glossary.statusTypes')}</h4>
                      {currentContent.statuses.map((status, index) => (
                        <div key={index} className="flex items-start gap-3 p-3 bg-gray-50 rounded-lg">
                          <div className={`w-5 h-5 rounded-full ${status.color} mt-0.5 flex-shrink-0`}></div>
                          <div className="flex-1">
                            <h5 className="font-semibold text-gray-900 mb-1">{status.name}</h5>
                            <p className="text-gray-700 leading-relaxed">{status.description}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              ) : (
                <div className="text-center py-12">
                  <p className="text-gray-500">{t('glossary.noContent')}</p>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default TrainingGlossary;

