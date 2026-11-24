import React, { useMemo, useState, useEffect } from 'react';
import { useStore } from '../store/useStore';
import { 
  Search, Plus, Minus, PackageOpen, ArrowUpDown, Map as MapIcon, 
  Trash2, AlertTriangle, CheckCircle2, Layers, Check, ShieldAlert,
  Camera, LayoutGrid, Table as TableIcon, ChevronDown, ChevronUp, X,
  ChevronsUpDown, ChevronsDownUp, Printer, Clock, ClipboardCheck
} from 'lucide-react';
import { CameraScanner } from './CameraScanner';
import { CODE_STATUS_DEFINITIONS, WAREHOUSE_TYPE_LABELS } from '../utils/codeStatus';
import { printArticleLabel } from '../utils/barcodeGenerator';

interface InventoryListProps {
  onNavigateToMap?: () => void;
}

type SortKey = 'branchName' | 'articleId' | 'description' | 'totalQuantity' | 'locationsCount' | 'theoreticalQuantity' | 'difference';

export const InventoryList: React.FC<InventoryListProps> = ({ onNavigateToMap: _onNavigateToMap }) => {
  const { 
    branches, 
    articles, 
    userBranchScope, 
    updateCellItemQuantity, 
    removeCellItem,
    approvedMultiLocations,
    toggleApproveMultiLocation,
    isMultiLocationApproved
  } = useStore();

  const [searchFilter, setSearchFilter] = useState('');
  const [filterMode, setFilterMode] = useState<'ALL' | 'DUPLICATES' | 'PENDING' | 'MATCH'>('ALL');
  const [duplicatesSubFilter, setDuplicatesSubFilter] = useState<'ALL' | 'PENDING' | 'APPROVED'>('ALL');
  const [sortConfig, setSortConfig] = useState<{ key: SortKey, direction: 'asc' | 'desc' } | null>({ key: 'locationsCount', direction: 'desc' });
  const [columnFilters, setColumnFilters] = useState<Record<string, string>>({});
  
  // Mobile enhancements state
  const [showScanner, setShowScanner] = useState(false);
  const [showKpis, setShowKpis] = useState(true);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  
  // Collapsed items state (set of item keys "branchId-articleId")
  const [collapsedItems, setCollapsedItems] = useState<Set<string>>(new Set());

  // Determine default layout: cards on mobile (< 768px), table on desktop
  const [viewLayout, setViewLayout] = useState<'cards' | 'table'>('cards');

  useEffect(() => {
    const handleResize = () => {
      if (window.innerWidth >= 768) {
        setViewLayout('table');
      } else {
        setViewLayout('cards');
      }
    };
    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  type Location = {
    roomId: string;
    roomName: string;
    roomLevel: number;
    rackId: string;
    rackName: string;
    locationLabel: string;
    quantity: number;
    cellRow: number;
    cellCol: number;
    registeredAt?: string;
  };

  type GroupedItem = {
    branchId: string;
    branchName: string;
    articleId: string;
    description: string;
    codeStatus?: string;
    codeStatusDesc?: string;
    codeStatusObs?: string;
    warehouseType?: string;
    totalQuantity: number;
    theoreticalQuantity: number;
    difference: number;
    locations: Location[];
  };

  // Extract all inventory locations and group them by articleId and branchId
  const inventoryItems: GroupedItem[] = useMemo(() => {
    const articleMap = new Map<string, any>();
    if (articles) {
      for (let i = 0; i < articles.length; i++) {
        articleMap.set(articles[i].id.trim().toUpperCase(), articles[i]);
      }
    }

    const map = new Map<string, GroupedItem>();

    const visibleBranches = userBranchScope 
      ? branches.filter(b => b.id === userBranchScope)
      : branches;

    visibleBranches.forEach(branch => {
      const bName = branch.name.toUpperCase();
      branch.rooms.forEach(room => {
        const processRack = (rack: any) => {
          if (!rack.cells) return;
          rack.cells.forEach((cell: any) => {
            const cellItems = cell.items && cell.items.length > 0 ? cell.items : (cell.articleId ? [{ articleId: cell.articleId, quantity: cell.quantity !== undefined ? Number(cell.quantity) : 0 }] : []);
            cellItems.forEach((item: any) => {
              if (!item.articleId) return;
              const articleData = articleMap.get(item.articleId.trim().toUpperCase());
              const key = `${branch.id}-${item.articleId}`;
              
              if (!map.has(key)) {
                let theoreticalStock = 0;
                if (articleData?.stock) {
                  if (bName.includes('CELAYA') && articleData.stock['CELAYA'] !== undefined) {
                    theoreticalStock = Number(articleData.stock['CELAYA']) || 0;
                  } else if (bName.includes('LEON') && (articleData.stock['BODEGA LEON'] !== undefined || articleData.stock['LEON'] !== undefined)) {
                    theoreticalStock = Number(articleData.stock['BODEGA LEON'] !== undefined ? articleData.stock['BODEGA LEON'] : articleData.stock['LEON']) || 0;
                  } else if ((bName.includes('QUERETARO') || bName.includes('QRO')) && (articleData.stock['BODEGA QRO'] !== undefined || articleData.stock['QRO'] !== undefined)) {
                    theoreticalStock = Number(articleData.stock['BODEGA QRO'] !== undefined ? articleData.stock['BODEGA QRO'] : articleData.stock['QRO']) || 0;
                  } else if (articleData.stock[branch.name] !== undefined) {
                    theoreticalStock = Number(articleData.stock[branch.name]) || 0;
                  } else if (articleData.stock['EXISTENCIA'] !== undefined) {
                    theoreticalStock = Number(articleData.stock['EXISTENCIA']) || 0;
                  }
                }

                map.set(key, {
                  branchId: branch.id,
                  branchName: branch.name,
                  articleId: item.articleId,
                  description: (articleData?.description && articleData.description !== '-' && articleData.description !== item.articleId)
                    ? articleData.description 
                    : (item.notes || articleData?.description || 'Desconocido'),
                  codeStatus: articleData?.codeStatus,
                  codeStatusDesc: articleData?.codeStatusDesc,
                  codeStatusObs: articleData?.codeStatusObs,
                  warehouseType: articleData?.warehouseType,
                  totalQuantity: 0,
                  theoreticalQuantity: theoreticalStock,
                  difference: 0,
                  locations: []
                });
              }
              
              const group = map.get(key)!;
              group.totalQuantity += (item.quantity !== undefined ? Number(item.quantity) : 0);
              group.difference = group.totalQuantity - group.theoreticalQuantity;
              group.locations.push({
                roomId: room.id,
                roomName: room.name,
                roomLevel: room.level || 0,
                rackId: rack.id,
                rackName: rack.name,
                locationLabel: `${rack.name} - F${cell.row + 1} C${cell.col + 1}`,
                quantity: item.quantity !== undefined ? Number(item.quantity) : 0,
                cellRow: cell.row,
                cellCol: cell.col,
                registeredAt: item.registeredAt || cell.registeredAt
              });
            });
          });
        };

        room.areas.forEach(area => area.racks.forEach(processRack));
        room.racks.forEach(processRack);
      });
    });

    return Array.from(map.values());
  }, [branches, articles, userBranchScope]);

  // Statistics
  const duplicateCount = useMemo(() => {
    return inventoryItems.filter(i => i.locations.length > 1).length;
  }, [inventoryItems]);

  const duplicateApprovedCount = useMemo(() => {
    if (!approvedMultiLocations) return 0;
    return inventoryItems.filter(i => {
      if (i.locations.length <= 1) return false;
      const key = `${i.branchId}-${i.articleId.trim().toUpperCase()}`;
      return !!approvedMultiLocations[key];
    }).length;
  }, [inventoryItems, approvedMultiLocations]);

  const duplicatePendingCount = useMemo(() => {
    return Math.max(0, duplicateCount - duplicateApprovedCount);
  }, [duplicateCount, duplicateApprovedCount]);

  const totalPieces = useMemo(() => {
    return inventoryItems.reduce((acc, i) => acc + i.totalQuantity, 0);
  }, [inventoryItems]);

  const totalTheoreticalPieces = useMemo(() => {
    return inventoryItems.reduce((acc, i) => acc + i.theoreticalQuantity, 0);
  }, [inventoryItems]);

  const pendingCount = useMemo(() => {
    return inventoryItems.filter(i => i.totalQuantity < i.theoreticalQuantity).length;
  }, [inventoryItems]);

  const matchCount = useMemo(() => {
    return inventoryItems.filter(i => i.totalQuantity === i.theoreticalQuantity && i.theoreticalQuantity > 0).length;
  }, [inventoryItems]);

  // Filter and sort
  const sortedAndFilteredItems = useMemo(() => {
    let result: GroupedItem[] = inventoryItems;

    // Filter by tab
    if (filterMode === 'DUPLICATES') {
      result = result.filter(i => {
        if (i.locations.length <= 1) return false;
        if (duplicatesSubFilter === 'ALL') return true;
        const key = `${i.branchId}-${i.articleId.trim().toUpperCase()}`;
        const isApproved = !!(approvedMultiLocations && approvedMultiLocations[key]);
        if (duplicatesSubFilter === 'PENDING') return !isApproved;
        if (duplicatesSubFilter === 'APPROVED') return isApproved;
        return true;
      });
    } else if (filterMode === 'PENDING') {
      result = result.filter(i => i.totalQuantity < i.theoreticalQuantity);
    } else if (filterMode === 'MATCH') {
      result = result.filter(i => i.totalQuantity === i.theoreticalQuantity && i.theoreticalQuantity > 0);
    }

    // Apply column filters
    Object.entries(columnFilters).forEach(([key, value]) => {
      if (value) {
        result = result.filter(i => String(i[key as keyof GroupedItem]) === value);
      }
    });

    // Text search
    if (searchFilter.trim()) {
      const lowerFilter = searchFilter.toLowerCase().trim();
      const isDuplicateKeyword = ['repetido', 'repetidos', 'duplicado', 'duplicados', 'multiple', 'multiples'].includes(lowerFilter);
      
      result = result.filter(i => {
        if (isDuplicateKeyword && i.locations.length > 1) return true;
        return (
          i.articleId.toLowerCase().includes(lowerFilter) ||
          i.description.toLowerCase().includes(lowerFilter) ||
          i.branchName.toLowerCase().includes(lowerFilter) ||
          i.locations.some(loc => 
            loc.rackName.toLowerCase().includes(lowerFilter) || 
            loc.roomName.toLowerCase().includes(lowerFilter) ||
            loc.locationLabel.toLowerCase().includes(lowerFilter)
          )
        );
      });
    }

    // Sorting
    if (sortConfig !== null) {
      result = [...result].sort((a: GroupedItem, b: GroupedItem) => {
        if (sortConfig.key === 'locationsCount') {
          const valA = a.locations.length;
          const valB = b.locations.length;
          if (valA < valB) return sortConfig.direction === 'asc' ? -1 : 1;
          if (valA > valB) return sortConfig.direction === 'asc' ? 1 : -1;
          return 0;
        }

        if (a[sortConfig.key] < b[sortConfig.key]) {
          return sortConfig.direction === 'asc' ? -1 : 1;
        }
        if (a[sortConfig.key] > b[sortConfig.key]) {
          return sortConfig.direction === 'asc' ? 1 : -1;
        }
        return 0;
      });
    }

    return result;
  }, [inventoryItems, filterMode, duplicatesSubFilter, approvedMultiLocations, searchFilter, sortConfig, columnFilters]);

  const requestSort = (key: SortKey) => {
    let direction: 'asc' | 'desc' = 'asc';
    if (sortConfig && sortConfig.key === key && sortConfig.direction === 'asc') {
      direction = 'desc';
    }
    setSortConfig({ key, direction });
  };

  const handleRemoveLocation = (item: GroupedItem, loc: Location) => {
    const confirmMsg = `¿Eliminar "${item.articleId}" de la ubicación ${loc.locationLabel} (${loc.roomName})?\n\nEsta celda dejará de tener este artículo registrado.`;
    if (window.confirm(confirmMsg)) {
      removeCellItem(loc.rackId, loc.cellRow, loc.cellCol, item.articleId);
    }
  };

  const uniqueBranches = useMemo(() => {
    const set = new Set<string>();
    inventoryItems.forEach(i => set.add(i.branchName));
    return Array.from(set).sort();
  }, [inventoryItems]);

  const uniqueArticles = useMemo(() => {
    const set = new Set<string>();
    inventoryItems.forEach(i => set.add(i.articleId));
    return Array.from(set).sort();
  }, [inventoryItems]);

  const uniqueDescriptions = useMemo(() => {
    const set = new Set<string>();
    inventoryItems.forEach(i => set.add(i.description));
    return Array.from(set).sort();
  }, [inventoryItems]);

  // Collapse / Expand helpers
  const toggleItemCollapse = (itemKey: string) => {
    setCollapsedItems(prev => {
      const next = new Set(prev);
      if (next.has(itemKey)) {
        next.delete(itemKey);
      } else {
        next.add(itemKey);
      }
      return next;
    });
  };

  const duplicateItemKeys = useMemo(() => {
    return sortedAndFilteredItems
      .filter(i => i.locations.length > 1)
      .map(i => `${i.branchId}-${i.articleId}`);
  }, [sortedAndFilteredItems]);

  const allDuplicatesCollapsed = useMemo(() => {
    if (duplicateItemKeys.length === 0) return false;
    return duplicateItemKeys.every(k => collapsedItems.has(k));
  }, [duplicateItemKeys, collapsedItems]);

  const toggleCollapseAll = () => {
    if (allDuplicatesCollapsed || collapsedItems.size > 0) {
      setCollapsedItems(new Set());
    } else {
      const keysToCollapse = duplicateItemKeys.length > 0 
        ? duplicateItemKeys 
        : sortedAndFilteredItems.map(i => `${i.branchId}-${i.articleId}`);
      setCollapsedItems(new Set(keysToCollapse));
    }
  };

  return (
    <div className="w-full max-w-full h-full p-2 sm:p-4 md:p-8 bg-slate-100 overflow-y-auto overflow-x-hidden pb-36">
      <div className="max-w-7xl mx-auto space-y-2.5 sm:space-y-4 md:space-y-6 w-full max-w-full overflow-x-hidden">
        
        {/* Header and Search */}
        <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-2 sm:gap-4">
          <div className="flex items-center justify-between w-full md:w-auto">
            <div>
              <h1 className="text-base sm:text-2xl md:text-3xl font-black text-slate-800 flex items-center gap-1.5 sm:gap-2">
                <PackageOpen size={22} className="text-blue-600 shrink-0 sm:w-[26px] sm:h-[26px]" />
                <span>Inventario en Ubicaciones</span>
              </h1>
              <p className="text-[10px] sm:text-xs text-slate-500 mt-0.5">
                Auditoría y control de existencias físicas por celda.
              </p>
            </div>

            {/* Mobile Toggle for KPIs */}
            <button
              onClick={() => setShowKpis(!showKpis)}
              className="md:hidden flex items-center gap-1 text-[11px] font-bold text-slate-600 bg-white px-2 py-1 rounded-lg border border-slate-200 shadow-2xs"
            >
              <span>{showKpis ? 'Ocultar' : 'Resumen'}</span>
              {showKpis ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
            </button>
          </div>

          {/* Search Box with Camera Scanner */}
          <div className="bg-white shadow-xs border border-slate-200 rounded-xl p-1.5 sm:p-2 flex items-center w-full md:w-96 gap-1">
            <Search className="text-slate-400 ml-1 shrink-0" size={17} />
            <input 
              type="text" 
              placeholder="Buscar código, rack, 'repetido'..." 
              className="bg-transparent border-none outline-none w-full text-xs sm:text-sm font-medium text-slate-700 placeholder:text-slate-400 px-1"
              value={searchFilter}
              onChange={(e) => setSearchFilter(e.target.value)}
            />
            {searchFilter && (
              <button 
                onClick={() => setSearchFilter('')}
                className="text-xs text-slate-400 hover:text-slate-600 p-1"
                title="Limpiar"
              >
                <X size={14} />
              </button>
            )}
            <button
              onClick={() => setShowScanner(true)}
              className="flex items-center gap-1 bg-blue-50 text-blue-700 hover:bg-blue-100 px-2 py-1 rounded-lg font-bold text-xs transition-colors shrink-0"
              title="Escanear código de barras con la cámara"
            >
              <Camera size={14} />
              <span className="hidden sm:inline">Escanear</span>
            </button>
          </div>
        </div>

        {/* Audit KPI Cards (Collapsible on mobile) */}
        {showKpis && (
          <div className="flex sm:grid sm:grid-cols-3 lg:grid-cols-5 gap-1.5 sm:gap-3 overflow-x-auto no-scrollbar pb-1 snap-x">
            {/* Total Unique Articles */}
            <div 
              onClick={() => setFilterMode('ALL')}
              className={`cursor-pointer p-2 sm:p-3.5 rounded-xl border transition-all shrink-0 min-w-[120px] sm:min-w-0 snap-start ${
                filterMode === 'ALL' 
                  ? 'bg-blue-50/90 border-blue-400 shadow-xs ring-2 ring-blue-400/30' 
                  : 'bg-white border-slate-200 hover:border-slate-300 shadow-2xs'
              }`}
            >
              <div className="flex items-center justify-between mb-0.5">
                <span className="text-[9px] sm:text-xs font-bold text-slate-500 uppercase tracking-wide">
                  En Racks
                </span>
                <Layers size={13} className="text-blue-600 sm:w-[15px] sm:h-[15px]" />
              </div>
              <div className="text-base sm:text-2xl font-black text-slate-800">
                {inventoryItems.length}
              </div>
              <div className="text-[10px] sm:text-[11px] text-slate-500 mt-0.5 truncate">
                Artículos ubicados
              </div>
            </div>

            {/* Total Physical Pieces */}
            <div className="p-2 sm:p-3.5 rounded-xl bg-white border border-slate-200 shadow-2xs shrink-0 min-w-[120px] sm:min-w-0 snap-start">
              <div className="flex items-center justify-between mb-0.5">
                <span className="text-[9px] sm:text-xs font-bold text-slate-500 uppercase tracking-wide">
                  Físico (Racks)
                </span>
                <PackageOpen size={13} className="text-emerald-600 sm:w-[15px] sm:h-[15px]" />
              </div>
              <div className="text-base sm:text-2xl font-black text-emerald-700">
                {totalPieces}
              </div>
              <div className="text-[10px] sm:text-[11px] text-emerald-600 font-medium mt-0.5 truncate">
                Existencia contada
              </div>
            </div>

            {/* Total Theoretical Pieces */}
            <div className="p-2 sm:p-3.5 rounded-xl bg-white border border-slate-200 shadow-2xs shrink-0 min-w-[120px] sm:min-w-0 snap-start">
              <div className="flex items-center justify-between mb-0.5">
                <span className="text-[9px] sm:text-xs font-bold text-slate-500 uppercase tracking-wide">
                  Teórico (Kardex)
                </span>
                <ClipboardCheck size={13} className="text-blue-600 sm:w-[15px] sm:h-[15px]" />
              </div>
              <div className="text-base sm:text-2xl font-black text-blue-700">
                {totalTheoreticalPieces}
              </div>
              <div className="text-[10px] sm:text-[11px] text-blue-600 font-medium mt-0.5 truncate">
                Saldo contable ERP
              </div>
            </div>

            {/* Pending to Count / Place */}
            <div 
              onClick={() => setFilterMode('PENDING')}
              className={`cursor-pointer p-2 sm:p-3.5 rounded-xl border transition-all shrink-0 min-w-[120px] sm:min-w-0 snap-start ${
                filterMode === 'PENDING'
                  ? 'bg-amber-100 border-amber-500 ring-2 ring-amber-400 shadow-sm'
                  : pendingCount > 0
                    ? 'bg-amber-50/80 border-amber-300 hover:border-amber-400 shadow-2xs'
                    : 'bg-white border-slate-200'
              }`}
            >
              <div className="flex items-center justify-between mb-0.5">
                <span className="text-[9px] sm:text-xs font-bold text-amber-800 uppercase tracking-wide flex items-center gap-1">
                  <Clock size={11} className="text-amber-600 sm:w-[12px] sm:h-[12px]" />
                  Por Ubicar
                </span>
                {pendingCount > 0 && (
                  <span className="animate-pulse flex h-1.5 w-1.5 sm:h-2 sm:w-2 rounded-full bg-amber-500" />
                )}
              </div>
              <div className="text-base sm:text-2xl font-black text-amber-700">
                {pendingCount}
              </div>
              <div className="text-[10px] sm:text-[11px] text-amber-700 font-medium mt-0.5 truncate">
                {pendingCount > 0 ? 'Físico < Teórico' : 'Todo ubicado'}
              </div>
            </div>

            {/* Repeated Codes (Auditing Required!) */}
            <div 
              onClick={() => setFilterMode('DUPLICATES')}
              className={`cursor-pointer p-2 sm:p-3.5 rounded-xl border transition-all shrink-0 min-w-[130px] sm:min-w-0 snap-start ${
                duplicateCount > 0 
                  ? filterMode === 'DUPLICATES'
                    ? 'bg-rose-100 border-rose-500 ring-2 ring-rose-400 shadow-sm'
                    : 'bg-rose-50/80 border-rose-200 hover:border-rose-300 shadow-2xs'
                  : 'bg-white border-slate-200'
              }`}
            >
              <div className="flex items-center justify-between mb-0.5">
                <span className="text-[9px] sm:text-xs font-bold text-rose-800 uppercase tracking-wide flex items-center gap-1">
                  <AlertTriangle size={11} className="text-rose-600 sm:w-[12px] sm:h-[12px]" />
                  Repetidos
                </span>
                {duplicatePendingCount > 0 && (
                  <span className="animate-pulse flex h-1.5 w-1.5 sm:h-2 sm:w-2 rounded-full bg-rose-500" />
                )}
              </div>
              <div className="flex items-baseline gap-1.5 flex-wrap">
                <span className={`text-base sm:text-2xl font-black ${duplicateCount > 0 ? 'text-rose-700' : 'text-slate-400'}`}>
                  {duplicateCount}
                </span>
                {duplicateApprovedCount > 0 && (
                  <span className="text-[9px] sm:text-xs font-bold text-emerald-800 bg-emerald-100/90 px-1 py-0.2 rounded border border-emerald-300">
                    {duplicateApprovedCount} OK
                  </span>
                )}
              </div>
              <div className={`text-[10px] sm:text-[11px] mt-0.5 font-bold truncate ${duplicatePendingCount > 0 ? 'text-rose-800' : duplicateCount > 0 ? 'text-emerald-700' : 'text-slate-400'}`}>
                {duplicatePendingCount > 0 
                  ? `${duplicatePendingCount} por auditar` 
                  : duplicateCount > 0 
                    ? '✓ Todos validados' 
                    : 'Todo en orden'}
              </div>
            </div>
          </div>
        )}

        {/* Filter Tabs Bar & Layout Toggle */}
        <div className="flex items-center justify-between flex-wrap gap-2 pt-0.5">
          <div className="flex items-center gap-1 sm:gap-1.5 overflow-x-auto no-scrollbar py-0.5 w-full sm:w-auto shrink-0 pb-0.5">
            <button
              onClick={() => setFilterMode('ALL')}
              className={`shrink-0 flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs sm:text-sm font-bold whitespace-nowrap transition-all ${
                filterMode === 'ALL'
                  ? 'bg-slate-800 text-white shadow-xs'
                  : 'bg-white text-slate-600 hover:bg-slate-200 border border-slate-200'
              }`}
            >
              <span>Todos</span>
              <span className={`px-1.5 py-0.2 rounded-full text-[10px] sm:text-xs ${filterMode === 'ALL' ? 'bg-slate-700 text-slate-200' : 'bg-slate-100 text-slate-600'}`}>
                {inventoryItems.length}
              </span>
            </button>

            <button
              onClick={() => setFilterMode('PENDING')}
              className={`shrink-0 flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs sm:text-sm font-bold whitespace-nowrap transition-all ${
                filterMode === 'PENDING'
                  ? 'bg-amber-600 text-white shadow-xs ring-2 ring-amber-400/50'
                  : pendingCount > 0
                    ? 'bg-amber-50 text-amber-800 hover:bg-amber-100 border border-amber-300'
                    : 'bg-white text-slate-400 border border-slate-200'
              }`}
            >
              <Clock size={13} className={filterMode === 'PENDING' ? 'text-white' : 'text-amber-600'} />
              <span>Por Ubicar</span>
              <span className={`px-1.5 py-0.2 rounded-full text-[10px] sm:text-xs font-black ${
                filterMode === 'PENDING' ? 'bg-amber-700 text-white' : 'bg-amber-200 text-amber-900'
              }`}>
                {pendingCount}
              </span>
            </button>

            <button
              onClick={() => setFilterMode('MATCH')}
              className={`shrink-0 flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs sm:text-sm font-bold whitespace-nowrap transition-all ${
                filterMode === 'MATCH'
                  ? 'bg-emerald-600 text-white shadow-xs ring-2 ring-emerald-400/50'
                  : 'bg-white text-slate-600 hover:bg-slate-50 border border-slate-200'
              }`}
            >
              <CheckCircle2 size={13} className={filterMode === 'MATCH' ? 'text-white' : 'text-emerald-600'} />
              <span>Cuadrados</span>
              <span className={`px-1.5 py-0.2 rounded-full text-[10px] sm:text-xs ${
                filterMode === 'MATCH' ? 'bg-emerald-700 text-white' : 'bg-slate-100 text-slate-600'
              }`}>
                {matchCount}
              </span>
            </button>

            <button
              onClick={() => setFilterMode('DUPLICATES')}
              className={`shrink-0 flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs sm:text-sm font-bold whitespace-nowrap transition-all ${
                filterMode === 'DUPLICATES'
                  ? 'bg-rose-600 text-white shadow-xs ring-2 ring-rose-400/50'
                  : duplicatePendingCount > 0
                    ? 'bg-rose-50 text-rose-800 hover:bg-rose-100 border border-rose-300'
                    : duplicateCount > 0
                    ? 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100 border border-emerald-300'
                    : 'bg-white text-slate-400 border border-slate-200'
              }`}
            >
              <AlertTriangle size={13} className={filterMode === 'DUPLICATES' ? 'text-white' : duplicatePendingCount > 0 ? 'text-rose-600' : 'text-emerald-600'} />
              <span>Repetidos</span>
              <span className={`px-1.5 py-0.2 rounded-full text-[10px] sm:text-xs font-black ${
                filterMode === 'DUPLICATES' 
                  ? 'bg-rose-700 text-white' 
                  : duplicatePendingCount > 0 
                    ? 'bg-rose-200 text-rose-900' 
                    : 'bg-emerald-100 text-emerald-800'
              }`}>
                {duplicatePendingCount > 0 ? `${duplicatePendingCount} pend.` : `${duplicateCount}`}
              </span>
            </button>
          </div>

          {/* Quick Collapse / Expand & View Mode Toggle */}
          <div className="flex items-center justify-between sm:justify-end gap-1.5 sm:gap-2 w-full sm:w-auto">
            {(duplicateCount > 0 || collapsedItems.size > 0) && (
              <button
                type="button"
                onClick={toggleCollapseAll}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all border shadow-2xs active:scale-95 bg-white text-slate-700 hover:bg-slate-50 border-slate-200 cursor-pointer"
                title={allDuplicatesCollapsed || collapsedItems.size > 0 ? "Expandir todas las ubicaciones" : "Colapsar artículos con múltiples ubicaciones"}
              >
                {allDuplicatesCollapsed || collapsedItems.size > 0 ? (
                  <>
                    <ChevronsUpDown size={13} className="text-blue-600" />
                    <span>Expandir ({collapsedItems.size})</span>
                  </>
                ) : (
                  <>
                    <ChevronsDownUp size={13} className="text-amber-600" />
                    <span>Colapsar repetidos</span>
                  </>
                )}
              </button>
            )}

            {/* View Mode Toggle: Cards vs Table */}
            <div className="flex items-center gap-1 bg-white p-0.5 rounded-lg border border-slate-200 shadow-2xs">
              <button
                onClick={() => setViewLayout('cards')}
                className={`flex items-center gap-1 px-2 py-1 rounded text-xs font-bold transition-all ${
                  viewLayout === 'cards' 
                    ? 'bg-blue-600 text-white shadow-2xs' 
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
                title="Vista de Tarjetas (Recomendado para celular)"
              >
                <LayoutGrid size={13} />
                <span>Tarjetas</span>
              </button>
              <button
                onClick={() => setViewLayout('table')}
                className={`flex items-center gap-1 px-2 py-1 rounded text-xs font-bold transition-all ${
                  viewLayout === 'table' 
                    ? 'bg-blue-600 text-white shadow-2xs' 
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
                title="Vista de Tabla completa"
              >
                <TableIcon size={13} />
                <span>Tabla</span>
              </button>
            </div>
          </div>
        </div>

        {/* Sub-filter bar when in DUPLICATES tab */}
        {filterMode === 'DUPLICATES' && duplicateCount > 0 && (
          <div className="flex items-center gap-1.5 sm:gap-2 bg-white p-1.5 sm:p-2 rounded-xl border border-slate-200 shadow-2xs overflow-x-auto no-scrollbar whitespace-nowrap">
            <span className="text-[10px] sm:text-xs font-black text-slate-500 uppercase tracking-wider pl-1 shrink-0">
              Filtro:
            </span>
            <button
              onClick={() => setDuplicatesSubFilter('ALL')}
              className={`shrink-0 px-2.5 py-1 rounded-lg text-xs font-bold transition-all ${
                duplicatesSubFilter === 'ALL' 
                  ? 'bg-slate-800 text-white shadow-2xs' 
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              Todos ({duplicateCount})
            </button>
            <button
              onClick={() => setDuplicatesSubFilter('PENDING')}
              className={`shrink-0 px-2.5 py-1 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 ${
                duplicatesSubFilter === 'PENDING' 
                  ? 'bg-rose-600 text-white shadow-2xs' 
                  : 'bg-rose-50 text-rose-800 hover:bg-rose-100 border border-rose-200'
              }`}
            >
              <AlertTriangle size={12} className={duplicatesSubFilter === 'PENDING' ? 'text-white' : 'text-rose-600'} />
              <span>Pendientes ({duplicatePendingCount})</span>
            </button>
            <button
              onClick={() => setDuplicatesSubFilter('APPROVED')}
              className={`shrink-0 px-2.5 py-1 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 ${
                duplicatesSubFilter === 'APPROVED' 
                  ? 'bg-emerald-600 text-white shadow-2xs' 
                  : 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100 border border-emerald-200'
              }`}
            >
              <CheckCircle2 size={12} className={duplicatesSubFilter === 'APPROVED' ? 'text-white' : 'text-emerald-600'} />
              <span>Validados ({duplicateApprovedCount})</span>
            </button>
          </div>
        )}

        {/* Informational Banner for Duplicate Auditing (Dismissible) */}
        {filterMode === 'DUPLICATES' && duplicateCount > 0 && !bannerDismissed && (
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-2.5 sm:p-3 shadow-2xs flex items-start justify-between gap-2 text-amber-900 text-xs sm:text-sm">
            <div className="flex items-start gap-2 min-w-0">
              <ShieldAlert size={17} className="text-amber-600 shrink-0 mt-0.5" />
              <div className="leading-snug">
                <strong>Auditoría de Ubicaciones Repetidas:</strong> Artículos registrados en 2 o más celdas físicas.
                Si una celda es errónea por doble captura, usa el botón rojo <strong>"Quitar"</strong>.
                Si es legítimo que el artículo esté repartido en varios racks, pulsa <strong>"Está bien"</strong> para validarlo.
              </div>
            </div>
            <button
              onClick={() => setBannerDismissed(true)}
              className="text-amber-700 hover:text-amber-950 p-1 shrink-0"
              title="Cerrar aviso"
            >
              <X size={14} />
            </button>
          </div>
        )}

        {filterMode === 'DUPLICATES' && duplicateCount === 0 && (
          <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 text-emerald-800 text-center text-xs sm:text-sm font-medium flex items-center justify-center gap-2">
            <CheckCircle2 size={16} className="text-emerald-600" />
            <span>¡Excelente! No hay códigos repetidos en múltiples ubicaciones.</span>
          </div>
        )}

        {/* ========================================================================= */}
        {/* MOBILE CARDS VIEW (No horizontal scrolling! Perfect for phone screens)   */}
        {/* ========================================================================= */}
        {viewLayout === 'cards' ? (
          <div className="space-y-3">
            {sortedAndFilteredItems.length === 0 ? (
              <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-slate-500 text-sm">
                {filterMode === 'DUPLICATES' 
                  ? 'No hay artículos duplicados en múltiples ubicaciones.' 
                  : 'No se encontraron artículos con el filtro actual.'}
              </div>
            ) : (
              sortedAndFilteredItems.map((item, idx) => {
                const isDuplicate = item.locations.length > 1;
                const isApproved = isMultiLocationApproved(item.branchId, item.articleId);
                const itemKey = `${item.branchId}-${item.articleId}`;
                const isCollapsed = collapsedItems.has(itemKey);

                return (
                  <div 
                    key={`${item.branchId}-${item.articleId}-${idx}`}
                    className={`rounded-xl border bg-white shadow-xs p-3.5 space-y-2.5 transition-all ${
                      isDuplicate 
                        ? isApproved
                          ? 'border-emerald-300 ring-1 ring-emerald-300/40 bg-emerald-50/15'
                          : 'border-amber-300 ring-1 ring-amber-300/40 bg-amber-50/15' 
                        : 'border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    {/* Top Row: Article Code, Badges, Total Pieces & Collapse Toggle */}
                    <div className="flex items-start justify-between gap-2 pb-2 border-b border-slate-100">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <button
                            type="button"
                            onClick={() => useStore.getState().openArticle360(item.articleId)}
                            className="font-mono font-black text-slate-900 text-base sm:text-lg tracking-tight select-all hover:text-blue-600 hover:underline flex items-center gap-1.5 cursor-pointer text-left"
                            title="Abrir Ficha Conectada 360°"
                          >
                            <span>{item.articleId}</span>
                            <span className="text-[10px] font-black bg-blue-100 text-blue-700 px-1.5 py-0.2 rounded border border-blue-200">
                              360°
                            </span>
                          </button>
                          {item.codeStatus && CODE_STATUS_DEFINITIONS[item.codeStatus] && (
                            <span 
                              className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${CODE_STATUS_DEFINITIONS[item.codeStatus].badgeBg} ${CODE_STATUS_DEFINITIONS[item.codeStatus].badgeBorder}`}
                              title={`${CODE_STATUS_DEFINITIONS[item.codeStatus].label}\nObservaciones: ${CODE_STATUS_DEFINITIONS[item.codeStatus].observations}`}
                            >
                              [{item.codeStatus}] {CODE_STATUS_DEFINITIONS[item.codeStatus].label.split(' ')[0]}
                            </span>
                          )}
                          {item.warehouseType && WAREHOUSE_TYPE_LABELS[item.warehouseType as keyof typeof WAREHOUSE_TYPE_LABELS] && (
                            <span className={`px-1.5 py-0.5 rounded text-[9px] font-semibold border ${WAREHOUSE_TYPE_LABELS[item.warehouseType as keyof typeof WAREHOUSE_TYPE_LABELS].badgeClass}`}>
                              {WAREHOUSE_TYPE_LABELS[item.warehouseType as keyof typeof WAREHOUSE_TYPE_LABELS].icon} {WAREHOUSE_TYPE_LABELS[item.warehouseType as keyof typeof WAREHOUSE_TYPE_LABELS].label.split(' ')[0]}
                            </span>
                          )}
                          {isDuplicate ? (
                            <div className="inline-flex items-center gap-1.5 flex-wrap">
                              {isApproved ? (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => toggleItemCollapse(itemKey)}
                                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-black border transition-all active:scale-95 cursor-pointer ${
                                      isCollapsed 
                                        ? 'bg-emerald-600 text-white border-emerald-700 shadow-2xs' 
                                        : 'bg-emerald-100 text-emerald-900 border-emerald-300'
                                    }`}
                                    title={isCollapsed ? "Ver ubicaciones" : "Ocultar ubicaciones"}
                                  >
                                    <CheckCircle2 size={11} className={isCollapsed ? "text-emerald-100 shrink-0" : "text-emerald-700 shrink-0"} />
                                    <span>{item.locations.length} ubicaciones (OK)</span>
                                    {isCollapsed ? <ChevronDown size={12} /> : <ChevronUp size={12} />}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => toggleApproveMultiLocation(item.branchId, item.articleId)}
                                    className="text-[10px] text-slate-400 hover:text-rose-600 underline font-semibold transition-colors cursor-pointer"
                                    title="Quitar aprobación y volver a auditar"
                                  >
                                    Desmarcar
                                  </button>
                                </>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => toggleItemCollapse(itemKey)}
                                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-black border transition-all active:scale-95 cursor-pointer ${
                                      isCollapsed 
                                        ? 'bg-amber-500 text-white border-amber-600 shadow-2xs' 
                                        : 'bg-amber-100 text-amber-900 border-amber-300'
                                    }`}
                                    title={isCollapsed ? "Ver ubicaciones" : "Ocultar ubicaciones"}
                                  >
                                    <AlertTriangle size={11} className={isCollapsed ? "text-amber-100 shrink-0" : "text-amber-600 shrink-0"} />
                                    <span>{item.locations.length} ubicaciones</span>
                                    {isCollapsed ? <ChevronDown size={12} /> : <ChevronUp size={12} />}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => toggleApproveMultiLocation(item.branchId, item.articleId)}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-white text-emerald-700 border border-emerald-300 hover:bg-emerald-50 active:scale-95 shadow-2xs cursor-pointer transition-all"
                                    title="Aprobar: declarar que es correcto que tenga múltiples ubicaciones"
                                  >
                                    <Check size={11} className="text-emerald-600 font-bold" />
                                    <span>Está bien</span>
                                  </button>
                                </>
                              )}
                            </div>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                              <Check size={10} /> 1 ubicación
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-400 font-medium mt-0.5 flex items-center gap-1">
                          <span>📍 {item.branchName}</span>
                        </div>
                      </div>

                      {/* Total Pieces Badge & Collapse Button */}
                      <div className="shrink-0 flex items-center gap-1.5">
                        <div className="text-right flex flex-col items-end">
                          <span className={`inline-block px-2 py-0.5 rounded-md font-mono font-black text-xs shadow-2xs ${
                            isDuplicate ? 'bg-amber-600 text-white' : 'bg-emerald-800 text-white'
                          }`} title="Cantidad contada en racks físicos">
                            Físico: {item.totalQuantity}
                          </span>
                          <span className="text-[10px] font-mono text-slate-500 mt-0.5" title="Saldo teórico del sistema (Kardex/ERP)">
                            Teórico: <b className="text-blue-700">{item.theoreticalQuantity}</b>
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => toggleItemCollapse(itemKey)}
                          className="p-1 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 active:bg-slate-200 transition-colors cursor-pointer"
                          title={isCollapsed ? "Expandir ubicaciones" : "Colapsar ubicaciones"}
                          aria-label={isCollapsed ? "Expandir ubicaciones" : "Colapsar ubicaciones"}
                        >
                          {isCollapsed ? <ChevronDown size={18} /> : <ChevronUp size={18} />}
                        </button>
                      </div>
                    </div>

                    {/* Article Description */}
                    <div className="text-xs sm:text-sm text-slate-700 bg-slate-50 p-2 rounded-lg border border-slate-100 font-medium leading-relaxed break-words">
                      {item.description}
                    </div>

                    {/* Balance Status Badge */}
                    <div className="flex items-center justify-between text-xs px-1">
                      <span className="text-[11px] text-slate-500 font-medium">Balance con Kardex:</span>
                      {item.totalQuantity === item.theoreticalQuantity ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
                          <Check size={11} className="text-emerald-700" />
                          Cuadrado
                        </span>
                      ) : item.totalQuantity < item.theoreticalQuantity ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300">
                          <Clock size={11} className="text-amber-700" />
                          Faltan {item.theoreticalQuantity - item.totalQuantity} pzas por ubicar
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-100 text-indigo-900 border border-indigo-300">
                          ▲ +{item.totalQuantity - item.theoreticalQuantity} físicas
                        </span>
                      )}
                    </div>

                    {/* Collapsed Bar or Full Locations List */}
                    {isCollapsed ? (
                      <button
                        type="button"
                        onClick={() => toggleItemCollapse(itemKey)}
                        className="w-full text-left p-2.5 rounded-lg border border-dashed border-amber-300 bg-amber-50/70 hover:bg-amber-100/70 active:bg-amber-200/50 transition-all flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <ChevronDown size={15} className="text-amber-600 shrink-0" />
                          <div className="min-w-0">
                            <span className="text-xs font-black text-amber-900 block truncate">
                              {item.locations.length} ubicaciones ocultas
                            </span>
                            <span className="text-[10px] text-slate-500 font-mono block truncate">
                              {item.locations.map(l => l.locationLabel).join(' • ')}
                            </span>
                          </div>
                        </div>
                        <span className="shrink-0 text-[10px] font-black bg-amber-200 text-amber-900 px-2 py-1 rounded-md shadow-2xs">
                          Ver celdas ▾
                        </span>
                      </button>
                    ) : (
                      <div className="space-y-2 pt-0.5">
                        <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 flex items-center justify-between">
                          <span>Ubicaciones Físicas ({item.locations.length})</span>
                          <div className="flex items-center gap-2">
                            {isDuplicate && (
                              <span className="text-amber-600 font-semibold normal-case text-[10px]">
                                ⚠️ Revisar cuál es la real
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => toggleItemCollapse(itemKey)}
                              className="text-slate-500 hover:text-slate-800 text-[10px] font-bold flex items-center gap-0.5 normal-case cursor-pointer"
                            >
                              <ChevronUp size={12} />
                              <span>Ocultar</span>
                            </button>
                          </div>
                        </div>

                      {item.locations.map((loc, lIdx) => (
                        <div 
                          key={lIdx}
                          className={`p-2.5 rounded-lg border flex flex-col gap-2 ${
                            isDuplicate ? 'bg-white border-amber-200 shadow-2xs' : 'bg-blue-50/40 border-blue-100'
                          }`}
                        >
                          {/* Room name & Rack link */}
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex-1 min-w-0">
                              <div className="text-[10px] text-slate-400 font-medium flex items-center gap-1">
                                <span>{loc.roomName}</span>
                                {loc.roomLevel > 0 && (
                                  <span className="bg-slate-200 text-slate-700 px-1 rounded text-[9px]">
                                    Nivel {loc.roomLevel}
                                  </span>
                                )}
                              </div>
                              <button 
                                onClick={() => {
                                  useStore.getState().openRackWithArticleInspection({
                                    rackId: loc.rackId,
                                    articleId: item.articleId,
                                    cellRow: loc.cellRow,
                                    cellCol: loc.cellCol,
                                    branchId: item.branchId,
                                    roomId: loc.roomId,
                                    roomLevel: loc.roomLevel,
                                    locations: item.locations.map(l => ({
                                      rackId: l.rackId,
                                      rackName: l.rackName,
                                      roomName: l.roomName,
                                      roomId: l.roomId,
                                      roomLevel: l.roomLevel,
                                      branchId: item.branchId,
                                      cellRow: l.cellRow,
                                      cellCol: l.cellCol,
                                      quantity: l.quantity,
                                      locationLabel: l.locationLabel
                                    })),
                                    locationIndex: lIdx
                                  });
                                }}
                                className="text-blue-600 hover:text-blue-800 font-bold text-xs sm:text-sm flex items-center gap-1.5 active:scale-95 transition-transform mt-0.5"
                                title="Ir a este Rack en el plano"
                              >
                                <MapIcon size={14} className="text-blue-500 shrink-0" />
                                <span className="underline decoration-blue-300 font-mono">{loc.locationLabel}</span>
                                <span className="text-[9px] bg-blue-100 text-blue-700 font-semibold px-1.5 py-0.2 rounded">
                                  Ver en plano
                                </span>
                              </button>
                            </div>

                            <div className="text-right flex flex-col items-end">
                              <span className="font-mono text-xs sm:text-sm text-slate-700 font-bold">
                                Cant: <span className="font-black text-slate-900">{loc.quantity}</span>
                              </span>
                              {loc.registeredAt && (
                                <span className="text-[10px] text-slate-400 flex items-center gap-1 font-mono mt-0.5" title={`Registrado: ${new Date(loc.registeredAt).toLocaleString()}`}>
                                  <Clock size={10} className="text-slate-400 shrink-0" />
                                  {new Date(loc.registeredAt).toLocaleDateString([], { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                                </span>
                              )}
                            </div>
                          </div>

                          {/* Stepper [-] [+] and Quitar button */}
                          <div className="flex items-center justify-between pt-1.5 border-t border-slate-100">
                            <div className="flex items-center gap-1 bg-slate-100 p-0.5 rounded-lg border border-slate-200">
                              <button 
                                onClick={() => updateCellItemQuantity(loc.rackId, loc.cellRow, loc.cellCol, item.articleId, -1)}
                                className="w-8 h-8 flex items-center justify-center bg-white text-slate-700 active:bg-red-50 active:text-red-600 rounded-md shadow-2xs font-bold transition-colors"
                                title="Descontar 1 pieza"
                              >
                                <Minus size={15} />
                              </button>
                              <span className="w-8 text-center font-mono font-black text-xs text-slate-800">
                                {loc.quantity}
                              </span>
                              <button 
                                onClick={() => updateCellItemQuantity(loc.rackId, loc.cellRow, loc.cellCol, item.articleId, 1)}
                                className="w-8 h-8 flex items-center justify-center bg-white text-slate-700 active:bg-green-50 active:text-green-600 rounded-md shadow-2xs font-bold transition-colors"
                                title="Agregar 1 pieza"
                              >
                                <Plus size={15} />
                              </button>
                            </div>

                            <button 
                              onClick={() => handleRemoveLocation(item, loc)}
                              className="flex items-center gap-1.5 px-3 py-1.5 bg-red-50 hover:bg-red-100 active:bg-red-200 text-red-700 border border-red-200 rounded-lg font-bold text-xs transition-colors shadow-2xs"
                              title="Quitar este artículo de esta celda"
                            >
                              <Trash2 size={13} className="text-red-500" />
                              <span>Quitar celda</span>
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })
          )}
          </div>
        ) : (
          /* ========================================================================= */
          /* DESKTOP TABLE VIEW                                                        */
          /* ========================================================================= */
          <div className="bg-white shadow-xl rounded-xl border border-slate-200 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[850px]">
                <thead>
                  <tr className="bg-slate-800 text-white select-none">
                    {/* Branch */}
                    <th className="p-2.5 md:p-3.5 font-bold text-xs md:text-sm align-top hover:bg-slate-700 transition-colors text-left">
                      <div 
                        className="flex items-center gap-1 md:gap-2 cursor-pointer mb-1.5 select-none"
                        onClick={() => requestSort('branchName')}
                      >
                        <span>Sucursal</span>
                        <ArrowUpDown size={13} className={`${sortConfig?.key === 'branchName' ? 'text-blue-400' : 'text-slate-500'}`} />
                      </div>
                      <select 
                        className="w-full text-slate-800 text-xs font-normal p-1 rounded border border-slate-600 bg-slate-100 mt-1"
                        value={columnFilters['branchName'] || ''}
                        onChange={(e) => setColumnFilters(prev => ({ ...prev, branchName: e.target.value }))}
                      >
                        <option value="">(Todos)</option>
                        {uniqueBranches.map(val => (
                          <option key={val} value={val}>{val}</option>
                        ))}
                      </select>
                    </th>

                    {/* Code */}
                    <th className="p-2.5 md:p-3.5 font-bold text-xs md:text-sm align-top hover:bg-slate-700 transition-colors text-left">
                      <div 
                        className="flex items-center gap-1 md:gap-2 cursor-pointer mb-1.5 select-none"
                        onClick={() => requestSort('articleId')}
                      >
                        <span>Código</span>
                        <ArrowUpDown size={13} className={`${sortConfig?.key === 'articleId' ? 'text-blue-400' : 'text-slate-500'}`} />
                      </div>
                      <select 
                        className="w-full text-slate-800 text-xs font-normal p-1 rounded border border-slate-600 bg-slate-100 mt-1"
                        value={columnFilters['articleId'] || ''}
                        onChange={(e) => setColumnFilters(prev => ({ ...prev, articleId: e.target.value }))}
                      >
                        <option value="">(Todos)</option>
                        {uniqueArticles.map(val => (
                          <option key={val} value={val}>{val}</option>
                        ))}
                      </select>
                    </th>

                    {/* Description */}
                    <th className="p-2.5 md:p-3.5 font-bold text-xs md:text-sm align-top hover:bg-slate-700 transition-colors text-left">
                      <div 
                        className="flex items-center gap-1 md:gap-2 cursor-pointer mb-1.5 select-none"
                        onClick={() => requestSort('description')}
                      >
                        <span>Descripción</span>
                        <ArrowUpDown size={13} className={`${sortConfig?.key === 'description' ? 'text-blue-400' : 'text-slate-500'}`} />
                      </div>
                      <select 
                        className="w-full text-slate-800 text-xs font-normal p-1 rounded border border-slate-600 bg-slate-100 mt-1"
                        value={columnFilters['description'] || ''}
                        onChange={(e) => setColumnFilters(prev => ({ ...prev, description: e.target.value }))}
                      >
                        <option value="">(Todos)</option>
                        {uniqueDescriptions.map(val => (
                          <option key={val} value={val}>{val}</option>
                        ))}
                      </select>
                    </th>

                    {/* Locations Count */}
                    <th 
                      className="p-2.5 md:p-3.5 font-bold text-xs md:text-sm text-left align-top hover:bg-slate-700 transition-colors cursor-pointer select-none"
                      onClick={() => requestSort('locationsCount')}
                      title="Ordenar por cantidad de ubicaciones"
                    >
                      <div className="flex items-center gap-1.5 mb-1.5">
                        <span>Ubicaciones Físicas</span>
                        <ArrowUpDown size={13} className={sortConfig?.key === 'locationsCount' ? 'text-blue-400' : 'text-slate-500'} />
                      </div>
                      <span className="text-[10px] text-slate-300 font-normal">
                        Rack, Fila y Columna
                      </span>
                    </th>

                    {/* Físico */}
                    <th className="p-2.5 md:p-3.5 font-bold text-xs md:text-sm align-top hover:bg-slate-700 transition-colors text-center">
                      <div 
                        className="flex items-center gap-1 md:gap-2 cursor-pointer mb-1.5 select-none justify-center"
                        onClick={() => requestSort('totalQuantity')}
                      >
                        <span>Físico (Racks)</span>
                        <ArrowUpDown size={13} className={`${sortConfig?.key === 'totalQuantity' ? 'text-blue-400' : 'text-slate-500'}`} />
                      </div>
                    </th>

                    {/* Teórico */}
                    <th className="p-2.5 md:p-3.5 font-bold text-xs md:text-sm align-top hover:bg-slate-700 transition-colors text-center">
                      <div 
                        className="flex items-center gap-1 md:gap-2 cursor-pointer mb-1.5 select-none justify-center"
                        onClick={() => requestSort('theoreticalQuantity')}
                      >
                        <span>Teórico (Kardex)</span>
                        <ArrowUpDown size={13} className={`${sortConfig?.key === 'theoreticalQuantity' ? 'text-blue-400' : 'text-slate-500'}`} />
                      </div>
                    </th>

                    {/* Balance */}
                    <th className="p-2.5 md:p-3.5 font-bold text-xs md:text-sm align-top hover:bg-slate-700 transition-colors text-center">
                      <div 
                        className="flex items-center gap-1 md:gap-2 cursor-pointer mb-1.5 select-none justify-center"
                        onClick={() => requestSort('difference')}
                      >
                        <span>Balance</span>
                        <ArrowUpDown size={13} className={`${sortConfig?.key === 'difference' ? 'text-blue-400' : 'text-slate-500'}`} />
                      </div>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {sortedAndFilteredItems.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="p-8 text-center text-slate-500 text-sm">
                        {filterMode === 'DUPLICATES' 
                          ? 'No hay artículos duplicados en múltiples ubicaciones.' 
                          : 'No se encontraron artículos asignados en las ubicaciones con el filtro actual.'}
                      </td>
                    </tr>
                  ) : (
                    sortedAndFilteredItems.map((item, idx) => {
                      const isDuplicate = item.locations.length > 1;
                      const isApproved = isMultiLocationApproved(item.branchId, item.articleId);
                      const itemKey = `${item.branchId}-${item.articleId}`;
                      const isCollapsed = collapsedItems.has(itemKey);

                      return (
                        <tr 
                          key={`${item.branchId}-${item.articleId}-${idx}`} 
                          className={`border-b transition-colors ${
                            isDuplicate 
                              ? isApproved
                                ? 'bg-emerald-50/25 border-emerald-200 border-l-4 border-l-emerald-500 hover:bg-emerald-50/50'
                                : 'bg-amber-50/40 border-amber-200 border-l-4 border-l-amber-500 hover:bg-amber-100/50' 
                              : 'border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          {/* Branch */}
                          <td className="p-2.5 md:p-4 text-xs md:text-sm font-bold text-slate-700 align-top">
                            {item.branchName}
                          </td>

                          {/* Article Code & Duplicate Badge */}
                          <td className="p-2.5 md:p-4 text-xs md:text-sm align-top whitespace-nowrap">
                            <div className="flex flex-col gap-1 items-start">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <button
                                  type="button"
                                  onClick={() => useStore.getState().openArticle360(item.articleId)}
                                  className="font-mono font-black text-slate-900 text-sm md:text-base hover:text-blue-600 hover:underline flex items-center gap-1.5 cursor-pointer text-left"
                                  title="Abrir Ficha Conectada 360°"
                                >
                                  <span>{item.articleId}</span>
                                  <span className="text-[9px] font-black bg-blue-100 text-blue-700 px-1 py-0.2 rounded border border-blue-200">
                                    360°
                                  </span>
                                </button>
                                {item.codeStatus && CODE_STATUS_DEFINITIONS[item.codeStatus] && (
                                  <span 
                                    className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${CODE_STATUS_DEFINITIONS[item.codeStatus].badgeBg} ${CODE_STATUS_DEFINITIONS[item.codeStatus].badgeBorder}`}
                                    title={`${CODE_STATUS_DEFINITIONS[item.codeStatus].label}\nObservaciones: ${CODE_STATUS_DEFINITIONS[item.codeStatus].observations}`}
                                  >
                                    [{item.codeStatus}]
                                  </span>
                                )}
                                {item.warehouseType && WAREHOUSE_TYPE_LABELS[item.warehouseType as keyof typeof WAREHOUSE_TYPE_LABELS] && (
                                  <span className={`px-1.5 py-0.5 rounded text-[9px] font-semibold border ${WAREHOUSE_TYPE_LABELS[item.warehouseType as keyof typeof WAREHOUSE_TYPE_LABELS].badgeClass}`}>
                                    {WAREHOUSE_TYPE_LABELS[item.warehouseType as keyof typeof WAREHOUSE_TYPE_LABELS].icon}
                                  </span>
                                )}
                                <button
                                  type="button"
                                  onClick={() => printArticleLabel({
                                    id: item.articleId,
                                    description: item.description,
                                    branchName: item.branchName
                                  })}
                                  className="text-slate-400 hover:text-blue-600 p-0.5 rounded cursor-pointer transition-colors"
                                  title={`Imprimir Etiqueta Oficial Edison (${item.articleId})`}
                                >
                                  <Printer size={13} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => toggleItemCollapse(itemKey)}
                                  className="text-slate-400 hover:text-slate-700 p-0.5 rounded cursor-pointer transition-colors"
                                  title={isCollapsed ? "Expandir ubicaciones" : "Colapsar ubicaciones"}
                                >
                                  {isCollapsed ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
                                </button>
                              </div>
                              {isDuplicate ? (
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  {isApproved ? (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => toggleItemCollapse(itemKey)}
                                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-black border transition-all cursor-pointer active:scale-95 ${
                                          isCollapsed 
                                            ? 'bg-emerald-600 text-white border-emerald-700 shadow-2xs' 
                                            : 'bg-emerald-100 text-emerald-900 border-emerald-300'
                                        }`}
                                        title={isCollapsed ? "Ver ubicaciones" : "Ocultar ubicaciones"}
                                      >
                                        <CheckCircle2 size={11} className={isCollapsed ? "text-emerald-100" : "text-emerald-700"} />
                                        <span>{item.locations.length} ubicaciones (OK)</span>
                                        {isCollapsed ? <ChevronDown size={11} /> : <ChevronUp size={11} />}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => toggleApproveMultiLocation(item.branchId, item.articleId)}
                                        className="text-[10px] text-slate-400 hover:text-rose-600 underline font-semibold transition-colors cursor-pointer"
                                        title="Quitar aprobación y volver a auditar"
                                      >
                                        Desmarcar
                                      </button>
                                    </>
                                  ) : (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => toggleItemCollapse(itemKey)}
                                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-black border transition-all cursor-pointer active:scale-95 ${
                                          isCollapsed 
                                            ? 'bg-amber-500 text-white border-amber-600 shadow-2xs' 
                                            : 'bg-amber-100 text-amber-800 border-amber-300'
                                        }`}
                                        title={isCollapsed ? "Ver ubicaciones" : "Ocultar ubicaciones"}
                                      >
                                        <AlertTriangle size={11} className={isCollapsed ? "text-amber-100" : "text-amber-600"} />
                                        <span>{item.locations.length} ubicaciones</span>
                                        {isCollapsed ? <ChevronDown size={11} /> : <ChevronUp size={11} />}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => toggleApproveMultiLocation(item.branchId, item.articleId)}
                                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-white text-emerald-700 border border-emerald-300 hover:bg-emerald-50 active:scale-95 shadow-2xs cursor-pointer transition-all"
                                        title="Aprobar: declarar que es correcto que tenga múltiples ubicaciones"
                                      >
                                        <Check size={11} className="text-emerald-600 font-bold" />
                                        <span>Está bien</span>
                                      </button>
                                    </>
                                  )}
                                </div>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                  <Check size={10} /> 1 ubicación
                                </span>
                              )}
                            </div>
                          </td>

                          {/* Description */}
                          <td className="p-2.5 md:p-4 text-xs md:text-sm text-slate-600 align-top max-w-xs">
                            {item.description}
                          </td>

                          {/* Physical Locations List with Actions */}
                          <td className="p-2.5 md:p-4 align-top">
                            {isCollapsed ? (
                              <div className="flex items-center justify-between p-2 rounded-lg bg-amber-50/80 border border-dashed border-amber-300 gap-2">
                                <div className="flex items-center gap-2 min-w-0 text-xs">
                                  <ChevronDown size={14} className="text-amber-600 shrink-0" />
                                  <span className="font-bold text-amber-900 shrink-0">
                                    {item.locations.length} ubicaciones ocultas:
                                  </span>
                                  <span className="text-slate-600 font-mono text-[11px] truncate">
                                    {item.locations.map(l => l.locationLabel).join(' • ')}
                                  </span>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => toggleItemCollapse(itemKey)}
                                  className="shrink-0 text-xs font-black text-amber-900 bg-amber-200 hover:bg-amber-300 px-2.5 py-1 rounded-md flex items-center gap-1 transition-colors cursor-pointer shadow-2xs"
                                >
                                  <span>Expandir</span>
                                  <ChevronDown size={13} />
                                </button>
                              </div>
                            ) : (
                              <div className="flex flex-col gap-2">
                                {item.locations.length > 1 && (
                                  <div className="flex items-center justify-between gap-2 pb-1 border-b border-slate-100">
                                    {isApproved ? (
                                      <span className="text-[11px] font-bold text-emerald-800 bg-emerald-100 border border-emerald-300 px-2 py-0.5 rounded flex items-center gap-1 shadow-2xs">
                                        <CheckCircle2 size={12} className="text-emerald-600" />
                                        <span>Multi-ubicación aprobada (OK)</span>
                                      </span>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => toggleApproveMultiLocation(item.branchId, item.articleId)}
                                        className="text-[11px] font-bold text-emerald-700 hover:text-emerald-900 bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 px-2.5 py-0.5 rounded flex items-center gap-1 shadow-2xs transition-all cursor-pointer active:scale-95"
                                        title="Declarar como correcto que este artículo esté en varias celdas"
                                      >
                                        <Check size={12} className="text-emerald-600" />
                                        <span>Aprobar: Está bien en varias celdas</span>
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => toggleItemCollapse(itemKey)}
                                      className="text-[11px] font-bold text-slate-500 hover:text-slate-800 flex items-center gap-0.5 cursor-pointer ml-auto"
                                      title="Colapsar las celdas de este artículo"
                                    >
                                      <ChevronUp size={12} />
                                      <span>Colapsar celdas</span>
                                    </button>
                                  </div>
                                )}
                                {item.locations.map((loc, lIdx) => (
                                  <div 
                                    key={lIdx} 
                                    className={`flex flex-col sm:flex-row sm:items-center justify-between p-2 rounded-lg border gap-2 ${
                                      isDuplicate 
                                        ? 'bg-white border-amber-200 shadow-xs' 
                                        : 'bg-blue-50/50 border-blue-100'
                                    }`}
                                  >
                                    {/* Location details & Map navigation */}
                                    <div className="flex-1 min-w-0">
                                      <div className="flex items-center gap-1.5 text-[10px] md:text-xs text-slate-500 mb-0.5">
                                        <span className="font-semibold text-slate-600">{loc.roomName}</span>
                                        {loc.roomLevel > 0 && (
                                          <span className="bg-slate-200 text-slate-700 px-1 rounded text-[9px]">
                                            Nivel {loc.roomLevel}
                                          </span>
                                        )}
                                      </div>
                                      <button 
                                        className="text-blue-600 hover:text-blue-800 hover:underline flex items-center gap-1.5 font-bold whitespace-nowrap text-xs md:text-sm group"
                                        onClick={() => {
                                          useStore.getState().openRackWithArticleInspection({
                                            rackId: loc.rackId,
                                            articleId: item.articleId,
                                            cellRow: loc.cellRow,
                                            cellCol: loc.cellCol,
                                            branchId: item.branchId,
                                            roomId: loc.roomId,
                                            roomLevel: loc.roomLevel,
                                            locations: item.locations.map(l => ({
                                              rackId: l.rackId,
                                              rackName: l.rackName,
                                              roomName: l.roomName,
                                              roomId: l.roomId,
                                              roomLevel: l.roomLevel,
                                              branchId: item.branchId,
                                              cellRow: l.cellRow,
                                              cellCol: l.cellCol,
                                              quantity: l.quantity,
                                              locationLabel: l.locationLabel
                                            })),
                                            locationIndex: lIdx
                                          });
                                        }}
                                        title="Ir a este Rack en el plano"
                                      >
                                        <MapIcon size={13} className="text-blue-500 group-hover:scale-110 transition-transform" />
                                        <span>{loc.locationLabel}</span>
                                      </button>
                                    </div>

                                    {/* Controls: Quantity, Stepper, and Remove */}
                                    <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0 pt-1 sm:pt-0 border-t sm:border-t-0 border-slate-100">
                                      <div className="flex flex-col sm:items-end">
                                        <span className="font-mono font-bold text-slate-700 text-xs md:text-sm">
                                          Cant: {loc.quantity}
                                        </span>
                                        {loc.registeredAt && (
                                          <span className="text-[10px] text-slate-400 flex items-center gap-1 font-mono" title={`Registrado: ${new Date(loc.registeredAt).toLocaleString()}`}>
                                            <Clock size={10} className="text-slate-400 shrink-0" />
                                            {new Date(loc.registeredAt).toLocaleDateString([], { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                                          </span>
                                        )}
                                      </div>

                                      {/* Stepper */}
                                      <div className="flex items-center gap-0.5 bg-slate-50 p-0.5 rounded border border-slate-200">
                                        <button 
                                          onClick={() => updateCellItemQuantity(loc.rackId, loc.cellRow, loc.cellCol, item.articleId, -1)}
                                          className="w-6 h-6 flex items-center justify-center bg-white text-slate-600 hover:bg-red-50 hover:text-red-600 rounded transition-colors"
                                          title="Descontar 1 pieza"
                                        >
                                          <Minus size={13} />
                                        </button>
                                        <button 
                                          onClick={() => updateCellItemQuantity(loc.rackId, loc.cellRow, loc.cellCol, item.articleId, 1)}
                                          className="w-6 h-6 flex items-center justify-center bg-white text-slate-600 hover:bg-green-50 hover:text-green-600 rounded transition-colors"
                                          title="Agregar 1 pieza"
                                        >
                                          <Plus size={13} />
                                        </button>
                                      </div>

                                      {/* Quick Delete Location Button */}
                                      <button 
                                        onClick={() => handleRemoveLocation(item, loc)}
                                        className="flex items-center gap-1 px-2 py-1 bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 rounded font-bold text-xs transition-colors shadow-2xs"
                                        title="Quitar este artículo de esta celda"
                                      >
                                        <Trash2 size={12} className="text-red-500" />
                                        <span>Quitar</span>
                                      </button>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </td>

                          {/* Físico (Racks) */}
                          <td className="p-2.5 md:p-4 text-center align-top">
                            <span className={`inline-block px-2.5 py-1 rounded-lg font-mono font-black text-sm shadow-xs ${
                              isDuplicate 
                                ? 'bg-amber-700 text-white' 
                              : 'bg-emerald-800 text-white'
                            }`}>
                              {item.totalQuantity}
                            </span>
                          </td>

                          {/* Teórico (Kardex/ERP) */}
                          <td className="p-2.5 md:p-4 text-center align-top">
                            <span className="inline-block px-2.5 py-1 rounded-lg font-mono font-black text-sm bg-blue-50 text-blue-900 border border-blue-200">
                              {item.theoreticalQuantity}
                            </span>
                          </td>

                          {/* Diferencia / Estatus */}
                          <td className="p-2.5 md:p-4 text-center align-top whitespace-nowrap">
                            {item.totalQuantity === item.theoreticalQuantity ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
                                <Check size={13} className="text-emerald-700" />
                                Cuadrado
                              </span>
                            ) : item.totalQuantity < item.theoreticalQuantity ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold bg-amber-100 text-amber-900 border border-amber-300" title={`Faltan ${item.theoreticalQuantity - item.totalQuantity} pzas por contar o acomodar en racks`}>
                                <Clock size={13} className="text-amber-700" />
                                Faltan {item.theoreticalQuantity - item.totalQuantity}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold bg-indigo-100 text-indigo-900 border border-indigo-300" title={`Excedente físico de ${item.totalQuantity - item.theoreticalQuantity} pzas respecto al Kardex`}>
                                ▲ +{item.totalQuantity - item.theoreticalQuantity}
                              </span>
                            )}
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

      </div>

      {/* Camera Scanner Modal for Barcode Scanning */}
      {showScanner && (
        <CameraScanner
          title="Escanear Código para Buscar en Inventario"
          onScan={(code) => {
            setSearchFilter(code);
            setShowScanner(false);
          }}
          onClose={() => setShowScanner(false)}
        />
      )}
    </div>
  );
};


