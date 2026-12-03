import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.jsx';
import { ToastProvider } from './components/common/UIComponents.jsx';
import './styles/globals.css';
import { initMonitoring } from './utils/monitoring.js';
import { initAnalytics } from './utils/analytics.js';
import { registerSW } from './utils/registerSW.js';

initMonitoring();
initAnalytics();
registerSW();

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ToastProvider>
      <App />
    </ToastProvider>
  </React.StrictMode>
);
