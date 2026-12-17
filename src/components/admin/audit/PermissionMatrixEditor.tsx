'use client';

import React, { useMemo } from 'react';
import { Lock, RotateCcw, ShieldAlert, ShieldCheck, Info } from 'lucide-react';
import type { RoleConfigLike } from '@/lib/auth/permissionUtils';
import {
  PERMISSION_MATRIX_ROWS,
  applyMatrixRowChange,
  applyRoleTemplateMatrixChange,
  evaluateMatrixRow,
  extractPassthroughTokens,
  hasWildcardPermission,
  resetMatrixRowToRole,
  type MatrixAccessLevel,
  type MatrixRowDefinition,
} from '@/lib/audit/permissionMatrixModel';

interface PermissionMatrixEditorProps {
  mode: 'user' | 'role';
  roleValue: string;
  permissions: string[];
  rolesConfig: RoleConfigLike[];
  onChange: (nextPermissions: string[]) => void;
}

export function PermissionMatrixEditor({
  mode,
  roleValue,
  permissions,
  rolesConfig,
  onChange,
}: PermissionMatrixEditorProps) {
  const isCoreAdminRole = ['admin', 'sys_admin'].includes(String(roleValue || '').trim().toLowerCase());
  const hasWildcard = hasWildcardPermission(permissions);
  const passthroughTokens = useMemo(() => extractPassthroughTokens(permissions), [permissions]);

  const areas = useMemo(() => {
    const map = new Map<string, MatrixRowDefinition[]>();
    for (const row of PERMISSION_MATRIX_ROWS) {
      if (!map.has(row.area)) map.set(row.area, []);
      map.get(row.area)!.push(row);
    }
    return Array.from(map.entries());
  }, []);

  const handleRowLevelChange = (row: MatrixRowDefinition, nextLevel: MatrixAccessLevel, nextSubScopes?: string[]) => {
    if (isCoreAdminRole) return;
    if (mode === 'user') {
      const updated = applyMatrixRowChange({
        currentCustomPerms: permissions,
        role: roleValue,
        rolesConfig,
        row,
        nextLevel,
        nextSubScopes,
      });
      onChange(updated);
    } else {
      const updated = applyRoleTemplateMatrixChange({
        currentRolePerms: permissions,
        row,
        nextLevel,
        nextSubScopes,
      });
      onChange(updated);
    }
  };

  const handleResetRow = (row: MatrixRowDefinition) => {
    if (mode !== 'user' || isCoreAdminRole) return;
    onChange(
      resetMatrixRowToRole({
        currentCustomPerms: permissions,
        role: roleValue,
        rolesConfig,
        row,
      })
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      {isCoreAdminRole && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '10px 12px', borderRadius: '10px', backgroundColor: '#ECFDF5', border: '1px solid #A7F3D0', color: '#065F46', fontSize: '0.8rem', fontWeight: 600 }}>
          <ShieldCheck size={16} />
          <span>
            El rol <strong>{roleValue}</strong> tiene acceso total administrativo del sistema. Para restringir módulos, cambia primero el rol del colaborador.
          </span>
        </div>
      )}

      {!isCoreAdminRole && hasWildcard && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '10px 12px', borderRadius: '10px', backgroundColor: '#FFFBEB', border: '1px solid #FDE68A', color: '#92400E', fontSize: '0.78rem', fontWeight: 600 }}>
          <ShieldAlert size={16} />
          <span>
            Acceso total comodín (<code>*</code>) activo — al editar cualquier fila se materializará a permisos explícitos por módulo.
          </span>
        </div>
      )}

      {areas.map(([areaName, rows]) => (
        <div key={areaName} style={{ border: '1px solid #E2E8F0', borderRadius: '12px', overflow: 'hidden', backgroundColor: '#FFFFFF' }}>
          <div style={{ padding: '8px 12px', backgroundColor: '#F8FAFC', borderBottom: '1px solid #E2E8F0', fontSize: '0.78rem', fontWeight: 800, color: '#0F172A' }}>
            {areaName}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            {rows.map((row, idx) => {
              const evalState =
                mode === 'user'
                  ? evaluateMatrixRow(row, { role: roleValue, custom_permissions: permissions }, rolesConfig)
                  : evaluateMatrixRow(row, { role: isCoreAdminRole ? roleValue : '__TEMPLATE__', custom_permissions: permissions }, []);

              const isDisabled = isCoreAdminRole || row.kind === 'sysadmin_only';

              return (
                <div
                  key={row.id}
                  style={{
                    padding: '10px 12px',
                    borderTop: idx > 0 ? '1px solid #F1F5F9' : 'none',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '8px',
                    backgroundColor: mode === 'user' && evalState.isCustomized ? '#F8FAFF' : '#FFFFFF',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
                    <div style={{ minWidth: '220px', flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                        <span style={{ fontSize: '0.84rem', fontWeight: 700, color: '#0F172A' }}>{row.label}</span>
                        {mode === 'user' && evalState.isCustomized && !isCoreAdminRole && (
                          <span style={{ fontSize: '0.68rem', fontWeight: 700, padding: '1px 6px', borderRadius: '9999px', backgroundColor: '#DBEAFE', color: '#1D4ED8' }}>
                            Personalizado
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: '0.73rem', color: '#64748B' }}>{row.description}</div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      {row.kind === 'sysadmin_only' ? (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '4px 10px', borderRadius: '8px', backgroundColor: '#F1F5F9', color: '#475569', fontSize: '0.74rem', fontWeight: 700 }}>
                          <Lock size={12} /> Exclusivo SysAdmin
                        </span>
                      ) : row.kind === 'view_edit' ? (
                        <div style={{ display: 'inline-flex', borderRadius: '8px', border: '1px solid #CBD5E1', overflow: 'hidden', opacity: isDisabled ? 0.65 : 1 }}>
                          {([
                            { val: 'none', label: 'Sin acceso', activeBg: '#334155' },
                            { val: 'view', label: 'Ver', activeBg: '#0284C7' },
                            { val: 'edit', label: 'Editar', activeBg: '#0D7A57' },
                          ] as const).map((opt) => {
                            const active = evalState.level === opt.val;
                            return (
                              <button
                                key={opt.val}
                                type="button"
                                disabled={isDisabled}
                                onClick={() => handleRowLevelChange(row, opt.val)}
                                style={{
                                  border: 'none',
                                  padding: '5px 10px',
                                  fontSize: '0.74rem',
                                  fontWeight: 700,
                                  cursor: isDisabled ? 'not-allowed' : 'pointer',
                                  backgroundColor: active ? opt.activeBg : '#FFFFFF',
                                  color: active ? '#FFFFFF' : '#475569',
                                }}
                              >
                                {opt.label}
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <div style={{ display: 'inline-flex', borderRadius: '8px', border: '1px solid #CBD5E1', overflow: 'hidden', opacity: isDisabled ? 0.65 : 1 }}>
                          {([
                            { val: 'none', label: 'Sin acceso', activeBg: '#334155' },
                            { val: 'access', label: 'Acceso', activeBg: '#0D7A57' },
                          ] as const).map((opt) => {
                            const active = evalState.level === opt.val;
                            return (
                              <button
                                key={opt.val}
                                type="button"
                                disabled={isDisabled}
                                onClick={() => {
                                  const defaultScopes = opt.val === 'access' && row.subScopes ? row.subScopes.map((s) => s.id) : [];
                                  handleRowLevelChange(row, opt.val, defaultScopes);
                                }}
                                style={{
                                  border: 'none',
                                  padding: '5px 10px',
                                  fontSize: '0.74rem',
                                  fontWeight: 700,
                                  cursor: isDisabled ? 'not-allowed' : 'pointer',
                                  backgroundColor: active ? opt.activeBg : '#FFFFFF',
                                  color: active ? '#FFFFFF' : '#475569',
                                }}
                              >
                                {opt.label}
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {mode === 'user' && evalState.isCustomized && !isCoreAdminRole && row.kind !== 'sysadmin_only' && (
                        <button
                          type="button"
                          onClick={() => handleResetRow(row)}
                          title="Volver al permiso del Rol base"
                          style={{ border: '1px solid #CBD5E1', backgroundColor: '#FFFFFF', borderRadius: '6px', padding: '5px', cursor: 'pointer', color: '#475569', display: 'inline-flex', alignItems: 'center' }}
                        >
                          <RotateCcw size={13} />
                        </button>
                      )}
                    </div>
                  </div>

                  {row.subScopes && row.subScopes.length > 0 && evalState.level === 'access' && !isCoreAdminRole && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '5px', paddingLeft: '4px' }}>
                      {row.subScopes.map((scope) => {
                        const selected = evalState.activeSubScopes.includes(scope.id);
                        return (
                          <button
                            key={scope.id}
                            type="button"
                            onClick={() => {
                              const nextScopes = selected
                                ? evalState.activeSubScopes.filter((s) => s !== scope.id)
                                : [...evalState.activeSubScopes, scope.id];
                              handleRowLevelChange(row, nextScopes.length === 0 ? 'none' : 'access', nextScopes);
                            }}
                            style={{
                              padding: '2px 8px',
                              borderRadius: '9999px',
                              fontSize: '0.7rem',
                              fontWeight: 700,
                              cursor: 'pointer',
                              border: selected ? '1px solid #0D7A57' : '1px dashed #CBD5E1',
                              backgroundColor: selected ? '#ECFDF5' : '#FFFFFF',
                              color: selected ? '#065F46' : '#64748B',
                            }}
                          >
                            {selected ? '✓ ' : '+ '}
                            {scope.label}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ))}

      {passthroughTokens.length > 0 && (
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', padding: '8px 12px', borderRadius: '8px', backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0', fontSize: '0.72rem', color: '#475569' }}>
          <Info size={14} style={{ flexShrink: 0, marginTop: '2px' }} />
          <div>
            <strong>Tokens heredados / temporales preservados:</strong>{' '}
            {passthroughTokens.map((t) => (
              <code key={t} style={{ marginRight: '6px', backgroundColor: '#E2E8F0', padding: '1px 5px', borderRadius: '4px' }}>
                {t}
              </code>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
