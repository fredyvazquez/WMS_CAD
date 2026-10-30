/**
 * pickingOptimizer.ts
 * Algoritmo de optimización de rutas de recolección (Picking) para WMS Edison.
 * Utiliza las coordenadas 2D reales del plano CAD para calcular la ruta de recolección más corta,
 * minimizando el recorrido a pie de los operadores en los pasillos de bodega mediante
 * la heurística Nearest Neighbor + 2-Opt TSP (Traveling Salesperson Problem).
 */

import type { Branch, Article } from '../types';

export interface PickItemRequest {
  articleId: string;
  quantityRequired: number;
}

export interface PickStop {
  stopNumber: number;
  articleId: string;
  articleDescription: string;
  rackId: string;
  rackName: string;
  roomName: string;
  areaName?: string;
  cellId: string;
  cellBarcode: string;
  row: number;
  col: number;
  quantityToPick: number;
  availableStock: number;
  x: number; // Coordenada X absoluta en plano CAD (cm)
  y: number; // Coordenada Y absoluta en plano CAD (cm)
  distanceFromPrevMeters: number;
  picked: boolean;
}

export interface OptimizedPickingRoute {
  branchId: string;
  branchName: string;
  stops: PickStop[];
  unresolvedItems: { articleId: string; requestedQty: number; reason: string }[];
  totalDistanceMeters: number;
  unoptimizedDistanceMeters: number;
  distanceSavedPercent: number;
  totalItemsCount: number;
}

interface CellMatch {
  cellId: string;
  cellBarcode: string;
  rackId: string;
  rackName: string;
  roomName: string;
  areaName?: string;
  row: number;
  col: number;
  availableQty: number;
  absX: number;
  absY: number;
}

/**
 * Calcula la distancia Manhattan en metros entre dos puntos del CAD (en cm)
 * En pasillos de almacén ortogonales, la distancia Manhattan (|dx| + |dy|)
 * modela con alta fidelidad el recorrido a pie real del operador.
 */
export function calculateDistanceMeters(
  p1: { x: number; y: number },
  p2: { x: number; y: number }
): number {
  const dx = Math.abs(p1.x - p2.x);
  const dy = Math.abs(p1.y - p2.y);
  // 100 cm = 1 metro
  return Math.round(((dx + dy) / 100) * 10) / 10;
}

/**
 * Escanea toda la sucursal y extrae las ubicaciones y coordenadas absolutas de un artículo
 */
export function findArticleLocationsInBranch(
  branch: Branch,
  targetArticleId: string
): CellMatch[] {
  const cleanTarget = targetArticleId.trim().toUpperCase();
  const matches: CellMatch[] = [];

  for (const room of branch.rooms || []) {
    const roomX = room.x || 0;
    const roomY = room.y || 0;

    // Racks directos de la habitación
    for (const rack of room.racks || []) {
      const rackCenterX = roomX + (rack.x || 0) + (rack.width || 100) / 2;
      const rackCenterY = roomY + (rack.y || 0) + (rack.depth || 60) / 2;

      for (const cell of rack.cells || []) {
        let cellQty = 0;
        let isPresent = false;

        if (cell.items && cell.items.length > 0) {
          const item = cell.items.find(i => i.articleId.trim().toUpperCase() === cleanTarget);
          if (item) {
            isPresent = true;
            cellQty = item.quantity;
          }
        } else if (cell.articleId && cell.articleId.trim().toUpperCase() === cleanTarget) {
          isPresent = true;
          cellQty = cell.quantity || 0;
        }

        if (isPresent && cellQty > 0) {
          const barcode = (cell as any).barcode_location || `LOC-${branch.id}-${rack.name}-R${cell.row}-C${cell.col}`;
          matches.push({
            cellId: cell.id || `${rack.id}-r${cell.row}-c${cell.col}`,
            cellBarcode: barcode,
            rackId: rack.id,
            rackName: rack.name,
            roomName: room.name,
            row: cell.row,
            col: cell.col,
            availableQty: cellQty,
            absX: rackCenterX,
            absY: rackCenterY,
          });
        }
      }
    }

    // Racks dentro de áreas/zonas
    for (const area of room.areas || []) {
      const areaX = roomX + (area.x || 0);
      const areaY = roomY + (area.y || 0);

      for (const rack of area.racks || []) {
        const rackCenterX = areaX + (rack.x || 0) + (rack.width || 100) / 2;
        const rackCenterY = areaY + (rack.y || 0) + (rack.depth || 60) / 2;

        for (const cell of rack.cells || []) {
          let cellQty = 0;
          let isPresent = false;

          if (cell.items && cell.items.length > 0) {
            const item = cell.items.find(i => i.articleId.trim().toUpperCase() === cleanTarget);
            if (item) {
              isPresent = true;
              cellQty = item.quantity;
            }
          } else if (cell.articleId && cell.articleId.trim().toUpperCase() === cleanTarget) {
            isPresent = true;
            cellQty = cell.quantity || 0;
          }

          if (isPresent && cellQty > 0) {
            const barcode = (cell as any).barcode_location || `LOC-${branch.id}-${rack.name}-R${cell.row}-C${cell.col}`;
            matches.push({
              cellId: cell.id || `${rack.id}-r${cell.row}-c${cell.col}`,
              cellBarcode: barcode,
              rackId: rack.id,
              rackName: rack.name,
              roomName: room.name,
              areaName: area.name,
              row: cell.row,
              col: cell.col,
              availableQty: cellQty,
              absX: rackCenterX,
              absY: rackCenterY,
            });
          }
        }
      }
    }
  }

  return matches;
}

