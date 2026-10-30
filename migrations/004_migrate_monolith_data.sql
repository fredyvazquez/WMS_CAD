-- ==============================================================================
-- 004_migrate_monolith_data.sql
-- WMS Edison: Migración de Datos desde el Monolito JSON (layout_state) a Tablas Normalizadas
-- ==============================================================================

DO $$
DECLARE
    v_state JSONB;
    v_branch JSONB;
    v_room JSONB;
    v_area JSONB;
    v_rack JSONB;
    v_cell JSONB;
    v_item JSONB;
    v_art JSONB;
    v_cell_id TEXT;
    v_barcode TEXT;
    v_article_id TEXT;
    v_qty NUMERIC(14, 2);
    v_count_branches INT := 0;
    v_count_rooms INT := 0;
    v_count_areas INT := 0;
    v_count_racks INT := 0;
    v_count_cells INT := 0;
    v_count_inventory INT := 0;
    v_count_articles INT := 0;
BEGIN
    -- 1. Verificar si existe la tabla layout_state y el registro default-layout
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.tables 
        WHERE table_schema = 'public' AND table_name = 'layout_state'
    ) THEN
        RAISE NOTICE 'Tabla layout_state no encontrada. Omitiendo migración de datos legacy.';
        RETURN;
    END IF;

    SELECT state INTO v_state 
    FROM public.layout_state 
    WHERE id = 'default-layout';

    IF v_state IS NULL THEN
        RAISE NOTICE 'No se encontró estado guardado con id default-layout.';
        RETURN;
    END IF;

    RAISE NOTICE 'Iniciando deserialización de layout_state...';

    -- 2. Migrar Catálogo Maestro de Artículos
    IF v_state ? 'articles' AND jsonb_typeof(v_state->'articles') = 'array' THEN
        FOR v_art IN SELECT * FROM jsonb_array_elements(v_state->'articles')
        LOOP
            IF v_art->>'id' IS NOT NULL AND TRIM(v_art->>'id') <> '' THEN
                INSERT INTO public.articles (
                    id,
                    description,
                    provider,
                    category,
                    material_type,
                    status,
                    last_revision
                ) VALUES (
                    TRIM(UPPER(v_art->>'id')),
                    COALESCE(v_art->>'description', ''),
                    NULLIF(TRIM(v_art->>'provider'), ''),
                    NULLIF(TRIM(v_art->>'category'), ''),
                    NULLIF(TRIM(v_art->>'materialType'), ''),
                    COALESCE(NULLIF(v_art->>'status', ''), 'ACTIVE'),
                    NULLIF(TRIM(v_art->>'lastRevision'), '')
                )
                ON CONFLICT (id) DO UPDATE SET
                    description = CASE WHEN EXCLUDED.description <> '' THEN EXCLUDED.description ELSE public.articles.description END,
                    provider = COALESCE(EXCLUDED.provider, public.articles.provider),
                    category = COALESCE(EXCLUDED.category, public.articles.category),
                    status = COALESCE(EXCLUDED.status, public.articles.status);
                v_count_articles := v_count_articles + 1;
            END IF;
        END LOOP;
    END IF;

    -- 3. Migrar Ramas (Branches), Cuartos, Áreas, Racks y Celdas
    IF v_state ? 'branches' AND jsonb_typeof(v_state->'branches') = 'array' THEN
        FOR v_branch IN SELECT * FROM jsonb_array_elements(v_state->'branches')
        LOOP
            INSERT INTO public.branches (id, name, width, height)
            VALUES (
                v_branch->>'id',
                COALESCE(v_branch->>'name', 'SUCURSAL'),
                COALESCE((v_branch->>'width')::NUMERIC, 2000),
                COALESCE((v_branch->>'height')::NUMERIC, 1500)
            )
            ON CONFLICT (id) DO UPDATE SET
                name = EXCLUDED.name,
                width = EXCLUDED.width,
                height = EXCLUDED.height;
            v_count_branches := v_count_branches + 1;

            -- Cuartos / Rooms
            IF v_branch ? 'rooms' AND jsonb_typeof(v_branch->'rooms') = 'array' THEN
                FOR v_room IN SELECT * FROM jsonb_array_elements(v_branch->'rooms')
                LOOP
                    INSERT INTO public.rooms (id, branch_id, name, level, x, y, width, height, color, is_locked)
                    VALUES (
                        v_room->>'id',
                        v_branch->>'id',
                        COALESCE(v_room->>'name', 'Cuarto'),
                        COALESCE((v_room->>'level')::INT, 0),
                        COALESCE((v_room->>'x')::NUMERIC, 0),
                        COALESCE((v_room->>'y')::NUMERIC, 0),
                        COALESCE((v_room->>'width')::NUMERIC, 1000),
                        COALESCE((v_room->>'height')::NUMERIC, 800),
                        v_room->>'color',
                        COALESCE((v_room->>'isLocked')::BOOLEAN, false)
                    )
                    ON CONFLICT (id) DO UPDATE SET
                        name = EXCLUDED.name,
                        level = EXCLUDED.level,
                        x = EXCLUDED.x,
                        y = EXCLUDED.y,
                        width = EXCLUDED.width,
                        height = EXCLUDED.height;
                    v_count_rooms := v_count_rooms + 1;

                    -- Áreas / Zonas
                    IF v_room ? 'areas' AND jsonb_typeof(v_room->'areas') = 'array' THEN
                        FOR v_area IN SELECT * FROM jsonb_array_elements(v_room->'areas')
                        LOOP
                            INSERT INTO public.areas (id, room_id, name, x, y, width, height, color, is_locked)
                            VALUES (
                                v_area->>'id',
                                v_room->>'id',
                                COALESCE(v_area->>'name', 'Área'),
                                COALESCE((v_area->>'x')::NUMERIC, 0),
                                COALESCE((v_area->>'y')::NUMERIC, 0),
                                COALESCE((v_area->>'width')::NUMERIC, 400),
                                COALESCE((v_area->>'height')::NUMERIC, 300),
                                COALESCE(v_area->>'color', 'rgba(255, 255, 0, 0.2)'),
                                COALESCE((v_area->>'isLocked')::BOOLEAN, false)
                            )
                            ON CONFLICT (id) DO UPDATE SET
                                name = EXCLUDED.name,
                                x = EXCLUDED.x,
                                y = EXCLUDED.y;
                            v_count_areas := v_count_areas + 1;

                            -- Racks dentro de Áreas
                            IF v_area ? 'racks' AND jsonb_typeof(v_area->'racks') = 'array' THEN
                                FOR v_rack IN SELECT * FROM jsonb_array_elements(v_area->'racks')
                                LOOP
                                    INSERT INTO public.racks (id, room_id, area_id, name, x, y, rotation, width, depth, height, rows, cols, color, is_locked, notes)
                                    VALUES (
                                        v_rack->>'id',
                                        v_room->>'id',
                                        v_area->>'id',
                                        COALESCE(v_rack->>'name', 'RACK'),
                                        COALESCE((v_rack->>'x')::NUMERIC, 0),
                                        COALESCE((v_rack->>'y')::NUMERIC, 0),
                                        COALESCE((v_rack->>'rotation')::NUMERIC, 0),
                                        COALESCE((v_rack->>'width')::NUMERIC, 200),
                                        COALESCE((v_rack->>'depth')::NUMERIC, 60),
                                        COALESCE((v_rack->>'height')::NUMERIC, 250),
                                        COALESCE((v_rack->>'rows')::INT, 4),
                                        COALESCE((v_rack->>'cols')::INT, 5),
                                        v_rack->>'color',
                                        COALESCE((v_rack->>'isLocked')::BOOLEAN, false),
                                        v_rack->>'notes'
                                    )
                                    ON CONFLICT (id) DO UPDATE SET
                                        name = EXCLUDED.name,
                                        x = EXCLUDED.x,
                                        y = EXCLUDED.y,
                                        rotation = EXCLUDED.rotation;
                                    v_count_racks := v_count_racks + 1;

                                    -- Celdas dentro de Racks en Área
                                    IF v_rack ? 'cells' AND jsonb_typeof(v_rack->'cells') = 'array' THEN
                                        FOR v_cell IN SELECT * FROM jsonb_array_elements(v_rack->'cells')
                                        LOOP
                                            v_cell_id := COALESCE(v_cell->>'id', (v_rack->>'id') || '-r' || (v_cell->>'row') || '-c' || (v_cell->>'col'));
                                            v_barcode := 'LOC-' || (v_branch->>'id') || '-' || (v_rack->>'name') || '-R' || (v_cell->>'row') || '-C' || (v_cell->>'col');
                                            
                                            INSERT INTO public.cells (id, rack_id, row, col, barcode_location, notes)
                                            VALUES (
                                                v_cell_id,
                                                v_rack->>'id',
                                                (v_cell->>'row')::INT,
                                                (v_cell->>'col')::INT,
                                                v_barcode,
                                                v_cell->>'notes'
                                            )
                                            ON CONFLICT (rack_id, row, col) DO UPDATE SET
                                                barcode_location = EXCLUDED.barcode_location;
                                            v_count_cells := v_count_cells + 1;

                                            -- Inventario directo (simple)
                                            IF v_cell->>'articleId' IS NOT NULL AND TRIM(v_cell->>'articleId') <> '' THEN
                                                v_article_id := TRIM(UPPER(v_cell->>'articleId'));
                                                v_qty := GREATEST(0, COALESCE((v_cell->>'quantity')::NUMERIC, 1));
                                                
                                                INSERT INTO public.articles (id, description, status)
                                                VALUES (v_article_id, v_article_id, 'ACTIVE')
                                                ON CONFLICT (id) DO NOTHING;

                                                INSERT INTO public.cell_inventory (cell_id, article_id, quantity)
                                                VALUES (v_cell_id, v_article_id, v_qty)
                                                ON CONFLICT (cell_id, article_id) DO UPDATE SET
                                                    quantity = EXCLUDED.quantity;
                                                v_count_inventory := v_count_inventory + 1;
                                            END IF;

                                            -- Items múltiples dentro de la celda
                                            IF v_cell ? 'items' AND jsonb_typeof(v_cell->'items') = 'array' THEN
                                                FOR v_item IN SELECT * FROM jsonb_array_elements(v_cell->'items')
                                                LOOP
                                                    IF v_item->>'articleId' IS NOT NULL AND TRIM(v_item->>'articleId') <> '' THEN
                                                        v_article_id := TRIM(UPPER(v_item->>'articleId'));
                                                        v_qty := GREATEST(0, COALESCE((v_item->>'quantity')::NUMERIC, 1));

                                                        INSERT INTO public.articles (id, description, status)
                                                        VALUES (v_article_id, v_article_id, 'ACTIVE')
                                                        ON CONFLICT (id) DO NOTHING;

                                                        INSERT INTO public.cell_inventory (cell_id, article_id, quantity, notes)
                                                        VALUES (v_cell_id, v_article_id, v_qty, v_item->>'notes')
                                                        ON CONFLICT (cell_id, article_id) DO UPDATE SET
                                                            quantity = EXCLUDED.quantity;
                                                        v_count_inventory := v_count_inventory + 1;
                                                    END IF;
                                                END LOOP;
                                            END IF;
                                        END LOOP;
                                    END IF;
                                END LOOP;
                            END IF;
                        END LOOP;
                    END IF;

                    -- Racks directos en cuarto (sin área)
                    IF v_room ? 'racks' AND jsonb_typeof(v_room->'racks') = 'array' THEN
                        FOR v_rack IN SELECT * FROM jsonb_array_elements(v_room->'racks')
                        LOOP
                            INSERT INTO public.racks (id, room_id, area_id, name, x, y, rotation, width, depth, height, rows, cols, color, is_locked, notes)
                            VALUES (
                                v_rack->>'id',
                                v_room->>'id',
                                NULL,
                                COALESCE(v_rack->>'name', 'RACK'),
                                COALESCE((v_rack->>'x')::NUMERIC, 0),
                                COALESCE((v_rack->>'y')::NUMERIC, 0),
                                COALESCE((v_rack->>'rotation')::NUMERIC, 0),
                                COALESCE((v_rack->>'width')::NUMERIC, 200),
                                COALESCE((v_rack->>'depth')::NUMERIC, 60),
                                COALESCE((v_rack->>'height')::NUMERIC, 250),
                                COALESCE((v_rack->>'rows')::INT, 4),
                                COALESCE((v_rack->>'cols')::INT, 5),
                                v_rack->>'color',
                                COALESCE((v_rack->>'isLocked')::BOOLEAN, false),
                                v_rack->>'notes'
                            )
                            ON CONFLICT (id) DO UPDATE SET
                                name = EXCLUDED.name,
                                x = EXCLUDED.x,
                                y = EXCLUDED.y,
                                rotation = EXCLUDED.rotation;
                            v_count_racks := v_count_racks + 1;

                            -- Celdas en rack directo
                            IF v_rack ? 'cells' AND jsonb_typeof(v_rack->'cells') = 'array' THEN
                                FOR v_cell IN SELECT * FROM jsonb_array_elements(v_rack->'cells')
                                LOOP
                                    v_cell_id := COALESCE(v_cell->>'id', (v_rack->>'id') || '-r' || (v_cell->>'row') || '-c' || (v_cell->>'col'));
                                    v_barcode := 'LOC-' || (v_branch->>'id') || '-' || (v_rack->>'name') || '-R' || (v_cell->>'row') || '-C' || (v_cell->>'col');

                                    INSERT INTO public.cells (id, rack_id, row, col, barcode_location, notes)
                                    VALUES (
                                        v_cell_id,
                                        v_rack->>'id',
                                        (v_cell->>'row')::INT,
                                        (v_cell->>'col')::INT,
                                        v_barcode,
                                        v_cell->>'notes'
                                    )
                                    ON CONFLICT (rack_id, row, col) DO UPDATE SET
                                        barcode_location = EXCLUDED.barcode_location;
                                    v_count_cells := v_count_cells + 1;

                                    IF v_cell->>'articleId' IS NOT NULL AND TRIM(v_cell->>'articleId') <> '' THEN
                                        v_article_id := TRIM(UPPER(v_cell->>'articleId'));
                                        v_qty := GREATEST(0, COALESCE((v_cell->>'quantity')::NUMERIC, 1));

                                        INSERT INTO public.articles (id, description, status)
                                        VALUES (v_article_id, v_article_id, 'ACTIVE')
                                        ON CONFLICT (id) DO NOTHING;

                                        INSERT INTO public.cell_inventory (cell_id, article_id, quantity)
                                        VALUES (v_cell_id, v_article_id, v_qty)
                                        ON CONFLICT (cell_id, article_id) DO UPDATE SET
                                            quantity = EXCLUDED.quantity;
                                        v_count_inventory := v_count_inventory + 1;
                                    END IF;

                                    IF v_cell ? 'items' AND jsonb_typeof(v_cell->'items') = 'array' THEN
                                        FOR v_item IN SELECT * FROM jsonb_array_elements(v_cell->'items')
                                        LOOP
                                            IF v_item->>'articleId' IS NOT NULL AND TRIM(v_item->>'articleId') <> '' THEN
                                                v_article_id := TRIM(UPPER(v_item->>'articleId'));
                                                v_qty := GREATEST(0, COALESCE((v_item->>'quantity')::NUMERIC, 1));

                                                INSERT INTO public.articles (id, description, status)
                                                VALUES (v_article_id, v_article_id, 'ACTIVE')
                                                ON CONFLICT (id) DO NOTHING;

                                                INSERT INTO public.cell_inventory (cell_id, article_id, quantity, notes)
                                                VALUES (v_cell_id, v_article_id, v_qty, v_item->>'notes')
                                                ON CONFLICT (cell_id, article_id) DO UPDATE SET
                                                    quantity = EXCLUDED.quantity;
                                                v_count_inventory := v_count_inventory + 1;
                                            END IF;
                                        END LOOP;
                                    END IF;
                                END LOOP;
                            END IF;
                        END LOOP;
                    END IF;
                END LOOP;
            END IF;
        END LOOP;
    END IF;

    RAISE NOTICE 'Migración completada exitosamente:';
    RAISE NOTICE ' - Artículos procesados: %', v_count_articles;
    RAISE NOTICE ' - Sucursales migradas: %', v_count_branches;
    RAISE NOTICE ' - Cuartos migrados: %', v_count_rooms;
    RAISE NOTICE ' - Áreas migradas: %', v_count_areas;
    RAISE NOTICE ' - Racks migrados: %', v_count_racks;
    RAISE NOTICE ' - Celdas migradas: %', v_count_cells;
    RAISE NOTICE ' - Registros de inventario migrados: %', v_count_inventory;
END;
$$;
