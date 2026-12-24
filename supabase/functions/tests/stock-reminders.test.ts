import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import postgres from 'postgres';
import { runStockReminders, stockAlerts, stockWindow } from '../telegram-chatbot/stock-reminders.ts';

const databaseUrl = process.env.TEST_DATABASE_URL;
const morning = new Date('2026-12-22T01:00:00Z');
const settings = { enabled: true, telegram: true, days: 3, threshold: 3 };
const state = (quantity: number) => ({
  version: 2, cabinets: [{ id: 'cab', name: 'Учебная' }], schedules: [], doseRecords: [],
  medications: ['a', 'b'].map((id) => ({ id, cabinetId: 'cab', name: 'Учебный препарат', stockReminder: settings })),
  packages: ['a', 'b'].map((medicationId) => ({ medicationId, quantity, unit: 'шт.' })),
});

test('Окно с 10:00 до полудня по местной дате аптечки', () => {
  assert.deepEqual(stockWindow(morning, 'Asia/Tokyo'), { today: '2026-12-22', open: true });
  assert.deepEqual(stockWindow(morning, 'America/New_York'), { today: '2026-12-21', open: false });
  assert.equal(stockWindow(new Date('2026-12-22T00:59:59Z'), 'Asia/Tokyo').open, false);
  assert.equal(stockWindow(new Date('2026-12-22T02:59:59Z'), 'Asia/Tokyo').open, true);
  assert.equal(stockWindow(new Date('2026-12-22T03:00:00Z'), 'Asia/Tokyo').open, false);
});

test('Нужны явное согласие, включенное напоминание и достоверный прогноз', () => {
  const data = state(2);
  const alerts = (payload: unknown) => ({ ...stockAlerts(payload, '2026-12-22') });
  assert.deepEqual(alerts(data), { a: 'low', b: 'low' });
  assert.deepEqual(alerts(JSON.stringify(state(0))), { a: 'empty', b: 'empty' });
  assert.deepEqual(alerts(state(8)), {});
  for (const stockReminder of [undefined, {}, { telegram: 'true' }, { ...settings, telegram: false }, { ...settings, enabled: false }]) {
    assert.deepEqual(alerts({ ...data, medications: [{ id: 'a', stockReminder }] }), {});
  }
  data.packages.push({ medicationId: 'a', quantity: 1, unit: 'мл' });
  assert.deepEqual(alerts(data), { b: 'low' });
  const ended = { medicationId: 'a', active: true, frequency: 'daily', startOn: '2026-12-01', endOn: '2026-12-21' };
  assert.deepEqual(alerts({ ...state(0), schedules: [ended] }), { b: 'empty' });
});

test('Для препарата из назначения нет предупреждения до первой упаковки', () => {
  const data = state(0);
  const medications = data.medications.map((item) => ({ ...item, initialUnit: 'шт.' }));
  const alerts = (packages: typeof data.packages) => ({ ...stockAlerts({ ...data, medications, packages }, '2026-12-22') });
  assert.deepEqual(alerts([]), {});
  assert.deepEqual(alerts(data.packages.slice(0, 1)), { a: 'empty' });
});

test('Отсутствие таблицы доставки не прерывает работу планировщика', async () => {
  const missing = async () => { throw new Error('42P01'); };
  const report = await runStockReminders(missing as unknown as postgres.Sql, async () => assert.fail(), morning);
  assert.deepEqual(report, { sent: 0, failed: 1 });
});

test('Доставка одной сводки в приватный чат с защитой от дублей', { skip: !databaseUrl }, async () => {
  const target = new URL(databaseUrl!);
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(target.hostname));
  assert.equal(target.pathname, '/lifecare_sync_test');
  const sql = postgres(databaseUrl!, { max: 6, prepare: false });
  const owner = 9_100_000_056;
  const messages: { chatId: string; text: string }[] = [];
  const notify = async (chatId: string, text: string) => { messages.push({ chatId, text }); };
  const run = (now = morning) => runStockReminders(sql, notify, now);
  const setStock = async (quantity: number) => {
    await sql`update mobile_auth.telegram_mini_app_states set payload = ${sql.json(state(quantity))}, revision = revision + 1
      where telegram_user_id = ${owner}`;
  };
  const clear = async () => {
    await sql`delete from mobile_auth.telegram_notification_subscriptions where telegram_user_id = ${owner}`;
    await sql`delete from mobile_auth.telegram_mini_app_states where telegram_user_id = ${owner}`;
  };
  try {
    await sql`create schema if not exists mobile_auth`;
    await sql`create table if not exists mobile_auth.telegram_notification_subscriptions (
      telegram_user_id bigint primary key, chat_id bigint not null unique, active boolean not null default true,
      time_zone text not null default 'Europe/Moscow', dose_reminders boolean not null default true,
      repeated_reminders boolean not null default true, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
    )`;
    await sql`create table if not exists mobile_auth.telegram_mini_app_states (
      telegram_user_id bigint primary key, payload jsonb not null, time_zone text not null default 'Europe/Moscow',
      revision integer not null default 1, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
    )`;
    const migration = new URL('../../migrations/202612220001_telegram_stock_deliveries.sql', import.meta.url);
    await sql.unsafe(await readFile(migration, 'utf8'));
    await clear();
    await sql`insert into mobile_auth.telegram_mini_app_states (telegram_user_id, time_zone, payload)
      values (${owner}, 'Asia/Tokyo', ${sql.json(state(2))})`;
    await sql`insert into mobile_auth.telegram_notification_subscriptions (telegram_user_id, chat_id, active, dose_reminders)
      values (${owner}, ${owner}, false, false)`;
    assert.equal((await run()).sent, 0, '/stop');
    await sql`update mobile_auth.telegram_notification_subscriptions set active = true, chat_id = ${-owner}
      where telegram_user_id = ${owner}`;
    assert.equal((await run()).sent, 0, 'Общий чат');
    await sql`update mobile_auth.telegram_notification_subscriptions set chat_id = ${owner} where telegram_user_id = ${owner}`;
    assert.deepEqual(await runStockReminders(sql, async () => { throw new Error('Сбой'); }, morning), { sent: 0, failed: 1 });
    const reports = await Promise.all([run(), run(), run()]);
    assert.equal(reports.reduce((n, r) => n + r.failed, 0), 0);
    assert.equal(messages.length, 1);
    assert.equal(messages[0].chatId, String(owner));
    assert.doesNotMatch(messages[0].text, /Учебн|шт\.|\d/);
    const [row] = await sql`select alerts from mobile_auth.telegram_stock_deliveries where telegram_user_id = ${owner}`;
    assert.deepEqual(row.alerts, { a: 'low', b: 'low' });
    assert.equal((await run(new Date('2026-12-23T01:30:00Z'))).sent, 0, 'Без изменений');
    await setStock(0);
    assert.equal((await run(new Date('2026-12-23T01:35:00Z'))).sent, 1, 'Запас закончился');
    await setStock(2);
    assert.equal((await run(new Date('2026-12-23T01:40:00Z'))).sent, 0, 'Одна сводка в день');
    assert.equal((await run(new Date('2026-12-24T01:00:00Z'))).sent, 1, 'Новый уровень');
    await setStock(30);
    assert.equal((await run(new Date('2026-12-24T07:00:00Z'))).sent, 0, 'Пополнение днем');
    await setStock(2);
    assert.equal((await run(new Date('2026-12-25T01:00:00Z'))).sent, 1, 'Снова низкий запас после пополнения');
  } finally {
    try { await clear(); } finally { await sql.end(); }
  }
});
