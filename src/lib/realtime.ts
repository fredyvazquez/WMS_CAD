import { supabase } from './supabase';
import { useStore } from '../store/useStore';

export const CLIENT_ID = 'client_' + Math.random().toString(36).substring(2, 9) + '_' + Date.now();

let realtimeChannel: any = null;
let isSubscribed = false;
let reconnectTimer: any = null;

export type RealtimeConnectionState = 'CONNECTING' | 'CONNECTED' | 'DISCONNECTED';
type StatusListener = (state: RealtimeConnectionState) => void;
const statusListeners = new Set<StatusListener>();

export const getRealtimeStatus = (): RealtimeConnectionState => {
  return isSubscribed ? 'CONNECTED' : (realtimeChannel ? 'CONNECTING' : 'DISCONNECTED');
};

export const subscribeRealtimeStatus = (listener: StatusListener) => {
  statusListeners.add(listener);
  listener(getRealtimeStatus());
  return () => {
    statusListeners.delete(listener);
  };
};

const notifyStatus = (state: RealtimeConnectionState) => {
  statusListeners.forEach(fn => {
    try { fn(state); } catch (e) { console.warn('Error en status listener:', e); }
  });
};

export const initRealtimeSync = () => {
  if (!supabase) {
    console.warn('⚡ [Realtime] Supabase no está configurado, omitiendo WebSocket.');
    return null;
  }

  if (realtimeChannel && isSubscribed) {
    return realtimeChannel;
  }

  if (realtimeChannel && !isSubscribed) {
    try {
      supabase.removeChannel(realtimeChannel);
    } catch { /* ignore */ }
    realtimeChannel = null;
  }

  console.log('⚡ [Realtime] Conectando a canal WebSocket de WMS Edison...');
  notifyStatus('CONNECTING');

  realtimeChannel = supabase.channel('wms-realtime-layout', {
    config: {
      broadcast: { self: false }
    }
  });

  // 1. Delta transaccional de celda instantáneo (< 50ms)
  realtimeChannel.on('broadcast', { event: 'inventory_delta' }, ({ payload }: any) => {
    if (!payload || payload.senderId === CLIENT_ID) return;
    console.log('⚡ [WebSocket] Recibido delta de inventario en tiempo real:', payload.cellId, payload.articleId, payload.quantity);
    const store = useStore.getState();
    store.applyCellInventoryDelta(payload.cellId, payload.articleId, Number(payload.quantity) || 0);
  });

  // 2. Mutación de celda completa (items / subdivisiones / notas)
  realtimeChannel.on('broadcast', { event: 'cell_mutation' }, ({ payload }: any) => {
    if (!payload || payload.senderId === CLIENT_ID) return;
    console.log('⚡ [WebSocket] Recibida mutación de celda en tiempo real:', payload.rackId, payload.row, payload.col);
    const store = useStore.getState();
    store.applyCellMutation(
      payload.rackId,
      payload.row,
      payload.col,
      payload.items || [],
      payload.articleId || null,
      Number(payload.quantity) || 0
    );
  });

  // 3. Mutación de Rack (posición, notas, dimensiones, agregado, borrado)
  realtimeChannel.on('broadcast', { event: 'rack_mutation' }, ({ payload }: any) => {
    if (!payload || payload.senderId === CLIENT_ID) return;
    console.log('⚡ [WebSocket] Recibida mutación de rack en tiempo real:', payload.type, payload.rackId);
    const store = useStore.getState();
    store.applyRackMutation(payload);
  });

  // 4. Notificación de sincronización en la nube (alguien guardó un snapshot)
  realtimeChannel.on('broadcast', { event: 'cloud_sync_notify' }, ({ payload }: any) => {
    if (!payload || payload.senderId === CLIENT_ID) return;
    console.log('⚡ [WebSocket] Notificación de respaldo en nube de otro usuario:', payload.senderId);
    const store = useStore.getState();
    if (!store.hasPendingLocalChanges && store.syncStatus !== 'saving') {
      store.loadFromCloud();
    }
  });

  // 5. Escuchar transmisiones directas completas (legacy o layouts pequeños)
  realtimeChannel.on('broadcast', { event: 'layout_updated' }, ({ payload }: any) => {
    if (!payload || payload.senderId === CLIENT_ID) return;
    console.log('⚡ [WebSocket] Recibida actualización instantánea de layout completo:', payload.senderId);
    const store = useStore.getState();
    store.applyRemoteUpdate(payload.branches, payload.articles);
  });

  // 6. Escuchar cambios de Postgres en la tabla layout_state (Respaldo CDC)
  realtimeChannel.on(
    'postgres_changes',
    {
      event: '*',
      schema: 'public',
      table: 'layout_state',
      filter: 'id=eq.default-layout'
    },
    (payload: any) => {
      console.log('⚡ [WebSocket Postgres] Cambio geométrico en base de datos:', payload.eventType);
      const store = useStore.getState();
      if (!store.hasPendingLocalChanges && store.syncStatus !== 'saving') {
        store.loadFromCloud();
      }
    }
  );

  // 7. Escuchar mutaciones atómicas en cell_inventory en tiempo real (Kardex / Piso de almacén CDC)
  realtimeChannel.on(
    'postgres_changes',
    {
      event: '*',
      schema: 'public',
      table: 'cell_inventory'
    },
    (payload: any) => {
      console.log('⚡ [WebSocket Postgres] Mutación transaccional en cell_inventory:', payload.eventType, payload.new || payload.old);
      const store = useStore.getState();
      if (payload.eventType === 'DELETE' && payload.old) {
        store.applyCellInventoryDelta(payload.old.cell_id, payload.old.article_id, 0);
      } else if (payload.new) {
        store.applyCellInventoryDelta(
          payload.new.cell_id, 
          payload.new.article_id, 
          Number(payload.new.quantity) || 0
        );
      }
    }
  );

  realtimeChannel.subscribe((status: string, err?: any) => {
    if (status === 'SUBSCRIBED') {
      isSubscribed = true;
      if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
      console.log('⚡ [WebSocket] Conexión Realtime activa y lista.');
      notifyStatus('CONNECTED');
    } else {
      isSubscribed = false;
      console.log('⚡ [WebSocket] Estado de conexión:', status, err || '');
      notifyStatus('DISCONNECTED');

      // Si se desconecta o falla el canal, reintentar reconectar en 1 segundo para sincronización inmediata
      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        if (!reconnectTimer) {
          reconnectTimer = setTimeout(() => {
            reconnectTimer = null;
            if (!isSubscribed) {
              console.log('⚡ [WebSocket] Reintentando reconexión inmediata a canal Realtime...');
              initRealtimeSync();
            }
          }, 1000);
        }
      }
    }
  });

  return realtimeChannel;
};

