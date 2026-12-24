import assert from 'node:assert/strict';
import test from 'node:test';
import { parsePrescription } from '../src/rebuild/domain/prescription.ts';

const fields = (text: string) => parsePrescription(text).map(({ name, form, packageDose }) => [name, form, packageDose]);

test('Варианты печатной записи сохраняют дробь и единицы независимо от маркера и переноса', () => {
  for (const prefix of ['', '1. ', '• ', '2) ']) {
    for (const [form, expected] of [['таблетки', 'Таблетка'], ['капсулы', 'Капсула'], ['раствор', 'Раствор']]) {
      for (const [text, dose] of [
        ['0,25 мг', '0,25 мг'], ['0.05 мг', '0.05 мг'], ['125 мкг', '125 мкг'],
        ['12мг', '12 мг'], ['2.5mg', '2.5 mg'],
      ]) {
        for (const space of [' ', '\n']) {
          const source = prefix + 'Лютарин ' + form + space + text;
          assert.deepEqual(fields(source), [['Лютарин', expected, dose]], source);
          assert.deepEqual(fields(source + '\nНе принимать'), [], source);
        }
      }
    }
  }
});

test('Для сверки остается строка назначения, в поля попадает только описание препарата', () => {
  for (const source of [
    '1. Лютарин 20 мг, таблетки по 1 таблетке 2 раза в день 10 дней',
    'Таб. Лютарин 20 мг \u2014 по 1 таб. утром',
    'Rp.: Tab. «Лютарин» 20мг №30',
  ]) {
    const instructions = source.match(/по 1 таб.*/u)?.[0];
    assert.deepEqual(parsePrescription(source), [{
      name: 'Лютарин', form: 'Таблетка', packageDose: '20 мг', source, ...(instructions ? { instructions } : {}),
    }]);
  }
});

test('Форма перед названием и после него, десятичные дроби и концентрации', () => {
  const text = [
    'Рекомендации врача',
    '1) Капс. Альфера 0,25 мг по 1 капсуле вечером',
    '2. Раствор Ферликс 125 мг / 5 мл, флакон 100 мл',
    '• Раневит-Х капли 0,1% по 2 капли',
    'Крем Фоликс 5 мг/г; Сироп Эквасил 15 мг/мл',
    '3. Витафор B12 10 мкг',
  ].join('\r\n');
  assert.deepEqual(fields(text), [
    ['Альфера', 'Капсула', '0,25 мг'], ['Ферликс', 'Раствор', '125 мг/5 мл'],
    ['Раневит-Х', 'Капли', '0,1%'], ['Фоликс', 'Мазь или крем', '5 мг/г'],
    ['Эквасил', 'Сироп', '15 мг/мл'], ['Витафор B12', '', '10 мкг'],
  ]);
});

test('Числа из графика, объем флакона и масса тюбика не заполняют дозировку', () => {
  assert.deepEqual(fields([
    'Марлин по 1 таблетке два раза в день',
    'Таблетки Нифол по 30 мг 2 раза в сутки',
    'Лорекс капсулы № 30 утром в 09:00',
    'Сироп Лавриол 100 мл по 5 мл',
    'Крем Филокс 35 г',
    'Дневин 10 мг в сутки',
    'Принимать 1 таблетку утром',
  ].join('\n')), [
    ['Марлин', 'Таблетка', ''], ['Нифол', 'Таблетка', ''], ['Лорекс', 'Капсула', ''],
    ['Лавриол', 'Сироп', ''], ['Филокс', 'Мазь или крем', ''],
  ]);
});

test('Неисправленные ошибки распознавания цифр и неоднозначные дозировки', () => {
  for (const uncertain of [
    '5О мг', 'I0 мг', '10 мг/кг', '2,5-5 мг', '100 мг + 20 мг', '1/2 таблетки', '10 мг / сутки',
    '100 мг. + 200 мг.', '10 мг или 20 мг', '10 мг 20 мг', '10 мг, либо 20 мг', '10 мг (или 20 мг)',
  ]) {
    assert.deepEqual(fields('Таблетки Пример ' + uncertain), [['Пример', 'Таблетка', '']], uncertain);
  }
  for (const uncertain of [',5 мг', '.5 мг', '0 мг', '20 мг/0 мл']) {
    assert.deepEqual(fields('Пример таблетки ' + uncertain), [['Пример', 'Таблетка', '']], uncertain);
  }
});

