import React, { useState, useEffect, useMemo } from 'react';
import { 
  X, Activity, Radio, Database, CloudUpload, RotateCcw, 
  CheckCircle2, AlertTriangle, HardDrive, 
  Layers, Package, ArrowUpRight, RefreshCw, 
  ShieldCheck, Server, AlertCircle, Check, Info,
  Terminal, Bug, Download, Smartphone,
  Search, Camera, Image as ImageIcon
} from 'lucide-react';
import { useStore } from '../store/useStore';
import { getRealtimeTelemetry, initRealtimeSync, disconnectRealtimeSync } from '../lib/realtime';
import { checkRealConnectivity } from '../utils/offlineQueue';
import { idbGetAllArticleMetadata } from '../lib/idbStorage';
import { syncLocalMetadataToCloudWithProgress, reconcileLocalMetadataWithCloud, type MetadataSyncProgress } from '../utils/articleMetadataDb';
import type { PendingSyncAnalysis, SystemLog, LogLevel, ArticleMetadata } from '../types';
import { logger } from '../lib/logger';
import { useModalClose } from '../hooks/useModalClose';

interface SyncDiagnosticsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenColorCatalog?: () => void;
}

export const SyncDiagnosticsModal: React.FC<SyncDiagnosticsModalProps> = ({ 
  isOpen, 
  onClose,
  onOpenColorCatalog
}) => {
  const { backdropProps, contentProps } = useModalClose({
    id: 'sync-diagnostics-modal',
    isOpen,
    onClose,
  });

  const {
    branches,
    articles,
    syncStatus,
    isCloudLoading,
    lastSyncError,
    hasPendingLocalChanges,
    offlineQueueCount,
    saveToCloud,
    loadFromCloud,
    flushOfflineQueueNow,
    consolidateSyncStatus,
    getPendingDiffDetails,
    currentUserRole,
    userBranchScope
  } = useStore();

  const [activeTab, setActiveTab] = useState<'overview' | 'changes' | 'network' | 'storage' | 'logs'>('overview');
  const [analysis, setAnalysis] = useState<PendingSyncAnalysis | null>(null);
  const [telemetry, setTelemetry] = useState(getRealtimeTelemetry());
  const [httpPingMs, setHttpPingMs] = useState<number | null>(null);
  const [isPinging, setIsPinging] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [actionFeedback, setActionFeedback] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);
  const [systemLogs, setSystemLogs] = useState<SystemLog[]>([]);
  const [logLevelFilter, setLogLevelFilter] = useState<'ALL' | LogLevel>('ALL');
  const [localPhotos, setLocalPhotos] = useState<ArticleMetadata[]>([]);
  const [changesFilter, setChangesFilter] = useState<'ALL' | 'CELLS' | 'RACKS' | 'PHOTOS' | 'QUEUE'>('ALL');
  const [changesSearch, setChangesSearch] = useState('');
  const [photoSyncProgress, setPhotoSyncProgress] = useState<MetadataSyncProgress | null>(null);
  const [photoSyncLog, setPhotoSyncLog] = useState<MetadataSyncProgress[]>([]);


  // Suscribirse al logger central para inspección en tiempo real
  useEffect(() => {
    if (!isOpen) return;
    const unsubscribe = logger.subscribe((logs) => {
      setSystemLogs(logs);
    });
    return unsubscribe;
  }, [isOpen]);

  // Actualizar telemetría y análisis periódicamente mientras el modal esté abierto
  useEffect(() => {
    if (!isOpen) return;

    const refreshData = () => {
      setAnalysis(getPendingDiffDetails());
      setTelemetry(getRealtimeTelemetry());
    };

    refreshData();
    const interval = setInterval(refreshData, 1500);
    return () => clearInterval(interval);
  }, [isOpen, getPendingDiffDetails]);

  // Cargar fotos y metadatos locales desde IndexedDB
  const refreshLocalPhotos = async () => {
    try {
      const meta = await idbGetAllArticleMetadata();
      setLocalPhotos((meta || []).filter(m => Boolean((m.images && m.images.length > 0) || m.notes || m.physical_audit?.notes)));
    } catch (e) {
      console.warn('Error al leer fotos locales de IndexedDB:', e);
    }
  };

  useEffect(() => {
    if (isOpen) {
      measureHttpPing();
      reconcileLocalMetadataWithCloud()
        .then(() => refreshLocalPhotos())
        .catch(() => refreshLocalPhotos());
    }
  }, [isOpen]);


  const measureHttpPing = async () => {
    setIsPinging(true);
    const start = performance.now();
    try {
      const ok = await checkRealConnectivity();
      const elapsed = Math.round(performance.now() - start);
      setHttpPingMs(ok ? elapsed : null);
    } catch {
      setHttpPingMs(null);
    } finally {
      setIsPinging(false);
    }
  };

  const handleSyncNow = async () => {
    setIsSyncing(true);
    setActionFeedback(null);
    setPhotoSyncProgress(null);
    setPhotoSyncLog([]);
    try {
      // 1. Sincronizar fotos con progreso por artículo
      let photosSynced = 0;
      let photosSkipped = 0;
      let photosError = 0;
      await syncLocalMetadataToCloudWithProgress({
        onProgress: (progress: MetadataSyncProgress) => {
          setPhotoSyncProgress(progress);
          setPhotoSyncLog(prev => {
            // Solo agregar al log cuando tiene articleId (es un artículo específico, no fase global)
            if (progress.currentArticleId && progress.status !== 'reconciling') {
              const last = prev[prev.length - 1];
              // Reemplazar la entrada previa del mismo artículo si existe al final
              if (last?.currentArticleId === progress.currentArticleId) {
                return [...prev.slice(0, -1), progress];
              }
              return [...prev, progress];
            }
            return prev;
          });
          if (progress.status === 'completed') {
            photosSynced = progress.syncedCount;
            photosSkipped = progress.skippedSyncedCount;
            photosError = progress.failedCount;
          }
        }
      });


      // 2. Cola offline y guardado en nube
      const queueRes = await flushOfflineQueueNow();
      const cloudRes = await saveToCloud();

      if (cloudRes.success) {
        setActionFeedback({
          type: 'success',
          message: `¡Sincronización completada! ${queueRes.processed > 0 ? `${queueRes.processed} transacción(es) · ` : ''}${photosSynced > 0 ? `${photosSynced} foto(s) subidas · ` : ''}${photosSkipped > 0 ? `${photosSkipped} ya respaldadas · ` : ''}${photosError > 0 ? `${photosError} error(es) · ` : ''}Datos guardados en PostgreSQL.`
        });
        setAnalysis(getPendingDiffDetails());
        setTelemetry(getRealtimeTelemetry());
        await refreshLocalPhotos();
      } else {
        setActionFeedback({
          type: 'error',
          message: `Error al guardar layout: ${cloudRes.error || 'Fallo desconocido'}`
        });
      }
    } catch (e: any) {
      setActionFeedback({
        type: 'error',
        message: `Excepción: ${e?.message || e}`
      });
    } finally {
      setIsSyncing(false);
      setPhotoSyncProgress(null);
    }
  };


  const handleExportPendingJson = () => {
    const payload = {
      exportDate: new Date().toISOString(),
      summary: {
        totalRacksModified: modifiedRacks.length,
        totalCellDiffs: pendingCellDiffs.length,
        totalOfflineTransactions: offlineTxs.length,
        totalLocalPhotos: localPhotos.length
      },
      pendingCellDiffs,
      modifiedRacks,
      offlineTransactions: offlineTxs,
      localPhotos: localPhotos.map(p => ({
        article_id: p.article_id,
        photosCount: p.images?.length || 0,
        notes: p.notes || p.physical_audit?.notes,
        updated_at: p.updated_at
      }))
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `cambios_pendientes_wms_${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '_')}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleForceReload = async () => {
    if (!confirm('¿Deseas recargar la versión más reciente desde la nube?\nEsto sobrescribirá cualquier edición local no guardada.')) {
      return;
    }
    setIsSyncing(true);
    setActionFeedback(null);
    try {
      const res = await loadFromCloud({ force: true });
      if (res.success) {
        setActionFeedback({
          type: 'success',
          message: 'Se descargó exitosamente el estado más reciente de la nube.'
        });
        setAnalysis(getPendingDiffDetails());
      } else {
        setActionFeedback({
          type: 'error',
          message: `Error al recargar: ${res.error || 'Fallo de red'}`
        });
      }
    } catch (e: any) {
      setActionFeedback({
        type: 'error',
        message: `Excepción: ${e?.message || e}`
      });
    } finally {
      setIsSyncing(false);
    }
  };

  const handleConsolidate = () => {
    consolidateSyncStatus();
    setActionFeedback({
      type: 'success',
      message: 'Estado consolidado al día. Bandera de pendientes limpiada.'
    });
    setAnalysis(getPendingDiffDetails());
  };

  const handleReconnectWs = () => {
    disconnectRealtimeSync();
    setTimeout(() => {
      initRealtimeSync();
      setTelemetry(getRealtimeTelemetry());
      setActionFeedback({
        type: 'info',
        message: 'Reconexión WebSocket solicitada...'
      });
    }, 300);
  };

  // Cálculo de porcentaje de carga/sincronización
  const catalogLoadedPercent = Math.min(100, Math.round((articles.length / 24840) * 100)) || 100;
  
  const modifiedRacks = analysis?.modifiedRacks || [];
  const pendingCellDiffs = analysis?.pendingCellDiffs || [];
  const offlineTxs = analysis?.offlineTransactions || [];

  // Separar fotos pendientes de fotos ya respaldadas en la nube
  const pendingPhotos = useMemo(() => {
    return localPhotos.filter(p => p.syncStatus === 'PENDING' || p.syncStatus === 'ERROR' || !p.syncStatus);
  }, [localPhotos]);

  const syncedPhotos = useMemo(() => {
    return localPhotos.filter(p => p.syncStatus === 'SYNCED');
  }, [localPhotos]);

  // Solo las fotos PENDIENTES cuentan como cambios pendientes por aplicar
  const totalPendingChanges = modifiedRacks.length + offlineTxs.length + pendingCellDiffs.length + pendingPhotos.length;

  const isWsConnected = telemetry.state === 'CONNECTED';
  const isSyncInProgress = syncStatus === 'saving' || isCloudLoading;
  const isPending = hasPendingLocalChanges || offlineQueueCount > 0 || totalPendingChanges > 0 || isSyncInProgress;
  
  let syncScore = 100;
  if (!isWsConnected) syncScore -= 25;
  if (hasPendingLocalChanges || totalPendingChanges > 0) syncScore -= 20;
  if (offlineQueueCount > 0) syncScore -= 20;
  if (syncStatus === 'error') syncScore -= 35;
  syncScore = Math.max(0, syncScore);

  const qLower = changesSearch.trim().toLowerCase();

  const filteredCellDiffs = useMemo(() => {
    if (!qLower) return pendingCellDiffs;
    return pendingCellDiffs.filter(c => 
      c.articleId.toLowerCase().includes(qLower) ||
      (c.articleDescription && c.articleDescription.toLowerCase().includes(qLower)) ||
      c.rackName.toLowerCase().includes(qLower) ||
      (c.barcodeLocation && c.barcodeLocation.toLowerCase().includes(qLower)) ||
      c.roomName.toLowerCase().includes(qLower) ||
      c.branchName.toLowerCase().includes(qLower)
    );
  }, [pendingCellDiffs, qLower]);

  const filteredRacks = useMemo(() => {
    if (!qLower) return modifiedRacks;
    return modifiedRacks.filter(r => 
      r.name.toLowerCase().includes(qLower) ||
      r.id.toLowerCase().includes(qLower) ||
      r.branchName.toLowerCase().includes(qLower) ||
      r.roomName.toLowerCase().includes(qLower) ||
      r.details.toLowerCase().includes(qLower)
    );
  }, [modifiedRacks, qLower]);

  const filteredPhotos = useMemo(() => {
    // En vista 'ALL' solo mostramos fotos PENDIENTES para no saturar con fotos ya guardadas.
    // En vista 'PHOTOS' mostramos todas las fotos locales (respaldadas y pendientes) para inspección.
    const baseList = changesFilter === 'ALL' ? pendingPhotos : localPhotos;
    if (!qLower) return baseList;
    return baseList.filter(p => 
      p.article_id.toLowerCase().includes(qLower) ||
      (p.notes && p.notes.toLowerCase().includes(qLower)) ||
      (p.physical_audit?.notes && p.physical_audit.notes.toLowerCase().includes(qLower))
    );
  }, [changesFilter, pendingPhotos, localPhotos, qLower]);


  const filteredOfflineTxs = useMemo(() => {
    if (!qLower) return offlineTxs;
    return offlineTxs.filter(t => 
      (t.articleId && t.articleId.toLowerCase().includes(qLower)) ||
      (t.cellId && t.cellId.toLowerCase().includes(qLower)) ||
      (t.notes && t.notes.toLowerCase().includes(qLower)) ||
      (t.transactionType && t.transactionType.toLowerCase().includes(qLower))
    );
  }, [offlineTxs, qLower]);

  if (!isOpen) return null;

  return (
    <div 
      className="fixed inset-0 z-[100] bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-200"
      {...backdropProps}
    >
      <div 
        className="max-w-3xl w-full max-h-[92vh] flex flex-col bg-slate-900 border border-slate-700/80 rounded-2xl shadow-2xl overflow-hidden"
        {...contentProps}
      >
        {/* Encabezado del Modal */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800 bg-slate-900/90">
          <div className="flex items-center gap-3">
            <div className={`p-2.5 rounded-xl flex items-center justify-center ${
              isSyncInProgress
                ? 'bg-blue-500/20 text-blue-400 border border-blue-500/30'
                : !isPending && isWsConnected
                ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                : isPending
                ? 'bg-amber-500/20 text-amber-400 border border-amber-500/30'
                : 'bg-rose-500/20 text-rose-400 border border-rose-500/30'
            }`}>
              <Activity size={22} className={isPending ? 'animate-pulse' : ''} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base sm:text-lg font-bold text-white tracking-wide">
                  Centro de Diagnóstico y Estado del Sistema
                </h2>
                <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold border ${
                  isSyncInProgress
                    ? 'bg-blue-500/15 text-blue-300 border-blue-500/30 animate-pulse'
                    : !isPending && isWsConnected
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                    : isPending
                    ? 'bg-amber-500/15 text-amber-300 border-amber-500/30 animate-pulse'
                    : 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                }`}>
                  {isSyncInProgress 
                    ? 'Sincronizando...' 
                    : !isPending && isWsConnected 
                    ? 'Al día 100%' 
                    : isPending 
                    ? 'Cambios Pendientes' 
                    : 'Desconectado'}
                </span>
              </div>
              <p className="text-xs text-slate-400">
                Monitoreo en vivo de réplica WebSocket, cola transaccional y cambios CAD
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {onOpenColorCatalog && (
              <button
                type="button"
                onClick={onOpenColorCatalog}
                className="px-2.5 py-1 text-xs font-semibold rounded-lg bg-blue-500/10 hover:bg-blue-500/20 text-blue-300 border border-blue-500/30 transition-all flex items-center gap-1.5 cursor-pointer"
                title="Ver guía y catálogo de colores del foco de estado"
              >
                <Radio size={13} className="text-blue-400" />
                <span className="hidden sm:inline">Catálogo de Colores</span>
              </button>
            )}
            <button 
              onClick={onClose}
              className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
              title="Cerrar ventana"
            >
              <X size={20} />
            </button>
          </div>
        </div>

        {/* Barra de Pestañas de Navegación */}
        <div className="flex items-center gap-1 px-5 pt-3 border-b border-slate-800/80 bg-slate-900/50 overflow-x-auto">
          <button
            onClick={() => setActiveTab('overview')}
            className={`px-3 py-2 text-xs font-semibold rounded-t-lg border-b-2 transition-all flex items-center gap-2 whitespace-nowrap ${
              activeTab === 'overview'
                ? 'border-emerald-400 text-emerald-300 bg-slate-800/60'
                : 'border-transparent text-slate-400 hover:text-slate-200 hover:bg-slate-800/30'
            }`}
          >
            <Activity size={14} />
            Resumen General
          </button>
          <button
            onClick={() => setActiveTab('changes')}
            className={`px-3 py-2 text-xs font-semibold rounded-t-lg border-b-2 transition-all flex items-center gap-2 whitespace-nowrap ${
              activeTab === 'changes'
                ? 'border-emerald-400 text-emerald-300 bg-slate-800/60'
                : 'border-transparent text-slate-400 hover:text-slate-200 hover:bg-slate-800/30'
            }`}
          >
            <Layers size={14} />
            Cambios Pendientes
            {totalPendingChanges > 0 && (
              <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-amber-500 text-slate-950 font-bold">
                {totalPendingChanges}
              </span>
            )}
          </button>
          <button
            onClick={() => setActiveTab('network')}
            className={`px-3 py-2 text-xs font-semibold rounded-t-lg border-b-2 transition-all flex items-center gap-2 whitespace-nowrap ${
              activeTab === 'network'
                ? 'border-emerald-400 text-emerald-300 bg-slate-800/60'
                : 'border-transparent text-slate-400 hover:text-slate-200 hover:bg-slate-800/30'
            }`}
          >
            <Radio size={14} />
            Red y WebSocket
            <span className={`w-2 h-2 rounded-full ${isWsConnected ? 'bg-emerald-400' : 'bg-rose-400 animate-ping'}`} />
          </button>
          <button
            onClick={() => setActiveTab('storage')}
            className={`px-3 py-2 text-xs font-semibold rounded-t-lg border-b-2 transition-all flex items-center gap-2 whitespace-nowrap ${
              activeTab === 'storage'
                ? 'border-emerald-400 text-emerald-300 bg-slate-800/60'
                : 'border-transparent text-slate-400 hover:text-slate-200 hover:bg-slate-800/30'
            }`}
          >
            <HardDrive size={14} />
            Almacén Local e IndexedDB
          </button>
          <button
            onClick={() => setActiveTab('logs')}
            className={`px-3 py-2 text-xs font-semibold rounded-t-lg border-b-2 transition-all flex items-center gap-2 whitespace-nowrap ${
              activeTab === 'logs'
                ? 'border-emerald-400 text-emerald-300 bg-slate-800/60'
                : 'border-transparent text-slate-400 hover:text-slate-200 hover:bg-slate-800/30'
            }`}
          >
            <Terminal size={14} />
            Logs y Fallas
            {systemLogs.filter(l => l.level === 'ERROR' || l.level === 'FATAL').length > 0 && (
              <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-rose-500 text-white font-bold">
                {systemLogs.filter(l => l.level === 'ERROR' || l.level === 'FATAL').length}
              </span>
            )}
          </button>
        </div>

        {/* Notificación de feedback de acción */}
        {actionFeedback && (
          <div className={`mx-5 mt-4 px-4 py-2.5 rounded-xl border text-xs flex items-center justify-between ${
            actionFeedback.type === 'success'
              ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
              : actionFeedback.type === 'error'
              ? 'bg-rose-500/15 border-rose-500/30 text-rose-300'
              : 'bg-blue-500/15 border-blue-500/30 text-blue-300'
          }`}>
            <div className="flex items-center gap-2">
              {actionFeedback.type === 'success' ? <Check size={16} /> : <Info size={16} />}
              <span>{actionFeedback.message}</span>
            </div>
            <button 
              onClick={() => setActionFeedback(null)} 
              className="text-slate-400 hover:text-white p-0.5"
            >
              <X size={14} />
            </button>
          </div>
        )}

        {/* Cuerpo del Modal con Scroll */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          
          {/* TAB 1: RESUMEN GENERAL */}
          {activeTab === 'overview' && (
            <div className="space-y-4">
              
              {/* Tarjeta de Estado y Porcentaje */}
              <div className="bg-slate-800/70 border border-slate-700/60 rounded-xl p-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3">
                  <div>
                    <span className="text-xs uppercase font-bold tracking-wider text-slate-400">
                      Nivel de Sincronización del Sistema
                    </span>
                    <h3 className="text-xl font-bold text-white flex items-center gap-2 mt-0.5">
                      {syncScore}% Sincronizado
                      {syncScore === 100 ? (
                        <CheckCircle2 size={20} className="text-emerald-400" />
                      ) : (
                        <AlertTriangle size={20} className="text-amber-400" />
                      )}
                    </h3>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-slate-400">Última actualización nube:</span>
                    <span className="text-xs font-mono px-2 py-1 bg-slate-900 border border-slate-700 rounded text-slate-300">
                      {analysis?.lastLoadedUpdatedAt ? new Date(analysis.lastLoadedUpdatedAt).toLocaleTimeString() : 'Al inicio'}
                    </span>
                  </div>
                </div>

                {/* Barra de progreso */}
                <div className="w-full bg-slate-950/80 rounded-full h-3 p-0.5 border border-slate-700 overflow-hidden">
                  <div 
                    className={`h-full rounded-full transition-all duration-500 ${
                      syncScore === 100 
                        ? 'bg-gradient-to-r from-emerald-500 to-teal-400' 
                        : syncScore >= 70 
                        ? 'bg-gradient-to-r from-amber-500 to-emerald-400' 
                        : 'bg-gradient-to-r from-rose-500 to-amber-500'
                    }`}
                    style={{ width: `${syncScore}%` }}
                  />
                </div>

                {/* Sub-indicadores rápidos */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-3 pt-3 border-t border-slate-700/50 text-xs">
                  <div className="flex flex-col">
                    <span className="text-slate-400">WebSocket</span>
                    <span className={`font-semibold flex items-center gap-1 ${isWsConnected ? 'text-emerald-400' : 'text-rose-400'}`}>
                      <span className={`w-1.5 h-1.5 rounded-full ${isWsConnected ? 'bg-emerald-400' : 'bg-rose-400'}`} />
                      {telemetry.state}
                    </span>
                  </div>
                  <div className="flex flex-col">
                    <span className="text-slate-400">Estado Guardado</span>
                    <span className={`font-semibold ${
                      syncStatus === 'saved' ? 'text-emerald-400' : syncStatus === 'saving' ? 'text-blue-400 animate-pulse' : syncStatus === 'error' ? 'text-rose-400' : 'text-slate-300'
                    }`}>
                      {syncStatus === 'saved' ? 'Guardado' : syncStatus === 'saving' ? 'Subiendo...' : syncStatus === 'error' ? 'Error' : 'En reposo'}
                    </span>
                  </div>
                  <div className="flex flex-col">
                    <span className="text-slate-400">Cola Offline</span>
                    <span className={`font-semibold ${offlineQueueCount > 0 ? 'text-amber-400 font-bold' : 'text-slate-300'}`}>
                      {offlineQueueCount} transacciones
                    </span>
                  </div>
                  <div className="flex flex-col">
                    <span className="text-slate-400">Catálogo Artículos</span>
                    <span className="font-semibold text-emerald-400">
                      {articles.length.toLocaleString()} ({catalogLoadedPercent}%)
                    </span>
                  </div>
                </div>
              </div>

              {/* Tarjeta de Descarga de App Android */}
              <div className="bg-slate-800/80 border border-slate-700/80 rounded-xl p-3.5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-xs">
                <div className="flex items-center gap-3">
                  <div className="p-2.5 rounded-xl bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                    <Smartphone size={22} />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h4 className="text-sm font-bold text-white">App Android Oficial (.APK)</h4>
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-bold font-mono bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                        v1.3.1
                      </span>
                    </div>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Instalador para pistolas lectoras y celulares con resiliencia IndexedDB y soporte offline.
                    </p>
                  </div>
                </div>
                <a
                  href="/wms_cad_v1.3.7.apk"
                  download="wms_cad_v1.3.7.apk"
                  className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 active:scale-95 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all shrink-0 shadow-sm"
                  title="Descargar instalador APK v1.3.7 para Android"
                >
                  <Download size={14} />
                  <span>Descargar APK v1.3.7</span>
                </a>
              </div>

              {/* Tarjeta Explicativa: ¿Por qué sale como Pendiente? */}
              <div className={`p-4 rounded-xl border ${
                isPending 
                  ? 'bg-amber-500/10 border-amber-500/30' 
                  : 'bg-emerald-500/10 border-emerald-500/30'
              }`}>
                <div className="flex items-start gap-3">
                  <div className={`p-2 rounded-lg mt-0.5 ${
                    isPending ? 'bg-amber-500/20 text-amber-300' : 'bg-emerald-500/20 text-emerald-300'
                  }`}>
                    {isPending ? <AlertCircle size={20} /> : <CheckCircle2 size={20} />}
                  </div>
                  <div className="space-y-1 flex-1">
                    <h4 className="text-sm font-bold text-white">
                      {isSyncInProgress
                        ? 'Sincronizando con PostgreSQL...'
                        : isPending 
                        ? '¿Por qué aparece el estado como "Pendiente"?' 
                        : 'Estado Actual: 100% Sincronizado'}
                    </h4>
                    
                    {isPending ? (
                      <div className="text-xs text-slate-300 space-y-2">
                        {pendingCellDiffs.length > 0 && (
                          <div className="flex items-center gap-2">
                            <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                            <span>
                              Hay <strong className="text-amber-300 font-bold">{pendingCellDiffs.length} artículo(s) y cantidades en celdas</strong> modificados en memoria pendientes de guardar en PostgreSQL.
                            </span>
                          </div>
                        )}

                        {modifiedRacks.length > 0 && (
                          <div className="flex items-center gap-2">
                            <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                            <span>
                              Hay <strong className="text-amber-300 font-bold">{modifiedRacks.length} rack(s)</strong> con cambios de posición, dimensiones o estructura CAD en memoria aún no guardados en PostgreSQL.
                            </span>
                          </div>
                        )}

                        {localPhotos.length > 0 && (
                          <div className="flex items-center gap-2">
                            <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                            <span>
                              Hay <strong className="text-amber-300 font-bold">{localPhotos.length} foto(s) y fichas locales</strong> en IndexedDB pendientes de sincronizar con el servidor.
                            </span>
                          </div>
                        )}

                        {offlineQueueCount > 0 && (
                          <div className="flex items-center gap-2">
                            <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                            <span>
                              Hay <strong className="text-amber-300 font-bold">{offlineQueueCount} movimiento(s) de inventario</strong> encolados en la base local (IndexedDB) pendientes de envío al servidor.
                            </span>
                          </div>
                        )}

                        {modifiedRacks.length === 0 && offlineQueueCount === 0 && pendingCellDiffs.length === 0 && localPhotos.length === 0 && (
                          <div className="flex items-start gap-2 text-slate-300">
                            <span className="w-1.5 h-1.5 rounded-full bg-blue-400 mt-1" />
                            <span>
                              El diseño CAD y el inventario local coinciden con la base de datos remota. La bandera de cambios pendientes permanecía activa en la memoria persistente del navegador tras la recarga.
                            </span>
                          </div>
                        )}

                        {syncStatus === 'saving' && (
                          <div className="text-blue-300 font-semibold flex items-center gap-2 animate-pulse">
                            <RefreshCw size={12} className="animate-spin" />
                            Guardado automático en proceso hacia PostgreSQL...
                          </div>
                        )}

                        {lastSyncError && (
                          <div className="text-rose-300 bg-rose-950/40 p-2 rounded border border-rose-800/40 font-mono text-[11px]">
                            Último error reportado: {lastSyncError}
                          </div>
                        )}
                      </div>
                    ) : (
                      <p className="text-xs text-slate-300">
                        No hay movimientos ni modificaciones pendientes. Todas las celdas, racks y movimientos están debidamente registrados en el servidor central PostgreSQL y replicados vía WebSocket.
                      </p>
                    )}

                    {/* Botones de acción rápida dentro de la tarjeta */}
                    <div className="flex flex-wrap items-center gap-2 pt-2 mt-2 border-t border-slate-700/50">
                      {totalPendingChanges > 0 && (
                        <button
                          onClick={() => setActiveTab('changes')}
                          className="px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 font-semibold text-xs flex items-center gap-1.5 transition-all border border-amber-500/40"
                        >
                          <Layers size={13} />
                          Ver {totalPendingChanges} cambios pendientes →
                        </button>
                      )}
                      {isPending && (
                        <button
                          onClick={handleSyncNow}
                          disabled={isSyncing}
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-xs flex items-center gap-1.5 transition-all shadow-md disabled:opacity-50"
                        >
                          <CloudUpload size={14} className={isSyncing ? 'animate-bounce' : ''} />
                          {isSyncing ? 'Guardando cambios...' : 'Subir y Sincronizar Ahora'}
                        </button>
                      )}

                      {modifiedRacks.length === 0 && offlineQueueCount === 0 && hasPendingLocalChanges && (
                        <button
                          onClick={handleConsolidate}
                          className="px-3 py-1.5 rounded-lg bg-blue-600/80 hover:bg-blue-600 text-white font-semibold text-xs flex items-center gap-1.5 transition-all"
                        >
                          <Check size={14} />
                          Consolidar Sincronización
                        </button>
                      )}

                      <button
                        onClick={handleForceReload}
                        disabled={isSyncing}
                        className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold text-xs flex items-center gap-1.5 transition-all border border-slate-600"
                        title="Sobrescribe el estado local con el más reciente de PostgreSQL"
                      >
                        <RotateCcw size={13} />
                        Forzar Recarga de la Nube
                      </button>
                    </div>

                  </div>
                </div>
              </div>

              {/* Estadísticas Rápidas de la Estructura */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="bg-slate-800/40 border border-slate-700/50 rounded-xl p-3">
                  <div className="text-slate-400 flex items-center gap-1.5 mb-1">
                    <Server size={14} className="text-indigo-400" />
                    Sucursales
                  </div>
                  <div className="text-lg font-bold text-white">{branches.length} activas</div>
                  <div className="text-[10px] text-slate-500 truncate">
                    {userBranchScope ? `Asignada: ${userBranchScope}` : 'Acceso Global'}
                  </div>
                </div>

                <div className="bg-slate-800/40 border border-slate-700/50 rounded-xl p-3">
                  <div className="text-slate-400 flex items-center gap-1.5 mb-1">
                    <Layers size={14} className="text-sky-400" />
                    Total Racks
                  </div>
                  <div className="text-lg font-bold text-white">{analysis?.totalRacksCount || 0}</div>
                  <div className="text-[10px] text-slate-500">
                    {modifiedRacks.length > 0 ? `${modifiedRacks.length} modificados` : 'Todos al día'}
                  </div>
                </div>

                <div className="bg-slate-800/40 border border-slate-700/50 rounded-xl p-3">
                  <div className="text-slate-400 flex items-center gap-1.5 mb-1">
                    <Package size={14} className="text-amber-400" />
                    Total Celdas
                  </div>
                  <div className="text-lg font-bold text-white">{(analysis?.totalCellsCount || 0).toLocaleString()}</div>
                  <div className="text-[10px] text-slate-500">Con coordenadas CAD</div>
                </div>

                <div className="bg-slate-800/40 border border-slate-700/50 rounded-xl p-3">
                  <div className="text-slate-400 flex items-center gap-1.5 mb-1">
                    <Radio size={14} className="text-emerald-400" />
                    Ping Servidor
                  </div>
                  <div className="text-lg font-bold text-white">
                    {httpPingMs !== null ? `${httpPingMs} ms` : isPinging ? 'Midiendo...' : 'N/D'}
                  </div>
                  <div className="text-[10px] text-slate-500">Latencia HTTP API</div>
                </div>
              </div>

            </div>
          )}

          {/* TAB 2: DETALLE DE CAMBIOS PENDIENTES */}
          {activeTab === 'changes' && (
            <div className="space-y-4">
              {/* Encabezado y Acciones de la Pestaña */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-800/80 p-3.5 rounded-xl border border-slate-700/80 shadow-xs">
                <div>
                  <h3 className="text-sm font-bold text-white flex items-center gap-2">
                    <Layers size={16} className="text-amber-400" />
                    Cambios Pendientes por Aplicar
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    {totalPendingChanges > 0
                      ? `${totalPendingChanges} modificación(es) en memoria local listas para consolidar en la base de datos.`
                      : `Todo sincronizado. No hay cambios pendientes en este dispositivo.${syncedPhotos.length > 0 ? ` (${syncedPhotos.length} fotos respaldadas en PostgreSQL)` : ''}`}
                  </p>

                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  {totalPendingChanges > 0 && (
                    <>
                      <button
                        onClick={handleExportPendingJson}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold flex items-center gap-1.5 border border-slate-600 transition-all"
                        title="Descargar copia de seguridad en JSON de estos cambios"
                      >
                        <Download size={13} />
                        <span>Exportar JSON</span>
                      </button>

                      <button
                        onClick={handleSyncNow}
                        disabled={isSyncing}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 transition-all shadow-md active:scale-95 disabled:opacity-50"
                      >
                        <CloudUpload size={14} className={isSyncing ? 'animate-bounce' : ''} />
                        <span>{isSyncing ? 'Sincronizando...' : 'Subir y Aplicar Todo'}</span>
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* Barra de Filtros por Categoría y Buscador */}
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
                {/* Pills de Filtrado */}
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0 text-xs">
                  <button
                    onClick={() => setChangesFilter('ALL')}
                    className={`px-2.5 py-1 rounded-lg font-semibold transition-all whitespace-nowrap flex items-center gap-1.5 ${
                      changesFilter === 'ALL'
                        ? 'bg-blue-600 text-white shadow-xs'
                        : 'bg-slate-800/80 text-slate-400 hover:text-slate-200 hover:bg-slate-700/80'
                    }`}
                  >
                    <span>Todos</span>
                    <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-slate-900/60 font-mono">
                      {totalPendingChanges}
                    </span>
                  </button>

                  <button
                    onClick={() => setChangesFilter('CELLS')}
                    className={`px-2.5 py-1 rounded-lg font-semibold transition-all whitespace-nowrap flex items-center gap-1.5 ${
                      changesFilter === 'CELLS'
                        ? 'bg-amber-600 text-white shadow-xs'
                        : 'bg-slate-800/80 text-slate-400 hover:text-slate-200 hover:bg-slate-700/80'
                    }`}
                  >
                    <Package size={13} />
                    <span>Celdas y Stock</span>
                    <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-slate-900/60 font-mono">
                      {pendingCellDiffs.length}
                    </span>
                  </button>

                  <button
                    onClick={() => setChangesFilter('RACKS')}
                    className={`px-2.5 py-1 rounded-lg font-semibold transition-all whitespace-nowrap flex items-center gap-1.5 ${
                      changesFilter === 'RACKS'
                        ? 'bg-sky-600 text-white shadow-xs'
                        : 'bg-slate-800/80 text-slate-400 hover:text-slate-200 hover:bg-slate-700/80'
                    }`}
                  >
                    <Layers size={13} />
                    <span>Racks CAD</span>
                    <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-slate-900/60 font-mono">
                      {modifiedRacks.length}
                    </span>
                  </button>

                  <button
                    onClick={() => setChangesFilter('PHOTOS')}
                    className={`px-2.5 py-1 rounded-lg font-semibold transition-all whitespace-nowrap flex items-center gap-1.5 ${
                      changesFilter === 'PHOTOS'
                        ? 'bg-purple-600 text-white shadow-xs'
                        : 'bg-slate-800/80 text-slate-400 hover:text-slate-200 hover:bg-slate-700/80'
                    }`}
                  >
                    <Camera size={13} />
                    <span>Fotos</span>
                    <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${
                      pendingPhotos.length > 0
                        ? 'bg-amber-500/30 text-amber-300 font-bold'
                        : 'bg-slate-900/60 text-slate-400'
                    }`}>
                      {pendingPhotos.length > 0 ? `${pendingPhotos.length} pend` : `${localPhotos.length} ok`}
                    </span>
                  </button>


                  <button
                    onClick={() => setChangesFilter('QUEUE')}
                    className={`px-2.5 py-1 rounded-lg font-semibold transition-all whitespace-nowrap flex items-center gap-1.5 ${
                      changesFilter === 'QUEUE'
                        ? 'bg-emerald-600 text-white shadow-xs'
                        : 'bg-slate-800/80 text-slate-400 hover:text-slate-200 hover:bg-slate-700/80'
                    }`}
                  >
                    <RefreshCw size={13} />
                    <span>Cola Offline</span>
                    <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-slate-900/60 font-mono">
                      {offlineTxs.length}
                    </span>
                  </button>
                </div>

                {/* Input de búsqueda rápida */}
                <div className="relative min-w-[200px] flex-1 sm:max-w-xs">
                  <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                  <input
                    type="text"
                    value={changesSearch}
                    onChange={(e) => setChangesSearch(e.target.value)}
                    placeholder="Buscar SKU, rack, celda..."
                    className="w-full pl-8 pr-7 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-white placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-blue-500 focus:border-blue-500 transition-all"
                  />
                  {changesSearch && (
                    <button
                      onClick={() => setChangesSearch('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white p-0.5"
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>
              </div>

              {/* Estado Vacío */}
              {totalPendingChanges === 0 && (
                <div className="p-8 text-center bg-slate-800/40 border border-slate-700/60 rounded-xl space-y-2">
                  <div className="w-12 h-12 rounded-full bg-emerald-500/20 text-emerald-400 flex items-center justify-center mx-auto mb-2 border border-emerald-500/30">
                    <CheckCircle2 size={26} />
                  </div>
                  <h4 className="text-sm font-bold text-white">¡Todo está 100% al día!</h4>
                  <p className="text-xs text-slate-400 max-w-md mx-auto">
                    No existen modificaciones pendientes por aplicar. Todas las posiciones de racks, cantidades de inventario y fotos tomadas están sincronizadas con PostgreSQL.
                  </p>
                </div>
              )}

              {/* 1. SECCIÓN: CELDAS Y STOCK GRANULAR */}
              {(changesFilter === 'ALL' || changesFilter === 'CELLS') && filteredCellDiffs.length > 0 && (
                <div className="bg-slate-800/50 border border-slate-700/60 rounded-xl overflow-hidden shadow-xs">
                  <div className="px-4 py-2.5 bg-slate-800/90 border-b border-slate-700 font-semibold text-xs text-slate-200 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Package size={15} className="text-amber-400" />
                      <span>Cantidades y Artículos Modificados en Celdas</span>
                    </div>
                    <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 font-bold font-mono text-[11px] border border-amber-500/30">
                      {filteredCellDiffs.length}
                    </span>
                  </div>

                  <div className="divide-y divide-slate-700/50 max-h-72 overflow-y-auto">
                    {filteredCellDiffs.map((diff, idx) => (
                      <div key={idx} className="p-3 text-xs hover:bg-slate-800/40 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                        <div className="space-y-1 min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-bold text-amber-300 font-mono text-sm tracking-wide">
                              {diff.articleId}
                            </span>

                            {/* Badge de tipo de cambio */}
                            <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                              diff.changeType === 'ITEM_ADDED'
                                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                                : diff.changeType === 'ITEM_REMOVED'
                                ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                                : diff.diffQty > 0
                                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                                : 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                            }`}>
                              {diff.changeType === 'ITEM_ADDED'
                                ? `+${diff.newQty} (Nuevo)`
                                : diff.changeType === 'ITEM_REMOVED'
                                ? `-${diff.previousQty} (Retirado)`
                                : `${diff.diffQty > 0 ? `+${diff.diffQty}` : diff.diffQty} pzas`}
                            </span>

                            {/* Ubicación Celda */}
                            <span className="px-1.5 py-0.5 rounded bg-slate-900 text-slate-300 font-mono text-[10px] border border-slate-700">
                              F{diff.row}-C{diff.col}
                            </span>

                            {diff.barcodeLocation && (
                              <span className="px-1.5 py-0.5 rounded bg-blue-950/60 text-blue-300 font-mono text-[10px] border border-blue-800/50">
                                📍 {diff.barcodeLocation}
                              </span>
                            )}

                            {diff.boxName && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-950/60 text-amber-300 text-[10px] border border-amber-800/50">
                                📦 {diff.boxName}
                              </span>
                            )}
                          </div>

                          {/* Descripción */}
                          {diff.articleDescription && (
                            <p className="text-slate-300 text-[11px] truncate">
                              {diff.articleDescription}
                            </p>
                          )}

                          {/* Ruta en Almacén */}
                          <div className="text-[11px] text-slate-400 flex items-center gap-1">
                            <span>{diff.branchName}</span>
                            <span>→</span>
                            <span>{diff.roomName}</span>
                            <span>→</span>
                            <span className="text-white font-medium">Rack {diff.rackName}</span>
                            {diff.areaName && <span className="text-slate-500">({diff.areaName})</span>}
                          </div>
                        </div>

                        {/* Comparación Antes vs Después */}
                        <div className="bg-slate-900/80 px-3 py-1.5 rounded-lg border border-slate-700/70 text-right shrink-0">
                          <div className="text-[10px] text-slate-400">Existencia Local</div>
                          <div className="font-mono text-xs font-bold text-white flex items-center gap-1.5 justify-end">
                            <span className="text-slate-400 line-through">{diff.previousQty}</span>
                            <span className="text-slate-500">➔</span>
                            <span className="text-emerald-400 text-sm">{diff.newQty} pzas</span>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* 2. SECCIÓN: RACKS MODIFICADOS EN PLANO CAD */}
              {(changesFilter === 'ALL' || changesFilter === 'RACKS') && filteredRacks.length > 0 && (
                <div className="bg-slate-800/50 border border-slate-700/60 rounded-xl overflow-hidden shadow-xs">
                  <div className="px-4 py-2.5 bg-slate-800/90 border-b border-slate-700 font-semibold text-xs text-slate-200 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Layers size={15} className="text-sky-400" />
                      <span>Modificaciones en Racks del Plano CAD</span>
                    </div>
                    <span className="px-2 py-0.5 rounded-full bg-sky-500/20 text-sky-300 font-bold font-mono text-[11px] border border-sky-500/30">
                      {filteredRacks.length}
                    </span>
                  </div>

                  <div className="divide-y divide-slate-700/50 max-h-56 overflow-y-auto">
                    {filteredRacks.map((rk, idx) => (
                      <div key={idx} className="p-3 text-xs flex items-start justify-between gap-3 hover:bg-slate-800/40 transition-colors">
                        <div>
                          <div className="font-bold text-white flex items-center gap-2">
                            <span>{rk.name}</span>
                            <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-900 text-slate-400 border border-slate-700">
                              {rk.id}
                            </span>
                            <span className={`px-1.5 py-0.2 rounded text-[10px] font-bold ${
                              rk.changeType === 'MOVED' 
                                ? 'bg-sky-500/20 text-sky-300 border border-sky-500/30'
                                : rk.changeType === 'ADDED'
                                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                                : rk.changeType === 'METADATA_SYNC'
                                ? 'bg-purple-500/20 text-purple-300 border border-purple-500/30'
                                : rk.changeType === 'CELLS_MODIFIED'
                                ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                                : 'bg-slate-500/20 text-slate-300 border border-slate-500/30'
                            }`}>
                              {rk.changeType === 'MOVED' 
                                ? 'Posición' 
                                : rk.changeType === 'ADDED' 
                                ? 'Nuevo' 
                                : rk.changeType === 'METADATA_SYNC'
                                ? 'Plano / CAD'
                                : rk.changeType === 'CELLS_MODIFIED'
                                ? 'Stock / Celda'
                                : 'Propiedades'}
                            </span>
                          </div>
                          <div className="text-slate-400 text-[11px] mt-0.5">
                            {rk.branchName} → {rk.roomName} {rk.areaName ? `→ ${rk.areaName}` : ''}
                          </div>
                          <div className="text-slate-300 text-[11px] mt-1 font-mono">
                            {rk.details}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* 3. SECCIÓN: FOTOS E INSPECCIONES EN MEMORIA LOCAL */}
              {(changesFilter === 'ALL' || changesFilter === 'PHOTOS') && filteredPhotos.length > 0 && (
                <div className="bg-slate-800/50 border border-slate-700/60 rounded-xl overflow-hidden shadow-xs">
                  <div className="px-4 py-2.5 bg-slate-800/90 border-b border-slate-700 font-semibold text-xs text-slate-200 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Camera size={15} className="text-purple-400" />
                      <span>
                        Fotos y Fichas Locales{' '}
                        {pendingPhotos.length > 0
                          ? `(${pendingPhotos.length} pendientes de subir)`
                          : `(${localPhotos.length} respaldadas en PostgreSQL)`}
                      </span>
                    </div>
                    <span className={`px-2 py-0.5 rounded-full font-bold font-mono text-[11px] border ${
                      pendingPhotos.length > 0
                        ? 'bg-amber-500/20 text-amber-300 border-amber-500/30'
                        : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30'
                    }`}>
                      {filteredPhotos.length}
                    </span>
                  </div>


                  {/* Panel de progreso en tiempo real */}
                  {(isSyncing || photoSyncLog.length > 0) && (
                    <div className="px-3 py-2 border-b border-slate-700/60 bg-slate-900/60">
                      {/* Fase actual */}
                      {isSyncing && photoSyncProgress && (
                        <div className="mb-2">
                          <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1">
                            <span className="flex items-center gap-1.5">
                              <RefreshCw size={11} className="animate-spin text-purple-400" />
                              {photoSyncProgress.status === 'reconciling'
                                ? 'Verificando fotos ya respaldadas en PostgreSQL...'
                                : photoSyncProgress.status === 'uploading'
                                  ? `Subiendo ${photoSyncProgress.currentArticleId || ''}...`
                                  : photoSyncProgress.message || 'Sincronizando...'}
                            </span>
                            <span className="font-mono text-purple-300">
                              {photoSyncProgress.currentIndex}/{photoSyncProgress.total}
                            </span>
                          </div>
                          {photoSyncProgress.total > 0 && (
                            <div className="h-1.5 bg-slate-800 rounded-full overflow-hidden">
                              <div
                                className="h-full bg-purple-500 rounded-full transition-all duration-300"
                                style={{ width: `${Math.round((photoSyncProgress.currentIndex / photoSyncProgress.total) * 100)}%` }}
                              />
                            </div>
                          )}
                        </div>
                      )}

                      {/* Log por artículo */}
                      {photoSyncLog.length > 0 && (
                        <div className="max-h-28 overflow-y-auto space-y-0.5">
                          {photoSyncLog.map((entry, i) => (
                            <div key={i} className="flex items-center gap-1.5 text-[10px] font-mono">
                              {entry.status === 'error' ? (
                                <AlertCircle size={10} className="text-rose-400 shrink-0" />
                              ) : entry.status === 'synced' ? (
                                <CheckCircle2 size={10} className="text-emerald-400 shrink-0" />
                              ) : entry.status === 'completed' ? (
                                <Check size={10} className="text-emerald-400 shrink-0" />
                              ) : (
                                <RefreshCw size={10} className="animate-spin text-purple-400 shrink-0" />
                              )}
                              <span className={entry.status === 'error' ? 'text-rose-300' : entry.status === 'uploading' ? 'text-purple-300' : 'text-slate-400'}>
                                {entry.currentArticleId}
                              </span>
                              {entry.status === 'error' ? (
                                <span className="text-rose-400 truncate">{entry.message || 'Error'}</span>
                              ) : entry.status === 'synced' ? (
                                <span className="text-emerald-400">→ subido ✓</span>
                              ) : (
                                <span className="text-slate-500">{entry.message || 'procesando...'}</span>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}


                  <div className="divide-y divide-slate-700/50 max-h-60 overflow-y-auto">
                    {filteredPhotos.map((meta, idx) => {
                      const photoUrl = (meta.images && meta.images.length > 0) ? meta.images[0].url : '';
                      const displayNotes = meta.notes || meta.physical_audit?.notes || '';
                      const syncSt = meta.syncStatus;

                      return (
                        <div key={idx} className="p-3 text-xs flex items-center justify-between gap-3 hover:bg-slate-800/40 transition-colors">
                          <div className="flex items-center gap-3 min-w-0">
                            {photoUrl ? (
                              <img
                                src={photoUrl}
                                alt=""
                                className="w-11 h-11 rounded-lg object-cover border border-slate-700 shrink-0 shadow-xs"
                              />
                            ) : (
                              <div className="w-11 h-11 rounded-lg bg-slate-900 border border-slate-700 flex items-center justify-center text-slate-500 shrink-0">
                                <ImageIcon size={18} />
                              </div>
                            )}

                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="font-bold text-amber-300 font-mono text-sm">
                                  {meta.article_id}
                                </span>
                                <span className="px-1.5 py-0.2 rounded bg-purple-950/60 text-purple-300 text-[10px] border border-purple-800/50">
                                  {photoUrl ? (meta.images.length > 1 ? `${meta.images.length} Fotos` : 'Foto Capturada') : 'Ficha Técnica'}
                                </span>
                              </div>
                              {displayNotes && (
                                <p className="text-slate-300 text-[11px] mt-0.5 line-clamp-2">
                                  {displayNotes}
                                </p>
                              )}
                              <div className="text-[10px] text-slate-500 mt-0.5 font-mono">
                                Guardado local: {meta.updated_at ? new Date(meta.updated_at).toLocaleString() : 'Hoy'}
                              </div>
                            </div>
                          </div>

                          <div className="text-right shrink-0">
                            {syncSt === 'SYNCED' ? (
                              <span className="px-2 py-1 rounded-md text-[10px] font-bold bg-emerald-950/60 text-emerald-300 border border-emerald-800/50 flex items-center gap-1">
                                <CheckCircle2 size={10} />Respaldado
                              </span>
                            ) : syncSt === 'ERROR' ? (
                              <span className="px-2 py-1 rounded-md text-[10px] font-bold bg-rose-950/60 text-rose-300 border border-rose-800/50 flex items-center gap-1">
                                <AlertCircle size={10} />Error
                              </span>
                            ) : syncSt === 'PENDING' ? (
                              <span className="px-2 py-1 rounded-md text-[10px] font-bold bg-amber-950/60 text-amber-300 border border-amber-800/50 flex items-center gap-1">
                                <CloudUpload size={10} />Pendiente
                              </span>
                            ) : (
                              <span className="px-2 py-1 rounded-md text-[10px] font-bold bg-slate-900 text-slate-400 border border-slate-700">
                                En IndexedDB
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}


              {/* 4. SECCIÓN: TRANSACCIONES EN COLA OFFLINE */}
              {(changesFilter === 'ALL' || changesFilter === 'QUEUE') && filteredOfflineTxs.length > 0 && (
                <div className="bg-slate-800/50 border border-slate-700/60 rounded-xl overflow-hidden shadow-xs">
                  <div className="px-4 py-2.5 bg-slate-800/90 border-b border-slate-700 font-semibold text-xs text-slate-200 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <RefreshCw size={15} className="text-emerald-400" />
                      <span>Cola Transaccional de Inventario (IndexedDB)</span>
                    </div>
                    <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 font-bold font-mono text-[11px] border border-emerald-500/30">
                      {filteredOfflineTxs.length}
                    </span>
                  </div>

                  <div className="divide-y divide-slate-700/50 max-h-56 overflow-y-auto">
                    {filteredOfflineTxs.map((tx, idx) => (
                      <div key={idx} className="p-3 text-xs flex items-center justify-between gap-3 hover:bg-slate-800/40 transition-colors">
                        <div>
                          <div className="font-bold text-white flex items-center gap-2">
                            <span>Artículo: <strong className="text-amber-300 font-mono">{tx.articleId}</strong></span>
                            <span className={`px-1.5 py-0.2 rounded text-[10px] font-bold ${
                              tx.delta > 0 ? 'bg-emerald-500/20 text-emerald-300' : 'bg-rose-500/20 text-rose-300'
                            }`}>
                              {tx.delta > 0 ? `+${tx.delta}` : tx.delta} pzas
                            </span>
                            <span className="px-1.5 py-0.2 rounded bg-slate-900 text-slate-400 text-[10px] border border-slate-700">
                              {tx.transactionType}
                            </span>
                          </div>
                          <div className="text-slate-400 text-[11px] mt-0.5 font-mono">
                            Celda: {tx.cellId} {tx.notes ? `• ${tx.notes}` : ''}
                          </div>
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono text-right shrink-0">
                          {tx.timestamp ? new Date(tx.timestamp).toLocaleTimeString() : ''}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

            </div>
          )}

          {/* TAB 3: RED Y WEBSOCKET */}
          {activeTab === 'network' && (
            <div className="space-y-4">
              <div className="bg-slate-800/60 border border-slate-700/60 rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between pb-3 border-b border-slate-700/60">
                  <div className="flex items-center gap-2">
                    <Radio size={18} className={isWsConnected ? 'text-emerald-400' : 'text-rose-400'} />
                    <div>
                      <h4 className="text-sm font-bold text-white">Canal WebSocket en Vivo</h4>
                      <p className="text-xs text-slate-400">Réplica multi-dispositivo bidireccional</p>
                    </div>
                  </div>
                  <button
                    onClick={handleReconnectWs}
                    className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-600 text-xs font-semibold flex items-center gap-1.5 transition-all"
                  >
                    <RefreshCw size={13} />
                    Reconectar
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="space-y-1">
                    <span className="text-slate-400">Estado de Conexión:</span>
                    <div className="flex items-center gap-2 font-bold">
                      <span className={`w-2.5 h-2.5 rounded-full ${
                        isWsConnected ? 'bg-emerald-400 shadow-[0_0_8px_rgba(16,185,129,0.8)]' : telemetry.state === 'CONNECTING' ? 'bg-amber-400 animate-ping' : 'bg-rose-500'
                      }`} />
                      <span className={isWsConnected ? 'text-emerald-400' : 'text-rose-400'}>
                        {telemetry.state}
                      </span>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <span className="text-slate-400">Latencia de Heartbeat:</span>
                    <div className="font-mono font-bold text-white">
                      {telemetry.latencyMs !== null ? `${telemetry.latencyMs} ms` : 'En espera'}
                    </div>
                  </div>

                  <div className="space-y-1">
                    <span className="text-slate-400">Mensajes Recibidos:</span>
                    <div className="font-mono text-slate-200">{telemetry.messagesReceivedCount} eventos</div>
                  </div>

                  <div className="space-y-1">
                    <span className="text-slate-400">Mensajes Emitidos:</span>
                    <div className="font-mono text-slate-200">{telemetry.messagesSentCount} broadcasts</div>
                  </div>

                  <div className="col-span-1 sm:col-span-2 space-y-1">
                    <span className="text-slate-400">URL del Endpoint WebSocket:</span>
                    <div className="p-2 rounded bg-slate-950 font-mono text-[11px] text-slate-300 break-all border border-slate-800">
                      {telemetry.url.replace(/apikey=([^&]+)/, 'apikey=***')}
                    </div>
                  </div>

                  <div className="space-y-1">
                    <span className="text-slate-400">Identificador del Cliente:</span>
                    <div className="font-mono text-[11px] text-slate-300">{telemetry.clientId}</div>
                  </div>

                  <div className="space-y-1">
                    <span className="text-slate-400">Último Heartbeat:</span>
                    <div className="font-mono text-[11px] text-slate-300">
                      {telemetry.lastHeartbeatAt ? new Date(telemetry.lastHeartbeatAt).toLocaleTimeString() : 'N/D'}
                    </div>
                  </div>
                </div>
              </div>

              {/* Prueba de Latencia HTTP API */}
              <div className="bg-slate-800/60 border border-slate-700/60 rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Database size={18} className="text-indigo-400" />
                    <div>
                      <h4 className="text-sm font-bold text-white">Base de Datos PostgreSQL 16 & PostgREST</h4>
                      <p className="text-xs text-slate-400">Conexión de backend y persistencia atómica</p>
                    </div>
                  </div>
                  <button
                    onClick={measureHttpPing}
                    disabled={isPinging}
                    className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1.5 transition-all disabled:opacity-50"
                  >
                    <Activity size={13} className={isPinging ? 'animate-spin' : ''} />
                    {isPinging ? 'Midiendo...' : 'Probar Ping'}
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div className="space-y-1">
                    <span className="text-slate-400">Latencia HTTP:</span>
                    <div className="font-mono font-bold text-white text-sm">
                      {httpPingMs !== null ? `${httpPingMs} ms (Excelente)` : 'Sin respuesta'}
                    </div>
                  </div>
                  <div className="space-y-1">
                    <span className="text-slate-400">Rol de Sesión:</span>
                    <div className="font-bold text-emerald-400">
                      {currentUserRole || 'Sin autenticar'}
                    </div>
                  </div>
                </div>
              </div>

            </div>
          )}

          {/* TAB 4: ALMACÉN LOCAL E INDEXEDDB */}
          {activeTab === 'storage' && (
            <div className="space-y-4 text-xs">
              <div className="bg-slate-800/60 border border-slate-700/60 rounded-xl p-4 space-y-3">
                <div className="flex items-center gap-2 pb-2 border-b border-slate-700/60">
                  <HardDrive size={18} className="text-teal-400" />
                  <h4 className="text-sm font-bold text-white">Motor de Persistencia Local (IndexedDB)</h4>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="p-3 bg-slate-900 rounded-lg border border-slate-800">
                    <div className="text-slate-400">Base de Datos Local</div>
                    <div className="font-bold text-white font-mono text-sm mt-0.5">wms_local_db</div>
                    <div className="text-[11px] text-emerald-400 mt-1 flex items-center gap-1">
                      <ShieldCheck size={13} />
                      Almacén transaccional activo
                    </div>
                  </div>

                  <div className="p-3 bg-slate-900 rounded-lg border border-slate-800">
                    <div className="text-slate-400">Catálogo Maestro en Memoria</div>
                    <div className="font-bold text-white font-mono text-sm mt-0.5">
                      {articles.length.toLocaleString()} artículos
                    </div>
                    <div className="text-[11px] text-slate-400 mt-1">
                      {catalogLoadedPercent}% precargado
                    </div>
                  </div>

                  <div className="p-3 bg-slate-900 rounded-lg border border-slate-800">
                    <div className="text-slate-400">Transacciones en Cola</div>
                    <div className="font-bold text-white font-mono text-sm mt-0.5">
                      {offlineQueueCount} pendientes
                    </div>
                    <div className="text-[11px] text-slate-400 mt-1">
                      Sincronización automática al detectar red
                    </div>
                  </div>

                  <div className="p-3 bg-slate-900 rounded-lg border border-slate-800">
                    <div className="text-slate-400">Discrepancias Físicas</div>
                    <div className="font-bold text-white font-mono text-sm mt-0.5">
                      0 registradas
                    </div>
                    <div className="text-[11px] text-emerald-400 mt-1">
                      Sin conflictos lógicos
                    </div>
                  </div>
                </div>
              </div>

              {/* Botón de Respaldo Local de Emergencia */}
              <div className="p-4 bg-slate-800/30 border border-slate-700/50 rounded-xl flex items-center justify-between">
                <div>
                  <div className="font-bold text-white text-xs">Copia de Seguridad Local (.JSON)</div>
                  <div className="text-[11px] text-slate-400">Descarga inmediata del plano completo al dispositivo</div>
                </div>
                <button
                  onClick={() => {
                    const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(branches, null, 2));
                    const downloadAnchor = document.createElement('a');
                    const now = new Date();
                    const dateTag = `${now.getFullYear()}${String(now.getMonth()+1).padStart(2,'0')}${String(now.getDate()).padStart(2,'0')}_${String(now.getHours()).padStart(2,'0')}${String(now.getMinutes()).padStart(2,'0')}`;
                    downloadAnchor.setAttribute("href", dataStr);
                    downloadAnchor.setAttribute("download", `respaldo_wms_bodega_${dateTag}.json`);
                    document.body.appendChild(downloadAnchor);
                    downloadAnchor.click();
                    downloadAnchor.remove();
                  }}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-600 font-semibold text-xs flex items-center gap-1.5 transition-all"
                >
                  <ArrowUpRight size={14} />
                  Descargar JSON
                </button>
              </div>

            </div>
          )}

          {/* TAB 5: LOGS Y FALLAS DEL SISTEMA */}
          {activeTab === 'logs' && (
            <div className="space-y-4">
              {/* Barra superior de filtros y acciones de log */}
              <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl bg-slate-900 border border-slate-800">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-[11px] font-bold text-slate-400 mr-1">Filtro:</span>
                  {(['ALL', 'ERROR', 'WARN', 'INFO', 'DEBUG'] as const).map((lvl) => {
                    const count = lvl === 'ALL'
                      ? systemLogs.length
                      : lvl === 'ERROR'
                      ? systemLogs.filter((l) => l.level === 'ERROR' || l.level === 'FATAL').length
                      : systemLogs.filter((l) => l.level === lvl).length;
                    return (
                      <button
                        key={lvl}
                        onClick={() => setLogLevelFilter(lvl as any)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 ${
                          logLevelFilter === lvl
                            ? 'bg-emerald-500 text-slate-950 shadow-md shadow-emerald-500/20'
                            : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                        }`}
                      >
                        {lvl === 'ALL' ? 'Todos' : lvl}
                        <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-slate-950/40">
                          {count}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    onClick={() => {
                      logger.error(
                        'DIAGNOSTICS_TEST',
                        'Prueba manual de falla disparada desde el panel de diagnóstico',
                        { triggeredBy: 'Supervisor UI', testTime: new Date().toISOString() }
                      );
                      setActionFeedback({
                        type: 'info',
                        message: 'Error de prueba registrado. Si Baileys está conectado, se notificará por WhatsApp.',
                      });
                    }}
                    className="px-2.5 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 font-semibold text-xs flex items-center gap-1.5 transition-all"
                    title="Emite un log ERROR de prueba para verificar alertas"
                  >
                    <Bug size={13} />
                    Probar Alerta
                  </button>

                  <button
                    onClick={async () => {
                      await logger.flushImmediate();
                      setActionFeedback({
                        type: 'success',
                        message: 'Búfer de logs sincronizado con PostgreSQL exitosamente.',
                      });
                    }}
                    className="px-2.5 py-1.5 rounded-lg bg-blue-500/15 hover:bg-blue-500/25 text-blue-300 border border-blue-500/30 font-semibold text-xs flex items-center gap-1.5 transition-all"
                  >
                    <RefreshCw size={13} />
                    Forzar Envío
                  </button>

                  <button
                    onClick={() => logger.downloadLogsAsJson()}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-semibold text-xs flex items-center gap-1.5 transition-all"
                  >
                    <Download size={13} />
                    Exportar JSON
                  </button>
                </div>
              </div>

              {/* Visor de Logs estilo Consola Terminal */}
              <div className="rounded-xl border border-slate-800 bg-slate-950 overflow-hidden font-mono text-xs">
                <div className="flex items-center justify-between px-4 py-2 border-b border-slate-800/80 bg-slate-900/60 text-slate-400 text-[11px]">
                  <div className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full bg-rose-500/80 inline-block" />
                    <span className="w-2.5 h-2.5 rounded-full bg-amber-500/80 inline-block" />
                    <span className="w-2.5 h-2.5 rounded-full bg-emerald-500/80 inline-block" />
                    <span className="font-semibold text-slate-300 ml-2">Consola de Eventos y Auditoría WMS</span>
                  </div>
                  <span>{systemLogs.length} eventos en memoria</span>
                </div>

                <div className="max-h-[380px] overflow-y-auto divide-y divide-slate-800/40 p-1">
                  {systemLogs
                    .filter((log) => {
                      if (logLevelFilter === 'ALL') return true;
                      if (logLevelFilter === 'ERROR') return log.level === 'ERROR' || log.level === 'FATAL';
                      return log.level === logLevelFilter;
                    })
                    .map((log, idx) => {
                      const isError = log.level === 'ERROR' || log.level === 'FATAL';
                      const isWarn = log.level === 'WARN';
                      const isInfo = log.level === 'INFO';

                      return (
                        <div
                          key={log.id || `${log.created_at}_${idx}`}
                          className={`p-2.5 hover:bg-slate-900/70 transition-colors ${
                            isError ? 'bg-rose-950/20' : isWarn ? 'bg-amber-950/10' : ''
                          }`}
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                  isError
                                    ? 'bg-rose-600 text-white'
                                    : isWarn
                                    ? 'bg-amber-500 text-slate-950'
                                    : isInfo
                                    ? 'bg-blue-600 text-white'
                                    : 'bg-slate-700 text-slate-300'
                                }`}
                              >
                                {log.level}
                              </span>

                              <span className="px-1.5 py-0.5 rounded text-[10px] bg-slate-800 text-emerald-300 font-semibold">
                                {log.module}
                              </span>

                              <span className="text-slate-400 text-[11px]">
                                {log.created_at ? new Date(log.created_at).toLocaleTimeString() : 'Ahora'}
                              </span>

                              {log.user_id && (
                                <span className="text-[10px] text-slate-400">
                                  por <span className="text-slate-200">{log.user_id}</span>
                                </span>
                              )}
                            </div>

                            {log.fingerprint && (
                              <span className="text-[10px] text-slate-400 font-mono">
                                {log.fingerprint}
                              </span>
                            )}
                          </div>

                          <div className={`mt-1.5 text-xs ${isError ? 'text-rose-200 font-medium' : isWarn ? 'text-amber-200' : 'text-slate-200'}`}>
                            {log.message}
                          </div>

                          {log.context && Object.keys(log.context).length > 0 && (
                            <div className="mt-1.5 p-2 rounded bg-slate-900/90 text-[11px] text-slate-400 border border-slate-800/80 overflow-x-auto">
                              <pre className="font-mono whitespace-pre-wrap">{JSON.stringify(log.context, null, 2)}</pre>
                            </div>
                          )}

                          {log.stack && (
                            <details className="mt-1 text-[10px] text-slate-400">
                              <summary className="cursor-pointer hover:text-slate-200">Ver Stack Trace</summary>
                              <pre className="mt-1 p-2 bg-slate-900 rounded border border-rose-900/40 text-rose-300 overflow-x-auto whitespace-pre-wrap">
                                {log.stack}
                              </pre>
                            </details>
                          )}
                        </div>
                      );
                    })}

                  {systemLogs.length === 0 && (
                    <div className="py-12 text-center text-slate-400 text-xs">
                      No hay eventos registrados en la sesión actual.
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

        </div>

        {/* Barra de Acciones Inferior */}
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3 px-5 py-3 border-t border-slate-800 bg-slate-900/95 text-xs">
          <div className="flex items-center gap-2 text-slate-400">
            <span className={`w-2 h-2 rounded-full ${isWsConnected ? 'bg-emerald-400' : 'bg-rose-400'}`} />
            <span>
              {isWsConnected ? 'WebSocket conectado' : 'WebSocket desconectado'}
            </span>
            <span className="text-slate-600">•</span>
            <span>Versión v1.3.7</span>
          </div>


          <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
            {isPending && (
              <button
                onClick={handleSyncNow}
                disabled={isSyncing}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center gap-2 transition-all shadow-lg shadow-emerald-950/40 disabled:opacity-50"
              >
                <CloudUpload size={15} className={isSyncing ? 'animate-bounce' : ''} />
                {isSyncing ? 'Subiendo cambios...' : 'Sincronizar y Subir Ahora'}
              </button>
            )}
            <button
              onClick={onClose}
              className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold text-xs transition-colors border border-slate-700"
            >
              Cerrar
            </button>
          </div>
        </div>

      </div>
    </div>
  );
};
