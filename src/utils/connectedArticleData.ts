import type { Branch, CellItem, Article, InventoryRecord, RequisitionRecord, InternalMovementRecord } from '../types';
import { getEffectiveStock } from './inventoryCalculations';

export interface ArticlePhysicalLocation {
  branchId: string;
  branchName: string;
  roomId: string;
  roomName: string;
  level: number;
  areaId?: string;
  areaName?: string;
  rackId: string;
  rackName: string;
  row: number;
  col: number;
  quantity: number;
  cellBarcode?: string;
  cellNotes?: string;
  itemNotes?: string;
}

/**
 * Escanea toda la estructura jerárquica de la empresa (Sucursales -> Naves/Cuartos -> Áreas -> Racks -> Celdas)
 * y devuelve todas las posiciones físicas exactas donde se encuentra almacenado un artículo.
 */
export function getArticlePhysicalLocations(
  articleId: string,
  branches: Branch[]
): ArticlePhysicalLocation[] {
  if (!articleId || !Array.isArray(branches)) return [];
  const cleanSku = articleId.trim().toUpperCase();
  const locations: ArticlePhysicalLocation[] = [];

  branches.forEach(branch => {
    (branch.rooms || []).forEach(room => {
      const level = room.level || 0;

      // 1. Racks directos en el cuarto/nave
      (room.racks || []).forEach(rack => {
        (rack.cells || []).forEach(cell => {
          checkCellForArticle(cell, rack, room, branch, undefined, level, cleanSku, locations);
        });
      });

      // 2. Racks dentro de áreas específicas
      (room.areas || []).forEach(area => {
        (area.racks || []).forEach(rack => {
          (rack.cells || []).forEach(cell => {
            checkCellForArticle(cell, rack, room, branch, area, level, cleanSku, locations);
          });
        });
      });
    });
  });

  return locations;
}

function checkCellForArticle(
  cell: any,
  rack: any,
  room: any,
  branch: any,
  area: any,
  level: number,
  cleanSku: string,
  locations: ArticlePhysicalLocation[]
) {
  if (!cell) return;
  const barcode = cell.barcode_location || `LOC-${branch.id}-${rack.name}-R${cell.row + 1}-C${cell.col + 1}`;

  // Caso A: Celdas con múltiples subdivisiones (items)
  if (Array.isArray(cell.items) && cell.items.length > 0) {
    cell.items.forEach((item: CellItem) => {
      if (item && item.articleId && item.articleId.trim().toUpperCase() === cleanSku) {
        locations.push({
          branchId: branch.id,
          branchName: branch.name,
          roomId: room.id,
          roomName: room.name,
          level,
          areaId: area?.id,
          areaName: area?.name,
          rackId: rack.id,
          rackName: rack.name,
          row: cell.row,
          col: cell.col,
          quantity: item.quantity || 0,
          cellBarcode: barcode,
          cellNotes: cell.notes,
          itemNotes: item.notes
        });
      }
    });
    return;
  }

  // Caso B: Celda de artículo simple
  if (cell.articleId && cell.articleId.trim().toUpperCase() === cleanSku) {
    locations.push({
      branchId: branch.id,
      branchName: branch.name,
      roomId: room.id,
      roomName: room.name,
      level,
      areaId: area?.id,
      areaName: area?.name,
      rackId: rack.id,
      rackName: rack.name,
      row: cell.row,
      col: cell.col,
      quantity: cell.quantity || 0,
      cellBarcode: barcode,
      cellNotes: cell.notes
    });
  }
}

/**
 * Calcula métricas globales de conectividad entre el catálogo maestro y la infraestructura física CAD.
 */
export function computeWarehouseCADConnectivity(
  articlesCount: number,
  branches: Branch[]
): {
  totalRacks: number;
  totalCells: number;
  occupiedCells: number;
  emptyCells: number;
  occupancyPercent: number;
  uniqueArticlesInRacks: number;
  articlesWithoutLocation: number;
  totalPhysicalPiecesInRacks: number;
} {
  let totalRacks = 0;
  let totalCells = 0;
  let occupiedCells = 0;
  let totalPhysicalPiecesInRacks = 0;
  const uniqueArticles = new Set<string>();

  branches.forEach(branch => {
    (branch.rooms || []).forEach(room => {
      const processRack = (rack: any) => {
        totalRacks++;
        (rack.cells || []).forEach((cell: any) => {
          totalCells++;
          let hasItems = false;
          let cellPieces = 0;

          if (Array.isArray(cell.items) && cell.items.length > 0) {
            cell.items.forEach((i: any) => {
              if (i.articleId) {
                uniqueArticles.add(i.articleId.trim().toUpperCase());
                hasItems = true;
                cellPieces += (i.quantity || 0);
              }
            });
          } else if (cell.articleId) {
            uniqueArticles.add(cell.articleId.trim().toUpperCase());
            hasItems = true;
            cellPieces += (cell.quantity || 0);
          }

          if (hasItems && cellPieces > 0) {
            occupiedCells++;
            totalPhysicalPiecesInRacks += cellPieces;
          }
        });
      };

      (room.racks || []).forEach(processRack);
      (room.areas || []).forEach(area => (area.racks || []).forEach(processRack));
    });
  });

  const emptyCells = Math.max(0, totalCells - occupiedCells);
  const occupancyPercent = totalCells > 0 ? Number(((occupiedCells / totalCells) * 100).toFixed(1)) : 0;
  const articlesWithoutLocation = Math.max(0, articlesCount - uniqueArticles.size);

  return {
    totalRacks,
    totalCells,
    occupiedCells,
    emptyCells,
    occupancyPercent,
    uniqueArticlesInRacks: uniqueArticles.size,
    articlesWithoutLocation,
    totalPhysicalPiecesInRacks
  };
}

