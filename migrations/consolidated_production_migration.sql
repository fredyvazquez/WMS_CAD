-- ==============================================================================
-- consolidated_production_migration.sql
-- WMS Edison: Migración Consolidada Completa para Producción
-- Ejecuta todo el esquema relacional, RLS, RPCs atómicos, migración de datos y usuarios semilla.
-- ==============================================================================

BEGIN;

-- ==============================================================================
-- PARTE 1: Extensiones y Tablas Normalizadas
-- ==============================================================================
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS public.branches (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    width NUMERIC(10, 2) NOT NULL DEFAULT 2000.00,
    height NUMERIC(10, 2) NOT NULL DEFAULT 1500.00,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.rooms (
    id TEXT PRIMARY KEY,
    branch_id TEXT NOT NULL REFERENCES public.branches(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    level INT NOT NULL DEFAULT 0,
    x NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
    y NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
    width NUMERIC(10, 2) NOT NULL DEFAULT 1000.00,
    height NUMERIC(10, 2) NOT NULL DEFAULT 800.00,
    color TEXT,
    is_locked BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.areas (
    id TEXT PRIMARY KEY,
    room_id TEXT NOT NULL REFERENCES public.rooms(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    x NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
    y NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
    width NUMERIC(10, 2) NOT NULL DEFAULT 400.00,
    height NUMERIC(10, 2) NOT NULL DEFAULT 300.00,
    color TEXT NOT NULL DEFAULT 'rgba(255, 255, 0, 0.2)',
    is_locked BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.racks (
    id TEXT PRIMARY KEY,
    room_id TEXT NOT NULL REFERENCES public.rooms(id) ON DELETE CASCADE,
    area_id TEXT REFERENCES public.areas(id) ON DELETE SET NULL,
    name TEXT NOT NULL,
    x NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
    y NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
    rotation NUMERIC(8, 2) NOT NULL DEFAULT 0.00,
    width NUMERIC(10, 2) NOT NULL DEFAULT 200.00,
    depth NUMERIC(10, 2) NOT NULL DEFAULT 60.00,
    height NUMERIC(10, 2) NOT NULL DEFAULT 250.00,
    rows INT NOT NULL DEFAULT 4,
    cols INT NOT NULL DEFAULT 5,
    color TEXT,
    is_locked BOOLEAN NOT NULL DEFAULT false,
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.cells (
    id TEXT PRIMARY KEY,
    rack_id TEXT NOT NULL REFERENCES public.racks(id) ON DELETE CASCADE,
    row INT NOT NULL,
    col INT NOT NULL,
    barcode_location TEXT UNIQUE,
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_rack_row_col UNIQUE (rack_id, row, col)
);

CREATE TABLE IF NOT EXISTS public.articles (
    id TEXT PRIMARY KEY,
    description TEXT NOT NULL DEFAULT '',
    provider TEXT,
    category TEXT,
    material_type TEXT,
    unit_cost NUMERIC(14, 2) NOT NULL DEFAULT 0.00,
    status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'SLOW', 'DAMAGED', 'OFFLINE', 'SCRAP', 'FLAG_AUDIT_NEGATIVE')),
    last_revision TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.cell_inventory (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    cell_id TEXT NOT NULL REFERENCES public.cells(id) ON DELETE CASCADE,
    article_id TEXT NOT NULL REFERENCES public.articles(id) ON DELETE CASCADE,
    quantity NUMERIC(14, 2) NOT NULL DEFAULT 0.00,
    notes TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_cell_article UNIQUE (cell_id, article_id),
    CONSTRAINT positive_or_zero_qty CHECK (quantity >= 0)
);

CREATE TABLE IF NOT EXISTS public.inventory_transactions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    timestamp TIMESTAMPTZ NOT NULL DEFAULT now(),
    user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    branch_id TEXT REFERENCES public.branches(id) ON DELETE SET NULL,
    cell_id TEXT REFERENCES public.cells(id) ON DELETE SET NULL,
    article_id TEXT NOT NULL REFERENCES public.articles(id) ON DELETE RESTRICT,
    delta NUMERIC(14, 2) NOT NULL,
    balance_after NUMERIC(14, 2) NOT NULL DEFAULT 0.00,
    transaction_type TEXT NOT NULL CHECK (
        transaction_type IN ('SCAN_IN', 'SCAN_OUT', 'AUDIT_ADJUST', 'TRANSFER', 'INITIAL_IMPORT', 'MANUAL_EDIT')
    ),
    reference TEXT,
    notes TEXT
);

CREATE INDEX IF NOT EXISTS idx_rooms_branch ON public.rooms(branch_id);
CREATE INDEX IF NOT EXISTS idx_areas_room ON public.areas(room_id);
CREATE INDEX IF NOT EXISTS idx_racks_room ON public.racks(room_id);
CREATE INDEX IF NOT EXISTS idx_racks_area ON public.racks(area_id);
CREATE INDEX IF NOT EXISTS idx_cells_rack ON public.cells(rack_id);
CREATE INDEX IF NOT EXISTS idx_cells_barcode ON public.cells(barcode_location);
CREATE INDEX IF NOT EXISTS idx_cell_inventory_cell ON public.cell_inventory(cell_id);
CREATE INDEX IF NOT EXISTS idx_cell_inventory_article ON public.cell_inventory(article_id);
CREATE INDEX IF NOT EXISTS idx_inventory_tx_article ON public.inventory_transactions(article_id);
CREATE INDEX IF NOT EXISTS idx_inventory_tx_cell ON public.inventory_transactions(cell_id);
CREATE INDEX IF NOT EXISTS idx_inventory_tx_branch ON public.inventory_transactions(branch_id);
CREATE INDEX IF NOT EXISTS idx_inventory_tx_timestamp ON public.inventory_transactions(timestamp DESC);

-- ==============================================================================
-- PARTE 2: Seguridad RLS y Perfiles
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.user_profiles (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    role TEXT NOT NULL DEFAULT 'ALMACEN' CHECK (role IN ('ADMIN', 'ALMACEN', 'VENTAS')),
    branch_id TEXT REFERENCES public.branches(id) ON DELETE SET NULL,
    full_name TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role FROM public.user_profiles WHERE id = auth.uid();
$$;

CREATE OR REPLACE FUNCTION public.current_user_branch()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT branch_id FROM public.user_profiles WHERE id = auth.uid();
$$;

ALTER TABLE public.user_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.branches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.areas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.racks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cells ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.articles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cell_inventory ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_transactions ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
    DROP POLICY IF EXISTS "user_profiles_select_self_or_admin" ON public.user_profiles;
    DROP POLICY IF EXISTS "user_profiles_insert_admin" ON public.user_profiles;
    DROP POLICY IF EXISTS "user_profiles_update_self_or_admin" ON public.user_profiles;
    DROP POLICY IF EXISTS "user_profiles_delete_admin" ON public.user_profiles;

    DROP POLICY IF EXISTS "branches_select_all" ON public.branches;
    DROP POLICY IF EXISTS "rooms_select_all" ON public.rooms;
    DROP POLICY IF EXISTS "areas_select_all" ON public.areas;
    DROP POLICY IF EXISTS "racks_select_all" ON public.racks;
    DROP POLICY IF EXISTS "cells_select_all" ON public.cells;
    DROP POLICY IF EXISTS "articles_select_all" ON public.articles;
    DROP POLICY IF EXISTS "cell_inventory_select_all" ON public.cell_inventory;
    DROP POLICY IF EXISTS "inventory_transactions_select_all" ON public.inventory_transactions;

    DROP POLICY IF EXISTS "branches_admin_write" ON public.branches;
    DROP POLICY IF EXISTS "rooms_admin_write" ON public.rooms;
    DROP POLICY IF EXISTS "areas_admin_write" ON public.areas;
    DROP POLICY IF EXISTS "racks_admin_write" ON public.racks;
    DROP POLICY IF EXISTS "cells_admin_write" ON public.cells;

    DROP POLICY IF EXISTS "articles_admin_almacen_write" ON public.articles;
    DROP POLICY IF EXISTS "articles_admin_almacen_update" ON public.articles;
    DROP POLICY IF EXISTS "articles_admin_delete" ON public.articles;

    DROP POLICY IF EXISTS "cell_inventory_write_permission" ON public.cell_inventory;
    DROP POLICY IF EXISTS "inventory_transactions_insert" ON public.inventory_transactions;
END $$;

CREATE POLICY "user_profiles_select_self_or_admin" ON public.user_profiles FOR SELECT TO authenticated
    USING (id = auth.uid() OR public.current_user_role() = 'ADMIN');
CREATE POLICY "user_profiles_insert_admin" ON public.user_profiles FOR INSERT TO authenticated
    WITH CHECK (public.current_user_role() = 'ADMIN');
CREATE POLICY "user_profiles_update_self_or_admin" ON public.user_profiles FOR UPDATE TO authenticated
    USING (id = auth.uid() OR public.current_user_role() = 'ADMIN')
    WITH CHECK (id = auth.uid() OR public.current_user_role() = 'ADMIN');
CREATE POLICY "user_profiles_delete_admin" ON public.user_profiles FOR DELETE TO authenticated
    USING (public.current_user_role() = 'ADMIN');

CREATE POLICY "branches_select_all" ON public.branches FOR SELECT TO authenticated USING (true);
CREATE POLICY "rooms_select_all" ON public.rooms FOR SELECT TO authenticated USING (true);
CREATE POLICY "areas_select_all" ON public.areas FOR SELECT TO authenticated USING (true);
CREATE POLICY "racks_select_all" ON public.racks FOR SELECT TO authenticated USING (true);
CREATE POLICY "cells_select_all" ON public.cells FOR SELECT TO authenticated USING (true);
CREATE POLICY "articles_select_all" ON public.articles FOR SELECT TO authenticated USING (true);
CREATE POLICY "cell_inventory_select_all" ON public.cell_inventory FOR SELECT TO authenticated USING (true);
CREATE POLICY "inventory_transactions_select_all" ON public.inventory_transactions FOR SELECT TO authenticated USING (true);

CREATE POLICY "branches_admin_write" ON public.branches FOR ALL TO authenticated
    USING (public.current_user_role() = 'ADMIN') WITH CHECK (public.current_user_role() = 'ADMIN');
CREATE POLICY "rooms_admin_write" ON public.rooms FOR ALL TO authenticated
    USING (public.current_user_role() = 'ADMIN') WITH CHECK (public.current_user_role() = 'ADMIN');
CREATE POLICY "areas_admin_write" ON public.areas FOR ALL TO authenticated
    USING (public.current_user_role() = 'ADMIN') WITH CHECK (public.current_user_role() = 'ADMIN');
CREATE POLICY "racks_admin_write" ON public.racks FOR ALL TO authenticated
    USING (public.current_user_role() = 'ADMIN') WITH CHECK (public.current_user_role() = 'ADMIN');
CREATE POLICY "cells_admin_write" ON public.cells FOR ALL TO authenticated
    USING (public.current_user_role() = 'ADMIN') WITH CHECK (public.current_user_role() = 'ADMIN');

CREATE POLICY "articles_admin_almacen_write" ON public.articles FOR INSERT TO authenticated
    WITH CHECK (public.current_user_role() IN ('ADMIN', 'ALMACEN'));
CREATE POLICY "articles_admin_almacen_update" ON public.articles FOR UPDATE TO authenticated
    USING (public.current_user_role() IN ('ADMIN', 'ALMACEN'))
    WITH CHECK (public.current_user_role() IN ('ADMIN', 'ALMACEN'));
CREATE POLICY "articles_admin_delete" ON public.articles FOR DELETE TO authenticated
    USING (public.current_user_role() = 'ADMIN');

CREATE POLICY "cell_inventory_write_permission" ON public.cell_inventory FOR ALL TO authenticated
    USING (
        public.current_user_role() = 'ADMIN' OR (
            public.current_user_role() = 'ALMACEN' AND (
                public.current_user_branch() IS NULL OR
                public.current_user_branch() = (
                    SELECT rm.branch_id FROM public.cells c
                    JOIN public.racks rk ON c.rack_id = rk.id
                    JOIN public.rooms rm ON rk.room_id = rm.id
                    WHERE c.id = cell_inventory.cell_id
                )
            )
        )
    )
    WITH CHECK (
        public.current_user_role() = 'ADMIN' OR (
            public.current_user_role() = 'ALMACEN' AND (
                public.current_user_branch() IS NULL OR
                public.current_user_branch() = (
                    SELECT rm.branch_id FROM public.cells c
                    JOIN public.racks rk ON c.rack_id = rk.id
                    JOIN public.rooms rm ON rk.room_id = rm.id
                    WHERE c.id = cell_inventory.cell_id
                )
            )
        )
    );

CREATE POLICY "inventory_transactions_insert" ON public.inventory_transactions FOR INSERT TO authenticated
    WITH CHECK (public.current_user_role() IN ('ADMIN', 'ALMACEN'));

-- ==============================================================================
-- PARTE 3: RPCs Atómicos
-- ==============================================================================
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

    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'No autorizado: Se requiere sesión de usuario activa.';
    END IF;

    IF v_role = 'VENTAS' THEN
        RAISE EXCEPTION 'Acceso denegado: El rol VENTAS no tiene permisos de modificación de inventario.';
    END IF;

    SELECT rm.branch_id INTO v_cell_branch
    FROM public.cells c
    JOIN public.racks rk ON c.rack_id = rk.id
    JOIN public.rooms rm ON rk.room_id = rm.id
    WHERE c.id = p_cell_id;

    IF v_cell_branch IS NULL THEN
        RAISE EXCEPTION 'Celda no encontrada: el ID % no existe en la infraestructura.', p_cell_id;
    END IF;

    IF v_role = 'ALMACEN' AND v_user_branch IS NOT NULL AND v_user_branch <> v_cell_branch THEN
        RAISE EXCEPTION 'Acceso denegado: La celda pertenece a la sucursal %, diferente a la asignada (%).', v_cell_branch, v_user_branch;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.articles WHERE id = p_article_id) THEN
        INSERT INTO public.articles (id, description, status)
        VALUES (p_article_id, 'Articulo ingresado en escaneo: ' || p_article_id, 'ACTIVE');
    END IF;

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

    IF v_new_qty < 0 THEN
        RAISE EXCEPTION 'Stock insuficiente en la celda: Saldo actual % no permite descontar % (resultaría en %).', 
            v_current_qty, ABS(p_delta), v_new_qty;
    END IF;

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

    INSERT INTO public.inventory_transactions (
        user_id, branch_id, cell_id, article_id, delta, balance_after, transaction_type, reference, notes
    ) VALUES (
        v_user_id, v_cell_branch, p_cell_id, p_article_id, p_delta, v_new_qty, p_transaction_type, p_reference, p_notes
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
    SELECT id INTO v_cell_id
    FROM public.cells
    WHERE barcode_location = p_barcode_location OR id = p_barcode_location
    LIMIT 1;

    IF v_cell_id IS NULL THEN
        RAISE EXCEPTION 'Ubicación no encontrada para el código de barras: %', p_barcode_location;
    END IF;

    RETURN public.adjust_inventory_atomic(
        v_cell_id, p_article_id, p_delta, p_transaction_type, p_barcode_location, p_notes
    );
END;
$$;

COMMIT;
