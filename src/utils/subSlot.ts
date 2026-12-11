export interface NormalizedSubSlot {
  key: string;       // '1', '2', '3', etc.
  letter: string;    // 'A', 'B', 'C', etc.
  index: number;     // 0, 1, 2, etc.
}

/**
 * Normaliza cualquier representación de sub-división (número '1', letra 'A', etc.)
 * para que funcionen de manera bidireccional y sin discrepancias.
 */
export const parseSubSlot = (val?: string | null): NormalizedSubSlot => {
  if (!val || val === 'ALL') {
    return { key: '1', letter: 'A', index: 0 };
  }
  const s = String(val).trim().toUpperCase();
  if (/^[A-Z]$/.test(s)) {
    const idx = s.charCodeAt(0) - 65;
    return { key: String(idx + 1), letter: s, index: idx };
  }
  const num = parseInt(s, 10);
  if (!isNaN(num) && num >= 1) {
    const idx = num - 1;
    const letter = String.fromCharCode(65 + Math.min(idx, 25));
    return { key: String(num), letter, index: idx };
  }
  return { key: '1', letter: 'A', index: 0 };
};

/**
 * Comprueba si un artículo asignado a itemSubSlot pertenece a la ranura targetSlot.
 * Soporta IDs de ranuras compuestas (ej. 'A1.1', 'B', 'GAVETA-1'), números ('1', '2'),
 * letras ('A', 'B') y la vista 'ALL'.
 * Si el artículo no tiene subSlot, pertenece por omisión a la primera ranura.
 */
export const matchesSubSlot = (
  itemSubSlot: string | undefined | null,
  targetSlot: string | undefined | null
): boolean => {
  if (targetSlot === 'ALL' || !targetSlot) return true;
  const cleanTarget = String(targetSlot).trim().toUpperCase();
  const cleanItem = itemSubSlot ? String(itemSubSlot).trim().toUpperCase() : '';

  // Coincidencia exacta de ranura compuesta o nombre (ej. 'A1.1' === 'A1.1')
  if (cleanItem && cleanItem === cleanTarget) return true;

  // Si el artículo no tiene ranura especificada, cae en la primera ranura
  if (!cleanItem) {
    return cleanTarget === '1' || cleanTarget === 'A' || cleanTarget === 'A1.1' || cleanTarget.startsWith('A1');
  }

  // Compatibilidad legacy para letras simples y números (A <-> 1, B <-> 2)
  const normTarget = parseSubSlot(targetSlot);
  const normItem = parseSubSlot(itemSubSlot);
  return normItem.index === normTarget.index;
};

