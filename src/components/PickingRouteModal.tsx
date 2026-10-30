import React, { useState, useMemo } from 'react';
import { useStore } from '../store/useStore';
import { 
  buildOptimizedPickingRoute, 
  printPickingSheet, 
  type OptimizedPickingRoute, 
  type PickStop 
} from '../utils/pickingOptimizer';
import { 
  Route, MapPin, Printer, 
  Trash2, Plus, Minus, Package, X, Footprints, 
  TrendingDown, Check, Loader2, ArrowRight
} from 'lucide-react';

interface PickingRouteModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const PickingRouteModal: React.FC<PickingRouteModalProps> = ({ isOpen, onClose }) => {
  const branches = useStore(state => state.branches);
  const activeBranchId = useStore(state => state.activeBranchId);
  const articles = useStore(state => state.articles);
  const adjustCellStockAtomic = useStore(state => state.adjustCellStockAtomic);
  const setActiveRack = useStore(state => state.setActiveRack);

  const currentBranch = useMemo(() => {
    return branches.find(b => b.id === activeBranchId) || branches[0];
  }, [branches, activeBranchId]);

  // Artículos que el usuario quiere recolectar
  const [requestedItems, setRequestedItems] = useState<{ articleId: string; quantity: number }[]>([
    { articleId: '', quantity: 1 }
  ]);
  const [skuSearchInput, setSkuSearchInput] = useState('');
  const [quickAddQty, setQuickAddQty] = useState(1);
  const [calculatedRoute, setCalculatedRoute] = useState<OptimizedPickingRoute | null>(null);
  const [pickedStopIds, setPickedStopIds] = useState<Set<number>>(new Set());
  const [isConfirmingPick, setIsConfirmingPick] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const handleAddSkuRow = () => {
    setRequestedItems(prev => [...prev, { articleId: '', quantity: 1 }]);
  };

  const handleRemoveRow = (index: number) => {
    setRequestedItems(prev => prev.filter((_, i) => i !== index));
  };

  const handleUpdateItem = (index: number, articleId: string, quantity: number) => {
    setRequestedItems(prev => {
      const copy = [...prev];
      copy[index] = { articleId: articleId.toUpperCase(), quantity: Math.max(1, quantity) };
      return copy;
    });
  };

  const handleQuickAdd = (sku: string) => {
    if (!sku.trim()) return;
    const clean = sku.trim().toUpperCase();
    setRequestedItems(prev => {
      const existing = prev.find(p => p.articleId === clean);
      if (existing) {
        return prev.map(p => p.articleId === clean ? { ...p, quantity: p.quantity + quickAddQty } : p);
      }
      const filtered = prev.filter(p => p.articleId.length > 0);
      return [...filtered, { articleId: clean, quantity: quickAddQty }];
    });
    setSkuSearchInput('');
    setQuickAddQty(1);
  };

  const handlePasteSkus = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const text = e.clipboardData.getData('text');
    if (!text) return;
    e.preventDefault();

    const lines = text.split(/[\r\n,;]+/).map(s => s.trim().toUpperCase()).filter(s => s.length > 0);
    const newItems: { articleId: string; quantity: number }[] = [];

    for (const line of lines) {
      // Soporta formato "SKU 5" o "SKU, 5" o solo "SKU"
      const parts = line.split(/[\t\s]+/);
      const sku = parts[0];
      const qty = parts.length > 1 && !isNaN(Number(parts[1])) ? Number(parts[1]) : 1;
      if (sku) {
        newItems.push({ articleId: sku, quantity: qty });
      }
    }

