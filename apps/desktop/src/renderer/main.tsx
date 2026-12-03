import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@mantis/ui/src/tokens.css';
import { App } from './App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
