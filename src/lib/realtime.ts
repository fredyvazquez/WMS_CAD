import { getStoredAuthToken, isSupabaseCloud, supabase, getBackendUrl } from './supabase';
import { useStore } from '../store/useStore';

export const CLIENT_ID = 'client_' + Math.random().toString(36).substring(2, 9) + '_' + Date.now();

export type RealtimeConnectionState = 'CONNECTING' | 'CONNECTED' | 'DISCONNECTED';
type StatusListener = (state: RealtimeConnectionState) => void;
const statusListeners = new Set<StatusListener>();

let nativeWs: WebSocket | null = null;
let supabaseChannel: any = null;
let isSubscribed = false;
let isConnecting = false;
let reconnectTimer: any = null;
let heartbeatTimer: any = null;
let messageRef = 1;

let lastConnectedAt: string | null = null;
let lastMessageAt: string | null = null;
let lastHeartbeatAt: string | null = null;
let lastHeartbeatSentAt: number = 0;
let connectionLatencyMs: number | null = null;
let messagesReceivedCount = 0;
let messagesSentCount = 0;

export interface RealtimeTelemetry {
  state: RealtimeConnectionState;
  url: string;
  clientId: string;
  lastConnectedAt: string | null;
  lastMessageAt: string | null;
  lastHeartbeatAt: string | null;
  latencyMs: number | null;
  messagesReceivedCount: number;
  messagesSentCount: number;
}

export const getRealtimeStatus = (): RealtimeConnectionState => {
  if (isSubscribed) return 'CONNECTED';
  if (isConnecting || (nativeWs && nativeWs.readyState === WebSocket.CONNECTING)) return 'CONNECTING';
  return 'DISCONNECTED';
};

export const getRealtimeTelemetry = (): RealtimeTelemetry => ({
  state: getRealtimeStatus(),
  url: getWebSocketUrl(),
  clientId: CLIENT_ID,
  lastConnectedAt,
  lastMessageAt,
  lastHeartbeatAt,
  latencyMs: connectionLatencyMs,
  messagesReceivedCount,
  messagesSentCount,
});

export const subscribeRealtimeStatus = (listener: StatusListener) => {
  statusListeners.add(listener);
  listener(getRealtimeStatus());
  return () => {
    statusListeners.delete(listener);
  };
};

const notifyStatus = (state: RealtimeConnectionState) => {
  if (state === 'CONNECTED' && !lastConnectedAt) {
    lastConnectedAt = new Date().toISOString();
  }
  statusListeners.forEach(fn => {
    try { fn(state); } catch (e) { console.warn('Error en status listener:', e); }
  });
};

// Generador de URL WebSocket robusta para Web y APK Capacitor
const getWebSocketUrl = (): string => {
  const token = getStoredAuthToken() || 'wms_edison_direct_postgres_anon_key_2026';
  const backend = getBackendUrl();
  try {
    const parsed = new URL(backend);
    const wsProto = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${wsProto}//${parsed.host}/realtime/v1/websocket?apikey=${encodeURIComponent(token)}&vsn=2.0.0`;
  } catch {
    return `wss://wms.autobox.dev/realtime/v1/websocket?apikey=${encodeURIComponent(token)}&vsn=2.0.0`;
  }
};

/**
 * Desconecta la conexión WebSocket en vivo y limpia temporizadores
 */
export const disconnectRealtimeSync = () => {
  isConnecting = false;
  isSubscribed = false;

  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }

  if (nativeWs) {
    try {
      nativeWs.onopen = null;
      nativeWs.onclose = null;
      nativeWs.onerror = null;
      nativeWs.onmessage = null;
      nativeWs.close();
    } catch { /* ignore */ }
    nativeWs = null;
  }

  if (supabaseChannel && supabase) {
    try {
      supabase.removeChannel(supabaseChannel);
    } catch { /* ignore */ }
    supabaseChannel = null;
  }

  notifyStatus('DISCONNECTED');
};

/**
 * Actualiza credenciales de autenticación sobre la marcha al iniciar o cerrar sesión
 */
export const updateRealtimeAuth = (token: string) => {
  if (nativeWs && nativeWs.readyState === WebSocket.OPEN) {
    const ref = String(++messageRef);
    const msg = {
      topic: 'realtime:wms-realtime-layout',
      event: 'access_token',
      payload: { access_token: token },
      ref
    };
    try {
      nativeWs.send(JSON.stringify(msg));
    } catch { /* ignore */ }
  } else if (!isSubscribed) {
    initRealtimeSync();
  }
};

