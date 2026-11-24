/**
 * idbStorage.ts
 * Gestor transaccional de persistencia IndexedDB para WMS Edison.
 * Almacena de manera asíncrona y segura:
 * 1. offline_queue: Transacciones pendientes de envío a la base de datos
 * 2. discrepancy_box: Movimientos rechazados por backend que requieren auditoría
 * 3. cached_catalog: Copia local de artículos para escaneo offline sin latencia
 * 4. local_history: Registro de auditoría local de la terminal
 */

import type { ArticleMetadata } from '../types';

export interface WmsOfflineTransaction {
  id: string;
  clientTimestamp: string;
  terminalId: string;
  userId: string;
  branchId: string;
  cellId: string;
  articleId: string;
  delta: number;
  transactionType: string;
  reference?: string;
  notes?: string;
  status: 'PENDING' | 'SYNCED' | 'DISCREPANCY' | 'FAILED_RETRY';
  rejectionReason?: string;
  retryCount: number;
}

export interface WmsDiscrepancyRecord {
  id: string;
  transactionId: string;
  timestamp: string;
  cellId: string;
  articleId: string;
  delta: number;
  transactionType: string;
  rejectionReason: string;
  status: 'OPEN' | 'RESOLVED' | 'AUDITED';
  branchId?: string;
  userId?: string;
  resolvedBy?: string;
  resolutionNotes?: string;
  resolvedAt?: string;
  resolutionAction?: 'FORCE_STOCK_OVERRIDE' | 'ADJUST_TO_ZERO' | 'REJECT_MOVEMENT' | 'CYCLIC_COUNT_ORDERED';
}

export interface LocalTransactionRecord {
  id: string;
  timestamp: string;
  branch_id: string | null;
  cell_id: string | null;
  article_id: string;
  delta: number;
  balance_after: number;
  transaction_type: string;
  reference: string | null;
  notes: string | null;
  user_id: string | null;
}

export interface CachedArticle {
  id: string;
  description: string;
  category?: string;
  unit_cost?: number;
  status?: string;
  cachedAt: string;
}

const DB_NAME = 'wms_local_db';
const DB_VERSION = 2;

const STORE_QUEUE = 'offline_queue';
const STORE_DISCREPANCIES = 'discrepancy_box';
const STORE_CATALOG = 'cached_catalog';
const STORE_HISTORY = 'local_history';
const STORE_ARTICLE_METADATA = 'article_metadata';
const STORE_APP_STATE = 'app_state';

let dbInstance: IDBDatabase | null = null;
let dbPromise: Promise<IDBDatabase> | null = null;

// Caché en memoria para acceso síncrono rápido en UI
let inMemoryQueue: WmsOfflineTransaction[] = [];
let inMemoryDiscrepancies: WmsDiscrepancyRecord[] = [];
let queueListeners: ((count: number) => void)[] = [];
let discrepancyListeners: ((count: number) => void)[] = [];

/**
 * Inicializa y abre la base de datos IndexedDB wms_local_db
 */
