import { createClient } from '@supabase/supabase-js';
import { Capacitor } from '@capacitor/core';
import type { UserRole } from '../types';

export const DEFAULT_API_URL = 'https://wms.autobox.dev';
const DEFAULT_ANON_KEY = 'wms_edison_direct_postgres_anon_key_2026';

const LOCAL_USER_STORAGE_KEY = 'wms_current_user_profile';
const LOCAL_AUTH_TOKEN_KEY = 'wms_auth_token';

/**
 * Detecta si la aplicación se ejecuta dentro del contenedor nativo móvil (APK Android / iOS en Capacitor)
 * o dentro del WebView local de la app empaquetada.
 */
export const isNativeApp = (): boolean => {
  if (typeof window === 'undefined') return false;
  try {
    if (Capacitor.isNativePlatform()) return true;
  } catch {}
  const origin = window.location.origin || '';
  if (origin.startsWith('capacitor://') || origin.startsWith('ionic://') || origin.startsWith('file://')) {
    return true;
  }
  // En Android Capacitor con androidScheme: 'https' (o 'http'), el origen es 'https://localhost' o 'http://localhost'
  if (origin === 'https://localhost' || origin === 'http://localhost') {
    return true;
  }
  return false;
};

// Permite usar la URL configurada en .env, guardada localmente o por defecto el servidor propio wms.autobox.dev
export const getBackendUrl = (): string => {
  if (import.meta.env.VITE_SUPABASE_URL) return import.meta.env.VITE_SUPABASE_URL;

  // Si estamos en la APK nativa (Android / iOS), SIEMPRE conectar al servidor remoto por defecto
  if (isNativeApp()) {
    try {
      const customUrl = localStorage.getItem('wms_custom_api_url');
      if (customUrl && customUrl.trim()) return customUrl.trim().replace(/\/+$/, '');
    } catch {}
    return DEFAULT_API_URL;
  }

  // En navegador web (localhost, 127.0.0.1, IP LAN o dominio propio), conectar al origen actual donde corre Nginx
  if (typeof window !== 'undefined' && window.location.origin) {
    const origin = window.location.origin;
    // En Vite dev server (sin proxy Nginx en dicho puerto), usar el backend remoto por defecto
    if (window.location.port === '5173' || window.location.port === '3000') {
      return DEFAULT_API_URL;
    }
    return origin;
  }

  return DEFAULT_API_URL;
};

export const supabaseUrl = getBackendUrl();
const supabaseKey = import.meta.env.VITE_SUPABASE_ANON_KEY || DEFAULT_ANON_KEY;

// Conexión directa a PostgreSQL 16 local vía PostgREST y Realtime Relay
export const isSupabaseCloud = Boolean(supabaseUrl && supabaseUrl.includes('supabase.co'));

const isJwtExpired = (token: string): boolean => {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return true;
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = atob(b64.padEnd(Math.ceil(b64.length / 4) * 4, '='));
    const payload = JSON.parse(json);
    if (typeof payload.exp === 'number' && Date.now() / 1000 >= payload.exp) {
      return true;
    }
    return false;
  } catch {
    return true;
  }
};

// Obtener token JWT activo en almacenamiento local (descartando expirados o corruptos)
export const getStoredAuthToken = (): string | null => {
  try {
    const token = localStorage.getItem(LOCAL_AUTH_TOKEN_KEY);
    if (!token) return null;
    if (!isSupabaseCloud && isJwtExpired(token)) {
      localStorage.removeItem(LOCAL_AUTH_TOKEN_KEY);
      localStorage.removeItem(LOCAL_USER_STORAGE_KEY);
      return null;
    }
    return token;
  } catch {
    return null;
  }
};

// En backend propio (PostgREST + pgcrypto), evitar enviar la anon-key no-JWT como Authorization Bearer
const createLocalPostgrestFetch = (): typeof fetch => {
  return async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr = typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.toString()
        : input.url;
    const headers = new Headers(
      init?.headers || (typeof Request !== 'undefined' && input instanceof Request ? input.headers : undefined)
    );
    const activeToken = getStoredAuthToken();

    if (urlStr.includes('/rpc/login_user') || urlStr.includes('/rpc/request_password_reset')) {
      // Procedimientos públicos ejecutados como rol anon
      headers.delete('Authorization');
    } else if (activeToken) {
      headers.set('Authorization', `Bearer ${activeToken}`);
    } else {
      const currentAuth = headers.get('Authorization');
      if (!currentAuth || currentAuth === `Bearer ${supabaseKey}`) {
        headers.delete('Authorization');
      }
    }

    return fetch(input, { ...init, headers });
  };
};

const initialToken = getStoredAuthToken();

