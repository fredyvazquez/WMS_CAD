import React, { useState, useEffect, useMemo } from 'react';
import * as XLSX from 'xlsx';
import { 
  ShieldAlert, ArrowRightLeft, ShoppingCart, 
  ClipboardCheck, Search, RefreshCw, 
  FileSpreadsheet, Building2, User, 
  TrendingDown, TrendingUp, Check, CloudUpload,
  Loader2, CheckCircle2, X, Factory
} from 'lucide-react';
import { useStore } from '../store/useStore';
import { useAnalyzerStore } from '../store/useAnalyzerStore';
import { recordLocalTransaction, syncTransactionRecord, syncBatchTransactions } from '../utils/offlineQueue';
import { broadcastInventoryDelta, broadcastCloudSyncNotify } from '../lib/realtime';
import { KardexUploaderModal } from './KardexUploaderModal';
import { InternalMovementsReconciliationModal } from './InternalMovementsReconciliationModal';

export interface FindingItem {
  id: string;
  description: string;
  providerId: string;
  providerName: string;
  manager: string;
  stock: number;
  minStock: number;
  maxStock: number;
  dailyDemand: number;
  safetyStock: number;
  daysCoverage: number;
  type: 'NEGATIVE_BALANCE' | 'REORDER' | 'OVERSTOCK' | 'TRANSFER_SUGGESTION';
  urgency: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  suggestedAction: 'AUDIT_COUNT' | 'PURCHASE_ORDER' | 'INTERBRANCH_TRANSFER' | 'CLEARANCE_SALE' | 'MONITOR';
  transferDetails?: {
    fromBranch: string;
    toBranch: string;
    transferQty: number;
    originStockBefore: number;
    originStockAfter: number;
    destStockBefore: number;
    destStockAfter: number;
    reason: string;
  };
}

export interface SupplierRiskItem {
  providerId: string;
  name: string;
  legalName: string;
  manager: string;
  totalSkus: number;
  skusInRisk: number;
  negativeSkus: number;
  currentBalance: number;
  leadTimeDays: number;
  riskLevel: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
}

interface FindingsPayload {
  generatedAt: string;
  stats: {
    totalFindings: number;
    negativeBalanceCount: number;
    reorderCount: number;
    overstockCount: number;
    transferCount: number;
    criticalUrgencyCount: number;
    highUrgencyCount: number;
    suppliersInRiskCount: number;
  };
  suppliers: SupplierRiskItem[];
  items: FindingItem[];
}

interface FindingsViewProps {
  onImportTheoreticalStock?: (file: File) => void;
}

