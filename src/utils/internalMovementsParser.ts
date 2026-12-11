import * as XLSX from 'xlsx';
import type { InternalMovementRecord, InternalMovementsSummary } from '../types';
import { parseWorkbookWorker } from '../hooks/useAnalyticsWorker';

// Normalización de texto tolerante a mayúsculas, espacios y acentos
const normalizeStr = (val: any): string => {
  if (val === undefined || val === null) return '';
  return String(val)
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
};

// Parseo robusto de fechas (numéricos de Excel, string DD/MM/YYYY o YYYY-MM-DD)
export const parseInternalDate = (val: any, fallbackDate: string): string => {
  if (!val) return fallbackDate;

  if (val instanceof Date && !isNaN(val.getTime())) {
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, '0');
    const d = String(val.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  if (typeof val === 'number') {
    try {
      const parsed = XLSX.SSF.parse_date_code(val);
      if (parsed) {
        const y = String(parsed.y).padStart(4, '0');
        const m = String(parsed.m).padStart(2, '0');
        const d = String(parsed.d).padStart(2, '0');
        return `${y}-${m}-${d}`;
      }
    } catch {
      // Ignorar fallback
    }
  }

  const s = String(val).trim();
  if (!s) return fallbackDate;

  // Formato DD/MM/YYYY o DD-MM-YYYY (ej. 04/11/2026)
  const dmyMatch = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
  if (dmyMatch) {
    const [, day, month, year] = dmyMatch;
    return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  }

  // Formato YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
    return s.substring(0, 10);
  }

  return fallbackDate;
};

// Diferencia en días entre dos fechas YYYY-MM-DD
export const calculateDaysDiff = (d1Str: string, d2Str: string): number => {
  try {
    const d1 = new Date(d1Str);
    const d2 = new Date(d2Str);
    if (isNaN(d1.getTime()) || isNaN(d2.getTime())) return 999;
    const diff = Math.abs(d2.getTime() - d1.getTime());
    return Math.round(diff / (1000 * 60 * 60 * 24));
  } catch {
    return 999;
  }
};

export interface InternalMovementsParseOptions {
  defaultDate?: string;
  targetSerie?: string; // 'ALL' or specific serie
  kardexTransactions?: Array<{
    id?: string;
    article_id?: string;
    clave?: string;
    timestamp?: string;
    fecha?: string;
    fechaOnly?: string;
    delta?: number;
    entradas?: number;
    salidas?: number;
    reference?: string;
    folio?: string;
    notes?: string;
  }>;
}

export interface InternalMovementsParseResult {
  records: InternalMovementRecord[];
  summary: InternalMovementsSummary;
  detectedHeaders: string[];
  warningMessage?: string;
}

/**
 * Parsea el archivo Excel de Movimientos Internos del almacén
 * Columnas esperadas:
 * REFERENCIA | SERIE | DOCUMENTO | AGENTE | CLAVE | DESCRIPCION | CANTIDAD | FECHA | DESTINO
 */
