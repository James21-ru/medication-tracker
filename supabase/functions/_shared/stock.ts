export type StockReminder = {
  enabled: boolean;
  days: number;
  threshold: number | null;
  telegram: boolean;
};

export type StockUnit = 'шт.' | 'мл' | 'г';
export function isStockUnit(value: unknown): value is StockUnit {
  return value === 'шт.' || value === 'мл' || value === 'г';
}

export type StockForecast = {
  awaitingPackage?: true;
  status: 'ok' | 'low' | 'empty' | 'unknown';
  quantity: number;
  unit: string;
  mode: 'schedule' | 'quantity' | 'mixed';
  threshold: number;
  daysLeft: number | null;
  shortageOn: string | null;
  shortageTime: string | null;
  expiresSoon: string | null;
  expiredQuantity: number;
  courseCovered: boolean;
};

export function normalizeStockReminder(value: unknown): StockReminder {
  const options = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const { days, threshold } = options;
  const enabled = options.enabled !== false;
  return {
    enabled,
    days: typeof days === 'number' && Number.isInteger(days) && days >= 1 && days <= 30 ? days : 3,
    threshold: typeof threshold === 'number' && threshold >= 0 && threshold <= 1_000_000
      && Math.round(threshold * 1000) / 1000 === threshold ? threshold : null,
    telegram: options.enabled === true && options.telegram === true,
  };
}

export function shouldRemindStock(forecast: StockForecast, settings: StockReminder): boolean {
  return settings.enabled && !forecast.courseCovered && (forecast.status === 'low' || forecast.status === 'empty');
}

type Calendar = {
  active: boolean;
  frequency: string;
  startOn: string;
  endOn?: string | null;
  weekdays?: readonly number[];
  intervalDays?: number | null;
  activeDays?: number | null;
  restDays?: number | null;
};
type Schedule = Calendar & {
  id: string;
  medicationId: string;
  times: readonly { id: string; time: string; quantity: number; unit: string }[];
};
type Pack = { medicationId: string; quantity: number; unit: string; expiresOn?: string | null };
export type StockData = {
  medications?: readonly { id: string; stockReminder?: unknown; initialUnit?: unknown }[];
  packages?: readonly Pack[];
  schedules?: readonly Schedule[];
  doseRecords?: readonly { slotId: string; status: string }[];
};

// 90 календарных дней с сегодняшнего дня. За пределами горизонта дата нехватки неизвестна.
const HORIZON = 90;
const DAY = 86_400_000;
const SCALE = 1_000_000;

// Локальная дата уже выбрана вызывающей стороной. UTC нужен только для арифметики без переходов на летнее время.
function dayNumber(value: unknown): number {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return NaN;
  const stamp = Date.parse(value);
  return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0, 10) === value ? stamp / DAY : NaN;
}

function calendar(schedule: Calendar) {
  const start = dayNumber(schedule.startOn);
  const end = schedule.endOn == null ? Infinity : dayNumber(schedule.endOn);
  if (!(start <= end)) return null;
  let matches: (day: number) => boolean;
  switch (schedule.frequency) {
    case 'daily':
      matches = () => true;
      break;
    case 'weekdays': {
      const days = schedule.weekdays;
      if (!Array.isArray(days) || !days.length || days.some((day) => !Number.isInteger(day) || day < 0 || day > 6)) return null;
      matches = (day) => days.includes(((day + 4) % 7 + 7) % 7);
      break;
    }
    case 'interval': {
      const interval = schedule.intervalDays ?? 2;
      if (!Number.isSafeInteger(interval) || interval < 2) return null;
      matches = (day) => (day - start) % interval === 0;
      break;
    }
    case 'cycle': {
      const active = schedule.activeDays ?? 1, rest = schedule.restDays ?? 1;
      if (!Number.isSafeInteger(active) || !Number.isSafeInteger(rest) || active < 1 || rest < 1) return null;
      matches = (day) => (day - start) % (active + rest) < active;
      break;
    }
    default: return null;
  }
  return { end, occurs: (day: number) => day >= start && day <= end && matches(day) };
}

export function occursOn(schedule: Calendar, date: string): boolean {
  return schedule?.active === true && calendar(schedule)?.occurs(dayNumber(date)) === true;
}

