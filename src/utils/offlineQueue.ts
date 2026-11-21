/**
 * offlineQueue.ts
 * Gestor de cola transaccional offline e integridad física para WMS Edison.
 * Utiliza IndexedDB (wms_local_db) como motor de persistencia principal, con soporte
 * de bandera de discrepancias físicas (cero descartes silenciosos de stock retirado en piso).
 */

import { supabase, isSupabaseCloud, getStoredAuthToken } from '../lib/supabase';
import {
  idbEnqueueTx,
  idbGetPendingQueue,
  idbRemoveQueueTx,
  idbAddDiscrepancy,
  idbGetDiscrepancies,
  idbResolveDiscrepancy,
  idbAddHistory,
  idbGetHistory,
  getSyncPendingQueueCount,
  getSyncPendingQueue,
  getSyncDiscrepancyCount,
  subscribeQueueCount,
  subscribeDiscrepancyCount,
  type WmsOfflineTransaction,
  type WmsDiscrepancyRecord,
  type LocalTransactionRecord as IDBLocalTransactionRecord
} from '../lib/idbStorage';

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
  status?: 'PENDING' | 'SYNCED' | 'DISCREPANCY' | 'FAILED_RETRY';
  rejectionReason?: string;
  branchId?: string;
  userId?: string;
  terminalId?: string;
}

export type { LocalTransactionRecord } from '../lib/idbStorage';

let isFlushing = false;
let terminalUuid: string = '';

function getTerminalId(): string {
  if (terminalUuid) return terminalUuid;
  let stored = localStorage.getItem('wms_terminal_id');
  if (!stored) {
    stored = 'term_' + Math.random().toString(36).substring(2, 9) + '_' + Date.now().toString(36);
    localStorage.setItem('wms_terminal_id', stored);
  }
  terminalUuid = stored;
  return terminalUuid;
}

/**
 * Comprobación activa de conectividad real (ping ligero)
 */
export async function checkRealConnectivity(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return false;
  }
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3000);
    const response = await fetch('/healthz', {
      method: 'HEAD',
      cache: 'no-store',
      signal: controller.signal
    });
    clearTimeout(timeout);
    return response.ok || response.status === 200 || response.status === 204;
  } catch {
    // Si falla /healthz, probar ping con Supabase REST
    try {
      if (!supabase) return false;
      const { error } = await supabase.from('branches').select('id').limit(1);
      return !error;
    } catch {
      return false;
    }
  }
}

/**
 * Obtiene las transacciones en cola pendientes de forma síncrona (desde caché en memoria sincronizada con IndexedDB)
 */
export function getPendingOfflineQueue(): OfflineTransaction[] {
  const list = getSyncPendingQueue();
  return list.map(t => ({
    id: t.id,
    cellId: t.cellId,
    articleId: t.articleId,
    delta: t.delta,
    transactionType: t.transactionType,
    reference: t.reference,
    notes: t.notes,
    timestamp: t.clientTimestamp,
    retryCount: t.retryCount,
    status: t.status,
    rejectionReason: t.rejectionReason,
    branchId: t.branchId,
    userId: t.userId,
    terminalId: t.terminalId
  }));
}

/**
 * Encola una transacción física cuando el dispositivo está offline o la red falla.
 * Persiste de inmediato en IndexedDB para soportar recargas y cierre de navegador.
 */
