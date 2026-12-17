import React from 'react';
import ReactDOM from 'react-dom/client';
import '@xterm/xterm/css/xterm.css';
import './styles/tokens.css';
import './styles/global.css';
import { App } from './App.js';
import { ErrorBoundary } from './components/ErrorBoundary.js';

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Root mount node #root not found');
}

ReactDOM.createRoot(rootEl).render(
  <React.StrictMode>
    <ErrorBoundary scopeLabel="Termi">
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);
