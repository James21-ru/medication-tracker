import { useEffect, useState } from 'react';
import { useLifeCare } from '../state/lifecare-store';
import { Sheet } from './sheet';
import { SheetPresence } from './sheet-presence';

function OfflineNotice({ pending }: { pending: boolean }) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setVisible(true), 60_000);
    return () => window.clearTimeout(timer);
  }, []);

  if (!visible) return null;
  return <aside className="lc-sync-status lc-sync-status--offline" role="status">
    <div>
      <strong>Нет связи с сервером</strong>
      <p>{pending
        ? 'Изменения сохранены на устройстве. Отправим их, когда связь восстановится.'
        : 'Аптечка обновится автоматически, когда связь восстановится.'}</p>
    </div>
  </aside>;
}

export function SyncStatus() {
  const { sync } = useLifeCare();
  if (sync.status === 'conflict') return <ConflictNotice />;
  if (sync.status === 'error') {
    return <aside className="lc-sync-status lc-sync-status--error" role="alert">
      <div><strong>Не удалось обновить аптечку</strong><p>{sync.error}</p></div>
    </aside>;
  }
  if (sync.status === 'offline') return <OfflineNotice pending={sync.pending} />;
  if (import.meta.env.LIFECARE_SCANNER_LOCAL && sync.status === 'local') {
    return <aside className="lc-sync-status" role="status">
      <div><strong>Проверка сканера</strong><p>Учебная аптечка хранится только в этом браузере.</p></div>
    </aside>;
  }
  return null;
}

function ConflictNotice() {
  const { sync, exportLocalCopy, acceptServerCopy } = useLifeCare();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return <>
    <aside className="lc-sync-status lc-sync-status--conflict" role="status">
      <div><strong>Нужно сравнить изменения</strong><p>{sync.error}</p></div>
      <button onClick={() => setOpen(true)}>Сравнить</button>
    </aside>
    <SheetPresence>{open ? <Sheet title="Изменения на двух устройствах" onClose={() => { if (!busy) setOpen(false); }} footer={<button className="lc-primary-button" disabled={busy} onClick={() => {
      setBusy(true); setError(null);
      void acceptServerCopy().then(() => setOpen(false)).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'Не удалось сохранить локальную копию.')).finally(() => setBusy(false));
    }}>{busy ? 'Сохраняем копию...' : 'Использовать данные аккаунта'}</button>}>
      <div className="lc-sync-details"><h2>Автоматическое объединение остановлено</h2><p>Одни и те же записи изменены одновременно. Текущие данные на устройстве сохранены. Можно скачать обе версии для сравнения.</p>
        <ul>{sync.conflicts.slice(0, 8).map((item, index) => <li key={`${item.id}:${item.field}:${index}`}>{item.reason}</li>)}</ul>
        <button className="lc-secondary-button" onClick={exportLocalCopy}>Скачать копии для сравнения</button>
        <p>Кнопка ниже загрузит данные аккаунта. Текущая локальная версия останется в резервной копии на этом устройстве и будет доступна для скачивания в разделе «Аккаунт».</p>
        {error ? <p className="lc-form-error" role="alert">{error}</p> : null}
      </div>
    </Sheet> : null}</SheetPresence>
  </>;
}