/**
 * Procesa eventos entrantes (Broadcast de otros clientes o CDC de PostgreSQL)
 */
const handleIncomingPayload = (event: string, payload: any) => {
  if (!payload) return;

  // 0. Actualizaciones visuales de fotos / fichas técnicas (seguro aplicarlo siempre sin afectar stock/layout)
  if (event === 'broadcast' && payload.event === 'metadata_updated') {
    const data = payload.payload;
    if (data && data.senderId !== CLIENT_ID && data.articleId) {
      console.log('📷 [WS Broadcast] Nueva foto/ficha sincronizada:', data.articleId);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('wms:article-metadata-updated', {
          detail: { articleId: data.articleId, fromRemote: true, updatedAt: data.updatedAt }
        }));
      }
    }
    return;
  }

  if (event === 'postgres_changes') {
    const cdcMeta = payload.data || payload;
    if (cdcMeta?.table === 'article_metadata' && cdcMeta?.article_id) {
      console.log('📷 [WS Postgres CDC] article_metadata actualizado en servidor:', cdcMeta.article_id);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('wms:article-metadata-updated', {
          detail: { articleId: cdcMeta.article_id, fromRemote: true, updatedAt: cdcMeta.updated_at }
        }));
      }
      return;
    }
  }

  const currentStore = useStore.getState();

  // Si el operador pausó la sincronización en vivo (Modo Seguro / Manual), no procesar ningún cambio remoto de stock/CAD
  if (currentStore.isRealtimePaused) {
    return;
  }

  // 1. Mensajes Broadcast emitidos por otros clientes WMS
  if (event === 'broadcast') {
    const broadcastEvent = payload.event;
    const data = payload.payload;
    if (!data || data.senderId === CLIENT_ID) return;

    // Si hay cambios locales pendientes o guardando, protegerlos de cualquier broadcast
    if (currentStore.hasPendingLocalChanges || currentStore.syncStatus === 'saving') {
      return;
    }

    if (broadcastEvent === 'inventory_delta') {
      console.log('⚡ [WS Broadcast] Delta de inventario recibido:', data.cellId, data.articleId, data.quantity, data.boxName);
      useStore.getState().applyCellInventoryDelta(data.cellId, data.articleId, Number(data.quantity) || 0, data.boxName, data.boxId);
    } else if (broadcastEvent === 'cell_mutation') {
      console.log('⚡ [WS Broadcast] Mutación granular de celda recibida:', data.rackId, data.row, data.col, 'subs:', data.subdivisions);
      useStore.getState().applyCellMutation(
        data.rackId,
        data.row,
        data.col,
        data.items || [],
        data.articleId || null,
        Number(data.quantity) || 0,
        data.subdivisions,
        data.splitType,
        data.disabled,
        data.colSpan,
        data.rowSpan,
        data.layoutTree
      );
    } else if (broadcastEvent === 'rack_mutation') {
      console.log('⚡ [WS Broadcast] Mutación de rack recibida:', data.type, data.rackId);
      useStore.getState().applyRackMutation(data);
    } else if (broadcastEvent === 'cloud_sync_notify') {
      console.log('⚡ [WS Broadcast] Notificación de sync remoto.');
      const store = useStore.getState();
      if (!store.hasPendingLocalChanges && store.syncStatus !== 'saving' && store.isEditMode) {
        store.loadFromCloud();
      }
    } else if (broadcastEvent === 'layout_updated') {
      console.log('⚡ [WS Broadcast] Actualización remota de layout recibida.');
      useStore.getState().applyRemoteUpdate(data.branches, data.articles);
    }
    return;
  }

  // 2. Notificaciones transaccionales PostgreSQL LISTEN/NOTIFY (CDC)
  if (event === 'postgres_changes') {
    const cdcData = payload.data || payload;
    const table = cdcData?.table;
    const eventType = cdcData?.eventType;

    // Si el usuario tiene cambios locales pendientes, NO aplicar mutaciones externas que puedan pisar su trabajo
    if (currentStore.hasPendingLocalChanges || currentStore.syncStatus === 'saving') {
      return;
    }

    // Mutación granular atómica de celdas
    if (eventType === 'CELL_MUTATION' || (table === 'cells' && cdcData.eventType === 'CELL_MUTATION')) {
      const rackId = cdcData.rack_id || cdcData.new?.rack_id;
      const row = cdcData.row !== undefined ? Number(cdcData.row) : (cdcData.new?.row !== undefined ? Number(cdcData.new.row) : undefined);
      const col = cdcData.col !== undefined ? Number(cdcData.col) : (cdcData.new?.col !== undefined ? Number(cdcData.new.col) : undefined);
      if (!rackId || row === undefined || col === undefined) return;

      console.log('⚡ [WS Postgres CDC] CELL_MUTATION recibida:', rackId, row, col, 'subs:', cdcData.subdivisions);
      useStore.getState().applyCellMutation(
        rackId,
        row,
        col,
        cdcData.items || [],
        cdcData.items?.[0]?.articleId || null,
        Number(cdcData.items?.[0]?.quantity) || 0,
        cdcData.subdivisions,
        cdcData.split_type,
        cdcData.disabled,
        cdcData.col_span,
        cdcData.row_span
      );
      return;
    }

    if (table === 'cell_inventory') {
      console.log('⚡ [WS Postgres CDC] cell_inventory modificado:', eventType, cdcData.new || cdcData.old);
      const store = useStore.getState();
      if (eventType === 'DELETE' && cdcData.old) {
        store.applyCellInventoryDelta(cdcData.old.cell_id, cdcData.old.article_id, 0);
      } else if (cdcData.new) {
        store.applyCellInventoryDelta(
          cdcData.new.cell_id,
          cdcData.new.article_id,
          Number(cdcData.new.quantity) || 0,
          cdcData.new.box_name,
          cdcData.new.box_id
        );
      } else if (eventType === 'BOX_MUTATION') {
        console.log('⚡ [WS Postgres CDC] Mutación de cajas en celda recibida:', cdcData.cell_id, cdcData.boxes_count);
      }
    } else if (table === 'layout_state') {
      console.log('⚡ [WS Postgres CDC] layout_state modificado en base de datos.');
      const store = useStore.getState();
      if (!store.hasPendingLocalChanges && store.syncStatus !== 'saving' && store.isEditMode) {
        store.loadFromCloud();
      }
    }
  }
};