export const FindingsView: React.FC<FindingsViewProps> = ({ onImportTheoreticalStock }) => {
  const [data, setData] = useState<FindingsPayload | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'ALL' | 'NEGATIVE_BALANCE' | 'REORDER' | 'TRANSFER_SUGGESTION' | 'OVERSTOCK' | 'SUPPLIERS'>('ALL');
  
  // Search & Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [urgencyFilter, setUrgencyFilter] = useState<'ALL' | 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW'>('ALL');
  const [managerFilter, setManagerFilter] = useState<string>('ALL');
  const [resolvedIds, setResolvedIds] = useState<Set<string>>(new Set());
  const [notificationBanner, setNotificationBanner] = useState<{ title: string; message: string } | null>(null);

  // Modal de Tratamiento (Conteo Físico / Ajuste)
  const [adjustModalItem, setAdjustModalItem] = useState<FindingItem | null>(null);
  const [physicalCountInput, setPhysicalCountInput] = useState<string>('0');
  const [adjustNotes, setAdjustNotes] = useState<string>('');
  const [isSavingAdjustment, setIsSavingAdjustment] = useState(false);
  const [showKardexUploader, setShowKardexUploader] = useState(false);
  const [showInternalMovModal, setShowInternalMovModal] = useState(false);

  // Pagination
  const [page, setPage] = useState(1);
  const pageSize = 50;

  // Stores
  const addToCart = useAnalyzerStore(state => state.addToCart);
  const branches = useStore(state => state.branches);
  const activeBranchId = useStore(state => state.activeBranchId);
  const userBranchScope = useStore(state => state.userBranchScope);

  // Cargar datos consolidados de hallazgos y calibrar con catálogo en vivo
  const loadFindings = async () => {
    setIsLoading(true);
    try {
      const res = await fetch('/inventory_findings.json');
      if (res.ok) {
        const json: FindingsPayload = await res.json();

        // Reconciliar con las existencias más recientes de useStore (actualizadas por Kardex o auditoría)
        const currentArticles = useStore.getState().articles;
        if (currentArticles && currentArticles.length > 0) {
          const artMap = new Map(currentArticles.map(a => [a.id.trim().toUpperCase(), a]));

          let negativeCount = 0;
          let reorderCount = 0;
          let overstockCount = 0;
          let transferCount = 0;
          let critCount = 0;
          let highCount = 0;

          const updatedItems = (json.items || []).map(it => {
            const art = artMap.get(it.id.trim().toUpperCase());
            if (art && art.stock) {
              const currentStock = art.stock.EXISTENCIA !== undefined ? art.stock.EXISTENCIA : it.stock;
              it.stock = currentStock;

              // Si era saldo negativo y el Kardex lo calibró a >= 0
              if (it.type === 'NEGATIVE_BALANCE' && currentStock >= 0) {
                if (currentStock <= it.minStock) {
                  it.type = 'REORDER';
                  it.urgency = currentStock === 0 ? 'CRITICAL' : 'HIGH';
                  it.suggestedAction = 'PURCHASE_ORDER';
                } else {
                  it.urgency = 'LOW';
                  it.suggestedAction = 'MONITOR';
                }
              }
            }

            if (it.type === 'NEGATIVE_BALANCE' && it.stock < 0) negativeCount++;
            else if (it.type === 'REORDER') reorderCount++;
            else if (it.type === 'OVERSTOCK') overstockCount++;
            else if (it.type === 'TRANSFER_SUGGESTION') transferCount++;

            if (it.urgency === 'CRITICAL') critCount++;
            else if (it.urgency === 'HIGH') highCount++;

            return it;
          });

          json.items = updatedItems;
          json.stats = {
            ...json.stats,
            negativeBalanceCount: negativeCount,
            reorderCount: reorderCount,
            overstockCount: overstockCount,
            transferCount: transferCount,
            criticalUrgencyCount: critCount,
            highUrgencyCount: highCount,
            totalFindings: updatedItems.length
          };
        }

        setData(json);
      }
    } catch (err) {
      console.error('Error cargando hallazgos:', err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadFindings();
  }, []);

  // Lista filtrada de hallazgos
  const filteredItems = useMemo(() => {
    if (!data || !data.items) return [];

    return data.items.filter(item => {
      // Filtro de pestaña
      if (activeTab !== 'ALL' && item.type !== activeTab) return false;

      // Filtro de urgencia
      if (urgencyFilter !== 'ALL' && item.urgency !== urgencyFilter) return false;

      // Filtro de encargado
      if (managerFilter !== 'ALL' && item.manager !== managerFilter) return false;

      // Búsqueda
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const matchId = item.id.toLowerCase().includes(q);
        const matchDesc = item.description.toLowerCase().includes(q);
        const matchProv = item.providerName.toLowerCase().includes(q) || item.providerId.toLowerCase().includes(q);
        const matchMgr = item.manager.toLowerCase().includes(q);
        if (!matchId && !matchDesc && !matchProv && !matchMgr) return false;
      }

      return true;
    });
  }, [data, activeTab, urgencyFilter, managerFilter, searchQuery]);

  const totalPages = Math.ceil(filteredItems.length / pageSize) || 1;
  const paginatedItems = useMemo(() => {
    const from = (page - 1) * pageSize;
    return filteredItems.slice(from, from + pageSize);
  }, [filteredItems, page, pageSize]);

  // Lista única de encargados para selector
  const availableManagers = useMemo(() => {
    if (!data || !data.items) return [];
    const set = new Set<string>();
    data.items.forEach(i => {
      if (i.manager) set.add(i.manager);
    });
    return Array.from(set).sort();
  }, [data]);

  // =========================================================================
  // Acciones para tratar los hallazgos con SINCRONIZACIÓN MULTI-DISPOSITIVO:
  // =========================================================================

  // 1. Ejecutar Ajuste de Conteo Físico
  const handleConfirmAuditAdjustment = async () => {
    if (!adjustModalItem) return;

    setIsSavingAdjustment(true);
    const realStock = parseFloat(physicalCountInput) || 0;
    const delta = realStock - adjustModalItem.stock;
    const activeBranch = branches.find(b => b.id === activeBranchId) || branches[0];
    const branchId = userBranchScope || activeBranch?.id || 'b-1';
    const branchName = activeBranch?.name || 'BODEGA LEON';

    try {
      // a. Actualizar memoria del estado en useStore (catálogo en vivo)
      useStore.getState().updateArticleStock(adjustModalItem.id, realStock, branchName);

      // b. Si el artículo está en celdas físicas del plano CAD de la sucursal activa, actualizar y emitir WebSocket
      try {
        const storeState = useStore.getState();
        for (const b of storeState.branches) {
          if (b.id === branchId) {
            for (const r of b.rooms) {
              const allRacks = [...r.racks, ...r.areas.flatMap(a => a.racks)];
              for (const rk of allRacks) {
                const cell = rk.cells?.find(c => c.articleId === adjustModalItem.id || c.items?.some(it => it.articleId === adjustModalItem.id));
                if (cell) {
                  broadcastInventoryDelta(cell.id, adjustModalItem.id, realStock, delta);
                  break;
                }
              }
            }
          }
        }
      } catch (wsDeltaErr) {
        console.warn('No se localizó celda CAD específica para delta directo:', wsDeltaErr);
      }

      // c. Registrar transacción inmutable (Cloud / Local)
      try {
        await syncTransactionRecord({
          branch_id: branchId,
          article_id: adjustModalItem.id,
          delta: delta,
          balance_after: realStock,
          transaction_type: 'AUDIT_ADJUST',
          reference: 'AUDITORIA_HALLAZGO',
          notes: adjustNotes || `Ajuste por resolución de saldo (${adjustModalItem.stock} -> ${realStock})`
        });
      } catch (txErr) {
        console.warn('⚡ [FindingsView] Error registrando transacción:', txErr);
      }

      // d. Guardar snapshot en la nube (con 3-way merge) y notificar WebSockets a TODOS los dispositivos
      try {
        await useStore.getState().saveToCloud();
      } catch (cloudErr) {
        console.warn('⚡ [FindingsView] Error en saveToCloud:', cloudErr);
      }

      // e. Registrar en cola transaccional local e historial de la terminal
      recordLocalTransaction({
        timestamp: new Date().toISOString(),
        branch_id: branchId,
        article_id: adjustModalItem.id,
        delta: delta,
        balance_after: realStock,
        transaction_type: 'AUDIT_ADJUST',
        reference: 'AUDITORIA_HALLAZGO',
        notes: adjustNotes || `Ajuste por resolución de saldo (${adjustModalItem.stock} -> ${realStock})`
      });

      // f. Actualizar el saldo dentro del dataset local de hallazgos
      if (data && data.items) {
        const updatedItems = data.items.map(it => {
          if (it.id === adjustModalItem.id) {
            return { ...it, stock: realStock };
          }
          return it;
        });
        setData({ ...data, items: updatedItems });
      }

      // g. Marcar como resuelto localmente
      setResolvedIds(prev => new Set(prev).add(adjustModalItem.id));
      setAdjustModalItem(null);
      setPhysicalCountInput('0');
      setAdjustNotes('');

      // Emitir notificación global por WebSockets para que otras pantallas recarguen estado
      broadcastCloudSyncNotify();
    } finally {
      setIsSavingAdjustment(false);
    }
  };

  // 2. Generar Traspaso Sugerido y sincronizar con todos los dispositivos
  const handleExecuteTransfer = async (item: FindingItem) => {
    if (!item.transferDetails) return;
    const { fromBranch, toBranch, transferQty } = item.transferDetails;
    const activeBranch = branches.find(b => b.id === activeBranchId) || branches[0];
    const branchId = userBranchScope || activeBranch?.id || 'b-1';

    // a. Descontar en origen y sumar en destino en useStore
    const storeState = useStore.getState();
    const art = storeState.articles.find(a => a.id.toUpperCase() === item.id.toUpperCase());
    if (art) {
      const originStock = (art.stock?.[fromBranch.toUpperCase()] || 0) - transferQty;
      const destStock = (art.stock?.[toBranch.toUpperCase()] || 0) + transferQty;
      const updatedArticles = storeState.articles.map(a => {
        if (a.id.toUpperCase() === item.id.toUpperCase()) {
          const newStock = { ...(a.stock || {}) };
          newStock[fromBranch.toUpperCase()] = originStock;
          newStock[toBranch.toUpperCase()] = destStock;
          return { ...a, stock: newStock, lastRevision: new Date().toISOString().slice(0, 10) };
        }
        return a;
      });
      useStore.getState().setArticles(updatedArticles);
    }

    // b. Registrar en base de datos / cloud e historial local
    try {
      await syncBatchTransactions([
        {
          branch_id: branchId,
          article_id: item.id,
          delta: -transferQty,
          balance_after: (art?.stock?.[fromBranch.toUpperCase()] || 0) - transferQty,
          transaction_type: 'TRANSFER',
          reference: `TRASPASO-${fromBranch}->${toBranch}`,
          notes: `Salida por traspaso hacia ${toBranch} (${transferQty} u)`
        },
        {
          branch_id: branchId,
          article_id: item.id,
          delta: transferQty,
          balance_after: (art?.stock?.[toBranch.toUpperCase()] || 0) + transferQty,
          transaction_type: 'TRANSFER',
          reference: `TRASPASO-${fromBranch}->${toBranch}`,
          notes: `Entrada por traspaso desde ${fromBranch} (${transferQty} u)`
        }
      ]);
    } catch (dbErr) {
      console.warn('⚡ [FindingsView] Error registrando traspaso:', dbErr);
    }

    // c. Sincronizar con la nube y notificar a los demás dispositivos por WebSockets
    try {
      await useStore.getState().saveToCloud();
      broadcastCloudSyncNotify();
    } catch (saveErr) {
      console.warn('⚡ [FindingsView] Error en saveToCloud durante traspaso:', saveErr);
    }

    setResolvedIds(prev => new Set(prev).add(item.id));
    alert(`✔ Se generó y sincronizó en tiempo real la orden de traspaso:\n${transferQty} unidades de "${item.id}" de ${fromBranch} hacia ${toBranch}.`);
  };

  // 3. Agregar a Orden de Compra (Reorden)
  const handleAddToCartOrder = (item: FindingItem) => {
    const orderQty = Math.max(1, Math.ceil(item.minStock - item.stock));
    addToCart({
      id: item.id,
      provider: item.providerId,
      description: item.description,
      quantityToOrder: orderQty,
      unitCost: 100, // Costo base o actualizable
      reorderPoint: item.minStock,
      currentStock: item.stock
    });

    setResolvedIds(prev => new Set(prev).add(item.id));
    alert(`✔ Se agregó ${orderQty} u de "${item.id}" al carrito de compras para el proveedor ${item.providerName}.`);
  };

  // 4. Marcar como Atendido / Descartar
  const handleMarkResolved = (id: string) => {
    setResolvedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // 5. Exportar a Excel
  const handleExportExcel = () => {
    if (filteredItems.length === 0) {
      alert('No hay registros para exportar.');
      return;
    }

    const rows = filteredItems.map(item => ({
      'Clave (SKU)': item.id,
      'Descripción': item.description,
      'Tipo de Hallazgo': item.type,
      'Urgencia': item.urgency,
      'Proveedor': item.providerName,
      'Encargado': item.manager,
      'Existencia Actual': item.stock,
      'Mínimo Sugerido': item.minStock,
      'Máximo Sugerido': item.maxStock,
      'Demanda Diaria': item.dailyDemand,
      'Acción Sugerida': item.suggestedAction,
      'Detalle Traspaso': item.transferDetails 
        ? `${item.transferDetails.fromBranch} -> ${item.transferDetails.toBranch} (${item.transferDetails.transferQty} u)`
        : 'N/A',
      'Atendido': resolvedIds.has(item.id) ? 'SÍ' : 'NO'
    }));

    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Hallazgos_Almacen');
    XLSX.writeFile(wb, `Hallazgos_Inventario_Edison_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  return (
    <div className="flex flex-col h-full w-full bg-slate-100 overflow-hidden text-slate-800">
      
      {/* Top Header */}
      <div className="bg-white border-b border-slate-200 px-3 md:px-6 py-2.5 md:py-4 flex flex-col md:flex-row md:items-center justify-between gap-3 md:gap-4 flex-shrink-0">
        <div className="flex items-center justify-between md:justify-start gap-2.5 md:gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 md:w-10 md:h-10 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center border border-rose-200 shadow-sm flex-shrink-0">
              <ShieldAlert size={20} className="md:w-6 md:h-6" />
            </div>
            <div>
              <div className="flex items-center gap-1.5 md:gap-2">
                <h1 className="text-base md:text-xl font-black text-slate-900 tracking-tight leading-tight">Centro de Hallazgos</h1>
                <span className="text-[10px] md:text-[11px] font-bold px-1.5 md:px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 border border-rose-200">
                  {data?.stats?.totalFindings.toLocaleString() || '...'} hallazgos
                </span>
              </div>
              <p className="text-[11px] md:text-xs text-slate-500 hidden sm:block">
                Diagnóstico cruzado de Kardex, existencias multisucursal y catálogo maestro
              </p>
            </div>
          </div>

          {/* Quick reload button on mobile */}
          <button 
            onClick={loadFindings}
            className="md:hidden p-2 border border-slate-200 hover:bg-slate-50 text-slate-600 rounded-lg transition-colors flex-shrink-0"
            title="Recargar datos"
          >
            <RefreshCw size={15} />
          </button>
        </div>

        {/* Action Buttons */}
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
          {onImportTheoreticalStock && (
            <label 
              className="flex-1 sm:flex-none flex items-center justify-center gap-1.5 px-3 py-2 bg-indigo-600 text-white rounded-xl text-xs font-bold hover:bg-indigo-700 transition-colors shadow-sm active:scale-95 whitespace-nowrap cursor-pointer"
              title="Cargar archivo Excel de existencias teóricas del sistema (ERP). No altera las existencias físicas en racks."
            >
              <FileSpreadsheet size={14} />
              <span>Cargar Existencias (Teórico)</span>
              <input 
                type="file" 
                accept=".xlsx, .xls, .csv" 
                className="hidden" 
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    onImportTheoreticalStock(file);
                    e.target.value = '';
                  }
                }} 
              />
            </label>
          )}
          <button 
            onClick={() => setShowKardexUploader(true)}
            className="flex-1 sm:flex-none flex items-center justify-center gap-1.5 px-3 py-2 bg-blue-600 text-white rounded-xl text-xs font-bold hover:bg-blue-700 transition-colors shadow-sm shadow-blue-500/20 active:scale-95 whitespace-nowrap cursor-pointer"
            title="Cargar movimientos diarios de Kardex para mover existencias día a día"
          >
            <CloudUpload size={14} />
            <span>Cargar Kardex</span>
          </button>
          <button 
            onClick={() => setShowInternalMovModal(true)}
            className="flex-1 sm:flex-none flex items-center justify-center gap-1.5 px-3 py-2 bg-amber-600 text-white rounded-xl text-xs font-bold hover:bg-amber-700 transition-colors shadow-sm shadow-amber-500/20 active:scale-95 whitespace-nowrap cursor-pointer"
            title="Conciliar salidas a taller o fabricación con el Kardex para cuadrar existencias sin duplicar"
          >
            <Factory size={14} />
            <span>Movimientos Internos (Taller/Fab.)</span>
          </button>
          <button 
            onClick={handleExportExcel}
            className="flex-1 sm:flex-none flex items-center justify-center gap-1.5 px-3 py-2 bg-slate-800 text-white rounded-xl text-xs font-bold hover:bg-slate-700 transition-colors shadow-sm active:scale-95 whitespace-nowrap"
          >
            <FileSpreadsheet size={14} />
            <span>Exportar</span>
          </button>
          <button 
            onClick={loadFindings}
            className="hidden md:flex p-2 border border-slate-200 hover:bg-slate-50 text-slate-600 rounded-xl transition-colors"
            title="Recargar datos"
          >
            <RefreshCw size={16} />
          </button>
        </div>
      </div>

      {/* Banner de Notificación tras Carga de Kardex */}
      {notificationBanner && (
        <div className="mx-3 md:mx-6 mt-2.5 p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-950 text-xs flex items-start justify-between gap-3 shadow-sm animate-in fade-in slide-in-from-top-2">
          <div className="flex items-start gap-2.5">
            <CheckCircle2 size={18} className="text-emerald-600 flex-shrink-0 mt-0.5" />
            <div>
              <p className="font-bold text-emerald-950">{notificationBanner.title}</p>
              <p className="text-emerald-800 text-[11px] mt-0.5">{notificationBanner.message}</p>
            </div>
          </div>
          <button 
            onClick={() => setNotificationBanner(null)}
            className="text-emerald-600 hover:text-emerald-900 p-1 rounded-lg hover:bg-emerald-100/60 transition-colors"
            title="Cerrar notificación"
          >
            <X size={15} />
          </button>
        </div>
      )}

      {/* KPI Cards: Carousel horizontal on mobile, Grid on desktop */}
      <div className="flex overflow-x-auto no-scrollbar gap-2 px-3 py-2 md:grid md:grid-cols-5 md:gap-3 md:px-6 md:pt-4 md:pb-2 flex-shrink-0">
        <div 
          onClick={() => { setActiveTab('NEGATIVE_BALANCE'); setPage(1); }}
          className={`min-w-[135px] max-w-[160px] md:min-w-0 md:max-w-none flex-shrink-0 p-2.5 md:p-3.5 rounded-xl md:rounded-2xl border transition-all cursor-pointer ${
            activeTab === 'NEGATIVE_BALANCE' 
              ? 'bg-rose-50 border-rose-300 ring-2 ring-rose-500/20' 
              : 'bg-white border-slate-200 hover:border-rose-200'
          }`}
        >
          <div className="flex items-center justify-between text-rose-600 mb-0.5 md:mb-1">
            <span className="text-[10px] md:text-[11px] font-bold uppercase tracking-wider truncate">Saldos Neg.</span>
            <TrendingDown size={14} className="md:w-4 md:h-4" />
          </div>
          <p className="text-xl md:text-2xl font-black text-rose-950">{data?.stats?.negativeBalanceCount.toLocaleString() || 0}</p>
          <p className="text-[9px] md:text-[10px] text-rose-700 mt-0.5 font-medium truncate">Auditoría física</p>
        </div>

        <div 
          onClick={() => { setActiveTab('REORDER'); setPage(1); }}
          className={`min-w-[135px] max-w-[160px] md:min-w-0 md:max-w-none flex-shrink-0 p-2.5 md:p-3.5 rounded-xl md:rounded-2xl border transition-all cursor-pointer ${
            activeTab === 'REORDER' 
              ? 'bg-amber-50 border-amber-300 ring-2 ring-amber-500/20' 
              : 'bg-white border-slate-200 hover:border-amber-200'
          }`}
        >
          <div className="flex items-center justify-between text-amber-600 mb-0.5 md:mb-1">
            <span className="text-[10px] md:text-[11px] font-bold uppercase tracking-wider truncate">Reorden</span>
            <ShoppingCart size={14} className="md:w-4 md:h-4" />
          </div>
          <p className="text-xl md:text-2xl font-black text-amber-950">{data?.stats?.reorderCount.toLocaleString() || 0}</p>
          <p className="text-[9px] md:text-[10px] text-amber-700 mt-0.5 font-medium truncate">&lt; Stock mín</p>
        </div>

        <div 
          onClick={() => { setActiveTab('TRANSFER_SUGGESTION'); setPage(1); }}
          className={`min-w-[135px] max-w-[160px] md:min-w-0 md:max-w-none flex-shrink-0 p-2.5 md:p-3.5 rounded-xl md:rounded-2xl border transition-all cursor-pointer ${
            activeTab === 'TRANSFER_SUGGESTION' 
              ? 'bg-blue-50 border-blue-300 ring-2 ring-blue-500/20' 
              : 'bg-white border-slate-200 hover:border-blue-200'
          }`}
        >
          <div className="flex items-center justify-between text-blue-600 mb-0.5 md:mb-1">
            <span className="text-[10px] md:text-[11px] font-bold uppercase tracking-wider truncate">Traspasos</span>
            <ArrowRightLeft size={14} className="md:w-4 md:h-4" />
          </div>
          <p className="text-xl md:text-2xl font-black text-blue-950">{data?.stats?.transferCount.toLocaleString() || 0}</p>
          <p className="text-[9px] md:text-[10px] text-blue-700 mt-0.5 font-medium truncate">Rebalanceo</p>
        </div>

        <div 
          onClick={() => { setActiveTab('OVERSTOCK'); setPage(1); }}
          className={`min-w-[135px] max-w-[160px] md:min-w-0 md:max-w-none flex-shrink-0 p-2.5 md:p-3.5 rounded-xl md:rounded-2xl border transition-all cursor-pointer ${
            activeTab === 'OVERSTOCK' 
              ? 'bg-purple-50 border-purple-300 ring-2 ring-purple-500/20' 
              : 'bg-white border-slate-200 hover:border-purple-200'
          }`}
        >
          <div className="flex items-center justify-between text-purple-600 mb-0.5 md:mb-1">
            <span className="text-[10px] md:text-[11px] font-bold uppercase tracking-wider truncate">Sobrestock</span>
            <TrendingUp size={14} className="md:w-4 md:h-4" />
          </div>
          <p className="text-xl md:text-2xl font-black text-purple-950">{data?.stats?.overstockCount.toLocaleString() || 0}</p>
          <p className="text-[9px] md:text-[10px] text-purple-700 mt-0.5 font-medium truncate">&gt; 365 días</p>
        </div>

        <div 
          onClick={() => { setActiveTab('SUPPLIERS'); setPage(1); }}
          className={`min-w-[135px] max-w-[160px] md:min-w-0 md:max-w-none flex-shrink-0 p-2.5 md:p-3.5 rounded-xl md:rounded-2xl border transition-all cursor-pointer ${
            activeTab === 'SUPPLIERS' 
              ? 'bg-slate-900 text-white border-slate-900 shadow-md' 
              : 'bg-white border-slate-200 hover:border-slate-300 text-slate-800'
          }`}
        >
          <div className="flex items-center justify-between mb-0.5 md:mb-1">
            <span className="text-[10px] md:text-[11px] font-bold uppercase tracking-wider truncate">Proveedores</span>
            <Building2 size={14} className="md:w-4 md:h-4" />
          </div>
          <p className="text-xl md:text-2xl font-black">{data?.stats?.suppliersInRiskCount || 0}</p>
          <p className={`text-[9px] md:text-[10px] mt-0.5 font-medium truncate ${activeTab === 'SUPPLIERS' ? 'text-slate-300' : 'text-slate-500'}`}>
            En riesgo
          </p>
        </div>
      </div>

      {/* Tab Filter Pill Bar */}
      <div className="px-3 md:px-6 py-2 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 flex-shrink-0">
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar p-1 bg-slate-200/60 rounded-xl flex-shrink-0">
          <button 
            onClick={() => { setActiveTab('ALL'); setPage(1); }}
            className={`px-2.5 py-1 md:px-3 md:py-1.5 rounded-lg text-xs font-bold transition-all whitespace-nowrap ${
              activeTab === 'ALL' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Todos ({data?.stats?.totalFindings.toLocaleString() || 0})
          </button>
          <button 
            onClick={() => { setActiveTab('NEGATIVE_BALANCE'); setPage(1); }}
            className={`px-2.5 py-1 md:px-3 md:py-1.5 rounded-lg text-xs font-bold transition-all whitespace-nowrap ${
              activeTab === 'NEGATIVE_BALANCE' ? 'bg-white text-rose-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Negativos ({data?.stats?.negativeBalanceCount.toLocaleString() || 0})
          </button>
          <button 
            onClick={() => { setActiveTab('REORDER'); setPage(1); }}
            className={`px-2.5 py-1 md:px-3 md:py-1.5 rounded-lg text-xs font-bold transition-all whitespace-nowrap ${
              activeTab === 'REORDER' ? 'bg-white text-amber-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Reorden ({data?.stats?.reorderCount.toLocaleString() || 0})
          </button>
          <button 
            onClick={() => { setActiveTab('TRANSFER_SUGGESTION'); setPage(1); }}
            className={`px-2.5 py-1 md:px-3 md:py-1.5 rounded-lg text-xs font-bold transition-all whitespace-nowrap ${
              activeTab === 'TRANSFER_SUGGESTION' ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Traspasos ({data?.stats?.transferCount.toLocaleString() || 0})
          </button>
          <button 
            onClick={() => { setActiveTab('OVERSTOCK'); setPage(1); }}
            className={`px-2.5 py-1 md:px-3 md:py-1.5 rounded-lg text-xs font-bold transition-all whitespace-nowrap ${
              activeTab === 'OVERSTOCK' ? 'bg-white text-purple-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Sobrestock ({data?.stats?.overstockCount.toLocaleString() || 0})
          </button>
          <button 
            onClick={() => { setActiveTab('SUPPLIERS'); setPage(1); }}
            className={`px-2.5 py-1 md:px-3 md:py-1.5 rounded-lg text-xs font-bold transition-all whitespace-nowrap ${
              activeTab === 'SUPPLIERS' ? 'bg-slate-900 text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Proveedores ({data?.suppliers?.length || 0})
          </button>
        </div>

        {/* Search & Dynamic Selectors */}
        {activeTab !== 'SUPPLIERS' && (
          <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
            <div className="relative flex-1 sm:w-56 md:w-64">
              <Search size={14} className="absolute left-2.5 top-2.5 text-slate-400" />
              <input 
                type="text" 
                value={searchQuery}
                onChange={(e) => { setSearchQuery(e.target.value); setPage(1); }}
                placeholder="Buscar clave, descripción..."
                className="w-full pl-8 pr-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs font-medium text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <select 
              value={urgencyFilter}
              onChange={(e: any) => { setUrgencyFilter(e.target.value); setPage(1); }}
              className="bg-white border border-slate-300 rounded-xl px-2 py-1.5 text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="ALL">Urgencia: Todas</option>
              <option value="CRITICAL">🔴 Crítica</option>
              <option value="HIGH">🟠 Alta</option>
              <option value="MEDIUM">🟡 Media</option>
              <option value="LOW">🟢 Baja</option>
            </select>

            <select 
              value={managerFilter}
              onChange={(e) => { setManagerFilter(e.target.value); setPage(1); }}
              className="bg-white border border-slate-300 rounded-xl px-2 py-1.5 text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="ALL">Encargado: Todos</option>
              {availableManagers.map(m => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Main Content Area: Touch-pan-y, overscroll-contain, and pb-28 on mobile */}
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain touch-pan-y px-3 md:px-6 pb-28 md:pb-6">
        {isLoading ? (
          <div className="flex flex-col items-center justify-center h-64 gap-3 text-slate-500">
            <Loader2 size={32} className="animate-spin text-blue-600" />
            <span className="text-xs font-semibold">Cargando diagnóstico y hallazgos consolidados...</span>
          </div>
        ) : activeTab === 'SUPPLIERS' ? (
          <div>
            {/* Mobile Supplier Cards */}
            <div className="block md:hidden space-y-2.5">
              {data?.suppliers.map((s, idx) => (
                <div key={idx} className="bg-white rounded-xl border border-slate-200 p-3 shadow-xs">
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span className="font-mono font-bold text-xs text-blue-700">{s.providerId}</span>
                    <span className={`px-2 py-0.5 rounded-full font-bold text-[10px] ${
                      s.riskLevel === 'CRITICAL' ? 'bg-rose-100 text-rose-800 border border-rose-300' :
                      s.riskLevel === 'HIGH' ? 'bg-amber-100 text-amber-800 border border-amber-300' :
                      s.riskLevel === 'MEDIUM' ? 'bg-yellow-100 text-yellow-800 border border-yellow-300' :
                      'bg-emerald-100 text-emerald-800'
                    }`}>
                      {s.riskLevel}
                    </span>
                  </div>
                  <div className="font-bold text-xs text-slate-900">{s.name}</div>
                  <div className="text-[11px] text-slate-400 mb-2 truncate">{s.legalName}</div>

                  <div className="grid grid-cols-3 gap-2 bg-slate-50 p-2 rounded-lg text-center mb-2.5">
                    <div>
                      <span className="text-[9px] uppercase font-bold text-slate-400 block">En Riesgo</span>
                      <span className="text-xs font-bold text-slate-800">{s.skusInRisk}</span>
                    </div>
                    <div>
                      <span className="text-[9px] uppercase font-bold text-slate-400 block">Negativos</span>
                      <span className="text-xs font-bold text-rose-600">{s.negativeSkus}</span>
                    </div>
                    <div>
                      <span className="text-[9px] uppercase font-bold text-slate-400 block">Entrega</span>
                      <span className="text-xs font-bold text-slate-700">{s.leadTimeDays}d</span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-1">
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600">
                      <User size={12} />
                      {s.manager}
                    </span>
                    <button 
                      onClick={() => {
                        setSearchQuery(s.providerId);
                        setActiveTab('ALL');
                      }}
                      className="px-3 py-1.5 bg-slate-900 text-white rounded-lg text-xs font-bold"
                    >
                      Ver Artículos
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop Supplier Table */}
            <div className="hidden md:block bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200 uppercase tracking-wider">
                  <tr>
                    <th className="py-3 px-4">Proveedor</th>
                    <th className="py-3 px-4">Marca / Razón Social</th>
                    <th className="py-3 px-4">Encargado</th>
                    <th className="py-3 px-4 text-center">Nivel de Riesgo</th>
                    <th className="py-3 px-4 text-right">SKUs en Riesgo</th>
                    <th className="py-3 px-4 text-right">Saldos Negativos</th>
                    <th className="py-3 px-4 text-right">Saldo Actual</th>
                    <th className="py-3 px-4 text-right">Tiempo de Entrega</th>
                    <th className="py-3 px-4 text-center">Acción</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium">
                  {data?.suppliers.map((s, idx) => (
                    <tr key={idx} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3 px-4 font-mono font-bold text-blue-700">{s.providerId}</td>
                      <td className="py-3 px-4">
                        <div className="font-bold text-slate-900">{s.name}</div>
                        <div className="text-[11px] text-slate-400 font-normal">{s.legalName}</div>
                      </td>
                      <td className="py-3 px-4">
                        <span className="inline-flex items-center gap-1 font-bold text-[11px] px-2 py-0.5 rounded-md bg-slate-100 text-slate-700">
                          <User size={12} />
                          {s.manager}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-center">
                        <span className={`inline-block px-2.5 py-0.5 rounded-full font-bold text-[10px] ${
                          s.riskLevel === 'CRITICAL' ? 'bg-rose-100 text-rose-800 border border-rose-300' :
                          s.riskLevel === 'HIGH' ? 'bg-amber-100 text-amber-800 border border-amber-300' :
                          s.riskLevel === 'MEDIUM' ? 'bg-yellow-100 text-yellow-800 border border-yellow-300' :
                          'bg-emerald-100 text-emerald-800'
                        }`}>
                          {s.riskLevel}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right font-bold text-slate-800">{s.skusInRisk}</td>
                      <td className="py-3 px-4 text-right font-bold text-rose-600">{s.negativeSkus}</td>
                      <td className={`py-3 px-4 text-right font-bold ${s.currentBalance < 0 ? 'text-rose-600' : 'text-slate-700'}`}>
                        {Math.round(s.currentBalance).toLocaleString()}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-slate-600">{s.leadTimeDays} días</td>
                      <td className="py-3 px-4 text-center">
                        <button 
                          onClick={() => {
                            setSearchQuery(s.providerId);
                            setActiveTab('ALL');
                          }}
                          className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-lg text-[11px] transition-colors"
                        >
                          Ver Artículos
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <div>
            {/* ======================================================== */}
            {/* VISTA MÓVIL: TARJETAS VERTICALES FLUIDAS (md:hidden)     */}
            {/* Elimina horizontal scroll traps y permite touch vertical */}
            {/* ======================================================== */}
            <div className="block md:hidden space-y-2.5">
              {paginatedItems.map((item) => {
                const isResolved = resolvedIds.has(item.id);
                return (
                  <div 
                    key={item.id}
                    className={`p-3 rounded-2xl border transition-all bg-white shadow-xs ${
                      isResolved 
                        ? 'opacity-60 bg-emerald-50/40 border-emerald-300' 
                        : 'border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    {/* Header: Checkbox + SKU + Tipo Badge */}
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <div className="flex items-center gap-2">
                        <button 
                          onClick={() => handleMarkResolved(item.id)}
                          className={`w-6 h-6 rounded-lg border flex items-center justify-center transition-all ${
                            isResolved 
                              ? 'bg-emerald-500 text-white border-emerald-600' 
                              : 'border-slate-300 text-transparent hover:border-slate-400'
                          }`}
                          title={isResolved ? 'Marcar como pendiente' : 'Marcar como atendido'}
                        >
                          <Check size={14} className={isResolved ? 'opacity-100' : 'opacity-0'} />
                        </button>
                        <span className="font-mono font-bold text-xs text-blue-700">{item.id}</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className={`px-2 py-0.5 rounded-full font-bold text-[10px] ${
                          item.type === 'NEGATIVE_BALANCE' ? 'bg-rose-100 text-rose-800 border border-rose-300' :
                          item.type === 'REORDER' ? 'bg-amber-100 text-amber-800 border border-amber-300' :
                          item.type === 'TRANSFER_SUGGESTION' ? 'bg-blue-100 text-blue-800 border border-blue-300' :
                          'bg-purple-100 text-purple-800 border border-purple-300'
                        }`}>
                          {item.type === 'NEGATIVE_BALANCE' ? 'Saldo Negativo' :
                           item.type === 'REORDER' ? 'Reorden' :
                           item.type === 'TRANSFER_SUGGESTION' ? 'Traspaso' : 'Sobrestock'}
                        </span>
                        <span className={`w-2 h-2 rounded-full ${
                          item.urgency === 'CRITICAL' ? 'bg-rose-500' :
                          item.urgency === 'HIGH' ? 'bg-amber-500' :
                          item.urgency === 'MEDIUM' ? 'bg-yellow-400' : 'bg-emerald-500'
                        }`} />
                      </div>
                    </div>

                    {/* Descripción */}
                    <p className="text-xs font-semibold text-slate-900 leading-snug break-words whitespace-normal mb-2">
                      {item.description || <span className="text-slate-400 italic">Sin descripción</span>}
                    </p>

                    {/* Fila de Datos: Existencia, Mínimo y Proveedor */}
                    <div className="grid grid-cols-2 gap-2 bg-slate-50 p-2.5 rounded-xl text-xs mb-2.5">
                      <div>
                        <span className="text-[9px] uppercase font-bold text-slate-400 block">Existencia / Mínimo</span>
                        <div className="font-mono font-bold mt-0.5 flex items-center gap-1">
                          <span className={item.stock < 0 ? 'text-rose-600 text-sm font-black' : item.stock === 0 ? 'text-slate-400 text-sm' : 'text-slate-900 text-sm'}>
                            {item.stock}
                          </span>
                          <span className="text-slate-400 font-normal text-[11px]">/ {item.minStock} mín</span>
                        </div>
                      </div>
                      <div>
                        <span className="text-[9px] uppercase font-bold text-slate-400 block">Proveedor • Encargado</span>
                        <div className="font-semibold text-slate-800 text-[11px] truncate mt-0.5" title={item.providerName}>
                          {item.providerName}
                        </div>
                        <div className="text-[10px] text-slate-500">{item.manager}</div>
                      </div>
                    </div>

                    {/* Traspaso Sugerido Si Aplica */}
                    {item.transferDetails && (
                      <div className="text-[11px] text-blue-700 bg-blue-50/80 p-2 rounded-xl mb-2.5 font-medium flex items-center gap-1.5 border border-blue-200/60">
                        <ArrowRightLeft size={13} className="flex-shrink-0" />
                        <span>Traspasar: <strong>{item.transferDetails.fromBranch}</strong> ({item.transferDetails.originStockBefore}) → <strong>{item.transferDetails.toBranch}</strong></span>
                      </div>
                    )}

                    {/* Botón de Acción Táctil Grande */}
                    <div>
                      {item.type === 'NEGATIVE_BALANCE' && (
                        <button 
                          onClick={() => {
                            setAdjustModalItem(item);
                            setPhysicalCountInput(String(Math.max(0, item.stock)));
                          }}
                          className="w-full py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold shadow-sm shadow-rose-500/20 active:scale-95 transition-all flex items-center justify-center gap-1.5"
                        >
                          <ClipboardCheck size={15} />
                          <span>Auditar Conteo Físico</span>
                        </button>
                      )}

                      {item.type === 'REORDER' && (
                        <button 
                          onClick={() => handleAddToCartOrder(item)}
                          className="w-full py-2 bg-amber-500 hover:bg-amber-600 text-slate-950 rounded-xl text-xs font-bold shadow-sm shadow-amber-500/20 active:scale-95 transition-all flex items-center justify-center gap-1.5"
                        >
                          <ShoppingCart size={15} />
                          <span>Pedir {Math.max(1, Math.ceil(item.minStock - item.stock))} unidades</span>
                        </button>
                      )}

                      {item.type === 'TRANSFER_SUGGESTION' && (
                        <button 
                          onClick={() => handleExecuteTransfer(item)}
                          className="w-full py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold shadow-sm shadow-blue-500/20 active:scale-95 transition-all flex items-center justify-center gap-1.5"
                        >
                          <ArrowRightLeft size={15} />
                          <span>Traspasar {item.transferDetails?.transferQty} unidades</span>
                        </button>
                      )}

                      {item.type === 'OVERSTOCK' && (
                        <button 
                          onClick={() => handleMarkResolved(item.id)}
                          className="w-full py-2 bg-purple-100 hover:bg-purple-200 text-purple-900 rounded-xl text-xs font-bold transition-all text-center"
                        >
                          Aplicar Promo / Liquidación
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* ======================================================== */}
            {/* VISTA ESCRITORIO: TABLA DENSA COMPLETA (hidden md:block) */}
            {/* ======================================================== */}
            <div className="hidden md:block bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200 uppercase tracking-wider">
                    <tr>
                      <th className="py-3 px-4">Estado</th>
                      <th className="py-3 px-4">Clave (SKU)</th>
                      <th className="py-3 px-4">Descripción del Artículo</th>
                      <th className="py-3 px-4">Proveedor / Encargado</th>
                      <th className="py-3 px-4 text-right">Existencia</th>
                      <th className="py-3 px-4 text-right">Mín / Máx</th>
                      <th className="py-3 px-4 text-center">Diagnóstico</th>
                      <th className="py-3 px-4 text-center">Acción Operativa</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-medium">
                    {paginatedItems.map((item, idx) => {
                      const isResolved = resolvedIds.has(item.id);
                      return (
                        <tr 
                          key={idx} 
                          className={`transition-colors ${
                            isResolved 
                              ? 'bg-emerald-50/50 opacity-60' 
                              : 'hover:bg-slate-50/80'
                          }`}
                        >
                          {/* Checkbox */}
                          <td className="py-3 px-4">
                            <button 
                              onClick={() => handleMarkResolved(item.id)}
                              className={`p-1 rounded-lg border transition-all ${
                                isResolved 
                                  ? 'bg-emerald-500 text-white border-emerald-600' 
                                  : 'border-slate-300 text-transparent hover:border-slate-400'
                              }`}
                              title={isResolved ? 'Marcar como pendiente' : 'Marcar como resuelto'}
                            >
                              <Check size={14} className={isResolved ? 'opacity-100' : 'opacity-0'} />
                            </button>
                          </td>

                          {/* Clave */}
                          <td className="py-3 px-4 font-mono font-bold text-blue-700 whitespace-nowrap">
                            {item.id}
                          </td>

                          {/* Descripción */}
                          <td className="py-3 px-4 max-w-xs md:max-w-md">
                            <div className="font-bold text-slate-900 truncate" title={item.description}>
                              {item.description || <span className="text-slate-400 italic">Sin descripción</span>}
                            </div>
                            {item.transferDetails && (
                              <div className="text-[11px] text-blue-600 font-semibold mt-0.5 flex items-center gap-1">
                                <ArrowRightLeft size={12} />
                                <span>Traspaso: <strong>{item.transferDetails.fromBranch}</strong> ({item.transferDetails.originStockBefore}) → <strong>{item.transferDetails.toBranch}</strong> ({item.transferDetails.destStockBefore})</span>
                              </div>
                            )}
                          </td>

                          {/* Proveedor y Encargado */}
                          <td className="py-3 px-4 whitespace-nowrap">
                            <div className="font-bold text-slate-800">{item.providerName}</div>
                            <div className="text-[11px] text-slate-500 flex items-center gap-1">
                              <User size={11} />
                              <span>{item.manager}</span>
                            </div>
                          </td>

                          {/* Existencia Actual */}
                          <td className={`py-3 px-4 text-right font-mono font-bold whitespace-nowrap ${
                            item.stock < 0 ? 'text-rose-600' : item.stock === 0 ? 'text-slate-400' : 'text-slate-900'
                          }`}>
                            {item.stock}
                          </td>

                          {/* Mín / Máx */}
                          <td className="py-3 px-4 text-right font-mono text-slate-600 whitespace-nowrap">
                            <span>{item.minStock}</span> / <span>{item.maxStock}</span>
                          </td>

                          {/* Tipo y Urgencia */}
                          <td className="py-3 px-4 text-center whitespace-nowrap">
                            <span className={`inline-block px-2.5 py-0.5 rounded-full font-bold text-[10px] ${
                              item.type === 'NEGATIVE_BALANCE' ? 'bg-rose-100 text-rose-800 border border-rose-300' :
                              item.type === 'REORDER' ? 'bg-amber-100 text-amber-800 border border-amber-300' :
                              item.type === 'TRANSFER_SUGGESTION' ? 'bg-blue-100 text-blue-800 border border-blue-300' :
                              'bg-purple-100 text-purple-800 border border-purple-300'
                            }`}>
                              {item.type === 'NEGATIVE_BALANCE' ? 'Saldo Negativo' :
                               item.type === 'REORDER' ? 'Reordenar' :
                               item.type === 'TRANSFER_SUGGESTION' ? 'Traspaso Sugerido' : 'Sobrestock'}
                            </span>
                          </td>

                          {/* Botón de Acción Operativa */}
                          <td className="py-3 px-4 text-center whitespace-nowrap">
                            {item.type === 'NEGATIVE_BALANCE' && (
                              <button 
                                onClick={() => {
                                  setAdjustModalItem(item);
                                  setPhysicalCountInput(String(Math.max(0, item.stock)));
                                }}
                                className="px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold shadow-sm shadow-rose-500/20 active:scale-95 transition-all flex items-center gap-1.5 mx-auto"
                              >
                                <ClipboardCheck size={14} />
                                <span>Auditar Conteo</span>
                              </button>
                            )}

                            {item.type === 'REORDER' && (
                              <button 
                                onClick={() => handleAddToCartOrder(item)}
                                className="px-3 py-1.5 bg-amber-500 hover:bg-amber-600 text-slate-950 rounded-xl text-xs font-bold shadow-sm shadow-amber-500/20 active:scale-95 transition-all flex items-center gap-1.5 mx-auto"
                              >
                                <ShoppingCart size={14} />
                                <span>Pedir {Math.max(1, Math.ceil(item.minStock - item.stock))} u</span>
                              </button>
                            )}

                            {item.type === 'TRANSFER_SUGGESTION' && (
                              <button 
                                onClick={() => handleExecuteTransfer(item)}
                                className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold shadow-sm shadow-blue-500/20 active:scale-95 transition-all flex items-center gap-1.5 mx-auto"
                              >
                                <ArrowRightLeft size={14} />
                                <span>Traspasar {item.transferDetails?.transferQty} u</span>
                              </button>
                            )}

                            {item.type === 'OVERSTOCK' && (
                              <button 
                                onClick={() => handleMarkResolved(item.id)}
                                className="px-3 py-1.5 bg-purple-100 hover:bg-purple-200 text-purple-900 rounded-xl text-xs font-bold transition-all mx-auto"
                              >
                                Aplicar Promo / Liquidar
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Paginación Adaptativa */}
            <div className="mt-3 md:mt-0 px-3 md:px-6 py-2.5 md:py-3 bg-white md:bg-slate-50 rounded-xl md:rounded-b-2xl md:rounded-t-none border border-slate-200 flex items-center justify-between text-xs text-slate-600 font-semibold shadow-xs">
              <div className="text-[11px] md:text-xs">
                Mostrando {((page - 1) * pageSize) + 1} - {Math.min(page * pageSize, filteredItems.length)} de {filteredItems.length.toLocaleString()}
              </div>
              <div className="flex items-center gap-1.5 md:gap-2">
                <button 
                  onClick={() => setPage(p => Math.max(1, p - 1))}
                  disabled={page === 1}
                  className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white disabled:opacity-40 hover:bg-slate-100 text-xs font-bold"
                >
                  Anterior
                </button>
                <span className="text-[11px] md:text-xs">Pág {page} / {totalPages}</span>
                <button 
                  onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                  disabled={page >= totalPages}
                  className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white disabled:opacity-40 hover:bg-slate-100 text-xs font-bold"
                >
                  Siguiente
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Modal para Tratar / Ajustar Conteo Físico */}
      {adjustModalItem && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-md rounded-2xl shadow-2xl p-5 md:p-6 border border-slate-200 animate-in fade-in zoom-in-95">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 mb-4">
              <div className="flex items-center gap-2 text-rose-600">
                <ClipboardCheck size={20} />
                <h3 className="font-bold text-slate-900 text-base">Auditoría y Corrección de Saldo</h3>
              </div>
              <button 
                onClick={() => setAdjustModalItem(null)}
                className="text-slate-400 hover:text-slate-600 text-lg leading-none"
              >
                ✕
              </button>
            </div>

            <div className="space-y-4 text-xs">
              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                <div className="font-mono font-bold text-blue-700 text-sm">{adjustModalItem.id}</div>
                <div className="font-semibold text-slate-800 mt-0.5">{adjustModalItem.description}</div>
                <div className="text-slate-500 mt-1">Proveedor: {adjustModalItem.providerName} • Encargado: {adjustModalItem.manager}</div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl">
                  <span className="text-[10px] font-bold text-rose-600 uppercase">Saldo Contable</span>
                  <p className="text-xl font-mono font-black text-rose-700 mt-0.5">{adjustModalItem.stock}</p>
                </div>
                <div>
                  <label className="text-[10px] font-bold text-slate-700 uppercase">Conteo Físico Real</label>
                  <input 
                    type="number" 
                    value={physicalCountInput}
                    onChange={(e) => setPhysicalCountInput(e.target.value)}
                    className="w-full mt-0.5 p-2.5 bg-white border-2 border-blue-500 rounded-xl font-mono font-bold text-lg text-slate-900 focus:outline-none"
                    placeholder="0"
                    autoFocus
                  />
                </div>
              </div>

              <div>
                <label className="text-[10px] font-bold text-slate-700 uppercase">Motivo / Observaciones del Ajuste</label>
                <textarea 
                  value={adjustNotes}
                  onChange={(e) => setAdjustNotes(e.target.value)}
                  placeholder="Ej. Conteo físico en gaveta RACK-02; se encontraron 10 piezas reales..."
                  className="w-full mt-1 p-2 bg-slate-50 border border-slate-300 rounded-xl text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  rows={2}
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button 
                  onClick={() => setAdjustModalItem(null)}
                  disabled={isSavingAdjustment}
                  className="px-4 py-2 font-semibold text-slate-600 hover:text-slate-800 disabled:opacity-50"
                >
                  Cancelar
                </button>
                <button 
                  onClick={handleConfirmAuditAdjustment}
                  disabled={isSavingAdjustment}
                  className="px-5 py-2.5 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-xl shadow-lg shadow-rose-500/20 active:scale-95 transition-all flex items-center gap-2 disabled:opacity-50"
                >
                  {isSavingAdjustment ? (
                    <>
                      <Loader2 size={15} className="animate-spin" />
                      <span>Sincronizando...</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 size={15} />
                      <span>Guardar y Sincronizar</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Carga de Kardex Excel */}
      <KardexUploaderModal 
        isOpen={showKardexUploader}
        onClose={() => setShowKardexUploader(false)}
        onImportComplete={(count, summary) => {
          setShowKardexUploader(false);
          loadFindings();
          if (summary) {
            setNotificationBanner({
              title: '✔ Carga y Calibración de Kardex Completada con Éxito',
              message: `Se importaron ${count.toLocaleString()} nuevos movimientos (${summary.fileMinDate} al ${summary.fileMaxDate}). Se omitieron ${summary.skippedCount.toLocaleString()} movimientos anteriores para evitar duplicados y se calibraron las existencias de ${summary.articlesUpdatedCount.toLocaleString()} artículos en todas las sucursales.`
            });
          }
        }}
      />

      {/* Modal de Conciliación de Movimientos Internos (Taller / Fabricación) */}
      <InternalMovementsReconciliationModal
        isOpen={showInternalMovModal}
        onClose={() => setShowInternalMovModal(false)}
        onReconciliationComplete={(count) => {
          loadFindings();
          setNotificationBanner({
            title: '✔ Conciliación de Movimientos Internos Aplicada',
            message: `Se cuadraron exitosamente ${count} salidas/entradas internas en el Kardex sin duplicar movimientos existentes.`
          });
        }}
      />

    </div>
  );
};
