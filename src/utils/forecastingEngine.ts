import type { InventoryRecord } from '../types';

export interface ForecastPoint {
  monthIndex: number;
  monthKey: string;
  monthName: string;
  fullMonthName: string;
  projectedUnits: number;
  lowBound: number;
  highBound: number;
  seasonalFactor?: number;
}

export interface HistoricalPoint {
  monthKey: string;
  monthName: string;
  fullMonthName: string;
  sales: number; // Métrica activa usada para la curva principal de pronóstico
  
  // Desglose de salidas
  ventasLocales?: number; // Ventas Mostrador / Factura en la plaza
  traspasosSalida?: number; // Traspasos enviados a otras sucursales (León, Querétaro, etc.)
  totalSalidas?: number; // Demanda Total (ventasLocales + traspasosSalida)
  
  // Desglose de entradas
  entradasCompras?: number; // Compras a proveedor
  entradasTraspaso?: number; // Traspasos recibidos
  totalEntradas?: number; // Total entradas al almacén
  
  saldoReal?: number; // Saldo de existencias al cierre del mes
  hasMovements?: boolean; // True si el mes tuvo movimientos reales
  isCurrentMonth?: boolean;
}

export interface ArticleHistoricalSummary {
  firstMovementDate: string;
  lastMovementDate: string;
  totalYears: number;
  totalEntradas: number;
  totalSalidas: number;
  totalVentasLocales: number;
  totalTraspasosSalida: number;
  totalCompras: number;
  totalTraspasosEntrada: number;
  currentRealStock: number;
  transfersByDestination: { destination: string; pieces: number }[];
  annualBreakdown: {
    year: number;
    entradas: number;
    ventasLocales: number;
    traspasosSalida: number;
    totalSalidas: number;
    closingStock: number;
  }[];
}

export interface ForecastResult {
  articleId: string;
  description: string;
  historicalTotal: number;
  avgMonthlyDemand: number;
  historicalSeries: HistoricalPoint[];
  historicalSummary?: ArticleHistoricalSummary;
  seasonalIndices: { monthNum: number; monthName: string; factor: number; isPeak: boolean }[];
  forecasts: {
    movingAverage: ForecastPoint[];
    exponentialSmoothing: ForecastPoint[];
    seasonalHoltWinters: ForecastPoint[];
  };
  demandType: 'TOTAL' | 'LOCAL' | 'TRANSFERS';
  historySpanMonths: number;
}

export const MONTH_NAMES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
];

export const MONTH_SHORT = [
  'Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun',
  'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'
];

/**
 * Procesa todos los movimientos de Kardex multianual de un artículo (2015-2026),
 * separando rigurosamente ventas locales de traspasos a otras plazas, entradas y saldos.
 */