/**
 * Inicia la conexión WebSocket en tiempo real
 */
export const initRealtimeSync = () => {
  // Si ya está conectado o en proceso de conexión, no interrumpir para evitar abortos espurios
  if (nativeWs && (nativeWs.readyState === WebSocket.OPEN || nativeWs.readyState === WebSocket.CONNECTING)) {
    return nativeWs;
  }

  // Fallback para Supabase Cloud (si se usara proyecto en supabase.co)
  if (isSupabaseCloud && supabase) {
    if (supabaseChannel && isSubscribed) return supabaseChannel;
    notifyStatus('CONNECTING');
    supabaseChannel = supabase.channel('wms-realtime-layout', {
      config: { broadcast: { self: false } }
    });

    supabaseChannel.on('broadcast', { event: 'inventory_delta' }, ({ payload }: any) => {
      handleIncomingPayload('broadcast', { event: 'inventory_delta', payload });
    });
    supabaseChannel.on('broadcast', { event: 'cell_mutation' }, ({ payload }: any) => {
      handleIncomingPayload('broadcast', { event: 'cell_mutation', payload });
    });
    supabaseChannel.on('broadcast', { event: 'rack_mutation' }, ({ payload }: any) => {
      handleIncomingPayload('broadcast', { event: 'rack_mutation', payload });
    });
    supabaseChannel.on('broadcast', { event: 'cloud_sync_notify' }, ({ payload }: any) => {
      handleIncomingPayload('broadcast', { event: 'cloud_sync_notify', payload });
    });
    supabaseChannel.on('broadcast', { event: 'layout_updated' }, ({ payload }: any) => {
      handleIncomingPayload('broadcast', { event: 'layout_updated', payload });
    });

    supabaseChannel.subscribe((status: string) => {
      if (status === 'SUBSCRIBED') {
        isSubscribed = true;
        notifyStatus('CONNECTED');
      } else {
        isSubscribed = false;
        notifyStatus('DISCONNECTED');
      }
    });

    return supabaseChannel;
  }

  // Conexión Nativa Directa de Ultra-Baja Latencia (< 50ms) a Nginx / wms-realtime
  if (nativeWs) {
    try {
      nativeWs.onopen = null;
      nativeWs.onclose = null;
      nativeWs.onerror = null;
      nativeWs.onmessage = null;
      nativeWs.close();
    } catch { /* ignore */ }
    nativeWs = null;
  }

  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }

  const wsUrl = getWebSocketUrl();
  console.log('⚡ [Realtime] Conectando WebSocket nativo:', wsUrl.replace(/apikey=([^&]+)/, 'apikey=***'));
  isConnecting = true;
  notifyStatus('CONNECTING');

  try {
    const ws = new WebSocket(wsUrl);
    nativeWs = ws;

    ws.onopen = () => {
      if (ws !== nativeWs) return;
      isConnecting = false;
      console.log('⚡ [Realtime] Handshake WebSocket HTTP 101 exitoso. Enviando suscripción phx_join...');

      // Suscribirse al tópico 'realtime:wms-realtime-layout' bajo protocolo Phoenix
      const joinRef = String(++messageRef);
      const joinMsg = {
        topic: 'realtime:wms-realtime-layout',
        event: 'phx_join',
        payload: {
          config: {
            broadcast: { self: false },
            postgres_changes: [
              { event: '*', schema: 'public', table: 'cell_inventory' },
              { event: '*', schema: 'public', table: 'layout_state', filter: 'id=eq.default-layout' }
            ]
          }
        },
        ref: joinRef,
        join_ref: joinRef
      };
      ws.send(JSON.stringify(joinMsg));

      // Activar heartbeat cada 20 segundos para mantener el canal abierto a través de proxies y NAT
      heartbeatTimer = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          const hbRef = String(++messageRef);
          lastHeartbeatSentAt = Date.now();
          ws.send(JSON.stringify({
            topic: 'phoenix',
            event: 'heartbeat',
            payload: {},
            ref: hbRef
          }));
        }
      }, 20000);
    };

    ws.onmessage = (event) => {
      if (ws !== nativeWs) return;
      lastMessageAt = new Date().toISOString();
      messagesReceivedCount++;
      try {
        const msg = JSON.parse(event.data);

        // Respuesta a Heartbeat
        if (msg.topic === 'phoenix' && msg.event === 'phx_reply') {
          if (lastHeartbeatSentAt > 0) {
            connectionLatencyMs = Date.now() - lastHeartbeatSentAt;
          }
          lastHeartbeatAt = new Date().toISOString();
          return;
        }

        // Confirmación de Join / Subscribed -> Transición a CONNECTED (foquito verde)
        if (msg.event === 'phx_reply' && msg.payload?.status === 'ok') {
          if (!isSubscribed) {
            isSubscribed = true;
            lastConnectedAt = new Date().toISOString();
            console.log('✅ [Realtime] Suscripción confirmada por servidor. Estado: CONECTADO');
            notifyStatus('CONNECTED');
          }
          return;
        }

        // Broadcast de datos entre dispositivos
        if (msg.event === 'broadcast' && msg.payload) {
          handleIncomingPayload('broadcast', msg.payload);
          return;
        }

        // Mutaciones de PostgreSQL CDC
        if (msg.event === 'postgres_changes' && msg.payload) {
          handleIncomingPayload('postgres_changes', msg.payload);
          return;
        }

        // Formato directo no-Phoenix
        if (msg.type === 'subscribed') {
          isSubscribed = true;
          notifyStatus('CONNECTED');
          return;
        }
        if (msg.type === 'broadcast') {
          handleIncomingPayload('broadcast', msg);
          return;
        }
      } catch (err) {
        console.warn('⚠️ [Realtime] Error interpretando mensaje entrante:', err);
      }
    };

    ws.onclose = (ev) => {
      if (ws !== nativeWs) return;
      isSubscribed = false;
      isConnecting = false;
      if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
      console.log(`⚡ [Realtime] WebSocket desconectado (Código: ${ev.code}). Reintentando reconexión en 2s...`);
      notifyStatus('DISCONNECTED');
      scheduleReconnect();
    };

    ws.onerror = (err) => {
      if (ws !== nativeWs) return;
      console.warn('⚠️ [Realtime] Error en socket WebSocket:', err);
      isSubscribed = false;
      isConnecting = false;
      notifyStatus('DISCONNECTED');
    };
  } catch (err) {
    console.warn('⚠️ [Realtime] Error inicializando WebSocket:', err);
    isSubscribed = false;
    isConnecting = false;
    notifyStatus('DISCONNECTED');
    scheduleReconnect();
  }

  return nativeWs;
};

