import React, { useMemo, useState, useRef, useEffect } from 'react';
import type { Room } from '../types';
import { Compass, ZoomIn, ZoomOut, Target, Maximize2 } from 'lucide-react';

interface WarehouseMiniMapProps {
  room: Room;
  activeRackId: string;
  otherLocationRackIds?: Set<string>;
  onSelectRack?: (rackId: string) => void;
  className?: string;
}

interface MiniMapRackItem {
  id: string;
  name: string;
  absX: number;
  absY: number;
  width: number;
  depth: number;
  rotation: number;
  areaName?: string;
  isActive: boolean;
  isOtherLocation: boolean;
  worldCenterX: number;
  worldCenterY: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

function getRotatedBounds(absX: number, absY: number, w: number, h: number, rot: number = 0) {
  const rad = (rot || 0) * Math.PI / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const corners = [
    [0, 0],
    [w, 0],
    [w, h],
    [0, h]
  ].map(([px, py]) => [
    absX + px * cos - py * sin,
    absY + px * sin + py * cos
  ]);
  const xs = corners.map(p => p[0]);
  const ys = corners.map(p => p[1]);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  return {
    minX,
    maxX,
    minY,
    maxY,
    worldCenterX: (minX + maxX) / 2,
    worldCenterY: (minY + maxY) / 2
  };
}

export const WarehouseMiniMap: React.FC<WarehouseMiniMapProps> = ({
  room,
  activeRackId,
  otherLocationRackIds = new Set(),
  onSelectRack,
  className = ''
}) => {
  const [viewMode, setViewMode] = useState<'focused' | 'full'>('focused');
  const [zoomScale, setZoomScale] = useState<number>(1.0);
  const [panOffset, setPanOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

  const svgContainerRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  // Gesture refs for mobile pinch-to-zoom and drag-to-pan
  const pinchStartRef = useRef<{ dist: number; startZoomScale: number } | null>(null);
  const touchPanRef = useRef<{ startX: number; startY: number; startPan: { x: number; y: number }; hasMoved: boolean } | null>(null);
  const lastTapRef = useRef<number>(0);
  const wasDraggingRef = useRef<boolean>(false);

  // Reset pan whenever active rack or room changes
  useEffect(() => {
    setPanOffset({ x: 0, y: 0 });
  }, [activeRackId, room.id]);

  // Extract all racks in the room with exact Konva absolute coordinates and rotated bounds
  const { racks, activeRack, currentViewBox } = useMemo(() => {
    const list: MiniMapRackItem[] = [];
    const roomW = room.width || 1200;
    const roomH = room.height || 1800;

    let roomMinX = 0;
    let roomMinY = 0;
    let roomMaxX = roomW;
    let roomMaxY = roomH;

    // 1. Racks inside areas (Konva group at area.x, area.y)
    if (room.areas && room.areas.length > 0) {
      room.areas.forEach(area => {
        if (area.racks && area.racks.length > 0) {
          area.racks.forEach(rk => {
            const absX = (area.x || 0) + (rk.x || 0);
            const absY = (area.y || 0) + (rk.y || 0);
            const w = rk.width || 200;
            const d = rk.depth || 60;
            const rot = rk.rotation || 0;
            const bounds = getRotatedBounds(absX, absY, w, d, rot);

            roomMinX = Math.min(roomMinX, bounds.minX);
            roomMinY = Math.min(roomMinY, bounds.minY);
            roomMaxX = Math.max(roomMaxX, bounds.maxX);
            roomMaxY = Math.max(roomMaxY, bounds.maxY);

            list.push({
              id: rk.id,
              name: rk.name || 'Rack',
              absX,
              absY,
              width: w,
              depth: d,
              rotation: rot,
              areaName: area.name,
              isActive: rk.id === activeRackId,
              isOtherLocation: otherLocationRackIds.has(rk.id),
              ...bounds
            });
          });
        }
      });
    }

    // 2. Direct racks in room (Konva group at rk.x, rk.y)
    if (room.racks && room.racks.length > 0) {
      room.racks.forEach(rk => {
        const absX = rk.x || 0;
        const absY = rk.y || 0;
        const w = rk.width || 200;
        const d = rk.depth || 60;
        const rot = rk.rotation || 0;
        const bounds = getRotatedBounds(absX, absY, w, d, rot);

        roomMinX = Math.min(roomMinX, bounds.minX);
        roomMinY = Math.min(roomMinY, bounds.minY);
        roomMaxX = Math.max(roomMaxX, bounds.maxX);
        roomMaxY = Math.max(roomMaxY, bounds.maxY);

        list.push({
          id: rk.id,
          name: rk.name || 'Rack',
          absX,
          absY,
          width: w,
          depth: d,
          rotation: rot,
          isActive: rk.id === activeRackId,
          isOtherLocation: otherLocationRackIds.has(rk.id),
          ...bounds
        });
      });
    }

    const active = list.find(r => r.isActive) || null;

    // Full bounds calculation
    const padding = 60;
    const fullMinX = Math.min(0, roomMinX) - padding;
    const fullMinY = Math.min(0, roomMinY) - padding;
    const fullW = Math.max(roomW, roomMaxX) - fullMinX + padding;
    const fullH = Math.max(roomH, roomMaxY) - fullMinY + padding;

    let vbX = fullMinX;
    let vbY = fullMinY;
    let vbW = fullW;
    let vbH = fullH;

    if (viewMode === 'focused' && active) {
      // Centro en coordenadas de mundo del rack activo
      const cx = active.worldCenterX;
      const cy = active.worldCenterY;

      // Base width ajustado para ver el rack activo y sus racks vecinos con proporciones naturales
      const baseW = Math.max(700, (active.maxX - active.minX) * 2.8);
      const baseH = baseW * 0.72; // Proporción 4:3

      vbW = baseW * zoomScale;
      vbH = baseH * zoomScale;
      vbX = cx - vbW / 2 + panOffset.x;
      vbY = cy - vbH / 2 + panOffset.y;
    } else if (viewMode === 'full') {
      vbW = fullW * zoomScale;
      vbH = fullH * zoomScale;
      const cx = fullMinX + fullW / 2;
      const cy = fullMinY + fullH / 2;
      vbX = cx - vbW / 2 + panOffset.x;
      vbY = cy - vbH / 2 + panOffset.y;
    }

    return {
      racks: list,
      activeRack: active,
      currentViewBox: { minX: vbX, minY: vbY, width: vbW, height: vbH }
    };
  }, [room, activeRackId, otherLocationRackIds, viewMode, zoomScale, panOffset]);

  const roomW = room.width || 1200;
  const roomH = room.height || 1800;
  const refW = currentViewBox.width;

  const handleZoomIn = () => {
    setZoomScale(prev => Math.max(0.18, prev * 0.75));
  };

  const handleZoomOut = () => {
    setZoomScale(prev => Math.min(3.5, prev * 1.33));
  };

  const handleResetZoom = () => {
    setZoomScale(1.0);
    setPanOffset({ x: 0, y: 0 });
    setViewMode('focused');
  };

  // Gestos táctiles nativos para celular: Pinch to Zoom (2 dedos) y Desplazamiento (1 dedo)
  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 2) {
      // Pinch to Zoom con 2 dedos
      const t1 = e.touches[0];
      const t2 = e.touches[1];
      const dist = Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY);
      pinchStartRef.current = {
        dist: Math.max(10, dist),
        startZoomScale: zoomScale
      };
      touchPanRef.current = null;
    } else if (e.touches.length === 1) {
      // Detección de doble toque táctil para zoom rápido
      const now = Date.now();
      if (now - lastTapRef.current < 300) {
        if (zoomScale < 0.9) {
          setZoomScale(1.0);
          setPanOffset({ x: 0, y: 0 });
        } else {
          setZoomScale(0.42);
        }
        lastTapRef.current = 0;
        touchPanRef.current = null;
        return;
      }
      lastTapRef.current = now;

      const t = e.touches[0];
      touchPanRef.current = {
        startX: t.clientX,
        startY: t.clientY,
        startPan: { ...panOffset },
        hasMoved: false
      };
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length === 2 && pinchStartRef.current) {
      if (e.cancelable) e.preventDefault();
      wasDraggingRef.current = true;
      const t1 = e.touches[0];
      const t2 = e.touches[1];
      const currentDist = Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY);
      const factor = currentDist / pinchStartRef.current.dist;

