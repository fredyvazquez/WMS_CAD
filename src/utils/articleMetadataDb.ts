/**
 * WMS Edison - Gestor de Metadatos y Cobertura Fotográfica de Artículos
 * Administra notas ("revisar cuerda"), medidas/especificaciones, vínculos a sustitutos
 * y galería de 1 a 5 fotos con sincronización en PostgreSQL (PostgREST) y caché local offline.
 */

import { supabase } from '../lib/supabase';
import type { ArticleMetadata, Article } from '../types';

const LOCAL_STORAGE_METADATA_PREFIX = 'wms_art_meta_';

/**
 * Obtiene los metadatos de un artículo por su clave (SKU).
 */
export const getArticleMetadata = async (articleId: string): Promise<ArticleMetadata | null> => {
  const cleanId = articleId.trim().toUpperCase();
  if (!cleanId) return null;

  // 1. Intentar consultar base de datos PostgreSQL vía PostgREST / Supabase
  try {
    if (supabase) {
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
          substitute_article_id: data.substitute_article_id || undefined,
          substitute_notes: data.substitute_notes || undefined,
          images: Array.isArray(data.images) ? data.images : [],
          created_at: data.created_at,
          updated_at: data.updated_at,
          updated_by: data.updated_by
        };

        // Guardar en caché local
        try {
          localStorage.setItem(`${LOCAL_STORAGE_METADATA_PREFIX}${cleanId}`, JSON.stringify(result));
        } catch { /* ignore */ }

        return result;
      }
    }
  } catch (err) {
    console.warn(`[articleMetadataDb] Error de red consultando artículo ${cleanId}:`, err);
  }

  // 2. Fallback a caché local (offline / modo desconectado)
  try {
    const cached = localStorage.getItem(`${LOCAL_STORAGE_METADATA_PREFIX}${cleanId}`);
    if (cached) {
      return JSON.parse(cached) as ArticleMetadata;
    }
  } catch { /* ignore */ }

  return null;
};

/**
 * Guarda o actualiza los metadatos de un artículo en PostgreSQL y caché local.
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

  // 2. Guardar en PostgreSQL vía PostgREST
  try {
    if (supabase) {
      const { error } = await supabase
        .from('article_metadata')
        .upsert({
          article_id: cleanId,
          notes: payload.notes || '',
          dimensions: payload.dimensions || '',
          technical_details: payload.technical_details || {},
          substitute_article_id: payload.substitute_article_id ? payload.substitute_article_id.trim().toUpperCase() : null,
          substitute_notes: payload.substitute_notes || null,
          images: payload.images,
          updated_at: payload.updated_at,
          updated_by: payload.updated_by || 'Operador'
        });

      if (error) {
        console.error('[articleMetadataDb] Error al guardar en base de datos:', error);
        return { success: false, error: error.message };
      }
      return { success: true };
    }
  } catch (err: any) {
    console.error('[articleMetadataDb] Excepción al guardar en servidor:', err);
    return { success: false, error: err?.message || 'Error de conexión con el servidor' };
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
      const { data, error } = await supabase
        .from('article_metadata')
        .select('article_id, notes, dimensions, substitute_article_id, substitute_notes, images, updated_at')
        .limit(10000);

      if (!error && Array.isArray(data)) {
        for (const row of data) {
          if (row.article_id) {
            map.set(row.article_id.trim().toUpperCase(), {
              article_id: row.article_id.trim().toUpperCase(),
              notes: row.notes,
              dimensions: row.dimensions,
              substitute_article_id: row.substitute_article_id,
              substitute_notes: row.substitute_notes,
              images: Array.isArray(row.images) ? row.images : [],
              updated_at: row.updated_at
            });
          }
        }
      }
    }
  } catch (err) {
    console.warn('[articleMetadataDb] No se pudieron cargar resúmenes completos:', err);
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
