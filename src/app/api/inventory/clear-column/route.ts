import { NextResponse } from 'next/server';
import { createAdminClient, fetchAllRows } from '@/lib/supabase';
import { verifyStaffBearer } from '@/lib/auth/verifyStaffBearer';
import { addBogotaDays, getBogotaDayRangeUtcIso } from '@/lib/dateUtils';
import {
    fetchPurchaseReceptionTaskDeliveryDates,
    isMovementInOperationalDay,
} from '@/lib/inventory/purchaseReceptionDate';
import {
    ClearableBalanceColumn,
    ClearableMovementLike,
    computeMovementClearQty,
    extractSheetBatchInfo,
    isClearableBalanceColumn,
    matchesClearableBalanceColumn,
} from '@/lib/inventory/clearableBalanceColumns';

export const dynamic = 'force-dynamic';

const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const NO_STORE_HEADERS = { 'Cache-Control': 'no-store' };
const EDIT_PERMISSION_KEYS = new Set([
    'commercial.inventory.edit',
    'admin.inventory.edit',
    'admin.commercial.inventory',
]);

interface ClearColumnBody {
    balanceDate?: string;
    columnKey?: string;
    isSandbox?: boolean;
    scope?: 'batch' | 'all';
    batchKey?: string;
}

export async function POST(req: Request) {
    try {
        const body = (await req.json().catch(() => null)) as ClearColumnBody | null;
        if (!body) {
            return NextResponse.json(
                { success: false, error: 'Payload JSON inválido' },
                { status: 400, headers: NO_STORE_HEADERS }
            );
        }

        const balanceDate = String(body.balanceDate || '').trim();
        const rawColumnKey = String(body.columnKey || '').trim().toUpperCase();
        const isSandbox = Boolean(body.isSandbox);
        const scope = body.scope;
        const batchKey = typeof body.batchKey === 'string' ? body.batchKey.trim() : '';

        if (!DATE_ONLY_REGEX.test(balanceDate)) {
            return NextResponse.json(
                { success: false, error: 'Fecha inválida (formato requerido YYYY-MM-DD)' },
                { status: 400, headers: NO_STORE_HEADERS }
            );
        }

        if (!isClearableBalanceColumn(rawColumnKey)) {
            return NextResponse.json(
                { success: false, error: 'Columna no habilitada para limpieza (solo F, G, Q o T)' },
                { status: 400, headers: NO_STORE_HEADERS }
            );
        }
        const columnKey: ClearableBalanceColumn = rawColumnKey;

        if (scope !== 'batch' && scope !== 'all') {
            return NextResponse.json(
                { success: false, error: 'Alcance inválido (batch o all)' },
                { status: 400, headers: NO_STORE_HEADERS }
            );
        }

        if (scope === 'batch' && !batchKey) {
            return NextResponse.json(
                { success: false, error: 'batchKey requerido cuando scope es batch' },
                { status: 400, headers: NO_STORE_HEADERS }
            );
        }

        const supabaseAdmin = createAdminClient();
        const auth = await verifyStaffBearer(req, supabaseAdmin);
        if (!auth.ok) {
            return NextResponse.json(
                { success: false, error: 'error' in auth ? auth.error : 'No autorizado' },
                { status: 'status' in auth ? auth.status : 401, headers: NO_STORE_HEADERS }
            );
        }

        // Verify inventory edit authority (mirrors canEditSheet SoD rule)
        const { data: actorProfile, error: profErr } = await supabaseAdmin
            .from('profiles')
            .select('id, role, contact_name, company_name, email, custom_permissions, collaborator_id')
            .eq('id', auth.userId)
            .maybeSingle();

        if (profErr) {
            throw new Error(`Error verificando perfil del operador: ${profErr.message}`);
        }

        const role = String(actorProfile?.role || auth.role || '').trim().toLowerCase();
        const emailLower = String(actorProfile?.email || auth.actorEmail || '').toLowerCase();
        const nameLower = String(actorProfile?.contact_name || '').toLowerCase();
        const companyLower = String(actorProfile?.company_name || '').toLowerCase();
        const customPerms: string[] = Array.isArray(actorProfile?.custom_permissions)
            ? actorProfile.custom_permissions
            : [];

        const canEdit =
            role === 'admin' ||
            role === 'sys_admin' ||
            role === 'inventory_manager' ||
            role === 'inventario' ||
            emailLower.includes('yina') ||
            nameLower.includes('yina') ||
            companyLower.includes('yina') ||
            customPerms.some((p) => EDIT_PERMISSION_KEYS.has(String(p || '').trim()));

        if (!canEdit) {
            return NextResponse.json(
                {
                    success: false,
                    error: 'Acceso denegado: acción exclusiva de Jefatura de Inventarios o Administradores.',
                },
                { status: 403, headers: NO_STORE_HEADERS }
            );
        }

        // Check closing lock for the active environment
        if (isSandbox) {
            const { data: sbSetting, error: sbErr } = await supabaseAdmin
                .from('app_settings')
                .select('value')
                .eq('key', `sandbox_daily_closing_${balanceDate}`)
                .maybeSingle();
            if (sbErr) {
                throw new Error(`Error verificando cierre sandbox: ${sbErr.message}`);
            }
            if (sbSetting?.value) {
                try {
                    const parsed = JSON.parse(sbSetting.value);
                    if (parsed?.is_locked) {
                        return NextResponse.json(
                            { success: false, error: `El día ${balanceDate} en Sandbox ya está cerrado y bloqueado.` },
                            { status: 409, headers: NO_STORE_HEADERS }
                        );
                    }
                } catch {
                    // Ignore malformed JSON
                }
            }
        } else {
            const { data: closingRow, error: closeErr } = await supabaseAdmin
                .from('daily_inventory_closings')
                .select('is_locked')
                .eq('closing_date', balanceDate)
                .maybeSingle();
            if (closeErr) {
                throw new Error(`Error verificando cierre diario: ${closeErr.message}`);
            }
            if (closingRow?.is_locked) {
                return NextResponse.json(
                    { success: false, error: `El día ${balanceDate} ya tiene Cierre Definitivo bloqueado.` },
                    { status: 409, headers: NO_STORE_HEADERS }
                );
            }
        }

        // Fetch authoritative day movements from Supabase within operational window (D-1 17:00 COT .. D 23:59:59.999 COT)
        const { endUtcIso } = getBogotaDayRangeUtcIso(balanceDate);
        const prevWindowStartIso = `${addBogotaDays(balanceDate, -1)}T17:00:00.000-05:00`;
        const { data: rawWindowMovs, error: movErr } = await fetchAllRows<ClearableMovementLike>(
            (from, to) =>
                supabaseAdmin
                    .from('inventory_movements')
                    .select('id, product_id, quantity, type, reference_type, reference_id, status_to, notes, created_at')
                    .gte('created_at', prevWindowStartIso)
                    .lte('created_at', endUtcIso)
                    .order('id', { ascending: true })
                    .range(from, to),
            1000
        );

        if (movErr) {
            const msg = movErr instanceof Error ? movErr.message : String((movErr as any)?.message || movErr);
            throw new Error(`Error consultando movimientos del día: ${msg}`);
        }

        const taskDeliveryMap = await fetchPurchaseReceptionTaskDeliveryDates(supabaseAdmin, rawWindowMovs, isSandbox);
        const dayMovs = rawWindowMovs.filter((m) =>
            isMovementInOperationalDay(m, balanceDate, taskDeliveryMap, isSandbox)
        );

        const matched = dayMovs.filter((m) => {
            if (!matchesClearableBalanceColumn(m, columnKey, isSandbox)) return false;
            if (scope === 'batch') {
                return extractSheetBatchInfo(m.notes).batchKey === batchKey;
            }
            return true;
        });

        const targetIds = matched.map((m) => m.id).filter(Boolean);
        let totalQuantity = 0;
        let resolvedBatchLabel = scope === 'all' ? 'COLUMNA COMPLETA' : batchKey;

        for (const m of matched) {
            totalQuantity += computeMovementClearQty(m, columnKey);
        }
        if (scope === 'batch' && matched.length > 0) {
            resolvedBatchLabel = extractSheetBatchInfo(matched[0].notes).batchLabel;
        }
        totalQuantity = Number(totalQuantity.toFixed(4));

        // Delete in safe chunks of 200 IDs
        const CHUNK_SIZE = 200;
        for (let i = 0; i < targetIds.length; i += CHUNK_SIZE) {
            const chunk = targetIds.slice(i, i + CHUNK_SIZE);
            const { error: delErr } = await supabaseAdmin
                .from('inventory_movements')
                .delete()
                .in('id', chunk);
            if (delErr) {
                throw new Error(`Error eliminando movimientos (${i + 1}-${i + chunk.length}): ${delErr.message}`);
            }
        }

        // Resolve valid collaborator_id for audit_logs FK
        let validCollabId: string | null = null;
        if (actorProfile?.collaborator_id) {
            const { data: collabRow } = await supabaseAdmin
                .from('collaborators')
                .select('id')
                .eq('id', actorProfile.collaborator_id)
                .maybeSingle();
            if (collabRow?.id) {
                validCollabId = collabRow.id;
            }
        }

        const { error: auditErr } = await supabaseAdmin.from('audit_logs').insert({
            collaborator_id: validCollabId,
            collaborator_name: auth.actorName,
            action: 'INVENTORY_COLUMN_CLEAR',
            module: 'INVENTORY',
            details: {
                balance_date: balanceDate,
                column_key: columnKey,
                is_sandbox: isSandbox,
                scope,
                batch_key: scope === 'batch' ? batchKey : null,
                batch_label: resolvedBatchLabel,
                deleted_count: targetIds.length,
                total_quantity: totalQuantity,
                operator_name: auth.actorName,
                operator_email: auth.actorEmail,
            },
        });

        if (auditErr) {
            console.error('[clear-column] Error registrando audit_logs:', auditErr);
        }

        return NextResponse.json(
            {
                success: true,
                deletedCount: targetIds.length,
                totalQuantity,
                batchLabel: resolvedBatchLabel,
                auditLogged: !auditErr,
            },
            { status: 200, headers: NO_STORE_HEADERS }
        );
    } catch (err: any) {
        console.error('[POST /api/inventory/clear-column] Error:', err);
        return NextResponse.json(
            { success: false, error: err?.message || 'Error interno limpiando columna de inventario' },
            { status: 500, headers: NO_STORE_HEADERS }
        );
    }
}