export function enqueueOfflineTransaction(
  cellId: string,
  articleId: string,
  delta: number,
  type = 'AUDIT_ADJUST',
  notes = 'Movimiento registrado en modo offline'
): OfflineTransaction {
  const normArt = articleId.trim().toUpperCase();
  const now = new Date().toISOString();
  const txId = `offline-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;

  const tx: WmsOfflineTransaction = {
    id: txId,
    clientTimestamp: now,
    terminalId: getTerminalId(),
    userId: 'CURRENT_USER',
    branchId: '',
    cellId,
    articleId: normArt,
    delta,
    transactionType: type,
    notes,
    status: 'PENDING',
    retryCount: 0
  };

  // Persistir asíncronamente en IndexedDB
  idbEnqueueTx(tx).catch(err => {
    console.error('❌ [OfflineQueue] Error persistiendo en IndexedDB:', err);
  });

  const returnedTx: OfflineTransaction = {
    id: tx.id,
    cellId: tx.cellId,
    articleId: tx.articleId,
    delta: tx.delta,
    transactionType: tx.transactionType,
    notes: tx.notes,
    timestamp: tx.clientTimestamp,
    retryCount: tx.retryCount,
    status: tx.status
  };

  console.log(`📦 [OfflineQueue] Transacción encolada en IndexedDB (${returnedTx.id}). Pendientes: ${getSyncPendingQueueCount()}`);
  return returnedTx;
}

/**
 * Elimina una transacción procesada de la cola
 */
export function removeOfflineTransaction(id: string): void {
  idbRemoveQueueTx(id).catch(err => {
    console.error('❌ [OfflineQueue] Error eliminando de IndexedDB:', err);
  });
}

/**
 * Procesa todas las transacciones encoladas enviándolas a PostgreSQL vía adjust_inventory_atomic
 * PROTOCOLO CERO DESCARTES SILENCIOSOS: Si backend rechaza por regla de negocio,
 * se mueve automáticamente a la Bandeja de Discrepancias para auditoría física.
 */
export async function flushOfflineQueue(
  onItemSynced?: (tx: OfflineTransaction, newQty: number) => void
): Promise<{ processed: number; errors: number }> {
  if (isFlushing) {
    return { processed: 0, errors: 0 };
  }

  if (!isSupabaseCloud && !getStoredAuthToken()) {
    return { processed: 0, errors: 0 };
  }

  const queue = await idbGetPendingQueue();
  if (queue.length === 0) {
    return { processed: 0, errors: 0 };
  }

  const isConnected = await checkRealConnectivity();
  if (!isConnected || !supabase) {
    console.log('⚡ [OfflineQueue] Verificación de red fallida o cliente DB no listo.');
    return { processed: 0, errors: 0 };
  }

  isFlushing = true;
  console.log(`⚡ [OfflineQueue] Iniciando sincronización de ${queue.length} transacciones pendientes desde IndexedDB...`);

  let processed = 0;
  let errors = 0;

  for (const tx of queue) {
    try {
      const { data, error } = await supabase.rpc('adjust_inventory_atomic', {
        p_cell_id: tx.cellId,
        p_article_id: tx.articleId,
        p_delta: tx.delta,
        p_transaction_type: tx.transactionType,
        p_reference: `OFFLINE-SYNC (${tx.id})`,
        p_notes: `${tx.notes || ''} [Registrado localmente: ${tx.clientTimestamp} | Term: ${tx.terminalId}]`,
      });

      if (error) {
        console.error(`❌ [OfflineQueue] Error al sincronizar tx ${tx.id}:`, error.message);

        const msg = (error.message || '').toLowerCase();
        const isAuthErr = error.code === 'PGRST301' ||
                          error.code === '401' ||
                          msg.includes('jwt') ||
                          msg.includes('unauthorized') ||
                          msg.includes('permission denied');

        if (isAuthErr) {
          console.warn('🔒 [OfflineQueue] Sesión JWT requerida o expirada; reteniendo cola local sin descartar movimientos.');
          break;
        }

        const isNetworkErr = msg.includes('fetch') ||
                             msg.includes('network') ||
                             msg.includes('failed to fetch') ||
                             !navigator.onLine;

        if (isNetworkErr) {
          tx.retryCount += 1;
          tx.status = 'FAILED_RETRY';
          await idbEnqueueTx(tx);
          console.warn(`⚡ [OfflineQueue] Red inestable. Pausando vaciado de cola (tx ${tx.id} reintentos: ${tx.retryCount}).`);
          break; // Pausar ciclo si falló la conexión
        } else {
          // ==============================================================================
          // PROTOCOLO ANTI-PÉRDIDA: NINGÚN MOVIMIENTO FÍSICO SE DESCARTA EN EL VACÍO
          // ==============================================================================
          errors += 1;
          console.warn(`🚨 [OfflineQueue] Movimiento físico rechazado por backend en tx ${tx.id}. TRASLADANDO A BANDEJA DE DISCREPANCIAS.`);

          const discrepancy: WmsDiscrepancyRecord = {
            id: `disc-${tx.id}`,
            transactionId: tx.id,
            timestamp: new Date().toISOString(),
            cellId: tx.cellId,
            articleId: tx.articleId,
            delta: tx.delta,
            transactionType: tx.transactionType,
            rejectionReason: error.message,
            status: 'OPEN',
            branchId: tx.branchId,
            userId: tx.userId
          };

          // 1. Guardar en IndexedDB local
          await idbAddDiscrepancy(discrepancy);

          // 2. Notificar / persistir en PostgreSQL para los supervisores
          try {
            await supabase.from('inventory_discrepancies').insert({
              transaction_id: tx.id,
              cell_id: tx.cellId,
              article_id: tx.articleId,
              attempted_delta: tx.delta,
              transaction_type: tx.transactionType,
              rejection_reason: error.message,
              status: 'OPEN',
              branch_id: tx.branchId || null
            });
          } catch (dErr) {
            console.warn('⚠️ [OfflineQueue] No se pudo persistir discrepancia en PostgreSQL, retenida localmente:', dErr);
          }

          // 3. Eliminar de cola activa para no reintentar infinitamente
          await idbRemoveQueueTx(tx.id);
        }
      } else {
        processed += 1;
        await idbRemoveQueueTx(tx.id);

        const legacyFormat: OfflineTransaction = {
          id: tx.id,
          cellId: tx.cellId,
          articleId: tx.articleId,
          delta: tx.delta,
          transactionType: tx.transactionType,
          notes: tx.notes,
          timestamp: tx.clientTimestamp,
          retryCount: tx.retryCount,
          status: 'SYNCED'
        };

        if (data && typeof data.new_quantity === 'number' && onItemSynced) {
          onItemSynced(legacyFormat, data.new_quantity);
        }
      }
    } catch (e: any) {
      console.error(`❌ [OfflineQueue] Excepción en tx ${tx.id}:`, e);
      tx.retryCount += 1;
      tx.status = 'FAILED_RETRY';
      await idbEnqueueTx(tx);
      break;
    }
  }

  isFlushing = false;
  const remainingCount = getSyncPendingQueueCount();
  console.log(`✔ [OfflineQueue] Sincronización finalizada. Procesadas: ${processed}, Errores: ${errors}, Restantes: ${remainingCount}`);
  return { processed, errors };
}

/**
 * Suscribe un callback a cambios en la cola offline y auto-conecta eventos de conectividad
 */
export function initOfflineQueueManager(
  onQueueUpdate?: (count: number) => void,
  onItemSynced?: (tx: OfflineTransaction, newQty: number) => void
): () => void {
  const unsubscribeIDB = subscribeQueueCount((count) => {
    if (onQueueUpdate) onQueueUpdate(count);
  });

  const handleOnline = async () => {
    console.log('🌐 [OfflineQueue] Conexión de red detectada. Validando latencia y vaciando cola...');
    const hasNet = await checkRealConnectivity();
    if (hasNet) {
      flushOfflineQueue(onItemSynced);
    }
  };

  window.addEventListener('online', handleOnline);

  // Intentar sincronizar al inicio con comprobación activa
  checkRealConnectivity().then(connected => {
    if (connected) {
      setTimeout(() => flushOfflineQueue(onItemSynced), 1500);
    }
  });

  return () => {
    unsubscribeIDB();
    window.removeEventListener('online', handleOnline);
  };
}

// ==============================================================================
// BANDEJA DE DISCREPANCIAS FÍSICAS (AUDITORÍA & SUPERVISIÓN)
// ==============================================================================

export { getSyncDiscrepancyCount, subscribeDiscrepancyCount };

/**
 * Obtiene las discrepancias activas (desde IndexedDB y/o PostgreSQL)
 */
export async function fetchDiscrepancies(filterStatus?: 'OPEN' | 'RESOLVED' | 'AUDITED'): Promise<WmsDiscrepancyRecord[]> {
  const localList = await idbGetDiscrepancies(filterStatus);

  if (supabase) {
    try {
      let query = supabase
        .from('inventory_discrepancies')
        .select('*')
        .order('created_at', { ascending: false });

      if (filterStatus) {
        query = query.eq('status', filterStatus);
      }

      const { data, error } = await query.limit(100);
      if (!error && data && data.length > 0) {
        // Mapear registros de PostgreSQL
        const cloudList: WmsDiscrepancyRecord[] = data.map((d: any) => ({
          id: d.id,
          transactionId: d.transaction_id || d.id,
          timestamp: d.created_at,
          cellId: d.cell_id,
          articleId: d.article_id,
          delta: Number(d.attempted_delta),
          transactionType: d.transaction_type,
          rejectionReason: d.rejection_reason,
          status: d.status,
          branchId: d.branch_id,
          userId: d.user_id,
          resolvedBy: d.resolved_by,
          resolutionNotes: d.resolution_notes,
          resolvedAt: d.resolved_at,
          resolutionAction: d.resolution_action
        }));

        // Combinar deduplicando por id
        const map = new Map<string, WmsDiscrepancyRecord>();
        cloudList.forEach(item => map.set(item.id, item));
        localList.forEach(item => {
          if (!map.has(item.id)) map.set(item.id, item);
        });
        return Array.from(map.values()).sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
      }
    } catch (e) {
      console.warn('⚠️ [fetchDiscrepancies] Fallback a IndexedDB local:', e);
    }
  }

  return localList;
}

/**
 * Resuelve una discrepancia mediante RPC atómico en PostgreSQL o localmente en IndexedDB
 */
export async function resolveDiscrepancyRecord(
  discrepancyId: string,
  action: 'FORCE_STOCK_OVERRIDE' | 'ADJUST_TO_ZERO' | 'REJECT_MOVEMENT' | 'CYCLIC_COUNT_ORDERED',
  notes: string,
  resolvedBy = 'SUPERVISOR'
): Promise<{ success: boolean; error?: string }> {
  try {
    // 1. Actualizar IndexedDB
    await idbResolveDiscrepancy(discrepancyId, {
      resolvedBy,
      notes,
      action
    });

    // 2. Si hay conexión y supabase listo, ejecutar RPC resolve_discrepancy
    if (supabase) {
      const { error } = await supabase.rpc('resolve_discrepancy', {
        p_discrepancy_id: discrepancyId,
        p_action: action,
        p_notes: notes
      });

      if (error) {
        console.warn('⚠️ [resolveDiscrepancyRecord] Error en RPC backend:', error.message);
        return { success: false, error: error.message };
      }
      return { success: true };
    }

    return { success: true };
  } catch (err: any) {
    console.error('❌ [resolveDiscrepancyRecord] Excepción resolviendo discrepancia:', err);
    return { success: false, error: err.message };
  }
}

// ==============================================================================
// HISTORIAL LOCAL & KARDEX
// ==============================================================================

const LOCAL_TX_HISTORY_KEY = 'wms_local_tx_history_v1';

export function getLocalTransactionHistory(): IDBLocalTransactionRecord[] {
  try {
    const raw = localStorage.getItem(LOCAL_TX_HISTORY_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function recordLocalTransaction(tx: Partial<IDBLocalTransactionRecord>): void {
  const newRecord: IDBLocalTransactionRecord = {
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

  // Guardar en IndexedDB
  idbAddHistory(newRecord).catch(() => {});

  // Conservar copia ligera en localStorage como fallback
  try {
    const history = getLocalTransactionHistory();
    history.unshift(newRecord);
    if (history.length > 300) history.length = 300;
    localStorage.setItem(LOCAL_TX_HISTORY_KEY, JSON.stringify(history));
  } catch { /* ignore */ }
}

export async function syncTransactionRecord(tx: Partial<IDBLocalTransactionRecord>): Promise<void> {
  recordLocalTransaction(tx);
  if (!supabase) return;

  const newRecord: IDBLocalTransactionRecord = {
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
    const { error: insErr } = await supabase.from('inventory_transactions').insert({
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

    if (insErr) {
      console.warn('⚡ [syncTransactionRecord] Error insertando en inventory_transactions:', insErr.message);
    }
  } catch (err) {
    console.warn('⚡ [syncTransactionRecord] Error sincronizando transacción a DB:', err);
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

export async function syncBatchTransactions(txs: Partial<IDBLocalTransactionRecord>[]): Promise<void> {
  if (!txs || txs.length === 0) return;

  for (const t of txs) {
    recordLocalTransaction(t);
  }

  if (!supabase) return;

  const formattedTxs: IDBLocalTransactionRecord[] = txs.map(t => ({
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

    const BATCH = 500;
    for (let i = 0; i < formattedTxs.length; i += BATCH) {
      const chunk = formattedTxs.slice(i, i + BATCH);
      await supabase.from('inventory_transactions').insert(chunk.map(t => ({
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
    console.warn('⚡ [syncBatchTransactions] Error sincronizando lote a la base de datos:', err);
  }
}

export async function fetchCloudTransactions(): Promise<IDBLocalTransactionRecord[]> {
  if (!supabase) {
    const local = await idbGetHistory(2000);
    return local.length > 0 ? local : getLocalTransactionHistory();
  }

  try {
    const { data, error } = await supabase
      .from('inventory_transactions')
      .select('*')
      .order('timestamp', { ascending: false })
      .limit(2000);

    if (!error && data && data.length > 0) {
      return data;
    }
  } catch (err) {
    console.warn('⚡ [fetchCloudTransactions] Fallback a bitácora local:', err);
  }

  const local = await idbGetHistory(2000);
  return local.length > 0 ? local : getLocalTransactionHistory();
}

export function extractFolioFromReference(ref?: string | null, notes?: string | null): string {
  const str = `${ref || ''} ${notes || ''}`;
  if (!str.trim()) return '';
  const matchHash = str.match(/#([a-zA-Z0-9_\-\/]+)/);
  if (matchHash) return matchHash[1].trim().toUpperCase();
  const matchFolio = str.match(/(?:folio|docto|doc|factura|remision)[\s:]+([a-zA-Z0-9_\-\/]+)/i);
  if (matchFolio) return matchFolio[1].trim().toUpperCase();
  return '';
}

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
      } else {
        const { data } = await supabase
          .from('layout_state')
          .select('state')
          .eq('id', 'kardex-transactions')
          .single();

        if (data?.state?.transactions && Array.isArray(data.state.transactions)) {
          const txs: IDBLocalTransactionRecord[] = data.state.transactions;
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

  const localHistory = await idbGetHistory(500);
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

export async function syncUpsertArticlesBatch(
  articles: { id: string; description?: string; category?: string; provider?: string; status?: string }[]
): Promise<void> {
  if (!supabase || isSupabaseCloud) return;
  const BATCH_SIZE = 500;
  for (let i = 0; i < articles.length; i += BATCH_SIZE) {
    const chunkMap = new Map<string, any>();
    for (const a of articles.slice(i, i + BATCH_SIZE)) {
      const cleanId = a.id.trim().toUpperCase();
      chunkMap.set(cleanId, {
        id: cleanId,
        description: a.description || a.id,
        category: a.category || null,
        provider: a.provider || null,
        status: a.status || 'ACTIVE',
        updated_at: new Date().toISOString()
      });
    }
    const chunk = Array.from(chunkMap.values());
    try {
      await supabase.from('articles').upsert(chunk, { onConflict: 'id' });
    } catch (err) {
      console.warn('⚡ [syncUpsertArticlesBatch] Advertencia upsert articles:', err);
    }
  }
}
