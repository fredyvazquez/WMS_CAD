import { describe, it, expect } from 'vitest';
import { calculateDistanceMeters, buildOptimizedPickingRoute } from './pickingOptimizer';
import type { Branch, Article } from '../types';

const makeBranch = (): Branch => ({
  id: 'b-1',
  name: 'BODEGA CELAYA',
  width: 2000,
  height: 2000,
  rooms: [
    {
      id: 'room-1',
      name: 'Nave Principal',
      x: 0,
      y: 0,
      width: 2000,
      height: 2000,
      areas: [],
      racks: [
        {
          id: 'rack-far',
          name: 'R-FAR',
          x: 1000,
          y: 1000,
          width: 200,
          depth: 100,
          height: 300,
          rotation: 0,
          rows: 3,
          cols: 2,
          cells: [
            { id: 'c-far-1', row: 0, col: 0, articleId: 'SKU-FAR', quantity: 10 },
          ],
        },
        {
          id: 'rack-near',
          name: 'R-NEAR',
          x: 100,
          y: 100,
          width: 200,
          depth: 100,
          height: 300,
          rotation: 0,
          rows: 3,
          cols: 2,
          cells: [
            { id: 'c-near-1', row: 0, col: 0, articleId: 'SKU-NEAR', quantity: 20 },
          ],
        },
      ],
    },
  ],
});

const makeArticles = (): Article[] => [
  { id: 'SKU-NEAR', description: 'Tornillo cercano', stock: {}, status: 'ACTIVE' },
  { id: 'SKU-FAR', description: 'Banda lejana', stock: {}, status: 'ACTIVE' },
];

describe('pickingOptimizer', () => {
  it('calculates Manhattan aisle distance in meters from cm coordinates', () => {
    expect(calculateDistanceMeters({ x: 0, y: 0 }, { x: 300, y: 400 })).toBe(7);
  });

  it('consolidates multi-order wave picking and visits nearest rack first', () => {
    const branch = makeBranch();
    const articles = makeArticles();

    const route = buildOptimizedPickingRoute(
      branch,
      [
        { articleId: 'SKU-FAR', quantityRequired: 2, orderId: 'PED-01' },
        { articleId: 'SKU-NEAR', quantityRequired: 3, orderId: 'PED-01' },
        { articleId: 'SKU-NEAR', quantityRequired: 4, orderId: 'PED-02' },
        { articleId: 'SKU-MISSING', quantityRequired: 5, orderId: 'PED-02' },
      ],
      articles,
      { x: 50, y: 50 }
    );

    expect(route.waveOrdersCount).toBe(2);
    expect(route.consolidatedSkusCount).toBe(3);
    expect(route.stops).toHaveLength(2);
    expect(route.stops[0].articleId).toBe('SKU-NEAR');
    expect(route.stops[0].quantityToPick).toBe(7); // 3 + 4
    expect(route.stops[1].articleId).toBe('SKU-FAR');
    expect(route.unresolvedItems).toHaveLength(1);
    expect(route.unresolvedItems[0].articleId).toBe('SKU-MISSING');
  });
});
