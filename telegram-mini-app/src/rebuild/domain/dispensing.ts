import { catalogIdentity, type CatalogMedication } from './medication-barcode.ts';

export type DispensingStatus = 'rx' | 'otc' | 'restricted' | 'unknown';
export type Dispensing =
  | { status: 'rx' | 'otc' | 'restricted'; source: 'grls'; asOf: string }
  | { status: 'rx' | 'otc'; source: 'manual' };

export function dispensingLabel(status: DispensingStatus): string {
  switch (status) {
    case 'rx': return 'По рецепту';
    case 'otc': return 'Без рецепта';
    case 'restricted': return 'Особые условия';
    default: return 'Не указано';
  }
}

export function manualDispensing(value: unknown): Dispensing | null {
  return value === 'rx' || value === 'otc' ? { status: value, source: 'manual' } : null;
}

function isSnapshotDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const date = new Date(value);
  const today = new Date();
  const localDay = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  return date.getTime() <= localDay && date.toISOString().slice(0, 10) === value;
}

export function normalizeDispensing(value: unknown): Dispensing | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const { source, status, asOf } = value as Record<string, unknown>;
  if (source === 'manual') return manualDispensing(status);
  if (source !== 'grls' || !isSnapshotDate(asOf)) return null;
  if (status !== 'rx' && status !== 'otc' && status !== 'restricted') return null;
  return { source, status, asOf };
}

export function dispensingFromCatalog(card: CatalogMedication): Dispensing | null {
  return normalizeDispensing({ source: 'grls', status: card.dispensing, asOf: card.dispensing_as_of });
}

type Identity = { name: string; form: string; packageDose: string | null };

export function sameIdentity(a: Identity, b: Identity): boolean {
  return typeof a.name === 'string' && typeof b.name === 'string' && a.name.trim() === b.name.trim()
    && typeof a.form === 'string' && typeof b.form === 'string' && a.form.trim() === b.form.trim()
    && (a.packageDose === null || typeof a.packageDose === 'string')
    && (b.packageDose === null || typeof b.packageDose === 'string')
    && (a.packageDose ?? '').trim() === (b.packageDose ?? '').trim();
}

export function matchesIdentity(card: CatalogMedication, draft: Identity): boolean {
  return sameIdentity(catalogIdentity(card), draft);
}

// undefined означает недоступную часть справочника, null означает отсутствие кода.
export function cabinetDispensing(
  item: Identity & { dispensing?: Dispensing | null }, card: CatalogMedication | null | undefined,
): Dispensing | null {
  const stored = normalizeDispensing(item.dispensing);
  if (card === undefined) return stored;
  if (!card || !matchesIdentity(card, item)) return stored?.source === 'manual' ? stored : null;
  if (card.dispensing === undefined) return stored;
  const current = dispensingFromCatalog(card);
  if (stored?.source === 'manual') return current ?? stored;
  if (stored && current?.source === 'grls' && stored.asOf > current.asOf) return stored;
  return current;
}
