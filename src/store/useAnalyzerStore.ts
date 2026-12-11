import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { supabase } from '../lib/supabase';
import type { 
  InventoryRecord, RawDataRow, CartItem, ProviderClauses, WarehouseArea,
  RequisitionRecord, ProviderRequisitionMetrics 
} from '../types';
import { 
  extractProvider, 
  computeTheoreticalStock, 
  calculateInventoryMetrics, 
  performAbcAnalysis,
  calculateProviderMetricsFromTransactions,
  getEffectiveStock,
  getSalesExits,
  type ComputedProviderMetrics,
  type TransactionInputItem
} from '../utils/inventoryCalculations';
import { getCachedAnalyzerData, setCachedAnalyzerData } from '../utils/analyzerDb';
import { calculateAbcWorker } from '../hooks/useAnalyticsWorker';
import { getStoredExchangeRates } from '../utils/exchangeRates';

export type DatasetScope = 'WAREHOUSE' | 'FULL_CATALOG';

interface AnalyzerState {
  inventoryRecords: InventoryRecord[];
  providers: ProviderClauses[];
  warehouses: WarehouseArea[];
  cartItems: CartItem[];
  requisitions: RequisitionRecord[];
  isLoadingKardex: boolean;
  syncStatus: 'idle' | 'saving' | 'saved' | 'error';
  periodDays: number;
  datasetScope: DatasetScope;

  // Actions
  setPeriodDays: (days: number) => void;
  setDatasetScope: (scope: DatasetScope) => Promise<void>;
  setInventoryRecords: (records: InventoryRecord[]) => void;
  loadPreprocessedData: (force?: boolean, targetScope?: DatasetScope) => Promise<void>;
  updatePhysicalStock: (id: string, stock: number) => void;
  updateLeadTime: (id: string, leadTimeDays: number) => void;
  updateProviderClauses: (providerId: string, clauses: Partial<ProviderClauses>) => void;
  applyComputedProviderMetrics: (metrics: Map<string, ComputedProviderMetrics>) => void;
  recalculateProviderMetrics: (transactions?: TransactionInputItem[]) => void;
  
  // Requisitions Actions
  setRequisitions: (records: RequisitionRecord[]) => void;
  addRequisitions: (records: RequisitionRecord[]) => void;
  clearRequisitions: () => void;
  applyRequisitionMetricsToProviders: (metricsList: ProviderRequisitionMetrics[]) => void;

  // Movimientos Internos de Almacén (taller, fabricación, traspasos)
  internalMovements: import('../types').InternalMovementRecord[];
  setInternalMovements: (movements: import('../types').InternalMovementRecord[]) => void;
  addInternalMovements: (movements: import('../types').InternalMovementRecord[]) => void;
  clearInternalMovements: () => void;

  addWarehouse: (wh: WarehouseArea) => void;
  assignArticleWarehouse: (articleIds: string[], warehouseId: string, rackLocation?: string) => void;
  
  // Cart Actions
  addToCart: (item: CartItem) => void;
  removeFromCart: (id: string) => void;
  clearCartProvider: (provider: string) => void;
  smartFillProviderOrder: (providerId: string) => void;
  
  autoCategorizeAdministrativeCodes: () => number;

  // Legacy / Raw processing
  processRawData: (initial: RawDataRow[], entries: RawDataRow[], exits: RawDataRow[]) => void;
  saveAnalyzerToCloud: () => Promise<void>;
  loadAnalyzerFromCloud: () => Promise<void>;
}

export const DEFAULT_WAREHOUSES: WarehouseArea[] = [
  { id: 'ALMACEN', name: 'Almacén Principal', description: 'Nave central y maquinaria', color: '#3b82f6' },
  { id: 'REFACCIONES', name: 'Refacciones y Repuestos', description: 'Tornillería, sellos y piezas de desgaste', color: '#10b981' },
  { id: 'FERRETERIA', name: 'Ferretería y Consumibles', description: 'Herramientas, discos y soldadura', color: '#f59e0b' },
  { id: 'TALLER', name: 'Taller de Servicio / Ensamble', description: 'Reparaciones y armado de equipos', color: '#8b5cf6' },
  { id: 'ADMINISTRATIVO', name: 'Códigos Administrativos', description: 'Servicios, fletes, consumos internos, pólizas y conceptos sin stock físico', color: '#64748b' }
];

