import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeLifeCareData } from '../src/rebuild/domain/models.ts';
import { dayCount, isStockAmount, reminderText, shortageText, stockOverview } from '../src/rebuild/domain/stock.ts';
import {
  consumeStock, forecastStock, normalizeStockReminder, occursOn, shouldRemindStock, type StockData,
} from '../../supabase/functions/_shared/stock.ts';

const today = '2026-03-28';
const defaults = normalizeStockReminder(null);
const medication = { id: 'm' };
const pack = (quantity: number, expiresOn: string | null = null, unit = 'шт.') => ({ medicationId: 'm', quantity, unit, expiresOn });
const dose = (id = 'a', time = '08:00', quantity = 1, unit = 'шт.') => ({ id, time, quantity, unit });
const daily = { medicationId: 'm', id: 's', active: true, startOn: today, frequency: 'daily', times: [dose()] };
const forecast = (input: StockData, date = today) => forecastStock({ medications: [medication], ...input }, date).get('m')!;

test('Общий список учитывает все аптечки, сохраняет старые записи и показывает пустые запасы первыми', () => {
  const data = normalizeLifeCareData({
    version: 2,
    cabinets: [{ id: 'a', name: 'Учебная' }, { id: 'b', name: 'Поездка' }],
    medications: [
      { id: 'm', cabinetId: 'a', name: 'Пример А', form: 'Таблетка' },
      { id: 'n', cabinetId: 'b', name: 'Пример Б', form: 'Капли' },
      { id: 'off', cabinetId: 'b', name: 'Пример В', form: 'Капли', stockReminder: { enabled: false } },
    ],
    packages: [{ ...pack(1), id: 'p' }],
    schedules: [daily],
  });
  const { reminders, forecasts } = stockOverview(data, today);
  assert.deepEqual(reminders.map((item) => item.cabinet), ['Поездка', 'Учебная']);
  assert.equal(forecasts.get('off')?.status, 'empty');
  assert.equal(data.medications[0].stockReminder, undefined);
  assert.equal(shortageText(reminders[1].forecast), 'Не хватит на прием завтра в 08:00');
  assert.equal(reminderText(data.medications[0], reminders[1].forecast), 'За 3 дня');
  assert.deepEqual([1, 3, 11, 14, 21, 22, 30].map(dayCount), ['1 день', '3 дня', '11 дней', '14 дней', '21 день', '22 дня', '30 дней']);
});

test('Назначение без упаковки сохраняет единицу учета и не создает ложных предупреждений', () => {
  for (const unit of ['шт.', 'мл', 'г']) {
    const data = normalizeLifeCareData({
      version: 2, cabinets: [{ id: 'cab', name: 'Учебная' }],
      medications: [{ id: 'm', cabinetId: 'cab', name: 'Пример', form: 'Форма', initialUnit: unit }],
    });
    assert.equal(data.medications[0].initialUnit, unit);
    assert.deepEqual(data.packages, []);
    assert.deepEqual(data.schedules, []);
    const before = stockOverview(data, today);
    const initial = before.forecasts.get('m')!;
    assert.equal(initial.unit, unit);
    assert.equal(initial.status, 'unknown');
    assert.equal(initial.awaitingPackage, true);
    assert.equal(shouldRemindStock(initial, defaults), false);
    assert.deepEqual(before.reminders, []);

    const planned = normalizeLifeCareData({ ...data, schedules: [{ ...daily, times: [dose('a', '09:00', 1, unit)] }] });
    const pending = stockOverview(planned, today);
    assert.equal(pending.forecasts.get('m')?.unit, unit);
    assert.equal(pending.forecasts.get('m')?.shortageOn, null);
    assert.equal(pending.forecasts.get('m')?.courseCovered, false);
    assert.deepEqual(pending.reminders, []);

    for (const quantity of [1, 0]) {
      const withPack = normalizeLifeCareData({ ...planned, packages: [{ ...pack(quantity, null, unit), id: 'p' }] });
      const after = stockOverview(withPack, today);
      assert.equal(after.forecasts.get('m')?.awaitingPackage, undefined);
      assert.equal(after.forecasts.get('m')?.status, quantity ? 'low' : 'empty');
      assert.equal(after.reminders.length, 1);
    }
  }
});

