#!/usr/bin/env node
/**
 * Build-Time Functional Knowledge Base Compiler v2 (Escenario 649)
 * Compiles 100% of SPEC.md (preamble + unique ###/#### scenarios) + SYSTEM_ATLAS.md
 * into:
 *   - src/generated/functional-kb-index.json (lightweight index for in-memory BM25)
 *   - src/generated/functional-kb-chunks.json (full sanitized rules up to 4,500 chars)
 * while deterministically stripping IP (code blocks, file paths, API routes, SQL tables/DDL, sku, base_price).
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const SPEC_PATH = path.join(ROOT, 'SPEC.md');
const ATLAS_PATH = path.join(ROOT, 'SYSTEM_ATLAS.md');
const OUT_DIR = path.join(ROOT, 'src', 'generated');
const OUT_INDEX = path.join(OUT_DIR, 'functional-kb-index.json');
const OUT_CHUNKS = path.join(OUT_DIR, 'functional-kb-chunks.json');
const LEGACY_KB_FILE = path.join(OUT_DIR, 'functional-kb.json');
const MAX_CHUNK_CHARS = 30000;

const SQL_TABLES_REGEX =
    /\b(?:public\.)?(?:audit_logs|orders|order_items|order_drafts|order_audit_logs|agreement_audit_logs|routes|route_stops|delivery_events|fleet_vehicles|customer_service_pqrs|billing_cuts|billing_invoices|billing_returns|red_box_items|red_box_transitions|special_agreement_models|special_agreement_model_clients|system_telemetry_errors|system_exceptions|app_settings|profiles|products|quotes|quote_items|quote_templates|quote_template_items|commercial_cost_matrix|pricing_rules|commercial_campaigns|commercial_overrides|cash_budgets|cash_movements|purchases|procurement_settlement_documents|procurement_settlement_batches|procurement_tasks|providers|provider_novelties|pickup_dispatches|vouchers|purchase_history_normalized|daily_inventory_closings|inventory_stocks|inventory_movements|inventory_random_tasks|inventory_task_items|warehouses|product_conversions|product_nicknames|asset_movements|crates_ledger|weight_discrepancies|ops_andon_alerts|client_payments|client_credit_dossiers|admin_tasks|b2b_client_memberships|collaborators|payroll_periods|payroll_payslips|operational_shifts|mail|raw_emails|logistic_parameters|portable_gps_kits|vehicle_gps_logs|maintenance_schedules|maintenance_history_logs|support_tickets|document_learning_memory|push_subscriptions|ai_product_aliases|leads|out_of_bounds_requests)\b/gi;

const INTERNAL_IDENTIFIERS_REGEX =
    /\b(?:createAdminClient|resolveInitialInventory|handle_inventory_movement|executeWithObsolescenceGuard|fetchAuditLogsSmart|buildOrdersCopilotContext|buildCaseDossier|resolveGovernanceActor|verifyStaffBearer|consume_system_exception|override_billing_sequence_number|emit_billing_invoices_batch|rewind_billing_sequence_on_cut_delete|proc_log_audit|trg_audit_app_settings|has_hierarchical_permission|sanitizeGeminiHistory|sanitizeCopilotOutput)\b/gi;

const STOPWORDS_ES = new Set([
    'para', 'como', 'sobre', 'entre', 'desde', 'hasta', 'cuando', 'donde', 'quien',
    'cual', 'cuales', 'este', 'esta', 'estos', 'estas', 'todo', 'toda', 'todos',
    'todas', 'cada', 'solo', 'sola', 'pero', 'porque', 'aunque', 'sino', 'segun',
    'tiene', 'tienen', 'debe', 'deben', 'puede', 'pueden', 'hace', 'hacen', 'esta',
    'estar', 'sera', 'seran', 'algo', 'nada', 'muy', 'mas', 'menos', 'sin', 'con',
    'los', 'las', 'del', 'por', 'una', 'uno', 'unos', 'unas', 'que', 'ante', 'bajo',
]);

export function sanitizeIp(rawText) {
    if (!rawText) return '';
    let text = String(rawText);

    // Strip fenced code blocks completely
    text = text.replace(/```[\s\S]*?```/g, ' ');
    // Strip markdown links pointing to local repo files or file://
    text = text.replace(/\[([^\]]+)\]\((?:file:\/\/\/|src\/|supabase\/|scripts\/|tests\/)[^)]+\)/gi, '$1');
    // Strip inline code spans containing paths, routes, SQL, or code identifiers
    text = text.replace(/`([^`]+)`/g, (_, inner) => {
        if (
            /(?:src\/|supabase\/|scripts\/|tests\/|\/api\/|\.tsx?|\.jsx?|\.mjs|\.sql|SELECT\s|INSERT\s|UPDATE\s|DELETE\s|ALTER\s|CREATE\s|=>|::|\.[a-z_]+\()/i.test(
                inner
            )
        ) {
            return '';
        }
        return inner;
    });
    // Strip bare file:// links, paths, filenames, and API routes
    text = text.replace(/file:\/\/\/\S+/gi, '');
    text = text.replace(/\b(?:src|supabase|scripts|tests)\/[\w\-./[\]]+/gi, '[módulo interno]');
    text = text.replace(/\/api\/[\w\-./[\]]+/gi, '[servicio interno]');
    text = text.replace(/\b[\w-]+\.(?:tsx|ts|jsx|mjs|sql)\b/gi, '[componente interno]');
    // Strip internal function/RPC names and SQL table names
    text = text.replace(INTERNAL_IDENTIFIERS_REGEX, '[motor interno]');
    text = text.replace(SQL_TABLES_REGEX, 'registro operativo');
    text = text.replace(/\b(?:CREATE TABLE|ALTER TABLE|DROP POLICY|CREATE POLICY|CREATE INDEX|SELECT \* FROM)\b/gi, '');
    // Strip forbidden terms (Escenario 7 & .agents/AGENTS.md)
    text = text.replace(/\bproducts\.base_price\b/gi, 'tarifa de referencia');
    text = text.replace(/\bbase_price\b/gi, 'tarifa de referencia');
    text = text.replace(/\bskus?\b/gi, 'código contable');
    // Collapse whitespace
    text = text.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
    return text;
}

function normalizeForKeywords(text) {
    return String(text || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
}

function extractKeywords(title, body) {
    const raw = normalizeForKeywords(`${title} ${body.slice(0, 1200)}`);
    const tokens = raw.split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !STOPWORDS_ES.has(w));
    const freq = new Map();
    for (const t of tokens) {
        freq.set(t, (freq.get(t) || 0) + 1);
    }
    return Array.from(freq.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 18)
        .map(([w]) => w);
}

function inferDomain(title, body) {
    const hay = normalizeForKeywords(`${title} ${body.slice(0, 400)}`);
    if (/factur|cartera|world office|dian|nota credito|corte/.test(hay)) return 'Facturación y Cartera';
    if (/acuerdo|tarifa|precio|margen|cotizacion|costo/.test(hay)) return 'Comercial y Precios';
    if (/kardex|inventar|bodega|merma|canastilla|bascula|picking|alistamiento/.test(hay)) return 'Inventario y Bodega';
    if (/compra|proveedor|arqueo|caja|gasto|liquidacion|recogida/.test(hay)) return 'Compras y Tesorería';
    if (/ruta|transporte|flota|gps|vehiculo|conductor|entrega/.test(hay)) return 'Transporte y Flota';
    if (/nomina|empleado|colaborador|turno|rrhh|talento/.test(hay)) return 'Talento Humano y Nómina';
    if (/gobernanza|auditoria|permiso|excepcion|caja negra|alerta/.test(hay)) return 'Gobernanza y Auditoría';
    if (/pqr|devoluc|caja roja|reclamo/.test(hay)) return 'PQR y Devoluciones';
    if (/pedido|correo|borrador|despacho|tienda|storefront/.test(hay)) return 'Pedidos y Storefront';
    return 'Operación General';
}

function extractPreambleEntries(rawSpec, firstScenarioIdx) {
    const preamble = rawSpec.slice(0, firstScenarioIdx);
    const headingRegex = /^##\s+([^\r\n]+)/gm;
    const positions = [];
    let m;
    while ((m = headingRegex.exec(preamble)) !== null) {
        positions.push({ title: m[1].trim(), index: m.index });
    }
    const entries = [];
    for (let i = 0; i < positions.length; i++) {
        const cur = positions[i];
        const nextIdx = i + 1 < positions.length ? positions[i + 1].index : preamble.length;
        const cleanBody = sanitizeIp(preamble.slice(cur.index, nextIdx)).slice(0, MAX_CHUNK_CHARS);
        const cleanTitle = sanitizeIp(cur.title);
        if (!cleanTitle || cleanBody.length < 40) continue;
        entries.push({
            id: `dom-${i + 1}`,
            source: 'spec_preamble',
            domain: inferDomain(cleanTitle, cleanBody),
            title: cleanTitle,
            body: cleanBody,
        });
    }
    return entries;
}

function extractSpecScenarios(rawSpec) {
    const headingRegex = /^#{3,4}\s+Escenario\s+(\d+)[^\r\n]*/gm;
    const positions = [];
    let match;
    while ((match = headingRegex.exec(rawSpec)) !== null) {
        positions.push({
            id: match[1],
            title: match[0].replace(/^#{3,4}\s+/, '').trim(),
            index: match.index,
        });
    }

    const firstIdx = positions.length > 0 ? positions[0].index : rawSpec.length;
    const byId = new Map();

    // Iterate in document order so duplicate IDs keep the LAST (latest) definition
    for (let i = 0; i < positions.length; i++) {
        const cur = positions[i];
        const nextIdx = i + 1 < positions.length ? positions[i + 1].index : rawSpec.length;
        const cleanBody = sanitizeIp(rawSpec.slice(cur.index, nextIdx)).slice(0, MAX_CHUNK_CHARS);
        const cleanTitle = sanitizeIp(cur.title);
        byId.set(`esc-${cur.id}`, {
            id: `esc-${cur.id}`,
            source: 'spec_scenario',
            domain: inferDomain(cleanTitle, cleanBody),
            title: cleanTitle,
            body: cleanBody,
        });
    }

    return {
        firstScenarioIdx: firstIdx,
        scenarios: Array.from(byId.values()),
    };
}

