import React, { useState, useMemo, useEffect } from 'react';
import { useAnalyzerStore } from '../store/useAnalyzerStore';
import { 
  Warehouse, Search, MapPin, Plus, CheckSquare, 
  Square, ArrowRight, Save, Layers, Sparkles,
  ChevronLeft, ChevronRight, FileText
} from 'lucide-react';

export const WarehouseLocationManager: React.FC = () => {
  const records = useAnalyzerStore(state => state.inventoryRecords);
  const warehouses = useAnalyzerStore(state => state.warehouses);
  const addWarehouse = useAnalyzerStore(state => state.addWarehouse);
  const assignArticleWarehouse = useAnalyzerStore(state => state.assignArticleWarehouse);
  const autoCategorizeAdministrativeCodes = useAnalyzerStore(state => state.autoCategorizeAdministrativeCodes);

  const [search, setSearch] = useState('');
  const [selectedWarehouseFilter, setSelectedWarehouseFilter] = useState('ALL');
  const [selectedArticles, setSelectedArticles] = useState<string[]>([]);
  
  // Paginación
  const [pageSize, setPageSize] = useState<number>(100);
  const [currentPage, setCurrentPage] = useState<number>(1);

  // Asignación destino
  const [targetWarehouse, setTargetWarehouse] = useState('ALMACEN');
  const [targetRack, setTargetRack] = useState('');

  // Nuevo Almacén Modal
  const [showNewWhModal, setShowNewWhModal] = useState(false);
  const [newWhName, setNewWhName] = useState('');
  const [newWhDesc, setNewWhDesc] = useState('');
  const [newWhColor, setNewWhColor] = useState('#6366f1');

  // Restablecer a página 1 al cambiar búsqueda o filtro de almacén
  useEffect(() => {
    setCurrentPage(1);
  }, [search, selectedWarehouseFilter]);

  const allFilteredRecords = useMemo(() => {
    return records.filter(r => {
      const matchesSearch = !search || 
        r.id.toLowerCase().includes(search.toLowerCase()) || 
        r.description.toLowerCase().includes(search.toLowerCase()) ||
        r.provider.toLowerCase().includes(search.toLowerCase());

      const matchesWh = selectedWarehouseFilter === 'ALL' || r.warehouseId === selectedWarehouseFilter;
      return matchesSearch && matchesWh;
    });
  }, [records, search, selectedWarehouseFilter]);

  const warehouseCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (let i = 0; i < records.length; i++) {
      const whId = records[i].warehouseId || 'ALMACEN';
      counts[whId] = (counts[whId] || 0) + 1;
    }
    return counts;
  }, [records]);

  const totalPages = Math.max(1, Math.ceil(allFilteredRecords.length / pageSize));
  const validPage = Math.min(currentPage, totalPages);

  const displayedRecords = useMemo(() => {
    const start = (validPage - 1) * pageSize;
    return allFilteredRecords.slice(start, start + pageSize);
  }, [allFilteredRecords, validPage, pageSize]);

  const toggleSelectArticle = (id: string) => {
    if (selectedArticles.includes(id)) {
      setSelectedArticles(selectedArticles.filter(a => a !== id));
    } else {
      setSelectedArticles([...selectedArticles, id]);
    }
  };

  const selectAllCurrentPage = () => {
    const pageIds = displayedRecords.map(r => r.id);
    const allSelected = pageIds.every(id => selectedArticles.includes(id));
    if (allSelected) {
      setSelectedArticles(selectedArticles.filter(id => !pageIds.includes(id)));
    } else {
      const merged = new Set([...selectedArticles, ...pageIds]);
      setSelectedArticles(Array.from(merged));
    }
  };

  const handleApplyAssignment = () => {
    if (selectedArticles.length === 0) return;
    assignArticleWarehouse(selectedArticles, targetWarehouse, targetRack || undefined);
    const targetName = warehouses.find(w => w.id === targetWarehouse)?.name || targetWarehouse;
    alert(`Se asignaron ${selectedArticles.length} artículos a ${targetName}.`);
    setSelectedArticles([]);
    setTargetRack('');
  };

  const handleAutoCategorize = () => {
    const updated = autoCategorizeAdministrativeCodes();
    if (updated > 0) {
      alert(`¡Se detectaron y clasificaron ${updated} artículos como Códigos Administrativos!`);
    } else {
      alert('Todos los códigos administrativos identificados ya se encuentran clasificados.');
    }
  };

  const handleCreateWarehouse = () => {
    if (!newWhName.trim()) return;
    const id = newWhName.trim().toUpperCase().replace(/\s+/g, '_');
    addWarehouse({
      id,
      name: newWhName.trim(),
      description: newWhDesc.trim(),
      color: newWhColor
    });
    setTargetWarehouse(id);
    setShowNewWhModal(false);
    setNewWhName('');
    setNewWhDesc('');
  };

  return (
    <div className="p-4 md:p-6 pb-28 space-y-4 max-w-7xl mx-auto w-full">
      {/* Header */}
      <div className="mb-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-slate-800 flex items-center gap-2">
            <Warehouse className="text-blue-600 shrink-0" size={28} />
            Asignador de Almacenes y Ubicaciones
          </h1>
          <p className="text-xs md:text-sm text-slate-500 mt-1">
            Distribución de artículos en Refacciones, Almacén, Ferretería, Códigos Administrativos y ubicación física en racks.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleAutoCategorize}
            className="px-3.5 py-2.5 bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-700 rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs cursor-pointer transition-colors"
            title="Detecta automáticamente fletes, servicios, pólizas, mano de obra y los clasifica en Códigos Administrativos"
          >
            <Sparkles size={15} className="text-amber-500" />
            <span>Auto-detectar Administrativos</span>
          </button>

          <button
            type="button"
            onClick={() => setShowNewWhModal(true)}
            className="px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold flex items-center gap-2 shadow-xs cursor-pointer transition-colors"
          >
            <Plus size={16} />
            <span>Crear Nuevo Almacén</span>
          </button>
        </div>
      </div>

      {/* Warehouse Tabs (Clean wrap without horizontal cutoff) */}
      <div className="flex flex-wrap items-center gap-2 mb-2">
        <button
          type="button"
          onClick={() => setSelectedWarehouseFilter('ALL')}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 shadow-xs ${
            selectedWarehouseFilter === 'ALL'
              ? 'bg-slate-800 text-white ring-2 ring-slate-800/30'
              : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100 hover:border-slate-300'
          }`}
        >
          Todos los Artículos ({records.length.toLocaleString()})
        </button>
        {warehouses.map(wh => {
          const count = warehouseCounts[wh.id] || 0;
          const isSelected = selectedWarehouseFilter === wh.id;
          return (
            <button
              type="button"
              key={wh.id}
              onClick={() => setSelectedWarehouseFilter(wh.id)}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 flex items-center gap-2 shadow-xs ${
                isSelected
                  ? 'bg-blue-600 text-white ring-2 ring-blue-600/30'
                  : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100 hover:border-slate-300'
              }`}
            >
              {wh.id === 'ADMINISTRATIVO' ? (
                <FileText size={14} className={isSelected ? 'text-white' : 'text-slate-500'} />
              ) : (
                <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: wh.color || '#3b82f6' }} />
              )}
              <span>{wh.name}</span>
              <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                isSelected ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
              }`}>
                {count.toLocaleString()}
              </span>
            </button>
          );
        })}
      </div>

      {/* Assignment Toolbar */}
      {selectedArticles.length > 0 && (
        <div className="bg-blue-50 border border-blue-200 p-4 rounded-2xl flex flex-wrap items-center justify-between gap-3 shadow-xs animate-in fade-in">
          <div className="flex items-center gap-2 text-sm text-blue-900 font-bold">
            <CheckSquare className="text-blue-600" size={18} />
            <span>{selectedArticles.length} artículos seleccionados</span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-blue-700 font-semibold flex items-center gap-1">
              <ArrowRight size={14} /> Asignar a:
            </span>
            <select
              value={targetWarehouse}
              onChange={(e) => setTargetWarehouse(e.target.value)}
              className="bg-white border border-blue-300 rounded-xl px-3 py-1.5 text-xs font-bold text-slate-800 shadow-xs cursor-pointer"
            >
              {warehouses.map(w => (
                <option key={w.id} value={w.id}>{w.name}</option>
              ))}
            </select>

            <input
              type="text"
              placeholder="Ubicación Rack (ej. RACK-03)"
              value={targetRack}
              onChange={(e) => setTargetRack(e.target.value)}
              className="bg-white border border-blue-300 rounded-xl px-3 py-1.5 text-xs text-slate-800 w-44"
            />

            <button
              type="button"
              onClick={handleApplyAssignment}
              className="px-4 py-1.5 bg-blue-600 hover:bg-blue-700 active:scale-95 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs cursor-pointer transition-all"
            >
              <Save size={14} /> Aplicar Asignación
            </button>
          </div>
        </div>
      )}

      {/* Search & Actions Bar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs flex flex-col md:flex-row items-center justify-between gap-3">
        <div className="relative w-full md:w-96">
          <Search className="absolute left-3 top-2.5 text-slate-400" size={16} />
          <input
            type="text"
            placeholder="Filtrar por clave, descripción o proveedor..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-9 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-blue-500 font-medium text-slate-800"
          />
        </div>

        <div className="flex flex-wrap items-center gap-3 w-full md:w-auto justify-between md:justify-end">
          <button
            type="button"
            onClick={selectAllCurrentPage}
            className="text-xs font-bold text-slate-600 hover:text-blue-600 flex items-center gap-1.5 cursor-pointer bg-slate-50 hover:bg-slate-100 px-3 py-1.5 rounded-xl border border-slate-200 transition-colors"
          >
            {displayedRecords.length > 0 && displayedRecords.every(r => selectedArticles.includes(r.id)) 
              ? <CheckSquare size={16} className="text-blue-600" /> 
              : <Square size={16} />}
            <span>Seleccionar visibles ({displayedRecords.length})</span>
          </button>

          {selectedArticles.length > 0 && (
            <button
              type="button"
              onClick={() => setSelectedArticles([])}
              className="text-xs font-semibold text-rose-600 hover:underline cursor-pointer"
            >
              Deseleccionar todos
            </button>
          )}

          <div className="flex items-center gap-1.5 text-xs text-slate-600 font-medium border-l border-slate-200 pl-3">
            <span>Mostrar:</span>
            <select
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value));
                setCurrentPage(1);
              }}
              className="bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 text-xs font-bold text-slate-700 cursor-pointer"
            >
              <option value={50}>50</option>
              <option value={100}>100</option>
              <option value={200}>200</option>
              <option value={500}>500</option>
            </select>
          </div>
        </div>
      </div>

      {/* Table of Articles with proper horizontal scroll container */}
      <div className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden">
        <div className="overflow-x-auto w-full">
          <table className="w-full text-left border-collapse text-xs min-w-[780px]">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 font-bold uppercase tracking-wider text-[11px]">
                <th className="p-3.5 w-12 text-center">Sel</th>
                <th className="p-3.5 w-36 whitespace-nowrap">Clave</th>
                <th className="p-3.5">Descripción</th>
                <th className="p-3.5 w-52 whitespace-nowrap">Almacén Asignado</th>
                <th className="p-3.5 w-36 whitespace-nowrap">Ubicación Rack</th>
                <th className="p-3.5 w-28 text-right whitespace-nowrap">Existencia</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium">
              {displayedRecords.length === 0 ? (
                <tr>
                  <td colSpan={6} className="p-8 text-center text-slate-400 italic">
                    No se encontraron artículos con los filtros seleccionados.
                  </td>
                </tr>
              ) : (
                displayedRecords.map(r => {
                  const isSelected = selectedArticles.includes(r.id);
                  const wh = warehouses.find(w => w.id === r.warehouseId) || warehouses[0];

                  return (
                    <tr key={r.id} className={isSelected ? 'bg-blue-50/60' : 'hover:bg-slate-50/80 transition-colors'}>
                      <td className="p-3.5 text-center">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleSelectArticle(r.id)}
                          className="rounded text-blue-600 cursor-pointer w-4 h-4"
                        />
                      </td>
                      <td className="p-3.5 font-mono font-bold text-slate-900 whitespace-nowrap">
                        {r.id}
                      </td>
                      <td className="p-3.5 text-slate-700 font-medium leading-relaxed max-w-lg">
                        {r.description || <span className="text-slate-300 italic">Sin descripción</span>}
                      </td>
                      <td className="p-3.5 whitespace-nowrap">
                        <span 
                          className="px-2.5 py-1 rounded-lg text-xs font-bold text-white inline-flex items-center gap-1.5 shadow-xs"
                          style={{ backgroundColor: wh?.color || '#3b82f6' }}
                        >
                          {wh?.id === 'ADMINISTRATIVO' ? <FileText size={12} /> : <Layers size={12} />}
                          <span>{wh?.name || r.warehouseId}</span>
                        </span>
                      </td>
                      <td className="p-3.5 whitespace-nowrap">
                        {r.rackLocation ? (
                          <span className="px-2 py-0.5 bg-slate-100 text-slate-700 rounded-md font-mono text-xs flex items-center gap-1 w-fit border border-slate-200">
                            <MapPin size={12} className="text-blue-500" />
                            {r.rackLocation}
                          </span>
                        ) : (
                          <span className="text-slate-400 italic">Sin rack</span>
                        )}
                      </td>
                      <td className="p-3.5 text-right font-mono font-bold text-slate-800 whitespace-nowrap">
                        {(r.physicalStock || 0).toLocaleString()}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer */}
        {allFilteredRecords.length > 0 && (
          <div className="p-4 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-600">
            <div>
              Mostrando <span className="font-bold text-slate-900">{((validPage - 1) * pageSize) + 1}</span> a <span className="font-bold text-slate-900">{Math.min(validPage * pageSize, allFilteredRecords.length)}</span> de <span className="font-bold text-slate-900">{allFilteredRecords.length.toLocaleString()}</span> artículos
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                disabled={validPage <= 1}
                className="px-3 py-1.5 bg-white border border-slate-300 rounded-xl font-bold hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1 shadow-xs transition-colors cursor-pointer"
              >
                <ChevronLeft size={14} /> Anterior
              </button>

              <span className="px-2 font-bold text-slate-700">
                Página {validPage} de {totalPages}
              </span>

              <button
                type="button"
                onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                disabled={validPage >= totalPages}
                className="px-3 py-1.5 bg-white border border-slate-300 rounded-xl font-bold hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1 shadow-xs transition-colors cursor-pointer"
              >
                Siguiente <ChevronRight size={14} />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Modal Nuevo Almacén */}
      {showNewWhModal && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-3xl shadow-2xl max-w-md w-full p-6 border border-slate-200">
            <h2 className="text-lg font-bold text-slate-800 mb-4 flex items-center gap-2">
              <Plus size={20} className="text-blue-600" /> Crear Nuevo Almacén o Área
            </h2>
            <div className="space-y-4 text-sm">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Nombre del Almacén</label>
                <input
                  type="text"
                  placeholder="Ej. Bodega Químicos, Taller Mecánico..."
                  value={newWhName}
                  onChange={(e) => setNewWhName(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Descripción</label>
                <input
                  type="text"
                  placeholder="Descripción de artículos que almacena..."
                  value={newWhDesc}
                  onChange={(e) => setNewWhDesc(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Color Identificador</label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={newWhColor}
                    onChange={(e) => setNewWhColor(e.target.value)}
                    className="w-10 h-10 rounded-xl border border-slate-300 cursor-pointer p-0.5"
                  />
                  <span className="font-mono text-xs text-slate-600">{newWhColor}</span>
                </div>
              </div>
            </div>
            <div className="mt-6 pt-4 border-t border-slate-100 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setShowNewWhModal(false)}
                className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-xl cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleCreateWarehouse}
                className="px-5 py-2 text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white rounded-xl shadow-xs cursor-pointer"
              >
                Crear Almacén
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
