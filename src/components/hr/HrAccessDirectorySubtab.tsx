'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, KeyRound, Search, Shield, Users, AlertCircle, Link2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { parseSystemRolesSetting, type SystemRoleConfig } from '@/lib/audit/governancePolicy';
import { PermissionMatrixEditor } from '@/components/admin/audit/PermissionMatrixEditor';
import { RbacGuideCollapsible } from '@/components/admin/audit/RbacGuideCollapsible';
import { formatHrRoleLabel } from '@/lib/hr/hrUiLabels';
import {
  buildRoleTemplateCatalog,
  extractDiscoveredRoleUsages,
  type DiscoveredRoleUsage,
} from '@/lib/audit/roleTemplateCatalog';
import { RoleTemplateCombobox } from '@/components/admin/audit/RoleTemplateCombobox';

interface AccessDirectoryRow {
  collaboratorId: string;
  contactName: string;
  hrRole: string;
  email: string;
  employmentStatus: string;
  profileId: string | null;
  profileEmail: string | null;
  profileRole: string | null;
  isActive: boolean;
  customPermissionsCount: number;
}

interface Props {
  onNotify: (msg: string, type?: 'success' | 'error' | 'warning') => void;
}

export default function HrAccessDirectorySubtab({ onNotify }: Props) {
  const [viewMode, setViewMode] = useState<'directory' | 'templates'>('directory');
  const [loading, setLoading] = useState<boolean>(true);
  const [rows, setRows] = useState<AccessDirectoryRow[]>([]);
  const [rolesConfig, setRolesConfig] = useState<SystemRoleConfig[]>([]);
  const [discoveredUsages, setDiscoveredUsages] = useState<DiscoveredRoleUsage[]>([]);
  const [search, setSearch] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'no_access' | 'custom'>('all');
  const [selectedRoleTemplate, setSelectedRoleTemplate] = useState<string>('COMPRADOR');
  const [linking, setLinking] = useState<boolean>(false);

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      const [collabRes, profRes, settingRes] = await Promise.all([
        supabase
          .from('collaborators')
          .select('id, contact_name, role, email, employment_status')
          .order('contact_name', { ascending: true }),
        supabase
          .from('profiles')
          .select('id, collaborator_id, email, role, is_active, custom_permissions')
          .or('collaborator_id.not.is.null,role.not.in.(b2b_client,b2c_client,client)'),
        supabase
          .from('app_settings')
          .select('value')
          .eq('key', 'system_roles')
          .maybeSingle(),
      ]);

      const parsedRoles = parseSystemRolesSetting(settingRes.data?.value);
      setRolesConfig(parsedRoles);
      setDiscoveredUsages(
        extractDiscoveredRoleUsages({
          profiles: profRes.data || [],
          collaborators: collabRes.data || [],
          configuredRoleValues: parsedRoles.map((r) => String(r?.value || '')),
        })
      );
      if (parsedRoles.length > 0) {
        setSelectedRoleTemplate((prev) =>
          parsedRoles.some((r) => r.value === prev) ? prev : parsedRoles[0].value
        );
      }

      const profByCollab = new Map<
        string,
        { id: string; email: string | null; role: string | null; is_active: boolean | null; custom_permissions: string[] | null }
      >();
      for (const p of profRes.data || []) {
        if (p.collaborator_id) {
          profByCollab.set(p.collaborator_id, p);
        }
      }

      const mapped: AccessDirectoryRow[] = (collabRes.data || [])
        .filter((c) => c.employment_status !== 'retirado')
        .map((c) => {
          const prof = profByCollab.get(c.id);
          return {
            collaboratorId: c.id,
            contactName: String(c.contact_name || 'Sin nombre'),
            hrRole: String(c.role || ''),
            email: String(c.email || ''),
            employmentStatus: String(c.employment_status || 'activo'),
            profileId: prof?.id || null,
            profileEmail: prof?.email || null,
            profileRole: prof?.role || null,
            isActive: prof ? prof.is_active !== false : false,
            customPermissionsCount: Array.isArray(prof?.custom_permissions) ? prof.custom_permissions.length : 0,
          };
        });
      setRows(mapped);
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : 'Error cargando directorio de accesos', 'error');
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleLinkOrphans = async () => {
    if (linking) return;
    setLinking(true);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData?.session?.access_token;
      const res = await fetch('/api/hr/day-zero/link-profiles', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ autoLink: true }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'No se pudieron vincular perfiles huérfanos');
      }
      onNotify(`Perfiles vinculados automáticamente por correo: ${Number(json.linkedCount || 0)}`, 'success');
      await loadData();
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : 'Error vinculando perfiles', 'error');
    } finally {
      setLinking(false);
    }
  };

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (statusFilter === 'active' && !r.profileId) return false;
      if (statusFilter === 'no_access' && r.profileId) return false;
      if (statusFilter === 'custom' && r.customPermissionsCount === 0) return false;
      if (!q) return true;
      return (
        r.contactName.toLowerCase().includes(q) ||
        r.hrRole.toLowerCase().includes(q) ||
        r.email.toLowerCase().includes(q) ||
        (r.profileEmail || '').toLowerCase().includes(q)
      );
    });
  }, [rows, search, statusFilter]);

  const roleCatalog = useMemo(
    () =>
      buildRoleTemplateCatalog({
        systemRoles: rolesConfig,
        discoveredUsages,
        includeUnconfigured: false,
        includeCanonicalFallback: false,
      }),
    [rolesConfig, discoveredUsages]
  );

  const selectedTemplateObj = useMemo(
    () => rolesConfig.find((r) => r.value === selectedRoleTemplate) || null,
    [rolesConfig, selectedRoleTemplate]
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
      {/* Cabecera espejo */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '10px',
          padding: '12px 14px',
          borderRadius: '10px',
          border: '1px solid #E2E8F0',
          backgroundColor: '#FFFFFF',
        }}
      >
        <div>
          <h3 style={{ margin: 0, fontSize: '0.96rem', fontWeight: 800, color: '#0F172A' }}>
            Accesos y Permisos del Equipo (Espejo Gobernanza)
          </h3>
          <p style={{ margin: '2px 0 0 0', fontSize: '0.77rem', color: '#475569' }}>
            Gestiona cuentas desde la ficha de cada colaborador en Equipo y consulta aquí los perfiles maestros parametrizados en Gobernanza.
          </p>
        </div>

        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
          <RbacGuideCollapsible context="hr" />
          <button
            type="button"
            onClick={() => setViewMode('directory')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '7px 12px',
              borderRadius: '8px',
              border: '1px solid #CBD5E1',
              backgroundColor: viewMode === 'directory' ? '#0F172A' : '#FFFFFF',
              color: viewMode === 'directory' ? '#FFFFFF' : '#0F172A',
              fontSize: '0.78rem',
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            <Users size={14} /> Directorio ({rows.length})
          </button>
          <button
            type="button"
            onClick={() => setViewMode('templates')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '7px 12px',
              borderRadius: '8px',
              border: '1px solid #CBD5E1',
              backgroundColor: viewMode === 'templates' ? '#0F172A' : '#FFFFFF',
              color: viewMode === 'templates' ? '#FFFFFF' : '#0F172A',
              fontSize: '0.78rem',
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            <Shield size={14} /> Catálogo de Perfiles ({rolesConfig.length})
          </button>
        </div>
      </div>

      {viewMode === 'directory' ? (
        <div
          style={{
            border: '1px solid #E2E8F0',
            borderRadius: '10px',
            backgroundColor: '#FFFFFF',
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              padding: '10px 12px',
              backgroundColor: '#F8FAFC',
              borderBottom: '1px solid #E2E8F0',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '8px',
            }}
          >
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center', flex: '1 1 320px' }}>
              <div style={{ position: 'relative', flex: '1 1 220px', maxWidth: '320px' }}>
                <Search size={14} style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: '#64748B' }} />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Buscar colaborador, cargo o correo..."
                  style={{
                    width: '100%',
                    padding: '6px 10px 6px 30px',
                    borderRadius: '7px',
                    border: '1px solid #CBD5E1',
                    fontSize: '0.78rem',
                  }}
                />
              </div>
              {(['all', 'active', 'no_access', 'custom'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setStatusFilter(f)}
                  style={{
                    padding: '5px 10px',
                    borderRadius: '999px',
                    border: `1px solid ${statusFilter === f ? '#0F766E' : '#CBD5E1'}`,
                    backgroundColor: statusFilter === f ? '#F0FDFA' : '#FFFFFF',
                    color: statusFilter === f ? '#065F46' : '#475569',
                    fontSize: '0.73rem',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  {f === 'all' ? 'Todos' : f === 'active' ? 'Con cuenta' : f === 'no_access' ? 'Sin acceso' : 'Con excepciones'}
                </button>
              ))}
            </div>

            <button
              type="button"
              disabled={linking}
              onClick={() => void handleLinkOrphans()}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '6px 11px',
                borderRadius: '7px',
                border: '1px solid #0F766E',
                backgroundColor: '#FFFFFF',
                color: '#0F766E',
                fontSize: '0.75rem',
                fontWeight: 700,
                cursor: linking ? 'not-allowed' : 'pointer',
              }}
            >
              <Link2 size={13} />
              {linking ? 'Vinculando...' : 'Vincular Huérfanos por Correo'}
            </button>
          </div>

          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.79rem' }}>
              <thead>
                <tr style={{ backgroundColor: '#F8FAFC', borderBottom: '1px solid #E2E8F0', color: '#475569', textAlign: 'left' }}>
                  <th style={{ padding: '9px 12px' }}>Colaborador</th>
                  <th style={{ padding: '9px 12px' }}>Cargo Contractual</th>
                  <th style={{ padding: '9px 12px' }}>Perfil Sistema</th>
                  <th style={{ padding: '9px 12px' }}>Correo Acceso</th>
                  <th style={{ padding: '9px 12px' }}>Estado</th>
                  <th style={{ padding: '9px 12px' }}>Permisos</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={6} style={{ padding: '20px', textAlign: 'center', color: '#64748B' }}>
                      Cargando directorio...
                    </td>
                  </tr>
                ) : filteredRows.length === 0 ? (
                  <tr>
                    <td colSpan={6} style={{ padding: '20px', textAlign: 'center', color: '#64748B' }}>
                      Sin colaboradores para este filtro.
                    </td>
                  </tr>
                ) : (
                  filteredRows.map((row) => (
                    <tr key={row.collaboratorId} style={{ borderTop: '1px solid #F1F5F9' }}>
                      <td style={{ padding: '8px 12px', fontWeight: 700, color: '#0F172A' }}>{row.contactName}</td>
                      <td style={{ padding: '8px 12px', color: '#475569' }}>{formatHrRoleLabel(row.hrRole)}</td>
                      <td style={{ padding: '8px 12px', color: '#0F172A', fontWeight: 600 }}>
                        {row.profileRole ? formatHrRoleLabel(row.profileRole) : '—'}
                      </td>
                      <td style={{ padding: '8px 12px', color: '#475569' }}>{row.profileEmail || row.email || 'Sin correo'}</td>
                      <td style={{ padding: '8px 12px' }}>
                        {row.profileId ? (
                          <span
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                              padding: '2px 8px',
                              borderRadius: '999px',
                              fontSize: '0.7rem',
                              fontWeight: 700,
                              backgroundColor: row.isActive ? '#ECFDF5' : '#FEF2F2',
                              color: row.isActive ? '#065F46' : '#B91C1C',
                            }}
                          >
                            <CheckCircle2 size={11} />
                            {row.isActive ? 'Activa' : 'Suspendida'}
                          </span>
                        ) : (
                          <span
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                              padding: '2px 8px',
                              borderRadius: '999px',
                              fontSize: '0.7rem',
                              fontWeight: 700,
                              backgroundColor: '#F1F5F9',
                              color: '#475569',
                            }}
                          >
                            <AlertCircle size={11} />
                            Sin cuenta
                          </span>
                        )}
                      </td>
                      <td style={{ padding: '8px 12px', fontVariantNumeric: 'tabular-nums' }}>
                        {!row.profileId ? (
                          <span style={{ color: '#94A3B8' }}>—</span>
                        ) : row.customPermissionsCount > 0 ? (
                          <span
                            style={{
                              padding: '2px 8px',
                              borderRadius: '999px',
                              fontSize: '0.7rem',
                              fontWeight: 700,
                              backgroundColor: '#FFFBEB',
                              color: '#B45309',
                              border: '1px solid #FDE68A',
                            }}
                          >
                            Plantilla + {row.customPermissionsCount} excepc.
                          </span>
                        ) : (
                          <span style={{ fontSize: '0.72rem', color: '#0F766E', fontWeight: 600 }}>Plantilla limpia</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div
          style={{
            border: '1px solid #E2E8F0',
            borderRadius: '10px',
            backgroundColor: '#FFFFFF',
            padding: '14px',
            display: 'flex',
            flexDirection: 'column',
            gap: '12px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <KeyRound size={15} color="#0F766E" />
              <span style={{ fontSize: '0.84rem', fontWeight: 800, color: '#0F172A' }}>
                Vista Espejo de Plantilla (Solo Lectura — Editado en /admin/audit)
              </span>
            </div>
            <RoleTemplateCombobox
              entries={roleCatalog}
              selectedValue={selectedRoleTemplate}
              onSelect={(entry) => setSelectedRoleTemplate(entry.value)}
              emptyHint="Sin coincidencias en las plantillas oficiales vigentes."
            />
          </div>

          {selectedTemplateObj && (
            <PermissionMatrixEditor
              mode="readonly"
              roleValue={selectedTemplateObj.value}
              permissions={selectedTemplateObj.permissions || []}
              rolesConfig={rolesConfig}
            />
          )}
        </div>
      )}
    </div>
  );
}
