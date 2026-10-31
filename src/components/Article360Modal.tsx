import React, { useState, useMemo, useEffect } from 'react';
import { useStore } from '../store/useStore';
import { useAnalyzerStore } from '../store/useAnalyzerStore';
import { 
  X, MapPin, Package, ShoppingCart, Activity, History, 
  FileSpreadsheet, ArrowRight, DollarSign, Boxes, Wrench, 
  Building2, ExternalLink, AlertTriangle
} from 'lucide-react';
import { CODE_STATUS_DEFINITIONS } from '../utils/codeStatus';
import { getArticlePhysicalLocations, type ArticlePhysicalLocation } from '../utils/connectedArticleData';
import { getCachedKardexTimeline } from '../utils/analyzerDb';

interface Article360ModalProps {
  onNavigateToCAD?: (location: ArticlePhysicalLocation) => void;
}

export const Article360Modal: React.FC<Article360ModalProps> = ({ onNavigateToCAD }) => {
  const articleId = useStore(state => state.openedArticle360Id);
  const closeArticle360 = useStore(state => state.closeArticle360);
  const articles = useStore(state => state.articles);
  const branches = useStore(state => state.branches);
  const setTargetNavCADLocation = useStore(state => state.setTargetNavCADLocation);
  
  const records = useAnalyzerStore(state => state.inventoryRecords);
  const providers = useAnalyzerStore(state => state.providers);
  const requisitions = useAnalyzerStore(state => state.requisitions);
  const internalMovements = useAnalyzerStore(state => state.internalMovements);
  const cartItems = useAnalyzerStore(state => state.cartItems);
  const addToCart = useAnalyzerStore(state => state.addToCart);

  const [activeTab, setActiveTab] = useState<'SUMMARY' | 'CAD' | 'ENGINEERING' | 'REQUISITIONS' | 'MOVEMENTS' | 'AUDIT'>('SUMMARY');
  const [kardexMovements, setKardexMovements] = useState<any[]>([]);
  const [isLoadingKardex, setIsLoadingKardex] = useState(false);

  // Limpiar pestaña al cambiar de artículo
  useEffect(() => {
    setActiveTab('SUMMARY');
  }, [articleId]);

  // Cargar movimientos de Kardex para este SKU específico
  useEffect(() => {
    if (!articleId) {
      setKardexMovements([]);
      return;
    }

    let isMounted = true;
    setIsLoadingKardex(true);

    const loadTimeline = async () => {
      try {
        let timeline: Record<string, any[]> | null = await getCachedKardexTimeline();
        if (!timeline) {
          const res = await fetch('/kardex_timeline.json');
          if (res.ok) {
            timeline = await res.json();
          }
        }
        if (isMounted && timeline && timeline[articleId]) {
          setKardexMovements(timeline[articleId]);
        } else if (isMounted) {
          setKardexMovements([]);
        }
      } catch (err) {
        if (isMounted) setKardexMovements([]);
      } finally {
        if (isMounted) setIsLoadingKardex(false);
      }
    };

    loadTimeline();
    return () => { isMounted = false; };
  }, [articleId]);

  const cleanSku = articleId ? articleId.trim().toUpperCase() : '';

  // 1. Maestro de Artículos
  const masterArticle = useMemo(() => {
    if (!cleanSku) return null;
    return articles.find(a => a.id?.trim().toUpperCase() === cleanSku);
  }, [articles, cleanSku]);

  // 2. Registro Analítico ABC
  const record = useMemo(() => {
    if (!cleanSku) return null;
    return records.find(r => r.id?.trim().toUpperCase() === cleanSku);
  }, [records, cleanSku]);

  // 3. Ubicaciones físicas en el CAD
  const physicalLocations = useMemo(() => {
    if (!cleanSku) return [];
    return getArticlePhysicalLocations(cleanSku, branches);
  }, [cleanSku, branches]);

  // 4. Requisiciones de compra registradas
  const skuRequisitions = useMemo(() => {
    if (!cleanSku) return [];
    return requisitions.filter(r => r.articleId?.trim().toUpperCase() === cleanSku);
  }, [requisitions, cleanSku]);

  // 5. Movimientos internos de taller / fabricación
  const skuInternalMovements = useMemo(() => {
    if (!cleanSku) return [];
    return internalMovements.filter(m => m.articleId?.trim().toUpperCase() === cleanSku);
  }, [internalMovements, cleanSku]);

  // 6. Proveedor y Cláusulas
  const providerId = record?.provider || masterArticle?.provider || (cleanSku ? cleanSku.substring(0, 4) : '');
  const providerClause = useMemo(() => {
    if (!providerId) return null;
    return providers.find(p => p.providerId.toUpperCase() === providerId.toUpperCase());
  }, [providers, providerId]);

  // 7. En carrito de compras
  const inCart = useMemo(() => {
    if (!cleanSku) return null;
    return cartItems.find(c => c.id?.trim().toUpperCase() === cleanSku);
  }, [cartItems, cleanSku]);

  // Estatus ERP
  const codeStatus = masterArticle?.codeStatus || record?.codeStatus;
  const statusDef = codeStatus ? CODE_STATUS_DEFINITIONS[codeStatus] : null;

  // Costo y Precios
  const unitCost = record?.unitCost || masterArticle?.prices?.a ? Math.round((masterArticle?.prices?.a || 0) * 0.6) : 0;
  const description = masterArticle?.description || record?.description || 'Artículo sin descripción';

  // Stock Multi-bodega consolidado
  const stockCelaya = masterArticle?.stock?.CELAYA ?? record?.stockByBranch?.CELAYA ?? 0;
  const stockLeon = masterArticle?.stock?.LEON ?? record?.stockByBranch?.LEON ?? 0;
  const stockQro = masterArticle?.stock?.QUERETARO ?? record?.stockByBranch?.QUERETARO ?? 0;
  const stockTotal = masterArticle?.stock?.EXISTENCIA ?? (stockCelaya + stockLeon + stockQro);
  const totalInPhysicalRacks = physicalLocations.reduce((sum, loc) => sum + loc.quantity, 0);

  // Navegar al CAD
  const handleJumpToCAD = (location: ArticlePhysicalLocation) => {
    setTargetNavCADLocation(location);
    closeArticle360();
    if (onNavigateToCAD) {
      onNavigateToCAD(location);
    } else {
      // Disparar evento para que App cambie de pestaña a LAYOUT
      window.dispatchEvent(new CustomEvent('wms:navigate-to-cad', { detail: location }));
    }
  };

  // Agregar al carrito de compras
  const handleAddToCart = () => {
    addToCart({
      id: cleanSku,
      provider: providerId,
      description,
      quantityToOrder: record?.reorderPoint ? Math.max(1, record.reorderPoint - (record.physicalStock || 0)) : 1,
      unitCost,
      reorderPoint: record?.reorderPoint || 0,
      currentStock: stockTotal,
      codeStatus,
      codeStatusDesc: masterArticle?.codeStatusDesc,
      codeStatusObs: masterArticle?.codeStatusObs,
      abcCategory: record?.abcCategory
    });
  };

  if (!articleId) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 overflow-y-auto animate-in fade-in duration-150">
      <div className="bg-white w-full max-w-5xl rounded-3xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[92vh]">
        
        {/* Encabezado Principal */}
        <div className="px-6 py-5 bg-gradient-to-r from-slate-900 via-slate-800 to-indigo-950 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-4 shrink-0 border-b border-slate-700">
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="p-3 bg-blue-600/30 border border-blue-400/40 rounded-2xl text-blue-300 shrink-0">
              <Package size={26} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-mono font-black text-xl text-white tracking-wide">
                  {cleanSku}
                </span>

                {record?.abcCategory && (
                  <span className={`px-2 py-0.5 rounded-lg text-xs font-black border ${
                    record.abcCategory === 'A' 
                      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/40' 
                      : record.abcCategory === 'B' 
                        ? 'bg-blue-500/20 text-blue-300 border-blue-400/40' 
                        : 'bg-amber-500/20 text-amber-300 border-amber-400/40'
                  }`}>
                    Clase {record.abcCategory}
                  </span>
                )}

                {statusDef && (
                  <span 
                    className={`px-2 py-0.5 rounded-lg text-xs font-bold border ${statusDef.badgeBg} ${statusDef.badgeBorder} text-slate-800`}
                    title={statusDef.observations}
                  >
                    [{codeStatus}] {statusDef.label}
                  </span>
                )}

                {unitCost <= 0 && (
                  <span className="px-2 py-0.5 rounded-lg text-xs font-bold bg-rose-500/20 text-rose-300 border border-rose-400/40">
                    ⚠️ Costo $0.00
                  </span>
                )}

                {physicalLocations.length > 0 ? (
                  <span className="px-2 py-0.5 rounded-lg text-xs font-bold bg-indigo-500/20 text-indigo-300 border border-indigo-400/40 flex items-center gap-1">
                    <MapPin size={11} /> {physicalLocations.length} {physicalLocations.length === 1 ? 'ubicación CAD' : 'ubicaciones CAD'}
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded-lg text-xs font-bold bg-amber-500/20 text-amber-300 border border-amber-400/40 flex items-center gap-1">
                    <AlertTriangle size={11} /> Sin Celda en Bodega
                  </span>
                )}
              </div>

              <h2 className="text-sm font-semibold text-slate-200 mt-1 truncate" title={description}>
                {description}
              </h2>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {physicalLocations.length > 0 && (
              <button
                type="button"
                onClick={() => handleJumpToCAD(physicalLocations[0])}
                className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 active:scale-95 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-md shadow-indigo-600/30 transition-all cursor-pointer"
                title="Ir al mapa 2D y enfocar el rack donde está almacenado este artículo"
              >
                <MapPin size={14} />
                <span>Ver en Plano CAD</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleAddToCart}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                inCart 
                  ? 'bg-emerald-600 text-white hover:bg-emerald-700' 
                  : 'bg-blue-600 hover:bg-blue-700 text-white shadow-md shadow-blue-600/30 active:scale-95'
              }`}
            >
              <ShoppingCart size={14} />
              <span>{inCart ? `En Carrito (${inCart.quantityToOrder} pzas)` : 'Pedir en Carrito'}</span>
            </button>

            <button
              type="button"
              onClick={closeArticle360}
              className="p-2 text-slate-400 hover:text-white hover:bg-slate-800 rounded-xl transition-colors cursor-pointer"
            >
              <X size={20} />
            </button>
          </div>
        </div>

        {/* Barra de Pestañas de Navegación 360° */}
        <div className="bg-slate-100 border-b border-slate-200 px-6 flex items-center gap-1 overflow-x-auto shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('SUMMARY')}
            className={`py-3 px-3.5 text-xs font-bold border-b-2 flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
              activeTab === 'SUMMARY'
                ? 'border-blue-600 text-blue-700 bg-white shadow-2xs'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <Activity size={15} />
            <span>Resumen 360°</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('CAD')}
            className={`py-3 px-3.5 text-xs font-bold border-b-2 flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
              activeTab === 'CAD'
                ? 'border-blue-600 text-blue-700 bg-white shadow-2xs'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <MapPin size={15} />
            <span>Ubicación CAD ({physicalLocations.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('ENGINEERING')}
            className={`py-3 px-3.5 text-xs font-bold border-b-2 flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
              activeTab === 'ENGINEERING'
                ? 'border-blue-600 text-blue-700 bg-white shadow-2xs'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <Boxes size={15} />
            <span>Ingeniería ABC & Reorden</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('REQUISITIONS')}
            className={`py-3 px-3.5 text-xs font-bold border-b-2 flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
              activeTab === 'REQUISITIONS'
                ? 'border-indigo-600 text-indigo-700 bg-white shadow-2xs'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <FileSpreadsheet size={15} />
            <span>Requisiciones & Backorders ({skuRequisitions.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('MOVEMENTS')}
            className={`py-3 px-3.5 text-xs font-bold border-b-2 flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
              activeTab === 'MOVEMENTS'
                ? 'border-blue-600 text-blue-700 bg-white shadow-2xs'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <History size={15} />
            <span>Kardex & Movimientos ({kardexMovements.length + skuInternalMovements.length})</span>
          </button>
        </div>

        {/* Contenido Dinámico de la Pestaña */}
        <div className="p-6 overflow-y-auto space-y-6 flex-1">
          
          {/* ================= PESTAÑA 1: RESUMEN 360° ================= */}
          {activeTab === 'SUMMARY' && (
            <div className="space-y-6">
              
              {/* Tarjetas de Métricas Principales */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                
                {/* Stock en Sistema vs Físico */}
                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4">
                  <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">Stock Total Existente</span>
                  <div className="flex items-baseline gap-2 mt-1">
                    <span className="text-2xl font-black text-slate-900">{stockTotal.toLocaleString()}</span>
                    <span className="text-xs text-slate-500">pzas</span>
                  </div>
                  <span className="text-[11px] text-slate-500 mt-1 block">
                    En racks físicos: <strong className="text-slate-800">{totalInPhysicalRacks}</strong> pzas
                  </span>
                </div>

                {/* Estatus de Reorden */}
                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4">
                  <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">Punto de Reorden</span>
                  <div className="flex items-baseline gap-2 mt-1">
                    <span className={`text-2xl font-black ${
                      (record?.physicalStock || 0) <= (record?.reorderPoint || 0) && (record?.reorderPoint || 0) > 0
                        ? 'text-rose-600'
                        : 'text-slate-900'
                    }`}>
                      {record?.reorderPoint || 0}
                    </span>
                    <span className="text-xs text-slate-500">mín. sugerido</span>
                  </div>
                  <span className="text-[11px] text-slate-500 mt-1 block">
                    Stock seguridad: <strong className="text-slate-800">{record?.safetyStock || 0}</strong> pzas
                  </span>
                </div>

                {/* Costo y Valor */}
                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4">
                  <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">Costo Unitario</span>
                  <div className="flex items-baseline gap-2 mt-1">
                    <span className={`text-2xl font-black ${unitCost <= 0 ? 'text-rose-600' : 'text-slate-900'}`}>
                      ${unitCost.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                    </span>
                  </div>
                  <span className="text-[11px] text-slate-500 mt-1 block">
                    Valor total: <strong className="text-slate-800">${(stockTotal * unitCost).toLocaleString(undefined, { minimumFractionDigits: 2 })}</strong>
                  </span>
                </div>

                {/* Proveedor y Lead Time */}
                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4">
                  <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">Tiempo Entrega (Lead Time)</span>
                  <div className="flex items-baseline gap-2 mt-1">
                    <span className="text-2xl font-black text-blue-700">
                      {providerClause?.leadTimeDays || record?.leadTimeDays || 7}d
                    </span>
                    <span className="text-xs text-slate-500">promedio</span>
                  </div>
                  <span className="text-[11px] text-slate-500 mt-1 block truncate" title={providerClause?.name}>
                    Prov: <strong className="text-slate-800">{providerClause?.name || providerId}</strong>
                  </span>
                </div>

              </div>

              {/* Stock por Sucursal */}
              <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-2xs">
                <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wider mb-3 flex items-center gap-1.5">
                  <Building2 size={15} className="text-blue-600" />
                  Distribución de Existencias Multi-Sucursal
                </h3>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 text-center">
                    <span className="text-[10px] font-bold text-slate-500 uppercase">Bodega Celaya</span>
                    <p className="text-lg font-black text-slate-800 mt-0.5">{stockCelaya}</p>
                  </div>
                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 text-center">
                    <span className="text-[10px] font-bold text-slate-500 uppercase">Bodega León</span>
                    <p className="text-lg font-black text-slate-800 mt-0.5">{stockLeon}</p>
                  </div>
                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 text-center">
                    <span className="text-[10px] font-bold text-slate-500 uppercase">Bodega Querétaro</span>
                    <p className="text-lg font-black text-slate-800 mt-0.5">{stockQro}</p>
                  </div>
                  <div className="p-3 bg-indigo-50/60 rounded-xl border border-indigo-200 text-center">
                    <span className="text-[10px] font-bold text-indigo-700 uppercase">En Racks 2D</span>
                    <p className="text-lg font-black text-indigo-900 mt-0.5">{totalInPhysicalRacks}</p>
                  </div>
                </div>
              </div>

              {/* Lista de Precios de Venta */}
              {masterArticle?.prices && (
                <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-2xs">
                  <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wider mb-3 flex items-center gap-1.5">
                    <DollarSign size={15} className="text-emerald-600" />
                    Listas de Precios de Venta Oficiales
                  </h3>
                  <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 text-xs">
                    {['a', 'b', 'c', 'd', 'e', 'f'].map((listLetter) => {
                      const price = (masterArticle.prices as any)[listLetter] || 0;
                      return (
                        <div key={listLetter} className="p-2.5 bg-slate-50 rounded-xl border border-slate-200 text-center">
                          <span className="text-[10px] font-bold text-slate-400 uppercase">Lista {listLetter.toUpperCase()}</span>
                          <p className="font-mono font-bold text-slate-900 mt-0.5">${price.toLocaleString(undefined, { minimumFractionDigits: 2 })}</p>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Resumen de Requisiciones Abiertas */}
              {skuRequisitions.length > 0 && (
                <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-2xs">
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                      <FileSpreadsheet size={15} className="text-indigo-600" />
                      Órdenes de Compra y Requisiciones del ERP ({skuRequisitions.length})
                    </h3>
                    <button
                      type="button"
                      onClick={() => setActiveTab('REQUISITIONS')}
                      className="text-xs font-bold text-indigo-600 hover:underline flex items-center gap-1 cursor-pointer"
                    >
                      Ver detalle completo <ArrowRight size={13} />
                    </button>
                  </div>
                  <div className="divide-y divide-slate-100">
                    {skuRequisitions.slice(0, 3).map((req) => (
                      <div key={req.id} className="py-2.5 flex items-center justify-between text-xs">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold text-slate-800">Folio {req.folio} ({req.serie})</span>
                          <span className="text-slate-400">•</span>
                          <span className="text-slate-500 font-mono">{req.date}</span>
                          {req.erpStatus && (
                            <span className="px-1.5 py-0.2 rounded text-[10px] font-bold bg-slate-100 text-slate-700">
                              {req.erpStatus}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-3">
                          <span className="text-slate-600">
                            Autorizadas: <strong className="text-slate-800">{req.authorizedQty}</strong>
                          </span>
                          <span className="text-slate-600">
                            Surtidas: <strong className="text-emerald-700">{req.receivedQty || 0}</strong>
                          </span>
                          {req.backorderQty > 0 && (
                            <span className="text-rose-600 font-bold">
                              Backorder: {req.backorderQty}
                            </span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

            </div>
          )}

          {/* ================= PESTAÑA 2: UBICACIÓN FÍSICA CAD ================= */}
          {activeTab === 'CAD' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-slate-800">
                    Posición Físicamente Localizada en los Planos de Bodega
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Racks, celdas y niveles 2D donde este artículo tiene piezas inventariadas.
                  </p>
                </div>
              </div>

              {physicalLocations.length === 0 ? (
                <div className="p-8 text-center bg-slate-50 border-2 border-dashed border-slate-300 rounded-3xl">
                  <MapPin size={36} className="mx-auto text-amber-500 mb-2" />
                  <h4 className="text-sm font-bold text-slate-800">Este artículo no tiene ubicación asignada en ningún Rack</h4>
                  <p className="text-xs text-slate-500 max-w-md mx-auto mt-1">
                    El producto existe en catálogo o tiene stock teórico, pero aún no se le ha asignado una celda física en el plano CAD.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {physicalLocations.map((loc, idx) => (
                    <div 
                      key={`${loc.rackId}-${loc.row}-${loc.col}-${idx}`}
                      className="bg-white border border-slate-200 rounded-2xl p-5 shadow-2xs hover:border-indigo-400 transition-all space-y-3"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <span className="text-[10px] font-bold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded-md border border-indigo-200">
                            {loc.branchName} • {loc.roomName}
                          </span>
                          <h4 className="text-base font-black text-slate-900 mt-1 flex items-center gap-1.5">
                            <Boxes size={18} className="text-indigo-600" />
                            {loc.rackName} — Fila {loc.row + 1}, Columna {loc.col + 1}
                          </h4>
                          {loc.areaName && (
                            <span className="text-xs text-slate-500">Área: {loc.areaName}</span>
                          )}
                        </div>
                        <div className="text-right">
                          <span className="text-2xl font-black text-indigo-900 font-mono">{loc.quantity}</span>
                          <span className="text-xs text-slate-500 block">pzas en celda</span>
                        </div>
                      </div>

                      <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs">
                        <span className="font-mono text-slate-500 text-[11px] bg-slate-100 px-2 py-1 rounded-md">
                          {loc.cellBarcode}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleJumpToCAD(loc)}
                          className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-bold flex items-center gap-1.5 shadow-2xs transition-all cursor-pointer"
                        >
                          <ExternalLink size={12} />
                          <span>Ver en Plano 2D</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ================= PESTAÑA 3: INGENIERÍA ABC & REORDEN ================= */}
          {activeTab === 'ENGINEERING' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                
                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4">
                  <span className="text-xs font-bold text-slate-500 uppercase">Clasificación ABC</span>
                  <div className="flex items-center gap-2 mt-2">
                    <span className={`text-3xl font-black ${
                      record?.abcCategory === 'A' ? 'text-emerald-600' :
                      record?.abcCategory === 'B' ? 'text-blue-600' : 'text-amber-600'
                    }`}>
                      Clase {record?.abcCategory || 'C'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1">
                    {record?.abcCategory === 'A' ? 'Alta rotación y valor económico (Pareto 80%).' :
                     record?.abcCategory === 'B' ? 'Rotación y valor medio (Pareto 15%).' : 'Baja rotación o consumible (Pareto 5%).'}
                  </p>
                </div>

                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4">
                  <span className="text-xs font-bold text-slate-500 uppercase">Demanda Diaria Promedio</span>
                  <div className="flex items-baseline gap-1 mt-2">
                    <span className="text-3xl font-black text-slate-900">{record?.avgDailyDemand || 0}</span>
                    <span className="text-xs text-slate-500">pzas/día</span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1">
                    Salidas anuales: <strong className="text-slate-800">{record?.annualSalesUnits || record?.exits || 0}</strong> piezas
                  </p>
                </div>

                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4">
                  <span className="text-xs font-bold text-slate-500 uppercase">Días de Inventario</span>
                  <div className="flex items-baseline gap-1 mt-2">
                    <span className="text-3xl font-black text-blue-700">{record?.daysOfInventory || 0}</span>
                    <span className="text-xs text-slate-500">días de cobertura</span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1">
                    Rotación anual: <strong className="text-slate-800">{record?.rotation || 0}</strong> vueltas/año
                  </p>
                </div>

              </div>

              {/* Parámetros de Stock Min / Max / ROP */}
              <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-2xs">
                <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider mb-4">
                  Parámetros de Reabastecimiento Calibrados
                </h4>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 text-center">
                    <span className="text-slate-500 text-[10px] uppercase font-bold">Stock de Seguridad</span>
                    <p className="text-xl font-black text-slate-800 mt-1">{record?.safetyStock || 0}</p>
                  </div>
                  <div className="p-3 bg-amber-50 rounded-xl border border-amber-200 text-center">
                    <span className="text-amber-800 text-[10px] uppercase font-bold">Punto de Reorden (ROP)</span>
                    <p className="text-xl font-black text-amber-900 mt-1">{record?.reorderPoint || 0}</p>
                  </div>
                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 text-center">
                    <span className="text-slate-500 text-[10px] uppercase font-bold">Stock Mínimo</span>
                    <p className="text-xl font-black text-slate-800 mt-1">{record?.minStock || 0}</p>
                  </div>
                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 text-center">
                    <span className="text-slate-500 text-[10px] uppercase font-bold">Stock Máximo</span>
                    <p className="text-xl font-black text-slate-800 mt-1">{record?.maxStock || 0}</p>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ================= PESTAÑA 4: REQUISICIONES & BACKORDERS ================= */}
          {activeTab === 'REQUISITIONS' && (
            <div className="space-y-4">
              <div>
                <h3 className="text-sm font-bold text-slate-800">
                  Historial de Requisiciones de Compra del ERP ({skuRequisitions.length})
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Órdenes generadas en Celaya / sucursales, piezas solicitadas, arribos en Kardex y backorders pendientes.
                </p>
              </div>

              {skuRequisitions.length === 0 ? (
                <div className="p-8 text-center bg-slate-50 border-2 border-dashed border-slate-200 rounded-3xl">
                  <FileSpreadsheet size={36} className="mx-auto text-slate-300 mb-2" />
                  <p className="text-xs text-slate-500 font-semibold">No se encontraron requisiciones de compra para este SKU en el archivo cargado.</p>
                </div>
              ) : (
                <div className="border border-slate-200 rounded-2xl overflow-hidden bg-white shadow-2xs">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="bg-slate-50 text-slate-500 font-bold border-b border-slate-200 text-[11px]">
                          <th className="py-2.5 px-3">Folio & Serie</th>
                          <th className="py-2.5 px-3">Fecha Pedido</th>
                          <th className="py-2.5 px-3">Estatus ERP</th>
                          <th className="py-2.5 px-3 text-right">Autorizada</th>
                          <th className="py-2.5 px-3 text-right">Recibida Kardex</th>
                          <th className="py-2.5 px-3 text-right">Backorder</th>
                          <th className="py-2.5 px-3 text-center">Fill Rate</th>
                          <th className="py-2.5 px-3 text-center">Fecha Arribo</th>
                          <th className="py-2.5 px-3 text-center">Lead Time</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {skuRequisitions.map((req) => (
                          <tr key={req.id} className="hover:bg-slate-50">
                            <td className="py-2 px-3 font-mono font-bold text-slate-800">
                              {req.folio} ({req.serie})
                            </td>
                            <td className="py-2 px-3 font-mono text-slate-600">
                              {req.date}
                            </td>
                            <td className="py-2 px-3">
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                req.deliveryStatus === 'CANCELLED' 
                                  ? 'bg-slate-200 text-slate-700' 
                                  : req.erpStatus === 'Pedida'
                                    ? 'bg-blue-100 text-blue-800'
                                    : 'bg-indigo-100 text-indigo-800'
                              }`}>
                                {req.erpStatus || (req.deliveryStatus === 'CANCELLED' ? 'Cancelada' : 'Revisada')}
                              </span>
                            </td>
                            <td className="py-2 px-3 text-right font-bold text-slate-900">
                              {req.authorizedQty}
                            </td>
                            <td className="py-2 px-3 text-right font-bold text-emerald-700">
                              {req.receivedQty || 0}
                            </td>
                            <td className={`py-2 px-3 text-right font-bold ${
                              req.backorderQty > 0 ? 'text-rose-600' : 'text-slate-400'
                            }`}>
                              {req.backorderQty}
                            </td>
                            <td className="py-2 px-3 text-center font-bold">
                              <span className={`px-2 py-0.5 rounded-full text-[10px] ${
                                (req.fillRatePercent || 0) === 100 
                                  ? 'bg-emerald-100 text-emerald-800' 
                                  : (req.fillRatePercent || 0) > 0 
                                    ? 'bg-amber-100 text-amber-800' 
                                    : 'bg-rose-100 text-rose-800'
                              }`}>
                                {req.fillRatePercent || 0}%
                              </span>
                            </td>
                            <td className="py-2 px-3 text-center font-mono text-[10px]">
                              {req.kardexEntryDate || 'Pendiente'}
                            </td>
                            <td className="py-2 px-3 text-center font-bold text-blue-700">
                              {req.leadTimeDays !== undefined ? `${req.leadTimeDays}d` : '-'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ================= PESTAÑA 5: KARDEX & MOVIMIENTOS INTERNOS ================= */}
          {activeTab === 'MOVEMENTS' && (
            <div className="space-y-6">
              
              {/* Movimientos Internos de Almacén (Taller / Fabricación) */}
              <div>
                <h3 className="text-sm font-bold text-slate-800 flex items-center gap-1.5 mb-2">
                  <Wrench size={16} className="text-purple-600" />
                  Movimientos Internos a Taller / Fabricación ({skuInternalMovements.length})
                </h3>
                {skuInternalMovements.length === 0 ? (
                  <p className="text-xs text-slate-400 italic bg-slate-50 p-3 rounded-xl border border-slate-200">
                    No se registran salidas directas a taller ni fabricación para esta clave en el archivo de movimientos internos.
                  </p>
                ) : (
                  <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-[11px] text-slate-500 font-bold border-b border-slate-200">
                        <tr>
                          <th className="py-2 px-3">Referencia</th>
                          <th className="py-2 px-3">Documento</th>
                          <th className="py-2 px-3">Fecha</th>
                          <th className="py-2 px-2 text-right">Cantidad</th>
                          <th className="py-2 px-3">Destino</th>
                          <th className="py-2 px-3">Conciliación Kardex</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {skuInternalMovements.map(m => (
                          <tr key={m.id}>
                            <td className="py-1.5 px-3 font-mono font-bold text-slate-800">{m.referencia}</td>
                            <td className="py-1.5 px-3 text-purple-700 font-medium">{m.documento}</td>
                            <td className="py-1.5 px-3 font-mono text-slate-600">{m.fecha}</td>
                            <td className="py-1.5 px-2 text-right font-bold text-slate-900">{m.cantidad}</td>
                            <td className="py-1.5 px-3 text-slate-600">{m.destino || '-'}</td>
                            <td className="py-1.5 px-3">
                              {m.reconciliationStatus === 'MATCHED_IN_KARDEX' ? (
                                <span className="bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full text-[10px] font-bold">
                                  Empatado en Kardex
                                </span>
                              ) : (
                                <span className="bg-amber-100 text-amber-800 px-2 py-0.5 rounded-full text-[10px] font-bold">
                                  Salida Exclusiva Taller
                                </span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Bitácora de Kardex Transaccional */}
              <div>
                <h3 className="text-sm font-bold text-slate-800 flex items-center gap-1.5 mb-2">
                  <History size={16} className="text-blue-600" />
                  Historial de Transacciones en Kardex ({kardexMovements.length})
                </h3>
                {isLoadingKardex ? (
                  <p className="text-xs text-slate-500">Cargando movimientos de Kardex...</p>
                ) : kardexMovements.length === 0 ? (
                  <p className="text-xs text-slate-400 italic bg-slate-50 p-3 rounded-xl border border-slate-200">
                    Sin historial registrado en el Kardex multianual.
                  </p>
                ) : (
                  <div className="border border-slate-200 rounded-xl overflow-hidden bg-white max-h-60 overflow-y-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-[11px] text-slate-500 font-bold border-b border-slate-200 sticky top-0">
                        <tr>
                          <th className="py-2 px-3">Fecha</th>
                          <th className="py-2 px-3">Origen</th>
                          <th className="py-2 px-3">Destino</th>
                          <th className="py-2 px-2 text-right">Entrada</th>
                          <th className="py-2 px-2 text-right">Salida</th>
                          <th className="py-2 px-2 text-right">Saldo Real</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-[11px]">
                        {kardexMovements.slice(-20).reverse().map((m, idx) => (
                          <tr key={idx} className="hover:bg-slate-50">
                            <td className="py-1.5 px-3 font-mono text-slate-600">{m.f || m.d}</td>
                            <td className="py-1.5 px-3 text-slate-600">{m.orig || '-'}</td>
                            <td className="py-1.5 px-3 text-slate-600">{m.dest || '-'}</td>
                            <td className={`py-1.5 px-2 text-right font-bold ${m.e > 0 ? 'text-emerald-700' : 'text-slate-400'}`}>
                              {m.e > 0 ? `+${m.e}` : '-'}
                            </td>
                            <td className={`py-1.5 px-2 text-right font-bold ${m.s > 0 ? 'text-rose-700' : 'text-slate-400'}`}>
                              {m.s > 0 ? `-${m.s}` : '-'}
                            </td>
                            <td className="py-1.5 px-2 text-right font-mono font-bold text-slate-900">
                              {m.real ?? m.sys ?? '-'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

            </div>
          )}

        </div>

      </div>
    </div>
  );
};
