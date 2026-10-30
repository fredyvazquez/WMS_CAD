import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { supabase, isSupabaseCloud } from '../lib/supabase';
import { useStore } from '../store/useStore';
import { getLocalTransactionHistory, getPendingOfflineQueue, fetchCloudTransactions } from '../utils/offlineQueue';
import * as XLSX from 'xlsx';
import { 
  History, Search, Filter, RefreshCw, 
  ArrowUpRight, ArrowDownLeft, ArrowRightLeft, 
  Calendar, Building2, Package, CheckCircle2, 
  ChevronLeft, ChevronRight, FileSpreadsheet, Loader2,
  CloudUpload, ChevronDown, ChevronUp, Factory, X
} from 'lucide-react';
import { KardexUploaderModal } from './KardexUploaderModal';
import { InternalMovementsReconciliationModal } from './InternalMovementsReconciliationModal';
import { ExcelMappingModal } from './ExcelMappingModal';
import { inspectExcelStructure } from '../utils/excelParser';

interface TransactionRecord {
  id: string;
  timestamp: string;
  branch_id: string | null;
  cell_id: string | null;
  article_id: string;
  delta: number;
  balance_after: number;
  transaction_type: string;
  reference: string | null;
  notes: string | null;
  user_id: string | null;
}

export const KardexView: React.FC = () => {
  const branches = useStore(state => state.branches);
  const articles = useStore(state => state.articles);
  const userBranchScope = useStore(state => state.userBranchScope);

  const [transactions, setTransactions] = useState<TransactionRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Filters
  const [searchFilter, setSearchFilter] = useState('');
  const [branchFilter, setBranchFilter] = useState<string>(userBranchScope || 'ALL');
  const [typeFilter, setTypeFilter] = useState<string>('ALL');
  const [dateFilter, setDateFilter] = useState<'ALL' | 'TODAY' | 'WEEK' | 'MONTH'>('ALL');
  const [showUploaderModal, setShowUploaderModal] = useState(false);
  const [showInternalMovModal, setShowInternalMovModal] = useState(false);
  const [showUploadBanner, setShowUploadBanner] = useState(true);
  const [showKpis, setShowKpis] = useState(true);

  // Existencias ERP Upload State
  const [pendingStockFile, setPendingStockFile] = useState<File | null>(null);
  const [stockInspection, setStockInspection] = useState<any | null>(null);
  const [isImportingStock, setIsImportingStock] = useState(false);
  const [stockSuccessToast, setStockSuccessToast] = useState<string | null>(null);

  const handleStockFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsImportingStock(true);
    try {
      const inspection = await inspectExcelStructure(file);
      setPendingStockFile(file);
      setStockInspection(inspection);
    } catch (err: any) {
      console.error(err);
      alert('Error al analizar archivo de existencias: ' + (err?.message || 'Archivo no compatible'));
    } finally {
      setIsImportingStock(false);
      e.target.value = '';
    }
  };

  const handleConfirmStockMapping = async (importedArticles: any[]) => {
    setIsImportingStock(true);
    try {
      const result = await useStore.getState().applyImportedTheoreticalStock(importedArticles);
      setPendingStockFile(null);
      setStockInspection(null);
      setStockSuccessToast(`✔ ¡Existencias ERP actualizadas con éxito! Se actualizaron ${result.updatedCount.toLocaleString()} artículos y se añadieron ${result.newCount.toLocaleString()} artículos nuevos a la base de datos.`);
      setTimeout(() => {
        setStockSuccessToast(null);
      }, 9000);
    } catch (err: any) {
      console.error(err);
      alert('Error al actualizar existencias: ' + (err?.message || err));
    } finally {
      setIsImportingStock(false);
    }
  };

  // Pagination
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [totalCount, setTotalCount] = useState(0);

  // Artículos en Map para resoluciones rápidas de descripciones
  const articlesMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const a of articles) {
      if (a && a.id) map.set(a.id.trim().toUpperCase(), a.description || 'Sin descripción');
    }
    return map;
  }, [articles]);

  const branchesMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const b of branches) {
      map.set(b.id, b.name);
    }
    return map;
  }, [branches]);

  // Cargar transacciones desde PostgreSQL vía Supabase
  const loadTransactions = useCallback(async () => {
    setIsLoading(true);
    setErrorMessage(null);

    try {
      if (!supabase) {
        setErrorMessage('Cliente de base de datos no inicializado.');
        setIsLoading(false);
        return;
      }

      // Si estamos en Supabase Cloud, usar layout_state ('kardex-transactions') para evitar 404
      if (isSupabaseCloud) {
        const cloudTxs = await fetchCloudTransactions();
        const pendingQueue = getPendingOfflineQueue().map(q => ({
          id: q.id,
          timestamp: q.timestamp,
          branch_id: userBranchScope || null,
          cell_id: q.cellId,
          article_id: q.articleId,
          delta: q.delta,
          balance_after: 0,
          transaction_type: q.transactionType,
          reference: 'COLA-OFFLINE',
          notes: q.notes || 'Pendiente de sincronizar',
          user_id: null
        }));

        // Combinar cola pendiente y transacciones en la nube / locales sin duplicados
        const txMap = new Map<string, TransactionRecord>();
        for (const c of cloudTxs) txMap.set(c.id, c);
        for (const p of pendingQueue) txMap.set(p.id, p);

        let filtered = Array.from(txMap.values());

        // Filtro de sucursal
        const effectiveBranch = userBranchScope || (branchFilter !== 'ALL' ? branchFilter : null);
        if (effectiveBranch) {
          filtered = filtered.filter(t => t.branch_id === effectiveBranch);
        }

        // Filtro por tipo de transacción
        if (typeFilter !== 'ALL') {
          filtered = filtered.filter(t => t.transaction_type === typeFilter);
        }

        // Filtro de fecha
        if (dateFilter === 'TODAY') {
          const startOfDay = new Date();
          startOfDay.setHours(0, 0, 0, 0);
          filtered = filtered.filter(t => new Date(t.timestamp) >= startOfDay);
        } else if (dateFilter === 'WEEK') {
          const weekAgo = new Date();
          weekAgo.setDate(weekAgo.getDate() - 7);
          filtered = filtered.filter(t => new Date(t.timestamp) >= weekAgo);
        } else if (dateFilter === 'MONTH') {
          const monthAgo = new Date();
          monthAgo.setDate(monthAgo.getDate() - 30);
          filtered = filtered.filter(t => new Date(t.timestamp) >= monthAgo);
        }

        // Búsqueda por SKU
        if (searchFilter.trim()) {
          const clean = searchFilter.trim().toUpperCase();
          filtered = filtered.filter(t => t.article_id.includes(clean));
        }

        // Ordenar por fecha descendente
        filtered.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

        setTotalCount(filtered.length);
        const from = (page - 1) * pageSize;
        const paged = filtered.slice(from, from + pageSize);
        setTransactions(paged);
        setIsLoading(false);
        return;
      }

      let query = supabase
        .from('inventory_transactions')
        .select('*', { count: 'exact' });

      // Filtro de sucursal
      const effectiveBranch = userBranchScope || (branchFilter !== 'ALL' ? branchFilter : null);
      if (effectiveBranch) {
        query = query.eq('branch_id', effectiveBranch);
      }

      // Filtro por tipo de transacción
      if (typeFilter !== 'ALL') {
        query = query.eq('transaction_type', typeFilter);
      }

      // Filtro de fecha
      if (dateFilter === 'TODAY') {
        const startOfDay = new Date();
        startOfDay.setHours(0, 0, 0, 0);
        query = query.gte('timestamp', startOfDay.toISOString());
      } else if (dateFilter === 'WEEK') {
        const weekAgo = new Date();
        weekAgo.setDate(weekAgo.getDate() - 7);
        query = query.gte('timestamp', weekAgo.toISOString());
      } else if (dateFilter === 'MONTH') {
        const monthAgo = new Date();
        monthAgo.setDate(monthAgo.getDate() - 30);
        query = query.gte('timestamp', monthAgo.toISOString());
      }

      // Búsqueda por SKU
      if (searchFilter.trim()) {
        const clean = searchFilter.trim().toUpperCase();
        query = query.ilike('article_id', `%${clean}%`);
      }

      // Ordenar por fecha descendente y paginar
      const from = (page - 1) * pageSize;
      const to = from + pageSize - 1;

      const { data, count, error } = await query
        .order('timestamp', { ascending: false })
        .range(from, to);

      if (error) {
        // Fallback resiliente: mostrar historial local del dispositivo y cola offline
        console.warn('⚡ [KardexView] Usando bitácora local:', error.message);
        const localHistory = getLocalTransactionHistory();
        const pendingQueue = getPendingOfflineQueue().map(q => ({
          id: q.id,
          timestamp: q.timestamp,
          branch_id: userBranchScope || null,
          cell_id: q.cellId,
          article_id: q.articleId,
          delta: q.delta,
          balance_after: 0,
          transaction_type: q.transactionType,
          reference: 'COLA-OFFLINE',
          notes: q.notes || 'Pendiente de sincronizar',
          user_id: null
        }));
        
        let combined = [...pendingQueue, ...localHistory];

        if (typeFilter !== 'ALL') {
          combined = combined.filter(t => t.transaction_type === typeFilter);
        }
        if (searchFilter.trim()) {
          const clean = searchFilter.trim().toUpperCase();
          combined = combined.filter(t => t.article_id.includes(clean));
        }

        setTransactions(combined);
        setTotalCount(combined.length);
        
        // No asustar al usuario con error de schema cache si está en modo local
        if (error.message.includes('schema cache')) {
          setErrorMessage(null);
        } else {
          setErrorMessage(error.message);
        }
      } else {
        setTransactions(data || []);
        setTotalCount(count || 0);
      }
    } catch (e: any) {
      const localHistory = getLocalTransactionHistory();
      setTransactions(localHistory);
      setTotalCount(localHistory.length);
      setErrorMessage(null);
    } finally {
      setIsLoading(false);
    }
  }, [branchFilter, userBranchScope, typeFilter, dateFilter, searchFilter, page, pageSize]);

  useEffect(() => {
    loadTransactions();
  }, [loadTransactions]);

  // Resumen métrico
  const metrics = useMemo(() => {
    let positiveDelta = 0;
    let negativeDelta = 0;
    let transfersCount = 0;

    for (const tx of transactions) {
      if (tx.transaction_type === 'TRANSFER') transfersCount++;
      if (tx.delta > 0) positiveDelta += Number(tx.delta);
      if (tx.delta < 0) negativeDelta += Math.abs(Number(tx.delta));
    }

    return { positiveDelta, negativeDelta, transfersCount };
  }, [transactions]);

  // Exportar reporte a Excel (.xlsx)
  const handleExportExcel = () => {
    if (transactions.length === 0) {
      alert('No hay transacciones para exportar con los filtros seleccionados.');
      return;
    }

    const rows = transactions.map(t => ({
      'ID Transacción': t.id,
      'Fecha / Hora': new Date(t.timestamp).toLocaleString(),
      'Sucursal': branchesMap.get(t.branch_id || '') || t.branch_id || 'N/A',
      'Celda': t.cell_id || 'N/A',
      'Clave Artículo': t.article_id,
      'Descripción': articlesMap.get(t.article_id) || 'Artículo',
      'Tipo de Movimiento': t.transaction_type,
      'Movimiento (Delta)': t.delta,
      'Saldo Resultante': t.balance_after,
      'Referencia': t.reference || '',
      'Notas': t.notes || '',
    }));

    const worksheet = XLSX.utils.json_to_sheet(rows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Kardex_Transacciones');

    const fileName = `Kardex_WMS_Edison_${new Date().toISOString().slice(0, 10)}.xlsx`;
    XLSX.writeFile(workbook, fileName);
  };

  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));

  const getTypeBadge = (type: string) => {
    switch (type) {
      case 'INPUT':
      case 'SCAN_IN':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 font-mono">
            <ArrowDownLeft size={11} /> ENTRADA
          </span>
        );
      case 'OUTPUT':
      case 'SCAN_OUT':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/20 text-rose-400 border border-rose-500/30 font-mono">
            <ArrowUpRight size={11} /> SALIDA
          </span>
        );
      case 'SCAN_PICK':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/20 text-amber-400 border border-amber-500/30 font-mono">
            <Package size={11} /> PICKING
          </span>
        );
      case 'TRANSFER':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 font-mono">
            <ArrowRightLeft size={11} /> TRANSFERENCIA
          </span>
        );
      case 'AUDIT_ADJUST':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-500/20 text-purple-300 border border-purple-500/30 font-mono">
            <CheckCircle2 size={11} /> AJUSTE AUDITORÍA
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-700 text-slate-300 border border-slate-600 font-mono">
            {type}
          </span>
        );
    }
  };

  return (
    <div className="flex-1 flex flex-col h-full w-full bg-slate-900 text-white overflow-y-auto overflow-x-hidden">
      
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between px-6 py-4 bg-slate-950 border-b border-slate-800 gap-3 shrink-0">
        <div className="flex items-center gap-3">
          <div className="p-2.5 bg-blue-600/30 text-blue-400 rounded-xl">
            <History size={22} />
          </div>
          <div>
            <h1 className="text-lg font-black tracking-tight flex items-center gap-2">
              Kardex Transaccional de Inventario
              <span className="text-[10px] bg-blue-500/20 text-blue-300 px-2 py-0.5 rounded-full border border-blue-500/30 font-mono font-bold">
                AUDITORÍA INMUTABLE
              </span>
            </h1>
            <p className="text-xs text-slate-400">
              Registro histórico de todos los movimientos de inventario en almacén
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={() => setShowUploadBanner(prev => !prev)}
            className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg text-xs font-semibold text-slate-300 flex items-center gap-1.5 transition-colors cursor-pointer"
            title={showUploadBanner ? "Minimizar panel de actualizaciones" : "Mostrar panel de actualizaciones"}
          >
            {showUploadBanner ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            <span>{showUploadBanner ? "Minimizar Panel" : "Actualizaciones Diarias"}</span>
          </button>
          <button
            onClick={loadTransactions}
            disabled={isLoading}
            className="p-2 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg text-slate-300 transition-colors cursor-pointer"
            title="Recargar transacciones"
          >
            <RefreshCw size={16} className={isLoading ? 'animate-spin' : ''} />
          </button>

          {/* Subir Existencias ERP */}
          <label className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 shadow transition-colors active:scale-95 cursor-pointer">
            {isImportingStock ? <Loader2 size={16} className="animate-spin" /> : <Package size={16} />}
            <span className="hidden sm:inline">Subir Existencias ERP</span>
            <input
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={handleStockFileSelect}
              className="hidden"
              disabled={isImportingStock}
            />
          </label>

          {/* Cargar Kardex Excel */}
          <button
            onClick={() => setShowUploaderModal(true)}
            className="px-3.5 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 shadow transition-colors active:scale-95 cursor-pointer"
            title="Cargar movimientos de Kardex desde archivo Excel"
          >
            <CloudUpload size={16} />
            <span className="hidden sm:inline">Cargar Kardex Excel</span>
          </button>

          {/* Movimientos Internos */}
          <button
            onClick={() => setShowInternalMovModal(true)}
            className="px-3.5 py-2 bg-amber-600 hover:bg-amber-500 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 shadow transition-colors active:scale-95 cursor-pointer"
            title="Conciliar salidas y entradas internas (taller, fabricación) para cuadrar existencias sin duplicar"
          >
            <Factory size={16} />
            <span className="hidden sm:inline">Movimientos Internos</span>
          </button>

          {/* Exportar Excel */}
          <button
            onClick={handleExportExcel}
            className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 rounded-lg text-xs font-bold flex items-center gap-1.5 shadow transition-colors cursor-pointer"
            title="Exportar registros filtrados a archivo Excel (.xlsx)"
          >
            <FileSpreadsheet size={16} />
            <span className="hidden sm:inline">Exportar Excel</span>
          </button>
        </div>
      </div>

      {/* Daily ERP Updates & Reconciliation Banner (Collapsible) */}
      {showUploadBanner ? (
        <div className="mx-4 md:mx-6 mt-4 p-4 bg-slate-950/80 border border-slate-800 rounded-2xl shadow-xl shrink-0 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
            <div className="flex items-center gap-2">
              <span className="px-2.5 py-1 rounded-lg text-[11px] font-black bg-blue-500/20 text-blue-400 border border-blue-500/30 font-mono tracking-wider">
                PANEL DE ACTUALIZACIÓN DIARIA ERP & MOVIMIENTOS
              </span>
              <span className="text-xs text-slate-400 hidden sm:inline">• Sincronización diaria con el ERP sin alterar racks físicos</span>
            </div>
            <button
              onClick={() => setShowUploadBanner(false)}
              className="p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
              title="Minimizar panel"
            >
              <ChevronUp size={16} />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
            {/* Card 1: Subir Existencias ERP */}
            <div className="p-4 rounded-xl bg-gradient-to-br from-emerald-950/50 via-slate-900 to-emerald-950/30 border border-emerald-500/30 flex flex-col justify-between gap-3 shadow-md hover:border-emerald-500/50 transition-all">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <div className="w-10 h-10 rounded-xl bg-emerald-600/20 border border-emerald-500/40 flex items-center justify-center text-emerald-400">
                    <Package size={20} />
                  </div>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-mono">
                    EXISTENCIAS ERP
                  </span>
                </div>
                <div>
                  <h3 className="text-sm font-black text-white tracking-wide">
                    Carga Diaria de Existencias
                  </h3>
                  <p className="text-xs text-slate-300 mt-1 leading-relaxed">
                    Sube el archivo diario de existencias ERP (<code className="text-emerald-300 font-mono">CLAVE, CELAYA, LEON, QRO, EXISTENCIA</code>) para actualizar saldos teóricos por sucursal sin tocar tus racks.
                  </p>
                </div>
              </div>
              <label className="w-full py-2.5 px-3 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-2 shadow-md transition-all active:scale-95 cursor-pointer">
                {isImportingStock ? <Loader2 size={15} className="animate-spin" /> : <CloudUpload size={15} />}
                <span>{isImportingStock ? 'Procesando archivo...' : 'Subir Existencias (.xlsx)'}</span>
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  onChange={handleStockFileSelect}
                  className="hidden"
                  disabled={isImportingStock}
                />
              </label>
            </div>

            {/* Card 2: Subir Kardex Diario */}
            <div className="p-4 rounded-xl bg-gradient-to-br from-blue-950/50 via-slate-900 to-indigo-950/30 border border-blue-500/30 flex flex-col justify-between gap-3 shadow-md hover:border-blue-500/50 transition-all">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <div className="w-10 h-10 rounded-xl bg-blue-600/20 border border-blue-500/40 flex items-center justify-center text-blue-400">
                    <CloudUpload size={20} />
                  </div>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-500/20 text-blue-300 border border-blue-500/30 font-mono">
                    KARDEX MOVIMIENTOS
                  </span>
                </div>
                <div>
                  <h3 className="text-sm font-black text-white tracking-wide">
                    Carga Diaria de Kardex
                  </h3>
                  <p className="text-xs text-slate-300 mt-1 leading-relaxed">
                    Sube el archivo diario de movimientos Kardex (<code className="text-blue-300 font-mono">FECHA, ORIGEN, DESTINO, ENTRADAS, SALIDAS</code>) para auditoría inmutable de transacciones.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowUploaderModal(true)}
                className="w-full py-2.5 px-3 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-2 shadow-md transition-all active:scale-95 cursor-pointer"
              >
                <CloudUpload size={15} />
                <span>Subir Kardex Diario (.xlsx)</span>
              </button>
            </div>

            {/* Card 3: Movimientos Internos */}
            <div className="p-4 rounded-xl bg-gradient-to-br from-amber-950/50 via-slate-900 to-amber-950/30 border border-amber-500/30 flex flex-col justify-between gap-3 shadow-md hover:border-amber-500/50 transition-all">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <div className="w-10 h-10 rounded-xl bg-amber-600/20 border border-amber-500/40 flex items-center justify-center text-amber-400">
                    <Factory size={20} />
                  </div>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30 font-mono">
                    CONCILIACIÓN TALLER
                  </span>
                </div>
                <div>
                  <h3 className="text-sm font-black text-white tracking-wide">
                    Movimientos Internos
                  </h3>
                  <p className="text-xs text-slate-300 mt-1 leading-relaxed">
                    Concilia órdenes de taller, ensambles y consumos internos para cuadrar tus existencias de almacén sin generar discrepancias fantasma.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowInternalMovModal(true)}
                className="w-full py-2.5 px-3 bg-amber-600 hover:bg-amber-500 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-2 shadow-md transition-all active:scale-95 cursor-pointer"
              >
                <Factory size={15} />
                <span>Conciliar Movimientos Internos</span>
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="mx-4 md:mx-6 mt-3 px-4 py-2.5 bg-slate-950/80 border border-slate-800 rounded-xl flex items-center justify-between text-xs text-slate-400 shrink-0 flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <Package size={15} className="text-emerald-400" />
            <span className="font-bold text-slate-200">Actualizaciones Diarias ERP:</span>
            <span className="text-[11px] text-slate-400 hidden sm:inline">Existencias • Kardex • Movimientos Internos</span>
          </div>
          <div className="flex items-center gap-2">
            <label className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer">
              <Package size={12} />
              <span>Subir Existencias</span>
              <input
                type="file"
                accept=".xlsx,.xls,.csv"
                onChange={handleStockFileSelect}
                className="hidden"
                disabled={isImportingStock}
              />
            </label>
            <button
              onClick={() => setShowUploaderModal(true)}
              className="px-2.5 py-1 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer"
            >
              <CloudUpload size={12} />
              <span>Subir Kardex</span>
            </button>
            <button
              onClick={() => setShowInternalMovModal(true)}
              className="px-2.5 py-1 bg-amber-600 hover:bg-amber-500 text-white rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer"
            >
              <Factory size={12} />
              <span>Mov. Internos</span>
            </button>
            <button
              onClick={() => setShowUploadBanner(true)}
              className="text-slate-400 hover:text-slate-200 p-1 rounded-lg ml-1"
              title="Expandir panel completo"
            >
              <ChevronDown size={14} />
            </button>
          </div>
        </div>
      )}

      {/* Toast de confirmación de existencias */}
      {stockSuccessToast && (
        <div className="mx-4 md:mx-6 mt-3 p-3.5 bg-emerald-950/90 border border-emerald-500/50 rounded-xl flex items-center justify-between text-emerald-200 text-xs font-bold shadow-lg animate-in fade-in shrink-0">
          <div className="flex items-center gap-2">
            <CheckCircle2 size={18} className="text-emerald-400 shrink-0" />
            <span>{stockSuccessToast}</span>
          </div>
          <button
            onClick={() => setStockSuccessToast(null)}
            className="p-1 hover:bg-emerald-900/60 rounded text-emerald-300"
          >
            <X size={15} />
          </button>
        </div>
      )}

      {/* KPI Stats Bar (Collapsible) */}
      {showKpis && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-4 bg-slate-950/60 border-b border-slate-800 text-xs shrink-0">
          <div className="bg-slate-900/80 p-2.5 rounded-xl border border-slate-800 flex flex-col items-center text-center">
            <span className="text-[10px] font-bold uppercase text-slate-500">Total Movimientos</span>
            <span className="text-base font-black text-white">{totalCount.toLocaleString()}</span>
          </div>
          <div className="bg-slate-900/80 p-2.5 rounded-xl border border-slate-800 flex flex-col items-center text-center">
            <span className="text-[10px] font-bold uppercase text-emerald-500">Entradas (+ un.)</span>
            <span className="text-base font-black text-emerald-400">+{metrics.positiveDelta.toLocaleString()}</span>
          </div>
          <div className="bg-slate-900/80 p-2.5 rounded-xl border border-slate-800 flex flex-col items-center text-center">
            <span className="text-[10px] font-bold uppercase text-rose-500">Salidas (- un.)</span>
            <span className="text-base font-black text-rose-400">-{metrics.negativeDelta.toLocaleString()}</span>
          </div>
          <div className="bg-slate-900/80 p-2.5 rounded-xl border border-slate-800 flex flex-col items-center text-center">
            <span className="text-[10px] font-bold uppercase text-indigo-400">Reubicaciones</span>
            <span className="text-base font-black text-indigo-300">{metrics.transfersCount}</span>
          </div>
        </div>
      )}

      {/* Filter Controls Bar */}
      <div className="p-4 bg-slate-900 border-b border-slate-800 flex flex-wrap gap-2.5 items-center text-xs">
        {/* Search */}
        <div className="flex items-center gap-1.5 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 flex-1 min-w-[180px]">
          <Search size={14} className="text-slate-400" />
          <input
            type="text"
            placeholder="Buscar por Clave SKU..."
            className="bg-transparent border-none outline-none text-white placeholder-slate-500 w-full font-mono text-xs"
            value={searchFilter}
            onChange={e => {
              setSearchFilter(e.target.value);
              setPage(1);
            }}
          />
        </div>

        {/* Branch Filter */}
        <div className="flex items-center gap-1.5 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5">
          <Building2 size={14} className="text-slate-400" />
          <select
            className="bg-transparent text-white outline-none font-bold text-xs cursor-pointer"
            value={branchFilter}
            onChange={e => {
              setBranchFilter(e.target.value);
              setPage(1);
            }}
            disabled={!!userBranchScope}
          >
            <option value="ALL" className="bg-slate-900">Todas las Bodegas</option>
            {branches.map(b => (
              <option key={b.id} value={b.id} className="bg-slate-900">{b.name}</option>
            ))}
          </select>
        </div>

        {/* Type Filter */}
        <div className="flex items-center gap-1.5 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5">
          <Filter size={14} className="text-slate-400" />
          <select
            className="bg-transparent text-white outline-none font-bold text-xs cursor-pointer"
            value={typeFilter}
            onChange={e => {
              setTypeFilter(e.target.value);
              setPage(1);
            }}
          >
            <option value="ALL" className="bg-slate-900">Todos los Movimientos</option>
            <option value="INPUT" className="bg-slate-900">Entrada (INPUT)</option>
            <option value="OUTPUT" className="bg-slate-900">Salida (OUTPUT)</option>
            <option value="SCAN_IN" className="bg-slate-900">Pistola Entrada (SCAN_IN)</option>
            <option value="SCAN_OUT" className="bg-slate-900">Pistola Salida (SCAN_OUT)</option>
            <option value="SCAN_PICK" className="bg-slate-900">Picking / Surtido</option>
            <option value="TRANSFER" className="bg-slate-900">Transferencias</option>
            <option value="AUDIT_ADJUST" className="bg-slate-900">Ajuste de Auditoría</option>
          </select>
        </div>

        {/* Date Filter */}
        <div className="flex items-center gap-1.5 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5">
          <Calendar size={14} className="text-slate-400" />
          <select
            className="bg-transparent text-white outline-none font-bold text-xs cursor-pointer"
            value={dateFilter}
            onChange={e => {
              setDateFilter(e.target.value as any);
              setPage(1);
            }}
          >
            <option value="ALL" className="bg-slate-900">Cualquier Fecha</option>
            <option value="TODAY" className="bg-slate-900">Hoy</option>
            <option value="WEEK" className="bg-slate-900">Últimos 7 días</option>
            <option value="MONTH" className="bg-slate-900">Últimos 30 días</option>
          </select>
        </div>

        {/* Quick Toggles: KPIs & Rows per page */}
        <div className="flex items-center gap-2 ml-auto">
          <button
            onClick={() => setShowKpis(prev => !prev)}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer border ${
              showKpis ? 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-750' : 'bg-slate-950 text-slate-500 border-slate-800 hover:text-slate-300'
            }`}
            title={showKpis ? "Ocultar tarjetas métricas KPI para ganar espacio" : "Mostrar tarjetas métricas KPI"}
          >
            {showKpis ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
            <span>KPIs</span>
          </button>

          <div className="flex items-center gap-1.5 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5">
            <span className="text-slate-500 text-[11px]">Ver:</span>
            <select
              value={pageSize}
              onChange={e => {
                setPageSize(Number(e.target.value));
                setPage(1);
              }}
              className="bg-transparent text-white outline-none font-bold text-xs cursor-pointer font-mono"
            >
              <option value={25} className="bg-slate-900">25 filas</option>
              <option value={50} className="bg-slate-900">50 filas</option>
              <option value={100} className="bg-slate-900">100 filas</option>
              <option value={200} className="bg-slate-900">200 filas</option>
            </select>
          </div>
        </div>
      </div>

      {/* Main Table / Data Area (Expands naturally so full window scrolls) */}
      <div className="w-full overflow-x-auto min-h-[400px]">
        {errorMessage && (
          <div className="m-4 p-3 bg-red-950/40 border border-red-800 text-xs text-red-300 rounded-xl">
            {errorMessage}
          </div>
        )}

        {isLoading ? (
          <div className="flex flex-col items-center justify-center h-64 gap-2 text-slate-400">
            <Loader2 size={28} className="animate-spin text-blue-500" />
            <span className="text-xs font-medium">Consultando Kardex transaccional en PostgreSQL...</span>
          </div>
        ) : transactions.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-64 text-center p-4">
            <div className="p-3 bg-slate-800 rounded-full text-slate-500 mb-2">
              <History size={28} />
            </div>
            <p className="text-sm font-bold text-slate-300">No se encontraron movimientos registrados</p>
            <p className="text-xs text-slate-500 max-w-sm mt-1">
              Los ajustes realizados desde la terminal móvil, la vista frontal o las rutas de picking se reflejarán automáticamente en esta bitácora.
            </p>
          </div>
        ) : (
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-slate-950 text-slate-400 uppercase text-[10px] font-bold sticky top-0 border-b border-slate-800 z-10 shadow-sm">
              <tr>
                <th className="py-2.5 px-3">Fecha y Hora</th>
                <th className="py-2.5 px-3">Sucursal</th>
                <th className="py-2.5 px-3">Celda</th>
                <th className="py-2.5 px-3">Artículo (SKU)</th>
                <th className="py-2.5 px-3 text-center">Tipo</th>
                <th className="py-2.5 px-3 text-right">Movimiento</th>
                <th className="py-2.5 px-3 text-right">Saldo Final</th>
                <th className="py-2.5 px-3">Referencia / Notas</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 font-mono">
              {transactions.map(tx => {
                const dateObj = new Date(tx.timestamp);
                const isPositive = Number(tx.delta) > 0;
                const isZero = Number(tx.delta) === 0;

                return (
                  <tr key={tx.id} className="hover:bg-slate-800/40 transition-colors">
                    <td className="py-2.5 px-3 text-slate-400 whitespace-nowrap">
                      <div>{dateObj.toLocaleDateString()}</div>
                      <div className="text-[10px] text-slate-500">{dateObj.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</div>
                    </td>
                    <td className="py-2.5 px-3 font-sans font-medium text-slate-300">
                      {branchesMap.get(tx.branch_id || '') || tx.branch_id || 'N/A'}
                    </td>
                    <td className="py-2.5 px-3 text-blue-300 font-bold truncate max-w-[130px]" title={tx.cell_id || ''}>
                      {tx.cell_id || '-'}
                    </td>
                    <td className="py-2.5 px-3 font-sans">
                      <div className="font-mono font-black text-amber-400">{tx.article_id}</div>
                      <div className="text-[10px] text-slate-400 truncate max-w-xs">{articlesMap.get(tx.article_id) || ''}</div>
                    </td>
                    <td className="py-2.5 px-3 text-center font-sans">
                      {getTypeBadge(tx.transaction_type)}
                    </td>
                    <td className={`py-2.5 px-3 text-right font-black text-sm ${isPositive ? 'text-emerald-400' : isZero ? 'text-slate-400' : 'text-rose-400'}`}>
                      {isPositive ? `+${tx.delta}` : tx.delta}
                    </td>
                    <td className="py-2.5 px-3 text-right font-bold text-slate-200">
                      {tx.balance_after}
                    </td>
                    <td className="py-2.5 px-3 font-sans text-[11px] text-slate-400 max-w-sm truncate" title={tx.notes || tx.reference || ''}>
                      {tx.reference && <span className="font-mono font-bold text-blue-400 block text-[10px]">{tx.reference}</span>}
                      <span>{tx.notes || '-'}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Pagination Footer (Sticky at bottom) */}
      <div className="sticky bottom-0 px-4 md:px-6 py-3 bg-slate-950/95 backdrop-blur border-t border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-400 z-20">
        <div className="flex items-center gap-3">
          <div>
            Mostrando página <strong>{page}</strong> de <strong>{totalPages}</strong> ({totalCount.toLocaleString()} registros)
          </div>
          <span className="text-slate-600 hidden sm:inline">•</span>
          <div className="text-slate-400 hidden sm:inline">
            {pageSize} registros por página
          </div>
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={() => setPage(p => Math.max(1, p - 1))}
            disabled={page <= 1 || isLoading}
            className="p-1.5 bg-slate-900 border border-slate-800 rounded-lg hover:bg-slate-800 disabled:opacity-40 transition-colors cursor-pointer"
            title="Página anterior"
          >
            <ChevronLeft size={16} />
          </button>
          <span className="px-3 font-mono font-bold text-white bg-slate-900 border border-slate-800 py-1 rounded-lg">
            {page} / {totalPages}
          </span>
          <button
            onClick={() => setPage(p => Math.min(totalPages, p + 1))}
            disabled={page >= totalPages || isLoading}
            className="p-1.5 bg-slate-900 border border-slate-800 rounded-lg hover:bg-slate-800 disabled:opacity-40 transition-colors cursor-pointer"
            title="Página siguiente"
          >
            <ChevronRight size={16} />
          </button>
        </div>
      </div>

      {/* Modal de Carga de Kardex */}
      <KardexUploaderModal
        isOpen={showUploaderModal}
        onClose={() => setShowUploaderModal(false)}
        onImportComplete={() => {
          setShowUploaderModal(false);
          loadTransactions();
        }}
      />

      {/* Modal de Conciliación de Movimientos Internos */}
      <InternalMovementsReconciliationModal
        isOpen={showInternalMovModal}
        onClose={() => setShowInternalMovModal(false)}
        onReconciliationComplete={() => {
          loadTransactions();
        }}
      />

      {/* Modal de Mapeo e Importación de Existencias ERP */}
      {pendingStockFile && stockInspection && (
        <ExcelMappingModal
          file={pendingStockFile}
          inspection={stockInspection}
          onConfirm={handleConfirmStockMapping}
          onCancel={() => {
            setPendingStockFile(null);
            setStockInspection(null);
          }}
        />
      )}

    </div>
  );
};
