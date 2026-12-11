import { create } from 'zustand';
import { persist, createJSONStorage, type StateStorage } from 'zustand/middleware';
import type { Branch, Article, LayoutState, Rack, Room, Area } from '../types';
import { supabase, isSupabaseCloud, getStoredAuthToken } from '../lib/supabase';
import { threeWayMerge } from '../utils/merge';
import { 
  broadcastLayoutUpdate, 
  broadcastInventoryDelta, 
  broadcastCellMutation, 
  broadcastRackMutation, 
  broadcastCloudSyncNotify 
} from '../lib/realtime';
import { enqueueOfflineTransaction, flushOfflineQueue, getPendingOfflineQueue, recordLocalTransaction } from '../utils/offlineQueue';
import { idbSaveAppState, idbGetAppState, idbRemoveAppState, migrateLocalStoragePhotosAndState } from '../lib/idbStorage';
import { logger } from '../lib/logger';

// Motor de almacenamiento resiliente para persist: previene DOMException QuotaExceededError
// Respaldando de forma transparente en IndexedDB wms_local_db
const safePersistStorage: StateStorage = {
  getItem: (name: string): string | null | Promise<string | null> => {
    try {
      const item = localStorage.getItem(name);
      if (item) return item;
    } catch (e) {
      console.warn(`[SafePersistStorage] Error leyendo localStorage key '${name}':`, e);
    }
    return idbGetAppState<string>(name);
  },
  setItem: (name: string, value: string): void => {
    // 1. Respaldar siempre en IndexedDB (asíncrono, sin límite de 5MB)
    idbSaveAppState(name, value).catch(err => {
      console.warn(`[SafePersistStorage] Error guardando copia en IndexedDB:`, err);
    });

    // 2. Intentar guardar en localStorage
    try {
      localStorage.setItem(name, value);
    } catch (error: any) {
      console.warn(`[SafePersistStorage] Cuota excedida al guardar '${name}' en localStorage:`, error);
      
      // Intentar evacuar fotos inmediatamente hacia IndexedDB para liberar espacio
      migrateLocalStoragePhotosAndState().then(({ freedBytesApprox, migratedPhotosCount }) => {
        if (migratedPhotosCount > 0) {
          try {
            localStorage.setItem(name, value);
            console.log(`[SafePersistStorage] Guardado exitoso en localStorage tras liberar ~${Math.round(freedBytesApprox / 1024)} KB.`);
          } catch {}
        }
      }).catch(() => {});

      // ¡NO LANZAR EXCEPCIÓN! El estado ya está seguro en IndexedDB y evitamos crashear la UI.
    }
  },
  removeItem: (name: string): void => {
    try { localStorage.removeItem(name); } catch {}
    idbRemoveAppState(name).catch(() => {});
  }
};

// Track the baseline state when we load from cloud so we can merge smartly
let baselineState: { branches: Branch[], articles: Article[] } | null = null;
let lastLoadedUpdatedAt: string | null = null;

export const getLastLoadedUpdatedAt = () => lastLoadedUpdatedAt;
export const getBaselineBranches = () => baselineState?.branches || null;


interface WMSStore extends LayoutState {
  setBranches: (branches: Branch[]) => void;
  setActiveBranch: (branchId: string | null) => void;
  setActiveRoom: (roomId: string | null) => void;
  setActiveRack: (rackId: string | null) => void;
  setActiveLevel: (level: number) => void;
  setTargetInspectionArticleId: (articleId: string | null) => void;
  setTargetInspectionCell: (cell: { row: number; col: number } | null) => void;
  setTargetLocationIndex: (index: number) => void;
  clearTargetInspection: () => void;
  openRackWithArticleInspection: (params: {
    rackId: string;
    articleId: string;
    cellRow: number;
    cellCol: number;
    branchId: string;
    roomId: string;
    roomLevel?: number;
    locations?: Array<any>;
    locationIndex?: number;
  }) => void;
  setArticles: (articles: Article[]) => void;
  applyImportedTheoreticalStock: (importedArticles: Article[]) => Promise<{ updatedCount: number; newCount: number; totalCount: number }>;
  updateArticleStock: (articleId: string, newTotalStock: number, branchName?: string) => void;
  setSelectedShapeId: (id: string | null) => void;
  selectedShapeIds: string[];
  setSelectedShapeIds: (ids: string[]) => void;
  toggleShapeSelection: (id: string) => void;
  moveShapesByDelta: (ids: string[], dx: number, dy: number) => void;
  duplicateRack: (rackId: string) => void;
  updateCellItemQuantity: (rackId: string, cellRow: number, cellCol: number, articleId: string, delta: number) => void;
  removeCellItem: (rackId: string, cellRow: number, cellCol: number, articleId: string) => void;
  updateRackProperties: (rackId: string, updates: Partial<Rack>) => void;
  updateRackPosition: (branchId: string, roomId: string, areaId: string | null, rackId: string, x: number, y: number, rotation: number) => void;
  addRack: (branchId: string, roomId: string) => void;
  addRoom: (branchId: string, level?: number) => void;
  assignArticleToCell: (rackId: string, row: number, col: number, articleId: string | null, quantity: number) => void;
  updateCellItems: (rackId: string, row: number, col: number, items: import('../types').CellItem[], cellExtras?: Partial<import('../types').Cell>) => void;
  autoAssignDemo: () => void;
  setSearchQuery: (query: string) => void;
  setIsEditMode: (v: boolean) => void;
  addBranch: (name: string) => void;
  addArea: (branchId: string, roomId: string) => void;
  updateBranchProperties: (branchId: string, updates: Partial<Branch>) => void;
  updateRoomProperties: (roomId: string, updates: Partial<Room>) => void;
  updateAreaProperties: (areaId: string, updates: Partial<Area>) => void;
  updateAreaPosition: (branchId: string, roomId: string, areaId: string, x: number, y: number) => void;
  updateRoomPosition: (branchId: string, roomId: string, x: number, y: number) => void;
  deleteRack: (rackId: string) => void;
  deleteArea: (areaId: string) => void;
  deleteRoom: (roomId: string) => void;
  saveToCloud: () => Promise<{ success: boolean; error?: string }>;
  loadFromCloud: (options?: { force?: boolean }) => Promise<{ success: boolean; error?: string }>;
  loadCatalog: () => Promise<void>;
  syncStatus: 'idle' | 'saving' | 'saved' | 'error';
  isCloudLoading: boolean;
  lastSyncError: string | null;
  hasPendingLocalChanges: boolean;
  isRealtimePaused: boolean;
  setRealtimePaused: (paused: boolean) => void;
  offlineQueueCount: number;
  setOfflineQueueCount: (count: number) => void;
  flushOfflineQueueNow: () => Promise<{ processed: number; errors: number }>;
  applyRemoteUpdate: (branches: Branch[], articles?: Article[]) => void;
  applyCellInventoryDelta: (cellId: string, articleId: string, quantity: number, boxName?: string, boxId?: string) => void;
  applyCellMutation: (
    rackId: string, 
    row: number, 
    col: number, 
    items: import('../types').CellItem[], 
    articleId: string | null, 
    quantity: number,
    subdivisions?: number,
    splitType?: string,
    disabled?: boolean,
    colSpan?: number,
    rowSpan?: number,
    layoutTree?: import('../types').CellLayoutNode
  ) => void;
  applyRackMutation: (payload: any) => void;
  adjustCellStockAtomic: (cellId: string, articleId: string, delta: number, type?: string, notes?: string) => Promise<{ success: boolean; error?: string; newQuantity?: number; isOffline?: boolean }>;
  transferCellStockAtomic: (sourceCellId: string, targetCellId: string, articleId: string, quantity: number, notes?: string) => Promise<{ success: boolean; error?: string; sourceNewQty?: number; targetNewQty?: number }>;
  searchRemoteArticles: (query: string, limit?: number, offset?: number, status?: string) => Promise<{ items: Article[]; total: number }>;
  searchQuery: string;
  setCurrentUserRole: (role: import('../types').UserRole) => void;
  setUserBranchScope: (branchId: string | null) => void;
  setViewMode: (viewMode: import('../types').ViewMode) => void;
  openedArticle360Id: string | null;
  openedArticle360Tab?: 'SUMMARY' | 'CAD' | 'ENGINEERING' | 'REQUISITIONS' | 'MOVEMENTS' | 'PHYSICAL_COUNT' | null;
  openArticle360: (articleId: string, initialTab?: 'SUMMARY' | 'CAD' | 'ENGINEERING' | 'REQUISITIONS' | 'MOVEMENTS' | 'PHYSICAL_COUNT') => void;
  closeArticle360: () => void;
  targetNavCADLocation: import('../utils/connectedArticleData').ArticlePhysicalLocation | null;
  setTargetNavCADLocation: (loc: import('../utils/connectedArticleData').ArticlePhysicalLocation | null) => void;
  approvedMultiLocations: Record<string, { approvedAt: string; approvedBy?: string }>;
  toggleApproveMultiLocation: (branchId: string, articleId: string) => void;
  isMultiLocationApproved: (branchId: string, articleId: string) => boolean;
  consolidateSyncStatus: () => void;
  getPendingDiffDetails: () => import('../types').PendingSyncAnalysis;
  undoStack: Branch[][];
  redoStack: Branch[][];
  canUndo: boolean;
  canRedo: boolean;
  pushHistorySnapshot: () => void;
  undo: () => void;
  redo: () => void;
}

const mockBranch: Branch = {
  id: 'b-1',
  name: 'BODEGA LEON',
  width: 2000,
  height: 1500,
  rooms: [
    {
      id: 'r-1',
      name: 'Nave Principal',
      x: 50,
      y: 50,
      width: 1000,
      height: 800,
      areas: [
        {
          id: 'a-1',
          name: 'Zona Amarilla',
          x: 100,
          y: 100,
          width: 400,
          height: 300,
          color: 'rgba(255, 255, 0, 0.2)',
          racks: [
            { id: 'rack-1', name: 'R-A1', x: 120, y: 120, rotation: 0, width: 200, depth: 60, height: 250, rows: 4, cols: 5, cells: [] },
            { id: 'rack-2', name: 'R-A2', x: 120, y: 220, rotation: 0, width: 200, depth: 60, height: 250, rows: 4, cols: 5, cells: [] }
          ]
        }
      ],
      racks: []
    }
  ]
};


let autoSaveTimeout: ReturnType<typeof setTimeout> | null = null;
let inFlightSavePromise: Promise<{ success: boolean; error?: string }> | null = null;
let queuedSaveNeeded = false;
let lastSavedTimestamp = 0;

export const scheduleAutoSave = (delayMs: number = 1200) => {
  const currentRole = useStore.getState().currentUserRole;
  if (currentRole === 'VENTAS') {
    return;
  }
  useStore.setState({ hasPendingLocalChanges: true, syncStatus: 'idle' });
  if (autoSaveTimeout) clearTimeout(autoSaveTimeout);
  autoSaveTimeout = setTimeout(() => {
    useStore.getState().saveToCloud().catch(err => {
      console.warn('⚡ [AutoSave] Error en guardado automático debounced:', err);
    });
  }, delayMs);
};

const MAX_HISTORY = 30;

export const cloneBranchesSnapshot = (branches: Branch[]): Branch[] => {
  try {
    return JSON.parse(JSON.stringify(branches));
  } catch (err) {
    console.warn('⚡ [cloneBranchesSnapshot] Error clonando ramas:', err);
    return branches;
  }
};

const recordSnapshotState = (state: { undoStack?: Branch[][]; branches: Branch[] }) => {
  const current = cloneBranchesSnapshot(state.branches);
  return {
    undoStack: [...(state.undoStack || []).slice(-MAX_HISTORY + 1), current],
    redoStack: [] as Branch[][],
    canUndo: true,
    canRedo: false
  };
};

/**
 * Sanitiza y desduplica la estructura CAD de sucursales:
 * Garantiza estrictamente que un rack asignado a un Área NO aparezca también como rack huérfano en la Habitación,
 * y que ningún rack tenga identificador duplicado.
 */
const sanitizeRack = (rack: Rack): Rack => {
  if (!rack) return rack;
  const uniqueCells: any[] = [];
  const seenCells = new Set<string>();

  for (const cell of (rack.cells || [])) {
    if (!cell) continue;
    const cellKey = `r${cell.row}_c${cell.col}`;
    if (seenCells.has(cellKey)) continue;
    seenCells.add(cellKey);

    // Sanitize cell items (deduplicate duplicate article entries within the cell)
    const itemsMap = new Map<string, any>();
    for (const it of (cell.items || [])) {
      if (!it || !it.articleId) continue;
      const cleanArtId = String(it.articleId).trim().toUpperCase();
      const boxKey = it.boxName ? String(it.boxName).trim() : (it.boxId ? String(it.boxId).trim() : '');
      const subSlotKey = it.subSlot ? String(it.subSlot).trim().toUpperCase() : '';
      const itemKey = `${cleanArtId}:::${boxKey}:::${subSlotKey}`;
      const existing = itemsMap.get(itemKey);
      const incomingQty = (it.quantity !== undefined && it.quantity !== null && !isNaN(Number(it.quantity))) ? Number(it.quantity) : 0;
      if (existing) {
        existing.quantity = incomingQty;
        if (!existing.subSlot && it.subSlot) existing.subSlot = it.subSlot;
        if (!existing.boxName && it.boxName) existing.boxName = it.boxName;
        if (!existing.boxId && it.boxId) existing.boxId = it.boxId;
        if (!existing.notes && it.notes) existing.notes = it.notes;
      } else {
        itemsMap.set(itemKey, {
          ...it,
          articleId: cleanArtId,
          quantity: incomingQty
        });
      }
    }

    const sanitizedItems = Array.from(itemsMap.values());
    const numSubs = cell.subdivisions && cell.subdivisions > 1 ? cell.subdivisions : (cell.splitType === 'vertical' ? 2 : 1);
    
    // Auto-distribute slots if cell is subdivided and items don't have slots set
    if (numSubs > 1 && sanitizedItems.length > 1) {
      sanitizedItems.forEach((it, idx) => {
        if (!it.subSlot) {
          it.subSlot = String.fromCharCode(65 + (idx % numSubs)); // 'A', 'B', ...
        }
      });
    }

    const firstItem = sanitizedItems[0];
    const canonicalCellId = `${rack.id}-${cell.row}-${cell.col}`;
    uniqueCells.push({
      ...cell,
      id: canonicalCellId,
      subdivisions: numSubs > 1 ? numSubs : cell.subdivisions,
      splitType: numSubs > 1 ? (cell.splitType || 'vertical') : cell.splitType,
      items: sanitizedItems,
      articleId: firstItem ? firstItem.articleId : null,
      quantity: sanitizedItems.reduce((sum, i) => sum + (Number(i.quantity) || 0), 0)
    });
  }

  return {
    ...rack,
    cells: uniqueCells
  };
};

