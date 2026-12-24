export type PrescriptionItem = {
  name: string;
  form: string;
  packageDose: string;
  source: string;
  aliases?: string[];
  instructions?: string;
  caution?: string;
};

type IsKnown = (name: string) => boolean;

// Сопоставляем только названия форм. Цифры, названия препаратов и неясные единицы не исправляем.
const forms = new Map<string, string>();
for (const [label, words] of [
  ['Таблетка', 'таблетка таблетки таблеток таблетке таблетку таб табл тб tab tabs'],
  ['Капсула', 'капсула капсулы капсул капсуле капсулу капс caps'],
  ['Раствор', 'раствор раствора раств р-р sol'],
  ['Капли', 'капли капель капле каплю капл gtt'],
  ['Сироп', 'сироп сиропа сир'],
  ['Мазь или крем', 'мазь мази крем крема'],
  ['Другая форма', 'спрей спрея суппозитории суппозиторий суспензия суспензии гель геля порошок порошка'],
]) {
  for (const word of words.split(' ')) forms.set(word, label);
}

const bullet = /^(?:[|¦•*●®▪◦·«»„“”'"\x60\-\u2013\u2014\s]+|ю\s+|\(?[0-9ІIl]{1,2}\s*[.)](?!\d)\s*)/u;
const numberNoise = /^[|¦'"\x60]+\s*(?=\d)/gmu;
const prefix = /^(?:rp\.?|препарат|назначени[ея])\s*:\s*/iu;
const metadata = /(?:^|[\s:])(ф\.?\s*и\.?\s*о\.?|пациент\p{L}*|врач\p{L}*|дата|возраст|рожд\p{L}*|адрес|телефон|полис|подпись|печать|диагноз|жалобы|осмотр|анамнез|контроль|анализ\p{L}*|вес|рост|диета|клиника|кабинет)(?=$|[\s:.,])/iu;
const excluded = /(?:^|[^\p{L}])(?:аллерги\p{L}*|непереносим\p{L}*|противопоказ\p{L}*|отмен\p{L}*|исключ\p{L}*|прекра(?:т|щ)\p{L}*|приостанов\p{L}*|запрещ\p{L}*|не\s+(?:принимать|использовать|применять|продолжать|вводить|давать|пить|назнач\p{L}*|рекоменд\p{L}*))(?=$|[^\p{L}])/iu;
const stopReason = /^(?:прием\p{L}*|временно|затем|далее|срочно|немедленно|полностью|пока|больше|если|с|со|до|после|при|на|в|без|завтра|сегодня)(?:\s|$)/iu;
const notName = /^(?:по|для|на|при|из|от|до|после|мг|мл|мкг|внутрь|принимать|утром|вечером|дней|день|раза?|назначен\p{L}*|рекоменд\p{L}*|лечение|режим|курс|дозировка|форма|название|наименование|способ|рецепт|препараты|лекарства|таблица|график|если|натощак|вода|жидкость|питье|обильное|теплое|полоска\p{L}*|промыва\p{L}*|ингаляци\p{L}*|орошени\p{L}*|температура|выше|ниже)(?:\s|$)/iu;
const dosage = /^(\d{1,7}(?:[.,]\d{1,6})?)\s*(мкг|мг|г|ме|ед|mcg|mg|g|iu|%)(?:\s*\/\s*(?:(\d{1,5}(?:[.,]\d{1,4})?)\s*)?(мл|г|доз[ау]|ml|g))?(?=$|[\s,.;)+\-\u2013\u2014])/iu;
const doseMention = /\d\s*(?:мкг|мг|г|ме|ед|mcg|mg|g|iu|%)(?=$|[^\p{L}])/iu;
const direction = /(?:^|[\s,:\-\u2013\u2014])(по|принимать|прием|при|внутрь|пить|наносить|закапывать|орошать|рассасывать|растворить|впрыскивать|после|перед|утром|вечером|ежедневно|на ночь|до еды|в\/в|в\/м)(?=$|[\s\d:])/iu;
const count = /(?:^|[\s,:\-\u2013\u2014])((?:\d+(?:[.,/]\d+)?|з)\s*(?:таб(?:л|летк[еиу]|леток)?|кап(?:с|сул[ыеу]?|ли|ель)?|т|раза?|р|доз[уы]?|впрыск\p{L}*))(?=$|[\s.,:/хx×\-\u2013\u2014])/iu;
const continuation = /^(?:выше|ниже|в течение|на ночь|дней|в день|в сутки|в нос|в глаза|в уши)(?:\s|$)/iu;
const trailing = /[\s,.:;(\[\-\u2013\u2014]+$/u;

function instructionStart(text: string) {
  let start = text.length;
  for (const match of [direction.exec(text), count.exec(text)]) {
    if (match) start = Math.min(start, match.index + match[0].length - match[1].length);
  }
  return start;
}

function plausibleName(value: string) {
  return /^\p{L}[\p{L}\d +'\-]{1,99}$/u.test(value) && /\p{L}{2}/u.test(value)
    && value.split(' ').length <= 6 && !notName.test(value);
}

function findForm(line: string) {
  for (const match of line.matchAll(/[\p{L}]+(?:-[\p{L}]+)?/gu)) {
    const word = match[0].toLowerCase();
    const form = forms.get(word);
    if (form) return { form, start: match.index!, end: match.index! + word.length };
  }
}

function strength(match: RegExpExecArray | null, tail: string, form: string) {
  if (!match) return '';
  const [, amount, unit, quantity, per] = match;
  const rest = tail.replace(/^[\s.,()]+/, '');
  if ([amount, quantity].some((value) => value && (/^0\d/u.test(value) || !/[1-9]/.test(value)))) return '';
  // Не подставляем схему приема, массу тюбика или одну часть составной дозировки.
  if (dosage.test(rest) || /^(?:[/+\\|¦\u2044\u2215]|[-\u2013\u2014]\s*\d|в (?:день|сутки)|на кг|(?:раза?|и|или|либо|плюс|до)(?:\s|$))/iu.test(rest)) return '';
  if (!per && /^(?:\d+(?:[.,]\d+)?\s*)?(?:мл|ml|доз[ау])(?=$|[\s.,])/iu.test(rest)) return '';
  if (form === 'Мазь или крем' && /^[гg]$/iu.test(unit) && !per) return '';
  return amount + (unit === '%' ? '' : ' ') + unit + (per ? '/' + (quantity ? quantity + ' ' : '') + per : '');
}

function readAliases(text: string) {
  const group = /\(([^()]+)\)/u.exec(text);
  if (!group || !group.index || /(?:^|\s)\d/u.test(group[1])) return { text };
  const names = group[1].split(/[,/]|\s+или\s+/iu).map((part) => part.trim());
  if (!names.every((name) => plausibleName(name) && !findForm(name) && !direction.test(name))) return { text };
  // Единичный след от края листа после тире не должен попадать в название или дозировку.
  const tail = text.slice(group.index + group[0].length).replace(/^\s*[-\u2013\u2014]\s*[/yу](?=\s|$)/iu, '');
  const title = text.slice(0, group.index).trimEnd();
  return { text: (title + ' ' + tail.trimStart()).trimEnd(), aliases: [...new Set(names)] };
}

function directionForm(instructions: string) {
  // Сокращение «кап.» без места применения может означать и капсулу, и капли.
  const dosing = instructions.replace(/^по\s*/iu, '');
  const units = count.exec(dosing);
  if (!units || units.index !== 0) return '';
  if (/^\d+(?:[.,/]\d+)?\s*т(?=$|[.\sх×\-\u2013\u2014])/iu.test(dosing)) return 'Таблетка';
  if (/^\d+\s*кап\.?\s/iu.test(dosing) && /в\s+(?:нос|глаза|уши)(?=$|[\s.,])/iu.test(dosing)) return 'Капли';
  return findForm(units[1])?.form ?? '';
}

function parseLine(source: string, isKnown?: IsKnown): PrescriptionItem | null {
  const line = source.replace(numberNoise, '').replace(bullet, '').replace(prefix, '')
    .replace(/[ \t]+(?:[|¦]|['"\x60],?|\]\s*\p{L}?\.?)$/gmu, '').trim();
  if (!line || metadata.test(line) || excluded.test(line) || /@|полоска\p{L}*|\d{1,2}[./]\d{1,2}[./]\d{2,4}/iu.test(line)) return null;
  const boundary = instructionStart(line);
  let instructions = line.slice(boundary);
  const head = line.slice(0, boundary).replace(/[«»"„“”®™]/g, '').replace(/\s+/g, ' ').trim();
  const { text, aliases } = readAliases(head);
  const first = findForm(text);
  const body = first?.start === 0 ? text.slice(first.end).replace(/^[\s.:,]+/, '') : text;
  const marker = findForm(body);
  // Сохраняем сомнительный одиночный символ в названии витамина для ручной проверки.
  const skip = /^витамин\s+\d(?=[\s\-\u2013\u2014]|$)/iu.exec(body)?.[0].length ?? 0;
  const numeric = body.slice(skip).search(/(?:^|[\s,(:])(?:\d|[оoilз]\d)|[№#]/iu);
  const cut = Math.min(marker?.start ?? body.length, numeric < 0 ? body.length : numeric + skip);
  const name = body.slice(0, cut).replace(trailing, '').trim();
  if (!plausibleName(name)) return null;

  const form = first?.form ?? directionForm(instructions);
  const start = marker && cut === marker.start ? marker.end : cut;
  // Запятая или точка прямо перед цифрой может быть частью дроби с потерянным нулем.
  const details = body.slice(start).replace(/^(?:[\s:()]|[.,](?!\d))+/, '');
  const dose = dosage.exec(details);
  const tail = dose ? details.slice(dose[0].length) : '';
  const extraDose = doseMention.test(tail);
  const mixed = !!(first && findForm(text.slice(first.end)))
    || (extraDose && /\p{Lu}\p{Ll}+/u.test(tail));
  const value = mixed || extraDose || /\s[.,]\s*\d/u.test(text) ? '' : strength(dose, tail, form);
  // Число без указанной лекарственной формы перед частотой приема может быть разовой дозой.
  const separateDose = !first && !!value && (!!instructions || !!aliases || /[-\u2013\u2014]\s*\d/u.test(body));
  if (separateDose && dose) {
    const at = line.lastIndexOf(dose[0], boundary);
    if (at >= 0) instructions = line.slice(at);
  }
  const hasIntake = /^(?:по\s*\d|принимать|орошать|рассасывать|закапывать|наносить|впрыскивать)/iu.test(instructions)
    || count.test(instructions);
  const known = isKnown && (isKnown(name) || aliases?.some((alias) => isKnown(alias)));
  const vitamin = aliases && /^витамин\s+[а-яa-z0]\d{0,2}$/iu.test(name);
  if (!form && !value && !hasIntake && !known && !vitamin) return null;
  const unclear = !value && /\d.*(?:мкг|мг|ме|ед|mcg|mg|iu|%)(?=$|[^\p{L}])/iu.test(details);
  const caution = mixed ? 'В строке может быть несколько препаратов. Проверьте каждый отдельно.'
    : unclear ? 'Дозировка неясна. Сверьте ее с оригиналом и упаковкой.' : '';
  return {
    name, form, packageDose: separateDose ? '' : value, source,
    ...(aliases ? { aliases } : {}), ...(instructions ? { instructions } : {}),
    ...(caution ? { caution } : {}),
  };
}

function continues(source: string, next: string) {
  // Отдельно проверяем знаменатель до удаления возможных следов от края листа.
  if (/\d\s*(?:мкг|мг|г|ме|ед|mcg|mg|g|iu|%)\.?$/iu.test(source)
      && /^(?:[/+\\\u2044\u2215]|[|¦]\s*\d|(?:или|либо|плюс)\s|\d+(?:[.,]\d+)?\s*(?:мл|ml|мг|mg|мкг|mcg|%)(?=$|[\s.,]))/iu.test(next)) return true;
  if (/\/\s*(?:\d+(?:[.,]\d+)?)?$/u.test(source)
      && /^(?:\d+(?:[.,]\d+)?\s*)?(?:мл|г|доз[ау]|ml|g)(?=$|[\s.,])/iu.test(next)) return true;
  next = next.replace(numberNoise, '');
  if (next.length > 500 || bullet.test(next) || metadata.test(next) || metadata.test(source) || excluded.test(source)) return false;
  if (source.lastIndexOf('(') > source.lastIndexOf(')')) return true;
  if (/(?:в сутки|в день|дней)\.?$/iu.test(source)) return false;
  if (instructionStart(next) === 0 || continuation.test(next)) return true;
  if (instructionStart(source) < source.length) return false;
  if (/\d$/u.test(source) && /^(?:мг|мкг|ме|%|mg)(?:\s|$)/iu.test(next)) return true;
  if (!/\d\s*(?:мг|мкг|ме|%|mg)/iu.test(source) && dosage.test(next)) return true;
  const marker = findForm(next);
  if (marker?.start !== 0 || findForm(source) || !bullet.test(source)) return false;
  const after = next.slice(marker.end).replace(/^[.,\s]+/, '');
  return !after || dosage.test(after) || direction.test(after);
}

// Строка «Отменить с завтрашнего дня» относится к предыдущей позиции.
// Указание с другим названием или заголовок нового раздела не переносим назад.
function stopsPrevious(line = '') {
  const text = line.replace(bullet, '').trim();
  const command = excluded.exec(text);
  if (!command || /аллерги|непереносим|противопоказания/iu.test(command[0])) return false;
  const before = text.slice(0, command.index).trim();
  const after = text.slice(command.index + command[0].length).replace(/^[\s,]+|[\s:.!]+$/gu, '');
  return (!before || stopReason.test(before)) && (!after || stopReason.test(after));
}

function stopsSection(heading: string) {
  if (!excluded.test(heading)) return false;
  return heading.endsWith(':') || stopsPrevious(heading)
    || /^(?:(?:лекарственн\p{L}*|абсолютн\p{L}*)\s+)?(?:аллерги\p{L}*|непереносимость|противопоказания|отмен\p{L}*|запрещенн\p{L}*|исключенн\p{L}*)(?:\s+(?:на|к|лекарственн\p{L}*|препарат\p{L}*|средств\p{L}*|лекарств\p{L}*|реакци\p{L}*))*[.!]?$/iu.test(heading);
}

function positions(line: string) {
  // Отделяем только явно пронумерованные позиции, идущие подряд с начала строки.
  const marks = [...line.matchAll(/(?:^|\s)\(?([1-9]\d?)[.)]\s*(?=[«"„“]?\p{L})/gu)];
  if (marks.length < 2 || line.slice(0, marks[0].index).replace(prefix, '').trim()
      || marks.some((mark, idx) => Number(mark[1]) !== Number(marks[0][1]) + idx
        || notName.test(line.slice(mark.index! + mark[0].length)))) return [line];
  return marks.map((mark, idx) => line.slice(mark.index, marks[idx + 1]?.index).trim());
}

// Склеиваем только переносы в пометках об отмене. Числа и названия оставляем в исходном виде.
function documentLines(text: string) {
  return text.replace(/(\p{L}+)-[ \t]*\r?\n[ \t]*(\p{L}+)/gu, (original, a, b) =>
    excluded.test(a + b) ? a + b : original)
    .replace(/(^|[^\p{L}])(не)[ \t]*\r?\n[ \t]*(\p{L}+)/giu, (original, prefix, a, b) =>
      excluded.test(a + ' ' + b) ? prefix + a + ' ' + b : original)
    .split(/[\r\n]+/).map((part) => part.trim()).filter(Boolean);
}

const newSection = /^(?:назначени[ея]|рекомендации|лечение|принимать)\s*(?::|$)/iu;
const searchText = (value: string) => value.toLowerCase().replace(/[®™]/gu, '').replace(/\s+/g, ' ').trim();

// Ищем явные текстовые противоречия между листами, без подбора аналогов и медицинских выводов.
export function restrictionLookup(pages: string[]) {
  const marked: { text: string; page: number }[] = [];
  pages.forEach((text, index) => {
    let section = false;
    const lines = documentLines(text);
    lines.forEach((line, i) => {
      const heading = line.replace(bullet, '').trim();
      if (stopsSection(heading)) section = true;
      else if (newSection.test(heading)) section = false;
      if (section || excluded.test(line) || stopsPrevious(lines[i + 1])) {
        marked.push({ text: searchText(line), page: index + 1 });
      }
    });
  });
  return (values: string[]) => {
    if (!marked.length) return;
    for (const value of values) {
      const name = searchText(value);
      if (name.length < 3) continue;
      for (const line of marked) {
        for (let i = line.text.indexOf(name); i >= 0; i = line.text.indexOf(name, i + name.length)) {
          if (/[\p{L}\d-]$/u.test(line.text.slice(0, i)) || /^[\p{L}\d-]/u.test(line.text.slice(i + name.length))) continue;
          return { page: line.page, name: value };
        }
      }
    }
  };
}

export function parsePrescription(text: string, isKnown?: IsKnown): PrescriptionItem[] {
  const lines = documentLines(text)
    .flatMap((line, idx, rows) => {
      // Отмена в общей строке может относиться ко всему перечню.
      if (excluded.test(line) || stopsPrevious(rows[idx + 1])) return [line];
      return line.split(/;|\s+(?=[•●▪])/u).map((part) => part.trim()).filter(Boolean).flatMap(positions);
    });
  const items: PrescriptionItem[] = [];
  let skipSection = false;
  for (let i = 0; i < lines.length; i++) {
    let source = lines[i];
    if (source.length > 500) continue;
    const heading = source.replace(bullet, '').trim();
    if (stopsSection(heading)) skipSection = true;
    else if (newSection.test(heading)) skipSection = false;
    if (skipSection) continue;
    while (lines[i + 1] && source.length + lines[i + 1].length < 500 && continues(source, lines[i + 1])) {
      source += '\n' + lines[++i];
    }
    const item = parseLine(source, isKnown);
    if (item && stopsPrevious(lines[i + 1])) {
      if (!lines[i + 1].endsWith(':') && !/^отмена[.!]?$/iu.test(lines[i + 1])) i++;
      continue;
    }
    if (item) items.push(item);
  }
  return items;
}