export function openWmsDB(): Promise<IDBDatabase> {
  if (dbInstance) return Promise.resolve(dbInstance);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      console.warn('⚠️ [IndexedDB] No disponible en este entorno.');
      return reject(new Error('IndexedDB no soportado'));
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event: IDBVersionChangeEvent) => {
      const db = (event.target as IDBOpenDBRequest).result;

      // 1. offline_queue
      if (!db.objectStoreNames.contains(STORE_QUEUE)) {
        const store = db.createObjectStore(STORE_QUEUE, { keyPath: 'id' });
        store.createIndex('status', 'status', { unique: false });
        store.createIndex('clientTimestamp', 'clientTimestamp', { unique: false });
      }

      // 2. discrepancy_box
      if (!db.objectStoreNames.contains(STORE_DISCREPANCIES)) {
        const store = db.createObjectStore(STORE_DISCREPANCIES, { keyPath: 'id' });
        store.createIndex('status', 'status', { unique: false });
        store.createIndex('timestamp', 'timestamp', { unique: false });
        store.createIndex('cellId', 'cellId', { unique: false });
        store.createIndex('articleId', 'articleId', { unique: false });
      }

      // 3. cached_catalog
      if (!db.objectStoreNames.contains(STORE_CATALOG)) {
        const store = db.createObjectStore(STORE_CATALOG, { keyPath: 'id' });
        store.createIndex('description', 'description', { unique: false });
      }

      // 4. local_history
      if (!db.objectStoreNames.contains(STORE_HISTORY)) {
        const store = db.createObjectStore(STORE_HISTORY, { keyPath: 'id' });
        store.createIndex('timestamp', 'timestamp', { unique: false });
      }

      // 5. article_metadata (Fotos y metadatos sin límite de 5MB de localStorage)
      if (!db.objectStoreNames.contains(STORE_ARTICLE_METADATA)) {
        const store = db.createObjectStore(STORE_ARTICLE_METADATA, { keyPath: 'article_id' });
        store.createIndex('updated_at', 'updated_at', { unique: false });
      }

      // 6. app_state (Respaldo resiliente para layout y stores Zustand)
      if (!db.objectStoreNames.contains(STORE_APP_STATE)) {
        db.createObjectStore(STORE_APP_STATE, { keyPath: 'key' });
      }
    };

    request.onsuccess = (event: Event) => {
      dbInstance = (event.target as IDBOpenDBRequest).result;
      dbPromise = null;
      console.log('✅ [IndexedDB] Base de datos wms_local_db inicializada correctamente.');
      // Cargar caché en memoria e importar de localStorage si aplica
      loadInitialState().then(() => resolve(dbInstance!));
    };

    request.onerror = (event: Event) => {
      dbPromise = null;
      console.error('❌ [IndexedDB] Error al abrir base de datos:', (event.target as IDBOpenDBRequest).error);
      reject((event.target as IDBOpenDBRequest).error);
    };
  });

  return dbPromise;
}

/**
 * Carga el estado inicial de IndexedDB en memoria y migra datos legados de localStorage
 */
async function loadInitialState(): Promise<void> {
  try {
    // 1. Cargar cola pendiente
    const q = await idbGetAll<WmsOfflineTransaction>(STORE_QUEUE);
    inMemoryQueue = q.filter(t => t.status === 'PENDING' || t.status === 'FAILED_RETRY');

    // 2. Cargar discrepancias abiertas
    const d = await idbGetAll<WmsDiscrepancyRecord>(STORE_DISCREPANCIES);
    inMemoryDiscrepancies = d.filter(item => item.status === 'OPEN');

    // 3. Migración transparente de localStorage legado
    await migrateLegacyLocalStorage();

    // 4. Migración y salvaguarda de fotos/metadatos y estado layout desde localStorage a IndexedDB
    await migrateLocalStoragePhotosAndState();

    notifyQueueListeners();
    notifyDiscrepancyListeners();
  } catch (err) {
    console.warn('⚠️ [IndexedDB] Error cargando estado inicial:', err);
  }
}

/**
 * Migra cualquier transacción o historial previamente almacenado en localStorage
 */
