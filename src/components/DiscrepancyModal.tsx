import React, { useState, useEffect } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  X,
  RefreshCw,
  ClipboardList,
  ArrowRight,
  ShieldAlert,
  Archive,
  Layers,
  Search
} from 'lucide-react';
import {
  fetchDiscrepancies,
  resolveDiscrepancyRecord
} from '../utils/offlineQueue';
import type { WmsDiscrepancyRecord } from '../lib/idbStorage';
import { useModalClose } from '../hooks/useModalClose';

interface DiscrepancyModalProps {
  isOpen: boolean;
  onClose: () => void;
  userRole?: string;
}

export const DiscrepancyModal: React.FC<DiscrepancyModalProps> = ({
  isOpen,
  onClose,
  userRole = 'ADMIN'
}) => {
  const { backdropProps, contentProps } = useModalClose({
    id: 'discrepancy-modal',
    isOpen,
    onClose,
  });

  const [discrepancies, setDiscrepancies] = useState<WmsDiscrepancyRecord[]>([]);
  const [filterStatus, setFilterStatus] = useState<'OPEN' | 'RESOLVED' | 'ALL'>('OPEN');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedDisc, setSelectedDisc] = useState<WmsDiscrepancyRecord | null>(null);
  const [actionNotes, setActionNotes] = useState('');
  const [isResolving, setIsResolving] = useState(false);
  const [feedbackMsg, setFeedbackMsg] = useState<{ text: string; type: 'success' | 'error' } | null>(null);

  const loadData = async () => {
    try {
      const list = await fetchDiscrepancies(filterStatus === 'ALL' ? undefined : filterStatus);
      setDiscrepancies(list);
    } catch (err) {
      console.error('Error cargando discrepancias:', err);
    }
  };

  useEffect(() => {
    if (isOpen) {
      loadData();
    }
  }, [isOpen, filterStatus]);

  if (!isOpen) return null;

  const filteredList = discrepancies.filter(d => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toUpperCase();
    return (
      d.articleId.toUpperCase().includes(q) ||
      d.cellId.toUpperCase().includes(q) ||
      d.rejectionReason.toUpperCase().includes(q) ||
      (d.transactionId && d.transactionId.toUpperCase().includes(q))
    );
  });

  const handleExecuteResolution = async (
    action: 'FORCE_STOCK_OVERRIDE' | 'ADJUST_TO_ZERO' | 'REJECT_MOVEMENT' | 'CYCLIC_COUNT_ORDERED'
  ) => {
    if (!selectedDisc) return;
    setIsResolving(true);
    setFeedbackMsg(null);

    const res = await resolveDiscrepancyRecord(
      selectedDisc.id,
      action,
      actionNotes || `Resolución manual (${action}) por supervisor`,
      userRole
    );

    setIsResolving(false);
    if (res.success) {
      setFeedbackMsg({
        text: `✔ Discrepancia conciliada con acción: ${action}`,
        type: 'success'
      });
      setSelectedDisc(null);
      setActionNotes('');
      loadData();
    } else {
      setFeedbackMsg({
        text: `❌ Error al resolver discrepancia: ${res.error || 'Desconocido'}`,
        type: 'error'
      });
    }
  };

  return (
    <div 
      className="fixed inset-0 z-[90] flex items-center justify-center bg-black/70 backdrop-blur-xs p-4 animate-in fade-in duration-200"
      {...backdropProps}
    >
      <div 
        className="bg-slate-900 border border-slate-700/80 rounded-2xl w-full max-w-5xl max-h-[92vh] flex flex-col shadow-2xl text-slate-100 overflow-hidden"
        {...contentProps}
      >
        
        {/* Encabezado */}
        <div className="px-6 py-4 bg-slate-800/90 border-b border-slate-700/80 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-amber-500/20 text-amber-400 rounded-xl border border-amber-500/30">
              <ShieldAlert className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-xl font-bold tracking-tight text-white flex items-center gap-2">
                Bandeja de Discrepancias Físicas
                <span className="text-xs px-2.5 py-0.5 rounded-full font-semibold bg-amber-500/20 text-amber-300 border border-amber-500/30">
                  {discrepancies.filter(d => d.status === 'OPEN').length} Abiertas
                </span>
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Protocolo Anti-Pérdida: Movimientos rechazados en piso que requieren conciliación por supervisor
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={loadData}
              title="Recargar datos"
              className="p-2 text-slate-400 hover:text-white bg-slate-800 hover:bg-slate-700 rounded-lg transition-colors border border-slate-700"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
            <button
              onClick={onClose}
              className="p-2 text-slate-400 hover:text-white bg-slate-800 hover:bg-slate-700 rounded-lg transition-colors border border-slate-700"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Barra de Filtros y Búsqueda */}
        <div className="px-6 py-3 bg-slate-850/60 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="text-xs text-slate-400 font-medium">Estado:</span>
            <div className="inline-flex rounded-lg bg-slate-800 p-0.5 border border-slate-700">
              <button
                onClick={() => setFilterStatus('OPEN')}
                className={`px-3 py-1 rounded-md text-xs font-semibold transition-all ${
                  filterStatus === 'OPEN'
                    ? 'bg-amber-500 text-slate-950 shadow-sm'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Abiertas
              </button>
              <button
                onClick={() => setFilterStatus('RESOLVED')}
                className={`px-3 py-1 rounded-md text-xs font-semibold transition-all ${
                  filterStatus === 'RESOLVED'
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Resueltas
              </button>
              <button
                onClick={() => setFilterStatus('ALL')}
                className={`px-3 py-1 rounded-md text-xs font-semibold transition-all ${
                  filterStatus === 'ALL'
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Todas
              </button>
            </div>
          </div>

          <div className="relative w-72">
            <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-500" />
            <input
              type="text"
              placeholder="Filtrar por artículo, celda..."
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              className="w-full bg-slate-900 border border-slate-700 rounded-lg pl-9 pr-3 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-hidden focus:border-amber-500 transition-colors"
            />
          </div>
        </div>

        {/* Mensaje de retroalimentación */}
        {feedbackMsg && (
          <div
            className={`px-6 py-2.5 text-xs font-medium border-b flex items-center justify-between ${
              feedbackMsg.type === 'success'
                ? 'bg-emerald-950/70 text-emerald-300 border-emerald-800'
                : 'bg-rose-950/70 text-rose-300 border-rose-800'
            }`}
          >
            <span>{feedbackMsg.text}</span>
            <button
              onClick={() => setFeedbackMsg(null)}
              className="text-xs opacity-70 hover:opacity-100"
            >
              ✕
            </button>
          </div>
        )}

        {/* Contenido Principal con Layout de Dos Columnas */}
        <div className="flex-1 overflow-hidden grid grid-cols-1 md:grid-cols-12 min-h-0">
          
          {/* Lista de Discrepancias */}
          <div className="md:col-span-7 border-r border-slate-800 overflow-y-auto p-4 space-y-2.5">
            {filteredList.length === 0 ? (
              <div className="h-64 flex flex-col items-center justify-center text-slate-500 space-y-2">
                <CheckCircle2 className="w-10 h-10 text-emerald-500/40" />
                <p className="text-sm font-medium">No hay discrepancias que coincidan con el filtro</p>
                <p className="text-xs text-slate-600">El inventario físico y lógico está alineado</p>
              </div>
            ) : (
              filteredList.map(disc => {
                const isSelected = selectedDisc?.id === disc.id;
                const isNegative = disc.delta < 0;
                return (
                  <div
                    key={disc.id}
                    onClick={() => setSelectedDisc(disc)}
                    className={`p-3.5 rounded-xl border transition-all cursor-pointer ${
                      isSelected
                        ? 'bg-slate-800 border-amber-500/80 shadow-md ring-1 ring-amber-500/40'
                        : disc.status === 'OPEN'
                        ? 'bg-slate-900/90 border-slate-800 hover:border-slate-700 hover:bg-slate-850'
                        : 'bg-slate-950/60 border-slate-850 opacity-75 hover:opacity-100'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold tracking-wider uppercase ${
                            disc.status === 'OPEN'
                              ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                              : disc.status === 'AUDITED'
                              ? 'bg-blue-500/20 text-blue-300 border border-blue-500/30'
                              : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                          }`}
                        >
                          {disc.status}
                        </span>
                        <span className="text-xs font-mono font-bold text-white bg-slate-800 px-2 py-0.5 rounded">
                          {disc.articleId}
                        </span>
                      </div>
                      <span className="text-[11px] text-slate-400 font-mono">
                        {new Date(disc.timestamp).toLocaleString()}
                      </span>
                    </div>

                    <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
                      <div>
                        <span className="text-slate-500 text-[10px] uppercase block">Ubicación</span>
                        <span className="font-mono text-slate-200 font-medium">Celda {disc.cellId}</span>
                      </div>
                      <div>
                        <span className="text-slate-500 text-[10px] uppercase block">Movimiento Físico</span>
                        <span className={`font-mono font-bold ${isNegative ? 'text-rose-400' : 'text-emerald-400'}`}>
                          {disc.delta > 0 ? `+${disc.delta}` : disc.delta} ({disc.transactionType})
                        </span>
                      </div>
                    </div>

                    <div className="mt-2 p-2 bg-slate-950/70 rounded-lg border border-slate-800/80 text-[11px] text-rose-300 font-mono line-clamp-2">
                      {disc.rejectionReason}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Panel de Conciliación y Acciones */}
          <div className="md:col-span-5 bg-slate-950/40 p-5 flex flex-col justify-between overflow-y-auto">
            {selectedDisc ? (
              <div className="space-y-4">
                <div>
                  <h3 className="text-sm font-bold text-white flex items-center gap-2">
                    <ClipboardList className="w-4 h-4 text-amber-400" />
                    Detalles de Auditoría
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    ID: <span className="font-mono text-slate-300">{selectedDisc.id}</span>
                  </p>
                </div>

                <div className="bg-slate-900 border border-slate-800 rounded-xl p-3.5 space-y-2 text-xs">
                  <div className="flex justify-between py-1 border-b border-slate-800">
                    <span className="text-slate-400">Artículo:</span>
                    <span className="font-mono font-bold text-white">{selectedDisc.articleId}</span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-800">
                    <span className="text-slate-400">Celda:</span>
                    <span className="font-mono text-amber-300">{selectedDisc.cellId}</span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-800">
                    <span className="text-slate-400">Movimiento Intentado:</span>
                    <span className="font-mono font-bold text-rose-400">{selectedDisc.delta} unidades</span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-800">
                    <span className="text-slate-400">Operación:</span>
                    <span className="font-mono text-slate-300">{selectedDisc.transactionType}</span>
                  </div>
                  <div className="py-1">
                    <span className="text-slate-400 block mb-1">Motivo del Rechazo:</span>
                    <div className="p-2 bg-rose-950/40 border border-rose-900/60 rounded text-rose-300 font-mono text-[11px]">
                      {selectedDisc.rejectionReason}
                    </div>
                  </div>
                </div>

                {selectedDisc.status === 'OPEN' ? (
                  <div className="space-y-3">
                    <div>
                      <label className="text-xs font-semibold text-slate-300 block mb-1">
                        Notas de Supervisión / Justificación:
                      </label>
                      <textarea
                        rows={2}
                        value={actionNotes}
                        onChange={e => setActionNotes(e.target.value)}
                        placeholder="Ej. Mercancía confirmada retirada físicamente por operador en turno..."
                        className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2.5 text-xs text-white placeholder-slate-500 focus:outline-hidden focus:border-amber-500 resize-none"
                      />
                    </div>

                    <div className="space-y-2 pt-1">
                      <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider block">
                        Acciones de Conciliación:
                      </span>

                      {/* Opción 1: Ajuste Forzado */}
                      <button
                        disabled={isResolving}
                        onClick={() => handleExecuteResolution('FORCE_STOCK_OVERRIDE')}
                        className="w-full text-left p-2.5 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 hover:border-amber-500 rounded-xl transition-all flex items-center justify-between group disabled:opacity-50"
                      >
                        <div>
                          <div className="text-xs font-bold text-amber-300 group-hover:text-amber-200">
                            Ajuste Forzado de Stock Real
                          </div>
                          <div className="text-[10px] text-slate-400">
                            Acepta la salida física y registra la merma/ajuste en kardex
                          </div>
                        </div>
                        <ArrowRight className="w-4 h-4 text-amber-400 transform group-hover:translate-x-1 transition-transform" />
                      </button>

                      {/* Opción 2: Vaciar Celda a Cero */}
                      <button
                        disabled={isResolving}
                        onClick={() => handleExecuteResolution('ADJUST_TO_ZERO')}
                        className="w-full text-left p-2.5 bg-slate-900 hover:bg-slate-800 border border-slate-700 hover:border-slate-600 rounded-xl transition-all flex items-center justify-between group disabled:opacity-50"
                      >
                        <div>
                          <div className="text-xs font-bold text-slate-200">
                            Vaciar Celda a Cero (0.00)
                          </div>
                          <div className="text-[10px] text-slate-400">
                            Establece saldo a 0 y concilia la posición como vacía
                          </div>
                        </div>
                        <Archive className="w-4 h-4 text-slate-400" />
                      </button>

                      {/* Opción 3: Conteo Cíclico Inmediato */}
                      <button
                        disabled={isResolving}
                        onClick={() => handleExecuteResolution('CYCLIC_COUNT_ORDERED')}
                        className="w-full text-left p-2.5 bg-blue-500/10 hover:bg-blue-500/20 border border-blue-500/30 hover:border-blue-500 rounded-xl transition-all flex items-center justify-between group disabled:opacity-50"
                      >
                        <div>
                          <div className="text-xs font-bold text-blue-300 group-hover:text-blue-200">
                            Ordenar Conteo Cíclico
                          </div>
                          <div className="text-[10px] text-slate-400">
                            Envía alerta para conteo presencial urgente del rack
                          </div>
                        </div>
                        <Layers className="w-4 h-4 text-blue-400" />
                      </button>

                      {/* Opción 4: Producto Devuelto */}
                      <button
                        disabled={isResolving}
                        onClick={() => handleExecuteResolution('REJECT_MOVEMENT')}
                        className="w-full text-left p-2.5 bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 hover:border-rose-500 rounded-xl transition-all flex items-center justify-between group disabled:opacity-50"
                      >
                        <div>
                          <div className="text-xs font-bold text-rose-300 group-hover:text-rose-200">
                            Confirmar Mercancía Devuelta
                          </div>
                          <div className="text-[10px] text-slate-400">
                            El producto físico no salió del almacén y volvió a la estantería
                          </div>
                        </div>
                        <CheckCircle2 className="w-4 h-4 text-rose-400" />
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="p-3 bg-emerald-950/30 border border-emerald-800/50 rounded-xl text-xs space-y-1.5">
                    <div className="font-bold text-emerald-400 flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4" />
                      Discrepancia Conciliada
                    </div>
                    <div className="text-slate-300">
                      Acción: <span className="font-mono text-emerald-300">{selectedDisc.resolutionAction}</span>
                    </div>
                    {selectedDisc.resolvedBy && (
                      <div className="text-slate-400">
                        Por: <span className="text-slate-200">{selectedDisc.resolvedBy}</span> ({new Date(selectedDisc.resolvedAt || '').toLocaleString()})
                      </div>
                    )}
                    {selectedDisc.resolutionNotes && (
                      <div className="text-slate-400 italic">
                        "{selectedDisc.resolutionNotes}"
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="h-full flex flex-col items-center justify-center text-slate-500 space-y-2 p-6 text-center">
                <AlertTriangle className="w-12 h-12 text-slate-600/50" />
                <p className="text-sm font-medium text-slate-400">Selecciona una discrepancia</p>
                <p className="text-xs text-slate-500">
                  Haz clic en cualquier movimiento de la lista para ver el motivo del rechazo y ejecutar acciones de conciliación de inventario
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-3 bg-slate-850/80 border-t border-slate-800 flex items-center justify-between text-xs text-slate-400">
          <span>WMS Edison - Módulo de Auditoría de Piso & Discrepancias</span>
          <button
            onClick={onClose}
            className="px-4 py-1.5 bg-slate-800 hover:bg-slate-700 text-white rounded-lg transition-colors border border-slate-700"
          >
            Cerrar
          </button>
        </div>

      </div>
    </div>
  );
};
