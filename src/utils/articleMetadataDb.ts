/**
 * WMS Edison - Gestor de Metadatos y Cobertura Fotográfica de Artículos
 * Administra notas ("revisar cuerda"), medidas/especificaciones, vínculos a sustitutos
 * y galería de 1 a 5 fotos con sincronización en PostgreSQL (PostgREST) y persistencia segura en IndexedDB.
 */

import { supabase, isSupabaseCloud } from '../lib/supabase';
import { broadcastMetadataUpdate } from '../lib/realtime';
import type { ArticleMetadata, Article } from '../types';
import {
  idbSaveArticleMetadata,
  idbGetArticleMetadata,
  idbGetAllArticleMetadata,
  migrateLocalStoragePhotosAndState
} from '../lib/idbStorage';

const LOCAL_STORAGE_METADATA_PREFIX = 'wms_art_meta_';
const LAYOUT_META_PREFIX = 'art-meta-';

export interface MetadataSyncProgress {
  currentIndex: number;
  total: number;
  currentArticleId: string;
  status: 'reconciling' | 'uploading' | 'synced' | 'error' | 'completed';
  syncedCount: number;
  failedCount: number;
  skippedSyncedCount: number;
  currentItemBytes?: number;
  message?: string;
}

export interface CloudManifestEntry {
  article_id: string;
  images_count: number;
  has_notes?: boolean;
  updated_at: string;
}

export interface MetadataReconciliationResult {
  allItems: ArticleMetadata[];
  pendingItems: ArticleMetadata[];
  syncedItems: ArticleMetadata[];
  manifestAvailable: boolean;
}

const hasMeaningfulMetadata = (m?: ArticleMetadata | null): boolean => {
  if (!m) return false;
  return Boolean(
    (m.images && m.images.length > 0) ||
    (m.notes && m.notes.trim() !== '') ||
    (m.physical_audit?.notes && m.physical_audit.notes.trim() !== '') ||
    (m.dimensions && m.dimensions.trim() !== '') ||
    (m.substitute_article_id && m.substitute_article_id.trim() !== '')
  );
};

const buildCleanCloudPayload = (meta: ArticleMetadata): ArticleMetadata => {
  const cleanId = meta.article_id.trim().toUpperCase();
  const payload: ArticleMetadata = {
    article_id: cleanId,
    notes: meta.notes,
    dimensions: meta.dimensions,
    technical_details: meta.technical_details,
    physical_audit: meta.physical_audit,
    substitute_article_id: meta.substitute_article_id,
    substitute_notes: meta.substitute_notes,
    images: Array.isArray(meta.images) ? meta.images.slice(0, 5) : [],
    created_at: meta.created_at,
    updated_at: meta.updated_at || new Date().toISOString(),
    updated_by: meta.updated_by
  };
  return payload;
};

/**
 * Sube un registro de metadatos/fotos a PostgreSQL (layout_state + article_metadata).
 * Devuelve el estado real de la operación en la nube.
 */
