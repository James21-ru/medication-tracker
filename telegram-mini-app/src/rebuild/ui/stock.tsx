import { useState } from 'react';
import type { Medication } from '../domain/models';
import {
  amountText, dayText, normalizeStockReminder, reminderText, shortageText, shouldRemindStock,
  type StockEntry, type StockForecast, type StockOverview,
} from '../domain/stock';
import { AddPackageSheet } from '../add-package-sheet';
import { useLifeCare } from '../state/lifecare-store';
import { Icon } from './icons';
import { Sheet } from './sheet';
import { SheetPresence } from './sheet-presence';
import { StockReminderSheet } from './stock-reminder-sheet';
import './stock.css';

type ItemProps = { medication: Medication; forecast: StockForecast };
type Announce = (text: string) => void;

function summary(forecast: StockForecast) {
  if (forecast.awaitingPackage) return 'Запас не указан';
  if (forecast.status === 'unknown') return 'Проверьте график и единицы учета';
  if (forecast.status === 'empty') return forecast.expiredQuantity > 0 ? 'Нет годных упаковок' : 'Запас закончился';
  return amountText(forecast.quantity, forecast.unit);
}

function tone(forecast: StockForecast, active: boolean) {
  if (!active) return 'quiet';
  return forecast.status === 'empty' || forecast.daysLeft === 0 ? 'urgent' : 'soon';
}

export function StockLabel({ medication, forecast }: ItemProps) {
  const active = shouldRemindStock(forecast, normalizeStockReminder(medication.stockReminder));
  const current = forecast.quantity > 0 ? (active ? 'Осталось ' : 'В наличии: ') : '';
  return <div className="lc-stock-label" data-tone={tone(forecast, active)} data-status={forecast.status}>
    <strong>{current}{summary(forecast)}</strong>
    {active && forecast.shortageOn && <small>{shortageText(forecast)}</small>}
    {forecast.expiresSoon && <small>Срок до {dayText(forecast.expiresSoon)}</small>}
  </div>;
}

export function StockDetail({ medication, forecast, onConfigure, onAddPackage }: ItemProps & {
  onConfigure: () => void; onAddPackage: () => void;
}) {
  const settings = normalizeStockReminder(medication.stockReminder);
  const active = shouldRemindStock(forecast, settings);
  return <div className="lc-stock-panel">
    <div className="lc-stock-detail" data-tone={tone(forecast, active)}>
      <div>
        {forecast.status !== 'empty' && forecast.status !== 'unknown' && <span>В наличии</span>}
        <strong>{summary(forecast)}</strong>
      </div>
      {forecast.shortageOn && <p>{shortageText(forecast)}</p>}
      {!forecast.awaitingPackage && forecast.mode === 'schedule' && !forecast.shortageOn && <p>
        {forecast.courseCovered ? 'Все оставшиеся приемы обеспечены.' : 'По графику запаса хватает на ближайшие 90 дней.'}
      </p>}
      {forecast.expiredQuantity > 0 && forecast.quantity > 0 && <small>
        Просрочено {amountText(forecast.expiredQuantity, forecast.unit)}. В остаток не входит.
      </small>}
    </div>
    <button type="button" className="lc-stock-setting" aria-haspopup="dialog"
      onClick={forecast.awaitingPackage ? onAddPackage : onConfigure}>
      <span className="lc-stock-setting__icon" data-enabled={forecast.awaitingPackage || settings.enabled}>
        <Icon name={forecast.awaitingPackage ? 'plus' : settings.enabled ? 'bell' : 'bell-off'} width={20} height={20} />
      </span>
      <span className="lc-stock-setting__text">
        {forecast.awaitingPackage ? 'Добавьте упаковку' : 'Напоминание о запасе'}
        <small>{reminderText(medication, forecast)}</small>
      </span>
      <Icon name="chevron" width={18} height={18} />
    </button>
  </div>;
}

