import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildUnifiedMasterClientLinks,
  resolveSpecialModelIdForQuote,
  type AppSettingRow,
  type SpecialModelClientRow,
  type SpecialModelLinkRow,
} from '../../src/lib/commercial/specialAgreementLinks';
import { isOrderUnpricedOffAgreement } from '../../src/lib/commercial/billingOrderUtils';

interface GoldenCase {
  caseId: string;
  category: string;
  description: string;
  input: Record<string, unknown>;
  expected: Record<string, unknown>;
}

const GOLDEN_PATH = path.resolve(process.cwd(), 'tests/golden/pricing-golden-cases.json');
const goldenCases = JSON.parse(fs.readFileSync(GOLDEN_PATH, 'utf8')) as GoldenCase[];

function computeInclusiveIva(unitPrice: number, quantity: number, ivaRate: number) {
  const lineGross = unitPrice * quantity;
  const lineTax = ivaRate > 0 ? Math.round(lineGross * (ivaRate / (100 + ivaRate))) : 0;
  const lineSubtotal = lineGross - lineTax;
  return { lineGross, lineTax, lineSubtotal };
}

test(`Golden Dataset Precios: ${goldenCases.length} casos canónicos del Gemba`, async (t) => {
  assert.ok(goldenCases.length >= 8, 'El Golden Dataset debe tener al menos 8 casos canónicos');

  for (const gc of goldenCases) {
    await t.test(`${gc.caseId} — ${gc.description}`, () => {
      if (gc.category === 'camino2_links') {
        const res = buildUnifiedMasterClientLinks({
          models: gc.input.models as SpecialModelLinkRow[],
          modelClients: gc.input.modelClients as SpecialModelClientRow[],
          appSettingsRows: gc.input.appSettingsRows as AppSettingRow[],
        });
        const quoteId = String(gc.input.quoteId);
        assert.equal(res.authoritativeQuoteIds.has(quoteId), Boolean(gc.expected.isAuthoritative));
        assert.deepEqual(res.linksByQuoteId[quoteId], gc.expected.clientIds);
        return;
      }

      if (gc.category === 'resolve_model_id') {
        const models = gc.input.models as SpecialModelLinkRow[];
        const queries = gc.input.queries as Array<{ quoteId: string; expectedModelId: string | null }>;
        for (const q of queries) {
          assert.equal(resolveSpecialModelIdForQuote(q.quoteId, models), q.expectedModelId);
        }
        return;
      }

      if (gc.category === 'unpriced_guard') {
        if (gc.input.order) {
          const actual = isOrderUnpricedOffAgreement(
            gc.input.order as Parameters<typeof isOrderUnpricedOffAgreement>[0]
          );
          assert.equal(actual, Boolean(gc.expected.isUnpricedOffAgreement));
          return;
        }
        if (Array.isArray(gc.input.orders)) {
          for (const ord of gc.input.orders) {
            const actual = isOrderUnpricedOffAgreement(
              ord as Parameters<typeof isOrderUnpricedOffAgreement>[0]
            );
            assert.equal(actual, false);
          }
          return;
        }
      }

      if (gc.category === 'iva_inclusivo') {
        const lines = gc.input.lines as Array<{ unitPrice: number; quantity: number; ivaRate: number }>;
        const computed = lines.map((l) => computeInclusiveIva(l.unitPrice, l.quantity, l.ivaRate));
        assert.deepEqual(computed, gc.expected.lineTotals);
        const totalGross = computed.reduce((acc, l) => acc + l.lineGross, 0);
        const totalTax = computed.reduce((acc, l) => acc + l.lineTax, 0);
        const totalSubtotal = computed.reduce((acc, l) => acc + l.lineSubtotal, 0);
        assert.equal(totalGross, gc.expected.totalGross);
        assert.equal(totalTax, gc.expected.totalTax);
        assert.equal(totalSubtotal, gc.expected.totalSubtotal);
        return;
      }

      assert.fail(`Categoría Golden desconocida: ${gc.category}`);
    });
  }
});
