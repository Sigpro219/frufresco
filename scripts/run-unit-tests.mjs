#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const TESTS_DIR = path.join(ROOT_DIR, 'tests');
const EXCLUDED_SEGMENTS = new Set(['.artifacts', 'node_modules']);

function collectTestFiles(dir, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (EXCLUDED_SEGMENTS.has(entry.name)) continue;
    const fullPath = path.join(dir, entry.name);
    const relPath = path.relative(ROOT_DIR, fullPath).replace(/\\/g, '/');
    if (relPath.startsWith('tests/e2e/ai')) continue;
    if (entry.isDirectory()) {
      collectTestFiles(fullPath, acc);
    } else if (entry.isFile() && entry.name.endsWith('.test.ts')) {
      acc.push(relPath);
    }
  }
  return acc;
}

const files = collectTestFiles(TESTS_DIR).sort();
if (files.length === 0) {
  console.error('❌ No unit test files found under tests/.');
  process.exit(1);
}

console.log(`🧪 Ejecutando ${files.length} suites unitarias headless...`);
const tsxBin = path.join(ROOT_DIR, 'node_modules', '.bin', process.platform === 'win32' ? 'tsx.cmd' : 'tsx');
const result = spawnSync(tsxBin, ['--test', ...files], {
  cwd: ROOT_DIR,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

process.exit(result.status ?? 1);
