/**
 * Algoritmo robusto de 3-Way Merge semántico para WMS Edison.
 * Permite que múltiples dispositivos (móviles, pistolas lectoras, PCs) guarden cambios concurrentes
 * en diferentes racks, celdas o artículos sin sobreescribir ni perder información de otros operadores.
 */

export const getItemSemanticKey = (item: any, i: number): string => {
  if (item === null || item === undefined) return String(i);
  if (typeof item !== 'object') return String(item);

  // 1. Cell dentro de un rack: Identificado SIEMPRE por su posición física única (row, col)
  // Independiente de si el ID tiene formato con guiones o prefijo diferente.
  if (item.row !== undefined && item.col !== undefined) {
    return `cell_r${item.row}_c${item.col}`;
  }

  // 2. CellItem dentro de una celda: Identificado de forma única por su artículo y opcionalmente su caja
  if (item.articleId) {
    const boxPart = item.boxId ? `_box_${item.boxId}` : (item.boxName ? `_box_${item.boxName}` : '');
    return `art_${String(item.articleId).trim().toUpperCase()}${boxPart}`;
  }

  // 3. Rack, Room, Area, Branch, Artículo del catálogo: Identificado por su ID único
  if (item.id !== undefined && item.id !== null && item.id !== '') {
    return String(item.id).trim();
  }

  return String(i);
};

export const threeWayMerge = (baseline: any, cloud: any, local: any): any => {
  if (baseline === undefined) baseline = null;
  if (cloud === undefined) cloud = null;
  if (local === undefined) local = null;

  // 1. Coincidencias exactas
  if (JSON.stringify(cloud) === JSON.stringify(local)) {
    return local;
  }
  if (JSON.stringify(cloud) === JSON.stringify(baseline)) {
    return local;
  }

  // 2. Si local no cambió respecto al baseline, pero cloud sí:
  // PROTECCIÓN ESPECIAL DE CAJAS: Si local tiene caja y cloud no, mantener la caja local
  if (JSON.stringify(local) === JSON.stringify(baseline)) {
    const localHasBox = local && typeof local === 'object' && !Array.isArray(local) && (local.boxName || local.boxId);
    const cloudHasBox = cloud && typeof cloud === 'object' && !Array.isArray(cloud) && (cloud.boxName || cloud.boxId);
    if (localHasBox && !cloudHasBox) {
      return { ...cloud, boxName: local.boxName, boxId: local.boxId };
    }
    const localArrayHasBox = Array.isArray(local) && local.some((it: any) => it && (it.boxName || it.boxId));
    const cloudArrayHasBox = Array.isArray(cloud) && cloud.some((it: any) => it && (it.boxName || it.boxId));
    if (localArrayHasBox && !cloudArrayHasBox) {
      // Proceder al merge profundo en lugar de descartar cajas
    } else {
      return cloud;
    }
  }

  // 3. Fusión de arrays con emparejamiento semántico (evita desalineación por índices o UUIDs volátiles)
  if (Array.isArray(baseline) && Array.isArray(cloud) && Array.isArray(local)) {
    const mergedArray: any[] = [];

    const baselineMap = new Map(baseline.map((item: any, i) => [getItemSemanticKey(item, i), item]));
    const cloudMap = new Map(cloud.map((item: any, i) => [getItemSemanticKey(item, i), item]));
    const localMap = new Map(local.map((item: any, i) => [getItemSemanticKey(item, i), item]));

    const allKeys = new Set([...baselineMap.keys(), ...cloudMap.keys(), ...localMap.keys()]);

    for (const key of allKeys) {
      const b = baselineMap.get(key);
      const c = cloudMap.get(key);
      const l = localMap.get(key);

      // Si fue eliminado en cloud pero modificado en local -> mantener local
      if (!c && l && b) {
        if (JSON.stringify(l) === JSON.stringify(b)) {
          continue; // Eliminado remotamente sin cambios locales
        }
      }
      // Si fue eliminado en local pero no en cloud
      if (!l && c && b) {
        if (JSON.stringify(c) === JSON.stringify(b)) {
          continue; // Eliminado localmente
        }
      }

      // Si existe en ambos lados, fusionar recursivamente
      if (c && l) {
        mergedArray.push(threeWayMerge(b, c, l));
      } else if (l) {
        mergedArray.push(l);
      } else if (c) {
        mergedArray.push(c);
      }
    }

    // Deduplicación semántica para items de celda (evita que se dupliquen artículos por variaciones de ID, caja o subSlot)
    const isCellItemArray = mergedArray.some(it => it && typeof it === 'object' && it.articleId);
    if (isCellItemArray) {
      const dedupMap = new Map<string, any>();
      for (const it of mergedArray) {
        if (!it || !it.articleId) continue;
        const artId = String(it.articleId).trim().toUpperCase();
        const box = it.boxName ? String(it.boxName).trim() : (it.boxId ? String(it.boxId).trim() : '');
        const subSlot = it.subSlot ? String(it.subSlot).trim().toUpperCase() : '';
        const k = `${artId}:::${box}:::${subSlot}`;
        const existing = dedupMap.get(k);
        const incomingQty = (it.quantity !== undefined && it.quantity !== null && !isNaN(Number(it.quantity))) ? Number(it.quantity) : 0;
        if (existing) {
          existing.quantity = incomingQty;
          if (!existing.subSlot && it.subSlot) existing.subSlot = it.subSlot;
          if (!existing.boxName && it.boxName) existing.boxName = it.boxName;
          if (!existing.boxId && it.boxId) existing.boxId = it.boxId;
          if (!existing.notes && it.notes) existing.notes = it.notes;
        } else {
          dedupMap.set(k, { ...it, articleId: artId, quantity: incomingQty });
        }
      }
      return Array.from(dedupMap.values());
    }

    return mergedArray;
  }

  // 4. Fusión de objetos recursiva
  if (typeof baseline === 'object' && baseline !== null && typeof cloud === 'object' && cloud !== null && typeof local === 'object' && local !== null) {
    const mergedObj: any = {};
    const allKeys = new Set([...Object.keys(baseline), ...Object.keys(cloud), ...Object.keys(local)]);

    for (const key of allKeys) {
      // Preservar asignación de cajas en items si un lado la definió y el otro está vacío
      if ((key === 'boxName' || key === 'boxId')) {
        if (local[key] && !cloud[key]) {
          mergedObj[key] = local[key];
          continue;
        }
        if (cloud[key] && !local[key] && (!baseline[key] || baseline[key] === local[key])) {
          mergedObj[key] = cloud[key];
          continue;
        }
      }

      // Preservar propiedades CAD críticas (subdivisiones, splitType, subSlot, disabled, merge)
      // para que nunca se sobrescriban con null o undefined si el otro extremo las configuró.
      if (['subdivisions', 'splitType', 'subSlot', 'disabled', 'colSpan', 'rowSpan', 'isMergedChild', 'mergedParentId'].includes(key)) {
        const cVal = cloud[key];
        const lVal = local[key];
        if (cVal !== undefined && cVal !== null && (lVal === undefined || lVal === null)) {
          mergedObj[key] = cVal;
          continue;
        }
        if (lVal !== undefined && lVal !== null && (cVal === undefined || cVal === null)) {
          mergedObj[key] = lVal;
          continue;
        }
      }
      mergedObj[key] = threeWayMerge(baseline[key], cloud[key], local[key]);
    }
    return mergedObj;
  }

  // 5. Conflicto de primitivos -> Último escritor (local) prevalece
  return local;
};