function bannerSummary(reminders: StockEntry[]) {
  const [{ medication, cabinet, forecast }] = reminders;
  if (reminders.length === 1) return `${medication.name} · ${cabinet} · ${summary(forecast)}`;
  const count = new Set(reminders.map((item) => item.medication.cabinetId)).size;
  if (count === 1) return `Аптечка «${cabinet}»`;
  const ended = reminders.filter((item) => item.forecast.status === 'empty').length;
  if (!ended) return `В ${count} аптечках`;
  const singular = ended % 10 === 1 && ended % 100 !== 11;
  return `В ${count} аптечках · ${ended} уже ${singular ? 'закончился' : 'закончились'}`;
}

export function StockBanner({ stock, announce }: { stock: StockOverview; announce: Announce }) {
  const [open, setOpen] = useState(false);
  const { reminders } = stock;
  return <>
    {reminders.length > 0 && <button className="lc-stock-banner" onClick={() => setOpen(true)}>
      <span className="lc-stock-symbol"><Icon name="bell" width={22} height={22} /></span>
      <span><strong>Пора пополнить <b>{reminders.length}</b></strong><small>{bannerSummary(reminders)}</small></span>
      <Icon name="chevron" width={18} height={18} />
    </button>}
    <SheetPresence>{open ? <RestockList stock={stock} announce={announce} onClose={() => setOpen(false)} /> : null}</SheetPresence>
  </>;
}

function RestockList({ stock, announce, onClose }: { stock: StockOverview; announce: Announce; onClose: () => void }) {
  const { data } = useLifeCare();
  const [action, setAction] = useState<{ id: string; type: 'refill' | 'settings' } | null>(null);
  // При успешном пополнении позиция пропадает из списка до закрытия формы.
  const selected = data.medications.find((medication) => medication.id === action?.id);
  const forecast = selected && stock.forecasts.get(selected.id);
  const close = () => setAction(null);
  return <>
    <Sheet title="Пора пополнить" onClose={onClose}
      footer={<button className="lc-primary-button" onClick={onClose}>Готово</button>}>
      {stock.reminders.length ? <div className="lc-stock-list">
        <p>Здесь собраны напоминания из всех аптечек.</p>
        {stock.reminders.map(({ medication, forecast, cabinet }) =>
          <article key={medication.id} data-tone={tone(forecast, true)}>
            <div className="lc-stock-list__location"><Icon name="case" />{cabinet}</div>
            <h3>{medication.name}</h3>
            <p>{[medication.form, medication.packageDose].filter(Boolean).join(' · ')}</p>
            <StockLabel medication={medication} forecast={forecast} />
            <div className="lc-stock-list__actions">
              <button className="lc-secondary-button" aria-label={`Пополнить запас. ${medication.name}, ${cabinet}`}
                onClick={() => setAction({ id: medication.id, type: 'refill' })}><Icon name="plus" />Пополнить</button>
              <button className="lc-icon-button" aria-label={`Настроить напоминание. ${medication.name}, ${cabinet}`}
                onClick={() => setAction({ id: medication.id, type: 'settings' })}><Icon name="bell" /></button>
            </div>
          </article>)}
      </div> : <div className="lc-stock-done" role="status">
        <Icon name="check" /><h3>Список пуст</h3><p>Когда запас снова подойдет к концу, здесь появится напоминание.</p>
      </div>}
    </Sheet>
    <SheetPresence>{selected && forecast && action?.type === 'refill' ?
      <AddPackageSheet medication={selected} unit={forecast.unit} onClose={close}
        onSaved={() => { close(); announce('Упаковка добавлена'); }} /> : null}</SheetPresence>
    <SheetPresence>{selected && forecast && action?.type === 'settings' ?
      <StockReminderSheet medication={selected} forecast={forecast} onClose={close}
        onSaved={() => { close(); announce('Настройки напоминания сохранены'); }} /> : null}</SheetPresence>
  </>;
}
