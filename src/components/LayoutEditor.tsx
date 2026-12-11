import React, { useRef, useState, useMemo, useCallback } from 'react';
import { Stage, Layer, Rect, Text, Group, Transformer } from 'react-konva';
import { useStore } from '../store/useStore';
import { useAnalyzerStore } from '../store/useAnalyzerStore';
import { computeRackFillProps } from '../utils/rackColors';
import { ZoomIn, ZoomOut } from 'lucide-react';
import { UndoRedoControls } from './UndoRedoControls';


export const LayoutEditor: React.FC = () => {
  const { branches, activeBranchId, selectedShapeIds, setSelectedShapeId, searchQuery, articles, isEditMode, activeLevel, currentUserRole, viewMode, targetNavCADLocation } = useStore();
  const isAdmin = currentUserRole === 'ADMIN';
  const inventoryRecords = useAnalyzerStore(state => state.inventoryRecords);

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

  const getRackProps = (rack: any) => {
    return computeRackFillProps(
      rack,
      viewMode,
      articleMap,
      inventoryRecords,
      maxExits,
      searchQuery,
      selectedShapeIds
    );
  };

  const branch = branches.find(b => b.id === activeBranchId);

  const containerRef = useRef<HTMLDivElement>(null);
  const [dimensions, setDimensions] = useState({ width: window.innerWidth - 384, height: window.innerHeight });
  const [stageScale, setStageScale] = useState(window.innerWidth < 768 ? 0.3 : 1);
  const [stagePos, setStagePos] = useState({ x: window.innerWidth < 768 ? 20 : 50, y: window.innerWidth < 768 ? 140 : 50 }); // Start slightly offset to see room border and clear mobile toolbar
  const [hasAutoZoomedInit, setHasAutoZoomedInit] = useState(false);
  const [selectionRect, setSelectionRect] = useState<{ x1: number, y1: number, x2: number, y2: number } | null>(null);

  const getRelativePointerPosition = (node: any) => {
    const transform = node.getAbsoluteTransform().copy();
    transform.invert();
    const pos = node.getStage().getPointerPosition();
    return transform.point(pos);
  };

  const handleStageMouseDown = (e: any) => {
    // If we click on an empty area AND we hold Ctrl, start selection
    const clickedOnEmpty = e.target === e.target.getStage() || e.target.id() === 'branch-bg';
    if (clickedOnEmpty) {
      if (e.evt.ctrlKey || e.evt.metaKey || e.evt.shiftKey) {
        // Start selection
        e.target.getStage().draggable(false);
        const pos = getRelativePointerPosition(layerRef.current);
        if (pos) {
          setSelectionRect({ x1: pos.x, y1: pos.y, x2: pos.x, y2: pos.y });
        }
      } else {
        useStore.getState().setSelectedShapeId(null);
        e.target.getStage().draggable(true);
      }
    }
  };

  const handleStageMouseMove = () => {
    if (selectionRect && layerRef.current) {
      const pos = getRelativePointerPosition(layerRef.current);
      if (pos) {
        setSelectionRect(prev => prev ? { ...prev, x2: pos.x, y2: pos.y } : null);
      }
    }
  };

  const handleStageMouseUp = (e: any) => {
    if (selectionRect && layerRef.current) {
      const stage = e.target.getStage();
      stage.draggable(true);
      
      const box = {
        x: Math.min(selectionRect.x1, selectionRect.x2),
        y: Math.min(selectionRect.y1, selectionRect.y2),
        width: Math.abs(selectionRect.x1 - selectionRect.x2),
        height: Math.abs(selectionRect.y1 - selectionRect.y2),
      };

      if (box.width > 5 && box.height > 5 && branch) {
        const newSelectedIds: string[] = [];
        
        // Find all shapes that intersect with the box
        // We will check all Racks, Areas, and Rooms.
        const allSelectableIds: string[] = [];
        branch.rooms.forEach(r => {
           allSelectableIds.push(r.id);
           r.areas.forEach(a => {
              allSelectableIds.push(a.id);
              a.racks.forEach(rk => allSelectableIds.push(rk.id));
           });
           r.racks.forEach(rk => allSelectableIds.push(rk.id));
        });

        allSelectableIds.forEach(id => {
           const node = layerRef.current.findOne(`#${id}`);
           if (node) {
             const nodeRect = node.getClientRect({ relativeTo: layerRef.current });
             // Check intersection
             if (!(
                nodeRect.x > box.x + box.width ||
                nodeRect.x + nodeRect.width < box.x ||
                nodeRect.y > box.y + box.height ||
                nodeRect.y + nodeRect.height < box.y
             )) {
               newSelectedIds.push(id);
             }
           }
        });

        useStore.getState().setSelectedShapeIds(newSelectedIds);
      }
      setSelectionRect(null);
    }
  };

  React.useEffect(() => {
    if (!branch || !containerRef.current || hasAutoZoomedInit) return;
    const cw = containerRef.current.clientWidth;
    const ch = containerRef.current.clientHeight;
    if (cw === 0 || ch === 0) return;
    
    const bWidth = branch.width || 2000;
    const bHeight = branch.height || 1500;
    
    // Calculate scale to fit with a bit of padding (0.9)
    const fitScale = Math.min(cw / bWidth, ch / bHeight) * 0.9;
    setStageScale(fitScale);
    
    // Center it
    setStagePos({
      x: (cw - bWidth * fitScale) / 2,
      y: (ch - bHeight * fitScale) / 2
    });
    setHasAutoZoomedInit(true);
  }, [branch, hasAutoZoomedInit, dimensions]);

  const prevSearchQueryRef = useRef(searchQuery);

  // Auto zoom on search match
  React.useEffect(() => {
    const prevQuery = prevSearchQueryRef.current;
    prevSearchQueryRef.current = searchQuery;

    if (!branch) return;

    const trimmedQuery = (searchQuery || '').trim();

    // If search was active and is now cleared, deselect rack
    if (!trimmedQuery) {
      if (prevQuery && prevQuery.trim()) {
        setSelectedShapeId(null);
      }
      return;
    }

    const q = trimmedQuery.toLowerCase();

    const checkRackMatch = (rack: any) => {
      let hasMatch = false;
      rack.cells?.forEach((cell: any) => {
        const items = cell.items && cell.items.length > 0 ? cell.items : (cell.articleId ? [{ articleId: cell.articleId }] : []);
        items.forEach((item: any) => {
          if (item.articleId && item.articleId.toLowerCase().includes(q)) {
            hasMatch = true;
          }
          const art = articleMap.get(item.articleId?.trim().toUpperCase());
          if (art && art.description && art.description.toLowerCase().includes(q)) {
            hasMatch = true;
          }
        });
      });
      return hasMatch;
    };

    const getRackAbsCoords = (r: any, rack: any) => {
      let absX = (r.x || 50);
      let absY = (r.y || 50);
      const parentArea = r.areas.find((a: any) => a.racks.some((ar: any) => ar.id === rack.id));
      if (parentArea) {
        absX += parentArea.x;
        absY += parentArea.y;
      }
      absX += rack.x;
      absY += rack.y;
      return { absX, absY };
    };

    let targetRack: any = null;
    let targetRoom: any = null;
    let targetRackAbsX = 0;
    let targetRackAbsY = 0;

    // 1. Check if the currently selected rack still matches
    if (selectedShapeIds && selectedShapeIds.length > 0) {
      const currentSelectedId = selectedShapeIds[selectedShapeIds.length - 1];
      for (const r of branch.rooms) {
        const allRacks = [...r.racks];
        r.areas.forEach(a => allRacks.push(...a.racks));
        const matched = allRacks.find(rk => rk.id === currentSelectedId);
        if (matched && checkRackMatch(matched)) {
          targetRack = matched;
          targetRoom = r;
          const coords = getRackAbsCoords(r, matched);
          targetRackAbsX = coords.absX;
          targetRackAbsY = coords.absY;
          break;
        }
      }
    }

    // 2. Search other racks on current activeLevel
    if (!targetRack) {
      for (const r of branch.rooms.filter(room => (room.level || 0) === activeLevel)) {
        const allRacks = [...r.racks];
        r.areas.forEach(a => allRacks.push(...a.racks));
        for (const rack of allRacks) {
          if (checkRackMatch(rack)) {
            targetRack = rack;
            targetRoom = r;
            const coords = getRackAbsCoords(r, rack);
            targetRackAbsX = coords.absX;
            targetRackAbsY = coords.absY;
            break;
          }
        }
        if (targetRack) break;
      }
    }

    // 3. Search racks on other levels
    if (!targetRack) {
      for (const r of branch.rooms.filter(room => (room.level || 0) !== activeLevel)) {
        const allRacks = [...r.racks];
        r.areas.forEach(a => allRacks.push(...a.racks));
        for (const rack of allRacks) {
          if (checkRackMatch(rack)) {
            targetRack = rack;
            targetRoom = r;
            const coords = getRackAbsCoords(r, rack);
            targetRackAbsX = coords.absX;
            targetRackAbsY = coords.absY;
            break;
          }
        }
        if (targetRack) break;
      }
    }

    if (targetRack) {
      if (targetRoom && (targetRoom.level || 0) !== activeLevel) {
        useStore.getState().setActiveLevel(targetRoom.level || 0);
      }

      const isAlreadySelected = selectedShapeIds && selectedShapeIds.length === 1 && selectedShapeIds[0] === targetRack.id;
      if (!isAlreadySelected) {
        const newScale = 1.2;
        setStageScale(newScale);
        
        const viewportW = containerRef.current ? containerRef.current.clientWidth : window.innerWidth;
        const viewportH = containerRef.current ? containerRef.current.clientHeight : window.innerHeight;
        
        setStagePos({
          x: (viewportW / 2) - (targetRackAbsX * newScale),
          y: (viewportH / 2) - (targetRackAbsY * newScale)
        });
        
        setSelectedShapeId(targetRack.id);
      }
    } else {
      // No match found: deselect rack in which match was previously approximated
      setSelectedShapeId(null);
    }
  }, [searchQuery, branch, activeLevel, articles]);

  // Direct CAD Navigation to focused Rack from Article360Modal or any table
  React.useEffect(() => {
    if (!targetNavCADLocation || !branch) return;
    const { rackId, roomId, level } = targetNavCADLocation;

    if (level !== undefined && level !== activeLevel) {
      useStore.getState().setActiveLevel(level);
    }
    if (roomId) {
      useStore.getState().setActiveRoom(roomId);
    }

    for (const r of branch.rooms) {
      const allRacks = [...r.racks];
      r.areas.forEach(a => allRacks.push(...a.racks));
      const foundRack = allRacks.find(rk => rk.id === rackId);
      if (foundRack) {
        let absX = r.x || 50;
        let absY = r.y || 50;
        const parentArea = r.areas.find(a => a.racks.some(ar => ar.id === rackId));
        if (parentArea) {
          absX += parentArea.x;
          absY += parentArea.y;
        }
        absX += foundRack.x;
        absY += foundRack.y;

        const newScale = 1.3;
        setStageScale(newScale);
        const viewportW = containerRef.current ? containerRef.current.clientWidth : window.innerWidth;
        const viewportH = containerRef.current ? containerRef.current.clientHeight : window.innerHeight;

        setStagePos({
          x: (viewportW / 2) - (absX * newScale),
          y: (viewportH / 2) - (absY * newScale)
        });

        setSelectedShapeId(rackId);
        break;
      }
    }
  }, [targetNavCADLocation, branch, activeLevel]);

  // Keyboard navigation
  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // No interferir con campos de texto, inputs, textareas, selects o elementos editables
      const target = e.target as HTMLElement | null;
      const tagName = target?.tagName?.toLowerCase();
      if (
        tagName === 'input' ||
        tagName === 'textarea' ||
        tagName === 'select' ||
        tagName === 'button' ||
        target?.isContentEditable ||
        target?.getAttribute('contenteditable') === 'true' ||
        Boolean(target?.closest('input, textarea, select, button, [contenteditable="true"], [contenteditable=""]'))
      ) {
        return;
      }

      const activeEl = document.activeElement as HTMLElement | null;
      const activeTag = activeEl?.tagName?.toLowerCase();
      if (
        activeTag === 'input' ||
        activeTag === 'textarea' ||
        activeTag === 'select' ||
        activeTag === 'button' ||
        activeEl?.isContentEditable ||
        activeEl?.getAttribute('contenteditable') === 'true' ||
        Boolean(activeEl?.closest('input, textarea, select, button, [contenteditable="true"], [contenteditable=""]'))
      ) {
        return;
      }

      // No interferir si el usuario está interactuando con modales, ventanas emergentes o diálogos
      if (
        Boolean(target?.closest('[role="dialog"], .modal-backdrop, [data-modal], .fixed')) ||
        Boolean(document.querySelector('[role="dialog"], .modal-backdrop, [data-modal]'))
      ) {
        return;
      }

      const PAN_STEP = 50;
      if (e.code === 'Space') {
        e.preventDefault();
        setStagePos({ x: 50, y: 50 }); // Center/Reset
        setStageScale(1);
      } else if (e.code === 'ArrowUp') {
        e.preventDefault();
        setStagePos(p => ({ ...p, y: p.y + PAN_STEP }));
      } else if (e.code === 'ArrowDown') {
        e.preventDefault();
        setStagePos(p => ({ ...p, y: p.y - PAN_STEP }));
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        setStagePos(p => ({ ...p, x: p.x + PAN_STEP }));
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        setStagePos(p => ({ ...p, x: p.x - PAN_STEP }));
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const rafWheelId = useRef<number | null>(null);

  const handleWheel = (e: any) => {
    e.evt.preventDefault();
    const stage = e.target.getStage();
    if (!stage) return;
    
    const isZoom = e.evt.ctrlKey || e.evt.metaKey;
    const deltaY = e.evt.deltaY;
    const deltaX = e.evt.deltaX;
    const pointer = stage.getPointerPosition();

    if (rafWheelId.current !== null) {
      cancelAnimationFrame(rafWheelId.current);
    }

    rafWheelId.current = requestAnimationFrame(() => {
      rafWheelId.current = null;
      if (isZoom && pointer) {
        const scaleBy = 1.05;
        const oldScale = stage.scaleX();
        const mousePointTo = {
          x: pointer.x / oldScale - stage.x() / oldScale,
          y: pointer.y / oldScale - stage.y() / oldScale,
        };

        const newScale = deltaY < 0 ? oldScale * scaleBy : oldScale / scaleBy;
        setStageScale(newScale);
        setStagePos({
          x: -(mousePointTo.x - pointer.x / newScale) * newScale,
          y: -(mousePointTo.y - pointer.y / newScale) * newScale,
        });
      } else {
        setStagePos(p => ({
          x: p.x - deltaX,
          y: p.y - deltaY
        }));
      }
    });
  };

  // Gestos táctiles de 2 dedos (Pinch to zoom y pan) para móviles / tablets en Konva CAD 2D
  const stageRef = useRef<any>(null);
  const pinchStartDistRef = useRef<number | null>(null);
  const pinchCenterRef = useRef<{ x: number; y: number } | null>(null);
  const isPinchingRef = useRef<boolean>(false);
  const lastTapTimeRef = useRef<number>(0);

  // Prevenir que Android WebView / navegador intercepte el gesto de pellizco
  React.useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const onNativeTouchMove = (e: TouchEvent) => {
      if (e.touches.length >= 2) {
        if (e.cancelable) e.preventDefault();
      }
    };

    container.addEventListener('touchmove', onNativeTouchMove, { passive: false });
    return () => {
      container.removeEventListener('touchmove', onNativeTouchMove);
    };
  }, []);

  const handleStageTouchStart = (e: any) => {
    const rawTouches = e.evt?.touches || (e.touches as TouchList | undefined);
    if (rawTouches && rawTouches.length >= 2) {
      isPinchingRef.current = true;
      const stage = e.target.getStage() || stageRef.current;
      if (stage && stage.isDragging()) {
        stage.stopDrag();
      }

      const t1 = rawTouches[0];
      const t2 = rawTouches[1];
      const dist = Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY);
      pinchStartDistRef.current = Math.max(10, dist);
      pinchCenterRef.current = {
        x: (t1.clientX + t2.clientX) / 2,
        y: (t1.clientY + t2.clientY) / 2
      };
      return;
    }

    // Doble toque rápido con 1 dedo para zoom inteligente
    if (rawTouches && rawTouches.length === 1) {
      const now = Date.now();
      if (now - lastTapTimeRef.current < 320) {
        const stage = e.target.getStage() || stageRef.current;
        if (stage) {
          const pointer = stage.getPointerPosition();
          if (pointer) {
            const oldScale = stage.scaleX();
            const targetScale = oldScale < 0.9 ? 1.4 : 0.45;
            const mousePointTo = {
              x: pointer.x / oldScale - stage.x() / oldScale,
              y: pointer.y / oldScale - stage.y() / oldScale,
            };
            const newPos = {
              x: -(mousePointTo.x - pointer.x / targetScale) * targetScale,
              y: -(mousePointTo.y - pointer.y / targetScale) * targetScale,
            };
            setStageScale(targetScale);
            setStagePos(newPos);
            stage.scaleX(targetScale);
            stage.scaleY(targetScale);
            stage.position(newPos);
            stage.batchDraw();
            if (navigator.vibrate) navigator.vibrate(25);
          }
        }
        lastTapTimeRef.current = 0;
        return;
      }
      lastTapTimeRef.current = now;
    }

    if (!isPinchingRef.current) {
      handleStageMouseDown(e);
    }
  };

  const handleStageTouchMove = (e: any) => {
    const rawTouches = e.evt?.touches || (e.touches as TouchList | undefined);
    if (rawTouches && rawTouches.length >= 2) {
      if (e.evt && e.evt.cancelable) {
        e.evt.preventDefault();
      }
      const stage = e.target.getStage() || stageRef.current;
      if (!stage) return;

      if (stage.isDragging()) {
        stage.stopDrag();
      }

      const t1 = rawTouches[0];
      const t2 = rawTouches[1];
      const dist = Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY);
      const newCenter = {
        x: (t1.clientX + t2.clientX) / 2,
        y: (t1.clientY + t2.clientY) / 2
      };

      if (!pinchStartDistRef.current || !pinchCenterRef.current) {
        pinchStartDistRef.current = Math.max(10, dist);
        pinchCenterRef.current = newCenter;
        return;
      }

      const oldScale = stage.scaleX();
      const currentPos = { x: stage.x(), y: stage.y() };

      const stagePointTo = {
        x: (pinchCenterRef.current.x - currentPos.x) / oldScale,
        y: (pinchCenterRef.current.y - currentPos.y) / oldScale,
      };

      const scaleBy = dist / pinchStartDistRef.current;
      const newScale = Math.min(Math.max(oldScale * scaleBy, 0.08), 5.0);

      const dx = newCenter.x - pinchCenterRef.current.x;
      const dy = newCenter.y - pinchCenterRef.current.y;

      const newPos = {
        x: newCenter.x - stagePointTo.x * newScale + dx,
        y: newCenter.y - stagePointTo.y * newScale + dy,
      };

      stage.scaleX(newScale);
      stage.scaleY(newScale);
      stage.position(newPos);
      stage.batchDraw();

      setStageScale(newScale);
      setStagePos(newPos);

      pinchStartDistRef.current = Math.max(10, dist);
      pinchCenterRef.current = newCenter;
      return;
    }

    if (isPinchingRef.current) {
      return;
    }

    handleStageMouseMove();
  };

  const handleStageTouchEnd = (e: any) => {
    const rawTouches = e.evt?.touches || (e.touches as TouchList | undefined);
    if (!rawTouches || rawTouches.length < 2) {
      pinchStartDistRef.current = null;
      pinchCenterRef.current = null;
    }
    if (!rawTouches || rawTouches.length === 0) {
      setTimeout(() => {
        isPinchingRef.current = false;
      }, 60);
    }
    handleStageMouseUp(e);
  };

  const handleRackCacheRef = useCallback((node: any, isSelected: boolean) => {
    if (!node) return;
    if (isSelected) {
      node.clearCache();
    } else {
      requestAnimationFrame(() => {
        try {
          if (node && typeof node.cache === 'function' && !node.isCached()) {
            node.cache({ pixelRatio: 1 });
          }
        } catch { /* ignore */ }
      });
    }
  }, []);

  const trRef = useRef<any>(null);
  const layerRef = useRef<any>(null);
  const dragStartNodes = useRef<Record<string, {x: number, y: number}>>({});

  React.useEffect(() => {
    if (isEditMode && isAdmin && selectedShapeIds && selectedShapeIds.length > 0 && trRef.current && layerRef.current) {
      const nodes = selectedShapeIds.map(id => layerRef.current.findOne(`#${id}`)).filter((node: any) => node && node.draggable());
      if (nodes.length > 0) {
        trRef.current.nodes(nodes);
        trRef.current.getLayer().batchDraw();
      } else {
        trRef.current.nodes([]);
      }
    } else if (trRef.current) {
      trRef.current.nodes([]);
    }
  }, [selectedShapeIds, isEditMode, isAdmin]);

  React.useEffect(() => {
    if (!containerRef.current) return;
    const observer = new ResizeObserver((entries) => {
      const { width, height } = entries[0].contentRect;
      setDimensions({ width, height });
    });
    observer.observe(containerRef.current);
    return () => observer.disconnect();
  }, []);

  const GRID_SIZE = 50; // Visual grid
  const SNAP_SIZE = 10; // Drag snap step
  const branchWidth = branch?.width || 2000;
  const branchHeight = branch?.height || 1500;

  // Viewport Culling Bounds (con 200px de margen en coordenadas de mundo para pan fluido)
  const visibleBounds = useMemo(() => {
    const margin = 200 / stageScale;
    const minX = (-stagePos.x / stageScale) - margin;
    const minY = (-stagePos.y / stageScale) - margin;
    const maxX = ((-stagePos.x + dimensions.width) / stageScale) + margin;
    const maxY = ((-stagePos.y + dimensions.height) / stageScale) + margin;
    return { minX, minY, maxX, maxY };
  }, [stagePos.x, stagePos.y, stageScale, dimensions.width, dimensions.height]);

  const gridLines = useMemo(() => {
    const lines = [];
    for (let i = 0; i < branchWidth / GRID_SIZE; i++) {
      lines.push(<Rect key={`v-${i}`} x={i * GRID_SIZE} y={0} width={1} height={branchHeight} fill="rgba(0,0,0,0.05)" listening={false} />);
    }
    for (let i = 0; i < branchHeight / GRID_SIZE; i++) {
      lines.push(<Rect key={`h-${i}`} x={0} y={i * GRID_SIZE} width={branchWidth} height={1} fill="rgba(0,0,0,0.05)" listening={false} />);
    }
    return lines;
  }, [branchWidth, branchHeight]);

  if (!branch) return <div className="p-4">Seleccione una sucursal</div>;

  const snapToGrid = function(this: any, pos: any) {
    if (!this || !this.getParent) return pos; // Fallback
    // Convert proposed absolute pos to relative pos
    const transform = this.getParent().getAbsoluteTransform().copy();
    transform.invert();
    const relativePos = transform.point(pos);
    
    // Snap relative position
    const snappedRelX = Math.round(relativePos.x / SNAP_SIZE) * SNAP_SIZE;
    const snappedRelY = Math.round(relativePos.y / SNAP_SIZE) * SNAP_SIZE;
    
    // Convert back to absolute
    const absoluteTransform = this.getParent().getAbsoluteTransform();
    return absoluteTransform.point({ x: snappedRelX, y: snappedRelY });
  };

  const isAABBVisible = (absX: number, absY: number, width: number, height: number) => {
    return !(
      absX + width < visibleBounds.minX ||
      absX > visibleBounds.maxX ||
      absY + height < visibleBounds.minY ||
      absY > visibleBounds.maxY
    );
  };

  const isLowLOD = stageScale < 0.35;
  const isMediumLOD = stageScale < 0.70;

  return (
    <div className="w-full h-full bg-slate-200 overflow-hidden outline-none relative touch-none select-none" ref={containerRef} tabIndex={0}>
      <div className="absolute bottom-20 left-4 md:bottom-4 flex flex-col gap-1.5 z-10 pointer-events-auto bg-white/95 backdrop-blur-sm shadow-xl rounded-2xl border border-slate-300/80 p-1">
        <UndoRedoControls variant="floating" size="md" className="flex-col border-b border-slate-200 pb-1 mb-0.5" />
        <button 
          type="button"
          className="w-10 h-10 flex items-center justify-center rounded-xl text-slate-700 hover:bg-slate-100 hover:text-slate-900 active:scale-90 transition-all cursor-pointer" 
          onClick={(e) => { e.preventDefault(); setStageScale(s => Math.min(5.0, Number((s * 1.25).toFixed(3)))); }}
          title="Acercar plano (Zoom In - o pellizca con dos dedos)"
        >
          <ZoomIn size={18} />
        </button>
        <button 
          type="button"
          className="w-10 h-8 flex items-center justify-center rounded-lg text-slate-800 font-mono font-bold text-[11px] hover:bg-slate-100 active:scale-95 transition-all cursor-pointer" 
          onClick={(e) => { e.preventDefault(); setStageScale(1); setStagePos({ x: 50, y: 50 }); }}
          title="Restablecer zoom al 100% y centrar plano"
        >
          {Math.round(stageScale * 100)}%
        </button>
        <button 
          type="button"
          className="w-10 h-10 flex items-center justify-center rounded-xl text-slate-700 hover:bg-slate-100 hover:text-slate-900 active:scale-90 transition-all cursor-pointer" 
          onClick={(e) => { e.preventDefault(); setStageScale(s => Math.max(0.08, Number((s / 1.25).toFixed(3)))); }}
          title="Alejar plano (Zoom Out - o junta dos dedos)"
        >
          <ZoomOut size={18} />
        </button>
      </div>
      <Stage 
        ref={stageRef}
        width={dimensions.width} 
        height={dimensions.height} 
        onMouseDown={handleStageMouseDown}
        onMouseMove={handleStageMouseMove}
        onMouseUp={handleStageMouseUp}
        onTouchStart={handleStageTouchStart}
        onTouchMove={handleStageTouchMove}
        onTouchEnd={handleStageTouchEnd}
        onWheel={handleWheel}
        draggable={!isPinchingRef.current}
        onDragEnd={(e) => {
          if (e.target === e.target.getStage()) {
             setStagePos({ x: e.target.x(), y: e.target.y() });
          }
        }}
        scaleX={stageScale}
        scaleY={stageScale}
        x={stagePos.x}
        y={stagePos.y}
      >
        <Layer ref={layerRef}>
          {/* Terreno / Branch */}
          <Rect
            id="branch-bg"
            x={0}
            y={0}
            width={branchWidth}
            height={branchHeight}
            fill="#e2e8f0"
            stroke="#64748b"
            strokeWidth={4}
            listening={true}
            onClick={(e) => { e.cancelBubble = true; setSelectedShapeId(branch.id); }}
            onTap={(e) => { e.cancelBubble = true; setSelectedShapeId(branch.id); }}
          />
          {gridLines}
          <Text x={10} y={10} text={`Terreno: ${branch.name} (${branchWidth}x${branchHeight}cm)`} fontSize={24} fill="#475569" listening={false} />

          {/* Rooms */}
          {branch.rooms.filter(room => (room.level || 0) <= activeLevel).sort((a, b) => (a.level || 0) - (b.level || 0)).map(room => {
            const isLowerFloor = (room.level || 0) < activeLevel;
            return (
            <Group 
              key={room.id} 
              id={room.id} 
              x={room.x || 50} 
              y={room.y || 50} 
              opacity={isLowerFloor ? 0.3 : 1}
              listening={!isLowerFloor}
              draggable={!isLowerFloor && isEditMode && isAdmin && !room.isLocked} dragBoundFunc={snapToGrid}
              onClick={(e) => { e.cancelBubble = true; setSelectedShapeId(room.id); }}
              onTap={(e) => { e.cancelBubble = true; setSelectedShapeId(room.id); }}
              onDragEnd={(e) => {
                e.cancelBubble = true;
                if (e.target.id() === room.id) {
                  useStore.getState().updateRoomPosition(branch.id, room.id, Math.round(e.target.x()), Math.round(e.target.y()));
                }
              }}
              onTransform={(e) => {
                const node = e.target;
                if (node.id() === room.id) {
                  const scaleX = node.scaleX();
                  const scaleY = node.scaleY();
                  node.scaleX(1);
                  node.scaleY(1);
                  const w = Math.round(Math.max(10, (room.width || 1000) * scaleX));
                  const h = Math.round(Math.max(10, (room.height || 800) * scaleY));
                  useStore.getState().updateRoomProperties(room.id, { width: w, height: h, x: node.x(), y: node.y() });
                }
              }}
            >
              <Rect
                width={room.width || 1000}
                height={room.height || 800}
                fill={room.color || "#ffffff"}
                opacity={0.6}
                stroke={selectedShapeIds.includes(room.id) ? "#3b82f6" : "#94a3b8"}
                strokeWidth={selectedShapeIds.includes(room.id) ? 4 : 2}
                dash={[10, 10]}
              />
              <Text x={10} y={10} text={room.name} fontSize={20} fill="#64748b" />
              {selectedShapeIds.includes(room.id) && (
                <Text x={10} y={35} text={`L: ${Math.round(room.width || 1000)}cm x F: ${Math.round(room.height || 800)}cm`} fontSize={14} fill="#2563eb" fontStyle="bold" />
              )}
              
              {/* Areas */}
              {room.areas.map(area => (
                <Group 
                  key={area.id} 
                  id={area.id} 
                  x={area.x} 
                  y={area.y} 
                  draggable={isEditMode && isAdmin && !area.isLocked} dragBoundFunc={snapToGrid}
                  onClick={(e) => { 
                    e.cancelBubble = true; 
                    if (e.evt.ctrlKey || e.evt.metaKey || e.evt.shiftKey) {
                       useStore.getState().toggleShapeSelection(area.id);
                    } else {
                       setSelectedShapeId(area.id); 
                    }
                  }}
                  onTap={(e) => { 
                    e.cancelBubble = true; 
                    if (e.evt.ctrlKey || e.evt.metaKey || e.evt.shiftKey) {
                       useStore.getState().toggleShapeSelection(area.id);
                    } else {
                       setSelectedShapeId(area.id); 
                    }
                  }}
                  onDragEnd={(e) => {
                    e.cancelBubble = true;
                    if (e.target.id() === area.id) {
                      useStore.getState().updateAreaPosition(branch.id, room.id, area.id, Math.round(e.target.x()), Math.round(e.target.y()));
                    }
                  }}
                  onTransform={(e) => {
                    const node = e.target;
                    if (node.id() === area.id) {
                      const scaleX = node.scaleX();
                      const scaleY = node.scaleY();
                      node.scaleX(1);
                      node.scaleY(1);
                      const w = Math.round(Math.max(10, area.width * scaleX));
                      const h = Math.round(Math.max(10, area.height * scaleY));
                      useStore.getState().updateAreaProperties(area.id, { width: w, height: h, x: node.x(), y: node.y() });
                    }
                  }}
                >
                  <Rect
                    width={area.width}
                    height={area.height}
                    fill={area.color || "rgba(255, 255, 0, 0.2)"}
                    opacity={0.6}
                    stroke={selectedShapeIds.includes(area.id) ? "#3b82f6" : "#cbd5e1"}
                    strokeWidth={selectedShapeIds.includes(area.id) ? 3 : 1}
                    dash={[5, 5]}
                  />
                  <Text x={5} y={5} text={area.name} fontSize={16} fill="#475569" />
                  {selectedShapeIds.includes(area.id) && (
                    <Text x={5} y={25} text={`L: ${Math.round(area.width)}cm x F: ${Math.round(area.height)}cm`} fontSize={14} fill="#2563eb" fontStyle="bold" />
                  )}
                  
                  {/* Racks in Area */}
                  {area.racks.map(rack => {
                    const absX = (room.x || 50) + area.x + rack.x;
                    const absY = (room.y || 50) + area.y + rack.y;
                    const isSelected = selectedShapeIds.includes(rack.id);
                    if (!isSelected && !isAABBVisible(absX, absY, rack.width, rack.depth)) {
                      return null;
                    }
                    const fillProps = getRackProps(rack);
                    return (
                      <Group
                        key={rack.id}
                        id={rack.id}
                        ref={(node) => handleRackCacheRef(node, isSelected)}
                        x={rack.x}
                        y={rack.y}
                        rotation={rack.rotation}
                        draggable={isEditMode && isAdmin && !rack.isLocked} dragBoundFunc={snapToGrid}
                        onClick={(e) => { 
                          e.cancelBubble = true; 
                          if (e.evt.ctrlKey || e.evt.metaKey || e.evt.shiftKey) {
                             useStore.getState().toggleShapeSelection(rack.id);
                          } else {
                             setSelectedShapeId(rack.id); 
                          }
                        }}
                        onTap={(e) => { 
                          e.cancelBubble = true; 
                          if (e.evt.ctrlKey || e.evt.metaKey || e.evt.shiftKey) {
                             useStore.getState().toggleShapeSelection(rack.id);
                          } else {
                             setSelectedShapeId(rack.id); 
                          }
                        }}
                        onDblClick={(e) => { e.cancelBubble = true; useStore.getState().setActiveRack(rack.id); }}
                        onDblTap={(e) => { e.cancelBubble = true; useStore.getState().setActiveRack(rack.id); }}
                        onDragStart={(e) => {
                          e.cancelBubble = true;
                          try { e.target.clearCache(); } catch {}
                          if (selectedShapeIds.includes(rack.id)) {
                            dragStartNodes.current = {};
                            selectedShapeIds.forEach(id => {
                              const node = layerRef.current?.findOne(`#${id}`);
                              if (node) dragStartNodes.current[id] = { x: node.x(), y: node.y() };
                            });
                          }
                        }}
                        onDragMove={(e) => {
                          if (selectedShapeIds.includes(rack.id) && dragStartNodes.current[rack.id]) {
                            const dx = e.target.x() - dragStartNodes.current[rack.id].x;
                            const dy = e.target.y() - dragStartNodes.current[rack.id].y;
                            selectedShapeIds.forEach(id => {
                              if (id !== rack.id && dragStartNodes.current[id]) {
                                const node = layerRef.current?.findOne(`#${id}`);
                                if (node) {
                                  node.x(dragStartNodes.current[id].x + dx);
                                  node.y(dragStartNodes.current[id].y + dy);
                                }
                              }
                            });
                          }
                        }}
                        onDragEnd={(e) => {
                          e.cancelBubble = true;
                          try { e.target.cache({ pixelRatio: 1 }); } catch {}
                          if (e.target.id() === rack.id) {
                            if (selectedShapeIds.includes(rack.id) && dragStartNodes.current[rack.id]) {
                              const dx = e.target.x() - dragStartNodes.current[rack.id].x;
                              const dy = e.target.y() - dragStartNodes.current[rack.id].y;
                              useStore.getState().moveShapesByDelta(selectedShapeIds, Math.round(dx), Math.round(dy));
                            } else {
                              useStore.getState().updateRackPosition(branch.id, room.id, area.id, rack.id, Math.round(e.target.x()), Math.round(e.target.y()), e.target.rotation());
                            }
                          }
                        }}
                        onTransform={(e) => {
                          const node = e.target;
                          try { node.clearCache(); } catch {}
                          const scaleX = node.scaleX();
                          const scaleY = node.scaleY();
                          node.scaleX(1);
                          node.scaleY(1);
                          const newWidth = Math.max(5, rack.width * scaleX);
                          const newDepth = Math.max(5, rack.depth * scaleY);
                          useStore.getState().updateRackProperties(rack.id, { 
                            width: Math.round(newWidth), 
                            depth: Math.round(newDepth),
                            rotation: node.rotation(),
                            x: Math.round(node.x()),
                            y: Math.round(node.y())
                          });
                        }}
                        onTransformEnd={(e) => {
                          const node = e.target;
                          try { node.cache({ pixelRatio: 1 }); } catch {}
                          useStore.getState().updateRackPosition(branch.id, room.id, area.id, rack.id, node.x(), node.y(), node.rotation());
                        }}
                      >
                        <Rect
                          width={rack.width}
                          height={rack.depth}
                          fill={fillProps.fill}
                          fillPriority={fillProps.fillPriority}
                          fillLinearGradientStartPoint={fillProps.fillLinearGradientStartPoint}
                          fillLinearGradientEndPoint={fillProps.fillLinearGradientEndPoint}
                          fillLinearGradientColorStops={fillProps.fillLinearGradientColorStops}
                        />
                        {!isLowLOD && (
                          <Text 
                            x={5} 
                            y={5} 
                            text={`${rack.name}${rack.notes ? ' 📝' : ''}`} 
                            fontSize={13} 
                            fill="#ffffff" 
                            fontStyle="bold"
                            shadowColor={isMediumLOD ? undefined : "#000000"}
                            shadowBlur={isMediumLOD ? 0 : 3}
                            shadowOpacity={isMediumLOD ? 0 : 0.8}
                          />
                        )}
                        {!isLowLOD && fillProps.subtitle && (
                          <Text 
                            x={5} 
                            y={20} 
                            text={fillProps.subtitle} 
                            fontSize={9} 
                            fill="#ffffff" 
                            fontStyle="bold"
                            shadowColor={isMediumLOD ? undefined : "#000000"}
                            shadowBlur={isMediumLOD ? 0 : 3}
                            shadowOpacity={isMediumLOD ? 0 : 0.8}
                          />
                        )}
                        {selectedShapeIds.includes(rack.id) && (
                          <Text x={0} y={-20} text={`L: ${Math.round(rack.width)}cm x F: ${Math.round(rack.depth)}cm | Rot: ${Math.round(rack.rotation)}°`} fontSize={12} fill="#ef4444" fontStyle="bold" />
                        )}
                      </Group>
                    );
                  })}
                </Group>
              ))}

              {/* Racks outside areas but in room */}
              {room.racks.map(rack => {
                 const absX = (room.x || 50) + rack.x;
                 const absY = (room.y || 50) + rack.y;
                 const isSelected = selectedShapeIds.includes(rack.id);
                 if (!isSelected && !isAABBVisible(absX, absY, rack.width, rack.depth)) {
                   return null;
                 }
                 const fillProps = getRackProps(rack);
                 return (
                 <Group
                 key={rack.id}
                 id={rack.id}
                 ref={(node) => handleRackCacheRef(node, isSelected)}
                 x={rack.x}
                 y={rack.y}
                 rotation={rack.rotation}
                 draggable={isEditMode && isAdmin && !rack.isLocked} dragBoundFunc={snapToGrid}
                 onClick={(e) => { e.cancelBubble = true; setSelectedShapeId(rack.id); }}
                 onTap={(e) => { e.cancelBubble = true; setSelectedShapeId(rack.id); }}
                 onDblClick={(e) => { e.cancelBubble = true; useStore.getState().setActiveRack(rack.id); }}
                 onDblTap={(e) => { e.cancelBubble = true; useStore.getState().setActiveRack(rack.id); }}
                 onDragStart={(e) => {
                   e.cancelBubble = true;
                   try { e.target.clearCache(); } catch {}
                   if (selectedShapeIds.includes(rack.id)) {
                     dragStartNodes.current = {};
                     selectedShapeIds.forEach(id => {
                       const node = layerRef.current?.findOne(`#${id}`);
                       if (node) dragStartNodes.current[id] = { x: node.x(), y: node.y() };
                     });
                   }
                 }}
                 onDragMove={(e) => {
                   if (selectedShapeIds.includes(rack.id) && dragStartNodes.current[rack.id]) {
                     const dx = e.target.x() - dragStartNodes.current[rack.id].x;
                     const dy = e.target.y() - dragStartNodes.current[rack.id].y;
                     selectedShapeIds.forEach(id => {
                       if (id !== rack.id && dragStartNodes.current[id]) {
                         const node = layerRef.current?.findOne(`#${id}`);
                         if (node) {
                           node.x(dragStartNodes.current[id].x + dx);
                           node.y(dragStartNodes.current[id].y + dy);
                         }
                       }
                     });
                   }
                 }}
                 onDragEnd={(e) => {
                   e.cancelBubble = true;
                   try { e.target.cache({ pixelRatio: 1 }); } catch {}
                   if (e.target.id() === rack.id) {
                     if (selectedShapeIds.includes(rack.id) && dragStartNodes.current[rack.id]) {
                       const dx = e.target.x() - dragStartNodes.current[rack.id].x;
                       const dy = e.target.y() - dragStartNodes.current[rack.id].y;
                       useStore.getState().moveShapesByDelta(selectedShapeIds, Math.round(dx), Math.round(dy));
                     } else {
                       useStore.getState().updateRackPosition(branch.id, room.id, null, rack.id, Math.round(e.target.x()), Math.round(e.target.y()), e.target.rotation());
                     }
                   }
                 }}
                 onTransform={(e) => {
                    const node = e.target;
                    try { node.clearCache(); } catch {}
                    const scaleX = node.scaleX();
                    const scaleY = node.scaleY();
                    node.scaleX(1);
                    node.scaleY(1);
                    const newWidth = Math.max(5, rack.width * scaleX);
                    const newDepth = Math.max(5, rack.depth * scaleY);
                    useStore.getState().updateRackProperties(rack.id, { 
                      width: Math.round(newWidth), 
                      depth: Math.round(newDepth),
                      rotation: node.rotation(),
                      x: Math.round(node.x()),
                      y: Math.round(node.y())
                    });
                 }}
                 onTransformEnd={(e) => {
                    const node = e.target;
                    try { node.cache({ pixelRatio: 1 }); } catch {}
                    useStore.getState().updateRackPosition(branch.id, room.id, null, rack.id, node.x(), node.y(), node.rotation());
                 }}
               >
                 <Rect
                   width={rack.width}
                   height={rack.depth}
                   fill={fillProps.fill}
                   fillPriority={fillProps.fillPriority}
                   fillLinearGradientStartPoint={fillProps.fillLinearGradientStartPoint}
                   fillLinearGradientEndPoint={fillProps.fillLinearGradientEndPoint}
                   fillLinearGradientColorStops={fillProps.fillLinearGradientColorStops}
                 />
                 {!isLowLOD && (
                   <Text 
                     x={5} 
                     y={5} 
                     text={`${rack.name}${rack.notes ? ' 📝' : ''}`} 
                     fontSize={13} 
                     fill="#ffffff" 
                     fontStyle="bold"
                     shadowColor={isMediumLOD ? undefined : "#000000"}
                     shadowBlur={isMediumLOD ? 0 : 3}
                     shadowOpacity={isMediumLOD ? 0 : 0.8}
                   />
                 )}
                 {!isLowLOD && fillProps.subtitle && (
                   <Text 
                     x={5} 
                     y={20} 
                     text={fillProps.subtitle} 
                     fontSize={9} 
                     fill="#ffffff" 
                     fontStyle="bold"
                     shadowColor={isMediumLOD ? undefined : "#000000"}
                     shadowBlur={isMediumLOD ? 0 : 3}
                     shadowOpacity={isMediumLOD ? 0 : 0.8}
                   />
                 )}
                 {selectedShapeIds.includes(rack.id) && (
                   <Text x={0} y={-20} text={`L: ${Math.round(rack.width)}cm x F: ${Math.round(rack.depth)}cm | Rot: ${Math.round(rack.rotation)}°`} fontSize={12} fill="#ef4444" fontStyle="bold" />
                 )}
               </Group>
              );
              })}
            </Group>
            );
          })}
          
          {selectionRect && (
            <Rect
              x={Math.min(selectionRect.x1, selectionRect.x2)}
              y={Math.min(selectionRect.y1, selectionRect.y2)}
              width={Math.abs(selectionRect.x1 - selectionRect.x2)}
              height={Math.abs(selectionRect.y1 - selectionRect.y2)}
              fill="rgba(59, 130, 246, 0.2)"
              stroke="#3b82f6"
              strokeWidth={1}
              listening={false}
            />
          )}

          <Transformer  
            ref={trRef} 
            boundBoxFunc={(oldBox, newBox) => {
              if (newBox.width < SNAP_SIZE || newBox.height < SNAP_SIZE) {
                return oldBox;
              }
              newBox.width = Math.round(newBox.width / SNAP_SIZE) * SNAP_SIZE;
              newBox.height = Math.round(newBox.height / SNAP_SIZE) * SNAP_SIZE;
              newBox.x = Math.round(newBox.x / SNAP_SIZE) * SNAP_SIZE;
              newBox.y = Math.round(newBox.y / SNAP_SIZE) * SNAP_SIZE;
              return newBox;
            }}
            keepRatio={false}
            enabledAnchors={['top-left', 'top-center', 'top-right', 'middle-right', 'middle-left', 'bottom-left', 'bottom-center', 'bottom-right']}
            rotationSnaps={[0, 45, 90, 135, 180, 225, 270, 315]}
          />
        </Layer>
      </Stage>

      {/* Minimap */}
      <div className="hidden md:block absolute bottom-4 right-4 md:right-[18rem] bg-white border border-slate-300 shadow-xl rounded-lg overflow-hidden pointer-events-auto z-10" style={{ width: 200, height: 150 }}>
        <Stage
          width={200}
          height={150}
          scaleX={Math.min(200 / branchWidth, 150 / branchHeight)}
          scaleY={Math.min(200 / branchWidth, 150 / branchHeight)}
          onClick={(e) => {
            const pos = e.target.getStage()?.getPointerPosition();
            if (pos) {
              const scale = Math.min(200 / branchWidth, 150 / branchHeight);
              const realX = pos.x / scale;
              const realY = pos.y / scale;
              // Center the clicked point
              setStagePos({
                x: (dimensions.width / 2) - (realX * stageScale),
                y: (dimensions.height / 2) - (realY * stageScale)
              });
            }
          }}
          onDragMove={(e) => {
             if (e.target.id() === 'viewport-box') {
                // e.target.x() is in scaled coordinates? No, it's in unscaled coordinates of its parent.
                // Since it's inside a scaled Stage, e.target.x() is the absolute unscaled x.
                setStagePos({
                  x: -e.target.x() * stageScale,
                  y: -e.target.y() * stageScale
                });
             }
          }}
        >
          <Layer>
            <Rect width={branchWidth} height={branchHeight} fill="#e2e8f0" />
            {branch.rooms.filter(r => (r.level || 0) === activeLevel).map(room => (
              <Group key={`mini-${room.id}`} x={room.x || 50} y={room.y || 50}>
                <Rect width={room.width || 1000} height={room.height || 800} fill={room.color || "#ffffff"} />
                {room.areas.map(area => (
                  <Group key={`mini-${area.id}`} x={area.x} y={area.y}>
                    <Rect width={area.width} height={area.height} fill={area.color || "rgba(255, 255, 0, 0.2)"} />
                    {area.racks.map(rack => {
                      const fp = getRackProps(rack);
                      return <Rect key={`mini-${rack.id}`} x={rack.x} y={rack.y} rotation={rack.rotation} width={rack.width} height={rack.depth} fill={fp.fill} fillPriority={fp.fillPriority} fillLinearGradientStartPoint={fp.fillLinearGradientStartPoint} fillLinearGradientEndPoint={fp.fillLinearGradientEndPoint} fillLinearGradientColorStops={fp.fillLinearGradientColorStops} />;
                    })}
                  </Group>
                ))}
                {room.racks.map(rack => {
                  const fp = getRackProps(rack);
                  return <Rect key={`mini-${rack.id}`} x={rack.x} y={rack.y} rotation={rack.rotation} width={rack.width} height={rack.depth} fill={fp.fill} fillPriority={fp.fillPriority} fillLinearGradientStartPoint={fp.fillLinearGradientStartPoint} fillLinearGradientEndPoint={fp.fillLinearGradientEndPoint} fillLinearGradientColorStops={fp.fillLinearGradientColorStops} />;
                })}
              </Group>
            ))}
            
            {/* Viewport indicator */}
            <Rect 
              id="viewport-box"
              x={-stagePos.x / stageScale}
              y={-stagePos.y / stageScale}
              width={dimensions.width / stageScale}
              height={dimensions.height / stageScale}
              stroke="#ef4444"
              strokeWidth={4 / Math.min(200 / branchWidth, 150 / branchHeight)}
              fill="rgba(239, 68, 68, 0.2)"
              draggable
              onDragMove={(e) => {
                setStagePos({
                  x: -e.target.x() * stageScale,
                  y: -e.target.y() * stageScale
                });
              }}
              onDragEnd={(e) => {
                setStagePos({
                  x: -e.target.x() * stageScale,
                  y: -e.target.y() * stageScale
                });
              }}
              dragBoundFunc={(pos) => {
                return {
                   x: pos.x,
                   y: pos.y
                };
              }}
            />
          </Layer>
        </Stage>
      </div>

    </div>
  );
};
