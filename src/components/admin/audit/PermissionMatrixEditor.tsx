'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Clock,
  Compass,
  Filter,
  Lock,
  RotateCcw,
  Send,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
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
  type SubprocessAccessLevel,
} from '@/lib/audit/permissionMatrixModel';
import { resolveEffectiveNavItems } from '@/lib/audit/effectiveNav';
import { formatBogotaDate } from '@/lib/dateUtils';

export interface PendingRbacExceptionSummary {
  id: string;
  expiresAtIso?: string | null;
  reason: string;
  diffItems: Array<{ rowId: string; toLevel: string }>;
}

export interface PermissionMatrixEditorProps {
  mode: 'user' | 'role' | 'request' | 'readonly';
  roleValue: string;
  permissions: string[];
  rolesConfig: RoleConfigLike[];
  onChange?: (nextPermissions: string[]) => void;
  pendingException?: PendingRbacExceptionSummary | null;
  onSubmitRequest?: (payload: {
    nextPermissions: string[];
    reason: string;
    expiresAtIso: string | null;
  }) => Promise<void>;
}

const LEVEL_LABELS: Record<MatrixAccessLevel, string> = {
  none: 'Sin acceso',
  view: 'Revisar',
  edit: 'Operar',
  approve: 'Aprobar',
  access: 'Activo',
};

const SUBPROCESS_LEVEL_LABELS: Record<SubprocessAccessLevel, string> = {
  none: 'Sin acceso',
  view: 'Consultar',
  edit: 'Editar',
};

function getAllowedLevels(kind: MatrixRowDefinition['kind']): MatrixAccessLevel[] {
  if (kind === 'view_edit_approve') return ['none', 'view', 'edit', 'approve'];
  if (kind === 'view_edit') return ['none', 'view', 'edit'];
  if (kind === 'toggle' || kind === 'subprocesses_view_edit') return ['none', 'access'];
  return ['none', 'access'];
}

