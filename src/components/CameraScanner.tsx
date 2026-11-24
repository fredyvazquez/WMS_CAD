import React, { useEffect, useState, useRef, useCallback } from 'react';
import { BarcodeFormat, DecodeHintType } from '@zxing/library';
import { BrowserMultiFormatReader } from '@zxing/browser';
import { 
  X, Camera, CheckCircle2, Zap, ZapOff, ZoomIn, 
  Info, Trash2, Clock, ChevronUp, ChevronDown, 
  SwitchCamera, Keyboard, Send, AlertTriangle, Layers,
  Minus, Plus
} from 'lucide-react';
import { useModalClose } from '../hooks/useModalClose';

interface ScannedItem {
  id: string;
  code: string;
  time: number;
  quantity: number;
}

interface CameraScannerProps {
  onScan: (code: string, quantity?: number) => void;
  onUpdateQuantity?: (code: string, quantity: number) => void;
  onRemoveCode?: (code: string) => void;
  onClose: () => void;
  title?: string;
  initialItems?: Array<{ code: string; quantity: number; time?: number }>;
}

// Storage keys for persisting camera preferences per device
const STORAGE_KEY_PREFERRED_CAM_ID = 'wms_preferred_camera_id';
const STORAGE_KEY_PREFERRED_CAM_INDEX = 'wms_preferred_camera_index';
const STORAGE_KEY_BLACKVIEW_MODE = 'wms_camera_blackview_mode';

// Detect if current device is a Blackview rugged phone
export const isBlackviewPhone = (): boolean => {
  if (typeof navigator === 'undefined') return false;
  const ua = (navigator.userAgent || '').toLowerCase();
  return ua.includes('blackview') || ua.includes('bv') || ua.includes('oscal') || ua.includes('bl8') || ua.includes('bl9');
};

// Friendly camera label generator for multi-camera phones (Samsung, Xiaomi, Blackview, Motorola, etc.)
const formatCameraLabel = (device: MediaDeviceInfo, index: number, totalCams?: number): string => {
  const lbl = (device.label || '').toLowerCase();
  let desc = '';
  if (lbl.includes('front') || lbl.includes('user') || lbl.includes('delantera') || lbl.includes('selfie')) {
    desc = 'Frontal';
  } else if (lbl.includes('wide') || lbl.includes('gran angular') || lbl.includes('0.5x')) {
    desc = 'Gran Angular';
  } else if (lbl.includes('macro')) {
    desc = 'Macro';
  } else if (lbl.includes('depth') || lbl.includes('profundidad') || lbl.includes('tof')) {
    desc = 'Sensor Profundidad';
  } else if (lbl.includes('ir') || lbl.includes('night') || lbl.includes('nocturna') || lbl.includes('infrared')) {
    desc = 'Visión Nocturna IR';
  } else if (lbl.includes('telephoto') || lbl.includes('zoom') || lbl.includes('2x') || lbl.includes('3x')) {
    desc = 'Teleobjetivo';
  } else if (lbl.includes('back') || lbl.includes('rear') || lbl.includes('trasera') || lbl.includes('environment')) {
    desc = index === 0 ? 'Trasera Principal' : `Trasera Lente ${index + 1}`;
  } else {
    // For Blackview or generic numbered lenses
    if (totalCams === 5 && index === 4) {
      desc = 'RGB Principal (Blackview)';
    } else {
      desc = index === 0 ? 'Lente Principal' : `Lente ${index + 1}`;
    }
  }

  const prefix = totalCams && totalCams > 1 ? `Lente ${index + 1}/${totalCams}` : `Lente ${index + 1}`;
  return `${prefix}: ${desc}`;
};