test('Соседние строки связываются только по явному продолжению, номер открывает новую запись', () => {
  const source = '1. Капс. Астерон 25\nмг по 1 капсуле';
  const second = '2) Имитафор\nтабл. 1.5 мг';
  const third = '3) Ритавит\n0.25 мг';
  assert.deepEqual(parsePrescription([source, second, third].join('\n')), [
    { source, name: 'Астерон', form: 'Капсула', packageDose: '25 мг', instructions: 'по 1 капсуле' },
    { source: second, name: 'Имитафор', form: 'Таблетка', packageDose: '1.5 мг' },
    { source: third, name: 'Ритавит', form: '', packageDose: '0.25 мг' },
  ]);
});

test('Заголовки, персональные данные и отмененные назначения исключаются целиком', () => {
  const text = [
    'Назначения врача', 'Ф.И.О. Пациент А. А.', 'Телефон 0000000000',
    'Врач Учебный 15 мг', 'Пациент Тест 10 мг', 'Дата 01.01.2026',
    'Препараты', 'Название препарата таблетки', 'Контроль 10 мг', 'Диета 2 г',
    '1. Не принимать препарат Артика 50 мг',
    'Таблетки Митарон 30 мг по 1 таблетке утром и вечером в течение 10 дней, затем отменить',
    'Сироп Акварель 1 мг/мл'.padEnd(2000, ' ') + 'отмена',
    '2. Капс. Астерон 25 мг',
  ].join('\n');
  assert.deepEqual(parsePrescription(text), [
    { name: 'Астерон', form: 'Капсула', packageDose: '25 мг', source: '2. Капс. Астерон 25 мг' },
  ]);
  assert.deepEqual(parsePrescription(''), []);
});

test('Отмена после точки с запятой, на следующей строке или в заголовке', () => {
  assert.deepEqual(fields([
    '1. Имитафор 10 мг; отменить',
    '2. Имитафор 20 мг', 'Не принимать',
    'Отмененные препараты:', 'Имитафор 30 мг', 'Имитафор 40 мг',
    'Назначения:', '5. Лютарин 20 мг, таб.',
  ].join('\n')), [['Лютарин', 'Таблетка', '20 мг']]);
});

test('Названия в скобках относятся к одной записи, а схема остается фрагментом для проверки', () => {
  const first = '• Нифол (Марлин,\nЛавриол) 15мг\n2 раза в день 6 дней';
  const second = '• Ферликс 12 мг при температуре |\nвыше заданного значения';
  assert.deepEqual(parsePrescription(first + '\n' + second), [
    { source: first, name: 'Нифол', form: '', aliases: ['Марлин', 'Лавриол'],
      instructions: '15мг\n2 раза в день 6 дней', packageDose: '' },
    { source: second, name: 'Ферликс', form: '', instructions: '12 мг при температуре\nвыше заданного значения', packageDose: '' },
  ]);
});

test('Без формы и дозировки нужны указание приема, обоснованное название витамина или справочник', () => {
  const text = [
    'Рекомендации', 'Неразобранный заголовок', 'Лютарин',
    '® \x60Марлин (Нифол, Лавриол)', '® „Витамин Х (тестовая кислота)-',
    '» \u2014 Витамин 0 (Ферликс, фоликс) 4', '• Раневит орошать 2 раза в день',
  ].join('\n');
  const found = parsePrescription(text, (name) => ['Лютарин', 'Лавриол'].includes(name));
  assert.deepEqual(found.map((item) => item.name), ['Лютарин', 'Марлин', 'Витамин Х', 'Витамин 0', 'Раневит']);
  assert.deepEqual(found[1].aliases, ['Нифол', 'Лавриол']);
  assert.deepEqual(found[2].aliases, ['тестовая кислота']);
  assert.deepEqual(found[3].aliases, ['Ферликс', 'фоликс']);
  assert.equal(found[4].instructions, 'орошать 2 раза в день');
  assert.ok(found.every((row) => !row.form && !row.packageDose));
});