test('Первая упаковка задает фактическую единицу, неизвестные единицы назначения игнорируются', () => {
  const data = normalizeLifeCareData({
    version: 2, cabinets: [{ id: 'cab', name: 'Учебная' }],
    medications: [
      { id: 'm', cabinetId: 'cab', name: 'Пример А', form: 'Форма', initialUnit: 'г' },
      { id: 'n', cabinetId: 'cab', name: 'Пример Б', form: 'Форма', initialUnit: 'мг' },
    ],
    packages: [{ ...pack(50, null, 'мл'), id: 'p' }],
  });
  assert.equal(data.medications[1].initialUnit, undefined);
  const result = stockOverview(data, today);
  assert.equal(result.forecasts.get('m')?.unit, 'мл');
  assert.equal(result.forecasts.get('m')?.status, 'ok');
  assert.equal(result.forecasts.get('n')?.status, 'empty');
  assert.deepEqual(result.reminders.map((entry) => entry.medication.id), ['n']);
});

test('Уведомления в Telegram требуют явного включения, настройки ограничены по диапазону и точности', () => {
  assert.deepEqual(defaults, { enabled: true, days: 3, threshold: null, telegram: false });
  for (const value of [null, [], 'true', { days: 0, threshold: -1, telegram: 1 }, { days: 31, threshold: 1_000_001, telegram: 'true' },
    { days: 1.5, threshold: 1.0001 }, { days: '2', threshold: '0' }, { days: Infinity, threshold: NaN }]) {
    assert.deepEqual(normalizeStockReminder(value), defaults);
  }
  for (const threshold of [0, 0.001, 1.01, 1_000_000]) {
    const settings = { enabled: true, telegram: true, days: 30, threshold };
    assert.deepEqual(normalizeStockReminder(settings), settings);
  }
  assert.deepEqual(normalizeStockReminder({ enabled: false, days: 1, telegram: true }), { ...defaults, enabled: false, days: 1 });
});

test('Telegram требует двух явных согласий, у старой записи без enabled отправка выключена', () => {
  assert.equal(normalizeStockReminder({ telegram: true }).telegram, false);
  for (const enabled of [false, undefined, null, 1, 'true']) {
    assert.equal(normalizeStockReminder({ enabled, telegram: true }).telegram, false);
    assert.equal(normalizeStockReminder({ enabled: true, telegram: enabled }).telegram, false);
  }
  assert.equal(normalizeStockReminder({ enabled: true, telegram: true }).telegram, true);
});

test('Без расписания и по необходимости используются пороги в единицах запаса', () => {
  assert.equal(forecast({ packages: [pack(3)] }).status, 'ok');
  const low = forecast({ packages: [pack(2)] });
  assert.equal(low.mode, 'quantity');
  assert.equal(low.threshold, 2);
  assert.equal(low.status, 'low');
  assert.equal(shouldRemindStock(low, defaults), true);
  assert.equal(forecast({ packages: [pack(0.5, null, 'мл')] }).status, 'ok');
  const reminder = { enabled: false, threshold: 0.5 };
  const custom = forecast({
    medications: [{ id: 'm', stockReminder: reminder }], packages: [pack(0.5, null, 'г')],
    schedules: [{ ...daily, frequency: 'as-needed', times: [] }],
  });
  assert.equal(custom.mode, 'quantity');
  assert.equal(custom.status, 'low');
  assert.equal(custom.daysLeft, null);
  assert.equal(shouldRemindStock(custom, normalizeStockReminder(reminder)), false);
  assert.equal(forecast({ packages: [] }).status, 'empty');
});

test('Точки на границе срока годности, просроченные и нулевые упаковки', () => {
  const current = forecast({ packages: [pack(2, '2026-03-27'), pack(1, today), pack(2, '2026-04-27')] });
  assert.equal(current.quantity, 3);
  assert.equal(current.expiredQuantity, 2);
  assert.equal(current.expiresSoon, today);
  assert.equal(forecast({ packages: [pack(1, '2026-04-27'), pack(0, today)] }).expiresSoon, '2026-04-27');
  assert.equal(forecast({ packages: [pack(1, '2026-04-28'), pack(0, today)] }).expiresSoon, null);
  const expired = forecast({ packages: [pack(5, '2026-03-27')] });
  assert.equal(expired.status, 'empty');
  assert.equal(expired.expiredQuantity, 5);
  assert.equal(expired.expiresSoon, null);
});

test('Сначала расходуются упаковки с ближайшим сроком, исходные данные не меняются', () => {
  const input = { packages: [pack(1), pack(1, today), pack(1, '2026-03-29')], schedules: [daily] };
  const original = structuredClone(input);
  const result = forecast(input);
  assert.equal(result.daysLeft, 3);
  assert.equal(result.shortageOn, '2026-03-31');
  assert.equal(result.shortageTime, '08:00');
  assert.equal(result.status, 'low');
  assert.deepEqual(input, original);
  const lost = forecast({ packages: [pack(10, today), pack(1)], schedules: [daily] });
  assert.equal(lost.daysLeft, 2);
  assert.equal(lost.quantity, 11);
});

