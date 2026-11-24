import React, { useState, useRef, useEffect } from 'react';
import { 
  Check, X, RotateCw, Crop, Square, Maximize, 
  Sparkles, Loader2, ZoomIn, ZoomOut
} from 'lucide-react';
import { cropImage, rotateImage, optimizeImage } from '../utils/imageOptimizer';
import { useModalClose } from '../hooks/useModalClose';

interface ImageInteractiveCropperProps {
  imageUrl: string;
  title?: string;
  onApplyCrop: (croppedDataUrl: string) => Promise<void> | void;
  onCancel: () => void;
}

interface CropRect {
  x: number;      // porcentaje 0..100
  y: number;      // porcentaje 0..100
  width: number;  // porcentaje 0..100
  height: number; // porcentaje 0..100
}

const MIN_CROP_PCT = 5;

const clamp = (val: number, min: number, max: number) => {
  return Math.min(Math.max(val, min), max);
};

export const ImageInteractiveCropper: React.FC<ImageInteractiveCropperProps> = ({
  imageUrl,
  title = 'Ajustar Bordes y Recortar Foto',
  onApplyCrop,
  onCancel
}) => {
  const { backdropProps, contentProps } = useModalClose({
    id: 'image-interactive-cropper',
    isOpen: true,
    onClose: onCancel,
  });

  const [currentUrl, setCurrentUrl] = useState<string>(imageUrl);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number }>({ width: 0, height: 0 });
  const [crop, setCrop] = useState<CropRect>({ x: 5, y: 5, width: 90, height: 90 });
  const [zoomScale, setZoomScale] = useState<number>(1);

  const containerRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const cropperTouchRef = useRef<{ dist: number; scale: number } | null>(null);

  // Registro del puntero activo para drag/resize
  const dragRef = useRef<{
    handle: 'move' | 'nw' | 'ne' | 'sw' | 'se' | 'n' | 's' | 'w' | 'e';
    startX: number;
    startY: number;
    initialCrop: CropRect;
  } | null>(null);

  useEffect(() => {
    setCurrentUrl(imageUrl);
  }, [imageUrl]);

  const handleImageLoaded = (e: React.SyntheticEvent<HTMLImageElement>) => {
    const img = e.currentTarget;
    const nw = img.naturalWidth || img.width;
    const nh = img.naturalHeight || img.height;
    setNaturalSize({ width: nw, height: nh });
    setCrop({ x: 5, y: 5, width: 90, height: 90 });
    setZoomScale(1);
  };

  // Manejo de rueda del ratón y touchpad con dos dedos para Zoom
  const handleCropperWheel = (e: React.WheelEvent) => {
    if (dragRef.current) return;
    e.preventDefault();
    e.stopPropagation();
    const factor = e.deltaY < 0 ? 1.15 : 0.87;
    setZoomScale(prev => Math.min(Math.max(prev * factor, 1), 4));
  };

  // Manejo de gestos táctiles de pellizco (Pinch to zoom con dos dedos en celular)
  const handleCropperTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 2) {
      const t1 = e.touches[0];
      const t2 = e.touches[1];
      cropperTouchRef.current = {
        dist: Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY),
        scale: zoomScale
      };
    }
  };

  const handleCropperTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length === 2 && cropperTouchRef.current) {
      e.preventDefault();
      const t1 = e.touches[0];
      const t2 = e.touches[1];
      const dist = Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY);
      const factor = dist / cropperTouchRef.current.dist;
      setZoomScale(Math.min(Math.max(cropperTouchRef.current.scale * factor, 1), 4));
    }
  };

  const handleCropperTouchEnd = (e: React.TouchEvent) => {
    if (e.touches.length < 2) {
      cropperTouchRef.current = null;
    }
  };

  // Rotar imagen 90° dentro del mismo modal de recorte
  const handleRotate = async () => {
    if (isProcessing) return;
    setIsProcessing(true);
    try {
      const rotated = await rotateImage(currentUrl, 90);
      setCurrentUrl(rotated);
      setCrop({ x: 5, y: 5, width: 90, height: 90 });
    } catch (err) {
      console.error('Error rotando en cropper:', err);
    } finally {
      setIsProcessing(false);
    }
  };

  // Preajuste 1:1 Cuadrado
  const handleSetSquare = () => {
    if (naturalSize.width <= 0 || naturalSize.height <= 0) return;
    const { width: nw, height: nh } = naturalSize;

    if (nw >= nh) {
      const targetHeightPct = 80;
      const targetWidthPct = (nh / nw) * targetHeightPct;
      const x = Math.max(0, (100 - targetWidthPct) / 2);
      const y = (100 - targetHeightPct) / 2;
      setCrop({ x, y, width: targetWidthPct, height: targetHeightPct });
    } else {
      const targetWidthPct = 80;
      const targetHeightPct = (nw / nh) * targetWidthPct;
      const x = (100 - targetWidthPct) / 2;
      const y = Math.max(0, (100 - targetHeightPct) / 2);
      setCrop({ x, y, width: targetWidthPct, height: targetHeightPct });
    }
  };

  // Preajuste Ajustar Todo (100%)
  const handleResetFull = () => {
    setCrop({ x: 0, y: 0, width: 100, height: 100 });
  };

  // Preajuste Centrado 80%
  const handleCenter80 = () => {
    setCrop({ x: 10, y: 10, width: 80, height: 80 });
  };

  // Iniciar Pointer Drag
  const handlePointerDown = (
    handle: 'move' | 'nw' | 'ne' | 'sw' | 'se' | 'n' | 's' | 'w' | 'e',
    e: React.PointerEvent
  ) => {
    e.preventDefault();
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignorar si el navegador no soporta capture
    }

    dragRef.current = {
      handle,
      startX: e.clientX,
      startY: e.clientY,
      initialCrop: { ...crop }
    };
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!dragRef.current || !containerRef.current) return;
    e.preventDefault();

    const rect = containerRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const { handle, startX, startY, initialCrop } = dragRef.current;
    const deltaXPct = ((e.clientX - startX) / rect.width) * 100;
    const deltaYPct = ((e.clientY - startY) / rect.height) * 100;

    let { x, y, width, height } = initialCrop;

    if (handle === 'move') {
      const maxX = 100 - width;
      const maxY = 100 - height;
      x = clamp(initialCrop.x + deltaXPct, 0, maxX);
      y = clamp(initialCrop.y + deltaYPct, 0, maxY);
    } else if (handle === 'nw') {
      // Esquina Superior Izquierda: anclada en Bottom-Right
      const right = initialCrop.x + initialCrop.width;
      const bottom = initialCrop.y + initialCrop.height;
      x = clamp(initialCrop.x + deltaXPct, 0, right - MIN_CROP_PCT);
      y = clamp(initialCrop.y + deltaYPct, 0, bottom - MIN_CROP_PCT);
      width = right - x;
      height = bottom - y;
    } else if (handle === 'ne') {
      // Esquina Superior Derecha: anclada en Bottom-Left
      const left = initialCrop.x;
      const bottom = initialCrop.y + initialCrop.height;
      y = clamp(initialCrop.y + deltaYPct, 0, bottom - MIN_CROP_PCT);
      const right = clamp(initialCrop.x + initialCrop.width + deltaXPct, left + MIN_CROP_PCT, 100);
      width = right - left;
      height = bottom - y;
    } else if (handle === 'sw') {
      // Esquina Inferior Izquierda: anclada en Top-Right
      const right = initialCrop.x + initialCrop.width;
      const top = initialCrop.y;
      x = clamp(initialCrop.x + deltaXPct, 0, right - MIN_CROP_PCT);
      const bottom = clamp(initialCrop.y + initialCrop.height + deltaYPct, top + MIN_CROP_PCT, 100);
      width = right - x;
      height = bottom - top;
    } else if (handle === 'se') {
      // Esquina Inferior Derecha: anclada en Top-Left
      const left = initialCrop.x;
      const top = initialCrop.y;
      const right = clamp(initialCrop.x + initialCrop.width + deltaXPct, left + MIN_CROP_PCT, 100);
      const bottom = clamp(initialCrop.y + initialCrop.height + deltaYPct, top + MIN_CROP_PCT, 100);
      width = right - left;
      height = bottom - top;
    } else if (handle === 'n') {
      // Borde Superior
      const bottom = initialCrop.y + initialCrop.height;
      y = clamp(initialCrop.y + deltaYPct, 0, bottom - MIN_CROP_PCT);
      height = bottom - y;
    } else if (handle === 's') {
      // Borde Inferior
      const top = initialCrop.y;
      const bottom = clamp(initialCrop.y + initialCrop.height + deltaYPct, top + MIN_CROP_PCT, 100);
      height = bottom - top;
    } else if (handle === 'w') {
      // Borde Izquierdo
      const right = initialCrop.x + initialCrop.width;
      x = clamp(initialCrop.x + deltaXPct, 0, right - MIN_CROP_PCT);
      width = right - x;
    } else if (handle === 'e') {
      // Borde Derecho
      const left = initialCrop.x;
      const right = clamp(initialCrop.x + initialCrop.width + deltaXPct, left + MIN_CROP_PCT, 100);
      width = right - left;
    }

    setCrop({
      x: Math.round(x * 100) / 100,
      y: Math.round(y * 100) / 100,
      width: Math.round(width * 100) / 100,
      height: Math.round(height * 100) / 100
    });
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    if (dragRef.current) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignorar
      }
      dragRef.current = null;
    }
  };

  // Confirmar y aplicar el recorte
  const handleConfirm = async () => {
    if (isProcessing || naturalSize.width <= 0 || naturalSize.height <= 0) return;
    setIsProcessing(true);

    try {
      const pixelX = Math.round((crop.x / 100) * naturalSize.width);
      const pixelY = Math.round((crop.y / 100) * naturalSize.height);
      const pixelW = Math.max(10, Math.round((crop.width / 100) * naturalSize.width));
      const pixelH = Math.max(10, Math.round((crop.height / 100) * naturalSize.height));

      const croppedUrl = await cropImage(currentUrl, {
        x: pixelX,
        y: pixelY,
        width: pixelW,
        height: pixelH
      });

      const optimized = await optimizeImage(croppedUrl, 1000, 1000, 0.88);
      await onApplyCrop(optimized.dataUrl);
    } catch (err) {
      console.error('Error aplicando recorte interactivo:', err);
    } finally {
      setIsProcessing(false);
    }
  };

  // Cálculo en píxeles para mostrar en el badge
  const cropPixelWidth = naturalSize.width > 0 ? Math.round((crop.width / 100) * naturalSize.width) : 0;
  const cropPixelHeight = naturalSize.height > 0 ? Math.round((crop.height / 100) * naturalSize.height) : 0;

  return (
    <div 
      className="fixed inset-0 z-[220] bg-slate-950/85 backdrop-blur-md flex items-center justify-center p-2 sm:p-4 animate-in fade-in duration-200"
      {...backdropProps}
    >
      <div 
        className="bg-slate-900 border border-slate-800 text-white rounded-3xl shadow-2xl max-w-2xl w-full flex flex-col max-h-[95vh] overflow-hidden"
        {...contentProps}
      >
        
        {/* Cabecera */}
        <div className="flex items-center justify-between px-5 py-3.5 bg-slate-950 border-b border-slate-800 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-amber-500/20 text-amber-400 rounded-xl border border-amber-500/30">
              <Crop size={18} />
            </div>
            <div>
              <h3 className="text-sm font-black tracking-tight flex items-center gap-2">
                {title}
              </h3>
              <p className="text-[11px] text-slate-400">
                Arrastra las esquinas o el interior para encuadrar la pieza al ras
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={isProcessing}
            className="p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg cursor-pointer transition-colors"
          >
            <X size={18} />
          </button>
        </div>

        {/* Zona del Lienzo Interactivo */}
        <div 
          className="p-3 sm:p-4 flex-1 flex flex-col items-center justify-center overflow-auto bg-slate-950/70 select-none touch-none min-h-[300px]"
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onWheel={handleCropperWheel}
          onTouchStart={handleCropperTouchStart}
          onTouchMove={handleCropperTouchMove}
          onTouchEnd={handleCropperTouchEnd}
        >
          {/* Contenedor que abraza EXACTAMENTE las dimensiones de la imagen */}
          <div 
            ref={containerRef}
            className="relative inline-block select-none touch-none overflow-hidden rounded-xl border border-slate-800 shadow-2xl max-h-[56vh] max-w-full transition-transform duration-75 will-change-transform"
            style={{ 
              WebkitUserSelect: 'none', 
              userSelect: 'none',
              transform: `scale(${zoomScale})`,
              transformOrigin: 'center center'
            }}
          >
            <img
              ref={imageRef}
              src={currentUrl}
              alt="Para recortar"
              onLoad={handleImageLoaded}
              className="max-h-[56vh] max-w-full block object-contain pointer-events-none select-none"
              draggable={false}
            />

            {/* Cuadro de Selección Interactivo con sombra hacia afuera (Crop Box) */}
            <div
              className="absolute border-2 border-amber-400 touch-none select-none cursor-move transition-all duration-75"
              style={{
                top: `${crop.y}%`,
                left: `${crop.x}%`,
                width: `${crop.width}%`,
                height: `${crop.height}%`,
                boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.65)'
              }}
              onPointerDown={(e) => handlePointerDown('move', e)}
            >
              {/* Cuadrícula de tercios (3x3) para encuadre profesional */}
              <div className="absolute inset-0 grid grid-cols-3 grid-rows-3 pointer-events-none opacity-60">
                <div className="border-r border-b border-amber-300/40" />
                <div className="border-r border-b border-amber-300/40" />
                <div className="border-b border-amber-300/40" />
                <div className="border-r border-b border-amber-300/40" />
                <div className="border-r border-b border-amber-300/40" />
                <div className="border-b border-amber-300/40" />
                <div className="border-r border-amber-300/40" />
                <div className="border-r border-amber-300/40" />
                <div />
              </div>

              {/* Indicador flotante de resolución en píxeles */}
              <div className="absolute top-1 left-1 bg-amber-500 text-slate-950 font-mono font-black text-[9px] px-1.5 py-0.5 rounded shadow pointer-events-none">
                {cropPixelWidth > 0 ? `${cropPixelWidth} × ${cropPixelHeight} px` : `${Math.round(crop.width)}%`}
              </div>

              {/* ===== ESQUINAS ROBUSTAS PARA ARRASTRE TÁCTIL (Corner Handles) ===== */}

              {/* Esquina Superior Izquierda (NW) */}
              <div
                className="absolute -top-3.5 -left-3.5 w-9 h-9 flex items-center justify-center cursor-nwse-resize touch-none z-30 group"
                onPointerDown={(e) => handlePointerDown('nw', e)}
              >
                {/* Visual Bracket L */}
                <div className="w-5 h-5 border-t-4 border-l-4 border-amber-400 rounded-tl-sm shadow-md transition-transform group-hover:scale-125" />
              </div>

              {/* Esquina Superior Derecha (NE) */}
              <div
                className="absolute -top-3.5 -right-3.5 w-9 h-9 flex items-center justify-center cursor-nesw-resize touch-none z-30 group"
                onPointerDown={(e) => handlePointerDown('ne', e)}
              >
                {/* Visual Bracket L invertida */}
                <div className="w-5 h-5 border-t-4 border-r-4 border-amber-400 rounded-tr-sm shadow-md transition-transform group-hover:scale-125" />
              </div>

              {/* Esquina Inferior Izquierda (SW) */}
              <div
                className="absolute -bottom-3.5 -left-3.5 w-9 h-9 flex items-center justify-center cursor-nesw-resize touch-none z-30 group"
                onPointerDown={(e) => handlePointerDown('sw', e)}
              >
                {/* Visual Bracket L abajo */}
                <div className="w-5 h-5 border-b-4 border-l-4 border-amber-400 rounded-bl-sm shadow-md transition-transform group-hover:scale-125" />
              </div>

              {/* Esquina Inferior Derecha (SE) */}
              <div
                className="absolute -bottom-3.5 -right-3.5 w-9 h-9 flex items-center justify-center cursor-nwse-resize touch-none z-30 group"
                onPointerDown={(e) => handlePointerDown('se', e)}
              >
                {/* Visual Bracket L abajo der */}
                <div className="w-5 h-5 border-b-4 border-r-4 border-amber-400 rounded-br-sm shadow-md transition-transform group-hover:scale-125" />
              </div>

              {/* ===== BORDES LATERALES PARA AJUSTE DE UN SOLO EJE ===== */}

              {/* Borde Superior (N) */}
              <div
                className="absolute -top-2 left-6 right-6 h-5 cursor-ns-resize touch-none flex items-center justify-center z-20 group"
                onPointerDown={(e) => handlePointerDown('n', e)}
              >
                <div className="w-8 h-1 bg-amber-400 rounded-full opacity-60 group-hover:opacity-100" />
              </div>

              {/* Borde Inferior (S) */}
              <div
                className="absolute -bottom-2 left-6 right-6 h-5 cursor-ns-resize touch-none flex items-center justify-center z-20 group"
                onPointerDown={(e) => handlePointerDown('s', e)}
              >
                <div className="w-8 h-1 bg-amber-400 rounded-full opacity-60 group-hover:opacity-100" />
              </div>

              {/* Borde Izquierdo (W) */}
              <div
                className="absolute -left-2 top-6 bottom-6 w-5 cursor-ew-resize touch-none flex items-center justify-center z-20 group"
                onPointerDown={(e) => handlePointerDown('w', e)}
              >
                <div className="h-8 w-1 bg-amber-400 rounded-full opacity-60 group-hover:opacity-100" />
              </div>

              {/* Borde Derecho (E) */}
              <div
                className="absolute -right-2 top-6 bottom-6 w-5 cursor-ew-resize touch-none flex items-center justify-center z-20 group"
                onPointerDown={(e) => handlePointerDown('e', e)}
              >
                <div className="h-8 w-1 bg-amber-400 rounded-full opacity-60 group-hover:opacity-100" />
              </div>
            </div>
          </div>
        </div>

        {/* Barra de herramientas inferior (Preajustes y Acciones) */}
        <div className="p-3.5 bg-slate-950 border-t border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-3 shrink-0">
          
          {/* Preajustes rápidos */}
          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-1.5 w-full sm:w-auto">
            <button
              type="button"
              onClick={handleRotate}
              disabled={isProcessing}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold rounded-xl border border-slate-700 cursor-pointer active:scale-95 transition-all"
              title="Girar imagen 90° si fue tomada horizontal"
            >
              <RotateCw size={13} className="text-amber-400" />
              <span>Girar 90°</span>
            </button>

            <button
              type="button"
              onClick={handleSetSquare}
              disabled={isProcessing}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold rounded-xl border border-slate-700 cursor-pointer active:scale-95 transition-all"
              title="Ajustar a proporción cuadrada 1:1 para catálogo"
            >
              <Square size={13} className="text-blue-400" />
              <span>Cuadrado 1:1</span>
            </button>

            <button
              type="button"
              onClick={handleCenter80}
              disabled={isProcessing}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold rounded-xl border border-slate-700 cursor-pointer active:scale-95 transition-all"
              title="Centrar recuadro al 80%"
            >
              <Sparkles size={13} className="text-purple-400" />
              <span>Centrar (80%)</span>
            </button>

            <button
              type="button"
              onClick={handleResetFull}
              disabled={isProcessing}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white text-xs font-bold rounded-xl border border-slate-700 cursor-pointer active:scale-95 transition-all"
              title="Restablecer tamaño completo (100%)"
            >
              <Maximize size={13} />
              <span>Todo (100%)</span>
            </button>

            {/* Selector de Zoom */}
            <div className="flex items-center gap-1 bg-slate-900 border border-slate-700/80 rounded-xl px-1.5 py-0.5 ml-1">
              <button
                type="button"
                onClick={() => setZoomScale(prev => Math.max(prev / 1.25, 1))}
                disabled={zoomScale <= 1}
                className="p-1 text-slate-400 hover:text-white active:scale-90 disabled:opacity-30 cursor-pointer transition-colors"
                title="Alejar (-)"
              >
                <ZoomOut size={13} />
              </button>
              <span className="text-[10px] font-mono font-bold text-amber-400 min-w-[34px] text-center">
                {Math.round(zoomScale * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setZoomScale(prev => Math.min(prev * 1.25, 4))}
                disabled={zoomScale >= 4}
                className="p-1 text-slate-400 hover:text-white active:scale-90 disabled:opacity-30 cursor-pointer transition-colors"
                title="Acercar (+)"
              >
                <ZoomIn size={13} />
              </button>
            </div>
          </div>

          {/* Botones de acción Confirmar / Cancelar */}
          <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
            <button
              type="button"
              onClick={onCancel}
              disabled={isProcessing}
              className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold rounded-xl border border-slate-700 cursor-pointer transition-colors"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={handleConfirm}
              disabled={isProcessing}
              className="flex items-center gap-2 px-5 py-2 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-black text-xs rounded-xl shadow-lg cursor-pointer transition-all active:scale-95 disabled:opacity-50"
            >
              {isProcessing ? (
                <>
                  <Loader2 size={15} className="animate-spin" />
                  <span>Procesando...</span>
                </>
              ) : (
                <>
                  <Check size={16} />
                  <span>Aplicar Recorte</span>
                </>
              )}
            </button>
          </div>
        </div>

      </div>
    </div>
  );
};
