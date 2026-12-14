import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { setupPwa } from './pwa';
import { migrateLegacyLocalStorage } from './db/backup';
import { ensurePersisted } from './db/storage';
import { undoStack } from './model/undo';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

setupPwa();
void ensurePersisted();
void migrateLegacyLocalStorage();
void undoStack.load().catch(console.error);
