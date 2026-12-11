import React, { useState, useMemo, useEffect } from 'react';
import { useStore } from '../store/useStore';
import { useAnalyzerStore } from '../store/useAnalyzerStore';
import { 
  X, MapPin, Package, ShoppingCart, Activity, History, 
  FileSpreadsheet, ArrowRight, DollarSign, Boxes, Wrench, 
  Building2, ExternalLink, AlertTriangle, Camera, Images, 
  Eye, Sparkles, ChevronLeft, ChevronRight, Loader2,
  ClipboardCheck, Plus, Save, RefreshCw,
  Scale, CheckCircle2, AlertCircle, Clock,
  FileText, Edit3, Ruler, Link2
} from 'lucide-react';
import { CODE_STATUS_DEFINITIONS } from '../utils/codeStatus';
import { getArticlePhysicalLocations, type ArticlePhysicalLocation } from '../utils/connectedArticleData';
import { getCachedKardexTimeline } from '../utils/analyzerDb';
import { ArticlePhotoManagerModal } from './ArticlePhotoManagerModal';
import { ArticleMetadataEditModal } from './ArticleMetadataEditModal';
import { ZoomableImageViewer } from './ZoomableImageViewer';
import { getArticleMetadata, saveArticleMetadata, syncLocalMetadataToCloud } from '../utils/articleMetadataDb';
import { 
  getStoredExchangeRates, 
  convertToMxn, 
  getArticleCurrency, 
  type ExchangeRates 
} from '../utils/exchangeRates';
import type { Article, ArticleMetadata, ArticleImage, PhysicalAuditEntry, PhysicalAuditRecord } from '../types';
import { useModalClose } from '../hooks/useModalClose';

interface Article360ModalProps {
  onNavigateToCAD?: (location: ArticlePhysicalLocation) => void;
}

