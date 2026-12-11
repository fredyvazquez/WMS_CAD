import React, { useState, useRef, useEffect } from 'react';
import { 
  X, Camera, Upload, Trash2, Check, Sparkles, 
  Eye, AlertCircle, Sliders, SwitchCamera, Loader2, ShieldCheck,
  RotateCw, Crop, Zap, ZapOff, ZoomIn, ZoomOut
} from 'lucide-react';
import { optimizeImage, removeBackground, formatBytes, rotateImage } from '../utils/imageOptimizer';
import { ImageInteractiveCropper } from './ImageInteractiveCropper';
import type { ArticleImage } from '../types';
import { useModalClose } from '../hooks/useModalClose';

interface ArticlePhotoManagerModalProps {
  articleId: string;
  articleDescription: string;
  initialImages: ArticleImage[];
  initialTab?: 'GALLERY' | 'CAMERA' | 'REVIEW_BG';
  onSave: (images: ArticleImage[]) => Promise<void>;
  onClose: () => void;
}

interface PhotoDraft {
  id: string;
  url: string; // URL optimizada actual
  originalUrl: string; // URL original de captura
  bgRemovedUrl?: string; // URL con fondo removido
  hasBgRemoved: boolean;
  isProcessingBg: boolean;
  sizeBytes: number;
  originalSizeBytes: number;
  caption?: string;
  createdAt: string;
}

