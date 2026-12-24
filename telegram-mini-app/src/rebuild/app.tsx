import { useEffect, useMemo, useRef, useState } from 'react';
import type { Cabinet, Medication } from './domain/models';
import { LifeCareProvider, useLifeCare } from './state/lifecare-store';
import { useStockOverview } from './state/use-stock-overview';
import { amountText, dayText, stockPriority, type StockForecast, type StockOverview } from './domain/stock';
import { StockReminderSheet } from './ui/stock-reminder-sheet';
import { StockBanner, StockDetail, StockLabel } from './ui/stock';
import { useCabinetDispensing } from './state/use-cabinet-dispensing';
import { dispensingLabel, normalizeDispensing, type DispensingStatus } from './domain/dispensing';
import { DispensingBadge, DispensingDetails } from './ui/dispensing';
import { AddMedicationFlow } from './add-medication-flow';
import { AddPackageSheet } from './add-package-sheet';
import { EditMedicationSheet } from './edit-medication-sheet';
import { ManualDoseSheet } from './manual-dose-sheet';
import { DosesScreen } from './doses-screen';
import { ReportsScreen } from './reports-screen';
import { AccountScreen } from './account-screen';
import { ScheduleFlow } from './schedule-flow';
import { EmptyState } from './ui/empty-state';
import { Icon } from './ui/icons';
import { Sheet } from './ui/sheet';
import { SheetPresence } from './ui/sheet-presence';
import { SyncStatus } from './ui/sync-status';
import './ui/navigation-motion.css';

type Tab = 'cabinet' | 'doses' | 'reports' | 'account';

export function RebuiltApp() {
  return <LifeCareProvider><LifeCareShell /></LifeCareProvider>;
}

function LifeCareShell() {
  const { data, isReady, sync, deviceOnly } = useLifeCare();
  const stock = useStockOverview(data);
  const [tab, setTab] = useState<Tab>('cabinet');
  const [notice, setNotice] = useState<{ text: string; id: number } | null>(null);
  const noticeSequence = useRef(0);
  const announce = (text: string) => setNotice({ text, id: ++noticeSequence.current });
  useEffect(() => {
    if (!notice) return;
    const duration = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 3000 : 3400;
    const timer = window.setTimeout(() => setNotice((current) => current?.id === notice.id ? null : current), duration);
    return () => window.clearTimeout(timer);
  }, [notice]);

  if (!isReady) {
    const waiting = sync.status === 'loading' || sync.status === 'syncing';
    const cleared = sync.status === 'ready' && !sync.hydrated;
    const offline = sync.status === 'offline';
    return <main className="lc-loading" aria-busy={waiting}>
      {waiting ? <span /> : null}
      <h1>{waiting ? 'Загружаем аптечку' : cleared ? 'Локальная копия очищена' : offline ? 'Нет связи с сервером' : 'Не удалось загрузить аптечку'}</h1>
      <p>{waiting ? 'Проверяем данные вашего аккаунта.'
        : cleared && deviceOnly ? 'В этом браузере можно создать новую аптечку.'
        : cleared ? 'Данные в аккаунте сохранены. Их можно загрузить снова.'
        : offline ? 'На устройстве пока нет копии аптечки. Загрузим ее автоматически, когда связь восстановится.'
        : sync.error}</p>
      {!waiting && !sync.hydrated ? <button className="lc-primary-button" onClick={() => window.location.reload()}>
        {cleared && !deviceOnly ? 'Загрузить снова' : 'Открыть заново'}
      </button> : null}
    </main>;
  }
  return <main className="lc-app-shell">
    <div className="lc-app-content">
      <SyncStatus />
      <div className="lc-save-notice" role="status" aria-atomic="true">
        {notice && <span key={notice.id} className="lc-save-notice__message" onAnimationEnd={(event) => {
          if (event.animationName === 'lc-save-notice-cycle') setNotice((current) => current?.id === notice.id ? null : current);
        }}>{notice.text}</span>}
      </div>
      <div className="lc-tab-content" key={tab}>
        {tab === 'cabinet' ? <CabinetScreen announce={announce} stock={stock} /> : tab === 'doses' ? <DosesScreen announce={announce} stock={stock} /> : tab === 'reports' ? <ReportsScreen /> : <AccountScreen />}
      </div>
    </div>
    <nav className="lc-tabbar" aria-label="Основная навигация">
      {([
        { key: 'cabinet', label: 'Аптечка', icon: 'case' },
        { key: 'doses', label: 'Приемы', icon: 'calendar' },
        { key: 'reports', label: 'Отчеты', icon: 'chart' },
        { key: 'account', label: 'Аккаунт', icon: 'person' },
      ] as const).map((item) => {
        const count = item.key === 'cabinet' && tab !== 'cabinet' ? stock.reminders.length : 0;
        return <button key={item.key} aria-current={tab === item.key ? 'page' : undefined}
          aria-label={count ? `Аптечка, напоминаний о запасе ${count}` : undefined}
          className={tab === item.key ? 'is-active' : count ? 'lc-has-reminders' : ''} onClick={() => setTab(item.key)}>
          <Icon name={item.icon} /><span>{item.label}</span>
          {count > 0 && <span aria-hidden="true" className="lc-stock-count">{count > 99 ? '99+' : count}</span>}
        </button>;
      })}
    </nav>
  </main>;
}

