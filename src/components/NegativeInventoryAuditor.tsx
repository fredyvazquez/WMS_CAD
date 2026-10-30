import React, { useState, useEffect, useMemo } from 'react';
import * as XLSX from 'xlsx';
import { 
  ShieldAlert, AlertTriangle, CheckCircle2, Search, 
  Download, Calculator, ChevronLeft, ChevronRight, 
  ChevronsLeft, ChevronsRight, Loader2, ExternalLink,
  Edit3, Trash2, Check, Store, Warehouse,
  HelpCircle, History, Package
} from 'lucide-react';
import { useAnalyzerStore } from '../store/useAnalyzerStore';
import { useStore } from '../store/useStore';
import { 
  getCachedValleysAndSpecialOrders, 
  getCachedKardexTimeline,
  getCachedNegativeAdjustments,
  setCachedNegativeAdjustments,
  type NegativeInventoryAdjustment 
} from '../utils/analyzerDb';

export interface NegativeAuditItem {
  clave: string;
  descripcion: string;
  proveedor: string;
  inFerreteria: boolean;
  saldoActual: number;
  stockByBranch: Record<string, number>;
  hasHiddenValley: boolean;
  minSaldoValle: number;
  ajusteOffset: number;
  saldoCalibradoReal: number;
  anomalyType?: 'COMPRA_SOBRE_VALLE' | 'PUNTO_CERO_REAL' | 'RECUPERACION_PARCIAL';
  anomalyDesc?: string;
  hasNegativeStock: boolean;
  firstNegativeDate?: string;
  maskingEntryDate?: string;
}