export const ArticlePhotoManagerModal: React.FC<ArticlePhotoManagerModalProps> = ({
  articleId,
  articleDescription,
  initialImages,
  initialTab = 'GALLERY',
  onSave,
  onClose
}) => {
  const { backdropProps, contentProps } = useModalClose({
    id: `photo-manager-${articleId}`,
    isOpen: true,
    onClose,
  });

  // Lista de fotos en borrador (máximo 5)
  const [photos, setPhotos] = useState<PhotoDraft[]>(() => {
    return initialImages.map(img => ({
      id: img.id,
      url: img.url,
      originalUrl: img.originalUrl || img.url,
      bgRemovedUrl: img.hasBgRemoved ? img.url : undefined,
      hasBgRemoved: Boolean(img.hasBgRemoved),
      isProcessingBg: false,
      sizeBytes: img.sizeBytes || 0,
      originalSizeBytes: img.sizeBytes || 0,
      caption: img.caption,
      createdAt: img.createdAt || new Date().toISOString()
    }));
  });

  const [activeTab, setActiveTab] = useState<'GALLERY' | 'CAMERA' | 'REVIEW_BG'>(initialTab);
  const [selectedPhotoIndex, setSelectedPhotoIndex] = useState<number>(0);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Parámetros para remoción de fondo
  const [bgTolerance, setBgTolerance] = useState<number>(32);
  const bgFeather = 2;
  const [bgMode, setBgMode] = useState<'transparent' | 'white' | 'light_gray'>('transparent');
  const [isBatchProcessing, setIsBatchProcessing] = useState(false);

  // Estados para Linterna / Flash en cámara
  const [isTorchOn, setIsTorchOn] = useState(false);
  const [isTorchSupported, setIsTorchSupported] = useState(true);

  // Estados para Rotación y Recorte de bordes
  const [isRotating, setIsRotating] = useState(false);
  const [croppingIndex, setCroppingIndex] = useState<number | null>(null);

  // Referencias para la cámara en vivo
  const videoRef = useRef<HTMLVideoElement>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const [isCameraActive, setIsCameraActive] = useState(false);
  const [cameraFacing, setCameraFacing] = useState<'environment' | 'user'>('environment');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [videoAspect, setVideoAspect] = useState<number>(4 / 3);
  const [isCompactLandscape, setIsCompactLandscape] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.innerWidth > window.innerHeight && window.innerHeight <= 580;
  });
  const [cameraZoom, setCameraZoom] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('wms_camera_zoom'));
      return !isNaN(saved) && saved >= 1 && saved <= 4 ? saved : 1;
    } catch {
      return 1;
    }
  });
  const [hwZoomRange, setHwZoomRange] = useState<{ min: number; max: number; step: number } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Sincronizar aspect ratio real del stream de video y orientación del celular
  const syncVideoAspect = () => {
    const v = videoRef.current;
    if (v && v.videoWidth > 0 && v.videoHeight > 0) {
      setVideoAspect(v.videoWidth / v.videoHeight);
    }
  };

  useEffect(() => {
    const handleResizeOrRotate = () => {
      setIsCompactLandscape(window.innerWidth > window.innerHeight && window.innerHeight <= 580);
      setTimeout(syncVideoAspect, 120);
    };
    window.addEventListener('resize', handleResizeOrRotate);
    window.addEventListener('orientationchange', handleResizeOrRotate);
    return () => {
      window.removeEventListener('resize', handleResizeOrRotate);
      window.removeEventListener('orientationchange', handleResizeOrRotate);
    };
  }, []);

  // Aplicar zoom de hardware si el lente lo soporta y persistir en localStorage
  const applyZoomToTrack = async (zoomVal: number, range = hwZoomRange) => {
    const track = mediaStreamRef.current?.getVideoTracks()?.[0];
    if (!track || !range) return;
    const hwVal = Math.min(Math.max(zoomVal, range.min), range.max);
    try {
      await (track as any).applyConstraints({
        advanced: [{ zoom: hwVal }]
      });
    } catch (err) {
      console.warn('⚡ [Camera] applyConstraints zoom warning:', err);
    }
  };

  const updateCameraZoom = (nextZoom: number) => {
    const clamped = Math.round(Math.min(Math.max(nextZoom, 1), 4) * 10) / 10;
    setCameraZoom(clamped);
    try {
      localStorage.setItem('wms_camera_zoom', String(clamped));
    } catch { /* ignore */ }
    applyZoomToTrack(clamped);
  };

  // Calcular factor de zoom digital residual (1 si el hardware ya cubre el zoom pedido)
  const digitalZoomScale = hwZoomRange
    ? (cameraZoom > hwZoomRange.max ? cameraZoom / hwZoomRange.max : 1)
    : cameraZoom;

  // Detener la cámara al salir o cambiar de pestaña
  const stopCamera = () => {
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach(track => {
        try {
          track.stop();
        } catch { /* ignore */ }
      });
      mediaStreamRef.current = null;
    }
    setIsCameraActive(false);
    setIsTorchOn(false);
    setHwZoomRange(null);
  };

  // Alternar linterna / flash
  const toggleTorch = async () => {
    if (!mediaStreamRef.current) return;
    const track = mediaStreamRef.current.getVideoTracks()[0];
    if (!track) return;
    try {
      const nextTorch = !isTorchOn;
      await (track as any).applyConstraints({
        advanced: [{ torch: nextTorch }]
      }).catch((err: any) => {
        console.warn('⚡ [Camera] applyConstraints torch warning:', err);
      });
      setIsTorchOn(nextTorch);
    } catch (err) {
      console.warn('Error al alternar linterna/flash:', err);
      setIsTorchOn(false);
    }
  };

  // Iniciar la cámara
  const startCamera = async (facing: 'environment' | 'user' = cameraFacing) => {
    stopCamera();
    setCameraError(null);
    try {
      const constraints: MediaStreamConstraints = {
        video: {
          facingMode: { ideal: facing },
          width: { ideal: 1920 },
          height: { ideal: 1080 }
        },
        audio: false
      };

      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      mediaStreamRef.current = stream;
      const track = stream.getVideoTracks()[0];
      if (track) {
        const caps = (track.getCapabilities && track.getCapabilities()) as any;
        setIsTorchSupported(Boolean(caps && 'torch' in caps) || true);
        if (caps && caps.zoom && typeof caps.zoom.max === 'number' && caps.zoom.max > 1) {
          const range = {
            min: Number(caps.zoom.min) || 1,
            max: Number(caps.zoom.max),
            step: Number(caps.zoom.step) || 0.1
          };
          setHwZoomRange(range);
          if (cameraZoom > 1) {
            await applyZoomToTrack(cameraZoom, range);
          }
        } else {
          setHwZoomRange(null);
        }
      }

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
        syncVideoAspect();
      }
      setIsCameraActive(true);
    } catch (err: any) {
      console.warn('Error al iniciar cámara:', err);
      // Fallback a cualquier cámara disponible
      try {
        const fallbackStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        mediaStreamRef.current = fallbackStream;
        if (videoRef.current) {
          videoRef.current.srcObject = fallbackStream;
          await videoRef.current.play().catch(() => {});
          syncVideoAspect();
        }
        setIsCameraActive(true);
      } catch (fErr: any) {
        setCameraError('No se pudo acceder a la cámara. Verifica los permisos del navegador.');
      }
    }
  };

  useEffect(() => {
    if (initialTab === 'CAMERA') {
      startCamera();
    }
    return () => {
      stopCamera();
    };
  }, []);

  // Cambiar entre cámara trasera y delantera
  const toggleCameraFacing = () => {
    const nextFacing = cameraFacing === 'environment' ? 'user' : 'environment';
    setCameraFacing(nextFacing);
    startCamera(nextFacing);
  };

  // Capturar foto desde el video stream (respetando exactamente el recuadro y el zoom)
  const handleCapturePhoto = async () => {
    if (!videoRef.current || photos.length >= 5) return;

    try {
      const video = videoRef.current;
      const vw = video.videoWidth || 1280;
      const vh = video.videoHeight || 720;
      const dScale = digitalZoomScale > 1 ? digitalZoomScale : 1;

      const srcW = Math.round(vw / dScale);
      const srcH = Math.round(vh / dScale);
      const srcX = Math.round((vw - srcW) / 2);
      const srcY = Math.round((vh - srcH) / 2);

      const canvas = document.createElement('canvas');
      canvas.width = srcW;
      canvas.height = srcH;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.drawImage(video, srcX, srcY, srcW, srcH, 0, 0, srcW, srcH);
      const rawDataUrl = canvas.toDataURL('image/jpeg', 0.92);

      // Optimizar inmediatamente para no saturar memoria/servidor
      const opt = await optimizeImage(rawDataUrl, 1000, 1000, 0.82);

      const newDraft: PhotoDraft = {
        id: `img-${Date.now()}-${Math.random().toString(36).substring(7)}`,
        url: opt.dataUrl,
        originalUrl: opt.dataUrl,
        hasBgRemoved: false,
        isProcessingBg: false,
        sizeBytes: opt.sizeBytes,
        originalSizeBytes: opt.originalSizeBytes,
        createdAt: new Date().toISOString()
      };

      setPhotos(prev => [...prev.slice(0, 4), newDraft]);

      // Si alcanzamos 5 fotos, salir de la cámara y volver a la galería
      if (photos.length + 1 >= 5) {
        stopCamera();
        setActiveTab('GALLERY');
      }
    } catch (err: any) {
      setErrorMessage('Error al capturar foto: ' + (err?.message || err));
    }
  };

  // Manejo de carga de archivos desde galería / disco
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    const availableSlots = 5 - photos.length;
    if (availableSlots <= 0) {
      setErrorMessage('Ya tienes 5 fotos registradas (máximo permitido).');
      return;
    }

    const filesToProcess = Array.from(files).slice(0, availableSlots);
    setErrorMessage(null);

    try {
      const newDrafts: PhotoDraft[] = [];
      for (const file of filesToProcess) {
        const opt = await optimizeImage(file, 1000, 1000, 0.82);
        newDrafts.push({
          id: `img-${Date.now()}-${Math.random().toString(36).substring(7)}`,
          url: opt.dataUrl,
          originalUrl: opt.dataUrl,
          hasBgRemoved: false,
          isProcessingBg: false,
          sizeBytes: opt.sizeBytes,
          originalSizeBytes: opt.originalSizeBytes,
          createdAt: new Date().toISOString()
        });
      }

      setPhotos(prev => [...prev, ...newDrafts].slice(0, 5));
    } catch (err: any) {
      setErrorMessage('Error al optimizar imagen subida: ' + (err?.message || err));
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  // Eliminar una foto del borrador
  const handleDeletePhoto = (index: number) => {
    setPhotos(prev => prev.filter((_, i) => i !== index));
    if (selectedPhotoIndex >= photos.length - 1) {
      setSelectedPhotoIndex(Math.max(0, photos.length - 2));
    }
  };

  // Rotar foto 90 grados a la derecha (sentido horario)
  const handleRotatePhoto = async (index: number, degrees = 90) => {
    const photo = photos[index];
    if (!photo || isRotating) return;

    setIsRotating(true);
    setErrorMessage(null);
    try {
      const rotatedUrl = await rotateImage(photo.url, degrees);
      let rotatedOriginal = photo.originalUrl;
      if (photo.originalUrl && photo.originalUrl !== photo.url) {
        rotatedOriginal = await rotateImage(photo.originalUrl, degrees);
      } else {
        rotatedOriginal = rotatedUrl;
      }

      let rotatedBgRemoved = photo.bgRemovedUrl;
      if (photo.bgRemovedUrl) {
        rotatedBgRemoved = await rotateImage(photo.bgRemovedUrl, degrees);
      }

      const opt = await optimizeImage(rotatedUrl, 1000, 1000, 0.85);

      setPhotos(prev => prev.map((p, i) => {
        if (i !== index) return p;
        return {
          ...p,
          url: opt.dataUrl,
          originalUrl: rotatedOriginal,
          bgRemovedUrl: rotatedBgRemoved,
          sizeBytes: opt.sizeBytes
        };
      }));
    } catch (err: any) {
      console.error('Error rotando imagen:', err);
      setErrorMessage('No se pudo rotar la foto: ' + (err?.message || err));
    } finally {
      setIsRotating(false);
    }
  };

  // Abrir editor de recorte / bordes interactivo
  const openCropModal = (index: number) => {
    setCroppingIndex(index);
  };

  // Procesar remoción de fondo para una foto individual
  const processSingleBgRemoval = async (index: number, options = { tolerance: bgTolerance, feather: bgFeather, mode: bgMode }) => {
    const photo = photos[index];
    if (!photo) return;

    setPhotos(prev => prev.map((p, i) => i === index ? { ...p, isProcessingBg: true } : p));

    try {
      const processedUrl = await removeBackground(photo.originalUrl, {
        tolerance: options.tolerance,
        feather: options.feather,
        backgroundMode: options.mode,
        protectCenter: true
      });

      // Optimizar el resultado
      const opt = await optimizeImage(processedUrl, 1000, 1000, 0.85);

      setPhotos(prev => prev.map((p, i) => {
        if (i !== index) return p;
        return {
          ...p,
          url: opt.dataUrl,
          bgRemovedUrl: opt.dataUrl,
          hasBgRemoved: true,
          isProcessingBg: false,
          sizeBytes: opt.sizeBytes
        };
      }));
    } catch (err: any) {
      console.error('Error al quitar fondo:', err);
      setPhotos(prev => prev.map((p, i) => i === index ? { ...p, isProcessingBg: false } : p));
      setErrorMessage('No se pudo quitar el fondo a la foto: ' + (err?.message || err));
    }
  };

  // Procesar remoción de fondo por lotes para todas las fotos
  const handleBatchRemoveBackground = async () => {
    if (photos.length === 0) return;
    setIsBatchProcessing(true);
    setErrorMessage(null);

    try {
      for (let i = 0; i < photos.length; i++) {
        await processSingleBgRemoval(i, { tolerance: bgTolerance, feather: bgFeather, mode: bgMode });
      }
      setActiveTab('REVIEW_BG');
    } catch (err: any) {
      setErrorMessage('Error durante el procesamiento por lotes: ' + (err?.message || err));
    } finally {
      setIsBatchProcessing(false);
    }
  };

  // Alternar entre foto original y foto sin fondo
  const togglePhotoOriginal = (index: number) => {
    setPhotos(prev => prev.map((p, i) => {
      if (i !== index) return p;
      if (!p.bgRemovedUrl) return p;
      const nextBgRemoved = !p.hasBgRemoved;
      return {
        ...p,
        hasBgRemoved: nextBgRemoved,
        url: nextBgRemoved ? p.bgRemovedUrl : p.originalUrl
      };
    }));
  };

  // Guardar fotos definitivas en el catálogo
  const handleSaveAll = async () => {
    setIsSaving(true);
    setErrorMessage(null);
    try {
      const finalImages: ArticleImage[] = photos.map(p => ({
        id: p.id,
        url: p.url,
        originalUrl: p.originalUrl !== p.url ? p.originalUrl : undefined,
        hasBgRemoved: p.hasBgRemoved,
        caption: p.caption,
        createdAt: p.createdAt,
        sizeBytes: p.sizeBytes
      }));

      await onSave(finalImages);
      onClose();
    } catch (err: any) {
      setErrorMessage('Error al guardar imágenes: ' + (err?.message || err));
    } finally {
      setIsSaving(false);
    }
  };

  const currentPhoto = photos[selectedPhotoIndex];

  return (
    <div 
      className={`fixed inset-0 z-[200] flex items-center justify-center bg-slate-950/85 backdrop-blur-md animate-in fade-in ${
        activeTab === 'CAMERA' && isCompactLandscape ? 'p-1' : 'p-2 sm:p-3 md:p-6'
      }`}
      {...backdropProps}
    >
      <div 
        className={`bg-slate-900 border border-slate-700/80 rounded-2xl w-full flex flex-col shadow-2xl overflow-hidden ${
          activeTab === 'CAMERA' && isCompactLandscape
            ? 'max-w-full h-[98dvh] max-h-[98dvh]'
            : 'max-w-4xl max-h-[94dvh]'
        }`}
        {...contentProps}
      >
        
        {/* ============================================================ */}
        {/* ENCABEZADO MODAL                                             */}
        {/* ============================================================ */}
        <div className={`bg-slate-950 border-b border-slate-800 flex items-center justify-between gap-3 shrink-0 ${
          activeTab === 'CAMERA' && isCompactLandscape ? 'px-3 py-1.5' : 'p-3 sm:p-4 md:px-6'
        }`}>
          <div className="flex items-center gap-3">
            <div className={`rounded-xl bg-blue-600/20 border border-blue-500/30 flex items-center justify-center text-blue-400 shrink-0 ${
              activeTab === 'CAMERA' && isCompactLandscape ? 'w-7 h-7' : 'w-10 h-10'
            }`}>
              <Camera size={activeTab === 'CAMERA' && isCompactLandscape ? 15 : 20} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-black text-white font-mono">
                  {articleId}
                </h2>
                <span className="text-[10px] bg-blue-500/20 text-blue-300 px-2 py-0.5 rounded-full border border-blue-500/30 font-bold font-mono">
                  {photos.length} / 5 FOTOS
                </span>
              </div>
              <p className="text-xs text-slate-400 truncate max-w-md mt-0.5">
                {articleDescription || 'Sin descripción'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            className="p-2 text-slate-400 hover:text-white hover:bg-slate-800 rounded-xl transition-colors cursor-pointer"
            title="Cerrar modal"
          >
            <X size={20} />
          </button>
        </div>

        {/* ============================================================ */}
        {/* PESTAÑAS DE NAVEGACIÓN SUPERIOR                              */}
        {/* ============================================================ */}
        <div className="bg-slate-950/80 px-4 md:px-6 py-2 border-b border-slate-800 flex items-center justify-between gap-2 overflow-x-auto shrink-0">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                stopCamera();
                setActiveTab('GALLERY');
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                activeTab === 'GALLERY'
                  ? 'bg-blue-600 text-white shadow'
                  : 'text-slate-400 hover:text-white hover:bg-slate-800'
              }`}
            >
              <span>Galería ({photos.length}/5)</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveTab('CAMERA');
                startCamera();
              }}
              disabled={photos.length >= 5}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                activeTab === 'CAMERA'
                  ? 'bg-blue-600 text-white shadow'
                  : photos.length >= 5
                  ? 'text-slate-600 cursor-not-allowed'
                  : 'text-slate-400 hover:text-white hover:bg-slate-800'
              }`}
            >
              <Camera size={14} />
              <span>Tomar con Cámara</span>
            </button>

            {photos.some(p => p.hasBgRemoved || p.bgRemovedUrl) && (
              <button
                type="button"
                onClick={() => {
                  stopCamera();
                  setActiveTab('REVIEW_BG');
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                  activeTab === 'REVIEW_BG'
                    ? 'bg-emerald-600 text-white shadow'
                    : 'text-slate-400 hover:text-white hover:bg-slate-800'
                }`}
              >
                <Sparkles size={14} />
                <span>Revisión de Fondo</span>
              </button>
            )}
          </div>

          {/* Botón de Quitar Fondo en Lote */}
          {photos.length > 0 && activeTab === 'GALLERY' && (
            <button
              type="button"
              onClick={handleBatchRemoveBackground}
              disabled={isBatchProcessing}
              className="px-3 py-1.5 bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 shadow transition-all active:scale-95 cursor-pointer disabled:opacity-50"
              title="Quitar el fondo a todas las fotos automáticamente con IA"
            >
              {isBatchProcessing ? (
                <>
                  <Loader2 size={13} className="animate-spin" />
                  <span>Procesando...</span>
                </>
              ) : (
                <>
                  <Sparkles size={13} />
                  <span>Quitar Fondo (IA)</span>
                </>
              )}
            </button>
          )}
        </div>

        {/* Mensaje de error si ocurre */}
        {errorMessage && (
          <div className="bg-rose-950/70 border-b border-rose-500/30 px-4 py-2.5 text-xs text-rose-300 flex items-center gap-2">
            <AlertCircle size={15} className="shrink-0 text-rose-400" />
            <span className="flex-1">{errorMessage}</span>
            <button
              type="button"
              onClick={() => setErrorMessage(null)}
              className="text-rose-400 hover:text-white"
            >
              <X size={14} />
            </button>
          </div>
        )}

        {/* ============================================================ */}
        {/* CUERPO DEL MODAL SEGÚN LA PESTAÑA ACTIVA                     */}
        {/* ============================================================ */}
        <div className={`flex-1 overflow-y-auto ${
          activeTab === 'CAMERA' && isCompactLandscape ? 'p-2 space-y-2' : 'p-3 sm:p-4 md:p-6 space-y-4'
        }`}>

          {/* ------------------------------------------------------------ */}
          {/* PESTAÑA 1: MODO CÁMARA EN VIVO                               */}
          {/* ------------------------------------------------------------ */}
          {activeTab === 'CAMERA' && (
            <div className={`flex items-center justify-center mx-auto ${
              isCompactLandscape
                ? 'flex-row gap-3 h-full max-w-full'
                : 'flex-col space-y-3 max-w-2xl'
            }`}>
              {cameraError ? (
                <div className="p-6 bg-slate-950 border border-slate-800 rounded-2xl text-center space-y-3 w-full">
                  <AlertCircle size={32} className="text-amber-400 mx-auto" />
                  <p className="text-sm text-slate-300">{cameraError}</p>
                  <button
                    type="button"
                    onClick={() => startCamera()}
                    className="px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-xs font-bold"
                  >
                    Reintentar Conexión
                  </button>
                </div>
              ) : (
                <div
                  className={`relative bg-black rounded-2xl overflow-hidden border border-slate-700 shadow-2xl flex items-center justify-center ${
                    isCompactLandscape
                      ? 'h-[66dvh] max-w-[74vw]'
                      : 'w-auto max-w-full max-h-[54dvh] sm:max-h-[60vh]'
                  }`}
                  style={{ aspectRatio: String(videoAspect) }}
                >
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    onLoadedMetadata={syncVideoAspect}
                    onResize={syncVideoAspect}
                    className="w-full h-full object-contain transition-transform duration-150"
                    style={
                      digitalZoomScale > 1
                        ? { transform: `scale(${digitalZoomScale})`, transformOrigin: 'center center' }
                        : undefined
                    }
                  />

                  {/* Guía visual de enfoque proporcional al encuadre real */}
                  <div className="absolute inset-4 sm:inset-6 border-2 border-dashed border-white/40 rounded-xl pointer-events-none flex items-center justify-center">
                    <span className="text-[11px] font-bold text-white/80 bg-black/60 px-2.5 py-1 rounded-md backdrop-blur-sm">
                      Centra la pieza o detalle aquí
                    </span>
                  </div>

                  {/* Controles de cámara en pantalla (Flash/Linterna + Cambio de cámara) */}
                  <div className="absolute top-2.5 right-2.5 flex items-center gap-2">
                    {isTorchSupported && (
                      <button
                        type="button"
                        onClick={toggleTorch}
                        className={`p-2 rounded-xl backdrop-blur-md transition-all cursor-pointer border ${
                          isTorchOn 
                            ? 'bg-amber-500 text-slate-950 border-amber-300 shadow-lg shadow-amber-500/50 scale-105' 
                            : 'bg-black/60 hover:bg-black/80 text-white border-white/20'
                        }`}
                        title={isTorchOn ? "Apagar Flash / Linterna" : "Encender Flash / Linterna"}
                      >
                        {isTorchOn ? <Zap size={17} className="fill-current text-slate-950" /> : <ZapOff size={17} />}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={toggleCameraFacing}
                      className="p-2 bg-black/60 hover:bg-black/80 text-white rounded-xl backdrop-blur-md transition-all cursor-pointer border border-white/20"
                      title="Cambiar cámara trasera / delantera"
                    >
                      <SwitchCamera size={17} />
                    </button>
                  </div>

                  {/* Contador de fotos + indicador de zoom activo */}
                  <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5">
                    <div className="bg-black/70 backdrop-blur-md px-2.5 py-1 rounded-xl text-xs font-mono font-bold text-white border border-white/20">
                      Foto #{photos.length + 1} de 5
                    </div>
                    {cameraZoom > 1 && (
                      <div className="bg-blue-600/85 backdrop-blur-md px-2 py-1 rounded-xl text-[11px] font-mono font-bold text-white border border-blue-300/30">
                        {cameraZoom.toFixed(1)}x
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Controles laterales/inferiores: Zoom persistente + Botón Disparador */}
              <div className={`flex items-center justify-center ${
                isCompactLandscape ? 'flex-col gap-3 shrink-0 px-2' : 'flex-col gap-3 w-full'
              }`}>
                {/* Selector de Zoom Persistente (se mantiene entre fotos para enfocar) */}
                <div className={`flex items-center gap-1.5 bg-slate-950/90 border border-slate-700/80 rounded-xl px-2.5 py-1.5 ${
                  isCompactLandscape ? 'flex-col' : 'flex-wrap justify-center'
                }`}>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => updateCameraZoom(cameraZoom - 0.5)}
                      disabled={cameraZoom <= 1}
                      className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 disabled:opacity-40 cursor-pointer"
                      title="Alejar zoom"
                    >
                      <ZoomOut size={14} />
                    </button>
                    <span className="text-xs font-mono font-bold text-amber-300 min-w-[38px] text-center">
                      {cameraZoom.toFixed(1)}x
                    </span>
                    <button
                      type="button"
                      onClick={() => updateCameraZoom(cameraZoom + 0.5)}
                      disabled={cameraZoom >= 4}
                      className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 disabled:opacity-40 cursor-pointer"
                      title="Acercar zoom"
                    >
                      <ZoomIn size={14} />
                    </button>
                  </div>

                  <div className="flex items-center gap-1">
                    {[1, 1.5, 2, 3].map(preset => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => updateCameraZoom(preset)}
                        className={`px-2 py-1 rounded-lg text-[11px] font-mono font-bold transition-all cursor-pointer ${
                          Math.abs(cameraZoom - preset) < 0.05
                            ? 'bg-blue-600 text-white shadow'
                            : 'bg-slate-800/80 text-slate-300 hover:bg-slate-700'
                        }`}
                      >
                        {preset}x
                      </button>
                    ))}
                  </div>
                </div>

                {/* Botón Disparador de Captura */}
                <button
                  type="button"
                  onClick={handleCapturePhoto}
                  disabled={photos.length >= 5 || !isCameraActive}
                  className="w-16 h-16 rounded-full bg-white text-slate-900 border-4 border-blue-500 shadow-xl flex items-center justify-center hover:scale-105 active:scale-95 transition-all cursor-pointer disabled:opacity-40 shrink-0"
                  title="Capturar Foto"
                >
                  <div className="w-12 h-12 rounded-full bg-blue-600 flex items-center justify-center text-white">
                    <Camera size={24} />
                  </div>
                </button>

                {!isCompactLandscape && (
                  <p className="text-[11px] text-slate-400 text-center">
                    El zoom se mantiene entre fotos. Puedes girar tu celular en horizontal para capturar más amplio.
                  </p>
                )}
              </div>
            </div>
          )}

          {/* ------------------------------------------------------------ */}
          {/* PESTAÑA 2: GALERÍA DE FOTOS Y GESTIÓN                        */}
          {/* ------------------------------------------------------------ */}
          {activeTab === 'GALLERY' && (
            <div className="space-y-5">
              
              {/* Barra de Acciones de Entrada */}
              <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-950 p-3.5 rounded-xl border border-slate-800">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('CAMERA');
                      startCamera();
                    }}
                    disabled={photos.length >= 5}
                    className="px-3.5 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shadow-md"
                  >
                    <Camera size={14} />
                    <span>Tomar con Cámara</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={photos.length >= 5}
                    className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer border border-slate-700 disabled:opacity-40"
                  >
                    <Upload size={14} />
                    <span>Subir desde Galería</span>
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    onChange={handleFileUpload}
                    className="hidden"
                  />
                </div>

                <div className="text-xs text-slate-400 flex items-center gap-1.5">
                  <ShieldCheck size={14} className="text-emerald-400" />
                  <span>Compresión WebP activada (máx 1000px, ultraligero)</span>
                </div>
              </div>

              {/* Cuadrícula de 5 Slots de Fotos */}
              {photos.length === 0 ? (
                <div className="py-14 text-center space-y-4 bg-slate-950/60 border border-slate-800/80 rounded-2xl p-6">
                  <div className="w-16 h-16 rounded-2xl bg-slate-800 text-slate-400 flex items-center justify-center mx-auto">
                    <Camera size={28} />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-white">
                      Sin Fotos Registradas
                    </h3>
                    <p className="text-xs text-slate-400 max-w-md mx-auto mt-1 leading-relaxed">
                      Toma fotos con la cámara o sube archivos de la pieza para registrar cuerdas, medidas o características visuales. Puedes guardar de 1 a 5 fotos.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('CAMERA');
                      startCamera();
                    }}
                    className="px-4 py-2.5 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-xs font-bold inline-flex items-center gap-2 shadow-lg cursor-pointer"
                  >
                    <Camera size={16} />
                    <span>Abrir Cámara Ahora</span>
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3">
                  {[0, 1, 2, 3, 4].map(idx => {
                    const photo = photos[idx];
                    if (!photo) {
                      return (
                        <div
                          key={`empty-${idx}`}
                          onClick={() => {
                            if (photos.length < 5) {
                              setActiveTab('CAMERA');
                              startCamera();
                            }
                          }}
                          className="aspect-square bg-slate-950/40 border-2 border-dashed border-slate-800 hover:border-slate-700 rounded-xl flex flex-col items-center justify-center gap-2 text-slate-600 hover:text-slate-400 transition-all cursor-pointer p-3"
                        >
                          <Camera size={22} />
                          <span className="text-[11px] font-bold">Foto #{idx + 1}</span>
                          <span className="text-[9px] text-slate-600">Espacio disponible</span>
                        </div>
                      );
                    }

                    return (
                      <div
                        key={photo.id}
                        className="group relative aspect-square bg-slate-950 rounded-xl overflow-hidden border border-slate-800 hover:border-blue-500 shadow-md flex flex-col justify-between"
                      >
                        {/* Imagen con patrón ajedrezado para transparencia */}
                        <div className="absolute inset-0 bg-[radial-gradient(#334155_1px,transparent_1px)] [background-size:8px_8px] bg-slate-950 flex items-center justify-center p-1.5">
                          <img
                            src={photo.url}
                            alt={`Foto ${idx + 1}`}
                            className="max-w-full max-h-full object-contain rounded"
                          />
                        </div>

                        {/* Badges superiores */}
                        <div className="relative z-10 p-1.5 flex items-center justify-between">
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-black/70 text-white backdrop-blur-sm">
                            #{idx + 1}
                          </span>

                          {photo.hasBgRemoved && (
                            <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-purple-500/80 text-white flex items-center gap-0.5 shadow">
                              <Sparkles size={9} /> Sin fondo
                            </span>
                          )}
                        </div>

                        {/* Barra inferior de acciones */}
                        <div className="relative z-10 p-1.5 bg-gradient-to-t from-black/90 to-transparent flex items-center justify-between text-xs">
                          <span className="text-[10px] font-mono text-slate-300">
                            {formatBytes(photo.sizeBytes)}
                          </span>

                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleRotatePhoto(idx, 90)}
                              disabled={isRotating}
                              className="p-1 text-sky-400 hover:text-white hover:bg-sky-600/80 rounded transition-colors cursor-pointer"
                              title="Girar foto 90° a la derecha"
                            >
                              <RotateCw size={12} className={isRotating ? "animate-spin" : ""} />
                            </button>

                            <button
                              type="button"
                              onClick={() => openCropModal(idx)}
                              className="p-1 text-amber-400 hover:text-white hover:bg-amber-600/80 rounded transition-colors cursor-pointer"
                              title="Ajustar bordes / Recortar foto"
                            >
                              <Crop size={12} />
                            </button>

                            {photo.bgRemovedUrl && (
                              <button
                                type="button"
                                onClick={() => togglePhotoOriginal(idx)}
                                className="p-1 text-slate-300 hover:text-white bg-slate-800/80 rounded transition-colors"
                                title={photo.hasBgRemoved ? "Ver original con fondo" : "Ver sin fondo"}
                              >
                                <Eye size={12} />
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => handleDeletePhoto(idx)}
                              className="p-1 text-rose-400 hover:text-white hover:bg-rose-600 rounded transition-colors cursor-pointer"
                              title="Eliminar esta foto"
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Botón flotante para procesar remoción de fondo */}
              {photos.length > 0 && (
                <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 flex flex-col sm:flex-row items-center justify-between gap-3">
                  <div>
                    <h4 className="text-xs font-bold text-white flex items-center gap-1.5">
                      <Sparkles size={14} className="text-purple-400" />
                      Procesamiento de Fondo (Sin Fondo / Catálogo)
                    </h4>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      Aplica el algoritmo inteligente para aislar la pieza y eliminar el fondo de la mesa o almacén.
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={handleBatchRemoveBackground}
                    disabled={isBatchProcessing}
                    className="px-4 py-2 bg-purple-600 hover:bg-purple-500 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow transition-all active:scale-95 cursor-pointer disabled:opacity-50 shrink-0"
                  >
                    {isBatchProcessing ? (
                      <>
                        <Loader2 size={14} className="animate-spin" />
                        <span>Removiendo fondos...</span>
                      </>
                    ) : (
                      <>
                        <Sparkles size={14} />
                        <span>Quitar Fondo a Todas</span>
                      </>
                    )}
                  </button>
                </div>
              )}

            </div>
          )}

          {/* ------------------------------------------------------------ */}
          {/* PESTAÑA 3: REVISIÓN DE FONDO (ANTES / DESPUÉS)                */}
          {/* "que me las muestre para ver si si esta bien"                 */}
          {/* ------------------------------------------------------------ */}
          {activeTab === 'REVIEW_BG' && currentPhoto && (
            <div className="space-y-4">
              
              <div className="flex items-center justify-between bg-slate-950 p-3 rounded-xl border border-slate-800">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-slate-300">
                    Foto #{selectedPhotoIndex + 1} de {photos.length}
                  </span>
                  <div className="flex items-center gap-1 ml-2">
                    {photos.map((_, i) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() => setSelectedPhotoIndex(i)}
                        className={`w-6 h-6 rounded-md text-xs font-mono font-bold flex items-center justify-center transition-all ${
                          selectedPhotoIndex === i
                            ? 'bg-blue-600 text-white shadow'
                            : 'bg-slate-800 text-slate-400 hover:text-white'
                        }`}
                      >
                        {i + 1}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleRotatePhoto(selectedPhotoIndex, 90)}
                    disabled={isRotating}
                    className="px-2.5 py-1 bg-slate-800 hover:bg-sky-600/80 text-slate-200 hover:text-white rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer border border-slate-700 transition-colors"
                    title="Girar foto 90° a la derecha"
                  >
                    <RotateCw size={12} className={isRotating ? "animate-spin" : ""} />
                    <span>Girar 90°</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => openCropModal(selectedPhotoIndex)}
                    className="px-2.5 py-1 bg-slate-800 hover:bg-amber-600/80 text-slate-200 hover:text-white rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer border border-slate-700 transition-colors"
                    title="Ajustar bordes / Recortar"
                  >
                    <Crop size={12} />
                    <span>Recortar</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => togglePhotoOriginal(selectedPhotoIndex)}
                    className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer border border-slate-700"
                  >
                    <Eye size={12} />
                    <span>{currentPhoto.hasBgRemoved ? 'Ver Original' : 'Ver Sin Fondo'}</span>
                  </button>
                </div>
              </div>

              {/* Comparador Lado a Lado (Original vs Sin Fondo) */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                
                {/* 1. Foto Original */}
                <div className="bg-slate-950 border border-slate-800 rounded-2xl p-3 flex flex-col space-y-2">
                  <div className="flex items-center justify-between text-xs text-slate-400 px-1">
                    <span className="font-bold">Original con fondo</span>
                    <span className="font-mono text-[10px]">{formatBytes(currentPhoto.originalSizeBytes)}</span>
                  </div>
                  <div className="relative aspect-square bg-black rounded-xl overflow-hidden flex items-center justify-center border border-slate-800">
                    <img
                      src={currentPhoto.originalUrl}
                      alt="Original"
                      className="max-w-full max-h-full object-contain"
                    />
                  </div>
                </div>

                {/* 2. Foto Procesada Sin Fondo */}
                <div className="bg-slate-950 border border-purple-500/40 rounded-2xl p-3 flex flex-col space-y-2 shadow-lg">
                  <div className="flex items-center justify-between text-xs text-purple-300 px-1">
                    <span className="font-bold flex items-center gap-1">
                      <Sparkles size={13} />
                      Sin Fondo (Procesada)
                    </span>
                    <span className="font-mono text-[10px] text-slate-400">{formatBytes(currentPhoto.sizeBytes)}</span>
                  </div>
                  
                  {/* Contenedor con fondo seleccionado */}
                  <div className={`relative aspect-square rounded-xl overflow-hidden flex items-center justify-center border border-slate-800 ${
                    bgMode === 'white' 
                      ? 'bg-white' 
                      : bgMode === 'light_gray'
                      ? 'bg-slate-100'
                      : 'bg-[radial-gradient(#475569_1px,transparent_1px)] [background-size:10px_10px] bg-slate-950'
                  }`}>
                    <img
                      src={currentPhoto.bgRemovedUrl || currentPhoto.url}
                      alt="Sin fondo"
                      className="max-w-full max-h-full object-contain"
                    />
                  </div>
                </div>

              </div>

              {/* Ajustes de Sensibilidad y Tolerancia */}
              <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-white flex items-center gap-1.5">
                    <Sliders size={14} className="text-blue-400" />
                    Ajustar Tolerancia de Recorte ({bgTolerance}%)
                  </span>

                  {/* Selector de Fondo de Estudio */}
                  <div className="flex items-center gap-1 bg-slate-900 p-1 rounded-lg border border-slate-800 text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        setBgMode('transparent');
                        processSingleBgRemoval(selectedPhotoIndex, { tolerance: bgTolerance, feather: bgFeather, mode: 'transparent' });
                      }}
                      className={`px-2 py-0.5 rounded text-[11px] font-bold ${bgMode === 'transparent' ? 'bg-blue-600 text-white' : 'text-slate-400'}`}
                    >
                      Transparente
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setBgMode('white');
                        processSingleBgRemoval(selectedPhotoIndex, { tolerance: bgTolerance, feather: bgFeather, mode: 'white' });
                      }}
                      className={`px-2 py-0.5 rounded text-[11px] font-bold ${bgMode === 'white' ? 'bg-blue-600 text-white' : 'text-slate-400'}`}
                    >
                      Blanco Estudio
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <span className="text-[10px] text-slate-500 font-mono">10%</span>
                  <input
                    type="range"
                    min="10"
                    max="60"
                    value={bgTolerance}
                    onChange={(e) => setBgTolerance(Number(e.target.value))}
                    className="flex-1 accent-blue-500 cursor-pointer"
                  />
                  <span className="text-[10px] text-slate-500 font-mono">60%</span>

                  <button
                    type="button"
                    onClick={() => processSingleBgRemoval(selectedPhotoIndex, { tolerance: bgTolerance, feather: bgFeather, mode: bgMode })}
                    className="px-3 py-1 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-xs font-bold shrink-0 transition-all cursor-pointer"
                  >
                    Aplicar a esta foto
                  </button>
                </div>
              </div>

            </div>
          )}

        </div>

        {/* ============================================================ */}
        {/* PIE DEL MODAL CON BOTÓN DE GUARDADO DEFINITIVO               */}
        {/* ============================================================ */}
        <div className="p-4 md:px-6 bg-slate-950 border-t border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="text-xs text-slate-400">
            Total a sincronizar: <strong className="text-white font-mono">{photos.length} fotos</strong>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                stopCamera();
                onClose();
              }}
              className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-bold transition-colors cursor-pointer"
            >
              Cancelar
            </button>

            <button
              type="button"
              onClick={handleSaveAll}
              disabled={isSaving}
              className="px-5 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-lg transition-all active:scale-95 cursor-pointer disabled:opacity-50"
            >
              {isSaving ? (
                <>
                  <Loader2 size={14} className="animate-spin" />
                  <span>Guardando...</span>
                </>
              ) : (
                <>
                  <Check size={14} />
                  <span>Guardar Fotos en Catálogo</span>
                </>
              )}
            </button>
          </div>
        </div>

      </div>

      {/* ============================================================ */}
      {/* MODAL DE RECORTE INTERACTIVO (Arrastrar esquinas al ras)     */}
      {/* ============================================================ */}
      {croppingIndex !== null && photos[croppingIndex] && (
        <ImageInteractiveCropper
          imageUrl={photos[croppingIndex].url}
          title={`Ajustar Bordes y Recortar Foto #${croppingIndex + 1}`}
          onApplyCrop={(croppedDataUrl) => {
            setPhotos(prev => prev.map((p, i) => {
              if (i !== croppingIndex) return p;
              return {
                ...p,
                url: croppedDataUrl,
                originalUrl: croppedDataUrl,
                hasBgRemoved: false,
                bgRemovedUrl: undefined
              };
            }));
            setCroppingIndex(null);
          }}
          onCancel={() => setCroppingIndex(null)}
        />
      )}

    </div>
  );
};