test('Помехи вокруг маркеров и сокращения не приводят к замене символов в схеме', () => {
  const lines = [
    'ю Ферликс 2таб- 1 р/день',
    '| ® \u2014 Митарон 1 таб, Зр/д рассасывать',
    '® \u2013 Сирол по 1 кап. 2 р/день в нос ] В.',
    '* Раневит по 2 кап. перед сном',
    '» \u2014 Фоликс 1 т. перед едой',
  ];
  const found = parsePrescription(lines.join('\n'));
  assert.deepEqual(found.map(({ name, form }) => [name, form]), [
    ['Ферликс', 'Таблетка'], ['Митарон', 'Таблетка'], ['Сирол', 'Капли'], ['Раневит', ''], ['Фоликс', 'Таблетка'],
  ]);
  assert.equal(found[1].instructions, '1 таб, Зр/д рассасывать');
  assert.equal(found[2].instructions, 'по 1 кап. 2 р/день в нос');
  assert.deepEqual(found.map((item) => item.source), lines);
});

test('Следы от края листа после скобок и перед частотой приема не портят название', () => {
  for (const noise of ['/', 'y', 'у']) {
    const source = '® „Витамин Х (тестовая кислота)- ' + noise;
    assert.deepEqual(parsePrescription(source), [
      { source, name: 'Витамин Х', aliases: ['тестовая кислота'], packageDose: '', form: '' },
    ]);
  }
  const source = '® \u2014 Марлин (Лютарин, Ферликс) 40mr X\n\x602 раза в день 6 дней';
  assert.deepEqual(parsePrescription(source, (name) => name === 'Ферликс'), [
    { source, name: 'Марлин', aliases: ['Лютарин', 'Ферликс'], instructions: '2 раза в день 6 дней', packageDose: '', form: '' },
  ]);
});

test('Списки ингредиентов и общие рекомендации не становятся карточками при совпадении со справочником', () => {
  const text = [
    'Назначения', 'Обильное питье (ягоды,', 'травы, фрукты)',
    'Полоскать горло раствором', 'Ферликса, Митарона по 1 ложке',
    'на 2 стакана воды', 'Полоскание раствором Нифола по 5 мл',
    'Ферликс (натощак) по 1 таблетке', '1. Лютарин 20 мг, таб.',
  ].join('\n');
  const found = parsePrescription(text, (name) => ['Ферликса', 'Митарона', 'Лютарин'].includes(name));
  assert.ok(found.every((item) => item.name === 'Лютарин' || item.name === 'Ферликс'));
  assert.equal(found.at(-1)?.name, 'Лютарин');
  assert.ok(found.every((item) => !item.aliases));
});

test('Отмена на следующей строке убирает препарат даже после схемы приема', () => {
  for (const reason of [
    'Не принимать до осмотра', 'Отменить с завтрашнего дня', 'Отмена', 'Временно прекратить:',
    'Прекратить прием до осмотра.', 'Приостановить на неделю', 'Затем отменить.',
    'До осмотра не принимать', 'С завтрашнего дня отменить', 'Прием временно приостановить',
    'Не\nпринимать', 'отме-\nнить', 'Временно не пить', 'Не рекомендован',
  ]) {
    for (const suffix of ['', '\nпо 1 таблетке утром']) {
      assert.deepEqual(parsePrescription('Лютарин таблетки 10 мг' + suffix + '\n' + reason), [], reason);
    }
  }
  assert.deepEqual(fields('1. Лютарин таблетки 10 мг\nНе принимать до осмотра\n2. Сирол капсулы 3 мг'),
    [['Сирол', 'Капсула', '3 мг']]);
});

