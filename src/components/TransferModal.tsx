import React, { useState, useMemo } from 'react';
import { useStore } from '../store/useStore';
import { 
  ArrowRightLeft, MapPin, Package, X, Check, 
  Loader2, AlertCircle, ArrowRight
} from 'lucide-react';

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

  // Lista de todas las celdas disponibles en la sucursal actual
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
        for (const c of rk.cells || []) {
          const cellId = c.id || `${rk.id}-r${c.row}-c${c.col}`;
          const barcode = (c as any).barcode_location || `LOC-${currentBranch.id}-${rk.name}-R${c.row}-C${c.col}`;
          const items = c.items && c.items.length > 0
            ? c.items.map(it => ({ articleId: it.articleId, quantity: it.quantity }))
            : (c.articleId ? [{ articleId: c.articleId, quantity: c.quantity || 0 }] : []);

          list.push({
            cellId,
            barcode,
            rackId: rk.id,
            rackName: rk.name,
            roomName: room.name,
            row: c.row,
            col: c.col,
            items,
          });
        }
      }
    }
    return list;
  }, [currentBranch]);

  // Form state
  const [sourceCellId, setSourceCellId] = useState(initialSourceCellId);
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

  // Celda destino seleccionada
  const targetCellData = useMemo(() => {
    if (!targetCellId) return null;
    return allBranchCells.find(c => c.cellId === targetCellId || c.barcode.toUpperCase() === targetCellId.toUpperCase());
  }, [allBranchCells, targetCellId]);

  // Stock disponible del artículo en la celda origen
  const maxAvailableStock = useMemo(() => {
    if (!sourceCellData || !articleId) return 0;
    const cleanArt = articleId.trim().toUpperCase();
    const item = sourceCellData.items.find(i => i.articleId.trim().toUpperCase() === cleanArt);
    return item ? item.quantity : 0;
  }, [sourceCellData, articleId]);

  if (!isOpen) return null;

  // Búsqueda rápida de celda destino por código de barras o nombre de rack
  const handleBarcodeSearch = (val: string) => {
    setTargetBarcodeSearch(val);
    const clean = val.trim().toUpperCase();
    if (!clean) return;

    const matched = allBranchCells.find(c => 
      c.barcode.toUpperCase() === clean || 
      c.cellId.toUpperCase() === clean ||
      `${c.rackName}-R${c.row + 1}-C${c.col + 1}`.toUpperCase() === clean
    );
    if (matched) {
      setTargetCellId(matched.cellId);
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto">
      <div className="bg-slate-900 border border-slate-800 text-white rounded-2xl shadow-2xl max-w-xl w-full flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-200">
        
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
              <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1">
                <MapPin size={12} className="text-red-400" /> Celda Origen
              </label>
              <select
                className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-xs text-white font-mono outline-none focus:border-blue-500"
                value={sourceCellId}
                onChange={e => setSourceCellId(e.target.value)}
              >
                <option value="">-- Seleccionar Celda Origen --</option>
                {allBranchCells.filter(c => c.items.length > 0).map(c => (
                  <option key={c.cellId} value={c.cellId}>
                    {c.rackName} (F{c.row + 1}, C{c.col + 1}) • {c.items.length} art.
                  </option>
                ))}
              </select>
              {sourceCellData && (
                <div className="text-[10px] text-slate-500 font-mono truncate">
                  {sourceCellData.barcode}
                </div>
              )}
            </div>

            {/* Destination Cell Selector */}
            <div className="bg-slate-950 border border-slate-800 p-3 rounded-xl space-y-1.5">
              <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1">
                <MapPin size={12} className="text-emerald-400" /> Celda Destino
              </label>
              <div className="space-y-1.5">
                <input
                  type="text"
                  placeholder="Escanear o buscar celda..."
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg p-1.5 px-2.5 text-xs text-white font-mono placeholder-slate-500 outline-none focus:border-emerald-500"
                  value={targetBarcodeSearch}
                  onChange={e => handleBarcodeSearch(e.target.value)}
                />
                <select
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-xs text-white font-mono outline-none focus:border-emerald-500"
                  value={targetCellId}
                  onChange={e => setTargetCellId(e.target.value)}
                >
                  <option value="">-- O elegir de la lista --</option>
                  {allBranchCells.filter(c => c.cellId !== sourceCellId).map(c => (
                    <option key={c.cellId} value={c.cellId}>
                      {c.rackName} (F{c.row + 1}, C{c.col + 1}) {c.items.length > 0 ? `[${c.items.length} art]` : '[Vacía]'}
                    </option>
                  ))}
                </select>
              </div>
              {targetCellData && (
                <div className="text-[10px] text-emerald-400 font-mono truncate">
                  ✔ {targetCellData.rackName} (F{targetCellData.row + 1}, C{targetCellData.col + 1})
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