export async function parseInternalMovementsFile(
  file: File,
  options: InternalMovementsParseOptions = {}
): Promise<InternalMovementsParseResult> {
  const {
    defaultDate = new Date().toISOString().split('T')[0],
    targetSerie = 'ALL',
    kardexTransactions = []
  } = options;

  const data = await file.arrayBuffer();
  const { rawRows } = await parseWorkbookWorker(data);

  if (!rawRows || rawRows.length < 2) {
    throw new Error('El archivo no contiene suficientes renglones de datos.');
  }

  // Localizar fila de encabezados
  let headerRowIdx = 0;
  for (let i = 0; i < Math.min(10, rawRows.length); i++) {
    const rowStr = rawRows[i].map(c => normalizeStr(c)).join(' ');
    if (rowStr.includes('clave') && (rowStr.includes('referencia') || rowStr.includes('documento') || rowStr.includes('cantidad'))) {
      headerRowIdx = i;
      break;
    }
  }

  const rawHeaders: string[] = (rawRows[headerRowIdx] || []).map(h => String(h || '').trim());
  const detectedHeaders = rawHeaders.filter(Boolean);

  let refIdx = -1;
  let serieIdx = -1;
  let docIdx = -1;
  let agenteIdx = -1;
  let claveIdx = -1;
  let descIdx = -1;
  let cantIdx = -1;
  let fechaIdx = -1;
  let destinoIdx = -1;

  rawHeaders.forEach((col, idx) => {
    const norm = normalizeStr(col);
    if (norm.includes('referenc') || norm === 'folio' || norm === 'ref') refIdx = idx;
    else if (norm === 'serie' || norm.includes('sucursal')) serieIdx = idx;
    else if (norm.includes('document') || norm.includes('concepto') || norm.includes('tipo')) docIdx = idx;
    else if (norm.includes('agente') || norm.includes('usuario') || norm.includes('operador')) agenteIdx = idx;
    else if (norm === 'clave' || norm === 'codigo' || norm === 'articulo' || norm === 'sku') claveIdx = idx;
    else if (norm.includes('descrip')) descIdx = idx;
    else if (norm.includes('cant') || norm.includes('piezas') || norm.includes('unidades')) cantIdx = idx;
    else if (norm.includes('fecha') || norm.includes('date')) fechaIdx = idx;
    else if (norm.includes('destino') || norm.includes('area') || norm.includes('taller')) destinoIdx = idx;
  });

  if (claveIdx === -1) {
    throw new Error('No se encontró la columna obligatoria "CLAVE" en el archivo de movimientos internos.');
  }

  const records: InternalMovementRecord[] = [];

  for (let r = headerRowIdx + 1; r < rawRows.length; r++) {
    const row = rawRows[r];
    if (!row || row.length === 0) continue;

    const rawClave = row[claveIdx];
    if (rawClave === undefined || rawClave === null || String(rawClave).trim() === '') continue;

    const clave = String(rawClave).trim();
    if (clave === '-' || clave.toUpperCase().startsWith('TOTAL')) continue;

    const rawRef = refIdx >= 0 && row[refIdx] !== undefined ? String(row[refIdx]).trim() : '';
    if (rawRef.toUpperCase().startsWith('TOTAL')) continue;

    const rawDesc = descIdx >= 0 && row[descIdx] !== undefined ? String(row[descIdx]).trim() : '';
    if (rawDesc.toUpperCase().startsWith('TOTAL')) continue;

    const rawSerie = serieIdx >= 0 && row[serieIdx] !== undefined ? String(row[serieIdx]).trim().toUpperCase() : 'E';
    const serie = rawSerie || 'E';

    if (targetSerie !== 'ALL' && serie !== targetSerie.toUpperCase()) {
      continue;
    }

    const referencia = rawRef || `INT-${r}`;
    const documento = docIdx >= 0 && row[docIdx] !== undefined ? String(row[docIdx]).trim() : 'MOVIMIENTO INTERNO';
    const agente = agenteIdx >= 0 && row[agenteIdx] !== undefined ? String(row[agenteIdx]).trim() : '-';
    const description = rawDesc;
    const cantidad = cantIdx >= 0 ? Math.abs(Number(row[cantIdx]) || 1) : 1;
    const rowDate = fechaIdx >= 0 ? parseInternalDate(row[fechaIdx], defaultDate) : defaultDate;
    const destino = destinoIdx >= 0 && row[destinoIdx] !== undefined ? String(row[destinoIdx]).trim() : '';

    // Determinar la dirección del movimiento en el almacén:
    // 'ENTRADA A FABRICACION', 'SALIDA A TALLER', 'REQUISICION', etc. representan una SALIDA del inventario del almacén
    const docNorm = normalizeStr(documento);
    const isWarehouseEntry = (docNorm.includes('entrada') && !docNorm.includes('fabricacion') && !docNorm.includes('taller') && !docNorm.includes('produccion')) ||
                            docNorm.includes('devolucion') || 
                            docNorm.includes('retorno') || 
                            docNorm.includes('sobrante') || 
                            docNorm.includes('cancelacion') ||
                            docNorm.includes('recepcion') ||
                            docNorm.includes('compra');

    const movementDirection: 'SALIDA_ALMACEN' | 'ENTRADA_ALMACEN' = isWarehouseEntry ? 'ENTRADA_ALMACEN' : 'SALIDA_ALMACEN';

    records.push({
      id: `${referencia}_${serie}_${clave}_${r}`,
      referencia,
      serie,
      documento,
      agente,
      articleId: clave,
      description,
      cantidad,
      fecha: rowDate,
      destino,
      movementDirection,
      reconciliationStatus: 'UNMATCHED_NEW',
      matchConfidence: 'NONE'
    });
  }

  // Algoritmo de Conciliación y Deduplicación contra el Kardex
  let reconciledRecords = records;
  if (kardexTransactions.length > 0) {
    reconciledRecords = reconcileWithKardex(records, kardexTransactions);
  }

  // Generar métricas de resumen
  let totalPieces = 0;
  let matchedCount = 0;
  let matchedPieces = 0;
  let unmatchedCount = 0;
  let unmatchedPieces = 0;
  let exitsCount = 0;
  let entriesCount = 0;

  reconciledRecords.forEach(r => {
    totalPieces += r.cantidad;
    if (r.reconciliationStatus === 'MATCHED_IN_KARDEX') {
      matchedCount++;
      matchedPieces += r.cantidad;
    } else {
      unmatchedCount++;
      unmatchedPieces += r.cantidad;
    }

    if (r.movementDirection === 'SALIDA_ALMACEN') {
      exitsCount++;
    } else {
      entriesCount++;
    }
  });

  return {
    records: reconciledRecords,
    summary: {
      totalRows: reconciledRecords.length,
      totalPieces,
      matchedCount,
      matchedPieces,
      unmatchedCount,
      unmatchedPieces,
      exitsCount,
      entriesCount
    },
    detectedHeaders
  };
}

