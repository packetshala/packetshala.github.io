import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import './index.css';
import App from './App';
import { WEB } from './lib/version';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <HashRouter>
      <App />
    </HashRouter>
  </StrictMode>,
);

// browser version: keep a copy of the program in the browser, so it also opens without internet
if (WEB && 'serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => undefined);

// iPhones zoom into every small input when it gets the focus; pinch zoom stays possible with this setting
if (WEB && /iPhone|iPad|iPod/.test(navigator.userAgent)) document.querySelector('meta[name=viewport]')?.setAttribute('content', 'width=device-width, initial-scale=1.0, maximum-scale=1');
