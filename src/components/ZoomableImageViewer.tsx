import React, { useState, useRef, useEffect, useCallback } from 'react';
import { ZoomIn, ZoomOut, RotateCcw } from 'lucide-react';

interface ZoomableImageViewerProps {
  src: string;
  alt?: string;
  className?: string;
}

export const ZoomableImageViewer: React.FC<ZoomableImageViewerProps> = ({
  src,
  alt = 'Foto',
  className = ''
}) => {
  const [scale, setScale] = useState<number>(1);
  const [position, setPosition] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState<boolean>(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const dragStartRef = useRef<{ x: number; y: number; posX: number; posY: number } | null>(null);
  const touchStartRef = useRef<{
    dist: number;
    scale: number;
    posX: number;
    posY: number;
    centerX: number;
    centerY: number;
  } | null>(null);
  const lastTapRef = useRef<number>(0);

  // Resetear zoom cuando cambia la foto
  useEffect(() => {
    setScale(1);
    setPosition({ x: 0, y: 0 });
  }, [src]);

  // Manejo de rueda del ratón y touchpad (dos dedos)
  const handleWheel = useCallback((e: React.WheelEvent) => {
    e.preventDefault();
    e.stopPropagation();

    const zoomFactor = e.deltaY < 0 ? 1.15 : 0.87;
    setScale(prevScale => {
      const nextScale = Math.min(Math.max(prevScale * zoomFactor, 1), 6);
      if (nextScale <= 1.01) {
        setPosition({ x: 0, y: 0 });
        return 1;
      }

      // Zoom hacia el cursor del ratón
      if (containerRef.current) {
        const rect = containerRef.current.getBoundingClientRect();
        const cursorX = e.clientX - rect.left - rect.width / 2;
        const cursorY = e.clientY - rect.top - rect.height / 2;

        setPosition(prevPos => ({
          x: cursorX - ((cursorX - prevPos.x) / prevScale) * nextScale,
          y: cursorY - ((cursorY - prevPos.y) / prevScale) * nextScale
        }));
      }

      return nextScale;
    });
  }, []);

  // Manejo de Pointer / Mouse drag cuando scale > 1
  const handlePointerDown = (e: React.PointerEvent) => {
    if (scale <= 1) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch { /* ignore */ }

    setIsDragging(true);
    dragStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      posX: position.x,
      posY: position.y
    };
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!isDragging || !dragStartRef.current || scale <= 1) return;
    e.preventDefault();

    const dx = e.clientX - dragStartRef.current.x;
    const dy = e.clientY - dragStartRef.current.y;

    setPosition({
      x: dragStartRef.current.posX + dx,
      y: dragStartRef.current.posY + dy
    });
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    if (isDragging) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch { /* ignore */ }
      setIsDragging(false);
      dragStartRef.current = null;
    }
  };

  // Doble toque / doble clic para alternar zoom (1x <-> 2.5x)
  const handleDoubleClick = (e: React.MouseEvent) => {
    e.preventDefault();
    if (scale > 1.2) {
      setScale(1);
      setPosition({ x: 0, y: 0 });
    } else {
      if (containerRef.current) {
        const rect = containerRef.current.getBoundingClientRect();
        const cursorX = e.clientX - rect.left - rect.width / 2;
        const cursorY = e.clientY - rect.top - rect.height / 2;
        setScale(2.5);
        setPosition({
          x: -cursorX * 1.5,
          y: -cursorY * 1.5
        });
      } else {
        setScale(2.5);
      }
    }
  };

  // Gestos táctiles nativos (Pinch to zoom con dos dedos en celular)
  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 2) {
      // Pinch con 2 dedos
      const t1 = e.touches[0];
      const t2 = e.touches[1];
      const dist = Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY);
      const centerX = (t1.clientX + t2.clientX) / 2;
      const centerY = (t1.clientY + t2.clientY) / 2;

      touchStartRef.current = {
        dist,
        scale,
        posX: position.x,
        posY: position.y,
        centerX,
        centerY
      };
    } else if (e.touches.length === 1) {
      // Detección de doble toque táctil
      const now = Date.now();
      if (now - lastTapRef.current < 300) {
        // Doble tap detectado
        const touch = e.touches[0];
        if (scale > 1.2) {
          setScale(1);
          setPosition({ x: 0, y: 0 });
        } else {
          setScale(2.5);
          if (containerRef.current) {
            const rect = containerRef.current.getBoundingClientRect();
            const cx = touch.clientX - rect.left - rect.width / 2;
            const cy = touch.clientY - rect.top - rect.height / 2;
            setPosition({ x: -cx * 1.5, y: -cy * 1.5 });
          }
        }
      }
      lastTapRef.current = now;

      if (scale > 1) {
        const t = e.touches[0];
        setIsDragging(true);
        dragStartRef.current = {
          x: t.clientX,
          y: t.clientY,
          posX: position.x,
          posY: position.y
        };
      }
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length === 2 && touchStartRef.current) {
      e.preventDefault();
      const t1 = e.touches[0];
      const t2 = e.touches[1];
      const currentDist = Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY);
      const factor = currentDist / touchStartRef.current.dist;
      const nextScale = Math.min(Math.max(touchStartRef.current.scale * factor, 1), 6);

      setScale(nextScale);
      if (nextScale <= 1.01) {
        setPosition({ x: 0, y: 0 });
      }
    } else if (e.touches.length === 1 && isDragging && dragStartRef.current && scale > 1) {
      e.preventDefault();
      const t = e.touches[0];
      const dx = t.clientX - dragStartRef.current.x;
      const dy = t.clientY - dragStartRef.current.y;
      setPosition({
        x: dragStartRef.current.posX + dx,
        y: dragStartRef.current.posY + dy
      });
    }
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (e.touches.length < 2) {
      touchStartRef.current = null;
    }
    if (e.touches.length === 0) {
      setIsDragging(false);
      dragStartRef.current = null;
      if (scale <= 1.05) {
        setScale(1);
        setPosition({ x: 0, y: 0 });
      }
    }
  };

  const handleZoomIn = () => {
    setScale(prev => Math.min(prev * 1.35, 6));
  };

  const handleZoomOut = () => {
    setScale(prev => {
      const next = Math.max(prev / 1.35, 1);
      if (next <= 1.01) setPosition({ x: 0, y: 0 });
      return next;
    });
  };

  const handleReset = () => {
    setScale(1);
    setPosition({ x: 0, y: 0 });
  };

  return (
    <div 
      ref={containerRef}
      className={`relative w-full h-full flex items-center justify-center overflow-hidden select-none touch-none ${className}`}
      onWheel={handleWheel}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onDoubleClick={handleDoubleClick}
      style={{ cursor: scale > 1 ? (isDragging ? 'grabbing' : 'grab') : 'zoom-in' }}
    >
      {/* Imagen con transformaciones de escala y posición */}
      <img
        src={src}
        alt={alt}
        className="max-w-full max-h-[70vh] object-contain rounded-2xl shadow-2xl transition-transform duration-75 select-none pointer-events-none will-change-transform"
        style={{
          transform: `translate3d(${position.x}px, ${position.y}px, 0) scale(${scale})`,
          transformOrigin: 'center center'
        }}
        draggable={false}
      />

      {/* Botonera flotante de Zoom para control táctil y ratón */}
      <div 
        className="absolute bottom-3 right-3 sm:bottom-4 sm:right-4 z-30 flex items-center gap-1 bg-slate-900/90 backdrop-blur-md px-2.5 py-1.5 rounded-2xl border border-white/15 shadow-2xl text-white"
        onClick={e => e.stopPropagation()}
        onPointerDown={e => e.stopPropagation()}
        onTouchStart={e => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={handleZoomOut}
          disabled={scale <= 1}
          className="p-1.5 hover:bg-white/10 active:scale-90 rounded-lg text-slate-300 hover:text-white transition-all disabled:opacity-40 cursor-pointer"
          title="Alejar (-)"
        >
          <ZoomOut size={16} />
        </button>

        <span className="font-mono font-bold text-xs px-2 min-w-[50px] text-center text-amber-400">
          {Math.round(scale * 100)}%
        </span>

        <button
          type="button"
          onClick={handleZoomIn}
          disabled={scale >= 6}
          className="p-1.5 hover:bg-white/10 active:scale-90 rounded-lg text-slate-300 hover:text-white transition-all disabled:opacity-40 cursor-pointer"
          title="Acercar (+)"
        >
          <ZoomIn size={16} />
        </button>

        {scale > 1 && (
          <button
            type="button"
            onClick={handleReset}
            className="p-1.5 hover:bg-white/10 active:scale-90 rounded-lg text-amber-400 hover:text-amber-300 transition-all ml-0.5 border-l border-white/10 pl-2 cursor-pointer"
            title="Restablecer zoom al 100%"
          >
            <RotateCcw size={15} />
          </button>
        )}
      </div>

      {/* Mensaje de ayuda breve en primera vista */}
      {scale === 1 && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 pointer-events-none bg-black/60 backdrop-blur-xs text-slate-300 text-[11px] font-medium px-3 py-1 rounded-full border border-white/10 shadow-lg flex items-center gap-1.5 opacity-75 hover:opacity-100 transition-opacity">
          <span>🔍 Rueda del ratón o 2 dedos para hacer zoom</span>
        </div>
      )}
    </div>
  );
};