      // factor > 1 (separando dedos) => zoom in (menor zoomScale)
      // factor < 1 (juntando dedos) => zoom out (mayor zoomScale)
      const nextScale = pinchStartRef.current.startZoomScale / factor;
      const clampedScale = Math.min(3.5, Math.max(0.18, nextScale));
      setZoomScale(clampedScale);
    } else if (e.touches.length === 1 && touchPanRef.current) {
      const t = e.touches[0];
      const dx = t.clientX - touchPanRef.current.startX;
      const dy = t.clientY - touchPanRef.current.startY;

      if (Math.hypot(dx, dy) > 5) {
        touchPanRef.current.hasMoved = true;
        wasDraggingRef.current = true;
        if (e.cancelable) e.preventDefault();

        if (svgRef.current) {
          const rect = svgRef.current.getBoundingClientRect();
          const scaleX = currentViewBox.width / (rect.width || 1);
          const scaleY = currentViewBox.height / (rect.height || 1);

          setPanOffset({
            x: touchPanRef.current.startPan.x - dx * scaleX,
            y: touchPanRef.current.startPan.y - dy * scaleY
          });
        }
      }
    }
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (e.touches.length < 2) {
      pinchStartRef.current = null;
    }
    if (e.touches.length === 0) {
      touchPanRef.current = null;
      setTimeout(() => {
        wasDraggingRef.current = false;
      }, 140);
    }
  };

  // Zoom con rueda de mouse (en desktop)
  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const zoomFactor = e.deltaY < 0 ? 0.85 : 1.18;
    setZoomScale(prev => Math.min(3.5, Math.max(0.18, prev * zoomFactor)));
  };

  // Arrastre con mouse en desktop
  const handleMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    const startX = e.clientX;
    const startY = e.clientY;
    const initialPan = { ...panOffset };

    const onMouseMove = (moveEvt: MouseEvent) => {
      const dx = moveEvt.clientX - startX;
      const dy = moveEvt.clientY - startY;
      if (Math.hypot(dx, dy) > 4) {
        wasDraggingRef.current = true;
        if (svgRef.current) {
          const rect = svgRef.current.getBoundingClientRect();
          const scaleX = currentViewBox.width / (rect.width || 1);
          const scaleY = currentViewBox.height / (rect.height || 1);
          setPanOffset({
            x: initialPan.x - dx * scaleX,
            y: initialPan.y - dy * scaleY
          });
        }
      }
    };

    const onMouseUp = () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      setTimeout(() => {
        wasDraggingRef.current = false;
      }, 140);
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  };

  // Separar en capas de profundidad:
  // 1. Vecinos normales (al fondo)
  // 2. Otras ubicaciones (morado, en medio)
  // 3. Rack activo (naranja brillante, siempre al frente)
  const normalRacks = useMemo(() => racks.filter(r => !r.isActive && !r.isOtherLocation), [racks]);
  const otherRacks = useMemo(() => racks.filter(r => r.isOtherLocation && !r.isActive), [racks]);

  return (
    <div className={`flex flex-col bg-slate-950 text-white select-none ${className}`}>
      {/* Top Quick Bar: Mode selector & Zoom controls */}
      <div className="px-2.5 py-1.5 bg-slate-900 border-b border-slate-800 flex items-center justify-between gap-1.5 flex-wrap">
        {/* Toggle mode: Cercano vs Todo */}
        <div className="flex items-center gap-1 bg-slate-950 p-0.5 rounded-lg border border-slate-800">
          <button
            type="button"
            onClick={() => { setViewMode('focused'); setZoomScale(1.0); setPanOffset({ x: 0, y: 0 }); }}
            className={`px-2 py-0.5 text-[10px] font-bold rounded flex items-center gap-1 transition-all cursor-pointer ${
              viewMode === 'focused'
                ? 'bg-amber-500 text-slate-950 shadow-xs'
                : 'text-slate-400 hover:text-white'
            }`}
            title="Vista de proximidad: Enfoca el rack activo y sus vecinos cercanos"
          >
            <Target size={11} />
            <span>Cercano</span>
          </button>
          <button
            type="button"
            onClick={() => { setViewMode('full'); setZoomScale(1.0); setPanOffset({ x: 0, y: 0 }); }}
            className={`px-2 py-0.5 text-[10px] font-bold rounded flex items-center gap-1 transition-all cursor-pointer ${
              viewMode === 'full'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-slate-400 hover:text-white'
            }`}
            title="Ver todo el plano de la nave"
          >
            <Maximize2 size={11} />
            <span>Todo</span>
          </button>
        </div>

        {/* Zoom Controls con porcentaje dinámico */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handleZoomIn}
            className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white active:scale-90 transition-all cursor-pointer"
            title="Acercar mapa (Zoom In - también puedes pellizcar con dos dedos)"
          >
            <ZoomIn size={12} />
          </button>
          <button
            type="button"
            onClick={handleZoomOut}
            className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white active:scale-90 transition-all cursor-pointer"
            title="Alejar mapa (Zoom Out - también puedes pellizcar con dos dedos)"
          >
            <ZoomOut size={12} />
          </button>
          <button
            type="button"
            onClick={handleResetZoom}
            className="px-1.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white text-[10px] font-mono active:scale-90 transition-all cursor-pointer min-w-[38px] text-center"
            title="Restablecer zoom (100%) y centrar plano"
          >
            {Math.round((1 / zoomScale) * 100)}%
          </button>
        </div>
      </div>

      {/* Mini-map SVG Canvas con soporte táctil nativo (Pinch-to-zoom y Pan) */}
      <div 
        ref={svgContainerRef}
        className="relative w-full aspect-4/3 bg-slate-900/95 overflow-hidden flex items-center justify-center touch-none cursor-grab active:cursor-grabbing select-none"
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        onWheel={handleWheel}
        onMouseDown={handleMouseDown}
      >
        <svg
          ref={svgRef}
          viewBox={`${currentViewBox.minX} ${currentViewBox.minY} ${currentViewBox.width} ${currentViewBox.height}`}
          className="w-full h-full block pointer-events-auto"
          preserveAspectRatio="xMidYMid meet"
        >
          {/* Room Boundary Walls */}
          <rect
            x={0}
            y={0}
            width={roomW}
            height={roomH}
            fill="#080c14"
            stroke="#1e293b"
            strokeWidth={Math.max(3.5, refW * 0.005)}
            rx={Math.max(6, refW * 0.007)}
          />

          {/* Room Areas Outlines (Exact CAD Area Coordinates) */}
          {room.areas?.map(area => (
            <g key={area.id}>
              <rect
                x={area.x}
                y={area.y}
                width={area.width}
                height={area.height}
                fill={area.color ? `${area.color}` : "rgba(254, 240, 138, 0.06)"}
                stroke="#3b82f6"
                strokeWidth={Math.max(1.5, refW * 0.002)}
                strokeDasharray="5 4"
                rx={4}
              />
              <text
                x={area.x + 8}
                y={area.y + Math.max(16, refW * 0.018)}
                fill="#64748b"
                fontSize={Math.max(11, refW * 0.016)}
                fontWeight="bold"
                className="select-none font-sans opacity-70"
              >
                {area.name}
              </text>
            </g>
          ))}

          {/* CAPA 1: RACKS VECINOS NORMALES (Exact Konva coordinate transform) */}
          {normalRacks.map(rk => {
            return (
              <g 
                key={rk.id} 
                transform={`translate(${rk.absX}, ${rk.absY}) rotate(${rk.rotation || 0})`}
                className="cursor-pointer group"
                onClick={() => {
                  if (wasDraggingRef.current) return;
                  onSelectRack?.(rk.id);
                }}
              >
                <rect
                  x={0}
                  y={0}
                  width={rk.width}
                  height={rk.depth}
                  fill="#1e293b"
                  stroke="#475569"
                  strokeWidth={Math.max(1.2, refW * 0.0018)}
                  rx={2}
                  className="group-hover:fill-slate-700 group-hover:stroke-blue-400 transition-colors"
                />
                <text
                  x={rk.width / 2}
                  y={rk.depth / 2 + Math.max(3.5, refW * 0.005)}
                  textAnchor="middle"
                  fill="#94a3b8"
                  fontSize={Math.max(9.5, refW * 0.014)}
                  fontWeight="bold"
                  className="pointer-events-none font-mono group-hover:fill-white"
                >
                  {rk.name.replace('RACK-', '')}
                </text>
              </g>
            );
          })}

          {/* CAPA 2: OTRAS UBICACIONES DEL MISMO ARTÍCULO (MORADO) */}
          {otherRacks.map(rk => {
            return (
              <g 
                key={rk.id} 
                transform={`translate(${rk.absX}, ${rk.absY}) rotate(${rk.rotation || 0})`}
                className="cursor-pointer group select-none" 
                onClick={() => {
                  if (wasDraggingRef.current) return;
                  onSelectRack?.(rk.id);
                }}
              >
                <rect
                  x={0}
                  y={0}
                  width={rk.width}
                  height={rk.depth}
                  fill="#7e22ce"
                  stroke="#d8b4fe"
                  strokeWidth={Math.max(2, refW * 0.0028)}
                  rx={2.5}
                  className="group-hover:fill-purple-600 transition-colors"
                />
                <text
                  x={rk.width / 2}
                  y={rk.depth / 2 + Math.max(3.5, refW * 0.005)}
                  textAnchor="middle"
                  fill="#ffffff"
                  fontSize={Math.max(10, refW * 0.015)}
                  fontWeight="900"
                  className="pointer-events-none font-mono tracking-tight"
                >
                  📌 {rk.name.replace('RACK-', '')}
                </text>
              </g>
            );
          })}

          {/* CAPA 3: RACK ACTIVO (NARANJA VIBRANTE - SE DIBUJA ENCIMA DE TODOS) */}
          {activeRack && (() => {
            const rk = activeRack;
            return (
              <g 
                key={rk.id} 
                transform={`translate(${rk.absX}, ${rk.absY}) rotate(${rk.rotation || 0})`}
                className="cursor-pointer select-none" 
                onClick={() => {
                  if (wasDraggingRef.current) return;
                  onSelectRack?.(rk.id);
                }}
              >
                {/* Halo fijo centrado exactamente en el perímetro del rack */}
                <rect
                  x={-3}
                  y={-3}
                  width={rk.width + 6}
                  height={rk.depth + 6}
                  fill="rgba(249, 115, 22, 0.2)"
                  stroke="#f59e0b"
                  strokeWidth={Math.max(2, refW * 0.003)}
                  rx={4}
                  className="animate-pulse pointer-events-none"
                />

                {/* Forma principal del Rack activo */}
                <rect
                  x={0}
                  y={0}
                  width={rk.width}
                  height={rk.depth}
                  fill="#ea580c"
                  stroke="#ffffff"
                  strokeWidth={Math.max(2.5, refW * 0.0035)}
                  rx={3}
                />

                {/* Texto centrado limpio dentro del rack con pin */}
                <text
                  x={rk.width / 2}
                  y={rk.depth / 2 + Math.max(4, refW * 0.006)}
                  textAnchor="middle"
                  fill="#ffffff"
                  fontSize={Math.max(10.5, refW * 0.016)}
                  fontWeight="900"
                  className="pointer-events-none font-mono tracking-tight"
                >
                  📍 {rk.name}
                </text>
              </g>
            );
          })()}
        </svg>

        {/* Room / Compass Overlay Badge */}
        <div className="absolute top-2 left-2 bg-slate-950/85 backdrop-blur-sm border border-slate-700/80 rounded-lg px-2 py-1 text-[10px] text-slate-300 flex items-center gap-1.5 shadow-sm pointer-events-none">
          <Compass size={12} className="text-amber-400 shrink-0" />
          <span className="font-bold text-white truncate max-w-[130px]">{room.name}</span>
          {room.level !== undefined && room.level > 0 && (
            <span className="bg-slate-800 text-slate-300 px-1 rounded text-[9px]">
              Nivel {room.level}
            </span>
          )}
        </div>

        {/* Mode Tag Indicator */}
        <div className="absolute bottom-2 left-2 bg-slate-950/85 backdrop-blur-sm border border-slate-700/80 rounded-md px-1.5 py-0.5 text-[9px] font-mono text-slate-300 flex items-center gap-1 pointer-events-none">
          <span className={`w-1.5 h-1.5 rounded-full ${viewMode === 'focused' ? 'bg-amber-400' : 'bg-blue-400'}`} />
          <span>{viewMode === 'focused' ? 'Vista Proximidad' : 'Plano Completo'}</span>
        </div>
      </div>

      {/* Footer Legend */}
      <div className="px-3 py-2 bg-slate-950 border-t border-slate-800/80 flex items-center justify-between text-[10px] text-slate-400 flex-wrap gap-1">
        <div className="flex items-center gap-1.5 font-mono">
          <span className="font-bold text-white flex items-center gap-1 truncate max-w-[140px]">
            <span className="w-2 h-2 rounded-full bg-orange-500 animate-pulse shrink-0"></span>
            {activeRack?.name || 'Rack Actual'}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <span className="flex items-center gap-1">
            <span className="w-2 h-2 rounded bg-orange-500 shrink-0"></span> Actual
          </span>
          {otherLocationRackIds.size > 0 && (
            <span className="flex items-center gap-1 text-purple-300">
              <span className="w-2 h-2 rounded bg-purple-500 shrink-0"></span> Otra ubic.
            </span>
          )}
          <span className="flex items-center gap-1 text-slate-400">
            <span className="w-2 h-2 rounded bg-slate-600 shrink-0"></span> Vecinos
          </span>
        </div>
      </div>
    </div>
  );
};
