import React, { useState, useMemo, useRef, useEffect } from 'react';
import { 
  X, Check, AlertCircle, FileText, Ruler, Link2, 
  Search, ArrowRight, Loader2
} from 'lucide-react';
import { useStore } from '../store/useStore';
import type { Article, ArticleMetadata } from '../types';
import { useModalClose } from '../hooks/useModalClose';

interface ArticleMetadataEditModalProps {
  article: Article;
  initialMetadata: ArticleMetadata | null;
  onSave: (updated: Partial<ArticleMetadata>) => Promise<void>;
  onClose: () => void;
}

export const ArticleMetadataEditModal: React.FC<ArticleMetadataEditModalProps> = ({
  article,
  initialMetadata,
  onSave,
  onClose
}) => {
  const { backdropProps, contentProps } = useModalClose({
    id: `article-metadata-edit-${article?.id || 'main'}`,
    isOpen: true,
    onClose,
  });

  const articles = useStore(state => state.articles);

  const [notes, setNotes] = useState(initialMetadata?.notes || '');
  const [dimensions, setDimensions] = useState(initialMetadata?.dimensions || '');
  const [substituteSku, setSubstituteSku] = useState(initialMetadata?.substitute_article_id || '');
  const [substituteNotes, setSubstituteNotes] = useState(initialMetadata?.substitute_notes || '');
  
  const [substituteSearch, setSubstituteSearch] = useState('');
  const [showSubstituteDropdown, setShowSubstituteDropdown] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const dropdownRef = useRef<HTMLDivElement>(null);

  // Cerrar dropdown al hacer click afuera
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setShowSubstituteDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Artículo sustituto seleccionado actualmente si existe
  const selectedSubstituteArticle = useMemo(() => {
    if (!substituteSku) return null;
    return articles.find(a => a.id.toUpperCase() === substituteSku.trim().toUpperCase()) || null;
  }, [substituteSku, articles]);

  // Sugerencias para el buscador de sustituto
  const substituteSuggestions = useMemo(() => {
    const q = substituteSearch.trim().toUpperCase();
    if (!q || q.length < 2) return [];

    const results: Article[] = [];
    for (const a of articles) {
      if (a.id === article.id) continue; // No se puede sustituir por sí mismo
      if (a.id.toUpperCase().includes(q) || (a.description && a.description.toUpperCase().includes(q))) {
        results.push(a);
        if (results.length >= 6) break;
      }
    }
    return results;
  }, [substituteSearch, articles, article.id]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setError(null);

    try {
      await onSave({
        notes: notes.trim(),
        dimensions: dimensions.trim(),
        substitute_article_id: substituteSku.trim().toUpperCase() || undefined,
        substitute_notes: substituteNotes.trim() || undefined
      });
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Error al guardar los datos');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div 
      className="fixed inset-0 z-[200] flex items-center justify-center p-3 md:p-6 bg-slate-950/85 backdrop-blur-md animate-in fade-in"
      {...backdropProps}
    >
      <div 
        className="bg-slate-900 border border-slate-700/80 rounded-2xl w-full max-w-2xl max-h-[92vh] flex flex-col shadow-2xl overflow-hidden"
        {...contentProps}
        role="dialog"
        aria-modal="true"
      >
        
        {/* Encabezado */}
        <div className="p-4 md:px-6 bg-slate-950 border-b border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-600/20 border border-blue-500/30 flex items-center justify-center text-blue-400 shrink-0">
              <FileText size={20} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-black text-white font-mono">
                  {article.id}
                </h2>
                <span className="text-[10px] bg-blue-500/20 text-blue-300 px-2 py-0.5 rounded-full border border-blue-500/30 font-bold">
                  NOTAS & MEDIDAS
                </span>
              </div>
              <p className="text-xs text-slate-400 truncate max-w-md mt-0.5">
                {article.description}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-white hover:bg-slate-800 rounded-xl transition-colors cursor-pointer"
          >
            <X size={20} />
          </button>
        </div>

        {/* Formulario */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-4 md:p-6 space-y-5">
          {error && (
            <div className="p-3 bg-rose-950/70 border border-rose-500/30 rounded-xl text-xs text-rose-300 flex items-center gap-2">
              <AlertCircle size={16} className="text-rose-400 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* 1. NOTAS DEL ARTÍCULO */}
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
              <FileText size={14} className="text-blue-400" />
              <span>Notas & Observaciones del Artículo</span>
              <span className="text-[10px] text-slate-400 font-normal">(Ej. "revisar la cuerda", "cuidado con empaque")</span>
            </label>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Escribe observaciones importantes para almacén y ventas, ej. 'Revisar la cuerda al surtir', 'Paso de rosca fino 1.25mm'..."
              rows={3}
              className="w-full p-3 bg-slate-950 border border-slate-700 rounded-xl text-white placeholder-slate-500 text-xs md:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 transition-all leading-relaxed"
            />
          </div>

          {/* 2. MEDIDAS Y DIMENSIONES */}
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
              <Ruler size={14} className="text-emerald-400" />
              <span>Detalles & Medidas de la Pieza</span>
              <span className="text-[10px] text-slate-400 font-normal">(Ej. "3/4 pulg x 2 pulg", "Largo 120mm, Diámetro 10mm")</span>
            </label>
            <input
              type="text"
              value={dimensions}
              onChange={(e) => setDimensions(e.target.value)}
              placeholder="Ej. Medida 3/4 pulg x 2 pulg, diámetro 15mm..."
              className="w-full p-3 bg-slate-950 border border-slate-700 rounded-xl text-white placeholder-slate-500 text-xs md:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 transition-all"
            />
          </div>

          {/* 3. ARTÍCULO SUSTITUTO / VERSIÓN MÁS NUEVA */}
          <div className="p-4 bg-slate-950 border border-slate-800 rounded-xl space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Link2 size={16} className="text-amber-400" />
                <span className="text-xs font-bold text-white">
                  Versión Más Nueva / Artículo Sustituto
                </span>
              </div>
              <span className="text-[10px] bg-amber-500/20 text-amber-300 px-2 py-0.5 rounded-full border border-amber-500/30 font-bold">
                REEMPLAZO
              </span>
            </div>

            <p className="text-[11px] text-slate-400 leading-relaxed">
              Si este artículo aún existe en bodega pero ya hay una versión más nueva en el catálogo, puedes vincularlo aquí. En la ficha saldrá un botón directo para que con un clic abra el artículo nuevo.
            </p>

            {/* Selector de SKU sustituto */}
            <div className="relative" ref={dropdownRef}>
              <label className="text-[11px] font-bold text-slate-300 block mb-1">
                Clave de la Versión Nueva:
              </label>

              <div className="relative">
                <input
                  type="text"
                  value={substituteSku}
                  onChange={(e) => {
                    const val = e.target.value.toUpperCase();
                    setSubstituteSku(val);
                    setSubstituteSearch(val);
                    setShowSubstituteDropdown(val.length >= 2);
                  }}
                  onFocus={() => {
                    if (substituteSku.length >= 2) setShowSubstituteDropdown(true);
                  }}
                  placeholder="Escribe la clave del artículo nuevo (ej. 883W...)..."
                  className="w-full pl-9 pr-9 py-2.5 bg-slate-900 border border-slate-700 rounded-xl text-white font-mono text-xs md:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" size={15} />

                {substituteSku && (
                  <button
                    type="button"
                    onClick={() => {
                      setSubstituteSku('');
                      setSubstituteSearch('');
                      setShowSubstituteDropdown(false);
                    }}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white p-1"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>

              {/* Sugerencias de búsqueda para el sustituto */}
              {showSubstituteDropdown && substituteSuggestions.length > 0 && (
                <div className="absolute left-0 right-0 top-full mt-1 bg-slate-900 border border-slate-700 rounded-xl shadow-2xl z-30 divide-y divide-slate-800 max-h-48 overflow-y-auto">
                  {substituteSuggestions.map(sArt => (
                    <button
                      key={sArt.id}
                      type="button"
                      onClick={() => {
                        setSubstituteSku(sArt.id);
                        setShowSubstituteDropdown(false);
                      }}
                      className="w-full p-2.5 text-left hover:bg-slate-800 flex items-center justify-between text-xs cursor-pointer"
                    >
                      <div className="min-w-0">
                        <span className="font-mono font-bold text-amber-400 block">{sArt.id}</span>
                        <span className="text-[11px] text-slate-300 truncate block">{sArt.description}</span>
                      </div>
                      <ArrowRight size={14} className="text-slate-500 shrink-0 ml-2" />
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Vista previa del artículo sustituto seleccionado */}
            {selectedSubstituteArticle && (
              <div className="p-2.5 bg-amber-950/30 border border-amber-500/30 rounded-lg flex items-center justify-between text-xs">
                <div className="min-w-0">
                  <span className="font-bold text-amber-300 block">
                    Artículo Enlazado: {selectedSubstituteArticle.id}
                  </span>
                  <span className="text-[11px] text-slate-300 truncate block">
                    {selectedSubstituteArticle.description}
                  </span>
                </div>
                <span className="text-[10px] text-amber-400 font-mono font-bold shrink-0 ml-2">
                  Existencia: {selectedSubstituteArticle.stock?.EXISTENCIA ?? 0} pz
                </span>
              </div>
            )}

            {/* Nota explicativa del reemplazo */}
            <div className="space-y-1 pt-1">
              <label className="text-[11px] font-bold text-slate-300 block">
                Nota Explicativa del Reemplazo:
              </label>
              <input
                type="text"
                value={substituteNotes}
                onChange={(e) => setSubstituteNotes(e.target.value)}
                placeholder="Ej. Reemplazado por versión 2026 con conector reforzado, rosca métrica..."
                className="w-full p-2.5 bg-slate-900 border border-slate-700 rounded-xl text-white placeholder-slate-500 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>

          {/* Botones de acción */}
          <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-bold transition-colors cursor-pointer"
            >
              Cancelar
            </button>

            <button
              type="submit"
              disabled={isSaving}
              className="px-5 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-lg transition-all active:scale-95 cursor-pointer disabled:opacity-50"
            >
              {isSaving ? (
                <>
                  <Loader2 size={14} className="animate-spin" />
                  <span>Guardando...</span>
                </>
              ) : (
                <>
                  <Check size={14} />
                  <span>Guardar Notas & Medidas</span>
                </>
              )}
            </button>
          </div>
        </form>

      </div>
    </div>
  );
};
