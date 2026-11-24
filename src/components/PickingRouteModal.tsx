import React, { useState, useMemo } from 'react';
import { useStore } from '../store/useStore';
import { 
  buildOptimizedPickingRoute, 
  printPickingSheet, 
  type OptimizedPickingRoute, 
  type PickStop 
} from '../utils/pickingOptimizer';
import { downloadLabelsZpl } from '../utils/barcodeGenerator';
import { 
  Route, MapPin, Printer, 
  Trash2, Plus, Minus, Package, X, Footprints, 
  TrendingDown, Check, Loader2, ArrowRight, Download, Layers
} from 'lucide-react';
import { useModalClose } from '../hooks/useModalClose';

interface PickingRouteModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const PickingRouteModal: React.FC<PickingRouteModalProps> = ({ isOpen, onClose }) => {
  const { backdropProps, contentProps } = useModalClose({
    id: 'picking-route-modal',
    isOpen,
    onClose,
  });

  const branches = useStore(state => state.branches);
  const activeBranchId = useStore(state => state.activeBranchId);
  const articles = useStore(state => state.articles);
  const adjustCellStockAtomic = useStore(state => state.adjustCellStockAtomic);
  const setActiveRack = useStore(state => state.setActiveRack);

  const currentBranch = useMemo(() => {
    return branches.find(b => b.id === activeBranchId) || branches[0];
  }, [branches, activeBranchId]);

  // Artículos que el usuario quiere recolectar (con Folio opcional para Wave Picking)
  const [requestedItems, setRequestedItems] = useState<{ articleId: string; quantity: number; orderId?: string }[]>([
    { articleId: '', quantity: 1, orderId: 'PED-01' }
  ]);
  const [skuSearchInput, setSkuSearchInput] = useState('');
  const [quickAddQty, setQuickAddQty] = useState(1);
  const [quickAddOrderId, setQuickAddOrderId] = useState('PED-01');
  const [calculatedRoute, setCalculatedRoute] = useState<OptimizedPickingRoute | null>(null);
  const [pickedStopIds, setPickedStopIds] = useState<Set<number>>(new Set());
  const [isConfirmingPick, setIsConfirmingPick] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const handleAddSkuRow = () => {
    setRequestedItems(prev => [...prev, { articleId: '', quantity: 1, orderId: quickAddOrderId || 'PED-01' }]);
  };

  const handleRemoveRow = (index: number) => {
    setRequestedItems(prev => prev.filter((_, i) => i !== index));
  };

  const handleUpdateItem = (index: number, articleId: string, quantity: number, orderId?: string) => {
    setRequestedItems(prev => {
      const copy = [...prev];
      copy[index] = {
        articleId: articleId.toUpperCase(),
        quantity: Math.max(1, quantity),
        orderId: orderId !== undefined ? orderId.toUpperCase() : copy[index].orderId,
      };
      return copy;
    });
  };

  const handleQuickAdd = (sku: string) => {
    if (!sku.trim()) return;
    const clean = sku.trim().toUpperCase();
    const orderTag = (quickAddOrderId || 'PED-01').trim().toUpperCase();
    setRequestedItems(prev => {
      const existing = prev.find(p => p.articleId === clean && (p.orderId || 'PED-01') === orderTag);
      if (existing) {
        return prev.map(p =>
          p.articleId === clean && (p.orderId || 'PED-01') === orderTag
            ? { ...p, quantity: p.quantity + quickAddQty }
            : p
        );
      }
      const filtered = prev.filter(p => p.articleId.length > 0);
      return [...filtered, { articleId: clean, quantity: quickAddQty, orderId: orderTag }];
    });
    setSkuSearchInput('');
    setQuickAddQty(1);
  };

  const handlePasteSkus = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const text = e.clipboardData.getData('text');
    if (!text) return;
    e.preventDefault();

    const rawLines = text.split(/[\r\n;]+/).map(s => s.trim()).filter(s => s.length > 0);
    const newItems: { articleId: string; quantity: number; orderId?: string }[] = [];

