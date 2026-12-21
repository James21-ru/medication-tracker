import type { LifeCareData } from './domain/models';
import { syncStorageKey, type RemoteState, type SyncTransport } from './domain/sync-controller';
import { requestSyncState } from './domain/sync-request';
import { telegramApp } from '../telegram';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL?.trim().replace(/\/$/, '');
const endpoint = supabaseUrl ? `${supabaseUrl}/functions/v1/telegram-mini-session` : null;
export type TelegramSyncIdentity = { key: string; userId: string; endpoint: string };

export function telegramSyncIdentity(): TelegramSyncIdentity | null {
  if (!endpoint) return null;
  try {
    const initData = telegramApp()?.initData;
    if (!initData) return null;
    const user = JSON.parse(new URLSearchParams(initData).get('user') ?? 'null') as { id?: unknown } | null;
    const id = user?.id;
    if (!(typeof id === 'number' && Number.isSafeInteger(id) && id > 0) && !(typeof id === 'string' && /^[1-9]\d*$/.test(id))) return null;
    const userId = String(id);
    return { key: syncStorageKey(endpoint, userId), userId, endpoint };
  } catch { return null; }
}

export function createTelegramSync(identity: TelegramSyncIdentity): SyncTransport {
  function checkedInitData() {
    const initData = telegramApp()?.initData;
    if (!initData || telegramSyncIdentity()?.key !== identity.key) {
      throw new Error('Аккаунт Telegram изменился. Откройте приложение заново.');
    }
    return initData;
  }
  return {
    load: () => requestSyncState<RemoteState>(identity.endpoint, checkedInitData, { type: 'get_rebuild_state' }),
    save: (state: LifeCareData, expectedRevision: number) => requestSyncState<{ revision: number }>(identity.endpoint, checkedInitData, {
      type: 'sync_rebuild_state', state, expected_revision: expectedRevision,
      time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Moscow',
    }),
  };
}
