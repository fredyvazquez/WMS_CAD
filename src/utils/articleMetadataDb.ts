/**
 * WMS Edison - Gestor de Metadatos y Cobertura Fotográfica de Artículos
 * Administra notas ("revisar cuerda"), medidas/especificaciones, vínculos a sustitutos
 * y galería de 1 a 5 fotos con sincronización en PostgreSQL (PostgREST) y caché local offline.
 */

import { supabase, isSupabaseCloud } from '../lib/supabase';
import type { ArticleMetadata, Article } from '../types';

const LOCAL_STORAGE_METADATA_PREFIX = 'wms_art_meta_';
const LAYOUT_META_PREFIX = 'art-meta-';

/**
 * Sincroniza cualquier foto o nota guardada localmente hacia la nube (layout_state).
 * Resuelve cuando un celular tomó fotos sin conexión o antes de que estuviera lista la tabla.
 */
export const syncLocalMetadataToCloud = async (): Promise<number> => {
  if (!supabase || typeof window === 'undefined' || !window.localStorage) return 0;
  let syncedCount = 0;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith(LOCAL_STORAGE_METADATA_PREFIX)) {
        const raw = localStorage.getItem(key);
        if (raw) {
          try {
            const parsed = JSON.parse(raw) as ArticleMetadata;
            if (parsed && parsed.article_id) {
              const cleanId = parsed.article_id.trim().toUpperCase();
              await supabase.from('layout_state').upsert({
                id: `${LAYOUT_META_PREFIX}${cleanId}`,
                state: parsed,
                updated_at: parsed.updated_at || new Date().toISOString()
              });
              syncedCount++;
            }
          } catch { /* ignore parse error */ }
        }
      }
    }
  } catch (err) {
    console.warn('[articleMetadataDb] Error en syncLocalMetadataToCloud:', err);
  }
  return syncedCount;
};

/**
 * Obtiene los metadatos de un artículo por su clave (SKU).
 * Consulta layout_state (nube compartida), article_metadata y caché local.
 */
export const getArticleMetadata = async (articleId: string): Promise<ArticleMetadata | null> => {
  const cleanId = articleId.trim().toUpperCase();
  if (!cleanId) return null;

  // 1. Intentar consultar en layout_state (compatible con Supabase Cloud y local)
  try {
    if (supabase) {
      const { data, error } = await supabase
        .from('layout_state')
        .select('state')
        .eq('id', `${LAYOUT_META_PREFIX}${cleanId}`)
        .maybeSingle();

      if (!error && data?.state) {
        const result = data.state as ArticleMetadata;
        try {
          localStorage.setItem(`${LOCAL_STORAGE_METADATA_PREFIX}${cleanId}`, JSON.stringify(result));
        } catch { /* ignore */ }
        return result;
      }
    }
  } catch (err) {
    console.warn(`[articleMetadataDb] Advertencia consultando layout_state ${cleanId}:`, err);
  }

  // 2. Intentar consultar en tabla article_metadata (solo en PostgreSQL directo / on-premise)
  if (supabase && !isSupabaseCloud) {
    try {
      const { data, error } = await supabase
        .from('article_metadata')
        .select('*')
        .eq('article_id', cleanId)
        .maybeSingle();

      if (!error && data) {
        const result: ArticleMetadata = {
          article_id: data.article_id,
          notes: data.notes || '',
          dimensions: data.dimensions || '',
          technical_details: data.technical_details || {},
          physical_audit: data.technical_details?.physical_audit || data.physical_audit,
          substitute_article_id: data.substitute_article_id || undefined,
          substitute_notes: data.substitute_notes || undefined,
          images: Array.isArray(data.images) ? data.images : [],
          created_at: data.created_at,
          updated_at: data.updated_at,
          updated_by: data.updated_by
        };

        // Guardar en caché local y sincronizar a layout_state
        try {
          localStorage.setItem(`${LOCAL_STORAGE_METADATA_PREFIX}${cleanId}`, JSON.stringify(result));
          supabase.from('layout_state').upsert({
            id: `${LAYOUT_META_PREFIX}${cleanId}`,
            state: result,
            updated_at: result.updated_at
          }).then(() => {}, () => {});
        } catch { /* ignore */ }

        return result;
      }
    } catch (err) {
      console.warn(`[articleMetadataDb] Error de red consultando artículo ${cleanId}:`, err);
    }
  }

  // 3. Fallback a caché local (offline / modo desconectado)
  try {
    const cached = localStorage.getItem(`${LOCAL_STORAGE_METADATA_PREFIX}${cleanId}`);
    if (cached) {
      const parsed = JSON.parse(cached) as ArticleMetadata;
      // Si existe localmente pero no en la nube, sincronizarlo en segundo plano
      if (supabase && parsed.images && parsed.images.length > 0) {
        supabase.from('layout_state').upsert({
          id: `${LAYOUT_META_PREFIX}${cleanId}`,
          state: parsed,
          updated_at: parsed.updated_at || new Date().toISOString()
        }).then(() => {}, () => {});
      }
      return parsed;
    }
  } catch { /* ignore */ }

  return null;
};

