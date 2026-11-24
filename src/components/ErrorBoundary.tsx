import { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import { logger } from '../lib/logger';
import { 
  createEmergencyBackup, 
  downloadEmergencyBackupFile, 
  executeEmergencySync 
} from '../utils/emergencyRescue';
import { migrateLocalStoragePhotosAndState } from '../lib/idbStorage';

interface Props {
  children?: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
  errorInfo: ErrorInfo | null;
  isSyncing: boolean;
  syncProgress: string;
  syncResult: {
    success: boolean;
    photosSynced?: number;
    offlineTxSynced?: number;
    message?: string;
  } | null;
  backupDownloaded: boolean;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null,
    errorInfo: null,
    isSyncing: false,
    syncProgress: '',
    syncResult: null,
    backupDownloaded: false
  };

  public static getDerivedStateFromError(error: Error): Partial<State> {
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('Uncaught error in ErrorBoundary:', error, errorInfo);
    this.setState({ errorInfo });
    logger.fatal(
      'REACT_RENDER_CRASH',
      error.message || 'React component crash',
      { componentStack: errorInfo.componentStack },
      error
    );

    // Si el error es por cuota de almacenamiento, intentar liberar espacio en segundo plano de inmediato
    const errMsg = (error?.message || '').toLowerCase();
    if (errMsg.includes('quota') || errMsg.includes('setitem') || errMsg.includes('storage')) {
      migrateLocalStoragePhotosAndState().catch(e => {
        console.warn('Fallo intento automático de migración en ErrorBoundary:', e);
      });
    }
  }

  private handleEmergencySync = async () => {
    this.setState({ isSyncing: true, syncProgress: 'Iniciando respaldo de emergencia...', syncResult: null });
    try {
      const res = await executeEmergencySync((msg) => {
        this.setState({ syncProgress: msg });
      });

      if (res.success) {
        this.setState({
          isSyncing: false,
          syncResult: {
            success: true,
            photosSynced: res.photosSynced,
            offlineTxSynced: res.offlineTxSynced,
            message: `¡Datos respaldados con éxito! Se sincronizaron ${res.photosSynced} fotos y ${res.offlineTxSynced} movimientos con la base de datos.`
          }
        });
      } else {
        this.setState({
          isSyncing: false,
          syncResult: {
            success: false,
            message: `Advertencia al sincronizar: ${res.error || 'Error de conexión'}. Te recomendamos descargar tu respaldo en JSON.`
          }
        });
      }
    } catch (err: any) {
      this.setState({
        isSyncing: false,
        syncResult: {
          success: false,
          message: err?.message || 'Error inesperado durante la sincronización.'
        }
      });
    }
  };

  private handleDownloadBackup = async () => {
    try {
      const backup = await createEmergencyBackup();
      const downloaded = downloadEmergencyBackupFile(backup);
      if (downloaded) {
        this.setState({ backupDownloaded: true });
        alert('Archivo de respaldo descargado exitosamente. Tus fotos y cantidades están protegidas en el archivo descargado.');
      } else {
        // Fallback a portapapeles
        const jsonStr = JSON.stringify(backup, null, 2);
        navigator.clipboard?.writeText(jsonStr);
        this.setState({ backupDownloaded: true });
        alert('El archivo no pudo guardarse directamente, pero la copia completa se ha copiado a tu portapapeles.');
      }
    } catch (err: any) {
      alert('Error generando respaldo: ' + (err?.message || err));
    }
  };

  private handleCopyBackupToClipboard = async () => {
    try {
      const backup = await createEmergencyBackup();
      const jsonStr = JSON.stringify(backup, null, 2);
      await navigator.clipboard.writeText(jsonStr);
      alert('¡Copia de respaldo JSON copiada al portapapeles! Puedes pegarla en un bloc de notas o enviarla por WhatsApp.');
    } catch (err: any) {
      alert('No se pudo copiar al portapapeles: ' + (err?.message || err));
    }
  };

  private handleRepairAndReload = async () => {
    try {
      await migrateLocalStoragePhotosAndState();
    } catch {}
    window.location.reload();
  };

  public render() {
    if (this.state.hasError) {
      const errMsg = (this.state.error?.message || '').toLowerCase();
      const isQuotaError = 
        this.state.error?.name === 'QuotaExceededError' ||
        errMsg.includes('quota') ||
        errMsg.includes('setitem') ||
        errMsg.includes('storage') ||
        errMsg.includes('wms-cad-storage');

      return (
        <div className="min-h-screen flex items-center justify-center bg-slate-900 p-4 font-sans text-slate-800">
          <div className="bg-white p-6 sm:p-8 rounded-2xl shadow-2xl max-w-xl w-full border border-slate-200">
            
            {/* ENCABEZADO */}
            <div className="flex items-center gap-3 mb-4">
              <div className={`w-12 h-12 rounded-xl flex items-center justify-center shrink-0 ${isQuotaError ? 'bg-amber-100 text-amber-700' : 'bg-red-100 text-red-600'}`}>
                {isQuotaError ? (
                  <span className="text-2xl">🛡️</span>
                ) : (
                  <span className="text-2xl">⚠️</span>
                )}
              </div>
              <div>
                <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
                  {isQuotaError ? 'Resguardo de Datos Locales' : 'Algo salió mal'}
                </h1>
                <p className="text-xs sm:text-sm text-slate-500 font-medium">
                  {isQuotaError 
                    ? 'Límite de almacenamiento del navegador detectado (Fotos tomadas)' 
                    : 'La aplicación se encontró con un error inesperado.'}
                </p>
              </div>
            </div>

            {/* AVISO REASEGURADOR PARA EL USUARIO */}
            {isQuotaError && (
              <div className="bg-amber-50 border-2 border-amber-300 p-4 rounded-xl mb-4 text-left">
                <div className="flex items-center gap-2 font-bold text-amber-900 text-sm mb-1">
                  <span>✅</span> Tus fotos y cantidades NO se han perdido
                </div>
                <p className="text-xs text-amber-800 leading-relaxed">
                  El navegador limitó la memoria temporal síncrona (5MB) debido a las fotos capturadas hoy con el teléfono.
                  Todos los registros siguen intactos en el dispositivo. Usa los botones a continuación para respaldar y sincronizar todo directamente con la base de datos central.
                </p>
              </div>
            )}

            {/* DETALLES TÉCNICOS */}
            <div className="bg-slate-50 p-3 rounded-lg text-xs font-mono text-slate-700 overflow-auto mb-4 max-h-32 border border-slate-200">
              <div className="font-bold text-red-600 mb-1">{this.state.error?.toString()}</div>
              {this.state.error?.stack && (
                <div className="text-[10px] text-slate-400 whitespace-pre-wrap">{this.state.error.stack.split('\n').slice(0, 3).join('\n')}</div>
              )}
            </div>

            {/* PROGRESO O RESULTADO DE SINCRONIZACIÓN */}
            {this.state.isSyncing && (
              <div className="bg-blue-50 border border-blue-200 p-3.5 rounded-xl mb-4 flex items-center gap-3">
                <div className="w-5 h-5 border-2 border-blue-600 border-t-transparent rounded-full animate-spin shrink-0" />
                <div className="text-xs font-semibold text-blue-900">{this.state.syncProgress}</div>
              </div>
            )}

            {this.state.syncResult && (
              <div className={`p-4 rounded-xl mb-4 text-xs font-medium border ${this.state.syncResult.success ? 'bg-emerald-50 border-emerald-300 text-emerald-900' : 'bg-amber-50 border-amber-300 text-amber-900'}`}>
                <div className="font-bold text-sm mb-1">
                  {this.state.syncResult.success ? '✅ Sincronización Exitosa' : '⚠️ Atención'}
                </div>
                <div>{this.state.syncResult.message}</div>
              </div>
            )}

            {/* BOTONES PRINCIPALES DE RESCATE */}
            <div className="flex flex-col gap-2.5">
              
              {/* Botón 1: Sincronizar directo a la base de datos */}
              <button 
                disabled={this.state.isSyncing}
                className="w-full bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold py-3 px-4 rounded-xl shadow-md transition-all flex items-center justify-center gap-2 text-sm cursor-pointer"
                onClick={this.handleEmergencySync}
              >
                <span>☁️</span> Sincronizar Fotos y Cantidades con el Servidor
              </button>

              {/* Botón 2: Descargar respaldo JSON completo */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button 
                  className="bg-blue-600 hover:bg-blue-700 text-white font-bold py-2.5 px-3 rounded-xl shadow transition-all flex items-center justify-center gap-2 text-xs cursor-pointer"
                  onClick={this.handleDownloadBackup}
                >
                  <span>📥</span> Descargar Copia JSON
                </button>
                <button 
                  className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold py-2.5 px-3 rounded-xl border border-slate-300 transition-all flex items-center justify-center gap-2 text-xs cursor-pointer"
                  onClick={this.handleCopyBackupToClipboard}
                >
                  <span>📋</span> Copiar al Portapapeles
                </button>
              </div>

              {/* Botón 3: Reparar y Recargar aplicación */}
              <button 
                className="w-full bg-slate-800 hover:bg-slate-900 text-white font-bold py-2.5 rounded-xl shadow transition-all text-xs cursor-pointer flex items-center justify-center gap-2"
                onClick={this.handleRepairAndReload}
              >
                <span>🔄</span> Reparar Almacenamiento y Recargar
              </button>

              {/* Botón Destructivo (Protegido con confirmación) */}
              <button 
                className="w-full bg-rose-50 text-rose-700 font-medium py-2 rounded-lg hover:bg-rose-100 text-[11px] border border-rose-200 mt-2 transition-all cursor-pointer"
                onClick={() => {
                  const confirmed = window.confirm(
                    '⚠️ ¡ADVERTENCIA EXTREMA!\n\n¿Estás completamente seguro de borrar los datos locales?\nSi no has descargado tu archivo de respaldo ni sincronizado con el servidor, perderás las fotos y cantidades registradas en este teléfono.\n\n¿Deseas continuar de todas formas?'
                  );
                  if (confirmed) {
                    localStorage.clear();
                    window.location.reload();
                  }
                }}
              >
                ⚠️ Reinicio de fábrica (Borra datos no sincronizados)
              </button>

            </div>

          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