test('Часть дозы можно взять из второй упаковки, дробный остаток учитывается точно', () => {
  const schedules = [{ ...daily, times: [dose('a', '12:15', 0.1, 'мл')] }];
  const result = forecast({ packages: [pack(0.05, today, 'мл'), pack(0.25, null, 'мл')], schedules });
  assert.equal(result.quantity, 0.3);
  assert.equal(result.daysLeft, 3);
  assert.equal(result.shortageTime, '12:15');
  assert.equal(forecast({ packages: [pack(0.3 - 0.1, null, 'мл')], schedules }).daysLeft, 2);
  assert.equal(forecast({ packages: [pack(0.1 + 0.2 - 0.3, null, 'мл')], schedules }).status, 'empty');
});

test('Приемы считаются в порядке времени, включая все неотмеченные сегодня, без повторного списания отметок', () => {
  const schedules = [{ ...daily, times: [dose('c', '22:00'), dose(), dose('b', '14:00')] }];
  const input = { packages: [pack(1)], schedules };
  const current = forecast(input);
  assert.equal(current.shortageTime, '14:00');
  assert.equal(current.shortageOn, today);
  assert.equal(current.daysLeft, 0);
  const result = forecast({ ...input, doseRecords: [
    { slotId: 's:a:' + today, status: 'taken' },
    { slotId: 's:b:' + today, status: 'skipped' },
    { slotId: 's:c:' + today, status: 'pending' },
    { slotId: 'other:c:' + today, status: 'taken' },
    { slotId: 's:a:2026-03-29', status: 'skipped' },
  ] });
  assert.equal(result.daysLeft, 1);
  assert.equal(result.shortageTime, '14:00');
  assert.equal(result.quantity, 1);
});

test('График с интервалом считается от даты начала, включая переход на летнее время', () => {
  const interval = { ...daily, frequency: 'interval', startOn: '2026-03-27', intervalDays: 3 };
  assert.equal(occursOn(interval, '2026-03-27'), true);
  assert.equal(occursOn(interval, today), false);
  assert.equal(occursOn(interval, '2026-03-30'), true);
  const result = forecast({ packages: [pack(1)], schedules: [interval] });
  assert.equal(result.daysLeft, 5);
  assert.equal(result.shortageOn, '2026-04-02');
  assert.equal(result.status, 'ok');
});

test('Дни недели, циклы, начало будущего курса и несколько графиков', () => {
  const weekdays = { ...daily, frequency: 'weekdays', weekdays: [0, 2] };
  assert.equal(occursOn(weekdays, today), false);
  assert.equal(occursOn(weekdays, '2026-03-29'), true);
  assert.equal(forecast({ packages: [pack(1)], schedules: [weekdays] }).daysLeft, 3);
  const cycle = { ...daily, id: 'c', frequency: 'cycle', activeDays: 2, restDays: 3 };
  assert.equal(forecast({ packages: [pack(2)], schedules: [cycle] }).daysLeft, 5);
  const other = { ...daily, id: 'later', startOn: '2026-04-02', times: [dose('b', '07:00')] };
  const result = forecast({ packages: [pack(2)], schedules: [cycle, other] });
  assert.equal(result.shortageOn, '2026-04-02');
  assert.equal(result.shortageTime, '07:00');
  assert.equal(occursOn({ ...daily, active: false }, today), false);
  assert.equal(occursOn({ ...daily, frequency: 'as-needed' }, today), false);
  assert.equal(occursOn({ ...daily, startOn: '2026-04-01' }, today), false);
});

test('Окончание курса включительно, покрытый курс не вызывает предупреждений даже при нулевом остатке', () => {
  const course = { ...daily, endOn: '2026-03-29' };
  const schedules = [course];
  assert.equal(occursOn(course, '2026-03-29'), true);
  assert.equal(occursOn(course, '2026-03-30'), false);
  const covered = forecast({ packages: [pack(2)], schedules });
  assert.equal(covered.status, 'ok');
  assert.equal(covered.courseCovered, true);
  assert.equal(covered.daysLeft, null);
  assert.equal(forecast({ packages: [pack(1)], schedules }).shortageOn, '2026-03-29');
  const last = forecast({ schedules, doseRecords: [{ slotId: 's:a:2026-03-29', status: 'taken' }] }, '2026-03-29');
  const ended = forecast({ schedules }, '2026-03-30');
  for (const result of [last, ended]) {
    assert.equal(result.status, 'empty');
    assert.equal(result.courseCovered, true);
    assert.equal(shouldRemindStock(result, defaults), false);
  }
  const uncovered = forecast({ schedules });
  assert.equal(uncovered.daysLeft, 0);
  assert.equal(uncovered.status, 'empty');
  assert.equal(shouldRemindStock(uncovered, defaults), true);
});

