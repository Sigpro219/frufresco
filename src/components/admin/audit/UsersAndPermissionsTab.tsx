'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  Copy,
  Eye,
  EyeOff,
  Key,
  Lock,
  Plus,
  RefreshCw,
  Save,
  Search,
  Share2,
  ShieldCheck,
  Sliders,
  Sparkles,
  Unlock,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { THEME } from '@/lib/adminTheme';
import type { RoleConfigLike } from '@/lib/auth/permissionUtils';
import {
  NON_STAFF_ROLE_KEYS,
  buildRoleTemplateCatalog,
  canonicalizeDiscoveredRoleKey,
  upsertRoleTemplateInList,
  type DiscoveredRoleUsage,
  type RoleCatalogEntry,
} from '@/lib/audit/roleTemplateCatalog';
import { PermissionMatrixEditor } from './PermissionMatrixEditor';
import { RbacGuideCollapsible } from './RbacGuideCollapsible';
import { RoleTemplateCombobox } from './RoleTemplateCombobox';

interface PendingRequest {
  id: string;
  contact_name: string;
  role: string;
  specialty: string;
  phone: string;
  email: string;
  document_id: string;
}

interface ActiveUser {
  profile_id: string;
  collaborator_id: string | null;
  contact_name: string;
  role: string;
  specialty: string;
  phone: string;
  email: string;
  is_active: boolean;
  profile_role: string;
  custom_permissions: string[];
}

interface SystemRoleItem extends RoleConfigLike {
  label?: string;
  color?: string;
  permissions: string[];
}

interface UsersAndPermissionsTabProps {
  currentUserId: string;
  stickyOffsetTop?: number;
}

type UserSortKey = 'name' | 'role' | 'status';
type SortDir = 'asc' | 'desc' | null;

const normalizePhonetic = (val: string): string =>
  String(val || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/ce/g, 'se')
    .replace(/ci/g, 'si')
    .replace(/z/g, 's');

