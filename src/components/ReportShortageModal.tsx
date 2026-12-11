import React, { useState } from 'react';
import { 
  AlertTriangle, X, Send, Building2, Layers, 
  MapPin, CheckCircle2, Loader2, Info
} from 'lucide-react';
import { createMaterialShortageReport, type CreateShortageReportInput } from '../utils/shortageReportsDb';
import { useModalClose } from '../hooks/useModalClose';

interface ReportShortageModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialData: {
    articleId: string;
    articleDescription?: string;
    physicalQuantity?: number;
    theoreticalQuantity?: number;
    branchId: string;
    branchName?: string;
    rackName?: string;
    cellId?: string;
    cellLabel?: string;
    cellRow?: number;
    cellCol?: number;
  };
  currentUser?: {
    name?: string;
    role?: string;
  };
  onSuccess?: () => void;
}

export const ReportShortageModal: React.FC<ReportShortageModalProps> = ({
  isOpen,
  onClose,
  initialData,
  currentUser,
  onSuccess
}) => {
  const { backdropProps, contentProps } = useModalClose({
    id: `report-shortage-${initialData?.articleId || 'main'}`,
    isOpen,
    onClose,
  });

  const [notes, setNotes] = useState('');
  const [observedQuantity, setObservedQuantity] = useState<number>(0);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submittedSuccess, setSubmittedSuccess] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setErrorMsg(null);

    const payload: CreateShortageReportInput = {
      article_id: initialData.articleId,
      article_description: initialData.articleDescription || '',
      branch_id: initialData.branchId,
      branch_name: initialData.branchName || '',
      rack_name: initialData.rackName || '',
      cell_id: initialData.cellId || '',
      cell_label: initialData.cellLabel || '',
      cell_row: initialData.cellRow,
      cell_col: initialData.cellCol,
      physical_quantity: observedQuantity, // Lo que el vendedor realmente encontró (usualmente 0)
      theoretical_quantity: initialData.theoreticalQuantity ?? 0,
      reported_by_name: currentUser?.name || 'Vendedor',
      reported_by_role: currentUser?.role || 'VENTAS',
      notes: notes.trim()
    };

    const res = await createMaterialShortageReport(payload);

    setIsSubmitting(false);
    if (res.success) {
      setSubmittedSuccess(true);
      if (onSuccess) onSuccess();
      setTimeout(() => {
        setSubmittedSuccess(false);
        setNotes('');
        onClose();
      }, 1800);
    } else {
      setErrorMsg(res.error || 'No se pudo registrar el aviso de desabasto');
    }
  };

  return (
    <div 
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-fade-in"
      {...backdropProps}
    >
      <div 
        className="bg-slate-900 border border-slate-700 w-full max-w-lg rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
        {...contentProps}
        role="dialog"
        aria-modal="true"
      >
        
        {/* Cabecera del Modal */}
        <div className="bg-gradient-to-r from-amber-600/30 via-slate-800 to-slate-900 p-4 border-b border-slate-700/80 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-amber-500/20 border border-amber-500/40 text-amber-400 flex items-center justify-center shrink-0">
              <AlertTriangle size={20} />
            </div>
            <div>
              <h2 className="text-base font-black text-white tracking-wide">
                Avisar Desabasto Físico
              </h2>
              <p className="text-xs text-amber-300 font-medium">
                Notificar inmediatamente a Administración y Almacén
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        {submittedSuccess ? (
          <div className="p-8 text-center space-y-4">
            <div className="w-16 h-16 rounded-full bg-emerald-500/20 border border-emerald-500/40 text-emerald-400 flex items-center justify-center mx-auto">
              <CheckCircle2 size={36} />
            </div>
            <h3 className="text-lg font-black text-white">
              ¡Aviso Enviado a Administración!
            </h3>
            <p className="text-xs text-slate-300 max-w-sm mx-auto">
              Se ha enviado la alerta en tiempo real con la ubicación exacta, el código de pieza y las existencias para su investigación.
            </p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="p-5 overflow-y-auto space-y-4 flex-1">
            
            {/* Resumen del Artículo */}
            <div className="bg-slate-950 p-3.5 rounded-xl border border-slate-800 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">
                  Artículo Reportado
                </span>
                <span className="font-mono text-xs font-black text-blue-400 bg-blue-500/10 px-2 py-0.5 rounded border border-blue-500/20">
                  {initialData.articleId}
                </span>
              </div>
              <p className="text-sm font-bold text-slate-200 line-clamp-2">
                {initialData.articleDescription || 'Sin descripción'}
              </p>
            </div>

            {/* Ubicación Física */}
            <div className="bg-slate-950 p-3.5 rounded-xl border border-slate-800 space-y-2">
              <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider block">
                Ubicación Física en Almacén
              </span>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="flex items-center gap-1.5 text-slate-300">
                  <Building2 size={13} className="text-blue-400 shrink-0" />
                  <span className="truncate">{initialData.branchName || 'Sucursal Principal'}</span>
                </div>
                <div className="flex items-center gap-1.5 text-slate-300">
                  <Layers size={13} className="text-indigo-400 shrink-0" />
                  <span className="truncate">{initialData.rackName ? `Rack ${initialData.rackName}` : 'Sin rack'}</span>
                </div>
                <div className="flex items-center gap-1.5 text-slate-300 col-span-2">
                  <MapPin size={13} className="text-emerald-400 shrink-0" />
                  <span>
                    {initialData.cellLabel || (
                      initialData.cellRow !== undefined && initialData.cellCol !== undefined 
                        ? `Fila ${initialData.cellRow + 1}, Columna ${initialData.cellCol + 1}`
                        : 'Ubicación de anaquel'
                    )}
                  </span>
                </div>
              </div>
            </div>

            {/* Comparativa de Cantidades */}
            <div className="grid grid-cols-2 gap-3">
              <div className="bg-slate-950 p-3 rounded-xl border border-slate-800">
                <span className="text-[10px] uppercase font-bold text-slate-400 block">
                  En Sistema (Teórico ERP)
                </span>
                <div className="text-base font-black text-blue-400 font-mono mt-1">
                  {initialData.theoreticalQuantity ?? 0} <span className="text-xs text-slate-400">pzas</span>
                </div>
              </div>

              <div className="bg-slate-950 p-3 rounded-xl border border-slate-800">
                <span className="text-[10px] uppercase font-bold text-slate-400 block">
                  En Anaquel (Físico según CAD)
                </span>
                <div className="text-base font-black text-emerald-400 font-mono mt-1">
                  {initialData.physicalQuantity ?? 0} <span className="text-xs text-slate-400">pzas</span>
                </div>
              </div>
            </div>

            {/* Realidad Física que encontró el vendedor */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-200 flex items-center justify-between">
                <span>¿Cuántas piezas físicas encontraste en realidad?</span>
                <span className="text-[11px] text-amber-400 font-normal">
                  (Generalmente 0 si no hay material)
                </span>
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={observedQuantity}
                  onChange={(e) => setObservedQuantity(Math.max(0, parseInt(e.target.value) || 0))}
                  className="w-28 px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-white font-mono font-bold text-sm focus:outline-none focus:border-amber-500"
                />
                <span className="text-xs text-slate-400">piezas físicas en el lugar</span>
              </div>
            </div>

            {/* Notas / Observaciones para Almacén */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
                <span>Detalles u observaciones del vendedor</span>
                <span className="text-[11px] text-slate-400 font-normal">(Opcional)</span>
              </label>
              <textarea
                rows={3}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Ejemplo: Fui al anaquel F5-C1 y la caja está completamente vacía, el cliente ocupa 2 piezas urgentes..."
                className="w-full px-3 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-white text-xs placeholder:text-slate-500 focus:outline-none focus:border-amber-500 resize-none"
              />
            </div>

            <div className="p-3 bg-amber-950/30 border border-amber-500/20 rounded-xl flex items-start gap-2 text-xs text-amber-200/90">
              <Info size={15} className="text-amber-400 shrink-0 mt-0.5" />
              <span>
                Esta notificación avisará de inmediato al Administrador para que investigue el anaquel, audite el stock o solicite reabastecimiento.
              </span>
            </div>

            {errorMsg && (
              <div className="p-3 bg-red-950/40 border border-red-500/30 rounded-xl text-xs text-red-300">
                {errorMsg}
              </div>
            )}

            {/* Botones de acción */}
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={onClose}
                disabled={isSubmitting}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-bold transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                className="px-5 py-2 bg-gradient-to-r from-amber-600 to-amber-500 hover:from-amber-500 hover:to-amber-400 text-slate-950 font-black rounded-xl text-xs flex items-center gap-2 shadow-lg transition-all active:scale-95 cursor-pointer disabled:opacity-50"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 size={14} className="animate-spin" />
                    <span>Enviando...</span>
                  </>
                ) : (
                  <>
                    <Send size={14} />
                    <span>Avisar a Almacén / Admin</span>
                  </>
                )}
              </button>
            </div>

          </form>
        )}

      </div>
    </div>
  );
};
