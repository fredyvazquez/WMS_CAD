import React, { useState, useEffect, useCallback } from 'react';
import { 
  Smartphone, CheckCircle2, AlertCircle, RefreshCw, 
  Send, Save, LogOut, QrCode, Clock, Bell, Info, ShieldAlert
} from 'lucide-react';

interface WhatsAppStatus {
  success: boolean;
  whatsAppConnected: boolean;
  postgresConnected: boolean;
  hasActiveQR: boolean;
  qrDataUrl: string | null;
  adminPhone: string;
  cooldownMinutes: number;
  totalAlertsSent: number;
  targetRecipientsCount: number;
  lastDisconnectReason: string | null;
  sessionUser?: any;
}

export const WhatsAppSettingsPanel: React.FC = () => {
  const [status, setStatus] = useState<WhatsAppStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [phoneInput, setPhoneInput] = useState('');
  const [cooldownInput, setCooldownInput] = useState(5);
  const [savingSettings, setSavingSettings] = useState(false);
  const [sendingTest, setSendingTest] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [serviceError, setServiceError] = useState<string | null>(null);

  // Consultar estado actual del servicio Notifier
  const fetchStatus = useCallback(async (isManualRefresh = false) => {
    if (isManualRefresh) setRefreshing(true);
    try {
      const res = await fetch('/whatsapp-notifier/api/status');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data: WhatsAppStatus = await res.json();
      setStatus(data);
      setServiceError(null);
      if (data.adminPhone && !phoneInput) {
        setPhoneInput(data.adminPhone);
      }
      if (data.cooldownMinutes && !cooldownInput) {
        setCooldownInput(data.cooldownMinutes);
      }
    } catch (err: any) {
      console.warn('Fallo consultando /whatsapp-notifier/api/status:', err.message);
      setServiceError(err.message || 'Error de conexión con el servicio de WhatsApp');
    } finally {
      setLoading(false);
      if (isManualRefresh) setRefreshing(false);
    }
  }, [phoneInput, cooldownInput]);

  useEffect(() => {
    fetchStatus();
    // Sondeo periódico cada 6 segundos para refrescar el QR o detectar la vinculación
    const interval = setInterval(() => {
      fetchStatus();
    }, 6000);
    return () => clearInterval(interval);
  }, [fetchStatus]);

  // Guardar configuración de teléfono y cooldown
  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    setFeedback(null);

    try {
      const res = await fetch('/whatsapp-notifier/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          adminPhone: phoneInput,
          cooldownMinutes: Number(cooldownInput) || 5,
        }),
      });

      const data = await res.json();
      if (data.success) {
        setFeedback({
          type: 'success',
          text: `✔ Configuración guardada. Destinatarios activos: ${data.recipientsCount}`,
        });
        fetchStatus(true);
      } else {
        throw new Error(data.error || 'Error al guardar');
      }
    } catch (err: any) {
      setFeedback({ type: 'error', text: `Error al guardar: ${err.message}` });
    } finally {
      setSavingSettings(false);
    }
  };

  // Enviar mensaje de prueba a WhatsApp
  const handleSendTest = async () => {
    setSendingTest(true);
    setFeedback(null);

    try {
      const res = await fetch('/whatsapp-notifier/api/send-test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });

      const data = await res.json();
      if (data.success) {
        setFeedback({
          type: 'success',
          text: '✔ ¡Mensaje de prueba enviado con éxito a tu WhatsApp! Revisa tu teléfono.',
        });
        fetchStatus(true);
      } else {
        throw new Error(data.error || 'Error al enviar');
      }
    } catch (err: any) {
      setFeedback({ type: 'error', text: `No se pudo enviar la prueba: ${err.message}` });
    } finally {
      setSendingTest(false);
    }
  };

  // Desconectar sesión y forzar regeneración de código QR
  const handleDisconnect = async () => {
    if (!window.confirm('¿Seguro que deseas desvincular el WhatsApp actual? Deberás escanear el QR nuevamente.')) {
      return;
    }

    setDisconnecting(true);
    setFeedback(null);

    try {
      const res = await fetch('/whatsapp-notifier/api/disconnect', {
        method: 'POST',
      });
      const data = await res.json();
      if (data.success) {
        setFeedback({
          type: 'info',
          text: 'Sesión desvinculada. Generando nuevo código QR...',
        });
        fetchStatus(true);
      }
    } catch (err: any) {
      setFeedback({ type: 'error', text: `Error al desvincular: ${err.message}` });
    } finally {
      setDisconnecting(false);
    }
  };

  if (loading && !status) {
    return (
      <div className="p-8 text-center text-slate-500 flex flex-col items-center justify-center gap-3">
        <RefreshCw className="animate-spin text-blue-600" size={28} />
        <p className="text-sm">Conectando con el servicio de WhatsApp Notifier...</p>
      </div>
    );
  }

  const isConnected = status?.whatsAppConnected;

  return (
    <div className="space-y-6 max-w-4xl mx-auto">
      {/* Banner de Feedback */}
      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs flex items-center justify-between ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : feedback.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-800'
              : 'bg-blue-50 border-blue-200 text-blue-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {feedback.type === 'success' ? (
              <CheckCircle2 size={16} className="text-emerald-600 flex-shrink-0" />
            ) : feedback.type === 'error' ? (
              <AlertCircle size={16} className="text-rose-600 flex-shrink-0" />
            ) : (
              <Info size={16} className="text-blue-600 flex-shrink-0" />
            )}
            <span className="font-medium">{feedback.text}</span>
          </div>
          <button
            onClick={() => setFeedback(null)}
            className="text-slate-400 hover:text-slate-600 font-bold ml-2 text-sm"
          >
            ×
          </button>
        </div>
      )}

      {/* Grid de 2 Columnas: Vinculación QR / Estado y Configuración de Teléfono */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        
        {/* COLUMNA 1: VINCULACIÓN Y ESTADO DE WHATSAPP */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 mb-4">
              <div className="flex items-center gap-2">
                <div className={`p-2 rounded-xl ${isConnected ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'}`}>
                  <Smartphone size={20} />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-800">Vinculación de WhatsApp</h3>
                  <p className="text-[11px] text-slate-500">Sesión Multi-Device con Baileys</p>
                </div>
              </div>

              <button
                onClick={() => fetchStatus(true)}
                disabled={refreshing}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors"
                title="Actualizar estado"
              >
                <RefreshCw size={15} className={refreshing ? 'animate-spin' : ''} />
              </button>
            </div>

            {/* CASO A: ESTÁ CONECTADO */}
            {isConnected ? (
              <div className="space-y-4 py-2">
                <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 text-center">
                  <div className="w-12 h-12 mx-auto rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center mb-2 shadow-xs">
                    <CheckCircle2 size={26} />
                  </div>
                  <h4 className="text-sm font-bold text-emerald-800">WhatsApp Conectado y Operativo</h4>
                  <p className="text-xs text-emerald-700 mt-1">
                    Tu sistema está listo para enviar alertas críticas en tiempo real.
                  </p>
                </div>

                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2 text-xs">
                  <div className="flex justify-between items-center text-slate-600">
                    <span>Alertas enviadas en esta sesión:</span>
                    <span className="font-bold text-slate-900 bg-white px-2 py-0.5 rounded border border-slate-200">
                      {status?.totalAlertsSent || 0}
                    </span>
                  </div>
                  <div className="flex justify-between items-center text-slate-600">
                    <span>Conexión con PostgreSQL:</span>
                    <span className="font-semibold text-emerald-600 flex items-center gap-1">
                      <span className="w-2 h-2 rounded-full bg-emerald-500 inline-block" /> Activa (LISTEN)
                    </span>
                  </div>
                  {status?.sessionUser?.id && (
                    <div className="flex justify-between items-center text-slate-600">
                      <span>ID Sesión WhatsApp:</span>
                      <span className="font-mono text-[10px] text-slate-700">
                        {status.sessionUser.id.split(':')[0]}
                      </span>
                    </div>
                  )}
                </div>

                <div className="pt-2 flex flex-col gap-2">
                  <button
                    onClick={handleSendTest}
                    disabled={sendingTest}
                    className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center justify-center gap-2 transition-all shadow-xs disabled:opacity-50"
                  >
                    <Send size={14} className={sendingTest ? 'animate-bounce' : ''} />
                    {sendingTest ? 'Enviando prueba a tu WhatsApp...' : 'Enviar Alerta de Prueba'}
                  </button>

                  <button
                    onClick={handleDisconnect}
                    disabled={disconnecting}
                    className="w-full py-2 px-4 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-semibold text-xs flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
                  >
                    <LogOut size={13} />
                    {disconnecting ? 'Desvinculando...' : 'Desvincular / Cambiar de Celular'}
                  </button>
                </div>
              </div>
            ) : (
              /* CASO B: NO CONECTADO — MOSTRAR CÓDIGO QR EN LA PANTALLA */
              <div className="space-y-4 text-center py-2">
                <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs text-amber-800 text-left flex items-start gap-2">
                  <QrCode size={16} className="text-amber-600 flex-shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold">Escanear para vincular:</p>
                    <ol className="list-decimal list-inside text-[11px] mt-1 space-y-0.5 text-amber-900">
                      <li>Abre <strong>WhatsApp</strong> en tu teléfono.</li>
                      <li>Toca <strong>Ajustes &gt; Dispositivos vinculados</strong>.</li>
                      <li>Toca <strong>Vincular un dispositivo</strong> y apunta la cámara a este QR:</li>
                    </ol>
                  </div>
                </div>

                {/* Contenedor del Código QR */}
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-2xl inline-block shadow-inner">
                  {status?.qrDataUrl ? (
                    <img
                      src={status.qrDataUrl}
                      alt="Código QR de WhatsApp"
                      className="w-64 h-64 mx-auto rounded-xl shadow-xs border border-white"
                    />
                  ) : serviceError ? (
                    <div className="w-64 h-64 flex flex-col items-center justify-center p-4 text-center text-rose-500 bg-rose-50/50 rounded-xl border border-rose-200">
                      <AlertCircle size={28} className="mb-2 text-rose-600" />
                      <p className="text-xs font-bold text-rose-800">Servicio No Disponible</p>
                      <p className="text-[11px] text-rose-600 mt-1">{serviceError}</p>
                      <button
                        type="button"
                        onClick={() => fetchStatus(true)}
                        className="mt-3 px-3 py-1 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-xs font-bold cursor-pointer"
                      >
                        Reintentar
                      </button>
                    </div>
                  ) : (
                    <div className="w-64 h-64 flex flex-col items-center justify-center gap-2 text-slate-400 bg-white rounded-xl border border-slate-200">
                      <RefreshCw className="animate-spin text-blue-500" size={24} />
                      <p className="text-xs">Generando código QR...</p>
                    </div>
                  )}
                </div>

                <p className="text-[11px] text-slate-400">
                  El código se actualiza automáticamente. Escanéalo en menos de 30 segundos.
                </p>
              </div>
            )}
          </div>
        </div>

        {/* COLUMNA 2: CONFIGURACIÓN DE DESTINATARIOS Y TIEMPOS */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs flex flex-col justify-between">
          <form onSubmit={handleSaveSettings} className="space-y-4">
            <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
              <div className="p-2 rounded-xl bg-blue-100 text-blue-700">
                <Bell size={20} />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-800">Destinatarios y Parámetros</h3>
                <p className="text-[11px] text-slate-500">¿A quién se envían los avisos?</p>
              </div>
            </div>

            {/* Número Telefónico */}
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Número de Celular para Alertas (WhatsApp)
              </label>
              <input
                type="text"
                value={phoneInput}
                onChange={(e) => setPhoneInput(e.target.value)}
                placeholder="Ej. 5214611234567 o varios separados por coma"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600 transition-all font-mono"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                Para México incluye el prefijo <span className="font-semibold text-slate-700">521</span> seguido de tus 10 dígitos (ej: <code className="bg-slate-100 px-1 py-0.5 rounded text-[10px]">5214611234567</code>). Si es un grupo, usa el ID <code className="bg-slate-100 px-1 py-0.5 rounded text-[10px]">XXXXX@g.us</code>.
              </p>
            </div>

            {/* Cooldown Anti-Spam */}
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1 flex items-center gap-1.5">
                <Clock size={13} className="text-slate-400" />
                Tiempo de espera Anti-Spam (Minutos)
              </label>
              <div className="flex items-center gap-3">
                <input
                  type="number"
                  min="1"
                  max="60"
                  value={cooldownInput}
                  onChange={(e) => setCooldownInput(parseInt(e.target.value, 10) || 1)}
                  className="w-24 px-3 py-2 rounded-xl border border-slate-300 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600 transition-all font-bold"
                />
                <span className="text-xs text-slate-500">minutos entre alertas del mismo error</span>
              </div>
              <p className="text-[11px] text-slate-500 mt-1">
                Evita que un bucle o error repetido sature tu WhatsApp o bloquee el número.
              </p>
            </div>

            {/* Botón Guardar Configuración */}
            <div className="pt-2">
              <button
                type="submit"
                disabled={savingSettings}
                className="w-full py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs flex items-center justify-center gap-2 transition-all shadow-xs disabled:opacity-50"
              >
                <Save size={14} />
                {savingSettings ? 'Guardando en base de datos...' : 'Guardar Configuración'}
              </button>
            </div>
          </form>

          {/* Tarjeta Informativa de Eventos Notificados */}
          <div className="mt-4 p-3.5 bg-slate-50 rounded-xl border border-slate-200 text-xs text-slate-600 space-y-1.5">
            <div className="flex items-center gap-1.5 font-bold text-slate-800 text-[11px]">
              <ShieldAlert size={14} className="text-blue-600" />
              ¿Qué eventos se notifican automáticamente?
            </div>
            <ul className="text-[11px] text-slate-500 list-disc list-inside space-y-0.5">
              <li>Crashes de React (pantallas en blanco capturadas por ErrorBoundary).</li>
              <li>Fallas de red o conflictos de guardado en la nube (3-way merge).</li>
              <li>Rechazos de inventario en pistolas industriales (saldo insuficiente).</li>
              <li>Errores fatales de rendering o geometría en el lienzo Konva 2D.</li>
            </ul>
          </div>
        </div>

      </div>
    </div>
  );
};
