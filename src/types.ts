export type MaterialStatus = 'ACTIVE' | 'SLOW' | 'DAMAGED' | 'OFFLINE' | 'SCRAP' | 'FLAG_AUDIT_NEGATIVE';

export interface Article {
  id: string; // CLAVE
  status: MaterialStatus; // Derived from rules or user input
  codeStatus?: string; // Estatus del ERP: '?' | '¿' | '{' | '@' | '*' | '#' | 'T' | 'G'
  codeStatusDesc?: string; // Descripción del estatus
  codeStatusObs?: string; // Observaciones del estatus
  description: string;
  provider?: string;
  category?: string;
  materialType?: string;
  warehouseType?: 'REFACCIONES' | 'BODEGA' | 'FERRETERIA' | 'TALLER' | 'GENERAL';
  almacenCode?: string; // Letra de almacén 'A' | 'B' | 'C' | 'D'
  dpto?: string; // 'REFACCIONES' | 'MAQUINARIA' | 'TITULOS' | 'GUIONES' | 'TALLER'
  stock: Record<string, number>; // CELAYA, LEON, QRO, NOVOPARK, BODEGA LEON, BODEGA QRO, EXISTENCIA
  lastRevision?: string;
  auditFlags?: string[];
  weight?: number;
  satCode?: string;
  cartaPorte?: string;
  unit?: string;
  cost?: number;
  unitCost?: number;
  currencySale?: 'MN' | 'US' | 'EU' | string;
  currencyCost?: 'MN' | 'US' | 'EU' | string;
  providerSku?: string;
  prices?: {
    a?: number;
    b?: number;
    c?: number;
    d?: number;
    e?: number;
    f?: number;
  };
}

export interface ArticleImage {
  id: string;
  url: string; // Base64 data URL (WebP/JPEG optimizado)
  originalUrl?: string; // Imagen original antes de quitar fondo
  hasBgRemoved?: boolean;
  caption?: string;
  createdAt: string;
  sizeBytes?: number;
}

export interface PhysicalAuditEntry {
  id: string;
  date: string;
  countedQuantity: number;
  theoreticalQuantity: number;
  difference: number;
  operator: string;
  notes?: string;
  branchName?: string;
}

export interface PhysicalAuditRecord {
  lastCountedQuantity: number;
  theoreticalQuantity: number;
  difference: number;
  lastCountedAt: string;
  countedBy: string;
  notes?: string;
  history?: PhysicalAuditEntry[];
}

export interface ArticleMetadata {
  article_id: string;
  notes?: string;
  dimensions?: string; // ej: "3/4 pulg x 2 pulg" o "12mm x 50mm"
  technical_details?: Record<string, any>;
  physical_audit?: PhysicalAuditRecord; // Conteo físico registrado sin alterar teórico
  substitute_article_id?: string; // Clave del artículo nuevo o reemplazo
  substitute_notes?: string; // Nota explicativa del reemplazo
  images: ArticleImage[]; // Hasta 5 imágenes
  created_at?: string;
  updated_at?: string;
  updated_by?: string;
  syncStatus?: 'SYNCED' | 'PENDING' | 'ERROR';
  syncedAt?: string;
  lastSyncError?: string;
}

export interface CellItem {
  id: string;
  articleId: string;
  quantity: number; // Existencia teórica del sistema
  systemQuantity?: number; // Teórico explícito
  physicalQuantity?: number; // Conteo físico registrado en bodega
  notes?: string;
  registeredAt?: string; // Fecha de registro/conteo físico
  boxId?: string; // Clave o ID de la caja/gaveta (ej. 'CAJA-1', 'GAVETA-A')
  boxName?: string; // Nombre de la caja (ej. 'Caja 1', 'Caja Tornillos')
  subSlot?: 'A' | 'B' | string; // Para celdas divididas en dos ('A' = Izq/Arriba, 'B' = Der/Abajo)
}

export interface CellLayoutNode {
  id: string; // ID único de la ranura o nodo (ej. 'A1.1', 'B', 'root')
  name?: string; // Etiqueta descriptiva (ej. 'A1.1', 'Gaveta Sup Izq', 'Sueltos')
  type: 'split' | 'slot'; // 'split' = divisor; 'slot' = ranura final para piezas/cajas
  direction?: 'vertical' | 'horizontal'; // Dirección si type === 'split'
  ratio?: number[]; // Proporciones relativas (ej. [3, 2] o [1, 1, 1])
  children?: CellLayoutNode[]; // Nodos hijos si type === 'split'
  color?: string; // Color opcional
}

