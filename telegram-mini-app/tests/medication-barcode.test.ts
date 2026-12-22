import assert from 'node:assert/strict';
import test from 'node:test';
import { gzipSync } from 'node:zlib';

import {
  createCabinetCatalog, hasPackageEdits, lookupMedication, manualStock, medicationDraft, medicationForms, packageSize, readGtin,
  type CatalogMedication, type MedicationScan,
} from '../src/rebuild/domain/medication-barcode.ts';

const base = 'http://127.0.0.1:8001/api/v1';
const gtin = '04601234567893';
const marking = `\x1d01${gtin}21SERIAL\x1d91KEY\x1d92SIGNATURE`;
const medication = {
  name: 'Учебный препарат', form: 'Раствор для наружного применения', dosage: '1 мг/мл',
  package: 'Флакон 30 мл', manufacturer: 'Учебный завод', registration_number: null,
};
const found: MedicationScan = { gtin, result: { status: 'found', medication }, autofill: true };

test('Для нескольких кодов из одной части аптечка читает ее один раз и хранит только запрошенные карточки', async (t) => {
  const second = '00000000000192';
  const data = JSON.stringify({ version: 1, part: 9, items: {
    [gtin]: medication, [second]: { ...medication, name: 'Второй' }, other: medication,
  } });
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(gzipSync(data)));
  const lookup = createCabinetCatalog('/medication-tracker/catalog');
  const { signal } = new AbortController();
  const cards = await lookup([gtin, second, gtin, 'не код'], signal);
  assert.equal(cards.size, 2);
  assert.deepEqual(cards.get(gtin), medication);
  assert.equal(cards.get(second)?.name, 'Второй');
  assert.deepEqual(await lookup([second, gtin], signal), cards);
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(fetch.mock.calls[0].arguments[0], '/medication-tracker/catalog/9.json.gz');
  assert.equal(fetch.mock.calls[0].arguments[1]?.mode, 'same-origin');
});

test('Для старых GTIN разрешены только локальные части, без внешних адресов и обращений к API', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Лишний запрос'); });
  for (const path of ['', '/api', 'https://example.invalid/catalog', '//example.invalid/catalog', 'data:catalog']) {
    assert.equal((await createCabinetCatalog(path)([gtin], new AbortController().signal)).size, 0);
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test('Части загружаются максимум по две, недоступная часть не мешает другим и доступна для повтора', async (t) => {
  const codes = ['00000000000116', '00000000000123', '00000000000130', '00000000000147'];
  let active = 0, peak = 0, offline = true;
  const fetch = t.mock.method(globalThis, 'fetch', async (url: string) => {
    peak = Math.max(peak, ++active);
    await new Promise<void>((resolve) => setImmediate(resolve));
    active--;
    const part = Number(url.match(/(\d)\.json\.gz$/)?.[1]);
    if (offline && part === 2) throw new TypeError('Нет сети');
    return Response.json({ version: 1, part, items: { [codes[part - 1]]: medication } });
  });
  const lookup = createCabinetCatalog('./catalog');
  const { signal } = new AbortController();
  const partial = await lookup(codes, signal);
  assert.equal(peak, 2);
  assert.equal(partial.size, 3);
  assert.equal(partial.has(codes[1]), false);
  offline = false;
  assert.equal((await lookup(codes, signal)).size, 4);
  assert.equal(fetch.mock.callCount(), 5);
});

test('При закрытии аптечки отменяются активные загрузки и оставшаяся очередь', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', (_url: string, options: RequestInit) => new Promise<Response>((_resolve, reject) => {
    options.signal?.addEventListener('abort', () => reject(new Error('Отменено')));
  }));
  const controller = new AbortController();
  const pending = createCabinetCatalog('./catalog')([gtin, '00000000000116', '00000000000123'], controller.signal);
  assert.equal(fetch.mock.callCount(), 2);
  controller.abort();
  assert.equal((await pending).size, 0);
  assert.equal(fetch.mock.callCount(), 2);
});

for (const directory of ['./catalog', '/medication-tracker/catalog']) {
  test(`Поиск в ${directory} загружает одну часть без передачи кода или серии`, async (t) => {
    const data = JSON.stringify({ version: 1, part: 9, items: { [gtin]: medication } });
    const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(gzipSync(data)));
    const { signal } = new AbortController();
    assert.deepEqual(await lookupMedication(base, gtin, signal, directory), found.result);
    assert.equal(fetch.mock.callCount(), 1);
    assert.deepEqual(fetch.mock.calls[0].arguments, [`${directory}/9.json.gz`, {
      signal, mode: 'same-origin', credentials: 'omit', cache: 'no-cache', redirect: 'error', referrerPolicy: 'no-referrer',
    }]);
  });
}