// Transmite delta de stock de una sola celda (< 150 bytes)
export const broadcastInventoryDelta = (cellId: string, articleId: string, quantity: number, delta?: number) => {
  if (!supabase) return;
  const channel = initRealtimeSync();
  if (channel && isSubscribed) {
    channel.send({
      type: 'broadcast',
      event: 'inventory_delta',
      payload: {
        senderId: CLIENT_ID,
        timestamp: Date.now(),
        cellId,
        articleId,
        quantity,
        delta
      }
    }).catch((err: any) => {
      console.warn('⚡ [WebSocket] Error al transmitir inventory_delta:', err);
    });
  }
};

// Transmite edición de celda (< 300 bytes)
export const broadcastCellMutation = (
  rackId: string,
  row: number,
  col: number,
  items: any[],
  articleId: string | null,
  quantity: number
) => {
  if (!supabase) return;
  const channel = initRealtimeSync();
  if (channel && isSubscribed) {
    channel.send({
      type: 'broadcast',
      event: 'cell_mutation',
      payload: {
        senderId: CLIENT_ID,
        timestamp: Date.now(),
        rackId,
        row,
        col,
        items,
        articleId,
        quantity
      }
    }).catch((err: any) => {
      console.warn('⚡ [WebSocket] Error al transmitir cell_mutation:', err);
    });
  }
};

// Transmite mutación de rack (< 400 bytes)
export const broadcastRackMutation = (data: {
  type: 'MOVE' | 'PROPERTIES' | 'ADD' | 'DELETE';
  rackId?: string;
  [key: string]: any;
}) => {
  if (!supabase) return;
  const channel = initRealtimeSync();
  if (channel && isSubscribed) {
    channel.send({
      type: 'broadcast',
      event: 'rack_mutation',
      payload: {
        senderId: CLIENT_ID,
        timestamp: Date.now(),
        ...data
      }
    }).catch((err: any) => {
      console.warn('⚡ [WebSocket] Error al transmitir rack_mutation:', err);
    });
  }
};

// Notifica a los demás clientes que hay un nuevo snapshot guardado en PostgreSQL (< 100 bytes)
export const broadcastCloudSyncNotify = () => {
  if (!supabase) return;
  const channel = initRealtimeSync();
  if (channel && isSubscribed) {
    channel.send({
      type: 'broadcast',
      event: 'cloud_sync_notify',
      payload: {
        senderId: CLIENT_ID,
        timestamp: Date.now()
      }
    }).catch((err: any) => {
      console.warn('⚡ [WebSocket] Error al transmitir cloud_sync_notify:', err);
    });
  }
};

// Layout completo (con límite de seguridad de 220KB)
export const broadcastLayoutUpdate = (branches: any[], articles: any[]) => {
  if (!supabase) return;
  const channel = initRealtimeSync();
  if (!channel) return;

  try {
    const payload = {
      senderId: CLIENT_ID,
      timestamp: Date.now(),
      branches,
      articles
    };
    const jsonStr = JSON.stringify(payload);
    if (jsonStr.length < 220000) {
      channel.send({
        type: 'broadcast',
        event: 'layout_updated',
        payload
      }).catch((err: any) => {
        console.warn('⚡ [WebSocket] Error al transmitir layout_updated:', err);
      });
    } else {
      console.log(`⚡ [WebSocket] Payload completo grande (${Math.round(jsonStr.length / 1024)} KB). Notificando sync ligero a pares.`);
      broadcastCloudSyncNotify();
    }
  } catch (err) {
    console.warn('⚡ [WebSocket] Error al serializar broadcastLayoutUpdate:', err);
  }
};