export function processArticleKardexMovements(
  _sku: string,
  movements: any[] = []
): {
  monthlyMap: Map<string, {
    monthKey: string;
    year: number;
    monthNum: number;
    ventasLocales: number;
    traspasosSalida: number;
    totalSalidas: number;
    entradasCompras: number;
    entradasTraspaso: number;
    totalEntradas: number;
    saldoReal: number;
  }>;
  summary: ArticleHistoricalSummary;
  firstYear: number;
  lastYear: number;
} {
  let totalEntradas = 0;
  let totalSalidas = 0;
  let totalVentasLocales = 0;
  let totalTraspasosSalida = 0;
  let totalCompras = 0;
  let totalTraspasosEntrada = 0;

  const destMap = new Map<string, number>();
  const yearMap = new Map<number, { year: number; entradas: number; ventasLocales: number; traspasosSalida: number; totalSalidas: number; closingStock: number }>();
  const monthlyMap = new Map<string, {
    monthKey: string;
    year: number;
    monthNum: number;
    ventasLocales: number;
    traspasosSalida: number;
    totalSalidas: number;
    entradasCompras: number;
    entradasTraspaso: number;
    totalEntradas: number;
    saldoReal: number;
  }>();

  let firstYear = 2026;
  let lastYear = 2026;
  let firstDate = '';
  let lastDate = '';
  let lastClosingStock = 0;

  if (Array.isArray(movements) && movements.length > 0) {
    firstDate = movements[0]?.f || '';
    lastDate = movements[movements.length - 1]?.f || '';
    lastClosingStock = movements[movements.length - 1]?.real ?? 0;

    movements.forEach(x => {
      const f = x.f || (x.y ? `${x.y}-01-01` : '');
      if (!f) return;
      const y = parseInt(f.slice(0, 4), 10);
      const mNum = parseInt(f.slice(5, 7), 10);
      const mKey = f.slice(0, 7);

      if (y < firstYear) firstYear = y;
      if (y > lastYear) lastYear = y;

      const e = Number(x.e) || 0;
      const s = Number(x.s) || 0;

      const doc = String(x.doc || '').trim().toUpperCase();
      // Transferencia saliente: documento TRANSFERENCIA, o sin doc pero con destino especificado (ej. LEON, QUERETARO, NOVOPARK)
      const isTransOut = s > 0 && (doc === 'TRANSFERENCIA' || (!doc && !!(x.dest && x.dest.trim() !== '')));
      // Transferencia entrante: proviene de otra sucursal
      const isTransIn = e > 0 && (doc === 'TRANSFERENCIA' || !!(x.orig && x.dest && x.orig !== x.dest || (x.dest === 'CELAYA' && x.orig)));

      totalEntradas += e;
      totalSalidas += s;

      if (s > 0) {
        if (isTransOut) {
          totalTraspasosSalida += s;
          const d = x.dest.trim().toUpperCase();
          destMap.set(d, (destMap.get(d) || 0) + s);
        } else {
          totalVentasLocales += s;
        }
      }

      if (e > 0) {
        if (isTransIn) {
          totalTraspasosEntrada += e;
        } else {
          totalCompras += e;
        }
      }

      // Desglose por Año
      if (!yearMap.has(y)) {
        yearMap.set(y, { year: y, entradas: 0, ventasLocales: 0, traspasosSalida: 0, totalSalidas: 0, closingStock: x.real ?? 0 });
      }
      const yr = yearMap.get(y)!;
      yr.entradas += e;
      yr.totalSalidas += s;
      if (isTransOut) yr.traspasosSalida += s;
      else yr.ventasLocales += s;
      if (x.real !== undefined) yr.closingStock = x.real;

      // Desglose por Mes (YYYY-MM)
      if (!monthlyMap.has(mKey)) {
        monthlyMap.set(mKey, {
          monthKey: mKey,
          year: y,
          monthNum: mNum,
          ventasLocales: 0,
          traspasosSalida: 0,
          totalSalidas: 0,
          entradasCompras: 0,
          entradasTraspaso: 0,
          totalEntradas: 0,
          saldoReal: x.real ?? 0
        });
      }
      const mo = monthlyMap.get(mKey)!;
      mo.totalEntradas += e;
      mo.totalSalidas += s;
      if (isTransOut) mo.traspasosSalida += s;
      else mo.ventasLocales += s;
      if (isTransIn) mo.entradasTraspaso += e;
      else mo.entradasCompras += e;
      if (x.real !== undefined) mo.saldoReal = x.real;
    });
  }

  const transfersByDestination = Array.from(destMap.entries())
    .map(([destination, pieces]) => ({ destination, pieces }))
    .sort((a, b) => b.pieces - a.pieces);

  const annualBreakdown = Array.from(yearMap.values()).sort((a, b) => a.year - b.year);

  const summary: ArticleHistoricalSummary = {
    firstMovementDate: firstDate,
    lastMovementDate: lastDate,
    totalYears: Math.max(1, lastYear - firstYear + 1),
    totalEntradas,
    totalSalidas,
    totalVentasLocales,
    totalTraspasosSalida,
    totalCompras,
    totalTraspasosEntrada,
    currentRealStock: lastClosingStock,
    transfersByDestination,
    annualBreakdown
  };

  return {
    monthlyMap,
    summary,
    firstYear,
    lastYear
  };
}

/**
 * Calcula los índices de estacionalidad mensual a partir de la serie
 */