test('Пустой результат отличается от поврежденного или неподходящего файла', async (t) => {
  const data = [
    Response.json({ version: 1, part: 9, items: {} }),
    Response.json({ version: 1, part: 2, items: {} }),
    Response.json({ version: 1, part: 9, items: { [gtin]: { name: '' } } }),
    new Response('bad file'),
    new Response(null, { status: 404 }),
  ];
  t.mock.method(globalThis, 'fetch', async () => data.shift());
  const { signal } = new AbortController();
  for (const status of ['not_found', 'unavailable', 'unavailable', 'unavailable', 'unavailable']) {
    assert.deepEqual(await lookupMedication(undefined, gtin, signal, './catalog'), { status });
  }
});

test('Обычные коды приводятся к 14 цифрам с сохранением начальных нулей', () => {
  assert.equal(readGtin('12345670'), '00000012345670');
  assert.equal(readGtin('036000291452'), '00036000291452');
  assert.equal(readGtin(' 4 601234 567893 '), gtin);
  assert.equal(readGtin(gtin), gtin);
  assert.equal(readGtin('10012345000017'), '10012345000017');
});

test('Из Data Matrix берется только GTIN после первого идентификатора 01', () => {
  for (const code of [marking, `01${gtin}`, `]d201${gtin}21SERIAL`, `(01)${gtin}(17)271231(21)SERIAL`]) {
    assert.equal(readGtin(code, true), gtin);
  }
  assert.equal(readGtin(gtin, true), null);
});

test('Ошибки контрольной цифры, произвольные строки, нули и обрезанные коды отклоняются', () => {
  for (const code of [
    '', '00000000', '00000000000000', '4601234567890', '46012345678', '4601234567893X',
    '014601234567893', '010460123456789021SERIAL', `21SERIAL\x1d01${gtin}`, `https://test.invalid/${gtin}`,
  ]) assert.equal(readGtin(code), null, code);
});

test('При пустом адресе, неверном коде и попытке отправить маркировку запросов нет', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw new Error('Лишний запрос'); });
  const { signal } = new AbortController();
  assert.deepEqual(await lookupMedication(undefined, gtin, signal), { status: 'disabled' });
  assert.deepEqual(await lookupMedication(' ', gtin, signal), { status: 'disabled' });
  assert.deepEqual(await lookupMedication(base, '4601234567890', signal), { status: 'invalid' });
  assert.deepEqual(await lookupMedication(base, marking, signal), { status: 'invalid' });
  assert.equal(fetch.mock.callCount(), 0);
});

test('Поиск отправляет только проверенный GTIN без серии, параметров Telegram и cookies', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ gtin, matches: [medication] }));
  const { signal } = new AbortController();
  assert.deepEqual(await lookupMedication(`${base}/`, readGtin(marking)!, signal), found.result);
  assert.equal(fetch.mock.callCount(), 1);
  assert.deepEqual(fetch.mock.calls[0].arguments, [`${base}/catalog/barcode/${gtin}`, {
    signal, credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer',
  }]);
});

test('Нет результата, несколько совпадений, чужой GTIN и ошибки ответа не заполняют карточку', async (t) => {
  const responses = [
    Response.json({ gtin, matches: [] }),
    Response.json({ gtin, matches: [medication, medication] }),
    Response.json({ gtin: '00000012345670', matches: [medication] }),
    Response.json({ gtin, matches: [{ ...medication, name: ' ' }] }),
    Response.json({ gtin, matches: [{ ...medication, dosage: 2 }] }),
    new Response('invalid json'),
    new Response(null, { status: 422 }),
    new Response(null, { status: 503 }),
  ];
  t.mock.method(globalThis, 'fetch', async () => {
    const response = responses.shift();
    if (!response) throw new TypeError('Нет сети');
    return response;
  });
  const { signal } = new AbortController();
  for (const status of ['not_found', 'ambiguous', 'unavailable', 'unavailable', 'unavailable', 'unavailable', 'invalid', 'unavailable', 'unavailable']) {
    const result = await lookupMedication(base, gtin, signal);
    assert.deepEqual(result, { status });
    const draft = medicationDraft({ ...found, result }, {});
    assert.equal(draft.name + draft.form + draft.packageDose, '');
  }
});

