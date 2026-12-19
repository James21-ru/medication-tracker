export type CatalogMedication = {
  name: string;
  form: string | null;
  dosage: string | null;
  package: string | null;
  package_quantity?: number | null;
  package_unit?: 'шт.' | 'мл' | 'г' | null;
  manufacturer: string | null;
  registration_number: string | null;
};

export type CatalogResult =
  | { status: 'found'; medication: CatalogMedication }
  | { status: 'disabled' | 'invalid' | 'unavailable' | 'not_found' | 'ambiguous' };

export type MedicationScan = {
  gtin: string;
  result: CatalogResult | { status: 'loading' };
  autofill: boolean;
};

export function readGtin(value: string, dataMatrixOnly = false): string | null {
  const code = value.replace(/\s/g, '');
  // В маркировке после AI 01 идут ровно 14 цифр GTIN. ZXing передает FNC1 как ASCII 29.
  const gs1 = /^(?:\]d2)?\x1d?(?:01|\(01\))(\d{14})(?=$|\x1d?(?:\d{2}|\(\d{2,4}\)))/.exec(code);
  const digits = gs1?.[1] ?? (dataMatrixOnly ? '' : code);
  if (!/^(?:\d{8}|\d{12,14})$/.test(digits) || /^0+$/.test(digits)) return null;
  const gtin = digits.padStart(14, '0');
  const sum = [...gtin].reduce((total, digit, index) => total + Number(digit) * (index % 2 ? 1 : 3), 0);
  return sum % 10 === 0 ? gtin : null;
}

function isMedication(value: unknown): value is CatalogMedication {
  if (!value || typeof value !== 'object') return false;
  const row = value as Record<string, unknown>;
  return typeof row.name === 'string' && !!row.name.trim() &&
    ['form', 'dosage', 'package', 'manufacturer', 'registration_number']
      .every((field) => row[field] === null || typeof row[field] === 'string');
}

async function lookupCatalogPart(directory: string, gtin: string, signal: AbortSignal): Promise<CatalogResult> {
  const part = Number(gtin.at(-2));
  const response = await fetch(`${directory}/${part}.json.gz`, {
    signal, credentials: 'omit', cache: 'no-cache', redirect: 'error', referrerPolicy: 'no-referrer',
  });
  if (!response.ok) return { status: 'unavailable' };
  const bytes = new Uint8Array(await response.arrayBuffer());
  // Некоторые серверы уже распаковывают файл по заголовку Content-Encoding.
  const text = bytes[0] === 31 && bytes[1] === 139
    ? await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text()
    : new TextDecoder().decode(bytes);
  const data = JSON.parse(text);
  if (signal.aborted || data?.version !== 1 || data.part !== part || !data.items || typeof data.items !== 'object') {
    return { status: 'unavailable' };
  }
  if (!Object.hasOwn(data.items, gtin)) return { status: 'not_found' };
  const medication = data.items[gtin];
  return isMedication(medication) ? { status: 'found', medication } : { status: 'unavailable' };
}

export async function lookupMedication(
  baseUrl: string | undefined, gtin: string, signal: AbortSignal, directory?: string,
): Promise<CatalogResult> {
  if (readGtin(gtin) !== gtin) return { status: 'invalid' };
  try {
    if (directory) return await lookupCatalogPart(directory, gtin, signal);
    const base = baseUrl?.trim().replace(/\/+$/, '');
    if (!base) return { status: 'disabled' };
    const response = await fetch(`${base}/catalog/barcode/${gtin}`, {
      signal, credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer',
    });
    if (response.status === 422) return { status: 'invalid' };
    if (!response.ok) return { status: 'unavailable' };
    const data = await response.json();
    if (data?.gtin !== gtin || !Array.isArray(data.matches)) return { status: 'unavailable' };
    if (data.matches.length === 0) return { status: 'not_found' };
    if (data.matches.length > 1) return { status: 'ambiguous' };
    const [medication] = data.matches;
    return isMedication(medication) ? { status: 'found', medication } : { status: 'unavailable' };
  } catch {
    return { status: 'unavailable' };
  }
}

const forms = ['Таблетка', 'Капсула', 'Раствор', 'Капли', 'Сироп', 'Мазь или крем', 'Другая форма'];

export function medicationForms(selected: string) {
  return selected && !forms.includes(selected) ? [selected, ...forms] : forms;
}

export type MedicationDraft = {
  name: string;
  form: string;
  packageDose: string;
  quantity: string;
  unit: string;
  expiresOn: string;
};

export function packageSize(scan: MedicationScan | null) {
  if (scan?.result.status !== 'found') return null;
  const { package_quantity: quantity, package_unit: unit } = scan.result.medication;
  if (typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity <= 0) return null;
  if (unit !== 'шт.' && unit !== 'мл' && unit !== 'г') return null;
  if (unit === 'шт.' && !Number.isSafeInteger(quantity)) return null;
  return { quantity: String(quantity), unit };
}

export function hasPackageEdits(manual: Partial<MedicationDraft>) {
  return manual.quantity !== undefined || manual.unit !== undefined || !!manual.expiresOn;
}

// Сохраняем только ручные правки. Подсказки справочника относятся к одному GTIN.
export function manualStock(manual: Partial<MedicationDraft>): Partial<MedicationDraft> {
  const stock: Partial<MedicationDraft> = {};
  if (manual.quantity !== undefined) stock.quantity = manual.quantity;
  if (manual.unit !== undefined) stock.unit = manual.unit;
  if (manual.expiresOn !== undefined) stock.expiresOn = manual.expiresOn;
  return stock;
}

export function medicationDraft(scan: MedicationScan | null, manual: Partial<MedicationDraft>): MedicationDraft {
  const item = scan?.autofill && scan.result.status === 'found' ? scan.result.medication : null;
  const size = scan?.autofill ? packageSize(scan) : null;
  return {
    name: item?.name.trim() ?? '',
    form: item?.form?.trim() || (scan ? '' : forms[0]),
    packageDose: item?.dosage?.trim() ?? '',
    quantity: size && (!manual.unit || manual.unit === size.unit) ? size.quantity : '',
    unit: size?.unit ?? 'шт.',
    expiresOn: '',
    ...manual,
  };
}
