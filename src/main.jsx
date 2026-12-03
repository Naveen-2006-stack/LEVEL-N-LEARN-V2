import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.jsx';
import { ToastProvider } from './components/common/UIComponents.jsx';
import { I18nProvider } from './i18n/index.jsx';
import { initContrast } from './components/common/PrefsControls.jsx';
import './styles/globals.css';
import { initMonitoring } from './utils/monitoring.js';
import { initAnalytics } from './utils/analytics.js';
import { registerSW } from './utils/registerSW.js';

initMonitoring();
initAnalytics();
registerSW();

initContrast();

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <I18nProvider>
      <ToastProvider>
        <App />
      </ToastProvider>
    </I18nProvider>
  </React.StrictMode>
);
