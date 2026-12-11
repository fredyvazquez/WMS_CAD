import React, { useState } from 'react';
import type { ColumnMapping, ExcelInspectionResult } from '../utils/excelParser';
import { parseExcelWithCustomMapping, formatExcelDate } from '../utils/excelParser';
import type { Article } from '../types';
import { 
  FileSpreadsheet, X, AlertTriangle, 
  ArrowRight, Plus, Trash2, Loader2, Sparkles, Table, ShieldCheck
} from 'lucide-react';
import { useModalClose } from '../hooks/useModalClose';

interface ExcelMappingModalProps {
  file: File;
  inspection: ExcelInspectionResult;
  onConfirm: (articles: Article[]) => void;
  onCancel: () => void;
}

export const ExcelMappingModal: React.FC<ExcelMappingModalProps> = ({
  file,
  inspection,
  onConfirm,
  onCancel
}) => {
  const { backdropProps, contentProps } = useModalClose({
    id: 'excel-mapping-modal',
    isOpen: true,
    onClose: onCancel,
  });

  const [mapping, setMapping] = useState<ColumnMapping>(inspection.detectedMapping);
  const [flagNegativeAudits, setFlagNegativeAudits] = useState(true);
  const [isProcessing, setIsProcessing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // New branch mapping state
  const [newBranchName, setNewBranchName] = useState('');
  const [newBranchColIndex, setNewBranchColIndex] = useState<number>(0);

  const handleAddBranchMapping = () => {
    if (!newBranchName.trim()) return;
    setMapping(prev => ({
      ...prev,
      branchCols: [...prev.branchCols, { branchName: newBranchName.trim().toUpperCase(), colIndex: Number(newBranchColIndex) }]
    }));
    setNewBranchName('');
  };

  const handleRemoveBranchMapping = (index: number) => {
    setMapping(prev => ({
      ...prev,
      branchCols: prev.branchCols.filter((_, i) => i !== index)
    }));
  };

  const handleStartImport = async () => {
    setIsProcessing(true);
    setErrorMessage(null);
    try {
      const articles = await parseExcelWithCustomMapping(
        file,
        mapping,
        inspection.isPipe,
        inspection.headerRowIndex,
        inspection.sheetName,
        flagNegativeAudits
      );
      onConfirm(articles);
    } catch (err: any) {
      console.error(err);
      setErrorMessage(err?.message || 'Error al procesar el archivo Excel.');
      setIsProcessing(false);
    }
  };

  return (
    <div 
      className="fixed inset-0 z-[100] bg-slate-900/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto"
      {...backdropProps}
    >
      <div 
        className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden animate-scale-up"
        {...contentProps}
      >
        {/* Modal Header */}
        <div className="p-5 bg-slate-900 text-white flex items-center justify-between border-b border-slate-800">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-blue-600/30 text-blue-400 rounded-xl">
              <FileSpreadsheet size={24} />
            </div>
            <div>
              <h2 className="text-lg font-black tracking-tight flex items-center gap-2">
                Carga de Existencias Teóricas (Respaldo Kardex)
                <span className="text-xs bg-blue-500/20 text-blue-300 px-2 py-0.5 rounded-full border border-blue-500/30 font-medium">
                  {inspection.sheetName}
                </span>
              </h2>
              <p className="text-xs text-slate-400">
                {file.name} • ~{inspection.totalRows.toLocaleString()} registros detectados
              </p>
            </div>
          </div>
          <button 
            onClick={onCancel}
            disabled={isProcessing}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
          >
            <X size={20} />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto space-y-6 flex-1 text-slate-800">
          {/* Banner de Garantía y Protección de Inventario Físico */}
          <div className="p-4 bg-gradient-to-r from-blue-50 via-indigo-50 to-blue-50 border border-blue-200 rounded-2xl flex items-start gap-3.5 shadow-xs">
            <div className="p-2.5 bg-blue-600 text-white rounded-xl shadow-xs shrink-0 mt-0.5">
              <ShieldCheck size={20} />
            </div>
            <div className="space-y-1">
              <h4 className="text-xs font-black uppercase tracking-wider text-blue-950 flex items-center gap-1.5">
                Garantía de Protección de Inventario Físico en Racks
              </h4>
              <p className="text-xs text-blue-900 leading-relaxed">
                Este archivo actualizará únicamente las <b>existencias teóricas del sistema / ERP</b> (que sirven de base contable para el Kardex). 
                <b> Los inventarios y piezas que ya acomodaste en los Racks son existencias físicas reales y no sufrirán ninguna modificación ni borrado.</b>
              </p>
              <div className="flex flex-wrap items-center gap-3 pt-1 text-[11px] text-blue-800 font-semibold">
                <span className="flex items-center gap-1">✔ Celdas y Racks 100% blindados</span>
                <span className="flex items-center gap-1">✔ Fusión inteligente no destructiva</span>
                <span className="flex items-center gap-1">✔ Movimientos posteriores gobernados por Kardex</span>
              </div>
            </div>
          </div>

          {errorMessage && (
            <div className="p-3.5 bg-red-50 border border-red-200 text-red-700 text-xs rounded-xl flex items-center gap-2 font-medium">
              <AlertTriangle size={16} className="shrink-0" />
              <span>{errorMessage}</span>
            </div>
          )}

          {/* Sample Preview Table */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                <Table size={14} className="text-blue-600" />
                Vista Previa de Filas (Primeros 5 registros)
              </label>
              <span className="text-[11px] text-slate-400 font-mono">
                {inspection.isPipe ? 'Formato pipe delimitado (|)' : 'Columnas separadas'}
              </span>
            </div>

            <div className="border border-slate-200 rounded-xl overflow-x-auto shadow-inner bg-slate-50 max-h-40">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-100 border-b border-slate-200 font-bold text-slate-600">
                    <th className="p-2 border-r border-slate-200 text-center w-10">#</th>
                    {inspection.headers.map((h, i) => (
                      <th key={i} className="p-2 border-r border-slate-200 font-mono whitespace-nowrap">
                        <span className="text-[10px] text-blue-600 block">Col {i}</span>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 font-mono text-[11px] bg-white">
                  {inspection.sampleRows.map((row, rIdx) => (
                    <tr key={rIdx} className="hover:bg-slate-50">
                      <td className="p-2 border-r border-slate-200 text-center font-bold text-slate-400">{rIdx + 1}</td>
                      {inspection.headers.map((h, cIdx) => {
                        const cell = row[cIdx];
                        const isDateCol = cIdx === mapping.lastRevisionCol || h.includes('FECHA') || h.includes('REVISION');
                        const displayVal = isDateCol && cell ? formatExcelDate(cell) : cell;
                        return (
                          <td key={cIdx} className="p-2 border-r border-slate-200 whitespace-nowrap max-w-xs truncate">
                            {displayVal !== undefined && displayVal !== null && displayVal !== '' ? (
                              displayVal
                            ) : (
                              <span className="text-slate-300 italic">vacío</span>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Core Fields Mapping Grid */}
          <div className="space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
              <Sparkles size={14} className="text-amber-500" />
              Campos Principales del Catálogo
            </h3>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 bg-slate-50 p-4 rounded-xl border border-slate-200">
              {/* Clave / SKU */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Clave Única / SKU <span className="text-red-500">*</span>
                </label>
                <select
                  className="w-full p-2.5 bg-white border border-slate-300 rounded-lg text-xs font-medium focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  value={mapping.claveCol}
                  onChange={e => setMapping({ ...mapping, claveCol: Number(e.target.value) })}
                >
                  {inspection.headers.map((h, idx) => (
                    <option key={idx} value={idx}>
                      Col {idx}: {h}
                    </option>
                  ))}
                </select>
              </div>

              {/* Descripción */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Descripción del Producto (Opcional)
                </label>
                <select
                  className="w-full p-2.5 bg-white border border-slate-300 rounded-lg text-xs font-medium focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  value={mapping.descriptionCol !== undefined ? mapping.descriptionCol : -1}
                  onChange={e => {
                    const v = Number(e.target.value);
                    setMapping({ ...mapping, descriptionCol: v === -1 ? undefined : v });
                  }}
                >
                  <option value={-1}>-- Ninguna (Mantener descripción actual del catálogo) --</option>
                  {inspection.headers.map((h, idx) => (
                    <option key={idx} value={idx}>
                      Col {idx}: {h}
                    </option>
                  ))}
                </select>
              </div>

              {/* Estatus */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Columna de Estatus (Opcional)
                </label>
                <select
                  className="w-full p-2.5 bg-white border border-slate-300 rounded-lg text-xs font-medium focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  value={mapping.statusCol !== undefined ? mapping.statusCol : -1}
                  onChange={e => {
                    const v = Number(e.target.value);
                    setMapping({ ...mapping, statusCol: v === -1 ? undefined : v });
                  }}
                >
                  <option value={-1}>-- Ninguna --</option>
                  {inspection.headers.map((h, idx) => (
                    <option key={idx} value={idx}>
                      Col {idx}: {h}
                    </option>
                  ))}
                </select>
              </div>

              {/* Categoría / Clasificación */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Categoría / Línea (Opcional)
                </label>
                <select
                  className="w-full p-2.5 bg-white border border-slate-300 rounded-lg text-xs font-medium focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  value={mapping.categoryCol !== undefined ? mapping.categoryCol : -1}
                  onChange={e => {
                    const v = Number(e.target.value);
                    setMapping({ ...mapping, categoryCol: v === -1 ? undefined : v });
                  }}
                >
                  <option value={-1}>-- Ninguna --</option>
                  {inspection.headers.map((h, idx) => (
                    <option key={idx} value={idx}>
                      Col {idx}: {h}
                    </option>
                  ))}
                </select>
              </div>

              {/* Proveedor */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Proveedor (Opcional)
                </label>
                <select
                  className="w-full p-2.5 bg-white border border-slate-300 rounded-lg text-xs font-medium focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  value={mapping.providerCol !== undefined ? mapping.providerCol : -1}
                  onChange={e => {
                    const v = Number(e.target.value);
                    setMapping({ ...mapping, providerCol: v === -1 ? undefined : v });
                  }}
                >
                  <option value={-1}>-- Ninguna --</option>
                  {inspection.headers.map((h, idx) => (
                    <option key={idx} value={idx}>
                      Col {idx}: {h}
                    </option>
                  ))}
                </select>
              </div>

              {/* Última Revisión */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Fecha Última Revisión (Opcional)
                </label>
                <select
                  className="w-full p-2.5 bg-white border border-slate-300 rounded-lg text-xs font-medium focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  value={mapping.lastRevisionCol !== undefined ? mapping.lastRevisionCol : -1}
                  onChange={e => {
                    const v = Number(e.target.value);
                    setMapping({ ...mapping, lastRevisionCol: v === -1 ? undefined : v });
                  }}
                >
                  <option value={-1}>-- Ninguna --</option>
                  {inspection.headers.map((h, idx) => (
                    <option key={idx} value={idx}>
                      Col {idx}: {h}
                    </option>
                  ))}
                </select>
              </div>

              {/* Almacén (A, B, C, D) */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Tipo de Almacén / Letra (Opcional)
                </label>
                <select
                  className="w-full p-2.5 bg-white border border-slate-300 rounded-lg text-xs font-medium focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  value={mapping.almacenCol !== undefined ? mapping.almacenCol : -1}
                  onChange={e => {
                    const v = Number(e.target.value);
                    setMapping({ ...mapping, almacenCol: v === -1 ? undefined : v });
                  }}
                >
                  <option value={-1}>-- Ninguna --</option>
                  {inspection.headers.map((h, idx) => (
                    <option key={idx} value={idx}>
                      Col {idx}: {h}
                    </option>
                  ))}
                </select>
              </div>

              {/* Departamento (Refacciones, Maquinaria, etc.) */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Departamento / Línea (Opcional)
                </label>
                <select
                  className="w-full p-2.5 bg-white border border-slate-300 rounded-lg text-xs font-medium focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  value={mapping.dptoCol !== undefined ? mapping.dptoCol : -1}
                  onChange={e => {
                    const v = Number(e.target.value);
                    setMapping({ ...mapping, dptoCol: v === -1 ? undefined : v });
                  }}
                >
                  <option value={-1}>-- Ninguna --</option>
                  {inspection.headers.map((h, idx) => (
                    <option key={idx} value={idx}>
                      Col {idx}: {h}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Multi-Branch Inventory Columns */}
          <div className="space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center justify-between">
              <span>Mapeo de Columnas de Sucursales (Stock Multi-Sucursal)</span>
              <span className="text-blue-600 font-mono text-[11px]">{mapping.branchCols.length} sucursales asociadas</span>
            </h3>

            <div className="space-y-2 bg-slate-50 p-4 rounded-xl border border-slate-200">
              {mapping.branchCols.map((b, idx) => (
                <div key={idx} className="flex items-center gap-2 bg-white p-2 rounded-lg border border-slate-200 shadow-sm">
                  <span className="font-bold text-xs text-slate-800 w-32 truncate">{b.branchName}</span>
                  <span className="text-slate-400 text-xs">mapeado a</span>
                  <select
                    className="flex-1 p-1.5 bg-slate-50 border border-slate-300 rounded text-xs font-medium"
                    value={b.colIndex}
                    onChange={e => {
                      const newCol = Number(e.target.value);
                      const updated = [...mapping.branchCols];
                      updated[idx] = { ...b, colIndex: newCol };
                      setMapping({ ...mapping, branchCols: updated });
                    }}
                  >
                    {inspection.headers.map((h, hIdx) => (
                      <option key={hIdx} value={hIdx}>
                        Col {hIdx}: {h}
                      </option>
                    ))}
                  </select>
                  <button
                    onClick={() => handleRemoveBranchMapping(idx)}
                    className="p-1.5 text-slate-400 hover:text-red-500 rounded hover:bg-red-50"
                    title="Remover sucursal"
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              ))}

              {/* Add Custom Branch Field */}
              <div className="pt-2 border-t border-slate-200 flex items-center gap-2">
                <input
                  type="text"
                  placeholder="Nombre de Sucursal (ej. GUADALAJARA)..."
                  className="w-48 p-2 bg-white border border-slate-300 rounded-lg text-xs font-medium focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  value={newBranchName}
                  onChange={e => setNewBranchName(e.target.value)}
                />
                <select
                  className="flex-1 p-2 bg-white border border-slate-300 rounded-lg text-xs font-medium focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  value={newBranchColIndex}
                  onChange={e => setNewBranchColIndex(Number(e.target.value))}
                >
                  {inspection.headers.map((h, hIdx) => (
                    <option key={hIdx} value={hIdx}>
                      Col {hIdx}: {h}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={handleAddBranchMapping}
                  disabled={!newBranchName.trim()}
                  className="bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-white px-3 py-2 rounded-lg text-xs font-bold flex items-center gap-1 shadow-sm"
                >
                  <Plus size={14} />
                  Añadir
                </button>
              </div>
            </div>
          </div>

          {/* Audit Flag Option */}
          <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-xl flex items-center gap-3">
            <input
              type="checkbox"
              id="flagNegativeAuditsCheck"
              checked={flagNegativeAudits}
              onChange={e => setFlagNegativeAudits(e.target.checked)}
              className="w-4 h-4 text-blue-600 rounded border-slate-300 focus:ring-blue-500 cursor-pointer"
            />
            <label htmlFor="flagNegativeAuditsCheck" className="text-xs text-amber-900 font-medium cursor-pointer">
              <b className="font-bold">Marcar inventarios negativos para auditoría:</b> Los artículos con cantidades menores a 0 en cualquier sucursal recibirán el estatus <code className="bg-amber-100 px-1 py-0.5 rounded font-mono text-[10px] text-amber-800">FLAG_AUDIT_NEGATIVE</code> para facilitar su conteo físico.
            </label>
          </div>
        </div>

        {/* Modal Footer */}
        <div className="p-4 bg-slate-100 border-t border-slate-200 flex items-center justify-between">
          <button
            type="button"
            onClick={onCancel}
            disabled={isProcessing}
            className="px-4 py-2 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-bold transition-all"
          >
            Cancelar
          </button>

          <button
            type="button"
            onClick={handleStartImport}
            disabled={isProcessing}
            className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 active:scale-95 text-white rounded-xl text-xs font-bold flex items-center gap-2 shadow-lg disabled:opacity-50 transition-all cursor-pointer"
          >
            {isProcessing ? (
              <>
                <Loader2 size={16} className="animate-spin text-white" />
                <span>Procesando {inspection.totalRows.toLocaleString()} registros...</span>
              </>
            ) : (
              <>
                <span>Iniciar Importación Normalizada</span>
                <ArrowRight size={16} />
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
