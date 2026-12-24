import type { LifeCareData, Medication } from './models.ts';
import { isStockUnit, type StockUnit } from './stock.ts';

export type PrescriptionRow = {
  id: string;
  name: string;
  form: string;
  packageDose: string;
  initialUnit: StockUnit;
};

type Identity = Pick<Medication, 'name' | 'form' | 'packageDose'> & Partial<Pick<Medication, 'cabinetId'>>;
const clean = (s: string) => s.trim().replace(/\s+/g, ' ');
const key = (s: string) => clean(s).toLowerCase().normalize('NFC');
const nameKey = (s: string) => key(s.replace(/[®™]/gu, ''));
const units = new Map([['mg', 'мг'], ['mcg', 'мкг'], ['ml', 'мл'], ['g', 'г'], ['µg', 'мкг'], ['μg', 'мкг']]);

// Сравниваем написание без пересчета единиц, округления или склейки раздельных чисел.
function doseKey(value: string | null) {
  return key(value ?? '').replace(/(\d+)[.,](\d+)/gu, (_, whole: string, fraction: string) => {
    const tail = fraction.replace(/0+$/, '');
    return tail ? whole + '.' + tail : whole;
  }).replace(/\p{L}+/gu, (word) => units.get(word) ?? word)
    .replace(/(\d)\s+(?=[\p{L}%])/gu, '$1').replace(/\s*([/+])\s*/gu, '$1');
}

export function unsafeDose(value: string): boolean {
  const text = clean(value);
  if (!text) return false;
  const leadingZero = /(?:^|[^\d.,])0\d/u.test(text);
  const brokenDecimal = /(?:^|[^\d])[.,]\d|\d[.,](?!\d)|\d[.,]\d+[.,]\d/u.test(text);
  const brokenRatio = /^\/|\/\s*(?:$|[+/)]|0(?:[.,]0+)?(?![\d.,]))/u.test(text);
  const zero = /(?:^|[+/]\s*)0(?:[.,]0+)?(?=$|\s|[%\p{L}])/u.test(text);
  const splitNumber = /\d\s+[.,]\s*\d|\d[.,]\s+\d/u.test(text);
  return leadingZero || brokenDecimal || brokenRatio || zero || splitNumber;
}

export function prescriptionKey(item: Identity) {
  return JSON.stringify([nameKey(item.name), key(item.form), doseKey(item.packageDose)]);
}

const lookalikes = new Map([['a', 'а'], ['c', 'с'], ['e', 'е'], ['k', 'к'], ['o', 'о'], ['p', 'р'], ['x', 'х'], ['y', 'у']]);
const visual = (s: string) => s.replace(/[acekopxy]/gu, (letter) => lookalikes.get(letter)!);

export function prescriptionConflict(left: Identity, right: Identity): 'exact' | 'possible' | null {
  if (left.cabinetId && right.cabinetId && left.cabinetId !== right.cabinetId) return null;
  if (key(left.form) !== key(right.form)) return null;
  const a = nameKey(left.name), b = nameKey(right.name);
  if (!a || !b) return null;
  // Созвучие и одна похожая буква не дают оснований объединять карточки.
  if (a !== b && (a.length < 4 || visual(a) !== visual(b))) return null;
  const first = doseKey(left.packageDose), second = doseKey(right.packageDose);
  if (first && second && first !== second) return null;
  return a === b && first === second ? 'exact' : 'possible';
}

// В хранилище попадают только подтвержденные поля. Текст документа остается в окне проверки.
export function importPrescription(data: LifeCareData, cabinetId: string, rows: PrescriptionRow[]): LifeCareData {
  if (!data.cabinets.some((item) => item.id === cabinetId)) throw new Error('Аптечка больше не доступна.');
  if (!rows.length) throw new Error('Выберите хотя бы один препарат.');
  const existing = new Map(data.medications.map((item) => [item.id, item]));
  const keys = new Set(data.medications.filter((item) => item.cabinetId === cabinetId).map(prescriptionKey));
  const additions: Medication[] = [];
  const createdAt = new Date().toISOString();
  for (const row of rows) {
    const name = clean(row.name), form = clean(row.form), packageDose = clean(row.packageDose);
    if (!row.id || !nameKey(name) || !form || name.length > 150 || packageDose.length > 80 || !isStockUnit(row.initialUnit)) {
      throw new Error('Проверьте название, форму, дозировку и единицу учета.');
    }
    if (unsafeDose(packageDose)) throw new Error('Проверьте запись дозировки по упаковке или оставьте поле пустым.');
    const identity = prescriptionKey(row);
    const previous = existing.get(row.id);
    if (previous) {
      if (previous.cabinetId === cabinetId && prescriptionKey(previous) === identity
          && previous.initialUnit === row.initialUnit) continue;
      throw new Error('Карточка уже изменилась. Проверьте аптечку.');
    }
    if (keys.has(identity)) throw new Error('Одинаковые препараты уже есть в списке или аптечке.');
    const medication: Medication = {
      id: row.id, cabinetId, createdAt, name, form, packageDose: packageDose || null,
      initialUnit: row.initialUnit, category: null, barcode: null, dispensing: null,
    };
    keys.add(identity);
    existing.set(row.id, medication);
    additions.push(medication);
  }
  if (existing.size > 1000) throw new Error('В аптечках может быть до 1000 препаратов.');
  return additions.length ? { ...data, medications: [...data.medications, ...additions] } : data;
}