export interface Cell {
  id: string;
  row: number;
  col: number;
  articleId: string | null; // Keep for backward compatibility or simple mode
  quantity: number;
  systemQuantity?: number;
  physicalQuantity?: number;
  items?: CellItem[]; // For multiple subdivisions
  notes?: string;
  registeredAt?: string;
  colSpan?: number;
  rowSpan?: number;
  isMergedChild?: boolean;
  mergedParentId?: string;
  splitType?: 'none' | 'vertical' | 'horizontal' | 'custom'; // Soporta 'custom' para layouts compuestos
  subdivisions?: number; // Cantidad de ranuras
  layoutTree?: CellLayoutNode; // Árbol de divisiones compuestas/anidadas
  disabled?: boolean; // Indica si la celda ha sido eliminada o desactivada del rack
}


export interface Rack {
  id: string;
  name: string; // e.g. "RACK-01"
  x: number;
  y: number;
  rotation: number;
  width: number; // Width of rack (e.g. 200cm)
  depth: number; // Depth of rack (e.g. 60cm)
  height: number; // Total height
  rows: number;
  cols: number;
  color?: string; // Optional custom color
  isLocked?: boolean;
  cells: Cell[];
  notes?: string;
}

export interface Area {
  id: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
  isLocked?: boolean;
  racks: Rack[];
}

export interface Room {
  id: string;
  name: string;
  level?: number; // 0 = PB, 1 = PA, etc
  x: number;
  y: number;
  width: number;
  height: number;
  color?: string;
  isLocked?: boolean;
  areas: Area[];
  racks: Rack[]; // Racks not in specific areas but in the room
}

export interface Branch {
  id: string;
  name: string;
  width: number;
  height: number;
  rooms: Room[];
}

export type UserRole = 'ADMIN' | 'ALMACEN' | 'VENTAS' | null;

export type ViewMode = 'DEFAULT' | 'HEATMAP' | 'EMPTY' | 'UNKNOWN' | 'DISABLED';

export interface LayoutState {
  branches: Branch[];
  activeBranchId: string | null;
  activeRoomId: string | null;
  activeRackId: string | null;
  activeLevel: number;
  selectedShapeId: string | null;
  articles: Article[];
  searchQuery: string;
  isEditMode: boolean;
  currentUserRole: UserRole;
  userBranchScope: string | null;
  viewMode: ViewMode;

  // Inspección de artículo en Rack y navegación multilocación
  targetInspectionArticleId?: string | null;
  targetInspectionCell?: { row: number; col: number } | null;
  targetArticleLocations?: Array<{
    rackId: string;
    rackName: string;
    roomName: string;
    roomId: string;
    roomLevel: number;
    branchId: string;
    cellRow: number;
    cellCol: number;
    quantity: number;
    locationLabel: string;
  }>;
  targetLocationIndex?: number;
  approvedMultiLocations?: Record<string, { approvedAt: string; approvedBy?: string }>;
  isCloudLoading?: boolean;
}

export interface MonthlySalesRecord {
  month: string; // YYYY-MM
  sales: number;
}

export interface ProviderClauses {
  providerId: string;
  name: string;
  legalName?: string;
  manager?: string; // Encargado: PAOLA, BODEGA, ALMACEN, REFACCIONES
  priceListRange?: string;
  itemCount?: number;
  totalValueStock?: number;
  totalAnnualSales?: number;
  minOrderAmount: number; // Monto mínimo en dinero (MOV)
  avgOrderAmount?: number; // Monto promedio por pedido analizado
  maxOrderAmount?: number; // Monto máximo registrado por pedido
  minUnits: number; // Piezas mínimas (MOQ)
  avgUnits?: number; // Piezas promedio por pedido analizado
  maxUnits?: number; // Piezas máximas registradas por pedido
  leadTimeDays: number; // Tiempo promedio de entrega
  leadTimeMinDays?: number; // Tiempo mínimo de entrega (días)
  leadTimeMaxDays?: number; // Tiempo máximo de entrega (días)
  leadTimeVarianceDays?: number; // Variación / Rango (max - min) en días
  ordersAnalyzedCount?: number; // Cantidad de pedidos/entregas analizados
  lastEntryDate?: string; // Fecha de última entrega registrada
  orderFrequencyDays?: number; // Frecuencia de pedido
  allowedOrderDays?: number[]; // [1=Lunes, 3=Miércoles, etc.]
  creditDays?: number; // Días de crédito
  freeShippingAmount?: number; // Monto para flete gratis
  packMultiple?: number; // Múltiplo de empaque / lote mínimo
  notes?: string;
  skusInRisk?: number;
  negativeSkus?: number;
}

