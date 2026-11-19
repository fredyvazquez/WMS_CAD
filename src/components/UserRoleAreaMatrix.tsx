import React, { useState, useEffect } from 'react';
import { 
  Users, Shield, Store, Building2, KeyRound, UserPlus, 
  Trash2, RefreshCw, Check, Copy, AlertCircle, CheckCircle, 
  Search, Eye, EyeOff, Save, XCircle, Sparkles
} from 'lucide-react';
import { 
  getUsersMatrix, 
  adminUpdateUserMatrix, 
  adminCreateUserMatrix, 
  adminDeleteUserMatrix,
  adminSetUserPassword,
  type UserMatrixRecord 
} from '../lib/supabase';
import { useStore } from '../store/useStore';

export const UserRoleAreaMatrix: React.FC = () => {
  const [users, setUsers] = useState<UserMatrixRecord[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<'ALL' | 'ADMIN' | 'ALMACEN' | 'VENTAS'>('ALL');
  const [branchFilter, setBranchFilter] = useState<string>('ALL');
  
  // Modificaciones locales de usuarios en matriz
  const [modifiedRows, setModifiedRows] = useState<Record<string, { role: 'ADMIN' | 'ALMACEN' | 'VENTAS'; branch_id: string | null; full_name: string }>>({});
  const [savingUserId, setSavingUserId] = useState<string | null>(null);
  const [feedbackMessage, setFeedbackMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Modal Nuevo Usuario
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newFullName, setNewFullName] = useState('');
  const [newRole, setNewRole] = useState<'ADMIN' | 'ALMACEN' | 'VENTAS'>('ALMACEN');
  const [newBranchId, setNewBranchId] = useState<string | null>('b-1791470553385');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [isCreating, setIsCreating] = useState(false);

  // Modal Clave Temporal Rápida
  const [tempKeyModalUser, setTempKeyModalUser] = useState<UserMatrixRecord | null>(null);
  const [tempKeyInput, setTempKeyInput] = useState('');
  const [lastAssignedResult, setLastAssignedResult] = useState<{ email: string; pass: string } | null>(null);
  const [isAssigningKey, setIsAssigningKey] = useState(false);
  const [copied, setCopied] = useState(false);

  // Sucursales del Store
  const branches = useStore(state => state.branches);

  const loadMatrix = async () => {
    setIsLoading(true);
    try {
      const data = await getUsersMatrix();
      setUsers(data);
      setModifiedRows({});
    } catch (err: any) {
      setFeedbackMessage({ type: 'error', text: 'Error cargando matriz: ' + err?.message });
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadMatrix();
  }, []);

  const generateRandomPin = () => {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = 'Wms-';
    for (let i = 0; i < 4; i++) {
      code += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return code;
  };

  const handleRowChange = (userId: string, field: 'role' | 'branch_id' | 'full_name', value: any) => {
    const original = users.find(u => u.id === userId);
    if (!original) return;

    setModifiedRows(prev => {
      const current = prev[userId] || {
        role: original.role,
        branch_id: original.branch_id,
        full_name: original.full_name
      };

      const updated = { ...current, [field]: value };
      
      // Si cambia a ADMIN, sucursal pasa a NULL (Global)
      if (field === 'role' && value === 'ADMIN') {
        updated.branch_id = null;
      }

      return { ...prev, [userId]: updated };
    });
  };

  const handleSaveRow = async (userId: string) => {
    const mod = modifiedRows[userId];
    if (!mod) return;

    setSavingUserId(userId);
    setFeedbackMessage(null);
    try {
      const res = await adminUpdateUserMatrix(userId, mod.role, mod.branch_id, mod.full_name);
      if (res.success) {
        setFeedbackMessage({ type: 'success', text: `✔ Usuario actualizado exitosamente en la matriz.` });
        await loadMatrix();
      } else {
        setFeedbackMessage({ type: 'error', text: res.error || 'Error al actualizar.' });
      }
    } catch (err: any) {
      setFeedbackMessage({ type: 'error', text: err?.message || 'Error de conexión.' });
    } finally {
      setSavingUserId(null);
    }
  };

  const handleDeleteUser = async (userId: string, email: string) => {
    if (!window.confirm(`¿Estás seguro de eliminar al usuario "${email}" de la matriz y revocar todos sus accesos?`)) {
      return;
    }

    try {
      const res = await adminDeleteUserMatrix(userId);
      if (res.success) {
        setFeedbackMessage({ type: 'success', text: `Usuario "${email}" eliminado de la matriz.` });
        await loadMatrix();
      } else {
        alert(res.error || 'No se pudo eliminar el usuario.');
      }
    } catch (err: any) {
      alert('Error: ' + err?.message);
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newEmail.trim() || !newPassword.trim() || !newFullName.trim()) {
      alert('Todos los campos son obligatorios.');
      return;
    }

    setIsCreating(true);
    try {
      const res = await adminCreateUserMatrix(
        newEmail.trim(),
        newPassword.trim(),
        newFullName.trim(),
        newRole,
        newRole === 'ADMIN' ? null : newBranchId
      );

      if (res.success) {
        setFeedbackMessage({ type: 'success', text: `✔ Usuario "${newEmail}" creado exitosamente.` });
        setShowCreateModal(false);
        setNewEmail('');
        setNewPassword('');
        setNewFullName('');
        await loadMatrix();
      } else {
        alert('Error: ' + (res.error || 'No se pudo crear el usuario.'));
      }
    } catch (err: any) {
      alert('Error: ' + err?.message);
    } finally {
      setIsCreating(false);
    }
  };

  const handleConfirmTempKey = async () => {
    if (!tempKeyModalUser || !tempKeyInput.trim()) return;
    setIsAssigningKey(true);
    try {
      const res = await adminSetUserPassword(tempKeyModalUser.id, tempKeyInput.trim());
      if (res.success) {
        setLastAssignedResult({
          email: tempKeyModalUser.email,
          pass: tempKeyInput.trim()
        });
        setTempKeyModalUser(null);
      } else {
        alert('Error: ' + (res.error || 'No se pudo reasignar la clave.'));
      }
    } catch (err: any) {
      alert('Error asignando clave: ' + err?.message);
    } finally {
      setIsAssigningKey(false);
    }
  };

  const handleCopy = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  // Filtrado de usuarios
  const filteredUsers = users.filter(u => {
    const q = searchQuery.toLowerCase().trim();
    const matchesSearch = !q || 
      u.email.toLowerCase().includes(q) || 
      u.full_name.toLowerCase().includes(q) ||
      (u.branch_name && u.branch_name.toLowerCase().includes(q));

    const matchesRole = roleFilter === 'ALL' || u.role === roleFilter;

    let matchesBranch = true;
    if (branchFilter === 'GLOBAL') {
      matchesBranch = !u.branch_id;
    } else if (branchFilter !== 'ALL') {
      matchesBranch = u.branch_id === branchFilter;
    }

    return matchesSearch && matchesRole && matchesBranch;
  });

  // KPIs
  const totalUsers = users.length;
  const adminCount = users.filter(u => u.role === 'ADMIN').length;
  const almacenCount = users.filter(u => u.role === 'ALMACEN').length;
  const ventasCount = users.filter(u => u.role === 'VENTAS').length;

  return (
    <div className="space-y-4">
      {/* Feedback banner */}
      {feedbackMessage && (
        <div className={`p-3 rounded-xl border flex items-center justify-between text-xs font-semibold animate-fade-in ${
          feedbackMessage.type === 'success' 
            ? 'bg-emerald-50 text-emerald-800 border-emerald-200' 
            : 'bg-red-50 text-red-800 border-red-200'
        }`}>
          <div className="flex items-center gap-2">
            {feedbackMessage.type === 'success' ? <CheckCircle size={16} /> : <AlertCircle size={16} />}
            <span>{feedbackMessage.text}</span>
          </div>
          <button onClick={() => setFeedbackMessage(null)} className="p-1 hover:opacity-70">
            <XCircle size={14} />
          </button>
        </div>
      )}

      {/* Clave temporal recién asignada */}
      {lastAssignedResult && (
        <div className="p-3 bg-emerald-50 border border-emerald-300 rounded-xl flex items-center justify-between animate-fade-in">
          <div className="text-xs">
            <span className="font-bold text-emerald-900">Clave Temporal para {lastAssignedResult.email}:</span>
            <span className="ml-2 font-mono font-bold text-slate-800 bg-white px-2 py-0.5 rounded border border-emerald-300">
              {lastAssignedResult.pass}
            </span>
          </div>
          <button
            type="button"
            onClick={() => handleCopy(lastAssignedResult.pass)}
            className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold flex items-center gap-1 transition-colors"
          >
            {copied ? <Check size={13} /> : <Copy size={13} />}
            <span>{copied ? 'Copiada' : 'Copiar'}</span>
          </button>
        </div>
      )}

      {/* Tarjetas de Resumen de la Matriz (KPIs) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl">
          <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">Total Usuarios</span>
          <div className="flex items-center justify-between mt-1">
            <span className="text-xl font-black text-slate-800">{totalUsers}</span>
            <Users size={18} className="text-slate-400" />
          </div>
        </div>

        <div className="p-3 bg-purple-50/70 border border-purple-200 rounded-xl">
          <span className="text-[10px] font-bold text-purple-700 uppercase tracking-wider block">ADMIN (Global)</span>
          <div className="flex items-center justify-between mt-1">
            <span className="text-xl font-black text-purple-900">{adminCount}</span>
            <Shield size={18} className="text-purple-500" />
          </div>
        </div>

        <div className="p-3 bg-blue-50/70 border border-blue-200 rounded-xl">
          <span className="text-[10px] font-bold text-blue-700 uppercase tracking-wider block">ALMACÉN (Por Área)</span>
          <div className="flex items-center justify-between mt-1">
            <span className="text-xl font-black text-blue-900">{almacenCount}</span>
            <Store size={18} className="text-blue-500" />
          </div>
        </div>

        <div className="p-3 bg-emerald-50/70 border border-emerald-200 rounded-xl">
          <span className="text-[10px] font-bold text-emerald-700 uppercase tracking-wider block">VENTAS (Lectura)</span>
          <div className="flex items-center justify-between mt-1">
            <span className="text-xl font-black text-emerald-900">{ventasCount}</span>
            <Building2 size={18} className="text-emerald-500" />
          </div>
        </div>
      </div>

      {/* Barra de Filtros y Acción "+ Nuevo Usuario" */}
      <div className="p-3 bg-white border border-slate-200 rounded-xl flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-center justify-between">
        <div className="flex flex-wrap items-center gap-2 flex-1">
          {/* Buscador */}
          <div className="relative flex-1 min-w-[180px]">
            <Search size={15} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input 
              type="text"
              placeholder="Buscar por usuario o correo..."
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              className="w-full pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium focus:bg-white focus:outline-none focus:ring-1 focus:ring-blue-500"
            />
          </div>

          {/* Filtro Rol */}
          <select
            value={roleFilter}
            onChange={e => setRoleFilter(e.target.value as any)}
            className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold text-slate-700 focus:outline-none"
          >
            <option value="ALL">Todos los Roles</option>
            <option value="ADMIN">ADMIN</option>
            <option value="ALMACEN">ALMACEN</option>
            <option value="VENTAS">VENTAS</option>
          </select>

          {/* Filtro Área / Sucursal */}
          <select
            value={branchFilter}
            onChange={e => setBranchFilter(e.target.value)}
            className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold text-slate-700 focus:outline-none"
          >
            <option value="ALL">Todas las Áreas</option>
            <option value="GLOBAL">Global / Sin Sucursal</option>
            {branches.map(b => (
              <option key={b.id} value={b.id}>{b.name}</option>
            ))}
          </select>

          <button
            type="button"
            onClick={loadMatrix}
            disabled={isLoading}
            title="Refrescar matriz"
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors"
          >
            <RefreshCw size={15} className={isLoading ? 'animate-spin' : ''} />
          </button>
        </div>

        <button
          type="button"
          onClick={() => {
            setShowCreateModal(true);
            setNewEmail('');
            setNewFullName('');
            setNewPassword(generateRandomPin());
          }}
          className="px-3.5 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm transition-all active:scale-95 shrink-0"
        >
          <UserPlus size={15} />
          <span>+ Nuevo Usuario</span>
        </button>
      </div>

      {/* Tabla de Matriz Interactiva Rol - Área - Usuario */}
      <div className="border border-slate-200 rounded-xl overflow-hidden bg-white shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-slate-100 border-b border-slate-200 text-slate-600 font-bold uppercase text-[10px] tracking-wider">
                <th className="py-2.5 px-3">Usuario / Nombre</th>
                <th className="py-2.5 px-3">Rol</th>
                <th className="py-2.5 px-3">Área / Sucursal Asignada</th>
                <th className="py-2.5 px-3 text-center">Permisos Matriz</th>
                <th className="py-2.5 px-3 text-right">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredUsers.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-400">
                    No se encontraron usuarios con los filtros aplicados.
                  </td>
                </tr>
              ) : (
                filteredUsers.map(user => {
                  const mod = modifiedRows[user.id];
                  const currentRole = mod?.role ?? user.role;
                  const currentBranchId = mod ? mod.branch_id : user.branch_id;
                  const currentFullName = mod?.full_name ?? user.full_name;
                  const isModified = Boolean(mod && (
                    mod.role !== user.role || 
                    mod.branch_id !== user.branch_id || 
                    mod.full_name !== user.full_name
                  ));
                  const isSavingThis = savingUserId === user.id;

                  return (
                    <tr key={user.id} className="hover:bg-slate-50/70 transition-colors">
                      {/* Usuario y Nombre */}
                      <td className="py-2.5 px-3">
                        <div className="flex items-center gap-2">
                          <div className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold ${
                            currentRole === 'ADMIN' 
                              ? 'bg-purple-100 text-purple-700' 
                              : currentRole === 'ALMACEN' 
                              ? 'bg-blue-100 text-blue-700' 
                              : 'bg-emerald-100 text-emerald-700'
                          }`}>
                            {user.email.substring(0, 2).toUpperCase()}
                          </div>
                          <div>
                            <span className="font-bold text-slate-800 block text-xs">
                              {currentFullName}
                            </span>
                            <span className="text-[11px] text-slate-400 font-mono">
                              {user.email}
                            </span>
                          </div>
                        </div>
                      </td>

                      {/* Selector de Rol */}
                      <td className="py-2.5 px-3">
                        <select
                          value={currentRole}
                          onChange={e => handleRowChange(user.id, 'role', e.target.value)}
                          className={`px-2 py-1 rounded-lg text-xs font-bold border transition-colors ${
                            currentRole === 'ADMIN'
                              ? 'bg-purple-50 text-purple-800 border-purple-200'
                              : currentRole === 'ALMACEN'
                              ? 'bg-blue-50 text-blue-800 border-blue-200'
                              : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                          }`}
                        >
                          <option value="ADMIN">ADMIN</option>
                          <option value="ALMACEN">ALMACEN</option>
                          <option value="VENTAS">VENTAS</option>
                        </select>
                      </td>

                      {/* Selector de Área / Sucursal */}
                      <td className="py-2.5 px-3">
                        {currentRole === 'ADMIN' ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-purple-700 bg-purple-50 px-2.5 py-1 rounded-lg border border-purple-200">
                            <Sparkles size={12} /> GLOBAL (Todas las Áreas)
                          </span>
                        ) : (
                          <select
                            value={currentBranchId || ''}
                            onChange={e => handleRowChange(user.id, 'branch_id', e.target.value || null)}
                            className="px-2 py-1 bg-white border border-slate-300 rounded-lg text-xs font-medium text-slate-700 focus:outline-none focus:ring-1 focus:ring-blue-500"
                          >
                            <option value="">GLOBAL / TODAS</option>
                            {branches.map(b => (
                              <option key={b.id} value={b.id}>{b.name}</option>
                            ))}
                          </select>
                        )}
                      </td>

                      {/* Matriz Visual de Permisos */}
                      <td className="py-2.5 px-3">
                        <div className="flex items-center justify-center gap-1.5 text-[10px]">
                          <span 
                            title={currentRole === 'ADMIN' ? 'Edición de planos CAD completa' : 'Solo lectura en CAD'} 
                            className={`px-1.5 py-0.5 rounded font-mono font-bold ${
                              currentRole === 'ADMIN' ? 'bg-purple-100 text-purple-700' : 'bg-slate-100 text-slate-400'
                            }`}
                          >
                            CAD
                          </span>
                          <span 
                            title={
                              currentRole === 'ADMIN' 
                                ? 'Movimientos en todas las bodegas' 
                                : currentRole === 'ALMACEN' 
                                ? 'Movimientos en su bodega asignada' 
                                : 'Solo consulta (sin movimientos)'
                            } 
                            className={`px-1.5 py-0.5 rounded font-mono font-bold ${
                              currentRole === 'ADMIN' 
                                ? 'bg-emerald-100 text-emerald-700' 
                                : currentRole === 'ALMACEN' 
                                ? 'bg-blue-100 text-blue-700' 
                                : 'bg-slate-100 text-slate-400'
                            }`}
                          >
                            STOCK
                          </span>
                          <span 
                            title={currentRole !== 'VENTAS' ? 'Kardex y bitácora completa' : 'Sin acceso a kardex'} 
                            className={`px-1.5 py-0.5 rounded font-mono font-bold ${
                              currentRole !== 'VENTAS' ? 'bg-amber-100 text-amber-700' : 'bg-slate-100 text-slate-400'
                            }`}
                          >
                            KARDEX
                          </span>
                        </div>
                      </td>

                      {/* Acciones */}
                      <td className="py-2.5 px-3 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {isModified && (
                            <button
                              type="button"
                              onClick={() => handleSaveRow(user.id)}
                              disabled={isSavingThis}
                              title="Guardar cambios de rol y área en PostgreSQL"
                              className="px-2 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold flex items-center gap-1 transition-colors animate-pulse"
                            >
                              <Save size={13} />
                              <span>{isSavingThis ? '...' : 'Guardar'}</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => {
                              setTempKeyModalUser(user);
                              setTempKeyInput(generateRandomPin());
                            }}
                            title="Asignar contraseña temporal"
                            className="p-1.5 text-slate-400 hover:text-amber-600 hover:bg-amber-50 rounded-lg transition-colors"
                          >
                            <KeyRound size={15} />
                          </button>

                          {user.email !== 'admin@wms.local' && (
                            <button
                              type="button"
                              onClick={() => handleDeleteUser(user.id, user.email)}
                              title="Eliminar usuario de la matriz"
                              className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                            >
                              <Trash2 size={15} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal Nuevo Usuario */}
      {showCreateModal && (
        <div className="fixed inset-0 z-60 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-md rounded-2xl shadow-2xl border border-slate-200 overflow-hidden animate-fade-in">
            <div className="p-4 border-b border-slate-100 flex items-center justify-between bg-slate-50">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-blue-100 text-blue-700 flex items-center justify-center">
                  <UserPlus size={18} />
                </div>
                <h3 className="font-bold text-slate-800 text-sm">Alta de Usuario en Matriz</h3>
              </div>
              <button onClick={() => setShowCreateModal(false)} className="p-1 text-slate-400 hover:text-slate-700 rounded-lg">
                <XCircle size={18} />
              </button>
            </div>

            <form onSubmit={handleCreateUser} className="p-5 space-y-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">Nombre Completo</label>
                <input 
                  type="text"
                  placeholder="ej. Juan Pérez Almacenista"
                  value={newFullName}
                  onChange={e => setNewFullName(e.target.value)}
                  className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-medium focus:bg-white focus:outline-none focus:ring-1 focus:ring-blue-500"
                  required
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">Usuario / Correo</label>
                <input 
                  type="text"
                  placeholder="ej. juan.leon o juan@wms.local"
                  value={newEmail}
                  onChange={e => setNewEmail(e.target.value)}
                  className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-medium focus:bg-white focus:outline-none focus:ring-1 focus:ring-blue-500"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">Rol</label>
                  <select
                    value={newRole}
                    onChange={e => setNewRole(e.target.value as any)}
                    className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-bold text-slate-700 focus:bg-white focus:outline-none"
                  >
                    <option value="ALMACEN">ALMACEN</option>
                    <option value="VENTAS">VENTAS</option>
                    <option value="ADMIN">ADMIN</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">Área / Sucursal</label>
                  <select
                    value={newRole === 'ADMIN' ? '' : (newBranchId || '')}
                    disabled={newRole === 'ADMIN'}
                    onChange={e => setNewBranchId(e.target.value || null)}
                    className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-medium text-slate-700 focus:bg-white focus:outline-none disabled:opacity-50"
                  >
                    <option value="">GLOBAL / TODAS</option>
                    {branches.map(b => (
                      <option key={b.id} value={b.id}>{b.name}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">Contraseña Inicial / Temporal</label>
                <div className="relative flex gap-1.5">
                  <input 
                    type={showNewPassword ? 'text' : 'password'}
                    placeholder="Mínimo 4 caracteres"
                    value={newPassword}
                    onChange={e => setNewPassword(e.target.value)}
                    className="flex-1 p-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-mono font-bold focus:bg-white focus:outline-none focus:ring-1 focus:ring-blue-500"
                    required
                  />
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={() => setShowNewPassword(!showNewPassword)}
                    className="px-2 text-slate-400 hover:text-slate-600"
                  >
                    {showNewPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                  <button
                    type="button"
                    onClick={() => setNewPassword(generateRandomPin())}
                    className="px-2.5 py-1.5 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded-xl text-[11px] font-bold"
                  >
                    Aleatoria
                  </button>
                </div>
              </div>

              <div className="pt-3 flex gap-2">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="flex-1 py-2 border border-slate-200 text-slate-600 rounded-xl text-xs font-bold hover:bg-slate-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isCreating}
                  className="flex-1 bg-slate-900 text-white py-2 rounded-xl text-xs font-bold hover:bg-slate-800 transition-colors disabled:opacity-50"
                >
                  {isCreating ? 'Guardando...' : 'Crear en PostgreSQL'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Asignar Clave Temporal Rápida */}
      {tempKeyModalUser && (
        <div className="fixed inset-0 z-60 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-sm rounded-2xl shadow-2xl border border-slate-200 overflow-hidden animate-fade-in">
            <div className="p-4 border-b border-slate-100 flex items-center justify-between bg-slate-50">
              <div className="flex items-center gap-2">
                <KeyRound size={18} className="text-amber-600" />
                <h3 className="font-bold text-slate-800 text-sm">Clave Temporal</h3>
              </div>
              <button onClick={() => setTempKeyModalUser(null)} className="p-1 text-slate-400 hover:text-slate-700">
                <XCircle size={18} />
              </button>
            </div>

            <div className="p-5 space-y-3">
              <p className="text-xs text-slate-600">
                Asigna una contraseña temporal para <strong>{tempKeyModalUser.email}</strong>:
              </p>

              <div className="flex gap-2">
                <input 
                  type="text"
                  value={tempKeyInput}
                  onChange={e => setTempKeyInput(e.target.value)}
                  className="flex-1 p-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm font-mono font-bold"
                />
                <button
                  type="button"
                  onClick={() => setTempKeyInput(generateRandomPin())}
                  className="px-3 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold"
                >
                  Aleatoria
                </button>
              </div>

              <div className="pt-2 flex gap-2">
                <button
                  type="button"
                  onClick={() => setTempKeyModalUser(null)}
                  className="flex-1 py-2 border border-slate-200 text-slate-600 rounded-xl text-xs font-bold"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={handleConfirmTempKey}
                  disabled={isAssigningKey || !tempKeyInput.trim()}
                  className="flex-1 bg-amber-600 text-white py-2 rounded-xl text-xs font-bold hover:bg-amber-700 disabled:opacity-50"
                >
                  {isAssigningKey ? 'Asignando...' : 'Asignar Clave'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
