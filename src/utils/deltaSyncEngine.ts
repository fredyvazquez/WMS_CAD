/**
 * Motor de Sincronización por Deltas (Piso Físico Calibrado)
 * 
 * Permite que los movimientos del ERP (Facturas de venta y Compras de proveedor)
 * actualicen el stock teórico contable y al mismo tiempo descuenten o sumen al stock
 * físico real contado en los racks, preservando la verdad física sin importar que el
 * ERP tenga saldos negativos históricos heredados.
 * 
 * Ejemplo real:
 * - Saldo Teórico ERP: -17 pzas
 * - Saldo Físico Contado: 3 pzas
 * 
 * - Si se emite una Factura (-1 pza):
 *   * Teórico ERP pasa de -17 a -18
 *   * Físico Racks pasa de 3 a 2
 *   * Discrepancia histórica se mantiene en +20 (3 - (-17) = 2 - (-18) = +20)
 * 
 * - Si entra una Compra (+5 pzas):
 *   * Teórico ERP pasa de -17 a -12
 *   * Físico Racks pasa de 3 a 8
 *   * Discrepancia histórica se mantiene en +20 (8 - (-12) = +20)
 */

import { useStore } from '../store/useStore';
import { recordLocalTransaction } from './offlineQueue';

export interface DeltaMovementRecord {
  id: string;
  timestamp: string;
  sku: string;
  type: 'INVOICE' | 'PURCHASE' | 'TRANSFER' | 'ADJUSTMENT';
  deltaQty: number; // Negativo para salidas, positivo para entradas
  theoreticalBefore: number;
  theoreticalAfter: number;
  physicalBefore: number;
  physicalAfter: number;
  discrepancyBefore: number;
  discrepancyAfter: number;
  referenceDoc?: string; // Folio de Factura, Pedido u Orden de Compra
  branchName: string;
  notes?: string;
}

const STORAGE_KEY_DELTA_LOG = 'wms_delta_sync_history_v1';

export function getStoredDeltaLogs(): DeltaMovementRecord[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_DELTA_LOG);
    if (raw) return JSON.parse(raw);
  } catch (err) {
    console.warn('Error leyendo bitácora de deltas:', err);
  }
  return [];
}

export function saveStoredDeltaLogs(logs: DeltaMovementRecord[]): void {
  try {
    // Mantener hasta los últimos 500 movimientos para auditoría
    const trimmed = logs.slice(0, 500);
    localStorage.setItem(STORAGE_KEY_DELTA_LOG, JSON.stringify(trimmed));
  } catch (err) {
    console.warn('Error guardando bitácora de deltas:', err);
  }
}

/**
 * Aplica un movimiento de delta (venta, compra, salida, entrada)
 * afectando tanto al saldo teórico como a las celdas físicas del rack.
 */
