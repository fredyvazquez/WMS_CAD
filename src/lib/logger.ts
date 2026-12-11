/**
 * logger.ts
 * Sistema Centralizado de Captura, Registro y Despacho de Logs y Fallas para WMS Edison.
 * 
 * Capacidades:
 * 1. Múltiples niveles: DEBUG, INFO, WARN, ERROR, FATAL.
 * 2. Módulos y ámbitos contextuales (CAD, Scanner, Sync, Worker, Auth, etc.).
 * 3. Captura global de excepciones JavaScript no capturadas y Promesas rechazadas.
 * 4. Búfer en memoria circular + persistencia local para resiliencia offline en almacén.
 * 5. Envío en lote (batching) y despacho inmediato para errores graves hacia PostgreSQL / PostgREST.
 * 6. Generación de fingerprint para deduplicación y prevención de spam.
 */

import type { LogLevel, SystemLog } from '../types';
import { supabase } from './supabase';

const MAX_IN_MEMORY_LOGS = 250;
const OFFLINE_STORAGE_KEY = 'wms_offline_logs_buffer';
const MAX_OFFLINE_LOGS = 500;

// Generador de huella digital (fingerprint) rápida para agrupar fallas repetitivas
function generateFingerprint(module: string, message: string): string {
  const str = `${module}:${message.slice(0, 120)}`;
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = (hash << 5) - hash + char;
    hash |= 0; // Convertir a entero de 32 bits
  }
  return `fp_${Math.abs(hash).toString(16)}`;
}

class WmsLogger {
  private inMemoryLogs: SystemLog[] = [];
  private pendingQueue: SystemLog[] = [];
  private flushTimeout: ReturnType<typeof setTimeout> | null = null;
  private isFlushing = false;
  private listeners: ((logs: SystemLog[]) => void)[] = [];
  private isInitialized = false;