function CabinetScreen({ announce, stock }: { announce: (text: string) => void; stock: StockOverview }) {
  const { data } = useLifeCare();
  const [cabinetId, setCabinetId] = useState<string | null>(data.cabinets[0]?.id ?? null);
  const [createOpen, setCreateOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [addCabinetChooserOpen, setAddCabinetChooserOpen] = useState(false);
  const [chooserOpen, setChooserOpen] = useState(false);
  const [openedId, setOpenedId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [view, setView] = useState<'all' | 'stock' | 'expiry'>('all');
  const [filter, setFilter] = useState<DispensingStatus | 'all'>('all');
  const selectedCabinet = data.cabinets.find((cabinet) => cabinet.id === cabinetId) ?? data.cabinets[0] ?? null;
  const items = useMemo(
    () => data.medications.filter((item) => item.cabinetId === selectedCabinet?.id),
    [data.medications, selectedCabinet?.id],
  );
  const cabinetMedications = useCabinetDispensing(items);
  const detailMedication = cabinetMedications.find((item) => item.id === openedId);
  const detailForecast = openedId && stock.forecasts.get(openedId);
  const resetFilters = () => { setFilter('all'); setView('all'); setSearch(''); };
  useEffect(resetFilters, [selectedCabinet?.id]);
  const medications = useMemo(() => {
    const query = search.trim().toLocaleLowerCase('ru-RU');
    return cabinetMedications.flatMap((medication) => {
      const status = normalizeDispensing(medication.dispensing)?.status ?? 'unknown';
      if (filter !== 'all' && filter !== status) return [];
      if (!medication.name.toLocaleLowerCase('ru-RU').includes(query)) return [];
      const forecast = stock.forecasts.get(medication.id);
      if (!forecast) return [];
      if (view === 'stock' && (forecast.courseCovered || !['low', 'empty'].includes(forecast.status))) return [];
      if (view === 'expiry' && !forecast.expiresSoon) return [];
      return [{ medication, forecast }];
    }).sort((a, b) => {
      const priority = view === 'stock' ? stockPriority(a.forecast, b.forecast)
        : view === 'expiry' ? a.forecast.expiresSoon!.localeCompare(b.forecast.expiresSoon!) : 0;
      return priority || a.medication.name.localeCompare(b.medication.name, 'ru');
    });
  }, [cabinetMedications, stock.forecasts, search, view, filter]);
  const filtering = filter !== 'all' || view !== 'all' || !!search.trim();
  return <>
    {selectedCabinet ? <section className="lc-cabinet">
      <div className="lc-section-heading"><div><p>ПРЕПАРАТЫ</p><h1>Аптечка</h1></div><button className="lc-round-add" onClick={() => setAddCabinetChooserOpen(true)} aria-label="Добавить препарат"><Icon name="plus" /></button></div>
      <StockBanner stock={stock} announce={announce} />
      <button className="lc-cabinet-switcher" onClick={() => setChooserOpen(true)}><span className="lc-cabinet-switcher__icon"><Icon name="case" /></span><span><small>Выбранная аптечка</small><strong>{selectedCabinet.name}</strong></span><Icon name="chevron" /></button>
      <label className="lc-search"><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Найти препарат" aria-label="Найти препарат" /></label>
      {items.length > 0 && <label className="lc-dispensing-filter">
        Условия отпуска
        <span>
          {filter === 'all' ? 'Любые' : dispensingLabel(filter)}
          <Icon name="chevron" />
        </span>
        <select aria-label="Фильтр по условиям отпуска" value={filter}
          onChange={(event) => setFilter(event.target.value as DispensingStatus | 'all')}>
          <option value="all">Любые</option>
          {(['rx', 'otc', 'restricted', 'unknown'] as const).map((status) =>
            <option key={status} value={status}>{dispensingLabel(status)}</option>)}
        </select>
      </label>}
      {items.length > 0 && <div className="lc-sort" role="group" aria-label="Фильтр по запасам">
        {([['all', 'Все'], ['stock', 'Заканчиваются'], ['expiry', 'Скоро истекает']] as const).map(([key, label]) =>
          <button key={key} aria-pressed={view === key} className={view === key ? 'is-active' : ''}
            onClick={() => setView(key)}>{label}</button>)}
      </div>}
      {medications.length ? <div className="lc-medication-list">
        {medications.map(({ medication, forecast }) =>
          <button className="lc-medication-card" key={medication.id} onClick={() => setOpenedId(medication.id)}>
            <div className="lc-medication-card__icon"><Icon name="pill" /></div>
            <div>
              <h2>{medication.name}</h2>
              <p>{medication.form}{medication.packageDose ? ` · ${medication.packageDose}` : ''}</p>
              <DispensingBadge value={medication.dispensing} />
              <StockLabel medication={medication} forecast={forecast} />
            </div>
            <Icon name="chevron" />
          </button>)}
      </div> : filtering
        ? <EmptyState icon="pill" title="Ничего не найдено"
            description={view === 'stock' ? 'По выбранным условиям нет препаратов с низким остатком.'
              : view === 'expiry' ? 'Нет подходящих упаковок со сроком годности в ближайшие 30 дней.'
              : 'Проверьте название и условия отпуска.'}
            action={<button className="lc-secondary-button" onClick={resetFilters}>Показать все препараты</button>} />
        : <EmptyState icon="case" title="Здесь будут ваши препараты" description="Добавьте первый препарат, чтобы видеть запас и срок годности."
            action={<button className="lc-primary-button" onClick={() => setAddCabinetChooserOpen(true)}><Icon name="plus" />Добавить препарат</button>} />}
    </section> : <EmptyState icon="case" title="Создайте аптечку" description="Записывайте, какие лекарства есть дома, на работе или в поездке." action={<button className="lc-primary-button" onClick={() => setCreateOpen(true)}><Icon name="plus" />Создать аптечку</button>} />}
    <SheetPresence>{createOpen ? <CreateCabinet onClose={() => setCreateOpen(false)} onSelect={(cabinet, created) => {
      setCabinetId(cabinet.id);
      setCreateOpen(false);
      announce(created ? 'Аптечка создана' : 'Аптечка выбрана');
    }} /> : null}</SheetPresence>
    <SheetPresence>{addOpen && selectedCabinet ? <AddMedicationFlow key={selectedCabinet.id} cabinet={selectedCabinet}
      onClose={() => setAddOpen(false)} onImported={() => { resetFilters(); setAddOpen(false); }} /> : null}</SheetPresence>
    <SheetPresence>{addCabinetChooserOpen ? <CabinetChooser current={selectedCabinet} onClose={() => setAddCabinetChooserOpen(false)} onSelect={(cabinet) => { setCabinetId(cabinet.id); setAddCabinetChooserOpen(false); setAddOpen(true); }} onCreate={() => { setAddCabinetChooserOpen(false); setCreateOpen(true); }} /> : null}</SheetPresence>
    <SheetPresence>{chooserOpen ? <CabinetChooser current={selectedCabinet} onClose={() => setChooserOpen(false)} onSelect={(cabinet) => { setCabinetId(cabinet.id); setChooserOpen(false); }} onCreate={() => { setChooserOpen(false); setCreateOpen(true); }} /> : null}</SheetPresence>
    <SheetPresence>{detailMedication && detailForecast ? <MedicationDetail announce={announce} medication={detailMedication}
      forecast={detailForecast} today={stock.today} onClose={() => setOpenedId(null)} /> : null}</SheetPresence>
  </>;
}

function MedicationDetail({ medication, forecast, today, onClose, announce }: {
  medication: Medication; forecast: StockForecast; today: string; onClose: () => void; announce: (text: string) => void;
}) {
  const { data } = useLifeCare();
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [reminderOpen, setReminderOpen] = useState(false);
  const [packageOpen, setPackageOpen] = useState(false);
  const [manualDoseOpen, setManualDoseOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const packages = data.packages.filter((item) => item.medicationId === medication.id);
  const unit = forecast.unit || packages[0]?.unit || 'шт.';
  const schedule = data.schedules.find((item) => item.medicationId === medication.id && item.active);
  const asNeededSchedule = data.schedules.find((item) => item.medicationId === medication.id && item.active && item.frequency === 'as-needed');
  return <>
    <Sheet title="Карточка препарата" onClose={onClose}
      footer={<div className="lc-flow-actions lc-medication-footer">
        <button className="lc-secondary-button" onClick={() => setPackageOpen(true)}>Пополнить</button>
        <button className="lc-primary-button" onClick={() => setScheduleOpen(true)}>{schedule ? 'Изменить график' : 'Настроить прием'}</button>
      </div>}>
      <div className="lc-medication-detail">
        <div className="lc-medication-detail__heading">
          <div className="lc-medication-detail__icon"><Icon name="pill" width={28} height={28} /></div>
          <div>
            <h2>{medication.name}</h2>
            <p>{medication.form}{medication.packageDose ? ` · ${medication.packageDose}` : ''}</p>
          </div>
        </div>
        <DispensingDetails value={medication.dispensing} />
        <StockDetail medication={medication} forecast={forecast} onConfigure={() => setReminderOpen(true)}
          onAddPackage={() => setPackageOpen(true)} />
        <section><span>График</span><strong>{schedule
          ? `${schedule.frequency === 'daily' ? 'Каждый день' : schedule.frequency === 'as-needed' ? 'По необходимости' : 'Настроен'}${schedule.frequency === 'as-needed' ? '' : ` в ${schedule.times.map((item) => item.time).join(', ')}`}`
          : 'Не настроен'}</strong></section>
        {asNeededSchedule && <button className="lc-manual-dose-button" onClick={() => setManualDoseOpen(true)}>Отметить прием сейчас</button>}
        <div className="lc-medication-actions">
          <button onClick={() => setEditOpen(true)}>Изменить данные</button>
          <button onClick={() => setDeleteOpen(true)}>Удалить препарат</button>
        </div>
        {!forecast.awaitingPackage && <div className="lc-package-list"><h3>Упаковки</h3>
          {packages.sort((a, b) => (a.expiresOn ?? '9999-12-31').localeCompare(b.expiresOn ?? '9999-12-31')).map((pack) => {
            const expired = pack.expiresOn && pack.expiresOn < today;
            return <div key={pack.id}>
              <span><strong>{amountText(pack.quantity, pack.unit)}</strong>
                <small>{pack.expiresOn ? `Годен до ${dayText(pack.expiresOn)} ${pack.expiresOn.slice(0, 4)}` : 'Срок не указан'}</small>
              </span>
              <em className={expired ? 'is-expired' : ''}>{expired ? 'Просрочена' : pack.quantity > 0 ? 'Пригодна' : 'Пустая'}</em>
            </div>;
          })}
        </div>}
      </div>
    </Sheet>
    <SheetPresence>{scheduleOpen ? <ScheduleFlow medication={medication} unit={unit} schedule={schedule}
      onClose={() => setScheduleOpen(false)} onSaved={() => {
        setScheduleOpen(false);
        announce('График сохранен');
      }} /> : null}</SheetPresence>
    <SheetPresence>{reminderOpen && !forecast.awaitingPackage ? <StockReminderSheet medication={medication} forecast={forecast}
      onClose={() => setReminderOpen(false)} onSaved={() => {
        setReminderOpen(false);
        announce('Настройки напоминания сохранены');
      }} /> : null}</SheetPresence>
    <SheetPresence>{packageOpen ? <AddPackageSheet medication={medication} unit={unit} onClose={() => setPackageOpen(false)}
      onSaved={() => { setPackageOpen(false); announce('Упаковка добавлена'); }} /> : null}</SheetPresence>
    <SheetPresence>{manualDoseOpen && asNeededSchedule ? <ManualDoseSheet medication={medication} unit={unit}
      schedule={asNeededSchedule} onClose={() => setManualDoseOpen(false)} /> : null}</SheetPresence>
    <SheetPresence>{editOpen ? <EditMedicationSheet medication={medication} onClose={() => setEditOpen(false)} /> : null}</SheetPresence>
    <SheetPresence>{deleteOpen ? <DeleteMedicationSheet medication={medication} onClose={() => setDeleteOpen(false)} onDeleted={onClose} /> : null}</SheetPresence></>;
}

function DeleteMedicationSheet({ medication, onClose, onDeleted }: { medication: Medication; onClose: () => void; onDeleted: () => void }) {
  const { deleteMedication } = useLifeCare();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return <Sheet title="Удалить препарат" onClose={() => { if (!busy) onClose(); }} footer={<button className="lc-danger-button" disabled={busy} onClick={() => { if (busy) return; setBusy(true); setError(null); void deleteMedication(medication.id).then(onDeleted).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'Не удалось сохранить удаление.')).finally(() => setBusy(false)); }}>Удалить препарат</button>}><div className="lc-delete-medication"><p className="lc-eyebrow">ВНИМАНИЕ</p><h2>Удалить «{medication.name}»?</h2><p>Будут удалены упаковки, графики и история отметок по этому препарату. Это действие нельзя отменить.</p>{error ? <p className="lc-form-error" role="alert">{error}</p> : null}</div></Sheet>;
}

function CreateCabinet({ onClose, onSelect }: { onClose: () => void; onSelect: (cabinet: Cabinet, created: boolean) => void }) {
  const { createCabinet } = useLifeCare();
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await createCabinet(name);
      if (result.error) setError(result.error);
      else if (result.existing) onSelect(result.existing, false);
      else if (result.cabinet) onSelect(result.cabinet, true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Не удалось сохранить аптечку.');
    } finally {
      setBusy(false);
    }
  }
  return <Sheet title="Новая аптечка" onClose={() => { if (!busy) onClose(); }} footer={<button className="lc-primary-button" disabled={busy || !name.trim()} onClick={submit}>Создать аптечку</button>}><div className="lc-create-cabinet"><p className="lc-eyebrow">ПЕРВЫЙ ШАГ</p><h2>Где хранятся лекарства?</h2><p>Короткое название поможет не смешивать лекарства из разных мест.</p><label className="lc-field">Название аптечки<input value={name} onChange={(event) => { setName(event.target.value); setError(''); }} placeholder="Например, Домашняя" /></label><div className="lc-suggestions"><button onClick={() => setName('Домашняя')}>Домашняя</button><button onClick={() => setName('На работе')}>На работе</button><button onClick={() => setName('В поездке')}>В поездке</button></div>{error ? <p className="lc-form-error" role="alert">{error}</p> : null}</div></Sheet>;
}

function CabinetChooser({ current, onClose, onSelect, onCreate }: { current: Cabinet; onClose: () => void; onSelect: (cabinet: Cabinet) => void; onCreate: () => void }) {
  const { data } = useLifeCare();
  return <Sheet title="Выберите аптечку" onClose={onClose} footer={<button className="lc-secondary-button" onClick={onCreate}><Icon name="plus" />Создать аптечку</button>}><div className="lc-cabinet-choices">{data.cabinets.map((cabinet) => <button key={cabinet.id} className={cabinet.id === current.id ? 'is-selected' : ''} onClick={() => onSelect(cabinet)}><span><strong>{cabinet.name}</strong><small>{data.medications.filter((item) => item.cabinetId === cabinet.id).length} препаратов</small></span>{cabinet.id === current.id ? <Icon name="check" /> : <span className="lc-radio" />}</button>)}</div></Sheet>;
}
