import type { InventoryRecord } from '../types';

export const extractProvider = (id: string): string => {
  if (!id) return 'UNKNOWN';
  return id.length >= 4 ? id.substring(0, 4) : id;
};

export const computeTheoreticalStock = (initial: number, entries: number, exits: number): number => {
  return initial + entries - exits;
};

/**
 * Obtiene el stock efectivo de un artículo:
 * Si cuenta con inventario físico auditado (no nulo ni indefinido), usa physicalStock;
 * de lo contrario, recurre al stock teórico del sistema.
 */
export const getEffectiveStock = (
  record: { physicalStock?: number | null; theoreticalStock?: number | null; initialStock?: number } | null | undefined
): number => {
  if (!record) return 0;
  if (record.physicalStock !== null && record.physicalStock !== undefined && !isNaN(record.physicalStock)) {
    return record.physicalStock;
  }
  if (record.theoreticalStock !== null && record.theoreticalStock !== undefined && !isNaN(record.theoreticalStock)) {
    return record.theoreticalStock;
  }
  return record.initialStock || 0;
};

/**
 * Obtiene las salidas correspondientes exclusivamente a Ventas Reales (Facturas),
 * excluyendo traspasos entre sucursales y otros movimientos internos.
 */
export const getSalesExits = (
  record: { salesExits?: number; annualSalesUnits?: number; exits?: number } | null | undefined
): number => {
  if (!record) return 0;
  if (typeof record.salesExits === 'number' && !isNaN(record.salesExits)) {
    return record.salesExits;
  }
  if (typeof record.annualSalesUnits === 'number' && !isNaN(record.annualSalesUnits)) {
    return record.annualSalesUnits;
  }
  return record.exits || 0;
};

export const calculateInventoryMetrics = (
  exits: number,
  leadTimeDays: number,
  periodDays: number = 30,
  orderCycleDays: number = 30
) => {
  const safePeriod = periodDays > 0 ? periodDays : 30;
  const avgDailySales = exits / safePeriod;
  const maxDailySales = avgDailySales * 1.5;
  const maxLeadTime = leadTimeDays * 1.2;

  let safetyStock = (maxDailySales * maxLeadTime) - (avgDailySales * leadTimeDays);
  if (safetyStock < 0) safetyStock = 0;
  
  const reorderPoint = (leadTimeDays * avgDailySales) + safetyStock;
  // El lote o cantidad de reposición cubre el ciclo de pedido (por defecto 30 días)
  const safeCycle = orderCycleDays > 0 ? orderCycleDays : 30;
  const orderQuantity = avgDailySales * safeCycle;
  // En la política (s, S) estándar de control de inventarios:
  // El nivel máximo de pedido (Order-Up-To Level) cubre la demanda en tiempo de entrega + ciclo de pedido + stock de seguridad:
  const maxStock = reorderPoint + orderQuantity;
  const minStock = safetyStock;

  return {
    safetyStock: Math.ceil(safetyStock),
    reorderPoint: Math.ceil(reorderPoint),
    maxStock: Math.ceil(maxStock),
    minStock: Math.ceil(minStock),
  };
};

import { getArticleCurrency, DEFAULT_EXCHANGE_RATES, type ExchangeRates } from './exchangeRates';

export const performAbcAnalysis = (
  records: InventoryRecord[],
  rates: Partial<ExchangeRates> = DEFAULT_EXCHANGE_RATES
): InventoryRecord[] => {
  const usdRate = rates.usdToMxn || DEFAULT_EXCHANGE_RATES.usdToMxn;
  const eurRate = rates.eurToMxn || DEFAULT_EXCHANGE_RATES.eurToMxn;

  // Sort by Economic Value in Base Currency (MXN): Real Sales (Facturas) * NormalizedCost
  const evaluated = records.map(r => {
    const currency = getArticleCurrency(r.id, r);
    let fxFactor = 1.0;
    if (currency.cost === 'US') {
      fxFactor = usdRate;
    } else if (currency.cost === 'EU') {
      fxFactor = eurRate;
    }

    const baseUnitCost = (r.unitCost || 1) * fxFactor;
    return {
      ...r,
      _abcValue: getSalesExits(r) * baseUnitCost
    };
  });

  evaluated.sort((a, b) => b._abcValue - a._abcValue);

  let totalValue = 0;
  evaluated.forEach(r => { totalValue += r._abcValue; });

  let cumulativeValue = 0;
  const finalRecords = evaluated.map((r, index) => {
    const prevPercentage = totalValue === 0 ? 0 : cumulativeValue / totalValue;
    cumulativeValue += r._abcValue;

    let abc: 'A' | 'B' | 'C' = 'C';
    // Si el porcentaje acumulado previo al artículo no alcanzaba el 80% (o es el artículo #1 con mayor volumen), pertenece a Clase A
    if (prevPercentage < 0.8 || index === 0) {
      abc = 'A';
    } else if (prevPercentage < 0.95) {
      abc = 'B';
    }

    const { _abcValue, ...rest } = r;
    return { ...rest, abcCategory: abc };
  });

  return finalRecords;
};

export interface TransactionInputItem {
  articleId: string;
  quantity: number;
  date: string | number | Date;
  unitCost?: number;
  type?: string;
}