export const sanitizeBranches = (branches: Branch[]): Branch[] => {
  if (!Array.isArray(branches)) return [];
  return branches.map(branch => ({
    ...branch,
    rooms: (branch.rooms || []).map(room => {
      const areaRackIds = new Set<string>();
      const sanitizedAreas = (room.areas || []).map(area => {
        const uniqueAreaRacks: Rack[] = [];
        const seenInArea = new Set<string>();
        for (const rack of (area.racks || [])) {
          if (rack && rack.id && !seenInArea.has(rack.id)) {
            seenInArea.add(rack.id);
            areaRackIds.add(rack.id);
            uniqueAreaRacks.push(sanitizeRack(rack));
          }
        }
        return {
          ...area,
          racks: uniqueAreaRacks
        };
      });

      // Racks directos de habitación: EXCLUIR cualquier rack que ya esté en un área o repetido en la habitación
      const uniqueRoomRacks: Rack[] = [];
      const seenInRoom = new Set<string>();
      for (const rack of (room.racks || [])) {
        if (rack && rack.id && !areaRackIds.has(rack.id) && !seenInRoom.has(rack.id)) {
          seenInRoom.add(rack.id);
          uniqueRoomRacks.push(sanitizeRack(rack));
        }
      }

      return {
        ...room,
        areas: sanitizedAreas,
        racks: uniqueRoomRacks
      };
    })
  }));
};

