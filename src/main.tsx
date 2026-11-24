import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { ErrorBoundary } from './components/ErrorBoundary.tsx'
import { logger } from './lib/logger.ts'
import { migrateLocalStoragePhotosAndState } from './lib/idbStorage.ts'

// Inicializar captura global de excepciones y fallas asíncronas
logger.initGlobalHandlers();

// Migrar y salvaguardar fotos de localStorage a IndexedDB de inmediato al arrancar
migrateLocalStoragePhotosAndState().catch((err) => {
  console.warn('[main] Advertencia en migración preventiva de almacenamiento:', err);
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
)