const uploadSingleMetadataToCloud = async (
  payload: ArticleMetadata
): Promise<{ ok: boolean; error?: string }> => {
  if (!supabase) return { ok: false, error: 'Cliente Supabase/PostgREST no inicializado' };

  const cleanId = payload.article_id.trim().toUpperCase();
  let layoutErrorMsg: string | undefined;
  let relErrorMsg: string | undefined;
  let layoutOk = false;
  let relOk = false;

  // A. Upsert en layout_state (compatible con todas las versiones y dispositivos)
  try {
    const { error: layoutErr } = await supabase.from('layout_state').upsert(
      {
        id: `${LAYOUT_META_PREFIX}${cleanId}`,
        state: payload,
        updated_at: payload.updated_at
      },
      { onConflict: 'id' }
    );
    if (layoutErr) {
      layoutErrorMsg = layoutErr.message || 'Error en layout_state';
      console.warn(`[articleMetadataDb] Error en layout_state para ${cleanId}:`, layoutErr);
    } else {
      layoutOk = true;
    }
  } catch (e: any) {
    layoutErrorMsg = e?.message || String(e);
  }

  // B. Upsert en tabla relacional PostgreSQL (on-premise)
  if (!isSupabaseCloud) {
    try {
      const { error: relErr } = await supabase.from('article_metadata').upsert(
        {
          article_id: cleanId,
          notes: payload.notes || '',
          dimensions: payload.dimensions || '',
          technical_details: {
            ...(payload.technical_details || {}),
            physical_audit: payload.physical_audit
          },
          substitute_article_id: payload.substitute_article_id
            ? payload.substitute_article_id.trim().toUpperCase()
            : null,
          substitute_notes: payload.substitute_notes || null,
          images: payload.images,
          updated_at: payload.updated_at,
          updated_by: payload.updated_by || 'Operador Móvil'
        },
        { onConflict: 'article_id' }
      );
      if (relErr) {
        relErrorMsg = relErr.message || 'Error en article_metadata';
        console.warn(`[articleMetadataDb] Error en tabla relacional ${cleanId}:`, relErr);
      } else {
        relOk = true;
      }
    } catch (relEx: any) {
      relErrorMsg = relEx?.message || String(relEx);
      console.warn(`[articleMetadataDb] Excepción sincronizando tabla relacional ${cleanId}:`, relEx);
    }
  } else {
    relOk = layoutOk;
  }

  const fullySynced = layoutOk || relOk;
  if (fullySynced) {
    return {
      ok: true,
      error: !layoutOk ? layoutErrorMsg : !relOk ? relErrorMsg : undefined
    };
  }
  return {
    ok: false,
    error: layoutErrorMsg || relErrorMsg || 'Sin conexión con el servidor PostgreSQL'
  };
};

/**
 * Recolecta todos los metadatos locales de IndexedDB (+ residuos de localStorage)
 * y los compara contra un manifiesto ultraligero (~8 KB) del servidor PostgreSQL
 * para saber exactamente qué ya está respaldado y qué sigue pendiente de subir.
 */
