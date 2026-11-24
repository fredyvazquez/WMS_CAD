import React, { useState, useMemo } from 'react';
import { useStore } from '../store/useStore';
import { CameraScanner } from './CameraScanner';
import { recordLocalTransaction } from '../utils/offlineQueue';
import * as XLSX from 'xlsx';
import { 
  ClipboardCheck, Search, CheckCircle2, AlertTriangle, 
  Plus, Minus, RefreshCw, FileSpreadsheet, 
  Camera, Check, MapPin, 
  Tag, ArrowRight, X, ArrowDown, ArrowUp, Printer, Clock, Calendar,
  ChevronLeft, ChevronRight, Shuffle, Layers, Save, Boxes,
  Package, Factory, Loader2
} from 'lucide-react';
import { printLocationLabels } from '../utils/barcodeGenerator';
import { ExcelMappingModal } from './ExcelMappingModal';
import { inspectExcelStructure } from '../utils/excelParser';
import { InternalMovementsReconciliationModal } from './InternalMovementsReconciliationModal';

export interface LocalCountState {
  physical: number;
  counted: boolean;
  notes: string;
  registeredAt?: string;
}

// Helper to format ISO string to local datetime-local input value "YYYY-MM-DDTHH:mm"
export const toDateTimeLocalValue = (isoString?: string): string => {
  if (!isoString) return '';
  const d = new Date(isoString);
  if (isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  const year = d.getFullYear();
  const month = pad(d.getMonth() + 1);
  const day = pad(d.getDate());
  const hours = pad(d.getHours());
  const minutes = pad(d.getMinutes());
  return `${year}-${month}-${day}T${hours}:${minutes}`;
};

// Helper to format ISO string to readable string "DD/MM/YYYY HH:mm"
export const formatDateTimeDisplay = (isoString?: string): string => {
  if (!isoString) return '';
  const d = new Date(isoString);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleString('es-MX', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
};

// Helper to get theoretical stock from system/ERP for the current branch
export const getArticleTheoreticalBranchStock = (
  art: any | undefined,
  branch: { id: string; name: string } | undefined,
  fallbackQuantity: number = 0
): number => {
  if (!art || !art.stock || typeof art.stock !== 'object' || Object.keys(art.stock).length === 0) {
    return fallbackQuantity;
  }
  const bName = (branch?.name || '').toUpperCase();
  const bId = branch?.id || '';

  // 1. Check Celaya
  if (bName.includes('CELAYA') || bId === 'b-1') {
    if (art.stock['CELAYA'] !== undefined) return Number(art.stock['CELAYA']) || 0;
    if (art.stock['BODEGA CELAYA'] !== undefined) return Number(art.stock['BODEGA CELAYA']) || 0;
  }

  // 2. Check Leon
  if (bName.includes('LEON') || bId.includes('LEON') || bId === 'b-1791470553385') {
    if (art.stock['BODEGA LEON'] !== undefined) return Number(art.stock['BODEGA LEON']) || 0;
    if (art.stock['LEON'] !== undefined) return Number(art.stock['LEON']) || 0;
  }

  // 3. Check Queretaro / Qro
  if (bName.includes('QUERETARO') || bName.includes('QRO') || bId.includes('QUERETARO') || bId === 'b-1791472560416') {
    if (art.stock['BODEGA QRO'] !== undefined) return Number(art.stock['BODEGA QRO']) || 0;
    if (art.stock['QRO'] !== undefined) return Number(art.stock['QRO']) || 0;
    if (art.stock['QUERETARO'] !== undefined) return Number(art.stock['QUERETARO']) || 0;
    if (art.stock['BODEGA QUERETARO'] !== undefined) return Number(art.stock['BODEGA QUERETARO']) || 0;
  }

  // 4. Check Novopark
  if (bName.includes('NOVOPARK')) {
    if (art.stock['NOVOPARK'] !== undefined) return Number(art.stock['NOVOPARK']) || 0;
  }

  // 5. Match by exact branch name
  if (branch?.name && art.stock[branch.name] !== undefined) {
    return Number(art.stock[branch.name]) || 0;
  }

  // 6. Global Existencia
  if (art.stock['EXISTENCIA'] !== undefined) {
    return Number(art.stock['EXISTENCIA']) || 0;
  }

  return fallbackQuantity;
};

export interface AuditLocationDetail {
  key: string;
  rackId: string;
  rackName: string;
  roomId: string;
  roomName: string;
  roomLevel?: number;
  row: number; // 0-based
  col: number; // 0-based
  cellId: string;
  barcodeLocation: string;
  itemId: string;
  cellSystemQuantity: number;
  physicalQuantity: number;
  isCounted: boolean;
  registeredAt?: string;
  notes?: string;
  isNewFinding?: boolean;
}

export interface AuditArticleGroup {
  groupKey: string;
  articleId: string;
  articleDescription: string;
  category?: string;
  provider?: string;
  warehouseType?: string;
  isNoCode: boolean;
  isNewFinding?: boolean;
  systemTheoreticalQuantity: number; // Lo teórico del sistema (ERP)
  cellSystemTotalQuantity: number;   // Suma de teórico en celdas
  totalPhysicalQuantity: number;     // Suma física de todas las ubicaciones
  difference: number;                // totalPhysicalQuantity - systemTheoreticalQuantity
  isCounted: boolean;
  registeredAt?: string;
  notes: string;
  locations: AuditLocationDetail[];
}

export interface AuditCountItem {
  key: string;
  branchId: string;
  branchName: string;
  roomId: string;
  roomName: string;
  roomLevel?: number;
  rackId: string;
  rackName: string;
  row: number; // 0-based
  col: number; // 0-based
  cellId: string;
  barcodeLocation: string;
  itemId: string;
  articleId: string;
  articleDescription: string;
  systemQuantity: number;
  physicalQuantity: number;
  isCounted: boolean;
  notes: string;
  isNoCode: boolean;
  isNewFinding?: boolean;
  registeredAt?: string;
  systemTheoreticalQuantity?: number;
  totalPhysicalSumInBranch?: number;
  locationsCount?: number;
}

export const DailyCycleCount: React.FC = () => {
  const branches = useStore(state => state.branches);
  const articles = useStore(state => state.articles);
  const userBranchScope = useStore(state => state.userBranchScope);
  const activeBranchId = useStore(state => state.activeBranchId);
  const updateCellItems = useStore(state => state.updateCellItems);
  const saveToCloud = useStore(state => state.saveToCloud);

  // Articles map for description lookup
  const articleMap = useMemo(() => {
    const map = new Map<string, any>();
    for (const a of articles) {
      if (a && a.id) {
        map.set(a.id.trim().toUpperCase(), a);
      }
    }
    return map;
  }, [articles]);

  // Selected filters
  const [selectedBranchId, setSelectedBranchId] = useState<string>(
    userBranchScope || activeBranchId || branches[0]?.id || 'b-1'
  );
  const [selectedRackId, setSelectedRackId] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'DIFFERENCE' | 'MATCH' | 'UNCOUNTED' | 'NO_CODE'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Proportional Cycle Count & Identified in Racks
  const [onlyIdentifiedInRacks, setOnlyIdentifiedInRacks] = useState<boolean>(true);
  const [viewGrouping, setViewGrouping] = useState<'ARTICLE' | 'CELL'>('ARTICLE');
  const [sampleQuota, setSampleQuota] = useState<'25' | '50' | '100' | '10%' | 'ALL'>('25');
  const [batchIndex, setBatchIndex] = useState<number>(0);
  const [randomSeed, setRandomSeed] = useState<number>(0);
  
  // Local state for counts, discrepancy notes and timestamp
  const [localCounts, setLocalCounts] = useState<Record<string, LocalCountState>>({});
  const [savedKeys, setSavedKeys] = useState<Set<string>>(new Set());
  
  // New physical findings added during count
  const [newFindings, setNewFindings] = useState<AuditCountItem[]>([]);
  
  // UI Modals
  const [showCamera, setShowCamera] = useState(false);
  const [showFindingModal, setShowFindingModal] = useState(false);
  const [findingRackId, setFindingRackId] = useState<string>('');
  const [findingRow, setFindingRow] = useState<number>(0);
  const [findingCol, setFindingCol] = useState<number>(0);
  const [findingArticleId, setFindingArticleId] = useState('');
  const [findingQuantity, setFindingQuantity] = useState(1);
  const [findingNotes, setFindingNotes] = useState('');
  const [findingIsNoCode, setFindingIsNoCode] = useState(false);

  const [showConfirmReconcile, setShowConfirmReconcile] = useState(false);
  const [isReconciling, setIsReconciling] = useState(false);
  const [successToast, setSuccessToast] = useState<string | null>(null);

  // Daily Existencias ERP & Internal Movements
  const [pendingStockFile, setPendingStockFile] = useState<File | null>(null);
  const [stockInspection, setStockInspection] = useState<any | null>(null);
  const [isImportingStock, setIsImportingStock] = useState(false);
  const [showInternalMovModal, setShowInternalMovModal] = useState(false);

  const handleDailyStockUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsImportingStock(true);
    try {
      const inspection = await inspectExcelStructure(file);
      setPendingStockFile(file);
      setStockInspection(inspection);
    } catch (err: any) {
      console.error(err);
      alert('Error al analizar archivo de existencias: ' + (err?.message || 'Archivo no compatible'));
    } finally {
      setIsImportingStock(false);
      e.target.value = '';
    }
  };

  const handleConfirmDailyStockMapping = async (importedArticles: any[]) => {
    setIsImportingStock(true);
    try {
      const result = await useStore.getState().applyImportedTheoreticalStock(importedArticles);
      setPendingStockFile(null);
      setStockInspection(null);
      setSuccessToast(`✔ ¡Existencias ERP actualizadas con éxito! Se actualizaron ${result.updatedCount.toLocaleString()} artículos y se agregaron ${result.newCount.toLocaleString()} nuevos artículos.`);
      setTimeout(() => setSuccessToast(null), 8000);
    } catch (err: any) {
      console.error(err);
      alert('Error al actualizar existencias: ' + (err?.message || err));
    } finally {
      setIsImportingStock(false);
    }
  };

  // Active branch object
  const currentBranch = useMemo(() => {
    return branches.find(b => b.id === selectedBranchId) || branches[0];
  }, [branches, selectedBranchId]);

  // Racks list in current branch
  const availableRacks = useMemo(() => {
    if (!currentBranch) return [];
    const list: { id: string; name: string; roomId: string; roomName: string; roomLevel: number; rows: number; cols: number }[] = [];
    for (const r of currentBranch.rooms) {
      for (const a of r.areas) {
        for (const rk of a.racks) {
          list.push({ id: rk.id, name: rk.name, roomId: r.id, roomName: r.name, roomLevel: r.level || 0, rows: rk.rows, cols: rk.cols });
        }
      }
      for (const rk of r.racks) {
        list.push({ id: rk.id, name: rk.name, roomId: r.id, roomName: r.name, roomLevel: r.level || 0, rows: rk.rows, cols: rk.cols });
      }
    }
    return list;
  }, [currentBranch]);

  // Build the flat list of all items currently in the branch's racks
  const systemItems = useMemo(() => {
    if (!currentBranch) return [];
    const itemsList: AuditCountItem[] = [];

    for (const r of currentBranch.rooms) {
      const allRacks = [...r.racks, ...r.areas.flatMap(a => a.racks)];
      for (const rk of allRacks) {
        if (selectedRackId !== 'ALL' && rk.id !== selectedRackId) continue;

        for (let rIdx = 0; rIdx < rk.rows; rIdx++) {
          for (let cIdx = 0; cIdx < rk.cols; cIdx++) {
            const cell = rk.cells?.find(c => c.row === rIdx && c.col === cIdx);
            const barcodeLoc = (cell as any)?.barcode_location || `LOC-${currentBranch.id}-${rk.name}-R${rIdx + 1}-C${cIdx + 1}`;
            const cellId = cell?.id || `${rk.id}-r${rIdx}-c${cIdx}`;

            if (cell && cell.items && cell.items.length > 0) {
              cell.items.forEach((item, itemIdx) => {
                const artId = (item.articleId || '').trim().toUpperCase();
                const art = articleMap.get(artId);
                const isNoCode = artId === 'SIN-CODIGO' || artId.startsWith('SIN-COD');
                const key = `${rk.id}-${rIdx}-${cIdx}-${item.id || itemIdx}`;

                const theoreticalStock = (item as any).systemQuantity !== undefined 
                  ? Number((item as any).systemQuantity) 
                  : Number(item.quantity) || 0;

                const physicalCount = localCounts[key]?.physical !== undefined 
                  ? localCounts[key].physical 
                  : (item as any).physicalQuantity !== undefined 
                  ? Number((item as any).physicalQuantity) 
                  : theoreticalStock;

                const isItemCounted = localCounts[key]?.counted !== undefined
                  ? localCounts[key].counted
                  : (savedKeys.has(key) || (item as any).physicalQuantity !== undefined || !!item.registeredAt);

                itemsList.push({
                  key,
                  branchId: currentBranch.id,
                  branchName: currentBranch.name,
                  roomId: r.id,
                  roomName: r.name,
                  roomLevel: r.level || 0,
                  rackId: rk.id,
                  rackName: rk.name,
                  row: rIdx,
                  col: cIdx,
                  cellId,
                  barcodeLocation: barcodeLoc,
                  itemId: item.id || `item-${itemIdx}`,
                  articleId: artId,
                  articleDescription: isNoCode ? (item.notes || 'Artículo físico sin código') : (art?.description || item.notes || 'Sin descripción'),
                  systemQuantity: theoreticalStock,
                  physicalQuantity: physicalCount,
                  isCounted: isItemCounted,
                  notes: localCounts[key]?.notes !== undefined ? localCounts[key].notes : (item.notes || ''),
                  isNoCode,
                  registeredAt: localCounts[key]?.registeredAt !== undefined 
                    ? localCounts[key].registeredAt 
                    : (item.registeredAt || (cell as any)?.registeredAt),
                });
              });
            } else if (cell && cell.articleId) {
              // Backward compatibility single article
              const artId = cell.articleId.trim().toUpperCase();
              const art = articleMap.get(artId);
              const isNoCode = artId === 'SIN-CODIGO' || artId.startsWith('SIN-COD');
              const key = `${rk.id}-${rIdx}-${cIdx}-single`;

              const theoreticalStock = (cell as any).systemQuantity !== undefined 
                ? Number((cell as any).systemQuantity) 
                : Number(cell.quantity) || 0;

              const physicalCount = localCounts[key]?.physical !== undefined 
                ? localCounts[key].physical 
                : (cell as any).physicalQuantity !== undefined 
                ? Number((cell as any).physicalQuantity) 
                : theoreticalStock;

              const isItemCounted = localCounts[key]?.counted !== undefined
                ? localCounts[key].counted
                : (savedKeys.has(key) || (cell as any).physicalQuantity !== undefined || !!(cell as any).registeredAt);

              itemsList.push({
                key,
                branchId: currentBranch.id,
                branchName: currentBranch.name,
                roomId: r.id,
                roomName: r.name,
                roomLevel: r.level || 0,
                rackId: rk.id,
                rackName: rk.name,
                row: rIdx,
                col: cIdx,
                cellId,
                barcodeLocation: barcodeLoc,
                itemId: 'single',
                articleId: artId,
                articleDescription: isNoCode ? (cell.notes || 'Artículo físico sin código') : (art?.description || cell.notes || 'Sin descripción'),
                systemQuantity: theoreticalStock,
                physicalQuantity: physicalCount,
                isCounted: isItemCounted,
                notes: localCounts[key]?.notes !== undefined ? localCounts[key].notes : (cell.notes || ''),
                isNoCode,
                registeredAt: localCounts[key]?.registeredAt !== undefined 
                  ? localCounts[key].registeredAt 
                  : (cell as any)?.registeredAt,
              });
            }
          }
        }
      }
    }

    const filteredList = onlyIdentifiedInRacks
      ? itemsList.filter(item => !item.isNoCode && item.systemQuantity > 0 && item.articleId !== 'SIN-CODIGO')
      : itemsList.filter(item => item.systemQuantity > 0 || item.isNoCode);

    return [...filteredList, ...newFindings];
  }, [currentBranch, selectedRackId, articleMap, localCounts, newFindings, onlyIdentifiedInRacks, savedKeys]);

  // Build grouped articles: consolidates all locations of an article in this branch,
  // sums physical quantities across distinct locations, and matches against system theoretical stock (ERP)
  const groupedItems = useMemo(() => {
    if (!currentBranch) return [];

    const groupMap = new Map<string, AuditArticleGroup>();

    systemItems.forEach(item => {
      const isNoCode = item.isNoCode || item.articleId === 'SIN-CODIGO';
      // For items without code, keep unique groupKey so different physical findings are not merged
      const groupKey = isNoCode ? `nocode-${item.key}` : item.articleId.trim().toUpperCase();

      if (!groupMap.has(groupKey)) {
        const art = articleMap.get(item.articleId.trim().toUpperCase());
        groupMap.set(groupKey, {
          groupKey,
          articleId: item.articleId,
          articleDescription: item.articleDescription,
          category: art?.category,
          provider: art?.provider,
          warehouseType: art?.warehouseType,
          isNoCode,
          isNewFinding: item.isNewFinding,
          systemTheoreticalQuantity: 0,
          cellSystemTotalQuantity: 0,
          totalPhysicalQuantity: 0,
          difference: 0,
          isCounted: true,
          registeredAt: undefined,
          notes: '',
          locations: []
        });
      }

      const group = groupMap.get(groupKey)!;
      group.cellSystemTotalQuantity += item.systemQuantity;
      group.totalPhysicalQuantity += item.physicalQuantity;

      if (!item.isCounted) {
        group.isCounted = false;
      }
      if (item.registeredAt && (!group.registeredAt || item.registeredAt > group.registeredAt)) {
        group.registeredAt = item.registeredAt;
      }
      if (item.notes && !group.notes) {
        group.notes = item.notes;
      }

      group.locations.push({
        key: item.key,
        rackId: item.rackId,
        rackName: item.rackName,
        roomId: item.roomId,
        roomName: item.roomName,
        roomLevel: item.roomLevel,
        row: item.row,
        col: item.col,
        cellId: item.cellId,
        barcodeLocation: item.barcodeLocation,
        itemId: item.itemId,
        cellSystemQuantity: item.systemQuantity,
        physicalQuantity: item.physicalQuantity,
        isCounted: item.isCounted,
        registeredAt: item.registeredAt,
        notes: item.notes,
        isNewFinding: item.isNewFinding
      });
    });

    // Finalize theoretical stock from system (ERP) and differences
    const groups: AuditArticleGroup[] = [];
    for (const group of groupMap.values()) {
      const art = articleMap.get(group.articleId.trim().toUpperCase());
      const theoreticalStock = group.isNoCode
        ? group.cellSystemTotalQuantity
        : getArticleTheoreticalBranchStock(art, currentBranch, group.cellSystemTotalQuantity);

      group.systemTheoreticalQuantity = theoreticalStock;
      group.difference = group.totalPhysicalQuantity - theoreticalStock;
      groups.push(group);
    }

    return groups;
  }, [systemItems, articleMap, currentBranch]);

  // Grouped items filtering
  const filteredGroupedItems = useMemo(() => {
    return groupedItems.filter(group => {
      const hasPendingEdit = group.locations.some(loc => !!localCounts[loc.key]);

      if (!hasPendingEdit) {
        const diff = group.difference;
        if (statusFilter === 'DIFFERENCE' && diff === 0) return false;
        if (statusFilter === 'MATCH' && diff !== 0) return false;
        if (statusFilter === 'UNCOUNTED' && group.isCounted) return false;
        if (statusFilter === 'NO_CODE' && !group.isNoCode) return false;
      }

      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const matchesCode = group.articleId.toLowerCase().includes(q);
        const matchesDesc = group.articleDescription.toLowerCase().includes(q);
        const matchesLoc = group.locations.some(l => 
          l.barcodeLocation.toLowerCase().includes(q) || 
          l.rackName.toLowerCase().includes(q) || 
          (l.notes && l.notes.toLowerCase().includes(q))
        );
        const matchesNotes = group.notes.toLowerCase().includes(q);
        if (!matchesCode && !matchesDesc && !matchesLoc && !matchesNotes) {
          return false;
        }
      }

      return true;
    });
  }, [groupedItems, statusFilter, searchQuery, localCounts]);

  const groupedPageSize = useMemo(() => {
    if (sampleQuota === '25') return 25;
    if (sampleQuota === '50') return 50;
    if (sampleQuota === '100') return 100;
    if (sampleQuota === '10%') return Math.max(10, Math.round(filteredGroupedItems.length * 0.10));
    return filteredGroupedItems.length; // 'ALL'
  }, [sampleQuota, filteredGroupedItems.length]);

  const totalGroupedBatches = useMemo(() => {
    if (groupedPageSize >= filteredGroupedItems.length || groupedPageSize <= 0) return 1;
    return Math.ceil(filteredGroupedItems.length / groupedPageSize);
  }, [filteredGroupedItems.length, groupedPageSize]);

  const activeGroupedBatch = Math.min(batchIndex, Math.max(0, totalGroupedBatches - 1));

  const sortedFilteredGroupedItems = useMemo(() => {
    if (searchQuery.trim()) return filteredGroupedItems;

    const sorted = [...filteredGroupedItems];
    if (randomSeed > 0) {
      return sorted.sort((a, b) => {
        const hashA = (a.groupKey.split('').reduce((acc, c) => acc + c.charCodeAt(0), 0) + randomSeed) % 100;
        const hashB = (b.groupKey.split('').reduce((acc, c) => acc + c.charCodeAt(0), 0) + randomSeed) % 100;
        return hashA - hashB;
      });
    }

    return sorted.sort((a, b) => {
      const rackA = a.locations[0]?.rackName || '';
      const rackB = b.locations[0]?.rackName || '';
      if (rackA !== rackB) return rackA.localeCompare(rackB);
      return a.articleId.localeCompare(b.articleId);
    });
  }, [filteredGroupedItems, searchQuery, randomSeed]);

  const displayedGroupedItems = useMemo(() => {
    if (searchQuery.trim() || sampleQuota === 'ALL') {
      return sortedFilteredGroupedItems;
    }
    const start = activeGroupedBatch * groupedPageSize;
    return sortedFilteredGroupedItems.slice(start, start + groupedPageSize);
  }, [sortedFilteredGroupedItems, searchQuery, sampleQuota, activeGroupedBatch, groupedPageSize]);

  // Filter items based on search and status chip
  const filteredItems = useMemo(() => {
    return systemItems.filter(item => {
      // If the user has active pending count changes for this item, keep it visible until saved
      const hasPendingEdit = !!localCounts[item.key];

      // Status filter
      if (!hasPendingEdit) {
        const diff = item.physicalQuantity - item.systemQuantity;
        if (statusFilter === 'DIFFERENCE' && diff === 0) return false;
        if (statusFilter === 'MATCH' && diff !== 0) return false;
        if (statusFilter === 'UNCOUNTED' && item.isCounted) return false;
        if (statusFilter === 'NO_CODE' && !item.isNoCode) return false;
      }

      // Text query
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const matchesCode = item.articleId.toLowerCase().includes(q);
        const matchesDesc = item.articleDescription.toLowerCase().includes(q);
        const matchesLoc = item.barcodeLocation.toLowerCase().includes(q);
        const matchesRack = item.rackName.toLowerCase().includes(q);
        const matchesNotes = item.notes.toLowerCase().includes(q);
        if (!matchesCode && !matchesDesc && !matchesLoc && !matchesRack && !matchesNotes) {
          return false;
        }
      }

      return true;
    });
  }, [systemItems, statusFilter, searchQuery, localCounts]);

  // Proportional Batching & Paging
  const pageSize = useMemo(() => {
    if (sampleQuota === '25') return 25;
    if (sampleQuota === '50') return 50;
    if (sampleQuota === '100') return 100;
    if (sampleQuota === '10%') return Math.max(10, Math.round(filteredItems.length * 0.10));
    return filteredItems.length; // 'ALL'
  }, [sampleQuota, filteredItems.length]);

  const totalBatches = useMemo(() => {
    if (pageSize >= filteredItems.length || pageSize <= 0) return 1;
    return Math.ceil(filteredItems.length / pageSize);
  }, [filteredItems.length, pageSize]);

  const activeBatch = Math.min(batchIndex, Math.max(0, totalBatches - 1));

  // Sorted items in stable warehouse physical order (rack, row, col, articleId)
  const sortedFilteredItems = useMemo(() => {
    if (searchQuery.trim()) return filteredItems;

    const sorted = [...filteredItems];
    if (randomSeed > 0) {
      return sorted.sort((a, b) => {
        const hashA = (a.key.split('').reduce((acc, c) => acc + c.charCodeAt(0), 0) + randomSeed) % 100;
        const hashB = (b.key.split('').reduce((acc, c) => acc + c.charCodeAt(0), 0) + randomSeed) % 100;
        return hashA - hashB;
      });
    }

    return sorted.sort((a, b) => {
      if (a.rackName !== b.rackName) {
        return a.rackName.localeCompare(b.rackName);
      }
      if (a.row !== b.row) return a.row - b.row;
      if (a.col !== b.col) return a.col - b.col;
      return a.articleId.localeCompare(b.articleId);
    });
  }, [filteredItems, searchQuery, randomSeed]);

  const displayedItems = useMemo(() => {
    if (searchQuery.trim() || sampleQuota === 'ALL') {
      return sortedFilteredItems;
    }
    const start = activeBatch * pageSize;
    return sortedFilteredItems.slice(start, start + pageSize);
  }, [sortedFilteredItems, searchQuery, sampleQuota, activeBatch, pageSize]);

  // Overall KPIs (calculated according to active viewGrouping)
  const kpis = useMemo(() => {
    const isGrouped = viewGrouping === 'ARTICLE';
    const total = isGrouped ? groupedItems.length : systemItems.length;
    let counted = 0;
    let matched = 0;
    let surplus = 0;
    let deficit = 0;
    let surplusUnits = 0;
    let deficitUnits = 0;
    let noCodeCount = 0;

    if (isGrouped) {
      groupedItems.forEach(item => {
        if (item.isCounted) counted++;
        if (item.isNoCode) noCodeCount++;

        const diff = item.difference;
        if (diff === 0) {
          matched++;
        } else if (diff > 0) {
          surplus++;
          surplusUnits += diff;
        } else {
          deficit++;
          deficitUnits += Math.abs(diff);
        }
      });
    } else {
      systemItems.forEach(item => {
        if (item.isCounted) counted++;
        if (item.isNoCode) noCodeCount++;

        const diff = item.physicalQuantity - item.systemQuantity;
        if (diff === 0) {
          matched++;
        } else if (diff > 0) {
          surplus++;
          surplusUnits += diff;
        } else {
          deficit++;
          deficitUnits += Math.abs(diff);
        }
      });
    }

    const accuracyPct = total > 0 ? ((matched / total) * 100).toFixed(1) : '100';
    const totalDifferences = surplus + deficit;

    // Batch KPIs
    const activeDisplayed = isGrouped ? displayedGroupedItems : displayedItems;
    const batchCounted = activeDisplayed.filter(i => i.isCounted).length;
    const batchTotal = activeDisplayed.length;
    const batchProgressPct = batchTotal > 0 ? Math.round((batchCounted / batchTotal) * 100) : 100;

    return {
      total,
      counted,
      matched,
      surplus,
      deficit,
      surplusUnits,
      deficitUnits,
      noCodeCount,
      accuracyPct,
      totalDifferences,
      batchCounted,
      batchTotal,
      batchProgressPct
    };
  }, [viewGrouping, groupedItems, systemItems, displayedGroupedItems, displayedItems]);

  // Update physical count for an item (records the date and time of the movement)
  const handleSetPhysicalCount = (key: string, qty: number) => {
    const validQty = Math.max(0, qty);
    const nowIso = new Date().toISOString();
    setLocalCounts(prev => ({
      ...prev,
      [key]: {
        physical: validQty,
        counted: true,
        notes: prev[key]?.notes ?? '',
        registeredAt: nowIso
      }
    }));
  };

  // Save an individual counted item immediately to PostgreSQL with today's movement date
  const handleSaveSingleItem = async (item: AuditCountItem) => {
    try {
      const key = item.key;
      const local = localCounts[key];
      const physicalQty = local?.physical !== undefined ? local.physical : item.physicalQuantity;
      const notes = local?.notes !== undefined ? local.notes : item.notes;
      const movementDateIso = local?.registeredAt || item.registeredAt || new Date().toISOString();
      const diff = physicalQty - item.systemQuantity;

      // Locate rack and cell in currentBranch
      let foundRack: any = null;
      let foundCell: any = null;

      for (const r of currentBranch.rooms) {
        const allRacks = [...r.racks, ...r.areas.flatMap(a => a.racks)];
        const rk = allRacks.find(x => x.id === item.rackId);
        if (rk) {
          foundRack = rk;
          foundCell = rk.cells?.find(c => c.row === item.row && c.col === item.col);
          if (foundCell) break;
        }
      }

      if (!foundRack) {
        alert('No se encontró el rack en la sucursal actual.');
        return;
      }

      // Clone items of the cell
      let cellItems: any[] = (foundCell?.items || []).map((i: any) => ({ ...i }));
      if (cellItems.length === 0 && foundCell?.articleId) {
        cellItems.push({
          id: `legacy-${Date.now()}`,
          articleId: foundCell.articleId,
          quantity: foundCell.quantity !== undefined ? Number(foundCell.quantity) : 0,
          notes: foundCell.notes,
          registeredAt: foundCell.registeredAt
        });
      }

      if (item.isNewFinding) {
        cellItems.push({
          id: item.itemId,
          articleId: item.articleId,
          quantity: physicalQty,
          registeredAt: movementDateIso,
          notes: notes || (item.isNoCode ? 'Físico sin código' : undefined)
        });
      } else {
        const existingIdx = cellItems.findIndex(i => i.id === item.itemId || i.articleId === item.articleId);
        if (existingIdx >= 0) {
          cellItems[existingIdx].registeredAt = movementDateIso;
          if (notes !== undefined) cellItems[existingIdx].notes = notes;
          // Guardar existencia física sin modificar el teórico
          cellItems[existingIdx].physicalQuantity = physicalQty;
          cellItems[existingIdx].systemQuantity = item.systemQuantity;
          cellItems[existingIdx].quantity = item.systemQuantity; // Preserva el teórico del sistema
        } else {
          if (physicalQty > 0) {
            cellItems.push({
              id: item.itemId || `${Date.now()}`,
              articleId: item.articleId,
              quantity: item.systemQuantity,
              systemQuantity: item.systemQuantity,
              physicalQuantity: physicalQty,
              registeredAt: movementDateIso,
              notes: notes
            });
          }
        }
      }

      // Commit updateCellItems to store
      updateCellItems(item.rackId, item.row, item.col, cellItems);

      // Record transaction in Kardex
      recordLocalTransaction({
        cell_id: item.cellId,
        article_id: item.articleId,
        delta: diff,
        balance_after: physicalQty,
        transaction_type: diff === 0 ? 'AUDIT_ADJUST' : 'AJUSTE_FISICO',
        notes: diff === 0
          ? `Conteo diario: Verificación física coincidente (${physicalQty} pzas). Fecha inventario: ${formatDateTimeDisplay(movementDateIso)}. Obs: ${notes || 'Coincide con sistema'}`
          : `Conteo diario: Conteo físico registrado. Sistema (teórico): ${item.systemQuantity}, Conteo real: ${physicalQty} (${diff > 0 ? '+' : ''}${diff}). Fecha inventario: ${formatDateTimeDisplay(movementDateIso)}. Obs: ${notes || 'Conteo físico'}`
      });

      // Persist to PostgreSQL immediately
      await saveToCloud();

      // Mark key as saved in local state
      setSavedKeys(prev => new Set(prev).add(key));
      setLocalCounts(prev => {
        const next = { ...prev };
        delete next[key];
        return next;
      });

      setSuccessToast(`✔ Existencia física guardada con fecha de hoy (${formatDateTimeDisplay(movementDateIso)}). Teórico conservado: ${item.systemQuantity}.`);
      setTimeout(() => setSuccessToast(null), 4500);
    } catch (err: any) {
      alert(`Error al guardar: ${err?.message || err}`);
    }
  };

  // Reset / Discard physical count back to theoretical system quantity (undo test / changes)
  const handleResetItemCount = async (item: AuditCountItem) => {
    const key = item.key;
    const isInventoried = item.isCounted || item.registeredAt || item.physicalQuantity !== item.systemQuantity || localCounts[key] !== undefined;

    // 1. Clear local state for this item
    setLocalCounts(prev => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setSavedKeys(prev => {
      const next = new Set(prev);
      next.delete(key);
      return next;
    });

    // 2. If already saved in PostgreSQL or has physical override, revert cell in store and database
    if (isInventoried) {
      try {
        let foundRack: any = null;
        let foundCell: any = null;

        for (const r of currentBranch.rooms) {
          const allRacks = [...r.racks, ...r.areas.flatMap(a => a.racks)];
          const rk = allRacks.find(x => x.id === item.rackId);
          if (rk) {
            foundRack = rk;
            foundCell = rk.cells?.find(c => c.row === item.row && c.col === item.col);
            if (foundCell) break;
          }
        }

        if (foundRack && foundCell) {
          let cellItems: any[] = (foundCell.items || []).map((i: any) => ({ ...i }));
          if (cellItems.length === 0 && foundCell.articleId) {
            cellItems.push({
              id: `legacy-${Date.now()}`,
              articleId: foundCell.articleId,
              quantity: foundCell.quantity,
              notes: foundCell.notes,
              registeredAt: foundCell.registeredAt
            });
          }

          if (item.isNewFinding) {
            // Remove the finding if reset
            cellItems = cellItems.filter(i => i.id !== item.itemId && i.articleId !== item.articleId);
            setNewFindings(prev => prev.filter(f => f.key !== key));
          } else {
            const existingIdx = cellItems.findIndex(i => i.id === item.itemId || i.articleId === item.articleId);
            if (existingIdx >= 0) {
              // Delete physical count override and registered date
              delete cellItems[existingIdx].physicalQuantity;
              delete cellItems[existingIdx].registeredAt;
              delete cellItems[existingIdx].notes;
              // Ensure theoretical quantity is restored
              cellItems[existingIdx].quantity = item.systemQuantity;
              cellItems[existingIdx].systemQuantity = item.systemQuantity;
            }
          }

          updateCellItems(item.rackId, item.row, item.col, cellItems);
          await saveToCloud();
        }

        setSuccessToast(`✔ Existencia restablecida al valor teórico del sistema (${item.systemQuantity})`);
        setTimeout(() => setSuccessToast(null), 3500);
      } catch (err: any) {
        console.warn('Error al restablecer celda:', err);
      }
    } else {
      setSuccessToast(`✔ Conteo restablecido al valor original (${item.systemQuantity})`);
      setTimeout(() => setSuccessToast(null), 3000);
    }
  };

  // Save an entire grouped article (all its locations) atomically to PostgreSQL with today's date
  const handleSaveGroupedItem = async (group: AuditArticleGroup) => {
    try {
      setIsReconciling(true);
      const movementDateIso = new Date().toISOString();
      let locationsUpdated = 0;

      for (const loc of group.locations) {
        const local = localCounts[loc.key];
        const physicalQty = local?.physical !== undefined ? local.physical : loc.physicalQuantity;
        const notes = local?.notes !== undefined ? local.notes : (loc.notes || group.notes || '');
        const locDateIso = local?.registeredAt || loc.registeredAt || movementDateIso;
        const diff = physicalQty - loc.cellSystemQuantity;

        // Locate rack and cell in currentBranch
        let foundRack: any = null;
        let foundCell: any = null;

        for (const r of currentBranch.rooms) {
          const allRacks = [...r.racks, ...r.areas.flatMap(a => a.racks)];
          const rk = allRacks.find(x => x.id === loc.rackId);
          if (rk) {
            foundRack = rk;
            foundCell = rk.cells?.find(c => c.row === loc.row && c.col === loc.col);
            if (foundCell) break;
          }
        }

        if (!foundRack) continue;

        let cellItems: any[] = (foundCell?.items || []).map((i: any) => ({ ...i }));
        if (cellItems.length === 0 && foundCell?.articleId) {
          cellItems.push({
            id: `legacy-${Date.now()}`,
            articleId: foundCell.articleId,
            quantity: foundCell.quantity !== undefined ? Number(foundCell.quantity) : 0,
            notes: foundCell.notes,
            registeredAt: foundCell.registeredAt
          });
        }

        if (loc.isNewFinding) {
          cellItems.push({
            id: loc.itemId,
            articleId: group.articleId,
            quantity: physicalQty,
            registeredAt: locDateIso,
            notes: notes || (group.isNoCode ? 'Físico sin código' : undefined)
          });
        } else {
          const existingIdx = cellItems.findIndex(i => i.id === loc.itemId || i.articleId === group.articleId);
          if (existingIdx >= 0) {
            cellItems[existingIdx].registeredAt = locDateIso;
            if (notes !== undefined) cellItems[existingIdx].notes = notes;
            cellItems[existingIdx].physicalQuantity = physicalQty;
            cellItems[existingIdx].systemQuantity = loc.cellSystemQuantity;
            cellItems[existingIdx].quantity = loc.cellSystemQuantity; // Preserva teórico
          } else {
            if (physicalQty > 0) {
              cellItems.push({
                id: loc.itemId || `${Date.now()}`,
                articleId: group.articleId,
                quantity: loc.cellSystemQuantity,
                systemQuantity: loc.cellSystemQuantity,
                physicalQuantity: physicalQty,
                registeredAt: locDateIso,
                notes: notes
              });
            }
          }
        }

        updateCellItems(loc.rackId, loc.row, loc.col, cellItems);
        locationsUpdated++;

        // Record Kardex
        recordLocalTransaction({
          cell_id: loc.cellId,
          article_id: group.articleId,
          delta: diff,
          balance_after: physicalQty,
          transaction_type: diff === 0 ? 'AUDIT_ADJUST' : 'AJUSTE_FISICO',
          notes: `Conteo diario: ${loc.rackName} F${loc.row + 1}-C${loc.col + 1} (${physicalQty} pzas). Teórico sistema sucursal: ${group.systemTheoreticalQuantity}, Suma física total: ${group.totalPhysicalQuantity} en ${group.locations.length} ubicaciones. Fecha: ${formatDateTimeDisplay(locDateIso)}. Obs: ${notes || 'Conteo físico'}`
        });

        // Mark key saved locally
        setSavedKeys(prev => new Set(prev).add(loc.key));
        setLocalCounts(prev => {
          const next = { ...prev };
          delete next[loc.key];
          return next;
        });
      }

      await saveToCloud();
      setSuccessToast(`✔ Existencia física guardada para ${group.articleId}: Teórico sistema: ${group.systemTheoreticalQuantity} | Suma física: ${group.totalPhysicalQuantity} (${locationsUpdated} ubicaciones).`);
      setTimeout(() => setSuccessToast(null), 4500);
    } catch (err: any) {
      alert(`Error al guardar: ${err?.message || err}`);
    } finally {
      setIsReconciling(false);
    }
  };

  // Reset / Discard physical count back to theoretical for all locations of a grouped article
  const handleResetGroupedItem = async (group: AuditArticleGroup) => {
    try {
      for (const loc of group.locations) {
        await handleResetItemCount({
          key: loc.key,
          branchId: currentBranch.id,
          branchName: currentBranch.name,
          roomId: loc.roomId,
          roomName: loc.roomName,
          roomLevel: loc.roomLevel,
          rackId: loc.rackId,
          rackName: loc.rackName,
          row: loc.row,
          col: loc.col,
          cellId: loc.cellId,
          barcodeLocation: loc.barcodeLocation,
          itemId: loc.itemId,
          articleId: group.articleId,
          articleDescription: group.articleDescription,
          systemQuantity: loc.cellSystemQuantity,
          physicalQuantity: loc.physicalQuantity,
          isCounted: loc.isCounted,
          notes: loc.notes || '',
          isNoCode: group.isNoCode,
          registeredAt: loc.registeredAt
        });
      }
    } catch (err: any) {
      console.warn('Error al restablecer grupo:', err);
    }
  };

  // Quick button "Match System" for grouped article
  const handleMarkGroupAsMatch = (group: AuditArticleGroup) => {
    const nowIso = new Date().toISOString();
    const updates: Record<string, LocalCountState> = {};

    if (group.locations.length === 1) {
      const loc = group.locations[0];
      updates[loc.key] = {
        physical: group.systemTheoreticalQuantity,
        counted: true,
        notes: localCounts[loc.key]?.notes ?? loc.notes ?? '',
        registeredAt: nowIso
      };
    } else {
      // Mark all locations counted with current timestamp
      group.locations.forEach(loc => {
        updates[loc.key] = {
          physical: localCounts[loc.key]?.physical !== undefined ? localCounts[loc.key].physical : loc.physicalQuantity,
          counted: true,
          notes: localCounts[loc.key]?.notes ?? loc.notes ?? '',
          registeredAt: nowIso
        };
      });
    }

    setLocalCounts(prev => ({ ...prev, ...updates }));
  };

  // Quick button "Match System" (marks verified exact with current date & time)
  const handleMarkAsMatch = (item: AuditCountItem) => {
    const nowIso = new Date().toISOString();
    setLocalCounts(prev => ({
      ...prev,
      [item.key]: {
        physical: item.systemQuantity,
        counted: true,
        notes: prev[item.key]?.notes ?? item.notes,
        registeredAt: nowIso
      }
    }));
  };

  // Update specific date/time for an item
  const handleSetItemDate = (key: string, localDateTimeVal: string) => {
    let isoString: string;
    if (!localDateTimeVal) {
      isoString = new Date().toISOString();
    } else {
      const d = new Date(localDateTimeVal);
      isoString = isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
    }
    const currentItem = systemItems.find(i => i.key === key);
    setLocalCounts(prev => ({
      ...prev,
      [key]: {
        physical: prev[key]?.physical !== undefined ? prev[key].physical : (currentItem?.systemQuantity ?? 0),
        counted: true,
        notes: prev[key]?.notes ?? (currentItem?.notes ?? ''),
        registeredAt: isoString
      }
    }));
  };

  // Mark all uncounted items in the current view as matched with current timestamp
  const handleMarkAllVisibleMatched = () => {
    const isGrouped = viewGrouping === 'ARTICLE';
    const countItems = isGrouped ? displayedGroupedItems.length : displayedItems.length;

    if (!window.confirm(`¿Deseas marcar las ${countItems} partidas de la muestra actual como coincidentes exactas con el sistema y registrarlas con fecha y hora actual?`)) {
      return;
    }
    const nowIso = new Date().toISOString();
    const updates: Record<string, LocalCountState> = {};

    if (isGrouped) {
      displayedGroupedItems.forEach(group => {
        if (group.locations.length === 1) {
          const loc = group.locations[0];
          updates[loc.key] = {
            physical: group.systemTheoreticalQuantity,
            counted: true,
            notes: localCounts[loc.key]?.notes ?? loc.notes ?? '',
            registeredAt: nowIso
          };
        } else {
          group.locations.forEach(loc => {
            updates[loc.key] = {
              physical: localCounts[loc.key]?.physical !== undefined ? localCounts[loc.key].physical : loc.physicalQuantity,
              counted: true,
              notes: localCounts[loc.key]?.notes ?? loc.notes ?? '',
              registeredAt: nowIso
            };
          });
        }
      });
    } else {
      displayedItems.forEach(item => {
        updates[item.key] = {
          physical: item.systemQuantity,
          counted: true,
          notes: localCounts[item.key]?.notes ?? item.notes,
          registeredAt: nowIso
        };
      });
    }

    setLocalCounts(prev => ({ ...prev, ...updates }));
  };

  // Update discrepancy note
  const handleSetItemNotes = (key: string, notes: string) => {
    const nowIso = new Date().toISOString();
    const currentItem = systemItems.find(i => i.key === key);
    setLocalCounts(prev => ({
      ...prev,
      [key]: {
        physical: prev[key]?.physical !== undefined ? prev[key].physical : (currentItem?.systemQuantity ?? 0),
        counted: prev[key]?.counted ?? true,
        notes,
        registeredAt: prev[key]?.registeredAt || nowIso
      }
    }));
  };

  // Open frontal rack inspection view with 2D warehouse minimap and highlighted cell
  const handleInspectItemLocation = (item: AuditCountItem) => {
    // Collect all locations of this article across this branch
    const articleLocations: Array<{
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

    if (currentBranch && item.articleId && item.articleId !== 'SIN-CODIGO') {
      const cleanSku = item.articleId.trim().toUpperCase();
      currentBranch.rooms.forEach(r => {
        const allRacks = [...r.racks, ...r.areas.flatMap(a => a.racks)];
        allRacks.forEach(rk => {
          rk.cells?.forEach(c => {
            const cellItems = c.items && c.items.length > 0
              ? c.items
              : (c.articleId ? [{ articleId: c.articleId, quantity: c.quantity !== undefined ? c.quantity : 0 }] : []);
            const match = cellItems.find(i => i.articleId?.trim().toUpperCase() === cleanSku);
            if (match) {
              articleLocations.push({
                rackId: rk.id,
                rackName: rk.name,
                roomName: r.name,
                roomId: r.id,
                roomLevel: r.level || 0,
                branchId: currentBranch.id,
                cellRow: c.row,
                cellCol: c.col,
                quantity: match.quantity !== undefined ? match.quantity : 0,
                locationLabel: `${rk.name} - F${c.row + 1} C${c.col + 1}`
              });
            }
          });
        });
      });
    }

    let locationIndex = articleLocations.findIndex(
      l => l.rackId === item.rackId && l.cellRow === item.row && l.cellCol === item.col
    );

    if (locationIndex === -1) {
      articleLocations.push({
        rackId: item.rackId,
        rackName: item.rackName,
        roomName: item.roomName,
        roomId: item.roomId,
        roomLevel: item.roomLevel ?? 0,
        branchId: item.branchId,
        cellRow: item.row,
        cellCol: item.col,
        quantity: item.systemQuantity || item.physicalQuantity || 1,
        locationLabel: `${item.rackName} - F${item.row + 1} C${item.col + 1}`
      });
      locationIndex = articleLocations.length - 1;
    }

    useStore.getState().openRackWithArticleInspection({
      rackId: item.rackId,
      articleId: item.articleId,
      cellRow: item.row,
      cellCol: item.col,
      branchId: item.branchId,
      roomId: item.roomId,
      roomLevel: item.roomLevel ?? 0,
      locations: articleLocations,
      locationIndex: Math.max(0, locationIndex)
    });
  };

  // Open modal to add a finding
  const handleOpenFindingModal = () => {
    const defaultRack = availableRacks[0];
    if (defaultRack) {
      setFindingRackId(defaultRack.id);
      setFindingRow(0);
      setFindingCol(0);
    }
    setFindingArticleId('');
    setFindingQuantity(1);
    setFindingNotes('');
    setFindingIsNoCode(false);
    setShowFindingModal(true);
  };

  // Add an uncataloged or unexpected physical finding in a cell
  const handleSaveFinding = () => {
    const rk = availableRacks.find(r => r.id === findingRackId) || availableRacks[0];
    if (!rk) return;

    const cleanArtId = findingIsNoCode ? 'SIN-CODIGO' : (findingArticleId.trim().toUpperCase() || 'SIN-CODIGO');
    const validQty = Math.max(1, Number(findingQuantity) || 1);
    const desc = findingIsNoCode 
      ? (findingNotes.trim() || 'Artículo físico sin código') 
      : (articleMap.get(cleanArtId)?.description || findingNotes.trim() || 'Hallazgo físico');

    const key = `finding-${rk.id}-${findingRow}-${findingCol}-${Date.now()}`;
    const barcodeLoc = `LOC-${currentBranch.id}-${rk.name}-R${findingRow + 1}-C${findingCol + 1}`;
    const cellId = `${rk.id}-r${findingRow}-c${findingCol}`;

    const newFindingItem: AuditCountItem = {
      key,
      branchId: currentBranch.id,
      branchName: currentBranch.name,
      roomId: rk.roomId || '',
      roomName: rk.roomName,
      roomLevel: rk.roomLevel || 0,
      rackId: rk.id,
      rackName: rk.name,
      row: findingRow,
      col: findingCol,
      cellId,
      barcodeLocation: barcodeLoc,
      itemId: `finding-${Date.now()}`,
      articleId: cleanArtId,
      articleDescription: desc,
      systemQuantity: 0, // Did not exist in system
      physicalQuantity: validQty,
      isCounted: true,
      notes: findingNotes.trim() || (findingIsNoCode ? 'Físico sin código identificado en conteo' : 'Hallazgo físico no registrado'),
      isNoCode: cleanArtId === 'SIN-CODIGO',
      isNewFinding: true,
      registeredAt: new Date().toISOString()
    };

    setNewFindings(prev => [newFindingItem, ...prev]);
    setLocalCounts(prev => ({
      ...prev,
      [key]: { physical: validQty, counted: true, notes: newFindingItem.notes }
    }));

    setShowFindingModal(false);
    setFindingArticleId('');
    setFindingQuantity(1);
    setFindingNotes('');
    setFindingIsNoCode(false);
  };

  // Reconcile / Cuadrar Sistema: Apply all differences to PostgreSQL
  const handleApplyReconciliation = async () => {
    setIsReconciling(true);
    try {
      // Group items by rackId, row, col to perform atomic updates per cell
      const cellUpdatesMap = new Map<string, { rackId: string; row: number; col: number; items: any[] }>();

      // Initialize map with current racks state
      for (const r of currentBranch.rooms) {
        const allRacks = [...r.racks, ...r.areas.flatMap(a => a.racks)];
        for (const rk of allRacks) {
          if (!rk.cells) continue;
          for (const c of rk.cells) {
            const cellKey = `${rk.id}-${c.row}-${c.col}`;
            const clonedItems = (c.items || []).map(i => ({ ...i }));
            // Backward compat single article
            if (clonedItems.length === 0 && c.articleId) {
              clonedItems.push({
                id: `legacy-${Date.now()}`,
                articleId: c.articleId,
                quantity: c.quantity !== undefined ? c.quantity : 0,
                notes: c.notes
              });
            }
            cellUpdatesMap.set(cellKey, {
              rackId: rk.id,
              row: c.row,
              col: c.col,
              items: clonedItems
            });
          }
        }
      }

      let adjustmentsApplied = 0;

      // Iterate through system items and apply verified counts
      for (const item of systemItems) {
        // Only process items that were verified/counted in this session, or new findings
        if (!item.isCounted && !item.isNewFinding) continue;

        const diff = item.physicalQuantity - item.systemQuantity;
        const cellKey = `${item.rackId}-${item.row}-${item.col}`;
        let cellData = cellUpdatesMap.get(cellKey);

        if (!cellData) {
          cellData = {
            rackId: item.rackId,
            row: item.row,
            col: item.col,
            items: []
          };
          cellUpdatesMap.set(cellKey, cellData);
        }

        const itemRegisteredIso = item.registeredAt || new Date().toISOString();

        if (item.isNewFinding) {
          // Add new finding item to cell
          cellData.items.push({
            id: item.itemId,
            articleId: item.articleId,
            quantity: 0,
            systemQuantity: 0,
            physicalQuantity: item.physicalQuantity,
            registeredAt: itemRegisteredIso,
            notes: item.notes || (item.isNoCode ? 'Físico sin código' : undefined)
          });
          adjustmentsApplied++;

          // Record in Kardex / Audit Log
          recordLocalTransaction({
            cell_id: item.cellId,
            article_id: item.articleId,
            delta: item.physicalQuantity,
            balance_after: item.physicalQuantity,
            transaction_type: 'AJUSTE_FISICO',
            notes: `Conteo diario: Hallazgo físico agregado (${item.physicalQuantity} pzas). Fecha conteo: ${formatDateTimeDisplay(itemRegisteredIso)}. Obs: ${item.notes || 'Sin obs'}`
          });
        } else {
          // Existing item verified or counted
          const existingItemIdx = cellData.items.findIndex(i => i.id === item.itemId || i.articleId === item.articleId);
          if (existingItemIdx >= 0) {
            cellData.items[existingItemIdx].registeredAt = itemRegisteredIso;
            if (item.notes) {
              cellData.items[existingItemIdx].notes = item.notes;
            }

            // Guardar existencia física contada sin modificar el teórico
            cellData.items[existingItemIdx].physicalQuantity = item.physicalQuantity;
            cellData.items[existingItemIdx].systemQuantity = item.systemQuantity;
            cellData.items[existingItemIdx].quantity = item.systemQuantity; // Preserva el teórico
            adjustmentsApplied++;

            // Record in Kardex / Audit Log
            recordLocalTransaction({
              cell_id: item.cellId,
              article_id: item.articleId,
              delta: diff,
              balance_after: item.physicalQuantity,
              transaction_type: diff === 0 ? 'AUDIT_ADJUST' : 'AJUSTE_FISICO',
              notes: diff === 0
                ? `Conteo diario: Verificación física coincidente (${item.physicalQuantity} pzas). Fecha inventario: ${formatDateTimeDisplay(itemRegisteredIso)}. Obs: ${item.notes || 'Coincide con sistema'}`
                : `Conteo diario: Ajuste de inventario físico. Sistema: ${item.systemQuantity}, Conteo real: ${item.physicalQuantity} (${diff > 0 ? '+' : ''}${diff}). Fecha inventario: ${formatDateTimeDisplay(itemRegisteredIso)}. Obs: ${item.notes || 'Ajuste de inventario'}`
            });
          }
        }
      }

      // Commit changes to the store per cell
      for (const [, data] of cellUpdatesMap) {
        updateCellItems(data.rackId, data.row, data.col, data.items);
      }

      // Persist immediately to PostgreSQL with 3-way merge
      await saveToCloud();

      // Reset local state and findings
      setNewFindings([]);
      setLocalCounts({});
      setShowConfirmReconcile(false);

      setSuccessToast(`✔ ¡Sistema cuadrado exitosamente! Se verificaron y registraron ${adjustmentsApplied} partidas con su fecha de inventario en PostgreSQL y Kardex.`);
      setTimeout(() => setSuccessToast(null), 6000);
    } catch (err: any) {
      alert(`Error al cuadrar el sistema: ${err?.message || err}`);
    } finally {
      setIsReconciling(false);
    }
  };

  // Export to Excel
  const handleExportExcel = () => {
    const isSample = sampleQuota !== 'ALL' && !searchQuery.trim();

    if (viewGrouping === 'ARTICLE') {
      const groupsToExport = isSample ? displayedGroupedItems : filteredGroupedItems;
      const dataToExport = groupsToExport.map(g => {
        const isCoincide = g.difference === 0;
        return {
          'Sucursal': currentBranch?.name || 'SUCURSAL',
          'Clave Artículo': g.articleId,
          'Descripción': g.articleDescription,
          'Categoría': g.category || '',
          'Proveedor': g.provider || '',
          'Stock Teórico Sistema (ERP)': g.systemTheoreticalQuantity,
          'Total Físico en Bodega': g.totalPhysicalQuantity,
          '¿Coincide?': isCoincide ? 'SÍ (COINCIDE)' : 'NO (DIFERENCIA)',
          'Diferencia (Pzas)': g.difference,
          'Estatus Cuadre': isCoincide ? 'CUADRADO' : g.difference > 0 ? `SOBRANTE (+${g.difference})` : `FALTANTE (${g.difference})`,
          'Total Ubicaciones': g.locations.length,
          'Detalle Ubicaciones': g.locations.map(l => `${l.rackName} F${l.row + 1}-C${l.col + 1} (${l.physicalQuantity} pz)`).join(', '),
          'Verificado en Conteo': g.isCounted ? 'SÍ' : 'PENDIENTE',
          'Fecha Conteo / Registro': g.registeredAt 
            ? formatDateTimeDisplay(g.registeredAt) 
            : 'Sin registro reciente',
          'Observaciones / Causa': g.notes || ''
        };
      });

      const worksheet = XLSX.utils.json_to_sheet(dataToExport);
      const columnKeys = Object.keys(dataToExport[0] || {});
      worksheet['!cols'] = columnKeys.map(k => {
        const maxLen = Math.max(k.length, ...dataToExport.map(r => String((r as any)[k] ?? '').length));
        return { wch: Math.min(50, Math.max(12, maxLen + 2)) };
      });

      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, 'Arqueo_Consolidado_Articulos');

      // Second sheet: raw cell locations
      const rawCellData = groupsToExport.flatMap(g => g.locations.map(l => ({
        'Clave Artículo': g.articleId,
        'Descripción': g.articleDescription,
        'Rack': l.rackName,
        'Nivel (Fila)': l.row + 1,
        'Columna': l.col + 1,
        'Código Ubicación': l.barcodeLocation,
        'Stock Celda': l.cellSystemQuantity,
        'Físico Celda': l.physicalQuantity,
        'Fecha Conteo': l.registeredAt ? formatDateTimeDisplay(l.registeredAt) : 'Sin registro'
      })));
      const wsRaw = XLSX.utils.json_to_sheet(rawCellData);
      XLSX.utils.book_append_sheet(workbook, wsRaw, 'Detalle_Celdas');

      // Third sheet: Summary
      const totalExact = groupsToExport.filter(g => g.difference === 0).length;
      const totalDiffs = groupsToExport.length - totalExact;
      const summaryRows = [
        { 'Parámetro de Auditoría': 'Fecha y Hora del Reporte', 'Detalle': new Date().toLocaleString('es-MX') },
        { 'Parámetro de Auditoría': 'Sucursal Auditada', 'Detalle': currentBranch?.name || 'SUCURSAL' },
        { 'Parámetro de Auditoría': 'Modo de Conteo', 'Detalle': 'Consolidado por Artículo (Suma de ubicaciones)' },
        { 'Parámetro de Auditoría': 'Total Artículos en Reporte', 'Detalle': groupsToExport.length },
        { 'Parámetro de Auditoría': 'Artículos Verificados', 'Detalle': groupsToExport.filter(g => g.isCounted).length },
        { 'Parámetro de Auditoría': 'Artículos Cuadrados (Exactos)', 'Detalle': totalExact },
        { 'Parámetro de Auditoría': 'Artículos con Diferencias', 'Detalle': totalDiffs },
        { 'Parámetro de Auditoría': 'Exactitud de Registro (ERI)', 'Detalle': `${groupsToExport.length > 0 ? ((totalExact / groupsToExport.length) * 100).toFixed(1) : '100'}%` },
      ];
      const wsSummary = XLSX.utils.json_to_sheet(summaryRows);
      XLSX.utils.book_append_sheet(workbook, wsSummary, 'Resumen_Auditoria');

      const dateStr = new Date().toISOString().split('T')[0];
      const prefix = isSample ? `Muestra_Lote${activeGroupedBatch + 1}_` : 'Completo_';
      XLSX.writeFile(workbook, `Conteo_Consolidado_${prefix}${currentBranch.name.replace(/\s+/g, '_')}_${dateStr}.xlsx`);
      return;
    }

    const itemsToExport = isSample ? displayedItems : filteredItems;
    const dataToExport = itemsToExport.map(i => {
      const diff = i.physicalQuantity - i.systemQuantity;
      const isCoincide = diff === 0;
      return {
        'Sucursal': i.branchName,
        'Nave/Cuarto': i.roomName,
        'Rack': i.rackName,
        'Nivel (Fila)': i.row + 1,
        'Columna': i.col + 1,
        'Código Ubicación': i.barcodeLocation,
        'Clave Artículo': i.articleId,
        'Descripción': i.articleDescription,
        'Stock Sistema': i.systemQuantity,
        'Conteo Físico Real': i.physicalQuantity,
        '¿Coincide?': isCoincide ? 'SÍ (COINCIDE)' : 'NO (DIFERENCIA)',
        'Diferencia (Pzas)': diff,
        'Estatus Cuadre': isCoincide ? 'CUADRADO' : diff > 0 ? `SOBRANTE (+${diff})` : `FALTANTE (${diff})`,
        'Verificado en Conteo': i.isCounted ? 'SÍ' : 'PENDIENTE',
        'Fecha Conteo / Registro': i.registeredAt 
          ? formatDateTimeDisplay(i.registeredAt) 
          : 'Sin registro reciente',
        'Observaciones / Causa': i.notes || ''
      };
    });

    const worksheet = XLSX.utils.json_to_sheet(dataToExport);

    // Auto-fit column widths
    const columnKeys = Object.keys(dataToExport[0] || {});
    worksheet['!cols'] = columnKeys.map(k => {
      const maxLen = Math.max(
        k.length,
        ...dataToExport.map(r => String((r as any)[k] ?? '').length)
      );
      return { wch: Math.min(45, Math.max(12, maxLen + 2)) };
    });

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Detalle_Conteo_Fisico');

    // Executive Summary sheet
    const totalCounted = itemsToExport.filter(i => i.isCounted).length;
    const totalExact = itemsToExport.filter(i => (i.physicalQuantity - i.systemQuantity) === 0).length;
    const totalDiffs = itemsToExport.length - totalExact;
    const summaryRows = [
      { 'Parámetro de Auditoría': 'Fecha y Hora del Reporte', 'Detalle': new Date().toLocaleString('es-MX') },
      { 'Parámetro de Auditoría': 'Sucursal Auditada', 'Detalle': currentBranch?.name || 'SUCURSAL' },
      { 'Parámetro de Auditoría': 'Rack Filtrado', 'Detalle': selectedRackId === 'ALL' ? 'Todos los Racks' : availableRacks.find(r => r.id === selectedRackId)?.name || selectedRackId },
      { 'Parámetro de Auditoría': 'Total Partidas en Reporte', 'Detalle': itemsToExport.length },
      { 'Parámetro de Auditoría': 'Partidas Verificadas', 'Detalle': totalCounted },
      { 'Parámetro de Auditoría': 'Partidas Coincidentes (Exactas)', 'Detalle': totalExact },
      { 'Parámetro de Auditoría': 'Partidas con Diferencias', 'Detalle': totalDiffs },
      { 'Parámetro de Auditoría': 'Exactitud de Registro (ERI)', 'Detalle': `${itemsToExport.length > 0 ? ((totalExact / itemsToExport.length) * 100).toFixed(1) : '100'}%` },
    ];
    const wsSummary = XLSX.utils.json_to_sheet(summaryRows);
    wsSummary['!cols'] = [{ wch: 35 }, { wch: 30 }];
    XLSX.utils.book_append_sheet(workbook, wsSummary, 'Resumen_Auditoria');

    const dateStr = new Date().toISOString().split('T')[0];
    const prefix = isSample ? `Muestra_Lote${activeBatch + 1}_` : 'Completo_';
    XLSX.writeFile(workbook, `Conteo_Inventario_Fisico_${prefix}${currentBranch.name.replace(/\s+/g, '_')}_${dateStr}.xlsx`);
  };

  // Barcode scan handler
  const handleBarcodeScanned = (scannedCode: string) => {
    setShowCamera(false);
    const code = scannedCode.trim().toUpperCase();
    if (!code) return;

    // Check if it's a location barcode (LOC-...)
    const foundLoc = systemItems.find(i => i.barcodeLocation.toUpperCase() === code);
    if (foundLoc) {
      setSearchQuery(foundLoc.barcodeLocation);
      return;
    }

    // Check if it's a rack name
    const foundRack = availableRacks.find(rk => rk.name.toUpperCase() === code);
    if (foundRack) {
      setSelectedRackId(foundRack.id);
      return;
    }

    // Otherwise search article code
    setSearchQuery(code);
  };

  return (
    <div className="flex-1 flex flex-col h-full bg-slate-100 overflow-hidden text-slate-800">
      {/* Top Banner / Toast */}
      {successToast && (
        <div className="bg-emerald-600 text-white px-4 py-3 flex items-center justify-between shadow-md text-sm font-bold animate-in fade-in">
          <div className="flex items-center gap-2">
            <CheckCircle2 size={18} className="shrink-0" />
            <span>{successToast}</span>
          </div>
          <button onClick={() => setSuccessToast(null)} className="p-1 hover:bg-emerald-700 rounded">
            <X size={16} />
          </button>
        </div>
      )}

      {/* Main Header */}
      <div className="bg-white border-b border-slate-200 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
        <div>
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center shadow-xs">
              <ClipboardCheck size={20} />
            </div>
            <div>
              <h1 className="text-lg font-black text-slate-900 tracking-tight flex items-center gap-2">
                Conteo Diario de Inventario Físico
                <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 border border-blue-200">
                  Arqueo & Cuadre
                </span>
              </h1>
              <p className="text-xs text-slate-500 font-medium hidden sm:block">
                Verifica el stock físico real contra el sistema y ajusta las existencias en PostgreSQL con un solo clic.
              </p>
            </div>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
          <button
            type="button"
            onClick={handleOpenFindingModal}
            className="px-3 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-xl text-xs font-bold flex items-center gap-1.5 active:scale-95 transition-all shadow-xs"
            title="Registrar artículo físico encontrado que no estaba en el sistema"
          >
            <Plus size={15} />
            <span>+ Hallazgo Físico</span>
          </button>

          {/* Subir Existencias ERP */}
          <label
            className="px-3 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs cursor-pointer active:scale-95 transition-all"
            title="Actualizar existencias teóricas del ERP desde archivo Excel (.xlsx)"
          >
            {isImportingStock ? <Loader2 size={15} className="animate-spin text-emerald-700" /> : <Package size={15} className="text-emerald-700" />}
            <span className="hidden sm:inline">Subir Existencias ERP</span>
            <input
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={handleDailyStockUpload}
              className="hidden"
              disabled={isImportingStock}
            />
          </label>

          {/* Movimientos Internos */}
          <button
            type="button"
            onClick={() => setShowInternalMovModal(true)}
            className="px-3 py-2 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300 rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs cursor-pointer active:scale-95 transition-all"
            title="Conciliar salidas y traspasos internos (taller, ensamble) para verificar discrepancias"
          >
            <Factory size={15} className="text-amber-700" />
            <span className="hidden sm:inline">Mov. Internos</span>
          </button>

          <button
            type="button"
            onClick={() => setShowCamera(true)}
            className="px-3 py-2 bg-slate-800 hover:bg-slate-900 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-sm active:scale-95 transition-all"
            title="Escanear ubicación o artículo con la cámara"
          >
            <Camera size={15} />
            <span>Escanear</span>
          </button>

          <button
            type="button"
            onClick={handleExportExcel}
            className="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-sm active:scale-95 transition-all"
            title="Descargar hoja de conteo en Excel"
          >
            <FileSpreadsheet size={15} />
            <span className="hidden md:inline">Exportar Excel</span>
          </button>

          {/* Master Reconcile / Save Button */}
          {(() => {
            const pendingCount = Object.keys(localCounts).length + newFindings.length;
            const hasPendingChanges = pendingCount > 0 || kpis.totalDifferences > 0;
            return (
              <button
                type="button"
                disabled={!hasPendingChanges || isReconciling}
                onClick={() => setShowConfirmReconcile(true)}
                className={`px-4 py-2 rounded-xl text-xs font-black flex items-center gap-1.5 shadow-md transition-all active:scale-95 ${
                  hasPendingChanges
                    ? 'bg-gradient-to-r from-emerald-600 to-teal-700 hover:from-emerald-700 hover:to-teal-800 text-white shadow-emerald-600/25 animate-pulse cursor-pointer'
                    : 'bg-slate-200 text-slate-400 cursor-not-allowed opacity-60'
                }`}
                title="Guarda y cuadra todas las partidas verificadas en PostgreSQL con la fecha y hora de hoy"
              >
                <Save size={16} />
                <span>Guardar Conteos {pendingCount > 0 ? `(${pendingCount})` : ''}</span>
                {kpis.totalDifferences > 0 && (
                  <span className="ml-1 bg-amber-400 text-slate-900 px-1.5 py-0.2 rounded-full text-[10px] font-black">
                    {kpis.totalDifferences} dif
                  </span>
                )}
              </button>
            );
          })()}
        </div>
      </div>

      {/* KPI Stats Bar */}
      <div className="bg-slate-900 text-white px-4 py-2.5 flex items-center gap-2 overflow-x-auto shadow-inner text-xs shrink-0">
        <div className="flex items-center gap-1.5 pr-3 border-r border-slate-700 shrink-0">
          <span className="text-slate-400">Total Partidas:</span>
          <span className="font-bold text-white text-sm">{kpis.total}</span>
        </div>

        <div className="flex items-center gap-1.5 pr-3 border-r border-slate-700 shrink-0">
          <span className="text-slate-400">Exactitud (ERI):</span>
          <span className={`font-black text-sm ${Number(kpis.accuracyPct) >= 95 ? 'text-emerald-400' : 'text-amber-400'}`}>
            {kpis.accuracyPct}%
          </span>
        </div>

        <div className="flex items-center gap-1.5 pr-3 border-r border-slate-700 shrink-0">
          <span className="w-2.5 h-2.5 rounded-full bg-emerald-500"></span>
          <span className="text-slate-400">Cuadradas:</span>
          <span className="font-bold text-emerald-400 text-sm">{kpis.matched}</span>
        </div>

        <div className="flex items-center gap-1.5 pr-3 border-r border-slate-700 shrink-0">
          <span className="w-2.5 h-2.5 rounded-full bg-rose-500"></span>
          <span className="text-slate-400">Faltantes:</span>
          <span className="font-bold text-rose-400 text-sm">{kpis.deficit} (-{kpis.deficitUnits} pzas)</span>
        </div>

        <div className="flex items-center gap-1.5 pr-3 border-r border-slate-700 shrink-0">
          <span className="w-2.5 h-2.5 rounded-full bg-amber-500"></span>
          <span className="text-slate-400">Sobrantes:</span>
          <span className="font-bold text-amber-400 text-sm">{kpis.surplus} (+{kpis.surplusUnits} pzas)</span>
        </div>

        {kpis.noCodeCount > 0 && (
          <div className="flex items-center gap-1.5 shrink-0 pl-1">
            <span className="text-amber-300 font-bold">🏷️ {kpis.noCodeCount} sin código</span>
          </div>
        )}
      </div>

      {/* Filter and Search Bar */}
      <div className="bg-white border-b border-slate-200 p-3 flex flex-col md:flex-row gap-2.5 items-stretch md:items-center justify-between">
        <div className="flex items-center gap-2 flex-wrap flex-1">
          {/* Branch select */}
          <select
            value={selectedBranchId}
            onChange={(e) => {
              setSelectedBranchId(e.target.value);
              setSelectedRackId('ALL');
            }}
            className="p-2 border border-slate-300 rounded-xl text-xs font-bold text-slate-800 bg-white focus:ring-2 focus:ring-blue-500 focus:outline-none"
          >
            {branches.map(b => (
              <option key={b.id} value={b.id}>
                📍 {b.name}
              </option>
            ))}
          </select>

          {/* Rack select */}
          <select
            value={selectedRackId}
            onChange={(e) => setSelectedRackId(e.target.value)}
            className="p-2 border border-slate-300 rounded-xl text-xs font-bold text-slate-800 bg-white focus:ring-2 focus:ring-blue-500 focus:outline-none max-w-[200px]"
          >
            <option value="ALL">📦 Todos los Racks ({availableRacks.length})</option>
            {availableRacks.map(rk => (
              <option key={rk.id} value={rk.id}>
                {rk.name} ({rk.roomName})
              </option>
            ))}
          </select>

          {/* Search bar */}
          <div className="relative flex-1 min-w-[200px]">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              placeholder="Buscar por clave, descripción, código de ubicación (LOC-...) o nota..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-8 pr-8 py-2 border border-slate-300 rounded-xl text-xs text-slate-800 bg-white placeholder-slate-400 focus:ring-2 focus:ring-blue-500 focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                <X size={14} />
              </button>
            )}
          </div>
        </div>

        {/* Status Filter Chips and Actions */}
        <div className="flex items-center gap-1 overflow-x-auto pb-1 md:pb-0">
          <button
            type="button"
            onClick={() => setStatusFilter('ALL')}
            className={`px-2.5 py-1 rounded-lg text-xs font-bold whitespace-nowrap transition-colors ${
              statusFilter === 'ALL'
                ? 'bg-slate-900 text-white'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            Todos ({systemItems.length})
          </button>

          <button
            type="button"
            onClick={() => setStatusFilter('DIFFERENCE')}
            className={`px-2.5 py-1 rounded-lg text-xs font-bold whitespace-nowrap transition-colors flex items-center gap-1 ${
              statusFilter === 'DIFFERENCE'
                ? 'bg-rose-600 text-white'
                : 'bg-rose-50 text-rose-700 hover:bg-rose-100 border border-rose-200'
            }`}
          >
            <AlertTriangle size={12} />
            Diferencias ({kpis.totalDifferences})
          </button>

          <button
            type="button"
            onClick={() => setStatusFilter('MATCH')}
            className={`px-2.5 py-1 rounded-lg text-xs font-bold whitespace-nowrap transition-colors flex items-center gap-1 ${
              statusFilter === 'MATCH'
                ? 'bg-emerald-600 text-white'
                : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200'
            }`}
          >
            <Check size={12} />
            Cuadrados ({kpis.matched})
          </button>

          <button
            type="button"
            onClick={() => setStatusFilter('NO_CODE')}
            className={`px-2.5 py-1 rounded-lg text-xs font-bold whitespace-nowrap transition-colors flex items-center gap-1 ${
              statusFilter === 'NO_CODE'
                ? 'bg-amber-600 text-white'
                : 'bg-amber-50 text-amber-800 hover:bg-amber-100 border border-amber-200'
            }`}
          >
            <Tag size={12} />
            Sin Código ({kpis.noCodeCount})
          </button>

          <button
            type="button"
            onClick={handleMarkAllVisibleMatched}
            className="px-2.5 py-1 rounded-lg text-xs font-bold whitespace-nowrap transition-all bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 ml-1 flex items-center gap-1 active:scale-95"
            title="Marca todas las partidas mostradas en la muestra como coincidentes con el sistema"
          >
            <CheckCircle2 size={12} />
            <span>Coinciden Muestra ({viewGrouping === 'ARTICLE' ? displayedGroupedItems.length : displayedItems.length})</span>
          </button>
        </div>
      </div>

      {/* Proportional Cycle Count Subheader Toolbar */}
      <div className="bg-slate-50 border-b border-slate-200 px-3 sm:px-4 py-2 flex flex-col md:flex-row items-start md:items-center justify-between gap-2 text-xs">
        {/* Left: Sample Quota Selector + Identified in Racks Toggle + View Mode Toggle */}
        <div className="flex items-center gap-2 flex-wrap w-full md:w-auto">
          <span className="font-bold text-slate-700 flex items-center gap-1 shrink-0">
            <Layers size={14} className="text-blue-600" />
            Muestra Diaria:
          </span>

          <div className="flex items-center bg-white border border-slate-300 rounded-lg p-0.5 shadow-2xs">
            {(['25', '50', '100', '10%', 'ALL'] as const).map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => {
                  setSampleQuota(q);
                  setBatchIndex(0);
                }}
                className={`px-2 py-0.5 rounded font-bold transition-all text-xs ${
                  sampleQuota === q
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                }`}
                title={q === 'ALL' ? 'Mostrar todas las partidas' : q === '10%' ? 'Muestra del 10% del inventario' : `Muestra diaria de ${q} partidas`}
              >
                {q === 'ALL' ? 'Todos' : q === '10%' ? '10%' : `${q}`}
              </button>
            ))}
          </div>

          {/* Toggle: Solo identificados en racks */}
          <button
            type="button"
            onClick={() => {
              setOnlyIdentifiedInRacks(!onlyIdentifiedInRacks);
              setBatchIndex(0);
            }}
            className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 border shadow-2xs ${
              onlyIdentifiedInRacks
                ? 'bg-blue-50 text-blue-800 border-blue-300 ring-1 ring-blue-300'
                : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
            }`}
            title="Muestra únicamente artículos con clave de catálogo identificada y con existencia en racks (excluye artículos sin código o sin ubicar)"
          >
            <Check size={13} className={onlyIdentifiedInRacks ? 'text-blue-600' : 'text-slate-400'} />
            <span>Solo identificados en racks</span>
          </button>

          {/* Toggle: Agrupar por Artículo (Suma de ubicaciones) vs Desglosado por Celda */}
          <button
            type="button"
            onClick={() => {
              setViewGrouping(viewGrouping === 'ARTICLE' ? 'CELL' : 'ARTICLE');
              setBatchIndex(0);
            }}
            className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 border shadow-2xs ${
              viewGrouping === 'ARTICLE'
                ? 'bg-indigo-600 text-white border-indigo-700 shadow-xs ring-1 ring-indigo-400'
                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
            }`}
            title="Suma las cantidades físicas de todas las ubicaciones y compara contra lo teórico del sistema (ERP)"
          >
            <Boxes size={13} className={viewGrouping === 'ARTICLE' ? 'text-white' : 'text-slate-500'} />
            <span>{viewGrouping === 'ARTICLE' ? 'Suma de ubicaciones (Agrupado)' : 'Desglosado por Celda'}</span>
          </button>
        </div>

        {/* Right: Batch Navigation & Shuffle */}
        <div className="flex items-center gap-2 w-full md:w-auto justify-between md:justify-end">
          {sampleQuota !== 'ALL' && !searchQuery.trim() && (viewGrouping === 'ARTICLE' ? totalGroupedBatches : totalBatches) > 1 ? (
            <div className="flex items-center gap-1.5">
              <span className="text-slate-500 font-medium text-[11px] whitespace-nowrap">
                Lote <strong className="text-slate-900 font-black">{(viewGrouping === 'ARTICLE' ? activeGroupedBatch : activeBatch) + 1}</strong> de <strong className="text-slate-900 font-black">{viewGrouping === 'ARTICLE' ? totalGroupedBatches : totalBatches}</strong> ({viewGrouping === 'ARTICLE' ? displayedGroupedItems.length : displayedItems.length} de {viewGrouping === 'ARTICLE' ? filteredGroupedItems.length : filteredItems.length})
              </span>
              <button
                type="button"
                disabled={(viewGrouping === 'ARTICLE' ? activeGroupedBatch : activeBatch) === 0}
                onClick={() => setBatchIndex(prev => Math.max(0, prev - 1))}
                className="p-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 disabled:opacity-40 disabled:cursor-not-allowed shadow-2xs"
                title="Lote anterior"
              >
                <ChevronLeft size={15} />
              </button>
              <button
                type="button"
                disabled={(viewGrouping === 'ARTICLE' ? activeGroupedBatch : activeBatch) >= (viewGrouping === 'ARTICLE' ? totalGroupedBatches : totalBatches) - 1}
                onClick={() => setBatchIndex(prev => Math.min((viewGrouping === 'ARTICLE' ? totalGroupedBatches : totalBatches) - 1, prev + 1))}
                className="p-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 disabled:opacity-40 disabled:cursor-not-allowed shadow-2xs"
                title="Siguiente lote"
              >
                <ChevronRight size={15} />
              </button>
              <button
                type="button"
                onClick={() => {
                  setRandomSeed(Date.now());
                  setBatchIndex(0);
                }}
                className="px-2 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold flex items-center gap-1 shadow-2xs"
                title="Generar nueva muestra aleatoria para hoy"
              >
                <Shuffle size={13} className="text-blue-600" />
                <span className="hidden sm:inline">Rotar Muestra</span>
              </button>
            </div>
          ) : (
            <span className="text-slate-500 font-medium text-[11px]">
              Mostrando <strong className="text-slate-900 font-bold">{viewGrouping === 'ARTICLE' ? displayedGroupedItems.length : displayedItems.length}</strong> {viewGrouping === 'ARTICLE' ? 'artículos' : 'partidas'}
            </span>
          )}

          {/* Batch Progress Bar indicator */}
          <div className="hidden lg:flex items-center gap-1.5 pl-2 border-l border-slate-200">
            <span className="text-[11px] text-slate-500">Avance lote:</span>
            <div className="w-16 h-2 bg-slate-200 rounded-full overflow-hidden">
              <div 
                className="h-full bg-emerald-500 rounded-full transition-all"
                style={{ width: `${kpis.batchProgressPct}%` }}
              />
            </div>
            <span className="text-[11px] font-bold text-slate-700">{kpis.batchProgressPct}%</span>
          </div>
        </div>
      </div>

      {/* Main Table / Cards Content */}
      <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-2.5">
        {(viewGrouping === 'ARTICLE' ? displayedGroupedItems.length : displayedItems.length) === 0 ? (
          <div className="text-center py-16 bg-white rounded-2xl border border-slate-200 p-8 shadow-xs">
            <ClipboardCheck size={48} className="mx-auto text-slate-300 mb-3" />
            <h3 className="text-base font-bold text-slate-800">No hay partidas que coincidan</h3>
            <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto">
              Prueba cambiando la muestra diaria, los filtros de sucursal o estado, o utiliza el buscador para localizar una ubicación específica.
            </p>
          </div>
        ) : viewGrouping === 'ARTICLE' ? (
          /* =========================================================================
             VISTA CONSOLIDADA POR ARTÍCULO (Suma de ubicaciones físicas vs Teórico ERP)
             ========================================================================= */
          displayedGroupedItems.map(group => {
            const diff = group.difference;
            const isMatch = diff === 0;
            const isSurplus = diff > 0;
            const isDeficit = diff < 0;
            const hasPendingEdit = group.locations.some(loc => !!localCounts[loc.key]);
            const isSaved = group.locations.every(loc => savedKeys.has(loc.key) || loc.isCounted);

            return (
              <div 
                key={group.groupKey} 
                className={`bg-white rounded-xl border p-3.5 shadow-xs transition-all ${
                  isDeficit 
                    ? 'border-rose-300 bg-rose-50/20' 
                    : isSurplus 
                    ? 'border-amber-300 bg-amber-50/20' 
                    : group.isCounted 
                    ? 'border-emerald-300 bg-emerald-50/20' 
                    : 'border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                  {/* Left Column: Article Info & Locations list */}
                  <div className="flex-1 min-w-0">
                    {/* Header Tags */}
                    <div className="flex items-center gap-2 flex-wrap mb-1.5">
                      {group.isNoCode ? (
                        <span className="bg-amber-100 text-amber-900 border border-amber-400 font-black text-xs px-2.5 py-1 rounded-md flex items-center gap-1 shadow-2xs">
                          <Tag size={12} className="text-amber-700" /> FÍSICO SIN CÓDIGO
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => useStore.getState().openArticle360(group.articleId)}
                          className="font-mono font-black text-sm text-blue-700 hover:text-blue-900 hover:underline inline-flex items-center gap-1.5 cursor-pointer bg-blue-50/70 hover:bg-blue-100/70 px-2.5 py-1 rounded-md border border-blue-200 shadow-2xs transition-all"
                          title="Abrir Ficha Conectada 360°"
                        >
                          <span>{group.articleId}</span>
                          <span className="text-[9px] font-black bg-blue-600 text-white px-1.5 py-0.2 rounded shadow-2xs">
                            360°
                          </span>
                        </button>
                      )}

                      {/* Locations count badge */}
                      <span className="text-[10px] font-extrabold px-2.5 py-1 rounded-md bg-slate-900 text-white flex items-center gap-1 font-mono shadow-2xs">
                        <MapPin size={11} className="text-blue-400" />
                        <span>{group.locations.length} {group.locations.length === 1 ? 'Ubicación' : 'Ubicaciones en Bodega'}</span>
                      </span>

                      {/* Audit Status Timestamp */}
                      {group.isCounted ? (
                        <span 
                          className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-300 flex items-center gap-1 font-mono shadow-2xs ring-1 ring-emerald-300/60" 
                          title={`Partida verificada en este inventario: ${group.registeredAt ? formatDateTimeDisplay(group.registeredAt) : 'Hoy'}`}
                        >
                          <CheckCircle2 size={11} className="text-emerald-600 shrink-0" />
                          <span>Inventariado: {group.registeredAt ? formatDateTimeDisplay(group.registeredAt) : 'Hoy'}</span>
                        </span>
                      ) : group.registeredAt ? (
                        <span 
                          className="text-[10px] font-medium px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200 flex items-center gap-1 font-mono" 
                          title={`Último inventario registrado: ${formatDateTimeDisplay(group.registeredAt)}`}
                        >
                          <Clock size={10} className="text-slate-400 shrink-0" />
                          <span>Último conteo: {formatDateTimeDisplay(group.registeredAt)}</span>
                        </span>
                      ) : (
                        <span 
                          className="text-[10px] text-slate-400 bg-slate-50 px-2 py-0.5 rounded border border-slate-200 flex items-center gap-1 font-mono"
                          title="Sin fecha de inventario registrada aún"
                        >
                          <Clock size={10} className="text-slate-300 shrink-0" />
                          <span>Sin inventario previo</span>
                        </span>
                      )}

                      {group.isNewFinding && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-purple-100 text-purple-800 border border-purple-300">
                          ✨ Hallazgo en Celda
                        </span>
                      )}
                    </div>

                    {/* Description */}
                    <div className="mb-2">
                      <h4 className="text-xs font-bold text-slate-800 line-clamp-2 leading-snug">
                        {group.articleDescription}
                      </h4>
                      {group.category && (
                        <span className="text-[10px] text-slate-400 font-medium uppercase tracking-wider block mt-0.5">
                          {group.category} {group.provider ? `• Prov: ${group.provider}` : ''}
                        </span>
                      )}
                    </div>

                    {/* Locations breakdown */}
                    <div className="bg-slate-50/90 rounded-xl p-2.5 border border-slate-200 space-y-2 mt-2">
                      <div className="flex items-center justify-between text-[11px] font-bold text-slate-600 px-0.5">
                        <span className="flex items-center gap-1 text-slate-700">
                          <MapPin size={12} className="text-blue-600" />
                          <span>{group.locations.length === 1 ? 'Ubicación física en estantería:' : `Desglose de ubicaciones físicas (${group.locations.length}):`}</span>
                        </span>
                        {group.locations.length > 1 && (
                          <span className="text-slate-500 font-mono text-[10px] bg-white px-2 py-0.5 rounded border border-slate-200 shadow-2xs">
                            Suma física: <strong className="text-blue-700 font-black">{group.totalPhysicalQuantity}</strong> pzas
                          </span>
                        )}
                      </div>

                      <div className={`grid gap-2 ${group.locations.length > 1 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}>
                        {group.locations.map(loc => (
                          <div 
                            key={loc.key} 
                            className="bg-white p-2 rounded-lg border border-slate-200 flex items-center justify-between gap-2 shadow-2xs hover:border-slate-300 transition-colors"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <button
                                  type="button"
                                  onClick={() => handleInspectItemLocation({
                                    key: loc.key,
                                    branchId: currentBranch.id,
                                    branchName: currentBranch.name,
                                    roomId: loc.roomId,
                                    roomName: loc.roomName,
                                    roomLevel: loc.roomLevel,
                                    rackId: loc.rackId,
                                    rackName: loc.rackName,
                                    row: loc.row,
                                    col: loc.col,
                                    cellId: loc.cellId,
                                    barcodeLocation: loc.barcodeLocation,
                                    itemId: loc.itemId,
                                    articleId: group.articleId,
                                    articleDescription: group.articleDescription,
                                    systemQuantity: loc.cellSystemQuantity,
                                    physicalQuantity: loc.physicalQuantity,
                                    isCounted: loc.isCounted,
                                    notes: loc.notes || '',
                                    isNoCode: group.isNoCode,
                                    registeredAt: loc.registeredAt
                                  })}
                                  className="font-extrabold text-[11px] px-2 py-0.5 rounded bg-slate-900 hover:bg-blue-600 text-white flex items-center gap-1 cursor-pointer transition-all active:scale-95 shadow-2xs"
                                  title="Ver celda resaltada en el rack y plano 2D"
                                >
                                  <MapPin size={10} className="text-blue-400" />
                                  <span>{loc.rackName} • F{loc.row + 1}-C{loc.col + 1}</span>
                                  <span className="text-[9px] text-blue-300">↗</span>
                                </button>

                                <span className="text-[10px] font-mono text-slate-500 bg-slate-50 px-1.5 py-0.5 rounded border border-slate-200">
                                  {loc.barcodeLocation}
                                </span>
                              </div>

                              <div className="flex items-center gap-2 mt-1 text-[10px] text-slate-400 font-mono">
                                <span>En celda: <strong className="text-slate-700">{loc.cellSystemQuantity}</strong></span>
                                {loc.registeredAt && (
                                  <span>• {formatDateTimeDisplay(loc.registeredAt)}</span>
                                )}
                              </div>
                            </div>

                            {/* Stepper for this specific location */}
                            <div className="flex items-center border border-slate-300 rounded-lg bg-white overflow-hidden shadow-2xs shrink-0">
                              <button
                                type="button"
                                onClick={() => handleSetPhysicalCount(loc.key, loc.physicalQuantity - 1)}
                                className="w-7 h-7 flex items-center justify-center text-slate-600 hover:bg-slate-100 active:bg-slate-200 transition-colors"
                                title="Restar 1 a esta ubicación"
                              >
                                <Minus size={12} />
                              </button>
                              <input
                                type="number"
                                min="0"
                                value={loc.physicalQuantity}
                                onChange={(e) => handleSetPhysicalCount(loc.key, Math.max(0, Number(e.target.value) || 0))}
                                className="w-11 h-7 text-center text-xs font-black text-slate-900 border-x border-slate-200 focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => handleSetPhysicalCount(loc.key, loc.physicalQuantity + 1)}
                                className="w-7 h-7 flex items-center justify-center text-slate-600 hover:bg-slate-100 active:bg-slate-200 transition-colors"
                                title="Sumar 1 a esta ubicación"
                              >
                                <Plus size={12} />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Middle Column: Comparison (System vs Sum of Physicals) */}
                  <div className="flex items-center gap-3 bg-slate-50 p-2.5 rounded-xl border border-slate-200 shrink-0 self-start lg:self-auto">
                    {/* System Theoretical Quantity */}
                    <div className="text-center px-2">
                      <span className="text-[9px] font-extrabold text-blue-800 uppercase block tracking-wider bg-blue-100/70 px-1.5 py-0.2 rounded border border-blue-200 mb-0.5">
                        Sistema (Teórico)
                      </span>
                      <span className="font-black text-lg text-slate-900" title={`Stock teórico del sistema ERP para ${currentBranch.name}`}>
                        {group.systemTheoreticalQuantity}
                      </span>
                    </div>

                    <ArrowRight size={14} className="text-slate-400 shrink-0" />

                    {/* Sum Physical Total */}
                    <div className="text-center px-2">
                      <span className="text-[9px] font-extrabold text-slate-600 uppercase block tracking-wider bg-slate-200/70 px-1.5 py-0.2 rounded border border-slate-300 mb-0.5">
                        {group.locations.length > 1 ? 'Físico (Suma)' : 'Físico Real'}
                      </span>
                      <span className="font-black text-lg text-indigo-700">
                        {group.totalPhysicalQuantity}
                      </span>
                    </div>

                    {/* Quick Match button */}
                    <button
                      type="button"
                      onClick={() => handleMarkGroupAsMatch(group)}
                      className={`px-2.5 py-1.5 rounded-lg border text-xs font-bold transition-all active:scale-95 flex items-center gap-1 shadow-2xs ${
                        group.isCounted && isMatch
                          ? 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-700 shadow-xs ring-2 ring-emerald-300/50'
                          : 'bg-white hover:bg-emerald-50 text-emerald-700 border-emerald-300'
                      }`}
                      title="Confirmar conteo y registrar fecha y hora actual"
                    >
                      <Check size={14} className={group.isCounted && isMatch ? 'stroke-[2.5]' : ''} />
                      <span className="hidden sm:inline">Coincide</span>
                    </button>

                    {/* Difference Badge */}
                    <div className="min-w-[95px] text-center">
                      <span className="text-[10px] font-bold text-slate-500 uppercase block tracking-wider">
                        Diferencia
                      </span>
                      {isMatch ? (
                        <span className="inline-flex items-center gap-0.5 text-xs font-extrabold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-full border border-emerald-300">
                          <Check size={12} /> Exacto (0)
                        </span>
                      ) : isDeficit ? (
                        <span className="inline-flex items-center gap-0.5 text-xs font-extrabold text-rose-700 bg-rose-100 px-2 py-0.5 rounded-full border border-rose-300">
                          <ArrowDown size={12} /> Faltan {Math.abs(diff)}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-0.5 text-xs font-extrabold text-amber-800 bg-amber-100 px-2 py-0.5 rounded-full border border-amber-300">
                          <ArrowUp size={12} /> Sobran +{diff}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Right Column: Actions (Save All Locations, Reset, Print) */}
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
                    <input
                      type="text"
                      placeholder="Observación de inventario..."
                      value={group.notes}
                      onChange={(e) => {
                        const val = e.target.value;
                        group.locations.forEach(loc => handleSetItemNotes(loc.key, val));
                      }}
                      className="text-xs p-2 border border-slate-200 rounded-lg bg-white placeholder-slate-400 focus:ring-2 focus:ring-blue-500 focus:outline-none flex-1 lg:w-40"
                    />

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        disabled={isReconciling}
                        onClick={() => handleSaveGroupedItem(group)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-black flex items-center justify-center gap-1.5 transition-all shadow-xs active:scale-95 cursor-pointer shrink-0 ${
                          hasPendingEdit
                            ? 'bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white shadow-blue-500/25 ring-2 ring-blue-300 animate-pulse'
                            : (isSaved || group.isCounted)
                            ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300'
                            : 'bg-white hover:bg-slate-100 text-slate-700 border border-slate-300'
                        }`}
                        title="Guardar existencias físicas contadas de todas las ubicaciones en PostgreSQL con fecha de hoy"
                      >
                        <Save size={13} className={hasPendingEdit ? "text-white" : "text-slate-500"} />
                        <span>{hasPendingEdit ? 'Guardar' : (isSaved || group.isCounted) ? 'Guardado' : 'Guardar'}</span>
                      </button>

                      {/* Reset / Restablecer existencias X button */}
                      {(hasPendingEdit || group.isCounted || group.registeredAt || diff !== 0) && (
                        <button
                          type="button"
                          disabled={isReconciling}
                          onClick={() => handleResetGroupedItem(group)}
                          className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg border border-slate-200 hover:border-rose-300 transition-all cursor-pointer shadow-2xs active:scale-95 shrink-0"
                          title="Restablecer existencias físicas de este artículo al teórico del sistema"
                        >
                          <X size={14} className="stroke-[2.5]" />
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          printLocationLabels(group.locations.map(loc => ({
                            barcodeLocation: loc.barcodeLocation,
                            branchName: currentBranch.name,
                            rackName: loc.rackName,
                            row: loc.row + 1,
                            col: loc.col + 1,
                            articleId: group.articleId,
                            articleDescription: group.articleDescription
                          })));
                        }}
                        className="p-2 text-slate-500 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg border border-slate-200 transition-colors shrink-0"
                        title="Imprimir etiquetas Edison Maquinaria para todas las ubicaciones de este artículo"
                      >
                        <Printer size={15} />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })
        ) : (
          /* =========================================================================
             VISTA DESGLOSADA POR CELDA INDIVIDUAL
             ========================================================================= */
          displayedItems.map(item => {
            const diff = item.physicalQuantity - item.systemQuantity;
            const isMatch = diff === 0;
            const isSurplus = diff > 0;
            const isDeficit = diff < 0;
            const art = articleMap.get(item.articleId);
            const theoreticalBranch = getArticleTheoreticalBranchStock(art, currentBranch, item.systemQuantity);

            return (
              <div 
                key={item.key} 
                className={`bg-white rounded-xl border p-3.5 shadow-xs transition-all ${
                  isDeficit 
                    ? 'border-rose-300 bg-rose-50/20' 
                    : isSurplus 
                    ? 'border-amber-300 bg-amber-50/20' 
                    : item.isCounted 
                    ? 'border-emerald-300 bg-emerald-50/20' 
                    : 'border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  {/* Left Column: Location and Article Info */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap mb-1">
                      <button
                        type="button"
                        onClick={() => handleInspectItemLocation(item)}
                        title="Ver en rack y mapa 2D del almacén para ubicarlo físicamente"
                        className="font-extrabold text-xs px-2.5 py-1 rounded-md bg-slate-900 hover:bg-blue-600 text-white flex items-center gap-1.5 transition-all cursor-pointer shadow-xs active:scale-95 group"
                      >
                        <MapPin size={12} className="text-blue-400 group-hover:text-white transition-colors animate-pulse" />
                        <span>{item.rackName} • F{item.row + 1}-C{item.col + 1}</span>
                        <span className="text-[10px] text-blue-300 group-hover:text-white font-medium flex items-center gap-0.5 ml-0.5">
                          Ver rack ↗
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleInspectItemLocation(item)}
                        title="Ver código y posición en el rack"
                        className="text-[10px] font-mono text-slate-600 hover:text-blue-700 bg-slate-100 hover:bg-blue-50 px-2 py-1 rounded border border-slate-200 hover:border-blue-300 transition-colors cursor-pointer flex items-center gap-1"
                      >
                        <span>{item.barcodeLocation}</span>
                      </button>
                      {item.isCounted ? (
                        <span 
                          className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-300 flex items-center gap-1 font-mono shadow-2xs ring-1 ring-emerald-300/60" 
                          title={`Partida verificada en este inventario: ${item.registeredAt ? formatDateTimeDisplay(item.registeredAt) : 'Hoy'}`}
                        >
                          <CheckCircle2 size={11} className="text-emerald-600 shrink-0" />
                          <span>Inventariado: {item.registeredAt ? formatDateTimeDisplay(item.registeredAt) : 'Hoy'}</span>
                        </span>
                      ) : item.registeredAt ? (
                        <span 
                          className="text-[10px] font-medium px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200 flex items-center gap-1 font-mono" 
                          title={`Último inventario registrado: ${formatDateTimeDisplay(item.registeredAt)}`}
                        >
                          <Clock size={10} className="text-slate-400 shrink-0" />
                          <span>Último conteo: {formatDateTimeDisplay(item.registeredAt)}</span>
                        </span>
                      ) : (
                        <span 
                          className="text-[10px] text-slate-400 bg-slate-50 px-2 py-0.5 rounded border border-slate-200 flex items-center gap-1 font-mono"
                          title="Sin fecha de inventario registrada aún"
                        >
                          <Clock size={10} className="text-slate-300 shrink-0" />
                          <span>Sin inventario previo</span>
                        </span>
                      )}
                      {item.isNewFinding && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-purple-100 text-purple-800 border border-purple-300">
                          ✨ Hallazgo en Celda
                        </span>
                      )}
                    </div>

                    {/* Article Details */}
                    {item.isNoCode ? (
                      <div className="mt-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="bg-amber-100 text-amber-900 border border-amber-400 font-black text-[10px] px-2 py-0.5 rounded-full flex items-center gap-1 shadow-2xs">
                            <Tag size={10} className="text-amber-700" /> FÍSICO SIN CÓDIGO
                          </span>
                          <span className="text-xs font-bold text-slate-900">
                            {item.notes || item.articleDescription}
                          </span>
                        </div>
                        <span className="text-[10px] text-amber-800 italic block mt-0.5">
                          Artículo físico en estantería sin código de barras de catálogo
                        </span>
                      </div>
                    ) : (
                      <div className="mt-1">
                        <button
                          type="button"
                          onClick={() => useStore.getState().openArticle360(item.articleId)}
                          className="font-mono font-black text-sm text-blue-700 hover:text-blue-900 hover:underline inline-flex items-center gap-1 cursor-pointer truncate"
                          title="Abrir Ficha Conectada 360°"
                        >
                          <span>{item.articleId}</span>
                          <span className="text-[9px] font-black bg-blue-100 text-blue-700 px-1 py-0.2 rounded border border-blue-200 shadow-2xs">
                            360°
                          </span>
                        </button>
                        <span className="text-xs text-slate-700 font-medium line-clamp-2 leading-snug">
                          {item.articleDescription}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Middle Column: Comparison (System vs Physical) */}
                  <div className="flex items-center gap-3 bg-slate-50 p-2.5 rounded-xl border border-slate-200 shrink-0 self-start lg:self-auto">
                    {/* System Quantity */}
                    <div className="text-center px-2">
                      <span className="text-[10px] font-bold text-slate-500 uppercase block tracking-wider">
                        Sistema
                      </span>
                      <span className="font-black text-base text-slate-800">
                        {item.systemQuantity}
                      </span>
                      {theoreticalBranch > 0 && theoreticalBranch !== item.systemQuantity && (
                        <span className="text-[9px] font-bold text-blue-600 block mt-0.5" title="Teórico total del sistema para esta sucursal">
                          Teórico: {theoreticalBranch}
                        </span>
                      )}
                    </div>

                    <ArrowRight size={14} className="text-slate-400 shrink-0" />

                    {/* Physical Stepper */}
                    <div className="flex items-center border border-slate-300 rounded-lg bg-white overflow-hidden shadow-xs shrink-0">
                      <button
                        type="button"
                        onClick={() => handleSetPhysicalCount(item.key, item.physicalQuantity - 1)}
                        className="w-8 h-8 flex items-center justify-center text-slate-600 hover:bg-slate-100 active:bg-slate-200 transition-colors"
                        title="Restar 1"
                      >
                        <Minus size={14} />
                      </button>

                      <input
                        type="number"
                        min="0"
                        value={item.physicalQuantity}
                        onChange={(e) => handleSetPhysicalCount(item.key, Math.max(0, Number(e.target.value) || 0))}
                        className="w-12 h-8 text-center text-sm font-black text-slate-900 border-x border-slate-200 focus:outline-none"
                      />

                      <button
                        type="button"
                        onClick={() => handleSetPhysicalCount(item.key, item.physicalQuantity + 1)}
                        className="w-8 h-8 flex items-center justify-center text-slate-600 hover:bg-slate-100 active:bg-slate-200 transition-colors"
                        title="Sumar 1"
                      >
                        <Plus size={14} />
                      </button>
                    </div>

                    {/* Quick Match button */}
                    <button
                      type="button"
                      onClick={() => handleMarkAsMatch(item)}
                      className={`px-2.5 py-1.5 rounded-lg border text-xs font-bold transition-all active:scale-95 flex items-center gap-1 shadow-2xs ${
                        item.isCounted && isMatch
                          ? 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-700 shadow-xs ring-2 ring-emerald-300/50'
                          : 'bg-white hover:bg-emerald-50 text-emerald-700 border-emerald-300'
                      }`}
                      title="Confirmar que coincide exactamente con el sistema (registra fecha y hora actual)"
                    >
                      <Check size={14} className={item.isCounted && isMatch ? 'stroke-[2.5]' : ''} />
                      <span className="hidden sm:inline">Coincide</span>
                    </button>

                    {/* Difference Badge */}
                    <div className="min-w-[90px] text-center">
                      <span className="text-[10px] font-bold text-slate-500 uppercase block tracking-wider">
                        Diferencia
                      </span>
                      {isMatch ? (
                        <span className="inline-flex items-center gap-0.5 text-xs font-extrabold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-full border border-emerald-300">
                          <Check size={12} /> Exacto (0)
                        </span>
                      ) : isDeficit ? (
                        <span className="inline-flex items-center gap-0.5 text-xs font-extrabold text-rose-700 bg-rose-100 px-2 py-0.5 rounded-full border border-rose-300">
                          <ArrowDown size={12} /> Faltan {Math.abs(diff)}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-0.5 text-xs font-extrabold text-amber-800 bg-amber-100 px-2 py-0.5 rounded-full border border-amber-300">
                          <ArrowUp size={12} /> Sobran +{diff}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Right Column: Fecha Registro, Notes & Label print */}
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
                    {/* Timestamp / Date picker */}
                    <div 
                      className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs transition-colors shadow-2xs ${
                        item.isCounted 
                          ? 'bg-emerald-50/70 border-emerald-300 text-emerald-900 ring-1 ring-emerald-300/50' 
                          : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300'
                      }`}
                      title="Fecha y hora de registro de inventario (se actualiza automáticamente al marcar si coincide o puedes elegir otra fecha)"
                    >
                      <Calendar size={13} className={item.isCounted ? "text-emerald-600 shrink-0" : "text-slate-400 shrink-0"} />
                      <div className="flex flex-col">
                        <span className="text-[9px] font-black uppercase tracking-wider text-slate-400 leading-none">
                          Fecha Conteo
                        </span>
                        <input
                          type="datetime-local"
                          value={toDateTimeLocalValue(item.registeredAt)}
                          onChange={(e) => handleSetItemDate(item.key, e.target.value)}
                          className="text-[11px] font-mono font-bold text-slate-800 bg-transparent border-0 p-0 focus:ring-0 focus:outline-none cursor-pointer leading-tight"
                        />
                      </div>
                    </div>

                    <input
                      type="text"
                      placeholder="Observación o motivo de diferencia..."
                      value={item.notes}
                      onChange={(e) => handleSetItemNotes(item.key, e.target.value)}
                      className="text-xs p-2 border border-slate-200 rounded-lg bg-white placeholder-slate-400 focus:ring-2 focus:ring-blue-500 focus:outline-none flex-1 lg:w-44"
                    />

                    {/* Individual Row Save Button + Reset X Button */}
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        disabled={isReconciling}
                        onClick={() => handleSaveSingleItem(item)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-black flex items-center justify-center gap-1.5 transition-all shadow-xs active:scale-95 cursor-pointer shrink-0 ${
                          localCounts[item.key]
                            ? 'bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white shadow-blue-500/25 ring-2 ring-blue-300 animate-pulse'
                            : (savedKeys.has(item.key) || item.isCounted)
                            ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300'
                            : 'bg-white hover:bg-slate-100 text-slate-700 border border-slate-300'
                        }`}
                        title="Guardar existencia física contada en PostgreSQL con la fecha de hoy (no modifica el teórico)"
                      >
                        <Save size={13} className={localCounts[item.key] ? "text-white" : "text-slate-500"} />
                        <span>{localCounts[item.key] ? 'Guardar' : (savedKeys.has(item.key) || item.isCounted) ? 'Guardado' : 'Guardar'}</span>
                      </button>

                      {/* Reset / Restablecer existencias X button */}
                      {(localCounts[item.key] !== undefined || item.isCounted || item.registeredAt || item.physicalQuantity !== item.systemQuantity) && (
                        <button
                          type="button"
                          disabled={isReconciling}
                          onClick={() => handleResetItemCount(item)}
                          className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg border border-slate-200 hover:border-rose-300 transition-all cursor-pointer shadow-2xs active:scale-95 shrink-0"
                          title="Restablecer existencias físicas al teórico del sistema (deshacer cambio o prueba)"
                        >
                          <X size={14} className="stroke-[2.5]" />
                        </button>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        printLocationLabels([{
                          barcodeLocation: item.barcodeLocation,
                          branchName: item.branchName,
                          rackName: item.rackName,
                          row: item.row + 1,
                          col: item.col + 1,
                          articleId: item.articleId,
                          articleDescription: item.articleDescription
                        }]);
                      }}
                      className="p-2 text-slate-500 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg border border-slate-200 transition-colors shrink-0"
                      title="Imprimir etiqueta Edison Maquinaria para este artículo"
                    >
                      <Printer size={15} />
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Camera Barcode Scanner Modal */}
      {showCamera && (
        <CameraScanner
          title="Escanear Código de Barras o Ubicación"
          onScan={handleBarcodeScanned}
          onClose={() => setShowCamera(false)}
        />
      )}

      {/* Modal to Register a Physical Finding in a Cell */}
      {showFindingModal && (
        <div className="fixed inset-0 bg-black/60 z-[120] flex items-center justify-center p-4 animate-in fade-in">
          <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full p-5 border border-slate-200 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-indigo-100 text-indigo-700 flex items-center justify-center font-bold">
                  <Plus size={18} />
                </div>
                <h3 className="font-black text-sm text-slate-900">Registrar Hallazgo Físico en Celda</h3>
              </div>
              <button onClick={() => setShowFindingModal(false)} className="text-slate-400 hover:text-slate-600">
                <X size={18} />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              {/* Rack Select */}
              <div>
                <label className="font-bold text-slate-700 block mb-1">Rack:</label>
                <select
                  value={findingRackId}
                  onChange={(e) => {
                    setFindingRackId(e.target.value);
                    setFindingRow(0);
                    setFindingCol(0);
                  }}
                  className="w-full p-2 border border-slate-300 rounded-lg bg-white font-bold"
                >
                  {availableRacks.map(rk => (
                    <option key={rk.id} value={rk.id}>{rk.name} ({rk.roomName})</option>
                  ))}
                </select>
              </div>

              {/* Row & Col Select */}
              {(() => {
                const rk = availableRacks.find(r => r.id === findingRackId);
                const rowsCount = rk?.rows || 4;
                const colsCount = rk?.cols || 4;
                return (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="font-bold text-slate-700 block mb-1">Nivel (Fila):</label>
                      <select
                        value={findingRow}
                        onChange={(e) => setFindingRow(Number(e.target.value))}
                        className="w-full p-2 border border-slate-300 rounded-lg bg-white"
                      >
                        {Array.from({ length: rowsCount }, (_, i) => (
                          <option key={i} value={i}>Fila {i + 1} (F{i + 1})</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="font-bold text-slate-700 block mb-1">Columna:</label>
                      <select
                        value={findingCol}
                        onChange={(e) => setFindingCol(Number(e.target.value))}
                        className="w-full p-2 border border-slate-300 rounded-lg bg-white"
                      >
                        {Array.from({ length: colsCount }, (_, i) => (
                          <option key={i} value={i}>Columna {i + 1} (C{i + 1})</option>
                        ))}
                      </select>
                    </div>
                  </div>
                );
              })()}

              {/* Code or Without Code Toggle */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="font-bold text-slate-700">Artículo / Producto:</label>
                  <button
                    type="button"
                    onClick={() => {
                      setFindingIsNoCode(!findingIsNoCode);
                      if (!findingIsNoCode) setFindingArticleId('SIN-CODIGO');
                      else setFindingArticleId('');
                    }}
                    className={`px-2 py-0.5 rounded text-[10px] font-bold border transition-all ${
                      findingIsNoCode 
                        ? 'bg-amber-500 text-white border-amber-600 shadow-2xs' 
                        : 'bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100'
                    }`}
                  >
                    🏷️ {findingIsNoCode ? 'Sin Código Activado' : 'Marcar Sin Código'}
                  </button>
                </div>

                {!findingIsNoCode && (
                  <input
                    type="text"
                    placeholder="Clave de catálogo (ej. 455B110300)..."
                    value={findingArticleId}
                    onChange={(e) => setFindingArticleId(e.target.value.toUpperCase())}
                    className="w-full p-2 border border-slate-300 rounded-lg uppercase font-mono font-bold"
                  />
                )}
              </div>

              {/* Quantity */}
              <div>
                <label className="font-bold text-slate-700 block mb-1">Cantidad física encontrada:</label>
                <input
                  type="number"
                  min="1"
                  value={findingQuantity}
                  onChange={(e) => setFindingQuantity(Math.max(1, Number(e.target.value) || 1))}
                  className="w-full p-2 border border-slate-300 rounded-lg font-black text-sm"
                />
              </div>

              {/* Notes / Physical Description */}
              <div>
                <label className="font-bold text-slate-700 block mb-1">
                  {findingIsNoCode ? 'Descripción física del artículo:' : 'Nota / Observación del hallazgo:'}
                </label>
                <input
                  type="text"
                  placeholder={findingIsNoCode ? 'Ej. Motor trifásico sin placa, 3 cajas de baleros...' : 'Ej. Encontrado en esquina de celda'}
                  value={findingNotes}
                  onChange={(e) => setFindingNotes(e.target.value)}
                  className="w-full p-2 border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setShowFindingModal(false)}
                className="px-3.5 py-2 border border-slate-300 rounded-xl text-xs font-bold text-slate-700"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleSaveFinding}
                className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold shadow-xs active:scale-95 transition-all"
              >
                Agregar Hallazgo
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Modal to Reconcile / Cuadrar Sistema */}
      {showConfirmReconcile && (
        <div className="fixed inset-0 bg-black/60 z-[120] flex items-center justify-center p-4 animate-in fade-in">
          <div className="bg-white rounded-2xl shadow-2xl max-w-lg w-full p-5 border border-slate-200 space-y-4">
            <div className="flex items-center gap-3 border-b border-slate-200 pb-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                <Save size={22} />
              </div>
              <div>
                <h3 className="font-black text-base text-slate-900">¿Guardar Conteos de Inventario en PostgreSQL?</h3>
                <p className="text-xs text-slate-500">
                  Esta acción guardará los conteos físicos verificados en PostgreSQL con la fecha y hora de hoy en el Kardex y en cada celda.
                </p>
              </div>
            </div>

            <div className="bg-slate-50 rounded-xl p-3 border border-slate-200 space-y-2 text-xs">
              <div className="flex justify-between font-bold text-slate-700">
                <span>Partidas verificadas / contadas en esta sesión:</span>
                <span className="text-emerald-700 text-sm font-black">{Object.keys(localCounts).length + newFindings.length} partidas</span>
              </div>
              {kpis.totalDifferences > 0 ? (
                <>
                  <div className="flex justify-between text-orange-700 font-bold">
                    <span>Discrepancias a conciliar:</span>
                    <span>{kpis.totalDifferences} partidas</span>
                  </div>
                  {kpis.deficit > 0 && (
                    <div className="flex justify-between text-rose-700">
                      <span>🔴 Faltantes a descontar:</span>
                      <span className="font-bold">{kpis.deficit} partidas (-{kpis.deficitUnits} piezas)</span>
                    </div>
                  )}
                  {kpis.surplus > 0 && (
                    <div className="flex justify-between text-amber-700">
                      <span>🟡 Sobrantes a ingresar:</span>
                      <span className="font-bold">{kpis.surplus} partidas (+{kpis.surplusUnits} piezas)</span>
                    </div>
                  )}
                </>
              ) : (
                <div className="text-emerald-700 font-medium">
                  ✔ Las existencias físicas coinciden con el sistema. Se registrará la fecha de verificación de inventario a hoy.
                </div>
              )}
              {newFindings.length > 0 && (
                <div className="flex justify-between text-purple-700">
                  <span>🏷️ Artículos sin código / hallazgos:</span>
                  <span className="font-bold">{newFindings.length} partidas</span>
                </div>
              )}
              <p className="text-[11px] text-slate-500 pt-1 border-t border-slate-200">
                ✔ Todas las partidas y ajustes quedarán documentados automáticamente en la bitácora del <strong>Kardex</strong> con la fecha del día de hoy.
              </p>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={isReconciling}
                onClick={() => setShowConfirmReconcile(false)}
                className="px-4 py-2 border border-slate-300 rounded-xl text-xs font-bold text-slate-700 hover:bg-slate-100 transition-colors"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={isReconciling}
                onClick={handleApplyReconciliation}
                className="px-4 py-2 bg-gradient-to-r from-emerald-600 to-teal-700 hover:from-emerald-700 hover:to-teal-800 text-white rounded-xl text-xs font-black shadow-md flex items-center gap-1.5 active:scale-95 transition-all cursor-pointer"
              >
                {isReconciling ? (
                  <>
                    <RefreshCw size={14} className="animate-spin" />
                    <span>Guardando en PostgreSQL...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 size={15} />
                    <span>Confirmar y Guardar Ahora</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Conciliación de Movimientos Internos */}
      <InternalMovementsReconciliationModal
        isOpen={showInternalMovModal}
        onClose={() => setShowInternalMovModal(false)}
        onReconciliationComplete={() => {
          // Re-trigger layout sync or refresh if needed
        }}
      />

      {/* Modal de Mapeo e Importación de Existencias ERP */}
      {pendingStockFile && stockInspection && (
        <ExcelMappingModal
          file={pendingStockFile}
          inspection={stockInspection}
          onConfirm={handleConfirmDailyStockMapping}
          onCancel={() => {
            setPendingStockFile(null);
            setStockInspection(null);
          }}
        />
      )}
    </div>
  );
};
