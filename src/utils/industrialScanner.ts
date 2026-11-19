/**
 * industrialScanner.ts
 * Puente de integración para hardware industrial de lectura de códigos de barras:
 * 1. Pistolas láser / 2D USB y Bluetooth en emulación de teclado (HID Wedge) con filtrado por cadencia (< 50ms)
 * 2. Zebra DataWedge Broadcast Intents en Android Capacitor (TC21, TC26, TC52, MC3300)
 */

export interface ScanEventPayload {
  barcode: string;
  source: 'HID_WEDGE' | 'ZEBRA_DATAWEDGE' | 'SIMULATED';
  symbology?: string;
  timestamp: number;
}

type ScanCallback = (payload: ScanEventPayload) => void;

/**
 * Inicia un listener combinado de HID Keyboard Wedge y Zebra DataWedge Intents
 */
export function attachIndustrialScannerListeners(onScan: ScanCallback): () => void {
  let keyBuffer = '';
  let lastKeyTime = Date.now();
  let isRapidBurst = false;

  // 1. HID Keyboard Wedge Detector
  const handleKeyDown = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement | null;
    const isInput = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA');
    const isExplicitScannerInput = target && target.classList.contains('scanner-input');

    const now = Date.now();
    const diff = now - lastKeyTime;
    lastKeyTime = now;

    // Si estamos dentro de un campo de texto que NO es explícito de escáner,
    // solo capturamos si las pulsaciones llegan a velocidad de hardware láser (< 45ms)
    if (isInput && !isExplicitScannerInput) {
      if (diff > 45 && keyBuffer.length > 0) {
        keyBuffer = '';
        isRapidBurst = false;
      }
      if (diff <= 45) {
        isRapidBurst = true;
      }
    }

    if (e.key === 'Enter' || e.key === 'Tab') {
      if (keyBuffer.length >= 2 && (!isInput || isExplicitScannerInput || isRapidBurst)) {
        const scanned = keyBuffer.trim();
        keyBuffer = '';
        isRapidBurst = false;
        e.preventDefault();
        e.stopPropagation();
        onScan({
          barcode: scanned,
          source: 'HID_WEDGE',
          timestamp: Date.now()
        });
      } else {
        keyBuffer = '';
        isRapidBurst = false;
      }
      return;
    }

    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (diff > 100) {
        keyBuffer = '';
        isRapidBurst = false;
      } else if (diff <= 45) {
        isRapidBurst = true;
      }
      keyBuffer += e.key;
    }
  };

  // 2. Zebra DataWedge Broadcast Intents (Capacitor Android Custom Events)
  const handleDataWedgeEvent = (e: Event) => {
    const customEvent = e as CustomEvent;
    const detail = customEvent.detail || {};
    const rawData =
      detail.data ||
      detail['com.symbol.datawedge.data_string'] ||
      detail.barcode ||
      '';
    const symbology =
      detail.symbology ||
      detail['com.symbol.datawedge.label_type'] ||
      'UNKNOWN';

    if (rawData && typeof rawData === 'string') {
      onScan({
        barcode: rawData.trim(),
        source: 'ZEBRA_DATAWEDGE',
        symbology,
        timestamp: Date.now()
      });
    }
  };

  window.addEventListener('keydown', handleKeyDown, true);
  window.addEventListener('zebra_scan_received', handleDataWedgeEvent);
  window.addEventListener('datawedge_scan_received', handleDataWedgeEvent);
  window.addEventListener('com.wms.edison.SCAN_DATA', handleDataWedgeEvent);

  return () => {
    window.removeEventListener('keydown', handleKeyDown, true);
    window.removeEventListener('zebra_scan_received', handleDataWedgeEvent);
    window.removeEventListener('datawedge_scan_received', handleDataWedgeEvent);
    window.removeEventListener('com.wms.edison.SCAN_DATA', handleDataWedgeEvent);
  };
}

/**
 * Utilidad de QA/Pruebas para simular un escaneo físico por Intent DataWedge en el navegador
 */
export function simulateDataWedgeScan(barcode: string, symbology = 'CODE128'): void {
  const evt = new CustomEvent('zebra_scan_received', {
    detail: { data: barcode, symbology }
  });
  window.dispatchEvent(evt);
}

/**
 * Retroalimentación acústica (Web Audio API) y háptica (vibración) para operarios con pistolas en naves ruidosas
 */
export function playScanFeedback(type: 'SUCCESS' | 'ERROR' | 'DISCREPANCY'): void {
  // 1. Háptica en terminales Android / Capacitor
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    try {
      if (type === 'SUCCESS') {
        navigator.vibrate(60);
      } else if (type === 'DISCREPANCY') {
        navigator.vibrate([100, 60, 100]);
      } else {
        navigator.vibrate([150, 80, 150]);
      }
    } catch { /* ignore haptics error */ }
  }

  // 2. Síntesis acústica senoidal con Web Audio API (cero dependencias de archivos externos)
  if (typeof window !== 'undefined') {
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();

      if (type === 'SUCCESS') {
        // Tono agudo y limpio (880 Hz - La5)
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(880, ctx.currentTime);
        gain.gain.setValueAtTime(0.15, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.09);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.1);
      } else {
        // Tono grave de alerta para error o discrepancia
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(type === 'DISCREPANCY' ? 300 : 200, ctx.currentTime);
        gain.gain.setValueAtTime(0.2, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.25);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.26);
      }
    } catch { /* ignore audio error */ }
  }
}

