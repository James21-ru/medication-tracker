import type { LifeCareData, Medication } from './models.ts';
import {
  forecastStock, normalizeStockReminder, shouldRemindStock, type StockForecast,
} from '../../../../supabase/functions/_shared/stock.ts';

export {
  consumeStock, isStockAmount, isStockUnit, normalizeStockReminder, occursOn, shouldRemindStock,
  type StockForecast, type StockReminder, type StockUnit,
} from '../../../../supabase/functions/_shared/stock.ts';

export type StockEntry = {
  medication: Medication;
  cabinet: string;
  forecast: StockForecast;
};

export function localDay(now = new Date()): string {
  const two = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

export function stockPriority(a: StockForecast, b: StockForecast) {
  const rank = (item: StockForecast) => item.status === 'empty' ? 0 : item.daysLeft === 0 ? 1 : 2;
  return rank(a) - rank(b)
    || (a.shortageOn ?? '9999-12-31').localeCompare(b.shortageOn ?? '9999-12-31')
    || (a.shortageTime ?? '').localeCompare(b.shortageTime ?? '');
}

export function stockOverview(data: LifeCareData, today: string) {
  const forecasts = forecastStock(data, today);
  const cabinets = new Map(data.cabinets.map((cabinet) => [cabinet.id, cabinet.name]));
  const reminders: StockEntry[] = [];
  for (const medication of data.medications) {
    const forecast = forecasts.get(medication.id);
    const cabinet = cabinets.get(medication.cabinetId);
    if (forecast && cabinet && shouldRemindStock(forecast, normalizeStockReminder(medication.stockReminder))) {
      reminders.push({ medication, forecast, cabinet });
    }
  }
  reminders.sort((a, b) => stockPriority(a.forecast, b.forecast) || a.medication.name.localeCompare(b.medication.name, 'ru'));
  return { reminders, forecasts, today };
}

export type StockOverview = ReturnType<typeof stockOverview>;

const number = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 6 });
export const amountText = (value: number, unit: string) => `${number.format(value)} ${unit}`;
export const dayText = (date: string) => new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric', month: 'long',
}).format(new Date(date + 'T12:00:00'));

export function dayCount(count: number) {
  const plural = count % 100 >= 11 && count % 100 <= 14 ? 'дней'
    : count % 10 === 1 ? 'день' : [2, 3, 4].includes(count % 10) ? 'дня' : 'дней';
  return `${count} ${plural}`;
}

export function shortageText(forecast: StockForecast) {
  const { shortageOn, shortageTime, daysLeft } = forecast;
  if (!shortageOn) return '';
  const when = daysLeft === 0 ? 'сегодня' : daysLeft === 1 ? 'завтра' : dayText(shortageOn);
  return `Не хватит на прием ${when}${shortageTime ? ' в ' + shortageTime : ''}`;
}

export function reminderText(medication: Medication, forecast: StockForecast) {
  if (forecast.awaitingPackage) return 'После этого можно настроить напоминание о запасе.';
  const settings = normalizeStockReminder(medication.stockReminder);
  if (!settings.enabled) return 'Выключено';
  if (forecast.mode === 'mixed') return 'Проверьте единицы учета';
  const rule = forecast.mode === 'schedule' ? `За ${dayCount(settings.days)}`
    : forecast.threshold > 0 ? `При остатке ${amountText(forecast.threshold, forecast.unit)} или меньше` : 'Когда запас закончится';
  return settings.telegram ? rule + ' · Telegram' : rule;
}
