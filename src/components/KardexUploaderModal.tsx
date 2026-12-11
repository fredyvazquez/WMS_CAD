import React, { useState, useEffect, useRef, useMemo } from 'react';
import { 
  X, UploadCloud, CheckCircle2, AlertTriangle, 
  Loader2, Database, Layers, ShieldCheck, Calendar,
  Clock, Check, Sparkles, TrendingUp, TrendingDown,
  Layers3, Filter, Hash, Search
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { useStore } from '../store/useStore';
import { parseWorkbookWorker } from '../hooks/useAnalyticsWorker';
import { 
  syncBatchTransactions, 
  fetchLatestTransactionInfo, 
  fetchExistingTransactionsForAudit,
  syncUpsertArticlesBatch 
} from '../utils/offlineQueue';
import type { Article } from '../types';

export interface KardexMovementRow {
  fecha: string;          // ISO string completo
  fechaOnly: string;      // YYYY-MM-DD
  folio: string;          // Folio / Documento ERP
  inventarioId?: string;  // ID interno ERP (INVENTARIOID)
  serie: string;          // Serie ERP
  origen: string;
  destino: string;
  tipoDocumento: string;
  clave: string;
  descripcion: string;
  entradas: number;
  salidas: number;
  saldo: number;
  rowIndex: number;
  signature: string;      // Firma única (con folio)
  baseSignature: string;  // Firma base (fecha + sucursal + clave + delta + saldo)
  skipReason?: string;    // Razón si fue omitido
}

export interface StockCalibrationItem {
  clave: string;
  descripcion: string;
  branchKey: string;
  previousStock: number;
  newStock: number;
  delta: number;
  movementDate: string;
}

export interface KardexImportSummary {
  totalInFile: number;
  newImportedCount: number;
  skippedCount: number;
  articlesUpdatedCount: number;
  fileMinDate: string;
  fileMaxDate: string;
  cutoffDateUsed: string;
  totEntradas: number;
  totSalidas: number;
}

interface KardexUploaderModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImportComplete?: (count: number, summary?: KardexImportSummary) => void;
}