export const reconcileLocalMetadataWithCloud = async (): Promise<MetadataReconciliationResult> => {
  await migrateLocalStoragePhotosAndState();

  const idbItems = await idbGetAllArticleMetadata();
  const itemsMap = new Map<string, ArticleMetadata>();

  for (const item of idbItems) {
    if (item && item.article_id && hasMeaningfulMetadata(item)) {
      itemsMap.set(item.article_id.trim().toUpperCase(), item);
    }
  }

  if (typeof window !== 'undefined' && window.localStorage) {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith(LOCAL_STORAGE_METADATA_PREFIX)) {
        const raw = localStorage.getItem(key);
        if (raw) {
          try {
            const parsed = JSON.parse(raw) as ArticleMetadata;
            if (parsed && parsed.article_id && hasMeaningfulMetadata(parsed)) {
              const cleanId = parsed.article_id.trim().toUpperCase();
              if (!itemsMap.has(cleanId)) {
                itemsMap.set(cleanId, { ...parsed, syncStatus: 'PENDING' });
              }
            }
          } catch { /* ignore */ }
        }
      }
    }
  }

  // Consultar manifiesto en la nube (8 KB en vez de descargar megabytes de fotos)
  const cloudManifestMap = new Map<string, CloudManifestEntry>();
  let manifestAvailable = false;

  if (supabase && typeof navigator !== 'undefined' && navigator.onLine) {
    try {
      const { data, error } = await supabase.rpc('get_article_metadata_cloud_manifest');
      if (!error && Array.isArray(data)) {
        manifestAvailable = true;
        for (const entry of data) {
          if (entry?.article_id) {
            cloudManifestMap.set(String(entry.article_id).trim().toUpperCase(), entry);
          }
        }
      }
    } catch (err) {
      console.warn('[articleMetadataDb] No se pudo consultar manifiesto en nube:', err);
    }
  }

  const allItems: ArticleMetadata[] = [];
  const pendingItems: ArticleMetadata[] = [];
  const syncedItems: ArticleMetadata[] = [];

  for (const [sku, item] of itemsMap.entries()) {
    const cloudEntry = cloudManifestMap.get(sku);
    let updatedItem = { ...item, article_id: sku };

    if (manifestAvailable) {
      if (cloudEntry) {
        const localImgsCount = Array.isArray(item.images) ? item.images.length : 0;
        const cloudImgsCount = Number(cloudEntry.images_count) || 0;
        const localTime = item.updated_at ? Date.parse(item.updated_at) : 0;
        const cloudTime = cloudEntry.updated_at ? Date.parse(cloudEntry.updated_at) : 0;

        // Solo está respaldado en nube si tiene las mismas o más fotos y fecha igual o más reciente en PostgreSQL
        const cloudHasAllPhotos = cloudImgsCount >= localImgsCount;
        const cloudIsUpToDate = !isNaN(cloudTime) && !isNaN(localTime) ? cloudTime >= (localTime - 3000) : true;

        if (cloudHasAllPhotos && cloudIsUpToDate && item.syncStatus !== 'ERROR') {
          if (item.syncStatus !== 'SYNCED' || item.syncedAt !== cloudEntry.updated_at) {
            updatedItem = {
              ...updatedItem,
              syncStatus: 'SYNCED',
              syncedAt: cloudEntry.updated_at,
              lastSyncError: undefined
            };
            idbSaveArticleMetadata(updatedItem).catch(() => {});
          }
        } else if (item.syncStatus === 'SYNCED') {
          // Local tiene cambios más nuevos o más fotos que la nube
          updatedItem = { ...updatedItem, syncStatus: 'PENDING' };
          idbSaveArticleMetadata(updatedItem).catch(() => {});
        }
      } else {
        // No existe en PostgreSQL todavía
        if (item.syncStatus === 'SYNCED') {
          updatedItem = { ...updatedItem, syncStatus: 'PENDING' };
          idbSaveArticleMetadata(updatedItem).catch(() => {});
        }
      }
    }

    if (!updatedItem.syncStatus) {
      updatedItem.syncStatus = 'PENDING';
    }

    allItems.push(updatedItem);
    if (updatedItem.syncStatus === 'SYNCED') {
      syncedItems.push(updatedItem);
    } else {
      pendingItems.push(updatedItem);
    }
  }

  return {
    allItems,
    pendingItems,
    syncedItems,
    manifestAvailable
  };
};

/**
 * Sincroniza fotos y fichas pendientes hacia la nube reportando progreso granular artículo por artículo.
 */
