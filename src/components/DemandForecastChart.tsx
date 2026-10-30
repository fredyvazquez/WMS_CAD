import React, { useState, useMemo } from 'react';
import type { ForecastResult } from '../utils/forecastingEngine';
import { 
  TrendingUp, Eye, EyeOff, ShoppingBag, Truck, Package, Layers, Calendar, Shield, AlertCircle, CheckCircle, Pin
} from 'lucide-react';

interface Props {
  forecastData: ForecastResult;
  activeModel: 'seasonalHoltWinters' | 'movingAverage' | 'exponentialSmoothing' | 'all';
  onModelChange: (model: 'seasonalHoltWinters' | 'movingAverage' | 'exponentialSmoothing' | 'all') => void;
  reorderPoint?: number;
  currentStock?: number;
}

interface HoveredPoint {
  index: number;
  isPast: boolean;
  label: string;
  fullDate: string;
  value: number;
  ventasLocales?: number;
  traspasosSalida?: number;
  totalSalidas?: number;
  totalEntradas?: number;
  saldoReal?: number;
  lowBound?: number;
  highBound?: number;
  modelName?: string;
  seasonalFactor?: number;
  x: number;
  y: number;
}

export const DemandForecastChart: React.FC<Props> = ({
  forecastData,
  activeModel,
  onModelChange,
  reorderPoint = 0,
  currentStock = 0
}) => {
  // Toggles de visibilidad de series en gráfica
  const [showConfidence, setShowConfidence] = useState(true);
  const [showInventoryRefs, setShowInventoryRefs] = useState(true);
  const [showDataLabels, setShowDataLabels] = useState(true);
  
  // Toggles para desglosar Entradas y Traspasos solicitados por el usuario
  const [showEntries, setShowEntries] = useState(true);
  const [showTransfers, setShowTransfers] = useState(true);
  const [showLocalSales, setShowLocalSales] = useState(true);
  
  const [hoveredPoint, setHoveredPoint] = useState<HoveredPoint | null>(null);
  const [pinnedIndex, setPinnedIndex] = useState<number | null>(null);

  // Extraer series
  const history = forecastData.historicalSeries;
  const selectedForecast = activeModel === 'all' 
    ? forecastData.forecasts.seasonalHoltWinters 
    : forecastData.forecasts[activeModel];

  // Construir timeline unificada: Pasado -> Futuro
  const timeline = useMemo(() => {
    const list: Array<{
      key: string;
      label: string;
      fullDate: string;
      isPast: boolean;
      isCurrent: boolean;
      historicalSales?: number;
      ventasLocales?: number;
      traspasosSalida?: number;
      totalSalidas?: number;
      totalEntradas?: number;
      saldoReal?: number;
      forecastUnits?: number;
      lowBound?: number;
      highBound?: number;
      hwUnits?: number;
      maUnits?: number;
      sesUnits?: number;
      seasonalFactor?: number;
    }> = [];

    // 1. Histórico pasado
    history.forEach((h) => {
      list.push({
        key: h.monthKey,
        label: h.monthName,
        fullDate: h.fullMonthName,
        isPast: true,
        isCurrent: !!h.isCurrentMonth,
        historicalSales: h.sales,
        ventasLocales: h.ventasLocales,
        traspasosSalida: h.traspasosSalida,
        totalSalidas: h.totalSalidas,
        totalEntradas: h.totalEntradas,
        saldoReal: h.saldoReal
      });
    });

    // 2. Futuro proyectado
    const hwList = forecastData.forecasts.seasonalHoltWinters;
    const maList = forecastData.forecasts.movingAverage;
    const sesList = forecastData.forecasts.exponentialSmoothing;

    selectedForecast.forEach((f, idx) => {
      list.push({
        key: f.monthKey,
        label: f.monthName,
        fullDate: f.fullMonthName,
        isPast: false,
        isCurrent: false,
        forecastUnits: f.projectedUnits,
        lowBound: f.lowBound,
        highBound: f.highBound,
        hwUnits: hwList[idx]?.projectedUnits,
        maUnits: maList[idx]?.projectedUnits,
        sesUnits: sesList[idx]?.projectedUnits,
        seasonalFactor: f.seasonalFactor
      });
    });

    return list;
  }, [history, selectedForecast, forecastData]);

  const historyLength = history.length;
  const lastHistoryIdx = Math.max(0, historyLength - 1);

  // Ancho dinámico del SVG según la cantidad de meses (permite scroll horizontal suave)
  const padding = { top: 45, right: 60, bottom: 85, left: 65 };
  const width = Math.max(960, timeline.length * 34);
  const height = 430;
  const plotWidth = width - padding.left - padding.right;
  const plotHeight = height - padding.top - padding.bottom;

  // Escalas matemáticas X e Y
  const { maxVal, getY, getX } = useMemo(() => {
    const historicalMaxes: number[] = [0];
    history.forEach(h => {
      historicalMaxes.push(h.sales || 0);
      if (showEntries && h.totalEntradas) historicalMaxes.push(h.totalEntradas);
      if (showTransfers && h.traspasosSalida) historicalMaxes.push(h.traspasosSalida);
      if (showLocalSales && h.ventasLocales) historicalMaxes.push(h.ventasLocales);
    });

    let max = Math.max(
      ...historicalMaxes,
      ...selectedForecast.map(f => f.highBound || f.projectedUnits),
      reorderPoint || 0,
      10
    );

    // Si el stock actual es muy grande (ej. 500 cuando se venden 3), no descalabrar la gráfica
    if (showInventoryRefs && currentStock > 0 && currentStock <= max * 3) {
      max = Math.max(max, currentStock);
    }

    // Techo holgado redondeado
    const niceMax = Math.ceil((max * 1.25) / 5) * 5;

    const getXPos = (index: number) => {
      if (timeline.length <= 1) return padding.left;
      return padding.left + (index / (timeline.length - 1)) * plotWidth;
    };

    const getYPos = (val: number) => {
      const safeVal = Math.max(0, val);
      return padding.top + plotHeight - (safeVal / niceMax) * plotHeight;
    };

    return { maxVal: niceMax, getY: getYPos, getX: getXPos };
  }, [history, selectedForecast, reorderPoint, currentStock, showInventoryRefs, showEntries, showTransfers, showLocalSales, timeline.length, plotWidth, plotHeight, padding.left, padding.top]);

  // Generador de caminos SVG (Path data)
  // 1. Camino de Demanda Activa Principal (Pasado)
  const historyPath = useMemo(() => {
    if (historyLength === 0) return '';
    const points = history.map((h, i) => `${getX(i).toFixed(1)},${getY(h.sales).toFixed(1)}`);
    return `M ${points.join(' L ')}`;
  }, [history, historyLength, getX, getY]);

  const historyAreaPath = useMemo(() => {
    if (historyLength === 0) return '';
    const startX = getX(0).toFixed(1);
    const endX = getX(lastHistoryIdx).toFixed(1);
    const baseY = (padding.top + plotHeight).toFixed(1);
    const points = history.map((h, i) => `${getX(i).toFixed(1)},${getY(h.sales).toFixed(1)}`);
    return `M ${startX},${baseY} L ${points.join(' L ')} L ${endX},${baseY} Z`;
  }, [history, historyLength, lastHistoryIdx, getX, getY, padding.top, plotHeight]);

  // 2. Camino de Entradas al Almacén (Compras + Recepciones de Traspaso)
  const entriesPath = useMemo(() => {
    if (historyLength === 0 || !showEntries) return '';
    const points = history.map((h, i) => `${getX(i).toFixed(1)},${getY(h.totalEntradas || 0).toFixed(1)}`);
    return `M ${points.join(' L ')}`;
  }, [history, historyLength, showEntries, getX, getY]);

  // 3. Camino de Traspasos Salientes (Transferencias a otras sucursales)
  const transfersPath = useMemo(() => {
    if (historyLength === 0 || !showTransfers) return '';
    const points = history.map((h, i) => `${getX(i).toFixed(1)},${getY(h.traspasosSalida || 0).toFixed(1)}`);
    return `M ${points.join(' L ')}`;
  }, [history, historyLength, showTransfers, getX, getY]);

  // 4. Camino de Ventas Locales (Mostrador / Factura)
  const localSalesPath = useMemo(() => {
    if (historyLength === 0 || !showLocalSales) return '';
    const points = history.map((h, i) => `${getX(i).toFixed(1)},${getY(h.ventasLocales || 0).toFixed(1)}`);
    return `M ${points.join(' L ')}`;
  }, [history, historyLength, showLocalSales, getX, getY]);

  // 5. Camino de Pronóstico (Futuro)
  const currentAnchorSales = history[lastHistoryIdx]?.sales || 0;

  const forecastPath = useMemo(() => {
    if (selectedForecast.length === 0) return '';
    const startPoint = `${getX(lastHistoryIdx).toFixed(1)},${getY(currentAnchorSales).toFixed(1)}`;
    const futurePoints = selectedForecast.map((f, idx) => {
      const i = historyLength + idx;
      return `${getX(i).toFixed(1)},${getY(f.projectedUnits).toFixed(1)}`;
    });
    return `M ${startPoint} L ${futurePoints.join(' L ')}`;
  }, [selectedForecast, historyLength, lastHistoryIdx, currentAnchorSales, getX, getY]);

  // 6. Banda de Confianza (Optimista / Pesimista)
  const confidenceAreaPath = useMemo(() => {
    if (selectedForecast.length === 0 || !showConfidence) return '';
    const highPoints = selectedForecast.map((f, idx) => {
      const i = historyLength + idx;
      return `${getX(i).toFixed(1)},${getY(f.highBound).toFixed(1)}`;
    });
    const lowPoints = [...selectedForecast].reverse().map((f, revIdx) => {
      const idx = selectedForecast.length - 1 - revIdx;
      const i = historyLength + idx;
      return `${getX(i).toFixed(1)},${getY(f.lowBound).toFixed(1)}`;
    });

    const startX = getX(lastHistoryIdx).toFixed(1);
    const startY = getY(currentAnchorSales).toFixed(1);

    return `M ${startX},${startY} L ${highPoints.join(' L ')} L ${lowPoints.join(' L ')} Z`;
  }, [selectedForecast, showConfidence, historyLength, lastHistoryIdx, currentAnchorSales, getX, getY]);

  const highBoundPath = useMemo(() => {
    if (selectedForecast.length === 0 || !showConfidence) return '';
    const start = `${getX(lastHistoryIdx).toFixed(1)},${getY(currentAnchorSales).toFixed(1)}`;
    const points = selectedForecast.map((f, idx) => `${getX(historyLength + idx).toFixed(1)},${getY(f.highBound).toFixed(1)}`);
    return `M ${start} L ${points.join(' L ')}`;
  }, [selectedForecast, showConfidence, historyLength, lastHistoryIdx, currentAnchorSales, getX, getY]);

  const lowBoundPath = useMemo(() => {
    if (selectedForecast.length === 0 || !showConfidence) return '';
    const start = `${getX(lastHistoryIdx).toFixed(1)},${getY(currentAnchorSales).toFixed(1)}`;
    const points = selectedForecast.map((f, idx) => `${getX(historyLength + idx).toFixed(1)},${getY(f.lowBound).toFixed(1)}`);
    return `M ${start} L ${points.join(' L ')}`;
  }, [selectedForecast, showConfidence, historyLength, lastHistoryIdx, currentAnchorSales, getX, getY]);

  // Mouse hover handler
  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const mouseX = ((e.clientX - rect.left) / rect.width) * width;

    let closestIdx = 0;
    let minDiff = Infinity;

    timeline.forEach((_, idx) => {
      const ptX = getX(idx);
      const diff = Math.abs(mouseX - ptX);
      if (diff < minDiff) {
        minDiff = diff;
        closestIdx = idx;
      }
    });

    const item = timeline[closestIdx];
    if (!item) return;

    const isPast = item.isPast;
    const ptX = getX(closestIdx);
    const ptY = getY(isPast ? (item.historicalSales || 0) : (item.forecastUnits || 0));

    setHoveredPoint({
      index: closestIdx,
      isPast,
      label: item.label,
      fullDate: item.fullDate,
      value: isPast ? (item.historicalSales || 0) : (item.forecastUnits || 0),
      ventasLocales: item.ventasLocales,
      traspasosSalida: item.traspasosSalida,
      totalSalidas: item.totalSalidas,
      totalEntradas: item.totalEntradas,
      saldoReal: item.saldoReal,
      lowBound: item.lowBound,
      highBound: item.highBound,
      seasonalFactor: item.seasonalFactor,
      x: ptX,
      y: ptY
    });
  };

  const handleMouseLeave = () => {
    setHoveredPoint(null);
  };

  // Manejador de clic sobre la gráfica para fijar/desfijar un mes específico
  const handleSvgClick = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const mouseX = ((e.clientX - rect.left) / rect.width) * width;

    let closestIdx = 0;
    let minDiff = Infinity;

    timeline.forEach((_, idx) => {
      const ptX = getX(idx);
      const diff = Math.abs(mouseX - ptX);
      if (diff < minDiff) {
        minDiff = diff;
        closestIdx = idx;
      }
    });

    if (pinnedIndex === closestIdx) {
      setPinnedIndex(null);
    } else {
      setPinnedIndex(closestIdx);
    }
  };

  // Determinar punto activo para el recuadro superior (hovered, pinned o el mes actual/más reciente)
  const activePoint = useMemo(() => {
    if (hoveredPoint) {
      return {
        ...hoveredPoint,
        isHovered: true,
        isPinned: pinnedIndex === hoveredPoint.index
      };
    }
    const idx = pinnedIndex !== null && pinnedIndex >= 0 && pinnedIndex < timeline.length
      ? pinnedIndex
      : lastHistoryIdx;
    const item = timeline[idx];
    if (!item) return null;
    return {
      index: idx,
      isPast: item.isPast,
      label: item.label,
      fullDate: item.fullDate,
      value: item.isPast ? (item.historicalSales || 0) : (item.forecastUnits || 0),
      ventasLocales: item.ventasLocales,
      traspasosSalida: item.traspasosSalida,
      totalSalidas: item.totalSalidas,
      totalEntradas: item.totalEntradas,
      saldoReal: item.saldoReal,
      lowBound: item.lowBound,
      highBound: item.highBound,
      seasonalFactor: item.seasonalFactor,
      x: getX(idx),
      y: getY(item.isPast ? (item.historicalSales || 0) : (item.forecastUnits || 0)),
      isHovered: false,
      isPinned: pinnedIndex === idx
    };
  }, [hoveredPoint, pinnedIndex, timeline, lastHistoryIdx, getX, getY]);

  // Coordenada X del mes actual (HOY)
  const todayX = getX(lastHistoryIdx);

  // Cuadrícula Y (Líneas guía horizontales)
  const gridTicks = [0, 0.25, 0.5, 0.75, 1].map(ratio => {
    const val = Math.round(maxVal * ratio);
    const y = getY(val);
    return { val, y };
  });

  return (
    <div className="bg-white border border-slate-200/90 rounded-3xl p-5 shadow-2xs space-y-4">
      
      {/* Controles y Filtros de Gráfica */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-100">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="text-sm md:text-base font-black text-slate-900 tracking-tight flex items-center gap-2">
              <TrendingUp size={18} className="text-blue-600" />
              Curva Histórica de Ventas, Traspasos y Entradas vs. Pronóstico Futuro
            </h3>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Muestra el comportamiento real mes a mes: salidas por mostrador, transferencias foráneas a otras plazas y recepciones de mercancía.
          </p>
        </div>

        {/* Selector de Modelo y Toggles de Series */}
        <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
          
          {/* Selector de Algoritmo de Pronóstico */}
          <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl border border-slate-200">
            <button
              type="button"
              onClick={() => onModelChange('seasonalHoltWinters')}
              className={`px-2.5 py-1 rounded-lg transition-all cursor-pointer text-xs ${
                activeModel === 'seasonalHoltWinters'
                  ? 'bg-white text-blue-700 shadow-2xs font-black'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
              title="Modelo triple exponencial con ajuste de estacionalidad mensual"
            >
              Holt-Winters
            </button>
            <button
              type="button"
              onClick={() => onModelChange('movingAverage')}
              className={`px-2.5 py-1 rounded-lg transition-all cursor-pointer text-xs ${
                activeModel === 'movingAverage'
                  ? 'bg-white text-blue-700 shadow-2xs font-black'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
              title="Media móvil ponderada con mayor peso a meses recientes"
            >
              Media Móvil
            </button>
            <button
              type="button"
              onClick={() => onModelChange('exponentialSmoothing')}
              className={`px-2.5 py-1 rounded-lg transition-all cursor-pointer text-xs ${
                activeModel === 'exponentialSmoothing'
                  ? 'bg-white text-blue-700 shadow-2xs font-black'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
              title="Suavizamiento exponencial simple"
            >
              Suavizamiento
            </button>
            <button
              type="button"
              onClick={() => onModelChange('all')}
              className={`px-2.5 py-1 rounded-lg transition-all cursor-pointer text-xs ${
                activeModel === 'all'
                  ? 'bg-white text-indigo-700 shadow-2xs font-black'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
              title="Comparar los tres modelos simultáneos en la gráfica"
            >
              Todos
            </button>
          </div>

          <div className="h-5 w-px bg-slate-200 mx-1 hidden sm:block"></div>

          {/* Toggle Entradas */}
          <button
            type="button"
            onClick={() => setShowEntries(!showEntries)}
            className={`px-2.5 py-1 rounded-lg border flex items-center gap-1.5 transition-all cursor-pointer ${
              showEntries
                ? 'bg-emerald-50 text-emerald-800 border-emerald-300 shadow-2xs'
                : 'bg-slate-50 text-slate-400 border-slate-200 hover:text-slate-700'
            }`}
            title="Mostrar entradas al almacén (compras de proveedor y recepciones)"
          >
            <span className={`w-2 h-2 rounded-full ${showEntries ? 'bg-emerald-500' : 'bg-slate-300'}`}></span>
            <span>Entradas</span>
          </button>

          {/* Toggle Ventas Locales */}
          <button
            type="button"
            onClick={() => setShowLocalSales(!showLocalSales)}
            className={`px-2.5 py-1 rounded-lg border flex items-center gap-1.5 transition-all cursor-pointer ${
              showLocalSales
                ? 'bg-sky-50 text-sky-800 border-sky-300 shadow-2xs'
                : 'bg-slate-50 text-slate-400 border-slate-200 hover:text-slate-700'
            }`}
            title="Mostrar ventas locales de mostrador / factura en plaza"
          >
            <span className={`w-2 h-2 rounded-full ${showLocalSales ? 'bg-sky-500' : 'bg-slate-300'}`}></span>
            <span>Vtas Locales</span>
          </button>

          {/* Toggle Traspasos */}
          <button
            type="button"
            onClick={() => setShowTransfers(!showTransfers)}
            className={`px-2.5 py-1 rounded-lg border flex items-center gap-1.5 transition-all cursor-pointer ${
              showTransfers
                ? 'bg-purple-50 text-purple-800 border-purple-300 shadow-2xs'
                : 'bg-slate-50 text-slate-400 border-slate-200 hover:text-slate-700'
            }`}
            title="Mostrar transferencias enviadas a otras plazas (León, Querétaro, etc.)"
          >
            <span className={`w-2 h-2 rounded-full ${showTransfers ? 'bg-purple-500' : 'bg-slate-300'}`}></span>
            <span>Traspasos</span>
          </button>

          {/* Toggle Banda de Variación */}
          <button
            type="button"
            onClick={() => setShowConfidence(!showConfidence)}
            className={`px-2.5 py-1 rounded-lg border flex items-center gap-1.5 transition-all cursor-pointer ${
              showConfidence
                ? 'bg-amber-50 text-amber-800 border-amber-300 shadow-2xs'
                : 'bg-slate-50 text-slate-400 border-slate-200 hover:text-slate-700'
            }`}
          >
            <span className={`w-2 h-2 rounded-full ${showConfidence ? 'bg-amber-500' : 'bg-slate-300'}`}></span>
            <span>Banda Variación</span>
          </button>

          {/* Toggle ROP */}
          <button
            type="button"
            onClick={() => setShowInventoryRefs(!showInventoryRefs)}
            className={`px-2.5 py-1 rounded-lg border flex items-center gap-1.5 transition-all cursor-pointer ${
              showInventoryRefs
                ? 'bg-orange-50 text-orange-800 border-orange-300 shadow-2xs'
                : 'bg-slate-50 text-slate-400 border-slate-200 hover:text-slate-700'
            }`}
          >
            <span className={`w-2 h-2 rounded-full ${showInventoryRefs ? 'bg-orange-500' : 'bg-slate-300'}`}></span>
            <span>Punto Reorden (ROP)</span>
          </button>

          {/* Toggle Etiquetas numéricas */}
          <button
            type="button"
            onClick={() => setShowDataLabels(!showDataLabels)}
            className={`px-2 py-1 rounded-lg border transition-all cursor-pointer ${
              showDataLabels
                ? 'bg-slate-800 text-white border-slate-800'
                : 'bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200'
            }`}
            title="Mostrar/Ocultar etiquetas numéricas sobre cada punto"
          >
            {showDataLabels ? <Eye size={13} /> : <EyeOff size={13} />}
          </button>
        </div>
      </div>

      {/* Leyenda Visual de la Gráfica */}
      <div className="flex flex-wrap items-center justify-between text-xs gap-3 pt-1 select-none">
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-1.5 font-bold text-blue-700">
            <span className="w-4 h-1 bg-blue-600 rounded-full"></span>
            <span>Demanda Total</span>
          </div>

          {showLocalSales && (
            <div className="flex items-center gap-1.5 font-semibold text-sky-700">
              <span className="w-3.5 h-1 bg-sky-500 rounded-full"></span>
              <span>Ventas Locales (Plaza)</span>
            </div>
          )}

          {showTransfers && (
            <div className="flex items-center gap-1.5 font-semibold text-purple-700">
              <span className="w-3.5 h-1 bg-purple-500 rounded-full"></span>
              <span>Traspasos (Otras Plazas)</span>
            </div>
          )}

          {showEntries && (
            <div className="flex items-center gap-1.5 font-semibold text-emerald-700">
              <span className="w-3.5 h-1 bg-emerald-500 rounded-full border-b border-dashed"></span>
              <span>Entradas (Compras/Traspasos)</span>
            </div>
          )}

          <div className="flex items-center gap-1.5 font-bold text-emerald-800">
            <span className="w-4 h-1 bg-emerald-500 rounded-full"></span>
            <span>Pronóstico Predictivo</span>
          </div>

          {reorderPoint > 0 && showInventoryRefs && (
            <div className="flex items-center gap-1.5 font-semibold text-amber-800">
              <span className="w-3 h-0.5 border-t-2 border-dashed border-amber-600"></span>
              <span>ROP ({reorderPoint} pzas)</span>
            </div>
          )}
        </div>

        <span className="text-[11px] text-slate-400 italic">
          Mueve el cursor sobre cualquier punto para ver el desglose completo del mes.
        </span>
      </div>

      {/* Recuadro de Inspección Detallada del Mes (Sobre la Gráfica sin estorbar las líneas) */}
      {activePoint && (
        <div className="bg-slate-950 text-white rounded-2xl p-4 shadow-xl border border-slate-800 transition-all select-none animate-in fade-in duration-150">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-800/80">
            <div className="flex items-center gap-3">
              <span className={`w-3 h-3 rounded-full shrink-0 ${
                activePoint.isHovered 
                  ? 'bg-blue-400 animate-ping' 
                  : activePoint.isPinned 
                    ? 'bg-amber-400 shadow-sm shadow-amber-400/50' 
                    : 'bg-emerald-400'
              }`} />
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-bold text-white text-base tracking-tight">
                    {activePoint.fullDate}
                  </span>
                  <span className="text-xs text-slate-400 font-mono">
                    ({activePoint.label})
                  </span>
                  <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider ${
                    activePoint.isPast 
                      ? 'bg-blue-500/20 text-blue-300 border border-blue-400/40' 
                      : 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40'
                  }`}>
                    {activePoint.isPast ? 'HISTÓRICO REAL' : 'PRONÓSTICO PREDICTIVO'}
                  </span>
                  {activePoint.isPinned && (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-400/40 flex items-center gap-1">
                      <Pin size={10} /> Fijado por clic
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 text-xs text-slate-400">
              {activePoint.isHovered ? (
                <span className="text-sky-300 font-semibold flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-sky-400"></span>
                  Inspeccionando mes bajo cursor
                </span>
              ) : activePoint.isPinned ? (
                <button
                  type="button"
                  onClick={() => setPinnedIndex(null)}
                  className="text-amber-300 hover:text-white underline text-[11px] cursor-pointer"
                >
                  Desfijar mes (volver al actual)
                </button>
              ) : (
                <span className="text-slate-400 italic text-[11px] hidden sm:inline">
                  Pasa el cursor o haz clic en cualquier mes de la gráfica para inspeccionar
                </span>
              )}
            </div>
          </div>

          {activePoint.isPast ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 pt-3">
              {/* Ventas Locales (Mostrador) */}
              <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-3 flex flex-col justify-between">
                <span className="text-sky-300 text-xs font-semibold flex items-center gap-1.5 mb-1">
                  <ShoppingBag size={14} className="text-sky-400 shrink-0" /> Ventas Locales (Mostrador):
                </span>
                <div>
                  <span className="text-lg font-black font-mono text-sky-200">
                    {(activePoint.ventasLocales ?? activePoint.value).toLocaleString()}
                  </span>
                  <span className="text-xs text-sky-400/80 ml-1">pzas</span>
                </div>
                <span className="text-[10px] text-slate-500 mt-1 block">Mostrador / Facturación plaza</span>
              </div>

              {/* Traspasos (Otras Plazas) */}
              <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-3 flex flex-col justify-between">
                <span className="text-purple-300 text-xs font-semibold flex items-center gap-1.5 mb-1">
                  <Truck size={14} className="text-purple-400 shrink-0" /> Traspasos (Otras Plazas):
                </span>
                <div>
                  <span className="text-lg font-black font-mono text-purple-200">
                    {(activePoint.traspasosSalida ?? 0).toLocaleString()}
                  </span>
                  <span className="text-xs text-purple-400/80 ml-1">pzas</span>
                </div>
                <span className="text-[10px] text-slate-500 mt-1 block">Envíos foráneos a sucursales</span>
              </div>

              {/* Demanda Total Salidas */}
              <div className="bg-blue-950/40 border border-blue-500/40 rounded-xl p-3 flex flex-col justify-between">
                <span className="text-blue-300 text-xs font-bold flex items-center gap-1.5 mb-1">
                  <TrendingUp size={14} className="text-blue-400 shrink-0" /> Demanda Total Salidas:
                </span>
                <div>
                  <span className="text-xl font-black font-mono text-white">
                    {(activePoint.totalSalidas ?? activePoint.value).toLocaleString()}
                  </span>
                  <span className="text-xs text-blue-300 ml-1">pzas</span>
                </div>
                <span className="text-[10px] text-blue-300/70 mt-1 block font-medium">Ventas Locales + Traspasos</span>
              </div>

              {/* Entradas al Almacén */}
              <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-3 flex flex-col justify-between">
                <span className="text-emerald-400 text-xs font-semibold flex items-center gap-1.5 mb-1">
                  <Package size={14} className="text-emerald-400 shrink-0" /> Entradas al Almacén:
                </span>
                <div>
                  <span className="text-lg font-black font-mono text-emerald-300">
                    {(activePoint.totalEntradas ?? 0).toLocaleString()}
                  </span>
                  <span className="text-xs text-emerald-400/80 ml-1">pzas</span>
                </div>
                <span className="text-[10px] text-slate-500 mt-1 block">Compras prov. y recepciones</span>
              </div>

              {/* Saldo al Cierre */}
              <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-3 flex flex-col justify-between">
                <span className="text-slate-300 text-xs font-semibold flex items-center gap-1.5 mb-1">
                  <Layers size={14} className="text-slate-400 shrink-0" /> Saldo al Cierre:
                </span>
                <div>
                  <span className="text-lg font-black font-mono text-slate-100">
                    {activePoint.saldoReal !== undefined ? activePoint.saldoReal.toLocaleString() : '—'}
                  </span>
                  {activePoint.saldoReal !== undefined && <span className="text-xs text-slate-400 ml-1">pzas</span>}
                </div>
                <span className="text-[10px] text-slate-500 mt-1 block">Existencia física calculada</span>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-3 pt-3">
              {/* Demanda Proyectada */}
              <div className="bg-emerald-950/40 border border-emerald-500/40 rounded-xl p-3 flex flex-col justify-between">
                <span className="text-emerald-300 text-xs font-bold flex items-center gap-1.5 mb-1">
                  <TrendingUp size={14} className="text-emerald-400 shrink-0" /> Demanda Proyectada:
                </span>
                <div>
                  <span className="text-xl font-black font-mono text-emerald-300">
                    {activePoint.value.toLocaleString()}
                  </span>
                  <span className="text-xs text-emerald-400 ml-1">pzas</span>
                </div>
                <span className="text-[10px] text-emerald-300/70 mt-1 block font-medium">Pronóstico futuro estimado</span>
              </div>

              {/* Rango Esperado */}
              <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-3 flex flex-col justify-between">
                <span className="text-amber-300 text-xs font-semibold flex items-center gap-1.5 mb-1">
                  <Shield size={14} className="text-amber-400 shrink-0" /> Rango Esperado:
                </span>
                <div>
                  <span className="text-base font-bold font-mono text-amber-200">
                    {activePoint.lowBound ?? 0} a {activePoint.highBound ?? 0}
                  </span>
                  <span className="text-xs text-amber-400/80 ml-1">pzas</span>
                </div>
                <span className="text-[10px] text-slate-500 mt-1 block">Banda de confianza (min - max)</span>
              </div>

              {/* Factor Estacional */}
              <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-3 flex flex-col justify-between">
                <span className="text-cyan-300 text-xs font-semibold flex items-center gap-1.5 mb-1">
                  <Calendar size={14} className="text-cyan-400 shrink-0" /> Factor Estacional:
                </span>
                <div>
                  <span className="text-lg font-black font-mono text-cyan-200">
                    {activePoint.seasonalFactor !== undefined ? `${activePoint.seasonalFactor}x` : '1.0x'}
                  </span>
                </div>
                <span className="text-[10px] text-slate-500 mt-1 block">Índice estacional del mes</span>
              </div>

              {/* Punto de Reorden */}
              <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-3 flex flex-col justify-between">
                <span className="text-orange-300 text-xs font-semibold flex items-center gap-1.5 mb-1">
                  <AlertCircle size={14} className="text-orange-400 shrink-0" /> Punto de Reorden (ROP):
                </span>
                <div>
                  <span className="text-lg font-black font-mono text-orange-200">
                    {reorderPoint > 0 ? `${reorderPoint.toLocaleString()} pzas` : 'N/A'}
                  </span>
                </div>
                <span className="text-[10px] text-slate-500 mt-1 block">Gatillo de resurtido mínimo</span>
              </div>

              {/* Modelo Activo */}
              <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-3 flex flex-col justify-between col-span-2 sm:col-span-1">
                <span className="text-slate-300 text-xs font-semibold flex items-center gap-1.5 mb-1">
                  <CheckCircle size={14} className="text-slate-400 shrink-0" /> Modelo Activo:
                </span>
                <div>
                  <span className="text-sm font-bold text-slate-200">
                    {activeModel === 'seasonalHoltWinters' ? 'Holt-Winters' : activeModel === 'movingAverage' ? 'Media Móvil' : activeModel === 'exponentialSmoothing' ? 'Suavizamiento' : 'Todos'}
                  </span>
                </div>
                <span className="text-[10px] text-slate-500 mt-1 block">Algoritmo predictivo</span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Contenedor con Scroll Horizontal si el historial es multianual extenso */}
      <div className="overflow-x-auto relative rounded-2xl border border-slate-100 bg-slate-50/40 [&::-webkit-scrollbar]:h-2 [&::-webkit-scrollbar-thumb]:bg-slate-300 [&::-webkit-scrollbar-thumb]:rounded-full">
        <div style={{ width: `${width}px`, minWidth: '100%' }}>
          <svg
            viewBox={`0 0 ${width} ${height}`}
            className="w-full h-auto cursor-crosshair select-none block"
            onMouseMove={handleMouseMove}
            onMouseLeave={handleMouseLeave}
            onClick={handleSvgClick}
          >
            <defs>
              {/* Degradado para el área histórica */}
              <linearGradient id="historyGradient" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#3b82f6" stopOpacity="0.22" />
                <stop offset="100%" stopColor="#3b82f6" stopOpacity="0.00" />
              </linearGradient>

              {/* Degradado para la zona predictiva */}
              <linearGradient id="futureGradient" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#10b981" stopOpacity="0.18" />
                <stop offset="100%" stopColor="#10b981" stopOpacity="0.00" />
              </linearGradient>
            </defs>

            {/* 1. Fondo de Zonas: Pasado vs Futuro */}
            <rect
              x={padding.left}
              y={padding.top}
              width={todayX - padding.left}
              height={plotHeight}
              fill="rgba(248, 250, 252, 0.4)"
            />
            <rect
              x={todayX}
              y={padding.top}
              width={width - padding.right - todayX}
              height={plotHeight}
              fill="rgba(240, 253, 244, 0.35)"
            />

            {/* Títulos de sección en el fondo */}
            <text
              x={padding.left + 15}
              y={padding.top + 20}
              className="text-[11px] font-black uppercase tracking-wider fill-slate-400/80"
            >
              ◀ HISTÓRICO REAL (Ventas Pasadas y Movimientos)
            </text>

            <text
              x={todayX + (width - padding.right - todayX) / 2}
              y={padding.top + 20}
              textAnchor="middle"
              className="text-[11px] font-black uppercase tracking-wider fill-emerald-600/70"
            >
              PROYECCIÓN PREDICTIVA (Demanda Futura) ▶
            </text>

            {/* 2. Cuadrícula Horizontal Y */}
            <text
              x={padding.left - 12}
              y={padding.top - 12}
              textAnchor="end"
              className="text-[10px] font-bold fill-slate-400 uppercase tracking-wider font-sans"
            >
              (Piezas)
            </text>
            {gridTicks.map((tick, idx) => (
              <g key={idx}>
                <line
                  x1={padding.left}
                  y1={tick.y}
                  x2={width - padding.right}
                  y2={tick.y}
                  stroke="#f1f5f9"
                  strokeDasharray="4 4"
                  strokeWidth="1.2"
                />
                <text
                  x={padding.left - 12}
                  y={tick.y + 4}
                  textAnchor="end"
                  className="text-[11px] font-mono font-bold fill-slate-500"
                >
                  {tick.val}
                </text>
              </g>
            ))}

            {/* 3. Líneas de Referencia de Inventario */}
            {showInventoryRefs && (
              <>
                {/* Punto de Reorden (ROP) */}
                {reorderPoint > 0 && (
                  <g>
                    <line
                      x1={padding.left}
                      y1={getY(reorderPoint)}
                      x2={width - padding.right}
                      y2={getY(reorderPoint)}
                      stroke="#d97706"
                      strokeWidth="1.8"
                      strokeDasharray="5 3"
                    />
                    <rect
                      x={width - padding.right - 85}
                      y={getY(reorderPoint) - 10}
                      width={80}
                      height={18}
                      rx="4"
                      fill="#fef3c7"
                      stroke="#f59e0b"
                      strokeWidth="1"
                    />
                    <text
                      x={width - padding.right - 45}
                      y={getY(reorderPoint) + 3}
                      textAnchor="middle"
                      className="text-[10px] font-black fill-amber-900 font-mono"
                    >
                      ROP: {reorderPoint} pzas
                    </text>
                  </g>
                )}

                {/* Stock Actual */}
                {currentStock > 0 && currentStock <= maxVal && (
                  <g>
                    <line
                      x1={padding.left}
                      y1={getY(currentStock)}
                      x2={width - padding.right}
                      y2={getY(currentStock)}
                      stroke="#0284c7"
                      strokeWidth="1.8"
                      strokeDasharray="4 4"
                    />
                    <rect
                      x={width - padding.right - 90}
                      y={getY(currentStock) - 10}
                      width={85}
                      height={18}
                      rx="4"
                      fill="#e0f2fe"
                      stroke="#38bdf8"
                      strokeWidth="1"
                    />
                    <text
                      x={width - padding.right - 47}
                      y={getY(currentStock) + 3}
                      textAnchor="middle"
                      className="text-[10px] font-black fill-sky-900 font-mono"
                    >
                      Stock: {currentStock} pzas
                    </text>
                  </g>
                )}
              </>
            )}

            {/* 4. Divisoria Vertical HOY / Mes Actual */}
            <line
              x1={todayX}
              y1={padding.top}
              x2={todayX}
              y2={padding.top + plotHeight}
              stroke="#64748b"
              strokeWidth="2"
              strokeDasharray="6 4"
            />

            {/* Badge HOY sobre la línea */}
            <g>
              <rect
                x={todayX - 42}
                y={padding.top + 5}
                width={84}
                height={20}
                rx="6"
                fill="#0f172a"
              />
              <text
                x={todayX}
                y={padding.top + 19}
                textAnchor="middle"
                className="text-[10px] font-black fill-white tracking-wide"
              >
                📍 HOY
              </text>
            </g>

            {/* 5. Series Pasadas */}
            {/* Área Sombreada de Demanda */}
            <path d={historyAreaPath} fill="url(#historyGradient)" />

            {/* Línea de Entradas al Almacén (Verde) */}
            {showEntries && (
              <g>
                <path d={entriesPath} fill="none" stroke="#10b981" strokeWidth="2.2" strokeDasharray="5 3" />
                {history.map((h, i) => {
                  const val = h.totalEntradas || 0;
                  if (val === 0) return null;
                  return (
                    <circle
                      key={`ent-${h.monthKey}`}
                      cx={getX(i)}
                      cy={getY(val)}
                      r={3.5}
                      fill="#10b981"
                      stroke="#ffffff"
                      strokeWidth={1.5}
                    />
                  );
                })}
              </g>
            )}

            {/* Línea de Traspasos Foráneos (Violeta) */}
            {showTransfers && (
              <g>
                <path d={transfersPath} fill="none" stroke="#8b5cf6" strokeWidth="2.2" strokeLinecap="round" />
                {history.map((h, i) => {
                  const val = h.traspasosSalida || 0;
                  if (val === 0) return null;
                  return (
                    <circle
                      key={`trasp-${h.monthKey}`}
                      cx={getX(i)}
                      cy={getY(val)}
                      r={3.5}
                      fill="#8b5cf6"
                      stroke="#ffffff"
                      strokeWidth={1.5}
                    />
                  );
                })}
              </g>
            )}

            {/* Línea de Ventas Locales (Azul Cielo) */}
            {showLocalSales && (
              <g>
                <path d={localSalesPath} fill="none" stroke="#0284c7" strokeWidth="2.2" strokeLinecap="round" />
                {history.map((h, i) => {
                  const val = h.ventasLocales || 0;
                  if (val === 0) return null;
                  return (
                    <circle
                      key={`vtas-${h.monthKey}`}
                      cx={getX(i)}
                      cy={getY(val)}
                      r={3.5}
                      fill="#0284c7"
                      stroke="#ffffff"
                      strokeWidth={1.5}
                    />
                  );
                })}
              </g>
            )}

            {/* Línea de Demanda Activa Principal (Azul Marino Sólido) */}
            <path d={historyPath} fill="none" stroke="#2563eb" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />

            {/* Puntos Históricos de la Serie Principal */}
            {history.map((h, i) => {
              const cx = getX(i);
              const cy = getY(h.sales);
              const isHovered = hoveredPoint?.index === i;
              const labelStr = String(h.sales);
              const badgeW = Math.max(26, labelStr.length * 7 + 10);
              const badgeY = cy < 35 ? cy + 10 : cy - 20;
              const textY = cy < 35 ? cy + 20 : cy - 10;
              return (
                <g key={h.monthKey}>
                  <circle
                    cx={cx}
                    cy={cy}
                    r={isHovered ? 6.5 : (h.sales > 0 ? 4.5 : 3)}
                    fill={h.sales > 0 ? '#2563eb' : '#94a3b8'}
                    stroke="#ffffff"
                    strokeWidth={isHovered ? 3 : 2}
                    className="transition-all"
                  />
                  {showDataLabels && h.sales > 0 && (
                    <g className="pointer-events-none select-none">
                      <rect
                        x={cx - badgeW / 2}
                        y={badgeY}
                        width={badgeW}
                        height={14}
                        rx={4}
                        fill="#eff6ff"
                        stroke="#bfdbfe"
                        strokeWidth={0.8}
                      />
                      <text
                        x={cx}
                        y={textY}
                        textAnchor="middle"
                        className="text-[9px] font-mono font-bold fill-blue-900"
                      >
                        {labelStr}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}

            {/* 6. Banda de Confianza y Pronóstico Futuro */}
            {activeModel !== 'all' ? (
              <>
                {showConfidence && (
                  <>
                    <path d={confidenceAreaPath} fill="rgba(16, 185, 129, 0.12)" />
                    <path d={highBoundPath} fill="none" stroke="#f59e0b" strokeWidth="1.8" strokeDasharray="5 3" />
                    <path d={lowBoundPath} fill="none" stroke="#64748b" strokeWidth="1.8" strokeDasharray="5 3" />
                  </>
                )}

                <path
                  d={forecastPath}
                  fill="none"
                  stroke="#10b981"
                  strokeWidth="3.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />

                {selectedForecast.map((f, idx) => {
                  const i = historyLength + idx;
                  const cx = getX(i);
                  const cy = getY(f.projectedUnits);
                  const isHovered = hoveredPoint?.index === i;
                  const labelStr = String(f.projectedUnits);
                  const badgeW = Math.max(26, labelStr.length * 7 + 10);
                  const badgeY = cy < 35 ? cy + 10 : cy - 20;
                  const textY = cy < 35 ? cy + 20 : cy - 10;
                  return (
                    <g key={f.monthKey}>
                      <circle
                        cx={cx}
                        cy={cy}
                        r={isHovered ? 6.5 : 4.5}
                        fill="#10b981"
                        stroke="#ffffff"
                        strokeWidth={isHovered ? 3 : 2}
                        className="transition-all"
                      />
                      {showDataLabels && (
                        <g className="pointer-events-none select-none">
                          <rect
                            x={cx - badgeW / 2}
                            y={badgeY}
                            width={badgeW}
                            height={14}
                            rx={4}
                            fill="#ecfdf5"
                            stroke="#a7f3d0"
                            strokeWidth={0.8}
                          />
                          <text
                            x={cx}
                            y={textY}
                            textAnchor="middle"
                            className="text-[9px] font-mono font-bold fill-emerald-900"
                          >
                            {labelStr}
                          </text>
                        </g>
                      )}
                    </g>
                  );
                })}
              </>
            ) : null}

            {/* 7. Eje X: Etiquetas de Meses y Años */}
            {timeline.map((item, idx) => {
              const x = getX(idx);
              const y = padding.top + plotHeight;
              const isPast = item.isPast;
              const isCurrent = item.isCurrent;

              return (
                <g key={item.key}>
                  <line
                    x1={x}
                    y1={y}
                    x2={x}
                    y2={y + 6}
                    stroke={isCurrent ? '#0f172a' : '#cbd5e1'}
                    strokeWidth={isCurrent ? 2 : 1}
                  />
                  <text
                    x={x}
                    y={y + 20}
                    textAnchor="middle"
                    className={`text-[10px] font-mono ${
                      isCurrent
                        ? 'font-black fill-slate-900 font-sans'
                        : isPast
                          ? 'font-semibold fill-slate-600'
                          : 'font-semibold fill-emerald-700'
                    }`}
                  >
                    {item.label}
                  </text>
                </g>
              );
            })}

            {/* 8. Línea Guía Vertical de Cursor Hover o Mes Fijado */}
            {activePoint && (hoveredPoint || pinnedIndex !== null) && (
              <g className="pointer-events-none">
                <line
                  x1={activePoint.x}
                  y1={padding.top}
                  x2={activePoint.x}
                  y2={padding.top + plotHeight}
                  stroke={activePoint.isHovered ? '#3b82f6' : '#f59e0b'}
                  strokeWidth="1.8"
                  strokeDasharray={activePoint.isHovered ? '3 3' : '4 2'}
                />
                <circle
                  cx={activePoint.x}
                  cy={activePoint.y}
                  r="7"
                  fill="#ffffff"
                  stroke={activePoint.isHovered ? '#1d4ed8' : '#d97706'}
                  strokeWidth="3"
                />
              </g>
            )}
          </svg>
        </div>
      </div>

    </div>
  );
};
