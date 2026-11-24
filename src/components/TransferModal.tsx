import React, { useState, useMemo } from 'react';
import { useStore } from '../store/useStore';
import { 
  ArrowRightLeft, MapPin, Package, X, Check, 
  Loader2, AlertCircle, ArrowRight, Filter, Search
} from 'lucide-react';
import { useModalClose } from '../hooks/useModalClose';

interface TransferModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialSourceCellId?: string;
  initialArticleId?: string;
  initialQuantity?: number;
}

export const TransferModal: React.FC<TransferModalProps> = ({
  isOpen,
  onClose,
  initialSourceCellId = '',
  initialArticleId = '',
  initialQuantity = 1,
}) => {
  const { backdropProps, contentProps } = useModalClose({
    id: `transfer-modal-${initialSourceCellId || 'transfer'}`,
    isOpen,
    onClose,
  });

  const branches = useStore(state => state.branches);
  const activeBranchId = useStore(state => state.activeBranchId);
  const articles = useStore(state => state.articles);
  const transferCellStockAtomic = useStore(state => state.transferCellStockAtomic);

  const currentBranch = useMemo(() => {
    return branches.find(b => b.id === activeBranchId) || branches[0];
  }, [branches, activeBranchId]);

  // Artículos en mapa para búsqueda rápida
  const articlesMap = useMemo(() => {
    const map = new Map<string, any>();
    for (const a of articles) {
      if (a && a.id) map.set(a.id.trim().toUpperCase(), a);
    }
    return map;
  }, [articles]);

  // Lista de todas las celdas disponibles en la sucursal actual (incluyendo celdas físicas vacías)
  const allBranchCells = useMemo(() => {
    if (!currentBranch) return [];
    const list: {
      cellId: string;
      barcode: string;
      rackId: string;
      rackName: string;
      roomName: string;
      row: number;
      col: number;
      items: { articleId: string; quantity: number }[];
    }[] = [];

    for (const room of currentBranch.rooms || []) {
      const scanRacks = [...(room.racks || []), ...(room.areas || []).flatMap(a => a.racks || [])];
      for (const rk of scanRacks) {
        const totalRows = rk.rows || (rk as any).levels || 1;
        const totalCols = rk.cols || (rk as any).columns || 1;

        for (let r = 0; r < totalRows; r++) {
          for (let c = 0; c < totalCols; c++) {
            const existingCell = (rk.cells || []).find((cl: any) => cl.row === r && cl.col === c);
            if (existingCell?.disabled) continue;

            const cellId = existingCell?.id || `${rk.id}-r${r}-c${c}`;
            const barcode = (existingCell as any)?.barcode_location || `LOC-${currentBranch.id}-${rk.name}-R${r + 1}-C${c + 1}`;
            const items = existingCell?.items && existingCell.items.length > 0
              ? existingCell.items.map((it: any) => ({ articleId: it.articleId, quantity: it.quantity }))
              : (existingCell?.articleId ? [{ articleId: existingCell.articleId, quantity: existingCell.quantity || 0 }] : []);

            list.push({
              cellId,
              barcode,
              rackId: rk.id,
              rackName: rk.name,
              roomName: room.name,
              row: r,
              col: c,
              items,
            });
          }
        }
      }
    }

    // Ordenamiento natural: por nombre de Rack (RACK 1, RACK 2, RACK 10...), luego Fila asc, luego Col asc
    return list.sort((a, b) => {
      const rackComp = (a.rackName || '').localeCompare(b.rackName || '', undefined, { numeric: true, sensitivity: 'base' });
      if (rackComp !== 0) return rackComp;
      if (a.row !== b.row) return a.row - b.row;
      return a.col - b.col;
    });
  }, [currentBranch]);

  // Lista de racks únicos en la sucursal para filtrado
  const branchRacks = useMemo(() => {
    const racksMap = new Map<string, { id: string; name: string; cellCount: number }>();
    for (const c of allBranchCells) {
      const existing = racksMap.get(c.rackId);
      if (existing) {
        existing.cellCount++;
      } else {
        racksMap.set(c.rackId, { id: c.rackId, name: c.rackName, cellCount: 1 });
      }
    }
    return Array.from(racksMap.values()).sort((a, b) => 
      a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
    );
  }, [allBranchCells]);

  // Form state
  const [sourceCellId, setSourceCellId] = useState(initialSourceCellId);
  const [targetRackFilter, setTargetRackFilter] = useState('');
  const [targetCellId, setTargetCellId] = useState('');
  const [targetBarcodeSearch, setTargetBarcodeSearch] = useState('');
  const [articleId, setArticleId] = useState(initialArticleId);
  const [quantity, setQuantity] = useState(initialQuantity);
  const [transferNotes, setTransferNotes] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  // Celda origen seleccionada
  const sourceCellData = useMemo(() => {
    if (!sourceCellId) return null;
    return allBranchCells.find(c => c.cellId === sourceCellId || c.barcode.toUpperCase() === sourceCellId.toUpperCase());
  }, [allBranchCells, sourceCellId]);

  // Si cambia la celda origen y no se ha fijado filtro de rack destino, inicializar al mismo rack
  React.useEffect(() => {
    if (sourceCellData && !targetRackFilter) {
      setTargetRackFilter(sourceCellData.rackId);
    }
  }, [sourceCellData]);

  // Celda destino seleccionada
  const targetCellData = useMemo(() => {
    if (!targetCellId) return null;
    return allBranchCells.find(c => c.cellId === targetCellId || c.barcode.toUpperCase() === targetCellId.toUpperCase());
  }, [allBranchCells, targetCellId]);

  // Celdas destino filtradas por rack y texto de búsqueda
  const filteredTargetCells = useMemo(() => {
    let list = allBranchCells.filter(c => c.cellId !== sourceCellId);
    if (targetRackFilter) {
      list = list.filter(c => c.rackId === targetRackFilter);
    }
    const cleanSearch = targetBarcodeSearch.trim().toLowerCase();
    if (cleanSearch) {
      list = list.filter(c => {
        const coord1 = `f${c.row + 1} c${c.col + 1}`;
        const coord2 = `f${c.row + 1}-c${c.col + 1}`;
        const coord3 = `f${c.row + 1},c${c.col + 1}`;
        const coord4 = `r${c.row + 1}-c${c.col + 1}`;
        const coord5 = `${c.row + 1}-${c.col + 1}`;
        const name = `${c.rackName} (f${c.row + 1}, c${c.col + 1})`.toLowerCase();
        const barcode = (c.barcode || '').toLowerCase();
        const cellId = (c.cellId || '').toLowerCase();
        return name.includes(cleanSearch) || 
               coord1.includes(cleanSearch) || 
               coord2.includes(cleanSearch) || 
               coord3.includes(cleanSearch) || 
               coord4.includes(cleanSearch) || 
               coord5.includes(cleanSearch) || 
               barcode.includes(cleanSearch) || 
               cellId.includes(cleanSearch);
      });
    }
    return list;
  }, [allBranchCells, sourceCellId, targetRackFilter, targetBarcodeSearch]);

  // Stock disponible del artículo en la celda origen
  const maxAvailableStock = useMemo(() => {
    if (!sourceCellData || !articleId) return 0;
    const cleanArt = articleId.trim().toUpperCase();
    const item = sourceCellData.items.find(i => i.articleId.trim().toUpperCase() === cleanArt);
    return item ? item.quantity : 0;
  }, [sourceCellData, articleId]);

  if (!isOpen) return null;

  // Búsqueda rápida de celda destino por código de barras o coordenadas
  const handleBarcodeSearch = (val: string) => {
    setTargetBarcodeSearch(val);
    const clean = val.trim().toUpperCase();
    if (!clean) return;

    // 1. Coincidencia exacta de barcode o cellId
    let matched = allBranchCells.find(c => 
      c.cellId !== sourceCellId && (
        c.barcode.toUpperCase() === clean || 
        c.cellId.toUpperCase() === clean ||
        `${c.rackName}-R${c.row + 1}-C${c.col + 1}`.toUpperCase() === clean
      )
    );

    // 2. Coincidencia de patrón de coordenadas (ej: F2-C1, F2C1, F2,C1, 2-1)
    if (!matched) {
      const coordMatch = clean.match(/(?:F|R)?\s*(\d+)[\s,-]*(?:C)?\s*(\d+)/i);
      if (coordMatch) {
        const rowNum = parseInt(coordMatch[1], 10) - 1;
        const colNum = parseInt(coordMatch[2], 10) - 1;
        matched = allBranchCells.find(c => 
          c.cellId !== sourceCellId &&
          (!targetRackFilter || c.rackId === targetRackFilter) &&
          c.row === rowNum && 
          c.col === colNum
        );
      }
    }

    if (matched) {
      setTargetCellId(matched.cellId);
      if (!targetRackFilter) {
        setTargetRackFilter(matched.rackId);
      }
    }
  };

  const handleConfirmTransfer = async () => {
    setErrorMessage(null);
    setSuccessMessage(null);

    if (!sourceCellId || !targetCellId) {
      setErrorMessage('Debes seleccionar tanto la celda origen como la de destino.');
      return;
    }

    if (sourceCellId === targetCellId) {
      setErrorMessage('La celda origen y destino no pueden ser la misma.');
      return;
    }

    if (!articleId.trim()) {
      setErrorMessage('Especifica la clave del artículo a transferir.');
      return;
    }

    if (quantity <= 0) {
      setErrorMessage('La cantidad a transferir debe ser mayor a 0.');
      return;
    }

    if (quantity > maxAvailableStock) {
      setErrorMessage(`Saldo insuficiente: La celda origen solo tiene ${maxAvailableStock} disponibles.`);
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await transferCellStockAtomic(
        sourceCellId,
        targetCellId,
        articleId.trim().toUpperCase(),
        quantity,
        transferNotes || 'Reubicación manual'
      );

      if (res.success) {
        setSuccessMessage(`✔ Transferencia completada: ${quantity} unidades de ${articleId} transferidas exitosamente.`);
        setTimeout(() => {
          onClose();
        }, 1500);
      } else {
        setErrorMessage(res.error || 'Error al procesar la transferencia.');
      }
    } catch (e: any) {
      setErrorMessage(e?.message || 'Error inesperado.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const articleInfo = articlesMap.get(articleId.trim().toUpperCase());

  return (
    <div 
      className="fixed inset-0 z-[85] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto"
      {...backdropProps}
    >
      <div 
        className="bg-slate-900 border border-slate-800 text-white rounded-2xl shadow-2xl max-w-xl w-full flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-200"
        {...contentProps}
      >
        
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 bg-slate-950 border-b border-slate-800">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-indigo-600/30 text-indigo-400 rounded-xl">
              <ArrowRightLeft size={22} />
            </div>
            <div>
              <h2 className="text-base font-black tracking-tight flex items-center gap-2">
                Transferencia y Reubicación de Stock
                <span className="text-[10px] bg-indigo-500/20 text-indigo-300 px-2 py-0.5 rounded-full border border-indigo-500/30 font-mono font-bold">
                  ATÓMICA
                </span>
              </h2>
              <p className="text-xs text-slate-400">
                Mueve productos entre celdas o racks con registro de Kardex
              </p>
            </div>
          </div>
          <button 
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg transition-colors"
          >
            <X size={20} />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-4">
          
          {/* Alerts */}
          {errorMessage && (
            <div className="p-3 bg-red-950/40 border border-red-800/60 rounded-xl text-xs text-red-300 flex items-center gap-2">
              <AlertCircle size={16} className="text-red-400 shrink-0" />
              <span>{errorMessage}</span>
            </div>
          )}

          {successMessage && (
            <div className="p-3 bg-emerald-950/40 border border-emerald-800/60 rounded-xl text-xs text-emerald-300 flex items-center gap-2">
              <Check size={16} className="text-emerald-400 shrink-0" />
              <span>{successMessage}</span>
            </div>
          )}

          {/* Product Info Card */}
          <div className="bg-slate-800/60 border border-slate-700/60 p-3.5 rounded-xl space-y-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
              <Package size={13} className="text-blue-400" /> Producto a Transferir
            </span>
            {sourceCellData && sourceCellData.items.length > 1 ? (
              <div>
                <select
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-xs text-white font-mono font-bold outline-none mb-2"
                  value={articleId}
                  onChange={e => setArticleId(e.target.value)}
                >
                  {sourceCellData.items.map(it => (
                    <option key={it.articleId} value={it.articleId}>
                      {it.articleId} ({it.quantity} unidades disponibles)
                    </option>
                  ))}
                </select>
                <p className="text-xs text-slate-400 truncate">
                  {articleInfo?.description || 'Artículo'}
                </p>
              </div>
            ) : (
              <div className="flex items-center justify-between">
                <div>
                  <span className="font-mono font-black text-sm text-blue-300">
                    {articleId || 'Sin SKU seleccionado'}
                  </span>
                  <p className="text-xs text-slate-400 truncate max-w-sm">
                    {articleInfo?.description || 'Artículo'}
                  </p>
                </div>
                <div className="text-right">
                  <span className="text-[10px] text-slate-500 block uppercase font-bold">Disponible en origen</span>
                  <span className="text-sm font-black font-mono text-emerald-400">{maxAvailableStock} un.</span>
                </div>
              </div>
            )}
          </div>

          {/* Transfer Flow Visual: Origin -> Destination */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            
            {/* Origin Cell Selector */}
            <div className="bg-slate-950 border border-slate-800 p-3 rounded-xl space-y-1.5">
              <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider flex items-center justify-between">
                <span className="flex items-center gap-1">
                  <MapPin size={12} className="text-red-400" /> Celda Origen
                </span>
                {sourceCellData && (
                  <span className="text-[10px] text-indigo-400 font-mono font-bold">
                    {sourceCellData.rackName}
                  </span>
                )}
              </label>
              <select
                className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-xs text-white font-mono outline-none focus:border-blue-500 cursor-pointer"
                value={sourceCellId}
                onChange={e => setSourceCellId(e.target.value)}
              >
                <option value="">-- Seleccionar Celda Origen --</option>
                {allBranchCells.filter(c => c.items.length > 0).map(c => {
                  const totalPieces = c.items.reduce((s, it) => s + it.quantity, 0);
                  return (
                    <option key={c.cellId} value={c.cellId}>
                      {c.rackName} • Fila {c.row + 1}, Columna {c.col + 1} ({totalPieces} pz en {c.items.length} art.)
                    </option>
                  );
                })}
              </select>
              {sourceCellData && (
                <div className="text-[10px] text-slate-400 font-mono flex items-center justify-between">
                  <span>Fila {sourceCellData.row + 1}, Columna {sourceCellData.col + 1}</span>
                  <span className="text-slate-500 truncate max-w-[150px]">{sourceCellData.barcode}</span>
                </div>
              )}
            </div>

            {/* Destination Cell Selector */}
            <div className="bg-slate-950 border border-slate-800 p-3 rounded-xl space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1">
                  <MapPin size={12} className="text-emerald-400" /> Celda Destino
                </label>
                {filteredTargetCells.length > 0 && (
                  <span className="text-[10px] text-emerald-400/80 font-mono">
                    {filteredTargetCells.length} celdas
                  </span>
                )}
              </div>

              {/* Filtro por Rack */}
              <div className="flex items-center gap-1.5 bg-slate-900/90 border border-slate-800 rounded-lg px-2 py-1">
                <Filter size={12} className="text-indigo-400 shrink-0" />
                <span className="text-[10px] font-bold text-slate-400 shrink-0">Rack:</span>
                <select
                  value={targetRackFilter}
                  onChange={e => {
                    setTargetRackFilter(e.target.value);
                    setTargetCellId('');
                  }}
                  className="flex-1 bg-transparent text-xs text-indigo-300 font-bold outline-none cursor-pointer truncate"
                >
                  <option value="" className="bg-slate-900 text-white">
                    🏢 Todos los Racks ({branchRacks.length})
                  </option>
                  {branchRacks.map(rk => (
                    <option key={rk.id} value={rk.id} className="bg-slate-900 text-white">
                      📦 {rk.name} ({rk.cellCount} celdas)
                    </option>
                  ))}
                </select>
              </div>

              {/* Búsqueda por texto / coordenadas */}
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-2.5 flex items-center pointer-events-none text-slate-500">
                  <Search size={12} />
                </div>
                <input
                  type="text"
                  placeholder="Buscar coordenadas (ej: F2-C1, F2, C1, código)..."
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg py-1.5 pl-7 pr-7 text-xs text-white font-mono placeholder-slate-500 outline-none focus:border-emerald-500"
                  value={targetBarcodeSearch}
                  onChange={e => handleBarcodeSearch(e.target.value)}
                />
                {targetBarcodeSearch && (
                  <button
                    type="button"
                    onClick={() => {
                      setTargetBarcodeSearch('');
                    }}
                    className="absolute inset-y-0 right-0 pr-2 flex items-center text-slate-400 hover:text-white"
                  >
                    <X size={12} />
                  </button>
                )}
              </div>

              {/* Lista desplegable ordenada naturalmente de celdas */}
              <select
                className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-xs text-white font-mono outline-none focus:border-emerald-500 cursor-pointer"
                value={targetCellId}
                onChange={e => {
                  setTargetCellId(e.target.value);
                  const found = allBranchCells.find(c => c.cellId === e.target.value);
                  if (found) {
                    setTargetBarcodeSearch(`${found.rackName} (F${found.row + 1}, C${found.col + 1})`);
                  }
                }}
              >
                <option value="">
                  -- {filteredTargetCells.length > 0 ? `Seleccionar Celda Destino (${filteredTargetCells.length} disponibles)` : 'No hay celdas con ese filtro'} --
                </option>
                {filteredTargetCells.map(c => {
                  const occupiedCount = c.items.reduce((s, it) => s + it.quantity, 0);
                  return (
                    <option key={c.cellId} value={c.cellId}>
                      {c.rackName} • Fila {c.row + 1}, Columna {c.col + 1} {occupiedCount > 0 ? `[${occupiedCount} pz ocupadas]` : '[Celda Vacía]'}
                    </option>
                  );
                })}
              </select>

              {/* Tarjeta de Confirmación de Celda Destino Seleccionada */}
              {targetCellData ? (
                <div className="p-2 bg-emerald-950/60 border border-emerald-700/60 rounded-lg flex items-center justify-between text-xs text-emerald-300 font-mono">
                  <div className="flex items-center gap-1.5 truncate">
                    <Check size={14} className="text-emerald-400 shrink-0" />
                    <span className="font-bold truncate">
                      {targetCellData.rackName} — Fila {targetCellData.row + 1}, Columna {targetCellData.col + 1}
                    </span>
                    <span className="text-[10px] text-emerald-400/80 shrink-0">
                      ({targetCellData.items.length > 0 ? `${targetCellData.items.reduce((s, it) => s + it.quantity, 0)} pz` : 'Vacía'})
                    </span>
                  </div>
                  <button 
                    type="button" 
                    onClick={() => { setTargetCellId(''); setTargetBarcodeSearch(''); }} 
                    className="text-[10px] text-slate-400 hover:text-white underline ml-2 shrink-0 cursor-pointer"
                  >
                    Cambiar
                  </button>
                </div>
              ) : (
                <div className="text-[10px] text-amber-400/90 italic flex items-center gap-1 pt-0.5">
                  <AlertCircle size={11} className="text-amber-400 shrink-0" />
                  <span>Elige una celda de la lista o escribe sus coordenadas arriba</span>
                </div>
              )}
            </div>

          </div>

          {/* Quantity and Notes */}
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                Cantidad
              </label>
              <input
                type="number"
                min="1"
                max={maxAvailableStock || undefined}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl p-2.5 text-sm font-black font-mono text-center text-white focus:outline-none focus:border-indigo-500"
                value={quantity}
                onChange={e => setQuantity(Math.max(1, Number(e.target.value)))}
              />
            </div>
            <div className="col-span-2">
              <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                Motivo / Referencia
              </label>
              <input
                type="text"
                placeholder="Ej. Reubicación por rotación ABC, consolidación..."
                className="w-full bg-slate-950 border border-slate-700 rounded-xl p-2.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500"
                value={transferNotes}
                onChange={e => setTransferNotes(e.target.value)}
              />
            </div>
          </div>

        </div>

        {/* Footer */}
        <div className="flex justify-between items-center px-6 py-4 bg-slate-950 border-t border-slate-800">
          <button
            onClick={onClose}
            className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-bold transition-colors"
          >
            Cancelar
          </button>
          <button
            onClick={handleConfirmTransfer}
            disabled={isSubmitting || maxAvailableStock <= 0}
            className="px-6 py-2.5 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white rounded-xl text-xs font-bold shadow-lg flex items-center gap-2 transition-all active:scale-95"
          >
            {isSubmitting ? (
              <>
                <Loader2 size={16} className="animate-spin" />
                <span>Transfiriendo...</span>
              </>
            ) : (
              <>
                <ArrowRight size={16} />
                <span>Confirmar Transferencia</span>
              </>
            )}
          </button>
        </div>

      </div>
    </div>
  );
};
