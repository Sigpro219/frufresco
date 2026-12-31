import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase';
import { verifyStaffRequest, insertAuditLogSafe } from '@/lib/auth/verifyStaffBearer';
import { resolveGovernanceActor } from '@/lib/audit/governanceAuth';
import { captureApiFailure } from '@/lib/telemetry/serverBlackBox';
import {
    SITE_TYPES,
    normalizeSiteCode,
    type SiteRecord,
    type SiteType,
} from '@/lib/governance/sitesCatalog';

export const dynamic = 'force-dynamic';

const SiteScopeSchema = z.enum(['hr', 'inventory', 'all']);

const CreateSiteSchema = z
    .object({
        name: z.string().trim().min(2, 'El nombre debe tener al menos 2 caracteres').max(80),
        code: z.string().trim().max(32).optional().nullable(),
        site_type: z.enum(SITE_TYPES).optional().default('bodega'),
        location: z.string().trim().max(120).optional().nullable(),
        address: z.string().trim().max(200).optional().nullable(),
        city: z.string().trim().max(80).optional().nullable(),
        is_hr_enabled: z.boolean().optional().default(true),
        is_inventory_enabled: z.boolean().optional().default(true),
        is_active: z.boolean().optional().default(true),
    })
    .strict();

const UpdateSiteSchema = z
    .object({
        id: z.string().uuid('ID de sede inválido'),
        name: z.string().trim().min(2, 'El nombre debe tener al menos 2 caracteres').max(80).optional(),
        code: z.string().trim().max(32).optional().nullable(),
        site_type: z.enum(SITE_TYPES).optional(),
        location: z.string().trim().max(120).optional().nullable(),
        address: z.string().trim().max(200).optional().nullable(),
        city: z.string().trim().max(80).optional().nullable(),
        is_hr_enabled: z.boolean().optional(),
        is_inventory_enabled: z.boolean().optional(),
        is_active: z.boolean().optional(),
    })
    .strict();

interface RawWarehouseRow {
    id: string;
    name: string;
    code: string | null;
    location: string | null;
    site_type: string | null;
    address: string | null;
    city: string | null;
    is_active: boolean;
    is_hr_enabled: boolean | null;
    is_inventory_enabled: boolean | null;
}

function isUniqueViolation(err: { code?: string | null; message?: string | null } | null | undefined): boolean {
    if (!err) return false;
    return err.code === '23505' || (err.message ?? '').toLowerCase().includes('duplicate key');
}

function mapWarehouseRow(row: RawWarehouseRow, countBySiteId: Map<string, number>): SiteRecord {
    const rawType = (row.site_type ?? 'bodega').trim().toLowerCase();
    const siteType: SiteType = (SITE_TYPES as readonly string[]).includes(rawType)
        ? (rawType as SiteType)
        : 'bodega';
    return {
        id: row.id,
        name: row.name,
        code: row.code ?? null,
        location: row.location ?? null,
        site_type: siteType,
        address: row.address ?? null,
        city: row.city ?? null,
        is_active: Boolean(row.is_active),
        is_hr_enabled: row.is_hr_enabled ?? true,
        is_inventory_enabled: row.is_inventory_enabled ?? true,
        collaborators_count: countBySiteId.get(row.id) ?? 0,
    };
}