/**
 * Cruza movimientos internos contra las transacciones de Kardex para detectar duplicados
 * y asegurar que no se dupliquen movimientos ya registrados.
 */
export function reconcileWithKardex(
  records: InternalMovementRecord[],
  kardexTransactions: Array<any>
): InternalMovementRecord[] {
  // Construir índices para búsqueda rápida
  const byFolioAndClave = new Map<string, any[]>();
  const byClaveAndDate = new Map<string, any[]>();
  const byClave = new Map<string, any[]>();

  kardexTransactions.forEach(tx => {
    const clave = (tx.article_id || tx.clave || '').trim().toUpperCase();
    if (!clave) return;

    const folio = String(tx.reference || tx.folio || '').trim().toUpperCase();
    const dateStr = (tx.timestamp || tx.fechaOnly || tx.fecha || '').substring(0, 10);

    // Indice Folio + Clave
    if (folio) {
      const k1 = `${folio}|${clave}`;
      if (!byFolioAndClave.has(k1)) byFolioAndClave.set(k1, []);
      byFolioAndClave.get(k1)!.push(tx);
    }

    // Indice Clave + Fecha
    if (dateStr) {
      const k2 = `${clave}|${dateStr}`;
      if (!byClaveAndDate.has(k2)) byClaveAndDate.set(k2, []);
      byClaveAndDate.get(k2)!.push(tx);
    }

    // Indice Clave general
    if (!byClave.has(clave)) byClave.set(clave, []);
    byClave.get(clave)!.push({ ...tx, dateStr });
  });

  return records.map(rec => {
    const clave = rec.articleId.trim().toUpperCase();
    const ref = String(rec.referencia).trim().toUpperCase();
    const fullRef = `${rec.serie}-${ref}`.toUpperCase();
    const reqQty = rec.cantidad;

    // Regla 1: Empate Exacto por Folio / Referencia y Clave
    const matchesByRef = byFolioAndClave.get(`${ref}|${clave}`) || byFolioAndClave.get(`${fullRef}|${clave}`);
    if (matchesByRef && matchesByRef.length > 0) {
      const match = matchesByRef[0];
      return {
        ...rec,
        reconciliationStatus: 'MATCHED_IN_KARDEX',
        matchConfidence: 'EXACT_FOLIO',
        matchedKardexFolio: match.reference || match.folio || ref,
        matchedKardexDate: (match.timestamp || match.fechaOnly || match.fecha || '').substring(0, 10),
        reconciliationNotes: `Empate exacto por referencia (${ref}) en Kardex. Omitido para no duplicar existencias.`
      };
    }

    // Regla 2: Empate Exacto por Clave, Misma Fecha y Misma Cantidad
    const matchesByDate = byClaveAndDate.get(`${clave}|${rec.fecha}`);
    if (matchesByDate && matchesByDate.length > 0) {
      const exactQtyMatch = matchesByDate.find(tx => {
        const deltaQty = Math.abs(Number(tx.delta || tx.salidas || tx.entradas) || 0);
        return deltaQty === reqQty;
      });

      if (exactQtyMatch) {
        return {
          ...rec,
          reconciliationStatus: 'MATCHED_IN_KARDEX',
          matchConfidence: 'EXACT_DATE_QTY',
          matchedKardexFolio: exactQtyMatch.reference || exactQtyMatch.folio || 'KARDEX_TX',
          matchedKardexDate: rec.fecha,
          reconciliationNotes: `Empate exacto por SKU, misma fecha (${rec.fecha}) y cantidad (${reqQty} u). Omitido para no duplicar.`
        };
      }
    }

    // Regla 3: Empate por Clave y Cantidad con tolerancia de +/- 2 días
    const generalMatches = byClave.get(clave);
    if (generalMatches && generalMatches.length > 0) {
      const closeMatch = generalMatches.find(tx => {
        const deltaQty = Math.abs(Number(tx.delta || tx.salidas || tx.entradas) || 0);
        if (deltaQty !== reqQty) return false;
        const diffDays = calculateDaysDiff(rec.fecha, tx.dateStr);
        return diffDays <= 2;
      });

      if (closeMatch) {
        return {
          ...rec,
          reconciliationStatus: 'MATCHED_IN_KARDEX',
          matchConfidence: 'APPROX_DATE',
          matchedKardexFolio: closeMatch.reference || closeMatch.folio || 'KARDEX_TX',
          matchedKardexDate: closeMatch.dateStr,
          reconciliationNotes: `Empate aproximado (+/- ${calculateDaysDiff(rec.fecha, closeMatch.dateStr)} días) con misma cantidad (${reqQty} u) en Kardex.`
        };
      }
    }

    // No se encontró en Kardex: es un movimiento interno que faltaba contabilizar
    return {
      ...rec,
      reconciliationStatus: 'UNMATCHED_NEW',
      matchConfidence: 'NONE',
      reconciliationNotes: 'Movimiento interno faltante en Kardex. Listo para cuadrar existencias.'
    };
  });
}