export const supabase = supabaseUrl && supabaseKey
  ? isSupabaseCloud
    ? createClient(supabaseUrl, supabaseKey, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
        }
      })
    : createClient(supabaseUrl, supabaseKey, {
        accessToken: async () => getStoredAuthToken(),
        global: {
          fetch: createLocalPostgrestFetch(),
        },
      })
  : null;

if (supabase && !isSupabaseCloud && initialToken) {
  try {
    if ((supabase as any).realtime && typeof (supabase as any).realtime.setAuth === 'function') {
      (supabase as any).realtime.setAuth(initialToken);
    }
  } catch { /* ignore */ }
}

export interface UserProfile {
  id: string;
  role: UserRole;
  branch_id: string | null;
  full_name: string | null;
}

/**
 * Normaliza nombres de usuario o PINs locales a correos válidos.
 * Permite que los almacenistas escriban "admin", "almacen.leon", o su correo directo.
 */
export const normalizeAuthIdentifier = (identifier: string): string => {
  const clean = identifier.trim().toLowerCase();
  if (clean.includes('@')) return clean;
  return `${clean.replace(/\s+/g, '.')}@wms.local`;
};

/**
 * Configura la sesión activa en el cliente Supabase/PostgREST inyectando el token JWT.
 */
export const setAuthSession = (token: string, profile: UserProfile): void => {
  try {
    localStorage.setItem(LOCAL_AUTH_TOKEN_KEY, token);
    localStorage.setItem(LOCAL_USER_STORAGE_KEY, JSON.stringify(profile));
  } catch (err) {
    console.warn('Error almacenando sesión local:', err);
  }

  if (supabase) {
    try {
      const rest = (supabase as any).rest;
      if (rest && rest.headers) {
        if (typeof rest.headers.set === 'function') {
          rest.headers.set('Authorization', `Bearer ${token}`);
        } else {
          rest.headers['Authorization'] = `Bearer ${token}`;
        }
      }
      if ((supabase as any).realtime && typeof (supabase as any).realtime.setAuth === 'function') {
        (supabase as any).realtime.setAuth(token);
      }
    } catch (err) {
      console.warn('Error configurando headers en cliente supabase:', err);
    }
  }

  // Notificar al motor WebSocket nativo de la nueva sesión autenticada
  import('./realtime').then(mod => {
    mod.updateRealtimeAuth(token);
  }).catch(() => { /* ignore */ });
};

/**
 * Inicia sesión de forma segura:
 * 1) En backend propio: RPC public.login_user con hash bcrypt en PostgreSQL y firma de JWT.
 * 2) En Supabase Cloud: GoTrue Auth nativo.
 */
export const loginUser = async (identifier: string, password: string): Promise<{ profile: UserProfile | null; error: string | null }> => {
  const cleanId = identifier.trim();

  // 1. Backend propio PostgreSQL vía PostgREST RPC
  if (supabase && !isSupabaseCloud) {
    try {
      const { data, error } = await supabase.rpc('login_user', {
        p_identifier: cleanId,
        p_password: password
      });

      if (error) {
        const msg = String(error.message || '');
        if (msg.includes('<!doctype') || msg.includes('<html') || msg.includes('Failed to fetch')) {
          return {
            profile: null,
            error: 'No se pudo conectar con el servidor WMS. Verifica la conexión a internet o el estado del servidor.'
          };
        }
        return { profile: null, error: msg || 'Credenciales incorrectas o error de autenticación.' };
      }

      if (data && data.success && data.token && data.profile) {
        const profile: UserProfile = {
          id: data.profile.id,
          role: data.profile.role as UserRole,
          branch_id: data.profile.branch_id,
          full_name: data.profile.full_name
        };
        setAuthSession(data.token, profile);
        return { profile, error: null };
      }

      return { profile: null, error: data?.error || 'Credenciales incorrectas o usuario no registrado.' };
    } catch (rpcErr: any) {
      const msg = String(rpcErr?.message || '');
      if (msg.includes('<!doctype') || msg.includes('<html') || msg.includes('Failed to fetch')) {
        return {
          profile: null,
          error: 'No se pudo conectar con el servidor WMS. Verifica la conexión a internet o el estado del servidor.'
        };
      }
      return { profile: null, error: msg || 'Error de conexión con el servidor de autenticación.' };
    }
  }

  // 2. Supabase Cloud GoTrue Auth
  if (supabase && isSupabaseCloud) {
    const email = normalizeAuthIdentifier(cleanId);
    try {
      const { data: authData, error: authError } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (!authError && authData.user) {
        const { data: profileData } = await supabase
          .from('user_profiles')
          .select('id, role, branch_id, full_name')
          .eq('id', authData.user.id)
          .single();

        const role = (profileData?.role || authData.user.user_metadata?.role || 'ALMACEN') as UserRole;
        const profile: UserProfile = {
          id: authData.user.id,
          role,
          branch_id: profileData?.branch_id || authData.user.user_metadata?.branch_id || null,
          full_name: profileData?.full_name || authData.user.user_metadata?.full_name || authData.user.email || 'Operador',
        };

        if (authData.session?.access_token) {
          setAuthSession(authData.session.access_token, profile);
        } else {
          try {
            localStorage.setItem(LOCAL_USER_STORAGE_KEY, JSON.stringify(profile));
          } catch { /* ignore */ }
        }

        return { profile, error: null };
      }
      return { profile: null, error: authError?.message || 'Error al autenticar en Supabase Cloud.' };
    } catch (cloudErr: any) {
      return { profile: null, error: cloudErr?.message || 'Error inesperado durante la autenticación.' };
    }
  }

  return { profile: null, error: 'Cliente de base de datos no disponible.' };
};

