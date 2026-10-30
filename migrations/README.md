# Migraciones SQL - WMS Edison a Producción

Este directorio contiene los scripts de migración PostgreSQL para transformar la base de datos de WMS Edison de un monolito JSON a un modelo transaccional normalizado con seguridad RLS y funciones atómicas.

---

## Orden de Ejecución de Migraciones

| Archivo | Descripción | Dependencias |
| :--- | :--- | :--- |
| **`001_initial_wms_schema.sql`** | Creación de tablas (`branches`, `rooms`, `areas`, `racks`, `cells`, `articles`, `cell_inventory`, `inventory_transactions`) e índices de búsqueda. | Ninguna |
| **`002_rls_policies.sql`** | Tabla `user_profiles`, funciones `current_user_role()`, `current_user_branch()` y políticas RLS por sucursal y rol (`ADMIN`, `ALMACEN`, `VENTAS`). | `001` |
| **`003_atomic_inventory_rpc.sql`** | Procedimientos almacenados atómicos `adjust_inventory_atomic` y `adjust_inventory_by_barcode` con bloqueo `SELECT FOR UPDATE` y kardex. | `001`, `002` |
| **`004_migrate_monolith_data.sql`** | Migración y deserialización de datos existentes en `layout_state ('default-layout')` hacia las tablas relacionales. | `001` |
| **`005_seed_initial_users.sql`** | Creación de usuarios iniciales en `auth.users` y `user_profiles` con contraseñas encriptadas bcrypt. | `001`, `002` |

---

## Cómo Ejecutar en Supabase

### Opción A: Supabase SQL Editor (Recomendado)
1. Entra a tu proyecto en [Supabase Dashboard](https://supabase.com/dashboard/project/pmtaeyiwarcbcolewwna).
2. Abre la pestaña **SQL Editor** en la barra lateral izquierda.
3. Haz clic en **New query**.
4. Copia y pega el contenido de los archivos en orden (`001`, `002`, `003`, `004`, `005`) y haz clic en **Run** (o ejecuta el script consolidado).

### Opción B: Mediante Supabase CLI
```bash
npx supabase db push
```

---

## Usuarios Iniciales Creados en `005_seed_initial_users.sql`

| Usuario / Correo | Contraseña | Rol | Alcance de Sucursal |
| :--- | :--- | :--- | :--- |
| `admin@wms.local` (o usuario: `admin`) | `admin123` | `ADMIN` | Global (todas las sucursales y edición CAD) |
| `almacen.leon@wms.local` (o usuario: `almacen.leon`) | `admin123` | `ALMACEN` | Exclusivo Sucursal León (`b-1`) |
| `almacen.qro@wms.local` (o usuario: `almacen.qro`) | `admin123` | `ALMACEN` | Exclusivo Sucursal Querétaro (`b-1791472560416`) |
| `ventas@wms.local` (o usuario: `ventas`) | `admin123` | `VENTAS` | Global solo lectura (sin permisos de modificación de stock) |
