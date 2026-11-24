import { useEffect, useRef, useCallback } from 'react';
import { pushModal, isTopModal, popAndCloseTopModal } from '../utils/modalStack';

export interface UseModalCloseOptions {
  /**
   * Identificador único del modal para la pila LIFO
   */
  id: string;
  /**
   * Si el modal está actualmente visible/abierto (por defecto true)
   */
  isOpen?: boolean;
  /**
   * Función que cierra este modal
   */
  onClose: () => void;
  /**
   * Si se debe cerrar al hacer clic en el fondo oscuro/backdrop (por defecto true)
   */
  closeOnBackdropClick?: boolean;
  /**
   * Si se debe registrar en la pila global de modales (por defecto true)
   */
  registerInStack?: boolean;
}

export function useModalClose({
  id,
  isOpen = true,
  onClose,
  closeOnBackdropClick = true,
  registerInStack = true,
}: UseModalCloseOptions) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  const isMouseDownOnBackdrop = useRef(false);

  useEffect(() => {
    if (!isOpen || !registerInStack) return;

    // Registra en la pila LIFO
    const unregister = pushModal(id, () => {
      closeRef.current();
    });

    return () => {
      unregister();
    };
  }, [id, isOpen, registerInStack]);

  const handleBackdropMouseDown = useCallback((e: React.MouseEvent) => {
    if (e.target === e.currentTarget) {
      isMouseDownOnBackdrop.current = true;
    } else {
      isMouseDownOnBackdrop.current = false;
    }
  }, []);

  const handleBackdropClick = useCallback(
    (e: React.MouseEvent) => {
      if (!closeOnBackdropClick) return;

      // Solo si el mousedown empezó en el backdrop y el click terminó en el backdrop
      // (evita cierres accidentales al seleccionar texto o arrastrar desde dentro del modal)
      if (e.target === e.currentTarget && isMouseDownOnBackdrop.current) {
        e.stopPropagation();

        // Si este modal NO está en la cima, significa que hay otro modal abierto por encima.
        // Se cierra ÚNICAMENTE el modal superior de la pila sin cerrar este modal base.
        if (!isTopModal(id)) {
          popAndCloseTopModal();
          return;
        }

        // Si este modal es el superior, cerrarlo limpiamente
        popAndCloseTopModal();
      }
      isMouseDownOnBackdrop.current = false;
    },
    [id, closeOnBackdropClick]
  );

  const handleContentClick = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
  }, []);

  const handleContentMouseDown = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
  }, []);

  return {
    handleBackdropMouseDown,
    handleBackdropClick,
    handleContentClick,
    handleContentMouseDown,
    backdropProps: {
      onMouseDown: handleBackdropMouseDown,
      onClick: handleBackdropClick,
    },
    contentProps: {
      onMouseDown: handleContentMouseDown,
      onClick: handleContentClick,
    },
  };
}