// Planificador de reconexión automática resiliente
const scheduleReconnect = () => {
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    if (!isSubscribed) {
      console.log('⚡ [Realtime] Ejecutando auto-reconexión WebSocket...');
      initRealtimeSync();
    }
  }, 2000);
};

// Re-sincronizar inmediatamente al volver a estar en línea o enfocar pestaña
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    console.log('⚡ [Realtime] Conectividad de red restablecida. Reconectando WebSocket...');
    if (!isSubscribed) initRealtimeSync();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && !isSubscribed) {
      initRealtimeSync();
    }
  });
}

// ==============================================================================
// FUNCIONES DE EMISIÓN BROADCAST (< 50ms LATENCIA ENTRE TERMINALES)
// ==============================================================================

const sendBroadcastMessage = (event: string, payloadData: any) => {
  const socket = nativeWs;
  if (socket && socket.readyState === WebSocket.OPEN) {
    const ref = String(++messageRef);
    const msg = {
      topic: 'realtime:wms-realtime-layout',
      event: 'broadcast',
      payload: {
        event,
        payload: payloadData
      },
      ref
    };
    try {
      socket.send(JSON.stringify(msg));
      messagesSentCount++;
      return true;
    } catch (e) {
      console.warn('⚠️ [Realtime] Error enviando broadcast:', e);
    }
  }

  // Fallback si estuviera en Supabase Cloud
  if (supabaseChannel && isSubscribed) {
    supabaseChannel.send({
      type: 'broadcast',
      event,
      payload: payloadData
    }).catch((e: any) => console.warn('⚠️ [Realtime Supabase] Error broadcast:', e));
    return true;
  }

  return false;
};

