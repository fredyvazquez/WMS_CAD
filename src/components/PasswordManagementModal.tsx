import { useState, useEffect } from 'react';
import { 
  X, KeyRound, CheckCircle, Copy, Check, Clock, 
  Send, RefreshCw, Lock, AlertCircle, Eye, EyeOff 
} from 'lucide-react';
import { 
  getPendingPasswordRequests, 
  adminSetTemporaryPassword, 
  adminApprovePasswordRequest,
  adminRejectPasswordRequest,
  changeMyPassword, 
  requestPasswordReset,
  type PasswordRequestItem 
} from '../lib/supabase';
import { useModalClose } from '../hooks/useModalClose';

// ============================================================================
// MODAL: SOLICITAR CONTRASEÑA (PÚBLICO EN PANTALLA DE LOGIN)
// ============================================================================
export interface RequestPasswordModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialIdentifier?: string;
}

export function RequestPasswordModal({
  isOpen,
  onClose,
  initialIdentifier = '',
}: RequestPasswordModalProps) {
  const { backdropProps, contentProps } = useModalClose({
    id: 'request-password-modal',
    isOpen,
    onClose,
  });

  const [identifier, setIdentifier] = useState(initialIdentifier);
  const [notes, setNotes] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setIdentifier(initialIdentifier);
      setNotes('');
      setSubmitted(false);
      setErrorMessage(null);
    }
  }, [isOpen, initialIdentifier]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!identifier.trim()) {
      setErrorMessage('Por favor ingresa tu usuario o correo.');
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);
    try {
      const res = await requestPasswordReset(identifier.trim(), notes.trim());
      if (res.success) {
        setSubmitted(true);
      } else {
        setErrorMessage(res.error || 'No se pudo procesar la solicitud.');
      }
    } catch (err: any) {
      setErrorMessage(err?.message || 'Error de conexión.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div 
      className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-fade-in"
      {...backdropProps}
    >
      <div 
        className="bg-white w-full max-w-md rounded-2xl shadow-2xl border border-slate-200 overflow-hidden"
        {...contentProps}
      >
        {/* Header */}
        <div className="p-5 border-b border-slate-100 flex items-center justify-between bg-slate-50">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center">
              <KeyRound size={20} />
            </div>
            <div>
              <h3 className="font-bold text-slate-800 text-base">Solicitar Acceso</h3>
              <p className="text-xs text-slate-500">Notifica al Administrador para restablecer tu clave</p>
            </div>
          </div>
          <button 
            onClick={onClose} 
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg transition-colors"
          >
            <X size={20} />
          </button>
        </div>

        {/* Content */}
        <div className="p-6">
          {submitted ? (
            <div className="py-2 space-y-4 text-center">
              <div className="w-14 h-14 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mx-auto shadow-sm">
                <CheckCircle size={32} />
              </div>

              <div className="space-y-1.5">
                <h4 className="font-bold text-slate-800 text-lg">¡Solicitud Enviada al Administrador!</h4>
                <p className="text-xs text-slate-600 max-w-sm mx-auto leading-relaxed">
                  Tu solicitud para el usuario <strong className="text-slate-800 font-semibold">{identifier}</strong> fue registrada y enviada directamente al Administrador por WhatsApp y a su panel de control.
                </p>
              </div>

              <div className="p-4 bg-amber-50/70 border border-amber-200 rounded-xl text-left space-y-2">
                <div className="flex items-start gap-2.5">
                  <Lock size={16} className="text-amber-700 shrink-0 mt-0.5" />
                  <p className="text-xs text-amber-900 leading-relaxed font-medium">
                    <strong>Por seguridad:</strong> La contraseña no se muestra en esta pantalla. El Administrador te entregará tu nueva clave de acceso directamente tras validar tu identidad.
                  </p>
                </div>
              </div>

              <div className="pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="w-full bg-slate-900 text-white py-2.5 rounded-xl font-bold text-sm hover:bg-slate-800 transition-colors shadow-sm"
                >
                  Entendido, Volver al Login
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {errorMessage && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-red-700 text-xs font-medium flex items-center gap-2">
                  <AlertCircle size={16} className="shrink-0" />
                  <span>{errorMessage}</span>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-600 uppercase mb-1">
                  Tu Usuario o Correo
                </label>
                <input 
                  type="text"
                  placeholder="ej. almacen.leon o tu correo"
                  value={identifier}
                  onChange={e => setIdentifier(e.target.value)}
                  className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 font-medium"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 uppercase mb-1">
                  Motivo / Sucursal (Opcional)
                </label>
                <textarea 
                  rows={2}
                  placeholder="ej. Olvido de PIN, nueva terminal en bodega León..."
                  value={notes}
                  onChange={e => setNotes(e.target.value)}
                  className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 font-medium resize-none"
                />
              </div>

              <div className="pt-2 flex gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="flex-1 py-2.5 border border-slate-200 text-slate-600 rounded-xl font-bold text-sm hover:bg-slate-50 transition-colors"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="flex-1 bg-amber-600 hover:bg-amber-700 text-white py-2.5 rounded-xl font-bold text-sm transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  {isSubmitting ? (
                    <span>Enviando...</span>
                  ) : (
                    <>
                      <Send size={16} />
                      <span>Enviar Solicitud</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// VISTA: PANEL DE ADMINISTRACIÓN DE SOLICITUDES (EMBEBIBLE EN ENGRANE O MODAL)
// ============================================================================
export interface AdminPasswordRequestsViewProps {
  onRequestsUpdated?: () => void;
}

export function AdminPasswordRequestsView({ onRequestsUpdated }: AdminPasswordRequestsViewProps) {
  const [requests, setRequests] = useState<PasswordRequestItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [selectedReq, setSelectedReq] = useState<PasswordRequestItem | null>(null);
  const [tempPasswordInput, setTempPasswordInput] = useState('');
  const [isAssigning, setIsAssigning] = useState(false);
  const [lastAssignedResult, setLastAssignedResult] = useState<{ user: string; tempPass: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'PENDING' | 'APPROVED'>('PENDING');

  const loadRequests = async () => {
    setIsLoading(true);
    try {
      const data = await getPendingPasswordRequests();
      setRequests(data);
      if (onRequestsUpdated) onRequestsUpdated();
    } catch (err) {
      console.error('Error cargando solicitudes:', err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadRequests();
    setLastAssignedResult(null);
    setSelectedReq(null);
  }, []);

  const generateRandomPin = () => {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = 'Wms-';
    for (let i = 0; i < 4; i++) {
      code += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return code;
  };

  const handleStartAssign = (req: PasswordRequestItem) => {
    setSelectedReq(req);
    setTempPasswordInput(generateRandomPin());
    setLastAssignedResult(null);
  };

  const handleConfirmAssign = async () => {
    if (!selectedReq || !tempPasswordInput.trim()) return;
    setIsAssigning(true);
    try {
      const res = await adminSetTemporaryPassword(selectedReq.id, tempPasswordInput.trim());
      if (res.success) {
        setLastAssignedResult({
          user: res.user_email || selectedReq.identifier,
          tempPass: tempPasswordInput.trim()
        });
        setSelectedReq(null);
        await loadRequests();
      } else {
        alert('Error asignando contraseña: ' + (res.error || 'Desconocido'));
      }
    } catch (err: any) {
      alert('Error: ' + err?.message);
    } finally {
      setIsAssigning(false);
    }
  };

  const handleCopy = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleApprove = async (reqId: string) => {
    try {
      const res = await adminApprovePasswordRequest(reqId);
      if (res.success) {
        await loadRequests();
      } else {
        alert('Error aprobando solicitud: ' + (res.error || 'Desconocido'));
      }
    } catch (err: any) {
      alert('Error: ' + err?.message);
    }
  };

  const handleReject = async (reqId: string) => {
    if (!confirm('¿Seguro que deseas rechazar esta solicitud?')) return;
    try {
      const res = await adminRejectPasswordRequest(reqId);
      if (res.success) {
        await loadRequests();
      } else {
        alert('Error rechazando solicitud: ' + (res.error || 'Desconocido'));
      }
    } catch (err: any) {
      alert('Error: ' + err?.message);
    }
  };

  const filteredRequests = requests.filter(r => {
    if (statusFilter === 'ALL') return true;
    return r.status === statusFilter;
  });

  const pendingCount = requests.filter(r => r.status === 'PENDING').length;

  return (
    <div className="space-y-4">
      {/* Tarjeta de contraseña generada recientemente */}
      {lastAssignedResult && (
        <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl space-y-2 animate-fade-in">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-emerald-800 uppercase flex items-center gap-1.5">
              <CheckCircle size={16} /> Contraseña Temporal Generada
            </span>
            <span className="text-xs text-emerald-700 font-medium">Usuario: <strong>{lastAssignedResult.user}</strong></span>
          </div>
          <div className="flex items-center gap-3 bg-white p-3 rounded-lg border border-emerald-300">
            <span className="font-mono text-lg font-black tracking-widest text-slate-800 flex-1">
              {lastAssignedResult.tempPass}
            </span>
            <button
              type="button"
              onClick={() => handleCopy(lastAssignedResult.tempPass)}
              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors"
            >
              {copied ? <Check size={14} /> : <Copy size={14} />}
              <span>{copied ? 'Copiada' : 'Copiar'}</span>
            </button>
          </div>
          <p className="text-[11px] text-emerald-700">
            Entrega esta clave al operador. Al iniciar sesión podrá cambiarla desde su menú personal.
          </p>
        </div>
      )}

      {/* Formulario de asignación si hay solicitud seleccionada */}
      {selectedReq && (
        <div className="p-4 bg-amber-50/80 border border-amber-200 rounded-xl space-y-3 animate-fade-in">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-amber-900 uppercase">
              Asignar Clave para: <strong>{selectedReq.identifier}</strong>
            </span>
            <button
              type="button"
              onClick={() => setSelectedReq(null)}
              className="text-slate-400 hover:text-slate-600 text-xs"
            >
              Cancelar
            </button>
          </div>

          <div className="flex gap-2">
            <input
              type="text"
              value={tempPasswordInput}
              onChange={e => setTempPasswordInput(e.target.value)}
              placeholder="Escribe o genera un PIN temporal"
              className="flex-1 p-2.5 bg-white border border-amber-300 rounded-lg text-sm font-mono font-bold focus:outline-none focus:ring-2 focus:ring-amber-500"
            />
            <button
              type="button"
              onClick={() => setTempPasswordInput(generateRandomPin())}
              className="px-3 py-2 bg-amber-100 hover:bg-amber-200 text-amber-800 rounded-lg text-xs font-bold transition-colors"
            >
              Regenerar
            </button>
            <button
              type="button"
              disabled={isAssigning || !tempPasswordInput.trim()}
              onClick={handleConfirmAssign}
              className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-bold transition-colors disabled:opacity-50"
            >
              {isAssigning ? 'Guardando...' : 'Confirmar'}
            </button>
          </div>
        </div>
      )}

      {/* Filtros de estado */}
      <div className="flex items-center justify-between gap-2 border-b border-slate-200 pb-2">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setStatusFilter('PENDING')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
              statusFilter === 'PENDING'
                ? 'bg-amber-100 text-amber-900 shadow-xs'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            Pendientes ({pendingCount})
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter('APPROVED')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
              statusFilter === 'APPROVED'
                ? 'bg-emerald-100 text-emerald-900 shadow-xs'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            Aprobadas
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter('ALL')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
              statusFilter === 'ALL'
                ? 'bg-slate-200 text-slate-800 shadow-xs'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            Todas ({requests.length})
          </button>
        </div>

        <button
          type="button"
          onClick={loadRequests}
          disabled={isLoading}
          className="flex items-center gap-1.5 text-xs text-slate-500 hover:text-slate-800 px-2 py-1 rounded-lg hover:bg-slate-100 transition-colors"
        >
          <RefreshCw size={14} className={isLoading ? 'animate-spin' : ''} />
          <span>Actualizar</span>
        </button>
      </div>

      {/* Lista de solicitudes */}
      {filteredRequests.length === 0 ? (
        <div className="text-center py-10 bg-slate-50 rounded-xl border border-dashed border-slate-200">
          <KeyRound size={28} className="mx-auto text-slate-300 mb-2" />
          <p className="text-sm font-semibold text-slate-600">No hay solicitudes {statusFilter === 'PENDING' ? 'pendientes' : ''}</p>
          <p className="text-xs text-slate-400 mt-0.5">
            Cuando un almacenista use "¿Olvidaste tu contraseña?" aparecerá aquí.
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {filteredRequests.map(req => {
            const isPending = req.status === 'PENDING';
            return (
              <div
                key={req.id}
                className={`p-3.5 rounded-xl border transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  isPending
                    ? 'bg-amber-50/50 border-amber-300 shadow-xs'
                    : 'bg-white border-slate-200'
                }`}
              >
                <div className="space-y-1.5 min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-sm text-slate-800 truncate">
                      {req.identifier}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase ${
                        isPending
                          ? 'bg-amber-100 text-amber-800 border border-amber-300'
                          : 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                      }`}
                    >
                      {isPending ? 'Pendiente' : 'Aprobada'}
                    </span>
                  </div>
                  {req.notes && (
                    <p className="text-xs text-slate-600 italic">
                      "{req.notes}"
                    </p>
                  )}
                  <div className="flex flex-wrap items-center gap-2.5 text-[11px] text-slate-400 font-mono">
                    <span className="flex items-center gap-1">
                      <Clock size={12} /> {new Date(req.created_at).toLocaleString()}
                    </span>
                    {req.temp_password && (
                      <div className="flex items-center gap-1.5 bg-emerald-50 border border-emerald-300 px-2 py-0.5 rounded-lg text-emerald-800 font-sans">
                        <Lock size={12} className="text-emerald-700 shrink-0" />
                        <span className="font-bold text-[10px] uppercase text-emerald-700">Clave Temporal:</span>
                        <code className="font-mono font-bold text-xs text-emerald-950 bg-white px-1.5 py-0.5 rounded border border-emerald-200 select-all">
                          {req.temp_password}
                        </code>
                        <button
                          type="button"
                          onClick={() => handleCopy(req.temp_password!)}
                          className="p-1 hover:bg-emerald-200/70 rounded text-emerald-800 transition-colors flex items-center gap-1 font-bold text-[10px]"
                          title="Copiar contraseña"
                        >
                          {copied ? <Check size={12} /> : <Copy size={12} />}
                          <span>{copied ? 'Copiada' : 'Copiar'}</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                <div className="shrink-0 flex items-center gap-2">
                  {isPending && (
                    <button
                      type="button"
                      onClick={() => handleApprove(req.id)}
                      className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold transition-colors flex items-center gap-1 shadow-xs"
                      title="Marcar como entregada / aprobada"
                    >
                      <CheckCircle size={14} />
                      <span>Aprobar</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleStartAssign(req)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors flex items-center gap-1.5 shadow-xs ${
                      isPending
                        ? 'bg-amber-600 hover:bg-amber-700 text-white'
                        : 'bg-slate-200 hover:bg-slate-300 text-slate-700'
                    }`}
                  >
                    <KeyRound size={14} />
                    <span>{isPending ? 'Cambiar Clave' : 'Reasignar'}</span>
                  </button>
                  {isPending && (
                    <button
                      type="button"
                      onClick={() => handleReject(req.id)}
                      className="p-1.5 text-slate-400 hover:text-red-600 rounded-lg transition-colors"
                      title="Rechazar solicitud"
                    >
                      <X size={16} />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ============================================================================
// MODAL: PANEL DE ADMINISTRACIÓN DE SOLICITUDES (WRAPPER MODAL COMPATIBLE)
// ============================================================================
export interface AdminPasswordRequestsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onRequestsUpdated?: () => void;
}

export function AdminPasswordRequestsModal({ isOpen, onClose, onRequestsUpdated }: AdminPasswordRequestsModalProps) {
  const { backdropProps, contentProps } = useModalClose({
    id: 'admin-password-modal',
    isOpen,
    onClose,
  });

  if (!isOpen) return null;

  return (
    <div 
      className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-fade-in"
      {...backdropProps}
    >
      <div 
        className="bg-white w-full max-w-2xl rounded-2xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[85vh]"
        {...contentProps}
      >
        {/* Header */}
        <div className="p-5 border-b border-slate-100 flex items-center justify-between bg-slate-50 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-100 text-blue-700 flex items-center justify-center relative">
              <KeyRound size={20} />
            </div>
            <div>
              <h3 className="font-bold text-slate-800 text-base">Solicitudes de Contraseña / Acceso</h3>
              <p className="text-xs text-slate-500">Asigna contraseñas temporales para que los operadores ingresen y las cambien</p>
            </div>
          </div>
          <button 
            onClick={onClose} 
            className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-200/50 rounded-lg transition-colors"
          >
            <X size={20} />
          </button>
        </div>

        {/* Modal body */}
        <div className="p-6 overflow-y-auto flex-1">
          <AdminPasswordRequestsView onRequestsUpdated={onRequestsUpdated} />
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-slate-100 bg-slate-50 flex justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 bg-slate-900 text-white rounded-xl text-xs font-bold hover:bg-slate-800 transition-colors"
          >
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// VISTA: CAMBIAR MI CONTRASEÑA (EMBEBIBLE EN ENGRANE O MODAL)
// ============================================================================
export interface ChangeMyPasswordViewProps {
  onSuccess?: () => void;
}

export function ChangeMyPasswordView({ onSuccess }: ChangeMyPasswordViewProps) {
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPassword.trim()) {
      setErrorMsg('Ingresa la nueva contraseña.');
      return;
    }
    if (newPassword.length < 4) {
      setErrorMsg('La contraseña debe tener al menos 4 caracteres.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrorMsg('Las contraseñas no coinciden.');
      return;
    }

    setIsSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await changeMyPassword(newPassword.trim());
      if (res.success) {
        setSuccess(true);
        if (onSuccess) onSuccess();
      } else {
        setErrorMsg(res.error || 'No se pudo actualizar la contraseña.');
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Error de conexión.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="max-w-md mx-auto p-4 sm:p-6 bg-slate-50/70 border border-slate-200 rounded-2xl">
      <div className="flex items-center gap-3 mb-4 pb-3 border-b border-slate-200">
        <div className="w-10 h-10 rounded-xl bg-blue-100 text-blue-700 flex items-center justify-center shrink-0">
          <Lock size={20} />
        </div>
        <div>
          <h4 className="font-bold text-slate-800 text-sm">Cambiar Mi Contraseña</h4>
          <p className="text-xs text-slate-500">Actualiza tu clave de acceso personal para ingresar al WMS</p>
        </div>
      </div>

      {success ? (
        <div className="text-center py-6 space-y-3">
          <div className="w-12 h-12 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mx-auto">
            <CheckCircle size={28} />
          </div>
          <h4 className="font-bold text-slate-800 text-base">¡Contraseña Actualizada!</h4>
          <p className="text-xs text-slate-600">
            Tu nueva contraseña ya quedó guardada de forma segura en PostgreSQL. Úsala en tu próximo inicio de sesión.
          </p>
          <button
            type="button"
            onClick={() => { setSuccess(false); setNewPassword(''); setConfirmPassword(''); }}
            className="px-4 py-2 bg-slate-900 text-white rounded-xl text-xs font-bold hover:bg-slate-800 transition-colors"
          >
            Modificar Nuevamente
          </button>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          {errorMsg && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-red-700 text-xs font-medium flex items-center gap-2">
              <AlertCircle size={16} className="shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-bold text-slate-600 uppercase mb-1">
              Nueva Contraseña
            </label>
            <div className="relative">
              <input 
                type={showPass ? 'text' : 'password'}
                value={newPassword}
                onChange={e => setNewPassword(e.target.value)}
                placeholder="Al menos 4 caracteres"
                className="w-full p-2.5 pr-10 bg-white border border-slate-300 rounded-xl text-sm font-medium focus:outline-none focus:ring-2 focus:ring-blue-500"
                required
              />
              <button
                type="button"
                tabIndex={-1}
                onClick={() => setShowPass(!showPass)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
              >
                {showPass ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-600 uppercase mb-1">
              Confirmar Contraseña
            </label>
            <input 
              type={showPass ? 'text' : 'password'}
              value={confirmPassword}
              onChange={e => setConfirmPassword(e.target.value)}
              placeholder="Repite la nueva contraseña"
              className="w-full p-2.5 bg-white border border-slate-300 rounded-xl text-sm font-medium focus:outline-none focus:ring-2 focus:ring-blue-500"
              required
            />
          </div>

          <div className="pt-2">
            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full bg-blue-600 hover:bg-blue-700 text-white py-2.5 rounded-xl text-xs font-bold shadow-md shadow-blue-500/20 transition-all disabled:opacity-50 flex items-center justify-center gap-2"
            >
              <Lock size={15} />
              <span>{isSubmitting ? 'Guardando en Base de Datos...' : 'Guardar Nueva Contraseña'}</span>
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

// ============================================================================
// MODAL: CAMBIAR MI CONTRASEÑA (WRAPPER MODAL COMPATIBLE)
// ============================================================================
export interface ChangeMyPasswordModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function ChangeMyPasswordModal({ isOpen, onClose }: ChangeMyPasswordModalProps) {
  const { backdropProps, contentProps } = useModalClose({
    id: 'change-password-modal',
    isOpen,
    onClose,
  });

  if (!isOpen) return null;

  return (
    <div 
      className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-fade-in"
      {...backdropProps}
    >
      <div 
        className="bg-white w-full max-w-sm rounded-2xl shadow-2xl border border-slate-200 overflow-hidden"
        {...contentProps}
      >
        <div className="p-4 border-b border-slate-100 flex items-center justify-between bg-slate-50">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-blue-100 text-blue-700 flex items-center justify-center">
              <Lock size={16} />
            </div>
            <h3 className="font-bold text-slate-800 text-sm">Cambiar Mi Contraseña</h3>
          </div>
          <button onClick={onClose} className="p-1 text-slate-400 hover:text-slate-700 rounded-lg">
            <X size={18} />
          </button>
        </div>

        <div className="p-5">
          <ChangeMyPasswordView onSuccess={onClose} />
        </div>
      </div>
    </div>
  );
}