test('Смешанные единицы и несоответствие графику не вызывают ложных тревог', () => {
  for (const result of [
    forecast({ packages: [pack(1), pack(2, null, 'г')] }),
    forecast({ packages: [pack(1, null, 'мл')], schedules: [daily] }),
    forecast({ packages: [pack(1)], schedules: [{ ...daily, times: [dose(), dose('b', '11:00', 1, 'г')] }] }),
  ]) {
    assert.equal(result.mode, 'mixed');
    assert.equal(result.status, 'unknown');
    assert.equal(result.quantity, 0);
    assert.equal(shouldRemindStock(result, defaults), false);
  }
});

test('Порог в днях включителен, при достаточном запасе за 90 дней дата нехватки остается пустой', () => {
  const input = { medications: [{ id: 'm', stockReminder: { days: 30, threshold: 100 } }], schedules: [daily] };
  assert.equal(forecast({ ...input, packages: [pack(30)] }).status, 'low');
  assert.equal(forecast({ ...input, packages: [pack(31)] }).status, 'ok');
  assert.equal(forecast({ ...input, packages: [pack(89)] }).daysLeft, 89);
  const far = forecast({ ...input, packages: [pack(90)] });
  assert.equal(far.daysLeft, null);
  assert.equal(far.shortageOn, null);
  assert.equal(far.courseCovered, false);
});

test('Неполные данные и ошибочные числа обрабатываются без падения', () => {
  assert.equal(forecastStock(null, today).size, 0);
  assert.equal(forecastStock({}, today).size, 0);
  assert.equal(forecastStock({ medications: [null, {}] } as unknown as StockData, today).size, 0);
  assert.equal(forecast({}, '2026-02-29').status, 'unknown');
  assert.equal(forecast({ packages: [pack(NaN)] }).status, 'unknown');
  assert.equal(forecast({ packages: [pack(1, '2026-02-31')] }).status, 'unknown');
  assert.equal(forecast({ schedules: [{ ...daily, times: [] }] }).status, 'unknown');
  assert.equal(forecast({ schedules: [{ ...daily, times: [null] }] } as unknown as StockData).status, 'unknown');
  assert.equal(occursOn({ ...daily, frequency: 'other' }, today), false);
});

test('Ввод не округляет количество молча, машинная погрешность старых записей не мешает списанию', () => {
  for (const value of [0, 0.000001, 0.3, 1.02, 750]) assert.ok(isStockAmount(value));
  for (const value of [NaN, Infinity, -1, 0.0000009, 1.9999999, 1e12]) assert.equal(isStockAmount(value), false);
  assert.equal(consumeStock([pack(2)], pack(1.9999999), today).packages, null);
  assert.equal(forecast({ packages: [pack(1.9999999)] }).status, 'unknown');
  assert.equal(consumeStock([pack(0.1 + 0.2)], pack(0.3), today).packages?.[0].quantity, 0);
});

test('Тысяча препаратов рассчитывается по отдельным остаткам и графикам', () => {
  const medications = Array.from({ length: 1000 }, (_, index) => ({ id: String(index) }));
  const packages = medications.map(({ id }, index) => ({ ...pack(60 + index % 3), medicationId: id }));
  const schedules = medications.map(({ id }) => ({ ...daily, id: 's' + id, medicationId: id }));
  const result = forecastStock({ medications, packages, schedules }, today);
  assert.equal(result.size, 1000);
  for (const { id } of medications) assert.equal(result.get(id)?.daysLeft, 60 + Number(id) % 3);
});

test('Списание и прогноз совпадают для дробного остатка, разных партий и истекших сроков', () => {
  const initial = [pack(0.2, null, 'мл'), pack(0.1, today, 'мл'), pack(1, '2026-01-01', 'мл'), pack(8)];
  const requested = pack(0.1, null, 'мл');
  let packages = initial;
  for (let i = 3; i > 0; i--) {
    const deduction = consumeStock(packages, requested, today);
    assert.equal(deduction.available, i / 10);
    assert.ok(deduction.packages);
    packages = deduction.packages;
    assert.deepEqual(packages.map((p) => p.quantity), [(i - 1) / 10, 0, 1, 8]);
  }
  assert.deepEqual(consumeStock(packages, requested, today), { available: 0, packages: null });
  assert.equal(consumeStock(initial, { ...requested, quantity: 0.4 }, today).packages, null);
  assert.deepEqual(initial.map((p) => p.quantity), [0.2, 0.1, 1, 8]);
});