export async function GET(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const { searchParams } = new URL(req.url);
        const rawScope = (searchParams.get('scope') ?? 'all').trim().toLowerCase();
        const parsedScope = SiteScopeSchema.safeParse(rawScope);
        if (!parsedScope.success) {
            return NextResponse.json(
                { success: false, error: 'Parámetro scope inválido. Usa hr, inventory o all.' },
                { status: 400 }
            );
        }

        const includeInactive = searchParams.get('includeInactive') === 'true';
        if (includeInactive) {
            const actor = await resolveGovernanceActor(req, supabaseAdmin);
            if (!actor.ok) {
                return NextResponse.json({ success: false, error: actor.error }, { status: actor.status });
            }
            if (!actor.canManageGovernance) {
                return NextResponse.json(
                    { success: false, error: 'Solo Dirección de Gobernanza puede consultar sedes inactivas.' },
                    { status: 403 }
                );
            }
        } else {
            const staffAuth = await verifyStaffRequest(req, supabaseAdmin);
            if (!staffAuth.ok) {
                return NextResponse.json(
                    { success: false, error: staffAuth.error || 'No autorizado' },
                    { status: staffAuth.status || 401 }
                );
            }
        }

        let query = supabaseAdmin
            .from('warehouses')
            .select('id, name, code, location, site_type, address, city, is_active, is_hr_enabled, is_inventory_enabled')
            .order('name', { ascending: true });

        if (!includeInactive) {
            query = query.eq('is_active', true);
        }
        if (parsedScope.data === 'hr') {
            query = query.eq('is_hr_enabled', true);
        } else if (parsedScope.data === 'inventory') {
            query = query.eq('is_inventory_enabled', true);
        }

        const [sitesRes, collabsRes] = await Promise.all([
            query,
            supabaseAdmin
                .from('collaborators')
                .select('site_id')
                .neq('employment_status', 'retirado')
                .not('site_id', 'is', null),
        ]);

        if (sitesRes.error) {
            return NextResponse.json({ success: false, error: sitesRes.error.message }, { status: 500 });
        }
        if (collabsRes.error) {
            return NextResponse.json({ success: false, error: collabsRes.error.message }, { status: 500 });
        }

        const countBySiteId = new Map<string, number>();
        for (const row of (collabsRes.data ?? []) as Array<{ site_id: string | null }>) {
            if (!row.site_id) continue;
            countBySiteId.set(row.site_id, (countBySiteId.get(row.site_id) ?? 0) + 1);
        }

        const sites = ((sitesRes.data ?? []) as RawWarehouseRow[]).map((row) =>
            mapWarehouseRow(row, countBySiteId)
        );

        return NextResponse.json({ success: true, sites });
    } catch (err) {
        return captureApiFailure(err, '/api/admin/governance/sites', { module: 'governance/sites' });
    }
}

export async function POST(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const actor = await resolveGovernanceActor(req, supabaseAdmin);
        if (!actor.ok) {
            return NextResponse.json({ success: false, error: actor.error }, { status: actor.status });
        }
        if (!actor.canManageGovernance) {
            return NextResponse.json(
                { success: false, error: 'Solo Dirección de Gobernanza puede crear sedes.' },
                { status: 403 }
            );
        }

        const body: unknown = await req.json();
        const parsed = CreateSiteSchema.safeParse(body);
        if (!parsed.success) {
            return NextResponse.json(
                { success: false, error: parsed.error.issues[0]?.message || 'Datos inválidos' },
                { status: 400 }
            );
        }

        const d = parsed.data;
        if (!d.is_hr_enabled && !d.is_inventory_enabled) {
            return NextResponse.json(
                { success: false, error: 'La sede debe habilitar al menos un alcance (Talento Humano o Inventario).' },
                { status: 400 }
            );
        }

        const normalizedCode = normalizeSiteCode(d.code && d.code.trim().length > 0 ? d.code : d.name);
        if (!normalizedCode) {
            return NextResponse.json(
                { success: false, error: 'El código de sede no puede quedar vacío tras normalizar.' },
                { status: 400 }
            );
        }

        const { data: allExisting, error: checkErr } = await supabaseAdmin
            .from('warehouses')
            .select('id, name, code');
        if (checkErr) {
            return NextResponse.json({ success: false, error: checkErr.message }, { status: 500 });
        }

        const upperName = d.name.trim().toUpperCase();
        const duplicate = ((allExisting ?? []) as Array<{ id: string; name: string; code: string | null }>).find(
            (w) =>
                w.name.trim().toUpperCase() === upperName ||
                (w.code && w.code.trim().toUpperCase() === normalizedCode)
        );
        if (duplicate) {
            return NextResponse.json(
                { success: false, error: `Ya existe una sede con ese nombre o código (${duplicate.name}).` },
                { status: 409 }
            );
        }

        const { data: created, error: insErr } = await supabaseAdmin
            .from('warehouses')
            .insert({
                name: d.name.trim(),
                code: normalizedCode,
                site_type: d.site_type,
                location: d.location?.trim() || d.name.trim(),
                address: d.address?.trim() || null,
                city: d.city?.trim() || 'Bogotá D.C.',
                is_hr_enabled: d.is_hr_enabled,
                is_inventory_enabled: d.is_inventory_enabled,
                is_active: d.is_active,
            })
            .select('id, name, code, location, site_type, address, city, is_active, is_hr_enabled, is_inventory_enabled')
            .single();

        if (insErr) {
            if (isUniqueViolation(insErr)) {
                return NextResponse.json(
                    { success: false, error: 'Ya existe una sede registrada con ese nombre o código.' },
                    { status: 409 }
                );
            }
            return NextResponse.json({ success: false, error: insErr.message }, { status: 500 });
        }

        await insertAuditLogSafe(supabaseAdmin, {
            action: 'GOVERNANCE_SITE_CREATED',
            module: 'GOVERNANCE',
            collaboratorId: null,
            collaboratorName: actor.actorName,
            details: {
                site_id: created.id,
                name: created.name,
                code: created.code,
                site_type: created.site_type,
                is_hr_enabled: created.is_hr_enabled,
                is_inventory_enabled: created.is_inventory_enabled,
            },
        });

        return NextResponse.json(
            {
                success: true,
                site: mapWarehouseRow(created as RawWarehouseRow, new Map()),
            },
            { status: 201 }
        );
    } catch (err) {
        return captureApiFailure(err, '/api/admin/governance/sites', { module: 'governance/sites' });
    }
}

