import React, { useState, useMemo, useEffect } from 'react';
import { useStore } from '../store/useStore';
import { 
  buildOptimizedPickingRoute, 
  printPickingSheet, 
  type OptimizedPickingRoute, 
  type PickStop 
} from '../utils/pickingOptimizer';
import { downloadLabelsZpl } from '../utils/barcodeGenerator';
import { fetchAllArticleMetadataSummaries } from '../utils/articleMetadataDb';
import { 
  savePickingRoute, 
  fetchSavedPickingRoutes, 
  updatePickingRouteProgress, 
  deleteSavedPickingRoute, 
  type SavedPickingRoute,
  type SavedPickingRouteItem 
} from '../utils/pickingRoutesDb';
import { WarehouseMiniMap } from './WarehouseMiniMap';
import { 
  Route, MapPin, Printer, 
  Trash2, Plus, Minus, Package, X, Footprints, 
  TrendingDown, Check, Loader2, ArrowRight, Download, Layers,
  Sparkles, ChevronLeft, ChevronRight, CheckCircle2,
  List, Navigation, ChevronDown, ChevronUp,
  Cloud, CloudUpload, FolderOpen, Search, Smartphone,
  RefreshCw, Building2
} from 'lucide-react';
import { useModalClose } from '../hooks/useModalClose';

interface PickingRouteModalProps {
  isOpen: boolean;
  onClose: () => void;
}

/**
 * Componente visual miniatura que muestra la vista frontal del rack
 * y resalta con brillo pulsante la celda exacta de donde se debe tomar el artículo.
 */