export const useStore = create<WMSStore>()(
  persist(
    (set, get) => ({
      branches: [mockBranch],
  activeBranchId: 'b-1',
  activeRoomId: 'r-1',
  activeRackId: null,
  activeLevel: 0,
  selectedShapeId: null,
  selectedShapeIds: [],
  articles: [],
  searchQuery: '',
  isEditMode: true,
  isRealtimePaused: typeof window !== 'undefined' ? localStorage.getItem('wms_realtime_paused') === 'true' : false,
  setRealtimePaused: (paused: boolean) => {
    if (typeof window !== 'undefined') {
      try { localStorage.setItem('wms_realtime_paused', paused ? 'true' : 'false'); } catch {}
    }
    set({ isRealtimePaused: paused });
  },
  currentUserRole: null,
  userBranchScope: null,
  viewMode: 'DEFAULT',
  undoStack: [] as Branch[][],
  redoStack: [] as Branch[][],
  canUndo: false,
  canRedo: false,
  pushHistorySnapshot: () => {
    const branches = get().branches;
    if (!branches || branches.length === 0) return;
    const current = cloneBranchesSnapshot(branches);
    set(state => ({
      undoStack: [...(state.undoStack || []).slice(-MAX_HISTORY + 1), current],
      redoStack: [],
      canUndo: true,
      canRedo: false
    }));
  },
  undo: () => {
    const { undoStack, redoStack, branches } = get();
    if (!undoStack || undoStack.length === 0) return;
    const previous = undoStack[undoStack.length - 1];
    const newUndoStack = undoStack.slice(0, undoStack.length - 1);
    const current = cloneBranchesSnapshot(branches);
    const newRedoStack = [...(redoStack || []).slice(-MAX_HISTORY + 1), current];

    set({
      branches: previous,
      undoStack: newUndoStack,
      redoStack: newRedoStack,
      canUndo: newUndoStack.length > 0,
      canRedo: true,
      hasPendingLocalChanges: true,
    });
    scheduleAutoSave();
    window.dispatchEvent(new CustomEvent('wms:history-change', { detail: { type: 'undo', count: newUndoStack.length } }));
  },
  redo: () => {
    const { undoStack, redoStack, branches } = get();
    if (!redoStack || redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    const newRedoStack = redoStack.slice(0, redoStack.length - 1);
    const current = cloneBranchesSnapshot(branches);
    const newUndoStack = [...(undoStack || []).slice(-MAX_HISTORY + 1), current];

    set({
      branches: next,
      undoStack: newUndoStack,
      redoStack: newRedoStack,
      canUndo: true,
      canRedo: newRedoStack.length > 0,
      hasPendingLocalChanges: true,
    });
    scheduleAutoSave();
    window.dispatchEvent(new CustomEvent('wms:history-change', { detail: { type: 'redo', count: newRedoStack.length } }));
  },
  targetInspectionArticleId: null,
  targetInspectionCell: null,
  targetArticleLocations: [],
  targetLocationIndex: 0,
  approvedMultiLocations: {} as Record<string, { approvedAt: string; approvedBy?: string }>,
  toggleApproveMultiLocation: (branchId: string, articleId: string) => set((state) => {
    const key = `${branchId}-${articleId.trim().toUpperCase()}`;
    const next = { ...(state.approvedMultiLocations || {}) };
    if (next[key]) {
      delete next[key];
    } else {
      next[key] = {
        approvedAt: new Date().toISOString(),
        approvedBy: state.currentUserRole || 'OPERADOR'
      };
    }
    scheduleAutoSave();
    return { approvedMultiLocations: next, hasPendingLocalChanges: true };
  }),
  isMultiLocationApproved: (branchId: string, articleId: string) => {
    const state = get();
    const key = `${branchId}-${articleId.trim().toUpperCase()}`;
    return !!(state.approvedMultiLocations && state.approvedMultiLocations[key]);
  },
  setTargetInspectionArticleId: (targetInspectionArticleId: string | null) => set({ targetInspectionArticleId }),
  setTargetInspectionCell: (targetInspectionCell: { row: number; col: number } | null) => set({ targetInspectionCell }),
  setTargetLocationIndex: (index: number) => set((state) => {
    const locs = state.targetArticleLocations || [];
    if (!locs || index < 0 || index >= locs.length) return state;
    const target = locs[index];
    return {
      activeBranchId: target.branchId || state.activeBranchId,
      activeRoomId: target.roomId || state.activeRoomId,
      activeLevel: target.roomLevel ?? state.activeLevel,
      selectedShapeId: target.rackId,
      activeRackId: target.rackId,
      targetInspectionCell: { row: target.cellRow, col: target.cellCol },
      targetLocationIndex: index
    };
  }),
  clearTargetInspection: () => set({
    targetInspectionArticleId: null,
    targetInspectionCell: null,
    targetArticleLocations: [],
    targetLocationIndex: 0
  }),
  openRackWithArticleInspection: (params: {
    rackId: string;
    articleId: string;
    cellRow: number;
    cellCol: number;
    branchId: string;
    roomId: string;
    roomLevel?: number;
    locations?: Array<any>;
    locationIndex?: number;
  }) => set({
    activeBranchId: params.branchId,
    activeRoomId: params.roomId,
    activeLevel: params.roomLevel ?? 0,
    selectedShapeId: params.rackId,
    activeRackId: params.rackId,
    targetInspectionArticleId: params.articleId,
    targetInspectionCell: { row: params.cellRow, col: params.cellCol },
    targetArticleLocations: params.locations || [],
    targetLocationIndex: params.locationIndex ?? 0
  }),
  offlineQueueCount: getPendingOfflineQueue().length,
  setOfflineQueueCount: (offlineQueueCount: number) => set({ offlineQueueCount }),
  flushOfflineQueueNow: async () => {
    return await flushOfflineQueue((tx, newQty) => {
      useStore.getState().applyCellInventoryDelta(tx.cellId, tx.articleId, newQty);
    });
  },
  consolidateSyncStatus: () => {
    set({ hasPendingLocalChanges: false, syncStatus: 'saved', lastSyncError: null });
    console.log('⚡ [useStore] Estado de sincronización consolidado al día.');
  },
  getPendingDiffDetails: (): import('../types').PendingSyncAnalysis => {
    const state = get();
    const baseRacksMap = new Map<string, { rack: Rack; branchName: string; roomName: string; areaName?: string }>();
    if (baselineState && baselineState.branches) {
      for (const b of baselineState.branches) {
        for (const rm of (b.rooms || [])) {
          for (const rk of (rm.racks || [])) {
            baseRacksMap.set(rk.id, { rack: rk, branchName: b.name, roomName: rm.name });
          }
          for (const ar of (rm.areas || [])) {
            for (const rk of (ar.racks || [])) {
              baseRacksMap.set(rk.id, { rack: rk, branchName: b.name, roomName: rm.name, areaName: ar.name });
            }
          }
        }
      }
    }

    const modifiedRacks: import('../types').PendingRackDiff[] = [];
    const pendingCellDiffs: import('../types').PendingCellDiff[] = [];
    let totalRacksCount = 0;
    let totalCellsCount = 0;
    const currentRackIds = new Set<string>();

    const articleDescMap = new Map<string, string>();
    for (const art of state.articles) {
      if (art && art.id) {
        articleDescMap.set(art.id.trim().toUpperCase(), art.description || '');
      }
    }

    const normalizeCellForComparison = (c: any) => {
      const normItems = (c.items || []).map((it: any) => ({
        articleId: (it.articleId || '').trim().toUpperCase(),
        quantity: Number(it.quantity) || 0,
        boxId: it.boxId ? String(it.boxId).trim() : '',
        boxName: it.boxName ? String(it.boxName).trim() : '',
        subSlot: it.subSlot ? String(it.subSlot).trim() : ''
      })).sort((a: any, b: any) => (a.articleId + a.boxId + a.subSlot).localeCompare(b.articleId + b.boxId + b.subSlot));

      return {
        row: Number(c.row),
        col: Number(c.col),
        articleId: (c.articleId || '').trim().toUpperCase(),
        quantity: Number(c.quantity) || 0,
        barcode_location: (c.barcode_location || '').trim(),
        notes: (c.notes || '').trim(),
        items: normItems
      };
    };

    const extractCellDiffs = (
      rk: Rack,
      branchName: string,
      roomName: string,
      areaName?: string,
      baseCells: any[] = [],
      currCells: any[] = []
    ) => {
      const normBase = baseCells.map(normalizeCellForComparison);
      const normCurr = currCells.map(normalizeCellForComparison);
      const baseMap = new Map(normBase.map(c => [`${c.row}_${c.col}`, c]));

      for (const curr of normCurr) {
        const key = `${curr.row}_${curr.col}`;
        const base = baseMap.get(key);

        const currItems = curr.items && curr.items.length > 0
          ? curr.items
          : (curr.articleId ? [{ articleId: curr.articleId, quantity: curr.quantity, boxName: '', subSlot: '' }] : []);

        const baseItems = base
          ? (base.items && base.items.length > 0
              ? base.items
              : (base.articleId ? [{ articleId: base.articleId, quantity: base.quantity, boxName: '', subSlot: '' }] : []))
          : [];

        const baseItemMap = new Map<string, any>();
        baseItems.forEach((bi: any) => {
          const itemKey = `${bi.articleId}__${bi.boxName || ''}__${bi.subSlot || ''}`;
          baseItemMap.set(itemKey, bi);
        });

        const currItemMap = new Map<string, any>();
        currItems.forEach((ci: any) => {
          const itemKey = `${ci.articleId}__${ci.boxName || ''}__${ci.subSlot || ''}`;
          currItemMap.set(itemKey, ci);

          const baseMatch = baseItemMap.get(itemKey);
          if (!baseMatch) {
            pendingCellDiffs.push({
              rackId: rk.id,
              rackName: rk.name,
              branchName,
              roomName,
              areaName,
              row: curr.row,
              col: curr.col,
              barcodeLocation: curr.barcode_location,
              articleId: ci.articleId,
              articleDescription: articleDescMap.get(ci.articleId),
              previousQty: 0,
              newQty: ci.quantity,
              diffQty: ci.quantity,
              changeType: 'ITEM_ADDED',
              boxName: ci.boxName,
              subSlot: ci.subSlot,
              details: `Nuevo artículo asignado (+${ci.quantity} pzas)`
            });
          } else if (baseMatch.quantity !== ci.quantity) {
            const diff = ci.quantity - baseMatch.quantity;
            pendingCellDiffs.push({
              rackId: rk.id,
              rackName: rk.name,
              branchName,
              roomName,
              areaName,
              row: curr.row,
              col: curr.col,
              barcodeLocation: curr.barcode_location,
              articleId: ci.articleId,
              articleDescription: articleDescMap.get(ci.articleId),
              previousQty: baseMatch.quantity,
              newQty: ci.quantity,
              diffQty: diff,
              changeType: 'QTY_CHANGED',
              boxName: ci.boxName,
              subSlot: ci.subSlot,
              details: `Cantidad modificada: ${baseMatch.quantity} → ${ci.quantity} (${diff > 0 ? `+${diff}` : diff} pzas)`
            });
          }
        });

        baseItems.forEach((bi: any) => {
          const itemKey = `${bi.articleId}__${bi.boxName || ''}__${bi.subSlot || ''}`;
          if (!currItemMap.has(itemKey)) {
            pendingCellDiffs.push({
              rackId: rk.id,
              rackName: rk.name,
              branchName,
              roomName,
              areaName,
              row: curr.row,
              col: curr.col,
              barcodeLocation: curr.barcode_location,
              articleId: bi.articleId,
              articleDescription: articleDescMap.get(bi.articleId),
              previousQty: bi.quantity,
              newQty: 0,
              diffQty: -bi.quantity,
              changeType: 'ITEM_REMOVED',
              boxName: bi.boxName,
              subSlot: bi.subSlot,
              details: `Artículo retirado de la celda (-${bi.quantity} pzas)`
            });
          }
        });
      }
    };

    const compareRackCells = (baseCells: any[] = [], currCells: any[] = []): { areEqual: boolean; changeType: 'CELLS_MODIFIED' | 'METADATA_SYNC'; details: string } => {
      const normBase = baseCells.map(normalizeCellForComparison);
      const normCurr = currCells.map(normalizeCellForComparison);

      if (normBase.length !== normCurr.length) {
        return {
          areEqual: false,
          changeType: 'CELLS_MODIFIED',
          details: 'Número de celdas reconfiguradas en el plano CAD'
        };
      }

      const baseMap = new Map(normBase.map(c => [`${c.row}_${c.col}`, c]));
      let hasArticleOrStockChange = false;
      let hasMetadataChange = false;

      for (const curr of normCurr) {
        const key = `${curr.row}_${curr.col}`;
        const base = baseMap.get(key);
        if (!base) {
          return {
            areEqual: false,
            changeType: 'CELLS_MODIFIED',
            details: 'Estructura o coordenadas de celdas modificadas'
          };
        }

        if (base.articleId !== curr.articleId || base.quantity !== curr.quantity) {
          hasArticleOrStockChange = true;
          break;
        }

        if (base.items.length !== curr.items.length) {
          hasArticleOrStockChange = true;
          break;
        }

        for (let i = 0; i < curr.items.length; i++) {
          const bi = base.items[i];
          const ci = curr.items[i];
          if (bi.articleId !== ci.articleId || bi.quantity !== ci.quantity) {
            hasArticleOrStockChange = true;
            break;
          }
          if (bi.boxId !== ci.boxId || bi.boxName !== ci.boxName || bi.subSlot !== ci.subSlot) {
            hasMetadataChange = true;
          }
        }

        if (hasArticleOrStockChange) break;

        if (base.barcode_location !== curr.barcode_location || base.notes !== curr.notes) {
          hasMetadataChange = true;
        }
      }

      if (hasArticleOrStockChange) {
        return {
          areEqual: false,
          changeType: 'CELLS_MODIFIED',
          details: 'Asignación de artículo o stock en celda modificada'
        };
      }

      if (hasMetadataChange) {
        return {
          areEqual: false,
          changeType: 'METADATA_SYNC',
          details: 'Sincronización de plano CAD / metadatos de celda'
        };
      }

      return { areEqual: true, changeType: 'METADATA_SYNC', details: '' };
    };

    for (const b of state.branches) {
      for (const rm of (b.rooms || [])) {
        const checkRack = (rk: Rack, areaName?: string) => {
          totalRacksCount++;
          totalCellsCount += (rk.cells ? rk.cells.length : (rk.rows * rk.cols));
          currentRackIds.add(rk.id);

          const base = baseRacksMap.get(rk.id);
          if (!base) {
            modifiedRacks.push({
              id: rk.id,
              name: rk.name,
              branchName: b.name,
              roomName: rm.name,
              areaName,
              changeType: 'ADDED',
              details: `Nuevo rack añadido en (${Math.round(rk.x)}, ${Math.round(rk.y)})`
            });
            // Also extract new cell items for newly added rack
            extractCellDiffs(rk, b.name, rm.name, areaName, [], rk.cells || []);
          } else {
            const baseRk = base.rack;
            const posChanged = Math.round(baseRk.x) !== Math.round(rk.x) || 
                               Math.round(baseRk.y) !== Math.round(rk.y) || 
                               (baseRk.rotation || 0) !== (rk.rotation || 0);
            if (posChanged) {
              modifiedRacks.push({
                id: rk.id,
                name: rk.name,
                branchName: b.name,
                roomName: rm.name,
                areaName,
                changeType: 'MOVED',
                details: `Posición movida de (${Math.round(baseRk.x)}, ${Math.round(baseRk.y)}) a (${Math.round(rk.x)}, ${Math.round(rk.y)})`
              });
            } else if (baseRk.rows !== rk.rows || baseRk.cols !== rk.cols || baseRk.width !== rk.width || baseRk.height !== rk.height || baseRk.color !== rk.color) {
              modifiedRacks.push({
                id: rk.id,
                name: rk.name,
                branchName: b.name,
                roomName: rm.name,
                areaName,
                changeType: 'PROPERTIES',
                details: `Propiedades o dimensiones alteradas (${rk.rows}x${rk.cols})`
              });
            } else {
              const cellComp = compareRackCells(baseRk.cells || [], rk.cells || []);
              if (!cellComp.areEqual) {
                modifiedRacks.push({
                  id: rk.id,
                  name: rk.name,
                  branchName: b.name,
                  roomName: rm.name,
                  areaName,
                  changeType: cellComp.changeType,
                  details: cellComp.details
                });
              }
            }
            // Always extract granular cell item diffs for existing rack
            extractCellDiffs(rk, b.name, rm.name, areaName, baseRk.cells || [], rk.cells || []);
          }
        };

        for (const rk of (rm.racks || [])) {
          checkRack(rk);
        }
        for (const ar of (rm.areas || [])) {
          for (const rk of (ar.racks || [])) {
            checkRack(rk, ar.name);
          }
        }
      }
    }

    baseRacksMap.forEach((base, id) => {
      if (!currentRackIds.has(id)) {
        modifiedRacks.push({
          id,
          name: base.rack.name,
          branchName: base.branchName,
          roomName: base.roomName,
          areaName: base.areaName,
          changeType: 'PROPERTIES',
          details: 'Rack eliminado del plano local'
        });
      }
    });

    const offlineTransactions = getPendingOfflineQueue();
    const offlineTxCount = offlineTransactions.length;
    const isIdenticalToBaseline = modifiedRacks.length === 0 && offlineTxCount === 0 && pendingCellDiffs.length === 0;

    return {
      hasPendingLocalChanges: state.hasPendingLocalChanges,
      syncStatus: state.syncStatus,
      isCloudLoading: state.isCloudLoading,
      lastSyncError: state.lastSyncError,
      lastLoadedUpdatedAt,
      modifiedRacks,
      pendingCellDiffs,
      offlineTxCount,
      offlineTransactions,
      isIdenticalToBaseline,
      totalArticlesCount: state.articles.length,
      totalRacksCount,
      totalCellsCount,
      totalBranchesCount: state.branches.length
    };
  },
  setViewMode: (viewMode: import('../types').ViewMode) => set({ viewMode }),
  openedArticle360Id: null,
  openedArticle360Tab: null,
  openArticle360: (openedArticle360Id: string, openedArticle360Tab?: 'SUMMARY' | 'CAD' | 'ENGINEERING' | 'REQUISITIONS' | 'MOVEMENTS' | 'PHYSICAL_COUNT') => 
    set({ openedArticle360Id, openedArticle360Tab: openedArticle360Tab || 'SUMMARY' }),
  closeArticle360: () => set({ openedArticle360Id: null, openedArticle360Tab: null }),
  targetNavCADLocation: null,
  setTargetNavCADLocation: (targetNavCADLocation) => set({ targetNavCADLocation }),
  setCurrentUserRole: (role) => set({ currentUserRole: role }),
  setUserBranchScope: (branchId) => set({ userBranchScope: branchId }),
  setIsEditMode: (isEditMode) => set({ isEditMode }),
  setSearchQuery: (searchQuery) => set({ searchQuery }),
  setBranches: (branches) => set((state) => ({ ...recordSnapshotState(state), branches, hasPendingLocalChanges: true })),
  setActiveBranch: (activeBranchId) => set({ activeBranchId }),
  setActiveRoom: (activeRoomId) => set({ activeRoomId }),
  setActiveRack: (activeRackId) => set({
    activeRackId,
    ...(activeRackId === null ? { targetInspectionCell: null } : {})
  }),
  setActiveLevel: (activeLevel) => set({ activeLevel }),
  setSelectedShapeId: (selectedShapeId) => set({ selectedShapeId, selectedShapeIds: selectedShapeId ? [selectedShapeId] : [] }),
  setSelectedShapeIds: (ids) => set({ selectedShapeIds: ids, selectedShapeId: ids.length > 0 ? ids[ids.length - 1] : null }),
  toggleShapeSelection: (id) => set((state) => {
    if (state.selectedShapeIds.includes(id)) {
      const newIds = state.selectedShapeIds.filter(x => x !== id);
      return { selectedShapeIds: newIds, selectedShapeId: newIds.length > 0 ? newIds[newIds.length - 1] : null };
    } else {
      const newIds = [...state.selectedShapeIds, id];
      return { selectedShapeIds: newIds, selectedShapeId: id };
    }
  }),
  duplicateRack: (rackId) => set((state) => {
    const historyUpdate = recordSnapshotState(state);
    const newBranches = [...state.branches];
    for (const b of newBranches) {
      for (const r of b.rooms) {
        // Try to find in areas
        for (const a of r.areas) {
          const rackIdx = a.racks.findIndex(rk => rk.id === rackId);
          if (rackIdx !== -1) {
            const original = a.racks[rackIdx];
            let newName = `${original.name} (Copia)`;
            const match = original.name.match(/^(.*?)(\d+)$/);
            if (match) {
               newName = `${match[1]}${parseInt(match[2]) + 1}`;
            }
            const newRack = {
              ...original,
              id: `rack-${Date.now()}`,
              name: newName,
              x: original.x + 20,
              y: original.y + 20,
              cells: [] // Empty inventory!
            };
            a.racks.push(newRack);
            scheduleAutoSave();
            broadcastRackMutation({ type: 'ADD', rackId: newRack.id, branchId: b.id, roomId: r.id, areaId: a.id, rack: newRack });
            return { ...historyUpdate, branches: newBranches, selectedShapeId: newRack.id, selectedShapeIds: [newRack.id], hasPendingLocalChanges: true };
          }
        }
        // Try to find in room
        const rackIdx = r.racks.findIndex(rk => rk.id === rackId);
        if (rackIdx !== -1) {
            const original = r.racks[rackIdx];
            let newName = `${original.name} (Copia)`;
            const match = original.name.match(/^(.*?)(\d+)$/);
            if (match) {
               newName = `${match[1]}${parseInt(match[2]) + 1}`;
            }
            const newRack = {
              ...original,
              id: `rack-${Date.now()}`,
              name: newName,
              x: original.x + 20,
              y: original.y + 20,
              cells: [] // Empty inventory!
            };
            r.racks.push(newRack);
            scheduleAutoSave();
            broadcastRackMutation({ type: 'ADD', rackId: newRack.id, branchId: b.id, roomId: r.id, rack: newRack });
            return { ...historyUpdate, branches: newBranches, selectedShapeId: newRack.id, selectedShapeIds: [newRack.id], hasPendingLocalChanges: true };
        }
      }
    }
    return state;
  }),
  updateCellItemQuantity: (rackId, cellRow, cellCol, articleId, delta) => set((state) => {
    const historyUpdate = recordSnapshotState(state);
    const newBranches = [...state.branches];
    for (const b of newBranches) {
      for (const r of b.rooms) {
        let rack = r.racks.find(rk => rk.id === rackId);
        if (!rack) {
          for (const a of r.areas) {
            rack = a.racks.find(rk => rk.id === rackId);
            if (rack) break;
          }
        }
        if (rack && rack.cells) {
          const cell = rack.cells.find(c => c.row === cellRow && c.col === cellCol);
          if (cell) {
            const cellId = cell.id || `${rackId}-${cellRow}-${cellCol}`;
            cell.id = cellId;

            if (!cell.items) {
              cell.items = cell.articleId ? [{ id: `${Date.now()}`, articleId: cell.articleId, quantity: cell.quantity !== undefined ? cell.quantity : 0 }] : [];
            }
            const item = cell.items.find((i: any) => i.articleId === articleId);
            if (item) {
              item.quantity = Math.max(0, (item.quantity ?? 0) + delta);
              item.registeredAt = new Date().toISOString();
            }
            if (cell.items.length > 0) {
              cell.articleId = cell.items[0].articleId;
              cell.quantity = cell.items[0].quantity;
              cell.registeredAt = cell.items[0].registeredAt;
            } else {
              cell.articleId = null;
              cell.quantity = 0;
              cell.registeredAt = undefined;
            }

            const cleanArtId = articleId.trim().toUpperCase();
            broadcastInventoryDelta(cellId, cleanArtId, cell.quantity, delta);
            broadcastCellMutation(rackId, cellRow, cellCol, cell.items || [], cell.articleId, cell.quantity);
            
            // Actualizar baselineState en memoria para prevenir discrepancias en futuros merges
            if (baselineState && baselineState.branches) {
              for (const bb of baselineState.branches) {
                for (const rr of bb.rooms) {
                  const checkRk = (rk: Rack) => {
                    if (rk.id === rackId && rk.cells) {
                      const idx = rk.cells.findIndex(c => c.row === cellRow && c.col === cellCol);
                      if (idx !== -1) {
                        rk.cells[idx] = JSON.parse(JSON.stringify(cell));
                      }
                    }
                  };
                  (rr.racks || []).forEach(checkRk);
                  (rr.areas || []).forEach(a => (a.racks || []).forEach(checkRk));
                }
              }
            }

            // Notificar a PostgreSQL atómicamente con SELECT FOR UPDATE
            if (supabase) {
              supabase.rpc('adjust_inventory_atomic', {
                p_cell_id: cellId,
                p_article_id: articleId,
                p_delta: delta,
                p_transaction_type: delta > 0 ? 'SCAN_IN' : 'SCAN_OUT',
                p_reference: rackId,
                p_notes: 'Ajuste directo desde vista de celda'
              }).then(({ error }) => {
                if (error) console.warn('⚡ [Postgres RPC Error]:', error.message);
              });
            }
          }
          return { ...historyUpdate, branches: newBranches, hasPendingLocalChanges: true };
        }
      }
    }
    return state;
  }),
  removeCellItem: (rackId, cellRow, cellCol, articleId) => set((state) => {
    const historyUpdate = recordSnapshotState(state);
    const newBranches = [...state.branches];
    for (const b of newBranches) {
      for (const r of b.rooms) {
        let rack = r.racks.find(rk => rk.id === rackId);
        if (!rack) {
          for (const a of r.areas) {
            rack = a.racks.find(rk => rk.id === rackId);
            if (rack) break;
          }
        }
        if (rack && rack.cells) {
          const cell = rack.cells.find(c => c.row === cellRow && c.col === cellCol);
          if (cell) {
            const cellId = cell.id || `${rackId}-${cellRow}-${cellCol}`;
            cell.id = cellId;
            const existingItem = cell.items?.find((i: any) => i.articleId === articleId);
            const qtyToRemove = existingItem ? -(existingItem.quantity || 0) : -(cell.quantity || 0);

            if (cell.items) {
              cell.items = cell.items.filter((i: any) => i.articleId !== articleId);
            }
            if (cell.items && cell.items.length > 0) {
              cell.articleId = cell.items[0].articleId;
              cell.quantity = cell.items[0].quantity;
            } else {
              cell.articleId = null;
              cell.quantity = 0;
              cell.items = [];
            }

            const cleanArtId = articleId.trim().toUpperCase();
            broadcastInventoryDelta(cellId, cleanArtId, 0, qtyToRemove);
            broadcastCellMutation(rackId, cellRow, cellCol, cell.items || [], cell.articleId, cell.quantity);
            
            // Actualizar baselineState en memoria
            if (baselineState && baselineState.branches) {
              for (const bb of baselineState.branches) {
                for (const rr of bb.rooms) {
                  const checkRk = (rk: Rack) => {
                    if (rk.id === rackId && rk.cells) {
                      const idx = rk.cells.findIndex(c => c.row === cellRow && c.col === cellCol);
                      if (idx !== -1) {
                        rk.cells[idx] = JSON.parse(JSON.stringify(cell));
                      }
                    }
                  };
                  (rr.racks || []).forEach(checkRk);
                  (rr.areas || []).forEach(a => (a.racks || []).forEach(checkRk));
                }
              }
            }

            if (supabase && qtyToRemove !== 0) {
              supabase.rpc('adjust_inventory_atomic', {
                p_cell_id: cellId,
                p_article_id: articleId,
                p_delta: qtyToRemove,
                p_transaction_type: 'AUDIT_ADJUST',
                p_reference: rackId,
                p_notes: 'Eliminación de artículo de celda'
              }).then(({ error }) => {
                if (error) console.warn('⚡ [Postgres RPC Error]:', error.message);
              });
            }
          }
          return { ...historyUpdate, branches: newBranches, hasPendingLocalChanges: true };
        }
      }
    }
    return state;
  }),
  moveShapesByDelta: (ids, dx, dy) => set((state) => {
    const historyUpdate = recordSnapshotState(state);
    const newBranches = [...state.branches];
    for (const b of newBranches) {
      for (const r of b.rooms) {
        if (ids.includes(r.id)) {
          r.x = (r.x || 0) + dx;
          r.y = (r.y || 0) + dy;
        }
        for (const a of r.areas) {
          if (ids.includes(a.id)) {
            a.x += dx;
            a.y += dy;
          }
          for (const rack of a.racks) {
            if (ids.includes(rack.id)) {
              rack.x += dx;
              rack.y += dy;
            }
          }
        }
        for (const rack of r.racks) {
          if (ids.includes(rack.id)) {
            rack.x += dx;
            rack.y += dy;
          }
        }
      }
    }
    scheduleAutoSave();
    return { ...historyUpdate, branches: newBranches, hasPendingLocalChanges: true };
  }),
  setArticles: (articles) => set({ articles }),
  applyImportedTheoreticalStock: async (importedArticles: Article[]) => {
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

        let totalEx = 0;
        let hasMultiBranch = false;
        for (const b of ['CELAYA', 'LEON', 'QRO', 'NOVOPARK', 'BODEGA LEON', 'BODEGA QRO']) {
          if (mergedStock[b] !== undefined) {
            hasMultiBranch = true;
            totalEx += Number(mergedStock[b]) || 0;
          }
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

    // 2. Incorporar artículos nuevos
    for (const imp of importedArticles) {
      const key = imp.id.trim().toUpperCase();
      if (!currentMap.has(key)) {
        newCount++;
        finalArticles.push(imp);
      }
    }

    // 3. Aplicar al store sin alterar racks ni celdas físicas
    set({ articles: finalArticles });

    // 4. Guardar snapshot en PostgreSQL
    await useStore.getState().saveToCloud();

    // 5. Sincronizar en segundo plano con la tabla relacional articles
    try {
      const { syncUpsertArticlesBatch } = await import('../utils/offlineQueue');
      syncUpsertArticlesBatch(importedArticles).catch(err => {
        console.warn('⚡ [applyImportedTheoreticalStock] Error sincronizando articles en PostgreSQL:', err);
      });
    } catch { /* ignore */ }

    return { updatedCount, newCount, totalCount: finalArticles.length };
  },
  updateArticleStock: (articleId, newTotalStock, branchName) => set((state) => {
    const cleanId = articleId.trim().toUpperCase();
    const updatedArticles = state.articles.map(art => {
      if (art.id.toUpperCase() === cleanId) {
        const newStock = { ...(art.stock || {}) };
        if (branchName) {
          const bKey = branchName.toUpperCase();
          newStock[bKey] = newTotalStock;
        }
        newStock['EXISTENCIA'] = newTotalStock;
        return {
          ...art,
          stock: newStock,
          lastRevision: new Date().toISOString().slice(0, 10)
        };
      }
      return art;
    });

    scheduleAutoSave();
    return {
      articles: updatedArticles,
      hasPendingLocalChanges: true
    };
  }),
  autoAssignDemo: () => set((state) => {
    // Randomly assign articles to empty cells across all racks to demonstrate the heat map
    if (state.articles.length === 0) return state;
    
    const newBranches = JSON.parse(JSON.stringify(state.branches)) as Branch[];
    const articlesCopy = [...state.articles];
    
    // Some logic to spread status
    let articleIndex = 0;
    
    for (const b of newBranches) {
      for (const r of b.rooms) {
        // Collect all racks in room
        const allRacks = [...r.racks, ...r.areas.flatMap(a => a.racks)];
        for (const rack of allRacks) {
          // ensure cells array is populated
          if (!rack.cells || rack.cells.length === 0) {
            rack.cells = [];
            for(let row=0; row<rack.rows; row++){
              for(let col=0; col<rack.cols; col++){
                rack.cells.push({ id: `${rack.id}-${row}-${col}`, row, col, articleId: null, quantity: 0 });
              }
            }
          }
          
          // assign 2-3 random articles to this rack to populate it
          for (let i = 0; i < 3; i++) {
             if (articleIndex >= articlesCopy.length) articleIndex = 0; // loop
             const art = articlesCopy[articleIndex++];
             // find empty cell
             const emptyCell = rack.cells.find(c => !c.articleId);
             if (emptyCell) {
                emptyCell.articleId = art.id;
                emptyCell.quantity = 10;
                // Add variety to status for demo purposes
                if (i % 3 === 0) art.status = 'DAMAGED';
                else if (i % 2 === 0) art.status = 'SLOW';
                else art.status = 'ACTIVE';
             }
          }
        }
      }
    }
    scheduleAutoSave();
    return { branches: newBranches, articles: articlesCopy };
  }),
  addRoom: (branchId, level = 0) => set((state) => {
    const newBranches = [...state.branches];
    const branch = newBranches.find(b => b.id === branchId);
    if (branch) {
      const newRoom: Room = {
        id: `r-${Date.now()}`,
        name: `Habitación ${branch.rooms.length + 1}`,
        x: 50, y: 50, width: 800, height: 600,
        level,
        areas: [], racks: []
      };
      branch.rooms.push(newRoom);
      scheduleAutoSave();
      return { branches: newBranches, activeRoomId: newRoom.id };
    }
    return state;
  }),
  addRack: (branchId, roomId) => set((state) => {
    const historyUpdate = recordSnapshotState(state);
    const newBranches = [...state.branches];
    const room = newBranches.find(b => b.id === branchId)?.rooms.find(r => r.id === roomId);
    if (room) {
      const newRack: Rack = {
        id: `rack-${Date.now()}`,
        name: `RACK-${room.racks.length + 1}`,
        x: 100, y: 100, rotation: 0,
        width: 200, depth: 60, height: 200,
        rows: 4, cols: 5, cells: []
      };
      room.racks.push(newRack);
      scheduleAutoSave();
      broadcastRackMutation({ type: 'ADD', rackId: newRack.id, branchId, roomId, rack: newRack });
      if (supabase) {
        Promise.resolve(
          supabase.rpc('create_rack_atomic', {
            p_rack_id: newRack.id,
            p_room_id: roomId,
            p_name: newRack.name,
            p_x: newRack.x,
            p_y: newRack.y,
            p_rotation: newRack.rotation,
            p_width: newRack.width,
            p_depth: newRack.depth,
            p_height: newRack.height,
            p_rows: newRack.rows,
            p_cols: newRack.cols
          })
        )
          .then(({ data, error }) => {
            if (error) console.warn('⚡ [addRack] Advertencia create_rack_atomic:', error.message);
            else if (data && !data.success) console.warn('⚡ [addRack] Advertencia:', data.error);
          })
          .catch((err: any) => console.warn('⚡ [addRack] Excepción create_rack_atomic:', err));
      }
      return { ...historyUpdate, branches: newBranches, selectedShapeId: newRack.id, hasPendingLocalChanges: true };
    }
    return state;
  }),
  updateRackProperties: (rackId, updates) => set((state) => {
    const historyUpdate = recordSnapshotState(state);
    const newBranches = [...state.branches];
    for (const b of newBranches) {
      for (const r of b.rooms) {
        let rack = r.racks.find(rack => rack.id === rackId);
        if (!rack) {
          for (const a of r.areas) {
            rack = a.racks.find(rack => rack.id === rackId);
            if (rack) break;
          }
        }
        if (rack) {
          Object.assign(rack, updates);
          broadcastRackMutation({ type: 'PROPERTIES', rackId, updates });
          if (supabase) {
            Promise.resolve(
              supabase.rpc('update_rack_properties_atomic', {
                p_rack_id: rackId,
                p_name: updates.name !== undefined ? updates.name : null,
                p_color: updates.color !== undefined ? updates.color : null,
                p_is_locked: updates.isLocked !== undefined ? updates.isLocked : null,
                p_notes: 'notes' in updates ? (updates.notes ?? '') : null,
                p_width: updates.width !== undefined ? updates.width : null,
                p_depth: updates.depth !== undefined ? updates.depth : null,
                p_height: updates.height !== undefined ? updates.height : null,
                p_rows: updates.rows !== undefined ? updates.rows : null,
                p_cols: updates.cols !== undefined ? updates.cols : null
              })
            )
              .then(({ error }) => {
                if (error) console.warn('⚡ [updateRackProperties] Advertencia atomic update:', error.message);
              })
              .catch((err: any) => console.warn('⚡ [updateRackProperties] Advertencia atomic update:', err));
          }
          scheduleAutoSave();
          if ('notes' in updates && (updates.notes === undefined || updates.notes === '')) {
            delete rack.notes;
          }
          return { ...historyUpdate, branches: newBranches, hasPendingLocalChanges: true };
        }
      }
    }
    return state;
  }),
  updateRackPosition: (branchId, roomId, areaId, rackId, x, y, rotation) => set((state) => {
    const newBranches = [...state.branches];
    const branch = newBranches.find(b => b.id === branchId);
    if (!branch) return state;
    const room = branch.rooms.find(r => r.id === roomId);
    if (!room) return state;
    
    let rack;
    if (areaId) {
      const area = room.areas.find(a => a.id === areaId);
      if (area) rack = area.racks.find(r => r.id === rackId);
    } else {
      rack = room.racks.find(r => r.id === rackId);
    }
    
    if (rack) {
      rack.x = x;
      rack.y = y;
      rack.rotation = rotation;
      broadcastRackMutation({ type: 'MOVE', rackId, branchId, roomId, areaId, x, y, rotation });
      if (supabase) {
        Promise.resolve(
          supabase.rpc('update_rack_position_atomic', {
            p_rack_id: rackId,
            p_x: x,
            p_y: y,
            p_rotation: rotation
          })
        ).catch((err: any) => console.warn('⚡ [updateRackPosition] Advertencia atomic update:', err));
      }
      scheduleAutoSave();
    }
    
    return { branches: newBranches };
  }),
  assignArticleToCell: (rackId, row, col, articleId, quantity) => set((state) => {
    const newBranches = [...state.branches];
    for (const b of newBranches) {
      for (const r of b.rooms) {
        let rack = r.racks.find(rack => rack.id === rackId);
        if (!rack) {
          for (const a of r.areas) {
            rack = a.racks.find(rack => rack.id === rackId);
            if (rack) break;
          }
        }
        if (rack) {
          if (!rack.cells) rack.cells = [];
          let cell = rack.cells.find(c => c.row === row && c.col === col);
          if (!cell) {
            cell = { id: `${rack.id}-${row}-${col}`, row, col, articleId: null, quantity: 0, items: [] };
            rack.cells.push(cell);
          }
          cell.articleId = articleId;
          cell.quantity = quantity;
          if (!cell.items) cell.items = [];
          if (articleId) {
            const nowIso = new Date().toISOString();
            cell.items = [{ id: `${Date.now()}`, articleId, quantity, registeredAt: nowIso }];
            cell.registeredAt = nowIso;
          } else {
            cell.items = [];
            cell.registeredAt = undefined;
          }
          scheduleAutoSave();
          broadcastCellMutation(rackId, row, col, cell.items, articleId, quantity);
          if (articleId) {
            broadcastInventoryDelta(cell.id, articleId.trim().toUpperCase(), quantity);
          }
          return { branches: newBranches, hasPendingLocalChanges: true, syncStatus: 'idle' };
        }
      }
    }
    return state;
  }),
  updateCellItems: (rackId: string, row: number, col: number, items: any[], cellExtras?: any) => set((state) => {
    const historyUpdate = recordSnapshotState(state);
    const newBranches = [...state.branches];
    for (const b of newBranches) {
      for (const r of b.rooms) {
        let rack = r.racks.find(rack => rack.id === rackId);
        if (!rack) {
          for (const a of r.areas) {
            rack = a.racks.find(rack => rack.id === rackId);
            if (rack) break;
          }
        }
        if (rack) {
          if (!rack.cells) rack.cells = [];
          let cell = rack.cells.find(c => c.row === row && c.col === col);
          if (!cell) {
            cell = { id: `${rack.id}-${row}-${col}`, row, col, articleId: null, quantity: 0, items: [] };
            rack.cells.push(cell);
          }
          cell.items = items;
          if (cellExtras) {
            if (cellExtras.subdivisions !== undefined) cell.subdivisions = cellExtras.subdivisions;
            if (cellExtras.splitType !== undefined) cell.splitType = cellExtras.splitType;
            if (cellExtras.disabled !== undefined) cell.disabled = cellExtras.disabled;
            if (cellExtras.colSpan !== undefined) cell.colSpan = cellExtras.colSpan;
            if (cellExtras.rowSpan !== undefined) cell.rowSpan = cellExtras.rowSpan;
            if (cellExtras.layoutTree !== undefined) cell.layoutTree = cellExtras.layoutTree;
          }
          // Sync backward compat
          if (items.length > 0) {
             cell.articleId = items[0].articleId;
             cell.quantity = items[0].quantity;
             cell.registeredAt = items[0].registeredAt;
          } else {
             cell.articleId = null;
             cell.quantity = 0;
             cell.registeredAt = undefined;
          }

          // Transmitir mutación granular a otros clientes (evita recarga total)
          broadcastCellMutation(
            rackId, 
            row, 
            col, 
            items, 
            cell.articleId, 
            cell.quantity,
            cell.subdivisions,
            cell.splitType,
            cell.disabled,
            cell.colSpan,
            cell.rowSpan,
            cell.layoutTree
          );

          if (items && items.length > 0) {
            items.forEach((it: any) => {
              if (it.articleId) broadcastInventoryDelta(cell.id, it.articleId.trim().toUpperCase(), it.quantity || 0, undefined, it.boxName, it.boxId);
            });
          }

          // Guardar de forma atómica en PostgreSQL directo a las tablas cells y cell_inventory
          if (supabase) {
            Promise.resolve(
              supabase.rpc('save_cell_boxes_atomic', {
                p_rack_id: rackId,
                p_row: row,
                p_col: col,
                p_items: items,
                p_subdivisions: cell.subdivisions ?? 1,
                p_split_type: cell.splitType ?? 'none',
                p_disabled: cell.disabled ?? false,
                p_col_span: cell.colSpan ?? 1,
                p_row_span: cell.rowSpan ?? 1
              })
            )
              .then(({ data, error }) => {
                if (error) console.warn('⚡ [updateCellItems] Advertencia save_cell_boxes_atomic:', error.message);
                else if (data && !data.success) console.warn('⚡ [updateCellItems] Advertencia:', data.error);
              })
              .catch((err: any) => console.warn('⚡ [updateCellItems] Excepción save_cell_boxes_atomic:', err));
          }

          // Programar guardado automático a la nube (layout_state) para que no se pierdan cambios
          scheduleAutoSave(1500);

          return { ...historyUpdate, branches: newBranches, hasPendingLocalChanges: true, syncStatus: 'idle' };
        }
      }
    }
    return state;
  }),
  addBranch: (name) => set((state) => {
    const id = `b-${Date.now()}`;
    scheduleAutoSave();
    return {
      branches: [...state.branches, { id, name, width: 2000, height: 1500, rooms: [] }],
      activeBranchId: id
    };
  }),
  addArea: (branchId, roomId) => set((state) => {
    const newBranches = [...state.branches];
    const branch = newBranches.find(b => b.id === branchId);
    if (!branch) return state;
    const room = branch.rooms.find(r => r.id === roomId);
    if (!room) return state;
    room.areas.push({
      id: `a-${Date.now()}`,
      name: 'Nueva Zona',
      x: 100, y: 100, width: 200, height: 200, color: 'rgba(0, 0, 255, 0.2)',
      racks: []
    });
    scheduleAutoSave();
    return { branches: newBranches };
  }),
  updateBranchProperties: (branchId, updates) => set((state) => {
    const newBranches = [...state.branches];
    const branch = newBranches.find(b => b.id === branchId);
    if (branch) {
      Object.assign(branch, updates);
      scheduleAutoSave();
    }
    return { branches: newBranches };
  }),
  updateRoomProperties: (roomId, updates) => set((state) => {
    const newBranches = [...state.branches];
    for (const b of newBranches) {
      const room = b.rooms.find(r => r.id === roomId);
      if (room) { 
        if (updates.x !== undefined || updates.y !== undefined) {
          const dx = (updates.x ?? room.x) - room.x;
          const dy = (updates.y ?? room.y) - room.y;
          room.areas.forEach(a => { a.x -= dx; a.y -= dy; });
          room.racks.forEach(rak => { rak.x -= dx; rak.y -= dy; });
        }
        Object.assign(room, updates); 
        scheduleAutoSave();
        break; 
      }
    }
    return { branches: newBranches };
  }),
  updateAreaProperties: (areaId, updates) => set((state) => {
    const newBranches = [...state.branches];
    for (const b of newBranches) {
      for (const r of b.rooms) {
        const area = r.areas.find(a => a.id === areaId);
        if (area) { 
          if (updates.x !== undefined || updates.y !== undefined) {
            const dx = (updates.x ?? area.x) - area.x;
            const dy = (updates.y ?? area.y) - area.y;
            area.racks.forEach(rak => { rak.x -= dx; rak.y -= dy; });
          }
          Object.assign(area, updates); 
          scheduleAutoSave();
          return { branches: newBranches }; 
        }
      }
    }
    return state;
  }),
  updateAreaPosition: (branchId, roomId, areaId, x, y) => set((state) => {
    const newBranches = [...state.branches];
    const area = newBranches.find(b => b.id === branchId)?.rooms.find(r => r.id === roomId)?.areas.find(a => a.id === areaId);
    if (area) { 
      const dx = x - area.x;
      const dy = y - area.y;
      area.x = x; 
      area.y = y; 
      area.racks.forEach(rak => { rak.x -= dx; rak.y -= dy; });
      scheduleAutoSave();
    }
    return { branches: newBranches };
  }),
  updateRoomPosition: (branchId, roomId, x, y) => set((state) => {
    const newBranches = [...state.branches];
    const room = newBranches.find(b => b.id === branchId)?.rooms.find(r => r.id === roomId);
    if (room) { 
      const dx = x - room.x;
      const dy = y - room.y;
      room.x = x; 
      room.y = y; 
      room.areas.forEach(a => { a.x -= dx; a.y -= dy; });
      room.racks.forEach(rak => { rak.x -= dx; rak.y -= dy; });
      scheduleAutoSave();
    }
    return { branches: newBranches };
  }),
  deleteRack: (rackId) => set((state) => {
    const historyUpdate = recordSnapshotState(state);
    scheduleAutoSave();
    broadcastRackMutation({ type: 'DELETE', rackId });
    if (supabase) {
      Promise.resolve(
        supabase.rpc('delete_rack_atomic', {
          p_rack_id: rackId,
          p_force: true
        })
      )
        .then(({ data, error }) => {
          if (error) console.warn('⚡ [deleteRack] Advertencia delete_rack_atomic:', error.message);
          else if (data && !data.success) console.warn('⚡ [deleteRack] Advertencia:', data.error);
        })
        .catch((err: any) => console.warn('⚡ [deleteRack] Excepción delete_rack_atomic:', err));
    }
    const newBranches = [...state.branches];
    for (const b of newBranches) {
      for (const r of b.rooms) {
        const rackIndex = r.racks.findIndex(rak => rak.id === rackId);
        if (rackIndex !== -1) { 
          r.racks.splice(rackIndex, 1); 
          return { 
            ...historyUpdate,
            branches: newBranches, 
            selectedShapeId: state.selectedShapeId === rackId ? null : state.selectedShapeId,
            activeRackId: state.activeRackId === rackId ? null : state.activeRackId,
            hasPendingLocalChanges: true
          }; 
        }
        for (const a of r.areas) {
          const areaRackIndex = a.racks.findIndex(rak => rak.id === rackId);
          if (areaRackIndex !== -1) { 
            a.racks.splice(areaRackIndex, 1); 
            return { 
              ...historyUpdate,
              branches: newBranches, 
              selectedShapeId: state.selectedShapeId === rackId ? null : state.selectedShapeId,
              activeRackId: state.activeRackId === rackId ? null : state.activeRackId,
              hasPendingLocalChanges: true
            }; 
          }
        }
      }
    }
    return state;
  }),
  deleteArea: (areaId) => set((state) => {
    const newBranches = [...state.branches];
    for (const b of newBranches) {
      for (const r of b.rooms) {
        const areaIndex = r.areas.findIndex(a => a.id === areaId);
        if (areaIndex !== -1) { 
          r.areas.splice(areaIndex, 1); 
          scheduleAutoSave();
          return { branches: newBranches, selectedShapeId: state.selectedShapeId === areaId ? null : state.selectedShapeId }; 
        }
      }
    }
    return state;
  }),
  deleteRoom: (roomId) => set((state) => {
    const newBranches = [...state.branches];
    for (const b of newBranches) {
      const roomIndex = b.rooms.findIndex(r => r.id === roomId);
      if (roomIndex !== -1) { 
        b.rooms.splice(roomIndex, 1); 
        scheduleAutoSave();
        return { 
          branches: newBranches, 
          selectedShapeId: state.selectedShapeId === roomId ? null : state.selectedShapeId,
          activeRoomId: state.activeRoomId === roomId ? (b.rooms.length > 0 ? b.rooms[0].id : null) : state.activeRoomId
        }; 
      }
    }
    return state;
  }),
  syncStatus: 'idle',
  isCloudLoading: false,
  lastSyncError: null,
  hasPendingLocalChanges: false,
  applyRemoteUpdate: (remoteBranches: Branch[], remoteArticles?: Article[]) => {
    const state = useStore.getState();
    const currentArticles = state.articles;
    let finalArticles = currentArticles;

    if (remoteArticles && remoteArticles.length > 0) {
      if (currentArticles.length === 0) {
        finalArticles = remoteArticles;
      } else {
        // Smart merge: Never drop catalog items! Update stock/status for matching articles.
        const artMap = new Map(currentArticles.map(a => [a.id.trim().toUpperCase(), a]));
        for (const rem of remoteArticles) {
          const key = rem.id.trim().toUpperCase();
          const existing = artMap.get(key);
          if (existing) {
            artMap.set(key, {
              ...existing,
              ...rem,
              description: existing.description && existing.description !== '-' ? existing.description : rem.description,
              stock: (rem.stock && Object.keys(rem.stock).length > 0) ? { ...existing.stock, ...rem.stock } : existing.stock,
              status: rem.status || existing.status,
            });
          } else {
            artMap.set(key, rem);
          }
        }
        finalArticles = Array.from(artMap.values());
      }
    }

    const sanitizedRemote = sanitizeBranches(remoteBranches);

    if (state.hasPendingLocalChanges || state.syncStatus === 'saving') {
      console.log('⚡ [Realtime] Integrando cambios remotos recibidos vía WebSocket...');
      const baseline = baselineState || { branches: [], articles: [] };
      const mergedBranches = sanitizeBranches(threeWayMerge(baseline.branches, sanitizedRemote, state.branches));
      set({ branches: mergedBranches, articles: finalArticles });
    } else {
      console.log('⚡ [Realtime] Aplicando estado remoto actualizado vía WebSocket.');
      baselineState = JSON.parse(JSON.stringify({ 
        branches: sanitizedRemote, 
        articles: finalArticles 
      }));
      set({ 
        branches: sanitizedRemote, 
        articles: finalArticles 
      });
    }
  },
  applyCellInventoryDelta: (cellId: string, articleId: string, quantity: number, boxName?: string, boxId?: string) => {
    const cleanArtId = (articleId || '').trim().toUpperCase();
    const cleanCellId = (cellId || '').trim().toUpperCase();

    set((state) => {
      let found = false;
      let lastUpdatedCell: any = null;
      const newBranches = state.branches.map(b => ({
        ...b,
        rooms: b.rooms.map(r => {
          const updateRack = (rk: Rack) => {
            if (!rk.cells || rk.cells.length === 0) return rk;
            let rackChanged = false;
            const newCells = rk.cells.map(c => {
              const curCellId = (c.id || '').trim().toUpperCase();
              const canonicalId = `${rk.id}-${c.row}-${c.col}`.trim().toUpperCase();
              const curCoordId = `${rk.id}-r${c.row}-c${c.col}`.trim().toUpperCase();
              const curBarcode = ((c as any).barcode_location || '').trim().toUpperCase();
              const matches = curCellId === cleanCellId || canonicalId === cleanCellId || curCoordId === cleanCellId || curBarcode === cleanCellId;
              if (!matches) return c;
              let items = c.items ? [...c.items] : (c.articleId ? [{ id: `${Date.now()}`, articleId: c.articleId, quantity: c.quantity !== undefined ? c.quantity : 0 }] : []);
              const targetBoxName = boxName !== undefined ? (boxName || undefined) : undefined;
              const targetBoxId = boxId !== undefined ? (boxId || undefined) : undefined;
              const itemIdx = items.findIndex(it => {
                const matchArt = (it.articleId || '').trim().toUpperCase() === cleanArtId;
                if (!matchArt) return false;
                if (targetBoxName !== undefined) {
                  return (it.boxName || undefined) === targetBoxName;
                }
                return true;
              });
              const nowIso = new Date().toISOString();
              const boxProps = boxName !== undefined ? { boxName: boxName || undefined, boxId: boxId || undefined } : {};
              const validQuantity = Math.max(0, quantity);
              if (itemIdx !== -1) {
                const existing = items[itemIdx];
                const finalBoxName = targetBoxName !== undefined ? targetBoxName : existing.boxName;
                const finalBoxId = targetBoxId !== undefined ? targetBoxId : existing.boxId;
                if (existing.quantity === validQuantity && existing.boxName === finalBoxName && existing.boxId === finalBoxId) {
                  return c;
                }
                rackChanged = true;
                found = true;
                items[itemIdx] = { ...items[itemIdx], quantity: validQuantity, registeredAt: nowIso, ...boxProps };
              } else {
                if (validQuantity === 0) {
                  return c;
                }
                rackChanged = true;
                found = true;
                items.push({ id: `${Date.now()}`, articleId: cleanArtId, quantity: validQuantity, registeredAt: nowIso, ...boxProps });
              }
              const firstItem = items[0];
              const updatedCell = {
                ...c,
                id: `${rk.id}-${c.row}-${c.col}`,
                items,
                articleId: firstItem ? firstItem.articleId : null,
                quantity: firstItem ? firstItem.quantity : 0,
                registeredAt: firstItem ? firstItem.registeredAt : undefined,
              };
              lastUpdatedCell = updatedCell;
              return updatedCell;
            });
            return rackChanged ? { ...rk, cells: newCells } : rk;
          };

          return {
            ...r,
            racks: r.racks.map(updateRack),
            areas: r.areas.map(a => ({
              ...a,
              racks: a.racks.map(updateRack)
            }))
          };
        })
      }));

      if (!found) return state;

      // Actualizar también baselineState para evitar que tres-way merge posterior revierta los cambios
      if (lastUpdatedCell && baselineState && baselineState.branches) {
        for (const bb of baselineState.branches) {
          for (const rr of bb.rooms) {
            const checkRk = (rk: Rack) => {
              if (rk.cells) {
                const idx = rk.cells.findIndex(c => {
                  const curCellId = (c.id || '').trim().toUpperCase();
                  const curBarcode = ((c as any).barcode_location || '').trim().toUpperCase();
                  return curCellId === cleanCellId || curBarcode === cleanCellId;
                });
                if (idx !== -1) {
                  rk.cells[idx] = JSON.parse(JSON.stringify(lastUpdatedCell));
                }
              }
            };
            (rr.racks || []).forEach(checkRk);
            (rr.areas || []).forEach(a => (a.racks || []).forEach(checkRk));
          }
        }
      }

      return { branches: newBranches };
    });
  },
  applyCellMutation: (
    rackId: string, 
    row: number, 
    col: number, 
    items: any[], 
    articleId: string | null, 
    quantity: number,
    subdivisions?: number,
    splitType?: string,
    disabled?: boolean,
    colSpan?: number,
    rowSpan?: number,
    layoutTree?: any
  ) => {
    set((state) => {
      let found = false;
      let lastUpdatedCell: any = null;
      const newBranches = state.branches.map(b => ({
        ...b,
        rooms: b.rooms.map(r => {
          const updateRack = (rk: Rack) => {
            if (rk.id !== rackId) return rk;
            found = true;
            const cells = rk.cells ? [...rk.cells] : [];
            let cellIndex = cells.findIndex(c => c.row === row && c.col === col);
            const prevCell = cellIndex !== -1 ? cells[cellIndex] : null;
            const updatedCell: any = {
              ...(prevCell || { id: `${rackId}-${row}-${col}`, row, col }),
              items: items || [],
              articleId: articleId ?? (items && items[0] ? items[0].articleId : null),
              quantity: typeof quantity === 'number' ? quantity : (items && items[0] ? items[0].quantity : 0),
              subdivisions: subdivisions !== undefined ? subdivisions : (prevCell?.subdivisions ?? 1),
              splitType: splitType !== undefined ? splitType : (prevCell?.splitType ?? 'none'),
              disabled: disabled !== undefined ? disabled : (prevCell?.disabled ?? false),
              colSpan: colSpan !== undefined ? colSpan : (prevCell?.colSpan ?? 1),
              rowSpan: rowSpan !== undefined ? rowSpan : (prevCell?.rowSpan ?? 1),
              layoutTree: layoutTree !== undefined ? layoutTree : prevCell?.layoutTree
            };
            lastUpdatedCell = updatedCell;
            if (cellIndex !== -1) {
              cells[cellIndex] = updatedCell;
            } else {
              cells.push(updatedCell);
            }
            return { ...rk, cells };
          };

          return {
            ...r,
            racks: r.racks.map(updateRack),
            areas: r.areas.map(a => ({
              ...a,
              racks: a.racks.map(updateRack)
            }))
          };
        })
      }));

      if (!found) return state;

      // Actualizar también baselineState para evitar que tres-way merge posterior revierta los cambios
      if (lastUpdatedCell && baselineState && baselineState.branches) {
        for (const bb of baselineState.branches) {
          for (const rr of bb.rooms) {
            const checkRk = (rk: Rack) => {
              if (rk.id === rackId && rk.cells) {
                const idx = rk.cells.findIndex(c => c.row === row && c.col === col);
                if (idx !== -1) {
                  rk.cells[idx] = JSON.parse(JSON.stringify(lastUpdatedCell));
                } else {
                  rk.cells.push(JSON.parse(JSON.stringify(lastUpdatedCell)));
                }
              }
            };
            (rr.racks || []).forEach(checkRk);
            (rr.areas || []).forEach(a => (a.racks || []).forEach(checkRk));
          }
        }
      }

      return { branches: newBranches };
    });
  },
  applyRackMutation: (payload: any) => {
    set((state) => {
      const { type, rackId } = payload;
      const newBranches = [...state.branches];

      if (type === 'MOVE') {
        const { x, y, rotation } = payload;
        for (const b of newBranches) {
          for (const r of b.rooms) {
            let rk = r.racks.find(r => r.id === rackId);
            if (!rk) {
              for (const a of r.areas) {
                rk = a.racks.find(r => r.id === rackId);
                if (rk) break;
              }
            }
            if (rk) {
              if (typeof x === 'number') rk.x = x;
              if (typeof y === 'number') rk.y = y;
              if (typeof rotation === 'number') rk.rotation = rotation;
              return { branches: newBranches };
            }
          }
        }
      } else if (type === 'PROPERTIES') {
        const { updates } = payload;
        for (const b of newBranches) {
          for (const r of b.rooms) {
            let rk = r.racks.find(r => r.id === rackId);
            if (!rk) {
              for (const a of r.areas) {
                rk = a.racks.find(r => r.id === rackId);
                if (rk) break;
              }
            }
            if (rk && updates) {
              Object.assign(rk, updates);
              return { branches: newBranches };
            }
          }
        }
      } else if (type === 'DELETE') {
        for (const b of newBranches) {
          for (const r of b.rooms) {
            const idx1 = r.racks.findIndex(rk => rk.id === rackId);
            if (idx1 !== -1) {
              r.racks.splice(idx1, 1);
              return { branches: newBranches };
            }
            for (const a of r.areas) {
              const idx2 = a.racks.findIndex(rk => rk.id === rackId);
              if (idx2 !== -1) {
                a.racks.splice(idx2, 1);
                return { branches: newBranches };
              }
            }
          }
        }
      } else if (type === 'ADD') {
        const { branchId, roomId, areaId, rack } = payload;
        const b = newBranches.find(b => b.id === branchId);
        const r = b?.rooms.find(rm => rm.id === roomId);
        if (r && rack) {
          if (areaId) {
            const a = r.areas.find(ar => ar.id === areaId);
            if (a && !a.racks.some(rk => rk.id === rack.id)) {
              a.racks.push(rack);
              return { branches: newBranches };
            }
          } else if (!r.racks.some(rk => rk.id === rack.id)) {
            r.racks.push(rack);
            return { branches: newBranches };
          }
        }
      }
      return state;
    });
  },
  adjustCellStockAtomic: async (cellId: string, articleId: string, delta: number, type = 'AUDIT_ADJUST', notes = 'Ajuste de inventario') => {
    // Función auxiliar para obtener stock actual de la celda de forma optimista
    const getCurrentCellStock = (): number => {
      const branches = useStore.getState().branches;
      const cleanArtId = articleId.trim().toUpperCase();
      for (const b of branches) {
        for (const r of b.rooms) {
          const scanRacks = [...r.racks, ...r.areas.flatMap(a => a.racks)];
          for (const rk of scanRacks) {
            const c = rk.cells?.find(cl => cl.id === cellId);
            if (c) {
              if (c.items && c.items.length > 0) {
                const it = c.items.find(i => i.articleId.trim().toUpperCase() === cleanArtId);
                return it ? it.quantity : 0;
              }
              if (c.articleId && c.articleId.trim().toUpperCase() === cleanArtId) {
                return c.quantity || 0;
              }
            }
          }
        }
      }
      return 0;
    };

    // Si no hay conexión a internet o supabase no está listo, encolar en modo offline
    if (!navigator.onLine || !supabase) {
      const currentQty = getCurrentCellStock();
      const optimisticNewQty = Math.max(0, currentQty + delta);
      enqueueOfflineTransaction(cellId, articleId, delta, type, notes);
      useStore.getState().applyCellInventoryDelta(cellId, articleId, optimisticNewQty);
      broadcastInventoryDelta(cellId, articleId.trim().toUpperCase(), optimisticNewQty, delta);
      return { success: true, newQuantity: optimisticNewQty, isOffline: true };
    }

    try {
      const { data, error } = await supabase.rpc('adjust_inventory_atomic', {
        p_cell_id: cellId,
        p_article_id: articleId,
        p_delta: delta,
        p_transaction_type: type,
        p_notes: notes,
      });

      if (error) {
        // Si el fallo es por conectividad, salvaguardar en cola offline
        const isNetworkErr = error.message.includes('fetch') || error.message.includes('network') || !navigator.onLine;
        if (isNetworkErr) {
          const currentQty = getCurrentCellStock();
          const optimisticNewQty = Math.max(0, currentQty + delta);
          enqueueOfflineTransaction(cellId, articleId, delta, type, notes);
          useStore.getState().applyCellInventoryDelta(cellId, articleId, optimisticNewQty);
          broadcastInventoryDelta(cellId, articleId.trim().toUpperCase(), optimisticNewQty, delta);
          return { success: true, newQuantity: optimisticNewQty, isOffline: true };
        }
        return { success: false, error: error.message };
      }

      if (data && typeof data.new_quantity === 'number') {
        useStore.getState().applyCellInventoryDelta(cellId, articleId, data.new_quantity);
      }

      const finalNewQty = data?.new_quantity ?? Math.max(0, getCurrentCellStock() + delta);
      broadcastInventoryDelta(cellId, articleId.trim().toUpperCase(), finalNewQty, delta);

      recordLocalTransaction({
        cell_id: cellId,
        article_id: articleId,
        delta,
        balance_after: finalNewQty,
        transaction_type: type,
        notes,
      });

      return { success: true, newQuantity: data?.new_quantity };
    } catch (e: any) {
      // Excepción imprevista de red: encolar localmente
      const currentQty = getCurrentCellStock();
      const optimisticNewQty = Math.max(0, currentQty + delta);
      enqueueOfflineTransaction(cellId, articleId, delta, type, notes);
      broadcastInventoryDelta(cellId, articleId.trim().toUpperCase(), optimisticNewQty, delta);
      recordLocalTransaction({
        cell_id: cellId,
        article_id: articleId,
        delta,
        balance_after: optimisticNewQty,
        transaction_type: type,
        notes: `Offline: ${notes}`,
      });
      useStore.getState().applyCellInventoryDelta(cellId, articleId, optimisticNewQty);
      return { success: true, newQuantity: optimisticNewQty, isOffline: true };
    }
  },
  transferCellStockAtomic: async (sourceCellId: string, targetCellId: string, articleId: string, quantity: number, notes = 'Transferencia interna') => {
    const cleanArtId = articleId.trim().toUpperCase();
    if (quantity <= 0) {
      return { success: false, error: 'La cantidad a transferir debe ser mayor a 0.' };
    }

    recordLocalTransaction({
      cell_id: sourceCellId,
      article_id: cleanArtId,
      delta: -quantity,
      transaction_type: 'TRANSFER',
      notes: `Transferencia hacia ${targetCellId}: ${notes}`,
    });
    recordLocalTransaction({
      cell_id: targetCellId,
      article_id: cleanArtId,
      delta: quantity,
      transaction_type: 'TRANSFER',
      notes: `Transferencia desde ${sourceCellId}: ${notes}`,
    });

    if (!navigator.onLine || !supabase) {
      enqueueOfflineTransaction(sourceCellId, cleanArtId, -quantity, 'TRANSFER', `Transferencia hacia ${targetCellId}: ${notes}`);
      enqueueOfflineTransaction(targetCellId, cleanArtId, quantity, 'TRANSFER', `Transferencia desde ${sourceCellId}: ${notes}`);
      return { success: true };
    }

    try {
      const { data, error } = await supabase.rpc('transfer_inventory_atomic', {
        p_source_cell_id: sourceCellId,
        p_target_cell_id: targetCellId,
        p_article_id: cleanArtId,
        p_quantity: quantity,
        p_notes: notes,
      });

      if (error) {
        return { success: false, error: error.message };
      }

      if (data && data.success) {
        useStore.getState().applyCellInventoryDelta(sourceCellId, cleanArtId, data.source_new_quantity);
        useStore.getState().applyCellInventoryDelta(targetCellId, cleanArtId, data.target_new_quantity);
        broadcastInventoryDelta(sourceCellId, cleanArtId, data.source_new_quantity, -quantity);
        broadcastInventoryDelta(targetCellId, cleanArtId, data.target_new_quantity, quantity);
        return { 
          success: true, 
          sourceNewQty: data.source_new_quantity, 
          targetNewQty: data.target_new_quantity 
        };
      }

      return { success: false, error: 'No se pudo procesar la transferencia.' };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Error inesperado durante la transferencia.' };
    }
  },
  searchRemoteArticles: async (query: string, limit = 50, offset = 0, status?: string): Promise<{ items: Article[]; total: number }> => {
    if (!supabase) {
      const q = query.trim().toUpperCase();
      const all = useStore.getState().articles;
      const filtered = all.filter(a => !q || a.id.toUpperCase().includes(q) || (a.description || '').toUpperCase().includes(q));
      return { items: filtered.slice(offset, offset + limit), total: filtered.length };
    }
    try {
      const { data, error } = await supabase.rpc('search_articles', {
        p_query: query || null,
        p_limit: limit,
        p_offset: offset,
        p_status: status || null
      });
      if (!error && Array.isArray(data)) {
        const total = data.length > 0 && data[0].total_count ? Number(data[0].total_count) : (data.length > 0 ? 50 : 0);
        const items: Article[] = data.map((d: any) => ({
          id: d.id,
          description: d.description,
          provider: d.provider,
          category: d.category,
          materialType: d.material_type,
          unitCost: Number(d.unit_cost) || 0,
          status: d.status,
          stock: {}
        }));
        return { items, total };
      }
      if (error) {
        console.warn('⚡ [searchRemoteArticles] Error RPC:', error.message);
      }
    } catch (e: any) {
      console.warn('⚡ [searchRemoteArticles] Excepción:', e?.message || e);
    }
    return { items: [], total: 0 };
  },
  saveToCloud: async (): Promise<{ success: boolean; error?: string }> => {
    // Si ya hay un guardado en curso, marcar queuedSaveNeeded y retornar la promesa en vuelo.
    // Esto garantiza que nunca corran dos guardados concurrentes ni compitan por base de datos.
    if (inFlightSavePromise !== null) {
      queuedSaveNeeded = true;
      console.log('⚡ [saveToCloud] Guardado en curso detectado. Encolando guardado secuencial...');
      return inFlightSavePromise;
    }

    if (autoSaveTimeout) {
      clearTimeout(autoSaveTimeout);
      autoSaveTimeout = null;
    }

    inFlightSavePromise = (async () => {
      set({ syncStatus: 'saving', lastSyncError: null });
      try {
        const state = useStore.getState();
        if (state.currentUserRole === 'VENTAS') {
          console.log('⚡ [saveToCloud] El rol VENTAS es de solo lectura. Omitiendo guardado en base de datos.');
          set({ hasPendingLocalChanges: false, syncStatus: 'saved' });
          return { success: false, error: 'Rol VENTAS es solo lectura' };
        }
        let finalBranches = sanitizeBranches(state.branches);
        let finalArticles = state.articles;

        if (!supabase) {
          const err = 'La conexión a Supabase no está configurada.';
          set({ syncStatus: 'error', lastSyncError: err });
          return { success: false, error: err };
        }

        if (!isSupabaseCloud) {
          const token = getStoredAuthToken();
          if (!token) {
            console.warn('⚡ [saveToCloud] No hay token de autenticación activo o ha expirado.');
            logger.warn('AUTH', 'Intento de guardado en la nube con sesión expirada o sin token.');
            set({ syncStatus: 'error', lastSyncError: 'Sesión expirada' });
            return { success: false, error: 'Sesión expirada' };
          }
        }

        const retryAsync = async <T>(fn: () => Promise<T>, maxRetries = 3, delayMs = 1200): Promise<T> => {
          let lastErr: any;
          for (let i = 1; i <= maxRetries; i++) {
            try {
              return await fn();
            } catch (err: any) {
              lastErr = err;
              console.warn(`[Sync Retry] Intento ${i}/${maxRetries} falló:`, err?.message || err);
              if (i < maxRetries) {
                await new Promise(r => setTimeout(r, delayMs * i));
              }
            }
          }
          throw lastErr;
        };

        // Fetch current cloud state with retry to do a smart 3-way merge!
        let cloudState: any = null;
        try {
          const fetchRes = await retryAsync(async () => {
            const { data, error: fetchError } = await supabase!
              .from('layout_state')
              .select('state')
              .eq('id', 'default-layout')
              .single();
            if (fetchError && fetchError.code !== 'PGRST116') throw fetchError;
            return data;
          }, 2, 1000);
          cloudState = fetchRes?.state || null;
        } catch (fErr: any) {
          console.warn('⚡ [saveToCloud] No se pudo descargar el estado previo para merge, continuando:', fErr?.message);
        }

        // LEER ESTADO FRESCO del store para capturar cualquier edición ocurrida mientras se descargaba cloudState
        const freshState = useStore.getState();

        if (cloudState) {
          const baseline = baselineState || { branches: [], articles: [] };
          finalBranches = sanitizeBranches(threeWayMerge(baseline.branches, cloudState.branches || [], freshState.branches));
          
          // Smart catalog preservation: Never let threeWayMerge prune master catalog!
          const cloudArticles: any[] = Array.isArray(cloudState.articles) ? cloudState.articles : [];
          const cloudMap = new Map<string, any>(cloudArticles.map((ca: any) => [String(ca.id).trim().toUpperCase(), ca]));
          const baseMap = new Map<string, Article>(freshState.articles.map(a => [a.id.trim().toUpperCase(), a]));
          
          cloudMap.forEach((ca: any, id: string) => {
            const ex = baseMap.get(id);
            if (ex) {
              baseMap.set(id, {
                ...ca,
                ...ex,
                description: (ex.description && ex.description !== '-' && ex.description !== ex.id) 
                  ? ex.description 
                  : (ca.description || ex.description),
                stock: (ex.stock && Object.keys(ex.stock).length > 0) 
                  ? { ...(ca.stock || {}), ...ex.stock } 
                  : (ca.stock || ex.stock || {}),
                status: ex.status || ca.status || 'ACTIVE',
              });
            } else {
              baseMap.set(id, ca as Article);
            }
          });
          finalArticles = Array.from(baseMap.values());
        } else {
          finalBranches = sanitizeBranches(freshState.branches);
          finalArticles = freshState.articles;
        }

        // Collect article IDs that are placed in any rack (safely check rooms, racks, areas)
        const placedArticleIds = new Set<string>();
        for (const b of (finalBranches || [])) {
          for (const r of (b.rooms || [])) {
            const scanRacks = [...(r.racks || []), ...((r.areas || []).flatMap(a => a.racks || []))];
            for (const rk of scanRacks) {
              for (const c of (rk.cells || [])) {
                if (c.articleId) placedArticleIds.add(c.articleId.trim().toUpperCase());
                for (const it of (c.items || [])) {
                  if (it.articleId) placedArticleIds.add(it.articleId.trim().toUpperCase());
                }
              }
            }
          }
        }

        // Ultra-lightweight payload: In layout_state, ONLY sync placed articles in racks or locally custom articles.
        const articlesToSync = finalArticles
          .filter(a => {
            const upperId = a.id.trim().toUpperCase();
            const isPlaced = placedArticleIds.has(upperId);
            return isPlaced;
          })
          .map(a => ({
            id: a.id,
            description: a.description,
            stock: a.stock,
            status: a.status || 'ACTIVE',
            category: a.category,
            materialType: a.materialType,
            provider: a.provider
          }));

        finalBranches = sanitizeBranches(finalBranches);

        const payload = {
          branches: finalBranches,
          articles: articlesToSync,
          approvedMultiLocations: freshState.approvedMultiLocations || {},
          updated_at: new Date().toISOString()
        };

        // Upsert with retries (protects against Supabase cold starts / momentary mobile network drops)
        await retryAsync(async () => {
          const { error } = await supabase!
            .from('layout_state')
            .upsert({ id: 'default-layout', state: payload, updated_at: payload.updated_at });
          if (error) throw error;
        }, 3, 1500);

        // Sincronizar estructura relacional normalizada y cajas en PostgreSQL
        try {
          if (freshState.currentUserRole === 'ADMIN') {
            const { data: syncData, error: syncError } = await supabase.rpc('sync_cad_layout_atomic', {
              p_branches: finalBranches
            });
            if (syncError) {
              console.warn('⚡ [saveToCloud] Advertencia sync_cad_layout_atomic:', syncError.message);
            } else if (syncData && syncData.success) {
              console.log(`⚡ [saveToCloud] Estructura CAD sincronizada en Postgres: ${syncData.racks_processed} racks, ${syncData.cells_processed} celdas.`);
            }
          }
          // Sincronizar cajas y articulos relacionales en cell_inventory
          await supabase.rpc('sync_layout_state_to_relational', { p_state: payload });
        } catch (syncEx) {
          console.warn('⚡ [saveToCloud] Error sincronizando estructura CAD relacional:', syncEx);
        }
        
        // Update baseline after successful save
        baselineState = JSON.parse(JSON.stringify({ branches: finalBranches, articles: finalArticles }));
        lastLoadedUpdatedAt = payload.updated_at;
        lastSavedTimestamp = Date.now();
        
        // Broadcast immediately over WebSockets to all other connected clients!
        try {
          broadcastCloudSyncNotify();
          broadcastLayoutUpdate(finalBranches, articlesToSync);
        } catch (wsErr) {
          console.warn('⚡ [WebSocket] Broadcast error:', wsErr);
        }

        // Si mientras este guardado corría el usuario hizo más cambios locales (queuedSaveNeeded),
        // PRESERVAR esos cambios locales en el store y NO sobreescribirlos con finalBranches.
        const userEditedWhileSaving = queuedSaveNeeded;
        const stateToKeep = useStore.getState();

        set({ 
          syncStatus: userEditedWhileSaving ? 'idle' : 'saved', 
          hasPendingLocalChanges: userEditedWhileSaving, 
          lastSyncError: null,
          branches: userEditedWhileSaving ? stateToKeep.branches : finalBranches, 
          articles: userEditedWhileSaving ? stateToKeep.articles : finalArticles 
        });

        return { success: true };
      } catch (e: any) {
        const errMsg = e?.message || e?.error_description || (typeof e === 'string' ? e : 'Error al conectar con la base de datos');
        const isAuthError = errMsg.includes('permission denied') || 
                            errMsg.includes('JWT') || 
                            errMsg.includes('token') || 
                            e?.code === '42501' || 
                            e?.status === 401 || 
                            e?.status === 403;

        console.error('⚡ [saveToCloud] Fallo definitivo al guardar:', errMsg, e);
        if (isAuthError) {
          logger.warn('AUTH', `Sesión expirada o sin permisos al guardar: ${errMsg}`);
        } else {
          logger.error('INVENTORY_SYNC', `Fallo definitivo al guardar en base de datos: ${errMsg}`, { syncStatus: 'error' }, e instanceof Error ? e : undefined);
        }
        set({ syncStatus: 'error', lastSyncError: errMsg });
        return { success: false, error: errMsg };
      }
    })().finally(() => {
      inFlightSavePromise = null;
      if (queuedSaveNeeded) {
        queuedSaveNeeded = false;
        console.log('⚡ [saveToCloud] Ejecutando guardado encolado para persistir cambios acumulados...');
        useStore.getState().saveToCloud().catch(err => {
          console.warn('⚡ [saveToCloud] Error en guardado encolado:', err);
        });
      }
    });

    return inFlightSavePromise;
  },
  loadFromCloud: async (options?: { force?: boolean }): Promise<{ success: boolean; error?: string }> => {
    // PROTECT LOCAL CHANGES: Never overwrite if user has pending unsaved local edits or saved very recently unless forced
    const current = useStore.getState();
    const isVentas = current.currentUserRole === 'VENTAS';
    const isForced = Boolean(options?.force || isVentas);

    // Si es VENTAS, limpiar cualquier bandera residual que pudiera haber quedado en localStorage
    if (isVentas && current.hasPendingLocalChanges) {
      set({ hasPendingLocalChanges: false });
    }

    const timeSinceLastSave = Date.now() - lastSavedTimestamp;
    if (!isForced && (current.hasPendingLocalChanges || current.syncStatus === 'saving' || timeSinceLastSave < 3000)) {
      console.log('⚡ [loadFromCloud] Protegiendo cambios locales recientes/pendientes, omitiendo sobreescritura.');
      return { success: false, error: 'Hay cambios locales pendientes' };
    }

    set({ isCloudLoading: true });
    try {
      if (!supabase) {
        return { success: false, error: 'Supabase no inicializado' };
      }

      if (!isSupabaseCloud) {
        const token = getStoredAuthToken();
        if (!token) {
          console.warn('⚡ [loadFromCloud] No hay token de autenticación activo o ha expirado. Omitiendo consulta protegida.');
          return { success: false, error: 'Sesión expirada o no autenticada' };
        }
      }

      const retryAsync = async <T>(fn: () => Promise<T>, maxRetries = 2, delayMs = 1000): Promise<T> => {
        let lastErr: any;
        for (let i = 1; i <= maxRetries; i++) {
          try {
            return await fn();
          } catch (err: any) {
            lastErr = err;
            if (i < maxRetries) {
              await new Promise(r => setTimeout(r, delayMs * i));
            }
          }
        }
        throw lastErr;
      };

      let loadedBranches: Branch[] = [];
      let loadedArticles: Article[] = [];
      const discoveredArticlesMap = new Map<string, Article>();
      let loadedFromLayoutState = false;

      // 1. Cargar desde layout_state (fuente de verdad unificada para layout CAD, subdivisiones y cajas)
      try {
        const { data: lsData, error: lsError } = await retryAsync(async () => {
          return await supabase!
            .from('layout_state')
            .select('state')
            .eq('id', 'default-layout')
            .single();
        }, 2, 1000);

        if (!lsError && lsData?.state) {
          const remoteUpdatedAt = lsData.state.updated_at;
          const currentStore = useStore.getState();
          if (!isForced && !currentStore.hasPendingLocalChanges && remoteUpdatedAt && remoteUpdatedAt === lastLoadedUpdatedAt && currentStore.branches.length > 0) {
            return { success: true };
          }
          lastLoadedUpdatedAt = remoteUpdatedAt || null;
          if (Array.isArray(lsData.state.branches) && lsData.state.branches.length > 0) {
            loadedBranches = sanitizeBranches(lsData.state.branches);
            loadedFromLayoutState = true;
          }
          loadedArticles = Array.isArray(lsData.state.articles) ? lsData.state.articles : [];
          if (lsData.state.approvedMultiLocations) {
            set({ approvedMultiLocations: lsData.state.approvedMultiLocations });
          }
        }
      } catch (lsErr) {
        console.warn('⚡ [loadFromCloud] Advertencia al leer layout_state:', lsErr);
      }

      // 2. Si layout_state no tenía branches (ej. instalación limpia), cargar desde tablas relacionales
      if (!loadedFromLayoutState && !isSupabaseCloud) {
        try {
          const { data: relBranches, error: relError } = await supabase
            .from('branches')
            .select(`
              id, name, width, height,
              rooms (
                id, name, level, x, y, width, height, color, is_locked,
                areas (
                  id, name, x, y, width, height, color, is_locked,
                  racks (
                    id, name, x, y, rotation, width, depth, height, rows, cols, color, is_locked, notes,
                    cells (
                      id, row, col, barcode_location, notes,
                      cell_inventory (
                        id, article_id, quantity, notes, box_name, box_id, updated_at,
                        articles ( id, description, category, unit_cost, status )
                      )
                    )
                  )
                ),
                racks (
                  id, name, x, y, rotation, width, depth, height, rows, cols, color, is_locked, notes,
                  cells (
                    id, row, col, barcode_location, notes,
                    cell_inventory (
                      id, article_id, quantity, notes, box_name, box_id, updated_at,
                      articles ( id, description, category, unit_cost, status )
                    )
                  )
                )
              )
            `);

          if (!relError && Array.isArray(relBranches) && relBranches.length > 0) {
            console.log('⚡ [loadFromCloud] Cargando datos iniciales desde tablas relacionales Postgres.');
            
            const mapCell = (c: any): any => {
              const inv = c.cell_inventory || [];
              const items = inv.map((it: any) => {
                if (it.articles && it.articles.id) {
                  discoveredArticlesMap.set(it.articles.id.trim().toUpperCase(), {
                    id: it.articles.id,
                    description: it.articles.description || it.articles.id,
                    category: it.articles.category || '',
                    unitCost: Number(it.articles.unit_cost) || 0,
                    status: it.articles.status || 'ACTIVE',
                    stock: {}
                  });
                }
                return {
                  id: it.id,
                  articleId: it.article_id,
                  quantity: Number(it.quantity) || 0,
                  notes: it.notes,
                  boxName: it.box_name || undefined,
                  boxId: it.box_id || undefined,
                  registeredAt: it.updated_at
                };
              });
              const firstItem = items[0];
              return {
                id: c.id,
                row: c.row,
                col: c.col,
                barcode_location: c.barcode_location,
                notes: c.notes,
                items,
                articleId: firstItem ? firstItem.articleId : null,
                quantity: firstItem ? firstItem.quantity : 0
              };
            };

            const mapRack = (rk: any): Rack => ({
              id: rk.id,
              name: rk.name,
              x: Number(rk.x) || 0,
              y: Number(rk.y) || 0,
              rotation: Number(rk.rotation) || 0,
              width: Number(rk.width) || 200,
              depth: Number(rk.depth) || 60,
              height: Number(rk.height) || 250,
              rows: Number(rk.rows) || 4,
              cols: Number(rk.cols) || 5,
              color: rk.color,
              isLocked: rk.is_locked,
              notes: rk.notes,
              cells: (rk.cells || []).map(mapCell)
            });

            loadedBranches = relBranches.map((b: any) => ({
              id: b.id,
              name: b.name,
              width: Number(b.width) || 2000,
              height: Number(b.height) || 1500,
              rooms: (b.rooms || []).map((r: any) => {
                const areaRackIds = new Set<string>();
                const areas = (r.areas || []).map((a: any) => {
                  const areaRacks = (a.racks || []).map(mapRack);
                  areaRacks.forEach((rk: Rack) => areaRackIds.add(rk.id));
                  return {
                    id: a.id,
                    name: a.name,
                    x: Number(a.x) || 0,
                    y: Number(a.y) || 0,
                    width: Number(a.width) || 400,
                    height: Number(a.height) || 300,
                    color: a.color || 'rgba(255, 255, 0, 0.2)',
                    isLocked: a.is_locked,
                    racks: areaRacks
                  };
                });

                const roomRacks = (r.racks || [])
                  .filter((rk: any) => !areaRackIds.has(rk.id))
                  .map(mapRack);

                return {
                  id: r.id,
                  name: r.name,
                  level: Number(r.level) || 0,
                  x: Number(r.x) || 0,
                  y: Number(r.y) || 0,
                  width: Number(r.width) || 1000,
                  height: Number(r.height) || 800,
                  color: r.color,
                  isLocked: r.is_locked,
                  areas,
                  racks: roomRacks
                };
              })
            }));
            loadedBranches = sanitizeBranches(loadedBranches);
          }
        } catch (relEx) {
          console.warn('⚡ [loadFromCloud] Error al cargar tablas relacionales:', relEx);
        }
      }

      // 3. Sincronizar existencias relacionales y descripciones frescas desde PostgreSQL
      if (!isSupabaseCloud && loadedBranches.length > 0) {
        try {
          const { data: placedData } = await supabase!.rpc('get_placed_articles');
          if (Array.isArray(placedData) && placedData.length > 0) {
            for (const pa of placedData) {
              if (pa && pa.id) {
                const cleanId = pa.id.trim().toUpperCase();
                discoveredArticlesMap.set(cleanId, {
                  id: pa.id,
                  description: pa.description || pa.id,
                  category: pa.category || '',
                  unitCost: Number(pa.unitCost) || 0,
                  status: pa.status || 'ACTIVE',
                  stock: pa.stock || {}
                });
              }
            }
          }
          if (discoveredArticlesMap.size > 0) {
            const combined = [...loadedArticles];
            discoveredArticlesMap.forEach((art, id) => {
              const existingIdx = combined.findIndex(a => a.id.trim().toUpperCase() === id);
              if (existingIdx >= 0) {
                combined[existingIdx] = {
                  ...combined[existingIdx],
                  ...art,
                  description: art.description && art.description !== '-' ? art.description : combined[existingIdx].description
                };
              } else {
                combined.push(art);
              }
            });
            loadedArticles = combined;
          }
        } catch (placedErr) {
          console.warn('⚡ [loadFromCloud] Error en get_placed_articles:', placedErr);
        }
      }

      // 4. Superponer celdas e inventario fresco relacional desde PostgreSQL (únicamente como fallback si no provino de layout_state)
      if (supabase && loadedBranches.length > 0 && !loadedFromLayoutState) {
        try {
          const { data: cellsData, error: cellsError } = await supabase.rpc('get_warehouse_cells');
          if (!cellsError && Array.isArray(cellsData) && cellsData.length > 0) {
            const cellsByRack = new Map<string, Map<string, any>>();
            for (const c of cellsData) {
              if (!cellsByRack.has(c.rackId)) {
                cellsByRack.set(c.rackId, new Map());
              }
              cellsByRack.get(c.rackId)!.set(`${c.row}-${c.col}`, c);
            }

            for (const b of loadedBranches) {
              for (const r of b.rooms) {
                const updateRkCells = (rk: Rack) => {
                  const rackCellsMap = cellsByRack.get(rk.id);
                  if (!rackCellsMap) return;
                  if (!rk.cells) rk.cells = [];
                  for (let rIdx = 0; rIdx < rk.rows; rIdx++) {
                    for (let cIdx = 0; cIdx < rk.cols; cIdx++) {
                      const liveCell = rackCellsMap.get(`${rIdx}-${cIdx}`);
                      if (liveCell) {
                        let cell = rk.cells.find(c => c.row === rIdx && c.col === cIdx);
                        if (!cell) {
                          cell = { id: liveCell.id, row: rIdx, col: cIdx, articleId: null, quantity: 0, items: [] };
                          rk.cells.push(cell);
                        } else {
                          cell.id = liveCell.id || `${rk.id}-${rIdx}-${cIdx}`;
                        }
                        cell.subdivisions = liveCell.subdivisions ?? cell.subdivisions ?? 1;
                        cell.splitType = liveCell.splitType ?? cell.splitType ?? 'none';
                        cell.disabled = liveCell.disabled ?? cell.disabled ?? false;
                        cell.colSpan = liveCell.colSpan ?? cell.colSpan ?? 1;
                        cell.rowSpan = liveCell.rowSpan ?? cell.rowSpan ?? 1;
                        if (Array.isArray(liveCell.items)) {
                          cell.items = liveCell.items;
                          if (liveCell.items.length > 0) {
                            cell.articleId = liveCell.items[0].articleId;
                            cell.quantity = liveCell.items[0].quantity;
                            cell.registeredAt = liveCell.items[0].registeredAt;
                          } else {
                            cell.articleId = null;
                            cell.quantity = 0;
                          }
                        }
                      }
                    }
                  }
                };
                (r.racks || []).forEach(updateRkCells);
                (r.areas || []).forEach(a => (a.racks || []).forEach(updateRkCells));
              }
            }
            console.log(`⚡ [loadFromCloud] Superpuestas ${cellsData.length} celdas relacionales con subdivisiones e inventario fresco.`);
          }
        } catch (overlayErr) {
          console.warn('⚡ [loadFromCloud] Advertencia get_warehouse_cells overlay:', overlayErr);
        }
      }

      if (loadedBranches.length > 0 || loadedArticles.length > 0) {
        let currentArticles = useStore.getState().articles;

        // Combinar artículos existentes en memoria con artículos descubiertos de Postgres
        const mergedArticlesMap = new Map<string, Article>();
        for (const art of currentArticles) {
          if (art && art.id) mergedArticlesMap.set(art.id.trim().toUpperCase(), art);
        }
        for (const art of loadedArticles) {
          if (art && art.id) {
            const cleanId = art.id.trim().toUpperCase();
            const existing = mergedArticlesMap.get(cleanId);
            if (existing) {
              mergedArticlesMap.set(cleanId, {
                ...existing,
                ...art,
                description: (art.description && art.description !== '-' && art.description !== art.id)
                  ? art.description
                  : (existing.description && existing.description !== '-' && existing.description !== existing.id ? existing.description : art.description),
                stock: { ...(existing.stock || {}), ...(art.stock || {}) },
                status: art.status || existing.status || 'ACTIVE'
              });
            } else {
              mergedArticlesMap.set(cleanId, art);
            }
          }
        }

        const finalArticles = Array.from(mergedArticlesMap.values());
        
        const currentBranches = useStore.getState().branches;

        let finalBranchesToSet = sanitizeBranches(loadedBranches);

        // PROTECT LOCAL CHANGES: Fusión inteligente anti-pérdida de datos.
        // Solo fusionar si NO es forzado, NO es VENTAS, existe baseline en memoria y hay cambios locales pendientes activos.
        // Un navegador recién abierto o un usuario de ventas NUNCA debe sobreescribir la nube con datos desactualizados de localStorage.
        const shouldMerge = !isForced && !isVentas && Boolean(baselineState?.branches) && Boolean(useStore.getState().hasPendingLocalChanges);

        if (shouldMerge && currentBranches && currentBranches.length > 0) {
          const baseline = baselineState!.branches;
          // Merge local modifications against loaded branches
          const merged = sanitizeBranches(threeWayMerge(baseline, loadedBranches, currentBranches));
          
          const hasLocalDifference = JSON.stringify(merged) !== JSON.stringify(loadedBranches);
          if (hasLocalDifference) {
            console.log('⚡ [loadFromCloud] Detectadas modificaciones locales no guardadas en la nube. Protegiendo datos y programando guardado automático.');
            finalBranchesToSet = merged;
            // Schedule auto-save so these local changes are committed to cloud
            scheduleAutoSave(2000);
          }
        }

        baselineState = JSON.parse(JSON.stringify({ branches: finalBranchesToSet, articles: finalArticles }));
        
        set({ 
          branches: finalBranchesToSet,
          articles: finalArticles,
          hasPendingLocalChanges: isVentas ? false : Boolean(JSON.stringify(finalBranchesToSet) !== JSON.stringify(loadedBranches)),
          lastSyncError: null
        });
        return { success: true };
      }
      return { success: true };
    } catch (e: any) {
      const errMsg = e?.message || 'Error al conectar con la base de datos';
      const isAuthError = errMsg.includes('permission denied') || 
                          errMsg.includes('JWT') || 
                          errMsg.includes('token') || 
                          e?.code === '42501' || 
                          e?.status === 401 || 
                          e?.status === 403;

      console.error('[loadFromCloud] Error:', errMsg, e);
      if (isAuthError) {
        logger.warn('AUTH', `Sesión no autenticada o expirada al sincronizar: ${errMsg}`);
      } else {
        logger.error('INVENTORY_LOAD', `Error cargando layout/catálogo de la base de datos: ${errMsg}`, {}, e instanceof Error ? e : undefined);
      }
      set({ lastSyncError: errMsg });
      return { success: false, error: errMsg };
    } finally {
      set({ isCloudLoading: false });
    }
  },
  loadCatalog: async () => {
    try {
      // 1. Carga instantánea de artículos ubicados en almacén desde PostgreSQL (<50ms)
      if (supabase) {
        try {
          const { data: placed } = await supabase.rpc('get_placed_articles');
          if (Array.isArray(placed) && placed.length > 0) {
            const current = useStore.getState().articles;
            const currentMap = new Map(current.map(a => [a.id.trim().toUpperCase(), a]));
            placed.forEach((p: Article) => {
              const ex = currentMap.get(p.id.trim().toUpperCase());
              if (ex) {
                currentMap.set(p.id.trim().toUpperCase(), {
                  ...ex,
                  ...p,
                  description: (p.description && p.description !== '-' && p.description !== p.id) ? p.description : ex.description
                });
              } else {
                currentMap.set(p.id.trim().toUpperCase(), p);
              }
            });
            set({ articles: Array.from(currentMap.values()) });
          }
        } catch (placedErr) {
          console.warn('⚡ [loadCatalog] Error inicial cargando get_placed_articles:', placedErr);
        }
      }

      let res: Response | null = null;
      const bust = Date.now();
      for (const p of [`/catalog.json?v=${bust}`, `./catalog.json?v=${bust}`, `catalog.json?v=${bust}`]) {
        try {
          const r = await fetch(p, { cache: 'no-cache' });
          if (r.ok) { res = r; break; }
        } catch { /* next */ }
      }
      if (res && res.ok) {
        const data: Article[] = await res.json();
        const current = useStore.getState().articles;
        if (current.length === 0) {
          set({ articles: data });
        } else {
          const currentMap = new Map(current.map(a => [a.id.trim().toUpperCase(), a]));
          const merged = data.map(item => {
            const existing = currentMap.get(item.id.trim().toUpperCase());
            if (existing) {
              return {
                ...existing,
                ...item,
                codeStatus: existing.codeStatus || item.codeStatus,
                codeStatusDesc: existing.codeStatusDesc || item.codeStatusDesc,
                codeStatusObs: existing.codeStatusObs || item.codeStatusObs,
                warehouseType: existing.warehouseType || item.warehouseType,
                almacenCode: existing.almacenCode || item.almacenCode,
                dpto: existing.dpto || item.dpto,
                stock: (existing.stock && Object.keys(existing.stock).length > 0) ? { ...item.stock, ...existing.stock } : item.stock,
                status: existing.status || item.status,
                description: (existing.description && existing.description !== '-' && existing.description !== existing.id) ? existing.description : item.description,
                cost: item.cost ?? existing.cost,
                unitCost: item.unitCost ?? existing.unitCost,
                satCode: item.satCode || existing.satCode,
                cartaPorte: item.cartaPorte || existing.cartaPorte,
                prices: item.prices || existing.prices,
                unit: item.unit || existing.unit,
                providerSku: item.providerSku || existing.providerSku,
                currencySale: item.currencySale || existing.currencySale,
                currencyCost: item.currencyCost || existing.currencyCost,
              };
            }
            return item;
          });
          const dataIds = new Set(data.map(d => d.id.trim().toUpperCase()));
          for (const curr of current) {
            if (!dataIds.has(curr.id.trim().toUpperCase())) {
              merged.push(curr);
            }
          }
          set({ articles: merged });
        }
      }

      // Also load default bundled layout if branches is just the empty mock
      const currentBranches = useStore.getState().branches;
      const isDefaultMock = currentBranches.length <= 1 && 
        (!currentBranches[0] || (currentBranches[0].id === 'b-1' && currentBranches[0].rooms?.[0]?.name === 'Nave Principal'));
      
      if (isDefaultMock) {
        let layoutRes: Response | null = null;
        for (const lp of ['/defaultLayout.json', './defaultLayout.json', 'defaultLayout.json']) {
          try {
            const lr = await fetch(lp);
            if (lr.ok) { layoutRes = lr; break; }
          } catch { /* next */ }
        }
        if (layoutRes && layoutRes.ok) {
          const rawBranches = await layoutRes.json();
          if (Array.isArray(rawBranches) && rawBranches.length > 0) {
            const layoutBranches = sanitizeBranches(rawBranches);
            set({ 
              branches: layoutBranches,
              activeBranchId: layoutBranches[0].id,
              activeRoomId: layoutBranches[0].rooms?.[0]?.id || null
            });
          }
        }
      }
    } catch (e) {
      console.warn('No se pudo cargar el catálogo predeterminado:', e);
    }
  }
  }),
  {
    name: 'wms-cad-storage',
    storage: createJSONStorage(() => safePersistStorage),
    onRehydrateStorage: () => (state) => {
      if (state) {
        if (Array.isArray(state.branches)) {
          state.branches = sanitizeBranches(state.branches);
        }
        // Al rehidratar desde almacenamiento local, iniciar limpio sin bloqueos de sincronización
        state.hasPendingLocalChanges = false;
        state.syncStatus = 'idle';
        state.isCloudLoading = false;
      }
    },
    partialize: (state) => ({
      branches: state.branches,
      activeBranchId: state.activeBranchId,
      activeRoomId: state.activeRoomId,
      activeRackId: state.activeRackId,
      activeLevel: state.activeLevel,
      selectedShapeId: state.selectedShapeId,
      selectedShapeIds: state.selectedShapeIds,
      isEditMode: state.isEditMode,
      currentUserRole: state.currentUserRole,
      userBranchScope: state.userBranchScope,
      viewMode: state.viewMode,
      approvedMultiLocations: state.approvedMultiLocations,
    }),
  }
));
