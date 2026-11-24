// Helper to check if an article is unknown (no description / missing)
export const isArticleUnknown = (articleId?: string, art?: any) => {
  if (!articleId) return true;
  if (articleId === 'SIN-CODIGO' || articleId.startsWith('SIN-COD')) return false;
  if (!art) return true;
  if (!art.description) return true;
  const desc = String(art.description).trim();
  return desc === '' || desc === '-' || desc.toLowerCase() === 'desconocido' || desc.toLowerCase().includes('sin descripcion');
};

export interface RackFillProps {
  fill?: string;
  fillPriority: 'color' | 'linear-gradient';
  fillLinearGradientStartPoint?: { x: number; y: number };
  fillLinearGradientEndPoint?: { x: number; y: number };
  fillLinearGradientColorStops?: Array<number | string>;
  subtitle?: string;
  badge?: string;
}

export function buildProportionalColorStops(
  segments: Array<{ color: string; count: number }>,
  smooth: boolean = true
): Array<number | string> {
  const activeSegments = segments.filter(s => s.count > 0);
  const total = activeSegments.reduce((sum, s) => sum + s.count, 0);
  if (total === 0 || activeSegments.length === 0) {
    return [0, '#cbd5e1', 1, '#cbd5e1'];
  }
  if (activeSegments.length === 1) {
    return [0, activeSegments[0].color, 1, activeSegments[0].color];
  }

  const stops: Array<number | string> = [];
  let currentPos = 0;

  for (let i = 0; i < activeSegments.length; i++) {
    const seg = activeSegments[i];
    const pct = seg.count / total;
    const startPos = currentPos;
    const endPos = i === activeSegments.length - 1 ? 1.0 : currentPos + pct;

    if (i === 0) {
      stops.push(0, seg.color);
    } else {
      if (smooth) {
        stops.push(Math.min(0.999, Math.max(0.001, startPos + 0.015)), seg.color);
      } else {
        stops.push(Math.min(1.0, Math.max(0.0, startPos)), seg.color);
      }
    }

    if (i === activeSegments.length - 1) {
      stops.push(1.0, seg.color);
    } else {
      if (smooth) {
        stops.push(Math.min(0.999, Math.max(0.001, endPos - 0.015)), seg.color);
      } else {
        stops.push(Math.min(1.0, Math.max(0.0, endPos)), seg.color);
      }
    }

    currentPos = endPos;
  }

  return stops;
}

