/**
 * Guarda pura anti-perfiles placeholder ("Desconocido", "No detectado", "Cliente por Correo")
 * y normalización de tokens alfanuméricos para matching de clientes (Escenario 642).
 */

export const PLACEHOLDER_COMPANY_NAMES = new Set([
  '',
  'desconocido',
  'cliente desconocido',
  'cliente por correo',
  'sin nombre',
  'n/a',
  'no detectado',
]);

function normalizeText(value?: string | null): string {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

export function isPlaceholderName(name?: string | null): boolean {
  const norm = normalizeText(name);
  return PLACEHOLDER_COMPANY_NAMES.has(norm);
}

export function isPlaceholderNit(nit?: string | null): boolean {
  const norm = normalizeText(nit);
  return norm === 'no detectado';
}

export function isPlaceholderProfile(
  prof?: { company_name?: string | null; contact_name?: string | null; nit?: string | null } | null
): boolean {
  if (!prof) return true;
  if (isPlaceholderNit(prof.nit)) return true;

  const hasCompany = prof.company_name !== undefined && prof.company_name !== null;
  if (hasCompany) {
    return isPlaceholderName(prof.company_name);
  }
  return isPlaceholderName(prof.contact_name);
}

export function normalizeNameTokensForMatch(raw?: string | null): string[] {
  const separated = normalizeText(raw)
    .replace(/([a-z])(\d)/gi, '$1 $2')
    .replace(/(\d)([a-z])/gi, '$1 $2')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

  if (!separated) return [];
  return separated
    .split(/\s+/)
    .filter((t) => t.length > 2 || /^\d+$/.test(t));
}
