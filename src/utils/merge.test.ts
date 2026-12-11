import { describe, it, expect } from 'vitest';
import { threeWayMerge } from './merge';

describe('merge - threeWayMerge', () => {
  it('merges concurrent edits to different cells in the same rack without overwriting each other', () => {
    const baseline = {
      id: 'rack-1',
      cells: [
        { row: 0, col: 0, articleId: 'SKU-A', quantity: 10 },
        { row: 0, col: 1, articleId: 'SKU-B', quantity: 20 },
      ],
    };

    const cloud = {
      id: 'rack-1',
      cells: [
        { row: 0, col: 0, articleId: 'SKU-A', quantity: 15 }, // Operator 1 updated cell (0,0)
        { row: 0, col: 1, articleId: 'SKU-B', quantity: 20 },
      ],
    };

    const local = {
      id: 'rack-1',
      cells: [
        { row: 0, col: 0, articleId: 'SKU-A', quantity: 10 },
        { row: 0, col: 1, articleId: 'SKU-B', quantity: 25 }, // Operator 2 updated cell (0,1)
      ],
    };

    const merged = threeWayMerge(baseline, cloud, local);
    expect(merged.cells).toHaveLength(2);
    expect(merged.cells.find((c: any) => c.row === 0 && c.col === 0)?.quantity).toBe(15);
    expect(merged.cells.find((c: any) => c.row === 0 && c.col === 1)?.quantity).toBe(25);
  });

  it('preserves local box metadata when cloud has not received it yet', () => {
    const baseline = { row: 0, col: 0, articleId: 'SKU-A', quantity: 5 };
    const cloud = { row: 0, col: 0, articleId: 'SKU-A', quantity: 8 };
    const local = { row: 0, col: 0, articleId: 'SKU-A', quantity: 5, boxName: 'Caja 1', boxId: 'box-1' };

    const merged = threeWayMerge(baseline, cloud, local);
    expect(merged.quantity).toBe(8);
    expect(merged.boxName).toBe('Caja 1');
    expect(merged.boxId).toBe('box-1');
  });
});
