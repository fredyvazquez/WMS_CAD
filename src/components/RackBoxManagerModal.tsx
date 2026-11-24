import React, { useState, useMemo, useEffect } from 'react';
import { 
  X, Package, PackagePlus, Trash2, Check, Lock, 
  Search, AlertTriangle, Layers, CheckSquare
} from 'lucide-react';
import type { Rack, Cell, CellItem, Article } from '../types';
import { useModalClose } from '../hooks/useModalClose';

interface RackBoxManagerModalProps {
  isOpen: boolean;
  onClose: () => void;
  rack: Rack;
  initialCellRow?: number;
  initialCellCol?: number;
  initialBoxName?: string | null;
  articleMap: Map<string, Article>;
  onSaveBox: (params: {
    boxName: string;
    selectedItemIds: string[];
    cellRow: number;
    cellCol: number;
    originalBoxName?: string;
  }) => void;
  onDeleteBox: (params: {
    boxName: string;
    cellRow: number;
    cellCol: number;
  }) => void;
}

const BOX_NAME_PRESETS = [
  'Caja 1',
  'Caja 2',
  'Caja 3',
  'Caja 4',
  'Gaveta A',
  'Gaveta B',
  'Gaveta C',
  'Gaveta Baleros',
  'Gaveta Tornillería'
];

