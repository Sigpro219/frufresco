#!/usr/bin/env node
/**
 * Build-Time Functional Knowledge Base Compiler (Escenario 644)
 * Compiles SPEC.md + SYSTEM_ATLAS.md into src/generated/functional-kb.json (<= 180 KB)
 * while deterministically stripping IP (code blocks, file paths, API routes, SQL/DDL).
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const SPEC_PATH = path.join(ROOT, 'SPEC.md');
const ATLAS_PATH = path.join(ROOT, 'SYSTEM_ATLAS.md');
const OUT_DIR = path.join(ROOT, 'src', 'generated');
const OUT_FILE = path.join(OUT_DIR, 'functional-kb.json');
const MAX_BYTES = 180 * 1024;

const KEY_STRUCTURAL_IDS = new Set([
    '7', '269', '466', '477', '480', '482', '491', '500', '521', '559', '644',
]);

function sanitizeIp(rawText) {
    if (!rawText) return '';
    let text = String(rawText);

    // Strip fenced code blocks completely
    text = text.replace(/```[\s\S]*?```/g, ' ');
    // Strip markdown links pointing to file:// or src/
    text = text.replace(/\[([^\]]+)\]\((?:file:\/\/\/|src\/|supabase\/|scripts\/)[^)]+\)/g, '$1');
    // Strip inline code spans containing file paths, API routes, SQL tables, or code identifiers
    text = text.replace(/`([^`]+)`/g, (_, inner) => {
        if (
            /(?:src\/|supabase\/|scripts\/|\/api\/|\.tsx?|\.mjs|\.sql|SELECT\s|INSERT\s|UPDATE\s|ALTER\s|CREATE\s|=>|::)/i.test(
                inner
            )
        ) {
            return '';
        }
        return inner;
    });
    // Strip bare file paths, URLs, and API routes
    text = text.replace(/file:\/\/\/\S+/gi, '');
    text = text.replace(/\b(?:src|supabase|scripts|tests)\/[\w\-./[\]]+/gi, '[módulo interno]');
    text = text.replace(/\/api\/[\w\-./[\]]+/gi, '[servicio interno]');
    // Strip SQL table names & DDL hints
    text = text.replace(
        /\b(?:public\.)?(?:audit_logs|order_items|order_drafts|order_audit_logs|agreement_audit_logs|route_stops|delivery_events|customer_service_pqrs|billing_returns|red_box_items|red_box_transitions|special_agreement_models|special_agreement_model_clients|system_telemetry_errors|system_exceptions|app_settings|fleet_vehicles|quote_items)\b/gi,
        'registro operativo'
    );
    text = text.replace(/\b(?:CREATE TABLE|ALTER TABLE|DROP POLICY|CREATE POLICY|SELECT \* FROM)\b/gi, '');
    // Collapse whitespace
    text = text.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
    return text;
}

function extractAtlasSummary() {
    if (!fs.existsSync(ATLAS_PATH)) return [];
    const raw = fs.readFileSync(ATLAS_PATH, 'utf8');
    const lines = raw.split(/\r?\n/);
    const sections = [];
    for (const line of lines) {
        if (/^#{1,3}\s+/.test(line)) {
            const clean = sanitizeIp(line.replace(/^#+\s*/, ''));
            if (clean && !sections.includes(clean)) {
                sections.push(clean);
            }
        }
        if (sections.length >= 60) break;
    }
    return sections;
}

function extractSpecScenarios() {
    if (!fs.existsSync(SPEC_PATH)) return [];
    const raw = fs.readFileSync(SPEC_PATH, 'utf8');
    const matches = [];
    const headingRegex = /^###\s+Escenario\s+(\d+)[^\r\n]*/gm;
    let match;
    const positions = [];
    while ((match = headingRegex.exec(raw)) !== null) {
        positions.push({
            id: match[1],
            title: match[0].replace(/^###\s+/, '').trim(),
            index: match.index,
        });
    }

    for (let i = 0; i < positions.length; i++) {
        const cur = positions[i];
        const nextIdx = i + 1 < positions.length ? positions[i + 1].index : raw.length;
        const bodyRaw = raw.slice(cur.index, nextIdx);
        const cleanBody = sanitizeIp(bodyRaw).slice(0, 950);
        matches.push({
            id: cur.id,
            title: sanitizeIp(cur.title),
            summary: cleanBody,
            isKeyStructural:
                KEY_STRUCTURAL_IDS.has(cur.id) ||
                /facturaci[oó]n|acuerdo|devoluci[oó]n|pqr|despacho|inventario|gobernanza/i.test(cur.title),
        });
    }
    return matches;
}

function buildKnowledgeBase() {
    const atlasModules = extractAtlasSummary();
    const allScenarios = extractSpecScenarios();

    const selected = [];
    const seenIds = new Set();

    // 1. Mandatory structural scenarios first
    for (const sc of allScenarios) {
        if (sc.isKeyStructural && !seenIds.has(sc.id)) {
            selected.push({ id: sc.id, title: sc.title, summary: sc.summary });
            seenIds.add(sc.id);
        }
    }

    // 2. Most recent scenarios in reverse order until byte budget
    for (let i = allScenarios.length - 1; i >= 0; i--) {
        const sc = allScenarios[i];
        if (seenIds.has(sc.id)) continue;
        selected.push({ id: sc.id, title: sc.title, summary: sc.summary });
        seenIds.add(sc.id);

        const candidatePayload = JSON.stringify({
            version: '1.0',
            generatedAt: new Date().toISOString(),
            atlasModules,
            scenarioCount: selected.length,
            scenarios: selected,
        });
        if (Buffer.byteLength(candidatePayload, 'utf8') >= MAX_BYTES - 2048) {
            selected.pop();
            break;
        }
    }

    const finalKb = {
        version: '1.0',
        generatedAt: new Date().toISOString(),
        atlasModules,
        scenarioCount: selected.length,
        scenarios: selected,
    };

    const jsonText = JSON.stringify(finalKb);
    if (!fs.existsSync(OUT_DIR)) {
        fs.mkdirSync(OUT_DIR, { recursive: true });
    }
    fs.writeFileSync(OUT_FILE, jsonText, 'utf8');
    const sizeKb = (Buffer.byteLength(jsonText, 'utf8') / 1024).toFixed(1);
    console.log(`[build-functional-kb] Generated ${OUT_FILE} (${sizeKb} KB, ${selected.length} scenarios, ${atlasModules.length} atlas sections)`);
}

buildKnowledgeBase();
