import * as XLSX from 'xlsx';
import type { RequisitionRecord, ProviderRequisitionMetrics, ProviderClauses } from '../types';
import { extractProvider } from './inventoryCalculations';

// Normalizar texto para búsqueda insensible a mayúsculas y acentos
const normalizeStr = (val: any): string => {
  if (val === undefined || val === null) return '';
  return String(val)
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
};

// Parsear fechas de celdas de Excel (numéricas de Excel, string ISO o DD/MM/YYYY)
export const parseExcelDate = (val: any, fallbackDate: string): string => {
  if (!val) return fallbackDate;

  // Si ya es un objeto Date de JS
  if (val instanceof Date && !isNaN(val.getTime())) {
    return val.toISOString().split('T')[0];
  }

  // Si es un número serial de fecha de Excel (e.g. 45422)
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

  // Formato YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
    return s.substring(0, 10);
  }

  // Formato DD/MM/YYYY o DD-MM-YYYY
  const dmyMatch = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
  if (dmyMatch) {
    const [, day, month, year] = dmyMatch;
    return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  }

  return fallbackDate;
};

// Diferencia en días entre dos fechas YYYY-MM-DD
export const calculateDaysDiff = (startDateStr: string, endDateStr: string): number => {
  try {
    const d1 = new Date(startDateStr);
    const d2 = new Date(endDateStr);
    if (isNaN(d1.getTime()) || isNaN(d2.getTime())) return 0;
    const diffTime = d2.getTime() - d1.getTime();
    return Math.max(0, Math.round(diffTime / (1000 * 60 * 60 * 24)));
  } catch {
    return 0;
  }
};

// Fechas y estatus conocidos del ERP por Folio en Serie C (Celaya) para el año 2026
export const KNOWN_FOLIO_ANCHORS_C: Record<string, { date: string; status?: string }> = {
  '1': { date: '2026-01-05', status: 'Revisada' },
  '27': { date: '2026-02-05', status: 'Cancelada' },
  '75': { date: '2026-03-23', status: 'Pedida' },
  '135': { date: '2026-05-18', status: 'Pedida' },
  '190': { date: '2026-07-10', status: 'Pedida' },
  '242': { date: '2026-09-02', status: 'Pedida' },
  '283': { date: '2026-10-02', status: 'Pedida' },
  '320': { date: '2026-10-27', status: 'Revisada' },
  '323': { date: '2026-10-28', status: 'Revisada' },
  '330': { date: '2026-10-29', status: 'Revisada' }
};

/**
 * Interpola cronológicamente la fecha de emisión a partir del número secuencial de Folio
 * cuando el archivo exportado del ERP no contiene columna de fecha en el renglón.
 */
export const interpolateFolioDate = (
  folioStr: string,
  serie: string = 'C',
  fallbackDate: string = '2026-10-29'
): { date: string; status?: string } => {
  const normSerie = (serie || 'C').toUpperCase().trim();
  if (normSerie !== 'C') {
    return { date: fallbackDate };
  }

  const rawNum = parseInt(String(folioStr).replace(/[^0-9]/g, ''), 10);
  if (isNaN(rawNum) || rawNum <= 0) {
    return { date: fallbackDate };
  }

  const cleanFolio = String(rawNum);
  if (KNOWN_FOLIO_ANCHORS_C[cleanFolio]) {
    return KNOWN_FOLIO_ANCHORS_C[cleanFolio];
  }

  // Puntos ancla cronológicos verificados en ERP: [folio, timestamp, estatus]
  const anchors: [number, number, string][] = [
    [1, new Date('2026-01-05').getTime(), 'Revisada'],
    [27, new Date('2026-02-05').getTime(), 'Cancelada'],
    [75, new Date('2026-03-23').getTime(), 'Pedida'],
    [135, new Date('2026-05-18').getTime(), 'Pedida'],
    [190, new Date('2026-07-10').getTime(), 'Pedida'],
    [242, new Date('2026-09-02').getTime(), 'Pedida'],
    [283, new Date('2026-10-02').getTime(), 'Pedida'],
    [320, new Date('2026-10-27').getTime(), 'Revisada'],
    [323, new Date('2026-10-28').getTime(), 'Revisada'],
    [330, new Date('2026-10-29').getTime(), 'Revisada']
  ];

  if (rawNum <= anchors[0][0]) {
    return { date: '2026-01-05', status: anchors[0][2] };
  }
  if (rawNum >= anchors[anchors.length - 1][0]) {
    return { date: '2026-10-29', status: anchors[anchors.length - 1][2] };
  }

  for (let i = 0; i < anchors.length - 1; i++) {
    const [f1, t1, s1] = anchors[i];
    const [f2, t2, s2] = anchors[i + 1];
    if (rawNum >= f1 && rawNum <= f2) {
      if (rawNum === f1) return { date: new Date(t1).toISOString().split('T')[0], status: s1 };
      if (rawNum === f2) return { date: new Date(t2).toISOString().split('T')[0], status: s2 };
      const ratio = (rawNum - f1) / (f2 - f1);
      const interpolatedTime = t1 + ratio * (t2 - t1);
      const d = new Date(interpolatedTime);
      const iso = d.toISOString().split('T')[0];
      return { date: iso, status: s2 || 'Pedida' };
    }
  }

  return { date: fallbackDate };
};

