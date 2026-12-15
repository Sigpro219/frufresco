/**
 * Single source of truth for Camino 2 (special_agreement_models / special_agreement_model_clients)
 * vs legacy app_settings['agreement_clients:%'] resolution.
 */

export const STRUCTURAL_QUOTE_TO_MODEL: Readonly<Record<string, string>> = {
  'ab9c0c14-a27e-4317-9995-dfb4ba9bcb80': 'nutresa',
  '6572e7d6-4925-4576-8960-caca64a3c47f': 'general_mensual',
  'b5a2abae-68f1-44fe-87a3-84b1817026db': 'general_quincenal',
  '445c8f85-f693-4e05-a1fd-7c3a74c47162': 'colsubsidio',
  '5afc3173-4ced-4635-a71f-56ef57e144f8': 'colsubsidio',
};

export interface SpecialModelLinkRow {
  id: string;
  master_quote_id?: string | null;
}

export interface SpecialModelClientRow {
  model_id: string;
  client_id: string;
}

export interface AppSettingRow {
  key: string;
  value?: string | null;
}

export function isStructuralMasterQuoteId(quoteId: string): boolean {
  return Boolean(STRUCTURAL_QUOTE_TO_MODEL[quoteId]);
}

export function resolveSpecialModelIdForQuote(
  quoteId: string,
  models?: ReadonlyArray<SpecialModelLinkRow>
): string | null {
  if (models && models.length > 0) {
    const found = models.find((m) => m.master_quote_id === quoteId);
    if (found?.id) return found.id;
  }
  return STRUCTURAL_QUOTE_TO_MODEL[quoteId] ?? null;
}

/**
 * Builds unified quoteId -> clientIds links.
 * Anti-zombie rule: for any quoteId linked to special_agreement_models (or STRUCTURAL_QUOTE_TO_MODEL),
 * special_agreement_model_clients is authoritative and completely replaces app_settings['agreement_clients:%'].
 */
export function buildUnifiedMasterClientLinks(params: {
  models: ReadonlyArray<SpecialModelLinkRow>;
  modelClients: ReadonlyArray<SpecialModelClientRow>;
  appSettingsRows: ReadonlyArray<AppSettingRow>;
}): {
  linksByQuoteId: Record<string, string[]>;
  authoritativeQuoteIds: Set<string>;
} {
  const modelToClients: Record<string, string[]> = {};
  for (const row of params.modelClients) {
    if (!row.model_id || !row.client_id) continue;
    if (!modelToClients[row.model_id]) modelToClients[row.model_id] = [];
    if (!modelToClients[row.model_id].includes(row.client_id)) {
      modelToClients[row.model_id].push(row.client_id);
    }
  }

  const quoteToModel: Record<string, string> = { ...STRUCTURAL_QUOTE_TO_MODEL };
  for (const model of params.models) {
    if (model.id && model.master_quote_id) {
      quoteToModel[model.master_quote_id] = model.id;
    }
  }

  const authoritativeQuoteIds = new Set<string>();
  const linksByQuoteId: Record<string, string[]> = {};

  for (const [quoteId, modelId] of Object.entries(quoteToModel)) {
    authoritativeQuoteIds.add(quoteId);
    linksByQuoteId[quoteId] = [...(modelToClients[modelId] || [])];
  }

  for (const setting of params.appSettingsRows) {
    const key = String(setting.key || '');
    if (!key.startsWith('agreement_clients:')) continue;
    const quoteId = key.slice('agreement_clients:'.length);
    if (!quoteId || authoritativeQuoteIds.has(quoteId)) continue;

    try {
      const parsed: unknown = JSON.parse(setting.value || '[]');
      if (Array.isArray(parsed)) {
        linksByQuoteId[quoteId] = Array.from(
          new Set(parsed.filter((id): id is string => typeof id === 'string' && id.length > 0))
        );
      } else {
        linksByQuoteId[quoteId] = [];
      }
    } catch (err) {
      console.warn(`[specialAgreementLinks] Error parsing app_settings key ${key}:`, err);
      linksByQuoteId[quoteId] = [];
    }
  }

  return { linksByQuoteId, authoritativeQuoteIds };
}
