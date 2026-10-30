export interface CodeStatusInfo {
  code: string;
  label: string;
  observations: string;
  badgeBg: string;
  badgeText: string;
  badgeBorder: string;
  severity: 'purple' | 'amber' | 'blue' | 'rose' | 'orange' | 'emerald' | 'gray';
  allowedToSell?: boolean;
  allowedToEntry?: boolean;
  requiresAuthorization?: boolean;
  blockMovements?: boolean;
}

export const CODE_STATUS_DEFINITIONS: Record<string, CodeStatusInfo> = {
  '?': {
    code: '?',
    label: 'Producto que surte otro proveedor',
    observations: 'Se pueden vender y dar entrada salvo previa solicitud a Blanca',
    badgeBg: 'bg-purple-100 text-purple-900',
    badgeText: 'text-purple-800',
    badgeBorder: 'border-purple-300',
    severity: 'purple',
    allowedToSell: true,
    allowedToEntry: true,
    requiresAuthorization: true
  },
  '¿': {
    code: '¿',
    label: 'Equipos en proveedor (solo para emergencia)',
    observations: 'Se pueden vender y dar entrada bajo pedido',
    badgeBg: 'bg-amber-100 text-amber-900',
    badgeText: 'text-amber-800',
    badgeBorder: 'border-amber-300',
    severity: 'amber',
    allowedToSell: true,
    allowedToEntry: true
  },
  '{': {
    code: '{',
    label: 'Artículo con Existencia en clave de Modelo anterior',
    observations: 'Se debe vender el modelo anterior o pedir clave de autorización para vender el nuevo',
    badgeBg: 'bg-blue-100 text-blue-900',
    badgeText: 'text-blue-800',
    badgeBorder: 'border-blue-300',
    severity: 'blue',
    requiresAuthorization: true
  },
  '}': {
    code: '}',
    label: 'Clave de Modelo anterior con reemplazo activo',
    observations: 'Prioridad de venta sobre el modelo nuevo; agotar existencia antes de surtir nuevo',
    badgeBg: 'bg-indigo-100 text-indigo-900',
    badgeText: 'text-indigo-800',
    badgeBorder: 'border-indigo-300',
    severity: 'blue',
    allowedToSell: true
  },
  '@': {
    code: '@',
    label: 'Sin existencia en Edison',
    observations: 'No se DEBEN hacer movimientos de ningún tipo',
    badgeBg: 'bg-rose-100 text-rose-900',
    badgeText: 'text-rose-800',
    badgeBorder: 'border-rose-400 font-bold',
    severity: 'rose',
    blockMovements: true,
    allowedToSell: false,
    allowedToEntry: false
  },
  '*': {
    code: '*',
    label: 'Descontinuado con proveedor (con existencia en Edison)',
    observations: 'No se DEBE dar EM. Se puede Vender',
    badgeBg: 'bg-orange-100 text-orange-900',
    badgeText: 'text-orange-800',
    badgeBorder: 'border-orange-300',
    severity: 'orange',
    allowedToSell: true,
    allowedToEntry: false
  },
  '#': {
    code: '#',
    label: 'Equipos armados por Edison',
    observations: 'Equipos que no existen en Edison (Edison los arma)',
    badgeBg: 'bg-emerald-100 text-emerald-900',
    badgeText: 'text-emerald-800',
    badgeBorder: 'border-emerald-300',
    severity: 'emerald'
  },
  'T': {
    code: 'T',
    label: 'Título de lista de precios',
    observations: 'Son los artículos que funcionan como títulos de la lista de precios',
    badgeBg: 'bg-slate-200 text-slate-800',
    badgeText: 'text-slate-700',
    badgeBorder: 'border-slate-300',
    severity: 'gray'
  },
  'G': {
    code: 'G',
    label: 'Guiones de catálogo',
    observations: 'Guiones separadores en el catálogo',
    badgeBg: 'bg-zinc-200 text-zinc-800',
    badgeText: 'text-zinc-700',
    badgeBorder: 'border-zinc-300',
    severity: 'gray'
  }
};

export type WarehouseType = 'REFACCIONES' | 'BODEGA' | 'FERRETERIA' | 'TALLER' | 'GENERAL';

