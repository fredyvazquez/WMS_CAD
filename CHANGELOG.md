# Changelog — WMS Edison

## [1.3.7] - 2026-12-11

### Métricas, Tabla ABC y Kardex (Separación Facturas vs Traspasos)
- **Separación de Ventas Reales (`FACTURA`) vs Traspasos (`TRANSFERENCIA`)**:
  - `scripts/build_kardex_timeline.cjs`: Corregida la extracción de la columna `TIPO DOCUMENTO` para poblar `doc` en `kardex_timeline.json` (7,484 SKUs, 518,249 movimientos).
  - `scripts/build_warehouse_ferreteria_inventory.cjs`: Recalculados `salesExits`, `transferExits`, `otherExits`, `avgDailyDemand`, `safetyStock`, `reorderPoint`, `minStock`, `maxStock`, `rotation`, `daysOfInventory`, `stockStatus`, `auditStatus` y curva `ABC` (`A=22`, `B=50`, `C=3,556`) sobre `FACTURA` exclusivamente.
  - `scripts/recalculate_processed_metrics_sales.cjs`: Recalibrado el catálogo completo de 57,198 artículos (`processed_inventory_metrics.json`, `A=379`, `B=1,147`, `C=55,672`).
  - `scripts/enrich_monthly_sales_from_timeline.py`: Excluidos traspasos y documentos no comerciales en `monthlySales`.
- **Frontend & Carga de Datos**:
  - `wms-cad/src/types.ts`, `wms-cad/src/utils/inventoryCalculations.ts` (`getSalesExits`, `performAbcAnalysis`), `wms-cad/src/store/useAnalyzerStore.ts`, `wms-cad/src/components/DataUploader.tsx`, `wms-cad/src/utils/forecastingEngine.ts`.
  - `wms-cad/src/components/AnalyzerTable.tsx`: Columnas separadas y ordenables **`Ventas (Fact.)`** y **`Traspasos`**.
  - Actualizados `InventoryAnalyzer.tsx`, `DemandForecastPanel.tsx` (por defecto en `LOCAL`), `StockoutAlertsView.tsx`, `Article360Modal.tsx` y `ExcelReportsExporter.tsx`.
  - `wms-cad/src/utils/analyzerDb.ts`: Incrementadas versiones de caché IndexedDB (`v3` para métricas, `v2` para timeline).

### Calidad, Pruebas y Rendimiento
- **Lint (`oxlint`)**: Corregidos 2 errores `rules-of-hooks` en `CellConfigurationModal.tsx` (`0` errores en `oxlint --quiet`).
- **Suite Vitest (`wms-cad/src/utils/*.test.ts`)**: Agregadas 4 suites con 10 pruebas unitarias (`inventoryCalculations.test.ts`, `forecastingEngine.test.ts`, `merge.test.ts`, `pickingOptimizer.test.ts`).
- **Optimización de Bundle**:
  - `wms-cad/vite.config.ts`: `manualChunks` para `vendor-xlsx`, `vendor-konva`, `vendor-scanner`, `vendor-supabase`, `vendor-icons`.
  - `wms-cad/src/App.tsx`: `React.lazy()` + `<Suspense>` en vistas y modales pesados, reduciendo el chunk principal `index-*.js` de `3.31 MB` a `556 KB`.
- **Skills de QA en `.agents/skills/`**: Creadas `wms-vitest-qa`, `wms-e2e-playwright` y `wms-bundle-audit`.

### Android & Despliegue
- **APK Android `v1.3.7` (`versionCode 29`)**: Compilado con Capacitor Android y actualizado en enlaces de descarga (`wms_cad_v1.3.7.apk`).
- **Docker**: Reconstruido y validado `wms-web` en puerto `8085` y generado respaldo fresco en `backups/`.