/**
 * Optimiza el recorrido del operario usando Nearest Neighbor + 2-Opt local search
 */
export function buildOptimizedPickingRoute(
  branch: Branch,
  itemsToPick: PickItemRequest[],
  articles: Article[],
  startPoint = { x: 50, y: 50 } // Entrada típica de almacén
): OptimizedPickingRoute {
  const articlesMap = new Map<string, Article>();
  for (const a of articles) {
    if (a && a.id) articlesMap.set(a.id.trim().toUpperCase(), a);
  }

  const rawStops: Omit<PickStop, 'stopNumber' | 'distanceFromPrevMeters'>[] = [];
  const unresolvedItems: { articleId: string; requestedQty: number; reason: string }[] = [];

  // 1. Resolver celda y existencias para cada artículo solicitado
  for (const req of itemsToPick) {
    const cleanId = req.articleId.trim().toUpperCase();
    if (!cleanId) continue;

    const locations = findArticleLocationsInBranch(branch, cleanId);
    const artData = articlesMap.get(cleanId);
    const desc = artData?.description || 'Artículo sin descripción';

    if (locations.length === 0) {
      unresolvedItems.push({
        articleId: cleanId,
        requestedQty: req.quantityRequired,
        reason: 'Sin existencias ubicadas en celdas de esta sucursal'
      });
      continue;
    }

    // Tomar de la celda con más stock o cubrir la cantidad requerida
    let needed = req.quantityRequired;
    for (const loc of locations) {
      if (needed <= 0) break;
      const pickQty = Math.min(needed, loc.availableQty);
      needed -= pickQty;

      rawStops.push({
        articleId: cleanId,
        articleDescription: desc,
        rackId: loc.rackId,
        rackName: loc.rackName,
        roomName: loc.roomName,
        areaName: loc.areaName,
        cellId: loc.cellId,
        cellBarcode: loc.cellBarcode,
        row: loc.row,
        col: loc.col,
        quantityToPick: pickQty,
        availableStock: loc.availableQty,
        x: loc.absX,
        y: loc.absY,
        picked: false,
      });
    }

    if (needed > 0) {
      unresolvedItems.push({
        articleId: cleanId,
        requestedQty: needed,
        reason: `Stock insuficiente en celdas (faltaron ${needed} unidades)`
      });
    }
  }

  if (rawStops.length === 0) {
    return {
      branchId: branch.id,
      branchName: branch.name,
      stops: [],
      unresolvedItems,
      totalDistanceMeters: 0,
      unoptimizedDistanceMeters: 0,
      distanceSavedPercent: 0,
      totalItemsCount: 0,
    };
  }

  // 2. Calcular distancia secuencial sin optimizar (orden original de solicitud)
  let unoptimizedDistance = 0;
  let currentPos = { ...startPoint };
  for (const s of rawStops) {
    unoptimizedDistance += calculateDistanceMeters(currentPos, { x: s.x, y: s.y });
    currentPos = { x: s.x, y: s.y };
  }
  // Regreso al punto de inicio / despacho
  unoptimizedDistance += calculateDistanceMeters(currentPos, startPoint);

  // 3. Heurística Nearest Neighbor (El vecino más cercano)
  const remaining = [...rawStops];
  const orderedStops: typeof rawStops = [];
  currentPos = { ...startPoint };

  while (remaining.length > 0) {
    let nearestIndex = 0;
    let minDistance = Infinity;

    for (let i = 0; i < remaining.length; i++) {
      const dist = calculateDistanceMeters(currentPos, { x: remaining[i].x, y: remaining[i].y });
      if (dist < minDistance) {
        minDistance = dist;
        nearestIndex = i;
      }
    }

    const nextStop = remaining.splice(nearestIndex, 1)[0];
    orderedStops.push(nextStop);
    currentPos = { x: nextStop.x, y: nextStop.y };
  }

  // 4. Refinamiento 2-Opt (Deshacer cruces en la ruta)
  let improved = true;
  let iterations = 0;
  while (improved && iterations < 50 && orderedStops.length > 3) {
    improved = false;
    iterations++;

    for (let i = 0; i < orderedStops.length - 1; i++) {
      for (let k = i + 1; k < orderedStops.length; k++) {
        const prevA = i === 0 ? startPoint : { x: orderedStops[i - 1].x, y: orderedStops[i - 1].y };
        const nodeA = { x: orderedStops[i].x, y: orderedStops[i].y };
        const nodeB = { x: orderedStops[k].x, y: orderedStops[k].y };
        const nextB = k === orderedStops.length - 1 ? startPoint : { x: orderedStops[k + 1].x, y: orderedStops[k + 1].y };

        const currentSegmentDist = calculateDistanceMeters(prevA, nodeA) + calculateDistanceMeters(nodeB, nextB);
        const newSegmentDist = calculateDistanceMeters(prevA, nodeB) + calculateDistanceMeters(nodeA, nextB);

        if (newSegmentDist < currentSegmentDist) {
          // Invertir subarray [i...k]
          const sub = orderedStops.slice(i, k + 1).reverse();
          orderedStops.splice(i, sub.length, ...sub);
          improved = true;
          break;
        }
      }
      if (improved) break;
    }
  }

  // 5. Asignar números de parada y distancias individuales
  let totalOptimizedDistance = 0;
  currentPos = { ...startPoint };

  const finalStops: PickStop[] = orderedStops.map((stop, idx) => {
    const dist = calculateDistanceMeters(currentPos, { x: stop.x, y: stop.y });
    totalOptimizedDistance += dist;
    currentPos = { x: stop.x, y: stop.y };

    return {
      ...stop,
      stopNumber: idx + 1,
      distanceFromPrevMeters: dist,
    };
  });

  // Regreso al punto de despacho
  totalOptimizedDistance += calculateDistanceMeters(currentPos, startPoint);
  totalOptimizedDistance = Math.round(totalOptimizedDistance * 10) / 10;
  unoptimizedDistance = Math.round(unoptimizedDistance * 10) / 10;

  const savedMeters = Math.max(0, unoptimizedDistance - totalOptimizedDistance);
  const distanceSavedPercent = unoptimizedDistance > 0 
    ? Math.round((savedMeters / unoptimizedDistance) * 100)
    : 0;

  const totalItemsCount = finalStops.reduce((sum, s) => sum + s.quantityToPick, 0);

  return {
    branchId: branch.id,
    branchName: branch.name,
    stops: finalStops,
    unresolvedItems,
    totalDistanceMeters: totalOptimizedDistance,
    unoptimizedDistanceMeters: unoptimizedDistance,
    distanceSavedPercent,
    totalItemsCount,
  };
}