test('Списки отмененных и противопоказанных препаратов исключаются до явного раздела назначений', () => {
  for (const heading of [
    'Отмена', 'Временно прекратить:', 'Не принимать:', 'Аллергия на препараты:',
    'Лекарственная аллергия', 'Непереносимость лекарств', 'Противопоказания:',
  ]) {
    const text = [heading, '1. Лютарин таблетки 10 мг', '2. Сирол раствор 20 мг/мл',
      'Назначения:', 'Марлин таблетки 3 мг'].join('\n');
    assert.deepEqual(fields(text), [['Марлин', 'Таблетка', '3 мг']], heading);
  }
});

test('Концентрация при переносе строки читается полностью, сомнительный знаменатель исключает дозировку', () => {
  for (const split of ['50 мг\n/5 мл', '50 мг /\n5 мл', '50мг\n/5\nмл', '50 мг\n/\n5 мл']) {
    const source = 'Сирол раствор ' + split;
    assert.deepEqual(parsePrescription(source), [{ source, name: 'Сирол', form: 'Раствор', packageDose: '50 мг/5 мл' }]);
  }
  for (const tail of ['/', '/5', '/?', '/5 ?', '/О мл', '/05 мл', '/0, 5 мл', '/кг', '|5 мл', '5 мл', '+ 5 мг']) {
    const source = 'Сирол раствор 50 мг\n' + tail;
    const [item] = parsePrescription(source);
    assert.equal(item.source, source, tail);
    assert.equal(item.packageDose, '', tail);
    assert.ok(item.caution, tail);
  }
  const second = '| ® \u2014 Сирол по 1 капсуле вечером';
  assert.deepEqual(fields('Лютарин таблетки 10 мг\n' + second),
    [['Лютарин', 'Таблетка', '10 мг'], ['Сирол', 'Капсула', '']]);
});

test('Лишний ноль, неполные и разорванные дроби требуют ручной сверки', () => {
  for (const dose of [
    '05 мг', '00,5 мг', '0, 5 мг', '0 ,5 мг', '0. 5 мг', '0 . 5 мг', '0.\n5 мг',
    ',5 мг', '.5 мг', ', 5 мг', '1/2 мг', '1..5 мг', '1.2.3 мг', '10 мг/00,1 мл',
  ]) {
    const source = 'Лютарин таблетки ' + dose;
    const [item] = parsePrescription(source);
    assert.equal(item.packageDose, '', dose);
    assert.equal(item.source, source, dose);
    assert.ok(item.caution, dose);
  }
  assert.deepEqual(fields('Сирол раствор 0,05 мг/0,5 мл'), [['Сирол', 'Раствор', '0,05 мг/0,5 мл']]);
});

test('Две позиции на одной строке получают свои исходные фрагменты, дозы и указания', () => {
  const first = '1) Лютарин таблетки 0,5 мг';
  const second = '2) Сирол капсулы 3 мг';
  const list = first + ' ' + second;
  assert.deepEqual(parsePrescription(list), [
    { source: first, name: 'Лютарин', form: 'Таблетка', packageDose: '0,5 мг' },
    { source: second, name: 'Сирол', form: 'Капсула', packageDose: '3 мг' },
  ]);
  for (const source of [list + ' отменить', 'Не принимать: ' + list, list + '\nОтмена']) {
    assert.deepEqual(parsePrescription(source), []);
  }
  const found = parsePrescription('1. Лютарин таблетки 0.5 мг по 1 таблетке утром 2. Сирол капсулы 3 мг + 10 мг');
  assert.equal(found.length, 2);
  assert.equal(found[0].instructions, 'по 1 таблетке утром');
  assert.equal(found[0].packageDose, '0.5 мг');
  assert.equal(found[1].packageDose, '');
  assert.deepEqual(fields('• Лютарин таблетки 0,5 мг • Сирол капсулы 3 мг'), fields(list));
  const merged = parsePrescription('Лютарин таблетки 0,5 мг Сирол капсулы 3 мг');
  assert.equal(merged.length, 1);
  assert.equal(merged[0].packageDose, '');
  assert.match(merged[0].caution ?? '', /несколько препаратов/u);
});