export async function PATCH(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const actor = await resolveGovernanceActor(req, supabaseAdmin);
        if (!actor.ok) {
            return NextResponse.json({ success: false, error: actor.error }, { status: actor.status });
        }
        if (!actor.canManageGovernance) {
            return NextResponse.json(
                { success: false, error: 'Solo Dirección de Gobernanza puede editar sedes.' },
                { status: 403 }
            );
        }

        const body: unknown = await req.json();
        const parsed = UpdateSiteSchema.safeParse(body);
        if (!parsed.success) {
            return NextResponse.json(
                { success: false, error: parsed.error.issues[0]?.message || 'Datos inválidos' },
                { status: 400 }
            );
        }

        const d = parsed.data;
        const { data: current, error: curErr } = await supabaseAdmin
            .from('warehouses')
            .select('id, name, code, location, site_type, address, city, is_active, is_hr_enabled, is_inventory_enabled')
            .eq('id', d.id)
            .maybeSingle();

        if (curErr) {
            return NextResponse.json({ success: false, error: curErr.message }, { status: 500 });
        }
        if (!current) {
            return NextResponse.json({ success: false, error: 'Sede no encontrada' }, { status: 404 });
        }

        const currentRow = current as RawWarehouseRow;
        const nextIsActive = d.is_active ?? currentRow.is_active;
        const nextIsHr = d.is_hr_enabled ?? (currentRow.is_hr_enabled ?? true);
        const nextIsInv = d.is_inventory_enabled ?? (currentRow.is_inventory_enabled ?? true);

        if (!nextIsHr && !nextIsInv) {
            return NextResponse.json(
                { success: false, error: 'La sede debe mantener al menos un alcance habilitado (Talento Humano o Inventario).' },
                { status: 400 }
            );
        }

        // Regla anti-lockout 1: No dejar el sistema sin bodega activa de inventario
        const wasActiveInventory = currentRow.is_active && (currentRow.is_inventory_enabled ?? true);
        const willBeActiveInventory = nextIsActive && nextIsInv;
        if (wasActiveInventory && !willBeActiveInventory) {
            const { data: otherInv, error: otherErr } = await supabaseAdmin
                .from('warehouses')
                .select('id')
                .eq('is_active', true)
                .eq('is_inventory_enabled', true)
                .neq('id', d.id);
            if (otherErr) {
                return NextResponse.json({ success: false, error: otherErr.message }, { status: 500 });
            }
            if (!otherInv || otherInv.length === 0) {
                return NextResponse.json(
                    { success: false, error: 'Bloqueo de seguridad: no puedes desactivar la única sede activa de inventario.' },
                    { status: 409 }
                );
            }
        }

        // Regla anti-lockout 2: No desactivar ni apagar HR si tiene colaboradores activos asignados
        const wasActiveHr = currentRow.is_active && (currentRow.is_hr_enabled ?? true);
        const willBeActiveHr = nextIsActive && nextIsHr;
        if (wasActiveHr && !willBeActiveHr) {
            const { count, error: countErr } = await supabaseAdmin
                .from('collaborators')
                .select('id', { count: 'exact', head: true })
                .eq('site_id', d.id)
                .neq('employment_status', 'retirado');
            if (countErr) {
                return NextResponse.json({ success: false, error: countErr.message }, { status: 500 });
            }
            if ((count ?? 0) > 0) {
                return NextResponse.json(
                    {
                        success: false,
                        error: `Bloqueo de seguridad: la sede tiene ${count} colaborador(es) activo(s) asignado(s). Reasígnalos primero en Talento Humano.`,
                    },
                    { status: 409 }
                );
            }
        }

        let nextCode = currentRow.code;
        if (d.code !== undefined) {
            if (d.code === null || d.code.trim() === '') {
                nextCode = null;
            } else {
                const norm = normalizeSiteCode(d.code);
                if (!norm) {
                    return NextResponse.json(
                        { success: false, error: 'El código de sede no puede quedar vacío tras normalizar.' },
                        { status: 400 }
                    );
                }
                nextCode = norm;
            }
        }

        const nextName = d.name !== undefined ? d.name.trim() : currentRow.name;
        const { data: allOthers, error: dupCheckErr } = await supabaseAdmin
            .from('warehouses')
            .select('id, name, code')
            .neq('id', d.id);
        if (dupCheckErr) {
            return NextResponse.json({ success: false, error: dupCheckErr.message }, { status: 500 });
        }

        const upperNextName = nextName.toUpperCase();
        const collision = ((allOthers ?? []) as Array<{ id: string; name: string; code: string | null }>).find(
            (w) =>
                w.name.trim().toUpperCase() === upperNextName ||
                (nextCode && w.code && w.code.trim().toUpperCase() === nextCode.toUpperCase())
        );
        if (collision) {
            return NextResponse.json(
                { success: false, error: `Ya existe otra sede con ese nombre o código (${collision.name}).` },
                { status: 409 }
            );
        }

        const updatePayload: Record<string, unknown> = {
            updated_at: new Date().toISOString(),
        };
        if (d.name !== undefined) updatePayload.name = nextName;
        if (d.code !== undefined) updatePayload.code = nextCode;
        if (d.site_type !== undefined) updatePayload.site_type = d.site_type;
        if (d.location !== undefined) updatePayload.location = d.location?.trim() || null;
        if (d.address !== undefined) updatePayload.address = d.address?.trim() || null;
        if (d.city !== undefined) updatePayload.city = d.city?.trim() || null;
        if (d.is_hr_enabled !== undefined) updatePayload.is_hr_enabled = d.is_hr_enabled;
        if (d.is_inventory_enabled !== undefined) updatePayload.is_inventory_enabled = d.is_inventory_enabled;
        if (d.is_active !== undefined) updatePayload.is_active = d.is_active;

        const { data: updated, error: updErr } = await supabaseAdmin
            .from('warehouses')
            .update(updatePayload)
            .eq('id', d.id)
            .select('id, name, code, location, site_type, address, city, is_active, is_hr_enabled, is_inventory_enabled')
            .single();

        if (updErr) {
            if (isUniqueViolation(updErr)) {
                return NextResponse.json(
                    { success: false, error: 'Ya existe otra sede con ese nombre o código.' },
                    { status: 409 }
                );
            }
            return NextResponse.json({ success: false, error: updErr.message }, { status: 500 });
        }

        if (d.name !== undefined && nextName !== currentRow.name) {
            const { error: syncErr } = await supabaseAdmin
                .from('collaborators')
                .update({ site: nextName })
                .eq('site_id', d.id);
            if (syncErr) {
                return NextResponse.json({ success: false, error: syncErr.message }, { status: 500 });
            }
        }

        await insertAuditLogSafe(supabaseAdmin, {
            action: 'GOVERNANCE_SITE_UPDATED',
            module: 'GOVERNANCE',
            collaboratorId: null,
            collaboratorName: actor.actorName,
            details: {
                site_id: d.id,
                previous_name: currentRow.name,
                name: (updated as RawWarehouseRow).name,
                is_active: (updated as RawWarehouseRow).is_active,
                is_hr_enabled: (updated as RawWarehouseRow).is_hr_enabled,
                is_inventory_enabled: (updated as RawWarehouseRow).is_inventory_enabled,
            },
        });

        const { count: activeCollabCount } = await supabaseAdmin
            .from('collaborators')
            .select('id', { count: 'exact', head: true })
            .eq('site_id', d.id)
            .neq('employment_status', 'retirado');

        const countsMap = new Map<string, number>([[d.id, activeCollabCount ?? 0]]);
        return NextResponse.json({
            success: true,
            site: mapWarehouseRow(updated as RawWarehouseRow, countsMap),
        });
    } catch (err) {
        return captureApiFailure(err, '/api/admin/governance/sites', { module: 'governance/sites' });
    }
}
