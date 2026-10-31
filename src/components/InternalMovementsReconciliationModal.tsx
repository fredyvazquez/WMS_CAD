import React, { useState, useRef, useEffect, useMemo } from 'react';
import { 
  X, 
  UploadCloud, 
  FileSpreadsheet, 
  Sparkles, 
  CheckCircle2, 
  AlertCircle, 
  Wrench, 
  Factory, 
  ArrowUpRight, 
  ArrowDownLeft, 
  Search, 
  ShieldCheck, 
  Download, 
  ArrowRight,
  Boxes,
  Loader2
} from 'lucide-react';
import * as XLSX from 'xlsx';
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
  const [isApplying, setIsApplying] = useState(false);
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
    }
  }, [isOpen]);

  // Procesar archivo de movimientos internos
  const handleProcessFile = async (file: File) => {
    setSelectedFile(file);
    setIsParsing(true);
    setNotification(null);

    try {
      // 1. Obtener historial de transacciones de Kardex para cruzar
      let kardexTxs: any[] = [];
      try {
        kardexTxs = await fetchCloudTransactions();
      } catch (err) {
        console.warn('No se pudo obtener transacciones directas, probando timeline:', err);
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

      const result = await parseInternalMovementsFile(file, {
        kardexTransactions: kardexTxs
      });

      setParseResult(result);
      if (result.summary.matchedCount > 0) {
        setNotification({
          message: `Deduplicación activa: Se detectaron ${result.summary.matchedCount} movimientos ya registrados en Kardex que no se duplicarán.`,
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

  // Aplicar movimientos no registrados para cuadrar existencias en Kardex
  const handleApplyUnmatched = async () => {
    if (!parseResult) return;
    const unmatched = parseResult.records.filter(r => r.reconciliationStatus === 'UNMATCHED_NEW');
    if (unmatched.length === 0) {
      alert('No hay movimientos faltantes por incorporar.');
      return;
    }

    if (!confirm(
      `¿Deseas incorporar ${unmatched.length} movimientos internos al Kardex?\n\n` +
      `• Solo se registrarán los movimientos faltantes.\n` +
      `• Los ${parseResult.summary.matchedCount} movimientos ya registrados en Kardex serán omitidos para evitar duplicaciones.`
    )) {
      return;
    }

    setIsApplying(true);
    try {
      const branchId = userBranchScope || 'b-1'; // Predeterminada Celaya o activa

      // Formatear transacciones para base de datos y memoria
      const txsToInsert = unmatched.map(r => {
        const isExit = r.movementDirection === 'SALIDA_ALMACEN';
        const delta = isExit ? -r.cantidad : r.cantidad;
        const txType = isExit ? 'OUTPUT' : 'INPUT';

        return {
          id: `INT-${r.referencia}-${r.serie}-${r.articleId}-${Date.now()}`,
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

      // Sincronizar en lote a PostgreSQL / Supabase
      await syncBatchTransactions(txsToInsert);

      alert(
        `✔ Conciliación exitosa:\n` +
        `• ${unmatched.length} movimientos internos incorporados al Kardex.\n` +
        `• ${parseResult.summary.matchedCount} movimientos respetados sin duplicar.\n` +
        `• Existencias teóricas cuadradas con las salidas de taller y fabricación.`
      );

      if (onReconciliationComplete) {
        onReconciliationComplete(unmatched.length);
      }
      onClose();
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

              {selectedFile && (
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

          {/* Tarjetas KPI de Conciliación */}
          {parseResult && (
            <>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5">
                  <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                    <Boxes size={12} className="text-slate-600" /> Total Movimientos
                  </span>
                  <div className="text-xl font-black text-slate-900 mt-1">
                    {parseResult.summary.totalRows} <span className="text-xs font-semibold text-slate-500">reg.</span>
                  </div>
                  <span className="text-[11px] text-slate-500">
                    {parseResult.summary.totalPieces.toLocaleString()} piezas en archivo
                  </span>
                </div>

                <div className="bg-emerald-50/80 border border-emerald-200 rounded-xl p-3.5">
                  <span className="text-[10px] font-bold text-emerald-700 uppercase tracking-wider flex items-center gap-1">
                    <ShieldCheck size={12} className="text-emerald-600" /> Ya en Kardex (Evitar Duplicar)
                  </span>
                  <div className="text-xl font-black text-emerald-900 mt-1">
                    {parseResult.summary.matchedCount} <span className="text-xs font-semibold text-emerald-700">reg.</span>
                  </div>
                  <span className="text-[11px] text-emerald-700 font-medium">
                    {parseResult.summary.matchedPieces.toLocaleString()} piezas ya registradas
                  </span>
                </div>

                <div className="bg-amber-50/80 border border-amber-200 rounded-xl p-3.5">
                  <span className="text-[10px] font-bold text-amber-800 uppercase tracking-wider flex items-center gap-1">
                    <AlertCircle size={12} className="text-amber-600" /> Faltantes en Kardex (Por Cuadrar)
                  </span>
                  <div className="text-xl font-black text-amber-950 mt-1">
                    {parseResult.summary.unmatchedCount} <span className="text-xs font-semibold text-amber-800">reg.</span>
                  </div>
                  <span className="text-[11px] text-amber-800 font-medium">
                    {parseResult.summary.unmatchedPieces.toLocaleString()} piezas pendientes
                  </span>
                </div>

                <div className="bg-blue-50/80 border border-blue-200 rounded-xl p-3.5">
                  <span className="text-[10px] font-bold text-blue-700 uppercase tracking-wider flex items-center gap-1">
                    <Wrench size={12} className="text-blue-600" /> Dirección Almacén
                  </span>
                  <div className="text-xl font-black text-blue-950 mt-1">
                    {parseResult.summary.exitsCount} <span className="text-xs font-semibold text-blue-700">Salidas</span>
                  </div>
                  <span className="text-[11px] text-blue-700">
                    {parseResult.summary.entriesCount} Entradas / Retornos
                  </span>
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

        </div>

        {/* Modal Footer */}
        <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 flex-shrink-0">
          <div className="text-xs text-slate-500">
            {parseResult ? (
              <span>
                <strong>{parseResult.summary.unmatchedCount}</strong> movimientos faltantes listos para cuadrar • <strong>{parseResult.summary.matchedCount}</strong> duplicados prevenidos.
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
                    <span>Incorporando al Kardex...</span>
                  </>
                ) : (
                  <>
                    <span>Incorporar {parseResult.summary.unmatchedCount} Faltantes al Kardex</span>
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