export const syncLocalMetadataToCloudWithProgress = async (options?: {
  forceAll?: boolean;
  onProgress?: (progress: MetadataSyncProgress) => void;
}): Promise<{ syncedCount: number; failedCount: number; skippedSyncedCount: number }> => {
  if (!supabase) {
    return { syncedCount: 0, failedCount: 0, skippedSyncedCount: 0 };
  }

  const onProgress = options?.onProgress;
  let syncedCount = 0;
  let failedCount = 0;

  try {
    onProgress?.({
      currentIndex: 0,
      total: 0,
      currentArticleId: '',
      status: 'reconciling',
      syncedCount: 0,
      failedCount: 0,
      skippedSyncedCount: 0,
      message: 'Verificando fotos y fichas ya respaldadas en PostgreSQL...'
    });

    const reconciliation = await reconcileLocalMetadataWithCloud();
    const itemsToUpload = options?.forceAll
      ? reconciliation.allItems
      : reconciliation.pendingItems;
    const skippedSyncedCount = options?.forceAll ? 0 : reconciliation.syncedItems.length;
    const total = itemsToUpload.length;

    if (total === 0) {
      onProgress?.({
        currentIndex: 0,
        total: 0,
        currentArticleId: '',
        status: 'completed',
        syncedCount: 0,
        failedCount: 0,
        skippedSyncedCount,
        message: skippedSyncedCount > 0
          ? `Las ${skippedSyncedCount} fotos locales ya están 100% respaldadas en PostgreSQL.`
          : 'No hay fotos pendientes por subir.'
      });
      return { syncedCount: 0, failedCount: 0, skippedSyncedCount };
    }

    for (let i = 0; i < total; i++) {
      const meta = itemsToUpload[i];
      const cleanId = meta.article_id.trim().toUpperCase();
      const payload = buildCleanCloudPayload(meta);
      const itemBytes = new Blob([JSON.stringify(payload)]).size;

      onProgress?.({
        currentIndex: i + 1,
        total,
        currentArticleId: cleanId,
        status: 'uploading',
        syncedCount,
        failedCount,
        skippedSyncedCount,
        currentItemBytes: itemBytes,
        message: `Subiendo ${cleanId} (${payload.images.length} foto${payload.images.length === 1 ? '' : 's'}, ${Math.round(itemBytes / 1024)} KB)...`
      });

      const res = await uploadSingleMetadataToCloud(payload);
      if (res.ok) {
        syncedCount++;
        const nowIso = new Date().toISOString();
        await idbSaveArticleMetadata({
          ...payload,
          syncStatus: 'SYNCED',
          syncedAt: nowIso,
          lastSyncError: undefined
        }).catch(() => {});

        try {
          localStorage.removeItem(`${LOCAL_STORAGE_METADATA_PREFIX}${cleanId}`);
        } catch {}

        // Notificar a laptop y demás terminales conectadas por WebSocket
        broadcastMetadataUpdate(cleanId, payload.updated_at);
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('wms:article-metadata-updated', {
            detail: { articleId: cleanId, metadata: payload }
          }));
        }

        onProgress?.({
          currentIndex: i + 1,
          total,
          currentArticleId: cleanId,
          status: 'synced',
          syncedCount,
          failedCount,
          skippedSyncedCount,
          currentItemBytes: itemBytes,
          message: `✅ ${cleanId} respaldado en PostgreSQL.`
        });
      } else {
        failedCount++;
        await idbSaveArticleMetadata({
          ...payload,
          syncStatus: 'ERROR',
          lastSyncError: res.error || 'Error al subir a la nube'
        }).catch(() => {});

        onProgress?.({
          currentIndex: i + 1,
          total,
          currentArticleId: cleanId,
          status: 'error',
          syncedCount,
          failedCount,
          skippedSyncedCount,
          currentItemBytes: itemBytes,
          message: `❌ Error en ${cleanId}: ${res.error}`
        });
      }
    }

    onProgress?.({
      currentIndex: total,
      total,
      currentArticleId: '',
      status: 'completed',
      syncedCount,
      failedCount,
      skippedSyncedCount,
      message: `Proceso terminado: ${syncedCount} subida(s), ${failedCount} error(es).`
    });
  } catch (err: any) {
    console.warn('[articleMetadataDb] Error en syncLocalMetadataToCloudWithProgress:', err);
  }

  return { syncedCount, failedCount, skippedSyncedCount: 0 };
};

/**
 * Sincroniza cualquier foto o nota pendiente hacia la nube (envoltura retrocompatible).
 */
export const syncLocalMetadataToCloud = async (): Promise<number> => {
  const res = await syncLocalMetadataToCloudWithProgress();
  return res.syncedCount;
};

/**
 * Obtiene los metadatos de un artículo por su clave (SKU).
 * Protege fotos locales pendientes (PENDING) y marca como SYNCED las descargadas de la nube.
 */