function byMedication<T extends { medicationId: string }>(rows?: readonly T[]) {
  const groups = new Map<string, T[]>();
  if (Array.isArray(rows)) {
    for (const row of rows) {
      if (!row?.medicationId) continue;
      const group = groups.get(row.medicationId);
      if (group) group.push(row);
      else groups.set(row.medicationId, [row]);
    }
  }
  return groups;
}

// Считаем в целых миллионных долях единицы, чтобы несколько доз по 0,1 точно помещались в 0,3.
function scaled(value: number) {
  // После прежних списаний в дробных единицах мог остаться машинный ноль.
  if (typeof value === 'number' && Math.abs(value) < 1e-10) return 0;
  if (!Number.isFinite(value) || value < 0) return NaN;
  const amount = Math.round(value * SCALE);
  if (!Number.isSafeInteger(amount) || amount <= 0) return NaN;
  // Допускаем погрешность прежних вычислений, но не округляем введенное количество до другой дозы.
  return Math.abs(value - amount / SCALE) <= 1e-10 ? amount : NaN;
}

export function isStockAmount(value: number) {
  return value === 0 || (value > 0 && scaled(value) / SCALE === value);
}

// Одни правила списания для отметок в приложении и чате. Сначала ближайший срок годности.
// Исходные упаковки остаются неизменными, в том числе при нехватке.
export function consumeStock<T extends Pack>(packs: T[], dose: Pick<Pack, 'medicationId' | 'unit' | 'quantity'>, today: string) {
  const first = dayNumber(today);
  let remaining = scaled(dose.quantity);
  const candidates = packs.flatMap((pack, index) => {
    if (pack.medicationId !== dose.medicationId || pack.unit !== dose.unit) return [];
    const expires = pack.expiresOn == null ? Infinity : dayNumber(pack.expiresOn);
    const amount = scaled(pack.quantity);
    return expires >= first && amount > 0 ? [{ index, expires, amount }] : [];
  }).sort((a, b) => a.expires - b.expires);
  const total = candidates.reduce((sum, pack) => sum + pack.amount, 0);
  const available = total / SCALE;
  if (!(remaining > 0) || !Number.isSafeInteger(total) || remaining > total) return { available, packages: null };
  const packages = packs.slice();
  for (const { index, amount } of candidates) {
    const used = Math.min(remaining, amount);
    packages[index] = { ...packs[index], quantity: (amount - used) / SCALE };
    remaining -= used;
    if (!remaining) break;
  }
  return { available, packages };
}

type Dose = { time: string; prefix: string; amount: number; occurs: (day: number) => boolean };