/**
 * Obtiene el perfil del usuario con sesión activa en almacenamiento local o Supabase.
 */
export const getCurrentUserProfile = async (): Promise<UserProfile | null> => {
  // 1. Revisar almacenamiento local para respuesta instantánea
  try {
    const stored = localStorage.getItem(LOCAL_USER_STORAGE_KEY);
    const storedToken = getStoredAuthToken();
    if (stored && (isSupabaseCloud || storedToken)) {
      const profile = JSON.parse(stored) as UserProfile;
      // Re-asegurar que el token esté en los headers del cliente
      if (storedToken && supabase) {
        setAuthSession(storedToken, profile);
      }
      return profile;
    }
  } catch { /* ignore */ }

  // 2. Si estamos en Supabase Cloud, revisar sesión remota
  if (supabase && isSupabaseCloud) {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        const { data: profileData } = await supabase
          .from('user_profiles')
          .select('id, role, branch_id, full_name')
          .eq('id', user.id)
          .single();

        if (profileData) {
          return {
            id: profileData.id,
            role: profileData.role as UserRole,
            branch_id: profileData.branch_id,
            full_name: profileData.full_name,
          };
        }

        return {
          id: user.id,
          role: (user.user_metadata?.role as UserRole) || 'ALMACEN',
          branch_id: user.user_metadata?.branch_id || null,
          full_name: user.user_metadata?.full_name || user.email || 'Operador',
        };
      }
    } catch {
      // Continuar a fallback
    }
  }

  return null;
};

/**
 * Cierra la sesión activa en el almacenamiento local y cliente Supabase.
 */
export const logoutUser = async (): Promise<void> => {
  try {
    localStorage.removeItem(LOCAL_USER_STORAGE_KEY);
    localStorage.removeItem(LOCAL_AUTH_TOKEN_KEY);
  } catch { /* ignore */ }

  if (supabase) {
    try {
      const rest = (supabase as any).rest;
      if (rest && rest.headers) {
        if (typeof rest.headers.delete === 'function') {
          rest.headers.delete('Authorization');
        } else {
          delete rest.headers['Authorization'];
        }
      }
      if ((supabase as any).realtime && typeof (supabase as any).realtime.setAuth === 'function') {
        (supabase as any).realtime.setAuth(null);
      }
    } catch { /* ignore */ }

    if (isSupabaseCloud) {
      try {
        await supabase.auth.signOut();
      } catch { /* ignore */ }
    }
  }

  import('./realtime').then(mod => {
    mod.updateRealtimeAuth('wms_edison_direct_postgres_anon_key_2026');
  }).catch(() => { /* ignore */ });
};

export interface PasswordRequestItem {
  id: string;
  identifier: string;
  notes: string | null;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  temp_password: string | null;
  created_at: string;
  resolved_at: string | null;
  resolved_by: string | null;
}