export const getArticleMetadata = async (articleId: string): Promise<ArticleMetadata | null> => {
  const cleanId = articleId.trim().toUpperCase();
  if (!cleanId) return null;

  // Revisar caché local primero para detectar si hay ediciones offline pendientes más nuevas
  let localIdb: ArticleMetadata | null = null;
  try {
    localIdb = await idbGetArticleMetadata(cleanId);
  } catch { /* ignore */ }

  // 1. Intentar consultar en layout_state (compatible con Supabase Cloud y local)
  try {
    if (supabase) {
      const { data, error } = await supabase
        .from('layout_state')
        .select('state')
        .eq('id', `${LAYOUT_META_PREFIX}${cleanId}`)
        .maybeSingle();

      if (!error && data?.state) {
        const result: ArticleMetadata = {
          ...(data.state as ArticleMetadata),
          article_id: cleanId,
          syncStatus: 'SYNCED',
          syncedAt: data.state.updated_at || new Date().toISOString()
        };

        // Si local tiene fotos pendientes más nuevas que la nube, preservar local y no pisarlo
        if (localIdb && localIdb.syncStatus === 'PENDING') {
          const localTime = localIdb.updated_at ? Date.parse(localIdb.updated_at) : 0;
          const cloudTime = result.updated_at ? Date.parse(result.updated_at) : 0;
          if (localTime > cloudTime || (localIdb.images?.length || 0) > (result.images?.length || 0)) {
            return localIdb;
          }
        }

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
          updated_by: data.updated_by,
          syncStatus: 'SYNCED',
          syncedAt: data.updated_at
        };

        if (localIdb && localIdb.syncStatus === 'PENDING') {
          const localTime = localIdb.updated_at ? Date.parse(localIdb.updated_at) : 0;
          const cloudTime = result.updated_at ? Date.parse(result.updated_at) : 0;
          if (localTime > cloudTime || (localIdb.images?.length || 0) > (result.images?.length || 0)) {
            return localIdb;
          }
        }

        idbSaveArticleMetadata(result).catch(() => {});
        return result;
      }
    } catch (err) {
      console.warn(`[articleMetadataDb] Error de red consultando artículo ${cleanId}:`, err);
    }
  }

  // 3. Fallback a caché local en IndexedDB
  if (localIdb) {
    if (supabase && localIdb.syncStatus !== 'SYNCED' && localIdb.images && localIdb.images.length > 0) {
      uploadSingleMetadataToCloud(buildCleanCloudPayload(localIdb)).then(res => {
        if (res.ok) {
          idbSaveArticleMetadata({ ...localIdb!, syncStatus: 'SYNCED', syncedAt: new Date().toISOString() }).catch(() => {});
          broadcastMetadataUpdate(cleanId, localIdb!.updated_at);
        }
      }).catch(() => {});
    }
    return localIdb;
  }

  // 4. Fallback legado a localStorage (si aún no se ha migrado)
  try {
    const legacyCached = localStorage.getItem(`${LOCAL_STORAGE_METADATA_PREFIX}${cleanId}`);
    if (legacyCached) {
      const parsed = JSON.parse(legacyCached) as ArticleMetadata;
      if (parsed) {
        const pendingItem: ArticleMetadata = { ...parsed, syncStatus: 'PENDING' };
        idbSaveArticleMetadata(pendingItem).then(() => {
          try { localStorage.removeItem(`${LOCAL_STORAGE_METADATA_PREFIX}${cleanId}`); } catch {}
        }).catch(() => {});
        return pendingItem;
      }
    }
  } catch { /* ignore */ }

  return null;
};

/**
 * Guarda o actualiza los metadatos de un artículo en IndexedDB y los sube a PostgreSQL.
 * Informa si se respaldó exitosamente en la nube o si quedó pendiente en cola offline.
 */
export const saveArticleMetadata = async (
  metadata: ArticleMetadata
): Promise<{ success: boolean; syncedToCloud?: boolean; cloudError?: string; error?: string }> => {
  const cleanId = metadata.article_id.trim().toUpperCase();
  if (!cleanId) return { success: false, syncedToCloud: false, error: 'Clave de artículo vacía' };

  const nowIso = new Date().toISOString();
  const payload = buildCleanCloudPayload({
    ...metadata,
    article_id: cleanId,
    updated_at: nowIso
  });

  // 1. Guardar inmediatamente en IndexedDB marcado como PENDING hasta que PostgreSQL confirme
  try {
    await idbSaveArticleMetadata({
      ...payload,
      syncStatus: 'PENDING',
      lastSyncError: undefined
    });
  } catch (idbErr: any) {
    console.warn('[articleMetadataDb] Advertencia guardando en IndexedDB:', idbErr);
  }

  // 2. Limpiar cualquier clave residual de localStorage
  try {
    localStorage.removeItem(`${LOCAL_STORAGE_METADATA_PREFIX}${cleanId}`);
  } catch {}

  // 3. Subir a PostgreSQL (layout_state + article_metadata)
  const cloudRes = await uploadSingleMetadataToCloud(payload);
  if (cloudRes.ok) {
    try {
      await idbSaveArticleMetadata({
        ...payload,
        syncStatus: 'SYNCED',
        syncedAt: new Date().toISOString(),
        lastSyncError: undefined
      });
    } catch {}
    // Notificar en vivo por WebSocket a la laptop y otros clientes
    broadcastMetadataUpdate(cleanId, payload.updated_at);
    return { success: true, syncedToCloud: true };
  }

  // Si falló la nube, actualizar estado ERROR/PENDING en IndexedDB para mostrarlo al usuario
  try {
    await idbSaveArticleMetadata({
      ...payload,
      syncStatus: 'PENDING',
      lastSyncError: cloudRes.error
    });
  } catch {}

  return {
    success: true,
    syncedToCloud: false,
    cloudError: cloudRes.error || 'Guardado en el celular; pendiente de subir al servidor'
  };
};