export interface WarehouseArea {
  id: string;
  name: string;
  description?: string;
  color?: string;
}

export interface InventoryRecord {
  id: string; // CLAVE
  description: string;
  provider: string; // Extracted provider code
  providerName?: string;
  category?: string;
  warehouseId?: string; // 'REFACCIONES' | 'ALMACEN' | 'FERRETERIA' | custom
  rackLocation?: string; // ej. 'RACK-01-A'
  
  initialStock: number;
  entries: number;
  exits: number;
  salesExits?: number; // Salidas por Factura / Venta real (base para rotación y ABC)
  transferExits?: number; // Salidas por Traspaso entre sucursales
  otherExits?: number; // Otras salidas (fabricación, dev. compras, vales)
  theoreticalStock: number;
  physicalStock: number | null; // Current audited stock
  
  stockByBranch?: {
    CELAYA?: number;
    LEON?: number;
    QUERETARO?: number;
    NOVOPARK?: number;
    BODEGA_LEON?: number;
    BODEGA_QRO?: number;
  };
  lastRevision?: string;
  
  leadTimeDays: number;
  safetyStock: number;
  reorderPoint: number;
  minStock: number;
  maxStock: number;
  rotation: number;
  daysOfInventory?: number;
  
  unitCost: number;
  unitPrice?: number;
  currencyCost?: string;
  currencySale?: string;
  annualSalesUnits?: number;
  avgDailyDemand?: number;
  
  abcCategory: 'A' | 'B' | 'C' | null;
  stockStatus?: 'OUT_OF_STOCK' | 'CRITICAL' | 'REORDER' | 'OPTIMAL' | 'OVERSTOCK';
  auditStatus?: 'SALDO NEGATIVO' | 'REORDENAR' | 'EXCESO' | 'OK' | string;
  codeStatus?: string;
  weight?: number;
  satCode?: string;
  cartaPorte?: string;
  prices?: {
    a?: number;
    b?: number;
    c?: number;
    d?: number;
    e?: number;
    f?: number;
  };
  monthlySales?: MonthlySalesRecord[];
}

export interface RawDataRow {
  [key: string]: any;
  Clave?: string;
  Codigo?: string;
  ID?: string;
  Descripción?: string;
  Descripcion?: string;
  Cantidad?: number;
  Existencia?: number;
  Costo?: number;
  Precio?: number;
  exitType?: 'SALE' | 'TRANSFER' | 'OTHER';
  documentType?: string;
  destination?: string;
}

export interface ProviderConstraint {
  minVolume: number;
  minCost: number;
}

export interface CartItem {
  id: string;
  provider: string;
  description: string;
  quantityToOrder: number;
  unitCost: number;
  reorderPoint?: number;
  currentStock?: number;
  codeStatus?: string;
  codeStatusDesc?: string;
  codeStatusObs?: string;
  abcCategory?: 'A' | 'B' | 'C' | null;
}

export interface RequisitionRecord {
  id: string;
  cxpd?: string | number;
  cxpid?: string | number;
  folio: string | number;
  serie: string; // 'C' | 'L' | 'Q' | 'S' | string
  articleId: string; // CLAVE
  description: string;
  soldQty?: number; // VENDIDA
  proposedQty: number; // PROPUESTA
  authorizedQty: number; // AUTORIZADA
  stockAtOrder?: number; // EXISTENCIA
  backorderQty: number; // BACKORDER
  unitCost: number; // COSTO UNITARIO
  subtotal: number; // SUBTOTAL
  tax?: number; // IVA
  total: number; // TOTAL
  date: string; // YYYY-MM-DD
  providerId: string;
  providerName?: string;
  
