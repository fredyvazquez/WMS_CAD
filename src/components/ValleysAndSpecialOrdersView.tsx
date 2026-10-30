import React, { useState, useEffect, useMemo } from 'react';
import * as XLSX from 'xlsx';
import { 
  TrendingDown, Package, Search, RefreshCw, 
  FileSpreadsheet, AlertTriangle, 
  Calculator, Sparkles, ChevronLeft, 
  ChevronRight, ChevronsLeft, ChevronsRight, Loader2, ArrowUpRight,
  ShieldAlert, Check, ChevronDown, ChevronUp, Clock
} from 'lucide-react';
import { getCachedValleysAndSpecialOrders, setCachedValleysAndSpecialOrders } from '../utils/analyzerDb';
import { KardexTimelineView } from './KardexTimelineView';

export interface NegativeValleyItem {
  clave: string;
  descripcion: string;
  proveedor: string;
  inFerreteria: boolean;
  saldoFerreteria: number | null;
  saldoKardex: number;
  minSaldoValle: number;
  maxSaldo: number;
  ajusteOffset: number;
  saldoCalibradoReal: number;
  saldoCalibradoKardex: number;
  anomalyType: 'COMPRA_SOBRE_VALLE' | 'PUNTO_CERO_REAL' | 'RECUPERACION_PARCIAL';
  anomalyDesc: string;
  celaya: number;
  leon: number;
  qro: number;
  novopark: number;
  bodegaLeon: number;
  bodegaQro: number;
  ultimaRevision: string;
  primerAno: number;
  ultimoAno: number;
  repeticiones: number;
}

export interface SpecialOrderItem {
  clave: string;
  descripcion: string;
  proveedor: string;
  movimientos: number;
  primerAno: number;
  ultimoAno: number;
  entradas: number;
  salidas: number;
  netoHistorico: number;
  saldoActual: number;
  existenciaFerreteria: number | null;
  inFerreteria: boolean;
  hasTrappedStock: boolean;
  classification: 'REGISTRO_UNICO' | 'COMPRA_VENTA_DIRECTA' | 'PEDIDO_ESPECIAL_ESPORADICO';
  classLabel: string;
  estadoHistorico: string;
}

interface ValleysSpecialPayload {
  summary: {
    generatedAt: string;
    valleys: {
      totalAnalyzedFerreteria: number;
      totalAnalyzedKardex: number;
      ferreteriaValleyCount: number;
      ferreteriaBuyOverValleyCount: number;
      ferreteriaPuntoCeroCount: number;
      ferreteriaRecupParcialCount: number;
      ferreteriaDiscrepancyUnits: number;
      allKardexValleyCount: number;
      allKardexDiscrepancyUnits: number;
    };
    specialOrders: {
      totalHistoricalSpecialOrders: number;
      movementsBreakdown: {
        mov1: number;
        mov2: number;
        mov3: number;
        mov4: number;
      };
      trappedStockCount: number;
      trappedStockUnits: number;
      inFerreteriaCount: number;
    };
  };
  negativeValleys: NegativeValleyItem[];
  specialOrders: SpecialOrderItem[];
}