export const WAREHOUSE_TYPE_LABELS: Record<WarehouseType, { label: string; badgeClass: string; icon: string }> = {
  'REFACCIONES': { label: 'Refacciones', badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-300', icon: '⚙️' },
  'BODEGA': { label: 'Bodega (Maquinaria)', badgeClass: 'bg-blue-100 text-blue-800 border-blue-300', icon: '📦' },
  'FERRETERIA': { label: 'Ferretería', badgeClass: 'bg-amber-100 text-amber-800 border-amber-300', icon: '🔧' },
  'TALLER': { label: 'Taller / Ensamble', badgeClass: 'bg-purple-100 text-purple-800 border-purple-300', icon: '🛠️' },
  'GENERAL': { label: 'General', badgeClass: 'bg-slate-100 text-slate-800 border-slate-300', icon: '📁' }
};

/**
 * Determina el tipo de almacén para un artículo basado en su departamento,
 * letra de almacén (A, B, C, D) o palabras clave de categoría/descripción.
 */
export function getWarehouseType(art: {
  dpto?: string;
  almacenCode?: string;
  category?: string;
  description?: string;
  warehouseType?: WarehouseType;
}): WarehouseType {
  if (art.warehouseType && art.warehouseType !== 'GENERAL') {
    return art.warehouseType;
  }

  const dptoUpper = (art.dpto || '').trim().toUpperCase();
  const almUpper = (art.almacenCode || '').trim().toUpperCase();
  const catUpper = (art.category || '').trim().toUpperCase();
  const descUpper = (art.description || '').trim().toUpperCase();

  // 1. Dpto o Almacén C directo
  if (dptoUpper === 'REFACCIONES' || almUpper === 'C') {
    return 'REFACCIONES';
  }
  if (dptoUpper === 'TALLER' || almUpper === 'D') {
    return 'TALLER';
  }
  if (dptoUpper === 'MAQUINARIA' || almUpper === 'B') {
    return 'BODEGA';
  }
  if (almUpper === 'A') {
    return 'FERRETERIA';
  }

  // 2. Por palabras clave en categoría o descripción
  const isRefac = /REFAC|REPUEST|BALERO|SELLO|RETEN|EMPAQUE|TORNILL|KIT DE SELLO|PIEZA/i.test(catUpper + ' ' + descUpper);
  if (isRefac) return 'REFACCIONES';

  const isFerre = /FERRET|HERRAMIENTA|DISCO|SOLDADUR|ELECTRODO|CONEXION|CODO|NIPLE|TUBO|CABLE|CINTA|ABRAZADER/i.test(catUpper + ' ' + descUpper);
  if (isFerre) return 'FERRETERIA';

  const isBodega = /BOMBA|MOTOR|MOLINO|EQUIPO|GENERADOR|PLANTA|COMPRESOR|MAQUIN|ELECTROBOMBA|MOTOBOMBA/i.test(catUpper + ' ' + descUpper);
  if (isBodega) return 'BODEGA';

  return 'GENERAL';
}

/**
 * Configuración de Sucursales y Bodegas
 * Novopark pertenece a Celaya como bodega
 */
export interface BranchWarehouseGroup {
  id: string;
  name: string;
  counterKey: string;     // Columna del mostrador/sucursal principal
  warehouseKey: string;   // Columna de la bodega vinculada
  warehouseName: string;  // Nombre descriptivo de la bodega
}

export const SUCURSALES_CONFIG: BranchWarehouseGroup[] = [
  {
    id: 'CELAYA',
    name: 'Sucursal Celaya',
    counterKey: 'CELAYA',
    warehouseKey: 'NOVOPARK',
    warehouseName: 'Bodega Novopark'
  },
  {
    id: 'LEON',
    name: 'Sucursal León',
    counterKey: 'LEON',
    warehouseKey: 'BODEGA LEON',
    warehouseName: 'Bodega León'
  },
  {
    id: 'QRO',
    name: 'Sucursal Querétaro',
    counterKey: 'QRO',
    warehouseKey: 'BODEGA QRO',
    warehouseName: 'Bodega Querétaro'
  }
];
