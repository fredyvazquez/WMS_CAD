import React, { useState, useMemo } from 'react';
import { 
  X, Camera, Search, AlertCircle, CheckCircle2, 
  ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight,
  Package, Eye
} from 'lucide-react';
import type { Article } from '../types';
import type { CoverageStats } from '../utils/articleMetadataDb';

interface PhotoCoveragePanelProps {
  articles: Article[];
  coverageStats: CoverageStats;
  onSelectArticle: (article: Article) => void;
  onOpenPhotoManager: (article: Article) => void;
  onClose: () => void;
}

export const PhotoCoveragePanel: React.FC<PhotoCoveragePanelProps> = ({
  articles,
  coverageStats,
  onSelectArticle,
  onOpenPhotoManager,
  onClose
}) => {
  const [filterType, setFilterType] = useState<'WITHOUT_PHOTOS' | 'WITH_PHOTOS' | 'ALL'>('WITHOUT_PHOTOS');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 40;

  // Filtrado reactivo de artículos
  const filteredList = useMemo(() => {
    const q = searchQuery.trim().toUpperCase();
    const skusWithPhotos = coverageStats.skusWithPhotos;

    return articles.filter(art => {
      if (!art || !art.id) return false;
      const sku = art.id.trim().toUpperCase();
      const hasPhoto = skusWithPhotos.has(sku);

      // 1. Filtro por estatus de foto
      if (filterType === 'WITHOUT_PHOTOS' && hasPhoto) return false;
      if (filterType === 'WITH_PHOTOS' && !hasPhoto) return false;

      // 2. Filtro por búsqueda de texto
      if (q) {
        const matchesSku = sku.includes(q);
        const matchesDesc = art.description && art.description.toUpperCase().includes(q);
        if (!matchesSku && !matchesDesc) return false;
      }

      return true;
    });
  }, [articles, coverageStats.skusWithPhotos, filterType, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredList.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const paginatedArticles = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredList.slice(start, start + pageSize);
  }, [filteredList, currentPage, pageSize]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 md:p-6 bg-slate-950/85 backdrop-blur-md animate-in fade-in">
      <div className="bg-slate-900 border border-slate-700/80 rounded-2xl w-full max-w-5xl max-h-[92vh] flex flex-col shadow-2xl overflow-hidden">
        
        {/* ============================================================ */}
        {/* ENCABEZADO                                                   */}
        {/* ============================================================ */}
        <div className="p-4 md:px-6 bg-slate-950 border-b border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-purple-600/20 border border-purple-500/30 flex items-center justify-center text-purple-400 shrink-0">
              <Camera size={20} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-black text-white">
                  Auditoría de Cobertura Fotográfica
                </h2>
                <span className="text-[10px] bg-purple-500/20 text-purple-300 px-2 py-0.5 rounded-full border border-purple-500/30 font-bold font-mono">
                  {coverageStats.percentageWithoutPhotos}% SIN FOTOS
                </span>
              </div>
              <p className="text-xs text-slate-400">
                Monitorea qué porcentaje de artículos tienen fotos registradas y cuáles faltan por fotografiar.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-white hover:bg-slate-800 rounded-xl transition-colors cursor-pointer"
            title="Cerrar panel"
          >
            <X size={20} />
          </button>
        </div>

        {/* ============================================================ */}
        {/* TARJETAS DE MÉTRICAS & PORCENTAJES                          */}
        {/* ============================================================ */}
        <div className="p-4 md:px-6 bg-slate-950/50 border-b border-slate-800 grid grid-cols-1 sm:grid-cols-3 gap-3 shrink-0">
          
          {/* Tarjeta 1: Sin Fotos (Alerta) */}
          <div className="p-3.5 bg-rose-950/20 border border-rose-500/30 rounded-xl space-y-1">
            <div className="flex items-center justify-between text-xs font-bold text-rose-300">
              <span>Artículos Sin Fotos</span>
              <span className="font-mono text-sm">{coverageStats.percentageWithoutPhotos}%</span>
            </div>
            <div className="text-xl font-black text-white font-mono">
              {coverageStats.totalWithoutPhotos.toLocaleString()} <span className="text-xs text-slate-400 font-normal">piezas</span>
            </div>
            {/* Barra de progreso */}
            <div className="w-full bg-slate-800 h-1.5 rounded-full overflow-hidden mt-1">
              <div 
                className="bg-rose-500 h-full rounded-full transition-all"
                style={{ width: `${coverageStats.percentageWithoutPhotos}%` }}
              />
            </div>
          </div>

          {/* Tarjeta 2: Con Fotos (Completados) */}
          <div className="p-3.5 bg-emerald-950/20 border border-emerald-500/30 rounded-xl space-y-1">
            <div className="flex items-center justify-between text-xs font-bold text-emerald-300">
              <span>Con Fotos Registradas</span>
              <span className="font-mono text-sm">{coverageStats.percentageWithPhotos}%</span>
            </div>
            <div className="text-xl font-black text-white font-mono">
              {coverageStats.totalWithPhotos.toLocaleString()} <span className="text-xs text-slate-400 font-normal">piezas</span>
            </div>
            <div className="w-full bg-slate-800 h-1.5 rounded-full overflow-hidden mt-1">
              <div 
                className="bg-emerald-500 h-full rounded-full transition-all"
                style={{ width: `${coverageStats.percentageWithPhotos}%` }}
              />
            </div>
          </div>

          {/* Tarjeta 3: Total del Catálogo */}
          <div className="p-3.5 bg-slate-900 border border-slate-800 rounded-xl space-y-1">
            <div className="flex items-center justify-between text-xs font-bold text-slate-300">
              <span>Total Catálogo Maestro</span>
              <Package size={14} className="text-blue-400" />
            </div>
            <div className="text-xl font-black text-blue-400 font-mono">
              {coverageStats.totalCatalogArticles.toLocaleString()} <span className="text-xs text-slate-400 font-normal">artículos</span>
            </div>
            <span className="text-[10px] text-slate-400 block mt-0.5">
              100% inventario ERP conectado
            </span>
          </div>

        </div>

        {/* ============================================================ */}
        {/* BARRA DE FILTROS Y BÚSQUEDA                                 */}
        {/* ============================================================ */}
        <div className="p-4 md:px-6 bg-slate-950/80 border-b border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-3 shrink-0">
          
          {/* Pestañas de Filtro */}
          <div className="flex items-center gap-1.5 w-full sm:w-auto">
            <button
              type="button"
              onClick={() => {
                setFilterType('WITHOUT_PHOTOS');
                setPage(1);
              }}
              className={`flex-1 sm:flex-initial px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                filterType === 'WITHOUT_PHOTOS'
                  ? 'bg-rose-600 text-white shadow'
                  : 'bg-slate-800 text-slate-400 hover:text-white'
              }`}
            >
              Sin Fotos ({coverageStats.totalWithoutPhotos})
            </button>

            <button
              type="button"
              onClick={() => {
                setFilterType('WITH_PHOTOS');
                setPage(1);
              }}
              className={`flex-1 sm:flex-initial px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                filterType === 'WITH_PHOTOS'
                  ? 'bg-emerald-600 text-white shadow'
                  : 'bg-slate-800 text-slate-400 hover:text-white'
              }`}
            >
              Con Fotos ({coverageStats.totalWithPhotos})
            </button>

            <button
              type="button"
              onClick={() => {
                setFilterType('ALL');
                setPage(1);
              }}
              className={`flex-1 sm:flex-initial px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                filterType === 'ALL'
                  ? 'bg-blue-600 text-white shadow'
                  : 'bg-slate-800 text-slate-400 hover:text-white'
              }`}
            >
              Todos
            </button>
          </div>

          {/* Buscador de Código Directo */}
          <div className="relative w-full sm:w-72">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={15} />
            <input
              type="text"
              placeholder="Buscar código o descripción..."
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setPage(1);
              }}
              className="w-full pl-9 pr-8 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white placeholder-slate-500 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setPage(1);
                }}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
              >
                <X size={14} />
              </button>
            )}
          </div>

        </div>

        {/* ============================================================ */}
        {/* LISTA / TABLA DE ARTÍCULOS                                   */}
        {/* ============================================================ */}
        <div className="flex-1 overflow-y-auto p-4 md:px-6">
          {filteredList.length === 0 ? (
            <div className="py-16 text-center space-y-3">
              <CheckCircle2 size={36} className="text-emerald-400 mx-auto" />
              <p className="text-sm font-bold text-white">
                No se encontraron artículos con los filtros seleccionados
              </p>
              <p className="text-xs text-slate-400">
                Prueba cambiando el texto de búsqueda o el tipo de filtro.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {paginatedArticles.map(art => {
                const sku = art.id.trim().toUpperCase();
                const meta = coverageStats.metadataMap.get(sku);
                const photoCount = meta?.images?.length || 0;
                const hasPhotos = photoCount > 0;
                const totalStock = art.stock?.EXISTENCIA ?? 0;

                return (
                  <div
                    key={art.id}
                    className="p-3 bg-slate-950 border border-slate-800 hover:border-slate-700 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors"
                  >
                    {/* Clave y Descripción */}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono font-bold text-white text-sm">
                          {art.id}
                        </span>

                        {hasPhotos ? (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 flex items-center gap-1">
                            <CheckCircle2 size={10} />
                            {photoCount} {photoCount === 1 ? 'foto' : 'fotos'}
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/20 text-rose-300 border border-rose-500/30 flex items-center gap-1">
                            <AlertCircle size={10} />
                            Sin fotos
                          </span>
                        )}

                        <span className="text-[11px] text-slate-400">
                          Existencia ERP: <strong className="text-slate-200">{totalStock} pzas</strong>
                        </span>
                      </div>

                      <p className="text-xs text-slate-300 truncate mt-1">
                        {art.description || 'Sin descripción'}
                      </p>
                    </div>

                    {/* Botones de acción inmediata */}
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => onSelectArticle(art)}
                        className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg text-xs font-semibold flex items-center gap-1 transition-colors cursor-pointer"
                        title="Ver ficha técnica completa en el buscador"
                      >
                        <Eye size={13} />
                        <span>Ver Ficha</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => onOpenPhotoManager(art)}
                        className="px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 shadow transition-all active:scale-95 cursor-pointer"
                        title="Tomar o agregar fotos a este artículo"
                      >
                        <Camera size={13} />
                        <span>{hasPhotos ? 'Gestionar Fotos' : 'Tomar Fotos'}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* ============================================================ */}
        {/* PAGINACIÓN INFERIOR                                          */}
        {/* ============================================================ */}
        <div className="p-3 md:px-6 bg-slate-950 border-t border-slate-800 flex items-center justify-between text-xs text-slate-400 shrink-0">
          <div>
            Mostrando <strong>{paginatedArticles.length}</strong> de <strong>{filteredList.length.toLocaleString()}</strong> artículos
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={currentPage <= 1}
              onClick={() => setPage(1)}
              className="p-1.5 bg-slate-800 text-slate-300 rounded-lg hover:bg-slate-700 disabled:opacity-40"
              title="Primera página"
            >
              <ChevronsLeft size={15} />
            </button>
            <button
              type="button"
              disabled={currentPage <= 1}
              onClick={() => setPage(p => Math.max(1, p - 1))}
              className="p-1.5 bg-slate-800 text-slate-300 rounded-lg hover:bg-slate-700 disabled:opacity-40"
              title="Página anterior"
            >
              <ChevronLeft size={15} />
            </button>

            <span className="px-2 font-mono font-bold text-white">
              {currentPage} / {totalPages}
            </span>

            <button
              type="button"
              disabled={currentPage >= totalPages}
              onClick={() => setPage(p => Math.min(totalPages, p + 1))}
              className="p-1.5 bg-slate-800 text-slate-300 rounded-lg hover:bg-slate-700 disabled:opacity-40"
              title="Página siguiente"
            >
              <ChevronRight size={15} />
            </button>
            <button
              type="button"
              disabled={currentPage >= totalPages}
              onClick={() => setPage(totalPages)}
              className="p-1.5 bg-slate-800 text-slate-300 rounded-lg hover:bg-slate-700 disabled:opacity-40"
              title="Última página"
            >
              <ChevronsRight size={15} />
            </button>
          </div>
        </div>

      </div>
    </div>
  );
};
