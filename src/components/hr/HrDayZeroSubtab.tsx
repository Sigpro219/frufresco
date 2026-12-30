'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Download, Upload, Link2, Wrench, Trash2, CheckCircle2, AlertTriangle } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { THEME } from '@/lib/adminTheme';
import { formatPeriodStatusLabel } from '@/lib/hr/hrUiLabels';
import SearchableSelect from '@/components/common/SearchableSelect';

interface Props {
    onNotify: (msg: string, type?: 'success' | 'error' | 'warning') => void;
}

export default function HrDayZeroSubtab({ onNotify }: Props) {
    const [collaborators, setCollaborators] = useState<any[]>([]);
    const [linkCandidates, setLinkCandidates] = useState<any[]>([]);
    const [legacyGroups, setLegacyGroups] = useState<any[]>([]);
    const [periods, setPeriods] = useState<any[]>([]);
    const [excelFile, setExcelFile] = useState<File | null>(null);
    const [dryRunResult, setDryRunResult] = useState<any>(null);
    const [busy, setBusy] = useState(false);
    const [selectedMap, setSelectedMap] = useState<Record<string, string>>({});
    const [includePreCutoverMap, setIncludePreCutoverMap] = useState<Record<string, boolean>>({});
    const [voidReason, setVoidReason] = useState('Periodo borrador previo al corte inicial');

    const getAuthHeaders = useCallback(async () => {
        const { data } = await supabase.auth.getSession();
        const token = data?.session?.access_token;
        return token ? { Authorization: `Bearer ${token}` } : {};
    }, []);

    const loadAll = useCallback(async () => {
        try {
            const headers = await getAuthHeaders();
            const [colRes, linkRes, legRes, perRes] = await Promise.all([
                fetch('/api/hr/collaborators?includeRetired=false', { headers, cache: 'no-store' }),
                fetch('/api/hr/day-zero/link-profiles', { headers, cache: 'no-store' }),
                fetch('/api/hr/day-zero/legacy-movements', { headers, cache: 'no-store' }),
                fetch('/api/hr/payslips', { headers, cache: 'no-store' }),
            ]);
            const colJson = await colRes.json();
            const linkJson = await linkRes.json();
            const legJson = await legRes.json();
            const perJson = await perRes.json();
            if (colJson.success) setCollaborators(colJson.collaborators || []);
            if (linkJson.success) setLinkCandidates(linkJson.candidates || []);
            if (legJson.success) setLegacyGroups(legJson.groups || []);
            if (perJson.success) setPeriods(perJson.periods || []);
        } catch {
            // ignore
        }
    }, [getAuthHeaders]);

    useEffect(() => {
        loadAll();
    }, [loadAll]);

    const collabOptions = useMemo(
        () => collaborators.map((c) => ({ value: c.id, label: `${c.contact_name} (${c.document_id || 'S/N'})` })),
        [collaborators]
    );

    const handleDownloadTemplate = async () => {
        const headers = await getAuthHeaders();
        const res = await fetch('/api/hr/day-zero/excel-import', { headers });
        if (!res.ok) {
            onNotify('No se pudo descargar la plantilla Día Cero.', 'error');
            return;
        }
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'frufresco_dia_cero_colaboradores.xlsx';
        a.click();
        URL.revokeObjectURL(url);
    };

    const handleExcelImport = async (mode: 'dry_run' | 'commit') => {
        if (!excelFile) return;
        setBusy(true);
        try {
            const headers = await getAuthHeaders();
            const fd = new FormData();
            fd.append('file', excelFile);
            fd.append('mode', mode);
            const res = await fetch('/api/hr/day-zero/excel-import', { method: 'POST', headers, body: fd });
            const json = await res.json();
            setDryRunResult(json);
            if (!res.ok) throw new Error(json.error || 'Error validando Excel');
            if (mode === 'commit') {
                onNotify(`Importación aplicada: ${json.updated} actualizados, ${json.created} creados.`, 'success');
                setExcelFile(null);
                await loadAll();
            } else {
                onNotify(`Validación: ${json.validRows} filas listas, ${json.errors?.length || 0} errores.`, json.errors?.length ? 'warning' : 'success');
            }
        } catch (err: any) {
            onNotify(err?.message || 'Error en Excel Día Cero', 'error');
        } finally {
            setBusy(false);
        }
    };

    const handleLinkAll = async () => {
        if (linkCandidates.length === 0) return;
        setBusy(true);
        try {
            const headers = await getAuthHeaders();
            const res = await fetch('/api/hr/day-zero/link-profiles', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...headers },
                body: JSON.stringify({
                    links: linkCandidates.map((c) => ({ profileId: c.profileId, collaboratorId: c.collaboratorId })),
                }),
            });
            const json = await res.json();
            if (!res.ok || !json.success) throw new Error(json.error || 'Error enlazando perfiles');
            onNotify(`${json.linkedCount} perfil(es) enlazados sin alterar permisos ni contraseñas.`, 'success');
            await loadAll();
        } catch (err: any) {
            onNotify(err?.message || 'Error enlazando', 'error');
        } finally {
            setBusy(false);
        }
    };

    const handleNormalizeGroup = async (group: any) => {
        const collaboratorId = selectedMap[group.rawLabel];
        if (!collaboratorId) return;
        setBusy(true);
        try {
            const headers = await getAuthHeaders();
            const res = await fetch('/api/hr/day-zero/legacy-movements', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json', ...headers },
                body: JSON.stringify({
                    movementIds: group.movementIds,
                    collaboratorId,
                    includeInNextPayroll: Boolean(includePreCutoverMap[group.rawLabel]),
                }),
            });
            const json = await res.json();
            if (!res.ok || !json.success) throw new Error(json.error || 'Error normalizando');
            onNotify(`${json.updatedCount} movimiento(s) históricos normalizados.`, 'success');
            await loadAll();
        } catch (err: any) {
            onNotify(err?.message || 'Error normalizando', 'error');
        } finally {
            setBusy(false);
        }
    };

    const handleVoidPeriod = async (periodId: string) => {
        if (voidReason.trim().length < 3) return;
        setBusy(true);
        try {
            const headers = await getAuthHeaders();
            const res = await fetch('/api/hr/payslips', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json', ...headers },
                body: JSON.stringify({ action: 'void_period', periodId, voidReason: voidReason.trim() }),
            });
            const json = await res.json();
            if (!res.ok || !json.success) throw new Error(json.error || 'Error anulando periodo');
            onNotify('Periodo anulado correctamente.', 'success');
            await loadAll();
        } catch (err: any) {
            onNotify(err?.message || 'Error anulando periodo', 'error');
        } finally {
            setBusy(false);
        }
    };

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            {/* 1. Excel 36+4 cols */}
            <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '1rem' }}>
                <div style={{ fontWeight: 800, fontSize: '0.92rem', color: '#0F172A', marginBottom: '0.5rem' }}>
                    1. Carga masiva de colaboradores (Excel)
                </div>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                    <button type="button" onClick={handleDownloadTemplate} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', minHeight: '38px', padding: '7px 14px', borderRadius: '8px', border: '1px solid #CBD5E1', backgroundColor: '#F8FAFC', fontWeight: 700, fontSize: '0.8rem', cursor: 'pointer' }}>
                        <Download size={15} /> Descargar Plantilla (.xlsx)
                    </button>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', minHeight: '38px', padding: '7px 14px', borderRadius: '8px', border: '1px dashed #94A3B8', backgroundColor: '#FFFFFF', color: '#0F172A', fontWeight: 700, fontSize: '0.8rem', cursor: 'pointer' }}>
                        <Upload size={14} color="#0D7A57" />
                        <span>{excelFile ? excelFile.name : 'Seleccionar archivo (.xlsx)'}</span>
                        <input type="file" accept=".xlsx" onChange={(e) => setExcelFile(e.target.files?.[0] || null)} style={{ display: 'none' }} />
                    </label>
                    <button type="button" disabled={!excelFile || busy} onClick={() => handleExcelImport('dry_run')} style={{ minHeight: '38px', padding: '7px 12px', borderRadius: '8px', border: 'none', backgroundColor: '#0F172A', color: '#FFFFFF', fontWeight: 700, fontSize: '0.8rem', cursor: !excelFile || busy ? 'not-allowed' : 'pointer', opacity: !excelFile || busy ? 0.45 : 1 }}>
                        Validar archivo
                    </button>
                    <button type="button" disabled={!excelFile || busy || (dryRunResult?.errors?.length > 0)} onClick={() => handleExcelImport('commit')} style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', minHeight: '38px', padding: '7px 12px', borderRadius: '8px', border: 'none', backgroundColor: THEME.colors.primary, color: '#FFFFFF', fontWeight: 700, fontSize: '0.8rem', cursor: !excelFile || busy || (dryRunResult?.errors?.length > 0) ? 'not-allowed' : 'pointer', opacity: !excelFile || busy || (dryRunResult?.errors?.length > 0) ? 0.45 : 1 }}>
                        <Upload size={14} /> Aplicar Carga
                    </button>
                </div>
                {dryRunResult && (
                    <div style={{ marginTop: '0.65rem', fontSize: '0.78rem', color: dryRunResult.errors?.length ? '#B91C1C' : '#047857' }}>
                        Válidas: <b>{dryRunResult.validRows}</b> · Actualizar: <b>{dryRunResult.toUpdate}</b> · Crear: <b>{dryRunResult.toCreate}</b> · Errores: <b>{dryRunResult.errors?.length || 0}</b>
                    </div>
                )}
            </div>

            {/* 2. Enlace 1-Clic de Perfiles */}
            <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '1rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                    <div>
                        <div style={{ fontWeight: 800, fontSize: '0.92rem', color: '#0F172A' }}>
                            2. Enlace 1-Clic de Perfiles Existentes ({linkCandidates.length} detectados por email)
                        </div>
                        <div style={{ fontSize: '0.78rem', color: '#64748B' }}>
                            Vincula únicamente el colaborador en el perfil existente sin alterar roles, permisos ni accesos activos.
                        </div>
                    </div>
                    <button type="button" disabled={busy || linkCandidates.length === 0} onClick={handleLinkAll} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', minHeight: '38px', padding: '7px 14px', borderRadius: '8px', border: 'none', backgroundColor: '#0F172A', color: '#FFFFFF', fontWeight: 700, fontSize: '0.8rem', cursor: busy || linkCandidates.length === 0 ? 'not-allowed' : 'pointer', opacity: busy || linkCandidates.length === 0 ? 0.45 : 1 }}>
                        <Link2 size={14} /> Enlazar Todos ({linkCandidates.length})
                    </button>
                </div>
            </div>

            {/* 3. Normalización 87 Movimientos Históricos */}
            <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '1rem' }}>
                <div style={{ fontWeight: 800, fontSize: '0.92rem', color: '#0F172A', marginBottom: '0.5rem' }}>
                    3. Compras históricas de empleados sin asignar ({legacyGroups.length} grupos)
                </div>
                {legacyGroups.length === 0 ? (
                    <div style={{ fontSize: '0.82rem', color: '#059669', display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <CheckCircle2 size={15} /> Todos los movimientos históricos están normalizados.
                    </div>
                ) : legacyGroups.slice(0, 20).map((g) => (
                    <div key={g.rawLabel} style={{ display: 'grid', gridTemplateColumns: '1fr minmax(220px, 1fr) auto auto', gap: '8px', alignItems: 'center', padding: '8px 0', borderBottom: '1px solid #F1F5F9' }}>
                        <div style={{ fontSize: '0.8rem' }}>
                            <b>{g.rawLabel}</b> · {g.count} movs · Est. ${Number(g.estimatedTotalCop).toLocaleString('es-CO')}
                        </div>
                        <SearchableSelect
                            options={collabOptions}
                            value={selectedMap[g.rawLabel] || ''}
                            onChange={(val) => setSelectedMap((prev) => ({ ...prev, [g.rawLabel]: val }))}
                            placeholder="Asignar colaborador..."
                        />
                        <label style={{ fontSize: '0.73rem', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                            <input type="checkbox" checked={Boolean(includePreCutoverMap[g.rawLabel])} onChange={(e) => setIncludePreCutoverMap((prev) => ({ ...prev, [g.rawLabel]: e.target.checked }))} />
                            Incluir en próx. nómina
                        </label>
                        <button type="button" disabled={busy || !selectedMap[g.rawLabel]} onClick={() => handleNormalizeGroup(g)} style={{ padding: '6px 12px', borderRadius: '6px', border: 'none', backgroundColor: THEME.colors.primary, color: '#FFFFFF', fontWeight: 700, fontSize: '0.76rem', cursor: busy || !selectedMap[g.rawLabel] ? 'not-allowed' : 'pointer', opacity: busy || !selectedMap[g.rawLabel] ? 0.45 : 1 }}>
                            Asignar
                        </button>
                    </div>
                ))}
            </div>

            {/* 4. Anulación Periodo de Prueba */}
            <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '1rem' }}>
                <div style={{ fontWeight: 800, fontSize: '0.92rem', color: '#0F172A', marginBottom: '0.5rem' }}>
                    4. Anulación de Periodos Borrador / Prueba (ej. 2Q inicial)
                </div>
                <input value={voidReason} onChange={(e) => setVoidReason(e.target.value)} style={{ width: '100%', padding: '7px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.82rem', marginBottom: '0.6rem', boxSizing: 'border-box' }} />
                {periods.filter((p) => p.status === 'draft' || p.status === 'reopened').map((p) => (
                    <div key={p.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 0', borderBottom: '1px solid #F1F5F9', fontSize: '0.82rem' }}>
                        <span><b>{p.half_label}</b> · {p.period_start} al {p.period_end} ({formatPeriodStatusLabel(p.status)})</span>
                        <button type="button" disabled={busy} onClick={() => handleVoidPeriod(p.id)} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '5px 10px', borderRadius: '6px', border: '1px solid #FECACA', backgroundColor: '#FEF2F2', color: '#DC2626', fontWeight: 700, fontSize: '0.75rem', cursor: busy ? 'not-allowed' : 'pointer', opacity: busy ? 0.45 : 1 }}>
                            <Trash2 size={13} /> Anular Periodo
                        </button>
                    </div>
                ))}
            </div>
        </div>
    );
}
