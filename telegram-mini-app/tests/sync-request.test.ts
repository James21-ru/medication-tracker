import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { requestSyncState } from '../src/rebuild/domain/sync-request.ts';

const load = (session = () => 'test') => requestSyncState('/session', session, { type: 'get_rebuild_state' });
const save = () => requestSyncState('/session', () => 'test', { type: 'sync_rebuild_state', expected_revision: 2 });
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

function browser(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const state = { visibilityState: 'visible', onLine: true };
  for (const key of ['document', 'navigator']) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value: state });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  return state;
}

test('Таймаут прерывает запрос через 15 секунд и не запускает второй долгий запрос', async (t) => {
  browser(t);
  const fetch = t.mock.method(globalThis, 'fetch', (_url: string, options: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      options.signal!.addEventListener('abort', () => reject(new DOMException('Fetch is aborted', 'AbortError')));
    }));
  const pending = assert.rejects(load(), /не ответил за 15 секунд/);
  t.mock.timers.tick(14_999);
  assert.equal(fetch.mock.calls[0].arguments[1]?.signal?.aborted, false);
  t.mock.timers.tick(1);
  await pending;
  assert.equal(fetch.mock.callCount(), 1);
});

test('После прерывания в WebKit видимое приложение один раз повторяет чтение', async (t) => {
  browser(t);
  let calls = 0;
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    if (++calls === 1) throw new TypeError('Fetch is aborted');
    return Response.json({ revision: 7 });
  });
  const pending = load();
  await flush();
  t.mock.timers.tick(400);
  assert.deepEqual(await pending, { revision: 7 });
  assert.equal(fetch.mock.callCount(), 2);
});

test('После двух сбоев сети показана понятная ошибка без текста браузера', async (t) => {
  browser(t);
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('Load failed'); });
  const pending = assert.rejects(load(), /Не удалось связаться с сервером/);
  await flush();
  t.mock.timers.tick(400);
  await pending;
  assert.equal(fetch.mock.callCount(), 2);
});

test('После сворачивания во время паузы повтор пропускается', async (t) => {
  const state = browser(t);
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new DOMException('Fetch is aborted', 'AbortError'); });
  const pending = assert.rejects(load(), /Соединение прервалось/);
  await flush();
  state.visibilityState = 'hidden';
  t.mock.timers.tick(400);
  await pending;
  assert.equal(fetch.mock.callCount(), 1);
});

test('При потере сети повтор не выполняется', async (t) => {
  const state = browser(t);
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    state.onLine = false;
    throw new TypeError('Failed to fetch');
  });
  await assert.rejects(load(), /Нет подключения к интернету/);
  assert.equal(fetch.mock.callCount(), 1);
});

test('При смене аккаунта повторный запрос не отправляется', async (t) => {
  browser(t);
  let changed = false;
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('Load failed'); });
  const pending = assert.rejects(load(() => {
    if (changed) throw new Error('Аккаунт изменился');
    return 'test';
  }), /Аккаунт изменился/);
  await flush();
  changed = true;
  t.mock.timers.tick(400);
  await pending;
  assert.equal(fetch.mock.callCount(), 1);
});

test('Потеря ответа при записи не приводит к повторной отправке', async (t) => {
  browser(t);
  const fetch = t.mock.method(globalThis, 'fetch', async () => ({
    ok: true, json: async () => { throw new TypeError('Fetch is aborted'); },
  }));
  await assert.rejects(save(), /Соединение прервалось/);
  assert.equal(fetch.mock.callCount(), 1);
});

test('Ответы авторизации и конфликта сохраняют HTTP-статус', async (t) => {
  browser(t);
  const statuses = [401, 403, 409];
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: statuses.shift() }));
  await assert.rejects(load(), { status: 401 });
  await assert.rejects(load(), { status: 403 });
  await assert.rejects(save(), { status: 409 });
  assert.equal(fetch.mock.callCount(), 3);
});
