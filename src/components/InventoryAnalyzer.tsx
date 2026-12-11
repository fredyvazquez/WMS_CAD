import React, { useState, useMemo, useEffect } from 'react';
import { AnalyzerTable } from './AnalyzerTable';
import { SuggestedOrdersPanel } from './SuggestedOrdersPanel';
import { ProvidersManager } from './ProvidersManager';
import { WarehouseLocationManager } from './WarehouseLocationManager';
import { DemandForecastPanel } from './DemandForecastPanel';
import { ExcelReportsExporter } from './ExcelReportsExporter';
import { RequisitionsAnalyzer } from './RequisitionsAnalyzer';
import { ConnectedHub360 } from './ConnectedHub360';
import { NegativeInventoryAuditor } from './NegativeInventoryAuditor';
import { 
  Activity, DollarSign, CloudUpload, CloudDownload, 
  Calendar, ShoppingCart, Building2, Warehouse, TrendingUp, 
  FileSpreadsheet, Database, Loader2, Sparkles, Package, Globe,
  ShieldAlert
} from 'lucide-react';
import { useAnalyzerStore } from '../store/useAnalyzerStore';
import { getEffectiveStock } from '../utils/inventoryCalculations';

type AnalyzerTab = 'HUB_360' | 'METRICS' | 'NEGATIVES_AUDIT' | 'CART' | 'PROVIDERS' | 'REQUISITIONS' | 'LOCATIONS' | 'FORECAST' | 'EXPORTS';