/**
 * Genera el documento imprimible de la Hoja de Ruta de Picking con códigos de barra Code 128
 */
export function printPickingSheet(route: OptimizedPickingRoute): void {
  const printWindow = window.open('', '_blank', 'width=900,height=800');
  if (!printWindow) {
    alert('Permite las ventanas emergentes en tu navegador para imprimir la Hoja de Picking.');
    return;
  }

  const dateStr = new Date().toLocaleString();
  const stopsHtml = route.stops.map(s => `
    <tr style="border-bottom: 1px solid #e2e8f0; font-size: 13px;">
      <td style="padding: 10px 8px; font-weight: bold; text-align: center; background: #f8fafc; border-radius: 6px;">
        #${s.stopNumber}
      </td>
      <td style="padding: 10px 8px;">
        <div style="font-weight: 700; color: #1e293b;">${s.rackName}</div>
        <div style="font-size: 11px; color: #64748b;">${s.roomName} ${s.areaName ? '• ' + s.areaName : ''}</div>
        <div style="font-size: 11px; font-family: monospace; color: #2563eb; font-weight: bold;">Fila ${s.row + 1}, Columna ${s.col + 1}</div>
      </td>
      <td style="padding: 10px 8px;">
        <div style="font-weight: 700; font-family: monospace; font-size: 14px; color: #0f172a;">${s.articleId}</div>
        <div style="font-size: 11px; color: #475569; max-width: 280px;">${s.articleDescription}</div>
      </td>
      <td style="padding: 10px 8px; text-align: center; font-size: 16px; font-weight: 900; color: #16a34a;">
        ${s.quantityToPick}
      </td>
      <td style="padding: 10px 8px; text-align: center; font-size: 11px; color: #64748b; font-family: monospace;">
        ${s.distanceFromPrevMeters} m
      </td>
      <td style="padding: 10px 8px; text-align: center;">
        <div style="width: 22px; height: 22px; border: 2px solid #94a3b8; border-radius: 4px; margin: 0 auto;"></div>
      </td>
    </tr>
  `).join('');

  const unresolvedHtml = route.unresolvedItems.length > 0 ? `
    <div style="margin-top: 24px; padding: 12px; background: #fef2f2; border: 1px solid #fecaca; border-radius: 8px;">
      <div style="font-weight: bold; color: #b91c1c; font-size: 12px; margin-bottom: 6px;">⚠ Artículos no recolectables en esta sucursal:</div>
      <ul style="margin: 0; padding-left: 20px; font-size: 11px; color: #991b1b;">
        ${route.unresolvedItems.map(u => `<li><strong>${u.articleId}</strong> (Sol: ${u.requestedQty}): ${u.reason}</li>`).join('')}
      </ul>
    </div>
  ` : '';

  printWindow.document.write(`
    <!DOCTYPE html>
    <html lang="es">
    <head>
      <meta charset="utf-8">
      <title>Hoja de Ruta Picking - ${route.branchName}</title>
      <style>
        body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; padding: 24px; color: #1e293b; }
        @media print {
          body { padding: 0; }
          .no-print { display: none; }
        }
      </style>
    </head>
    <body>
      <div class="no-print" style="margin-bottom: 20px; display: flex; justify-content: space-between; align-items: center; background: #f1f5f9; padding: 12px 16px; border-radius: 8px;">
        <span style="font-size: 13px; font-weight: 600; color: #334155;">Vista previa de impresión de Picking</span>
        <button onclick="window.print()" style="background: #2563eb; color: white; border: none; padding: 8px 16px; border-radius: 6px; font-weight: bold; cursor: pointer;">
          🖨 Imprimir Hoja de Ruta
        </button>
      </div>

      <div style="display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0f172a; padding-bottom: 12px; margin-bottom: 16px;">
        <div>
          <h1 style="margin: 0; font-size: 22px; font-weight: 900; color: #0f172a; text-transform: uppercase; letter-spacing: -0.5px;">WMS EDISON • RUTA DE PICKING</h1>
          <div style="font-size: 13px; color: #475569; margin-top: 4px;">Sucursal: <strong>${route.branchName}</strong> | Fecha: <strong>${dateStr}</strong></div>
        </div>
        <div style="text-align: right; background: #f8fafc; border: 1px solid #cbd5e1; padding: 8px 12px; border-radius: 8px;">
          <div style="font-size: 11px; text-transform: uppercase; color: #64748b; font-weight: bold;">Ahorro de Caminata</div>
          <div style="font-size: 18px; font-weight: 900; color: #16a34a;">-${route.distanceSavedPercent}% (${route.totalDistanceMeters} m)</div>
          <div style="font-size: 10px; color: #94a3b8;">Sin optimizar: ${route.unoptimizedDistanceMeters} m</div>
        </div>
      </div>

      <table style="width: 100%; border-collapse: collapse; text-align: left; margin-top: 12px;">
        <thead>
          <tr style="background: #0f172a; color: white; font-size: 11px; text-transform: uppercase; letter-spacing: 0.5px;">
            <th style="padding: 10px 8px; text-align: center; width: 45px;">Paso</th>
            <th style="padding: 10px 8px; width: 180px;">Ubicación / Rack</th>
            <th style="padding: 10px 8px;">Artículo / Descripción</th>
            <th style="padding: 10px 8px; text-align: center; width: 70px;">Cant.</th>
            <th style="padding: 10px 8px; text-align: center; width: 70px;">Dist.</th>
            <th style="padding: 10px 8px; text-align: center; width: 45px;">Check</th>
          </tr>
        </thead>
        <tbody>
          ${stopsHtml}
        </tbody>
      </table>

      ${unresolvedHtml}

      <div style="margin-top: 36px; padding-top: 16px; border-top: 1px dashed #cbd5e1; display: flex; justify-content: space-between; font-size: 11px; color: #64748b;">
        <div>Operador responsable: ___________________________</div>
        <div>Firma de entrega: ___________________________</div>
        <div>WMS Edison CAD • Logística Inteligente</div>
      </div>
    </body>
    </html>
  `);
  printWindow.document.close();
}