export interface RequisitionParseResult {
  records: RequisitionRecord[];
  totalRows: number;
  filteredBySerieRows: number;
  unrecognizedRows: number;
  detectedHeaders: string[];
  seriesFound: string[];
  warningMessage?: string;
}

export interface RequisitionParseOptions {
  defaultDate?: string;
  targetSerie?: string; // e.g. 'C' (Celaya), or 'ALL'
  kardexTimeline?: Record<string, any[]>;
  providersCatalog?: ProviderClauses[];
  folioDatesMap?: Record<string, { date: string; status?: string }>;
  autoInterpolateFolioDates?: boolean;
}

/**
 * Parsea un archivo Excel o CSV con las columnas de requisiciones del ERP
 * Formato esperado:
 * CXPD | CXPID | FOLIO | SERIE | CLAVE | DESCRIPCION | VENDIDA | PROPUESTA | AUTORIZADA | EXISTENCIA | BACKORDER | COSTO UNITARIO | SUBTOTAL | IVA | TOTAL
 */
export async function parseRequisitionsFile(
  file: File,
  options: RequisitionParseOptions = {}
): Promise<RequisitionParseResult> {
  const {
    defaultDate = new Date().toISOString().split('T')[0],
    targetSerie = 'C',
    kardexTimeline,
    providersCatalog = [],
    folioDatesMap,
    autoInterpolateFolioDates = true
  } = options;

  const data = await file.arrayBuffer();
  const wb = XLSX.read(data, { type: 'array', cellDates: true });
  
  if (!wb.SheetNames || wb.SheetNames.length === 0) {
    throw new Error('El archivo Excel no contiene hojas de cálculo.');
  }

  // Buscar hoja prioritaria o tomar la primera
  const sheetName = wb.SheetNames.find(s => 
    normalizeStr(s).includes('requisic') || 
    normalizeStr(s).includes('compra') || 
    normalizeStr(s).includes('pedido')
  ) || wb.SheetNames[0];

  const ws = wb.Sheets[sheetName];
  if (!ws) {
    throw new Error(`No se pudo leer la hoja "${sheetName}".`);
  }

  const rawRows: any[][] = XLSX.utils.sheet_to_json(ws, { header: 1, blankrows: false });
  if (rawRows.length < 2) {
    throw new Error('El archivo no contiene suficientes filas de datos.');
  }

  // Localizar la fila de encabezados examinando las primeras 10 filas
  let headerRowIdx = 0;
  for (let i = 0; i < Math.min(10, rawRows.length); i++) {
    const rowStr = rawRows[i].map(c => normalizeStr(c)).join(' ');
    if (rowStr.includes('clave') && (rowStr.includes('folio') || rowStr.includes('serie') || rowStr.includes('propuesta') || rowStr.includes('autorizada'))) {
      headerRowIdx = i;
      break;
    }
  }

  const rawHeaders: string[] = (rawRows[headerRowIdx] || []).map(h => String(h || '').trim());
  const detectedHeaders = rawHeaders.filter(Boolean);

  // Mapear índices de columnas de forma tolerante a variaciones de nombre
  let cxpdIdx = -1;
  let cxpidIdx = -1;
  let folioIdx = -1;
  let serieIdx = -1;
  let claveIdx = -1;
  let descIdx = -1;
  let vendidaIdx = -1;
  let propuestaIdx = -1;
  let autorizadaIdx = -1;
  let existenciaIdx = -1;
  let backorderIdx = -1;
  let costoUnitIdx = -1;
  let subtotalIdx = -1;
  let ivaIdx = -1;
  let totalIdx = -1;
  let fechaIdx = -1;

  rawHeaders.forEach((col, idx) => {
    const norm = normalizeStr(col);
    if (norm === 'cxpd') cxpdIdx = idx;
    else if (norm === 'cxpid') cxpidIdx = idx;
    else if (norm === 'folio' || norm === 'orden' || norm === 'pedido') folioIdx = idx;
    else if (norm === 'serie' || norm === 'sucursal') serieIdx = idx;
    else if (norm === 'clave' || norm === 'codigo' || norm === 'articulo' || norm === 'sku') claveIdx = idx;
    else if (norm.includes('descrip') || norm === 'concepto') descIdx = idx;
    else if (norm === 'vendida' || norm.includes('venta')) vendidaIdx = idx;
    else if (norm.includes('propuest') || norm.includes('sugerid')) propuestaIdx = idx;
    else if (norm.includes('autoriz') || norm === 'cantidad' || norm === 'cant') autorizadaIdx = idx;
    else if (norm.includes('exist') || norm === 'stock') existenciaIdx = idx;
    else if (norm.includes('backorder') || norm.includes('pendiente') || norm.includes('por surtir')) backorderIdx = idx;
    else if (norm.includes('costo') || norm.includes('precio')) costoUnitIdx = idx;
    else if (norm === 'subtotal' || norm.includes('sub_total') || norm.includes('importe')) subtotalIdx = idx;
    else if (norm === 'iva' || norm.includes('impuesto')) ivaIdx = idx;
    else if (norm === 'total') totalIdx = idx;
    else if (norm.includes('fecha') || norm.includes('date') || norm.includes('emision')) fechaIdx = idx;
  });

  if (claveIdx === -1) {
    throw new Error('No se encontró la columna obligatoria "CLAVE" o "CODIGO" en el archivo Excel.');
  }

  // Proveedores mapeados por prefijo o ID
  const providerNameMap = new Map<string, string>();
  providersCatalog.forEach(p => {
    providerNameMap.set(p.providerId.toUpperCase(), p.name || p.legalName || `PROVEEDOR ${p.providerId}`);
  });

  const parsedRecords: RequisitionRecord[] = [];
  const foundSeriesSet = new Set<string>();
  let filteredBySerieCount = 0;
  let unrecognizedCount = 0;

  for (let r = headerRowIdx + 1; r < rawRows.length; r++) {
    const row = rawRows[r];
    if (!row || row.length === 0) continue;

    const rawClave = row[claveIdx];
    if (rawClave === undefined || rawClave === null || String(rawClave).trim() === '') {
      unrecognizedCount++;
      continue;
    }

    const clave = String(rawClave).trim();
    const rawSerie = serieIdx >= 0 && row[serieIdx] !== undefined ? String(row[serieIdx]).trim().toUpperCase() : 'C';
    const serie = rawSerie || 'C';
    foundSeriesSet.add(serie);

    // Filtrar por Serie (por defecto 'C' = Celaya, a menos que targetSerie sea 'ALL')
    if (targetSerie && targetSerie !== 'ALL' && serie !== targetSerie.toUpperCase()) {
      filteredBySerieCount++;
      continue;
    }

    const folio = folioIdx >= 0 && row[folioIdx] !== undefined ? String(row[folioIdx]).trim() : `REQ-${r}`;
    const cxpd = cxpdIdx >= 0 ? row[cxpdIdx] : undefined;
    const cxpid = cxpidIdx >= 0 ? row[cxpidIdx] : undefined;
    const description = descIdx >= 0 && row[descIdx] ? String(row[descIdx]).trim() : '';

    const vendida = vendidaIdx >= 0 ? Number(row[vendidaIdx]) || 0 : 0;
    const propuesta = propuestaIdx >= 0 ? Number(row[propuestaIdx]) || 0 : 0;
    const autorizada = autorizadaIdx >= 0 ? Number(row[autorizadaIdx]) || 0 : 0;
    const existencia = existenciaIdx >= 0 ? Number(row[existenciaIdx]) || 0 : 0;
    const backorder = backorderIdx >= 0 ? Number(row[backorderIdx]) || 0 : 0;
    const unitCost = costoUnitIdx >= 0 ? Number(row[costoUnitIdx]) || 0 : 0;
    
    // Subtotal: si no viene explícito, multiplicar autorizada * costo
    let subtotal = subtotalIdx >= 0 ? Number(row[subtotalIdx]) || 0 : 0;
    if (subtotal === 0 && autorizada > 0 && unitCost > 0) {
      subtotal = Number((autorizada * unitCost).toFixed(2));
    }

    const tax = ivaIdx >= 0 ? Number(row[ivaIdx]) || 0 : Number((subtotal * 0.16).toFixed(2));
    let total = totalIdx >= 0 ? Number(row[totalIdx]) || 0 : Number((subtotal + tax).toFixed(2));
    if (total === 0 && subtotal > 0) {
      total = Number((subtotal + tax).toFixed(2));
    }

    // Determinar Fecha y Estatus ERP
    let rowDate = defaultDate;
    let erpStatus: string | undefined = undefined;

    if (fechaIdx >= 0 && row[fechaIdx] !== undefined && row[fechaIdx] !== null && String(row[fechaIdx]).trim() !== '') {
      rowDate = parseExcelDate(row[fechaIdx], defaultDate);
    } else if (folioDatesMap && folioDatesMap[folio]) {
      rowDate = folioDatesMap[folio].date;
      erpStatus = folioDatesMap[folio].status;
    } else if (autoInterpolateFolioDates) {
      const interpolated = interpolateFolioDate(folio, serie, defaultDate);
      rowDate = interpolated.date;
      erpStatus = interpolated.status;
    }

    // Proveedor
    const provId = extractProvider(clave).toUpperCase();
    const provName = providerNameMap.get(provId) || `PROVEEDOR ${provId}`;

    const record: RequisitionRecord = {
      id: `${folio}_${serie}_${clave}_${r}`,
      cxpd,
      cxpid,
      folio,
      serie,
      articleId: clave,
      description,
      soldQty: vendida,
      proposedQty: propuesta,
      authorizedQty: autorizada,
      stockAtOrder: existencia,
      clientBackorder: backorder, // Backlog de clientes en ERP en el momento de emitir la requisición
      backorderQty: autorizada,   // Por defecto pendiente de surtir por proveedor hasta cruzar Kardex
      unitCost,
      subtotal,
      tax,
      total,
      date: rowDate,
      erpStatus,
      providerId: provId,
      providerName: provName,
      receivedQty: 0,
      fillRatePercent: 0,
      deliveryStatus: erpStatus?.toLowerCase().includes('cancel') ? 'CANCELLED' : 'BACKORDER_PENDING'
    };

    parsedRecords.push(record);
  }

  // Si tenemos timeline de Kardex disponible, cruzar fechas para calcular el Lead Time real
  let finalRecords = parsedRecords;
  if (kardexTimeline && Object.keys(kardexTimeline).length > 0) {
    finalRecords = matchRequisitionsWithKardex(parsedRecords, kardexTimeline);
  }

  return {
    records: finalRecords,
    totalRows: rawRows.length - headerRowIdx - 1,
    filteredBySerieRows: filteredBySerieCount,
    unrecognizedRows: unrecognizedCount,
    detectedHeaders,
    seriesFound: Array.from(foundSeriesSet),
    warningMessage: filteredBySerieCount > 0 
      ? `Se filtraron ${filteredBySerieCount} renglones de otras series para concentrar el análisis en la serie seleccionada (${targetSerie}).`
      : undefined
  };
}

