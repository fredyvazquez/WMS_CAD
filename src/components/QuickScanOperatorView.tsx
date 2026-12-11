import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useStore } from '../store/useStore';
import { CameraScanner } from './CameraScanner';
import { PickingRouteModal } from './PickingRouteModal';
import { 
  ScanBarcode, CheckCircle2, AlertCircle, 
  Plus, Minus, Smartphone, MapPin, Package, Camera, 
  RotateCcw, History, ArrowRight, Volume2, VolumeX, Printer,
  Route, Wifi, WifiOff, RefreshCw, ShieldAlert, Download,
  ClipboardCheck, ExternalLink, Check, Box
} from 'lucide-react';
import { printLocationLabels, downloadLabelsZpl } from '../utils/barcodeGenerator';
import { DiscrepancyModal } from './DiscrepancyModal';
import { subscribeDiscrepancyCount, getSyncDiscrepancyCount } from '../utils/offlineQueue';
import { attachIndustrialScannerListeners, playScanFeedback } from '../utils/industrialScanner';
import { getArticlePhysicalLocations, type ArticlePhysicalLocation } from '../utils/connectedArticleData';
import { logger } from '../lib/logger';

interface ScanHistoryItem {
  id: string;
  time: string;
  cellLocation: string;
  articleId: string;
  articleDescription: string;
  delta: number;
  newBalance?: number;
  status: 'SUCCESS' | 'ERROR';
  errorMessage?: string;
  actionType?: string;
}

