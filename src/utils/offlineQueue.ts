/**
 * offlineQueue.ts
 * Gestor de cola transaccional offline para WMS Edison.
 * Permite a los operadores en piso de almacén registrar movimientos (escaneo, ajustes, entradas, salidas)
 * en zonas sin cobertura Wi-Fi y sincronizarlos atómicamente al recuperar conectividad.
 */

import { supabase, isSupabaseCloud } from '../lib/supabase';

export interface OfflineTransaction {
  id: string;
  cellId: string;
  articleId: string;
  delta: number;
  transactionType: string;
  reference?: string;
  notes?: string;
  timestamp: string;
  retryCount: number;
}

const STORAGE_KEY = 'wms_offline_tx_queue_v1';
let queueListeners: ((count: number) => void)[] = [];
let isFlushing = false;

/**
 * Obtiene las transacciones en cola desde localStorage con validación de integridad
 */
export function getPendingOfflineQueue(): OfflineTransaction[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    console.error('Error leyendo cola offline:', err);
    return [];
  }
}

/**
 * Guarda la cola en almacenamiento local y notifica a los suscriptores
 */
function saveQueue(queue: OfflineTransaction[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(queue));
    notifyQueueChange(queue.length);
  } catch (err) {
    console.error('Error guardando cola offline:', err);
  }
}

/**
 * Encola una transacción cuando el dispositivo está offline o la red falla
 */
export function enqueueOfflineTransaction(
  cellId: string,
  articleId: string,
  delta: number,
  type = 'AUDIT_ADJUST',
  notes = 'Movimiento registrado en modo offline'
): OfflineTransaction {
  const queue = getPendingOfflineQueue();

  const newTx: OfflineTransaction = {
    id: `offline-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`,
    cellId,
    articleId: articleId.trim().toUpperCase(),
    delta,
    transactionType: type,
    notes,
    timestamp: new Date().toISOString(),
    retryCount: 0,
  };

  queue.push(newTx);
  saveQueue(queue);

  console.log(`📦 [OfflineQueue] Transacción encolada localmente (${newTx.id}). Pendientes: ${queue.length}`);
  return newTx;
}

/**
 * Elimina una transacción procesada de la cola
 */
export function removeOfflineTransaction(id: string): void {
  const queue = getPendingOfflineQueue().filter(tx => tx.id !== id);
  saveQueue(queue);
}

/**
 * Procesa todas las transacciones encoladas enviándolas a PostgreSQL vía RPC
 */
export async function flushOfflineQueue(
  onItemSynced?: (tx: OfflineTransaction, newQty: number) => void
): Promise<{ processed: number; errors: number }> {
  if (isFlushing) {
    return { processed: 0, errors: 0 };
  }

  const queue = getPendingOfflineQueue();
  if (queue.length === 0) {
    return { processed: 0, errors: 0 };
  }

  if (!navigator.onLine || !supabase) {
    console.log('⚡ [OfflineQueue] Dispositivo sin conexión o cliente de base de datos no listo.');
    return { processed: 0, errors: 0 };
  }

  isFlushing = true;
  console.log(`⚡ [OfflineQueue] Iniciando sincronización de ${queue.length} transacciones pendientes...`);

  let processed = 0;
  let errors = 0;
  const remainingQueue: OfflineTransaction[] = [];

  for (const tx of queue) {
    try {
      const { data, error } = await supabase.rpc('adjust_inventory_atomic', {
        p_cell_id: tx.cellId,
        p_article_id: tx.articleId,
        p_delta: tx.delta,
        p_transaction_type: tx.transactionType,
        p_reference: `OFFLINE-SYNC (${tx.id})`,
        p_notes: `${tx.notes || ''} [Registrado localmente: ${tx.timestamp}]`,
      });

      if (error) {
        console.error(`❌ [OfflineQueue] Error al sincronizar tx ${tx.id}:`, error.message);
        // Si es un error de conectividad de red, conservamos en cola para el próximo reintento
        if (error.message.includes('fetch') || error.message.includes('network') || !navigator.onLine) {
          tx.retryCount += 1;
          remainingQueue.push(tx);
          break; // Pausar ciclo si se cayó de nuevo la red
        } else {
          // Error de validación de negocio (ej. saldo negativo o permisos)
          errors += 1;
          console.warn(`⚠ [OfflineQueue] Descartando tx con error de negocio irreversible: ${tx.id}`);
        }
      } else {
        processed += 1;
        if (data && typeof data.new_quantity === 'number' && onItemSynced) {
          onItemSynced(tx, data.new_quantity);
        }
      }
    } catch (e: any) {
      console.error(`❌ [OfflineQueue] Excepción en tx ${tx.id}:`, e);
      tx.retryCount += 1;
      remainingQueue.push(tx);
      break;
    }
  }

  saveQueue(remainingQueue);
  isFlushing = false;

  console.log(`✔ [OfflineQueue] Sincronización completada. Procesadas: ${processed}, Errores: ${errors}, Restantes: ${remainingQueue.length}`);
  return { processed, errors };
}

