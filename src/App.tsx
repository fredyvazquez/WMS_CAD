import { useState, useEffect, useRef, useMemo, lazy, Suspense } from 'react';
import { LayoutEditor } from './components/LayoutEditor';
const RackFrontalView = lazy(() => import('./components/RackFrontalView').then(m => ({ default: m.RackFrontalView })));
const InventoryAnalyzer = lazy(() => import('./components/InventoryAnalyzer').then(m => ({ default: m.InventoryAnalyzer })));
const InventoryList = lazy(() => import('./components/InventoryList').then(m => ({ default: m.InventoryList })));
const CameraScanner = lazy(() => import('./components/CameraScanner').then(m => ({ default: m.CameraScanner })));
const QuickScanOperatorView = lazy(() => import('./components/QuickScanOperatorView').then(m => ({ default: m.QuickScanOperatorView })));
import { ExcelMappingModal } from './components/ExcelMappingModal';
const PickingRouteModal = lazy(() => import('./components/PickingRouteModal').then(m => ({ default: m.PickingRouteModal })));
const KardexView = lazy(() => import('./components/KardexView').then(m => ({ default: m.KardexView })));
const DailyCycleCount = lazy(() => import('./components/DailyCycleCount').then(m => ({ default: m.DailyCycleCount })));
import { RackBoxFloatingPanel } from './components/RackBoxFloatingPanel';
const FindingsView = lazy(() => import('./components/FindingsView').then(m => ({ default: m.FindingsView })));
const ValleysAndSpecialOrdersView = lazy(() => import('./components/ValleysAndSpecialOrdersView').then(m => ({ default: m.ValleysAndSpecialOrdersView })));
const KardexTimelineView = lazy(() => import('./components/KardexTimelineView').then(m => ({ default: m.KardexTimelineView })));
const Article360Modal = lazy(() => import('./components/Article360Modal').then(m => ({ default: m.Article360Modal })));
const ArticleSearchView = lazy(() => import('./components/ArticleSearchView').then(m => ({ default: m.ArticleSearchView })));
const StockoutAlertsView = lazy(() => import('./components/StockoutAlertsView').then(m => ({ default: m.StockoutAlertsView })));
const ErpBridgeView = lazy(() => import('./components/ErpBridgeView').then(m => ({ default: m.ErpBridgeView })));
import { useStore, scheduleAutoSave } from './store/useStore';
import { UndoRedoControls } from './components/UndoRedoControls';
import { initRealtimeSync, disconnectRealtimeSync, subscribeRealtimeStatus } from './lib/realtime';
import type { RealtimeConnectionState } from './lib/realtime';
import { 
  Layers, Search, Package, Map as MapIcon, Lock, Unlock, Trash2, CloudUpload, CloudDownload, 
  X, Activity, User, Copy, List, Camera, RefreshCw, ChevronLeft, ChevronRight, 
  ChevronsLeft, ChevronsRight, Loader2, Filter, StickyNote, ScanBarcode,
  ShieldAlert, WifiOff, History, ClipboardCheck, Smartphone, Calculator, Clock,
  Download, Upload, Settings, LayoutGrid, Table as TableIcon, Eye, EyeOff, KeyRound,
  AlertTriangle, Database, Route
} from 'lucide-react';
import { CODE_STATUS_DEFINITIONS, WAREHOUSE_TYPE_LABELS } from './utils/codeStatus';
import { ModuleSettingsModal, getStoredModuleConfig, type ModuleConfig } from './components/ModuleSettingsModal';
import { DiscrepancyModal } from './components/DiscrepancyModal';
import { SyncDiagnosticsModal } from './components/SyncDiagnosticsModal';
import { SystemStatusColorCatalogModal } from './components/SystemStatusColorCatalogModal';
import { 
  RequestPasswordModal, 
  AdminPasswordRequestsModal, 
  ChangeMyPasswordModal 
} from './components/PasswordManagementModal';
import { getPendingPasswordRequestsCount, getBackendUrl, isNativeApp } from './lib/supabase';
import { subscribeDiscrepancyCount, getSyncDiscrepancyCount, initOfflineQueueManager } from './utils/offlineQueue';
import { AdminShortageReportsModal } from './components/AdminShortageReportsModal';
import { fetchPendingShortageCount } from './utils/shortageReportsDb';
import type { Article } from './types';
import { useModalClose } from './hooks/useModalClose';