export const isAdministrativeCode = (id: string, desc?: string): boolean => {
  const upperId = (id || '').toUpperCase().trim();
  const upperDesc = (desc || '').toUpperCase().trim();
  
  if (
    upperId.startsWith('SER') || 
    upperId.startsWith('FLE') || 
    upperId.startsWith('ADM') || 
    upperId.startsWith('POL') || 
    upperId.startsWith('MO-') ||
    upperId.startsWith('GAST') ||
    upperId === 'SERVICIO' ||
    upperId === 'FLETE' ||
    upperId === 'MANO-OBRA' ||
    upperId === 'MANODEOBRA'
  ) return true;

  if (
    upperDesc.includes('SERVICIO') ||
    upperDesc.includes('FLETE') ||
    upperDesc.includes('MANO DE OBRA') ||
    upperDesc.includes('POLIZA') ||
    upperDesc.includes('MANTENIMIENTO') ||
    upperDesc.includes('HONORARIOS') ||
    upperDesc.includes('VIATICOS') ||
    upperDesc.includes('SEGURO DE') ||
    upperDesc.includes('PAQUETERIA') ||
    upperDesc.includes('COMISION') ||
    upperDesc.includes('CAPACITACION') ||
    upperDesc.includes('CONCEPTO ADMINISTRATIVO')
  ) return true;

  return false;
};

export const ensureDefaultWarehouses = (existing?: WarehouseArea[]): WarehouseArea[] => {
  if (!existing || existing.length === 0) return DEFAULT_WAREHOUSES;
  const existingIds = new Set(existing.map(w => w.id));
  const missing = DEFAULT_WAREHOUSES.filter(dw => !existingIds.has(dw.id));
  return missing.length > 0 ? [...existing, ...missing] : existing;
};

