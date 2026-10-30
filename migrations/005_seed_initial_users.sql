-- ==============================================================================
-- 005_seed_initial_users.sql
-- WMS Edison: Creación de Usuarios Iniciales y Perfiles de Rol en Supabase
-- ==============================================================================

-- 1. Helper function para registrar usuarios directamente en auth.users con contraseña encriptada bcrypt
DO $$
DECLARE
    v_admin_id UUID := 'a0000000-0000-0000-0000-000000000001';
    v_almacen_leon_id UUID := 'a0000000-0000-0000-0000-000000000002';
    v_almacen_qro_id UUID := 'a0000000-0000-0000-0000-000000000003';
    v_ventas_id UUID := 'a0000000-0000-0000-0000-000000000004';
    v_encrypted_pw TEXT;
    v_leon_branch TEXT;
    v_qro_branch TEXT;
BEGIN
    -- Generar hash bcrypt para contraseña por defecto 'admin123'
    v_encrypted_pw := crypt('admin123', gen_salt('bf'));

    -- Localizar ID de sucursal León
    SELECT id INTO v_leon_branch FROM public.branches WHERE name ILIKE '%LEON%' LIMIT 1;
    IF v_leon_branch IS NULL THEN v_leon_branch := 'b-1'; END IF;

    -- Localizar ID de sucursal Querétaro
    SELECT id INTO v_qro_branch FROM public.branches WHERE name ILIKE '%QUERETARO%' OR name ILIKE '%QRO%' LIMIT 1;
    IF v_qro_branch IS NULL THEN v_qro_branch := 'b-1791472560416'; END IF;

    -- 1. Usuario Administrador General (admin@wms.local / admin123)
    INSERT INTO auth.users (
        id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
        raw_app_meta_data, raw_user_meta_data, created_at, updated_at
    ) VALUES (
        v_admin_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
        'admin@wms.local', v_encrypted_pw, now(),
        '{"provider":"email","providers":["email"]}',
        '{"full_name":"Administrador Sistema","role":"ADMIN"}',
        now(), now()
    ) ON CONFLICT (id) DO UPDATE SET
        encrypted_password = EXCLUDED.encrypted_password;

    INSERT INTO public.user_profiles (id, role, branch_id, full_name)
    VALUES (v_admin_id, 'ADMIN', NULL, 'Administrador General')
    ON CONFLICT (id) DO UPDATE SET
        role = 'ADMIN', full_name = 'Administrador General';

    -- 2. Almacenista León (almacen.leon@wms.local / admin123)
    INSERT INTO auth.users (
        id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
        raw_app_meta_data, raw_user_meta_data, created_at, updated_at
    ) VALUES (
        v_almacen_leon_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
        'almacen.leon@wms.local', v_encrypted_pw, now(),
        '{"provider":"email","providers":["email"]}',
        jsonb_build_object('full_name', 'Operador Almacén León', 'role', 'ALMACEN', 'branch_id', v_leon_branch),
        now(), now()
    ) ON CONFLICT (id) DO UPDATE SET
        encrypted_password = EXCLUDED.encrypted_password;

    INSERT INTO public.user_profiles (id, role, branch_id, full_name)
    VALUES (v_almacen_leon_id, 'ALMACEN', v_leon_branch, 'Operador Almacén León')
    ON CONFLICT (id) DO UPDATE SET
        role = 'ALMACEN', branch_id = v_leon_branch;

    -- 3. Almacenista Querétaro (almacen.qro@wms.local / admin123)
    INSERT INTO auth.users (
        id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
        raw_app_meta_data, raw_user_meta_data, created_at, updated_at
    ) VALUES (
        v_almacen_qro_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
        'almacen.qro@wms.local', v_encrypted_pw, now(),
        '{"provider":"email","providers":["email"]}',
        jsonb_build_object('full_name', 'Operador Almacén Querétaro', 'role', 'ALMACEN', 'branch_id', v_qro_branch),
        now(), now()
    ) ON CONFLICT (id) DO UPDATE SET
        encrypted_password = EXCLUDED.encrypted_password;

    INSERT INTO public.user_profiles (id, role, branch_id, full_name)
    VALUES (v_almacen_qro_id, 'ALMACEN', v_qro_branch, 'Operador Almacén Querétaro')
    ON CONFLICT (id) DO UPDATE SET
        role = 'ALMACEN', branch_id = v_qro_branch;

    -- 4. Usuario Ventas (ventas@wms.local / admin123)
    INSERT INTO auth.users (
        id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
        raw_app_meta_data, raw_user_meta_data, created_at, updated_at
    ) VALUES (
        v_ventas_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
        'ventas@wms.local', v_encrypted_pw, now(),
        '{"provider":"email","providers":["email"]}',
        '{"full_name":"Ejecutivo de Ventas","role":"VENTAS"}',
        now(), now()
    ) ON CONFLICT (id) DO UPDATE SET
        encrypted_password = EXCLUDED.encrypted_password;

    INSERT INTO public.user_profiles (id, role, branch_id, full_name)
    VALUES (v_ventas_id, 'VENTAS', NULL, 'Ejecutivo de Ventas')
    ON CONFLICT (id) DO UPDATE SET
        role = 'VENTAS';

    RAISE NOTICE 'Usuarios semilla creados exitosamente:';
    RAISE NOTICE ' - admin@wms.local (ADMIN, acceso total)';
    RAISE NOTICE ' - almacen.leon@wms.local (ALMACEN, sucursal León)';
    RAISE NOTICE ' - almacen.qro@wms.local (ALMACEN, sucursal Querétaro)';
    RAISE NOTICE ' - ventas@wms.local (VENTAS, solo consulta)';
    RAISE NOTICE 'Contraseña inicial para todos: admin123';
END;
$$;