    if (newItems.length > 0) {
      setRequestedItems(newItems);
    }
  };

  const handleCalculateRoute = () => {
    if (!currentBranch) {
      alert('Por favor selecciona una sucursal activa primero.');
      return;
    }

    const validItems = requestedItems
      .filter(i => i.articleId.trim().length > 0)
      .map(i => ({ articleId: i.articleId.trim().toUpperCase(), quantityRequired: i.quantity }));

    if (validItems.length === 0) {
      alert('Por favor ingresa al menos un artículo para recolectar.');
      return;
    }

    const route = buildOptimizedPickingRoute(currentBranch, validItems, articles);
    setCalculatedRoute(route);
    setPickedStopIds(new Set());
    setStatusMessage(null);
  };

  const handleToggleStopPicked = (stopNumber: number) => {
    setPickedStopIds(prev => {
      const next = new Set(prev);
      if (next.has(stopNumber)) {
        next.delete(stopNumber);
      } else {
        next.add(stopNumber);
      }
      return next;
    });
  };

  // Descontar inventario de las celdas recolectadas de forma atómica
  const handleConfirmSelectedPicks = async () => {
    if (!calculatedRoute || pickedStopIds.size === 0) return;

    if (!confirm(`¿Confirmar recolección de los ${pickedStopIds.size} pasos marcados y descontar stock de celdas?`)) {
      return;
    }

    setIsConfirmingPick(true);
    setStatusMessage(null);

    let successCount = 0;
    let failCount = 0;

    for (const stop of calculatedRoute.stops) {
      if (!pickedStopIds.has(stop.stopNumber)) continue;

      const res = await adjustCellStockAtomic(
        stop.cellId,
        stop.articleId,
        -stop.quantityToPick,
        'SCAN_PICK',
        `Ruta de Picking (#${stop.stopNumber}) - ${currentBranch.name}`
      );

      if (res.success) {
        successCount++;
      } else {
        failCount++;
      }
    }

    setIsConfirmingPick(false);
    if (failCount === 0) {
      setStatusMessage({ 
        type: 'success', 
        text: `✔ Se completó la recolección de ${successCount} artículos y se actualizó el stock atómicamente.` 
      });
    } else {
      setStatusMessage({ 
        type: 'error', 
        text: `⚠ Recolectados: ${successCount}. Fallos al descontar: ${failCount}.` 
      });
    }
  };

  // Artículos sugeridos en el buscador rápido
  const suggestedArticles = useMemo(() => {
    if (!skuSearchInput || skuSearchInput.length < 2) return [];
    const q = skuSearchInput.toLowerCase();
    return articles
      .filter(a => a.id.toLowerCase().includes(q) || (a.description && a.description.toLowerCase().includes(q)))
      .slice(0, 5);
  }, [skuSearchInput, articles]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto">
      <div className="bg-slate-900 border border-slate-800 text-white rounded-2xl shadow-2xl max-w-4xl w-full flex flex-col max-h-[90vh] overflow-hidden animate-in fade-in zoom-in-95 duration-200">
        
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 bg-slate-950 border-b border-slate-800">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-blue-600/30 text-blue-400 rounded-xl">
              <Route size={22} />
            </div>
            <div>
              <h2 className="text-lg font-black tracking-tight flex items-center gap-2">
                Ruta de Picking Optimizada
                <span className="text-[10px] bg-blue-500/20 text-blue-300 px-2 py-0.5 rounded-full border border-blue-500/30 font-mono font-bold">
                  2-OPT TSP CAD
                </span>
              </h2>
              <p className="text-xs text-slate-400">
                Calcula el trayecto a pie más corto en <strong>{currentBranch?.name || 'Bodega'}</strong>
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

        {/* Content Tabs / Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">

          {/* Selector / Carga de Artículos a Recolectar */}
          <div className="bg-slate-800/60 border border-slate-700/60 rounded-xl p-4 space-y-3">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2">
              <span className="text-xs font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
                <Package size={14} className="text-blue-400" /> Artículos de la Orden o Pedido
              </span>
              <span className="text-[11px] text-slate-400">
                Escribe, busca o pega una lista de claves (separadas por salto de línea)
              </span>
            </div>

            {/* Quick search input */}
            <div className="relative">
              <div className="flex gap-2">
                <input 
                  type="text"
                  placeholder="Buscar clave o descripción rápida..."
                  className="flex-1 bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-blue-500 font-mono"
                  value={skuSearchInput}
                  onChange={e => setSkuSearchInput(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') handleQuickAdd(skuSearchInput);
                  }}
                />
                <input 
                  type="number"
                  min="1"
                  className="w-16 bg-slate-900 border border-slate-700 rounded-lg px-2 py-2 text-sm text-center font-bold"
                  value={quickAddQty}
                  onChange={e => setQuickAddQty(Math.max(1, Number(e.target.value)))}
                />
                <button
                  onClick={() => handleQuickAdd(skuSearchInput)}
                  className="bg-blue-600 hover:bg-blue-500 text-white px-4 py-2 rounded-lg text-sm font-bold flex items-center gap-1 shadow-md transition-colors"
                >
                  <Plus size={16} /> Agregar
                </button>
              </div>

              {/* Suggestions dropdown */}
              {suggestedArticles.length > 0 && (
                <div className="absolute top-full left-0 right-24 mt-1 bg-slate-950 border border-slate-700 rounded-xl shadow-xl z-20 overflow-hidden">
                  {suggestedArticles.map(a => (
                    <button
                      key={a.id}
                      onClick={() => handleQuickAdd(a.id)}
                      className="w-full text-left px-3 py-2 hover:bg-slate-800 text-xs flex justify-between items-center border-b border-slate-800 last:border-0"
                    >
                      <div>
                        <span className="font-mono font-bold text-blue-400">{a.id}</span>
                        <span className="text-slate-400 ml-2 truncate max-w-xs">{a.description}</span>
                      </div>
                      <span className="text-[10px] text-emerald-400 bg-emerald-500/10 px-1.5 py-0.5 rounded font-mono">
                        {a.status}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* List of active items to pick */}
            <div className="max-h-40 overflow-y-auto space-y-1.5 pr-1">
              {requestedItems.map((item, idx) => (
                <div key={idx} className="flex items-center gap-2 bg-slate-900/80 p-1.5 px-3 rounded-lg border border-slate-800 text-xs">
                  <span className="text-slate-500 font-mono w-5">#{idx + 1}</span>
                  <input 
                    type="text" 
                    placeholder="CLAVE-SKU"
                    className="flex-1 bg-transparent font-mono font-bold text-white uppercase outline-none"
                    value={item.articleId}
                    onChange={e => handleUpdateItem(idx, e.target.value, item.quantity)}
                  />
                  <div className="flex items-center gap-1 bg-slate-800 px-2 py-0.5 rounded border border-slate-700">
                    <button 
                      onClick={() => handleUpdateItem(idx, item.articleId, item.quantity - 1)}
                      className="text-slate-400 hover:text-white p-0.5"
                    >
                      <Minus size={12} />
                    </button>
                    <span className="font-mono font-bold w-6 text-center">{item.quantity}</span>
                    <button 
                      onClick={() => handleUpdateItem(idx, item.articleId, item.quantity + 1)}
                      className="text-slate-400 hover:text-white p-0.5"
                    >
                      <Plus size={12} />
                    </button>
                  </div>
                  <button 
                    onClick={() => handleRemoveRow(idx)}
                    className="text-slate-500 hover:text-red-400 p-1 rounded"
                    title="Eliminar artículo"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>

            {/* Paste box accordion / helper */}
            <div className="pt-2 flex justify-between items-center text-xs">
              <button 
                onClick={handleAddSkuRow}
                className="text-blue-400 hover:text-blue-300 font-bold flex items-center gap-1"
              >
                <Plus size={14} /> Añadir fila
              </button>
              <textarea 
                rows={1}
                placeholder="Pega aquí lista de claves del portapapeles..."
                className="bg-slate-900 border border-slate-700 text-slate-300 rounded px-2 py-1 text-[11px] w-64 resize-none focus:outline-none"
                onPaste={handlePasteSkus}
              />
            </div>
          </div>

          {/* Action Button: Calcular Ruta */}
          <div className="flex justify-center">
            <button
              onClick={handleCalculateRoute}
              className="bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white font-bold px-6 py-2.5 rounded-xl shadow-lg flex items-center gap-2 transform active:scale-95 transition-all text-sm"
            >
              <Route size={18} />
              <span>Calcular Recorrido Óptimo</span>
            </button>
          </div>

          {/* Results section */}
          {calculatedRoute && (
            <div className="space-y-4 animate-in fade-in duration-300">
              
              {/* Route Summary KPI Card */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="bg-slate-800/80 border border-slate-700 rounded-xl p-3 flex flex-col items-center text-center">
                  <span className="text-[10px] text-slate-400 uppercase font-bold">Paradas</span>
                  <span className="text-xl font-black text-white">{calculatedRoute.stops.length}</span>
                </div>
                <div className="bg-slate-800/80 border border-slate-700 rounded-xl p-3 flex flex-col items-center text-center">
                  <span className="text-[10px] text-slate-400 uppercase font-bold">Unidades</span>
                  <span className="text-xl font-black text-white">{calculatedRoute.totalItemsCount}</span>
                </div>
                <div className="bg-slate-800/80 border border-slate-700 rounded-xl p-3 flex flex-col items-center text-center">
                  <span className="text-[10px] text-slate-400 uppercase font-bold flex items-center gap-1">
                    <Footprints size={12} className="text-blue-400" /> Distancia
                  </span>
                  <span className="text-xl font-black text-blue-400">{calculatedRoute.totalDistanceMeters} m</span>
                </div>
                <div className="bg-emerald-500/10 border border-emerald-500/30 rounded-xl p-3 flex flex-col items-center text-center">
                  <span className="text-[10px] text-emerald-400 uppercase font-bold flex items-center gap-1">
                    <TrendingDown size={12} /> Ahorro a pie
                  </span>
                  <span className="text-xl font-black text-emerald-400">-{calculatedRoute.distanceSavedPercent}%</span>
                </div>
              </div>

              {/* Status Message */}
              {statusMessage && (
                <div className={`p-3 rounded-xl text-xs font-bold border ${
                  statusMessage.type === 'success' ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300' : 'bg-red-500/20 border-red-500/40 text-red-300'
                }`}>
                  {statusMessage.text}
                </div>
              )}

              {/* Top controls: Print & Confirm */}
              <div className="flex justify-between items-center pt-2">
                <span className="text-xs font-bold text-slate-400">
                  {pickedStopIds.size} de {calculatedRoute.stops.length} recolectados
                </span>
                <div className="flex gap-2">
                  <button 
                    onClick={() => printPickingSheet(calculatedRoute)}
                    className="bg-slate-800 hover:bg-slate-700 border border-slate-700 text-white px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors"
                  >
                    <Printer size={14} /> Imprimir Hoja
                  </button>
                  {pickedStopIds.size > 0 && (
                    <button 
                      onClick={handleConfirmSelectedPicks}
                      disabled={isConfirmingPick}
                      className="bg-emerald-600 hover:bg-emerald-500 text-white px-4 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 shadow transition-colors disabled:opacity-50"
                    >
                      {isConfirmingPick ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
                      <span>Descontar Stock ({pickedStopIds.size})</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Step by step stops list */}
              <div className="space-y-2">
                {calculatedRoute.stops.map((stop: PickStop) => {
                  const isChecked = pickedStopIds.has(stop.stopNumber);
                  return (
                    <div 
                      key={stop.stopNumber}
                      onClick={() => handleToggleStopPicked(stop.stopNumber)}
                      className={`p-3 rounded-xl border flex items-center justify-between gap-3 cursor-pointer transition-all ${
                        isChecked 
                          ? 'bg-emerald-950/30 border-emerald-500/50 opacity-70' 
                          : 'bg-slate-800/80 border-slate-700/80 hover:border-blue-500/50'
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <div className={`w-8 h-8 rounded-lg flex items-center justify-center font-black text-xs shrink-0 ${
                          isChecked ? 'bg-emerald-500 text-slate-950' : 'bg-slate-700 text-white'
                        }`}>
                          {isChecked ? <Check size={16} /> : `#${stop.stopNumber}`}
                        </div>
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-black text-sm text-blue-300">{stop.articleId}</span>
                            <span className="text-xs bg-slate-700 px-1.5 py-0.2 rounded font-bold text-amber-300">
                              Cant: {stop.quantityToPick}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-400 truncate max-w-sm">
                            {stop.articleDescription}
                          </div>
                          <div className="text-[10px] text-slate-400 font-mono mt-0.5 flex items-center gap-1">
                            <MapPin size={10} className="text-slate-500" />
                            {stop.rackName} ({stop.roomName}) • Fila {stop.row + 1}, Col {stop.col + 1}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-3 shrink-0">
                        <div className="text-right">
                          <div className="text-xs font-mono font-bold text-slate-300">
                            +{stop.distanceFromPrevMeters} m
                          </div>
                          <div className="text-[10px] text-slate-500">
                            disp: {stop.availableStock}
                          </div>
                        </div>
                        <button 
                          onClick={(e) => {
                            e.stopPropagation();
                            setActiveRack(stop.rackId);
                            onClose();
                          }}
                          className="p-1.5 bg-slate-700/80 hover:bg-blue-600 rounded-lg text-slate-300 hover:text-white transition-colors"
                          title="Ver rack en el plano CAD"
                        >
                          <ArrowRight size={14} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Unresolved / Missing items alert */}
              {calculatedRoute.unresolvedItems.length > 0 && (
                <div className="p-3 bg-red-950/40 border border-red-800/60 rounded-xl text-xs text-red-300 space-y-1">
                  <div className="font-bold flex items-center gap-1.5 text-red-400">
                    ⚠ Artículos sin existencias o no encontrados en celdas:
                  </div>
                  {calculatedRoute.unresolvedItems.map((u, i) => (
                    <div key={i} className="pl-4">
                      • <strong className="font-mono">{u.articleId}</strong> (Sol: {u.requestedQty}): {u.reason}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

        </div>

      </div>
    </div>
  );
};