function extractAtlasEntries(rawAtlas) {
    const headingRegex = /^#{2,3}\s+([^\r\n]+)/gm;
    const positions = [];
    let m;
    while ((m = headingRegex.exec(rawAtlas)) !== null) {
        positions.push({ title: m[1].trim(), index: m.index });
    }
    const entries = [];
    for (let i = 0; i < positions.length; i++) {
        const cur = positions[i];
        const nextIdx = i + 1 < positions.length ? positions[i + 1].index : rawAtlas.length;
        const cleanBody = sanitizeIp(rawAtlas.slice(cur.index, nextIdx)).slice(0, MAX_CHUNK_CHARS);
        const cleanTitle = sanitizeIp(cur.title);
        if (!cleanTitle || cleanBody.length < 30) continue;
        entries.push({
            id: `atlas-${i + 1}`,
            source: 'atlas',
            domain: inferDomain(cleanTitle, cleanBody),
            title: cleanTitle,
            body: cleanBody,
        });
    }
    return entries;
}

export function buildKnowledgeBase() {
    const rawSpec = fs.existsSync(SPEC_PATH) ? fs.readFileSync(SPEC_PATH, 'utf8') : '';
    const rawAtlas = fs.existsSync(ATLAS_PATH) ? fs.readFileSync(ATLAS_PATH, 'utf8') : '';

    const { firstScenarioIdx, scenarios } = extractSpecScenarios(rawSpec);
    const preamble = extractPreambleEntries(rawSpec, firstScenarioIdx);
    const atlas = extractAtlasEntries(rawAtlas);

    const all = [...preamble, ...scenarios, ...atlas];
    const indexEntries = [];
    const chunks = {};

    for (const item of all) {
        chunks[item.id] = item.body;
        indexEntries.push({
            id: item.id,
            source: item.source,
            domain: item.domain,
            title: item.title,
            keywords: extractKeywords(item.title, item.body),
            summary240: item.body.replace(/\s+/g, ' ').slice(0, 240).trim(),
        });
    }

    return {
        indexPayload: {
            generatedAt: new Date().toISOString(),
            stats: {
                totalEntries: indexEntries.length,
                preambleCount: preamble.length,
                scenariosCount: scenarios.length,
                atlasCount: atlas.length,
            },
            entries: indexEntries,
        },
        chunksPayload: chunks,
    };
}

function main() {
    const { indexPayload, chunksPayload } = buildKnowledgeBase();
    fs.mkdirSync(OUT_DIR, { recursive: true });
    fs.writeFileSync(OUT_INDEX, JSON.stringify(indexPayload), 'utf8');
    fs.writeFileSync(OUT_CHUNKS, JSON.stringify(chunksPayload), 'utf8');
    if (fs.existsSync(LEGACY_KB_FILE)) {
        fs.unlinkSync(LEGACY_KB_FILE);
    }

    const idxKb = (Buffer.byteLength(JSON.stringify(indexPayload), 'utf8') / 1024).toFixed(1);
    const chkKb = (Buffer.byteLength(JSON.stringify(chunksPayload), 'utf8') / 1024).toFixed(1);
    console.log(
        `[build-functional-kb] Generated v2: index=${idxKb} KB, chunks=${chkKb} KB ` +
            `(${indexPayload.stats.totalEntries} entries: ${indexPayload.stats.preambleCount} preamble, ` +
            `${indexPayload.stats.scenariosCount} scenarios, ${indexPayload.stats.atlasCount} atlas)`
    );
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
if (isMain) {
    main();
}