export const QuickScanOperatorView: React.FC = () => {
  const branches = useStore(state => state.branches);
  const articles = useStore(state => state.articles);
  const activeBranchId = useStore(state => state.activeBranchId);
  const adjustCellStockAtomic = useStore(state => state.adjustCellStockAtomic);
  const offlineQueueCount = useStore(state => state.offlineQueueCount);
  const flushOfflineQueueNow = useStore(state => state.flushOfflineQueueNow);
  const openArticle360 = useStore(state => state.openArticle360);

  // Workflow steps:
  // 1 = Escanear Artículo (Default: el operador escanea el producto primero)
  // 2 = Ubicaciones en Bodega & Conteo / Ficha 360°
  // 3 = Ajuste / Conteo en Celda Seleccionada
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [isOnline, setIsOnline] = useState<boolean>(navigator.onLine);
  const [isSyncingQueue, setIsSyncingQueue] = useState(false);
  const [showPickingModal, setShowPickingModal] = useState(false);
  const [showDiscrepancyModal, setShowDiscrepancyModal] = useState(false);
  const [discrepancyCount, setDiscrepancyCount] = useState(() => getSyncDiscrepancyCount());

  // Input del escáner con auto-focus
  const [scannerInputValue, setScannerInputValue] = useState<string>('');
  const inputRef = useRef<HTMLInputElement | null>(null);

  // Scanned article state
  const [scannedArticleId, setScannedArticleId] = useState<string>('');
  const [articleLocations, setArticleLocations] = useState<ArticlePhysicalLocation[]>([]);

  // Selected cell location for quick adjustment or direct count
  const [selectedLocation, setSelectedLocation] = useState<ArticlePhysicalLocation | null>(null);
  const [resolvedCell, setResolvedCell] = useState<{
    id: string;
    barcode: string;
    rackName: string;
    row: number;
    col: number;
    branchName: string;
    branchId: string;
    cellRaw?: any;
  } | null>(null);

  // Cantidades para ajuste y conteo directo
  const [quantityDelta, setQuantityDelta] = useState<number>(1);
  const [directCountInput, setDirectCountInput] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [feedbackMessage, setFeedbackMessage] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

  // Camera scanner modal
  const [showCamera, setShowCamera] = useState(false);
  const [cameraMode, setCameraMode] = useState<'ARTICLE' | 'CELL'>('ARTICLE');

  // History log & scanner diagnostics
  const [history, setHistory] = useState<ScanHistoryItem[]>([]);
  const [lastScanSource, setLastScanSource] = useState<'HID_WEDGE' | 'ZEBRA_DATAWEDGE' | 'SIMULATED' | null>(null);

  useEffect(() => {
    const unsub = subscribeDiscrepancyCount(setDiscrepancyCount);
    return unsub;
  }, []);

  // Auto-focus input when returning to step 1
  useEffect(() => {
    if (step === 1 && inputRef.current) {
      inputRef.current.focus();
    }
  }, [step]);

  // Sound & haptic feedback using unified industrialScanner utility
  const playSound = useCallback((type: 'SUCCESS' | 'ERROR') => {
    if (!soundEnabled) return;
    playScanFeedback(type);
  }, [soundEnabled]);

  // Article lookup
  const currentArticle = useMemo(() => {
    if (!scannedArticleId) return null;
    const clean = scannedArticleId.trim().toUpperCase();
    return articles.find(a => 
      a.id.trim().toUpperCase() === clean || 
      (a as any).barcode?.trim().toUpperCase() === clean
    ) || {
      id: clean,
      description: 'Artículo escaneado (en catálogo)',
      status: 'ACTIVE' as const,
      stock: {}
    };
  }, [articles, scannedArticleId]);

  // Stock total teórico en catálogo (todas las sucursales)
  const theoreticalTotalStock = useMemo(() => {
    if (!currentArticle) return 0;
    if (typeof currentArticle.stock === 'number') return currentArticle.stock;
    if (currentArticle.stock && typeof currentArticle.stock === 'object') {
      return Object.values(currentArticle.stock).reduce((acc: number, val) => acc + (Number(val) || 0), 0);
    }
    return 0;
  }, [currentArticle]);

  // Stock live en la celda actualmente seleccionada
  const currentCellStock = useMemo(() => {
    if (!resolvedCell || !currentArticle) return 0;
    const clean = currentArticle.id.trim().toUpperCase();
    for (const b of branches) {
      for (const r of b.rooms || []) {
        const scanRacks = [...(r.racks || []), ...(r.areas || []).flatMap(a => a.racks || [])];
        for (const rk of scanRacks) {
          const c = rk.cells?.find(cl => 
            cl.id === resolvedCell.id || 
            `${rk.id}-${cl.row}-${cl.col}` === resolvedCell.id || 
            `${rk.id}-r${cl.row}-c${cl.col}` === resolvedCell.id || 
            (cl as any).barcode_location === resolvedCell.barcode
          );
          if (c) {
            if (Array.isArray(c.items) && c.items.length > 0) {
              const it = c.items.find(i => i.articleId.trim().toUpperCase() === clean);
              return it ? it.quantity : 0;
            }
            if (c.articleId && c.articleId.trim().toUpperCase() === clean) {
              return c.quantity || 0;
            }
            return 0;
          }
        }
      }
    }
    return 0;
  }, [branches, resolvedCell, currentArticle]);

  // Resolver celda desde un ArticlePhysicalLocation
  const resolveCellFromLocation = useCallback((loc: ArticlePhysicalLocation) => {
    const branch = branches.find(b => b.id === loc.branchId);
    if (!branch) return null;
    for (const r of branch.rooms || []) {
      const scanRacks = [...(r.racks || []), ...(r.areas || []).flatMap(a => a.racks || [])];
      for (const rk of scanRacks) {
        if (rk.id === loc.rackId || rk.name === loc.rackName) {
          const cell = rk.cells?.find(c => c.row === loc.row && c.col === loc.col);
          if (cell) {
            const barcode = (cell as any).barcode_location || `LOC-${branch.id}-${rk.name}-R${cell.row + 1}-C${cell.col + 1}`;
            const cellId = cell.id || `${rk.id}-${cell.row}-${cell.col}`;
            return {
              id: cellId,
              barcode,
              rackName: rk.name,
              row: cell.row,
              col: cell.col,
              branchName: branch.name,
              branchId: branch.id,
              cellRaw: cell
            };
          }
        }
      }
    }
    return null;
  }, [branches]);

  // Resolver celda por código de barras o formato LOC-...
  const resolveLocationBarcode = useCallback((rawCode: string) => {
    const code = rawCode.trim().toUpperCase();
    for (const b of branches) {
      for (const r of b.rooms || []) {
        const scanRacks = [...(r.racks || []), ...(r.areas || []).flatMap(a => a.racks || [])];
        for (const rk of scanRacks) {
          if (!rk.cells) continue;
          for (const c of rk.cells) {
            const barcode = (c as any).barcode_location || `LOC-${b.id}-${rk.name}-R${c.row + 1}-C${c.col + 1}`;
            const cellId = c.id || `${rk.id}-${c.row}-${c.col}`;
            const legacyCoordId = `${rk.id}-r${c.row}-c${c.col}`;
            
            if (
              barcode.toUpperCase() === code || 
              cellId.toUpperCase() === code ||
              legacyCoordId.toUpperCase() === code ||
              code === `LOC-${b.id}-${rk.name}-R${c.row}-C${c.col}`.toUpperCase() ||
              code === `${rk.name}-R${c.row + 1}-C${c.col + 1}`.toUpperCase() ||
              code === `${rk.name}-R${c.row}-C${c.col}`.toUpperCase()
            ) {
              return {
                id: cellId,
                barcode: barcode,
                rackName: rk.name,
                row: c.row,
                col: c.col,
                branchName: b.name,
                branchId: b.id,
                cellRaw: c
              };
            }
          }
        }
      }
    }
    return null;
  }, [branches]);

  // Seleccionar una ubicación para conteo / ajuste rápido
  const handleSelectLocation = useCallback((loc: ArticlePhysicalLocation) => {
    setSelectedLocation(loc);
    const resolved = resolveCellFromLocation(loc);
    if (resolved) {
      setResolvedCell(resolved);
      setDirectCountInput(String(loc.quantity || 0));
      setStep(3);
      setFeedbackMessage({
        type: 'info',
        text: `Celda seleccionada: ${loc.rackName} (F${loc.row + 1}, C${loc.col + 1}) • Saldo actual: ${loc.quantity} pzas.`
      });
      playSound('SUCCESS');
    }
  }, [resolveCellFromLocation, playSound]);

  // Procesar código recibido (Láser HID, Zebra DataWedge, Cámara o Input manual)
  const handleBarcodeScanned = useCallback((scannedCode: string) => {
    const raw = scannedCode.trim();
    if (!raw) return;

    // 1. Verificar si es un código de ubicación de celda (ej: LOC-...)
    const matchedCell = resolveLocationBarcode(raw);
    if (matchedCell) {
      setResolvedCell(matchedCell);
      
      // Si ya teníamos un artículo escaneado, asociamos la celda y vamos al paso de ajuste
      if (scannedArticleId) {
        setStep(3);
        setFeedbackMessage({
          type: 'success',
          text: `Celda destino: ${matchedCell.rackName} (F${matchedCell.row + 1}, C${matchedCell.col + 1}) para ${scannedArticleId}`
        });
        playSound('SUCCESS');
      } else {
        // Si no había artículo, revisamos qué artículos tiene la celda
        const cellItems: Array<{ articleId: string; quantity: number }> = [];
        if (Array.isArray(matchedCell.cellRaw?.items) && matchedCell.cellRaw.items.length > 0) {
          matchedCell.cellRaw.items.forEach((it: any) => {
            if (it && it.articleId) cellItems.push({ articleId: it.articleId, quantity: it.quantity || 0 });
          });
        } else if (matchedCell.cellRaw?.articleId) {
          cellItems.push({ articleId: matchedCell.cellRaw.articleId, quantity: matchedCell.cellRaw.quantity || 0 });
        }

        if (cellItems.length === 1) {
          // Si tiene exactamente 1 artículo, cargamos ese artículo automáticamente
          const sku = cellItems[0].articleId.trim().toUpperCase();
          setScannedArticleId(sku);
          const locs = getArticlePhysicalLocations(sku, branches);
          setArticleLocations(locs);
          setDirectCountInput(String(cellItems[0].quantity || 0));
          setStep(3);
          setFeedbackMessage({
            type: 'success',
            text: `Celda ${matchedCell.rackName} contiene ${sku} (${cellItems[0].quantity} pzas)`
          });
          playSound('SUCCESS');
        } else {
          // Múltiples artículos o celda vacía: pedir escanear artículo para operar en esta celda
          setStep(1);
          setFeedbackMessage({
            type: 'info',
            text: `Ubicación ${matchedCell.rackName} (F${matchedCell.row + 1}, C${matchedCell.col + 1}) identificada. Ahora escanea el artículo.`
          });
          playSound('SUCCESS');
        }
      }
      setScannerInputValue('');
      return;
    }

    // 2. Flujo principal: Escaneo de Artículo / Producto (SKU o código de barras)
    const clean = raw.toUpperCase();
    const matchedArt = articles.find(a => 
      a.id.trim().toUpperCase() === clean || 
      (a as any).barcode?.trim().toUpperCase() === clean
    );
    const sku = matchedArt ? matchedArt.id : clean;

    setScannedArticleId(sku);
    const locs = getArticlePhysicalLocations(sku, branches);
    setArticleLocations(locs);

    // Si tiene ubicaciones en la bodega
    if (locs.length > 0) {
      // Filtrar por sucursal activa preferentemente
      const inCurrentBranch = locs.filter(l => l.branchId === activeBranchId);
      const targetLoc = inCurrentBranch.length > 0 ? inCurrentBranch[0] : locs[0];
      
      setSelectedLocation(targetLoc);
      const resolved = resolveCellFromLocation(targetLoc);
      if (resolved) {
        setResolvedCell(resolved);
        setDirectCountInput(String(targetLoc.quantity || 0));
      }
      
      setStep(2);
      setFeedbackMessage({
        type: 'success',
        text: `Artículo ${sku} localizado en ${locs.length} celda(s) de almacén.`
      });
      playSound('SUCCESS');
    } else {
      setSelectedLocation(null);
      setStep(2);
      setFeedbackMessage({
        type: 'info',
        text: `Artículo ${sku} detectado. No tiene celdas asignadas en los racks de esta sucursal.`
      });
      playSound('SUCCESS');
    }

    setScannerInputValue('');
  }, [scannedArticleId, resolveLocationBarcode, articles, branches, activeBranchId, resolveCellFromLocation, playSound]);

  // Escuchar eventos de escáner industrial (Láser HID Wedge + Intents Zebra DataWedge Android)
  useEffect(() => {
    const detach = attachIndustrialScannerListeners((scan) => {
      setLastScanSource(scan.source);
      handleBarcodeScanned(scan.barcode);
    });
    return detach;
  }, [handleBarcodeScanned]);

  // Listener de conectividad online/offline
  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Forzar sincronización manual de la cola offline
  const handleManualSyncQueue = async () => {
    if (isSyncingQueue || !isOnline) return;
    setIsSyncingQueue(true);
    try {
      const res = await flushOfflineQueueNow();
      if (res.processed > 0) {
        setFeedbackMessage({
          type: 'success',
          text: `✔ Sincronización exitosa: ${res.processed} movimientos sincronizados con la base de datos.`
        });
      } else if (res.errors > 0) {
        setFeedbackMessage({
          type: 'error',
          text: `⚠ Se procesaron con observación ${res.errors} movimientos offline.`
        });
      }
    } finally {
      setIsSyncingQueue(false);
    }
  };

  // Ejecutar ajuste de stock atómico (delta incremental)
  const handleCommitAdjustment = async (deltaToApply: number, actionName?: string) => {
    if (!resolvedCell || !scannedArticleId) {
      setFeedbackMessage({ type: 'error', text: 'Selecciona una ubicación y producto primero.' });
      playSound('ERROR');
      return;
    }

    if (deltaToApply < 0 && Math.abs(deltaToApply) > currentCellStock) {
      setFeedbackMessage({ 
        type: 'error', 
        text: `Saldo insuficiente en celda. No puedes restar ${Math.abs(deltaToApply)} cuando hay ${currentCellStock}.` 
      });
      playSound('ERROR');
      return;
    }

    setIsSubmitting(true);
    setFeedbackMessage(null);

    const txType = actionName || (deltaToApply > 0 ? 'SCAN_IN' : 'SCAN_OUT');
    const res = await adjustCellStockAtomic(
      resolvedCell.id,
      scannedArticleId.trim().toUpperCase(),
      deltaToApply,
      txType,
      `Pistola Operador - ${resolvedCell.rackName} (F${resolvedCell.row + 1}, C${resolvedCell.col + 1})`
    );

    setIsSubmitting(false);

    if (res.success) {
      playSound('SUCCESS');
      const newBal = res.newQuantity ?? (currentCellStock + deltaToApply);
      
      if (res.isOffline) {
        setFeedbackMessage({ 
          type: 'info', 
          text: `⚡ Guardado en COLA OFFLINE (${deltaToApply > 0 ? '+' : ''}${deltaToApply} un.). Se sincronizará automáticamente al volver la red.` 
        });
      } else {
        setFeedbackMessage({ 
          type: 'success', 
          text: `¡Registrado! ${deltaToApply > 0 ? '+' : ''}${deltaToApply} unidades. Nuevo saldo en celda: ${newBal}` 
        });
      }

      // Actualizar conteo directo
      setDirectCountInput(String(newBal));

      // Actualizar array de ubicaciones locales de forma reactiva
      setArticleLocations(prev => prev.map(loc => {
        if (loc.rackName === resolvedCell.rackName && loc.row === resolvedCell.row && loc.col === resolvedCell.col) {
          return { ...loc, quantity: newBal };
        }
        return loc;
      }));

      // Añadir al historial reciente de la sesión
      const newHistoryItem: ScanHistoryItem = {
        id: `${Date.now()}`,
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
        cellLocation: `${resolvedCell.rackName} (F${resolvedCell.row + 1}, C${resolvedCell.col + 1})`,
        articleId: scannedArticleId.trim().toUpperCase(),
        articleDescription: currentArticle?.description || 'Artículo',
        delta: deltaToApply,
        newBalance: newBal,
        status: 'SUCCESS',
        actionType: txType
      };
      setHistory(prev => [newHistoryItem, ...prev.slice(0, 9)]);
      setQuantityDelta(1);
    } else {
      playSound('ERROR');
      logger.error('OPERATOR_SCAN', `Fallo en ajuste de stock: ${res.error}`, {
        cellId: resolvedCell.id,
        rackName: resolvedCell.rackName,
        articleId: scannedArticleId,
        delta: deltaToApply,
      });
      setFeedbackMessage({ type: 'error', text: `Error de servidor: ${res.error}` });
    }
  };

  // Conteo Físico Directo en Celda (Fijar saldo exacto contado)
  const handleDirectCountSubmit = async () => {
    if (directCountInput === '' || isNaN(Number(directCountInput))) {
      setFeedbackMessage({ type: 'error', text: 'Ingresa un número válido para el conteo físico.' });
      return;
    }
    const counted = Math.max(0, parseInt(directCountInput, 10));
    const delta = counted - currentCellStock;

    if (delta === 0) {
      setFeedbackMessage({ 
        type: 'info', 
        text: `El conteo (${counted} pzas) coincide exactamente con el saldo actual en celda. No se requieren ajustes.` 
      });
      playSound('SUCCESS');
      return;
    }

    await handleCommitAdjustment(delta, 'AUDIT_ADJUST');
  };

  // Reiniciar flujo para escanear siguiente artículo
  const handleReset = () => {
    setStep(1);
    setScannedArticleId('');
    setArticleLocations([]);
    setSelectedLocation(null);
    setResolvedCell(null);
    setScannerInputValue('');
    setDirectCountInput('');
    setQuantityDelta(1);
    setFeedbackMessage(null);
    if (inputRef.current) {
      inputRef.current.focus();
    }
  };

  // Abrir Ficha 360° en la pestaña solicitada
  const handleOpenArticle360 = (tab: 'SUMMARY' | 'PHYSICAL_COUNT' = 'SUMMARY') => {
    if (!scannedArticleId) return;
    openArticle360(scannedArticleId.trim().toUpperCase(), tab);
  };

  // Ordenar ubicaciones: sucursal activa primero
  const sortedLocations = useMemo(() => {
    if (!articleLocations || articleLocations.length === 0) return [];
    return [...articleLocations].sort((a, b) => {
      if (a.branchId === activeBranchId && b.branchId !== activeBranchId) return -1;
      if (a.branchId !== activeBranchId && b.branchId === activeBranchId) return 1;
      return a.rackName.localeCompare(b.rackName);
    });
  }, [articleLocations, activeBranchId]);

  return (
    <div className="flex flex-col h-full w-full bg-slate-900 text-white select-none">
      
      {/* Top Header / Status Bar */}
      <div className="flex items-center justify-between px-4 py-3 bg-slate-950 border-b border-slate-800">
        <div className="flex items-center gap-2">
          <div className="p-2 bg-blue-600/30 text-blue-400 rounded-lg">
            <Smartphone size={20} />
          </div>
          <div>
            <h2 className="text-base font-black tracking-tight flex items-center gap-2">
              Modo Pistola 
              {offlineQueueCount > 0 ? (
                <button
                  onClick={handleManualSyncQueue}
                  disabled={isSyncingQueue || !isOnline}
                  className="text-[10px] bg-amber-500/20 text-amber-300 hover:bg-amber-500/30 active:scale-95 px-2 py-0.5 rounded-full border border-amber-500/40 font-mono font-bold flex items-center gap-1 transition-all"
                  title={isOnline ? "Haz clic para sincronizar movimientos offline pendientes" : "Sin conexión a internet"}
                >
                  {isSyncingQueue ? (
                    <RefreshCw size={10} className="animate-spin" />
                  ) : (
                    <WifiOff size={10} />
                  )}
                  {offlineQueueCount} PENDIENTE{offlineQueueCount > 1 ? 'S' : ''} {isOnline ? '• SINCRONIZAR' : '(OFFLINE)'}
                </button>
              ) : isOnline ? (
                <span className="text-[10px] bg-emerald-500/20 text-emerald-400 px-2 py-0.5 rounded-full border border-emerald-500/30 font-mono font-bold flex items-center gap-1">
                  <Wifi size={10} /> ONLINE RLS
                </span>
              ) : (
                <span className="text-[10px] bg-slate-700 text-slate-300 px-2 py-0.5 rounded-full border border-slate-600 font-mono font-bold flex items-center gap-1">
                  <WifiOff size={10} /> SIN CONEXIÓN
                </span>
              )}
              {discrepancyCount > 0 && (
                <button
                  onClick={() => setShowDiscrepancyModal(true)}
                  className="text-[10px] bg-rose-500/20 text-rose-300 hover:bg-rose-500/30 px-2 py-0.5 rounded-full border border-rose-500/40 font-mono font-bold flex items-center gap-1 transition-all animate-pulse"
                  title="Existen discrepancias físicas de stock pendientes de conciliación"
                >
                  <ShieldAlert size={10} />
                  {discrepancyCount} DISCREPANCIA{discrepancyCount > 1 ? 'S' : ''}
                </button>
              )}
            </h2>
            <p className="text-[11px] text-slate-400">
              Terminal móvil para piso de almacén
              {lastScanSource && (
                <span className="ml-2 font-mono text-[10px] text-emerald-400 bg-emerald-500/10 px-1.5 py-0.2 rounded border border-emerald-500/30">
                  {lastScanSource === 'HID_WEDGE' ? '⚡ Láser USB/BT' : lastScanSource === 'ZEBRA_DATAWEDGE' ? '🦓 Zebra DataWedge' : 'Simulador'}
                </span>
              )}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button 
            onClick={() => setShowPickingModal(true)}
            className="p-2 rounded-lg border border-blue-500/40 bg-blue-500/20 text-blue-300 hover:bg-blue-500/30 flex items-center gap-1 text-xs font-bold transition-all shadow-sm"
            title="Ruta de Picking Optimizada"
          >
            <Route size={16} />
            <span className="hidden sm:inline">Picking</span>
          </button>
          <button 
            onClick={() => setSoundEnabled(!soundEnabled)}
            className={`p-2 rounded-lg border ${soundEnabled ? 'border-blue-500/50 bg-blue-500/20 text-blue-400' : 'border-slate-700 bg-slate-800 text-slate-500'}`}
            title="Activar/Silenciar sonido de escaneo"
          >
            {soundEnabled ? <Volume2 size={18} /> : <VolumeX size={18} />}
          </button>
          <button 
            onClick={handleReset}
            className="p-2 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 text-slate-300"
            title="Reiniciar flujo de escaneo"
          >
            <RotateCcw size={18} />
          </button>
        </div>
      </div>

      {/* Main Workflow Body */}
      <div className="flex-1 overflow-y-auto p-4 max-w-xl mx-auto w-full space-y-4">
        
        {/* Step Progression Tabs */}
        <div className="grid grid-cols-3 gap-2 text-center text-xs font-bold">
          <div 
            onClick={() => { setStep(1); }}
            className={`p-2.5 rounded-xl border flex flex-col items-center gap-1 cursor-pointer transition-all ${
              step === 1 
                ? 'border-blue-500 bg-blue-600/20 text-blue-300 ring-2 ring-blue-500/30' 
                : scannedArticleId 
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400' 
                : 'border-slate-800 bg-slate-800/40 text-slate-500'
            }`}
          >
            <span className="text-[10px] uppercase tracking-wider">1. Artículo</span>
            <Package size={16} />
          </div>

          <div 
            onClick={() => { if (scannedArticleId) setStep(2); }}
            className={`p-2.5 rounded-xl border flex flex-col items-center gap-1 cursor-pointer transition-all ${
              step === 2 
                ? 'border-blue-500 bg-blue-600/20 text-blue-300 ring-2 ring-blue-500/30' 
                : articleLocations.length > 0 
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400' 
                : 'border-slate-800 bg-slate-800/40 text-slate-500'
            }`}
          >
            <span className="text-[10px] uppercase tracking-wider">2. Ubicación</span>
            <MapPin size={16} />
          </div>

          <div 
            onClick={() => { if (selectedLocation) setStep(3); }}
            className={`p-2.5 rounded-xl border flex flex-col items-center gap-1 cursor-pointer transition-all ${
              step === 3 
                ? 'border-blue-500 bg-blue-600/20 text-blue-300 ring-2 ring-blue-500/30' 
                : 'border-slate-800 bg-slate-800/40 text-slate-500'
            }`}
          >
            <span className="text-[10px] uppercase tracking-wider">3. Conteo / Ajuste</span>
            <ScanBarcode size={16} />
          </div>
        </div>

        {/* Feedback Alert Banner */}
        {feedbackMessage && (
          <div className={`p-3.5 rounded-xl flex items-center gap-2.5 text-xs font-medium border ${
            feedbackMessage.type === 'success' ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300' :
            feedbackMessage.type === 'error' ? 'bg-red-500/20 border-red-500/40 text-red-300' :
            'bg-blue-500/20 border-blue-500/40 text-blue-300'
          }`}>
            {feedbackMessage.type === 'success' ? <CheckCircle2 size={18} className="flex-shrink-0" /> : <AlertCircle size={18} className="flex-shrink-0" />}
            <span className="flex-1">{feedbackMessage.text}</span>
          </div>
        )}

        {/* STEP 1: ESCANEAR ARTÍCULO / PRODUCTO (POR DEFECTO) */}
        <div className={`p-4 rounded-2xl border transition-all ${step === 1 ? 'border-blue-500 bg-slate-800/80 shadow-lg ring-1 ring-blue-500/40' : 'border-slate-800 bg-slate-800/30'}`}>
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-2">
              <Package size={16} className="text-blue-400" />
              1. Escanear Artículo / SKU
            </span>
            {scannedArticleId && (
              <span className="text-[11px] font-mono text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/30">
                IDENTIFICADO
              </span>
            )}
          </div>

          <div className="space-y-3">
            <div className="relative">
              <input 
                ref={inputRef}
                type="text" 
                placeholder="Escanea con láser o escribe SKU..."
                className="scanner-input w-full p-3.5 bg-slate-950 border border-slate-700 rounded-xl text-base font-mono font-bold text-amber-300 placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
                value={scannerInputValue}
                onChange={e => setScannerInputValue(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') handleBarcodeScanned(scannerInputValue);
                }}
                autoFocus
              />
            </div>

            <div className="flex gap-2">
              <button
                onClick={() => handleBarcodeScanned(scannerInputValue)}
                disabled={!scannerInputValue.trim()}
                className="flex-1 bg-blue-600 hover:bg-blue-500 disabled:opacity-40 py-2.5 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 shadow-sm active:scale-95 transition-all"
              >
                Buscar Ubicación
                <ArrowRight size={14} />
              </button>
              <button
                onClick={() => { setCameraMode('ARTICLE'); setShowCamera(true); }}
                className="bg-slate-800 hover:bg-slate-700 p-2.5 px-3 rounded-xl border border-slate-700 text-slate-300 flex items-center gap-1 text-xs font-bold active:scale-95 transition-all"
                title="Abrir cámara del dispositivo"
              >
                <Camera size={16} />
                Cámara
              </button>
            </div>
          </div>
        </div>

        {/* STEP 2 & 3: ARTÍCULO IDENTIFICADO, UBICACIONES Y ACCESO A CONTEO / 360° */}
        {scannedArticleId && (
          <div className="space-y-4 animate-in fade-in duration-200">
            
            {/* Tarjeta Resumen del Producto */}
            <div className="p-4 rounded-2xl bg-gradient-to-br from-slate-900 to-slate-950 border border-slate-700 shadow-xl space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xl font-black font-mono text-amber-400 tracking-tight">
                      {currentArticle?.id}
                    </span>
                    <span className="text-[10px] font-bold bg-blue-500/20 text-blue-300 px-2 py-0.5 rounded-full border border-blue-500/30">
                      Catálogo
                    </span>
                  </div>
                  <p className="text-xs text-slate-200 font-medium mt-1 leading-snug break-words whitespace-normal">
                    {currentArticle?.description}
                  </p>
                </div>

                <div className="flex items-center gap-1">
                  <button 
                    type="button"
                    onClick={() => {
                      if (!currentArticle) return;
                      printLocationLabels([{
                        barcodeLocation: currentArticle.id,
                        codeText: currentArticle.id,
                        description: currentArticle.description,
                        articleId: currentArticle.id,
                        articleDescription: currentArticle.description,
                      }]);
                    }}
                    className="p-2 text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 rounded-lg border border-slate-700"
                    title="Imprimir etiqueta térmica del producto"
                  >
                    <Printer size={15} />
                  </button>
                  <button 
                    type="button"
                    onClick={() => {
                      if (!currentArticle) return;
                      downloadLabelsZpl([{
                        barcodeLocation: currentArticle.id,
                        codeText: currentArticle.id,
                        description: currentArticle.description,
                        articleId: currentArticle.id,
                        articleDescription: currentArticle.description,
                      }], `sku_${currentArticle.id}.zpl`);
                    }}
                    className="p-2 text-blue-300 hover:text-white bg-blue-900/40 hover:bg-blue-800/60 rounded-lg border border-blue-700/50"
                    title="Descargar ZPL del SKU"
                  >
                    <Download size={14} />
                  </button>
                  <button 
                    onClick={handleReset}
                    className="p-2 text-slate-400 hover:text-slate-200 bg-slate-800 hover:bg-slate-700 rounded-lg border border-slate-700 text-xs font-bold"
                    title="Escanear otro producto"
                  >
                    <RotateCcw size={15} />
                  </button>
                </div>
              </div>

              {/* Métricas Rápidas de Stock */}
              <div className="grid grid-cols-2 gap-2 pt-1 border-t border-slate-800 text-xs">
                <div className="bg-slate-800/40 p-2 rounded-xl border border-slate-800">
                  <span className="text-[10px] text-slate-400 uppercase tracking-wider block">Stock Teórico Sistema</span>
                  <span className="text-base font-black font-mono text-white">{theoreticalTotalStock.toLocaleString()} pzas</span>
                </div>
                <div className="bg-slate-800/40 p-2 rounded-xl border border-slate-800">
                  <span className="text-[10px] text-slate-400 uppercase tracking-wider block">Celdas en Almacén</span>
                  <span className="text-base font-black font-mono text-emerald-400">{articleLocations.length} ubicaciones</span>
                </div>
              </div>

              {/* BOTONES PRINCIPALES DE ACCIÓN 360° Y CONTEO */}
              <div className="grid grid-cols-2 gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => handleOpenArticle360('PHYSICAL_COUNT')}
                  className="p-3 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white rounded-xl font-black text-xs flex flex-col items-center justify-center gap-1 shadow-lg active:scale-95 transition-all border border-emerald-400/30"
                >
                  <div className="flex items-center gap-1.5">
                    <ClipboardCheck size={16} />
                    <span className="tracking-wide uppercase">Conteo Físico 360°</span>
                  </div>
                  <span className="text-[10px] font-normal text-emerald-100 opacity-90">Auditoría / Comparativa</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleOpenArticle360('SUMMARY')}
                  className="p-3 bg-slate-800 hover:bg-slate-700 text-blue-300 rounded-xl font-bold text-xs flex flex-col items-center justify-center gap-1 border border-blue-500/30 shadow-md active:scale-95 transition-all"
                >
                  <div className="flex items-center gap-1.5">
                    <ExternalLink size={15} />
                    <span className="tracking-wide uppercase">Ficha 360°</span>
                  </div>
                  <span className="text-[10px] font-normal text-slate-400">Kardex, CAD, Fotos</span>
                </button>
              </div>
            </div>

            {/* SECCIÓN 2: UBICACIONES FÍSICAS EN BODEGA */}
            <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                  <MapPin size={15} className="text-blue-400" />
                  Ubicación Física en Racks ({articleLocations.length})
                </span>
                {articleLocations.length > 0 && (
                  <span className="text-[10px] font-mono text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/30 font-bold">
                    {articleLocations.reduce((sum, l) => sum + (l.quantity || 0), 0)} pzas en racks
                  </span>
                )}
              </div>

              {articleLocations.length === 0 ? (
                <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs space-y-2">
                  <div className="flex items-center gap-2 font-bold">
                    <AlertCircle size={16} className="text-amber-400 shrink-0" />
                    <span>Artículo sin ubicación en los racks de esta sucursal</span>
                  </div>
                  <p className="text-[11px] text-amber-200/80 leading-relaxed">
                    Este producto no tiene celdas registradas en el plano CAD. Puedes escanear el código de barras de una celda para colocarlo e inventariarlo aquí.
                  </p>
                  <div className="pt-1">
                    <button
                      onClick={() => { setCameraMode('CELL'); setShowCamera(true); }}
                      className="px-3 py-1.5 bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-500/40 rounded-lg text-xs font-bold flex items-center gap-1.5 active:scale-95 transition-all"
                    >
                      <Camera size={14} />
                      Escanear Celda Destino con Cámara
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  {sortedLocations.map((loc, idx) => {
                    const isSelected = selectedLocation?.rackName === loc.rackName && selectedLocation?.row === loc.row && selectedLocation?.col === loc.col;
                    return (
                      <div 
                        key={`${loc.rackId}-${loc.row}-${loc.col}-${idx}`}
                        className={`p-3.5 rounded-xl border transition-all ${
                          isSelected 
                            ? 'bg-blue-900/30 border-blue-500 shadow-md ring-1 ring-blue-500/50' 
                            : 'bg-slate-900/90 border-slate-800 hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="text-base font-black text-white flex items-center gap-1">
                                <Box size={16} className="text-blue-400" />
                                {loc.rackName}
                              </span>
                              <span className="text-[10px] font-mono bg-slate-800 text-slate-300 px-1.5 py-0.5 rounded">
                                F{loc.row + 1} • C{loc.col + 1}
                              </span>
                              {loc.branchId === activeBranchId && (
                                <span className="text-[9px] font-bold bg-emerald-500/20 text-emerald-300 px-1.5 py-0.2 rounded border border-emerald-500/30">
                                  Esta Sucursal
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-400 mt-0.5">
                              {loc.roomName} (Piso {loc.level}) • {loc.branchName}
                            </p>
                            <p className="text-[10px] font-mono text-blue-400 mt-0.5">
                              {loc.cellBarcode || `RACK-${loc.rackName}-R${loc.row + 1}-C${loc.col + 1}`}
                            </p>
                          </div>

                          <div className="text-right flex flex-col items-end">
                            <span className="text-lg font-black font-mono text-emerald-400">
                              {loc.quantity || 0}
                            </span>
                            <span className="text-[10px] text-slate-400 font-medium">pzas en celda</span>
                          </div>
                        </div>

                        {/* Botón para seleccionar y operar en esta celda */}
                        <div className="flex items-center justify-between gap-2 mt-3 pt-2.5 border-t border-slate-800/80">
                          <button
                            type="button"
                            onClick={() => handleSelectLocation(loc)}
                            className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
                              isSelected 
                                ? 'bg-blue-600 text-white shadow-sm' 
                                : 'bg-slate-800 hover:bg-slate-700 text-blue-300 border border-slate-700'
                            }`}
                          >
                            {isSelected ? <Check size={14} /> : <ScanBarcode size={14} />}
                            <span>{isSelected ? 'Celda Activa para Ajuste' : 'Seleccionar para Ajuste / Conteo'}</span>
                          </button>

                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                printLocationLabels([{
                                  barcodeLocation: loc.cellBarcode || `LOC-${loc.branchId}-${loc.rackName}-R${loc.row + 1}-C${loc.col + 1}`,
                                  branchName: loc.branchName,
                                  rackName: loc.rackName,
                                  row: loc.row + 1,
                                  col: loc.col + 1,
                                  articleId: scannedArticleId,
                                  articleDescription: currentArticle?.description,
                                }]);
                              }}
                              className="p-1.5 text-slate-400 hover:text-white bg-slate-800 hover:bg-slate-700 rounded-lg border border-slate-700"
                              title="Imprimir etiqueta de esta celda"
                            >
                              <Printer size={13} />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                downloadLabelsZpl([{
                                  barcodeLocation: loc.cellBarcode || `LOC-${loc.branchId}-${loc.rackName}-R${loc.row + 1}-C${loc.col + 1}`,
                                  branchName: loc.branchName,
                                  rackName: loc.rackName,
                                  row: loc.row + 1,
                                  col: loc.col + 1,
                                  articleId: scannedArticleId,
                                  articleDescription: currentArticle?.description,
                                }], `celda_${loc.rackName}_r${loc.row + 1}_c${loc.col + 1}.zpl`);
                              }}
                              className="p-1.5 text-blue-300 hover:text-white bg-blue-900/40 hover:bg-blue-800/60 rounded-lg border border-blue-700/50"
                              title="Descargar ZPL de esta celda"
                            >
                              <Download size={13} />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* SECCIÓN 3: CONTEO FÍSICO DIRECTO Y AJUSTE RÁPIDO EN CELDA */}
            {resolvedCell && (
              <div className="p-4 rounded-2xl border border-blue-500/60 bg-slate-800 shadow-xl space-y-4 animate-in fade-in duration-200">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                    <ScanBarcode size={16} className="text-blue-400" />
                    3. Ajuste & Conteo en Celda: {resolvedCell.rackName} (F{resolvedCell.row + 1}, C{resolvedCell.col + 1})
                  </span>
                  <span className="text-xs font-mono font-bold text-white bg-slate-900 px-2 py-0.5 rounded border border-slate-700">
                    Saldo: <strong className="text-emerald-400">{currentCellStock}</strong> pzas
                  </span>
                </div>

                {/* Conteo Físico Directo (Fijar Existencia Observada) */}
                <div className="p-3 bg-slate-900 rounded-xl border border-slate-700/80 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-slate-300 flex items-center gap-1.5">
                      <ClipboardCheck size={15} className="text-emerald-400" />
                      Fijar Conteo Físico Real en Celda
                    </span>
                    <span className="text-[11px] text-slate-400">Calcula diferencia automática</span>
                  </div>
                  <div className="flex gap-2">
                    <input 
                      type="number"
                      min="0"
                      placeholder="Cantidad física contada..."
                      className="w-36 p-2.5 bg-slate-950 border border-slate-700 rounded-xl text-center font-bold text-base text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                      value={directCountInput}
                      onChange={e => setDirectCountInput(e.target.value)}
                    />
                    <button
                      type="button"
                      onClick={handleDirectCountSubmit}
                      disabled={isSubmitting || directCountInput === ''}
                      className="flex-1 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 py-2.5 px-3 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 shadow-sm active:scale-95 transition-all text-white"
                    >
                      <Check size={15} />
                      <span>Establecer Conteo Físico</span>
                    </button>
                  </div>
                </div>

                {/* Botones de Ajuste Rápido Táctil */}
                <div className="space-y-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 block">
                    Ajuste Rápido (+ / -)
                  </span>
                  <div className="grid grid-cols-3 gap-2.5">
                    <button 
                      onClick={() => handleCommitAdjustment(1)}
                      disabled={isSubmitting}
                      className="py-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 active:scale-95 font-black text-base flex flex-col items-center justify-center gap-0.5 shadow-md transition-all"
                    >
                      <span>+1</span>
                      <span className="text-[9px] font-medium opacity-80 uppercase">Entrada</span>
                    </button>
                    <button 
                      onClick={() => handleCommitAdjustment(5)}
                      disabled={isSubmitting}
                      className="py-3.5 rounded-xl bg-emerald-700 hover:bg-emerald-600 active:scale-95 font-black text-base flex flex-col items-center justify-center gap-0.5 shadow-md transition-all"
                    >
                      <span>+5</span>
                      <span className="text-[9px] font-medium opacity-80 uppercase">Caja</span>
                    </button>
                    <button 
                      onClick={() => handleCommitAdjustment(10)}
                      disabled={isSubmitting}
                      className="py-3.5 rounded-xl bg-emerald-800 hover:bg-emerald-700 active:scale-95 font-black text-base flex flex-col items-center justify-center gap-0.5 shadow-md transition-all"
                    >
                      <span>+10</span>
                      <span className="text-[9px] font-medium opacity-80 uppercase">Tarima</span>
                    </button>

                    <button 
                      onClick={() => handleCommitAdjustment(-1)}
                      disabled={isSubmitting || currentCellStock < 1}
                      className="py-3.5 rounded-xl bg-red-600 hover:bg-red-500 disabled:opacity-30 active:scale-95 font-black text-base flex flex-col items-center justify-center gap-0.5 shadow-md transition-all"
                    >
                      <span>-1</span>
                      <span className="text-[9px] font-medium opacity-80 uppercase">Salida</span>
                    </button>
                    <button 
                      onClick={() => handleCommitAdjustment(-5)}
                      disabled={isSubmitting || currentCellStock < 5}
                      className="py-3.5 rounded-xl bg-red-700 hover:bg-red-600 disabled:opacity-30 active:scale-95 font-black text-base flex flex-col items-center justify-center gap-0.5 shadow-md transition-all"
                    >
                      <span>-5</span>
                      <span className="text-[9px] font-medium opacity-80 uppercase">Salida x5</span>
                    </button>
                    <button 
                      onClick={() => handleCommitAdjustment(-10)}
                      disabled={isSubmitting || currentCellStock < 10}
                      className="py-3.5 rounded-xl bg-red-800 hover:bg-red-700 disabled:opacity-30 active:scale-95 font-black text-base flex flex-col items-center justify-center gap-0.5 shadow-md transition-all"
                    >
                      <span>-10</span>
                      <span className="text-[9px] font-medium opacity-80 uppercase">Salida x10</span>
                    </button>
                  </div>
                </div>

                {/* Custom Quantity Input */}
                <div className="pt-2 border-t border-slate-700 flex items-center gap-2">
                  <input 
                    type="number"
                    min="1"
                    placeholder="Cant..."
                    className="w-24 p-2.5 bg-slate-950 border border-slate-700 rounded-xl text-center font-bold text-base focus:outline-none focus:ring-2 focus:ring-blue-500 text-white"
                    value={quantityDelta}
                    onChange={e => setQuantityDelta(Math.max(1, parseInt(e.target.value) || 1))}
                  />
                  <button 
                    onClick={() => handleCommitAdjustment(quantityDelta)}
                    disabled={isSubmitting}
                    className="flex-1 bg-emerald-600 hover:bg-emerald-500 p-2.5 rounded-xl font-bold text-xs flex items-center justify-center gap-1 active:scale-95 transition-all"
                  >
                    <Plus size={15} /> Entrada ({quantityDelta})
                  </button>
                  <button 
                    onClick={() => handleCommitAdjustment(-quantityDelta)}
                    disabled={isSubmitting || currentCellStock < quantityDelta}
                    className="flex-1 bg-rose-600 hover:bg-rose-500 disabled:opacity-30 p-2.5 rounded-xl font-bold text-xs flex items-center justify-center gap-1 active:scale-95 transition-all"
                  >
                    <Minus size={15} /> Salida ({quantityDelta})
                  </button>
                </div>
              </div>
            )}

          </div>
        )}

        {/* RECENT SCAN HISTORY */}
        {history.length > 0 && (
          <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-2.5">
            <div className="flex items-center justify-between text-xs font-bold text-slate-400">
              <span className="flex items-center gap-1.5">
                <History size={14} className="text-blue-400" />
                Historial de esta Sesión
              </span>
              <span className="text-[10px] text-slate-500">{history.length} movimientos</span>
            </div>

            <div className="space-y-1.5">
              {history.map(item => (
                <div key={item.id} className="p-2.5 rounded-xl bg-slate-900 border border-slate-800/80 flex items-center justify-between text-xs">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-amber-400">{item.articleId}</span>
                      <span className="text-[10px] text-slate-400">{item.cellLocation}</span>
                    </div>
                    <p className="text-[11px] text-slate-400 truncate max-w-[220px]">{item.articleDescription}</p>
                  </div>
                  <div className="text-right">
                    <span className={`font-black font-mono text-sm ${item.delta > 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                      {item.delta > 0 ? `+${item.delta}` : item.delta}
                    </span>
                    <p className="text-[10px] text-slate-500">{item.time}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

      </div>

      {/* Camera Scanner Modal */}
      {showCamera && (
        <CameraScanner
          title={cameraMode === 'ARTICLE' ? "Escanear Código de Barras / SKU de Producto" : "Escanear Código de Celda / Ubicación"}
          onScan={(code) => {
            setShowCamera(false);
            handleBarcodeScanned(code);
          }}
          onClose={() => setShowCamera(false)}
        />
      )}

      {/* Picking Route Optimizer Modal */}
      <PickingRouteModal
        isOpen={showPickingModal}
        onClose={() => setShowPickingModal(false)}
      />

      {/* Discrepancy Modal */}
      <DiscrepancyModal
        isOpen={showDiscrepancyModal}
        onClose={() => setShowDiscrepancyModal(false)}
      />
    </div>
  );
};
