type Camera = { stream: MediaStream } | { error: string };

export function cameraError(reason: unknown): string {
  switch ((reason as { name?: string } | null)?.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Нет доступа к камере. Проверьте разрешение для Telegram в настройках телефона и разрешите камеру при запросе в приложении.';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'Камера не найдена. Выберите фото упаковки или введите код вручную.';
    case 'NotReadableError':
    case 'AbortError':
      return 'Камера может быть занята. Закройте другие приложения с камерой и попробуйте снова.';
    default:
      return 'Не удалось включить камеру. Попробуйте снова или выберите фото упаковки.';
  }
}

export async function requestCamera(devices: Pick<MediaDevices, 'getUserMedia'> | null = navigator.mediaDevices): Promise<Camera> {
  if (!devices?.getUserMedia) {
    return { error: 'В этом окне камера недоступна. Выберите фото упаковки или введите код вручную.' };
  }
  try {
    const stream = await devices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' } } });
    return { stream };
  } catch (reason) {
    return { error: cameraError(reason) };
  }
}

export function stopCamera(camera: Camera) {
  if ('stream' in camera) camera.stream.getTracks().forEach((track) => track.stop());
}
