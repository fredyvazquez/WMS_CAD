import { supabase } from '../lib/supabase';

export interface MaterialShortageReport {
  id: string;
  created_at: string;
  article_id: string;
  article_description?: string;
  branch_id: string;
  branch_name?: string;
  rack_name?: string;
  cell_id?: string;
  cell_label?: string;
  cell_row?: number;
  cell_col?: number;
  physical_quantity: number;
  theoretical_quantity: number;
  reported_by_name?: string;
  reported_by_role?: string;
  notes?: string;
  status: 'PENDING' | 'INVESTIGATING' | 'RESOLVED' | 'DISMISSED';
  resolved_by?: string;
  resolved_at?: string;
  resolution_notes?: string;
}

export type CreateShortageReportInput = {
  article_id: string;
  article_description?: string;
  branch_id: string;
  branch_name?: string;
  rack_name?: string;
  cell_id?: string;
  cell_label?: string;
  cell_row?: number;
  cell_col?: number;
  physical_quantity?: number;
  theoretical_quantity?: number;
  reported_by_name?: string;
  reported_by_role?: string;
  notes?: string;
};

/**
 * Reporta un desabasto físico desde la vista de vendedor o vista frontal
 */
export async function createMaterialShortageReport(
  input: CreateShortageReportInput
): Promise<{ success: boolean; data?: MaterialShortageReport; error?: string }> {
  try {
    if (!supabase) {
      return { success: false, error: 'Base de datos no inicializada' };
    }

    const payload = {
      article_id: input.article_id.trim().toUpperCase(),
      article_description: input.article_description || '',
      branch_id: input.branch_id,
      branch_name: input.branch_name || '',
      rack_name: input.rack_name || '',
      cell_id: input.cell_id || '',
      cell_label: input.cell_label || '',
      cell_row: input.cell_row ?? null,
      cell_col: input.cell_col ?? null,
      physical_quantity: input.physical_quantity ?? 0,
      theoretical_quantity: input.theoretical_quantity ?? 0,
      reported_by_name: input.reported_by_name || 'Vendedor',
      reported_by_role: input.reported_by_role || 'VENTAS',
      notes: input.notes || '',
      status: 'PENDING'
    };

    const { data, error } = await supabase
      .from('material_shortage_reports')
      .insert([payload])
      .select()
      .single();

    if (error) {
      console.error('Error insertando reporte de desabasto:', error);
      return { success: false, error: error.message };
    }

    return { success: true, data: data as MaterialShortageReport };
  } catch (err: any) {
    console.error('Excepción al crear reporte de desabasto:', err);
    return { success: false, error: err?.message || 'Error inesperado al reportar desabasto' };
  }
}

/**
 * Obtiene la lista de reportes de desabasto (por defecto todos ordenados desc)
 */
export async function fetchMaterialShortageReports(
  statusFilter?: 'PENDING' | 'RESOLVED' | 'ALL'
): Promise<{ success: boolean; data: MaterialShortageReport[]; error?: string }> {
  try {
    if (!supabase) {
      return { success: false, data: [], error: 'Base de datos no inicializada' };
    }

    let query = supabase
      .from('material_shortage_reports')
      .select('*')
      .order('created_at', { ascending: false });

    if (statusFilter && statusFilter !== 'ALL') {
      query = query.eq('status', statusFilter);
    }

    const { data, error } = await query;

    if (error) {
      console.error('Error consultando reportes de desabasto:', error);
      return { success: false, data: [], error: error.message };
    }

    return { success: true, data: (data || []) as MaterialShortageReport[] };
  } catch (err: any) {
    console.error('Excepción al consultar reportes de desabasto:', err);
    return { success: false, data: [], error: err?.message || 'Error inesperado' };
  }
}

/**
 * Actualiza el estado de un reporte (e.g. marcar como resuelto o descartado)
 */
export async function updateMaterialShortageReportStatus(
  id: string,
  status: MaterialShortageReport['status'],
  resolution_notes?: string,
  resolved_by?: string
): Promise<{ success: boolean; error?: string }> {
  try {
    if (!supabase) {
      return { success: false, error: 'Base de datos no inicializada' };
    }

    const updatePayload: any = {
      status,
      resolution_notes: resolution_notes || '',
      resolved_by: resolved_by || 'Admin',
      resolved_at: new Date().toISOString()
    };

    const { error } = await supabase
      .from('material_shortage_reports')
      .update(updatePayload)
      .eq('id', id);

    if (error) {
      console.error('Error actualizando reporte de desabasto:', error);
      return { success: false, error: error.message };
    }

    return { success: true };
  } catch (err: any) {
    console.error('Excepción al actualizar reporte de desabasto:', err);
    return { success: false, error: err?.message || 'Error inesperado' };
  }
}

/**
 * Conteo rápido de reportes pendientes para el badge del admin
 */
export async function fetchPendingShortageCount(): Promise<number> {
  try {
    if (!supabase) return 0;
    const { count, error } = await supabase
      .from('material_shortage_reports')
      .select('*', { count: 'exact', head: true })
      .eq('status', 'PENDING');

    if (error) {
      return 0;
    }
    return count || 0;
  } catch {
    return 0;
  }
}