async function migrateLegacyLocalStorage(): Promise<void> {
  try {
    const legacyQueueRaw = localStorage.getItem('wms_offline_tx_queue_v1');
    if (legacyQueueRaw) {
      const parsed = JSON.parse(legacyQueueRaw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        console.log(`📦 [IndexedDB] Migrando ${parsed.length} transacciones desde localStorage...`);
        for (const item of parsed) {
          const tx: WmsOfflineTransaction = {
            id: item.id || `migrated-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
            clientTimestamp: item.timestamp || new Date().toISOString(),
            terminalId: 'LEGACY_MIGRATION',
            userId: 'UNKNOWN',
            branchId: '',
            cellId: item.cellId,
            articleId: (item.articleId || '').trim().toUpperCase(),
            delta: Number(item.delta) || 0,
            transactionType: item.transactionType || 'AUDIT_ADJUST',
            notes: item.notes,
            status: 'PENDING',
            retryCount: item.retryCount || 0
          };
          await idbEnqueueTx(tx);
        }
        localStorage.removeItem('wms_offline_tx_queue_v1');
      }
    }

    const legacyHistoryRaw = localStorage.getItem('wms_local_tx_history_v1');
    if (legacyHistoryRaw) {
      const parsed = JSON.parse(legacyHistoryRaw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        for (const item of parsed) {
          await idbAddHistory(item);
        }
        localStorage.removeItem('wms_local_tx_history_v1');
      }
    }
  } catch (e) {
    console.warn('⚠️ [IndexedDB] Advertencia al migrar localStorage legado:', e);
  }
}

// ==============================================================================
// OPERACIONES SOBRE OFFLINE_QUEUE
// ==============================================================================

/**
 * Agrega o actualiza una transacción offline en IndexedDB
 */
export async function idbEnqueueTx(tx: WmsOfflineTransaction): Promise<void> {
  const db = await openWmsDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([STORE_QUEUE], 'readwrite');
    const store = transaction.objectStore(STORE_QUEUE);
    const request = store.put(tx);

    request.onsuccess = () => {
      // Actualizar caché en memoria
      const idx = inMemoryQueue.findIndex(t => t.id === tx.id);
      if (idx >= 0) {
        inMemoryQueue[idx] = tx;
      } else {
        inMemoryQueue.push(tx);
      }
      notifyQueueListeners();
      resolve();
    };

    request.onerror = () => reject(request.error);
  });
}

/**
 * Obtiene todas las transacciones pendientes en cola (FIFO)
 */
export async function idbGetPendingQueue(): Promise<WmsOfflineTransaction[]> {
  const db = await openWmsDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([STORE_QUEUE], 'readonly');
    const store = transaction.objectStore(STORE_QUEUE);
    const request = store.getAll();

    request.onsuccess = () => {
      const list: WmsOfflineTransaction[] = request.result || [];
      const pending = list
        .filter(t => t.status === 'PENDING' || t.status === 'FAILED_RETRY')
        .sort((a, b) => new Date(a.clientTimestamp).getTime() - new Date(b.clientTimestamp).getTime());
      inMemoryQueue = pending;
      notifyQueueListeners();
      resolve(pending);
    };

    request.onerror = () => reject(request.error);
  });
}

/**
 * Elimina una transacción de la cola (tras sincronización exitosa)
 */
export async function idbRemoveQueueTx(id: string): Promise<void> {
  const db = await openWmsDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([STORE_QUEUE], 'readwrite');
    const store = transaction.objectStore(STORE_QUEUE);
    const request = store.delete(id);

    request.onsuccess = () => {
      inMemoryQueue = inMemoryQueue.filter(t => t.id !== id);
      notifyQueueListeners();
      resolve();
    };

    request.onerror = () => reject(request.error);
  });
}

/**
 * Obtiene la cantidad de transacciones pendientes en memoria (síncrono para UI)
 */
export function getSyncPendingQueueCount(): number {
  return inMemoryQueue.length;
}

/**
 * Retorna copia de la cola en memoria síncronamente
 */
export function getSyncPendingQueue(): WmsOfflineTransaction[] {
  return [...inMemoryQueue];
}

// ==============================================================================
// OPERACIONES SOBRE DISCREPANCY_BOX (CERO DESCARTES SILENCIOSOS)
// ==============================================================================

/**
 * Registra una discrepancia física/lógica en la bandeja de auditoría
 */
export async function idbAddDiscrepancy(record: WmsDiscrepancyRecord): Promise<void> {
  const db = await openWmsDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([STORE_DISCREPANCIES], 'readwrite');
    const store = transaction.objectStore(STORE_DISCREPANCIES);
    const request = store.put(record);

    request.onsuccess = () => {
      const idx = inMemoryDiscrepancies.findIndex(d => d.id === record.id);
      if (idx >= 0) {
        inMemoryDiscrepancies[idx] = record;
      } else {
        inMemoryDiscrepancies.unshift(record);
      }
      notifyDiscrepancyListeners();
      resolve();
    };

    request.onerror = () => reject(request.error);
  });
}

/**
 * Obtiene las discrepancias registradas
 */
export async function idbGetDiscrepancies(filterStatus?: 'OPEN' | 'RESOLVED' | 'AUDITED'): Promise<WmsDiscrepancyRecord[]> {
  const db = await openWmsDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([STORE_DISCREPANCIES], 'readonly');
    const store = transaction.objectStore(STORE_DISCREPANCIES);
    const request = store.getAll();

    request.onsuccess = () => {
      let list: WmsDiscrepancyRecord[] = request.result || [];
      if (filterStatus) {
        list = list.filter(d => d.status === filterStatus);
      }
      list.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
      if (!filterStatus || filterStatus === 'OPEN') {
        inMemoryDiscrepancies = list.filter(d => d.status === 'OPEN');
        notifyDiscrepancyListeners();
      }
      resolve(list);
    };

    request.onerror = () => reject(request.error);
  });
}

/**
 * Resuelve una discrepancia con firma de auditoría
 */
export async function idbResolveDiscrepancy(
  id: string,
  resolution: {
    resolvedBy: string;
    notes: string;
    action: 'FORCE_STOCK_OVERRIDE' | 'ADJUST_TO_ZERO' | 'REJECT_MOVEMENT' | 'CYCLIC_COUNT_ORDERED';
  }
): Promise<void> {
  const db = await openWmsDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([STORE_DISCREPANCIES], 'readwrite');
    const store = transaction.objectStore(STORE_DISCREPANCIES);
    const getReq = store.get(id);

    getReq.onsuccess = () => {
      const record: WmsDiscrepancyRecord | undefined = getReq.result;
      if (!record) {
        return reject(new Error('Discrepancia no encontrada: ' + id));
      }

      record.status = resolution.action === 'CYCLIC_COUNT_ORDERED' ? 'AUDITED' : 'RESOLVED';
      record.resolvedBy = resolution.resolvedBy;
      record.resolutionNotes = resolution.notes;
      record.resolutionAction = resolution.action;
      record.resolvedAt = new Date().toISOString();

      const putReq = store.put(record);
      putReq.onsuccess = () => {
        inMemoryDiscrepancies = inMemoryDiscrepancies.filter(d => d.id !== id);
        notifyDiscrepancyListeners();
        resolve();
      };
      putReq.onerror = () => reject(putReq.error);
    };

    getReq.onerror = () => reject(getReq.error);
  });
}

/**
 * Conteo síncrono de discrepancias abiertas en memoria
 */
export function getSyncDiscrepancyCount(): number {
  return inMemoryDiscrepancies.length;
}

// ==============================================================================
// OPERACIONES SOBRE CACHED_CATALOG
// ==============================================================================

/**
 * Guarda un lote de artículos en la caché local IndexedDB
 */
export async function idbCacheCatalog(articles: Array<{ id: string; description?: string; category?: string; unit_cost?: number; status?: string }>): Promise<void> {
  if (!articles || articles.length === 0) return;
  const db = await openWmsDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([STORE_CATALOG], 'readwrite');
    const store = transaction.objectStore(STORE_CATALOG);
    const now = new Date().toISOString();

    for (const art of articles) {
      const item: CachedArticle = {
        id: art.id.trim().toUpperCase(),
        description: art.description || art.id,
        category: art.category,
        unit_cost: art.unit_cost,
        status: art.status || 'ACTIVE',
        cachedAt: now
      };
      store.put(item);
    }

    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
}

/**
 * Busca artículos en el catálogo local IndexedDB (búsqueda offline ultra-rápida)
 */
export async function idbSearchCatalog(query: string, limit = 50): Promise<CachedArticle[]> {
  const db = await openWmsDB();
  const q = query.trim().toUpperCase();
  if (!q) return [];

  return new Promise((resolve, reject) => {
    const transaction = db.transaction([STORE_CATALOG], 'readonly');
    const store = transaction.objectStore(STORE_CATALOG);
    const request = store.openCursor();
    const results: CachedArticle[] = [];

    request.onsuccess = (event: Event) => {
      const cursor = (event.target as IDBRequest<IDBCursorWithValue>).result;
      if (cursor && results.length < limit) {
        const item: CachedArticle = cursor.value;
        if (item.id.includes(q) || (item.description && item.description.toUpperCase().includes(q))) {
          results.push(item);
        }
        cursor.continue();
      } else {
        resolve(results);
      }
    };

    request.onerror = () => reject(request.error);
  });
}

// ==============================================================================
// OPERACIONES SOBRE LOCAL_HISTORY
// ==============================================================================

/**
 * Registra un movimiento en el historial local de la terminal
 */
export async function idbAddHistory(record: LocalTransactionRecord): Promise<void> {
  const db = await openWmsDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([STORE_HISTORY], 'readwrite');
    const store = transaction.objectStore(STORE_HISTORY);
    const request = store.put(record);

    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

/**
 * Obtiene los movimientos locales recientes
 */
export async function idbGetHistory(limit = 1000): Promise<LocalTransactionRecord[]> {
  const db = await openWmsDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([STORE_HISTORY], 'readonly');
    const store = transaction.objectStore(STORE_HISTORY);
    const index = store.index('timestamp');
    const request = index.openCursor(null, 'prev');
    const results: LocalTransactionRecord[] = [];

    request.onsuccess = (event: Event) => {
      const cursor = (event.target as IDBRequest<IDBCursorWithValue>).result;
      if (cursor && results.length < limit) {
        results.push(cursor.value);
        cursor.continue();
      } else {
        resolve(results);
      }
    };

    request.onerror = () => reject(request.error);
  });
}

// ==============================================================================
// OPERACIONES SOBRE ARTICLE_METADATA & FOTOS (SIN LÍMITE DE 5MB)
// ==============================================================================

/**
 * Guarda o actualiza metadatos y fotos de un artículo en IndexedDB
 */
export async function idbSaveArticleMetadata(metadata: ArticleMetadata): Promise<void> {
  const db = await openWmsDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([STORE_ARTICLE_METADATA], 'readwrite');
    const store = transaction.objectStore(STORE_ARTICLE_METADATA);
    const cleanItem = {
      ...metadata,
      article_id: metadata.article_id.trim().toUpperCase()
    };
    const req = store.put(cleanItem);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

/**
 * Obtiene los metadatos y fotos de un artículo desde IndexedDB
 */
export async function idbGetArticleMetadata(articleId: string): Promise<ArticleMetadata | null> {
  const cleanId = articleId.trim().toUpperCase();
  if (!cleanId) return null;
  const db = await openWmsDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([STORE_ARTICLE_METADATA], 'readonly');
    const store = transaction.objectStore(STORE_ARTICLE_METADATA);
    const req = store.get(cleanId);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

/**
 * Obtiene todos los metadatos y fotos almacenados en IndexedDB
 */
export async function idbGetAllArticleMetadata(): Promise<ArticleMetadata[]> {
  return idbGetAll<ArticleMetadata>(STORE_ARTICLE_METADATA);
}

/**
 * Elimina un registro de metadatos de IndexedDB
 */
export async function idbRemoveArticleMetadata(articleId: string): Promise<void> {
  const cleanId = articleId.trim().toUpperCase();
  if (!cleanId) return;
  const db = await openWmsDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([STORE_ARTICLE_METADATA], 'readwrite');
    const store = transaction.objectStore(STORE_ARTICLE_METADATA);
    const req = store.delete(cleanId);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

// ==============================================================================
// OPERACIONES SOBRE APP_STATE (RESPALDO RESILIENTE PARA ZUSTAND)
// ==============================================================================

export interface AppStateRecord {
  key: string;
  value: any;
  updatedAt: string;
}

/**
 * Guarda un fragmento del estado de la aplicación en IndexedDB
 */
export async function idbSaveAppState(key: string, value: any): Promise<void> {
  const db = await openWmsDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([STORE_APP_STATE], 'readwrite');
    const store = transaction.objectStore(STORE_APP_STATE);
    const record: AppStateRecord = {
      key,
      value,
      updatedAt: new Date().toISOString()
    };
    const req = store.put(record);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

/**
 * Obtiene un fragmento del estado guardado en IndexedDB
 */
export async function idbGetAppState<T = any>(key: string): Promise<T | null> {
  const db = await openWmsDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([STORE_APP_STATE], 'readonly');
    const store = transaction.objectStore(STORE_APP_STATE);
    const req = store.get(key);
    req.onsuccess = () => {
      if (req.result && req.result.value !== undefined) {
        resolve(req.result.value as T);
      } else {
        resolve(null);
      }
    };
    req.onerror = () => reject(req.error);
  });
}

/**
 * Elimina una clave de estado de IndexedDB
 */
export async function idbRemoveAppState(key: string): Promise<void> {
  const db = await openWmsDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([STORE_APP_STATE], 'readwrite');
    const store = transaction.objectStore(STORE_APP_STATE);
    const req = store.delete(key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

/**
 * Obtiene el historial completo de transacciones locales registradas en la terminal
 */
export async function idbGetAllHistory(): Promise<LocalTransactionRecord[]> {
  return idbGetAll<LocalTransactionRecord>(STORE_HISTORY);
}

/**
 * MIGRACIÓN DE EMERGENCIA & PREVENCIÓN DE CUOTA:
 * Migra fotos y metadatos (wms_art_meta_*) y estado de layout (wms-cad-storage)
 * desde localStorage hacia IndexedDB.
 * Libera de inmediato los 5MB de cuota de localStorage NUNCA eliminando un dato antes
 * de haber sido confirmado por completo en IndexedDB.
 */
export async function migrateLocalStoragePhotosAndState(): Promise<{
  migratedPhotosCount: number;
  freedBytesApprox: number;
  hasCadStorage: boolean;
}> {
  if (typeof window === 'undefined' || !window.localStorage) {
    return { migratedPhotosCount: 0, freedBytesApprox: 0, hasCadStorage: false };
  }

  let migratedPhotosCount = 0;
  let freedBytesApprox = 0;
  let hasCadStorage = false;

  try {
    const photoKeysToMigrate: string[] = [];

    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith('wms_art_meta_')) {
        photoKeysToMigrate.push(key);
      }
    }

    // 1. Migrar cada artículo con fotos a IndexedDB
    for (const key of photoKeysToMigrate) {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      try {
        const parsed = JSON.parse(raw);
        if (parsed && (parsed.article_id || parsed.id)) {
          const cleanId = (parsed.article_id || parsed.id).trim().toUpperCase();
          const cleanItem: ArticleMetadata = {
            ...parsed,
            article_id: cleanId,
            images: Array.isArray(parsed.images) ? parsed.images : []
          };
          // Guardar con seguridad en IndexedDB
          await idbSaveArticleMetadata(cleanItem);
          migratedPhotosCount++;
          freedBytesApprox += raw.length * 2;
          // Eliminar de localStorage SOLO después de confirmar éxito en IndexedDB
          localStorage.removeItem(key);
        }
      } catch (err) {
        console.warn(`[IndexedDB] Error migrando clave ${key}:`, err);
      }
    }

    // 2. Respaldar wms-cad-storage en IndexedDB para resiliencia total
    const cadRaw = localStorage.getItem('wms-cad-storage');
    if (cadRaw) {
      hasCadStorage = true;
      try {
        await idbSaveAppState('wms-cad-storage', cadRaw);
        console.log('✅ [IndexedDB] wms-cad-storage respaldado con éxito en IndexedDB.');
      } catch (cadErr) {
        console.warn('⚠️ [IndexedDB] Error respaldando wms-cad-storage en IndexedDB:', cadErr);
      }
    }

    if (migratedPhotosCount > 0) {
      console.log(`✅ [IndexedDB] Migración completada: ${migratedPhotosCount} artículos con fotos protegidos en IndexedDB. ~${Math.round(freedBytesApprox / 1024)} KB liberados en localStorage.`);
    }
  } catch (globalErr) {
    console.error('❌ [IndexedDB] Error en migrateLocalStoragePhotosAndState:', globalErr);
  }

  return { migratedPhotosCount, freedBytesApprox, hasCadStorage };
}

// ==============================================================================
// HELPERS GENÉRICOS & SUSCRIPCIONES
// ==============================================================================

async function idbGetAll<T>(storeName: string): Promise<T[]> {
  const db = await openWmsDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([storeName], 'readonly');
    const store = transaction.objectStore(storeName);
    const request = store.getAll();

    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () => reject(request.error);
  });
}

export function subscribeQueueCount(fn: (count: number) => void): () => void {
  queueListeners.push(fn);
  fn(inMemoryQueue.length);
  return () => {
    queueListeners = queueListeners.filter(l => l !== fn);
  };
}

export function subscribeDiscrepancyCount(fn: (count: number) => void): () => void {
  discrepancyListeners.push(fn);
  fn(inMemoryDiscrepancies.length);
  return () => {
    discrepancyListeners = discrepancyListeners.filter(l => l !== fn);
  };
}

function notifyQueueListeners() {
  const count = inMemoryQueue.length;
  queueListeners.forEach(l => {
    try { l(count); } catch (e) { console.error(e); }
  });
}

function notifyDiscrepancyListeners() {
  const count = inMemoryDiscrepancies.length;
  discrepancyListeners.forEach(l => {
    try { l(count); } catch (e) { console.error(e); }
  });
}

// Inicialización automática al cargar el módulo
if (typeof window !== 'undefined' && typeof indexedDB !== 'undefined') {
  openWmsDB().catch(e => console.warn('⚠️ [IndexedDB] Inicialización diferida:', e));
}