export const CameraScanner: React.FC<CameraScannerProps> = ({ 
  onScan, 
  onUpdateQuantity,
  onRemoveCode,
  onClose,
  title = "Escáner de Código de Barras",
  initialItems
}) => {
  useModalClose({
    id: 'camera-scanner',
    isOpen: true,
    onClose,
  });

  const [error, setError] = useState<string | null>(null);
  const [scanHistory, setScanHistory] = useState<ScannedItem[]>(() => {
    if (initialItems && initialItems.length > 0) {
      return initialItems.map(it => ({
        id: `${it.code}-${it.time || Date.now()}-${Math.random().toString(36).substring(7)}`,
        code: it.code,
        time: it.time || Date.now(),
        quantity: it.quantity !== undefined ? Math.max(0, it.quantity) : 1
      }));
    }
    return [];
  });
  const [activeEngine, setActiveEngine] = useState<'NATIVE' | 'ZXING' | 'STARTING'>('STARTING');
  
  // Mobile and Desktop camera capabilities
  const [torchAvailable, setTorchAvailable] = useState(false);
  const [isTorchOn, setIsTorchOn] = useState(false);
  const [zoomAvailable, setZoomAvailable] = useState(false);
  const [currentZoom, setCurrentZoom] = useState(1);
  const [maxZoom, setMaxZoom] = useState(1);
  const [minZoom, setMinZoom] = useState(1);

  // Multi-camera state across various Android vendors & WebViews
  const [availableCameras, setAvailableCameras] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(() => {
    try {
      return localStorage.getItem(STORAGE_KEY_PREFERRED_CAM_ID) || null;
    } catch {
      return null;
    }
  });
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [showCameraSelector, setShowCameraSelector] = useState<boolean>(false);
  const [streamStalled, setStreamStalled] = useState<boolean>(false);
  const [cameraChangeNotice, setCameraChangeNotice] = useState<string | null>(null);

  // Manual input state
  const [showManualInput, setShowManualInput] = useState<boolean>(false);
  const [manualCodeInput, setManualCodeInput] = useState<string>('');

  // Anti-duplicate pause & feedback state
  const [delaySeconds, setDelaySeconds] = useState<number>(3.5);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(0);
  const [scannedFeedbackCode, setScannedFeedbackCode] = useState<string | null>(null);
  const [isListExpanded, setIsListExpanded] = useState<boolean>(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const trackRef = useRef<MediaStreamTrack | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const isScanningActiveRef = useRef<boolean>(true);
  const isPausedRef = useRef<boolean>(false);
  const countdownIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const stallTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastScannedRef = useRef<string>('');
  const lastScanTimeRef = useRef<number>(0);
  const activeDeviceIdRef = useRef<string | null>(null);

  // Sound feedback using Web Audio API
  const playBeep = () => {
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(850, ctx.currentTime);
      gain.gain.setValueAtTime(0.25, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.12);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start();
      osc.stop(ctx.currentTime + 0.12);
    } catch {
      // AudioContext unavailable or restricted
    }
  };

  const onScanRef = useRef(onScan);
  useEffect(() => {
    onScanRef.current = onScan;
  }, [onScan]);

  const onRemoveCodeRef = useRef(onRemoveCode);
  useEffect(() => {
    onRemoveCodeRef.current = onRemoveCode;
  }, [onRemoveCode]);

  const onUpdateQuantityRef = useRef(onUpdateQuantity);
  useEffect(() => {
    onUpdateQuantityRef.current = onUpdateQuantity;
  }, [onUpdateQuantity]);

  const resumeScanningImmediately = useCallback(() => {
    if (countdownIntervalRef.current) {
      clearInterval(countdownIntervalRef.current);
      countdownIntervalRef.current = null;
    }
    setScannedFeedbackCode(null);
    setRemainingSeconds(0);
    isPausedRef.current = false;
  }, []);

  const handleDecodedCode = useCallback((rawCode: string) => {
    if (isPausedRef.current) return;

    const cleanCode = rawCode.trim().toUpperCase();
    if (!cleanCode) return;

    const now = Date.now();
    // Prevent duplicate scan of identical code within cooldown window
    if (cleanCode === lastScannedRef.current && (now - lastScanTimeRef.current) < (delaySeconds * 1000 + 400)) {
      return;
    }

    lastScannedRef.current = cleanCode;
    lastScanTimeRef.current = now;

    // Immediately pause scanning
    isPausedRef.current = true;
    setScannedFeedbackCode(cleanCode);
    setRemainingSeconds(delaySeconds);

    // Multi-sensory feedback
    playBeep();
    if (navigator.vibrate) {
      navigator.vibrate([70]);
    }

    setScanHistory(prev => {
      const existingIdx = prev.findIndex(i => i.code === cleanCode);
      if (existingIdx >= 0) {
        const updated = [...prev];
        const newQty = updated[existingIdx].quantity + 1;
        const targetItem = {
          ...updated[existingIdx],
          quantity: newQty,
          time: now
        };
        // Move to top of list as the latest scan
        updated.splice(existingIdx, 1);
        updated.unshift(targetItem);

        if (onUpdateQuantityRef.current) {
          onUpdateQuantityRef.current(cleanCode, newQty);
        } else {
          onScanRef.current(cleanCode, newQty);
        }
        return updated;
      } else {
        const newItem: ScannedItem = {
          id: `${cleanCode}-${now}-${Math.random().toString(36).substring(2, 7)}`,
          code: cleanCode,
          time: now,
          quantity: 1
        };
        onScanRef.current(cleanCode, 1);
        return [newItem, ...prev];
      }
    });

    // Countdown interval every 100ms
    if (countdownIntervalRef.current) clearInterval(countdownIntervalRef.current);
    const startCountdown = Date.now();
    const totalMs = delaySeconds * 1000;

    countdownIntervalRef.current = setInterval(() => {
      const elapsed = Date.now() - startCountdown;
      const left = Math.max(0, (totalMs - elapsed) / 1000);
      setRemainingSeconds(Number(left.toFixed(1)));
      if (left <= 0) {
        if (countdownIntervalRef.current) clearInterval(countdownIntervalRef.current);
        countdownIntervalRef.current = null;
        setScannedFeedbackCode(null);
        isPausedRef.current = false;
      }
    }, 100);
  }, [delaySeconds]);

  // Update physical quantity (+ / -)
  const handleUpdateItemQty = (item: ScannedItem, delta: number) => {
    const newQty = Math.max(1, item.quantity + delta);
    handleSetItemQty(item, newQty);
  };

  // Set physical quantity directly from number input
  const handleSetItemQty = (item: ScannedItem, rawQty: number) => {
    const validQty = Math.max(1, isNaN(rawQty) ? 1 : rawQty);
    setScanHistory(prev => prev.map(i => {
      if (i.id === item.id) {
        return { ...i, quantity: validQty };
      }
      return i;
    }));
    if (onUpdateQuantityRef.current) {
      onUpdateQuantityRef.current(item.code, validQty);
    }
  };

  // Remove an item that was scanned by mistake
  const handleDeleteHistoryItem = (itemToDelete: ScannedItem) => {
    setScanHistory(prev => prev.filter(i => i.id !== itemToDelete.id));

    if (onRemoveCodeRef.current) {
      onRemoveCodeRef.current(itemToDelete.code);
    }

    if (navigator.vibrate) {
      navigator.vibrate([40, 50, 40]);
    }
  };

  // Toggle Flashlight / Torch
  const toggleTorch = async () => {
    if (!trackRef.current || !torchAvailable) return;
    try {
      const nextState = !isTorchOn;
      await (trackRef.current as any).applyConstraints({
        advanced: [{ torch: nextState }]
      });
      setIsTorchOn(nextState);
    } catch (err) {
      console.warn("No se pudo activar la linterna:", err);
    }
  };

  // Apply Digital / Optical Zoom
  const applyZoom = async (newZoom: number) => {
    if (!trackRef.current || !zoomAvailable) return;
    try {
      const clamped = Math.min(Math.max(newZoom, minZoom), maxZoom);
      await (trackRef.current as any).applyConstraints({
        advanced: [{ zoom: clamped }]
      });
      setCurrentZoom(clamped);
    } catch (err) {
      console.warn("No se pudo ajustar el zoom:", err);
    }
  };

  // Helper to refresh camera list with hardware labels
  const refreshCameras = useCallback(async () => {
    if (navigator.mediaDevices && typeof navigator.mediaDevices.enumerateDevices === 'function') {
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const videoDevs = devices.filter(d => d.kind === 'videoinput');
        setAvailableCameras(videoDevs);
        return videoDevs;
      } catch {
        return [];
      }
    }
    return [];
  }, []);

  // Enumerate cameras on mount and determine optimal default lens
  useEffect(() => {
    refreshCameras().then(videoDevs => {
      if (videoDevs.length === 0) return;

      const isBv = isBlackviewPhone();
      let savedCamId: string | null = null;
      let savedIndexStr: string | null = null;
      try {
        savedCamId = localStorage.getItem(STORAGE_KEY_PREFERRED_CAM_ID);
        savedIndexStr = localStorage.getItem(STORAGE_KEY_PREFERRED_CAM_INDEX);
      } catch { /* ignore */ }

      // 1. If this specific phone already has a saved preferred camera ID that exists:
      if (savedCamId && videoDevs.some(d => d.deviceId === savedCamId)) {
        if (selectedDeviceId !== savedCamId) {
          setSelectedDeviceId(savedCamId);
        }
        activeDeviceIdRef.current = savedCamId;
        return;
      }

      // 2. If saved by lens index:
      if (savedIndexStr !== null) {
        const savedIdx = parseInt(savedIndexStr, 10);
        if (!isNaN(savedIdx) && videoDevs[savedIdx]) {
          const target = videoDevs[savedIdx];
          setSelectedDeviceId(target.deviceId);
          activeDeviceIdRef.current = target.deviceId;
          return;
        }
      }

      // 3. Blackview phone OR 5-camera rugged device detected: DEFAULT TO CAMERA 5 (index 4)
      if (isBv || videoDevs.length === 5) {
        const cam5 = videoDevs[4] || videoDevs[videoDevs.length - 1];
        if (cam5 && cam5.deviceId) {
          console.log('📱 [CameraScanner] Celular Blackview / 5 cámaras detectado: fijando Cámara 5 por defecto:', cam5.deviceId);
          setSelectedDeviceId(cam5.deviceId);
          activeDeviceIdRef.current = cam5.deviceId;
          try {
            localStorage.setItem(STORAGE_KEY_PREFERRED_CAM_ID, cam5.deviceId);
            localStorage.setItem(STORAGE_KEY_PREFERRED_CAM_INDEX, '4');
            localStorage.setItem(STORAGE_KEY_BLACKVIEW_MODE, 'true');
          } catch { /* ignore */ }
          setCameraChangeNotice('Cámara 5 fijada por defecto para Blackview');
          setTimeout(() => setCameraChangeNotice(null), 3000);
          return;
        }
      }

      // 4. Any other normal phone (Samsung, Xiaomi, Motorola, etc. with 1, 2, or 3 cameras):
      // Keep standard default: primary rear camera
      if (!selectedDeviceId) {
        const rearCams = videoDevs.filter(d => {
          const l = (d.label || '').toLowerCase();
          return l.includes('back') || l.includes('rear') || l.includes('trasera') || l.includes('environment');
        });
        const primaryRear = rearCams.find(d => {
          const l = (d.label || '').toLowerCase();
          return !l.includes('depth') && !l.includes('profundidad') && !l.includes('macro') && !l.includes('tof') && !l.includes('wide') && !l.includes('ir') && !l.includes('night');
        }) || rearCams[0] || videoDevs[0];

        if (primaryRear && primaryRear.deviceId) {
          activeDeviceIdRef.current = primaryRear.deviceId;
          setSelectedDeviceId(primaryRear.deviceId);
        }
      }
    });
  }, [refreshCameras, selectedDeviceId]);

  // Cycle to the next available camera sensor with hardware release pause
  const switchCamera = async () => {
    setStreamStalled(false);

    // Stop current stream immediately to release camera HAL
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(t => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }

    // 350ms pause gives MediaTek / Android Camera2 HAL time to cleanly release the hardware lock
    await new Promise(r => setTimeout(r, 350));

    if (availableCameras.length > 1) {
      const currentId = selectedDeviceId || activeDeviceIdRef.current;
      const currentIndex = availableCameras.findIndex(c => c.deviceId === currentId);
      const nextIndex = (currentIndex + 1) % availableCameras.length;
      const nextCam = availableCameras[nextIndex];
      setSelectedDeviceId(nextCam.deviceId);
      activeDeviceIdRef.current = nextCam.deviceId;
      
      // PERSIST FOR THIS DEVICE: Automatically remember the chosen camera!
      try {
        localStorage.setItem(STORAGE_KEY_PREFERRED_CAM_ID, nextCam.deviceId);
        localStorage.setItem(STORAGE_KEY_PREFERRED_CAM_INDEX, String(nextIndex));
      } catch { /* ignore */ }

      const friendlyName = formatCameraLabel(nextCam, nextIndex, availableCameras.length);
      setCameraChangeNotice(`Cambiando a: ${friendlyName} (Guardada por defecto)`);
      setTimeout(() => setCameraChangeNotice(null), 2500);
    } else {
      setFacingMode(prev => {
        const next = prev === 'environment' ? 'user' : 'environment';
        setCameraChangeNotice(next === 'environment' ? 'Cambiando a cámara trasera' : 'Cambiando a cámara frontal');
        setTimeout(() => setCameraChangeNotice(null), 2500);
        return next;
      });
      setSelectedDeviceId(null);
    }
  };

  const handleManualSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const clean = manualCodeInput.trim().toUpperCase();
    if (!clean) return;
    handleDecodedCode(clean);
    setManualCodeInput('');
  };

  // Main camera stream lifecycle & scanner engine
  useEffect(() => {
    isScanningActiveRef.current = true;
    let isCancelled = false;

    const startScanner = async () => {
      try {
        setError(null);
        setStreamStalled(false);
        setTorchAvailable(false);
        setIsTorchOn(false);
        setZoomAvailable(false);

        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          throw new Error('Tu navegador o dispositivo no soporta acceso a la cámara mediante WebRTC.');
        }

        let stream: MediaStream | null = null;

        // Base constraints: ALWAYS enforce 720p/1080p resolution to prevent 50MP/8K buffer allocation freeze
        const baseVideoConstraints: MediaTrackConstraints = {
          width: { ideal: 1280, max: 1920 },
          height: { ideal: 720, max: 1080 },
          frameRate: { ideal: 30, max: 30 }
        };

        if (selectedDeviceId) {
          baseVideoConstraints.deviceId = { ideal: selectedDeviceId };
        } else {
          baseVideoConstraints.facingMode = { ideal: facingMode };
        }

        // Tier 1: Optimal 720p stream with ideal facingMode / deviceId (broadest Android compatibility)
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: false,
            video: baseVideoConstraints
          });
        } catch {
          // Tier 2: Flexible stream without frameRate/max constraints
          try {
            stream = await navigator.mediaDevices.getUserMedia({
              audio: false,
              video: {
                deviceId: selectedDeviceId ? { ideal: selectedDeviceId } : undefined,
                facingMode: selectedDeviceId ? undefined : { ideal: facingMode },
                width: { ideal: 1280 },
                height: { ideal: 720 }
              }
            });
          } catch {
            // Tier 3: Universal fallback - standard mobile stream with resolution constraint
            stream = await navigator.mediaDevices.getUserMedia({
              audio: false,
              video: {
                facingMode: { ideal: facingMode },
                width: { ideal: 1280 },
                height: { ideal: 720 }
              }
            });
          }
        }

        if (isCancelled || !stream) {
          if (stream) stream.getTracks().forEach(t => t.stop());
          return;
        }

        streamRef.current = stream;
        const videoTrack = stream.getVideoTracks()[0];
        trackRef.current = videoTrack;

        // Track active camera hardware settings without triggering state re-render loop
        const trackSettings = videoTrack.getSettings ? videoTrack.getSettings() : {};
        if (trackSettings.deviceId) {
          activeDeviceIdRef.current = trackSettings.deviceId;
        }

        // Refresh enumerated cameras now that user has granted active permission
        refreshCameras().then(() => {
          if (trackSettings.deviceId && !selectedDeviceId) {
            activeDeviceIdRef.current = trackSettings.deviceId;
          }
        });

        // Continuous autofocus constraint (applied safely post-stream to avoid failing getUserMedia)
        try {
          const caps = videoTrack.getCapabilities ? (videoTrack.getCapabilities() as any) : {};
          if (caps && caps.focusMode && Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
            await (videoTrack as any).applyConstraints({
              advanced: [{ focusMode: 'continuous' }]
            });
          }
        } catch {
          // Ignore focusMode constraint failure
        }

        // Inspect capabilities (torch, zoom)
        if (videoTrack && typeof videoTrack.getCapabilities === 'function') {
          const caps = videoTrack.getCapabilities() as any;
          if (caps.torch) {
            setTorchAvailable(true);
          }
          if (caps.zoom) {
            setZoomAvailable(true);
            setMinZoom(caps.zoom.min || 1);
            setMaxZoom(caps.zoom.max || 1);
            const initialZoom = Math.min(1.4, caps.zoom.max || 1);
            if (initialZoom > 1) {
              try {
                await (videoTrack as any).applyConstraints({
                  advanced: [{ zoom: initialZoom }]
                });
                setCurrentZoom(initialZoom);
              } catch {
                // Ignore constraint failure
              }
            }
          }
        }

        // Attach to <video> element with mobile-friendly attributes and loadedmetadata listener
        if (videoRef.current) {
          const video = videoRef.current;
          video.muted = true;
          video.defaultMuted = true;
          video.playsInline = true;
          video.setAttribute('playsinline', 'true');
          video.setAttribute('webkit-playsinline', 'true');
          video.setAttribute('autoplay', 'true');
          video.setAttribute('muted', 'true');

          const safePlay = async () => {
            try {
              if (video.paused) {
                await video.play();
              }
            } catch (playErr) {
              console.warn("Autoplay deferred or awaiting interaction:", playErr);
            }
          };

          video.onloadedmetadata = () => {
            safePlay();
          };

          video.srcObject = stream;
          safePlay();
        }

        // Stall check: if after 2.5s no video frame arrived, alert user to switch sensor
        if (stallTimerRef.current) clearTimeout(stallTimerRef.current);
        stallTimerRef.current = setTimeout(() => {
          if (videoRef.current && (videoRef.current.videoWidth === 0 || videoRef.current.readyState < 2)) {
            setStreamStalled(true);
          }
        }, 2500);

        // Barcode Detector Engines
        let hasNativeBarcodeDetector = false;
        let nativeDetector: any = null;

        if ('BarcodeDetector' in window) {
          try {
            const supportedFormats: string[] = await (window as any).BarcodeDetector.getSupportedFormats();
            if (supportedFormats.includes('code_128')) {
              nativeDetector = new (window as any).BarcodeDetector({
                formats: ['code_128', 'code_39', 'ean_13', 'upc_a']
              });
              hasNativeBarcodeDetector = true;
            }
          } catch {
            nativeDetector = null;
          }
        }

        // ZXing multi-format reader instance
        const hints = new Map<DecodeHintType, any>();
        hints.set(DecodeHintType.POSSIBLE_FORMATS, [
          BarcodeFormat.CODE_128,
          BarcodeFormat.CODE_39,
          BarcodeFormat.EAN_13,
          BarcodeFormat.UPC_A
        ]);
        hints.set(DecodeHintType.TRY_HARDER, true);
        const zxingReader = new BrowserMultiFormatReader(hints);

        if (hasNativeBarcodeDetector && nativeDetector) {
          setActiveEngine('NATIVE');
        } else {
          setActiveEngine('ZXING');
        }

        let consecutiveNativeErrors = 0;
        let lastFrameDetectTime = 0;

        // Unified decoding loop (Native ML Kit + ZXing fallback)
        const scanFrameLoop = async () => {
          if (!isScanningActiveRef.current || isCancelled) return;

          const now = performance.now();
          const video = videoRef.current;

          if (video && video.readyState >= 2 && video.videoWidth > 0) {
            setStreamStalled(false);

            // Throttle decoding to ~14 FPS (every 70ms) to preserve CPU and battery
            if (!isPausedRef.current && (now - lastFrameDetectTime) >= 70) {
              lastFrameDetectTime = now;

              if (hasNativeBarcodeDetector && nativeDetector && consecutiveNativeErrors < 4) {
                try {
                  const barcodes = await nativeDetector.detect(video);
                  if (barcodes && barcodes.length > 0 && !isPausedRef.current) {
                    for (const bc of barcodes) {
                      if (bc.rawValue) {
                        handleDecodedCode(bc.rawValue);
                        break;
                      }
                    }
                  }
                  consecutiveNativeErrors = 0;
                } catch {
                  consecutiveNativeErrors++;
                  if (consecutiveNativeErrors >= 4) {
                    console.warn("Native BarcodeDetector falló, cambiando suavemente a ZXing...");
                    setActiveEngine('ZXING');
                  }
                }
              } else {
                // ZXing frame decode
                try {
                  const result = zxingReader.decode(video);
                  if (result && result.getText() && !isPausedRef.current) {
                    handleDecodedCode(result.getText());
                  }
                } catch {
                  // NotFoundException is standard when no barcode is in view
                }
              }
            }
          }

          if (isScanningActiveRef.current && !isCancelled) {
            animFrameRef.current = requestAnimationFrame(scanFrameLoop);
          }
        };

        animFrameRef.current = requestAnimationFrame(scanFrameLoop);

      } catch (err: any) {
        if (!isCancelled) {
          console.error("Error al iniciar cámara:", err);
          setError(
            err.name === 'NotAllowedError'
              ? 'Permiso de cámara denegado. Concede permiso de cámara a la aplicación en los ajustes de tu teléfono.'
              : 'No se pudo abrir este lente de la cámara. Toca "Cambiar cámara" o escribe el código manualmente abajo.'
          );
        }
      }
    };

    startScanner();

    return () => {
      isCancelled = true;
      isScanningActiveRef.current = false;

      if (countdownIntervalRef.current) {
        clearInterval(countdownIntervalRef.current);
      }

      if (stallTimerRef.current) {
        clearTimeout(stallTimerRef.current);
      }

      if (animFrameRef.current !== null) {
        cancelAnimationFrame(animFrameRef.current);
      }

      if (streamRef.current) {
        streamRef.current.getTracks().forEach(t => t.stop());
      }
    };
  }, [handleDecodedCode, selectedDeviceId, facingMode, refreshCameras]);

  return (
    <div className="fixed inset-0 z-[100] bg-slate-950 flex flex-col select-none text-white overflow-hidden pb-4 md:pb-0" translate="no">
      {/* Top Header */}
      <div className="p-3 bg-black/90 backdrop-blur border-b border-slate-800 flex justify-between items-center z-30 flex-shrink-0">
        <div className="flex items-center gap-2 truncate pr-2">
          <Camera size={18} className="text-blue-400 flex-shrink-0" />
          <div className="truncate">
            <h3 className="font-bold text-sm leading-tight truncate">{title}</h3>
            <span className="text-[10px] text-slate-400 flex items-center gap-1 truncate">
              Code 128 / Auto • {activeEngine === 'NATIVE' ? '⚡ ML Kit Hardware' : activeEngine === 'ZXING' ? '🔍 ZXing Deep' : 'Iniciando...'}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1.5 flex-shrink-0">
          {/* Camera Selector / Sensor Switcher Dropdown */}
          <div className="relative">
            <button
              onClick={() => {
                if (availableCameras.length > 1) {
                  setShowCameraSelector(prev => !prev);
                } else {
                  switchCamera();
                }
              }}
              className="px-2.5 py-1.5 rounded-full border border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700 hover:text-white transition-colors flex items-center gap-1.5 text-xs font-semibold"
              title="Seleccionar o cambiar cámara / lente"
            >
              <SwitchCamera size={16} className="text-blue-400" />
              <span className="hidden sm:inline max-w-[130px] truncate">
                {availableCameras.length > 0 
                  ? formatCameraLabel(
                      availableCameras.find(c => c.deviceId === (selectedDeviceId || activeDeviceIdRef.current)) || availableCameras[0],
                      Math.max(0, availableCameras.findIndex(c => c.deviceId === (selectedDeviceId || activeDeviceIdRef.current))),
                      availableCameras.length
                    )
                  : 'Cámara'}
              </span>
              {availableCameras.length > 1 && (
                <span className="bg-blue-600 text-white text-[10px] px-1.5 py-0.2 rounded-full font-bold">
                  {availableCameras.length}
                </span>
              )}
            </button>

            {/* Camera Selection Modal / Dropdown */}
            {showCameraSelector && (
              <div className="absolute top-full right-0 mt-2 w-64 bg-slate-900/98 border border-slate-700 rounded-xl shadow-2xl p-2 z-50 flex flex-col gap-1 backdrop-blur-md animate-in fade-in slide-in-from-top-1">
                <div className="text-[11px] font-bold text-slate-400 px-2 py-1 uppercase tracking-wider flex justify-between items-center">
                  <span className="flex items-center gap-1">
                    <Layers size={12} className="text-blue-400" />
                    Lentes detectados ({availableCameras.length})
                  </span>
                  <button onClick={() => setShowCameraSelector(false)} className="text-slate-500 hover:text-white">
                    <X size={13} />
                  </button>
                </div>
                {availableCameras.map((cam, idx) => {
                  const currentId = selectedDeviceId || activeDeviceIdRef.current;
                  const isSelected = cam.deviceId === currentId || (!currentId && idx === 0);
                  const label = formatCameraLabel(cam, idx, availableCameras.length);
                  return (
                    <button
                      key={cam.deviceId || idx}
                      onClick={async () => {
                        setShowCameraSelector(false);
                        if (streamRef.current) {
                          streamRef.current.getTracks().forEach(t => t.stop());
                          streamRef.current = null;
                        }
                        if (videoRef.current) videoRef.current.srcObject = null;
                        await new Promise(r => setTimeout(r, 350));
                        setSelectedDeviceId(cam.deviceId);
                        activeDeviceIdRef.current = cam.deviceId;
                        try {
                          localStorage.setItem(STORAGE_KEY_PREFERRED_CAM_ID, cam.deviceId);
                          localStorage.setItem(STORAGE_KEY_PREFERRED_CAM_INDEX, String(idx));
                        } catch { /* ignore */ }
                        setCameraChangeNotice(`Cambiando a: ${label} (Guardada por defecto)`);
                        setTimeout(() => setCameraChangeNotice(null), 2500);
                      }}
                      className={`w-full text-left px-2.5 py-2 rounded-lg text-xs font-medium flex items-center justify-between transition-colors ${
                        isSelected
                          ? 'bg-blue-600 text-white font-bold shadow-md'
                          : 'text-slate-300 hover:bg-slate-800'
                      }`}
                    >
                      <div className="flex items-center gap-2 truncate">
                        <Camera size={14} className={isSelected ? 'text-white' : 'text-slate-400'} />
                        <span className="truncate">{label}</span>
                      </div>
                      {isSelected && <CheckCircle2 size={14} className="text-white flex-shrink-0" />}
                    </button>
                  );
                })}

                {/* Direct quick action for Blackview 5th lens */}
                {availableCameras.length >= 5 && (
                  <button
                    onClick={async () => {
                      setShowCameraSelector(false);
                      if (streamRef.current) {
                        streamRef.current.getTracks().forEach(t => t.stop());
                        streamRef.current = null;
                      }
                      if (videoRef.current) videoRef.current.srcObject = null;
                      await new Promise(r => setTimeout(r, 350));
                      const cam5 = availableCameras[4] || availableCameras[availableCameras.length - 1];
                      setSelectedDeviceId(cam5.deviceId);
                      activeDeviceIdRef.current = cam5.deviceId;
                      try {
                        localStorage.setItem(STORAGE_KEY_PREFERRED_CAM_ID, cam5.deviceId);
                        localStorage.setItem(STORAGE_KEY_PREFERRED_CAM_INDEX, '4');
                        localStorage.setItem(STORAGE_KEY_BLACKVIEW_MODE, 'true');
                      } catch { /* ignore */ }
                      setCameraChangeNotice('✔ Lente 5 fijado por defecto para Blackview');
                      setTimeout(() => setCameraChangeNotice(null), 3000);
                    }}
                    className="mt-1 pt-1.5 border-t border-slate-800 text-[11px] text-amber-400 hover:text-amber-300 text-center py-1 font-bold flex items-center justify-center gap-1 bg-amber-950/40 rounded-lg transition-colors cursor-pointer"
                  >
                    <span>📱 Fijar Lente 5 (Modo Blackview)</span>
                  </button>
                )}

                <button
                  onClick={() => {
                    switchCamera();
                    setShowCameraSelector(false);
                  }}
                  className="mt-1 pt-1 border-t border-slate-800 text-[11px] text-blue-400 hover:text-blue-300 text-center py-1 font-semibold flex items-center justify-center gap-1"
                >
                  <SwitchCamera size={12} />
                  <span>Siguiente lente rápido</span>
                </button>
              </div>
            )}
          </div>

          {/* Manual Input Toggle Button */}
          <button
            onClick={() => setShowManualInput(prev => !prev)}
            className={`p-2 rounded-full border transition-colors ${
              showManualInput 
                ? 'bg-blue-600 border-blue-500 text-white shadow-[0_0_12px_rgba(59,130,246,0.5)]' 
                : 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700 hover:text-white'
            }`}
            title="Escribir clave manualmente / lector USB"
          >
            <Keyboard size={16} />
          </button>

          {/* Torch Toggle */}
          {torchAvailable && (
            <button
              onClick={toggleTorch}
              className={`p-2 rounded-full border transition-colors ${
                isTorchOn
                  ? 'bg-amber-500 border-amber-400 text-black shadow-[0_0_12px_rgba(245,158,11,0.5)]'
                  : 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700'
              }`}
              title="Linterna / Flash"
            >
              {isTorchOn ? <Zap size={16} /> : <ZapOff size={16} />}
            </button>
          )}

          {/* Close button */}
          <button 
            onClick={onClose} 
            className="p-2 bg-red-600 hover:bg-red-700 rounded-full text-white shadow-lg transition-colors"
            title="Cerrar"
          >
            <X size={16} />
          </button>
        </div>
      </div>

      {/* Main Viewfinder Section */}
      <div 
        onClick={() => {
          if (videoRef.current?.paused) {
            videoRef.current.play().catch(() => {});
          }
        }}
        className="flex-1 relative flex flex-col justify-center items-center overflow-hidden bg-black min-h-0 cursor-pointer"
      >
        {/* Full Video Stream */}
        <video 
          ref={videoRef}
          playsInline
          autoPlay
          muted
          className="absolute inset-0 w-full h-full object-cover pointer-events-none"
        />

        {/* Temporary Camera Switching Banner */}
        {cameraChangeNotice && (
          <div className="absolute top-3 z-40 bg-blue-600/90 text-white text-xs font-semibold px-3 py-1.5 rounded-full shadow-lg backdrop-blur animate-in fade-in slide-in-from-top-1 flex items-center gap-1.5">
            <Camera size={13} />
            <span>{cameraChangeNotice}</span>
          </div>
        )}

        {/* Assistance Card if camera image is dark / stalled (multi-camera sensor issue) */}
        {streamStalled && !error && (
          <div className="absolute top-14 left-4 right-4 z-40 bg-amber-950/95 border border-amber-600 text-amber-100 p-3.5 rounded-xl shadow-2xl backdrop-blur max-w-sm mx-auto text-center animate-in fade-in slide-in-from-top-2">
            <div className="flex items-center justify-center gap-1.5 text-amber-300 font-bold text-xs mb-1">
              <AlertTriangle size={16} className="text-amber-400 flex-shrink-0" />
              <span>¿No se ve la imagen de la cámara?</span>
            </div>
            <p className="text-[11px] text-amber-200/90 mb-2.5 leading-snug">
              Este celular tiene múltiples cámaras o sensores auxiliares. Toca el botón para alternar al lente principal.
            </p>
            {availableCameras.length >= 5 ? (
              <div className="flex flex-col gap-2">
                <button
                  onClick={async () => {
                    const cam5 = availableCameras[4] || availableCameras[availableCameras.length - 1];
                    if (cam5) {
                      if (streamRef.current) {
                        streamRef.current.getTracks().forEach(t => t.stop());
                        streamRef.current = null;
                      }
                      if (videoRef.current) videoRef.current.srcObject = null;
                      await new Promise(r => setTimeout(r, 350));
                      setSelectedDeviceId(cam5.deviceId);
                      activeDeviceIdRef.current = cam5.deviceId;
                      try {
                        localStorage.setItem(STORAGE_KEY_PREFERRED_CAM_ID, cam5.deviceId);
                        localStorage.setItem(STORAGE_KEY_PREFERRED_CAM_INDEX, '4');
                        localStorage.setItem(STORAGE_KEY_BLACKVIEW_MODE, 'true');
                      } catch { /* ignore */ }
                      setCameraChangeNotice('✔ Lente 5 activado y guardado como predeterminado');
                      setStreamStalled(false);
                      setTimeout(() => setCameraChangeNotice(null), 3000);
                    }
                  }}
                  className="bg-amber-400 hover:bg-amber-300 active:scale-95 text-black font-black text-xs px-4 py-2 rounded-lg shadow-md transition-all flex items-center justify-center gap-1.5 mx-auto cursor-pointer"
                >
                  <SwitchCamera size={14} />
                  <span>📱 Activar Lente 5 (Modo Blackview)</span>
                </button>
                <button
                  onClick={switchCamera}
                  className="bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs px-3 py-1.5 rounded-lg border border-slate-700 cursor-pointer"
                >
                  Probar siguiente lente
                </button>
              </div>
            ) : (
              <button
                onClick={switchCamera}
                className="bg-amber-500 hover:bg-amber-400 active:scale-95 text-black font-bold text-xs px-4 py-2 rounded-lg shadow-md transition-all flex items-center justify-center gap-1.5 mx-auto"
              >
                <SwitchCamera size={14} />
                <span>Cambiar al siguiente lente</span>
              </button>
            )}
          </div>
        )}

        {/* Manual Barcode Input Panel (Shown on demand or as fallback if camera has error) */}
        {(showManualInput || error) && (
          <div className="absolute top-4 left-4 right-4 z-40 bg-slate-900/95 border border-slate-700 p-3 rounded-xl shadow-2xl backdrop-blur max-w-md mx-auto animate-in fade-in slide-in-from-top-2">
            <div className="flex justify-between items-center mb-2">
              <span className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
                <Keyboard size={14} className="text-blue-400" />
                Captura Manual / Pistola USB
              </span>
              {error && (
                <span className="text-[10px] text-amber-400 font-medium">Modo alternativo</span>
              )}
            </div>
            <form onSubmit={handleManualSubmit} className="flex gap-2">
              <input
                type="text"
                autoFocus
                placeholder="Ingresar o escanear clave..."
                value={manualCodeInput}
                onChange={(e) => setManualCodeInput(e.target.value)}
                className="flex-1 bg-black/60 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white font-mono uppercase focus:ring-2 focus:ring-blue-500 focus:outline-none"
              />
              <button
                type="submit"
                className="bg-blue-600 hover:bg-blue-700 px-4 py-2 rounded-lg font-bold text-xs text-white flex items-center gap-1.5 transition-colors shadow-md"
              >
                <Send size={14} />
                <span>Registrar</span>
              </button>
            </form>
          </div>
        )}

        {/* Shaded Viewfinder Overlay with Horizontal Laser */}
        <div className="absolute inset-0 pointer-events-none flex flex-col items-center justify-center">
          {/* Top backdrop */}
          <div className="w-full flex-1 bg-black/45" />

          {/* Target Reticle Area (Wide horizontal box suited for Code 128) */}
          <div className={`w-[85%] max-w-sm h-36 relative border-2 rounded-xl overflow-hidden flex items-center justify-center shadow-[0_0_0_9999px_rgba(0,0,0,0.55)] transition-all duration-300 ${
            scannedFeedbackCode 
              ? 'border-emerald-400 bg-emerald-950/85 shadow-[0_0_24px_rgba(16,185,129,0.4)]' 
              : 'border-dashed border-blue-400/80 bg-transparent'
          }`}>
            {/* Corner Brackets */}
            <div className={`absolute top-0 left-0 w-4 h-4 border-t-4 border-l-4 transition-colors duration-200 ${scannedFeedbackCode ? 'border-emerald-400' : 'border-blue-500'}`} />
            <div className={`absolute top-0 right-0 w-4 h-4 border-t-4 border-r-4 transition-colors duration-200 ${scannedFeedbackCode ? 'border-emerald-400' : 'border-blue-500'}`} />
            <div className={`absolute bottom-0 left-0 w-4 h-4 border-b-4 border-l-4 transition-colors duration-200 ${scannedFeedbackCode ? 'border-emerald-400' : 'border-blue-500'}`} />
            <div className={`absolute bottom-0 right-0 w-4 h-4 border-b-4 border-r-4 transition-colors duration-200 ${scannedFeedbackCode ? 'border-emerald-400' : 'border-blue-500'}`} />

            {/* Prominent Scanned Feedback Card with live countdown bar */}
            {scannedFeedbackCode ? (
              <div 
                onClick={resumeScanningImmediately}
                className="pointer-events-auto cursor-pointer flex flex-col items-center justify-center p-3 text-center w-full h-full select-none z-10"
                title="Toca para continuar inmediatamente"
              >
                <div className="flex items-center gap-1.5 text-emerald-400 font-bold text-xs uppercase tracking-wider mb-1">
                  <CheckCircle2 size={16} className="text-emerald-400 animate-bounce" />
                  <span>¡Código Escaneado!</span>
                </div>
                <div className="font-mono text-xl sm:text-2xl font-black text-white bg-black/70 px-4 py-1.5 rounded-lg border border-emerald-500/60 shadow-lg tracking-wider">
                  {scannedFeedbackCode}
                </div>
                <div className="text-[11px] text-emerald-300 font-medium mt-1.5 flex items-center gap-1.5">
                  <Clock size={12} className="text-emerald-400" />
                  <span>Siguiente en {remainingSeconds.toFixed(1)}s (toca para reanudar)</span>
                </div>
                {/* Visual depleting progress bar */}
                <div className="w-3/4 max-w-[200px] bg-emerald-950 h-1.5 rounded-full overflow-hidden mt-1.5 border border-emerald-800">
                  <div 
                    className="bg-emerald-400 h-full transition-all duration-100 ease-linear"
                    style={{ width: `${Math.max(0, Math.min(100, (remainingSeconds / delaySeconds) * 100))}%` }}
                  />
                </div>
              </div>
            ) : (
              <>
                {/* Scanning Laser Line */}
                <div className="w-full h-0.5 bg-red-500 shadow-[0_0_8px_#ef4444] animate-pulse" />

                {/* Instruction tooltip */}
                <span className="absolute bottom-1.5 text-[10px] text-white/90 bg-black/60 px-2 py-0.5 rounded font-mono tracking-tight flex items-center gap-1">
                  <Info size={10} className="text-blue-400" />
                  Apunta las barras horizontalmente
                </span>
              </>
            )}
          </div>

          {/* Bottom backdrop */}
          <div className="w-full flex-1 bg-black/45 flex flex-col items-center justify-start pt-2 gap-2">
            {/* Quick Lens Switcher Button for multi-camera phones (Blackview 8800, Xiaomi, etc.) */}
            {availableCameras.length > 1 && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  switchCamera();
                }}
                className="pointer-events-auto px-4 py-1.5 rounded-full bg-blue-600/90 hover:bg-blue-500 active:scale-95 border border-blue-400 text-white text-xs font-bold shadow-xl flex items-center gap-2 backdrop-blur transition-all"
                title="Toca para cambiar de lente si la cámara se ve negra o es el lente incorrecto"
              >
                <SwitchCamera size={15} />
                <span>
                  Cambiar Lente ({(() => {
                    const currentId = selectedDeviceId || activeDeviceIdRef.current;
                    const idx = availableCameras.findIndex(c => c.deviceId === currentId);
                    return idx >= 0 ? `${idx + 1}/${availableCameras.length}` : `1/${availableCameras.length}`;
                  })()})
                </span>
              </button>
            )}

            {/* Zoom Controls if available */}
            {zoomAvailable && maxZoom > 1 && (
              <div className="pointer-events-auto flex items-center gap-1.5 bg-slate-900/80 backdrop-blur border border-slate-700 px-3 py-1 rounded-full shadow-lg">
                <ZoomIn size={14} className="text-slate-400" />
                <span className="text-xs font-semibold text-slate-300">Zoom:</span>
                {[1, 1.5, 2, 2.5].filter(z => z <= maxZoom).map((zoomLevel) => (
                  <button
                    key={zoomLevel}
                    onClick={() => applyZoom(zoomLevel)}
                    className={`px-2 py-0.5 rounded-full text-xs font-bold transition-colors ${
                      Math.abs(currentZoom - zoomLevel) < 0.2
                        ? 'bg-blue-600 text-white'
                        : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                    }`}
                  >
                    {zoomLevel}x
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Error message if camera fails */}
        {error && (
          <div className="absolute bottom-4 left-4 right-4 z-30 bg-red-950/95 border border-red-800 text-red-200 text-xs p-3.5 rounded-xl shadow-2xl backdrop-blur text-center max-w-md mx-auto space-y-2">
            <div>{error}</div>
            <button
              onClick={switchCamera}
              className="bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs px-3 py-1.5 rounded-lg shadow transition-colors inline-flex items-center gap-1.5"
            >
              <SwitchCamera size={13} />
              <span>Probar otra cámara</span>
            </button>
          </div>
        )}
      </div>

      {/* Bottom Scan History & Management Section */}
      <div className={`bg-slate-900 border-t border-slate-800 transition-all duration-300 z-30 flex-shrink-0 flex flex-col ${
        isListExpanded ? 'h-80 sm:h-96' : 'max-h-72'
      }`}>
        <div className="max-w-md w-full mx-auto p-3 flex flex-col h-full">
          {/* Header of the list with Total count and Expand/Collapse toggle */}
          <div className="flex justify-between items-center mb-2 flex-shrink-0">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-slate-300 uppercase tracking-wider">
                Lecturas ({scanHistory.length})
              </span>
              {scanHistory.length > 0 && (
                <span className="bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 text-[10px] px-2 py-0.5 rounded-full font-mono font-bold">
                  Total: {scanHistory.reduce((acc, it) => acc + (it.quantity !== undefined ? Number(it.quantity) : 0), 0)} pzas
                </span>
              )}
            </div>

            {/* Delay selector + Expand toggle */}
            <div className="flex items-center gap-1.5">
              <div className="flex items-center bg-slate-950 rounded-lg p-0.5 border border-slate-800 text-[10px]">
                <Clock size={12} className="text-slate-400 ml-1 mr-0.5" />
                <span className="text-slate-400 mr-1">Pausa:</span>
                {[2, 3.5, 5].map((sec) => (
                  <button
                    key={sec}
                    onClick={() => setDelaySeconds(sec)}
                    className={`px-1.5 py-0.5 rounded font-bold transition-colors ${
                      delaySeconds === sec
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {sec}s
                  </button>
                ))}
              </div>

              {scanHistory.length > 1 && (
                <button
                  onClick={() => setIsListExpanded(!isListExpanded)}
                  className="p-1 rounded bg-slate-800 text-slate-300 hover:text-white border border-slate-700 text-xs flex items-center gap-1"
                  title={isListExpanded ? "Minimizar lista" : "Expandir lista"}
                >
                  {isListExpanded ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
                </button>
              )}
            </div>
          </div>

          {/* List items */}
          {scanHistory.length === 0 ? (
            <div className="bg-slate-950/60 border border-slate-800/80 rounded-lg p-3 text-center text-xs text-slate-500 my-auto">
              Aún no hay códigos escaneados. Apunta a una etiqueta Code 128 (ej. <span className="font-mono text-slate-400">890D010535</span>).
            </div>
          ) : (
            <div className="space-y-2 overflow-y-auto flex-1 pr-1">
              {scanHistory.map((item, idx) => (
                <div 
                  key={item.id} 
                  className={`flex flex-col gap-2 p-2.5 rounded-xl border transition-all ${
                    idx === 0 
                      ? 'bg-emerald-950/50 text-emerald-300 border-emerald-700/80 shadow-md ring-1 ring-emerald-500/30' 
                      : 'bg-slate-950/80 text-slate-300 border-slate-800'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 truncate flex-1 min-w-0">
                      <CheckCircle2 size={16} className={idx === 0 ? 'text-emerald-400 flex-shrink-0' : 'text-slate-500 flex-shrink-0'} />
                      <span className="font-mono font-bold text-sm tracking-wide truncate text-white">{item.code}</span>
                      <span className="text-[10px] text-slate-400 font-mono flex-shrink-0">
                        {new Date(item.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleDeleteHistoryItem(item)}
                      className="p-1 px-2.5 bg-red-950/70 hover:bg-red-800 text-red-300 hover:text-white border border-red-800/80 rounded-lg text-xs font-semibold flex items-center gap-1 transition-colors flex-shrink-0 active:scale-95 shadow-sm"
                      title={`Quitar ${item.code}`}
                    >
                      <Trash2 size={13} className="text-red-400" />
                      <span>Quitar</span>
                    </button>
                  </div>

                  {/* Fila para poner la cantidad física contada */}
                  <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-800/80">
                    <div className="flex items-center gap-1.5 text-xs text-slate-300">
                      <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Cant. Física:</span>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleUpdateItemQty(item, -1)}
                        className="w-8 h-8 rounded-lg bg-slate-800 hover:bg-slate-700 active:bg-slate-600 text-white font-bold flex items-center justify-center border border-slate-700 transition-colors shadow-xs cursor-pointer"
                        title="Restar 1"
                      >
                        <Minus size={14} />
                      </button>

                      <input
                        type="number"
                        min="1"
                        value={item.quantity}
                        onChange={(e) => handleSetItemQty(item, parseInt(e.target.value) || 1)}
                        className="w-16 h-8 text-center font-mono font-bold text-sm bg-slate-900 text-white rounded-lg border border-emerald-500/60 focus:border-emerald-400 focus:ring-1 focus:ring-emerald-400 focus:outline-none"
                        title="Cantidad física existente"
                      />

                      <button
                        type="button"
                        onClick={() => handleUpdateItemQty(item, 1)}
                        className="w-8 h-8 rounded-lg bg-slate-800 hover:bg-slate-700 active:bg-slate-600 text-white font-bold flex items-center justify-center border border-slate-700 transition-colors shadow-xs cursor-pointer"
                        title="Sumar 1"
                      >
                        <Plus size={14} />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
