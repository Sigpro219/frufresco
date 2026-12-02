export interface CaseReturnLike {
  id?: string | null;
  order_id?: string | null;
  product_id?: string | null;
  quantity_returned?: number | null;
  status?: string | null;
  reason?: string | null;
  notes?: string | null;
  created_at?: string | null;
  resolved_at?: string | null;
}

export interface PqrCaseLike {
  id?: string | null;
  order_id?: string | null;
  status?: string | null;
  created_at?: string | null;
  resolved_at?: string | null;
}

const PQR_TAG_REGEX = /\bPQR\s*#\s*([a-f0-9]{6,12})\b/gi;

function extractPqrShortTags(text: string): string[] {
  const tags: string[] = [];
  let match: RegExpExecArray | null;
  PQR_TAG_REGEX.lastIndex = 0;
  while ((match = PQR_TAG_REGEX.exec(text)) !== null) {
    if (match[1]) {
      tags.push(match[1].toLowerCase());
    }
  }
  return tags;
}

function parseTimestampMs(iso?: string | null): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : ms;
}

/**
 * Aísla las filas de `billing_returns` pertenecientes a un PQRS específico dentro
 * de pedidos que pueden tener múltiples PQRS históricos o simultáneos.
 */
export function filterCaseBillingReturns<T extends CaseReturnLike>(
  novelties: T[],
  pqr: PqrCaseLike | null | undefined
): T[] {
  if (!pqr?.order_id || !Array.isArray(novelties)) {
    return [];
  }

  const orderReturns = novelties.filter((n) => n && n.order_id === pqr.order_id);
  if (orderReturns.length === 0) {
    return [];
  }

  const shortId = (pqr.id || '').trim().slice(0, 8).toLowerCase();
  const pqrStatusLower = (pqr.status || '').trim().toLowerCase();
  const isClosedPqr = pqrStatusLower === 'resolved' || pqrStatusLower === 'rejected';

  const getTagStatus = (ret: T): 'mine' | 'other' | 'none' => {
    const corpus = `${ret.reason || ''} ${ret.notes || ''}`;
    const tags = extractPqrShortTags(corpus);
    if (tags.length === 0 || !shortId) return 'none';
    if (tags.some((t) => shortId.startsWith(t) || t.startsWith(shortId))) {
      return 'mine';
    }
    return 'other';
  };

  if (!isClosedPqr) {
    return orderReturns.filter((ret) => {
      const tagStatus = getTagStatus(ret);
      if (tagStatus === 'mine') return true;
      if (tagStatus === 'other') return false;
      return (ret.status || '').trim().toLowerCase() === 'pending_review';
    });
  }

  const explicitlyTagged = orderReturns.filter((ret) => getTagStatus(ret) === 'mine');
  if (explicitlyTagged.length > 0) {
    return explicitlyTagged;
  }

  const resolvedAtMs = parseTimestampMs(pqr.resolved_at);

  return orderReturns.filter((ret) => {
    if (getTagStatus(ret) === 'other') return false;
    const statusLower = (ret.status || '').trim().toLowerCase();
    if (statusLower === 'pending_review') return false;

    if (resolvedAtMs !== null) {
      const retCreatedMs = parseTimestampMs(ret.created_at);
      if (retCreatedMs !== null && retCreatedMs > resolvedAtMs + 60_000) {
        return false;
      }
    }
    return true;
  });
}