export const InventoryAnalyzer: React.FC = () => {
  const records = useAnalyzerStore(state => state.inventoryRecords);
  const providers = useAnalyzerStore(state => state.providers);
  const requisitions = useAnalyzerStore(state => state.requisitions);
  const datasetScope = useAnalyzerStore(state => state.datasetScope);
  const setDatasetScope = useAnalyzerStore(state => state.setDatasetScope);
  const cartItems = useAnalyzerStore(state => state.cartItems);
  const isLoadingKardex = useAnalyzerStore(state => state.isLoadingKardex);
  const loadPreprocessedData = useAnalyzerStore(state => state.loadPreprocessedData);
  const saveAnalyzerToCloud = useAnalyzerStore(state => state.saveAnalyzerToCloud);
  const loadAnalyzerFromCloud = useAnalyzerStore(state => state.loadAnalyzerFromCloud);
  const syncStatus = useAnalyzerStore(state => state.syncStatus);
  const periodDays = useAnalyzerStore(state => state.periodDays);
  const setPeriodDays = useAnalyzerStore(state => state.setPeriodDays);

  const [activeTab, setActiveTab] = useState<AnalyzerTab>('METRICS');

  // Carga automática inicial inmediata al montar el componente según el scope activo
  useEffect(() => {
    const isWarehouse = datasetScope === 'WAREHOUSE';
    const minRecs = isWarehouse ? 3000 : 50000;
    const minProvs = isWarehouse ? 10 : 100;
    if ((records.length < minRecs || providers.length < minProvs) && !isLoadingKardex) {
      loadPreprocessedData(false, datasetScope);
    }
  }, [records.length, providers.length, datasetScope, isLoadingKardex, loadPreprocessedData]);

  const totalOverstockValue = useMemo(() => {
    let sum = 0;
    for (let i = 0; i < records.length; i++) {
      const r = records[i];
      const current = getEffectiveStock(r);
      const overstockQty = Math.max(0, current - (r.maxStock || 0));
      sum += (overstockQty * (r.unitCost || 0));
    }
    return sum;
  }, [records]);

  const criticalCount = useMemo(() => {
    let count = 0;
    for (let i = 0; i < records.length; i++) {
      const r = records[i];
      const current = getEffectiveStock(r);
      if (current <= (r.reorderPoint || 0) && (r.reorderPoint || 0) > 0) {
        count++;
      }
    }
    return count;
  }, [records]);

  const handlePeriodChange = (days: number) => {
    setPeriodDays(days);
  };

  const isWarehouse = datasetScope === 'WAREHOUSE';

  return (
    <div className="flex-1 flex flex-col h-full bg-slate-50 overflow-hidden">
      {/* Top Header */}
      <div className="bg-white border-b border-slate-200 px-4 md:px-6 py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3 shrink-0">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl md:text-2xl font-black text-slate-800 flex items-center gap-2">
              <Activity className="text-blue-600 shrink-0" size={26} />
              Ingeniería de Inventarios y Kardex
            </h1>
            <span className={`px-2.5 py-0.5 rounded-full text-xs font-black uppercase tracking-wider ${
              isWarehouse 
                ? 'bg-amber-100 text-amber-800 border border-amber-300' 
                : 'bg-indigo-100 text-indigo-800 border border-indigo-300'
            }`}>
              {isWarehouse ? '📦 Almacén Ferretería (Sin Refacciones)' : '🌐 Catálogo Completo (Con Refacciones)'}
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            {records.length > 0 
              ? `${records.length.toLocaleString()} artículos activos | ${providers.length} proveedores | Existencias auditadas al 10/08/2025`
              : 'Base de datos lista para cargar inventario analítico y Kardex multianual.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Selector de Dataset: Almacén Ferretería vs Catálogo Completo */}
          <div className="bg-slate-100 p-1 rounded-xl flex items-center gap-1 border border-slate-200">
            <button
              onClick={() => setDatasetScope('WAREHOUSE')}
              disabled={isLoadingKardex}
              className={`px-3 py-1.5 rounded-lg text-xs font-black flex items-center gap-1.5 transition-all cursor-pointer ${
                isWarehouse
                  ? 'bg-white text-blue-700 shadow-xs border border-blue-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
              title="Cargar los 3,628 artículos de almacén y ferretería descartando refacciones pesadas"
            >
              <Package size={14} className={isWarehouse ? 'text-amber-500' : ''} />
              <span>Almacén Ferretería (3,628)</span>
            </button>

            <button
              onClick={() => setDatasetScope('FULL_CATALOG')}
              disabled={isLoadingKardex}
              className={`px-3 py-1.5 rounded-lg text-xs font-black flex items-center gap-1.5 transition-all cursor-pointer ${
                !isWarehouse
                  ? 'bg-white text-indigo-700 shadow-xs border border-indigo-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
              title="Cargar el catálogo completo de 57,198 artículos incluyendo refacciones y motores"
            >
              <Globe size={14} className={!isWarehouse ? 'text-indigo-600' : ''} />
              <span>Catálogo Completo (57k)</span>
            </button>
          </div>

          {/* Botón Recargar Datos */}
          <button
            onClick={() => loadPreprocessedData(true, datasetScope)}
            disabled={isLoadingKardex}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-2 shadow-xs cursor-pointer transition-all ${
              records.length > 0
                ? 'bg-emerald-50 text-emerald-700 border border-emerald-300 hover:bg-emerald-100'
                : 'bg-blue-600 text-white hover:bg-blue-700 animate-pulse'
            }`}
          >
            {isLoadingKardex ? (
              <Loader2 className="animate-spin" size={15} />
            ) : (
              <Database size={15} />
            )}
            <span>
              {isLoadingKardex 
                ? 'Cargando Datos...' 
                : isWarehouse
                  ? 'Recargar Almacén (13 Proveedores)'
                  : 'Recargar Catálogo (170 Proveedores)'}
            </span>
          </button>

          <button 
            className={`px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
              syncStatus === 'saving' ? 'bg-slate-200 text-slate-500' : 
              syncStatus === 'saved' ? 'bg-emerald-100 text-emerald-700 border border-emerald-300' : 
              'bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 shadow-2xs'
            }`}
            onClick={() => saveAnalyzerToCloud().then(() => {
               if (useAnalyzerStore.getState().syncStatus === 'saved') alert('Guardado en la nube exitoso');
            })}
          >
            <CloudUpload size={15} /> Guardar
          </button>
          
          <button 
            className="px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 shadow-2xs transition-colors cursor-pointer"
            onClick={() => loadAnalyzerFromCloud().then(() => alert('Datos cargados de la nube'))}
          >
            <CloudDownload size={15} /> Cargar
          </button>
        </div>
      </div>

      {/* Tabs Navigation Bar */}
      <div className="bg-white border-b border-slate-200 px-4 md:px-6 flex items-center gap-1 overflow-x-auto shrink-0 shadow-2xs [scrollbar-width:thin] [&::-webkit-scrollbar]:h-1 [&::-webkit-scrollbar-thumb]:bg-slate-300">
        <button
          onClick={() => setActiveTab('HUB_360')}
          className={`py-3 px-3.5 text-xs font-bold border-b-2 flex items-center gap-2 transition-all cursor-pointer whitespace-nowrap ${
            activeTab === 'HUB_360'
              ? 'border-indigo-600 text-indigo-700 bg-indigo-50/60 font-black'
              : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-50'
          }`}
        >
          <Sparkles size={16} className="text-indigo-600" />
          <span>Centro de Mando 360°</span>
          <span className="px-1.5 py-0.2 rounded-full text-[9px] font-black bg-indigo-600 text-white shadow-2xs">
            HUB
          </span>
        </button>

        <button
          onClick={() => setActiveTab('METRICS')}
          className={`py-3 px-3.5 text-xs font-bold border-b-2 flex items-center gap-2 transition-all cursor-pointer whitespace-nowrap ${
            activeTab === 'METRICS'
              ? 'border-blue-600 text-blue-600 bg-blue-50/50'
              : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-50'
          }`}
        >
          <Activity size={16} />
          <span>Métricas y Tabla ABC</span>
        </button>

        <button
          onClick={() => setActiveTab('NEGATIVES_AUDIT')}
          className={`py-3 px-3.5 text-xs font-bold border-b-2 flex items-center gap-2 transition-all cursor-pointer whitespace-nowrap ${
            activeTab === 'NEGATIVES_AUDIT'
              ? 'border-rose-600 text-rose-700 bg-rose-50/60 font-black'
              : 'border-transparent text-slate-600 hover:text-rose-700 hover:bg-rose-50/30'
          }`}
          title="Auditoría de existencias negativas y valles históricos saldados por compras posteriores"
        >
          <ShieldAlert size={16} className={activeTab === 'NEGATIVES_AUDIT' ? 'text-rose-600' : 'text-rose-500'} />
          <span>Valles & Saldos Negativos</span>
          <span className="px-1.5 py-0.5 rounded-full text-[10px] font-black bg-rose-100 text-rose-800 border border-rose-300 font-mono">
            Auditoría
          </span>
        </button>

        <button
          onClick={() => setActiveTab('CART')}
          className={`py-3 px-3.5 text-xs font-bold border-b-2 flex items-center gap-2 transition-all cursor-pointer whitespace-nowrap ${
            activeTab === 'CART'
              ? 'border-blue-600 text-blue-600 bg-blue-50/50'
              : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-50'
          }`}
        >
          <ShoppingCart size={16} />
          <span>Carrito de Compras ({cartItems.length})</span>
          {criticalCount > 0 && (
            <span className="px-1.5 py-0.5 rounded-full text-[10px] font-black bg-amber-500 text-white">
              {criticalCount}
            </span>
          )}
        </button>

        <button
          onClick={() => setActiveTab('PROVIDERS')}
          className={`py-3 px-3.5 text-xs font-bold border-b-2 flex items-center gap-2 transition-all cursor-pointer whitespace-nowrap ${
            activeTab === 'PROVIDERS'
              ? 'border-blue-600 text-blue-600 bg-blue-50/50'
              : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-50'
          }`}
        >
          <Building2 size={16} />
          <span>Proveedores & Lead Times ({providers.length})</span>
        </button>

        <button
          onClick={() => setActiveTab('REQUISITIONS')}
          className={`py-3 px-3.5 text-xs font-bold border-b-2 flex items-center gap-2 transition-all cursor-pointer whitespace-nowrap ${
            activeTab === 'REQUISITIONS'
              ? 'border-indigo-600 text-indigo-600 bg-indigo-50/50'
              : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-50'
          }`}
        >
          <FileSpreadsheet size={16} />
          <span>Requisiciones & Backorders</span>
          {requisitions.length > 0 && (
            <span className="px-1.5 py-0.5 rounded-full text-[10px] font-black bg-indigo-600 text-white font-mono">
              {requisitions.length}
            </span>
          )}
        </button>

        <button
          onClick={() => setActiveTab('LOCATIONS')}
          className={`py-3 px-3.5 text-xs font-bold border-b-2 flex items-center gap-2 transition-all cursor-pointer whitespace-nowrap ${
            activeTab === 'LOCATIONS'
              ? 'border-blue-600 text-blue-600 bg-blue-50/50'
              : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-50'
          }`}
        >
          <Warehouse size={16} />
          <span>Asignar Almacenes & Racks</span>
        </button>

        <button
          onClick={() => setActiveTab('FORECAST')}
          className={`py-3 px-3.5 text-xs font-bold border-b-2 flex items-center gap-2 transition-all cursor-pointer whitespace-nowrap ${
            activeTab === 'FORECAST'
              ? 'border-blue-600 text-blue-600 bg-blue-50/50'
              : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-50'
          }`}
        >
          <TrendingUp size={16} />
          <span>Pronósticos & Temporadas</span>
        </button>

        <button
          onClick={() => setActiveTab('EXPORTS')}
          className={`py-3 px-3.5 text-xs font-bold border-b-2 flex items-center gap-2 transition-all cursor-pointer whitespace-nowrap ${
            activeTab === 'EXPORTS'
              ? 'border-blue-600 text-blue-600 bg-blue-50/50'
              : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-50'
          }`}
        >
          <FileSpreadsheet size={16} />
          <span>Reportes Excel (.xlsx)</span>
        </button>
      </div>

      {/* Main Content Area */}
      <div className="flex-1 min-h-0 overflow-y-auto">
        {activeTab === 'HUB_360' ? (
          <ConnectedHub360 
            onNavigateView={(v) => {
              if (v === 'CART') setActiveTab('CART');
              else if (v === 'REQUISITIONS') setActiveTab('REQUISITIONS');
              else window.dispatchEvent(new CustomEvent('wms:switch-view', { detail: v }));
            }} 
          />
        ) : records.length === 0 ? (
          <div className="p-8 flex flex-col items-center justify-center text-center max-w-lg mx-auto my-12 bg-white rounded-3xl border border-slate-200 shadow-sm">
            <div className={`p-4 rounded-2xl mb-4 transition-all ${isLoadingKardex ? 'bg-blue-100 text-blue-600 animate-pulse' : 'bg-blue-50 text-blue-600'}`}>
              {isLoadingKardex ? <Loader2 className="animate-spin" size={36} /> : <Database size={36} />}
            </div>
            <h2 className="text-xl font-bold text-slate-800">
              {isLoadingKardex 
                ? (isWarehouse ? 'Cargando Almacén y Ferretería...' : 'Cargando Catálogo Completo...') 
                : (isWarehouse ? 'Almacén Ferretería (Sin Refacciones)' : 'Catálogo Completo Kardex')}
            </h2>
            <p className="text-sm text-slate-500 mt-2">
              {isLoadingKardex 
                ? (isWarehouse ? 'Sincronizando 3,628 artículos y 13 proveedores oficiales de almacén...' : 'Sincronizando 57,198 artículos y 170 proveedores...') 
                : (isWarehouse ? '3,628 artículos clasificados por proveedor y auditados con Kardex listos.' : '57,198 artículos con historial multianual y proveedores listos.')}
            </p>
            {isLoadingKardex ? (
              <div className="w-full mt-6 space-y-2">
                <div className="w-full bg-slate-100 h-2 rounded-full overflow-hidden">
                  <div className="bg-blue-600 h-full rounded-full animate-pulse w-3/4"></div>
                </div>
                <p className="text-xs text-blue-600 font-semibold">Procesando existencias y cálculos de rotación...</p>
              </div>
            ) : (
              <button
                onClick={() => loadPreprocessedData(true, datasetScope)}
                className="mt-6 px-6 py-3 bg-blue-600 hover:bg-blue-700 active:scale-95 text-white font-bold rounded-2xl shadow-md flex items-center gap-2 cursor-pointer transition-all"
              >
                <Sparkles size={18} />
                <span>Activar Métricas de Inventario</span>
              </button>
            )}
          </div>
        ) : (
          <>
            {activeTab === 'METRICS' && (
              <div className="p-4 md:p-6 space-y-4 pb-20">
                {/* Overstock Banner */}
                {totalOverstockValue > 0 && (
                  <div className="bg-gradient-to-r from-amber-50 to-orange-50 border border-amber-200 p-4 rounded-2xl shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="bg-amber-100 p-2.5 rounded-full shrink-0">
                        <DollarSign className="text-amber-600" size={22} />
                      </div>
                      <div>
                        <p className="text-sm text-amber-900 font-bold">Valor Total de Sobre-inventario</p>
                        <p className="text-xs text-amber-700">Capital retenido en mercancía que excede el stock máximo calculado para el ciclo.</p>
                      </div>
                    </div>
                    <div className="text-xl sm:text-2xl font-black text-amber-600 font-mono">
                      ${totalOverstockValue.toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2})}
                    </div>
                  </div>
                )}

                {/* Period Presets */}
                <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-2xs flex flex-col lg:flex-row items-start lg:items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Calendar className="text-blue-600 shrink-0" size={18} />
                    <div>
                      <span className="text-xs sm:text-sm font-bold text-slate-800">Período de Análisis de Consumo:</span>
                      <p className="text-[11px] text-slate-500">
                        Ajusta el consumo diario, rotación y ABC sobre Ventas Reales (Facturas), excluyendo Traspasos.
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {[
                      { label: '30 Días', days: 30 },
                      { label: '90 Días', days: 90 },
                      { label: '180 Días', days: 180 },
                      { label: '1 Año', days: 365 },
                      { label: '3 Años', days: 1095 },
                    ].map(p => (
                      <button
                        key={p.days}
                        onClick={() => handlePeriodChange(p.days)}
                        className={`px-3 py-1 text-xs rounded-xl font-bold transition-colors cursor-pointer ${
                          periodDays === p.days 
                            ? 'bg-blue-600 text-white shadow-2xs' 
                            : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                        }`}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Table */}
                <AnalyzerTable />
              </div>
            )}

            {activeTab === 'NEGATIVES_AUDIT' && <NegativeInventoryAuditor />}
            {activeTab === 'CART' && <SuggestedOrdersPanel />}
            {activeTab === 'PROVIDERS' && <ProvidersManager />}
            {activeTab === 'REQUISITIONS' && <RequisitionsAnalyzer />}
            {activeTab === 'LOCATIONS' && <WarehouseLocationManager />}
            {activeTab === 'FORECAST' && <DemandForecastPanel />}
            {activeTab === 'EXPORTS' && <ExcelReportsExporter />}
          </>
        )}
      </div>
    </div>
  );
};