/**
 * Guarda o actualiza los metadatos de un artículo en la nube y caché local.
 * Sincroniza tanto a layout_state como a PostgreSQL.
 */
export const saveArticleMetadata = async (metadata: ArticleMetadata): Promise<{ success: boolean; error?: string }> => {
  const cleanId = metadata.article_id.trim().toUpperCase();
  if (!cleanId) return { success: false, error: 'Clave de artículo vacía' };

  const payload: ArticleMetadata = {
    ...metadata,
    article_id: cleanId,
    images: Array.isArray(metadata.images) ? metadata.images.slice(0, 5) : [], // Máximo 5 fotos
    updated_at: new Date().toISOString()
  };

  // 1. Guardar de inmediato en almacenamiento local para respuesta instantánea
  try {
    localStorage.setItem(`${LOCAL_STORAGE_METADATA_PREFIX}${cleanId}`, JSON.stringify(payload));
  } catch (e: any) {
    console.warn('[articleMetadataDb] Advertencia en guardado local:', e);
  }

  // 2. Guardar en layout_state (Nube compartida accesible por todos los dispositivos)
  try {
    if (supabase) {
      const { error: layoutError } = await supabase
        .from('layout_state')
        .upsert({
          id: `${LAYOUT_META_PREFIX}${cleanId}`,
          state: payload,
          updated_at: payload.updated_at
        });

      if (layoutError) {
        console.warn('[articleMetadataDb] Advertencia en layout_state:', layoutError.message);
      }
    }
  } catch (e) {
    console.warn('[articleMetadataDb] Error en layout_state upsert:', e);
  }

  // 3. Guardar en PostgreSQL vía PostgREST si la tabla relacional existe (modo directo local / on-premise)
  if (supabase && !isSupabaseCloud) {
    try {
      const { error } = await supabase
        .from('article_metadata')
        .upsert({
          article_id: cleanId,
          notes: payload.notes || '',
          dimensions: payload.dimensions || '',
          technical_details: {
            ...(payload.technical_details || {}),
            physical_audit: payload.physical_audit
          },
          substitute_article_id: payload.substitute_article_id ? payload.substitute_article_id.trim().toUpperCase() : null,
          substitute_notes: payload.substitute_notes || null,
          images: payload.images,
          updated_at: payload.updated_at,
          updated_by: payload.updated_by || 'Operador'
        });

      if (error && error.code !== 'PGRST205' && error.code !== '42P01') {
        console.warn('[articleMetadataDb] Advertencia en tabla relacional:', error.message);
      }
    } catch (err: any) {
      console.warn('[articleMetadataDb] Error guardando en tabla relacional:', err);
    }
  }

  return { success: true };
};