export const KardexUploaderModal: React.FC<KardexUploaderModalProps> = ({
  isOpen,
  onClose,
  onImportComplete
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const branches = useStore(state => state.branches);
  const articles = useStore(state => state.articles);

  // Estados de información previa en el sistema
  const [systemLatestTimestamp, setSystemLatestTimestamp] = useState<string | null>(null);
  const [systemTxCount, setSystemTxCount] = useState<number>(0);
  const [systemSignatures, setSystemSignatures] = useState<Set<string>>(new Set());
  const [systemFolios, setSystemFolios] = useState<Set<string>>(new Set());
  const [isLoadingSystemInfo, setIsLoadingSystemInfo] = useState<boolean>(false);

  // Estados de archivo Excel
  const [fileName, setFileName] = useState<string | null>(null);
  const [sheetNames, setSheetNames] = useState<string[]>([]);
  const [selectedSheet, setSelectedSheet] = useState<string>('');
  const fileBufferRef = useRef<ArrayBuffer | null>(null);

  const [isParsing, setIsParsing] = useState(false);
  const [allParsedRows, setAllParsedRows] = useState<KardexMovementRow[]>([]);
  const [ignoredColumns, setIgnoredColumns] = useState<string[]>([]);
  const [hasFolioColumn, setHasFolioColumn] = useState<boolean>(false);

  // Configuración de comparación por folio y fecha / deduplicación
  // 'AUDIT_PENDING': Compara todos los folios y fechas contra el historial para hallar los pendientes que no se han cargado (Recomendado)
  // 'WINDOW': Filtra a partir de una fecha manual pero audita por folio y fecha dentro de ese rango
  // 'ALL': Registra todo el archivo sin excluir por base de datos
  const [cutoffMode, setCutoffMode] = useState<'AUDIT_PENDING' | 'WINDOW' | 'ALL'>('AUDIT_PENDING');
  const [manualCutoffDate, setManualCutoffDate] = useState<string>('');

  // Pestaña de vista previa
  const [previewTab, setPreviewTab] = useState<'NEW' | 'SKIPPED' | 'STOCK_CALIBRATION'>('NEW');
  const [previewFilter, setPreviewFilter] = useState<string>('');

  // Estados de ejecución de importación
  const [isImporting, setIsImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<{ current: number; total: number; percent: number; stepDesc: string }>({
    current: 0,
    total: 0,
    percent: 0,
    stepDesc: ''
  });
  const [importStatus, setImportStatus] = useState<'idle' | 'success' | 'error'>('idle');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [completedSummary, setCompletedSummary] = useState<KardexImportSummary | null>(null);

  // Cargar estado inicial de transacciones en sistema cuando se abre el modal
  useEffect(() => {
    if (!isOpen) return;

    let isMounted = true;
    setIsLoadingSystemInfo(true);
    fetchLatestTransactionInfo()
      .then(info => {
        if (!isMounted) return;
        setSystemLatestTimestamp(info.latestTimestamp);
        setSystemTxCount(info.totalCount);
        setSystemSignatures(info.recentSignatures);
        setSystemFolios(info.recentFolios);
        
        // Si hay fecha en el sistema, sugerir fecha de corte para modo ventana si se requiere
        if (info.latestTimestamp) {
          const dtStr = info.latestTimestamp.slice(0, 10);
          setManualCutoffDate(dtStr);
        } else {
          const now = new Date();
          const firstOfMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
          setManualCutoffDate(firstOfMonth);
        }
      })
      .catch(err => {
        console.warn('Error obteniendo última transacción:', err);
      })
      .finally(() => {
        if (isMounted) setIsLoadingSystemInfo(false);
      });

    return () => {
      isMounted = false;
    };
  }, [isOpen]);

  // Helpers de normalización y parseo
  const normalizeStr = (str: any): string => {
    return String(str || '')
      .toLowerCase()
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]/g, '');
  };

  const parseCleanNumber = (val: any): number => {
    if (val === null || val === undefined) return 0;
    if (typeof val === 'number') return isNaN(val) ? 0 : val;
    let str = String(val).trim();
    if (!str || str === '-' || str === 'null' || str === 'N/A') return 0;
    if (/^\((.*)\)$/.test(str)) str = '-' + str.slice(1, -1);
    str = str.replace(/[$, ]/g, '');
    const num = parseFloat(str);
    return isNaN(num) ? 0 : num;
  };

  const parseKardexDate = (val: any): { iso: string; dateOnly: string; timeMs: number } => {
    if (!val) {
      const now = new Date();
      return { iso: now.toISOString(), dateOnly: now.toISOString().slice(0, 10), timeMs: now.getTime() };
    }
    if (val instanceof Date) {
      if (!isNaN(val.getTime())) {
        const y = val.getFullYear();
        const m = String(val.getMonth() + 1).padStart(2, '0');
        const d = String(val.getDate()).padStart(2, '0');
        const dateOnly = `${y}-${m}-${d}`;
        return { iso: val.toISOString(), dateOnly, timeMs: val.getTime() };
      }
    }
    if (typeof val === 'number') {
      // Serial date de Excel (días desde 1899-12-30)
      try {
        const parsed = XLSX.SSF.parse_date_code(val);
        if (parsed) {
          const y = String(parsed.y).padStart(4, '0');
          const m = String(parsed.m).padStart(2, '0');
          const d = String(parsed.d).padStart(2, '0');
          const dateOnly = `${y}-${m}-${d}`;
          const dt = new Date(parsed.y, parsed.m - 1, parsed.d, 12, 0, 0);
          return { iso: dt.toISOString(), dateOnly, timeMs: dt.getTime() };
        }
      } catch {
        // fallback
      }
      const d = new Date(Math.round((val - 25569) * 86400 * 1000));
      if (!isNaN(d.getTime())) {
        const y = d.getUTCFullYear();
        const m = String(d.getUTCMonth() + 1).padStart(2, '0');
        const day = String(d.getUTCDate()).padStart(2, '0');
        const dateOnly = `${y}-${m}-${day}`;
        return { iso: d.toISOString(), dateOnly, timeMs: d.getTime() };
      }
    }
    if (typeof val === 'string') {
      const trimmed = val.trim();
      // Formato DD/MM/YYYY o DD-MM-YYYY (ej. 03/11/2026)
      const parts = trimmed.split(/[\/\-]/);
      if (parts.length === 3) {
        const p0 = parseInt(parts[0], 10);
        const p1 = parseInt(parts[1], 10);
        let p2 = parseInt(parts[2], 10);
        if (p2 < 100) p2 += 2000;
        if (p2 >= 2000 && p2 <= 2099) {
          if (p0 >= 1 && p0 <= 31 && p1 >= 1 && p1 <= 12) {
            const d = new Date(p2, p1 - 1, p0, 12, 0, 0);
            if (!isNaN(d.getTime())) {
              const dateOnly = `${p2}-${String(p1).padStart(2, '0')}-${String(p0).padStart(2, '0')}`;
              return { iso: d.toISOString(), dateOnly, timeMs: d.getTime() };
            }
          }
        }
      }
      // Formato YYYY-MM-DD
      if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
        const d = new Date(trimmed);
        if (!isNaN(d.getTime())) {
          return { iso: d.toISOString(), dateOnly: trimmed.slice(0, 10), timeMs: d.getTime() };
        }
      }
      const d = new Date(trimmed);
      if (!isNaN(d.getTime())) {
        return { iso: d.toISOString(), dateOnly: d.toISOString().slice(0, 10), timeMs: d.getTime() };
      }
    }
    const now = new Date();
    return { iso: now.toISOString(), dateOnly: now.toISOString().slice(0, 10), timeMs: now.getTime() };
  };

  const resolveBranchStockKey = (origin: string): string => {
    const norm = normalizeStr(origin);
    if (norm.includes('novopark')) return 'NOVOPARK';
    if (norm.includes('bodegaleon')) return 'BODEGA LEON';
    if (norm.includes('bodegaqro')) return 'BODEGA QRO';
    if (norm.includes('leon')) return 'LEON';
    if (norm.includes('queretaro') || norm.includes('qro')) return 'QRO';
    return 'CELAYA';
  };

  const resolveBranchId = (origin: string): string => {
    const norm = normalizeStr(origin);
    if (norm.includes('leon')) {
      const b = branches.find(br => normalizeStr(br.name).includes('leon'));
      return b?.id || 'b-1791470553385';
    }
    if (norm.includes('queretaro') || norm.includes('qro')) {
      const b = branches.find(br => normalizeStr(br.name).includes('queretaro') || normalizeStr(br.name).includes('qro'));
      return b?.id || 'b-1791472560416';
    }
    const b = branches.find(br => normalizeStr(br.name).includes('celaya'));
    return b?.id || branches[0]?.id || 'b-1';
  };

  // Manejador de selección de archivo Excel con Web Worker asíncrono
  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setFileName(file.name);
    setIsParsing(true);
    setStatusMessage(null);
    setImportStatus('idle');
    setCompletedSummary(null);

    try {
      const buffer = await file.arrayBuffer();
      fileBufferRef.current = buffer.slice(0);

      const parsed = await parseWorkbookWorker(buffer);
      setSheetNames(parsed.sheetNames);

      const currentYear = new Date().getFullYear().toString();
      let defaultSheet = parsed.activeSheet;
      const preferred = parsed.sheetNames.find(s => s.toLowerCase().includes(currentYear) || s.toLowerCase().includes('kardex'));

      if (preferred && preferred !== parsed.activeSheet && fileBufferRef.current) {
        defaultSheet = preferred;
        const reParsed = await parseWorkbookWorker(fileBufferRef.current.slice(0), preferred);
        setSelectedSheet(defaultSheet);
        processRows(reParsed.rawRows, defaultSheet);
      } else {
        setSelectedSheet(defaultSheet);
        processRows(parsed.rawRows, defaultSheet);
      }
    } catch (err: any) {
      console.error('Error leyendo archivo Excel en worker:', err);
      setStatusMessage(`Error leyendo archivo: ${err.message}`);
      setIsParsing(false);
    }
  };

  // Procesar filas de la hoja seleccionada detectando Folio, Serie, Fecha, Clave y Cantidades
  const processRows = (rawRows: any[][], _sheetName?: string) => {
    setIsParsing(true);
    try {
      if (!rawRows || rawRows.length < 2) throw new Error('La hoja seleccionada no contiene suficientes filas.');

      // Localizar encabezados
      let headerRowIndex = 0;
      for (let i = 0; i < Math.min(8, rawRows.length); i++) {
        const rowStr = rawRows[i].map(c => normalizeStr(c)).join(' ');
        if (rowStr.includes('clave') || rowStr.includes('fecha') || rowStr.includes('entradas') || rowStr.includes('inventarioid') || rowStr.includes('folio')) {
          headerRowIndex = i;
          break;
        }
      }

      const headers = rawRows[headerRowIndex].map(h => String(h || '').trim());

      let dateIdx = -1;
      let originIdx = -1;
      let destIdx = -1;
      let docTypeIdx = -1;
      let folioIdx = -1;
      let inventarioIdIdx = -1;
      let serieIdx = -1;
      let claveIdx = -1;
      let descIdx = -1;
      let entradasIdx = -1;
      let salidasIdx = -1;
      let saldoIdx = -1;

      // 1. Detección prioritaria de FOLIO vs INVENTARIOID
      // (Garantiza que la columna comercial FOLIO tenga precedencia sobre el ID interno ERP)
      headers.forEach((h, idx) => {
        const norm = normalizeStr(h);
        if (norm === 'inventarioid' || norm === 'idmovimiento' || norm === 'id') {
          inventarioIdIdx = idx;
        }
        if (folioIdx === -1 && (
          norm === 'folio' || norm === 'foliodocto' || norm === 'numdocto' || 
          norm === 'nodocto' || norm === 'docto' || norm === 'foliofiscal'
        )) {
          folioIdx = idx;
        }
      });

      // Fallback para folio si no hubo match exacto
      if (folioIdx === -1) {
        headers.forEach((h, idx) => {
          const norm = normalizeStr(h);
          if (folioIdx === -1 && (
            norm.includes('folio') || norm === 'referencia' || 
            norm === 'nodocumento' || (norm === 'inventarioid' && inventarioIdIdx === idx)
          )) {
            folioIdx = idx;
          }
        });
      }

      const ignored: string[] = [];

      headers.forEach((h, idx) => {
        if (idx === folioIdx || idx === inventarioIdIdx) return;
        const norm = normalizeStr(h);

        // 2. Detectar Serie
        if (serieIdx === -1 && (norm === 'serie' || norm === 'series')) {
          serieIdx = idx;
          return;
        }

        // 3. Detectar Fecha
        if (dateIdx === -1 && (norm === 'fecha' || norm === 'fechamovimiento' || norm.includes('fecha'))) {
          dateIdx = idx;
          return;
        }

        // 4. Detectar Origen / Sucursal
        if (originIdx === -1 && (norm === 'origen' || norm === 'sucursalorigen' || norm === 'almacenorigen' || norm === 'sucursal' || norm === 'almacen')) {
          originIdx = idx;
          return;
        }

        // 5. Detectar Destino
        if (destIdx === -1 && (norm === 'destino' || norm === 'sucursaldestino' || norm === 'almacendestino')) {
          destIdx = idx;
          return;
        }

        // 6. Detectar Tipo Documento / Concepto
        if (docTypeIdx === -1 && (
          norm.includes('tipodoc') || norm === 'concepto' || norm === 'movimiento' || 
          (norm === 'tipo' && !norm.includes('cambio')) || 
          (norm === 'documento' && folioIdx !== idx)
        )) {
          docTypeIdx = idx;
          return;
        }

        // 7. Detectar Clave / SKU
        if (claveIdx === -1 && (
          norm === 'clave' || norm === 'sku' || norm === 'articulo' || 
          norm === 'cvearticulo' || norm === 'codigoproducto' || norm === 'codigo'
        )) {
          claveIdx = idx;
          return;
        }

        // 8. Detectar Descripción
        if (descIdx === -1 && (norm === 'descripcion' || norm === 'desc' || norm === 'nombre' || norm === 'producto')) {
          descIdx = idx;
          return;
        }

        // 9. Entradas
        if (entradasIdx === -1 && (norm === 'entradas' || norm === 'entrada' || norm === 'ingreso' || norm === 'cantidadentrada')) {
          entradasIdx = idx;
          return;
        }

        // 10. Salidas
        if (salidasIdx === -1 && (norm === 'salidas' || norm === 'salida' || norm === 'egreso' || norm === 'cantidadsalida')) {
          salidasIdx = idx;
          return;
        }

        // 11. Saldo
        if (saldoIdx === -1 && (norm === 'saldos' || norm === 'saldo' || norm === 'existencia' || norm === 'balance')) {
          saldoIdx = idx;
          return;
        }

        ignored.push(h);
      });

      setIgnoredColumns(ignored);
      setHasFolioColumn(folioIdx !== -1);

      if (claveIdx === -1) {
        throw new Error('No se pudo encontrar la columna "clave" o "sku" en el encabezado.');
      }

      // Parsear filas de datos
      const movements: KardexMovementRow[] = [];
      for (let r = headerRowIndex + 1; r < rawRows.length; r++) {
        const row = rawRows[r];
        if (!row || row.length === 0) continue;

        const clave = String(row[claveIdx] || '').trim().toUpperCase();
        if (!clave || clave.startsWith('TOTAL') || clave === '-') continue;

        const entradas = entradasIdx !== -1 ? parseCleanNumber(row[entradasIdx]) : 0;
        const salidas = salidasIdx !== -1 ? parseCleanNumber(row[salidasIdx]) : 0;
        const saldo = saldoIdx !== -1 ? parseCleanNumber(row[saldoIdx]) : 0;

        // Omitir filas sin movimiento ni saldo
        if (entradas === 0 && salidas === 0 && saldo === 0) continue;

        const dateParsed = dateIdx !== -1 ? parseKardexDate(row[dateIdx]) : parseKardexDate(null);
        const originStr = originIdx !== -1 ? String(row[originIdx] || '').trim() : 'CELAYA';
        const destStr = destIdx !== -1 ? String(row[destIdx] || '').trim() : 'STOCK';
        const docTypeStr = docTypeIdx !== -1 ? String(row[docTypeIdx] || 'MOVIMIENTO').trim().toUpperCase() : 'MOVIMIENTO';
        const descStr = descIdx !== -1 ? String(row[descIdx] || '').trim() : '';

        // Extracción y estandarización de Folio, Serie e InventarioId
        const rawInvId = inventarioIdIdx !== -1 ? String(row[inventarioIdIdx] ?? '').trim() : '';
        const rawFolio = folioIdx !== -1 ? String(row[folioIdx] ?? '').trim() : '';
        const rawSerie = serieIdx !== -1 ? String(row[serieIdx] ?? '').trim() : '';
        const cleanFolio = rawFolio.toUpperCase().replace(/[^A-Z0-9_\-\/]/g, '');
        const cleanSerie = rawSerie.toUpperCase().replace(/[^A-Z0-9_\-\/]/g, '');
        const fullFolio = cleanSerie && !cleanFolio.startsWith(cleanSerie) 
          ? `${cleanSerie}-${cleanFolio}` 
          : cleanFolio;

        // Firmas únicas deterministas para deduplicación
        const branchKey = resolveBranchStockKey(originStr);
        const branchId = resolveBranchId(originStr);
        const delta = entradas > 0 ? entradas : (salidas > 0 ? -salidas : 0);

        // Firma completa con folio e inventarioId si existe
        const signature = [
          rawInvId ? `ID:${rawInvId}` : '',
          dateParsed.dateOnly,
          branchId.toLowerCase(),
          clave,
          fullFolio || 'SIN_FOLIO',
          Number(delta).toFixed(2),
          Number(saldo).toFixed(2)
        ].filter(Boolean).join('|');

        // Firma base sin folio
        const baseSignature = [
          dateParsed.dateOnly,
          branchId.toLowerCase(),
          clave,
          Number(delta).toFixed(2),
          Number(saldo).toFixed(2)
        ].join('|');

        movements.push({
          fecha: dateParsed.iso,
          fechaOnly: dateParsed.dateOnly,
          folio: fullFolio,
          inventarioId: rawInvId || undefined,
          serie: cleanSerie,
          origen: originStr || branchKey,
          destino: destStr,
          tipoDocumento: docTypeStr,
          clave,
          descripcion: descStr,
          entradas,
          salidas,
          saldo,
          rowIndex: r,
          signature,
          baseSignature
        });
      }

      setAllParsedRows(movements);
    } catch (e: any) {
      console.error(e);
      setStatusMessage(e.message || 'Error procesando la hoja');
    } finally {
      setIsParsing(false);
    }
  };

  const handleSheetChange = async (e: React.ChangeEvent<HTMLSelectElement>) => {
    const sheet = e.target.value;
    setSelectedSheet(sheet);
    if (fileBufferRef.current) {
      setIsParsing(true);
      try {
        const reParsed = await parseWorkbookWorker(fileBufferRef.current.slice(0), sheet);
        processRows(reParsed.rawRows, sheet);
      } catch (err: any) {
        console.error('Error cambiando de hoja:', err);
        setStatusMessage(`Error procesando hoja: ${err.message}`);
        setIsParsing(false);
      }
    }
  };

  // Fechas mínimas y máximas en el archivo
  const fileDateRange = useMemo(() => {
    if (allParsedRows.length === 0) return null;
    let minDate = allParsedRows[0].fechaOnly;
    let maxDate = allParsedRows[0].fechaOnly;

    for (const r of allParsedRows) {
      if (r.fechaOnly < minDate) minDate = r.fechaOnly;
      if (r.fechaOnly > maxDate) maxDate = r.fechaOnly;
    }

    return { minDate, maxDate };
  }, [allParsedRows]);

  // Sincronizar transacciones de la base de datos para el rango de fechas detectado en el archivo
  useEffect(() => {
    if (!fileDateRange?.minDate) return;
    let isMounted = true;
    setIsLoadingSystemInfo(true);
    fetchExistingTransactionsForAudit(fileDateRange.minDate)
      .then(audit => {
        if (!isMounted) return;
        setSystemSignatures(audit.existingSignatures);
        setSystemFolios(audit.existingFolios);
        if (audit.latestTimestamp) setSystemLatestTimestamp(audit.latestTimestamp);
        if (audit.totalCount > 0) setSystemTxCount(audit.totalCount);
      })
      .catch(err => {
        console.warn('Error refrescando auditoría de transacciones:', err);
      })
      .finally(() => {
        if (isMounted) setIsLoadingSystemInfo(false);
      });

    return () => { isMounted = false; };
  }, [fileDateRange?.minDate]);

  // Clasificación de filas: Nuevos (Pendientes) vs Omitidos (Ya registrados o fuera de ventana)
  // Compara por Fecha y por Folio para detectar exactamente los movimientos pendientes
  const { newMovements, skippedMovements } = useMemo(() => {
    if (allParsedRows.length === 0) {
      return { newMovements: [], skippedMovements: [] };
    }

    const seenInBatch = new Set<string>();
    const news: KardexMovementRow[] = [];
    const skipped: KardexMovementRow[] = [];

    for (const m of allParsedRows) {
      // 1. Deduplicación interna dentro del mismo archivo Excel
      if (seenInBatch.has(m.signature)) {
        skipped.push({
          ...m,
          skipReason: 'Fila idéntica duplicada en el mismo archivo'
        });
        continue;
      }
      seenInBatch.add(m.signature);

      // 2. Filtro por ventana si el usuario eligió modo WINDOW
      if (cutoffMode === 'WINDOW' && manualCutoffDate) {
        if (m.fechaOnly < manualCutoffDate) {
          skipped.push({
            ...m,
            skipReason: `Fecha ${m.fechaOnly} anterior a la fecha de inicio (${manualCutoffDate})`
          });
          continue;
        }
      }

      // 3. Comparación contra la base de datos (por Folio y por Firma/Fecha)
      if (cutoffMode !== 'ALL') {
        const branchId = resolveBranchId(m.origen).toLowerCase();
        
        // A) Comparar por Folio si el movimiento trae folio
        let existsByFolio = false;
        if (m.folio && m.folio !== 'SIN_FOLIO') {
          const folioKey1 = `${branchId}|${m.clave}|${m.folio}`;
          const folioKey2 = `${m.clave}|${m.folio}`;
          if (systemFolios.has(folioKey1) || systemFolios.has(folioKey2)) {
            existsByFolio = true;
          }
        }

        // B) Comparar por Firma Completa o Base (Fecha + Sucursal + Clave + Delta + Saldo)
        const existsBySignature = systemSignatures.has(m.signature) || systemSignatures.has(m.baseSignature);

        if (existsByFolio || existsBySignature) {
          skipped.push({
            ...m,
            skipReason: existsByFolio 
              ? `Ya registrado en sistema (Folio: ${m.folio})` 
              : `Ya registrado en sistema (Firma ${m.fechaOnly} | Saldo: ${m.saldo})`
          });
          continue;
        }
      }

      // Si no existe en la base de datos, ¡ES UN MOVIMIENTO PENDIENTE!
      news.push(m);
    }

    return { newMovements: news, skippedMovements: skipped };
  }, [allParsedRows, cutoffMode, manualCutoffDate, systemSignatures, systemFolios]);

  // Cálculo de calibración y actualización de existencias
  // El último movimiento de cada SKU y sucursal en el archivo contiene el saldo final de dicho mes
  const { stockCalibrations, updatedSkusCount } = useMemo(() => {
    if (allParsedRows.length === 0) {
      return { stockCalibrations: [], updatedSkusCount: 0 };
    }

    // Mapa de artículos actuales en el catálogo maestro
    const articlesMap = new Map(articles.map(a => [a.id.trim().toUpperCase(), a]));

    // Agrupar movimientos de todo el archivo por SKU y sucursal
    // Se toma el movimiento cronológicamente más reciente para cada sucursal
    const latestMap = new Map<string, KardexMovementRow>();

    for (const r of allParsedRows) {
      const bKey = resolveBranchStockKey(r.origen);
      const compositeKey = `${r.clave}:::${bKey}`;
      const existing = latestMap.get(compositeKey);

      if (!existing) {
        latestMap.set(compositeKey, r);
      } else {
        // Comparar fecha y orden de fila para asegurar que sea el saldo más reciente
        if (r.fechaOnly > existing.fechaOnly || (r.fechaOnly === existing.fechaOnly && r.rowIndex > existing.rowIndex)) {
          latestMap.set(compositeKey, r);
        }
      }
    }

    const calibrations: StockCalibrationItem[] = [];
    const touchedSkus = new Set<string>();

    for (const [compositeKey, mov] of latestMap.entries()) {
      const [sku, branchKey] = compositeKey.split(':::');
      const art = articlesMap.get(sku);
      const prevStock = art?.stock ? Number(art.stock[branchKey] || 0) : 0;
      const newStock = mov.saldo;
      const delta = Math.round((newStock - prevStock) * 100) / 100;

      touchedSkus.add(sku);
      calibrations.push({
        clave: sku,
        descripcion: mov.descripcion || art?.description || sku,
        branchKey,
        previousStock: prevStock,
        newStock,
        delta,
        movementDate: mov.fechaOnly
      });
    }

    // Ordenar mostrando primero los artículos con mayor cambio de existencias
    calibrations.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));

    return {
      stockCalibrations: calibrations,
      updatedSkusCount: touchedSkus.size
    };
  }, [allParsedRows, articles]);

  // Estadísticas cuantitativas
  const stats = useMemo(() => {
    let totEntradasNuevas = 0;
    let totSalidasNuevas = 0;
    const uniqueSkus = new Set<string>();

    for (const m of newMovements) {
      totEntradasNuevas += m.entradas;
      totSalidasNuevas += m.salidas;
      uniqueSkus.add(m.clave);
    }

    return {
      totalInFile: allParsedRows.length,
      newCount: newMovements.length,
      skippedCount: skippedMovements.length,
      totEntradasNuevas: Math.round(totEntradasNuevas * 100) / 100,
      totSalidasNuevas: Math.round(totSalidasNuevas * 100) / 100,
      newSkusCount: uniqueSkus.size
    };
  }, [allParsedRows, newMovements, skippedMovements]);

  // Filtrado reactivo en tablas de vista previa
  const filteredNewMovements = useMemo(() => {
    if (!previewFilter) return newMovements;
    const q = previewFilter.toUpperCase().trim();
    return newMovements.filter(m => 
      m.clave.includes(q) || 
      m.descripcion.toUpperCase().includes(q) || 
      m.folio.toUpperCase().includes(q) ||
      m.tipoDocumento.toUpperCase().includes(q) ||
      m.origen.toUpperCase().includes(q)
    );
  }, [newMovements, previewFilter]);

  const filteredSkippedMovements = useMemo(() => {
    if (!previewFilter) return skippedMovements;
    const q = previewFilter.toUpperCase().trim();
    return skippedMovements.filter(m => 
      m.clave.includes(q) || 
      m.descripcion.toUpperCase().includes(q) || 
      m.folio.toUpperCase().includes(q) ||
      (m.skipReason && m.skipReason.toUpperCase().includes(q))
    );
  }, [skippedMovements, previewFilter]);

  // Ejecución de la Importación Masiva e Inteligente
  const executeImport = async () => {
    if (allParsedRows.length === 0) return;

    setIsImporting(true);
    setImportStatus('idle');
    setStatusMessage(null);

    const totalToSave = newMovements.length;
    let processed = 0;
    const BATCH_SIZE = 150;

    try {
      // =========================================================================
      // PASO 1: Guardar transacciones nuevas en la bitácora relacional (PostgreSQL)
      // =========================================================================
      if (totalToSave > 0) {
        setImportProgress({
          current: 0,
          total: totalToSave,
          percent: 0,
          stepDesc: 'Paso 1/3: Registrando transacciones nuevas en PostgreSQL...'
        });

        for (let i = 0; i < totalToSave; i += BATCH_SIZE) {
          const batch = newMovements.slice(i, i + BATCH_SIZE);

          // Asegurar que todos los artículos existan en la tabla articles de PostgreSQL
          const uniqueArticlesToEnsure = Array.from(new Set(batch.map(b => b.clave).filter(Boolean)));
          await syncUpsertArticlesBatch(
            uniqueArticlesToEnsure.map(sku => {
              const rowDesc = batch.find(b => b.clave === sku)?.descripcion;
              return { id: sku, description: rowDesc || sku, status: 'ACTIVE' };
            })
          );

          const txInserts = batch.map(b => {
            const delta = b.entradas > 0 ? b.entradas : (b.salidas > 0 ? -b.salidas : 0);
            const targetBranchId = resolveBranchId(b.origen);

            let txType = 'AUDIT_ADJUST';
            const tDoc = b.tipoDocumento.toUpperCase();
            if (tDoc.includes('TRANSF') || tDoc.includes('TRASPASO')) txType = 'TRANSFER';
            else if (tDoc.includes('COMPRA') || tDoc.includes('ENTRADA') || b.entradas > 0) txType = 'INPUT';
            else if (tDoc.includes('VENTA') || tDoc.includes('SALIDA') || b.salidas > 0) txType = 'OUTPUT';

            const folioTag = b.folio && b.folio !== 'SIN_FOLIO' ? `#${b.folio}` : '';
            const referenceStr = folioTag
              ? `${b.tipoDocumento} ${folioTag} (${b.origen} -> ${b.destino})`
              : `${b.tipoDocumento} (${b.origen} -> ${b.destino})`;

            return {
              timestamp: b.fecha,
              branch_id: targetBranchId,
              article_id: b.clave,
              delta: delta,
              balance_after: b.saldo,
              transaction_type: txType,
              reference: referenceStr,
              notes: b.descripcion 
                ? `Kardex: ${folioTag ? `Folio: ${b.folio} | ` : ''}${b.descripcion.substring(0, 80)}` 
                : `Kardex: ${folioTag ? `Folio: ${b.folio}` : 'Importación Kardex Diario'}`
            };
          });

          await syncBatchTransactions(txInserts);

          processed += batch.length;
          setImportProgress({
            current: Math.min(processed, totalToSave),
            total: totalToSave,
            percent: Math.round((Math.min(processed, totalToSave) / totalToSave) * 60),
            stepDesc: `Paso 1/3: Guardadas ${Math.min(processed, totalToSave).toLocaleString()} de ${totalToSave.toLocaleString()} transacciones...`
          });

          await new Promise(r => setTimeout(r, 10));
        }
      }

      // =========================================================================
      // PASO 2: Actualizar existencias en el Catálogo Maestro (useStore)
      // =========================================================================
      setImportProgress(prev => ({
        ...prev,
        stepDesc: 'Paso 2/3: Calibrando existencias multialmacén de cada artículo...',
        percent: 75
      }));

      const storeState = useStore.getState();
      const existingArticles = storeState.articles;
      const articleMap = new Map<string, Article>(
        existingArticles.map(a => [a.id.trim().toUpperCase(), { ...a, stock: { ...(a.stock || {}) } }])
      );

      // Aplicar saldos más recientes a cada sucursal
      for (const cal of stockCalibrations) {
        let art = articleMap.get(cal.clave);
        if (!art) {
          art = {
            id: cal.clave,
            description: cal.descripcion || cal.clave,
            category: 'GENERAL',
            status: 'ACTIVE',
            stock: {
              CELAYA: 0,
              LEON: 0,
              QRO: 0,
              NOVOPARK: 0,
              'BODEGA LEON': 0,
              'BODEGA QRO': 0,
              EXISTENCIA: 0
            }
          };
          articleMap.set(cal.clave, art);
        }

        art.stock[cal.branchKey] = cal.newStock;
      }

      // Recalcular saldo total de existencia
      for (const art of articleMap.values()) {
        let totalEx = 0;
        for (const k of ['CELAYA', 'LEON', 'QRO', 'NOVOPARK', 'BODEGA LEON', 'BODEGA QRO']) {
          totalEx += Number(art.stock[k] || 0);
        }
        art.stock['EXISTENCIA'] = totalEx;
      }

      const updatedArticlesList = Array.from(articleMap.values());
      storeState.setArticles(updatedArticlesList);

      // Sincronizar catálogo actualizado a PostgreSQL
      await syncUpsertArticlesBatch(
        stockCalibrations.map(c => ({
          id: c.clave,
          description: c.descripcion || c.clave,
          status: 'ACTIVE'
        }))
      );

      // =========================================================================
      // PASO 3: Guardar Snapshot y Sincronizar en la Nube con 3-Way Merge
      // =========================================================================
      setImportProgress(prev => ({
        ...prev,
        stepDesc: 'Paso 3/3: Sincronizando catálogo en base de datos y notificando tiempo real...',
        percent: 90
      }));

      await storeState.saveToCloud();

      setImportProgress({
        current: totalToSave,
        total: totalToSave,
        percent: 100,
        stepDesc: '¡Importación y calibración finalizadas exitosamente!'
      });

      const summaryPayload: KardexImportSummary = {
        totalInFile: allParsedRows.length,
        newImportedCount: newMovements.length,
        skippedCount: skippedMovements.length,
        articlesUpdatedCount: updatedSkusCount,
        fileMinDate: fileDateRange?.minDate || '',
        fileMaxDate: fileDateRange?.maxDate || '',
        cutoffDateUsed: cutoffMode === 'WINDOW' ? manualCutoffDate : 'AUDITORIA_FOLIO_FECHA',
        totEntradas: stats.totEntradasNuevas,
        totSalidas: stats.totSalidasNuevas
      };

      setCompletedSummary(summaryPayload);
      setImportStatus('success');
      setStatusMessage(
        `Se importaron exitosamente ${newMovements.length.toLocaleString()} nuevos movimientos de Kardex ` +
        `y se calibraron las existencias de ${updatedSkusCount.toLocaleString()} artículos en todas las sucursales.`
      );

      if (onImportComplete) {
        onImportComplete(newMovements.length, summaryPayload);
      }
    } catch (err: any) {
      console.error('Error durante la importación de Kardex:', err);
      setImportStatus('error');
      setStatusMessage(`Error guardando importación: ${err?.message || err}`);
    } finally {
      setIsImporting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
      <div className="bg-white w-full max-w-5xl rounded-2xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[92vh] animate-in fade-in zoom-in duration-150">
        
        {/* Modal Header */}
        <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between flex-shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-blue-600 rounded-xl shadow-inner">
              <UploadCloud size={22} className="text-white" />
            </div>
            <div>
              <h2 className="text-base font-bold flex items-center gap-2">
                <span>Carga Inteligente de Kardex</span>
                <span className="text-[10px] font-mono bg-blue-500/30 text-blue-300 border border-blue-400/40 px-2 py-0.5 rounded-full font-semibold">
                  Auditoría por Folio y Fecha
                </span>
              </h2>
              <p className="text-xs text-slate-400">
                Compara movimientos por fecha y folio contra el historial para detectar pendientes sin descartar movimientos no cargados.
              </p>
            </div>
          </div>
          <button 
            onClick={onClose}
            disabled={isImporting}
            className="p-1.5 hover:bg-slate-800 rounded-lg text-slate-400 hover:text-white transition-colors disabled:opacity-50"
          >
            <X size={20} />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto space-y-5 flex-1">
          
          {/* Zona Drag & Drop de Excel */}
          <div 
            onClick={() => !isImporting && fileInputRef.current?.click()}
            className={`border-2 border-dashed rounded-2xl p-6 text-center transition-all ${
              isImporting 
                ? 'opacity-50 cursor-not-allowed border-slate-200 bg-slate-50' 
                : fileName 
                ? 'border-blue-400 bg-blue-50/20 hover:bg-blue-50/40 cursor-pointer group' 
                : 'border-slate-300 hover:border-blue-500 bg-slate-50 hover:bg-blue-50/30 cursor-pointer group'
            }`}
          >
            <input 
              type="file" 
              ref={fileInputRef} 
              className="hidden" 
              accept=".xlsx,.xls,.csv" 
              onChange={handleFileSelect} 
              disabled={isImporting}
            />
            <div className="w-12 h-12 bg-white rounded-2xl shadow-sm border border-slate-200 flex items-center justify-center mx-auto mb-2.5 text-slate-600 group-hover:text-blue-600 group-hover:scale-110 transition-all">
              {isParsing ? <Loader2 size={26} className="animate-spin text-blue-600" /> : <UploadCloud size={26} />}
            </div>
            <p className="text-sm font-bold text-slate-700">
              {isParsing 
                ? 'Procesando y clasificando movimientos del Kardex...' 
                : fileName ? fileName : 'Haz clic o arrastra aquí tu archivo de Kardex (.xlsx, .xls, .csv)'}
            </p>
            <p className="text-xs text-slate-400 mt-1">
              Compatible con descargas del mes entero o de 2 meses: <span className="font-mono text-slate-600 font-semibold">FECHA, FOLIO/DOCTO, ORIGEN, DESTINO, TIPO DOCUMENTO, CLAVE, ENTRADAS, SALIDAS, SALDO</span>
            </p>
          </div>

          {/* Selector de Hoja si hay múltiples */}
          {sheetNames.length > 1 && (
            <div className="flex items-center gap-3 p-3.5 bg-slate-50 rounded-xl border border-slate-200">
              <Layers size={16} className="text-slate-500" />
              <label className="text-xs font-bold text-slate-700 uppercase tracking-wider">Hoja de Kardex a procesar:</label>
              <select 
                value={selectedSheet} 
                onChange={handleSheetChange}
                disabled={isImporting}
                className="flex-1 bg-white border border-slate-300 rounded-lg px-3 py-1.5 text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                {sheetNames.map(s => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>
          )}

          {/* Banner de Estado de Columnas Detectadas */}
          {allParsedRows.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 p-3 bg-slate-100 rounded-xl text-xs border border-slate-200">
              <div className="flex items-center gap-2">
                <ShieldCheck size={16} className="text-emerald-600" />
                <span className="font-bold text-slate-800">Estructura detectada:</span>
                <span className="font-mono bg-white px-2 py-0.5 rounded border border-slate-200 text-slate-700 text-[11px]">
                  Fecha ✔ | Clave ✔ | Cantidades ✔ | Saldos ✔
                </span>
                {hasFolioColumn ? (
                  <span className="font-mono bg-emerald-100 text-emerald-800 font-bold px-2 py-0.5 rounded border border-emerald-300 text-[11px] flex items-center gap-1">
                    <Hash size={11} /> Folio / Docto Detectado ✔
                  </span>
                ) : (
                  <span className="font-mono bg-amber-100 text-amber-800 px-2 py-0.5 rounded border border-amber-300 text-[11px]">
                    Sin columna de Folio (Auditoría por Firma y Fecha)
                  </span>
                )}
              </div>
              {ignoredColumns.length > 0 && (
                <span className="text-[11px] text-slate-500">
                  Omitidas no operativas: {ignoredColumns.slice(0, 4).join(', ')}
                </span>
              )}
            </div>
          )}

          {/* Panel de Detección de Fechas y Filtro de Corte */}
          {allParsedRows.length > 0 && (
            <div className="bg-slate-900 text-white rounded-2xl p-4 sm:p-5 shadow-sm space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-3">
                <div className="flex items-center gap-2">
                  <div className="p-1.5 bg-blue-500/20 text-blue-400 rounded-lg">
                    <Calendar size={18} />
                  </div>
                  <div>
                    <h3 className="text-xs sm:text-sm font-bold">Diagnóstico Temporal y de Folios</h3>
                    <p className="text-[11px] text-slate-400">
                      Rango en archivo: <span className="text-emerald-400 font-semibold">{fileDateRange?.minDate}</span> al <span className="text-emerald-400 font-semibold">{fileDateRange?.maxDate}</span> ({allParsedRows.length.toLocaleString()} movimientos analizados)
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 text-xs bg-slate-800/80 px-3 py-1.5 rounded-xl border border-slate-700">
                  {isLoadingSystemInfo ? (
                    <Loader2 size={14} className="text-blue-400 animate-spin" />
                  ) : (
                    <Clock size={14} className="text-blue-400" />
                  )}
                  <span className="text-slate-400">Último registro en sistema:</span>
                  <strong className="text-white font-mono">
                    {systemLatestTimestamp ? systemLatestTimestamp.slice(0, 10) : 'Sin registros previos'}
                  </strong>
                  {systemTxCount > 0 && (
                    <span className="text-[10px] text-slate-400 font-mono">
                      ({systemTxCount.toLocaleString()} txs registradas)
                    </span>
                  )}
                </div>
              </div>

              {/* Selector de Modo de Comparación */}
              <div className="space-y-2">
                <label className="text-[11px] font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
                  <Filter size={13} className="text-blue-400" />
                  <span>Método de Comparación y Detección:</span>
                </label>
                
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setCutoffMode('AUDIT_PENDING')}
                    className={`p-3 rounded-xl border text-left transition-all flex flex-col justify-between ${
                      cutoffMode === 'AUDIT_PENDING'
                        ? 'bg-blue-600/20 border-blue-500 text-white shadow-sm ring-1 ring-blue-500'
                        : 'bg-slate-800/50 border-slate-700/60 text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold flex items-center gap-1">
                        <Sparkles size={13} className="text-blue-400" />
                        Auditoría por Folio y Fecha (Recomendado)
                      </span>
                      {cutoffMode === 'AUDIT_PENDING' && <Check size={14} className="text-blue-400" />}
                    </div>
                    <p className="text-[11px] text-slate-400 mt-1">
                      Compara todos los movimientos del archivo contra el sistema. Si falta algún movimiento (antiguo o nuevo), se detecta como <strong>pendiente</strong> para cargarlo.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setCutoffMode('WINDOW')}
                    className={`p-3 rounded-xl border text-left transition-all flex flex-col justify-between ${
                      cutoffMode === 'WINDOW'
                        ? 'bg-blue-600/20 border-blue-500 text-white shadow-sm ring-1 ring-blue-500'
                        : 'bg-slate-800/50 border-slate-700/60 text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold flex items-center gap-1">
                        <Calendar size={13} className="text-amber-400" />
                        Ventana de Fecha + Folio
                      </span>
                      {cutoffMode === 'WINDOW' && <Check size={14} className="text-blue-400" />}
                    </div>
                    <p className="text-[11px] text-slate-400 mt-1">
                      Filtra a partir de una fecha específica y dentro de ese rango compara folio por folio para encontrar pendientes.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setCutoffMode('ALL')}
                    className={`p-3 rounded-xl border text-left transition-all flex flex-col justify-between ${
                      cutoffMode === 'ALL'
                        ? 'bg-blue-600/20 border-blue-500 text-white shadow-sm ring-1 ring-blue-500'
                        : 'bg-slate-800/50 border-slate-700/60 text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold flex items-center gap-1">
                        <Layers3 size={13} className="text-purple-400" />
                        Registrar Todo el Archivo
                      </span>
                      {cutoffMode === 'ALL' && <Check size={14} className="text-blue-400" />}
                    </div>
                    <p className="text-[11px] text-slate-400 mt-1">
                      Importa todos los movimientos deduplicando únicamente filas idénticas dentro del mismo archivo Excel.
                    </p>
                  </button>
                </div>

                {/* Input de Fecha de Inicio si es Modo Ventana */}
                {cutoffMode === 'WINDOW' && (
                  <div className="p-3 bg-slate-800 rounded-xl border border-slate-700 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <label className="text-xs font-semibold text-slate-300 whitespace-nowrap">
                        Comparar movimientos con fecha igual o posterior a:
                      </label>
                      <input 
                        type="date" 
                        value={manualCutoffDate}
                        onChange={(e) => setManualCutoffDate(e.target.value)}
                        className="bg-slate-900 border border-slate-600 text-white rounded-lg px-3 py-1 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                    <span className="text-[11px] text-slate-400">
                      Dentro de esta ventana se verificará folio por folio contra la base de datos.
                    </span>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Tarjetas de Estadísticas del Análisis */}
          {allParsedRows.length > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <div className="p-3 bg-blue-50 border border-blue-200/80 rounded-xl">
                <span className="text-[10px] font-bold text-blue-700 uppercase tracking-wider flex items-center gap-1">
                  <Sparkles size={12} />
                  Pendientes / Nuevos
                </span>
                <p className="text-xl sm:text-2xl font-black text-blue-950 mt-0.5">
                  {stats.newCount.toLocaleString()}
                </p>
                <p className="text-[10px] text-blue-600 mt-0.5">
                  De {stats.totalInFile.toLocaleString()} en archivo
                </p>
              </div>

              <div className="p-3 bg-slate-100 border border-slate-200 rounded-xl">
                <span className="text-[10px] font-bold text-slate-600 uppercase tracking-wider flex items-center gap-1">
                  <ShieldCheck size={12} />
                  Omitidos (Ya Existen)
                </span>
                <p className="text-xl sm:text-2xl font-black text-slate-800 mt-0.5">
                  {stats.skippedCount.toLocaleString()}
                </p>
                <p className="text-[10px] text-slate-500 mt-0.5">
                  Ya guardados en la BD
                </p>
              </div>

              <div className="p-3 bg-emerald-50 border border-emerald-200/80 rounded-xl">
                <span className="text-[10px] font-bold text-emerald-700 uppercase tracking-wider flex items-center gap-1">
                  <TrendingUp size={12} />
                  Nuevas Entradas
                </span>
                <p className="text-xl sm:text-2xl font-black text-emerald-950 mt-0.5">
                  +{stats.totEntradasNuevas.toLocaleString()}
                </p>
                <p className="text-[10px] text-emerald-600 mt-0.5">
                  Compras y traspasos
                </p>
              </div>

              <div className="p-3 bg-rose-50 border border-rose-200/80 rounded-xl">
                <span className="text-[10px] font-bold text-rose-700 uppercase tracking-wider flex items-center gap-1">
                  <TrendingDown size={12} />
                  Nuevas Salidas
                </span>
                <p className="text-xl sm:text-2xl font-black text-rose-950 mt-0.5">
                  -{stats.totSalidasNuevas.toLocaleString()}
                </p>
                <p className="text-[10px] text-rose-600 mt-0.5">
                  Ventas y mermas
                </p>
              </div>

              <div className="col-span-2 sm:col-span-1 p-3 bg-indigo-50 border border-indigo-200/80 rounded-xl">
                <span className="text-[10px] font-bold text-indigo-700 uppercase tracking-wider flex items-center gap-1">
                  <Database size={12} />
                  Stock a Calibrar
                </span>
                <p className="text-xl sm:text-2xl font-black text-indigo-950 mt-0.5">
                  {updatedSkusCount.toLocaleString()}
                </p>
                <p className="text-[10px] text-indigo-600 mt-0.5">
                  Saldos finales sucursales
                </p>
              </div>
            </div>
          )}

          {/* Selector de Pestañas de Vista Previa */}
          {allParsedRows.length > 0 && (
            <div className="space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 pb-2">
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
                  <button
                    type="button"
                    onClick={() => setPreviewTab('NEW')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all whitespace-nowrap ${
                      previewTab === 'NEW' 
                        ? 'bg-blue-600 text-white shadow-sm' 
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                    }`}
                  >
                    Movimientos Pendientes por Registrar ({newMovements.length.toLocaleString()})
                  </button>

                  <button
                    type="button"
                    onClick={() => setPreviewTab('SKIPPED')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all whitespace-nowrap ${
                      previewTab === 'SKIPPED' 
                        ? 'bg-slate-800 text-white shadow-sm' 
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                    }`}
                  >
                    Omitidos / Ya Registrados ({skippedMovements.length.toLocaleString()})
                  </button>

                  <button
                    type="button"
                    onClick={() => setPreviewTab('STOCK_CALIBRATION')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all whitespace-nowrap ${
                      previewTab === 'STOCK_CALIBRATION' 
                        ? 'bg-indigo-600 text-white shadow-sm' 
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                    }`}
                  >
                    Calibración de Existencias ({stockCalibrations.length.toLocaleString()})
                  </button>
                </div>

                {/* Filtro de búsqueda rápida en la tabla */}
                <div className="relative">
                  <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={previewFilter}
                    onChange={(e) => setPreviewFilter(e.target.value)}
                    placeholder="Filtrar clave, folio o descripción..."
                    className="pl-8 pr-3 py-1 text-xs border border-slate-300 rounded-lg w-full sm:w-56 focus:outline-none focus:ring-2 focus:ring-blue-500 font-sans"
                  />
                </div>
              </div>

              {/* Contenido de la Tabla según pestaña activa */}
              <div className="border border-slate-200 rounded-xl overflow-hidden max-h-60 overflow-y-auto bg-white shadow-inner">
                {previewTab === 'NEW' && (
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-100 text-slate-600 font-bold sticky top-0 border-b border-slate-200 z-10">
                      <tr>
                        <th className="py-2 px-3">Fecha</th>
                        <th className="py-2 px-3">Folio / Docto</th>
                        <th className="py-2 px-3">Origen</th>
                        <th className="py-2 px-3">Tipo Doc</th>
                        <th className="py-2 px-3">Clave (SKU)</th>
                        <th className="py-2 px-3">Descripción</th>
                        <th className="py-2 px-3 text-right">Entradas</th>
                        <th className="py-2 px-3 text-right">Salidas</th>
                        <th className="py-2 px-3 text-right">Saldo</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 font-mono text-[11px]">
                      {filteredNewMovements.length === 0 ? (
                        <tr>
                          <td colSpan={9} className="py-8 text-center text-slate-500 font-sans">
                            {newMovements.length === 0 
                              ? '✔ Todos los movimientos del archivo ya existen en la base de datos. No hay pendientes por registrar.'
                              : 'No hay movimientos que coincidan con el filtro de búsqueda.'}
                          </td>
                        </tr>
                      ) : (
                        filteredNewMovements.slice(0, 40).map((r, i) => (
                          <tr key={i} className="hover:bg-blue-50/40">
                            <td className="py-1.5 px-3 text-slate-600 whitespace-nowrap">{r.fechaOnly}</td>
                            <td className="py-1.5 px-3 font-bold text-slate-800">
                              {r.folio ? (
                                <span className="bg-blue-50 text-blue-700 px-1.5 py-0.5 rounded border border-blue-200 text-[10px]">
                                  {r.folio}
                                </span>
                              ) : (
                                <span className="text-slate-400 font-sans text-[10px]">S/F</span>
                              )}
                            </td>
                            <td className="py-1.5 px-3 font-semibold text-slate-700">{r.origen}</td>
                            <td className="py-1.5 px-3 text-slate-600">{r.tipoDocumento}</td>
                            <td className="py-1.5 px-3 font-bold text-blue-700">{r.clave}</td>
                            <td className="py-1.5 px-3 text-slate-600 max-w-[200px] truncate" title={r.descripcion}>{r.descripcion}</td>
                            <td className={`py-1.5 px-3 text-right font-bold ${r.entradas > 0 ? 'text-emerald-600' : 'text-slate-400'}`}>
                              {r.entradas > 0 ? `+${r.entradas}` : '-'}
                            </td>
                            <td className={`py-1.5 px-3 text-right font-bold ${r.salidas > 0 ? 'text-rose-600' : 'text-slate-400'}`}>
                              {r.salidas > 0 ? `-${r.salidas}` : '-'}
                            </td>
                            <td className="py-1.5 px-3 text-right font-bold text-slate-800">{r.saldo}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                )}

                {previewTab === 'SKIPPED' && (
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-100 text-slate-600 font-bold sticky top-0 border-b border-slate-200 z-10">
                      <tr>
                        <th className="py-2 px-3">Fecha</th>
                        <th className="py-2 px-3">Folio</th>
                        <th className="py-2 px-3">Origen</th>
                        <th className="py-2 px-3">Tipo Doc</th>
                        <th className="py-2 px-3">Clave (SKU)</th>
                        <th className="py-2 px-3 text-right">Saldo</th>
                        <th className="py-2 px-3 text-slate-500 font-sans">Motivo de Exclusión</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 font-mono text-[11px]">
                      {filteredSkippedMovements.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="py-8 text-center text-slate-500 font-sans">
                            Ningún movimiento omitido. Todo el archivo se cargará como nuevo.
                          </td>
                        </tr>
                      ) : (
                        filteredSkippedMovements.slice(0, 40).map((r, i) => (
                          <tr key={i} className="hover:bg-slate-50 opacity-75">
                            <td className="py-1.5 px-3 text-slate-500 whitespace-nowrap">{r.fechaOnly}</td>
                            <td className="py-1.5 px-3 text-slate-600 font-semibold">{r.folio || '-'}</td>
                            <td className="py-1.5 px-3 text-slate-600">{r.origen}</td>
                            <td className="py-1.5 px-3 text-slate-500">{r.tipoDocumento}</td>
                            <td className="py-1.5 px-3 font-semibold text-slate-700">{r.clave}</td>
                            <td className="py-1.5 px-3 text-right font-semibold text-slate-700">{r.saldo}</td>
                            <td className="py-1.5 px-3 text-slate-600 font-sans text-[11px]">
                              {r.skipReason || 'Ya registrado previamente en base de datos'}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                )}

                {previewTab === 'STOCK_CALIBRATION' && (
                  <table className="w-full text-left text-xs">
                    <thead className="bg-indigo-50 text-indigo-900 font-bold sticky top-0 border-b border-indigo-100 z-10">
                      <tr>
                        <th className="py-2 px-3">Clave (SKU)</th>
                        <th className="py-2 px-3">Descripción</th>
                        <th className="py-2 px-3">Sucursal</th>
                        <th className="py-2 px-3 text-right">Saldo Anterior</th>
                        <th className="py-2 px-3 text-right">Nuevo Saldo Kardex</th>
                        <th className="py-2 px-3 text-right">Diferencia</th>
                        <th className="py-2 px-3 text-center">Fecha Último Mov</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 font-mono text-[11px]">
                      {stockCalibrations.slice(0, 40).map((c, i) => (
                        <tr key={i} className="hover:bg-indigo-50/30">
                          <td className="py-1.5 px-3 font-bold text-indigo-900">{c.clave}</td>
                          <td className="py-1.5 px-3 text-slate-600 max-w-[200px] truncate font-sans text-xs" title={c.descripcion}>
                            {c.descripcion}
                          </td>
                          <td className="py-1.5 px-3 font-bold text-slate-700">{c.branchKey}</td>
                          <td className="py-1.5 px-3 text-right text-slate-500">{c.previousStock}</td>
                          <td className="py-1.5 px-3 text-right font-black text-slate-900">{c.newStock}</td>
                          <td className={`py-1.5 px-3 text-right font-bold ${
                            c.delta > 0 ? 'text-emerald-600' : c.delta < 0 ? 'text-rose-600' : 'text-slate-400'
                          }`}>
                            {c.delta > 0 ? `+${c.delta}` : c.delta < 0 ? `${c.delta}` : '0'}
                          </td>
                          <td className="py-1.5 px-3 text-center text-slate-500 whitespace-nowrap">{c.movementDate}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          )}

          {/* Barra de Progreso de Guardado */}
          {isImporting && (
            <div className="space-y-2 p-4 bg-blue-50 border border-blue-200 rounded-xl">
              <div className="flex justify-between text-xs font-bold text-blue-900">
                <span className="flex items-center gap-2">
                  <Loader2 size={16} className="animate-spin text-blue-600" />
                  {importProgress.stepDesc}
                </span>
                <span>{importProgress.percent}%</span>
              </div>
              <div className="w-full bg-blue-200 h-2.5 rounded-full overflow-hidden">
                <div 
                  className="bg-blue-600 h-full transition-all duration-200"
                  style={{ width: `${importProgress.percent}%` }}
                ></div>
              </div>
            </div>
          )}

          {/* Mensaje de Resultado / Estado */}
          {statusMessage && (
            <div className={`p-4 rounded-xl flex items-start gap-3 text-xs font-medium ${
              importStatus === 'success' 
                ? 'bg-emerald-50 text-emerald-900 border border-emerald-200' 
                : importStatus === 'error'
                ? 'bg-rose-50 text-rose-900 border border-rose-200'
                : 'bg-slate-100 text-slate-700 border border-slate-200'
            }`}>
              {importStatus === 'success' ? (
                <CheckCircle2 size={18} className="text-emerald-600 flex-shrink-0 mt-0.5" />
              ) : importStatus === 'error' ? (
                <AlertTriangle size={18} className="text-rose-600 flex-shrink-0 mt-0.5" />
              ) : (
                <Database size={18} className="text-slate-500 flex-shrink-0 mt-0.5" />
              )}
              <div className="space-y-1">
                <p className="font-bold">{statusMessage}</p>
                {completedSummary && (
                  <div className="text-[11px] text-emerald-700 space-y-0.5 mt-1 font-mono">
                    <p>• {completedSummary.newImportedCount.toLocaleString()} movimientos transaccionales guardados.</p>
                    <p>• {completedSummary.skippedCount.toLocaleString()} movimientos duplicados/omitidos para proteger integridad.</p>
                    <p>• {completedSummary.articlesUpdatedCount.toLocaleString()} existencias calibradas y guardadas en la base de datos.</p>
                  </div>
                )}
              </div>
            </div>
          )}

        </div>

        {/* Modal Footer */}
        <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between flex-shrink-0">
          <button 
            onClick={onClose}
            disabled={isImporting}
            className="px-4 py-2 text-sm font-semibold text-slate-600 hover:text-slate-800 disabled:opacity-50"
          >
            {importStatus === 'success' ? 'Cerrar' : 'Cancelar'}
          </button>

          <div className="flex items-center gap-3">
            {allParsedRows.length > 0 && importStatus !== 'success' && (
              <button
                onClick={executeImport}
                disabled={isImporting || (newMovements.length === 0 && stockCalibrations.length === 0)}
                className="flex items-center gap-2 px-5 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white font-bold text-sm rounded-xl shadow-lg shadow-blue-500/20 active:scale-95 transition-all"
              >
                {isImporting ? (
                  <>
                    <Loader2 size={16} className="animate-spin" />
                    <span>Importando {importProgress.percent}%...</span>
                  </>
                ) : (
                  <>
                    <Database size={16} />
                    <span>
                      {newMovements.length > 0 
                        ? `Importar ${newMovements.length.toLocaleString()} Pendientes y Actualizar Stock` 
                        : `Actualizar ${stockCalibrations.length.toLocaleString()} Existencias de Kardex`}
                    </span>
                  </>
                )}
              </button>
            )}

            {importStatus === 'success' && (
              <button
                onClick={onClose}
                className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm rounded-xl shadow-lg shadow-emerald-500/20 active:scale-95 transition-all"
              >
                Finalizar
              </button>
            )}
          </div>
        </div>

      </div>
    </div>
  );
};
