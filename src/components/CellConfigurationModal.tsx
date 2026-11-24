import React, { useState, useEffect, useMemo } from 'react';
import { 
  X, 
  Settings2, 
  Split, 
  Sparkles, 
  Layers, 
  RotateCcw, 
  ChevronRight, 
  ChevronDown, 
  Trash2, 
  Check, 
  Package, 
  Boxes,
  EyeOff,
  Eye,
  ArrowRightLeft,
  PackagePlus,
  Search,
  CheckSquare
} from 'lucide-react';
import type { Cell, CellItem, Rack, Article } from '../types';
import { useModalClose } from '../hooks/useModalClose';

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
  onDeleteCell
}) => {
  const [subdivisions, setSubdivisions] = useState<number>(1);
  const [localItems, setLocalItems] = useState<CellItem[]>([]);
  const [activeTab, setActiveTab] = useState<'SUBDIVISIONS' | 'BOXES' | 'MERGE' | 'SHAPE'>('SUBDIVISIONS');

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
      const initialOrientation = cell.splitType === 'horizontal' ? 'horizontal' : 'vertical';
      setSplitOrientation(initialOrientation);
      const initialSubs = cell.subdivisions && cell.subdivisions > 1 
        ? cell.subdivisions 
        : (cell.splitType === 'vertical' || cell.splitType === 'horizontal' ? 2 : 1);
      setSubdivisions(initialSubs);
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

  if (!isOpen) return null;

  const totalItemsCount = localItems.length;

  // Cajas únicas en la celda
  const uniqueBoxes = Array.from(new Set(
    localItems.map(i => (i.boxName || i.boxId)?.trim()).filter(Boolean)
  )) as string[];

  // 1. Auto-ajustar divisiones verticales al número de artículos
  const handleAutoFitToArticles = () => {
    const targetCount = Math.max(1, localItems.length);
    setSubdivisions(targetCount);

    // Asignar cada artículo a su propia división vertical
    const updated = localItems.map((item, idx) => ({
      ...item,
      subSlot: String(idx + 1)
    }));
    setLocalItems(updated);
  };

  // 2. Auto-ajustar divisiones verticales al número de cajas registradas
  const handleAutoFitToBoxes = () => {
    if (uniqueBoxes.length === 0) return;
    const targetCount = Math.max(1, uniqueBoxes.length);
    setSubdivisions(targetCount);

    // Mapear cada caja a un slot numérico secuencial (1, 2, 3...)
    const boxToSlotMap = new Map<string, string>();
    uniqueBoxes.forEach((bName, idx) => {
      boxToSlotMap.set(bName, String(idx + 1));
    });

    const updated = localItems.map(item => {
      const b = (item.boxName || item.boxId)?.trim();
      if (b && boxToSlotMap.has(b)) {
        return { ...item, subSlot: boxToSlotMap.get(b) };
      }
      // Si no tiene caja, dejar en división 1
      return { ...item, subSlot: '1' };
    });
    setLocalItems(updated);
  };

  // Cambiar cantidad de divisiones
  const handleSetSubdivisions = (count: number) => {
    const safeCount = Math.max(1, Math.min(10, count));
    setSubdivisions(safeCount);

    // Si reducimos divisiones, reasignar items que hayan quedado en ranuras superiores
    const updated = localItems.map(item => {
      const currentSlotNum = parseInt(item.subSlot || '1', 10);
      if (isNaN(currentSlotNum) || currentSlotNum > safeCount) {
        return { ...item, subSlot: '1' };
      }
      return item;
    });
    setLocalItems(updated);
  };

  // Mover artículo a otra división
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

  // === MÉTODOS DE GESTIÓN DE CAJAS (TAB 2) ===

  // Seleccionar una caja para ver o editar
  const handleSelectBox = (name: string) => {
    const clean = name.trim();
    setSelectedBoxName(clean);
    setBoxNameInput(clean);
  };

  // Comenzar la creación de una nueva caja
  const handleStartNewBox = () => {
    let counter = 1;
    while (uniqueBoxes.includes(`Caja ${counter}`)) {
      counter++;
    }
    const newName = `Caja ${counter}`;
    setSelectedBoxName(newName);
    setBoxNameInput(newName);
  };

  // Renombrar la caja activa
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

  // Desagrupar / eliminar una caja (los artículos quedan sueltos, sin eliminarse)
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

  // Alternar asignación de un artículo en la caja actual (CON CHECKBOX, SIN DUPLICADOS)
  const handleToggleItemForBox = (itemId: string) => {
    const targetBox = (boxNameInput.trim() || selectedBoxName.trim() || 'Caja 1');
    setLocalItems(prev => prev.map(item => {
      if (item.id === itemId) {
        const curBox = (item.boxName || item.boxId)?.trim();
        const isInThisBox = curBox === targetBox;
        if (isInThisBox) {
          // Desasignar de la caja -> queda como artículo suelto en la celda
          const { boxName, boxId, ...rest } = item;
          return rest;
        } else {
          // Asignar a esta caja (automáticamente sale de cualquier otra caja previa)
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

  // Asignar todos los artículos sueltos a la caja activa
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

  // Quitar todos los artículos de la caja activa (quedan sueltos)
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
    const isDivided = subdivisions > 1;
    const updatedCell: Cell = {
      ...cell,
      subdivisions: isDivided ? subdivisions : 1,
      splitType: isDivided ? splitOrientation : 'none',
      items: localItems
    };
    onSaveCell(updatedCell);
    onClose();
  };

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

  const isMerged = (cell.colSpan && cell.colSpan > 1) || (cell.rowSpan && cell.rowSpan > 1);

  // Helper para renderizar un artículo dentro de la vista previa de una ranura
  const renderArticleCard = (item: CellItem, slotKey: string, isFirst: boolean) => {
    const photo = articlePhotoMap?.get(item.articleId?.trim().toUpperCase());
    const artInfo = articleMap.get(item.articleId?.trim().toUpperCase());

    return (
      <div 
        key={item.id}
        className="bg-white border border-slate-200 rounded-lg p-1.5 shadow-2xs space-y-1"
      >
        <div className="flex items-center gap-1.5">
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
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between">
              <span className="font-mono font-bold text-xs text-blue-700 truncate">
                {item.articleId}
              </span>
              <span className="text-[10px] font-bold text-slate-700 ml-1">
                {item.quantity} pz
              </span>
            </div>
            <p className="text-[9px] text-slate-500 truncate" title={item.notes || artInfo?.description}>
              {item.notes || artInfo?.description || 'Sin notas'}
            </p>
          </div>
        </div>

        {/* Selector para mover a otra división si hay más de 1 */}
        {subdivisions > 1 && (
          <div className="flex items-center justify-end gap-1 pt-1 border-t border-slate-100">
            <span className="text-[9px] text-slate-400 font-medium">Mover a:</span>
            <select
              value={item.subSlot || (isFirst ? '1' : slotKey)}
              onChange={(e) => handleMoveItemToSlot(item.id, e.target.value)}
              className="text-[10px] font-bold bg-slate-100 border border-slate-200 rounded px-1 py-0.5 text-slate-700 focus:outline-hidden cursor-pointer"
            >
              {Array.from({ length: subdivisions }).map((_, targetIdx) => {
                const optLabel = splitOrientation === 'horizontal'
                  ? (subdivisions === 2 ? (targetIdx === 0 ? 'Arriba (A)' : 'Abajo (B)') : `Nivel ${targetIdx + 1}`)
                  : `División ${targetIdx + 1}`;
                return (
                  <option key={targetIdx} value={String(targetIdx + 1)}>
                    {optLabel}
                  </option>
                );
              })}
            </select>
          </div>
        )}
      </div>
    );
  };

  return (
    <div 
      className="fixed inset-0 z-[80] bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto animate-in fade-in duration-150"
      {...backdropProps}
    >
      <div 
        className="bg-white w-full max-w-2xl rounded-2xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[90vh]"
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
                  Configurar Celda Fila {cell.row + 1} - Columna {cell.col + 1}
                </h3>
                <span className="text-[10px] font-mono bg-indigo-500/30 text-indigo-300 border border-indigo-400/40 px-2 py-0.5 rounded-full font-semibold">
                  {rack.name}
                </span>
              </div>
              <p className="text-[11px] text-slate-400">
                Ajusta divisiones verticales, organiza cajas y artículos separados, o adapta la forma del rack.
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
        <div className="flex items-center border-b border-slate-200 bg-slate-50 px-5 pt-2 gap-2 text-xs font-bold overflow-x-auto">
          <button
            type="button"
            onClick={() => setActiveTab('SUBDIVISIONS')}
            className={`pb-2.5 px-3 border-b-2 flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 ${
              activeTab === 'SUBDIVISIONS'
                ? 'border-indigo-600 text-indigo-700'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Split size={14} />
            <span>
              Divisiones {splitOrientation === 'horizontal' ? 'Horizontales ⬒' : 'Verticales ◫'} ({subdivisions})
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
            <span>Cajas / Gavetas ({uniqueBoxes.length})</span>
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
            <span>Rack Irregular / Huecos</span>
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-5 overflow-y-auto space-y-4 flex-1">
          
          {/* TAB 1: DIVISIONES */}
          {activeTab === 'SUBDIVISIONS' && (
            <div className="space-y-4">

              {/* Selector de Orientación: Vertical vs Horizontal */}
              <div className="bg-slate-100 border border-slate-200 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div>
                  <span className="text-xs font-bold text-slate-800 block">
                    Orientación de la división:
                  </span>
                  <span className="text-[11px] text-slate-500">
                    Elige si deseas separar la celda en columnas contiguas o en niveles apilados.
                  </span>
                </div>
                <div className="inline-flex rounded-xl p-1 bg-white border border-slate-300 gap-1 shrink-0 shadow-2xs">
                  <button
                    type="button"
                    onClick={() => {
                      setSplitOrientation('vertical');
                      if (subdivisions < 2) setSubdivisions(2);
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                      splitOrientation === 'vertical'
                        ? 'bg-indigo-600 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                    }`}
                  >
                    <span>◫ Vertical (Columnas)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSplitOrientation('horizontal');
                      if (subdivisions < 2) setSubdivisions(2);
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                      splitOrientation === 'horizontal'
                        ? 'bg-indigo-600 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                    }`}
                  >
                    <span>⬒ Horizontal (Niveles)</span>
                  </button>
                </div>
              </div>
              
              {/* Stepper y Botones Mágicos de Auto-Ajuste */}
              <div className="bg-indigo-50/60 border border-indigo-200 rounded-xl p-3.5 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div>
                    <span className="text-xs font-bold text-indigo-950 block">
                      Cantidad de divisiones {splitOrientation === 'horizontal' ? 'horizontales (niveles / pisos)' : 'verticales (columnas)'}:
                    </span>
                    <span className="text-[11px] text-indigo-800/80">
                      {splitOrientation === 'horizontal'
                        ? 'Crea niveles horizontales apilados (Arriba / Abajo o Pisos 1 a 6).'
                        : 'Crea casillas verticales separadas (1 al lado de la otra) dentro de esta celda.'}
                    </span>
                  </div>

                  {/* Stepper numérico */}
                  <div className="flex items-center gap-2 bg-white border border-indigo-300 rounded-xl p-1 shadow-2xs self-start sm:self-auto">
                    <button
                      type="button"
                      onClick={() => handleSetSubdivisions(subdivisions - 1)}
                      disabled={subdivisions <= 1}
                      className="w-7 h-7 flex items-center justify-center rounded-lg bg-slate-100 hover:bg-slate-200 disabled:opacity-30 text-slate-700 font-bold text-sm cursor-pointer"
                    >
                      -
                    </button>
                    <span className="font-mono font-black text-sm text-indigo-950 px-2 min-w-[32px] text-center">
                      {subdivisions}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleSetSubdivisions(subdivisions + 1)}
                      disabled={subdivisions >= (splitOrientation === 'horizontal' ? 6 : 10)}
                      className="w-7 h-7 flex items-center justify-center rounded-lg bg-indigo-100 hover:bg-indigo-200 text-indigo-900 font-bold text-sm cursor-pointer"
                    >
                      +
                    </button>
                  </div>
                </div>

                {/* Botones de Auto-Ajuste Inteligente (Cajas o Artículos) */}
                <div className="pt-2 border-t border-indigo-200/80 flex flex-wrap items-center gap-2">
                  {/* Botón para Cajas si existen en la celda */}
                  {uniqueBoxes.length > 0 && (
                    <button
                      type="button"
                      onClick={handleAutoFitToBoxes}
                      className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 active:scale-98 text-white rounded-lg text-xs font-bold shadow-xs transition-all flex items-center gap-1.5 cursor-pointer"
                      title={`Genera ${uniqueBoxes.length} divisiones (una por cada caja) y coloca sus artículos correspondientes`}
                    >
                      <Package size={13} className="text-amber-200" />
                      <span>📦 Ajustar al número de cajas ({uniqueBoxes.length} divisiones)</span>
                    </button>
                  )}

                  {/* Botón para Artículos */}
                  {totalItemsCount > 0 && (
                    <button
                      type="button"
                      onClick={handleAutoFitToArticles}
                      className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 active:scale-98 text-white rounded-lg text-xs font-bold shadow-xs transition-all flex items-center gap-1.5 cursor-pointer"
                      title="Genera tantas divisiones como artículos haya y asigna uno a cada ranura"
                    >
                      <Sparkles size={13} className="text-amber-300" />
                      <span>✨ Ajustar al número de artículos ({totalItemsCount} divisiones)</span>
                    </button>
                  )}

                  <span className="text-[11px] text-indigo-800/80 italic ml-auto">
                    {uniqueBoxes.length > 0 
                      ? `${uniqueBoxes.length} cajas detectadas en esta celda.`
                      : 'Distribuye automáticamente artículos por compartimentos.'}
                  </span>
                </div>
              </div>

              {/* Vista previa de las ranuras y asignación de artículos / cajas */}
              <div>
                <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wide mb-2 flex items-center gap-1.5">
                  <Split size={14} className="text-indigo-600" />
                  Compartimentos Generados ({subdivisions} {splitOrientation === 'horizontal' ? 'niveles' : 'columnas'}):
                </h4>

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
                    const slotAltKey = String.fromCharCode(65 + slotIdx); // A, B, C...
                    const isFirst = slotIdx === 0;

                    // Items asignados a esta ranura
                    const slotItems = localItems.filter(item => {
                      if (item.subSlot === slotKey || item.subSlot === slotAltKey) return true;
                      if (!item.subSlot && isFirst) return true;
                      return false;
                    });

                    const totalPiecesInSlot = slotItems.reduce((acc, it) => acc + (Number(it.quantity) || 0), 0);

                    // Cajas y artículos sueltos en este compartimento
                    const slotBoxNames = Array.from(new Set(
                      slotItems.map(i => (i.boxName || i.boxId)?.trim()).filter(Boolean)
                    )) as string[];
                    const looseSlotItems = slotItems.filter(i => !(i.boxName || i.boxId)?.trim());

                    const slotTitle = splitOrientation === 'horizontal'
                      ? (subdivisions === 2
                          ? (slotIdx === 0 ? 'Nivel 1: Arriba (A)' : 'Nivel 2: Abajo (B)')
                          : (slotIdx === 0 ? 'Nivel 1: Superior (A)' : slotIdx === subdivisions - 1 ? `Nivel ${slotIdx + 1}: Inferior (${slotAltKey})` : `Nivel ${slotIdx + 1}: Medio (${slotAltKey})`))
                      : `División ${slotIdx + 1} (${slotAltKey})`;

                    return (
                      <div 
                        key={slotIdx}
                        className="bg-slate-50 border-2 border-dashed border-indigo-300 rounded-xl p-2.5 flex flex-col justify-between min-h-[140px] shadow-2xs"
                      >
                        {/* Cabecera de la Ranura */}
                        <div className="flex items-center justify-between border-b border-indigo-200/70 pb-1.5 mb-2">
                          <span className="font-mono text-xs font-black text-indigo-900">
                            {slotTitle}
                          </span>
                          <span className="text-[10px] bg-indigo-100 text-indigo-800 font-bold px-1.5 py-0.2 rounded border border-indigo-200">
                            {totalPiecesInSlot} pzs
                          </span>
                        </div>

                        {/* Artículos dentro de esta división (agrupados por caja si corresponde) */}
                        <div className="space-y-1.5 flex-1 overflow-y-auto max-h-52 pr-1">
                          {slotItems.length === 0 ? (
                            <div className="text-center py-4 text-slate-400 text-[10px] italic">
                              Espacio vacío
                            </div>
                          ) : (
                            <>
                              {/* Cajas en esta ranura */}
                              {slotBoxNames.map(bName => {
                                const boxItemsInSlot = slotItems.filter(i => (i.boxName || i.boxId)?.trim() === bName);
                                return (
                                  <div key={bName} className="border border-amber-300 bg-amber-50/70 rounded-lg p-1.5 space-y-1">
                                    <div className="flex items-center justify-between text-[10px] font-black text-amber-950 pb-0.5 border-b border-amber-200/80">
                                      <span className="flex items-center gap-1 truncate">
                                        <Package size={11} className="text-amber-700 shrink-0" />
                                        <span>{bName}</span>
                                      </span>
                                      <span className="bg-amber-200/90 text-amber-900 px-1 py-0.2 rounded text-[9px] shrink-0">
                                        {boxItemsInSlot.length} art.
                                      </span>
                                    </div>
                                    <div className="space-y-1">
                                      {boxItemsInSlot.map(item => renderArticleCard(item, slotKey, isFirst))}
                                    </div>
                                  </div>
                                );
                              })}

                              {/* Artículos sueltos (sin caja) en esta ranura */}
                              {looseSlotItems.length > 0 && (
                                <div className="space-y-1">
                                  {slotBoxNames.length > 0 && (
                                    <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider pt-0.5">
                                      Artículos Sueltos:
                                    </div>
                                  )}
                                  {looseSlotItems.map(item => renderArticleCard(item, slotKey, isFirst))}
                                </div>
                              )}
                            </>
                          )}
                        </div>

                        {/* Asignar caja completa a esta división */}
                        {uniqueBoxes.length > 0 && subdivisions > 1 && (
                          <div className="mt-2 pt-1.5 border-t border-slate-200">
                            <span className="text-[9px] font-bold text-amber-900 block mb-0.5">📦 Meter Caja:</span>
                            <div className="flex flex-wrap gap-1">
                              {uniqueBoxes.map(bName => (
                                <button
                                  key={bName}
                                  type="button"
                                  onClick={() => handleMoveBoxToSlot(bName, slotKey)}
                                  className="text-[9px] font-bold bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300 rounded px-1.5 py-0.5 flex items-center gap-0.5 cursor-pointer"
                                  title={`Mover todos los artículos de la caja ${bName} a la División ${slotIdx + 1}`}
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
                  })}
                </div>
              </div>

            </div>
          )}

          {/* TAB 2: GESTIÓN DE CAJAS / GAVETAS */}
          {activeTab === 'BOXES' && (
            <div className="space-y-4">
              
              {/* Banner Informativo */}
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

                  {/* Botón de desagrupar si la caja existe */}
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
                          if (uniqueBoxes.includes(preset)) {
                            handleSelectBox(preset);
                          } else {
                            setSelectedBoxName(preset);
                          }
                        }}
                        className="text-[10px] font-semibold bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-md px-2 py-0.5 cursor-pointer transition-colors"
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Lista de Artículos con Checkboxes */}
              <div className="space-y-2">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-slate-800 uppercase tracking-wide flex items-center gap-1.5">
                      <CheckSquare size={14} className="text-indigo-600" />
                      Asignar Artículos a "{boxNameInput.trim() || selectedBoxName}":
                    </span>
                    <span className="text-[11px] font-bold bg-amber-100 text-amber-900 border border-amber-300 px-2 py-0.2 rounded-full">
                      {localItems.filter(i => (i.boxName || i.boxId)?.trim() === (boxNameInput.trim() || selectedBoxName)).length} seleccionados
                    </span>
                  </div>

                  {/* Acciones rápidas de selección */}
                  <div className="flex items-center gap-1.5 text-xs">
                    <button
                      type="button"
                      onClick={handleSelectAllLooseForBox}
                      className="text-[10px] font-bold text-indigo-700 hover:text-indigo-900 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded px-2 py-0.5 cursor-pointer transition-colors"
                    >
                      + Marcar sueltos
                    </button>
                    <button
                      type="button"
                      onClick={handleUnselectAllForBox}
                      className="text-[10px] font-bold text-slate-600 hover:text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded px-2 py-0.5 cursor-pointer transition-colors"
                    >
                      Deseleccionar todos
                    </button>
                  </div>
                </div>

                {/* Buscador de artículos si hay más de 4 */}
                {localItems.length > 4 && (
                  <div className="relative">
                    <Search size={13} className="absolute left-2.5 top-2.5 text-slate-400" />
                    <input
                      type="text"
                      value={boxSearchFilter}
                      onChange={(e) => setBoxSearchFilter(e.target.value)}
                      placeholder="Filtrar por código o descripción..."
                      className="w-full text-xs bg-slate-50 border border-slate-200 rounded-lg pl-7 pr-3 py-1.5 focus:bg-white focus:outline-hidden focus:border-amber-500"
                    />
                  </div>
                )}

                {/* Lista de Artículos */}
                <div className="space-y-1.5 max-h-64 overflow-y-auto pr-1">
                  {filteredBoxItems.length === 0 ? (
                    <div className="text-center py-6 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-400 italic">
                      {localItems.length === 0 ? 'Esta celda no tiene artículos registrados todavía.' : 'Ningún artículo coincide con la búsqueda.'}
                    </div>
                  ) : (
                    filteredBoxItems.map(item => {
                      const currentTarget = (boxNameInput.trim() || selectedBoxName.trim() || 'Caja 1');
                      const itemBox = (item.boxName || item.boxId)?.trim();
                      const isInThisBox = itemBox === currentTarget;
                      const otherBox = !isInThisBox ? itemBox : null;
                      const photo = articlePhotoMap?.get(item.articleId?.trim().toUpperCase());
                      const artInfo = articleMap.get(item.articleId?.trim().toUpperCase());

                      return (
                        <div
                          key={item.id}
                          onClick={() => handleToggleItemForBox(item.id)}
                          className={`p-2 rounded-xl border flex items-center justify-between gap-3 transition-all cursor-pointer select-none ${
                            isInThisBox
                              ? 'bg-emerald-50/80 border-emerald-300 ring-1 ring-emerald-400/80 shadow-2xs'
                              : otherBox
                              ? 'bg-amber-50/40 border-amber-200 hover:bg-amber-50/70'
                              : 'bg-white border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0 flex-1">
                            <input
                              type="checkbox"
                              checked={isInThisBox}
                              onChange={() => handleToggleItemForBox(item.id)}
                              className="w-4 h-4 rounded text-emerald-600 accent-emerald-600 cursor-pointer shrink-0"
                            />
                            {photo ? (
                              <img
                                src={photo}
                                alt={item.articleId}
                                className="w-8 h-8 rounded-lg object-cover border border-slate-200 shrink-0 shadow-2xs"
                              />
                            ) : (
                              <div className="w-8 h-8 rounded-lg bg-slate-100 border border-slate-200 flex items-center justify-center shrink-0 text-slate-400">
                                <Package size={14} />
                              </div>
                            )}
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                <span className="font-mono font-bold text-xs text-slate-900 truncate">
                                  {item.articleId}
                                </span>
                                <span className="text-[10px] font-black text-slate-700 bg-slate-100 border border-slate-200 px-1.5 py-0.2 rounded">
                                  {item.quantity} pz
                                </span>
                              </div>
                              <p className="text-[10px] text-slate-500 truncate" title={item.notes || artInfo?.description}>
                                {item.notes || artInfo?.description || 'Sin notas'}
                              </p>
                            </div>
                          </div>

                          <div className="shrink-0">
                            {isInThisBox ? (
                              <span className="text-[10px] font-bold bg-emerald-100 text-emerald-900 border border-emerald-300 px-2 py-0.5 rounded-full flex items-center gap-1">
                                <Check size={11} className="stroke-[3]" />
                                <span>En {currentTarget}</span>
                              </span>
                            ) : otherBox ? (
                              <span
                                className="text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300 px-2 py-0.5 rounded-full flex items-center gap-1"
                                title="Pertenece a otra caja. Al marcar el checkbox se transferirá a esta caja."
                              >
                                <Package size={10} className="text-amber-700" />
                                <span>En: {otherBox}</span>
                              </span>
                            ) : (
                              <span className="text-[10px] font-medium bg-slate-100 text-slate-600 border border-slate-200 px-2 py-0.5 rounded-full">
                                ⚪ Suelto
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

            </div>
          )}

          {/* TAB 3: COMBINAR CELDAS */}
          {activeTab === 'MERGE' && (
            <div className="space-y-4">
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
                <span className="text-xs font-bold text-slate-700 block">
                  Combinar con celdas adyacentes del rack:
                </span>
                <p className="text-xs text-slate-500">
                  Une esta celda con sus vecinas para crear espacios más anchos o altos para mercancía voluminosa.
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                  <button
                    type="button"
                    disabled={!onMergeRight || (cell.col + (cell.colSpan || 1) >= rack.cols)}
                    onClick={onMergeRight}
                    className={`p-3 rounded-xl border text-left flex items-center gap-2.5 transition-all shadow-sm ${
                      cell.col + (cell.colSpan || 1) < rack.cols
                        ? 'bg-white hover:bg-indigo-50 border-indigo-300 text-indigo-900 cursor-pointer active:scale-98'
                        : 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed opacity-60'
                    }`}
                  >
                    <ChevronRight size={18} className="text-indigo-600 shrink-0" />
                    <div>
                      <span className="text-xs font-bold block">Combinar Lateral (Derecha) ➡️</span>
                      <span className="text-[10px] text-slate-500">Expande 1 columna hacia la derecha</span>
                    </div>
                  </button>

                  <button
                    type="button"
                    disabled={!onMergeDown || (cell.row + (cell.rowSpan || 1) >= rack.rows)}
                    onClick={onMergeDown}
                    className={`p-3 rounded-xl border text-left flex items-center gap-2.5 transition-all shadow-sm ${
                      cell.row + (cell.rowSpan || 1) < rack.rows
                        ? 'bg-white hover:bg-indigo-50 border-indigo-300 text-indigo-900 cursor-pointer active:scale-98'
                        : 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed opacity-60'
                    }`}
                  >
                    <ChevronDown size={18} className="text-indigo-600 shrink-0" />
                    <div>
                      <span className="text-xs font-bold block">Combinar Vertical (Abajo) ⬇️</span>
                      <span className="text-[10px] text-slate-500">Expande 1 fila hacia abajo</span>
                    </div>
                  </button>
                </div>

                {/* Separar si ya está combinada */}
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
                  Si tu rack no es un rectángulo perfecto (tiene un hueco por un pilar, forma en L, o un estante faltante), puedes desactivar esta casilla individualmente para que no aparezca en los conteos ni en la matriz.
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
        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between shrink-0">
          <div className="text-xs text-slate-500">
            {subdivisions > 1 ? (
              <span className="font-semibold text-indigo-900">
                {subdivisions} divisiones verticales • {uniqueBoxes.length} cajas • {totalItemsCount} artículos
              </span>
            ) : uniqueBoxes.length > 0 ? (
              <span className="font-semibold text-amber-900">
                {uniqueBoxes.length} {uniqueBoxes.length === 1 ? 'caja' : 'cajas'} configuradas • {totalItemsCount} artículos
              </span>
            ) : (
              <span>Celda estándar sin subdivisiones ni cajas</span>
            )}
          </div>

          <div className="flex items-center gap-2">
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
