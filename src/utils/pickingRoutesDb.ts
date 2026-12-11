import { supabase } from '../lib/supabase';
import type { OptimizedPickingRoute } from './pickingOptimizer';

export interface SavedPickingRouteItem {
  articleId: string;
  quantity: number;
  orderId?: string;
}

export interface SavedPickingRoute {
  id: string;
  created_at: string;
  updated_at: string;
  order_name: string;
  branch_id: string;
  branch_name?: string;
  created_by?: string;
  items: SavedPickingRouteItem[];
  calculated_route?: OptimizedPickingRoute | null;
  picked_stop_ids: number[];
  status: 'PENDING' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';
  notes?: string;
}

export interface CreatePickingRouteInput {
  id?: string;
  order_name: string;
  branch_id: string;
  branch_name?: string;
  created_by?: string;
  items: SavedPickingRouteItem[];
  calculated_route?: OptimizedPickingRoute | null;
  picked_stop_ids?: number[];
  status?: 'PENDING' | 'IN_PROGRESS' | 'COMPLETED';
  notes?: string;
}

/**
 * Guarda o actualiza una ruta de recolección en PostgreSQL
 */
export async function savePickingRoute(
  input: CreatePickingRouteInput
): Promise<{ success: boolean; data?: SavedPickingRoute; error?: string }> {
  try {
    if (!supabase) {
      return { success: false, error: 'Cliente de base de datos no inicializado' };
    }

    const cleanName = input.order_name.trim().toUpperCase();
    if (!cleanName) {
      return { success: false, error: 'El nombre o folio del pedido es requerido.' };
    }

    const payload = {
      order_name: cleanName,
      branch_id: input.branch_id,
      branch_name: input.branch_name || '',
      created_by: input.created_by || 'Usuario',
      items: input.items,
      calculated_route: input.calculated_route || null,
      picked_stop_ids: input.picked_stop_ids || [],
      status: input.status || (input.picked_stop_ids && input.picked_stop_ids.length > 0 ? 'IN_PROGRESS' : 'PENDING'),
      notes: input.notes || '',
      updated_at: new Date().toISOString()
    };

    let targetId = input.id;
    // Si no se proporcionó id, verificar si ya existe una ruta con este nombre en la sucursal
    if (!targetId) {
      const { data: existing } = await supabase
        .from('saved_picking_routes')
        .select('id')
        .eq('order_name', cleanName)
        .eq('branch_id', input.branch_id)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (existing?.id) {
        targetId = existing.id;
      }
    }

    let resData: any = null;
    let resError: any = null;

    if (targetId) {
      const { data, error } = await supabase
        .from('saved_picking_routes')
        .update(payload)
        .eq('id', targetId)
        .select()
        .single();
      resData = data;
      resError = error;
    } else {
      const { data, error } = await supabase
        .from('saved_picking_routes')
        .insert([payload])
        .select()
        .single();
      resData = data;
      resError = error;
    }

    if (resError) {
      console.error('[pickingRoutesDb] Error saving route:', resError);
      return { success: false, error: resError.message };
    }

    return { success: true, data: resData as SavedPickingRoute };
  } catch (err: any) {
    console.error('[pickingRoutesDb] Exception saving route:', err);
    return { success: false, error: err.message || 'Error inesperado al guardar la ruta' };
  }
}

/**
 * Consulta todas las rutas de recolección guardadas
 */
export async function fetchSavedPickingRoutes(
  branchId?: string
): Promise<{ success: boolean; data: SavedPickingRoute[]; error?: string }> {
  try {
    if (!supabase) {
      return { success: false, data: [], error: 'Cliente de base de datos no inicializado' };
    }

    let query = supabase
      .from('saved_picking_routes')
      .select('*')
      .order('created_at', { ascending: false });

    if (branchId) {
      query = query.eq('branch_id', branchId);
    }

    const { data, error } = await query;
    if (error) {
      console.error('[pickingRoutesDb] Error fetching routes:', error);
      return { success: false, data: [], error: error.message };
    }

    const formatted: SavedPickingRoute[] = (data || []).map((row: any) => ({
      id: row.id,
      created_at: row.created_at,
      updated_at: row.updated_at,
      order_name: row.order_name,
      branch_id: row.branch_id,
      branch_name: row.branch_name,
      created_by: row.created_by,
      items: Array.isArray(row.items) ? row.items : [],
      calculated_route: row.calculated_route,
      picked_stop_ids: Array.isArray(row.picked_stop_ids) ? row.picked_stop_ids : [],
      status: row.status || 'PENDING',
      notes: row.notes,
    }));

    return { success: true, data: formatted };
  } catch (err: any) {
    console.error('[pickingRoutesDb] Exception fetching routes:', err);
    return { success: false, data: [], error: err.message };
  }
}

/**
 * Actualiza el progreso de paradas recolectadas en tiempo real
 */
export async function updatePickingRouteProgress(
  id: string,
  pickedStopIds: number[],
  status?: 'PENDING' | 'IN_PROGRESS' | 'COMPLETED'
): Promise<{ success: boolean; error?: string }> {
  try {
    if (!supabase) {
      return { success: false, error: 'Cliente de base de datos no inicializado' };
    }

    const updatePayload: any = {
      picked_stop_ids: pickedStopIds,
      updated_at: new Date().toISOString()
    };
    if (status) {
      updatePayload.status = status;
    }

    const { error } = await supabase
      .from('saved_picking_routes')
      .update(updatePayload)
      .eq('id', id);

    if (error) {
      console.error('[pickingRoutesDb] Error updating progress:', error);
      return { success: false, error: error.message };
    }

    return { success: true };
  } catch (err: any) {
    console.error('[pickingRoutesDb] Exception updating progress:', err);
    return { success: false, error: err.message };
  }
}

/**
 * Elimina una ruta guardada
 */
export async function deleteSavedPickingRoute(
  id: string
): Promise<{ success: boolean; error?: string }> {
  try {
    if (!supabase) {
      return { success: false, error: 'Cliente de base de datos no inicializado' };
    }

    const { error } = await supabase
      .from('saved_picking_routes')
      .delete()
      .eq('id', id);

    if (error) {
      return { success: false, error: error.message };
    }
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}