// Transmite delta de stock de una celda (< 150 bytes)
export const broadcastInventoryDelta = (cellId: string, articleId: string, quantity: number, delta?: number, boxName?: string, boxId?: string) => {
  sendBroadcastMessage('inventory_delta', {
    senderId: CLIENT_ID,
    timestamp: Date.now(),
    cellId,
    articleId,
    quantity,
    delta,
    boxName,
    boxId
  });
};

// Transmite edición de celda (< 350 bytes) con estructura, divisiones e inventario
export const broadcastCellMutation = (
  rackId: string,
  row: number,
  col: number,
  items: any[],
  articleId: string | null,
  quantity: number,
  subdivisions?: number,
  splitType?: string,
  disabled?: boolean,
  colSpan?: number,
  rowSpan?: number,
  layoutTree?: any
) => {
  sendBroadcastMessage('cell_mutation', {
    senderId: CLIENT_ID,
    timestamp: Date.now(),
    rackId,
    row,
    col,
    items,
    articleId,
    quantity,
    subdivisions: subdivisions !== undefined ? subdivisions : 1,
    splitType: splitType || 'none',
    disabled: disabled || false,
    colSpan: colSpan || 1,
    rowSpan: rowSpan || 1,
    layoutTree
  });
};

// Transmite mutación geométrica de rack (< 400 bytes)
export const broadcastRackMutation = (data: {
  type: 'MOVE' | 'PROPERTIES' | 'ADD' | 'DELETE';
  rackId?: string;
  [key: string]: any;
}) => {
  sendBroadcastMessage('rack_mutation', {
    senderId: CLIENT_ID,
    timestamp: Date.now(),
    ...data
  });
};

// Notifica a los demás terminales que hay un nuevo snapshot guardado en PostgreSQL (< 100 bytes)
export const broadcastCloudSyncNotify = () => {
  sendBroadcastMessage('cloud_sync_notify', {
    senderId: CLIENT_ID,
    timestamp: Date.now()
  });
};

// Transmite actualización de layout completo o notifica sync ligero
export const broadcastLayoutUpdate = (branches: any[], articles: any[]) => {
  try {
    const payload = {
      senderId: CLIENT_ID,
      timestamp: Date.now(),
      branches,
      articles
    };
    const jsonStr = JSON.stringify(payload);
    if (jsonStr.length < 200000) {
      sendBroadcastMessage('layout_updated', payload);
    } else {
      console.log(`⚡ [Realtime] Layout grande (${Math.round(jsonStr.length / 1024)} KB). Notificando sync ligero a terminales.`);
      broadcastCloudSyncNotify();
    }
  } catch (err) {
    console.warn('⚠️ [Realtime] Error serializando layout completo:', err);
    broadcastCloudSyncNotify();
  }
};

// Notifica en vivo cuando se guarda una foto o ficha técnica (< 120 bytes)
export const broadcastMetadataUpdate = (articleId: string, updatedAt?: string) => {
  sendBroadcastMessage('metadata_updated', {
    senderId: CLIENT_ID,
    timestamp: Date.now(),
    articleId: articleId.trim().toUpperCase(),
    updatedAt: updatedAt || new Date().toISOString()
  });
};
