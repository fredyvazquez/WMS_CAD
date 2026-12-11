/**
 * analytics.worker.ts
 * Web Worker dedicado a procesamiento matemático pesado y analítica en segundo plano.
 * Desacopla del hilo principal de React:
 * 1. Clasificación ABC de Pareto sobre 24,000+ artículos
 * 2. Motor de pronósticos de demanda multianual (Holt-Winters, promedios móviles, estacionalidad)
 * 3. Parsing y extracción de libros masivos de Excel (SheetJS / xlsx)
 */

import type { InventoryRecord } from '../types';
import { performAbcAnalysis } from '../utils/inventoryCalculations';
import { generateDemandForecast, type ForecastResult } from '../utils/forecastingEngine';
import * as XLSX from 'xlsx';

export type WorkerAction =
  | { type: 'CALCULATE_ABC'; id: string; payload: { records: InventoryRecord[]; rates?: any } }
  | { 
      type: 'CALCULATE_FORECAST'; 
      id: string; 
      payload: { 
        record: InventoryRecord; 
        movements: any[]; 
        horizon: number; 
        historySpanMonths: number; 
        demandType: 'TOTAL' | 'LOCAL' | 'TRANSFERS'; 
      } 
    }
  | { type: 'PARSE_EXCEL'; id: string; payload: { buffer: ArrayBuffer; asMatrix?: boolean } }
  | { type: 'PARSE_WORKBOOK'; id: string; payload: { buffer: ArrayBuffer; targetSheet?: string } };

export interface WorkerResponse<T = any> {
  id: string;
  type: string;
  success: boolean;
  data?: T;
  progress?: number;
  error?: string;
}

self.onmessage = async (e: MessageEvent<WorkerAction>) => {
  const { type, id, payload } = e.data;

  try {
    switch (type) {
      // 1. Clasificación ABC de Pareto en segundo plano con normalización multi-divisa
      case 'CALCULATE_ABC': {
        const { records, rates } = payload;
        const result = performAbcAnalysis(records, rates);
        (self as any).postMessage({
          id,
          type: 'ABC_COMPLETED',
          success: true,
          data: result
        } as WorkerResponse<InventoryRecord[]>);
        break;
      }

      // 2. Pronóstico de demanda multianual (Holt-Winters, estacionalidad)
      case 'CALCULATE_FORECAST': {
        const { record, movements, horizon, historySpanMonths, demandType } = payload;
        const result = generateDemandForecast(
          record,
          movements,
          horizon,
          historySpanMonths,
          demandType
        );
        (self as any).postMessage({
          id,
          type: 'FORECAST_COMPLETED',
          success: true,
          data: result
        } as WorkerResponse<ForecastResult>);
        break;
      }

      // 3. Parsing masivo de Excel con SheetJS en segundo plano
      case 'PARSE_EXCEL': {
        const { buffer, asMatrix } = payload;
        const workbook = XLSX.read(buffer, { type: 'array', dense: true });
        const firstSheetName = workbook.SheetNames[0];
        const worksheet = workbook.Sheets[firstSheetName];
        const rawJson: any[] = asMatrix
          ? (XLSX.utils.sheet_to_json(worksheet, { header: 1, defval: '' }) as any[][])
          : XLSX.utils.sheet_to_json(worksheet, { defval: '' });

        (self as any).postMessage({
          id,
          type: 'EXCEL_PARSED',
          success: true,
          data: rawJson
        } as WorkerResponse<any[]>);
        break;
      }

      // 4. Parsing completo de Workbook multishoja (Kardex, Requisiciones, Movimientos Internos)
      case 'PARSE_WORKBOOK': {
        const { buffer, targetSheet } = payload;
        const workbook = XLSX.read(buffer, { type: 'array', cellDates: true, dense: true });
        const sheetNames = workbook.SheetNames || [];
        const selectedSheet = targetSheet && sheetNames.includes(targetSheet) ? targetSheet : sheetNames[0];
        const worksheet = workbook.Sheets[selectedSheet];
        const rawRows = worksheet
          ? (XLSX.utils.sheet_to_json(worksheet, { header: 1, blankrows: false, defval: '' }) as any[][])
          : [];

        (self as any).postMessage({
          id,
          type: 'WORKBOOK_PARSED',
          success: true,
          data: {
            sheetNames,
            activeSheet: selectedSheet,
            rawRows
          }
        } as WorkerResponse<any>);
        break;
      }

      default:
        throw new Error(`Acción desconocida en Web Worker: ${(type as any)}`);
    }
  } catch (err: any) {
    (self as any).postMessage({
      id,
      type: `${type}_ERROR`,
      success: false,
      error: err?.message || 'Error en ejecución de Web Worker'
    } as WorkerResponse);
  }
};
