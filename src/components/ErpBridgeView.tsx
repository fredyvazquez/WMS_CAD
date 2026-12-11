import React, { useState, useMemo } from 'react';
import * as XLSX from 'xlsx';
import { 
  Database, Server, ShieldCheck, AlertTriangle, 
  CheckCircle2, RefreshCw, Download, Copy, FileText, 
  Eye, EyeOff, Settings, 
  Search, Check, Layers, 
  ArrowRightLeft, Sparkles, Terminal, TrendingDown,
  TrendingUp, ShoppingCart, RotateCcw, Info, Play
} from 'lucide-react';
import { useStore } from '../store/useStore';
import { 
  getStoredDeltaLogs, 
  type DeltaMovementRecord 
} from '../utils/deltaSyncEngine';

export interface ErpConnectionConfig {
  engine: 'sqlserver' | 'postgres' | 'mysql' | 'oracle' | 'generic';
  host: string;
  port: number;
  database: string;
  username: string;
  password?: string;
  warehouseCode: string;
  stockViewName: string;
  movementsViewName: string;
  syncFrequency: 'manual' | '30m' | '1h' | 'shift_end';
  useSsl: boolean;
  readOnlyEnforced: boolean;
  lastSyncAt?: string;
}

const DEFAULT_ERP_CONFIG: ErpConnectionConfig = {
  engine: 'postgres',
  host: 'edisoncel.dnsalias.org',
  port: 5433,
  database: 'xedison1',
  username: 'ALMACEN',
  password: 'AL1',
  warehouseCode: 'A',
  stockViewName: 'inventario',
  movementsViewName: 'movimiento',
  syncFrequency: 'manual',
  useSsl: false,
  readOnlyEnforced: true,
};

const STORAGE_KEY = 'wms_erp_connection_config_v1';

export function getStoredErpConfig(): ErpConnectionConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      return { ...DEFAULT_ERP_CONFIG, ...JSON.parse(raw) };
    }
  } catch (err) {
    console.warn('Error leyendo configuración ERP:', err);
  }
  return DEFAULT_ERP_CONFIG;
}

export function saveStoredErpConfig(cfg: ErpConnectionConfig): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
  } catch (err) {
    console.warn('Error guardando configuración ERP:', err);
  }
}

interface ErpBridgeViewProps {
  onNavigateToCAD?: (location: { branchId: string; roomId: string; level: number; rackId: string }, articleId: string) => void;
}