export async function applyDeltaMovement(params: {
  sku: string;
  delta: number; // Ej: -1 para venta, +5 para compra
  type: 'INVOICE' | 'PURCHASE' | 'TRANSFER' | 'ADJUSTMENT';
  referenceDoc?: string;
  branchName?: string;
  notes?: string;
}): Promise<{
  success: boolean;
  theoreticalBefore: number;
  theoreticalAfter: number;
  physicalBefore: number;
  physicalAfter: number;
  record: DeltaMovementRecord;
}> {
  const store = useStore.getState();
  const branchName = params.branchName || 'CELAYA';
  const sku = params.sku.trim().toUpperCase();

  // 1. Obtener artículo y stock teórico actual
  const article = store.articles.find(a => a.id.trim().toUpperCase() === sku);
  const theoreticalBefore = Number(article?.stock?.[branchName] || 0);
  const theoreticalAfter = theoreticalBefore + params.delta;

  // 2. Calcular stock físico actual en las celdas de los racks
  let physicalBefore = 0;
  const targetCells: {
    rackId: string;
    row: number;
    col: number;
    currentQty: number;
    isMultiItem: boolean;
  }[] = [];

  for (const b of store.branches) {
    for (const r of b.rooms) {
      for (const a of r.areas) {
        for (const rack of a.racks) {
          for (const cell of rack.cells) {
            if (cell.articleId && cell.articleId.trim().toUpperCase() === sku) {
              const qty = Number(cell.quantity) || 0;
              physicalBefore += qty;
              targetCells.push({
                rackId: rack.id,
                row: cell.row,
                col: cell.col,
                currentQty: qty,
                isMultiItem: false
              });
            } else if (cell.items && cell.items.length > 0) {
              const item = cell.items.find(i => i.articleId.trim().toUpperCase() === sku);
              if (item) {
                const qty = Number(item.quantity) || 0;
                physicalBefore += qty;
                targetCells.push({
                  rackId: rack.id,
                  row: cell.row,
                  col: cell.col,
                  currentQty: qty,
                  isMultiItem: true
                });
              }
            }
          }
        }
      }
    }
  }

  // 3. Aplicar el delta a las celdas físicas
  let physicalAfter = physicalBefore + params.delta;

  if (targetCells.length > 0) {
    if (params.delta < 0) {
      // Salida / Factura: descontar de las celdas existentes
      let toDeduct = Math.abs(params.delta);
      for (const cell of targetCells) {
        if (toDeduct <= 0) break;
        const deductFromThisCell = Math.min(cell.currentQty, toDeduct);
        const newCellQty = cell.currentQty - deductFromThisCell;
        toDeduct -= deductFromThisCell;

        if (cell.isMultiItem) {
          store.updateCellItemQuantity(cell.rackId, cell.row, cell.col, sku, -deductFromThisCell);
        } else {
          store.assignArticleToCell(cell.rackId, cell.row, cell.col, newCellQty > 0 ? sku : null, newCellQty);
        }
      }
    } else if (params.delta > 0) {
      // Entrada / Compra: sumar a la primera celda disponible donde ya existe
      const primaryCell = targetCells[0];
      const newCellQty = primaryCell.currentQty + params.delta;
      if (primaryCell.isMultiItem) {
        store.updateCellItemQuantity(primaryCell.rackId, primaryCell.row, primaryCell.col, sku, params.delta);
      } else {
        store.assignArticleToCell(primaryCell.rackId, primaryCell.row, primaryCell.col, sku, newCellQty);
      }
    }
  } else {
    // Si no tiene celda física asignada aún, el stock físico se mantiene en 0 o lo que estuviese
    physicalAfter = Math.max(0, physicalBefore + params.delta);
  }

  // 4. Actualizar el saldo teórico en el catálogo de artículos
  if (article) {
    const updatedStock = {
      ...(article.stock || {}),
      [branchName]: theoreticalAfter,
      EXISTENCIA: (Number(article.stock?.['EXISTENCIA'] || 0)) + params.delta
    };
    store.updateArticleStock(sku, updatedStock.EXISTENCIA, branchName);
  }

  // 5. Registrar bitácora de transacción auditable
  const discrepancyBefore = physicalBefore - theoreticalBefore;
  const discrepancyAfter = physicalAfter - theoreticalAfter;

  const record: DeltaMovementRecord = {
    id: `delta_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString(),
    sku,
    type: params.type,
    deltaQty: params.delta,
    theoreticalBefore,
    theoreticalAfter,
    physicalBefore,
    physicalAfter,
    discrepancyBefore,
    discrepancyAfter,
    referenceDoc: params.referenceDoc || (params.delta < 0 ? 'FAC-AUTO' : 'OC-AUTO'),
    branchName,
    notes: params.notes || `Sincronización por Delta (${params.delta > 0 ? `+${params.delta}` : params.delta})`
  };

  // Guardar en almacenamiento local
  const currentLogs = getStoredDeltaLogs();
  saveStoredDeltaLogs([record, ...currentLogs]);

  // Registrar en la cola de transacciones locales para persistencia en base de datos
  try {
    recordLocalTransaction({
      article_id: sku,
      delta: params.delta,
      balance_after: physicalAfter,
      transaction_type: params.delta > 0 ? 'PURCHASE_RECEIPT' : 'SALE_INVOICE',
      reference: record.referenceDoc,
      notes: params.notes || `Delta ERP: ${record.referenceDoc}`,
      cell_id: targetCells[0] ? `${targetCells[0].rackId}_${targetCells[0].row}_${targetCells[0].col}` : undefined
    });
  } catch (err) {
    console.warn('Advertencia registrando transacción offline:', err);
  }

  return {
    success: true,
    theoreticalBefore,
    theoreticalAfter,
    physicalBefore,
    physicalAfter,
    record
  };
}
