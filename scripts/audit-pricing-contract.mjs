#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();

const CHECKS = [
  {
    file: 'src/components/EmailDraftsModule.tsx',
    rules: [
      {
        name: 'Prohibido fallback a "General institucional dinámico" en EmailDraftsModule',
        pattern: /General institucional dinámico/,
      },
      {
        name: 'Prohibido barrido arbitrario de allModelPrices en EmailDraftsModule',
        pattern: /for\s*\(\s*const\s+mId\s+in\s+allModelPrices\s*\)/,
      },
    ],
  },
  {
    file: 'src/app/api/orders/email-drafts/approve/route.ts',
    rules: [
      {
        name: 'Prohibido HTTP loopback fetch a resolve-agreement-pricing en approve/route.ts',
        pattern: /\/api\/orders\/resolve-agreement-pricing/,
      },
    ],
  },
  {
    file: 'src/app/api/orders/public/route.ts',
    rules: [
      {
        name: 'Debe existir guarda isAuthenticatedB2B antes de pricing_model_prices en orders/public',
        mustMatch: /if\s*\(\s*isAuthenticatedB2B\s*&&\s*!isCrateDepositItem\s*\)/,
      },
    ],
  },
];

let violations = 0;

for (const check of CHECKS) {
  const fullPath = path.join(ROOT, check.file);
  if (!fs.existsSync(fullPath)) {
    console.error(`[ERROR] Archivo no encontrado: ${check.file}`);
    violations++;
    continue;
  }
  const content = fs.readFileSync(fullPath, 'utf8');
  const lines = content.split(/\r?\n/);

  for (const rule of check.rules) {
    if (rule.pattern) {
      lines.forEach((line, idx) => {
        if (rule.pattern.test(line)) {
          console.error(`[VIOLACIÓN] ${check.file}:${idx + 1} -> ${rule.name}`);
          violations++;
        }
      });
    }
    if (rule.mustMatch && !rule.mustMatch.test(content)) {
      console.error(`[VIOLACIÓN] ${check.file} -> ${rule.name}`);
      violations++;
    }
  }
}

if (violations > 0) {
  console.error(`\n❌ audit-pricing-contract: ${violations} violación(es) detectada(s).`);
  process.exit(1);
}

console.log('✅ audit-pricing-contract: 0 violaciones en Ola 1.');