function forecastOne(
  packs: Pack[], schedules: Schedule[], settings: StockReminder, first: number,
  dates: string[], completed: Map<string, Set<string>>,
): StockForecast {
  const unknown: StockForecast = {
    status: 'unknown', mode: 'mixed', quantity: 0, unit: '', threshold: settings.threshold ?? 0,
    daysLeft: null, shortageOn: null, shortageTime: null, expiresSoon: null, expiredQuantity: 0, courseCovered: false,
  };
  if (!Number.isFinite(first)) return unknown;
  const stock: { expires: number; amount: number }[] = [];
  const units = new Set<string>();
  let quantity = 0, expired = 0, nearest = Infinity;
  for (const pack of packs) {
    const amount = scaled(pack.quantity);
    if (amount === 0) continue;
    const expires = pack.expiresOn == null ? Infinity : dayNumber(pack.expiresOn);
    if (!Number.isFinite(amount) || typeof pack.unit !== 'string' || !pack.unit.trim() || Number.isNaN(expires)) return unknown;
    units.add(pack.unit);
    if (expires < first) { expired += amount; continue; }
    quantity += amount;
    nearest = Math.min(nearest, expires);
    stock.push({ expires, amount });
  }
  if (!Number.isSafeInteger(quantity) || !Number.isSafeInteger(expired)) return unknown;

  const doses: Dose[] = [];
  const slots = new Set<string>();
  let courseEnd = -Infinity, asNeeded = false;
  for (const schedule of schedules) {
    if (schedule.active !== true) continue;
    if (schedule.frequency === 'as-needed') { asNeeded = true; continue; }
    const plan = calendar(schedule);
    if (!plan) return unknown;
    courseEnd = Math.max(courseEnd, plan.end);
    if (plan.end < first) continue;
    if (typeof schedule.id !== 'string' || !schedule.id || !Array.isArray(schedule.times) || !schedule.times.length) return unknown;
    for (const time of schedule.times) {
      const amount = scaled(time?.quantity);
      if (!(amount > 0) || typeof time.unit !== 'string' || !time.unit.trim()
        || typeof time.id !== 'string' || !time.id || typeof time.time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time.time)) return unknown;
      const prefix = `${schedule.id}:${time.id}:`;
      if (slots.has(prefix)) return unknown;
      slots.add(prefix);
      units.add(time.unit);
      doses.push({ time: time.time, prefix, amount, occurs: plan.occurs });
    }
  }
  if (!units.size) for (const pack of packs) if (typeof pack.unit === 'string' && pack.unit.trim()) units.add(pack.unit);
  if (units.size > 1) return unknown;
  const unit = units.values().next().value ?? 'шт.';
  const threshold = settings.threshold ?? (unit === 'шт.' || unit === 'шт' ? 2 : 0);
  const planned = doses.length > 0 || (courseEnd !== -Infinity && !asNeeded);
  const result: StockForecast = {
    ...unknown, mode: planned ? 'schedule' : 'quantity', quantity: quantity / SCALE, unit, threshold,
    status: quantity === 0 ? 'empty' : 'ok', expiredQuantity: expired / SCALE,
    expiresSoon: nearest <= first + 30 ? dates[nearest - first] : null,
  };
  if (!planned) {
    if (quantity > 0 && result.quantity <= threshold) result.status = 'low';
    return result;
  }

  stock.sort((a, b) => a.expires - b.expires);
  doses.sort((a, b) => a.time < b.time ? -1 : a.time > b.time ? 1 : 0);
  let cursor = 0;
  for (let offset = 0; offset < dates.length && first + offset <= courseEnd; offset++) {
    const day = first + offset, date = dates[offset];
    const recorded = completed.get(date);
    for (const dose of doses) {
      if (!dose.occurs(day) || recorded?.has(dose.prefix + date)) continue;
      let remaining = dose.amount;
      while (remaining > 0 && cursor < stock.length) {
        const pack = stock[cursor];
        if (pack.expires < day) { cursor++; continue; }
        const used = Math.min(pack.amount, remaining);
        remaining -= used;
        pack.amount -= used;
        if (pack.amount === 0) cursor++;
      }
      if (remaining > 0) {
        result.daysLeft = offset;
        result.shortageOn = date;
        result.shortageTime = dose.time;
        if (quantity > 0 && offset <= settings.days) result.status = 'low';
        return result;
      }
    }
  }
  result.courseCovered = !asNeeded && courseEnd < first + dates.length;
  return result;
}

export function forecastStock<T extends StockData>(data: T | null | undefined, today: string): Map<string, StockForecast> {
  const result = new Map<string, StockForecast>();
  if (!Array.isArray(data?.medications) || !data.medications.length) return result;
  const first = dayNumber(today);
  const dates = Number.isFinite(first)
    ? Array.from({ length: HORIZON }, (_, offset) => new Date((first + offset) * DAY).toISOString().slice(0, 10))
    : [];
  const packs = byMedication(data.packages), schedules = byMedication(data.schedules);
  const completed = new Map<string, Set<string>>();
  if (Array.isArray(data.doseRecords)) {
    for (const record of data.doseRecords) {
      if (typeof record?.slotId !== 'string' || (record.status !== 'taken' && record.status !== 'skipped')) continue;
      const date = record.slotId.slice(-10);
      if (date < today || date > dates[dates.length - 1]) continue;
      if (!completed.has(date)) completed.set(date, new Set());
      completed.get(date)!.add(record.slotId);
    }
  }
  for (const medication of data.medications) {
    const id = medication?.id;
    if (typeof id !== 'string' || !id) continue;
    const settings = normalizeStockReminder(medication.stockReminder);
    const forecast = forecastOne(packs.get(id) ?? [], schedules.get(id) ?? [], settings, first, dates, completed);
    // До первой упаковки запас импортированного препарата неизвестен. Пустая упаковка уже означает ноль.
    if (isStockUnit(medication.initialUnit) && !packs.has(id)) {
      result.set(id, {
        ...forecast, awaitingPackage: true, status: 'unknown', unit: medication.initialUnit,
        shortageOn: null, shortageTime: null, daysLeft: null, courseCovered: false,
      });
    } else result.set(id, forecast);
  }
  return result;
}
