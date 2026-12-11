/**
 * useAnalyticsWorker.ts
 * Gestor y Hook para interactuar con analytics.worker.ts en Vite.
 * Permite ejecutar análisis ABC, pronósticos Holt-Winters y parsing de Excel
 * con promesas asíncronas y fallback automático al hilo principal.
 */

import { useRef, useEffect, useCallback } from 'react';
import type { InventoryRecord } from '../types';
import type { ForecastResult } from '../utils/forecastingEngine';
import { performAbcAnalysis } from '../utils/inventoryCalculations';
import { generateDemandForecast } from '../utils/forecastingEngine';

let globalWorkerInstance: Worker | null = null;
const pendingRequests = new Map<string, { resolve: (val: any) => void; reject: (err: any) => void }>();

function getWorker(): Worker | null {
  if (typeof window === 'undefined' || typeof Worker === 'undefined') {
    return null;
  }

  if (!globalWorkerInstance) {
    try {
      globalWorkerInstance = new Worker(
        new URL('../workers/analytics.worker.ts', import.meta.url),
        { type: 'module' }
      );

      globalWorkerInstance.onmessage = (e: MessageEvent) => {
        const { id, success, data, error } = e.data;
        const pending = pendingRequests.get(id);
        if (pending) {
          pendingRequests.delete(id);
          if (success) {
            pending.resolve(data);
          } else {
            pending.reject(new Error(error || 'Worker execution error'));
          }
        }
      };

      globalWorkerInstance.onerror = (err) => {
        console.error('❌ [AnalyticsWorker] Error en el worker:', err);
      };
    } catch (err) {
      console.warn('⚠️ [AnalyticsWorker] No se pudo inicializar Web Worker, usando fallback:', err);
      globalWorkerInstance = null;
    }
  }

  return globalWorkerInstance;
}

/**
 * Ejecuta la clasificación ABC en segundo plano con soporte multi-divisa
 */
export async function calculateAbcWorker(records: InventoryRecord[], rates?: any): Promise<InventoryRecord[]> {
  const worker = getWorker();
  if (!worker) {
    return performAbcAnalysis(records, rates);
  }

  const id = `abc_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
  return new Promise((resolve, reject) => {
    pendingRequests.set(id, { resolve, reject });
    worker.postMessage({
      type: 'CALCULATE_ABC',
      id,
      payload: { records, rates }
    });
  });
}

/**
 * Ejecuta el cálculo de pronósticos de demanda en segundo plano
 */
export async function calculateForecastWorker(
  record: InventoryRecord,
  movements: any[],
  horizon: number,
  historySpanMonths: number,
  demandType: 'TOTAL' | 'LOCAL' | 'TRANSFERS'
): Promise<ForecastResult> {
  const worker = getWorker();
  if (!worker) {
    return generateDemandForecast(record, movements, horizon, historySpanMonths, demandType);
  }

  const id = `fc_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
  return new Promise((resolve, reject) => {
    pendingRequests.set(id, { resolve, reject });
    worker.postMessage({
      type: 'CALCULATE_FORECAST',
      id,
      payload: { record, movements, horizon, historySpanMonths, demandType }
    });
  });
}

/**
 * Parsea un ArrayBuffer de Excel en segundo plano sin bloquear el hilo principal
 */
export async function parseExcelWorker(buffer: ArrayBuffer, asMatrix = false): Promise<any[]> {
  const worker = getWorker();
  if (!worker) {
    const XLSX = await import('xlsx');
    const workbook = XLSX.read(buffer, { type: 'array', dense: true });
    const firstSheetName = workbook.SheetNames[0];
    const worksheet = workbook.Sheets[firstSheetName];
    return asMatrix
      ? (XLSX.utils.sheet_to_json(worksheet, { header: 1, defval: '' }) as any[][])
      : XLSX.utils.sheet_to_json(worksheet, { defval: '' });
  }

  const id = `xls_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
  return new Promise((resolve, reject) => {
    pendingRequests.set(id, { resolve, reject });
    // Transferir el buffer sin costo de copia
    worker.postMessage(
      {
        type: 'PARSE_EXCEL',
        id,
        payload: { buffer, asMatrix }
      },
      [buffer]
    );
  });
}

export interface ParsedWorkbookData {
  sheetNames: string[];
  activeSheet: string;
  rawRows: any[][];
}

/**
 * Parsea un archivo de Excel completo en segundo plano y extrae matriz y hojas sin bloquear la UI
 */
export async function parseWorkbookWorker(
  buffer: ArrayBuffer,
  targetSheet?: string
): Promise<ParsedWorkbookData> {
  const worker = getWorker();
  if (!worker) {
    const XLSX = await import('xlsx');
    const workbook = XLSX.read(buffer, { type: 'array', cellDates: true, dense: true });
    const sheetNames = workbook.SheetNames || [];
    const selectedSheet = targetSheet && sheetNames.includes(targetSheet) ? targetSheet : sheetNames[0];
    const worksheet = workbook.Sheets[selectedSheet];
    const rawRows = worksheet
      ? (XLSX.utils.sheet_to_json(worksheet, { header: 1, blankrows: false, defval: '' }) as any[][])
      : [];
    return { sheetNames, activeSheet: selectedSheet, rawRows };
  }

  const id = `wb_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
  return new Promise((resolve, reject) => {
    pendingRequests.set(id, { resolve, reject });
    worker.postMessage(
      {
        type: 'PARSE_WORKBOOK',
        id,
        payload: { buffer, targetSheet }
      },
      [buffer]
    );
  });
}

/**
 * Hook de React para usar el Web Worker en componentes
 */
export function useAnalyticsWorker() {
  const workerRef = useRef<Worker | null>(null);

  useEffect(() => {
    workerRef.current = getWorker();
  }, []);

  const runAbc = useCallback((records: InventoryRecord[]) => {
    return calculateAbcWorker(records);
  }, []);

  const runForecast = useCallback((
    record: InventoryRecord,
    movements: any[],
    horizon: number,
    historySpanMonths: number,
    demandType: 'TOTAL' | 'LOCAL' | 'TRANSFERS'
  ) => {
    return calculateForecastWorker(record, movements, horizon, historySpanMonths, demandType);
  }, []);

  const runParseExcel = useCallback((buffer: ArrayBuffer, asMatrix = false) => {
    return parseExcelWorker(buffer, asMatrix);
  }, []);

  return {
    runAbc,
    runForecast,
    runParseExcel
  };
}
