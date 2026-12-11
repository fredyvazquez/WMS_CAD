import React, { useState } from 'react';
import { 
  X, Settings, Map, List, ClipboardCheck, History, 
  ShieldAlert, Calculator, Clock, Package, Activity, 
  ScanBarcode, CloudUpload, Download, Smartphone, 
  Check, RotateCcw, Sparkles, SlidersHorizontal, Box,
  ShieldCheck, KeyRound, Lock, MessageSquare, Database,
  RefreshCw
} from 'lucide-react';
import { UserRoleAreaMatrix } from './UserRoleAreaMatrix';
import { AdminPasswordRequestsView, ChangeMyPasswordView } from './PasswordManagementModal';
import { WhatsAppSettingsPanel } from './WhatsAppSettingsPanel';
import { useModalClose } from '../hooks/useModalClose';

export interface ModuleConfig {
  // Módulos / Vistas
  layout: boolean;        // Plano 2D CAD & Editor de Racks
  inventory: boolean;     // Inventario Físico
  count: boolean;         // Conteo Diario y Cuadre
  kardex: boolean;        // Kardex Transaccional
  findings: boolean;      // Centro de Hallazgos y Auditoría
  specialAudit: boolean;  // Valles Negativos & Pedidos Especiales
  timeline: boolean;      // Línea del Tiempo Piso Cero
  data: boolean;          // Catálogo Maestro
  analyzer: boolean;      // Analítica de Demanda & ABC
  scanner: boolean;       // Modo Pistola / Escáner
  erpBridge: boolean;     // Enlace ERP & Comparativa (Solo Lectura)
  discrepancies: boolean; // Discrepancias Físicas
  cloudReload: boolean;   // Recarga de Datos desde la Nube

  // Botones y Herramientas de la Barra
  cloudActions: boolean;  // Guardar y Cargar desde la Nube (CloudUpload / CloudDownload)
  jsonActions: boolean;   // Descargar y Restaurar Respaldo JSON (Download / Upload)
  apkDownload: boolean;   // Descarga de App Android APK
}

export const DEFAULT_MODULE_CONFIG: ModuleConfig = {
  layout: true,
  inventory: true,
  count: true,
  kardex: true,
  findings: true,
  specialAudit: true,
  timeline: true,
  data: true,
  analyzer: true,
  scanner: false,
  erpBridge: false, // Deshabilitado por defecto hasta que el usuario lo active
  discrepancies: true,
  cloudReload: true,
  cloudActions: true,
  jsonActions: true,
  apkDownload: true,
};

const STORAGE_KEY = 'wms_module_settings_v1';

export function getStoredModuleConfig(): ModuleConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      return { ...DEFAULT_MODULE_CONFIG, ...JSON.parse(raw) };
    }
  } catch (err) {
    console.warn('Error leyendo configuración de módulos:', err);
  }
  return DEFAULT_MODULE_CONFIG;
}

export function saveStoredModuleConfig(cfg: ModuleConfig): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
  } catch (err) {
    console.warn('Error guardando configuración de módulos:', err);
  }
}

export type SettingsTabType = 'MATRIX' | 'REQUESTS' | 'SECURITY' | 'MODULES' | 'ACTIONS' | 'WHATSAPP';

interface ModuleSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  config: ModuleConfig;
  onSaveConfig: (newConfig: ModuleConfig) => void;
  pendingRequestsCount?: number;
  onRequestsUpdated?: () => void;
  userRole?: string;
  initialTab?: SettingsTabType;
}