/**
 * Genera un conjunto de movimientos internos de prueba basado en el ejemplo del usuario:
 * REFERENCIA: 16867 | SERIE: E | ENTRADA A FABRICACION | AGENTE: 4E | CLAVE: 768D030020 | VIBRADOR MOD. MV-150 ELECT. DE1-1/2HP 1 | CANTIDAD: 5 | FECHA: 14/01/2014
 */
export function generateSampleInternalMovements(): InternalMovementRecord[] {
  return [
    {
      id: 'INT_SAMPLE_16867',
      referencia: '16867',
      serie: 'E',
      documento: 'ENTRADA A FABRICACION',
      agente: '4E',
      articleId: '768D030020',
      description: 'VIBRADOR MOD. MV-150 ELECT. DE1-1/2HP 1',
      cantidad: 5,
      fecha: '2025-05-14',
      destino: 'FABRICACION PLANTA',
      movementDirection: 'SALIDA_ALMACEN',
      reconciliationStatus: 'UNMATCHED_NEW',
      matchConfidence: 'NONE',
      reconciliationNotes: 'Salida de almacén a fabricación no registrada en Kardex oficial.'
    },
    {
      id: 'INT_SAMPLE_16868',
      referencia: '16868',
      serie: 'E',
      documento: 'SALIDA A TALLER',
      agente: '2A',
      articleId: '455B454420',
      description: '92010122 EMPAQUE "PL" HU # 18388',
      cantidad: 2,
      fecha: '2025-05-18',
      destino: 'TALLER REPARACION 1',
      movementDirection: 'SALIDA_ALMACEN',
      reconciliationStatus: 'UNMATCHED_NEW',
      matchConfidence: 'NONE',
      reconciliationNotes: 'Salida de refacción hacia taller mecánico para ensamble urgente.'
    },
    {
      id: 'INT_SAMPLE_16869',
      referencia: '16869',
      serie: 'E',
      documento: 'ENTRADA A FABRICACION',
      agente: '4E',
      articleId: '101A002340',
      description: 'TUBO COBRE TIPO M 1/2 TRAMO 6M',
      cantidad: 8,
      fecha: '2025-05-06',
      destino: 'AREA DE CORTE Y DOBLADO',
      movementDirection: 'SALIDA_ALMACEN',
      reconciliationStatus: 'MATCHED_IN_KARDEX',
      matchConfidence: 'EXACT_DATE_QTY',
      matchedKardexFolio: 'TRE-44102',
      matchedKardexDate: '2025-05-06',
      reconciliationNotes: 'Empatado con traspaso TRE-44102 en Kardex. Omitido para no duplicar.'
    },
    {
      id: 'INT_SAMPLE_16870',
      referencia: '16870',
      serie: 'E',
      documento: 'SALIDA A TALLER SERVICIO',
      agente: '3C',
      articleId: '455B050040',
      description: 'VALVULA REGULADORA DE PRESION 1/2',
      cantidad: 1,
      fecha: '2025-05-20',
      destino: 'MANTENIMIENTO INDUSTRIAL',
      movementDirection: 'SALIDA_ALMACEN',
      reconciliationStatus: 'UNMATCHED_NEW',
      matchConfidence: 'NONE',
      reconciliationNotes: 'Consumo interno de válvula para mantenimiento preventivo de compresor.'
    },
    {
      id: 'INT_SAMPLE_16871',
      referencia: '16871',
      serie: 'E',
      documento: 'DEVOLUCION DE TALLER SOBRANTE',
      agente: '2A',
      articleId: '202C778901',
      description: 'CINTA AISLANTE PROFESIONAL NEGRA 20M',
      cantidad: 3,
      fecha: '2025-05-22',
      destino: 'ALMACEN GENERAL',
      movementDirection: 'ENTRADA_ALMACEN',
      reconciliationStatus: 'UNMATCHED_NEW',
      matchConfidence: 'NONE',
      reconciliationNotes: 'Retorno al almacén de material no utilizado en fabricación.'
    }
  ];
}