export const requestPasswordReset = async (
  identifier: string,
  notes?: string
): Promise<{
  success: boolean;
  temp_password?: string;
  identifier?: string;
  email?: string;
  message?: string;
  error?: string;
}> => {
  if (!supabase) return { success: false, error: 'Sin conexión a base de datos' };
  try {
    const { data, error } = await supabase.rpc('request_password_reset', {
      p_identifier: identifier,
      p_notes: notes || null
    });
    if (error) return { success: false, error: error.message };
    return data || { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error solicitando contraseña' };
  }
};

export const adminSetTemporaryPassword = async (requestId: string, tempPassword: string): Promise<{ success: boolean; temp_password?: string; error?: string; user_email?: string }> => {
  if (!supabase) return { success: false, error: 'Sin conexión a base de datos' };
  try {
    const { data, error } = await supabase.rpc('admin_set_temporary_password', {
      p_request_id: requestId,
      p_temp_password: tempPassword
    });
    if (error) return { success: false, error: error.message };
    return data || { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error asignando contraseña temporal' };
  }
};

export const adminApprovePasswordRequest = async (requestId: string): Promise<{ success: boolean; error?: string }> => {
  if (!supabase) return { success: false, error: 'Sin conexión a base de datos' };
  try {
    const { data, error } = await supabase.rpc('admin_approve_password_request', {
      p_request_id: requestId,
    });
    if (error) return { success: false, error: error.message };
    return data || { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error aprobando solicitud' };
  }
};

export const adminRejectPasswordRequest = async (requestId: string): Promise<{ success: boolean; error?: string }> => {
  if (!supabase) return { success: false, error: 'Sin conexión a base de datos' };
  try {
    const { data, error } = await supabase.rpc('admin_reject_password_request', {
      p_request_id: requestId,
    });
    if (error) return { success: false, error: error.message };
    return data || { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error rechazando solicitud' };
  }
};

export const changeMyPassword = async (newPassword: string): Promise<{ success: boolean; message?: string; error?: string }> => {
  if (!supabase) return { success: false, error: 'Sin conexión a base de datos' };
  try {
    const { data, error } = await supabase.rpc('change_my_password', {
      p_new_password: newPassword
    });
    if (error) return { success: false, error: error.message };
    return data || { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error cambiando contraseña' };
  }
};

export const getPendingPasswordRequests = async (): Promise<PasswordRequestItem[]> => {
  if (!supabase) return [];
  try {
    const { data, error } = await supabase
      .from('password_requests')
      .select('*')
      .order('created_at', { ascending: false });
    if (error || !data) return [];
    return data as PasswordRequestItem[];
  } catch {
    return [];
  }
};

export const getPendingPasswordRequestsCount = async (): Promise<number> => {
  if (!supabase) return 0;
  try {
    const { data, error } = await supabase.rpc('get_pending_password_requests_count');
    if (error || data === null) return 0;
    return Number(data) || 0;
  } catch {
    return 0;
  }
};

export interface UserMatrixRecord {
  id: string;
  email: string;
  full_name: string;
  role: 'ADMIN' | 'ALMACEN' | 'VENTAS';
  branch_id: string | null;
  branch_name: string;
  created_at: string;
  updated_at: string;
}

export const getUsersMatrix = async (): Promise<UserMatrixRecord[]> => {
  if (!supabase) return [];
  try {
    const { data, error } = await supabase.rpc('get_users_matrix');
    if (error || !data) {
      console.warn('Error obteniendo matriz de usuarios:', error);
      return [];
    }
    return data as UserMatrixRecord[];
  } catch {
    return [];
  }
};

export const adminUpdateUserMatrix = async (
  userId: string,
  role: string,
  branchId: string | null,
  fullName?: string
): Promise<{ success: boolean; message?: string; error?: string }> => {
  if (!supabase) return { success: false, error: 'Sin conexión a base de datos' };
  try {
    const { data, error } = await supabase.rpc('admin_update_user_matrix', {
      p_user_id: userId,
      p_role: role,
      p_branch_id: branchId || null,
      p_full_name: fullName || null,
    });
    if (error) return { success: false, error: error.message };
    return data || { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error actualizando usuario en matriz' };
  }
};

export const adminCreateUserMatrix = async (
  email: string,
  password: string,
  fullName: string,
  role: string,
  branchId: string | null
): Promise<{ success: boolean; user_id?: string; message?: string; error?: string }> => {
  if (!supabase) return { success: false, error: 'Sin conexión a base de datos' };
  try {
    const { data, error } = await supabase.rpc('admin_create_user_matrix', {
      p_email: email,
      p_password: password,
      p_full_name: fullName,
      p_role: role,
      p_branch_id: branchId || null,
    });
    if (error) return { success: false, error: error.message };
    return data || { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error creando usuario' };
  }
};

export const adminDeleteUserMatrix = async (userId: string): Promise<{ success: boolean; message?: string; error?: string }> => {
  if (!supabase) return { success: false, error: 'Sin conexión a base de datos' };
  try {
    const { data, error } = await supabase.rpc('admin_delete_user_matrix', {
      p_user_id: userId,
    });
    if (error) return { success: false, error: error.message };
    return data || { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error eliminando usuario' };
  }
};

export const adminSetUserPassword = async (userId: string, password: string): Promise<{ success: boolean; message?: string; error?: string }> => {
  if (!supabase) return { success: false, error: 'Sin conexión a base de datos' };
  try {
    const { data, error } = await supabase.rpc('admin_set_user_password', {
      p_user_id: userId,
      p_password: password,
    });
    if (error) return { success: false, error: error.message };
    return data || { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error reasignando contraseña' };
  }
};

