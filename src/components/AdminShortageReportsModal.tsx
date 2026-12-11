import React, { useState, useEffect } from 'react';
import { 
  AlertTriangle, X, Eye, CheckCircle2, 
  MapPin, Building2, Layers, Clock, 
  Check, Loader2, RefreshCw,
  Filter, MessageSquare, Map, ChevronDown, ChevronUp, Navigation
} from 'lucide-react';
import { useStore } from '../store/useStore';
import { 
  fetchMaterialShortageReports, 
  updateMaterialShortageReportStatus, 
  type MaterialShortageReport 
} from '../utils/shortageReportsDb';
import { WarehouseMiniMap } from './WarehouseMiniMap';
import { useModalClose } from '../hooks/useModalClose';
import type { Branch, Room, Rack } from '../types';

interface AdminShortageReportsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onNavigateToCAD?: (branchId: string, rackName: string) => void;
  onOpenFrontal?: (branchId: string, rackName: string, cellRow?: number, cellCol?: number) => void;
}

/**
 * Busca de forma resiliente el Rack, Cuarto y Sucursal asociados a un reporte de desabasto
 */
function findRackAndRoom(branches: Branch[], report: MaterialShortageReport): { rack: Rack | null; room: Room | null; branch: Branch | null } {
  if (!branches || branches.length === 0) return { rack: null, room: null, branch: null };

  const targetRackName = (report.rack_name || '').trim().toUpperCase();
  const targetBranchId = report.branch_id?.trim();
  const targetBranchName = (report.branch_name || '').trim().toUpperCase();

  // 1. Priorizar la sucursal del reporte si existe
  let branchCandidates = branches.filter(b => 
    (targetBranchId && b.id === targetBranchId) || 
    (targetBranchName && b.name.trim().toUpperCase() === targetBranchName)
  );
  if (branchCandidates.length === 0) {
    branchCandidates = branches;
  }

  // 2. Buscar en las sucursales candidatas
  for (const b of branchCandidates) {
    for (const r of (b.rooms || [])) {
      if (r.racks) {
        for (const rk of r.racks) {
          if (
            (targetRackName && rk.name.trim().toUpperCase() === targetRackName) ||
            rk.id === report.rack_name ||
            (report.cell_id && report.cell_id.startsWith(`${rk.id}-`))
          ) {
            return { rack: rk, room: r, branch: b };
          }
        }
      }
      if (r.areas) {
        for (const a of r.areas) {
          if (a.racks) {
            for (const rk of a.racks) {
              if (
                (targetRackName && rk.name.trim().toUpperCase() === targetRackName) ||
                rk.id === report.rack_name ||
                (report.cell_id && report.cell_id.startsWith(`${rk.id}-`))
              ) {
                return { rack: rk, room: r, branch: b };
              }
            }
          }
        }
      }
    }
  }

  // 3. Si no se encontró en la sucursal esperada, buscar en todas las sucursales
  if (branchCandidates !== branches) {
    for (const b of branches) {
      for (const r of (b.rooms || [])) {
        if (r.racks) {
          for (const rk of r.racks) {
            if (
              (targetRackName && rk.name.trim().toUpperCase() === targetRackName) ||
              rk.id === report.rack_name ||
              (report.cell_id && report.cell_id.startsWith(`${rk.id}-`))
            ) {
              return { rack: rk, room: r, branch: b };
            }
          }
        }
        if (r.areas) {
          for (const a of r.areas) {
            if (a.racks) {
              for (const rk of a.racks) {
                if (
                  (targetRackName && rk.name.trim().toUpperCase() === targetRackName) ||
                  rk.id === report.rack_name ||
                  (report.cell_id && report.cell_id.startsWith(`${rk.id}-`))
                ) {
                  return { rack: rk, room: r, branch: b };
                }
              }
            }
          }
        }
      }
    }
  }

  return { rack: null, room: null, branch: null };
}

