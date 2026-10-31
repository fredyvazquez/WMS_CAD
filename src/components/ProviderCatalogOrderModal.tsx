import React, { useState, useMemo } from 'react';
import { useAnalyzerStore } from '../store/useAnalyzerStore';
import { useStore } from '../store/useStore';
import { CODE_STATUS_DEFINITIONS } from '../utils/codeStatus';
import { 
  X, Search, CheckCircle2, Plus, 
  Minus, ShoppingCart, DollarSign, Boxes, Truck, 
  Trash2, ArrowRight, Clock
} from 'lucide-react';
import type { CartItem } from '../types';

interface ProviderCatalogOrderModalProps {
  isOpen: boolean;
  onClose: () => void;
  providerId: string;
  providerName: string;
  minAmount: number;
  minUnits: number;
  freeShipAmount: number;
  leadTime: number;
}

export const ProviderCatalogOrderModal: React.FC<ProviderCatalogOrderModalProps> = ({
  isOpen,
  onClose,
  providerId,
  providerName,
  minAmount,
  minUnits,
  freeShipAmount,
  leadTime
}) => {
  const records = useAnalyzerStore(state => state.inventoryRecords);
  const masterArticles = useStore(state => state.articles);
  const cartItems = useAnalyzerStore(state => state.cartItems);
  const addToCart = useAnalyzerStore(state => state.addToCart);
  const removeFromCart = useAnalyzerStore(state => state.removeFromCart);

  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<'ALL' | 'IN_CART' | 'REORDER' | 'ELIGIBLE_ONLY' | 'ABC_A' | 'ABC_B'>('ALL');

  // Mapa de items actualmente en el carrito para este proveedor
  const cartMap = useMemo(() => {
    const map = new Map<string, CartItem>();
    if (!isOpen) return map;
    cartItems.forEach(item => {
      if (item.provider === providerId) {
        map.set(item.id, item);
      }
    });
    return map;
  }, [cartItems, providerId]);

  // Consolidar todos los artículos de este proveedor (de records y de masterArticles)
  const providerArticles = useMemo(() => {
    const map = new Map<string, {
      id: string;
      description: string;
      provider: string;
      stock: number;
      reorderPoint: number;
      maxStock: number;
      unitCost: number;
      codeStatus?: string;
      codeStatusDesc?: string;
      codeStatusObs?: string;
      abcCategory?: 'A' | 'B' | 'C' | null;
      isReorder: boolean;
      inCart: boolean;
      cartQty: number;
    }>();

    // 1. Artículos desde inventoryRecords
    records.forEach(r => {
      if (r.provider === providerId || r.id.startsWith(providerId)) {
        const inCartItem = cartMap.get(r.id);
        const currentStock = r.physicalStock ?? r.theoreticalStock ?? 0;
        const rop = r.reorderPoint || 0;
        map.set(r.id, {
          id: r.id,
          description: r.description,
          provider: providerId,
          stock: currentStock,
          reorderPoint: rop,
          maxStock: r.maxStock || Math.max(rop * 2, 5),
          unitCost: r.unitCost || 0,
          codeStatus: r.codeStatus,
          abcCategory: r.abcCategory,
          isReorder: currentStock <= rop && rop > 0,
          inCart: !!inCartItem,
          cartQty: inCartItem?.quantityToOrder || 0
        });
      }
    });

    // 2. Complementar con masterArticles de este proveedor si no están en records
    masterArticles.forEach(a => {
      if ((a.provider === providerId || a.id.startsWith(providerId)) && !map.has(a.id)) {
        const inCartItem = cartMap.get(a.id);
        const celaya = a.stock?.CELAYA || 0;
        const leon = a.stock?.LEON || 0;
        const qro = a.stock?.QRO || 0;
        const totalStock = a.stock?.EXISTENCIA ?? (celaya + leon + qro);
        
        map.set(a.id, {
          id: a.id,
          description: a.description,
          provider: providerId,
          stock: totalStock,
          reorderPoint: 0,
          maxStock: 5,
          unitCost: a.prices?.a ? Math.round(a.prices.a * 0.6) : 0,
          codeStatus: a.codeStatus,
          codeStatusDesc: a.codeStatusDesc,
          codeStatusObs: a.codeStatusObs,
          abcCategory: 'C',
          isReorder: false,
          inCart: !!inCartItem,
          cartQty: inCartItem?.quantityToOrder || 0
        });
      }
    });

    return Array.from(map.values());
  }, [records, masterArticles, providerId, cartMap]);

  // Filtrar artículos según búsqueda y chips
  const filteredArticles = useMemo(() => {
    let result = providerArticles;

    if (search.trim()) {
      const q = search.toLowerCase().trim();
      result = result.filter(a => 
        a.id.toLowerCase().includes(q) || 
        a.description.toLowerCase().includes(q)
      );
    }

    if (filterMode === 'IN_CART') {
      result = result.filter(a => a.inCart);
    } else if (filterMode === 'REORDER') {
      result = result.filter(a => a.isReorder);
    } else if (filterMode === 'ELIGIBLE_ONLY') {
      // Excluye @ (sin existencia), * (descontinuado) y T (título)
      result = result.filter(a => a.codeStatus !== '@' && a.codeStatus !== '*' && a.codeStatus !== 'T');
    } else if (filterMode === 'ABC_A') {
      result = result.filter(a => a.abcCategory === 'A');
    } else if (filterMode === 'ABC_B') {
      result = result.filter(a => a.abcCategory === 'B');
    }

    // Ordenar: primero los que están en el carrito, luego reorden, luego por clave
    return result.sort((a, b) => {
      if (a.inCart && !b.inCart) return -1;
      if (!a.inCart && b.inCart) return 1;
      if (a.isReorder && !b.isReorder) return -1;
      if (!a.isReorder && b.isReorder) return 1;
      return a.id.localeCompare(b.id);
    });
  }, [providerArticles, search, filterMode]);

  // Totales en vivo del proveedor
  const providerCartItems = Array.from(cartMap.values());
  const currentTotalPieces = providerCartItems.reduce((sum, i) => sum + i.quantityToOrder, 0);
  const currentTotalMoney = providerCartItems.reduce((sum, i) => sum + (i.quantityToOrder * i.unitCost), 0);

  const meetsMOV = currentTotalMoney >= minAmount;
  const meetsMOQ = currentTotalPieces >= minUnits;
  const meetsFreeShip = currentTotalMoney >= freeShipAmount;

  const handleUpdateQty = (art: typeof providerArticles[0], newQty: number) => {
    const qty = Math.max(0, newQty);
    if (qty === 0) {
      removeFromCart(art.id);
    } else {
      addToCart({
        id: art.id,
        provider: providerId,
        description: art.description,
        quantityToOrder: qty,
        unitCost: art.unitCost || 0,
        reorderPoint: art.reorderPoint,
        currentStock: art.stock,
        codeStatus: art.codeStatus,
        abcCategory: art.abcCategory
      });
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-200">
      <div className="bg-white w-full max-w-6xl max-h-[92vh] rounded-3xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden">
        
        {/* Header del Modal */}
        <div className="p-5 border-b border-slate-200 bg-gradient-to-r from-slate-50 via-white to-blue-50/30 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="p-3 bg-blue-600 text-white rounded-2xl shadow-sm mt-0.5">
              <ShoppingCart size={22} />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="px-2.5 py-0.5 bg-blue-100 text-blue-800 font-mono font-black text-xs rounded-lg">
                  {providerId}
                </span>
                <h2 className="text-xl font-black text-slate-800 tracking-tight">
                  Catálogo y Modificación de Pedido: {providerName}
                </h2>
                <span className="px-2 py-0.5 bg-slate-100 text-slate-600 font-mono text-xs font-bold rounded-lg border border-slate-200">
                  {providerArticles.length} Artículos totales
                </span>
                <span className="px-2 py-0.5 bg-blue-50 text-blue-700 font-mono text-xs font-bold rounded-lg border border-blue-200 flex items-center gap-1">
                  <Clock size={12} /> Lead Time: {leadTime}d
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-1">
                Ajusta las piezas a pedir para cada artículo y monitorea en tiempo real el cumplimiento del Monto Mínimo, Piezas Mínimas y Flete Gratis.
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-2xl transition-colors cursor-pointer self-start md:self-center"
          >
            <X size={20} />
          </button>
        </div>

        {/* Barra en Tiempo Real de Metas del Proveedor (MOV, MOQ, Flete Gratis) */}
        <div className="bg-slate-50 border-b border-slate-200 p-4 px-6 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          {/* MOV: Monto Mínimo */}
          <div className={`p-3 rounded-2xl border transition-all ${
            meetsMOV 
              ? 'bg-emerald-50 border-emerald-300 text-emerald-900' 
              : 'bg-amber-50 border-amber-300 text-amber-900'
          }`}>
            <div className="flex items-center justify-between font-bold mb-1">
              <span className="flex items-center gap-1.5">
                <DollarSign size={15} /> Monto Mínimo (MOV)
              </span>
              <span className="font-mono text-xs">
                ${minAmount.toLocaleString()}
              </span>
            </div>
            <div className="text-sm font-black font-mono">
              ${currentTotalMoney.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} MXN
            </div>
            <div className="text-[11px] mt-1 font-semibold flex items-center gap-1">
              {meetsMOV ? (
                <span className="text-emerald-700 flex items-center gap-1">
                  <CheckCircle2 size={13} /> ¡Meta de monto cumplida!
                </span>
              ) : (
                <span className="text-amber-700">
                  Faltan <strong>${(minAmount - currentTotalMoney).toLocaleString(undefined, { minimumFractionDigits: 2 })}</strong>
                </span>
              )}
            </div>
          </div>

          {/* MOQ: Piezas Mínimas */}
          <div className={`p-3 rounded-2xl border transition-all ${
            meetsMOQ 
              ? 'bg-purple-50 border-purple-300 text-purple-900' 
              : 'bg-amber-50 border-amber-300 text-amber-900'
          }`}>
            <div className="flex items-center justify-between font-bold mb-1">
              <span className="flex items-center gap-1.5">
                <Boxes size={15} /> Piezas Mínimas (MOQ)
              </span>
              <span className="font-mono text-xs">
                {minUnits} pzas
              </span>
            </div>
            <div className="text-sm font-black font-mono">
              {currentTotalPieces.toLocaleString()} pzas
            </div>
            <div className="text-[11px] mt-1 font-semibold flex items-center gap-1">
              {meetsMOQ ? (
                <span className="text-purple-700 flex items-center gap-1">
                  <CheckCircle2 size={13} /> ¡Piezas mínimas cubiertas!
                </span>
              ) : (
                <span className="text-amber-700">
                  Faltan <strong>{(minUnits - currentTotalPieces).toLocaleString()} pzas</strong>
                </span>
              )}
            </div>
          </div>

          {/* Flete Gratis */}
          <div className={`p-3 rounded-2xl border transition-all ${
            meetsFreeShip 
              ? 'bg-blue-50 border-blue-300 text-blue-900' 
              : 'bg-slate-100 border-slate-200 text-slate-700'
          }`}>
            <div className="flex items-center justify-between font-bold mb-1">
              <span className="flex items-center gap-1.5">
                <Truck size={15} /> Meta Flete Gratis
              </span>
              <span className="font-mono text-xs">
                ${freeShipAmount.toLocaleString()}
              </span>
            </div>
            <div className="text-sm font-black font-mono">
              ${currentTotalMoney.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} MXN
            </div>
            <div className="text-[11px] mt-1 font-semibold flex items-center gap-1">
              {meetsFreeShip ? (
                <span className="text-blue-700 flex items-center gap-1">
                  <CheckCircle2 size={13} /> ¡Flete gratis obtenido!
                </span>
              ) : (
                <span className="text-slate-500">
                  Faltan <strong>${Math.max(0, freeShipAmount - currentTotalMoney).toLocaleString(undefined, { minimumFractionDigits: 2 })}</strong>
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Buscador y Filtros */}
        <div className="p-4 bg-white border-b border-slate-100 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
          <div className="relative flex-1">
            <Search className="absolute left-3.5 top-2.5 text-slate-400" size={17} />
            <input
              type="text"
              placeholder={`Buscar entre los ${providerArticles.length} artículos de ${providerName} por clave o descripción...`}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-10 pr-4 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-blue-500 font-medium"
            />
            {search && (
              <button 
                onClick={() => setSearch('')}
                className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-600"
              >
                <X size={15} />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 flex-wrap text-xs">
            <button
              onClick={() => setFilterMode('ALL')}
              className={`px-3 py-1.5 rounded-xl font-bold transition-all cursor-pointer ${
                filterMode === 'ALL' ? 'bg-slate-800 text-white shadow-2xs' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              Todos ({providerArticles.length})
            </button>
            <button
              onClick={() => setFilterMode('IN_CART')}
              className={`px-3 py-1.5 rounded-xl font-bold transition-all cursor-pointer ${
                filterMode === 'IN_CART' ? 'bg-blue-600 text-white shadow-2xs' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              En Pedido ({providerCartItems.length})
            </button>
            <button
              onClick={() => setFilterMode('REORDER')}
              className={`px-3 py-1.5 rounded-xl font-bold transition-all cursor-pointer ${
                filterMode === 'REORDER' ? 'bg-amber-600 text-white shadow-2xs' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              En Reorden ({providerArticles.filter(a => a.isReorder).length})
            </button>
            <button
              onClick={() => setFilterMode('ELIGIBLE_ONLY')}
              className={`px-3 py-1.5 rounded-xl font-bold transition-all cursor-pointer ${
                filterMode === 'ELIGIBLE_ONLY' ? 'bg-emerald-600 text-white shadow-2xs' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
              title="Oculta artículos con estatus descontinuado (*) o sin existencia (@)"
            >
              Aptos para Pedir
            </button>
          </div>
        </div>

        {/* Tabla Completa de Artículos del Proveedor */}
        <div className="flex-1 overflow-y-auto p-4 md:p-6 divide-y divide-slate-100">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="text-slate-400 font-bold uppercase tracking-wider border-b border-slate-200 text-[11px]">
                <th className="pb-3 pl-2">Clave & Estatus</th>
                <th className="pb-3">Descripción</th>
                <th className="pb-3 text-center">Stock / ROP</th>
                <th className="pb-3 text-right">Costo Unit.</th>
                <th className="pb-3 text-center min-w-[170px]">Cant. a Pedir</th>
                <th className="pb-3 text-right">Subtotal</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium">
              {filteredArticles.length > 0 ? (
                filteredArticles.map(art => {
                  const statusDef = art.codeStatus ? CODE_STATUS_DEFINITIONS[art.codeStatus] : null;
                  const isBlocked = art.codeStatus === '@' || art.codeStatus === '*' || art.codeStatus === 'T';
                  const hasZeroCost = (art.unitCost || 0) <= 0;

                  return (
                    <tr 
                      key={art.id} 
                      className={`hover:bg-slate-50/80 transition-colors ${
                        art.inCart ? 'bg-blue-50/40' : ''
                      } ${isBlocked ? 'opacity-85' : ''}`}
                    >
                      {/* Clave y Badges de Estatus */}
                      <td className="py-3 pl-2 align-top">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-mono font-black text-slate-800 text-xs">
                            {art.id}
                          </span>
                          {art.abcCategory && (
                            <span className={`px-1.5 py-0.2 rounded text-[10px] font-black ${
                              art.abcCategory === 'A' ? 'bg-emerald-100 text-emerald-800' :
                              art.abcCategory === 'B' ? 'bg-amber-100 text-amber-800' :
                              'bg-slate-100 text-slate-600'
                            }`}>
                              {art.abcCategory}
                            </span>
                          )}
                        </div>

                        {/* Estatus ERP (Descontinuado, Reemplazo, etc.) */}
                        <div className="mt-1 flex flex-wrap gap-1 items-center">
                          {statusDef && (
                            <span 
                              className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${statusDef.badgeBg} ${statusDef.badgeBorder}`}
                              title={`${statusDef.label}\nObservaciones: ${statusDef.observations}`}
                            >
                              [{art.codeStatus}] {statusDef.label.split(' ')[0]}
                            </span>
                          )}

                          {hasZeroCost && (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                              ⚠️ Sin costo
                            </span>
                          )}

                          {art.isReorder && (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
                              Reorden
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Descripción y Observaciones de Reemplazo */}
                      <td className="py-3 pr-3 align-top">
                        <p className="text-slate-700 font-bold leading-snug">
                          {art.description}
                        </p>
                        {statusDef?.observations && (
                          <p className="text-[10px] text-slate-400 mt-0.5 leading-tight italic">
                            Nota ERP: {statusDef.observations}
                          </p>
                        )}
                      </td>

                      {/* Stock / ROP */}
                      <td className="py-3 text-center align-top font-mono">
                        <span className={`font-bold block ${
                          art.stock <= 0 ? 'text-rose-600 font-black' : 'text-slate-800'
                        }`}>
                          {art.stock.toLocaleString()} pzas
                        </span>
                        {art.reorderPoint > 0 && (
                          <span className="text-[10px] text-slate-400 block">
                            ROP: {art.reorderPoint}
                          </span>
                        )}
                      </td>

                      {/* Costo Unitario */}
                      <td className="py-3 text-right align-top font-mono">
                        {hasZeroCost ? (
                          <span className="text-rose-500 font-bold">$0.00</span>
                        ) : (
                          <span className="text-slate-700 font-bold">
                            ${art.unitCost.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </span>
                        )}
                      </td>

                      {/* Input de Cantidad a Pedir con Controles Rápidos */}
                      <td className="py-3 text-center align-top">
                        <div className="inline-flex items-center gap-1.5 bg-slate-50 border border-slate-300 rounded-xl p-1 shadow-2xs">
                          {/* Decrementar */}
                          <button
                            type="button"
                            onClick={() => handleUpdateQty(art, art.cartQty - 1)}
                            disabled={art.cartQty <= 0}
                            className="p-1 rounded-lg hover:bg-slate-200 text-slate-600 disabled:opacity-30 cursor-pointer"
                          >
                            <Minus size={13} />
                          </button>

                          {/* Input Directo */}
                          <input
                            type="number"
                            min={0}
                            value={art.cartQty === 0 ? '' : art.cartQty}
                            placeholder="0"
                            onChange={(e) => handleUpdateQty(art, Number(e.target.value) || 0)}
                            className="w-14 text-center font-mono font-black text-slate-900 bg-white border border-slate-200 rounded-lg py-1 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
                          />

                          {/* Incrementar */}
                          <button
                            type="button"
                            onClick={() => handleUpdateQty(art, art.cartQty + 1)}
                            className="p-1 rounded-lg hover:bg-slate-200 text-slate-600 cursor-pointer"
                          >
                            <Plus size={13} />
                          </button>

                          {/* Botón rápido +5 */}
                          <button
                            type="button"
                            onClick={() => handleUpdateQty(art, art.cartQty + 5)}
                            className="px-1.5 py-1 text-[10px] font-bold font-mono bg-blue-50 hover:bg-blue-100 text-blue-700 rounded-md transition-colors cursor-pointer"
                            title="Sumar 5 piezas"
                          >
                            +5
                          </button>

                          {/* Botón rápido +10 */}
                          <button
                            type="button"
                            onClick={() => handleUpdateQty(art, art.cartQty + 10)}
                            className="px-1.5 py-1 text-[10px] font-bold font-mono bg-indigo-50 hover:bg-indigo-100 text-indigo-700 rounded-md transition-colors cursor-pointer"
                            title="Sumar 10 piezas"
                          >
                            +10
                          </button>

                          {art.inCart && (
                            <button
                              type="button"
                              onClick={() => handleUpdateQty(art, 0)}
                              className="p-1 text-slate-400 hover:text-rose-600 rounded-lg ml-0.5 cursor-pointer"
                              title="Quitar de la orden"
                            >
                              <Trash2 size={13} />
                            </button>
                          )}
                        </div>
                      </td>

                      {/* Subtotal del Artículo */}
                      <td className="py-3 pr-2 text-right align-top font-mono font-black">
                        {art.cartQty > 0 ? (
                          <span className="text-blue-700">
                            ${(art.cartQty * art.unitCost).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </span>
                        ) : (
                          <span className="text-slate-300">-</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-slate-400 text-xs">
                    No se encontraron artículos con los filtros seleccionados.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Footer del Modal con Resumen de la Orden */}
        <div className="p-4 px-6 border-t border-slate-200 bg-slate-50 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-4 text-xs font-mono">
            <div>
              <span className="text-slate-400 block text-[10px] uppercase font-sans font-bold">Artículos en Orden:</span>
              <strong className="text-slate-800 text-sm">{providerCartItems.length} SKUs</strong>
            </div>
            <div className="border-l border-slate-200 pl-4">
              <span className="text-slate-400 block text-[10px] uppercase font-sans font-bold">Total Piezas:</span>
              <strong className="text-slate-800 text-sm">{currentTotalPieces.toLocaleString()} pzas</strong>
            </div>
            <div className="border-l border-slate-200 pl-4">
              <span className="text-slate-400 block text-[10px] uppercase font-sans font-bold">Total Acumulado:</span>
              <strong className="text-blue-700 text-base font-black">
                ${currentTotalMoney.toLocaleString(undefined, { minimumFractionDigits: 2 })} MXN
              </strong>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="px-6 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold shadow-md hover:shadow-lg transition-all cursor-pointer flex items-center gap-2"
            >
              <span>Aplicar y Ver Orden</span>
              <ArrowRight size={14} />
            </button>
          </div>
        </div>

      </div>
    </div>
  );
};
