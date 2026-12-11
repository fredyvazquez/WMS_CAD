import React, { useState, useMemo, useEffect, useRef } from 'react';
import { useStore } from '../store/useStore';
import { 
  Search, Camera, X, MapPin, Eye, Map as MapIcon, 
  Copy, Check, Building2, Package, Layers, 
  Tag, AlertCircle, AlertTriangle,
  ArrowRight, Clock, Sparkles, FileText, Ruler, Link2,
  RefreshCw, Warehouse, ChevronLeft, ChevronRight, Maximize2,
  Edit3, Loader2
} from 'lucide-react';
import { CameraScanner } from './CameraScanner';
import { ArticlePhotoManagerModal } from './ArticlePhotoManagerModal';
import { ArticleMetadataEditModal } from './ArticleMetadataEditModal';
import { PhotoCoveragePanel } from './PhotoCoveragePanel';
import { CODE_STATUS_DEFINITIONS } from '../utils/codeStatus';
import { getArticlePhysicalLocations, type ArticlePhysicalLocation } from '../utils/connectedArticleData';
import { 
  getArticleMetadata, 
  saveArticleMetadata, 
  fetchAllArticleMetadataSummaries, 
  calculatePhotoCoverage, 
  type CoverageStats 
} from '../utils/articleMetadataDb';
import { ExchangeRateModal } from './ExchangeRateModal';
import { ReportShortageModal } from './ReportShortageModal';
import { 
  getStoredExchangeRates, 
  convertToMxn, 
  fetchLiveExchangeRates, 
  getArticleCurrency,
  type ExchangeRates 
} from '../utils/exchangeRates';
import type { Article, ArticleMetadata, ArticleImage } from '../types';

interface ArticleSearchViewProps {
  initialSku?: string;
  onNavigateToCAD: (location: ArticlePhysicalLocation, articleId: string) => void;
  onOpenFrontal: (location: ArticlePhysicalLocation, articleId: string) => void;
}

