/**
 * analyzerDb.ts
 * Gestor de persistencia IndexedDB para catálogo de Kardex y métricas de inventario (57,198 artículos).
 * Permite que los datos se almacenen localmente en el navegador/dispositivo tras la primera descarga,
 * logrando tiempos de carga instantáneos (<50ms) en visitas posteriores sin saturar la red.
 */

const DB_NAME = 'wms_analyzer_db';
const DB_VERSION = 1;
const STORE_NAME = 'analyzer_cache';

export interface CachedKardexData {
  records: any[];
  providers: any[];
  savedAt: string;
}

export async function getCachedAnalyzerData(scope: 'WAREHOUSE' | 'FULL_CATALOG' = 'WAREHOUSE'): Promise<CachedKardexData | null> {
  const cacheKey = scope === 'WAREHOUSE' ? 'kardex_metrics_warehouse_v3' : 'kardex_metrics_full_v3';
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      resolve(null);
      return;
    }

    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = (e: any) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      request.onsuccess = (e: any) => {
        const db = e.target.result;
        try {
          const tx = db.transaction(STORE_NAME, 'readonly');
          const store = tx.objectStore(STORE_NAME);
          const req = store.get(cacheKey);
          req.onsuccess = () => resolve(req.result || null);
          req.onerror = () => resolve(null);
        } catch {
          resolve(null);
        }
      };
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function setCachedAnalyzerData(
  data: { records: any[]; providers: any[] },
  scope: 'WAREHOUSE' | 'FULL_CATALOG' = 'WAREHOUSE'
): Promise<void> {
  const cacheKey = scope === 'WAREHOUSE' ? 'kardex_metrics_warehouse_v3' : 'kardex_metrics_full_v3';
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      resolve();
      return;
    }

    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = (e: any) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      request.onsuccess = (e: any) => {
        const db = e.target.result;
        try {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          const store = tx.objectStore(STORE_NAME);
          store.put({
            records: data.records,
            providers: data.providers,
            savedAt: new Date().toISOString()
          }, cacheKey);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        } catch {
          resolve();
        }
      };
      request.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function getCachedValleysAndSpecialOrders(): Promise<any | null> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      resolve(null);
      return;
    }

    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = (e: any) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      request.onsuccess = (e: any) => {
        const db = e.target.result;
        try {
          const tx = db.transaction(STORE_NAME, 'readonly');
          const store = tx.objectStore(STORE_NAME);
          const req = store.get('valleys_and_special_orders_v1');
          req.onsuccess = () => resolve(req.result || null);
          req.onerror = () => resolve(null);
        } catch {
          resolve(null);
        }
      };
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function setCachedValleysAndSpecialOrders(data: any): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      resolve();
      return;
    }

    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = (e: any) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      request.onsuccess = (e: any) => {
        const db = e.target.result;
        try {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          const store = tx.objectStore(STORE_NAME);
          store.put(data, 'valleys_and_special_orders_v1');
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        } catch {
          resolve();
        }
      };
      request.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function getCachedKardexTimeline(): Promise<Record<string, any[]> | null> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      resolve(null);
      return;
    }

    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = (e: any) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      request.onsuccess = (e: any) => {
        const db = e.target.result;
        try {
          const tx = db.transaction(STORE_NAME, 'readonly');
          const store = tx.objectStore(STORE_NAME);
          const req = store.get('kardex_timeline_cache_v2');
          req.onsuccess = () => resolve(req.result || null);
          req.onerror = () => resolve(null);
        } catch {
          resolve(null);
        }
      };
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function setCachedKardexTimeline(data: Record<string, any[]>): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      resolve();
      return;
    }

    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = (e: any) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      request.onsuccess = (e: any) => {
        const db = e.target.result;
        try {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          const store = tx.objectStore(STORE_NAME);
          store.put(data, 'kardex_timeline_cache_v2');
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        } catch {
          resolve();
        }
      };
      request.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export interface NegativeInventoryAdjustment {
  id: string;
  articleId: string;
  description: string;
  provider: string;
  branch: string;
  adjustmentDate: string; // YYYY-MM-DD
  systemStockBefore: number;
  physicalCount: number;
  adjustmentQty: number; // physicalCount - systemStockBefore
  newStock: number;
  cause: string;
  anomalyType: string;
  notes: string;
  auditor: string;
  createdAt: string;
}

const ADJUSTMENTS_CACHE_KEY = 'negative_inventory_adjustments_v1';

export async function getCachedNegativeAdjustments(): Promise<NegativeInventoryAdjustment[]> {
  return new Promise((resolve) => {
    // 1. Intentar primero localStorage para recuperación inmediata síncrona
    try {
      const local = localStorage.getItem(ADJUSTMENTS_CACHE_KEY);
      if (local) {
        const parsed = JSON.parse(local);
        if (Array.isArray(parsed) && parsed.length > 0) {
          resolve(parsed);
          return;
        }
      }
    } catch {
      // continuar a IndexedDB
    }

    if (typeof window === 'undefined' || !window.indexedDB) {
      resolve([]);
      return;
    }

    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = (e: any) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      request.onsuccess = (e: any) => {
        const db = e.target.result;
        try {
          const tx = db.transaction(STORE_NAME, 'readonly');
          const store = tx.objectStore(STORE_NAME);
          const req = store.get(ADJUSTMENTS_CACHE_KEY);
          req.onsuccess = () => {
            const result = req.result;
            if (Array.isArray(result)) {
              resolve(result);
            } else {
              resolve([]);
            }
          };
          req.onerror = () => resolve([]);
        } catch {
          resolve([]);
        }
      };
      request.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function setCachedNegativeAdjustments(adjustments: NegativeInventoryAdjustment[]): Promise<void> {
  // Doble guardado: localStorage + IndexedDB
  try {
    localStorage.setItem(ADJUSTMENTS_CACHE_KEY, JSON.stringify(adjustments));
  } catch (err) {
    console.warn('No se pudo guardar en localStorage:', err);
  }

  return new Promise((resolve) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      resolve();
      return;
    }

    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = (e: any) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      request.onsuccess = (e: any) => {
        const db = e.target.result;
        try {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          const store = tx.objectStore(STORE_NAME);
          store.put(adjustments, ADJUSTMENTS_CACHE_KEY);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        } catch {
          resolve();
        }
      };
      request.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

