import { useId, useRef, useState } from 'react';
import type { Medication } from '../domain/models';
import { amountText, dayCount, dayText, normalizeStockReminder, shortageText, type StockForecast, type StockReminder } from '../domain/stock';
import { useLifeCare } from '../state/lifecare-store';
import { Icon } from './icons';
import { Sheet } from './sheet';
import './stock-reminder-sheet.css';

type Props = {
  medication: Medication;
  forecast: StockForecast;
  onClose: () => void;
  onSaved: () => void;
};

const presets = [1, 3, 7, 14];

function StockSummary({ medication, forecast }: Pick<Props, 'medication' | 'forecast'>) {
  const { mode, quantity, unit, shortageOn, courseCovered, expiresSoon, expiredQuantity } = forecast;
  const scheduled = mode === 'schedule';
  return <div className="lc-stock-summary">
    <span className="lc-stock-summary__icon"><Icon name="pill" /></span>
    <div>
      <h3>{medication.name}</h3>
      {mode === 'mixed' ? <p>Не удалось рассчитать запас. Проверьте единицы измерения в упаковках и графике.</p> : <>
        <p>В наличии <strong>{amountText(quantity, unit)}</strong></p>
        {expiredQuantity > 0 && <p>Упаковки с истекшим сроком годности не учитываются.</p>}
        {scheduled && courseCovered && <p>По графику запаса хватит до конца курса.</p>}
        {scheduled && !courseCovered && shortageOn && <p>{shortageText(forecast)}.</p>}
        {scheduled && !courseCovered && !shortageOn && forecast.status === 'ok' && <p>На ближайшие 90 дней запаса достаточно.</p>}
        {expiresSoon && <p>Ближайший срок годности истекает <time dateTime={expiresSoon}>{dayText(expiresSoon)}</time>.</p>}
      </>}
    </div>
  </div>;
}

function Switch({ label, hint, checked, onChange, disabled }: {
  label: string; hint: string; checked: boolean; onChange: (value: boolean) => void; disabled: boolean;
}) {
  const description = useId();
  return <div className="lc-stock-switch">
    <button type="button" role="switch" aria-checked={checked} aria-describedby={description}
      disabled={disabled} onClick={() => onChange(!checked)}>
      {label}<span aria-hidden="true" />
    </button>
    <p id={description}>{hint}</p>
  </div>;
}

export function StockReminderSheet({ medication, forecast, onClose, onSaved }: Props) {
  const { saveStockReminder, deviceOnly } = useLifeCare();
  const [initial] = useState(() => normalizeStockReminder(medication.stockReminder));
  const [enabled, setEnabled] = useState(initial.enabled);
  const [telegram, setTelegram] = useState(initial.telegram);
  const [days, setDays] = useState(String(initial.days));
  const [custom, setCustom] = useState(!presets.includes(initial.days));
  const [amount, setAmount] = useState(initial.threshold === null ? '' : String(initial.threshold).replace('.', ','));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const field = useRef<HTMLInputElement>(null);
  const formId = useId();
  const hintId = useId();
  const errorId = useId();
  const scheduled = forecast.mode === 'schedule';
  const mixed = forecast.mode === 'mixed';
  const pieces = forecast.unit === 'шт.' || forecast.unit === 'шт';
  const canSend = !deviceOnly && enabled && !mixed;
  const resetError = () => setError('');
  const invalid = (message: string) => { setError(message); field.current?.focus(); };
  const save = async () => {
    if (savingRef.current) return;
    const settings: StockReminder = { ...initial, enabled, telegram: canSend && telegram };
    if (enabled && scheduled) {
      if (!/^\d+$/.test(days.trim()) || Number(days) < 1 || Number(days) > 30) {
        invalid('Укажите целое число от 1 до 30.');
        return;
      }
      settings.days = Number(days);
    } else if (enabled && !mixed) {
      const value = amount.trim().replace(',', '.');
      if (value && (!/^(?:\d+|\d*\.\d{1,3})$/.test(value) || Number(value) > 1_000_000)) {
        invalid('Укажите число от 0 до 1 000 000, не более трех знаков после запятой.');
        return;
      }
      settings.threshold = value ? Number(value) : null;
    }
    savingRef.current = true;
    setSaving(true);
    resetError();
    try {
      await saveStockReminder(medication.id, settings);
      onSaved();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Не удалось сохранить напоминание. Попробуйте еще раз.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };
  return <Sheet title="Напоминание о запасе" onClose={() => { if (!savingRef.current) onClose(); }}
    footer={<button className="lc-primary-button" type="submit" form={formId} disabled={saving}>
      {saving ? 'Сохраняем…' : enabled ? 'Сохранить' : 'Отключить напоминание'}
    </button>}>
    <form className="lc-stock-reminder" id={formId} onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <StockSummary medication={medication} forecast={forecast} />
      <Switch label="Напоминать в приложении" checked={enabled} disabled={saving}
        hint={enabled ? 'Отметим в аптечке, когда пора пополнить запас.'
          : initial.telegram && !deviceOnly ? 'Этот препарат также исчезнет из сводки в Telegram.' : 'Уведомления для этого препарата будут отключены.'}
        onChange={(value) => { setEnabled(value); resetError(); }} />
      {enabled && (mixed ? <p className="lc-stock-reminder__note">
        Пока запас неизвестен, напоминания приостановлены.
      </p> : scheduled ? <fieldset className="lc-stock-reminder__days" disabled={saving}>
        <legend>За сколько дней напомнить?</legend>
        <div className="lc-stock-reminder__presets">
          {presets.map((n) => <button key={n} type="button" aria-pressed={!custom && days === String(n)}
            onClick={() => { setCustom(false); setDays(String(n)); resetError(); }}>
            {dayCount(n)}
          </button>)}
          <button type="button" aria-pressed={custom} onClick={() => { setCustom(true); resetError(); }}>Свое</button>
        </div>
        {custom && <label className="lc-field">Количество дней
          <input ref={field} inputMode="numeric" autoComplete="off" placeholder="От 1 до 30" value={days}
            aria-invalid={!!error} aria-describedby={error ? errorId : hintId}
            onChange={(event) => { setDays(event.target.value); resetError(); }} />
        </label>}
        <p id={hintId}>Учитываем сроки годности и все приемы без отметки, начиная с сегодняшнего дня.{custom && ' Можно выбрать от 1 до 30 дней.'}</p>
      </fieldset> : <div className="lc-stock-reminder__quantity">
        <label className="lc-field">Напомнить, когда останется не больше
          <span className="lc-input-with-unit">
            <input ref={field} aria-label="Остаток для напоминания" inputMode="decimal" autoComplete="off" disabled={saving}
              placeholder={pieces ? '2' : '0'} value={amount} aria-invalid={!!error}
              aria-describedby={error ? errorId : hintId} onChange={(event) => { setAmount(event.target.value); resetError(); }} />
            <span>{forecast.unit}</span>
          </span>
        </label>
        <p id={hintId}>{pieces ? 'Если оставить поле пустым, напомним при остатке 2 шт. или меньше.'
          : 'Если оставить поле пустым, напомним, когда запас закончится.'}</p>
      </div>)}
      {error && <div id={errorId} className="lc-form-error" role="alert">{error}</div>}
      {canSend && <Switch label="Сводка в Telegram" checked={telegram} disabled={saving}
        hint="Одна сводка без названий препаратов с 10:00 до 12:00, только при изменениях. Для подключения отправьте боту /start."
        onChange={(value) => { setTelegram(value); resetError(); }} />}
    </form>
  </Sheet>;
}
