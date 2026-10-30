import React, { useState, useMemo, useEffect } from 'react';
import { 
  FileSpreadsheet, 
  UploadCloud, 
  Sparkles, 
  Search, 
  Clock, 
  DollarSign, 
  Boxes, 
  CheckCircle2, 
  AlertCircle, 
  Trash2, 
  Download, 
  ChevronDown, 
  ChevronUp, 
  Layers, 
  SlidersHorizontal,
  Check,
  Building2,
  RefreshCw
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { useAnalyzerStore } from '../store/useAnalyzerStore';
import { useStore } from '../store/useStore';
import { 
  computeProviderRequisitionMetrics, 
  generateSampleRequisitions,
  recalibrateAndMatchRequisitions
} from '../utils/requisitionsParser';
import { getCachedKardexTimeline } from '../utils/analyzerDb';
import { RequisitionsUploaderModal } from './RequisitionsUploaderModal';
import type { ProviderRequisitionMetrics } from '../types';

export const RequisitionsAnalyzer: React.FC = () => {
  const openArticle360 = useStore(state => state.openArticle360);
  const { 
    requisitions, 
    setRequisitions, 
    clearRequisitions, 
    providers, 
    applyRequisitionMetricsToProviders 
  } = useAnalyzerStore();

  const [isUploaderOpen, setIsUploaderOpen] = useState(false);
  const [isRecalibrating, setIsRecalibrating] = useState(false);
  const [viewMode, setViewMode] = useState<'PROVIDERS' | 'RECORDS'>('PROVIDERS');
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedSerie, setSelectedSerie] = useState<string>('C'); // Predeterminada Celaya C
  const [selectedProvider, setSelectedProvider] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'DELIVERED' | 'PARTIAL' | 'BACKORDER_PENDING'>('ALL');
  const [collapsedProviders, setCollapsedProviders] = useState<Record<string, boolean>>({});
  const [notification, setNotification] = useState<{ message: string; type: 'success' | 'info' } | null>(null);

  // Mostrar notificación temporal
  const showToast = (message: string, type: 'success' | 'info' = 'success') => {
    setNotification({ message, type });
    setTimeout(() => setNotification(null), 4000);
  };

  // Filtrado de registros
  const filteredRecords = useMemo(() => {
    return requisitions.filter(r => {
      // Filtro de Serie (por defecto 'C' = Celaya)
      if (selectedSerie !== 'ALL' && r.serie !== selectedSerie) {
        return false;
      }
      // Filtro de Proveedor
      if (selectedProvider !== 'ALL' && r.providerId !== selectedProvider) {
        return false;
      }
      // Filtro de Estado
      if (statusFilter !== 'ALL' && r.deliveryStatus !== statusFilter) {
        return false;
      }
      // Búsqueda de texto
      if (searchTerm.trim()) {
        const query = searchTerm.toLowerCase();
        const matchesSku = r.articleId.toLowerCase().includes(query);
        const matchesDesc = (r.description || '').toLowerCase().includes(query);
        const matchesFolio = String(r.folio).toLowerCase().includes(query);
        const matchesProv = (r.providerName || '').toLowerCase().includes(query) || r.providerId.toLowerCase().includes(query);
        if (!matchesSku && !matchesDesc && !matchesFolio && !matchesProv) {
          return false;
        }
      }
      return true;
    });
  }, [requisitions, selectedSerie, selectedProvider, statusFilter, searchTerm]);

  // Métricas agregadas por proveedor
  const providerMetrics: ProviderRequisitionMetrics[] = useMemo(() => {
    return computeProviderRequisitionMetrics(filteredRecords, providers);
  }, [filteredRecords, providers]);

  // Métricas globales de la vista
  const globalStats = useMemo(() => {
    let totalAuthorized = 0;
    let totalReceived = 0;
    let totalBackorder = 0;
    let totalSubtotal = 0;
    let backorderSubtotal = 0;
    const uniqueFolios = new Set<string>();
    const uniqueSkus = new Set<string>();
    const leadTimes: number[] = [];

    filteredRecords.forEach(r => {
      totalAuthorized += r.authorizedQty;
      totalReceived += (r.receivedQty || 0);
      totalBackorder += r.backorderQty;
      totalSubtotal += r.subtotal;
      if (r.backorderQty > 0) {
        backorderSubtotal += (r.backorderQty * r.unitCost);
      }
      uniqueFolios.add(String(r.folio));
      uniqueSkus.add(r.articleId);

      if (r.leadTimeDays !== undefined && r.leadTimeDays >= 0) {
        leadTimes.push(r.leadTimeDays);
      }
    });

    const avgLeadTime = leadTimes.length > 0 
      ? Math.round(leadTimes.reduce((a, b) => a + b, 0) / leadTimes.length) 
      : 0;
    const minLeadTime = leadTimes.length > 0 ? Math.min(...leadTimes) : 0;
    const maxLeadTime = leadTimes.length > 0 ? Math.max(...leadTimes) : 0;

    const fillRate = totalAuthorized > 0 
      ? Number(((totalReceived / totalAuthorized) * 100).toFixed(1)) 
      : 100;

    return {
      foliosCount: uniqueFolios.size,
      skusCount: uniqueSkus.size,
      totalAuthorized,
      totalReceived,
      totalBackorder,
      totalSubtotal,
      backorderSubtotal,
      avgLeadTime,
      minLeadTime,
      maxLeadTime,
      fillRate
    };
  }, [filteredRecords]);

  // Lista de proveedores presentes en los datos
  const availableProviders = useMemo(() => {
    const map = new Map<string, string>();
    requisitions.forEach(r => {
      map.set(r.providerId, r.providerName || `PROVEEDOR ${r.providerId}`);
    });
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [requisitions]);

  // Recalibrar fechas de requisición e impactar con entradas de Kardex
  const handleRecalibrateWithKardex = async (showNotification = true) => {
    if (requisitions.length === 0) return;
    setIsRecalibrating(true);
    try {
      let timeline: Record<string, any[]> | null = await getCachedKardexTimeline();
      if (!timeline || Object.keys(timeline).length === 0) {
        const res = await fetch('/kardex_timeline.json');
        if (res.ok) {
          timeline = await res.json();
        }
      }

      if (!timeline || Object.keys(timeline).length === 0) {
        if (showNotification) showToast('No se encontró el historial de Kardex para cruzar.', 'info');
        return;
      }

      const { updatedRecords, calibratedCount, matchedWithKardexCount } = recalibrateAndMatchRequisitions(
        requisitions,
        timeline,
        true
      );

      setRequisitions(updatedRecords);

      if (showNotification) {
        showToast(`Se recalibraron ${calibratedCount} órdenes con fechas y estatus ERP y se vincularon ${matchedWithKardexCount} recepciones en Kardex con Lead Times reales.`);
      }
    } catch (err: any) {
      console.error('Error recalibrando requisiciones:', err);
      if (showNotification) {
        showToast('Ocurrió un error al recalibrar las requisiciones con Kardex.', 'info');
      }
    } finally {
      setIsRecalibrating(false);
    }
  };

  // Auto-recalibración al montar si se detectan fechas no calibradas (2026-10-29 en folios bajos) o sin lead times
  useEffect(() => {
    if (requisitions.length === 0) return;
    
    // Verificar si hay registros de Serie C que tengan fecha colapsada en 2026-10-29 para folios menores a 310
    const hasUncalibratedDates = requisitions.some(r => {
      const folioNum = parseInt(String(r.folio).replace(/[^0-9]/g, ''), 10);
      return (r.serie || 'C').toUpperCase() === 'C' && folioNum < 310 && (r.date === '2026-10-29' || !r.date);
    });

    const hasNoLeadTimes = requisitions.length > 50 && requisitions.every(r => r.leadTimeDays === undefined);

    if (hasUncalibratedDates || hasNoLeadTimes) {
      handleRecalibrateWithKardex(false);
    }
  }, []);

  // Cargar ejemplo rápido
  const handleLoadSample = () => {
    const samples = generateSampleRequisitions();
    setRequisitions(samples);
    showToast(`Se cargaron ${samples.length} registros de ejemplo de Celaya (Serie C).`);
  };

  // Aplicar todas las métricas calculadas a las cláusulas de proveedores en el WMS
  const handleApplyAllMetrics = () => {
    if (providerMetrics.length === 0) return;
    applyRequisitionMetricsToProviders(providerMetrics);
    showToast(`Se calibraron las cláusulas operativas de ${providerMetrics.length} proveedores con Lead Times y Pedidos Mínimos reales.`);
  };

  // Alternar colapsado de proveedor
  const toggleProviderCollapse = (provId: string) => {
    setCollapsedProviders(prev => ({
      ...prev,
      [provId]: !prev[provId]
    }));
  };

  // Colapsar o expandir todos
  const toggleAllProviders = (collapse: boolean) => {
    const newState: Record<string, boolean> = {};
    providerMetrics.forEach(p => {
      newState[p.providerId] = collapse;
    });
    setCollapsedProviders(newState);
  };

  // Exportar a Excel
  const handleExportToExcel = () => {
    if (filteredRecords.length === 0) return;

    const exportRows = filteredRecords.map(r => ({
      FOLIO: r.folio,
      SERIE: r.serie,
      ESTATUS_ERP: r.erpStatus || (r.deliveryStatus === 'CANCELLED' ? 'Cancelada' : 'Revisada'),
      CLAVE: r.articleId,
      DESCRIPCION: r.description,
      PROVEEDOR: r.providerName || r.providerId,
      AUTORIZADA: r.authorizedQty,
      SURTIDA_KARDEX: r.receivedQty || 0,
      BACKORDER_PROVEEDOR: r.backorderQty,
      BACKORDER_CLIENTE_ERP: r.clientBackorder !== undefined ? r.clientBackorder : r.backorderQty,
      FILL_RATE_PCT: `${Math.min(100, Math.max(0, r.fillRatePercent || 0))}%`,
      COSTO_UNITARIO: r.unitCost,
      SUBTOTAL: r.subtotal,
      TOTAL: r.total,
      FECHA_REQUISICION: r.date,
      FECHA_ARRIBO_KARDEX: r.kardexEntryDate || 'PENDIENTE',
      LEAD_TIME_DIAS: r.leadTimeDays !== undefined ? r.leadTimeDays : 'PENDIENTE',
      ESTADO_ENTREGA: r.deliveryStatus === 'CANCELLED' 
        ? 'CANCELADA EN ERP' 
        : (r.deliveryStatus === 'DELIVERED' 
            ? 'SURTIDO 100%' 
            : (r.deliveryStatus === 'PARTIAL' ? 'PARCIAL' : 'PENDIENTE ARRIBO'))
    }));

    const ws = XLSX.utils.json_to_sheet(exportRows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, `Requisiciones_${selectedSerie}`);
    XLSX.writeFile(wb, `analisis_requisiciones_serie_${selectedSerie}_${new Date().toISOString().split('T')[0]}.xlsx`);
    showToast('Archivo Excel exportado exitosamente.');
  };

  return (
    <div className="space-y-6">
      
      {/* Toast Notification */}
      {notification && (
        <div className="fixed bottom-6 right-6 z-50 bg-slate-900 text-white px-5 py-3 rounded-xl shadow-2xl border border-slate-700 flex items-center gap-3 animate-in fade-in slide-in-from-bottom-4 duration-200">
          <CheckCircle2 size={18} className="text-emerald-400 shrink-0" />
          <span className="text-xs font-medium">{notification.message}</span>
        </div>
      )}

      {/* Modal de Carga de Archivo */}
      <RequisitionsUploaderModal
        isOpen={isUploaderOpen}
        onClose={() => setIsUploaderOpen(false)}
        onSuccess={(count) => {
          showToast(`Se cargaron y analizaron exitosamente ${count} requisiciones.`);
        }}
      />

      {/* Top Banner de Control */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          
          <div className="flex items-center gap-3.5">
            <div className="p-3 bg-indigo-600 text-white rounded-xl shadow-md shadow-indigo-600/20">
              <FileSpreadsheet size={24} />
            </div>
            <div>
              <div className="flex items-center gap-2.5">
                <h2 className="text-lg font-bold text-slate-900">
                  Análisis de Requisiciones de Compra y Backorders
                </h2>
                <span className="bg-indigo-50 text-indigo-700 border border-indigo-200 text-[11px] font-bold px-2.5 py-0.5 rounded-full font-mono">
                  Serie: {selectedSerie === 'ALL' ? 'Todas' : selectedSerie === 'C' ? 'C (Celaya)' : selectedSerie}
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Calcula el Lead Time real cruzando órdenes con el Kardex, audita piezas no entregadas (Backorder) y calibra pedidos mínimos (MOV / MOQ).
              </p>
            </div>
          </div>

          {/* Botones de Acción Superior */}
          <div className="flex flex-wrap items-center gap-2.5">
            {requisitions.length === 0 ? (
              <>
                <button
                  onClick={handleLoadSample}
                  className="px-3.5 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5"
                >
                  <Sparkles size={14} />
                  <span>Cargar Ejemplo Serie C</span>
                </button>
                <button
                  onClick={() => setIsUploaderOpen(true)}
                  className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold shadow-md shadow-indigo-600/20 transition-all flex items-center gap-2"
                >
                  <UploadCloud size={16} />
                  <span>Subir Requisiciones (.xlsx)</span>
                </button>
              </>
            ) : (
              <>
                <button
                  onClick={() => handleRecalibrateWithKardex(true)}
                  disabled={isRecalibrating}
                  className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold shadow-md shadow-indigo-600/20 transition-all flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                  title="Recalibra cronológicamente los folios con fechas reales de ERP y cruza con las recepciones de Kardex para calcular Lead Times"
                >
                  <RefreshCw size={14} className={isRecalibrating ? 'animate-spin' : ''} />
                  <span>{isRecalibrating ? 'Recalibrando...' : 'Recalibrar con Kardex'}</span>
                </button>

                <button
                  onClick={() => setIsUploaderOpen(true)}
                  className="px-3 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5"
                >
                  <UploadCloud size={14} />
                  <span>Cargar Más (.xlsx)</span>
                </button>
                
                <button
                  onClick={handleApplyAllMetrics}
                  className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold shadow-sm transition-all flex items-center gap-1.5"
                  title="Calibra lead times y montos mínimos calculados en la configuración de proveedores"
                >
                  <Check size={14} />
                  <span>Calibrar Cláusulas de Proveedores</span>
                </button>

                <button
                  onClick={handleExportToExcel}
                  className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5"
                >
                  <Download size={14} />
                  <span>Exportar Excel</span>
                </button>

                <button
                  onClick={clearRequisitions}
                  className="p-2 text-rose-500 hover:bg-rose-50 rounded-xl border border-rose-200 transition-colors"
                  title="Limpiar datos de requisiciones"
                >
                  <Trash2 size={15} />
                </button>
              </>
            )}
          </div>

        </div>

        {/* Barra de Filtros y Búsqueda */}
        <div className="mt-5 pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
          
          <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[280px]">
            {/* Buscador */}
            <div className="relative flex-1 min-w-[200px] max-w-sm">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder="Buscar por SKU, descripción, folio o proveedor..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full pl-9 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-hidden focus:ring-2 focus:ring-indigo-500 focus:bg-white"
              />
            </div>

            {/* Selector de Serie */}
            <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1">
              <Building2 size={13} className="text-indigo-600" />
              <span className="text-[11px] font-bold text-slate-600">Serie:</span>
              <select
                value={selectedSerie}
                onChange={(e) => setSelectedSerie(e.target.value)}
                className="bg-transparent text-xs font-bold text-slate-800 focus:outline-hidden"
              >
                <option value="C">C (Celaya - Predeterminada)</option>
                <option value="L">L (León)</option>
                <option value="Q">Q (Querétaro)</option>
                <option value="S">S (Refacciones)</option>
                <option value="ALL">Todas las Series</option>
              </select>
            </div>

            {/* Selector de Proveedor */}
            {availableProviders.length > 0 && (
              <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1">
                <span className="text-[11px] font-bold text-slate-600">Proveedor:</span>
                <select
                  value={selectedProvider}
                  onChange={(e) => setSelectedProvider(e.target.value)}
                  className="bg-transparent text-xs font-semibold text-slate-800 focus:outline-hidden max-w-[160px] truncate"
                >
                  <option value="ALL">Todos ({availableProviders.length})</option>
                  {availableProviders.map(p => (
                    <option key={p.id} value={p.id}>{p.id} - {p.name}</option>
                  ))}
                </select>
              </div>
            )}

            {/* Filtro de Estado de Entrega */}
            <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1">
              <span className="text-[11px] font-bold text-slate-600">Surtimiento:</span>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as any)}
                className="bg-transparent text-xs font-semibold text-slate-800 focus:outline-hidden"
              >
                <option value="ALL">Todos los Estados</option>
                <option value="DELIVERED">100% Surtidos</option>
                <option value="PARTIAL">Parcialmente Surtidos</option>
                <option value="BACKORDER_PENDING">Backorder Total</option>
              </select>
            </div>
          </div>

          {/* Selector de Vista (Proveedores vs Renglones) */}
          <div className="flex items-center bg-slate-100 p-0.5 rounded-xl border border-slate-200">
            <button
              onClick={() => setViewMode('PROVIDERS')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 ${
                viewMode === 'PROVIDERS'
                  ? 'bg-white text-indigo-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Layers size={13} />
              <span>Por Proveedor (MOV / MOQ)</span>
            </button>
            <button
              onClick={() => setViewMode('RECORDS')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 ${
                viewMode === 'RECORDS'
                  ? 'bg-white text-indigo-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <SlidersHorizontal size={13} />
              <span>Detalle de Renglones ({filteredRecords.length})</span>
            </button>
          </div>

        </div>
      </div>

      {/* Si no hay datos, mostrar estado vacío amigable */}
      {requisitions.length === 0 ? (
        <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-12 text-center">
          <div className="mx-auto w-16 h-16 bg-indigo-50 text-indigo-600 rounded-2xl flex items-center justify-center mb-4 shadow-inner">
            <FileSpreadsheet size={32} />
          </div>
          <h3 className="text-base font-bold text-slate-900 mb-1">
            No hay requisiciones de compra cargadas
          </h3>
          <p className="text-xs text-slate-500 max-w-md mx-auto mb-6">
            Sube el archivo Excel exportado del ERP con las columnas de requisiciones (CXPD, FOLIO, SERIE, CLAVE, AUTORIZADA, BACKORDER, COSTOS) para realizar el cruce automático con Kardex.
          </p>
          <div className="flex items-center justify-center gap-3">
            <button
              onClick={handleLoadSample}
              className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl text-xs font-bold transition-all flex items-center gap-2"
            >
              <Sparkles size={15} className="text-indigo-600" />
              <span>Ver Ejemplo de Celaya (Serie C)</span>
            </button>
            <button
              onClick={() => setIsUploaderOpen(true)}
              className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold shadow-md shadow-indigo-600/25 transition-all flex items-center gap-2"
            >
              <UploadCloud size={16} />
              <span>Subir Archivo Excel</span>
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Tarjetas KPI Resumen Global */}
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
            
            <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
              <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                <Boxes size={12} className="text-indigo-600" /> Folios / Órdenes
              </span>
              <div className="text-xl font-black text-slate-900 mt-1">
                {globalStats.foliosCount}
              </div>
              <span className="text-[10px] text-slate-500 font-medium">
                {globalStats.skusCount} SKUs solicitados
              </span>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
              <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                <Clock size={12} className="text-blue-600" /> Lead Time Real
              </span>
              <div className="text-xl font-black text-blue-900 mt-1">
                {globalStats.avgLeadTime} <span className="text-xs font-bold text-blue-600">días</span>
              </div>
              <span className="text-[10px] text-slate-500 font-medium">
                Mín: {globalStats.minLeadTime}d | Máx: {globalStats.maxLeadTime}d
              </span>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
              <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                <CheckCircle2 size={12} className="text-emerald-600" /> Fill Rate
              </span>
              <div className="text-xl font-black text-emerald-900 mt-1">
                {globalStats.fillRate}%
              </div>
              <span className="text-[10px] text-slate-500 font-medium">
                {globalStats.totalReceived.toLocaleString()} de {globalStats.totalAuthorized.toLocaleString()} pzas
              </span>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
              <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                <AlertCircle size={12} className="text-rose-600" /> Backorders
              </span>
              <div className="text-xl font-black text-rose-900 mt-1">
                {globalStats.totalBackorder.toLocaleString()} <span className="text-xs font-bold text-rose-600">pzas</span>
              </div>
              <span className="text-[10px] text-rose-600 font-medium">
                ${globalStats.backorderSubtotal.toLocaleString('es-MX', { minimumFractionDigits: 0, maximumFractionDigits: 0 })} MXN
              </span>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
              <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                <DollarSign size={12} className="text-slate-600" /> Importe Total
              </span>
              <div className="text-xl font-black text-slate-900 mt-1">
                ${(globalStats.totalSubtotal / 1000).toFixed(1)}k
              </div>
              <span className="text-[10px] text-slate-500 font-medium">
                ${globalStats.totalSubtotal.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} MXN
              </span>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
              <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                <Building2 size={12} className="text-indigo-600" /> Sucursal Activa
              </span>
              <div className="text-xl font-black text-indigo-950 mt-1">
                {selectedSerie === 'C' ? 'Celaya' : selectedSerie}
              </div>
              <span className="text-[10px] text-indigo-600 font-medium">
                Serie {selectedSerie}
              </span>
            </div>

          </div>

          {/* VISTA 1: Por Proveedor (MOV, MOQ y Lead Time) */}
          {viewMode === 'PROVIDERS' && (
            <div className="space-y-4">
              
              {/* Barra de Controles de Proveedores */}
              <div className="flex items-center justify-between text-xs text-slate-600">
                <span className="font-bold">
                  {providerMetrics.length} Proveedores con actividad observada
                </span>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => toggleAllProviders(false)}
                    className="px-2.5 py-1 bg-white border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-50 font-semibold"
                  >
                    Expandir Todos
                  </button>
                  <button
                    onClick={() => toggleAllProviders(true)}
                    className="px-2.5 py-1 bg-white border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-50 font-semibold"
                  >
                    Colapsar Todos
                  </button>
                </div>
              </div>

              {/* Lista Acordeón de Proveedores */}
              <div className="space-y-3">
                {providerMetrics.map(p => {
                  const isCollapsed = !!collapsedProviders[p.providerId];
                  const hasBackorder = p.backorderPieces > 0;
                  
                  return (
                    <div 
                      key={p.providerId} 
                      className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden transition-all hover:border-slate-300"
                    >
                      {/* Cabecera del Proveedor */}
                      <div 
                        onClick={() => toggleProviderCollapse(p.providerId)}
                        className="p-4 cursor-pointer hover:bg-slate-50/80 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3 select-none"
                      >
                        <div className="flex items-center gap-3">
                          <div className="p-2 bg-indigo-50 text-indigo-700 rounded-xl font-mono font-bold text-xs">
                            {p.providerId}
                          </div>
                          <div>
                            <div className="flex items-center gap-2">
                              <h4 className="text-sm font-bold text-slate-900">
                                {p.providerName}
                              </h4>
                              {hasBackorder && (
                                <span className="bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-bold px-2 py-0.5 rounded-full">
                                  {p.backorderPieces} pzas en Backorder
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-500">
                              {p.foliosCount} órdenes analizadas • {p.skusCount} SKUs • Total: ${p.totalSubtotal.toLocaleString('es-MX', { minimumFractionDigits: 2 })} MXN
                            </p>
                          </div>
                        </div>

                        {/* Pills de Resumen Rápido */}
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="bg-blue-50 text-blue-700 border border-blue-200 px-2.5 py-1 rounded-lg font-semibold flex items-center gap-1">
                            <Clock size={12} />
                            <span>Lead Time: <strong>{p.avgLeadTimeDays}d</strong> (mín {p.minLeadTimeDays}d - máx {p.maxLeadTimeDays}d)</span>
                          </span>

                          <span className="bg-emerald-50 text-emerald-700 border border-emerald-200 px-2.5 py-1 rounded-lg font-semibold flex items-center gap-1">
                            <CheckCircle2 size={12} />
                            <span>Fill Rate: <strong>{p.fillRatePercent}%</strong></span>
                          </span>

                          <span className="bg-amber-50 text-amber-800 border border-amber-200 px-2.5 py-1 rounded-lg font-semibold flex items-center gap-1">
                            <DollarSign size={12} />
                            <span>Pedido Mínimo (MOV): <strong>${p.minOrderAmount.toLocaleString('es-MX')}</strong></span>
                          </span>

                          <div className="p-1 text-slate-400">
                            {isCollapsed ? <ChevronDown size={18} /> : <ChevronUp size={18} />}
                          </div>
                        </div>
                      </div>

                      {/* Contenido Desplegable: Métricas y Comparativa contra Cláusulas */}
                      {!isCollapsed && (
                        <div className="border-t border-slate-100 bg-slate-50/60 p-4 space-y-4">
                          
                          {/* Grid Comparativo: Real Observado vs Cláusula del Sistema */}
                          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                            
                            {/* Bloque Lead Time */}
                            <div className="bg-white p-3.5 rounded-xl border border-slate-200">
                              <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                                <Clock size={12} className="text-blue-600" /> Tiempos de Entrega (Lead Time)
                              </span>
                              <div className="mt-2 space-y-1.5 text-xs">
                                <div className="flex justify-between">
                                  <span className="text-slate-600">Promedio observado:</span>
                                  <span className="font-bold text-blue-700">{p.avgLeadTimeDays} días</span>
                                </div>
                                <div className="flex justify-between">
                                  <span className="text-slate-600">Rango (Mín / Máx):</span>
                                  <span className="font-semibold text-slate-800">{p.minLeadTimeDays}d / {p.maxLeadTimeDays}d (Var: {p.leadTimeVarianceDays}d)</span>
                                </div>
                                <div className="flex justify-between pt-1 border-t border-slate-100 text-[11px]">
                                  <span className="text-slate-500">Cláusula actual en catálogo:</span>
                                  <span className="font-mono text-slate-700 font-semibold">{p.clauseLeadTime || 7} días</span>
                                </div>
                              </div>
                            </div>

                            {/* Bloque Pedido Mínimo de Importe (MOV) */}
                            <div className="bg-white p-3.5 rounded-xl border border-slate-200">
                              <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                                <DollarSign size={12} className="text-emerald-600" /> Pedido Mínimo en Dinero (MOV)
                              </span>
                              <div className="mt-2 space-y-1.5 text-xs">
                                <div className="flex justify-between">
                                  <span className="text-slate-600">Mínimo observado (MOV):</span>
                                  <span className="font-bold text-emerald-700">${p.minOrderAmount.toLocaleString('es-MX')} MXN</span>
                                </div>
                                <div className="flex justify-between">
                                  <span className="text-slate-600">Promedio / Máximo:</span>
                                  <span className="font-semibold text-slate-800">${p.avgOrderAmount.toLocaleString('es-MX')} / ${p.maxOrderAmount.toLocaleString('es-MX')}</span>
                                </div>
                                <div className="flex justify-between pt-1 border-t border-slate-100 text-[11px]">
                                  <span className="text-slate-500">Cláusula actual MOV:</span>
                                  <span className="font-mono text-slate-700 font-semibold">${(p.clauseMinAmount || 5000).toLocaleString('es-MX')} MXN</span>
                                </div>
                              </div>
                            </div>

                            {/* Bloque Cantidad Mínima en Piezas (MOQ) */}
                            <div className="bg-white p-3.5 rounded-xl border border-slate-200">
                              <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                                <Boxes size={12} className="text-indigo-600" /> Cantidad Mínima en Piezas (MOQ)
                              </span>
                              <div className="mt-2 space-y-1.5 text-xs">
                                <div className="flex justify-between">
                                  <span className="text-slate-600">Mínimo piezas por orden:</span>
                                  <span className="font-bold text-indigo-700">{p.minOrderUnits} pzas</span>
                                </div>
                                <div className="flex justify-between">
                                  <span className="text-slate-600">Promedio / Máximo:</span>
                                  <span className="font-semibold text-slate-800">{p.avgOrderUnits} pzas / {p.maxOrderUnits} pzas</span>
                                </div>
                                <div className="flex justify-between pt-1 border-t border-slate-100 text-[11px]">
                                  <span className="text-slate-500">Cláusula actual MOQ:</span>
                                  <span className="font-mono text-slate-700 font-semibold">{p.clauseMinUnits || 1} pzas</span>
                                </div>
                              </div>
                            </div>

                          </div>

                          {/* Renglones de Requisiciones de este proveedor */}
                          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                            <div className="px-3.5 py-2 bg-slate-100/70 border-b border-slate-200 flex justify-between items-center text-xs">
                              <span className="font-bold text-slate-700">Artículos solicitados a {p.providerName}</span>
                              <span className="text-slate-500 text-[11px]">Surtido: {p.receivedPieces} de {p.authorizedPieces} piezas ({p.fillRatePercent}%)</span>
                            </div>
                            <div className="overflow-x-auto max-h-56">
                              <table className="w-full text-left text-xs">
                                <thead className="bg-slate-50 text-[11px] text-slate-600 font-semibold border-b border-slate-200">
                                  <tr>
                                    <th className="py-2 px-3">Folio</th>
                                    <th className="py-2 px-2 text-center">Fecha Req.</th>
                                    <th className="py-2 px-2 text-center">Estatus ERP</th>
                                    <th className="py-2 px-3">Clave SKU</th>
                                    <th className="py-2 px-3">Descripción</th>
                                    <th className="py-2 px-2 text-right">Autorizada</th>
                                    <th className="py-2 px-2 text-right">Kardex (Entrada)</th>
                                    <th className="py-2 px-2 text-right">Backorder</th>
                                    <th className="py-2 px-3 text-right">Subtotal</th>
                                    <th className="py-2 px-2 text-center">Arribo Kardex</th>
                                    <th className="py-2 px-3 text-center">Lead Time</th>
                                    <th className="py-2 px-3 text-center">Estado</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100 text-[11px]">
                                  {filteredRecords.filter(r => r.providerId === p.providerId).map(r => (
                                    <tr key={r.id} className="hover:bg-slate-50">
                                      <td className="py-1.5 px-3 font-mono font-bold text-slate-700">{r.folio}</td>
                                      <td className="py-1.5 px-2 text-center font-mono text-slate-600 text-[10px]">{r.date}</td>
                                      <td className="py-1.5 px-2 text-center">
                                        {r.erpStatus ? (
                                          <span className={`px-2 py-0.5 rounded-full text-[9px] font-bold ${
                                            r.erpStatus.toLowerCase().includes('cancel')
                                              ? 'bg-rose-100 text-rose-800'
                                              : r.erpStatus.toLowerCase().includes('pedid')
                                                ? 'bg-blue-100 text-blue-800'
                                                : 'bg-purple-100 text-purple-800'
                                          }`}>
                                            {r.erpStatus}
                                          </span>
                                        ) : '-'}
                                      </td>
                                      <td className="py-1.5 px-3 font-mono">
                                        <button
                                          type="button"
                                          onClick={() => openArticle360(r.articleId)}
                                          className="text-slate-900 font-bold hover:text-indigo-600 hover:underline flex items-center gap-1 cursor-pointer"
                                          title="Ver Ficha Conectada 360°"
                                        >
                                          <span>{r.articleId}</span>
                                          <span className="text-[9px] font-black bg-indigo-50 text-indigo-700 px-1 py-0.2 rounded border border-indigo-200">
                                            360°
                                          </span>
                                        </button>
                                      </td>
                                      <td className="py-1.5 px-3 text-slate-600 max-w-xs truncate" title={r.description}>
                                        {r.description || '-'}
                                      </td>
                                      <td className="py-1.5 px-2 text-right font-semibold text-slate-800">{r.authorizedQty}</td>
                                      <td className="py-1.5 px-2 text-right font-semibold text-emerald-700">{r.receivedQty || 0}</td>
                                      <td className={`py-1.5 px-2 text-right font-semibold ${r.backorderQty > 0 ? 'text-rose-600' : 'text-slate-400'}`}>
                                        {r.backorderQty}
                                      </td>
                                      <td className="py-1.5 px-3 text-right font-mono text-slate-800">
                                        ${r.subtotal.toLocaleString('es-MX', { minimumFractionDigits: 2 })}
                                      </td>
                                      <td className="py-1.5 px-2 text-center font-mono text-slate-600 text-[10px]">
                                        {r.kardexEntryDate || 'Pendiente'}
                                      </td>
                                      <td className="py-1.5 px-3 text-center">
                                        {r.leadTimeDays !== undefined ? (
                                          <span className="text-blue-700 bg-blue-50 px-2 py-0.5 rounded-full text-[10px] font-bold">
                                            {r.leadTimeDays} días
                                          </span>
                                        ) : (
                                          <span className="text-slate-400 text-[10px]">Pendiente</span>
                                        )}
                                      </td>
                                      <td className="py-1.5 px-3 text-center">
                                        {r.deliveryStatus === 'DELIVERED' && (
                                          <span className="bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full text-[10px] font-bold">
                                            Surtido
                                          </span>
                                        )}
                                        {r.deliveryStatus === 'PARTIAL' && (
                                          <span className="bg-amber-100 text-amber-800 px-2 py-0.5 rounded-full text-[10px] font-bold">
                                            Parcial
                                          </span>
                                        )}
                                        {r.deliveryStatus === 'BACKORDER_PENDING' && (
                                          <span className="bg-rose-100 text-rose-800 px-2 py-0.5 rounded-full text-[10px] font-bold">
                                            Backorder
                                          </span>
                                        )}
                                        {r.deliveryStatus === 'CANCELLED' && (
                                          <span className="bg-slate-200 text-slate-700 px-2 py-0.5 rounded-full text-[10px] font-bold">
                                            Cancelada ERP
                                          </span>
                                        )}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </div>

                        </div>
                      )}

                    </div>
                  );
                })}
              </div>

            </div>
          )}

          {/* VISTA 2: Detalle Completo de Renglones / Folios */}
          {viewMode === 'RECORDS' && (
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
              <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs">
                <span className="font-bold text-slate-700">
                  {filteredRecords.length} Renglones de requisición encontrados
                </span>
                <span className="text-slate-500">
                  Serie: {selectedSerie} • Subtotal: ${globalStats.totalSubtotal.toLocaleString('es-MX', { minimumFractionDigits: 2 })} MXN
                </span>
              </div>
              <div className="overflow-x-auto max-h-[600px]">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-100/80 sticky top-0 z-10 text-[11px] text-slate-600 font-semibold border-b border-slate-200 backdrop-blur-xs">
                    <tr>
                      <th className="py-2.5 px-3">Folio</th>
                      <th className="py-2.5 px-2">Serie</th>
                      <th className="py-2.5 px-3">Clave SKU</th>
                      <th className="py-2.5 px-3">Descripción</th>
                      <th className="py-2.5 px-3">Proveedor</th>
                      <th className="py-2.5 px-2 text-right">Propuesta</th>
                      <th className="py-2.5 px-2 text-right">Autorizada</th>
                      <th className="py-2.5 px-2 text-right">Recibida (Kardex)</th>
                      <th className="py-2.5 px-2 text-right">Backorder</th>
                      <th className="py-2.5 px-2 text-center">Fill Rate</th>
                      <th className="py-2.5 px-3 text-right">Costo Unit.</th>
                      <th className="py-2.5 px-3 text-right">Subtotal</th>
                      <th className="py-2.5 px-3 text-center">Fecha Req.</th>
                      <th className="py-2.5 px-2 text-center">Estatus ERP</th>
                      <th className="py-2.5 px-3 text-center">Arribo Kardex</th>
                      <th className="py-2.5 px-3 text-center">Lead Time</th>
                      <th className="py-2.5 px-3 text-center">Estado</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-[11px]">
                    {filteredRecords.map(r => (
                      <tr key={r.id} className="hover:bg-slate-50 transition-colors">
                        <td className="py-2 px-3 font-mono font-bold text-slate-800">{r.folio}</td>
                        <td className="py-2 px-2 font-bold text-indigo-700">{r.serie}</td>
                        <td className="py-2 px-3 font-mono">
                          <button
                            type="button"
                            onClick={() => openArticle360(r.articleId)}
                            className="text-slate-900 font-bold hover:text-indigo-600 hover:underline flex items-center gap-1 cursor-pointer"
                            title="Ver Ficha Conectada 360°"
                          >
                            <span>{r.articleId}</span>
                            <span className="text-[9px] font-black bg-indigo-50 text-indigo-700 px-1 py-0.2 rounded border border-indigo-200">
                              360°
                            </span>
                          </button>
                        </td>
                        <td className="py-2 px-3 text-slate-700 max-w-xs truncate" title={r.description}>
                          {r.description || '-'}
                        </td>
                        <td className="py-2 px-3 font-medium text-slate-600 truncate max-w-[140px]" title={r.providerName}>
                          {r.providerName || r.providerId}
                        </td>
                        <td className="py-2 px-2 text-right text-slate-500">{r.proposedQty}</td>
                        <td className="py-2 px-2 text-right font-bold text-slate-900">{r.authorizedQty}</td>
                        <td className="py-2 px-2 text-right font-bold text-emerald-700">{r.receivedQty || 0}</td>
                        <td className={`py-2 px-2 text-right font-bold ${r.backorderQty > 0 ? 'text-rose-600' : 'text-slate-400'}`}>
                          {r.backorderQty}
                        </td>
                        <td className="py-2 px-2 text-center font-semibold">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] ${
                            (r.fillRatePercent || 0) === 100 
                              ? 'bg-emerald-50 text-emerald-700' 
                              : (r.fillRatePercent || 0) > 0 
                                ? 'bg-amber-50 text-amber-700' 
                                : 'bg-rose-50 text-rose-700'
                          }`}>
                            {r.fillRatePercent || 0}%
                          </span>
                        </td>
                        <td className="py-2 px-3 text-right font-mono text-slate-600">
                          ${r.unitCost.toLocaleString('es-MX', { minimumFractionDigits: 2 })}
                        </td>
                        <td className="py-2 px-3 text-right font-mono font-semibold text-slate-900">
                          ${r.subtotal.toLocaleString('es-MX', { minimumFractionDigits: 2 })}
                        </td>
                        <td className="py-2 px-3 text-center text-slate-600 font-mono text-[10px]">
                          {r.date}
                        </td>
                        <td className="py-2 px-2 text-center">
                          {r.erpStatus ? (
                            <span className={`px-2 py-0.5 rounded-full text-[9px] font-bold ${
                              r.erpStatus.toLowerCase().includes('cancel')
                                ? 'bg-rose-100 text-rose-800'
                                : r.erpStatus.toLowerCase().includes('pedid')
                                  ? 'bg-blue-100 text-blue-800'
                                  : 'bg-purple-100 text-purple-800'
                            }`}>
                              {r.erpStatus}
                            </span>
                          ) : (
                            <span className="text-slate-400 text-[10px]">-</span>
                          )}
                        </td>
                        <td className="py-2 px-3 text-center text-slate-600 font-mono text-[10px]">
                          {r.kardexEntryDate || 'Pendiente'}
                        </td>
                        <td className="py-2 px-3 text-center font-bold">
                          {r.leadTimeDays !== undefined ? (
                            <span className="text-blue-700 bg-blue-50 px-2 py-0.5 rounded-full text-[10px]">
                              {r.leadTimeDays} días
                            </span>
                          ) : (
                            <span className="text-slate-400 text-[10px] font-normal">Pendiente</span>
                          )}
                        </td>
                        <td className="py-2 px-3 text-center">
                          {r.deliveryStatus === 'DELIVERED' && (
                            <span className="bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full text-[10px] font-bold">
                              100% Surtido
                            </span>
                          )}
                          {r.deliveryStatus === 'PARTIAL' && (
                            <span className="bg-amber-100 text-amber-800 px-2 py-0.5 rounded-full text-[10px] font-bold">
                              Parcial
                            </span>
                          )}
                          {r.deliveryStatus === 'BACKORDER_PENDING' && (
                            <span className="bg-rose-100 text-rose-800 px-2 py-0.5 rounded-full text-[10px] font-bold">
                              Backorder Total
                            </span>
                          )}
                          {r.deliveryStatus === 'CANCELLED' && (
                            <span className="bg-slate-200 text-slate-700 px-2 py-0.5 rounded-full text-[10px] font-bold">
                              Cancelada ERP
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

        </>
      )}

    </div>
  );
};