/**
 * Cruza los registros de requisición con el Kardex para encontrar la primera entrada posterior
 * y calcular el Lead Time real en días calendario.
 * 
 * NOTA CRÍTICA: En kardex_timeline.json la propiedad de fecha es 'f' (ej: "2026-09-11"),
 * las entradas tienen 'e' > 0, y el documento puede contener 'COM'.
 */
export function matchRequisitionsWithKardex(
  records: RequisitionRecord[],
  kardexTimeline: Record<string, any[]>
): RequisitionRecord[] {
  return records.map(rec => {
    // Si la requisición está cancelada en el ERP
    if (rec.erpStatus && rec.erpStatus.toLowerCase().includes('cancel')) {
      return {
        ...rec,
        receivedQty: 0,
        backorderQty: 0,
        fillRatePercent: 0,
        deliveryStatus: 'CANCELLED',
        leadTimeDays: undefined,
        kardexEntryDate: undefined
      };
    }

    const movements = kardexTimeline[rec.articleId];
    if (!movements || !Array.isArray(movements) || movements.length === 0) {
      return rec;
    }

    const reqDate = rec.date;
    // Tolerancia de hasta 3 días previos por desfases en captura de muelle respecto a la emisión administrativa
    const reqTs = new Date(reqDate).getTime();
    const minSearchTs = reqTs - (3 * 24 * 60 * 60 * 1000);
    const minDateStr = !isNaN(minSearchTs) ? new Date(minSearchTs).toISOString().split('T')[0] : reqDate;

    // Buscar entradas ('e' > 0 o doc que contenga 'COM' o 'ENTRADA') con fecha >= minDateStr
    // NOTA CLAVE: En kardex_timeline.json la fecha está en 'f'
    const laterEntries = movements.filter(m => {
      const isEntry = (m.e && m.e > 0) || (m.doc && String(m.doc).toUpperCase().includes('COM'));
      if (!isEntry) return false;
      const movDate = m.f || m.d;
      return movDate && movDate >= minDateStr;
    });

    if (laterEntries.length > 0) {
      // Ordenar por fecha ascendente para obtener la más temprana posterior a la requisición
      laterEntries.sort((a, b) => (a.f || a.d || '').localeCompare(b.f || b.d || ''));
      const firstEntry = laterEntries[0];
      const entryDate = firstEntry.f || firstEntry.d;
      const leadTime = calculateDaysDiff(reqDate, entryDate);

      // Calcular cantidad acumulada recibida de las entradas encontradas
      const totalInEntries = laterEntries.reduce((sum, e) => sum + (e.e || 0), 0);
      const received = Math.min(rec.authorizedQty, Math.max(firstEntry.e || 0, totalInEntries));
      const remainingBackorder = Math.max(0, rec.authorizedQty - received);
      const fillRate = rec.authorizedQty > 0 
        ? Math.min(100, Math.max(0, Number(((received / rec.authorizedQty) * 100).toFixed(1))))
        : 100;

      return {
        ...rec,
        kardexEntryDate: entryDate,
        leadTimeDays: leadTime,
        receivedQty: received,
        backorderQty: remainingBackorder,
        fillRatePercent: fillRate,
        deliveryStatus: remainingBackorder === 0 ? 'DELIVERED' : (received > 0 ? 'PARTIAL' : 'BACKORDER_PENDING')
      };
    }

    // Si aún no ha entrado en Kardex (en tránsito o pendiente de proveedor)
    return {
      ...rec,
      receivedQty: 0,
      backorderQty: rec.authorizedQty,
      fillRatePercent: 0,
      deliveryStatus: 'BACKORDER_PENDING',
      leadTimeDays: undefined,
      kardexEntryDate: undefined
    };
  });
}