export const ValleysAndSpecialOrdersView: React.FC = () => {
  const [data, setData] = useState<ValleysSpecialPayload | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'VALLEYS' | 'SPECIAL_ORDERS'>('VALLEYS');

  // Filtros Tab 1: Valles Negativos
  const [valleyScope, setValleyScope] = useState<'FERRETERIA' | 'ALL'>('FERRETERIA');
  const [valleyTypeFilter, setValleyTypeFilter] = useState<'ALL' | 'COMPRA_SOBRE_VALLE' | 'PUNTO_CERO_REAL' | 'RECUPERACION_PARCIAL'>('ALL');
  const [valleySearch, setValleySearch] = useState('');
  const [valleyPage, setValleyPage] = useState(1);
  const [valleyPageSize, setValleyPageSize] = useState(50);
  const [selectedValleyItem, setSelectedValleyItem] = useState<NegativeValleyItem | null>(null);
  const [modalTab, setModalTab] = useState<'CALIBRATION' | 'TIMELINE'>('CALIBRATION');
  const [showValleyMathBanner, setShowValleyMathBanner] = useState(true);

  // Filtros Tab 2: Pedidos Especiales
  const [specialFilter, setSpecialFilter] = useState<'ALL' | 'TRAPPED_STOCK' | 'FERRETERIA' | 'MOV_1' | 'MOV_2' | 'MOV_3_4'>('ALL');
  const [specialSearch, setSpecialSearch] = useState('');
  const [specialPage, setSpecialPage] = useState(1);
  const [specialPageSize, setSpecialPageSize] = useState(50);
  const [showSpecialMathBanner, setShowSpecialMathBanner] = useState(true);

  // Carga de datos con persistencia IndexedDB
  const loadData = async (forceRefresh = false) => {
    setIsLoading(true);
    try {
      if (!forceRefresh) {
        const cached = await getCachedValleysAndSpecialOrders();
        if (cached && cached.negativeValleys && cached.summary) {
          setData(cached);
          setIsLoading(false);
          return;
        }
      }

      const res = await fetch('/negative_valleys_and_special_orders.json');
      if (!res.ok) throw new Error(`HTTP error ${res.status}`);
      const json: ValleysSpecialPayload = await res.json();
      setData(json);
      await setCachedValleysAndSpecialOrders(json);
    } catch (err) {
      console.error('Error cargando datos de valles y pedidos especiales:', err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  // Filtrado de Valles Negativos
  const filteredValleys = useMemo(() => {
    if (!data?.negativeValleys) return [];
    const q = valleySearch.trim().toLowerCase();

    return data.negativeValleys.filter(item => {
      // Ámbito
      if (valleyScope === 'FERRETERIA' && !item.inFerreteria) return false;

      // Tipo de anomalía
      if (valleyTypeFilter !== 'ALL' && item.anomalyType !== valleyTypeFilter) return false;

      // Búsqueda
      if (!q) return true;
      return (
        item.clave.toLowerCase().includes(q) ||
        item.descripcion.toLowerCase().includes(q) ||
        item.proveedor.toLowerCase().includes(q)
      );
    });
  }, [data?.negativeValleys, valleyScope, valleyTypeFilter, valleySearch]);

  // Paginación Valles
  const totalValleyPages = Math.max(1, Math.ceil(filteredValleys.length / valleyPageSize));
  const paginatedValleys = useMemo(() => {
    const start = (valleyPage - 1) * valleyPageSize;
    return filteredValleys.slice(start, start + valleyPageSize);
  }, [filteredValleys, valleyPage, valleyPageSize]);

  // Filtrado de Pedidos Especiales
  const filteredSpecials = useMemo(() => {
    if (!data?.specialOrders) return [];
    const q = specialSearch.trim().toLowerCase();

    return data.specialOrders.filter(item => {
      // Filtros rápidos
      if (specialFilter === 'TRAPPED_STOCK' && !item.hasTrappedStock) return false;
      if (specialFilter === 'FERRETERIA' && !item.inFerreteria) return false;
      if (specialFilter === 'MOV_1' && item.movimientos !== 1) return false;
      if (specialFilter === 'MOV_2' && item.movimientos !== 2) return false;
      if (specialFilter === 'MOV_3_4' && (item.movimientos < 3 || item.movimientos > 4)) return false;

      // Búsqueda
      if (!q) return true;
      return (
        item.clave.toLowerCase().includes(q) ||
        item.descripcion.toLowerCase().includes(q) ||
        item.proveedor.toLowerCase().includes(q)
      );
    });
  }, [data?.specialOrders, specialFilter, specialSearch]);

  // Paginación Especiales
  const totalSpecialPages = Math.max(1, Math.ceil(filteredSpecials.length / specialPageSize));
  const paginatedSpecials = useMemo(() => {
    const start = (specialPage - 1) * specialPageSize;
    return filteredSpecials.slice(start, start + specialPageSize);
  }, [filteredSpecials, specialPage, specialPageSize]);

  // Exportar a Excel Valles Negativos
  const handleExportValleys = () => {
    if (!filteredValleys.length) return;
    const rows = filteredValleys.map(v => ({
      'Clave': v.clave,
      'Descripción': v.descripcion,
      'Proveedor': v.proveedor,
      'En Ferretería': v.inFerreteria ? 'SÍ' : 'NO',
      'Saldo Sistema (Ferretería)': v.saldoFerreteria !== null ? v.saldoFerreteria : '-',
      'Saldo Sistema (Kardex)': v.saldoKardex,
      'Valle Mínimo': v.minSaldoValle,
      'Desfase Offset (|Valle|)': v.ajusteOffset,
      'Stock Físico Calibrado (Real)': v.saldoCalibradoReal,
      'Tipo de Anomalía': v.anomalyType,
      'Diagnóstico': v.anomalyDesc,
      'Celaya': v.celaya,
      'León': v.leon,
      'Querétaro': v.qro,
      'Novopark': v.novopark,
      'Bodega León': v.bodegaLeon,
      'Bodega Qro': v.bodegaQro,
      'Última Revisión': v.ultimaRevision,
      'Movimientos Kardex': v.repeticiones,
      'Años': `${v.primerAno} - ${v.ultimoAno}`
    }));

    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Valles Negativos Calibrados');
    XLSX.writeFile(wb, `WMS_Auditoria_Valles_Negativos_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  // Exportar a Excel Pedidos Especiales
  const handleExportSpecials = () => {
    if (!filteredSpecials.length) return;
    const rows = filteredSpecials.map(s => ({
      'Clave': s.clave,
      'Descripción': s.descripcion,
      'Proveedor': s.proveedor,
      'Total Movimientos': s.movimientos,
      'Clasificación': s.classLabel,
      'Primer Año': s.primerAno,
      'Último Año': s.ultimoAno,
      'Entradas Históricas': s.entradas,
      'Salidas Históricas': s.salidas,
      'Neto Histórico': s.netoHistorico,
      'Stock Actual': s.saldoActual,
      'Existencia Ferretería': s.existenciaFerreteria !== null ? s.existenciaFerreteria : '-',
      'Tiene Stock Atrapado': s.hasTrappedStock ? 'SÍ (>0)' : 'NO (0)',
      'En Ferretería': s.inFerreteria ? 'SÍ' : 'NO'
    }));

    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Pedidos Especiales');
    XLSX.writeFile(wb, `WMS_Pedidos_Especiales_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  if (isLoading) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 bg-slate-50 text-slate-700 min-h-[500px]">
        <div className="w-16 h-16 rounded-2xl bg-indigo-600/10 flex items-center justify-center text-indigo-600 mb-4 animate-bounce">
          <Calculator size={36} />
        </div>
        <h3 className="text-lg font-bold text-slate-900 mb-1">
          Cargando Auditoría de Valles Negativos & Pedidos Especiales
        </h3>
        <p className="text-xs text-slate-500 mb-4">
          Analizando 57,078 registros históricos y 3,628 códigos de Ferretería...
        </p>
        <Loader2 size={24} className="animate-spin text-indigo-600" />
      </div>
    );
  }

  const valleysSummary = data?.summary.valleys;
  const specialsSummary = data?.summary.specialOrders;

  return (
    <div className="flex-1 flex flex-col h-full bg-slate-100 overflow-hidden font-sans">
      {/* Top Header */}
      <div className="bg-white border-b border-slate-200 px-4 md:px-6 py-3 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-xs">
        <div>
          <div className="flex items-center gap-2">
            <div className="p-1.5 rounded-lg bg-indigo-600 text-white shadow-sm">
              <Calculator size={20} />
            </div>
            <h1 className="text-lg font-black text-slate-900 tracking-tight">
              Ingeniería Forense: Valles Negativos & Pedidos Especiales
            </h1>
            <span className="text-[10px] bg-indigo-100 text-indigo-800 font-bold px-2 py-0.5 rounded-full uppercase tracking-wider">
              Motor Matemático
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Calibración de piso cero en compras sobre valles negativos y catálogo histórico de baja frecuencia (≤ 4 movimientos).
          </p>
        </div>

        <div className="flex items-center gap-2 self-end sm:self-auto">
          <button
            onClick={() => loadData(true)}
            className="p-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-600 transition-colors cursor-pointer text-xs flex items-center gap-1.5"
            title="Recargar datos"
          >
            <RefreshCw size={14} />
            <span className="hidden sm:inline">Refrescar</span>
          </button>

          {activeTab === 'VALLEYS' ? (
            <button
              onClick={handleExportValleys}
              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg shadow-sm transition-all flex items-center gap-1.5 cursor-pointer"
            >
              <FileSpreadsheet size={15} />
              <span>Exportar Valles ({filteredValleys.length})</span>
            </button>
          ) : (
            <button
              onClick={handleExportSpecials}
              className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-lg shadow-sm transition-all flex items-center gap-1.5 cursor-pointer"
            >
              <FileSpreadsheet size={15} />
              <span>Exportar Pedidos ({filteredSpecials.length})</span>
            </button>
          )}
        </div>
      </div>

      {/* Tabs Navigation */}
      <div className="bg-white border-b border-slate-200 px-4 md:px-6 flex items-center gap-2">
        <button
          onClick={() => { setActiveTab('VALLEYS'); setValleyPage(1); }}
          className={`py-3 px-4 font-bold text-xs md:text-sm border-b-2 transition-all flex items-center gap-2 cursor-pointer ${
            activeTab === 'VALLEYS'
              ? 'border-indigo-600 text-indigo-600'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <TrendingDown size={17} />
          <span>Auditoría de Valles Negativos & Cero Real</span>
          <span className={`text-[11px] px-2 py-0.5 rounded-full font-black ${
            activeTab === 'VALLEYS' ? 'bg-indigo-100 text-indigo-700' : 'bg-slate-100 text-slate-600'
          }`}>
            {valleysSummary ? (valleyScope === 'FERRETERIA' ? valleysSummary.ferreteriaValleyCount : valleysSummary.allKardexValleyCount) : 0}
          </span>
        </button>

        <button
          onClick={() => { setActiveTab('SPECIAL_ORDERS'); setSpecialPage(1); }}
          className={`py-3 px-4 font-bold text-xs md:text-sm border-b-2 transition-all flex items-center gap-2 cursor-pointer ${
            activeTab === 'SPECIAL_ORDERS'
              ? 'border-indigo-600 text-indigo-600'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <Package size={17} />
          <span>Catálogo de Pedidos Especiales (≤ 4 Movs)</span>
          <span className={`text-[11px] px-2 py-0.5 rounded-full font-black ${
            activeTab === 'SPECIAL_ORDERS' ? 'bg-indigo-100 text-indigo-700' : 'bg-slate-100 text-slate-600'
          }`}>
            {specialsSummary ? specialsSummary.totalHistoricalSpecialOrders.toLocaleString() : 0}
          </span>
        </button>
      </div>

      {/* TAB 1: VALLES NEGATIVOS */}
      {activeTab === 'VALLEYS' && (
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain touch-pan-y p-3 md:p-6 pb-32 md:pb-16 space-y-4">
          {/* Pedagogic Math Box */}
          {showValleyMathBanner ? (
            <div className="bg-gradient-to-r from-indigo-900 via-slate-900 to-indigo-950 text-white rounded-2xl p-4 md:p-5 shadow-lg flex flex-col md:flex-row items-start md:items-center justify-between gap-4 relative">
              <button
                onClick={() => setShowValleyMathBanner(false)}
                className="absolute top-3 right-3 text-slate-400 hover:text-white p-1.5 rounded-lg hover:bg-white/10 text-xs flex items-center gap-1 cursor-pointer transition-colors"
                title="Contraer explicación pedagógica"
              >
                <span>Contraer</span>
                <ChevronUp size={14} />
              </button>

              <div className="space-y-1 pr-16 md:pr-0">
                <div className="flex items-center gap-2">
                  <span className="p-1 rounded-md bg-indigo-500/30 text-indigo-300 font-mono text-[10px] font-bold">
                    MODELO MATEMÁTICO: PISO CERO (V_MIN = 0)
                  </span>
                  <span className="text-emerald-400 font-bold text-xs flex items-center gap-1">
                    <Sparkles size={13} /> Gaveta Física en Cero
                  </span>
                </div>
                <h2 className="text-base md:text-lg font-black tracking-tight">
                  ¿Por qué una compra de 8 sobre un saldo de -7 da físicamente 8 y no 1?
                </h2>
                <p className="text-xs text-slate-300 max-w-3xl leading-relaxed">
                  En el almacén real, las unidades físicas nunca bajan de cero: cuando el Kardex registró <strong className="text-rose-400">-7</strong> por salidas documentadas antes de facturas de compra, <strong className="text-white">la gaveta física quedó vacía (0 real, el piso mínimo alcanzado)</strong>. Al ingresar una compra de 8 piezas, entra directamente sobre gaveta en 0, dando <strong className="text-emerald-400 text-sm">8 piezas físicas reales</strong>. El ERP marca erróneamente <strong className="text-amber-300">1</strong> porque calculó las entradas sobre -7 en vez de sobre 0. La calibración simula la línea del tiempo paso a paso garantizando que el stock físico nunca baje de 0.
                </p>
              </div>

              <div className="bg-white/10 backdrop-blur-md rounded-xl p-3 border border-white/15 text-center min-w-[230px] shrink-0 self-stretch md:self-auto">
                <span className="text-[10px] text-slate-300 uppercase font-bold tracking-wider block">
                  Regla Física de Piso Cero
                </span>
                <div className="font-mono text-xs md:text-sm font-black text-amber-300 mt-1">
                  V_min = 0 (Gaveta Vacía)
                </div>
                <div className="text-[11px] text-emerald-300 font-semibold mt-0.5">
                  Stock(t) = max(0, Anterior + Ent - Sal)
                </div>
                <div className="text-[10px] text-slate-200 mt-1">
                  Ej: Gaveta en 0 + Compra de 8 = <span className="font-bold text-white text-xs bg-emerald-700/80 px-1.5 py-0.5 rounded">8 Pzas Reales</span>
                </div>
              </div>
            </div>
          ) : (
            <button
              onClick={() => setShowValleyMathBanner(true)}
              className="w-full bg-slate-900 text-slate-200 hover:text-white px-4 py-2.5 rounded-xl text-xs font-bold flex items-center justify-between border border-slate-700 shadow-sm transition-all cursor-pointer"
            >
              <div className="flex items-center gap-2">
                <Sparkles size={14} className="text-emerald-400" />
                <span>Principio de Almacén: <strong className="text-emerald-300">V_min = 0</strong> (Gaveta en 0 + Compra de 8 = 8 piezas físicas reales)</span>
              </div>
              <span className="text-[11px] text-indigo-300 flex items-center gap-1 font-semibold">
                Ver explicación pedagógica <ChevronDown size={14} />
              </span>
            </button>
          )}

          {/* KPI Mini Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 shrink-0">
            <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-2xs">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                Artículos con Valles ({valleyScope === 'FERRETERIA' ? 'Ferretería' : 'Todo Kardex'})
              </span>
              <div className="text-xl font-black text-slate-800 mt-0.5">
                {valleyScope === 'FERRETERIA' 
                  ? valleysSummary?.ferreteriaValleyCount 
                  : valleysSummary?.allKardexValleyCount}
                <span className="text-xs font-normal text-slate-400 ml-1.5">SKUs</span>
              </div>
              <span className="text-[10px] text-indigo-600 font-medium">
                Tocaron saldos &lt; 0 en su historia
              </span>
            </div>

            <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-2xs">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                Unidades en Desfase Oculto (|Valle|)
              </span>
              <div className="text-xl font-black text-indigo-600 mt-0.5">
                {valleyScope === 'FERRETERIA' 
                  ? (valleysSummary?.ferreteriaDiscrepancyUnits || 0).toLocaleString() 
                  : (valleysSummary?.allKardexDiscrepancyUnits || 0).toLocaleString()}
                <span className="text-xs font-normal text-slate-400 ml-1.5">piezas</span>
              </div>
              <span className="text-[10px] text-emerald-600 font-medium">
                Mercancía física no reflejada por omisión de piso cero
              </span>
            </div>

            <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-2xs">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                Compras sobre Valle (Real &gt; Sistema)
              </span>
              <div className="text-xl font-black text-emerald-600 mt-0.5">
                {valleyScope === 'FERRETERIA' 
                  ? valleysSummary?.ferreteriaBuyOverValleyCount 
                  : (data?.negativeValleys.filter(v => v.anomalyType === 'COMPRA_SOBRE_VALLE').length || 0)}
                <span className="text-xs font-normal text-slate-400 ml-1.5">casos</span>
              </div>
              <span className="text-[10px] text-slate-500 font-medium">
                Como tu ejemplo: saldo &ge; 0 pero con valle negativo
              </span>
            </div>

            <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-2xs">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                Punto Cero Real (Gaveta en 0)
              </span>
              <div className="text-xl font-black text-rose-600 mt-0.5">
                {valleyScope === 'FERRETERIA' 
                  ? valleysSummary?.ferreteriaPuntoCeroCount 
                  : (data?.negativeValleys.filter(v => v.anomalyType === 'PUNTO_CERO_REAL').length || 0)}
                <span className="text-xs font-normal text-slate-400 ml-1.5">códigos</span>
              </div>
              <span className="text-[10px] text-slate-500 font-medium">
                Sistema marca &lt; 0 pero en realidad la gaveta está vacía (0)
              </span>
            </div>
          </div>

          {/* Filter Bar */}
          <div className="bg-white p-3 rounded-xl border border-slate-200 shadow-2xs flex flex-wrap items-center justify-between gap-3 shrink-0">
            <div className="flex flex-wrap items-center gap-2">
              {/* Search Input */}
              <div className="relative w-72">
                <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  placeholder="Buscar código, descripción, proveedor..."
                  value={valleySearch}
                  onChange={e => { setValleySearch(e.target.value); setValleyPage(1); }}
                  className="w-full pl-9 pr-3 py-1.5 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              {/* Selector de Ámbito */}
              <div className="flex items-center bg-slate-100 p-0.5 rounded-lg border border-slate-200 text-xs">
                <button
                  onClick={() => { setValleyScope('FERRETERIA'); setValleyPage(1); }}
                  className={`px-3 py-1 rounded-md font-bold transition-all cursor-pointer ${
                    valleyScope === 'FERRETERIA'
                      ? 'bg-white text-indigo-700 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  🔧 Solo Ferretería ({valleysSummary?.ferreteriaValleyCount})
                </button>
                <button
                  onClick={() => { setValleyScope('ALL'); setValleyPage(1); }}
                  className={`px-3 py-1 rounded-md font-bold transition-all cursor-pointer ${
                    valleyScope === 'ALL'
                      ? 'bg-white text-indigo-700 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  🌐 Todo Kardex ({valleysSummary?.allKardexValleyCount})
                </button>
              </div>

              {/* Selector de Tipo */}
              <select
                value={valleyTypeFilter}
                onChange={e => { setValleyTypeFilter(e.target.value as any); setValleyPage(1); }}
                className="text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white text-slate-700 font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                <option value="ALL">Todos los tipos de valle</option>
                <option value="COMPRA_SOBRE_VALLE">🚀 Compras sobre Valle (Real &gt; Sistema)</option>
                <option value="PUNTO_CERO_REAL">🎯 Punto Cero Real (Gaveta en 0)</option>
                <option value="RECUPERACION_PARCIAL">🔄 Recuperación Parcial</option>
              </select>
            </div>

            {/* Selector de filas por página */}
            <div className="flex items-center gap-1.5 text-xs text-slate-500">
              <span>Filas:</span>
              <select
                value={valleyPageSize}
                onChange={e => { setValleyPageSize(Number(e.target.value)); setValleyPage(1); }}
                className="border border-slate-200 rounded-md px-2 py-1 text-xs bg-white text-slate-700 font-medium"
              >
                <option value={25}>25</option>
                <option value={50}>50</option>
                <option value={100}>100</option>
              </select>
            </div>
          </div>

          {/* Data Table */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-2xs overflow-hidden flex flex-col">
            <div className="overflow-x-auto min-h-[380px]">
              <table className="w-full text-left border-collapse min-w-[1050px]">
                <thead className="sticky top-0 bg-slate-100 z-10 border-b border-slate-200 shadow-2xs text-[11px] font-bold text-slate-600 uppercase tracking-wider">
                  <tr>
                    <th className="p-3 w-32">Clave</th>
                    <th className="p-3 min-w-[240px]">Descripción</th>
                    <th className="p-3 w-32 text-center">Sucursales (Ferr.)</th>
                    <th className="p-3 w-28 text-right bg-slate-50">Saldo Sistema</th>
                    <th className="p-3 w-28 text-right bg-rose-50 text-rose-800">Valle Mínimo</th>
                    <th className="p-3 w-28 text-right bg-amber-50 text-amber-800">Offset (|Valle|)</th>
                    <th className="p-3 w-36 text-right bg-emerald-50 text-emerald-900 font-extrabold">
                      Stock Físico Real
                    </th>
                    <th className="p-3 w-40 text-center">Diagnóstico / Caso</th>
                    <th className="p-3 w-20 text-center">Acción</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {paginatedValleys.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="p-8 text-center text-slate-400">
                        No se encontraron artículos con los filtros aplicados.
                      </td>
                    </tr>
                  ) : (
                    paginatedValleys.map(item => {
                      const isBuyOverValley = item.anomalyType === 'COMPRA_SOBRE_VALLE';
                      const isPuntoCero = item.anomalyType === 'PUNTO_CERO_REAL';

                      return (
                        <tr 
                          key={item.clave} 
                          className="hover:bg-indigo-50/40 transition-colors group cursor-pointer"
                          onClick={() => setSelectedValleyItem(item)}
                        >
                          {/* Clave */}
                          <td className="p-3">
                            <span className="font-mono font-bold text-indigo-700 block">
                              {item.clave}
                            </span>
                            <span className="text-[10px] text-slate-400 font-mono">
                              Prov: {item.proveedor}
                            </span>
                          </td>

                          {/* Descripción */}
                          <td className="p-3">
                            <span className="font-semibold text-slate-800 block line-clamp-1" title={item.descripcion}>
                              {item.descripcion}
                            </span>
                            <div className="flex items-center gap-1.5 mt-0.5 text-[10px] text-slate-400">
                              <span>{item.repeticiones} movs históricos</span>
                              <span>•</span>
                              <span>{item.primerAno} - {item.ultimoAno}</span>
                              {item.inFerreteria && (
                                <span className="bg-blue-100 text-blue-700 px-1 rounded text-[9px] font-bold">
                                  Ferretería
                                </span>
                              )}
                            </div>
                          </td>

                          {/* Sucursales */}
                          <td className="p-3 text-center text-[10px]">
                            {item.inFerreteria ? (
                              <div className="space-y-0.5 text-slate-600 font-mono">
                                <div>Leon: <strong className="text-slate-800">{item.leon}</strong> | Qro: <strong className="text-slate-800">{item.qro}</strong></div>
                                <div className="text-slate-400">Cel: {item.celaya} | Novo: {item.novopark}</div>
                              </div>
                            ) : (
                              <span className="text-slate-400 italic">Kardex General</span>
                            )}
                          </td>

                          {/* Saldo Sistema */}
                          <td className="p-3 text-right bg-slate-50/50">
                            <div className="font-bold text-slate-700">
                              {item.inFerreteria && item.saldoFerreteria !== null ? item.saldoFerreteria : item.saldoKardex}
                            </div>
                            {item.inFerreteria && item.saldoFerreteria !== item.saldoKardex && (
                              <span className="text-[9px] text-slate-400 block font-mono">
                                Kdx: {item.saldoKardex}
                              </span>
                            )}
                          </td>

                          {/* Valle Mínimo */}
                          <td className="p-3 text-right bg-rose-50/30">
                            <span className="inline-block px-2 py-0.5 rounded font-mono font-bold text-rose-700 bg-rose-100/80">
                              {item.minSaldoValle}
                            </span>
                          </td>

                          {/* Offset Compensatorio */}
                          <td className="p-3 text-right bg-amber-50/30">
                            <span className="font-mono font-bold text-amber-700">
                              +{item.ajusteOffset}
                            </span>
                          </td>

                          {/* Saldo Físico Calibrado (Real) */}
                          <td className="p-3 text-right bg-emerald-50/40">
                            <div className="flex items-center justify-end gap-1">
                              <span className="text-base font-black text-emerald-700 font-mono">
                                {item.saldoCalibradoReal}
                              </span>
                              {isBuyOverValley && (
                                <ArrowUpRight size={15} className="text-emerald-600 font-bold" />
                              )}
                            </div>
                            <span className="text-[9px] text-emerald-600 font-medium block">
                              {isBuyOverValley ? 'Real > Sistema' : isPuntoCero ? 'Gaveta en Cero' : 'Piso calibrado'}
                            </span>
                          </td>

                          {/* Tipo de Anomalía */}
                          <td className="p-3 text-center">
                            {isBuyOverValley ? (
                              <span className="inline-flex items-center gap-1 bg-emerald-100 text-emerald-800 text-[10px] font-bold px-2 py-1 rounded-full">
                                🚀 Compra s/ Valle
                              </span>
                            ) : isPuntoCero ? (
                              <span className="inline-flex items-center gap-1 bg-amber-100 text-amber-800 text-[10px] font-bold px-2 py-1 rounded-full">
                                🎯 Piso Cero Real
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 bg-indigo-100 text-indigo-800 text-[10px] font-bold px-2 py-1 rounded-full">
                                🔄 Recup. Parcial
                              </span>
                            )}
                          </td>

                          {/* Acción */}
                          <td className="p-3 text-center">
                            <div className="flex items-center justify-center gap-1.5">
                              <button
                                onClick={(e) => { e.stopPropagation(); setSelectedValleyItem(item); setModalTab('CALIBRATION'); }}
                                className="px-2 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded text-[11px] font-bold transition-colors cursor-pointer"
                                title="Ver Detalle de Calibración"
                              >
                                Detalle
                              </button>
                              <button
                                onClick={(e) => { e.stopPropagation(); setSelectedValleyItem(item); setModalTab('TIMELINE'); }}
                                className="px-2 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded text-[11px] font-bold transition-colors cursor-pointer flex items-center gap-1"
                                title="Ver Línea del Tiempo de Entradas y Salidas"
                              >
                                <Clock size={12} />
                                <span>Timeline</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination Footer */}
            <div className="bg-slate-50 border-t border-slate-200 p-3 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-600 shrink-0">
              <div>
                Mostrando <strong className="text-slate-800">
                  {filteredValleys.length === 0 ? 0 : (valleyPage - 1) * valleyPageSize + 1}
                </strong> - <strong className="text-slate-800">
                  {Math.min(valleyPage * valleyPageSize, filteredValleys.length)}
                </strong> de <strong className="text-slate-800">
                  {filteredValleys.length.toLocaleString()}
                </strong> artículos con valles
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  disabled={valleyPage <= 1}
                  onClick={() => setValleyPage(1)}
                  className="p-1 rounded border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                >
                  <ChevronsLeft size={16} />
                </button>
                <button
                  disabled={valleyPage <= 1}
                  onClick={() => setValleyPage(prev => Math.max(1, prev - 1))}
                  className="p-1 rounded border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                >
                  <ChevronLeft size={16} />
                </button>
                <span className="px-3 py-1 font-bold bg-white border border-slate-200 rounded text-slate-800">
                  {valleyPage} / {totalValleyPages}
                </span>
                <button
                  disabled={valleyPage >= totalValleyPages}
                  onClick={() => setValleyPage(prev => Math.min(totalValleyPages, prev + 1))}
                  className="p-1 rounded border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                >
                  <ChevronRight size={16} />
                </button>
                <button
                  disabled={valleyPage >= totalValleyPages}
                  onClick={() => setValleyPage(totalValleyPages)}
                  className="p-1 rounded border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                >
                  <ChevronsRight size={16} />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: PEDIDOS ESPECIALES */}
      {activeTab === 'SPECIAL_ORDERS' && (
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain touch-pan-y p-3 md:p-6 pb-32 md:pb-16 space-y-4">
          {/* Pedagogic Banner */}
          {showSpecialMathBanner ? (
            <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white rounded-2xl p-4 md:p-5 shadow-lg flex flex-col md:flex-row items-start md:items-center justify-between gap-4 relative">
              <button
                onClick={() => setShowSpecialMathBanner(false)}
                className="absolute top-3 right-3 text-slate-400 hover:text-white p-1.5 rounded-lg hover:bg-white/10 text-xs flex items-center gap-1 cursor-pointer transition-colors"
                title="Contraer explicación"
              >
                <span>Contraer</span>
                <ChevronUp size={14} />
              </button>

              <div className="space-y-1 pr-16 md:pr-0">
                <div className="flex items-center gap-2">
                  <span className="p-1 rounded-md bg-indigo-500/30 text-indigo-300 font-mono text-[10px] font-bold">
                    CATÁLOGO HISTÓRICO DE BAJA ROTACIÓN
                  </span>
                  <span className="text-amber-400 font-bold text-xs flex items-center gap-1">
                    <ShieldAlert size={13} /> Detección de Capital Congelado
                  </span>
                </div>
                <h2 className="text-base md:text-lg font-black tracking-tight">
                  Identificación de Pedidos Especiales (≤ 4 movimientos en toda su historia)
                </h2>
                <p className="text-xs text-slate-300 max-w-3xl leading-relaxed">
                  Estos 43,571 artículos corresponden a compras sobre pedido para clientes específicos, refacciones únicas o suministros puntuales que entraron y salieron de forma aislada. <strong className="text-amber-300">Prioridad máxima:</strong> artículos que aún mantienen <strong className="text-rose-400 font-bold">Stock Atrapado (&gt;0)</strong>, ya que representan dinero no liquidado en el almacén.
                </p>
              </div>

              <div className="bg-white/10 backdrop-blur-md rounded-xl p-3 border border-white/15 text-center min-w-[220px] shrink-0 self-stretch md:self-auto">
                <span className="text-[10px] text-slate-300 uppercase font-bold tracking-wider block">
                  Stock Atrapado Detectado
                </span>
                <div className="font-mono text-xl font-black text-rose-400 mt-0.5">
                  {specialsSummary?.trappedStockCount.toLocaleString()} SKUs
                </div>
                <div className="text-[11px] text-amber-300 font-semibold mt-0.5">
                  {specialsSummary?.trappedStockUnits.toLocaleString()} unidades sin vender
                </div>
              </div>
            </div>
          ) : (
            <button
              onClick={() => setShowSpecialMathBanner(true)}
              className="w-full bg-slate-900 text-slate-200 hover:text-white px-4 py-2.5 rounded-xl text-xs font-bold flex items-center justify-between border border-slate-700 shadow-sm transition-all cursor-pointer"
            >
              <div className="flex items-center gap-2">
                <ShieldAlert size={14} className="text-amber-400" />
                <span>Pedidos Especiales: <strong className="text-amber-300">≤ 4 movimientos históricos</strong> ({specialsSummary?.trappedStockCount.toLocaleString()} SKUs con dinero atrapado)</span>
              </div>
              <span className="text-[11px] text-indigo-300 flex items-center gap-1 font-semibold">
                Ver diagnóstico <ChevronDown size={14} />
              </span>
            </button>
          )}

          {/* Quick Filters Buttons */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              onClick={() => { setSpecialFilter('ALL'); setSpecialPage(1); }}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer border ${
                specialFilter === 'ALL'
                  ? 'bg-slate-900 text-white border-slate-900 shadow-sm'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              Todos ({specialsSummary?.totalHistoricalSpecialOrders.toLocaleString()})
            </button>

            <button
              onClick={() => { setSpecialFilter('TRAPPED_STOCK'); setSpecialPage(1); }}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer border flex items-center gap-1.5 ${
                specialFilter === 'TRAPPED_STOCK'
                  ? 'bg-rose-600 text-white border-rose-700 shadow-sm ring-2 ring-rose-400/50'
                  : 'bg-white text-rose-700 border-rose-200 hover:bg-rose-50'
              }`}
            >
              <AlertTriangle size={14} />
              <span>🚨 Con Stock Atrapado ({specialsSummary?.trappedStockCount.toLocaleString()})</span>
            </button>

            <button
              onClick={() => { setSpecialFilter('FERRETERIA'); setSpecialPage(1); }}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer border ${
                specialFilter === 'FERRETERIA'
                  ? 'bg-blue-600 text-white border-blue-700 shadow-sm'
                  : 'bg-white text-blue-700 border-blue-200 hover:bg-blue-50'
              }`}
            >
              🔧 En Ferretería ({specialsSummary?.inFerreteriaCount.toLocaleString()})
            </button>

            <button
              onClick={() => { setSpecialFilter('MOV_2'); setSpecialPage(1); }}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer border ${
                specialFilter === 'MOV_2'
                  ? 'bg-indigo-600 text-white border-indigo-700 shadow-sm'
                  : 'bg-white text-indigo-700 border-indigo-200 hover:bg-indigo-50'
              }`}
            >
              🤝 Compra-Venta Directa [2 movs] ({specialsSummary?.movementsBreakdown.mov2.toLocaleString()})
            </button>

            <button
              onClick={() => { setSpecialFilter('MOV_1'); setSpecialPage(1); }}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer border ${
                specialFilter === 'MOV_1'
                  ? 'bg-indigo-600 text-white border-indigo-700 shadow-sm'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              Alta / Único [1 mov] ({specialsSummary?.movementsBreakdown.mov1.toLocaleString()})
            </button>

            <button
              onClick={() => { setSpecialFilter('MOV_3_4'); setSpecialPage(1); }}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer border ${
                specialFilter === 'MOV_3_4'
                  ? 'bg-indigo-600 text-white border-indigo-700 shadow-sm'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              Esporádicos [3-4 movs] ({((specialsSummary?.movementsBreakdown.mov3 || 0) + (specialsSummary?.movementsBreakdown.mov4 || 0)).toLocaleString()})
            </button>
          </div>

          {/* Search Bar */}
          <div className="bg-white p-3 rounded-xl border border-slate-200 shadow-2xs flex flex-wrap items-center justify-between gap-3 shrink-0">
            <div className="relative w-full sm:w-96">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder="Buscar código de pedido especial, descripción o proveedor..."
                value={specialSearch}
                onChange={e => { setSpecialSearch(e.target.value); setSpecialPage(1); }}
                className="w-full pl-9 pr-3 py-1.5 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div className="flex items-center gap-1.5 text-xs text-slate-500">
              <span>Filas por página:</span>
              <select
                value={specialPageSize}
                onChange={e => { setSpecialPageSize(Number(e.target.value)); setSpecialPage(1); }}
                className="border border-slate-200 rounded-md px-2 py-1 text-xs bg-white text-slate-700 font-medium"
              >
                <option value={25}>25</option>
                <option value={50}>50</option>
                <option value={100}>100</option>
              </select>
            </div>
          </div>

          {/* Specials Table */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-2xs overflow-hidden flex flex-col">
            <div className="overflow-x-auto min-h-[380px]">
              <table className="w-full text-left border-collapse min-w-[1000px]">
                <thead className="sticky top-0 bg-slate-100 z-10 border-b border-slate-200 shadow-2xs text-[11px] font-bold text-slate-600 uppercase tracking-wider">
                  <tr>
                    <th className="p-3 w-32">Clave</th>
                    <th className="p-3 min-w-[240px]">Descripción</th>
                    <th className="p-3 w-40 text-center">Clasificación Especial</th>
                    <th className="p-3 w-24 text-center">Movimientos</th>
                    <th className="p-3 w-28 text-center">Años (Primer - Último)</th>
                    <th className="p-3 w-24 text-right">Entradas</th>
                    <th className="p-3 w-24 text-right">Salidas</th>
                    <th className="p-3 w-24 text-right">Neto Hist.</th>
                    <th className="p-3 w-28 text-right bg-slate-50">Stock Actual</th>
                    <th className="p-3 w-32 text-center">Diagnóstico</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {paginatedSpecials.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="p-8 text-center text-slate-400">
                        No se encontraron pedidos especiales con los filtros seleccionados.
                      </td>
                    </tr>
                  ) : (
                    paginatedSpecials.map(item => {
                      const isTrapped = item.hasTrappedStock;

                      return (
                        <tr key={item.clave} className="hover:bg-indigo-50/30 transition-colors">
                          {/* Clave */}
                          <td className="p-3">
                            <span className="font-mono font-bold text-slate-800 block">
                              {item.clave}
                            </span>
                            <span className="text-[10px] text-slate-400 font-mono">
                              Prov: {item.proveedor}
                            </span>
                          </td>

                          {/* Descripción */}
                          <td className="p-3">
                            <span className="font-semibold text-slate-800 block line-clamp-1" title={item.descripcion}>
                              {item.descripcion}
                            </span>
                            {item.inFerreteria && (
                              <span className="inline-block mt-0.5 text-[9px] bg-blue-100 text-blue-700 font-bold px-1.5 py-0.2 rounded">
                                En Existencias Ferretería (Stock Ferr: {item.existenciaFerreteria})
                              </span>
                            )}
                          </td>

                          {/* Clasificación */}
                          <td className="p-3 text-center">
                            {item.classification === 'COMPRA_VENTA_DIRECTA' ? (
                              <span className="bg-indigo-100 text-indigo-800 text-[10px] font-bold px-2 py-0.5 rounded-full inline-block">
                                Compra-Venta Directa
                              </span>
                            ) : item.classification === 'REGISTRO_UNICO' ? (
                              <span className="bg-slate-100 text-slate-700 text-[10px] font-bold px-2 py-0.5 rounded-full inline-block">
                                Registro Único
                              </span>
                            ) : (
                              <span className="bg-violet-100 text-violet-800 text-[10px] font-bold px-2 py-0.5 rounded-full inline-block">
                                Esporádico (3-4)
                              </span>
                            )}
                          </td>

                          {/* Movimientos */}
                          <td className="p-3 text-center font-mono font-bold text-slate-700">
                            {item.movimientos}
                          </td>

                          {/* Años */}
                          <td className="p-3 text-center font-mono text-[11px] text-slate-600">
                            {item.primerAno} {item.primerAno !== item.ultimoAno ? `→ ${item.ultimoAno}` : ''}
                          </td>

                          {/* Entradas */}
                          <td className="p-3 text-right font-mono text-slate-600">
                            {item.entradas}
                          </td>

                          {/* Salidas */}
                          <td className="p-3 text-right font-mono text-slate-600">
                            {item.salidas}
                          </td>

                          {/* Neto */}
                          <td className="p-3 text-right font-mono text-slate-600">
                            {item.netoHistorico}
                          </td>

                          {/* Stock Actual */}
                          <td className={`p-3 text-right font-mono font-bold ${
                            isTrapped ? 'bg-rose-50 text-rose-700 font-black' : 'text-slate-400'
                          }`}>
                            {item.saldoActual}
                          </td>

                          {/* Diagnóstico */}
                          <td className="p-3 text-center">
                            {isTrapped ? (
                              <span className="bg-rose-100 text-rose-800 text-[10px] font-black px-2 py-0.5 rounded-full inline-flex items-center gap-1">
                                <AlertTriangle size={11} /> Stock Atrapado
                              </span>
                            ) : (
                              <span className="text-slate-400 text-[10px] font-medium flex items-center justify-center gap-1">
                                <Check size={12} className="text-emerald-500" /> Liquidado
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination Footer */}
            <div className="bg-slate-50 border-t border-slate-200 p-3 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-600 shrink-0">
              <div>
                Mostrando <strong className="text-slate-800">
                  {filteredSpecials.length === 0 ? 0 : (specialPage - 1) * specialPageSize + 1}
                </strong> - <strong className="text-slate-800">
                  {Math.min(specialPage * specialPageSize, filteredSpecials.length)}
                </strong> de <strong className="text-slate-800">
                  {filteredSpecials.length.toLocaleString()}
                </strong> pedidos especiales
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  disabled={specialPage <= 1}
                  onClick={() => setSpecialPage(1)}
                  className="p-1 rounded border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                >
                  <ChevronsLeft size={16} />
                </button>
                <button
                  disabled={specialPage <= 1}
                  onClick={() => setSpecialPage(prev => Math.max(1, prev - 1))}
                  className="p-1 rounded border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                >
                  <ChevronLeft size={16} />
                </button>
                <span className="px-3 py-1 font-bold bg-white border border-slate-200 rounded text-slate-800">
                  {specialPage} / {totalSpecialPages}
                </span>
                <button
                  disabled={specialPage >= totalSpecialPages}
                  onClick={() => setSpecialPage(prev => Math.min(totalSpecialPages, prev + 1))}
                  className="p-1 rounded border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                >
                  <ChevronRight size={16} />
                </button>
                <button
                  disabled={specialPage >= totalSpecialPages}
                  onClick={() => setSpecialPage(totalSpecialPages)}
                  className="p-1 rounded border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                >
                  <ChevronsRight size={16} />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL DETALLE Y LÍNEA DEL TIEMPO */}
      {selectedValleyItem && (
        <div 
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 animate-fade-in"
          onClick={() => setSelectedValleyItem(null)}
        >
          <div 
            className={`bg-white rounded-2xl shadow-2xl border border-slate-200 w-full p-4 sm:p-5 space-y-4 animate-scale-up max-h-[92vh] flex flex-col ${
              modalTab === 'TIMELINE' ? 'max-w-4xl' : 'max-w-xl'
            }`}
            onClick={e => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex items-start justify-between pb-2 border-b border-slate-100 shrink-0">
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-bold text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded-full uppercase tracking-wider">
                    Auditoría Forense
                  </span>
                  <span className="text-[10px] bg-emerald-100 text-emerald-800 font-bold px-2 py-0.5 rounded-full">
                    Piso Cero (V_min = 0)
                  </span>
                </div>
                <h3 className="font-mono text-base font-black text-slate-900 mt-1">
                  {selectedValleyItem.clave}
                </h3>
                <p className="text-xs text-slate-600 font-medium line-clamp-1">
                  {selectedValleyItem.descripcion}
                </p>
              </div>

              {/* Sub-tabs switch */}
              <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl">
                <button
                  onClick={() => setModalTab('CALIBRATION')}
                  className={`px-3 py-1 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                    modalTab === 'CALIBRATION'
                      ? 'bg-white text-indigo-700 shadow-xs'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  Calibración
                </button>
                <button
                  onClick={() => setModalTab('TIMELINE')}
                  className={`px-3 py-1 text-xs font-bold rounded-lg transition-all cursor-pointer flex items-center gap-1.5 ${
                    modalTab === 'TIMELINE'
                      ? 'bg-indigo-600 text-white shadow-xs'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  <Clock size={13} />
                  <span>Línea del Tiempo</span>
                </button>
                <button
                  onClick={() => setSelectedValleyItem(null)}
                  className="p-1 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-200 cursor-pointer ml-1"
                >
                  ✕
                </button>
              </div>
            </div>

            {/* Modal Body */}
            {modalTab === 'CALIBRATION' ? (
              <div className="overflow-y-auto space-y-4 pr-1">
                {/* Mathematical Breakdown Box con Piso Cero Corregido */}
                <div className="bg-slate-50 rounded-xl p-4 border border-slate-200 space-y-3">
                  <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                    <Calculator size={14} className="text-indigo-600" />
                    Principio de Piso Cero en Gaveta Física
                  </h4>

                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="bg-white p-2.5 rounded-lg border border-slate-200">
                      <span className="text-[10px] text-slate-400 block font-medium">Saldo Sistema ERP</span>
                      <span className={`font-mono font-bold text-sm ${
                        (selectedValleyItem.saldoFerreteria ?? selectedValleyItem.saldoKardex) < 0 ? 'text-rose-600' : 'text-slate-800'
                      }`}>
                        {selectedValleyItem.inFerreteria && selectedValleyItem.saldoFerreteria !== null
                          ? selectedValleyItem.saldoFerreteria
                          : selectedValleyItem.saldoKardex}
                      </span>
                    </div>

                    <div className="bg-white p-2.5 rounded-lg border border-amber-200">
                      <span className="text-[10px] text-amber-700 block font-medium">Valle Mín. Sistema</span>
                      <span className="font-mono font-bold text-amber-800 text-sm">
                        {selectedValleyItem.minSaldoValle}
                      </span>
                    </div>

                    <div className="bg-emerald-50 p-2.5 rounded-lg border border-emerald-300">
                      <span className="text-[10px] text-emerald-700 block font-bold">Físico Real Simulado</span>
                      <span className="font-mono font-black text-emerald-800 text-sm">
                        {selectedValleyItem.saldoCalibradoReal}
                      </span>
                    </div>
                  </div>

                  <div className="text-xs text-slate-600 leading-relaxed bg-white p-3 rounded-lg border border-slate-200">
                    <strong className="text-indigo-700">Diagnóstico físico real:</strong>
                    <p className="mt-1">
                      {selectedValleyItem.anomalyDesc}
                    </p>
                    <div className="mt-2 pt-2 border-t border-slate-100 text-[11px] text-slate-500">
                      💡 <strong>Principio de almacén:</strong> El mínimo físico alcanzado es <strong>0 (gaveta vacía)</strong>. Las entradas posteriores ingresan sobre 0, no sobre saldo negativo imaginario.
                    </div>
                  </div>
                </div>

                {/* Sucursales Breakdown */}
                {selectedValleyItem.inFerreteria && (
                  <div className="bg-slate-50 rounded-xl p-3 border border-slate-200">
                    <h5 className="text-[11px] font-bold text-slate-700 uppercase tracking-wider mb-2">
                      Existencias por Sucursal (Documento Ferretería)
                    </h5>
                    <div className="grid grid-cols-3 gap-2 text-[11px] font-mono">
                      <div className="bg-white p-2 rounded border border-slate-100">
                        <span className="text-slate-400 block">León</span>
                        <strong className="text-slate-800">{selectedValleyItem.leon}</strong>
                      </div>
                      <div className="bg-white p-2 rounded border border-slate-100">
                        <span className="text-slate-400 block">Querétaro</span>
                        <strong className="text-slate-800">{selectedValleyItem.qro}</strong>
                      </div>
                      <div className="bg-white p-2 rounded border border-slate-100">
                        <span className="text-slate-400 block">Celaya</span>
                        <strong className="text-slate-800">{selectedValleyItem.celaya}</strong>
                      </div>
                      <div className="bg-white p-2 rounded border border-slate-100">
                        <span className="text-slate-400 block">Bodega León</span>
                        <strong className="text-slate-800">{selectedValleyItem.bodegaLeon}</strong>
                      </div>
                      <div className="bg-white p-2 rounded border border-slate-100">
                        <span className="text-slate-400 block">Bodega Qro</span>
                        <strong className="text-slate-800">{selectedValleyItem.bodegaQro}</strong>
                      </div>
                      <div className="bg-white p-2 rounded border border-slate-100">
                        <span className="text-slate-400 block">Novopark</span>
                        <strong className="text-slate-800">{selectedValleyItem.novopark}</strong>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="flex-1 overflow-y-auto min-h-0 flex flex-col">
                <KardexTimelineView initialSku={selectedValleyItem.clave} />
              </div>
            )}

            {/* Modal Footer */}
            <div className="flex items-center justify-between pt-2 border-t border-slate-100 shrink-0">
              {modalTab === 'CALIBRATION' ? (
                <button
                  onClick={() => setModalTab('TIMELINE')}
                  className="px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 cursor-pointer"
                >
                  <Clock size={14} />
                  <span>Ver todas las Entradas y Salidas en Línea del Tiempo</span>
                </button>
              ) : (
                <button
                  onClick={() => setModalTab('CALIBRATION')}
                  className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 cursor-pointer"
                >
                  <span>Volver a Resumen de Calibración</span>
                </button>
              )}

              <button
                onClick={() => setSelectedValleyItem(null)}
                className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold transition-all cursor-pointer shadow-sm"
              >
                Cerrar Detalle
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
