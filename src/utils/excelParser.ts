import * as XLSX from 'xlsx';
import type { Article, MaterialStatus } from '../types';
import { CODE_STATUS_DEFINITIONS, getWarehouseType } from './codeStatus';
import { parseWorkbookWorker } from '../hooks/useAnalyticsWorker';

export interface ColumnMapping {
  claveCol: number;
  descriptionCol?: number;
  statusCol?: number;
  categoryCol?: number;
  providerCol?: number;
  almacenCol?: number;
  dptoCol?: number;
  lastRevisionCol?: number;
  branchCols: { branchName: string; colIndex: number }[];
}

export interface ExcelInspectionResult {
  sheetName: string;
  allSheetNames: string[];
  headers: string[];
  sampleRows: string[][];
  totalRows: number;
  isPipe: boolean;
  headerRowIndex: number;
  detectedMapping: ColumnMapping;
}

/**
 * Parsea números reales de inventario y costos de forma robusta.
 * Soporta decimales ("18.15", "-170.1"), negativos contables en paréntesis "(15.00)",
 * y remueve símbolos de moneda y separadores de miles ("$1,250.50").
 */
export const parseCleanNumber = (val: any): number => {
  if (val === null || val === undefined) return 0;
  if (typeof val === 'number') return isNaN(val) ? 0 : val;
  
  let str = String(val).trim();
  if (!str || str === '-' || str === 'N/A' || str === 'null') return 0;

  // Manejo de formato contable negativo: (15.5) -> -15.5
  const isParenNegative = /^\((.*)\)$/.test(str);
  if (isParenNegative) {
    str = '-' + str.slice(1, -1);
  }

  // Quitar símbolos de moneda, comas y espacios
  str = str.replace(/[$, ]/g, '');
  const num = parseFloat(str);
  return isNaN(num) ? 0 : num;
};

/**
 * Convierte formatos numéricos seriales de Excel (ej: 45879) o Date objects
 * a un string de fecha formateado 'DD/MM/YYYY'.
 */
export const formatExcelDate = (val: any): string => {
  if (val === null || val === undefined || val === '') return '';
  if (val instanceof Date && !isNaN(val.getTime())) {
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, '0');
    const d = String(val.getDate()).padStart(2, '0');
    return `${d}/${m}/${y}`;
  }
  if (typeof val === 'number' && val > 30000 && val < 60000) {
    try {
      const parsed = XLSX.SSF.parse_date_code(val);
      if (parsed) {
        const y = String(parsed.y).padStart(4, '0');
        const m = String(parsed.m).padStart(2, '0');
        const d = String(parsed.d).padStart(2, '0');
        return `${d}/${m}/${y}`;
      }
    } catch {
      // fallback
    }
  }
  const str = String(val).trim();
  if (/^\d{5}$/.test(str)) {
    const num = Number(str);
    if (num > 30000 && num < 60000) {
      try {
        const parsed = XLSX.SSF.parse_date_code(num);
        if (parsed) {
          const y = String(parsed.y).padStart(4, '0');
          const m = String(parsed.m).padStart(2, '0');
          const d = String(parsed.d).padStart(2, '0');
          return `${d}/${m}/${y}`;
        }
      } catch {
        // fallback
      }
    }
  }
  return str;
};

/**
 * Inspecciona rápidamente la estructura y encabezados del archivo Excel
 * sin bloquear el hilo principal.
 */