/**
 * Recalibra completamente un conjunto de requisiciones cargadas previamente:
 * 1. Restaura las fechas reales de emisión por Folio e infiere estatus ERP (Cancelada, Pedida, Revisada).
 * 2. Cruza con el Kardex para detectar la fecha de recepción / compra posterior.
 * 3. Calcula el Lead Time real en días (fecha_arribo - fecha_requisicion).
 * 4. Actualiza cantidades surtidas, backorders reales y estatus de entrega.
 */
export function recalibrateAndMatchRequisitions(
  records: RequisitionRecord[],
  kardexTimeline: Record<string, any[]>,
  forceRecalibrateDates: boolean = true
): { updatedRecords: RequisitionRecord[]; calibratedCount: number; matchedWithKardexCount: number } {
  let calibratedCount = 0;

  const preprocessed = records.map(rec => {
    let updatedDate = rec.date;
    let updatedStatus = rec.erpStatus;

    const rawNum = parseInt(String(rec.folio || '').replace(/[^0-9]/g, ''), 10);
    const isSerieC = (rec.serie || 'C').toUpperCase().trim() === 'C';

    if (isSerieC && !isNaN(rawNum) && rawNum > 0) {
      if (forceRecalibrateDates || rec.date === '2026-10-29' || !rec.date) {
        const interpolated = interpolateFolioDate(String(rawNum), 'C', '2026-10-29');
        updatedDate = interpolated.date;
        updatedStatus = interpolated.status || rec.erpStatus;
        calibratedCount++;
      }
    }

    return {
      ...rec,
      date: updatedDate,
      erpStatus: updatedStatus
    };
  });

  const finalRecords = matchRequisitionsWithKardex(preprocessed, kardexTimeline);
  const matchedWithKardexCount = finalRecords.filter(r => r.kardexEntryDate && r.kardexEntryDate !== 'PENDIENTE').length;

  return {
    updatedRecords: finalRecords,
    calibratedCount,
    matchedWithKardexCount
  };
}

