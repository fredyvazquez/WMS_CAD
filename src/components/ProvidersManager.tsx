import React, { useState, useMemo } from 'react';
import { useAnalyzerStore } from '../store/useAnalyzerStore';
import type { ProviderClauses } from '../types';
import { 
  Building2, Search, Sliders, DollarSign, Package, Clock, 
  Truck, Save, X, RefreshCw, CheckCircle2, 
  Boxes, Calendar, LayoutGrid, List, FileSpreadsheet
} from 'lucide-react';
import { RequisitionsUploaderModal } from './RequisitionsUploaderModal';

export const ProvidersManager: React.FC = () => {
  const providers = useAnalyzerStore(state => state.providers);
  const updateProviderClauses = useAnalyzerStore(state => state.updateProviderClauses);
  const recalculateProviderMetrics = useAnalyzerStore(state => state.recalculateProviderMetrics);

  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<'ALL' | 'WITH_KARDEX' | 'HIGH_VARIANCE'>('ALL');
  const [viewMode, setViewMode] = useState<'CARDS' | 'COMPACT'>('CARDS');
  const [selectedProvider, setSelectedProvider] = useState<ProviderClauses | null>(null);
  const [editForm, setEditForm] = useState<Partial<ProviderClauses>>({});
  const [isRecalculating, setIsRecalculating] = useState(false);
  const [recalcNotice, setRecalcNotice] = useState<string | null>(null);
  const [isReqModalOpen, setIsReqModalOpen] = useState(false);

  // KPIs globales
  const stats = useMemo(() => {
    const total = providers.length;
    const withKardex = providers.filter(p => (p.ordersAnalyzedCount || 0) > 0);
    const totalDeliveries = withKardex.reduce((sum, p) => sum + (p.ordersAnalyzedCount || 0), 0);
    const avgLeadTime = total > 0 ? (providers.reduce((sum, p) => sum + (p.leadTimeDays || 7), 0) / total).toFixed(1) : '7.0';
    const avgMinOrder = total > 0 ? Math.round(providers.reduce((sum, p) => sum + (p.minOrderAmount || 5000), 0) / total) : 5000;
    const avgMinPieces = total > 0 ? Math.round(providers.reduce((sum, p) => sum + (p.minUnits || 10), 0) / total) : 10;
    return {
      total,
      withKardexCount: withKardex.length,
      totalDeliveries,
      avgLeadTime,
      avgMinOrder,
      avgMinPieces
    };
  }, [providers]);

  // Filtro de proveedores
  const filteredProviders = useMemo(() => {
    let list = providers;

    if (filterMode === 'WITH_KARDEX') {
      list = list.filter(p => (p.ordersAnalyzedCount || 0) > 0);
    } else if (filterMode === 'HIGH_VARIANCE') {
      list = list.filter(p => (p.leadTimeVarianceDays || 0) >= 15);
    }

    const q = search.toLowerCase().trim();
    if (!q) return list;
    return list.filter(p => 
      p.providerId.toLowerCase().includes(q) || 
      p.name.toLowerCase().includes(q) ||
      (p.legalName && p.legalName.toLowerCase().includes(q))
    );
  }, [providers, search, filterMode]);

  const handleOpenEdit = (p: ProviderClauses) => {
    setSelectedProvider(p);
    setEditForm({
      minOrderAmount: p.minOrderAmount || 5000,
      avgOrderAmount: p.avgOrderAmount || (p.minOrderAmount || 5000) * 2,
      maxOrderAmount: p.maxOrderAmount || (p.minOrderAmount || 5000) * 5,
      minUnits: p.minUnits || 1,
      avgUnits: p.avgUnits || Math.round((p.minUnits || 1) * 3),
      maxUnits: p.maxUnits || Math.round((p.minUnits || 1) * 10),
      leadTimeDays: p.leadTimeDays || 7,
      leadTimeMinDays: p.leadTimeMinDays || Math.max(1, Math.round((p.leadTimeDays || 7) * 0.5)),
      leadTimeMaxDays: p.leadTimeMaxDays || Math.round((p.leadTimeDays || 7) * 2),
      leadTimeVarianceDays: p.leadTimeVarianceDays || Math.max(1, (p.leadTimeMaxDays || 14) - (p.leadTimeMinDays || 1)),
      freeShippingAmount: p.freeShippingAmount || 15000,
      packMultiple: p.packMultiple || 1,
      creditDays: p.creditDays || 30,
      orderFrequencyDays: p.orderFrequencyDays || 15,
      allowedOrderDays: p.allowedOrderDays || [1, 3],
      notes: p.notes || ''
    });
  };

  const handleSaveClauses = () => {
    if (!selectedProvider) return;
    const minLt = editForm.leadTimeMinDays ?? selectedProvider.leadTimeMinDays ?? 1;
    const maxLt = editForm.leadTimeMaxDays ?? selectedProvider.leadTimeMaxDays ?? 14;
    const variance = Math.max(0, maxLt - minLt);
    updateProviderClauses(selectedProvider.providerId, {
      ...editForm,
      leadTimeVarianceDays: variance
    });
    setSelectedProvider(null);
  };

  const handleRecalculate = () => {
    setIsRecalculating(true);
    setRecalcNotice(null);
    try {
      recalculateProviderMetrics();
      setRecalcNotice('✅ Métricas de Lead Time, MOQ y MOV recalculadas correctamente.');
    } catch (err: any) {
      setRecalcNotice(`⚠️ Error recalculando: ${err?.message || err}`);
    } finally {
      setIsRecalculating(false);
      setTimeout(() => setRecalcNotice(null), 4000);
    }
  };

  const toggleDay = (day: number) => {
    const current = editForm.allowedOrderDays || [];
    if (current.includes(day)) {
      setEditForm({ ...editForm, allowedOrderDays: current.filter(d => d !== day) });
    } else {
      setEditForm({ ...editForm, allowedOrderDays: [...current, day].sort() });
    }
  };

  const DAY_LABELS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

  return (
    <div className="flex-1 flex flex-col h-full bg-slate-50 p-4 md:p-6 overflow-y-auto">
      {/* Header */}
      <div className="mb-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <div className="p-2.5 bg-blue-600 text-white rounded-2xl shadow-sm">
              <Building2 size={24} />
            </div>
            <div>
              <h1 className="text-2xl font-black text-slate-800 tracking-tight">
                Ingeniería de Proveedores, Lead Times y Restricciones
              </h1>
              <p className="text-xs md:text-sm text-slate-500">
                Cálculo estadístico de tiempos de entrega reales (mín, promedio, máx y variación), montos de pedido (MOV) y piezas mínimas (MOQ) derivados de compras y Kardex.
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={() => setIsReqModalOpen(true)}
            className="px-3.5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold flex items-center gap-2 shadow-xs transition-all cursor-pointer"
            title="Sube y analiza requisiciones de compra para calibrar tiempos de entrega y montos mínimos reales"
          >
            <FileSpreadsheet size={15} />
            Analizar Requisiciones (.xlsx)
          </button>

          <button
            onClick={handleRecalculate}
            disabled={isRecalculating}
            className="px-3.5 py-2.5 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-bold flex items-center gap-2 shadow-2xs transition-all cursor-pointer disabled:opacity-50"
            title="Recalcula las métricas en tiempo real a partir de las entradas registradas"
          >
            <RefreshCw size={15} className={isRecalculating ? 'animate-spin text-blue-600' : 'text-slate-500'} />
            Recalcular desde Kardex
          </button>
        </div>
      </div>

      <RequisitionsUploaderModal
        isOpen={isReqModalOpen}
        onClose={() => setIsReqModalOpen(false)}
        onSuccess={(count) => {
          setRecalcNotice(`✅ Se cargaron ${count} requisiciones de compra y se actualizaron las métricas operativas.`);
        }}
      />

      {recalcNotice && (
        <div className="mb-4 px-4 py-2.5 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold rounded-xl flex items-center gap-2 shadow-2xs">
          <CheckCircle2 size={16} />
          {recalcNotice}
        </div>
      )}

      {/* Tarjetas de Estadísticas Globales */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-6">
        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-2xs">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 block mb-1">Proveedores</span>
          <span className="text-xl md:text-2xl font-black text-slate-800">{stats.total}</span>
          <span className="text-[11px] text-slate-500 block mt-0.5">Catálogo maestro</span>
        </div>

        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-2xs">
          <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-600 block mb-1">Con Kardex Real</span>
          <span className="text-xl md:text-2xl font-black text-emerald-700">{stats.withKardexCount}</span>
          <span className="text-[11px] text-slate-500 block mt-0.5">{stats.totalDeliveries.toLocaleString()} entregas analizadas</span>
        </div>

        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-2xs">
          <span className="text-[11px] font-bold uppercase tracking-wider text-blue-600 block mb-1">Lead Time Promedio</span>
          <span className="text-xl md:text-2xl font-black text-blue-700">{stats.avgLeadTime}d</span>
          <span className="text-[11px] text-slate-500 block mt-0.5">Ciclo de reabastecimiento</span>
        </div>

        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-2xs">
          <span className="text-[11px] font-bold uppercase tracking-wider text-purple-600 block mb-1">Pedido Mínimo ($)</span>
          <span className="text-xl md:text-2xl font-black text-purple-700">${stats.avgMinOrder.toLocaleString()}</span>
          <span className="text-[11px] text-slate-500 block mt-0.5">MOV promedio</span>
        </div>

        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-2xs col-span-2 md:col-span-1">
          <span className="text-[11px] font-bold uppercase tracking-wider text-amber-600 block mb-1">Piezas Mínimas</span>
          <span className="text-xl md:text-2xl font-black text-amber-700">{stats.avgMinPieces} pzas</span>
          <span className="text-[11px] text-slate-500 block mt-0.5">MOQ promedio</span>
        </div>
      </div>

      {/* Controles de Búsqueda y Pestañas */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 mb-6">
        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 bg-slate-200/70 p-1 rounded-xl">
            <button
              onClick={() => setFilterMode('ALL')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                filterMode === 'ALL' ? 'bg-white text-slate-800 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Todos ({providers.length})
            </button>
            <button
              onClick={() => setFilterMode('WITH_KARDEX')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                filterMode === 'WITH_KARDEX' ? 'bg-emerald-600 text-white shadow-2xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Con Historial Kardex ({stats.withKardexCount})
            </button>
            <button
              onClick={() => setFilterMode('HIGH_VARIANCE')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                filterMode === 'HIGH_VARIANCE' ? 'bg-amber-600 text-white shadow-2xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Alta Variabilidad (&gt;15d)
            </button>
          </div>

          {/* Toggle Vista Tarjetas vs Compacta / Minimizada */}
          <div className="flex items-center gap-1 bg-slate-200/70 p-1 rounded-xl">
            <button
              onClick={() => setViewMode('CARDS')}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                viewMode === 'CARDS' ? 'bg-white text-slate-800 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
              }`}
              title="Vista de Tarjetas Detalladas"
            >
              <LayoutGrid size={14} /> <span className="hidden sm:inline">Detallado</span>
            </button>
            <button
              onClick={() => setViewMode('COMPACT')}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                viewMode === 'COMPACT' ? 'bg-white text-slate-800 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
              }`}
              title="Vista Minimizada / Compacta"
            >
              <List size={14} /> <span className="hidden sm:inline">Minimizado</span>
            </button>
          </div>
        </div>

        <div className="relative w-full sm:w-80">
          <Search className="absolute left-3 top-3 text-slate-400" size={17} />
          <input
            type="text"
            placeholder="Buscar proveedor o código..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-9 pr-4 py-2 bg-white border border-slate-300 rounded-xl text-xs md:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 shadow-2xs"
          />
        </div>
      </div>

      {/* Renderizado de Proveedores: Modo Compacto o Tarjetas */}
      {viewMode === 'COMPACT' ? (
        <div className="bg-white border border-slate-200 rounded-2xl shadow-2xs overflow-hidden mb-20">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-slate-50 text-slate-500 font-bold uppercase tracking-wider border-b border-slate-200">
                  <th className="py-3 px-4">Proveedor</th>
                  <th className="py-3 px-3 text-center">Lead Time</th>
                  <th className="py-3 px-3 text-center">Variación</th>
                  <th className="py-3 px-3 text-right">Monto Mín (MOV)</th>
                  <th className="py-3 px-3 text-right">Piezas Mín (MOQ)</th>
                  <th className="py-3 px-3 text-center">Artículos</th>
                  <th className="py-3 px-3 text-right">Flete Gratis</th>
                  <th className="py-3 px-4 text-center">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium">
                {filteredProviders.map(p => {
                  const itemCount = p.itemCount || 0;
                  const ordersCount = p.ordersAnalyzedCount || 0;
                  const hasRealKardex = ordersCount > 0;
                  
                  const leadTimeAvg = p.leadTimeDays || 7;
                  const leadTimeMin = p.leadTimeMinDays || Math.max(1, Math.round(leadTimeAvg * 0.5));
                  const leadTimeMax = p.leadTimeMaxDays || Math.round(leadTimeAvg * 1.8);
                  const leadTimeVar = p.leadTimeVarianceDays !== undefined ? p.leadTimeVarianceDays : Math.max(0, leadTimeMax - leadTimeMin);
                  
                  const minAmount = p.minOrderAmount || 5000;
                  const minUnits = p.minUnits || 1;
                  const freeShip = p.freeShippingAmount || 15000;
                  const isHighVariance = leadTimeVar >= 15;

                  return (
                    <tr key={p.providerId} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2">
                          <span className="px-2 py-0.5 bg-blue-50 text-blue-700 font-mono font-bold text-xs rounded border border-blue-200">
                            {p.providerId}
                          </span>
                          <span className="font-bold text-slate-800 truncate max-w-xs" title={p.name}>
                            {p.name || `Proveedor ${p.providerId}`}
                          </span>
                          {hasRealKardex && (
                            <span className="px-1.5 py-0.5 bg-emerald-50 text-emerald-700 font-bold text-[10px] rounded border border-emerald-200 shrink-0">
                              {ordersCount} ent.
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-center font-mono">
                        <span className="font-bold text-blue-700">{leadTimeAvg}d</span>
                        <span className="text-[10px] text-slate-400 block">({leadTimeMin}-{leadTimeMax}d)</span>
                      </td>
                      <td className="py-3 px-3 text-center font-mono">
                        <span className={`font-bold ${isHighVariance ? 'text-amber-600' : 'text-slate-600'}`}>
                          ±{leadTimeVar}d
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right font-mono font-bold text-slate-800">
                        ${minAmount.toLocaleString()}
                      </td>
                      <td className="py-3 px-3 text-right font-mono font-bold text-slate-800">
                        {minUnits.toLocaleString()} pzas
                      </td>
                      <td className="py-3 px-3 text-center font-mono text-slate-500">
                        {itemCount.toLocaleString()}
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-slate-600">
                        ${freeShip.toLocaleString()}
                      </td>
                      <td className="py-3 px-4 text-center">
                        <button
                          onClick={() => handleOpenEdit(p)}
                          className="px-2.5 py-1 bg-slate-100 hover:bg-blue-50 hover:text-blue-600 text-slate-700 rounded-lg text-xs font-bold transition-colors cursor-pointer"
                        >
                          Configurar
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        /* Grid de Proveedores Detallado */
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 pb-20">
          {filteredProviders.map(p => {
          const itemCount = p.itemCount || 0;
          const ordersCount = p.ordersAnalyzedCount || 0;
          const hasRealKardex = ordersCount > 0;
          
          // Lead Time
          const leadTimeAvg = p.leadTimeDays || 7;
          const leadTimeMin = p.leadTimeMinDays || Math.max(1, Math.round(leadTimeAvg * 0.5));
          const leadTimeMax = p.leadTimeMaxDays || Math.round(leadTimeAvg * 1.8);
          const leadTimeVar = p.leadTimeVarianceDays !== undefined ? p.leadTimeVarianceDays : Math.max(0, leadTimeMax - leadTimeMin);
          
          // Montos (MOV)
          const minAmount = p.minOrderAmount || 5000;
          const avgAmount = p.avgOrderAmount || (minAmount * 2);
          const maxAmount = p.maxOrderAmount || (minAmount * 6);

          // Unidades (MOQ)
          const minUnits = p.minUnits || 1;
          const avgUnits = p.avgUnits || Math.round(minUnits * 2.5);
          const maxUnits = p.maxUnits || (minUnits * 10);

          const freeShip = p.freeShippingAmount || 15000;
          const isHighVariance = leadTimeVar >= 15;

          return (
            <div 
              key={p.providerId}
              className="bg-white border border-slate-200/90 rounded-2xl p-5 shadow-2xs hover:shadow-md transition-shadow flex flex-col justify-between"
            >
              <div>
                {/* Cabecera de la Tarjeta */}
                <div className="flex items-start justify-between gap-2 mb-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="px-2.5 py-0.5 bg-blue-50 text-blue-700 font-mono font-black text-xs rounded-lg border border-blue-200">
                        {p.providerId}
                      </span>
                      {hasRealKardex ? (
                        <span className="px-2 py-0.5 bg-emerald-50 text-emerald-700 font-bold text-[10px] rounded-md border border-emerald-200 flex items-center gap-1">
                          <CheckCircle2 size={11} /> {ordersCount} entregas analizadas
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 bg-slate-100 text-slate-500 font-medium text-[10px] rounded-md">
                          Base estimada
                        </span>
                      )}
                    </div>

                    <h3 className="font-black text-slate-800 text-base mt-1.5 truncate" title={p.name}>
                      {p.name || `Proveedor ${p.providerId}`}
                    </h3>
                    {p.legalName && p.legalName !== p.name && (
                      <p className="text-[11px] text-slate-400 truncate mt-0.5" title={p.legalName}>
                        {p.legalName}
                      </p>
                    )}
                  </div>

                  <button
                    onClick={() => handleOpenEdit(p)}
                    className="p-2 hover:bg-slate-100 text-slate-500 hover:text-slate-800 rounded-xl transition-colors cursor-pointer shrink-0"
                    title="Configurar y ajustar cláusulas"
                  >
                    <Sliders size={18} />
                  </button>
                </div>

                {/* Sección 1: LEAD TIME (Tiempo de Entrega & Variaciones) */}
                <div className="bg-slate-50 border border-slate-200/60 rounded-xl p-3 my-2.5">
                  <div className="flex items-center justify-between text-xs mb-1.5">
                    <span className="font-bold text-slate-700 flex items-center gap-1">
                      <Clock size={13} className="text-blue-600" /> Tiempo de Entrega (Lead Time)
                    </span>
                    <span className="font-black text-blue-700 text-sm">
                      {leadTimeAvg} {leadTimeAvg === 1 ? 'día' : 'días'}
                    </span>
                  </div>

                  {/* Rango Min - Max y Variación */}
                  <div className="flex items-center justify-between text-[11px] text-slate-500 bg-white px-2.5 py-1.5 rounded-lg border border-slate-200/50">
                    <div>
                      <span className="text-slate-400">Mínimo:</span> <strong className="text-emerald-700 font-mono">{leadTimeMin}d</strong>
                    </div>
                    <div className="text-center">
                      <span className="text-slate-400">Máximo:</span> <strong className="text-amber-700 font-mono">{leadTimeMax}d</strong>
                    </div>
                    <div>
                      <span className="text-slate-400">Variación:</span>{' '}
                      <strong className={`font-mono ${isHighVariance ? 'text-amber-600' : 'text-slate-700'}`}>
                        ±{leadTimeVar}d
                      </strong>
                    </div>
                  </div>

                  {/* Barra gráfica de dispersión */}
                  <div className="mt-2 w-full bg-slate-200/70 h-1.5 rounded-full overflow-hidden flex">
                    <div 
                      className={`h-full ${isHighVariance ? 'bg-amber-500' : 'bg-blue-600'}`}
                      style={{ width: `${Math.min(100, Math.max(10, (leadTimeAvg / (leadTimeMax || 1)) * 100))}%` }}
                    />
                  </div>
                </div>

                {/* Sección 2: MONTOS Y PIEZAS (MOV & MOQ) */}
                <div className="grid grid-cols-2 gap-2 my-2.5 text-xs">
                  {/* MOV: Monto de Pedido */}
                  <div className="bg-slate-50/80 border border-slate-200/60 rounded-xl p-2.5">
                    <div className="flex items-center gap-1 text-slate-500 mb-1">
                      <DollarSign size={13} className="text-emerald-600" />
                      <span className="font-bold text-[11px]">Monto Mínimo (MOV)</span>
                    </div>
                    <div className="font-black text-slate-800 text-sm">
                      ${minAmount.toLocaleString()} <span className="text-[10px] font-normal text-slate-400">MXN</span>
                    </div>
                    <div className="text-[10px] text-slate-500 mt-1 flex flex-col gap-0.5">
                      <span>Prom: <strong className="font-mono">${avgAmount.toLocaleString()}</strong></span>
                      <span>Máx: <strong className="font-mono text-slate-400">${maxAmount.toLocaleString()}</strong></span>
                    </div>
                  </div>

                  {/* MOQ: Piezas de Pedido */}
                  <div className="bg-slate-50/80 border border-slate-200/60 rounded-xl p-2.5">
                    <div className="flex items-center gap-1 text-slate-500 mb-1">
                      <Boxes size={13} className="text-purple-600" />
                      <span className="font-bold text-[11px]">Piezas Mínimas (MOQ)</span>
                    </div>
                    <div className="font-black text-slate-800 text-sm">
                      {minUnits.toLocaleString()} <span className="text-[10px] font-normal text-slate-400">pzas</span>
                    </div>
                    <div className="text-[10px] text-slate-500 mt-1 flex flex-col gap-0.5">
                      <span>Prom: <strong className="font-mono">{avgUnits.toLocaleString()} pzas</strong></span>
                      <span>Máx: <strong className="font-mono text-slate-400">{maxUnits.toLocaleString()} pzas</strong></span>
                    </div>
                  </div>
                </div>

                {/* Datos adicionales */}
                <div className="grid grid-cols-2 gap-2 text-xs py-2 border-t border-slate-100 my-2">
                  <div className="flex items-center gap-1.5 text-slate-600">
                    <Package size={13} className="text-slate-400" />
                    <span>{itemCount.toLocaleString()} artículos</span>
                  </div>
                  <div className="flex items-center gap-1.5 text-slate-600">
                    <Truck size={13} className="text-blue-500" />
                    <span>Flete: ${freeShip.toLocaleString()}</span>
                  </div>
                </div>

                {p.lastEntryDate && (
                  <div className="flex items-center gap-1 text-[11px] text-slate-400 font-mono">
                    <Calendar size={11} /> Última entrega: {p.lastEntryDate}
                  </div>
                )}
              </div>

              {/* Footer de la tarjeta */}
              <div className="mt-3 pt-3 flex items-center justify-between border-t border-slate-100 text-xs">
                <div className="flex items-center gap-1 text-slate-400 text-[11px] font-mono">
                  <span>Días pedido: </span>
                  {(p.allowedOrderDays || [1, 3]).map(d => DAY_LABELS[d]).join(', ')}
                </div>
                <button
                  onClick={() => handleOpenEdit(p)}
                  className="text-blue-600 font-bold hover:text-blue-700 cursor-pointer text-xs"
                >
                  Configurar
                </button>
              </div>
            </div>
          );
        })}
      </div>
    )}

      {/* Modal de Configuración y Ajuste de Cláusulas */}
      {selectedProvider && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-3xl shadow-2xl max-w-xl w-full p-6 border border-slate-200 overflow-y-auto max-h-[90vh]">
            <div className="flex items-center justify-between mb-4 pb-3 border-b border-slate-100">
              <div>
                <span className="px-2.5 py-0.5 bg-blue-100 text-blue-800 font-mono text-xs font-black rounded-lg">
                  {selectedProvider.providerId}
                </span>
                <h2 className="text-lg font-black text-slate-800 mt-1">
                  Parámetros de Compra: {selectedProvider.name}
                </h2>
                {selectedProvider.ordersAnalyzedCount && selectedProvider.ordersAnalyzedCount > 0 ? (
                  <p className="text-xs text-emerald-600 font-bold mt-0.5">
                    Basado en {selectedProvider.ordersAnalyzedCount} entregas registradas en Kardex
                  </p>
                ) : null}
              </div>
              <button 
                onClick={() => setSelectedProvider(null)}
                className="p-2 text-slate-400 hover:text-slate-600 rounded-xl cursor-pointer"
              >
                <X size={20} />
              </button>
            </div>

            <div className="space-y-4 text-xs md:text-sm">
              {/* Sección Lead Time */}
              <div className="bg-slate-50 p-3.5 rounded-2xl border border-slate-200/80 space-y-3">
                <h3 className="font-bold text-slate-800 text-xs flex items-center gap-1.5 uppercase tracking-wide">
                  <Clock size={14} className="text-blue-600" /> Tiempos de Entrega (Lead Time en días)
                </h3>
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      Promedio (días)
                    </label>
                    <input
                      type="number"
                      value={editForm.leadTimeDays || ''}
                      onChange={(e) => setEditForm({ ...editForm, leadTimeDays: Number(e.target.value) })}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl font-mono text-xs font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      Mínimo (días)
                    </label>
                    <input
                      type="number"
                      value={editForm.leadTimeMinDays || ''}
                      onChange={(e) => setEditForm({ ...editForm, leadTimeMinDays: Number(e.target.value) })}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      Máximo (días)
                    </label>
                    <input
                      type="number"
                      value={editForm.leadTimeMaxDays || ''}
                      onChange={(e) => setEditForm({ ...editForm, leadTimeMaxDays: Number(e.target.value) })}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl font-mono text-xs"
                    />
                  </div>
                </div>
                <p className="text-[10px] text-slate-500 italic">
                  Variación calculada: ±{Math.max(0, (editForm.leadTimeMaxDays || 14) - (editForm.leadTimeMinDays || 1))} días de desviación observada.
                </p>
              </div>

              {/* Sección Monto de Pedido (MOV) */}
              <div className="bg-slate-50 p-3.5 rounded-2xl border border-slate-200/80 space-y-3">
                <h3 className="font-bold text-slate-800 text-xs flex items-center gap-1.5 uppercase tracking-wide">
                  <DollarSign size={14} className="text-emerald-600" /> Monto de Pedido (MOV - $ MXN)
                </h3>
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      Monto Mínimo ($)
                    </label>
                    <input
                      type="number"
                      value={editForm.minOrderAmount || ''}
                      onChange={(e) => setEditForm({ ...editForm, minOrderAmount: Number(e.target.value) })}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl font-mono text-xs font-bold text-emerald-700"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      Promedio ($)
                    </label>
                    <input
                      type="number"
                      value={editForm.avgOrderAmount || ''}
                      onChange={(e) => setEditForm({ ...editForm, avgOrderAmount: Number(e.target.value) })}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl font-mono text-xs text-slate-600"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      Máximo ($)
                    </label>
                    <input
                      type="number"
                      value={editForm.maxOrderAmount || ''}
                      onChange={(e) => setEditForm({ ...editForm, maxOrderAmount: Number(e.target.value) })}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl font-mono text-xs text-slate-400"
                    />
                  </div>
                </div>
              </div>

              {/* Sección Piezas por Pedido (MOQ) */}
              <div className="bg-slate-50 p-3.5 rounded-2xl border border-slate-200/80 space-y-3">
                <h3 className="font-bold text-slate-800 text-xs flex items-center gap-1.5 uppercase tracking-wide">
                  <Boxes size={14} className="text-purple-600" /> Piezas por Pedido (MOQ - Unidades)
                </h3>
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      Piezas Mínimas
                    </label>
                    <input
                      type="number"
                      value={editForm.minUnits || ''}
                      onChange={(e) => setEditForm({ ...editForm, minUnits: Number(e.target.value) })}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl font-mono text-xs font-bold text-purple-700"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      Piezas Promedio
                    </label>
                    <input
                      type="number"
                      value={editForm.avgUnits || ''}
                      onChange={(e) => setEditForm({ ...editForm, avgUnits: Number(e.target.value) })}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl font-mono text-xs text-slate-600"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      Piezas Máximas
                    </label>
                    <input
                      type="number"
                      value={editForm.maxUnits || ''}
                      onChange={(e) => setEditForm({ ...editForm, maxUnits: Number(e.target.value) })}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl font-mono text-xs text-slate-400"
                    />
                  </div>
                </div>
              </div>

              {/* Condiciones comerciales y flete */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Flete Gratis ($ MXN)
                  </label>
                  <input
                    type="number"
                    value={editForm.freeShippingAmount || ''}
                    onChange={(e) => setEditForm({ ...editForm, freeShippingAmount: Number(e.target.value) })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Días de Crédito
                  </label>
                  <input
                    type="number"
                    value={editForm.creditDays || ''}
                    onChange={(e) => setEditForm({ ...editForm, creditDays: Number(e.target.value) })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl font-mono text-xs"
                  />
                </div>
              </div>

              {/* Días permitidos */}
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1.5">
                  Días Permitidos para Generar Pedido
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {[1, 2, 3, 4, 5, 6].map(d => {
                    const active = (editForm.allowedOrderDays || []).includes(d);
                    return (
                      <button
                        key={d}
                        type="button"
                        onClick={() => toggleDay(d)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                          active 
                            ? 'bg-blue-600 text-white shadow-2xs' 
                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                        }`}
                      >
                        {DAY_LABELS[d]}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Notas */}
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Notas y Condiciones Comerciales
                </label>
                <textarea
                  rows={2}
                  value={editForm.notes || ''}
                  onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })}
                  placeholder="Ej. Pedir con 48 hrs de anticipación, flete por fletera Tres Guerras..."
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs"
                />
              </div>
            </div>

            <div className="mt-6 pt-4 border-t border-slate-100 flex items-center justify-end gap-3">
              <button
                onClick={() => setSelectedProvider(null)}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                onClick={handleSaveClauses}
                className="px-5 py-2 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white flex items-center gap-1.5 shadow-xs cursor-pointer"
              >
                <Save size={16} /> Guardar Parámetros
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
