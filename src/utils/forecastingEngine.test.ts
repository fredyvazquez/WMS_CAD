import { describe, it, expect } from 'vitest';
import { processArticleKardexMovements } from './forecastingEngine';

describe('forecastingEngine - processArticleKardexMovements', () => {
  it('separates FACTURA sales from TRANSFERENCIA transfers using doc and dest', () => {
    const movements = [
      { f: '2026-01-05', doc: 'FACTURA', orig: 'CELAYA', dest: '', e: 0, s: 10, real: 90 },
      { f: '2026-01-10', doc: 'TRANSFERENCIA', orig: 'CELAYA', dest: 'LEON', e: 0, s: 50, real: 40 },
      { f: '2026-01-15', doc: 'COMPRA', orig: '', dest: 'CELAYA', e: 25, s: 0, real: 65 },
      // Fallback without doc: dest present => transfer, dest empty => local sale
      { f: '2026-02-02', doc: '', orig: 'CELAYA', dest: 'QUERETARO', e: 0, s: 12, real: 53 },
      { f: '2026-02-05', doc: '', orig: 'CELAYA', dest: '', e: 0, s: 5, real: 48 },
    ];

    const result = processArticleKardexMovements('160C020090', movements);

    expect(result.summary.totalVentasLocales).toBe(15); // 10 + 5
    expect(result.summary.totalTraspasosSalida).toBe(62); // 50 + 12
    expect(result.summary.totalSalidas).toBe(77);
    expect(result.summary.totalCompras).toBe(25);
    expect(result.summary.currentRealStock).toBe(48);

    const jan = result.monthlyMap.get('2026-01');
    expect(jan?.ventasLocales).toBe(10);
    expect(jan?.traspasosSalida).toBe(50);

    const feb = result.monthlyMap.get('2026-02');
    expect(feb?.ventasLocales).toBe(5);
    expect(feb?.traspasosSalida).toBe(12);
  });
});
