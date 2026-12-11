import React, { useState, useEffect, useMemo } from 'react';
import { 
  X, 
  Settings2, 
  Split, 
  Sparkles, 
  Layers, 
  RotateCcw, 
  Trash2, 
  Check, 
  Package, 
  Boxes,
  EyeOff,
  Eye,
  ArrowRightLeft,
  PackagePlus,
  ArrowUp,
  ArrowDown,
  GripVertical,
  LayoutGrid,
  Search
} from 'lucide-react';
import type { Cell, CellItem, Rack, Article, CellLayoutNode } from '../types';
import { useModalClose } from '../hooks/useModalClose';
import { PRESET_LAYOUTS, getLeafSlots, splitSlotInTree, type LayoutPreset } from '../utils/cellLayoutTree';
import { matchesSubSlot } from '../utils/subSlot';

interface CellConfigurationModalProps {
  isOpen: boolean;
  onClose: () => void;
  cell: Cell;
  rack: Rack;
  articleMap: Map<string, Article>;
  articlePhotoMap?: Map<string, string>;
  initialTab?: 'SUBDIVISIONS' | 'BOXES' | 'MERGE' | 'SHAPE';
  onSaveCell: (updatedCell: Cell) => void;
  onMergeRight?: () => void;
  onMergeDown?: () => void;
  onUnmerge?: () => void;
  onToggleDisabled?: () => void;
  onDeleteCell?: () => void;
  onSplitCell?: (splitType: 'vertical' | 'horizontal') => void;
  onUnsplitCell?: () => void;
  onDeleteBox?: (boxName: string) => void;
}

const BOX_NAME_PRESETS = [
  'Caja 1',
  'Caja 2',
  'Caja 3',
  'Caja 4',
  'Gaveta A',
  'Gaveta B',
  'Gaveta C',
  'Gaveta Tornillería',
  'Gaveta Baleros'
];