export const inspectExcelStructure = async (file: File): Promise<ExcelInspectionResult> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const data = e.target?.result;
        if (!data) throw new Error('Archivo vacío o ilegible.');

        // 1. Leer nombres de hojas
        const namesWb = XLSX.read(data, { type: 'array', bookSheets: true });
        const allSheetNames = namesWb.SheetNames || [];
        
        let targetSheet = allSheetNames[0] || 'Sheet1';
        const preferredSheets = ['Articulos', 'catalogo completo', 'catalogo', 'articulos', 'in', 'existencia', 'stock'];
        for (const pref of preferredSheets) {
          const match = allSheetNames.find(s => s.trim().toLowerCase() === pref.toLowerCase());
          if (match) {
            targetSheet = match;
            break;
          }
        }

        // 2. Leer únicamente las primeras 30 filas de la hoja objetivo para detección ultra rápida
        const workbook = XLSX.read(data, { type: 'array', sheets: [targetSheet], dense: true });
        const worksheet = workbook.Sheets[targetSheet];
        if (!worksheet) {
          throw new Error(`No se pudo leer la hoja "${targetSheet}".`);
        }

        const rawData = XLSX.utils.sheet_to_json(worksheet, { header: 1, defval: '' }) as any[][];
        if (rawData.length === 0) {
          throw new Error('La hoja seleccionada no contiene filas.');
        }

        let isPipe = false;
        let headerRowIndex = -1;
        let headers: string[] = [];

        for (let i = 0; i < Math.min(25, rawData.length); i++) {
          const row = rawData[i];
          if (!row || row.length === 0) continue;

          const firstCell = String(row[0] || '').trim();
          if (firstCell.includes('CLAVE|') && (firstCell.includes('DESCRIPCION') || firstCell.includes('DESCIPCION') || firstCell.includes('EXISTENCIA'))) {
            isPipe = true;
            headers = firstCell.split('|').map(h => h.trim().toUpperCase());
            headerRowIndex = i;
            break;
          } else {
            const rowUpper = row.map(h => String(h || '').trim().toUpperCase());
            const hasClave = rowUpper.some(h => ['CLAVE', 'CODIGO', 'ID', 'SKU', 'ARTICULO'].includes(h));
            const hasDesc = rowUpper.some(h => h.includes('DESC') || h.includes('NOMBRE'));
            if (hasClave && (hasDesc || rowUpper.length >= 2)) {
              headers = rowUpper;
              headerRowIndex = i;
              break;
            }
          }
        }

        if (headerRowIndex === -1) {
          // Fallback a primera fila si no detecta nombres estándar
          headerRowIndex = 0;
          headers = (rawData[0] || []).map((h, idx) => String(h || `Columna_${idx + 1}`).trim().toUpperCase());
        }

        // 3. Extraer filas de muestra (hasta 5) garantizando mapeo posicional 1 a 1 con headers
        const sampleRows: string[][] = [];
        for (let i = headerRowIndex + 1; i < Math.min(headerRowIndex + 6, rawData.length); i++) {
          const r = rawData[i];
          if (!r || r.length === 0) continue;
          if (isPipe && typeof r[0] === 'string') {
            sampleRows.push(r[0].split('|').map(v => v.trim()));
          } else {
            const rowPadded = headers.map((_, colIdx) => {
              const val = r[colIdx];
              return val !== null && val !== undefined ? String(val).trim() : '';
            });
            sampleRows.push(rowPadded);
          }
        }

        // 4. Mapeo inteligente automático con prioridad a coincidencias exactas
        const getExactIdx = (...names: string[]) => {
          for (const name of names) {
            const idx = headers.findIndex(h => h.trim().toUpperCase() === name.toUpperCase());
            if (idx !== -1) return idx;
          }
          return -1;
        };

        const getIdx = (...names: string[]) => {
          const exact = getExactIdx(...names);
          if (exact !== -1) return exact;
          for (const name of names) {
            const idx = headers.findIndex(h => h.trim().toUpperCase().includes(name.toUpperCase()));
            if (idx !== -1) return idx;
          }
          return -1;
        };

        const claveCol = Math.max(0, getIdx('CLAVE', 'CODIGO', 'ID', 'SKU', 'ARTICULO'));
        const descIdx = getIdx('DESCRIPCION', 'DESCIPCION', 'DESC', 'NOMBRE', 'PRODUCTO');
        const descriptionCol = descIdx !== -1 ? descIdx : undefined;
        const statusCol = getExactIdx('ESTATUS', 'STATUS', 'ESTADO');
        const categoryCol = getIdx('CLASIFICACION', 'CATEGORIA', 'LINEA', 'FAMILIA');
        const providerCol = getIdx('PROVEEDOR', 'PROV', 'FABRICANTE');
        const almacenCol = getExactIdx('ALMACEN', 'ALM');
        const dptoCol = getExactIdx('DPTO', 'DEPARTAMENTO');
        const lastRevisionCol = getIdx('ULTIMA REVISION', 'REVISION', 'FECHA');

        // Detección de sucursales conocidas con match exacto prioritario
        const branchKeywords = [
          { name: 'CELAYA', keys: ['CELAYA'] },
          { name: 'NOVOPARK', keys: ['NOVOPARK'] },
          { name: 'LEON', keys: ['LEON'] },
          { name: 'BODEGA LEON', keys: ['BODEGA LEON'] },
          { name: 'QRO', keys: ['QRO', 'QUERETARO'] },
          { name: 'BODEGA QRO', keys: ['BODEGA QRO', 'BODEGA QUERETARO'] },
          { name: 'EXISTENCIA', keys: ['EXISTENCIA', 'STOCK', 'CANTIDAD', 'TOTAL'] },
        ];

        const branchCols: { branchName: string; colIndex: number }[] = [];
        for (const bk of branchKeywords) {
          const idx = getIdx(...bk.keys);
          if (idx !== -1 && !branchCols.some(b => b.colIndex === idx)) {
            branchCols.push({ branchName: bk.name, colIndex: idx });
          }
        }

        resolve({
          sheetName: targetSheet,
          allSheetNames,
          headers,
          sampleRows,
          totalRows: rawData.length - (headerRowIndex + 1),
          isPipe,
          headerRowIndex,
          detectedMapping: {
            claveCol,
            descriptionCol,
            statusCol: statusCol !== -1 ? statusCol : undefined,
            categoryCol: categoryCol !== -1 ? categoryCol : undefined,
            providerCol: providerCol !== -1 ? providerCol : undefined,
            almacenCol: almacenCol !== -1 ? almacenCol : undefined,
            dptoCol: dptoCol !== -1 ? dptoCol : undefined,
            lastRevisionCol: lastRevisionCol !== -1 ? lastRevisionCol : undefined,
            branchCols,
          }
        });
      } catch (err) {
        reject(err);
      }
    };
    reader.onerror = (err) => reject(err);
    reader.readAsArrayBuffer(file);
  });
};

