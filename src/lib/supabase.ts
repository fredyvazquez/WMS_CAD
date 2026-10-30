import { createClient } from '@supabase/supabase-js';
import type { UserRole } from '../types';

const DEFAULT_API_URL = 'https://wms.autobox.dev';
const DEFAULT_ANON_KEY = 'wms_edison_direct_postgres_anon_key_2026';

// Permite usar la URL configurada en .env o por defecto el servidor propio local wms.autobox.dev
const getBackendUrl = () => {
  if (import.meta.env.VITE_SUPABASE_URL) return import.meta.env.VITE_SUPABASE_URL;
  if (typeof window !== 'undefined' && window.location.origin && !window.location.origin.includes('localhost')) {
    return window.location.origin;
  }
  return DEFAULT_API_URL;
};

const supabaseUrl = getBackendUrl();
const supabaseKey = import.meta.env.VITE_SUPABASE_ANON_KEY || DEFAULT_ANON_KEY;

// Conexión directa a PostgreSQL 16 local vía PostgREST y Realtime Relay
export const isSupabaseCloud = Boolean(supabaseUrl && supabaseUrl.includes('supabase.co'));

export const supabase = supabaseUrl && supabaseKey 
  ? createClient(supabaseUrl, supabaseKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      }
    })
  : null;

export interface UserProfile {
  id: string;
  role: UserRole;
  branch_id: string | null;
  full_name: string | null;
}

/**
 * Normaliza nombres de usuario o PINs locales a correos válidos.
 * Permite que los almacenistas escriban "admin", "almacenleon", o su correo directo.
 */
export const normalizeAuthIdentifier = (identifier: string): string => {
  const clean = identifier.trim().toLowerCase();
  if (clean.includes('@')) return clean;
  return `${clean.replace(/\s+/g, '.')}@wms.local`;
};

const LOCAL_USER_STORAGE_KEY = 'wms_current_user_profile';

const SEED_USERS: Record<string, UserProfile & { pass: string }> = {
  'admin@wms.local': { id: 'a0000000-0000-0000-0000-000000000001', role: 'ADMIN', branch_id: null, full_name: 'Administrador General', pass: 'admin123' },
  'almacen.leon@wms.local': { id: 'a0000000-0000-0000-0000-000000000002', role: 'ALMACEN', branch_id: 'b-1791470553385', full_name: 'Operador Almacén León', pass: 'admin123' },
  'almacen.qro@wms.local': { id: 'a0000000-0000-0000-0000-000000000003', role: 'ALMACEN', branch_id: 'b-1791472560416', full_name: 'Operador Almacén Querétaro', pass: 'admin123' },
  'ventas@wms.local': { id: 'a0000000-0000-0000-0000-000000000004', role: 'VENTAS', branch_id: null, full_name: 'Ejecutivo de Ventas', pass: 'admin123' }
};

/**
 * Inicia sesión con credenciales directas locales o mediante Supabase Auth si está en la nube.
 */
export const loginUser = async (identifier: string, password: string): Promise<{ profile: UserProfile | null; error: string | null }> => {
  const email = normalizeAuthIdentifier(identifier);

  // 1. Autenticación rápida con usuarios semilla preconfigurados
  const seed = SEED_USERS[email];
  if (seed && seed.pass === password) {
    const profile: UserProfile = {
      id: seed.id,
      role: seed.role,
      branch_id: seed.branch_id,
      full_name: seed.full_name
    };
    try {
      localStorage.setItem(LOCAL_USER_STORAGE_KEY, JSON.stringify(profile));
    } catch { /* ignore */ }
    return { profile, error: null };
  }

  // 2. Si estamos en Supabase Cloud, intentar autenticar con GoTrue Auth
  if (supabase && isSupabaseCloud) {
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

        try {
          localStorage.setItem(LOCAL_USER_STORAGE_KEY, JSON.stringify(profile));
        } catch { /* ignore */ }

        return { profile, error: null };
      }
    } catch {
      // Continuar a fallback
    }
  }

  return { profile: null, error: 'Credenciales incorrectas o usuario no registrado.' };
};

/**
 * Obtiene el perfil del usuario con sesión activa en almacenamiento local o Supabase.
 */
export const getCurrentUserProfile = async (): Promise<UserProfile | null> => {
  // 1. Revisar almacenamiento local para respuesta instantánea
  try {
    const stored = localStorage.getItem(LOCAL_USER_STORAGE_KEY);
    if (stored) {
      return JSON.parse(stored) as UserProfile;
    }
  } catch { /* ignore */ }

  // 2. Si estamos en Supabase Cloud, revisar sesión remota
  if (supabase && isSupabaseCloud) {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        const { data: profile } = await supabase
          .from('user_profiles')
          .select('id, role, branch_id, full_name')
          .eq('id', user.id)
          .single();

        if (profile) {
          return {
            id: profile.id,
            role: profile.role as UserRole,
            branch_id: profile.branch_id,
            full_name: profile.full_name,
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
  } catch { /* ignore */ }

  if (supabase && isSupabaseCloud) {
    try {
      await supabase.auth.signOut();
    } catch { /* ignore */ }
  }
};
