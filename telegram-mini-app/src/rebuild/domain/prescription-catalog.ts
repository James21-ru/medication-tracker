function clean(value: string) {
  return value.replace(/[®™«»"“”]/g, '').normalize('NFC')
    .replace(/\u0451/g, 'е').replace(/\u0401/g, 'Е')
    .replace(/[\u2010-\u2014]/g, '-').replace(/\s*([+-])\s*/g, '$1').replace(/\s+/g, ' ').trim();
}

export function buildPrescriptionNames(values: Iterable<string>): string[] {
  const names = new Map<string, string>();
  for (const value of values) {
    const name = clean(value);
    if (!/\p{L}/u.test(name) || name.length > 150) continue;
    const key = name.toLowerCase();
    const previous = names.get(key);
    if (!previous || (previous === previous.toUpperCase() && name !== name.toUpperCase())) names.set(key, name);
  }
  return [...names.values()].sort(new Intl.Collator('ru').compare);
}

export type PrescriptionCombination = [name: string, form: string, dosage: string];
type CatalogEntry = { name?: string; form?: string | null; dosage?: string | null };
type Verification = 'match' | 'mismatch' | 'unknown';

function formKey(value: string) {
  return clean(value).toLowerCase().replace(/^таблетка(?= |$)/u, 'таблетки')
    .replace(/^капсула(?= |$)/u, 'капсулы').replace(/^капля(?= |$)/u, 'капли');
}

const unitNames: Record<string, string> = { mg: 'мг', mcg: 'мкг', g: 'г', ml: 'мл' };
function doseKey(value: string) {
  // Сохраняем порядок компонентов, знаменатель и все цифры, без пересчета единиц.
  return value.toLowerCase().trim().replace(/\s+/g, ' ').replace(/(\d),(?=\d)/g, '$1.')
    .replace(/(\d) *(?=[\p{L}%])/gu, '$1 ').replace(/ *([/+]) */g, '$1')
    .replace(/\p{L}+/gu, (unit) => Object.hasOwn(unitNames, unit) ? unitNames[unit] : unit);
}

export function buildPrescriptionCatalog(items: Iterable<CatalogEntry>) {
  const labels = new Set<string>();
  const byName = new Map<string, Map<string, [string, string]>>();
  for (const row of items) {
    if (typeof row?.name !== 'string') continue;
    labels.add(row.name);
    if (typeof row.form !== 'string' || typeof row.dosage !== 'string') continue;
    const form = formKey(row.form);
    const dose = doseKey(row.dosage);
    if (!form || !dose) continue;
    const key = clean(row.name).toLowerCase();
    const group = byName.get(key) ?? new Map<string, [string, string]>();
    group.set(form + '\0' + dose, [form, dose]);
    byName.set(key, group);
  }
  const names = buildPrescriptionNames(labels);
  const combinations: PrescriptionCombination[] = [];
  for (const name of names) {
    const group = byName.get(name.toLowerCase());
    if (group) for (const [form, dose] of group.values()) combinations.push([name, form, dose]);
  }
  return { names, combinations };
}

// Смешение алфавитов влияет только на порядок подсказок, без точного совпадения.
const lookalikes: Record<string, string> = { a: 'а', c: 'с', e: 'е', k: 'к', o: 'о', p: 'р', x: 'х', y: 'у' };
function* words(key: string) {
  for (const match of key.matchAll(/\p{L}{5,}/gu)) {
    const word = match[0];
    const rest = key.slice(0, match.index) + '\0' + key.slice(match.index! + word.length);
    yield { rest, word: word.replace(/[acekopxy]/g, (letter) => lookalikes[letter]) };
  }
}

// Расстояние с учетом перестановки соседних букв. Память переиспользуется для всех кандидатов запроса.
function distanceFrom(word: string, limit: number) {
  const length = word.length;
  let previous = new Uint16Array(length + 1);
  let current = new Uint16Array(length + 1);
  let before = new Uint16Array(length + 1);
  return (other: string) => {
    if (Math.abs(length - other.length) > limit) return limit + 1;
    for (let i = 0; i <= length; i++) previous[i] = i;
    for (let j = 1; j <= other.length; j++) {
      current[0] = j;
      let best = j;
      for (let i = 1; i <= length; i++) {
        let score = Math.min(previous[i] + 1, current[i - 1] + 1,
          previous[i - 1] + Number(word[i - 1] !== other[j - 1]));
        if (i > 1 && j > 1 && word[i - 2] === other[j - 1] && word[i - 1] === other[j - 2]) {
          score = Math.min(score, before[i - 2] + 1);
        }
        current[i] = score;
        best = Math.min(best, score);
      }
      if (best > limit) return limit + 1;
      const temp = before;
      before = previous;
      previous = current;
      current = temp;
    }
    return previous[length];
  };
}

export function createPrescriptionLookup(names: string[], combinations: PrescriptionCombination[] = []) {
  const known = new Set<string>();
  const index = new Map<string, { name: string; word: string }[]>();
  for (const name of names) {
    const key = clean(name).toLowerCase();
    if (!key || key.length > 150 || known.has(key)) continue;
    known.add(key);
    for (const { word, rest } of words(key)) {
      const group = index.get(rest) ?? [];
      group.push({ name, word });
      index.set(rest, group);
    }
  }

  const variants = new Map<string, [string, string][]>();
  for (const [name, form, dose] of combinations) {
    const key = clean(name).toLowerCase();
    if (!known.has(key) || !form.trim() || !dose.trim()) continue;
    const pairs = variants.get(key) ?? [];
    pairs.push([formKey(form), doseKey(dose)]);
    variants.set(key, pairs);
  }
  const verify = (name: string, form: string, packageDose: string): Verification => {
    if (!name || !form || !packageDose) return 'unknown';
    const pairs = variants.get(clean(name).toLowerCase());
    const kind = formKey(form);
    const dose = doseKey(packageDose);
    if (!pairs || !kind || !dose || kind === 'другая форма' || kind === 'мазь или крем') return 'unknown';
    let incomplete = false;
    for (const [storedForm, storedDose] of pairs) {
      if (storedDose !== dose) continue;
      if (storedForm === kind) return 'match';
      // Общая форма не подтверждает тип высвобождения или способ применения.
      if (storedForm.startsWith(kind + ' ') || kind.startsWith(storedForm + ' ')) incomplete = true;
    }
    return incomplete ? 'unknown' : 'mismatch';
  };

  const suggest = (key: string, similarOnly: boolean) => {
    let nearest = Infinity;
    const suggestions: string[] = [];
    // Разрешаем опечатку в одном слове. Все числа, знаки и остальные слова должны совпадать.
    for (const { word, rest } of words(key)) {
      const group = index.get(rest);
      if (!group) continue;
      const limit = !similarOnly && word.length >= 9 ? 2 : 1;
      const compare = distanceFrom(word, limit);
      for (const item of group) {
        const distance = compare(item.word);
        if (distance > limit || distance > nearest) continue;
        if (similarOnly && !distance && clean(item.name).toLowerCase() === key) continue;
        if (distance < nearest) {
          nearest = distance;
          suggestions.length = 0;
        }
        suggestions.push(item.name);
      }
    }
    return suggestions.sort((a, b) => a.localeCompare(b, 'ru')).slice(0, similarOnly ? 2 : 3);
  };
  const lookup = (query: string) => {
    const key = clean(query).toLowerCase();
    const exact = known.has(key);
    return { exact, suggestions: exact || key.length > 150 ? [] : suggest(key, false) };
  };
  const neighbors = new Map<string, string[]>();
  const similar = (name: string) => {
    const key = clean(name).toLowerCase();
    if (!known.has(key)) return [];
    if (!neighbors.has(key)) neighbors.set(key, suggest(key, true));
    return neighbors.get(key)!.slice();
  };
  return Object.assign(lookup, { has: (name: string) => known.has(clean(name).toLowerCase()), verify, similar });
}
