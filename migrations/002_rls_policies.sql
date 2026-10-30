-- ==============================================================================
-- 002_rls_policies.sql
-- WMS Edison: Seguridad a Nivel de Fila (Row Level Security) y Control de Roles
-- ==============================================================================

-- 1. Tabla de Perfiles de Usuario (User Profiles)
CREATE TABLE IF NOT EXISTS public.user_profiles (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    role TEXT NOT NULL DEFAULT 'ALMACEN' CHECK (role IN ('ADMIN', 'ALMACEN', 'VENTAS')),
    branch_id TEXT REFERENCES public.branches(id) ON DELETE SET NULL,
    full_name TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. Funciones de Apoyo para Consultas RLS (Security Definer para evitar recursión)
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

-- 3. Habilitar RLS en todas las tablas
ALTER TABLE public.user_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.branches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.areas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.racks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cells ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.articles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cell_inventory ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_transactions ENABLE ROW LEVEL SECURITY;

-- 4. Políticas para user_profiles
CREATE POLICY "user_profiles_select_self_or_admin"
    ON public.user_profiles FOR SELECT
    TO authenticated
    USING (id = auth.uid() OR public.current_user_role() = 'ADMIN');

CREATE POLICY "user_profiles_insert_admin"
    ON public.user_profiles FOR INSERT
    TO authenticated
    WITH CHECK (public.current_user_role() = 'ADMIN');

CREATE POLICY "user_profiles_update_self_or_admin"
    ON public.user_profiles FOR UPDATE
    TO authenticated
    USING (id = auth.uid() OR public.current_user_role() = 'ADMIN')
    WITH CHECK (id = auth.uid() OR public.current_user_role() = 'ADMIN');

CREATE POLICY "user_profiles_delete_admin"
    ON public.user_profiles FOR DELETE
    TO authenticated
    USING (public.current_user_role() = 'ADMIN');

-- 5. Políticas de Lectura Global para Catálogo y Layout
-- Todos los usuarios autenticados (ADMIN, ALMACEN, VENTAS) pueden consultar la infraestructura física
CREATE POLICY "branches_select_all" ON public.branches FOR SELECT TO authenticated USING (true);
CREATE POLICY "rooms_select_all" ON public.rooms FOR SELECT TO authenticated USING (true);
CREATE POLICY "areas_select_all" ON public.areas FOR SELECT TO authenticated USING (true);
CREATE POLICY "racks_select_all" ON public.racks FOR SELECT TO authenticated USING (true);
CREATE POLICY "cells_select_all" ON public.cells FOR SELECT TO authenticated USING (true);
CREATE POLICY "articles_select_all" ON public.articles FOR SELECT TO authenticated USING (true);
CREATE POLICY "cell_inventory_select_all" ON public.cell_inventory FOR SELECT TO authenticated USING (true);
CREATE POLICY "inventory_transactions_select_all" ON public.inventory_transactions FOR SELECT TO authenticated USING (true);

-- 6. Políticas de Modificación de Geometría CAD (Solo ADMIN)
CREATE POLICY "branches_admin_write" ON public.branches FOR ALL TO authenticated
    USING (public.current_user_role() = 'ADMIN')
    WITH CHECK (public.current_user_role() = 'ADMIN');

CREATE POLICY "rooms_admin_write" ON public.rooms FOR ALL TO authenticated
    USING (public.current_user_role() = 'ADMIN')
    WITH CHECK (public.current_user_role() = 'ADMIN');

CREATE POLICY "areas_admin_write" ON public.areas FOR ALL TO authenticated
    USING (public.current_user_role() = 'ADMIN')
    WITH CHECK (public.current_user_role() = 'ADMIN');

CREATE POLICY "racks_admin_write" ON public.racks FOR ALL TO authenticated
    USING (public.current_user_role() = 'ADMIN')
    WITH CHECK (public.current_user_role() = 'ADMIN');

CREATE POLICY "cells_admin_write" ON public.cells FOR ALL TO authenticated
    USING (public.current_user_role() = 'ADMIN')
    WITH CHECK (public.current_user_role() = 'ADMIN');

-- 7. Políticas de Artículos (ADMIN y ALMACEN pueden dar de alta/actualizar artículos)
CREATE POLICY "articles_admin_almacen_write" ON public.articles FOR INSERT TO authenticated
    WITH CHECK (public.current_user_role() IN ('ADMIN', 'ALMACEN'));

CREATE POLICY "articles_admin_almacen_update" ON public.articles FOR UPDATE TO authenticated
    USING (public.current_user_role() IN ('ADMIN', 'ALMACEN'))
    WITH CHECK (public.current_user_role() IN ('ADMIN', 'ALMACEN'));

CREATE POLICY "articles_admin_delete" ON public.articles FOR DELETE TO authenticated
    USING (public.current_user_role() = 'ADMIN');

-- 8. Políticas de Inventario por Celda (cell_inventory)
-- VENTAS: Bloqueado totalmente para mutaciones
-- ALMACEN: Solo puede mutar celdas de su sucursal asignada (o todas si branch_id es null)
-- ADMIN: Control total
CREATE POLICY "cell_inventory_write_permission" ON public.cell_inventory FOR ALL TO authenticated
    USING (
        public.current_user_role() = 'ADMIN' OR (
            public.current_user_role() = 'ALMACEN' AND (
                public.current_user_branch() IS NULL OR
                public.current_user_branch() = (
                    SELECT rm.branch_id
                    FROM public.cells c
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
                    SELECT rm.branch_id
                    FROM public.cells c
                    JOIN public.racks rk ON c.rack_id = rk.id
                    JOIN public.rooms rm ON rk.room_id = rm.id
                    WHERE c.id = cell_inventory.cell_id
                )
            )
        )
    );

-- 9. Políticas para Kardex (inventory_transactions)
-- El kardex es inmutable: solo INSERT permitido, UPDATE y DELETE bloqueados por omisión de política
CREATE POLICY "inventory_transactions_insert" ON public.inventory_transactions FOR INSERT TO authenticated
    WITH CHECK (public.current_user_role() IN ('ADMIN', 'ALMACEN'));

-- 10. Trigger de auto-creación de perfil al registrar usuario en Supabase Auth
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
BEGIN
    INSERT INTO public.user_profiles (id, full_name, role)
    VALUES (
        new.id, 
        COALESCE(new.raw_user_meta_data->>'full_name', new.email),
        COALESCE(new.raw_user_meta_data->>'role', 'ALMACEN')
    )
    ON CONFLICT (id) DO NOTHING;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();