export const NegativeInventoryAuditor: React.FC = () => {
  const records = useAnalyzerStore(state => state.inventoryRecords);
  const datasetScope = useAnalyzerStore(state => state.datasetScope);
  const setDatasetScope = useAnalyzerStore(state => state.setDatasetScope);
  const updatePhysicalStock = useAnalyzerStore(state => state.updatePhysicalStock);
  const openArticle360 = useStore(state => state.openArticle360);
  const masterArticles = useStore(state => state.articles);

  const [isLoading, setIsLoading] = useState(true);
  const [valleysData, setValleysData] = useState<any[]>([]);
  const [adjustments, setAdjustments] = useState<NegativeInventoryAdjustment[]>([]);
  const [timelineCache, setTimelineCache] = useState<Record<string, any[]> | null>(null);

  // Filtros
  const [activeTab, setActiveTab] = useState<'CURRENT_NEGATIVE' | 'HIDDEN_VALLEYS' | 'ALL_ANOMALIES' | 'ADJUSTED'>('CURRENT_NEGATIVE');
  const [search, setSearch] = useState('');
  const [selectedProvider, setSelectedProvider] = useState<string>('ALL');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(30);

  // Artículo seleccionado para auditar y cuadrar
  const [selectedItem, setSelectedItem] = useState<NegativeAuditItem | null>(null);
  const [detailTab, setDetailTab] = useState<'ADJUST' | 'TIMELINE'>('ADJUST');
  const [itemMovements, setItemMovements] = useState<any[]>([]);
  const [isLoadingMovements, setIsLoadingMovements] = useState(false);

  // Formulario de Cuadre Físico
  const [physicalCount, setPhysicalCount] = useState<string>('');
  const [adjustmentDate, setAdjustmentDate] = useState<string>(new Date().toISOString().slice(0, 10));
  const [adjustmentBranch, setAdjustmentBranch] = useState<string>('CELAYA');
  const [adjustmentCause, setAdjustmentCause] = useState<string>('COMPRA_TARDIA');
  const [adjustmentNotes, setAdjustmentNotes] = useState<string>('');
  const [auditorName, setAuditorName] = useState<string>('Auditor WMS');

  // Cargar datos (valles negativos, ajustes guardados y catálogo)
  useEffect(() => {
    let isMounted = true;
    const loadAll = async () => {
      setIsLoading(true);
      try {
        // 1. Cargar ajustes previos guardados
        const savedAdjustments = await getCachedNegativeAdjustments();
        if (isMounted) setAdjustments(savedAdjustments);

        // 2. Cargar valles negativos JSON o cache
        const cachedValleys = await getCachedValleysAndSpecialOrders();
        if (cachedValleys?.negativeValleys) {
          if (isMounted) setValleysData(cachedValleys.negativeValleys);
        } else {
          const res = await fetch('/negative_valleys_and_special_orders.json');
          if (res.ok) {
            const json = await res.json();
            if (isMounted) setValleysData(json.negativeValleys || []);
          }
        }

        // 3. Cargar timeline si está en cache
        const timeline = await getCachedKardexTimeline();
        if (isMounted && timeline) setTimelineCache(timeline);
      } catch (err) {
        console.error('Error cargando datos de auditoría de negativos:', err);
      } finally {
        if (isMounted) setIsLoading(false);
      }
    };

    loadAll();
    return () => { isMounted = false; };
  }, []);

  // Mapa de ajustes para lookup rápido
  const adjustmentMap = useMemo(() => {
    const map = new Map<string, NegativeInventoryAdjustment>();
    adjustments.forEach(adj => map.set(adj.articleId, adj));
    return map;
  }, [adjustments]);

  // Consolidar todos los artículos con anomalías negativas
  const auditItems = useMemo<NegativeAuditItem[]>(() => {
    const itemsMap = new Map<string, NegativeAuditItem>();

    // 1. Procesar registros de catálogo/análisis con existencias negativas actuales
    const sourceArticles = records.length > 0 ? records : masterArticles;
    sourceArticles.forEach(a => {
      const artId = a.id;
      const desc = a.description || 'Sin descripción';
      const prov = a.provider || artId.substring(0, 4);

      let celaya = 0;
      let leon = 0;
      let qro = 0;
      let totalStock = 0;
      let stockByBranch: Record<string, number> = {};

      if ('stock' in a && a.stock) {
        celaya = a.stock.CELAYA || 0;
        leon = a.stock.LEON || 0;
        qro = a.stock.QRO || 0;
        totalStock = a.stock.EXISTENCIA ?? (celaya + leon + qro);
        stockByBranch = a.stock;
      } else if ('stockByBranch' in a && a.stockByBranch) {
        celaya = a.stockByBranch.CELAYA || 0;
        leon = a.stockByBranch.LEON || 0;
        qro = (a.stockByBranch as any)?.QUERETARO ?? (a.stockByBranch as any)?.QRO ?? 0;
        totalStock = a.physicalStock ?? a.theoreticalStock ?? (celaya + leon + qro);
        stockByBranch = a.stockByBranch;
      } else {
        totalStock = (a as any).physicalStock ?? (a as any).theoreticalStock ?? 0;
      }

      const hasNeg = totalStock < 0 || celaya < 0 || leon < 0 || qro < 0;

      if (hasNeg) {
        itemsMap.set(artId, {
          clave: artId,
          descripcion: desc,
          proveedor: prov,
          inFerreteria: (a as any).inFerreteria ?? (datasetScope === 'WAREHOUSE'),
          saldoActual: totalStock,
          stockByBranch,
          hasHiddenValley: false,
          minSaldoValle: totalStock,
          ajusteOffset: Math.abs(Math.min(0, totalStock)),
          saldoCalibradoReal: Math.max(0, totalStock),
          hasNegativeStock: true
        });
      }
    });

    // 2. Fusionar con Valles Negativos Ocultos (Compras sobre Valles)
    valleysData.forEach(v => {
      const existing = itemsMap.get(v.clave);
      if (existing) {
        existing.hasHiddenValley = true;
        existing.minSaldoValle = v.minSaldoValle;
        existing.ajusteOffset = v.ajusteOffset;
        existing.saldoCalibradoReal = v.saldoCalibradoReal;
        existing.anomalyType = v.anomalyType;
        existing.anomalyDesc = v.anomalyDesc;
      } else {
        itemsMap.set(v.clave, {
          clave: v.clave,
          descripcion: v.descripcion,
          proveedor: v.proveedor,
          inFerreteria: v.inFerreteria,
          saldoActual: v.saldoKardex,
          stockByBranch: {
            CELAYA: v.celaya || 0,
            LEON: v.leon || 0,
            QRO: v.qro || 0,
            NOVOPARK: v.novopark || 0
          },
          hasHiddenValley: true,
          minSaldoValle: v.minSaldoValle,
          ajusteOffset: v.ajusteOffset,
          saldoCalibradoReal: v.saldoCalibradoReal,
          anomalyType: v.anomalyType,
          anomalyDesc: v.anomalyDesc,
          hasNegativeStock: v.saldoKardex < 0
        });
      }
    });

    return Array.from(itemsMap.values());
  }, [records, masterArticles, valleysData, datasetScope]);

  // Lista de proveedores únicos para el filtro
  const providerOptions = useMemo(() => {
    const set = new Set<string>();
    auditItems.forEach(i => {
      if (i.proveedor) set.add(i.proveedor);
    });
    return Array.from(set).sort();
  }, [auditItems]);

  // Filtrado según la pestaña activa y los filtros
  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();

    return auditItems.filter(item => {
      // Filtro de alcance (Ferretería vs Todos)
      if (datasetScope === 'WAREHOUSE' && !item.inFerreteria) return false;

      // Filtro de proveedor
      if (selectedProvider !== 'ALL' && item.proveedor !== selectedProvider) return false;

      // Pestaña activa
      const isAdjusted = adjustmentMap.has(item.clave);
      if (activeTab === 'ADJUSTED') {
        if (!isAdjusted) return false;
      } else if (activeTab === 'CURRENT_NEGATIVE') {
        if (!item.hasNegativeStock) return false;
      } else if (activeTab === 'HIDDEN_VALLEYS') {
        if (!item.hasHiddenValley) return false;
      }

      // Búsqueda
      if (q) {
        return (
          item.clave.toLowerCase().includes(q) ||
          item.descripcion.toLowerCase().includes(q) ||
          item.proveedor.toLowerCase().includes(q)
        );
      }

      return true;
    });
  }, [auditItems, datasetScope, selectedProvider, activeTab, adjustmentMap, search]);

  // Paginación
  const totalPages = Math.max(1, Math.ceil(filteredItems.length / pageSize));
  const paginatedItems = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredItems.slice(start, start + pageSize);
  }, [filteredItems, page, pageSize]);

  // KPIs Generales
  const stats = useMemo(() => {
    let negCount = 0;
    let valleyCount = 0;
    let deficitUnits = 0;

    auditItems.forEach(i => {
      if (datasetScope === 'WAREHOUSE' && !i.inFerreteria) return;
      if (i.hasNegativeStock) {
        negCount++;
        deficitUnits += Math.abs(Math.min(0, i.saldoActual));
      }
      if (i.hasHiddenValley) {
        valleyCount++;
        deficitUnits += Math.abs(Math.min(0, i.minSaldoValle));
      }
    });

    return {
      negCount,
      valleyCount,
      totalAnomalies: auditItems.length,
      deficitUnits: Math.round(deficitUnits),
      adjustedCount: adjustments.length
    };
  }, [auditItems, datasetScope, adjustments.length]);

  // Cargar movimientos de Kardex para el artículo seleccionado
  useEffect(() => {
    if (!selectedItem) {
      setItemMovements([]);
      return;
    }

    const cleanSku = selectedItem.clave.trim().toUpperCase();
    
    // Si ya existe en memoria o cache
    if (timelineCache && timelineCache[cleanSku]) {
      setItemMovements(timelineCache[cleanSku]);
      return;
    }

    let isMounted = true;
    setIsLoadingMovements(true);

    const loadTimeline = async () => {
      try {
        let timeline = timelineCache;
        if (!timeline) {
          timeline = await getCachedKardexTimeline();
          if (!timeline) {
            const res = await fetch('/kardex_timeline.json');
            if (res.ok) timeline = await res.json();
          }
          if (timeline && isMounted) setTimelineCache(timeline);
        }

        if (isMounted && timeline && timeline[cleanSku]) {
          setItemMovements(timeline[cleanSku]);
        } else if (isMounted) {
          setItemMovements([]);
        }
      } catch (err) {
        if (isMounted) setItemMovements([]);
      } finally {
        if (isMounted) setIsLoadingMovements(false);
      }
    };

    loadTimeline();
    return () => { isMounted = false; };
  }, [selectedItem, timelineCache]);

  // Al abrir un artículo para auditar, precargar valores iniciales en el formulario
  const handleOpenAuditModal = (item: NegativeAuditItem) => {
    setSelectedItem(item);
    setDetailTab('ADJUST');

    const existingAdj = adjustmentMap.get(item.clave);
    if (existingAdj) {
      setPhysicalCount(String(existingAdj.physicalCount));
      setAdjustmentDate(existingAdj.adjustmentDate);
      setAdjustmentBranch(existingAdj.branch || 'CELAYA');
      setAdjustmentCause(existingAdj.cause || 'COMPRA_TARDIA');
      setAdjustmentNotes(existingAdj.notes || '');
      setAuditorName(existingAdj.auditor || 'Auditor WMS');
    } else {
      // Sugerencia: Si tiene saldo calibrado o valley offset, sugerirlo
      const suggestedCount = item.saldoCalibradoReal > 0 
        ? item.saldoCalibradoReal 
        : Math.max(0, item.saldoActual + item.ajusteOffset);

      setPhysicalCount(String(suggestedCount));
      setAdjustmentDate(new Date().toISOString().slice(0, 10));
      setAdjustmentBranch('CELAYA');
      setAdjustmentCause(item.hasHiddenValley ? 'COMPRA_TARDIA' : 'CONTEO_FISICO');
      setAdjustmentNotes(item.hasHiddenValley 
        ? `Ajuste por compra tardía que generó valle negativo de ${item.minSaldoValle} pzas. Se concilia conteo físico.`
        : `Ajuste de existencia negativa actual (${item.saldoActual} pzas) a conteo físico real.`
      );
      setAuditorName('Auditor WMS');
    }
  };

  // Guardar y Cuadrar Ajuste Físico
  const handleSaveAdjustment = async () => {
    if (!selectedItem) return;
    const count = parseFloat(physicalCount);
    if (isNaN(count)) {
      alert('Por favor ingresa una cantidad numérica válida para el conteo físico.');
      return;
    }

    const currentStock = selectedItem.saldoActual;
    const delta = count - currentStock;

    const newAdjustment: NegativeInventoryAdjustment = {
      id: `adj-${Date.now()}-${selectedItem.clave}`,
      articleId: selectedItem.clave,
      description: selectedItem.descripcion,
      provider: selectedItem.proveedor,
      branch: adjustmentBranch,
      adjustmentDate: adjustmentDate || new Date().toISOString().slice(0, 10),
      systemStockBefore: currentStock,
      physicalCount: count,
      adjustmentQty: delta,
      newStock: count,
      cause: adjustmentCause,
      anomalyType: selectedItem.hasHiddenValley ? 'COMPRA_SOBRE_VALLE' : 'EXISTENCIA_NEGATIVA',
      notes: adjustmentNotes,
      auditor: auditorName || 'Auditor WMS',
      createdAt: new Date().toISOString()
    };

    // Actualizar lista de ajustes
    const updated = [newAdjustment, ...adjustments.filter(a => a.articleId !== selectedItem.clave)];
    setAdjustments(updated);
    await setCachedNegativeAdjustments(updated);

    // Actualizar existencia en el store en memoria
    updatePhysicalStock(selectedItem.clave, count);

    // Notificación en UI y cerrar
    alert(`Ajuste guardado exitosamente para ${selectedItem.clave}. Existencia cuadrada a ${count} piezas.`);
    setSelectedItem(null);
  };

  // Eliminar ajuste registrado
  const handleDeleteAdjustment = async (artId: string) => {
    if (!confirm(`¿Eliminar el registro de ajuste para ${artId}?`)) return;
    const updated = adjustments.filter(a => a.articleId !== artId);
    setAdjustments(updated);
    await setCachedNegativeAdjustments(updated);
  };

  // Exportar a Excel el Reporte Completo de Ajustes y Cuadres
  const handleExportExcel = () => {
    const wb = XLSX.utils.book_new();

    // 1. Hoja de Ajustes y Cuadres Realizados
    const adjustmentsRows = adjustments.map((a, idx) => ({
      'No.': idx + 1,
      'Clave': a.articleId,
      'Descripción': a.description,
      'Proveedor': a.provider,
      'Sucursal': a.branch,
      'Fecha del Ajuste': a.adjustmentDate,
      'Fecha de Registro': a.createdAt ? a.createdAt.slice(0, 19).replace('T', ' ') : '-',
      'Saldo Sistema Anterior': a.systemStockBefore,
      'Conteo Físico Real': a.physicalCount,
      'Cantidad Ajustada (+/-)': a.adjustmentQty,
      'Saldo Resultante': a.newStock,
      'Tipo de Descuadre': a.anomalyType,
      'Causa del Ajuste': a.cause,
      'Observaciones / Justificación': a.notes,
      'Responsable / Auditor': a.auditor
    }));

    const wsAdjustments = XLSX.utils.json_to_sheet(adjustmentsRows.length > 0 ? adjustmentsRows : [
      { 'Mensaje': 'Aún no se han registrado ajustes físicos en esta sesión.' }
    ]);
    XLSX.utils.book_append_sheet(wb, wsAdjustments, 'Ajustes Físicos Realizados');

    // 2. Hoja de Existencias Negativas Pendientes
    const negativeRows = auditItems
      .filter(i => i.hasNegativeStock && !adjustmentMap.has(i.clave))
      .map(i => ({
        'Clave': i.clave,
        'Descripción': i.descripcion,
        'Proveedor': i.proveedor,
        'Saldo Actual Total': i.saldoActual,
        'Celaya': i.stockByBranch?.CELAYA || 0,
        'León': i.stockByBranch?.LEON || 0,
        'Querétaro': i.stockByBranch?.QRO || 0,
        'Estado': 'PENDIENTE DE CONTEO FÍSICO'
      }));

    const wsNegatives = XLSX.utils.json_to_sheet(negativeRows);
    XLSX.utils.book_append_sheet(wb, wsNegatives, 'Existencias Negativas Pendientes');

    // 3. Hoja de Valles Ocultos Pendientes
    const valleyRows = auditItems
      .filter(i => i.hasHiddenValley && !adjustmentMap.has(i.clave))
      .map(i => ({
        'Clave': i.clave,
        'Descripción': i.descripcion,
        'Proveedor': i.proveedor,
        'Saldo Kardex': i.saldoActual,
        'Punto Mínimo Valle': i.minSaldoValle,
        'Desfase Offset (|Valle|)': i.ajusteOffset,
        'Stock Físico Calibrado': i.saldoCalibradoReal,
        'Tipo de Anomalía': i.anomalyType || 'COMPRA_SOBRE_VALLE',
        'Diagnóstico': i.anomalyDesc || 'Compra posterior que tapó saldo negativo'
      }));

    const wsValleys = XLSX.utils.json_to_sheet(valleyRows);
    XLSX.utils.book_append_sheet(wb, wsValleys, 'Valles Ocultos Pendientes');

    const fileName = `WMS_Auditoria_Ajustes_Negativos_${new Date().toISOString().slice(0, 10)}.xlsx`;
    XLSX.writeFile(wb, fileName);
  };

  return (
    <div className="p-4 md:p-6 space-y-4 pb-20 bg-slate-100 font-sans min-h-full">
      {/* Top Header */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 md:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-3 shadow-xs">
        <div className="flex items-start gap-3">
          <div className="p-2.5 bg-rose-600 text-white rounded-2xl shadow-sm shrink-0 mt-0.5">
            <ShieldAlert size={24} />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-xl md:text-2xl font-black text-slate-800 tracking-tight">
                Auditoría y Conciliación de Saldos Negativos & Valles
              </h1>
              <span className="px-2.5 py-0.5 rounded-full text-xs font-black bg-rose-100 text-rose-800 border border-rose-300">
                {stats.totalAnomalies.toLocaleString()} Casos Detectados
              </span>
              {stats.adjustedCount > 0 && (
                <span className="px-2.5 py-0.5 rounded-full text-xs font-black bg-emerald-100 text-emerald-800 border border-emerald-300 flex items-center gap-1">
                  <CheckCircle2 size={13} />
                  {stats.adjustedCount} Cuadrados
                </span>
              )}
            </div>
            <p className="text-xs md:text-sm text-slate-500 mt-0.5">
              Identifica existencias bajo cero y compras sobre valles negativos (salidas antes de factura). Permite cuadre con conteo físico retroactivo y descarga de reporte de auditoría.
            </p>
          </div>
        </div>

        {/* Controles de Alcance y Exportación */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Selector de Catálogo */}
          <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-2xl text-xs font-bold border border-slate-200/60">
            <button
              onClick={() => setDatasetScope('WAREHOUSE')}
              className={`px-3 py-1.5 rounded-xl transition-all cursor-pointer flex items-center gap-1.5 ${
                datasetScope === 'WAREHOUSE'
                  ? 'bg-white text-blue-700 shadow-2xs font-black'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Warehouse size={14} className={datasetScope === 'WAREHOUSE' ? 'text-blue-600' : ''} />
              <span>Almacén (3.6k)</span>
            </button>
            <button
              onClick={() => setDatasetScope('FULL_CATALOG')}
              className={`px-3 py-1.5 rounded-xl transition-all cursor-pointer flex items-center gap-1.5 ${
                datasetScope === 'FULL_CATALOG'
                  ? 'bg-white text-indigo-700 shadow-2xs font-black'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Store size={14} className={datasetScope === 'FULL_CATALOG' ? 'text-indigo-600' : ''} />
              <span>Catálogo Completo (57k)</span>
            </button>
          </div>

          {/* Botón de Descarga de Reporte */}
          <button
            onClick={handleExportExcel}
            className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white rounded-2xl text-xs font-bold shadow-2xs flex items-center gap-1.5 cursor-pointer transition-all"
            title="Descargar archivo Excel con los ajustes realizados y casos pendientes"
          >
            <Download size={15} />
            <span>Descargar Reporte (.xlsx)</span>
          </button>
        </div>
      </div>

      {/* 4 KPIs de Alto Impacto */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-3.5 bg-white border border-rose-200/90 rounded-2xl shadow-xs flex items-center justify-between">
          <div>
            <span className="text-[11px] font-bold text-rose-600 uppercase tracking-wider block">
              Existencias Negativas Actuales
            </span>
            <div className="text-xl md:text-2xl font-black font-mono text-rose-900 mt-0.5">
              {stats.negCount.toLocaleString()} <span className="text-xs font-normal text-slate-400">artículos</span>
            </div>
            <span className="text-[10px] text-slate-400 block mt-0.5">Stock final &lt; 0 en sistema hoy</span>
          </div>
          <div className="p-2.5 bg-rose-50 text-rose-600 rounded-xl">
            <AlertTriangle size={22} />
          </div>
        </div>

        <div className="p-3.5 bg-white border border-amber-200/90 rounded-2xl shadow-xs flex items-center justify-between">
          <div>
            <span className="text-[11px] font-bold text-amber-600 uppercase tracking-wider block">
              Valles Ocultos (Compras s/ Valle)
            </span>
            <div className="text-xl md:text-2xl font-black font-mono text-amber-900 mt-0.5">
              {stats.valleyCount.toLocaleString()} <span className="text-xs font-normal text-slate-400">artículos</span>
            </div>
            <span className="text-[10px] text-slate-400 block mt-0.5">Saldados por compra posterior</span>
          </div>
          <div className="p-2.5 bg-amber-50 text-amber-600 rounded-xl">
            <History size={22} />
          </div>
        </div>

        <div className="p-3.5 bg-white border border-slate-200 rounded-2xl shadow-xs flex items-center justify-between">
          <div>
            <span className="text-[11px] font-bold text-slate-600 uppercase tracking-wider block">
              Déficit Total de Piezas
            </span>
            <div className="text-xl md:text-2xl font-black font-mono text-slate-800 mt-0.5">
              {stats.deficitUnits.toLocaleString()} <span className="text-xs font-normal text-slate-400">pzas</span>
            </div>
            <span className="text-[10px] text-slate-400 block mt-0.5">Volumen total de piezas descuadradas</span>
          </div>
          <div className="p-2.5 bg-slate-50 text-slate-600 rounded-xl">
            <Package size={22} />
          </div>
        </div>

        <div className="p-3.5 bg-white border border-emerald-200/90 rounded-2xl shadow-xs flex items-center justify-between">
          <div>
            <span className="text-[11px] font-bold text-emerald-600 uppercase tracking-wider block">
              Ajustes y Cuadres Físicos
            </span>
            <div className="text-xl md:text-2xl font-black font-mono text-emerald-900 mt-0.5">
              {stats.adjustedCount.toLocaleString()} <span className="text-xs font-normal text-slate-400">registrados</span>
            </div>
            <span className="text-[10px] text-slate-400 block mt-0.5">Listos para exportar en el reporte</span>
          </div>
          <div className="p-2.5 bg-emerald-50 text-emerald-600 rounded-xl">
            <CheckCircle2 size={22} />
          </div>
        </div>
      </div>

      {/* Barra de Filtros y Búsqueda */}
      <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-xs flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
          
          {/* Selector de Pestañas Principales */}
          <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl text-xs font-bold overflow-x-auto">
            <button
              onClick={() => { setActiveTab('CURRENT_NEGATIVE'); setPage(1); }}
              className={`px-3 py-1.5 rounded-lg transition-all cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${
                activeTab === 'CURRENT_NEGATIVE'
                  ? 'bg-rose-600 text-white font-black shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <AlertTriangle size={13} />
              <span>Existencias Negativas ({stats.negCount})</span>
            </button>

            <button
              onClick={() => { setActiveTab('HIDDEN_VALLEYS'); setPage(1); }}
              className={`px-3 py-1.5 rounded-lg transition-all cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${
                activeTab === 'HIDDEN_VALLEYS'
                  ? 'bg-amber-600 text-white font-black shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <History size={13} />
              <span>Valles Ocultos ({stats.valleyCount})</span>
            </button>

            <button
              onClick={() => { setActiveTab('ALL_ANOMALIES'); setPage(1); }}
              className={`px-3 py-1.5 rounded-lg transition-all cursor-pointer whitespace-nowrap ${
                activeTab === 'ALL_ANOMALIES'
                  ? 'bg-indigo-600 text-white font-black shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <span>Todos los Casos</span>
            </button>

            <button
              onClick={() => { setActiveTab('ADJUSTED'); setPage(1); }}
              className={`px-3 py-1.5 rounded-lg transition-all cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${
                activeTab === 'ADJUSTED'
                  ? 'bg-emerald-600 text-white font-black shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <CheckCircle2 size={13} />
              <span>Ajustados ({stats.adjustedCount})</span>
            </button>
          </div>

          {/* Búsqueda y Filtro de Proveedor */}
          <div className="flex items-center gap-2 flex-1 md:max-w-md">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-2.5 text-slate-400" size={15} />
              <input
                type="text"
                value={search}
                onChange={e => { setSearch(e.target.value); setPage(1); }}
                placeholder="Buscar por clave, descripción o proveedor..."
                className="w-full pl-9 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white"
              />
            </div>

            {providerOptions.length > 0 && (
              <select
                value={selectedProvider}
                onChange={e => { setSelectedProvider(e.target.value); setPage(1); }}
                className="bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs font-bold text-slate-700 cursor-pointer focus:outline-none focus:ring-2 focus:ring-blue-500 max-w-[140px] truncate"
              >
                <option value="ALL">Todos Proveedores</option>
                {providerOptions.map(p => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </select>
            )}
          </div>
        </div>

      {/* Contenedor Principal: Tabla de Artículos */}
      <div className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden flex flex-col">
        {isLoading ? (
          <div className="p-12 flex flex-col items-center justify-center text-slate-500">
            <Loader2 className="animate-spin text-blue-600 mb-2" size={32} />
            <p className="text-xs font-bold">Cargando base de auditoría y análisis de negativos...</p>
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="p-12 flex flex-col items-center justify-center text-center text-slate-400">
            <CheckCircle2 size={40} className="text-emerald-500 mb-2" />
            <p className="text-sm font-bold text-slate-700">No se encontraron artículos con la condición seleccionada.</p>
            <p className="text-xs text-slate-400 mt-1">Modifica los filtros o el término de búsqueda.</p>
          </div>
        ) : (
          <div className="overflow-x-auto w-full max-h-[650px] overflow-y-auto">
            <table className="w-full text-left text-xs border-collapse min-w-[950px]">
                <thead className="bg-slate-50 text-slate-700 font-bold border-b border-slate-200 sticky top-0 z-10">
                  <tr>
                    <th className="py-2.5 px-3">Clave & Estado</th>
                    <th className="py-2.5 px-3">Descripción</th>
                    <th className="py-2.5 px-3">Proveedor</th>
                    <th className="py-2.5 px-3 text-right">Saldo Sistema</th>
                    <th className="py-2.5 px-3 text-right">Sucursales (Cel / León / Qro)</th>
                    <th className="py-2.5 px-3 text-right">Valle Mínimo</th>
                    <th className="py-2.5 px-3">Diagnóstico / Anomalía</th>
                    <th className="py-2.5 px-3 text-center">Conteo Físico Cuadrado</th>
                    <th className="py-2.5 px-3 text-center">Acción</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {paginatedItems.map(item => {
                    const adj = adjustmentMap.get(item.clave);
                    const isAdjusted = !!adj;

                    return (
                      <tr 
                        key={item.clave} 
                        className={`hover:bg-slate-50/80 transition-colors ${
                          isAdjusted ? 'bg-emerald-50/20' : item.hasNegativeStock ? 'bg-rose-50/20' : ''
                        }`}
                      >
                        {/* Clave & Badge */}
                        <td className="py-2 px-3 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono font-black text-slate-800">
                              {item.clave}
                            </span>
                            {isAdjusted ? (
                              <span className="px-1.5 py-0.5 rounded text-[9px] font-black bg-emerald-100 text-emerald-800 border border-emerald-300">
                                CUADRADO
                              </span>
                            ) : item.hasNegativeStock ? (
                              <span className="px-1.5 py-0.5 rounded text-[9px] font-black bg-rose-100 text-rose-800 border border-rose-300">
                                NEGATIVO
                              </span>
                            ) : (
                              <span className="px-1.5 py-0.5 rounded text-[9px] font-black bg-amber-100 text-amber-800 border border-amber-300">
                                VALLE OCULTO
                              </span>
                            )}
                          </div>
                        </td>

                        {/* Descripción */}
                        <td className="py-2 px-3 max-w-xs truncate text-slate-700 font-medium" title={item.descripcion}>
                          {item.descripcion}
                        </td>

                        {/* Proveedor */}
                        <td className="py-2 px-3 whitespace-nowrap font-mono text-slate-600">
                          {item.proveedor}
                        </td>

                        {/* Saldo Actual */}
                        <td className="py-2 px-3 text-right font-mono font-bold">
                          <span className={item.saldoActual < 0 ? 'text-rose-600 font-black' : 'text-slate-700'}>
                            {item.saldoActual.toLocaleString()}
                          </span>
                        </td>

                        {/* Desglose Sucursales */}
                        <td className="py-2 px-3 text-right font-mono text-[11px] text-slate-500 whitespace-nowrap">
                          <span className={item.stockByBranch?.CELAYA < 0 ? 'text-rose-600 font-bold' : ''}>
                            {item.stockByBranch?.CELAYA ?? 0}
                          </span> / <span className={item.stockByBranch?.LEON < 0 ? 'text-rose-600 font-bold' : ''}>
                            {item.stockByBranch?.LEON ?? 0}
                          </span> / <span className={item.stockByBranch?.QRO < 0 ? 'text-rose-600 font-bold' : ''}>
                            {item.stockByBranch?.QRO ?? 0}
                          </span>
                        </td>

                        {/* Valle Mínimo */}
                        <td className="py-2 px-3 text-right font-mono font-bold text-amber-700 whitespace-nowrap">
                          {item.hasHiddenValley ? (
                            <span>{item.minSaldoValle} <span className="text-[10px] text-slate-400 font-normal">pzas</span></span>
                          ) : (
                            <span className="text-slate-300">-</span>
                          )}
                        </td>

                        {/* Diagnóstico */}
                        <td className="py-2 px-3 text-slate-600 max-w-xs truncate text-[11px]">
                          {item.hasHiddenValley ? (
                            <span className="text-amber-800 font-medium" title={item.anomalyDesc}>
                              {item.anomalyType === 'COMPRA_SOBRE_VALLE' ? 'Compra posterior tapó valle negativo' : (item.anomalyDesc || 'Valle histórico')}
                            </span>
                          ) : (
                            <span className="text-rose-700 font-medium">Existencia actual bajo cero en almacén</span>
                          )}
                        </td>

                        {/* Conteo Físico Cuadrado */}
                        <td className="py-2 px-3 text-center font-mono whitespace-nowrap">
                          {isAdjusted ? (
                            <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-100 text-emerald-800 font-black text-xs">
                              <Check size={12} />
                              <span>{adj.physicalCount} pzas</span>
                              <span className="text-[10px] font-normal text-emerald-700">({adj.adjustmentDate})</span>
                            </div>
                          ) : (
                            <span className="text-slate-300 font-normal italic">Sin ajustar</span>
                          )}
                        </td>

                        {/* Botón de Acción */}
                        <td className="py-2 px-3 text-center whitespace-nowrap">
                          <div className="flex items-center justify-center gap-1">
                            <button
                              onClick={() => handleOpenAuditModal(item)}
                              className={`px-2.5 py-1 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1 ${
                                isAdjusted 
                                  ? 'bg-slate-100 hover:bg-slate-200 text-slate-700' 
                                  : 'bg-blue-600 hover:bg-blue-700 text-white shadow-2xs'
                              }`}
                            >
                              <Calculator size={13} />
                              <span>{isAdjusted ? 'Editar Cuadre' : 'Auditar & Cuadrar'}</span>
                            </button>

                            {isAdjusted && (
                              <button
                                onClick={() => handleDeleteAdjustment(item.clave)}
                                className="p-1 text-slate-400 hover:text-rose-600 rounded-lg cursor-pointer"
                                title="Eliminar ajuste registrado"
                              >
                                <Trash2 size={13} />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Paginación */}
          <div className="p-3 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-600">
            <div className="flex flex-wrap items-center gap-3">
              <div>
                Mostrando <strong className="text-slate-800">{filteredItems.length > 0 ? (page - 1) * pageSize + 1 : 0}</strong> a <strong className="text-slate-800">{Math.min(filteredItems.length, page * pageSize)}</strong> de <strong className="text-slate-800">{filteredItems.length.toLocaleString()}</strong> artículos
              </div>

              <div className="flex items-center gap-1.5 border-l border-slate-200 pl-3">
                <span className="text-slate-500 text-[11px] font-bold">Por página:</span>
                <select
                  value={pageSize}
                  onChange={e => {
                    setPageSize(Number(e.target.value));
                    setPage(1);
                  }}
                  className="bg-white border border-slate-200 rounded-lg px-2 py-1 text-xs font-bold text-slate-700 cursor-pointer focus:outline-none"
                >
                  <option value={15}>15</option>
                  <option value={30}>30</option>
                  <option value={50}>50</option>
                  <option value={100}>100</option>
                </select>
              </div>
            </div>

            <div className="flex items-center gap-1">
              <button
                onClick={() => setPage(1)}
                disabled={page === 1}
                className="p-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                title="Primera página"
              >
                <ChevronsLeft size={16} />
              </button>
              <button
                onClick={() => setPage(p => Math.max(1, p - 1))}
                disabled={page === 1}
                className="p-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                title="Página anterior"
              >
                <ChevronLeft size={16} />
              </button>

              <span className="px-3 font-mono font-bold text-slate-800">
                Pág. {page} / {totalPages}
              </span>

              <button
                onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                disabled={page === totalPages}
                className="p-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                title="Página siguiente"
              >
                <ChevronRight size={16} />
              </button>
              <button
                onClick={() => setPage(totalPages)}
                disabled={page === totalPages}
                className="p-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                title="Última página"
              >
                <ChevronsRight size={16} />
              </button>
            </div>
          </div>
        </div>

      {/* MODAL / ESPACIO DE TRABAJO: AUDITORÍA Y CUADRE FÍSICO ARTÍCULO POR ARTÍCULO */}
      {selectedItem && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 md:p-6 z-50 animate-fadeIn">
          <div className="bg-white rounded-3xl shadow-2xl max-w-4xl w-full max-h-[92vh] flex flex-col overflow-hidden border border-slate-200">
            
            {/* Modal Header */}
            <div className="p-4 md:p-5 bg-gradient-to-r from-slate-900 via-slate-800 to-slate-900 text-white flex items-start justify-between gap-3 shrink-0">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="px-2.5 py-0.5 bg-blue-500/30 border border-blue-400/40 text-blue-200 font-mono font-black text-xs rounded-xl">
                    {selectedItem.clave}
                  </span>
                  <span className="text-xs text-slate-300 font-bold">
                    Proveedor: {selectedItem.proveedor}
                  </span>
                  <button
                    onClick={() => openArticle360(selectedItem.clave)}
                    className="px-2 py-0.5 bg-indigo-500/30 hover:bg-indigo-500/50 border border-indigo-400/40 text-indigo-200 rounded-lg text-[11px] font-bold flex items-center gap-1 transition-all cursor-pointer"
                    title="Abrir Ficha 360° completa"
                  >
                    <ExternalLink size={12} />
                    <span>Ver en CAD / 360°</span>
                  </button>
                </div>
                <h3 className="text-base md:text-lg font-black text-white mt-1.5 line-clamp-1">
                  {selectedItem.descripcion}
                </h3>
              </div>

              <button
                onClick={() => setSelectedItem(null)}
                className="p-2 text-slate-400 hover:text-white rounded-full hover:bg-white/10 transition-colors cursor-pointer"
              >
                ✕
              </button>
            </div>

            {/* Pestañas del Modal: Formulario de Cuadre vs Línea de Tiempo de Kardex */}
            <div className="flex items-center gap-2 px-5 pt-3 bg-slate-50 border-b border-slate-200 shrink-0 text-xs font-bold">
              <button
                onClick={() => setDetailTab('ADJUST')}
                className={`py-2 px-3 border-b-2 transition-all cursor-pointer flex items-center gap-1.5 ${
                  detailTab === 'ADJUST'
                    ? 'border-blue-600 text-blue-700 font-black bg-white rounded-t-xl'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <Calculator size={14} />
                <span>Formulario de Cuadre Físico</span>
              </button>

              <button
                onClick={() => setDetailTab('TIMELINE')}
                className={`py-2 px-3 border-b-2 transition-all cursor-pointer flex items-center gap-1.5 ${
                  detailTab === 'TIMELINE'
                    ? 'border-blue-600 text-blue-700 font-black bg-white rounded-t-xl'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <History size={14} />
                <span>Historial de Movimientos Kardex ({itemMovements.length})</span>
              </button>
            </div>

            {/* Modal Body */}
            <div className="flex-1 overflow-y-auto p-4 md:p-6 space-y-4">
              {detailTab === 'ADJUST' ? (
                <div className="space-y-4">
                  
                  {/* Tarjetas Diagnósticas de la Anomalía */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                    <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200">
                      <span className="text-slate-400 block font-semibold text-[10px] uppercase">Saldo Sistema Actual</span>
                      <span className={`text-lg font-black font-mono mt-0.5 block ${selectedItem.saldoActual < 0 ? 'text-rose-600' : 'text-slate-800'}`}>
                        {selectedItem.saldoActual} <span className="text-xs font-normal text-slate-400">pzas</span>
                      </span>
                    </div>

                    <div className="p-3 bg-amber-50/60 rounded-2xl border border-amber-200">
                      <span className="text-amber-700 block font-semibold text-[10px] uppercase">Valle Negativo Mínimo</span>
                      <span className="text-lg font-black font-mono text-amber-900 mt-0.5 block">
                        {selectedItem.hasHiddenValley ? selectedItem.minSaldoValle : '-'} <span className="text-xs font-normal text-amber-700">pzas</span>
                      </span>
                    </div>

                    <div className="p-3 bg-purple-50/60 rounded-2xl border border-purple-200">
                      <span className="text-purple-700 block font-semibold text-[10px] uppercase">Desfase / Offset Detectado</span>
                      <span className="text-lg font-black font-mono text-purple-900 mt-0.5 block">
                        +{selectedItem.ajusteOffset} <span className="text-xs font-normal text-purple-700">pzas</span>
                      </span>
                    </div>

                    <div className="p-3 bg-emerald-50/60 rounded-2xl border border-emerald-200">
                      <span className="text-emerald-700 block font-semibold text-[10px] uppercase">Físico Calibrado Sugerido</span>
                      <span className="text-lg font-black font-mono text-emerald-900 mt-0.5 block">
                        {selectedItem.saldoCalibradoReal} <span className="text-xs font-normal text-emerald-700">pzas</span>
                      </span>
                    </div>
                  </div>

                  {/* Explicación didáctica del descuadre */}
                  <div className="p-3.5 bg-blue-50/60 border border-blue-200 rounded-2xl text-xs text-blue-900 space-y-1">
                    <div className="font-bold flex items-center gap-1.5">
                      <HelpCircle size={15} className="text-blue-600" />
                      Diagnóstico Forense de este Artículo:
                    </div>
                    <p className="text-blue-800 text-[11px] leading-relaxed">
                      {selectedItem.hasHiddenValley ? (
                        <>
                          Este artículo experimentó un <strong>valle negativo histórico de {selectedItem.minSaldoValle} piezas</strong> provocado por salidas registradas antes del ingreso formal de la compra al sistema. Una compra posterior ingresó y "tapó" el negativo, pero generó un desfase en el saldo.
                        </>
                      ) : (
                        <>
                          Este artículo actualmente figura con <strong>saldo negativo ({selectedItem.saldoActual} piezas)</strong> en el sistema, lo cual viola la realidad física. Es indispensable registrar el conteo físico verificado en anaquel para restituir la integridad del inventario.
                        </>
                      )}
                    </p>
                  </div>

                  {/* Formulario de Conciliación */}
                  <div className="bg-white border border-slate-200 rounded-2xl p-4 md:p-5 space-y-4">
                    <h4 className="font-black text-slate-800 text-sm flex items-center gap-1.5 pb-2 border-b border-slate-100">
                      <Edit3 size={16} className="text-blue-600" />
                      Registro del Conteo Físico y Fecha de Ajuste
                    </h4>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                      {/* Conteo Físico Real */}
                      <div>
                        <label className="block font-bold text-slate-700 mb-1">
                          Conteo Físico Real en Almacén <span className="text-rose-500">*</span>
                        </label>
                        <input
                          type="number"
                          value={physicalCount}
                          onChange={e => setPhysicalCount(e.target.value)}
                          className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl font-mono text-sm font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white"
                          placeholder="Ej: 5"
                        />
                        <span className="text-[10px] text-slate-400 mt-0.5 block">
                          Piezas contadas en el anaquel o bodega
                        </span>
                      </div>

                      {/* Fecha del Movimiento / Ajuste */}
                      <div>
                        <label className="block font-bold text-slate-700 mb-1">
                          Fecha del Movimiento / Ajuste <span className="text-rose-500">*</span>
                        </label>
                        <input
                          type="date"
                          value={adjustmentDate}
                          onChange={e => setAdjustmentDate(e.target.value)}
                          className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl font-mono text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white"
                        />
                        <span className="text-[10px] text-slate-400 mt-0.5 block">
                          Fecha a la que se imputará la corrección
                        </span>
                      </div>

                      {/* Sucursal */}
                      <div>
                        <label className="block font-bold text-slate-700 mb-1">
                          Sucursal Afectada
                        </label>
                        <select
                          value={adjustmentBranch}
                          onChange={e => setAdjustmentBranch(e.target.value)}
                          className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white cursor-pointer"
                        >
                          <option value="CELAYA">Bodega Celaya (Central)</option>
                          <option value="LEON">Bodega León</option>
                          <option value="QUERETARO">Bodega Querétaro</option>
                        </select>
                        <span className="text-[10px] text-slate-400 mt-0.5 block">
                          Plaza donde se efectuó el conteo
                        </span>
                      </div>

                      {/* Causa del Descuadre */}
                      <div>
                        <label className="block font-bold text-slate-700 mb-1">
                          Causa Identificada del Descuadre
                        </label>
                        <select
                          value={adjustmentCause}
                          onChange={e => setAdjustmentCause(e.target.value)}
                          className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white cursor-pointer"
                        >
                          <option value="COMPRA_TARDIA">Entrada física antes de factura ERP (Compra sobre Valle)</option>
                          <option value="CONTEO_FISICO">Diferencia de inventario en conteo físico</option>
                          <option value="SALIDA_DUPLICADA">Salida o remisión duplicada / errónea</option>
                          <option value="MERMA_NO_REGISTRADA">Merma o merma física no reportada</option>
                          <option value="OTRO">Ajuste manual de auditoría</option>
                        </select>
                      </div>

                      {/* Auditor / Responsable */}
                      <div>
                        <label className="block font-bold text-slate-700 mb-1">
                          Auditor / Responsable
                        </label>
                        <input
                          type="text"
                          value={auditorName}
                          onChange={e => setAuditorName(e.target.value)}
                          className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white"
                          placeholder="Nombre del auditor"
                        />
                      </div>

                      {/* Cálculo de Diferencia Resultante */}
                      <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl flex flex-col justify-center">
                        <span className="text-[10px] font-bold text-slate-500 uppercase block">
                          Diferencia a Ajustar (+ / -)
                        </span>
                        <div className="text-base font-black font-mono mt-0.5">
                          {(() => {
                            const parsed = parseFloat(physicalCount);
                            if (isNaN(parsed)) return <span className="text-slate-400">-</span>;
                            const diff = parsed - selectedItem.saldoActual;
                            return (
                              <span className={diff >= 0 ? 'text-emerald-600' : 'text-rose-600'}>
                                {diff >= 0 ? `+${diff}` : diff} pzas
                              </span>
                            );
                          })()}
                        </div>
                        <span className="text-[10px] text-slate-400">
                          (Físico {physicalCount || 0} - Sistema {selectedItem.saldoActual})
                        </span>
                      </div>
                    </div>

                    {/* Observaciones / Justificación */}
                    <div>
                      <label className="block font-bold text-slate-700 mb-1 text-xs">
                        Observaciones y Justificación de Auditoría
                      </label>
                      <textarea
                        rows={2}
                        value={adjustmentNotes}
                        onChange={e => setAdjustmentNotes(e.target.value)}
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white"
                        placeholder="Describe el motivo del ajuste y referencias a facturas o conteos..."
                      />
                    </div>
                  </div>
                </div>
              ) : (
                /* Tab 2: Historial de Movimientos de Kardex */
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-slate-700">
                      Línea de Tiempo Transaccional ({itemMovements.length} movimientos):
                    </span>
                    <span className="text-slate-400 text-[11px]">
                      Las filas en rojo indican saldo bajo cero; en verde, compras que cubrieron el valle.
                    </span>
                  </div>

                  {isLoadingMovements ? (
                    <div className="p-8 text-center text-slate-500">
                      <Loader2 className="animate-spin text-blue-600 mx-auto mb-2" size={24} />
                      <p className="text-xs">Cargando transacciones de Kardex...</p>
                    </div>
                  ) : itemMovements.length === 0 ? (
                    <div className="p-6 bg-slate-50 rounded-2xl border border-slate-200 text-center text-slate-400 text-xs">
                      No se encontraron movimientos registrados en la cronología de este artículo.
                    </div>
                  ) : (
                    <div className="overflow-x-auto rounded-2xl border border-slate-200 max-h-96">
                      <table className="w-full text-xs text-left">
                        <thead className="bg-slate-100 text-slate-700 font-bold border-b border-slate-200 sticky top-0">
                          <tr>
                            <th className="py-2 px-3">Fecha</th>
                            <th className="py-2 px-3">Documento / Folio</th>
                            <th className="py-2 px-3">Tipo</th>
                            <th className="py-2 px-3 text-right">Entrada</th>
                            <th className="py-2 px-3 text-right">Salida</th>
                            <th className="py-2 px-3 text-right">Saldo Kardex</th>
                            <th className="py-2 px-3">Destino / Observación</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 font-mono">
                          {itemMovements.map((m, idx) => {
                            const isNeg = (m.real ?? 0) < 0;
                            const isEntry = (m.e ?? 0) > 0;

                            return (
                              <tr 
                                key={idx} 
                                className={`hover:bg-slate-50 transition-colors ${
                                  isNeg ? 'bg-rose-50 text-rose-900 font-bold' : isEntry ? 'bg-emerald-50/40' : ''
                                }`}
                              >
                                <td className="py-1.5 px-3 whitespace-nowrap">{m.f || '-'}</td>
                                <td className="py-1.5 px-3 whitespace-nowrap">{m.doc || m.fol || '-'}</td>
                                <td className="py-1.5 px-3 font-sans text-[11px]">
                                  {isEntry ? 'ENTRADA' : 'SALIDA'}
                                </td>
                                <td className="py-1.5 px-3 text-right text-emerald-700 font-bold">
                                  {m.e > 0 ? `+${m.e}` : '-'}
                                </td>
                                <td className="py-1.5 px-3 text-right text-rose-700 font-bold">
                                  {m.s > 0 ? `-${m.s}` : '-'}
                                </td>
                                <td className={`py-1.5 px-3 text-right font-black ${isNeg ? 'text-rose-600' : 'text-slate-800'}`}>
                                  {m.real ?? '-'}
                                </td>
                                <td className="py-1.5 px-3 font-sans text-slate-500 text-[11px] truncate max-w-xs">
                                  {m.dest || m.orig || '-'}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="p-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-3 shrink-0">
              <button
                onClick={() => setSelectedItem(null)}
                className="px-4 py-2 bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 rounded-xl text-xs font-bold transition-all cursor-pointer"
              >
                Cancelar
              </button>

              <div className="flex items-center gap-2">
                <button
                  onClick={handleSaveAdjustment}
                  className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 active:scale-95 text-white rounded-xl text-xs font-black shadow-md flex items-center gap-1.5 transition-all cursor-pointer"
                >
                  <Check size={16} />
                  <span>Guardar y Cuadrar Ajuste Físico</span>
                </button>
              </div>
            </div>

          </div>
        </div>
      )}
    </div>
  );
};
