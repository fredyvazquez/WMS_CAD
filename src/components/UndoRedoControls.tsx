import React from 'react';
import { Undo2, Redo2 } from 'lucide-react';
import { useStore } from '../store/useStore';

interface UndoRedoControlsProps {
  variant?: 'dark' | 'light' | 'floating' | 'inline' | 'header';
  showLabels?: boolean;
  className?: string;
  size?: 'sm' | 'md' | 'lg';
}

export const UndoRedoControls: React.FC<UndoRedoControlsProps> = ({
  variant = 'light',
  showLabels = false,
  className = '',
  size = 'md'
}) => {
  const undo = useStore(state => state.undo);
  const redo = useStore(state => state.redo);
  const canUndo = useStore(state => state.canUndo);
  const canRedo = useStore(state => state.canRedo);
  const undoCount = useStore(state => state.undoStack?.length || 0);
  const redoCount = useStore(state => state.redoStack?.length || 0);

  const isDark = variant === 'dark';
  const isFloating = variant === 'floating';
  const isHeader = variant === 'header';

  const iconSize = size === 'sm' ? 13 : size === 'lg' ? 20 : isDark ? 19 : 16;

  const baseBtnClass = "flex items-center justify-center gap-1.5 transition-all select-none rounded-lg active:scale-95 flex-shrink-0";

  const sizeClass = showLabels
    ? (size === 'sm' ? 'px-2 py-1 text-xs' : size === 'lg' ? 'px-4 py-2 text-base' : 'px-3 py-1.5 text-sm')
    : (size === 'sm' ? 'w-7 h-7 text-xs' : size === 'lg' ? 'w-12 h-12 text-base' : isDark ? 'w-10 h-10' : 'w-9 h-9');

  const undoActiveStyle = isDark
    ? "text-slate-200 hover:text-white hover:bg-slate-800 shadow-xs cursor-pointer"
    : isFloating
    ? "bg-white/95 text-slate-800 hover:bg-slate-50 border border-slate-300 shadow-md cursor-pointer hover:border-slate-400"
    : isHeader
    ? "text-slate-700 hover:text-slate-950 hover:bg-slate-200/80 cursor-pointer shadow-2xs font-bold"
    : "text-slate-700 hover:text-slate-950 hover:bg-slate-100 border border-slate-200 bg-white shadow-2xs cursor-pointer";

  const undoDisabledStyle = isDark
    ? "text-slate-600 opacity-40 cursor-not-allowed pointer-events-none"
    : isFloating
    ? "bg-slate-100 text-slate-400 border border-slate-200 opacity-50 cursor-not-allowed pointer-events-none"
    : isHeader
    ? "text-slate-400 opacity-40 cursor-not-allowed pointer-events-none"
    : "text-slate-300 border border-slate-100 bg-slate-50/50 opacity-40 cursor-not-allowed pointer-events-none";

  const redoActiveStyle = undoActiveStyle;
  const redoDisabledStyle = undoDisabledStyle;

  return (
    <div className={`flex items-center gap-1 ${className}`}>
      {/* Botón Deshacer (Undo) */}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          if (canUndo) {
            undo();
            if (navigator.vibrate) navigator.vibrate([20]);
          }
        }}
        disabled={!canUndo}
        className={`${baseBtnClass} ${sizeClass} ${canUndo ? undoActiveStyle : undoDisabledStyle}`}
        title={canUndo ? `↩️ Deshacer (${undoCount} cambio${undoCount === 1 ? '' : 's'}) • Ctrl + Z` : "No hay cambios para deshacer (Ctrl + Z)"}
        aria-label="Deshacer"
      >
        <Undo2 size={iconSize} />
        {showLabels && <span className="font-bold text-xs">Deshacer</span>}
      </button>

      {/* Botón Rehacer (Redo) */}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          if (canRedo) {
            redo();
            if (navigator.vibrate) navigator.vibrate([20]);
          }
        }}
        disabled={!canRedo}
        className={`${baseBtnClass} ${sizeClass} ${canRedo ? redoActiveStyle : redoDisabledStyle}`}
        title={canRedo ? `↪️ Rehacer (${redoCount} cambio${redoCount === 1 ? '' : 's'}) • Ctrl + Y` : "No hay cambios para rehacer (Ctrl + Y)"}
        aria-label="Rehacer"
      >
        <Redo2 size={iconSize} />
        {showLabels && <span className="font-bold text-xs">Rehacer</span>}
      </button>
    </div>
  );
};
