import React, { useState, useRef, useEffect, useMemo } from 'react';
import { 
  X, 
  UploadCloud, 
  FileSpreadsheet, 
  Sparkles, 
  CheckCircle2, 
  AlertCircle, 
  Factory, 
  ArrowUpRight, 
  ArrowDownLeft, 
  Search, 
  ShieldCheck, 
  Download, 
  ArrowRight,
  Boxes,
  Loader2,
  TrendingUp,
  TrendingDown
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { supabase } from '../lib/supabase';
import { useStore } from '../store/useStore';
import { 
  parseInternalMovementsFile, 
  generateSampleInternalMovements,
  type InternalMovementsParseResult 
} from '../utils/internalMovementsParser';
import { fetchCloudTransactions, syncBatchTransactions } from '../utils/offlineQueue';
import { getCachedKardexTimeline } from '../utils/analyzerDb';

interface InternalMovementsReconciliationModalProps {
  isOpen: boolean;
  onClose: () => void;
  onReconciliationComplete?: (appliedCount: number) => void;
}

export const InternalMovementsReconciliationModal: React.FC<InternalMovementsReconciliationModalProps> = ({
  isOpen,
  onClose,
  onReconciliationComplete
}) => {
  const userBranchScope = useStore(state => state.userBranchScope);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isParsing, setIsParsing] = useState(false);
  const [parseStatusText, setParseStatusText] = useState('');
  const [parsePercent, setParsePercent] = useState(0);

  const [isApplying, setIsApplying] = useState(false);
  const [importProgress, setImportProgress] = useState({
    current: 0,
    total: 0,
    percent: 0,
    stepDesc: ''
  });
  const [completedSummary, setCompletedSummary] = useState<{
    importedCount: number;
    skippedCount: number;
  } | null>(null);

  const [parseResult, setParseResult] = useState<InternalMovementsParseResult | null>(null);
  const [activeTab, setActiveTab] = useState<'ALL' | 'UNMATCHED' | 'MATCHED'>('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [documentFilter, setDocumentFilter] = useState<string>('ALL');
  const [isDragOver, setIsDragOver] = useState(false);
  const [notification, setNotification] = useState<{ message: string; type: 'success' | 'warning' } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen) {
      setSelectedFile(null);
      setParseResult(null);
      setSearchTerm('');
      setDocumentFilter('ALL');
      setActiveTab('ALL');
      setNotification(null);
      setParseStatusText('');
      setParsePercent(0);
      setIsApplying(false);
      setCompletedSummary(null);
      setImportProgress({ current: 0, total: 0, percent: 0, stepDesc: '' });
    }
  }, [isOpen]);

  // Procesar archivo de movimientos internos con barra de progreso
  const handleProcessFile = async (file: File) => {
    setSelectedFile(file);
    setIsParsing(true);
    setParsePercent(15);
    setParseStatusText('Paso 1/3: Leyendo archivo y analizando columnas...');
    setNotification(null);
    setCompletedSummary(null);

    try {
      await new Promise(r => setTimeout(r, 60));

      // 1. Obtener historial masivo de transacciones de Kardex para cruzar con precisión
      setParsePercent(45);
      setParseStatusText('Paso 2/3: Consultando historial de Kardex en base de datos...');
      let kardexTxs: any[] = [];
      
      if (supabase) {
        try {
          const { data, error } = await supabase
            .from('inventory_transactions')
            .select('timestamp, reference, article_id, delta, notes')
            .order('timestamp', { ascending: false })
            .limit(50000);
          if (!error && Array.isArray(data)) {
            kardexTxs = data;
          }
        } catch (dbErr) {
          console.warn('⚡ [handleProcessFile] Error consultando transacciones masivas:', dbErr);
        }
      }

      if (kardexTxs.length === 0) {
        try {
          kardexTxs = await fetchCloudTransactions();
        } catch (err) {
          console.warn('No se pudo obtener transacciones directas, probando timeline:', err);
        }
      }

      // Si no hay transacciones o son pocas, complementar con kardex_timeline en caché
      if (kardexTxs.length < 10) {
        try {
          const cached = await getCachedKardexTimeline();
          if (cached) {
            Object.entries(cached).forEach(([sku, movs]) => {
              if (Array.isArray(movs)) {
                movs.forEach(m => {
                  kardexTxs.push({
                    article_id: sku,
                    reference: m.fol,
                    timestamp: m.d,
                    delta: m.e > 0 ? m.e : -m.s,
                    salidas: m.s,
                    entradas: m.e
                  });
                });
              }
            });
          }
        } catch (e) {
          console.warn('Error leyendo timeline de respaldo:', e);
        }
      }

      setParsePercent(75);
      setParseStatusText('Paso 3/3: Deduplicando y cuadrando movimientos contra Kardex...');
      await new Promise(r => setTimeout(r, 60));

      const result = await parseInternalMovementsFile(file, {
        kardexTransactions: kardexTxs
      });

      setParsePercent(100);
      setParseStatusText(`✔ Análisis completado: ${result.summary.totalRows.toLocaleString()} movimientos procesados.`);
      setParseResult(result);

      if (result.summary.matchedCount > 0) {
        setNotification({
          message: `Deduplicación activa: Se detectaron ${result.summary.matchedCount.toLocaleString()} movimientos ya registrados en Kardex que se omitirán para evitar duplicados.`,
          type: 'success'
        });
      }
    } catch (err: any) {
      console.error('Error parseando movimientos internos:', err);
      setNotification({
        message: err.message || 'Error al procesar el archivo Excel.',
        type: 'warning'
      });
      setParseResult(null);
    } finally {
      setIsParsing(false);
    }
  };

  // Cargar conjunto de prueba (1 clic)
  const handleLoadSample = () => {
    setIsParsing(true);
    setNotification(null);
    try {
      const sample = generateSampleInternalMovements();
      const matched = sample.filter(s => s.reconciliationStatus === 'MATCHED_IN_KARDEX');
      const unmatched = sample.filter(s => s.reconciliationStatus === 'UNMATCHED_NEW');

      setParseResult({
        records: sample,
        summary: {
          totalRows: sample.length,
          totalPieces: sample.reduce((acc, r) => acc + r.cantidad, 0),
          matchedCount: matched.length,
          matchedPieces: matched.reduce((acc, r) => acc + r.cantidad, 0),
          unmatchedCount: unmatched.length,
          unmatchedPieces: unmatched.reduce((acc, r) => acc + r.cantidad, 0),
          exitsCount: sample.filter(s => s.movementDirection === 'SALIDA_ALMACEN').length,
          entriesCount: sample.filter(s => s.movementDirection === 'ENTRADA_ALMACEN').length
        },
        detectedHeaders: ['REFERENCIA', 'SERIE', 'DOCUMENTO', 'AGENTE', 'CLAVE', 'DESCRIPCION', 'CANTIDAD', 'FECHA', 'DESTINO']
      });

      setSelectedFile(new File(['sample'], 'movimientos_internos_taller_fabricacion.xlsx'));
      setNotification({
        message: 'Ejemplo cargado con la fila de ENTRADA A FABRICACION (16867, Serie E, 768D030020).',
        type: 'success'
      });
    } finally {
      setIsParsing(false);
    }
  };

  // Documentos únicos para el filtro
  const availableDocuments = useMemo(() => {
    if (!parseResult) return [];
    const set = new Set<string>();
    parseResult.records.forEach(r => set.add(r.documento));
    return Array.from(set);
  }, [parseResult]);

  // Registros filtrados para la tabla
  const displayedRecords = useMemo(() => {
    if (!parseResult) return [];
    return parseResult.records.filter(r => {
      // Pestaña
      if (activeTab === 'UNMATCHED' && r.reconciliationStatus !== 'UNMATCHED_NEW') return false;
      if (activeTab === 'MATCHED' && r.reconciliationStatus !== 'MATCHED_IN_KARDEX') return false;

      // Filtro de Documento
      if (documentFilter !== 'ALL' && r.documento !== documentFilter) return false;

      // Búsqueda
      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase();
        const mClave = r.articleId.toLowerCase().includes(q);
        const mDesc = r.description.toLowerCase().includes(q);
        const mRef = String(r.referencia).toLowerCase().includes(q);
        const mAgente = r.agente.toLowerCase().includes(q);
        const mDest = (r.destino || '').toLowerCase().includes(q);
        if (!mClave && !mDesc && !mRef && !mAgente && !mDest) return false;
      }

      return true;
    });
  }, [parseResult, activeTab, documentFilter, searchTerm]);

  // Cálculo de piezas para entradas y salidas
  const { exitsPieces, entriesPieces } = useMemo(() => {
    if (!parseResult) return { exitsPieces: 0, entriesPieces: 0 };
    let exits = 0;
    let entries = 0;
    for (const r of parseResult.records) {
      if (r.movementDirection === 'SALIDA_ALMACEN') exits += r.cantidad;
      else entries += r.cantidad;
    }
    return { exitsPieces: exits, entriesPieces: entries };
  }, [parseResult]);

  // Aplicar movimientos no registrados para cuadrar existencias en Kardex
  const handleApplyUnmatched = async () => {
    if (!parseResult) return;
    const unmatched = parseResult.records.filter(r => r.reconciliationStatus === 'UNMATCHED_NEW');
    if (unmatched.length === 0) {
      alert('No hay movimientos faltantes por incorporar.');
      return;
    }

    if (!confirm(
      `¿Deseas incorporar ${unmatched.length.toLocaleString()} movimientos internos al Kardex?\n\n` +
      `• Solo se registrarán los movimientos faltantes.\n` +
      `• Los ${parseResult.summary.matchedCount.toLocaleString()} movimientos ya registrados en Kardex serán omitidos para evitar duplicaciones.`
    )) {
      return;
    }

    setIsApplying(true);
    setCompletedSummary(null);
    const totalToSave = unmatched.length;
    setImportProgress({
      current: 0,
      total: totalToSave,
      percent: 0,
      stepDesc: `Paso 1/2: Guardadas 0 de ${totalToSave.toLocaleString()} transacciones...`
    });

    try {
      const branchId = userBranchScope || 'b-1'; // Predeterminada Celaya o activa

      // Formatear transacciones para base de datos y memoria
      const txsToInsert = unmatched.map(r => {
        const isExit = r.movementDirection === 'SALIDA_ALMACEN';
        const delta = isExit ? -r.cantidad : r.cantidad;
        const txType = isExit ? 'OUTPUT' : 'INPUT';

        return {
          id: `INT-${r.referencia}-${r.serie}-${r.articleId}-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
          timestamp: `${r.fecha}T12:00:00.000Z`,
          branch_id: branchId,
          cell_id: null,
          article_id: r.articleId,
          delta,
          balance_after: 0, // Calculado por trigger o store
          transaction_type: txType,
          reference: `${r.serie}-${r.referencia} ${r.documento}`,
          notes: `Movimiento Interno: ${r.documento} | Agente: ${r.agente} | Destino: ${r.destino || 'Taller/Planta'}`
        };
      });

      // Sincronizar en lotes mostrando barra de progreso en vivo
      const BATCH_SIZE = 250;
      let saved = 0;
      for (let i = 0; i < txsToInsert.length; i += BATCH_SIZE) {
        const chunk = txsToInsert.slice(i, i + BATCH_SIZE);
        await syncBatchTransactions(chunk);
        saved += chunk.length;
        const currentSaved = Math.min(saved, totalToSave);
        const pct = Math.round((currentSaved / totalToSave) * 95);
        setImportProgress({
          current: currentSaved,
          total: totalToSave,
          percent: pct,
          stepDesc: `Paso 1/2: Guardadas ${currentSaved.toLocaleString()} de ${totalToSave.toLocaleString()} transacciones...`
        });
        await new Promise(r => setTimeout(r, 15));
      }

      setImportProgress({
        current: totalToSave,
        total: totalToSave,
        percent: 100,
        stepDesc: `Paso 2/2: Conciliación completada con éxito (${totalToSave.toLocaleString()} guardadas).`
      });

      setCompletedSummary({
        importedCount: totalToSave,
        skippedCount: parseResult.summary.matchedCount
      });

      setNotification({
        message: `✔ Conciliación completada: Se incorporaron ${totalToSave.toLocaleString()} movimientos internos al Kardex respetando ${parseResult.summary.matchedCount.toLocaleString()} registros previos.`,
        type: 'success'
      });

      if (onReconciliationComplete) {
        onReconciliationComplete(totalToSave);
      }
    } catch (err: any) {
      console.error('Error aplicando conciliación:', err);
      alert(`Error al guardar movimientos: ${err.message || err}`);
    } finally {
      setIsApplying(false);
    }
  };

  // Exportar reporte de conciliación a Excel
  const handleExportExcel = () => {
    if (!parseResult || parseResult.records.length === 0) return;

    const rows = parseResult.records.map(r => ({
      REFERENCIA: r.referencia,
      SERIE: r.serie,
      DOCUMENTO: r.documento,
      AGENTE: r.agente,
      CLAVE_SKU: r.articleId,
      DESCRIPCION: r.description,
      CANTIDAD: r.cantidad,
      DIRECCION: r.movementDirection === 'SALIDA_ALMACEN' ? 'SALIDA ALMACEN' : 'ENTRADA ALMACEN',
      FECHA: r.fecha,
      DESTINO: r.destino || 'NO ESPECIFICADO',
      ESTADO_CONCILIACION: r.reconciliationStatus === 'MATCHED_IN_KARDEX' ? 'CUADRADO EN KARDEX (DUPLICADO EVITADO)' : 'NO REGISTRADO EN KARDEX (FALTANTE)',
      CONFIANZA_EMPATE: r.matchConfidence || 'NONE',
      FOLIO_KARDEX_EMPATADO: r.matchedKardexFolio || 'N/A',
      FECHA_KARDEX_EMPATADA: r.matchedKardexDate || 'N/A',
      NOTAS_AUDITORIA: r.reconciliationNotes || ''
    }));

    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Movimientos_Internos_Cuadre');
    XLSX.writeFile(wb, `cuadre_movimientos_internos_${new Date().toISOString().split('T')[0]}.xlsx`);
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
      <div className="bg-white w-full max-w-5xl rounded-2xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[92vh] animate-in fade-in zoom-in duration-150">
        
        {/* Modal Header */}
        <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between flex-shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-amber-600 rounded-xl shadow-inner">
              <Factory size={22} className="text-white" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-bold">Conciliación de Movimientos Internos de Almacén</h2>
                <span className="text-[10px] font-mono bg-amber-500/30 text-amber-300 border border-amber-400/40 px-2 py-0.5 rounded-full font-semibold">
                  Taller & Fabricación
                </span>
              </div>
              <p className="text-xs text-slate-400">
                Audita salidas a fabricación y taller, previniendo duplicados con el Kardex y cuadrando salidas no registradas.
              </p>
            </div>
          </div>
          <button 
            onClick={onClose}
            disabled={isApplying || isParsing}
            className="p-1.5 hover:bg-slate-800 rounded-lg text-slate-400 hover:text-white transition-colors disabled:opacity-50"
          >
            <X size={20} />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto space-y-5 flex-1">
          
          {/* Zona de Carga / Drag & Drop */}
          <div
            onDragOver={(e) => { e.preventDefault(); setIsDragOver(true); }}
            onDragLeave={() => setIsDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragOver(false);
              const file = e.dataTransfer.files?.[0];
              if (file) handleProcessFile(file);
            }}
            className={`border-2 border-dashed rounded-2xl p-6 text-center transition-all ${
              isDragOver 
                ? 'border-amber-500 bg-amber-50/50 scale-[1.005]' 
                : 'border-slate-300 bg-slate-50/50 hover:border-amber-400 hover:bg-slate-50'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleProcessFile(file);
              }}
            />

            <div className="flex flex-col items-center justify-center gap-3">
              <div className="p-3 bg-amber-100 text-amber-800 rounded-full">
                <UploadCloud size={28} />
              </div>
              <div>
                <p className="text-sm font-bold text-slate-800">
                  Arrastra aquí el archivo de Movimientos Internos (.xlsx / .csv)
                </p>
                <p className="text-xs text-slate-500 mt-0.5">
                  Columnas esperadas: REFERENCIA, SERIE, DOCUMENTO, AGENTE, CLAVE, DESCRIPCION, CANTIDAD, FECHA, DESTINO
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={isParsing || isApplying}
                  className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-bold shadow-md shadow-amber-600/20 transition-all flex items-center gap-2 cursor-pointer"
                >
                  <FileSpreadsheet size={15} />
                  <span>Seleccionar Archivo</span>
                </button>

                <span className="text-xs text-slate-400 font-medium">o bien</span>

                <button
                  type="button"
                  onClick={handleLoadSample}
                  disabled={isParsing || isApplying}
                  className="px-3.5 py-2 bg-slate-100 hover:bg-amber-50 text-amber-800 border border-amber-300 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer"
                >
                  <Sparkles size={14} className="text-amber-600" />
                  <span>Cargar Ejemplo (Entrada a Fabricación)</span>
                </button>
              </div>

              {isParsing && (
                <div className="w-full max-w-md mx-auto space-y-2 mt-3 p-3.5 bg-white/95 rounded-xl border border-amber-300 shadow-sm animate-in fade-in duration-200">
                  <div className="flex items-center justify-between text-xs font-bold text-amber-950">
                    <span className="flex items-center gap-2">
                      <Loader2 size={15} className="animate-spin text-amber-600" />
                      {parseStatusText || 'Analizando movimientos internos...'}
                    </span>
                    <span className="font-mono text-amber-800">{parsePercent}%</span>
                  </div>
                  <div className="w-full bg-amber-100 h-2.5 rounded-full overflow-hidden">
                    <div 
                      className="bg-amber-600 h-full transition-all duration-300 rounded-full"
                      style={{ width: `${parsePercent}%` }}
                    />
                  </div>
                </div>
              )}

              {selectedFile && !isParsing && (
                <div className="mt-2 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 px-3 py-1.5 rounded-lg flex items-center gap-2">
                  <CheckCircle2 size={14} />
                  <span>Archivo en análisis: <strong>{selectedFile.name}</strong></span>
                </div>
              )}
            </div>
          </div>

          {/* Notificaciones */}
          {notification && (
            <div className={`p-3.5 rounded-xl text-xs flex items-center gap-2.5 border ${
              notification.type === 'success' 
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800' 
                : 'bg-amber-50 border-amber-200 text-amber-800'
            }`}>
              {notification.type === 'success' ? (
                <CheckCircle2 size={16} className="text-emerald-600 shrink-0" />
              ) : (
                <AlertCircle size={16} className="text-amber-600 shrink-0" />
              )}
              <span>{notification.message}</span>
            </div>
          )}

          {/* Tarjetas KPI de Conciliación - Estilo Carga Inteligente de Kardex */}
          {parseResult && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                {/* 1. Pendientes / Nuevos */}
                <div className="p-3 bg-blue-50 border border-blue-200/80 rounded-xl">
                  <span className="text-[10px] font-bold text-blue-700 uppercase tracking-wider flex items-center gap-1">
                    <Sparkles size={12} />
                    Pendientes / Nuevos
                  </span>
                  <p className="text-xl sm:text-2xl font-black text-blue-950 mt-0.5">
                    {parseResult.summary.unmatchedCount.toLocaleString()}
                  </p>
                  <p className="text-[10px] text-blue-600 mt-0.5">
                    De {parseResult.summary.totalRows.toLocaleString()} en archivo
                  </p>
                </div>

                {/* 2. Omitidos (Ya Existen) */}
                <div className="p-3 bg-slate-100 border border-slate-200 rounded-xl">
                  <span className="text-[10px] font-bold text-slate-600 uppercase tracking-wider flex items-center gap-1">
                    <ShieldCheck size={12} />
                    Omitidos (Ya Existen)
                  </span>
                  <p className="text-xl sm:text-2xl font-black text-slate-800 mt-0.5">
                    {parseResult.summary.matchedCount.toLocaleString()}
                  </p>
                  <p className="text-[10px] text-slate-500 mt-0.5">
                    Ya guardados en la BD
                  </p>
                </div>

                {/* 3. Nuevas Entradas */}
                <div className="p-3 bg-emerald-50 border border-emerald-200/80 rounded-xl">
                  <span className="text-[10px] font-bold text-emerald-700 uppercase tracking-wider flex items-center gap-1">
                    <TrendingUp size={12} />
                    Nuevas Entradas
                  </span>
                  <p className="text-xl sm:text-2xl font-black text-emerald-950 mt-0.5">
                    +{entriesPieces.toLocaleString()}
                  </p>
                  <p className="text-[10px] text-emerald-600 mt-0.5">
                    {parseResult.summary.entriesCount.toLocaleString()} reg. retornos almacén
                  </p>
                </div>

                {/* 4. Nuevas Salidas */}
                <div className="p-3 bg-rose-50 border border-rose-200/80 rounded-xl">
                  <span className="text-[10px] font-bold text-rose-700 uppercase tracking-wider flex items-center gap-1">
                    <TrendingDown size={12} />
                    Nuevas Salidas
                  </span>
                  <p className="text-xl sm:text-2xl font-black text-rose-950 mt-0.5">
                    -{exitsPieces.toLocaleString()}
                  </p>
                  <p className="text-[10px] text-rose-600 mt-0.5">
                    {parseResult.summary.exitsCount.toLocaleString()} reg. taller y mermas
                  </p>
                </div>

                {/* 5. Piezas a Registrar */}
                <div className="p-3 bg-indigo-50 border border-indigo-200/80 rounded-xl">
                  <span className="text-[10px] font-bold text-indigo-700 uppercase tracking-wider flex items-center gap-1">
                    <Boxes size={12} />
                    Piezas a Registrar
                  </span>
                  <p className="text-xl sm:text-2xl font-black text-indigo-950 mt-0.5">
                    {parseResult.summary.unmatchedPieces.toLocaleString()}
                  </p>
                  <p className="text-[10px] text-indigo-600 mt-0.5">
                    Piezas pendientes en Kardex
                  </p>
                </div>
              </div>

              {/* Filtros de la Tabla */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
                
                {/* Tabs de Estado de Conciliación */}
                <div className="flex items-center bg-slate-100 p-0.5 rounded-xl border border-slate-200 text-xs">
                  <button
                    onClick={() => setActiveTab('ALL')}
                    className={`px-3 py-1.5 rounded-lg font-bold transition-all ${
                      activeTab === 'ALL'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Todos ({parseResult.summary.totalRows})
                  </button>
                  <button
                    onClick={() => setActiveTab('UNMATCHED')}
                    className={`px-3 py-1.5 rounded-lg font-bold transition-all flex items-center gap-1.5 ${
                      activeTab === 'UNMATCHED'
                        ? 'bg-amber-500 text-white shadow-xs'
                        : 'text-amber-800 hover:text-amber-950'
                    }`}
                  >
                    <span>Faltantes por Cuadrar</span>
                    <span className={`px-1.5 py-0.2 rounded-full text-[10px] ${activeTab === 'UNMATCHED' ? 'bg-amber-600 text-white' : 'bg-amber-200 text-amber-900'}`}>
                      {parseResult.summary.unmatchedCount}
                    </span>
                  </button>
                  <button
                    onClick={() => setActiveTab('MATCHED')}
                    className={`px-3 py-1.5 rounded-lg font-bold transition-all flex items-center gap-1.5 ${
                      activeTab === 'MATCHED'
                        ? 'bg-emerald-600 text-white shadow-xs'
                        : 'text-emerald-800 hover:text-emerald-950'
                    }`}
                  >
                    <span>Ya en Kardex</span>
                    <span className={`px-1.5 py-0.2 rounded-full text-[10px] ${activeTab === 'MATCHED' ? 'bg-emerald-700 text-white' : 'bg-emerald-100 text-emerald-900'}`}>
                      {parseResult.summary.matchedCount}
                    </span>
                  </button>
                </div>

                {/* Buscador y Filtro de Documento */}
                <div className="flex items-center gap-2 flex-1 min-w-[240px] justify-end">
                  <div className="relative flex-1 max-w-xs">
                    <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      placeholder="Buscar SKU, descripción, referencia o agente..."
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      className="w-full pl-9 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-hidden focus:ring-2 focus:ring-amber-500 focus:bg-white"
                    />
                  </div>

                  {availableDocuments.length > 1 && (
                    <select
                      value={documentFilter}
                      onChange={(e) => setDocumentFilter(e.target.value)}
                      className="text-xs bg-slate-50 border border-slate-200 rounded-xl p-1.5 font-semibold text-slate-700 focus:outline-hidden"
                    >
                      <option value="ALL">Todos los Documentos</option>
                      {availableDocuments.map(doc => (
                        <option key={doc} value={doc}>{doc}</option>
                      ))}
                    </select>
                  )}
                </div>

              </div>

              {/* Tabla de Movimientos Internos */}
              <div className="border border-slate-200 rounded-2xl overflow-hidden shadow-2xs">
                <div className="max-h-72 overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-100 sticky top-0 z-10 text-[11px] text-slate-600 font-semibold border-b border-slate-200 backdrop-blur-xs">
                      <tr>
                        <th className="py-2.5 px-3">Referencia</th>
                        <th className="py-2.5 px-2">Serie</th>
                        <th className="py-2.5 px-3">Documento</th>
                        <th className="py-2.5 px-2">Agente</th>
                        <th className="py-2.5 px-3">Clave SKU</th>
                        <th className="py-2.5 px-3">Descripción</th>
                        <th className="py-2.5 px-2 text-right">Cantidad</th>
                        <th className="py-2.5 px-2 text-center">Tipo</th>
                        <th className="py-2.5 px-3 text-center">Fecha</th>
                        <th className="py-2.5 px-3">Destino</th>
                        <th className="py-2.5 px-3 text-center">Estado Conciliación</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-[11px]">
                      {displayedRecords.map(r => (
                        <tr key={r.id} className="hover:bg-slate-50/80 transition-colors">
                          <td className="py-2 px-3 font-mono font-bold text-slate-800">{r.referencia}</td>
                          <td className="py-2 px-2 font-bold text-amber-700">{r.serie}</td>
                          <td className="py-2 px-3 font-semibold text-slate-700 whitespace-nowrap">{r.documento}</td>
                          <td className="py-2 px-2 font-mono text-slate-600">{r.agente}</td>
                          <td className="py-2 px-3 font-mono font-bold text-slate-900">{r.articleId}</td>
                          <td className="py-2 px-3 text-slate-600 max-w-xs truncate" title={r.description}>
                            {r.description || '-'}
                          </td>
                          <td className="py-2 px-2 text-right font-black text-slate-900">
                            {r.cantidad}
                          </td>
                          <td className="py-2 px-2 text-center">
                            {r.movementDirection === 'SALIDA_ALMACEN' ? (
                              <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-rose-700 bg-rose-50 px-2 py-0.5 rounded-full">
                                <ArrowUpRight size={11} /> Salida
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full">
                                <ArrowDownLeft size={11} /> Entrada
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-3 text-center font-mono text-slate-600 text-[10px]">
                            {r.fecha}
                          </td>
                          <td className="py-2 px-3 text-slate-500 truncate max-w-[120px]">
                            {r.destino || '-'}
                          </td>
                          <td className="py-2 px-3 text-center whitespace-nowrap">
                            {r.reconciliationStatus === 'MATCHED_IN_KARDEX' ? (
                              <span 
                                className="inline-flex items-center gap-1 bg-emerald-100 text-emerald-800 border border-emerald-300 px-2 py-0.5 rounded-full text-[10px] font-bold"
                                title={r.reconciliationNotes}
                              >
                                <ShieldCheck size={12} />
                                <span>Ya en Kardex (No duplicar)</span>
                              </span>
                            ) : (
                              <span 
                                className="inline-flex items-center gap-1 bg-amber-100 text-amber-800 border border-amber-300 px-2 py-0.5 rounded-full text-[10px] font-bold"
                                title={r.reconciliationNotes}
                              >
                                <AlertCircle size={12} />
                                <span>Faltante por Cuadrar</span>
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}

          {/* Barra de Progreso de Guardado / Importación - Estilo Carga Inteligente de Kardex */}
          {isApplying && (
            <div className="space-y-2 p-4 bg-amber-50 border border-amber-200 rounded-xl animate-in fade-in duration-200">
              <div className="flex justify-between text-xs font-bold text-amber-950">
                <span className="flex items-center gap-2">
                  <Loader2 size={16} className="animate-spin text-amber-600" />
                  {importProgress.stepDesc}
                </span>
                <span className="font-mono text-amber-900">{importProgress.percent}%</span>
              </div>
              <div className="w-full bg-amber-200 h-2.5 rounded-full overflow-hidden">
                <div 
                  className="bg-amber-600 h-full transition-all duration-200 rounded-full"
                  style={{ width: `${importProgress.percent}%` }}
                />
              </div>
            </div>
          )}

          {/* Mensaje de Éxito / Resumen Completado */}
          {completedSummary && (
            <div className="p-4 rounded-xl bg-emerald-50 text-emerald-900 border border-emerald-200 flex items-start gap-3 text-xs animate-in fade-in duration-200">
              <CheckCircle2 size={18} className="text-emerald-600 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-bold text-sm">✔ Conciliación Finalizada con Éxito</p>
                <div className="text-[11px] text-emerald-700 space-y-0.5 font-mono">
                  <p>• {completedSummary.importedCount.toLocaleString()} movimientos transaccionales nuevos guardados en el Kardex.</p>
                  <p>• {completedSummary.skippedCount.toLocaleString()} movimientos ya existentes omitidos para proteger la integridad del inventario.</p>
                  <p>• Existencias teóricas cuadradas con las salidas de taller y fabricación.</p>
                </div>
              </div>
            </div>
          )}

        </div>

        {/* Modal Footer */}
        <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 flex-shrink-0">
          <div className="text-xs text-slate-500">
            {parseResult ? (
              <span>
                <strong>{parseResult.summary.unmatchedCount.toLocaleString()}</strong> movimientos faltantes listos para cuadrar • <strong>{parseResult.summary.matchedCount.toLocaleString()}</strong> duplicados prevenidos.
              </span>
            ) : (
              <span>Carga el archivo o selecciona un ejemplo para iniciar la conciliación.</span>
            )}
          </div>

          <div className="flex items-center gap-2.5">
            {parseResult && (
              <button
                type="button"
                onClick={handleExportExcel}
                className="px-3.5 py-2 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer"
              >
                <Download size={14} />
                <span>Exportar (.xlsx)</span>
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              disabled={isApplying}
              className="px-4 py-2 border border-slate-300 text-slate-700 hover:bg-slate-100 rounded-xl text-xs font-semibold transition-colors cursor-pointer"
            >
              Cerrar
            </button>

            {parseResult && parseResult.summary.unmatchedCount > 0 && (
              <button
                type="button"
                onClick={handleApplyUnmatched}
                disabled={isApplying}
                className="px-5 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-bold shadow-md shadow-amber-600/25 transition-all flex items-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {isApplying ? (
                  <>
                    <Loader2 size={15} className="animate-spin" />
                    <span>Importando {importProgress.percent}%...</span>
                  </>
                ) : (
                  <>
                    <span>Incorporar {parseResult.summary.unmatchedCount.toLocaleString()} Faltantes al Kardex</span>
                    <ArrowRight size={15} />
                  </>
                )}
              </button>
            )}
          </div>
        </div>

      </div>
    </div>
  );
};