function App() {
  const [view, setView] = useState<'LAYOUT' | 'DATA' | 'ANALYZER' | 'INVENTORY' | 'SCANNER' | 'KARDEX' | 'COUNT' | 'FINDINGS' | 'SPECIAL_AUDIT' | 'TIMELINE' | 'SEARCH' | 'DESABASTO' | 'ERP_BRIDGE'>('LAYOUT');
  const [moduleConfig, setModuleConfig] = useState<ModuleConfig>(() => getStoredModuleConfig());
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [showSyncDiagnosticsModal, setShowSyncDiagnosticsModal] = useState(false);
  const [showColorCatalogModal, setShowColorCatalogModal] = useState(false);
  const [showDiscrepancyModal, setShowDiscrepancyModal] = useState(false);
  const [discrepancyCount, setDiscrepancyCount] = useState(() => getSyncDiscrepancyCount());
  const [showPanel, setShowPanel] = useState(window.innerWidth >= 768);
  const [showGlobalScanner, setShowGlobalScanner] = useState(false);
  const [showPickingModal, setShowPickingModal] = useState(false);
  const [showRequestPasswordModal, setShowRequestPasswordModal] = useState(false);
  const [showAdminPasswordModal, setShowAdminPasswordModal] = useState(false);
  const [showChangePasswordModal, setShowChangePasswordModal] = useState(false);
  const [pendingPasswordRequestsCount, setPendingPasswordRequestsCount] = useState(0);
  const [showAdminShortageModal, setShowAdminShortageModal] = useState(false);
  const [pendingShortageCount, setPendingShortageCount] = useState(0);
  const [realtimeState, setRealtimeState] = useState<RealtimeConnectionState>('CONNECTING');
  const articles = useStore(state => state.articles);
  const branches = useStore(state => state.branches);
  const activeBranchId = useStore(state => state.activeBranchId);
  const activeRoomId = useStore(state => state.activeRoomId);
  const selectedShapeId = useStore(state => state.selectedShapeId);
  const offlineQueueCount = useStore(state => state.offlineQueueCount);
  const flushOfflineQueueNow = useStore(state => state.flushOfflineQueueNow);
  const setActiveBranch = useStore(state => state.setActiveBranch);
  const setActiveRoom = useStore(state => state.setActiveRoom);
  const addRoom = useStore(state => state.addRoom);
  const addRack = useStore(state => state.addRack);
  const addBranch = useStore(state => state.addBranch);
  const addArea = useStore(state => state.addArea);
  const isEditMode = useStore(state => state.isEditMode);
  const setIsEditMode = useStore(state => state.setIsEditMode);
  const updateRackProperties = useStore(state => state.updateRackProperties);
  const updateBranchProperties = useStore(state => state.updateBranchProperties);
  const updateRoomProperties = useStore(state => state.updateRoomProperties);
  const updateAreaProperties = useStore(state => state.updateAreaProperties);
  const deleteRack = useStore(state => state.deleteRack);
  const deleteArea = useStore(state => state.deleteArea);
  const deleteRoom = useStore(state => state.deleteRoom);
  const syncStatus = useStore(state => state.syncStatus);
  const isCloudLoading = useStore(state => state.isCloudLoading);
  const hasPendingLocalChanges = useStore(state => state.hasPendingLocalChanges);
  const saveToCloud = useStore(state => state.saveToCloud);
  const loadFromCloud = useStore(state => state.loadFromCloud);
  const activeLevel = useStore(state => state.activeLevel);
  const searchQuery = useStore(state => state.searchQuery);
  const setActiveLevel = useStore(state => state.setActiveLevel);
  const setSearchQuery = useStore(state => state.setSearchQuery);
  const currentUserRole = useStore(state => state.currentUserRole);
  const setCurrentUserRole = useStore(state => state.setCurrentUserRole);
  const viewMode = useStore(state => state.viewMode);
  const setViewMode = useStore(state => state.setViewMode);
  
  const userBranchScope = useStore(state => state.userBranchScope);
  const setUserBranchScope = useStore(state => state.setUserBranchScope);
  
  const handleSaveModuleConfig = (newCfg: ModuleConfig) => {
    setModuleConfig(newCfg);
    const viewMapping: Record<string, keyof ModuleConfig> = {
      LAYOUT: 'layout',
      INVENTORY: 'inventory',
      COUNT: 'count',
      KARDEX: 'kardex',
      FINDINGS: 'findings',
      SPECIAL_AUDIT: 'specialAudit',
      TIMELINE: 'timeline',
      DATA: 'data',
      ANALYZER: 'analyzer',
      SCANNER: 'scanner',
      ERP_BRIDGE: 'erpBridge',
    };
    const currentKey = viewMapping[view];
    if (currentKey && !newCfg[currentKey]) {
      setView('LAYOUT');
    }
  };

  // Articles view state (search, pagination, filters, loading)
  const [articleSearch, setArticleSearch] = useState('');
  const [articleStatusFilter, setArticleStatusFilter] = useState('ALL');
  const [codeStatusFilter, setCodeStatusFilter] = useState('ALL');
  const [warehouseFilter, setWarehouseFilter] = useState('ALL');
  const [omitRefacciones, setOmitRefacciones] = useState(false);
  const [omitTitlesAndDashes, setOmitTitlesAndDashes] = useState(true); // Default true: limpia títulos y guiones
  const [omitNoStockCode, setOmitNoStockCode] = useState(false); // Omitir @ (sin existencia en Edison)
  const [selectedStatusModalInfo, setSelectedStatusModalInfo] = useState<{ symbol: string; def: any; articleId: string; description?: string } | null>(null);

  const { backdropProps: statusModalBackdropProps, contentProps: statusModalContentProps } = useModalClose({
    id: 'status-info-modal',
    isOpen: Boolean(selectedStatusModalInfo),
    onClose: () => setSelectedStatusModalInfo(null),
  });
  const [articlePage, setArticlePage] = useState(1);
  const [articlePageSize, setArticlePageSize] = useState(50);
  const [isImportingExcel, setIsImportingExcel] = useState(false);
  const [isLoadingCatalog, setIsLoadingCatalog] = useState(false);
  const [catalogViewMode, setCatalogViewMode] = useState<'cards' | 'table'>(() => {
    return typeof window !== 'undefined' && window.innerWidth >= 768 ? 'table' : 'cards';
  });

  const filteredArticles = useMemo(() => {
    if (!Array.isArray(articles)) return [];
    const q = articleSearch.trim().toLowerCase();
    return articles.filter(a => {
      if (!a) return false;

      // 1. Omitir Refacciones
      if (omitRefacciones) {
        const isRefac = a.warehouseType === 'REFACCIONES' || a.almacenCode === 'C' || a.dpto === 'REFACCIONES';
        if (isRefac) return false;
      }

      // 2. Omitir Títulos y Guiones (T, G)
      if (omitTitlesAndDashes) {
        if (a.codeStatus === 'T' || a.codeStatus === 'G' || a.dpto === 'TITULOS' || a.dpto === 'GUIONES') {
          return false;
        }
      }

      // 3. Omitir Sin Existencia en Edison (@)
      if (omitNoStockCode) {
        if (a.codeStatus === '@') return false;
      }

      // 4. Filtro por tipo de Almacén (Bodega, Ferretería, Refacciones, Taller)
      if (warehouseFilter !== 'ALL') {
        const artWh = a.warehouseType || (a.almacenCode === 'C' ? 'REFACCIONES' : a.almacenCode === 'B' ? 'BODEGA' : a.almacenCode === 'A' ? 'FERRETERIA' : 'GENERAL');
        if (artWh !== warehouseFilter) return false;
      }

      // 5. Filtro por Estatus de Código del ERP
      if (codeStatusFilter === 'ONLY_SPECIAL') {
        if (!a.codeStatus || a.codeStatus === ' ' || a.codeStatus === 'T' || a.codeStatus === 'G') return false;
      } else if (codeStatusFilter === 'NONE_OR_ACTIVE') {
        if (a.codeStatus && a.codeStatus !== ' ' && a.codeStatus !== 'T' && a.codeStatus !== 'G') return false;
      } else if (codeStatusFilter !== 'ALL') {
        if (a.codeStatus !== codeStatusFilter) return false;
      }

      // 6. Filtro por Estado General de Material
      if (articleStatusFilter === 'WITH_STOCK') {
        const hasStock = a.stock && Object.keys(a.stock).some(k => (a.stock[k] || 0) > 0);
        if (!hasStock) return false;
      } else if (articleStatusFilter !== 'ALL' && a.status !== articleStatusFilter) {
        return false;
      }

      // 7. Búsqueda de texto
      if (!q) return true;
      return (
        (a.id && a.id.toLowerCase().includes(q)) ||
        (a.description && a.description.toLowerCase().includes(q)) ||
        (a.category && a.category.toLowerCase().includes(q)) ||
        (a.provider && a.provider.toLowerCase().includes(q)) ||
        (a.codeStatus && a.codeStatus.toLowerCase().includes(q)) ||
        (a.codeStatusDesc && a.codeStatusDesc.toLowerCase().includes(q))
      );
    });
  }, [articles, articleSearch, articleStatusFilter, codeStatusFilter, warehouseFilter, omitRefacciones, omitTitlesAndDashes, omitNoStockCode]);

  const totalArticlePages = Math.max(1, Math.ceil(filteredArticles.length / articlePageSize));

  const paginatedArticles = useMemo(() => {
    const start = (articlePage - 1) * articlePageSize;
    return filteredArticles.slice(start, start + articlePageSize);
  }, [filteredArticles, articlePage, articlePageSize]);

  useEffect(() => {
    setArticlePage(1);
  }, [articleSearch, articleStatusFilter, codeStatusFilter, warehouseFilter, omitRefacciones, omitTitlesAndDashes, omitNoStockCode, articlePageSize]);

  const handleReloadCatalog = async () => {
    setIsLoadingCatalog(true);
    try {
      await useStore.getState().loadCatalog();
      alert(`¡Catálogo LUZ recargado con éxito! Se tienen ${useStore.getState().articles.length.toLocaleString()} artículos activos.`);
    } catch {
      alert('Error al recargar el catálogo.');
    } finally {
      setIsLoadingCatalog(false);
    }
  };

  const [pendingExcelFile, setPendingExcelFile] = useState<File | null>(null);
  const [excelInspection, setExcelInspection] = useState<any | null>(null);

  const handleExcelImport = async (file: File) => {
    setIsImportingExcel(true);
    try {
      const { inspectExcelStructure } = await import('./utils/excelParser');
      const inspection = await inspectExcelStructure(file);
      setPendingExcelFile(file);
      setExcelInspection(inspection);
    } catch (err: any) {
      console.error(err);
      alert('Error al analizar archivo Excel: ' + (err?.message || 'Archivo no compatible'));
    } finally {
      setIsImportingExcel(false);
    }
  };

  const handleConfirmExcelMapping = async (importedArticles: any[]) => {
    setIsImportingExcel(true);
    try {
      const storeState = useStore.getState();
      const currentArticles = storeState.articles;
      const currentMap = new Map(currentArticles.map(a => [a.id.trim().toUpperCase(), a]));
      const importedMap = new Map(importedArticles.map(a => [a.id.trim().toUpperCase(), a]));

      let updatedCount = 0;
      let newCount = 0;
      const finalArticles: Article[] = [];

      // 1. Actualizar artículos existentes con el nuevo saldo teórico preservando sus metadatos
      for (const curr of currentArticles) {
        const key = curr.id.trim().toUpperCase();
        const imp = importedMap.get(key);
        if (imp) {
          updatedCount++;
          const mergedStock = { ...(curr.stock || {}), ...(imp.stock || {}) };

          // Sincronizar alias de sucursales para que no difieran entre LEON y BODEGA LEON
          if (imp.stock?.['LEON'] !== undefined) {
            mergedStock['BODEGA LEON'] = imp.stock['LEON'];
          } else if (imp.stock?.['BODEGA LEON'] !== undefined) {
            mergedStock['LEON'] = imp.stock['BODEGA LEON'];
          }

          if (imp.stock?.['QRO'] !== undefined) {
            mergedStock['BODEGA QRO'] = imp.stock['QRO'];
          } else if (imp.stock?.['BODEGA QRO'] !== undefined) {
            mergedStock['QRO'] = imp.stock['BODEGA QRO'];
          }

          // Recalcular saldo total de existencia sumando cada sucursal física una sola vez
          let totalEx = 0;
          let hasMultiBranch = false;
          if (mergedStock['CELAYA'] !== undefined) {
            hasMultiBranch = true;
            totalEx += Number(mergedStock['CELAYA']) || 0;
          }
          if (mergedStock['LEON'] !== undefined || mergedStock['BODEGA LEON'] !== undefined) {
            hasMultiBranch = true;
            totalEx += Number(mergedStock['LEON'] ?? mergedStock['BODEGA LEON']) || 0;
          }
          if (mergedStock['QRO'] !== undefined || mergedStock['BODEGA QRO'] !== undefined) {
            hasMultiBranch = true;
            totalEx += Number(mergedStock['QRO'] ?? mergedStock['BODEGA QRO']) || 0;
          }
          if (mergedStock['NOVOPARK'] !== undefined) {
            hasMultiBranch = true;
            totalEx += Number(mergedStock['NOVOPARK']) || 0;
          }

          if (hasMultiBranch) {
            mergedStock['EXISTENCIA'] = totalEx;
          } else if (imp.stock?.['EXISTENCIA'] !== undefined) {
            mergedStock['EXISTENCIA'] = imp.stock['EXISTENCIA'];
          }

          const isDescReal = imp.description && imp.description !== '-' && imp.description !== imp.id;
          finalArticles.push({
            ...curr,
            description: isDescReal ? imp.description : curr.description,
            category: imp.category || curr.category,
            provider: imp.provider || curr.provider,
            codeStatus: imp.codeStatus || curr.codeStatus,
            codeStatusDesc: imp.codeStatusDesc || curr.codeStatusDesc,
            codeStatusObs: imp.codeStatusObs || curr.codeStatusObs,
            warehouseType: imp.warehouseType || curr.warehouseType,
            almacenCode: imp.almacenCode || curr.almacenCode,
            dpto: imp.dpto || curr.dpto,
            stock: mergedStock,
            status: imp.status !== 'ACTIVE' ? imp.status : curr.status,
            lastRevision: imp.lastRevision || new Date().toISOString().slice(0, 10),
            auditFlags: imp.auditFlags || curr.auditFlags
          });
        } else {
          finalArticles.push(curr);
        }
      }

      // 2. Incorporar artículos nuevos que venían en el archivo
      for (const imp of importedArticles) {
        const key = imp.id.trim().toUpperCase();
        if (!currentMap.has(key)) {
          newCount++;
          finalArticles.push(imp);
        }
      }

      // 3. Aplicar al store sin tocar ninguna celda ni rack físico
      storeState.setArticles(finalArticles);
      setPendingExcelFile(null);
      setExcelInspection(null);

      // 4. Guardar snapshot en la nube (PostgreSQL layout_state)
      await storeState.saveToCloud();

      // 5. Sincronizar en segundo plano con la tabla relacional articles de PostgreSQL
      const { syncUpsertArticlesBatch } = await import('./utils/offlineQueue');
      syncUpsertArticlesBatch(importedArticles).catch(err => {
        console.warn('⚡ [handleConfirmExcelMapping] Error sincronizando articles en PostgreSQL:', err);
      });

      alert(
        `✔ ¡Existencias Teóricas Actualizadas y Respaldadas!\n\n` +
        `• Artículos con saldo teórico actualizado: ${updatedCount.toLocaleString()}\n` +
        `• Artículos nuevos incorporados: ${newCount.toLocaleString()}\n` +
        `• Total de artículos en catálogo: ${finalArticles.length.toLocaleString()}\n\n` +
        `🛡️ INVENTARIO FÍSICO PROTEGIDO:\n` +
        `Las existencias físicas y ubicaciones que ya acomodaste en los Racks permanecen 100% intactas.\n` +
        `A partir de este momento, tus existencias teóricas se moverán con las cargas de movimientos de Kardex.`
      );
    } catch (err: any) {
      console.error('Error aplicando existencias teóricas:', err);
      alert('Error al guardar existencias teóricas: ' + (err?.message || 'Error desconocido'));
    } finally {
      setIsImportingExcel(false);
    }
  };

  const [loginIdentifier, setLoginIdentifier] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [isRackPanelMinimized, setIsRackPanelMinimized] = useState(false);

  // Auto-expand rack panel when searching to ensure matched article is visible
  useEffect(() => {
    if (searchQuery && searchQuery.trim() && isRackPanelMinimized) {
      setIsRackPanelMinimized(false);
    }
  }, [searchQuery, isRackPanelMinimized]);

  // Suscribirse al conteo de discrepancias en tiempo real
  useEffect(() => {
    const unsub = subscribeDiscrepancyCount(setDiscrepancyCount);
    return unsub;
  }, []);

  const fetchPendingRequestsCount = async () => {
    if (useStore.getState().currentUserRole === 'ADMIN') {
      try {
        const count = await getPendingPasswordRequestsCount();
        setPendingPasswordRequestsCount(count);
      } catch { /* ignore */ }
    }
  };

  useEffect(() => {
    if (currentUserRole === 'ADMIN') {
      fetchPendingRequestsCount();
      const interval = setInterval(fetchPendingRequestsCount, 20000);
      window.addEventListener('focus', fetchPendingRequestsCount);
      return () => {
        clearInterval(interval);
        window.removeEventListener('focus', fetchPendingRequestsCount);
      };
    }
  }, [currentUserRole]);

  const lastSyncStateRef = useRef<string>('');
  const isSyncingRef = useRef<boolean>(false);

  // Intentar restaurar sesión activa válida al cargar (descartando roles rehidratados sin JWT)
  useEffect(() => {
    let isMounted = true;
    (async () => {
      try {
        const { getCurrentUserProfile, getStoredAuthToken, isSupabaseCloud } = await import('./lib/supabase');
        const profile = await getCurrentUserProfile();
        if (profile && isMounted) {
          setCurrentUserRole(profile.role);
          setUserBranchScope(profile.branch_id);
          if (profile.branch_id) {
            setActiveBranch(profile.branch_id);
          }
        } else if (isMounted && !isSupabaseCloud && !getStoredAuthToken()) {
          setCurrentUserRole(null);
          setUserBranchScope(null);
        }
      } catch (err) {
        console.warn('Error verificando sesión inicial de Supabase:', err);
      }
    })();
    return () => { isMounted = false; };
  }, [setCurrentUserRole, setUserBranchScope, setActiveBranch]);

  const handleLogin = async () => {
    if (!loginIdentifier.trim() || !loginPassword) {
      setLoginError('Por favor ingresa usuario y contraseña.');
      return;
    }
    
    setIsLoggingIn(true);
    setLoginError(null);
    try {
      const { loginUser } = await import('./lib/supabase');
      const { profile, error } = await loginUser(loginIdentifier, loginPassword);
      
      if (error || !profile) {
        setLoginError(error || 'Credenciales inválidas.');
        return;
      }

      setCurrentUserRole(profile.role);
      setUserBranchScope(profile.branch_id);
      if (profile.branch_id) {
        setActiveBranch(profile.branch_id);
      }
      // Forzar recarga limpia y directa desde la nube al iniciar sesión
      // para descartar cualquier caché local obsoleta y asegurar sincronización idéntica
      useStore.getState().loadFromCloud({ force: true }).catch((e) => {
        console.warn('Error al forzar recarga en login:', e);
      });
    } catch (err: any) {
      setLoginError(err?.message || 'Error de autenticación.');
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    if (confirm('¿Cerrar sesión en WMS Edison?')) {
      disconnectRealtimeSync();
      try {
        const { logoutUser } = await import('./lib/supabase');
        await logoutUser();
      } catch (e) {
        console.warn('Error durante logout:', e);
      }
      setCurrentUserRole(null);
      setUserBranchScope(null);
      useStore.setState({ hasPendingLocalChanges: false, syncStatus: 'idle' });
    }
  };

  // Sondeo periódico de avisos de desabasto reportados por vendedores
  useEffect(() => {
    let isMounted = true;
    const updateShortageCount = async () => {
      try {
        const count = await fetchPendingShortageCount();
        if (isMounted) setPendingShortageCount(count);
      } catch {}
    };
    updateShortageCount();
    const interval = setInterval(updateShortageCount, 12000);
    return () => {
      isMounted = false;
      clearInterval(interval);
    };
  }, []);

  // Carga única de catálogo estático y detector de nuevas versiones del bundle
  useEffect(() => {
    useStore.getState().loadCatalog().catch(() => {});

    let currentBundleTag = '';
    const versionCheckInterval = setInterval(async () => {
      try {
        const res = await fetch('/index.html?v=' + Date.now(), { cache: 'no-cache' });
        if (res.ok) {
          const text = await res.text();
          const match = text.match(/index-[A-Za-z0-9_-]+\.js/);
          if (match && match[0]) {
            if (!currentBundleTag) {
              currentBundleTag = match[0];
            } else if (currentBundleTag !== match[0]) {
              console.log('⚡ [WMS Edison] Nueva versión de código detectada en servidor:', match[0]);
              window.location.reload();
            }
          }
        }
      } catch {}
    }, 30000);

    return () => {
      clearInterval(versionCheckInterval);
    };
  }, []);

  // Atajos de teclado globales: Ctrl+Z (Deshacer) y Ctrl+Y / Ctrl+Shift+Z (Rehacer)
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const tagName = target?.tagName?.toLowerCase();
      if (
        tagName === 'input' || 
        tagName === 'textarea' || 
        tagName === 'select' || 
        target?.isContentEditable ||
        Boolean(target?.closest('input, textarea, select, [contenteditable="true"]'))
      ) {
        return;
      }
      const isCtrl = e.ctrlKey || e.metaKey;
      if (!isCtrl) return;
      if (e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          useStore.getState().redo();
        } else {
          useStore.getState().undo();
        }
      } else if (e.key.toLowerCase() === 'y') {
        e.preventDefault();
        useStore.getState().redo();
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, []);

  // Realtime WebSocket & Cloud Synchronization Hook (Solo con sesión autenticada y JWT válido)
  useEffect(() => {
    if (!currentUserRole) {
      disconnectRealtimeSync();
      setRealtimeState('DISCONNECTED');
      return;
    }

    let isCancelled = false;

    // 1. Cargar estado relacional/nube (layout y artículos ubicados con descripciones reales)
    isSyncingRef.current = true;
    Promise.resolve()
      .then(() => loadFromCloud())
      .then(() => {
        if (useStore.getState().articles.length < 50000) {
          useStore.getState().loadCatalog().catch(() => {});
        }
      })
      .then(() => {
        if (isCancelled) return;
        lastSyncStateRef.current = JSON.stringify({
           branches: useStore.getState().branches,
           articlesCount: useStore.getState().articles.length
        });
        isSyncingRef.current = false;
      })
      .catch(() => {
        isSyncingRef.current = false;
      });

    // Sincronizar fotos y auditorías locales pendientes hacia la nube una vez autenticado
    import('./utils/articleMetadataDb').then(mod => {
      mod.syncLocalMetadataToCloud().then(synced => {
        if (synced > 0) {
          console.log(`[WMS Edison] Se sincronizaron automáticamente ${synced} fotos/auditorías locales a la nube.`);
        }
      }).catch(e => console.warn('Error en sincronización de metadatos locales:', e));
    });

    // 2. Initialize Realtime WebSocket connection con JWT válido (instant < 100ms sync across devices)
    initRealtimeSync();
    const unsubRealtime = subscribeRealtimeStatus((status) => {
      setRealtimeState(status);
    });

    // 2b. Activar gestor global de cola offline IndexedDB y auto-flush al recuperar conectividad
    const unsubOfflineQueue = initOfflineQueueManager(
      (count) => useStore.getState().setOfflineQueueCount(count),
      (tx, newQty) => useStore.getState().applyCellInventoryDelta(tx.cellId, tx.articleId, newQty)
    );

    // 3. Immediately flush unsaved changes to cloud when app is minimized or phone is locked
    const handleVisibilityChange = () => {
      const store = useStore.getState();
      if (document.visibilityState === 'hidden') {
        if (store.hasPendingLocalChanges && store.syncStatus !== 'saving') {
          console.log('⚡ [App] Guardando cambios pendientes al salir de la pantalla...');
          store.saveToCloud();
        }
      } else if (document.visibilityState === 'visible') {
        if (!store.hasPendingLocalChanges && store.syncStatus !== 'saving') {
          console.log('⚡ [App] Aplicación en primer plano, sincronizando inmediatamente...');
          store.loadFromCloud();
        }
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    const handleFocus = () => {
      const store = useStore.getState();
      if (!store.hasPendingLocalChanges && store.syncStatus !== 'saving') {
        store.loadFromCloud();
      }
    };
    window.addEventListener('focus', handleFocus);

    // 4. Sincronización periódica ultra rápida (cada 4.5s) para reflejo instantáneo entre celulares y terminales
    const autoSyncInterval = setInterval(() => {
      const store = useStore.getState();
      if (!store.hasPendingLocalChanges && store.syncStatus !== 'saving' && document.visibilityState === 'visible') {
        store.loadFromCloud();
      }
    }, 4500);

    return () => {
      isCancelled = true;
      unsubRealtime();
      unsubOfflineQueue();
      disconnectRealtimeSync();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', handleFocus);
      clearInterval(autoSyncInterval);
    };
  }, [currentUserRole, loadFromCloud]);

  // Ensure activeRoomId belongs to the current activeLevel (MUST BE BEFORE EARLY RETURN)
  useEffect(() => {
    if (activeBranchId && activeRoomId) {
      const branch = branches.find(b => b.id === activeBranchId);
      if (branch) {
        const room = branch.rooms.find(r => r.id === activeRoomId);
        if (room && (room.level || 0) !== activeLevel) {
          // Current room is on a different level. Switch to the first room on the active level.
          const roomsOnLevel = branch.rooms.filter(r => (r.level || 0) === activeLevel);
          if (roomsOnLevel.length > 0) {
            setActiveRoom(roomsOnLevel[0].id);
          } else {
            setActiveRoom(null as any);
          }
        }
      }
    }
  }, [activeLevel, activeBranchId, branches, activeRoomId, setActiveRoom]);

  // Bloquear y forzar activeBranchId a userBranchScope si el usuario tiene asignada una sucursal específica (otras plazas)
  useEffect(() => {
    if (userBranchScope && activeBranchId !== userBranchScope) {
      setActiveBranch(userBranchScope);
    }
  }, [userBranchScope, activeBranchId, setActiveBranch]);

  // Escuchar eventos globales de navegación y salto al CAD 2D
  useEffect(() => {
    const handleNavCAD = (e: any) => {
      const loc = e.detail;
      setView('LAYOUT');
      if (loc?.branchId) setActiveBranch(loc.branchId);
      if (loc?.roomId) setActiveRoom(loc.roomId);
      if (loc?.level !== undefined) setActiveLevel(loc.level);
      if (loc?.rackId) {
        if (loc?.articleId) {
          useStore.getState().openRackWithArticleInspection({
            rackId: loc.rackId,
            articleId: loc.articleId,
            cellRow: loc.row ?? loc.cellRow,
            cellCol: loc.col ?? loc.cellCol,
            branchId: loc.branchId,
            roomId: loc.roomId,
            roomLevel: loc.level,
            locations: loc.locations,
            locationIndex: loc.locationIndex
          });
        } else {
          useStore.getState().setSelectedShapeId(loc.rackId);
          useStore.getState().setActiveRack(loc.rackId);
        }
      }
    };

    const handleSwitch = (e: any) => {
      const target = e.detail;
      if (target) {
        setView(target);
      }
    };

    window.addEventListener('wms:navigate-to-cad', handleNavCAD);
    window.addEventListener('wms:switch-view', handleSwitch);
    return () => {
      window.removeEventListener('wms:navigate-to-cad', handleNavCAD);
      window.removeEventListener('wms:switch-view', handleSwitch);
    };
  }, [setActiveBranch, setActiveRoom, setActiveLevel]);

  if (!currentUserRole) {
    return (
      <div className="flex h-screen w-screen bg-slate-100 items-center justify-center p-4">
        <div className="bg-white p-8 rounded-2xl shadow-2xl w-full max-w-sm flex flex-col items-center border border-slate-200">
          <div className="w-14 h-14 bg-blue-50 rounded-2xl flex items-center justify-center mb-3 text-blue-600 shadow-inner">
            <Layers size={32} />
          </div>
          <h1 className="text-2xl font-black text-slate-800 tracking-tight">WMS Edison</h1>
          <p className="text-xs text-slate-400 mb-6 font-medium">Control de Almacén Transaccional • <span className="text-emerald-600 font-bold font-mono">wms_cad v1.3.0</span></p>

          {loginError && (
            <div className="w-full mb-4 p-3 bg-red-50 border border-red-200 text-red-700 text-xs rounded-xl font-medium animate-shake">
              {loginError}
            </div>
          )}

          <div className="w-full space-y-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                Usuario / Correo
              </label>
              <input 
                type="text"
                placeholder="ej. admin o correo@empresa.com"
                className="w-full p-3 bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm font-medium"
                value={loginIdentifier}
                onChange={e => setLoginIdentifier(e.target.value)}
                disabled={isLoggingIn}
                autoComplete="username"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                Contraseña / PIN
              </label>
              <div className="relative">
                <input 
                  type={showLoginPassword ? "text" : "password"}
                  placeholder="••••••••"
                  className="w-full p-3 pr-11 bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm font-medium tracking-wider"
                  value={loginPassword}
                  onChange={e => setLoginPassword(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') handleLogin();
                  }}
                  disabled={isLoggingIn}
                  autoComplete="current-password"
                />
                <button
                  type="button"
                  tabIndex={-1}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-1 rounded-lg focus:outline-none transition-colors"
                  onClick={() => setShowLoginPassword(prev => !prev)}
                  title={showLoginPassword ? "Ocultar contraseña" : "Ver contraseña"}
                  aria-label={showLoginPassword ? "Ocultar contraseña" : "Ver contraseña"}
                >
                  {showLoginPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
            </div>

            <button 
              className="w-full mt-2 bg-slate-900 text-white py-3 rounded-xl font-bold hover:bg-slate-800 active:scale-[0.98] transition-all flex items-center justify-center gap-2 shadow-lg disabled:opacity-50"
              onClick={handleLogin}
              disabled={isLoggingIn}
            >
              {isLoggingIn ? (
                <>
                  <Loader2 size={18} className="animate-spin text-white" />
                  <span>Validando acceso...</span>
                </>
              ) : (
                <span>Ingresar al Sistema</span>
              )}
            </button>

            {/* Solicitar contraseña temporal */}
            <div className="pt-3 border-t border-slate-100 mt-2 text-center">
              <button
                type="button"
                onClick={() => setShowRequestPasswordModal(true)}
                className="text-xs text-blue-600 hover:text-blue-800 font-bold flex items-center justify-center gap-1.5 mx-auto transition-colors py-1 hover:underline"
              >
                <KeyRound size={14} />
                <span>¿Olvidaste tu contraseña o requieres acceso temporal?</span>
              </button>
            </div>

            {/* Descargar APK Android */}
            <div className="pt-2 text-center">
              <a
                href="/wms_cad_v1.3.7.apk"
                download="wms_cad_v1.3.7.apk"
                className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 hover:text-emerald-800 text-xs font-semibold rounded-lg border border-emerald-200 transition-colors shadow-2xs w-full"
                title="Descargar instalador APK v1.3.7 para Android"
              >
                <Smartphone size={14} className="text-emerald-600" />
                <span>Descargar App Android (.APK v1.3.7)</span>
              </a>
            </div>
          </div>

          <div className="mt-4 pt-3 border-t border-slate-100 w-full text-center">
            <span className="text-[11px] text-slate-400 font-mono">
              Producción segura RLS • <strong className="text-emerald-600">wms_cad v1.3.7</strong>
            </span>
            <div className="mt-1 text-[10px] text-slate-400 font-mono flex items-center justify-center gap-1">
              <span>Servidor:</span>
              <span className="text-slate-600 font-semibold">{(() => {
                try { return new URL(getBackendUrl()).host; } catch { return getBackendUrl(); }
              })()}</span>
              {isNativeApp() && (
                <button
                  type="button"
                  onClick={() => {
                    const current = localStorage.getItem('wms_custom_api_url') || getBackendUrl();
                    const newUrl = prompt('Dirección del servidor WMS Edison (deja vacío para wms.autobox.dev):', current);
                    if (newUrl !== null) {
                      if (newUrl.trim()) {
                        localStorage.setItem('wms_custom_api_url', newUrl.trim().replace(/\/+$/, ''));
                      } else {
                        localStorage.removeItem('wms_custom_api_url');
                      }
                      window.location.reload();
                    }
                  }}
                  className="text-blue-500 hover:text-blue-700 underline ml-1 cursor-pointer font-sans text-[10px]"
                  title="Configurar dirección de servidor"
                >
                  (cambiar)
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Modal de Solicitud de Contraseña (Público) */}
        <RequestPasswordModal
          isOpen={showRequestPasswordModal}
          onClose={() => setShowRequestPasswordModal(false)}
          initialIdentifier={loginIdentifier}
        />
      </div>
    );
  }

  const isVentas = currentUserRole === 'VENTAS';
  const isAdmin = currentUserRole === 'ADMIN';

  return (
    <div className="flex flex-col md:flex-row h-[100dvh] w-full bg-white text-slate-800 font-sans overflow-hidden">
      {/* Sidebar */}
      <div className="w-full md:w-16 h-14 md:h-full bg-slate-900 text-white flex flex-row md:flex-col items-center py-1.5 md:py-3 px-2 md:px-0 z-50 order-last md:order-first justify-around md:justify-start overflow-x-auto md:overflow-x-hidden md:overflow-y-auto flex-shrink-0 select-none md:gap-1.5 [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:bg-slate-700/80 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-track]:bg-transparent">
        {/* Buscador de Artículos (PUESTO EN LA PARTE DE ARRIBA) */}
        <button 
          className={`w-10 h-10 flex items-center justify-center rounded-lg flex-shrink-0 transition-all ${
            view === 'SEARCH' 
              ? 'bg-blue-600 text-white shadow-md ring-2 ring-blue-400/50' 
              : 'hover:bg-slate-800 text-slate-300 hover:text-white'
          }`} 
          title="Buscador de Artículos (Ficha, Costo, Existencias y Ubicaciones 2D/Frontal)" 
          onClick={() => setView('SEARCH')}
        >
          <Search size={20} />
        </button>

        {moduleConfig.layout && (
          <button className={`w-10 h-10 flex items-center justify-center rounded-lg flex-shrink-0 transition-all ${view === 'LAYOUT' ? 'bg-blue-600 text-white shadow-sm' : 'hover:bg-slate-800 text-slate-400 hover:text-white'}`} title="Mapa 2D" onClick={() => setView('LAYOUT')}>
            <MapIcon size={20} />
          </button>
        )}

        {/* Ruta de Picking / Surtido de Pedidos (Para Ventas, Almacén y Administración) */}
        <button 
          className={`w-10 h-10 flex items-center justify-center rounded-lg flex-shrink-0 transition-all relative ${
            showPickingModal 
              ? 'bg-indigo-600 text-white shadow-md ring-2 ring-indigo-400/50' 
              : 'hover:bg-slate-800 text-indigo-400 hover:text-white'
          }`} 
          title="Ruta de Picking & Recolección Óptima (Surtido de Pedidos con Guía Visual)" 
          onClick={() => setShowPickingModal(true)}
        >
          <Route size={20} />
        </button>

        {!isVentas && (
          <>
            {moduleConfig.scanner && (
              <button className={`w-10 h-10 flex items-center justify-center rounded-lg flex-shrink-0 transition-all ${view === 'SCANNER' ? 'bg-blue-600 text-white shadow-sm' : 'hover:bg-slate-800 text-slate-400 hover:text-white'}`} title="Modo Pistola / Escáner Rápido" onClick={() => setView('SCANNER')}>
                <ScanBarcode size={20} />
              </button>
            )}
            {moduleConfig.inventory && (
              <button className={`w-10 h-10 flex items-center justify-center rounded-lg flex-shrink-0 transition-all ${view === 'INVENTORY' ? 'bg-blue-600 text-white shadow-sm' : 'hover:bg-slate-800 text-slate-400 hover:text-white'}`} title="Inventario Físico" onClick={() => setView('INVENTORY')}>
                <List size={20} />
              </button>
            )}
            {moduleConfig.count && (
              <button className={`w-10 h-10 flex items-center justify-center rounded-lg flex-shrink-0 transition-all ${view === 'COUNT' ? 'bg-blue-600 text-white shadow-sm' : 'hover:bg-slate-800 text-slate-400 hover:text-white'}`} title="Conteo Diario y Cuadre de Inventario Físico" onClick={() => setView('COUNT')}>
                <ClipboardCheck size={20} />
              </button>
            )}
            {moduleConfig.kardex && (
              <button className={`w-10 h-10 flex items-center justify-center rounded-lg flex-shrink-0 transition-all ${view === 'KARDEX' ? 'bg-blue-600 text-white shadow-sm' : 'hover:bg-slate-800 text-slate-400 hover:text-white'}`} title="Kardex Transaccional (Bitácora de Movimientos)" onClick={() => setView('KARDEX')}>
                <History size={20} />
              </button>
            )}
            {moduleConfig.findings && (
              <button 
                className={`w-10 h-10 flex items-center justify-center rounded-lg flex-shrink-0 transition-all relative ${view === 'FINDINGS' ? 'bg-rose-600 text-white shadow-sm' : 'hover:bg-slate-800 text-rose-400 hover:text-rose-300'}`} 
                title="Centro de Hallazgos y Auditoría de Inventario (5,224 hallazgos)" 
                onClick={() => setView('FINDINGS')}
              >
                <ShieldAlert size={20} />
                <span className="absolute top-1 right-1 flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-rose-500"></span>
                </span>
              </button>
            )}
            {moduleConfig.specialAudit && (
              <button 
                className={`w-10 h-10 flex items-center justify-center rounded-lg flex-shrink-0 transition-all relative ${view === 'SPECIAL_AUDIT' ? 'bg-indigo-600 text-white shadow-sm' : 'hover:bg-slate-800 text-indigo-400 hover:text-indigo-300'}`} 
                title="Auditoría de Valles Negativos & Pedidos Especiales (Calibración Cero Real)" 
                onClick={() => setView('SPECIAL_AUDIT')}
              >
                <Calculator size={20} />
                <span className="absolute top-1 right-1 flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-indigo-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-indigo-500"></span>
                </span>
              </button>
            )}
            {moduleConfig.timeline && (
              <button 
                className={`w-10 h-10 flex items-center justify-center rounded-lg flex-shrink-0 transition-all relative ${view === 'TIMELINE' ? 'bg-emerald-600 text-white shadow-sm' : 'hover:bg-slate-800 text-emerald-400 hover:text-emerald-300'}`} 
                title="Línea del Tiempo con Entradas y Salidas (Piso Cero)" 
                onClick={() => setView('TIMELINE')}
              >
                <Clock size={20} />
              </button>
            )}
            {moduleConfig.data && (
              <button className={`w-10 h-10 flex items-center justify-center rounded-lg flex-shrink-0 transition-all ${view === 'DATA' ? 'bg-blue-600 text-white shadow-sm' : 'hover:bg-slate-800 text-slate-400 hover:text-white'}`} title="Catálogo Maestro (Artículos)" onClick={() => setView('DATA')}>
                <Package size={20} />
              </button>
            )}
          </>
        )}
        {!isVentas && moduleConfig.analyzer && (
          <button className={`w-10 h-10 flex items-center justify-center rounded-lg flex-shrink-0 transition-all ${view === 'ANALYZER' ? 'bg-blue-600 text-white shadow-sm' : 'hover:bg-slate-800 text-slate-400 hover:text-white'}`} title="Ingeniería de Inventarios & Kardex" onClick={() => setView('ANALYZER')}>
            <Activity size={20} />
          </button>
        )}
        {!isVentas && moduleConfig.erpBridge && (
          <button 
            className={`w-10 h-10 flex items-center justify-center rounded-lg flex-shrink-0 transition-all relative ${view === 'ERP_BRIDGE' ? 'bg-violet-600 text-white shadow-sm' : 'hover:bg-slate-800 text-violet-400 hover:text-violet-300'}`} 
            title="Enlace ERP & Comparativa Teórico vs Físico" 
            onClick={() => setView('ERP_BRIDGE')}
          >
            <Database size={20} />
          </button>
        )}
        {view === 'LAYOUT' && isAdmin && (
          <button className={`hidden md:flex w-10 h-10 items-center justify-center rounded-lg flex-shrink-0 hover:bg-slate-800 transition-all ${showPanel ? 'text-blue-400' : 'text-slate-400'}`} title="Mostrar/Ocultar Panel Lateral" onClick={() => setShowPanel(!showPanel)}>
            <Layers size={20} />
          </button>
        )}
        <div className="hidden md:block flex-grow min-h-2"></div>
        {/* Controles Globales Deshacer / Rehacer (Accesibles en todas las vistas) */}
        <div className="flex flex-row md:flex-col gap-1 items-center my-0.5">
          <UndoRedoControls variant="dark" size="md" className="flex flex-row md:flex-col gap-1" />
        </div>
        <div className="flex flex-row md:flex-col gap-1 md:my-1 md:border-t md:border-b md:border-slate-800 md:py-1.5 border-l md:border-l-0 pl-1.5 md:pl-0 border-slate-700 items-center w-full">
          {offlineQueueCount > 0 && (
            <button 
              className="w-10 h-10 flex items-center justify-center rounded-lg flex-shrink-0 bg-amber-500/20 text-amber-400 hover:bg-amber-500/30 border border-amber-500/40 relative active:scale-95 transition-all"
              title={`Cola Offline: ${offlineQueueCount} transacciones pendientes. Clic para sincronizar ahora.`}
              onClick={async () => {
                const res = await flushOfflineQueueNow();
                if (res.processed > 0) {
                  alert(`✔ Se sincronizaron exitosamente ${res.processed} movimientos offline.`);
                }
              }}
            >
              <WifiOff size={19} />
              <span className="absolute -top-1 -right-1 bg-amber-500 text-slate-950 font-black text-[9px] w-4 h-4 rounded-full flex items-center justify-center">
                {offlineQueueCount}
              </span>
            </button>
          )}

          {/* Bandeja de Discrepancias Físicas */}
          {(moduleConfig.discrepancies ?? true) && (discrepancyCount > 0 || isAdmin) && (
            <button 
              className={`w-10 h-10 flex items-center justify-center rounded-lg flex-shrink-0 relative active:scale-95 transition-all ${
                discrepancyCount > 0 
                  ? 'bg-rose-500/20 text-rose-400 hover:bg-rose-500/30 border border-rose-500/40 animate-pulse' 
                  : 'hover:bg-slate-800 text-slate-400 hover:text-white'
              }`}
              title={`Discrepancias Físicas: ${discrepancyCount} incidentes de stock pendientes de conciliar. Clic para auditar.`}
              onClick={() => setShowDiscrepancyModal(true)}
            >
              <ShieldAlert size={19} />
              {discrepancyCount > 0 && (
                <span className="absolute -top-1 -right-1 bg-rose-500 text-white font-black text-[9px] w-4 h-4 rounded-full flex items-center justify-center">
                  {discrepancyCount}
                </span>
              )}
            </button>
          )}

          {/* Bandeja de Avisos de Desabasto Físico (Para ADMIN y ALMACEN) */}
          {(isAdmin || currentUserRole === 'ALMACEN' || pendingShortageCount > 0) && (
            <button 
              type="button"
              className={`w-10 h-10 flex items-center justify-center rounded-lg flex-shrink-0 relative active:scale-95 transition-all cursor-pointer ${
                pendingShortageCount > 0 
                  ? 'bg-amber-500/20 text-amber-400 hover:bg-amber-500/30 border border-amber-500/40 animate-pulse' 
                  : 'hover:bg-slate-800 text-slate-400 hover:text-white'
              }`}
              title={`Avisos de Desabasto Físico: ${pendingShortageCount} reportes de vendedores sin atender. Clic para ver ubicación y ficha 360°.`}
              onClick={() => setShowAdminShortageModal(true)}
            >
              <AlertTriangle size={19} />
              {pendingShortageCount > 0 && (
                <span className="absolute -top-1 -right-1 bg-amber-500 text-slate-950 font-black text-[9px] w-4 h-4 rounded-full flex items-center justify-center">
                  {pendingShortageCount}
                </span>
              )}
            </button>
          )}

          {/* Botón de Recarga Forzada desde la Nube (Anti-desincronización) */}
          {(moduleConfig.cloudReload ?? true) && (
            <button
              type="button"
              className="w-10 h-10 flex items-center justify-center rounded-lg flex-shrink-0 hover:bg-slate-800 text-slate-400 hover:text-cyan-300 transition-all cursor-pointer active:scale-95"
              title="Recargar datos limpios desde la nube (descarga authoritative de PostgreSQL)"
              onClick={async () => {
                const res = await useStore.getState().loadFromCloud({ force: true });
                if (res.success) {
                  alert('✔ Sincronización exitosa: Se descargaron los datos más recientes desde PostgreSQL.');
                } else {
                  alert('Error al descargar: ' + (res.error || 'Error'));
                }
              }}
            >
              <RefreshCw size={17} />
            </button>
          )}

          {/* Indicador de WebSocket y Sincronización en Vivo (Foco de Estado y Catálogo de Colores) */}
          {(() => {
            const isSyncInProgress = syncStatus === 'saving' || isCloudLoading;
            const hasPendingChanges = hasPendingLocalChanges || offlineQueueCount > 0;
            const isWsConnecting = realtimeState === 'CONNECTING';

            const systemStatusState = isSyncInProgress
              ? 'SYNCING'
              : hasPendingChanges
              ? 'PENDING'
              : (realtimeState === 'DISCONNECTED' || syncStatus === 'error')
              ? 'DISCONNECTED'
              : isWsConnecting
              ? 'CONNECTING'
              : 'CONNECTED';

            return (
              <>
                <button 
                  type="button"
                  onClick={() => setShowColorCatalogModal(true)}
                  className="w-10 h-6 flex items-center justify-center relative cursor-pointer flex-shrink-0 bg-transparent border-0 p-0 hover:scale-125 transition-transform group"
                  title={
                    systemStatusState === 'SYNCING'
                      ? "🔵 Sincronizando con PostgreSQL... Haz clic para ver el catálogo de colores."
                      : systemStatusState === 'PENDING'
                      ? "🟠 Cambios pendientes guardados en este dispositivo. Haz clic para ver el catálogo de colores."
                      : systemStatusState === 'DISCONNECTED'
                      ? "🔴 Desconectado o error de red. Haz clic para ver el catálogo de colores."
                      : systemStatusState === 'CONNECTING'
                      ? "🟡 Conectando con el servidor... Haz clic para ver el catálogo de colores."
                      : "🟢 En línea y 100% sincronizado. Haz clic para ver el catálogo de colores."
                  }
                >
                  <span className="relative flex h-3.5 w-3.5 items-center justify-center">
                    {systemStatusState === 'SYNCING' ? (
                      <>
                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-blue-400 opacity-75"></span>
                        <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-blue-500 shadow-[0_0_12px_rgba(59,130,246,0.95)]"></span>
                      </>
                    ) : systemStatusState === 'PENDING' ? (
                      <>
                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-orange-400 opacity-75"></span>
                        <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-orange-500 shadow-[0_0_12px_rgba(249,115,22,0.95)]"></span>
                      </>
                    ) : systemStatusState === 'DISCONNECTED' ? (
                      <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-rose-500 shadow-[0_0_10px_rgba(244,63,94,0.8)]"></span>
                    ) : systemStatusState === 'CONNECTING' ? (
                      <>
                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-yellow-400 opacity-75"></span>
                        <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-yellow-400 shadow-[0_0_10px_rgba(250,204,21,0.8)]"></span>
                      </>
                    ) : (
                      <>
                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                        <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500 shadow-[0_0_10px_rgba(16,185,129,0.9)]"></span>
                      </>
                    )}
                  </span>
                </button>

                {/* Badge de versión actual (Visible para todos los usuarios) */}
                <button 
                  type="button"
                  onClick={() => setShowColorCatalogModal(true)}
                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold font-mono border text-center tracking-tighter flex-shrink-0 transition-colors cursor-pointer ${
                    systemStatusState === 'SYNCING'
                      ? 'bg-blue-500/20 text-blue-300 border-blue-500/40 hover:bg-blue-500/30'
                      : systemStatusState === 'PENDING'
                      ? 'bg-orange-500/20 text-orange-300 border-orange-500/40 hover:bg-orange-500/30'
                      : systemStatusState === 'DISCONNECTED'
                      ? 'bg-rose-500/20 text-rose-300 border-rose-500/40 hover:bg-rose-500/30'
                      : systemStatusState === 'CONNECTING'
                      ? 'bg-yellow-500/20 text-yellow-300 border-yellow-500/40 hover:bg-yellow-500/30'
                      : 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30 hover:bg-emerald-500/30'
                  }`} 
                  title="WMS Edison v1.3.7 - Haz clic para ver el catálogo de colores y estado del sistema"
                >
                  v1.3.7
                </button>
              </>
            );
          })()}

          {/* Botón Guardar en la Nube (Solo Administrador) */}
          {isAdmin && moduleConfig.cloudActions && (
            <button 
              className={`w-10 h-10 flex items-center justify-center rounded-lg flex-shrink-0 transition-all ${
                syncStatus === 'saving' 
                  ? 'animate-pulse text-blue-400 bg-blue-500/10' 
                  : syncStatus === 'saved' 
                  ? 'text-emerald-400 hover:bg-slate-800' 
                  : syncStatus === 'error'
                  ? 'text-rose-400 bg-rose-500/10 hover:bg-slate-800 ring-1 ring-rose-500/50'
                  : 'hover:bg-slate-800 text-slate-400'
              }`} 
              title={
                syncStatus === 'saving' 
                  ? "Subiendo cambios a la nube..." 
                  : syncStatus === 'saved'
                  ? "Guardado al día en la nube. Sincronizado con todos los celulares."
                  : syncStatus === 'error'
                  ? "Error de conexión temporal. Toca para forzar guardado en la nube."
                  : "Guardado automático activo. Toca para forzar respaldo en la nube."
              }
              onClick={async () => {
                const res = await saveToCloud();
                if (res.success) {
                  alert('¡Guardado en la nube exitoso!\nLos cambios se sincronizaron con todos los dispositivos.');
                } else {
                  alert(`No se pudo subir a la nube en este momento.\n${res.error ? `Motivo: ${res.error}\n` : ''}Tus datos siguen SEGUROS en la memoria de este celular. Puedes descargar una copia de seguridad con el botón de descarga.`);
                }
              }}
            >
              <CloudUpload size={20} />
            </button>
          )}

          {/* Botón de Respaldo de Emergencia Local (.JSON) (Solo Administrador) */}
          {isAdmin && moduleConfig.jsonActions && (
            <button 
              className="w-10 h-10 flex items-center justify-center hover:bg-slate-800 rounded-lg flex-shrink-0 text-slate-400 hover:text-amber-400 transition-colors" 
              title="Descargar copia de seguridad (.JSON) de tus racks al celular" 
              onClick={() => {
                const currentBranches = useStore.getState().branches;
                const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(currentBranches, null, 2));
                const downloadAnchor = document.createElement('a');
                const now = new Date();
                const dateTag = `${now.getFullYear()}${String(now.getMonth()+1).padStart(2,'0')}${String(now.getDate()).padStart(2,'0')}_${String(now.getHours()).padStart(2,'0')}${String(now.getMinutes()).padStart(2,'0')}`;
                downloadAnchor.setAttribute("href", dataStr);
                downloadAnchor.setAttribute("download", `respaldo_wms_bodega_${dateTag}.json`);
                document.body.appendChild(downloadAnchor);
                downloadAnchor.click();
                downloadAnchor.remove();
              }}
            >
              <Download size={19} />
            </button>
          )}

          {/* Botón para Restaurar / Importar Respaldo Local (.JSON) (Solo Administrador) */}
          {isAdmin && moduleConfig.jsonActions && (
            <label 
              className="w-10 h-10 flex items-center justify-center hover:bg-slate-800 rounded-lg flex-shrink-0 text-slate-400 hover:text-cyan-400 transition-colors cursor-pointer" 
              title="Restaurar racks desde archivo (.JSON)"
            >
              <Upload size={19} />
              <input 
                type="file" 
                accept=".json" 
                className="hidden" 
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  const reader = new FileReader();
                  reader.onload = (evt) => {
                    try {
                      const parsed = JSON.parse(evt.target?.result as string);
                      if (Array.isArray(parsed) && parsed.length > 0) {
                        useStore.setState({ branches: parsed, hasPendingLocalChanges: true });
                        scheduleAutoSave(500);
                        alert('¡Respaldo JSON cargado con éxito! Se sincronizará automáticamente con la nube.');
                      } else {
                        alert('El archivo seleccionado no tiene el formato de layout válido.');
                      }
                    } catch (err: any) {
                      alert('Error al leer el archivo JSON: ' + (err?.message || err));
                    }
                  };
                  reader.readAsText(file);
                  e.target.value = '';
                }}
              />
            </label>
          )}

          {/* Botón Cargar / Refrescar desde la Nube (Solo Administrador) */}
          {isAdmin && moduleConfig.cloudActions && (
            <button 
              className="w-10 h-10 flex items-center justify-center hover:bg-slate-800 rounded-lg flex-shrink-0 text-slate-400 hover:text-slate-200 transition-colors" 
              title="Cargar / Refrescar desde la Nube" 
              onClick={async () => {
                const store = useStore.getState();
                if (store.hasPendingLocalChanges) {
                  const proceed = window.confirm(
                    '⚠️ ATENCIÓN: Tienes modificaciones locales en este celular que aún no se han subido a la nube.\n\n' +
                    'Si descargas desde la nube ahora, tus cambios no guardados podrían ser reemplazados.\n\n' +
                    '¿Deseas descargar de la nube de todos modos?'
                  );
                  if (!proceed) return;
                }
                const res = await loadFromCloud({ force: true });
                if (res.success) {
                  alert('¡Datos cargados y sincronizados desde la nube exitosamente!');
                } else {
                  alert(`No se pudieron cargar los datos de la nube.\n${res.error ? `Detalle: ${res.error}` : 'Verifica tu conexión a internet.'}`);
                }
              }}
            >
              <CloudDownload size={20} />
            </button>
          )}

          {/* Botón Descargar APK Android (Visible para todos los usuarios) */}
          {(moduleConfig.apkDownload ?? true) && (
            <a
              href="/wms_cad_v1.3.7.apk"
              download="wms_cad_v1.3.7.apk"
              className="w-10 h-10 flex items-center justify-center hover:bg-slate-800 rounded-lg flex-shrink-0 text-slate-400 hover:text-emerald-400 transition-colors"
              title="Descargar App Android (APK v1.3.7) para pistolas lectoras y celulares"
            >
              <Smartphone size={20} />
            </a>
          )}

          {/* Botón de Engrane para Configuración, Matriz, Seguridad y Solicitudes de Clave (Unificado) */}
          <button 
            className={`w-10 h-10 flex items-center justify-center rounded-lg flex-shrink-0 relative active:scale-95 transition-all ${
              isAdmin && pendingPasswordRequestsCount > 0
                ? 'bg-amber-500/25 text-amber-300 hover:bg-amber-500/40 border border-amber-500/50 animate-pulse'
                : 'hover:bg-slate-800 text-slate-400 hover:text-amber-400 transition-colors'
            }`}
            title={
              isAdmin && pendingPasswordRequestsCount > 0
                ? `Panel de Configuración (${pendingPasswordRequestsCount} solicitudes pendientes de clave)`
                : "Panel de Configuración, Permisos y Seguridad"
            }
            onClick={() => setShowSettingsModal(true)}
          >
            <Settings size={20} />
            {isAdmin && pendingPasswordRequestsCount > 0 && (
              <span className="absolute -top-1 -right-1 bg-amber-500 text-slate-950 font-black text-[9px] w-4 h-4 rounded-full flex items-center justify-center shadow-md">
                {pendingPasswordRequestsCount}
              </span>
            )}
          </button>
        </div>
        <button className="w-10 h-10 flex items-center justify-center hover:bg-slate-800 rounded-lg flex-shrink-0 text-red-400 transition-colors md:mt-1" title="Cerrar Sesión" onClick={handleLogout}>
          <X size={20} />
        </button>
      </div>

      {/* Main Content */}
      <div className="flex-1 flex flex-col md:flex-row relative overflow-hidden min-w-0">
        {view === 'LAYOUT' ? (
          <>
            {/* Mobile Panel Toggle - Solo Administrador */}
            {isAdmin && (
              <button
                className="md:hidden absolute bottom-20 md:bottom-4 right-4 z-50 bg-blue-600 text-white p-3 rounded-full shadow-lg"
                onClick={() => setShowPanel(!showPanel)}
              >
                {showPanel ? <X size={24} /> : <Layers size={24} />}
              </button>
            )}
            
            {/* Context Panel Estructura - Solo Administrador */}
            {isAdmin && (
              <div className={`absolute md:relative z-40 h-full bg-slate-50 flex flex-col overflow-y-auto w-72 md:w-80 flex-shrink-0 transform transition-all duration-300 ${showPanel ? 'translate-x-0 border-r border-slate-200 p-3 md:ml-0' : '-translate-x-full md:translate-x-0 md:-ml-80 border-r-0 p-3 md:p-0'}`}>
              <div className="flex items-center justify-between mb-2">
                <h2 className="text-lg font-bold flex items-center gap-2">
                  <Layers size={20} /> Estructura
                </h2>
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => setShowSettingsModal(true)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition-colors"
                    title="Personalizar Módulos y Herramientas"
                  >
                    <Settings size={16} />
                  </button>
                  {isAdmin && (
                    <button 
                      onClick={() => setIsEditMode(!isEditMode)}
                      className={`flex items-center gap-1 px-2.5 py-1.5 rounded text-xs font-bold transition-colors ${
                        isEditMode ? 'bg-red-100 text-red-700 hover:bg-red-200' : 'bg-emerald-100 text-emerald-700 hover:bg-emerald-200'
                      }`}
                      title={isEditMode ? "Bloquear Plano (Modo Lectura)" : "Desbloquear Plano (Modo Edición)"}
                    >
                      {isEditMode ? <Unlock size={14} /> : <Lock size={14} />}
                      {isEditMode ? 'Desbloqueado' : 'Bloqueado'}
                    </button>
                  )}
                </div>
              </div>
              


              <div className="mb-2">
                <div className="flex justify-between items-center mb-1">
                  <label className="text-xs font-bold text-slate-500 uppercase">Sucursal</label>
                  {isAdmin && !userBranchScope && <button className="text-xs text-blue-600 hover:underline" onClick={() => addBranch("Nueva Sucursal")}>+ Agregar</button>}
                </div>
                <select 
                  className={`w-full p-1 border border-slate-300 rounded text-sm ${userBranchScope ? 'bg-slate-100 cursor-not-allowed opacity-70' : ''}`}
                  value={activeBranchId || ''}
                  onChange={(e) => setActiveBranch(e.target.value)}
                  disabled={!!userBranchScope}
                >
                  {branches.filter(b => !userBranchScope || b.id === userBranchScope).map(b => (
                    <option key={b.id} value={b.id}>{b.name}</option>
                  ))}
                </select>
              </div>

              <div className="mb-2">
                <div className="flex justify-between items-center mb-1">
                  <label className="text-xs font-bold text-slate-500 uppercase">Habitación</label>
                  {isAdmin && <button className="text-xs text-blue-600 hover:underline" onClick={() => { if(activeBranchId) addRoom(activeBranchId, activeLevel); }}>+ Agregar</button>}
                </div>
                <select 
                  className="w-full p-1 border border-slate-300 rounded text-sm"
                  value={activeRoomId || ''}
                  onChange={(e) => setActiveRoom(e.target.value)}
                >
                  {branches.find(b => b.id === activeBranchId)?.rooms.filter(r => (r.level || 0) === activeLevel).map(r => (
                    <option key={r.id} value={r.id}>{r.name}</option>
                  ))}
                </select>
              </div>

              {isAdmin && (
                <>
                  <div className="mt-2 border-t border-slate-200 pt-2">
                    <h3 className="text-sm font-bold mb-2">Herramientas</h3>
                    <div className="space-y-2">
                      <button 
                        className="w-full bg-indigo-100 text-indigo-700 rounded px-4 py-2 text-sm hover:bg-indigo-200 font-medium"
                        onClick={() => {
                          if(activeBranchId && activeRoomId) addArea(activeBranchId, activeRoomId);
                        }}
                      >
                        + Nueva Zona
                      </button>
                      <button 
                        className="w-full bg-blue-600 text-white rounded px-4 py-2 text-sm hover:bg-blue-700 font-medium"
                        onClick={() => {
                          if(activeBranchId && activeRoomId) addRack(activeBranchId, activeRoomId);
                        }}
                      >
                        + Nuevo Rack
                      </button>
                    </div>
                  </div>

                  {/* Properties Panel */}
                  {(() => {
                    if (!selectedShapeId) return null;
                    
                    let selectedType = '';
                    let selectedData: any = null;

                    for (const b of branches) {
                      if (b.id === selectedShapeId) { selectedType = 'BRANCH'; selectedData = b; break; }
                      for (const r of b.rooms) {
                        if (r.id === selectedShapeId) { selectedType = 'ROOM'; selectedData = r; break; }
                        for (const a of r.areas) {
                          if (a.id === selectedShapeId) { selectedType = 'AREA'; selectedData = a; break; }
                          const rack = a.racks.find(rack => rack.id === selectedShapeId);
                          if (rack) { selectedType = 'RACK'; selectedData = rack; break; }
                        }
                        if (selectedType) break;
                        const rack = r.racks.find(rack => rack.id === selectedShapeId);
                        if (rack) { selectedType = 'RACK'; selectedData = rack; break; }
                      }
                      if (selectedType) break;
                    }

                    if (!selectedData) return null;

                    if (selectedType === 'RACK') {
                      return (
                        <div className="mt-4 border-t border-slate-200 pt-4">
                          <div className="flex justify-between items-center mb-2">
                            <h3 className="text-sm font-bold text-blue-600">Propiedades del Rack</h3>
                            <div className="flex gap-2">
                              <button onClick={() => useStore.getState().setActiveRack(selectedData.id)} className="bg-blue-600 text-white px-2 py-1 rounded text-xs font-bold shadow hover:bg-blue-700" title="Ver Vista Frontal">
                                Abrir Frontal
                              </button>
                              <button onClick={() => useStore.getState().duplicateRack(selectedData.id)} className="text-blue-500 hover:text-blue-700 p-1" title="Duplicar Rack">
                                <Copy size={16} />
                              </button>
                              <button onClick={() => { if(confirm("¿Eliminar rack?")) deleteRack(selectedData.id) }} className="text-red-500 hover:text-red-700 p-1" title="Eliminar Rack">
                                <Trash2 size={16} />
                              </button>
                            </div>
                          </div>
                          <div className="space-y-2 text-sm">
                        <div>
                          <label className="block text-slate-500 mb-1">Nombre</label>
                          <input 
                            type="text" className="w-full p-1 border border-slate-300 rounded"
                            value={selectedData.name} onChange={e => updateRackProperties(selectedData.id, { name: e.target.value })}
                          />
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-slate-500 mb-1">Largo (cm)</label>
                            <input type="number" className="w-full p-1 border border-slate-300 rounded"
                              value={selectedData.width} onChange={e => updateRackProperties(selectedData.id, { width: Number(e.target.value) })} />
                          </div>
                          <div>
                            <label className="block text-slate-500 mb-1">Fondo (cm)</label>
                            <input type="number" className="w-full p-1 border border-slate-300 rounded"
                              value={selectedData.depth} onChange={e => updateRackProperties(selectedData.id, { depth: Number(e.target.value) })} />
                          </div>
                        </div>
                        <div className="flex items-center justify-between pt-2">
                           <span className="text-sm font-bold text-slate-600">Fijar Posición</span>
                           <button 
                             onClick={() => updateRackProperties(selectedData.id, { isLocked: !selectedData.isLocked })}
                             className={`px-3 py-1 rounded text-xs font-bold flex gap-1 items-center ${selectedData.isLocked ? 'bg-slate-200 text-slate-700' : 'bg-blue-100 text-blue-700'}`}
                           >
                             {selectedData.isLocked ? <Lock size={12}/> : <Unlock size={12}/>}
                             {selectedData.isLocked ? 'Bloqueado' : 'Móvil'}
                           </button>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-slate-500 mb-1">Filas (Niveles)</label>
                            <input type="number" min="1" className="w-full p-1 border border-slate-300 rounded"
                              value={selectedData.rows} onChange={e => updateRackProperties(selectedData.id, { rows: Number(e.target.value) })} />
                          </div>
                          <div>
                            <label className="block text-slate-500 mb-1">Columnas</label>
                            <input type="number" min="1" className="w-full p-1 border border-slate-300 rounded"
                              value={selectedData.cols} onChange={e => updateRackProperties(selectedData.id, { cols: Number(e.target.value) })} />
                          </div>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-slate-500 mb-1">Alto (cm)</label>
                            <input type="number" className="w-full p-1 border border-slate-300 rounded"
                              value={selectedData.height} onChange={e => updateRackProperties(selectedData.id, { height: Number(e.target.value) })} />
                          </div>
                          <div>
                            <label className="block text-slate-500 mb-1">Rotación (°)</label>
                            <input type="number" className="w-full p-1 border border-slate-300 rounded"
                              value={Math.round(selectedData.rotation)} onChange={e => updateRackProperties(selectedData.id, { rotation: Number(e.target.value) })} />
                          </div>
                        </div>
                        <div>
                           <label className="block text-slate-500 mb-1">Color (Opcional)</label>
                           <div className="flex gap-2 items-center">
                             <input 
                               type="color" className="p-0 border-0 w-10 h-10 rounded cursor-pointer"
                               value={selectedData.color && selectedData.color.startsWith('#') ? selectedData.color.slice(0, 7) : '#0f172a'} 
                               onChange={e => updateRackProperties(selectedData.id, { color: e.target.value })}
                             />
                             <span className="text-xs text-slate-400">Si lo dejas vacío, se coloreará según estatus o búsqueda.</span>
                           </div>
                        </div>
                        <div>
                          <label className="block text-slate-500 mb-1 font-semibold flex items-center gap-1">
                            <StickyNote size={12} className="text-amber-600" />
                            Notas del Rack
                          </label>
                          <textarea
                            rows={2}
                            placeholder="Ej. Mercancía pesada, área temporal..."
                            className="w-full p-2 text-xs border border-slate-300 rounded focus:ring-1 focus:ring-amber-500"
                            value={selectedData.notes || ''}
                            onChange={e => updateRackProperties(selectedData.id, { notes: e.target.value })}
                          />
                        </div>
                      </div>
                    </div>
                  );
                }

                if (selectedType === 'BRANCH' || selectedType === 'ROOM' || selectedType === 'AREA') {
                  const titles = { 'BRANCH': 'Terreno Principal', 'ROOM': 'Habitación', 'AREA': 'Zona' };
                  const colors = { 'BRANCH': 'text-slate-700', 'ROOM': 'text-emerald-600', 'AREA': 'text-purple-600' };
                  
                  const updateProps = (updates: any) => {
                    if (selectedType === 'BRANCH') updateBranchProperties(selectedData.id, updates);
                    if (selectedType === 'ROOM') updateRoomProperties(selectedData.id, updates);
                    if (selectedType === 'AREA') updateAreaProperties(selectedData.id, updates);
                  };

                  return (
                    <div className="mt-4 border-t border-slate-200 pt-4">
                      <div className="flex justify-between items-center mb-2">
                        <h3 className={`text-sm font-bold ${colors[selectedType as keyof typeof colors]}`}>Propiedades: {titles[selectedType as keyof typeof titles]}</h3>
                        {(selectedType === 'AREA' || selectedType === 'ROOM') && (
                          <button 
                            onClick={() => { 
                              if(confirm(`¿Eliminar ${titles[selectedType as keyof typeof titles]} y todo su contenido?`)) {
                                if (selectedType === 'AREA') deleteArea(selectedData.id);
                                if (selectedType === 'ROOM') deleteRoom(selectedData.id);
                              }
                            }} 
                            className="text-red-500 hover:text-red-700" 
                            title="Eliminar"
                          >
                            <Trash2 size={16} />
                          </button>
                        )}
                      </div>
                      <div className="space-y-2 text-sm">
                        <div>
                          <label className="block text-slate-500 mb-1">Nombre</label>
                          <input 
                            type="text" className="w-full p-1 border border-slate-300 rounded"
                            value={selectedData.name} onChange={e => updateProps({ name: e.target.value })}
                          />
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-slate-500 mb-1">Largo Total (cm)</label>
                            <input 
                              type="number" className="w-full p-1 border border-slate-300 rounded"
                              value={selectedData.width || 0} onChange={e => updateProps({ width: Number(e.target.value) })}
                            />
                          </div>
                          <div>
                            <label className="block text-slate-500 mb-1">Fondo Total (cm)</label>
                            <input 
                              type="number" className="w-full p-1 border border-slate-300 rounded"
                              value={selectedData.height || 0} onChange={e => updateProps({ height: Number(e.target.value) })}
                            />
                          </div>
                        </div>
                        {selectedType === 'ROOM' && (
                          <div>
                            <label className="block text-slate-500 mb-1 mt-1">Planta / Nivel</label>
                            <select 
                              className="w-full p-1 border border-slate-300 rounded text-sm"
                              value={selectedData.level || 0} 
                              onChange={e => updateProps({ level: Number(e.target.value) })}
                            >
                              <option value={0}>Planta Baja</option>
                              <option value={1}>1er Piso (Planta Alta)</option>
                              <option value={2}>2do Piso</option>
                            </select>
                          </div>
                        )}
                        {(selectedType === 'AREA' || selectedType === 'ROOM') && (
                          <div className="flex items-center justify-between pt-2">
                             <span className="text-sm font-bold text-slate-600">Fijar Posición</span>
                             <button 
                               onClick={() => updateProps({ isLocked: !selectedData.isLocked })}
                               className={`px-3 py-1 rounded text-xs font-bold flex gap-1 items-center ${selectedData.isLocked ? 'bg-slate-200 text-slate-700' : 'bg-blue-100 text-blue-700'}`}
                             >
                               {selectedData.isLocked ? <Lock size={12}/> : <Unlock size={12}/>}
                               {selectedData.isLocked ? 'Bloqueado' : 'Móvil'}
                             </button>
                          </div>
                        )}
                        {(selectedType === 'AREA' || selectedType === 'ROOM') && (
                          <div>
                             <label className="block text-slate-500 mb-1">Color de Fondo</label>
                             <div className="flex gap-2 items-center">
                               <input 
                                 type="color" className="p-0 border-0 w-10 h-10 rounded cursor-pointer"
                                 value={selectedData.color && selectedData.color.startsWith('#') ? selectedData.color.slice(0, 7) : '#ffffff'} 
                                 onChange={e => updateProps({ color: e.target.value })}
                               />
                               <span className="text-xs text-slate-400">Escoge un color. Se verá transparente automáticamente.</span>
                             </div>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                }

                return null;
              })()}
              </>
              )}

            </div>
            )}
            
            {/* Canvas */}
            <div className="flex-1 relative min-w-0">
              <LayoutEditor />

              {/* Floating Rack Contents Panel */}
              {(() => {
                if (!selectedShapeId) return null;
                let rack: any = null;
                for (const b of branches) {
                  for (const r of b.rooms) {
                    for (const a of r.areas) {
                      rack = a.racks.find(rack => rack.id === selectedShapeId);
                      if (rack) break;
                    }
                    if (rack) break;
                    rack = r.racks.find(rack => rack.id === selectedShapeId);
                    if (rack) break;
                  }
                  if (rack) break;
                }
                
                if (!rack) return null;

                return (
                  <RackBoxFloatingPanel 
                    rack={rack} 
                    isMinimized={isRackPanelMinimized} 
                    onToggleMinimize={() => setIsRackPanelMinimized(!isRackPanelMinimized)} 
                  />
                );
              })()}

              {/* Overlay Top Bar */}
              <div className="absolute top-4 left-4 right-4 flex flex-col xl:flex-row justify-between pointer-events-none gap-2 z-30 flex-wrap">
                <div className="hidden md:flex bg-white/90 backdrop-blur shadow-md rounded-lg p-2 px-4 gap-4 text-sm font-medium text-slate-600 pointer-events-auto flex-wrap">
                  {viewMode === 'DEFAULT' && (
                    <>
                      <div className="flex items-center gap-2"><span className="w-3 h-3 rounded-full bg-green-500"></span> Activo</div>
                      <div className="flex items-center gap-2"><span className="w-3 h-3 rounded-full bg-yellow-400"></span> Lento</div>
                      <div className="flex items-center gap-2"><span className="w-3 h-3 rounded-full bg-red-500"></span> Basura</div>
                      <div className="flex items-center gap-2"><span className="w-3 h-3 rounded-full bg-cyan-500"></span> Sin datos</div>
                    </>
                  )}
                  {viewMode === 'HEATMAP' && (
                    <>
                      <div className="flex items-center gap-2"><span className="w-3 h-3 rounded-full bg-blue-500"></span> Frío (0 mov)</div>
                      <div className="flex items-center gap-2"><span className="w-3 h-3 rounded-full bg-orange-400"></span> Tibio</div>
                      <div className="flex items-center gap-2"><span className="w-3 h-3 rounded-full bg-red-600"></span> Caliente (Max)</div>
                    </>
                  )}
                  {viewMode === 'EMPTY' && (
                    <>
                      <div className="flex items-center gap-2"><span className="w-3 h-3 rounded-full bg-green-500"></span> Espacio Vacío</div>
                      <div className="flex items-center gap-2"><span className="w-3 h-3 rounded-full bg-slate-300"></span> Ocupado</div>
                    </>
                  )}
                  {viewMode === 'UNKNOWN' && (
                    <>
                      <div className="flex items-center gap-2"><span className="w-3 h-3 rounded-full bg-cyan-500"></span> Código sin Descripción</div>
                      <div className="flex items-center gap-2"><span className="w-3 h-3 rounded-full bg-slate-300"></span> Con Datos / Vacío</div>
                    </>
                  )}
                  {viewMode === 'DISABLED' && (
                    <div className="flex items-center gap-2 text-slate-400 italic">Colores deshabilitados</div>
                  )}
                </div>
                {/* Right Side Controls */}
                <div className="flex gap-2 pointer-events-auto w-full md:w-auto flex-wrap md:flex-nowrap items-center">
                  {/* Selector de Sucursal para Ventas o Administrador */}
                  {!userBranchScope && branches.length > 1 && (
                    <select 
                      className="bg-white/90 backdrop-blur shadow-md rounded-lg p-2 text-xs md:text-sm font-bold text-slate-800 outline-none cursor-pointer flex-1 min-w-[130px] md:flex-none border border-slate-200"
                      value={activeBranchId || ''}
                      onChange={(e) => setActiveBranch(e.target.value)}
                      title="Seleccionar Sucursal"
                    >
                      {branches.map(b => (
                        <option key={b.id} value={b.id}>{b.name}</option>
                      ))}
                    </select>
                  )}
                  {/* Etiqueta de Sucursal Fija para Almacenes de otras plazas */}
                  {userBranchScope && (
                    <div className="bg-white/90 backdrop-blur shadow-md rounded-lg px-2.5 py-2 text-xs font-black text-slate-700 border border-slate-200 flex items-center gap-1.5 flex-1 min-w-[120px] md:flex-none">
                      <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0"></span>
                      <span className="truncate">{branches.find(b => b.id === userBranchScope)?.name || 'Mi Sucursal'}</span>
                    </div>
                  )}
                  {!isVentas && (
                    <select 
                      className="bg-white/90 backdrop-blur shadow-md rounded-lg p-2 text-xs md:text-sm font-bold text-slate-700 outline-none cursor-pointer flex-1 min-w-[130px] md:flex-none"
                      value={viewMode}
                      onChange={(e) => setViewMode(e.target.value as any)}
                    >
                      <option value="DEFAULT">Modo: Estándar</option>
                      <option value="HEATMAP">Modo: Movimientos (Calor)</option>
                      <option value="EMPTY">Filtro: Espacios Vacíos</option>
                      <option value="UNKNOWN">Filtro: Desconocidos</option>
                      <option value="DISABLED">Deshabilitar Colores</option>
                    </select>
                  )}
                  <select 
                    className="bg-white/90 backdrop-blur shadow-md rounded-lg p-2 text-xs md:text-sm font-bold text-slate-700 outline-none cursor-pointer flex-1 min-w-[100px] md:flex-none"
                    value={activeLevel || 0}
                    onChange={(e) => setActiveLevel(Number(e.target.value))}
                  >
                    <option value={0}>PB (Planta Baja)</option>
                    <option value={1}>PA (Planta Alta)</option>
                    <option value={2}>2do Piso</option>
                  </select>

                  {/* Search Bar */}
                  <div className="bg-white/90 backdrop-blur shadow-md rounded-lg p-1.5 flex items-center flex-1 min-w-[140px] md:w-auto gap-1">
                    <button
                      type="button"
                      onClick={() => setView('SEARCH')}
                      className="p-1 text-slate-500 hover:text-blue-600 rounded transition-colors"
                      title="Abrir buscador detallado de artículo (Ficha, Costo, Existencias y Ubicación)"
                    >
                      <Search size={16} />
                    </button>
                    <input 
                      id="main-search-input"
                      type="text" 
                      placeholder="Buscar Clave o Desc..."
                      className="bg-transparent border-none outline-none text-xs md:text-sm w-full min-w-0"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          setView('SEARCH');
                        }
                      }}
                    />
                    {searchQuery && (
                      <button 
                        onClick={() => {
                          setSearchQuery('');
                          useStore.getState().setSelectedShapeId(null);
                        }}
                        className="text-slate-400 hover:text-slate-600 p-0.5 rounded cursor-pointer"
                        title="Limpiar búsqueda"
                      >
                        <X size={14} />
                      </button>
                    )}
                    <button
                      onClick={() => setShowGlobalScanner(true)}
                      className="p-1 text-blue-600 hover:bg-blue-50 rounded transition-colors flex-shrink-0"
                      title="Escanear código de barras con cámara (Code 128)"
                    >
                      <Camera size={16} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setView('SEARCH')}
                      className="hidden sm:flex items-center gap-1 px-2 py-1 bg-blue-600 hover:bg-blue-500 text-white rounded-md text-[11px] font-bold shadow-xs transition-all active:scale-95 cursor-pointer ml-0.5"
                      title="Abrir Ficha Técnica y Existencias de este Artículo"
                    >
                      <Search size={11} />
                      <span>Ficha</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* User Profile Badge */}
              <div className="absolute bottom-4 left-20 z-40 bg-slate-900/90 backdrop-blur text-white px-4 py-2 rounded-full shadow-lg flex items-center gap-2 border border-slate-700 pointer-events-auto">
                <User size={16} className="text-blue-400" />
                <span className="font-bold text-sm">{currentUserRole}</span>
                <span className="text-slate-500">|</span>
                <span className="text-sm text-slate-300">
                  {userBranchScope 
                    ? branches.find(b => b.id === userBranchScope)?.name 
                    : 'Global'}
                </span>
              </div>
            </div>
          </>
        ) : view === 'DATA' ? (
          <div className="p-2 sm:p-4 md:p-6 w-full max-w-full bg-slate-50 overflow-y-auto overflow-x-hidden flex flex-col gap-2.5 sm:gap-4 pb-28 md:pb-6">
            {/* Top Bar: Title & Actions */}
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2.5 sm:gap-4 bg-white p-3 sm:p-4 rounded-xl border border-slate-200 shadow-2xs">
              <div>
                <h1 className="text-base sm:text-xl md:text-2xl font-bold text-slate-800 flex items-center gap-2">
                  <Package size={20} className="text-blue-600 sm:w-6 sm:h-6 shrink-0" />
                  <span>Catálogo de Artículos</span>
                </h1>
                <p className="text-[11px] sm:text-xs text-slate-500 mt-0.5 font-medium">
                  {articles.length.toLocaleString()} artículos registrados en el catálogo maestro
                </p>
              </div>
              <div className="grid grid-cols-3 sm:flex sm:flex-wrap gap-1.5 sm:gap-2 w-full sm:w-auto">
                {/* Reload Master Catalog Button */}
                <button
                  type="button"
                  disabled={isLoadingCatalog}
                  onClick={handleReloadCatalog}
                  className="px-2 sm:px-3.5 py-1.5 sm:py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] sm:text-xs md:text-sm flex items-center justify-center gap-1.5 shadow-2xs transition-colors cursor-pointer disabled:opacity-50"
                  title="Cargar el catálogo completo de 57,198 artículos de LUZ"
                >
                  <RefreshCw size={13} className={isLoadingCatalog ? 'animate-spin shrink-0' : 'shrink-0'} />
                  <span className="truncate">{isLoadingCatalog ? 'Cargando...' : 'Recargar'}</span>
                  <span className="hidden sm:inline font-mono text-[10px] bg-emerald-700/60 px-1 rounded">57k</span>
                </button>

                {/* Cloud Backup Button */}
                <button 
                  className={`px-2 sm:px-3.5 py-1.5 sm:py-2 rounded-lg cursor-pointer flex items-center justify-center gap-1.5 text-[11px] sm:text-xs md:text-sm font-bold transition-colors shadow-2xs ${useStore.getState().syncStatus === 'saving' ? 'bg-slate-200 text-slate-500' : 'bg-indigo-600 text-white hover:bg-indigo-700'}`}
                  onClick={async () => {
                    try {
                      const mod = await import('./utils/articleMetadataDb');
                      const photosSynced = await mod.syncLocalMetadataToCloud();
                      const queueRes = await flushOfflineQueueNow();
                      const cloudRes = await useStore.getState().saveToCloud();
                      if (cloudRes.success) {
                        alert(`¡Sincronización completada exitosamente!\n• ${photosSynced} fotos de artículos sincronizadas\n• ${queueRes.processed} movimientos de stock aplicados\n• Plano y celdas respaldados en la base de datos.`);
                      } else {
                        alert('Se sincronizaron las fotos locales, pero el plano reportó: ' + (useStore.getState().lastSyncError || 'Revisa tu conexión'));
                      }
                    } catch (e: any) {
                      alert('Error durante el respaldo: ' + (e?.message || e));
                    }
                  }}
                  title="Respaldar fotos, movimientos y layout en PostgreSQL"
                >
                  <CloudUpload size={13} className="shrink-0" /> 
                  <span className="truncate">{useStore.getState().syncStatus === 'saving' ? 'Subiendo...' : 'Respaldar'}</span>
                </button>

                {/* Import Excel Button */}
                <label 
                  className={`px-2 sm:px-3.5 py-1.5 sm:py-2 rounded-lg text-[11px] sm:text-xs md:text-sm font-bold flex items-center justify-center gap-1.5 shadow-2xs transition-colors cursor-pointer ${isImportingExcel ? 'bg-slate-300 text-slate-600 cursor-not-allowed' : 'bg-blue-600 hover:bg-blue-700 text-white'}`}
                  title="Cargar archivo de existencias teóricas del ERP para respaldo del Kardex (No modifica las existencias físicas en los racks)"
                >
                  {isImportingExcel ? <Loader2 size={13} className="animate-spin shrink-0" /> : <List size={13} className="shrink-0" />}
                  <span className="truncate">{isImportingExcel ? 'Cargando...' : 'Existencias'}</span>
                  <input 
                    type="file" 
                    accept=".xlsx, .xls, .csv" 
                    disabled={isImportingExcel}
                    className="hidden" 
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (file) {
                        await handleExcelImport(file);
                        e.target.value = '';
                      }
                    }} 
                  />
                </label>
              </div>
            </div>

            {/* Filter & Search Bar */}
            <div className="bg-white p-3 sm:p-3.5 rounded-xl border border-slate-200 shadow-2xs flex flex-col gap-2.5 sm:gap-3">
              <div className="flex flex-col sm:flex-row gap-2.5 sm:gap-3 items-stretch sm:items-center justify-between">
                <div className="relative w-full sm:w-80 md:w-96">
                  <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    placeholder="Buscar código, descripción, proveedor..."
                    value={articleSearch}
                    onChange={(e) => setArticleSearch(e.target.value)}
                    className="w-full pl-8 pr-8 py-1.5 sm:py-2 text-xs md:text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 bg-slate-50 focus:bg-white"
                  />
                  {articleSearch && (
                    <button 
                      onClick={() => setArticleSearch('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      <X size={14} />
                    </button>
                  )}
                </div>

                {/* Quick Action Toggles & View Mode Switch */}
                <div className="flex items-center justify-between sm:justify-end gap-2 w-full sm:w-auto flex-wrap">
                  <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 shrink-0 flex-nowrap">
                    {/* Omitir Refacciones Button */}
                    <button
                      type="button"
                      onClick={() => setOmitRefacciones(prev => !prev)}
                      className={`shrink-0 px-2 sm:px-2.5 py-1 sm:py-1.5 rounded-lg text-[11px] sm:text-xs font-bold flex items-center gap-1 transition-all cursor-pointer border shadow-2xs whitespace-nowrap ${
                        omitRefacciones
                          ? 'bg-red-600 text-white border-red-700 ring-2 ring-red-400/50'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                      title="Omitir artículos clasificados como refacciones"
                    >
                      <span>🚫 Omitir Refac.</span>
                      {omitRefacciones && <span className="bg-red-800 text-[9px] px-1 rounded text-white">ON</span>}
                    </button>

                    {/* Omitir Títulos y Guiones (T, G) */}
                    <button
                      type="button"
                      onClick={() => setOmitTitlesAndDashes(prev => !prev)}
                      className={`shrink-0 px-2 sm:px-2.5 py-1 sm:py-1.5 rounded-lg text-[11px] sm:text-xs font-bold flex items-center gap-1 transition-all cursor-pointer border shadow-2xs whitespace-nowrap ${
                        omitTitlesAndDashes
                          ? 'bg-slate-800 text-white border-slate-900 ring-2 ring-slate-400/50'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                      title="Omitir renglones de títulos (T) y guiones (G)"
                    >
                      <span>Omitir (T, G)</span>
                      {omitTitlesAndDashes && <span className="bg-slate-600 text-[9px] px-1 rounded text-white">ON</span>}
                    </button>

                    {/* Omitir Sin Existencia (@) */}
                    <button
                      type="button"
                      onClick={() => setOmitNoStockCode(prev => !prev)}
                      className={`shrink-0 px-2 sm:px-2.5 py-1 sm:py-1.5 rounded-lg text-[11px] sm:text-xs font-bold flex items-center gap-1 transition-all cursor-pointer border shadow-2xs whitespace-nowrap ${
                        omitNoStockCode
                          ? 'bg-rose-700 text-white border-rose-800 ring-2 ring-rose-400/50'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                      title="Omitir artículos con estatus @ (Sin existencia en Edison)"
                    >
                      <span>Omitir @</span>
                      {omitNoStockCode && <span className="bg-rose-900 text-[9px] px-1 rounded text-white">ON</span>}
                    </button>
                  </div>

                  {/* View Mode Toggle: Cards vs Table */}
                  <div className="flex items-center gap-1 bg-slate-100 p-0.5 rounded-lg border border-slate-200 shadow-2xs shrink-0">
                    <button
                      type="button"
                      onClick={() => setCatalogViewMode('cards')}
                      className={`flex items-center gap-1 px-2 py-1 rounded text-xs font-bold transition-all ${
                        catalogViewMode === 'cards' 
                          ? 'bg-blue-600 text-white shadow-2xs' 
                          : 'text-slate-600 hover:bg-slate-200'
                      }`}
                      title="Vista de Tarjetas (Recomendado para celular)"
                    >
                      <LayoutGrid size={13} />
                      <span className="hidden sm:inline">Tarjetas</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setCatalogViewMode('table')}
                      className={`flex items-center gap-1 px-2 py-1 rounded text-xs font-bold transition-all ${
                        catalogViewMode === 'table' 
                          ? 'bg-blue-600 text-white shadow-2xs' 
                          : 'text-slate-600 hover:bg-slate-200'
                      }`}
                      title="Vista de Tabla Completa"
                    >
                      <TableIcon size={13} />
                      <span className="hidden sm:inline">Tabla</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Filters Dropdown Row */}
              <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 pt-2 border-t border-slate-100 text-xs">
                {/* Almacén Filter */}
                <div className="flex items-center gap-1 text-slate-600">
                  <span className="font-semibold text-slate-500 shrink-0">Almacén:</span>
                  <select
                    value={warehouseFilter}
                    onChange={(e) => setWarehouseFilter(e.target.value)}
                    className="w-full border border-slate-200 rounded-lg px-2 py-1 text-xs bg-white text-slate-700 font-medium focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="ALL">Todos los Almacenes</option>
                    <option value="BODEGA">📦 Bodega (Maquinaria)</option>
                    <option value="FERRETERIA">🔧 Ferretería</option>
                    <option value="REFACCIONES">⚙️ Refacciones</option>
                    <option value="TALLER">🛠️ Taller</option>
                  </select>
                </div>

                {/* Estatus de Código Filter */}
                <div className="flex items-center gap-1 text-slate-600">
                  <span className="font-semibold text-slate-500 shrink-0">Estatus:</span>
                  <select
                    value={codeStatusFilter}
                    onChange={(e) => setCodeStatusFilter(e.target.value)}
                    className="w-full border border-slate-200 rounded-lg px-2 py-1 text-xs bg-white text-slate-700 font-medium focus:outline-none focus:ring-2 focus:ring-blue-500 truncate"
                  >
                    <option value="ALL">Todos los estatus</option>
                    <option value="ONLY_SPECIAL">Solo Especial</option>
                    <option value="NONE_OR_ACTIVE">Activo / Sin Estatus</option>
                    <option value="?">? - Otro proveedor</option>
                    <option value="¿">¿ - Emergencia</option>
                    <option value="{">&#123; - Modelo anterior</option>
                    <option value="@">@ - Sin existencia</option>
                    <option value="*">* - Descontinuado</option>
                    <option value="#"># - Armado Edison</option>
                    <option value="T">T - Título</option>
                    <option value="G">G - Guiones</option>
                  </select>
                </div>

                {/* General Status Filter */}
                <div className="flex items-center gap-1 text-slate-600">
                  <Filter size={13} className="text-slate-400 shrink-0" />
                  <select
                    value={articleStatusFilter}
                    onChange={(e) => setArticleStatusFilter(e.target.value)}
                    className="w-full border border-slate-200 rounded-lg px-2 py-1 text-xs bg-white text-slate-700 font-medium focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="ALL">Cualquier existencia</option>
                    <option value="WITH_STOCK">Con existencia (&gt; 0)</option>
                    <option value="ACTIVE">Activos</option>
                    <option value="OFFLINE">Descontinuados</option>
                    <option value="SLOW">Lento movimiento</option>
                    <option value="DAMAGED">Dañados</option>
                  </select>
                </div>

                {/* Page Size Selector */}
                <div className="flex items-center gap-1 text-slate-600 sm:ml-auto">
                  <span className="text-slate-400 shrink-0">Filas:</span>
                  <select
                    value={articlePageSize}
                    onChange={(e) => setArticlePageSize(Number(e.target.value))}
                    className="w-full border border-slate-200 rounded-lg px-2 py-1 text-xs bg-white text-slate-700 font-medium focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value={25}>25</option>
                    <option value={50}>50</option>
                    <option value={100}>100</option>
                    <option value={200}>200</option>
                  </select>
                </div>
              </div>
            </div>

            {/* List Container: Cards vs Table */}
            {catalogViewMode === 'cards' ? (
              <div className="flex flex-col gap-2">
                {paginatedArticles.length === 0 ? (
                  <div className="p-8 bg-white rounded-xl border border-slate-200 text-center text-slate-500 text-sm">
                    {articles.length === 0 ? (
                      <div className="flex flex-col items-center gap-3">
                        <Package size={36} className="text-slate-300" />
                        <p className="font-medium text-slate-600">No hay artículos cargados en memoria.</p>
                        <button
                          type="button"
                          onClick={handleReloadCatalog}
                          className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-semibold cursor-pointer shadow-sm"
                        >
                          Cargar Catálogo Maestro LUZ (57,198 artículos)
                        </button>
                      </div>
                    ) : (
                      <p className="italic">No se encontraron artículos que coincidan con la búsqueda o filtro.</p>
                    )}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 sm:gap-2.5">
                    {paginatedArticles.map((art: any) => {
                      const celayaStock = Number(art?.stock?.['CELAYA'] || 0);
                      const novoparkStock = Number(art?.stock?.['NOVOPARK'] || 0);
                      const totalCelaya = celayaStock + novoparkStock;

                      const leonStock = Number(art?.stock?.['LEON'] || 0);
                      const bodegaLeonStock = Number(art?.stock?.['BODEGA LEON'] || 0);
                      const totalLeon = leonStock + bodegaLeonStock;

                      const qroStock = Number(art?.stock?.['QRO'] || art?.stock?.['QUERETARO'] || 0);
                      const bodegaQroStock = Number(art?.stock?.['BODEGA QRO'] || art?.stock?.['BODEGA QUERETARO'] || 0);
                      const totalQro = qroStock + bodegaQroStock;

                      const totalStock = Number(art?.stock?.['EXISTENCIA'] ?? (totalCelaya + totalLeon + totalQro));
                      const statusDef = art.codeStatus ? CODE_STATUS_DEFINITIONS[art.codeStatus] : null;

                      const whType = art.warehouseType || (art.almacenCode === 'C' ? 'REFACCIONES' : art.almacenCode === 'B' ? 'BODEGA' : art.almacenCode === 'A' ? 'FERRETERIA' : 'GENERAL');
                      const whMeta = WAREHOUSE_TYPE_LABELS[whType as keyof typeof WAREHOUSE_TYPE_LABELS] || WAREHOUSE_TYPE_LABELS['GENERAL'];

                      return (
                        <div 
                          key={String(art?.id || Math.random())}
                          className="bg-white p-2.5 sm:p-3 rounded-xl border border-slate-200 shadow-2xs hover:border-slate-300 transition-all flex flex-col justify-between gap-1.5"
                        >
                          {/* Top Row: Clave + Badges + Stock */}
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                              <button
                                type="button"
                                onClick={() => useStore.getState().openArticle360(art.id)}
                                className="font-mono font-black text-slate-900 text-sm hover:text-blue-600 hover:underline flex items-center gap-1 cursor-pointer select-all"
                                title="Abrir Ficha Conectada 360°"
                              >
                                <span>{String(art?.id || '')}</span>
                                <span className="text-[9px] font-black bg-blue-100 text-blue-700 px-1 py-0.2 rounded border border-blue-200 shadow-2xs">
                                  360°
                                </span>
                              </button>

                              {statusDef && (
                                <button
                                  type="button"
                                  onClick={() => setSelectedStatusModalInfo({
                                    symbol: art.codeStatus,
                                    def: statusDef,
                                    articleId: art.id,
                                    description: art.description
                                  })}
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold border inline-flex items-center gap-0.5 cursor-pointer shadow-2xs ${statusDef.badgeBg} ${statusDef.badgeBorder}`}
                                  title={`${statusDef.label}\nObservaciones: ${statusDef.observations}`}
                                >
                                  <span>[{art.codeStatus}]</span>
                                  <span className="text-[9px] font-medium">{statusDef.label.split(' ')[0]}</span>
                                </button>
                              )}

                              {whMeta && (
                                <span className={`px-1.5 py-0.5 rounded text-[9px] font-semibold border ${whMeta.badgeClass}`}>
                                  {whMeta.icon} {whMeta.label.split(' ')[0]}
                                </span>
                              )}
                            </div>

                            <span className={`shrink-0 px-2 py-0.5 rounded-md font-mono font-black text-xs ${
                              totalStock > 0 ? 'bg-emerald-700 text-white shadow-2xs' : totalStock < 0 ? 'bg-rose-600 text-white' : 'bg-slate-100 text-slate-500 border border-slate-200'
                            }`} title="Existencia total del artículo">
                              {totalStock} pzas
                            </span>
                          </div>

                          {/* Description */}
                          <div className="text-xs text-slate-800 font-medium leading-snug break-words whitespace-normal">
                            {String(art?.description || art?.id || '-')}
                          </div>

                          {/* Branch Stocks Chips */}
                          <div className="flex items-center gap-1 flex-wrap pt-1.5 border-t border-slate-100 text-[10px] font-mono">
                            <span className={`px-1.5 py-0.5 rounded ${totalCelaya > 0 ? 'bg-blue-50 text-blue-800 font-bold border border-blue-200' : 'bg-slate-50 text-slate-400'}`}>
                              Celaya: {totalCelaya}
                            </span>
                            <span className={`px-1.5 py-0.5 rounded ${totalLeon > 0 ? 'bg-emerald-50 text-emerald-800 font-bold border border-emerald-200' : 'bg-slate-50 text-slate-400'}`}>
                              León: {totalLeon}
                            </span>
                            <span className={`px-1.5 py-0.5 rounded ${totalQro > 0 ? 'bg-amber-50 text-amber-800 font-bold border border-amber-200' : 'bg-slate-50 text-slate-400'}`}>
                              Qro: {totalQro}
                            </span>
                            {art?.provider && (
                              <span className="ml-auto text-slate-400 text-[9px] truncate max-w-[100px] font-sans" title={`Proveedor: ${art.provider}`}>
                                {art.provider}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : (
              <div className="bg-white shadow-xs rounded-xl border border-slate-200 overflow-hidden flex flex-col">
                <div className="overflow-x-auto w-full max-h-[62vh]">
                  <table className="w-full text-left border-collapse min-w-[950px]">
                    <thead className="sticky top-0 bg-slate-100 z-10 border-b border-slate-200 shadow-xs">
                      <tr>
                        <th className="p-2.5 font-semibold text-xs text-slate-700 w-32">Clave</th>
                        <th className="p-2.5 font-semibold text-xs text-slate-700 w-28 text-center">Estatus Cód.</th>
                        <th className="p-2.5 font-semibold text-xs text-slate-700 min-w-[220px]">Descripción</th>
                        <th className="p-2.5 font-semibold text-xs text-slate-700 w-28 text-center">Almacén</th>
                        <th className="p-2.5 font-semibold text-xs text-slate-700 w-28 text-right bg-blue-50/50">
                          Celaya <span className="block text-[10px] text-slate-400 font-normal">Tienda | Novo</span>
                        </th>
                        <th className="p-2.5 font-semibold text-xs text-slate-700 w-28 text-right bg-emerald-50/50">
                          León <span className="block text-[10px] text-slate-400 font-normal">Tienda | Bodega</span>
                        </th>
                        <th className="p-2.5 font-semibold text-xs text-slate-700 w-28 text-right bg-amber-50/50 hidden sm:table-cell">
                          Querétaro <span className="block text-[10px] text-slate-400 font-normal">Tienda | Bodega</span>
                        </th>
                        <th className="p-2.5 font-semibold text-xs text-slate-700 w-24 text-right">Existencia</th>
                        <th className="p-2.5 font-semibold text-xs text-slate-700 w-24 text-center hidden md:table-cell">Revisión</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {paginatedArticles.length === 0 ? (
                        <tr>
                          <td colSpan={9} className="p-8 text-center text-slate-500 text-sm">
                            {articles.length === 0 ? (
                              <div className="flex flex-col items-center gap-3">
                                <Package size={36} className="text-slate-300" />
                                <p className="font-medium text-slate-600">No hay artículos cargados en memoria.</p>
                                <button
                                  type="button"
                                  onClick={handleReloadCatalog}
                                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-semibold cursor-pointer shadow-sm"
                                >
                                  Cargar Catálogo Maestro LUZ (57,198 artículos)
                                </button>
                              </div>
                            ) : (
                              <p className="italic">No se encontraron artículos que coincidan con la búsqueda o filtro.</p>
                            )}
                          </td>
                        </tr>
                      ) : (
                        paginatedArticles.map((art: any) => {
                          const celayaStock = Number(art?.stock?.['CELAYA'] || 0);
                          const novoparkStock = Number(art?.stock?.['NOVOPARK'] || 0);
                          const totalCelaya = celayaStock + novoparkStock;

                          const leonStock = Number(art?.stock?.['LEON'] || 0);
                          const bodegaLeonStock = Number(art?.stock?.['BODEGA LEON'] || 0);
                          const totalLeon = leonStock + bodegaLeonStock;

                          const qroStock = Number(art?.stock?.['QRO'] || art?.stock?.['QUERETARO'] || 0);
                          const bodegaQroStock = Number(art?.stock?.['BODEGA QRO'] || art?.stock?.['BODEGA QUERETARO'] || 0);
                          const totalQro = qroStock + bodegaQroStock;

                          const totalStock = Number(art?.stock?.['EXISTENCIA'] ?? (totalCelaya + totalLeon + totalQro));
                          const statusDef = art.codeStatus ? CODE_STATUS_DEFINITIONS[art.codeStatus] : null;

                          const whType = art.warehouseType || (art.almacenCode === 'C' ? 'REFACCIONES' : art.almacenCode === 'B' ? 'BODEGA' : art.almacenCode === 'A' ? 'FERRETERIA' : 'GENERAL');
                          const whMeta = WAREHOUSE_TYPE_LABELS[whType as keyof typeof WAREHOUSE_TYPE_LABELS] || WAREHOUSE_TYPE_LABELS['GENERAL'];

                          return (
                            <tr key={String(art?.id || Math.random())} className="hover:bg-slate-50 transition-colors">
                              <td className="p-2.5 text-xs font-mono font-bold text-slate-900">
                                <button
                                  type="button"
                                  onClick={() => useStore.getState().openArticle360(art.id)}
                                  className="hover:text-blue-600 hover:underline flex items-center gap-1.5 cursor-pointer text-left font-mono font-bold"
                                  title="Abrir Ficha Conectada 360°"
                                >
                                  <span>{String(art?.id || '')}</span>
                                  <span className="text-[9px] font-black bg-blue-100 text-blue-700 px-1 py-0.2 rounded border border-blue-200 shadow-2xs">
                                    360°
                                  </span>
                                </button>
                              </td>

                              {/* Estatus de Código Badge */}
                              <td className="p-2.5 text-xs text-center">
                                {statusDef ? (
                                  <button
                                    type="button"
                                    onClick={() => setSelectedStatusModalInfo({
                                      symbol: art.codeStatus,
                                      def: statusDef,
                                      articleId: art.id,
                                      description: art.description
                                    })}
                                    className={`px-2 py-0.5 rounded text-[11px] font-bold border inline-flex items-center gap-1 cursor-pointer transition-transform hover:scale-105 shadow-2xs ${statusDef.badgeBg} ${statusDef.badgeBorder}`}
                                    title={`${statusDef.label}\nObservaciones: ${statusDef.observations}\n(Clic para ver detalle)`}
                                  >
                                    <span>{art.codeStatus}</span>
                                    <span className="hidden xl:inline text-[10px] font-medium truncate max-w-[80px]">
                                      {statusDef.label.split(' ')[0]}
                                    </span>
                                  </button>
                                ) : (
                                  <span className="text-[11px] text-slate-400 font-normal">Normal</span>
                                )}
                              </td>

                              {/* Descripción y Detalles */}
                              <td className="p-2.5 text-xs text-slate-800 font-medium">
                                <div className="break-words whitespace-normal leading-snug">
                                  {String(art?.description || art?.id || '-')}
                                </div>
                                <div className="flex items-center gap-2 mt-0.5 text-[10px] text-slate-400 font-normal">
                                  {art?.category && <span className="truncate max-w-[140px]">{art.category}</span>}
                                  {art?.provider && <span>• Prov: {art.provider}</span>}
                                </div>
                              </td>

                              {/* Tipo de Almacén Badge */}
                              <td className="p-2.5 text-xs text-center">
                                <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${whMeta.badgeClass}`}>
                                  {whMeta.icon} {whMeta.label.split(' ')[0]}
                                </span>
                              </td>

                              {/* Celaya (Tienda | Novopark) */}
                              <td className="p-2.5 text-xs text-right bg-blue-50/20">
                                <div className={`font-bold ${totalCelaya > 0 ? 'text-blue-800' : 'text-slate-400'}`}>
                                  {totalCelaya}
                                </div>
                                <div className="text-[10px] text-slate-500 font-mono">
                                  T: {celayaStock} | N: {novoparkStock}
                                </div>
                              </td>

                              {/* León (Tienda | Bodega) */}
                              <td className="p-2.5 text-xs text-right bg-emerald-50/20">
                                <div className={`font-bold ${totalLeon > 0 ? 'text-emerald-800' : 'text-slate-400'}`}>
                                  {totalLeon}
                                </div>
                                <div className="text-[10px] text-slate-500 font-mono">
                                  T: {leonStock} | B: {bodegaLeonStock}
                                </div>
                              </td>

                              {/* Querétaro (Tienda | Bodega) */}
                              <td className="p-2.5 text-xs text-right bg-amber-50/20 hidden sm:table-cell">
                                <div className={`font-bold ${totalQro > 0 ? 'text-amber-800' : 'text-slate-400'}`}>
                                  {totalQro}
                                </div>
                                <div className="text-[10px] text-slate-500 font-mono">
                                  T: {qroStock} | B: {bodegaQroStock}
                                </div>
                              </td>

                              {/* Existencia Total */}
                              <td className={`p-2.5 text-xs text-right font-bold ${
                                totalStock > 0 ? 'text-emerald-700' : totalStock < 0 ? 'text-rose-600 font-extrabold' : 'text-slate-400'
                              }`}>
                                {totalStock}
                              </td>

                              {/* Última Revisión */}
                              <td className="p-2.5 text-[11px] text-center text-slate-500 font-mono hidden md:table-cell">
                                {art?.lastRevision || '-'}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

              {/* Pagination Footer */}
              <div className="bg-white border border-slate-200 rounded-xl p-2.5 sm:p-3 shadow-2xs flex flex-col sm:flex-row items-center justify-between gap-2.5 text-xs text-slate-600">
                <div>
                  Mostrando{' '}
                  <span className="font-semibold text-slate-800">
                    {filteredArticles.length === 0 ? 0 : (articlePage - 1) * articlePageSize + 1}
                  </span>
                  {' '}-{' '}
                  <span className="font-semibold text-slate-800">
                    {Math.min(articlePage * articlePageSize, filteredArticles.length)}
                  </span>
                  {' '}de{' '}
                  <span className="font-semibold text-slate-800">
                    {filteredArticles.length.toLocaleString()}
                  </span>
                  {' '}artículos
                  {filteredArticles.length !== articles.length && (
                    <span className="text-slate-400 ml-1">
                      (filtrados de {articles.length.toLocaleString()} totales)
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={articlePage <= 1}
                    onClick={() => setArticlePage(1)}
                    className="p-1.5 rounded-md border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed text-slate-700 cursor-pointer"
                    title="Primera página"
                  >
                    <ChevronsLeft size={16} />
                  </button>
                  <button
                    type="button"
                    disabled={articlePage <= 1}
                    onClick={() => setArticlePage(prev => Math.max(1, prev - 1))}
                    className="p-1.5 rounded-md border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed text-slate-700 cursor-pointer"
                    title="Página anterior"
                  >
                    <ChevronLeft size={16} />
                  </button>
                  
                  <span className="px-3 py-1 font-semibold text-slate-800 bg-white border border-slate-200 rounded-md">
                    {articlePage} / {totalArticlePages}
                  </span>

                  <button
                    type="button"
                    disabled={articlePage >= totalArticlePages}
                    onClick={() => setArticlePage(prev => Math.min(totalArticlePages, prev + 1))}
                    className="p-1.5 rounded-md border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed text-slate-700 cursor-pointer"
                    title="Página siguiente"
                  >
                    <ChevronRight size={16} />
                  </button>
                  <button
                    type="button"
                    disabled={articlePage >= totalArticlePages}
                    onClick={() => setArticlePage(totalArticlePages)}
                    className="p-1.5 rounded-md border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed text-slate-700 cursor-pointer"
                    title="Última página"
                  >
                    <ChevronsRight size={16} />
                  </button>
                </div>
              </div>
          </div>
        ) : (
          <Suspense fallback={<div className="flex-1 flex items-center justify-center p-8 text-slate-500 text-sm font-medium">Cargando módulo...</div>}>
            {view === 'SCANNER' ? (
              <QuickScanOperatorView />
            ) : view === 'INVENTORY' ? (
              <InventoryList onNavigateToMap={() => setView('LAYOUT')} />
            ) : view === 'COUNT' ? (
              <DailyCycleCount />
            ) : view === 'ANALYZER' ? (
              <InventoryAnalyzer />
            ) : view === 'KARDEX' ? (
              <KardexView />
            ) : view === 'FINDINGS' ? (
              <FindingsView onImportTheoreticalStock={handleExcelImport} />
            ) : view === 'SPECIAL_AUDIT' ? (
              <ValleysAndSpecialOrdersView />
            ) : view === 'TIMELINE' ? (
              <KardexTimelineView standalone />
            ) : view === 'SEARCH' ? (
              <ArticleSearchView
                initialSku={searchQuery}
                onNavigateToCAD={(location, articleId) => {
                  setSearchQuery(articleId);
                  setActiveBranch(location.branchId);
                  setActiveRoom(location.roomId);
                  setActiveLevel(location.level);
                  useStore.getState().setSelectedShapeId(location.rackId);
                  useStore.getState().setActiveRack(null);
                  setView('LAYOUT');
                }}
                onOpenFrontal={(location, articleId) => {
                  useStore.getState().openRackWithArticleInspection({
                    rackId: location.rackId,
                    articleId: articleId,
                    cellRow: location.row,
                    cellCol: location.col,
                    branchId: location.branchId,
                    roomId: location.roomId,
                    roomLevel: location.level
                  });
                }}
              />
            ) : view === 'DESABASTO' ? (
              <StockoutAlertsView
                onNavigateToCAD={(location, articleId) => {
                  setSearchQuery(articleId);
                  setActiveBranch(location.branchId);
                  setActiveRoom(location.roomId);
                  setActiveLevel(location.level);
                  useStore.getState().setSelectedShapeId(location.rackId);
                  useStore.getState().setActiveRack(null);
                  setView('LAYOUT');
                }}
                onOpenFrontal={(location, articleId) => {
                  useStore.getState().openRackWithArticleInspection({
                    rackId: location.rackId,
                    articleId: articleId,
                    cellRow: location.row,
                    cellCol: location.col,
                    branchId: location.branchId,
                    roomId: location.roomId,
                    roomLevel: location.level
                  });
                }}
                onOpenArticleSearch={(sku) => {
                  setSearchQuery(sku);
                  setView('SEARCH');
                }}
              />
            ) : view === 'ERP_BRIDGE' ? (
              <ErpBridgeView
                onNavigateToCAD={(location, articleId) => {
                  setSearchQuery(articleId);
                  if (location.branchId) setActiveBranch(location.branchId);
                  if (location.roomId) setActiveRoom(location.roomId);
                  if (location.level !== undefined) setActiveLevel(location.level);
                  if (location.rackId) {
                    useStore.getState().setSelectedShapeId(location.rackId);
                    useStore.getState().setActiveRack(null);
                  }
                  setView('LAYOUT');
                }}
              />
            ) : null}
          </Suspense>
        )}
      </div>
      <Suspense fallback={null}>
        <RackFrontalView />
        {showGlobalScanner && (
          <CameraScanner
            title="Buscar Artículo por Código de Barras"
            onScan={(code) => {
              setSearchQuery(code);
              setShowGlobalScanner(false);
            }}
            onClose={() => setShowGlobalScanner(false)}
          />
        )}
      </Suspense>
      {pendingExcelFile && excelInspection && (
        <ExcelMappingModal
          file={pendingExcelFile}
          inspection={excelInspection}
          onConfirm={handleConfirmExcelMapping}
          onCancel={() => {
            setPendingExcelFile(null);
            setExcelInspection(null);
          }}
        />
      )}
      {selectedStatusModalInfo && (
        <div 
          className="fixed inset-0 z-[100] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          {...statusModalBackdropProps}
        >
          <div 
            className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-md w-full p-5 space-y-4 animate-scale-up"
            {...statusModalContentProps}
          >
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-3">
                <div className={`w-10 h-10 rounded-xl flex items-center justify-center text-lg font-black border ${selectedStatusModalInfo.def.badgeBg} ${selectedStatusModalInfo.def.badgeBorder}`}>
                  {selectedStatusModalInfo.symbol}
                </div>
                <div>
                  <h3 className="font-bold text-sm text-slate-800">
                    Estatus de Código: <span className="font-mono text-blue-600 font-extrabold">{selectedStatusModalInfo.symbol}</span>
                  </h3>
                  <p className="text-xs text-slate-500 font-medium truncate max-w-[220px]">
                    {selectedStatusModalInfo.articleId} {selectedStatusModalInfo.description ? `• ${selectedStatusModalInfo.description}` : ''}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setSelectedStatusModalInfo(null)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-100"
              >
                <X size={18} />
              </button>
            </div>

            <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200 space-y-2">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">Descripción Oficial</span>
                <p className="text-xs font-semibold text-slate-800 mt-0.5">
                  {selectedStatusModalInfo.def.label}
                </p>
              </div>

              {selectedStatusModalInfo.def.observations && (
                <div className="pt-2 border-t border-slate-200">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-amber-700 block flex items-center gap-1">
                    <ShieldAlert size={12} /> Observaciones Operativas
                  </span>
                  <p className="text-xs font-medium text-slate-700 mt-0.5 bg-amber-50/80 p-2 rounded-lg border border-amber-200">
                    {selectedStatusModalInfo.def.observations}
                  </p>
                </div>
              )}
            </div>

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => setSelectedStatusModalInfo(null)}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-white rounded-xl text-xs font-bold transition-all shadow-sm"
              >
                Entendido
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Picking Route Optimizer Modal */}
      {showPickingModal && (
        <Suspense fallback={null}>
          <PickingRouteModal
            isOpen={showPickingModal}
            onClose={() => setShowPickingModal(false)}
          />
        </Suspense>
      )}

      {/* Panel de Configuración de Módulos, Matriz, Seguridad y Solicitudes */}
      <ModuleSettingsModal
        isOpen={showSettingsModal}
        onClose={() => setShowSettingsModal(false)}
        config={moduleConfig}
        onSaveConfig={handleSaveModuleConfig}
        pendingRequestsCount={pendingPasswordRequestsCount}
        onRequestsUpdated={fetchPendingRequestsCount}
        userRole={currentUserRole || 'ADMIN'}
      />

      {/* Bandeja de Discrepancias Físicas & Auditoría */}
      <DiscrepancyModal
        isOpen={showDiscrepancyModal}
        onClose={() => setShowDiscrepancyModal(false)}
        userRole={currentUserRole || 'ADMIN'}
      />

      {/* Modal Administrador de Avisos de Desabasto Físico */}
      <AdminShortageReportsModal
        isOpen={showAdminShortageModal}
        onClose={() => {
          setShowAdminShortageModal(false);
          fetchPendingShortageCount().then(c => setPendingShortageCount(c));
        }}
        onNavigateToCAD={(branchId, rackName) => {
          setView('LAYOUT');
          setActiveBranch(branchId);
          const br = branches.find(b => b.id === branchId);
          if (br) {
            const rack = br.rooms?.flatMap(r => r.racks || []).find(rk => rk.name === rackName);
            if (rack) {
              useStore.getState().setSelectedShapeId(rack.id);
            }
          }
        }}
        onOpenFrontal={(branchId, rackName, _cellRow, _cellCol) => {
          setActiveBranch(branchId);
          const br = branches.find(b => b.id === branchId);
          if (br) {
            const rack = br.rooms?.flatMap(r => r.racks || []).find(rk => rk.name === rackName);
            if (rack) {
              useStore.getState().setActiveRack(rack.id);
            }
          }
        }}
      />

      {/* Ficha Conectada 360° para cualquier artículo de cualquier módulo */}
      <Suspense fallback={null}>
        <Article360Modal
          onNavigateToCAD={(loc) => {
            setView('LAYOUT');
            if (loc?.branchId) setActiveBranch(loc.branchId);
            if (loc?.roomId) setActiveRoom(loc.roomId);
            if (loc?.level !== undefined) setActiveLevel(loc.level);
            if (loc?.rackId) {
              const current360Sku = useStore.getState().openedArticle360Id;
              if (current360Sku) {
                useStore.getState().openRackWithArticleInspection({
                  rackId: loc.rackId,
                  articleId: current360Sku,
                  cellRow: loc.row,
                  cellCol: loc.col,
                  branchId: loc.branchId,
                  roomId: loc.roomId,
                  roomLevel: loc.level
                });
              } else {
                useStore.getState().setSelectedShapeId(loc.rackId);
                useStore.getState().setActiveRack(loc.rackId);
              }
            }
          }}
        />
      </Suspense>

      {/* Panel Administrador de Solicitudes de Contraseña (Solo Admin) */}
      <AdminPasswordRequestsModal
        isOpen={showAdminPasswordModal}
        onClose={() => setShowAdminPasswordModal(false)}
        onRequestsUpdated={fetchPendingRequestsCount}
      />

      {/* Modal Cambiar Mi Contraseña (Cualquier usuario logueado) */}
      <ChangeMyPasswordModal
        isOpen={showChangePasswordModal}
        onClose={() => setShowChangePasswordModal(false)}
      />

      {/* Centro de Diagnóstico y Estado del Sistema (WMS Live Sync & Telemetry) */}
      <SyncDiagnosticsModal
        isOpen={showSyncDiagnosticsModal}
        onClose={() => setShowSyncDiagnosticsModal(false)}
        onOpenColorCatalog={() => {
          setShowSyncDiagnosticsModal(false);
          setShowColorCatalogModal(true);
        }}
      />

      {/* Catálogo de Colores del Foco de Estado (Sincronización, Red y Telemetría) */}
      <SystemStatusColorCatalogModal
        isOpen={showColorCatalogModal}
        onClose={() => setShowColorCatalogModal(false)}
        onOpenAdvancedDiagnostics={() => {
          setShowColorCatalogModal(false);
          setShowSyncDiagnosticsModal(true);
        }}
      />
    </div>
  );
}

export default App;
