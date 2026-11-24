/**
 * WMS Edison - Gestor de Metadatos y Cobertura Fotográfica de Artículos
 * Administra notas ("revisar cuerda"), medidas/especificaciones, vínculos a sustitutos
 * y galería de 1 a 5 fotos con sincronización en PostgreSQL (PostgREST) y persistencia segura en IndexedDB.
 */

import { supabase, isSupabaseCloud } from '../lib/supabase';
import type { ArticleMetadata, Article } from '../types';
import {
  idbSaveArticleMetadata,
  idbGetArticleMetadata,
  idbGetAllArticleMetadata,
  migrateLocalStoragePhotosAndState
} from '../lib/idbStorage';

const LOCAL_STORAGE_METADATA_PREFIX = 'wms_art_meta_';
const LAYOUT_META_PREFIX = 'art-meta-';

/**
 * Sincroniza cualquier foto o nota guardada localmente hacia la nube (layout_state y tabla relacional).
 * Resuelve cuando un celular tomó fotos sin conexión o cuando el servidor estuvo inaccesible.
 */
export const syncLocalMetadataToCloud = async (): Promise<number> => {
  if (!supabase) return 0;
  let syncedCount = 0;

  try {
    // 1. Primero evacuar cualquier foto de localStorage hacia IndexedDB para liberar los 5MB de cuota
    await migrateLocalStoragePhotosAndState();

    // 2. Obtener todos los metadatos y fotos almacenados en IndexedDB
    const idbItems = await idbGetAllArticleMetadata();
    const itemsToSyncMap = new Map<string, ArticleMetadata>();

    for (const item of idbItems) {
      if (item && item.article_id) {
        itemsToSyncMap.set(item.article_id.trim().toUpperCase(), item);
      }
    }

    // 3. Revisar si aún quedó algo en localStorage
    if (typeof window !== 'undefined' && window.localStorage) {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith(LOCAL_STORAGE_METADATA_PREFIX)) {
          const raw = localStorage.getItem(key);
          if (raw) {
            try {
              const parsed = JSON.parse(raw) as ArticleMetadata;
              if (parsed && parsed.article_id) {
                const cleanId = parsed.article_id.trim().toUpperCase();
                if (!itemsToSyncMap.has(cleanId)) {
                  itemsToSyncMap.set(cleanId, parsed);
                }
              }
            } catch { /* ignore parse error */ }
          }
        }
      }
    }

    // 4. Sincronizar cada artículo hacia la nube
    for (const [cleanId, meta] of itemsToSyncMap.entries()) {
      try {
        const payload: ArticleMetadata = {
          ...meta,
          article_id: cleanId,
          images: Array.isArray(meta.images) ? meta.images.slice(0, 5) : [],
          updated_at: meta.updated_at || new Date().toISOString()
        };

        // A. Upsert en layout_state (compatible con todas las versiones y dispositivos)
        const { error: layoutErr } = await supabase.from('layout_state').upsert({
          id: `${LAYOUT_META_PREFIX}${cleanId}`,
          state: payload,
          updated_at: payload.updated_at
        });

        // B. Upsert en tabla relacional PostgreSQL (on-premise)
        if (!isSupabaseCloud) {
          try {
            await supabase.from('article_metadata').upsert({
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
              updated_by: payload.updated_by || 'Operador Móvil'
            });
          } catch (relErr) {
            console.warn(`[articleMetadataDb] Advertencia sincronizando tabla relacional ${cleanId}:`, relErr);
          }
        }

        if (!layoutErr) {
          syncedCount++;
          // Asegurar que no quede en localStorage para mantenerlo limpio
          try {
            localStorage.removeItem(`${LOCAL_STORAGE_METADATA_PREFIX}${cleanId}`);
          } catch {}
        }
      } catch (itemSyncErr) {
        console.warn(`[articleMetadataDb] Error sincronizando artículo ${cleanId}:`, itemSyncErr);
      }
    }
  } catch (err) {
    console.warn('[articleMetadataDb] Error en syncLocalMetadataToCloud:', err);
  }

  return syncedCount;
};