export function computeRackFillProps(
  rack: any,
  viewMode: string,
  articleMap: Map<string, any>,
  inventoryRecords: any[],
  maxExits: number,
  searchQuery: string,
  selectedShapeIds: string[]
): RackFillProps {
  // If selected
  if (selectedShapeIds.includes(rack.id)) {
    return {
      fill: '#3b82f6',
      fillPriority: 'color',
      subtitle: 'Seleccionado'
    };
  }

  const isVertical = (rack.depth || 0) > (rack.width || 0);
  const startPoint = { x: 0, y: 0 };
  const endPoint = isVertical ? { x: 0, y: rack.depth || 60 } : { x: rack.width || 100, y: 0 };

  const cells = rack.cells || [];
  const totalCells = Math.max(1, (rack.rows || 1) * (rack.cols || 1));

  // Collect all items across all cells
  const allItems: any[] = [];
  let emptyCellsCount = 0;

  for (let r = 0; r < (rack.rows || 1); r++) {
    for (let c = 0; c < (rack.cols || 1); c++) {
      const cell = cells.find((cellItem: any) => cellItem.row === r && cellItem.col === c);
      const items = cell?.items && cell.items.length > 0 
        ? cell.items 
        : (cell?.articleId ? [{ articleId: cell.articleId, quantity: cell.quantity !== undefined ? cell.quantity : 0 }] : []);
      
      if (items.length === 0) {
        emptyCellsCount++;
      } else {
        allItems.push(...items);
      }
    }
  }

  const totalItems = allItems.length;

  // 1. Search Query Mode
  if (searchQuery && searchQuery.trim()) {
    const q = searchQuery.trim().toLowerCase();
    let matchCount = 0;

    allItems.forEach(item => {
      const art = articleMap.get(item.articleId?.trim().toUpperCase());
      const codeMatch = item.articleId?.toLowerCase().includes(q);
      const descMatch = art?.description?.toLowerCase().includes(q);
      if (codeMatch || descMatch) {
        matchCount++;
      }
    });

    if (totalItems === 0) {
      return { fill: '#cbd5e1', fillPriority: 'color', subtitle: 'Vacío' };
    }
    if (matchCount === 0) {
      return { fill: '#cbd5e1', fillPriority: 'color' };
    }
    if (matchCount === totalItems) {
      return { fill: '#a855f7', fillPriority: 'color', subtitle: `100% coincidencias (${matchCount})` };
    }

    const ratio = matchCount / totalItems;
    const stops = [
      0, '#a855f7',
      Math.max(0.01, ratio - 0.02), '#a855f7',
      Math.min(0.99, ratio + 0.02), '#cbd5e1',
      1, '#cbd5e1'
    ];

    return {
      fillPriority: 'linear-gradient',
      fillLinearGradientStartPoint: startPoint,
      fillLinearGradientEndPoint: endPoint,
      fillLinearGradientColorStops: stops,
      subtitle: `${matchCount}/${totalItems} coinc. (${Math.round(ratio * 100)}%)`
    };
  }

  // 2. Disabled Mode
  if (viewMode === 'DISABLED') {
    return {
      fill: rack.color || '#0f172a',
      fillPriority: 'color'
    };
  }

  // 3. Empty Cells Mode
  if (viewMode === 'EMPTY') {
    if (emptyCellsCount === totalCells) {
      return { fill: '#22c55e', fillPriority: 'color', subtitle: '100% vacío (disponible)' };
    }
    if (emptyCellsCount === 0) {
      return { fill: '#475569', fillPriority: 'color', subtitle: '100% ocupado' };
    }

    const emptyRatio = emptyCellsCount / totalCells;
    const stops = [
      0, '#22c55e',
      Math.max(0.01, emptyRatio - 0.02), '#22c55e',
      Math.min(0.99, emptyRatio + 0.02), '#475569',
      1, '#475569'
    ];

    return {
      fillPriority: 'linear-gradient',
      fillLinearGradientStartPoint: startPoint,
      fillLinearGradientEndPoint: endPoint,
      fillLinearGradientColorStops: stops,
      subtitle: `${emptyCellsCount}/${totalCells} celdas libres (${Math.round(emptyRatio * 100)}%)`
    };
  }

  // If rack has no items
  if (totalItems === 0) {
    return {
      fill: rack.color || '#0f172a',
      fillPriority: 'color',
      subtitle: 'Vacío'
    };
  }

  // 4. Unknown Articles Mode (Sin Descripción)
  if (viewMode === 'UNKNOWN') {
    let unknownCount = 0;
    allItems.forEach(item => {
      const art = articleMap.get(item.articleId?.trim().toUpperCase());
      if (isArticleUnknown(item.articleId, art)) {
        unknownCount++;
      }
    });

    if (unknownCount === 0) {
      return {
        fill: '#10b981',
        fillPriority: 'color',
        subtitle: `100% con descripción (${totalItems})`
      };
    }

    if (unknownCount === totalItems) {
      return {
        fill: '#06b6d4',
        fillPriority: 'color',
        subtitle: `100% sin descripción (${totalItems})`
      };
    }

    // Mixed: Proportional Gradient Cyan (Unknown) -> Emerald (Known)
    const unkRatio = unknownCount / totalItems;
    const stops = [
      0, '#06b6d4',
      Math.max(0.01, unkRatio - 0.02), '#06b6d4',
      Math.min(0.99, unkRatio + 0.02), '#10b981',
      1, '#10b981'
    ];

    return {
      fillPriority: 'linear-gradient',
      fillLinearGradientStartPoint: startPoint,
      fillLinearGradientEndPoint: endPoint,
      fillLinearGradientColorStops: stops,
      subtitle: `${unknownCount}/${totalItems} sin desc. (${Math.round(unkRatio * 100)}%)`
    };
  }

  // 5. Heatmap Mode (Movimientos / Rotación)
  if (viewMode === 'HEATMAP') {
    let hotCount = 0;
    let warmCount = 0;
    let lowCount = 0;
    let zeroCount = 0;
    let maxFoundExits = 0;

    allItems.forEach(item => {
      const cleanCode = item.articleId?.trim().toUpperCase();
      const record = inventoryRecords.find(r => r.id?.trim().toUpperCase() === cleanCode || r.id === item.articleId);
      const exits = record?.exits || 0;
      maxFoundExits = Math.max(maxFoundExits, exits);

      const ratio = maxExits > 0 ? (exits / maxExits) : 0;
      if (ratio >= 0.7) hotCount++;
      else if (ratio >= 0.3) warmCount++;
      else if (exits > 0) lowCount++;
      else zeroCount++;
    });

    const segments = [
      { color: '#ef4444', count: hotCount },  // Hot Red
      { color: '#f97316', count: warmCount }, // Warm Orange
      { color: '#10b981', count: lowCount },  // Low Green
      { color: '#3b82f6', count: zeroCount }  // Zero Blue
    ];

    const activeSegs = segments.filter(s => s.count > 0);
    if (activeSegs.length === 1) {
      return {
        fill: activeSegs[0].color,
        fillPriority: 'color',
        subtitle: maxFoundExits > 0 ? `Máx: ${maxFoundExits} salidas` : '0 salidas'
      };
    }

    const stops = buildProportionalColorStops(segments, true);
    const subParts: string[] = [];
    if (hotCount > 0) subParts.push(`🔥 ${hotCount} cal.`);
    if (warmCount > 0) subParts.push(`🟠 ${warmCount} tib.`);
    if (lowCount > 0) subParts.push(`🟢 ${lowCount} rot.`);
    if (zeroCount > 0) subParts.push(`❄️ ${zeroCount} frío`);

    return {
      fillPriority: 'linear-gradient',
      fillLinearGradientStartPoint: startPoint,
      fillLinearGradientEndPoint: endPoint,
      fillLinearGradientColorStops: stops,
      subtitle: subParts.join(' • ')
    };
  }

  // 6. Default Mode (Standard Statuses: Scrap, Slow, Unknown, Active)
  let scrapCount = 0;
  let slowCount = 0;
  let unkCount = 0;
  let activeCount = 0;

  allItems.forEach(item => {
    const art = articleMap.get(item.articleId?.trim().toUpperCase());
    const isUnk = isArticleUnknown(item.articleId, art);
    if (isUnk) {
      unkCount++;
    } else if (art?.status === 'SCRAP' || art?.status === 'DAMAGED') {
      scrapCount++;
    } else if (art?.status === 'SLOW' || art?.status === 'OFFLINE') {
      slowCount++;
    } else {
      activeCount++;
    }
  });

  const statusSegments = [
    { color: '#ef4444', count: scrapCount },  // Scrap Red
    { color: '#facc15', count: slowCount },   // Slow Yellow
    { color: '#06b6d4', count: unkCount },    // Unknown Cyan
    { color: '#22c55e', count: activeCount }  // Active Green
  ];

  const activeStatusSegs = statusSegments.filter(s => s.count > 0);
  if (activeStatusSegs.length === 1) {
    const color = activeStatusSegs[0].color;
    const label = color === '#22c55e' ? '100% Activo' :
                  color === '#facc15' ? '100% Lento' :
                  color === '#ef4444' ? '100% Dañado' : '100% Sin Datos';
    return {
      fill: color,
      fillPriority: 'color',
      subtitle: label
    };
  }

  const stops = buildProportionalColorStops(statusSegments, true);
  const parts: string[] = [];
  if (activeCount > 0) parts.push(`${activeCount} Activo`);
  if (slowCount > 0) parts.push(`${slowCount} Lento`);
  if (unkCount > 0) parts.push(`${unkCount} Sin datos`);
  if (scrapCount > 0) parts.push(`${scrapCount} Dañado`);

  return {
    fillPriority: 'linear-gradient',
    fillLinearGradientStartPoint: startPoint,
    fillLinearGradientEndPoint: endPoint,
    fillLinearGradientColorStops: stops,
    subtitle: parts.join(' • ')
  };
}