    for (const line of rawLines) {
      // Soporta "SKU CANTIDAD PEDIDO", "SKU,CANTIDAD,PEDIDO", o solo "SKU"
      const parts = line.split(/[,\t\s]+/).map(p => p.trim().toUpperCase()).filter(Boolean);
      const sku = parts[0];
      const qty = parts.length > 1 && !isNaN(Number(parts[1])) ? Math.max(1, Number(parts[1])) : 1;
      const orderId = parts.length > 2 ? parts[2] : (quickAddOrderId || 'PED-01').toUpperCase();
      if (sku) {
        newItems.push({ articleId: sku, quantity: qty, orderId });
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
      .map(i => ({
        articleId: i.articleId.trim().toUpperCase(),
        quantityRequired: i.quantity,
        orderId: i.orderId?.trim().toUpperCase() || undefined,
      }));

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
    <div 
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto"
      {...backdropProps}
    >
      <div 
        className="bg-slate-900 border border-slate-800 text-white rounded-2xl shadow-2xl max-w-4xl w-full flex flex-col max-h-[90vh] overflow-hidden animate-in fade-in zoom-in-95 duration-200"
        {...contentProps}
      >
        
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 bg-slate-950 border-b border-slate-800">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-blue-600/30 text-blue-400 rounded-xl">
              <Route size={22} />
            </div>
            <div>
              <h2 className="text-lg font-black tracking-tight flex items-center gap-2">
                Wave Picking & Ruta Óptima
                <span className="text-[10px] bg-blue-500/20 text-blue-300 px-2 py-0.5 rounded-full border border-blue-500/30 font-mono font-bold">
                  WAVE + 2-OPT TSP
                </span>
              </h2>
              <p className="text-xs text-slate-400">
                Consolida múltiples pedidos y calcula el trayecto S-Shape más corto en <strong>{currentBranch?.name || 'Bodega'}</strong>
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
                <Package size={14} className="text-blue-400" /> Artículos y Folios de Ola (Wave)
              </span>
              <span className="text-[11px] text-slate-400">
                Asigna folio de pedido para consolidar recorridos multipedido
              </span>
            </div>

            {/* Quick search input */}
            <div className="relative">
              <div className="flex flex-wrap sm:flex-nowrap gap-2">
                <input 
                  type="text" 
                  placeholder="Folio (ej. PED-01)"
                  title="Folio del pedido o caja de ola"
                  className="w-24 bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-2 text-xs text-teal-300 placeholder-slate-500 focus:outline-none focus:border-teal-500 font-mono font-bold uppercase"
                  value={quickAddOrderId}
                  onChange={e => setQuickAddOrderId(e.target.value.toUpperCase())}
                />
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
                    placeholder="PED-01"
                    className="w-20 bg-slate-800/80 border border-slate-700/80 rounded px-1.5 py-0.5 font-mono font-bold text-teal-300 uppercase outline-none text-[11px]"
                    value={item.orderId || ''}
                    onChange={e => handleUpdateItem(idx, item.articleId, item.quantity, e.target.value)}
                    title="Folio de pedido para surtido por ola"
                  />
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
            <div className="pt-2 flex flex-wrap justify-between items-center gap-2 text-xs">
              <button 
                onClick={handleAddSkuRow}
                className="text-blue-400 hover:text-blue-300 font-bold flex items-center gap-1"
              >
                <Plus size={14} /> Añadir fila
              </button>
              <textarea 
                rows={1}
                placeholder="Pega: SKU CANT FOLIO (por línea)..."
                className="bg-slate-900 border border-slate-700 text-slate-300 rounded px-2 py-1 text-[11px] w-72 resize-none focus:outline-none"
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
              <span>Calcular Ola / Recorrido Óptimo</span>
            </button>
          </div>

          {/* Results section */}
          {calculatedRoute && (
            <div className="space-y-4 animate-in fade-in duration-300">
              
              {/* Route Summary KPI Card */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                <div className="bg-slate-800/80 border border-slate-700 rounded-xl p-3 flex flex-col items-center text-center">
                  <span className="text-[10px] text-slate-400 uppercase font-bold flex items-center gap-1">
                    <Layers size={11} className="text-teal-400" /> Pedidos Ola
                  </span>
                  <span className="text-xl font-black text-teal-300">{calculatedRoute.waveOrdersCount}</span>
                </div>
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
                <div className="bg-emerald-500/10 border border-emerald-500/30 rounded-xl p-3 flex flex-col items-center text-center col-span-2 sm:col-span-1">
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

              {/* Top controls: Print, ZPL & Confirm */}
              <div className="flex flex-wrap justify-between items-center gap-2 pt-2">
                <span className="text-xs font-bold text-slate-400">
                  {pickedStopIds.size} de {calculatedRoute.stops.length} paradas recolectadas
                </span>
                <div className="flex flex-wrap gap-2">
                  <button 
                    onClick={() => {
                      downloadLabelsZpl(
                        calculatedRoute.stops.map(s => ({
                          barcodeLocation: s.cellBarcode,
                          branchName: calculatedRoute.branchName,
                          rackName: s.rackName,
                          row: s.row + 1,
                          col: s.col + 1,
                          articleId: s.articleId,
                          articleDescription: `#${s.stopNumber} | ${s.articleDescription} (x${s.quantityToPick})`,
                        })),
                        `ola_picking_${calculatedRoute.branchName.toLowerCase().replace(/\s+/g, '_')}.zpl`
                      );
                    }}
                    className="bg-blue-900/40 hover:bg-blue-800/60 border border-blue-700/50 text-blue-300 px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors"
                    title="Descargar etiquetas ZPL de las paradas y SKUs para impresora térmica"
                  >
                    <Download size={14} /> ZPL Paradas
                  </button>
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
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono font-black text-sm text-blue-300">{stop.articleId}</span>
                            <span className="text-xs bg-slate-700 px-1.5 py-0.2 rounded font-bold text-amber-300">
                              Total: {stop.quantityToPick}
                            </span>
                            {stop.orderAllocations && stop.orderAllocations.length > 0 && (
                              <div className="flex flex-wrap gap-1">
                                {stop.orderAllocations.map(alloc => (
                                  <span
                                    key={alloc.orderId}
                                    className="text-[10px] font-mono bg-teal-500/15 text-teal-300 border border-teal-500/30 px-1.5 py-0.2 rounded font-bold"
                                  >
                                    {alloc.orderId} (x{alloc.quantity})
                                  </span>
                                ))}
                              </div>
                            )}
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
                      {u.orders && u.orders.length > 0 && (
                        <span className="ml-1 font-mono text-[10px] text-red-400">[{u.orders.join(', ')}]</span>
                      )}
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