  constructor() {
    this.loadOfflineBuffer();
    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => {
        this.info('NETWORK', 'Conectividad de red restablecida. Vaciando búfer de logs.');
        this.flushImmediate();
      });
    }
  }

  /**
   * Inicializa la captura global de errores del navegador / terminal industrial
   */
  public initGlobalHandlers() {
    if (this.isInitialized || typeof window === 'undefined') return;
    this.isInitialized = true;

    // 1. Errores no capturados de ejecución JavaScript
    window.addEventListener('error', (event) => {
      this.fatal(
        'GLOBAL_RUNTIME',
        event.message || 'Error no capturado en la ventana',
        {
          filename: event.filename,
          lineno: event.lineno,
          colno: event.colno,
        },
        event.error instanceof Error ? event.error : undefined
      );
    });

    // 2. Promesas rechazadas no manejadas (fetch fallidos, timeouts asíncronos)
    window.addEventListener('unhandledrejection', (event) => {
      const reason = event.reason;
      const message = reason instanceof Error ? reason.message : String(reason || 'Promesa rechazada no controlada');
      const stack = reason instanceof Error ? reason.stack : undefined;

      // Filtrar excepciones benignas del hardware de cámara/audio o cancelaciones de red al navegar
      const isBenignBrowserRejection = 
        message.includes('setPhotoOptions') ||
        message.includes('The play() request was interrupted') ||
        message.includes('AbortError') ||
        message.includes('ResizeObserver') ||
        message.includes('cancelled');

      if (isBenignBrowserRejection) {
        this.warn('BROWSER_BENIGN', message, { reasonType: typeof reason });
        return;
      }

      this.error(
        'PROMISE_UNHANDLED',
        message,
        { reasonType: typeof reason },
        reason instanceof Error ? reason : (stack ? { name: 'UnhandledRejection', message, stack } as Error : undefined)
      );
    });

    this.info('SYSTEM', 'Logger global de WMS Edison inicializado con éxito.');
  }

  /**
   * Crea una instancia de logging con el módulo preestablecido
   */
  public forModule(moduleName: string) {
    return {
      debug: (msg: string, ctx?: Record<string, any>) => this.log('DEBUG', moduleName, msg, ctx),
      info: (msg: string, ctx?: Record<string, any>) => this.log('INFO', moduleName, msg, ctx),
      warn: (msg: string, ctx?: Record<string, any>) => this.log('WARN', moduleName, msg, ctx),
      error: (msg: string, ctx?: Record<string, any>, err?: Error) => this.log('ERROR', moduleName, msg, ctx, err),
      fatal: (msg: string, ctx?: Record<string, any>, err?: Error) => this.log('FATAL', moduleName, msg, ctx, err),
    };
  }

  /**
   * Registra un evento en el sistema
   */
  public log(
    level: LogLevel,
    module: string,
    message: string,
    context?: Record<string, any>,
    err?: Error
  ) {
    // 1. Extracción de contexto de usuario / sucursal desde localStorage
    let currentBranchId: string | undefined;
    let currentUserId: string | undefined;
    try {
      const userProfileStr = localStorage.getItem('wms_current_user_profile');
      if (userProfileStr) {
        const profile = JSON.parse(userProfileStr);
        currentUserId = profile.username || profile.id;
        currentBranchId = profile.branch_id || profile.assignedBranch;
      }
      if (!currentBranchId) {
        currentBranchId = localStorage.getItem('wms_selected_branch') || undefined;
      }
    } catch {
      // Ignorar errores al leer localStorage
    }

    const logEntry: SystemLog = {
      level,
      module,
      message,
      stack: err?.stack || (level === 'ERROR' || level === 'FATAL' ? new Error().stack : undefined),
      context: {
        ...(context || {}),
        url: typeof window !== 'undefined' ? window.location.pathname + window.location.search : '',
        timestampClient: new Date().toISOString(),
        screenSize: typeof window !== 'undefined' ? `${window.innerWidth}x${window.innerHeight}` : undefined,
      },
      fingerprint: generateFingerprint(module, message),
      branch_id: currentBranchId,
      user_id: currentUserId,
      created_at: new Date().toISOString(),
    };

    // 2. Mostrar en consola del navegador con diseño estructurado
    this.printToConsole(logEntry);

    // 3. Añadir a historial circular en memoria
    this.inMemoryLogs.unshift(logEntry);
    if (this.inMemoryLogs.length > MAX_IN_MEMORY_LOGS) {
      this.inMemoryLogs.pop();
    }
    this.notifyListeners();

    // 4. Encolar para sincronización remota
    this.pendingQueue.push(logEntry);
    this.persistOfflineBuffer();

    // Si es ERROR o FATAL, vaciar inmediatamente sin esperar debounce
    if (level === 'ERROR' || level === 'FATAL') {
      this.flushImmediate();
    } else {
      this.scheduleDebouncedFlush();
    }
  }

  public debug(module: string, msg: string, ctx?: Record<string, any>) {
    this.log('DEBUG', module, msg, ctx);
  }

  public info(module: string, msg: string, ctx?: Record<string, any>) {
    this.log('INFO', module, msg, ctx);
  }

  public warn(module: string, msg: string, ctx?: Record<string, any>) {
    this.log('WARN', module, msg, ctx);
  }

  public error(module: string, msg: string, ctx?: Record<string, any>, err?: Error) {
    this.log('ERROR', module, msg, ctx, err);
  }

  public fatal(module: string, msg: string, ctx?: Record<string, any>, err?: Error) {
    this.log('FATAL', module, msg, ctx, err);
  }

  /**
   * Devuelve los logs almacenados en memoria reciente
   */
  public getRecentLogs(): SystemLog[] {
    return [...this.inMemoryLogs];
  }

  /**
   * Suscribe un listener (para vistas de diagnóstico o auditoría en vivo)
   */
  public subscribe(callback: (logs: SystemLog[]) => void): () => void {
    this.listeners.push(callback);
    callback(this.getRecentLogs());
    return () => {
      this.listeners = this.listeners.filter((cb) => cb !== callback);
    };
  }

  /**
   * Exporta los logs acumulados como archivo JSON para descarga directa
   */
  public downloadLogsAsJson() {
    const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(this.inMemoryLogs, null, 2));
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', dataStr);
    downloadAnchor.setAttribute('download', `wms_logs_${new Date().toISOString().slice(0, 19)}.json`);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
  }

  // ==============================================================================
  // SINCRONIZACIÓN Y DESPACHO DE LOGS
  // ==============================================================================

  private scheduleDebouncedFlush() {
    if (this.flushTimeout) return;
    this.flushTimeout = setTimeout(() => {
      this.flushTimeout = null;
      this.flushImmediate();
    }, 3000);
  }

  public async flushImmediate() {
    if (this.isFlushing || this.pendingQueue.length === 0) return;
    this.isFlushing = true;

    if (this.flushTimeout) {
      clearTimeout(this.flushTimeout);
      this.flushTimeout = null;
    }

    const batch = [...this.pendingQueue];

    try {
      // Limpiar payload para ajustarse a las columnas de la tabla public.system_logs
      const payload = batch.map((item) => ({
        level: item.level,
        module: item.module,
        message: item.message,
        stack: item.stack || null,
        context: item.context || {},
        fingerprint: item.fingerprint || null,
        branch_id: item.branch_id || null,
        user_id: item.user_id || null,
        created_at: item.created_at,
      }));

      if (supabase) {
        const { error } = await supabase.from('system_logs').insert(payload);
        if (error) {
          throw error;
        }
      } else {
        const res = await fetch('/rest/v1/system_logs', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Prefer': 'return=minimal',
          },
          body: JSON.stringify(payload),
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}: ${res.statusText}`);
        }
      }

      // Si se guardaron exitosamente, removerlos de la cola
      this.pendingQueue = this.pendingQueue.filter((item) => !batch.includes(item));
      this.persistOfflineBuffer();
    } catch {
      // Si falla (por falta de red o desconexión en almacén), mantener en cola
      // Se reintentará en el siguiente evento 'online' o siguiente flush
      this.persistOfflineBuffer();
    } finally {
      this.isFlushing = false;
    }
  }

  private loadOfflineBuffer() {
    try {
      const stored = localStorage.getItem(OFFLINE_STORAGE_KEY);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed)) {
          this.pendingQueue = parsed;
          this.inMemoryLogs = [...parsed.slice(0, MAX_IN_MEMORY_LOGS)];
        }
      }
    } catch {
      this.pendingQueue = [];
    }
  }

  private persistOfflineBuffer() {
    try {
      const toStore = this.pendingQueue.slice(-MAX_OFFLINE_LOGS);
      localStorage.setItem(OFFLINE_STORAGE_KEY, JSON.stringify(toStore));
    } catch {
      // localStorage lleno o restringido
    }
  }

  private notifyListeners() {
    const logs = this.getRecentLogs();
    this.listeners.forEach((listener) => {
      try {
        listener(logs);
      } catch (e) {
        console.error('Error en listener de logger:', e);
      }
    });
  }

  private printToConsole(entry: SystemLog) {
    const colors: Record<LogLevel, { bg: string; text: string }> = {
      DEBUG: { bg: '#475569', text: '#f8fafc' },
      INFO: { bg: '#0284c7', text: '#f8fafc' },
      WARN: { bg: '#d97706', text: '#ffffff' },
      ERROR: { bg: '#dc2626', text: '#ffffff' },
      FATAL: { bg: '#7f1d1d', text: '#fef2f2' },
    };

    const style = `background: ${colors[entry.level].bg}; color: ${colors[entry.level].text}; padding: 2px 6px; border-radius: 4px; font-weight: bold; font-size: 11px;`;
    const moduleStyle = 'color: #3b82f6; font-weight: bold; font-size: 11px;';

    if (entry.level === 'ERROR' || entry.level === 'FATAL') {
      console.groupCollapsed(`%c${entry.level}%c [${entry.module}] ${entry.message}`, style, moduleStyle);
      if (entry.context) console.log('Contexto:', entry.context);
      if (entry.stack) console.log('Stack Trace:', entry.stack);
      console.groupEnd();
    } else if (entry.level === 'WARN') {
      console.warn(`%c${entry.level}%c [${entry.module}] ${entry.message}`, style, moduleStyle, entry.context || '');
    } else {
      console.log(`%c${entry.level}%c [${entry.module}] ${entry.message}`, style, moduleStyle, entry.context || '');
    }
  }
}

export const logger = new WmsLogger();