export interface CrossSystemAlert {
  id: string;
  type: 'BACKORDER_CRITICAL' | 'DISCONTINUED_IN_RACK' | 'NO_COST_IN_RACK' | 'REORDER_NO_LOCATION' | 'UNMATCHED_INTERNAL';
  severity: 'HIGH' | 'MEDIUM' | 'INFO';
  title: string;
  description: string;
  articleId: string;
  metricLabel: string;
  actionLabel: string;
}

/**
 * Cruza los 5 documentos/módulos operativos para encontrar incongruencias y oportunidades:
 * 1. Backorders con peligro de quiebre de stock (Requisiciones x Inventario)
 * 2. Artículos descontinuados en anaqueles físicos (CAD x Catálogo ERP)
 * 3. Artículos en racks sin costo asignado (CAD x Costos)
 * 4. Artículos Clase A/B en reorden sin celda física asignada (Ingeniería ABC x CAD)
 * 5. Salidas a taller/fabricación no conciliadas (Movimientos Internos x Kardex)
 */
export function computeCrossSystemAlerts(
  articles: Article[],
  branches: Branch[],
  records: InventoryRecord[],
  requisitions: RequisitionRecord[],
  internalMovements: InternalMovementRecord[]
): CrossSystemAlert[] {
  const alerts: CrossSystemAlert[] = [];
  const processedSkus = new Set<string>();

  // Mapas para búsquedas O(1)
  const articleMap = new Map<string, Article>();
  (articles || []).forEach(a => {
    if (a?.id) articleMap.set(a.id.trim().toUpperCase(), a);
  });

  const recordMap = new Map<string, InventoryRecord>();
  (records || []).forEach(r => {
    if (r?.id) recordMap.set(r.id.trim().toUpperCase(), r);
  });

  // Conjunto de artículos presentes en racks físicos
  const physicalSkuSet = new Map<string, number>();
  (branches || []).forEach(branch => {
    (branch.rooms || []).forEach(room => {
      const inspectRack = (rack: any) => {
        (rack.cells || []).forEach((c: any) => {
          if (Array.isArray(c.items)) {
            c.items.forEach((item: any) => {
              if (item?.articleId) {
                const sku = item.articleId.trim().toUpperCase();
                physicalSkuSet.set(sku, (physicalSkuSet.get(sku) || 0) + (item.quantity || 0));
              }
            });
          } else if (c.articleId) {
            const sku = c.articleId.trim().toUpperCase();
            physicalSkuSet.set(sku, (physicalSkuSet.get(sku) || 0) + (c.quantity || 0));
          }
        });
      };
      (room.racks || []).forEach(inspectRack);
      (room.areas || []).forEach(a => (a.racks || []).forEach(inspectRack));
    });
  });

  // 1. BACKORDER CRÍTICO: Requisición con backorder y stock por debajo del ROP
  (requisitions || []).forEach(req => {
    if (!req.articleId || req.backorderQty <= 0) return;
    const sku = req.articleId.trim().toUpperCase();
    if (processedSkus.has(`bo_${sku}`)) return;

    const rec = recordMap.get(sku);
    const art = articleMap.get(sku);
    const currentStock = rec?.physicalStock ?? (art?.stock?.['EXISTENCIA'] ?? 0);
    const rop = rec?.reorderPoint ?? 0;

    if (currentStock <= rop && rop > 0) {
      processedSkus.add(`bo_${sku}`);
      alerts.push({
        id: `alert-bo-${sku}`,
        type: 'BACKORDER_CRITICAL',
        severity: 'HIGH',
        title: `Backorder Crítico en SKU ${sku}`,
        description: `El proveedor adeuda ${req.backorderQty} pzas (Folio ${req.folio}) y el stock actual (${currentStock} pzas) está por debajo del Punto de Reorden (${rop} pzas).`,
        articleId: sku,
        metricLabel: `${req.backorderQty} pzas debidas`,
        actionLabel: 'Ver Ficha 360°'
      });
    }
  });

  // 2. DESCONTINUADOS EN RACK FÍSICO: Artículos ocupando celdas con estatus '@', '*', '{', 'T'
  physicalSkuSet.forEach((qty, sku) => {
    if (processedSkus.has(`disc_${sku}`)) return;
    const art = articleMap.get(sku);
    const code = art?.codeStatus;
    if (code === '@' || code === '*' || code === '{' || code === 'T') {
      processedSkus.add(`disc_${sku}`);
      alerts.push({
        id: `alert-disc-${sku}`,
        type: 'DISCONTINUED_IN_RACK',
        severity: 'MEDIUM',
        title: `Artículo [${code}] en Anaquel Físico`,
        description: `El SKU ${sku} tiene ${qty} piezas en celdas CAD, pero en el ERP está catalogado como "${code === '@' ? 'Sin Existencia' : code === '*' ? 'Descatalogado' : code === '{' ? 'Descontinuado' : 'Título'}".`,
        articleId: sku,
        metricLabel: `${qty} pzas ocupadas`,
        actionLabel: 'Reubicar en CAD'
      });
    }
  });

  // 3. COSTO $0.00 EN RACKS FÍSICOS: Artículos con existencias físicas sin costo de reposición
  physicalSkuSet.forEach((qty, sku) => {
    if (processedSkus.has(`nocost_${sku}`)) return;
    const rec = recordMap.get(sku);
    const art = articleMap.get(sku);
    const cost = rec?.unitCost ?? (art?.prices?.a ? Math.round(art.prices.a * 0.6) : 0);
    if (cost <= 0) {
      processedSkus.add(`nocost_${sku}`);
      alerts.push({
        id: `alert-cost-${sku}`,
        type: 'NO_COST_IN_RACK',
        severity: 'MEDIUM',
        title: `Costo $0.00 en SKU ${sku}`,
        description: `Tiene ${qty} pzas físicas en bodega, pero no cuenta con costo registrado para cálculo de valorización y reorden.`,
        articleId: sku,
        metricLabel: 'Costo $0.00',
        actionLabel: 'Calibrar Costo'
      });
    }
  });

  // 4. REORDEN SIN CELDA EN BODEGA: Artículos Clase A/B con necesidad de compra pero sin ubicación en plano
  (records || []).forEach(rec => {
    if (!rec?.id) return;
    const sku = rec.id.trim().toUpperCase();
    if (processedSkus.has(`norec_${sku}`)) return;
    const currentStock = getEffectiveStock(rec);
    if ((rec.abcCategory === 'A' || rec.abcCategory === 'B') && currentStock <= (rec.reorderPoint || 0) && (rec.reorderPoint || 0) > 0) {
      if (!physicalSkuSet.has(sku)) {
        processedSkus.add(`norec_${sku}`);
        alerts.push({
          id: `alert-nloc-${sku}`,
          type: 'REORDER_NO_LOCATION',
          severity: 'HIGH',
          title: `Clase ${rec.abcCategory} en Reorden Sin Celda Asignada`,
          description: `El artículo ${sku} (${rec.description || 'Sin desc'}) requiere reabastecimiento urgente pero aún no tiene una celda CAD asignada en el plano.`,
          articleId: sku,
          metricLabel: `Demanda: ${rec.avgDailyDemand || 1} pz/d`,
          actionLabel: 'Asignar a Rack'
        });
      }
    }
  });

  // 5. MOVIMIENTOS INTERNOS DE TALLER NO CONCILIADOS
  (internalMovements || []).forEach(mov => {
    if (!mov.articleId || mov.reconciliationStatus === 'MATCHED_IN_KARDEX') return;
    const sku = mov.articleId.trim().toUpperCase();
    if (processedSkus.has(`unmatch_${sku}`)) return;
    if (mov.cantidad >= 5) {
      processedSkus.add(`unmatch_${sku}`);
      alerts.push({
        id: `alert-int-${sku}`,
        type: 'UNMATCHED_INTERNAL',
        severity: 'INFO',
        title: `Salida Taller no registrada en Kardex`,
        description: `Referencia ${mov.referencia} (${mov.documento}): ${mov.cantidad} piezas de ${sku} enviadas a taller/fabricación sin contraparte en Kardex.`,
        articleId: sku,
        metricLabel: `${mov.cantidad} pzas a taller`,
        actionLabel: 'Auditar Movimiento'
      });
    }
  });

  return alerts.slice(0, 15); // Devolver las 15 alertas cruzadas más representativas
}

