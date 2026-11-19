import React, { useState, useMemo } from 'react';
import { useAnalyzerStore } from '../store/useAnalyzerStore';
import { useStore } from '../store/useStore';
import { CODE_STATUS_DEFINITIONS } from '../utils/codeStatus';
import { getEffectiveStock } from '../utils/inventoryCalculations';
import { ProviderCatalogOrderModal } from './ProviderCatalogOrderModal';
import { 
  ShoppingCart, AlertCircle, 
  Sparkles, CheckCircle2, Trash2, ArrowUpRight, Clock, Boxes,
  ChevronDown, ChevronRight, ChevronUp, ChevronsDown, ChevronsUp,
  Plus, ShieldAlert, BookOpen
} from 'lucide-react';
import * as XLSX from 'xlsx';

export const SuggestedOrdersPanel: React.FC = () => {
  const records = useAnalyzerStore(state => state.inventoryRecords);
  const masterArticles = useStore(state => state.articles);
  const providers = useAnalyzerStore(state => state.providers);
  const cartItems = useAnalyzerStore(state => state.cartItems);
  const addToCart = useAnalyzerStore(state => state.addToCart);
  const removeFromCart = useAnalyzerStore(state => state.removeFromCart);
  const clearCartProvider = useAnalyzerStore(state => state.clearCartProvider);
  const smartFillProviderOrder = useAnalyzerStore(state => state.smartFillProviderOrder);

  // Estado para controlar qué proveedores están minimizados / colapsados
  const [collapsedProviders, setCollapsedProviders] = useState<Record<string, boolean>>({});

  // Estado para el modal de catálogo completo del proveedor
  const [catalogModalData, setCatalogModalData] = useState<{
    providerId: string;
    providerName: string;
    minAmount: number;
    minUnits: number;
    freeShipAmount: number;
    leadTime: number;
  } | null>(null);

  const toggleCollapse = (providerId: string) => {
    setCollapsedProviders(prev => ({
      ...prev,
      [providerId]: !prev[providerId]
    }));
  };

  const collapseAll = () => {
    const all: Record<string, boolean> = {};
    Object.keys(cartByProvider).forEach(id => {
      all[id] = true;
    });
    setCollapsedProviders(all);
  };

  const expandAll = () => {
    setCollapsedProviders({});
  };

  // Artículos que necesitan orden (excluyendo títulos y estatus no aptos)
  const reorderCandidates = useMemo(() => {
    return records.filter(r => {
      const currentStock = getEffectiveStock(r);
      const rp = r.reorderPoint || 0;
      return currentStock <= rp && rp > 0;
    });
  }, [records]);

  // Agrupar items del carrito por proveedor
  const cartByProvider = useMemo(() => {
    const groups: Record<string, typeof cartItems> = {};
    cartItems.forEach(item => {
      if (!groups[item.provider]) groups[item.provider] = [];
      groups[item.provider].push(item);
    });
    return groups;
  }, [cartItems]);

  const handleAddAllSuggested = (providerId?: string) => {
    const candidates = providerId 
      ? reorderCandidates.filter(c => c.provider === providerId) 
      : reorderCandidates;

    candidates.forEach(c => {
      // Ignorar títulos de listas de precios ('T') o guiones
      if (c.codeStatus === 'T') return;

      const currentStock = getEffectiveStock(c);
      const needed = Math.max(1, (c.maxStock || 0) - currentStock);
      addToCart({
        id: c.id,
        provider: c.provider,
        description: c.description,
        quantityToOrder: needed,
        unitCost: c.unitCost || 0,
        reorderPoint: c.reorderPoint,
        currentStock,
        codeStatus: c.codeStatus,
        abcCategory: c.abcCategory
      });
    });
  };

  // Limpiar artículos descontinuados (@, *, T) o con costo 0 en un proveedor
  const handlePurgeDiscontinued = (providerId: string) => {
    const items = cartByProvider[providerId] || [];
    items.forEach(i => {
      const code = i.codeStatus || records.find(r => r.id === i.id)?.codeStatus;
      if (code === '@' || code === '*' || code === 'T' || (i.unitCost || 0) <= 0) {
        removeFromCart(i.id);
      }
    });
  };

  const handleExportOrder = (providerId: string) => {
    const items = cartByProvider[providerId] || [];
    if (items.length === 0) return;

    const rows = items.map(i => {
      const rec = records.find(r => r.id === i.id);
      const code = i.codeStatus || rec?.codeStatus || '';
      const statusDef = code ? CODE_STATUS_DEFINITIONS[code] : null;

      return {
        'CLAVE': i.id,
        'ESTATUS ERP': code ? `[${code}] ${statusDef?.label || ''}` : 'NORMAL',
        'DESCRIPCION': i.description,
        'CANTIDAD A PEDIR': i.quantityToOrder,
        'COSTO UNITARIO ($)': i.unitCost,
        'SUBTOTAL ($)': i.quantityToOrder * i.unitCost,
        'OBSERVACIONES': statusDef?.observations || ''
      };
    });

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(rows);
    XLSX.utils.book_append_sheet(wb, ws, `Orden_${providerId}`);
    XLSX.writeFile(wb, `Orden_Compra_${providerId}_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  return (
    <div className="flex-1 flex flex-col h-full bg-slate-50 p-4 md:p-6 overflow-y-auto">
      {/* Header */}
      <div className="mb-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-slate-800 flex items-center gap-2">
            <ShoppingCart className="text-blue-600" size={28} />
            Carrito Inteligente de Compras por Proveedor
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Recomendaciones automáticas de reorden, validación de cláusulas mínimas y optimizador para completar fletes o pedidos mínimos.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          {Object.keys(cartByProvider).length > 0 && (
            <>
              <button
                onClick={collapseAll}
                className="px-3.5 py-2.5 bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer"
                title="Minimizar todos los proveedores"
              >
                <ChevronsUp size={15} className="text-slate-500" /> Colapsar Todos
              </button>
              <button
                onClick={expandAll}
                className="px-3.5 py-2.5 bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer"
                title="Expandir todos los proveedores"
              >
                <ChevronsDown size={15} className="text-slate-500" /> Expandir Todos
              </button>
            </>
          )}

          <button
            onClick={() => handleAddAllSuggested()}
            className="px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold flex items-center gap-2 shadow-xs cursor-pointer shrink-0"
          >
            <Sparkles size={16} /> Cargar Todos los Reordenes al Carrito ({reorderCandidates.length})
          </button>
        </div>
      </div>

      {/* Cart Content by Provider */}
      <div className="space-y-6 pb-20">
        {Object.keys(cartByProvider).length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-3xl p-12 text-center text-slate-400">
            <ShoppingCart size={48} className="mx-auto mb-3 opacity-30 text-blue-600" />
            <h3 className="text-base font-bold text-slate-700">El carrito de compras está vacío</h3>
            <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto">
              Hay {reorderCandidates.length} artículos en punto de reorden listos para ser agregados a las órdenes de compra.
            </p>
          </div>
        ) : (
          Object.entries(cartByProvider).map(([providerId, items]) => {
            const prov = providers.find(p => p.providerId === providerId);
            const provName = prov?.name || `Proveedor ${providerId}`;
            const minAmount = prov?.minOrderAmount || 5000;
            const minUnits = prov?.minUnits || 1;
            const freeShip = prov?.freeShippingAmount || 15000;
            const leadTime = prov?.leadTimeDays || 7;
            const leadTimeMin = prov?.leadTimeMinDays || Math.max(1, Math.round(leadTime * 0.5));
            const leadTimeMax = prov?.leadTimeMaxDays || Math.round(leadTime * 1.8);
            const leadTimeVar = prov?.leadTimeVarianceDays ?? (leadTimeMax - leadTimeMin);

            const totalPieces = items.reduce((sum, i) => sum + i.quantityToOrder, 0);
            const totalMoney = items.reduce((sum, i) => sum + (i.quantityToOrder * i.unitCost), 0);

            const meetsMinAmount = totalMoney >= minAmount;
            const meetsMinUnits = totalPieces >= minUnits;
            const meetsFreeShip = totalMoney >= freeShip;

            // Cantidad de artículos del proveedor en catálogo total
            const providerCatalogCount = records.filter(r => r.provider === providerId).length || prov?.itemCount || 0;

            // Detectar si hay artículos con costo cero o estatus de alerta
            const problemItemsCount = items.filter(i => {
              const code = i.codeStatus || records.find(r => r.id === i.id)?.codeStatus;
              return code === '@' || code === '*' || code === 'T' || (i.unitCost || 0) <= 0;
            }).length;

            const isCollapsed = !!collapsedProviders[providerId];

            return (
              <div 
                key={providerId}
                className="bg-white border border-slate-200 rounded-3xl p-6 shadow-2xs space-y-4"
              >
                {/* Provider Header & Clauses Check */}
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-4 border-b border-slate-100">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <button
                        type="button"
                        onClick={() => toggleCollapse(providerId)}
                        className="p-1 -ml-1 text-slate-400 hover:text-blue-600 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
                        title={isCollapsed ? "Expandir artículos" : "Minimizar artículos"}
                      >
                        {isCollapsed ? <ChevronRight size={20} /> : <ChevronDown size={20} />}
                      </button>

                      <span className="px-2.5 py-1 bg-blue-100 text-blue-800 font-mono font-bold text-xs rounded-lg">
                        {providerId}
                      </span>

                      {/* Click en el Nombre del Proveedor abre el Catálogo Completo */}
                      <div 
                        onClick={() => setCatalogModalData({
                          providerId,
                          providerName: provName,
                          minAmount,
                          minUnits,
                          freeShipAmount: freeShip,
                          leadTime
                        })}
                        className="flex items-center gap-1.5 cursor-pointer group"
                        title="Haz clic para abrir el catálogo completo de este proveedor y forzar metas"
                      >
                        <h2 className="text-lg font-bold text-slate-800 group-hover:text-blue-600 group-hover:underline transition-colors select-none truncate">
                          {provName}
                        </h2>
                        <span className="text-[11px] font-sans font-bold text-blue-600 bg-blue-50 px-2 py-0.5 rounded-lg border border-blue-200 group-hover:bg-blue-600 group-hover:text-white transition-all flex items-center gap-1">
                          <BookOpen size={12} /> Catálogo ({providerCatalogCount}) ↗
                        </span>
                      </div>

                      <span className="px-2 py-0.5 bg-slate-100 text-slate-700 font-bold text-xs rounded-md border border-slate-200">
                        {items.length} en pedido
                      </span>

                      <span className="text-xs text-slate-500 flex items-center gap-1 font-mono bg-slate-100 px-2.5 py-0.5 rounded-md">
                        <Clock size={12} className="text-blue-600" /> 
                        LT: {leadTime}d entrega (mín: {leadTimeMin}d - máx: {leadTimeMax}d, ±{leadTimeVar}d)
                      </span>
                    </div>

                    {/* Clauses Badges */}
                    <div className="flex flex-wrap items-center gap-2 mt-2.5">
                      {/* Monto Mínimo MOV */}
                      <span className={`px-2.5 py-1 rounded-lg text-xs font-bold flex items-center gap-1 ${
                        meetsMinAmount 
                          ? 'bg-emerald-100 text-emerald-800 border border-emerald-300' 
                          : 'bg-amber-100 text-amber-800 border border-amber-300'
                      }`}>
                        {meetsMinAmount ? <CheckCircle2 size={13} /> : <AlertCircle size={13} />}
                        Monto Mín (MOV): ${minAmount.toLocaleString()} ({meetsMinAmount ? 'Cumplido' : `Faltan $${(minAmount - totalMoney).toLocaleString(undefined, { minimumFractionDigits: 2 })}`})
                      </span>

                      {/* Piezas Mínimas MOQ */}
                      <span className={`px-2.5 py-1 rounded-lg text-xs font-bold flex items-center gap-1 ${
                        meetsMinUnits 
                          ? 'bg-purple-100 text-purple-800 border border-purple-300' 
                          : 'bg-amber-100 text-amber-800 border border-amber-300'
                      }`}>
                        {meetsMinUnits ? <CheckCircle2 size={13} /> : <Boxes size={13} />}
                        Piezas Mín (MOQ): {minUnits} pzas ({meetsMinUnits ? `${totalPieces} pzas cumplidas` : `Faltan ${minUnits - totalPieces} pzas`})
                      </span>

                      {/* Flete Gratis */}
                      <span className={`px-2.5 py-1 rounded-lg text-xs font-bold flex items-center gap-1 ${
                        meetsFreeShip 
                          ? 'bg-blue-100 text-blue-800 border border-blue-300' 
                          : 'bg-slate-100 text-slate-600'
                      }`}>
                        Flete Gratis: ${freeShip.toLocaleString()} ({meetsFreeShip ? 'Alcanzado' : `Faltan $${Math.max(0, freeShip - totalMoney).toLocaleString(undefined, { minimumFractionDigits: 2 })}`})
                      </span>

                      {/* Alerta de Artículos con Costo $0 o Descontinuados */}
                      {problemItemsCount > 0 && (
                        <span className="px-2.5 py-1 rounded-lg text-xs font-bold bg-rose-50 text-rose-800 border border-rose-300 flex items-center gap-1">
                          <ShieldAlert size={13} className="text-rose-600" />
                          {problemItemsCount} {problemItemsCount === 1 ? 'artículo en alerta' : 'artículos en alerta'} (sin costo o descontinuado)
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex items-center gap-2 shrink-0 flex-wrap">
                    {/* Botón Explorar Catálogo Completo para forzar metas */}
                    <button
                      type="button"
                      onClick={() => setCatalogModalData({
                        providerId,
                        providerName: provName,
                        minAmount,
                        minUnits,
                        freeShipAmount: freeShip,
                        leadTime
                      })}
                      className="px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer"
                      title="Abrir la lista entera del proveedor para agregar artículos y forzar metas"
                    >
                      <Plus size={14} />
                      <span>Catálogo Completo</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => toggleCollapse(providerId)}
                      className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
                      title={isCollapsed ? "Expandir tabla de artículos" : "Minimizar tabla de artículos"}
                    >
                      {isCollapsed ? (
                        <>
                          <ChevronDown size={14} className="text-blue-600" />
                          <span>Expandir ({items.length})</span>
                        </>
                      ) : (
                        <>
                          <ChevronUp size={14} className="text-slate-500" />
                          <span>Minimizar</span>
                        </>
                      )}
                    </button>

                    {problemItemsCount > 0 && (
                      <button
                        onClick={() => handlePurgeDiscontinued(providerId)}
                        className="px-2.5 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl text-xs font-bold flex items-center gap-1 transition-colors cursor-pointer"
                        title="Eliminar de esta orden los artículos con costo $0 o estatus descontinuado (@, *, T)"
                      >
                        <Trash2 size={13} /> Limpiar Alertas
                      </button>
                    )}

                    {(!meetsMinAmount || !meetsMinUnits) && (
                      <button
                        onClick={() => smartFillProviderOrder(providerId)}
                        className="px-3.5 py-2 bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs cursor-pointer"
                        title="Agrega artículos de alta rotación (Clase A o B) con costo válido para alcanzar el monto o piezas mínimas"
                      >
                        <Sparkles size={14} /> Auto-completar Pedido Mínimo
                      </button>
                    )}

                    <button
                      onClick={() => handleExportOrder(providerId)}
                      className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs cursor-pointer"
                    >
                      <ArrowUpRight size={14} /> Exportar Orden
                    </button>

                    <button
                      onClick={() => clearCartProvider(providerId)}
                      className="p-2 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-xl transition-colors cursor-pointer"
                      title="Vaciar proveedor"
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                </div>

                {/* Items Table or Minimized Summary */}
                {isCollapsed ? (
                  <div 
                    onClick={() => toggleCollapse(providerId)}
                    className="bg-slate-50 hover:bg-blue-50/60 border border-slate-200/80 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs transition-all cursor-pointer group"
                  >
                    <div className="flex items-center gap-3 flex-wrap">
                      <span className="font-bold text-slate-700 flex items-center gap-1.5">
                        <Boxes size={15} className="text-blue-600" />
                        {items.length} artículos en la orden
                      </span>
                      <span className="text-slate-300 hidden sm:inline">•</span>
                      <span className="font-mono text-slate-600">
                        Total Piezas: <strong className="text-slate-800">{totalPieces.toLocaleString()}</strong>
                      </span>
                      <span className="text-slate-300 hidden sm:inline">•</span>
                      <span className="font-mono text-slate-600">
                        Total Orden: <strong className="text-blue-700 font-bold text-sm">${totalMoney.toLocaleString(undefined, { minimumFractionDigits: 2 })} MXN</strong>
                      </span>
                    </div>
                    <div className="text-blue-600 font-bold group-hover:underline flex items-center gap-1 shrink-0">
                      Mostrar {items.length} artículos <ChevronDown size={15} />
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs border-collapse">
                        <thead>
                          <tr className="text-slate-400 font-bold uppercase tracking-wider border-b border-slate-100 text-[11px]">
                            <th className="pb-2.5 pl-2">Clave & Estatus</th>
                            <th className="pb-2.5">Descripción & Notas</th>
                            <th className="pb-2.5 text-center">Stock Actual</th>
                            <th className="pb-2.5 text-center">Cant. a Pedir</th>
                            <th className="pb-2.5 text-right">Costo Unit.</th>
                            <th className="pb-2.5 text-right">Subtotal</th>
                            <th className="pb-2.5 w-8"></th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 font-medium">
                          {items.map(item => {
                            const rec = records.find(r => r.id === item.id);
                            const master = masterArticles.find(a => a.id === item.id);
                            const code = item.codeStatus || rec?.codeStatus || master?.codeStatus;
                            const statusDef = code ? CODE_STATUS_DEFINITIONS[code] : null;
                            const isZeroCost = (item.unitCost || 0) <= 0;
                            const isBlocked = code === '@' || code === '*' || code === 'T';

                            return (
                              <tr 
                                key={item.id} 
                                className={`hover:bg-slate-50 transition-colors ${
                                  isBlocked || isZeroCost ? 'bg-amber-50/30' : ''
                                }`}
                              >
                                {/* Clave con Badges de Estatus */}
                                <td className="py-2.5 pl-2 font-mono align-top">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <button
                                      type="button"
                                      onClick={() => useStore.getState().openArticle360(item.id)}
                                      className="font-black text-slate-800 hover:text-blue-600 hover:underline flex items-center gap-1 cursor-pointer text-left"
                                      title="Abrir Ficha Conectada 360°"
                                    >
                                      <span>{item.id}</span>
                                      <span className="text-[9px] font-black bg-blue-100 text-blue-700 px-1 py-0.2 rounded border border-blue-200">
                                        360°
                                      </span>
                                    </button>
                                    {item.abcCategory && (
                                      <span className="px-1 py-0.2 rounded text-[9px] font-black bg-slate-100 text-slate-600">
                                        {item.abcCategory}
                                      </span>
                                    )}
                                  </div>

                                  {/* Badges de Alerta ERP y Costo */}
                                  <div className="mt-1 flex flex-wrap gap-1">
                                    {statusDef && (
                                      <span 
                                        className={`px-1.5 py-0.2 rounded text-[10px] font-bold border ${statusDef.badgeBg} ${statusDef.badgeBorder}`}
                                        title={`${statusDef.label}\nObservaciones: ${statusDef.observations}`}
                                      >
                                        [{code}] {statusDef.label.split(' ')[0]}
                                      </span>
                                    )}

                                    {isZeroCost && (
                                      <span 
                                        className="px-1.5 py-0.2 rounded text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200"
                                        title="Sin costo registrado en catálogo. No suma al total de la orden."
                                      >
                                        ⚠️ $0.00
                                      </span>
                                    )}
                                  </div>
                                </td>

                                {/* Descripción y Observaciones */}
                                <td className="py-2.5 text-slate-600 max-w-sm align-top">
                                  <p className="truncate font-semibold text-slate-800">{item.description}</p>
                                  {statusDef?.observations && (
                                    <p className="text-[10px] text-slate-500 italic mt-0.5 leading-tight" title={statusDef.observations}>
                                      ERP: {statusDef.observations}
                                    </p>
                                  )}
                                </td>

                                {/* Stock Actual */}
                                <td className="py-2.5 text-center font-mono align-top">
                                  <span className={`font-bold ${
                                    (item.currentStock || 0) <= 0 ? 'text-rose-600' : 'text-slate-600'
                                  }`}>
                                    {(item.currentStock || 0)}
                                  </span>
                                </td>

                                {/* Cantidad a Pedir */}
                                <td className="py-2.5 text-center align-top">
                                  <input
                                    type="number"
                                    min={1}
                                    value={item.quantityToOrder}
                                    onChange={(e) => addToCart({ ...item, quantityToOrder: Math.max(1, Number(e.target.value)) })}
                                    className="w-16 text-center py-1 bg-white border border-slate-300 rounded-lg font-mono font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
                                  />
                                </td>

                                {/* Costo Unitario */}
                                <td className="py-2.5 text-right font-mono align-top">
                                  {isZeroCost ? (
                                    <span className="text-rose-500 font-bold">$0.00</span>
                                  ) : (
                                    <span className="text-slate-600 font-semibold">
                                      ${item.unitCost.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                                    </span>
                                  )}
                                </td>

                                {/* Subtotal */}
                                <td className="py-2.5 text-right font-mono font-black align-top">
                                  <span className={isZeroCost ? 'text-slate-300' : 'text-slate-800'}>
                                    ${(item.quantityToOrder * item.unitCost).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                                  </span>
                                </td>

                                {/* Botón Eliminar */}
                                <td className="py-2.5 text-right align-top">
                                  <button
                                    onClick={() => removeFromCart(item.id)}
                                    className="p-1 text-slate-300 hover:text-red-500 cursor-pointer"
                                    title="Quitar este artículo"
                                  >
                                    <Trash2 size={14} />
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    {/* Subtotals Footer */}
                    <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs font-mono font-bold text-slate-700">
                      <div className="flex items-center gap-4">
                        <span>Total Piezas: {totalPieces.toLocaleString()}</span>
                        <button
                          type="button"
                          onClick={() => setCatalogModalData({
                            providerId,
                            providerName: provName,
                            minAmount,
                            minUnits,
                            freeShipAmount: freeShip,
                            leadTime
                          })}
                          className="text-blue-600 hover:underline font-sans font-bold flex items-center gap-1 cursor-pointer"
                        >
                          <Plus size={13} /> Agregar más artículos de {provName}
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleCollapse(providerId)}
                          className="text-slate-400 hover:text-blue-600 font-sans font-semibold flex items-center gap-1 transition-colors cursor-pointer"
                        >
                          <ChevronUp size={14} /> Minimizar lista
                        </button>
                      </div>
                      <span className="text-sm text-blue-600">Total Orden: ${totalMoney.toLocaleString(undefined, { minimumFractionDigits: 2 })} MXN</span>
                    </div>
                  </>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Modal del Catálogo Completo del Proveedor para forzar metas */}
      {catalogModalData && (
        <ProviderCatalogOrderModal
          isOpen={true}
          onClose={() => setCatalogModalData(null)}
          providerId={catalogModalData.providerId}
          providerName={catalogModalData.providerName}
          minAmount={catalogModalData.minAmount}
          minUnits={catalogModalData.minUnits}
          freeShipAmount={catalogModalData.freeShipAmount}
          leadTime={catalogModalData.leadTime}
        />
      )}
    </div>
  );
};