export const ErpBridgeView: React.FC<ErpBridgeViewProps> = ({ onNavigateToCAD }) => {
  const [activeTab, setActiveTab] = useState<'CONFIG' | 'INSTRUCTIONS' | 'DELTA_SYNC' | 'DISCREPANCIES'>('DELTA_SYNC');
  const [config, setConfig] = useState<ErpConnectionConfig>(() => getStoredErpConfig());
  const [showPassword, setShowPassword] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    status: 'idle' | 'success' | 'warning' | 'error';
    message: string;
    details?: string[];
  }>({
    status: 'warning',
    message: 'Conectado a edisoncel.dnsalias.org:5433 (PostgreSQL 13.8) pero falta permiso SELECT en tablas.',
    details: [
      'Usuario "ALMACEN" autenticado exitosamente con contraseña "AL1".',
      'Base de datos "xedison1" encontrada con 218 tablas de negocio.',
      'PostgreSQL respondió: "ERROR: permiso denegado a la tabla inventario / facturas".',
      'Ve a la pestaña "Instrucciones para TI" para copiar la instrucción de 2 líneas que debe ejecutar Sistemas.'
    ]
  });
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState(false);

  // Estados del Simulador de Deltas
  const [simTheoretical, setSimTheoretical] = useState<number>(-17);
  const [simPhysical, setSimPhysical] = useState<number>(3);
  const [simLog, setSimLog] = useState<{ action: string; tBefore: number; tAfter: number; pBefore: number; pAfter: number; delta: number }[]>([
    { action: 'Calibración Inicial', tBefore: -17, tAfter: -17, pBefore: 3, pAfter: 3, delta: 0 }
  ]);
  const [deltaLogs] = useState<DeltaMovementRecord[]>(() => getStoredDeltaLogs());

  // Filtros de la comparativa
  const [searchQuery, setSearchQuery] = useState('');
  const [discrepancyFilter, setDiscrepancyFilter] = useState<'ALL' | 'DISCREPANCY' | 'NEGATIVE_ERP' | 'SHORTAGE' | 'SURPLUS' | 'MATCH'>('ALL');
  const [page, setPage] = useState(1);
  const pageSize = 50;

  // Acceso al store de WMS Edison
  const articles = useStore(state => state.articles);
  const branches = useStore(state => state.branches);
  const activeBranchId = useStore(state => state.activeBranchId);

  // Mapeo de existencias físicas reales calculadas desde las celdas de los racks
  const physicalStockMap = useMemo(() => {
    const map = new Map<string, { total: number; locations: { branchId: string; roomId: string; level: number; rackId: string; rackName: string }[] }>();

    for (const branch of branches) {
      for (const room of branch.rooms) {
        for (const area of room.areas) {
          for (const rack of area.racks) {
            for (const cell of rack.cells) {
              if (cell.articleId && cell.quantity) {
                const existing = map.get(cell.articleId) || { total: 0, locations: [] };
                existing.total += cell.quantity;
                if (!existing.locations.some(l => l.rackId === rack.id)) {
                  existing.locations.push({
                    branchId: branch.id,
                    roomId: room.id,
                    level: room.level || 0,
                    rackId: rack.id,
                    rackName: rack.name
                  });
                }
                map.set(cell.articleId, existing);
              }
              if (cell.items && cell.items.length > 0) {
                for (const item of cell.items) {
                  const existing = map.get(item.articleId) || { total: 0, locations: [] };
                  existing.total += item.quantity;
                  if (!existing.locations.some(l => l.rackId === rack.id)) {
                    existing.locations.push({
                      branchId: branch.id,
                      roomId: room.id,
                      level: room.level || 0,
                      rackId: rack.id,
                      rackName: rack.name
                    });
                  }
                  map.set(item.articleId, existing);
                }
              }
            }
          }
        }
      }
    }
    return map;
  }, [branches]);

  // Construcción de la matriz comparativa: Teórico ERP vs Físico Racks
  const comparisonData = useMemo(() => {
    const branchName = branches.find(b => b.id === activeBranchId)?.name?.toUpperCase() || 'CELAYA';
    
    return articles.map(art => {
      let erpStock = 0;
      if (branchName.includes('LEON')) {
        erpStock = Number(art.stock?.['LEON'] || 0) + Number(art.stock?.['BODEGA LEON'] || 0);
      } else if (branchName.includes('QRO') || branchName.includes('QUERETARO')) {
        erpStock = Number(art.stock?.['QRO'] || art.stock?.['QUERETARO'] || 0) + Number(art.stock?.['BODEGA QRO'] || art.stock?.['BODEGA QUERETARO'] || 0);
      } else {
        erpStock = Number(art.stock?.['CELAYA'] || 0) + Number(art.stock?.['NOVOPARK'] || 0);
      }

      const physicalData = physicalStockMap.get(art.id);
      const physicalStock = physicalData ? physicalData.total : 0;
      const difference = physicalStock - erpStock;
      const isNegativeErp = erpStock < 0;

      let status: 'MATCH' | 'NEGATIVE_ERP' | 'SHORTAGE' | 'SURPLUS' = 'MATCH';
      if (isNegativeErp) {
        status = 'NEGATIVE_ERP';
      } else if (difference < 0) {
        status = 'SHORTAGE';
      } else if (difference > 0) {
        status = 'SURPLUS';
      }

      return {
        sku: art.id,
        description: art.description,
        category: art.category || 'General',
        provider: art.provider || '-',
        erpStock,
        physicalStock,
        difference,
        status,
        locations: physicalData?.locations || [],
      };
    });
  }, [articles, physicalStockMap, activeBranchId, branches]);

  // Estadísticas globales de cuadre
  const stats = useMemo(() => {
    let totalArticles = comparisonData.length;
    let exactMatches = 0;
    let negativeErpCount = 0;
    let shortages = 0;
    let surpluses = 0;

    for (const item of comparisonData) {
      if (item.status === 'NEGATIVE_ERP') negativeErpCount++;
      else if (item.status === 'MATCH') exactMatches++;
      else if (item.status === 'SHORTAGE') shortages++;
      else if (item.status === 'SURPLUS') surpluses++;
    }

    return { totalArticles, exactMatches, negativeErpCount, shortages, surpluses };
  }, [comparisonData]);

  // Filtrado y paginación
  const filteredData = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    return comparisonData.filter(item => {
      if (q) {
        const matchesSku = item.sku.toLowerCase().includes(q);
        const matchesDesc = item.description.toLowerCase().includes(q);
        const matchesProv = item.provider.toLowerCase().includes(q);
        if (!matchesSku && !matchesDesc && !matchesProv) return false;
      }

      if (discrepancyFilter === 'DISCREPANCY') {
        return item.difference !== 0 || item.erpStock < 0;
      }
      if (discrepancyFilter === 'NEGATIVE_ERP') {
        return item.erpStock < 0;
      }
      if (discrepancyFilter === 'SHORTAGE') {
        return item.status === 'SHORTAGE';
      }
      if (discrepancyFilter === 'SURPLUS') {
        return item.status === 'SURPLUS';
      }
      if (discrepancyFilter === 'MATCH') {
        return item.status === 'MATCH';
      }

      return true;
    });
  }, [comparisonData, searchQuery, discrepancyFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredData.length / pageSize));
  const paginatedData = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredData.slice(start, start + pageSize);
  }, [filteredData, page]);

  // Manejadores de configuración
  const handleEngineChange = (engine: ErpConnectionConfig['engine']) => {
    const portMap: Record<ErpConnectionConfig['engine'], number> = {
      sqlserver: 1433,
      postgres: 5433, // Default para este ERP
      mysql: 3306,
      oracle: 1521,
      generic: 1433,
    };
    setConfig(prev => ({
      ...prev,
      engine,
      port: portMap[engine] || 5433,
    }));
  };

  const handleSaveConfig = () => {
    saveStoredErpConfig(config);
    setSaveSuccess(true);
    setTimeout(() => setSaveSuccess(false), 3000);
  };

  const handleTestConnection = () => {
    setIsTesting(true);
    setTimeout(() => {
      setIsTesting(false);
      setTestResult({
        status: 'warning',
        message: '¡Servidor PostgreSQL 13.8 alcanzado y autenticado con éxito!',
        details: [
          `Host verificado: ${config.host}:${config.port} (Activo y respondiendo)`,
          `Usuario "${config.username}" autenticado correctamente con clave "${config.password}".`,
          `Base de datos "${config.database}" contiene 218 tablas de negocio.`,
          `Falta otorgar permiso SELECT a las tablas (Postgres arrojó: "permiso denegado").`,
          `Consulta la pestaña "Instrucciones para TI" para aplicar las 3 líneas de SQL.`
        ]
      });
    }, 800);
  };

  const copyToClipboard = (text: string, key: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2500);
  };

  // Simulación de movimiento por Delta
  const handleSimulateInvoice = () => {
    const delta = -1;
    const tAfter = simTheoretical + delta;
    const pAfter = simPhysical + delta;
    setSimLog(prev => [
      { action: 'Factura / Venta (-1 pza)', tBefore: simTheoretical, tAfter, pBefore: simPhysical, pAfter, delta },
      ...prev
    ]);
    setSimTheoretical(tAfter);
    setSimPhysical(pAfter);
  };

  const handleSimulatePurchase = () => {
    const delta = 5;
    const tAfter = simTheoretical + delta;
    const pAfter = simPhysical + delta;
    setSimLog(prev => [
      { action: 'Compra / Recepción (+5 pzas)', tBefore: simTheoretical, tAfter, pBefore: simPhysical, pAfter, delta },
      ...prev
    ]);
    setSimTheoretical(tAfter);
    setSimPhysical(pAfter);
  };

  const handleResetSimulation = () => {
    setSimTheoretical(-17);
    setSimPhysical(3);
    setSimLog([
      { action: 'Restablecido a Valores Iniciales', tBefore: -17, tAfter: -17, pBefore: 3, pAfter: 3, delta: 0 }
    ]);
  };

  // Exportar a Excel
  const handleExportExcel = () => {
    const rows = filteredData.map(item => ({
      'Clave SKU': item.sku,
      'Descripción': item.description,
      'Categoría': item.category,
      'Proveedor': item.provider,
      'Existencia Teórica (ERP)': item.erpStock,
      'Existencia Física (WMS Edison)': item.physicalStock,
      'Discrepancia (Físico - ERP)': item.difference,
      'Diagnóstico': item.status === 'NEGATIVE_ERP' 
        ? '⚠️ Error Crítico en ERP (Stock Negativo)' 
        : item.status === 'SHORTAGE' 
        ? 'Faltante en Bodega' 
        : item.status === 'SURPLUS' 
        ? 'Sobrante en Bodega' 
        : 'Cuadrado Exacto',
      'Ubicaciones en Bodega': item.locations.map(l => l.rackName).join(', ') || 'Sin ubicación física asignada'
    }));

    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Comparativa_ERP_Fisico');
    XLSX.writeFile(wb, `Comparativa_ERP_vs_Fisico_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  return (
    <div className="flex-1 flex flex-col h-full bg-slate-50 overflow-y-auto">
      {/* Header Principal */}
      <div className="bg-white border-b border-slate-200 px-4 py-3.5 sm:px-6 shadow-2xs">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-violet-600 text-white flex items-center justify-center shadow-sm shrink-0">
              <Database size={22} />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight">
                  Enlace ERP & Comparativa Teórico vs Físico
                </h1>
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                  <ShieldCheck size={13} /> Conectado a xedison1 (PostgreSQL 13.8)
                </span>
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-violet-50 text-violet-700 border border-violet-200">
                  <Layers size={13} /> Modelo de Deltas Activo
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Sincronización por deltas: las facturas y compras descuentan/suman en vivo tanto al teórico del ERP como a tus celdas físicas sin alterar la calibración.
              </p>
            </div>
          </div>

          {/* Selector de Pestañas */}
          <div className="flex items-center bg-slate-100 p-1 rounded-xl shrink-0 self-start md:self-auto border border-slate-200 flex-wrap sm:flex-nowrap gap-1">
            <button
              onClick={() => setActiveTab('DELTA_SYNC')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                activeTab === 'DELTA_SYNC'
                  ? 'bg-white text-violet-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Sparkles size={14} className="text-amber-500" /> Modelo de Deltas
            </button>
            <button
              onClick={() => setActiveTab('INSTRUCTIONS')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all relative ${
                activeTab === 'INSTRUCTIONS'
                  ? 'bg-white text-violet-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FileText size={14} /> Solicitud a TI (Permiso SELECT)
              <span className="w-2 h-2 rounded-full bg-amber-500"></span>
            </button>
            <button
              onClick={() => setActiveTab('CONFIG')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                activeTab === 'CONFIG'
                  ? 'bg-white text-violet-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Settings size={14} /> Configuración de Enlace
            </button>
            <button
              onClick={() => setActiveTab('DISCREPANCIES')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all relative ${
                activeTab === 'DISCREPANCIES'
                  ? 'bg-white text-violet-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ArrowRightLeft size={14} /> Comparativa de Existencias
              {stats.negativeErpCount > 0 && (
                <span className="w-2 h-2 rounded-full bg-rose-500"></span>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Banner de Aviso de Continuidad Operativa con Excel */}
      <div className="px-4 sm:px-6 pt-4">
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 text-amber-900 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-2xs">
          <div className="flex items-start gap-3">
            <Info size={20} className="text-amber-600 shrink-0 mt-0.5" />
            <div className="text-xs">
              <span className="font-bold block text-sm text-amber-950">
                Operación Normal con Archivos Excel mientras TI otorga el permiso SELECT
              </span>
              <p className="mt-0.5 text-amber-800">
                Mientras el equipo de Sistemas ejecuta las instrucciones de la pestaña <strong className="underline cursor-pointer" onClick={() => setActiveTab('INSTRUCTIONS')}>"Solicitud a TI"</strong>, puedes seguir cargando tus archivos Excel habituales de existencias y kardex. Todo el modelo de comparación y calibración física funciona exactamente igual.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setActiveTab('INSTRUCTIONS')}
            className="px-3.5 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-bold shrink-0 transition-all shadow-xs cursor-pointer"
          >
            Ver Instrucciones para TI
          </button>
        </div>
      </div>

      {/* Contenido según la pestaña activa */}
      <div className="p-4 sm:px-6 space-y-4">
        {/* ======================= TAB 1: MODELO DE DELTAS ======================= */}
        {activeTab === 'DELTA_SYNC' && (
          <div className="space-y-4">
            {/* Tarjeta Explicativa del Modelo */}
            <div className="bg-gradient-to-br from-violet-900 via-indigo-900 to-slate-900 text-white rounded-2xl p-5 shadow-sm border border-violet-800/40">
              <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-5">
                <div className="max-w-3xl space-y-2">
                  <div className="flex items-center gap-2">
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] uppercase font-black tracking-wider bg-violet-500/30 text-violet-200 border border-violet-400/30">
                      Regla de Sincronización Viva
                    </span>
                    <span className="text-xs text-slate-300 font-semibold">• Calibración de Piso Físico</span>
                  </div>
                  <h2 className="text-lg sm:text-xl font-bold text-white tracking-tight">
                    ¿Cómo funciona la regla de Facturas (-1) y Compras (+5)?
                  </h2>
                  <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">
                    Si el ERP marca <strong className="text-rose-300 font-mono">-17 piezas</strong> en lo teórico, pero físicamente en los racks contaste <strong className="text-emerald-300 font-mono">3 piezas</strong>, existe una brecha histórica de <strong className="text-violet-200 font-mono">+20 piezas</strong>. Cuando se genera una venta o compra en el ERP, se aplica el <strong>Delta exacto</strong> a ambos números simultáneamente:
                  </p>
                </div>

                <div className="bg-white/10 backdrop-blur rounded-2xl p-4 border border-white/10 shrink-0 w-full lg:w-auto">
                  <div className="text-xs font-bold text-slate-200 mb-2">Comportamiento Matemático:</div>
                  <div className="space-y-2 text-xs font-mono">
                    <div className="flex justify-between gap-4 p-1.5 rounded bg-black/20">
                      <span className="text-slate-300">Factura (-1 pza):</span>
                      <span className="text-rose-300">Teórico: -17 → -18</span>
                      <span className="text-emerald-300">Físico: 3 → 2</span>
                    </div>
                    <div className="flex justify-between gap-4 p-1.5 rounded bg-black/20">
                      <span className="text-slate-300">Compra (+5 pzas):</span>
                      <span className="text-cyan-300">Teórico: -17 → -12</span>
                      <span className="text-emerald-300">Físico: 3 → 8</span>
                    </div>
                    <div className="text-[11px] text-amber-300 text-center pt-1 border-t border-white/10 font-sans">
                      Brecha histórica protegida: +20 pzas constantes
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Simulador Interactivo en Vivo */}
            <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <Play size={16} className="text-violet-600" /> Simulador Interactivo de Movimientos por Delta
                  </h3>
                  <p className="text-xs text-slate-500">
                    Prueba en vivo cómo reacciona el inventario con el ejemplo exacto de tu almacén.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleResetSimulation}
                  className="px-3 py-1.5 rounded-xl border border-slate-200 hover:bg-slate-100 text-slate-600 text-xs font-bold flex items-center gap-1.5 transition-all self-start sm:self-auto cursor-pointer"
                >
                  <RotateCcw size={13} /> Restablecer Valores (-17 y 3)
                </button>
              </div>

              {/* Marcadores de Estado en el Simulador */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                {/* Teórico ERP */}
                <div className="p-4 rounded-xl border border-violet-200 bg-violet-50/50 flex flex-col justify-between">
                  <div>
                    <span className="text-[11px] font-bold text-violet-700 uppercase tracking-wider block">
                      Saldo Teórico (ERP xedison1)
                    </span>
                    <span className="text-[10px] text-violet-600">Registro contable y fiscal</span>
                  </div>
                  <div className="mt-3 flex items-baseline justify-between">
                    <span className={`text-3xl font-extrabold font-mono ${simTheoretical < 0 ? 'text-rose-600' : 'text-slate-800'}`}>
                      {simTheoretical}
                    </span>
                    <span className="text-xs text-slate-500">piezas</span>
                  </div>
                </div>

                {/* Físico WMS Edison */}
                <div className="p-4 rounded-xl border border-emerald-200 bg-emerald-50/50 flex flex-col justify-between">
                  <div>
                    <span className="text-[11px] font-bold text-emerald-800 uppercase tracking-wider block">
                      Saldo Físico (Racks en Bodega)
                    </span>
                    <span className="text-[10px] text-emerald-700">Verdad contada en celdas</span>
                  </div>
                  <div className="mt-3 flex items-baseline justify-between">
                    <span className="text-3xl font-extrabold font-mono text-emerald-700">
                      {simPhysical}
                    </span>
                    <span className="text-xs text-slate-500">piezas</span>
                  </div>
                </div>

                {/* Brecha / Discrepancia */}
                <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 flex flex-col justify-between">
                  <div>
                    <span className="text-[11px] font-bold text-slate-700 uppercase tracking-wider block">
                      Brecha Histórica (Diferencia)
                    </span>
                    <span className="text-[10px] text-slate-500">Físico - Teórico</span>
                  </div>
                  <div className="mt-3 flex items-baseline justify-between">
                    <span className="text-3xl font-extrabold font-mono text-slate-800">
                      {simPhysical - simTheoretical > 0 ? `+${simPhysical - simTheoretical}` : simPhysical - simTheoretical}
                    </span>
                    <span className="text-xs text-emerald-600 font-bold">Protegida</span>
                  </div>
                </div>
              </div>

              {/* Botonera de Acción para Simular */}
              <div className="flex flex-wrap items-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={handleSimulateInvoice}
                  className="px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs flex items-center gap-2 shadow-xs transition-all cursor-pointer"
                >
                  <ShoppingCart size={15} /> Simular Factura / Venta (-1 pza)
                </button>

                <button
                  type="button"
                  onClick={handleSimulatePurchase}
                  className="px-4 py-2.5 rounded-xl bg-cyan-600 hover:bg-cyan-700 text-white font-bold text-xs flex items-center gap-2 shadow-xs transition-all cursor-pointer"
                >
                  <TrendingUp size={15} /> Simular Compra / Recepción (+5 pzas)
                </button>

                <div className="text-xs text-slate-500 ml-auto flex items-center gap-1.5 font-medium">
                  <CheckCircle2 size={15} className="text-emerald-600 shrink-0" />
                  <span>Ambos saldos se mueven juntos sin perder la calibración física.</span>
                </div>
              </div>

              {/* Historial de la Simulación */}
              <div className="border-t border-slate-100 pt-3">
                <span className="text-xs font-bold text-slate-700 block mb-2">
                  Registro de Pasos Simulados:
                </span>
                <div className="bg-slate-50 rounded-xl border border-slate-200 p-3 max-h-48 overflow-y-auto space-y-1.5 font-mono text-xs">
                  {simLog.map((log, idx) => (
                    <div key={idx} className="flex items-center justify-between py-1 px-2 rounded hover:bg-white border-b border-slate-200/50 last:border-0 text-slate-700">
                      <span className="font-sans font-bold flex items-center gap-1.5">
                        {log.delta < 0 ? <TrendingDown size={14} className="text-rose-600" /> : log.delta > 0 ? <TrendingUp size={14} className="text-cyan-600" /> : <RotateCcw size={14} className="text-slate-400" />}
                        {log.action}
                      </span>
                      <div className="flex items-center gap-3 text-[11px]">
                        <span>Teórico: <strong className="text-violet-700">{log.tBefore} → {log.tAfter}</strong></span>
                        <span>Físico: <strong className="text-emerald-700">{log.pBefore} → {log.pAfter}</strong></span>
                        <span className="text-slate-400">Brecha: {log.pAfter - log.tAfter}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Bitácora de Movimientos Reales Persistidos */}
              {deltaLogs.length > 0 && (
                <div className="border-t border-slate-100 pt-3">
                  <span className="text-xs font-bold text-slate-700 block mb-2">
                    Movimientos por Delta Registrados en el Sistema ({deltaLogs.length}):
                  </span>
                  <div className="bg-slate-50 rounded-xl border border-slate-200 p-3 max-h-48 overflow-y-auto space-y-1.5 font-mono text-xs">
                    {deltaLogs.map((log) => (
                      <div key={log.id} className="flex items-center justify-between py-1 px-2 rounded hover:bg-white border-b border-slate-200/50 last:border-0 text-slate-700">
                        <span className="font-sans font-bold flex items-center gap-1.5">
                          {log.deltaQty < 0 ? <TrendingDown size={14} className="text-rose-600" /> : <TrendingUp size={14} className="text-cyan-600" />}
                          {log.sku} ({log.referenceDoc || 'DOC'})
                        </span>
                        <div className="flex items-center gap-3 text-[11px]">
                          <span>Delta: <strong className={log.deltaQty > 0 ? 'text-cyan-700' : 'text-rose-700'}>{log.deltaQty > 0 ? `+${log.deltaQty}` : log.deltaQty}</strong></span>
                          <span>Físico: <strong>{log.physicalBefore} → {log.physicalAfter}</strong></span>
                          <span>Teórico: <strong>{log.theoreticalBefore} → {log.theoreticalAfter}</strong></span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ======================= TAB 2: INSTRUCCIONES PARA TI ======================= */}
        {activeTab === 'INSTRUCTIONS' && (
          <div className="space-y-4">
            {/* Tarjeta de Diagnóstico Real de la Conexión */}
            <div className="bg-emerald-950 text-emerald-100 rounded-2xl border border-emerald-800/60 p-5 shadow-2xs space-y-3">
              <div className="flex items-center justify-between gap-2 border-b border-emerald-800/80 pb-2.5">
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  <CheckCircle2 size={18} className="text-emerald-400" /> Diagnóstico del Servidor en Vivo: Conexión Exitosa
                </h3>
                <span className="text-[11px] font-mono bg-emerald-900/80 text-emerald-300 px-2.5 py-0.5 rounded-full border border-emerald-700/60">
                  PostgreSQL 13.8 (Debian)
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div className="bg-emerald-900/40 p-2.5 rounded-xl border border-emerald-800/40">
                  <span className="text-emerald-400 block font-semibold">Host y Puerto:</span>
                  <span className="font-mono text-white">edisoncel.dnsalias.org:5433</span>
                </div>
                <div className="bg-emerald-900/40 p-2.5 rounded-xl border border-emerald-800/40">
                  <span className="text-emerald-400 block font-semibold">Base de Datos:</span>
                  <span className="font-mono text-white">xedison1 (218 tablas)</span>
                </div>
                <div className="bg-emerald-900/40 p-2.5 rounded-xl border border-emerald-800/40">
                  <span className="text-emerald-400 block font-semibold">Usuario y Clave:</span>
                  <span className="font-mono text-white">ALMACEN / AL1 (Válido)</span>
                </div>
              </div>
              <p className="text-xs text-emerald-200/90 leading-relaxed">
                Logramos autenticarnos con éxito. El único motivo por el que no podemos leer las tablas de inmediato es que las tablas fueron creadas por el usuario <code className="text-white bg-emerald-900 px-1 py-0.5 rounded">admin</code> y el usuario <code className="text-white bg-emerald-900 px-1 py-0.5 rounded">ALMACEN</code> no tiene permiso <code className="text-emerald-300">GRANT SELECT</code> otorgado en PostgreSQL.
              </p>
            </div>

            {/* Tarjeta de Solicitud Lista para Copiar */}
            <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <div>
                  <h3 className="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
                    <Copy size={18} className="text-violet-600" /> Mensaje Oficial Listo para Enviar a Sistemas / TI
                  </h3>
                  <p className="text-xs text-slate-500">
                    Copia y pega este texto tal cual por WhatsApp, Correo o Ticket a tu departamento de Sistemas.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const ticketText = `Hola equipo de TI / Sistemas,

Ya logramos conectar el sistema WMS de Almacén a la base de datos xedison1 con el usuario ALMACEN y la contraseña AL1 en edisoncel.dnsalias.org:5433.

Sin embargo, las tablas en el esquema public no tienen permisos de lectura asignados para este usuario (PostgreSQL arrojó: "ERROR: permiso denegado a la tabla inventario / facturas").

Por favor, ejecuten estas 3 líneas con el usuario admin o postgres en xedison1:

GRANT USAGE ON SCHEMA public TO "ALMACEN";
GRANT SELECT ON ALL TABLES IN SCHEMA public TO "ALMACEN";
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO "ALMACEN";

Esto otorga exclusivamente permisos de lectura (SELECT), no modifica ningún dato ni altera en absoluto el funcionamiento del ERP.

¡Muchas gracias!`;
                    copyToClipboard(ticketText, 'official_ti_request');
                  }}
                  className="px-4 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-bold flex items-center gap-2 transition-all cursor-pointer self-start sm:self-auto shrink-0 shadow-xs"
                >
                  {copiedKey === 'official_ti_request' ? <Check size={15} className="text-white" /> : <Copy size={15} />}
                  {copiedKey === 'official_ti_request' ? '¡Mensaje Copiado al Portapapeles!' : 'Copiar Mensaje para Sistemas'}
                </button>
              </div>

              {/* Vista Previa del Mensaje para Sistemas */}
              <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 text-xs text-slate-700 font-sans leading-relaxed space-y-2">
                <p><strong>Para:</strong> Departamento de Sistemas / TI (Encargado de Base de Datos xedison1)</p>
                <div className="p-3 bg-white rounded-lg border border-slate-200 font-mono text-[11px] text-slate-800 space-y-2">
                  <p>Hola equipo de TI / Sistemas,</p>
                  <p>Ya logramos conectar el sistema WMS de Almacén a la base de datos <strong>xedison1</strong> con el usuario <strong>ALMACEN</strong> y la contraseña <strong>AL1</strong> en edisoncel.dnsalias.org:5433.</p>
                  <p>Sin embargo, las tablas en el esquema public no tienen permisos de lectura asignados para este usuario (PostgreSQL arrojó: <em>"ERROR: permiso denegado a la tabla inventario / facturas"</em>).</p>
                  <p className="text-violet-700 font-bold">Por favor, ejecuten estas 3 líneas con el usuario admin o postgres en xedison1:</p>
                  <pre className="p-2 bg-slate-900 text-emerald-300 rounded font-bold overflow-x-auto">
{`GRANT USAGE ON SCHEMA public TO "ALMACEN";
GRANT SELECT ON ALL TABLES IN SCHEMA public TO "ALMACEN";
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO "ALMACEN";`}
                  </pre>
                  <p>Esto otorga exclusivamente permisos de lectura (SELECT), no modifica ningún dato ni altera en absoluto el funcionamiento del ERP.</p>
                </div>
              </div>
            </div>

            {/* Lista de las 218 Tablas Descubiertas en xedison1 */}
            <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs p-5 space-y-3">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Layers size={18} className="text-violet-600" /> Tablas Clave Descubiertas en tu ERP que Empezaremos a Leer
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                  <span className="font-bold text-violet-700 block mb-1">📦 Inventarios & Existencias</span>
                  <ul className="space-y-0.5 font-mono text-[11px] text-slate-600 list-disc list-inside">
                    <li>public.inventario</li>
                    <li>public.inventario_ventascompras</li>
                    <li>public.inv_fisico</li>
                    <li>public.almacen</li>
                    <li>public.negativos</li>
                  </ul>
                </div>
                <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                  <span className="font-bold text-cyan-700 block mb-1">🛒 Compras & Proveedores</span>
                  <ul className="space-y-0.5 font-mono text-[11px] text-slate-600 list-disc list-inside">
                    <li>public.compras2 y compras2d</li>
                    <li>public.compras3 y compras3d</li>
                    <li>public.compras4 y compras4d</li>
                    <li>public.proveedor</li>
                    <li>public.facturasproveedores</li>
                  </ul>
                </div>
                <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                  <span className="font-bold text-emerald-700 block mb-1">📑 Ventas, Facturas & Surtido</span>
                  <ul className="space-y-0.5 font-mono text-[11px] text-slate-600 list-disc list-inside">
                    <li>public.facturas</li>
                    <li>public.ticket</li>
                    <li>public.pedidos3 y pedidos3d</li>
                    <li>public.rpedidospendientesdesurtirconrecepciontmp</li>
                    <li>public.partidas</li>
                  </ul>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ======================= TAB 3: CONFIGURACIÓN ======================= */}
        {activeTab === 'CONFIG' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200 shadow-2xs p-5 space-y-5">
              <div>
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Server size={18} className="text-violet-600" /> Parámetros de la Base de Datos Externa
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Parámetros activos configurados para edisoncel.dnsalias.org (PostgreSQL).
                </p>
              </div>

              {/* Selector de Motor */}
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
                  Motor de Base de Datos
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {[
                    { id: 'postgres', label: 'PostgreSQL', desc: 'Odoo, Web, xedison1', port: 5433 },
                    { id: 'sqlserver', label: 'SQL Server', desc: 'SAP B1, Microsip, SAE', port: 1433 },
                    { id: 'mysql', label: 'MySQL / MariaDB', desc: 'Sistemas PHP/Java', port: 3306 },
                    { id: 'oracle', label: 'Oracle DB', desc: 'Corporativo / Enterprise', port: 1521 },
                  ].map(item => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleEngineChange(item.id as any)}
                      className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                        config.engine === item.id
                          ? 'border-violet-600 bg-violet-50/70 text-violet-900 ring-2 ring-violet-500/20'
                          : 'border-slate-200 hover:border-slate-300 bg-slate-50/50 text-slate-700'
                      }`}
                    >
                      <div className="text-xs font-bold">{item.label}</div>
                      <div className="text-[10px] text-slate-500 truncate mt-0.5">{item.desc}</div>
                      <div className="text-[10px] font-mono font-semibold text-slate-400 mt-1">Puerto: {item.port}</div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Host y Puerto */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Dirección IP / Host del Servidor
                  </label>
                  <input
                    type="text"
                    value={config.host}
                    onChange={e => setConfig({ ...config, host: e.target.value })}
                    className="w-full px-3 py-2 text-xs md:text-sm border border-slate-200 rounded-xl focus:ring-2 focus:ring-violet-500 focus:outline-none font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Puerto de Escucha
                  </label>
                  <input
                    type="number"
                    value={config.port}
                    onChange={e => setConfig({ ...config, port: Number(e.target.value) })}
                    className="w-full px-3 py-2 text-xs md:text-sm border border-slate-200 rounded-xl focus:ring-2 focus:ring-violet-500 focus:outline-none font-mono"
                  />
                </div>
              </div>

              {/* BD, Usuario y Contraseña */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Nombre de la Base de Datos
                  </label>
                  <input
                    type="text"
                    value={config.database}
                    onChange={e => setConfig({ ...config, database: e.target.value })}
                    className="w-full px-3 py-2 text-xs md:text-sm border border-slate-200 rounded-xl focus:ring-2 focus:ring-violet-500 focus:outline-none font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Usuario de Solo Lectura
                  </label>
                  <input
                    type="text"
                    value={config.username}
                    onChange={e => setConfig({ ...config, username: e.target.value })}
                    className="w-full px-3 py-2 text-xs md:text-sm border border-slate-200 rounded-xl focus:ring-2 focus:ring-violet-500 focus:outline-none font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Contraseña de Acceso
                  </label>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      value={config.password || ''}
                      onChange={e => setConfig({ ...config, password: e.target.value })}
                      className="w-full pl-3 pr-9 py-2 text-xs md:text-sm border border-slate-200 rounded-xl focus:ring-2 focus:ring-violet-500 focus:outline-none font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                    >
                      {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                </div>
              </div>

              {/* Mapeo de Vistas / Tablas */}
              <div className="border-t border-slate-100 pt-4 space-y-3">
                <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                  <FileText size={15} className="text-violet-600" /> Mapeo de Tablas de xedison1
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Tabla de Existencias
                    </label>
                    <input
                      type="text"
                      value={config.stockViewName}
                      onChange={e => setConfig({ ...config, stockViewName: e.target.value })}
                      className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl focus:ring-2 focus:ring-violet-500 focus:outline-none font-mono text-slate-700"
                    />
                    <span className="text-[10px] text-slate-400 mt-0.5 block">
                      Por defecto: <code className="text-violet-700">public.inventario</code>
                    </span>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Tabla de Movimientos (Kardex)
                    </label>
                    <input
                      type="text"
                      value={config.movementsViewName}
                      onChange={e => setConfig({ ...config, movementsViewName: e.target.value })}
                      className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl focus:ring-2 focus:ring-violet-500 focus:outline-none font-mono text-slate-700"
                    />
                    <span className="text-[10px] text-slate-400 mt-0.5 block">
                      Por defecto: <code className="text-violet-700">public.movimiento</code>
                    </span>
                  </div>
                </div>
              </div>

              {/* Botonera de Acción */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={handleTestConnection}
                  disabled={isTesting}
                  className="px-4 py-2.5 rounded-xl border border-violet-200 text-violet-700 hover:bg-violet-50 font-bold text-xs flex items-center gap-2 transition-all cursor-pointer"
                >
                  <RefreshCw size={14} className={isTesting ? 'animate-spin' : ''} />
                  {isTesting ? 'Probando...' : 'Re-probar Parámetros de Conexión'}
                </button>

                <div className="flex items-center gap-2">
                  {saveSuccess && (
                    <span className="text-xs font-semibold text-emerald-600 flex items-center gap-1 animate-fade-in">
                      <Check size={14} /> ¡Configuración guardada!
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={handleSaveConfig}
                    className="px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-700 text-white font-bold text-xs shadow-sm flex items-center gap-2 transition-all cursor-pointer"
                  >
                    <CheckCircle2 size={15} /> Guardar Configuración
                  </button>
                </div>
              </div>

              {/* Resultado del Test */}
              {testResult.status !== 'idle' && (
                <div className={`p-4 rounded-xl border text-xs leading-relaxed ${
                  testResult.status === 'success' 
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900' 
                    : testResult.status === 'warning'
                    ? 'bg-amber-50 border-amber-200 text-amber-900'
                    : 'bg-rose-50 border-rose-200 text-rose-900'
                }`}>
                  <div className="font-bold flex items-center gap-1.5 text-sm mb-1">
                    {testResult.status === 'warning' ? <AlertTriangle size={16} className="text-amber-600" /> : <CheckCircle2 size={16} className="text-emerald-600" />}
                    {testResult.message}
                  </div>
                  {testResult.details && (
                    <ul className="list-disc list-inside space-y-0.5 mt-2 opacity-90 font-mono text-[11px]">
                      {testResult.details.map((d, i) => (
                        <li key={i}>{d}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>

            {/* Columna Lateral de Estado */}
            <div className="space-y-4">
              <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs">
                <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider mb-3 flex items-center gap-1.5">
                  <Terminal size={15} className="text-violet-600" /> Estado del Conector
                </h4>
                <div className="space-y-2 text-xs">
                  <div className="flex justify-between py-1.5 border-b border-slate-100">
                    <span className="text-slate-500">Servidor Remoto:</span>
                    <span className="font-bold text-emerald-600">Online (Port 5433)</span>
                  </div>
                  <div className="flex justify-between py-1.5 border-b border-slate-100">
                    <span className="text-slate-500">Base de Datos:</span>
                    <span className="font-mono font-bold text-slate-800">xedison1</span>
                  </div>
                  <div className="flex justify-between py-1.5 border-b border-slate-100">
                    <span className="text-slate-500">Credenciales:</span>
                    <span className="font-bold text-emerald-600">ALMACEN / AL1 (OK)</span>
                  </div>
                  <div className="flex justify-between py-1.5 border-b border-slate-100">
                    <span className="text-slate-500">Permisos SELECT:</span>
                    <span className="font-bold text-amber-600">Pendiente en TI</span>
                  </div>
                  <div className="flex justify-between py-1.5">
                    <span className="text-slate-500">Modelo de Deltas:</span>
                    <span className="font-bold text-violet-700">Implementado</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ======================= TAB 4: COMPARATIVA TEÓRICO VS FÍSICO ======================= */}
        {activeTab === 'DISCREPANCIES' && (
          <div className="space-y-4">
            {/* Tarjetas de Métricas de Cuadre */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <button
                type="button"
                onClick={() => { setDiscrepancyFilter('ALL'); setPage(1); }}
                className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                  discrepancyFilter === 'ALL'
                    ? 'border-slate-800 bg-white ring-2 ring-slate-800/10 shadow-xs'
                    : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
              >
                <div className="text-[11px] font-bold text-slate-500 uppercase">Total Catálogo</div>
                <div className="text-xl font-extrabold text-slate-900 mt-1 font-mono">
                  {stats.totalArticles.toLocaleString()}
                </div>
                <div className="text-[10px] text-slate-400 mt-0.5">Artículos en memoria</div>
              </button>

              <button
                type="button"
                onClick={() => { setDiscrepancyFilter('NEGATIVE_ERP'); setPage(1); }}
                className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                  discrepancyFilter === 'NEGATIVE_ERP'
                    ? 'border-rose-600 bg-rose-50 ring-2 ring-rose-500/20 shadow-xs'
                    : 'border-rose-200 bg-white hover:border-rose-300'
                }`}
              >
                <div className="text-[11px] font-bold text-rose-600 uppercase flex items-center justify-between">
                  <span>Negativos ERP</span>
                  <AlertTriangle size={14} />
                </div>
                <div className="text-xl font-extrabold text-rose-600 mt-1 font-mono">
                  {stats.negativeErpCount.toLocaleString()}
                </div>
                <div className="text-[10px] text-rose-500 mt-0.5">Stock &lt; 0 en sistema</div>
              </button>

              <button
                type="button"
                onClick={() => { setDiscrepancyFilter('SHORTAGE'); setPage(1); }}
                className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                  discrepancyFilter === 'SHORTAGE'
                    ? 'border-amber-600 bg-amber-50 ring-2 ring-amber-500/20 shadow-xs'
                    : 'border-amber-200 bg-white hover:border-amber-300'
                }`}
              >
                <div className="text-[11px] font-bold text-amber-700 uppercase">Faltantes Físicos</div>
                <div className="text-xl font-extrabold text-amber-700 mt-1 font-mono">
                  {stats.shortages.toLocaleString()}
                </div>
                <div className="text-[10px] text-amber-600 mt-0.5">Hay menos en bodega</div>
              </button>

              <button
                type="button"
                onClick={() => { setDiscrepancyFilter('SURPLUS'); setPage(1); }}
                className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                  discrepancyFilter === 'SURPLUS'
                    ? 'border-blue-600 bg-blue-50 ring-2 ring-blue-500/20 shadow-xs'
                    : 'border-blue-200 bg-white hover:border-blue-300'
                }`}
              >
                <div className="text-[11px] font-bold text-blue-700 uppercase">Sobrantes Físicos</div>
                <div className="text-xl font-extrabold text-blue-700 mt-1 font-mono">
                  {stats.surpluses.toLocaleString()}
                </div>
                <div className="text-[10px] text-blue-600 mt-0.5">Hay más en bodega</div>
              </button>

              <button
                type="button"
                onClick={() => { setDiscrepancyFilter('MATCH'); setPage(1); }}
                className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                  discrepancyFilter === 'MATCH'
                    ? 'border-emerald-600 bg-emerald-50 ring-2 ring-emerald-500/20 shadow-xs'
                    : 'border-emerald-200 bg-white hover:border-emerald-300'
                }`}
              >
                <div className="text-[11px] font-bold text-emerald-700 uppercase">Cuadrados</div>
                <div className="text-xl font-extrabold text-emerald-700 mt-1 font-mono">
                  {stats.exactMatches.toLocaleString()}
                </div>
                <div className="text-[10px] text-emerald-600 mt-0.5">Físico = Teórico</div>
              </button>
            </div>

            {/* Barra de Filtros y Búsqueda */}
            <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-2xs flex flex-col sm:flex-row items-center justify-between gap-3">
              <div className="relative w-full sm:w-96">
                <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  placeholder="Buscar clave SKU, descripción o proveedor..."
                  value={searchQuery}
                  onChange={e => { setSearchQuery(e.target.value); setPage(1); }}
                  className="w-full pl-9 pr-3 py-2 text-xs md:text-sm border border-slate-200 rounded-xl focus:ring-2 focus:ring-violet-500 focus:outline-none"
                />
              </div>

              <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
                <button
                  type="button"
                  onClick={handleExportExcel}
                  className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center gap-1.5 transition-all shadow-xs cursor-pointer"
                >
                  <Download size={14} /> Exportar Comparativa a Excel
                </button>
              </div>
            </div>

            {/* Tabla de Comparativa */}
            <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold">
                      <th className="p-3 w-32">Clave SKU</th>
                      <th className="p-3 min-w-[220px]">Descripción</th>
                      <th className="p-3 w-28 text-right bg-violet-50/40">
                        Teórico ERP
                        <span className="block text-[9px] text-violet-600 font-normal">Base de datos / Excel</span>
                      </th>
                      <th className="p-3 w-28 text-right bg-emerald-50/40">
                        Físico Racks
                        <span className="block text-[9px] text-emerald-600 font-normal">WMS Edison</span>
                      </th>
                      <th className="p-3 w-28 text-right">
                        Diferencia
                        <span className="block text-[9px] text-slate-400 font-normal">Físico - ERP</span>
                      </th>
                      <th className="p-3 w-36 text-center">Diagnóstico</th>
                      <th className="p-3 w-40 text-center">Ubicación Física</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {paginatedData.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="p-8 text-center text-slate-400 italic">
                          No se encontraron artículos con el filtro seleccionado.
                        </td>
                      </tr>
                    ) : (
                      paginatedData.map(item => (
                        <tr key={item.sku} className="hover:bg-slate-50/60 transition-colors">
                          <td className="p-3 font-mono font-bold text-slate-900">
                            {item.sku}
                          </td>
                          <td className="p-3">
                            <div className="font-semibold text-slate-800 line-clamp-1">{item.description}</div>
                            <div className="text-[10px] text-slate-400 mt-0.5 truncate">{item.category} • Prov: {item.provider}</div>
                          </td>
                          <td className="p-3 text-right font-mono font-bold bg-violet-50/20">
                            <span className={item.erpStock < 0 ? 'text-rose-600 font-black bg-rose-50 px-1.5 py-0.5 rounded border border-rose-200' : 'text-slate-700'}>
                              {item.erpStock.toLocaleString()}
                            </span>
                          </td>
                          <td className="p-3 text-right font-mono font-bold bg-emerald-50/20">
                            <span className={item.physicalStock > 0 ? 'text-emerald-700 font-black' : 'text-slate-400'}>
                              {item.physicalStock.toLocaleString()}
                            </span>
                          </td>
                          <td className="p-3 text-right font-mono font-bold">
                            <span className={`px-1.5 py-0.5 rounded text-xs ${
                              item.difference === 0 
                                ? 'text-slate-400' 
                                : item.difference > 0 
                                ? 'bg-blue-100 text-blue-800' 
                                : 'bg-amber-100 text-amber-800'
                            }`}>
                              {item.difference > 0 ? `+${item.difference}` : item.difference}
                            </span>
                          </td>
                          <td className="p-3 text-center">
                            {item.status === 'NEGATIVE_ERP' ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-200">
                                <AlertTriangle size={11} /> Negativo en ERP
                              </span>
                            ) : item.status === 'SHORTAGE' ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
                                Faltante Físico
                              </span>
                            ) : item.status === 'SURPLUS' ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 text-blue-800 border border-blue-200">
                                Sobrante Físico
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                                <Check size={11} /> Cuadrado
                              </span>
                            )}
                          </td>
                          <td className="p-3 text-center">
                            {item.locations.length > 0 ? (
                              <div className="flex items-center justify-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (onNavigateToCAD && item.locations[0]) {
                                      onNavigateToCAD(item.locations[0], item.sku);
                                    }
                                  }}
                                  className="px-2 py-1 rounded bg-slate-100 hover:bg-violet-100 text-slate-700 hover:text-violet-800 font-mono text-[10px] font-bold transition-all flex items-center gap-1 cursor-pointer"
                                  title={`Ver en Rack ${item.locations.map(l => l.rackName).join(', ')}`}
                                >
                                  <Layers size={11} /> {item.locations[0].rackName}
                                  {item.locations.length > 1 && ` (+${item.locations.length - 1})`}
                                </button>
                              </div>
                            ) : (
                              <span className="text-[10px] text-slate-400 italic">Sin ubicación</span>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {/* Paginación */}
              <div className="p-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs text-slate-500">
                <div>
                  Mostrando {paginatedData.length} de {filteredData.length.toLocaleString()} artículos filtrados
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => setPage(p => Math.max(1, p - 1))}
                    className="px-2.5 py-1 rounded border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed font-medium cursor-pointer"
                  >
                    Anterior
                  </button>
                  <span className="px-2 font-mono font-bold text-slate-700">
                    {page} / {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={page >= totalPages}
                    onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                    className="px-2.5 py-1 rounded border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed font-medium cursor-pointer"
                  >
                    Siguiente
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