/**
 * Obtiene los metadatos de un artículo por su clave (SKU).
 * Consulta layout_state (nube compartida), article_metadata y caché local IndexedDB.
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
        // Guardar copia en IndexedDB para disponibilidad offline
        idbSaveArticleMetadata(result).catch(() => {});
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

        // Guardar en caché IndexedDB y sincronizar a layout_state
        idbSaveArticleMetadata(result).catch(() => {});
        supabase.from('layout_state').upsert({
          id: `${LAYOUT_META_PREFIX}${cleanId}`,
          state: result,
          updated_at: result.updated_at
        }).then(() => {}, () => {});

        return result;
      }
    } catch (err) {
      console.warn(`[articleMetadataDb] Error de red consultando artículo ${cleanId}:`, err);
    }
  }

  // 3. Fallback a caché local en IndexedDB (offline / modo desconectado sin límite de cuota)
  try {
    const idbCached = await idbGetArticleMetadata(cleanId);
    if (idbCached) {
      // Si existe localmente pero no en la nube, intentar sincronizarlo en segundo plano
      if (supabase && idbCached.images && idbCached.images.length > 0) {
        supabase.from('layout_state').upsert({
          id: `${LAYOUT_META_PREFIX}${cleanId}`,
          state: idbCached,
          updated_at: idbCached.updated_at || new Date().toISOString()
        }).then(() => {}, () => {});
      }
      return idbCached;
    }
  } catch (e) {
    console.warn(`[articleMetadataDb] Advertencia leyendo IndexedDB para ${cleanId}:`, e);
  }

  // 4. Fallback legado a localStorage (si aún no se ha migrado)
  try {
    const legacyCached = localStorage.getItem(`${LOCAL_STORAGE_METADATA_PREFIX}${cleanId}`);
    if (legacyCached) {
      const parsed = JSON.parse(legacyCached) as ArticleMetadata;
      if (parsed) {
        // Migrar a IndexedDB y limpiar de localStorage
        idbSaveArticleMetadata(parsed).then(() => {
          try { localStorage.removeItem(`${LOCAL_STORAGE_METADATA_PREFIX}${cleanId}`); } catch {}
        }).catch(() => {});
        return parsed;
      }
    }
  } catch { /* ignore */ }

  return null;
};

/**
 * Guarda o actualiza los metadatos de un artículo en IndexedDB y la nube.
 * Protege contra el error de cuota de localStorage.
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

  // 1. Guardar de inmediato en IndexedDB (almacenamiento asíncrono sin cuota rígida de 5MB)
  try {
    await idbSaveArticleMetadata(payload);
  } catch (idbErr: any) {
    console.warn('[articleMetadataDb] Advertencia guardando en IndexedDB:', idbErr);
  }

  // 2. Limpiar cualquier clave residual de localStorage para prevenir el error 'QuotaExceededError'
  try {
    localStorage.removeItem(`${LOCAL_STORAGE_METADATA_PREFIX}${cleanId}`);
  } catch {}

  // 3. Guardar en layout_state (Nube compartida accesible por todos los dispositivos)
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

  // 4. Guardar en PostgreSQL vía PostgREST si la tabla relacional existe (modo directo local / on-premise)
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

  // 3. Complementar con IndexedDB local
  try {
    const idbItems = await idbGetAllArticleMetadata();
    for (const item of idbItems) {
      if (item && item.article_id) {
        const sku = item.article_id.trim().toUpperCase();
        if (!map.has(sku)) {
          map.set(sku, item);
        }
      }
    }
  } catch (idbErr) {
    console.warn('[articleMetadataDb] Error leyendo resúmenes de IndexedDB:', idbErr);
  }

  // 4. Complementar con caché local legado (si aún existe algo en localStorage)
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