/**
 * Notifica a los componentes visuales el cambio en la cantidad de transacciones en cola
 */
function notifyQueueChange(count: number): void {
  queueListeners.forEach(listener => {
    try {
      listener(count);
    } catch (err) {
      console.error('Error en listener de cola offline:', err);
    }
  });
}

/**
 * Suscribe un callback a cambios en la cola offline y auto-conecta eventos de conectividad
 */
export function initOfflineQueueManager(
  onQueueUpdate?: (count: number) => void,
  onItemSynced?: (tx: OfflineTransaction, newQty: number) => void
): () => void {
  if (onQueueUpdate) {
    queueListeners.push(onQueueUpdate);
    onQueueUpdate(getPendingOfflineQueue().length);
  }

  const handleOnline = () => {
    console.log('🌐 [OfflineQueue] Conexión a internet reanudada. Vaciando cola...');
    flushOfflineQueue(onItemSynced);
  };

  window.addEventListener('online', handleOnline);

  // Intentar sincronizar al inicio si ya hay conexión
  if (navigator.onLine) {
    setTimeout(() => flushOfflineQueue(onItemSynced), 2000);
  }

  return () => {
    if (onQueueUpdate) {
      queueListeners = queueListeners.filter(l => l !== onQueueUpdate);
    }
    window.removeEventListener('online', handleOnline);
  };
}

const LOCAL_TX_HISTORY_KEY = 'wms_local_tx_history_v1';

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

/**
 * Obtiene el historial local de transacciones registrado en esta terminal
 */
