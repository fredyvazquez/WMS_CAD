/**
 * modalStack.ts
 * Gestor global de pila de modales y ventanas emergentes (LIFO - Last In, First Out).
 * 
 * Propósito:
 * Garantiza que cuando hay múltiples ventanas emergentes abiertas una sobre otra
 * (ejemplo: Plano CAD -> Vista Frontal de Rack -> Configuración de Celda -> Ficha 360 -> Galería),
 * al hacer clic fuera del modal o presionar la tecla Escape, se cierre ÚNICAMENTE la ventana superior actual,
 * cerrando en cascada ordenada de una por una sin saltar directamente hasta la ventana principal.
 */

export type ModalCloseCallback = () => void;

export interface ModalStackItem {
  id: string;
  close: ModalCloseCallback;
  createdAt: number;
  isClosing: boolean;
}

const activeModals: ModalStackItem[] = [];
let lastCloseTimestamp = 0;
const CLOSE_COOLDOWN_MS = 120; // Previene cierres múltiples en cascada accidental por un solo clic

/**
 * Registra un modal activo en la cima de la pila.
 * Retorna una función para desregistrarlo al desmontar.
 */
export function pushModal(id: string, close: ModalCloseCallback): () => void {
  const existingIdx = activeModals.findIndex(m => m.id === id);
  if (existingIdx !== -1) {
    // Si ya existe en la pila, actualizamos su callback sin alterar su posición ni duplicarlo
    activeModals[existingIdx].close = close;
    activeModals[existingIdx].isClosing = false;
  } else {
    activeModals.push({
      id,
      close,
      createdAt: Date.now(),
      isClosing: false,
    });
  }

  return () => {
    removeModal(id);
  };
}

/**
 * Remueve un modal de la pila por su ID.
 */
export function removeModal(id: string) {
  const idx = activeModals.findIndex(m => m.id === id);
  if (idx !== -1) {
    activeModals.splice(idx, 1);
  }
}

/**
 * Cierra exclusivamente el modal superior de la pila (LIFO).
 * Retorna true si cerró un modal, false si la pila estaba vacía o en cooldown.
 */
export function popAndCloseTopModal(): boolean {
  if (activeModals.length === 0) return false;

  const now = Date.now();
  if (now - lastCloseTimestamp < CLOSE_COOLDOWN_MS) {
    return false;
  }

  const top = activeModals[activeModals.length - 1];
  if (!top || top.isClosing) {
    return false;
  }

  top.isClosing = true;
  lastCloseTimestamp = now;

  // Timeout de seguridad en caso de que el componente tarde o no se desmonte
  setTimeout(() => {
    if (top && top.isClosing) {
      top.isClosing = false;
    }
  }, 800);

  if (typeof top.close === 'function') {
    try {
      top.close();
      return true;
    } catch (err) {
      console.warn(`[modalStack] Error al cerrar modal '${top.id}':`, err);
      top.isClosing = false;
    }
  }

  return false;
}

/**
 * Obtiene el ID del modal que está actualmente en la cima de la pila.
 */
export function getTopModalId(): string | null {
  if (activeModals.length === 0) return null;
  return activeModals[activeModals.length - 1].id;
}

/**
 * Verifica si un modal específico es el que está en la cima.
 */
export function isTopModal(id: string): boolean {
  return getTopModalId() === id;
}

/**
 * Retorna la cantidad de modales abiertos actualmente.
 */
export function getActiveModalsCount(): number {
  return activeModals.length;
}

// Escuchador global de teclado en fase de captura para Escape
if (typeof window !== 'undefined') {
  window.addEventListener(
    'keydown',
    (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Esc') {
        // Si hay algún modal abierto en la pila, cerrar solo el superior
        if (activeModals.length > 0) {
          e.preventDefault();
          e.stopPropagation();
          popAndCloseTopModal();
        }
      }
    },
    true // Fase de captura para interceptar antes de cualquier otro listener
  );
}
