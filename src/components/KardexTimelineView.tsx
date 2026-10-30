import React, { useState, useEffect, useMemo } from 'react';
import * as XLSX from 'xlsx';
import { 
  Clock, ArrowDownRight, ArrowUpRight, Search, 
  AlertTriangle, Sparkles, Filter, Calendar, 
  FileSpreadsheet, ArrowLeftRight, CheckCircle2,
  ChevronDown, ChevronUp, X
} from 'lucide-react';
import { getCachedKardexTimeline, setCachedKardexTimeline } from '../utils/analyzerDb';

export interface TimelineMovement {
  y: number;
  f: string;
  doc: string;
  fol: string;
  ser: string;
  orig: string;
  dest: string;
  e: number;
  s: number;
  sys: number;
  real: number;
  isBuyOverValley?: boolean;
  isNegativeSys?: boolean;
}

interface KardexTimelineViewProps {
  initialSku?: string;
  onClose?: () => void;
  standalone?: boolean;
}

// Mapeo amigable de tipos de documento
const DOC_TYPES: Record<string, { label: string; color: string; badge: string }> = {
  COM: { label: 'Compra Proveedor', color: 'emerald', badge: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  FAC: { label: 'Factura / Venta', color: 'rose', badge: 'bg-rose-50 text-rose-700 border-rose-200' },
  DEV: { label: 'Devolución', color: 'amber', badge: 'bg-amber-50 text-amber-700 border-amber-200' },
  TRE: { label: 'Traspaso / Transferencia', color: 'blue', badge: 'bg-blue-50 text-blue-700 border-blue-200' },
  INV: { label: 'Ajuste / Inventario', color: 'purple', badge: 'bg-purple-50 text-purple-700 border-purple-200' },
  REM: { label: 'Remisión', color: 'orange', badge: 'bg-orange-50 text-orange-700 border-orange-200' }
};

export const KardexTimelineView: React.FC<KardexTimelineViewProps> = ({
  initialSku = '',
  onClose,
  standalone = false
}) => {
  const [timelineData, setTimelineData] = useState<Record<string, TimelineMovement[]> | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [selectedSku, setSelectedSku] = useState(initialSku);
  const [searchTerm, setSearchTerm] = useState('');
  const [filterType, setFilterType] = useState<'ALL' | 'ENTRADAS' | 'SALIDAS' | 'ANOMALIES'>('ALL');
  const [sortOrder, setSortOrder] = useState<'ASC' | 'DESC'>('ASC');
  const [showPedagogicInfo, setShowPedagogicInfo] = useState(true);

  // Carga con persistencia IndexedDB
  useEffect(() => {
    let isMounted = true;
    const loadTimeline = async () => {
      setIsLoading(true);
      try {
        const cached = await getCachedKardexTimeline();
        if (cached && Object.keys(cached).length > 0) {
          if (isMounted) {
            setTimelineData(cached);
            setIsLoading(false);
          }
          return;
        }

        const res = await fetch('/kardex_timeline.json');
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (isMounted) {
          setTimelineData(data);
          setIsLoading(false);
        }
        await setCachedKardexTimeline(data);
      } catch (err) {
        console.error('Error al cargar kardex_timeline:', err);
        if (isMounted) setIsLoading(false);
      }
    };

    loadTimeline();
    return () => { isMounted = false; };
  }, []);

  // Lista de SKUs disponibles
  const availableSkus = useMemo(() => {
    if (!timelineData) return [];
    return Object.keys(timelineData);
  }, [timelineData]);

  // Si no se proporcionó SKU inicial o cambió, seleccionar uno válido
  useEffect(() => {
    if (initialSku && availableSkus.includes(initialSku)) {
      setSelectedSku(initialSku);
    } else if (!selectedSku && availableSkus.length > 0) {
      setSelectedSku('455B050040' in (timelineData || {}) ? '455B050040' : availableSkus[0]);
    }
  }, [initialSku, availableSkus, timelineData]);

  // Movimientos del SKU actual
  const rawMoves = useMemo(() => {
    if (!timelineData || !selectedSku) return [];
    return timelineData[selectedSku] || [];
  }, [timelineData, selectedSku]);

  // Métricas de calibración del SKU actual
  const metrics = useMemo(() => {
    if (rawMoves.length === 0) {
      return {
        totalEntradas: 0,
        totalSalidas: 0,
        minSys: 0,
        maxSys: 0,
        lastSys: 0,
        finalReal: 0,
        buyOverValleyCount: 0,
        negativeMoveCount: 0
      };
    }

    let totalE = 0;
    let totalS = 0;
    let minSys = 0;
    let maxSys = 0;
    let buyOverValley = 0;
    let negMoves = 0;

    for (const m of rawMoves) {
      totalE += m.e;
      totalS += m.s;
      if (m.sys < minSys) minSys = m.sys;
      if (m.sys > maxSys) maxSys = m.sys;
      if (m.isBuyOverValley) buyOverValley++;
      if (m.isNegativeSys) negMoves++;
    }

    const last = rawMoves[rawMoves.length - 1];

    return {
      totalEntradas: totalE,
      totalSalidas: totalS,
      minSys,
      maxSys,
      lastSys: last ? last.sys : 0,
      finalReal: last ? last.real : 0,
      buyOverValleyCount: buyOverValley,
      negativeMoveCount: negMoves
    };
  }, [rawMoves]);

  // Filtrado y ordenamiento de movimientos
  const filteredMoves = useMemo(() => {
    let list = [...rawMoves];

    if (filterType === 'ENTRADAS') {
      list = list.filter(m => m.e > 0);
    } else if (filterType === 'SALIDAS') {
      list = list.filter(m => m.s > 0);
    } else if (filterType === 'ANOMALIES') {
      list = list.filter(m => m.isNegativeSys || m.isBuyOverValley || m.sys < 0);
    }

    if (sortOrder === 'DESC') {
      list.reverse();
    }

    return list;
  }, [rawMoves, filterType, sortOrder]);

  // Exportar la línea del tiempo a Excel
  const handleExportExcel = () => {
    if (rawMoves.length === 0) return;

    const rows = rawMoves.map((m, idx) => ({
      'Paso': idx + 1,
      'Año': m.y,
      'Fecha': m.f,
      'Tipo Documento': m.doc,
      'Folio': m.fol,
      'Serie': m.ser,
      'Origen': m.orig,
      'Destino': m.dest,
      'Entradas (+)': m.e,
      'Salidas (-)': m.s,
      'Saldo Sistema Kardex': m.sys,
      'Saldo Físico Real (Piso Cero)': m.real,
      'Compra sobre Valle': m.isBuyOverValley ? 'SÍ' : 'NO',
      'Valle Negativo Sistema': m.isNegativeSys ? 'SÍ' : 'NO'
    }));

    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'LineaTiempo');
    XLSX.writeFile(wb, `LineaTiempo_Kardex_${selectedSku}.xlsx`);
  };

  return (
    <div className={`flex flex-col bg-slate-100 ${standalone ? 'h-full flex-1 overflow-hidden' : 'max-h-[90vh]'}`}>
      {/* Header Bar */}
      <div className="bg-white border-b border-slate-200 px-4 py-3 flex flex-col md:flex-row items-start md:items-center justify-between gap-3 shadow-xs">
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-xl bg-indigo-600 text-white shadow-sm">
            <Clock size={20} />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-black text-slate-900 tracking-tight">
                Línea del Tiempo de Movimientos
              </h2>
              <span className="text-[10px] bg-emerald-100 text-emerald-800 font-bold px-2 py-0.5 rounded-full uppercase">
                Piso Cero (V_min = 0)
              </span>
            </div>
            <p className="text-xs text-slate-500">
              Reconstrucción cronológica de compras, ventas y calibración de gaveta física vacía.
            </p>
          </div>
        </div>

        {/* Selector / Buscador de SKU */}
        <div className="flex items-center gap-2 w-full md:w-auto">
          <div className="relative flex-1 md:w-64">
            <Search className="absolute left-2.5 top-2.5 text-slate-400" size={14} />
            <input
              type="text"
              placeholder="Buscar SKU / Clave..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-indigo-500"
            />
            {searchTerm && (
              <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-slate-200 rounded-lg shadow-xl max-h-48 overflow-y-auto z-50">
                {availableSkus
                  .filter(sku => sku.toLowerCase().includes(searchTerm.toLowerCase()))
                  .slice(0, 20)
                  .map(sku => (
                    <button
                      key={sku}
                      onClick={() => { setSelectedSku(sku); setSearchTerm(''); }}
                      className="w-full text-left px-3 py-1.5 text-xs hover:bg-indigo-50 hover:text-indigo-700 font-mono flex items-center justify-between cursor-pointer border-b border-slate-50"
                    >
                      <span className="font-bold">{sku}</span>
                      <span className="text-[10px] text-slate-400">
                        {timelineData?.[sku]?.length || 0} movs
                      </span>
                    </button>
                  ))}
              </div>
            )}
          </div>

          <button
            onClick={handleExportExcel}
            className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all shadow-xs cursor-pointer"
            title="Exportar a Excel"
          >
            <FileSpreadsheet size={14} />
            <span className="hidden sm:inline">Excel</span>
          </button>

          {onClose && (
            <button
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-100 cursor-pointer"
            >
              <X size={18} />
            </button>
          )}
        </div>
      </div>

      {/* Main Content Area */}
      <div className="flex-1 overflow-y-auto p-3 md:p-5 space-y-4">
        {/* Banner Pedagógico de Calibración con Piso Cero */}
        {showPedagogicInfo ? (
          <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white rounded-2xl p-4 shadow-md border border-slate-800 relative">
            <button
              onClick={() => setShowPedagogicInfo(false)}
              className="absolute top-3 right-3 text-slate-400 hover:text-white p-1 text-xs flex items-center gap-1 cursor-pointer"
              title="Contraer"
            >
              <span>Contraer</span>
              <ChevronUp size={13} />
            </button>

            <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4 pr-14 lg:pr-0">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded-md bg-indigo-500/30 text-indigo-300 font-mono text-[10px] font-bold">
                    REGLA FÍSICA DE ALMACÉN: V_MIN = 0
                  </span>
                  <span className="text-emerald-400 text-xs font-bold flex items-center gap-1">
                    <Sparkles size={12} /> Piso Físico de Gaveta
                  </span>
                </div>
                <h3 className="text-sm md:text-base font-black">
                  En el almacén real, las piezas nunca bajan de cero: la gaveta física llega a 0 (vacía).
                </h3>
                <p className="text-xs text-slate-300 max-w-2xl leading-relaxed">
                  Cuando el Kardex registra salidas con saldo negativo (ej: <span className="text-rose-400 font-bold">-7</span>), físicamente <strong className="text-white">la gaveta llegó a 0</strong>. Al ingresar una compra de <span className="text-emerald-400 font-bold">8</span> piezas, las unidades entran sobre 0, dando <strong className="text-emerald-300 font-bold">8 piezas físicas reales</strong>. El ERP arrastra el error mostrando <span className="text-amber-300 font-bold">1</span>. Esta línea del tiempo reconstruye paso a paso la existencia física exacta.
                </p>
              </div>

              <div className="bg-white/10 backdrop-blur-md rounded-xl p-3 border border-white/15 text-center min-w-[210px] shrink-0 self-stretch lg:self-auto">
                <span className="text-[10px] text-slate-300 uppercase font-bold tracking-wider block">
                  Simulación de Piso Cero
                </span>
                <div className="font-mono text-xs font-black text-amber-300 mt-1">
                  Stock Físico(t) = max(0, Ant + Ent - Sal)
                </div>
                <div className="text-[11px] text-emerald-300 font-semibold mt-1">
                  Piso mínimo: <strong className="text-white">0 pzas</strong> (Gaveta vacía)
                </div>
              </div>
            </div>
          </div>
        ) : (
          <button
            onClick={() => setShowPedagogicInfo(true)}
            className="w-full bg-slate-900 text-slate-300 hover:text-white px-4 py-2 rounded-xl text-xs font-bold flex items-center justify-between border border-slate-700 shadow-xs cursor-pointer"
          >
            <span className="flex items-center gap-2">
              <Sparkles size={14} className="text-emerald-400" />
              <span>Principio de Almacén: <strong>V_min = 0</strong> (Las gavetas físicas no bajan de cero).</span>
            </span>
            <span className="text-[11px] text-indigo-300 flex items-center gap-1 font-semibold">
              Ver explicación <ChevronDown size={14} />
            </span>
          </button>
        )}

        {/* Tarjeta de Resumen del SKU Seleccionado */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs p-4">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
            <div>
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 font-mono text-xs font-black">
                  {selectedSku}
                </span>
                <span className="text-xs text-slate-400">
                  {rawMoves.length} movimientos históricos registrados
                </span>
              </div>
              <p className="text-xs text-slate-600 mt-0.5 font-medium">
                Auditoría cronológica de transacciones y contraste entre ERP y Almacén Físico.
              </p>
            </div>

            {/* Badges de Estado */}
            <div className="flex items-center gap-2">
              {metrics.minSys < 0 && (
                <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200 flex items-center gap-1">
                  <AlertTriangle size={12} />
                  Valle Sistema: {metrics.minSys}
                </span>
              )}
              {metrics.buyOverValleyCount > 0 && (
                <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center gap-1">
                  <CheckCircle2 size={12} />
                  {metrics.buyOverValleyCount} Compras sobre Gaveta Vacía
                </span>
              )}
            </div>
          </div>

          {/* 4 KPIs de Contraste */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-3">
            <div className="bg-slate-50 p-3 rounded-xl border border-slate-200">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                Saldo Sistema Kardex
              </span>
              <div className={`text-xl font-black font-mono mt-0.5 ${metrics.lastSys < 0 ? 'text-rose-600' : 'text-slate-800'}`}>
                {metrics.lastSys}
              </div>
              <span className="text-[10px] text-slate-500">
                Último saldo reportado por ERP
              </span>
            </div>

            <div className="bg-emerald-50 p-3 rounded-xl border border-emerald-200">
              <span className="text-[10px] font-bold text-emerald-600 uppercase tracking-wider block">
                Físico Real Simulado
              </span>
              <div className="text-xl font-black font-mono text-emerald-800 mt-0.5">
                {metrics.finalReal}
              </div>
              <span className="text-[10px] text-emerald-700 font-semibold">
                Con Piso Cero (Gaveta nunca &lt; 0)
              </span>
            </div>

            <div className="bg-slate-50 p-3 rounded-xl border border-slate-200">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                Total Entradas (+)
              </span>
              <div className="text-xl font-black font-mono text-emerald-700 mt-0.5">
                +{metrics.totalEntradas}
              </div>
              <span className="text-[10px] text-slate-500">
                Compras y traspasos entrantes
              </span>
            </div>

            <div className="bg-slate-50 p-3 rounded-xl border border-slate-200">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                Total Salidas (-)
              </span>
              <div className="text-xl font-black font-mono text-rose-700 mt-0.5">
                -{metrics.totalSalidas}
              </div>
              <span className="text-[10px] text-slate-500">
                Facturas, ventas y bajas
              </span>
            </div>
          </div>
        </div>

        {/* Barra de Filtros y Orden de la Línea del Tiempo */}
        <div className="bg-white rounded-xl border border-slate-200 p-3 flex flex-wrap items-center justify-between gap-3 shadow-2xs">
          <div className="flex items-center gap-1.5 overflow-x-auto">
            <span className="text-xs font-bold text-slate-400 mr-1 flex items-center gap-1">
              <Filter size={13} /> Filtrar:
            </span>
            <button
              onClick={() => setFilterType('ALL')}
              className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                filterType === 'ALL'
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              Todos ({rawMoves.length})
            </button>
            <button
              onClick={() => setFilterType('ENTRADAS')}
              className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1 ${
                filterType === 'ENTRADAS'
                  ? 'bg-emerald-600 text-white'
                  : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
              }`}
            >
              <ArrowUpRight size={13} /> Solo Entradas
            </button>
            <button
              onClick={() => setFilterType('SALIDAS')}
              className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1 ${
                filterType === 'SALIDAS'
                  ? 'bg-rose-600 text-white'
                  : 'bg-rose-50 text-rose-700 hover:bg-rose-100'
              }`}
            >
              <ArrowDownRight size={13} /> Solo Salidas
            </button>
            <button
              onClick={() => setFilterType('ANOMALIES')}
              className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1 ${
                filterType === 'ANOMALIES'
                  ? 'bg-amber-600 text-white'
                  : 'bg-amber-50 text-amber-700 hover:bg-amber-100'
              }`}
            >
              <AlertTriangle size={13} /> Valles y Desfases ({metrics.buyOverValleyCount + metrics.negativeMoveCount})
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setSortOrder(prev => prev === 'ASC' ? 'DESC' : 'ASC')}
              className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-bold flex items-center gap-1 transition-colors cursor-pointer"
              title="Cambiar orden"
            >
              <ArrowLeftRight size={13} />
              <span>{sortOrder === 'ASC' ? 'Antiguos Primero (1...N)' : 'Recientes Primero (N...1)'}</span>
            </button>
          </div>
        </div>

        {/* LISTADO VISUAL DE LA LÍNEA DEL TIEMPO */}
        {isLoading ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center space-y-3">
            <div className="w-8 h-8 border-3 border-indigo-600 border-t-transparent rounded-full animate-spin mx-auto" />
            <p className="text-xs text-slate-500 font-medium">
              Cargando historial completo de transacciones...
            </p>
          </div>
        ) : filteredMoves.length === 0 ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center space-y-2">
            <Calendar className="mx-auto text-slate-300" size={32} />
            <h4 className="text-sm font-bold text-slate-700">Sin movimientos para este filtro</h4>
            <p className="text-xs text-slate-400">
              Prueba cambiando los filtros de Entradas/Salidas o selecciona otro artículo.
            </p>
          </div>
        ) : (
          <div className="relative pl-6 md:pl-8 space-y-3 before:content-[''] before:absolute before:left-3 md:before:left-4 before:top-2 before:bottom-2 before:w-0.5 before:bg-slate-300">
            {filteredMoves.map((m, idx) => {
              const docMeta = DOC_TYPES[m.doc] || { label: m.doc || 'Movimiento', color: 'slate', badge: 'bg-slate-100 text-slate-700 border-slate-200' };
              const isEntry = m.e > 0;
              const isExit = m.s > 0;
              const hasAnomaly = m.isNegativeSys || m.isBuyOverValley || m.sys < 0;

              return (
                <div key={idx} className="relative group">
                  {/* Nodo en la línea */}
                  <div className={`absolute -left-6 md:-left-8 top-3.5 w-4 h-4 rounded-full border-2 bg-white transition-all ${
                    m.isBuyOverValley
                      ? 'border-emerald-500 bg-emerald-500 ring-4 ring-emerald-200'
                      : m.isNegativeSys
                      ? 'border-rose-500 bg-rose-500 ring-4 ring-rose-200'
                      : isEntry
                      ? 'border-emerald-500'
                      : isExit
                      ? 'border-rose-500'
                      : 'border-slate-400'
                  }`} />

                  {/* Tarjeta de Movimiento */}
                  <div className={`bg-white rounded-xl border p-3.5 shadow-2xs transition-all hover:shadow-xs ${
                    hasAnomaly ? 'border-amber-300 bg-amber-50/20' : 'border-slate-200'
                  }`}>
                    <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2">
                      {/* Fecha y Documento */}
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-xs font-black text-slate-900 bg-slate-100 px-2 py-0.5 rounded">
                          {m.f || `${m.y}-01-01`}
                        </span>
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border uppercase ${docMeta.badge}`}>
                          {docMeta.label} {m.doc && `[${m.doc}]`}
                        </span>
                        {(m.fol || m.ser) && (
                          <span className="text-[11px] font-mono text-slate-500 font-semibold">
                            #{m.ser}{m.fol}
                          </span>
                        )}
                      </div>

                      {/* Cantidad de Entrada / Salida */}
                      <div className="flex items-center gap-2">
                        {isEntry && (
                          <span className="px-2.5 py-1 bg-emerald-100 text-emerald-800 rounded-lg text-xs font-black font-mono flex items-center gap-1">
                            <ArrowUpRight size={14} /> +{m.e} Pzas
                          </span>
                        )}
                        {isExit && (
                          <span className="px-2.5 py-1 bg-rose-100 text-rose-800 rounded-lg text-xs font-black font-mono flex items-center gap-1">
                            <ArrowDownRight size={14} /> -{m.s} Pzas
                          </span>
                        )}
                        {!isEntry && !isExit && (
                          <span className="px-2 py-0.5 bg-slate-100 text-slate-600 rounded text-xs font-mono">
                            0 Pzas
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Origen y Destino */}
                    {(m.orig || m.dest) && (
                      <div className="mt-2 text-xs text-slate-500 flex items-center gap-1.5 flex-wrap">
                        <span className="font-semibold text-slate-600">Ruta:</span>
                        <span>{m.orig || 'Almacén'}</span>
                        <span className="text-slate-400">➔</span>
                        <span className="font-medium text-slate-700">{m.dest || 'Destino'}</span>
                      </div>
                    )}

                    {/* Comparativa de Saldos: Sistema vs. Físico Real */}
                    <div className="mt-2.5 pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3 text-xs font-mono">
                      <div className="flex items-center gap-3">
                        <div className="flex items-center gap-1.5">
                          <span className="text-slate-400 font-sans text-[11px]">Saldo Kardex ERP:</span>
                          <span className={`font-bold px-1.5 py-0.5 rounded ${
                            m.sys < 0 ? 'bg-rose-100 text-rose-800' : 'bg-slate-100 text-slate-800'
                          }`}>
                            {m.sys}
                          </span>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <span className="text-emerald-700 font-sans text-[11px] font-bold">Físico Real (Piso 0):</span>
                          <span className="font-black bg-emerald-100 text-emerald-800 px-1.5 py-0.5 rounded">
                            {m.real}
                          </span>
                        </div>
                      </div>

                      {/* Alerta de Desfase / Valle */}
                      {m.isBuyOverValley && (
                        <span className="text-[11px] text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded font-sans font-bold flex items-center gap-1">
                          <Sparkles size={12} /> Compra sobre Gaveta Vacía (+{m.e} reales)
                        </span>
                      )}
                      {m.sys < 0 && (
                        <span className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded font-sans font-medium flex items-center gap-1">
                          <AlertTriangle size={12} /> Saldo ERP negativo ({m.sys}). Gaveta física = 0
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