/**
 * Carga el registro ligero de todos los metadatos/miniaturas disponibles.
 * Utiliza el RPC ligero `get_article_photo_thumbnails` (~70% menos tráfico) y fusiona con IndexedDB local.
 */
export const fetchAllArticleMetadataSummaries = async (): Promise<Map<string, ArticleMetadata>> => {
  const map = new Map<string, ArticleMetadata>();

  try {
    if (supabase) {
      let loadedFromRpc = false;

      // 1. Intentar RPC optimizado (1 sola llamada con solo primera miniatura por artículo)
      try {
        const { data: rpcRows, error: rpcErr } = await supabase.rpc('get_article_photo_thumbnails');
        if (!rpcErr && Array.isArray(rpcRows)) {
          loadedFromRpc = true;
          for (const row of rpcRows) {
            if (!row?.article_id) continue;
            const sku = String(row.article_id).trim().toUpperCase();
            map.set(sku, {
              article_id: sku,
              notes: row.notes || '',
              dimensions: row.dimensions || '',
              substitute_article_id: row.substitute_article_id || undefined,
              substitute_notes: row.substitute_notes || undefined,
              physical_audit: row.physical_audit || undefined,
              images: row.thumb_url
                ? [{ id: 'thumb-0', url: row.thumb_url, createdAt: row.updated_at || '' }]
                : [],
              updated_at: row.updated_at,
              syncStatus: 'SYNCED',
              syncedAt: row.updated_at
            });
          }
        }
      } catch (rpcEx) {
        console.warn('[articleMetadataDb] RPC get_article_photo_thumbnails fallback:', rpcEx);
      }

      // 2. Fallback si el RPC no está disponible
      if (!loadedFromRpc) {
        const { data: layoutRows } = await supabase
          .from('layout_state')
          .select('id, state, updated_at')
          .like('id', `${LAYOUT_META_PREFIX}%`)
          .limit(10000);

        if (Array.isArray(layoutRows)) {
          for (const row of layoutRows) {
            if (row.state && row.state.article_id) {
              const sku = row.state.article_id.trim().toUpperCase();
              map.set(sku, { ...row.state, syncStatus: 'SYNCED' });
            }
          }
        }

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
                    updated_at: row.updated_at,
                    syncStatus: 'SYNCED'
                  });
                }
              }
            }
          }
        }
      }
    }
  } catch (err) {
    console.warn('[articleMetadataDb] No se pudieron cargar resúmenes completos:', err);
  }

  // 3. Complementar con IndexedDB local (priorizando capturas PENDING aún no subidas)
  try {
    const idbItems = await idbGetAllArticleMetadata();
    for (const item of idbItems) {
      if (item && item.article_id) {
        const sku = item.article_id.trim().toUpperCase();
        const existing = map.get(sku);
        if (!existing || item.syncStatus === 'PENDING') {
          map.set(sku, item);
        }
      }
    }
  } catch (idbErr) {
    console.warn('[articleMetadataDb] Error leyendo resúmenes de IndexedDB:', idbErr);
  }

  // 4. Complementar con caché local legado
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
