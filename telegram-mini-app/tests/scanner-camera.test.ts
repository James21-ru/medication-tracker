import test from 'node:test';
import assert from 'node:assert/strict';
import { cameraError, requestCamera, stopCamera } from '../src/rebuild/scanner-camera.ts';

test('Камера запрашивается сразу при нажатии, без микрофона, даже при позднем ответе ее можно освободить', async (t) => {
  const stop = t.mock.fn();
  const stream = { getTracks: () => [{ stop }] } as unknown as MediaStream;
  const getUserMedia = t.mock.fn(async () => stream);
  const requested = requestCamera({ getUserMedia });
  assert.equal(getUserMedia.mock.callCount(), 1);
  assert.deepEqual(getUserMedia.mock.calls[0].arguments, [{ audio: false, video: { facingMode: { ideal: 'environment' } } }]);
  await requested.then(stopCamera);
  assert.equal(stop.mock.callCount(), 1);
});

test('Отказ пользователя не приводит к повторному запросу разрешения', async (t) => {
  const getUserMedia = t.mock.fn(async () => { throw new DOMException('Permission denied', 'NotAllowedError'); });
  const result = await requestCamera({ getUserMedia });
  assert.equal(getUserMedia.mock.callCount(), 1);
  assert.ok('error' in result && result.error.includes('разрешение для Telegram'));
  stopCamera(result);
});

test('При недоступной камере предлагается фото или ручной ввод', async () => {
  const result = await requestCamera(null);
  assert.ok('error' in result && result.error.includes('фото') && result.error.includes('вручную'));
  assert.match(cameraError({ name: 'NotFoundError' }), /не найдена/);
  assert.match(cameraError({ name: 'NotReadableError' }), /занята/);
  assert.doesNotMatch(cameraError(new Error('private')), /private/);
});