export const ModuleSettingsModal: React.FC<ModuleSettingsModalProps> = ({
  isOpen,
  onClose,
  config,
  onSaveConfig,
  pendingRequestsCount = 0,
  onRequestsUpdated,
  userRole = 'ADMIN',
  initialTab
}) => {
  const [localConfig, setLocalConfig] = useState<ModuleConfig>(config);
  const { backdropProps, contentProps } = useModalClose({
    id: 'module-settings-modal',
    isOpen,
    onClose,
  });

  const [activeTab, setActiveTab] = useState<SettingsTabType>(() => {
    if (initialTab) return initialTab;
    if (userRole !== 'ADMIN') return 'SECURITY';
    if (pendingRequestsCount > 0) return 'REQUESTS';
    return 'MATRIX';
  });

  // Sincronizar estado local al abrir
  React.useEffect(() => {
    if (isOpen) {
      setLocalConfig(config);
      if (initialTab) {
        setActiveTab(initialTab);
      } else if (userRole !== 'ADMIN') {
        setActiveTab('SECURITY');
      } else if (pendingRequestsCount > 0) {
        setActiveTab('REQUESTS');
      }
    }
  }, [isOpen, config, initialTab, userRole, pendingRequestsCount]);

  if (!isOpen) return null;

  const handleToggle = (key: keyof ModuleConfig) => {
    setLocalConfig(prev => {
      // Regla de seguridad: al menos el Plano CAD (layout) o alguna vista debe permanecer activa
      if (key === 'layout' && prev.layout) {
        const otherModulesActive = prev.inventory || prev.count || prev.kardex || prev.findings || prev.specialAudit || prev.timeline || prev.data || prev.analyzer;
        if (!otherModulesActive) {
          alert('Debes mantener al menos un módulo habilitado para operar el sistema.');
          return prev;
        }
      }
      return { ...prev, [key]: !prev[key] };
    });
  };

  // Presets Rápidos
  const applyPresetRacksOnly = () => {
    setLocalConfig({
      layout: true,
      inventory: false,
      count: false,
      kardex: false,
      findings: false,
      specialAudit: false,
      timeline: false,
      data: false,
      analyzer: false,
      scanner: false,
      erpBridge: false,
      discrepancies: false,
      cloudReload: false,
      cloudActions: false, // oculta nube para no distraer
      jsonActions: false,  // oculta json para no distraer
      apkDownload: false,
    });
  };

  const applyPresetStandardOps = () => {
    setLocalConfig({
      layout: true,
      inventory: true,
      count: true,
      kardex: true,
      findings: true,
      specialAudit: false,
      timeline: false,
      data: true,
      analyzer: false,
      scanner: false,
      erpBridge: false,
      discrepancies: true,
      cloudReload: true,
      cloudActions: true,
      jsonActions: true,
      apkDownload: true,
    });
  };

  const applyPresetEnableAll = () => {
    setLocalConfig({
      layout: true,
      inventory: true,
      count: true,
      kardex: true,
      findings: true,
      specialAudit: true,
      timeline: true,
      data: true,
      analyzer: true,
      scanner: true,
      erpBridge: true,
      discrepancies: true,
      cloudReload: true,
      cloudActions: true,
      jsonActions: true,
      apkDownload: true,
    });
  };

  const handleSaveAndApply = () => {
    saveStoredModuleConfig(localConfig);
    onSaveConfig(localConfig);
    onClose();
  };

  const handleResetDefaults = () => {
    setLocalConfig(DEFAULT_MODULE_CONFIG);
  };

  const moduleItems: { key: keyof ModuleConfig; label: string; description: string; icon: any; color: string }[] = [
    {
      key: 'layout',
      label: 'Plano 2D CAD & Editor de Racks',
      description: 'Diseño geométrico de bodega, racks, áreas, celdas y visualización de mapa.',
      icon: Map,
      color: 'text-blue-500 bg-blue-50 border-blue-200'
    },
    {
      key: 'inventory',
      label: 'Inventario Físico',
      description: 'Vista tabular y auditoría de celdas con artículos asignados.',
      icon: List,
      color: 'text-sky-500 bg-sky-50 border-sky-200'
    },
    {
      key: 'count',
      label: 'Conteo Diario & Cuadre',
      description: 'Rutina de conteos cíclicos con pistolas lectoras para cuadrar stock.',
      icon: ClipboardCheck,
      color: 'text-emerald-500 bg-emerald-50 border-emerald-200'
    },
    {
      key: 'kardex',
      label: 'Kardex Transaccional',
      description: 'Bitácora histórica de entradas, salidas, transferencias y ajustes.',
      icon: History,
      color: 'text-amber-500 bg-amber-50 border-amber-200'
    },
    {
      key: 'findings',
      label: 'Centro de Hallazgos y Auditoría',
      description: 'Diagnóstico de saldos negativos, sugerencias de traspaso y reorden.',
      icon: ShieldAlert,
      color: 'text-rose-500 bg-rose-50 border-rose-200'
    },
    {
      key: 'specialAudit',
      label: 'Valles Negativos & Pedidos Especiales',
      description: 'Simulador de piso cero para calibrar compras y valles de inventario.',
      icon: Calculator,
      color: 'text-indigo-500 bg-indigo-50 border-indigo-200'
    },
    {
      key: 'timeline',
      label: 'Línea del Tiempo (Piso Cero)',
      description: 'Reconstrucción paso a paso de entradas y salidas sin saldo negativo.',
      icon: Clock,
      color: 'text-teal-500 bg-teal-50 border-teal-200'
    },
    {
      key: 'data',
      label: 'Catálogo Maestro de Artículos',
      description: 'Directorio maestro de 57,000+ productos con búsqueda multialmacén.',
      icon: Package,
      color: 'text-purple-500 bg-purple-50 border-purple-200'
    },
    {
      key: 'analyzer',
      label: 'Analítica de Demanda & Clasificación ABC',
      description: 'Pronóstico de compras, rotación de artículos y punto de reorden.',
      icon: Activity,
      color: 'text-cyan-500 bg-cyan-50 border-cyan-200'
    },
    {
      key: 'scanner',
      label: 'Modo Pistola / Escáner Táctil',
      description: 'Pantalla optimizada de alto contraste para lectores de códigos de barra.',
      icon: ScanBarcode,
      color: 'text-orange-500 bg-orange-50 border-orange-200'
    },
    {
      key: 'erpBridge',
      label: 'Enlace ERP & Comparativa Teórico vs Físico',
      description: 'Lectura directa de existencias y movimientos del ERP (Solo lectura) para evitar carga manual de archivos y cuadrar diferencias.',
      icon: Database,
      color: 'text-violet-500 bg-violet-50 border-violet-200'
    },
    {
      key: 'discrepancies',
      label: 'Discrepancias Físicas',
      description: 'Bandeja de auditoría y conciliación de diferencias físicas vs stock lógico en celdas.',
      icon: ShieldAlert,
      color: 'text-rose-500 bg-rose-50 border-rose-200'
    },
    {
      key: 'cloudReload',
      label: 'Recarga de Datos (Nube)',
      description: 'Botón de recarga forzada para sincronizar la base de datos authoritative desde PostgreSQL.',
      icon: RefreshCw,
      color: 'text-cyan-500 bg-cyan-50 border-cyan-200'
    }
  ];

  const actionItems: { key: keyof ModuleConfig; label: string; description: string; icon: any; color: string }[] = [
    {
      key: 'cloudActions',
      label: 'Sincronización en la Nube',
      description: 'Muestra u oculta los botones "Subir a la nube" y "Cargar de la nube" en la barra lateral.',
      icon: CloudUpload,
      color: 'text-blue-500 bg-blue-50 border-blue-200'
    },
    {
      key: 'cloudReload',
      label: 'Recarga de Datos desde la Nube',
      description: 'Muestra u oculta el botón de recarga limpia desde PostgreSQL en la barra lateral.',
      icon: RefreshCw,
      color: 'text-cyan-500 bg-cyan-50 border-cyan-200'
    },
    {
      key: 'discrepancies',
      label: 'Bandeja de Discrepancias Físicas',
      description: 'Muestra u oculta el botón de acceso a la bandeja de discrepancias físicas en la barra lateral.',
      icon: ShieldAlert,
      color: 'text-rose-500 bg-rose-50 border-rose-200'
    },
    {
      key: 'jsonActions',
      label: 'Copias de Seguridad Locales (.JSON)',
      description: 'Muestra u oculta los botones de descarga de archivo de respaldo y carga de JSON local.',
      icon: Download,
      color: 'text-amber-500 bg-amber-50 border-amber-200'
    },
    {
      key: 'apkDownload',
      label: 'Descarga de App Android (.APK)',
      description: 'Muestra u oculta el botón directo para descargar el instalador para celulares y terminales.',
      icon: Smartphone,
      color: 'text-emerald-500 bg-emerald-50 border-emerald-200'
    }
  ];

  const activeModulesCount = Object.entries(localConfig)
    .filter(([k, v]) => ['layout','inventory','count','kardex','findings','specialAudit','timeline','data','analyzer','scanner','erpBridge','discrepancies','cloudReload'].includes(k) && v)
    .length;

  return (
    <div 
      className="fixed inset-0 z-[100] bg-slate-900/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5"
      {...backdropProps}
    >
      <div 
        className={`bg-white w-full ${
          activeTab === 'MATRIX' || activeTab === 'REQUESTS'
            ? 'max-w-6xl'
            : activeTab === 'SECURITY'
            ? 'max-w-xl'
            : activeTab === 'WHATSAPP'
            ? 'max-w-4xl'
            : 'max-w-2xl'
        } max-h-[92vh] rounded-2xl shadow-2xl flex flex-col overflow-hidden border border-slate-200 transition-all duration-200 animate-in fade-in zoom-in-95`}
        {...contentProps}
      >
        
        {/* Modal Header */}
        <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between border-b border-slate-800 flex-shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-blue-600 rounded-xl shadow-lg shadow-blue-500/20">
              <Settings size={22} className="text-white" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base sm:text-lg font-bold">
                  {activeTab === 'MATRIX'
                    ? 'Panel de Control: Matriz Rol • Área • Usuario'
                    : activeTab === 'REQUESTS'
                    ? 'Bandeja de Solicitudes de Contraseña'
                    : activeTab === 'SECURITY'
                    ? 'Seguridad y Cambio de Mi Contraseña'
                    : activeTab === 'MODULES'
                    ? 'Personalizar Módulos y Pantallas'
                    : activeTab === 'WHATSAPP'
                    ? 'Alertas WhatsApp en Tiempo Real (Baileys)'
                    : 'Botones y Acciones de la Barra'}
                </h2>
                {activeTab === 'MODULES' && (
                  <span className="bg-blue-500/20 text-blue-300 text-[10px] font-bold px-2 py-0.5 rounded-full border border-blue-500/30">
                    {activeModulesCount} Activos
                  </span>
                )}
                {activeTab === 'REQUESTS' && pendingRequestsCount > 0 && (
                  <span className="bg-amber-500 text-slate-950 text-[10px] font-black px-2 py-0.5 rounded-full animate-pulse shadow-sm">
                    {pendingRequestsCount} Pendientes
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-400">
                {activeTab === 'MATRIX'
                  ? 'Gestiona usuarios, asigna roles operativos y restringe el acceso a sucursales y bodegas.'
                  : activeTab === 'REQUESTS'
                  ? 'Asigna contraseñas temporales a los operadores para que puedan entrar y cambiarlas.'
                  : activeTab === 'SECURITY'
                  ? 'Actualiza tu contraseña personal de forma segura en PostgreSQL.'
                  : activeTab === 'MODULES'
                  ? 'Oculta o muestra secciones para mantener tu espacio de trabajo enfocado.'
                  : activeTab === 'WHATSAPP'
                  ? 'Vincula tu WhatsApp mediante código QR para recibir alertas críticas de stock y fallas del sistema.'
                  : 'Configura botones de sincronización, respaldos JSON y descarga de la app móvil.'}
              </p>
            </div>
          </div>
          <button 
            onClick={onClose}
            className="p-1.5 hover:bg-slate-800 text-slate-400 hover:text-white rounded-lg transition-colors"
          >
            <X size={20} />
          </button>
        </div>

        {/* Modal Presets Rápidos (Solo en Pestaña Módulos) */}
        {activeTab === 'MODULES' && (
          <div className="p-4 sm:px-6 bg-slate-50 border-b border-slate-200 flex-shrink-0">
            <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block mb-2">
              Perfiles Rápidos de Trabajo:
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <button
                type="button"
                onClick={applyPresetRacksOnly}
                className="p-2.5 bg-white hover:bg-blue-50 border border-slate-300 hover:border-blue-400 rounded-xl text-left transition-all group flex items-start gap-2.5 shadow-xs"
              >
                <div className="p-1.5 bg-blue-100 text-blue-700 rounded-lg group-hover:scale-105 transition-transform">
                  <Box size={16} />
                </div>
                <div>
                  <strong className="text-xs text-slate-800 block">Solo Modo Racks</strong>
                  <span className="text-[10px] text-slate-500">Oculta todo excepto el diseño CAD y racks</span>
                </div>
              </button>

              <button
                type="button"
                onClick={applyPresetStandardOps}
                className="p-2.5 bg-white hover:bg-emerald-50 border border-slate-300 hover:border-emerald-400 rounded-xl text-left transition-all group flex items-start gap-2.5 shadow-xs"
              >
                <div className="p-1.5 bg-emerald-100 text-emerald-700 rounded-lg group-hover:scale-105 transition-transform">
                  <Sparkles size={16} />
                </div>
                <div>
                  <strong className="text-xs text-slate-800 block">Almacén Estándar</strong>
                  <span className="text-[10px] text-slate-500">Racks, Inventario, Conteo y Kardex</span>
                </div>
              </button>

              <button
                type="button"
                onClick={applyPresetEnableAll}
                className="p-2.5 bg-white hover:bg-purple-50 border border-slate-300 hover:border-purple-400 rounded-xl text-left transition-all group flex items-start gap-2.5 shadow-xs"
              >
                <div className="p-1.5 bg-purple-100 text-purple-700 rounded-lg group-hover:scale-105 transition-transform">
                  <SlidersHorizontal size={16} />
                </div>
                <div>
                  <strong className="text-xs text-slate-800 block">Mostrar Todo</strong>
                  <span className="text-[10px] text-slate-500">Activa todas las vistas analíticas</span>
                </div>
              </button>
            </div>
          </div>
        )}

        {/* Tab Switcher */}
        <div className="px-6 pt-3 border-b border-slate-200 flex items-center gap-1 sm:gap-2 flex-shrink-0 bg-white overflow-x-auto">
          {userRole === 'ADMIN' ? (
            <>
              <button
                type="button"
                onClick={() => setActiveTab('MATRIX')}
                className={`px-3 py-2 text-xs font-bold border-b-2 transition-all flex items-center gap-1.5 whitespace-nowrap ${
                  activeTab === 'MATRIX'
                    ? 'border-blue-600 text-blue-600'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <ShieldCheck size={15} />
                <span>Matriz Rol • Área • Usuario</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('REQUESTS')}
                className={`px-3 py-2 text-xs font-bold border-b-2 transition-all flex items-center gap-1.5 whitespace-nowrap relative ${
                  activeTab === 'REQUESTS'
                    ? 'border-blue-600 text-blue-600'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <KeyRound size={15} />
                <span>Solicitudes de Clave</span>
                {pendingRequestsCount > 0 && (
                  <span className="bg-amber-500 text-slate-950 font-black text-[9px] w-4 h-4 rounded-full flex items-center justify-center animate-pulse shadow-xs">
                    {pendingRequestsCount}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('SECURITY')}
                className={`px-3 py-2 text-xs font-bold border-b-2 transition-all flex items-center gap-1.5 whitespace-nowrap ${
                  activeTab === 'SECURITY'
                    ? 'border-blue-600 text-blue-600'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <Lock size={15} />
                <span>Mi Contraseña</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('MODULES')}
                className={`px-3 py-2 text-xs font-bold border-b-2 transition-all flex items-center gap-1.5 whitespace-nowrap ${
                  activeTab === 'MODULES'
                    ? 'border-blue-600 text-blue-600'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <SlidersHorizontal size={15} />
                <span>Módulos ({activeModulesCount})</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('ACTIONS')}
                className={`px-3 py-2 text-xs font-bold border-b-2 transition-all flex items-center gap-1.5 whitespace-nowrap ${
                  activeTab === 'ACTIONS'
                    ? 'border-blue-600 text-blue-600'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <Smartphone size={15} />
                <span>Herramientas de Barra</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('WHATSAPP')}
                className={`px-3 py-2 text-xs font-bold border-b-2 transition-all flex items-center gap-1.5 whitespace-nowrap ${
                  activeTab === 'WHATSAPP'
                    ? 'border-emerald-600 text-emerald-600'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <MessageSquare size={15} />
                <span>Alertas WhatsApp</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setActiveTab('SECURITY')}
              className="px-3 py-2 text-xs font-bold border-b-2 border-blue-600 text-blue-600 flex items-center gap-1.5 whitespace-nowrap"
            >
              <Lock size={15} />
              <span>Mi Contraseña y Seguridad</span>
            </button>
          )}
        </div>

        {/* Modal Body */}
        <div className="p-4 sm:p-6 overflow-y-auto flex-1 space-y-2.5">
          {activeTab === 'MATRIX' ? (
            <UserRoleAreaMatrix />
          ) : activeTab === 'REQUESTS' ? (
            <AdminPasswordRequestsView onRequestsUpdated={onRequestsUpdated} />
          ) : activeTab === 'SECURITY' ? (
            <ChangeMyPasswordView onSuccess={onClose} />
          ) : activeTab === 'WHATSAPP' ? (
            <WhatsAppSettingsPanel />
          ) : activeTab === 'MODULES' ? (
            moduleItems.map((item) => {
              const IconComp = item.icon;
              const isEnabled = localConfig[item.key];

              return (
                <div 
                  key={item.key}
                  onClick={() => handleToggle(item.key)}
                  className={`p-3 rounded-xl border flex items-center justify-between cursor-pointer transition-all ${
                    isEnabled 
                      ? 'bg-white border-slate-300 hover:border-blue-400 shadow-xs' 
                      : 'bg-slate-50/70 border-slate-200 opacity-60 hover:opacity-80'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <div className={`p-2 rounded-xl border ${item.color}`}>
                      <IconComp size={18} />
                    </div>
                    <div>
                      <h4 className="text-xs sm:text-sm font-bold text-slate-800">
                        {item.label}
                      </h4>
                      <p className="text-[11px] text-slate-500 mt-0.5 max-w-[340px] sm:max-w-md">
                        {item.description}
                      </p>
                    </div>
                  </div>

                  {/* Switch Toggle */}
                  <div className="ml-3 flex-shrink-0">
                    <div 
                      className={`w-11 h-6 flex items-center rounded-full p-1 transition-colors duration-200 ${
                        isEnabled ? 'bg-blue-600' : 'bg-slate-300'
                      }`}
                    >
                      <div 
                        className={`bg-white w-4 h-4 rounded-full shadow-md transform transition-transform duration-200 ${
                          isEnabled ? 'translate-x-5' : 'translate-x-0'
                        }`}
                      />
                    </div>
                  </div>
                </div>
              );
            })
          ) : (
            actionItems.map((item) => {
              const IconComp = item.icon;
              const isEnabled = localConfig[item.key];

              return (
                <div 
                  key={item.key}
                  onClick={() => handleToggle(item.key)}
                  className={`p-3.5 rounded-xl border flex items-center justify-between cursor-pointer transition-all ${
                    isEnabled 
                      ? 'bg-white border-slate-300 hover:border-blue-400 shadow-xs' 
                      : 'bg-slate-50/70 border-slate-200 opacity-60 hover:opacity-80'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <div className={`p-2 rounded-xl border ${item.color}`}>
                      <IconComp size={18} />
                    </div>
                    <div>
                      <h4 className="text-xs sm:text-sm font-bold text-slate-800">
                        {item.label}
                      </h4>
                      <p className="text-[11px] text-slate-500 mt-0.5 max-w-[340px] sm:max-w-md">
                        {item.description}
                      </p>
                    </div>
                  </div>

                  {/* Switch Toggle */}
                  <div className="ml-3 flex-shrink-0 flex items-center gap-2">
                    {item.key === 'apkDownload' && (
                      <a
                        href="/wms_cad_v1.3.7.apk"
                        download="wms_cad_v1.3.7.apk"
                        onClick={(e) => e.stopPropagation()}
                        className="px-2.5 py-1 text-xs font-bold rounded-lg bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200 transition-colors flex items-center gap-1 shrink-0"
                        title="Descargar APK v1.3.7 directamente"
                      >
                        <Download size={13} />
                        <span>Bajar v1.3.7</span>
                      </a>
                    )}
                    <div 
                      className={`w-11 h-6 flex items-center rounded-full p-1 transition-colors duration-200 ${
                        isEnabled ? 'bg-blue-600' : 'bg-slate-300'
                      }`}
                    >
                      <div 
                        className={`bg-white w-4 h-4 rounded-full shadow-md transform transition-transform duration-200 ${
                          isEnabled ? 'translate-x-5' : 'translate-x-0'
                        }`}
                      />
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Modal Footer */}
        <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between flex-shrink-0">
          {activeTab === 'MATRIX' ? (
            <>
              <div className="text-xs text-slate-500 flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                <span>Los cambios en roles, áreas y accesos se guardan en tiempo real en PostgreSQL.</span>
              </div>
              <button 
                type="button"
                onClick={onClose}
                className="px-5 py-2.5 bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs sm:text-sm rounded-xl shadow-md transition-all"
              >
                Cerrar Matriz
              </button>
            </>
          ) : activeTab === 'REQUESTS' ? (
            <>
              <div className="text-xs text-slate-500 flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-amber-500"></span>
                <span>Atiende las solicitudes para que los operadores reciban su clave temporal.</span>
              </div>
              <button 
                type="button"
                onClick={onClose}
                className="px-5 py-2.5 bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs sm:text-sm rounded-xl shadow-md transition-all"
              >
                Cerrar Solicitudes
              </button>
            </>
          ) : activeTab === 'SECURITY' ? (
            <>
              <div className="text-xs text-slate-500 flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-blue-500"></span>
                <span>Tu contraseña se encripta de forma segura con bcrypt en PostgreSQL.</span>
              </div>
              <button 
                type="button"
                onClick={onClose}
                className="px-5 py-2.5 bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs sm:text-sm rounded-xl shadow-md transition-all"
              >
                Cerrar
              </button>
            </>
          ) : activeTab === 'WHATSAPP' ? (
            <>
              <div className="text-xs text-slate-500 flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
                <span>Las alertas críticas se notifican inmediatamente a los destinatarios configurados.</span>
              </div>
              <button 
                type="button"
                onClick={onClose}
                className="px-5 py-2.5 bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs sm:text-sm rounded-xl shadow-md transition-all"
              >
                Cerrar
              </button>
            </>
          ) : (
            <>
              <button 
                type="button"
                onClick={handleResetDefaults}
                className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-600 hover:text-slate-800 hover:bg-slate-200/60 rounded-lg transition-colors"
              >
                <RotateCcw size={14} />
                <span>Restablecer</span>
              </button>

              <div className="flex items-center gap-2">
                <button 
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-800 rounded-xl"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={handleSaveAndApply}
                  className="flex items-center gap-1.5 px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs sm:text-sm rounded-xl shadow-lg shadow-blue-500/20 active:scale-95 transition-all"
                >
                  <Check size={16} />
                  <span>Guardar y Aplicar</span>
                </button>
              </div>
            </>
          )}
        </div>

      </div>
    </div>
  );
};
