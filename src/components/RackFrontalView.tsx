import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { useStore } from '../store/useStore';
import { useAnalyzerStore } from '../store/useAnalyzerStore';
import { 
  X, Save, Plus, Trash2, ScanBarcode, Camera, Search, Info, 
  ArrowLeft, Minus, Edit2, Package, CheckCircle2,
  ArrowDown, ArrowDownUp, RotateCcw, GripVertical,
  AlertTriangle, Check, StickyNote, ShieldAlert, Printer,
  ArrowRightLeft, Tag, Layers, ChevronDown, Clock, Maximize2, Minimize2,
  ChevronLeft, ChevronRight, MapPin, Split, PackagePlus,
  ArrowLeftRight, MoveHorizontal, Settings2, EyeOff, ZoomIn, ZoomOut, Loader2
} from 'lucide-react';
import { CameraScanner } from './CameraScanner';
import { TransferModal } from './TransferModal';
import { RackBoxManagerModal } from './RackBoxManagerModal';
import { CellConfigurationModal } from './CellConfigurationModal';
import { ReportShortageModal } from './ReportShortageModal';
import { WarehouseMiniMap } from './WarehouseMiniMap';
import { UndoRedoControls } from './UndoRedoControls';
import { getCellCssGradient } from '../utils/rackColors';
import { CODE_STATUS_DEFINITIONS, WAREHOUSE_TYPE_LABELS } from '../utils/codeStatus';
import { printLocationLabels, printRackHeaderLabel, downloadLabelsZpl } from '../utils/barcodeGenerator';
import { fetchAllArticleMetadataSummaries, getArticleMetadata, saveArticleMetadata } from '../utils/articleMetadataDb';
import type { CellItem, CellLayoutNode } from '../types';
import { useModalClose } from '../hooks/useModalClose';
import { parseSubSlot, matchesSubSlot } from '../utils/subSlot';
import { getLeafSlots } from '../utils/cellLayoutTree';

// Helper to check if an article is unknown (no description / missing)
export const isArticleUnknown = (articleId?: string, art?: any) => {
  if (!articleId) return true;
  if (articleId === 'SIN-CODIGO' || articleId.startsWith('SIN-COD')) return false;
  if (!art) return true;
  if (!art.description) return true;
  const desc = String(art.description).trim();
  return desc === '' || desc === '-' || desc.toLowerCase() === 'desconocido' || desc.toLowerCase().includes('sin descripcion');
};


export const ARTICLE_NOTE_PRESETS = [
  '🏷️ Sin etiqueta',
  '📍 Ubicación auxiliar',
  '📦 Empaque dañado',
  '🔍 Por verificar',
  '⚠️ Conteo pendiente',
  '🔄 Muestra / Devolución',
  '🔒 Apartado'
];

export const RACK_NOTE_PRESETS = [
  '🔧 En mantenimiento',
  '⚠️ Mercancía pesada niveles 1-2',
  '📦 Área temporal de recepción',
  '🔒 Mercancía de alto valor',
  '💡 Iluminación deficiente'
];

// Helper to get color between blue (cold) and red (hot)
const getCellHeatmapColor = (value: number, max: number) => {
  if (max === 0 || value === 0) return 'bg-blue-300 border-blue-400';
  const ratio = Math.min(1, value / max);
  if (ratio < 0.2) return 'bg-cyan-300 border-cyan-400';
  if (ratio < 0.5) return 'bg-green-300 border-green-400';
  if (ratio < 0.8) return 'bg-yellow-300 border-yellow-400';
  if (ratio < 0.95) return 'bg-orange-400 border-orange-500 text-white';
  return 'bg-red-500 border-red-600 text-white';
};

