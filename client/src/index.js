import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import './styles/themeTokens.css';
import './styles/themeDark.css';
import './styles/motion.css';
import App from './App';
import { TrainingProvider } from "./context/TrainingContext";
import { setMockUser } from "./mock/mockApi";
import ErrorBoundary from './components/common/ErrorBoundary';
import { initI18n } from './i18n';
import { Capacitor } from '@capacitor/core';
import { applyInitialTheme } from './utils/themeMode';
import { installTapHaptics } from './utils/tapHaptics';

applyInitialTheme(Capacitor.isNativePlatform());
// Every tap in the iOS app answers with a light Taptic tick.
if (Capacitor.getPlatform() === 'ios') installTapHaptics();

setMockUser(); 
const root = ReactDOM.createRoot(document.getElementById("root"));
const renderApp = () => root.render(
  <React.StrictMode>
    <ErrorBoundary>
      <TrainingProvider>
        <App />
      </TrainingProvider>
    </ErrorBoundary>
  </React.StrictMode>
);

// Load the person's language before the first paint, so a Portuguese speaker
// never sees an English flash. English needs no loading; a slow or failed
// locale chunk must not hold the app back, hence the short race.
Promise.race([
  initI18n().catch(() => null),
  new Promise((resolve) => setTimeout(resolve, 1500)),
]).then(renderApp);

// If you want to start measuring performance in your app, pass a function
// to log results (for example: reportWebVitals(console.log))
// or send to an analytics endpoint. Learn more: https://bit.ly/CRA-vitals