test('Без размера упаковки не извлекаем остаток из рекламного названия или дозировки', () => {
  const draft = medicationDraft(found, {});
  assert.deepEqual(draft, {
    name: medication.name, form: medication.form, packageDose: medication.dosage,
    quantity: '', unit: 'шт.', expiresOn: '',
  });
  assert.ok(medicationForms(draft.form).includes(medication.form));
  assert.equal(medicationForms('Таблетка').filter((form) => form === 'Таблетка').length, 1);
  const stock = { quantity: '0', unit: 'мл', expiresOn: '10.05.28' };
  assert.deepEqual(medicationDraft(found, stock), { ...draft, ...stock });
});

function pack(quantity: CatalogMedication['package_quantity'], unit: CatalogMedication['package_unit']): MedicationScan {
  return {
    gtin, autofill: true,
    result: { status: 'found', medication: { ...medication, package_quantity: quantity, package_unit: unit } },
  };
}

test('Для полной упаковки заполняются количество и единица без срока годности', () => {
  for (const [quantity, unit] of [[20, 'шт.'], [2.5, 'мл'], [15, 'г']] as const) {
    const scan = pack(quantity, unit);
    const draft = medicationDraft(scan, manualStock({}));
    assert.equal(draft.quantity, String(quantity));
    assert.equal(draft.unit, unit);
    assert.equal(draft.expiresOn, '');
    assert.equal(draft.packageDose, medication.dosage);
    assert.deepEqual(packageSize(scan), { quantity: String(quantity), unit });
  }
});

test('Отсутствующее или недопустимое количество не подставляется', () => {
  for (const scan of [
    pack(null, null), pack(undefined, 'г'), pack(5, null), pack(4, 'мг' as 'г'), pack(0, 'шт.'),
    pack(-1, 'г'), pack(1.5, 'шт.'), pack(NaN, 'мл'), pack(Infinity, 'мл'), pack('10' as unknown as number, 'г'),
  ]) {
    assert.equal(packageSize(scan), null);
    assert.equal(medicationDraft(scan, {}).quantity, '');
  }
});

test('Правки остатка, включая пустое поле и ноль, сохраняются при повторе того же кода', () => {
  const scan = pack(30, 'мл');
  for (const quantity of ['0', '', '7.5']) {
    const manual = { quantity, unit: 'мл', expiresOn: '10.05.28' };
    assert.ok(hasPackageEdits(manual));
    const retained = manualStock({ name: 'Свое название', form: 'Раствор', packageDose: '1 мг/мл', ...manual });
    assert.deepEqual(retained, manual);
    const draft = medicationDraft(scan, retained);
    assert.equal(draft.quantity, quantity);
    assert.equal(draft.expiresOn, manual.expiresOn);
  }
  assert.equal(medicationDraft(scan, { unit: 'шт.' }).quantity, '');
  assert.equal(medicationDraft(scan, { expiresOn: '10.05.28' }).quantity, '30');
  assert.ok(hasPackageEdits({ expiresOn: '10.05.28' }));
  assert.ok(hasPackageEdits({ unit: 'г' }));
});

test('При смене упаковки в подсказке нет старого количества, ручные правки требуют выбора', () => {
  const manual = { name: 'Свое название' };
  assert.equal(hasPackageEdits(manual), false);
  const retained = manualStock(manual);
  assert.deepEqual(retained, {});
  const original = pack(20, 'шт.');
  assert.equal(medicationDraft(original, retained).quantity, '20');
  const next = { ...pack(10, 'мл'), gtin: '00000012345670' };
  const draft = medicationDraft(next, retained);
  assert.equal(draft.quantity, '10');
  assert.equal(draft.unit, 'мл');
  assert.equal(medicationDraft({ ...next, autofill: false }, manual).quantity, '');
  assert.equal(medicationDraft({ ...next, result: { status: 'loading' } }, retained).quantity, '');
  assert.equal(medicationDraft(found, retained).quantity, '');
  assert.equal(medicationDraft(null, retained).quantity, '');
});

test('Ручные правки сохраняются, предыдущая подсказка не переходит к другой упаковке', () => {
  const manual = { name: 'Свое название', packageDose: '' };
  const draft = medicationDraft(found, manual);
  assert.equal(draft.name, manual.name);
  assert.equal(draft.packageDose, '');
  assert.equal(medicationDraft({ ...found, autofill: false }, manual).form, '');
  const next = medicationDraft({ gtin: '00000012345670', result: { status: 'loading' }, autofill: false }, manual);
  assert.equal(next.name, manual.name);
  assert.equal(next.form, '');
  assert.equal(medicationDraft(null, {}).form, 'Таблетка');
});