export const CellConfigurationModal: React.FC<CellConfigurationModalProps> = ({
  isOpen,
  onClose,
  cell,
  rack,
  articleMap,
  articlePhotoMap,
  initialTab = 'SUBDIVISIONS',
  onSaveCell,
  onMergeRight,
  onMergeDown,
  onUnmerge,
  onToggleDisabled,
  onDeleteCell,
  onUnsplitCell
}) => {
  const [subdivisions, setSubdivisions] = useState<number>(1);
  const [localItems, setLocalItems] = useState<CellItem[]>([]);
  const [activeTab, setActiveTab] = useState<'SUBDIVISIONS' | 'BOXES' | 'MERGE' | 'SHAPE'>('SUBDIVISIONS');
  const [layoutTree, setLayoutTree] = useState<CellLayoutNode | null>(null);

  // Drag and Drop state
  const [draggedItem, setDraggedItem] = useState<{ type: 'item' | 'box'; id: string; boxName?: string; subSlot?: string } | null>(null);
  const [dragOverSlotId, setDragOverSlotId] = useState<string | null>(null);
  const [dragOverBoxName, setDragOverBoxName] = useState<string | null>(null);

  const { backdropProps, contentProps } = useModalClose({
    id: `cell-config-${rack?.id || 'r'}-${cell?.row ?? 0}-${cell?.col ?? 0}`,
    isOpen,
    onClose,
  });

  // Estado para gestión de cajas
  const [selectedBoxName, setSelectedBoxName] = useState<string>('Caja 1');
  const [boxNameInput, setBoxNameInput] = useState<string>('Caja 1');
  const [boxSearchFilter, setBoxSearchFilter] = useState<string>('');
  const [splitOrientation, setSplitOrientation] = useState<'vertical' | 'horizontal'>('vertical');

  useEffect(() => {
    if (isOpen && cell) {
      if (cell.layoutTree) {
        setLayoutTree(cell.layoutTree);
        const leaves = getLeafSlots(cell.layoutTree);
        setSubdivisions(leaves.length);
      } else {
        setLayoutTree(null);
        const initialSubs = cell.subdivisions && cell.subdivisions > 1 
          ? cell.subdivisions 
          : (cell.splitType === 'vertical' || cell.splitType === 'horizontal' ? 2 : 1);
        setSubdivisions(initialSubs);
      }

      const initialOrientation = cell.splitType === 'horizontal' ? 'horizontal' : 'vertical';
      setSplitOrientation(initialOrientation);
      const parsedItems: CellItem[] = JSON.parse(JSON.stringify(cell.items || []));
      setLocalItems(parsedItems);
      setActiveTab(initialTab || 'SUBDIVISIONS');

      // Detectar cajas existentes en la celda
      const boxes = Array.from(new Set(
        parsedItems.map(i => (i.boxName || i.boxId)?.trim()).filter(Boolean)
      )) as string[];
      const defaultBox = boxes.length > 0 ? boxes[0] : 'Caja 1';
      setSelectedBoxName(defaultBox);
      setBoxNameInput(defaultBox);
      setBoxSearchFilter('');
    }
  }, [isOpen, cell, initialTab]);

  // Ranuras activas (hojas del layout o sub-divisiones simples)
  const activeSlots = useMemo(() => {
    if (layoutTree && layoutTree.type === 'split') {
      return getLeafSlots(layoutTree);
    }
    return Array.from({ length: subdivisions }).map((_, slotIdx) => {
      const slotKey = String(slotIdx + 1);
      const slotAltKey = String.fromCharCode(65 + slotIdx);
      const slotName = splitOrientation === 'horizontal'
        ? (subdivisions === 2 ? (slotIdx === 0 ? 'Arriba (A)' : 'Abajo (B)') : `Nivel ${slotIdx + 1}`)
        : `División ${slotIdx + 1} (${slotAltKey})`;
      return { id: slotKey, name: slotName };
    });
  }, [layoutTree, subdivisions, splitOrientation]);

  // Artículos filtrados para el buscador de cajas
  const filteredBoxItems = useMemo(() => {
    if (!boxSearchFilter.trim()) return localItems;
    const q = boxSearchFilter.trim().toLowerCase();
    return localItems.filter(item => {
      const artId = (item.articleId || '').toLowerCase();
      const notes = (item.notes || '').toLowerCase();
      const desc = (articleMap.get(item.articleId?.trim().toUpperCase())?.description || '').toLowerCase();
      return artId.includes(q) || notes.includes(q) || desc.includes(q);
    });
  }, [localItems, boxSearchFilter, articleMap]);

  if (!isOpen) return null;

  const totalItemsCount = localItems.length;

  // Cajas únicas en la celda
  const uniqueBoxes = Array.from(new Set(
    localItems.map(i => (i.boxName || i.boxId)?.trim()).filter(Boolean)
  )) as string[];

  // Selección de Plantilla de Distribución (Presets)
  const handleSelectPreset = (preset: LayoutPreset) => {
    const tree = preset.createTree();
    if (preset.id === 'simple') {
      setLayoutTree(null);
      setSubdivisions(1);
      setSplitOrientation('vertical');
      setLocalItems(prev => prev.map(item => {
        const { subSlot, ...rest } = item;
        return rest;
      }));
    } else {
      setLayoutTree(tree);
      const leaves = getLeafSlots(tree);
      setSubdivisions(leaves.length);
      setSplitOrientation(preset.id === 'split-h2' ? 'horizontal' : 'vertical');

      // Asignar artículos existentes que no tengan subSlot a las ranuras disponibles
      const validLeafIds = new Set(leaves.map(l => l.id));
      setLocalItems(prev => prev.map((item, idx) => {
        if (!item.subSlot || !validLeafIds.has(item.subSlot)) {
          return { ...item, subSlot: leaves[idx % leaves.length].id };
        }
        return item;
      }));
    }
  };

  // Dividir dinámicamente una ranura en 2 o 3 partes
  const handleSplitSlotInLayout = (slotId: string, direction: 'vertical' | 'horizontal', parts: number = 2) => {
    let baseTree = layoutTree;
    if (!baseTree) {
      if (subdivisions > 1) {
        baseTree = {
          id: 'root',
          type: 'split',
          direction: splitOrientation,
          ratio: Array(subdivisions).fill(Math.round(100 / subdivisions)),
          children: Array.from({ length: subdivisions }).map((_, idx) => ({
            id: String(idx + 1),
            name: `${splitOrientation === 'horizontal' ? 'Nivel' : 'División'} ${idx + 1}`,
            type: 'slot'
          }))
        };
      } else {
        baseTree = {
          id: 'root',
          type: 'slot',
          name: 'Principal'
        };
      }
    }
    const updated = splitSlotInTree(baseTree, slotId, direction, parts);
    setLayoutTree(updated);
    const leaves = getLeafSlots(updated);
    setSubdivisions(leaves.length);
  };

  // Reordenar artículo arriba o abajo (botones táctiles)
  const handleMoveItemOrder = (itemId: string, direction: 'up' | 'down') => {
    const idx = localItems.findIndex(i => i.id === itemId);
    if (idx === -1) return;
    const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= localItems.length) return;
    const newItems = [...localItems];
    const [moved] = newItems.splice(idx, 1);
    newItems.splice(targetIdx, 0, moved);
    setLocalItems(newItems);
  };

  // Drag and Drop: Soltar artículo sobre otro para reordenarlo
  const handleDropOnItem = (e: React.DragEvent, targetItemId: string) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOverSlotId(null);
    setDragOverBoxName(null);
    if (!draggedItem || draggedItem.type !== 'item' || draggedItem.id === targetItemId) return;
    
    const fromIndex = localItems.findIndex(i => i.id === draggedItem.id);
    const toIndex = localItems.findIndex(i => i.id === targetItemId);
    if (fromIndex === -1 || toIndex === -1) return;
    
    const targetItem = localItems[toIndex];
    const newItems = [...localItems];
    const [moved] = newItems.splice(fromIndex, 1);
    
    // Si cambia de ranura o caja, heredar las del objetivo
    moved.subSlot = targetItem.subSlot;
    moved.boxName = targetItem.boxName;
    moved.boxId = targetItem.boxId;
    
    newItems.splice(toIndex, 0, moved);
    setLocalItems(newItems);
    setDraggedItem(null);
  };

  // Drag and Drop: Soltar artículo o caja completa sobre una ranura
  const handleDropOnSlot = (e: React.DragEvent, targetSlotId: string) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOverSlotId(null);
    setDragOverBoxName(null);
    if (!draggedItem) return;

    if (draggedItem.type === 'item') {
      setLocalItems(prev => prev.map(item => {
        if (item.id === draggedItem.id) {
          return { ...item, subSlot: targetSlotId };
        }
        return item;
      }));
    } else if (draggedItem.type === 'box' && draggedItem.boxName) {
      handleMoveBoxToSlot(draggedItem.boxName, targetSlotId);
    }
    setDraggedItem(null);
  };

  // Drag and Drop: Soltar artículo sobre una caja
  const handleDropOnBox = (e: React.DragEvent, targetBoxName: string, slotId?: string) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOverSlotId(null);
    setDragOverBoxName(null);
    if (!draggedItem || draggedItem.type !== 'item') return;

    setLocalItems(prev => prev.map(item => {
      if (item.id === draggedItem.id) {
        return {
          ...item,
          boxName: targetBoxName,
          boxId: targetBoxName.toUpperCase().replace(/\s+/g, '-'),
          ...(slotId ? { subSlot: slotId } : {})
        };
      }
      return item;
    }));
    setDraggedItem(null);
  };

  // Auto-ajustar divisiones verticales al número de artículos
  const handleAutoFitToArticles = () => {
    setLayoutTree(null);
    const targetCount = Math.max(1, localItems.length);
    setSubdivisions(targetCount);
    const updated = localItems.map((item, idx) => ({
      ...item,
      subSlot: String(idx + 1)
    }));
    setLocalItems(updated);
  };

  // Auto-ajustar divisiones verticales al número de cajas registradas
  const handleAutoFitToBoxes = () => {
    if (uniqueBoxes.length === 0) return;
    setLayoutTree(null);
    const targetCount = Math.max(1, uniqueBoxes.length);
    setSubdivisions(targetCount);

    const boxToSlotMap = new Map<string, string>();
    uniqueBoxes.forEach((bName, idx) => {
      boxToSlotMap.set(bName, String(idx + 1));
    });

    const updated = localItems.map(item => {
      const b = (item.boxName || item.boxId)?.trim();
      if (b && boxToSlotMap.has(b)) {
        return { ...item, subSlot: boxToSlotMap.get(b) };
      }
      return { ...item, subSlot: '1' };
    });
    setLocalItems(updated);
  };

  // Cambiar cantidad de divisiones estándar
  const handleSetSubdivisions = (count: number) => {
    setLayoutTree(null);
    const safeCount = Math.max(1, Math.min(10, count));
    setSubdivisions(safeCount);

    const updated = localItems.map(item => {
      const currentSlotNum = parseInt(item.subSlot || '1', 10);
      if (isNaN(currentSlotNum) || currentSlotNum > safeCount) {
        return { ...item, subSlot: '1' };
      }
      return item;
    });
    setLocalItems(updated);
  };

  // Mover artículo a otra división mediante selector
  const handleMoveItemToSlot = (itemId: string, newSlot: string) => {
    setLocalItems(prev => prev.map(item => {
      if (item.id === itemId) {
        return { ...item, subSlot: newSlot };
      }
      return item;
    }));
  };

  // Mover toda una caja a una división
  const handleMoveBoxToSlot = (boxName: string, newSlot: string) => {
    setLocalItems(prev => prev.map(item => {
      if ((item.boxName || item.boxId) === boxName) {
        return { ...item, subSlot: newSlot };
      }
      return item;
    }));
  };

  // === MÉTODOS DE GESTIÓN DE CAJAS ===

  const handleSelectBox = (name: string) => {
    const clean = name.trim();
    setSelectedBoxName(clean);
    setBoxNameInput(clean);
  };

  const handleStartNewBox = () => {
    let counter = 1;
    while (uniqueBoxes.includes(`Caja ${counter}`)) {
      counter++;
    }
    const newName = `Caja ${counter}`;
    setSelectedBoxName(newName);
    setBoxNameInput(newName);
  };

  const handleRenameBox = () => {
    const cleanNew = boxNameInput.trim();
    if (!cleanNew || cleanNew === selectedBoxName) return;

    setLocalItems(prev => prev.map(item => {
      const curBox = (item.boxName || item.boxId)?.trim();
      if (curBox === selectedBoxName) {
        return {
          ...item,
          boxName: cleanNew,
          boxId: cleanNew.toUpperCase().replace(/\s+/g, '-')
        };
      }
      return item;
    }));
    setSelectedBoxName(cleanNew);
  };

  const handleDissolveBox = (bName: string) => {
    const target = bName.trim();
    setLocalItems(prev => prev.map(item => {
      const curBox = (item.boxName || item.boxId)?.trim();
      if (curBox === target) {
        const { boxName, boxId, ...rest } = item;
        return rest;
      }
      return item;
    }));

    const remaining = uniqueBoxes.filter(b => b !== target);
    if (remaining.length > 0) {
      setSelectedBoxName(remaining[0]);
      setBoxNameInput(remaining[0]);
    } else {
      setSelectedBoxName('Caja 1');
      setBoxNameInput('Caja 1');
    }
  };

  const handleToggleItemForBox = (itemId: string) => {
    const targetBox = (boxNameInput.trim() || selectedBoxName.trim() || 'Caja 1');
    setLocalItems(prev => prev.map(item => {
      if (item.id === itemId) {
        const curBox = (item.boxName || item.boxId)?.trim();
        const isInThisBox = curBox === targetBox;
        if (isInThisBox) {
          const { boxName, boxId, ...rest } = item;
          return rest;
        } else {
          return {
            ...item,
            boxName: targetBox,
            boxId: targetBox.toUpperCase().replace(/\s+/g, '-')
          };
        }
      }
      return item;
    }));

    if (selectedBoxName !== targetBox) {
      setSelectedBoxName(targetBox);
    }
  };

  const handleSelectAllLooseForBox = () => {
    const targetBox = (boxNameInput.trim() || selectedBoxName.trim() || 'Caja 1');
    setLocalItems(prev => prev.map(item => {
      const curBox = (item.boxName || item.boxId)?.trim();
      if (!curBox) {
        return {
          ...item,
          boxName: targetBox,
          boxId: targetBox.toUpperCase().replace(/\s+/g, '-')
        };
      }
      return item;
    }));
  };

  const handleUnselectAllForBox = () => {
    const targetBox = (boxNameInput.trim() || selectedBoxName.trim() || 'Caja 1');
    setLocalItems(prev => prev.map(item => {
      const curBox = (item.boxName || item.boxId)?.trim();
      if (curBox === targetBox) {
        const { boxName, boxId, ...rest } = item;
        return rest;
      }
      return item;
    }));
  };

  // Guardar y aplicar todo
  const handleApply = () => {
    let finalCell: Cell;
    if (layoutTree && layoutTree.type === 'split') {
      const leaves = getLeafSlots(layoutTree);
      finalCell = {
        ...cell,
        splitType: 'custom',
        subdivisions: leaves.length,
        layoutTree: layoutTree,
        items: localItems
      };
    } else {
      const isDivided = subdivisions > 1;
      const cleanedItems = isDivided
        ? localItems
        : localItems.map(item => {
            const { subSlot, ...rest } = item;
            return rest;
          });

      finalCell = {
        ...cell,
        subdivisions: isDivided ? subdivisions : 1,
        splitType: isDivided ? splitOrientation : 'none',
        layoutTree: undefined,
        items: cleanedItems
      };
    }
    onSaveCell(finalCell);
    onClose();
  };

  const isMerged = (cell.colSpan && cell.colSpan > 1) || (cell.rowSpan && cell.rowSpan > 1);

  // Renderizar fila individual de artículo con Drag & Drop y botones de reordenamiento
  const renderArticleRow = (item: CellItem, slotId: string, inBox: boolean) => {
    const photo = articlePhotoMap?.get(item.articleId?.trim().toUpperCase());
    const artInfo = articleMap.get(item.articleId?.trim().toUpperCase());
    const isBeingDragged = draggedItem?.type === 'item' && draggedItem.id === item.id;

    return (
      <div
        key={item.id}
        draggable
        onDragStart={(e) => {
          e.stopPropagation();
          e.dataTransfer.setData('text/plain', JSON.stringify({ type: 'item', id: item.id }));
          setDraggedItem({ type: 'item', id: item.id, boxName: item.boxName, subSlot: item.subSlot });
        }}
        onDragEnd={() => {
          setDraggedItem(null);
          setDragOverSlotId(null);
          setDragOverBoxName(null);
        }}
        onDragOver={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
        onDrop={(e) => handleDropOnItem(e, item.id)}
        className={`bg-white border rounded-lg p-1.5 shadow-2xs flex items-center justify-between gap-1.5 transition-all group ${
          isBeingDragged 
            ? 'opacity-40 border-indigo-400 scale-95' 
            : 'border-slate-200 hover:border-indigo-300 hover:shadow-xs'
        }`}
      >
        {/* Mango de arrastre y botones táctiles de reordenamiento */}
        <div className="flex items-center gap-0.5 shrink-0 text-slate-400">
          <div className="cursor-grab active:cursor-grabbing p-0.5 hover:text-slate-700" title="Arrastra para reordenar o mover de ranura/caja">
            <GripVertical size={13} />
          </div>
          <div className="flex flex-col -space-y-0.5">
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); handleMoveItemOrder(item.id, 'up'); }}
              className="p-0.5 hover:bg-slate-100 hover:text-indigo-700 rounded text-slate-400 cursor-pointer"
              title="Subir orden"
            >
              <ArrowUp size={10} />
            </button>
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); handleMoveItemOrder(item.id, 'down'); }}
              className="p-0.5 hover:bg-slate-100 hover:text-indigo-700 rounded text-slate-400 cursor-pointer"
              title="Bajar orden"
            >
              <ArrowDown size={10} />
            </button>
          </div>
        </div>

        {/* Miniatura del artículo */}
        {photo ? (
          <img
            src={photo}
            alt={item.articleId}
            className="w-7 h-7 rounded object-cover border border-slate-200 shrink-0 shadow-2xs"
          />
        ) : (
          <div className="w-7 h-7 rounded bg-slate-100 border border-slate-200 flex items-center justify-center shrink-0 text-slate-400">
            <Package size={12} />
          </div>
        )}

        {/* Información del artículo */}
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-1">
            <span className="font-mono font-bold text-xs text-blue-700 truncate" title={item.articleId}>
              {item.articleId}
            </span>
            <span className="text-[10px] font-black text-slate-800 bg-slate-100 px-1 py-0.2 rounded border border-slate-200 shrink-0">
              {item.quantity} pz
            </span>
          </div>
          <p className="text-[9px] text-slate-500 truncate" title={item.notes || artInfo?.description}>
            {item.notes || artInfo?.description || 'Sin notas'}
          </p>
        </div>

        {/* Acciones Rápidas */}
        <div className="flex items-center gap-1 shrink-0">
          {inBox && (
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); handleToggleItemForBox(item.id); }}
              className="text-[9px] font-bold text-amber-700 hover:text-amber-900 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded px-1.5 py-0.5 cursor-pointer"
              title="Sacar de la caja a artículos sueltos"
            >
              Sacar
            </button>
          )}
          {activeSlots.length > 1 && (
            <select
              value={item.subSlot || slotId}
              onChange={(e) => handleMoveItemToSlot(item.id, e.target.value)}
              className="text-[9px] font-bold bg-slate-100 border border-slate-200 rounded px-1 py-0.5 text-slate-700 cursor-pointer focus:outline-hidden"
              title="Mover a otra ranura"
            >
              {activeSlots.map(s => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>
    );
  };

  // Renderizar una ranura drop-zone con sus cajas y artículos sueltos
  const renderSlotDropZone = (slotId: string, slotName: string, slotItems: CellItem[]) => {
    const isDragOver = dragOverSlotId === slotId;
    const totalPiecesInSlot = slotItems.reduce((acc, it) => acc + (Number(it.quantity) || 0), 0);
    const slotBoxNames = Array.from(new Set(
      slotItems.map(i => (i.boxName || i.boxId)?.trim()).filter(Boolean)
    )) as string[];
    const looseSlotItems = slotItems.filter(i => !(i.boxName || i.boxId)?.trim());

    return (
      <div
        key={slotId}
        onDragOver={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (dragOverSlotId !== slotId) setDragOverSlotId(slotId);
        }}
        onDragLeave={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (dragOverSlotId === slotId) setDragOverSlotId(null);
        }}
        onDrop={(e) => handleDropOnSlot(e, slotId)}
        className={`flex-1 flex flex-col justify-between p-2.5 rounded-xl border-2 transition-all min-h-[160px] ${
          isDragOver
            ? 'border-indigo-600 bg-indigo-50/90 shadow-md ring-2 ring-indigo-400'
            : 'border-dashed border-indigo-300 bg-slate-50/90 hover:border-indigo-400 shadow-2xs'
        }`}
      >
        {/* Cabecera de la Ranura */}
        <div className="flex items-center justify-between border-b border-indigo-200/80 pb-1.5 mb-2 gap-1.5">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="font-mono text-xs font-black text-indigo-950 truncate" title={slotName}>
              {slotName}
            </span>
            <span className="text-[10px] font-mono bg-indigo-100 text-indigo-800 font-bold px-1.5 py-0.2 rounded border border-indigo-200 shrink-0">
              {totalPiecesInSlot} pzs
            </span>
          </div>

          {/* Botones de división dinámica */}
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => handleSplitSlotInLayout(slotId, 'vertical', 2)}
              className="text-[9px] font-bold bg-white hover:bg-indigo-100 text-indigo-900 border border-indigo-300 rounded px-1.5 py-0.5 flex items-center gap-0.5 cursor-pointer shadow-2xs"
              title="Dividir verticalmente esta ranura en 2 columnas"
            >
              <Split size={9} />
              <span>◫ V</span>
            </button>
            <button
              type="button"
              onClick={() => handleSplitSlotInLayout(slotId, 'horizontal', 2)}
              className="text-[9px] font-bold bg-white hover:bg-indigo-100 text-indigo-900 border border-indigo-300 rounded px-1.5 py-0.5 flex items-center gap-0.5 cursor-pointer shadow-2xs"
              title="Dividir horizontalmente esta ranura en 2 pisos"
            >
              <Split size={9} className="rotate-90" />
              <span>⬒ H</span>
            </button>
          </div>
        </div>

        {/* Contenido de la Ranura */}
        <div className="space-y-2 flex-1 overflow-y-auto max-h-64 pr-1">
          {slotItems.length === 0 ? (
            <div className="text-center py-6 border border-dashed border-slate-300 rounded-lg text-slate-400 text-xs flex flex-col items-center justify-center gap-1">
              <Package size={18} className="opacity-40" />
              <span>Ranura vacía</span>
              <span className="text-[10px] text-slate-400">Arrastra artículos o cajas aquí</span>
            </div>
          ) : (
            <>
              {/* Cajas dentro de esta ranura */}
              {slotBoxNames.map(bName => {
                const boxItems = slotItems.filter(i => (i.boxName || i.boxId)?.trim() === bName);
                const isDragOverBox = dragOverBoxName === `${slotId}-${bName}`;
                return (
                  <div 
                    key={bName}
                    onDragOver={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setDragOverBoxName(`${slotId}-${bName}`);
                    }}
                    onDragLeave={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      if (dragOverBoxName === `${slotId}-${bName}`) setDragOverBoxName(null);
                    }}
                    onDrop={(e) => handleDropOnBox(e, bName, slotId)}
                    className={`border rounded-xl p-2 space-y-1.5 transition-all ${
                      isDragOverBox
                        ? 'border-amber-600 bg-amber-100/90 shadow-md ring-2 ring-amber-400'
                        : 'border-amber-300 bg-amber-50/80 shadow-2xs'
                    }`}
                  >
                    {/* Cabecera de Caja (Draggable completa) */}
                    <div 
                      draggable
                      onDragStart={(e) => {
                        e.stopPropagation();
                        e.dataTransfer.setData('text/plain', JSON.stringify({ type: 'box', boxName: bName }));
                        setDraggedItem({ type: 'box', id: bName, boxName: bName, subSlot: slotId });
                      }}
                      onDragEnd={() => {
                        setDraggedItem(null);
                        setDragOverSlotId(null);
                        setDragOverBoxName(null);
                      }}
                      className="flex items-center justify-between text-xs font-black text-amber-950 pb-1 border-b border-amber-200/80 cursor-grab active:cursor-grabbing select-none"
                    >
                      <span className="flex items-center gap-1.5 truncate">
                        <GripVertical size={12} className="text-amber-500" />
                        <Package size={13} className="text-amber-700 shrink-0" />
                        <span className="truncate">{bName}</span>
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        <span className="bg-amber-200/90 text-amber-900 px-1.5 py-0.2 rounded text-[10px] font-bold">
                          {boxItems.length} art.
                        </span>
                        <button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); handleDissolveBox(bName); }}
                          className="text-[9px] text-amber-800 hover:text-red-700 p-0.5 hover:bg-amber-200 rounded cursor-pointer"
                          title="Desagrupar artículos de esta caja"
                        >
                          <Trash2 size={11} />
                        </button>
                      </div>
                    </div>

                    {/* Artículos de la Caja */}
                    <div className="space-y-1">
                      {boxItems.map(item => renderArticleRow(item, slotId, true))}
                    </div>
                  </div>
                );
              })}

              {/* Artículos Sueltos (sin caja) */}
              {looseSlotItems.length > 0 && (
                <div className="space-y-1 pt-1">
                  {slotBoxNames.length > 0 && (
                    <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                      <span>Artículos Sueltos:</span>
                      <span className="bg-slate-200 text-slate-700 px-1.5 py-0.2 rounded text-[9px]">
                        {looseSlotItems.length}
                      </span>
                    </div>
                  )}
                  {looseSlotItems.map(item => renderArticleRow(item, slotId, false))}
                </div>
              )}
            </>
          )}
        </div>

        {/* Asignación rápida de cajas a esta ranura */}
        {uniqueBoxes.length > 0 && activeSlots.length > 1 && (
          <div className="mt-2 pt-1.5 border-t border-slate-200">
            <span className="text-[9px] font-bold text-amber-900 block mb-0.5">📦 Mover Caja Aquí:</span>
            <div className="flex flex-wrap gap-1">
              {uniqueBoxes.map(bName => (
                <button
                  key={bName}
                  type="button"
                  onClick={() => handleMoveBoxToSlot(bName, slotId)}
                  className="text-[9px] font-bold bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300 rounded px-1.5 py-0.5 flex items-center gap-0.5 cursor-pointer"
                  title={`Mover todos los artículos de ${bName} a ${slotName}`}
                >
                  <ArrowRightLeft size={9} />
                  <span>{bName}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  };

  // Renderizar recursivamente un nodo de árbol de layout compuesto
  const renderCompositeLayoutNode = (node: CellLayoutNode): React.ReactNode => {
    if (node.type === 'slot') {
      const slotId = node.id;
      const slotName = node.name || node.id;
      const slotItems = localItems.filter(item => matchesSubSlot(item.subSlot, slotId));
      return renderSlotDropZone(slotId, slotName, slotItems);
    }

    const isHorizontal = node.direction === 'horizontal';
    const children = node.children || [];
    const ratios = node.ratio || children.map(() => Math.round(100 / Math.max(1, children.length)));

    return (
      <div 
        key={node.id} 
        className={`flex w-full h-full gap-2 p-1 rounded-xl bg-slate-100/70 border border-slate-200 ${
          isHorizontal ? 'flex-col' : 'flex-col sm:flex-row'
        }`}
      >
        {children.map((child, idx) => {
          const r = ratios[idx] || (100 / Math.max(1, children.length));
          const basisStyle = isHorizontal
            ? { flexGrow: r, minHeight: '140px' }
            : { flexGrow: r, flexBasis: `${r}%`, minWidth: '150px' };

          return (
            <div key={child.id || idx} style={basisStyle} className="flex-1 min-w-0 min-h-0 flex flex-col">
              {renderCompositeLayoutNode(child)}
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div 
      className="fixed inset-0 z-[80] bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 overflow-y-auto animate-in fade-in duration-150"
      {...backdropProps}
    >
      <div 
        className="bg-white w-full max-w-4xl rounded-2xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[92vh]"
        {...contentProps}
      >
        
        {/* Header */}
        <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-indigo-600 rounded-xl shadow-inner text-white">
              <Settings2 size={18} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold">
                  Organizador y Divisiones: Fila {cell.row + 1} - Columna {cell.col + 1}
                </h3>
                <span className="text-[10px] font-mono bg-indigo-500/30 text-indigo-300 border border-indigo-400/40 px-2 py-0.5 rounded-full font-semibold">
                  {rack.name}
                </span>
                {layoutTree && (
                  <span className="text-[10px] bg-amber-500/20 text-amber-300 border border-amber-400/30 px-2 py-0.5 rounded-full font-bold">
                    Layout Compuesto
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-400">
                Arrastra artículos o cajas entre ranuras, reordena con las flechas y configura compartimentos asimétricos.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 hover:bg-slate-800 rounded-lg text-slate-400 hover:text-white transition-colors cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        {/* Tabs de Configuración */}
        <div className="flex items-center border-b border-slate-200 bg-slate-50 px-5 pt-2 gap-2 text-xs font-bold overflow-x-auto shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('SUBDIVISIONS')}
            className={`pb-2.5 px-3 border-b-2 flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 ${
              activeTab === 'SUBDIVISIONS'
                ? 'border-indigo-600 text-indigo-700 font-black'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Split size={14} />
            <span>
              Divisiones y Drag & Drop ({activeSlots.length} ranuras)
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('BOXES')}
            className={`pb-2.5 px-3 border-b-2 flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 ${
              activeTab === 'BOXES'
                ? 'border-amber-600 text-amber-700 font-extrabold'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <PackagePlus size={14} />
            <span>Gestor de Cajas ({uniqueBoxes.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('MERGE')}
            className={`pb-2.5 px-3 border-b-2 flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 ${
              activeTab === 'MERGE'
                ? 'border-indigo-600 text-indigo-700'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Layers size={14} />
            <span>Combinar Celdas</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('SHAPE')}
            className={`pb-2.5 px-3 border-b-2 flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 ${
              activeTab === 'SHAPE'
                ? 'border-indigo-600 text-indigo-700'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Boxes size={14} />
            <span>Forma Irregular / Huecos</span>
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-4 sm:p-5 overflow-y-auto space-y-4 flex-1">
          
          {/* TAB 1: DIVISIONES Y ORGANIZADOR CON DRAG & DROP */}
          {activeTab === 'SUBDIVISIONS' && (
            <div className="space-y-4">

              {/* Barra de Plantillas Prediseñadas */}
              <div className="bg-slate-100 border border-slate-200 rounded-xl p-3 space-y-2">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                  <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                    <LayoutGrid size={14} className="text-indigo-600" />
                    Plantillas de Distribución Prediseñadas:
                  </span>
                  <span className="text-[11px] text-slate-500">
                    Selecciona una plantilla o ajusta libremente con los botones de dividir.
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-7 gap-1.5">
                  {PRESET_LAYOUTS.map(preset => {
                    const isUserAsymmetric = preset.id === 'bento-asymmetric-user';
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => handleSelectPreset(preset)}
                        className={`p-2 rounded-xl text-left border transition-all flex flex-col justify-between cursor-pointer ${
                          isUserAsymmetric
                            ? 'bg-amber-50 hover:bg-amber-100 border-amber-400 ring-2 ring-amber-300 shadow-xs'
                            : 'bg-white hover:bg-indigo-50/70 border-slate-200 hover:border-indigo-300 shadow-2xs'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 mb-1">
                          <span className="text-base shrink-0">{preset.previewIcon}</span>
                          <span className="text-[11px] font-black text-slate-900 line-clamp-1 leading-tight">
                            {preset.name}
                          </span>
                        </div>
                        <span className="text-[9px] text-slate-500 line-clamp-2 leading-tight">
                          {preset.description}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Controles de auto-ajuste y steppers rápidos */}
              <div className="bg-indigo-50/60 border border-indigo-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-indigo-950">
                    Modo Rápido:
                  </span>
                  <div className="inline-flex rounded-lg p-0.5 bg-white border border-indigo-200 shadow-2xs">
                    <button
                      type="button"
                      onClick={() => {
                        setLayoutTree(null);
                        setSplitOrientation('vertical');
                        if (subdivisions < 2) setSubdivisions(2);
                      }}
                      className={`px-2 py-1 rounded text-xs font-bold transition-all cursor-pointer ${
                        !layoutTree && splitOrientation === 'vertical'
                          ? 'bg-indigo-600 text-white shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      ◫ Vertical
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setLayoutTree(null);
                        setSplitOrientation('horizontal');
                        if (subdivisions < 2) setSubdivisions(2);
                      }}
                      className={`px-2 py-1 rounded text-xs font-bold transition-all cursor-pointer ${
                        !layoutTree && splitOrientation === 'horizontal'
                          ? 'bg-indigo-600 text-white shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      ⬒ Horizontal
                    </button>
                  </div>

                  {!layoutTree && (
                    <div className="flex items-center gap-1 bg-white border border-indigo-200 rounded-lg p-0.5 shadow-2xs">
                      <button
                        type="button"
                        onClick={() => handleSetSubdivisions(subdivisions - 1)}
                        disabled={subdivisions <= 1}
                        className="w-6 h-6 flex items-center justify-center rounded bg-slate-100 hover:bg-slate-200 disabled:opacity-30 text-slate-700 font-bold text-xs cursor-pointer"
                      >
                        -
                      </button>
                      <span className="font-mono font-black text-xs text-indigo-950 px-1.5 min-w-[24px] text-center">
                        {subdivisions}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleSetSubdivisions(subdivisions + 1)}
                        disabled={subdivisions >= 10}
                        className="w-6 h-6 flex items-center justify-center rounded bg-indigo-100 hover:bg-indigo-200 text-indigo-900 font-bold text-xs cursor-pointer"
                      >
                        +
                      </button>
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-1.5 ml-auto">
                  {uniqueBoxes.length > 0 && (
                    <button
                      type="button"
                      onClick={handleAutoFitToBoxes}
                      className="px-2.5 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-bold shadow-2xs flex items-center gap-1 cursor-pointer"
                      title="Ajustar número de divisiones a las cajas registradas"
                    >
                      <Package size={12} />
                      <span>📦 A Cajas ({uniqueBoxes.length})</span>
                    </button>
                  )}

                  {totalItemsCount > 0 && (
                    <button
                      type="button"
                      onClick={handleAutoFitToArticles}
                      className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold shadow-2xs flex items-center gap-1 cursor-pointer"
                      title="Ajustar número de divisiones al número de artículos"
                    >
                      <Sparkles size={12} />
                      <span>✨ A Artículos ({totalItemsCount})</span>
                    </button>
                  )}

                  {(layoutTree || subdivisions > 1) && (
                    <button
                      type="button"
                      onClick={() => {
                        if (onUnsplitCell) onUnsplitCell();
                        setLayoutTree(null);
                        setSubdivisions(1);
                        setSplitOrientation('vertical');
                        setLocalItems(prev => prev.map(item => {
                          const { subSlot, ...rest } = item;
                          return rest;
                        }));
                      }}
                      className="px-2.5 py-1 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded-lg text-xs font-bold shadow-2xs flex items-center gap-1 cursor-pointer"
                      title="Quitar divisiones y dejar la celda en espacio único"
                    >
                      <RotateCcw size={12} />
                      <span>Quitar</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Lienzo Visual Interactivo: Vista previa de compartimentos con Drag & Drop */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wide flex items-center gap-1.5">
                    <Split size={14} className="text-indigo-600" />
                    Lienzo de Compartimentos ({activeSlots.length} ranuras) • Arrastra y Reordena:
                  </h4>
                  <span className="text-[10px] text-slate-500 italic">
                    Arrastra artículos entre ranuras o usa ▲ / ▼ para cambiar el orden
                  </span>
                </div>

                {/* Renderizado del Lienzo */}
                {layoutTree && layoutTree.type === 'split' ? (
                  <div className="border border-indigo-200 rounded-2xl p-2 bg-slate-50/60 shadow-xs">
                    {renderCompositeLayoutNode(layoutTree)}
                  </div>
                ) : (
                  <div className={`grid gap-2.5 ${
                    splitOrientation === 'horizontal'
                      ? 'grid-cols-1'
                      : subdivisions === 1 ? 'grid-cols-1' :
                        subdivisions === 2 ? 'grid-cols-2' :
                        subdivisions === 3 ? 'grid-cols-3' :
                        'grid-cols-1 sm:grid-cols-2 md:grid-cols-4'
                  }`}>
                    {Array.from({ length: subdivisions }).map((_, slotIdx) => {
                      const slotKey = String(slotIdx + 1);
                      const slotAltKey = String.fromCharCode(65 + slotIdx);
                      const isFirst = slotIdx === 0;

                      const slotItems = localItems.filter(item => {
                        if (item.subSlot === slotKey || item.subSlot === slotAltKey) return true;
                        if (!item.subSlot && isFirst) return true;
                        return false;
                      });

                      const slotTitle = splitOrientation === 'horizontal'
                        ? (subdivisions === 2
                            ? (slotIdx === 0 ? 'Nivel 1: Arriba (A)' : 'Nivel 2: Abajo (B)')
                            : (slotIdx === 0 ? 'Nivel 1: Superior (A)' : slotIdx === subdivisions - 1 ? `Nivel ${slotIdx + 1}: Inferior (${slotAltKey})` : `Nivel ${slotIdx + 1}: Medio (${slotAltKey})`))
                        : `División ${slotIdx + 1} (${slotAltKey})`;

                      return renderSlotDropZone(slotKey, slotTitle, slotItems);
                    })}
                  </div>
                )}
              </div>

            </div>
          )}

          {/* TAB 2: GESTIÓN DE CAJAS / GAVETAS */}
          {activeTab === 'BOXES' && (
            <div className="space-y-4">
              
              <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-3 flex items-start gap-2.5">
                <div className="p-1.5 bg-amber-200 rounded-lg text-amber-900 shrink-0">
                  <Package size={16} />
                </div>
                <div className="text-xs text-amber-950">
                  <span className="font-bold block">Organizador de Cajas y Gavetas</span>
                  <span className="text-[11px] text-amber-800">
                    Crea y asigna cajas físicas dentro de esta celda. Marca la casilla de los artículos que van en cada caja. <strong>Cada artículo pertenece exclusivamente a una sola caja (no se duplican).</strong>
                  </span>
                </div>
              </div>

              {/* Selector de Cajas Existentes y Botón Nueva Caja */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-700 uppercase tracking-wide flex items-center gap-1.5">
                    <Boxes size={14} className="text-amber-600" />
                    Cajas en esta celda ({uniqueBoxes.length}):
                  </span>
                  <button
                    type="button"
                    onClick={handleStartNewBox}
                    className="px-2.5 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-bold shadow-2xs flex items-center gap-1 cursor-pointer transition-colors"
                  >
                    <PackagePlus size={13} />
                    <span>+ Nueva Caja</span>
                  </button>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {uniqueBoxes.length === 0 ? (
                    <div className="w-full text-center py-2.5 bg-slate-50 border border-dashed border-slate-300 rounded-xl text-xs text-slate-500">
                      No hay cajas registradas todavía en esta celda. Escribe un nombre abajo o usa un botón predeterminado para crear la primera.
                    </div>
                  ) : (
                    uniqueBoxes.map(bName => {
                      const isSelected = selectedBoxName === bName;
                      const itemsInThis = localItems.filter(i => (i.boxName || i.boxId)?.trim() === bName);
                      const qtyInThis = itemsInThis.reduce((s, it) => s + (Number(it.quantity) || 0), 0);
                      return (
                        <button
                          key={bName}
                          type="button"
                          onClick={() => handleSelectBox(bName)}
                          className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all flex items-center gap-2 cursor-pointer ${
                            isSelected
                              ? 'bg-amber-600 text-white border-amber-700 shadow-sm ring-2 ring-amber-300'
                              : 'bg-white hover:bg-amber-50 text-amber-950 border-amber-300'
                          }`}
                        >
                          <Package size={13} className={isSelected ? 'text-amber-200' : 'text-amber-600'} />
                          <span>{bName}</span>
                          <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-black ${
                            isSelected ? 'bg-amber-700/80 text-white' : 'bg-amber-100 text-amber-900 border border-amber-200'
                          }`}>
                            {itemsInThis.length} art. ({qtyInThis} pz)
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Panel de Configuración de la Caja Seleccionada */}
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div className="flex-1 min-w-0">
                    <label className="text-[11px] font-bold text-slate-600 uppercase tracking-wide block mb-1">
                      Nombre de la Caja / Gaveta activa:
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={boxNameInput}
                        onChange={(e) => setBoxNameInput(e.target.value)}
                        placeholder="Ej: Caja 1, Gaveta Baleros..."
                        className="w-full sm:max-w-xs font-bold text-xs bg-white border border-slate-300 focus:border-amber-500 rounded-lg px-2.5 py-1.5 text-slate-900 shadow-2xs focus:outline-hidden"
                      />
                      {boxNameInput.trim() && boxNameInput.trim() !== selectedBoxName && uniqueBoxes.includes(selectedBoxName) && (
                        <button
                          type="button"
                          onClick={handleRenameBox}
                          className="px-2.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-bold shadow-2xs flex items-center gap-1 cursor-pointer transition-colors shrink-0"
                        >
                          <Check size={12} />
                          <span>Renombrar</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {uniqueBoxes.includes(selectedBoxName) && (
                    <button
                      type="button"
                      onClick={() => handleDissolveBox(selectedBoxName)}
                      className="px-2.5 py-1.5 bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer self-start sm:self-auto shrink-0 shadow-2xs"
                      title="Quita esta caja de los artículos (quedan sueltos en la celda)"
                    >
                      <Trash2 size={13} />
                      <span>Desagrupar "{selectedBoxName}"</span>
                    </button>
                  )}
                </div>

                {/* Chips Rápidos de Nombres Predeterminados */}
                <div>
                  <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block mb-1">
                    Nombres rápidos:
                  </span>
                  <div className="flex flex-wrap gap-1">
                    {BOX_NAME_PRESETS.map(preset => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => {
                          setBoxNameInput(preset);
                          setSelectedBoxName(preset);
                        }}
                        className="text-[10px] bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 rounded-md px-2 py-0.5 cursor-pointer font-medium"
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Asignación masiva */}
              <div className="flex items-center justify-between text-xs pt-1">
                <span className="font-bold text-slate-700">
                  Artículos asignados a "{boxNameInput.trim() || selectedBoxName}":
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleSelectAllLooseForBox}
                    className="text-[10px] font-bold text-indigo-700 hover:text-indigo-900 bg-indigo-50 border border-indigo-200 rounded px-2 py-0.5 cursor-pointer"
                  >
                    Meter todos los sueltos
                  </button>
                  <button
                    type="button"
                    onClick={handleUnselectAllForBox}
                    className="text-[10px] font-bold text-red-700 hover:text-red-900 bg-red-50 border border-red-200 rounded px-2 py-0.5 cursor-pointer"
                  >
                    Vaciar esta caja
                  </button>
                </div>
              </div>

              {/* Buscador de artículos para asignación a cajas */}
              <div className="relative">
                <Search size={13} className="absolute left-2.5 top-2 text-slate-400" />
                <input
                  type="text"
                  value={boxSearchFilter}
                  onChange={(e) => setBoxSearchFilter(e.target.value)}
                  placeholder="Buscar artículos por código o notas..."
                  className="w-full pl-8 pr-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs placeholder:text-slate-400 focus:outline-hidden focus:border-amber-400 shadow-2xs"
                />
              </div>

              {/* Lista de artículos con selector de caja */}
              <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1">
                {filteredBoxItems.map(item => {
                  const targetBox = (boxNameInput.trim() || selectedBoxName.trim() || 'Caja 1');
                  const curBox = (item.boxName || item.boxId)?.trim();
                  const isInThisBox = curBox === targetBox;
                  const photo = articlePhotoMap?.get(item.articleId?.trim().toUpperCase());

                  return (
                    <div
                      key={item.id}
                      onClick={() => handleToggleItemForBox(item.id)}
                      className={`p-2 rounded-xl border flex items-center justify-between gap-2 cursor-pointer transition-all ${
                        isInThisBox
                          ? 'bg-amber-50 border-amber-400 shadow-xs'
                          : 'bg-white border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          checked={isInThisBox}
                          onChange={() => {}}
                          className="w-4 h-4 rounded text-amber-600 focus:ring-amber-500 cursor-pointer shrink-0"
                        />
                        {photo ? (
                          <img src={photo} alt="" className="w-6 h-6 rounded object-cover shrink-0" />
                        ) : (
                          <Package size={14} className="text-slate-400 shrink-0" />
                        )}
                        <div className="min-w-0">
                          <span className="font-mono font-bold text-xs text-slate-900 block truncate">
                            {item.articleId}
                          </span>
                          <span className="text-[10px] text-slate-500 block truncate">
                            {curBox ? `En: ${curBox}` : 'Suelto'}
                          </span>
                        </div>
                      </div>
                      <span className="text-xs font-black text-slate-700 bg-slate-100 px-1.5 py-0.5 rounded shrink-0">
                        {item.quantity} pz
                      </span>
                    </div>
                  );
                })}
              </div>

            </div>
          )}

          {/* TAB 3: COMBINAR CELDAS */}
          {activeTab === 'MERGE' && (
            <div className="space-y-4">
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
                <span className="text-xs font-bold text-slate-800 block">
                  Combinar Casillas Contiguas:
                </span>
                <p className="text-xs text-slate-500">
                  Agrupa dos o más celdas del rack en un solo espacio amplio para artículos voluminosos.
                </p>

                <div className="pt-2 flex flex-col sm:flex-row gap-2">
                  {onMergeRight && (
                    <button
                      type="button"
                      onClick={onMergeRight}
                      className="flex-1 py-2.5 px-3 bg-indigo-50 hover:bg-indigo-100 text-indigo-900 border border-indigo-200 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-all cursor-pointer shadow-2xs"
                    >
                      <Layers size={14} />
                      <span>Combinar con Celda Derecha 👉</span>
                    </button>
                  )}
                  {onMergeDown && (
                    <button
                      type="button"
                      onClick={onMergeDown}
                      className="flex-1 py-2.5 px-3 bg-indigo-50 hover:bg-indigo-100 text-indigo-900 border border-indigo-200 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-all cursor-pointer shadow-2xs"
                    >
                      <Layers size={14} />
                      <span>Combinar con Celda Abajo 👇</span>
                    </button>
                  )}
                </div>

                {isMerged && onUnmerge && (
                  <div className="pt-2 border-t border-slate-200">
                    <button
                      type="button"
                      onClick={onUnmerge}
                      className="w-full py-2.5 px-3 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-all cursor-pointer shadow-xs"
                    >
                      <RotateCcw size={14} className="text-amber-700" />
                      <span>Separar / Descombinar a celdas 1×1 originales ✂️</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 4: FORMA DE RACK IRREGULAR / HUECOS */}
          {activeTab === 'SHAPE' && (
            <div className="space-y-4">
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
                <span className="text-xs font-bold text-slate-800 block">
                  Ajuste de Forma Irregular (Huecos, Pilares o Salientes):
                </span>
                <p className="text-xs text-slate-500">
                  Si tu rack tiene un hueco por un pilar o estante faltante, desactiva esta casilla individualmente para que no aparezca en los conteos ni en la matriz.
                </p>

                <div className="pt-1 flex flex-col gap-2">
                  {onToggleDisabled && (
                    <button
                      type="button"
                      onClick={onToggleDisabled}
                      className={`p-3 rounded-xl border text-left flex items-center gap-2.5 transition-all shadow-sm cursor-pointer ${
                        cell.disabled
                          ? 'bg-emerald-50 border-emerald-300 text-emerald-900 hover:bg-emerald-100'
                          : 'bg-amber-50 border-amber-300 text-amber-900 hover:bg-amber-100'
                      }`}
                    >
                      {cell.disabled ? (
                        <>
                          <Eye size={18} className="text-emerald-600 shrink-0" />
                          <div>
                            <span className="text-xs font-bold block">Habilitar Casilla F{cell.row + 1}-C{cell.col + 1}</span>
                            <span className="text-[10px] text-emerald-700">Esta casilla actualmente está oculta/desactivada</span>
                          </div>
                        </>
                      ) : (
                        <>
                          <EyeOff size={18} className="text-amber-600 shrink-0" />
                          <div>
                            <span className="text-xs font-bold block">Desactivar Casilla (Hueco Irregular)</span>
                            <span className="text-[10px] text-amber-700">Oculta la celda dejando un espacio vacío en la cuadrícula</span>
                          </div>
                        </>
                      )}
                    </button>
                  )}

                  {onDeleteCell && (
                    <button
                      type="button"
                      onClick={onDeleteCell}
                      className="p-3 rounded-xl border border-red-200 hover:bg-red-50 text-red-700 text-left flex items-center gap-2.5 transition-all shadow-2xs cursor-pointer"
                    >
                      <Trash2 size={18} className="text-red-600 shrink-0" />
                      <div>
                        <span className="text-xs font-bold block">Eliminar Celda del Rack</span>
                        <span className="text-[10px] text-red-500">Marca esta celda como eliminada permanentemente</span>
                      </div>
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

        </div>

        {/* Modal Footer */}
        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-2.5 shrink-0">
          <div className="text-xs text-slate-500">
            {layoutTree ? (
              <span className="font-semibold text-indigo-900">
                Layout Compuesto: {activeSlots.length} ranuras • {uniqueBoxes.length} cajas • {totalItemsCount} artículos
              </span>
            ) : subdivisions > 1 ? (
              <span className="font-semibold text-indigo-900">
                {subdivisions} divisiones • {uniqueBoxes.length} cajas • {totalItemsCount} artículos
              </span>
            ) : uniqueBoxes.length > 0 ? (
              <span className="font-semibold text-amber-900">
                {uniqueBoxes.length} {uniqueBoxes.length === 1 ? 'caja' : 'cajas'} configuradas • {totalItemsCount} artículos
              </span>
            ) : (
              <span>Celda estándar sin subdivisiones ni cajas</span>
            )}
          </div>

          <div className="flex items-center gap-2 self-end sm:self-auto">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 border border-slate-300 hover:bg-slate-100 text-slate-700 rounded-xl text-xs font-semibold transition-colors cursor-pointer"
            >
              Cancelar
            </button>

            <button
              type="button"
              onClick={handleApply}
              className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold shadow-md shadow-indigo-600/20 transition-all flex items-center gap-1.5 cursor-pointer"
            >
              <Check size={14} />
              <span>Guardar y Aplicar</span>
            </button>
          </div>
        </div>

      </div>
    </div>
  );
};