export function UsersAndPermissionsTab({ currentUserId, stickyOffsetTop = 0 }: UsersAndPermissionsTabProps) {
  const [subTab, setSubTab] = useState<'users' | 'roles'>('users');
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [pending, setPending] = useState<PendingRequest[]>([]);
  const [activeUsers, setActiveUsers] = useState<ActiveUser[]>([]);
  const [systemRoles, setSystemRoles] = useState<SystemRoleItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortKey, setSortKey] = useState<UserSortKey | null>(null);
  const [sortDir, setSortDir] = useState<SortDir>(null);
  const [toolbarHeight, setToolbarHeight] = useState(56);
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Approve pending user modal
  const [approvingCol, setApprovingCol] = useState<PendingRequest | null>(null);
  const [approveEmail, setApproveEmail] = useState('');
  const [approvePassword, setApprovePassword] = useState('');

  // Reset password modal
  const [resettingUser, setResettingUser] = useState<ActiveUser | null>(null);
  const [resetPasswordInput, setResetPasswordInput] = useState('');
  const [showResetPassword, setShowResetPassword] = useState(false);
  const [credentialsResult, setCredentialsResult] = useState<{
    name: string;
    email: string;
    password: string;
    phone: string;
    messageText: string;
  } | null>(null);
  const [copiedCreds, setCopiedCreds] = useState(false);

  // Matrix modal for user
  const [editingUserMatrix, setEditingUserMatrix] = useState<ActiveUser | null>(null);
  const [draftUserPerms, setDraftUserPerms] = useState<string[]>([]);

  // Roles template editor
  const [discoveredRoles, setDiscoveredRoles] = useState<DiscoveredRoleUsage[]>([]);
  const [selectedRoleValue, setSelectedRoleValue] = useState<string>('LIDER DE CARTERA');
  const [draftRolePerms, setDraftRolePerms] = useState<string[]>([]);
  const [newRoleName, setNewRoleName] = useState('');
  const [creatingRole, setCreatingRole] = useState(false);

  const getAuthHeaders = async () => {
    const { data: { session } } = await supabase.auth.getSession();
    return {
      'Content-Type': 'application/json',
      ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
    };
  };

  const loadGovernanceData = async () => {
    setLoading(true);
    setError(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/provider/users', { headers });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'No se pudo cargar usuarios y roles.');
      setPending(data.pending || []);
      setActiveUsers(data.active || []);
      const rolesList: SystemRoleItem[] = Array.isArray(data.systemRoles) ? data.systemRoles : [];
      const discoveredList: DiscoveredRoleUsage[] = Array.isArray(data.discoveredRoles) ? data.discoveredRoles : [];
      setSystemRoles(rolesList);
      setDiscoveredRoles(discoveredList);

      const freshCatalog = buildRoleTemplateCatalog({
        systemRoles: rolesList,
        discoveredUsages: discoveredList,
        includeUnconfigured: true,
        includeCanonicalFallback: true,
      });

      const prevNorm = String(selectedRoleValue || '').trim().toLowerCase();
      const preserved = freshCatalog.find((e) => e.value.toLowerCase() === prevNorm);
      const defaultEntry =
        preserved ||
        freshCatalog.find(
          (e) =>
            e.hasTemplate &&
            !['admin', 'sys_admin', 'b2b_client', 'b2c_client', 'client'].includes(e.value.toLowerCase())
        ) ||
        freshCatalog[0];
      if (defaultEntry) {
        setSelectedRoleValue(defaultEntry.value);
        setDraftRolePerms(
          defaultEntry.hasTemplate
            ? [...defaultEntry.permissions]
            : [...defaultEntry.suggestedPermissions]
        );
      }
    } catch (e: any) {
      setError(e.message || 'Error cargando datos.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadGovernanceData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const el = toolbarRef.current;
    if (!el) return;
    const measure = () => {
      const h = Math.round(el.getBoundingClientRect().height);
      if (h > 0) setToolbarHeight(h);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [loading, subTab]);

  useEffect(() => {
    const onSlash = (e: KeyboardEvent) => {
      if (e.key !== '/' || subTab !== 'users') return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      e.preventDefault();
      searchInputRef.current?.focus();
    };
    window.addEventListener('keydown', onSlash);
    return () => window.removeEventListener('keydown', onSlash);
  }, [subTab]);

  const handleToggleSort = (key: UserSortKey) => {
    if (sortKey !== key) {
      setSortKey(key);
      setSortDir('asc');
    } else if (sortDir === 'asc') {
      setSortDir('desc');
    } else {
      setSortKey(null);
      setSortDir(null);
    }
  };

  const renderSortIcon = (key: UserSortKey) => {
    if (sortKey !== key || !sortDir) return <ArrowUpDown size={13} style={{ color: '#64748B', flexShrink: 0 }} />;
    return sortDir === 'asc'
      ? <ArrowUp size={13} style={{ color: '#0D7A57', flexShrink: 0 }} />
      : <ArrowDown size={13} style={{ color: '#0D7A57', flexShrink: 0 }} />;
  };

  const filteredUsers = useMemo(() => {
    const raw = searchQuery.trim();
    const base = !raw
      ? activeUsers
      : activeUsers.filter((u) => {
          const hay = normalizePhonetic(
            `${u.contact_name || ''} ${u.email || ''} ${u.profile_role || ''} ${u.specialty || ''} ${u.is_active ? 'activo' : 'suspendido'}`
          );
          const groups = raw.split(',').map((g) => g.trim()).filter(Boolean);
          return groups.some((group) =>
            group
              .split(/\s+/)
              .filter(Boolean)
              .every((tok) => hay.includes(normalizePhonetic(tok)))
          );
        });

    if (!sortKey || !sortDir) return base;
    const factor = sortDir === 'asc' ? 1 : -1;
    return [...base].sort((a, b) => {
      if (sortKey === 'name') {
        return factor * String(a.contact_name || '').localeCompare(String(b.contact_name || ''), 'es', { sensitivity: 'base', numeric: true });
      }
      if (sortKey === 'role') {
        return factor * String(a.profile_role || '').localeCompare(String(b.profile_role || ''), 'es', { sensitivity: 'base', numeric: true });
      }
      return factor * ((a.is_active ? 1 : 0) - (b.is_active ? 1 : 0));
    });
  }, [activeUsers, searchQuery, sortKey, sortDir]);

  const roleCatalog = useMemo(
    () =>
      buildRoleTemplateCatalog({
        systemRoles,
        discoveredUsages: discoveredRoles,
        includeUnconfigured: true,
        includeCanonicalFallback: true,
      }),
    [systemRoles, discoveredRoles]
  );

  const selectedRoleEntry = useMemo(
    () =>
      roleCatalog.find(
        (e) => e.value.toLowerCase() === String(selectedRoleValue || '').trim().toLowerCase()
      ) || null,
    [roleCatalog, selectedRoleValue]
  );

  const unconfiguredCount = useMemo(
    () => roleCatalog.filter((e) => !e.hasTemplate).length,
    [roleCatalog]
  );

  const roleOptions = useMemo(() => {
    const set = new Set<string>(['sys_admin']);
    systemRoles.forEach((r) => {
      const val = String(r.value || '').trim();
      if (val && !NON_STAFF_ROLE_KEYS.has(val.toLowerCase())) set.add(val);
    });
    activeUsers.forEach((u) => {
      const val = String(u.profile_role || '').trim();
      if (val && !NON_STAFF_ROLE_KEYS.has(val.toLowerCase())) set.add(val);
    });
    return Array.from(set);
  }, [systemRoles, activeUsers]);

  const notifyOk = (msg: string) => {
    setSuccessMsg(msg);
    setTimeout(() => setSuccessMsg(null), 4000);
  };

  const handleToggleStatus = async (user: ActiveUser) => {
    setBusyKey(`status-${user.profile_id}`);
    setError(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/provider/users', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          action: 'toggle-status',
          collaboratorId: user.collaborator_id,
          profileId: user.profile_id,
          is_active: !user.is_active,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error cambiando estado.');
      notifyOk(user.is_active ? `Acceso suspendido para ${user.contact_name}` : `Acceso reactivado para ${user.contact_name}`);
      await loadGovernanceData();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusyKey(null);
    }
  };

  const handleRoleChange = async (user: ActiveUser, newRole: string) => {
    if (!newRole || newRole === user.profile_role) return;
    setBusyKey(`role-${user.profile_id}`);
    setError(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/provider/users', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          action: 'update-role',
          profileId: user.profile_id,
          collaboratorId: user.collaborator_id,
          newRole,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error cambiando rol.');
      notifyOk(`Rol actualizado a "${newRole}" para ${user.contact_name}`);
      await loadGovernanceData();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusyKey(null);
    }
  };

  const handleApproveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!approvingCol) return;
    setBusyKey(`approve-${approvingCol.id}`);
    setError(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/provider/users', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          action: 'approve',
          collaboratorId: approvingCol.id,
          email: approveEmail,
          password: approvePassword || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error aprobando acceso.');
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      const msg = `Hola ${approvingCol.contact_name}! Tu acceso digital a FruFresco ha sido creado.\n\nUsuario: ${data.email}\nContraseña: ${data.password}\n\nIngresa aquí: ${origin}/login`;
      setCredentialsResult({
        name: approvingCol.contact_name,
        email: data.email,
        password: data.password,
        phone: approvingCol.phone || '',
        messageText: msg,
      });
      setApprovingCol(null);
      await loadGovernanceData();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusyKey(null);
    }
  };

  const handleResetPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resettingUser) return;
    setBusyKey(`reset-${resettingUser.profile_id}`);
    setError(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/provider/users', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          action: 'reset-password',
          collaboratorId: resettingUser.collaborator_id,
          profileId: resettingUser.profile_id,
          password: resetPasswordInput || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error restableciendo contraseña.');
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      const msg = `Hola ${resettingUser.contact_name}! Tu contraseña de acceso a FruFresco ha sido restablecida.\n\nUsuario: ${data.email}\nNueva Contraseña: ${data.password}\n\nIngresa aquí: ${origin}/login`;
      setCredentialsResult({
        name: resettingUser.contact_name,
        email: data.email,
        password: data.password,
        phone: data.phone || resettingUser.phone || '',
        messageText: msg,
      });
      setResettingUser(null);
      setResetPasswordInput('');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveUserMatrix = async () => {
    if (!editingUserMatrix) return;
    setBusyKey(`perms-${editingUserMatrix.profile_id}`);
    setError(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/provider/users', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          action: 'update-permissions',
          profileId: editingUserMatrix.profile_id,
          permissions: draftUserPerms,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error guardando permisos.');
      notifyOk(`Permisos actualizados para ${editingUserMatrix.contact_name}`);
      setEditingUserMatrix(null);
      await loadGovernanceData();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusyKey(null);
    }
  };

  const handleSelectRoleEntry = (entry: RoleCatalogEntry) => {
    setSelectedRoleValue(entry.value);
    setDraftRolePerms(
      entry.hasTemplate ? [...entry.permissions] : [...entry.suggestedPermissions]
    );
  };

  const handleSaveRoleTemplate = async () => {
    setBusyKey('save-roles');
    setError(null);
    try {
      const targetEntry = selectedRoleEntry || {
        value: selectedRoleValue,
        label: selectedRoleValue,
        color: '#0D7A57',
      };
      const wasNew = !selectedRoleEntry?.hasTemplate;
      const updatedRoles = upsertRoleTemplateInList(systemRoles, targetEntry, draftRolePerms);
      const headers = await getAuthHeaders();
      const res = await fetch('/api/provider/users', {
        method: 'POST',
        headers,
        body: JSON.stringify({ action: 'update-system-roles', roles: updatedRoles }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error guardando rol plantilla.');
      setSystemRoles(data.systemRoles || updatedRoles);
      notifyOk(
        wasNew
          ? `Plantilla "${targetEntry.value}" creada y guardada.`
          : `Plantilla del rol "${targetEntry.value}" guardada.`
      );
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusyKey(null);
    }
  };

  const handleCreateRoleTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = canonicalizeDiscoveredRoleKey(
      newRoleName,
      systemRoles.map((r) => String(r.value || ''))
    );
    if (!clean) return;
    if (clean.length < 2 || clean.length > 80) {
      setError('El nombre del rol debe tener entre 2 y 80 caracteres.');
      return;
    }
    if (systemRoles.some((r) => String(r.value).toLowerCase() === clean.toLowerCase())) {
      setError('Ya existe una plantilla configurada con ese nombre.');
      return;
    }
    setBusyKey('create-role');
    setError(null);
    try {
      const catalogMatch = roleCatalog.find(
        (entry) => entry.value.toLowerCase() === clean.toLowerCase()
      );
      const targetEntry = catalogMatch
        ? {
            value: catalogMatch.value,
            label: catalogMatch.label,
            color: catalogMatch.color,
          }
        : {
            value: clean,
            label: clean,
            color: '#0284C7',
          };
      const initialPerms = catalogMatch ? [...catalogMatch.suggestedPermissions] : [];
      const updatedRoles = upsertRoleTemplateInList(systemRoles, targetEntry, initialPerms);
      const headers = await getAuthHeaders();
      const res = await fetch('/api/provider/users', {
        method: 'POST',
        headers,
        body: JSON.stringify({ action: 'update-system-roles', roles: updatedRoles }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error creando rol.');
      setSystemRoles(data.systemRoles || updatedRoles);
      setSelectedRoleValue(targetEntry.value);
      setDraftRolePerms(initialPerms);
      setNewRoleName('');
      setCreatingRole(false);
      notifyOk(`Rol "${targetEntry.value}" creado. Configura sus permisos en la matriz y guarda.`);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusyKey(null);
    }
  };

  const getWhatsAppUrl = (phone: string, text: string) => {
    const cleanPhone = String(phone || '').replace(/\D/g, '');
    const withPrefix = cleanPhone.startsWith('57') ? cleanPhone : cleanPhone ? `57${cleanPhone}` : '';
    return withPrefix
      ? `https://wa.me/${withPrefix}?text=${encodeURIComponent(text)}`
      : `https://wa.me/?text=${encodeURIComponent(text)}`;
  };

  if (loading) {
    return (
      <div style={{ padding: '40px', textAlign: 'center', color: THEME.colors.textSecondary }}>
        Cargando usuarios, roles y matriz de permisos...
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      {error && (
        <div style={{ padding: '10px 14px', borderRadius: '10px', backgroundColor: '#FEF2F2', border: '1px solid #FECACA', color: '#991B1B', fontSize: '0.82rem', fontWeight: 700, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#991B1B' }}><X size={15} /></button>
        </div>
      )}

      {successMsg && (
        <div style={{ padding: '10px 14px', borderRadius: '10px', backgroundColor: '#ECFDF5', border: '1px solid #A7F3D0', color: '#065F46', fontSize: '0.82rem', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '8px' }}>
          <Check size={16} />
          <span>{successMsg}</span>
        </div>
      )}

      {/* Capa 2 Sticky: Sub-navegación + Buscador Omnibox + Acciones (0px gap bajo Nivel 1) */}
      <div
        ref={toolbarRef}
        style={{
          position: 'sticky',
          top: `${stickyOffsetTop}px`,
          zIndex: 30,
          backgroundColor: 'rgba(255, 255, 255, 0.96)',
          backdropFilter: 'blur(8px)',
          border: '1px solid #E2E8F0',
          borderBottom: '1px solid #CBD5E1',
          borderRadius: '12px',
          padding: '8px 12px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '10px',
          boxShadow: '0 2px 6px rgba(15, 23, 42, 0.04)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', flex: '1 1 auto', minWidth: 0 }}>
          <div style={{ display: 'inline-flex', backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: '10px', padding: '3px', gap: '4px', flexShrink: 0 }}>
            <button
              type="button"
              onClick={() => setSubTab('users')}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '6px 12px',
                borderRadius: '7px',
                border: 'none',
                cursor: 'pointer',
                fontSize: '0.8rem',
                fontWeight: 800,
                whiteSpace: 'nowrap',
                flexShrink: 0,
                backgroundColor: subTab === 'users' ? '#0D7A57' : 'transparent',
                color: subTab === 'users' ? '#FFFFFF' : '#475569',
              }}
            >
              <Users size={14} /> Colaboradores ({searchQuery.trim() ? `${filteredUsers.length}/${activeUsers.length}` : activeUsers.length})
            </button>
            <button
              type="button"
              onClick={() => setSubTab('roles')}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '6px 12px',
                borderRadius: '7px',
                border: 'none',
                cursor: 'pointer',
                fontSize: '0.8rem',
                fontWeight: 800,
                whiteSpace: 'nowrap',
                flexShrink: 0,
                backgroundColor: subTab === 'roles' ? '#0D7A57' : 'transparent',
                color: subTab === 'roles' ? '#FFFFFF' : '#475569',
              }}
            >
              <Sliders size={14} /> Roles Plantilla ({systemRoles.length})
              {unconfiguredCount > 0 && (
                <span
                  style={{
                    marginLeft: '2px',
                    padding: '1px 6px',
                    borderRadius: '9999px',
                    fontSize: '0.67rem',
                    fontWeight: 800,
                    backgroundColor: '#FEF3C7',
                    color: '#92400E',
                    border: '1px solid #FCD34D',
                  }}
                >
                  +{unconfiguredCount} sin plantilla
                </span>
              )}
            </button>
          </div>

          {subTab === 'users' && (
            <div style={{ position: 'relative', flex: '1 1 260px', maxWidth: '420px', minWidth: '200px' }}>
              <Search size={14} style={{ position: 'absolute', left: '11px', top: '50%', transform: 'translateY(-50%)', color: '#94A3B8', pointerEvents: 'none' }} />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar por nombre, correo, rol o estado... (/)"
                style={{ width: '100%', padding: '7px 32px 7px 33px', borderRadius: '9px', border: '1px solid #CBD5E1', fontSize: '0.8rem', backgroundColor: '#FFFFFF', color: '#0F172A', boxSizing: 'border-box' }}
              />
              {searchQuery && (
                <button
                  type="button"
                  aria-label="Limpiar búsqueda"
                  onClick={() => setSearchQuery('')}
                  style={{ position: 'absolute', right: '9px', top: '50%', transform: 'translateY(-50%)', border: 'none', background: 'none', cursor: 'pointer', color: '#64748B', padding: 0, display: 'inline-flex' }}
                >
                  <X size={14} />
                </button>
              )}
            </div>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
          <RbacGuideCollapsible context="audit" />
          <button
            type="button"
            onClick={loadGovernanceData}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '7px 12px', borderRadius: '8px', border: '1px solid #CBD5E1', backgroundColor: '#FFFFFF', fontSize: '0.78rem', fontWeight: 700, color: '#334155', cursor: 'pointer', whiteSpace: 'nowrap', flexShrink: 0 }}
          >
            <RefreshCw size={14} /> Actualizar
          </button>
        </div>
      </div>

      {subTab === 'users' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {/* Pending approvals */}
          {pending.length > 0 && (
            <div style={{ backgroundColor: '#FFFBEB', border: '1px solid #FDE68A', borderRadius: '12px', padding: '14px' }}>
              <div style={{ fontSize: '0.84rem', fontWeight: 800, color: '#92400E', marginBottom: '10px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <UserCheck size={16} /> Solicitudes Pendientes de Aprobación ({pending.length})
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: '10px' }}>
                {pending.map((col) => (
                  <div key={col.id} style={{ backgroundColor: '#FFFFFF', borderRadius: '10px', padding: '12px', border: '1px solid #FDE68A', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                    <div>
                      <div style={{ fontWeight: 800, fontSize: '0.85rem', color: '#0F172A' }}>{col.contact_name}</div>
                      <div style={{ fontSize: '0.74rem', color: '#64748B' }}>{col.role} · {col.email || 'Sin correo'}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setApprovingCol(col);
                        setApproveEmail(col.email || '');
                        setApprovePassword('');
                      }}
                      style={{ padding: '6px 12px', borderRadius: '8px', border: 'none', backgroundColor: '#0D7A57', color: '#FFFFFF', fontSize: '0.76rem', fontWeight: 700, cursor: 'pointer' }}
                    >
                      Aprobar
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Active users table (Capa 3 Sticky 100% opaco, overflow visible, border-separate) */}
          <div style={{ backgroundColor: '#FFFFFF', borderRadius: '12px', border: '1px solid #E2E8F0', overflow: 'visible', width: '100%' }}>
            <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, fontSize: '0.82rem' }}>
              <thead>
                <tr style={{ textAlign: 'left', fontSize: '0.72rem', textTransform: 'uppercase' }}>
                  <th
                    style={{
                      position: 'sticky',
                      top: `${stickyOffsetTop + toolbarHeight}px`,
                      zIndex: 20,
                      backgroundColor: '#F1F5F9',
                      color: '#0F172A',
                      fontWeight: 800,
                      padding: '11px 14px',
                      borderBottom: '2px solid #CBD5E1',
                      borderTopLeftRadius: '12px',
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => handleToggleSort('name')}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', border: 'none', background: 'none', padding: 0, cursor: 'pointer', color: '#0F172A', fontWeight: 800, fontSize: '0.72rem', textTransform: 'uppercase' }}
                    >
                      Colaborador {renderSortIcon('name')}
                    </button>
                  </th>
                  <th
                    style={{
                      position: 'sticky',
                      top: `${stickyOffsetTop + toolbarHeight}px`,
                      zIndex: 20,
                      backgroundColor: '#F1F5F9',
                      color: '#0F172A',
                      fontWeight: 800,
                      padding: '11px 14px',
                      borderBottom: '2px solid #CBD5E1',
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => handleToggleSort('role')}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', border: 'none', background: 'none', padding: 0, cursor: 'pointer', color: '#0F172A', fontWeight: 800, fontSize: '0.72rem', textTransform: 'uppercase' }}
                    >
                      Rol Base {renderSortIcon('role')}
                    </button>
                  </th>
                  <th
                    style={{
                      position: 'sticky',
                      top: `${stickyOffsetTop + toolbarHeight}px`,
                      zIndex: 20,
                      backgroundColor: '#F1F5F9',
                      color: '#0F172A',
                      fontWeight: 800,
                      padding: '11px 14px',
                      borderBottom: '2px solid #CBD5E1',
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => handleToggleSort('status')}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', border: 'none', background: 'none', padding: 0, cursor: 'pointer', color: '#0F172A', fontWeight: 800, fontSize: '0.72rem', textTransform: 'uppercase' }}
                    >
                      Estado {renderSortIcon('status')}
                    </button>
                  </th>
                  <th
                    style={{
                      position: 'sticky',
                      top: `${stickyOffsetTop + toolbarHeight}px`,
                      zIndex: 20,
                      backgroundColor: '#F1F5F9',
                      color: '#0F172A',
                      fontWeight: 800,
                      padding: '11px 14px',
                      borderBottom: '2px solid #CBD5E1',
                      borderTopRightRadius: '12px',
                      textAlign: 'right',
                    }}
                  >
                    Acciones de Gobernanza
                  </th>
                </tr>
              </thead>
              <tbody>
                {filteredUsers.map((u) => {
                  const isSelf = u.profile_id === currentUserId;
                  const customCount = (u.custom_permissions || []).length;
                  return (
                    <tr key={u.profile_id} style={{ borderTop: '1px solid #F1F5F9', opacity: u.is_active ? 1 : 0.6 }}>
                      <td style={{ padding: '10px 14px' }}>
                        <div style={{ fontWeight: 800, color: '#0F172A', display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <span>{u.contact_name}</span>
                          {isSelf && (
                            <span style={{ fontSize: '0.66rem', padding: '1px 6px', borderRadius: '9999px', backgroundColor: '#ECFDF5', color: '#0D7A57', border: '1px solid #A7F3D0' }}>
                              Tú
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: '0.74rem', color: '#64748B' }}>{u.email || 'Sin correo'}</div>
                      </td>
                      <td style={{ padding: '10px 14px' }}>
                        <select
                          value={u.profile_role}
                          disabled={busyKey === `role-${u.profile_id}`}
                          onChange={(e) => handleRoleChange(u, e.target.value)}
                          style={{ padding: '5px 8px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.78rem', fontWeight: 700, backgroundColor: '#FFFFFF' }}
                        >
                          {roleOptions.map((r) => (
                            <option key={r} value={r}>
                              {r}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td style={{ padding: '10px 14px' }}>
                        <span style={{ padding: '2px 8px', borderRadius: '9999px', fontSize: '0.72rem', fontWeight: 700, backgroundColor: u.is_active ? '#DCFCE7' : '#FEE2E2', color: u.is_active ? '#166534' : '#991B1B' }}>
                          {u.is_active ? 'Activo' : 'Suspendido'}
                        </span>
                      </td>
                      <td style={{ padding: '10px 14px', textAlign: 'right' }}>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingUserMatrix(u);
                              setDraftUserPerms(Array.isArray(u.custom_permissions) ? u.custom_permissions : []);
                            }}
                            style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '5px 10px', borderRadius: '8px', border: '1px solid #0D7A57', backgroundColor: customCount > 0 ? '#ECFDF5' : '#FFFFFF', color: '#0D7A57', fontSize: '0.75rem', fontWeight: 700, cursor: 'pointer' }}
                          >
                            <ShieldCheck size={14} /> Permisos {customCount > 0 ? `(${customCount})` : ''}
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setResettingUser(u);
                              setResetPasswordInput('');
                              setShowResetPassword(false);
                            }}
                            style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '5px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', backgroundColor: '#FFFFFF', color: '#334155', fontSize: '0.75rem', fontWeight: 700, cursor: 'pointer' }}
                          >
                            <Key size={13} /> Contraseña
                          </button>

                          <button
                            type="button"
                            disabled={isSelf || busyKey === `status-${u.profile_id}`}
                            onClick={() => handleToggleStatus(u)}
                            title={isSelf ? 'No puedes suspender tu propia cuenta' : u.is_active ? 'Suspender acceso' : 'Reactivar acceso'}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                              padding: '5px 10px',
                              borderRadius: '8px',
                              border: '1px solid #CBD5E1',
                              backgroundColor: isSelf ? '#F1F5F9' : '#FFFFFF',
                              color: u.is_active ? '#B91C1C' : '#0D7A57',
                              fontSize: '0.75rem',
                              fontWeight: 700,
                              cursor: isSelf ? 'not-allowed' : 'pointer',
                              opacity: isSelf ? 0.55 : 1,
                            }}
                          >
                            {u.is_active ? <Lock size={13} /> : <Unlock size={13} />}
                            {u.is_active ? 'Suspender' : 'Activar'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        /* Sub-tab Roles Plantilla */
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', backgroundColor: '#FFFFFF', borderRadius: '12px', border: '1px solid #E2E8F0', padding: '16px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', flex: '1 1 420px' }}>
              <label style={{ fontSize: '0.82rem', fontWeight: 800, color: '#0F172A', whiteSpace: 'nowrap' }}>Rol Plantilla:</label>
              <RoleTemplateCombobox
                entries={roleCatalog}
                selectedValue={selectedRoleValue}
                onSelect={handleSelectRoleEntry}
                emptyHint="Sin coincidencias — puedes crearlo con el botón + Nuevo Rol."
              />

              <button
                type="button"
                onClick={() => setCreatingRole((v) => !v)}
                style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '7px 12px', borderRadius: '8px', border: '1px dashed #0D7A57', backgroundColor: '#F0FDF4', color: '#0D7A57', fontSize: '0.78rem', fontWeight: 700, cursor: 'pointer' }}
              >
                <Plus size={14} /> Nuevo Rol
              </button>
            </div>

            <button
              type="button"
              disabled={busyKey === 'save-roles'}
              onClick={handleSaveRoleTemplate}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '8px 16px', borderRadius: '8px', border: 'none', backgroundColor: '#0D7A57', color: '#FFFFFF', fontSize: '0.82rem', fontWeight: 800, cursor: 'pointer' }}
            >
              <Save size={15} /> {busyKey === 'save-roles' ? 'Guardando...' : !selectedRoleEntry?.hasTemplate ? 'Crear y Guardar Plantilla' : 'Guardar Plantilla de Rol'}
            </button>
          </div>

          {selectedRoleEntry && !selectedRoleEntry.hasTemplate && (
            <div
              style={{
                padding: '10px 12px',
                borderRadius: '10px',
                border: '1px solid #FCD34D',
                backgroundColor: '#FFFBEB',
                color: '#78350F',
                fontSize: '0.79rem',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: '8px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                {selectedRoleEntry.isCanonicalOperational ? (
                  <Sparkles size={15} style={{ color: '#B45309', flexShrink: 0 }} />
                ) : (
                  <AlertCircle size={15} style={{ color: '#B45309', flexShrink: 0 }} />
                )}
                <span>
                  {selectedRoleEntry.isCanonicalOperational
                    ? `Sugerencia canónica · sin guardar en BD (${selectedRoleEntry.suggestedPermissions.length} permisos mínimos precargados).`
                    : 'Cargo en uso sin plantilla parametrizada aún en Gobernanza.'}
                  {selectedRoleEntry.rawVariants.length > 0 && (
                    <> Variantes agrupadas: <strong>{selectedRoleEntry.rawVariants.join(', ')}</strong>.</>
                  )}
                </span>
              </div>
              <span style={{ fontWeight: 700, fontSize: '0.74rem' }}>
                {selectedRoleEntry.activeProfilesCount} cuentas · {selectedRoleEntry.activeCollaboratorsCount} colab.
              </span>
            </div>
          )}

          {creatingRole && (
            <form onSubmit={handleCreateRoleTemplate} style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '10px', borderRadius: '10px', backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}>
              <input
                type="text"
                value={newRoleName}
                onChange={(e) => setNewRoleName(e.target.value)}
                placeholder="Nombre del nuevo rol (ej: AUXILIAR CONTABLE)"
                style={{ flex: 1, padding: '7px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.82rem' }}
              />
              <button type="submit" disabled={busyKey === 'create-role'} style={{ padding: '7px 14px', borderRadius: '8px', border: 'none', backgroundColor: '#0D7A57', color: '#FFFFFF', fontSize: '0.8rem', fontWeight: 700, cursor: 'pointer' }}>
                Crear
              </button>
              <button type="button" onClick={() => setCreatingRole(false)} style={{ padding: '7px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', backgroundColor: '#FFFFFF', fontSize: '0.8rem', cursor: 'pointer' }}>
                Cancelar
              </button>
            </form>
          )}

          <PermissionMatrixEditor
            mode="role"
            roleValue={selectedRoleValue}
            permissions={draftRolePerms}
            rolesConfig={systemRoles}
            onChange={setDraftRolePerms}
          />
        </div>
      )}

      {/* Modal Matriz de Permisos por Colaborador */}
      {editingUserMatrix && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 9999, backgroundColor: 'rgba(15, 23, 42, 0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px' }}>
          <div style={{ backgroundColor: '#F8FAFC', borderRadius: '16px', width: '100%', maxWidth: '880px', maxHeight: '90vh', display: 'flex', flexDirection: 'column', overflow: 'hidden', boxShadow: '0 24px 48px rgba(0,0,0,0.25)' }}>
            <div style={{ padding: '14px 18px', backgroundColor: '#FFFFFF', borderBottom: '1px solid #E2E8F0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 800, color: '#0F172A' }}>
                  Matriz de Permisos — {editingUserMatrix.contact_name}
                </h3>
                <div style={{ fontSize: '0.76rem', color: '#64748B' }}>
                  Rol base: <strong>{editingUserMatrix.profile_role}</strong> · Las filas modificadas quedan marcadas como Personalizado.
                </div>
              </div>
              <button type="button" onClick={() => setEditingUserMatrix(null)} style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#64748B' }}>
                <X size={20} />
              </button>
            </div>

            <div style={{ padding: '16px', overflowY: 'auto', flex: 1 }}>
              <PermissionMatrixEditor
                mode="user"
                roleValue={editingUserMatrix.profile_role}
                permissions={draftUserPerms}
                rolesConfig={systemRoles}
                onChange={setDraftUserPerms}
              />
            </div>

            <div style={{ padding: '12px 18px', backgroundColor: '#FFFFFF', borderTop: '1px solid #E2E8F0', display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button type="button" onClick={() => setEditingUserMatrix(null)} style={{ padding: '8px 14px', borderRadius: '8px', border: '1px solid #CBD5E1', backgroundColor: '#FFFFFF', fontSize: '0.82rem', fontWeight: 700, cursor: 'pointer' }}>
                Cancelar
              </button>
              <button
                type="button"
                disabled={busyKey === `perms-${editingUserMatrix.profile_id}`}
                onClick={handleSaveUserMatrix}
                style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '8px 16px', borderRadius: '8px', border: 'none', backgroundColor: '#0D7A57', color: '#FFFFFF', fontSize: '0.82rem', fontWeight: 800, cursor: 'pointer' }}
              >
                <Save size={15} /> {busyKey === `perms-${editingUserMatrix.profile_id}` ? 'Guardando...' : 'Guardar Permisos'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Aprobar Pendiente */}
      {approvingCol && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 9999, backgroundColor: 'rgba(15, 23, 42, 0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px' }}>
          <form onSubmit={handleApproveSubmit} style={{ backgroundColor: '#FFFFFF', borderRadius: '16px', width: '100%', maxWidth: '420px', padding: '20px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 800 }}>Aprobar Acceso: {approvingCol.contact_name}</h3>
            <div>
              <label style={{ display: 'block', fontSize: '0.76rem', fontWeight: 700, marginBottom: '4px' }}>Correo de acceso *</label>
              <input type="email" required value={approveEmail} onChange={(e) => setApproveEmail(e.target.value)} style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.84rem' }} />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '0.76rem', fontWeight: 700, marginBottom: '4px' }}>Contraseña inicial (vacío = automática)</label>
              <input type="text" value={approvePassword} onChange={(e) => setApprovePassword(e.target.value)} placeholder="Opcional" style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.84rem' }} />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px' }}>
              <button type="button" onClick={() => setApprovingCol(null)} style={{ padding: '8px 12px', borderRadius: '8px', border: '1px solid #CBD5E1', backgroundColor: '#FFFFFF', fontWeight: 700, cursor: 'pointer' }}>Cancelar</button>
              <button type="submit" disabled={busyKey === `approve-${approvingCol.id}`} style={{ padding: '8px 14px', borderRadius: '8px', border: 'none', backgroundColor: '#0D7A57', color: '#FFFFFF', fontWeight: 800, cursor: 'pointer' }}>Crear Acceso</button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Resetear Contraseña */}
      {resettingUser && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 9999, backgroundColor: 'rgba(15, 23, 42, 0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px' }}>
          <form onSubmit={handleResetPasswordSubmit} style={{ backgroundColor: '#FFFFFF', borderRadius: '16px', width: '100%', maxWidth: '420px', padding: '20px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 800 }}>Restablecer Contraseña</h3>
              <button type="button" onClick={() => setResettingUser(null)} style={{ border: 'none', background: 'none', cursor: 'pointer' }}><X size={18} /></button>
            </div>
            <p style={{ margin: 0, fontSize: '0.8rem', color: '#475569' }}>
              Usuario: <strong>{resettingUser.contact_name}</strong> ({resettingUser.email})
            </p>
            <div>
              <label style={{ display: 'block', fontSize: '0.76rem', fontWeight: 700, marginBottom: '4px' }}>Nueva contraseña (vacío = automática segura)</label>
              <div style={{ position: 'relative' }}>
                <input
                  type={showResetPassword ? 'text' : 'password'}
                  value={resetPasswordInput}
                  onChange={(e) => setResetPasswordInput(e.target.value)}
                  placeholder="Dejar vacío para generar aleatoria"
                  style={{ width: '100%', padding: '8px 34px 8px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.84rem' }}
                />
                <button type="button" onClick={() => setShowResetPassword((v) => !v)} style={{ position: 'absolute', right: '8px', top: '50%', transform: 'translateY(-50%)', border: 'none', background: 'none', cursor: 'pointer', color: '#64748B' }}>
                  {showResetPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px' }}>
              <button type="button" onClick={() => setResettingUser(null)} style={{ padding: '8px 12px', borderRadius: '8px', border: '1px solid #CBD5E1', backgroundColor: '#FFFFFF', fontWeight: 700, cursor: 'pointer' }}>Cancelar</button>
              <button type="submit" disabled={busyKey === `reset-${resettingUser.profile_id}`} style={{ padding: '8px 14px', borderRadius: '8px', border: 'none', backgroundColor: '#0D7A57', color: '#FFFFFF', fontWeight: 800, cursor: 'pointer' }}>Restablecer</button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Credenciales Generadas (Copiar / WhatsApp) */}
      {credentialsResult && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 9999, backgroundColor: 'rgba(15, 23, 42, 0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px' }}>
          <div style={{ backgroundColor: '#FFFFFF', borderRadius: '16px', width: '100%', maxWidth: '440px', padding: '20px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 800, color: '#065F46' }}>Credenciales Listas — {credentialsResult.name}</h3>
            <div style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: '10px', padding: '12px', fontSize: '0.82rem', display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <div><strong>Usuario:</strong> {credentialsResult.email}</div>
              <div><strong>Contraseña:</strong> <code>{credentialsResult.password}</code></div>
            </div>
            <div style={{ display: 'flex', gap: '8px' }}>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(credentialsResult.messageText);
                  setCopiedCreds(true);
                  setTimeout(() => setCopiedCreds(false), 2500);
                }}
                style={{ flex: 1, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '5px', padding: '9px', borderRadius: '10px', border: '1px solid #CBD5E1', backgroundColor: '#FFFFFF', fontWeight: 700, fontSize: '0.8rem', cursor: 'pointer' }}
              >
                {copiedCreds ? <Check size={14} /> : <Copy size={14} />} {copiedCreds ? 'Copiado' : 'Copiar Mensaje'}
              </button>
              <a
                href={getWhatsAppUrl(credentialsResult.phone, credentialsResult.messageText)}
                target="_blank"
                rel="noopener noreferrer"
                style={{ flex: 1, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '5px', padding: '9px', borderRadius: '10px', border: 'none', backgroundColor: '#25D366', color: '#FFFFFF', fontWeight: 800, fontSize: '0.8rem', textDecoration: 'none' }}
              >
                <Share2 size={14} /> Enviar WhatsApp
              </a>
            </div>
            <button type="button" onClick={() => setCredentialsResult(null)} style={{ padding: '8px', borderRadius: '8px', border: 'none', backgroundColor: '#0F172A', color: '#FFFFFF', fontWeight: 700, cursor: 'pointer' }}>Cerrar</button>
          </div>
        </div>
      )}
    </div>
  );
}
