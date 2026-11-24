/**
 * emergencyRescue.ts
 * Utilidad de salvamento y rescate de datos de emergencia para WMS Edison.
 * Permite descargar un volcado JSON completo de fotos, metadatos, movimientos y layout,
 * y ejecutar una sincronización forzada directa hacia PostgreSQL/Supabase incluso si React
 * o algún componente falló.
 */

import {
  idbGetAllArticleMetadata,
  idbGetPendingQueue,
  idbGetAllHistory,
  idbGetAppState,
  migrateLocalStoragePhotosAndState
} from '../lib/idbStorage';
import { syncLocalMetadataToCloud } from './articleMetadataDb';
import { flushOfflineQueue } from './offlineQueue';
import { supabase } from '../lib/supabase';
import { useStore } from '../store/useStore';

export interface EmergencyBackupPayload {
  version: string;
  timestamp: string;
  origin: string;
  summary: {
    totalPhotosFound: number;
    totalOfflineTx: number;
    hasLayoutState: boolean;
  };
  localStorage: Record<string, any>;
  indexedDb: {
    articleMetadata: any[];
    offlineQueue: any[];
    history: any[];
    appState: Record<string, any>;
  };
}

/**
 * Recolecta toda la información disponible en localStorage e IndexedDB
 * sin alterar ningún registro existente.
 */
export async function createEmergencyBackup(): Promise<EmergencyBackupPayload> {
  const localDump: Record<string, any> = {};
  let totalPhotos = 0;
  let hasLayout = false;

  if (typeof window !== 'undefined' && window.localStorage) {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key) {
        const val = localStorage.getItem(key);
        if (key.startsWith('wms_art_meta_')) {
          totalPhotos++;
        }
        if (key === 'wms-cad-storage') {
          hasLayout = true;
        }
        try {
          localDump[key] = val ? JSON.parse(val) : null;
        } catch {
          localDump[key] = val;
        }
      }
    }
  }

  let articleMetadata: any[] = [];
  let offlineQueue: any[] = [];
  let history: any[] = [];
  const appState: Record<string, any> = {};

  try {
    articleMetadata = await idbGetAllArticleMetadata();
    totalPhotos += articleMetadata.length;
  } catch (e) {
    console.warn('[emergencyRescue] Error leyendo articleMetadata de IndexedDB:', e);
  }

  try {
    offlineQueue = await idbGetPendingQueue();
  } catch (e) {
    console.warn('[emergencyRescue] Error leyendo offlineQueue de IndexedDB:', e);
  }

  try {
    history = await idbGetAllHistory();
  } catch (e) {
    console.warn('[emergencyRescue] Error leyendo history de IndexedDB:', e);
  }

  try {
    const cadInIdb = await idbGetAppState('wms-cad-storage');
    if (cadInIdb) {
      hasLayout = true;
      appState['wms-cad-storage'] = cadInIdb;
    }
  } catch {}

  return {
    version: '1.3.0',
    timestamp: new Date().toISOString(),
    origin: typeof window !== 'undefined' ? window.location.origin : '',
    summary: {
      totalPhotosFound: totalPhotos,
      totalOfflineTx: offlineQueue.length,
      hasLayoutState: hasLayout
    },
    localStorage: localDump,
    indexedDb: {
      articleMetadata,
      offlineQueue,
      history,
      appState
    }
  };
}

/**
 * Dispara la descarga del archivo JSON con los datos de emergencia
 */
export function downloadEmergencyBackupFile(backup: EmergencyBackupPayload): boolean {
  try {
    const jsonStr = JSON.stringify(backup, null, 2);
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const dateFormatted = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    a.href = url;
    a.download = `wms_respaldo_emergencia_${dateFormatted}.json`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 1500);
    return true;
  } catch (err) {
    console.error('[emergencyRescue] Falló la descarga:', err);
    return false;
  }
}

/**
 * Ejecuta el rescate y sincronización forzada hacia la base de datos central
 */
export async function executeEmergencySync(
  onProgress?: (msg: string, step: number, totalSteps: number) => void
): Promise<{
  success: boolean;
  photosSynced: number;
  offlineTxSynced: number;
  layoutSaved: boolean;
  error?: string;
}> {
  let photosSynced = 0;
  let offlineTxSynced = 0;
  let layoutSaved = false;

  try {
    // Paso 1: Migrar fotos atrapadas en localStorage a IndexedDB para liberar cuota de inmediato
    onProgress?.('Paso 1/4: Protegiendo fotos en base de datos local...', 1, 4);
    await migrateLocalStoragePhotosAndState();

    // Paso 2: Sincronizar fotos y notas con Supabase / PostgreSQL
    onProgress?.('Paso 2/4: Sincronizando fotos de artículos con el servidor...', 2, 4);
    photosSynced = await syncLocalMetadataToCloud();

    // Paso 3: Sincronizar cola de transacciones físicas (scanner / conteos)
    onProgress?.('Paso 3/4: Sincronizando movimientos físicos y stock...', 3, 4);
    try {
      const qRes = await flushOfflineQueue();
      offlineTxSynced = Math.max(0, (qRes?.processed || 0) - (qRes?.errors || 0));
    } catch (qErr) {
      console.warn('[emergencyRescue] Error en flushOfflineQueue:', qErr);
    }

    // Paso 4: Sincronizar plano, celdas y cantidades al servidor
    onProgress?.('Paso 4/4: Guardando cantidades y plano en la base de datos...', 4, 4);
    try {
      const storeRes = await useStore.getState().saveToCloud();
      layoutSaved = storeRes?.success ?? false;
    } catch (saveErr) {
      console.warn('[emergencyRescue] Advertencia en saveToCloud, intentando upsert directo:', saveErr);
      // Fallback: si useStore no pudo salvar, intentar upsert directo desde localStorage/IndexedDB
      if (supabase) {
        try {
          const rawCad = localStorage.getItem('wms-cad-storage') || await idbGetAppState('wms-cad-storage');
          if (rawCad) {
            const parsed = typeof rawCad === 'string' ? JSON.parse(rawCad) : rawCad;
            const state = parsed.state || parsed;
            if (state && state.branches) {
              const payload = {
                branches: state.branches,
                articles: [],
                approvedMultiLocations: state.approvedMultiLocations || {},
                updated_at: new Date().toISOString()
              };
              await supabase.from('layout_state').upsert({
                id: 'default-layout',
                state: payload,
                updated_at: payload.updated_at
              });
              await supabase.rpc('sync_layout_state_to_relational', { p_state: payload });
              layoutSaved = true;
            }
          }
        } catch (directErr) {
          console.warn('[emergencyRescue] Falló upsert directo de layout:', directErr);
        }
      }
    }

    onProgress?.('¡Sincronización completada exitosamente!', 4, 4);
    return { success: true, photosSynced, offlineTxSynced, layoutSaved };
  } catch (err: any) {
    const errorMsg = err?.message || 'Error desconocido durante la sincronización de emergencia';
    console.error('[emergencyRescue] Error en executeEmergencySync:', err);
    return { success: false, photosSynced, offlineTxSynced, layoutSaved, error: errorMsg };
  }
}
