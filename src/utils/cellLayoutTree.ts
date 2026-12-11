import type { CellLayoutNode } from '../types';

export interface LayoutPreset {
  id: string;
  name: string;
  description: string;
  category: 'simple' | 'uniform' | 'bento' | 'matrix';
  previewIcon: string;
  createTree: () => CellLayoutNode;
}

/**
 * Obtiene todas las ranuras hoja (slots finales) de un árbol de layout compuesto.
 */
export const getLeafSlots = (node?: CellLayoutNode | null): Array<{ id: string; name: string }> => {
  if (!node) return [{ id: '1', name: 'Ranura Única' }];
  if (node.type === 'slot') {
    return [{ id: node.id, name: node.name || node.id }];
  }
  const result: Array<{ id: string; name: string }> = [];
  if (node.children && node.children.length > 0) {
    for (const child of node.children) {
      result.push(...getLeafSlots(child));
    }
  }
  return result.length > 0 ? result : [{ id: '1', name: 'Ranura Única' }];
};

/**
 * Colección de Presets Industriales de División de Celdas
 */
export const PRESET_LAYOUTS: LayoutPreset[] = [
  {
    id: 'bento-asymmetric-user',
    name: 'Asimétrico (3 Arriba, 2 Abajo + Lateral Sueltos)',
    description: 'División vertical: Lado izquierdo (3 sup / 2 inf) y lado derecho vertical para artículos sueltos.',
    category: 'bento',
    previewIcon: '🍱',
    createTree: (): CellLayoutNode => ({
      id: 'root',
      type: 'split',
      direction: 'vertical',
      ratio: [60, 40],
      children: [
        {
          id: 'div-a',
          name: 'División A (Bento)',
          type: 'split',
          direction: 'horizontal',
          ratio: [50, 50],
          children: [
            {
              id: 'div-a1',
              name: 'Superior',
              type: 'split',
              direction: 'vertical',
              ratio: [33, 33, 34],
              children: [
                { id: 'A1.1', name: 'A1.1', type: 'slot' },
                { id: 'A1.2', name: 'A1.2', type: 'slot' },
                { id: 'A1.3', name: 'A1.3', type: 'slot' },
              ]
            },
            {
              id: 'div-a2',
              name: 'Inferior',
              type: 'split',
              direction: 'vertical',
              ratio: [50, 50],
              children: [
                { id: 'A2.1', name: 'A2.1', type: 'slot' },
                { id: 'A2.2', name: 'A2.2', type: 'slot' },
              ]
            }
          ]
        },
        {
          id: 'B',
          name: 'B (Sueltos)',
          type: 'slot'
        }
      ]
    })
  },
  {
    id: 'bento-t3-b2',
    name: 'Bento T-Split (3 Arriba, 2 Abajo)',
    description: 'División horizontal con 3 compartimentos superiores y 2 inferiores amplios.',
    category: 'bento',
    previewIcon: '⬒',
    createTree: (): CellLayoutNode => ({
      id: 'root',
      type: 'split',
      direction: 'horizontal',
      ratio: [50, 50],
      children: [
        {
          id: 'div-top',
          name: 'Piso Superior',
          type: 'split',
          direction: 'vertical',
          ratio: [33, 33, 34],
          children: [
            { id: 'A1', name: 'A1 (Sup Izq)', type: 'slot' },
            { id: 'A2', name: 'A2 (Sup Cen)', type: 'slot' },
            { id: 'A3', name: 'A3 (Sup Der)', type: 'slot' },
          ]
        },
        {
          id: 'div-bottom',
          name: 'Piso Inferior',
          type: 'split',
          direction: 'vertical',
          ratio: [50, 50],
          children: [
            { id: 'B1', name: 'B1 (Inf Izq)', type: 'slot' },
            { id: 'B2', name: 'B2 (Inf Der)', type: 'slot' },
          ]
        }
      ]
    })
  },
  {
    id: 'split-v2',
    name: 'Bipartita Vertical (2 Columnas)',
    description: 'División estándar izquierda (A) y derecha (B).',
    category: 'uniform',
    previewIcon: '❚❚',
    createTree: (): CellLayoutNode => ({
      id: 'root',
      type: 'split',
      direction: 'vertical',
      ratio: [50, 50],
      children: [
        { id: 'A', name: 'A (Izq)', type: 'slot' },
        { id: 'B', name: 'B (Der)', type: 'slot' },
      ]
    })
  },
  {
    id: 'split-h2',
    name: 'Bipartita Horizontal (2 Pisos)',
    description: 'División en dos niveles: Superior (A) e Inferior (B).',
    category: 'uniform',
    previewIcon: '〓',
    createTree: (): CellLayoutNode => ({
      id: 'root',
      type: 'split',
      direction: 'horizontal',
      ratio: [50, 50],
      children: [
        { id: 'A', name: 'A (Arriba)', type: 'slot' },
        { id: 'B', name: 'B (Abajo)', type: 'slot' },
      ]
    })
  },
  {
    id: 'split-v3',
    name: 'Tripartita Vertical (3 Columnas)',
    description: '3 ranuras verticales uniformes: A, B y C.',
    category: 'uniform',
    previewIcon: '❙❙❙',
    createTree: (): CellLayoutNode => ({
      id: 'root',
      type: 'split',
      direction: 'vertical',
      ratio: [33, 33, 34],
      children: [
        { id: 'A', name: 'A (Izq)', type: 'slot' },
        { id: 'B', name: 'B (Cen)', type: 'slot' },
        { id: 'C', name: 'C (Der)', type: 'slot' },
      ]
    })
  },
  {
    id: 'matrix-2x2',
    name: 'Matriz Cuadrícula 2×2 (4 Gavetas)',
    description: '4 compartimentos cuadrangulares iguales.',
    category: 'matrix',
    previewIcon: '⊞',
    createTree: (): CellLayoutNode => ({
      id: 'root',
      type: 'split',
      direction: 'horizontal',
      ratio: [50, 50],
      children: [
        {
          id: 'row-1',
          name: 'Fila 1',
          type: 'split',
          direction: 'vertical',
          ratio: [50, 50],
          children: [
            { id: 'A1', name: 'A1', type: 'slot' },
            { id: 'A2', name: 'A2', type: 'slot' },
          ]
        },
        {
          id: 'row-2',
          name: 'Fila 2',
          type: 'split',
          direction: 'vertical',
          ratio: [50, 50],
          children: [
            { id: 'B1', name: 'B1', type: 'slot' },
            { id: 'B2', name: 'B2', type: 'slot' },
          ]
        }
      ]
    })
  },
  {
    id: 'simple',
    name: 'Celda Simple (Sin División)',
    description: 'Espacio único completo sin separadores.',
    category: 'simple',
    previewIcon: '◻',
    createTree: (): CellLayoutNode => ({
      id: 'root',
      name: 'Espacio Completo',
      type: 'slot'
    })
  }
];

/**
 * Divide dinámicamente una ranura existente dentro de un árbol de layout.
 */
export const splitSlotInTree = (
  root: CellLayoutNode,
  targetSlotId: string,
  direction: 'vertical' | 'horizontal',
  partsCount: number = 2
): CellLayoutNode => {
  if (root.id === targetSlotId && root.type === 'slot') {
    const count = Math.max(2, Math.min(6, partsCount));
    const ratio = Array(count).fill(Math.round(100 / count));
    const children: CellLayoutNode[] = Array.from({ length: count }).map((_, idx) => ({
      id: `${targetSlotId}.${idx + 1}`,
      name: `${root.name || targetSlotId}.${idx + 1}`,
      type: 'slot'
    }));

    return {
      id: `split-${targetSlotId}`,
      name: root.name || targetSlotId,
      type: 'split',
      direction,
      ratio,
      children
    };
  }

  if (root.children && root.children.length > 0) {
    return {
      ...root,
      children: root.children.map(child =>
        splitSlotInTree(child, targetSlotId, direction, partsCount)
      )
    };
  }

  return root;
};
