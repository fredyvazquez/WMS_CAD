-- ==============================================================================
-- 001_initial_wms_schema.sql
-- WMS Edison: Esquema Relacional Normalizado y Transaccional
-- ==============================================================================

-- 1. Extensiones necesarias
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 2. Sucursales (Branches)
CREATE TABLE IF NOT EXISTS public.branches (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    width NUMERIC(10, 2) NOT NULL DEFAULT 2000.00,
    height NUMERIC(10, 2) NOT NULL DEFAULT 1500.00,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 3. Cuartos / Naves (Rooms)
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

-- 4. Áreas / Zonas (Areas)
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

-- 5. Racks / Estanterías (Racks)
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

-- 6. Celdas de Almacenamiento (Cells)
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

-- 7. Catálogo Maestro de Artículos (Articles)
CREATE TABLE IF NOT EXISTS public.articles (
    id TEXT PRIMARY KEY, -- Clave única / SKU del artículo
    description TEXT NOT NULL DEFAULT '',
    provider TEXT,
    category TEXT,
    material_type TEXT,
    unit_cost NUMERIC(14, 2) NOT NULL DEFAULT 0.00,
    status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'SLOW', 'DAMAGED', 'OFFLINE', 'SCRAP')),
    last_revision TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 8. Inventario por Celda (Cell Inventory)
-- Modelo relación M:N con integridad estricta (no permite cantidades negativas)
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

-- 9. Kardex Transaccional Inmutable (Inventory Transactions)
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

-- 10. Índices de Alto Rendimiento para Búsqueda y Auditoría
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