export const RackFrontalView: React.FC = () => {
  const { 
    branches, 
    activeBranchId, 
    activeRackId, 
    setActiveRack, 
    setActiveBranch,
    setActiveRoom,
    articles, 
    updateCellItems, 
    updateRackProperties,
    searchQuery, 
    currentUserRole, 
    viewMode,
    openArticle360,
    targetInspectionArticleId,
    targetInspectionCell,
    targetArticleLocations,
    targetLocationIndex,
    setTargetLocationIndex,
    setTargetInspectionCell,
    clearTargetInspection,
    saveToCloud,
    loadFromCloud,
    syncStatus,
    hasPendingLocalChanges,
    isRealtimePaused,
    setRealtimePaused
  } = useStore();
  const [showMiniMap, setShowMiniMap] = useState<boolean>(true);
  const [isMiniMapExpanded, setIsMiniMapExpanded] = useState<boolean>(false);
  const isVentas = currentUserRole === 'VENTAS';
  const inventoryRecords = useAnalyzerStore(state => state.inventoryRecords);

  // Atajo de teclado Ctrl + S / Cmd + S para guardar instantáneamente cambios
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        saveToCloud().then(res => {
          if (res?.success) {
            showToastNotification('💾 Cambios guardados en la nube con éxito.');
          }
        });
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [saveToCloud]);

  const maxExits = useMemo(() => {
    return inventoryRecords.reduce((max, r) => Math.max(max, r.exits || 0), 0);
  }, [inventoryRecords]);

  const articleMap = useMemo(() => {
    const map = new Map<string, any>();
    if (!articles) return map;
    for (let i = 0; i < articles.length; i++) {
      const art = articles[i];
      if (art && art.id) {
        map.set(art.id.trim().toUpperCase(), art);
      }
    }
    return map;
  }, [articles]);

  const [selectedCell, setSelectedCell] = useState<{
    row: number; 
    col: number; 
    items: CellItem[]; 
    activeSubSlot?: string;
  } | null>(null);

  // For the active edit form of an item inside the selected cell
  const [editingItem, setEditingItem] = useState<{
    id?: string; 
    articleId?: string; 
    quantity?: number | string; 
    notes?: string; 
    registeredAt?: string;
    boxName?: string;
    subSlot?: string;
  } | null>(null);
  const [editingModalItem, setEditingModalItem] = useState<{
    id: string; 
    articleId: string; 
    originalArticleId?: string;
    movePhotosOnSave?: boolean;
    quantity: number | string; 
    notes?: string; 
    registeredAt?: string;
    boxName?: string;
    subSlot?: string;
  } | null>(null);
  const [isSavingModalItem, setIsSavingModalItem] = useState<boolean>(false);
  const [editModalError, setEditModalError] = useState<string | null>(null);
  const [showCellConfigModal, setShowCellConfigModal] = useState<boolean>(false);
  const [cellConfigModalTab, setCellConfigModalTab] = useState<'SUBDIVISIONS' | 'BOXES' | 'MERGE' | 'SHAPE'>('SUBDIVISIONS');
  const [isCompactInputMode, setIsCompactInputMode] = useState<boolean>(true);
  const [articlePhotoMap, setArticlePhotoMap] = useState<Map<string, string>>(new Map());
  const [hoveredCell, setHoveredCell] = useState<{ row: number; col: number } | null>(null);
  const [showRackNotesModal, setShowRackNotesModal] = useState(false);
  const [rackNotesDraft, setRackNotesDraft] = useState('');
  const [showPrintMenu, setShowPrintMenu] = useState(false);
  const [isMaximized, setIsMaximized] = useState<boolean>(false);
  const [rowDensity, setRowDensity] = useState<'compact' | 'normal' | 'expanded'>('normal');
  const [selectedBoxAssignment, setSelectedBoxAssignment] = useState<string>('');
  const [isBoxModalOpen, setIsBoxModalOpen] = useState(false);
  const [boxModalInitialBoxName, setBoxModalInitialBoxName] = useState<string | null>(null);
  const [boxModalCellCoord, setBoxModalCellCoord] = useState<{ row: number; col: number }>({ row: 0, col: 0 });
  const [selectedRange, setSelectedRange] = useState<{ startRow: number; startCol: number; endRow: number; endCol: number } | null>(null);
  const [rangeSelectMode, setRangeSelectMode] = useState<boolean>(false);

  const [showCamera, setShowCamera] = useState(false);
  const [showCatalogModal, setShowCatalogModal] = useState(false);
  const [catalogSearchText, setCatalogSearchText] = useState('');

  // Drag and drop & row management state
  const [reorderMode, setReorderMode] = useState(false);
  const [reorderSourceCell, setReorderSourceCell] = useState<{ row: number; col: number; items: any[] } | null>(null);
  const [showMoveModal, setShowMoveModal] = useState(false);
  const [moveTargetRow, setMoveTargetRow] = useState<number>(0);
  const [moveTargetCol, setMoveTargetCol] = useState<number>(0);
  const [showTransferModal, setShowTransferModal] = useState(false);
  const [transferSourceData, setTransferSourceData] = useState<{ cellId: string; articleId: string; quantity: number } | null>(null);

  const [draggedCell, setDraggedCell] = useState<{ row: number; col: number; items: any[] } | null>(null);
  const [dropTarget, setDropTarget] = useState<{ row: number; col: number } | null>(null);
  const [dragPosition, setDragPosition] = useState<{ x: number; y: number } | null>(null);

  // Drag and drop de artículos desde la barra lateral a cualquier celda del rack
  const [draggedSidebarArticle, setDraggedSidebarArticle] = useState<{
    sourceRow: number;
    sourceCol: number;
    item: CellItem;
  } | null>(null);
  const [sidebarArticleHoverCell, setSidebarArticleHoverCell] = useState<{ row: number; col: number } | null>(null);
  const [undoState, setUndoState] = useState<{ cells: any[]; message: string } | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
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

  // Resizer interactivo para la barra lateral (arrastrar para ensanchar o angostar)
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    try {
      const saved = localStorage.getItem('wms-rack-sidebar-width');
      if (saved) {
        const parsed = Number(saved);
        if (!isNaN(parsed) && parsed >= 260 && parsed <= 950) return parsed;
      }
    } catch {}
    return 420;
  });
  const [isResizingSidebar, setIsResizingSidebar] = useState<boolean>(false);
  const sidebarWidthRef = useRef<number>(sidebarWidth);
  sidebarWidthRef.current = sidebarWidth;

  const [isDesktop, setIsDesktop] = useState<boolean>(() => 
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true
  );

  useEffect(() => {
    const handleWindowResize = () => {
      setIsDesktop(window.innerWidth >= 768);
    };
    window.addEventListener('resize', handleWindowResize);
    return () => window.removeEventListener('resize', handleWindowResize);
  }, []);

  useEffect(() => {
    return () => {
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
  }, []);

  const handleResizerMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsResizingSidebar(true);
    const startX = e.clientX;
    const startWidth = sidebarWidthRef.current;

    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    const onMouseMove = (moveEvent: MouseEvent) => {
      const deltaX = startX - moveEvent.clientX;
      const maxAllowed = Math.min(950, Math.max(300, window.innerWidth - 320));
      const newWidth = Math.max(260, Math.min(maxAllowed, startWidth + deltaX));
      sidebarWidthRef.current = newWidth;
      setSidebarWidth(newWidth);
    };

    const onMouseUp = () => {
      setIsResizingSidebar(false);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      try {
        localStorage.setItem('wms-rack-sidebar-width', String(sidebarWidthRef.current));
      } catch {}
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  };

  const handleResizerTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length !== 1) return;
    setIsResizingSidebar(true);
    const startX = e.touches[0].clientX;
    const startWidth = sidebarWidthRef.current;

    const onTouchMove = (touchMoveEvent: TouchEvent) => {
      if (touchMoveEvent.touches.length !== 1) return;
      const deltaX = startX - touchMoveEvent.touches[0].clientX;
      const maxAllowed = Math.min(950, Math.max(300, window.innerWidth - 320));
      const newWidth = Math.max(260, Math.min(maxAllowed, startWidth + deltaX));
      sidebarWidthRef.current = newWidth;
      setSidebarWidth(newWidth);
    };

    const onTouchEnd = () => {
      setIsResizingSidebar(false);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
      try {
        localStorage.setItem('wms-rack-sidebar-width', String(sidebarWidthRef.current));
      } catch {}
    };

    window.addEventListener('touchmove', onTouchMove);
    window.addEventListener('touchend', onTouchEnd);
  };

  const handleResizerDoubleClick = () => {
    setSidebarWidth(420);
    sidebarWidthRef.current = 420;
    try {
      localStorage.setItem('wms-rack-sidebar-width', '420');
    } catch {}
    showToastNotification('Ancho de barra lateral restablecido a 420px.');
  };

  // Hook de cierre para el modal principal de Vista Frontal de Rack (LIFO)
  const handleCloseRackView = React.useCallback(() => {
    setActiveRack(null);
    clearTargetInspection();
  }, [setActiveRack, clearTargetInspection]);

  const { backdropProps: rackBackdropProps, contentProps: rackContentProps } = useModalClose({
    id: `rack-frontal-${activeRackId || 'main'}`,
    isOpen: Boolean(activeRackId),
    onClose: handleCloseRackView,
  });

  // Hooks de cierre para sub-modales internos de RackFrontalView
  const { backdropProps: rackNotesBackdropProps, contentProps: rackNotesContentProps } = useModalClose({
    id: `rack-notes-${activeRackId || 'main'}`,
    isOpen: showRackNotesModal,
    onClose: () => setShowRackNotesModal(false),
  });

  const { backdropProps: catalogBackdropProps, contentProps: catalogContentProps } = useModalClose({
    id: `rack-catalog-${activeRackId || 'main'}`,
    isOpen: showCatalogModal,
    onClose: () => setShowCatalogModal(false),
  });

  const { backdropProps: moveBackdropProps, contentProps: moveContentProps } = useModalClose({
    id: `rack-move-${activeRackId || 'main'}`,
    isOpen: Boolean(showMoveModal && selectedCell),
    onClose: () => setShowMoveModal(false),
  });

  const { backdropProps: editItemBackdropProps, contentProps: editItemContentProps } = useModalClose({
    id: `rack-edit-item-${activeRackId || 'main'}`,
    isOpen: Boolean(editingModalItem),
    onClose: () => setEditingModalItem(null),
  });

  const gridContainerRef = React.useRef<HTMLDivElement | null>(null);
  const holdTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const pointerStartRef = React.useRef<{ x: number; y: number; row: number; col: number; time: number } | null>(null);
  const isDraggingRef = React.useRef<boolean>(false);
  const startDragRef = React.useRef<any>(null);
  const executeMoveAndShiftRef = React.useRef<any>(null);
  const lastCellTapRef = React.useRef<{ time: number; row: number; col: number } | null>(null);

  // Floating MiniMap Horizontal Movement & Docking State (permite mover de lado a lado horizontalmente)
  const [miniMapSide, setMiniMapSide] = useState<'right' | 'left' | 'custom'>('right');
  const [miniMapPosX, setMiniMapPosX] = useState<number | null>(null);
  const [isDraggingMiniMap, setIsDraggingMiniMap] = useState<boolean>(false);
  const miniMapBoxRef = React.useRef<HTMLDivElement | null>(null);
  const rackGridWrapperRef = React.useRef<HTMLDivElement | null>(null);
  const miniMapDragStartRef = React.useRef<{ startX: number; initialLeft: number } | null>(null);

  // Auto-clamp horizontal position on resize
  React.useEffect(() => {
    const handleResize = () => {
      if (miniMapSide === 'custom' && miniMapPosX !== null && rackGridWrapperRef.current && miniMapBoxRef.current) {
        const containerW = rackGridWrapperRef.current.clientWidth;
        const boxW = miniMapBoxRef.current.offsetWidth;
        const maxLeft = Math.max(12, containerW - boxW - 12);
        if (miniMapPosX > maxLeft) {
          setMiniMapPosX(maxLeft);
        }
      }
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [miniMapSide, miniMapPosX]);

  // MiniMap Horizontal Pointer Drag Handlers (restringido estrictamente al eje horizontal)
  const handleMiniMapPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const target = e.target as HTMLElement;
    if (target.closest('button')) return;

    if (!miniMapBoxRef.current || !rackGridWrapperRef.current) return;

    const boxRect = miniMapBoxRef.current.getBoundingClientRect();
    const containerRect = rackGridWrapperRef.current.getBoundingClientRect();
    const currentLeft = boxRect.left - containerRect.left;

    miniMapDragStartRef.current = {
      startX: e.clientX,
      initialLeft: currentLeft
    };
    setIsDraggingMiniMap(true);
    setMiniMapSide('custom');
    setMiniMapPosX(currentLeft);

    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      // Fallback
    }
  };

  const handleMiniMapPointerMove = (e: React.PointerEvent) => {
    if (!isDraggingMiniMap || !miniMapDragStartRef.current || !miniMapBoxRef.current || !rackGridWrapperRef.current) return;

    const deltaX = e.clientX - miniMapDragStartRef.current.startX;
    const containerWidth = rackGridWrapperRef.current.clientWidth;
    const boxWidth = miniMapBoxRef.current.offsetWidth;
    const padding = 12;

    const minX = padding;
    const maxX = Math.max(padding, containerWidth - boxWidth - padding);

    const proposedLeft = miniMapDragStartRef.current.initialLeft + deltaX;
    const clampedLeft = Math.max(minX, Math.min(maxX, proposedLeft));

    setMiniMapPosX(clampedLeft);
  };

  const handleMiniMapPointerUp = (e: React.PointerEvent) => {
    if (!isDraggingMiniMap) return;
    setIsDraggingMiniMap(false);
    miniMapDragStartRef.current = null;

    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      // Fallback
    }

    if (!miniMapBoxRef.current || !rackGridWrapperRef.current) return;

    const containerWidth = rackGridWrapperRef.current.clientWidth;
    const boxWidth = miniMapBoxRef.current.offsetWidth;
    const currentLeft = miniMapPosX ?? (containerWidth - boxWidth - 12);
    const snapMargin = 40;

    if (currentLeft <= 12 + snapMargin) {
      setMiniMapSide('left');
      setMiniMapPosX(null);
    } else if (currentLeft >= containerWidth - boxWidth - 12 - snapMargin) {
      setMiniMapSide('right');
      setMiniMapPosX(null);
    }
  };

  const toggleMiniMapSide = () => {
    if (miniMapSide === 'left') {
      setMiniMapSide('right');
      setMiniMapPosX(null);
    } else if (miniMapSide === 'right') {
      setMiniMapSide('left');
      setMiniMapPosX(null);
    } else {
      if (!miniMapBoxRef.current || !rackGridWrapperRef.current) {
        setMiniMapSide('left');
        setMiniMapPosX(null);
        return;
      }
      const containerWidth = rackGridWrapperRef.current.clientWidth;
      const boxWidth = miniMapBoxRef.current.offsetWidth;
      const currentLeft = miniMapPosX ?? (containerWidth - boxWidth - 12);
      const midpoint = (containerWidth - boxWidth) / 2;

      if (currentLeft >= midpoint) {
        setMiniMapSide('left');
        setMiniMapPosX(null);
      } else {
        setMiniMapSide('right');
        setMiniMapPosX(null);
      }
    }
  };

  const getMiniMapFloatingStyle = (): React.CSSProperties => {
    const base: React.CSSProperties = {
      position: 'absolute',
      bottom: '12px',
      zIndex: 30,
      maxWidth: 'calc(100% - 24px)'
    };

    if (isDraggingMiniMap) {
      base.transition = 'none';
      base.left = `${miniMapPosX ?? 12}px`;
    } else if (miniMapSide === 'custom' && miniMapPosX !== null) {
      base.transition = 'left 0.25s ease-out';
      base.left = `${miniMapPosX}px`;
    } else if (miniMapSide === 'left') {
      base.transition = 'left 0.3s cubic-bezier(0.16, 1, 0.3, 1), right 0.3s cubic-bezier(0.16, 1, 0.3, 1)';
      base.left = '12px';
    } else {
      base.transition = 'left 0.3s cubic-bezier(0.16, 1, 0.3, 1), right 0.3s cubic-bezier(0.16, 1, 0.3, 1)';
      base.right = '12px';
    }

    return base;
  };

  // Escala de Zoom fluido y gestos táctiles de 2 dedos (Pinch to zoom) en el rack frontal
  const [gridZoom, setGridZoom] = useState<number>(1.0);
  const gridPinchRef = React.useRef<{ dist: number; startZoom: number } | null>(null);

  // Prevenir que el scroll del navegador interfiera con el gesto de pellizco de 2 dedos
  React.useEffect(() => {
    const el = gridContainerRef.current;
    if (!el) return;
    const onTouchMoveNative = (e: TouchEvent) => {
      if (e.touches.length >= 2 && e.cancelable) {
        e.preventDefault();
      }
    };
    el.addEventListener('touchmove', onTouchMoveNative, { passive: false });
    return () => {
      el.removeEventListener('touchmove', onTouchMoveNative);
    };
  }, []);

  const handleGridTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 2) {
      if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
      pointerStartRef.current = null;
      const t1 = e.touches[0];
      const t2 = e.touches[1];
      const dist = Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY);
      gridPinchRef.current = { dist: Math.max(10, dist), startZoom: gridZoom };
    }
  };

  const handleGridTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length === 2 && gridPinchRef.current) {
      if (e.cancelable) e.preventDefault();
      const t1 = e.touches[0];
      const t2 = e.touches[1];
      const currentDist = Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY);
      const factor = currentDist / gridPinchRef.current.dist;
      const nextZoom = Math.min(2.5, Math.max(0.4, Number((gridPinchRef.current.startZoom * factor).toFixed(2))));
      setGridZoom(nextZoom);
    }
  };

  const handleGridTouchEnd = (e: React.TouchEvent) => {
    if (e.touches.length < 2) {
      gridPinchRef.current = null;
    }
  };

  React.useEffect(() => {
    const handleWindowPointerMove = (e: PointerEvent) => {
      if (!pointerStartRef.current) return;
      const start = pointerStartRef.current;
      const dist = Math.hypot(e.clientX - start.x, e.clientY - start.y);

      if (!isDraggingRef.current) {
        if (reorderMode && dist > 10) {
          if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
          startDragRef.current?.(start.row, start.col, e.clientX, e.clientY);
        } else if (!reorderMode && dist > 15) {
          if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
        }
      }

      if (isDraggingRef.current) {
        setDragPosition({ x: e.clientX, y: e.clientY });

        // Auto-scroll container if dragging near edges
        if (gridContainerRef.current) {
          const rect = gridContainerRef.current.getBoundingClientRect();
          if (e.clientY < rect.top + 50) {
            gridContainerRef.current.scrollTop -= 8;
          } else if (e.clientY > rect.bottom - 50) {
            gridContainerRef.current.scrollTop += 8;
          }
        }

        const el = document.elementFromPoint(e.clientX, e.clientY);
        const cellEl = el?.closest('[data-cell-row]') as HTMLElement | null;
        if (cellEl) {
          const tr = parseInt(cellEl.getAttribute('data-cell-row') || '-1', 10);
          const tc = parseInt(cellEl.getAttribute('data-cell-col') || '-1', 10);
          if (tr >= 0 && tc >= 0) {
            setDropTarget({ row: tr, col: tc });
            return;
          }
        }
        setDropTarget(null);
      }
    };

    const handleWindowPointerUp = () => {
      if (holdTimerRef.current) {
        clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }

      if (isDraggingRef.current && pointerStartRef.current) {
        const source = pointerStartRef.current;
        setDropTarget(currentDrop => {
          if (currentDrop && (currentDrop.row !== source.row || currentDrop.col !== source.col)) {
            executeMoveAndShiftRef.current?.(source.row, source.col, currentDrop.row, currentDrop.col);
          }
          return null;
        });
        setDraggedCell(null);
        setDragPosition(null);
        isDraggingRef.current = false;
      }

      pointerStartRef.current = null;
    };

    window.addEventListener('pointermove', handleWindowPointerMove);
    window.addEventListener('pointerup', handleWindowPointerUp);
    window.addEventListener('pointercancel', handleWindowPointerUp);
    return () => {
      window.removeEventListener('pointermove', handleWindowPointerMove);
      window.removeEventListener('pointerup', handleWindowPointerUp);
      window.removeEventListener('pointercancel', handleWindowPointerUp);
    };
  }, [reorderMode]);

  React.useEffect(() => {
    if (!searchQuery) return;
    const branch = branches.find(b => b.id === activeBranchId);
    let rack: any;
    if (branch) {
      for (const r of branch.rooms) {
        for (const area of r.areas) {
          rack = area.racks.find(rk => rk.id === activeRackId);
          if (rack) break;
        }
        if (rack) break;
        rack = r.racks.find(rk => rk.id === activeRackId);
        if (rack) break;
      }
    }
    if (!rack) return;

    let foundMatch = false;
    const totalRows = rack.rows || rack.levels || 1;
    const totalCols = rack.cols || rack.columns || 1;
    for (let rIndex = 0; rIndex < totalRows; rIndex++) {
      for (let cIndex = 0; cIndex < totalCols; cIndex++) {
        const cell = rack.cells?.find((c: any) => c.row === rIndex && c.col === cIndex);
        if (!cell) continue;
        const cellItems = cell.items && cell.items.length > 0 ? cell.items : (cell.articleId ? [{id: Date.now().toString(), articleId: cell.articleId, quantity: cell.quantity || 1}] : []);
        const hasMatch = cellItems.some((i: any) => {
          const a = articleMap.get(i.articleId?.trim().toUpperCase());
          return i.articleId.toLowerCase().includes(searchQuery.toLowerCase()) || 
                (a && a.description && a.description.toLowerCase().includes(searchQuery.toLowerCase()));
        });
        if (hasMatch) {
          setSelectedCell({ row: rIndex, col: cIndex, items: cellItems });
          foundMatch = true;
          setTimeout(() => {
            const cellEl = gridContainerRef.current?.querySelector(`[data-cell-row="${rIndex}"][data-cell-col="${cIndex}"]`);
            if (cellEl) {
              cellEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }
          }, 120);
          break;
        }
      }
      if (foundMatch) break;
    }
  }, [searchQuery, activeRackId, branches, articles, activeBranchId]);

  // Restablecer scroll al inicio del rack cuando se abre o enfocar celda destino de inspección
  React.useEffect(() => {
    if (targetInspectionCell && gridContainerRef.current) {
      setTimeout(() => {
        const cellEl = gridContainerRef.current?.querySelector(`[data-cell-row="${targetInspectionCell.row}"][data-cell-col="${targetInspectionCell.col}"]`);
        if (cellEl) {
          cellEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 160);
    } else if (!searchQuery && gridContainerRef.current) {
      gridContainerRef.current.scrollTop = 0;
    }
  }, [activeRackId, searchQuery, targetInspectionCell]);

  // Derivar el rack actual de forma reactiva a partir de las ramas en el store
  const currentRack = React.useMemo(() => {
    if (!activeBranchId || !activeRackId) return null;
    const b = branches.find(br => br.id === activeBranchId);
    if (!b) return null;
    for (const r of b.rooms) {
      for (const area of r.areas) {
        const rk = area.racks.find(r => r.id === activeRackId);
        if (rk) return rk;
      }
      const rk = r.racks.find(r => r.id === activeRackId);
      if (rk) return rk;
    }
    return null;
  }, [branches, activeBranchId, activeRackId]);

  // Sincronizar automáticamente selectedCell si otro dispositivo edita la celda en tiempo real (WebSocket)
  React.useEffect(() => {
    if (!selectedCell || !currentRack) return;
    const storeState = useStore.getState();
    // Proteger cambios locales o guardado en curso para que NUNCA se revierta lo que el usuario está editando
    if (storeState.hasPendingLocalChanges || storeState.syncStatus === 'saving') return;

    const cellInRack = currentRack.cells?.find((c: any) => c.row === selectedCell.row && c.col === selectedCell.col);
    if (cellInRack) {
      const stableId = cellInRack.id || `c-${cellInRack.row}-${cellInRack.col}-legacy-0`;
      const liveItems = cellInRack.items && cellInRack.items.length > 0 
        ? cellInRack.items 
        : (cellInRack.articleId ? [{ id: stableId, articleId: cellInRack.articleId, quantity: cellInRack.quantity || 1 }] : []);
      const prevStr = JSON.stringify(selectedCell.items || []);
      const liveStr = JSON.stringify(liveItems);
      if (prevStr !== liveStr) {
        setSelectedCell(prev => prev ? { ...prev, items: liveItems } : null);
      }
    }
  }, [currentRack, selectedCell]);

  // Adaptar automáticamente la densidad según la cantidad de niveles/filas del rack
  React.useEffect(() => {
    if (currentRack && (currentRack.rows || 0) >= 9) {
      setRowDensity('compact');
    } else {
      setRowDensity('normal');
    }
  }, [currentRack?.id]);

  // Función reutilizable para cargar/refrescar miniaturas de fotos de artículos
  const refreshArticlePhotos = useCallback(async () => {
    try {
      const metaMap = await fetchAllArticleMetadataSummaries();
      const photoMap = new Map<string, string>();
      metaMap.forEach((meta, sku) => {
        if (meta.images && meta.images.length > 0 && meta.images[0]?.url) {
          photoMap.set(sku, meta.images[0].url);
        }
      });
      setArticlePhotoMap(photoMap);
    } catch (err) {
      console.warn('[RackFrontalView] Advertencia al cargar galería de fotos:', err);
    }
  }, []);

  // Cargar miniaturas al abrir o cambiar de rack
  useEffect(() => {
    refreshArticlePhotos();
  }, [activeRackId, refreshArticlePhotos]);

  // Actualizar miniatura al instante cuando cualquier celular/terminal suba o modifique una foto
  useEffect(() => {
    const handleMetaUpdated = async (e: any) => {
      const cleanId = e?.detail?.articleId ? String(e.detail.articleId).trim().toUpperCase() : '';
      if (!cleanId) return;

      const directUrl = e?.detail?.metadata?.images?.[0]?.url;
      if (directUrl) {
        setArticlePhotoMap(prev => {
          const next = new Map(prev);
          next.set(cleanId, directUrl);
          return next;
        });
        return;
      }

      try {
        const freshMeta = await getArticleMetadata(cleanId);
        if (freshMeta?.images && freshMeta.images.length > 0 && freshMeta.images[0]?.url) {
          setArticlePhotoMap(prev => {
            const next = new Map(prev);
            next.set(cleanId, freshMeta.images[0].url);
            return next;
          });
        } else if (freshMeta && (!freshMeta.images || freshMeta.images.length === 0)) {
          setArticlePhotoMap(prev => {
            const next = new Map(prev);
            next.delete(cleanId);
            return next;
          });
        }
      } catch { /* ignore */ }
    };

    window.addEventListener('wms:article-metadata-updated', handleMetaUpdated);
    return () => window.removeEventListener('wms:article-metadata-updated', handleMetaUpdated);
  }, []);

  const branch = useMemo(() => {
    if (!activeBranchId) return null;
    return branches.find(b => b.id === activeBranchId) || null;
  }, [branches, activeBranchId]);

  const { rack, foundRoom } = useMemo(() => {
    if (!branch || !activeRackId) {
      return { rack: null, foundRoom: null };
    }
    let foundRk: any = currentRack;
    let rm: any = null;
    for (const r of branch.rooms) {
      for (const area of r.areas) {
        const rk = area.racks.find(r => r.id === activeRackId);
        if (rk) { foundRk = rk; rm = r; break; }
      }
      if (foundRk && rm) break;
      const rk = r.racks.find(r => r.id === activeRackId);
      if (rk) { foundRk = rk; rm = r; break; }
    }
    return { rack: foundRk || null, foundRoom: rm || null };
  }, [branch, activeRackId, currentRack]);

  const currentSelectedCellRecord = useMemo(() => {
    if (!selectedCell || !rack?.cells) return null;
    return rack.cells.find((c: any) => c.row === selectedCell.row && c.col === selectedCell.col) || null;
  }, [selectedCell, rack?.cells]);

  const maxSubdivisionsInRack = useMemo(() => {
    if (!rack?.cells) return 1;
    return rack.cells.reduce((max: number, c: any) => Math.max(max, c.subdivisions || 1), 1);
  }, [rack?.cells]);

  const cellMinColWidth = Math.max(105, maxSubdivisionsInRack * 55);

  const selectionBounds = useMemo(() => {
    if (!selectedRange) {
      if (!selectedCell) return null;
      return {
        minRow: selectedCell.row,
        maxRow: selectedCell.row,
        minCol: selectedCell.col,
        maxCol: selectedCell.col,
        rowsCount: 1,
        colsCount: 1,
        isMulti: false
      };
    }
    const minRow = Math.min(selectedRange.startRow, selectedRange.endRow);
    const maxRow = Math.max(selectedRange.startRow, selectedRange.endRow);
    const minCol = Math.min(selectedRange.startCol, selectedRange.endCol);
    const maxCol = Math.max(selectedRange.startCol, selectedRange.endCol);
    const rowsCount = maxRow - minRow + 1;
    const colsCount = maxCol - minCol + 1;
    return {
      minRow,
      maxRow,
      minCol,
      maxCol,
      rowsCount,
      colsCount,
      isMulti: rowsCount > 1 || colsCount > 1
    };
  }, [selectedRange, selectedCell]);

  const isCellInSelection = (r: number, c: number) => {
    if (!selectionBounds) return false;
    return r >= selectionBounds.minRow && r <= selectionBounds.maxRow &&
           c >= selectionBounds.minCol && c <= selectionBounds.maxCol;
  };

  const existingBoxNames = useMemo(() => {
    if (!selectedCell || !selectedCell.items) return [];
    const set = new Set<string>();
    selectedCell.items.forEach(i => {
      const name = i.boxName || i.boxId;
      if (name) set.add(name);
    });
    return Array.from(set);
  }, [selectedCell?.items]);

  // Datos del artículo inspeccionado y sus ubicaciones en la bodega
  const targetArticle = useMemo(() => {
    if (!targetInspectionArticleId) return null;
    return articleMap.get(targetInspectionArticleId.trim().toUpperCase()) || null;
  }, [targetInspectionArticleId, articleMap]);

  const activeArticleLocations = useMemo(() => {
    if (targetArticleLocations && targetArticleLocations.length > 0) {
      return targetArticleLocations;
    }
    if (!targetInspectionArticleId || !branch) return [];
    const found: Array<{
      rackId: string;
      rackName: string;
      roomName: string;
      roomId: string;
      roomLevel: number;
      branchId: string;
      cellRow: number;
      cellCol: number;
      quantity: number;
      locationLabel: string;
    }> = [];
    const cleanSku = targetInspectionArticleId.trim().toUpperCase();

    branch.rooms.forEach(r => {
      const allRacks = [...r.racks];
      r.areas.forEach(a => allRacks.push(...a.racks));

      allRacks.forEach(rk => {
        rk.cells?.forEach(c => {
          const items = c.items && c.items.length > 0
            ? c.items
            : (c.articleId ? [{ articleId: c.articleId, quantity: c.quantity || 1 }] : []);
          const match = items.find(i => i.articleId?.trim().toUpperCase() === cleanSku);
          if (match) {
            found.push({
              rackId: rk.id,
              rackName: rk.name,
              roomName: r.name,
              roomId: r.id,
              roomLevel: r.level || 0,
              branchId: branch.id,
              cellRow: c.row,
              cellCol: c.col,
              quantity: match.quantity || 1,
              locationLabel: `${rk.name} - F${c.row + 1} C${c.col + 1}`
            });
          }
        });
      });
    });
    return found;
  }, [targetArticleLocations, targetInspectionArticleId, branch]);

  // Set de otros racks con ubicaciones de este artículo (para destacar en el mini-mapa)
  const otherLocationRackIds = useMemo(() => {
    const set = new Set<string>();
    activeArticleLocations.forEach(loc => {
      if (loc.rackId !== rack?.id) {
        set.add(loc.rackId);
      }
    });
    return set;
  }, [activeArticleLocations, rack?.id]);

  // Ubicación actual activa en el navegador
  const currentLocIndex = useMemo(() => {
    if (!rack || !activeArticleLocations.length) return 0;
    const idx = activeArticleLocations.findIndex(l => 
      l.rackId === rack.id && 
      l.cellRow === (targetInspectionCell?.row ?? -1) && 
      l.cellCol === (targetInspectionCell?.col ?? -1)
    );
    return idx >= 0 ? idx : (targetLocationIndex ?? 0);
  }, [activeArticleLocations, rack?.id, targetInspectionCell, targetLocationIndex]);

  const goToLocation = (idx: number) => {
    if (idx < 0 || idx >= activeArticleLocations.length) return;
    const target = activeArticleLocations[idx];
    if (target.branchId && target.branchId !== activeBranchId) {
      setActiveBranch(target.branchId);
    }
    if (target.roomId && target.roomId !== foundRoom?.id) {
      setActiveRoom(target.roomId);
    }
    if (target.roomLevel !== undefined) {
      useStore.getState().setActiveLevel(target.roomLevel);
    }
    setTargetLocationIndex(idx);
    setTargetInspectionCell({ row: target.cellRow, col: target.cellCol });

    if (target.rackId !== rack.id) {
      setActiveRack(target.rackId);
    } else {
      const cellInRack = rack.cells?.find((c: any) => c.row === target.cellRow && c.col === target.cellCol);
      const cellItems = cellInRack?.items && cellInRack.items.length > 0
        ? cellInRack.items
        : (cellInRack?.articleId ? [{ id: Date.now().toString(), articleId: cellInRack.articleId, quantity: cellInRack.quantity || 1 }] : []);
      setSelectedCell({ row: target.cellRow, col: target.cellCol, items: cellItems });
      setTimeout(() => {
        const cellEl = gridContainerRef.current?.querySelector(`[data-cell-row="${target.cellRow}"][data-cell-col="${target.cellCol}"]`);
        if (cellEl) {
          cellEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 100);
    }
  };

  const handleNextLocation = () => {
    if (activeArticleLocations.length <= 1) return;
    const nextIdx = (currentLocIndex + 1) % activeArticleLocations.length;
    goToLocation(nextIdx);
  };

  const handlePrevLocation = () => {
    if (activeArticleLocations.length <= 1) return;
    const prevIdx = (currentLocIndex - 1 + activeArticleLocations.length) % activeArticleLocations.length;
    goToLocation(prevIdx);
  };

  // Selección automática de la celda de inspección al cargar el rack
  React.useEffect(() => {
    if (!targetInspectionCell || !rack) return;
    const { row, col } = targetInspectionCell;
    const cellInRack = rack.cells?.find((c: any) => c.row === row && c.col === col);
    if (cellInRack) {
      const liveItems = cellInRack.items && cellInRack.items.length > 0 
        ? cellInRack.items 
        : (cellInRack.articleId ? [{ id: `${Date.now()}`, articleId: cellInRack.articleId, quantity: cellInRack.quantity || 1 }] : []);
      setSelectedCell({ row, col, items: liveItems });
    }
  }, [targetInspectionCell, rack?.id]);

  if (!activeRackId || !rack) return null;

  const processScannedCode = async (code: string, qty: number = 1) => {
    if (!selectedCell || !rack) return;
    const cleanCode = code.trim().toUpperCase();
    if (!cleanCode) return;
    
    const nowIso = new Date().toISOString();
    const newItems = [...selectedCell.items];
    const isDivided = Boolean(
      (currentSelectedCellRecord?.subdivisions && currentSelectedCellRecord.subdivisions > 1) ||
      (currentSelectedCellRecord?.splitType && currentSelectedCellRecord.splitType !== 'none') ||
      currentSelectedCellRecord?.layoutTree
    );
    const subSlot = isDivided && selectedCell.activeSubSlot && selectedCell.activeSubSlot !== 'ALL'
      ? (currentSelectedCellRecord?.layoutTree ? selectedCell.activeSubSlot : parseSubSlot(selectedCell.activeSubSlot).key)
      : (isDivided ? (currentSelectedCellRecord?.layoutTree ? getLeafSlots(currentSelectedCellRecord.layoutTree)[0]?.id : '1') : undefined);
    const boxName = selectedBoxAssignment ? selectedBoxAssignment.trim() : undefined;
    const boxId = boxName ? boxName.toUpperCase().replace(/\s+/g, '-') : undefined;

    const existingIndex = newItems.findIndex(i => 
      i.articleId.trim().toUpperCase() === cleanCode &&
      (!subSlot || matchesSubSlot(i.subSlot, subSlot)) &&
      (!boxName || (i.boxName || i.boxId) === boxName)
    );
    
    if (existingIndex >= 0) {
      newItems[existingIndex] = {
        ...newItems[existingIndex],
        quantity: newItems[existingIndex].quantity + (qty || 1),
        registeredAt: nowIso
      };
    } else {
      newItems.push({
        id: Date.now().toString() + Math.random().toString(36).substring(7),
        articleId: cleanCode,
        quantity: qty || 1,
        registeredAt: nowIso,
        ...(subSlot ? { subSlot } : {}),
        ...(boxName ? { boxName, boxId } : {})
      });
    }
    
    updateCellItems(rack.id, selectedCell.row, selectedCell.col, newItems);
    setSelectedCell({...selectedCell, items: newItems});
  };

  const handleUpdateScannedItemQuantity = async (code: string, physicalQty: number) => {
    if (!selectedCell || !rack) return;
    const cleanCode = code.trim().toUpperCase();
    if (!cleanCode) return;

    const nowIso = new Date().toISOString();
    let newItems = [...selectedCell.items];
    const existingIndex = newItems.findIndex(i => i.articleId.trim().toUpperCase() === cleanCode);
    const validQty = Math.max(0, physicalQty);

    if (existingIndex >= 0) {
      newItems[existingIndex] = {
        ...newItems[existingIndex],
        quantity: validQty,
        registeredAt: nowIso
      };
    } else {
      newItems.push({
        id: Date.now().toString() + Math.random().toString(36).substring(7),
        articleId: cleanCode,
        quantity: validQty,
        registeredAt: nowIso
      });
    }

    updateCellItems(rack.id, selectedCell.row, selectedCell.col, newItems);
    setSelectedCell({ ...selectedCell, items: newItems });
  };

  const handleRemoveScannedCode = async (code: string) => {
    if (!selectedCell || !rack) return;
    const cleanCode = code.trim().toUpperCase();
    if (!cleanCode) return;

    const newItems = selectedCell.items.filter(i => i.articleId.trim().toUpperCase() !== cleanCode);
    updateCellItems(rack.id, selectedCell.row, selectedCell.col, newItems);
    setSelectedCell({ ...selectedCell, items: newItems });
  };

  const handleSaveSubdivision = async () => {
    if (!selectedCell || !editingItem) return;
    const cleanCode = (editingItem.articleId || '').trim().toUpperCase();
    if (!cleanCode) return;
    
    const qty = Number(editingItem.quantity);
    const validQuantity = !isNaN(qty) && qty >= 0 ? qty : 0;
    const itemId = editingItem.id || (Date.now().toString() + Math.random().toString(36).substring(7));
    
    const isNoCode = cleanCode === 'SIN-CODIGO' || cleanCode.startsWith('SIN-COD');
    let rawNote = editingItem.notes ? editingItem.notes.trim() : '';
    if (isNoCode && !rawNote) {
      rawNote = 'Artículo físico sin código identificador';
    }
    const itemNote = rawNote.length > 0 ? rawNote : undefined;

    const isDivided = Boolean(
      (currentSelectedCellRecord?.subdivisions && currentSelectedCellRecord.subdivisions > 1) ||
      (currentSelectedCellRecord?.splitType && currentSelectedCellRecord.splitType !== 'none') ||
      currentSelectedCellRecord?.layoutTree
    );
    const rawSlot = editingItem.subSlot || selectedCell.activeSubSlot;
    const activeSubSlot = isDivided && rawSlot && rawSlot !== 'ALL'
      ? (currentSelectedCellRecord?.layoutTree ? rawSlot : parseSubSlot(rawSlot).key)
      : (isDivided ? (currentSelectedCellRecord?.layoutTree ? getLeafSlots(currentSelectedCellRecord.layoutTree)[0]?.id : '1') : undefined);
    const boxName = editingItem.boxName || (selectedBoxAssignment ? selectedBoxAssignment.trim() : undefined);
    const boxId = boxName ? boxName.toUpperCase().replace(/\s+/g, '-') : undefined;

    const nowIso = new Date().toISOString();
    let newItems = [...selectedCell.items];
    const existingIndex = newItems.findIndex(i => i.id === itemId);
    if (existingIndex >= 0) {
      const updatedItem: any = {
        ...newItems[existingIndex],
        id: itemId,
        articleId: cleanCode,
        quantity: validQuantity,
        registeredAt: nowIso,
        ...(activeSubSlot ? { subSlot: activeSubSlot } : {}),
        ...(boxName ? { boxName, boxId } : {})
      };
      if (itemNote) {
        updatedItem.notes = itemNote;
      }
      newItems[existingIndex] = updatedItem;
    } else {
      // Para códigos estándar de catálogo, sumar cantidad si ya existe en la misma sub-celda y caja
      const sameCodeIndex = newItems.findIndex(i => {
        const matchesCode = i.articleId.trim().toUpperCase() === cleanCode;
        if (!matchesCode) return false;
        if (activeSubSlot && !matchesSubSlot(i.subSlot, activeSubSlot)) return false;
        if (boxName && (i.boxName || i.boxId) !== boxName) return false;
        if (isNoCode) {
          return (i.notes || '').trim().toLowerCase() === (itemNote || '').trim().toLowerCase();
        }
        return true;
      });

      if (sameCodeIndex >= 0) {
        const updatedItem: any = {
          ...newItems[sameCodeIndex],
          quantity: newItems[sameCodeIndex].quantity + validQuantity,
          registeredAt: nowIso
        };
        if (itemNote) {
          updatedItem.notes = itemNote;
        } else if (editingItem.notes !== undefined) {
          delete updatedItem.notes;
        }
        newItems[sameCodeIndex] = updatedItem;
      } else {
        const newItem: any = {
          id: itemId,
          articleId: cleanCode,
          quantity: validQuantity,
          registeredAt: nowIso,
          ...(activeSubSlot ? { subSlot: activeSubSlot } : {}),
          ...(boxName ? { boxName, boxId } : {})
        };
        if (itemNote) {
          newItem.notes = itemNote;
        }
        newItems.push(newItem);
      }
    }
    
    // Save to store immediately
    updateCellItems(rack.id, selectedCell.row, selectedCell.col, newItems);
    setSelectedCell({...selectedCell, items: newItems});
    setEditingItem(null);
  };

  const handleSaveModalItem = async () => {
    if (isSavingModalItem) return;
    if (!editingModalItem) return;
    if (!selectedCell || !rack) {
      setEditModalError('No hay una celda o rack activo seleccionado para guardar.');
      return;
    }
    const cleanCode = editingModalItem.articleId.trim().toUpperCase();
    if (!cleanCode) {
      setEditModalError('Ingresa un código de artículo válido.');
      return;
    }

    setEditModalError(null);
    setIsSavingModalItem(true);
    try {
      const qty = Number(editingModalItem.quantity);
      const validQuantity = !isNaN(qty) && qty >= 0 ? qty : 0;
      const isNoCode = cleanCode === 'SIN-CODIGO' || cleanCode.startsWith('SIN-COD');
      let rawNote = editingModalItem.notes ? editingModalItem.notes.trim() : '';
      if (isNoCode && !rawNote) {
        rawNote = 'Artículo físico sin código identificador';
      }
      const itemNote = rawNote.length > 0 ? rawNote : undefined;

      const nowIso = new Date().toISOString();
      const applyUpdates = (item: any) => {
        const updated: any = {
          ...item,
          id: item.id || editingModalItem.id || `item-${Date.now()}`,
          articleId: cleanCode,
          quantity: validQuantity,
          registeredAt: nowIso
        };
        if (itemNote) {
          updated.notes = itemNote;
        } else {
          delete updated.notes;
        }
        if (editingModalItem.boxName !== undefined) {
          if (typeof editingModalItem.boxName === 'string' && editingModalItem.boxName.trim()) {
            updated.boxName = editingModalItem.boxName.trim();
            updated.boxId = updated.boxName.toLowerCase().replace(/\s+/g, '-');
          } else {
            delete updated.boxName;
            delete updated.boxId;
          }
        }
        if (editingModalItem.subSlot !== undefined) {
          updated.subSlot = editingModalItem.subSlot;
        }
        return updated;
      };

      const currentItems = Array.isArray(selectedCell.items) ? selectedCell.items : [];
      let matched = false;
      let newItems = currentItems.map(item => {
        if (!matched && editingModalItem.id && item.id === editingModalItem.id) {
          matched = true;
          return applyUpdates(item);
        }
        return item;
      });

      // Fallback si el ID temporal fue regenerado por sincronización o celda legacy
      if (!matched) {
        const origUpper = (editingModalItem.originalArticleId || '').trim().toUpperCase();
        newItems = currentItems.map((item, idx) => {
          if (!matched && ((origUpper && item.articleId?.trim().toUpperCase() === origUpper) || (currentItems.length === 1 && idx === 0))) {
            matched = true;
            return applyUpdates(item);
          }
          return item;
        });
      }

      if (!matched) {
        newItems = [...currentItems, applyUpdates({ id: editingModalItem.id || `item-${Date.now()}` })];
      }

      // Transferir fotos del código anterior al nuevo si el usuario lo solicitó
      const originalCode = (editingModalItem.originalArticleId || '').trim().toUpperCase();
      if (editingModalItem.movePhotosOnSave && originalCode && originalCode !== cleanCode) {
        try {
          const [oldMeta, newMeta] = await Promise.all([
            getArticleMetadata(originalCode),
            getArticleMetadata(cleanCode)
          ]);
          if (oldMeta?.images && oldMeta.images.length > 0) {
            const existingNewImages = newMeta?.images || [];
            const seenUrls = new Set(existingNewImages.map(img => img.url));
            const mergedImages = [
              ...existingNewImages,
              ...oldMeta.images.filter(img => !seenUrls.has(img.url))
            ].slice(0, 5);

            await saveArticleMetadata({
              ...(newMeta || {}),
              article_id: cleanCode,
              images: mergedImages,
              notes: newMeta?.notes || oldMeta.notes,
              dimensions: newMeta?.dimensions || oldMeta.dimensions,
              technical_details: newMeta?.technical_details || oldMeta.technical_details,
              updated_at: nowIso
            });

            await saveArticleMetadata({
              ...oldMeta,
              article_id: originalCode,
              images: [],
              updated_at: nowIso
            });

            await refreshArticlePhotos();
          }
        } catch (photoErr) {
          console.warn('[handleSaveModalItem] Error moviendo fotos entre códigos:', photoErr);
        }
      }

      updateCellItems(rack.id, selectedCell.row, selectedCell.col, newItems);
      setSelectedCell({ ...selectedCell, items: newItems });
      useStore.getState().saveToCloud().catch(err => {
        console.warn('[handleSaveModalItem] Advertencia al sincronizar con la nube:', err);
      });
      setEditingModalItem(null);
      setEditModalError(null);
    } catch (err: any) {
      console.error('[handleSaveModalItem] Error al guardar artículo:', err);
      setEditModalError(err?.message || 'Ocurrió un error inesperado al guardar.');
    } finally {
      setIsSavingModalItem(false);
    }
  };

  const handleDeleteSubdivision = async (id: string) => {
    if (!selectedCell) return;
    const newItems = selectedCell.items.filter(i => i.id !== id);
    updateCellItems(rack.id, selectedCell.row, selectedCell.col, newItems);
    setSelectedCell({...selectedCell, items: newItems});
    useStore.getState().saveToCloud();
    if (editingModalItem?.id === id) {
      setEditingModalItem(null);
    }
  };

  const handleRemoveItemNote = async (itemId: string) => {
    if (!selectedCell || !rack) return;
    const newItems = selectedCell.items.map(i => {
      if (i.id === itemId) {
        const copy = { ...i };
        delete copy.notes;
        return copy;
      }
      return i;
    });
    updateCellItems(rack.id, selectedCell.row, selectedCell.col, newItems);
    setSelectedCell({ ...selectedCell, items: newItems });
    if (editingItem?.id === itemId) {
      setEditingItem({ ...editingItem, notes: '' });
    }
    if (editingModalItem?.id === itemId) {
      setEditingModalItem({ ...editingModalItem, notes: '' });
    }
  };

  const handleSetItemQuantity = (itemId: string, absoluteQty: number) => {
    if (!selectedCell || !rack) return;
    let newItems = [...selectedCell.items];
    const index = newItems.findIndex(i => i.id === itemId);
    if (index === -1) return;

    const nowIso = new Date().toISOString();
    const newQty = Math.max(0, isNaN(absoluteQty) ? 0 : absoluteQty);
    newItems[index] = { ...newItems[index], quantity: newQty, registeredAt: nowIso };
    updateCellItems(rack.id, selectedCell.row, selectedCell.col, newItems);
    setSelectedCell({ ...selectedCell, items: newItems });
  };

  const handleUpdateItemQuantity = async (itemId: string, delta: number) => {
    if (!selectedCell || !rack) return;
    let newItems = [...selectedCell.items];
    const index = newItems.findIndex(i => i.id === itemId);
    if (index === -1) return;

    const nowIso = new Date().toISOString();
    const newQty = Math.max(0, (newItems[index].quantity || 0) + delta);
    newItems[index] = { ...newItems[index], quantity: newQty, registeredAt: nowIso };
    updateCellItems(rack.id, selectedCell.row, selectedCell.col, newItems);
    setSelectedCell({ ...selectedCell, items: newItems });
  };

  const handlePrintAllRackLabels = () => {
    if (!rack || !branch) return;
    const labels = [];
    for (let r = 0; r < rack.rows; r++) {
      for (let c = 0; c < rack.cols; c++) {
        const foundCell = rack.cells?.find((cell: any) => cell.row === r && cell.col === c);
        const barcode = (foundCell as any)?.barcode_location || `LOC-${branch.id}-${rack.name}-R${r + 1}-C${c + 1}`;
        const firstItem = foundCell?.items?.[0];
        const artId = firstItem ? firstItem.articleId : foundCell?.articleId;
        const art = artId ? articleMap.get(artId.trim().toUpperCase()) : null;

        labels.push({
          barcodeLocation: barcode,
          branchName: branch.name,
          rackName: rack.name,
          row: r + 1,
          col: c + 1,
          articleId: artId || null,
          articleDescription: art?.description || null,
        });
      }
    }
    printLocationLabels(labels);
  };

  const handleDownloadRackZpl = () => {
    if (!rack || !branch) return;
    const labels = [];
    for (let r = 0; r < rack.rows; r++) {
      for (let c = 0; c < rack.cols; c++) {
        const foundCell = rack.cells?.find((cell: any) => cell.row === r && cell.col === c);
        const barcode = (foundCell as any)?.barcode_location || `LOC-${branch.id}-${rack.name}-R${r + 1}-C${c + 1}`;
        const firstItem = foundCell?.items?.[0];
        const artId = firstItem ? firstItem.articleId : foundCell?.articleId;
        const art = artId ? articleMap.get(artId.trim().toUpperCase()) : null;

        labels.push({
          barcodeLocation: barcode,
          branchName: branch.name,
          rackName: rack.name,
          row: r + 1,
          col: c + 1,
          articleId: artId || null,
          articleDescription: art?.description || null,
        });
      }
    }
    downloadLabelsZpl(labels, `rack_${rack.name}_zpl_etiquetas.zpl`);
    showToastNotification(`Descargado archivo ZPL con ${labels.length} etiquetas para impresora térmica Zebra.`);
  };

  const handlePrintHeaderLabel = () => {
    if (!rack || !branch) return;
    printRackHeaderLabel(rack.name, branch.name, foundRoom?.name);
  };

  const handlePrintFilledRackLabels = () => {
    if (!rack || !branch) return;
    const labels = [];
    for (let r = 0; r < rack.rows; r++) {
      for (let c = 0; c < rack.cols; c++) {
        const foundCell = rack.cells?.find((cell: any) => cell.row === r && cell.col === c);
        const firstItem = foundCell?.items?.[0];
        const artId = firstItem ? firstItem.articleId : foundCell?.articleId;
        if (!artId && (!foundCell?.items || foundCell.items.length === 0)) continue;

        const barcode = (foundCell as any)?.barcode_location || `LOC-${branch.id}-${rack.name}-R${r + 1}-C${c + 1}`;
        const art = artId ? articleMap.get(artId.trim().toUpperCase()) : null;

        labels.push({
          barcodeLocation: barcode,
          branchName: branch.name,
          rackName: rack.name,
          row: r + 1,
          col: c + 1,
          articleId: artId || null,
          articleDescription: art?.description || null,
        });
      }
    }
    if (labels.length === 0) {
      showToastNotification("No hay celdas con artículos asignados en este rack.");
      return;
    }
    printLocationLabels(labels);
  };

  const handlePrintSingleCellLabel = () => {
    if (!rack || !branch || !selectedCell) return;
    const foundCell = rack.cells?.find((cell: any) => cell.row === selectedCell.row && cell.col === selectedCell.col);
    const barcode = (foundCell as any)?.barcode_location || `LOC-${branch.id}-${rack.name}-R${selectedCell.row + 1}-C${selectedCell.col + 1}`;
    const firstItem = selectedCell.items?.[0];
    const artId = firstItem ? firstItem.articleId : (foundCell as any)?.articleId;
    const art = artId ? articleMap.get(artId.trim().toUpperCase()) : null;

    printLocationLabels([{
      barcodeLocation: barcode,
      branchName: branch.name,
      rackName: rack.name,
      row: selectedCell.row + 1,
      col: selectedCell.col + 1,
      articleId: artId || null,
      articleDescription: art?.description || null,
    }]);
  };

  const showToastNotification = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage(prev => prev === msg ? null : prev);
    }, 5500);
  };

  const handleDeleteCell = (row: number, col: number) => {
    if (!rack || isVentas) return;
    const currentCells = JSON.parse(JSON.stringify(rack.cells || []));
    let cell = currentCells.find((c: any) => c.row === row && c.col === col);
    
    // Check if cell has items or quantity
    const hasItems = cell && ((cell.items && cell.items.length > 0) || Boolean(cell.articleId));
    const itemsCount = cell?.items?.length || (cell?.articleId ? 1 : 0);
    const totalQty = cell?.items?.reduce((s: number, i: any) => s + (Number(i.quantity) || 0), 0) || Number(cell?.quantity) || 0;

    if (hasItems) {
      const confirmed = window.confirm(
        `⚠️ ADVERTENCIA: La celda Fila ${row + 1} - Columna ${col + 1} contiene ${itemsCount} artículo(s) (${totalQty} piezas en total).\n\n¿Estás seguro de que deseas eliminar esta celda? Los artículos serán desasignados del rack.`
      );
      if (!confirmed) return;
    }

    if (!cell) {
      cell = {
        id: `${rack.id}-${row}-${col}`,
        row,
        col,
        articleId: null,
        quantity: 0,
        items: [],
        disabled: true
      };
      currentCells.push(cell);
    } else {
      // If it was a merged parent, unmark children
      currentCells.forEach((c: any) => {
        if (c.mergedParentId === cell.id) {
          delete c.isMergedChild;
          delete c.mergedParentId;
        }
      });
      cell.disabled = true;
      cell.items = [];
      cell.articleId = null;
      cell.quantity = 0;
      cell.splitType = 'none';
      cell.subdivisions = 1;
      delete cell.colSpan;
      delete cell.rowSpan;
      delete cell.isMergedChild;
      delete cell.mergedParentId;
    }

    updateCellItems(rack.id, row, col, [], {
      disabled: true,
      subdivisions: 1,
      splitType: 'none'
    });
    setSelectedCell({
      row,
      col,
      items: [],
      activeSubSlot: undefined
    });
    showToastNotification(`Celda F${row + 1}-C${col + 1} eliminada.`);
    if (navigator.vibrate) navigator.vibrate([35]);
  };

  const handleRestoreCell = (row: number, col: number) => {
    if (!rack || isVentas) return;
    const currentCells = rack.cells || [];
    let cell = currentCells.find((c: any) => c.row === row && c.col === col);
    const existingItems = cell?.items || [];
    updateCellItems(rack.id, row, col, existingItems, {
      disabled: false
    });
    setSelectedCell({
      row,
      col,
      items: existingItems,
      activeSubSlot: undefined
    });
    showToastNotification(`Celda F${row + 1}-C${col + 1} restaurada y habilitada.`);
    if (navigator.vibrate) navigator.vibrate([30]);
  };

  const handleSplitCell = (row: number, col: number, splitType: 'vertical' | 'horizontal') => {
    if (!rack || isVentas) return;
    const currentCells = JSON.parse(JSON.stringify(rack.cells || []));
    const cell = ensureCellExists(currentCells, row, col, rack.id);

    // Assign existing items to subSlot 'A' by default
    let newItems = cell.items && cell.items.length > 0 ? [...cell.items] : [];
    if (newItems.length > 0) {
      newItems = newItems.map((i: any) => ({
        ...i,
        subSlot: i.subSlot || 'A'
      }));
    } else if (cell.articleId) {
      newItems = [{
        id: `${Date.now()}-a`,
        articleId: cell.articleId,
        quantity: cell.quantity || 1,
        subSlot: 'A'
      }];
    }

    updateCellItems(rack.id, row, col, newItems, {
      subdivisions: 2,
      splitType
    });
    setSelectedCell({
      row,
      col,
      items: newItems,
      activeSubSlot: 'A'
    });
    showToastNotification(`✅ Celda dividida en 2 (${splitType === 'vertical' ? 'Vertical ◫: Izq / Der' : 'Horizontal ⬒: Arriba / Abajo'}).`);
    if (navigator.vibrate) navigator.vibrate([30]);
  };

  const handleUnsplitCell = (row: number, col: number) => {
    if (!rack || isVentas) return;
    const currentCells = rack.cells || [];
    const cell = currentCells.find((c: any) => c.row === row && c.col === col);
    if (!cell) return;

    let newItems = cell.items ? [...cell.items] : [];
    newItems = newItems.map((i: any) => {
      const { subSlot, ...rest } = i;
      return rest;
    });

    updateCellItems(rack.id, row, col, newItems, {
      subdivisions: 1,
      splitType: 'none'
    });
    setSelectedCell({
      row,
      col,
      items: newItems,
      activeSubSlot: undefined
    });
    useStore.getState().saveToCloud();
    showToastNotification('División removida: celda unificada en 1 solo espacio.');
    if (navigator.vibrate) navigator.vibrate([30]);
  };

  const handleDropSidebarArticle = (
    draggedData: { sourceRow: number; sourceCol: number; item: CellItem },
    toRow: number,
    toCol: number
  ) => {
    if (!rack || isVentas) return;
    const { sourceRow, sourceCol, item } = draggedData;

    if (sourceRow === toRow && sourceCol === toCol) {
      return;
    }

    const currentCells = JSON.parse(JSON.stringify(rack.cells || []));
    let sourceCell = currentCells.find((c: any) => c.row === sourceRow && c.col === sourceCol);
    let destCell = currentCells.find((c: any) => c.row === toRow && c.col === toCol);

    if (!destCell) {
      destCell = {
        id: `${rack.id}-${toRow}-${toCol}`,
        row: toRow,
        col: toCol,
        articleId: null,
        quantity: 0,
        items: [],
        disabled: false
      };
      currentCells.push(destCell);
    }

    // 1. Quitar de la celda origen
    let updatedSourceItems: CellItem[] = [];
    if (sourceCell) {
      const origItems: CellItem[] = sourceCell.items && sourceCell.items.length > 0
        ? sourceCell.items
        : (sourceCell.articleId ? [{ id: `${Date.now()}-src`, articleId: sourceCell.articleId, quantity: sourceCell.quantity || 1 }] : []);
      updatedSourceItems = origItems.filter(it => it.id !== item.id);
      sourceCell.items = updatedSourceItems;
      if (updatedSourceItems.length > 0) {
        sourceCell.articleId = updatedSourceItems[0].articleId;
        sourceCell.quantity = updatedSourceItems[0].quantity;
      } else {
        sourceCell.articleId = null;
        sourceCell.quantity = 0;
      }
    }

    // 2. Agregar a la celda destino
    const destItems: CellItem[] = destCell.items && destCell.items.length > 0 
      ? [...destCell.items] 
      : (destCell.articleId ? [{ id: `${Date.now()}-dst`, articleId: destCell.articleId, quantity: destCell.quantity || 1 }] : []);

    const movedItem: CellItem = {
      ...item,
      id: `${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      registeredAt: new Date().toISOString()
    };
    destItems.push(movedItem);
    destCell.items = destItems;
    destCell.articleId = destItems[0].articleId;
    destCell.quantity = destItems[0].quantity;
    destCell.disabled = false;

    // Guardar cambios en el rack
    updateRackProperties(rack.id, { cells: currentCells });
    useStore.getState().saveToCloud();

    // Actualizar selectedCell para reflejar la celda origen sin el artículo movido
    if (selectedCell && selectedCell.row === sourceRow && selectedCell.col === sourceCol) {
      setSelectedCell({
        ...selectedCell,
        items: updatedSourceItems
      });
    }

    showToastNotification(`✅ Artículo ${item.articleId} movido a Celda F${toRow + 1}-C${toCol + 1}`);
    if (navigator.vibrate) navigator.vibrate([35]);
  };

  const handleSaveCellFromModal = (updatedCell: any) => {
    if (!rack || isVentas) return;
    updateCellItems(rack.id, updatedCell.row, updatedCell.col, updatedCell.items || [], {
      subdivisions: updatedCell.subdivisions,
      splitType: updatedCell.splitType,
      disabled: updatedCell.disabled,
      colSpan: updatedCell.colSpan,
      rowSpan: updatedCell.rowSpan,
      layoutTree: updatedCell.layoutTree
    });
    setSelectedCell({
      row: updatedCell.row,
      col: updatedCell.col,
      items: updatedCell.items || [],
      activeSubSlot: updatedCell.layoutTree ? 'ALL' : (updatedCell.subdivisions > 1 ? 'ALL' : undefined)
    });
    useStore.getState().saveToCloud();
    showToastNotification('✅ Celda y divisiones actualizadas.');
    if (navigator.vibrate) navigator.vibrate([25]);
  };

  const handleAddRowTop = () => {
    if (!rack || isVentas) return;
    const currentCells = JSON.parse(JSON.stringify(rack.cells || []));
    currentCells.forEach((c: any) => {
      c.row = (c.row ?? 0) + 1;
    });
    const newRows = (rack.rows || 1) + 1;
    updateRackProperties(rack.id, { rows: newRows, cells: currentCells });
    if (selectedCell) {
      setSelectedCell(prev => prev ? { ...prev, row: prev.row + 1 } : null);
    }
    showToastNotification('➕ Fila superior agregada al rack.');
    useStore.getState().saveToCloud();
    if (navigator.vibrate) navigator.vibrate([25]);
  };

  const handleAddRowBottom = () => {
    if (!rack || isVentas) return;
    const newRows = (rack.rows || 1) + 1;
    updateRackProperties(rack.id, { rows: newRows });
    showToastNotification('➕ Fila inferior agregada al rack.');
    useStore.getState().saveToCloud();
    if (navigator.vibrate) navigator.vibrate([25]);
  };

  const handleAddColLeft = () => {
    if (!rack || isVentas) return;
    const currentCells = JSON.parse(JSON.stringify(rack.cells || []));
    currentCells.forEach((c: any) => {
      c.col = (c.col ?? 0) + 1;
    });
    const newCols = (rack.cols || 1) + 1;
    updateRackProperties(rack.id, { cols: newCols, cells: currentCells });
    if (selectedCell) {
      setSelectedCell(prev => prev ? { ...prev, col: prev.col + 1 } : null);
    }
    showToastNotification('➕ Columna izquierda agregada al rack.');
    useStore.getState().saveToCloud();
    if (navigator.vibrate) navigator.vibrate([25]);
  };

  const handleAddColRight = () => {
    if (!rack || isVentas) return;
    const newCols = (rack.cols || 1) + 1;
    updateRackProperties(rack.id, { cols: newCols });
    showToastNotification('➕ Columna derecha agregada al rack.');
    useStore.getState().saveToCloud();
    if (navigator.vibrate) navigator.vibrate([25]);
  };

  const handleDeleteRow = (targetRowIndex: number) => {
    if (!rack || isVentas) return;
    if ((rack.rows || 1) <= 1) {
      showToastNotification('⚠️ El rack debe tener al menos 1 fila.');
      return;
    }

    // Comprobar si la fila contiene mercancía asignada
    const rowCells = (rack.cells || []).filter((c: any) => c.row === targetRowIndex && !c.disabled);
    const totalPieces = rowCells.reduce((sum: number, c: any) => {
      const qty = c.items?.reduce((s: number, it: any) => s + (Number(it.quantity) || 0), 0) || Number(c.quantity) || 0;
      return sum + qty;
    }, 0);

    if (totalPieces > 0) {
      const confirmed = window.confirm(
        `⚠️ ADVERTENCIA: La Fila ${targetRowIndex + 1} contiene ${totalPieces} pieza(s) de mercancía asignada.\n\n¿Estás seguro de que deseas ELIMINAR LA FILA COMPLETA del rack? Los artículos serán retirados del rack.`
      );
      if (!confirmed) return;
    }

    useStore.getState().pushHistorySnapshot();

    const currentCells = JSON.parse(JSON.stringify(rack.cells || []));
    const remainingCells = currentCells.filter((c: any) => c.row !== targetRowIndex);
    remainingCells.forEach((c: any) => {
      if (c.row > targetRowIndex) {
        c.row = c.row - 1;
      }
    });

    const newRows = Math.max(1, (rack.rows || 1) - 1);
    updateRackProperties(rack.id, { rows: newRows, cells: remainingCells });

    if (selectedCell) {
      if (selectedCell.row === targetRowIndex) {
        setSelectedCell(null);
      } else if (selectedCell.row > targetRowIndex) {
        setSelectedCell(prev => prev ? { ...prev, row: prev.row - 1 } : null);
      }
    }

    showToastNotification(`🗑️ Fila ${targetRowIndex + 1} eliminada del rack.`);
    useStore.getState().saveToCloud();
    if (navigator.vibrate) navigator.vibrate([30]);
  };

  const handleDeleteCol = (targetColIndex: number) => {
    if (!rack || isVentas) return;
    if ((rack.cols || 1) <= 1) {
      showToastNotification('⚠️ El rack debe tener al menos 1 columna.');
      return;
    }

    const colCells = (rack.cells || []).filter((c: any) => c.col === targetColIndex && !c.disabled);
    const totalPieces = colCells.reduce((sum: number, c: any) => {
      const qty = c.items?.reduce((s: number, it: any) => s + (Number(it.quantity) || 0), 0) || Number(c.quantity) || 0;
      return sum + qty;
    }, 0);

    if (totalPieces > 0) {
      const confirmed = window.confirm(
        `⚠️ ADVERTENCIA: La Columna ${targetColIndex + 1} contiene ${totalPieces} pieza(s) de mercancía asignada.\n\n¿Estás seguro de que deseas ELIMINAR LA COLUMNA COMPLETA del rack? Los artículos serán retirados del rack.`
      );
      if (!confirmed) return;
    }

    useStore.getState().pushHistorySnapshot();

    const currentCells = JSON.parse(JSON.stringify(rack.cells || []));
    const remainingCells = currentCells.filter((c: any) => c.col !== targetColIndex);
    remainingCells.forEach((c: any) => {
      if (c.col > targetColIndex) {
        c.col = c.col - 1;
      }
    });

    const newCols = Math.max(1, (rack.cols || 1) - 1);
    updateRackProperties(rack.id, { cols: newCols, cells: remainingCells });

    if (selectedCell) {
      if (selectedCell.col === targetColIndex) {
        setSelectedCell(null);
      } else if (selectedCell.col > targetColIndex) {
        setSelectedCell(prev => prev ? { ...prev, col: prev.col - 1 } : null);
      }
    }

    showToastNotification(`🗑️ Columna ${targetColIndex + 1} eliminada del rack.`);
    useStore.getState().saveToCloud();
    if (navigator.vibrate) navigator.vibrate([30]);
  };

  const handleOpenBoxModalForCell = (_boxName?: string) => {
    setCellConfigModalTab('BOXES');
    setShowCellConfigModal(true);
  };

  const handleOpenBoxModalForRack = () => {
    const targetRow = selectedCell?.row ?? 0;
    const targetCol = selectedCell?.col ?? 0;
    setBoxModalCellCoord({ row: targetRow, col: targetCol });
    setBoxModalInitialBoxName(null);
    setIsBoxModalOpen(true);
  };

  const handleSaveBoxFromModal = ({
    boxName,
    selectedItemIds,
    cellRow,
    cellCol,
    originalBoxName
  }: {
    boxName: string;
    selectedItemIds: string[];
    cellRow: number;
    cellCol: number;
    originalBoxName?: string;
  }) => {
    if (!rack || isVentas) return;
    const cleanBoxName = boxName.trim();
    if (!cleanBoxName) return;
    const cleanBoxId = cleanBoxName.toUpperCase().replace(/\s+/g, '-');

    const currentCells = JSON.parse(JSON.stringify(rack.cells || []));
    const targetCell = ensureCellExists(currentCells, cellRow, cellCol, rack.id);

    if (!targetCell.items || targetCell.items.length === 0) {
      if (targetCell.articleId) {
        targetCell.items = [{
          id: targetCell.id || `c-${cellRow}-${cellCol}-item-0`,
          articleId: targetCell.articleId,
          quantity: targetCell.quantity || 1
        }];
      } else {
        targetCell.items = [];
      }
    }

    const otherModifiedCells: any[] = [];
    // If any items were selected from OTHER cells of the rack, move them to targetCell
    currentCells.forEach((c: any) => {
      if (c.row === cellRow && c.col === cellCol) return;
      if (c.items && c.items.length > 0) {
        const itemsToMove = c.items.filter((it: any) => selectedItemIds.includes(it.id));
        if (itemsToMove.length > 0) {
          c.items = c.items.filter((it: any) => !selectedItemIds.includes(it.id));
          if (c.items.length > 0) {
            c.articleId = c.items[0].articleId;
            c.quantity = c.items[0].quantity;
          } else {
            c.articleId = null;
            c.quantity = 0;
          }
          itemsToMove.forEach((it: any) => {
            targetCell.items.push({
              ...it,
              boxName: cleanBoxName,
              boxId: cleanBoxId
            });
          });
          otherModifiedCells.push(c);
        }
      }
    });

    // Update targetCell items
    targetCell.items = targetCell.items.map((i: any) => {
      if (selectedItemIds.includes(i.id)) {
        return {
          ...i,
          boxName: cleanBoxName,
          boxId: cleanBoxId
        };
      }
      // If was previously in this box, but operator UNCHECKED it -> strip box (becomes loose in cell)
      const wasInThisBox = (originalBoxName && (i.boxName === originalBoxName || i.boxId === originalBoxName)) ||
                            (i.boxName === cleanBoxName || i.boxId === cleanBoxId);
      if (wasInThisBox) {
        const { boxName: _, boxId: __, ...rest } = i;
        return rest;
      }
      return i;
    });

    if (targetCell.items.length > 0) {
      targetCell.articleId = targetCell.items[0].articleId;
      targetCell.quantity = targetCell.items[0].quantity;
    } else {
      targetCell.articleId = null;
      targetCell.quantity = 0;
    }

    // Persistir celdas de origen modificadas si hubo traslado de artículos
    otherModifiedCells.forEach(oc => {
      updateCellItems(rack.id, oc.row, oc.col, oc.items);
    });

    updateRackProperties(rack.id, { cells: currentCells });
    updateCellItems(rack.id, cellRow, cellCol, targetCell.items);

    if (selectedCell?.row === cellRow && selectedCell?.col === cellCol) {
      setSelectedCell({
        row: cellRow,
        col: cellCol,
        items: targetCell.items,
        activeSubSlot: selectedCell?.activeSubSlot
      });
    }

    showToastNotification(`📦 Caja "${cleanBoxName}" guardada con éxito (${selectedItemIds.length} artículos).`);
    if (navigator.vibrate) navigator.vibrate([30]);
  };

  const handleDeleteBoxFromModal = ({
    boxName,
    cellRow,
    cellCol
  }: {
    boxName: string;
    cellRow: number;
    cellCol: number;
  }) => {
    if (!rack || isVentas) return;
    const currentCells = JSON.parse(JSON.stringify(rack.cells || []));
    const cell = currentCells.find((c: any) => c.row === cellRow && c.col === cellCol);
    if (!cell || !cell.items) return;

    cell.items = cell.items.map((i: any) => {
      if (i.boxName === boxName || i.boxId === boxName) {
        const { boxId, boxName, ...rest } = i;
        return rest;
      }
      return i;
    });

    updateCellItems(rack.id, cellRow, cellCol, cell.items);

    if (selectedCell?.row === cellRow && selectedCell?.col === cellCol) {
      setSelectedCell({
        row: cellRow,
        col: cellCol,
        items: cell.items,
        activeSubSlot: selectedCell?.activeSubSlot
      });
    }

    showToastNotification(`Caja "${boxName}" desagrupada (los artículos quedan sueltos en la celda).`);
    if (navigator.vibrate) navigator.vibrate([25]);
  };

  const handleRemoveItemFromBox = (
    itemId: string,
    row: number = selectedCell?.row ?? 0,
    col: number = selectedCell?.col ?? 0
  ) => {
    if (!rack || isVentas) return;
    const currentCells = JSON.parse(JSON.stringify(rack.cells || []));
    const cell = currentCells.find((c: any) => c.row === row && c.col === col);
    if (!cell || !cell.items) return;

    cell.items = cell.items.map((i: any) => {
      if (i.id === itemId) {
        const { boxId, boxName, ...rest } = i;
        return rest;
      }
      return i;
    });

    updateCellItems(rack.id, row, col, cell.items);
    setSelectedCell({
      row,
      col,
      items: cell.items,
      activeSubSlot: selectedCell?.activeSubSlot
    });
    showToastNotification('Artículo retirado de la caja (ahora está suelto en la celda).');
    if (navigator.vibrate) navigator.vibrate([25]);
  };

  const handleDeleteBox = (
    boxName: string,
    row: number = selectedCell?.row ?? 0,
    col: number = selectedCell?.col ?? 0
  ) => {
    handleDeleteBoxFromModal({ boxName, cellRow: row, cellCol: col });
  };

  const handleToggleItemSubSlot = (
    itemId: string,
    row: number = selectedCell?.row ?? 0,
    col: number = selectedCell?.col ?? 0
  ) => {
    if (!rack || isVentas) return;
    const currentCells = JSON.parse(JSON.stringify(rack.cells || []));
    const cell = currentCells.find((c: any) => c.row === row && c.col === col);
    if (!cell || !cell.items) return;

    const numSubs = cell.subdivisions && cell.subdivisions > 1 ? cell.subdivisions : 2;

    cell.items = cell.items.map((i: any) => {
      if (i.id === itemId) {
        const curNorm = parseSubSlot(i.subSlot);
        const nextIndex = (curNorm.index + 1) % numSubs;
        const nextKey = String(nextIndex + 1);
        return { ...i, subSlot: nextKey };
      }
      return i;
    });

    updateCellItems(rack.id, row, col, cell.items);
    setSelectedCell({
      row,
      col,
      items: cell.items,
      activeSubSlot: selectedCell?.activeSubSlot
    });
    useStore.getState().saveToCloud();
    showToastNotification(`Artículo movido de sub-división.`);
  };

  const handleMoveItemSubSlot = (
    itemId: string,
    targetSubSlotKey: string,
    row: number = selectedCell?.row ?? 0,
    col: number = selectedCell?.col ?? 0
  ) => {
    if (!rack || isVentas) return;
    const currentCells = JSON.parse(JSON.stringify(rack.cells || []));
    const cell = currentCells.find((c: any) => c.row === row && c.col === col);
    if (!cell || !cell.items) return;

    cell.items = cell.items.map((i: any) => {
      if (i.id === itemId) {
        return { ...i, subSlot: targetSubSlotKey };
      }
      return i;
    });

    updateCellItems(rack.id, row, col, cell.items);
    setSelectedCell({
      row,
      col,
      items: cell.items,
      activeSubSlot: selectedCell?.activeSubSlot
    });
    useStore.getState().saveToCloud();
    const targetNorm = parseSubSlot(targetSubSlotKey);
    showToastNotification(`Artículo movido a División ${targetNorm.letter} (#${targetNorm.key}).`);
  };

  const renderSlotContent = (
    items: any[],
    density: 'compact' | 'normal' | 'expanded',
    targetSku?: string | null,
    isSubSlot = false
  ) => {
    const isTarget = (sku?: string) => Boolean(targetSku && sku && sku.trim().toUpperCase() === targetSku.trim().toUpperCase());

    // Group items by Box
    const boxGroups: Record<string, { boxName: string; items: any[]; totalQty: number }> = {};
    const looseItems: any[] = [];

    items.forEach((it: any) => {
      if (it.boxName || it.boxId) {
        const bKey = it.boxName || it.boxId;
        if (!boxGroups[bKey]) {
          boxGroups[bKey] = { boxName: bKey, items: [], totalQty: 0 };
        }
        boxGroups[bKey].items.push(it);
        boxGroups[bKey].totalQty += (Number(it.quantity) || 0);
      } else {
        looseItems.push(it);
      }
    });

    const boxKeys = Object.keys(boxGroups);

    if (items.length === 0) {
      return (
        <div className="my-auto text-center px-0.5 truncate w-full pointer-events-none">
          <span className="text-[10px] md:text-xs text-slate-400 font-semibold">Vacío</span>
        </div>
      );
    }

    // When items are grouped in Boxes:
    if (boxKeys.length > 0) {
      if (density === 'compact') {
        return (
          <div className="my-auto w-full text-center px-0.5 pointer-events-none flex flex-row items-center gap-1 justify-center overflow-hidden">
            {/* Cajas dispuestas horizontalmente en vista compacta */}
            <div className="flex-1 flex flex-row items-stretch gap-0.5 overflow-hidden">
              {boxKeys.map(k => (
                <div 
                  key={k} 
                  className="flex-1 min-w-0 text-[7px] md:text-[8px] font-black text-amber-950 bg-amber-100/90 px-0.5 py-0.5 rounded border border-amber-300 shadow-2xs text-left"
                  title={`Caja: ${boxGroups[k].boxName} (${boxGroups[k].items.map(i => `${i.articleId}: ${i.quantity}`).join(', ')})`}
                >
                  <div className="flex items-center justify-between text-[6.5px] font-bold text-amber-900 border-b border-amber-200/60 pb-0.2 mb-0.5">
                    <span className="truncate flex items-center gap-0.5">
                      <Package size={8} className="text-amber-700 shrink-0" />
                      <span className="truncate">{boxGroups[k].boxName}</span>
                    </span>
                    <span className="shrink-0">{boxGroups[k].totalQty}</span>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    {boxGroups[k].items.slice(0, 1).map(bi => {
                      const biPhoto = articlePhotoMap.get(bi.articleId?.trim().toUpperCase());
                      return (
                        <div 
                          key={bi.id}
                          className={`flex items-center justify-between text-[6px] font-mono px-0.5 rounded gap-0.5 ${
                            isTarget(bi.articleId) ? 'bg-amber-300 text-slate-950 font-bold' : 'bg-white/70 text-slate-800'
                          }`}
                        >
                          <div className="flex items-center gap-0.5 truncate min-w-0">
                            {biPhoto && (
                              <img src={biPhoto} alt="" className="w-3 h-3 rounded-xs object-cover shrink-0 border border-amber-300/60" loading="lazy" />
                            )}
                            <span className="truncate">{bi.articleId}</span>
                          </div>
                          <span className="shrink-0 ml-0.5 text-slate-500">({bi.quantity})</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
            {looseItems.length > 0 && (
              <div className="shrink-0 text-[7px] font-extrabold px-1 py-0.5 text-center rounded bg-slate-100 border border-slate-300 text-slate-700">
                +{looseItems.length} suelto(s)
              </div>
            )}
          </div>
        );
      }

      // Normal or Expanded density:
      // Si hay cajas Y artículos sueltos: colocarlos uno al lado del otro
      if (looseItems.length > 0) {
        return (
          <div className="my-auto w-full h-full flex flex-row items-stretch gap-1.5 px-0.5 py-0.5 pointer-events-none overflow-hidden">
            {/* Cajas a un lado (un poco más pequeñas / compactas horizontalmente) */}
            <div className="flex flex-row items-stretch gap-1 max-w-[62%] shrink-0 overflow-x-auto no-scrollbar">
              {boxKeys.map(k => {
                const bg = boxGroups[k];
                const hasTargetInBox = bg.items.some(bi => isTarget(bi.articleId));
                return (
                  <div 
                    key={k} 
                    className={`w-[105px] sm:w-[120px] md:w-[135px] shrink-0 bg-gradient-to-b from-amber-50 to-amber-100/95 border rounded-md p-1 shadow-2xs text-left flex flex-col justify-start ${
                      hasTargetInBox ? 'border-amber-500 ring-2 ring-amber-400' : 'border-amber-300/90'
                    }`}
                  >
                    <div className="flex items-center justify-between text-[7.5px] md:text-[8.5px] font-black text-amber-950 border-b border-amber-200/80 pb-0.5 mb-1 leading-none shrink-0">
                      <span className="flex items-center gap-0.5 truncate mr-0.5">
                        <Package size={9} className="text-amber-700 shrink-0" />
                        <span className="truncate font-extrabold">{bg.boxName}</span>
                      </span>
                      <span className="text-[7px] md:text-[7.5px] bg-amber-200/90 text-amber-900 px-1 rounded font-bold shrink-0 border border-amber-300">
                        {bg.totalQty} pz
                      </span>
                    </div>
                    {/* Artículos de esta caja en fila vertical */}
                    <div className="flex flex-col gap-0.5 max-h-20 md:max-h-28 overflow-y-auto no-scrollbar w-full flex-1">
                      {bg.items.length === 1 ? (
                        (() => {
                          const bi = bg.items[0];
                          const isTargetItem = isTarget(bi.articleId);
                          const biPhoto = articlePhotoMap.get(bi.articleId?.trim().toUpperCase());
                          return (
                            <div className="flex flex-col items-center justify-center my-auto p-1 text-center w-full">
                              {biPhoto ? (
                                <img src={biPhoto} alt="" className="w-9 h-9 md:w-11 md:h-11 rounded-md object-cover border border-amber-300 shadow-2xs shrink-0" loading="lazy" />
                              ) : (
                                <Package size={16} className="text-amber-600" />
                              )}
                              <span className={`text-[7.5px] md:text-[8.5px] font-mono font-black truncate max-w-full mt-0.5 ${
                                isTargetItem ? 'bg-amber-300 text-slate-950 px-1 rounded font-black' : 'text-slate-900'
                              }`}>
                                {bi.articleId}
                              </span>
                              <span className="text-[6.5px] md:text-[7.5px] text-amber-900 font-bold bg-amber-200/80 px-1 rounded mt-0.5">
                                {bi.quantity} pz
                              </span>
                            </div>
                          );
                        })()
                      ) : (
                        bg.items.map(bi => {
                          const isTargetItem = isTarget(bi.articleId);
                          const biPhoto = articlePhotoMap.get(bi.articleId?.trim().toUpperCase());
                          return (
                            <div 
                              key={bi.id} 
                              className={`text-[7px] md:text-[8px] font-black px-1 py-0.5 rounded border shadow-2xs flex items-center justify-between gap-1 w-full ${
                                isTargetItem
                                  ? 'bg-amber-300 text-slate-950 border-amber-600 ring-1 ring-amber-500 font-black'
                                  : 'bg-white/95 border-amber-200/90 text-slate-800'
                              }`}
                              title={`${bi.articleId}: ${bi.quantity} pz`}
                            >
                              <div className="flex items-center gap-1.5 truncate min-w-0">
                                {biPhoto && (
                                  <img src={biPhoto} alt="" className="w-6 h-6 md:w-7 md:h-7 rounded object-cover shrink-0 border border-amber-300/80 shadow-2xs" loading="lazy" />
                                )}
                                <span className="truncate mr-0.5 font-mono">{bi.articleId}</span>
                              </div>
                              <span className="text-slate-600 font-bold shrink-0 text-[6.5px] md:text-[7px] bg-amber-50 px-0.5 py-0.1 rounded border border-amber-200/60">
                                {bi.quantity}
                              </span>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Artículos sueltos al otro lado para que quepan y se vean claramente */}
            <div className="flex-1 min-w-[95px] bg-slate-50/90 border border-dashed border-slate-300 rounded-md p-1 flex flex-col justify-between overflow-hidden shadow-2xs">
              <div className="flex items-center justify-between text-[7.5px] md:text-[8.5px] font-black text-slate-700 border-b border-slate-200 pb-0.5 mb-1 leading-none shrink-0">
                <span className="flex items-center gap-0.5 truncate mr-0.5">
                  <Layers size={9} className="text-slate-500 shrink-0" />
                  <span className="truncate font-extrabold">Sueltos ({looseItems.length})</span>
                </span>
                <span className="text-[7px] md:text-[7.5px] bg-slate-200/80 text-slate-700 px-1 rounded font-bold shrink-0 border border-slate-300">
                  {looseItems.reduce((acc, i) => acc + (Number(i.quantity) || 0), 0)} pz
                </span>
              </div>

              {looseItems.length === 1 ? (
                (() => {
                  const lit = looseItems[0];
                  const litPhoto = articlePhotoMap.get(lit.articleId?.trim().toUpperCase());
                  return (
                    <div className="flex flex-col items-center justify-center gap-0.5 my-auto overflow-hidden flex-1 py-0.5 text-center">
                      {litPhoto ? (
                        <img src={litPhoto} alt="" className="w-10 h-10 md:w-12 md:h-12 rounded-lg object-cover border border-slate-300 shadow-2xs shrink-0" loading="lazy" />
                      ) : (
                        <Package size={18} className="text-slate-400" />
                      )}
                      <div className="flex flex-col items-center min-w-0 justify-center w-full">
                        <span className={`text-[8px] md:text-[9.5px] font-mono font-black truncate max-w-full ${
                          isTarget(lit.articleId) ? 'bg-amber-300 px-1 rounded ring-1 ring-amber-500 font-black' : 'text-slate-900'
                        }`}>
                          {lit.articleId}
                        </span>
                        <span className="text-[6.5px] md:text-[7.5px] text-slate-600 font-bold bg-white/80 border border-slate-200 px-1 rounded mt-0.5">
                          {lit.quantity} pzs
                        </span>
                      </div>
                    </div>
                  );
                })()
              ) : (
                <div className="flex flex-col gap-0.5 max-h-20 md:max-h-28 overflow-y-auto no-scrollbar w-full flex-1">
                  {looseItems.map(lit => {
                    const isTargetItem = isTarget(lit.articleId);
                    const litPhoto = articlePhotoMap.get(lit.articleId?.trim().toUpperCase());
                    return (
                      <div 
                        key={lit.id || lit.articleId} 
                        className={`text-[7px] md:text-[8px] font-black px-1 py-0.5 rounded border shadow-2xs flex items-center justify-between gap-1 w-full ${
                          isTargetItem
                            ? 'bg-amber-300 text-slate-950 border-amber-600 ring-1 ring-amber-500 font-black'
                            : 'bg-white/95 border-slate-200 text-slate-800'
                        }`}
                        title={`${lit.articleId}: ${lit.quantity} pz`}
                      >
                        <div className="flex items-center gap-1.5 truncate min-w-0">
                          {litPhoto && (
                            <img src={litPhoto} alt="" className="w-6 h-6 md:w-7 md:h-7 rounded object-cover shrink-0 border border-slate-200 shadow-2xs" loading="lazy" />
                          )}
                          <span className="truncate mr-0.5 font-mono">{lit.articleId}</span>
                        </div>
                        <span className="text-slate-600 font-bold shrink-0 text-[6.5px] md:text-[7px] bg-slate-100 px-0.5 py-0.1 rounded border border-slate-200">
                          {lit.quantity}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        );
      }

      // Si SOLO hay cajas (sin sueltos): expandir las cajas en todo el ancho
      return (
        <div className="my-auto w-full h-full flex flex-col justify-center px-0.5 py-0.5 pointer-events-none overflow-hidden">
          <div className="flex flex-row items-stretch gap-1 w-full overflow-x-auto no-scrollbar">
            {boxKeys.map(k => {
              const bg = boxGroups[k];
              const hasTargetInBox = bg.items.some(bi => isTarget(bi.articleId));
              return (
                <div 
                  key={k} 
                  className={`flex-1 min-w-[75px] bg-gradient-to-b from-amber-50 to-amber-100/95 border rounded-md p-1 shadow-2xs text-left flex flex-col justify-start ${
                    hasTargetInBox ? 'border-amber-500 ring-2 ring-amber-400' : 'border-amber-300/90'
                  }`}
                >
                  <div className="flex items-center justify-between text-[8px] md:text-[9.5px] font-black text-amber-950 border-b border-amber-200/80 pb-0.5 mb-1 leading-none shrink-0">
                    <span className="flex items-center gap-0.5 truncate mr-0.5">
                      <Package size={10} className="text-amber-700 shrink-0" />
                      <span className="truncate font-extrabold">{bg.boxName}</span>
                    </span>
                    <span className="text-[7.5px] bg-amber-200/90 text-amber-900 px-1 rounded font-bold shrink-0 border border-amber-300">
                      {bg.totalQty} pz
                    </span>
                  </div>
                  <div className="flex flex-col gap-0.5 max-h-24 md:max-h-36 overflow-y-auto no-scrollbar w-full flex-1">
                    {bg.items.length === 1 ? (
                      (() => {
                        const bi = bg.items[0];
                        const isTargetItem = isTarget(bi.articleId);
                        const biPhoto = articlePhotoMap.get(bi.articleId?.trim().toUpperCase());
                        return (
                          <div className="flex flex-col items-center justify-center my-auto p-1 text-center w-full">
                            {biPhoto ? (
                              <img src={biPhoto} alt="" className="w-12 h-12 md:w-16 md:h-16 rounded-lg object-cover border border-amber-300 shadow-2xs shrink-0" loading="lazy" />
                            ) : (
                              <Package size={22} className="text-amber-600" />
                            )}
                            <span className={`text-[8px] md:text-[9.5px] font-mono font-black truncate max-w-full mt-1 ${
                              isTargetItem ? 'bg-amber-300 text-slate-950 px-1 rounded font-black' : 'text-slate-900'
                            }`}>
                              {bi.articleId}
                            </span>
                            <span className="text-[7px] md:text-[8px] text-amber-900 font-bold bg-amber-200/80 px-1.5 rounded mt-0.5">
                              {bi.quantity} pz
                            </span>
                          </div>
                        );
                      })()
                    ) : (
                      bg.items.map(bi => {
                        const isTargetItem = isTarget(bi.articleId);
                        const biPhoto = articlePhotoMap.get(bi.articleId?.trim().toUpperCase());
                        return (
                          <div 
                            key={bi.id} 
                            className={`text-[7.5px] md:text-[8.5px] font-black px-1 py-0.5 rounded border shadow-2xs flex items-center justify-between gap-1 w-full ${
                              isTargetItem
                                ? 'bg-amber-300 text-slate-950 border-amber-600 ring-1 ring-amber-500 font-black'
                                : 'bg-white/95 border-amber-200/90 text-slate-800'
                            }`}
                            title={`${bi.articleId}: ${bi.quantity} pz`}
                          >
                            <div className="flex items-center gap-1.5 truncate min-w-0">
                              {biPhoto && (
                                <img src={biPhoto} alt="" className="w-8 h-8 md:w-9 md:h-9 rounded-md object-cover shrink-0 border border-amber-300/80 shadow-2xs" loading="lazy" />
                              )}
                              <span className="truncate mr-0.5 font-mono">{bi.articleId}</span>
                            </div>
                            <span className="text-slate-600 font-bold shrink-0 text-[7px] md:text-[7.5px] bg-amber-50 px-0.5 py-0.1 rounded border border-amber-200/60">
                              {bi.quantity}
                            </span>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      );
    }

    // Standard rendering when no boxes:
    if (items.length === 1) {
      const it = items[0];
      const photoUrl = articlePhotoMap.get(it.articleId?.trim().toUpperCase());
      const imgSizeClass = isSubSlot
        ? (density === 'compact' ? 'w-6 h-6 rounded-xs' : density === 'expanded' ? 'w-18 h-18 md:w-22 md:h-22 rounded-xl shadow-sm' : 'w-11 h-11 md:w-13 md:h-13 rounded-lg shadow-2xs')
        : (density === 'compact'
            ? 'w-7 h-7 sm:w-8 sm:h-8 rounded-sm'
            : density === 'expanded'
              ? 'w-24 h-24 md:w-28 md:h-28 lg:w-32 lg:h-32 rounded-2xl shadow-md'
              : 'w-14 h-14 sm:w-16 sm:h-16 md:w-18 md:h-18 lg:w-20 lg:h-20 rounded-xl shadow-xs');

      return (
        <div className="my-auto text-center px-0.5 truncate w-full pointer-events-none flex flex-col items-center justify-center min-w-0 overflow-hidden">
          <div className="flex flex-col items-center justify-center w-full min-w-0 overflow-hidden py-0.5">
            {photoUrl && (
              <div className="relative flex items-center justify-center shrink-0 mb-0.5">
                <img 
                  src={photoUrl} 
                  alt="" 
                  className={`${imgSizeClass} object-cover border border-slate-300/90 shadow-xs shrink-0 transition-transform`} 
                  loading="lazy"
                />
              </div>
            )}
            <div className="flex flex-col items-center text-center min-w-0 justify-center w-full">
              <span className={`text-[8.5px] sm:text-[9.5px] md:text-xs lg:text-sm font-mono font-black truncate max-w-full leading-tight text-slate-900 ${
                isTarget(it.articleId) ? 'bg-amber-300 px-1 rounded ring-1 ring-amber-500 font-black' : ''
              }`}>
                {it.articleId}
              </span>
              {it.quantity === 0 ? (
                <span className="text-[7px] md:text-[8px] text-amber-800 font-extrabold bg-amber-100/90 border border-amber-300 px-1 py-0.1 rounded mt-0.5 shrink-0 shadow-2xs">
                  0 pzs
                </span>
              ) : it.quantity > 1 ? (
                <span className="text-[7px] md:text-[8px] text-slate-600 font-bold bg-white/80 border border-slate-200/80 px-1.5 py-0.1 rounded mt-0.5 shrink-0">
                  {it.quantity} pzs
                </span>
              ) : null}
            </div>
          </div>
        </div>
      );
    }

    const text = items.length > 1 ? `+${items.length} art.` : 'Vacío';
    const maxItemsToShow = density === 'compact' ? 3 : density === 'expanded' ? 6 : 4;
    const multiImgSize = density === 'compact' 
      ? 'w-5 h-5 rounded-xs' 
      : density === 'expanded' 
        ? 'w-12 h-12 md:w-14 md:h-14 rounded-lg' 
        : 'w-8 h-8 md:w-9 md:h-9 rounded-md';

    return (
      <div className="my-auto text-center px-0.5 w-full pointer-events-none min-w-0 overflow-hidden flex flex-col items-center justify-center">
        <div className="text-[8px] md:text-[9.5px] font-black text-slate-700 leading-none mb-1">
          {text}
        </div>
        {items.length > 1 && (
          <div className="flex flex-wrap items-end justify-center gap-1 w-full overflow-hidden">
            {items.slice(0, maxItemsToShow).map((it, idx) => {
              const itPhoto = articlePhotoMap.get(it.articleId?.trim().toUpperCase());
              return (
                <div 
                  key={idx} 
                  className={`flex flex-col items-center justify-center p-0.5 rounded-md border shadow-2xs transition-transform ${
                    isTarget(it.articleId)
                      ? 'bg-amber-300 text-slate-950 border-amber-600 ring-1 ring-amber-500 font-black'
                      : 'bg-white/95 border-slate-200 text-slate-800'
                  }`}
                  style={{ maxWidth: density === 'compact' ? '48px' : density === 'expanded' ? '85px' : '65px' }}
                >
                  {itPhoto ? (
                    <img 
                      src={itPhoto} 
                      alt="" 
                      className={`${multiImgSize} object-cover border border-slate-300/80 shadow-2xs shrink-0 rounded`} 
                      loading="lazy" 
                    />
                  ) : (
                    <div className={`${multiImgSize} bg-slate-100 border border-slate-200 rounded flex items-center justify-center text-slate-400`}>
                      <Package size={density === 'compact' ? 10 : 14} />
                    </div>
                  )}
                  <span className="font-mono text-[7px] md:text-[8px] font-black truncate max-w-full text-center leading-none mt-0.5 px-0.5">
                    {it.articleId}
                  </span>
                  {it.quantity > 0 && (
                    <span className="text-[6px] md:text-[7px] text-slate-500 font-bold leading-none mt-0.2">
                      {it.quantity} pz
                    </span>
                  )}
                </div>
              );
            })}
            {items.length > maxItemsToShow && (
              <span className="text-[7px] md:text-[8px] text-slate-500 font-extrabold bg-slate-100 border border-slate-300 rounded px-1 py-0.5 shrink-0 self-center">
                +{items.length - maxItemsToShow}
              </span>
            )}
          </div>
        )}
      </div>
    );
  };

  const renderCellLayoutNode = (
    node: CellLayoutNode,
    items: CellItem[],
    rIndex: number,
    cIndex: number
  ): React.ReactNode => {
    if (node.type === 'slot') {
      const slotId = node.id;
      const slotName = node.name || node.id;
      const isSlotActive = selectedCell?.row === rIndex && selectedCell?.col === cIndex && (
        selectedCell?.activeSubSlot === 'ALL' ||
        matchesSubSlot(selectedCell?.activeSubSlot, slotId)
      );

      const slotItems = items.filter((i: any) => matchesSubSlot(i.subSlot, slotId));
      const slotTotalQty = slotItems.reduce((s: number, i: any) => s + (Number(i.quantity) || 0), 0);

      return (
        <div
          key={slotId}
          onClick={(e) => {
            e.stopPropagation();
            setSelectedCell({ row: rIndex, col: cIndex, items, activeSubSlot: slotId });
            setEditingItem(null);
          }}
          className={`min-h-0 min-w-0 flex-1 flex flex-col justify-between p-0.5 md:p-1 transition-all cursor-pointer overflow-hidden ${
            isSlotActive
              ? 'bg-indigo-100/95 ring-2 ring-indigo-500 z-10'
              : 'hover:bg-indigo-50/70'
          }`}
        >
          <div className="flex items-center justify-between text-[7px] md:text-[8.5px] font-mono font-black text-slate-800 leading-none shrink-0 w-full overflow-hidden">
            <span className="bg-white/90 px-0.5 py-0.2 rounded border border-slate-300 truncate" title={`${slotName}`}>
              {slotName}
            </span>
            <span className="text-[6px] md:text-[7.5px] bg-indigo-200 text-indigo-900 px-0.5 rounded font-extrabold shrink-0">
              {slotTotalQty > 0 ? `${slotTotalQty} pz` : '0'}
            </span>
          </div>
          <div className="flex-1 w-full flex items-center justify-center min-w-0 overflow-hidden my-auto pointer-events-none">
            {renderSlotContent(slotItems, rowDensity, targetInspectionArticleId, true)}
          </div>
          <div className="flex items-center justify-between text-[6.5px] md:text-[8px] text-slate-600 font-bold leading-none shrink-0 w-full overflow-hidden">
            <span className="bg-white/70 px-0.5 rounded truncate">
              {slotItems.length} art.
            </span>
          </div>
        </div>
      );
    }

    const isHorizontal = node.direction === 'horizontal';
    const children = node.children || [];
    const ratios = node.ratio || children.map(() => Math.round(100 / Math.max(1, children.length)));

    return (
      <div
        key={node.id}
        className={`flex h-full w-full overflow-hidden ${
          isHorizontal
            ? 'flex-col divide-y-2 divide-dashed divide-indigo-400'
            : 'flex-row divide-x-2 divide-dashed divide-indigo-400'
        }`}
      >
        {children.map((child, idx) => {
          const r = ratios[idx] || (100 / Math.max(1, children.length));
          const basisStyle = isHorizontal
            ? { height: `${r}%`, flexBasis: `${r}%`, minHeight: 0 }
            : { width: `${r}%`, flexBasis: `${r}%`, minWidth: 0 };
          return (
            <div
              key={child.id || idx}
              style={basisStyle}
              className="flex-1 min-w-0 min-h-0 flex overflow-hidden"
            >
              {renderCellLayoutNode(child, items, rIndex, cIndex)}
            </div>
          );
        })}
      </div>
    );
  };

  const ensureCellExists = (cells: any[], row: number, col: number, rackId: string) => {
    let cell = cells.find((c: any) => c.row === row && c.col === col);
    if (!cell) {
      cell = {
        id: `${rackId}-${row}-${col}`,
        row,
        col,
        articleId: null,
        quantity: 0,
        items: []
      };
      cells.push(cell);
    }
    return cell;
  };

  const handleMergeRight = (row: number, col: number) => {
    if (!rack || isVentas) return;
    const currentCells = JSON.parse(JSON.stringify(rack.cells || []));
    const parentCell = ensureCellExists(currentCells, row, col, rack.id);
    const currentColSpan = parentCell.colSpan || 1;
    const currentRowSpan = parentCell.rowSpan || 1;
    const targetCol = col + currentColSpan;

    if (targetCol >= rack.cols) {
      showToastNotification('⚠️ No se puede combinar lateralmente: la celda ya alcanzó el límite derecho del rack.');
      return;
    }

    // Collect all items from the column cells being merged
    const collectedItems: any[] = [];
    for (let r = row; r < row + currentRowSpan; r++) {
      const targetCell = ensureCellExists(currentCells, r, targetCol, rack.id);
      if (targetCell.items && targetCell.items.length > 0) {
        collectedItems.push(...targetCell.items);
      } else if (targetCell.articleId) {
        collectedItems.push({
          id: `merged-${Date.now()}-${r}-${targetCol}`,
          articleId: targetCell.articleId,
          quantity: targetCell.quantity !== undefined ? targetCell.quantity : 0,
          registeredAt: new Date().toISOString()
        });
      }
      targetCell.isMergedChild = true;
      targetCell.mergedParentId = parentCell.id;
      targetCell.items = [];
      targetCell.quantity = 0;
      targetCell.articleId = null;
    }

    const mergedItems = [...(parentCell.items || []), ...collectedItems];
    parentCell.colSpan = currentColSpan + 1;
    parentCell.items = mergedItems;
    parentCell.quantity = mergedItems.reduce((sum: number, i: any) => sum + (Number(i.quantity) || 0), 0);
    parentCell.articleId = mergedItems[0]?.articleId || null;

    updateRackProperties(rack.id, { cells: currentCells });
    setSelectedCell({ row, col, items: mergedItems });
    showToastNotification(`Celdas combinadas lateralmente (${parentCell.colSpan} columnas de ancho).`);
    useStore.getState().saveToCloud();
    if (navigator.vibrate) navigator.vibrate([30]);
  };

  const handleMergeDown = (row: number, col: number) => {
    if (!rack || isVentas) return;
    const currentCells = JSON.parse(JSON.stringify(rack.cells || []));
    const parentCell = ensureCellExists(currentCells, row, col, rack.id);
    const currentColSpan = parentCell.colSpan || 1;
    const currentRowSpan = parentCell.rowSpan || 1;
    const targetRow = row + currentRowSpan;

    if (targetRow >= rack.rows) {
      showToastNotification('⚠️ No se puede combinar verticalmente: la celda ya alcanzó el nivel inferior del rack.');
      return;
    }

    // Collect all items from the row cells being merged
    const collectedItems: any[] = [];
    for (let c = col; c < col + currentColSpan; c++) {
      const targetCell = ensureCellExists(currentCells, targetRow, c, rack.id);
      if (targetCell.items && targetCell.items.length > 0) {
        collectedItems.push(...targetCell.items);
      } else if (targetCell.articleId) {
        collectedItems.push({
          id: `merged-${Date.now()}-${targetRow}-${c}`,
          articleId: targetCell.articleId,
          quantity: targetCell.quantity !== undefined ? targetCell.quantity : 0,
          registeredAt: new Date().toISOString()
        });
      }
      targetCell.isMergedChild = true;
      targetCell.mergedParentId = parentCell.id;
      targetCell.items = [];
      targetCell.quantity = 0;
      targetCell.articleId = null;
    }

    const mergedItems = [...(parentCell.items || []), ...collectedItems];
    parentCell.rowSpan = currentRowSpan + 1;
    parentCell.items = mergedItems;
    parentCell.quantity = mergedItems.reduce((sum: number, i: any) => sum + (Number(i.quantity) || 0), 0);
    parentCell.articleId = mergedItems[0]?.articleId || null;

    updateRackProperties(rack.id, { cells: currentCells });
    setSelectedCell({ row, col, items: mergedItems });
    showToastNotification(`Celdas combinadas verticalmente (${parentCell.rowSpan} filas de alto).`);
    useStore.getState().saveToCloud();
    if (navigator.vibrate) navigator.vibrate([30]);
  };

  const handleUnmergeCell = (row: number, col: number) => {
    if (!rack || isVentas) return;
    const currentCells = JSON.parse(JSON.stringify(rack.cells || []));
    const parentCell = currentCells.find((c: any) => c.row === row && c.col === col);
    if (!parentCell) return;

    const spanRows = parentCell.rowSpan || 1;
    const spanCols = parentCell.colSpan || 1;

    // Reset all children
    currentCells.forEach((c: any) => {
      const isChildOfThis = c.mergedParentId === parentCell.id || 
        (c.row >= row && c.row < row + spanRows && c.col >= col && c.col < col + spanCols && !(c.row === row && c.col === col));
      if (isChildOfThis) {
        c.isMergedChild = false;
        c.mergedParentId = undefined;
        c.colSpan = 1;
        c.rowSpan = 1;
      }
    });

    parentCell.colSpan = 1;
    parentCell.rowSpan = 1;
    parentCell.isMergedChild = false;
    parentCell.mergedParentId = undefined;

    updateRackProperties(rack.id, { cells: currentCells });
    setSelectedCell({ row, col, items: parentCell.items || [] });
    showToastNotification('Celdas separadas a dimensiones estándar (1×1).');
    useStore.getState().saveToCloud();
    if (navigator.vibrate) navigator.vibrate([30]);
  };

  const handleCombineSelectedRange = () => {
    if (!rack || isVentas || !selectionBounds || !selectionBounds.isMulti) return;
    const { minRow, maxRow, minCol, maxCol, rowsCount, colsCount } = selectionBounds;

    const currentCells = JSON.parse(JSON.stringify(rack.cells || []));
    const masterCell = ensureCellExists(currentCells, minRow, minCol, rack.id);

    const allCollectedItems: any[] = [];

    for (let r = minRow; r <= maxRow; r++) {
      for (let c = minCol; c <= maxCol; c++) {
        const targetCell = ensureCellExists(currentCells, r, c, rack.id);

        if (r === minRow && c === minCol) {
          // Master cell
          if (targetCell.items && targetCell.items.length > 0) {
            allCollectedItems.push(...targetCell.items);
          } else if (targetCell.articleId) {
            allCollectedItems.push({
              id: `merged-${Date.now()}-${r}-${c}`,
              articleId: targetCell.articleId,
              quantity: targetCell.quantity !== undefined ? targetCell.quantity : 0,
              registeredAt: new Date().toISOString()
            });
          }
        } else {
          // Child cell absorbed into master
          if (targetCell.items && targetCell.items.length > 0) {
            allCollectedItems.push(...targetCell.items);
          } else if (targetCell.articleId) {
            allCollectedItems.push({
              id: `merged-${Date.now()}-${r}-${c}`,
              articleId: targetCell.articleId,
              quantity: targetCell.quantity !== undefined ? targetCell.quantity : 0,
              registeredAt: new Date().toISOString()
            });
          }
          targetCell.isMergedChild = true;
          targetCell.mergedParentId = masterCell.id;
          targetCell.colSpan = 1;
          targetCell.rowSpan = 1;
          targetCell.items = [];
          targetCell.quantity = 0;
          targetCell.articleId = null;
        }
      }
    }

    // Set master cell properties
    masterCell.rowSpan = rowsCount;
    masterCell.colSpan = colsCount;
    masterCell.isMergedChild = false;
    masterCell.mergedParentId = undefined;
    masterCell.items = allCollectedItems;
    masterCell.quantity = allCollectedItems.reduce((sum: number, i: any) => sum + (Number(i.quantity) || 0), 0);
    masterCell.articleId = allCollectedItems[0]?.articleId || null;

    updateRackProperties(rack.id, { cells: currentCells });
    setSelectedRange(null);
    setRangeSelectMode(false);
    setSelectedCell({ row: minRow, col: minCol, items: allCollectedItems });
    showToastNotification(`✅ Celdas combinadas: ${rowsCount} Filas × ${colsCount} Columnas.`);
    useStore.getState().saveToCloud();
    if (navigator.vibrate) navigator.vibrate([40, 60]);
  };

  const startDrag = (rIndex: number, cIndex: number, clientX: number, clientY: number) => {
    if (!rack || isVentas) return;
    const cell = rack.cells?.find((c: any) => c.row === rIndex && c.col === cIndex);
    let cellItems = cell?.items || [];
    if (cellItems.length === 0 && cell?.articleId) {
      cellItems = [{ id: 'legacy', articleId: cell.articleId, quantity: cell.quantity || 0 }];
    }
    if (cellItems.length === 0) return;

    isDraggingRef.current = true;
    setDraggedCell({ row: rIndex, col: cIndex, items: cellItems });
    setDragPosition({ x: clientX, y: clientY });
    if (navigator.vibrate) {
      navigator.vibrate([35]);
    }
  };

  const applyNewGrid = (grid: any[][], previousCellsSnapshot: any[], message: string) => {
    if (!rack) return;
    const currentMap = new Map<string, any>((rack.cells || []).map((c: any) => [`${c.row}-${c.col}`, c]));
    const newCells: any[] = [];
    for (let r = 0; r < rack.rows; r++) {
      for (let c = 0; c < rack.cols; c++) {
        const items = grid[r][c];
        const first = items.length > 0 ? items[0] : null;
        const oldCell = currentMap.get(`${r}-${c}`);
        newCells.push({
          id: `${rack.id}-${r}-${c}`,
          row: r,
          col: c,
          articleId: first ? first.articleId : null,
          quantity: items.reduce((acc: number, i: any) => acc + i.quantity, 0),
          items: items,
          ...(oldCell?.colSpan ? { colSpan: oldCell.colSpan } : {}),
          ...(oldCell?.rowSpan ? { rowSpan: oldCell.rowSpan } : {}),
          ...(oldCell?.isMergedChild ? { isMergedChild: oldCell.isMergedChild } : {}),
          ...(oldCell?.mergedParentId ? { mergedParentId: oldCell.mergedParentId } : {}),
        });
      }
    }
    updateRackProperties(rack.id, { cells: newCells });
    setUndoState({ cells: previousCellsSnapshot, message });
    showToastNotification(message);
    useStore.getState().saveToCloud();
    if (selectedCell) {
      setSelectedCell(null);
    }
    if (navigator.vibrate) {
      navigator.vibrate([40, 50, 40]);
    }
  };

  const executeMoveAndShift = (
    fromRow: number,
    fromCol: number,
    toRow: number,
    toCol: number
  ) => {
    if (!rack) return;
    if (fromRow === toRow && fromCol === toCol) return;

    const currentCells = rack.cells || [];
    const getCellItems = (r: number, c: number) => {
      const cell = currentCells.find((x: any) => x.row === r && x.col === c);
      if (!cell) return [];
      if (cell.items && cell.items.length > 0) return [...cell.items];
      if (cell.articleId) {
        return [{ id: 'legacy', articleId: cell.articleId, quantity: cell.quantity || 0 }];
      }
      return [];
    };

    const sourceItems = getCellItems(fromRow, fromCol);
    if (sourceItems.length === 0) return;

    const previousCellsSnapshot = JSON.parse(JSON.stringify(currentCells));

    // Build 2D grid
    const grid: any[][] = [];
    for (let r = 0; r < rack.rows; r++) {
      grid[r] = [];
      for (let c = 0; c < rack.cols; c++) {
        grid[r][c] = getCellItems(r, c);
      }
    }

    const targetItems = grid[toRow][toCol];

    // Case 1: Target empty
    if (targetItems.length === 0) {
      grid[toRow][toCol] = sourceItems;
      grid[fromRow][fromCol] = [];
      applyNewGrid(grid, previousCellsSnapshot, `Movido a F${toRow + 1}-C${toCol + 1}`);
      return;
    }

    // Case 2: Target occupied -> Shift Down
    if (fromCol === toCol) {
      // Same column
      if (fromRow > toRow) {
        // Dragging upwards: fromRow is vacated, intermediate rows shift DOWN into fromRow
        for (let r = fromRow - 1; r >= toRow; r--) {
          grid[r + 1][fromCol] = grid[r][fromCol];
        }
        grid[toRow][toCol] = sourceItems;
        applyNewGrid(grid, previousCellsSnapshot, `Movido a F${toRow + 1}-C${toCol + 1} (F${toRow + 1}..F${fromRow} desplazadas abajo)`);
        return;
      } else {
        // Dragging downwards in same column
        let emptyRow = -1;
        for (let r = toRow + 1; r < rack.rows; r++) {
          if (grid[r][fromCol].length === 0) {
            emptyRow = r;
            break;
          }
        }

        if (emptyRow !== -1) {
          // Shift toRow..emptyRow-1 down into emptyRow
          for (let r = emptyRow - 1; r >= toRow; r--) {
            grid[r + 1][fromCol] = grid[r][fromCol];
          }
          grid[toRow][toCol] = sourceItems;
          grid[fromRow][fromCol] = [];
          applyNewGrid(grid, previousCellsSnapshot, `Movido a F${toRow + 1}-C${toCol + 1} (desplazadas abajo hacia F${emptyRow + 1})`);
          return;
        } else {
          // No empty below toRow, shift intermediate rows UP into vacated fromRow
          for (let r = fromRow + 1; r <= toRow; r++) {
            grid[r - 1][fromCol] = grid[r][fromCol];
          }
          grid[toRow][toCol] = sourceItems;
          applyNewGrid(grid, previousCellsSnapshot, `Movido a F${toRow + 1}-C${toCol + 1}`);
          return;
        }
      }
    } else {
      // Different column
      let emptyRow = -1;
      for (let r = toRow; r < rack.rows; r++) {
        if (grid[r][toCol].length === 0) {
          emptyRow = r;
          break;
        }
      }

      if (emptyRow === -1) {
        alert(`⚠️ No se puede desplazar hacia abajo: la Columna C${toCol + 1} no tiene celdas vacías al fondo (la última fila F${rack.rows} está ocupada). Usa el botón [+ Renglón Abajo] para agregar espacio o libera una casilla.`);
        return;
      }

      for (let r = emptyRow - 1; r >= toRow; r--) {
        grid[r + 1][toCol] = grid[r][toCol];
      }
      grid[toRow][toCol] = sourceItems;
      grid[fromRow][fromCol] = [];
      applyNewGrid(grid, previousCellsSnapshot, `Movido de C${fromCol + 1} a C${toCol + 1} (artículos desplazados abajo hacia F${emptyRow + 1})`);
    }
  };

  const handleUndo = () => {
    if (!rack || !undoState) return;
    updateRackProperties(rack.id, { cells: undoState.cells });
    setUndoState(null);
    showToastNotification('↶ Movimiento deshecho. Estado anterior restaurado.');
    useStore.getState().saveToCloud();
    if (navigator.vibrate) {
      navigator.vibrate([30]);
    }
  };

  startDragRef.current = startDrag;
  executeMoveAndShiftRef.current = executeMoveAndShift;

  // Render a grid based on rack rows and cols
  return (
    <div 
      className={`fixed inset-0 bg-black/60 flex items-center justify-center z-[70] transition-all duration-200 ${
        isMaximized ? 'p-0' : 'p-2 sm:p-3 md:p-4'
      }`}
      {...rackBackdropProps}
    >
      <div 
        className={`bg-white shadow-2xl flex flex-col transition-all duration-200 ${
          isMaximized 
            ? 'w-full h-full rounded-none' 
            : 'w-full max-w-7xl h-[95vh] md:h-[94vh] rounded-2xl border border-slate-200'
        }`}
        {...rackContentProps}
      >
        {/* Header */}
        <div className="p-3 md:p-4 border-b border-slate-200 flex justify-between items-center bg-slate-50 rounded-t-xl gap-2 flex-wrap shrink-0 relative">
          {/* Controles de Esquina en Modo Móvil: Zoom y Cerrar */}
          <div className="md:hidden absolute top-2 right-2 z-30 flex items-center gap-1.5">
            {/* Zoom Controls Móvil */}
            <div className="flex items-center bg-white/95 backdrop-blur-xs shadow-md border border-slate-300 rounded-xl p-0.5">
              <button
                type="button"
                onClick={() => setGridZoom(z => Math.max(0.4, Number((z - 0.15).toFixed(2))))}
                className="p-1.5 rounded-lg hover:bg-slate-100 active:bg-slate-200 text-slate-700 active:scale-95 transition-all"
                title="Alejar (Zoom Out)"
              >
                <ZoomOut size={15} />
              </button>
              <button
                type="button"
                onClick={() => setGridZoom(1.0)}
                className="px-1 text-[11px] font-mono font-black text-slate-800 active:scale-95"
                title="Restablecer 100%"
              >
                {Math.round(gridZoom * 100)}%
              </button>
              <button
                type="button"
                onClick={() => setGridZoom(z => Math.min(2.5, Number((z + 0.15).toFixed(2))))}
                className="p-1.5 rounded-lg hover:bg-slate-100 active:bg-slate-200 text-slate-700 active:scale-95 transition-all"
                title="Acercar (Zoom In)"
              >
                <ZoomIn size={15} />
              </button>
            </div>

            {/* Botón Cerrar Móvil */}
            <button 
              type="button"
              onClick={() => {
                setActiveRack(null);
                clearTargetInspection();
              }}
              className="p-2 bg-slate-800 text-white hover:bg-slate-900 active:scale-95 rounded-xl shadow-md transition-all cursor-pointer flex items-center justify-center border border-slate-700"
              title="Cerrar vista frontal"
            >
              <X size={18} />
            </button>
          </div>

          <div className="min-w-0 pr-36 md:pr-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-lg md:text-xl font-bold text-slate-800 truncate">Vista Frontal: {rack.name}</h2>

              <button
                type="button"
                onClick={() => {
                  setRackNotesDraft(rack.notes || '');
                  setShowRackNotesModal(true);
                }}
                className={`text-xs px-2.5 py-1 rounded-lg border flex items-center gap-1.5 transition-all shadow-sm ${
                  rack.notes 
                    ? 'bg-amber-100 hover:bg-amber-200 border-amber-300 text-amber-900 font-bold ring-1 ring-amber-300' 
                    : 'bg-white hover:bg-slate-100 border-slate-300 text-slate-700'
                }`}
                title="Ver o editar notas del rack"
              >
                <StickyNote size={13} className={rack.notes ? 'text-amber-700' : 'text-slate-500'} />
                <span>{rack.notes ? 'Nota del Rack' : '+ Nota del Rack'}</span>
              </button>
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setShowPrintMenu(prev => !prev)}
                  className="text-xs px-2.5 py-1 rounded-lg border bg-white hover:bg-slate-100 border-slate-300 text-slate-700 font-bold flex items-center gap-1.5 transition-all shadow-sm cursor-pointer"
                  title="Opciones de impresión de etiquetas con estilo Edison Maquinaria"
                >
                  <Printer size={13} className="text-slate-600" />
                  <span>Imprimir Etiquetas</span>
                  <ChevronDown size={12} className="text-slate-400" />
                </button>

                {showPrintMenu && (
                  <div className="absolute top-full right-0 mt-1.5 w-60 bg-white border border-slate-200 rounded-xl shadow-2xl p-1.5 z-50 flex flex-col gap-1 backdrop-blur animate-in fade-in slide-in-from-top-1">
                    <button
                      type="button"
                      onClick={() => {
                        setShowPrintMenu(false);
                        handlePrintHeaderLabel();
                      }}
                      className="w-full text-left px-2.5 py-2 rounded-lg text-xs font-semibold text-slate-800 hover:bg-blue-50 hover:text-blue-700 flex items-center gap-2.5 transition-colors cursor-pointer"
                    >
                      <Tag size={15} className="text-blue-600 flex-shrink-0" />
                      <div>
                        <div className="font-bold text-slate-900">Cabecera del Rack</div>
                        <div className="text-[10px] text-slate-500 font-normal">Etiqueta frontal para {rack.name}</div>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowPrintMenu(false);
                        handlePrintFilledRackLabels();
                      }}
                      className="w-full text-left px-2.5 py-2 rounded-lg text-xs font-semibold text-slate-800 hover:bg-emerald-50 hover:text-emerald-700 flex items-center gap-2.5 transition-colors cursor-pointer"
                    >
                      <Package size={15} className="text-emerald-600 flex-shrink-0" />
                      <div>
                        <div className="font-bold text-slate-900">Celdas con Mercancía</div>
                        <div className="text-[10px] text-slate-500 font-normal">Solo celdas ocupadas con código y descripción</div>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowPrintMenu(false);
                        handlePrintAllRackLabels();
                      }}
                      className="w-full text-left px-2.5 py-2 rounded-lg text-xs font-semibold text-slate-800 hover:bg-slate-100 flex items-center gap-2.5 transition-colors cursor-pointer border-t border-slate-100 mt-0.5 pt-1.5"
                    >
                      <Layers size={15} className="text-slate-600 flex-shrink-0" />
                      <div>
                        <div className="font-bold text-slate-900">Todas las Celdas</div>
                        <div className="text-[10px] text-slate-500 font-normal">Matriz completa ({rack.rows * rack.cols} ubicaciones)</div>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowPrintMenu(false);
                        handleDownloadRackZpl();
                      }}
                      className="w-full text-left px-2.5 py-2 rounded-lg text-xs font-semibold text-slate-800 hover:bg-amber-50 hover:text-amber-800 flex items-center gap-2.5 transition-colors cursor-pointer border-t border-slate-100 mt-0.5 pt-1.5"
                    >
                      <Tag size={15} className="text-amber-600 flex-shrink-0" />
                      <div>
                        <div className="font-bold text-amber-900">Rollo Térmico ZPL (Zebra)</div>
                        <div className="text-[10px] text-amber-700 font-normal">Archivo .zpl para impresoras industriales térmicas</div>
                      </div>
                    </button>
                  </div>
                )}
              </div>
            </div>
            <p className="text-xs md:text-sm text-slate-500 truncate mt-0.5">
              {branch?.name} &gt; {foundRoom?.name} &gt; {rack.width}x{rack.height}x{rack.depth} cm
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
            {/* Toggle Sincronización en Vivo / Modo Seguro */}
            {!isVentas && (
              <button
                type="button"
                onClick={() => {
                  const nextState = !isRealtimePaused;
                  setRealtimePaused(nextState);
                  showToastNotification(
                    nextState
                      ? '🔒 Modo Seguro activado: Sincronización en vivo pausada para evitar interferencias.'
                      : '⚡ Sincronización en vivo activada (WebSocket).'
                  );
                }}
                className={`px-2.5 py-1.5 rounded-xl border flex items-center gap-1.5 text-xs font-bold transition-all cursor-pointer shadow-2xs ${
                  isRealtimePaused
                    ? 'bg-amber-100 text-amber-900 border-amber-300 ring-2 ring-amber-300'
                    : 'bg-emerald-50 text-emerald-800 border-emerald-300 hover:bg-emerald-100'
                }`}
                title={
                  isRealtimePaused
                    ? 'Modo Seguro activado: Pausado para proteger tus ediciones. Clic para reactivar tiempo real.'
                    : 'Tiempo real activo: Recibiendo deltas por WebSocket. Clic para pausar.'
                }
              >
                {isRealtimePaused ? (
                  <>
                    <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse shrink-0" />
                    <span className="hidden sm:inline">Modo Seguro</span>
                    <span className="text-[10px] bg-amber-200/90 text-amber-900 px-1 rounded font-black">Pausado</span>
                  </>
                ) : (
                  <>
                    <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse shrink-0" />
                    <span className="hidden sm:inline">Sync en Vivo</span>
                    <span className="text-[10px] bg-emerald-200/90 text-emerald-900 px-1 rounded font-black">Activo</span>
                  </>
                )}
              </button>
            )}

            {/* Botón Guardar en la Nube con indicador de estado claro */}
            {!isVentas && (
              <button
                type="button"
                onClick={() => {
                  saveToCloud().then(res => {
                    if (res?.success) {
                      showToastNotification('💾 Cambios guardados en la nube con éxito.');
                    } else {
                      showToastNotification(`❌ Error al guardar: ${res?.error || 'Verifica conexión'}`);
                    }
                  });
                }}
                disabled={syncStatus === 'saving'}
                className={`px-3 py-1.5 rounded-xl border flex items-center gap-1.5 text-xs font-bold transition-all cursor-pointer shadow-2xs ${
                  syncStatus === 'saving'
                    ? 'bg-blue-50 text-blue-800 border-blue-300 cursor-wait'
                    : hasPendingLocalChanges
                    ? 'bg-amber-500 hover:bg-amber-600 text-white border-amber-600 animate-pulse ring-2 ring-amber-300'
                    : syncStatus === 'error'
                    ? 'bg-red-500 hover:bg-red-600 text-white border-red-600'
                    : 'bg-white hover:bg-slate-50 text-slate-700 border-slate-300'
                }`}
                title="Guardar cambios actuales en PostgreSQL y la nube (Ctrl + S)"
              >
                {syncStatus === 'saving' ? (
                  <>
                    <Loader2 size={14} className="animate-spin text-blue-600" />
                    <span className="hidden sm:inline">Guardando...</span>
                  </>
                ) : hasPendingLocalChanges ? (
                  <>
                    <Save size={14} />
                    <span>Guardar</span>
                    <span className="text-[9px] bg-amber-700/60 text-white px-1 rounded font-black">!</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 size={14} className="text-emerald-600" />
                    <span className="hidden sm:inline text-emerald-800">Guardado</span>
                  </>
                )}
              </button>
            )}

            {/* Controles Deshacer (Undo) / Rehacer (Redo) */}
            <UndoRedoControls variant="header" size="sm" showLabels={true} />

            {/* Botón Recargar de la nube */}
            <button
              type="button"
              onClick={() => {
                if (hasPendingLocalChanges && !confirm('Tienes cambios sin guardar. ¿Deseas descartarlos y recargar de la nube?')) {
                  return;
                }
                loadFromCloud({ force: true }).then(() => {
                  showToastNotification('🔄 Datos recargados desde la nube.');
                });
              }}
              className="p-1.5 hover:bg-slate-200 active:scale-95 rounded-xl text-slate-500 hover:text-slate-800 transition-colors cursor-pointer border border-slate-200 bg-white"
              title="Recargar estantería desde la base de datos remota"
            >
              <RotateCcw size={15} />
            </button>

            {/* Botón para alternar Mini-mapa 2D de la bodega */}
            <button
              type="button"
              onClick={() => setShowMiniMap(prev => !prev)}
              className={`px-2.5 py-1.5 rounded-xl border flex items-center gap-1.5 text-xs font-bold transition-all cursor-pointer ${
                showMiniMap 
                  ? 'bg-orange-50 text-orange-800 border-orange-300 shadow-2xs ring-1 ring-orange-300' 
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
              title="Ver/Ocultar mapa de ubicación del rack en la bodega"
            >
              <MapPin size={14} className={showMiniMap ? 'text-orange-600' : 'text-slate-500'} />
              <span className="hidden sm:inline">Mapa 2D</span>
            </button>

            <button
              type="button"
              onClick={() => setIsMaximized(prev => !prev)}
              className="p-2 hover:bg-slate-200 active:scale-95 rounded-full text-slate-500 hover:text-slate-800 transition-colors cursor-pointer"
              title={isMaximized ? "Restaurar tamaño (Salir de pantalla completa)" : "Pantalla Completa / Maximizar"}
            >
              {isMaximized ? <Minimize2 size={20} /> : <Maximize2 size={20} />}
            </button>
            <button 
              type="button"
              onClick={() => {
                setActiveRack(null);
                clearTargetInspection();
              }}
              className="hidden md:flex p-2 hover:bg-slate-200 active:scale-95 rounded-full text-slate-500 hover:text-slate-800 transition-colors cursor-pointer items-center justify-center"
              title="Cerrar vista frontal"
            >
              <X size={22} />
            </button>
          </div>
        </div>


        {/* Visible Rack Note Banner if exists */}
        {rack.notes && (
          <div className="px-3 md:px-4 py-2 bg-amber-50/95 border-b border-amber-200 flex items-center justify-between gap-3 text-xs text-amber-950 font-medium shrink-0 shadow-inner">
            <div className="flex items-center gap-2 min-w-0">
              <StickyNote size={15} className="text-amber-700 shrink-0" />
              <span className="font-bold text-amber-900 shrink-0">Nota del Rack:</span>
              <span className="truncate">{rack.notes}</span>
            </div>
            <button 
              type="button"
              onClick={() => {
                setRackNotesDraft(rack.notes || '');
                setShowRackNotesModal(true);
              }}
              className="text-amber-800 hover:text-amber-950 font-bold underline shrink-0 text-[11px]"
            >
              Editar
            </button>
          </div>
        )}

        {/* Barra Navegadora de Ubicaciones del Artículo Inspeccionado - Optimizada y Ultra Compacta */}
        {targetInspectionArticleId && (
          <div className="w-full bg-slate-900 border-b border-slate-800 text-white px-2.5 sm:px-4 py-1.5 flex flex-col md:flex-row md:items-center md:justify-between gap-1.5 shrink-0 shadow-md select-none">
            {/* Fila Principal de Información del Artículo */}
            <div className="flex items-center justify-between gap-2 min-w-0">
              <div className="flex items-center gap-1.5 min-w-0 flex-1">
                <span className="font-mono font-black text-[11px] md:text-xs text-amber-300 bg-amber-500/15 px-1.5 py-0.5 rounded border border-amber-400/30 shrink-0">
                  {targetInspectionArticleId}
                </span>
                {targetArticle?.description && (
                  <span className="text-[11px] md:text-xs text-slate-300 font-medium truncate max-w-[130px] xs:max-w-[200px] sm:max-w-xs md:max-w-sm" title={targetArticle.description}>
                    {targetArticle.description}
                  </span>
                )}
                <span className="text-[10px] text-slate-400 font-semibold shrink-0">
                  • {activeArticleLocations.length} {activeArticleLocations.length === 1 ? 'ubic' : 'ubics'}
                </span>
                <span className="font-mono text-[10px] text-amber-200/90 bg-slate-800/90 px-1.5 py-0.5 rounded border border-slate-700 shrink-0">
                  {activeArticleLocations[currentLocIndex]?.locationLabel 
                    ? activeArticleLocations[currentLocIndex].locationLabel.replace('RACK-', '')
                    : `${rack.name.replace('RACK-', '')} F${(targetInspectionCell?.row ?? 0) + 1} C${(targetInspectionCell?.col ?? 0) + 1}`}
                  {activeArticleLocations[currentLocIndex]?.quantity !== undefined && (
                    <span className="ml-1 text-amber-300 font-bold">
                      ({activeArticleLocations[currentLocIndex].quantity} pz)
                    </span>
                  )}
                </span>
              </div>

              {/* Botón Cerrar en móvil */}
              <button
                type="button"
                onClick={() => clearTargetInspection()}
                className="p-1 text-slate-400 hover:text-white rounded hover:bg-slate-800 transition-colors cursor-pointer md:hidden shrink-0"
                title="Quitar resaltado del artículo"
              >
                <X size={14} />
              </button>
            </div>

            {/* Controles de Navegación y Píldoras Directas */}
            {activeArticleLocations.length > 1 ? (
              <div className="flex items-center gap-1 min-w-0">
                <button
                  type="button"
                  onClick={handlePrevLocation}
                  className="w-6 h-6 rounded bg-slate-800 hover:bg-slate-700 active:bg-slate-600 text-slate-200 flex items-center justify-center border border-slate-700 cursor-pointer shrink-0 transition-all"
                  title="Ubicación anterior"
                >
                  <ChevronLeft size={14} />
                </button>

                {/* Píldoras de cada ubicación con scroll horizontal */}
                <div className="flex items-center gap-1 overflow-x-auto py-0.5 flex-1 md:flex-initial max-w-full md:max-w-md scrollbar-none">
                  {activeArticleLocations.map((loc, idx) => {
                    const isCurrentLoc = (
                      loc.rackId === rack.id && 
                      loc.cellRow === (targetInspectionCell?.row ?? -1) && 
                      loc.cellCol === (targetInspectionCell?.col ?? -1)
                    );
                    return (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => goToLocation(idx)}
                        className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold transition-all shrink-0 cursor-pointer flex items-center gap-1 ${
                          isCurrentLoc
                            ? 'bg-amber-400 text-slate-950 shadow-xs ring-1 ring-amber-300 font-black'
                            : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700'
                        }`}
                        title={`Ir a ${loc.rackName} F${loc.cellRow + 1} C${loc.cellCol + 1}`}
                      >
                        <span>{loc.rackName ? loc.rackName.replace('RACK-', '') : `U${idx+1}`}</span>
                        <span className={`text-[9px] px-1 py-0.2 rounded ${
                          isCurrentLoc ? 'bg-amber-500/40 text-slate-950 font-bold' : 'bg-slate-900 text-slate-400'
                        }`}>
                          F{loc.cellRow + 1} C{loc.cellCol + 1} ({loc.quantity} pz)
                        </span>
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  onClick={handleNextLocation}
                  className="w-6 h-6 rounded bg-slate-800 hover:bg-slate-700 active:bg-slate-600 text-slate-200 flex items-center justify-center border border-slate-700 cursor-pointer shrink-0 transition-all"
                  title="Siguiente ubicación"
                >
                  <ChevronRight size={14} />
                </button>

                {/* Botón Cerrar en desktop */}
                <button
                  type="button"
                  onClick={() => clearTargetInspection()}
                  className="hidden md:flex p-1 text-slate-400 hover:text-white rounded hover:bg-slate-800 transition-colors cursor-pointer shrink-0 ml-1"
                  title="Quitar resaltado del artículo"
                >
                  <X size={14} />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => clearTargetInspection()}
                className="hidden md:flex p-1 text-slate-400 hover:text-white rounded hover:bg-slate-800 transition-colors cursor-pointer shrink-0 ml-1"
                title="Quitar resaltado del artículo"
              >
                <X size={14} />
              </button>
            )}
          </div>
        )}

        <div className="flex-1 flex flex-col md:flex-row overflow-hidden relative">
          {/* Column for Grid with floating MiniMap */}
          <div 
            ref={rackGridWrapperRef}
            className={`flex-1 relative overflow-hidden flex flex-col ${selectedCell ? 'hidden md:flex' : 'flex'}`}
          >
            {/* Content (Grid) */}
            <div 
              ref={gridContainerRef}
              onTouchStart={handleGridTouchStart}
              onTouchMove={handleGridTouchMove}
              onTouchEnd={handleGridTouchEnd}
              onTouchCancel={handleGridTouchEnd}
              className={`flex-1 p-2 sm:p-3 md:p-4 bg-slate-100 flex flex-col items-center justify-start ${
                draggedCell ? 'overflow-hidden touch-none' : 'overflow-auto'
              } w-full`}
            >
            <div className="w-full max-w-5xl flex flex-col items-center mx-auto my-0">
              {/* Top Toolbar / Density & Controls */}
              <div className="w-full flex items-center justify-between gap-2 p-2 mb-2 bg-white/95 backdrop-blur rounded-xl shadow-sm border border-slate-200 shrink-0 flex-wrap">
                <div className="flex items-center gap-2 flex-wrap">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-xs font-black text-slate-700 bg-slate-100 px-2.5 py-1.5 rounded-lg border border-slate-200 shadow-2xs">
                      {rack.rows} Filas × {rack.cols} Cols
                    </span>
                    {!isVentas && (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={handleAddRowBottom}
                          className="text-[11px] font-bold px-2 py-1 bg-white hover:bg-slate-100 active:scale-95 text-slate-700 rounded-lg border border-slate-300 shadow-2xs flex items-center gap-1 transition-all cursor-pointer"
                          title="➕ Agregar una fila abajo en este rack"
                        >
                          <Plus size={12} className="text-indigo-600 stroke-[3]" />
                          <span>Fila</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleAddColRight}
                          className="text-[11px] font-bold px-2 py-1 bg-white hover:bg-slate-100 active:scale-95 text-slate-700 rounded-lg border border-slate-300 shadow-2xs flex items-center gap-1 transition-all cursor-pointer"
                          title="➕ Agregar una columna a la derecha en este rack"
                        >
                          <Plus size={12} className="text-indigo-600 stroke-[3]" />
                          <span>Col</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const rIdx = selectedCell ? selectedCell.row : (rack.rows - 1);
                            handleDeleteRow(rIdx);
                          }}
                          className="text-[11px] font-bold px-2 py-1 bg-white hover:bg-rose-50 active:scale-95 text-rose-700 rounded-lg border border-rose-300 shadow-2xs flex items-center gap-1 transition-all cursor-pointer"
                          title={selectedCell ? `🗑️ Borrar Fila ${selectedCell.row + 1} seleccionada` : `🗑️ Quitar última fila (Fila ${rack.rows})`}
                        >
                          <Trash2 size={12} className="text-rose-600" />
                          <span>- Fila{selectedCell ? ` ${selectedCell.row + 1}` : ''}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const cIdx = selectedCell ? selectedCell.col : (rack.cols - 1);
                            handleDeleteCol(cIdx);
                          }}
                          className="text-[11px] font-bold px-2 py-1 bg-white hover:bg-rose-50 active:scale-95 text-rose-700 rounded-lg border border-rose-300 shadow-2xs flex items-center gap-1 transition-all cursor-pointer"
                          title={selectedCell ? `🗑️ Borrar Columna ${selectedCell.col + 1} seleccionada` : `🗑️ Quitar última columna (Columna ${rack.cols})`}
                        >
                          <Trash2 size={12} className="text-rose-600" />
                          <span>- Col{selectedCell ? ` ${selectedCell.col + 1}` : ''}</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {!isVentas && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          const next = !rangeSelectMode;
                          setRangeSelectMode(next);
                          if (!next) setSelectedRange(null);
                        }}
                        className={`text-xs font-bold px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 shadow-sm cursor-pointer ${
                          rangeSelectMode || selectedRange
                            ? 'bg-indigo-600 text-white ring-2 ring-indigo-300'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200 border border-slate-300'
                        }`}
                        title="Seleccionar múltiples celdas con Shift para combinarlas (toca una celda y luego otra arriba, abajo o a los lados)"
                      >
                        <Layers size={14} />
                        <span className="hidden sm:inline">{rangeSelectMode ? 'Rango Activo' : 'Seleccionar con Shift'}</span>
                        <span className="sm:hidden">{rangeSelectMode ? 'Rango' : 'Shift'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setReorderMode(!reorderMode)}
                        className={`text-xs font-bold px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 shadow-sm cursor-pointer ${
                          reorderMode
                            ? 'bg-amber-500 text-white ring-2 ring-amber-300 animate-pulse'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200 border border-slate-300'
                        }`}
                        title="Activa el modo para arrastrar divisiones con desplazamiento hacia abajo"
                      >
                        <ArrowDownUp size={14} />
                        <span>{reorderMode ? 'Reordenando...' : 'Modo Reordenar'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={handleOpenBoxModalForRack}
                        className="text-xs font-bold px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 shadow-sm cursor-pointer bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 active:scale-95"
                        title="Abrir ventana emergente para crear y organizar cajas o gavetas dentro de este rack"
                      >
                        <PackagePlus size={14} className="text-amber-700" />
                        <span>Cajas / Gavetas</span>
                      </button>
                    </>
                  )}
                </div>

                {/* Density / View Fit selector */}
                <div className="flex items-center gap-1">
                  <span className="text-[11px] font-semibold text-slate-500 hidden sm:inline">Vista:</span>
                  <div className="flex items-center bg-slate-100 p-0.5 rounded-lg border border-slate-200">
                    <button
                      type="button"
                      onClick={() => setRowDensity('compact')}
                      className={`px-2.5 py-1 rounded text-[11px] font-bold transition-all cursor-pointer flex items-center gap-1 ${
                        rowDensity === 'compact'
                          ? 'bg-blue-600 text-white shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                      title="Vista compacta: altura de 40px por fila, permite ver todas las filas en pantalla sin scroll"
                    >
                      <span>Compacto</span>
                      <span className={`text-[9px] ${rowDensity === 'compact' ? 'text-blue-100' : 'text-slate-400'}`}>(40px)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setRowDensity('normal')}
                      className={`px-2.5 py-1 rounded text-[11px] font-bold transition-all cursor-pointer flex items-center gap-1 ${
                        rowDensity === 'normal'
                          ? 'bg-blue-600 text-white shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                      title="Vista normal: altura estándar de 82px por fila"
                    >
                      <span>Normal</span>
                      <span className={`text-[9px] ${rowDensity === 'normal' ? 'text-blue-100' : 'text-slate-400'}`}>(82px)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setRowDensity('expanded')}
                      className={`px-2.5 py-1 rounded text-[11px] font-bold transition-all cursor-pointer flex items-center gap-1 ${
                        rowDensity === 'expanded'
                          ? 'bg-blue-600 text-white shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                      title="Vista amplia: tarjetas de 150px por fila con códigos, descripciones completas y piezas"
                    >
                      <span>Amplio</span>
                      <span className={`text-[9px] ${rowDensity === 'expanded' ? 'text-blue-100' : 'text-slate-400'}`}>(150px)</span>
                    </button>
                  </div>
                </div>

                {/* Zoom Controls */}
                <div className="flex items-center gap-1">
                  <span className="text-[11px] font-semibold text-slate-500 hidden sm:inline">Zoom:</span>
                  <div className="flex items-center bg-slate-100 p-0.5 rounded-lg border border-slate-200">
                    <button
                      type="button"
                      onClick={() => setGridZoom(z => Math.max(0.4, Number((z - 0.15).toFixed(2))))}
                      className="p-1 rounded hover:bg-slate-200 text-slate-700 active:scale-95 transition-all cursor-pointer"
                      title="Alejar celdas del rack (Zoom Out)"
                    >
                      <ZoomOut size={13} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setGridZoom(1.0)}
                      className="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold text-slate-700 hover:bg-slate-200 active:scale-95 transition-all cursor-pointer min-w-[36px] text-center"
                      title="Restablecer tamaño al 100%"
                    >
                      {Math.round(gridZoom * 100)}%
                    </button>
                    <button
                      type="button"
                      onClick={() => setGridZoom(z => Math.min(2.5, Number((z + 0.15).toFixed(2))))}
                      className="p-1 rounded hover:bg-slate-200 text-slate-700 active:scale-95 transition-all cursor-pointer"
                      title="Acercar celdas del rack (Zoom In)"
                    >
                      <ZoomIn size={13} />
                    </button>
                  </div>
                </div>
              </div>

              {/* Shift Range Selection Helper Banner */}
              {selectionBounds?.isMulti && (
                <div className="w-full bg-gradient-to-r from-indigo-950 via-indigo-900 to-slate-900 text-white p-3 rounded-xl mb-2 flex items-center justify-between gap-3 shadow-xl border-2 border-indigo-400 animate-in fade-in slide-in-from-top-2 shrink-0 flex-wrap">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-lg bg-indigo-600 text-white flex items-center justify-center shrink-0 shadow-md">
                      <Layers size={18} />
                    </div>
                    <div className="min-w-0">
                      <div className="font-extrabold text-xs sm:text-sm text-indigo-100 flex items-center gap-2 flex-wrap">
                        <span>{selectionBounds.rowsCount * selectionBounds.colsCount} celdas seleccionadas con Shift</span>
                        <span className="text-[11px] bg-indigo-500/50 text-indigo-200 px-2 py-0.5 rounded-full border border-indigo-400/40 font-mono">
                          {selectionBounds.rowsCount} Filas × {selectionBounds.colsCount} Columnas (F{selectionBounds.minRow + 1}-C{selectionBounds.minCol + 1} a F{selectionBounds.maxRow + 1}-C{selectionBounds.maxCol + 1})
                        </span>
                      </div>
                      <p className="text-[11px] text-indigo-200/80">
                        Presiona <strong>Shift + Clic</strong> en cualquier casilla (arriba, abajo, izquierda o derecha) para ajustar el área.
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedRange(null);
                        setRangeSelectMode(false);
                      }}
                      className="px-3 py-1.5 text-xs font-bold text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 rounded-lg transition-colors cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      onClick={handleCombineSelectedRange}
                      className="px-4 py-1.5 text-xs font-black text-white bg-indigo-600 hover:bg-indigo-500 active:scale-95 rounded-lg shadow-lg shadow-indigo-600/40 flex items-center gap-1.5 transition-all cursor-pointer"
                    >
                      <Layers size={14} />
                      <span>Combinar Celdas</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Reorder Mode Helper Banner & Tap-to-Move Guidance */}
              {(reorderMode || reorderSourceCell) && (
                <div className="w-full bg-amber-50 border-2 border-amber-400 text-amber-950 text-xs p-2.5 rounded-xl mb-2 flex items-center justify-between gap-2 shadow-md animate-in fade-in shrink-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <div className="w-7 h-7 rounded-lg bg-amber-500 text-white flex items-center justify-center shrink-0 shadow-sm">
                      <ArrowDownUp size={15} />
                    </div>
                    <div className="min-w-0">
                      {reorderSourceCell ? (
                        <div>
                          <span className="font-bold text-amber-900 block truncate">
                            📍 Moviendo Fila {reorderSourceCell.row + 1} • Col {reorderSourceCell.col + 1} ({reorderSourceCell.items.reduce((a, b) => a + b.quantity, 0)} piezas)
                          </span>
                          <span className="text-[11px] text-amber-800">
                            Desplázate por el rack y <strong>toca la casilla destino</strong> donde deseas colocarla.
                          </span>
                        </div>
                      ) : (
                        <div>
                          <span className="font-bold text-amber-900 block">Modo Reordenar Activo</span>
                          <span className="text-[11px] text-amber-800">
                            <strong>Toca una celda</strong> para seleccionarla y moverla sin que el rack se deslice.
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {reorderSourceCell && (
                      <button
                        type="button"
                        onClick={() => setReorderSourceCell(null)}
                        className="px-2.5 py-1 text-xs font-bold text-amber-900 hover:text-black bg-amber-200/90 hover:bg-amber-300 rounded-lg transition-colors"
                      >
                        Cancelar
                      </button>
                    )}
                    <button 
                      type="button"
                      onClick={() => {
                        setReorderMode(false);
                        setReorderSourceCell(null);
                      }}
                      className="px-3 py-1 text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 rounded-lg shadow-sm transition-colors"
                    >
                      Listo
                    </button>
                  </div>
                </div>
              )}

              {/* Rack Body Grid */}
              <div className="w-full flex items-start justify-center gap-2">
                {/* Indicadores de Fila a la izquierda con botón para borrar la fila */}
                <div 
                  className="hidden sm:grid py-2 md:py-4 select-none shrink-0"
                  style={{ 
                    gridTemplateRows: `repeat(${rack.rows}, minmax(${
                      Math.round((rowDensity === 'compact' ? 40 : rowDensity === 'expanded' ? 150 : 82) * gridZoom)
                    }px, 1fr))`,
                    gap: rowDensity === 'compact' ? '0.375rem' : rowDensity === 'expanded' ? '0.75rem' : '0.5rem'
                  }}
                >
                  {Array.from({ length: rack.rows }).map((_, rIndex) => {
                    const isSelected = selectedCell?.row === rIndex;
                    const rowCells = (rack.cells || []).filter((c: any) => c.row === rIndex);
                    const isAllDisabled = rowCells.length > 0 && rowCells.every((c: any) => c.disabled);
                    return (
                      <div 
                        key={`row-indicator-${rIndex}`}
                        className={`flex items-center justify-end gap-1 px-1.5 rounded-lg border transition-all group relative ${
                          isSelected
                            ? 'bg-blue-100 border-blue-400 shadow-2xs'
                            : isAllDisabled
                            ? 'bg-orange-100 border-orange-300'
                            : 'bg-slate-100 hover:bg-slate-200 border-slate-300'
                        }`}
                        title={`Fila ${rIndex + 1}${isAllDisabled ? ' (Eliminada)' : ''}`}
                      >
                        <span className={`text-[10px] font-black font-mono ${
                          isSelected ? 'text-blue-800' : isAllDisabled ? 'text-orange-800 line-through' : 'text-slate-600'
                        }`}>
                          F{rIndex + 1}
                        </span>
                        {!isVentas && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteRow(rIndex);
                            }}
                            className="opacity-0 group-hover:opacity-100 p-1 bg-rose-600 hover:bg-rose-700 active:scale-95 text-white rounded shadow-sm transition-all cursor-pointer"
                            title={`🗑️ Borrar Fila ${rIndex + 1} completa`}
                          >
                            <Trash2 size={11} />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Grid */}
                <div 
                  className={`grid p-2 md:p-4 bg-orange-600 rounded-lg shadow-lg border-4 md:border-8 border-orange-700 relative flex-1 overflow-x-auto ${
                    rowDensity === 'compact' ? 'gap-1.5' : rowDensity === 'expanded' ? 'gap-3' : 'gap-2'
                  }`}
                  style={{ 
                    gridTemplateColumns: `repeat(${rack.cols}, minmax(${Math.round(cellMinColWidth * gridZoom)}px, 1fr))`,
                    gridTemplateRows: `repeat(${rack.rows}, minmax(${
                      Math.round((rowDensity === 'compact' ? 40 : rowDensity === 'expanded' ? 150 : 82) * gridZoom)
                    }px, 1fr))`,
                    minHeight: rack.rows <= 3 ? '35vh' : undefined
                  }}
                >
                {Array.from({ length: rack.rows }).map((_, rIndex) => (
                  Array.from({ length: rack.cols }).map((_, cIndex) => {
                    const cell = rack.cells?.find((c: any) => c.row === rIndex && c.col === cIndex);

                    // Skip merged children - covered by parent cell
                    if (cell?.isMergedChild) {
                      return null;
                    }

                    // Render disabled / deleted cell as a dashed hollow slot
                    if (cell?.disabled) {
                      const isSelected = selectedCell?.row === rIndex && selectedCell?.col === cIndex;
                      const isHovered = hoveredCell?.row === rIndex && hoveredCell?.col === cIndex && !reorderMode && !isVentas;
                      return (
                        <div 
                          key={`${rack?.id}-${rIndex}-${cIndex}`} 
                          data-cell-row={rIndex}
                          data-cell-col={cIndex}
                          style={{ 
                            gridRow: `${rIndex + 1} / span 1`,
                            gridColumn: `${cIndex + 1} / span 1`,
                          }}
                          onMouseEnter={() => setHoveredCell({ row: rIndex, col: cIndex })}
                          onMouseLeave={() => setHoveredCell(null)}
                          className={`rounded-lg border-2 border-dashed flex flex-col items-center justify-center relative select-none transition-all cursor-pointer ${
                            isSelected 
                              ? 'border-blue-500 bg-blue-50/90 ring-4 ring-blue-300 z-10' 
                              : 'border-slate-300/80 bg-slate-200/50 hover:bg-slate-200/90 hover:border-slate-400'
                          } ${rowDensity === 'compact' ? 'p-1' : rowDensity === 'expanded' ? 'p-3' : 'p-2'}`}
                          onClick={() => {
                            setSelectedCell({
                              row: rIndex,
                              col: cIndex,
                              items: []
                            });
                            setEditingItem(null);
                          }}
                          title={`Celda Fila ${rIndex + 1} - Columna ${cIndex + 1} (Eliminada - Clic para ver o restaurar)`}
                        >
                          <span className="text-[10px] md:text-xs font-black text-slate-400 tracking-wide line-through">
                            F{rIndex + 1}-C{cIndex + 1}
                          </span>
                          <span className="text-[9px] md:text-[10px] font-bold text-slate-400/90 mt-0.5">
                            (Eliminada)
                          </span>

                          {/* Hover floating buttons on disabled slot */}
                          {isHovered && (
                            <>
                              <div className="absolute -top-3 left-1/2 -translate-x-1/2 z-50 pointer-events-auto">
                                <button
                                  type="button"
                                  onClick={(e) => { e.stopPropagation(); handleAddRowTop(); }}
                                  className="bg-indigo-600 hover:bg-indigo-700 text-white text-[9px] font-black px-2 py-0.5 rounded-full shadow-md border border-indigo-300 flex items-center gap-1 cursor-pointer"
                                  title="➕ Agregar fila arriba"
                                >
                                  <Plus size={10} className="stroke-[3]" />
                                  <span>Fila Arriba</span>
                                </button>
                              </div>
                              <div className="absolute -bottom-3 left-1/2 -translate-x-1/2 z-50 pointer-events-auto">
                                <button
                                  type="button"
                                  onClick={(e) => { e.stopPropagation(); handleAddRowBottom(); }}
                                  className="bg-indigo-600 hover:bg-indigo-700 text-white text-[9px] font-black px-2 py-0.5 rounded-full shadow-md border border-indigo-300 flex items-center gap-1 cursor-pointer"
                                  title="➕ Agregar fila abajo"
                                >
                                  <Plus size={10} className="stroke-[3]" />
                                  <span>Fila Abajo</span>
                                </button>
                              </div>
                              <div className="absolute top-1/2 -left-3 -translate-y-1/2 z-50 pointer-events-auto">
                                <button
                                  type="button"
                                  onClick={(e) => { e.stopPropagation(); handleAddColLeft(); }}
                                  className="bg-indigo-600 hover:bg-indigo-700 text-white text-[9px] font-black px-1.5 py-0.5 rounded-full shadow-md border border-indigo-300 flex items-center gap-0.5 cursor-pointer"
                                  title="➕ Agregar columna a la izquierda"
                                >
                                  <Plus size={10} className="stroke-[3]" />
                                </button>
                              </div>
                              <div className="absolute top-1/2 -right-3 -translate-y-1/2 z-50 pointer-events-auto">
                                <button
                                  type="button"
                                  onClick={(e) => { e.stopPropagation(); handleAddColRight(); }}
                                  className="bg-indigo-600 hover:bg-indigo-700 text-white text-[9px] font-black px-1.5 py-0.5 rounded-full shadow-md border border-indigo-300 flex items-center gap-0.5 cursor-pointer"
                                  title="➕ Agregar columna a la derecha"
                                >
                                  <Plus size={10} className="stroke-[3]" />
                                </button>
                              </div>
                              <div className="absolute -top-2 -right-2 z-50 pointer-events-auto">
                                <button
                                  type="button"
                                  onClick={(e) => { e.stopPropagation(); handleRestoreCell(rIndex, cIndex); }}
                                  className="bg-emerald-600 hover:bg-emerald-700 text-white p-1 rounded-full shadow-md border border-emerald-300 cursor-pointer"
                                  title="Restaurar celda funcional"
                                >
                                  <RotateCcw size={10} />
                                </button>
                              </div>
                            </>
                          )}
                        </div>
                      );
                    }

                    const colSpan = cell?.colSpan || 1;
                    const rowSpan = cell?.rowSpan || 1;
                    const isMerged = colSpan > 1 || rowSpan > 1;

                    let cellItems = cell?.items || [];
                    if (cellItems.length === 0 && cell?.articleId) {
                      // Backward compat
                      cellItems = [{ id: 'legacy', articleId: cell.articleId, quantity: cell.quantity || 0 }];
                    }

                    let cellColor = "bg-slate-50 border-slate-200";
                    let hasMatch = false;
                    let unknownCount = 0;
                    
                    if (cellItems.length > 0) {
                       
                       let hasRed = false, hasYellow = false, hasGreen = false, hasUnknown = false;
                       let maxCellExits = 0;

                       cellItems.forEach((i: any) => {
                          const a = articleMap.get(i.articleId?.trim().toUpperCase());
                          const isUnk = isArticleUnknown(i.articleId, a);
                          if (isUnk) {
                             hasUnknown = true;
                             unknownCount++;
                          } else if (a) {
                             if (a.status === 'SCRAP' || a.status === 'DAMAGED') hasRed = true;
                             else if (a.status === 'SLOW' || a.status === 'OFFLINE') hasYellow = true;
                             else hasGreen = true;
                          } else {
                             hasUnknown = true;
                             unknownCount++;
                          }

                          if (searchQuery) {
                             if (i.articleId.toLowerCase().includes(searchQuery.toLowerCase()) || 
                                (a && a.description && a.description.toLowerCase().includes(searchQuery.toLowerCase()))) {
                                hasMatch = true;
                             }
                          }
                          
                          if (viewMode === 'HEATMAP') {
                             const record = inventoryRecords.find(r => r.id === i.articleId);
                             if (record) {
                                maxCellExits = Math.max(maxCellExits, record.exits || 0);
                             }
                          }
                       });

                       if (hasMatch) {
                          cellColor = 'bg-purple-500 border-purple-700 text-white shadow-lg shadow-purple-500/50';
                       } else if (searchQuery) {
                          cellColor = 'bg-slate-200 border-slate-300 opacity-50'; // Dim non-matches
                       } else if (viewMode === 'DISABLED') {
                          cellColor = 'bg-slate-200 border-slate-300';
                       } else if (viewMode === 'EMPTY') {
                          cellColor = 'bg-slate-200 border-slate-300 opacity-50'; // Dimmed because it's not empty
                       } else if (viewMode === 'UNKNOWN') {
                          cellColor = hasUnknown ? 'bg-cyan-200 border-cyan-400' : 'bg-slate-200 border-slate-300 opacity-50';
                       } else if (viewMode === 'HEATMAP') {
                          cellColor = getCellHeatmapColor(maxCellExits, maxExits);
                       } else {
                          // DEFAULT MODE
                          if (hasRed) {
                             cellColor = 'bg-red-200 border-red-400';
                          } else if (hasYellow) {
                             cellColor = 'bg-yellow-200 border-yellow-400';
                          } else if (hasUnknown) {
                             cellColor = 'bg-cyan-200 border-cyan-400';
                          } else if (hasGreen) {
                             cellColor = 'bg-green-200 border-green-400';
                          }
                       }
                    } else {
                       // Empty cell
                       if (searchQuery) {
                          cellColor = 'bg-slate-200 border-slate-300 opacity-50'; // Dim empty if searching
                       } else if (viewMode === 'EMPTY') {
                          cellColor = 'bg-green-200 border-green-400 shadow-inner'; // Highlight empty
                       }
                    }
                    
                    const cellId = `${rack?.id}-${rIndex}-${cIndex}`;
                    const isSource = draggedCell?.row === rIndex && draggedCell?.col === cIndex;
                    const isTarget = dropTarget?.row === rIndex && dropTarget?.col === cIndex && !isSource;
                    const isSelectedForMove = reorderSourceCell?.row === rIndex && reorderSourceCell?.col === cIndex;
                    const cellGradientStyle = getCellCssGradient(cellItems, viewMode, articleMap, inventoryRecords, maxExits, searchQuery);

                    const isTargetCell = targetInspectionCell ? targetInspectionCell.row === rIndex && targetInspectionCell.col === cIndex : false;
                    const targetItemMatch = targetInspectionArticleId
                      ? cellItems.find((i: any) => i.articleId?.trim().toUpperCase() === targetInspectionArticleId.trim().toUpperCase())
                      : null;
                    const containsTargetArticle = Boolean(targetItemMatch);
                    const isHighlightedTarget = isTargetCell || containsTargetArticle;

                    const isInMulti = Boolean(selectionBounds?.isMulti && isCellInSelection(rIndex, cIndex));
                    const isMultiAnchor = Boolean(selectionBounds?.isMulti && selectedRange?.startRow === rIndex && selectedRange?.startCol === cIndex);

                    return (
                      <div 
                        key={cellId} 
                        data-cell-row={rIndex}
                        data-cell-col={cIndex}
                        onMouseEnter={() => setHoveredCell({ row: rIndex, col: cIndex })}
                        onMouseLeave={() => setHoveredCell(null)}
                        onDragOver={(e) => {
                          if (draggedSidebarArticle) {
                            e.preventDefault();
                            e.dataTransfer.dropEffect = 'move';
                            if (sidebarArticleHoverCell?.row !== rIndex || sidebarArticleHoverCell?.col !== cIndex) {
                              setSidebarArticleHoverCell({ row: rIndex, col: cIndex });
                            }
                          }
                        }}
                        onDragLeave={(e) => {
                          if (sidebarArticleHoverCell?.row === rIndex && sidebarArticleHoverCell?.col === cIndex) {
                            const related = e.relatedTarget as Node | null;
                            if (!e.currentTarget.contains(related)) {
                              setSidebarArticleHoverCell(null);
                            }
                          }
                        }}
                        onDrop={(e) => {
                          if (draggedSidebarArticle) {
                            e.preventDefault();
                            handleDropSidebarArticle(draggedSidebarArticle, rIndex, cIndex);
                            setDraggedSidebarArticle(null);
                            setSidebarArticleHoverCell(null);
                          }
                        }}
                        style={{ 
                          gridRow: `${rIndex + 1} / span ${rowSpan}`,
                          gridColumn: `${cIndex + 1} / span ${colSpan}`,
                          touchAction: reorderMode || isDraggingRef.current || reorderSourceCell ? 'none' : 'auto',
                          ...cellGradientStyle
                        }}
                        className={`${
                          sidebarArticleHoverCell?.row === rIndex && sidebarArticleHoverCell?.col === cIndex
                            ? 'ring-4 ring-emerald-500 border-emerald-600 bg-emerald-100/95 scale-[1.04] z-50 shadow-2xl animate-pulse'
                            : isInMulti
                            ? 'ring-4 ring-indigo-500 bg-indigo-50/95 border-indigo-500 shadow-xl z-20 scale-[1.01]'
                            : isHighlightedTarget
                              ? 'bg-amber-100/95 border-amber-500 ring-4 ring-amber-400 ring-offset-2 ring-offset-slate-900 shadow-2xl scale-[1.03] z-20'
                              : cellGradientStyle.background 
                                ? 'border' 
                                : cellColor
                        } rounded-lg shadow-inner border flex flex-col justify-between relative select-none transition-all ${
                          rowDensity === 'compact' ? 'p-1' : rowDensity === 'expanded' ? 'p-3' : 'p-1.5 md:p-2'
                        } ${
                          isMerged ? 'ring-2 ring-indigo-500 shadow-md' : ''
                        } ${
                          isSource ? 'opacity-30 border-dashed border-2 border-blue-500 scale-95' : ''
                        } ${
                          isTarget ? 'ring-4 ring-blue-500 border-blue-600 bg-blue-100/90 scale-105 z-20 shadow-xl' : ''
                        } ${
                          isSelectedForMove ? 'ring-4 ring-amber-500 border-amber-600 bg-amber-100/95 scale-105 z-20 shadow-2xl animate-pulse' : ''
                        } ${
                          reorderSourceCell && !isSelectedForMove ? 'hover:ring-2 hover:ring-blue-400 cursor-pointer' : ''
                        } ${
                          !isInMulti && selectedCell?.row === rIndex && selectedCell?.col === cIndex ? 'ring-4 ring-blue-500 z-20' : ''
                        } ${
                          hoveredCell?.row === rIndex && hoveredCell?.col === cIndex ? 'z-40' : ''
                        } ${
                          reorderMode && cellItems.length > 0 
                            ? 'cursor-grab active:cursor-grabbing hover:scale-[1.02] touch-none' 
                            : 'cursor-pointer hover:opacity-90'
                        }`}
                        onPointerDown={(e) => {
                          if (isVentas || e.button !== 0) return;
                          pointerStartRef.current = {
                            x: e.clientX,
                            y: e.clientY,
                            row: rIndex,
                            col: cIndex,
                            time: Date.now()
                          };

                          if (reorderMode && cellItems.length > 0) {
                            if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
                            holdTimerRef.current = setTimeout(() => {
                              if (pointerStartRef.current) {
                                startDrag(rIndex, cIndex, pointerStartRef.current.x, pointerStartRef.current.y);
                              }
                            }, 350);
                          }
                        }}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          if (isVentas) return;
                          let existingItems = cell?.items || [];
                          if (existingItems.length === 0 && cell?.articleId) {
                            existingItems = [{ id: Date.now().toString(), articleId: cell.articleId, quantity: cell.quantity || 0 }];
                          }
                          const isDivided = Boolean(
                            (cell?.subdivisions && cell.subdivisions > 1) ||
                            (cell?.splitType && cell.splitType !== 'none') ||
                            cell?.layoutTree
                          );
                          setSelectedCell({
                            row: rIndex,
                            col: cIndex,
                            items: [...existingItems],
                            activeSubSlot: isDivided ? 'ALL' : undefined
                          });
                          setCellConfigModalTab('SUBDIVISIONS');
                          setShowCellConfigModal(true);
                          if (navigator.vibrate) navigator.vibrate([30]);
                        }}
                        onClick={(e: React.MouseEvent) => {
                          if (isDraggingRef.current) return;

                          // Mobile double-tap detection (< 320ms on same row/col)
                          const now = Date.now();
                          if (
                            lastCellTapRef.current && 
                            lastCellTapRef.current.row === rIndex && 
                            lastCellTapRef.current.col === cIndex && 
                            (now - lastCellTapRef.current.time) < 320
                          ) {
                            lastCellTapRef.current = null;
                            if (!isVentas) {
                              let existingItems = cell?.items || [];
                              if (existingItems.length === 0 && cell?.articleId) {
                                existingItems = [{ id: Date.now().toString(), articleId: cell.articleId, quantity: cell.quantity || 0 }];
                              }
                              const isDivided = Boolean(
                                (cell?.subdivisions && cell.subdivisions > 1) ||
                                (cell?.splitType && cell.splitType !== 'none') ||
                                cell?.layoutTree
                              );
                              setSelectedCell({
                                row: rIndex,
                                col: cIndex,
                                items: [...existingItems],
                                activeSubSlot: isDivided ? 'ALL' : undefined
                              });
                              setCellConfigModalTab('SUBDIVISIONS');
                              setShowCellConfigModal(true);
                              if (navigator.vibrate) navigator.vibrate([30]);
                              return;
                            }
                          }
                          lastCellTapRef.current = { time: now, row: rIndex, col: cIndex };

                          // Shift + Click or Range Selection Mode (Allows selecting above, below, left, right or rectangular)
                          const isShift = (e.shiftKey || rangeSelectMode) && !isVentas;
                          if (isShift && selectedCell) {
                            setSelectedRange({
                              startRow: selectedCell.row,
                              startCol: selectedCell.col,
                              endRow: rIndex,
                              endCol: cIndex
                            });
                            if (navigator.vibrate) navigator.vibrate([20]);
                            return;
                          }

                          // Tap-to-move flow in reorderMode or when reorderSourceCell is set
                          if (reorderMode || reorderSourceCell) {
                            if (!reorderSourceCell) {
                              if (cellItems.length > 0) {
                                setReorderSourceCell({ row: rIndex, col: cIndex, items: cellItems });
                                if (navigator.vibrate) navigator.vibrate([25]);
                              }
                              return;
                            } else {
                              if (reorderSourceCell.row === rIndex && reorderSourceCell.col === cIndex) {
                                setReorderSourceCell(null);
                                return;
                              }
                              executeMoveAndShift(reorderSourceCell.row, reorderSourceCell.col, rIndex, cIndex);
                              setReorderSourceCell(null);
                              return;
                            }
                          }

                          // Clear previous range selection on normal click without Shift
                          if (selectedRange) {
                            setSelectedRange(null);
                          }

                          let existingItems = cell?.items || [];
                          if (existingItems.length === 0 && cell?.articleId) {
                             existingItems = [{ id: Date.now().toString(), articleId: cell.articleId, quantity: cell.quantity || 0 }];
                          }
                          const isDivided = Boolean(
                            (cell?.subdivisions && cell.subdivisions > 1) ||
                            (cell?.splitType && cell.splitType !== 'none') ||
                            cell?.layoutTree
                          );
                          setSelectedCell({
                            row: rIndex,
                            col: cIndex,
                            items: [...existingItems],
                            activeSubSlot: isDivided ? 'ALL' : undefined
                          });
                          setEditingItem(null);
                        }}
                      >
                        {/* Drag handle icon in reorder mode */}
                        {reorderMode && cellItems.length > 0 && (
                          <span className="absolute top-1 left-1 text-slate-400 pointer-events-none">
                            <GripVertical size={13} />
                          </span>
                        )}

                        {/* Selected for move overlay */}
                        {isSelectedForMove && (
                          <div className="absolute inset-0 bg-amber-500/90 text-slate-950 font-bold flex flex-col items-center justify-center p-1 rounded z-20 pointer-events-none">
                            <ArrowDownUp size={18} className="animate-bounce mb-0.5 text-slate-950" />
                            <span className="text-[10px] leading-tight text-center font-extrabold">Seleccionada</span>
                            <span className="text-[9px] opacity-90">Toca destino</span>
                          </div>
                        )}

                        {/* Drop target visual overlay */}
                        {isTarget && (
                          <div className="absolute inset-0 bg-blue-600/95 text-white flex flex-col items-center justify-center p-1 rounded z-20 animate-pulse text-center pointer-events-none">
                            <ArrowDown size={18} className="animate-bounce mb-0.5" />
                            <span className="text-[10px] font-bold leading-tight">
                              {cellItems.length > 0 ? 'Desplazar abajo' : 'Colocar aquí'}
                            </span>
                          </div>
                        )}

                        {/* Multi-Selection Range Overlay Badge */}
                        {isInMulti && (
                          <div className="absolute -top-2.5 left-1/2 -translate-x-1/2 z-30 pointer-events-none">
                            <span className={`inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-[9px] font-black shadow-md border ${
                              isMultiAnchor 
                                ? 'bg-indigo-600 text-white border-indigo-400 animate-pulse' 
                                : 'bg-indigo-100 text-indigo-900 border-indigo-300'
                            }`}>
                              {isMultiAnchor ? '🎯 Inicio' : '🔗 Rango'}
                            </span>
                          </div>
                        )}

                        {/* Target Inspection Glowing Pin Badge */}
                        {isHighlightedTarget && (
                          <span className="absolute -top-3.5 -right-2 z-30 flex items-center gap-1 bg-amber-400 text-slate-950 font-black text-[9px] px-2 py-0.5 rounded-full shadow-lg border border-amber-300 animate-bounce pointer-events-none">
                            <MapPin size={10} className="fill-slate-950 shrink-0" />
                            <span>AQUÍ ESTÁ</span>
                          </span>
                        )}

                        {/* Hover Floating Controls for Adding Rows / Columns & Irregular Racks */}
                        {hoveredCell?.row === rIndex && hoveredCell?.col === cIndex && !reorderMode && !isVentas && (
                          <>
                            {/* + Fila Arriba (Top) */}
                            <div className="absolute -top-3.5 left-1/2 -translate-x-1/2 z-50 pointer-events-auto">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleAddRowTop();
                                }}
                                className="bg-indigo-600 hover:bg-indigo-700 active:scale-95 text-white text-[9px] font-black px-2 py-0.5 rounded-full shadow-lg border border-indigo-300 flex items-center gap-1 cursor-pointer transition-all hover:ring-2 hover:ring-indigo-300"
                                title="➕ Agregar fila arriba en el rack"
                              >
                                <Plus size={10} className="stroke-[3]" />
                                <span>Fila Arriba</span>
                              </button>
                            </div>

                            {/* + Fila Abajo (Bottom) */}
                            <div className="absolute -bottom-3.5 left-1/2 -translate-x-1/2 z-50 pointer-events-auto">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleAddRowBottom();
                                }}
                                className="bg-indigo-600 hover:bg-indigo-700 active:scale-95 text-white text-[9px] font-black px-2 py-0.5 rounded-full shadow-lg border border-indigo-300 flex items-center gap-1 cursor-pointer transition-all hover:ring-2 hover:ring-indigo-300"
                                title="➕ Agregar fila abajo en el rack"
                              >
                                <Plus size={10} className="stroke-[3]" />
                                <span>Fila Abajo</span>
                              </button>
                            </div>

                            {/* + Col Izquierda (Left) */}
                            <div className="absolute top-1/2 -left-3.5 -translate-y-1/2 z-50 pointer-events-auto">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleAddColLeft();
                                }}
                                className="bg-indigo-600 hover:bg-indigo-700 active:scale-95 text-white text-[9px] font-black px-1.5 py-0.5 rounded-full shadow-lg border border-indigo-300 flex items-center gap-0.5 cursor-pointer transition-all hover:ring-2 hover:ring-indigo-300"
                                title="➕ Agregar columna a la izquierda en el rack"
                              >
                                <Plus size={10} className="stroke-[3]" />
                              </button>
                            </div>

                            {/* + Col Derecha (Right) */}
                            <div className="absolute top-1/2 -right-3.5 -translate-y-1/2 z-50 pointer-events-auto">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleAddColRight();
                                }}
                                className="bg-indigo-600 hover:bg-indigo-700 active:scale-95 text-white text-[9px] font-black px-1.5 py-0.5 rounded-full shadow-lg border border-indigo-300 flex items-center gap-0.5 cursor-pointer transition-all hover:ring-2 hover:ring-indigo-300"
                                title="➕ Agregar columna a la derecha en el rack"
                              >
                                <Plus size={10} className="stroke-[3]" />
                              </button>
                            </div>

                            {/* Quick Irregular Toggle Icon (Top-right) */}
                            <div className="absolute -top-2 -right-2 z-50 pointer-events-auto">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleDeleteCell(rIndex, cIndex);
                                }}
                                className="p-1 rounded-full text-[9px] font-black shadow-md border bg-white hover:bg-red-50 text-slate-700 hover:text-red-600 border-slate-300 cursor-pointer transition-all"
                                title="Deshabilitar celda (crear hueco para rack irregular)"
                              >
                                <EyeOff size={10} />
                              </button>
                            </div>
                          </>
                        )}

                        {/* Drop Target Indicator for Dragged Sidebar Article */}
                        {sidebarArticleHoverCell?.row === rIndex && sidebarArticleHoverCell?.col === cIndex && draggedSidebarArticle && (
                          <div className="absolute inset-0 bg-emerald-600/30 backdrop-blur-[1px] border-2 border-emerald-500 rounded-lg flex flex-col items-center justify-center p-1 z-50 pointer-events-none animate-in fade-in duration-100">
                            <div className="bg-emerald-600 text-white text-[10px] font-black px-2 py-0.5 rounded-full shadow-md flex items-center gap-1">
                              <Package size={11} />
                              <span>Soltar aquí (F{rIndex + 1}-C{cIndex + 1})</span>
                            </div>
                          </div>
                        )}

                        {/* CELL SPLIT / SUBDIVIDED: CUSTOM LAYOUT TREE */}
                        {cell?.layoutTree ? (
                          <div className="flex h-full w-full -m-1 md:-m-1.5 overflow-hidden rounded-lg">
                            {renderCellLayoutNode(cell.layoutTree, cellItems, rIndex, cIndex)}
                          </div>
                        ) : cell?.splitType === 'horizontal' ? (
                          <div className="flex flex-col h-full w-full divide-y-2 divide-dashed divide-indigo-400 -m-1 md:-m-1.5 overflow-hidden rounded-lg">
                            {(() => {
                              const numSubs = cell.subdivisions && cell.subdivisions > 1 ? cell.subdivisions : 2;
                              const heightPercent = `${100 / numSubs}%`;
                              return Array.from({ length: numSubs }).map((_, slotIdx) => {
                                const slotLetter = String.fromCharCode(65 + slotIdx);
                                const slotNum = String(slotIdx + 1);
                                const isSlotActive = selectedCell?.row === rIndex && selectedCell?.col === cIndex && (
                                  selectedCell?.activeSubSlot === 'ALL' ||
                                  matchesSubSlot(selectedCell?.activeSubSlot, slotNum)
                                );

                                const slotItems = cellItems.filter((i: any) => 
                                  matchesSubSlot(i.subSlot, slotNum)
                                );
                                const slotTotalQty = slotItems.reduce((s: number, i: any) => s + (Number(i.quantity) || 0), 0);

                                const levelName = numSubs === 2
                                  ? (slotIdx === 0 ? 'Arriba' : 'Abajo')
                                  : (slotIdx === 0 ? 'Arriba' : slotIdx === numSubs - 1 ? 'Abajo' : `Niv ${slotIdx + 1}`);

                                return (
                                  <div 
                                    key={slotLetter}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setSelectedCell({ row: rIndex, col: cIndex, items: cellItems, activeSubSlot: slotNum });
                                      setEditingItem(null);
                                    }}
                                    style={{ height: heightPercent, flexBasis: heightPercent }}
                                    className={`min-h-0 flex-1 flex flex-col justify-between p-0.5 md:p-1 transition-all cursor-pointer overflow-hidden ${
                                      isSlotActive
                                        ? 'bg-indigo-100/95 ring-2 ring-indigo-500 z-10'
                                        : 'hover:bg-indigo-50/70'
                                    }`}
                                  >
                                    <div className="flex items-center justify-between text-[7.5px] md:text-[9px] font-mono font-black text-slate-800 leading-none shrink-0 w-full overflow-hidden">
                                      <span className="bg-white/90 px-0.5 py-0.2 rounded border border-slate-300 truncate" title={`Fila ${rIndex + 1}-Col ${cIndex + 1}.${slotLetter}`}>
                                        F{rIndex + 1}-C{cIndex + 1}.{slotLetter}
                                      </span>
                                      <span className="text-[6.5px] md:text-[8px] bg-indigo-200 text-indigo-900 px-1 rounded font-extrabold shrink-0">
                                        {levelName}
                                      </span>
                                    </div>
                                    <div className="flex-1 w-full flex items-center justify-center min-w-0 overflow-hidden my-auto pointer-events-none">
                                      {renderSlotContent(slotItems, rowDensity, targetInspectionArticleId, true)}
                                    </div>
                                    <div className="flex items-center justify-between text-[7px] md:text-[8.5px] text-slate-700 font-bold leading-none shrink-0 w-full overflow-hidden">
                                      <span className="bg-white/70 px-0.5 rounded truncate">
                                        Tot: {slotTotalQty}
                                      </span>
                                    </div>
                                  </div>
                                );
                              });
                            })()}
                          </div>
                        ) : cell?.splitType === 'vertical' || (cell?.subdivisions && cell.subdivisions > 1) ? (
                          <div className="flex h-full w-full divide-x-2 divide-dashed divide-indigo-400 -m-1 md:-m-1.5 overflow-hidden rounded-lg">
                            {(() => {
                              const numSubs = cell.subdivisions && cell.subdivisions > 1 ? cell.subdivisions : 2;
                              const widthPercent = `${100 / numSubs}%`;
                              return Array.from({ length: numSubs }).map((_, slotIdx) => {
                                const slotLetter = String.fromCharCode(65 + slotIdx);
                                const slotNum = String(slotIdx + 1);
                                const isSlotActive = selectedCell?.row === rIndex && selectedCell?.col === cIndex && (
                                  selectedCell?.activeSubSlot === 'ALL' ||
                                  matchesSubSlot(selectedCell?.activeSubSlot, slotNum)
                                );

                                const slotItems = cellItems.filter((i: any) => 
                                  matchesSubSlot(i.subSlot, slotNum)
                                );
                                const slotTotalQty = slotItems.reduce((s: number, i: any) => s + (Number(i.quantity) || 0), 0);

                                return (
                                  <div 
                                    key={slotLetter}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setSelectedCell({ row: rIndex, col: cIndex, items: cellItems, activeSubSlot: slotNum });
                                      setEditingItem(null);
                                    }}
                                    style={{ width: widthPercent, flexBasis: widthPercent }}
                                    className={`min-w-0 shrink-0 flex flex-col justify-between p-0.5 md:p-1 transition-all cursor-pointer overflow-hidden ${
                                      isSlotActive
                                        ? 'bg-indigo-100/95 ring-2 ring-indigo-500 z-10'
                                        : 'hover:bg-indigo-50/70'
                                    }`}
                                  >
                                    <div className="flex items-center justify-between text-[7.5px] md:text-[9px] font-mono font-black text-slate-800 leading-none shrink-0 w-full overflow-hidden">
                                      <span className="bg-white/90 px-0.5 py-0.2 rounded border border-slate-300 truncate" title={`Fila ${rIndex + 1}-Col ${cIndex + 1}.${slotLetter}`}>
                                        .{slotLetter}
                                      </span>
                                      <span className="text-[6.5px] md:text-[8px] bg-indigo-200 text-indigo-900 px-1 rounded font-extrabold shrink-0">
                                        #{slotNum}
                                      </span>
                                    </div>
                                    <div className="flex-1 w-full flex items-center justify-center min-w-0 overflow-hidden my-auto pointer-events-none">
                                      {renderSlotContent(slotItems, rowDensity, targetInspectionArticleId, true)}
                                    </div>
                                    <div className="flex items-center justify-between text-[7px] md:text-[8.5px] text-slate-700 font-bold leading-none shrink-0 w-full overflow-hidden">
                                      <span className="bg-white/70 px-0.5 rounded truncate">
                                        Tot: {slotTotalQty}
                                      </span>
                                    </div>
                                  </div>
                                );
                              });
                            })()}
                          </div>
                        ) : (
                          <>
                            {/* Standard Header */}
                            <div className="flex items-center justify-between w-full pointer-events-none leading-none z-10">
                              <div className="flex items-center gap-1">
                                <span className="text-[9px] md:text-[11px] font-mono font-black text-slate-800 bg-white/90 px-1 py-0.5 rounded shadow-2xs border border-slate-300/60">
                                  F{rIndex + 1}-C{cIndex + 1}
                                </span>
                                {isMerged && (
                                  <span className="text-[8px] md:text-[9px] font-black bg-indigo-600 text-white px-1.5 py-0.5 rounded shadow-2xs border border-indigo-400">
                                    📐 {rowSpan > 1 ? `${rowSpan}F` : ''}{rowSpan > 1 && colSpan > 1 ? '×' : ''}{colSpan > 1 ? `${colSpan}C` : ''}
                                  </span>
                                )}
                              </div>
                              {cellItems.some((i: any) => i.notes) && (
                                <span className="text-amber-800 bg-amber-200/95 rounded-full p-0.5 shadow-xs border border-amber-400" title="Tiene observaciones">
                                  <StickyNote size={10} />
                                </span>
                              )}
                            </div>

                            {/* Slot Content (Supports grouped Boxes or loose items) */}
                            {renderSlotContent(cellItems, rowDensity, targetInspectionArticleId, false)}

                            {/* Footer */}
                            {cellItems.length > 0 ? (
                              <div className="flex items-center justify-between w-full text-[9px] md:text-[11px] text-slate-700 font-bold px-0.5 pointer-events-none leading-none mt-0.5">
                                <span className="bg-white/80 px-1 py-0.2 rounded truncate font-mono text-[8.5px] md:text-[10px] text-slate-900 border border-slate-300/60 shadow-2xs" title="Total de piezas físicas en esta celda">
                                  Fís: {cellItems.reduce((acc: number, item: any) => acc + item.quantity, 0)} pz
                                </span>
                                {cellItems.length > 1 && (
                                  <span className="text-[8px] bg-slate-200/90 px-1 rounded font-black text-slate-700">
                                    +{cellItems.length}
                                  </span>
                                )}
                              </div>
                            ) : (
                              <div className="h-1 pointer-events-none"></div>
                            )}
                          </>
                        )}
                      </div>
                    );
                  })
                ))}
                </div>
              </div>

            {/* Bottom helper info */}
            <div className="w-full flex items-center justify-center p-1.5 mt-1 text-slate-400 text-[11px] font-medium shrink-0">
              <span>{reorderMode ? 'Arrastra divisiones para mover' : 'Toca cualquier celda para ver artículos, organizarla o eliminarla'}</span>
            </div>
          </div>
        </div>

            {/* Floating MiniMap Widget on Bottom of the Rack Grid (Movable horizontally side-to-side) */}
            {foundRoom && showMiniMap && (
              <div 
                ref={miniMapBoxRef}
                style={getMiniMapFloatingStyle()}
                className="select-none"
              >
                <div className={`shadow-2xl rounded-2xl border border-slate-700 bg-slate-950/95 backdrop-blur-md overflow-hidden ${
                  isMiniMapExpanded ? 'w-88 sm:w-[460px]' : 'w-72 sm:w-80'
                }`}>
                  {/* MiniMap Header (Arrastrable de lado a lado horizontalmente) */}
                  <div 
                    onPointerDown={handleMiniMapPointerDown}
                    onPointerMove={handleMiniMapPointerMove}
                    onPointerUp={handleMiniMapPointerUp}
                    onPointerCancel={handleMiniMapPointerUp}
                    className="px-3 py-2 bg-slate-900/90 border-b border-slate-800 flex items-center justify-between gap-2 cursor-grab active:cursor-grabbing touch-none select-none"
                    title="Arrastra horizontalmente de lado a lado"
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="w-2 h-2 rounded-full bg-orange-500 animate-ping shrink-0" />
                      <span className="text-xs font-bold text-white truncate">
                        Plano: {foundRoom.name}
                      </span>
                      <span className="text-slate-500 hover:text-slate-300 transition-colors p-0.5 rounded ml-0.5" title="Arrastra horizontalmente de lado a lado">
                        <MoveHorizontal size={13} />
                      </span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {/* Botón para mover de lado a lado con 1 toque */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleMiniMapSide();
                        }}
                        className="p-1 text-slate-400 hover:text-white rounded hover:bg-slate-800 transition-colors"
                        title={miniMapSide === 'left' ? "Mover al lado derecho" : "Mover al lado izquierdo"}
                      >
                        <ArrowLeftRight size={13} />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setIsMiniMapExpanded(prev => !prev);
                        }}
                        className="p-1 text-slate-400 hover:text-white rounded hover:bg-slate-800 transition-colors"
                        title={isMiniMapExpanded ? "Reducir tamaño" : "Ampliar mapa"}
                      >
                        {isMiniMapExpanded ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setShowMiniMap(false);
                        }}
                        className="p-1 text-slate-400 hover:text-white rounded hover:bg-slate-800 transition-colors"
                        title="Minimizar mapa"
                      >
                        <ChevronDown size={14} />
                      </button>
                    </div>
                  </div>

                  {/* MiniMap Component */}
                  <WarehouseMiniMap
                    room={foundRoom}
                    activeRackId={rack.id}
                    otherLocationRackIds={otherLocationRackIds}
                    onSelectRack={(newRackId) => {
                      if (newRackId !== rack.id) {
                        setActiveRack(newRackId);
                      }
                    }}
                  />
                </div>
              </div>
            )}

            {/* Floating button to restore MiniMap if minimized */}
            {foundRoom && !showMiniMap && (
              <button
                type="button"
                onClick={() => setShowMiniMap(true)}
                className={`absolute bottom-3 z-30 flex items-center gap-2 px-3.5 py-2 bg-slate-900/95 hover:bg-slate-800 text-white rounded-xl shadow-2xl border border-slate-700 text-xs font-bold cursor-pointer group active:scale-95 transition-all ${
                  miniMapSide === 'left' ? 'left-3' : 'right-3'
                }`}
                title="Abrir mapa de ubicación del rack"
              >
                <span className="w-2.5 h-2.5 rounded-full bg-orange-500 animate-ping" />
                <MapPin size={14} className="text-orange-400 group-hover:scale-110 transition-transform" />
                <span>Ver {rack.name} en Plano</span>
              </button>
            )}
          </div>

          {/* Divisor interactivo / Resizer con flechas de desplazamiento horizontal */}
          {selectedCell && (
            <div
              onMouseDown={handleResizerMouseDown}
              onTouchStart={handleResizerTouchStart}
              onDoubleClick={handleResizerDoubleClick}
              className={`hidden md:flex w-2.5 hover:w-3.5 bg-slate-200/90 hover:bg-indigo-500 active:bg-indigo-600 cursor-col-resize transition-all select-none items-center justify-center shrink-0 z-30 group relative shadow-2xs border-x border-slate-300/40 ${
                isResizingSidebar ? 'bg-indigo-600 w-3.5 ring-2 ring-indigo-400' : ''
              }`}
              title="↔ Arrastra a la izquierda o derecha para cambiar el ancho de la barra lateral (Doble clic para restablecer a 420px)"
            >
              {/* Indicador visual de agarre tipo grip CAD con flechas */}
              <div className="flex flex-col items-center justify-center text-slate-400 group-hover:text-white transition-colors pointer-events-none">
                <GripVertical size={14} />
              </div>

              {/* Tooltip flotante mientras se arrastra */}
              {isResizingSidebar && (
                <div className="absolute top-4 -left-14 bg-slate-900 text-white font-mono text-[10px] font-bold px-2 py-0.5 rounded shadow-lg pointer-events-none whitespace-nowrap z-50 animate-in fade-in">
                  {sidebarWidth}px
                </div>
              )}
            </div>
          )}

          {/* Side Panel for Subdivisions */}
          {selectedCell && (
            <div 
              style={{
                width: isDesktop ? `${sidebarWidth}px` : '100%'
              }}
              className="border-t md:border-t-0 border-slate-200 bg-white flex flex-col h-full overflow-hidden shrink-0"
            >
              {/* Header */}
              <div className="p-3 bg-slate-50 border-b border-slate-200 flex justify-between items-center shrink-0">
                <div className="flex items-center gap-2">
                  <button 
                    onClick={() => setSelectedCell(null)}
                    className="md:hidden flex items-center gap-1 text-blue-600 hover:text-blue-800 font-semibold text-xs bg-blue-50 hover:bg-blue-100 px-2.5 py-1.5 rounded-lg border border-blue-200 active:scale-95 transition-all"
                  >
                    <ArrowLeft size={15} /> Volver al Rack
                  </button>
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="font-bold text-slate-800 text-sm leading-tight">
                        Fila {selectedCell.row + 1} • Columna {selectedCell.col + 1}
                      </h3>
                      {!isVentas && !currentSelectedCellRecord?.disabled && (
                        <button
                          type="button"
                          onClick={() => handleDeleteCell(selectedCell.row, selectedCell.col)}
                          className="flex items-center gap-1 text-xs font-bold text-red-600 bg-red-50 hover:bg-red-600 hover:text-white active:scale-95 px-2 py-0.5 rounded-lg border border-red-200 hover:border-red-600 transition-all shadow-sm cursor-pointer"
                          title={`Eliminar esta celda (F${selectedCell.row + 1}-C${selectedCell.col + 1})`}
                        >
                          <Trash2 size={13} />
                          <span>Eliminar Celda</span>
                        </button>
                      )}
                      {!isVentas && (
                        <button
                          type="button"
                          onClick={() => handleDeleteRow(selectedCell.row)}
                          className="flex items-center gap-1 text-xs font-bold text-rose-700 bg-rose-50 hover:bg-rose-600 hover:text-white active:scale-95 px-2 py-0.5 rounded-lg border border-rose-300 hover:border-rose-600 transition-all shadow-sm cursor-pointer"
                          title={`Eliminar la Fila ${selectedCell.row + 1} completa de este rack`}
                        >
                          <Trash2 size={13} />
                          <span>Borrar Fila {selectedCell.row + 1}</span>
                        </button>
                      )}
                      {currentSelectedCellRecord?.disabled && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-red-100 text-red-800 border border-red-300">
                          🚫 Eliminada
                        </span>
                      )}
                      {!isVentas && selectedCell.items.length > 0 && !currentSelectedCellRecord?.disabled && (
                        <button
                          type="button"
                          onClick={() => {
                            setMoveTargetRow(selectedCell.row);
                            setMoveTargetCol(selectedCell.col);
                            setShowMoveModal(true);
                          }}
                          className="flex items-center gap-1 text-xs font-bold text-amber-800 bg-amber-100 hover:bg-amber-200 active:scale-95 px-2 py-0.5 rounded-lg border border-amber-300 transition-all shadow-sm"
                          title="Mover o reubicar esta celda"
                        >
                          <ArrowDownUp size={13} />
                          <span>Mover Celda</span>
                        </button>
                      )}
                      {!currentSelectedCellRecord?.disabled && (
                        <button
                          type="button"
                          onClick={handlePrintSingleCellLabel}
                          className="flex items-center gap-1 text-xs font-bold text-slate-700 bg-white hover:bg-slate-100 active:scale-95 px-2 py-0.5 rounded-lg border border-slate-300 transition-all shadow-sm"
                          title="Imprimir sticker con código de barras para esta ubicación"
                        >
                          <Printer size={13} className="text-slate-600" />
                          <span>Etiqueta</span>
                        </button>
                      )}
                      {viewMode === 'UNKNOWN' && (
                        (() => {
                          const unkInCell = selectedCell.items.filter(i => {
                            const a = articleMap.get(i.articleId?.trim().toUpperCase());
                            return isArticleUnknown(i.articleId, a);
                          }).length;
                          return unkInCell > 0 ? (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-cyan-100 text-cyan-800 border border-cyan-300">
                              <AlertTriangle size={11} className="text-cyan-700" /> {unkInCell} Sin Descripción
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
                              <Check size={11} className="text-emerald-700" /> Todos con Descripción
                            </span>
                          );
                        })()
                      )}
                      {viewMode === 'HEATMAP' && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-orange-100 text-orange-800 border border-orange-300">
                          Filtro: Salidas
                        </span>
                      )}
                      {viewMode === 'DEFAULT' && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-300">
                          Filtro: Estado
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] font-semibold text-slate-600">
                      Físico en esta celda: <strong className="text-slate-900 font-bold">{selectedCell.items.reduce((acc, i) => acc + i.quantity, 0)} pzas</strong> ({selectedCell.items.length} artículo{selectedCell.items.length === 1 ? '' : 's'})
                    </span>
                  </div>
                </div>
                <button 
                  onClick={() => setSelectedCell(null)} 
                  className="p-1.5 text-slate-400 hover:text-slate-600 hover:bg-slate-200 rounded-full transition-colors"
                  title="Cerrar detalle"
                >
                  <X size={18}/>
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-3 space-y-4">
                {currentSelectedCellRecord?.disabled ? (
                  <div className="p-6 text-center space-y-4 bg-orange-50/60 rounded-2xl border-2 border-dashed border-orange-300 my-4 shadow-sm animate-in fade-in">
                    <div className="w-14 h-14 mx-auto rounded-full bg-orange-100 flex items-center justify-center text-orange-600 text-2xl shadow-inner">
                      🚫
                    </div>
                    <div>
                      <h4 className="text-base font-extrabold text-slate-800">
                        Celda Fila {selectedCell.row + 1} - Columna {selectedCell.col + 1} Eliminada
                      </h4>
                      <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
                        Esta celda ha sido retirada del rack. No contiene artículos ni participa en el conteo de inventario.
                      </p>
                    </div>
                    {!isVentas && (
                      <div className="space-y-2 w-full">
                        <button
                          type="button"
                          onClick={() => handleRestoreCell(selectedCell.row, selectedCell.col)}
                          className="w-full bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white font-black py-2.5 px-4 rounded-xl shadow-md transition-all flex items-center justify-center gap-2 text-sm cursor-pointer"
                        >
                          <RotateCcw size={16} />
                          <span>Restaurar / Habilitar Celda</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteRow(selectedCell.row)}
                          className="w-full bg-rose-50 hover:bg-rose-600 hover:text-white text-rose-700 border-2 border-rose-300 hover:border-rose-600 font-bold py-2.5 px-4 rounded-xl shadow-xs transition-all flex items-center justify-center gap-2 text-xs cursor-pointer active:scale-95"
                          title={`Eliminar la Fila ${selectedCell.row + 1} completa del rack (quitar todas las celdas F${selectedCell.row + 1}-C*)`}
                        >
                          <Trash2 size={15} />
                          <span>🗑️ Borrar Fila {selectedCell.row + 1} Completa del Rack</span>
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <>
                {/* Action Bar (Camera & Catalog) */}
                {!isVentas && (
                  <div className="flex gap-2 shrink-0">
                    <button 
                      type="button"
                      onClick={() => setShowCamera(true)} 
                      className="flex-1 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 active:scale-[0.98] text-white font-bold py-2.5 px-3 rounded-xl shadow-md shadow-blue-500/20 flex items-center justify-center gap-2 text-sm transition-all"
                    >
                      <Camera size={18} />
                      <span>Escanear con Cámara</span>
                    </button>
                    {articles.length > 0 && (
                      <button 
                        type="button"
                        onClick={() => { setCatalogSearchText(''); setShowCatalogModal(true); }}
                        className="bg-slate-100 hover:bg-slate-200 active:scale-[0.98] text-slate-700 font-semibold py-2.5 px-3 rounded-xl border border-slate-300 flex items-center justify-center gap-1.5 text-sm transition-all shrink-0"
                      >
                        <Search size={16} className="text-slate-500" />
                        <span>Catálogo</span>
                      </button>
                    )}
                  </div>
                )}

                {/* Botón Principal: Configuración de Celda y Divisiones */}
                {!isVentas && (
                  <button
                    type="button"
                    onClick={() => {
                      setCellConfigModalTab('SUBDIVISIONS');
                      setShowCellConfigModal(true);
                    }}
                    className="w-full bg-gradient-to-r from-slate-50 via-white to-indigo-50/60 hover:from-indigo-50 hover:to-indigo-100/70 border border-indigo-200/90 hover:border-indigo-400 rounded-xl p-2.5 shadow-xs flex items-center justify-between text-left transition-all active:scale-[0.99] cursor-pointer group"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="p-2 bg-indigo-600 group-hover:bg-indigo-700 text-white rounded-xl shadow-xs transition-colors shrink-0">
                        <Settings2 size={16} />
                      </div>
                      <div className="min-w-0">
                        <span className="text-xs font-black text-slate-800 block truncate leading-tight">
                          Configuración y Divisiones
                        </span>
                        <span className="text-[10px] text-indigo-700 font-semibold block truncate">
                          {currentSelectedCellRecord?.subdivisions && currentSelectedCellRecord.subdivisions > 1
                            ? currentSelectedCellRecord.splitType === 'horizontal'
                              ? `⬒ ${currentSelectedCellRecord.subdivisions} divisiones horizontales (Niveles)`
                              : `◫ ${currentSelectedCellRecord.subdivisions} divisiones verticales`
                            : currentSelectedCellRecord?.splitType === 'horizontal'
                            ? '⬒ Celda dividida horizontalmente'
                            : currentSelectedCellRecord?.splitType && currentSelectedCellRecord.splitType !== 'none'
                            ? '◫ Celda dividida'
                            : (currentSelectedCellRecord?.colSpan && currentSelectedCellRecord.colSpan > 1) || (currentSelectedCellRecord?.rowSpan && currentSelectedCellRecord.rowSpan > 1)
                            ? `📐 Combinada: ${currentSelectedCellRecord.rowSpan || 1}F × ${currentSelectedCellRecord.colSpan || 1}C`
                            : 'Divisiones, Cajas y Racks Irregulares'}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0 ml-2">
                      {currentSelectedCellRecord?.subdivisions && currentSelectedCellRecord.subdivisions > 1 && (
                        <span className="text-[10px] font-black bg-indigo-200 text-indigo-950 px-2 py-0.5 rounded-full border border-indigo-300">
                          {currentSelectedCellRecord.subdivisions} Div
                        </span>
                      )}
                      <ChevronRight size={16} className="text-slate-400 group-hover:text-indigo-600 transition-colors" />
                    </div>
                  </button>
                )}

                {/* Sub-slot Selector Pills if cell has divisions */}
                {((currentSelectedCellRecord?.subdivisions && currentSelectedCellRecord.subdivisions > 1) || (currentSelectedCellRecord?.splitType && currentSelectedCellRecord.splitType !== 'none') || currentSelectedCellRecord?.layoutTree) && (
                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-2 space-y-1.5 shadow-2xs">
                    <div className="flex items-center justify-between text-[11px] font-bold text-slate-600 px-0.5">
                      <span className="flex items-center gap-1">
                        <Split size={12} className="text-indigo-600" />
                        <span>Sub-división activa:</span>
                      </span>
                      <span className="text-[10px] text-indigo-800 font-extrabold">
                        {selectedCell.activeSubSlot === 'ALL'
                          ? 'Todas las divisiones'
                          : `Ranura: ${selectedCell.activeSubSlot}`}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 overflow-x-auto pb-0.5 no-scrollbar">
                      {/* "Todas" Pill */}
                      {(() => {
                        const isAllActive = selectedCell.activeSubSlot === 'ALL';
                        const totalQty = selectedCell.items.reduce((s: number, i: any) => s + (Number(i.quantity) || 0), 0);
                        return (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedCell({ ...selectedCell, activeSubSlot: 'ALL' });
                              if (editingItem) setEditingItem({ ...editingItem, subSlot: undefined });
                            }}
                            className={`min-w-[55px] py-1.5 px-2 rounded-lg text-xs font-bold transition-all text-center border cursor-pointer ${
                              isAllActive
                                ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                                : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200'
                            }`}
                            title="Ver todos los artículos de la celda completa"
                          >
                            <div className="truncate font-black">Todas</div>
                            <div className="text-[9px] opacity-80">{totalQty} pzs</div>
                          </button>
                        );
                      })()}
                      {currentSelectedCellRecord?.layoutTree ? (
                        getLeafSlots(currentSelectedCellRecord.layoutTree).map(leaf => {
                          const isActive = selectedCell.activeSubSlot !== 'ALL' && matchesSubSlot(selectedCell.activeSubSlot, leaf.id);
                          const slotItems = selectedCell.items.filter((i: any) => matchesSubSlot(i.subSlot, leaf.id));
                          const slotQty = slotItems.reduce((s: number, i: any) => s + (Number(i.quantity) || 0), 0);

                          return (
                            <button
                              key={leaf.id}
                              type="button"
                              onClick={() => {
                                setSelectedCell({ ...selectedCell, activeSubSlot: leaf.id });
                                if (editingItem) setEditingItem({ ...editingItem, subSlot: leaf.id });
                              }}
                              className={`flex-1 min-w-[65px] py-1.5 px-2 rounded-lg text-xs font-bold transition-all text-center border cursor-pointer ${
                                isActive
                                  ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                                  : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200'
                              }`}
                            >
                              <div className="truncate font-black">{leaf.name}</div>
                              <div className="text-[9px] opacity-80">{slotQty} pzs</div>
                            </button>
                          );
                        })
                      ) : (
                        Array.from({ length: currentSelectedCellRecord?.subdivisions && currentSelectedCellRecord.subdivisions > 1 ? currentSelectedCellRecord.subdivisions : 2 }).map((_, slotIdx) => {
                          const totalSubs = currentSelectedCellRecord?.subdivisions && currentSelectedCellRecord.subdivisions > 1 ? currentSelectedCellRecord.subdivisions : 2;
                          const isHorizontal = currentSelectedCellRecord?.splitType === 'horizontal';
                          const slotKey = String(slotIdx + 1);
                          const slotLetter = String.fromCharCode(65 + slotIdx);
                          const isActive = selectedCell.activeSubSlot !== 'ALL' && matchesSubSlot(selectedCell.activeSubSlot, slotKey);
                          const slotItems = selectedCell.items.filter((i: any) => matchesSubSlot(i.subSlot, slotKey));
                          const slotQty = slotItems.reduce((s: number, i: any) => s + (Number(i.quantity) || 0), 0);

                          const slotLabel = isHorizontal
                            ? (totalSubs === 2 ? (slotIdx === 0 ? 'Arriba (A)' : 'Abajo (B)') : (slotIdx === 0 ? 'Arriba' : slotIdx === totalSubs - 1 ? 'Abajo' : `Niv ${slotIdx + 1}`))
                            : `${slotLetter} (#${slotKey})`;

                          return (
                            <button
                              key={slotKey}
                              type="button"
                              onClick={() => {
                                setSelectedCell({ ...selectedCell, activeSubSlot: slotKey });
                                if (editingItem) setEditingItem({ ...editingItem, subSlot: slotKey });
                              }}
                              className={`flex-1 min-w-[65px] py-1.5 px-2 rounded-lg text-xs font-bold transition-all text-center border cursor-pointer ${
                                isActive
                                  ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                                  : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200'
                              }`}
                            >
                              <div className="truncate font-black">{slotLabel}</div>
                              <div className="text-[9px] opacity-80">{slotQty} pzs</div>
                            </button>
                          );
                        })
                      )}
                    </div>
                    {!isVentas && (
                      <div className="pt-1.5 border-t border-slate-200/80">
                        <button
                          type="button"
                          onClick={() => handleUnsplitCell(selectedCell.row, selectedCell.col)}
                          className="w-full text-xs font-bold text-amber-900 bg-amber-100 hover:bg-amber-200 border border-amber-300 py-1.5 px-2.5 rounded-lg flex items-center justify-center gap-1.5 transition-all active:scale-98 shadow-2xs cursor-pointer"
                          title="Elimina las divisiones y deja todos los artículos en una sola celda unificada"
                        >
                          <RotateCcw size={13} className="text-amber-700" />
                          <span>Quitar Divisiones (Unificar celda en 1)</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* Box / Gaveta Summary Badge */}
                {existingBoxNames.length > 0 && (
                  <div className="flex items-center justify-between bg-amber-50/80 border border-amber-200 rounded-xl px-2.5 py-1.5 shadow-2xs">
                    <div className="flex items-center gap-1.5 text-xs text-amber-950 font-bold truncate">
                      <Package size={13} className="text-amber-700 shrink-0" />
                      <span>{existingBoxNames.length} {existingBoxNames.length === 1 ? 'caja' : 'cajas'}:</span>
                      <span className="text-[11px] font-normal text-amber-800 truncate">
                        {existingBoxNames.join(', ')}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleOpenBoxModalForCell()}
                      className="text-[10px] font-bold text-amber-900 hover:text-black bg-amber-200/90 hover:bg-amber-300 px-2 py-0.5 rounded-md transition-colors shrink-0 cursor-pointer ml-1"
                    >
                      Gestionar
                    </button>
                  </div>
                )}

                {/* Unified Capture Card (Con modo compacto colapsable) */}
                {!isVentas && (
                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 shadow-sm">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-xs font-bold text-slate-700 uppercase tracking-wide flex items-center gap-1.5">
                        <ScanBarcode size={15} className="text-blue-600" />
                        {editingItem?.id && selectedCell.items.some(i => i.id === editingItem.id) ? 'Editar Artículo' : 'Ingresar Código'}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setIsCompactInputMode(!isCompactInputMode)}
                          className="text-[10px] font-bold px-2 py-0.5 rounded-md border border-slate-300 hover:bg-slate-200 text-slate-700 transition-colors flex items-center gap-1 cursor-pointer"
                          title={isCompactInputMode ? "Cambiar a modo extendido (notas, cajas y catálogo)" : "Cambiar a modo compacto"}
                        >
                          {isCompactInputMode ? (
                            <>
                              <Maximize2 size={11} className="text-blue-600" />
                              <span>Extendido</span>
                            </>
                          ) : (
                            <>
                              <Minimize2 size={11} className="text-slate-600" />
                              <span>Compacto</span>
                            </>
                          )}
                        </button>
                        {editingItem && (
                          <button 
                            type="button"
                            onClick={() => setEditingItem(null)}
                            className="text-[11px] text-slate-500 hover:text-slate-800 font-medium"
                          >
                            Limpiar
                          </button>
                        )}
                      </div>
                    </div>

                    {isCompactInputMode ? (
                      /* MODO COMPACTO: Formulario de una sola línea limpio y rápido */
                      <div className="space-y-1.5">
                        <div className="flex items-center gap-1.5">
                          <div className="relative flex-1">
                            <input 
                              type="text"
                              placeholder="Escribe o escanea código..."
                              className="w-full p-2 pr-8 bg-white border border-slate-300 rounded-lg text-xs font-mono font-bold uppercase tracking-wider focus:ring-2 focus:ring-blue-500 focus:outline-none shadow-inner"
                              value={editingItem?.articleId || ''}
                              autoComplete="off"
                              autoCorrect="off"
                              autoCapitalize="characters"
                              spellCheck={false}
                              onChange={(e) => setEditingItem({
                                ...editingItem,
                                id: editingItem?.id || Date.now().toString(),
                                articleId: e.target.value.toUpperCase(),
                                quantity: editingItem?.quantity ?? 1
                              })}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  handleSaveSubdivision();
                                }
                              }}
                            />
                            <button
                              type="button"
                              onClick={() => setShowCamera(true)}
                              className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded transition-colors"
                              title="Escanear con cámara"
                            >
                              <Camera size={14} />
                            </button>
                          </div>

                          <div className="flex items-center border border-slate-300 rounded-lg bg-white overflow-hidden shadow-2xs shrink-0">
                            <input 
                              type="number"
                              min="0"
                              className="w-11 p-1.5 text-center text-xs font-bold text-slate-800 focus:outline-none"
                              value={editingItem?.quantity !== undefined ? editingItem.quantity : 1}
                              onChange={(e) => {
                                const val = e.target.value === '' ? '' : Math.max(0, Number(e.target.value));
                                setEditingItem({
                                  ...editingItem,
                                  id: editingItem?.id || Date.now().toString(),
                                  articleId: editingItem?.articleId || '',
                                  quantity: val as any
                                });
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  handleSaveSubdivision();
                                }
                              }}
                            />
                          </div>

                          <button 
                            type="button"
                            onClick={handleSaveSubdivision}
                            disabled={!editingItem?.articleId || !editingItem.articleId.trim()}
                            className="bg-blue-600 hover:bg-blue-700 active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed text-white font-black px-3 py-2 rounded-lg text-xs shadow-xs transition-all flex items-center gap-1 shrink-0 cursor-pointer"
                          >
                            <Plus size={14} className="stroke-[3]" />
                            <span>Agregar</span>
                          </button>
                        </div>

                        {/* Coincidencia de catálogo rápida en modo compacto */}
                        {editingItem?.articleId?.trim() && (
                          <div className="text-[11px] break-words text-slate-600 px-1 font-medium mt-0.5">
                            {(() => {
                              const clean = editingItem.articleId.trim().toUpperCase();
                              const matched = articleMap.get(clean);
                              return matched ? (
                                <span className="text-emerald-700 font-bold break-words whitespace-normal">✓ {matched.description}</span>
                              ) : (
                                <span className="text-amber-700 font-semibold">⚠️ Código manual</span>
                              );
                            })()}
                          </div>
                        )}
                      </div>
                    ) : (
                      /* MODO EXTENDIDO: Con notas, presets y selector de caja */
                      <div className="space-y-2">
                        <div>
                          <div className="flex items-center justify-between mb-1">
                            <label className="text-[11px] font-bold text-slate-700 flex items-center gap-1">
                              <Package size={12} className="text-blue-600" />
                              Código / Clave de Catálogo:
                            </label>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingItem({
                                  id: editingItem?.id || Date.now().toString(),
                                  articleId: 'SIN-CODIGO',
                                  quantity: editingItem?.quantity ?? 1,
                                  notes: editingItem?.notes || ''
                                });
                                setTimeout(() => document.getElementById('item-notes-input')?.focus(), 50);
                              }}
                              className={`text-[10px] font-bold px-2 py-0.5 rounded border transition-all flex items-center gap-1 ${
                                editingItem?.articleId === 'SIN-CODIGO'
                                  ? 'bg-amber-500 text-white border-amber-600 shadow-sm'
                                  : 'bg-amber-50 hover:bg-amber-100 text-amber-800 border-amber-300 active:scale-95'
                              }`}
                              title="Haz clic si el artículo está físicamente en el rack pero no tiene código ni etiqueta"
                            >
                              <Tag size={11} />
                              <span>🏷️ Físico Sin Código</span>
                            </button>
                          </div>
                          <input 
                            type="text"
                            placeholder="Escribe o escanea código (o toca 'Físico Sin Código')..."
                            className="w-full p-2.5 bg-white border border-slate-300 rounded-lg text-sm font-mono font-bold uppercase tracking-wider focus:ring-2 focus:ring-blue-500 focus:outline-none shadow-inner"
                            value={editingItem?.articleId || ''}
                            autoComplete="off"
                            autoCorrect="off"
                            autoCapitalize="characters"
                            spellCheck={false}
                            onChange={(e) => setEditingItem({
                              ...editingItem,
                              id: editingItem?.id || Date.now().toString(),
                              articleId: e.target.value.toUpperCase(),
                              quantity: editingItem?.quantity ?? 1
                            })}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleSaveSubdivision();
                              }
                            }}
                          />

                          {editingItem?.articleId?.trim() ? (
                            (() => {
                              const cleanCode = editingItem.articleId.trim().toUpperCase();
                              if (cleanCode === 'SIN-CODIGO' || cleanCode.startsWith('SIN-COD')) {
                                return (
                                  <div className="mt-1.5 text-xs text-amber-950 bg-amber-50 p-2.5 rounded-lg border border-amber-300 flex items-start gap-2 shadow-sm">
                                    <Tag size={16} className="shrink-0 text-amber-600 mt-0.5" />
                                    <div className="min-w-0">
                                      <span className="font-bold block text-amber-900">Artículo Físico Sin Código</span>
                                      <span className="text-[11px] text-amber-800 leading-tight">
                                        Escribe abajo en <strong>"Nota u Observación"</strong> la descripción física para identificarlo.
                                      </span>
                                    </div>
                                  </div>
                                );
                              }
                              const matched = articleMap.get(cleanCode);
                              if (matched) {
                                return (
                                  <div className="mt-1.5 text-xs text-emerald-800 bg-emerald-50 p-2 rounded-lg border border-emerald-200 flex items-start gap-1.5">
                                    <CheckCircle2 size={14} className="shrink-0 text-emerald-600 mt-0.5" />
                                    <div className="min-w-0 flex-1 break-words">
                                      <span className="font-bold">En catálogo:</span> <span className="font-medium whitespace-normal break-words">{matched.description}</span>
                                    </div>
                                  </div>
                                );
                              }
                              return (
                                <div className="mt-1.5 text-xs text-amber-800 bg-amber-50 p-2 rounded-lg border border-amber-200 flex items-center gap-1.5">
                                  <Info size={14} className="shrink-0 text-amber-600" />
                                  <span>Código manual (se guardará sin coincidencia de catálogo)</span>
                                </div>
                              );
                            })()
                          ) : (
                            <p className="text-[10px] text-slate-500 mt-1 leading-tight">
                              Escribe con el teclado, apunta con pistola escáner o toca <strong>"Físico Sin Código"</strong>.
                            </p>
                          )}
                        </div>

                        {/* Notes / Tags for Article */}
                        <div className="pt-1.5 border-t border-slate-200">
                          <div className="flex items-center justify-between mb-1">
                            <label className="text-[11px] font-bold text-slate-600 flex items-center gap-1">
                              <StickyNote size={12} className="text-amber-600" />
                              Nota u Observación:
                            </label>
                            {editingItem?.notes && (
                              <button
                                type="button"
                                onClick={() => setEditingItem({ ...editingItem, notes: '' })}
                                className="text-[10px] text-slate-400 hover:text-red-600"
                              >
                                Borrar nota
                              </button>
                            )}
                          </div>

                          {/* Quick Presets Chips */}
                          <div className="flex flex-wrap gap-1 mb-1.5">
                            {ARTICLE_NOTE_PRESETS.map((preset) => {
                              const isSelected = editingItem?.notes?.includes(preset);
                              return (
                                <button
                                  key={preset}
                                  type="button"
                                  onClick={() => {
                                    const current = editingItem?.notes || '';
                                    const updated = current ? `${current} • ${preset}` : preset;
                                    setEditingItem({
                                      ...editingItem,
                                      id: editingItem?.id || Date.now().toString(),
                                      articleId: editingItem?.articleId || '',
                                      notes: updated
                                    });
                                  }}
                                  className={`text-[10px] px-2 py-0.5 rounded-full border transition-all ${
                                    isSelected 
                                      ? 'bg-amber-100 text-amber-900 border-amber-400 font-bold' 
                                      : 'bg-white hover:bg-slate-100 text-slate-600 border-slate-200 active:scale-95'
                                  }`}
                                >
                                  {preset}
                                </button>
                              );
                            })}
                          </div>

                          <input 
                            id="item-notes-input"
                            type="text"
                            placeholder="Describe el producto o agrega una observación..."
                            className="w-full p-2 bg-white border border-slate-300 rounded-lg text-xs font-medium text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500 transition-all"
                            value={editingItem?.notes || ''}
                            onChange={(e) => setEditingItem({
                              ...editingItem,
                              id: editingItem?.id || Date.now().toString(),
                              articleId: editingItem?.articleId || '',
                              notes: e.target.value
                            })}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleSaveSubdivision();
                              }
                            }}
                          />
                        </div>

                        {/* Box Selection Controls */}
                        {existingBoxNames.length > 0 && (
                          <div className="pt-2 border-t border-slate-200/90 flex items-center justify-between gap-2">
                            <label className="text-[11px] font-bold text-slate-700 flex items-center gap-1">
                              <PackagePlus size={13} className="text-amber-600" />
                              <span>Caja / Gaveta:</span>
                            </label>
                            <select
                              value={editingItem?.boxName !== undefined ? editingItem.boxName : selectedBoxAssignment}
                              onChange={(e) => {
                                const val = e.target.value;
                                setSelectedBoxAssignment(val);
                                setEditingItem({
                                  ...editingItem,
                                  id: editingItem?.id || Date.now().toString(),
                                  articleId: editingItem?.articleId || '',
                                  quantity: editingItem?.quantity ?? 1,
                                  boxName: val || undefined
                                });
                              }}
                              className="text-xs bg-white border border-slate-300 rounded-lg px-2 py-1 text-slate-800 font-semibold focus:outline-none focus:ring-1 focus:ring-amber-500 max-w-[190px] truncate"
                            >
                              <option value="">(Sin caja / Pieza suelta)</option>
                              {existingBoxNames.map(b => (
                                <option key={b} value={b}>📦 {b}</option>
                              ))}
                            </select>
                          </div>
                        )}

                        {/* Quantity Stepper & Save Button */}
                        <div className="flex items-center gap-2 pt-1">
                          <div className="flex items-center border border-slate-300 rounded-lg bg-white overflow-hidden shadow-sm shrink-0">
                            <button 
                              type="button"
                              onClick={() => {
                                const current = Number(editingItem?.quantity) || 0;
                                const next = Math.max(0, current - 1);
                                setEditingItem({
                                  ...editingItem,
                                  id: editingItem?.id || Date.now().toString(),
                                  articleId: editingItem?.articleId || '',
                                  quantity: next
                                });
                              }}
                              className="p-2 text-slate-600 hover:bg-slate-100 active:bg-slate-200 transition-colors"
                              title="Restar 1"
                            >
                              <Minus size={15} />
                            </button>
                            <input 
                              type="number"
                              min="0"
                              className="w-14 p-1.5 text-center text-sm font-bold text-slate-800 focus:outline-none"
                              value={editingItem?.quantity !== undefined ? editingItem.quantity : 1}
                              onChange={(e) => {
                                const val = e.target.value === '' ? '' : Math.max(0, Number(e.target.value));
                                setEditingItem({
                                  ...editingItem,
                                  id: editingItem?.id || Date.now().toString(),
                                  articleId: editingItem?.articleId || '',
                                  quantity: val as any
                                });
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  handleSaveSubdivision();
                                }
                              }}
                            />
                            <button 
                              type="button"
                              onClick={() => {
                                const current = Number(editingItem?.quantity) || 1;
                                setEditingItem({
                                  ...editingItem,
                                  id: editingItem?.id || Date.now().toString(),
                                  articleId: editingItem?.articleId || '',
                                  quantity: current + 1
                                });
                              }}
                              className="p-2 text-slate-600 hover:bg-slate-100 active:bg-slate-200 transition-colors"
                              title="Sumar 1"
                            >
                              <Plus size={15} />
                            </button>
                          </div>

                          <button 
                            type="button"
                            onClick={handleSaveSubdivision}
                            disabled={!editingItem?.articleId || !editingItem.articleId.trim()}
                            className="flex-1 bg-blue-600 hover:bg-blue-700 active:scale-[0.98] disabled:opacity-40 disabled:cursor-not-allowed text-white font-bold py-2 px-3 rounded-lg text-sm shadow flex items-center justify-center gap-1.5 transition-all"
                          >
                            <Save size={15} />
                            <span>{editingItem?.id && selectedCell.items.some(i => i.id === editingItem.id) ? 'Actualizar' : 'Agregar'}</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Articles list */}
                {(() => {
                  const isDividedCell = Boolean(
                    (currentSelectedCellRecord?.subdivisions && currentSelectedCellRecord.subdivisions > 1) ||
                    (currentSelectedCellRecord?.splitType && currentSelectedCellRecord.splitType !== 'none') ||
                    currentSelectedCellRecord?.layoutTree
                  );
                  const isAll = selectedCell.activeSubSlot === 'ALL';
                  const activeSlotId = selectedCell.activeSubSlot;
                  const { key: activeSlotKey, letter: activeSlotLetter } = parseSubSlot(activeSlotId);
                  const itemsForActiveView = isDividedCell && !isAll
                    ? selectedCell.items.filter(i => matchesSubSlot(i.subSlot, activeSlotId))
                    : selectedCell.items;

                  return (
                    <div>
                      <h4 className="text-xs font-bold text-slate-600 uppercase tracking-wide mb-2 flex items-center justify-between">
                        <span>
                          {isDividedCell && !isAll
                            ? `Artículos en División ${activeSlotLetter} (#${activeSlotKey}) (${itemsForActiveView.length})`
                            : isDividedCell && isAll
                            ? `Artículos en Celda Completa (${itemsForActiveView.length})`
                            : `Artículos en Celda (${itemsForActiveView.length})`}
                        </span>
                        {isDividedCell && !isAll && selectedCell.items.length !== itemsForActiveView.length && (
                          <span className="text-[10px] text-indigo-700 font-semibold lowercase">
                            ({selectedCell.items.length} total en celda)
                          </span>
                        )}
                      </h4>

                      {itemsForActiveView.length === 0 ? (
                        <div className="text-center p-6 border-2 border-dashed border-slate-200 rounded-xl bg-slate-50/50">
                          <Package size={32} className="mx-auto text-slate-300 mb-2" />
                          <p className="text-xs font-semibold text-slate-500">
                            {isDividedCell && !isAll ? `División ${activeSlotLetter} (#${activeSlotKey}) Vacía` : 'Celda Vacía'}
                          </p>
                          <p className="text-[11px] text-slate-400 mt-0.5">
                            Escanea con la cámara o ingresa un código arriba para asignar artículos a este espacio.
                          </p>
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {itemsForActiveView.map((item) => {
                        const cleanId = item.articleId?.trim().toUpperCase() || '';
                        const art = articleMap.get(cleanId);
                        const isUnk = isArticleUnknown(item.articleId, art);

                        // Heatmap exits
                        const record = inventoryRecords.find(r => r.id?.trim().toUpperCase() === cleanId || r.id === item.articleId);
                        const exits = record?.exits || 0;

                        // Search match
                        const isMatch = searchQuery ? (
                          item.articleId.toLowerCase().includes(searchQuery.toLowerCase()) ||
                          (art && art.description && art.description.toLowerCase().includes(searchQuery.toLowerCase()))
                        ) : false;

                        // Card styling and badge based on active filter / viewMode
                        let cardStyle = "p-3 border rounded-xl shadow-sm flex flex-col gap-2 transition-all ";
                        let badgeElement: React.ReactNode = null;

                        if (searchQuery) {
                          if (isMatch) {
                            cardStyle += "bg-purple-50/90 border-purple-400 ring-2 ring-purple-300 shadow-md";
                            badgeElement = (
                              <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-purple-100 text-purple-800 border border-purple-300">
                                Coincidencia de búsqueda
                              </span>
                            );
                          } else {
                            cardStyle += "bg-slate-50 border-slate-200 opacity-40";
                          }
                        } else if (viewMode === 'UNKNOWN') {
                          if (isUnk) {
                            cardStyle += "bg-cyan-50/95 border-cyan-400 ring-2 ring-cyan-400 shadow-md shadow-cyan-100";
                            badgeElement = (
                              <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-cyan-200 text-cyan-900 border border-cyan-400">
                                <AlertTriangle size={11} className="text-cyan-700" /> Sin Descripción
                              </span>
                            );
                          } else {
                            cardStyle += "bg-white border-slate-200 opacity-60 hover:opacity-100";
                            badgeElement = (
                              <span className="inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200">
                                <Check size={11} className="text-emerald-600" /> Con Descripción
                              </span>
                            );
                          }
                        } else if (viewMode === 'HEATMAP') {
                          const ratio = maxExits > 0 ? Math.min(1, exits / maxExits) : 0;
                          if (ratio >= 0.8) {
                            cardStyle += "bg-red-50/90 border-red-400 ring-2 ring-red-300";
                            badgeElement = (
                              <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-red-500 text-white border border-red-600">
                                🔥 Alta rotación ({exits} salidas)
                              </span>
                            );
                          } else if (ratio >= 0.5) {
                            cardStyle += "bg-orange-50/90 border-orange-300 ring-1 ring-orange-300";
                            badgeElement = (
                              <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-orange-400 text-white border border-orange-500">
                                🔥 Media rotación ({exits} salidas)
                              </span>
                            );
                          } else if (ratio >= 0.2) {
                            cardStyle += "bg-yellow-50/90 border-yellow-300 ring-1 ring-yellow-300";
                            badgeElement = (
                              <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-yellow-200 text-yellow-900 border border-yellow-400">
                                Salidas: {exits}
                              </span>
                            );
                          } else if (exits > 0) {
                            cardStyle += "bg-green-50/80 border-green-300";
                            badgeElement = (
                              <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-green-100 text-green-800 border border-green-300">
                                Salidas: {exits}
                              </span>
                            );
                          } else {
                            cardStyle += "bg-blue-50/60 border-blue-200";
                            badgeElement = (
                              <span className="inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded-full bg-blue-100 text-blue-700 border border-blue-200">
                                Sin salidas (0)
                              </span>
                            );
                          }
                        } else if (viewMode === 'DISABLED') {
                          cardStyle += "bg-slate-100 border-slate-300";
                          badgeElement = (
                            <span className="inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded-full bg-slate-200 text-slate-700">
                              Deshabilitado
                            </span>
                          );
                        } else {
                          // DEFAULT MODE: Status colors
                          if (item.articleId === 'SIN-CODIGO' || item.articleId.startsWith('SIN-COD')) {
                            cardStyle += "bg-amber-50/90 border-amber-400 ring-1 ring-amber-300";
                            badgeElement = (
                              <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300">
                                <Tag size={10} className="text-amber-700" /> Físico
                              </span>
                            );
                          } else if (isUnk) {
                            cardStyle += "bg-cyan-50/90 border-cyan-400 ring-1 ring-cyan-300";
                            badgeElement = (
                              <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-cyan-100 text-cyan-800 border border-cyan-300">
                                <AlertTriangle size={11} className="text-cyan-700" /> Desconocido
                              </span>
                            );
                          } else if (art?.status === 'SCRAP' || art?.status === 'DAMAGED') {
                            cardStyle += "bg-red-50/80 border-red-300 ring-1 ring-red-300";
                            badgeElement = (
                              <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-red-100 text-red-800 border border-red-300">
                                Dañado / Scrap
                              </span>
                            );
                          } else if (art?.status === 'SLOW' || art?.status === 'OFFLINE') {
                            cardStyle += "bg-amber-50/80 border-amber-300 ring-1 ring-amber-300";
                            badgeElement = (
                              <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300">
                                Lenta rotación
                              </span>
                            );
                          } else {
                            cardStyle += "bg-emerald-50/60 border-emerald-300 ring-1 ring-emerald-200";
                            badgeElement = (
                              <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300">
                                <Check size={11} className="text-emerald-700" /> Activo
                              </span>
                            );
                          }
                        }

                        const isTargetItemInSidePanel = Boolean(
                          targetInspectionArticleId && 
                          item.articleId?.trim().toUpperCase() === targetInspectionArticleId.trim().toUpperCase()
                        );

                        if (isTargetItemInSidePanel) {
                          cardStyle = "p-3 rounded-xl border relative shadow-md transition-all border-amber-400 bg-amber-50/95 ring-2 ring-amber-400 ";
                          badgeElement = (
                            <span className="inline-flex items-center gap-1 text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-amber-400 text-slate-950 border border-amber-500 shadow-xs animate-pulse">
                              <MapPin size={11} className="fill-slate-950 shrink-0" /> ARTÍCULO EN BÚSQUEDA
                            </span>
                          );
                        }

                        const codeStatusDef = art?.codeStatus ? CODE_STATUS_DEFINITIONS[art.codeStatus] : null;
                        const whType = art?.warehouseType || (art?.almacenCode === 'C' ? 'REFACCIONES' : art?.almacenCode === 'B' ? 'BODEGA' : art?.almacenCode === 'A' ? 'FERRETERIA' : undefined);
                        const whMeta = whType ? WAREHOUSE_TYPE_LABELS[whType as keyof typeof WAREHOUSE_TYPE_LABELS] : null;

                        const itemPhotoUrl = articlePhotoMap.get(cleanId);

                        return (
                          <div 
                            key={item.id} 
                            className={`${cardStyle} ${draggedSidebarArticle?.item?.id === item.id ? 'opacity-40 border-dashed border-2 border-indigo-500 scale-95' : ''}`}
                          >
                            {/* Barra Superior: Código / Badges a la izquierda, Botones de acción a la derecha */}
                            <div className="flex items-center justify-between gap-1.5 pb-2 mb-2 border-b border-slate-200/80">
                              <div className="flex items-center gap-1.5 flex-wrap min-w-0 flex-1">
                                {item.articleId === 'SIN-CODIGO' || item.articleId.startsWith('SIN-COD') ? (
                                  <>
                                    <span className="bg-amber-100 text-amber-900 border border-amber-400 font-extrabold text-[10px] px-2 py-0.5 rounded-full flex items-center gap-1 shadow-2xs">
                                      <Tag size={10} className="text-amber-700" /> FÍSICO SIN CÓDIGO
                                    </span>
                                    <span className="text-[10px] bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded font-mono">
                                      {item.articleId}
                                    </span>
                                  </>
                                ) : (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => openArticle360(item.articleId)}
                                      className="font-mono font-bold text-sm text-blue-700 hover:text-blue-900 hover:underline flex items-center gap-1 cursor-pointer transition-colors shrink-0"
                                      title="Abrir Ficha Conectada 360°"
                                    >
                                      <span>{item.articleId}</span>
                                      <span className="text-[9px] font-black bg-blue-100 text-blue-700 px-1 py-0.2 rounded border border-blue-200 shadow-2xs">
                                        360°
                                      </span>
                                    </button>
                                    {codeStatusDef && (
                                      <span
                                        className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${codeStatusDef.badgeBg} ${codeStatusDef.badgeBorder}`}
                                        title={`${codeStatusDef.label}\nObservaciones: ${codeStatusDef.observations}`}
                                      >
                                        [{art.codeStatus}] {codeStatusDef.label.split(' ')[0]}
                                      </span>
                                    )}
                                    {whMeta && (
                                      <span className={`px-1.5 py-0.5 rounded text-[9px] font-semibold border ${whMeta.badgeClass}`}>
                                        {whMeta.icon} {whMeta.label.split(' ')[0]}
                                      </span>
                                    )}
                                    {badgeElement}
                                  </>
                                )}
                              </div>

                              {/* Botones de acción agrupados arriba a la derecha */}
                              {!isVentas && (
                                <div className="flex items-center gap-0.5 shrink-0 bg-slate-100/90 p-0.5 rounded-lg border border-slate-200/80">
                                  <div 
                                    draggable={!isVentas}
                                    onDragStart={(e) => {
                                      if (isVentas || !selectedCell) return;
                                      e.dataTransfer.setData('text/plain', JSON.stringify({
                                        type: 'SIDEBAR_ARTICLE_DRAG',
                                        sourceRow: selectedCell.row,
                                        sourceCol: selectedCell.col,
                                        item
                                      }));
                                      e.dataTransfer.effectAllowed = 'move';
                                      setDraggedSidebarArticle({
                                        sourceRow: selectedCell.row,
                                        sourceCol: selectedCell.col,
                                        item
                                      });
                                    }}
                                    onDragEnd={() => {
                                      setDraggedSidebarArticle(null);
                                      setSidebarArticleHoverCell(null);
                                    }}
                                    className="p-1 text-slate-400 hover:text-indigo-600 hover:bg-white rounded cursor-grab active:cursor-grabbing transition-all"
                                    title="Arrastra este artículo a cualquier celda del rack para moverlo"
                                  >
                                    <GripVertical size={13} />
                                  </div>
                                  <button 
                                    type="button"
                                    onClick={() => {
                                      const cell = rack.cells?.find((c: any) => c.row === selectedCell.row && c.col === selectedCell.col);
                                      const cellId = cell?.id || `${rack.id}-${selectedCell.row}-${selectedCell.col}`;
                                      setTransferSourceData({
                                        cellId,
                                        articleId: item.articleId,
                                        quantity: item.quantity
                                      });
                                      setShowTransferModal(true);
                                    }}
                                    className="p-1 text-indigo-600 hover:text-indigo-800 hover:bg-white rounded active:scale-95 transition-all"
                                    title="Transferir / Reubicar a otra celda o rack"
                                  >
                                    <ArrowRightLeft size={13} />
                                  </button>
                                  <button 
                                    type="button"
                                    onClick={() => setEditingModalItem({
                                      id: item.id,
                                      articleId: item.articleId,
                                      originalArticleId: item.articleId,
                                      movePhotosOnSave: false,
                                      quantity: item.quantity,
                                      notes: item.notes || '',
                                      boxName: item.boxName,
                                      subSlot: item.subSlot
                                    })}
                                    className="p-1 text-blue-600 hover:text-blue-800 hover:bg-white rounded active:scale-95 transition-all"
                                    title="Editar artículo en ventana emergente"
                                  >
                                    <Edit2 size={13} />
                                  </button>
                                  <button 
                                    type="button"
                                    onClick={() => {
                                      if (!branch || !rack || !selectedCell) return;
                                      const barcode = `LOC-${branch.id}-${rack.name}-R${selectedCell.row+1}-C${selectedCell.col+1}`;
                                      printLocationLabels([{
                                        barcodeLocation: barcode,
                                        branchName: branch.name,
                                        rackName: rack.name,
                                        row: selectedCell.row + 1,
                                        col: selectedCell.col + 1,
                                        articleId: item.articleId,
                                        articleDescription: item.notes || (art?.description || 'ARTÍCULO FÍSICO')
                                      }]);
                                    }}
                                    className="p-1 text-slate-600 hover:text-indigo-700 hover:bg-white rounded active:scale-95 transition-all"
                                    title="Imprimir etiqueta con formato Edison Maquinaria"
                                  >
                                    <Printer size={13} />
                                  </button>
                                  <button 
                                    type="button"
                                    onClick={() => handleDeleteSubdivision(item.id)}
                                    className="p-1 text-red-600 hover:text-red-800 hover:bg-white rounded active:scale-95 transition-all"
                                    title="Eliminar de la división"
                                  >
                                    <Trash2 size={13} />
                                  </button>
                                </div>
                              )}
                            </div>

                            {/* Cuerpo: Foto (si existe) + Descripción completa sin compresión horizontal */}
                            <div className="flex items-start gap-2.5">
                              {itemPhotoUrl && (
                                <div className="shrink-0 pt-0.5">
                                  <img
                                    src={itemPhotoUrl}
                                    alt=""
                                    onClick={() => openArticle360(item.articleId)}
                                    className="w-14 h-14 sm:w-16 sm:h-16 rounded-xl object-cover border border-slate-300 shadow-xs cursor-pointer hover:scale-105 active:scale-95 transition-all"
                                    title="Toca para ver ficha completa 360°"
                                    loading="lazy"
                                  />
                                </div>
                              )}
                              <div className="min-w-0 flex-1">
                                {item.articleId === 'SIN-CODIGO' || item.articleId.startsWith('SIN-COD') ? (
                                  <div>
                                    <span className="text-xs font-bold text-slate-900 block leading-tight break-words whitespace-normal">
                                      {item.notes || 'Artículo físico sin descripción anotada'}
                                    </span>
                                    <span className="text-[10px] text-amber-800 italic block mt-0.5">
                                      Presente en anaquel físico (pendiente de asignar código)
                                    </span>
                                  </div>
                                ) : (
                                  <p className={`text-xs sm:text-[13px] leading-snug font-medium break-words whitespace-normal select-text ${isUnk ? 'text-cyan-900 font-semibold italic' : 'text-slate-800'}`}>
                                    {art?.description && art.description !== art.id && art.description !== '-' 
                                      ? art.description 
                                      : (item.notes || art?.description || 'Artículo sin descripción en catálogo')}
                                  </p>
                                )}

                                {codeStatusDef?.observations && (
                                  <div className={`mt-1.5 text-[10px] px-2 py-1 rounded border flex items-center gap-1.5 ${
                                    art?.codeStatus === '@' ? 'bg-rose-50 text-rose-900 border-rose-300 font-bold' :
                                    art?.codeStatus === '*' ? 'bg-orange-50 text-orange-900 border-orange-300 font-semibold' :
                                    'bg-slate-100 text-slate-700 border-slate-200'
                                  }`}>
                                    <ShieldAlert size={12} className="shrink-0" />
                                    <span className="leading-tight">{codeStatusDef.observations}</span>
                                  </div>
                                )}

                                {item.notes && item.articleId !== 'SIN-CODIGO' && !item.articleId.startsWith('SIN-COD') ? (
                                  <div 
                                    className="mt-1.5 flex items-start justify-between gap-1.5 bg-amber-50/95 border border-amber-300 text-amber-950 text-xs px-2.5 py-1.5 rounded-lg shadow-2xs cursor-pointer hover:bg-amber-100/80 transition-colors"
                                    onClick={() => {
                                      if (!isVentas) {
                                        setEditingModalItem({
                                          id: item.id,
                                          articleId: item.articleId,
                                          originalArticleId: item.articleId,
                                          movePhotosOnSave: false,
                                          quantity: item.quantity,
                                          notes: item.notes || '',
                                          boxName: item.boxName,
                                          subSlot: item.subSlot
                                        });
                                      }
                                    }}
                                    title="Toca para editar en ventana emergente"
                                  >
                                    <div className="flex items-start gap-1.5 min-w-0 flex-1">
                                      <StickyNote size={13} className="text-amber-600 shrink-0 mt-0.5" />
                                      <span className="font-semibold leading-tight break-words flex-1 text-[11px]">{item.notes}</span>
                                    </div>
                                    {!isVentas && (
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          handleRemoveItemNote(item.id);
                                        }}
                                        className="p-0.5 -mr-0.5 -mt-0.5 text-amber-600 hover:text-red-600 rounded transition-colors shrink-0"
                                        title="Eliminar esta nota"
                                      >
                                        <X size={13} />
                                      </button>
                                    )}
                                  </div>
                                ) : (
                                  !isVentas && item.articleId !== 'SIN-CODIGO' && !item.articleId.startsWith('SIN-COD') && (
                                    <button
                                      type="button"
                                      onClick={() => setEditingModalItem({
                                        id: item.id,
                                        articleId: item.articleId,
                                        originalArticleId: item.articleId,
                                        movePhotosOnSave: false,
                                        quantity: item.quantity,
                                        notes: '',
                                        boxName: item.boxName,
                                        subSlot: item.subSlot
                                      })}
                                      className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 bg-amber-50/80 hover:bg-amber-100/90 border border-dashed border-amber-300 px-2 py-0.5 rounded-md active:scale-95 transition-all w-fit"
                                      title="Agregar nota a este artículo"
                                    >
                                      <StickyNote size={12} className="text-amber-600" />
                                      <span>+ Nota</span>
                                    </button>
                                  )
                                )}

                                {/* Box / Gaveta & SubSlot status inside item card */}
                                <div className="mt-1.5 space-y-1">
                                  {item.boxName ? (
                                    <div className="flex items-center justify-between bg-amber-100/80 border border-amber-300 px-2 py-0.5 rounded-md text-[11px]">
                                      <span className="font-extrabold text-amber-950 flex items-center gap-1">
                                        <Package size={11} className="text-amber-700" />
                                        Caja: {item.boxName}
                                      </span>
                                      {!isVentas && (
                                        <button
                                          type="button"
                                          onClick={() => handleRemoveItemFromBox(item.id)}
                                          className="text-[10px] text-amber-800 hover:text-red-700 font-bold underline cursor-pointer"
                                          title="Sacar de la caja y dejar como artículo suelto"
                                        >
                                          Sacar de caja
                                        </button>
                                      )}
                                    </div>
                                  ) : (
                                    !isVentas && existingBoxNames.length > 0 && (
                                      <div className="flex items-center gap-1 text-[10px]">
                                        <span className="text-slate-500 font-medium">Asignar:</span>
                                        <select
                                          value=""
                                          onChange={(e) => {
                                            if (e.target.value) {
                                              const bName = e.target.value;
                                              const bId = bName.toLowerCase().replace(/\s+/g, '-');
                                              const newItems = selectedCell.items.map((it: any) => 
                                                it.id === item.id ? { ...it, boxName: bName, boxId: bId } : it
                                              );
                                              updateCellItems(rack.id, selectedCell.row, selectedCell.col, newItems);
                                              setSelectedCell({ ...selectedCell, items: newItems });
                                            }
                                          }}
                                          className="text-[10px] bg-white border border-slate-300 rounded px-1.5 py-0.5 text-slate-700 font-medium cursor-pointer"
                                        >
                                          <option value="">+ Meter a caja...</option>
                                          {existingBoxNames.map((bn: string) => (
                                            <option key={bn} value={bn}>📦 {bn}</option>
                                          ))}
                                        </select>
                                      </div>
                                    )
                                  )}

                                  {((currentSelectedCellRecord?.subdivisions && currentSelectedCellRecord.subdivisions > 1) || (currentSelectedCellRecord?.splitType && currentSelectedCellRecord.splitType !== 'none')) && (
                                    <div className="flex items-center justify-between text-[10px] pt-0.5">
                                      {(() => {
                                        const curNorm = parseSubSlot(item.subSlot);
                                        const totalSubs = currentSelectedCellRecord?.subdivisions && currentSelectedCellRecord.subdivisions > 1 ? currentSelectedCellRecord.subdivisions : 2;
                                        const nextIndex = (curNorm.index + 1) % totalSubs;
                                        const nextLetter = String.fromCharCode(65 + nextIndex);
                                        const nextKey = String(nextIndex + 1);
                                        return (
                                          <>
                                            <span className="font-bold bg-indigo-100 text-indigo-900 px-1.5 py-0.2 rounded border border-indigo-200">
                                              División {curNorm.letter} (#{curNorm.key})
                                            </span>
                                            {!isVentas && (
                                              <div className="flex items-center gap-1">
                                                {totalSubs <= 2 ? (
                                                  <button
                                                    type="button"
                                                    onClick={() => handleToggleItemSubSlot(item.id)}
                                                    className="font-bold text-indigo-600 hover:text-indigo-800 underline cursor-pointer"
                                                    title="Cambiar a la otra mitad de la celda"
                                                  >
                                                    Mover a {nextLetter} (#{nextKey}) ⇄
                                                  </button>
                                                ) : (
                                                  <select
                                                    value={curNorm.key}
                                                    onChange={(e) => handleMoveItemSubSlot(item.id, e.target.value)}
                                                    className="text-[10px] bg-white border border-indigo-300 rounded px-1.5 py-0.5 text-indigo-900 font-bold cursor-pointer"
                                                  >
                                                    {Array.from({ length: totalSubs }).map((_, sIdx) => {
                                                      const sKey = String(sIdx + 1);
                                                      const sLetter = String.fromCharCode(65 + sIdx);
                                                      return (
                                                        <option key={sKey} value={sKey}>
                                                          Mover a {sLetter} (#{sKey})
                                                        </option>
                                                      );
                                                    })}
                                                  </select>
                                                )}
                                              </div>
                                            )}
                                          </>
                                        );
                                      })()}
                                    </div>
                                  )}
                                </div>
                              </div>
                            </div>

                            {/* Conteo Físico en Celda vs Saldo Teórico ERP (Diseño Compacto, botones cómodos e input directo) */}
                            {(() => {
                              const bName = branch?.name?.toUpperCase() || '';
                              let theo = 0;
                              if (art?.stock) {
                                if (bName.includes('CELAYA') && art.stock['CELAYA'] !== undefined) theo = Number(art.stock['CELAYA']) || 0;
                                else if (bName.includes('LEON')) theo = Number(art.stock['LEON'] ?? art.stock['BODEGA LEON'] ?? 0);
                                else if (bName.includes('QUERETARO') || bName.includes('QRO')) theo = Number(art.stock['QRO'] ?? art.stock['BODEGA QRO'] ?? art.stock['QUERETARO'] ?? 0);
                                else if (branch && art.stock[branch.name] !== undefined) theo = Number(art.stock[branch.name]) || 0;
                                else if (art.stock['EXISTENCIA'] !== undefined) theo = Number(art.stock['EXISTENCIA']) || 0;
                              }

                              const isNegative = theo < 0;
                              const isOutOfStock = theo === 0;

                              // Detectar existencia disponible en otras sucursales para traspaso
                              const otherBranchStocks: { name: string; qty: number }[] = [];
                              if (art?.stock) {
                                if (!bName.includes('CELAYA')) {
                                  const cQty = Number(art.stock['CELAYA'] || 0);
                                  if (cQty > 0) otherBranchStocks.push({ name: 'Celaya', qty: cQty });
                                }
                                if (!bName.includes('LEON')) {
                                  const lQty = Number(art.stock['LEON'] ?? art.stock['BODEGA LEON'] ?? 0);
                                  if (lQty > 0) otherBranchStocks.push({ name: 'León', qty: lQty });
                                }
                                if (!bName.includes('QUERETARO') && !bName.includes('QRO')) {
                                  const qQty = Number(art.stock['QRO'] ?? art.stock['BODEGA QRO'] ?? art.stock['QUERETARO'] ?? 0);
                                  if (qQty > 0) otherBranchStocks.push({ name: 'Querétaro', qty: qQty });
                                }
                              }

                              return (
                                <div className="pt-2 mt-2 border-t border-slate-200/90 space-y-1.5">
                                  {/* Bloque Compacto: Conteo Físico en Celda vs Saldo Teórico ERP */}
                                  <div className="grid grid-cols-[1.3fr_0.9fr] gap-1.5 bg-slate-50/90 p-1.5 rounded-xl border border-slate-200">
                                    {/* 1. Conteo Físico con botones de buen tamaño e input editable */}
                                    <div className="bg-emerald-50/90 border border-emerald-300 rounded-lg p-1.5 flex flex-col justify-between">
                                      <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-wider text-emerald-800">
                                        <span className="flex items-center gap-1">
                                          <Package size={11} className="text-emerald-700 shrink-0" />
                                          Físico Celda
                                        </span>
                                        <span className="text-[9px] text-emerald-700 font-bold lowercase">pz</span>
                                      </div>

                                      <div className="flex items-center gap-1 mt-1">
                                        {!isVentas && (
                                          <button 
                                            type="button"
                                            onClick={() => handleUpdateItemQuantity(item.id, -1)}
                                            className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg border border-emerald-300 bg-white flex items-center justify-center text-emerald-800 hover:bg-emerald-100 active:scale-90 transition-all shadow-2xs cursor-pointer shrink-0"
                                            title="Restar 1 pieza"
                                          >
                                            <Minus size={14} strokeWidth={2.5} />
                                          </button>
                                        )}

                                        {isVentas ? (
                                          <div className="flex-1 text-center font-mono font-black text-sm sm:text-base text-emerald-950">
                                            {item.quantity}
                                          </div>
                                        ) : (
                                          <input
                                            type="number"
                                            min="0"
                                            value={item.quantity ?? 0}
                                            onFocus={(e) => e.target.select()}
                                            onChange={(e) => {
                                              const raw = e.target.value;
                                              if (raw === '') {
                                                handleSetItemQuantity(item.id, 0);
                                              } else {
                                                const val = parseInt(raw, 10);
                                                if (!isNaN(val) && val >= 0) {
                                                  handleSetItemQuantity(item.id, val);
                                                }
                                              }
                                            }}
                                            className="w-full h-7 sm:h-8 font-mono font-black text-sm sm:text-base text-center text-emerald-950 bg-white border border-emerald-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:outline-hidden px-1 shadow-2xs [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                            title="Toca para escribir directamente la cantidad física"
                                          />
                                        )}

                                        {!isVentas && (
                                          <button 
                                            type="button"
                                            onClick={() => handleUpdateItemQuantity(item.id, 1)}
                                            className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg border border-emerald-300 bg-white flex items-center justify-center text-emerald-800 hover:bg-emerald-100 active:scale-90 transition-all shadow-2xs cursor-pointer shrink-0"
                                            title="Sumar 1 pieza"
                                          >
                                            <Plus size={14} strokeWidth={2.5} />
                                          </button>
                                        )}
                                      </div>
                                    </div>

                                    {/* 2. Teórico ERP Compacto */}
                                    <div className={`rounded-lg p-1.5 border flex flex-col justify-between ${
                                      isNegative 
                                        ? 'bg-rose-50 border-rose-300 text-rose-950' 
                                        : isOutOfStock 
                                        ? 'bg-amber-50 border-amber-300 text-amber-950' 
                                        : 'bg-blue-50 border-blue-200 text-blue-950'
                                    }`}>
                                      <div className={`text-[10px] font-black uppercase tracking-wider truncate text-center ${
                                        isNegative ? 'text-rose-800' : isOutOfStock ? 'text-amber-800' : 'text-blue-800'
                                      }`}>
                                        Teórico ERP
                                      </div>
                                      <div className="font-mono font-black text-sm sm:text-base leading-tight my-auto text-center">
                                        <span className={isNegative ? 'text-rose-700' : isOutOfStock ? 'text-amber-800' : 'text-blue-950'}>
                                          {theo}
                                        </span>
                                        <span className="text-[10px] font-bold ml-0.5 opacity-70">pz</span>
                                      </div>
                                      <div className="text-[9px] text-slate-500 font-medium truncate text-center leading-none">
                                        {branch?.name ? (branch.name.toUpperCase().startsWith('BODEGA') ? branch.name.replace(/^BODEGA\s+/i, '') : branch.name) : 'ERP'}
                                      </div>
                                    </div>
                                  </div>

                                  {/* Badges de alerta de stock */}
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    {isNegative && (
                                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-lg bg-rose-100 text-rose-800 border border-rose-300 flex items-center gap-1 shadow-2xs">
                                        <AlertTriangle size={11} className="text-rose-700 shrink-0" />
                                        <span>Quiebre Negativo ({theo} pz en ERP)</span>
                                      </span>
                                    )}
                                    {isOutOfStock && (
                                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-lg bg-amber-100 text-amber-800 border border-amber-300 flex items-center gap-1 shadow-2xs">
                                        <AlertTriangle size={11} className="text-amber-700 shrink-0" />
                                        <span>Desabasto ERP (0 pz registradas)</span>
                                      </span>
                                    )}
                                  </div>

                                  {/* Alerta de Traspaso disponible en otras sucursales si esta sucursal está en quiebre/cero */}
                                  {(isNegative || isOutOfStock) && otherBranchStocks.length > 0 && (
                                    <div className="text-[10px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200/90 rounded-md px-2 py-1 flex items-center gap-1.5 flex-wrap">
                                      <span className="text-emerald-700">💡 Disponible en:</span>
                                      {otherBranchStocks.map(obs => (
                                        <span key={obs.name} className="bg-white px-1.5 py-0.2 rounded border border-emerald-300 text-emerald-900 font-mono">
                                          {obs.name}: <strong>{obs.qty} pz</strong>
                                        </span>
                                      ))}
                                      <span className="text-slate-500 font-normal italic">
                                        (¡Sugerir traspaso para venta!)
                                      </span>
                                    </div>
                                  )}

                                  {item.registeredAt && (
                                    <span className="text-[10px] text-slate-400 flex items-center gap-1" title={`Registrado: ${new Date(item.registeredAt).toLocaleString()}`}>
                                      <Clock size={10} className="text-slate-400 shrink-0" />
                                      {new Date(item.registeredAt).toLocaleDateString([], { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                                    </span>
                                  )}

                                  {/* Botón de Aviso de Desabasto Físico: solo para Operadores de Almacén y Vendedores (oculto para ADMIN) */}
                                  {currentUserRole !== 'ADMIN' && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setShortageReportData({
                                          articleId: item.articleId,
                                          articleDescription: art?.description || item.notes || '',
                                          physicalQuantity: item.quantity,
                                          theoreticalQuantity: theo,
                                          branchId: branch?.id || '',
                                          branchName: branch?.name || '',
                                          rackName: rack?.name || '',
                                          cellId: `${rack.id}-${selectedCell.row}-${selectedCell.col}`,
                                          cellLabel: `Fila ${selectedCell.row + 1}, Col ${selectedCell.col + 1}`,
                                          cellRow: selectedCell.row,
                                          cellCol: selectedCell.col,
                                        });
                                      }}
                                      className="w-full mt-1.5 py-1.5 px-2.5 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all shadow-2xs active:scale-95 cursor-pointer"
                                      title="Avisar a Almacén y Administración que no hay material físico en esta celda"
                                    >
                                      <AlertTriangle size={13} className="text-amber-600 shrink-0" />
                                      <span>Avisar que no hay material</span>
                                    </button>
                                  )}
                                </div>
                              );
                            })()}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })()}

                {/* Empty cell action - only if items exist */}
                {!isVentas && selectedCell.items.length > 0 && (
                  <div className="pt-2">
                    <button 
                      type="button"
                      className="w-full bg-red-50 hover:bg-red-100 text-red-600 border border-red-200 py-2 rounded-lg text-xs font-semibold transition-colors flex items-center justify-center gap-1.5"
                      onClick={() => {
                        const isDivided = Boolean(
                          (currentSelectedCellRecord?.subdivisions && currentSelectedCellRecord.subdivisions > 1) ||
                          (currentSelectedCellRecord?.splitType && currentSelectedCellRecord.splitType !== 'none') ||
                          currentSelectedCellRecord?.layoutTree
                        );
                        if (isDivided && selectedCell.activeSubSlot && selectedCell.activeSubSlot !== 'ALL') {
                          const slotTarget = selectedCell.activeSubSlot;
                          if (confirm(`¿Vaciar la sub-división ${slotTarget}? Los artículos de las demás divisiones se conservarán.`)) {
                            const remainingItems = selectedCell.items.filter(i => !matchesSubSlot(i.subSlot, slotTarget));
                            updateCellItems(rack.id, selectedCell.row, selectedCell.col, remainingItems);
                            setSelectedCell({ ...selectedCell, items: remainingItems });
                            useStore.getState().saveToCloud();
                          }
                        } else {
                          if (confirm('¿Vaciar toda la celda? Se eliminarán todos los artículos asignados a esta casilla.')) {
                            updateCellItems(rack.id, selectedCell.row, selectedCell.col, []);
                            setSelectedCell({ ...selectedCell, items: [] });
                            useStore.getState().saveToCloud();
                          }
                        }
                      }}
                    >
                      <Trash2 size={13} />
                      <span>
                        {(currentSelectedCellRecord?.subdivisions && currentSelectedCellRecord.subdivisions > 1) || (currentSelectedCellRecord?.splitType && currentSelectedCellRecord.splitType !== 'none') || currentSelectedCellRecord?.layoutTree
                          ? selectedCell.activeSubSlot === 'ALL'
                            ? 'Vaciar toda la celda'
                            : `Vaciar sub-división ${selectedCell.activeSubSlot}`
                          : 'Vaciar toda la celda'}
                      </span>
                    </button>
                  </div>
                )}
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
      {showCamera && (
        <CameraScanner 
          title={`Escanear en ${rack.name} (F${(selectedCell?.row ?? 0) + 1}-C${(selectedCell?.col ?? 0) + 1})`}
          onScan={(code, qty) => processScannedCode(code, qty || 1)} 
          onUpdateQuantity={handleUpdateScannedItemQuantity}
          onRemoveCode={handleRemoveScannedCode}
          onClose={() => setShowCamera(false)} 
          initialItems={(selectedCell?.items || []).map(it => ({
            code: it.articleId,
            quantity: it.quantity,
            time: it.registeredAt ? new Date(it.registeredAt).getTime() : undefined
          }))}
        />
      )}

      {showCatalogModal && (
        <div 
          className="fixed inset-0 bg-black/60 z-[135] flex items-center justify-center p-4"
          {...catalogBackdropProps}
        >
          <div 
            className="bg-white rounded-xl shadow-2xl max-w-lg w-full max-h-[80vh] flex flex-col overflow-hidden"
            {...catalogContentProps}
          >
            <div className="p-3 bg-slate-100 border-b border-slate-200 flex justify-between items-center">
              <div className="flex items-center gap-2">
                <Search size={16} className="text-blue-600" />
                <h3 className="font-bold text-sm text-slate-800">Catálogo de Artículos</h3>
              </div>
              <button 
                type="button"
                onClick={() => setShowCatalogModal(false)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded-full"
              >
                <X size={18} />
              </button>
            </div>
            <div className="p-3 border-b border-slate-200 bg-white">
              <input 
                type="text"
                autoFocus
                placeholder="Buscar clave o descripción..."
                className="w-full p-2 border border-slate-300 rounded text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none"
                value={catalogSearchText}
                onChange={(e) => setCatalogSearchText(e.target.value)}
              />
              <span className="text-[10px] text-slate-400 mt-1 block">Toca un artículo para seleccionarlo.</span>
            </div>
            <div className="flex-1 overflow-y-auto p-2 divide-y divide-slate-100">
              {(() => {
                const query = catalogSearchText.trim().toLowerCase();
                const filtered = articles.filter(a => 
                  !query || 
                  a.id.toLowerCase().includes(query) || 
                  (a.description && a.description.toLowerCase().includes(query))
                ).slice(0, 60);

                if (filtered.length === 0) {
                  return <div className="p-6 text-center text-xs text-slate-400 italic">No se encontraron artículos que coincidan.</div>;
                }

                return filtered.map(a => (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => {
                      if (editingModalItem) {
                        setEditingModalItem({
                          ...editingModalItem,
                          articleId: a.id
                        });
                      } else {
                        setEditingItem({
                          id: editingItem?.id || Date.now().toString(),
                          articleId: a.id,
                          quantity: editingItem?.quantity !== undefined ? editingItem.quantity : 1
                        });
                      }
                      setShowCatalogModal(false);
                    }}
                    className="w-full text-left p-2.5 hover:bg-blue-50 transition-colors flex flex-col gap-0.5 rounded active:bg-blue-100"
                  >
                    <span className="font-mono font-bold text-xs text-blue-700">{a.id}</span>
                    <span className="text-xs text-slate-700 break-words whitespace-normal leading-snug">{a.description}</span>
                  </button>
                ));
              })()}
            </div>
          </div>
        </div>
      )}


{/* Move Cell Modal */}
      {showMoveModal && selectedCell && (
        <div 
          className="fixed inset-0 bg-black/60 z-[125] flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-150"
          {...moveBackdropProps}
        >
          <div 
            className="bg-white rounded-2xl shadow-2xl max-w-md w-full flex flex-col overflow-hidden max-h-[92vh] border border-slate-200 animate-in zoom-in-95 duration-150"
            {...moveContentProps}
          >
            {/* Header */}
            <div className="p-3.5 bg-gradient-to-r from-amber-50 to-orange-50 border-b border-amber-200 flex justify-between items-center">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-amber-500 text-white flex items-center justify-center shadow-sm">
                  <ArrowDownUp size={16} />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-slate-800 leading-tight">Mover Celda de Lugar</h3>
                  <p className="text-[10px] text-slate-500 font-medium">
                    Origen: Fila {selectedCell.row + 1} • Columna {selectedCell.col + 1} ({selectedCell.items.reduce((a, b) => a + b.quantity, 0)} piezas)
                  </p>
                </div>
              </div>
              <button 
                type="button"
                onClick={() => setShowMoveModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-200/80 rounded-full transition-colors"
                title="Cerrar ventana"
              >
                <X size={18} />
              </button>
            </div>

            {/* Body */}
            <div className="p-4 overflow-y-auto space-y-4">
              {/* Row selection */}
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1.5">
                  Selecciona la Fila Destino:
                </label>
                <div className="grid grid-cols-5 sm:grid-cols-6 gap-1.5 max-h-36 overflow-y-auto p-1.5 bg-slate-50 border border-slate-200 rounded-xl">
                  {Array.from({ length: rack.rows }).map((_, rIdx) => {
                    const isSelected = moveTargetRow === rIdx;
                    const isCurrent = selectedCell.row === rIdx && selectedCell.col === moveTargetCol;
                    return (
                      <button
                        key={rIdx}
                        type="button"
                        onClick={() => setMoveTargetRow(rIdx)}
                        className={`py-2 px-1 text-xs font-bold rounded-lg border transition-all ${
                          isSelected
                            ? 'bg-blue-600 text-white border-blue-700 shadow-sm scale-[1.02]'
                            : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200 active:scale-95'
                        }`}
                      >
                        Fila {rIdx + 1}
                        {isCurrent && <span className="block text-[8px] opacity-75 font-normal">(Actual)</span>}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Column selection */}
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1.5">
                  Selecciona la Columna Destino:
                </label>
                <div className="grid grid-cols-4 gap-1.5 p-1.5 bg-slate-50 border border-slate-200 rounded-xl">
                  {Array.from({ length: rack.cols }).map((_, cIdx) => {
                    const isSelected = moveTargetCol === cIdx;
                    return (
                      <button
                        key={cIdx}
                        type="button"
                        onClick={() => setMoveTargetCol(cIdx)}
                        className={`py-2 px-1 text-xs font-bold rounded-lg border transition-all ${
                          isSelected
                            ? 'bg-blue-600 text-white border-blue-700 shadow-sm scale-[1.02]'
                            : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200 active:scale-95'
                        }`}
                      >
                        Columna {cIdx + 1}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Destination status preview */}
              {(() => {
                const isSame = moveTargetRow === selectedCell.row && moveTargetCol === selectedCell.col;
                const targetCell = rack.cells?.find((c: any) => c.row === moveTargetRow && c.col === moveTargetCol);
                const targetItems = targetCell?.items && targetCell.items.length > 0 ? targetCell.items : (targetCell?.articleId ? [targetCell] : []);

                if (isSame) {
                  return (
                    <div className="p-3 bg-slate-100 border border-slate-200 rounded-xl text-xs text-slate-600 flex items-center gap-2">
                      <Info size={16} className="text-slate-400 shrink-0" />
                      <span>La casilla seleccionada es la actual. Elige una fila o columna diferente.</span>
                    </div>
                  );
                }

                if (targetItems.length === 0) {
                  return (
                    <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-800 flex items-center gap-2">
                      <CheckCircle2 size={16} className="text-emerald-600 shrink-0" />
                      <div>
                        <span className="font-bold block">Destino F{moveTargetRow + 1} - C{moveTargetCol + 1} está vacío.</span>
                        <span className="text-[11px] text-emerald-700">Se colocará directamente en esta casilla limpia.</span>
                      </div>
                    </div>
                  );
                }

                return (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900 flex items-center gap-2">
                    <ArrowDown size={16} className="text-amber-600 shrink-0" />
                    <div>
                      <span className="font-bold block">Destino F{moveTargetRow + 1} - C{moveTargetCol + 1} ocupado ({targetItems.length} artículos).</span>
                      <span className="text-[11px] text-amber-800">
                        Se colocará aquí y los artículos inferiores de esta columna se desplazarán hacia abajo.
                      </span>
                    </div>
                  </div>
                );
              })()}

              {/* Alternative: Tap in rack */}
              <div className="pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => {
                    setReorderSourceCell(selectedCell);
                    setReorderMode(true);
                    setShowMoveModal(false);
                    setSelectedCell(null);
                  }}
                  className="w-full py-2.5 px-3 bg-slate-100 hover:bg-slate-200 active:scale-98 text-slate-700 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all"
                >
                  <GripVertical size={14} className="text-slate-500" />
                  <span>O tocar directamente la casilla en el mapa del Rack</span>
                </button>
              </div>
            </div>

            {/* Footer */}
            <div className="p-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowMoveModal(false)}
                className="px-3.5 py-2 rounded-xl border border-slate-300 text-slate-700 text-xs font-semibold hover:bg-white active:scale-95 transition-all"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={moveTargetRow === selectedCell.row && moveTargetCol === selectedCell.col}
                onClick={() => {
                  const fromR = selectedCell.row;
                  const fromC = selectedCell.col;
                  const toR = moveTargetRow;
                  const toC = moveTargetCol;
                  executeMoveAndShift(fromR, fromC, toR, toC);
                  setShowMoveModal(false);
                  setSelectedCell({
                    row: toR,
                    col: toC,
                    items: selectedCell.items
                  });
                }}
                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-bold shadow-md shadow-blue-500/20 active:scale-95 transition-all flex items-center gap-1.5"
              >
                <ArrowDownUp size={15} />
                <span>Confirmar y Mover</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Article Edit Popup Modal */}
      {editingModalItem && (
        <div 
          className="fixed inset-0 bg-black/60 z-[125] flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-150"
          {...editItemBackdropProps}
        >
          <div 
            className="bg-white rounded-2xl shadow-2xl max-w-md w-full flex flex-col overflow-hidden max-h-[92vh] border border-slate-200 animate-in zoom-in-95 duration-150"
            {...editItemContentProps}
          >
            {/* Header */}
            <div className="p-3.5 bg-gradient-to-r from-slate-100 to-blue-50 border-b border-slate-200 flex justify-between items-center">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-blue-100 text-blue-700 flex items-center justify-center">
                  <Edit2 size={16} />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-slate-800 leading-tight">Editar Artículo</h3>
                  <p className="text-[10px] text-slate-500 font-medium">
                    Fila {(selectedCell?.row ?? 0) + 1} • Columna {(selectedCell?.col ?? 0) + 1}
                  </p>
                </div>
              </div>
              <button 
                type="button"
                onClick={() => setEditingModalItem(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-200/80 rounded-full transition-colors"
                title="Cerrar ventana"
              >
                <X size={18} />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-4 overflow-y-auto space-y-4">
              {/* Code */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                    <ScanBarcode size={14} className="text-blue-600" />
                    Código / Clave del Artículo:
                  </label>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingModalItem({
                          ...editingModalItem,
                          articleId: 'SIN-CODIGO',
                          notes: editingModalItem.notes || ''
                        });
                        setTimeout(() => document.getElementById('modal-item-notes-input')?.focus(), 50);
                      }}
                      className={`text-[10px] font-bold px-2 py-0.5 rounded border transition-all flex items-center gap-1 ${
                        editingModalItem.articleId === 'SIN-CODIGO'
                          ? 'bg-amber-500 text-white border-amber-600 shadow-sm'
                          : 'bg-amber-50 hover:bg-amber-100 text-amber-800 border-amber-300'
                      }`}
                      title="Registrar como artículo físico sin código"
                    >
                      <Tag size={11} />
                      <span>🏷️ Físico Sin Código</span>
                    </button>
                    {articles.length > 0 && (
                      <button
                        type="button"
                        onClick={() => { setCatalogSearchText(''); setShowCatalogModal(true); }}
                        className="text-[11px] text-blue-600 hover:text-blue-800 font-semibold flex items-center gap-1"
                      >
                        <Search size={12} /> Catálogo
                      </button>
                    )}
                  </div>
                </div>
                <input 
                  type="text"
                  className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm font-mono font-bold uppercase tracking-wider focus:ring-2 focus:ring-blue-500 focus:bg-white focus:outline-none"
                  value={editingModalItem.articleId}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  onChange={(e) => setEditingModalItem({
                    ...editingModalItem,
                    articleId: e.target.value.toUpperCase()
                  })}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleSaveModalItem();
                    }
                  }}
                />
                {editingModalItem.articleId.trim() ? (
                  (() => {
                    const clean = editingModalItem.articleId.trim().toUpperCase();
                    if (clean === 'SIN-CODIGO' || clean.startsWith('SIN-COD')) {
                      return (
                        <div className="mt-1.5 text-xs text-amber-950 bg-amber-50 p-2.5 rounded-lg border border-amber-300 flex items-start gap-2 shadow-sm">
                          <Tag size={16} className="shrink-0 text-amber-600 mt-0.5" />
                          <div className="min-w-0">
                            <span className="font-bold block text-amber-900">Artículo Físico Sin Código</span>
                            <span className="text-[11px] text-amber-800 leading-tight">
                              Escribe abajo en "Nota u Observación" la descripción física para identificarlo.
                            </span>
                          </div>
                        </div>
                      );
                    }
                    const matched = articleMap.get(clean);
                    if (matched) {
                      return (
                        <div className="mt-1.5 text-xs text-emerald-800 bg-emerald-50 p-2 rounded-lg border border-emerald-200 flex items-start gap-1.5">
                          <CheckCircle2 size={14} className="shrink-0 text-emerald-600 mt-0.5" />
                          <div className="min-w-0 flex-1 break-words">
                            <span className="font-bold">En catálogo:</span> <span className="font-medium whitespace-normal break-words">{matched.description}</span>
                          </div>
                        </div>
                      );
                    }
                    return (
                      <div className="mt-1.5 text-xs text-amber-800 bg-amber-50 p-2 rounded-lg border border-amber-200 flex items-center gap-1.5">
                        <Info size={14} className="shrink-0 text-amber-600" />
                        <span>Código sin descripción en catálogo (se guardará como manual)</span>
                      </div>
                    );
                  })()
                ) : null}

                {(() => {
                  const origCode = (editingModalItem.originalArticleId || '').trim().toUpperCase();
                  const nextCode = editingModalItem.articleId.trim().toUpperCase();
                  if (!origCode || !nextCode || origCode === nextCode || !articlePhotoMap.has(origCode)) return null;
                  return (
                    <label className="mt-2 p-2.5 rounded-xl bg-indigo-50 border border-indigo-200 flex items-start gap-2.5 cursor-pointer hover:bg-indigo-100/70 transition-colors">
                      <input
                        type="checkbox"
                        checked={Boolean(editingModalItem.movePhotosOnSave)}
                        onChange={(e) => setEditingModalItem({
                          ...editingModalItem,
                          movePhotosOnSave: e.target.checked
                        })}
                        className="mt-0.5 rounded border-indigo-300 text-indigo-600 focus:ring-indigo-500"
                      />
                      <div className="min-w-0 flex-1 text-xs">
                        <span className="font-bold text-indigo-900 block">
                          Mover fotos de <span className="font-mono">{origCode}</span> a <span className="font-mono">{nextCode}</span>
                        </span>
                        <span className="text-[11px] text-indigo-700 leading-tight block mt-0.5">
                          El código anterior tiene fotos registradas. Activa esta opción para transferirlas al nuevo código.
                        </span>
                      </div>
                    </label>
                  );
                })()}
              </div>

              {/* Quantity */}
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  Cantidad de piezas:
                </label>
                <div className="flex items-center border border-slate-300 rounded-xl bg-slate-50 overflow-hidden shadow-sm max-w-[220px]">
                  <button 
                    type="button"
                    onClick={() => {
                      const current = Number(editingModalItem.quantity) || 0;
                      setEditingModalItem({
                        ...editingModalItem,
                        quantity: Math.max(0, current - 1)
                      });
                    }}
                    className="w-12 h-11 flex items-center justify-center text-slate-600 hover:bg-slate-200 active:bg-slate-300 font-bold transition-colors"
                    title="Restar 1"
                  >
                    <Minus size={18} />
                  </button>
                  <input 
                    type="number"
                    min="0"
                    className="flex-1 h-11 text-center text-base font-bold text-slate-800 bg-white border-x border-slate-200 focus:outline-none"
                    value={editingModalItem.quantity !== undefined ? editingModalItem.quantity : 1}
                    onChange={(e) => {
                      const val = e.target.value === '' ? '' : Math.max(0, Number(e.target.value));
                      setEditingModalItem({
                        ...editingModalItem,
                        quantity: val as any
                      });
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleSaveModalItem();
                      }
                    }}
                  />
                  <button 
                    type="button"
                    onClick={() => {
                      const current = Number(editingModalItem.quantity) || 1;
                      setEditingModalItem({
                        ...editingModalItem,
                        quantity: current + 1
                      });
                    }}
                    className="w-12 h-11 flex items-center justify-center text-slate-600 hover:bg-slate-200 active:bg-slate-300 font-bold transition-colors"
                    title="Sumar 1"
                  >
                    <Plus size={18} />
                  </button>
                </div>
              </div>

              {/* Box / Gaveta Assignment in Modal */}
              <div className="pt-2 border-t border-slate-200">
                <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5 mb-1">
                  <PackagePlus size={14} className="text-amber-600" />
                  <span>Caja / Gaveta:</span>
                </label>
                <div className="flex items-center gap-2">
                  <select
                    value={editingModalItem.boxName || ''}
                    onChange={(e) => {
                      const val = e.target.value;
                      setEditingModalItem({
                        ...editingModalItem,
                        boxName: val || undefined
                      });
                    }}
                    className="flex-1 p-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-800 focus:bg-white focus:outline-none focus:ring-2 focus:ring-amber-500"
                  >
                    <option value="">(Sin caja / Pieza suelta)</option>
                    {existingBoxNames.map(b => (
                      <option key={b} value={b}>📦 {b}</option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Sub-Slot Assignment in Modal (if cell is split) */}
              {currentSelectedCellRecord?.splitType && currentSelectedCellRecord.splitType !== 'none' && (
                <div className="pt-2 border-t border-slate-200">
                  <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5 mb-1">
                    <Split size={14} className="text-indigo-600" />
                    <span>Sub-compartimento:</span>
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingModalItem({ ...editingModalItem, subSlot: 'A' })}
                      className={`py-2 px-3 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                        (editingModalItem.subSlot || 'A') === 'A'
                          ? 'bg-indigo-600 text-white border-indigo-700 shadow-sm'
                          : 'bg-slate-50 text-indigo-900 border-slate-200 hover:bg-indigo-50'
                      }`}
                    >
                      Sub-celda A ({currentSelectedCellRecord.splitType === 'vertical' ? 'Izq' : 'Arriba'})
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingModalItem({ ...editingModalItem, subSlot: 'B' })}
                      className={`py-2 px-3 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                        editingModalItem.subSlot === 'B'
                          ? 'bg-indigo-600 text-white border-indigo-700 shadow-sm'
                          : 'bg-slate-50 text-indigo-900 border-slate-200 hover:bg-indigo-50'
                      }`}
                    >
                      Sub-celda B ({currentSelectedCellRecord.splitType === 'vertical' ? 'Der' : 'Abajo'})
                    </button>
                  </div>
                </div>
              )}

              {/* Notes */}
              <div className="pt-2 border-t border-slate-200">
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                    <StickyNote size={14} className="text-amber-600" />
                    Nota u Observación:
                  </label>
                  {editingModalItem.notes && (
                    <button
                      type="button"
                      onClick={() => setEditingModalItem({ ...editingModalItem, notes: '' })}
                      className="text-xs text-red-600 hover:text-red-800 font-semibold"
                    >
                      Borrar nota
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap gap-1.5 mb-2">
                  {ARTICLE_NOTE_PRESETS.map((preset) => {
                    const isSelected = editingModalItem.notes?.includes(preset);
                    return (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => {
                          const current = editingModalItem.notes || '';
                          const updated = current ? `${current} • ${preset}` : preset;
                          setEditingModalItem({
                            ...editingModalItem,
                            notes: updated
                          });
                        }}
                        className={`text-xs px-2.5 py-1 rounded-lg border transition-all ${
                          isSelected
                            ? 'bg-amber-100 text-amber-900 border-amber-400 font-bold'
                            : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200 active:scale-95'
                        }`}
                      >
                        {preset}
                      </button>
                    );
                  })}
                </div>

                <textarea
                  id="modal-item-notes-input"
                  rows={2}
                  placeholder={editingModalItem.articleId === 'SIN-CODIGO' ? 'Describe el producto físico (ej: Motor trifásico 2HP sin placa, balero suelto...)' : 'Escribe una observación personalizada o toca una etiqueta arriba...'}
                  className={`w-full p-2.5 bg-white border rounded-xl text-xs font-medium text-slate-800 focus:outline-none transition-all ${
                    editingModalItem.articleId === 'SIN-CODIGO' 
                      ? 'border-amber-400 ring-2 ring-amber-400/40 bg-amber-50/30' 
                      : 'border-slate-300 focus:ring-2 focus:ring-amber-500'
                  }`}
                  value={editingModalItem.notes || ''}
                  onChange={(e) => setEditingModalItem({
                    ...editingModalItem,
                    notes: e.target.value
                  })}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                      e.preventDefault();
                      handleSaveModalItem();
                    }
                  }}
                />
              </div>
            </div>

            {editModalError && (
              <div className="mx-4 mb-3 p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-medium flex items-center gap-2">
                <AlertTriangle size={14} className="shrink-0 text-rose-600" />
                <span className="flex-1">{editModalError}</span>
              </div>
            )}

            {/* Modal Footer */}
            <div className="p-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2">
              <button 
                type="button"
                onClick={() => {
                  if (confirm(`¿Eliminar ${editingModalItem.articleId} de esta división?`)) {
                    handleDeleteSubdivision(editingModalItem.id);
                    setEditingModalItem(null);
                  }
                }}
                className="text-xs text-red-600 hover:text-red-800 hover:bg-red-50 px-2.5 py-2 rounded-lg font-semibold flex items-center gap-1.5 transition-colors"
              >
                <Trash2 size={15} />
                <span>Eliminar</span>
              </button>

              <div className="flex items-center gap-2">
                <button 
                  type="button"
                  onClick={() => setEditingModalItem(null)}
                  className="px-3.5 py-2 rounded-xl border border-slate-300 text-slate-700 text-xs font-semibold hover:bg-white active:scale-95 transition-all"
                >
                  Cancelar
                </button>
                <button 
                  type="button"
                  onClick={handleSaveModalItem}
                  disabled={!editingModalItem.articleId.trim() || isSavingModalItem}
                  className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-bold shadow-md shadow-blue-500/20 transition-all flex items-center gap-1.5"
                >
                  <Save size={15} />
                  <span>{isSavingModalItem ? 'Guardando...' : 'Guardar Cambios'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Rack Notes Modal */}
      {showRackNotesModal && (
        <div 
          className="fixed inset-0 bg-black/60 z-[120] flex items-center justify-center p-4"
          {...rackNotesBackdropProps}
        >
          <div 
            className="bg-white rounded-xl shadow-2xl max-w-md w-full flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150"
            {...rackNotesContentProps}
          >
            <div className="p-3 bg-amber-50 border-b border-amber-200 flex justify-between items-center">
              <div className="flex items-center gap-2 text-amber-900">
                <StickyNote size={18} className="text-amber-700" />
                <h3 className="font-bold text-sm">Notas del Rack: {rack.name}</h3>
              </div>
              <button 
                type="button"
                onClick={() => setShowRackNotesModal(false)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded-full"
              >
                <X size={18} />
              </button>
            </div>
            <div className="p-4 space-y-3">
              <div>
                <label className="text-xs font-bold text-slate-600 block mb-1.5">
                  Etiquetas rápidas para este rack:
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {RACK_NOTE_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => {
                        const updated = rackNotesDraft ? `${rackNotesDraft} • ${preset}` : preset;
                        setRackNotesDraft(updated);
                      }}
                      className="text-xs px-2.5 py-1 rounded-lg border border-amber-200 bg-amber-50/70 hover:bg-amber-100 text-amber-900 active:scale-95 transition-all"
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-600 block mb-1">
                  Escribe observaciones generales del rack:
                </label>
                <textarea
                  rows={4}
                  className="w-full p-2.5 border border-slate-300 rounded-lg text-sm text-slate-800 focus:ring-2 focus:ring-amber-500 focus:outline-none"
                  placeholder="Ej. Mercancía pesada en niveles 1 y 2, tarima auxiliar frente al rack..."
                  value={rackNotesDraft}
                  onChange={(e) => setRackNotesDraft(e.target.value)}
                />
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => {
                    updateRackProperties(rack.id, { notes: undefined });
                    setRackNotesDraft('');
                    setShowRackNotesModal(false);
                  }}
                  className="text-xs text-red-600 hover:text-red-800 font-semibold px-2 py-1"
                >
                  Borrar nota
                </button>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setShowRackNotesModal(false)}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-600 text-xs font-medium hover:bg-slate-50"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      updateRackProperties(rack.id, { notes: rackNotesDraft.trim() || undefined });
                      setShowRackNotesModal(false);
                      useStore.getState().saveToCloud();
                    }}
                    className="px-4 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold shadow transition-colors flex items-center gap-1.5"
                  >
                    <Save size={14} /> Guardar Nota
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Floating Drag Ghost */}
      {draggedCell && dragPosition && (
        <div 
          className="fixed pointer-events-none z-[140] -translate-x-1/2 -translate-y-1/2 bg-white/95 backdrop-blur border-2 border-blue-600 rounded-xl p-2.5 shadow-2xl flex flex-col items-center gap-0.5 scale-105 rotate-2"
          style={{ left: dragPosition.x, top: dragPosition.y, width: 140 }}
        >
          <span className="text-[10px] font-mono font-bold text-blue-700 bg-blue-50 px-2 py-0.5 rounded border border-blue-200">
            F{draggedCell.row + 1} - C{draggedCell.col + 1}
          </span>
          <span className="font-bold text-xs text-slate-800 text-center truncate w-full">
            {draggedCell.items.length > 1 ? `Múltiples (${draggedCell.items.length})` : draggedCell.items[0]?.articleId}
          </span>
          <span className="text-[10px] text-slate-500 font-semibold">
            Total: {draggedCell.items.reduce((acc: number, i: any) => acc + i.quantity, 0)} piezas
          </span>
        </div>
      )}

      {/* Floating Toast Notification with Undo */}
      {toastMessage && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[130] bg-slate-900/95 text-white border border-slate-700 px-4 py-2.5 rounded-xl shadow-2xl flex items-center gap-3 text-xs backdrop-blur animate-in fade-in slide-in-from-bottom-2 duration-200 max-w-[90vw]">
          <span className="font-medium truncate">{toastMessage}</span>
          {undoState && (
            <button
              type="button"
              onClick={handleUndo}
              className="bg-amber-500 hover:bg-amber-600 active:scale-95 text-slate-950 font-bold px-2.5 py-1 rounded-lg flex items-center gap-1 transition-colors shrink-0"
            >
              <RotateCcw size={13} /> Deshacer
            </button>
          )}
          <button
            type="button"
            onClick={() => setToastMessage(null)}
            className="text-slate-400 hover:text-white p-0.5 shrink-0"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* Transfer / Relocation Modal */}
      {showTransferModal && transferSourceData && (
        <TransferModal
          isOpen={showTransferModal}
          onClose={() => {
            setShowTransferModal(false);
            setTransferSourceData(null);
            if (selectedCell) {
              const currentBranches = useStore.getState().branches;
              for (const b of currentBranches) {
                for (const r of b.rooms) {
                  const scanRk = [...r.racks, ...r.areas.flatMap(a => a.racks)];
                  const rk = scanRk.find(k => k.id === rack.id);
                  if (rk) {
                    const c = rk.cells?.find((cl: any) => cl.row === selectedCell.row && cl.col === selectedCell.col);
                    if (c) {
                      const items = c.items && c.items.length > 0 ? c.items : (c.articleId ? [{ id: Date.now().toString(), articleId: c.articleId, quantity: c.quantity || 0 }] : []);
                      setSelectedCell({ row: c.row, col: c.col, items });
                    }
                  }
                }
              }
            }
          }}
          initialSourceCellId={transferSourceData.cellId}
          initialArticleId={transferSourceData.articleId}
          initialQuantity={transferSourceData.quantity}
        />
      )}

      {/* Box / Gaveta Management Modal */}
      {isBoxModalOpen && (
        <RackBoxManagerModal
          isOpen={isBoxModalOpen}
          onClose={() => setIsBoxModalOpen(false)}
          rack={rack}
          initialCellRow={boxModalCellCoord.row}
          initialCellCol={boxModalCellCoord.col}
          initialBoxName={boxModalInitialBoxName}
          articleMap={articleMap}
          onSaveBox={handleSaveBoxFromModal}
          onDeleteBox={handleDeleteBoxFromModal}
        />
      )}

      {/* Cell Configuration & Vertical Subdivisions Modal */}
      {showCellConfigModal && selectedCell && rack && (
        <CellConfigurationModal
          isOpen={showCellConfigModal}
          onClose={() => setShowCellConfigModal(false)}
          cell={currentSelectedCellRecord || {
            id: `${rack.id}-${selectedCell.row}-${selectedCell.col}`,
            row: selectedCell.row,
            col: selectedCell.col,
            items: selectedCell.items,
            articleId: selectedCell.items[0]?.articleId || null,
            quantity: selectedCell.items[0]?.quantity || 0,
            subdivisions: 1,
            splitType: 'none'
          }}
          rack={rack}
          articleMap={articleMap}
          articlePhotoMap={articlePhotoMap}
          initialTab={cellConfigModalTab}
          onSaveCell={handleSaveCellFromModal}
          onMergeRight={() => handleMergeRight(selectedCell.row, selectedCell.col)}
          onMergeDown={() => handleMergeDown(selectedCell.row, selectedCell.col)}
          onUnmerge={() => handleUnmergeCell(selectedCell.row, selectedCell.col)}
          onToggleDisabled={() => {
            if (currentSelectedCellRecord?.disabled) {
              handleRestoreCell(selectedCell.row, selectedCell.col);
            } else {
              handleDeleteCell(selectedCell.row, selectedCell.col);
            }
          }}
          onDeleteCell={() => handleDeleteCell(selectedCell.row, selectedCell.col)}
          onSplitCell={(splitType) => handleSplitCell(selectedCell.row, selectedCell.col, splitType)}
          onUnsplitCell={() => handleUnsplitCell(selectedCell.row, selectedCell.col)}
          onDeleteBox={(boxName) => handleDeleteBox(boxName, selectedCell.row, selectedCell.col)}
        />
      )}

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
          onSuccess={() => {
            setToastMessage('⚠️ Aviso de desabasto enviado a Administración.');
            setTimeout(() => setToastMessage(null), 3500);
          }}
        />
      )}
    </div>
  );
};