export interface ComputedProviderMetrics {
  providerId: string;
  ordersAnalyzedCount: number;
  leadTimeDays: number;
  leadTimeMinDays: number;
  leadTimeMaxDays: number;
  leadTimeVarianceDays: number;
  minUnits: number;
  avgUnits: number;
  maxUnits: number;
  minOrderAmount: number;
  avgOrderAmount: number;
  maxOrderAmount: number;
  lastEntryDate?: string;
}

/**
 * Calcula en tiempo de ejecución el Lead Time (promedio, mín, máx, variación)
 * y los montos y piezas mínimas/promedio/máximas por pedido (MOV y MOQ)
 * a partir de una lista de entradas de compras o transacciones de Kardex.
 */
export const calculateProviderMetricsFromTransactions = (
  items: TransactionInputItem[],
  costMap?: Map<string, number>
): Map<string, ComputedProviderMetrics> => {
  const providerDeliveries = new Map<string, Map<string, { date: string; ts: number; totalUnits: number; totalAmount: number }>>();

  for (const item of items) {
    if (!item.articleId || !item.quantity || item.quantity <= 0) continue;
    
    // Si viene tipo de transacción, asegurarse de que sea entrada/compra
    if (item.type) {
      const upper = item.type.toUpperCase();
      if (!upper.includes('COMPRA') && !upper.includes('INPUT') && !upper.includes('ENTRADA') && !upper.includes('SCAN_IN')) {
        continue;
      }
    }

    const cleanId = item.articleId.trim();
    const provId = extractProvider(cleanId).toUpperCase();

    let dateTs = 0;
    if (typeof item.date === 'number') {
      dateTs = item.date > 100000 ? item.date : Math.round((item.date - 25569) * 86400 * 1000);
    } else if (item.date instanceof Date) {
      dateTs = item.date.getTime();
    } else if (item.date) {
      const parsed = new Date(item.date).getTime();
      if (!isNaN(parsed)) dateTs = parsed;
    }
    if (!dateTs || isNaN(dateTs)) continue;

    const dateKey = new Date(dateTs).toISOString().slice(0, 10);
    const unitCost = item.unitCost || (costMap ? costMap.get(cleanId) || 0 : 0);
    const amount = item.quantity * unitCost;

    if (!providerDeliveries.has(provId)) {
      providerDeliveries.set(provId, new Map());
    }
    const delivMap = providerDeliveries.get(provId)!;
    if (!delivMap.has(dateKey)) {
      delivMap.set(dateKey, { date: dateKey, ts: dateTs, totalUnits: 0, totalAmount: 0 });
    }
    const d = delivMap.get(dateKey)!;
    d.totalUnits += item.quantity;
    d.totalAmount += amount;
  }

  const result = new Map<string, ComputedProviderMetrics>();

  for (const [provId, delivMap] of providerDeliveries.entries()) {
    const deliveries = Array.from(delivMap.values()).sort((a, b) => a.ts - b.ts);
    if (deliveries.length === 0) continue;

    const intervals: number[] = [];
    for (let i = 1; i < deliveries.length; i++) {
      const diffDays = Math.round((deliveries[i].ts - deliveries[i - 1].ts) / (1000 * 60 * 60 * 24));
      if (diffDays >= 1) intervals.push(diffDays);
    }

    const unitList = deliveries.map(d => d.totalUnits);
    const amountList = deliveries.map(d => d.totalAmount).filter(a => a > 0);

    const minUnits = unitList.length ? Math.min(...unitList) : 1;
    const avgUnits = Math.round(unitList.reduce((a, b) => a + b, 0) / (unitList.length || 1));
    const maxUnits = unitList.length ? Math.max(...unitList) : 1;

    const minOrderAmount = amountList.length ? Math.round(Math.min(...amountList)) : 5000;
    const avgOrderAmount = amountList.length ? Math.round(amountList.reduce((a, b) => a + b, 0) / amountList.length) : minOrderAmount;
    const maxOrderAmount = amountList.length ? Math.round(Math.max(...amountList)) : minOrderAmount * 2;

    let leadTimeDays = 7;
    let leadTimeMinDays = 1;
    let leadTimeMaxDays = 14;
    let leadTimeVarianceDays = 13;

    if (intervals.length > 0) {
      leadTimeDays = Math.max(1, Math.round(intervals.reduce((a, b) => a + b, 0) / intervals.length));
      leadTimeMinDays = Math.max(1, Math.min(...intervals));
      leadTimeMaxDays = Math.max(leadTimeMinDays, Math.max(...intervals));
      leadTimeVarianceDays = leadTimeMaxDays - leadTimeMinDays;
    } else {
      leadTimeDays = 7;
      leadTimeMinDays = 3;
      leadTimeMaxDays = 14;
      leadTimeVarianceDays = 11;
    }

    const lastEntryDate = deliveries[deliveries.length - 1]?.date;

    result.set(provId, {
      providerId: provId,
      ordersAnalyzedCount: deliveries.length,
      leadTimeDays,
      leadTimeMinDays,
      leadTimeMaxDays,
      leadTimeVarianceDays,
      minUnits,
      avgUnits,
      maxUnits,
      minOrderAmount,
      avgOrderAmount,
      maxOrderAmount,
      lastEntryDate
    });
  }

  return result;
};