export const RackBoxManagerModal: React.FC<RackBoxManagerModalProps> = ({
  isOpen,
  onClose,
  rack,
  initialCellRow = 0,
  initialCellCol = 0,
  initialBoxName = null,
  articleMap,
  onSaveBox,
  onDeleteBox
}) => {
  const { backdropProps, contentProps } = useModalClose({
    id: `rack-box-manager-${rack?.id || 'r'}-${initialCellRow}-${initialCellCol}`,
    isOpen,
    onClose,
  });

  const [selectedCellCoord, setSelectedCellCoord] = useState<{ row: number; col: number }>({
    row: initialCellRow,
    col: initialCellCol
  });

  const [activeTab, setActiveTab] = useState<string>(initialBoxName ? `EDIT_${initialBoxName}` : 'NEW');
  const [boxNameInput, setBoxNameInput] = useState<string>(initialBoxName || '');
  const [originalBoxName, setOriginalBoxName] = useState<string | null>(initialBoxName || null);
  const [selectedItemIds, setSelectedItemIds] = useState<Set<string>>(new Set());
  const [searchFilter, setSearchFilter] = useState<string>('');
  const [showOtherCells, setShowOtherCells] = useState<boolean>(false);
  const [warningMessage, setWarningMessage] = useState<string | null>(null);

  // Sync when initialCellRow/initialCellCol/initialBoxName changes on modal open
  useEffect(() => {
    if (isOpen) {
      setSelectedCellCoord({ row: initialCellRow, col: initialCellCol });
      const boxToEdit = initialBoxName || null;
      setOriginalBoxName(boxToEdit);
      setBoxNameInput(boxToEdit || '');
      setActiveTab(boxToEdit ? `EDIT_${boxToEdit}` : 'NEW');
      setSearchFilter('');
      setWarningMessage(null);
    }
  }, [isOpen, initialCellRow, initialCellCol, initialBoxName]);

  // Current target cell
  const currentCell: Cell | null = useMemo(() => {
    if (!rack || !rack.cells) return null;
    return rack.cells.find(c => c.row === selectedCellCoord.row && c.col === selectedCellCoord.col) || null;
  }, [rack, selectedCellCoord]);

  // Normalized items in the target cell
  const targetCellItems: CellItem[] = useMemo(() => {
    if (!currentCell) return [];
    if (currentCell.items && currentCell.items.length > 0) {
      return currentCell.items;
    }
    if (currentCell.articleId) {
      const stableId = currentCell.id || `c-${currentCell.row}-${currentCell.col}-item-0`;
      return [{
        id: stableId,
        articleId: currentCell.articleId,
        quantity: currentCell.quantity !== undefined ? currentCell.quantity : 0
      }];
    }
    return [];
  }, [currentCell]);

  // List of existing box names inside the target cell
  const existingBoxesInCell = useMemo(() => {
    const set = new Set<string>();
    targetCellItems.forEach(i => {
      const b = i.boxName || i.boxId;
      if (b && b.trim()) set.add(b.trim());
    });
    return Array.from(set);
  }, [targetCellItems]);

  // Other cells in the rack with items
  const otherCellsItems = useMemo(() => {
    if (!rack || !rack.cells) return [];
    const itemsWithCell: Array<{ item: CellItem; cell: Cell }> = [];
    rack.cells.forEach(c => {
      if (c.row === selectedCellCoord.row && c.col === selectedCellCoord.col) return;
      const cItems = (c.items && c.items.length > 0)
        ? c.items
        : (c.articleId ? [{
            id: c.id || `c-${c.row}-${c.col}-item-0`,
            articleId: c.articleId,
            quantity: c.quantity !== undefined ? c.quantity : 0
          }] : []);
      cItems.forEach(it => {
        itemsWithCell.push({ item: it, cell: c });
      });
    });
    return itemsWithCell;
  }, [rack, selectedCellCoord]);

  // Populate selected items when switching tabs or loading box
  useEffect(() => {
    if (!isOpen) return;

    if (activeTab === 'NEW') {
      setBoxNameInput('');
      setOriginalBoxName(null);
      setSelectedItemIds(new Set());
      setWarningMessage(null);
    } else if (activeTab.startsWith('EDIT_')) {
      const bName = activeTab.replace('EDIT_', '');
      setBoxNameInput(bName);
      setOriginalBoxName(bName);
      const preselected = new Set<string>();
      targetCellItems.forEach(i => {
        if ((i.boxName || i.boxId) === bName) {
          preselected.add(i.id);
        }
      });
      setSelectedItemIds(preselected);
      setWarningMessage(null);
    }
  }, [activeTab, targetCellItems, isOpen]);

  if (!isOpen) return null;

  // Toggle item selection
  const handleToggleItem = (itemId: string, isAssignedToOtherBox: boolean, otherBoxName?: string) => {
    if (isAssignedToOtherBox) {
      setWarningMessage(`⚠️ El artículo ya pertenece a "${otherBoxName}". No puede asignarse a dos cajas simultáneamente.`);
      if (navigator.vibrate) navigator.vibrate([20, 40, 20]);
      setTimeout(() => setWarningMessage(null), 3500);
      return;
    }

    setSelectedItemIds(prev => {
      const next = new Set(prev);
      if (next.has(itemId)) {
        next.delete(itemId);
      } else {
        next.add(itemId);
      }
      return next;
    });
    setWarningMessage(null);
  };

  // Select all available (non-blocked) items in this cell
  const handleSelectAllAvailable = () => {
    setSelectedItemIds(prev => {
      const next = new Set(prev);
      targetCellItems.forEach(it => {
        const otherBox = (it.boxName || it.boxId);
        const isOther = Boolean(otherBox && (!originalBoxName || otherBox !== originalBoxName));
        if (!isOther) {
          next.add(it.id);
        }
      });
      return next;
    });
  };

  // Uncheck all items
  const handleDeselectAll = () => {
    setSelectedItemIds(new Set());
  };

  // Handle Save
  const handleSave = () => {
    const cleanName = boxNameInput.trim();
    if (!cleanName) {
      setWarningMessage('Por favor escribe un nombre para la caja o selecciona una sugerencia.');
      return;
    }

    if (selectedItemIds.size === 0) {
      setWarningMessage('Debes marcar al menos 1 artículo con la casilla de verificación para guardarlo en la caja.');
      return;
    }

    // Check if another box with this exact name already exists in this cell
    if (
      (!originalBoxName || originalBoxName.toLowerCase() !== cleanName.toLowerCase()) &&
      existingBoxesInCell.some(b => b.toLowerCase() === cleanName.toLowerCase())
    ) {
      const proceed = window.confirm(
        `Ya existe una caja llamada "${cleanName}" en esta celda. ¿Deseas agregar los artículos marcados a esa caja existente?`
      );
      if (!proceed) return;
    }

    onSaveBox({
      boxName: cleanName,
      selectedItemIds: Array.from(selectedItemIds),
      cellRow: selectedCellCoord.row,
      cellCol: selectedCellCoord.col,
      originalBoxName: originalBoxName || undefined
    });
    onClose();
  };

  // Handle Delete / Un-group box
  const handleDeleteCurrentBox = () => {
    if (!originalBoxName) return;
    const confirmDelete = window.confirm(
      `¿Desagrupar la caja "${originalBoxName}"?\nLos artículos no se borrarán; permanecerán en la celda como artículos sueltos.`
    );
    if (!confirmDelete) return;

    onDeleteBox({
      boxName: originalBoxName,
      cellRow: selectedCellCoord.row,
      cellCol: selectedCellCoord.col
    });
    setActiveTab('NEW');
    setOriginalBoxName(null);
    setBoxNameInput('');
    setSelectedItemIds(new Set());
  };

  // Filtered target items
  const filteredTargetItems = targetCellItems.filter(it => {
    if (!searchFilter.trim()) return true;
    const q = searchFilter.toLowerCase().trim();
    const art = articleMap.get(it.articleId.toUpperCase());
    return (
      it.articleId.toLowerCase().includes(q) ||
      (it.notes && it.notes.toLowerCase().includes(q)) ||
      (art?.description && art.description.toLowerCase().includes(q))
    );
  });

  return (
    <div 
      className="fixed inset-0 z-[85] bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 overflow-y-auto"
      {...backdropProps}
    >
      <div 
        className="bg-white rounded-2xl shadow-2xl border border-amber-300 w-full max-w-2xl flex flex-col max-h-[92vh] overflow-hidden animate-in fade-in zoom-in-95 duration-150"
        {...contentProps}
      >
        {/* Header */}
        <div className="bg-gradient-to-r from-amber-600 via-amber-700 to-amber-800 text-white p-3.5 sm:p-4 flex items-center justify-between shrink-0 shadow-sm">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 bg-white/15 rounded-xl border border-white/20 shrink-0">
              <Package size={22} className="text-amber-200" />
            </div>
            <div className="min-w-0">
              <h3 className="font-extrabold text-sm sm:text-base tracking-tight leading-tight flex items-center gap-2">
                <span>Gestor de Cajas / Gavetas</span>
                <span className="text-[10px] bg-amber-400 text-slate-950 px-2 py-0.5 rounded-full font-black uppercase">
                  Rack
                </span>
              </h3>
              <p className="text-[11px] sm:text-xs text-amber-100/90 truncate leading-tight mt-0.5">
                {rack.name} • <strong>Fila {selectedCellCoord.row + 1} - Columna {selectedCellCoord.col + 1}</strong>
                {currentCell?.splitType && currentCell.splitType !== 'none' && ' (Celda Dividida)'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white transition-colors cursor-pointer shrink-0 ml-2"
            title="Cerrar ventana"
          >
            <X size={18} />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-3.5 sm:p-5 overflow-y-auto space-y-4 flex-1">
          {/* Warning / Error banner if user tries to put same article in two boxes */}
          {warningMessage && (
            <div className="bg-rose-50 border-2 border-rose-300 text-rose-950 p-2.5 rounded-xl text-xs font-bold flex items-start gap-2 shadow-sm animate-pulse">
              <AlertTriangle size={16} className="text-rose-600 shrink-0 mt-0.5" />
              <div className="flex-1 leading-tight">{warningMessage}</div>
              <button 
                type="button"
                onClick={() => setWarningMessage(null)}
                className="text-rose-600 hover:text-rose-800 text-xs font-bold"
              >
                ✕
              </button>
            </div>
          )}

          {/* Cell selector (if operator wants to organize another cell in this rack) */}
          {rack.cells && rack.cells.length > 1 && (
            <div className="flex items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs">
              <span className="font-bold text-slate-700 flex items-center gap-1.5">
                <Layers size={14} className="text-indigo-600" />
                Ubicación de la Celda:
              </span>
              <select
                value={`${selectedCellCoord.row}-${selectedCellCoord.col}`}
                onChange={(e) => {
                  const [r, c] = e.target.value.split('-').map(Number);
                  setSelectedCellCoord({ row: r, col: c });
                  setActiveTab('NEW');
                }}
                className="bg-white border border-slate-300 rounded-lg px-2.5 py-1 text-slate-800 font-bold focus:ring-2 focus:ring-amber-500 focus:outline-none"
              >
                {Array.from({ length: rack.rows }).map((_, r) => (
                  <optgroup key={`row-${r}`} label={`Nivel / Fila ${r + 1}`}>
                    {Array.from({ length: rack.cols }).map((_, c) => {
                      const cellRec = rack.cells.find(cell => cell.row === r && cell.col === c);
                      const count = cellRec?.items?.length || (cellRec?.articleId ? 1 : 0);
                      return (
                        <option key={`${r}-${c}`} value={`${r}-${c}`}>
                          Fila {r + 1} - Columna {c + 1} ({count} art{count === 1 ? '' : 's'})
                        </option>
                      );
                    })}
                  </optgroup>
                ))}
              </select>
            </div>
          )}

          {/* Box Tabs: + Nueva Caja vs Existing Boxes */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs font-bold text-slate-700">
              <span className="flex items-center gap-1.5">
                <PackagePlus size={14} className="text-amber-600" />
                Cajas configuradas en esta celda:
              </span>
              <span className="text-[11px] text-slate-500 font-normal">
                {existingBoxesInCell.length} {existingBoxesInCell.length === 1 ? 'caja existente' : 'cajas existentes'}
              </span>
            </div>

            <div className="flex items-center gap-1.5 flex-wrap overflow-x-auto pb-1">
              <button
                type="button"
                onClick={() => setActiveTab('NEW')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer shadow-2xs ${
                  activeTab === 'NEW'
                    ? 'bg-amber-600 text-white shadow-sm ring-2 ring-amber-400'
                    : 'bg-white hover:bg-amber-50 text-amber-900 border border-amber-300'
                }`}
              >
                <PackagePlus size={13} />
                <span>+ Nueva Caja</span>
              </button>

              {existingBoxesInCell.map(bName => {
                const count = targetCellItems.filter(i => (i.boxName || i.boxId) === bName).length;
                const isSelected = activeTab === `EDIT_${bName}`;
                return (
                  <button
                    key={bName}
                    type="button"
                    onClick={() => setActiveTab(`EDIT_${bName}`)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer shadow-2xs ${
                      isSelected
                        ? 'bg-amber-600 text-white shadow-sm ring-2 ring-amber-400'
                        : 'bg-amber-100/80 hover:bg-amber-200/80 text-amber-950 border border-amber-300'
                    }`}
                  >
                    <Package size={13} className={isSelected ? 'text-white' : 'text-amber-700'} />
                    <span>{bName}</span>
                    <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-bold ${
                      isSelected ? 'bg-amber-800 text-white' : 'bg-white text-amber-900 border border-amber-300'
                    }`}>
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Box Name Input & Presets */}
          <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-3 sm:p-3.5 space-y-2.5">
            <label className="block text-xs font-bold text-amber-950 uppercase tracking-wide">
              {originalBoxName ? `Modificar nombre de la caja:` : `Nombre de la nueva caja / gaveta:`}
            </label>
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <input
                  type="text"
                  placeholder="Ej. Caja 1, Gaveta Baleros, Caja Tornillos..."
                  value={boxNameInput}
                  onChange={(e) => {
                    setBoxNameInput(e.target.value);
                    setWarningMessage(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleSave();
                    }
                  }}
                  autoFocus
                  className="w-full p-2.5 bg-white border border-amber-300 rounded-xl text-xs sm:text-sm font-bold text-slate-800 placeholder-amber-700/50 focus:outline-none focus:ring-2 focus:ring-amber-500 shadow-inner"
                />
                {boxNameInput && (
                  <button
                    type="button"
                    onClick={() => setBoxNameInput('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-1"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
            </div>

            {/* Quick Name Presets */}
            <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
              <span className="text-[10px] font-bold text-amber-800/80 mr-0.5">Sugerencias:</span>
              {BOX_NAME_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setBoxNameInput(preset)}
                  className={`text-[10px] font-bold px-2 py-0.5 rounded-lg border transition-all cursor-pointer ${
                    boxNameInput === preset
                      ? 'bg-amber-600 text-white border-amber-700 shadow-2xs'
                      : 'bg-white hover:bg-amber-100 text-amber-900 border-amber-200/90 active:scale-95'
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>

          {/* Articles Checklist Section */}
          <div className="space-y-2">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 pb-2">
              <div>
                <h4 className="text-xs font-extrabold text-slate-800 uppercase tracking-wide flex items-center gap-1.5">
                  <CheckSquare size={15} className="text-amber-600" />
                  Marcar artículos que van dentro de esta caja
                </h4>
                <p className="text-[11px] text-slate-500 leading-tight">
                  Solo los artículos seleccionados con la casilla quedarán agrupados en la caja.
                </p>
              </div>

              {/* Fast check / uncheck buttons */}
              <div className="flex items-center gap-1.5 self-end sm:self-auto shrink-0">
                <button
                  type="button"
                  onClick={handleSelectAllAvailable}
                  className="text-[10px] font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 px-2.5 py-1 rounded-lg border border-slate-300 transition-colors cursor-pointer"
                  title="Marcar todos los artículos sueltos disponibles"
                >
                  Marcar disponibles
                </button>
                <button
                  type="button"
                  onClick={handleDeselectAll}
                  className="text-[10px] font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 px-2.5 py-1 rounded-lg border border-slate-300 transition-colors cursor-pointer"
                  title="Desmarcar todos"
                >
                  Desmarcar
                </button>
              </div>
            </div>

            {/* Filter Search */}
            {targetCellItems.length > 4 && (
              <div className="relative">
                <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  placeholder="Filtrar por clave o descripción..."
                  value={searchFilter}
                  onChange={(e) => setSearchFilter(e.target.value)}
                  className="w-full pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-amber-500"
                />
              </div>
            )}

            {/* Counter Summary */}
            <div className="flex items-center justify-between text-[11px] px-1 font-semibold text-slate-600">
              <span>
                Seleccionados: <strong className="text-amber-800 font-extrabold">{selectedItemIds.size}</strong> de {targetCellItems.length} artículos
              </span>
              <span>
                Total piezas caja: <strong className="text-amber-800 font-extrabold">
                  {targetCellItems.filter(i => selectedItemIds.has(i.id)).reduce((s, i) => s + (Number(i.quantity) || 0), 0)} pz
                </strong>
              </span>
            </div>

            {/* Target Cell Articles List */}
            {targetCellItems.length === 0 ? (
              <div className="text-center p-6 border-2 border-dashed border-slate-200 rounded-xl bg-slate-50 text-slate-500">
                <Package size={28} className="mx-auto text-slate-300 mb-1" />
                <p className="text-xs font-bold">Esta celda está vacía</p>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Agrega artículos a la celda antes de agruparlos en cajas.
                </p>
              </div>
            ) : filteredTargetItems.length === 0 ? (
              <div className="text-center p-4 border rounded-xl bg-slate-50 text-xs text-slate-500">
                No se encontraron artículos que coincidan con "{searchFilter}".
              </div>
            ) : (
              <div className="space-y-1.5 max-h-64 sm:max-h-80 overflow-y-auto pr-1">
                {filteredTargetItems.map((item) => {
                  const isChecked = selectedItemIds.has(item.id);
                  const itemBox = item.boxName || item.boxId;
                  const isAssignedToOtherBox = Boolean(
                    itemBox && (!originalBoxName || itemBox !== originalBoxName)
                  );
                  const art = articleMap.get(item.articleId.toUpperCase());

                  let rowBorder = 'border-slate-200 hover:border-slate-300 bg-white';
                  if (isChecked) {
                    rowBorder = 'border-amber-400 bg-amber-50/90 ring-1 ring-amber-300';
                  } else if (isAssignedToOtherBox) {
                    rowBorder = 'border-slate-200 bg-slate-50/70 opacity-60';
                  }

                  return (
                    <div
                      key={item.id}
                      onClick={() => handleToggleItem(item.id, isAssignedToOtherBox, itemBox)}
                      className={`p-2.5 rounded-xl border flex items-center justify-between gap-3 transition-all select-none cursor-pointer ${rowBorder}`}
                      title={
                        isAssignedToOtherBox
                          ? `Este artículo ya pertenece a la caja "${itemBox}". No se puede asignar a dos cajas a la vez.`
                          : isChecked
                          ? 'Haz clic para desmarcar de esta caja'
                          : 'Haz clic para incluir en esta caja'
                      }
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        {/* Custom Large Checkbox */}
                        <div className="shrink-0">
                          {isAssignedToOtherBox ? (
                            <div className="w-5 h-5 rounded-md border border-slate-300 bg-slate-200 flex items-center justify-center text-slate-500">
                              <Lock size={12} />
                            </div>
                          ) : isChecked ? (
                            <div className="w-5 h-5 rounded-md bg-amber-600 border border-amber-700 flex items-center justify-center text-white shadow-2xs">
                              <Check size={14} className="stroke-[3]" />
                            </div>
                          ) : (
                            <div className="w-5 h-5 rounded-md border-2 border-slate-300 hover:border-amber-500 bg-white flex items-center justify-center" />
                          )}
                        </div>

                        {/* Article Info */}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-mono font-black text-xs text-slate-900">
                              {item.articleId}
                            </span>
                            {item.subSlot && (
                              <span className="text-[9px] font-bold bg-indigo-100 text-indigo-900 px-1.5 py-0.2 rounded border border-indigo-200">
                                Sub {item.subSlot}
                              </span>
                            )}
                            <span className="text-[10px] font-bold bg-slate-100 text-slate-700 px-1.5 py-0.2 rounded border border-slate-200">
                              {item.quantity} pz
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500 truncate mt-0.5 leading-tight">
                            {art?.description || item.notes || 'Sin descripción'}
                          </p>
                        </div>
                      </div>

                      {/* Status Badge */}
                      <div className="shrink-0 text-right">
                        {isAssignedToOtherBox ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-black px-2 py-0.5 rounded-full bg-slate-200 text-slate-700 border border-slate-300 shadow-2xs">
                            <Lock size={10} className="text-slate-500" />
                            En: {itemBox}
                          </span>
                        ) : isChecked ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-black px-2 py-0.5 rounded-full bg-amber-200 text-amber-950 border border-amber-300 shadow-2xs">
                            <Package size={10} className="text-amber-700" />
                            En esta caja
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200">
                            🟢 Suelto
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Collapsible: Pull articles from other cells in this rack */}
          {otherCellsItems.length > 0 && (
            <div className="pt-2 border-t border-slate-200 space-y-2">
              <button
                type="button"
                onClick={() => setShowOtherCells(!showOtherCells)}
                className="w-full text-xs font-bold text-slate-700 hover:text-amber-800 bg-slate-100/80 hover:bg-slate-200/80 p-2 rounded-xl border border-slate-200 flex items-center justify-between transition-colors cursor-pointer"
              >
                <span className="flex items-center gap-1.5">
                  <Layers size={13} className="text-amber-600" />
                  <span>Ver artículos de otras celdas de este Rack ({otherCellsItems.length})</span>
                </span>
                <span className="text-[11px] text-amber-800 font-extrabold">
                  {showOtherCells ? 'Ocultar ▲' : 'Mostrar ▼'}
                </span>
              </button>

              {showOtherCells && (
                <div className="space-y-1.5 max-h-48 overflow-y-auto bg-slate-50 p-2 rounded-xl border border-slate-200">
                  <p className="text-[11px] text-slate-500 mb-1 leading-tight">
                    💡 Si marcas un artículo de otra celda, se moverá a esta celda (Fila {selectedCellCoord.row + 1} - Col {selectedCellCoord.col + 1}) dentro de esta caja.
                  </p>
                  {otherCellsItems.map(({ item, cell }) => {
                    const isChecked = selectedItemIds.has(item.id);
                    const itemBox = item.boxName || item.boxId;
                    const isAssigned = Boolean(itemBox);
                    const art = articleMap.get(item.articleId.toUpperCase());

                    return (
                      <div
                        key={item.id}
                        onClick={() => handleToggleItem(item.id, isAssigned, itemBox)}
                        className={`p-2 rounded-lg border text-xs flex items-center justify-between gap-2 bg-white cursor-pointer ${
                          isChecked ? 'border-amber-400 bg-amber-50 ring-1 ring-amber-300' : 'border-slate-200'
                        } ${isAssigned ? 'opacity-60 cursor-not-allowed' : ''}`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          {isAssigned ? (
                            <Lock size={12} className="text-slate-400 shrink-0" />
                          ) : isChecked ? (
                            <Check size={14} className="text-amber-600 font-bold shrink-0" />
                          ) : (
                            <div className="w-4 h-4 rounded border border-slate-300 bg-white shrink-0" />
                          )}
                          <div className="min-w-0">
                            <div className="flex items-center gap-1 font-mono font-bold text-slate-900">
                              <span>{item.articleId}</span>
                              <span className="text-[10px] text-slate-500 font-normal">({item.quantity} pz)</span>
                            </div>
                            <span className="text-[10px] text-slate-400 truncate block">
                              {art?.description || 'Sin descripción'}
                            </span>
                          </div>
                        </div>

                        <div className="shrink-0 text-right">
                          <span className="text-[9px] bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded font-mono font-bold">
                            F{cell.row + 1}-C{cell.col + 1}
                          </span>
                          {isAssigned && (
                            <span className="block text-[8px] text-amber-900 font-bold mt-0.5">
                              En: {itemBox}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="bg-slate-50 border-t border-slate-200 p-3 sm:p-4 flex items-center justify-between gap-2 shrink-0">
          <div>
            {originalBoxName && (
              <button
                type="button"
                onClick={handleDeleteCurrentBox}
                className="bg-red-50 hover:bg-red-100 text-red-700 border border-red-300 font-bold text-xs px-3 py-2 rounded-xl flex items-center gap-1.5 transition-colors cursor-pointer active:scale-95"
                title="Desagrupar artículos de esta caja (quedan en la celda)"
              >
                <Trash2 size={14} />
                <span className="hidden sm:inline">Desagrupar Caja</span>
                <span className="sm:hidden">Desagrupar</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 font-bold text-xs px-3.5 py-2 rounded-xl transition-colors cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={!boxNameInput.trim() || selectedItemIds.size === 0}
              className="bg-amber-600 hover:bg-amber-700 active:scale-98 disabled:opacity-40 disabled:cursor-not-allowed text-white font-extrabold text-xs sm:text-sm px-4 py-2 rounded-xl shadow-md transition-all flex items-center gap-1.5 cursor-pointer"
            >
              <PackagePlus size={16} />
              <span>{originalBoxName ? 'Guardar Cambios' : 'Crear Caja'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