  clientBackorder?: number; // BACKORDER histórico o acumulado en ERP
  erpStatus?: string; // 'Cancelada' | 'Pedida' | 'Revisada' | string
  
  // Análisis contra Kardex / Entradas
  kardexEntryDate?: string;
  receivedQty?: number;
  leadTimeDays?: number;
  fillRatePercent?: number;
  deliveryStatus?: 'DELIVERED' | 'PARTIAL' | 'BACKORDER_PENDING' | 'CANCELLED';
}

export interface ProviderRequisitionMetrics {
  providerId: string;
  providerName: string;
  foliosCount: number;
  skusCount: number;
  authorizedPieces: number;
  receivedPieces: number;
  backorderPieces: number;
  fillRatePercent: number;
  totalSubtotal: number;
  
  // Lead Time Real observado
  avgLeadTimeDays: number;
  minLeadTimeDays: number;
  maxLeadTimeDays: number;
  leadTimeVarianceDays: number;
  
  // Pedido Mínimo Real observado (MOV & MOQ)
  minOrderAmount: number;
  avgOrderAmount: number;
  maxOrderAmount: number;
  minOrderUnits: number;
  avgOrderUnits: number;
  maxOrderUnits: number;
  
  // Comparativa contra cláusula actual
  clauseLeadTime?: number;
  clauseMinAmount?: number;
  clauseMinUnits?: number;
}

export interface InternalMovementRecord {
  id: string;
  referencia: string | number;
  serie: string;
  documento: string; // e.g. 'ENTRADA A FABRICACION', 'SALIDA A TALLER'
  agente: string;
  articleId: string; // CLAVE
  description: string;
  cantidad: number;
  fecha: string; // YYYY-MM-DD
  destino?: string;
  movementDirection: 'SALIDA_ALMACEN' | 'ENTRADA_ALMACEN';
  reconciliationStatus: 'MATCHED_IN_KARDEX' | 'UNMATCHED_NEW';
  matchConfidence?: 'EXACT_FOLIO' | 'EXACT_DATE_QTY' | 'APPROX_DATE' | 'NONE';
  matchedKardexFolio?: string;
  matchedKardexDate?: string;
  reconciliationNotes?: string;
}

export interface InternalMovementsSummary {
  totalRows: number;
  totalPieces: number;
  matchedCount: number;
  matchedPieces: number;
  unmatchedCount: number;
  unmatchedPieces: number;
  exitsCount: number;
  entriesCount: number;
}

export interface PendingRackDiff {
  id: string;
  name: string;
  branchName: string;
  roomName: string;
  areaName?: string;
  changeType: 'MOVED' | 'PROPERTIES' | 'ADDED' | 'CELLS_MODIFIED' | 'METADATA_SYNC';
  details: string;
}

export interface PendingCellDiff {
  rackId: string;
  rackName: string;
  branchName: string;
  roomName: string;
  areaName?: string;
  row: number;
  col: number;
  barcodeLocation?: string;
  articleId: string;
  articleDescription?: string;
  previousQty: number;
  newQty: number;
  diffQty: number;
  changeType: 'QTY_CHANGED' | 'ITEM_ADDED' | 'ITEM_REMOVED' | 'SUBDIVIDED_BOX';
  boxName?: string;
  subSlot?: string;
  details: string;
}

export interface PendingSyncAnalysis {
  hasPendingLocalChanges: boolean;
  syncStatus: 'idle' | 'saving' | 'saved' | 'error';
  isCloudLoading?: boolean;
  lastSyncError: string | null;
  lastLoadedUpdatedAt: string | null;
  modifiedRacks: PendingRackDiff[];
  pendingCellDiffs?: PendingCellDiff[];
  offlineTxCount: number;
  offlineTransactions: any[];
  isIdenticalToBaseline: boolean;
  totalArticlesCount: number;
  totalRacksCount: number;
  totalCellsCount: number;
  totalBranchesCount: number;
}

export type LogLevel = 'DEBUG' | 'INFO' | 'WARN' | 'ERROR' | 'FATAL';

export interface SystemLog {
  id?: string;
  created_at?: string;
  level: LogLevel;
  module: string;
  message: string;
  stack?: string;
  context?: Record<string, any>;
  fingerprint?: string;
  branch_id?: string;
  user_id?: string;
  resolved?: boolean;
  resolved_at?: string;
  resolved_by?: string;
}