export function PermissionMatrixEditor({
  mode,
  roleValue,
  permissions,
  rolesConfig,
  onChange,
  pendingException,
  onSubmitRequest,
}: PermissionMatrixEditorProps) {
  const isCoreAdminRole = ['admin', 'sys_admin'].includes(String(roleValue || '').trim().toLowerCase());
  const isReadOnly = mode === 'readonly';

  const [draftPerms, setDraftPerms] = useState<string[]>(permissions);
  const [selectedArea, setSelectedArea] = useState<string>('ALL');
  const [onlyActive, setOnlyActive] = useState<boolean>(false);
  const [requestReason, setRequestReason] = useState<string>('');
  const [expiryDate, setExpiryDate] = useState<string>('');
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [submitErr, setSubmitErr] = useState<string | null>(null);

  useEffect(() => {
    setDraftPerms(permissions);
  }, [permissions, roleValue, mode]);

  const effectivePerms = mode === 'request' ? draftPerms : permissions;
  const hasWildcard = hasWildcardPermission(effectivePerms);
  const passthroughTokens = useMemo(() => extractPassthroughTokens(effectivePerms), [effectivePerms]);

  const pendingRowIds = useMemo(() => {
    const set = new Set<string>();
    if (pendingException?.diffItems) {
      for (const item of pendingException.diffItems) {
        if (item.rowId) set.add(item.rowId);
      }
    }
    return set;
  }, [pendingException]);

  const evaluatedByRowId = useMemo(() => {
    const map = new Map<string, ReturnType<typeof evaluateMatrixRow>>();
    for (const row of PERMISSION_MATRIX_ROWS) {
      const state =
        mode === 'role' || mode === 'readonly'
          ? evaluateMatrixRow(
              row,
              { role: isCoreAdminRole ? roleValue : '__TEMPLATE__', custom_permissions: effectivePerms },
              [],
              pendingRowIds
            )
          : evaluateMatrixRow(
              row,
              { role: roleValue, custom_permissions: effectivePerms },
              rolesConfig,
              pendingRowIds
            );
      map.set(row.id, state);
    }
    return map;
  }, [mode, isCoreAdminRole, roleValue, effectivePerms, rolesConfig, pendingRowIds]);

  const areasSummary = useMemo(() => {
    const map = new Map<string, { rows: MatrixRowDefinition[]; activeCount: number }>();
    for (const row of PERMISSION_MATRIX_ROWS) {
      if (!map.has(row.area)) map.set(row.area, { rows: [], activeCount: 0 });
      const entry = map.get(row.area)!;
      entry.rows.push(row);
      const evalState = evaluatedByRowId.get(row.id);
      if (evalState && evalState.level !== 'none') entry.activeCount += 1;
    }
    return Array.from(map.entries());
  }, [evaluatedByRowId]);

  const totalActiveCount = useMemo(
    () => areasSummary.reduce((acc, [, info]) => acc + info.activeCount, 0),
    [areasSummary]
  );

  const visibleAreas = useMemo(() => {
    return areasSummary
      .filter(([areaName]) => selectedArea === 'ALL' || areaName === selectedArea)
      .map(([areaName, info]) => ({
        areaName,
        rows: onlyActive
          ? info.rows.filter((r) => (evaluatedByRowId.get(r.id)?.level || 'none') !== 'none')
          : info.rows,
      }))
      .filter((a) => a.rows.length > 0);
  }, [areasSummary, selectedArea, onlyActive, evaluatedByRowId]);

  const effectiveNavItems = useMemo(() => {
    if (mode === 'role' || mode === 'readonly') {
      return resolveEffectiveNavItems(
        { role: isCoreAdminRole ? roleValue : '__TEMPLATE__', custom_permissions: effectivePerms },
        []
      );
    }
    return resolveEffectiveNavItems({ role: roleValue, custom_permissions: effectivePerms }, rolesConfig);
  }, [mode, isCoreAdminRole, roleValue, effectivePerms, rolesConfig]);

  const isRequestDirty = useMemo(() => {
    if (mode !== 'request') return false;
    if (draftPerms.length !== permissions.length) return true;
    const sortedA = [...draftPerms].sort();
    const sortedB = [...permissions].sort();
    return sortedA.some((v, idx) => v !== sortedB[idx]);
  }, [mode, draftPerms, permissions]);

  const requestChangedCount = useMemo(() => {
    if (mode !== 'request') return 0;
    let count = 0;
    for (const row of PERMISSION_MATRIX_ROWS) {
      const baseEval = evaluateMatrixRow(row, { role: roleValue, custom_permissions: permissions }, rolesConfig);
      const draftEval = evaluateMatrixRow(row, { role: roleValue, custom_permissions: draftPerms }, rolesConfig);
      const subLevelsChanged =
        row.kind === 'subprocesses_view_edit' &&
        (row.subScopes || []).some(
          (s) => (baseEval.subScopeLevels?.[s.id] ?? 'none') !== (draftEval.subScopeLevels?.[s.id] ?? 'none')
        );
      if (
        baseEval.level !== draftEval.level ||
        baseEval.activeSubScopes.join('|') !== draftEval.activeSubScopes.join('|') ||
        subLevelsChanged
      ) {
        count += 1;
      }
    }
    return count;
  }, [mode, roleValue, permissions, draftPerms, rolesConfig]);

  const applyUpdate = (nextPerms: string[]) => {
    if (mode === 'request') {
      setDraftPerms(nextPerms);
      setSubmitErr(null);
      return;
    }
    if (onChange) onChange(nextPerms);
  };

  const handleRowLevelChange = (
    row: MatrixRowDefinition,
    nextLevel: MatrixAccessLevel,
    nextSubScopes?: string[],
    nextSubScopeLevels?: Record<string, SubprocessAccessLevel>
  ) => {
    if (isCoreAdminRole || isReadOnly || row.kind === 'sysadmin_only') return;
    if (mode === 'role') {
      applyUpdate(
        applyRoleTemplateMatrixChange({
          currentRolePerms: effectivePerms,
          row,
          nextLevel,
          nextSubScopes,
          nextSubScopeLevels,
        })
      );
      return;
    }
    applyUpdate(
      applyMatrixRowChange({
        currentCustomPerms: effectivePerms,
        role: roleValue,
        rolesConfig,
        row,
        nextLevel,
        nextSubScopes,
        nextSubScopeLevels,
      })
    );
  };

  const handleResetRow = (row: MatrixRowDefinition) => {
    if (isCoreAdminRole || isReadOnly || mode === 'role') return;
    applyUpdate(
      resetMatrixRowToRole({
        currentCustomPerms: effectivePerms,
        role: roleValue,
        rolesConfig,
        row,
      })
    );
  };

  const handleSubmitRequest = async () => {
    if (mode !== 'request' || !onSubmitRequest || submitting) return;
    const cleanReason = requestReason.trim();
    if (cleanReason.length < 5) {
      setSubmitErr('Indica un motivo claro (mínimo 5 caracteres).');
      return;
    }
    setSubmitting(true);
    setSubmitErr(null);
    try {
      const expiresAtIso = expiryDate ? `${expiryDate}T23:59:59-05:00` : null;
      await onSubmitRequest({
        nextPermissions: draftPerms,
        reason: cleanReason,
        expiresAtIso,
      });
      setRequestReason('');
      setExpiryDate('');
    } catch (err: unknown) {
      setSubmitErr(err instanceof Error ? err.message : 'Error enviando solicitud');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', minWidth: 0 }}>
      {isCoreAdminRole && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            padding: '10px 12px',
            borderRadius: '8px',
            backgroundColor: '#F0FDFA',
            border: '1px solid #99F6E4',
            color: '#0F766E',
            fontSize: '0.8rem',
            fontWeight: 600,
          }}
        >
          <ShieldCheck size={15} style={{ flexShrink: 0 }} />
          <span>
            El rol <strong>{roleValue}</strong> posee acceso administrativo total del sistema.
          </span>
        </div>
      )}

      {!isCoreAdminRole && hasWildcard && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            padding: '10px 12px',
            borderRadius: '8px',
            backgroundColor: '#FFFBEB',
            border: '1px solid #FDE68A',
            color: '#B45309',
            fontSize: '0.78rem',
            fontWeight: 600,
          }}
        >
          <ShieldAlert size={15} style={{ flexShrink: 0 }} />
          <span>
            Comodín legado (<code>*</code>) activo: al editar cualquier fila se materializará a permisos explícitos.
          </span>
        </div>
      )}

      {pendingException && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            padding: '10px 12px',
            borderRadius: '8px',
            backgroundColor: '#FFFBEB',
            border: '1px solid #FDE68A',
            color: '#B45309',
            fontSize: '0.78rem',
            fontWeight: 600,
          }}
        >
          <Clock size={15} style={{ flexShrink: 0 }} />
          <span>
            Solicitud pendiente en Gobernanza ({pendingException.diffItems.length} cambio(s)): &ldquo;{pendingException.reason}&rdquo;
          </span>
        </div>
      )}

      {/* Tira viva de Navegación Efectiva */}
      <div
        style={{
          padding: '10px 12px',
          borderRadius: '8px',
          border: '1px solid #E2E8F0',
          backgroundColor: '#F8FAFC',
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          flexWrap: 'wrap',
        }}
      >
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '5px',
            fontSize: '0.74rem',
            fontWeight: 700,
            color: '#0F172A',
          }}
        >
          <Compass size={14} color="#0F766E" />
          Verá en onFRU ({effectiveNavItems.length}):
        </span>
        {effectiveNavItems.length === 0 ? (
          <span style={{ fontSize: '0.74rem', color: '#64748B' }}>Ningún módulo asignado todavía</span>
        ) : (
          effectiveNavItems.map((nav) => (
            <span
              key={nav.id}
              style={{
                fontSize: '0.72rem',
                fontWeight: 600,
                padding: '2px 8px',
                borderRadius: '999px',
                backgroundColor: '#FFFFFF',
                border: '1px solid #CBD5E1',
                color: '#0F172A',
              }}
            >
              {nav.label}
            </span>
          ))
        )}
      </div>

      <style>{`
        .rbac-matrix-grid {
          display: grid;
          grid-template-columns: 220px minmax(0, 1fr);
          gap: 16px;
          align-items: start;
        }
        .rbac-matrix-rail {
          position: sticky;
          top: 12px;
        }
        @media (max-width: 767px) {
          .rbac-matrix-grid {
            grid-template-columns: minmax(0, 1fr);
          }
          .rbac-matrix-rail {
            position: static;
          }
        }
      `}</style>
      {/* Composición asimétrica de 2 columnas (colapsa limpio en móvil sin overflow-x) */}
      <div className="rbac-matrix-grid">
        {/* Rail izquierdo: índice de áreas + filtro */}
        <aside
          className="rbac-matrix-rail"
          style={{
            border: '1px solid #E2E8F0',
            borderRadius: '10px',
            backgroundColor: '#FFFFFF',
            padding: '10px',
            display: 'flex',
            flexDirection: 'column',
            gap: '6px',
            maxWidth: '100%',
          }}
        >
          <button
            type="button"
            onClick={() => setOnlyActive((prev) => !prev)}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '7px 10px',
              borderRadius: '7px',
              border: `1px solid ${onlyActive ? '#0F766E' : '#CBD5E1'}`,
              backgroundColor: onlyActive ? '#F0FDFA' : '#F8FAFC',
              color: onlyActive ? '#0F766E' : '#0F172A',
              fontSize: '0.76rem',
              fontWeight: 700,
              cursor: 'pointer',
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
              <Filter size={13} />
              {onlyActive ? 'Solo activos' : 'Todos los módulos'}
            </span>
            <span>
              {onlyActive ? totalActiveCount : PERMISSION_MATRIX_ROWS.length}
            </span>
          </button>

          <div style={{ height: '1px', backgroundColor: '#E2E8F0', margin: '2px 0' }} />

          <button
            type="button"
            onClick={() => setSelectedArea('ALL')}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '6px 9px',
              borderRadius: '6px',
              border: 'none',
              backgroundColor: selectedArea === 'ALL' ? '#0F172A' : 'transparent',
              color: selectedArea === 'ALL' ? '#FFFFFF' : '#475569',
              fontSize: '0.75rem',
              fontWeight: 700,
              cursor: 'pointer',
              textAlign: 'left',
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            <span>Todas las áreas</span>
            <span>
              {totalActiveCount}/{PERMISSION_MATRIX_ROWS.length}
            </span>
          </button>

          {areasSummary.map(([areaName, info]) => {
            const isSel = selectedArea === areaName;
            return (
              <button
                key={areaName}
                type="button"
                onClick={() => setSelectedArea(areaName)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '6px',
                  padding: '6px 9px',
                  borderRadius: '6px',
                  border: 'none',
                  backgroundColor: isSel ? '#0F172A' : 'transparent',
                  color: isSel ? '#FFFFFF' : '#475569',
                  fontSize: '0.74rem',
                  fontWeight: isSel ? 700 : 600,
                  cursor: 'pointer',
                  textAlign: 'left',
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {areaName}
                </span>
                <span style={{ flexShrink: 0 }}>
                  {info.activeCount}/{info.rows.length}
                </span>
              </button>
            );
          })}
        </aside>

        {/* Canvas derecho: filas compactas */}
        <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {visibleAreas.length === 0 ? (
            <div
              style={{
                padding: '20px',
                borderRadius: '10px',
                border: '1px solid #E2E8F0',
                backgroundColor: '#FFFFFF',
                textAlign: 'center',
                fontSize: '0.8rem',
                color: '#64748B',
              }}
            >
              No hay módulos activos en esta vista. Desactiva &ldquo;Solo activos&rdquo; para habilitar módulos.
            </div>
          ) : (
            visibleAreas.map(({ areaName, rows }) => (
              <div
                key={areaName}
                style={{
                  border: '1px solid #E2E8F0',
                  borderRadius: '10px',
                  overflow: 'hidden',
                  backgroundColor: '#FFFFFF',
                }}
              >
                <div
                  style={{
                    padding: '7px 12px',
                    backgroundColor: '#F8FAFC',
                    borderBottom: '1px solid #E2E8F0',
                    fontSize: '0.76rem',
                    fontWeight: 800,
                    color: '#0F172A',
                    letterSpacing: '0.01em',
                  }}
                >
                  {areaName}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column' }}>
                  {rows.map((row, idx) => {
                    const evalState = evaluatedByRowId.get(row.id) || {
                      level: 'none' as MatrixAccessLevel,
                      activeSubScopes: [],
                      roleLevel: 'none' as MatrixAccessLevel,
                      roleSubScopes: [],
                      isCustomized: false,
                      expiresAtIso: null,
                      sourceKind: 'none' as const,
                    };
                    const isRowActive = evalState.level !== 'none';
                    const isDisabled = isCoreAdminRole || isReadOnly || row.kind === 'sysadmin_only';
                    const allowedLevels = getAllowedLevels(row.kind);

                    return (
                      <div
                        key={row.id}
                        style={{
                          padding: '9px 12px',
                          borderTop: idx > 0 ? '1px solid #F1F5F9' : 'none',
                          backgroundColor:
                            evalState.sourceKind === 'pending' || (mode !== 'role' && evalState.isCustomized)
                              ? '#FFFBEB'
                              : '#FFFFFF',
                        }}
                      >
                        <div
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            gap: '10px',
                            flexWrap: 'wrap',
                          }}
                        >
                          <div style={{ flex: '1 1 220px', minWidth: 0 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                              <span
                                style={{
                                  fontSize: '0.8rem',
                                  fontWeight: 700,
                                  color: isRowActive ? '#0F172A' : '#64748B',
                                }}
                              >
                                {row.label}
                              </span>
                              {row.kind === 'subprocesses_view_edit' && row.subScopes && (
                                <span
                                  style={{
                                    fontSize: '0.67rem',
                                    fontWeight: 700,
                                    padding: '1px 6px',
                                    borderRadius: '999px',
                                    backgroundColor: evalState.activeSubScopes.length > 0 ? '#F0FDFA' : '#F1F5F9',
                                    color: evalState.activeSubScopes.length > 0 ? '#0F766E' : '#64748B',
                                    border: `1px solid ${evalState.activeSubScopes.length > 0 ? '#99F6E4' : '#E2E8F0'}`,
                                    fontVariantNumeric: 'tabular-nums',
                                  }}
                                >
                                  {evalState.activeSubScopes.length}/{row.subScopes.length}
                                </span>
                              )}
                              {row.kind === 'sysadmin_only' && (
                                <span
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '3px',
                                    fontSize: '0.67rem',
                                    fontWeight: 700,
                                    padding: '1px 6px',
                                    borderRadius: '999px',
                                    backgroundColor: '#F1F5F9',
                                    color: '#475569',
                                  }}
                                >
                                  <Lock size={10} /> Solo SysAdmin
                                </span>
                              )}
                              {evalState.sourceKind === 'pending' && (
                                <span
                                  style={{
                                    fontSize: '0.67rem',
                                    fontWeight: 700,
                                    padding: '1px 6px',
                                    borderRadius: '999px',
                                    backgroundColor: '#FEF3C7',
                                    color: '#B45309',
                                    border: '1px solid #FDE68A',
                                  }}
                                >
                                  Pendiente aprobación
                                </span>
                              )}
                              {evalState.sourceKind === 'custom' && mode !== 'role' && (
                                <span
                                  style={{
                                    fontSize: '0.67rem',
                                    fontWeight: 700,
                                    padding: '1px 6px',
                                    borderRadius: '999px',
                                    backgroundColor: '#FEF3C7',
                                    color: '#B45309',
                                    border: '1px solid #FDE68A',
                                  }}
                                >
                                  + Excepción
                                  {evalState.expiresAtIso
                                    ? ` · Vence ${formatBogotaDate(evalState.expiresAtIso, { day: '2-digit', month: 'short' })}`
                                    : ''}
                                </span>
                              )}
                              {evalState.sourceKind === 'role' && mode !== 'role' && mode !== 'readonly' && (
                                <span
                                  style={{
                                    fontSize: '0.67rem',
                                    fontWeight: 600,
                                    padding: '1px 6px',
                                    borderRadius: '999px',
                                    backgroundColor: '#F1F5F9',
                                    color: '#475569',
                                  }}
                                >
                                  Heredado de {roleValue}
                                </span>
                              )}
                            </div>
                            <div style={{ fontSize: '0.71rem', color: '#64748B', marginTop: '2px' }}>
                              {row.description}
                            </div>
                          </div>

                          {/* Control segmentado monocromático */}
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                            <div
                              style={{
                                display: 'inline-flex',
                                borderRadius: '7px',
                                border: '1px solid #CBD5E1',
                                backgroundColor: '#F8FAFC',
                                padding: '2px',
                                gap: '2px',
                              }}
                            >
                              {allowedLevels.map((lvl) => {
                                const active = evalState.level === lvl;
                                const activeBg =
                                  lvl === 'none'
                                    ? '#475569'
                                    : mode !== 'role' && evalState.isCustomized
                                      ? '#B45309'
                                      : '#0F766E';
                                return (
                                  <button
                                    key={lvl}
                                    type="button"
                                    disabled={isDisabled}
                                    onClick={() =>
                                      row.kind === 'subprocesses_view_edit'
                                        ? handleRowLevelChange(row, lvl, undefined, undefined)
                                        : handleRowLevelChange(row, lvl, evalState.activeSubScopes)
                                    }
                                    style={{
                                      padding: '4px 9px',
                                      borderRadius: '5px',
                                      border: 'none',
                                      fontSize: '0.72rem',
                                      fontWeight: active ? 700 : 600,
                                      cursor: isDisabled ? 'not-allowed' : 'pointer',
                                      backgroundColor: active ? activeBg : 'transparent',
                                      color: active ? '#FFFFFF' : '#475569',
                                      opacity: isDisabled && !active ? 0.55 : 1,
                                    }}
                                  >
                                    {LEVEL_LABELS[lvl]}
                                  </button>
                                );
                              })}
                            </div>

                            {!isReadOnly && mode !== 'role' && evalState.isCustomized && !isCoreAdminRole && (
                              <button
                                type="button"
                                title="Restablecer al rol base"
                                onClick={() => handleResetRow(row)}
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '4px',
                                  padding: '4px 7px',
                                  borderRadius: '6px',
                                  border: '1px solid #FDE68A',
                                  backgroundColor: '#FFFFFF',
                                  color: '#B45309',
                                  fontSize: '0.7rem',
                                  fontWeight: 700,
                                  cursor: 'pointer',
                                }}
                              >
                                <RotateCcw size={11} /> Restablecer
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Subprocesos granulares Sin acceso | Consultar | Editar */}
                        {row.kind === 'subprocesses_view_edit' && row.subScopes && row.subScopes.length > 0 && (
                          <div
                            style={{
                              marginTop: '8px',
                              paddingTop: '8px',
                              borderTop: '1px dashed #E2E8F0',
                              display: 'flex',
                              flexDirection: 'column',
                              gap: '6px',
                            }}
                          >
                            {row.subScopes.map((sub) => {
                              const currentSubLvl: SubprocessAccessLevel =
                                evalState.subScopeLevels?.[sub.id] ?? 'none';
                              const roleSubLvl: SubprocessAccessLevel =
                                evalState.roleSubScopeLevels?.[sub.id] ?? 'none';
                              const subCustomized =
                                mode !== 'role' && mode !== 'readonly' && currentSubLvl !== roleSubLvl;
                              return (
                                <div
                                  key={sub.id}
                                  style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'space-between',
                                    gap: '8px',
                                    flexWrap: 'wrap',
                                    padding: '5px 8px',
                                    borderRadius: '7px',
                                    backgroundColor: subCustomized ? '#FFFBEB' : '#F8FAFC',
                                    border: `1px solid ${subCustomized ? '#FDE68A' : '#E2E8F0'}`,
                                  }}
                                >
                                  <span
                                    style={{
                                      fontSize: '0.74rem',
                                      fontWeight: currentSubLvl === 'none' ? 500 : 700,
                                      color: currentSubLvl === 'none' ? '#64748B' : '#0F172A',
                                    }}
                                  >
                                    {sub.label}
                                  </span>
                                  <div
                                    style={{
                                      display: 'inline-flex',
                                      borderRadius: '6px',
                                      border: '1px solid #CBD5E1',
                                      backgroundColor: '#FFFFFF',
                                      padding: '2px',
                                      gap: '2px',
                                    }}
                                  >
                                    {(['none', 'view', 'edit'] as const).map((lvl) => {
                                      const isActive = currentSubLvl === lvl;
                                      const bg =
                                        lvl === 'none'
                                          ? '#475569'
                                          : subCustomized
                                            ? '#B45309'
                                            : lvl === 'view'
                                              ? '#0369A1'
                                              : '#0F766E';
                                      return (
                                        <button
                                          key={lvl}
                                          type="button"
                                          disabled={isDisabled}
                                          onClick={() => {
                                            const nextMap: Record<string, SubprocessAccessLevel> = {
                                              ...(evalState.subScopeLevels || {}),
                                              [sub.id]: lvl,
                                            };
                                            const anyActive = Object.values(nextMap).some((v) => v !== 'none');
                                            handleRowLevelChange(
                                              row,
                                              anyActive ? 'access' : 'none',
                                              undefined,
                                              nextMap
                                            );
                                          }}
                                          style={{
                                            padding: '3px 8px',
                                            borderRadius: '4px',
                                            border: 'none',
                                            fontSize: '0.7rem',
                                            fontWeight: isActive ? 700 : 600,
                                            cursor: isDisabled ? 'not-allowed' : 'pointer',
                                            backgroundColor: isActive ? bg : 'transparent',
                                            color: isActive ? '#FFFFFF' : '#475569',
                                            opacity: isDisabled && !isActive ? 0.55 : 1,
                                          }}
                                        >
                                          {SUBPROCESS_LEVEL_LABELS[lvl]}
                                        </button>
                                      );
                                    })}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}

                        {/* Sub-scopes progresivos solo si el módulo está activo */}
                        {row.kind !== 'subprocesses_view_edit' && row.subScopes && row.subScopes.length > 0 && isRowActive && (
                          <div
                            style={{
                              marginTop: '8px',
                              paddingTop: '8px',
                              borderTop: '1px dashed #E2E8F0',
                              display: 'flex',
                              flexWrap: 'wrap',
                              gap: '6px',
                            }}
                          >
                            {row.subScopes.map((sub) => {
                              const checked = evalState.activeSubScopes.includes(sub.id);
                              return (
                                <button
                                  key={sub.id}
                                  type="button"
                                  disabled={isDisabled}
                                  onClick={() => {
                                    const next = checked
                                      ? evalState.activeSubScopes.filter((x) => x !== sub.id)
                                      : [...evalState.activeSubScopes, sub.id];
                                    const nextLvl: MatrixAccessLevel = next.length === 0 ? 'none' : 'access';
                                    handleRowLevelChange(row, nextLvl, next);
                                  }}
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                    padding: '3px 8px',
                                    borderRadius: '999px',
                                    border: `1px solid ${checked ? '#0F766E' : '#CBD5E1'}`,
                                    backgroundColor: checked ? '#F0FDFA' : '#FFFFFF',
                                    color: checked ? '#065F46' : '#475569',
                                    fontSize: '0.71rem',
                                    fontWeight: checked ? 700 : 500,
                                    cursor: isDisabled ? 'not-allowed' : 'pointer',
                                  }}
                                >
                                  {checked && <Check size={11} />}
                                  <span>{sub.label}</span>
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
            ))
          )}
        </div>
      </div>

      {passthroughTokens.length > 0 && (
        <div
          style={{
            padding: '8px 10px',
            borderRadius: '8px',
            backgroundColor: '#F8FAFC',
            border: '1px solid #E2E8F0',
            fontSize: '0.72rem',
            color: '#475569',
          }}
        >
          <strong>Tokens adicionales preservados ({passthroughTokens.length}):</strong>{' '}
          <code>{passthroughTokens.join(', ')}</code>
        </div>
      )}

      {/* Dirty-Bar contextual en modo 'request' (TH -> Gobernanza) */}
      {mode === 'request' && isRequestDirty && (
        <div
          style={{
            position: 'sticky',
            bottom: '8px',
            padding: '12px 14px',
            borderRadius: '10px',
            backgroundColor: '#0F172A',
            color: '#FFFFFF',
            display: 'flex',
            flexDirection: 'column',
            gap: '8px',
            border: '1px solid #334155',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
            <span style={{ fontSize: '0.8rem', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
              {requestChangedCount} módulo(s) modificado(s) — Requiere aprobación de Gobernanza
            </span>
            <button
              type="button"
              onClick={() => {
                setDraftPerms(permissions);
                setSubmitErr(null);
              }}
              style={{
                background: 'none',
                border: '1px solid #475569',
                color: '#CBD5E1',
                borderRadius: '6px',
                padding: '4px 9px',
                fontSize: '0.72rem',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Descartar
            </button>
          </div>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
            <input
              type="text"
              value={requestReason}
              onChange={(e) => setRequestReason(e.target.value)}
              placeholder="Motivo del cambio (mínimo 5 caracteres)..."
              style={{
                flex: '1 1 240px',
                padding: '7px 10px',
                borderRadius: '7px',
                border: '1px solid #475569',
                backgroundColor: '#1E293B',
                color: '#FFFFFF',
                fontSize: '0.78rem',
              }}
            />
            <input
              type="date"
              value={expiryDate}
              onChange={(e) => setExpiryDate(e.target.value)}
              title="Vigencia opcional (dejar vacío si es permanente)"
              style={{
                padding: '7px 10px',
                borderRadius: '7px',
                border: '1px solid #475569',
                backgroundColor: '#1E293B',
                color: '#FFFFFF',
                fontSize: '0.76rem',
              }}
            />
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleSubmitRequest()}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '7px 14px',
                borderRadius: '7px',
                border: 'none',
                backgroundColor: '#0F766E',
                color: '#FFFFFF',
                fontSize: '0.78rem',
                fontWeight: 700,
                cursor: submitting ? 'not-allowed' : 'pointer',
              }}
            >
              <Send size={13} />
              {submitting ? 'Enviando...' : 'Enviar a Gobernanza'}
            </button>
          </div>
          {submitErr && (
            <div style={{ fontSize: '0.74rem', color: '#FCA5A5', fontWeight: 600 }}>{submitErr}</div>
          )}
        </div>
      )}
    </div>
  );
}