/**
 * Helper to compute CSS linear gradient for individual cells in the Frontal View
 * when a cell contains multiple articles with different statuses.
 */
export function getCellCssGradient(
  cellItems: any[],
  viewMode: string,
  articleMap: Map<string, any>,
  inventoryRecords: any[],
  maxExits: number,
  searchQuery: string
): { background?: string; borderColor?: string } {
  if (!cellItems || cellItems.length <= 1) {
    return {};
  }

  const total = cellItems.length;

  if (viewMode === 'UNKNOWN') {
    let unk = 0;
    cellItems.forEach(i => {
      const a = articleMap.get(i.articleId?.trim().toUpperCase());
      if (isArticleUnknown(i.articleId, a)) unk++;
    });

    if (unk > 0 && unk < total) {
      const pct = Math.round((unk / total) * 100);
      return {
        background: `linear-gradient(135deg, #a5f3fc 0%, #a5f3fc ${pct}%, #bbf7d0 ${pct}%, #bbf7d0 100%)`,
        borderColor: '#06b6d4'
      };
    }
  } else if (viewMode === 'HEATMAP') {
    let hot = 0;
    let warm = 0;
    let cold = 0;

    cellItems.forEach(i => {
      const clean = i.articleId?.trim().toUpperCase();
      const rec = inventoryRecords.find(r => r.id?.trim().toUpperCase() === clean || r.id === i.articleId);
      const exits = rec?.exits || 0;
      const ratio = maxExits > 0 ? (exits / maxExits) : 0;
      if (ratio >= 0.7) hot++;
      else if (ratio >= 0.3) warm++;
      else cold++;
    });

    const isMixed = (hot > 0 && cold > 0) || (warm > 0 && cold > 0) || (hot > 0 && warm > 0);
    if (isMixed) {
      const hotPct = Math.round((hot / total) * 100);
      const warmPct = Math.round((warm / total) * 100);
      return {
        background: `linear-gradient(135deg, #fca5a5 0%, #fca5a5 ${hotPct}%, #fed7aa ${hotPct}%, #fed7aa ${hotPct + warmPct}%, #bfdbfe ${hotPct + warmPct}%, #bfdbfe 100%)`,
        borderColor: '#f87171'
      };
    }
  } else if (viewMode === 'DEFAULT' && !searchQuery) {
    let scrap = 0;
    let slow = 0;
    let unk = 0;
    let active = 0;

    cellItems.forEach(i => {
      const a = articleMap.get(i.articleId?.trim().toUpperCase());
      if (isArticleUnknown(i.articleId, a)) unk++;
      else if (a?.status === 'SCRAP' || a?.status === 'DAMAGED') scrap++;
      else if (a?.status === 'SLOW' || a?.status === 'OFFLINE') slow++;
      else active++;
    });

    const typesCount = (scrap > 0 ? 1 : 0) + (slow > 0 ? 1 : 0) + (unk > 0 ? 1 : 0) + (active > 0 ? 1 : 0);
    if (typesCount > 1) {
      const slowPct = Math.round((slow / total) * 100);
      const unkPct = Math.round((unk / total) * 100);
      const scrapPct = Math.round((scrap / total) * 100);
      const s1 = scrapPct;
      const s2 = s1 + slowPct;
      const s3 = s2 + unkPct;

      return {
        background: `linear-gradient(135deg, #fca5a5 0%, #fca5a5 ${s1}%, #fef08a ${s1}%, #fef08a ${s2}%, #a5f3fc ${s2}%, #a5f3fc ${s3}%, #bbf7d0 ${s3}%, #bbf7d0 100%)`,
        borderColor: '#eab308'
      };
    }
  }

  return {};
}
