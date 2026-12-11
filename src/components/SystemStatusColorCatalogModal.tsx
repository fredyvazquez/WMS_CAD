import React, { useState } from 'react';
import { 
  X, Activity, Radio, CloudUpload, Clock
} from 'lucide-react';
import { useModalClose } from '../hooks/useModalClose';
import { useStore } from '../store/useStore';
import { getRealtimeTelemetry } from '../lib/realtime';

export type SystemStatusType = 'SYNCING' | 'PENDING' | 'CONNECTED' | 'CONNECTING' | 'DISCONNECTED';

interface SystemStatusColorCatalogModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenAdvancedDiagnostics?: () => void;
  currentState?: SystemStatusType;
}

export const SystemStatusColorCatalogModal: React.FC<SystemStatusColorCatalogModalProps> = ({
  isOpen,
  onClose,
  onOpenAdvancedDiagnostics,
  currentState: propState,
}) => {
  const { backdropProps, contentProps } = useModalClose({
    id: 'system-status-color-catalog-modal',
    isOpen,
    onClose,
  });

  const {
    syncStatus,
    isCloudLoading,
    hasPendingLocalChanges,
    offlineQueueCount,
    saveToCloud,
    flushOfflineQueueNow,
  } = useStore();

  const [isSyncingNow, setIsSyncingNow] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState<string | null>(null);

  // Determinar estado actual en vivo si no viene como prop
  const telemetry = getRealtimeTelemetry();
  const isSyncInProgress = syncStatus === 'saving' || isCloudLoading || isSyncingNow;
  const hasPendingChanges = hasPendingLocalChanges || offlineQueueCount > 0;
  const isWsConnecting = telemetry.state === 'CONNECTING';

  const liveState: SystemStatusType = propState || (
    isSyncInProgress
      ? 'SYNCING'
      : hasPendingChanges
      ? 'PENDING'
      : (telemetry.state === 'DISCONNECTED' || syncStatus === 'error')
      ? 'DISCONNECTED'
      : isWsConnecting
      ? 'CONNECTING'
      : 'CONNECTED'
  );

  if (!isOpen) return null;

  const handleManualSync = async () => {
    setIsSyncingNow(true);
    setSyncFeedback(null);
    try {
      if (offlineQueueCount > 0) {
        await flushOfflineQueueNow();
      }
      const res = await saveToCloud();
      if (res.success) {
        setSyncFeedback('✔ ¡Sincronizado con éxito con PostgreSQL!');
      } else {
        setSyncFeedback(`⚠️ ${res.error || 'No se pudo sincronizar en este momento. Los datos siguen seguros localmente.'}`);
      }
    } catch (err: any) {
      setSyncFeedback(`⚠️ Error: ${err?.message || 'Error inesperado al sincronizar'}`);
    } finally {
      setIsSyncingNow(false);
    }
  };

  const statusCatalog = [
    {
      id: 'SYNCING' as SystemStatusType,
      colorName: 'Azul Intermitente',
      label: 'Sincronizando con la Nube',
      dotClass: 'bg-blue-500 shadow-[0_0_12px_rgba(59,130,246,0.9)]',
      pingClass: 'bg-blue-400',
      badgeClass: 'bg-blue-500/15 text-blue-300 border-blue-500/30',
      cardBorder: 'border-blue-500/50 bg-blue-950/20',
      description: 'El sistema está transmitiendo activamente información con la base de datos PostgreSQL.',
      details: 'Ocurre al guardar cambios en racks, celdas o fotos, o al descargar datos nuevos. Este estado dura solo unos segundos mientras viaja la información.',
      recommendation: 'Espera unos instantes. El foco cambiará a Verde automáticamente cuando la transferencia termine.',
    },
    {
      id: 'PENDING' as SystemStatusType,
      colorName: 'Naranja / Ámbar',
      label: 'Cambios Pendientes (Guardado Local)',
      dotClass: 'bg-orange-500 shadow-[0_0_12px_rgba(249,115,22,0.9)]',
      pingClass: 'bg-orange-400',
      badgeClass: 'bg-orange-500/15 text-orange-300 border-orange-500/30',
      cardBorder: 'border-orange-500/50 bg-orange-950/20',
      description: 'Tienes modificaciones locales guardadas de forma segura en la memoria de este celular o computadora.',
      details: 'Los conteos, movimientos o ediciones están protegidos contra caídas de internet. El sistema intentará sincronizarlos con la nube de forma automática tan pronto detecte conexión estable.',
      recommendation: 'Tus datos están 100% seguros. Puedes continuar trabajando con normalidad o presionar "Sincronizar Ahora" si tienes buena señal de red.',
    },
    {
      id: 'CONNECTED' as SystemStatusType,
      colorName: 'Verde Brillante',
      label: 'En Línea y 100% Sincronizado',
      dotClass: 'bg-emerald-500 shadow-[0_0_12px_rgba(16,185,129,0.9)]',
      pingClass: 'bg-emerald-400',
      badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
      cardBorder: 'border-emerald-500/50 bg-emerald-950/20',
      description: 'Conexión en vivo activa con PostgreSQL y sin cambios pendientes.',
      details: 'Todos los celulares, pistolas lectoras y computadoras conectadas tienen los mismos datos al día en tiempo real mediante WebSockets.',
      recommendation: 'Estado óptimo. Todo el almacén está sincronizado.',
    },
    {
      id: 'CONNECTING' as SystemStatusType,
      colorName: 'Amarillo',
      label: 'Conectando / Reconectando',
      dotClass: 'bg-yellow-400 shadow-[0_0_10px_rgba(250,204,21,0.8)]',
      pingClass: 'bg-yellow-400',
      badgeClass: 'bg-yellow-500/15 text-yellow-300 border-yellow-500/30',
      cardBorder: 'border-yellow-500/50 bg-yellow-950/20',
      description: 'Estableciendo enlace de canal en tiempo real con el servidor.',
      details: 'Ocurre al abrir la aplicación, al cambiar de antena Wi-Fi o tras una breve interrupción en la señal móvil.',
      recommendation: 'Espera unos segundos mientras se negocia la conexión segura.',
    },
    {
      id: 'DISCONNECTED' as SystemStatusType,
      colorName: 'Rojo',
      label: 'Desconectado / Sin Conexión',
      dotClass: 'bg-rose-500 shadow-[0_0_10px_rgba(244,63,94,0.8)]',
      pingClass: null,
      badgeClass: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
      cardBorder: 'border-rose-500/50 bg-rose-950/20',
      description: 'Sin enlace con el servidor de base de datos o sin conexión a internet.',
      details: 'El dispositivo no puede comunicarse con PostgreSQL. WMS Edison activa automáticamente el motor de contingencia offline.',
      recommendation: 'Revisa tu Wi-Fi o datos móviles. Puedes seguir registrando conteos y lecturas: se guardarán en la cola local de este equipo.',
    },
  ];

  const currentInfo = statusCatalog.find(s => s.id === liveState) || statusCatalog[2];

  return (
    <div 
      className="fixed inset-0 z-[110] bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-3 sm:p-5 animate-in fade-in duration-200"
      {...backdropProps}
    >
      <div 
        className="bg-slate-900 border border-slate-700/80 w-full max-w-2xl max-h-[92vh] rounded-2xl shadow-2xl flex flex-col overflow-hidden text-white"
        {...contentProps}
      >
        {/* Encabezado */}
        <div className="px-5 py-4 bg-slate-950/80 border-b border-slate-800 flex items-center justify-between flex-shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-blue-600/20 border border-blue-500/30 text-blue-400 rounded-xl">
              <Radio size={22} className="animate-pulse" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold text-white flex items-center gap-2">
                <span>Catálogo de Colores del Foco de Estado</span>
                <span className="text-[11px] font-mono font-bold bg-slate-800 text-slate-300 px-2 py-0.5 rounded-full border border-slate-700">
                  v1.3.7
                </span>
              </h2>
              <p className="text-xs text-slate-400">
                Guía rápida de sincronización, red y telemetría de WMS Edison
              </p>
            </div>
          </div>
          <button 
            type="button"
            onClick={onClose}
            className="p-1.5 hover:bg-slate-800 text-slate-400 hover:text-white rounded-lg transition-colors cursor-pointer"
            title="Cerrar ventana"
          >
            <X size={20} />
          </button>
        </div>

        {/* Tarjeta de Estado Actual en Vivo */}
        <div className="p-4 sm:p-5 bg-slate-950/40 border-b border-slate-800/80 flex-shrink-0">
          <div className={`p-4 rounded-xl border ${currentInfo.cardBorder} flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-lg`}>
            <div className="flex items-center gap-3.5">
              <div className="relative flex h-5 w-5 items-center justify-center flex-shrink-0">
                {currentInfo.pingClass && (
                  <span className={`animate-ping absolute inline-flex h-full w-full rounded-full ${currentInfo.pingClass} opacity-75`}></span>
                )}
                <span className={`relative inline-flex rounded-full h-3.5 w-3.5 ${currentInfo.dotClass}`}></span>
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs uppercase font-extrabold tracking-wider text-slate-400">
                    Tu Estado Actual:
                  </span>
                  <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold border ${currentInfo.badgeClass}`}>
                    {currentInfo.label}
                  </span>
                </div>
                <p className="text-xs text-slate-300 mt-1">
                  {currentInfo.description}
                </p>
                {hasPendingChanges && (
                  <p className="text-[11px] text-amber-400 font-semibold mt-1 flex items-center gap-1">
                    <Clock size={13} />
                    <span>Hay modificaciones pendientes en este dispositivo (Cola: {offlineQueueCount} ops).</span>
                  </p>
                )}
              </div>
            </div>

            {/* Acción rápida si hay pendientes */}
            {(hasPendingChanges || liveState === 'PENDING') && (
              <button
                type="button"
                onClick={handleManualSync}
                disabled={isSyncingNow}
                className="w-full sm:w-auto px-3.5 py-2 bg-blue-600 hover:bg-blue-500 active:scale-95 disabled:opacity-50 text-white rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 shadow-md flex-shrink-0 cursor-pointer"
              >
                <CloudUpload size={15} className={isSyncingNow ? 'animate-bounce' : ''} />
                <span>{isSyncingNow ? 'Sincronizando...' : 'Sincronizar Ahora'}</span>
              </button>
            )}
          </div>

          {syncFeedback && (
            <div className="mt-2.5 px-3 py-1.5 rounded-lg bg-slate-800 text-xs border border-slate-700 text-slate-200 animate-in fade-in duration-150">
              {syncFeedback}
            </div>
          )}
        </div>

        {/* Lista del Catálogo de Colores */}
        <div className="p-4 sm:p-5 overflow-y-auto space-y-3 flex-1 bg-slate-900/60">
          <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">
            Significado de cada color del foco:
          </div>

          {statusCatalog.map((item) => {
            const isCurrent = item.id === liveState;

            return (
              <div 
                key={item.id}
                className={`p-3.5 rounded-xl border transition-all ${
                  isCurrent 
                    ? `${item.cardBorder} ring-1 ring-blue-400/40 shadow-md` 
                    : 'border-slate-800/90 bg-slate-900/40 hover:bg-slate-800/40'
                }`}
              >
                <div className="flex items-start gap-3.5">
                  {/* Foco visual idéntico al de la barra */}
                  <div className="pt-1 flex-shrink-0">
                    <div className="relative flex h-5 w-5 items-center justify-center">
                      {item.pingClass && (
                        <span className={`animate-ping absolute inline-flex h-full w-full rounded-full ${item.pingClass} opacity-75`}></span>
                      )}
                      <span className={`relative inline-flex rounded-full h-3 w-3 ${item.dotClass}`}></span>
                    </div>
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap justify-between">
                      <div className="flex items-center gap-2">
                        <h4 className="text-xs sm:text-sm font-bold text-white">
                          {item.colorName}
                        </h4>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${item.badgeClass}`}>
                          {item.label}
                        </span>
                      </div>
                      {isCurrent && (
                        <span className="px-2 py-0.5 rounded text-[10px] font-black bg-blue-500 text-white uppercase tracking-wider">
                          Activo Ahora
                        </span>
                      )}
                    </div>

                    <p className="text-xs text-slate-300 mt-1 leading-relaxed">
                      {item.description} {item.details}
                    </p>

                    <div className="mt-2 text-[11px] text-slate-400 bg-slate-950/50 p-2 rounded-lg border border-slate-800/80 flex items-start gap-1.5">
                      <strong className="text-slate-300 font-semibold whitespace-nowrap">Consejo:</strong>
                      <span>{item.recommendation}</span>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Footer con acciones */}
        <div className="px-5 py-3.5 bg-slate-950/90 border-t border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-2.5 flex-shrink-0">
          <div className="text-[11px] text-slate-400 text-center sm:text-left">
            <span>El foco en la barra izquierda nunca desplaza los iconos.</span>
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
            {onOpenAdvancedDiagnostics && (
              <button
                type="button"
                onClick={onOpenAdvancedDiagnostics}
                className="px-3.5 py-2 text-xs font-bold text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 rounded-xl transition-colors border border-slate-700 flex items-center gap-1.5 cursor-pointer"
              >
                <Activity size={14} className="text-blue-400" />
                <span>Ver Diagnóstico Técnico Avanzado</span>
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-500 active:scale-95 rounded-xl transition-all shadow-md cursor-pointer"
            >
              Entendido
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
