class InterruptedRequest extends Error {}

function connectionError(reason: unknown, timedOut: boolean) {
  if (timedOut) return new Error('Сервер не ответил за 15 секунд. Повторите попытку.');
  if (navigator.onLine === false) return new Error('Нет подключения к интернету. Проверьте сеть.');
  const error = reason as { name?: string; message?: string } | null;
  if (error?.name === 'AbortError' || /abort|cancel/i.test(error?.message ?? '')) {
    return new InterruptedRequest('Соединение прервалось. Повторите попытку.');
  }
  if (error?.name === 'SyntaxError') return new Error('Не удалось прочитать ответ сервера. Повторите попытку.');
  return new InterruptedRequest('Не удалось связаться с сервером. Проверьте подключение к интернету.');
}

export async function requestSyncState<T>(
  endpoint: string, checkedInitData: () => string, mutation: Record<string, unknown>,
): Promise<T> {
  const reading = mutation.type === 'get_rebuild_state';

  async function attempt(): Promise<T> {
    const body = JSON.stringify({ init_data: checkedInitData(), mutation });
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    let response: Response;
    let result: T;
    try {
      response = await fetch(endpoint, {
        method: 'POST', headers: { 'content-type': 'application/json' }, signal: controller.signal, body,
      });
      if (response.ok) result = await response.json();
    } catch (error) {
      throw connectionError(error, controller.signal.aborted);
    } finally {
      clearTimeout(timeout);
    }
    if (!response.ok) {
      const message = response.status === 401 || response.status === 403
        ? 'Не удалось подтвердить аккаунт. Закройте приложение и откройте через Telegram.'
        : response.status === 409 ? 'Данные изменились на другом устройстве.'
        : reading ? 'Не удалось загрузить данные с сервера. Повторите попытку.'
        : 'Сервер не подтвердил сохранение. Изменения остаются на устройстве.';
      throw Object.assign(new Error(message), { status: response.status });
    }
    checkedInitData();
    return result!;
  }

  // При потере ответа на запись сначала нужна сверка версий в контроллере.
  const canRetry = () => document.visibilityState === 'visible' && navigator.onLine !== false;
  try {
    return await attempt();
  } catch (error) {
    if (!reading || !(error instanceof InterruptedRequest) || !canRetry()) throw error;
    await new Promise((resolve) => setTimeout(resolve, 400));
    if (!canRetry()) throw error;
    return attempt();
  }
}