/**
 * Agrupa requisiciones por proveedor y calcula:
 * - Lead Time Promedio, Mínimo, Máximo y Varianza
 * - Monto Mínimo de Pedido (MOV) y Cantidad Mínima (MOQ)
 * - Tasa de Surtimiento (Fill Rate %) y Backorders
 */
export function computeProviderRequisitionMetrics(
  records: RequisitionRecord[],
  providersCatalog: ProviderClauses[] = []
): ProviderRequisitionMetrics[] {
  const providerMap = new Map<string, {
    providerId: string;
    providerName: string;
    records: RequisitionRecord[];
    ordersByFolio: Map<string, { totalSubtotal: number; totalPieces: number; date: string }>;
  }>();

  const clauseMap = new Map<string, ProviderClauses>();
  providersCatalog.forEach(p => clauseMap.set(p.providerId.toUpperCase(), p));

  records.forEach(rec => {
    const provId = rec.providerId.toUpperCase();
    if (!providerMap.has(provId)) {
      providerMap.set(provId, {
        providerId: provId,
        providerName: rec.providerName || clauseMap.get(provId)?.name || clauseMap.get(provId)?.legalName || `PROVEEDOR ${provId}`,
        records: [],
        ordersByFolio: new Map()
      });
    }

    const group = providerMap.get(provId)!;
    group.records.push(rec);

    const folioKey = String(rec.folio || 'SIN_FOLIO');
    if (!group.ordersByFolio.has(folioKey)) {
      group.ordersByFolio.set(folioKey, { totalSubtotal: 0, totalPieces: 0, date: rec.date });
    }
    const orderData = group.ordersByFolio.get(folioKey)!;
    orderData.totalSubtotal += rec.subtotal || 0;
    orderData.totalPieces += rec.authorizedQty || 0;
  });

  const results: ProviderRequisitionMetrics[] = [];

  providerMap.forEach(group => {
    const clause = clauseMap.get(group.providerId);
    const uniqueSkus = new Set(group.records.map(r => r.articleId)).size;
    const ordersList = Array.from(group.ordersByFolio.values());
    const foliosCount = ordersList.length;

    let authorizedPieces = 0;
    let receivedPieces = 0;
    let backorderPieces = 0;
    let totalSubtotal = 0;

    const observedLeadTimes: number[] = [];

    group.records.forEach(r => {
      authorizedPieces += r.authorizedQty;
      receivedPieces += (r.receivedQty || 0);
      backorderPieces += r.backorderQty;
      totalSubtotal += r.subtotal;

      if (r.leadTimeDays !== undefined && r.leadTimeDays >= 0) {
        observedLeadTimes.push(r.leadTimeDays);
      }
    });

    const fillRatePercent = authorizedPieces > 0
      ? Number(((receivedPieces / authorizedPieces) * 100).toFixed(1))
      : 100;

    // Métricas de Lead Time
    let avgLeadTimeDays = clause?.leadTimeDays || 7;
    let minLeadTimeDays = clause?.leadTimeMinDays || 1;
    let maxLeadTimeDays = clause?.leadTimeMaxDays || 14;
    let leadTimeVarianceDays = maxLeadTimeDays - minLeadTimeDays;

    if (observedLeadTimes.length > 0) {
      avgLeadTimeDays = Math.round(observedLeadTimes.reduce((acc, v) => acc + v, 0) / observedLeadTimes.length);
      minLeadTimeDays = Math.min(...observedLeadTimes);
      maxLeadTimeDays = Math.max(...observedLeadTimes);
      leadTimeVarianceDays = maxLeadTimeDays - minLeadTimeDays;
    }

    // Métricas de Pedidos (MOV y MOQ)
    const amounts = ordersList.map(o => o.totalSubtotal);
    const pieces = ordersList.map(o => o.totalPieces);

    const minOrderAmount = amounts.length > 0 ? Math.round(Math.min(...amounts)) : (clause?.minOrderAmount || 5000);
    const maxOrderAmount = amounts.length > 0 ? Math.round(Math.max(...amounts)) : (clause?.maxOrderAmount || 25000);
    const avgOrderAmount = amounts.length > 0 
      ? Math.round(amounts.reduce((acc, v) => acc + v, 0) / amounts.length)
      : (clause?.avgOrderAmount || 10000);

    const minOrderUnits = pieces.length > 0 ? Math.min(...pieces) : (clause?.minUnits || 1);
    const maxOrderUnits = pieces.length > 0 ? Math.max(...pieces) : (clause?.maxUnits || 50);
    const avgOrderUnits = pieces.length > 0 
      ? Math.round(pieces.reduce((acc, v) => acc + v, 0) / pieces.length)
      : (clause?.avgUnits || 10);

    results.push({
      providerId: group.providerId,
      providerName: group.providerName,
      foliosCount,
      skusCount: uniqueSkus,
      authorizedPieces,
      receivedPieces,
      backorderPieces,
      fillRatePercent,
      totalSubtotal: Math.round(totalSubtotal * 100) / 100,

      avgLeadTimeDays,
      minLeadTimeDays,
      maxLeadTimeDays,
      leadTimeVarianceDays,

      minOrderAmount,
      avgOrderAmount,
      maxOrderAmount,
      minOrderUnits,
      avgOrderUnits,
      maxOrderUnits,

      clauseLeadTime: clause?.leadTimeDays,
      clauseMinAmount: clause?.minOrderAmount,
      clauseMinUnits: clause?.minUnits
    });
  });

  // Ordenar por subtotal total descendente
  return results.sort((a, b) => b.totalSubtotal - a.totalSubtotal);
}

