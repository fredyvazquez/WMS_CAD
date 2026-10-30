-- ==============================================================================
-- 003_atomic_inventory_rpc.sql
-- WMS Edison: Procedimientos Almacenados Atómicos con Bloqueo Concurrente (FOR UPDATE)
-- ==============================================================================

-- 1. Función Atómica de Ajuste de Inventario por Cell ID
CREATE OR REPLACE FUNCTION public.adjust_inventory_atomic(
    p_cell_id TEXT,
    p_article_id TEXT,
    p_delta NUMERIC,
    p_transaction_type TEXT DEFAULT 'AUDIT_ADJUST',
    p_reference TEXT DEFAULT NULL,
    p_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_user_id UUID;
    v_role TEXT;
    v_user_branch TEXT;
    v_cell_branch TEXT;
    v_current_qty NUMERIC(14, 2) := 0.00;
    v_new_qty NUMERIC(14, 2) := 0.00;
    v_row_exists BOOLEAN := false;
    v_transaction_id UUID;
BEGIN
    v_user_id := auth.uid();
    v_role := public.current_user_role();
    v_user_branch := public.current_user_branch();

    -- Verificación de permisos y autenticación
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'No autorizado: Se requiere sesión de usuario activa.';
    END IF;

    IF v_role = 'VENTAS' THEN
        RAISE EXCEPTION 'Acceso denegado: El rol VENTAS no tiene permisos de modificación de inventario.';
    END IF;

    -- Obtener la sucursal de la celda especificada
    SELECT rm.branch_id INTO v_cell_branch
    FROM public.cells c
    JOIN public.racks rk ON c.rack_id = rk.id
    JOIN public.rooms rm ON rk.room_id = rm.id
    WHERE c.id = p_cell_id;

    IF v_cell_branch IS NULL THEN
        RAISE EXCEPTION 'Celda no encontrada: el ID % no existe en la infraestructura.', p_cell_id;
    END IF;

    -- Restricción por sucursal para rol ALMACEN
    IF v_role = 'ALMACEN' AND v_user_branch IS NOT NULL AND v_user_branch <> v_cell_branch THEN
        RAISE EXCEPTION 'Acceso denegado: La celda pertenece a la sucursal %, diferente a la asignada (%).', v_cell_branch, v_user_branch;
    END IF;

    -- Verificar que el artículo exista en el catálogo maestro
    IF NOT EXISTS (SELECT 1 FROM public.articles WHERE id = p_article_id) THEN
        -- Si no existe, crear registro base automáticamente para evitar bloqueo operativo
        INSERT INTO public.articles (id, description, status)
        VALUES (p_article_id, 'Articulo ingresado en escaneo: ' || p_article_id, 'ACTIVE');
    END IF;

    -- Bloqueo pesimista de concurrencia a nivel de fila (FOR UPDATE)
    SELECT quantity INTO v_current_qty
    FROM public.cell_inventory
    WHERE cell_id = p_cell_id AND article_id = p_article_id
    FOR UPDATE;

    IF FOUND THEN
        v_row_exists := true;
    ELSE
        v_current_qty := 0.00;
        v_row_exists := false;
    END IF;

    v_new_qty := v_current_qty + p_delta;

    -- Validación estricta de saldo negativo en celda
    IF v_new_qty < 0 THEN
        RAISE EXCEPTION 'Stock insuficiente en la celda: Saldo actual % no permite descontar % (resultaría en %).', 
            v_current_qty, ABS(p_delta), v_new_qty;
    END IF;

    -- Actualización o eliminación si llega a cero
    IF v_row_exists THEN
        IF v_new_qty = 0 THEN
            DELETE FROM public.cell_inventory 
            WHERE cell_id = p_cell_id AND article_id = p_article_id;
        ELSE
            UPDATE public.cell_inventory 
            SET quantity = v_new_qty, updated_at = now()
            WHERE cell_id = p_cell_id AND article_id = p_article_id;
        END IF;
    ELSE
        IF v_new_qty > 0 THEN
            INSERT INTO public.cell_inventory (cell_id, article_id, quantity, notes, updated_at)
            VALUES (p_cell_id, p_article_id, v_new_qty, p_notes, now());
        END IF;
    END IF;

    -- Registro en el Kardex Transaccional Inmutable
    INSERT INTO public.inventory_transactions (
        user_id,
        branch_id,
        cell_id,
        article_id,
        delta,
        balance_after,
        transaction_type,
        reference,
        notes
    ) VALUES (
        v_user_id,
        v_cell_branch,
        p_cell_id,
        p_article_id,
        p_delta,
        v_new_qty,
        p_transaction_type,
        p_reference,
        p_notes
    ) RETURNING id INTO v_transaction_id;

    RETURN jsonb_build_object(
        'success', true,
        'cell_id', p_cell_id,
        'branch_id', v_cell_branch,
        'article_id', p_article_id,
        'delta', p_delta,
        'previous_quantity', v_current_qty,
        'new_quantity', v_new_qty,
        'transaction_id', v_transaction_id,
        'timestamp', now()
    );
END;
$$;

-- 2. Función Atómica de Ajuste por Código de Barras de Ubicación (Modo Pistola)
CREATE OR REPLACE FUNCTION public.adjust_inventory_by_barcode(
    p_barcode_location TEXT,
    p_article_id TEXT,
    p_delta NUMERIC,
    p_transaction_type TEXT DEFAULT 'SCAN_IN',
    p_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_cell_id TEXT;
BEGIN
    -- Localizar celda por barcode_location o por ID directo
    SELECT id INTO v_cell_id
    FROM public.cells
    WHERE barcode_location = p_barcode_location OR id = p_barcode_location
    LIMIT 1;

    IF v_cell_id IS NULL THEN
        RAISE EXCEPTION 'Ubicación no encontrada para el código de barras: %', p_barcode_location;
    END IF;

    RETURN public.adjust_inventory_atomic(
        v_cell_id,
        p_article_id,
        p_delta,
        p_transaction_type,
        p_barcode_location,
        p_notes
    );
END;
$$;
