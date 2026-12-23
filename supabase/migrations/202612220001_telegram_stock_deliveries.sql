-- Одна запись на приватную подписку. В alerts только пары ID препарата и low/empty.
create table if not exists mobile_auth.telegram_stock_deliveries (
  telegram_user_id bigint primary key
    references mobile_auth.telegram_notification_subscriptions (telegram_user_id) on delete cascade,
  sent_on date not null,
  observed_revision integer not null check (observed_revision > 0),
  alerts jsonb not null check (jsonb_typeof(alerts) = 'object')
);

alter table mobile_auth.telegram_stock_deliveries enable row level security;
revoke all on mobile_auth.telegram_stock_deliveries from public;
do $$
begin
  if exists (select from pg_roles where rolname = 'anon') then
    revoke all on mobile_auth.telegram_stock_deliveries from anon;
  end if;
  if exists (select from pg_roles where rolname = 'authenticated') then
    revoke all on mobile_auth.telegram_stock_deliveries from authenticated;
  end if;
end;
$$;