/**
 * Carga el registro de todos los metadatos disponibles para calcular cobertura.
 */
export const fetchAllArticleMetadataSummaries = async (): Promise<Map<string, ArticleMetadata>> => {
  const map = new Map<string, ArticleMetadata>();

  try {
    if (supabase) {
      // 1. Cargar desde layout_state (donde todos los dispositivos sincronizan)
      const { data: layoutRows } = await supabase
        .from('layout_state')
        .select('id, state, updated_at')
        .like('id', `${LAYOUT_META_PREFIX}%`)
        .limit(10000);

      if (Array.isArray(layoutRows)) {
        for (const row of layoutRows) {
          if (row.state && row.state.article_id) {
            const sku = row.state.article_id.trim().toUpperCase();
            map.set(sku, row.state);
          }
        }
      }

      // 2. Intentar cargar desde tabla article_metadata (solo en PostgreSQL relacional local)
      if (!isSupabaseCloud) {
        const { data, error } = await supabase
          .from('article_metadata')
          .select('article_id, notes, dimensions, substitute_article_id, substitute_notes, images, updated_at, technical_details')
          .limit(10000);

        if (!error && Array.isArray(data)) {
          for (const row of data) {
            if (row.article_id) {
              const sku = row.article_id.trim().toUpperCase();
              if (!map.has(sku)) {
                map.set(sku, {
                  article_id: sku,
                  notes: row.notes,
                  dimensions: row.dimensions,
                  substitute_article_id: row.substitute_article_id,
                  substitute_notes: row.substitute_notes,
                  images: Array.isArray(row.images) ? row.images : [],
                  physical_audit: row.technical_details?.physical_audit,
                  updated_at: row.updated_at
                });
              }
            }
          }
        }
      }
    }
  } catch (err) {
    console.warn('[articleMetadataDb] No se pudieron cargar resúmenes completos:', err);
  }

  // 3. Complementar con caché local
  if (typeof window !== 'undefined' && window.localStorage) {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith(LOCAL_STORAGE_METADATA_PREFIX)) {
        const raw = localStorage.getItem(key);
        if (raw) {
          try {
            const parsed = JSON.parse(raw);
            if (parsed?.article_id && !map.has(parsed.article_id.trim().toUpperCase())) {
              map.set(parsed.article_id.trim().toUpperCase(), parsed);
            }
          } catch { /* ignore */ }
        }
      }
    }
  }

  return map;
};

export interface CoverageStats {
  totalCatalogArticles: number;
  totalWithPhotos: number;
  totalWithoutPhotos: number;
  percentageWithPhotos: number;
  percentageWithoutPhotos: number;
  skusWithPhotos: Set<string>;
  metadataMap: Map<string, ArticleMetadata>;
}

/**
 * Calcula las estadísticas exactas de cobertura fotográfica contra el catálogo maestro.
 */
export const calculatePhotoCoverage = (
  articles: Article[],
  metadataMap: Map<string, ArticleMetadata>
): CoverageStats => {
  const total = articles.length;
  const skusWithPhotos = new Set<string>();

  metadataMap.forEach((meta, sku) => {
    if (meta.images && meta.images.length > 0) {
      skusWithPhotos.add(sku);
    }
  });

  const totalWithPhotos = skusWithPhotos.size;
  const totalWithoutPhotos = Math.max(0, total - totalWithPhotos);

  const percentageWithPhotos = total > 0 ? Number(((totalWithPhotos / total) * 100).toFixed(1)) : 0;
  const percentageWithoutPhotos = total > 0 ? Number(((totalWithoutPhotos / total) * 100).toFixed(1)) : 100;

  return {
    totalCatalogArticles: total,
    totalWithPhotos,
    totalWithoutPhotos,
    percentageWithPhotos,
    percentageWithoutPhotos,
    skusWithPhotos,
    metadataMap
  };
};