/**
 * Convierte de forma robusta las coordenadas de celda (0-indexed) desde números o etiquetas de texto
 */
function parseCellCoords(report: MaterialShortageReport) {
  let row = report.cell_row;
  let col = report.cell_col;

  if ((row === null || row === undefined || isNaN(row)) && report.cell_label) {
    const match = report.cell_label.match(/fila\s*(\d+).*col(?:umna)?\s*(\d+)/i) || 
                  report.cell_label.match(/f(\d+)\s*c(\d+)/i) ||
                  report.cell_label.match(/(\d+)\s*[-,\/]\s*(\d+)/);
    if (match) {
      row = parseInt(match[1], 10) - 1;
      col = parseInt(match[2], 10) - 1;
    }
  }

  const hasValidCoords = row !== null && row !== undefined && !isNaN(row) &&
                         col !== null && col !== undefined && !isNaN(col);

  return {
    row: hasValidCoords ? Math.max(0, row!) : 0,
    col: hasValidCoords ? Math.max(0, col!) : 0,
    hasValidCoords
  };
}

/**
 * Miniatura interactiva de la vista frontal del rack resaltando la celda con desabasto físico
 */
const ShortageRackFrontalMiniature: React.FC<{
  rack: Rack | null;
  report: MaterialShortageReport;
  targetRow: number;
  targetCol: number;
  hasValidCoords: boolean;
}> = ({ rack, report, targetRow, targetCol, hasValidCoords }) => {
  const totalRows = Math.max(rack?.rows || 4, hasValidCoords ? targetRow + 1 : 4);
  const totalCols = Math.max(rack?.cols || 4, hasValidCoords ? targetCol + 1 : 4);

  return (
    <div className="flex flex-col h-full bg-slate-950 rounded-xl p-3 border border-slate-700/80 shadow-inner select-none">
      {/* Cabecera */}
      <div className="flex items-center justify-between text-xs pb-2 border-b border-slate-800 text-slate-300">
        <span className="font-mono font-bold text-amber-400 flex items-center gap-1.5">
          <Layers size={13} className="text-amber-500" />
          Rack {rack?.name || report.rack_name || 'Anaquel'}
        </span>
        <span className="text-[11px] font-mono text-amber-300 font-bold bg-amber-500/15 px-2 py-0.5 rounded border border-amber-500/30 flex items-center gap-1">
          🎯 Nivel {targetRow + 1}, Col {targetCol + 1}
        </span>
      </div>

      {/* Matriz física de celdas */}
      <div className="flex-1 flex flex-col justify-center items-center py-2 min-h-[190px]">
        <div 
          className="grid gap-1.5 w-full max-w-sm p-2 bg-slate-900/90 rounded-lg border border-slate-800 shadow-md"
          style={{
            gridTemplateRows: `repeat(${totalRows}, minmax(0, 1fr))`,
            gridTemplateColumns: `repeat(${totalCols}, minmax(0, 1fr))`,
          }}
        >
          {Array.from({ length: totalRows }).map((_, rIdx) =>
            Array.from({ length: totalCols }).map((_, cIdx) => {
              const isTarget = hasValidCoords && rIdx === targetRow && cIdx === targetCol;
              return (
                <div
                  key={`${rIdx}-${cIdx}`}
                  className={`aspect-4/3 rounded-md flex flex-col items-center justify-center text-[10px] font-mono font-bold transition-all relative ${
                    isTarget
                      ? 'bg-amber-500/30 border-2 border-amber-400 text-amber-200 ring-4 ring-amber-400/40 shadow-lg shadow-amber-500/40 animate-pulse scale-105 z-10'
                      : 'bg-slate-800/60 border border-slate-700/60 text-slate-500 hover:border-slate-600'
                  }`}
                  title={`Fila ${rIdx + 1}, Columna ${cIdx + 1}${isTarget ? ` - DESABASTO FÍSICO: ${report.physical_quantity} pz` : ''}`}
                >
                  {isTarget ? (
                    <>
                      <span className="text-[8px] uppercase tracking-wider text-amber-300 font-black leading-none flex items-center gap-0.5">
                        <AlertTriangle size={9} className="text-amber-400 shrink-0" />
                        DESABASTO
                      </span>
                      <span className="text-xs sm:text-sm font-black text-rose-300 leading-tight mt-0.5">
                        {report.physical_quantity} pz
                      </span>
                      <span className="text-[8px] text-slate-400 font-normal">
                        ERP: {report.theoretical_quantity} pz
                      </span>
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

      {/* Pie de la miniatura */}
      <div className="flex items-center justify-between text-[10px] text-slate-400 font-mono pt-1.5 border-t border-slate-800">
        <span className="truncate max-w-[65%]">
          Celda: <strong className="text-slate-200">{report.cell_label || `Fila ${targetRow + 1}, Col ${targetCol + 1}`}</strong>
        </span>
        <span>{totalRows} niveles × {totalCols} cols</span>
      </div>
    </div>
  );
};

export const AdminShortageReportsModal: React.FC<AdminShortageReportsModalProps> = ({
  isOpen,
  onClose,
  onNavigateToCAD,
  onOpenFrontal
}) => {
  const { backdropProps, contentProps } = useModalClose({
    id: 'admin-shortage-reports-modal',
    isOpen,
    onClose,
  });

  const [reports, setReports] = useState<MaterialShortageReport[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [filterStatus, setFilterStatus] = useState<'PENDING' | 'RESOLVED' | 'ALL'>('PENDING');
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [resolutionNotes, setResolutionNotes] = useState('');
  const [isActionLoading, setIsActionLoading] = useState(false);
  // Control de tarjetas con mapa desplegado
  const [expandedMapIds, setExpandedMapIds] = useState<Set<string>>(new Set());

  const openArticle360 = useStore(state => state.openArticle360);
  const branches = useStore(state => state.branches);

  const toggleMap = (id: string) => {
    setExpandedMapIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const loadReports = async () => {
    setIsLoading(true);
    const res = await fetchMaterialShortageReports(filterStatus);
    setIsLoading(false);
    if (res.success) {
      setReports(res.data);
      // Auto-expandir el mapa en los primeros reportes para vista inmediata
      if (res.data && res.data.length > 0) {
        setExpandedMapIds(new Set(res.data.slice(0, 3).map(r => r.id)));
      }
    }
  };

  useEffect(() => {
    if (isOpen) {
      loadReports();
    }
  }, [isOpen, filterStatus]);

  if (!isOpen) return null;

  const handleResolve = async (id: string, newStatus: 'RESOLVED' | 'DISMISSED') => {
    setIsActionLoading(true);
    const res = await updateMaterialShortageReportStatus(
      id, 
      newStatus, 
      resolutionNotes.trim(),
      'Administrador'
    );
    setIsActionLoading(false);
    if (res.success) {
      setResolvingId(null);
      setResolutionNotes('');
      loadReports();
    } else {
      alert('Error al actualizar el reporte: ' + (res.error || 'Error'));
    }
  };

  const handleGoToCAD = (report: MaterialShortageReport) => {
    if (onNavigateToCAD) {
      onNavigateToCAD(report.branch_id, report.rack_name || '');
      onClose();
    } else {
      // Navegación de respaldo vía store
      const br = branches.find(b => b.id === report.branch_id || b.name === report.branch_name);
      if (br) {
        useStore.getState().setActiveBranch(br.id);
        const rack = br.rooms?.flatMap(r => r.racks || []).find(rk => rk.name === report.rack_name);
        if (rack) {
          useStore.getState().setSelectedShapeId(rack.id);
        }
        useStore.getState().setActiveRack(null);
        onClose();
      }
    }
  };

  const handleGoToFrontal = (report: MaterialShortageReport) => {
    if (onOpenFrontal) {
      onOpenFrontal(report.branch_id, report.rack_name || '', report.cell_row, report.cell_col);
      onClose();
    } else {
      const br = branches.find(b => b.id === report.branch_id || b.name === report.branch_name);
      if (br) {
        useStore.getState().setActiveBranch(br.id);
        const rack = br.rooms?.flatMap(r => r.racks || []).find(rk => rk.name === report.rack_name);
        if (rack) {
          useStore.getState().setActiveRack(rack.id);
          onClose();
        }
      }
    }
  };

  const pendingCount = reports.filter(r => r.status === 'PENDING').length;

  return (
    <div 
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 md:p-6 bg-black/80 backdrop-blur-md animate-fade-in"
      {...backdropProps}
    >
      <div 
        className="bg-slate-900 border border-slate-700 w-full max-w-5xl rounded-2xl shadow-2xl overflow-hidden flex flex-col h-[92vh]"
        {...contentProps}
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortage-reports-modal-title"
      >
        
        {/* Encabezado */}
        <div className="bg-gradient-to-r from-amber-950/60 via-slate-900 to-slate-900 p-4 sm:px-6 border-b border-slate-800 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-500/30 text-amber-400 flex items-center justify-center shrink-0">
              <AlertTriangle size={22} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 id="shortage-reports-modal-title" className="text-lg font-black text-white tracking-wide">
                  Avisos de Desabasto Físico
                </h2>
                <span className="px-2 py-0.5 rounded-full text-xs font-black bg-amber-500/20 text-amber-300 border border-amber-500/30">
                  {pendingCount} Pendientes
                </span>
              </div>
              <p className="text-xs text-slate-400">
                Reportes enviados por vendedores al no encontrar material en el anaquel físico
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={loadReports}
              disabled={isLoading}
              className="p-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl transition-colors cursor-pointer"
              title="Recargar avisos"
            >
              <RefreshCw size={16} className={isLoading ? 'animate-spin' : ''} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 text-slate-400 hover:text-white hover:bg-slate-800 rounded-xl transition-colors cursor-pointer"
            >
              <X size={20} />
            </button>
          </div>
        </div>

        {/* Barra de Filtros */}
        <div className="bg-slate-950 px-6 py-3 border-b border-slate-800/80 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-1.5 text-xs font-bold">
            <span className="text-slate-400 mr-2 flex items-center gap-1">
              <Filter size={13} /> Filtrar:
            </span>
            <button
              type="button"
              onClick={() => setFilterStatus('PENDING')}
              className={`px-3 py-1.5 rounded-lg transition-colors cursor-pointer ${
                filterStatus === 'PENDING'
                  ? 'bg-amber-500 text-slate-950 font-black shadow'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
            >
              Pendientes
            </button>
            <button
              type="button"
              onClick={() => setFilterStatus('RESOLVED')}
              className={`px-3 py-1.5 rounded-lg transition-colors cursor-pointer ${
                filterStatus === 'RESOLVED'
                  ? 'bg-emerald-500 text-slate-950 font-black shadow'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
            >
              Atendidos / Resueltos
            </button>
            <button
              type="button"
              onClick={() => setFilterStatus('ALL')}
              className={`px-3 py-1.5 rounded-lg transition-colors cursor-pointer ${
                filterStatus === 'ALL'
                  ? 'bg-blue-600 text-white font-black shadow'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
            >
              Todos
            </button>
          </div>

          <span className="text-xs text-slate-400 font-mono">
            {reports.length} {reports.length === 1 ? 'reporte' : 'reportes'}
          </span>
        </div>

        {/* Lista de Reportes */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4">
          {isLoading ? (
            <div className="py-20 flex flex-col items-center justify-center text-slate-400 space-y-2">
              <Loader2 size={32} className="animate-spin text-amber-500" />
              <span className="text-sm font-semibold">Cargando avisos de desabasto...</span>
            </div>
          ) : reports.length === 0 ? (
            <div className="py-20 text-center space-y-3">
              <div className="w-16 h-16 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 flex items-center justify-center mx-auto">
                <CheckCircle2 size={32} />
              </div>
              <h3 className="text-base font-bold text-white">
                No hay avisos de desabasto {filterStatus === 'PENDING' ? 'pendientes' : ''}
              </h3>
              <p className="text-xs text-slate-400 max-w-sm mx-auto">
                Cuando los vendedores no encuentren un artículo en el anaquel físico y envíen un aviso, aparecerán aquí con su ubicación y acceso a su ficha 360°.
              </p>
            </div>
          ) : (
            reports.map(report => {
              const isPending = report.status === 'PENDING';
              const isResolvingThis = resolvingId === report.id;
              const isMapExpanded = expandedMapIds.has(report.id);
              const { rack, room } = findRackAndRoom(branches, report);
              const coords = parseCellCoords(report);

              return (
                <div
                  key={report.id}
                  className={`bg-slate-950 border rounded-2xl p-4 sm:p-5 shadow-lg transition-all ${
                    isPending 
                      ? 'border-amber-500/40 hover:border-amber-500/70 shadow-amber-950/20' 
                      : 'border-slate-800 opacity-85'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    
                    {/* Artículo e Información principal */}
                    <div className="space-y-1.5 flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-base font-black text-white bg-slate-900 px-2.5 py-1 rounded-lg border border-slate-700">
                          {report.article_id}
                        </span>
                        
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase ${
                          report.status === 'PENDING'
                            ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                            : report.status === 'RESOLVED'
                            ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                            : 'bg-slate-800 text-slate-400'
                        }`}>
                          {report.status === 'PENDING' ? '⚠️ Pendiente' : report.status === 'RESOLVED' ? '✅ Resuelto' : 'Descartado'}
                        </span>

                        <span className="text-[11px] text-slate-400 flex items-center gap-1 font-mono">
                          <Clock size={12} />
                          {new Date(report.created_at).toLocaleString([], {
                            day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'
                          })}
                        </span>
                      </div>

                      <p className="text-xs font-bold text-slate-200">
                        {report.article_description || 'Sin descripción'}
                      </p>

                      {/* Ubicación Exacta */}
                      <div className="flex items-center gap-3 text-xs text-slate-400 flex-wrap pt-1">
                        <span className="flex items-center gap-1 text-slate-300 font-semibold">
                          <Building2 size={13} className="text-blue-400" />
                          {report.branch_name || report.branch_id}
                        </span>
                        <span className="flex items-center gap-1 text-slate-300 font-semibold">
                          <Layers size={13} className="text-indigo-400" />
                          Rack: {report.rack_name || 'N/A'}
                        </span>
                        <span className="flex items-center gap-1 text-emerald-400 font-semibold font-mono">
                          <MapPin size={13} />
                          {report.cell_label || (
                            coords.hasValidCoords 
                              ? `Fila ${coords.row + 1}, Col ${coords.col + 1}` 
                              : 'Anaquel'
                          )}
                        </span>
                      </div>

                    </div>

                    {/* Comparativa de Cantidades Físico vs Teórico */}
                    <div className="flex items-center gap-2 bg-slate-900/90 p-2.5 rounded-xl border border-slate-800 shrink-0">
                      <div className="text-center px-2">
                        <span className="text-[9px] uppercase font-bold text-slate-400 block">Físico Visto</span>
                        <span className="text-base font-black text-rose-400 font-mono">
                          {report.physical_quantity} pz
                        </span>
                      </div>
                      <div className="w-px h-8 bg-slate-800" />
                      <div className="text-center px-2">
                        <span className="text-[9px] uppercase font-bold text-slate-400 block">Teórico ERP</span>
                        <span className="text-base font-black text-blue-400 font-mono">
                          {report.theoretical_quantity} pz
                        </span>
                      </div>
                    </div>

                  </div>

                  {/* Notas del Vendedor */}
                  {report.notes && (
                    <div className="mt-3 p-2.5 bg-amber-950/20 border border-amber-500/20 rounded-xl text-xs text-amber-200 flex items-start gap-2">
                      <MessageSquare size={14} className="text-amber-400 shrink-0 mt-0.5" />
                      <div>
                        <strong className="text-amber-300 font-bold">Observación del vendedor: </strong>
                        <span>{report.notes}</span>
                        <span className="text-[10px] text-amber-400/80 block mt-0.5 font-sans">
                          Reportado por {report.reported_by_name} ({report.reported_by_role})
                        </span>
                      </div>
                    </div>
                  )}

                  {/* Notas de resolución si está resuelto */}
                  {report.status === 'RESOLVED' && report.resolution_notes && (
                    <div className="mt-2.5 p-2 bg-emerald-950/20 border border-emerald-500/20 rounded-xl text-xs text-emerald-300">
                      <strong>Resolución por {report.resolved_by}:</strong> {report.resolution_notes}
                    </div>
                  )}

                  {/* SECCIÓN VISUAL DUAL: Mini-Mapa 2D + Vista Frontal del Rack */}
                  {isMapExpanded && (
                    <div className="mt-3.5 pt-3.5 border-t border-slate-800/80 animate-in fade-in duration-200">
                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 min-h-[220px]">
                        
                        {/* Panel 1: Mini-Mapa del Almacén con rack resaltado */}
                        <div className="flex flex-col bg-slate-950 rounded-xl p-3 border border-slate-700/80 shadow-inner">
                          <div className="flex items-center justify-between text-xs pb-2 border-b border-slate-800 text-slate-300">
                            <span className="font-mono font-bold text-blue-400 flex items-center gap-1.5">
                              <Navigation size={13} className="text-blue-500" />
                              1. Dónde pasar (Plano de Almacén)
                            </span>
                            <span className="text-[10px] text-slate-400 font-mono">
                              {report.branch_name || 'Bodega'}
                            </span>
                          </div>

                          <div className="flex-1 min-h-[200px] sm:min-h-[240px] rounded-lg overflow-hidden mt-2 relative border border-slate-800 bg-slate-950">
                            {room && rack ? (
                              <WarehouseMiniMap
                                room={room}
                                activeRackId={rack.id}
                                className="w-full h-full min-h-[200px] sm:min-h-[240px]"
                              />
                            ) : (
                              <div className="flex flex-col items-center justify-center h-full text-slate-500 text-xs p-4 text-center">
                                <MapPin size={24} className="text-slate-600 mb-1" />
                                <span>Plano arquitectónico no vinculado a este rack</span>
                              </div>
                            )}
                          </div>

                          <div className="text-[10px] text-slate-400 font-mono pt-1.5 border-t border-slate-800 mt-2 flex items-center justify-between">
                            <span>Camina hacia el rack <strong className="text-amber-400">{rack?.name || report.rack_name || 'N/A'}</strong></span>
                            <span className="text-amber-400 animate-pulse font-bold">● Rack resaltado</span>
                          </div>
                        </div>

                        {/* Panel 2: Vista Frontal del Rack con celda exacta resaltada */}
                        <ShortageRackFrontalMiniature 
                          rack={rack}
                          report={report}
                          targetRow={coords.row}
                          targetCol={coords.col}
                          hasValidCoords={coords.hasValidCoords}
                        />

                      </div>
                    </div>
                  )}

                  {/* Botonera de Acciones (360°, Mapa/Frontal, CAD, Frontal, Resolver) */}
                  <div className="mt-4 pt-3 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
                    
                    {/* Botones de Exploración */}
                    <div className="flex items-center gap-2 flex-wrap">
                      {/* Botón 360° */}
                      <button
                        type="button"
                        onClick={() => openArticle360(report.article_id)}
                        className="px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 shadow transition-all cursor-pointer active:scale-95"
                        title="Abrir ficha completa 360° con fotos, medidas, stock y equivalencias"
                      >
                        <Eye size={13} />
                        <span>Ficha 360°</span>
                      </button>

                      {/* Botón Alternar Mapa & Frontal */}
                      <button
                        type="button"
                        onClick={() => toggleMap(report.id)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 border transition-all cursor-pointer ${
                          isMapExpanded 
                            ? 'bg-amber-500 text-slate-950 font-black border-amber-400 shadow-md shadow-amber-500/20' 
                            : 'bg-slate-800 hover:bg-slate-700 text-amber-300 border-amber-500/40'
                        }`}
                        title="Mostrar u ocultar el plano del almacén y la matriz frontal del rack"
                      >
                        <Map size={13} className={isMapExpanded ? 'text-slate-950' : 'text-amber-400'} />
                        <span>{isMapExpanded ? 'Ocultar Mapa & Frontal' : 'Ver Mapa & Frontal'}</span>
                        {isMapExpanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                      </button>

                      {/* Botón Ver en CAD 2D */}
                      <button
                        type="button"
                        onClick={() => handleGoToCAD(report)}
                        className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg text-xs font-bold flex items-center gap-1.5 border border-slate-700 transition-all cursor-pointer"
                        title="Ir al plano CAD 2D general y ubicar este rack"
                      >
                        <MapPin size={13} className="text-blue-400" />
                        <span>Ver en CAD</span>
                      </button>

                      {/* Botón Ver Frontal Completo */}
                      <button
                        type="button"
                        onClick={() => handleGoToFrontal(report)}
                        className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg text-xs font-bold flex items-center gap-1.5 border border-slate-700 transition-all cursor-pointer"
                        title="Abrir vista frontal interactiva completa de la celda"
                      >
                        <Layers size={13} className="text-indigo-400" />
                        <span>Ver Frontal</span>
                      </button>
                    </div>

                    {/* Botones de Resolución */}
                    {isPending && !isResolvingThis && (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setResolvingId(report.id)}
                          className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 shadow transition-all cursor-pointer"
                        >
                          <Check size={13} />
                          <span>Atender / Resolver</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleResolve(report.id, 'DISMISSED')}
                          className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-slate-200 rounded-lg text-xs font-medium transition-colors cursor-pointer"
                        >
                          Descartar
                        </button>
                      </div>
                    )}

                  </div>

                  {/* Formulario de resolución desplegable */}
                  {isResolvingThis && (
                    <div className="mt-3 p-3 bg-slate-900 rounded-xl border border-emerald-500/30 space-y-2 animate-fade-in">
                      <label className="text-xs font-bold text-slate-200 block">
                        Nota de atención / resolución para Almacén:
                      </label>
                      <input
                        type="text"
                        value={resolutionNotes}
                        onChange={(e) => setResolutionNotes(e.target.value)}
                        placeholder="Ejemplo: Se ajustó el inventario a 0 pzas en ERP y se solicitó compra..."
                        className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-white text-xs focus:outline-none focus:border-emerald-500"
                      />
                      <div className="flex items-center justify-end gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => setResolvingId(null)}
                          disabled={isActionLoading}
                          className="px-3 py-1 bg-slate-800 text-slate-400 rounded-lg text-xs"
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          onClick={() => handleResolve(report.id, 'RESOLVED')}
                          disabled={isActionLoading}
                          className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-bold flex items-center gap-1"
                        >
                          {isActionLoading ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />}
                          <span>Confirmar Resuelto</span>
                        </button>
                      </div>
                    </div>
                  )}

                </div>
              );
            })
          )}
        </div>

        {/* Pie del modal */}
        <div className="bg-slate-950 p-3 px-6 border-t border-slate-800 flex items-center justify-between text-xs text-slate-400 shrink-0">
          <span>WMS Edison • Control de Desabastos Físicos</span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 bg-slate-800 hover:bg-slate-700 text-white rounded-lg text-xs font-bold transition-colors cursor-pointer"
          >
            Cerrar
          </button>
        </div>

      </div>
    </div>
  );
};
