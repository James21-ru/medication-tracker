import type { Sql } from 'npm:postgres@3.4.9';
import { forecastStock, normalizeStockReminder, shouldRemindStock, type StockData } from '../_shared/stock.ts';
import { decodeStoredRebuildState } from '../telegram-mini-session/state-sync.ts';

type Alerts = Record<string, 'low' | 'empty'>;
type Subscriber = { telegram_user_id: string; time_zone: string; sent_on: string | null; changed: boolean | null };
type Delivery = { sent_on: string; alerts: Alerts };
type Notify = (chatId: string, text: string) => Promise<unknown>;

export function stockWindow(now: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(now);
  const value = (type: string) => parts.find((part) => part.type === type)?.value;
  const hour = Number(value('hour'));
  return { today: `${value('year')}-${value('month')}-${value('day')}`, open: hour >= 10 && hour < 12 };
}

export function stockAlerts(payload: unknown, today: string): Alerts {
  const data = decodeStoredRebuildState(payload) as StockData;
  const medications = (data.medications ?? []).filter((item) => normalizeStockReminder(item?.stockReminder).telegram);
  const forecasts = forecastStock({ ...data, medications }, today);
  const alerts: Alerts = Object.create(null);
  for (const medication of medications) {
    const settings = normalizeStockReminder(medication?.stockReminder);
    const forecast = forecasts.get(medication.id);
    if (forecast && shouldRemindStock(forecast, settings) && (forecast.status === 'low' || forecast.status === 'empty')) {
      alerts[medication.id] = forecast.status;
    }
  }
  return alerts;
}

async function checkSubscriber(sql: Sql, user: Subscriber, now: Date, notify: Notify) {
  const { today, open } = stockWindow(now, user.time_zone);
  if ((!open || (user.sent_on && user.sent_on >= today)) && !user.changed) return false;
  const id = user.telegram_user_id;
  return await sql.begin(async (tx) => {
    // Проверяем /stop повторно и обрабатываем одну подписку только одним запуском cron.
    const [state] = await tx<{ payload: unknown; revision: number }[]>`
      select st.payload, st.revision from mobile_auth.telegram_notification_subscriptions s
      join mobile_auth.telegram_mini_app_states st using (telegram_user_id)
      where s.telegram_user_id = ${id} and s.active and s.chat_id = s.telegram_user_id
        and st.time_zone = ${user.time_zone}
      for update of s skip locked`;
    if (!state) return false;
    const [last] = await tx<Delivery[]>`
      select sent_on::text, alerts from mobile_auth.telegram_stock_deliveries where telegram_user_id = ${id}`;
    const current = stockAlerts(state.payload, today);
    const pending = Object.entries(current).some(([key, status]) => last?.alerts[key] !== status);
    if (open && pending && (!last || last.sent_on < today)) {
      await tx`
        insert into mobile_auth.telegram_stock_deliveries (telegram_user_id, sent_on, observed_revision, alerts)
        values (${id}, ${today}, ${state.revision}, ${tx.json(current)})
        on conflict (telegram_user_id) do update
        set sent_on = excluded.sent_on, observed_revision = excluded.observed_revision, alerts = excluded.alerts`;
      // Ошибка отправки откатывает отметку, следующий запуск может повторить попытку.
      await notify(id, 'Проверьте запасы в аптечке. Откройте приложение, чтобы узнать, что пора пополнить.');
      return true;
    }
    if (last && user.changed) {
      // Снимаем отметку при пополнении даже вне утреннего окна. Новые уровни пока не отправлены.
      const retained = Object.fromEntries(Object.entries(last.alerts).filter(([key]) => Object.hasOwn(current, key)));
      await tx`
        update mobile_auth.telegram_stock_deliveries
        set observed_revision = ${state.revision}, alerts = ${tx.json(retained)}
        where telegram_user_id = ${id}`;
    }
    return false;
  });
}

async function subscribers(sql: Sql) {
  return await sql<Subscriber[]>`
    select s.telegram_user_id, st.time_zone, d.sent_on::text,
           d.alerts <> '{}'::jsonb and d.observed_revision <> st.revision as changed
    from mobile_auth.telegram_notification_subscriptions s
    join mobile_auth.telegram_mini_app_states st using (telegram_user_id)
    left join mobile_auth.telegram_stock_deliveries d using (telegram_user_id)
    where s.active and s.chat_id = s.telegram_user_id and s.chat_id > 0
      and (d.alerts <> '{}'::jsonb or jsonb_typeof(st.payload) = 'string'
        or st.payload @> '{"medications":[{"stockReminder":{"telegram":true}}]}'::jsonb)`;
}

export async function runStockReminders(sql: Sql, notify: Notify, now = new Date()) {
  // При поэтапном обновлении таблицы еще может не быть. Напоминания о приемах работают независимо.
  const users = await subscribers(sql).catch(() => null);
  if (!users) return { sent: 0, failed: 1 };
  let sent = 0;
  let failed = 0;
  for (const user of users) {
    try {
      if (await checkSubscriber(sql, user, now, notify)) sent++;
    } catch {
      // Чужие данные и ошибки API не попадают в журнал или ответы другим подписчикам.
      failed++;
    }
  }
  return { sent, failed };
}
