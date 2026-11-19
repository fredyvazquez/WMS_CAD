import React, { useState, useMemo } from 'react';
import { useStore } from '../store/useStore';
import { useAnalyzerStore } from '../store/useAnalyzerStore';
import { 
  Activity, MapPin, Package, History, FileSpreadsheet, 
  Wrench, ShieldAlert, ShoppingCart, Search, ArrowRight, 
  Boxes, ExternalLink, Sparkles
} from 'lucide-react';
import { 
  computeWarehouseCADConnectivity, 
  computeCrossSystemAlerts 
} from '../utils/connectedArticleData';
import { CODE_STATUS_DEFINITIONS } from '../utils/codeStatus';
import { getEffectiveStock } from '../utils/inventoryCalculations';

interface ConnectedHub360Props {
  onNavigateView?: (view: string) => void;
}

export const ConnectedHub360: React.FC<ConnectedHub360Props> = ({ onNavigateView }) => {
  const articles = useStore(state => state.articles);
  const branches = useStore(state => state.branches);
  const openArticle360 = useStore(state => state.openArticle360);

  const records = useAnalyzerStore(state => state.inventoryRecords);
  const requisitions = useAnalyzerStore(state => state.requisitions);
  const internalMovements = useAnalyzerStore(state => state.internalMovements);
  const cartItems = useAnalyzerStore(state => state.cartItems);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedFilter, setSelectedFilter] = useState<'ALL' | 'CRITICAL_REORDER' | 'WITH_BACKORDER' | 'NO_CAD_LOCATION' | 'WITH_CAD_LOCATION'>('ALL');

  // Navegación segura entre pestañas/vistas
  const handleSwitchView = (viewName: string) => {
    if (onNavigateView) {
      onNavigateView(viewName);
    } else {
      window.dispatchEvent(new CustomEvent('wms:switch-view', { detail: viewName }));
    }
  };

  // 1. Métricas de Infraestructura CAD 2D
  const cadMetrics = useMemo(() => {
    return computeWarehouseCADConnectivity(articles.length, branches);
  }, [articles.length, branches]);

  // 2. Alertas Cruzadas entre los 5/6 Documentos
  const crossAlerts = useMemo(() => {
    return computeCrossSystemAlerts(articles, branches, records, requisitions, internalMovements);
  }, [articles, branches, records, requisitions, internalMovements]);

  // 3. Métricas Globales de Requisiciones & Backorders
  const requisitionMetrics = useMemo(() => {
    let totalAuthorized = 0;
    let totalReceived = 0;
    let totalBackorder = 0;
    let totalSubtotal = 0;
    let leadTimeSum = 0;
    let leadTimeCount = 0;

    requisitions.forEach(r => {
      totalAuthorized += (r.authorizedQty || 0);
      totalReceived += (r.receivedQty || 0);
      totalBackorder += (r.backorderQty || 0);
      totalSubtotal += (r.subtotal || 0);
      if (r.leadTimeDays !== undefined && r.leadTimeDays > 0) {
        leadTimeSum += r.leadTimeDays;
        leadTimeCount++;
      }
    });

    const fillRate = totalAuthorized > 0 ? Math.min(100, Math.round((totalReceived / totalAuthorized) * 100)) : 100;
    const avgLeadTime = leadTimeCount > 0 ? Math.round(leadTimeSum / leadTimeCount) : 7;

    return {
      totalCount: requisitions.length,
      totalAuthorized,
      totalReceived,
      totalBackorder,
      totalSubtotal,
      fillRate,
      avgLeadTime
    };
  }, [requisitions]);

  // 4. Métricas de Movimientos Internos
  const internalMetrics = useMemo(() => {
    let matchedCount = 0;
    let unmatchedCount = 0;
    let totalPieces = 0;

    internalMovements.forEach(m => {
      totalPieces += (m.cantidad || 0);
      if (m.reconciliationStatus === 'MATCHED_IN_KARDEX') {
        matchedCount++;
      } else {
        unmatchedCount++;
      }
    });

    return {
      totalCount: internalMovements.length,
      matchedCount,
      unmatchedCount,
      totalPieces
    };
  }, [internalMovements]);

  // 5. Métricas de Catálogo y Reorden
  const catalogMetrics = useMemo(() => {
    let criticalReorderCount = 0;
    let zeroCostCount = 0;
    let specialCodeCount = 0;

    records.forEach(r => {
      const current = getEffectiveStock(r);
      if (current <= (r.reorderPoint || 0) && (r.reorderPoint || 0) > 0) {
        criticalReorderCount++;
      }
      if ((r.unitCost || 0) <= 0) {
        zeroCostCount++;
      }
      if (r.codeStatus && ['@', '*', '{', '¿', '?'].includes(r.codeStatus)) {
        specialCodeCount++;
      }
    });

    return {
      criticalReorderCount,
      zeroCostCount,
      specialCodeCount
    };
  }, [records]);

  // Búsqueda instantánea de artículos conectados
  const filteredSkus = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    
    // Conjunto de SKUs presentes en CAD
    const physicalSkuMap = new Map<string, number>();
    branches.forEach(b => {
      b.rooms?.forEach(r => {
        const scan = (rack: any) => {
          rack.cells?.forEach((c: any) => {
            if (Array.isArray(c.items)) {
              c.items.forEach((it: any) => {
                if (it.articleId) {
                  const s = it.articleId.trim().toUpperCase();
                  physicalSkuMap.set(s, (physicalSkuMap.get(s) || 0) + (it.quantity || 0));
                }
              });
            } else if (c.articleId) {
              const s = c.articleId.trim().toUpperCase();
              physicalSkuMap.set(s, (physicalSkuMap.get(s) || 0) + (c.quantity || 0));
            }
          });
        };
        r.racks?.forEach(scan);
        r.areas?.forEach(a => a.racks?.forEach(scan));
      });
    });

    // Requisiciones agrupadas por SKU
    const backorderSkuSet = new Set<string>();
    requisitions.forEach(req => {
      if (req.articleId && req.backorderQty > 0) {
        backorderSkuSet.add(req.articleId.trim().toUpperCase());
      }
    });

    // Tomar base de registros o catálogo
    const sourceList = records.length > 0 ? records : articles.slice(0, 500).map(a => ({
      id: a.id,
      description: a.description,
      provider: a.provider || '',
      physicalStock: a.stock?.EXISTENCIA || 0,
      reorderPoint: 0,
      unitCost: 0,
      abcCategory: null,
      codeStatus: a.codeStatus
    }));

    return sourceList.filter(item => {
      const sku = (item.id || '').trim().toUpperCase();
      const inCAD = physicalSkuMap.has(sku);
      const hasBackorder = backorderSkuSet.has(sku);
      const currentStock = getEffectiveStock(item as any);
      const isCritical = currentStock <= ((item as any).reorderPoint || 0) && ((item as any).reorderPoint || 0) > 0;

      // Filtro de categorías
      if (selectedFilter === 'CRITICAL_REORDER' && !isCritical) return false;
      if (selectedFilter === 'WITH_BACKORDER' && !hasBackorder) return false;
      if (selectedFilter === 'NO_CAD_LOCATION' && inCAD) return false;
      if (selectedFilter === 'WITH_CAD_LOCATION' && !inCAD) return false;

      // Búsqueda de texto
      if (!q) return true;
      return (
        sku.toLowerCase().includes(q) ||
        (item.description && item.description.toLowerCase().includes(q)) ||
        (item.provider && item.provider.toLowerCase().includes(q))
      );
    }).slice(0, 100);
  }, [records, articles, branches, requisitions, searchQuery, selectedFilter]);

  return (
    <div className="flex-1 flex flex-col h-full bg-slate-50 overflow-y-auto">
      
      {/* Banner de Bienvenida y Buscador Conectado 360° */}
      <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white px-6 py-7 shrink-0 shadow-md border-b border-slate-800">
        <div className="max-w-7xl mx-auto space-y-4">
          
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <div className="p-2 bg-indigo-500/20 border border-indigo-400/40 rounded-xl text-indigo-300">
                  <Activity size={24} />
                </div>
                <h1 className="text-2xl font-black tracking-tight text-white flex items-center gap-2">
                  Centro de Mando Conectado 360°
                  <span className="text-xs px-2.5 py-0.5 rounded-full font-mono bg-blue-500/20 text-blue-300 border border-blue-400/30">
                    Conexión Total WMS
                  </span>
                </h1>
              </div>
              <p className="text-xs text-slate-300 mt-1 max-w-2xl leading-relaxed">
                Toda la información del sistema conectada en tiempo real: desde el <strong>Plano CAD 2D</strong> físico hasta el <strong>Kardex multianual</strong>, pasando por <strong>Requisiciones ERP</strong>, <strong>Movimientos de Taller</strong> y <strong>Auditoría Piso Cero</strong>.
              </p>
            </div>

            {/* Acciones Rápidas Globales */}
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => handleSwitchView('LAYOUT')}
                className="px-3.5 py-2 bg-slate-800/80 hover:bg-slate-700 text-white rounded-xl text-xs font-bold border border-slate-700 flex items-center gap-1.5 transition-all cursor-pointer"
              >
                <MapPin size={14} className="text-indigo-400" />
                <span>Ver Plano CAD</span>
              </button>
              <button
                type="button"
                onClick={() => handleSwitchView('REQUISITIONS')}
                className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold shadow-md shadow-indigo-600/30 flex items-center gap-1.5 transition-all cursor-pointer"
              >
                <FileSpreadsheet size={14} />
                <span>Requisiciones ERP</span>
              </button>
            </div>
          </div>

          {/* Barra de Búsqueda Conectada 360° */}
          <div className="relative max-w-3xl">
            <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
            <input
              type="text"
              placeholder="Escribe cualquier clave SKU, descripción o proveedor para abrir su Ficha Conectada 360°..."
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              className="w-full pl-11 pr-28 py-3 bg-slate-800/90 hover:bg-slate-800 focus:bg-slate-900 border border-slate-700 focus:border-indigo-500 rounded-2xl text-sm text-white placeholder-slate-400 focus:outline-none transition-all shadow-inner"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 px-2 py-1 text-[11px] font-bold text-slate-400 hover:text-white rounded-lg bg-slate-700/60"
              >
                Limpiar
              </button>
            )}
          </div>

        </div>
      </div>

      <div className="max-w-7xl mx-auto w-full p-6 space-y-7">
        
        {/* ================= 6 PILARES OPERATIVOS CONECTADOS (VISTA SUPERFICIAL / MACRO) ================= */}
        <div>
          <div className="flex items-center justify-between mb-3">
            <div>
              <h2 className="text-sm font-bold text-slate-800 uppercase tracking-wider flex items-center gap-2">
                <Sparkles size={16} className="text-indigo-600" />
                Salud Operativa Global • 6 Pilares de Información
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Resumen macro de los documentos y bases de datos activas en WMS Edison.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            
            {/* Pilar 1: Infraestructura CAD 2D */}
            <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs hover:border-indigo-400 transition-all flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded-md border border-indigo-200 flex items-center gap-1">
                    <MapPin size={11} /> Pilar 1 • Bodega CAD
                  </span>
                  <span className="font-mono text-xs font-bold text-slate-700">
                    {cadMetrics.totalRacks} Racks • {cadMetrics.totalCells} Celdas
                  </span>
                </div>
                
                <div className="mt-3">
                  <div className="flex items-baseline gap-2">
                    <span className="text-3xl font-black text-slate-900">{cadMetrics.occupancyPercent}%</span>
                    <span className="text-xs text-slate-500 font-semibold">ocupación física</span>
                  </div>
                  <p className="text-xs text-slate-600 mt-1">
                    <strong className="text-slate-900">{cadMetrics.totalPhysicalPiecesInRacks.toLocaleString()}</strong> piezas físicas resguardadas en <strong className="text-slate-900">{cadMetrics.occupiedCells}</strong> celdas ocupadas.
                  </p>
                  <p className="text-[11px] text-amber-700 font-medium mt-1">
                    ⚠️ {cadMetrics.articlesWithoutLocation.toLocaleString()} artículos sin celda asignada en el plano.
                  </p>
                </div>
              </div>

              <div className="pt-3 mt-3 border-t border-slate-100 flex items-center justify-between">
                <span className="text-[11px] text-slate-400">Plano interactivo Konva</span>
                <button
                  type="button"
                  onClick={() => handleSwitchView('LAYOUT')}
                  className="text-xs font-bold text-indigo-600 hover:text-indigo-800 flex items-center gap-1 cursor-pointer"
                >
                  Explorar 2D <ArrowRight size={13} />
                </button>
              </div>
            </div>

            {/* Pilar 2: Catálogo ERP & Existencias */}
            <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs hover:border-blue-400 transition-all flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-blue-700 bg-blue-50 px-2 py-0.5 rounded-md border border-blue-200 flex items-center gap-1">
                    <Package size={11} /> Pilar 2 • Catálogo Maestro
                  </span>
                  <span className="font-mono text-xs font-bold text-slate-700">
                    {articles.length.toLocaleString()} Artículos
                  </span>
                </div>

                <div className="mt-3">
                  <div className="flex items-baseline gap-2">
                    <span className="text-3xl font-black text-slate-900">{catalogMetrics.specialCodeCount}</span>
                    <span className="text-xs text-slate-500 font-semibold">códigos especiales</span>
                  </div>
                  <p className="text-xs text-slate-600 mt-1">
                    Artículos con estatus ERP descontinuado, sin existencia o descatalogados (<span className="font-mono text-slate-800">@, *, {'{'}</span>).
                  </p>
                  <p className="text-[11px] text-rose-700 font-medium mt-1">
                    ⚠️ {catalogMetrics.zeroCostCount} artículos con costo $0.00 en catálogo.
                  </p>
                </div>
              </div>

              <div className="pt-3 mt-3 border-t border-slate-100 flex items-center justify-between">
                <span className="text-[11px] text-slate-400">Precios Listas A-F</span>
                <button
                  type="button"
                  onClick={() => handleSwitchView('DATA')}
                  className="text-xs font-bold text-blue-600 hover:text-blue-800 flex items-center gap-1 cursor-pointer"
                >
                  Ver Catálogo <ArrowRight size={13} />
                </button>
              </div>
            </div>

            {/* Pilar 3: Kardex & Piso Cero */}
            <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs hover:border-emerald-400 transition-all flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md border border-emerald-200 flex items-center gap-1">
                    <History size={11} /> Pilar 3 • Kardex & Piso Cero
                  </span>
                  <span className="font-mono text-xs font-bold text-slate-700">
                    518k Movimientos
                  </span>
                </div>

                <div className="mt-3">
                  <div className="flex items-baseline gap-2">
                    <span className="text-3xl font-black text-emerald-700">6,326</span>
                    <span className="text-xs text-slate-500 font-semibold">compras reales 2026</span>
                  </div>
                  <p className="text-xs text-slate-600 mt-1">
                    Movimientos transaccionales auditados y calibrados con piso cero real (5,224 valles negativos resueltos).
                  </p>
                  <p className="text-[11px] text-emerald-800 font-medium mt-1">
                    ✔ Registro cronológico continuo Celaya, León y Querétaro.
                  </p>
                </div>
              </div>

              <div className="pt-3 mt-3 border-t border-slate-100 flex items-center justify-between">
                <span className="text-[11px] text-slate-400">Línea de Tiempo</span>
                <button
                  type="button"
                  onClick={() => handleSwitchView('TIMELINE')}
                  className="text-xs font-bold text-emerald-700 hover:text-emerald-900 flex items-center gap-1 cursor-pointer"
                >
                  Ver Kardex <ArrowRight size={13} />
                </button>
              </div>
            </div>

            {/* Pilar 4: Requisiciones & Backorders */}
            <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs hover:border-indigo-400 transition-all flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded-md border border-indigo-200 flex items-center gap-1">
                    <FileSpreadsheet size={11} /> Pilar 4 • Requisiciones ERP
                  </span>
                  <span className="font-mono text-xs font-bold text-slate-700">
                    {requisitionMetrics.totalCount} Órdenes
                  </span>
                </div>

                <div className="mt-3">
                  <div className="flex items-baseline gap-2">
                    <span className="text-3xl font-black text-indigo-950">{requisitionMetrics.fillRate}%</span>
                    <span className="text-xs text-slate-500 font-semibold">fill rate global</span>
                  </div>
                  <p className="text-xs text-slate-600 mt-1">
                    Lead time promedio observado: <strong className="text-slate-900">{requisitionMetrics.avgLeadTime} días</strong>. Total subtotal: <strong className="text-slate-900">${(requisitionMetrics.totalSubtotal / 1000).toFixed(1)}k MXN</strong>.
                  </p>
                  <p className={`text-[11px] font-bold mt-1 ${requisitionMetrics.totalBackorder > 0 ? 'text-rose-600' : 'text-emerald-700'}`}>
                    {requisitionMetrics.totalBackorder > 0 
                      ? `⚠️ ${requisitionMetrics.totalBackorder.toLocaleString()} piezas pendientes en backorder.`
                      : '✔ Sin backorders pendientes en este lote.'}
                  </p>
                </div>
              </div>

              <div className="pt-3 mt-3 border-t border-slate-100 flex items-center justify-between">
                <span className="text-[11px] text-slate-400">Proveedores & MOV</span>
                <button
                  type="button"
                  onClick={() => handleSwitchView('REQUISITIONS')}
                  className="text-xs font-bold text-indigo-600 hover:text-indigo-800 flex items-center gap-1 cursor-pointer"
                >
                  Analizar Órdenes <ArrowRight size={13} />
                </button>
              </div>
            </div>

            {/* Pilar 5: Movimientos Internos Taller */}
            <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs hover:border-purple-400 transition-all flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-purple-700 bg-purple-50 px-2 py-0.5 rounded-md border border-purple-200 flex items-center gap-1">
                    <Wrench size={11} /> Pilar 5 • Movimientos Internos
                  </span>
                  <span className="font-mono text-xs font-bold text-slate-700">
                    {internalMetrics.totalCount} Movimientos
                  </span>
                </div>

                <div className="mt-3">
                  <div className="flex items-baseline gap-2">
                    <span className="text-3xl font-black text-purple-950">{internalMetrics.totalPieces.toLocaleString()}</span>
                    <span className="text-xs text-slate-500 font-semibold">piezas a taller / fab</span>
                  </div>
                  <p className="text-xs text-slate-600 mt-1">
                    Salidas internas conciliadas: <strong className="text-emerald-700">{internalMetrics.matchedCount} empatadas</strong> con Kardex para evitar duplicidad de stock.
                  </p>
                  <p className="text-[11px] text-amber-700 font-medium mt-1">
                    {internalMetrics.unmatchedCount > 0 
                      ? `⚡ ${internalMetrics.unmatchedCount} salidas directas a taller sin facturación comercial.`
                      : '✔ Todo conciliado con Kardex.'}
                  </p>
                </div>
              </div>

              <div className="pt-3 mt-3 border-t border-slate-100 flex items-center justify-between">
                <span className="text-[11px] text-slate-400">Consumos de Taller</span>
                <button
                  type="button"
                  onClick={() => handleSwitchView('REQUISITIONS')}
                  className="text-xs font-bold text-purple-700 hover:text-purple-900 flex items-center gap-1 cursor-pointer"
                >
                  Ver Movimientos <ArrowRight size={13} />
                </button>
              </div>
            </div>

            {/* Pilar 6: Reabastecimiento & Carrito */}
            <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs hover:border-amber-400 transition-all flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-amber-800 bg-amber-50 px-2 py-0.5 rounded-md border border-amber-200 flex items-center gap-1">
                    <ShoppingCart size={11} /> Pilar 6 • Compras Sugeridas
                  </span>
                  <span className="font-mono text-xs font-bold text-slate-700">
                    {cartItems.length} en Carrito
                  </span>
                </div>

                <div className="mt-3">
                  <div className="flex items-baseline gap-2">
                    <span className="text-3xl font-black text-rose-600">{catalogMetrics.criticalReorderCount}</span>
                    <span className="text-xs text-slate-500 font-semibold">críticos en reorden</span>
                  </div>
                  <p className="text-xs text-slate-600 mt-1">
                    Artículos con existencia física por debajo del Punto de Reorden (ROP).
                  </p>
                  <p className="text-[11px] text-blue-700 font-medium mt-1">
                    🛒 {cartItems.length} SKUs listos para generar orden a proveedor con cumplimiento de MOV/MOQ.
                  </p>
                </div>
              </div>

              <div className="pt-3 mt-3 border-t border-slate-100 flex items-center justify-between">
                <span className="text-[11px] text-slate-400">Optimización de Pedidos</span>
                <button
                  type="button"
                  onClick={() => handleSwitchView('CART')}
                  className="text-xs font-bold text-amber-700 hover:text-amber-900 flex items-center gap-1 cursor-pointer"
                >
                  Abrir Carrito <ArrowRight size={13} />
                </button>
              </div>
            </div>

          </div>
        </div>

        {/* ================= SECCIÓN DE ALERTAS CRUZADAS ENTRE SISTEMAS ================= */}
        {crossAlerts.length > 0 && (
          <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-800 flex items-center gap-2">
                  <ShieldAlert size={18} className="text-rose-600" />
                  Alertas Cruzadas Críticas Entre Documentos ({crossAlerts.length})
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Detección inteligente de incongruencias cruzando Requisiciones, CAD Físico, Catálogo ERP y Kardex.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {crossAlerts.map(alert => (
                <div 
                  key={alert.id}
                  className={`p-4 rounded-xl border flex flex-col justify-between transition-all ${
                    alert.severity === 'HIGH'
                      ? 'bg-rose-50/50 border-rose-200 hover:border-rose-300'
                      : alert.severity === 'MEDIUM'
                        ? 'bg-amber-50/50 border-amber-200 hover:border-amber-300'
                        : 'bg-indigo-50/50 border-indigo-200 hover:border-indigo-300'
                  }`}
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                        alert.severity === 'HIGH'
                          ? 'bg-rose-100 text-rose-800'
                          : alert.severity === 'MEDIUM'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-indigo-100 text-indigo-800'
                      }`}>
                        {alert.type === 'BACKORDER_CRITICAL' ? 'Backorder Crítico' :
                         alert.type === 'DISCONTINUED_IN_RACK' ? 'Descontinuado en Anaquel' :
                         alert.type === 'NO_COST_IN_RACK' ? 'Costo Cero' :
                         alert.type === 'REORDER_NO_LOCATION' ? 'Sin Celda CAD' : 'Taller sin Kardex'}
                      </span>
                      <span className="text-[10px] font-bold font-mono text-slate-600">
                        {alert.metricLabel}
                      </span>
                    </div>

                    <h4 className="text-xs font-bold text-slate-900 leading-snug">
                      {alert.title}
                    </h4>

                    <p className="text-[11px] text-slate-600 leading-tight line-clamp-3">
                      {alert.description}
                    </p>
                  </div>

                  <div className="pt-3 mt-3 border-t border-slate-200/60 flex items-center justify-between">
                    <span className="font-mono text-[11px] font-bold text-slate-800">
                      {alert.articleId}
                    </span>
                    <button
                      type="button"
                      onClick={() => openArticle360(alert.articleId)}
                      className="px-2.5 py-1 bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 rounded-lg text-xs font-bold shadow-2xs flex items-center gap-1 cursor-pointer transition-all"
                    >
                      <span>{alert.actionLabel}</span>
                      <ArrowRight size={11} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ================= TABLA DE ARTÍCULOS CONECTADOS (DRILL-DOWN A FONDO) ================= */}
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
          
          <div className="p-4 bg-slate-50/80 border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-800 flex items-center gap-2">
                <Boxes size={16} className="text-indigo-600" />
                Explorador de Artículos Conectados 360° ({filteredSkus.length} mostrados)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Haz clic en cualquier SKU para abrir la Ficha Conectada 360° con desglose en tiempo real.
              </p>
            </div>

            {/* Filtros Rápidos */}
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <button
                type="button"
                onClick={() => setSelectedFilter('ALL')}
                className={`px-2.5 py-1 rounded-lg font-bold transition-all cursor-pointer ${
                  selectedFilter === 'ALL'
                    ? 'bg-slate-900 text-white'
                    : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
                }`}
              >
                Todos
              </button>
              <button
                type="button"
                onClick={() => setSelectedFilter('CRITICAL_REORDER')}
                className={`px-2.5 py-1 rounded-lg font-bold transition-all cursor-pointer ${
                  selectedFilter === 'CRITICAL_REORDER'
                    ? 'bg-rose-600 text-white'
                    : 'bg-white border border-slate-200 text-rose-700 hover:bg-rose-50'
                }`}
              >
                En Reorden
              </button>
              <button
                type="button"
                onClick={() => setSelectedFilter('WITH_BACKORDER')}
                className={`px-2.5 py-1 rounded-lg font-bold transition-all cursor-pointer ${
                  selectedFilter === 'WITH_BACKORDER'
                    ? 'bg-indigo-600 text-white'
                    : 'bg-white border border-slate-200 text-indigo-700 hover:bg-indigo-50'
                }`}
              >
                Con Backorder
              </button>
              <button
                type="button"
                onClick={() => setSelectedFilter('WITH_CAD_LOCATION')}
                className={`px-2.5 py-1 rounded-lg font-bold transition-all cursor-pointer ${
                  selectedFilter === 'WITH_CAD_LOCATION'
                    ? 'bg-emerald-600 text-white'
                    : 'bg-white border border-slate-200 text-emerald-700 hover:bg-emerald-50'
                }`}
              >
                Con Ubicación CAD
              </button>
              <button
                type="button"
                onClick={() => setSelectedFilter('NO_CAD_LOCATION')}
                className={`px-2.5 py-1 rounded-lg font-bold transition-all cursor-pointer ${
                  selectedFilter === 'NO_CAD_LOCATION'
                    ? 'bg-amber-600 text-white'
                    : 'bg-white border border-slate-200 text-amber-800 hover:bg-amber-50'
                }`}
              >
                Sin Celda
              </button>
            </div>
          </div>

          <div className="overflow-x-auto max-h-[500px]">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-100/90 text-slate-600 font-bold sticky top-0 z-10 text-[11px] border-b border-slate-200 backdrop-blur-xs">
                <tr>
                  <th className="py-2.5 px-4">Clave SKU</th>
                  <th className="py-2.5 px-3">Estatus ERP</th>
                  <th className="py-2.5 px-3">Descripción Oficial</th>
                  <th className="py-2.5 px-3">Proveedor</th>
                  <th className="py-2.5 px-3 text-right">Existencia Sistema</th>
                  <th className="py-2.5 px-3 text-right">Punto Reorden</th>
                  <th className="py-2.5 px-3 text-right">Costo Unitario</th>
                  <th className="py-2.5 px-3 text-center">Ficha 360°</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredSkus.map(item => {
                  const sku = item.id.trim().toUpperCase();
                  const codeStatus = item.codeStatus;
                  const statusDef = codeStatus ? CODE_STATUS_DEFINITIONS[codeStatus] : null;

                  return (
                    <tr key={sku} className="hover:bg-slate-50 transition-colors">
                      <td className="py-2 px-4 font-mono font-bold text-slate-900">
                        <button
                          type="button"
                          onClick={() => openArticle360(sku)}
                          className="hover:text-indigo-600 hover:underline flex items-center gap-1.5 cursor-pointer text-left"
                          title="Abrir Ficha Conectada 360°"
                        >
                          <span>{sku}</span>
                          <span className="text-[9px] font-black bg-indigo-50 text-indigo-700 px-1 py-0.2 rounded border border-indigo-200">
                            360°
                          </span>
                        </button>
                      </td>

                      <td className="py-2 px-3">
                        {statusDef ? (
                          <span 
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${statusDef.badgeBg} ${statusDef.badgeBorder}`}
                            title={statusDef.observations}
                          >
                            [{codeStatus}] {statusDef.label.split(' ')[0]}
                          </span>
                        ) : (
                          <span className="text-slate-400 text-[10px]">Normal</span>
                        )}
                      </td>

                      <td className="py-2 px-3 text-slate-700 max-w-sm truncate" title={item.description}>
                        {item.description || '-'}
                      </td>

                      <td className="py-2 px-3 text-slate-600 font-medium truncate max-w-[140px]">
                        {item.provider || '-'}
                      </td>

                      <td className="py-2 px-3 text-right font-bold text-slate-900">
                        {getEffectiveStock(item as any).toLocaleString()}
                      </td>

                      <td className="py-2 px-3 text-right font-mono">
                        <span className={`${
                          getEffectiveStock(item as any) <= ((item as any).reorderPoint || 0) && ((item as any).reorderPoint || 0) > 0
                            ? 'text-rose-600 font-bold'
                            : 'text-slate-600'
                        }`}>
                          {(item as any).reorderPoint || 0}
                        </span>
                      </td>

                      <td className="py-2 px-3 text-right font-mono text-slate-700">
                        ${((item as any).unitCost || 0).toLocaleString('es-MX', { minimumFractionDigits: 2 })}
                      </td>

                      <td className="py-2 px-3 text-center">
                        <button
                          type="button"
                          onClick={() => openArticle360(sku)}
                          className="px-2.5 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-lg text-xs font-bold transition-all cursor-pointer inline-flex items-center gap-1 shadow-2xs"
                        >
                          <ExternalLink size={12} />
                          <span>Ver Ficha</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

        </div>

      </div>

    </div>
  );
};
