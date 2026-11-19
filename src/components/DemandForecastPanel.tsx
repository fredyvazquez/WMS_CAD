import React, { useState, useMemo, useRef, useEffect } from 'react';
import { useStore } from '../store/useStore';
import { useAnalyzerStore } from '../store/useAnalyzerStore';
import { type ForecastResult } from '../utils/forecastingEngine';
import { calculateForecastWorker } from '../hooks/useAnalyticsWorker';
import { DemandForecastChart } from './DemandForecastChart';
import { getCachedKardexTimeline, setCachedKardexTimeline } from '../utils/analyzerDb';
import type { InventoryRecord } from '../types';
import { 
  TrendingUp, Search, Sparkles, BarChart3, 
  Flame, Package, Globe, Warehouse, X, 
  Loader2, History, ShieldCheck, ArrowDownLeft,
  Truck, Store, ExternalLink, Calendar, ChevronDown,
  ChevronUp, SlidersHorizontal, CheckCircle2
} from 'lucide-react';

// Caché en memoria para evitar relecturas innecesarias de JSON/IndexedDB
let memoryTimelineCache: Record<string, any[]> | null = null;

export const DemandForecastPanel: React.FC = () => {
  const masterArticles = useStore(state => state.articles);
  const openArticle360 = useStore(state => state.openArticle360);
  const records = useAnalyzerStore(state => state.inventoryRecords);
  const datasetScope = useAnalyzerStore(state => state.datasetScope);
  const setDatasetScope = useAnalyzerStore(state => state.setDatasetScope);
  const isLoadingKardex = useAnalyzerStore(state => state.isLoadingKardex);

  const [search, setSearch] = useState('');
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [selectedArticleId, setSelectedArticleId] = useState<string>('');
  const [forecastHorizon, setForecastHorizon] = useState<number>(12);
  const [activeModel, setActiveModel] = useState<'seasonalHoltWinters' | 'movingAverage' | 'exponentialSmoothing' | 'all'>('seasonalHoltWinters');

  // Parámetros avanzados de análisis histórico y horizonte multianual
  const [historySpanMonths, setHistorySpanMonths] = useState<number>(24); // 12, 24, 36, 60 o 999 (todos)
  const [demandType, setDemandType] = useState<'TOTAL' | 'LOCAL' | 'TRANSFERS'>('TOTAL');
  const [isAnnualTableExpanded, setIsAnnualTableExpanded] = useState<boolean>(true);

  // Carga de timeline de Kardex con persistencia IndexedDB y memoria
  const [timelineData, setTimelineData] = useState<Record<string, any[]> | null>(memoryTimelineCache);
  const [isLoadingTimeline, setIsLoadingTimeline] = useState<boolean>(!memoryTimelineCache);

  useEffect(() => {
    if (memoryTimelineCache) {
      setTimelineData(memoryTimelineCache);
      setIsLoadingTimeline(false);
      return;
    }

    let isMounted = true;
    const loadKardex = async () => {
      setIsLoadingTimeline(true);
      try {
        const cached = await getCachedKardexTimeline();
        if (cached && Object.keys(cached).length > 0) {
          memoryTimelineCache = cached;
          if (isMounted) {
            setTimelineData(cached);
            setIsLoadingTimeline(false);
          }
          return;
        }

        const res = await fetch('/kardex_timeline.json');
        if (res.ok) {
          const data = await res.json();
          memoryTimelineCache = data;
          if (isMounted) {
            setTimelineData(data);
            setIsLoadingTimeline(false);
          }
          await setCachedKardexTimeline(data);
        }
      } catch (err) {
        console.warn('Error al cargar kardex timeline en pronósticos:', err);
        if (isMounted) setIsLoadingTimeline(false);
      }
    };

    loadKardex();
    return () => { isMounted = false; };
  }, []);

  const searchContainerRef = useRef<HTMLDivElement>(null);

  // Cerrar dropdown al hacer clic fuera
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (searchContainerRef.current && !searchContainerRef.current.contains(e.target as Node)) {
        setIsSearchOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Construir registro temporal a partir del catálogo maestro de 57k si no está en records
  const buildRecordFromMaster = (artId: string): InventoryRecord | null => {
    const art = masterArticles.find(a => a.id === artId);
    if (!art) return null;

    const celaya = art.stock?.CELAYA || 0;
    const leon = art.stock?.LEON || 0;
    const qro = art.stock?.QRO || 0;
    const totalStock = art.stock?.EXISTENCIA ?? (celaya + leon + qro);

    return {
      id: art.id,
      description: art.description || 'Sin descripción',
      provider: art.provider || art.id.substring(0, 4),
      providerName: art.provider ? `PROVEEDOR ${art.provider}` : `PROVEEDOR ${art.id.substring(0, 4)}`,
      category: art.category || art.dpto || 'GENERAL',
      warehouseId: art.warehouseType || 'ALMACEN',
      rackLocation: '',
      initialStock: totalStock,
      entries: 0,
      exits: 0,
      theoreticalStock: totalStock,
      physicalStock: totalStock,
      stockByBranch: art.stock || {},
      lastRevision: art.lastRevision || '',
      leadTimeDays: 14,
      safetyStock: Math.max(1, Math.round(Math.abs(totalStock) * 0.1)),
      reorderPoint: Math.max(2, Math.round(Math.abs(totalStock) * 0.2)),
      minStock: Math.max(1, Math.round(Math.abs(totalStock) * 0.15)),
      maxStock: Math.max(5, Math.round(Math.abs(totalStock) * 0.5)),
      rotation: 0,
      daysOfInventory: 0,
      unitCost: 0,
      unitPrice: 0,
      annualSalesUnits: 0,
      avgDailyDemand: 0,
      abcCategory: 'C',
      stockStatus: totalStock > 0 ? 'OPTIMAL' : 'REORDER',
      monthlySales: []
    };
  };

  // Artículo activo
  const activeRecord = useMemo<InventoryRecord | null>(() => {
    if (selectedArticleId) {
      const fromRecords = records.find(r => r.id === selectedArticleId);
      if (fromRecords) return fromRecords;

      const fromMaster = buildRecordFromMaster(selectedArticleId);
      if (fromMaster) return fromMaster;
    }

    // Default: primer artículo con ventas
    const withSales = records.find(r => (r.annualSalesUnits || r.exits || 0) > 0);
    return withSales || records[0] || (masterArticles.length > 0 ? buildRecordFromMaster(masterArticles[0].id) : null);
  }, [records, selectedArticleId, masterArticles]);

  // Artículos con mayor movimiento sugeridos para pruebas rápidas
  const topSuggestedArticles = useMemo(() => {
    return [...records]
      .filter(r => (r.annualSalesUnits || r.exits || 0) > 0)
      .sort((a, b) => (b.annualSalesUnits || b.exits || 0) - (a.annualSalesUnits || a.exits || 0))
      .slice(0, 7);
  }, [records]);

  // Búsqueda UNIVERSAL (En records de análisis + Catálogo Maestro de 57k)
  const searchResults = useMemo(() => {
    if (!search.trim()) return [];
    const q = search.toLowerCase().trim();

    // 1. Coincidencias en los registros activos en memoria
    const matchedRecords = records.filter(r => 
      r.id.toLowerCase().includes(q) || 
      (r.description && r.description.toLowerCase().includes(q))
    );

    // 2. Si hay pocos resultados o se busca algo fuera de almacén, buscar en el catálogo de 57k
    const existingIds = new Set(matchedRecords.map(r => r.id));
    const matchedFromMaster: { record: InventoryRecord; fromMasterCatalog: boolean }[] = [];

    matchedRecords.slice(0, 15).forEach(r => {
      matchedFromMaster.push({ record: r, fromMasterCatalog: false });
    });

    if (matchedFromMaster.length < 15 && masterArticles.length > 0) {
      for (const a of masterArticles) {
        if (matchedFromMaster.length >= 15) break;
        if (!existingIds.has(a.id) && (a.id.toLowerCase().includes(q) || (a.description && a.description.toLowerCase().includes(q)))) {
          const synth = buildRecordFromMaster(a.id);
          if (synth) {
            existingIds.add(a.id);
            matchedFromMaster.push({ record: synth, fromMasterCatalog: true });
          }
        }
      }
    }

    return matchedFromMaster;
  }, [records, masterArticles, search]);

  // Manejador de selección de artículo
  const handleSelectArticle = (artId: string, fromMasterCatalog: boolean) => {
    setSelectedArticleId(artId);
    setSearch('');
    setIsSearchOpen(false);

    // Si el artículo proviene del catálogo general y estamos en modo almacén,
    // cambiar al catálogo completo para cargar su historial mensual y analíticas completas
    if (fromMasterCatalog && datasetScope !== 'FULL_CATALOG') {
      setDatasetScope('FULL_CATALOG');
    }
  };

  // Obtener movimientos de Kardex para el artículo seleccionado
  const cleanSku = activeRecord?.id?.trim().toUpperCase() || '';
  const articleMovements = useMemo(() => {
    if (!cleanSku || !timelineData) return [];
    return timelineData[cleanSku] || [];
  }, [cleanSku, timelineData]);

  // Generar cálculo de pronósticos y resumen histórico multianual en Web Worker
  const [forecastData, setForecastData] = useState<ForecastResult | null>(null);

  useEffect(() => {
    let active = true;
    if (!activeRecord) {
      setForecastData(null);
      return;
    }

    calculateForecastWorker(
      activeRecord,
      articleMovements,
      forecastHorizon,
      historySpanMonths,
      demandType
    )
      .then((res) => {
        if (active) setForecastData(res);
      })
      .catch((err) => {
        console.warn('⚠️ [DemandForecastPanel] Error en worker:', err);
      });

    return () => {
      active = false;
    };
  }, [activeRecord, articleMovements, forecastHorizon, historySpanMonths, demandType]);

  // Modelo a mostrar en las tarjetas de desglose
  const displayModel = activeModel === 'all' ? 'seasonalHoltWinters' : activeModel;
  const summary = forecastData?.historicalSummary;

  return (
    <div className="p-4 md:p-6 space-y-5 bg-slate-50 min-h-full">
      {/* Header y Buscador Universal */}
      <div className="bg-white border border-slate-200/90 rounded-3xl p-5 shadow-2xs">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="p-2.5 bg-blue-600 text-white rounded-2xl shadow-sm shrink-0 mt-0.5">
              <TrendingUp size={24} />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-xl md:text-2xl font-black text-slate-800 tracking-tight">
                  Pronósticos de Demanda y Análisis Histórico Multianual
                </h1>
                <span className="px-2 py-0.5 bg-blue-50 border border-blue-200 text-blue-700 font-mono text-[11px] font-bold rounded-lg">
                  {records.length.toLocaleString()} Artículos en memoria
                </span>
                {articleMovements.length > 0 && (
                  <span className="px-2 py-0.5 bg-emerald-50 border border-emerald-200 text-emerald-700 font-mono text-[11px] font-bold rounded-lg flex items-center gap-1">
                    <CheckCircle2 size={12} />
                    {articleMovements.length} transacciones auditadas
                  </span>
                )}
              </div>
              <p className="text-xs md:text-sm text-slate-500 mt-1 max-w-3xl">
                Curva de demanda histórica conectada en tiempo real con proyección futura (Holt-Winters, medias móviles y bandas de variabilidad). Diferenciación estricta entre ventas locales y traspasos a sucursales foráneas.
              </p>
            </div>
          </div>

          {/* Selector de Catálogo (Almacén vs Todo el Catálogo) */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-2xl text-xs font-bold border border-slate-200/60">
              <button
                onClick={() => setDatasetScope('WAREHOUSE')}
                disabled={isLoadingKardex}
                className={`px-3 py-1.5 rounded-xl transition-all cursor-pointer flex items-center gap-1.5 ${
                  datasetScope === 'WAREHOUSE'
                    ? 'bg-white text-blue-700 shadow-2xs font-black'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
                title="Catálogo especializado de Almacén y Ferretería (3,628 artículos)"
              >
                <Warehouse size={14} className={datasetScope === 'WAREHOUSE' ? 'text-blue-600' : ''} />
                <span>Almacén (3.6k)</span>
              </button>

              <button
                onClick={() => setDatasetScope('FULL_CATALOG')}
                disabled={isLoadingKardex}
                className={`px-3 py-1.5 rounded-xl transition-all cursor-pointer flex items-center gap-1.5 ${
                  datasetScope === 'FULL_CATALOG'
                    ? 'bg-white text-indigo-700 shadow-2xs font-black'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
                title="Catálogo maestro completo de toda la empresa (57,198 artículos)"
              >
                <Globe size={14} className={datasetScope === 'FULL_CATALOG' ? 'text-indigo-600' : ''} />
                <span>Catálogo Completo (57k)</span>
              </button>
            </div>
          </div>
        </div>

        {/* Barra de Búsqueda Universal de Artículos */}
        <div className="mt-4 pt-4 border-t border-slate-100 flex flex-col md:flex-row items-stretch md:items-center gap-3">
          <div ref={searchContainerRef} className="relative flex-1">
            <Search className="absolute left-3.5 top-3 text-slate-400" size={18} />
            <input
              type="text"
              placeholder="Buscar cualquier artículo por clave (ej. 864H040090, 890D010405) o descripción..."
              value={search}
              onFocus={() => setIsSearchOpen(true)}
              onChange={(e) => {
                setSearch(e.target.value);
                setIsSearchOpen(true);
              }}
              className="w-full pl-11 pr-10 py-2.5 bg-slate-50 border border-slate-300 rounded-2xl text-xs md:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white shadow-2xs font-medium transition-all"
            />
            {search && (
              <button
                onClick={() => {
                  setSearch('');
                  setIsSearchOpen(false);
                }}
                className="absolute right-3 top-2.5 p-1 text-slate-400 hover:text-slate-600 rounded-full cursor-pointer"
              >
                <X size={15} />
              </button>
            )}

            {/* Dropdown de Resultados de Búsqueda */}
            {isSearchOpen && search.trim().length > 0 && (
              <div className="absolute left-0 right-0 top-12 bg-white border border-slate-200 rounded-2xl shadow-xl z-50 max-h-80 overflow-y-auto divide-y divide-slate-100">
                <div className="p-2.5 bg-slate-50/80 px-3 text-[11px] font-bold text-slate-500 flex items-center justify-between">
                  <span>Resultados para "{search}" ({searchResults.length})</span>
                  <span className="text-slate-400 font-normal">Buscando en 57,215 artículos</span>
                </div>

                {searchResults.length > 0 ? (
                  searchResults.map(({ record: r, fromMasterCatalog }) => (
                    <div
                      key={r.id}
                      onClick={() => handleSelectArticle(r.id, fromMasterCatalog)}
                      className="p-3 hover:bg-blue-50/80 cursor-pointer flex items-center justify-between text-xs transition-colors group"
                    >
                      <div className="min-w-0 pr-3 flex-1">
                        <div className="flex items-center gap-2 mb-0.5">
                          <span className="font-mono font-black text-slate-800 group-hover:text-blue-600 transition-colors">
                            {r.id}
                          </span>
                          {fromMasterCatalog ? (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                              Catálogo 57k
                            </span>
                          ) : (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                              Almacén
                            </span>
                          )}
                          <span className="text-[10px] text-slate-400 truncate">
                            {r.providerName || r.provider}
                          </span>
                        </div>
                        <p className="text-slate-600 truncate text-[11px] font-medium">{r.description}</p>
                      </div>

                      <div className="text-right shrink-0">
                        <span className="px-2 py-0.5 bg-slate-100 group-hover:bg-blue-100 rounded text-slate-700 font-mono text-[11px] font-bold block">
                          Stock: {Math.round(r.physicalStock || r.theoreticalStock || 0).toLocaleString()} pzas
                        </span>
                        {(r.annualSalesUnits || r.exits || 0) > 0 && (
                          <span className="text-[10px] text-blue-600 font-mono font-semibold block mt-0.5">
                            Ventas: {Math.round(r.annualSalesUnits || r.exits || 0).toLocaleString()}
                          </span>
                        )}
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="p-4 text-center text-slate-400 text-xs">
                    No se encontraron artículos con la clave o texto ingresado.
                  </div>
                )}
              </div>
            )}
          </div>

          {(isLoadingKardex || isLoadingTimeline) && (
            <div className="flex items-center gap-2 px-3 py-2 bg-blue-50 text-blue-700 rounded-2xl text-xs font-bold border border-blue-200 animate-pulse shrink-0">
              <Loader2 className="animate-spin" size={15} />
              <span>{isLoadingTimeline ? 'Cargando Kardex Multianual...' : 'Cargando catálogo...'}</span>
            </div>
          )}
        </div>
      </div>

      {/* Artículos Frecuentes de Alta Rotación */}
      {topSuggestedArticles.length > 0 && (
        <div className="bg-white border border-slate-200/90 rounded-3xl p-4 shadow-2xs">
          <div className="flex items-center justify-between gap-3 mb-2.5">
            <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
              <Package size={15} className="text-blue-600" />
              Artículos sugeridos con alto movimiento:
            </span>
            <span className="text-[11px] text-slate-400 hidden sm:inline">
              Haz clic en cualquier clave para graficar y auditar de inmediato
            </span>
          </div>

          <div className="flex items-center gap-2 overflow-x-auto py-1 px-0.5 scrollbar-thin">
            {topSuggestedArticles.map(art => (
              <button
                key={art.id}
                onClick={() => {
                  setSelectedArticleId(art.id);
                  setSearch('');
                }}
                className={`px-3 py-2 rounded-2xl text-xs font-mono font-bold transition-all shrink-0 cursor-pointer flex items-center gap-2 ${
                  activeRecord?.id === art.id 
                    ? 'bg-blue-600 text-white shadow-sm ring-2 ring-blue-400/40' 
                    : 'bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700'
                }`}
              >
                <span>{art.id}</span>
                <span className={`text-[10px] font-sans font-semibold px-2 py-0.5 rounded-lg ${
                  activeRecord?.id === art.id ? 'bg-blue-700 text-white' : 'bg-white border border-slate-200 text-slate-600'
                }`}>
                  {Math.round(art.annualSalesUnits || art.exits || 0).toLocaleString()} pzas
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Contenido Principal del Pronóstico y Auditoría */}
      {activeRecord && forecastData ? (
        <div className="space-y-5 pb-16">
          {/* Ficha del Artículo Activo y Controles de Proyección */}
          <div className="bg-white border border-slate-200 rounded-3xl p-5 shadow-2xs space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="px-3 py-1 bg-blue-100 text-blue-800 font-mono font-black text-xs rounded-xl shadow-2xs">
                    {activeRecord.id}
                  </span>
                  <span className="px-3 py-1 bg-slate-100 text-slate-700 font-bold text-xs rounded-xl border border-slate-200">
                    Proveedor: {activeRecord.providerName || activeRecord.provider}
                  </span>
                  <span className={`px-3 py-1 rounded-xl text-xs font-black ${
                    activeRecord.abcCategory === 'A' ? 'bg-emerald-100 text-emerald-800 border border-emerald-300' :
                    activeRecord.abcCategory === 'B' ? 'bg-amber-100 text-amber-800 border border-amber-300' :
                    'bg-slate-100 text-slate-700 border border-slate-200'
                  }`}>
                    Clase ABC: {activeRecord.abcCategory || 'C'}
                  </span>
                  {activeRecord.category && (
                    <span className="px-2.5 py-1 bg-slate-50 text-slate-500 font-semibold text-[11px] rounded-xl border border-slate-200">
                      {activeRecord.category}
                    </span>
                  )}

                  <button
                    onClick={() => openArticle360(activeRecord.id)}
                    className="px-2.5 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold text-[11px] rounded-xl border border-indigo-200 flex items-center gap-1 transition-all cursor-pointer shadow-2xs"
                    title="Abrir Ficha Conectada 360° con ubicación CAD, compras y requisiciones"
                  >
                    <ExternalLink size={12} />
                    <span>Ficha Conectada 360°</span>
                  </button>
                </div>

                <h2 className="text-lg md:text-xl font-black text-slate-800 mt-2.5 tracking-tight">
                  {activeRecord.description}
                </h2>
              </div>

              {/* Selector de Horizonte Futuro */}
              <div className="flex items-center gap-2 shrink-0">
                <span className="text-xs text-slate-400 font-bold">Horizonte Futuro:</span>
                <select
                  value={forecastHorizon}
                  onChange={(e) => setForecastHorizon(Number(e.target.value))}
                  className="bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold text-slate-700 shadow-2xs cursor-pointer focus:ring-2 focus:ring-blue-500"
                >
                  <option value={3}>3 Meses Futuros</option>
                  <option value={6}>6 Meses Futuros</option>
                  <option value={12}>12 Meses Futuros (Año Completo)</option>
                </select>
              </div>
            </div>

            {/* BARRA DE CONTROL DE PARÁMETROS: VENTANA HISTÓRICA Y TIPO DE DEMANDA */}
            <div className="pt-3 border-t border-slate-100 flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3 bg-slate-50/70 p-3 rounded-2xl border border-slate-200/80">
              {/* Selector de Ventana Histórica */}
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold text-slate-600 flex items-center gap-1.5">
                  <Calendar size={14} className="text-blue-600" />
                  Ventana Histórica:
                </span>
                <div className="flex items-center gap-1 bg-white p-1 rounded-xl border border-slate-200 shadow-2xs text-xs font-bold">
                  {[
                    { label: '12M (1 Año)', value: 12 },
                    { label: '24M (2 Años)', value: 24 },
                    { label: '36M (3 Años)', value: 36 },
                    { label: '5 Años (60M)', value: 60 },
                    { label: 'Histórico Completo (2015-2026)', value: 999 },
                  ].map(opt => (
                    <button
                      key={opt.value}
                      onClick={() => setHistorySpanMonths(opt.value)}
                      className={`px-2.5 py-1 rounded-lg transition-all cursor-pointer text-xs ${
                        historySpanMonths === opt.value
                          ? 'bg-blue-600 text-white font-black shadow-xs'
                          : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Selector de Qué Demanda Graficar y Proyectar */}
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold text-slate-600 flex items-center gap-1.5">
                  <SlidersHorizontal size={14} className="text-indigo-600" />
                  Proyectar Demanda:
                </span>
                <div className="flex items-center gap-1 bg-white p-1 rounded-xl border border-slate-200 shadow-2xs text-xs font-bold">
                  <button
                    onClick={() => setDemandType('TOTAL')}
                    className={`px-2.5 py-1 rounded-lg transition-all cursor-pointer flex items-center gap-1 text-xs ${
                      demandType === 'TOTAL'
                        ? 'bg-indigo-600 text-white font-black shadow-xs'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                    }`}
                    title="Ventas mostrador + Traspasos a otras sucursales"
                  >
                    <span>Total (Vtas + Trasp)</span>
                  </button>

                  <button
                    onClick={() => setDemandType('LOCAL')}
                    className={`px-2.5 py-1 rounded-lg transition-all cursor-pointer flex items-center gap-1 text-xs ${
                      demandType === 'LOCAL'
                        ? 'bg-blue-600 text-white font-black shadow-xs'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                    }`}
                    title="Solo ventas locales efectuadas en la plaza"
                  >
                    <Store size={12} />
                    <span>Solo Ventas Plaza</span>
                  </button>

                  <button
                    onClick={() => setDemandType('TRANSFERS')}
                    className={`px-2.5 py-1 rounded-lg transition-all cursor-pointer flex items-center gap-1 text-xs ${
                      demandType === 'TRANSFERS'
                        ? 'bg-purple-600 text-white font-black shadow-xs'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                    }`}
                    title="Solo traspasos enviados a surtir otras plazas"
                  >
                    <Truck size={12} />
                    <span>Solo Traspasos</span>
                  </button>
                </div>
              </div>
            </div>

            {/* KPIs de Stock y Demanda */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-3 bg-slate-50 rounded-2xl border border-slate-100">
                <span className="text-slate-400 block font-semibold text-[11px]">Stock Físico / Actual</span>
                <span className="text-lg font-black font-mono text-slate-800">
                  {Math.round(activeRecord.physicalStock || activeRecord.theoreticalStock || 0).toLocaleString()} <span className="text-xs font-normal text-slate-400">pzas</span>
                </span>
              </div>
              <div className="p-3 bg-slate-50 rounded-2xl border border-slate-100">
                <span className="text-blue-500 block font-semibold text-[11px]">
                  Demanda Mensual ({demandType === 'TOTAL' ? 'Total' : demandType === 'LOCAL' ? 'Vtas Plaza' : 'Traspasos'})
                </span>
                <span className="text-lg font-black font-mono text-blue-600">
                  {forecastData.avgMonthlyDemand.toLocaleString()} <span className="text-xs font-normal text-blue-400">pzas/mes</span>
                </span>
              </div>
              <div className="p-3 bg-slate-50 rounded-2xl border border-slate-100">
                <span className="text-amber-500 block font-semibold text-[11px]">Punto de Reorden (ROP)</span>
                <span className="text-lg font-black font-mono text-amber-600">
                  {activeRecord.reorderPoint || 0} <span className="text-xs font-normal text-amber-400">pzas</span>
                </span>
              </div>
              <div className="p-3 bg-slate-50 rounded-2xl border border-slate-100">
                <span className="text-emerald-500 block font-semibold text-[11px]">Stock Máximo Sugerido</span>
                <span className="text-lg font-black font-mono text-emerald-600">
                  {activeRecord.maxStock || 0} <span className="text-xs font-normal text-emerald-400">pzas</span>
                </span>
              </div>
            </div>
          </div>

          {/* Gráfica Demostrativa e Interactiva Multianual */}
          <DemandForecastChart
            forecastData={forecastData}
            activeModel={activeModel}
            onModelChange={setActiveModel}
            reorderPoint={activeRecord.reorderPoint || 0}
            currentStock={activeRecord.physicalStock || activeRecord.theoreticalStock || 0}
          />

          {/* AUDITORÍA FORENSE E HISTORIAL MULTIANUAL (KARDEX COMPLETO 2015-2026) */}
          {summary && (
            <div className="bg-white border border-slate-200 rounded-3xl p-5 shadow-2xs space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 bg-emerald-100 text-emerald-800 rounded-2xl">
                    <ShieldCheck size={20} />
                  </div>
                  <div>
                    <h3 className="font-black text-slate-800 text-sm md:text-base flex items-center gap-2">
                      Auditoría Forense e Historial Completo del Artículo
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Período registrado: <strong className="text-slate-700">{summary.firstMovementDate || '2015'}</strong> al <strong className="text-slate-700">{summary.lastMovementDate || '2026'}</strong> ({summary.totalYears} años analizados transaccionalmente)
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <span className="px-3 py-1 bg-slate-100 text-slate-700 font-mono text-xs font-bold rounded-xl border border-slate-200">
                    Kardex: {articleMovements.length} movimientos
                  </span>
                  <button
                    onClick={() => setIsAnnualTableExpanded(!isAnnualTableExpanded)}
                    className="p-1.5 text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-xl cursor-pointer transition-colors"
                    title={isAnnualTableExpanded ? 'Minimizar tabla anual' : 'Expandir tabla anual'}
                  >
                    {isAnnualTableExpanded ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
                  </button>
                </div>
              </div>

              {/* 4 KPIs Forenses Clave */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                {/* 1. Entradas Totales */}
                <div className="p-3.5 bg-emerald-50/70 border border-emerald-200 rounded-2xl">
                  <div className="flex items-center justify-between text-emerald-800 mb-1">
                    <span className="font-bold text-[11px] flex items-center gap-1">
                      <ArrowDownLeft size={14} /> Entradas al Almacén
                    </span>
                    <span className="px-1.5 py-0.5 bg-emerald-200/60 text-emerald-900 rounded font-mono text-[10px] font-bold">
                      100%
                    </span>
                  </div>
                  <div className="text-xl font-black font-mono text-emerald-900">
                    {summary.totalEntradas.toLocaleString()} <span className="text-xs font-normal text-emerald-700">pzas</span>
                  </div>
                  <div className="text-[10px] text-emerald-700 mt-1 font-medium">
                    {summary.totalCompras.toLocaleString()} compras prov. + {summary.totalTraspasosEntrada.toLocaleString()} recep. traspaso
                  </div>
                </div>

                {/* 2. Ventas Locales Plaza */}
                <div className="p-3.5 bg-blue-50/70 border border-blue-200 rounded-2xl">
                  <div className="flex items-center justify-between text-blue-800 mb-1">
                    <span className="font-bold text-[11px] flex items-center gap-1">
                      <Store size={14} /> Ventas Locales (Plaza)
                    </span>
                    <span className="px-1.5 py-0.5 bg-blue-200/60 text-blue-900 rounded font-mono text-[10px] font-bold">
                      {((summary.totalVentasLocales / Math.max(1, summary.totalSalidas)) * 100).toFixed(1)}%
                    </span>
                  </div>
                  <div className="text-xl font-black font-mono text-blue-900">
                    {summary.totalVentasLocales.toLocaleString()} <span className="text-xs font-normal text-blue-700">pzas</span>
                  </div>
                  <div className="text-[10px] text-blue-700 mt-1 font-medium">
                    Mostrador y facturación de clientes en esta sucursal
                  </div>
                </div>

                {/* 3. Traspasos Salida a Otras Plazas */}
                <div className="p-3.5 bg-purple-50/70 border border-purple-200 rounded-2xl">
                  <div className="flex items-center justify-between text-purple-800 mb-1">
                    <span className="font-bold text-[11px] flex items-center gap-1">
                      <Truck size={14} /> Traspasos a Otras Plazas
                    </span>
                    <span className="px-1.5 py-0.5 bg-purple-200/60 text-purple-900 rounded font-mono text-[10px] font-bold">
                      {((summary.totalTraspasosSalida / Math.max(1, summary.totalSalidas)) * 100).toFixed(1)}%
                    </span>
                  </div>
                  <div className="text-xl font-black font-mono text-purple-900">
                    {summary.totalTraspasosSalida.toLocaleString()} <span className="text-xs font-normal text-purple-700">pzas</span>
                  </div>
                  <div className="text-[10px] text-purple-700 mt-1 font-medium">
                    Abastecimiento de ventas a León, Querétaro, Novopark
                  </div>
                </div>

                {/* 4. Saldo Real */}
                <div className="p-3.5 bg-amber-50/70 border border-amber-200 rounded-2xl">
                  <div className="flex items-center justify-between text-amber-800 mb-1">
                    <span className="font-bold text-[11px] flex items-center gap-1">
                      <History size={14} /> Saldo Real al Cierre
                    </span>
                    <span className="px-1.5 py-0.5 bg-amber-200/60 text-amber-900 rounded font-mono text-[10px] font-bold">
                      Existencia
                    </span>
                  </div>
                  <div className="text-xl font-black font-mono text-amber-900">
                    {summary.currentRealStock.toLocaleString()} <span className="text-xs font-normal text-amber-700">pzas</span>
                  </div>
                  <div className="text-[10px] text-amber-700 mt-1 font-medium">
                    Entradas ({summary.totalEntradas}) - Salidas ({summary.totalSalidas}) = {summary.currentRealStock}
                  </div>
                </div>
              </div>

              {/* Traspasos por Sucursal Destino (León, Querétaro, Novopark) */}
              {summary.transfersByDestination && summary.transfersByDestination.length > 0 && (
                <div className="p-4 bg-slate-50 border border-slate-200/80 rounded-2xl">
                  <div className="flex items-center justify-between mb-2">
                    <h4 className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                      <Truck size={14} className="text-purple-600" />
                      Desglose de Traspasos por Sucursal Destino:
                    </h4>
                    <span className="text-[11px] text-slate-500 font-medium">
                      Total transferido: <strong className="text-purple-700 font-mono">{summary.totalTraspasosSalida.toLocaleString()} pzas</strong>
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2.5 mt-2">
                    {summary.transfersByDestination.map((dest, idx) => {
                      const pct = summary.totalTraspasosSalida > 0 
                        ? ((dest.pieces / summary.totalTraspasosSalida) * 100).toFixed(1)
                        : '0';

                      return (
                        <div key={idx} className="p-2.5 bg-white border border-slate-200 rounded-xl shadow-2xs">
                          <div className="flex items-center justify-between text-xs font-bold">
                            <span className="text-slate-800 truncate">{dest.destination}</span>
                            <span className="text-purple-700 font-mono">{dest.pieces.toLocaleString()} pzas</span>
                          </div>
                          <div className="w-full bg-slate-100 rounded-full h-1.5 mt-2 overflow-hidden">
                            <div 
                              className="bg-purple-600 h-1.5 rounded-full transition-all duration-500"
                              style={{ width: `${Math.min(100, Math.max(5, Number(pct)))}%` }}
                            />
                          </div>
                          <div className="text-[10px] text-slate-400 mt-1 text-right font-mono font-semibold">
                            {pct}% del total enviado
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <p className="text-[11px] text-slate-500 mt-2.5 italic">
                    * Nota de auditoría: Los traspasos a otras plazas implican ventas atendidas fuera de Celaya. Si se analiza la demanda pura del mostrador local, usa el filtro "Solo Ventas Plaza".
                  </p>
                </div>
              )}

              {/* Tabla de Desglose Anual (2015-2026) */}
              {isAnnualTableExpanded && summary.annualBreakdown && summary.annualBreakdown.length > 0 && (
                <div className="overflow-x-auto rounded-2xl border border-slate-200">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-100/80 text-slate-700 font-bold border-b border-slate-200">
                      <tr>
                        <th className="py-2.5 px-3">Año</th>
                        <th className="py-2.5 px-3 text-right text-emerald-800">Entradas Almacén</th>
                        <th className="py-2.5 px-3 text-right text-blue-800">Ventas Locales (Plaza)</th>
                        <th className="py-2.5 px-3 text-right text-purple-800">Traspasos a Plazas</th>
                        <th className="py-2.5 px-3 text-right text-slate-800">Total Salidas</th>
                        <th className="py-2.5 px-3 text-right text-amber-800">Saldo Cierre</th>
                        <th className="py-2.5 px-3 text-center text-slate-600">Mix Salidas</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {summary.annualBreakdown.map((row) => {
                        const localPct = row.totalSalidas > 0 
                          ? Math.round((row.ventasLocales / row.totalSalidas) * 100) 
                          : 0;
                        const transfPct = row.totalSalidas > 0 
                          ? 100 - localPct 
                          : 0;

                        return (
                          <tr key={row.year} className="hover:bg-slate-50/80 transition-colors">
                            <td className="py-2 px-3 font-mono font-bold text-slate-800">
                              <span className="px-2 py-0.5 bg-slate-100 rounded-lg text-slate-700">
                                {row.year}
                              </span>
                            </td>
                            <td className="py-2 px-3 text-right font-mono font-bold text-emerald-700">
                              {row.entradas > 0 ? `+${row.entradas.toLocaleString()}` : <span className="text-slate-300">0</span>}
                            </td>
                            <td className="py-2 px-3 text-right font-mono font-semibold text-blue-700">
                              {row.ventasLocales > 0 ? row.ventasLocales.toLocaleString() : <span className="text-slate-300">0</span>}
                            </td>
                            <td className="py-2 px-3 text-right font-mono font-semibold text-purple-700">
                              {row.traspasosSalida > 0 ? row.traspasosSalida.toLocaleString() : <span className="text-slate-300">0</span>}
                            </td>
                            <td className="py-2 px-3 text-right font-mono font-black text-slate-800">
                              {row.totalSalidas > 0 ? row.totalSalidas.toLocaleString() : <span className="text-slate-300">0</span>}
                            </td>
                            <td className="py-2 px-3 text-right font-mono font-bold text-amber-700">
                              {row.closingStock.toLocaleString()}
                            </td>
                            <td className="py-2 px-3 text-center font-mono text-[11px]">
                              {row.totalSalidas > 0 ? (
                                <div className="flex items-center justify-center gap-1 font-bold">
                                  <span className="text-blue-600">{localPct}% L</span>
                                  <span className="text-slate-300">/</span>
                                  <span className="text-purple-600">{transfPct}% T</span>
                                </div>
                              ) : (
                                <span className="text-slate-300">-</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot className="bg-slate-100/90 font-bold border-t border-slate-200">
                      <tr>
                        <td className="py-2.5 px-3 text-slate-800">Total Histórico</td>
                        <td className="py-2.5 px-3 text-right font-mono text-emerald-900 font-black">
                          +{summary.totalEntradas.toLocaleString()}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-blue-900 font-black">
                          {summary.totalVentasLocales.toLocaleString()}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-purple-900 font-black">
                          {summary.totalTraspasosSalida.toLocaleString()}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-slate-900 font-black">
                          {summary.totalSalidas.toLocaleString()}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-amber-900 font-black">
                          {summary.currentRealStock.toLocaleString()}
                        </td>
                        <td className="py-2.5 px-3 text-center font-mono text-[11px] text-slate-600">
                          {summary.totalSalidas > 0 ? (
                            <span className="font-bold">
                              {Math.round((summary.totalVentasLocales / summary.totalSalidas) * 100)}% L / {Math.round((summary.totalTraspasosSalida / summary.totalSalidas) * 100)}% T
                            </span>
                          ) : '-'}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Índices de Estacionalidad Anual */}
          <div className="bg-white border border-slate-200 rounded-3xl p-5 shadow-2xs">
            <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
              <h3 className="font-black text-slate-800 text-sm flex items-center gap-2">
                <Sparkles className="text-amber-500" size={18} />
                Índices de Estacionalidad Anual (Temporadas Alta / Baja)
              </h3>
              <span className="text-[11px] text-slate-400">
                Multiplicador estacional: &gt; 1.0x indica mes con demanda superior a la media
              </span>
            </div>

            <div className="grid grid-cols-3 sm:grid-cols-6 lg:grid-cols-12 gap-2 text-center text-xs">
              {forecastData.seasonalIndices.map(s => (
                <div 
                  key={s.monthNum}
                  className={`p-2.5 rounded-2xl border transition-all ${
                    s.isPeak 
                      ? 'bg-amber-50 border-amber-300 text-amber-900 font-bold shadow-2xs' 
                      : 'bg-slate-50 border-slate-200 text-slate-600'
                  }`}
                >
                  <span className="block font-semibold text-[10px] uppercase truncate">{s.monthName}</span>
                  <span className="text-sm font-mono mt-1 block font-black">{s.factor}x</span>
                  {s.isPeak && (
                    <span className="inline-flex items-center gap-0.5 text-[9px] text-amber-600 font-black mt-1">
                      <Flame size={10} /> Pico
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Desglose Numérico para los Próximos Meses */}
          <div className="bg-white border border-slate-200 rounded-3xl p-5 shadow-2xs">
            <h3 className="font-black text-slate-800 text-sm mb-4 flex items-center gap-2">
              <BarChart3 className="text-blue-600" size={18} />
              Desglose Numérico para los Próximos {forecastHorizon} Meses ({displayModel === 'seasonalHoltWinters' ? 'Estacional' : displayModel === 'movingAverage' ? 'Media Móvil' : 'Suavizamiento'})
            </h3>

            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
              {forecastData.forecasts[displayModel].map(fp => (
                <div 
                  key={fp.monthIndex}
                  className="bg-gradient-to-b from-blue-50/40 to-white border border-blue-200/90 rounded-2xl p-4 flex flex-col justify-between shadow-2xs hover:border-blue-300 transition-colors"
                >
                  <div>
                    <span className="text-[11px] font-black text-blue-700 uppercase tracking-wider block">
                      {fp.monthName}
                    </span>
                    <span className="text-[10px] text-slate-400 block truncate">
                      {fp.fullMonthName}
                    </span>
                    <div className="text-2xl font-black text-slate-800 font-mono mt-2">
                      {fp.projectedUnits}
                      <span className="text-xs font-normal text-slate-400 ml-1">pzas</span>
                    </div>
                  </div>

                  <div className="mt-3 pt-2 border-t border-blue-100 text-[10px] text-slate-500 font-mono flex justify-between">
                    <span>Mín: <strong className="text-slate-600">{fp.lowBound}</strong></span>
                    <span>Máx: <strong className="text-amber-700">{fp.highBound}</strong></span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <div className="p-12 flex flex-col items-center justify-center text-center bg-white rounded-3xl border border-slate-200 shadow-2xs">
          <Search className="text-slate-300 mb-2" size={36} />
          <p className="text-slate-600 font-bold text-sm">Selecciona o busca un artículo para ver su pronóstico de demanda y auditoría multianual.</p>
          <p className="text-slate-400 text-xs mt-1">Puedes buscar por cualquier clave de los 57,215 artículos de la empresa.</p>
        </div>
      )}
    </div>
  );
};
