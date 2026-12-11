import React, { useState } from 'react';
import * as XLSX from 'xlsx';
import { useAnalyzerStore } from '../store/useAnalyzerStore';
import { getEffectiveStock } from '../utils/inventoryCalculations';
import { 
  FileSpreadsheet, Download, Filter
} from 'lucide-react';

export const ExcelReportsExporter: React.FC = () => {
  const records = useAnalyzerStore(state => state.inventoryRecords);
  const warehouses = useAnalyzerStore(state => state.warehouses);
  const providers = useAnalyzerStore(state => state.providers);

  const [warehouseFilter, setWarehouseFilter] = useState('ALL');
  const [providerFilter, setProviderFilter] = useState('ALL');
  const [abcFilter, setAbcFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [isExporting, setIsExporting] = useState(false);

  const handleExportExcel = () => {
    setIsExporting(true);

    try {
      // 1. Filtrar registros
      const filtered = records.filter(r => {
        if (warehouseFilter !== 'ALL' && r.warehouseId !== warehouseFilter) return false;
        if (providerFilter !== 'ALL' && r.provider !== providerFilter) return false;
        if (abcFilter !== 'ALL' && r.abcCategory !== abcFilter) return false;
        if (statusFilter !== 'ALL' && r.stockStatus !== statusFilter) return false;
        return true;
      });

      // 2. Hoja 1: Detalle de Artículos y Métricas
      const detailRows = filtered.map(r => ({
        'CLAVE': r.id,
        'DESCRIPCION': r.description,
        'PROVEEDOR': r.provider,
        'NOMBRE PROVEEDOR': r.providerName || '',
        'ALMACEN': r.warehouseId || 'ALMACEN',
        'UBICACION RACK': r.rackLocation || '',
        'EXISTENCIA ACTUAL': getEffectiveStock(r),
        'COSTO UNITARIO': r.unitCost || 0,
        'VALOR STOCK ($)': getEffectiveStock(r) * (r.unitCost || 0),
        'VENTAS ANUALES (FACTURAS)': r.salesExits ?? r.annualSalesUnits ?? 0,
        'TRASPASOS SALIDA (PZAS)': r.transferExits || 0,
        'SALIDAS TOTALES (PZAS)': r.exits || 0,
        'DEMANDA DIARIA': r.avgDailyDemand || 0,
        'LEAD TIME (DIAS)': r.leadTimeDays || 7,
        'STOCK SEGURIDAD': r.safetyStock || 0,
        'PUNTO DE REORDEN (ROP)': r.reorderPoint || 0,
        'STOCK MINIMO': r.minStock || 0,
        'STOCK MAXIMO': r.maxStock || 0,
        'ROTACION ANUAL': r.rotation || 0,
        'DIAS INVENTARIO (DIO)': r.daysOfInventory || 0,
        'CLASIFICACION ABC': r.abcCategory || 'C',
        'ESTATUS STOCK': r.stockStatus || 'OPTIMAL',
        'ULTIMA REVISION': r.lastRevision || ''
      }));

      // 3. Hoja 2: Resumen Ejecutivo
      const totalArticles = filtered.length;
      const totalValueStock = filtered.reduce((acc, r) => acc + (getEffectiveStock(r) * (r.unitCost || 0)), 0);
      const criticalCount = filtered.filter(r => r.stockStatus === 'CRITICAL' || r.stockStatus === 'OUT_OF_STOCK').length;
      const reorderCount = filtered.filter(r => r.stockStatus === 'REORDER').length;
      const overstockCount = filtered.filter(r => r.stockStatus === 'OVERSTOCK').length;

      const summaryRows = [
        { 'PARAMETRO': 'Total de Artículos Reportados', 'VALOR': totalArticles },
        { 'PARAMETRO': 'Valor Total de Inventario ($ MXN)', 'VALOR': totalValueStock },
        { 'PARAMETRO': 'Artículos Agotados o Críticos', 'VALOR': criticalCount },
        { 'PARAMETRO': 'Artículos en Punto de Reorden', 'VALOR': reorderCount },
        { 'PARAMETRO': 'Artículos en Sobre-inventario', 'VALOR': overstockCount },
        { 'PARAMETRO': 'Filtro Almacén', 'VALOR': warehouseFilter },
        { 'PARAMETRO': 'Filtro Proveedor', 'VALOR': providerFilter },
        { 'PARAMETRO': 'Filtro ABC', 'VALOR': abcFilter },
        { 'PARAMETRO': 'Fecha de Generación', 'VALOR': new Date().toLocaleString() }
      ];

      // 4. Hoja 3: Sugerencia de Compras (Artículos en Reorden)
      const reorderRows = filtered
        .filter(r => {
          const current = getEffectiveStock(r);
          return current <= (r.reorderPoint || 0) && (r.reorderPoint || 0) > 0;
        })
        .map(r => {
          const current = getEffectiveStock(r);
          const qty = Math.max(1, (r.maxStock || 0) - current);
          return {
            'CLAVE': r.id,
            'DESCRIPCION': r.description,
            'PROVEEDOR': r.provider,
            'STOCK ACTUAL': current,
            'ROP': r.reorderPoint || 0,
            'STOCK MAXIMO': r.maxStock || 0,
            'CANTIDAD SUGERIDA': qty,
            'COSTO UNITARIO': r.unitCost || 0,
            'TOTAL SUGERIDO ($)': qty * (r.unitCost || 0)
          };
        });

      // Crear Libro Excel
      const wb = XLSX.utils.book_new();
      const wsSummary = XLSX.utils.json_to_sheet(summaryRows);
      const wsDetail = XLSX.utils.json_to_sheet(detailRows);
      const wsReorder = XLSX.utils.json_to_sheet(reorderRows);

      XLSX.utils.book_append_sheet(wb, wsSummary, 'Resumen Ejecutivo');
      XLSX.utils.book_append_sheet(wb, wsDetail, 'Inventario y Métricas');
      XLSX.utils.book_append_sheet(wb, wsReorder, 'Pedidos Sugeridos');

      const fileName = `Reporte_Inventario_WMS_${new Date().toISOString().slice(0, 10)}.xlsx`;
      XLSX.writeFile(wb, fileName);
    } catch (e) {
      console.error(e);
      alert('Error al exportar el archivo Excel');
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col h-full bg-slate-50 p-4 md:p-6 overflow-y-auto">
      <div className="mb-6">
        <h1 className="text-2xl font-black text-slate-800 flex items-center gap-2">
          <FileSpreadsheet className="text-emerald-600" size={28} />
          Exportador de Reportes a Excel (.xlsx)
        </h1>
        <p className="text-sm text-slate-500 mt-1">
          Descarga de auditorías completas, análisis ABC, cálculo de ROP y sugerencias de compra con filtros dinámicos.
        </p>
      </div>

      <div className="bg-white border border-slate-200 rounded-3xl p-6 shadow-2xs max-w-3xl">
        <h2 className="text-base font-bold text-slate-800 mb-4 flex items-center gap-2">
          <Filter size={18} className="text-blue-600" />
          Configurar Filtros del Reporte
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Filtrar por Almacén</label>
            <select
              value={warehouseFilter}
              onChange={(e) => setWarehouseFilter(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-bold text-slate-800"
            >
              <option value="ALL">Todos los Almacenes</option>
              {warehouses.map(w => (
                <option key={w.id} value={w.id}>{w.name}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Filtrar por Proveedor</label>
            <select
              value={providerFilter}
              onChange={(e) => setProviderFilter(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-bold text-slate-800"
            >
              <option value="ALL">Todos los Proveedores (165)</option>
              {providers.map(p => (
                <option key={p.providerId} value={p.providerId}>
                  {p.providerId} - {p.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Clasificación ABC</label>
            <select
              value={abcFilter}
              onChange={(e) => setAbcFilter(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-bold text-slate-800"
            >
              <option value="ALL">Todas las Clases (A, B, C)</option>
              <option value="A">Clase A (Alta rotación / 80% valor)</option>
              <option value="B">Clase B (Media rotación / 15% valor)</option>
              <option value="C">Clase C (Baja rotación / 5% valor)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Estatus de Stock</label>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-bold text-slate-800"
            >
              <option value="ALL">Todos los Estatus</option>
              <option value="CRITICAL">Agotado / Crítico</option>
              <option value="REORDER">En Punto de Reorden (Comprar)</option>
              <option value="OPTIMAL">Nivel Óptimo</option>
              <option value="OVERSTOCK">Sobre-inventario</option>
            </select>
          </div>
        </div>

        <div className="mt-8 pt-6 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="text-xs text-slate-500">
            El archivo generado incluirá 3 pestañas: Resumen Ejecutivo, Inventario Detallado y Pedidos Sugeridos.
          </div>

          <button
            onClick={handleExportExcel}
            disabled={isExporting}
            className="w-full sm:w-auto px-6 py-3 bg-emerald-600 hover:bg-emerald-700 text-white rounded-2xl text-xs font-bold flex items-center justify-center gap-2 shadow-md cursor-pointer disabled:opacity-50"
          >
            <Download size={18} />
            {isExporting ? 'Generando Excel...' : 'Descargar Reporte Excel'}
          </button>
        </div>
      </div>
    </div>
  );
};
