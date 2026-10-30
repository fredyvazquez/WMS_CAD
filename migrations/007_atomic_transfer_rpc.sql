-- ==============================================================================
-- 007_atomic_transfer_rpc.sql
-- WMS Edison: Procedimiento Almacenado Atómico para Transferencias y Reubicaciones
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.transfer_inventory_atomic(
    p_source_cell_id TEXT,
    p_target_cell_id TEXT,
    p_article_id TEXT,
    p_quantity NUMERIC,
    p_notes TEXT DEFAULT NULL,
    p_reference TEXT DEFAULT NULL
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
    v_source_branch TEXT;
    v_target_branch TEXT;
    v_source_current_qty NUMERIC(14, 2) := 0.00;
    v_source_new_qty NUMERIC(14, 2) := 0.00;
    v_target_current_qty NUMERIC(14, 2) := 0.00;
    v_target_new_qty NUMERIC(14, 2) := 0.00;
    v_target_exists BOOLEAN := false;
    v_tx_out_id UUID;
    v_tx_in_id UUID;
    v_ref TEXT;
BEGIN
    v_user_id := auth.uid();
    v_role := public.current_user_role();
    v_user_branch := public.current_user_branch();

    -- Verificación de parámetros
    IF p_quantity <= 0 THEN
        RAISE EXCEPTION 'La cantidad a transferir debe ser mayor a cero (valor recibido: %).', p_quantity;
    END IF;

    IF p_source_cell_id = p_target_cell_id THEN
        RAISE EXCEPTION 'La celda origen y destino no pueden ser iguales (%).', p_source_cell_id;
    END IF;

    IF v_role = 'VENTAS' THEN
        RAISE EXCEPTION 'Acceso denegado: El rol VENTAS no tiene permisos para transferir inventario.';
    END IF;

    -- Obtener la sucursal de la celda origen
    SELECT rm.branch_id INTO v_source_branch
    FROM public.cells c
    JOIN public.racks rk ON c.rack_id = rk.id
    JOIN public.rooms rm ON rk.room_id = rm.id
    WHERE c.id = p_source_cell_id;

    IF v_source_branch IS NULL THEN
        RAISE EXCEPTION 'Celda origen no encontrada: %', p_source_cell_id;
    END IF;

    -- Obtener la sucursal de la celda destino
    SELECT rm.branch_id INTO v_target_branch
    FROM public.cells c
    JOIN public.racks rk ON c.rack_id = rk.id
    JOIN public.rooms rm ON rk.room_id = rm.id
    WHERE c.id = p_target_cell_id;

    IF v_target_branch IS NULL THEN
        RAISE EXCEPTION 'Celda destino no encontrada: %', p_target_cell_id;
    END IF;

    -- Restricción por sucursal para rol ALMACEN (debe pertenecer a la sucursal de origen)
    IF v_role = 'ALMACEN' AND v_user_branch IS NOT NULL AND v_user_branch <> v_source_branch THEN
        RAISE EXCEPTION 'Acceso denegado: La celda origen pertenece a la sucursal %, diferente a la asignada (%).', 
            v_source_branch, v_user_branch;
    END IF;

    -- Bloqueo pesimista en la celda origen (FOR UPDATE)
    SELECT quantity INTO v_source_current_qty
    FROM public.cell_inventory
    WHERE cell_id = p_source_cell_id AND article_id = p_article_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'El artículo % no existe en la celda origen %.', p_article_id, p_source_cell_id;
    END IF;

    IF v_source_current_qty < p_quantity THEN
        RAISE EXCEPTION 'Saldo insuficiente en origen: Hay % unidades disponibles pero se solicitaron %.',
            v_source_current_qty, p_quantity;
    END IF;

    v_source_new_qty := v_source_current_qty - p_quantity;

    -- Actualizar o eliminar de la celda origen
    IF v_source_new_qty = 0 THEN
        DELETE FROM public.cell_inventory
        WHERE cell_id = p_source_cell_id AND article_id = p_article_id;
    ELSE
        UPDATE public.cell_inventory
        SET quantity = v_source_new_qty, updated_at = now()
        WHERE cell_id = p_source_cell_id AND article_id = p_article_id;
    END IF;

    -- Bloqueo pesimista en la celda destino (FOR UPDATE)
    SELECT quantity INTO v_target_current_qty
    FROM public.cell_inventory
    WHERE cell_id = p_target_cell_id AND article_id = p_article_id
    FOR UPDATE;

    IF FOUND THEN
        v_target_exists := true;
    ELSE
        v_target_current_qty := 0.00;
        v_target_exists := false;
    END IF;

    v_target_new_qty := v_target_current_qty + p_quantity;

    -- Insertar o actualizar en celda destino
    IF v_target_exists THEN
        UPDATE public.cell_inventory
        SET quantity = v_target_new_qty, updated_at = now()
        WHERE cell_id = p_target_cell_id AND article_id = p_article_id;
    ELSE
        INSERT INTO public.cell_inventory (cell_id, article_id, quantity, notes, updated_at)
        VALUES (p_target_cell_id, p_article_id, v_target_new_qty, p_notes, now());
    END IF;

    -- Generar identificador de referencia común para ambas transacciones del Kardex
    v_ref := COALESCE(p_reference, 'TRF-' || TO_CHAR(now(), 'YYYYMMDD-HH24MISS') || '-' || SUBSTRING(p_article_id, 1, 8));

    -- Registro en el Kardex: Movimiento de salida de origen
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
        v_source_branch,
        p_source_cell_id,
        p_article_id,
        -p_quantity,
        v_source_new_qty,
        'TRANSFER',
        v_ref,
        COALESCE(p_notes, 'Transferencia hacia celda ' || p_target_cell_id)
    ) RETURNING id INTO v_tx_out_id;

    -- Registro en el Kardex: Movimiento de entrada a destino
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
        v_target_branch,
        p_target_cell_id,
        p_article_id,
        p_quantity,
        v_target_new_qty,
        'TRANSFER',
        v_ref,
        COALESCE(p_notes, 'Transferencia recibida desde celda ' || p_source_cell_id)
    ) RETURNING id INTO v_tx_in_id;

    RETURN jsonb_build_object(
        'success', true,
        'article_id', p_article_id,
        'quantity', p_quantity,
        'source_cell_id', p_source_cell_id,
        'source_new_quantity', v_source_new_qty,
        'target_cell_id', p_target_cell_id,
        'target_new_quantity', v_target_new_qty,
        'reference', v_ref,
        'transaction_out_id', v_tx_out_id,
        'transaction_in_id', v_tx_in_id,
        'timestamp', now()
    );
END;
$$;