export const useAnalyzerStore = create<AnalyzerState>()(
  persist(
    (set, get) => ({
      inventoryRecords: [],
      providers: [],
      warehouses: DEFAULT_WAREHOUSES,
      cartItems: [],
      requisitions: [],
      internalMovements: [],
      isLoadingKardex: false,
      syncStatus: 'idle',
      periodDays: 30,
      datasetScope: 'WAREHOUSE',

      setPeriodDays: (days: number) => {
        const validDays = Math.max(1, days);
        set((state) => ({
          periodDays: validDays,
          inventoryRecords: state.inventoryRecords.map((r) => {
            const sales = getSalesExits(r);
            const metrics = calculateInventoryMetrics(sales, r.leadTimeDays, validDays);
            const effStock = getEffectiveStock(r);
            const avgDailyDemand = +(sales / validDays).toFixed(2);
            const rotation = (effStock > 0 && sales > 0) ? +(sales / effStock).toFixed(2) : 0;
            const daysOfInventory = avgDailyDemand > 0 ? Math.round(effStock / avgDailyDemand) : (effStock > 0 ? 999 : 0);
            return { ...r, ...metrics, avgDailyDemand, rotation, daysOfInventory };
          }),
        }));
      },

      setDatasetScope: async (scope: DatasetScope) => {
        if (get().datasetScope === scope && get().inventoryRecords.length > 0) return;
        set({ datasetScope: scope });
        await get().loadPreprocessedData(true, scope);
      },
      
      setInventoryRecords: (records) => set({ inventoryRecords: records }),

      loadPreprocessedData: async (force = false, targetScope?: DatasetScope) => {
        const scope = targetScope || get().datasetScope || 'WAREHOUSE';
        if (targetScope && targetScope !== get().datasetScope) {
          set({ datasetScope: targetScope });
        }

        const isWarehouse = scope === 'WAREHOUSE';
        const minRecords = isWarehouse ? 3000 : 50000;
        const minProviders = isWarehouse ? 10 : 100;

        // Si ya tenemos los datos cargados para este scope y no es forzado, omitir
        if (!force && get().inventoryRecords.length >= minRecords && get().providers.length >= minProviders) {
          return;
        }

        set({ isLoadingKardex: true });

        // 1. Si no es forzado, intentar cargar instantáneamente desde IndexedDB local
        if (!force) {
          try {
            const cached = await getCachedAnalyzerData(scope);
            if (
              cached && 
              Array.isArray(cached.records) && 
              cached.records.length >= minRecords && 
              Array.isArray(cached.providers) && 
              cached.providers.length >= minProviders &&
              cached.providers[0]?.leadTimeMinDays !== undefined
            ) {
              console.log(`⚡ [useAnalyzerStore] Cargados ${cached.records.length} artículos y ${cached.providers.length} proveedores para [${scope}] desde caché local IndexedDB.`);
              set({ 
                inventoryRecords: cached.records, 
                providers: cached.providers,
                isLoadingKardex: false 
              });
              return;
            }
          } catch (dbErr) {
            console.warn(`⚡ [useAnalyzerStore] No se pudo leer IndexedDB [${scope}], descargando JSON:`, dbErr);
          }
        }

        // 2. Descargar JSON según el scope
        const provFile = isWarehouse ? 'warehouse_providers_catalog.json' : 'providers_catalog.json';
        const metricsFile = isWarehouse ? 'warehouse_inventory_metrics.json' : 'processed_inventory_metrics.json';

        try {
          const fetchFile = async (fileName: string): Promise<Response> => {
            const paths = [`/${fileName}`, `./${fileName}`, fileName];
            let lastErr: any;
            for (const p of paths) {
              try {
                const res = await fetch(p);
                if (res.ok) return res;
              } catch (e) {
                lastErr = e;
              }
            }
            throw lastErr || new Error(`No se pudo descargar ${fileName}`);
          };

          const [provRes, metRes] = await Promise.all([
            fetchFile(provFile),
            fetchFile(metricsFile)
          ]);

          let loadedProviders: ProviderClauses[] = [];
          if (provRes && provRes.ok) {
            const provData = await provRes.json();
            if (provData && Array.isArray(provData.providers)) {
              loadedProviders = provData.providers;
            }
          }

          if (metRes && metRes.ok) {
            const metData = await metRes.json();
            if (metData && Array.isArray(metData.articles)) {
              const sample = metData.articles[0];
              let finalRecords: InventoryRecord[] = [];
              if (sample && sample.provider !== undefined && sample.theoreticalStock !== undefined) {
                finalRecords = metData.articles;
              } else {
                finalRecords = metData.articles.map((a: any) => ({
                  id: a.id,
                  description: a.description || '-',
                  provider: a.providerId || a.provider || '',
                  providerName: a.providerName || '',
                  category: a.category || (isWarehouse ? 'FERRETERIA' : 'GENERAL'),
                  warehouseId: a.warehouseId || (isWarehouse ? 'FERRETERIA' : (isAdministrativeCode(a.id, a.description) ? 'ADMINISTRATIVO' : 'ALMACEN')),
                  rackLocation: a.rackLocation || '',
                  initialStock: a.currentStock ?? a.initialStock ?? 0,
                  entries: a.entries ?? 0,
                  exits: a.exits ?? a.annualSalesUnits ?? 0,
                  salesExits: a.salesExits ?? a.annualSalesUnits ?? a.exits ?? 0,
                  transferExits: a.transferExits ?? 0,
                  otherExits: a.otherExits ?? 0,
                  theoreticalStock: a.currentStock ?? a.theoreticalStock ?? 0,
                  physicalStock: a.currentStock ?? a.physicalStock ?? 0,
                  stockByBranch: a.stockByBranch || {},
                  lastRevision: a.lastRevision || '10/08/2025',
                  leadTimeDays: a.leadTimeDays || 7,
                  safetyStock: a.safetyStock || 0,
                  reorderPoint: a.reorderPoint || 0,
                  minStock: a.minStock || 0,
                  maxStock: a.maxStock || 0,
                  rotation: a.turnoverRatio ?? a.rotation ?? 0,
                  daysOfInventory: a.daysOfInventory || 0,
                  unitCost: a.unitCost || 0,
                  unitPrice: a.unitPrice || 0,
                  annualSalesUnits: a.annualSalesUnits || 0,
                  avgDailyDemand: a.avgDailyDemand || 0,
                  abcCategory: a.abcCategory || 'C',
                  stockStatus: a.stockStatus || 'OPTIMAL',
                  monthlySales: a.monthlySales || []
                }));
              }

              set({ 
                inventoryRecords: finalRecords,
                providers: loadedProviders.length > 0 ? loadedProviders : get().providers
              });

              // Guardar asíncronamente en IndexedDB para próximas visitas
              setCachedAnalyzerData({
                records: finalRecords,
                providers: loadedProviders
              }, scope).catch(() => {});
            }
          }
        } catch (err) {
          console.error(`Error cargando datos preprocesados del Kardex [${scope}]:`, err);
        } finally {
          set({ isLoadingKardex: false });
        }
      },
      
      updatePhysicalStock: (id, stock) => {
        set((state) => ({
          inventoryRecords: state.inventoryRecords.map((r) =>
            r.id === id ? { ...r, physicalStock: stock } : r
          ),
        }));
      },
      
      updateLeadTime: (id, leadTimeDays) => {
        const currentPeriod = get().periodDays || 30;
        set((state) => ({
          inventoryRecords: state.inventoryRecords.map((r) => {
            if (r.id === id) {
              const metrics = calculateInventoryMetrics(getSalesExits(r), leadTimeDays, currentPeriod);
              return { ...r, leadTimeDays, ...metrics };
            }
            return r;
          }),
        }));
      },

      updateProviderClauses: (providerId, clauses) => {
        set((state) => ({
          providers: state.providers.map(p =>
            p.providerId === providerId ? { ...p, ...clauses } : p
          )
        }));
      },

      applyComputedProviderMetrics: (metrics) => {
        set((state) => {
          const updated = state.providers.map(p => {
            const m = metrics.get(p.providerId);
            if (!m) return p;
            return {
              ...p,
              ordersAnalyzedCount: m.ordersAnalyzedCount,
              leadTimeDays: m.leadTimeDays,
              leadTimeMinDays: m.leadTimeMinDays,
              leadTimeMaxDays: m.leadTimeMaxDays,
              leadTimeVarianceDays: m.leadTimeVarianceDays,
              minUnits: m.minUnits,
              avgUnits: m.avgUnits,
              maxUnits: m.maxUnits,
              minOrderAmount: m.minOrderAmount,
              avgOrderAmount: m.avgOrderAmount,
              maxOrderAmount: m.maxOrderAmount,
              lastEntryDate: m.lastEntryDate
            };
          });
          setCachedAnalyzerData({
            records: state.inventoryRecords,
            providers: updated
          }, state.datasetScope).catch(() => {});
          return { providers: updated };
        });
      },

      recalculateProviderMetrics: (transactions) => {
        const state = get();
        let items: TransactionInputItem[] = [];
        if (transactions && transactions.length > 0) {
          items = transactions;
        } else {
          items = state.inventoryRecords
            .filter(r => (r.entries || 0) > 0)
            .map(r => ({
              articleId: r.id,
              quantity: r.entries || 0,
              date: r.lastRevision || new Date().toISOString(),
              unitCost: r.unitCost || 0,
              type: 'INPUT'
            }));
        }

        const costMap = new Map<string, number>();
        state.inventoryRecords.forEach(r => {
          if (r.id && r.unitCost) costMap.set(r.id, r.unitCost);
        });

        const calculated = calculateProviderMetricsFromTransactions(items, costMap);
        if (calculated.size > 0) {
          state.applyComputedProviderMetrics(calculated);
        }
      },

      setRequisitions: (records) => set({ requisitions: records }),

      addRequisitions: (records) => set((state) => {
        const existingKeys = new Set(state.requisitions.map(r => `${r.folio}_${r.articleId}_${r.serie}`));
        const newOnes = records.filter(r => !existingKeys.has(`${r.folio}_${r.articleId}_${r.serie}`));
        return { requisitions: [...state.requisitions, ...newOnes] };
      }),

      clearRequisitions: () => set({ requisitions: [] }),

      setInternalMovements: (movements) => set({ internalMovements: movements }),

      addInternalMovements: (movements) => set((state) => {
        const existingKeys = new Set(state.internalMovements.map(m => `${m.referencia}_${m.articleId}_${m.fecha}`));
        const newOnes = movements.filter(m => !existingKeys.has(`${m.referencia}_${m.articleId}_${m.fecha}`));
        return { internalMovements: [...state.internalMovements, ...newOnes] };
      }),

      clearInternalMovements: () => set({ internalMovements: [] }),

      applyRequisitionMetricsToProviders: (metricsList) => {
        set((state) => {
          const metricsMap = new Map(metricsList.map(m => [m.providerId, m]));
          const currentPeriod = state.periodDays || 30;

          const updatedProviders = state.providers.map(p => {
            const m = metricsMap.get(p.providerId);
            if (!m) return p;
            return {
              ...p,
              leadTimeDays: m.avgLeadTimeDays > 0 ? m.avgLeadTimeDays : (p.leadTimeDays || 7),
              leadTimeMinDays: m.minLeadTimeDays > 0 ? m.minLeadTimeDays : (p.leadTimeMinDays || 1),
              leadTimeMaxDays: m.maxLeadTimeDays > 0 ? m.maxLeadTimeDays : (p.leadTimeMaxDays || 14),
              leadTimeVarianceDays: m.leadTimeVarianceDays !== undefined ? m.leadTimeVarianceDays : (p.leadTimeVarianceDays || 13),
              minOrderAmount: m.minOrderAmount > 0 ? m.minOrderAmount : (p.minOrderAmount || 5000),
              avgOrderAmount: m.avgOrderAmount > 0 ? m.avgOrderAmount : (p.avgOrderAmount || 10000),
              maxOrderAmount: m.maxOrderAmount > 0 ? m.maxOrderAmount : (p.maxOrderAmount || 25000),
              minUnits: m.minOrderUnits > 0 ? m.minOrderUnits : (p.minUnits || 1),
              avgUnits: m.avgOrderUnits > 0 ? m.avgOrderUnits : (p.avgUnits || 10),
              maxUnits: m.maxOrderUnits > 0 ? m.maxOrderUnits : (p.maxUnits || 50),
              ordersAnalyzedCount: (p.ordersAnalyzedCount || 0) + m.foliosCount
            };
          });

          // Actualizar tiempos de entrega y puntos de reorden en artículos correspondientes
          const updatedRecords = state.inventoryRecords.map(r => {
            const m = metricsMap.get(r.provider);
            if (!m || m.avgLeadTimeDays <= 0) return r;
            const newLt = m.avgLeadTimeDays;
            const newMetrics = calculateInventoryMetrics(getSalesExits(r), newLt, currentPeriod);
            return {
              ...r,
              leadTimeDays: newLt,
              ...newMetrics
            };
          });

          return {
            providers: updatedProviders,
            inventoryRecords: updatedRecords
          };
        });
      },

      addWarehouse: (wh) => {
        set((state) => {
          if (state.warehouses.some(w => w.id === wh.id)) return state;
          return { warehouses: [...state.warehouses, wh] };
        });
      },

      assignArticleWarehouse: (articleIds, warehouseId, rackLocation) => {
        const idSet = new Set(articleIds);
        set((state) => ({
          inventoryRecords: state.inventoryRecords.map(r => {
            if (idSet.has(r.id)) {
              return {
                ...r,
                warehouseId,
                rackLocation: rackLocation !== undefined ? rackLocation : r.rackLocation
              };
            }
            return r;
          })
        }));
      },

      autoCategorizeAdministrativeCodes: () => {
        let count = 0;
        set((state) => {
          const updated = state.inventoryRecords.map((r) => {
            if (r.warehouseId === 'ADMINISTRATIVO') return r;
            if (isAdministrativeCode(r.id, r.description)) {
              count++;
              return { ...r, warehouseId: 'ADMINISTRATIVO' };
            }
            return r;
          });
          return {
            warehouses: ensureDefaultWarehouses(state.warehouses),
            inventoryRecords: updated
          };
        });
        return count;
      },
      
      addToCart: (item) => set(state => {
        const existingIndex = state.cartItems.findIndex(i => i.id === item.id);
        if (existingIndex >= 0) {
          const newCart = [...state.cartItems];
          newCart[existingIndex] = item;
          return { cartItems: newCart };
        }
        return { cartItems: [...state.cartItems, item] };
      }),

      removeFromCart: (id) => set(state => ({
        cartItems: state.cartItems.filter(i => i.id !== id)
      })),

      clearCartProvider: (provider) => set(state => ({
        cartItems: state.cartItems.filter(i => i.provider !== provider)
      })),

      smartFillProviderOrder: (providerId) => {
        const state = get();
        const provider = state.providers.find(p => p.providerId === providerId);
        if (!provider) return;

        const minAmount = provider.minOrderAmount || 0;
        const minUnits = provider.minUnits || 0;
        const currentProviderItems = state.cartItems.filter(i => i.provider === providerId);
        const currentTotal = currentProviderItems.reduce((acc, i) => acc + (i.quantityToOrder * i.unitCost), 0);
        const currentPieces = currentProviderItems.reduce((acc, i) => acc + i.quantityToOrder, 0);

        if (currentTotal >= minAmount && currentPieces >= minUnits) return;

        let deficitAmount = Math.max(0, minAmount - currentTotal);
        let deficitPieces = Math.max(0, minUnits - currentPieces);

        // Buscar artículos del mismo proveedor con alta rotación (Clase A o B), con costo válido y sin estatus descontinuado
        const eligibleItems = state.inventoryRecords
          .filter(r => 
            r.provider === providerId && 
            (r.abcCategory === 'A' || r.abcCategory === 'B') &&
            (r.unitCost || 0) > 0 &&
            r.codeStatus !== '@' &&
            r.codeStatus !== '*' &&
            r.codeStatus !== 'T'
          )
          .sort((a, b) => (a.daysOfInventory || 0) - (b.daysOfInventory || 0));

        const updatedCart = [...state.cartItems];

        for (const item of eligibleItems) {
          if (deficitAmount <= 0 && deficitPieces <= 0) break;
          const cost = item.unitCost > 0 ? item.unitCost : 50;
          const currentStock = getEffectiveStock(item);
          const maxAllowed = Math.max(1, (item.maxStock || 10) - currentStock);
          const unitsForAmount = deficitAmount > 0 ? Math.ceil(deficitAmount / cost) : 0;
          const neededUnits = Math.min(maxAllowed, Math.max(unitsForAmount, deficitPieces, 1));

          if (neededUnits > 0) {
            const existingIdx = updatedCart.findIndex(c => c.id === item.id);
            if (existingIdx >= 0) {
              updatedCart[existingIdx].quantityToOrder += neededUnits;
            } else {
              updatedCart.push({
                id: item.id,
                provider: providerId,
                description: item.description,
                quantityToOrder: neededUnits,
                unitCost: cost,
                reorderPoint: item.reorderPoint,
                currentStock,
                codeStatus: item.codeStatus,
                abcCategory: item.abcCategory
              });
            }
            deficitAmount -= (neededUnits * cost);
            deficitPieces -= neededUnits;
          }
        }

        set({ cartItems: updatedCart });
      },

      processRawData: (initial, entries, exits) => {
        const recordsMap = new Map<string, InventoryRecord>();

        const getRecord = (row: any): InventoryRecord => {
          const normRow: any = {};
          for (const key in row) normRow[key.toUpperCase()] = row[key];
          const id = normRow.CLAVE || normRow.CODIGO || normRow.ID || 'DESCONOCIDO';
          const desc = normRow.DESCRIPCIÓN || normRow.DESCRIPCION || normRow.DESCRIPTION || 'Sin Descripción';
          
          if (!recordsMap.has(id)) {
            recordsMap.set(id, {
              id,
              description: desc,
              provider: extractProvider(id),
              initialStock: 0,
              entries: 0,
              exits: 0,
              salesExits: 0,
              transferExits: 0,
              otherExits: 0,
              theoreticalStock: 0,
              physicalStock: null,
              leadTimeDays: 7,
              maxStock: 0,
              minStock: 0,
              reorderPoint: 0,
              safetyStock: 0,
              rotation: 0,
              unitCost: Number(normRow.COSTO) || Number(normRow.PRECIO) || 0,
              abcCategory: null
            });
          }
          return recordsMap.get(id)!;
        };

        initial.forEach(row => {
          const rec = getRecord(row);
          rec.initialStock = (rec.initialStock || 0) + (Number(row.CANTIDAD || row.EXISTENCIA) || 0);
        });
        entries.forEach(row => {
          const rec = getRecord(row);
          rec.entries = (rec.entries || 0) + (Number(row.CANTIDAD) || 0);
        });
        exits.forEach(row => {
          const rec = getRecord(row);
          const qty = Number(row.CANTIDAD) || 0;
          rec.exits = (rec.exits || 0) + qty;

          // Clasificar tipo de salida: Venta (Factura) vs Traspaso vs Otros
          const doc = String(row.documentType || row['TIPO DOCUMENTO'] || row.TIPO || '').trim().toUpperCase();
          const dest = String(row.destination || row.DESTINO || '').trim();
          let exitType = row.exitType;
          if (!exitType) {
            if (doc.includes('TRANSF') || doc.includes('TRASPASO') || (!doc && dest !== '')) {
              exitType = 'TRANSFER';
            } else if (doc.includes('FABRICACION') || doc.includes('DEV') || doc.includes('VALE')) {
              exitType = 'OTHER';
            } else {
              exitType = 'SALE';
            }
          }

          if (exitType === 'TRANSFER') {
            rec.transferExits = (rec.transferExits || 0) + qty;
          } else if (exitType === 'OTHER') {
            rec.otherExits = (rec.otherExits || 0) + qty;
          } else {
            rec.salesExits = (rec.salesExits || 0) + qty;
          }
        });

        const currentPeriod = get().periodDays || 30;
        const finalRecords = Array.from(recordsMap.values()).map(rec => {
          rec.theoreticalStock = computeTheoreticalStock(rec.initialStock || 0, rec.entries || 0, rec.exits || 0);
          const sales = rec.salesExits || 0;
          rec.annualSalesUnits = sales;
          rec.avgDailyDemand = +(sales / currentPeriod).toFixed(2);
          rec.rotation = (rec.theoreticalStock || 0) > 0 ? +(sales / rec.theoreticalStock).toFixed(2) : (sales > 0 ? sales : 0);
          const metrics = calculateInventoryMetrics(sales, rec.leadTimeDays, currentPeriod);
          return { ...rec, ...metrics };
        });

        set({ inventoryRecords: finalRecords });
        const currentRates = getStoredExchangeRates();
        void calculateAbcWorker(finalRecords, currentRates)
          .then((abcRecords) => set({ inventoryRecords: abcRecords }))
          .catch((err) => {
            console.warn('[useAnalyzerStore] Fallback ABC sync:', err);
            set({ inventoryRecords: performAbcAnalysis(finalRecords, currentRates) });
          });
      },

      saveAnalyzerToCloud: async () => {
        set({ syncStatus: 'saving' });
        try {
          const state = get();
          const payload = {
            inventoryRecords: state.inventoryRecords,
            providers: state.providers,
            warehouses: state.warehouses,
            cartItems: state.cartItems,
            periodDays: state.periodDays,
            updated_at: new Date().toISOString()
          };
          if (supabase) {
            const { error } = await supabase
              .from('layout_state')
              .upsert({ id: 'analyzer-state', state: payload });
            if (error) throw error;
            set({ syncStatus: 'saved' });
          } else {
            set({ syncStatus: 'error' });
          }
        } catch (e) {
          console.error(e);
          set({ syncStatus: 'error' });
        }
      },

      loadAnalyzerFromCloud: async () => {
        try {
          if (supabase) {
            const { data, error } = await supabase
              .from('layout_state')
              .select('state')
              .eq('id', 'analyzer-state')
              .single();
            if (error && error.code !== 'PGRST116') throw error;
            if (data && data.state) {
              const remoteRecords = data.state.inventoryRecords || [];
              const remoteProviders = data.state.providers || [];
              const minRecs = (data.state.datasetScope === 'FULL_CATALOG') ? 50000 : 3000;
              const minProvs = (data.state.datasetScope === 'FULL_CATALOG') ? 100 : 10;
              set((prev) => ({ 
                inventoryRecords: remoteRecords.length >= minRecs ? remoteRecords : prev.inventoryRecords,
                providers: remoteProviders.length >= minProvs ? remoteProviders : prev.providers,
                warehouses: ensureDefaultWarehouses(data.state.warehouses),
                cartItems: data.state.cartItems || [],
                periodDays: data.state.periodDays || 30,
                datasetScope: data.state.datasetScope || prev.datasetScope
              }));
            }
          }
        } catch (e) {
          console.error(e);
        }
      }
    }),
    {
      name: 'wms-analyzer-storage',
      partialize: (state) => ({
        cartItems: state.cartItems,
        warehouses: state.warehouses,
        periodDays: state.periodDays,
        datasetScope: state.datasetScope,
        requisitions: state.requisitions,
      }),
      onRehydrateStorage: () => (state) => {
        if (state) {
          state.warehouses = ensureDefaultWarehouses(state.warehouses);
        }
      }
    }
  )
);
