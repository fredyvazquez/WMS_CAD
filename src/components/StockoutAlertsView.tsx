import React, { useState, useMemo, useEffect } from 'react';
import { useStore } from '../store/useStore';
import { useAnalyzerStore } from '../store/useAnalyzerStore';
import { 
  AlertTriangle, Search, Download,
  Building2, Eye, Package,
  Sparkles, ChevronLeft, ChevronRight, ChevronsLeft,
  ChevronsRight, LayoutGrid, Table as TableIcon, Link2,
  TrendingDown, CheckCircle2, Loader2, Map as MapIcon
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { CODE_STATUS_DEFINITIONS } from '../utils/codeStatus';
import { getArticlePhysicalLocations, type ArticlePhysicalLocation } from '../utils/connectedArticleData';
import { fetchAllArticleMetadataSummaries } from '../utils/articleMetadataDb';
import type { ArticleMetadata } from '../types';

interface StockoutAlertsViewProps {
  onNavigateToCAD: (location: ArticlePhysicalLocation, articleId: string) => void;
  onOpenFrontal: (location: ArticlePhysicalLocation, articleId: string) => void;
  onOpenArticleSearch: (sku: string) => void;
}

export type AlertCategory = 'ALL' | 'CRITICAL_NEGATIVE' | 'OUT_OF_STOCK' | 'BELOW_REORDER' | 'TRANSFER_AVAILABLE' | 'WITH_SUBSTITUTE';
export type BranchFilter = 'ALL' | 'CELAYA' | 'LEON' | 'QRO';

export interface DesabastoItem {
  id: string; // SKU
  description: string;
  provider: string;
  category: string;
  codeStatus?: string;
  photoUrl?: string;
  // Existencias por sucursal
  celayaTheo: number;
  leonTheo: number;
  qroTheo: number;
  totalTheo: number;
  // Existencias físicas
  celayaPhys: number;
  leonPhys: number;
  qroPhys: number;
  totalPhys: number;
  // Parámetros de inventario
  reorderPoint: number;
  safetyStock: number;
  exitsAnnual: number;
  // Metadatos
  substituteId?: string;
  substituteNotes?: string;
  // Clasificación de desabasto
  isNegative: boolean;
  isOutOfStock: boolean;
  isBelowReorder: boolean;
  isTransferAvailable: boolean;
  transferSources: { branchName: string; quantity: number }[];
  primaryAlertType: 'CRITICAL_NEGATIVE' | 'OUT_OF_STOCK' | 'BELOW_REORDER' | 'TRANSFER_AVAILABLE' | 'NORMAL';
  alertBadgeLabel: string;
  locationsCount: number;
}

export const StockoutAlertsView: React.FC<StockoutAlertsViewProps> = ({
  onNavigateToCAD,
  onOpenFrontal,
  onOpenArticleSearch
}) => {
  const articles = useStore(state => state.articles);
  const branches = useStore(state => state.branches);
  const activeBranchId = useStore(state => state.activeBranchId);
  const openArticle360 = useStore(state => state.openArticle360);
  const inventoryRecords = useAnalyzerStore(state => state.inventoryRecords);

  const [searchQuery, setSearchQuery] = useState('');
  const [activeTab, setActiveTab] = useState<AlertCategory>('ALL');
  const [selectedBranch, setSelectedBranch] = useState<BranchFilter>(() => {
    if (activeBranchId === 'LEON') return 'LEON';
    if (activeBranchId === 'QRO') return 'QRO';
    return 'CELAYA';
  });
  const [viewLayout, setViewLayout] = useState<'cards' | 'table'>(() => {
    return window.innerWidth >= 1024 ? 'table' : 'cards';
  });
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(30);
  const [metadataSummaries, setMetadataSummaries] = useState<Map<string, ArticleMetadata>>(new Map());
  const [isLoadingMetadata, setIsLoadingMetadata] = useState(false);

  // Sincronizar sucursal activa si cambia en el store global
  useEffect(() => {
    if (activeBranchId === 'LEON') setSelectedBranch('LEON');
    else if (activeBranchId === 'QRO') setSelectedBranch('QRO');
    else if (activeBranchId === 'CELAYA') setSelectedBranch('CELAYA');
  }, [activeBranchId]);

  // Cargar resúmenes de fotos y sustitutos
  useEffect(() => {
    let isMounted = true;
    setIsLoadingMetadata(true);
    fetchAllArticleMetadataSummaries()
      .then(map => {
        if (isMounted) setMetadataSummaries(map);
      })
      .catch(err => console.warn('Error cargando metadatos para desabasto:', err))
      .finally(() => {
        if (isMounted) setIsLoadingMetadata(false);
      });
    return () => { isMounted = false; };
  }, []);

  const handleNavigateCAD = (articleId: string) => {
    const locs = getArticlePhysicalLocations(articleId, branches);
    if (locs.length > 0) {
      onNavigateToCAD(locs[0], articleId);
    } else {
      onOpenArticleSearch(articleId);
    }
  };

  const handleOpenFrontal = (articleId: string) => {
    const locs = getArticlePhysicalLocations(articleId, branches);
    if (locs.length > 0) {
      onOpenFrontal(locs[0], articleId);
    } else {
      onOpenArticleSearch(articleId);
    }
  };

  // Map de registros de ingeniería de inventarios (reorden, rotación, salidas)
  const analyzerMap = useMemo(() => {
    const map = new Map<string, any>();
    for (const r of inventoryRecords) {
      if (r && r.id) {
        map.set(r.id.trim().toUpperCase(), r);
      }
    }
    return map;
  }, [inventoryRecords]);

  // Mapa rápido de existencias físicas por celda y por sucursal
  const physicalDistributionMap = useMemo(() => {
    const map = new Map<string, { celaya: number; leon: number; qro: number; total: number; locationsCount: number }>();
    
    for (const b of (branches || [])) {
      const bName = b.name.toUpperCase();
      const isCelaya = bName.includes('CELAYA') || b.id === 'b-1';
      const isLeon = bName.includes('LEON');
      const isQro = bName.includes('QUERETARO') || bName.includes('QRO');

      for (const r of (b.rooms || [])) {
        const scanRacks = (racks: any[]) => {
          for (const rk of (racks || [])) {
            for (const c of (rk.cells || [])) {
              if (Array.isArray(c.items) && c.items.length > 0) {
                for (const it of c.items) {
                  if (it && it.articleId) {
                    const key = it.articleId.trim().toUpperCase();
                    const cur = map.get(key) || { celaya: 0, leon: 0, qro: 0, total: 0, locationsCount: 0 };
                    const q = Number(it.quantity) || 0;
                    if (isCelaya) cur.celaya += q;
                    else if (isLeon) cur.leon += q;
                    else if (isQro) cur.qro += q;
                    cur.total += q;
                    cur.locationsCount += 1;
                    map.set(key, cur);
                  }
                }
              } else if (c.articleId) {
                const key = c.articleId.trim().toUpperCase();
                const cur = map.get(key) || { celaya: 0, leon: 0, qro: 0, total: 0, locationsCount: 0 };
                const q = Number(c.quantity) || 0;
                if (isCelaya) cur.celaya += q;
                else if (isLeon) cur.leon += q;
                else if (isQro) cur.qro += q;
                cur.total += q;
                cur.locationsCount += 1;
                map.set(key, cur);
              }
            }
          }
        };
        scanRacks(r.racks);
        for (const a of (r.areas || [])) {
          scanRacks(a.racks);
        }
      }
    }
    return map;
  }, [branches]);

  // Análisis unificado de artículos con riesgo o alerta de desabasto
  const analyzedDesabastoItems = useMemo<DesabastoItem[]>(() => {
    if (!articles || articles.length === 0) return [];

    const items: DesabastoItem[] = [];

    for (let i = 0; i < articles.length; i++) {
      const art = articles[i];
      if (!art || !art.id) continue;
      const cleanId = art.id.trim().toUpperCase();

      const st = art.stock || {};
      const celayaTheo = Number(st['CELAYA'] ?? st['BODEGA CELAYA'] ?? 0);
      const leonTheo = Number(st['LEON'] ?? st['BODEGA LEON'] ?? 0);
      const qroTheo = Number(st['QRO'] ?? st['QUERETARO'] ?? st['BODEGA QRO'] ?? 0);
      const novoparkTheo = Number(st['NOVOPARK'] ?? 0);
      const totalTheo = Number(st['EXISTENCIA'] ?? (celayaTheo + leonTheo + qroTheo + novoparkTheo));

      const phys = physicalDistributionMap.get(cleanId) || { celaya: 0, leon: 0, qro: 0, total: 0, locationsCount: 0 };
      const meta = metadataSummaries.get(cleanId);
      const ana = analyzerMap.get(cleanId);

      const reorderPoint = ana?.reorderPoint || 0;
      const safetyStock = ana?.safetyStock || 0;
      const exitsAnnual = ana?.salesExits ?? ana?.annualSalesUnits ?? ana?.exits ?? 0;

      // Evaluar stock según sucursal seleccionada
      let branchTheo = totalTheo;
      let branchPhys = phys.total;
      if (selectedBranch === 'CELAYA') {
        branchTheo = celayaTheo;
        branchPhys = phys.celaya;
      } else if (selectedBranch === 'LEON') {
        branchTheo = leonTheo;
        branchPhys = phys.leon;
      } else if (selectedBranch === 'QRO') {
        branchTheo = qroTheo;
        branchPhys = phys.qro;
      }

      const isNegative = branchTheo < 0 || branchPhys < 0;
      const isOutOfStock = branchTheo <= 0 && branchPhys <= 0;
      const isBelowReorder = reorderPoint > 0 && branchTheo <= reorderPoint;

      // Buscar si otra sucursal tiene piezas para sugerir traspaso
      const transferSources: { branchName: string; quantity: number }[] = [];
      if (selectedBranch === 'CELAYA') {
        if (leonTheo > 0) transferSources.push({ branchName: 'León', quantity: leonTheo });
        if (qroTheo > 0) transferSources.push({ branchName: 'Querétaro', quantity: qroTheo });
      } else if (selectedBranch === 'LEON') {
        if (celayaTheo > 0) transferSources.push({ branchName: 'Celaya', quantity: celayaTheo });
        if (qroTheo > 0) transferSources.push({ branchName: 'Querétaro', quantity: qroTheo });
      } else if (selectedBranch === 'QRO') {
        if (celayaTheo > 0) transferSources.push({ branchName: 'Celaya', quantity: celayaTheo });
        if (leonTheo > 0) transferSources.push({ branchName: 'León', quantity: leonTheo });
      } else {
        // En vista global, si alguna bodega está en 0 pero otra tiene existencia
        if (celayaTheo <= 0 && (leonTheo > 0 || qroTheo > 0)) {
          if (leonTheo > 0) transferSources.push({ branchName: 'León', quantity: leonTheo });
          if (qroTheo > 0) transferSources.push({ branchName: 'Querétaro', quantity: qroTheo });
        }
      }

      const isTransferAvailable = (branchTheo <= 0) && transferSources.length > 0;
      const hasSubstitute = Boolean(meta?.substitute_article_id);

      // Si no califica en ninguna condición de desabasto, omitir
      if (!isNegative && !isOutOfStock && !isBelowReorder && !isTransferAvailable && !hasSubstitute) {
        continue;
      }

      // Clasificación principal
      let primaryAlertType: DesabastoItem['primaryAlertType'] = 'NORMAL';
      let alertBadgeLabel = 'Desabasto';

      if (isNegative) {
        primaryAlertType = 'CRITICAL_NEGATIVE';
        alertBadgeLabel = `Quiebre Negativo (${branchTheo} pz)`;
      } else if (isTransferAvailable) {
        primaryAlertType = 'TRANSFER_AVAILABLE';
        alertBadgeLabel = `Traspaso Disponible (${transferSources.map(s => `${s.branchName}: ${s.quantity}`).join(', ')})`;
      } else if (isBelowReorder) {
        primaryAlertType = 'BELOW_REORDER';
        alertBadgeLabel = `Bajo Reorden (${branchTheo} / Mín: ${reorderPoint})`;
      } else if (isOutOfStock) {
        primaryAlertType = 'OUT_OF_STOCK';
        alertBadgeLabel = 'Agotado (0 pz)';
      }

      const photoUrl = meta?.images && meta.images.length > 0 ? meta.images[0].url : undefined;

      items.push({
        id: art.id,
        description: art.description || 'Sin descripción',
        provider: art.provider || 'N/A',
        category: art.category || 'GENERAL',
        codeStatus: art.codeStatus,
        photoUrl,
        celayaTheo,
        leonTheo,
        qroTheo,
        totalTheo,
        celayaPhys: phys.celaya,
        leonPhys: phys.leon,
        qroPhys: phys.qro,
        totalPhys: phys.total,
        reorderPoint,
        safetyStock,
        exitsAnnual,
        substituteId: meta?.substitute_article_id,
        substituteNotes: meta?.substitute_notes,
        isNegative,
        isOutOfStock,
        isBelowReorder,
        isTransferAvailable,
        transferSources,
        primaryAlertType,
        alertBadgeLabel,
        locationsCount: phys.locationsCount
      });
    }

    // Ordenar con prioridad:
    // 1. Quiebres negativos más profundos primero
    // 2. Traspasos sugeridos
    // 3. Bajo punto de reorden
    // 4. Agotados
    return items.sort((a, b) => {
      if (a.isNegative && !b.isNegative) return -1;
      if (!a.isNegative && b.isNegative) return 1;
      if (a.isNegative && b.isNegative) {
        return a.totalTheo - b.totalTheo; // El más negativo arriba (-50 antes que -5)
      }
      if (a.isTransferAvailable && !b.isTransferAvailable) return -1;
      if (!a.isTransferAvailable && b.isTransferAvailable) return 1;
      if (a.isBelowReorder && !b.isBelowReorder) return -1;
      if (!a.isBelowReorder && b.isBelowReorder) return 1;
      return a.id.localeCompare(b.id);
    });
  }, [articles, physicalDistributionMap, metadataSummaries, analyzerMap, selectedBranch]);

  // Contadores de métricas KPIs
  const kpis = useMemo(() => {
    let negativeCount = 0;
    let outOfStockCount = 0;
    let belowReorderCount = 0;
    let transferCount = 0;
    let substituteCount = 0;

    for (const item of analyzedDesabastoItems) {
      if (item.isNegative) negativeCount++;
      if (item.isOutOfStock) outOfStockCount++;
      if (item.isBelowReorder) belowReorderCount++;
      if (item.isTransferAvailable) transferCount++;
      if (item.substituteId) substituteCount++;
    }

    return {
      total: analyzedDesabastoItems.length,
      negativeCount,
      outOfStockCount,
      belowReorderCount,
      transferCount,
      substituteCount
    };
  }, [analyzedDesabastoItems]);

  // Filtro activo + buscador de texto
  const filteredItems = useMemo(() => {
    let list = analyzedDesabastoItems;

    // Filtro por Tab de Alerta
    if (activeTab === 'CRITICAL_NEGATIVE') {
      list = list.filter(i => i.isNegative);
    } else if (activeTab === 'OUT_OF_STOCK') {
      list = list.filter(i => i.isOutOfStock && !i.isNegative);
    } else if (activeTab === 'BELOW_REORDER') {
      list = list.filter(i => i.isBelowReorder && !i.isNegative);
    } else if (activeTab === 'TRANSFER_AVAILABLE') {
      list = list.filter(i => i.isTransferAvailable);
    } else if (activeTab === 'WITH_SUBSTITUTE') {
      list = list.filter(i => Boolean(i.substituteId));
    }

    // Buscador de texto
    const q = searchQuery.trim().toUpperCase();
    if (q) {
      list = list.filter(i => 
        i.id.toUpperCase().includes(q) ||
        i.description.toUpperCase().includes(q) ||
        i.provider.toUpperCase().includes(q) ||
        i.category.toUpperCase().includes(q) ||
        (i.substituteId && i.substituteId.toUpperCase().includes(q))
      );
    }

    return list;
  }, [analyzedDesabastoItems, activeTab, searchQuery]);

  // Paginación
  const totalPages = Math.max(1, Math.ceil(filteredItems.length / pageSize));
  const paginatedItems = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredItems.slice(start, start + pageSize);
  }, [filteredItems, page, pageSize]);

  // Reiniciar a página 1 al cambiar filtros
  useEffect(() => {
    setPage(1);
  }, [searchQuery, activeTab, selectedBranch, pageSize]);

  // Exportar reporte de desabasto a Excel
  const handleExportExcel = () => {
    if (filteredItems.length === 0) {
      alert('No hay artículos con los filtros actuales para exportar.');
      return;
    }

    const rows = filteredItems.map(item => ({
      'CLAVE': item.id,
      'DESCRIPCIÓN': item.description,
      'PROVEEDOR': item.provider,
      'CATEGORÍA': item.category,
      'ESTATUS ERP': item.codeStatus || 'NORMAL',
      'ALERTA PRINCIPAL': item.alertBadgeLabel,
      'FÍSICO EN RACKS': item.totalPhys,
      'TEÓRICO ERP TOTAL': item.totalTheo,
      'TEÓRICO CELAYA': item.celayaTheo,
      'FÍSICO CELAYA': item.celayaPhys,
      'TEÓRICO LEÓN': item.leonTheo,
      'FÍSICO LEÓN': item.leonPhys,
      'TEÓRICO QUERÉTARO': item.qroTheo,
      'FÍSICO QUERÉTARO': item.qroPhys,
      'PUNTO REORDEN': item.reorderPoint,
      'STOCK SEGURIDAD': item.safetyStock,
      'TRASPASO SUGERIDO': item.transferSources.map(s => `${s.branchName}: ${s.quantity} pz`).join(', ') || 'N/A',
      'VERSIÓN SUSTITUTA': item.substituteId || 'N/A',
      'NOTAS SUSTITUTO': item.substituteNotes || ''
    }));

    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Alertas_Desabasto');

    const fileName = `Reporte_Desabasto_WMS_${selectedBranch}_${new Date().toISOString().slice(0, 10)}.xlsx`;
    XLSX.writeFile(wb, fileName);
  };

  return (
    <div className="flex flex-col h-full w-full bg-slate-900 text-slate-100 overflow-hidden font-sans">
      
      {/* ============================================================ */}
      {/* 1. ENCABEZADO PRINCIPAL & CONTEXTO                           */}
      {/* ============================================================ */}
      <div className="p-4 md:p-6 bg-slate-950 border-b border-slate-800 shrink-0 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-amber-500/20 text-amber-400 border border-amber-500/30 flex items-center justify-center shadow-lg shrink-0">
              <AlertTriangle size={26} />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-xl md:text-2xl font-black text-white tracking-tight">
                  Apartado de Desabasto & Quiebres de Stock
                </h1>
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-rose-500/20 text-rose-300 border border-rose-500/40 font-mono">
                  VENTAS & ALMACÉN
                </span>
                {isLoadingMetadata && (
                  <span className="inline-flex items-center gap-1.5 text-[11px] text-amber-400 bg-amber-950/60 border border-amber-500/30 px-2.5 py-0.5 rounded-full animate-pulse font-medium">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Cargando fotos y sustitutos...</span>
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                Supervisión en tiempo real de piezas agotadas, inventarios negativos, alertas de reorden y traspasos inmediatos entre sucursales.
              </p>
            </div>
          </div>

          {/* Selector de Sucursal y Botón Exportar */}
          <div className="flex items-center gap-2 flex-wrap shrink-0">
            {/* Selector de Bodega */}
            <div className="flex items-center gap-1.5 bg-slate-900 border border-slate-700 rounded-xl px-2.5 py-1.5 shadow-sm text-xs">
              <Building2 size={15} className="text-blue-400 shrink-0" />
              <span className="font-bold text-slate-400 shrink-0">Bodega:</span>
              <select
                value={selectedBranch}
                onChange={(e) => setSelectedBranch(e.target.value as BranchFilter)}
                className="bg-transparent text-white font-black focus:outline-none cursor-pointer text-xs"
              >
                <option value="CELAYA" className="bg-slate-900">Bodega Celaya</option>
                <option value="LEON" className="bg-slate-900">Bodega León</option>
                <option value="QRO" className="bg-slate-900">Bodega Querétaro</option>
                <option value="ALL" className="bg-slate-900">Todas las Bodegas (Global)</option>
              </select>
            </div>

            {/* Botón Exportar Excel */}
            <button
              type="button"
              onClick={handleExportExcel}
              className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-lg shadow-emerald-900/30 transition-all active:scale-95 cursor-pointer"
              title="Descargar listado filtrado en Excel para cotizaciones o compras"
            >
              <Download size={14} />
              <span>Exportar Excel</span>
            </button>
          </div>
        </div>

        {/* Tarjetas de Métricas Rápidas (KPIs) */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 pt-1">
          {/* 1. Negativos Críticos */}
          <button
            type="button"
            onClick={() => setActiveTab('CRITICAL_NEGATIVE')}
            className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
              activeTab === 'CRITICAL_NEGATIVE'
                ? 'bg-rose-950/80 border-rose-500 shadow-md ring-2 ring-rose-500/40'
                : 'bg-slate-900/90 border-slate-800 hover:border-slate-700'
            }`}
          >
            <div className="flex items-center justify-between text-xs text-rose-400 font-bold">
              <span>Quiebre Negativo</span>
              <span className="text-[10px] font-mono">&lt; 0 pz</span>
            </div>
            <div className="text-xl md:text-2xl font-mono font-black text-white mt-1">
              {kpis.negativeCount.toLocaleString()}
            </div>
            <span className="text-[10px] text-slate-400 block mt-0.5 truncate">
              Sobreventa / Descuadre rojo
            </span>
          </button>

          {/* 2. Traspaso Sugerido (¡Clave para ventas!) */}
          <button
            type="button"
            onClick={() => setActiveTab('TRANSFER_AVAILABLE')}
            className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
              activeTab === 'TRANSFER_AVAILABLE'
                ? 'bg-blue-950/80 border-blue-500 shadow-md ring-2 ring-blue-500/40'
                : 'bg-slate-900/90 border-slate-800 hover:border-slate-700'
            }`}
          >
            <div className="flex items-center justify-between text-xs text-blue-400 font-bold">
              <span>Traspaso Sugerido</span>
              <span className="text-[10px] font-mono">0 aquí, &gt;0 otra</span>
            </div>
            <div className="text-xl md:text-2xl font-mono font-black text-emerald-400 mt-1">
              {kpis.transferCount.toLocaleString()}
            </div>
            <span className="text-[10px] text-slate-400 block mt-0.5 truncate">
              Disponible en otra bodega
            </span>
          </button>

          {/* 3. Bajo Punto de Reorden */}
          <button
            type="button"
            onClick={() => setActiveTab('BELOW_REORDER')}
            className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
              activeTab === 'BELOW_REORDER'
                ? 'bg-amber-950/80 border-amber-500 shadow-md ring-2 ring-amber-500/40'
                : 'bg-slate-900/90 border-slate-800 hover:border-slate-700'
            }`}
          >
            <div className="flex items-center justify-between text-xs text-amber-400 font-bold">
              <span>Bajo Reorden</span>
              <span className="text-[10px] font-mono">≤ Mínimo</span>
            </div>
            <div className="text-xl md:text-2xl font-mono font-black text-white mt-1">
              {kpis.belowReorderCount.toLocaleString()}
            </div>
            <span className="text-[10px] text-slate-400 block mt-0.5 truncate">
              Riesgo inminente de falta
            </span>
          </button>

          {/* 4. Agotados Absolutos */}
          <button
            type="button"
            onClick={() => setActiveTab('OUT_OF_STOCK')}
            className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
              activeTab === 'OUT_OF_STOCK'
                ? 'bg-purple-950/80 border-purple-500 shadow-md ring-2 ring-purple-500/40'
                : 'bg-slate-900/90 border-slate-800 hover:border-slate-700'
            }`}
          >
            <div className="flex items-center justify-between text-xs text-purple-400 font-bold">
              <span>Agotados Cero</span>
              <span className="text-[10px] font-mono">= 0 pz</span>
            </div>
            <div className="text-xl md:text-2xl font-mono font-black text-white mt-1">
              {kpis.outOfStockCount.toLocaleString()}
            </div>
            <span className="text-[10px] text-slate-400 block mt-0.5 truncate">
              Sin existencia en almacén
            </span>
          </button>

          {/* 5. Total en Desabasto */}
          <button
            type="button"
            onClick={() => setActiveTab('ALL')}
            className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
              activeTab === 'ALL'
                ? 'bg-slate-800 border-slate-500 shadow-md ring-2 ring-slate-400/40'
                : 'bg-slate-900/90 border-slate-800 hover:border-slate-700'
            }`}
          >
            <div className="flex items-center justify-between text-xs text-slate-300 font-bold">
              <span>Total en Riesgo</span>
              <span className="text-[10px] font-mono">Artículos</span>
            </div>
            <div className="text-xl md:text-2xl font-mono font-black text-white mt-1">
              {kpis.total.toLocaleString()}
            </div>
            <span className="text-[10px] text-slate-400 block mt-0.5 truncate">
              Catálogo completo evaluado
            </span>
          </button>
        </div>
      </div>

      {/* ============================================================ */}
      {/* 2. BARRA DE FILTROS, BÚSQUEDA & CONTROLES                    */}
      {/* ============================================================ */}
      <div className="p-3 md:p-4 bg-slate-950/70 border-b border-slate-800 shrink-0 space-y-3">
        <div className="flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-center justify-between">
          
          {/* Buscador en Vivo */}
          <div className="relative flex-1 max-w-md">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              placeholder="Buscar por clave SKU, descripción, proveedor..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-8 py-2 bg-slate-900 border border-slate-700 rounded-xl text-xs font-medium text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
              >
                ✕
              </button>
            )}
          </div>

          {/* Filtros Rápidos en Pills */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 text-xs">
            <button
              type="button"
              onClick={() => setActiveTab('ALL')}
              className={`px-3 py-1.5 rounded-lg font-bold transition-all shrink-0 cursor-pointer ${
                activeTab === 'ALL'
                  ? 'bg-amber-500 text-slate-950 shadow-sm'
                  : 'bg-slate-900 text-slate-300 hover:bg-slate-800 border border-slate-700'
              }`}
            >
              Todos ({analyzedDesabastoItems.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('CRITICAL_NEGATIVE')}
              className={`px-3 py-1.5 rounded-lg font-bold transition-all shrink-0 cursor-pointer ${
                activeTab === 'CRITICAL_NEGATIVE'
                  ? 'bg-rose-600 text-white shadow-sm'
                  : 'bg-slate-900 text-rose-300 hover:bg-slate-800 border border-slate-700'
              }`}
            >
              🔴 Negativos ({kpis.negativeCount})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('TRANSFER_AVAILABLE')}
              className={`px-3 py-1.5 rounded-lg font-bold transition-all shrink-0 cursor-pointer ${
                activeTab === 'TRANSFER_AVAILABLE'
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'bg-slate-900 text-blue-300 hover:bg-slate-800 border border-slate-700'
              }`}
            >
              🔄 Traspaso Posible ({kpis.transferCount})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('BELOW_REORDER')}
              className={`px-3 py-1.5 rounded-lg font-bold transition-all shrink-0 cursor-pointer ${
                activeTab === 'BELOW_REORDER'
                  ? 'bg-amber-600 text-white shadow-sm'
                  : 'bg-slate-900 text-amber-300 hover:bg-slate-800 border border-slate-700'
              }`}
            >
              🟡 Bajo Reorden ({kpis.belowReorderCount})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('OUT_OF_STOCK')}
              className={`px-3 py-1.5 rounded-lg font-bold transition-all shrink-0 cursor-pointer ${
                activeTab === 'OUT_OF_STOCK'
                  ? 'bg-purple-600 text-white shadow-sm'
                  : 'bg-slate-900 text-purple-300 hover:bg-slate-800 border border-slate-700'
              }`}
            >
              ⚠️ Agotados ({kpis.outOfStockCount})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('WITH_SUBSTITUTE')}
              className={`px-3 py-1.5 rounded-lg font-bold transition-all shrink-0 cursor-pointer ${
                activeTab === 'WITH_SUBSTITUTE'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'bg-slate-900 text-emerald-300 hover:bg-slate-800 border border-slate-700'
              }`}
            >
              📦 Con Sustituto ({kpis.substituteCount})
            </button>
          </div>

          {/* Toggle Vista: Tarjetas vs Tabla */}
          <div className="flex items-center gap-1 bg-slate-900 p-1 rounded-xl border border-slate-800 shrink-0">
            <button
              type="button"
              onClick={() => setViewLayout('cards')}
              className={`p-1.5 rounded-lg text-xs font-bold transition-all ${
                viewLayout === 'cards' ? 'bg-blue-600 text-white shadow-xs' : 'text-slate-400 hover:text-white'
              }`}
              title="Vista en tarjetas"
            >
              <LayoutGrid size={15} />
            </button>
            <button
              type="button"
              onClick={() => setViewLayout('table')}
              className={`p-1.5 rounded-lg text-xs font-bold transition-all ${
                viewLayout === 'table' ? 'bg-blue-600 text-white shadow-xs' : 'text-slate-400 hover:text-white'
              }`}
              title="Vista en tabla"
            >
              <TableIcon size={15} />
            </button>
          </div>

        </div>
      </div>

      {/* ============================================================ */}
      {/* 3. LISTADO PRINCIPAL (TARJETAS O TABLA)                      */}
      {/* ============================================================ */}
      <div className="flex-1 overflow-y-auto p-4 md:p-6 space-y-4">
        {paginatedItems.length === 0 ? (
          <div className="p-12 text-center bg-slate-950/60 rounded-2xl border border-slate-800 space-y-3">
            <CheckCircle2 size={40} className="text-emerald-400 mx-auto" />
            <h3 className="text-lg font-bold text-white">
              No hay artículos en desabasto con los filtros seleccionados
            </h3>
            <p className="text-xs text-slate-400 max-w-md mx-auto">
              {searchQuery
                ? `No se encontraron coincidencias para "${searchQuery}". Intenta con otra clave o descripción.`
                : '¡Excelente noticia! No se detectaron quiebres de inventario para esta vista.'}
            </p>
          </div>
        ) : viewLayout === 'cards' ? (
          /* ================= VISTA DE TARJETAS ================= */
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {paginatedItems.map((item) => {
              const def = item.codeStatus ? CODE_STATUS_DEFINITIONS[item.codeStatus] : null;

              return (
                <div
                  key={item.id}
                  className="bg-slate-950 border border-slate-800 hover:border-slate-700 rounded-2xl p-4 shadow-xl flex flex-col justify-between gap-3 transition-all group relative overflow-hidden"
                >
                  {/* Barra de alerta superior */}
                  <div className="space-y-2.5">
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="flex items-center gap-2.5 min-w-0">
                        {item.photoUrl ? (
                          <img
                            src={item.photoUrl}
                            alt=""
                            className="w-14 h-14 rounded-xl object-cover border border-slate-700 shadow-sm shrink-0 bg-slate-900 cursor-pointer hover:scale-105 transition-all"
                            onClick={() => openArticle360(item.id)}
                            title="Toca para ver ficha completa 360°"
                          />
                        ) : (
                          <div 
                            onClick={() => openArticle360(item.id)}
                            className="w-14 h-14 rounded-xl bg-slate-900 border border-slate-800 flex items-center justify-center text-slate-500 shrink-0 cursor-pointer hover:border-slate-700"
                            title="Sin foto"
                          >
                            <Package size={22} />
                          </div>
                        )}

                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-mono font-black text-sm text-white group-hover:text-blue-400 transition-colors">
                              {item.id}
                            </span>
                            {def && (
                              <span className={`px-1.5 py-0.2 rounded text-[9px] font-bold border ${def.badgeBg} ${def.badgeBorder}`}>
                                [{item.codeStatus}] {def.label.split(' ')[0]}
                              </span>
                            )}
                          </div>
                          <p className="text-xs font-semibold text-slate-300 line-clamp-2 mt-0.5 leading-tight">
                            {item.description}
                          </p>
                          <span className="text-[10px] text-slate-500 block truncate mt-0.5">
                            {item.provider} • {item.category}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Badge de Alerta de Desabasto */}
                    <div className="pt-1">
                      {item.isNegative ? (
                        <div className="bg-rose-950/70 border border-rose-500/40 text-rose-300 text-[11px] font-bold px-2.5 py-1 rounded-xl flex items-center gap-1.5 shadow-2xs">
                          <AlertTriangle size={13} className="text-rose-400 shrink-0" />
                          <span>Quiebre Negativo: Teórico {item.totalTheo} pz</span>
                        </div>
                      ) : item.isTransferAvailable ? (
                        <div className="bg-blue-950/70 border border-blue-500/40 text-blue-300 text-[11px] font-bold px-2.5 py-1 rounded-xl flex items-center gap-1.5 shadow-2xs">
                          <Sparkles size={13} className="text-emerald-400 shrink-0" />
                          <span>Traspaso Sugerido: {item.transferSources.map(s => `${s.branchName}: ${s.quantity} pz`).join(', ')}</span>
                        </div>
                      ) : item.isBelowReorder ? (
                        <div className="bg-amber-950/70 border border-amber-500/40 text-amber-300 text-[11px] font-bold px-2.5 py-1 rounded-xl flex items-center gap-1.5 shadow-2xs">
                          <TrendingDown size={13} className="text-amber-400 shrink-0" />
                          <span>Bajo Reorden: Stock {item.totalTheo} ≤ Mínimo {item.reorderPoint} pz</span>
                        </div>
                      ) : (
                        <div className="bg-slate-900 border border-slate-800 text-slate-400 text-[11px] font-bold px-2.5 py-1 rounded-xl flex items-center gap-1.5 shadow-2xs">
                          <AlertTriangle size={13} className="text-amber-400 shrink-0" />
                          <span>Agotado Total (0 pzas)</span>
                        </div>
                      )}
                    </div>

                    {/* Cuadro de Existencias FÍSICA vs TEÓRICA */}
                    <div className="grid grid-cols-2 gap-2 bg-slate-900/90 p-2.5 rounded-xl border border-slate-800/80 text-xs">
                      <div>
                        <span className="text-[10px] uppercase font-bold text-slate-400 block">Físico en Racks:</span>
                        <span className={`font-mono font-black text-sm block mt-0.5 ${item.totalPhys > 0 ? 'text-emerald-400' : 'text-slate-500'}`}>
                          {item.totalPhys} pz
                        </span>
                        <span className="text-[10px] text-slate-500">
                          {item.locationsCount > 0 ? `${item.locationsCount} ubicaciones` : 'Sin celda'}
                        </span>
                      </div>

                      <div>
                        <span className="text-[10px] uppercase font-bold text-slate-400 block">Teórico ERP:</span>
                        <span className={`font-mono font-black text-sm block mt-0.5 ${
                          item.totalTheo < 0 ? 'text-rose-400' : item.totalTheo === 0 ? 'text-amber-400' : 'text-blue-400'
                        }`}>
                          {item.totalTheo} pz
                        </span>
                        <span className="text-[10px] text-slate-500">
                          {selectedBranch === 'ALL' ? 'Global' : selectedBranch}
                        </span>
                      </div>
                    </div>

                    {/* Desglose por Sucursal */}
                    <div className="flex items-center justify-between text-[11px] bg-slate-950/80 px-2 py-1 rounded-lg border border-slate-800/60 font-mono">
                      <span>Cel: <strong className={item.celayaTheo > 0 ? 'text-emerald-400' : item.celayaTheo < 0 ? 'text-rose-400' : 'text-slate-500'}>{item.celayaTheo}</strong></span>
                      <span>León: <strong className={item.leonTheo > 0 ? 'text-emerald-400' : item.leonTheo < 0 ? 'text-rose-400' : 'text-slate-500'}>{item.leonTheo}</strong></span>
                      <span>Qro: <strong className={item.qroTheo > 0 ? 'text-emerald-400' : item.qroTheo < 0 ? 'text-rose-400' : 'text-slate-500'}>{item.qroTheo}</strong></span>
                    </div>

                    {/* Sustituto si existe */}
                    {item.substituteId && (
                      <div className="bg-amber-950/40 border border-amber-500/30 p-2 rounded-xl text-xs flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-amber-300 min-w-0">
                          <Link2 size={13} className="shrink-0" />
                          <span className="text-[10px] truncate">
                            Versión nueva: <strong className="font-mono text-white">{item.substituteId}</strong>
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => onOpenArticleSearch(item.substituteId!)}
                          className="text-[10px] font-bold text-amber-400 hover:text-white underline cursor-pointer shrink-0"
                        >
                          Ver Sustituto
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Acciones de la Tarjeta */}
                  <div className="space-y-2 pt-2 border-t border-slate-800/80 text-xs">
                    {item.locationsCount > 0 && (
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => handleNavigateCAD(item.id)}
                          className="px-2 py-1.5 bg-emerald-600/20 hover:bg-emerald-600 text-emerald-300 hover:text-white rounded-xl font-bold flex items-center justify-center gap-1 border border-emerald-500/30 transition-all cursor-pointer text-[11px]"
                          title="Localizar en plano CAD 2D"
                        >
                          <MapIcon size={12} />
                          <span>CAD 2D</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleOpenFrontal(item.id)}
                          className="px-2 py-1.5 bg-emerald-600/20 hover:bg-emerald-600 text-emerald-300 hover:text-white rounded-xl font-bold flex items-center justify-center gap-1 border border-emerald-500/30 transition-all cursor-pointer text-[11px]"
                          title="Ver en vista frontal de celda"
                        >
                          <LayoutGrid size={12} />
                          <span>Frontal</span>
                        </button>
                      </div>
                    )}
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => onOpenArticleSearch(item.id)}
                        className="px-2.5 py-1.5 bg-blue-600/20 hover:bg-blue-600 text-blue-300 hover:text-white rounded-xl font-bold flex items-center justify-center gap-1 border border-blue-500/30 transition-all cursor-pointer"
                        title="Ver ficha completa en Buscador de Artículos"
                      >
                        <Search size={13} />
                        <span>Ficha / Buscar</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => openArticle360(item.id)}
                        className="px-2.5 py-1.5 bg-slate-900 hover:bg-slate-800 text-slate-300 hover:text-white rounded-xl font-bold flex items-center justify-center gap-1 border border-slate-700 transition-all cursor-pointer"
                        title="Abrir resumen 360°"
                      >
                        <Eye size={13} />
                        <span>Ficha 360°</span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          /* ================= VISTA DE TABLA ================= */
          <div className="bg-slate-950 border border-slate-800 rounded-2xl overflow-hidden shadow-2xl">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-900 border-b border-slate-800 text-slate-400 font-bold uppercase text-[10px] tracking-wider">
                    <th className="py-3 px-3">Artículo / Foto</th>
                    <th className="py-3 px-3">Descripción</th>
                    <th className="py-3 px-3">Alerta Desabasto</th>
                    <th className="py-3 px-3 text-right">Físico (Racks)</th>
                    <th className="py-3 px-3 text-right">Teórico ERP</th>
                    <th className="py-3 px-3 text-center">Celaya / León / Qro</th>
                    <th className="py-3 px-3 text-center">Traspaso / Reemplazo</th>
                    <th className="py-3 px-3 text-center">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {paginatedItems.map((item) => {
                    const def = item.codeStatus ? CODE_STATUS_DEFINITIONS[item.codeStatus] : null;

                    return (
                      <tr key={item.id} className="hover:bg-slate-900/60 transition-colors">
                        {/* Clave & Foto */}
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div className="flex items-center gap-2">
                            {item.photoUrl ? (
                              <img
                                src={item.photoUrl}
                                alt=""
                                className="w-9 h-9 rounded-lg object-cover border border-slate-700 shrink-0 cursor-pointer"
                                onClick={() => openArticle360(item.id)}
                              />
                            ) : (
                              <div className="w-9 h-9 rounded-lg bg-slate-900 border border-slate-800 flex items-center justify-center text-slate-500 shrink-0">
                                <Package size={16} />
                              </div>
                            )}
                            <div>
                              <div className="flex items-center gap-1">
                                <span className="font-mono font-black text-white">{item.id}</span>
                                {def && (
                                  <span className={`px-1 py-0.2 rounded text-[8px] font-bold border ${def.badgeBg} ${def.badgeBorder}`}>
                                    [{item.codeStatus}]
                                  </span>
                                )}
                              </div>
                              <span className="text-[10px] text-slate-400 block">{item.provider}</span>
                            </div>
                          </div>
                        </td>

                        {/* Descripción */}
                        <td className="py-2.5 px-3 max-w-[220px]">
                          <p className="truncate font-medium text-slate-200" title={item.description}>
                            {item.description}
                          </p>
                          <span className="text-[10px] text-slate-500">{item.category}</span>
                        </td>

                        {/* Badge de Alerta */}
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          {item.isNegative ? (
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-rose-500/20 text-rose-300 border border-rose-500/30 flex items-center gap-1 w-max">
                              <AlertTriangle size={11} /> Quiebre Negativo ({item.totalTheo})
                            </span>
                          ) : item.isTransferAvailable ? (
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-blue-500/20 text-blue-300 border border-blue-500/30 flex items-center gap-1 w-max">
                              <Sparkles size={11} /> Traspaso Sugerido
                            </span>
                          ) : item.isBelowReorder ? (
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30 flex items-center gap-1 w-max">
                              <TrendingDown size={11} /> Bajo Reorden ({item.totalTheo})
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-800 text-slate-400 border border-slate-700 flex items-center gap-1 w-max">
                              Agotado (0 pz)
                            </span>
                          )}
                        </td>

                        {/* Físico */}
                        <td className="py-2.5 px-3 text-right font-mono whitespace-nowrap">
                          <span className={`font-black text-sm ${item.totalPhys > 0 ? 'text-emerald-400' : 'text-slate-500'}`}>
                            {item.totalPhys} pz
                          </span>
                        </td>

                        {/* Teórico */}
                        <td className="py-2.5 px-3 text-right font-mono whitespace-nowrap">
                          <span className={`font-black text-sm ${
                            item.totalTheo < 0 ? 'text-rose-400' : item.totalTheo === 0 ? 'text-amber-400' : 'text-blue-400'
                          }`}>
                            {item.totalTheo} pz
                          </span>
                        </td>

                        {/* Distribución por Sucursal */}
                        <td className="py-2.5 px-3 text-center font-mono text-[11px] whitespace-nowrap">
                          <span className="text-slate-400">
                            C: <strong className={item.celayaTheo > 0 ? 'text-emerald-400' : item.celayaTheo < 0 ? 'text-rose-400' : 'text-slate-500'}>{item.celayaTheo}</strong>
                            {' · '}
                            L: <strong className={item.leonTheo > 0 ? 'text-emerald-400' : item.leonTheo < 0 ? 'text-rose-400' : 'text-slate-500'}>{item.leonTheo}</strong>
                            {' · '}
                            Q: <strong className={item.qroTheo > 0 ? 'text-emerald-400' : item.qroTheo < 0 ? 'text-rose-400' : 'text-slate-500'}>{item.qroTheo}</strong>
                          </span>
                        </td>

                        {/* Traspaso / Reemplazo */}
                        <td className="py-2.5 px-3 text-center whitespace-nowrap">
                          {item.transferSources.length > 0 ? (
                            <span className="text-[10px] font-bold text-emerald-400 bg-emerald-950/50 px-2 py-0.5 rounded border border-emerald-500/30">
                              {item.transferSources.map(s => `${s.branchName}: ${s.quantity}`).join(', ')}
                            </span>
                          ) : item.substituteId ? (
                            <button
                              type="button"
                              onClick={() => onOpenArticleSearch(item.substituteId!)}
                              className="text-[10px] font-bold text-amber-300 underline cursor-pointer hover:text-white"
                            >
                              Sust: {item.substituteId}
                            </button>
                          ) : (
                            <span className="text-slate-600 text-[10px]">-</span>
                          )}
                        </td>

                        {/* Acciones */}
                        <td className="py-2.5 px-3 text-center whitespace-nowrap">
                          <div className="flex items-center justify-center gap-1.5">
                            {item.locationsCount > 0 && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleNavigateCAD(item.id)}
                                  className="p-1.5 bg-emerald-600/20 hover:bg-emerald-600 text-emerald-300 hover:text-white rounded-lg border border-emerald-500/30 transition-colors cursor-pointer"
                                  title={`Localizar en plano CAD (${item.locationsCount} celdas)`}
                                >
                                  <MapIcon size={13} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleOpenFrontal(item.id)}
                                  className="p-1.5 bg-emerald-600/20 hover:bg-emerald-600 text-emerald-300 hover:text-white rounded-lg border border-emerald-500/30 transition-colors cursor-pointer"
                                  title="Ver en vista frontal de rack"
                                >
                                  <LayoutGrid size={13} />
                                </button>
                              </>
                            )}
                            <button
                              type="button"
                              onClick={() => onOpenArticleSearch(item.id)}
                              className="p-1.5 bg-blue-600/20 hover:bg-blue-600 text-blue-300 hover:text-white rounded-lg transition-colors cursor-pointer"
                              title="Buscar ficha y ubicaciones en almacén"
                            >
                              <Search size={13} />
                            </button>
                            <button
                              type="button"
                              onClick={() => openArticle360(item.id)}
                              className="p-1.5 bg-slate-900 hover:bg-slate-800 text-slate-300 hover:text-white rounded-lg border border-slate-700 transition-colors cursor-pointer"
                              title="Abrir resumen 360°"
                            >
                              <Eye size={13} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* ============================================================ */}
      {/* 4. BARRA DE PAGINACIÓN INFERIOR                              */}
      {/* ============================================================ */}
      <div className="p-3 md:p-4 bg-slate-950 border-t border-slate-800 shrink-0 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-400">
        <div className="flex items-center gap-2">
          <span>Mostrando <strong>{paginatedItems.length}</strong> de <strong>{filteredItems.length.toLocaleString()}</strong> artículos en desabasto</span>
          <span>•</span>
          <span>Página <strong>{page}</strong> de <strong>{totalPages}</strong></span>
        </div>

        <div className="flex items-center gap-2">
          {/* Selector de cantidad por página */}
          <div className="flex items-center gap-1.5">
            <span>Filas:</span>
            <select
              value={pageSize}
              onChange={(e) => setPageSize(Number(e.target.value))}
              className="bg-slate-900 border border-slate-700 rounded-lg px-2 py-1 text-white text-xs font-bold focus:outline-none"
            >
              <option value={15}>15</option>
              <option value={30}>30</option>
              <option value={60}>60</option>
              <option value={100}>100</option>
            </select>
          </div>

          {/* Botones de navegación de página */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setPage(1)}
              disabled={page <= 1}
              className="p-1.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-30 rounded-lg border border-slate-700 text-white cursor-pointer"
              title="Primera página"
            >
              <ChevronsLeft size={14} />
            </button>
            <button
              type="button"
              onClick={() => setPage(p => Math.max(1, p - 1))}
              disabled={page <= 1}
              className="p-1.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-30 rounded-lg border border-slate-700 text-white cursor-pointer"
              title="Página anterior"
            >
              <ChevronLeft size={14} />
            </button>
            <span className="px-2 font-mono font-bold text-white text-xs">
              {page} / {totalPages}
            </span>
            <button
              type="button"
              onClick={() => setPage(p => Math.min(totalPages, p + 1))}
              disabled={page >= totalPages}
              className="p-1.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-30 rounded-lg border border-slate-700 text-white cursor-pointer"
              title="Página siguiente"
            >
              <ChevronRight size={14} />
            </button>
            <button
              type="button"
              onClick={() => setPage(totalPages)}
              disabled={page >= totalPages}
              className="p-1.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-30 rounded-lg border border-slate-700 text-white cursor-pointer"
              title="Última página"
            >
              <ChevronsRight size={14} />
            </button>
          </div>
        </div>
      </div>

    </div>
  );
};
