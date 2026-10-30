import React, { useState, useRef, useEffect } from 'react';
import { 
  X, 
  UploadCloud, 
  FileSpreadsheet, 
  Sparkles, 
  CheckCircle2, 
  AlertCircle, 
  Clock, 
  Boxes, 
  ArrowRight,
  Filter,
  Calendar
} from 'lucide-react';
import { useAnalyzerStore } from '../store/useAnalyzerStore';
import { 
  parseRequisitionsFile, 
  generateSampleRequisitions, 
  type RequisitionParseResult 
} from '../utils/requisitionsParser';
import { getCachedKardexTimeline } from '../utils/analyzerDb';
import type { RequisitionRecord } from '../types';

interface RequisitionsUploaderModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: (count: number) => void;
}

export const RequisitionsUploaderModal: React.FC<RequisitionsUploaderModalProps> = ({
  isOpen,
  onClose,
  onSuccess
}) => {
  const { providers, addRequisitions, setRequisitions, requisitions } = useAnalyzerStore();

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isParsing, setIsParsing] = useState(false);
  const [parseResult, setParseResult] = useState<RequisitionParseResult | null>(null);
  const [previewRecords, setPreviewRecords] = useState<RequisitionRecord[]>([]);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Opciones de configuración
  const [targetSerie, setTargetSerie] = useState<string>('C'); // Predeterminada Celaya 'C'
  const [defaultDate, setDefaultDate] = useState<string>(
    new Date().toISOString().split('T')[0]
  );
  const [crossWithKardex, setCrossWithKardex] = useState<boolean>(true);
  const [autoInterpolateFolios, setAutoInterpolateFolios] = useState<boolean>(true);
  const [importMode, setImportMode] = useState<'replace' | 'append'>('append');
  const [isDragOver, setIsDragOver] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  // Reset al abrir
  useEffect(() => {
    if (isOpen) {
      setSelectedFile(null);
      setParseResult(null);
      setPreviewRecords([]);
      setErrorMessage(null);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  // Manejar archivo seleccionado
  const handleFileChange = async (file: File) => {
    setSelectedFile(file);
    setIsParsing(true);
    setErrorMessage(null);

    try {
      let kardexTimeline: Record<string, any[]> | undefined;
      if (crossWithKardex) {
        // Intentar obtener timeline de Kardex cacheado o desde el archivo estático
        try {
          const cached = await getCachedKardexTimeline();
          if (cached) {
            kardexTimeline = cached;
          } else {
            const res = await fetch('/kardex_timeline.json');
            if (res.ok) {
              kardexTimeline = await res.json();
            }
          }
        } catch (e) {
          console.warn('No se pudo cargar kardex_timeline para cruce automático:', e);
        }
      }

      const result = await parseRequisitionsFile(file, {
        defaultDate,
        targetSerie,
        kardexTimeline,
        providersCatalog: providers,
        autoInterpolateFolioDates: autoInterpolateFolios
      });

      setParseResult(result);
      setPreviewRecords(result.records);
    } catch (err: any) {
      console.error('Error parseando requisiciones:', err);
      setErrorMessage(err.message || 'Error al procesar el archivo Excel.');
      setParseResult(null);
      setPreviewRecords([]);
    } finally {
      setIsParsing(false);
    }
  };

  // Cargar conjunto de datos de ejemplo (1 clic)
  const handleLoadSample = () => {
    setIsParsing(true);
    setErrorMessage(null);
    try {
      const samples = generateSampleRequisitions();
      const filtered = targetSerie === 'ALL' ? samples : samples.filter(s => s.serie === targetSerie);
      setPreviewRecords(filtered);
      setParseResult({
        records: filtered,
        totalRows: samples.length,
        filteredBySerieRows: samples.length - filtered.length,
        unrecognizedRows: 0,
        detectedHeaders: ['CXPD', 'CXPID', 'FOLIO', 'SERIE', 'CLAVE', 'DESCRIPCION', 'VENDIDA', 'PROPUESTA', 'AUTORIZADA', 'EXISTENCIA', 'BACKORDER', 'COSTO UNITARIO', 'SUBTOTAL', 'IVA', 'TOTAL'],
        seriesFound: ['C']
      });
      setSelectedFile(new File(['sample'], 'requisiciones_ejemplo_celaya.xlsx'));
    } finally {
      setIsParsing(false);
    }
  };

  // Confirmar e importar al store
  const handleConfirmImport = () => {
    if (!parseResult || parseResult.records.length === 0) return;

    if (importMode === 'replace') {
      setRequisitions(parseResult.records);
    } else {
      addRequisitions(parseResult.records);
    }

    if (onSuccess) {
      onSuccess(parseResult.records.length);
    }
    onClose();
  };

  // Estadísticas rápidas del preview
  const previewStats = previewRecords.reduce(
    (acc, r) => {
      acc.authorized += r.authorizedQty;
      acc.received += (r.receivedQty || 0);
      acc.backorder += r.backorderQty;
      acc.subtotal += r.subtotal;
      if (r.leadTimeDays !== undefined) {
        acc.leadTimes.push(r.leadTimeDays);
      }
      return acc;
    },
    { authorized: 0, received: 0, backorder: 0, subtotal: 0, leadTimes: [] as number[] }
  );

  const avgLeadTime = previewStats.leadTimes.length > 0
    ? Math.round(previewStats.leadTimes.reduce((a, b) => a + b, 0) / previewStats.leadTimes.length)
    : 0;

  const fillRate = previewStats.authorized > 0
    ? Math.round((previewStats.received / previewStats.authorized) * 100)
    : 100;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
      <div className="bg-white w-full max-w-4xl rounded-2xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[92vh] animate-in fade-in zoom-in duration-150">
        
        {/* Modal Header */}
        <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between flex-shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-indigo-600 rounded-xl shadow-inner">
              <FileSpreadsheet size={22} className="text-white" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-bold">Carga de Requisiciones de Compra a Proveedores</h2>
                <span className="text-[10px] font-mono bg-indigo-500/30 text-indigo-300 border border-indigo-400/40 px-2 py-0.5 rounded-full font-semibold">
                  Lead Time & Backorder
                </span>
              </div>
              <p className="text-xs text-slate-400">
                Cruza lo solicitado contra entradas en Kardex, calcula tiempos de entrega y calibra pedidos mínimos (MOV / MOQ).
              </p>
            </div>
          </div>
          <button 
            onClick={onClose}
            className="p-1.5 hover:bg-slate-800 rounded-lg text-slate-400 hover:text-white transition-colors"
          >
            <X size={20} />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto space-y-5 flex-1">
          
          {/* Parámetros de Ingestión */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 grid grid-cols-1 md:grid-cols-3 gap-4">
            
            {/* Filtro de Serie */}
            <div>
              <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5 mb-1.5">
                <Filter size={13} className="text-indigo-600" />
                <span>Serie / Sucursal:</span>
              </label>
              <select
                value={targetSerie}
                onChange={(e) => setTargetSerie(e.target.value)}
                className="w-full text-xs bg-white border border-slate-300 rounded-lg p-2 font-medium focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
              >
                <option value="C">C - Celaya (Predeterminada)</option>
                <option value="L">L - León</option>
                <option value="Q">Q - Querétaro</option>
                <option value="S">S - Refacciones</option>
                <option value="ALL">Todas las Series</option>
              </select>
              <p className="text-[10px] text-slate-500 mt-1">Por defecto filtra solo Serie C (Celaya).</p>
            </div>

            {/* Fecha por defecto */}
            <div>
              <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5 mb-1.5">
                <Calendar size={13} className="text-indigo-600" />
                <span>Fecha emisión si no hay columna:</span>
              </label>
              <input
                type="date"
                value={defaultDate}
                onChange={(e) => setDefaultDate(e.target.value)}
                className="w-full text-xs bg-white border border-slate-300 rounded-lg p-2 font-medium focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
              />
              <p className="text-[10px] text-slate-500 mt-1">Usada para calcular días transcurridos hasta el Kardex.</p>
            </div>

            {/* Opciones de Cruce y Modo */}
            <div className="space-y-2">
              <label className="text-xs font-bold text-slate-700 block mb-1">
                Opciones avanzadas:
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={crossWithKardex}
                  onChange={(e) => setCrossWithKardex(e.target.checked)}
                  className="rounded-sm border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span className="font-medium">Cruzar automáticamente con Kardex</span>
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer" title="Calcula fechas realistas de cada orden a partir del Folio si el archivo no trae fecha por renglón">
                <input
                  type="checkbox"
                  checked={autoInterpolateFolios}
                  onChange={(e) => setAutoInterpolateFolios(e.target.checked)}
                  className="rounded-sm border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span className="font-medium">Calibrar fechas por Folios ERP (Serie C)</span>
              </label>
              <div className="flex items-center gap-3 text-xs text-slate-600 pt-0.5">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    name="importMode"
                    value="append"
                    checked={importMode === 'append'}
                    onChange={() => setImportMode('append')}
                    className="text-indigo-600 focus:ring-indigo-500"
                  />
                  <span>Agregar al actual</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    name="importMode"
                    value="replace"
                    checked={importMode === 'replace'}
                    onChange={() => setImportMode('replace')}
                    className="text-indigo-600 focus:ring-indigo-500"
                  />
                  <span>Reemplazar todo</span>
                </label>
              </div>
            </div>

          </div>

          {/* Zona de Drop o Carga de Archivo */}
          <div
            onDragOver={(e) => { e.preventDefault(); setIsDragOver(true); }}
            onDragLeave={() => setIsDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragOver(false);
              const file = e.dataTransfer.files?.[0];
              if (file) handleFileChange(file);
            }}
            className={`border-2 border-dashed rounded-2xl p-6 text-center transition-all ${
              isDragOver 
                ? 'border-indigo-500 bg-indigo-50/50 scale-[1.005]' 
                : 'border-slate-300 bg-slate-50/50 hover:border-indigo-400 hover:bg-slate-50'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleFileChange(file);
              }}
            />

            <div className="flex flex-col items-center justify-center gap-3">
              <div className="p-3 bg-indigo-100 text-indigo-700 rounded-full">
                <UploadCloud size={30} />
              </div>
              <div>
                <p className="text-sm font-bold text-slate-800">
                  Arrastra aquí el archivo Excel del ERP o selecciónalo
                </p>
                <p className="text-xs text-slate-500 mt-0.5">
                  Columnas esperadas: CXPD, CXPID, FOLIO, SERIE, CLAVE, DESCRIPCION, PROPUESTA, AUTORIZADA, BACKORDER, COSTO UNITARIO, SUBTOTAL, TOTAL
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={isParsing}
                  className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold shadow-md shadow-indigo-600/20 transition-all flex items-center gap-2"
                >
                  <FileSpreadsheet size={15} />
                  <span>Explorar archivo (.xlsx / .csv)</span>
                </button>

                <span className="text-xs text-slate-400 font-medium">o bien</span>

                <button
                  type="button"
                  onClick={handleLoadSample}
                  disabled={isParsing}
                  className="px-3.5 py-2 bg-slate-100 hover:bg-indigo-50 text-indigo-700 border border-indigo-200 rounded-xl text-xs font-semibold transition-all flex items-center gap-1.5"
                >
                  <Sparkles size={14} className="text-indigo-600" />
                  <span>Cargar Ejemplo Serie C (Celaya)</span>
                </button>
              </div>

              {selectedFile && (
                <div className="mt-2 text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-1.5 rounded-lg flex items-center gap-2">
                  <CheckCircle2 size={14} />
                  <span>Archivo seleccionado: <strong>{selectedFile.name}</strong></span>
                </div>
              )}
            </div>
          </div>

          {/* Mensajes de Alerta o Error */}
          {errorMessage && (
            <div className="p-3.5 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl text-xs flex items-center gap-2.5">
              <AlertCircle size={16} className="text-rose-600 shrink-0" />
              <span>{errorMessage}</span>
            </div>
          )}

          {parseResult?.warningMessage && (
            <div className="p-3 bg-amber-50 border border-amber-200 text-amber-800 rounded-xl text-xs flex items-center gap-2">
              <AlertCircle size={15} className="text-amber-600 shrink-0" />
              <span>{parseResult.warningMessage}</span>
            </div>
          )}

          {/* Vista previa y Estadísticas si hay registros */}
          {previewRecords.length > 0 && (
            <div className="space-y-4">
              
              {/* Tarjetas KPI del Lote */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="bg-indigo-50/70 border border-indigo-100 rounded-xl p-3">
                  <span className="text-[10px] font-bold uppercase text-indigo-600 tracking-wider flex items-center gap-1">
                    <Boxes size={12} /> Requisitos
                  </span>
                  <div className="text-lg font-black text-indigo-950 mt-1">
                    {previewRecords.length.toLocaleString()} <span className="text-xs font-medium text-indigo-600">renglones</span>
                  </div>
                  <span className="text-[10px] text-slate-500">
                    {previewStats.authorized.toLocaleString()} pzas autorizadas
                  </span>
                </div>

                <div className="bg-emerald-50/70 border border-emerald-100 rounded-xl p-3">
                  <span className="text-[10px] font-bold uppercase text-emerald-600 tracking-wider flex items-center gap-1">
                    <CheckCircle2 size={12} /> Fill Rate
                  </span>
                  <div className="text-lg font-black text-emerald-950 mt-1">
                    {fillRate}%
                  </div>
                  <span className="text-[10px] text-slate-500">
                    {previewStats.received.toLocaleString()} pzas surtidas
                  </span>
                </div>

                <div className="bg-rose-50/70 border border-rose-100 rounded-xl p-3">
                  <span className="text-[10px] font-bold uppercase text-rose-600 tracking-wider flex items-center gap-1">
                    <AlertCircle size={12} /> Backorders
                  </span>
                  <div className="text-lg font-black text-rose-950 mt-1">
                    {previewStats.backorder.toLocaleString()} <span className="text-xs font-medium text-rose-600">pzas</span>
                  </div>
                  <span className="text-[10px] text-slate-500">
                    Pendientes de entrega
                  </span>
                </div>

                <div className="bg-blue-50/70 border border-blue-100 rounded-xl p-3">
                  <span className="text-[10px] font-bold uppercase text-blue-600 tracking-wider flex items-center gap-1">
                    <Clock size={12} /> Lead Time Real
                  </span>
                  <div className="text-lg font-black text-blue-950 mt-1">
                    {avgLeadTime > 0 ? `${avgLeadTime} días` : 'Calculando...'}
                  </div>
                  <span className="text-[10px] text-slate-500">
                    ${previewStats.subtotal.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} MXN
                  </span>
                </div>
              </div>

              {/* Tabla de Primeros Renglones */}
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="bg-slate-100 px-3.5 py-2 text-xs font-bold text-slate-700 flex items-center justify-between">
                  <span>Muestra de registros detectados ({Math.min(5, previewRecords.length)} de {previewRecords.length})</span>
                  <span className="text-[10px] text-slate-500 font-normal">Serie: {targetSerie}</span>
                </div>
                <div className="overflow-x-auto max-h-48">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-[11px] text-slate-600 font-semibold border-b border-slate-200">
                      <tr>
                        <th className="py-2 px-3">Folio</th>
                        <th className="py-2 px-2">Serie</th>
                        <th className="py-2 px-3">Clave SKU</th>
                        <th className="py-2 px-3">Descripción</th>
                        <th className="py-2 px-2 text-right">Autorizada</th>
                        <th className="py-2 px-2 text-right">Backorder</th>
                        <th className="py-2 px-2 text-right">Surtido</th>
                        <th className="py-2 px-3 text-right">Subtotal</th>
                        <th className="py-2 px-3 text-center">Lead Time</th>
                        <th className="py-2 px-3 text-center">Estado</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-[11px]">
                      {previewRecords.slice(0, 5).map((r) => (
                        <tr key={r.id} className="hover:bg-slate-50/80">
                          <td className="py-1.5 px-3 font-mono font-bold text-slate-700">{r.folio}</td>
                          <td className="py-1.5 px-2 font-bold text-indigo-700">{r.serie}</td>
                          <td className="py-1.5 px-3 font-mono text-slate-900">{r.articleId}</td>
                          <td className="py-1.5 px-3 text-slate-600 max-w-xs truncate" title={r.description}>
                            {r.description || '-'}
                          </td>
                          <td className="py-1.5 px-2 text-right font-semibold text-slate-800">{r.authorizedQty}</td>
                          <td className={`py-1.5 px-2 text-right font-semibold ${r.backorderQty > 0 ? 'text-rose-600' : 'text-slate-400'}`}>
                            {r.backorderQty}
                          </td>
                          <td className="py-1.5 px-2 text-right font-semibold text-emerald-700">{r.receivedQty || 0}</td>
                          <td className="py-1.5 px-3 text-right font-mono text-slate-800">
                            ${r.subtotal.toLocaleString('es-MX', { minimumFractionDigits: 2 })}
                          </td>
                          <td className="py-1.5 px-3 text-center font-semibold">
                            {r.leadTimeDays !== undefined ? (
                              <span className="text-blue-700 bg-blue-50 px-2 py-0.5 rounded-full text-[10px]">
                                {r.leadTimeDays} d
                              </span>
                            ) : (
                              <span className="text-slate-400 text-[10px]">Pendiente</span>
                            )}
                          </td>
                          <td className="py-1.5 px-3 text-center">
                            {r.deliveryStatus === 'DELIVERED' && (
                              <span className="bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full text-[10px] font-bold">
                                100% Surtido
                              </span>
                            )}
                            {r.deliveryStatus === 'PARTIAL' && (
                              <span className="bg-amber-100 text-amber-800 px-2 py-0.5 rounded-full text-[10px] font-bold">
                                Parcial
                              </span>
                            )}
                            {r.deliveryStatus === 'BACKORDER_PENDING' && (
                              <span className="bg-rose-100 text-rose-800 px-2 py-0.5 rounded-full text-[10px] font-bold">
                                Backorder
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

            </div>
          )}

        </div>

        {/* Modal Footer */}
        <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between flex-shrink-0">
          <div className="text-xs text-slate-500">
            {requisitions.length > 0 && (
              <span>Historial actual en memoria: <strong>{requisitions.length}</strong> requisiciones.</span>
            )}
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 border border-slate-300 text-slate-700 hover:bg-slate-100 rounded-xl text-xs font-semibold transition-colors"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={handleConfirmImport}
              disabled={previewRecords.length === 0 || isParsing}
              className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold shadow-md shadow-indigo-600/25 transition-all flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <span>Importar {previewRecords.length} Requisiciones</span>
              <ArrowRight size={15} />
            </button>
          </div>
        </div>

      </div>
    </div>
  );
};