export const ArticleSearchView: React.FC<ArticleSearchViewProps> = ({
  initialSku = '',
  onNavigateToCAD,
  onOpenFrontal
}) => {
  const articles = useStore(state => state.articles);
  const branches = useStore(state => state.branches);
  const currentUserRole = useStore(state => state.currentUserRole);
  const searchRemoteArticles = useStore(state => state.searchRemoteArticles);

  const [query, setQuery] = useState(initialSku);
  const [selectedArticle, setSelectedArticle] = useState<Article | null>(null);
  const [selectedPriceList, setSelectedPriceList] = useState<'a' | 'b' | 'c' | 'd' | 'e' | 'f'>('a');
  const [selectedMetadata, setSelectedMetadata] = useState<ArticleMetadata | null>(null);
  const [isLoadingMetadata, setIsLoadingMetadata] = useState(false);
  const [remoteSuggestions, setRemoteSuggestions] = useState<Article[]>([]);
  const [isSearchingRemote, setIsSearchingRemote] = useState(false);

  // Modales
  const [showScanner, setShowScanner] = useState(false);
  const [showPhotoModal, setShowPhotoModal] = useState(false);
  const [showEditMetadataModal, setShowEditMetadataModal] = useState(false);
  const [showCoveragePanel, setShowCoveragePanel] = useState(false);
  const [showExchangeModal, setShowExchangeModal] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [shortageReportData, setShortageReportData] = useState<{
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
  } | null>(null);

  // Tipos de cambio (USD / EUR a MXN)
  const [exchangeRates, setExchangeRates] = useState<ExchangeRates>(getStoredExchangeRates);

  // Estadísticas de cobertura fotográfica
  const [coverageStats, setCoverageStats] = useState<CoverageStats>(() => {
    return calculatePhotoCoverage(articles, new Map());
  });

  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [recentSearches, setRecentSearches] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('wms_recent_article_searches');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  const inputRef = useRef<HTMLInputElement>(null);

  // Map rápido de artículos por SKU
  const articlesMap = useMemo(() => {
    const map = new Map<string, Article>();
    for (const a of articles) {
      if (a && a.id) {
        map.set(a.id.trim().toUpperCase(), a);
      }
    }
    return map;
  }, [articles]);

  // Mapa de existencias físicas acumuladas por SKU en toda la bodega
  const physicalStockMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const b of (branches || [])) {
      for (const r of (b.rooms || [])) {
        const scanRacks = (racks: any[]) => {
          for (const rk of (racks || [])) {
            for (const c of (rk.cells || [])) {
              if (Array.isArray(c.items) && c.items.length > 0) {
                for (const it of c.items) {
                  if (it && it.articleId) {
                    const key = it.articleId.trim().toUpperCase();
                    map.set(key, (map.get(key) || 0) + (Number(it.quantity) || 0));
                  }
                }
              } else if (c.articleId) {
                const key = c.articleId.trim().toUpperCase();
                map.set(key, (map.get(key) || 0) + (Number(c.quantity) || 0));
              }
            }
          }
        };
        scanRacks(r.racks);
        for (const a of (r.areas || [])) {
          scanRacks(a.racks);
        }
      }
    }
    return map;
  }, [branches]);

  // Cargar estadísticas iniciales de cobertura fotográfica
  const refreshCoverage = async () => {
    try {
      const metaMap = await fetchAllArticleMetadataSummaries();
      const stats = calculatePhotoCoverage(articles, metaMap);
      setCoverageStats(stats);
    } catch (err) {
      console.warn('Error al calcular cobertura de fotos:', err);
    }
  };

  useEffect(() => {
    if (articles.length > 0) {
      refreshCoverage();
    }
  }, [articles.length]);

  // Sincronizar tipo de cambio oficial en vivo y escuchar actualizaciones globales
  useEffect(() => {
    fetchLiveExchangeRates().then(rates => {
      setExchangeRates(rates);
    }).catch(() => {});

    const onUpdate = (e: any) => {
      if (e.detail) setExchangeRates(e.detail);
    };
    window.addEventListener('wms_exchange_rate_updated', onUpdate);
    return () => window.removeEventListener('wms_exchange_rate_updated', onUpdate);
  }, []);

  // Cargar metadatos (fotos, notas, medidas, sustituto) del artículo seleccionado
  const loadMetadata = async (sku: string) => {
    setIsLoadingMetadata(true);
    try {
      const data = await getArticleMetadata(sku);
      setSelectedMetadata(data);
    } catch (err) {
      console.warn(`Error al cargar metadatos de ${sku}:`, err);
    } finally {
      setIsLoadingMetadata(false);
    }
  };

  // Escuchar si otros módulos (ej. Resumen 360°) actualizan notas, fotos o medidas
  useEffect(() => {
    const handleUpdate = (e: any) => {
      if (e?.detail?.articleId && selectedArticle && e.detail.articleId.trim().toUpperCase() === selectedArticle.id.trim().toUpperCase()) {
        if (e.detail.metadata) {
          setSelectedMetadata(e.detail.metadata);
        } else {
          loadMetadata(selectedArticle.id);
        }
      }
    };
    window.addEventListener('wms:article-metadata-updated', handleUpdate);
    return () => window.removeEventListener('wms:article-metadata-updated', handleUpdate);
  }, [selectedArticle]);

  // Manejador de selección de artículo
  const handleSelectArticle = (art: Article) => {
    setSelectedArticle(art);
    setSelectedPriceList('a');
    setQuery(art.id);
    addRecentSearch(art.id);
    loadMetadata(art.id);
  };

  // Selección inicial si viene con initialSku (con respaldo remoto en PostgreSQL)
  useEffect(() => {
    const cleanSku = initialSku.trim().toUpperCase();
    if (!cleanSku) return;

    const match = articlesMap.get(cleanSku);
    if (match) {
      handleSelectArticle(match);
      return;
    }

    let cancelled = false;
    searchRemoteArticles(cleanSku, 5, 0)
      .then(({ items }) => {
        if (cancelled || items.length === 0) return;
        const exact = items.find(item => item.id.trim().toUpperCase() === cleanSku) || items[0];
        handleSelectArticle(exact);
      })
      .catch(() => { /* fallback silencioso */ });

    return () => {
      cancelled = true;
    };
  }, [initialSku, articlesMap, searchRemoteArticles]);

  // Autofocus en el input al entrar a la pantalla
  useEffect(() => {
    const timer = setTimeout(() => {
      inputRef.current?.focus();
    }, 120);
    return () => clearTimeout(timer);
  }, []);

  // Guardar en búsquedas recientes
  const addRecentSearch = (sku: string) => {
    const clean = sku.trim().toUpperCase();
    if (!clean) return;
    setRecentSearches(prev => {
      const filtered = prev.filter(s => s !== clean);
      const next = [clean, ...filtered].slice(0, 8);
      try {
        localStorage.setItem('wms_recent_article_searches', JSON.stringify(next));
      } catch { /* ignore */ }
      return next;
    });
  };

  // Sugerencias locales rápidas en RAM (máximo 8 resultados)
  const localSuggestions = useMemo(() => {
    const q = query.trim().toUpperCase();
    if (!q || q.length < 2) return [];

    const results: Article[] = [];
    // 1. Coincidencias que inician con el query en el SKU
    for (const a of articles) {
      if (a.id.toUpperCase().startsWith(q)) {
        results.push(a);
        if (results.length >= 8) return results;
      }
    }
    // 2. Coincidencias en cualquier parte del SKU
    for (const a of articles) {
      if (!results.includes(a) && a.id.toUpperCase().includes(q)) {
        results.push(a);
        if (results.length >= 8) return results;
      }
    }
    // 3. Coincidencias en la descripción
    for (const a of articles) {
      if (!results.includes(a) && a.description && a.description.toUpperCase().includes(q)) {
        results.push(a);
        if (results.length >= 8) return results;
      }
    }
    return results;
  }, [query, articles]);

  // Complemento remoto vía RPC search_articles cuando RAM está incompleta o hay < 8 coincidencias
  useEffect(() => {
    const clean = query.trim();
    if (selectedArticle || clean.length < 2 || localSuggestions.length >= 8) {
      setRemoteSuggestions([]);
      setIsSearchingRemote(false);
      return;
    }

    let cancelled = false;
    setIsSearchingRemote(true);
    const timer = setTimeout(() => {
      searchRemoteArticles(clean, 8, 0)
        .then(({ items }) => {
          if (!cancelled) {
            setRemoteSuggestions(items);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setRemoteSuggestions([]);
          }
        })
        .finally(() => {
          if (!cancelled) {
            setIsSearchingRemote(false);
          }
        });
    }, 220);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, selectedArticle, localSuggestions.length, searchRemoteArticles]);

  // Sugerencias unificadas (locales prioritarias + resultados remotos deduplicados)
  const suggestions = useMemo(() => {
    const merged: Article[] = [...localSuggestions];
    const seen = new Set(localSuggestions.map(item => item.id.trim().toUpperCase()));

    for (const remoteItem of remoteSuggestions) {
      const upperId = remoteItem.id.trim().toUpperCase();
      if (!seen.has(upperId)) {
        seen.add(upperId);
        merged.push(articlesMap.get(upperId) || remoteItem);
        if (merged.length >= 8) break;
      }
    }
    return merged;
  }, [localSuggestions, remoteSuggestions, articlesMap]);

  // Manejador cuando el usuario presiona Enter o envía el formulario
  const handleSearchSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const clean = query.trim().toUpperCase();
    if (!clean) return;

    // Buscar coincidencia exacta de SKU
    const exact = articlesMap.get(clean);
    if (exact) {
      handleSelectArticle(exact);
      return;
    }

    // Si hay sugerencias, tomar la primera
    if (suggestions.length > 0) {
      handleSelectArticle(suggestions[0]);
      return;
    }

    // Respaldo en PostgreSQL si el artículo aún no está en memoria local
    setIsSearchingRemote(true);
    try {
      const { items } = await searchRemoteArticles(clean, 8, 0);
      if (items.length > 0) {
        const remoteExact = items.find(item => item.id.trim().toUpperCase() === clean) || items[0];
        handleSelectArticle(articlesMap.get(remoteExact.id.trim().toUpperCase()) || remoteExact);
      }
    } finally {
      setIsSearchingRemote(false);
    }
  };

  // Escaneo de código de barras
  const handleScanBarcode = async (scannedCode: string) => {
    setShowScanner(false);
    const code = scannedCode.trim().toUpperCase();
    if (!code) return;
    setQuery(code);

    const match = articlesMap.get(code);
    if (match) {
      handleSelectArticle(match);
      return;
    }

    const found = articles.find(a => a.id.toUpperCase() === code || a.description?.toUpperCase().includes(code));
    if (found) {
      handleSelectArticle(found);
      return;
    }

    setIsSearchingRemote(true);
    try {
      const { items } = await searchRemoteArticles(code, 8, 0);
      if (items.length > 0) {
        const remoteExact = items.find(item => item.id.trim().toUpperCase() === code) || items[0];
        handleSelectArticle(articlesMap.get(remoteExact.id.trim().toUpperCase()) || remoteExact);
      }
    } finally {
      setIsSearchingRemote(false);
    }
  };

  // Copiar al portapapeles con confirmación visual
  const copyToClipboard = (text: string, key: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  // Guardar fotos en catálogo
  const handleSavePhotos = async (newImages: ArticleImage[]) => {
    if (!selectedArticle) return;
    const cleanSku = selectedArticle.id.trim().toUpperCase();
    const updated: ArticleMetadata = {
      ...(selectedMetadata || { article_id: cleanSku, images: [] }),
      article_id: cleanSku,
      images: newImages,
      updated_at: new Date().toISOString()
    };

    await saveArticleMetadata(updated);
    setSelectedMetadata(updated);
    refreshCoverage();
    window.dispatchEvent(new CustomEvent('wms:article-metadata-updated', {
      detail: { articleId: cleanSku, metadata: updated }
    }));
  };

  // Guardar notas, medidas y sustituto
  const handleSaveMetadata = async (fields: Partial<ArticleMetadata>) => {
    if (!selectedArticle) return;
    const cleanSku = selectedArticle.id.trim().toUpperCase();
    const updated: ArticleMetadata = {
      ...(selectedMetadata || { article_id: cleanSku, images: [] }),
      ...fields,
      article_id: cleanSku,
      updated_at: new Date().toISOString()
    };

    await saveArticleMetadata(updated);
    setSelectedMetadata(updated);
    refreshCoverage();
    window.dispatchEvent(new CustomEvent('wms:article-metadata-updated', {
      detail: { articleId: cleanSku, metadata: updated }
    }));
  };

  // Ubicaciones físicas del artículo seleccionado
  const physicalLocations = useMemo(() => {
    if (!selectedArticle) return [];
    return getArticlePhysicalLocations(selectedArticle.id, branches);
  }, [selectedArticle, branches]);

  // Cálculos de existencias por sucursal
  const stockMetrics = useMemo(() => {
    if (!selectedArticle) {
      return {
        celayaTheoretical: 0,
        leonTheoretical: 0,
        qroTheoretical: 0,
        novoparkTheoretical: 0,
        totalTheoretical: 0,
        celayaPhysical: 0,
        leonPhysical: 0,
        qroPhysical: 0,
        totalPhysical: 0
      };
    }

    const st = selectedArticle.stock || {};
    const celayaTheoretical = Number(st['CELAYA'] ?? st['BODEGA CELAYA'] ?? 0);
    const leonTheoretical = Number(st['LEON'] ?? st['BODEGA LEON'] ?? 0);
    const qroTheoretical = Number(st['QRO'] ?? st['QUERETARO'] ?? st['BODEGA QRO'] ?? 0);
    const novoparkTheoretical = Number(st['NOVOPARK'] ?? 0);
    const totalTheoretical = Number(st['EXISTENCIA'] ?? (celayaTheoretical + leonTheoretical + qroTheoretical + novoparkTheoretical));

    let celayaPhysical = 0;
    let leonPhysical = 0;
    let qroPhysical = 0;

    for (const loc of physicalLocations) {
      const bName = loc.branchName.toUpperCase();
      const bId = loc.branchId;
      if (bName.includes('CELAYA') || bId === 'b-1') {
        celayaPhysical += loc.quantity;
      } else if (bName.includes('LEON') || bId.includes('LEON')) {
        leonPhysical += loc.quantity;
      } else if (bName.includes('QUERETARO') || bName.includes('QRO')) {
        qroPhysical += loc.quantity;
      }
    }

    const totalPhysical = physicalLocations.reduce((sum, l) => sum + l.quantity, 0);

    return {
      celayaTheoretical,
      leonTheoretical,
      qroTheoretical,
      novoparkTheoretical,
      totalTheoretical,
      celayaPhysical,
      leonPhysical,
      qroPhysical,
      totalPhysical
    };
  }, [selectedArticle, physicalLocations]);

  // Estatus de código del ERP
  const codeStatusDef = selectedArticle?.codeStatus 
    ? CODE_STATUS_DEFINITIONS[selectedArticle.codeStatus] 
    : null;

  // Precio actual de la lista seleccionada en el menú desplegable
  const currentSelectedPrice = useMemo(() => {
    if (!selectedArticle?.prices) return 0;
    return selectedArticle.prices[selectedPriceList] || 0;
  }, [selectedArticle, selectedPriceList]);

  // Moneda oficial de venta desde catálogo y luz.xlsx
  const articleCurrency = useMemo(() => {
    const sku = selectedArticle?.id || query;
    if (!sku) return { sale: 'MN' as const, cost: 'MN' as const };
    return getArticleCurrency(sku, selectedArticle || undefined);
  }, [selectedArticle, query]);

  // Conversión oficial a MXN según moneda de venta de luz.xlsx
  const saleConversion = useMemo(() => {
    return convertToMxn(currentSelectedPrice, articleCurrency.sale, exchangeRates);
  }, [currentSelectedPrice, articleCurrency.sale, exchangeRates]);

  // Artículo sustituto enlazado si existe
  const substituteArticle = useMemo(() => {
    if (!selectedMetadata?.substitute_article_id) return null;
    return articlesMap.get(selectedMetadata.substitute_article_id.trim().toUpperCase()) || null;
  }, [selectedMetadata?.substitute_article_id, articlesMap]);

  const articleImages = selectedMetadata?.images || [];
  const canEdit = currentUserRole !== 'VENTAS'; // ALMACEN y ADMIN pueden editar; VENTAS consulta

  return (
    <div className="flex-1 flex flex-col h-full bg-slate-900 text-white overflow-hidden">
      
      {/* ============================================================ */}
      {/* 1. BARRA SUPERIOR DE BÚSQUEDA (PUESTA EN LA PARTE DE ARRIBA) */}
      {/* ============================================================ */}
      <div className="shrink-0 bg-slate-950 border-b border-slate-800 p-4 md:px-8 md:py-4 shadow-xl z-20">
        <div className="max-w-5xl mx-auto space-y-3">
          
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-lg bg-blue-600/30 text-blue-400 border border-blue-500/30 flex items-center justify-center shrink-0">
                <Search size={18} />
              </div>
              <div>
                <h1 className="text-base font-black text-white tracking-tight flex items-center gap-2">
                  Buscador de Artículos & Ubicaciones
                  <span className="text-[10px] bg-blue-500/20 text-blue-300 px-2 py-0.5 rounded-full border border-blue-500/30 font-mono font-bold">
                    CONSULTA INMEDIATA
                  </span>
                </h1>
                <p className="text-[11px] text-slate-400 hidden sm:block">
                  Fotos detalladas, notas de cuerda/rosca, medidas, sustitutos, existencias por sucursal y ubicación 2D/Frontal.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {/* Apartado en la esquina: Tipo de Cambio (USD y EUR a Pesos MXN) */}
              <button
                type="button"
                onClick={() => setShowExchangeModal(true)}
                className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-slate-200 border border-slate-700 hover:border-emerald-500/50 rounded-xl text-xs flex items-center gap-2 transition-all cursor-pointer shadow-md group"
                title="Tipo de Cambio oficial (Dólar y Euro a Pesos MXN). Clic para consultar o poner un valor propio."
              >
                <div className="flex items-center gap-1 font-mono font-bold text-emerald-400">
                  <span className="text-[10px] text-slate-400 uppercase font-sans font-medium">USD:</span>
                  <span>${exchangeRates.usdToMxn.toFixed(2)}</span>
                </div>
                <span className="text-slate-600 font-mono">|</span>
                <div className="flex items-center gap-1 font-mono font-bold text-purple-400">
                  <span className="text-[10px] text-slate-400 uppercase font-sans font-medium">EUR:</span>
                  <span>${exchangeRates.eurToMxn.toFixed(2)}</span>
                </div>
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 group-hover:bg-emerald-600 group-hover:text-white transition-colors font-sans">
                  Editar ✎
                </span>
              </button>

              {/* Botón de Auditoría de Cobertura de Fotos */}
              <button
                type="button"
                onClick={() => setShowCoveragePanel(true)}
                className="px-3 py-1.5 bg-purple-950/40 hover:bg-purple-900/60 text-purple-300 border border-purple-500/40 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer shadow-sm"
                title="Ver porcentaje de artículos sin fotos y lista de faltantes"
              >
                <Camera size={13} />
                <span className="hidden sm:inline">Cobertura Fotos:</span>
                <span className="font-mono">{coverageStats.percentageWithoutPhotos}% sin fotos</span>
              </button>

              {selectedArticle && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const firstLoc = physicalLocations[0];
                      setShortageReportData({
                        articleId: selectedArticle.id,
                        articleDescription: selectedArticle.description || '',
                        physicalQuantity: stockMetrics.totalPhysical,
                        theoreticalQuantity: stockMetrics.totalTheoretical,
                        branchId: firstLoc?.branchId || branches[0]?.id || '',
                        branchName: firstLoc?.branchName || branches[0]?.name || '',
                        rackName: firstLoc?.rackName || '',
                        cellId: firstLoc ? `${firstLoc.rackId}-${firstLoc.row}-${firstLoc.col}` : '',
                        cellLabel: firstLoc ? `Fila ${firstLoc.row + 1}, Col ${firstLoc.col + 1}` : 'Sin ubicación en racks',
                        cellRow: firstLoc?.row,
                        cellCol: firstLoc?.col,
                      });
                    }}
                    className="px-3 py-1.5 bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer shadow-sm active:scale-95"
                    title="Avisar a Almacén y Administración que no hay material físico de esta pieza"
                  >
                    <AlertTriangle size={13} className="text-amber-400" />
                    <span>Avisar Desabasto</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setSelectedArticle(null);
                      setSelectedMetadata(null);
                      setQuery('');
                      inputRef.current?.focus();
                    }}
                    className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <RefreshCw size={13} />
                    <span>Nueva Búsqueda</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Formulario de Búsqueda Principal */}
          <form onSubmit={handleSearchSubmit} className="relative flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" size={18} />
              <input
                ref={inputRef}
                type="text"
                placeholder="Escribe la clave del artículo (ej. 883W060205) o descripción..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="w-full pl-10 pr-24 py-3 bg-slate-900 border border-slate-700 rounded-xl text-white placeholder-slate-400 text-sm md:text-base font-semibold focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all shadow-inner"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    inputRef.current?.focus();
                  }}
                  className="absolute right-12 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-white rounded-lg transition-colors cursor-pointer"
                  title="Limpiar texto"
                >
                  <X size={16} />
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowScanner(true)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-2 bg-blue-600/30 hover:bg-blue-600/50 text-blue-300 border border-blue-500/40 rounded-lg transition-colors cursor-pointer"
                title="Escanear código de barras con la cámara"
              >
                <Camera size={16} />
              </button>
            </div>

            <button
              type="submit"
              className="px-4 py-3 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-xs md:text-sm font-bold shadow-lg transition-all active:scale-95 flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <span>Buscar</span>
              <ArrowRight size={16} />
            </button>
          </form>

          {/* Menú Desplegable de Sugerencias en Tiempo Real */}
          {!selectedArticle && query.trim().length >= 2 && (suggestions.length > 0 || isSearchingRemote) && (
            <div className="bg-slate-900 border border-slate-700 rounded-xl overflow-hidden shadow-2xl divide-y divide-slate-800 animate-in fade-in max-h-72 overflow-y-auto">
              {suggestions.map((art) => {
                const def = art.codeStatus ? CODE_STATUS_DEFINITIONS[art.codeStatus] : null;
                const totalStock = art.stock?.EXISTENCIA ?? 0;
                const physicalStock = physicalStockMap.get(art.id.trim().toUpperCase()) || 0;
                const isNegative = totalStock < 0;
                const isOutOfStock = totalStock === 0 && physicalStock === 0;

                return (
                  <button
                    key={art.id}
                    type="button"
                    onClick={() => handleSelectArticle(art)}
                    className="w-full px-4 py-2.5 text-left hover:bg-slate-800/80 flex items-center justify-between gap-3 transition-colors cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-black text-blue-400 text-sm">
                          {art.id}
                        </span>
                        {def && (
                          <span className={`px-1.5 py-0.2 rounded text-[10px] font-bold border ${def.badgeBg} ${def.badgeBorder}`}>
                            [{art.codeStatus}] {def.label.split(' ')[0]}
                          </span>
                        )}
                        <span className="text-[11px] font-medium text-slate-400">
                          • {art.provider || 'Sin proveedor'}
                        </span>
                      </div>
                      <p className="text-xs text-slate-300 truncate mt-0.5">
                        {art.description}
                      </p>
                    </div>

                    <div className="text-right shrink-0 flex flex-col items-end gap-0.5">
                      <div className="flex items-center gap-1.5 text-xs font-mono font-bold">
                        <span className="text-emerald-400" title="Existencia física total en racks">
                          Fís: {physicalStock} pz
                        </span>
                        <span className="text-slate-600">•</span>
                        <span className={`${isNegative ? 'text-rose-400 font-black' : totalStock === 0 ? 'text-amber-400' : 'text-blue-400'}`} title="Existencia teórica en ERP">
                          Teó: {totalStock} pz
                        </span>
                      </div>
                      {isNegative ? (
                        <span className="text-[9px] font-bold px-1.5 py-0.2 rounded bg-rose-500/20 text-rose-300 border border-rose-500/30">
                          ⚠️ Quiebre Negativo
                        </span>
                      ) : isOutOfStock ? (
                        <span className="text-[9px] font-bold px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30">
                          ⚠️ Desabasto Total
                        </span>
                      ) : (
                        <span className="text-[10px] text-slate-500">
                          Físico / Teórico
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
              {isSearchingRemote && (
                <div className="px-4 py-2 text-xs text-slate-400 flex items-center gap-2 bg-slate-900/90">
                  <Loader2 size={13} className="animate-spin text-blue-400 shrink-0" />
                  <span>Consultando catálogo en PostgreSQL...</span>
                </div>
              )}
            </div>
          )}

          {/* Búsquedas Recientes / Acceso Rápido */}
          {!selectedArticle && recentSearches.length > 0 && (
            <div className="flex items-center gap-1.5 flex-wrap pt-1 text-xs text-slate-400">
              <span className="flex items-center gap-1 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                <Clock size={12} /> Recientes:
              </span>
              {recentSearches.map(sku => (
                <button
                  key={sku}
                  type="button"
                  onClick={() => {
                    setQuery(sku);
                    const match = articlesMap.get(sku);
                    if (match) handleSelectArticle(match);
                  }}
                  className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white rounded-lg text-xs font-mono font-semibold transition-colors cursor-pointer border border-slate-700/80"
                >
                  {sku}
                </button>
              ))}
            </div>
          )}

        </div>
      </div>

      {/* ============================================================ */}
      {/* 2. CUERPO PRINCIPAL (FICHA TÉCNICA O MENSAJE INICIAL)        */}
      {/* ============================================================ */}
      <div className="flex-1 overflow-y-auto p-4 md:p-8 space-y-6">
        <div className="max-w-5xl mx-auto space-y-6">

          {selectedArticle ? (
            <>
              {/* ============================================================ */}
              {/* BANNER 0: VERSIÓN MÁS NUEVA / SUSTITUTO (SI EXISTE)         */}
              {/* ============================================================ */}
              {selectedMetadata?.substitute_article_id && (
                <div className="p-4 md:p-5 bg-gradient-to-r from-amber-950/60 via-slate-900 to-amber-950/40 border border-amber-500/40 rounded-2xl shadow-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-in fade-in">
                  <div className="flex items-start gap-3">
                    <div className="w-10 h-10 rounded-xl bg-amber-500/20 text-amber-400 border border-amber-500/30 flex items-center justify-center shrink-0 mt-0.5">
                      <Link2 size={20} />
                    </div>
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-black uppercase tracking-wider text-amber-400">
                          ⚠️ Existe una versión más nueva para esta pieza:
                        </span>
                        <span className="px-2 py-0.5 rounded-md text-xs font-black font-mono bg-amber-500 text-slate-950">
                          {selectedMetadata.substitute_article_id}
                        </span>
                      </div>

                      {substituteArticle && (
                        <p className="text-xs font-bold text-white mt-1">
                          {substituteArticle.description}
                        </p>
                      )}

                      {selectedMetadata.substitute_notes && (
                        <p className="text-xs text-amber-200/90 mt-0.5">
                          <strong>Nota de reemplazo:</strong> {selectedMetadata.substitute_notes}
                        </p>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      if (substituteArticle) {
                        handleSelectArticle(substituteArticle);
                      } else {
                        const direct = articlesMap.get(selectedMetadata.substitute_article_id!.trim().toUpperCase());
                        if (direct) handleSelectArticle(direct);
                      }
                    }}
                    className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-xl text-xs font-black flex items-center gap-1.5 shadow-lg transition-all active:scale-95 cursor-pointer shrink-0"
                  >
                    <span>Abrir Artículo Nuevo</span>
                    <ArrowRight size={15} />
                  </button>
                </div>
              )}

              {/* ============================================================ */}
              {/* TARJETA 1: DESCRIPCIÓN, CLAVE & STATUS                       */}
              {/* ============================================================ */}
              <div className="bg-slate-950 border border-slate-800 rounded-2xl p-5 md:p-6 shadow-xl space-y-4">
                
                {/* SKU y Badges */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800/80 pb-4">
                  <div className="flex items-center gap-3">
                    <div className="w-12 h-12 rounded-xl bg-blue-600/20 border border-blue-500/30 flex items-center justify-center text-blue-400 shrink-0">
                      <Package size={24} />
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-xl md:text-2xl font-mono font-black text-white tracking-wide">
                          {selectedArticle.id}
                        </span>
                        <button
                          type="button"
                          onClick={() => copyToClipboard(selectedArticle.id, 'sku')}
                          className="p-1 text-slate-400 hover:text-white hover:bg-slate-800 rounded transition-colors cursor-pointer"
                          title="Copiar clave"
                        >
                          {copiedKey === 'sku' ? <Check size={16} className="text-emerald-400" /> : <Copy size={16} />}
                        </button>
                      </div>
                      <span className="text-xs text-slate-400 font-medium">
                        Clave Oficial de Catálogo ERP
                      </span>
                    </div>
                  </div>

                  {/* Badges de Estado */}
                  <div className="flex items-center gap-2 flex-wrap">
                    {/* Estatus ERP */}
                    {codeStatusDef ? (
                      <div className={`px-3 py-1 rounded-xl text-xs font-bold border flex items-center gap-1.5 shadow-sm ${codeStatusDef.badgeBg} ${codeStatusDef.badgeBorder}`}>
                        <span className="font-mono font-black text-sm">[{selectedArticle.codeStatus}]</span>
                        <span>{codeStatusDef.label}</span>
                      </div>
                    ) : (
                      <span className="px-2.5 py-1 rounded-xl text-xs font-bold bg-slate-800 text-slate-300 border border-slate-700">
                        Estatus Normal
                      </span>
                    )}

                    {/* Estatus Inventario */}
                    <span className={`px-2.5 py-1 rounded-xl text-xs font-bold font-mono border ${
                      selectedArticle.status === 'ACTIVE' 
                        ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30' 
                        : selectedArticle.status === 'SLOW'
                        ? 'bg-amber-500/20 text-amber-300 border-amber-500/30'
                        : 'bg-rose-500/20 text-rose-300 border-rose-500/30'
                    }`}>
                      {selectedArticle.status || 'ACTIVE'}
                    </span>
                  </div>
                </div>

                {/* Resumen Inmediato de Existencias FÍSICAS vs TEÓRICAS y Alerta de Desabasto */}
                <div className="flex items-center gap-2 flex-wrap py-2 border-b border-slate-800/80">
                  <div className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-950/50 text-emerald-300 border border-emerald-500/40 rounded-xl shadow-xs">
                    <span className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-400">Físico Total en Racks:</span>
                    <strong className="text-sm font-mono font-black text-emerald-300">{stockMetrics.totalPhysical.toLocaleString()} pzas</strong>
                  </div>

                  <div className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border shadow-xs ${
                    stockMetrics.totalTheoretical < 0 
                      ? 'bg-rose-950/60 text-rose-300 border-rose-500/50' 
                      : stockMetrics.totalTheoretical === 0 
                      ? 'bg-amber-950/60 text-amber-300 border-amber-500/50' 
                      : 'bg-blue-950/50 text-blue-300 border-blue-500/40'
                  }`}>
                    <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">Teórico Total ERP:</span>
                    <strong className="text-sm font-mono font-black">{stockMetrics.totalTheoretical.toLocaleString()} pzas</strong>
                  </div>

                  {stockMetrics.totalTheoretical < 0 && (
                    <span className="px-3 py-1.5 rounded-xl text-xs font-black bg-rose-600 text-white flex items-center gap-1.5 shadow-md animate-pulse">
                      <AlertTriangle size={14} /> Quiebre Negativo ERP
                    </span>
                  )}

                  {stockMetrics.totalTheoretical === 0 && (
                    <span className="px-3 py-1.5 rounded-xl text-xs font-black bg-amber-500 text-slate-950 flex items-center gap-1.5 shadow-md">
                      <AlertTriangle size={14} /> Desabasto Total ERP (0 pzas)
                    </span>
                  )}

                  {stockMetrics.totalPhysical === 0 && stockMetrics.totalTheoretical > 0 && (
                    <span className="px-3 py-1.5 rounded-xl text-xs font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40 flex items-center gap-1.5">
                      <AlertTriangle size={14} /> Sin Ubicación Física en Racks
                    </span>
                  )}
                </div>

                {/* Observaciones del Estatus ERP si existen */}
                {codeStatusDef?.observations && (
                  <div className="p-3 bg-amber-950/40 border border-amber-500/30 rounded-xl text-xs text-amber-200 flex items-start gap-2">
                    <AlertCircle size={16} className="text-amber-400 shrink-0 mt-0.5" />
                    <div>
                      <strong className="text-amber-300 font-bold">Regla de Operación ERP:</strong> {codeStatusDef.observations}
                    </div>
                  </div>
                )}

                {/* Descripción Completa */}
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block mb-1">
                    Descripción Oficial del Artículo
                  </span>
                  <p className="text-base md:text-lg font-bold text-white leading-relaxed">
                    {selectedArticle.description || 'Sin descripción registrada'}
                  </p>
                </div>

                {/* Atributos / Metadatos rápidos */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-2 text-xs">
                  <div className="bg-slate-900/90 p-2.5 rounded-xl border border-slate-800">
                    <span className="text-[10px] text-slate-400 uppercase font-bold block">Proveedor</span>
                    <span className="font-bold text-slate-200 truncate block mt-0.5">
                      {selectedArticle.provider || 'N/A'}
                    </span>
                  </div>
                  <div className="bg-slate-900/90 p-2.5 rounded-xl border border-slate-800">
                    <span className="text-[10px] text-slate-400 uppercase font-bold block">Categoría</span>
                    <span className="font-bold text-slate-200 truncate block mt-0.5">
                      {selectedArticle.category || 'GENERAL'}
                    </span>
                  </div>
                  <div className="bg-slate-900/90 p-2.5 rounded-xl border border-slate-800">
                    <span className="text-[10px] text-slate-400 uppercase font-bold block">Almacén / Dpto</span>
                    <span className="font-bold text-slate-200 truncate block mt-0.5">
                      {selectedArticle.warehouseType || 'BODEGA'} {selectedArticle.dpto ? `• ${selectedArticle.dpto}` : ''}
                    </span>
                  </div>
                  <div className="bg-slate-900/90 p-2.5 rounded-xl border border-slate-800">
                    <span className="text-[10px] text-slate-400 uppercase font-bold block">Unidad de Medida</span>
                    <span className="font-bold text-slate-200 truncate block mt-0.5">
                      {selectedArticle.unit || 'Pieza (PZA)'}
                    </span>
                  </div>
                </div>

              </div>

              {/* ============================================================ */}
              {/* TARJETA 2: PRECIOS DE VENTA Y DATOS TÉCNICOS (HASTA ARRIBA)  */}
              {/* ============================================================ */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {/* Precio Venta con Menú Desplegable */}
                <div className="bg-slate-950 border border-slate-800 p-4 rounded-2xl shadow-lg flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between gap-1 mb-1">
                      <div className="flex items-center gap-1.5 text-slate-400">
                        <Tag size={15} className="text-blue-400 shrink-0" />
                        <span className="text-[11px] font-bold uppercase tracking-wider">Precio Lista</span>
                        <span className={`px-1.5 py-0.2 rounded text-[9px] font-mono font-bold border ${
                          saleConversion.originalCurrency === 'US'
                            ? 'bg-blue-500/20 text-blue-300 border-blue-500/30'
                            : saleConversion.originalCurrency === 'EU'
                            ? 'bg-purple-500/20 text-purple-300 border-purple-500/30'
                            : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30'
                        }`}>
                          {saleConversion.label}
                        </span>
                      </div>
                      
                      {/* Dropdown de Listas de Precios */}
                      <select
                        value={selectedPriceList}
                        onChange={(e) => setSelectedPriceList(e.target.value as any)}
                        className="bg-slate-900 border border-slate-700 hover:border-blue-500 text-blue-300 text-[11px] font-bold rounded-lg px-2 py-0.5 focus:outline-none focus:ring-1 focus:ring-blue-500 cursor-pointer transition-colors max-w-[145px] truncate"
                        title="Desplegar demás costos y precios de lista"
                      >
                        {(['a', 'b', 'c', 'd', 'e', 'f'] as const).map(letter => {
                          const rawVal = selectedArticle.prices?.[letter] || 0;
                          const conv = convertToMxn(rawVal, articleCurrency.sale, exchangeRates);
                          const text = rawVal > 0 
                            ? (conv.isConverted 
                                ? `$${rawVal.toLocaleString('es-MX', { minimumFractionDigits: 2 })} ${conv.label} → $${conv.amountMxn.toLocaleString('es-MX', { minimumFractionDigits: 2 })} MXN` 
                                : `$${rawVal.toLocaleString('es-MX', { minimumFractionDigits: 2 })} MXN`)
                            : 'N/A';
                          return (
                            <option key={letter} value={letter}>Lista {letter.toUpperCase()} ({text})</option>
                          );
                        })}
                      </select>
                    </div>

                    {currentSelectedPrice > 0 ? (
                      saleConversion.isConverted ? (
                        <div className="mt-1">
                          <div className="flex items-baseline justify-between gap-2">
                            <div className="text-xl md:text-2xl font-black text-emerald-400 font-mono tracking-tight">
                              ${saleConversion.amountMxn.toLocaleString('es-MX', { minimumFractionDigits: 2 })} MXN
                            </div>
                            <span className="text-[10px] font-bold font-mono px-2 py-0.5 rounded bg-blue-500/20 text-blue-300 border border-blue-500/30 uppercase">
                              Lista {selectedPriceList.toUpperCase()}
                            </span>
                          </div>
                          <div className="text-xs font-mono font-bold text-blue-300 mt-0.5 flex items-center justify-between">
                            <span>Base: ${saleConversion.originalAmount.toLocaleString('es-MX', { minimumFractionDigits: 2 })} {saleConversion.label}</span>
                            <span className="text-[10px] text-emerald-400/90 font-bold">T.C. ${saleConversion.rate.toFixed(2)} MXN/{saleConversion.label}</span>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-baseline justify-between gap-2 mt-1">
                          <div className="text-xl md:text-2xl font-black text-blue-400 font-mono tracking-tight">
                            ${currentSelectedPrice.toLocaleString('es-MX', { minimumFractionDigits: 2 })} MXN
                          </div>
                          <span className="text-[10px] font-bold font-mono px-2 py-0.5 rounded bg-blue-500/20 text-blue-300 border border-blue-500/30 uppercase">
                            Lista {selectedPriceList.toUpperCase()}
                          </span>
                        </div>
                      )
                    ) : (
                      <div className="text-xl md:text-2xl font-black text-slate-500 font-mono tracking-tight mt-1">
                        N/A
                      </div>
                    )}

                    {/* Chips rápidos de cambio directo (A, B, C, D) */}
                    <div className="flex items-center gap-1 mt-2">
                      {(['a', 'b', 'c', 'd'] as const).map(listKey => {
                        const isCurrent = selectedPriceList === listKey;
                        const pVal = selectedArticle.prices?.[listKey] || 0;
                        const hasVal = pVal > 0;
                        const pConv = convertToMxn(pVal, articleCurrency.sale, exchangeRates);
                        return (
                          <button
                            key={listKey}
                            type="button"
                            onClick={() => setSelectedPriceList(listKey)}
                            className={`flex-1 py-0.5 text-[10px] font-mono font-bold rounded transition-all cursor-pointer ${
                              isCurrent
                                ? 'bg-blue-600 text-white shadow'
                                : hasVal
                                ? 'bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-800'
                                : 'bg-slate-900/50 text-slate-600 border border-slate-900'
                            }`}
                            title={`Ver ${listKey.toUpperCase()}: ${hasVal ? (pConv.isConverted ? `$${pVal} ${pConv.label} ($${pConv.amountMxn} MXN)` : `$${pVal} MXN`) : 'Sin precio'}`}
                          >
                            {listKey.toUpperCase()}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <span className="text-[10px] text-slate-400 block mt-2 border-t border-slate-800/80 pt-1.5 truncate">
                    {selectedPriceList === 'a' && 'Lista A • Público / Catálogo general'}
                    {selectedPriceList === 'b' && 'Lista B • Mayorista / Mayoreo'}
                    {selectedPriceList === 'c' && 'Lista C • Distribuidor'}
                    {selectedPriceList === 'd' && 'Lista D • Volumen / Especial'}
                    {selectedPriceList === 'e' && 'Lista E • Precio preferente'}
                    {selectedPriceList === 'f' && 'Lista F • Taller / Especial'}
                  </span>
                </div>

                {/* Código SAT */}
                <div className="bg-slate-950 border border-slate-800 p-4 rounded-2xl shadow-lg flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between text-slate-400 mb-1">
                      <span className="text-[11px] font-bold uppercase tracking-wider">Código SAT</span>
                      <Building2 size={16} className="text-indigo-400" />
                    </div>
                    <div className="flex items-center justify-between gap-2 mt-1">
                      <div className="text-base md:text-lg font-bold text-white font-mono truncate">
                        {selectedArticle.satCode || 'Sin clave SAT'}
                      </div>
                      {selectedArticle.satCode && (
                        <button
                          type="button"
                          onClick={() => copyToClipboard(selectedArticle.satCode!, 'sat')}
                          className="p-1 text-slate-400 hover:text-white hover:bg-slate-900 rounded transition-colors cursor-pointer shrink-0"
                          title="Copiar código SAT"
                        >
                          {copiedKey === 'sat' ? <Check size={14} className="text-emerald-400" /> : <Copy size={14} />}
                        </button>
                      )}
                    </div>
                  </div>
                  <span className="text-[10px] text-slate-400 block mt-2 border-t border-slate-800/80 pt-1.5">
                    Clasificación fiscal CFDI 4.0
                  </span>
                </div>

                {/* Carta Porte / Peso */}
                <div className="bg-slate-950 border border-slate-800 p-4 rounded-2xl shadow-lg flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between text-slate-400 mb-1">
                      <span className="text-[11px] font-bold uppercase tracking-wider">Carta Porte / Peso</span>
                      <Warehouse size={16} className="text-amber-400" />
                    </div>
                    <div className="text-base md:text-lg font-bold text-white font-mono truncate mt-1">
                      {selectedArticle.cartaPorte || (selectedArticle.weight ? `${selectedArticle.weight} kg` : 'Estándar')}
                    </div>
                  </div>
                  <span className="text-[10px] text-slate-400 block mt-2 border-t border-slate-800/80 pt-1.5 truncate">
                    Unidad: <strong className="text-slate-200">{selectedArticle.unit || 'PZA'}</strong> • Logística
                  </span>
                </div>
              </div>

              {/* ============================================================ */}
              {/* TARJETA 3: NOTAS TÉCNICAS & MEDIDAS DE LA PIEZA (ENSEGUIDA)  */}
              {/* ============================================================ */}
              <div className="bg-slate-950 border border-slate-800 rounded-2xl p-5 md:p-6 shadow-xl space-y-4">
                
                <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
                  <div className="flex items-center gap-2">
                    <FileText size={18} className="text-amber-400" />
                    <h2 className="text-sm font-black text-white tracking-wide">
                      Notas Técnicas & Especificaciones Físicas
                    </h2>
                  </div>

                  <div className="flex items-center gap-2">
                    {isLoadingMetadata && (
                      <Loader2 size={13} className="animate-spin text-slate-400" />
                    )}
                    {canEdit ? (
                      <button
                        type="button"
                        onClick={() => setShowEditMetadataModal(true)}
                        className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer border border-slate-700"
                        title="Editar notas, medidas o vincular versión nueva"
                      >
                        <Edit3 size={13} />
                        <span>Editar Detalles</span>
                      </button>
                    ) : (
                      <span className="text-[11px] font-semibold text-slate-400 bg-slate-900 px-2.5 py-1 rounded-lg border border-slate-800">
                        Solo Lectura (Ventas)
                      </span>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  
                  {/* Notas */}
                  <div className="p-4 bg-slate-900 rounded-xl border border-slate-800 space-y-1.5">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-amber-300">
                      <FileText size={14} />
                      <span>Notas de Inspección / Almacén:</span>
                    </div>
                    {selectedMetadata?.notes ? (
                      <p className="text-sm font-semibold text-white leading-relaxed whitespace-pre-wrap">
                        {selectedMetadata.notes}
                      </p>
                    ) : (
                      <p className="text-xs text-slate-500 italic">
                        Sin notas registradas (ej. "revisar la cuerda", "verificar rosca fina").
                      </p>
                    )}
                  </div>

                  {/* Medidas y Dimensiones */}
                  <div className="p-4 bg-slate-900 rounded-xl border border-slate-800 space-y-1.5">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-300">
                      <Ruler size={14} />
                      <span>Medidas & Dimensiones:</span>
                    </div>
                    {selectedMetadata?.dimensions ? (
                      <p className="text-sm font-black text-emerald-400 font-mono">
                        {selectedMetadata.dimensions}
                      </p>
                    ) : (
                      <p className="text-xs text-slate-500 italic">
                        Sin medidas registradas (ej. "3/4 pulg x 2 pulg", "diámetro 12mm").
                      </p>
                    )}
                  </div>

                </div>

              </div>

              {/* ============================================================ */}
              {/* TARJETA 4: CANTIDADES & EXISTENCIAS EN SUCURSALES (DESPUÉS)  */}
              {/* ============================================================ */}
              <div className="bg-slate-950 border border-slate-800 rounded-2xl p-5 md:p-6 shadow-xl space-y-4">
                <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
                  <div className="flex items-center gap-2">
                    <Building2 size={18} className="text-emerald-400" />
                    <h2 className="text-sm font-black text-white tracking-wide">
                      Existencias Consolidadas por Sucursal
                    </h2>
                  </div>
                  <span className="text-xs text-slate-400 font-mono">
                    Total ERP: <strong className="text-white">{stockMetrics.totalTheoretical.toLocaleString()} pzas</strong>
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
                  
                  {/* Celaya */}
                  <div className="p-3.5 bg-slate-900 rounded-xl border border-slate-800 space-y-1.5">
                    <div className="flex items-center justify-between text-xs font-bold text-slate-300">
                      <span>Bodega Celaya</span>
                      <span className="text-[10px] bg-blue-500/20 text-blue-300 px-1.5 py-0.2 rounded font-mono">
                        CELAYA
                      </span>
                    </div>
                    <div className="flex items-baseline justify-between pt-1">
                      <span className="text-[11px] text-slate-400">Stock ERP:</span>
                      <span className="text-base font-black text-white font-mono">
                        {stockMetrics.celayaTheoretical.toLocaleString()} pz
                      </span>
                    </div>
                    <div className="flex items-baseline justify-between text-[11px] pt-1 border-t border-slate-800/80">
                      <span className="text-slate-400">Físico en Racks:</span>
                      <span className={`font-bold font-mono ${stockMetrics.celayaPhysical === stockMetrics.celayaTheoretical ? 'text-emerald-400' : 'text-amber-400'}`}>
                        {stockMetrics.celayaPhysical.toLocaleString()} pz
                      </span>
                    </div>
                  </div>

                  {/* León */}
                  <div className="p-3.5 bg-slate-900 rounded-xl border border-slate-800 space-y-1.5">
                    <div className="flex items-center justify-between text-xs font-bold text-slate-300">
                      <span>Bodega León</span>
                      <span className="text-[10px] bg-indigo-500/20 text-indigo-300 px-1.5 py-0.2 rounded font-mono">
                        LEON
                      </span>
                    </div>
                    <div className="flex items-baseline justify-between pt-1">
                      <span className="text-[11px] text-slate-400">Stock ERP:</span>
                      <span className="text-base font-black text-white font-mono">
                        {stockMetrics.leonTheoretical.toLocaleString()} pz
                      </span>
                    </div>
                    <div className="flex items-baseline justify-between text-[11px] pt-1 border-t border-slate-800/80">
                      <span className="text-slate-400">Físico en Racks:</span>
                      <span className={`font-bold font-mono ${stockMetrics.leonPhysical === stockMetrics.leonTheoretical ? 'text-emerald-400' : 'text-amber-400'}`}>
                        {stockMetrics.leonPhysical.toLocaleString()} pz
                      </span>
                    </div>
                  </div>

                  {/* Querétaro */}
                  <div className="p-3.5 bg-slate-900 rounded-xl border border-slate-800 space-y-1.5">
                    <div className="flex items-center justify-between text-xs font-bold text-slate-300">
                      <span>Bodega Querétaro</span>
                      <span className="text-[10px] bg-purple-500/20 text-purple-300 px-1.5 py-0.2 rounded font-mono">
                        QRO
                      </span>
                    </div>
                    <div className="flex items-baseline justify-between pt-1">
                      <span className="text-[11px] text-slate-400">Stock ERP:</span>
                      <span className="text-base font-black text-white font-mono">
                        {stockMetrics.qroTheoretical.toLocaleString()} pz
                      </span>
                    </div>
                    <div className="flex items-baseline justify-between text-[11px] pt-1 border-t border-slate-800/80">
                      <span className="text-slate-400">Físico en Racks:</span>
                      <span className={`font-bold font-mono ${stockMetrics.qroPhysical === stockMetrics.qroTheoretical ? 'text-emerald-400' : 'text-amber-400'}`}>
                        {stockMetrics.qroPhysical.toLocaleString()} pz
                      </span>
                    </div>
                  </div>

                  {/* Global */}
                  <div className="p-3.5 bg-gradient-to-br from-blue-950/40 to-slate-900 rounded-xl border border-blue-500/30 space-y-1.5">
                    <div className="flex items-center justify-between text-xs font-bold text-blue-300">
                      <span>Existencia Global</span>
                      <span className="text-[10px] bg-blue-500/20 text-blue-300 px-1.5 py-0.2 rounded font-mono">
                        SISTEMA
                      </span>
                    </div>
                    <div className="flex items-baseline justify-between pt-1">
                      <span className="text-[11px] text-slate-400">Total ERP:</span>
                      <span className="text-base font-black text-blue-400 font-mono">
                        {stockMetrics.totalTheoretical.toLocaleString()} pz
                      </span>
                    </div>
                    <div className="flex items-baseline justify-between text-[11px] pt-1 border-t border-slate-800/80">
                      <span className="text-slate-400">Total en Racks:</span>
                      <span className="font-bold text-emerald-400 font-mono">
                        {stockMetrics.totalPhysical.toLocaleString()} pz
                      </span>
                    </div>
                  </div>

                </div>
              </div>

              {/* ============================================================ */}
              {/* TARJETA 5: UBICACIONES FÍSICAS EN BODEGA                     */}
              {/* ============================================================ */}
              <div className="bg-slate-950 border border-slate-800 rounded-2xl p-5 md:p-6 shadow-xl space-y-4">
                
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-800/80 pb-3">
                  <div className="flex items-center gap-2">
                    <div className="w-7 h-7 rounded-lg bg-emerald-600/20 text-emerald-400 border border-emerald-500/30 flex items-center justify-center">
                      <MapPin size={16} />
                    </div>
                    <div>
                      <h2 className="text-sm font-black text-white tracking-wide flex items-center gap-2">
                        Ubicaciones Físicas en Bodega
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-mono">
                          {physicalLocations.length} {physicalLocations.length === 1 ? 'ubicación' : 'ubicaciones'}
                        </span>
                      </h2>
                    </div>
                  </div>
                  <span className="text-xs text-slate-400">
                    Haz clic en los botones para viajar al mapa 2D o abrir la vista frontal interactiva
                  </span>
                </div>

                {physicalLocations.length > 0 ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {physicalLocations.map((loc, idx) => {
                      const barcode = loc.cellBarcode || `LOC-${loc.branchName.substring(0, 3)}-${loc.rackName}-R${loc.row + 1}-C${loc.col + 1}`;
                      return (
                        <div
                          key={`${loc.rackId}-${loc.row}-${loc.col}-${idx}`}
                          className="bg-slate-900/90 border border-slate-800 hover:border-slate-700 rounded-xl p-4 flex flex-col justify-between gap-3 shadow-md transition-all"
                        >
                          <div className="space-y-2">
                            {/* Sucursal y Nave */}
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-bold text-slate-300 flex items-center gap-1.5">
                                <Building2 size={13} className="text-blue-400" />
                                {loc.branchName} • {loc.roomName} {loc.level === 1 ? '(Planta Alta)' : loc.level === 2 ? '(2do Piso)' : '(Planta Baja)'}
                              </span>
                              <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-slate-800 text-slate-400 border border-slate-700">
                                Posición #{idx + 1}
                              </span>
                            </div>

                            {/* Rack y Posición en Celda */}
                            <div className="flex items-center justify-between bg-slate-950/70 p-3 rounded-xl border border-slate-800">
                              <div>
                                <div className="text-base font-black text-white flex items-center gap-2">
                                  <Layers size={16} className="text-indigo-400" />
                                  <span>{loc.rackName}</span>
                                </div>
                                <span className="text-xs font-semibold text-slate-400 mt-0.5 block">
                                  Nivel {loc.row + 1} (Fila {loc.row + 1}) — Columna {loc.col + 1}
                                </span>
                              </div>

                              <div className="text-right">
                                <div className="text-lg font-black text-emerald-400 font-mono">
                                  {loc.quantity} pzas
                                </div>
                                <span className="text-[10px] text-slate-500 block">
                                  En esta celda
                                </span>
                              </div>
                            </div>

                            {/* Barcode de la Celda */}
                            <div className="flex items-center justify-between text-xs text-slate-400 px-1">
                              <span className="font-mono text-[11px] text-slate-400 truncate max-w-[200px]" title={barcode}>
                                🏷️ {barcode}
                              </span>
                              <button
                                type="button"
                                onClick={() => copyToClipboard(barcode, `loc-${idx}`)}
                                className="text-[10px] text-blue-400 hover:text-blue-300 flex items-center gap-1 cursor-pointer"
                              >
                                {copiedKey === `loc-${idx}` ? <Check size={11} className="text-emerald-400" /> : <Copy size={11} />}
                                <span>{copiedKey === `loc-${idx}` ? 'Copiado' : 'Copiar'}</span>
                              </button>
                            </div>
                          </div>

                          {/* Botones directos al Mapa 2D y Vista Frontal */}
                          <div className="space-y-2 pt-2 border-t border-slate-800/80">
                            <div className="grid grid-cols-2 gap-2">
                              <button
                                type="button"
                                onClick={() => onNavigateToCAD(loc, selectedArticle.id)}
                                className="px-3 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 shadow transition-all active:scale-95 cursor-pointer"
                                title="Centrar y ver este rack en el plano CAD 2D de la bodega"
                              >
                                <MapIcon size={14} />
                                <span>Ver en Mapa 2D</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => onOpenFrontal(loc, selectedArticle.id)}
                                className="px-3 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 shadow transition-all active:scale-95 cursor-pointer"
                                title="Abrir matriz frontal interactiva del rack e iluminar esta celda"
                              >
                                <Eye size={14} />
                                <span>Vista Frontal Rack</span>
                              </button>
                            </div>

                            {/* Botón de aviso de desabasto específico para esta celda (solo para Vendedores y Operadores, oculto para ADMIN) */}
                            {currentUserRole !== 'ADMIN' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setShortageReportData({
                                    articleId: selectedArticle.id,
                                    articleDescription: selectedArticle.description || '',
                                    physicalQuantity: loc.quantity,
                                    theoreticalQuantity: stockMetrics.totalTheoretical,
                                    branchId: loc.branchId,
                                    branchName: loc.branchName,
                                    rackName: loc.rackName,
                                    cellId: `${loc.rackId}-${loc.row}-${loc.col}`,
                                    cellLabel: `Fila ${loc.row + 1}, Col ${loc.col + 1}`,
                                    cellRow: loc.row,
                                    cellCol: loc.col,
                                  });
                                }}
                                className="w-full py-1.5 px-2 bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 border border-amber-500/30 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer active:scale-95"
                                title="Avisar que fuiste a esta celda y no hay material"
                              >
                                <AlertTriangle size={13} className="text-amber-400" />
                                <span>Avisar que no hay material en esta celda</span>
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="p-6 bg-slate-900/60 border border-slate-800 rounded-xl text-center space-y-3">
                    <div className="w-12 h-12 rounded-full bg-amber-500/10 text-amber-400 border border-amber-500/20 flex items-center justify-center mx-auto">
                      <AlertCircle size={24} />
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-white">
                        Sin Ubicación Física Asignada en Racks
                      </h3>
                      <p className="text-xs text-slate-400 max-w-md mx-auto mt-1 leading-relaxed">
                        Este artículo tiene existencia teórica en el ERP ({stockMetrics.totalTheoretical} piezas), pero no tiene ubicación física en los racks de bodega.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setShortageReportData({
                          articleId: selectedArticle.id,
                          articleDescription: selectedArticle.description || '',
                          physicalQuantity: 0,
                          theoreticalQuantity: stockMetrics.totalTheoretical,
                          branchId: branches[0]?.id || '',
                          branchName: branches[0]?.name || '',
                          rackName: '',
                          cellId: '',
                          cellLabel: 'Sin ubicación física en racks',
                        });
                      }}
                      className="px-4 py-2 bg-amber-600 hover:bg-amber-500 text-slate-950 font-black rounded-xl text-xs inline-flex items-center gap-1.5 shadow-md transition-all active:scale-95 cursor-pointer"
                    >
                      <AlertTriangle size={14} />
                      <span>Avisar a Almacén / Admin que no hay material</span>
                    </button>
                  </div>
                )}

              </div>

              {/* ============================================================ */}
              {/* TARJETA 6: FOTOS DE LA PIEZA (1 A 5 FOTOS, HASTA EL FINAL)  */}
              {/* ============================================================ */}
              <div className="bg-slate-950 border border-slate-800 rounded-2xl p-5 md:p-6 shadow-xl space-y-4">
                
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800/80 pb-3">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-lg bg-blue-600/20 text-blue-400 border border-blue-500/30 flex items-center justify-center">
                      <Camera size={16} />
                    </div>
                    <div>
                      <h2 className="text-sm font-black text-white tracking-wide flex items-center gap-2">
                        Galería Fotográfica de la Pieza
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold font-mono bg-blue-500/20 text-blue-300 border border-blue-500/30">
                          {articleImages.length} / 5 FOTOS
                        </span>
                      </h2>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    {/* Botón para tomar o gestionar fotos */}
                    {canEdit ? (
                      <button
                        type="button"
                        onClick={() => setShowPhotoModal(true)}
                        className="px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 shadow transition-all active:scale-95 cursor-pointer"
                        title="Tomar fotos con la cámara o gestionar fotos existentes"
                      >
                        <Camera size={13} />
                        <span>{articleImages.length > 0 ? 'Gestionar Fotos' : 'Tomar Fotos'}</span>
                      </button>
                    ) : articleImages.length > 0 ? (
                      <span className="text-[11px] font-semibold text-slate-400 bg-slate-900 px-2.5 py-1 rounded-lg border border-slate-800">
                        Consulta de Fotos (Ventas)
                      </span>
                    ) : null}
                  </div>
                </div>

                {articleImages.length > 0 ? (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3">
                    {articleImages.map((img, idx) => (
                      <div
                        key={img.id}
                        onClick={() => setLightboxIndex(idx)}
                        className="group relative aspect-square bg-slate-900 rounded-xl overflow-hidden border border-slate-800 hover:border-blue-500 shadow-md cursor-pointer transition-all hover:scale-102"
                      >
                        {/* Patrón ajedrezado de transparencia */}
                        <div className="absolute inset-0 bg-[radial-gradient(#334155_1px,transparent_1px)] [background-size:8px_8px] bg-slate-950 flex items-center justify-center p-2">
                          <img
                            src={img.url}
                            alt={`Foto ${idx + 1}`}
                            className="max-w-full max-h-full object-contain"
                          />
                        </div>

                        {/* Badges superiores */}
                        <div className="relative z-10 p-1.5 flex items-center justify-between">
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-black/70 text-white backdrop-blur-sm">
                            #{idx + 1}
                          </span>

                          {img.hasBgRemoved && (
                            <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-purple-500/80 text-white flex items-center gap-0.5 shadow">
                              <Sparkles size={9} /> Sin fondo
                            </span>
                          )}
                        </div>

                        {/* Overlay hover para ampliar */}
                        <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center z-10">
                          <div className="p-2 bg-blue-600/90 text-white rounded-lg shadow-lg flex items-center gap-1 text-xs font-bold">
                            <Maximize2 size={13} />
                            <span>Ver detalle</span>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  /* Sin fotos registradas */
                  <div className="p-6 bg-slate-900/40 border border-dashed border-slate-800 rounded-xl text-center space-y-3">
                    <div className="w-12 h-12 rounded-full bg-blue-500/10 text-blue-400 border border-blue-500/20 flex items-center justify-center mx-auto">
                      <Camera size={22} />
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-white">
                        Sin Fotos Registradas para este Código
                      </h3>
                      <p className="text-xs text-slate-400 max-w-md mx-auto mt-1 leading-relaxed">
                        Toma de 1 a 5 fotos para documentar el estado, la cuerda, la rosca o las dimensiones físicas de la pieza. Puedes quitar el fondo automáticamente.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowPhotoModal(true)}
                      className="px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-xs font-bold inline-flex items-center gap-2 shadow cursor-pointer"
                    >
                      <Camera size={14} />
                      <span>Tomar Fotos Ahora</span>
                    </button>
                  </div>
                )}

              </div>
            </>
          ) : (
            /* Pantalla de bienvenida / espera de búsqueda */
            <div className="py-16 text-center space-y-6 max-w-md mx-auto">
              <div className="w-16 h-16 rounded-2xl bg-blue-600/20 border border-blue-500/30 text-blue-400 flex items-center justify-center mx-auto shadow-inner">
                <Search size={32} />
              </div>
              <div>
                <h2 className="text-xl font-black text-white tracking-tight">
                  Consulta Rápida de Artículo
                </h2>
                <p className="text-xs text-slate-400 mt-2 leading-relaxed">
                  Ingresa una clave o escanea el código de barras para ver de inmediato fotos de detalle, notas de inspección, medidas, sustitutos, existencias por sucursal y ubicación con accesos directos al <strong>Mapa 2D</strong> y <strong>Vista Frontal</strong>.
                </p>
              </div>

              <div className="flex items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => setShowScanner(true)}
                  className="px-4 py-2.5 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-xs font-bold flex items-center gap-2 shadow-lg transition-all active:scale-95 cursor-pointer"
                >
                  <Camera size={16} />
                  <span>Escanear con Cámara</span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowCoveragePanel(true)}
                  className="px-4 py-2.5 bg-purple-600 hover:bg-purple-500 text-white rounded-xl text-xs font-bold flex items-center gap-2 shadow-lg transition-all active:scale-95 cursor-pointer"
                >
                  <Sparkles size={16} />
                  <span>Ver Cobertura de Fotos</span>
                </button>
              </div>
            </div>
          )}

        </div>
      </div>

      {/* ============================================================ */}
      {/* MODAL 1: ESCÁNER DE CÓDIGO DE BARRAS                         */}
      {/* ============================================================ */}
      {showScanner && (
        <CameraScanner
          title="Escanear Código de Barras de Artículo"
          onScan={handleScanBarcode}
          onClose={() => setShowScanner(false)}
        />
      )}

      {/* ============================================================ */}
      {/* MODAL 2: GESTOR DE FOTOS (1 A 5 FOTOS, QUITAR FONDO)         */}
      {/* ============================================================ */}
      {showPhotoModal && selectedArticle && (
        <ArticlePhotoManagerModal
          articleId={selectedArticle.id}
          articleDescription={selectedArticle.description}
          initialImages={articleImages}
          onSave={handleSavePhotos}
          onClose={() => setShowPhotoModal(false)}
        />
      )}

      {/* ============================================================ */}
      {/* MODAL 3: EDITOR DE NOTAS, MEDIDAS Y SUSTITUTO                */}
      {/* ============================================================ */}
      {showEditMetadataModal && selectedArticle && (
        <ArticleMetadataEditModal
          article={selectedArticle}
          initialMetadata={selectedMetadata}
          onSave={handleSaveMetadata}
          onClose={() => setShowEditMetadataModal(false)}
        />
      )}

      {/* ============================================================ */}
      {/* MODAL 4: AUDITORÍA & COBERTURA DE FOTOS DEL CATÁLOGO         */}
      {/* ============================================================ */}
      {showCoveragePanel && (
        <PhotoCoveragePanel
          articles={articles}
          coverageStats={coverageStats}
          onSelectArticle={(art) => {
            setShowCoveragePanel(false);
            handleSelectArticle(art);
          }}
          onOpenPhotoManager={(art) => {
            handleSelectArticle(art);
            setShowPhotoModal(true);
          }}
          onClose={() => setShowCoveragePanel(false)}
        />
      )}

      {/* ============================================================ */}
      {/* MODAL 5: LIGHTBOX PARA INSPECCIONAR FOTO EN ALTA DEFINICIÓN  */}
      {/* ============================================================ */}
      {lightboxIndex !== null && articleImages[lightboxIndex] && (
        <div 
          className="fixed inset-0 z-50 bg-black/95 flex flex-col items-center justify-center p-4 backdrop-blur-md animate-in fade-in"
          onClick={() => setLightboxIndex(null)}
        >
          {/* Barra superior de lightbox */}
          <div className="absolute top-4 left-4 right-4 flex items-center justify-between text-white z-10" onClick={e => e.stopPropagation()}>
            <div className="flex items-center gap-2">
              <span className="font-mono font-bold text-sm bg-black/60 px-3 py-1 rounded-lg border border-white/20">
                {selectedArticle?.id} — Foto #{lightboxIndex + 1} de {articleImages.length}
              </span>
              {articleImages[lightboxIndex].hasBgRemoved && (
                <span className="px-2 py-0.5 rounded text-xs font-bold bg-purple-500 text-white flex items-center gap-1 shadow">
                  <Sparkles size={11} /> Sin Fondo
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={() => setLightboxIndex(null)}
              className="p-2 bg-black/70 hover:bg-black text-white rounded-xl border border-white/20 cursor-pointer"
            >
              <X size={20} />
            </button>
          </div>

          {/* Imagen ampliada */}
          <div className="max-w-4xl max-h-[82vh] flex items-center justify-center" onClick={e => e.stopPropagation()}>
            <img
              src={articleImages[lightboxIndex].url}
              alt="Detalle"
              className="max-w-full max-h-[82vh] object-contain rounded-xl shadow-2xl"
            />
          </div>

          {/* Flechas de navegación */}
          {articleImages.length > 1 && (
            <div className="absolute inset-y-1/2 left-4 right-4 flex items-center justify-between pointer-events-none" onClick={e => e.stopPropagation()}>
              <button
                type="button"
                onClick={() => setLightboxIndex(i => (i! - 1 + articleImages.length) % articleImages.length)}
                className="p-3 bg-black/70 hover:bg-black text-white rounded-full border border-white/20 pointer-events-auto cursor-pointer"
              >
                <ChevronLeft size={24} />
              </button>
              <button
                type="button"
                onClick={() => setLightboxIndex(i => (i! + 1) % articleImages.length)}
                className="p-3 bg-black/70 hover:bg-black text-white rounded-full border border-white/20 pointer-events-auto cursor-pointer"
              >
                <ChevronRight size={24} />
              </button>
            </div>
          )}
        </div>
      )}

      {/* ============================================================ */}
      {/* MODAL 6: GESTOR Y CONSULTA DE TIPO DE CAMBIO (USD/EUR A MXN) */}
      {/* ============================================================ */}
      <ExchangeRateModal
        isOpen={showExchangeModal}
        onClose={() => setShowExchangeModal(false)}
        rates={exchangeRates}
        onRatesUpdated={(newRates) => setExchangeRates(newRates)}
      />

      {/* Modal de Aviso de Desabasto Físico para Vendedores */}
      {shortageReportData && (
        <ReportShortageModal
          isOpen={Boolean(shortageReportData)}
          onClose={() => setShortageReportData(null)}
          initialData={shortageReportData}
          currentUser={{
            name: currentUserRole === 'VENTAS' ? 'Vendedor' : 'Operador',
            role: currentUserRole || 'VENTAS'
          }}
        />
      )}

    </div>
  );
};
