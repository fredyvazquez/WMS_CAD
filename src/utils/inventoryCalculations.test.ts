import { describe, it, expect } from 'vitest';
import {
  computeTheoreticalStock,
  getEffectiveStock,
  getSalesExits,
  calculateInventoryMetrics,
  performAbcAnalysis,
} from './inventoryCalculations';
import type { InventoryRecord } from '../types';

const makeRecord = (overrides: Partial<InventoryRecord> = {}): InventoryRecord => ({
  id: 'SKU-001',
  description: 'Artículo de prueba',
  provider: '160C',
  initialStock: 100,
  entries: 50,
  exits: 30,
  theoreticalStock: 120,
  physicalStock: null,
  leadTimeDays: 10,
  safetyStock: 0,
  reorderPoint: 0,
  minStock: 0,
  maxStock: 0,
  rotation: 0,
  unitCost: 100,
  abcCategory: null,
  ...overrides,
});

describe('inventoryCalculations', () => {
  it('computes theoretical stock using total exits (sales + transfers)', () => {
    expect(computeTheoreticalStock(100, 50, 30)).toBe(120);
    expect(computeTheoreticalStock(10, 0, 15)).toBe(-5);
  });

  it('prefers physicalStock over theoreticalStock in getEffectiveStock', () => {
    expect(getEffectiveStock({ physicalStock: 42, theoreticalStock: 100 })).toBe(42);
    expect(getEffectiveStock({ physicalStock: null, theoreticalStock: 100 })).toBe(100);
    expect(getEffectiveStock({ physicalStock: 0, theoreticalStock: 100 })).toBe(0);
  });

  it('extracts only invoiced sales in getSalesExits (excluding transfers)', () => {
    expect(getSalesExits({ salesExits: 14.5, annualSalesUnits: 14.5, exits: 106 })).toBe(14.5);
    expect(getSalesExits({ annualSalesUnits: 25, exits: 80 })).toBe(25);
    expect(getSalesExits({ exits: 80 })).toBe(80);
    expect(getSalesExits(null)).toBe(0);
  });

  it('calculates safety stock, reorder point, min and max stock from sales', () => {
    const metrics = calculateInventoryMetrics(365, 10, 365, 30);
    // avgDailySales = 1, maxDailySales = 1.5, maxLeadTime = 12
    // safetyStock = 1.5*12 - 1*10 = 8
    // reorderPoint = 10*1 + 8 = 18
    // maxStock = 18 + 30*1 = 48
    expect(metrics.safetyStock).toBe(8);
    expect(metrics.reorderPoint).toBe(18);
    expect(metrics.minStock).toBe(8);
    expect(metrics.maxStock).toBe(48);
  });

  it('classifies ABC based on salesExits rather than total exits (transfers excluded)', () => {
    const highTransferLowSales = makeRecord({
      id: 'HIGH-TRANS',
      exits: 1000,
      salesExits: 2,
      transferExits: 998,
      unitCost: 100,
    });
    const highSales = makeRecord({
      id: 'HIGH-SALES',
      exits: 100,
      salesExits: 100,
      transferExits: 0,
      unitCost: 100,
    });
    const lowSales = makeRecord({
      id: 'LOW-SALES',
      exits: 1,
      salesExits: 1,
      transferExits: 0,
      unitCost: 50,
    });

    const ranked = performAbcAnalysis([highTransferLowSales, highSales, lowSales]);
    const byId = new Map(ranked.map((r) => [r.id, r]));

    expect(byId.get('HIGH-SALES')?.abcCategory).toBe('A');
    // HIGH-TRANS only had 2 real sales ($200) vs HIGH-SALES ($10,000), so it must NOT be A
    expect(byId.get('HIGH-TRANS')?.abcCategory).not.toBe('A');
    expect(byId.get('LOW-SALES')?.abcCategory).toBe('C');
  });
});