export function calculateSeasonalIndices(series: { monthNum: number; sales: number }[]) {
  if (!series || series.length === 0) {
    return MONTH_NAMES.map((name, i) => ({
      monthNum: i + 1,
      monthName: name,
      factor: 1.0,
      isPeak: false
    }));
  }

  const monthSums: Record<number, { sum: number; count: number }> = {};
  for (let m = 1; m <= 12; m++) {
    monthSums[m] = { sum: 0, count: 0 };
  }

  let totalSales = 0;
  let totalCount = 0;

  series.forEach(item => {
    if (item.monthNum >= 1 && item.monthNum <= 12) {
      monthSums[item.monthNum].sum += item.sales;
      monthSums[item.monthNum].count += 1;
      totalSales += item.sales;
      totalCount += 1;
    }
  });

  const overallAvg = totalCount > 0 ? (totalSales / totalCount) : 1;

  return MONTH_NAMES.map((name, i) => {
    const mNum = i + 1;
    const entry = monthSums[mNum];
    const monthAvg = entry.count > 0 ? (entry.sum / entry.count) : overallAvg;
    const factor = overallAvg > 0 ? (monthAvg / overallAvg) : 1.0;
    
    return {
      monthNum: mNum,
      monthName: name,
      factor: Math.round(factor * 100) / 100,
      isPeak: factor >= 1.25
    };
  });
}

/**
 * Genera el pronóstico integral conectando el historial real (multianual o ventana seleccionada)
 * con la proyección futura de demanda.
 * 
 * Regla de Oro: Si en un mes no hubo movimientos, el valor es rigurosamente CERO (0).
 */