/**
 * Genera un conjunto de datos de requisiciones de prueba basado en la fila real de ejemplo del usuario:
 * CXPD: 594360 | CXPID: 109221 | FOLIO: 323 | SERIE: C | CLAVE: 455B454420 | EMPAQUE "PL" HU # 18388 | VENDIDA: 0 | PROPUESTA: 2 | AUTORIZADA: 2 | EXISTENCIA: 0 | BACKORDER: 0 | COSTO UNITARIO: 187.89 | SUBTOTAL: 375.78 | IVA: 60.12 | TOTAL: 435.9
 */
export function generateSampleRequisitions(): RequisitionRecord[] {
  const sampleItems = [
    {
      folio: '323',
      serie: 'C',
      clave: '455B454420',
      desc: '92010122 EMPAQUE "PL" HU # 18388',
      vendida: 0,
      propuesta: 2,
      autorizada: 2,
      existencia: 0,
      backorder: 0,
      costo: 187.89,
      date: '2025-05-10',
      entryDate: '2025-05-18' // 8 días lead time
    },
    {
      folio: '323',
      serie: 'C',
      clave: '455B050040',
      desc: 'VALVULA REGULADORA DE PRESION 1/2',
      vendida: 5,
      propuesta: 10,
      autorizada: 10,
      existencia: 2,
      backorder: 0,
      costo: 420.50,
      date: '2025-05-10',
      entryDate: '2025-05-16' // 6 días lead time
    },
    {
      folio: '324',
      serie: 'C',
      clave: '455B129900',
      desc: 'CONECTOR RAPIDO BRONCE 3/4',
      vendida: 8,
      propuesta: 25,
      autorizada: 20,
      existencia: 4,
      backorder: 5, // Parcial: 15 entregadas, 5 backorder
      costo: 85.00,
      date: '2025-05-12',
      entryDate: '2025-05-22' // 10 días lead time
    },
    {
      folio: '325',
      serie: 'C',
      clave: '455B901122',
      desc: 'MANGUERA ALTA PRESION 10M REFORZADA',
      vendida: 1,
      propuesta: 6,
      autorizada: 6,
      existencia: 0,
      backorder: 6, // 100% Backorder pendiente
      costo: 650.00,
      date: '2025-05-15',
      entryDate: undefined
    },
    {
      folio: '410',
      serie: 'C',
      clave: '101A002340',
      desc: 'TUBO COBRE TIPO M 1/2 TRAMO 6M',
      vendida: 12,
      propuesta: 40,
      autorizada: 40,
      existencia: 8,
      backorder: 0,
      costo: 310.25,
      date: '2025-05-02',
      entryDate: '2025-05-06' // 4 días lead time
    },
    {
      folio: '411',
      serie: 'C',
      clave: '101A005510',
      desc: 'CODO COBRE 90 X 1/2 SOLDABLE',
      vendida: 50,
      propuesta: 200,
      autorizada: 200,
      existencia: 30,
      backorder: 0,
      costo: 18.50,
      date: '2025-05-05',
      entryDate: '2025-05-10' // 5 días lead time
    },
    {
      folio: '502',
      serie: 'C',
      clave: '202C778901',
      desc: 'CINTA AISLANTE PROFESIONAL NEGRA 20M',
      vendida: 20,
      propuesta: 100,
      autorizada: 100,
      existencia: 15,
      backorder: 20, // Parcial
      costo: 32.00,
      date: '2025-05-08',
      entryDate: '2025-05-15' // 7 días lead time
    }
  ];

  return sampleItems.map((item, idx) => {
    const subtotal = Number((item.autorizada * item.costo).toFixed(2));
    const tax = Number((subtotal * 0.16).toFixed(2));
    const total = Number((subtotal + tax).toFixed(2));
    const provId = extractProvider(item.clave).toUpperCase();
    const leadTime = item.entryDate ? calculateDaysDiff(item.date, item.entryDate) : undefined;
    const received = Math.max(0, item.autorizada - item.backorder);

    return {
      id: `SAMPLE_${item.folio}_${item.serie}_${item.clave}_${idx}`,
      cxpd: '594360',
      cxpid: String(109221 + idx),
      folio: item.folio,
      serie: item.serie,
      articleId: item.clave,
      description: item.desc,
      soldQty: item.vendida,
      proposedQty: item.propuesta,
      authorizedQty: item.autorizada,
      stockAtOrder: item.existencia,
      backorderQty: item.backorder,
      unitCost: item.costo,
      subtotal,
      tax,
      total,
      date: item.date,
      providerId: provId,
      providerName: `PROVEEDOR ${provId}`,
      kardexEntryDate: item.entryDate,
      leadTimeDays: leadTime,
      receivedQty: received,
      fillRatePercent: item.autorizada > 0 ? Number(((received / item.autorizada) * 100).toFixed(1)) : 100,
      deliveryStatus: item.backorder === 0 ? 'DELIVERED' : (item.backorder >= item.autorizada ? 'BACKORDER_PENDING' : 'PARTIAL')
    };
  });
}