export const Article360Modal: React.FC<Article360ModalProps> = ({ onNavigateToCAD }) => {
  const articleId = useStore(state => state.openedArticle360Id);
  const openedArticle360Tab = useStore(state => state.openedArticle360Tab);
  const closeArticle360 = useStore(state => state.closeArticle360);
  const articles = useStore(state => state.articles);
  const branches = useStore(state => state.branches);
  const activeBranchId = useStore(state => state.activeBranchId);
  const currentUserRole = useStore(state => state.currentUserRole);
  const isVentas = currentUserRole === 'VENTAS';
  const setTargetNavCADLocation = useStore(state => state.setTargetNavCADLocation);
  
  const records = useAnalyzerStore(state => state.inventoryRecords);
  const providers = useAnalyzerStore(state => state.providers);
  const requisitions = useAnalyzerStore(state => state.requisitions);
  const internalMovements = useAnalyzerStore(state => state.internalMovements);
  const cartItems = useAnalyzerStore(state => state.cartItems);
  const addToCart = useAnalyzerStore(state => state.addToCart);

  const [activeTab, setActiveTab] = useState<'SUMMARY' | 'CAD' | 'ENGINEERING' | 'REQUISITIONS' | 'MOVEMENTS' | 'PHYSICAL_COUNT'>('SUMMARY');
  const [kardexMovements, setKardexMovements] = useState<any[]>([]);
  const [isLoadingKardex, setIsLoadingKardex] = useState(false);

  // Estados de Fotos y Galería
  const [metadata, setMetadata] = useState<ArticleMetadata | null>(null);
  const [isLoadingMetadata, setIsLoadingMetadata] = useState(false);
  const [showPhotoModal, setShowPhotoModal] = useState(false);
  const [photoModalTab, setPhotoModalTab] = useState<'GALLERY' | 'CAMERA'>('GALLERY');
  const [showGalleryModal, setShowGalleryModal] = useState(false);
  const [galleryIndex, setGalleryIndex] = useState(0);
  const [showEditMetadataModal, setShowEditMetadataModal] = useState(false);

  const { backdropProps: article360BackdropProps, contentProps: article360ContentProps } = useModalClose({
    id: `article-360-${articleId || 'main'}`,
    isOpen: Boolean(articleId),
    onClose: closeArticle360,
  });

  const { backdropProps: galleryBackdropProps } = useModalClose({
    id: `article-gallery-${articleId || 'main'}`,
    isOpen: showGalleryModal,
    onClose: () => setShowGalleryModal(false),
  });

  // Estados de Conteo Físico & Auditoría
  const [physicalCountInput, setPhysicalCountInput] = useState<number | ''>('');
  const [auditOperator, setAuditOperator] = useState<string>('Operador');
  const [auditNotes, setAuditNotes] = useState<string>('');
  const [auditBranch, setAuditBranch] = useState<string>('');
  const [isSavingAudit, setIsSavingAudit] = useState(false);
  const [auditSuccessMessage, setAuditSuccessMessage] = useState<string | null>(null);
  const [isSyncingCloud, setIsSyncingCloud] = useState(false);
  const [saveCloudFeedback, setSaveCloudFeedback] = useState<{ type: 'cloud' | 'local' | 'error'; msg: string } | null>(null);


  // Tipos de cambio (USD / EUR / MXN)
  const [exchangeRates, setExchangeRates] = useState<ExchangeRates>(getStoredExchangeRates);

  useEffect(() => {
    const onUpdate = (e: any) => {
      if (e.detail) setExchangeRates(e.detail);
    };
    window.addEventListener('wms_exchange_rate_updated', onUpdate);
    return () => window.removeEventListener('wms_exchange_rate_updated', onUpdate);
  }, []);

  // Sincronizar con la nube al montar
  useEffect(() => {
    syncLocalMetadataToCloud().catch(() => {});
  }, []);

  // Limpiar estados al cambiar de artículo o pestaña inicial
  useEffect(() => {
    setActiveTab(openedArticle360Tab || 'SUMMARY');
    setShowPhotoModal(false);
    setShowGalleryModal(false);
    setGalleryIndex(0);
    setAuditSuccessMessage(null);
  }, [articleId, openedArticle360Tab]);

  // Cargar movimientos de Kardex para este SKU específico
  useEffect(() => {
    if (!articleId) {
      setKardexMovements([]);
      return;
    }

    let isMounted = true;
    setIsLoadingKardex(true);

    const loadTimeline = async () => {
      try {
        let timeline: Record<string, any[]> | null = await getCachedKardexTimeline();
        if (!timeline) {
          const res = await fetch('/kardex_timeline.json');
          if (res.ok) {
            timeline = await res.json();
          }
        }
        if (isMounted && timeline && timeline[articleId]) {
          setKardexMovements(timeline[articleId]);
        } else if (isMounted) {
          setKardexMovements([]);
        }
      } catch (err) {
        if (isMounted) setKardexMovements([]);
      } finally {
        if (isMounted) setIsLoadingKardex(false);
      }
    };

    loadTimeline();
    return () => { isMounted = false; };
  }, [articleId]);

  const cleanSku = articleId ? articleId.trim().toUpperCase() : '';

  // Cargar metadatos y fotos de PostgreSQL y caché local
  const loadMetadata = async (id: string) => {
    if (!id) {
      setMetadata(null);
      return;
    }
    setIsLoadingMetadata(true);
    try {
      const data = await getArticleMetadata(id);
      setMetadata(data);
    } catch (err) {
      console.warn('[Article360Modal] Error al consultar metadata:', err);
    } finally {
      setIsLoadingMetadata(false);
    }
  };

  useEffect(() => {
    if (cleanSku) {
      loadMetadata(cleanSku);
    } else {
      setMetadata(null);
    }
  }, [cleanSku]);

  // Escuchar si otros módulos actualizan las fotos o notas de este artículo
  useEffect(() => {
    const handleUpdate = (e: any) => {
      if (e?.detail?.articleId && e.detail.articleId.trim().toUpperCase() === cleanSku) {
        if (e.detail.metadata) {
          setMetadata(e.detail.metadata);
        } else {
          loadMetadata(cleanSku);
        }
      }
    };
    window.addEventListener('wms:article-metadata-updated', handleUpdate);
    return () => window.removeEventListener('wms:article-metadata-updated', handleUpdate);
  }, [cleanSku]);

  const articleImages: ArticleImage[] = useMemo(() => {
    return metadata?.images && Array.isArray(metadata.images) ? metadata.images : [];
  }, [metadata]);

  // Atajos de teclado para la galería
  useEffect(() => {
    if (!showGalleryModal) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowGalleryModal(false);
      } else if (e.key === 'ArrowLeft' && articleImages.length > 1) {
        setGalleryIndex(prev => (prev - 1 + articleImages.length) % articleImages.length);
      } else if (e.key === 'ArrowRight' && articleImages.length > 1) {
        setGalleryIndex(prev => (prev + 1) % articleImages.length);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showGalleryModal, articleImages.length]);

  // Guardar fotos desde el modal gestor
  const handleSavePhotos = async (newImages: ArticleImage[]) => {
    if (!cleanSku) return;
    const updated: ArticleMetadata = {
      ...(metadata || { article_id: cleanSku, images: [] }),
      article_id: cleanSku,
      images: newImages,
      updated_at: new Date().toISOString()
    };

    const result = await saveArticleMetadata(updated);
    setMetadata(updated);
    window.dispatchEvent(new CustomEvent('wms:article-metadata-updated', { 
      detail: { articleId: cleanSku, metadata: updated } 
    }));
    if (result.syncedToCloud) {
      setSaveCloudFeedback({ type: 'cloud', msg: '✅ Fotos guardadas en PostgreSQL' });
    } else if (result.success) {
      setSaveCloudFeedback({ type: 'local', msg: '📱 Guardado en este dispositivo · Pendiente de subir al servidor' });
    } else {
      setSaveCloudFeedback({ type: 'error', msg: `Error: ${result.cloudError || 'No se pudo guardar'}` });
    }
    setTimeout(() => setSaveCloudFeedback(null), 4000);
  };


  // 1. Maestro de Artículos
  const masterArticle = useMemo(() => {
    if (!cleanSku) return null;
    return articles.find(a => a.id?.trim().toUpperCase() === cleanSku);
  }, [articles, cleanSku]);

  // 2. Registro Analítico ABC
  const record = useMemo(() => {
    if (!cleanSku) return null;
    return records.find(r => r.id?.trim().toUpperCase() === cleanSku);
  }, [records, cleanSku]);

  // 3. Ubicaciones físicas en el CAD
  const physicalLocations = useMemo(() => {
    if (!cleanSku) return [];
    return getArticlePhysicalLocations(cleanSku, branches);
  }, [cleanSku, branches]);

  // 4. Requisiciones de compra registradas
  const skuRequisitions = useMemo(() => {
    if (!cleanSku) return [];
    return requisitions.filter(r => r.articleId?.trim().toUpperCase() === cleanSku);
  }, [requisitions, cleanSku]);

  // 5. Movimientos internos de taller / fabricación
  const skuInternalMovements = useMemo(() => {
    if (!cleanSku) return [];
    return internalMovements.filter(m => m.articleId?.trim().toUpperCase() === cleanSku);
  }, [internalMovements, cleanSku]);

  // 6. Proveedor y Cláusulas
  const providerId = record?.provider || masterArticle?.provider || (cleanSku ? cleanSku.substring(0, 4) : '');
  const providerClause = useMemo(() => {
    if (!providerId) return null;
    return providers.find(p => p.providerId.toUpperCase() === providerId.toUpperCase());
  }, [providers, providerId]);

  // 7. En carrito de compras
  const inCart = useMemo(() => {
    if (!cleanSku) return null;
    return cartItems.find(c => c.id?.trim().toUpperCase() === cleanSku);
  }, [cartItems, cleanSku]);

  // Estatus ERP
  const codeStatus = masterArticle?.codeStatus || record?.codeStatus;
  const statusDef = codeStatus ? CODE_STATUS_DEFINITIONS[codeStatus] : null;

  // Moneda oficial de venta y costo (MN, US, EU)
  const currencies = useMemo(() => {
    return getArticleCurrency(cleanSku, masterArticle || undefined);
  }, [cleanSku, masterArticle]);

  // Costo Oficial y Conversión a MXN
  const rawUnitCost = masterArticle?.cost ?? masterArticle?.unitCost ?? record?.unitCost ?? (masterArticle?.prices?.a ? Math.round((masterArticle?.prices?.a || 0) * 0.6) : 0);
  const costConversion = useMemo(() => {
    return convertToMxn(rawUnitCost, currencies.cost, exchangeRates);
  }, [rawUnitCost, currencies.cost, exchangeRates]);
  const unitCost = costConversion.amountMxn;
  const description = masterArticle?.description || record?.description || 'Artículo sin descripción';

  // Stock Multi-bodega consolidado
  const stockCelaya = masterArticle?.stock?.CELAYA ?? record?.stockByBranch?.CELAYA ?? 0;
  const stockLeon = masterArticle?.stock?.LEON ?? masterArticle?.stock?.['BODEGA LEON'] ?? record?.stockByBranch?.LEON ?? record?.stockByBranch?.BODEGA_LEON ?? 0;
  const stockQro = masterArticle?.stock?.QUERETARO ?? masterArticle?.stock?.QRO ?? masterArticle?.stock?.['BODEGA QRO'] ?? record?.stockByBranch?.QUERETARO ?? (record?.stockByBranch as any)?.QRO ?? record?.stockByBranch?.BODEGA_QRO ?? 0;
  const stockTotal = masterArticle?.stock?.EXISTENCIA ?? (stockCelaya + stockLeon + stockQro);
  const totalInPhysicalRacks = physicalLocations.reduce((sum, loc) => sum + loc.quantity, 0);

  const currentBranchName = useMemo(() => {
    if (activeBranchId) {
      const b = branches.find(br => br.id === activeBranchId);
      if (b) return b.name;
    }
    return 'Almacén';
  }, [branches, activeBranchId]);

  // Artículo efectivo para pasar al modal de edición de notas y medidas
  const effectiveArticle: Article | null = useMemo(() => {
    if (masterArticle) return masterArticle;
    if (!cleanSku) return null;
    return {
      id: cleanSku,
      status: 'ACTIVE',
      description: description,
      stock: {},
      category: record?.category || 'General',
    } as Article;
  }, [masterArticle, cleanSku, description, record]);

  // Guardar notas, medidas físicas y artículo sustituto
  const handleSaveMetadata = async (fields: Partial<ArticleMetadata>) => {
    if (!cleanSku) return;
    const updated: ArticleMetadata = {
      ...(metadata || { article_id: cleanSku, images: [] }),
      ...fields,
      article_id: cleanSku,
      updated_at: new Date().toISOString()
    };

    const result = await saveArticleMetadata(updated);
    setMetadata(updated);
    window.dispatchEvent(new CustomEvent('wms:article-metadata-updated', { 
      detail: { articleId: cleanSku, metadata: updated } 
    }));
    setShowEditMetadataModal(false);
    if (result.syncedToCloud) {
      setSaveCloudFeedback({ type: 'cloud', msg: '✅ Ficha técnica guardada en PostgreSQL' });
    } else if (result.success) {
      setSaveCloudFeedback({ type: 'local', msg: '📱 Guardado en este dispositivo · Pendiente de subir al servidor' });
    }
    setTimeout(() => setSaveCloudFeedback(null), 4000);
  };


  // Inicializar conteo físico cuando cambie metadata o stockTotal
  useEffect(() => {
    if (metadata?.physical_audit) {
      setPhysicalCountInput(metadata.physical_audit.lastCountedQuantity);
      setAuditNotes(metadata.physical_audit.notes || '');
      setAuditOperator(metadata.physical_audit.countedBy || 'Operador');
    } else {
      setPhysicalCountInput(stockTotal);
      setAuditNotes('');
      setAuditOperator('Operador');
    }
    setAuditBranch(currentBranchName);
  }, [metadata, stockTotal, currentBranchName]);

  // Forzar sincronización con la nube
  const handleForceCloudSync = async () => {
    setIsSyncingCloud(true);
    try {
      await syncLocalMetadataToCloud();
      if (cleanSku) {
        await loadMetadata(cleanSku);
      }
    } catch (err) {
      console.warn('Error en sincronización forzada:', err);
    } finally {
      setIsSyncingCloud(false);
    }
  };

  // Ajustar conteo físico con botones rápidos
  const handleAdjustPhysicalCount = (delta: number) => {
    setPhysicalCountInput(prev => {
      const base = prev === '' ? 0 : Number(prev);
      return Math.max(0, base + delta);
    });
  };

  // Guardar conteo físico sin alterar el teórico del ERP
  const handleSavePhysicalCount = async () => {
    if (!cleanSku) return;
    const countedVal = physicalCountInput === '' ? 0 : Number(physicalCountInput);
    const diff = countedVal - stockTotal;

    setIsSavingAudit(true);
    setAuditSuccessMessage(null);

    const newHistoryEntry: PhysicalAuditEntry = {
      id: `audit-${Date.now()}-${Math.random().toString(36).substring(7)}`,
      date: new Date().toISOString(),
      countedQuantity: countedVal,
      theoreticalQuantity: stockTotal,
      difference: diff,
      operator: auditOperator.trim() || 'Operador',
      notes: auditNotes.trim() || undefined,
      branchName: auditBranch || currentBranchName
    };

    const previousHistory = metadata?.physical_audit?.history || [];
    const updatedAuditRecord: PhysicalAuditRecord = {
      lastCountedQuantity: countedVal,
      theoreticalQuantity: stockTotal,
      difference: diff,
      lastCountedAt: new Date().toISOString(),
      countedBy: auditOperator.trim() || 'Operador',
      notes: auditNotes.trim() || undefined,
      history: [newHistoryEntry, ...previousHistory].slice(0, 30)
    };

    const updatedMetadata: ArticleMetadata = {
      ...(metadata || { article_id: cleanSku, images: [] }),
      article_id: cleanSku,
      physical_audit: updatedAuditRecord,
      updated_at: new Date().toISOString(),
      updated_by: auditOperator.trim() || 'Operador'
    };

    try {
      const result = await saveArticleMetadata(updatedMetadata);
      setMetadata(updatedMetadata);
      const cloudNote = result.syncedToCloud ? ' · Guardado en PostgreSQL ✅' : ' · Pendiente de subir al servidor 📱';
      setAuditSuccessMessage(`¡Conteo físico registrado con éxito! El stock teórico del sistema se mantuvo intacto.${cloudNote}`);
      window.dispatchEvent(new CustomEvent('wms:article-metadata-updated', {
        detail: { articleId: cleanSku, metadata: updatedMetadata }
      }));
      setTimeout(() => setAuditSuccessMessage(null), 5000);
    } catch (err: any) {
      console.error('Error guardando conteo físico:', err);
      alert('Error al guardar conteo: ' + (err?.message || err));
    } finally {
      setIsSavingAudit(false);
    }
  };


  // Navegar al CAD
  const handleJumpToCAD = (location: ArticlePhysicalLocation) => {
    setTargetNavCADLocation(location);
    closeArticle360();
    if (onNavigateToCAD) {
      onNavigateToCAD(location);
    } else {
      // Disparar evento para que App cambie de pestaña a LAYOUT
      window.dispatchEvent(new CustomEvent('wms:navigate-to-cad', { detail: location }));
    }
  };

  // Agregar al carrito de compras
  const handleAddToCart = () => {
    addToCart({
      id: cleanSku,
      provider: providerId,
      description,
      quantityToOrder: record?.maxStock ? Math.max(1, record.maxStock - stockTotal) : (record?.reorderPoint ? Math.max(1, record.reorderPoint - stockTotal) : 1),
      unitCost,
      reorderPoint: record?.reorderPoint || 0,
      currentStock: stockTotal,
      codeStatus,
      codeStatusDesc: masterArticle?.codeStatusDesc,
      codeStatusObs: masterArticle?.codeStatusObs,
      abcCategory: record?.abcCategory
    });
  };

  if (!articleId) return null;

  return (
    <div 
      className="fixed inset-0 z-[150] bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 overflow-y-auto animate-in fade-in duration-150"
      {...article360BackdropProps}
    >
      <div 
        className="bg-white w-full max-w-5xl rounded-3xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[92vh]"
        {...article360ContentProps}
      >
        
        {/* Encabezado Principal */}
        <div className="px-6 py-5 bg-gradient-to-r from-slate-900 via-slate-800 to-indigo-950 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-4 shrink-0 border-b border-slate-700">
          <div className="flex items-start gap-3.5 min-w-0">
            {/* Cajita superior izquierda con foto o icono */}
            {isLoadingMetadata ? (
              <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-slate-800/80 border border-slate-700 flex items-center justify-center text-slate-400 shrink-0">
                <Loader2 size={22} className="animate-spin text-blue-400" />
              </div>
            ) : articleImages.length > 0 ? (
              <button
                type="button"
                onClick={() => {
                  setGalleryIndex(0);
                  setShowGalleryModal(true);
                }}
                className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl overflow-hidden shrink-0 relative transition-all duration-200 cursor-pointer border-2 border-indigo-400/70 hover:border-indigo-300 hover:scale-105 shadow-xl group bg-slate-950 flex items-center justify-center"
                title={`Ver foto del artículo (${articleImages.length} registrada${articleImages.length > 1 ? 's' : ''}. Clic para abrir galería)`}
              >
                <img
                  src={articleImages[0].url}
                  alt={cleanSku}
                  className="w-full h-full object-cover group-hover:scale-110 transition-transform duration-300"
                />
                {articleImages.length > 1 && (
                  <span className="absolute bottom-1 right-1 bg-black/85 backdrop-blur-xs text-white text-[9px] font-mono font-bold px-1.5 py-0.5 rounded-md flex items-center gap-0.5 shadow border border-white/20">
                    <Images size={9} /> {articleImages.length}
                  </span>
                )}
                <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                  <Eye size={18} className="text-white drop-shadow" />
                </div>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setPhotoModalTab('CAMERA');
                  setShowPhotoModal(true);
                }}
                className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl p-3 bg-blue-600/30 border border-blue-400/40 hover:border-purple-400 hover:bg-blue-600/40 text-blue-300 hover:text-white shrink-0 relative transition-all duration-200 cursor-pointer flex flex-col items-center justify-center group shadow-md"
                title="Sin fotos registradas. Haz clic para tomar una foto con la cámara"
              >
                <Package size={26} className="group-hover:scale-110 transition-transform" />
                <div className="absolute -bottom-1 -right-1 p-1 bg-purple-600 hover:bg-purple-500 rounded-full text-white shadow group-hover:scale-110 transition-transform">
                  <Camera size={11} />
                </div>
              </button>
            )}

            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-mono font-black text-xl text-white tracking-wide">
                  {cleanSku}
                </span>

                {record?.abcCategory && (
                  <span className={`px-2 py-0.5 rounded-lg text-xs font-black border ${
                    record.abcCategory === 'A' 
                      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/40' 
                      : record.abcCategory === 'B' 
                        ? 'bg-blue-500/20 text-blue-300 border-blue-400/40' 
                        : 'bg-amber-500/20 text-amber-300 border-amber-400/40'
                  }`}>
                    Clase {record.abcCategory}
                  </span>
                )}

                {statusDef && (
                  <span 
                    className={`px-2 py-0.5 rounded-lg text-xs font-bold border ${statusDef.badgeBg} ${statusDef.badgeBorder} text-slate-800`}
                    title={statusDef.observations}
                  >
                    [{codeStatus}] {statusDef.label}
                  </span>
                )}

                {unitCost <= 0 && (
                  <span className="px-2 py-0.5 rounded-lg text-xs font-bold bg-rose-500/20 text-rose-300 border border-rose-400/40">
                    ⚠️ Costo $0.00
                  </span>
                )}

                {physicalLocations.length > 0 ? (
                  <span className="px-2 py-0.5 rounded-lg text-xs font-bold bg-indigo-500/20 text-indigo-300 border border-indigo-400/40 flex items-center gap-1">
                    <MapPin size={11} /> {physicalLocations.length} {physicalLocations.length === 1 ? 'ubicación CAD' : 'ubicaciones CAD'}
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded-lg text-xs font-bold bg-amber-500/20 text-amber-300 border border-amber-400/40 flex items-center gap-1">
                    <AlertTriangle size={11} /> Sin Celda en Bodega
                  </span>
                )}
              </div>

              <h2 className="text-sm font-semibold text-slate-200 mt-1 truncate" title={description}>
                {description}
              </h2>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Botón para Tomar / Gestionar Fotos */}
            <button
              type="button"
              onClick={() => {
                setPhotoModalTab(articleImages.length > 0 ? 'GALLERY' : 'CAMERA');
                setShowPhotoModal(true);
              }}
              className="px-3.5 py-2 bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 active:scale-95 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-md shadow-purple-600/30 transition-all cursor-pointer"
              title="Tomar fotos con la cámara o gestionar fotos de esta pieza"
            >
              <Camera size={14} />
              <span>{articleImages.length > 0 ? `Fotos (${articleImages.length})` : 'Tomar Fotos'}</span>
            </button>

            {physicalLocations.length > 0 && (
              <button
                type="button"
                onClick={() => handleJumpToCAD(physicalLocations[0])}
                className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 active:scale-95 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-md shadow-indigo-600/30 transition-all cursor-pointer"
                title="Ir al mapa 2D y enfocar el rack donde está almacenado este artículo"
              >
                <MapPin size={14} />
                <span>Ver en Plano CAD</span>
              </button>
            )}

            {/* Sincronización en la Nube */}
            <button
              type="button"
              onClick={handleForceCloudSync}
              disabled={isSyncingCloud}
              className="px-3 py-2 bg-slate-800/90 hover:bg-slate-700 text-slate-300 hover:text-white rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer border border-slate-700 disabled:opacity-50"
              title="Sincronizar fotos y notas con la nube para que aparezcan en otros dispositivos"
            >
              <RefreshCw size={13} className={isSyncingCloud ? 'animate-spin text-blue-400' : 'text-slate-400'} />
              <span className="hidden sm:inline">{isSyncingCloud ? 'Sincronizando...' : 'Sincronizar'}</span>
            </button>

            <button
              type="button"
              onClick={handleAddToCart}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                inCart 
                  ? 'bg-emerald-600 text-white hover:bg-emerald-700' 
                  : 'bg-blue-600 hover:bg-blue-700 text-white shadow-md shadow-blue-600/30 active:scale-95'
              }`}
            >
              <ShoppingCart size={14} />
              <span>{inCart ? `En Carrito (${inCart.quantityToOrder} pzas)` : 'Pedir en Carrito'}</span>
            </button>

            <button
              type="button"
              onClick={closeArticle360}
              className="p-2 text-slate-400 hover:text-white hover:bg-slate-800 rounded-xl transition-colors cursor-pointer"
            >
              <X size={20} />
            </button>
          </div>
        </div>

        {saveCloudFeedback && (
          <div className={`px-6 py-2 text-xs font-semibold flex items-center justify-between transition-all ${
            saveCloudFeedback.type === 'cloud' 
              ? 'bg-emerald-600 text-white' 
              : saveCloudFeedback.type === 'local'
                ? 'bg-amber-600 text-white'
                : 'bg-rose-600 text-white'
          }`}>
            <span>{saveCloudFeedback.msg}</span>
            <button 
              type="button" 
              onClick={() => setSaveCloudFeedback(null)} 
              className="text-white/80 hover:text-white ml-2 text-sm leading-none"
            >
              ×
            </button>
          </div>
        )}

        {/* Barra de Pestañas de Navegación 360° */}

        <div className="bg-slate-100 border-b border-slate-200 px-6 flex items-center gap-1 overflow-x-auto shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('SUMMARY')}
            className={`py-3 px-3.5 text-xs font-bold border-b-2 flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
              activeTab === 'SUMMARY'
                ? 'border-blue-600 text-blue-700 bg-white shadow-2xs'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <Activity size={15} />
            <span>Resumen 360°</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('PHYSICAL_COUNT')}
            className={`py-3 px-3.5 text-xs font-bold border-b-2 flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
              activeTab === 'PHYSICAL_COUNT'
                ? 'border-emerald-600 text-emerald-700 bg-white shadow-2xs'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <ClipboardCheck size={15} className="text-emerald-600" />
            <span>Conteo Físico</span>
            {metadata?.physical_audit?.difference !== undefined && (
              <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono font-bold ${
                metadata.physical_audit.difference === 0 ? 'bg-emerald-100 text-emerald-800' :
                metadata.physical_audit.difference > 0 ? 'bg-blue-100 text-blue-800' : 'bg-rose-100 text-rose-800'
              }`}>
                {metadata.physical_audit.difference > 0 ? `+${metadata.physical_audit.difference}` : metadata.physical_audit.difference}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('CAD')}
            className={`py-3 px-3.5 text-xs font-bold border-b-2 flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
              activeTab === 'CAD'
                ? 'border-blue-600 text-blue-700 bg-white shadow-2xs'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <MapPin size={15} />
            <span>Ubicación CAD ({physicalLocations.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('ENGINEERING')}
            className={`py-3 px-3.5 text-xs font-bold border-b-2 flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
              activeTab === 'ENGINEERING'
                ? 'border-blue-600 text-blue-700 bg-white shadow-2xs'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <Boxes size={15} />
            <span>Ingeniería ABC & Reorden</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('REQUISITIONS')}
            className={`py-3 px-3.5 text-xs font-bold border-b-2 flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
              activeTab === 'REQUISITIONS'
                ? 'border-indigo-600 text-indigo-700 bg-white shadow-2xs'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <FileSpreadsheet size={15} />
            <span>Requisiciones & Backorders ({skuRequisitions.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('MOVEMENTS')}
            className={`py-3 px-3.5 text-xs font-bold border-b-2 flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
              activeTab === 'MOVEMENTS'
                ? 'border-blue-600 text-blue-700 bg-white shadow-2xs'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <History size={15} />
            <span>Kardex & Movimientos ({kardexMovements.length + skuInternalMovements.length})</span>
          </button>
        </div>

        {/* Contenido Dinámico de la Pestaña */}
        <div className="p-6 overflow-y-auto space-y-6 flex-1">
          
          {/* ================= PESTAÑA 1: RESUMEN 360° ================= */}
          {activeTab === 'SUMMARY' && (
            <div className="space-y-6">
              
              {/* ============================================================ */}
              {/* 1. LISTAS DE PRECIOS DE VENTA OFICIALES (HASTA ARRIBA)       */}
              {/* ============================================================ */}
              {masterArticle?.prices && (
                <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-2xs">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
                    <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                      <DollarSign size={15} className="text-emerald-600" />
                      Listas de Precios de Venta Oficiales
                    </h3>
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-mono font-semibold text-slate-500">
                        Moneda: <strong className="text-slate-800">{currencies.sale === 'MN' ? 'MXN (Pesos)' : currencies.sale === 'US' ? 'USD (Dólares)' : 'EUR (Euros)'}</strong>
                      </span>
                      {currencies.sale !== 'MN' && (
                        <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                          T.C. ${currencies.sale === 'US' ? exchangeRates.usdToMxn.toFixed(2) : exchangeRates.eurToMxn.toFixed(2)} MXN
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 text-xs">
                    {['a', 'b', 'c', 'd', 'e', 'f'].map((listLetter) => {
                      const rawPrice = (masterArticle.prices as any)[listLetter] || 0;
                      const pConv = convertToMxn(rawPrice, currencies.sale, exchangeRates);
                      return (
                        <div key={listLetter} className="p-2.5 bg-slate-50 rounded-xl border border-slate-200 text-center">
                          <div className="flex items-center justify-between text-[10px] font-bold text-slate-400 uppercase">
                            <span>Lista {listLetter.toUpperCase()}</span>
                            {pConv.isConverted && (
                              <span className="text-[9px] font-mono text-blue-600 bg-blue-50 px-1 rounded">{pConv.label}</span>
                            )}
                          </div>
                          <p className="font-mono font-black text-slate-900 mt-0.5 text-sm">
                            ${pConv.amountMxn.toLocaleString('es-MX', { minimumFractionDigits: 2 })} <span className="text-[10px] font-normal text-slate-500">MXN</span>
                          </p>
                          {pConv.isConverted && rawPrice > 0 && (
                            <p className="text-[10px] font-mono text-slate-500 mt-0.5">
                              ${rawPrice.toLocaleString('es-MX', { minimumFractionDigits: 2 })} {pConv.label}
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* ============================================================ */}
              {/* 2. NOTAS TÉCNICAS & ESPECIFICACIONES FÍSICAS (ENSEGUIDA)      */}
              {/* ============================================================ */}
              <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-2xs space-y-4">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <div className="flex items-center gap-2">
                    <FileText size={17} className="text-amber-500" />
                    <h3 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                      Notas Técnicas & Especificaciones Físicas
                    </h3>
                  </div>

                  <div className="flex items-center gap-2">
                    {isLoadingMetadata && (
                      <Loader2 size={13} className="animate-spin text-slate-400" />
                    )}
                    {!isVentas ? (
                      <button
                        type="button"
                        onClick={() => setShowEditMetadataModal(true)}
                        className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-xs transition-all active:scale-95"
                        title="Editar notas, medidas o vincular versión nueva"
                      >
                        <Edit3 size={13} />
                        <span>Editar Detalles</span>
                      </button>
                    ) : (
                      <span className="text-[11px] font-semibold text-slate-500 bg-slate-100 px-2.5 py-1 rounded-lg border border-slate-200">
                        Solo Lectura (Ventas)
                      </span>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* Notas */}
                  <div className="p-4 bg-amber-50/50 rounded-xl border border-amber-200/80 space-y-1.5">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-amber-800">
                      <FileText size={14} className="text-amber-600" />
                      <span>Notas de Inspección / Almacén:</span>
                    </div>
                    {metadata?.notes ? (
                      <p className="text-sm font-semibold text-slate-800 leading-relaxed whitespace-pre-wrap">
                        {metadata.notes}
                      </p>
                    ) : (
                      <p className="text-xs text-slate-500 italic">
                        Sin notas registradas (ej. "revisar la cuerda", "verificar rosca fina").
                      </p>
                    )}
                  </div>

                  {/* Medidas y Dimensiones */}
                  <div className="p-4 bg-emerald-50/50 rounded-xl border border-emerald-200/80 space-y-1.5">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-800">
                      <Ruler size={14} className="text-emerald-600" />
                      <span>Medidas & Dimensiones:</span>
                    </div>
                    {metadata?.dimensions ? (
                      <p className="text-sm font-black text-emerald-700 font-mono">
                        {metadata.dimensions}
                      </p>
                    ) : (
                      <p className="text-xs text-slate-500 italic">
                        Sin medidas registradas (ej. "3/4 pulg x 2 pulg", "diámetro 12mm").
                      </p>
                    )}
                  </div>
                </div>

                {/* Sustituto / Versión Nueva si está configurado */}
                {metadata?.substitute_article_id && (
                  <div className="p-3.5 bg-blue-50/60 rounded-xl border border-blue-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <Link2 size={15} className="text-blue-600 shrink-0" />
                      <span className="text-xs font-bold text-blue-900">
                        Artículo Sustituto / Versión Equivalente:
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          const openArticle360 = useStore.getState().openArticle360;
                          openArticle360(metadata.substitute_article_id!);
                        }}
                        className="px-2.5 py-0.5 bg-blue-600 hover:bg-blue-700 text-white font-mono font-bold text-xs rounded-lg flex items-center gap-1 cursor-pointer transition-colors"
                        title="Ver ficha 360° del artículo sustituto"
                      >
                        <span>{metadata.substitute_article_id}</span>
                        <ArrowRight size={11} />
                      </button>
                    </div>
                    {metadata.substitute_notes && (
                      <span className="text-xs text-blue-700 italic">
                        "{metadata.substitute_notes}"
                      </span>
                    )}
                  </div>
                )}
              </div>

              {/* ============================================================ */}
              {/* 3. EXISTENCIAS EN SUCURSALES & MÉTRICAS (DESPUÉS)            */}
              {/* ============================================================ */}
              {/* Distribución de Existencias Multi-Sucursal */}
              <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-2xs">
                <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wider mb-3 flex items-center gap-1.5">
                  <Building2 size={15} className="text-blue-600" />
                  Distribución de Existencias Multi-Sucursal
                </h3>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 text-center">
                    <span className="text-[10px] font-bold text-slate-500 uppercase">Bodega Celaya</span>
                    <p className="text-lg font-black text-slate-800 mt-0.5">{stockCelaya}</p>
                  </div>
                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 text-center">
                    <span className="text-[10px] font-bold text-slate-500 uppercase">Bodega León</span>
                    <p className="text-lg font-black text-slate-800 mt-0.5">{stockLeon}</p>
                  </div>
                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 text-center">
                    <span className="text-[10px] font-bold text-slate-500 uppercase">Bodega Querétaro</span>
                    <p className="text-lg font-black text-slate-800 mt-0.5">{stockQro}</p>
                  </div>
                  <div className="p-3 bg-indigo-50/60 rounded-xl border border-indigo-200 text-center">
                    <span className="text-[10px] font-bold text-indigo-700 uppercase">En Racks 2D</span>
                    <p className="text-lg font-black text-indigo-900 mt-0.5">{totalInPhysicalRacks}</p>
                  </div>
                </div>
              </div>

              {/* Tarjetas de Métricas Principales */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                
                {/* Stock en Sistema vs Físico (Clic para abrir apartado de conteo físico) */}
                <div 
                  onClick={() => setActiveTab('PHYSICAL_COUNT')}
                  className="bg-slate-50 hover:bg-emerald-50/60 border border-slate-200 hover:border-emerald-500 rounded-2xl p-4 cursor-pointer transition-all hover:shadow-md group relative"
                  title="Clic para registrar conteo físico / miniauditoría sin alterar teórico"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-slate-500 group-hover:text-emerald-700 uppercase tracking-wider block">
                      Stock Total Existente
                    </span>
                    <span className="text-[9px] bg-emerald-100 group-hover:bg-emerald-600 text-emerald-800 group-hover:text-white px-2 py-0.5 rounded-full font-bold transition-colors">
                      Contar Físico ➔
                    </span>
                  </div>
                  <div className="flex items-baseline gap-2 mt-1">
                    <span className="text-2xl font-black text-slate-900 group-hover:text-emerald-950">{stockTotal.toLocaleString()}</span>
                    <span className="text-xs text-slate-500">pzas teóricas</span>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-slate-500 mt-1">
                    <span>En racks: <strong className="text-slate-800">{totalInPhysicalRacks}</strong> pzas</span>
                    {metadata?.physical_audit && (
                      <span className={`font-mono font-bold ${
                        metadata.physical_audit.difference === 0 ? 'text-emerald-600' :
                        metadata.physical_audit.difference > 0 ? 'text-blue-600' : 'text-rose-600'
                      }`}>
                        Físico: {metadata.physical_audit.lastCountedQuantity} ({metadata.physical_audit.difference >= 0 ? `+${metadata.physical_audit.difference}` : metadata.physical_audit.difference})
                      </span>
                    )}
                  </div>
                </div>

                {/* Estatus de Reorden */}
                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4">
                  <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">Punto de Reorden</span>
                  <div className="flex items-baseline gap-2 mt-1">
                    <span className={`text-2xl font-black ${
                      stockTotal <= (record?.reorderPoint || 0) && (record?.reorderPoint || 0) > 0
                        ? 'text-rose-600'
                        : 'text-slate-900'
                    }`}>
                      {record?.reorderPoint || 0}
                    </span>
                    <span className="text-xs text-slate-500">mín. sugerido</span>
                  </div>
                  <span className="text-[11px] text-slate-500 mt-1 block">
                    Stock seguridad: <strong className="text-slate-800">{record?.safetyStock || 0}</strong> pzas
                  </span>
                </div>

                {/* Costo y Valor (Solo Almacén y Administrador, Oculto para Ventas) */}
                {!isVentas && (
                  <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">Costo Unitario</span>
                      {costConversion.isConverted && (
                        <span className="px-1.5 py-0.5 rounded text-[9px] font-mono font-bold bg-blue-100 text-blue-700">
                          {costConversion.label} → MXN
                        </span>
                      )}
                    </div>
                    <div className="flex items-baseline gap-2 mt-1">
                      <span className={`text-2xl font-black ${unitCost <= 0 ? 'text-rose-600' : costConversion.isConverted ? 'text-emerald-700' : 'text-slate-900'}`}>
                        ${unitCost.toLocaleString('es-MX', { minimumFractionDigits: 2 })}
                      </span>
                      <span className="text-xs font-bold text-slate-500">MXN</span>
                    </div>
                    {costConversion.isConverted && (
                      <span className="text-[11px] font-mono font-semibold text-slate-600 mt-0.5 block">
                        Base: ${costConversion.originalAmount.toLocaleString('es-MX', { minimumFractionDigits: 2 })} {costConversion.label} • T.C. ${costConversion.rate.toFixed(2)}
                      </span>
                    )}
                    <span className="text-[11px] text-slate-500 mt-1 block">
                      Valor total: <strong className="text-slate-800">${(stockTotal * unitCost).toLocaleString('es-MX', { minimumFractionDigits: 2 })} MXN</strong>
                    </span>
                  </div>
                )}

                {/* Proveedor y Lead Time */}
                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4">
                  <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">Tiempo Entrega (Lead Time)</span>
                  <div className="flex items-baseline gap-2 mt-1">
                    <span className="text-2xl font-black text-blue-700">
                      {providerClause?.leadTimeDays || record?.leadTimeDays || 7}d
                    </span>
                    <span className="text-xs text-slate-500">promedio</span>
                  </div>
                  <span className="text-[11px] text-slate-500 mt-1 block truncate" title={providerClause?.name}>
                    Prov: <strong className="text-slate-800">{providerClause?.name || providerId}</strong>
                  </span>
                </div>

              </div>

              {/* Resumen de Requisiciones Abiertas */}
              {skuRequisitions.length > 0 && (
                <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-2xs">
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                      <FileSpreadsheet size={15} className="text-indigo-600" />
                      Órdenes de Compra y Requisiciones del ERP ({skuRequisitions.length})
                    </h3>
                    <button
                      type="button"
                      onClick={() => setActiveTab('REQUISITIONS')}
                      className="text-xs font-bold text-indigo-600 hover:underline flex items-center gap-1 cursor-pointer"
                    >
                      Ver detalle completo <ArrowRight size={13} />
                    </button>
                  </div>
                  <div className="divide-y divide-slate-100">
                    {skuRequisitions.slice(0, 3).map((req) => (
                      <div key={req.id} className="py-2.5 flex items-center justify-between text-xs">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold text-slate-800">Folio {req.folio} ({req.serie})</span>
                          <span className="text-slate-400">•</span>
                          <span className="text-slate-500 font-mono">{req.date}</span>
                          {req.erpStatus && (
                            <span className="px-1.5 py-0.2 rounded text-[10px] font-bold bg-slate-100 text-slate-700">
                              {req.erpStatus}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-3">
                          <span className="text-slate-600">
                            Autorizadas: <strong className="text-slate-800">{req.authorizedQty}</strong>
                          </span>
                          <span className="text-slate-600">
                            Surtidas: <strong className="text-emerald-700">{req.receivedQty || 0}</strong>
                          </span>
                          {req.backorderQty > 0 && (
                            <span className="text-rose-600 font-bold">
                              Backorder: {req.backorderQty}
                            </span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* ============================================================ */}
              {/* 4. EVIDENCIA FOTOGRÁFICA Y GALERÍA (HASTA EL FINAL)          */}
              {/* ============================================================ */}
              <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-2xs">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                    <Images size={15} className="text-purple-600" />
                    Evidencia Fotográfica de la Pieza ({articleImages.length} / 5)
                  </h3>
                  <div className="flex items-center gap-2">
                    {articleImages.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setGalleryIndex(0);
                          setShowGalleryModal(true);
                        }}
                        className="text-xs font-bold text-blue-600 hover:underline flex items-center gap-1 cursor-pointer"
                      >
                        <Eye size={13} />
                        <span>Ver Galería Completa</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setPhotoModalTab('CAMERA');
                        setShowPhotoModal(true);
                      }}
                      className="text-xs font-bold text-purple-600 hover:underline flex items-center gap-1 cursor-pointer ml-1"
                    >
                      <Camera size={13} />
                      <span>{articleImages.length > 0 ? 'Tomar Más Fotos' : 'Tomar Primera Foto'}</span>
                    </button>
                  </div>
                </div>

                {articleImages.length > 0 ? (
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                    {articleImages.map((img, idx) => (
                      <div
                        key={img.id || idx}
                        onClick={() => {
                          setGalleryIndex(idx);
                          setShowGalleryModal(true);
                        }}
                        className="group relative aspect-square bg-slate-900 rounded-xl overflow-hidden border border-slate-200 hover:border-purple-500 shadow-sm cursor-pointer transition-all hover:scale-102 flex flex-col justify-between"
                      >
                        <img
                          src={img.url}
                          alt={`Foto ${idx + 1}`}
                          className="w-full h-full object-cover group-hover:scale-110 transition-transform duration-300"
                        />
                        <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                          <Eye size={20} className="text-white drop-shadow" />
                        </div>
                        <div className="absolute top-1.5 left-1.5 z-10">
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-black/70 text-white backdrop-blur-sm">
                            #{idx + 1}
                          </span>
                        </div>
                        {img.hasBgRemoved && (
                          <div className="absolute top-1.5 right-1.5 z-10">
                            <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-purple-600 text-white flex items-center gap-0.5 shadow">
                              <Sparkles size={8} /> Sin fondo
                            </span>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="bg-slate-50 border border-dashed border-slate-300 rounded-xl p-4 flex flex-col sm:flex-row items-center justify-between gap-3 text-center sm:text-left">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl bg-purple-100 text-purple-700 flex items-center justify-center shrink-0">
                        <Camera size={20} />
                      </div>
                      <div>
                        <p className="text-xs font-bold text-slate-800">No hay fotos registradas para este artículo</p>
                        <p className="text-[11px] text-slate-500">Toma una foto de la pieza física para mostrarla en el encabezado y en el catálogo.</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setPhotoModalTab('CAMERA');
                        setShowPhotoModal(true);
                      }}
                      className="px-3.5 py-1.5 bg-purple-600 hover:bg-purple-700 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-xs active:scale-95"
                    >
                      <Camera size={13} />
                      <span>Tomar Foto</span>
                    </button>
                  </div>
                )}
              </div>

            </div>
          )}

          {/* ================= PESTAÑA 2: UBICACIÓN FÍSICA CAD ================= */}
          {activeTab === 'CAD' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-slate-800">
                    Posición Físicamente Localizada en los Planos de Bodega
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Racks, celdas y niveles 2D donde este artículo tiene piezas inventariadas.
                  </p>
                </div>
              </div>

              {physicalLocations.length === 0 ? (
                <div className="p-8 text-center bg-slate-50 border-2 border-dashed border-slate-300 rounded-3xl">
                  <MapPin size={36} className="mx-auto text-amber-500 mb-2" />
                  <h4 className="text-sm font-bold text-slate-800">Este artículo no tiene ubicación asignada en ningún Rack</h4>
                  <p className="text-xs text-slate-500 max-w-md mx-auto mt-1">
                    El producto existe en catálogo o tiene stock teórico, pero aún no se le ha asignado una celda física en el plano CAD.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {physicalLocations.map((loc, idx) => (
                    <div 
                      key={`${loc.rackId}-${loc.row}-${loc.col}-${idx}`}
                      className="bg-white border border-slate-200 rounded-2xl p-5 shadow-2xs hover:border-indigo-400 transition-all space-y-3"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <span className="text-[10px] font-bold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded-md border border-indigo-200">
                            {loc.branchName} • {loc.roomName}
                          </span>
                          <h4 className="text-base font-black text-slate-900 mt-1 flex items-center gap-1.5">
                            <Boxes size={18} className="text-indigo-600" />
                            {loc.rackName} — Fila {loc.row + 1}, Columna {loc.col + 1}
                          </h4>
                          {loc.areaName && (
                            <span className="text-xs text-slate-500">Área: {loc.areaName}</span>
                          )}
                        </div>
                        <div className="text-right">
                          <span className="text-2xl font-black text-indigo-900 font-mono">{loc.quantity}</span>
                          <span className="text-xs text-slate-500 block">pzas en celda</span>
                        </div>
                      </div>

                      <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs">
                        <span className="font-mono text-slate-500 text-[11px] bg-slate-100 px-2 py-1 rounded-md">
                          {loc.cellBarcode}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleJumpToCAD(loc)}
                          className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-bold flex items-center gap-1.5 shadow-2xs transition-all cursor-pointer"
                        >
                          <ExternalLink size={12} />
                          <span>Ver en Plano 2D</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ================= PESTAÑA 3: INGENIERÍA ABC & REORDEN ================= */}
          {activeTab === 'ENGINEERING' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                
                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4">
                  <span className="text-xs font-bold text-slate-500 uppercase">Clasificación ABC</span>
                  <div className="flex items-center gap-2 mt-2">
                    <span className={`text-3xl font-black ${
                      record?.abcCategory === 'A' ? 'text-emerald-600' :
                      record?.abcCategory === 'B' ? 'text-blue-600' : 'text-amber-600'
                    }`}>
                      Clase {record?.abcCategory || 'C'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1">
                    {record?.abcCategory === 'A' ? 'Alta rotación y valor económico (Pareto 80%).' :
                     record?.abcCategory === 'B' ? 'Rotación y valor medio (Pareto 15%).' : 'Baja rotación o consumible (Pareto 5%).'}
                  </p>
                </div>

                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4">
                  <span className="text-xs font-bold text-slate-500 uppercase">Demanda Diaria Promedio</span>
                  <div className="flex items-baseline gap-1 mt-2">
                    <span className="text-3xl font-black text-slate-900">{record?.avgDailyDemand || 0}</span>
                    <span className="text-xs text-slate-500">pzas/día</span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1">
                    Ventas anuales (Fact.): <strong className="text-slate-800">{record?.salesExits ?? record?.annualSalesUnits ?? record?.exits ?? 0}</strong> pzas
                    {(record?.transferExits || 0) > 0 && (
                      <span className="ml-2 text-indigo-600 font-semibold">
                        | Traspasos: {record?.transferExits} pzas
                      </span>
                    )}
                  </p>
                </div>

                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4">
                  <span className="text-xs font-bold text-slate-500 uppercase">Días de Inventario</span>
                  <div className="flex items-baseline gap-1 mt-2">
                    <span className="text-3xl font-black text-blue-700">{record?.daysOfInventory || 0}</span>
                    <span className="text-xs text-slate-500">días de cobertura</span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1">
                    Rotación anual: <strong className="text-slate-800">{record?.rotation || 0}</strong> vueltas/año
                  </p>
                </div>

              </div>

              {/* Parámetros de Stock Min / Max / ROP */}
              <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-2xs">
                <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider mb-4">
                  Parámetros de Reabastecimiento Calibrados
                </h4>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 text-center">
                    <span className="text-slate-500 text-[10px] uppercase font-bold">Stock de Seguridad</span>
                    <p className="text-xl font-black text-slate-800 mt-1">{record?.safetyStock || 0}</p>
                  </div>
                  <div className="p-3 bg-amber-50 rounded-xl border border-amber-200 text-center">
                    <span className="text-amber-800 text-[10px] uppercase font-bold">Punto de Reorden (ROP)</span>
                    <p className="text-xl font-black text-amber-900 mt-1">{record?.reorderPoint || 0}</p>
                  </div>
                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 text-center">
                    <span className="text-slate-500 text-[10px] uppercase font-bold">Stock Mínimo</span>
                    <p className="text-xl font-black text-slate-800 mt-1">{record?.minStock || 0}</p>
                  </div>
                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 text-center">
                    <span className="text-slate-500 text-[10px] uppercase font-bold">Stock Máximo</span>
                    <p className="text-xl font-black text-slate-800 mt-1">{record?.maxStock || 0}</p>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ================= PESTAÑA 4: REQUISICIONES & BACKORDERS ================= */}
          {activeTab === 'REQUISITIONS' && (
            <div className="space-y-4">
              <div>
                <h3 className="text-sm font-bold text-slate-800">
                  Historial de Requisiciones de Compra del ERP ({skuRequisitions.length})
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Órdenes generadas en Celaya / sucursales, piezas solicitadas, arribos en Kardex y backorders pendientes.
                </p>
              </div>

              {skuRequisitions.length === 0 ? (
                <div className="p-8 text-center bg-slate-50 border-2 border-dashed border-slate-200 rounded-3xl">
                  <FileSpreadsheet size={36} className="mx-auto text-slate-300 mb-2" />
                  <p className="text-xs text-slate-500 font-semibold">No se encontraron requisiciones de compra para este SKU en el archivo cargado.</p>
                </div>
              ) : (
                <div className="border border-slate-200 rounded-2xl overflow-hidden bg-white shadow-2xs">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="bg-slate-50 text-slate-500 font-bold border-b border-slate-200 text-[11px]">
                          <th className="py-2.5 px-3">Folio & Serie</th>
                          <th className="py-2.5 px-3">Fecha Pedido</th>
                          <th className="py-2.5 px-3">Estatus ERP</th>
                          <th className="py-2.5 px-3 text-right">Autorizada</th>
                          <th className="py-2.5 px-3 text-right">Recibida Kardex</th>
                          <th className="py-2.5 px-3 text-right">Backorder</th>
                          <th className="py-2.5 px-3 text-center">Fill Rate</th>
                          <th className="py-2.5 px-3 text-center">Fecha Arribo</th>
                          <th className="py-2.5 px-3 text-center">Lead Time</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {skuRequisitions.map((req) => (
                          <tr key={req.id} className="hover:bg-slate-50">
                            <td className="py-2 px-3 font-mono font-bold text-slate-800">
                              {req.folio} ({req.serie})
                            </td>
                            <td className="py-2 px-3 font-mono text-slate-600">
                              {req.date}
                            </td>
                            <td className="py-2 px-3">
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                req.deliveryStatus === 'CANCELLED' 
                                  ? 'bg-slate-200 text-slate-700' 
                                  : req.erpStatus === 'Pedida'
                                    ? 'bg-blue-100 text-blue-800'
                                    : 'bg-indigo-100 text-indigo-800'
                              }`}>
                                {req.erpStatus || (req.deliveryStatus === 'CANCELLED' ? 'Cancelada' : 'Revisada')}
                              </span>
                            </td>
                            <td className="py-2 px-3 text-right font-bold text-slate-900">
                              {req.authorizedQty}
                            </td>
                            <td className="py-2 px-3 text-right font-bold text-emerald-700">
                              {req.receivedQty || 0}
                            </td>
                            <td className={`py-2 px-3 text-right font-bold ${
                              req.backorderQty > 0 ? 'text-rose-600' : 'text-slate-400'
                            }`}>
                              {req.backorderQty}
                            </td>
                            <td className="py-2 px-3 text-center font-bold">
                              <span className={`px-2 py-0.5 rounded-full text-[10px] ${
                                (req.fillRatePercent || 0) === 100 
                                  ? 'bg-emerald-100 text-emerald-800' 
                                  : (req.fillRatePercent || 0) > 0 
                                    ? 'bg-amber-100 text-amber-800' 
                                    : 'bg-rose-100 text-rose-800'
                              }`}>
                                {req.fillRatePercent || 0}%
                              </span>
                            </td>
                            <td className="py-2 px-3 text-center font-mono text-[10px]">
                              {req.kardexEntryDate || 'Pendiente'}
                            </td>
                            <td className="py-2 px-3 text-center font-bold text-blue-700">
                              {req.leadTimeDays !== undefined ? `${req.leadTimeDays}d` : '-'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ================= PESTAÑA 5: KARDEX & MOVIMIENTOS INTERNOS ================= */}
          {activeTab === 'MOVEMENTS' && (
            <div className="space-y-6">
              
              {/* Movimientos Internos de Almacén (Taller / Fabricación) */}
              <div>
                <h3 className="text-sm font-bold text-slate-800 flex items-center gap-1.5 mb-2">
                  <Wrench size={16} className="text-purple-600" />
                  Movimientos Internos a Taller / Fabricación ({skuInternalMovements.length})
                </h3>
                {skuInternalMovements.length === 0 ? (
                  <p className="text-xs text-slate-400 italic bg-slate-50 p-3 rounded-xl border border-slate-200">
                    No se registran salidas directas a taller ni fabricación para esta clave en el archivo de movimientos internos.
                  </p>
                ) : (
                  <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-[11px] text-slate-500 font-bold border-b border-slate-200">
                        <tr>
                          <th className="py-2 px-3">Referencia</th>
                          <th className="py-2 px-3">Documento</th>
                          <th className="py-2 px-3">Fecha</th>
                          <th className="py-2 px-2 text-right">Cantidad</th>
                          <th className="py-2 px-3">Destino</th>
                          <th className="py-2 px-3">Conciliación Kardex</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {skuInternalMovements.map(m => (
                          <tr key={m.id}>
                            <td className="py-1.5 px-3 font-mono font-bold text-slate-800">{m.referencia}</td>
                            <td className="py-1.5 px-3 text-purple-700 font-medium">{m.documento}</td>
                            <td className="py-1.5 px-3 font-mono text-slate-600">{m.fecha}</td>
                            <td className="py-1.5 px-2 text-right font-bold text-slate-900">{m.cantidad}</td>
                            <td className="py-1.5 px-3 text-slate-600">{m.destino || '-'}</td>
                            <td className="py-1.5 px-3">
                              {m.reconciliationStatus === 'MATCHED_IN_KARDEX' ? (
                                <span className="bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full text-[10px] font-bold">
                                  Empatado en Kardex
                                </span>
                              ) : (
                                <span className="bg-amber-100 text-amber-800 px-2 py-0.5 rounded-full text-[10px] font-bold">
                                  Salida Exclusiva Taller
                                </span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Bitácora de Kardex Transaccional */}
              <div>
                <h3 className="text-sm font-bold text-slate-800 flex items-center gap-1.5 mb-2">
                  <History size={16} className="text-blue-600" />
                  Historial de Transacciones en Kardex ({kardexMovements.length})
                </h3>
                {isLoadingKardex ? (
                  <p className="text-xs text-slate-500">Cargando movimientos de Kardex...</p>
                ) : kardexMovements.length === 0 ? (
                  <p className="text-xs text-slate-400 italic bg-slate-50 p-3 rounded-xl border border-slate-200">
                    Sin historial registrado en el Kardex multianual.
                  </p>
                ) : (
                  <div className="border border-slate-200 rounded-xl overflow-hidden bg-white max-h-60 overflow-y-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-[11px] text-slate-500 font-bold border-b border-slate-200 sticky top-0">
                        <tr>
                          <th className="py-2 px-3">Fecha</th>
                          <th className="py-2 px-3">Origen</th>
                          <th className="py-2 px-3">Destino</th>
                          <th className="py-2 px-2 text-right">Entrada</th>
                          <th className="py-2 px-2 text-right">Salida</th>
                          <th className="py-2 px-2 text-right">Saldo Real</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-[11px]">
                        {kardexMovements.slice(-20).reverse().map((m, idx) => (
                          <tr key={idx} className="hover:bg-slate-50">
                            <td className="py-1.5 px-3 font-mono text-slate-600">{m.f || m.d}</td>
                            <td className="py-1.5 px-3 text-slate-600">{m.orig || '-'}</td>
                            <td className="py-1.5 px-3 text-slate-600">{m.dest || '-'}</td>
                            <td className={`py-1.5 px-2 text-right font-bold ${m.e > 0 ? 'text-emerald-700' : 'text-slate-400'}`}>
                              {m.e > 0 ? `+${m.e}` : '-'}
                            </td>
                            <td className={`py-1.5 px-2 text-right font-bold ${m.s > 0 ? 'text-rose-700' : 'text-slate-400'}`}>
                              {m.s > 0 ? `-${m.s}` : '-'}
                            </td>
                            <td className="py-1.5 px-2 text-right font-mono font-bold text-slate-900">
                              {m.real ?? m.sys ?? '-'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

            </div>
          )}

          {/* ================= PESTAÑA: CONTEO FÍSICO & AUDITORÍA EN SITIO ================= */}
          {activeTab === 'PHYSICAL_COUNT' && (
            <div className="space-y-6 animate-in fade-in duration-150">
              
              {/* Banner Informativo y Garantía de Inalterabilidad */}
              <div className="bg-gradient-to-r from-emerald-950 via-slate-900 to-slate-900 text-white p-5 rounded-2xl border border-emerald-500/30 shadow-lg flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-400/30 flex items-center justify-center text-emerald-400 shrink-0">
                    <Scale size={22} />
                  </div>
                  <div>
                    <h3 className="text-sm font-black text-white flex items-center gap-2">
                      <span>Auditoría y Conteo Físico en Sitio</span>
                      <span className="text-[10px] font-mono bg-emerald-500/20 text-emerald-300 px-2 py-0.5 rounded-full border border-emerald-500/30">
                        {cleanSku}
                      </span>
                    </h3>
                    <p className="text-xs text-slate-300 mt-1 leading-relaxed max-w-2xl">
                      Registra la existencia física observada directamente en bodega para comparar con el sistema. 
                      <strong className="text-emerald-300"> Este conteo no altera el stock teórico del ERP</strong>, sirviendo como registro de control para detectar faltantes o sobrantes.
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleForceCloudSync}
                  disabled={isSyncingCloud}
                  className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl text-xs font-bold flex items-center gap-1.5 border border-slate-700 cursor-pointer shrink-0 transition-all active:scale-95 disabled:opacity-50"
                  title="Sincronizar conteos con la nube para que otros dispositivos vean la auditoría"
                >
                  <RefreshCw size={13} className={isSyncingCloud ? 'animate-spin text-emerald-400' : 'text-emerald-400'} />
                  <span>{isSyncingCloud ? 'Sincronizando...' : 'Sincronizar Nube'}</span>
                </button>
              </div>

              {auditSuccessMessage && (
                <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 px-4 py-3 rounded-2xl text-xs font-bold flex items-center gap-2 animate-in fade-in">
                  <CheckCircle2 size={16} className="text-emerald-600 shrink-0" />
                  <span>{auditSuccessMessage}</span>
                </div>
              )}

              {/* 3 Tarjetas de Comparativa: Teórico vs Físico vs Diferencia */}
              {(() => {
                const currentPhysical = physicalCountInput === '' ? 0 : Number(physicalCountInput);
                const diff = currentPhysical - stockTotal;
                const isZero = diff === 0;
                const isSurplus = diff > 0;

                return (
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    
                    {/* Tarjeta 1: Stock Teórico del Sistema (ERP) */}
                    <div className="bg-slate-50 border border-slate-200 rounded-2xl p-5 flex flex-col justify-between shadow-2xs">
                      <div>
                        <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
                          Stock Teórico (ERP)
                        </span>
                        <div className="flex items-baseline gap-2 mt-1">
                          <span className="text-3xl font-black text-slate-900 font-mono">
                            {stockTotal.toLocaleString()}
                          </span>
                          <span className="text-xs font-bold text-slate-500">pzas en sistema</span>
                        </div>
                        <p className="text-[11px] text-slate-500 mt-2">
                          Existencia registrada en el sistema ERP. Este valor permanece 100% inalterable durante el conteo físico.
                        </p>
                      </div>

                      <div className="mt-4 pt-3 border-t border-slate-200/80 text-[11px] text-slate-600 flex items-center justify-between">
                        <span>En Racks CAD:</span>
                        <strong className="font-mono text-slate-800">{totalInPhysicalRacks} pzas</strong>
                      </div>
                    </div>

                    {/* Tarjeta 2: Conteo Físico Real */}
                    <div className="bg-blue-50/60 border border-blue-200 rounded-2xl p-5 flex flex-col justify-between shadow-2xs">
                      <div>
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-bold text-blue-700 uppercase tracking-wider block">
                            Conteo Físico Real
                          </span>
                          {metadata?.physical_audit?.lastCountedAt && (
                            <span className="text-[10px] text-blue-600 font-mono">
                              Último: {new Date(metadata.physical_audit.lastCountedAt).toLocaleDateString()}
                            </span>
                          )}
                        </div>
                        <div className="flex items-baseline gap-2 mt-1">
                          <span className="text-3xl font-black text-blue-900 font-mono">
                            {currentPhysical.toLocaleString()}
                          </span>
                          <span className="text-xs font-bold text-blue-700">pzas contadas</span>
                        </div>
                        <p className="text-[11px] text-blue-700/80 mt-2">
                          {metadata?.physical_audit 
                            ? `Auditado por: ${metadata.physical_audit.countedBy || 'Operador'}` 
                            : 'Aún no se ha guardado una auditoría previa para este SKU.'}
                        </p>
                      </div>

                      <div className="mt-4 pt-3 border-t border-blue-200/80 text-[11px] text-blue-800 flex items-center justify-between">
                        <span>Estado:</span>
                        <strong className="font-bold">
                          {physicalCountInput === '' ? 'Sin capturar' : 'Capturado en sitio'}
                        </strong>
                      </div>
                    </div>

                    {/* Tarjeta 3: Discrepancia Calculada (Diferencia = Físico - Teórico) */}
                    <div className={`border rounded-2xl p-5 flex flex-col justify-between shadow-2xs ${
                      isZero 
                        ? 'bg-emerald-50/80 border-emerald-300' 
                        : isSurplus 
                        ? 'bg-blue-50/80 border-blue-300' 
                        : 'bg-rose-50/80 border-rose-300'
                    }`}>
                      <div>
                        <span className={`text-[11px] font-bold uppercase tracking-wider block ${
                          isZero ? 'text-emerald-700' : isSurplus ? 'text-blue-700' : 'text-rose-700'
                        }`}>
                          Diferencia (Físico - Teórico)
                        </span>

                        <div className="flex items-baseline gap-2 mt-1">
                          <span className={`text-3xl font-black font-mono ${
                            isZero ? 'text-emerald-900' : isSurplus ? 'text-blue-900' : 'text-rose-900'
                          }`}>
                            {diff > 0 ? `+${diff}` : diff}
                          </span>
                          <span className="text-xs font-bold text-slate-600">pzas de diferencia</span>
                        </div>

                        <div className="mt-2.5">
                          {isZero ? (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold bg-emerald-600 text-white shadow-xs">
                              <CheckCircle2 size={13} /> CUADRADO PERFECTO (0)
                            </span>
                          ) : isSurplus ? (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold bg-blue-600 text-white shadow-xs">
                              <Plus size={13} /> SOBRANTE FÍSICO (+{diff})
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold bg-rose-600 text-white shadow-xs">
                              <AlertCircle size={13} /> FALTANTE FÍSICO ({diff})
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="mt-4 pt-3 border-t border-slate-200/80 text-[11px] text-slate-600">
                        {isZero ? (
                          <span>La bodega coincide 100% con los registros del sistema.</span>
                        ) : isSurplus ? (
                          <span className="text-blue-800 font-medium">Hay {diff} piezas más físicamente de las que indica el ERP.</span>
                        ) : (
                          <span className="text-rose-800 font-medium">Faltan {Math.abs(diff)} piezas físicas con respecto al sistema.</span>
                        )}
                      </div>
                    </div>

                  </div>
                );
              })()}

              {/* Panel de Captura Táctil del Conteo */}
              <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 shadow-sm space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
                  <div>
                    <h4 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                      <ClipboardCheck size={18} className="text-emerald-600" />
                      Capturar Conteo Físico Real de la Pieza
                    </h4>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Ingresa el número total de piezas contadas físicamente en los racks o gavetas.
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setPhysicalCountInput(stockTotal)}
                      className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold cursor-pointer transition-colors"
                      title="Copiar existencia teórica"
                    >
                      = Teórico ({stockTotal})
                    </button>
                    <button
                      type="button"
                      onClick={() => setPhysicalCountInput(0)}
                      className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold cursor-pointer transition-colors"
                    >
                      Poner en 0
                    </button>
                  </div>
                </div>

                {/* Input Numérico Gigante y Botones Táctiles -10, -1, +1, +10 */}
                <div className="flex flex-col sm:flex-row items-center justify-center gap-3 py-2">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleAdjustPhysicalCount(-10)}
                      className="w-12 h-12 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-mono font-black text-sm flex items-center justify-center cursor-pointer transition-all active:scale-90 shadow-2xs"
                      title="Restar 10"
                    >
                      -10
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAdjustPhysicalCount(-5)}
                      className="w-12 h-12 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-mono font-black text-sm flex items-center justify-center cursor-pointer transition-all active:scale-90 shadow-2xs"
                      title="Restar 5"
                    >
                      -5
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAdjustPhysicalCount(-1)}
                      className="w-12 h-12 rounded-xl bg-rose-100 hover:bg-rose-200 text-rose-700 font-mono font-black text-lg flex items-center justify-center cursor-pointer transition-all active:scale-90 shadow-2xs"
                      title="Restar 1"
                    >
                      -1
                    </button>
                  </div>

                  <div className="w-full sm:w-48 text-center">
                    <input
                      type="number"
                      min="0"
                      value={physicalCountInput}
                      onChange={(e) => {
                        const val = e.target.value;
                        setPhysicalCountInput(val === '' ? '' : Math.max(0, parseInt(val) || 0));
                      }}
                      className="w-full text-center font-mono font-black text-3xl sm:text-4xl text-slate-900 bg-slate-50 border-2 border-emerald-500 rounded-2xl py-2 px-3 focus:outline-hidden focus:ring-4 focus:ring-emerald-500/20 shadow-inner"
                      placeholder="0"
                    />
                    <span className="text-[11px] font-bold text-slate-400 mt-1 block">
                      PIEZAS FÍSICAS EN MANO
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleAdjustPhysicalCount(1)}
                      className="w-12 h-12 rounded-xl bg-emerald-100 hover:bg-emerald-200 text-emerald-800 font-mono font-black text-lg flex items-center justify-center cursor-pointer transition-all active:scale-90 shadow-2xs"
                      title="Sumar 1"
                    >
                      +1
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAdjustPhysicalCount(5)}
                      className="w-12 h-12 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-mono font-black text-sm flex items-center justify-center cursor-pointer transition-all active:scale-90 shadow-2xs"
                      title="Sumar 5"
                    >
                      +5
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAdjustPhysicalCount(10)}
                      className="w-12 h-12 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-mono font-black text-sm flex items-center justify-center cursor-pointer transition-all active:scale-90 shadow-2xs"
                      title="Sumar 10"
                    >
                      +10
                    </button>
                  </div>
                </div>

                {/* Formulario de Auditor: Operador, Sucursal y Observaciones */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
                  <div>
                    <label className="text-xs font-bold text-slate-600 block mb-1">
                      Nombre del Auditor u Operador:
                    </label>
                    <input
                      type="text"
                      value={auditOperator}
                      onChange={(e) => setAuditOperator(e.target.value)}
                      placeholder="Ej. Juan Pérez / Almacén Celaya"
                      className="w-full text-xs bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-slate-800 focus:outline-hidden focus:border-emerald-500"
                    />
                  </div>

                  <div>
                    <label className="text-xs font-bold text-slate-600 block mb-1">
                      Sucursal / Bodega:
                    </label>
                    <input
                      type="text"
                      value={auditBranch}
                      onChange={(e) => setAuditBranch(e.target.value)}
                      placeholder="Ej. Celaya, León, Querétaro..."
                      className="w-full text-xs bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-slate-800 focus:outline-hidden focus:border-emerald-500"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="text-xs font-bold text-slate-600 block mb-1">
                      Observaciones o Causa de Discrepancia:
                    </label>
                    <textarea
                      rows={2}
                      value={auditNotes}
                      onChange={(e) => setAuditNotes(e.target.value)}
                      placeholder="Ej. Se encontraron 2 piezas en el nivel inferior del rack; bolsa rota; etiqueta ilegible..."
                      className="w-full text-xs bg-slate-50 border border-slate-300 rounded-xl p-3 text-slate-800 focus:outline-hidden focus:border-emerald-500 resize-none"
                    />
                  </div>
                </div>

                {/* Botón de Guardado */}
                <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={handleSavePhysicalCount}
                    disabled={isSavingAudit}
                    className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold flex items-center gap-2 shadow-lg shadow-emerald-600/30 transition-all active:scale-95 cursor-pointer disabled:opacity-50"
                  >
                    {isSavingAudit ? (
                      <>
                        <Loader2 size={16} className="animate-spin" />
                        <span>Guardando conteo...</span>
                      </>
                    ) : (
                      <>
                        <Save size={16} />
                        <span>Guardar Conteo Físico en Bitácora</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Bitácora / Historial de Conteos Físicos de este Artículo */}
              <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                    <Clock size={15} className="text-blue-600" />
                    Historial de Conteos Físicos Registrados ({metadata?.physical_audit?.history?.length || 0})
                  </h4>
                  <span className="text-[11px] text-slate-500">
                    Bitácora inmutable de auditoría
                  </span>
                </div>

                {(!metadata?.physical_audit?.history || metadata.physical_audit.history.length === 0) ? (
                  <p className="text-xs text-slate-400 italic bg-slate-50 p-4 rounded-xl border border-slate-200 text-center">
                    Aún no se han registrado auditorías previas para este artículo. Realiza el primer conteo arriba para iniciar la bitácora.
                  </p>
                ) : (
                  <div className="border border-slate-200 rounded-xl overflow-hidden">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-[11px] text-slate-500 font-bold border-b border-slate-200">
                        <tr>
                          <th className="py-2 px-3">Fecha y Hora</th>
                          <th className="py-2 px-3">Auditor</th>
                          <th className="py-2 px-3">Sucursal</th>
                          <th className="py-2 px-2 text-right">Físico</th>
                          <th className="py-2 px-2 text-right">Teórico</th>
                          <th className="py-2 px-2 text-center">Diferencia</th>
                          <th className="py-2 px-3">Observaciones</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {metadata.physical_audit.history.map((entry) => (
                          <tr key={entry.id} className="hover:bg-slate-50">
                            <td className="py-2 px-3 font-mono text-[11px] text-slate-700 whitespace-nowrap">
                              {new Date(entry.date).toLocaleString()}
                            </td>
                            <td className="py-2 px-3 font-bold text-slate-800">
                              {entry.operator}
                            </td>
                            <td className="py-2 px-3 text-slate-600">
                              {entry.branchName || '-'}
                            </td>
                            <td className="py-2 px-2 text-right font-mono font-bold text-slate-900">
                              {entry.countedQuantity}
                            </td>
                            <td className="py-2 px-2 text-right font-mono text-slate-500">
                              {entry.theoreticalQuantity}
                            </td>
                            <td className="py-2 px-2 text-center">
                              <span className={`px-2 py-0.5 rounded-md font-mono font-bold text-[10px] ${
                                entry.difference === 0 
                                  ? 'bg-emerald-100 text-emerald-800' 
                                  : entry.difference > 0 
                                  ? 'bg-blue-100 text-blue-800' 
                                  : 'bg-rose-100 text-rose-800'
                              }`}>
                                {entry.difference > 0 ? `+${entry.difference}` : entry.difference}
                              </span>
                            </td>
                            <td className="py-2 px-3 text-slate-600 text-[11px] max-w-xs truncate" title={entry.notes}>
                              {entry.notes || '-'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

            </div>
          )}

        </div>

      </div>

      {/* ============================================================ */}
      {/* MODAL: VISOR DE GALERÍA DE FOTOS (LIGHTBOX CON NAVEGACIÓN)   */}
      {/* ============================================================ */}
      {showGalleryModal && articleImages.length > 0 && (
        <div 
          className="fixed inset-0 z-[200] bg-black/90 backdrop-blur-md flex flex-col items-center justify-between p-4 sm:p-6 animate-in fade-in duration-150 select-none"
          {...galleryBackdropProps}
        >
          {/* Barra superior de la galería */}
          <div 
            className="w-full max-w-5xl flex items-center justify-between text-white z-10 shrink-0 mb-2"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center gap-2.5">
              <div className="font-mono font-black text-lg bg-slate-900/90 px-3.5 py-1.5 rounded-xl border border-white/20 shadow-lg flex items-center gap-2">
                <span>{cleanSku}</span>
                <span className="text-xs font-mono font-bold text-blue-400 bg-blue-950/80 px-2 py-0.5 rounded-lg border border-blue-800">
                  Foto {galleryIndex + 1} de {articleImages.length}
                </span>
              </div>

              {articleImages[galleryIndex]?.hasBgRemoved && (
                <span className="px-2.5 py-1 rounded-lg text-xs font-bold bg-purple-600/90 text-white flex items-center gap-1 shadow-md border border-purple-400/40">
                  <Sparkles size={12} /> Sin Fondo
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setPhotoModalTab('GALLERY');
                  setShowPhotoModal(true);
                }}
                className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 border border-slate-600 shadow-md cursor-pointer transition-all active:scale-95"
                title="Abrir gestor para tomar más fotos o editar"
              >
                <Camera size={14} />
                <span>Gestionar / Tomar Fotos</span>
              </button>

              <button
                type="button"
                onClick={() => setShowGalleryModal(false)}
                className="p-2 text-slate-300 hover:text-white hover:bg-white/10 rounded-xl transition-colors cursor-pointer"
                title="Cerrar galería"
              >
                <X size={24} />
              </button>
            </div>
          </div>

          {/* Imagen principal y flechas */}
          <div 
            className="relative flex-1 w-full max-w-5xl flex items-center justify-center min-h-0 py-2"
            onClick={e => e.stopPropagation()}
          >
            {articleImages.length > 1 && (
              <button
                type="button"
                onClick={() => setGalleryIndex(prev => (prev - 1 + articleImages.length) % articleImages.length)}
                className="absolute left-2 sm:left-4 z-20 p-3 rounded-full bg-black/60 hover:bg-black/90 text-white border border-white/20 shadow-2xl transition-all cursor-pointer active:scale-95"
                title="Foto anterior"
              >
                <ChevronLeft size={28} />
              </button>
            )}

            <div className="w-full h-full flex flex-col items-center justify-center p-2 min-h-0 relative">
              <ZoomableImageViewer
                src={articleImages[galleryIndex]?.url}
                alt={`${cleanSku} foto ${galleryIndex + 1}`}
              />
              {articleImages[galleryIndex]?.caption && (
                <p className="mt-2 text-xs text-slate-300 bg-black/70 px-3 py-1 rounded-lg max-w-md text-center shrink-0">
                  {articleImages[galleryIndex].caption}
                </p>
              )}
            </div>

            {articleImages.length > 1 && (
              <button
                type="button"
                onClick={() => setGalleryIndex(prev => (prev + 1) % articleImages.length)}
                className="absolute right-2 sm:right-4 z-20 p-3 rounded-full bg-black/60 hover:bg-black/90 text-white border border-white/20 shadow-2xl transition-all cursor-pointer active:scale-95"
                title="Siguiente foto"
              >
                <ChevronRight size={28} />
              </button>
            )}
          </div>

          {/* Tira inferior de miniaturas */}
          <div 
            className="w-full max-w-3xl flex items-center justify-center gap-2.5 p-2 bg-slate-900/80 backdrop-blur-md rounded-2xl border border-white/10 shrink-0 mt-2 overflow-x-auto"
            onClick={e => e.stopPropagation()}
          >
            {articleImages.map((img, idx) => (
              <button
                key={img.id || idx}
                type="button"
                onClick={() => setGalleryIndex(idx)}
                className={`w-14 h-14 rounded-xl overflow-hidden border-2 transition-all cursor-pointer shrink-0 relative ${
                  galleryIndex === idx
                    ? 'border-blue-500 scale-105 ring-2 ring-blue-400 shadow-lg'
                    : 'border-slate-700 opacity-60 hover:opacity-100 hover:border-slate-500'
                }`}
              >
                <img src={img.url} alt={`miniatura ${idx + 1}`} className="w-full h-full object-cover" />
              </button>
            ))}

            {articleImages.length < 5 && (
              <button
                type="button"
                onClick={() => {
                  setPhotoModalTab('CAMERA');
                  setShowPhotoModal(true);
                }}
                className="w-14 h-14 rounded-xl border-2 border-dashed border-slate-700 hover:border-purple-400 hover:text-purple-300 text-slate-500 flex flex-col items-center justify-center gap-0.5 transition-all cursor-pointer shrink-0"
                title="Tomar o agregar otra foto"
              >
                <Camera size={16} />
                <span className="text-[9px] font-bold">+ Foto</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* ============================================================ */}
      {/* MODAL: GESTOR DE FOTOS (CÁMARA, SUBIDA, QUITAR FONDO IA)       */}
      {/* ============================================================ */}
      {showPhotoModal && (
        <ArticlePhotoManagerModal
          articleId={cleanSku}
          articleDescription={description}
          initialImages={articleImages}
          initialTab={photoModalTab}
          onSave={handleSavePhotos}
          onClose={() => setShowPhotoModal(false)}
        />
      )}

      {/* ============================================================ */}
      {/* MODAL: EDITOR DE NOTAS, MEDIDAS Y SUSTITUTO                  */}
      {/* ============================================================ */}
      {showEditMetadataModal && effectiveArticle && (
        <ArticleMetadataEditModal
          article={effectiveArticle}
          initialMetadata={metadata}
          onSave={handleSaveMetadata}
          onClose={() => setShowEditMetadataModal(false)}
        />
      )}
    </div>
  );
};