export function generateDemandForecast(
  record: InventoryRecord,
  kardexMovements: any[] = [],
  horizonMonths: number = 12,
  historySpanMonths: number = 12, // 12, 24, 36, 60 o 999 (todos)
  demandType: 'TOTAL' | 'LOCAL' | 'TRANSFERS' = 'TOTAL'
): ForecastResult {
  const today = new Date(2026, 9, 1); // Octubre 2026 (mes base actual en WMS)
  const currentYear = today.getFullYear();
  const currentMonthIdx = today.getMonth(); // 9 = Octubre

  const { monthlyMap, summary, firstYear } = processArticleKardexMovements(record.id, kardexMovements);

  // 1. Determinar cuántos meses hacia atrás se van a graficar
  let totalHistoricalMonths = historySpanMonths;
  if (historySpanMonths === 999) {
    // Desde enero del primer año registrado (ej. 2015) hasta octubre 2026
    const totalYears = Math.max(1, currentYear - firstYear + 1);
    totalHistoricalMonths = (totalYears * 12) - (11 - currentMonthIdx);
  }

  // 2. Construir la serie cronológica mes a mes (t = -(totalHistoricalMonths-1) hasta t = 0)
  const historicalSeries: HistoricalPoint[] = [];

  for (let offset = totalHistoricalMonths - 1; offset >= 0; offset--) {
    const d = new Date(currentYear, currentMonthIdx - offset, 1);
    const y = d.getFullYear();
    const mIdx = d.getMonth();
    const mNum = mIdx + 1;
    const monthKey = `${y}-${String(mNum).padStart(2, '0')}`;
    const shortLabel = `${MONTH_SHORT[mIdx]} '${String(y).slice(-2)}`;
    const fullLabel = `${MONTH_NAMES[mIdx]} ${y}`;

    let ventasLocales = 0;
    let traspasosSalida = 0;
    let totalSalidas = 0;
    let entradasCompras = 0;
    let entradasTraspaso = 0;
    let totalEntradas = 0;
    let saldoReal = 0;
    let hasMovements = false;

    if (monthlyMap.has(monthKey)) {
      const entry = monthlyMap.get(monthKey)!;
      ventasLocales = entry.ventasLocales;
      traspasosSalida = entry.traspasosSalida;
      totalSalidas = entry.totalSalidas;
      entradasCompras = entry.entradasCompras;
      entradasTraspaso = entry.entradasTraspaso;
      totalEntradas = entry.totalEntradas;
      saldoReal = entry.saldoReal;
      hasMovements = true;
    } else {
      // SI NO HAY MOVIMIENTOS: Se va exactamente a CERO (0)
      ventasLocales = 0;
      traspasosSalida = 0;
      totalSalidas = 0;
      entradasCompras = 0;
      entradasTraspaso = 0;
      totalEntradas = 0;
      saldoReal = 0;
      hasMovements = false;
    }

    // Seleccionar métrica de demanda para la curva principal
    let activeSales = totalSalidas;
    if (demandType === 'LOCAL') activeSales = ventasLocales;
    else if (demandType === 'TRANSFERS') activeSales = traspasosSalida;

    historicalSeries.push({
      monthKey,
      monthName: shortLabel,
      fullMonthName: fullLabel,
      sales: activeSales,
      ventasLocales,
      traspasosSalida,
      totalSalidas,
      entradasCompras,
      entradasTraspaso,
      totalEntradas,
      saldoReal,
      hasMovements,
      isCurrentMonth: offset === 0
    });
  }

  // 3. Índices estacionales calculados sobre la serie activa
  const seasonalSeries = historicalSeries.map(h => {
    const parts = h.monthKey.split('-');
    const mNum = parseInt(parts[1], 10);
    return { monthNum: mNum, sales: h.sales };
  });
  const seasonalIndices = calculateSeasonalIndices(seasonalSeries);

  // 4. Promedios y bases matemáticas para pronósticos
  const salesArray = historicalSeries.map(h => h.sales);
  const totalSales = salesArray.reduce((acc, v) => acc + v, 0);
  
  // Promedio mensual en la ventana
  const avgMonthly = salesArray.length > 0 ? (totalSales / salesArray.length) : 0;

  // Media móvil de los últimos 3 meses
  const last3 = salesArray.slice(-3);
  const maBase = last3.length > 0 ? (last3.reduce((a, b) => a + b, 0) / last3.length) : avgMonthly;

  // Suavizamiento exponencial ponderado
  let sesBase = salesArray.length > 0 ? salesArray[0] : avgMonthly;
  const alpha = 0.35;
  for (let i = 1; i < salesArray.length; i++) {
    sesBase = alpha * salesArray[i] + (1 - alpha) * sesBase;
  }

  // 5. Proyecciones futuras para los próximos N meses
  const maForecast: ForecastPoint[] = [];
  const sesForecast: ForecastPoint[] = [];
  const seasonalForecast: ForecastPoint[] = [];

  for (let h = 1; h <= horizonMonths; h++) {
    const targetDate = new Date(currentYear, currentMonthIdx + h, 1);
    const targetY = targetDate.getFullYear();
    const targetMonthIdx = targetDate.getMonth();
    const targetMNum = targetMonthIdx + 1;
    const targetMonthKey = `${targetY}-${String(targetMNum).padStart(2, '0')}`;
    const targetMonthName = `${MONTH_SHORT[targetMonthIdx]} '${String(targetY).slice(-2)}`;
    const targetFullMonthName = `${MONTH_NAMES[targetMonthIdx]} ${targetY}`;
    const seasonalFactor = seasonalIndices[targetMonthIdx]?.factor || 1.0;

    // A) Media Móvil
    const maVal = Math.max(0, Math.round(maBase));
    maForecast.push({
      monthIndex: h,
      monthKey: targetMonthKey,
      monthName: targetMonthName,
      fullMonthName: targetFullMonthName,
      projectedUnits: maVal,
      lowBound: Math.max(0, Math.round(maVal * 0.8)),
      highBound: Math.round(maVal * 1.25),
      seasonalFactor
    });

    // B) Suavizamiento Exponencial Simple
    const sesVal = Math.max(0, Math.round(sesBase));
    sesForecast.push({
      monthIndex: h,
      monthKey: targetMonthKey,
      monthName: targetMonthName,
      fullMonthName: targetFullMonthName,
      projectedUnits: sesVal,
      lowBound: Math.max(0, Math.round(sesVal * 0.75)),
      highBound: Math.round(sesVal * 1.3),
      seasonalFactor
    });

    // C) Holt-Winters Estacional
    const seasonalVal = Math.max(0, Math.round(sesBase * seasonalFactor));
    seasonalForecast.push({
      monthIndex: h,
      monthKey: targetMonthKey,
      monthName: targetMonthName,
      fullMonthName: targetFullMonthName,
      projectedUnits: seasonalVal,
      lowBound: Math.max(0, Math.round(seasonalVal * 0.7)),
      highBound: Math.round(seasonalVal * 1.35),
      seasonalFactor
    });
  }

  return {
    articleId: record.id,
    description: record.description,
    historicalTotal: Math.round(totalSales * 100) / 100,
    avgMonthlyDemand: Math.round(avgMonthly * 100) / 100,
    historicalSeries,
    historicalSummary: summary,
    seasonalIndices,
    forecasts: {
      movingAverage: maForecast,
      exponentialSmoothing: sesForecast,
      seasonalHoltWinters: seasonalForecast
    },
    demandType,
    historySpanMonths
  };
}