/**
 * Parsea el archivo completo utilizando el mapeo confirmado por el usuario.
 */
export const parseExcelWithCustomMapping = async (
  file: File,
  mapping: ColumnMapping,
  isPipe: boolean,
  headerRowIndex: number = 0,
  sheetName?: string,
  flagNegativeAudits: boolean = true
): Promise<Article[]> => {
  const data = await file.arrayBuffer();
  const { rawRows: rawData } = await parseWorkbookWorker(data, sheetName);
  const articles: Article[] = [];

        for (let i = headerRowIndex + 1; i < rawData.length; i++) {
          const row = rawData[i];
          if (!row || row.length === 0) continue;

          let values: string[] = [];
          if (isPipe && typeof row[0] === 'string') {
            values = row[0].split('|').map(v => v.trim());
          } else {
            const maxCols = Math.max(row.length, 30);
            values = Array.from({ length: maxCols }, (_, idx) => {
              const v = row[idx];
              return v !== null && v !== undefined ? String(v).trim() : '';
            });
          }

          const clave = values[mapping.claveCol]?.trim();
          if (!clave || clave === '-' || clave === 'null' || clave.toUpperCase().startsWith('TOTAL')) continue;

          // Estatus de código del ERP (preservando símbolo original)
          let codeStatus: string | undefined = undefined;
          let codeStatusDesc: string | undefined = undefined;
          let codeStatusObs: string | undefined = undefined;
          let status: MaterialStatus = 'ACTIVE';

          if (mapping.statusCol !== undefined && values[mapping.statusCol]) {
            const rawStatus = values[mapping.statusCol].trim();
            if (rawStatus && rawStatus !== '-') {
              codeStatus = rawStatus;
              const def = CODE_STATUS_DEFINITIONS[rawStatus];
              if (def) {
                codeStatusDesc = def.label;
                codeStatusObs = def.observations;
              }
              const upperSt = rawStatus.toUpperCase();
              if (upperSt === '*') status = 'OFFLINE';
              else if (upperSt === 'D') status = 'DAMAGED';
              else if (['?', '¿', '{', '@', '#'].includes(upperSt)) status = 'SLOW';
            }
          }

          // Descripción
          let desc = (mapping.descriptionCol !== undefined ? values[mapping.descriptionCol] : '')?.trim() || '';
          if (!desc || desc === '-') desc = clave;

          const category = mapping.categoryCol !== undefined ? values[mapping.categoryCol]?.trim() : undefined;
          const provider = mapping.providerCol !== undefined ? values[mapping.providerCol]?.trim() : undefined;
          const almacenCode = mapping.almacenCol !== undefined ? values[mapping.almacenCol]?.trim().toUpperCase() : undefined;
          const dpto = mapping.dptoCol !== undefined ? values[mapping.dptoCol]?.trim().toUpperCase() : undefined;
          const rawLastRevision = mapping.lastRevisionCol !== undefined ? values[mapping.lastRevisionCol]?.trim() : undefined;
          const lastRevision = rawLastRevision ? formatExcelDate(rawLastRevision) : undefined;

          const warehouseType = getWarehouseType({
            dpto,
            almacenCode,
            category,
            description: desc
          });

          // Ingesta de stock multi-sucursal con soporte de números reales y negativos
          const stockObj: Record<string, number> = {};
          let hasNegative = false;
          const auditFlags: string[] = [];

          for (const bCol of mapping.branchCols) {
            const rawVal = values[bCol.colIndex];
            const parsedQty = parseCleanNumber(rawVal);
            stockObj[bCol.branchName] = parsedQty;
            if (parsedQty < 0) {
              hasNegative = true;
              auditFlags.push(`NEGATIVO_${bCol.branchName}_${parsedQty}`);
            }
          }

          if (hasNegative && flagNegativeAudits) {
            status = 'FLAG_AUDIT_NEGATIVE';
          }

          articles.push({
            id: clave.toUpperCase(),
            status,
            codeStatus,
            codeStatusDesc,
            codeStatusObs,
            description: desc,
            category: category && category !== '-' ? category : undefined,
            provider: provider && provider !== '-' ? provider : undefined,
            warehouseType,
            almacenCode: almacenCode && almacenCode !== '-' ? almacenCode : undefined,
            dpto: dpto && dpto !== '-' ? dpto : undefined,
            stock: stockObj,
            lastRevision: lastRevision && lastRevision !== '-' ? lastRevision : undefined,
            auditFlags: auditFlags.length > 0 ? auditFlags : undefined,
          });
  }

  return articles;
};

/**
 * Método simplificado automático (compatibilidad hacia atrás).
 */
export const parseExcelData = async (file: File): Promise<Article[]> => {
  const inspection = await inspectExcelStructure(file);
  return parseExcelWithCustomMapping(
    file,
    inspection.detectedMapping,
    inspection.isPipe,
    inspection.headerRowIndex,
    inspection.sheetName,
    true
  );
};
