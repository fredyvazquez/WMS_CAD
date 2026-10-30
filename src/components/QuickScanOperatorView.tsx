import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useStore } from '../store/useStore';
import { CameraScanner } from './CameraScanner';
import { PickingRouteModal } from './PickingRouteModal';
import { 
  ScanBarcode, CheckCircle2, AlertCircle, 
  Plus, Minus, Smartphone, MapPin, Package, Camera, 
  RotateCcw, History, ArrowRight, Volume2, VolumeX, Printer,
  Route, Wifi, WifiOff, RefreshCw
} from 'lucide-react';
import { printLocationLabels } from '../utils/barcodeGenerator';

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
}

export const QuickScanOperatorView: React.FC = () => {
  const branches = useStore(state => state.branches);
  const articles = useStore(state => state.articles);
  const adjustCellStockAtomic = useStore(state => state.adjustCellStockAtomic);
  const offlineQueueCount = useStore(state => state.offlineQueueCount);
  const flushOfflineQueueNow = useStore(state => state.flushOfflineQueueNow);

  // Workflow steps: 1 = Scan Cell, 2 = Scan Article, 3 = Adjust Quantity
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [isOnline, setIsOnline] = useState<boolean>(navigator.onLine);
  const [isSyncingQueue, setIsSyncingQueue] = useState(false);
  const [showPickingModal, setShowPickingModal] = useState(false);

  // Scanned location state
  const [scannedCellLocation, setScannedCellLocation] = useState<string>('');
  const [resolvedCell, setResolvedCell] = useState<{
    id: string;
    barcode: string;
    rackName: string;
    row: number;
    col: number;
    branchName: string;
  } | null>(null);

  // Scanned article state
  const [scannedArticleId, setScannedArticleId] = useState<string>('');
  const [quantityDelta, setQuantityDelta] = useState<number>(1);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [feedbackMessage, setFeedbackMessage] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

  // Camera scanner modal
  const [showCamera, setShowCamera] = useState(false);
  const [cameraMode, setCameraMode] = useState<'CELL' | 'ARTICLE'>('CELL');

  // History log
  const [history, setHistory] = useState<ScanHistoryItem[]>([]);

  // Keyboard wedge rapid barcode buffer
  const keyBufferRef = useRef<string>('');
  const lastKeyTimeRef = useRef<number>(0);

  // Sound feedback using Web Audio API
  const playSound = useCallback((type: 'SUCCESS' | 'ERROR') => {
    if (!soundEnabled) return;
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      if (type === 'SUCCESS') {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(850, ctx.currentTime);
        gain.gain.setValueAtTime(0.25, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.12);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.12);
        if ('vibrate' in navigator) navigator.vibrate(80);
      } else {
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(220, ctx.currentTime);
        gain.gain.setValueAtTime(0.3, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.3);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.3);
        if ('vibrate' in navigator) navigator.vibrate([150, 80, 150]);
      }
    } catch {
      // AudioContext unavailable
    }
  }, [soundEnabled]);

  // Article lookup
  const currentArticle = useMemo(() => {
    if (!scannedArticleId) return null;
    const clean = scannedArticleId.trim().toUpperCase();
    return articles.find(a => a.id.trim().toUpperCase() === clean) || {
      id: clean,
      description: 'Artículo nuevo / no catalogado',
      status: 'ACTIVE' as const,
      stock: {}
    };
  }, [articles, scannedArticleId]);

  // Current stock in the resolved cell for this article
  const currentCellStock = useMemo(() => {
    if (!resolvedCell || !currentArticle) return 0;
    for (const b of branches) {
      for (const r of b.rooms) {
        const scanRacks = [...r.racks, ...r.areas.flatMap(a => a.racks)];
        for (const rk of scanRacks) {
          const c = rk.cells?.find(cl => cl.id === resolvedCell.id || (cl as any).barcode_location === resolvedCell.barcode);
          if (c) {
            if (c.items && c.items.length > 0) {
              const it = c.items.find(i => i.articleId.trim().toUpperCase() === currentArticle.id.trim().toUpperCase());
              return it ? it.quantity : 0;
            }
            if (c.articleId && c.articleId.trim().toUpperCase() === currentArticle.id.trim().toUpperCase()) {
              return c.quantity || 0;
            }
          }
        }
      }
    }
    return 0;
  }, [branches, resolvedCell, currentArticle]);

  // Resolver celda por código de barras o formato LOC-...
  const resolveLocationBarcode = useCallback((rawCode: string) => {
    const code = rawCode.trim().toUpperCase();
    for (const b of branches) {
      for (const r of b.rooms) {
        const scanRacks = [...r.racks, ...r.areas.flatMap(a => a.racks)];
        for (const rk of scanRacks) {
          if (!rk.cells) continue;
          for (const c of rk.cells) {
            const barcode = (c as any).barcode_location || `LOC-${b.id}-${rk.name}-R${c.row}-C${c.col}`;
            const cellId = c.id || `${rk.id}-r${c.row}-c${c.col}`;
            
            if (
              barcode.toUpperCase() === code || 
              cellId.toUpperCase() === code ||
              code === `${rk.name}-R${c.row}-C${c.col}`.toUpperCase()
            ) {
              return {
                id: cellId,
                barcode: barcode,
                rackName: rk.name,
                row: c.row,
                col: c.col,
                branchName: b.name
              };
            }
          }
        }
      }
    }
    return null;
  }, [branches]);

  // Procesar código recibido (sea por teclado láser o cámara)
  const handleBarcodeScanned = useCallback((scannedCode: string) => {
    const code = scannedCode.trim();
    if (!code) return;

    if (step === 1) {
      // Escaneando ubicación
      const loc = resolveLocationBarcode(code);
      if (loc) {
        setResolvedCell(loc);
        setScannedCellLocation(loc.barcode);
        setStep(2);
        setFeedbackMessage({ type: 'success', text: `Ubicación identificada: ${loc.rackName} (F${loc.row + 1}, C${loc.col + 1})` });
        playSound('SUCCESS');
      } else {
        setFeedbackMessage({ type: 'error', text: `Código de celda no reconocido: "${code}"` });
        playSound('ERROR');
      }
    } else if (step === 2 || step === 3) {
      // Escaneando producto
      const cleanSku = code.toUpperCase();
      setScannedArticleId(cleanSku);
      setStep(3);
      setFeedbackMessage({ type: 'success', text: `Producto detectado: ${cleanSku}` });
      playSound('SUCCESS');
    }
  }, [step, resolveLocationBarcode, playSound]);

  // Escuchar eventos globales de teclado (Keyboard Wedge de lectores Zebra/Honeywell)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Si el foco está en un input normal y escribe lento, ignorar
      const target = e.target as HTMLElement;
      if (target.tagName === 'INPUT' && (target as HTMLInputElement).type === 'text' && !target.classList.contains('scanner-input')) {
        return;
      }

      const now = Date.now();
      const diff = now - lastKeyTimeRef.current;
      lastKeyTimeRef.current = now;

      if (e.key === 'Enter') {
        if (keyBufferRef.current.length >= 2) {
          const barcode = keyBufferRef.current;
          keyBufferRef.current = '';
          handleBarcodeScanned(barcode);
          e.preventDefault();
        }
      } else if (e.key.length === 1) {
        // Si el tiempo entre teclas es menor a 60ms, es un lector láser enviando caracteres
        if (diff > 120 && keyBufferRef.current.length > 0) {
          keyBufferRef.current = '';
        }
        keyBufferRef.current += e.key;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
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

  // Ejecutar ajuste atómico en Postgres
  const handleCommitAdjustment = async (deltaToApply: number) => {
    if (!resolvedCell || !scannedArticleId) {
      setFeedbackMessage({ type: 'error', text: 'Selecciona ubicación y producto primero.' });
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

    const txType = deltaToApply > 0 ? 'SCAN_IN' : 'SCAN_OUT';
    const res = await adjustCellStockAtomic(
      resolvedCell.id,
      scannedArticleId.trim().toUpperCase(),
      deltaToApply,
      txType,
      `Pistola Operador - ${resolvedCell.rackName}`
    );

    setIsSubmitting(false);

    if (res.success) {
      playSound('SUCCESS');
      const newBal = res.newQuantity ?? (currentCellStock + deltaToApply);
      
      if (res.isOffline) {
        setFeedbackMessage({ 
          type: 'info', 
          text: `⚡ Guardado en COLA OFFLINE (${deltaToApply > 0 ? '+' : ''}${deltaToApply} un.). Se sincronizará automáticamente cuando vuelva la red.` 
        });
      } else {
        setFeedbackMessage({ 
          type: 'success', 
          text: `¡Registrado! ${deltaToApply > 0 ? '+' : ''}${deltaToApply} unidades. Nuevo saldo en celda: ${newBal}` 
        });
      }

      // Añadir al historial reciente
      const newHistoryItem: ScanHistoryItem = {
        id: `${Date.now()}`,
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
        cellLocation: `${resolvedCell.rackName} (F${resolvedCell.row + 1}, C${resolvedCell.col + 1})`,
        articleId: scannedArticleId.trim().toUpperCase(),
        articleDescription: currentArticle?.description || 'Artículo',
        delta: deltaToApply,
        newBalance: newBal,
        status: 'SUCCESS'
      };
      setHistory(prev => [newHistoryItem, ...prev.slice(0, 9)]);

      // Mantener la celda pero listo para escanear siguiente SKU o repetir
      setQuantityDelta(1);
    } else {
      playSound('ERROR');
      setFeedbackMessage({ type: 'error', text: `Error de servidor: ${res.error}` });
    }
  };

  const handleReset = () => {
    setStep(1);
    setResolvedCell(null);
    setScannedCellLocation('');
    setScannedArticleId('');
    setQuantityDelta(1);
    setFeedbackMessage(null);
  };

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
            </h2>
            <p className="text-[11px] text-slate-400">Terminal móvil para piso de almacén</p>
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
          <div className={`p-2.5 rounded-xl border flex flex-col items-center gap-1 ${step === 1 ? 'border-blue-500 bg-blue-600/20 text-blue-300 ring-2 ring-blue-500/30' : resolvedCell ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400' : 'border-slate-800 bg-slate-800/40 text-slate-500'}`}>
            <span className="text-[10px] uppercase tracking-wider">1. Ubicación</span>
            <MapPin size={16} />
          </div>
          <div className={`p-2.5 rounded-xl border flex flex-col items-center gap-1 ${step === 2 ? 'border-blue-500 bg-blue-600/20 text-blue-300 ring-2 ring-blue-500/30' : scannedArticleId ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400' : 'border-slate-800 bg-slate-800/40 text-slate-500'}`}>
            <span className="text-[10px] uppercase tracking-wider">2. Producto</span>
            <Package size={16} />
          </div>
          <div className={`p-2.5 rounded-xl border flex flex-col items-center gap-1 ${step === 3 ? 'border-blue-500 bg-blue-600/20 text-blue-300 ring-2 ring-blue-500/30' : 'border-slate-800 bg-slate-800/40 text-slate-500'}`}>
            <span className="text-[10px] uppercase tracking-wider">3. Ajuste</span>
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

        {/* STEP 1: CELDA / UBICACIÓN */}
        <div className={`p-4 rounded-2xl border transition-all ${step === 1 ? 'border-blue-500 bg-slate-800/80 shadow-lg' : 'border-slate-800 bg-slate-800/30'}`}>
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-2">
              <MapPin size={16} className="text-blue-400" />
              1. Escanear Celda / Ubicación
            </span>
            {resolvedCell && (
              <span className="text-[11px] font-mono text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/30">
                LISTO
              </span>
            )}
          </div>

          {resolvedCell ? (
            <div className="flex items-center justify-between p-3 bg-slate-900 rounded-xl border border-slate-700">
              <div>
                <p className="text-lg font-black text-white">{resolvedCell.rackName}</p>
                <p className="text-xs text-slate-400">
                  Fila {resolvedCell.row + 1} • Columna {resolvedCell.col + 1} • {resolvedCell.branchName}
                </p>
                <p className="text-[11px] font-mono text-blue-400 mt-0.5">{resolvedCell.barcode}</p>
              </div>
              <div className="flex items-center gap-2">
                <button 
                  type="button"
                  onClick={() => {
                    printLocationLabels([{
                      barcodeLocation: resolvedCell.barcode,
                      branchName: resolvedCell.branchName,
                      rackName: resolvedCell.rackName,
                      row: resolvedCell.row + 1,
                      col: resolvedCell.col + 1,
                      articleId: scannedArticleId || undefined,
                      articleDescription: currentArticle?.description || undefined,
                    }]);
                  }}
                  className="text-xs font-bold text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 px-2.5 py-1.5 rounded-lg border border-slate-700 flex items-center gap-1.5 active:scale-95 transition-all shadow-sm"
                  title="Reimprimir etiqueta térmica con código de barras de esta celda"
                >
                  <Printer size={13} className="text-slate-400" />
                  <span>Etiqueta</span>
                </button>
                <button 
                  onClick={() => { setStep(1); setResolvedCell(null); }}
                  className="text-xs font-bold text-blue-400 hover:text-blue-300 p-2"
                >
                  Cambiar
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="relative">
                <input 
                  type="text" 
                  placeholder="Escanea o escribe código (ej. R-A1-R0-C0)..."
                  className="scanner-input w-full p-3.5 bg-slate-950 border border-slate-700 rounded-xl text-sm font-mono text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  value={scannedCellLocation}
                  onChange={e => setScannedCellLocation(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') handleBarcodeScanned(scannedCellLocation);
                  }}
                  autoFocus
                />
              </div>

              <div className="flex gap-2">
                <button
                  onClick={() => handleBarcodeScanned(scannedCellLocation)}
                  className="flex-1 bg-blue-600 hover:bg-blue-500 py-2.5 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5"
                >
                  Confirmar Ubicación
                  <ArrowRight size={14} />
                </button>
                <button
                  onClick={() => { setCameraMode('CELL'); setShowCamera(true); }}
                  className="bg-slate-800 hover:bg-slate-700 p-2.5 px-3 rounded-xl border border-slate-700 text-slate-300 flex items-center gap-1 text-xs font-bold"
                  title="Abrir cámara"
                >
                  <Camera size={16} />
                  Cámara
                </button>
              </div>
            </div>
          )}
        </div>

        {/* STEP 2: ARTÍCULO / SKU */}
        <div className={`p-4 rounded-2xl border transition-all ${step === 2 ? 'border-blue-500 bg-slate-800/80 shadow-lg' : 'border-slate-800 bg-slate-800/30'}`}>
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-2">
              <Package size={16} className="text-blue-400" />
              2. Escanear Producto / SKU
            </span>
            {scannedArticleId && (
              <span className="text-[11px] font-mono text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/30">
                SELECCIONADO
              </span>
            )}
          </div>

          {scannedArticleId ? (
            <div className="p-3 bg-slate-900 rounded-xl border border-slate-700 space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-base font-black font-mono text-amber-400">{currentArticle?.id}</span>
                <button 
                  onClick={() => { setStep(2); setScannedArticleId(''); }}
                  className="text-xs font-bold text-blue-400 hover:text-blue-300"
                >
                  Cambiar
                </button>
              </div>
              <p className="text-xs text-slate-300 line-clamp-2">{currentArticle?.description}</p>
              <div className="flex items-center gap-4 pt-1 text-[11px] text-slate-400">
                <span>Stock en esta celda: <b className="text-white text-sm">{currentCellStock}</b></span>
                {currentArticle?.provider && <span>Prov: {currentArticle.provider}</span>}
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <input 
                type="text" 
                placeholder="Escanea código de barras del producto..."
                className="scanner-input w-full p-3.5 bg-slate-950 border border-slate-700 rounded-xl text-sm font-mono text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
                value={scannedArticleId}
                onChange={e => setScannedArticleId(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') handleBarcodeScanned(scannedArticleId);
                }}
                disabled={!resolvedCell}
              />

              <div className="flex gap-2">
                <button
                  onClick={() => handleBarcodeScanned(scannedArticleId)}
                  disabled={!resolvedCell || !scannedArticleId.trim()}
                  className="flex-1 bg-blue-600 hover:bg-blue-500 disabled:opacity-40 py-2.5 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5"
                >
                  Confirmar Artículo
                  <ArrowRight size={14} />
                </button>
                <button
                  onClick={() => { setCameraMode('ARTICLE'); setShowCamera(true); }}
                  disabled={!resolvedCell}
                  className="bg-slate-800 hover:bg-slate-700 disabled:opacity-40 p-2.5 px-3 rounded-xl border border-slate-700 text-slate-300 flex items-center gap-1 text-xs font-bold"
                  title="Abrir cámara"
                >
                  <Camera size={16} />
                  Cámara
                </button>
              </div>
            </div>
          )}
        </div>

        {/* STEP 3: ACCIONES RÁPIDAS DE AJUSTE (GRANDES BOTONES TÁCTILES) */}
        {step === 3 && resolvedCell && scannedArticleId && (
          <div className="p-4 rounded-2xl border border-blue-500/60 bg-slate-800 shadow-xl space-y-4 animate-fade-in">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-2">
              <ScanBarcode size={16} className="text-blue-400" />
              3. Registrar Movimiento Inmediato
            </span>

            {/* Quick Adjustment Grid */}
            <div className="grid grid-cols-3 gap-2.5">
              <button 
                onClick={() => handleCommitAdjustment(1)}
                disabled={isSubmitting}
                className="py-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 active:scale-95 font-black text-lg flex flex-col items-center justify-center gap-0.5 shadow-md"
              >
                <span>+1</span>
                <span className="text-[10px] font-medium opacity-80">Entrada</span>
              </button>
              <button 
                onClick={() => handleCommitAdjustment(5)}
                disabled={isSubmitting}
                className="py-4 rounded-xl bg-emerald-700 hover:bg-emerald-600 active:scale-95 font-black text-lg flex flex-col items-center justify-center gap-0.5 shadow-md"
              >
                <span>+5</span>
                <span className="text-[10px] font-medium opacity-80">Caja Chica</span>
              </button>
              <button 
                onClick={() => handleCommitAdjustment(10)}
                disabled={isSubmitting}
                className="py-4 rounded-xl bg-emerald-800 hover:bg-emerald-700 active:scale-95 font-black text-lg flex flex-col items-center justify-center gap-0.5 shadow-md"
              >
                <span>+10</span>
                <span className="text-[10px] font-medium opacity-80">Tarima</span>
              </button>

              <button 
                onClick={() => handleCommitAdjustment(-1)}
                disabled={isSubmitting || currentCellStock < 1}
                className="py-4 rounded-xl bg-red-600 hover:bg-red-500 disabled:opacity-30 active:scale-95 font-black text-lg flex flex-col items-center justify-center gap-0.5 shadow-md"
              >
                <span>-1</span>
                <span className="text-[10px] font-medium opacity-80">Salida</span>
              </button>
              <button 
                onClick={() => handleCommitAdjustment(-5)}
                disabled={isSubmitting || currentCellStock < 5}
                className="py-4 rounded-xl bg-red-700 hover:bg-red-600 disabled:opacity-30 active:scale-95 font-black text-lg flex flex-col items-center justify-center gap-0.5 shadow-md"
              >
                <span>-5</span>
                <span className="text-[10px] font-medium opacity-80">Salida x5</span>
              </button>
              <button 
                onClick={() => handleCommitAdjustment(-10)}
                disabled={isSubmitting || currentCellStock < 10}
                className="py-4 rounded-xl bg-red-800 hover:bg-red-700 disabled:opacity-30 active:scale-95 font-black text-lg flex flex-col items-center justify-center gap-0.5 shadow-md"
              >
                <span>-10</span>
                <span className="text-[10px] font-medium opacity-80">Salida x10</span>
              </button>
            </div>

            {/* Custom Quantity Input */}
            <div className="pt-2 border-t border-slate-700 flex items-center gap-2">
              <input 
                type="number"
                min="1"
                placeholder="Cantidad manual..."
                className="w-28 p-2.5 bg-slate-950 border border-slate-700 rounded-xl text-center font-bold text-base focus:outline-none focus:ring-2 focus:ring-blue-500"
                value={quantityDelta}
                onChange={e => setQuantityDelta(Math.max(1, parseInt(e.target.value) || 1))}
              />
              <button 
                onClick={() => handleCommitAdjustment(quantityDelta)}
                disabled={isSubmitting}
                className="flex-1 bg-emerald-600 hover:bg-emerald-500 p-2.5 rounded-xl font-bold text-xs flex items-center justify-center gap-1"
              >
                <Plus size={16} /> Entrada ({quantityDelta})
              </button>
              <button 
                onClick={() => handleCommitAdjustment(-quantityDelta)}
                disabled={isSubmitting || currentCellStock < quantityDelta}
                className="flex-1 bg-rose-600 hover:bg-rose-500 disabled:opacity-30 p-2.5 rounded-xl font-bold text-xs flex items-center justify-center gap-1"
              >
                <Minus size={16} /> Salida ({quantityDelta})
              </button>
            </div>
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
          title={cameraMode === 'CELL' ? "Escanear Código de Celda / Ubicación" : "Escanear Código de Producto / SKU"}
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
    </div>
  );
};