const RackFrontalMiniature: React.FC<{
  rack: any;
  targetRow: number;
  targetCol: number;
  quantityToPick: number;
  cellBarcode: string;
}> = ({ rack, targetRow, targetCol, quantityToPick, cellBarcode }) => {
  const totalRows = rack?.rows || 4;
  const totalCols = rack?.cols || 4;

  return (
    <div className="flex flex-col h-full bg-slate-950 rounded-xl p-3 border border-slate-700/80 shadow-inner select-none">
      {/* Cabecera de la miniatura frontal */}
      <div className="flex items-center justify-between text-xs pb-2 border-b border-slate-800 text-slate-300">
        <span className="font-mono font-bold text-amber-400 flex items-center gap-1.5">
          <Layers size={13} className="text-amber-500" />
          Rack {rack?.name || 'Anaquel'}
        </span>
        <span className="text-[11px] font-mono text-emerald-400 font-bold bg-emerald-500/15 px-2 py-0.5 rounded border border-emerald-500/30 flex items-center gap-1">
          🎯 Nivel {targetRow + 1}, Col {targetCol + 1}
        </span>
      </div>

      {/* Matriz física de celdas del rack */}
      <div className="flex-1 flex flex-col justify-center items-center py-2 min-h-[170px]">
        <div 
          className="grid gap-1.5 w-full max-w-sm p-2 bg-slate-900/90 rounded-lg border border-slate-800 shadow-md"
          style={{
            gridTemplateRows: `repeat(${totalRows}, minmax(0, 1fr))`,
            gridTemplateColumns: `repeat(${totalCols}, minmax(0, 1fr))`,
          }}
        >
          {Array.from({ length: totalRows }).map((_, rIdx) =>
            Array.from({ length: totalCols }).map((_, cIdx) => {
              const isTarget = rIdx === targetRow && cIdx === targetCol;
              return (
                <div
                  key={`${rIdx}-${cIdx}`}
                  className={`aspect-4/3 rounded-md flex flex-col items-center justify-center text-[10px] font-mono font-bold transition-all relative ${
                    isTarget
                      ? 'bg-emerald-500/30 border-2 border-emerald-400 text-emerald-200 ring-4 ring-emerald-400/40 shadow-lg shadow-emerald-500/30 animate-pulse scale-105 z-10'
                      : 'bg-slate-800/60 border border-slate-700/60 text-slate-500 hover:border-slate-600'
                  }`}
                  title={`Fila ${rIdx + 1}, Columna ${cIdx + 1}${isTarget ? ` - TOMAR ${quantityToPick} pz` : ''}`}
                >
                  {isTarget ? (
                    <>
                      <span className="text-[8px] uppercase tracking-wider text-emerald-300 font-black leading-none">TOMAR</span>
                      <span className="text-xs sm:text-sm font-black text-white leading-tight">{quantityToPick} pz</span>
                    </>
                  ) : (
                    <span className="opacity-40 text-[9px]">F{rIdx + 1}C{cIdx + 1}</span>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Pie de la miniatura frontal con código de celda */}
      <div className="flex items-center justify-between text-[10px] text-slate-400 font-mono pt-1.5 border-t border-slate-800">
        <span className="truncate max-w-[65%]">Ubicación: <strong className="text-slate-200">{cellBarcode}</strong></span>
        <span>{totalRows} niveles × {totalCols} cols</span>
      </div>
    </div>
  );
};

export const PickingRouteModal: React.FC<PickingRouteModalProps> = ({ isOpen, onClose }) => {
  const { backdropProps, contentProps } = useModalClose({
    id: 'picking-route-modal',
    isOpen,
    onClose,
  });

  const branches = useStore(state => state.branches);
  const activeBranchId = useStore(state => state.activeBranchId);
  const setActiveBranch = useStore(state => state.setActiveBranch);
  const articles = useStore(state => state.articles);
  const adjustCellStockAtomic = useStore(state => state.adjustCellStockAtomic);
  const setActiveRack = useStore(state => state.setActiveRack);
  const openArticle360 = useStore(state => state.openArticle360);
  const currentUserRole = useStore(state => state.currentUserRole);
  const isVentas = currentUserRole === 'VENTAS';

  const currentBranch = useMemo(() => {
    return branches.find(b => b.id === activeBranchId) || branches[0];
  }, [branches, activeBranchId]);

  // Nombre / Folio general del pedido (para guardar y compartir entre PC y celular)
  const [orderName, setOrderName] = useState('PED-01');
  const [activeSavedRouteId, setActiveSavedRouteId] = useState<string | null>(null);
  const [activeSavedRoute, setActiveSavedRoute] = useState<SavedPickingRoute | null>(null);
  const [isSavingToCloud, setIsSavingToCloud] = useState(false);
  const [showSavedRoutesModal, setShowSavedRoutesModal] = useState(false);
  const [savedRoutes, setSavedRoutes] = useState<SavedPickingRoute[]>([]);
  const [isLoadingSavedRoutes, setIsLoadingSavedRoutes] = useState(false);
  const [savedRoutesSearch, setSavedRoutesSearch] = useState('');
  const [savedRoutesFilter, setSavedRoutesFilter] = useState<'ALL' | 'PENDING' | 'IN_PROGRESS' | 'COMPLETED'>('ALL');

  // Artículos que el usuario quiere recolectar (con Folio opcional para Wave Picking)
  const [requestedItems, setRequestedItems] = useState<{ articleId: string; quantity: number; orderId?: string }[]>([
    { articleId: '', quantity: 1, orderId: 'PED-01' }
  ]);
  const [skuSearchInput, setSkuSearchInput] = useState('');
  const [quickAddQty, setQuickAddQty] = useState(1);
  const [quickAddOrderId, setQuickAddOrderId] = useState('PED-01');
  const [calculatedRoute, setCalculatedRoute] = useState<OptimizedPickingRoute | null>(null);
  const [pickedStopIds, setPickedStopIds] = useState<Set<number>>(new Set());
  const [isConfirmingPick, setIsConfirmingPick] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Modo guiado vs Lista completa
  const [activeViewTab, setActiveViewTab] = useState<'GUIDED' | 'LIST'>('GUIDED');
  const [currentStopIndex, setCurrentStopIndex] = useState<number>(0);
  const [isInputFormCollapsed, setIsInputFormCollapsed] = useState<boolean>(false);
  const [articlePhotoMap, setArticlePhotoMap] = useState<Map<string, string>>(new Map());

  // Cargar lista de pedidos y rutas guardadas en la nube
  const loadSavedRoutesList = async () => {
    setIsLoadingSavedRoutes(true);
    try {
      const res = await fetchSavedPickingRoutes();
      if (res.success) {
        setSavedRoutes(res.data);
      }
    } catch (err) {
      console.error('[PickingRouteModal] Error fetching saved routes:', err);
    } finally {
      setIsLoadingSavedRoutes(false);
    }
  };

  // Cargar mapa de fotos de artículos y lista de rutas guardadas al abrir el modal
  useEffect(() => {
    if (!isOpen) return;
    loadSavedRoutesList();
    fetchAllArticleMetadataSummaries().then(metaMap => {
      const pMap = new Map<string, string>();
      metaMap.forEach((meta, sku) => {
        if (meta.images && meta.images.length > 0 && meta.images[0]?.url) {
          pMap.set(sku.trim().toUpperCase(), meta.images[0].url);
        }
      });
      setArticlePhotoMap(pMap);
    }).catch(err => {
      console.warn('[PickingRouteModal] Advertencia al cargar fotos:', err);
    });
  }, [isOpen]);

  const handleAddSkuRow = () => {
    setRequestedItems(prev => [...prev, { articleId: '', quantity: 1, orderId: quickAddOrderId || 'PED-01' }]);
  };

  const handleRemoveRow = (index: number) => {
    setRequestedItems(prev => prev.filter((_, i) => i !== index));
  };

  const handleUpdateItem = (index: number, articleId: string, quantity: number, orderId?: string) => {
    setRequestedItems(prev => {
      const copy = [...prev];
      copy[index] = {
        articleId: articleId.toUpperCase(),
        quantity: Math.max(1, quantity),
        orderId: orderId !== undefined ? orderId.toUpperCase() : copy[index].orderId,
      };
      return copy;
    });
  };

  const handleQuickAdd = (sku: string) => {
    if (!sku.trim()) return;
    const clean = sku.trim().toUpperCase();
    const orderTag = (quickAddOrderId || 'PED-01').trim().toUpperCase();
    setRequestedItems(prev => {
      const existing = prev.find(p => p.articleId === clean && (p.orderId || 'PED-01') === orderTag);
      if (existing) {
        return prev.map(p =>
          p.articleId === clean && (p.orderId || 'PED-01') === orderTag
            ? { ...p, quantity: p.quantity + quickAddQty }
            : p
        );
      }
      const filtered = prev.filter(p => p.articleId.length > 0);
      return [...filtered, { articleId: clean, quantity: quickAddQty, orderId: orderTag }];
    });
    setSkuSearchInput('');
    setQuickAddQty(1);
  };

  const handlePasteSkus = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const text = e.clipboardData.getData('text');
    if (!text) return;
    e.preventDefault();

    const rawLines = text.split(/[\r\n;]+/).map(s => s.trim()).filter(s => s.length > 0);
    const newItems: { articleId: string; quantity: number; orderId?: string }[] = [];

    for (const line of rawLines) {
      const parts = line.split(/[,\t\s]+/).map(p => p.trim().toUpperCase()).filter(Boolean);
      const sku = parts[0];
      const qty = parts.length > 1 && !isNaN(Number(parts[1])) ? Math.max(1, Number(parts[1])) : 1;
      const orderId = parts.length > 2 ? parts[2] : (quickAddOrderId || 'PED-01').toUpperCase();
      if (sku) {
        newItems.push({ articleId: sku, quantity: qty, orderId });
      }
    }

    if (newItems.length > 0) {
      setRequestedItems(newItems);
    }
  };

  const handleCalculateRoute = () => {
    if (!currentBranch) {
      alert('Por favor selecciona una sucursal activa primero.');
      return;
    }

    const cleanOrderName = (orderName.trim() || quickAddOrderId.trim() || 'PED-01').toUpperCase();

    const validItems = requestedItems
      .filter(i => i.articleId.trim().length > 0)
      .map(i => ({
        articleId: i.articleId.trim().toUpperCase(),
        quantityRequired: i.quantity,
        orderId: i.orderId?.trim().toUpperCase() || cleanOrderName,
      }));

    if (validItems.length === 0) {
      alert('Por favor ingresa al menos un artículo para recolectar.');
      return;
    }

    const route = buildOptimizedPickingRoute(currentBranch, validItems, articles);
    setCalculatedRoute(route);
    setPickedStopIds(new Set());
    setStatusMessage(null);
    setCurrentStopIndex(0);
    setActiveViewTab('GUIDED');
    setIsInputFormCollapsed(true);
  };

  // Guardar pedido y ruta calculada en la nube (PostgreSQL) para abrir en celular o PC
  const handleSaveToCloud = async (optionalRouteToSave?: OptimizedPickingRoute | null) => {
    if (!currentBranch) {
      alert('Por favor selecciona una sucursal activa primero.');
      return;
    }

    const cleanOrderName = (orderName.trim() || quickAddOrderId.trim() || 'PED-01').toUpperCase();

    const validItems: SavedPickingRouteItem[] = requestedItems
      .filter(i => i.articleId.trim().length > 0)
      .map(i => ({
        articleId: i.articleId.trim().toUpperCase(),
        quantity: i.quantity,
        orderId: i.orderId?.trim().toUpperCase() || cleanOrderName,
      }));

    if (validItems.length === 0) {
      alert('Por favor ingresa al menos un artículo para guardar el pedido.');
      return;
    }

    let route = optionalRouteToSave !== undefined ? optionalRouteToSave : calculatedRoute;
    if (!route) {
      const validForCalc = validItems.map(i => ({
        articleId: i.articleId,
        quantityRequired: i.quantity,
        orderId: i.orderId,
      }));
      route = buildOptimizedPickingRoute(currentBranch, validForCalc, articles);
      setCalculatedRoute(route);
    }

    setIsSavingToCloud(true);
    setStatusMessage(null);

    const isComplete = route && route.stops.length > 0 && pickedStopIds.size === route.stops.length;
    const hasProgress = pickedStopIds.size > 0;

    const res = await savePickingRoute({
      id: activeSavedRouteId || undefined,
      order_name: cleanOrderName,
      branch_id: currentBranch.id,
      branch_name: currentBranch.name,
      items: validItems,
      calculated_route: route,
      picked_stop_ids: Array.from(pickedStopIds),
      status: isComplete ? 'COMPLETED' : hasProgress ? 'IN_PROGRESS' : 'PENDING',
    });

    setIsSavingToCloud(false);

    if (res.success && res.data) {
      setActiveSavedRouteId(res.data.id);
      setActiveSavedRoute(res.data);
      setOrderName(res.data.order_name);
      setQuickAddOrderId(res.data.order_name);
      setStatusMessage({
        type: 'success',
        text: `☁ Pedido "${res.data.order_name}" guardado exitosamente en la nube. ¡Ya puedes abrirlo en el celular o buscarlo por nombre!`,
      });
      loadSavedRoutesList();
    } else {
      setStatusMessage({
        type: 'error',
        text: `Error al guardar en la nube: ${res.error || 'Error desconocido'}`,
      });
    }
  };

  // Calcular y guardar inmediatamente en la nube con un solo clic
  const handleCalculateAndSaveRoute = async () => {
    if (!currentBranch) {
      alert('Por favor selecciona una sucursal activa primero.');
      return;
    }

    const cleanOrderName = (orderName.trim() || quickAddOrderId.trim() || 'PED-01').toUpperCase();

    const validItems = requestedItems
      .filter(i => i.articleId.trim().length > 0)
      .map(i => ({
        articleId: i.articleId.trim().toUpperCase(),
        quantityRequired: i.quantity,
        orderId: i.orderId?.trim().toUpperCase() || cleanOrderName,
      }));

    if (validItems.length === 0) {
      alert('Por favor ingresa al menos un artículo para recolectar.');
      return;
    }

    const route = buildOptimizedPickingRoute(currentBranch, validItems, articles);
    setCalculatedRoute(route);
    setPickedStopIds(new Set());
    setCurrentStopIndex(0);
    setActiveViewTab('GUIDED');
    setIsInputFormCollapsed(true);

    await handleSaveToCloud(route);
  };

  // Cargar una ruta guardada previamente para continuar la guía
  const handleLoadSavedRoute = (route: SavedPickingRoute, autoGuide: boolean = true) => {
    // Si la ruta pertenece a otra sucursal, cambiarla automáticamente
    if (route.branch_id && route.branch_id !== activeBranchId) {
      setActiveBranch(route.branch_id);
    }

    setActiveSavedRouteId(route.id);
    setActiveSavedRoute(route);
    setOrderName(route.order_name);
    setQuickAddOrderId(route.order_name);

    // Cargar artículos en requestedItems
    if (route.items && route.items.length > 0) {
      setRequestedItems(route.items.map(it => ({
        articleId: it.articleId,
        quantity: it.quantity,
        orderId: it.orderId || route.order_name,
      })));
    }

    // Cargar paradas recolectadas
    const pickedSet = new Set<number>(route.picked_stop_ids || []);
    setPickedStopIds(pickedSet);

    // Cargar o recalcular ruta
    let routeData = route.calculated_route;
    const branchForRoute = branches.find(b => b.id === route.branch_id) || currentBranch;
    if (!routeData && branchForRoute && route.items && route.items.length > 0) {
      const validForCalc = route.items.map(i => ({
        articleId: i.articleId,
        quantityRequired: i.quantity,
        orderId: i.orderId || route.order_name,
      }));
      routeData = buildOptimizedPickingRoute(branchForRoute, validForCalc, articles);
    }

    setCalculatedRoute(routeData || null);

    // Encontrar primer paso no recolectado para no empezar desde cero
    if (routeData && routeData.stops.length > 0) {
      const firstUnpicked = routeData.stops.findIndex(st => !pickedSet.has(st.stopNumber));
      setCurrentStopIndex(firstUnpicked >= 0 ? firstUnpicked : 0);
    } else {
      setCurrentStopIndex(0);
    }

    if (autoGuide) {
      setActiveViewTab('GUIDED');
      setIsInputFormCollapsed(true);
    }

    setShowSavedRoutesModal(false);
    setStatusMessage({
      type: 'success',
      text: `✔ Pedido "${route.order_name}" cargado desde la nube (${pickedSet.size}/${routeData?.stops?.length || 0} paradas completadas).`,
    });
  };

  // Eliminar pedido guardado
  const handleDeleteSavedRoute = async (id: string, name: string) => {
    if (!confirm(`¿Estás seguro de eliminar el pedido guardado "${name}" de la nube?`)) {
      return;
    }
    const res = await deleteSavedPickingRoute(id);
    if (res.success) {
      setSavedRoutes(prev => prev.filter(r => r.id !== id));
      if (activeSavedRouteId === id) {
        setActiveSavedRouteId(null);
        setActiveSavedRoute(null);
      }
    } else {
      alert(`Error al eliminar: ${res.error || 'Desconocido'}`);
    }
  };

  // Iniciar nuevo pedido en blanco
  const handleNewOrder = () => {
    setActiveSavedRouteId(null);
    setActiveSavedRoute(null);
    setOrderName('PED-01');
    setQuickAddOrderId('PED-01');
    setRequestedItems([{ articleId: '', quantity: 1, orderId: 'PED-01' }]);
    setCalculatedRoute(null);
    setPickedStopIds(new Set());
    setCurrentStopIndex(0);
    setIsInputFormCollapsed(false);
    setStatusMessage(null);
  };

  const handleToggleStopPicked = (stopNumber: number) => {
    setPickedStopIds(prev => {
      const next = new Set(prev);
      if (next.has(stopNumber)) {
        next.delete(stopNumber);
      } else {
        next.add(stopNumber);
      }

      // Si hay una ruta sincronizada con la nube, actualizar en segundo plano
      if (activeSavedRouteId && calculatedRoute) {
        const isComplete = next.size === calculatedRoute.stops.length && calculatedRoute.stops.length > 0;
        updatePickingRouteProgress(
          activeSavedRouteId,
          Array.from(next),
          isComplete ? 'COMPLETED' : next.size > 0 ? 'IN_PROGRESS' : 'PENDING'
        );
      }

      return next;
    });
  };

  // Confirmar artículo tomado y avanzar automáticamente a la siguiente parada
  const handleConfirmCurrentStopAndNext = () => {
    if (!calculatedRoute || calculatedRoute.stops.length === 0) return;
    const currentStop = calculatedRoute.stops[currentStopIndex];
    if (!currentStop) return;

    // Marcar parada actual como recolectada
    setPickedStopIds(prev => {
      const next = new Set(prev).add(currentStop.stopNumber);

      // Sincronizar progreso a la nube inmediatamente
      if (activeSavedRouteId) {
        const isComplete = next.size === calculatedRoute.stops.length;
        updatePickingRouteProgress(
          activeSavedRouteId,
          Array.from(next),
          isComplete ? 'COMPLETED' : 'IN_PROGRESS'
        );
      }

      return next;
    });

    // Si no es la última parada, avanzar a la siguiente
    if (currentStopIndex < calculatedRoute.stops.length - 1) {
      setCurrentStopIndex(prev => prev + 1);
    }
  };

  // Rutas guardadas filtradas por término de búsqueda y estado
  const filteredSavedRoutes = useMemo(() => {
    return savedRoutes.filter(route => {
      if (savedRoutesFilter !== 'ALL' && route.status !== savedRoutesFilter) {
        return false;
      }
      if (savedRoutesSearch.trim()) {
        const q = savedRoutesSearch.toLowerCase().trim();
        const matchName = route.order_name?.toLowerCase().includes(q);
        const matchBranch = route.branch_name?.toLowerCase().includes(q);
        const matchCreatedBy = route.created_by?.toLowerCase().includes(q);
        const matchNotes = route.notes?.toLowerCase().includes(q);
        const matchItems = route.items?.some(it => it.articleId?.toLowerCase().includes(q));
        if (!matchName && !matchBranch && !matchCreatedBy && !matchNotes && !matchItems) {
          return false;
        }
      }
      return true;
    });
  }, [savedRoutes, savedRoutesFilter, savedRoutesSearch]);

  // Descontar inventario de las celdas recolectadas de forma atómica
  const handleConfirmSelectedPicks = async () => {
    if (!calculatedRoute || pickedStopIds.size === 0) return;

    if (!confirm(`¿Confirmar recolección de los ${pickedStopIds.size} pasos marcados y descontar stock de celdas?`)) {
      return;
    }

    setIsConfirmingPick(true);
    setStatusMessage(null);

    let successCount = 0;
    let failCount = 0;

    for (const stop of calculatedRoute.stops) {
      if (!pickedStopIds.has(stop.stopNumber)) continue;

      const res = await adjustCellStockAtomic(
        stop.cellId,
        stop.articleId,
        -stop.quantityToPick,
        'SCAN_PICK',
        `Ruta de Picking (#${stop.stopNumber}) - ${currentBranch.name}`
      );

      if (res.success) {
        successCount++;
      } else {
        failCount++;
      }
    }

    setIsConfirmingPick(false);
    if (failCount === 0) {
      setStatusMessage({ 
        type: 'success', 
        text: `✔ Se completó la recolección de ${successCount} artículos y se actualizó el stock atómicamente.` 
      });
    } else {
      setStatusMessage({ 
        type: 'error', 
        text: `⚠ Recolectados: ${successCount}. Fallos al descontar: ${failCount}.` 
      });
    }
  };

  // Obtener contexto de plano y rack de cualquier parada para renderizar miniaturas
  const getStopContext = (stop: PickStop | undefined) => {
    if (!currentBranch || !stop) return { room: null, rack: null };

    let foundRoom = null;
    let foundRack = null;

    if (currentBranch.rooms) {
      for (const room of currentBranch.rooms) {
        const r = room.racks?.find(rk => rk.id === stop.rackId);
        if (r) {
          foundRoom = room;
          foundRack = r;
          break;
        }
        if (room.areas) {
          for (const area of room.areas) {
            const ar = area.racks?.find(rk => rk.id === stop.rackId);
            if (ar) {
              foundRoom = room;
              foundRack = ar;
              break;
            }
          }
        }
        if (foundRack) break;
      }
    }

    return { room: foundRoom, rack: foundRack };
  };

  // Artículos sugeridos en el buscador rápido
  const suggestedArticles = useMemo(() => {
    if (!skuSearchInput || skuSearchInput.length < 2) return [];
    const q = skuSearchInput.toLowerCase();
    return articles
      .filter(a => a.id.toLowerCase().includes(q) || (a.description && a.description.toLowerCase().includes(q)))
      .slice(0, 5);
  }, [skuSearchInput, articles]);

  if (!isOpen) return null;

  // Parada activa en el modo guiado
  const currentGuidedStop: PickStop | undefined = calculatedRoute?.stops?.[currentStopIndex];
  const { room: currentRoom, rack: currentRack } = getStopContext(currentGuidedStop);
  const isCurrentStopPicked = currentGuidedStop ? pickedStopIds.has(currentGuidedStop.stopNumber) : false;
  const isRouteFinished = calculatedRoute ? pickedStopIds.size === calculatedRoute.stops.length && calculatedRoute.stops.length > 0 : false;

  return (
    <div 
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 backdrop-blur-sm p-2 sm:p-4 overflow-y-auto"
      {...backdropProps}
    >
      <div 
        className="bg-slate-900 border border-slate-800 text-white rounded-2xl shadow-2xl max-w-5xl w-full flex flex-col max-h-[92vh] overflow-hidden animate-in fade-in zoom-in-95 duration-200"
        {...contentProps}
      >
        
        {/* Header Principal */}
        <div className="flex items-center justify-between px-4 sm:px-6 py-3.5 bg-slate-950 border-b border-slate-800">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-indigo-600/30 text-indigo-400 rounded-xl">
              <Route size={22} />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-black tracking-tight flex items-center gap-2">
                Ruta de Picking & Surtido
                <span className="text-[10px] bg-indigo-500/20 text-indigo-300 px-2 py-0.5 rounded-full border border-indigo-500/30 font-mono font-bold">
                  TSP 2-OPT + MAPA VISUAL
                </span>
              </h2>
              <p className="text-xs text-slate-400">
                Guía de recolección paso a paso con mini-mapa 2D y vista frontal en <strong>{currentBranch?.name || 'Bodega'}</strong>
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button 
              type="button"
              onClick={() => {
                loadSavedRoutesList();
                setShowSavedRoutesModal(true);
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-indigo-600/30 hover:bg-indigo-600/50 text-indigo-300 hover:text-white border border-indigo-500/40 rounded-xl text-xs font-bold transition-all cursor-pointer shadow-sm active:scale-95"
              title="Ver pedidos guardados en la nube para guiar en celular o PC"
            >
              <FolderOpen size={15} />
              <span className="hidden sm:inline">Pedidos Guardados</span>
              <span className="sm:hidden">Guardados</span>
              {savedRoutes.length > 0 && (
                <span className="bg-indigo-500 text-white text-[10px] font-black px-1.5 py-0.2 rounded-full">
                  {savedRoutes.length}
                </span>
              )}
            </button>
            <button 
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
              title="Cerrar ventana"
            >
              <X size={20} />
            </button>
          </div>
        </div>

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4">

          {/* Banner de Sincronización en la Nube (Cuando hay un pedido activo) */}
          {activeSavedRouteId && (
            <div className="bg-gradient-to-r from-blue-950/90 via-indigo-950/80 to-slate-900 border border-indigo-500/40 rounded-2xl p-3 sm:p-4 flex flex-wrap items-center justify-between gap-3 text-xs shadow-xl animate-in fade-in duration-200">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-indigo-500/20 border border-indigo-500/40 flex items-center justify-center text-indigo-300 shrink-0">
                  <Smartphone size={20} />
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono font-black text-sm sm:text-base text-white tracking-wide">
                      {orderName}
                    </span>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                      calculatedRoute && pickedStopIds.size === calculatedRoute.stops.length && calculatedRoute.stops.length > 0
                        ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                        : pickedStopIds.size > 0
                        ? 'bg-blue-500/20 text-blue-300 border-blue-500/40'
                        : 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                    }`}>
                      {calculatedRoute && pickedStopIds.size === calculatedRoute.stops.length && calculatedRoute.stops.length > 0
                        ? '✔ COMPLETADO'
                        : pickedStopIds.size > 0
                        ? `⚡ EN PROCESO (${pickedStopIds.size}/${calculatedRoute?.stops?.length || 0})`
                        : '⏳ PENDIENTE'}
                    </span>
                    <span className="text-slate-400 font-mono text-[11px] flex items-center gap-1 bg-slate-900 px-2 py-0.5 rounded border border-slate-800">
                      <Building2 size={11} className="text-slate-500" />
                      {currentBranch?.name}
                    </span>
                  </div>
                  <p className="text-[11px] text-indigo-300/80 mt-0.5">
                    Sincronizado en la nube: cualquier paso marcado aquí o en tu celular se actualiza en tiempo real{activeSavedRoute?.created_by ? ` (por ${activeSavedRoute.created_by})` : ''}.
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleSaveToCloud()}
                  disabled={isSavingToCloud}
                  className="bg-indigo-600 hover:bg-indigo-500 text-white px-3 py-1.5 rounded-xl font-bold text-xs flex items-center gap-1.5 transition-all shadow-md cursor-pointer disabled:opacity-50"
                  title="Guardar cambios de artículos o recorrido en la nube"
                >
                  {isSavingToCloud ? <Loader2 size={13} className="animate-spin" /> : <CloudUpload size={13} />}
                  <span>Actualizar Nube</span>
                </button>
                <button
                  type="button"
                  onClick={handleNewOrder}
                  className="bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white px-2.5 py-1.5 rounded-xl font-bold text-xs flex items-center gap-1 transition-all cursor-pointer border border-slate-700"
                  title="Desvincular e iniciar un nuevo pedido en blanco"
                >
                  <span>Nuevo Pedido</span>
                </button>
              </div>
            </div>
          )}

          {/* Formulario de Carga de Artículos (Plegable para no estorbar en el modo guiado) */}
          <div className="bg-slate-800/60 border border-slate-700/60 rounded-xl overflow-hidden transition-all">
            <div 
              className="flex items-center justify-between p-3.5 bg-slate-800/90 cursor-pointer select-none"
              onClick={() => setIsInputFormCollapsed(prev => !prev)}
            >
              <div className="flex items-center gap-2 text-xs font-bold text-slate-200 uppercase tracking-wider">
                <Package size={15} className="text-blue-400" />
                <span>Lista de Artículos a Recolectar ({requestedItems.filter(i => i.articleId.length > 0).length})</span>
                {calculatedRoute && (
                  <span className="text-[10px] bg-emerald-500/20 text-emerald-300 px-2 py-0.2 rounded-full font-normal lowercase">
                    recorrido calculado
                  </span>
                )}
              </div>
              <button 
                type="button"
                className="p-1 text-slate-400 hover:text-white rounded"
                title={isInputFormCollapsed ? 'Desplegar formulario' : 'Plegar formulario'}
              >
                {isInputFormCollapsed ? <ChevronDown size={18} /> : <ChevronUp size={18} />}
              </button>
            </div>

            {!isInputFormCollapsed && (
              <div className="p-4 pt-2 space-y-3 border-t border-slate-700/50">

                {/* Barra de Nombre del Pedido / Folio */}
                <div className="bg-slate-900/90 border border-slate-700/70 rounded-xl p-3 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2.5 flex-1 min-w-[220px]">
                    <div className="p-2 bg-teal-500/20 text-teal-400 rounded-lg border border-teal-500/30 shrink-0">
                      <Smartphone size={16} />
                    </div>
                    <div className="flex-1">
                      <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                        Nombre del Pedido / Folio (para Celular)
                      </label>
                      <input 
                        type="text" 
                        placeholder="Ej. PED-01, ORDEN-JUAN, SURTIDO-EXPRESS..."
                        value={orderName}
                        onChange={e => {
                          const val = e.target.value.toUpperCase();
                          setOrderName(val);
                          setQuickAddOrderId(val);
                        }}
                        className="w-full bg-slate-950 border border-slate-700/80 rounded-lg px-2.5 py-1.5 text-xs text-teal-300 font-mono font-black uppercase focus:outline-hidden focus:border-teal-500"
                        title="Nombre con el que se guardará este pedido para abrirlo en el celular o compartirlo con otros operadores"
                      />
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleSaveToCloud()}
                      disabled={isSavingToCloud}
                      className="bg-teal-600/30 hover:bg-teal-600/60 border border-teal-500/40 text-teal-300 hover:text-white px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-50"
                      title="Guardar este pedido en la nube para abrirlo en el celular"
                    >
                      {isSavingToCloud ? <Loader2 size={13} className="animate-spin" /> : <CloudUpload size={13} />}
                      <span>Guardar para Celular</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        loadSavedRoutesList();
                        setShowSavedRoutesModal(true);
                      }}
                      className="bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 hover:text-white px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer"
                      title="Abrir un pedido guardado previamente"
                    >
                      <FolderOpen size={13} />
                      <span>Abrir Guardado</span>
                    </button>
                  </div>
                </div>
                {/* Buscador rápido de artículos */}
                <div className="relative">
                  <div className="flex flex-wrap sm:flex-nowrap gap-2">
                    <input 
                      type="text" 
                      placeholder="Folio (ej. PED-01)"
                      title="Folio del pedido o caja de ola"
                      className="w-24 bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-2 text-xs text-teal-300 placeholder-slate-500 focus:outline-hidden focus:border-teal-500 font-mono font-bold uppercase"
                      value={quickAddOrderId}
                      onChange={e => setQuickAddOrderId(e.target.value.toUpperCase())}
                    />
                    <input 
                      type="text" 
                      placeholder="Buscar clave o descripción rápida..."
                      className="flex-1 min-w-[180px] bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white placeholder-slate-500 focus:outline-hidden focus:border-blue-500 font-mono"
                      value={skuSearchInput}
                      onChange={e => setSkuSearchInput(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Enter') handleQuickAdd(skuSearchInput);
                      }}
                    />
                    <input 
                      type="number" 
                      min="1"
                      className="w-16 bg-slate-900 border border-slate-700 rounded-lg px-2 py-2 text-sm text-center font-bold [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                      value={quickAddQty}
                      onChange={e => setQuickAddQty(Math.max(1, Number(e.target.value)))}
                    />
                    <button
                      onClick={() => handleQuickAdd(skuSearchInput)}
                      className="bg-blue-600 hover:bg-blue-500 text-white px-4 py-2 rounded-lg text-sm font-bold flex items-center gap-1 shadow-md transition-colors cursor-pointer"
                    >
                      <Plus size={16} /> Agregar
                    </button>
                  </div>

                  {/* Dropdown de sugerencias de artículos */}
                  {suggestedArticles.length > 0 && (
                    <div className="absolute top-full left-0 right-24 mt-1 bg-slate-950 border border-slate-700 rounded-xl shadow-xl z-30 overflow-hidden">
                      {suggestedArticles.map(a => (
                        <button
                          key={a.id}
                          onClick={() => handleQuickAdd(a.id)}
                          className="w-full text-left px-3 py-2 hover:bg-slate-800 text-xs flex justify-between items-center border-b border-slate-800 last:border-0 cursor-pointer"
                        >
                          <div>
                            <span className="font-mono font-bold text-blue-400">{a.id}</span>
                            <span className="text-slate-400 ml-2 truncate max-w-xs">{a.description}</span>
                          </div>
                          <span className="text-[10px] text-emerald-400 bg-emerald-500/10 px-1.5 py-0.5 rounded font-mono">
                            {a.status}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Lista de filas activas a recolectar */}
                <div className="max-h-36 overflow-y-auto space-y-1.5 pr-1">
                  {requestedItems.map((item, idx) => (
                    <div key={idx} className="flex items-center gap-2 bg-slate-900/80 p-1.5 px-3 rounded-lg border border-slate-800 text-xs">
                      <span className="text-slate-500 font-mono w-5">#{idx + 1}</span>
                      <input 
                        type="text" 
                        placeholder="PED-01"
                        className="w-20 bg-slate-800/80 border border-slate-700/80 rounded px-1.5 py-0.5 font-mono font-bold text-teal-300 uppercase outline-hidden text-[11px]"
                        value={item.orderId || ''}
                        onChange={e => handleUpdateItem(idx, item.articleId, item.quantity, e.target.value)}
                        title="Folio de pedido para surtido por ola"
                      />
                      <input 
                        type="text" 
                        placeholder="CLAVE-SKU"
                        className="flex-1 bg-transparent font-mono font-bold text-white uppercase outline-hidden"
                        value={item.articleId}
                        onChange={e => handleUpdateItem(idx, e.target.value, item.quantity)}
                      />
                      <div className="flex items-center gap-1 bg-slate-800 px-2 py-0.5 rounded border border-slate-700">
                        <button 
                          onClick={() => handleUpdateItem(idx, item.articleId, item.quantity - 1)}
                          className="text-slate-400 hover:text-white p-0.5 cursor-pointer"
                        >
                          <Minus size={12} />
                        </button>
                        <span className="font-mono font-bold w-6 text-center">{item.quantity}</span>
                        <button 
                          onClick={() => handleUpdateItem(idx, item.articleId, item.quantity + 1)}
                          className="text-slate-400 hover:text-white p-0.5 cursor-pointer"
                        >
                          <Plus size={12} />
                        </button>
                      </div>
                      <button 
                        onClick={() => handleRemoveRow(idx)}
                        className="text-slate-500 hover:text-red-400 p-1 rounded cursor-pointer"
                        title="Eliminar artículo"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  ))}
                </div>

                {/* Acciones de fila y pegado masivo */}
                <div className="pt-1 flex flex-wrap justify-between items-center gap-2 text-xs">
                  <button 
                    onClick={handleAddSkuRow}
                    className="text-blue-400 hover:text-blue-300 font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <Plus size={14} /> Añadir fila
                  </button>
                  <textarea 
                    rows={1}
                    placeholder="Pega: SKU CANT FOLIO (por línea)..."
                    className="bg-slate-900 border border-slate-700 text-slate-300 rounded px-2 py-1 text-[11px] w-72 resize-none focus:outline-hidden"
                    onPaste={handlePasteSkus}
                  />
                </div>

                {/* Botones Principales para Calcular y Guardar */}
                <div className="flex flex-wrap justify-center items-center gap-3 pt-2">
                  <button
                    type="button"
                    onClick={handleCalculateRoute}
                    className="bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white font-bold px-5 py-2.5 rounded-xl shadow-lg flex items-center gap-2 active:scale-95 transition-all text-xs sm:text-sm cursor-pointer"
                    title="Calcular orden óptimo de recolección en este dispositivo"
                  >
                    <Route size={16} />
                    <span>Calcular Recorrido Óptimo</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleCalculateAndSaveRoute}
                    disabled={isSavingToCloud}
                    className="bg-gradient-to-r from-teal-600 to-emerald-600 hover:from-teal-500 hover:to-emerald-500 text-white font-bold px-5 py-2.5 rounded-xl shadow-lg flex items-center gap-2 active:scale-95 transition-all text-xs sm:text-sm cursor-pointer disabled:opacity-50"
                    title="Calcula el recorrido y lo guarda automáticamente en la nube para abrirlo en el celular"
                  >
                    {isSavingToCloud ? <Loader2 size={16} className="animate-spin" /> : <CloudUpload size={16} />}
                    <span>Calcular y Guardar en Nube</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Sección de Resultados y Asistente de Picking */}
          {calculatedRoute && (
            <div className="space-y-4 animate-in fade-in duration-300">
              
              {/* Resumen KPI de la Ruta */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                <div className="bg-slate-800/80 border border-slate-700 rounded-xl p-2.5 flex flex-col items-center text-center">
                  <span className="text-[10px] text-slate-400 uppercase font-bold flex items-center gap-1">
                    <Layers size={11} className="text-teal-400" /> Pedidos
                  </span>
                  <span className="text-lg font-black text-teal-300">{calculatedRoute.waveOrdersCount}</span>
                </div>
                <div className="bg-slate-800/80 border border-slate-700 rounded-xl p-2.5 flex flex-col items-center text-center">
                  <span className="text-[10px] text-slate-400 uppercase font-bold">Paradas</span>
                  <span className="text-lg font-black text-white">{calculatedRoute.stops.length}</span>
                </div>
                <div className="bg-slate-800/80 border border-slate-700 rounded-xl p-2.5 flex flex-col items-center text-center">
                  <span className="text-[10px] text-slate-400 uppercase font-bold">Unidades</span>
                  <span className="text-lg font-black text-white">{calculatedRoute.totalItemsCount}</span>
                </div>
                <div className="bg-slate-800/80 border border-slate-700 rounded-xl p-2.5 flex flex-col items-center text-center">
                  <span className="text-[10px] text-slate-400 uppercase font-bold flex items-center gap-1">
                    <Footprints size={11} className="text-blue-400" /> Distancia
                  </span>
                  <span className="text-lg font-black text-blue-400">{calculatedRoute.totalDistanceMeters} m</span>
                </div>
                <div className="bg-emerald-500/10 border border-emerald-500/30 rounded-xl p-2.5 flex flex-col items-center text-center col-span-2 sm:col-span-1">
                  <span className="text-[10px] text-emerald-400 uppercase font-bold flex items-center gap-1">
                    <TrendingDown size={11} /> Ahorro a pie
                  </span>
                  <span className="text-lg font-black text-emerald-400">-{calculatedRoute.distanceSavedPercent}%</span>
                </div>
              </div>

              {/* Barra de pestañas: Modo Guiado vs Lista Completa */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
                <div className="flex items-center gap-1 bg-slate-950 p-1 rounded-xl border border-slate-800">
                  <button
                    onClick={() => setActiveViewTab('GUIDED')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                      activeViewTab === 'GUIDED'
                        ? 'bg-indigo-600 text-white shadow-md'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <Sparkles size={14} className="text-amber-300" />
                    <span>Modo Guiado Paso a Paso</span>
                  </button>
                  <button
                    onClick={() => setActiveViewTab('LIST')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                      activeViewTab === 'LIST'
                        ? 'bg-indigo-600 text-white shadow-md'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <List size={14} />
                    <span>Lista Completa ({calculatedRoute.stops.length})</span>
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-slate-400">
                    Progreso: <strong className="text-emerald-400">{pickedStopIds.size}</strong> de {calculatedRoute.stops.length}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleSaveToCloud()}
                    disabled={isSavingToCloud}
                    className="bg-teal-600/30 hover:bg-teal-600/50 border border-teal-500/40 text-teal-300 hover:text-white px-2.5 py-1 rounded-lg text-xs font-bold flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50"
                    title="Guardar o actualizar este recorrido en la nube"
                  >
                    {isSavingToCloud ? <Loader2 size={13} className="animate-spin" /> : <Cloud size={13} />}
                    <span className="hidden sm:inline">Guardar en Nube</span>
                  </button>
                  <button
                    onClick={() => printPickingSheet(calculatedRoute)}
                    className="bg-slate-800 hover:bg-slate-700 border border-slate-700 text-white px-2.5 py-1 rounded-lg text-xs font-bold flex items-center gap-1 transition-colors cursor-pointer"
                    title="Imprimir hoja de ruta física"
                  >
                    <Printer size={13} /> Imprimir
                  </button>
                </div>
              </div>

              {/* Mensaje de estado */}
              {statusMessage && (
                <div className={`p-3 rounded-xl text-xs font-bold border ${
                  statusMessage.type === 'success' ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300' : 'bg-red-500/20 border-red-500/40 text-red-300'
                }`}>
                  {statusMessage.text}
                </div>
              )}

              {/* ========================================================= */}
              {/* PESTAÑA 1: ASISTENTE GUIADO PASO A PASO CON MINIATURAS   */}
              {/* ========================================================= */}
              {activeViewTab === 'GUIDED' && currentGuidedStop && (
                <div className="space-y-4">
                  {/* Selector de pasos (Pills con estado de recolección) */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs text-slate-400 font-mono">
                      <span>Parada #{currentGuidedStop.stopNumber} de {calculatedRoute.stops.length}</span>
                      <span>{Math.round((pickedStopIds.size / calculatedRoute.stops.length) * 100)}% Recolectado</span>
                    </div>

                    {/* Barra de progreso */}
                    <div className="w-full bg-slate-800 rounded-full h-2 overflow-hidden border border-slate-700/60">
                      <div 
                        className="bg-gradient-to-r from-emerald-500 to-teal-400 h-full transition-all duration-300 rounded-full"
                        style={{ width: `${(pickedStopIds.size / calculatedRoute.stops.length) * 100}%` }}
                      />
                    </div>

                    {/* Pills de pasos clicables */}
                    <div className="flex items-center gap-1.5 overflow-x-auto py-1 no-scrollbar">
                      {calculatedRoute.stops.map((st, sIdx) => {
                        const isStPicked = pickedStopIds.has(st.stopNumber);
                        const isCurrent = sIdx === currentStopIndex;
                        return (
                          <button
                            key={st.stopNumber}
                            onClick={() => setCurrentStopIndex(sIdx)}
                            className={`px-2.5 py-1 rounded-lg font-mono text-xs font-bold shrink-0 transition-all cursor-pointer flex items-center gap-1 border ${
                              isCurrent
                                ? 'bg-indigo-600 text-white border-indigo-400 shadow-md ring-2 ring-indigo-400/40'
                                : isStPicked
                                ? 'bg-emerald-950/60 text-emerald-400 border-emerald-500/40 hover:bg-emerald-900/60'
                                : 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700'
                            }`}
                          >
                            {isStPicked ? <Check size={11} strokeWidth={3} /> : null}
                            <span>#{st.stopNumber}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Ficha Destacada del Artículo Actual */}
                  <div className="bg-slate-800/90 border border-slate-700 rounded-2xl p-4 shadow-lg space-y-3">
                    <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                      {/* Foto + Clave + Descripción */}
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        {articlePhotoMap.get(currentGuidedStop.articleId) && (
                          <img 
                            src={articlePhotoMap.get(currentGuidedStop.articleId)} 
                            alt=""
                            onClick={() => openArticle360(currentGuidedStop.articleId)}
                            className="w-16 h-16 sm:w-20 sm:h-20 rounded-xl object-cover border border-slate-700 shadow-sm cursor-pointer hover:scale-105 active:scale-95 transition-all shrink-0"
                            title="Ver ficha completa 360°"
                          />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <button
                              onClick={() => openArticle360(currentGuidedStop.articleId)}
                              className="font-mono font-black text-base sm:text-lg text-blue-400 hover:text-blue-300 hover:underline flex items-center gap-1.5 cursor-pointer"
                              title="Abrir ficha 360°"
                            >
                              <span>{currentGuidedStop.articleId}</span>
                              <span className="text-[10px] bg-blue-500/20 text-blue-300 border border-blue-500/30 px-1.5 py-0.2 rounded font-bold">
                                360°
                              </span>
                            </button>
                            {isCurrentStopPicked && (
                              <span className="bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 text-[10px] font-black px-2 py-0.5 rounded-full flex items-center gap-1">
                                <Check size={11} strokeWidth={3} /> TOMADO
                              </span>
                            )}
                          </div>
                          <p className="text-xs sm:text-sm text-slate-300 font-medium leading-snug mt-0.5">
                            {currentGuidedStop.articleDescription}
                          </p>
                          <div className="text-[11px] text-slate-400 font-mono mt-1 flex items-center gap-2 flex-wrap">
                            <span className="flex items-center gap-1 text-slate-300">
                              <MapPin size={11} className="text-amber-400" />
                              <strong>{currentGuidedStop.rackName}</strong> ({currentGuidedStop.roomName})
                            </span>
                            <span>•</span>
                            <span className="text-emerald-400 font-bold">
                              Fila {currentGuidedStop.row + 1}, Columna {currentGuidedStop.col + 1}
                            </span>
                            <span>•</span>
                            <span className="text-slate-500">[{currentGuidedStop.cellBarcode}]</span>
                          </div>
                        </div>
                      </div>

                      {/* Callout de Cantidad a Tomar y Pedido */}
                      <div className="bg-amber-500/15 border border-amber-500/30 rounded-xl p-3 flex sm:flex-col items-center sm:items-end justify-between sm:justify-center gap-2 shrink-0 w-full sm:w-auto">
                        <div className="text-left sm:text-right">
                          <span className="text-[10px] font-black uppercase tracking-wider text-amber-400 block">
                            Cantidad a tomar
                          </span>
                          <span className="text-2xl font-black text-white font-mono leading-none">
                            {currentGuidedStop.quantityToPick} <span className="text-xs text-amber-300 font-bold">piezas</span>
                          </span>
                        </div>
                        {currentGuidedStop.orderAllocations && currentGuidedStop.orderAllocations.length > 0 && (
                          <div className="flex flex-wrap gap-1 justify-end">
                            {currentGuidedStop.orderAllocations.map(a => (
                              <span key={a.orderId} className="text-[10px] font-mono bg-teal-500/20 text-teal-300 border border-teal-500/40 px-1.5 py-0.2 rounded font-bold">
                                {a.orderId} (x{a.quantity})
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* DUAL MINIATURAS: 1) Mini-Mapa 2D  y  2) Vista Frontal del Rack */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {/* Miniatura 1: Mini-Mapa del Almacén con rack resaltado */}
                    <div className="flex flex-col bg-slate-950 rounded-xl p-3 border border-slate-700/80 shadow-inner">
                      <div className="flex items-center justify-between text-xs pb-2 border-b border-slate-800 text-slate-300">
                        <span className="font-mono font-bold text-blue-400 flex items-center gap-1.5">
                          <Navigation size={13} className="text-blue-500" />
                          1. Dónde pasar (Plano de Almacén)
                        </span>
                        <span className="text-[10px] text-slate-400 font-mono">
                          +{currentGuidedStop.distanceFromPrevMeters} m desde parada previa
                        </span>
                      </div>

                      <div className="flex-1 min-h-[200px] sm:min-h-[240px] rounded-lg overflow-hidden mt-2 relative border border-slate-800 bg-slate-950">
                        {currentRoom ? (
                          <WarehouseMiniMap
                            room={currentRoom}
                            activeRackId={currentGuidedStop.rackId}
                            className="w-full h-full min-h-[200px] sm:min-h-[240px]"
                          />
                        ) : (
                          <div className="flex flex-col items-center justify-center h-full text-slate-500 text-xs p-4 text-center">
                            <MapPin size={24} className="text-slate-600 mb-1" />
                            <span>Plano arquitectónico no configurado para este rack</span>
                          </div>
                        )}
                      </div>

                      <div className="text-[10px] text-slate-400 font-mono pt-1.5 border-t border-slate-800 mt-2 flex items-center justify-between">
                        <span>Camina hacia el rack <strong className="text-amber-400">{currentGuidedStop.rackName}</strong></span>
                        <span className="text-amber-400 animate-pulse font-bold">● Rack resaltado</span>
                      </div>
                    </div>

                    {/* Miniatura 2: Vista Frontal del Rack con celda exacta resaltada */}
                    <RackFrontalMiniature 
                      rack={currentRack}
                      targetRow={currentGuidedStop.row}
                      targetCol={currentGuidedStop.col}
                      quantityToPick={currentGuidedStop.quantityToPick}
                      cellBarcode={currentGuidedStop.cellBarcode}
                    />
                  </div>

                  {/* Barra de Acciones de Confirmación y Avance */}
                  <div className="flex items-center justify-between gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setCurrentStopIndex(prev => Math.max(0, prev - 1))}
                      disabled={currentStopIndex === 0}
                      className="px-3 py-2.5 rounded-xl bg-slate-800 text-slate-300 hover:bg-slate-700 disabled:opacity-30 disabled:pointer-events-none text-xs font-bold flex items-center gap-1 transition-colors cursor-pointer"
                    >
                      <ChevronLeft size={16} /> Anterior
                    </button>

                    <button
                      type="button"
                      onClick={handleConfirmCurrentStopAndNext}
                      className={`flex-1 py-3 px-4 rounded-xl font-black text-sm sm:text-base flex items-center justify-center gap-2 shadow-lg transition-all active:scale-98 cursor-pointer ${
                        isCurrentStopPicked
                          ? 'bg-emerald-700 hover:bg-emerald-600 text-white'
                          : 'bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white ring-2 ring-emerald-400/40 shadow-emerald-900/40'
                      }`}
                    >
                      <Check size={20} strokeWidth={3} />
                      <span>
                        {isCurrentStopPicked
                          ? currentStopIndex === calculatedRoute.stops.length - 1
                            ? '✔ Ya Tomado • Ver Lista / Finalizar'
                            : '✔ Ya Tomado • Pasar al Siguiente'
                          : currentStopIndex === calculatedRoute.stops.length - 1
                          ? '✔ Confirmar Tomado y Finalizar Ruta'
                          : `✔ Confirmar Tomado y Siguiente (#${currentStopIndex + 1}/${calculatedRoute.stops.length})`}
                      </span>
                      {currentStopIndex < calculatedRoute.stops.length - 1 && <ArrowRight size={18} />}
                    </button>

                    <button
                      type="button"
                      onClick={() => setCurrentStopIndex(prev => Math.min(calculatedRoute.stops.length - 1, prev + 1))}
                      disabled={currentStopIndex >= calculatedRoute.stops.length - 1}
                      className="px-3 py-2.5 rounded-xl bg-slate-800 text-slate-300 hover:bg-slate-700 disabled:opacity-30 disabled:pointer-events-none text-xs font-bold flex items-center gap-1 transition-colors cursor-pointer"
                    >
                      Siguiente <ChevronRight size={16} />
                    </button>
                  </div>

                  {/* Banner de Felicitación al completar la ruta */}
                  {isRouteFinished && (
                    <div className="p-4 bg-emerald-950/60 border border-emerald-500/60 rounded-2xl flex items-center justify-between gap-3 text-emerald-200 animate-in fade-in duration-300">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-full bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center shrink-0">
                          <CheckCircle2 size={24} className="text-emerald-400" />
                        </div>
                        <div>
                          <h4 className="text-sm font-black text-white">¡Ruta de Picking Completada con Éxito!</h4>
                          <p className="text-xs text-emerald-300/90">
                            Has marcado los {calculatedRoute.stops.length} artículos del pedido. Puedes imprimir el comprobante o descontar existencias.
                          </p>
                        </div>
                      </div>
                      {!isVentas && (
                        <button
                          onClick={handleConfirmSelectedPicks}
                          disabled={isConfirmingPick}
                          className="bg-emerald-600 hover:bg-emerald-500 text-white px-4 py-2 rounded-xl text-xs font-black shadow-md flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
                        >
                          {isConfirmingPick ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
                          <span>Descontar Stock Ahora</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* ========================================================= */}
              {/* PESTAÑA 2: LISTA COMPLETA TABULAR DE TODAS LAS PARADAS    */}
              {/* ========================================================= */}
              {activeViewTab === 'LIST' && (
                <div className="space-y-3">
                  <div className="flex flex-wrap justify-between items-center gap-2">
                    <span className="text-xs text-slate-400 font-bold">
                      {pickedStopIds.size} de {calculatedRoute.stops.length} paradas marcadas
                    </span>
                    <div className="flex flex-wrap gap-2">
                      <button 
                        onClick={() => {
                          downloadLabelsZpl(
                            calculatedRoute.stops.map(s => ({
                              barcodeLocation: s.cellBarcode,
                              branchName: calculatedRoute.branchName,
                              rackName: s.rackName,
                              row: s.row + 1,
                              col: s.col + 1,
                              articleId: s.articleId,
                              articleDescription: `#${s.stopNumber} | ${s.articleDescription} (x${s.quantityToPick})`,
                            })),
                            `ola_picking_${calculatedRoute.branchName.toLowerCase().replace(/\s+/g, '_')}.zpl`
                          );
                        }}
                        className="bg-blue-900/40 hover:bg-blue-800/60 border border-blue-700/50 text-blue-300 px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
                        title="Descargar etiquetas ZPL de las paradas y SKUs para impresora térmica"
                      >
                        <Download size={14} /> ZPL Paradas
                      </button>
                      {!isVentas && pickedStopIds.size > 0 && (
                        <button 
                          onClick={handleConfirmSelectedPicks}
                          disabled={isConfirmingPick}
                          className="bg-emerald-600 hover:bg-emerald-500 text-white px-4 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 shadow transition-colors disabled:opacity-50 cursor-pointer"
                        >
                          {isConfirmingPick ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
                          <span>Descontar Stock ({pickedStopIds.size})</span>
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="space-y-2">
                    {calculatedRoute.stops.map((stop: PickStop, sIdx) => {
                      const isChecked = pickedStopIds.has(stop.stopNumber);
                      return (
                        <div 
                          key={stop.stopNumber}
                          onClick={() => handleToggleStopPicked(stop.stopNumber)}
                          className={`p-3 rounded-xl border flex items-center justify-between gap-3 cursor-pointer transition-all ${
                            isChecked 
                              ? 'bg-emerald-950/30 border-emerald-500/50 opacity-70' 
                              : 'bg-slate-800/80 border-slate-700/80 hover:border-blue-500/50'
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0 flex-1">
                            <div className={`w-8 h-8 rounded-lg flex items-center justify-center font-black text-xs shrink-0 ${
                              isChecked ? 'bg-emerald-500 text-slate-950' : 'bg-slate-700 text-white'
                            }`}>
                              {isChecked ? <Check size={16} /> : `#${stop.stopNumber}`}
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono font-black text-sm text-blue-300">{stop.articleId}</span>
                                <span className="text-xs bg-slate-700 px-1.5 py-0.2 rounded font-bold text-amber-300">
                                  Total: {stop.quantityToPick} pz
                                </span>
                                {stop.orderAllocations && stop.orderAllocations.length > 0 && (
                                  <div className="flex flex-wrap gap-1">
                                    {stop.orderAllocations.map(alloc => (
                                      <span
                                        key={alloc.orderId}
                                        className="text-[10px] font-mono bg-teal-500/15 text-teal-300 border border-teal-500/30 px-1.5 py-0.2 rounded font-bold"
                                      >
                                        {alloc.orderId} (x{alloc.quantity})
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </div>
                              <div className="text-[11px] text-slate-400 truncate max-w-sm">
                                {stop.articleDescription}
                              </div>
                              <div className="text-[10px] text-slate-400 font-mono mt-0.5 flex items-center gap-1">
                                <MapPin size={10} className="text-slate-500" />
                                {stop.rackName} ({stop.roomName}) • Fila {stop.row + 1}, Col {stop.col + 1}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setCurrentStopIndex(sIdx);
                                setActiveViewTab('GUIDED');
                              }}
                              className="px-2.5 py-1.5 bg-indigo-600/30 hover:bg-indigo-600 text-indigo-300 hover:text-white rounded-lg text-xs font-bold flex items-center gap-1 transition-colors cursor-pointer"
                              title="Ver en Modo Guiado con Mini-Mapa y Vista Frontal"
                            >
                              <Sparkles size={12} className="text-amber-400" />
                              <span>Guiado</span>
                            </button>
                            <button 
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setActiveRack(stop.rackId);
                                onClose();
                              }}
                              className="p-1.5 bg-slate-700/80 hover:bg-blue-600 rounded-lg text-slate-300 hover:text-white transition-colors cursor-pointer"
                              title="Ver rack en el plano CAD general"
                            >
                              <ArrowRight size={14} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Alerta de artículos no resueltos / sin existencias */}
              {calculatedRoute.unresolvedItems.length > 0 && (
                <div className="p-3 bg-red-950/40 border border-red-800/60 rounded-xl text-xs text-red-300 space-y-1">
                  <div className="font-bold flex items-center gap-1.5 text-red-400">
                    ⚠ Artículos sin existencias o no encontrados en celdas:
                  </div>
                  {calculatedRoute.unresolvedItems.map((u, i) => (
                    <div key={i} className="pl-4">
                      • <strong className="font-mono">{u.articleId}</strong> (Sol: {u.requestedQty}): {u.reason}
                      {u.orders && u.orders.length > 0 && (
                        <span className="ml-1 font-mono text-[10px] text-red-400">[{u.orders.join(', ')}]</span>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

        </div>

      </div>

      {/* ========================================================= */}
      {/* MODAL / OVERLAY: PEDIDOS Y RUTAS GUARDADAS EN LA NUBE     */}
      {/* ========================================================= */}
      {showSavedRoutesModal && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/80 backdrop-blur-md p-3 sm:p-5 animate-in fade-in duration-200">
          <div className="bg-slate-900 border border-slate-700/80 rounded-2xl shadow-2xl max-w-3xl w-full flex flex-col max-h-[88vh] overflow-hidden">
            {/* Header del modal */}
            <div className="flex items-center justify-between p-4 sm:p-5 bg-slate-950 border-b border-slate-800">
              <div className="flex items-center gap-3">
                <div className="p-2.5 bg-indigo-600/30 text-indigo-400 rounded-xl border border-indigo-500/30">
                  <FolderOpen size={20} />
                </div>
                <div>
                  <h3 className="text-base sm:text-lg font-black text-white flex items-center gap-2">
                    Pedidos Guardados en Nube
                    <span className="text-[10px] bg-teal-500/20 text-teal-300 px-2 py-0.5 rounded-full border border-teal-500/30 font-mono font-bold">
                      CELULAR & PC
                    </span>
                  </h3>
                  <p className="text-xs text-slate-400">
                    Abre cualquier pedido para seguir el mapa y la vista frontal en tu teléfono
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={loadSavedRoutesList}
                  disabled={isLoadingSavedRoutes}
                  className="p-2 text-slate-400 hover:text-white hover:bg-slate-800 rounded-xl transition-all cursor-pointer disabled:opacity-50"
                  title="Recargar pedidos desde la base de datos"
                >
                  <RefreshCw size={16} className={isLoadingSavedRoutes ? 'animate-spin' : ''} />
                </button>
                <button
                  type="button"
                  onClick={() => setShowSavedRoutesModal(false)}
                  className="p-2 text-slate-400 hover:text-white hover:bg-slate-800 rounded-xl transition-all cursor-pointer"
                  title="Cerrar ventana"
                >
                  <X size={18} />
                </button>
              </div>
            </div>

            {/* Buscador y filtros de estado */}
            <div className="p-3 sm:p-4 bg-slate-900/90 border-b border-slate-800 space-y-2.5">
              <div className="relative">
                <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  placeholder="Buscar por nombre de pedido, clave SKU, sucursal..."
                  value={savedRoutesSearch}
                  onChange={e => setSavedRoutesSearch(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700/80 rounded-xl pl-9 pr-4 py-2 text-xs sm:text-sm text-white placeholder-slate-500 focus:outline-hidden focus:border-indigo-500 font-mono"
                />
                {savedRoutesSearch && (
                  <button
                    type="button"
                    onClick={() => setSavedRoutesSearch('')}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>

              {/* Pills de filtro */}
              <div className="flex items-center gap-1.5 overflow-x-auto text-xs font-bold no-scrollbar">
                {(['ALL', 'PENDING', 'IN_PROGRESS', 'COMPLETED'] as const).map(tab => {
                  const label = 
                    tab === 'ALL' ? `Todos (${savedRoutes.length})` :
                    tab === 'PENDING' ? `Pendientes (${savedRoutes.filter(r => r.status === 'PENDING').length})` :
                    tab === 'IN_PROGRESS' ? `En Proceso (${savedRoutes.filter(r => r.status === 'IN_PROGRESS').length})` :
                    `Completados (${savedRoutes.filter(r => r.status === 'COMPLETED').length})`;
                  return (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setSavedRoutesFilter(tab)}
                      className={`px-3 py-1 rounded-lg transition-all cursor-pointer shrink-0 ${
                        savedRoutesFilter === tab
                          ? 'bg-indigo-600 text-white shadow-sm'
                          : 'bg-slate-800 text-slate-400 hover:text-white hover:bg-slate-700'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Lista de tarjetas de pedidos guardados */}
            <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-3">
              {isLoadingSavedRoutes && savedRoutes.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-12 text-slate-400 text-xs">
                  <Loader2 size={30} className="animate-spin text-indigo-400 mb-2" />
                  <span>Cargando pedidos de la nube...</span>
                </div>
              ) : filteredSavedRoutes.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-12 text-slate-400 text-xs text-center px-4">
                  <FolderOpen size={40} className="text-slate-600 mb-2" />
                  <p className="font-bold text-slate-300 text-sm">No se encontraron pedidos guardados</p>
                  <p className="text-slate-500 mt-1 max-w-sm">
                    {savedRoutesSearch
                      ? 'No hay pedidos que coincidan con la búsqueda. Intenta con otro término.'
                      : 'Escribe un nombre de pedido en el formulario y haz clic en "Guardar para Celular" o "Calcular y Guardar en Nube".'}
                  </p>
                </div>
              ) : (
                filteredSavedRoutes.map(route => {
                  const totalStops = route.calculated_route?.stops?.length || route.items?.length || 0;
                  const pickedCount = route.picked_stop_ids?.length || 0;
                  const percent = totalStops > 0 ? Math.round((pickedCount / totalStops) * 100) : 0;
                  const isCurrentActive = activeSavedRouteId === route.id;
                  const dateStr = route.created_at ? new Date(route.created_at).toLocaleString('es-MX', {
                    day: '2-digit',
                    month: 'short',
                    hour: '2-digit',
                    minute: '2-digit'
                  }) : '';

                  return (
                    <div
                      key={route.id}
                      className={`bg-slate-800/80 border rounded-2xl p-3.5 transition-all shadow-md flex flex-col gap-3 ${
                        isCurrentActive 
                          ? 'border-indigo-500 ring-2 ring-indigo-500/30 bg-slate-800' 
                          : 'border-slate-700/80 hover:border-slate-600'
                      }`}
                    >
                      {/* Fila Superior: Folio + Estado + Sucursal */}
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono font-black text-base sm:text-lg text-white">
                            {route.order_name}
                          </span>
                          {isCurrentActive && (
                            <span className="text-[10px] font-bold bg-indigo-500 text-white px-2 py-0.5 rounded-full uppercase">
                              Activo ahora
                            </span>
                          )}
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                            route.status === 'COMPLETED'
                              ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                              : route.status === 'IN_PROGRESS'
                              ? 'bg-blue-500/20 text-blue-300 border-blue-500/40'
                              : 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                          }`}>
                            {route.status === 'COMPLETED' ? '✔ COMPLETADO' : route.status === 'IN_PROGRESS' ? '⚡ EN PROCESO' : '⏳ PENDIENTE'}
                          </span>
                        </div>

                        <div className="flex items-center gap-2 text-xs text-slate-400">
                          {route.branch_name && (
                            <span className="flex items-center gap-1 font-mono text-[11px] bg-slate-900 px-2 py-0.5 rounded border border-slate-700/70">
                              <Building2 size={11} className="text-slate-500" />
                              {route.branch_name}
                            </span>
                          )}
                          {dateStr && (
                            <span className="text-[10px] text-slate-500 font-mono">
                              {dateStr}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Progreso y SKUs */}
                      <div className="space-y-1.5">
                        <div className="flex justify-between text-[11px] text-slate-400 font-mono">
                          <span>
                            {route.items?.length || 0} artículos • {totalStops} paradas
                            {route.calculated_route?.totalDistanceMeters ? ` • ${route.calculated_route.totalDistanceMeters} m` : ''}
                          </span>
                          <span className={percent === 100 ? 'text-emerald-400 font-bold' : ''}>
                            {pickedCount}/{totalStops} recolectados ({percent}%)
                          </span>
                        </div>

                        {/* Barra de progreso */}
                        <div className="w-full bg-slate-900 rounded-full h-1.5 overflow-hidden border border-slate-700/60">
                          <div
                            className="bg-gradient-to-r from-emerald-500 to-teal-400 h-full rounded-full transition-all"
                            style={{ width: `${percent}%` }}
                          />
                        </div>

                        {/* Chips de SKUs */}
                        {route.items && route.items.length > 0 && (
                          <div className="flex flex-wrap gap-1 pt-1">
                            {route.items.slice(0, 6).map((it, idx) => (
                              <span
                                key={idx}
                                className="text-[10px] font-mono bg-slate-900/90 text-slate-300 px-1.5 py-0.5 rounded border border-slate-700/70"
                              >
                                {it.articleId} (x{it.quantity})
                              </span>
                            ))}
                            {route.items.length > 6 && (
                              <span className="text-[10px] font-mono text-slate-500 self-center">
                                +{route.items.length - 6} más
                              </span>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Botones de acción */}
                      <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-700/50">
                        <div className="text-[10px] text-slate-500">
                          {route.created_by ? `Por: ${route.created_by}` : ''}
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleDeleteSavedRoute(route.id, route.order_name)}
                            className="p-1.5 text-slate-500 hover:text-red-400 hover:bg-red-500/10 rounded-lg transition-colors cursor-pointer"
                            title="Eliminar este pedido de la nube"
                          >
                            <Trash2 size={15} />
                          </button>

                          <button
                            type="button"
                            onClick={() => handleLoadSavedRoute(route, false)}
                            className="px-2.5 py-1.5 bg-slate-700/80 hover:bg-slate-700 text-slate-200 rounded-xl text-xs font-bold transition-all cursor-pointer"
                            title="Cargar artículos para editar o agregar más"
                          >
                            Editar
                          </button>

                          <button
                            type="button"
                            onClick={() => handleLoadSavedRoute(route, true)}
                            className="px-3.5 py-1.5 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white rounded-xl text-xs font-black shadow-md flex items-center gap-1.5 transition-all cursor-pointer active:scale-95"
                            title="Abrir directamente en modo guiado con mini-mapa y vista frontal"
                          >
                            <Sparkles size={13} className="text-amber-300" />
                            <span>Guiar en Celular</span>
                            <ArrowRight size={13} />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