export function getLocalTransactionHistory(): LocalTransactionRecord[] {
  try {
    const raw = localStorage.getItem(LOCAL_TX_HISTORY_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

/**
 * Registra un movimiento en el historial local de la terminal
 */
export function recordLocalTransaction(tx: Partial<LocalTransactionRecord>): void {
  try {
    const history = getLocalTransactionHistory();
    const newRecord: LocalTransactionRecord = {
      id: tx.id || `loc-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      timestamp: tx.timestamp || new Date().toISOString(),
      branch_id: tx.branch_id || null,
      cell_id: tx.cell_id || null,
      article_id: (tx.article_id || '').trim().toUpperCase(),
      delta: tx.delta || 0,
      balance_after: tx.balance_after || 0,
      transaction_type: tx.transaction_type || 'MANUAL_EDIT',
      reference: tx.reference || 'TERMINAL-MOV',
      notes: tx.notes || 'Registrado en terminal',
      user_id: tx.user_id || null,
    };
    history.unshift(newRecord);
    // Limitar a los 500 movimientos más recientes en memoria local
    if (history.length > 500) history.length = 500;
    localStorage.setItem(LOCAL_TX_HISTORY_KEY, JSON.stringify(history));
  } catch (err) {
    console.error('Error guardando en historial local:', err);
  }
}

/**
 * Registra y sincroniza transacciones en la nube (respetando si es Supabase Cloud o Postgres relacional)
 */
export async function syncTransactionRecord(tx: Partial<LocalTransactionRecord>): Promise<void> {
  // 1. Siempre guardar en bitácora local inmediatamente
  recordLocalTransaction(tx);

  if (!supabase) return;

  const newRecord: LocalTransactionRecord = {
    id: tx.id || `tx-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
    timestamp: tx.timestamp || new Date().toISOString(),
    branch_id: tx.branch_id || null,
    cell_id: tx.cell_id || null,
    article_id: (tx.article_id || '').trim().toUpperCase(),
    delta: tx.delta || 0,
    balance_after: tx.balance_after || 0,
    transaction_type: sanitizeTransactionType(tx.transaction_type, tx.delta),
    reference: tx.reference || 'TERMINAL-MOV',
    notes: tx.notes || 'Registrado en terminal',
    user_id: tx.user_id || null,
  };

  try {
    if (isSupabaseCloud) {
      // En Supabase Cloud almacenamos el historial en layout_state (id: 'kardex-transactions')
      const { data } = await supabase
        .from('layout_state')
        .select('state')
        .eq('id', 'kardex-transactions')
        .single();

      let currentTxs: LocalTransactionRecord[] = [];
      if (data && data.state && Array.isArray(data.state.transactions)) {
        currentTxs = data.state.transactions;
      }
      currentTxs.unshift(newRecord);
      if (currentTxs.length > 1000) currentTxs.length = 1000;

      await supabase.from('layout_state').upsert({
        id: 'kardex-transactions',
        state: { transactions: currentTxs, updated_at: new Date().toISOString() }
      });
    } else {
      // Backend relacional local
      await supabase.from('inventory_transactions').insert({
        timestamp: newRecord.timestamp,
        branch_id: newRecord.branch_id,
        article_id: newRecord.article_id,
        cell_id: newRecord.cell_id,
        delta: newRecord.delta,
        balance_after: newRecord.balance_after,
        transaction_type: newRecord.transaction_type,
        reference: newRecord.reference,
        notes: newRecord.notes
      });
    }
  } catch (err) {
    console.warn('⚡ [syncTransactionRecord] Error sincronizando transacción a la nube:', err);
  }
}

const VALID_TX_TYPES = new Set(['INPUT', 'OUTPUT', 'TRANSFER', 'AUDIT_ADJUST', 'SCAN_PICK', 'SCAN_STORE', 'SCAN_IN', 'SCAN_OUT', 'INITIAL_IMPORT', 'MANUAL_EDIT']);
export const sanitizeTransactionType = (t?: string, delta: number = 0): string => {
  const upper = String(t || '').trim().toUpperCase();
  if (VALID_TX_TYPES.has(upper)) return upper;
  if (upper.includes('TRANSF') || upper.includes('TRASPASO')) return 'TRANSFER';
  if (upper.includes('COMPRA') || upper.includes('ENTRADA') || delta > 0) return 'INPUT';
  if (upper.includes('VENTA') || upper.includes('SALIDA') || delta < 0) return 'OUTPUT';
  return 'AUDIT_ADJUST';
};

/**
 * Registra un lote de transacciones en la nube (ej. importación de kardex)
 */
export async function syncBatchTransactions(txs: Partial<LocalTransactionRecord>[]): Promise<void> {
  if (!txs || txs.length === 0) return;

  // Registrar localmente
  for (const t of txs) {
    recordLocalTransaction(t);
  }

  if (!supabase) return;

  const formattedTxs: LocalTransactionRecord[] = txs.map(t => ({
    id: t.id || `tx-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
    timestamp: t.timestamp || new Date().toISOString(),
    branch_id: t.branch_id || null,
    cell_id: t.cell_id || null,
    article_id: (t.article_id || '').trim().toUpperCase(),
    delta: t.delta || 0,
    balance_after: t.balance_after || 0,
    transaction_type: sanitizeTransactionType(t.transaction_type, t.delta),
    reference: t.reference || 'KARDEX_IMPORT',
    notes: t.notes || 'Importación Kardex',
    user_id: t.user_id || null,
  }));

  try {
    if (isSupabaseCloud) {
      const { data } = await supabase
        .from('layout_state')
        .select('state')
        .eq('id', 'kardex-transactions')
        .single();

      let currentTxs: LocalTransactionRecord[] = [];
      if (data && data.state && Array.isArray(data.state.transactions)) {
        currentTxs = data.state.transactions;
      }
      currentTxs = [...formattedTxs, ...currentTxs];
      if (currentTxs.length > 2000) currentTxs.length = 2000;

      await supabase.from('layout_state').upsert({
        id: 'kardex-transactions',
        state: { transactions: currentTxs, updated_at: new Date().toISOString() }
      });
    } else {
      // Registrar artículos nuevos para prevenir error de foreign key
      const uniqueArticles = Array.from(new Set(formattedTxs.map(t => t.article_id).filter(Boolean)));
      if (uniqueArticles.length > 0) {
        try {
          await supabase.from('articles').upsert(
            uniqueArticles.map(id => ({ id, description: id, unit_cost: 0, status: 'ACTIVE' })),
            { onConflict: 'id', ignoreDuplicates: true }
          );
        } catch (artErr) {
          console.warn('⚡ [syncBatchTransactions] Advertencia upsert articles:', artErr);
        }
      }

      await supabase.from('inventory_transactions').insert(formattedTxs.map(t => ({
        timestamp: t.timestamp,
        branch_id: t.branch_id,
        article_id: t.article_id,
        cell_id: t.cell_id,
        delta: t.delta,
        balance_after: t.balance_after,
        transaction_type: t.transaction_type,
        reference: t.reference,
        notes: t.notes
      })));
    }
  } catch (err) {
    console.warn('⚡ [syncBatchTransactions] Error sincronizando lote a la nube:', err);
  }
}

/**
 * Obtiene las transacciones en la nube (o fallback local)
 */
export async function fetchCloudTransactions(): Promise<LocalTransactionRecord[]> {
  if (!supabase) return getLocalTransactionHistory();

  try {
    if (isSupabaseCloud) {
      const { data, error } = await supabase
        .from('layout_state')
        .select('state')
        .eq('id', 'kardex-transactions')
        .single();

      if (!error && data && data.state && Array.isArray(data.state.transactions)) {
        return data.state.transactions;
      }
    } else {
      const { data, error } = await supabase
        .from('inventory_transactions')
        .select('*')
        .order('timestamp', { ascending: false })
        .limit(1000);

      if (!error && data) {
        return data;
      }
    }
  } catch (err) {
    console.warn('⚡ [fetchCloudTransactions] Fallback a bitácora local:', err);
  }

  return getLocalTransactionHistory();
}

/**
 * Extrae el folio limpio de un texto de referencia o notas
 */
export function extractFolioFromReference(ref?: string | null, notes?: string | null): string {
  const str = `${ref || ''} ${notes || ''}`;
  if (!str.trim()) return '';
  const matchHash = str.match(/#([a-zA-Z0-9_\-\/]+)/);
  if (matchHash) return matchHash[1].trim().toUpperCase();
  const matchFolio = str.match(/(?:folio|docto|doc|factura|remision)[\s:]+([a-zA-Z0-9_\-\/]+)/i);
  if (matchFolio) return matchFolio[1].trim().toUpperCase();
  return '';
}

/**
 * Consulta exhaustiva de transacciones existentes para auditoría y deduplicación por Folio y Fecha.
 * Permite filtrar opcionalmente a partir de minDate (con holgura de 7 días) o traer el historial completo.
 */
export async function fetchExistingTransactionsForAudit(minDate?: string): Promise<{
  latestTimestamp: string | null;
  totalCount: number;
  existingSignatures: Set<string>;
  existingFolios: Set<string>;
}> {
  const existingSignatures = new Set<string>();
  const existingFolios = new Set<string>();
  let latestTimestamp: string | null = null;
  let totalCount = 0;

  if (supabase) {
    try {
      if (!isSupabaseCloud) {
        // Direct PostgreSQL
        const { data: latestData } = await supabase
          .from('inventory_transactions')
          .select('timestamp')
          .order('timestamp', { ascending: false })
          .limit(1);

        if (latestData && latestData.length > 0 && latestData[0].timestamp) {
          latestTimestamp = latestData[0].timestamp;
        }

        const { count } = await supabase
          .from('inventory_transactions')
          .select('*', { count: 'exact', head: true });

        totalCount = count || 0;

        let query = supabase
          .from('inventory_transactions')
          .select('timestamp, branch_id, article_id, delta, balance_after, reference, notes')
          .order('timestamp', { ascending: false });

        if (minDate) {
          const d = new Date(minDate);
          if (!isNaN(d.getTime())) {
            d.setDate(d.getDate() - 7);
            query = query.gte('timestamp', d.toISOString());
          } else {
            query = query.limit(50000);
          }
        } else {
          query = query.limit(50000);
        }

        const { data: txs } = await query;

        if (txs) {
          for (const t of txs) {
            const dateOnly = String(t.timestamp).slice(0, 10);
            const bId = (t.branch_id || '').toLowerCase();
            const artId = (t.article_id || '').toUpperCase();
            const deltaStr = Number(t.delta || 0).toFixed(2);
            const balStr = Number(t.balance_after || 0).toFixed(2);

            // 1. Firma estándar sin folio
            const baseSig = [dateOnly, bId, artId, deltaStr, balStr].join('|');
            existingSignatures.add(baseSig);

            // 2. Extraer folio si viene en referencia o notas
            const folio = extractFolioFromReference(t.reference, t.notes);
            if (folio) {
              existingFolios.add(`${bId}|${artId}|${folio}`);
              existingFolios.add(`${artId}|${folio}`);
              existingSignatures.add([dateOnly, bId, artId, folio, deltaStr, balStr].join('|'));
            }
          }
        }
      } else {
        // Cloud Supabase
        const { data } = await supabase
          .from('layout_state')
          .select('state')
          .eq('id', 'kardex-transactions')
          .single();

        if (data?.state?.transactions && Array.isArray(data.state.transactions)) {
          const txs: LocalTransactionRecord[] = data.state.transactions;
          totalCount = txs.length;
          for (const t of txs) {
            if (t.timestamp) {
              if (!latestTimestamp || new Date(t.timestamp) > new Date(latestTimestamp)) {
                latestTimestamp = t.timestamp;
              }
              const dateOnly = t.timestamp.slice(0, 10);
              const bId = (t.branch_id || '').toLowerCase();
              const artId = (t.article_id || '').toUpperCase();
              const deltaStr = Number(t.delta || 0).toFixed(2);
              const balStr = Number(t.balance_after || 0).toFixed(2);

              const baseSig = [dateOnly, bId, artId, deltaStr, balStr].join('|');
              existingSignatures.add(baseSig);

              const folio = extractFolioFromReference(t.reference, t.notes);
              if (folio) {
                existingFolios.add(`${bId}|${artId}|${folio}`);
                existingFolios.add(`${artId}|${folio}`);
                existingSignatures.add([dateOnly, bId, artId, folio, deltaStr, balStr].join('|'));
              }
            }
          }
        }
      }
    } catch (err) {
      console.warn('⚡ Error obteniendo transacciones para auditoría:', err);
    }
  }

  // Complementar con cola local
  const localHistory = getLocalTransactionHistory();
  if (localHistory.length > 0) {
    if (totalCount === 0) totalCount = localHistory.length;
    for (const t of localHistory) {
      if (t.timestamp) {
        if (!latestTimestamp || new Date(t.timestamp) > new Date(latestTimestamp)) {
          latestTimestamp = t.timestamp;
        }
        const dateOnly = t.timestamp.slice(0, 10);
        const bId = (t.branch_id || '').toLowerCase();
        const artId = (t.article_id || '').toUpperCase();
        const deltaStr = Number(t.delta || 0).toFixed(2);
        const balStr = Number(t.balance_after || 0).toFixed(2);

        existingSignatures.add([dateOnly, bId, artId, deltaStr, balStr].join('|'));
        const folio = extractFolioFromReference(t.reference, t.notes);
        if (folio) {
          existingFolios.add(`${bId}|${artId}|${folio}`);
          existingFolios.add(`${artId}|${folio}`);
          existingSignatures.add([dateOnly, bId, artId, folio, deltaStr, balStr].join('|'));
        }
      }
    }
  }

  return { latestTimestamp, totalCount, existingSignatures, existingFolios };
}

/**
 * Consulta la información del último movimiento registrado en el sistema
 * y recopila firmas de transacciones recientes para evitar duplicados en cargas recurrentes.
 */
export async function fetchLatestTransactionInfo(): Promise<{
  latestTimestamp: string | null;
  totalCount: number;
  recentSignatures: Set<string>;
  recentFolios: Set<string>;
}> {
  const audit = await fetchExistingTransactionsForAudit();
  return {
    latestTimestamp: audit.latestTimestamp,
    totalCount: audit.totalCount,
    recentSignatures: audit.existingSignatures,
    recentFolios: audit.existingFolios
  };
}

/**
 * Actualiza o inserta artículos en la tabla relacional articles de PostgreSQL
 * en lotes protegidos para garantizar integridad referencial con el Kardex.
 */
export async function syncUpsertArticlesBatch(
  articles: { id: string; description?: string; category?: string; provider?: string; status?: string }[]
): Promise<void> {
  if (!supabase || isSupabaseCloud) return;
  const BATCH_SIZE = 500;
  for (let i = 0; i < articles.length; i += BATCH_SIZE) {
    const chunk = articles.slice(i, i + BATCH_SIZE).map(a => ({
      id: a.id.trim().toUpperCase(),
      description: a.description || a.id,
      category: a.category || null,
      provider: a.provider || null,
      status: a.status || 'ACTIVE',
      updated_at: new Date().toISOString()
    }));
    try {
      await supabase.from('articles').upsert(chunk, { onConflict: 'id' });
    } catch (err) {
      console.warn('⚡ [syncUpsertArticlesBatch] Advertencia upsert articles:', err);
    }
  }
}

