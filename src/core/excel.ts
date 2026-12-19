import type ExcelJSType from 'exceljs';
import { aliveEvents, compute, sectionOf, fmtClock, parseTimeOfDay, penaltyText, roleName, shotsLine } from './compute';
import type { Athlete, Race, RaceEvent } from './types';

const loadExcel = async (): Promise<typeof ExcelJSType> => {
  try {
    const m: any = await import('exceljs');
    return m.default ?? m;
  } catch (e: any) {
    // Устаревшая вкладка после обновления приложения: обработчик в main.tsx перезагрузит страницу
    if (/dynamically imported module|Importing a module script failed/i.test(String(e?.message ?? e))) throw new Error('приложение обновилось, страница перезагружается — выберите файл ещё раз');
    throw e;
  }
};

export type Field = 'bib' | 'name' | 'year' | 'team' | 'region' | 'group' | 'cls' | 'start' | 'ooc';
export const FIELD_NAMES: Record<Field, string> = { bib: 'Номер', name: 'ФИО', year: 'Год рожд.', team: 'Команда', region: 'Регион / город', group: 'Забег / группа', cls: 'Пол / зачёт', start: 'Время старта', ooc: 'Вне конкурса' };
export interface Sheet { headers: string[]; rows: unknown[][] }

// ───────────────────────── Автоопределение колонок ─────────────────────────
// Два слоя: заголовок (синонимы + выученный словарь) и значения столбца (классификаторы).
// Итог = W_HEADER·заголовок + W_DATA·значения; затем поля раскладываются по разным колонкам
// так, чтобы сумма была максимальной. Без внятного заголовка уверенность ≤ W_DATA,
// поэтому «мягкие» поля (команда/регион) по одним значениям всегда попадают в «проверьте».
const W_HEADER = 0.4;
const W_DATA = 0.6;
const FLOOR = 0.28; // ниже — поле не назначаем
const AMBIGUOUS_CONF = 0.55;
const AMBIGUOUS_MARGIN = 0.15;
const ALIASES_KEY = 'col_aliases';
const ORDER: Field[] = ['bib', 'name', 'year', 'start', 'group', 'cls', 'team', 'region', 'ooc'];

const norm = (h: string) => h.toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();

// Синонимы без \b: в JS \b не работает с кириллицей
const HEADER_RX: Record<Field, [RegExp, number][]> = {
  bib: [[/п\s*\/\s*п|^пп$|порядк/, -1], [/^№|^номер|^ном\.?$|нагрудн|старт\S*\s*(№|ном)|^ст\.?\s*№|^bib|^nr\.?$|^no\.?$|^n$/, 1]],
  name: [[/фио|ф\.\s*и\.\s*о|фамил|участник|спортсмен|^name|^имя/, 1]],
  year: [[/^г\.?\s*р\.?$|^гр$|год|рожд|^year|born|^yob/, 1]],
  team: [[/команд|клуб|организ|^team|club|дюсш|школ|ведомств|обществ/, 1]],
  region: [[/регион|город|област|^обл|region|city|страна|населен/, 1]],
  ooc: [[/вне\s*конк|^в\/?к$|^ooc/, 1]],
  group: [[/групп|катег|класс|возраст|забег|^group|^cat/, 1]],
  cls: [[/^пол$|^пол\s*\/|зач[её]т|^sex|^gender/, 1]],
  start: [[/№|номер/, 0], [/старт|^start/, 1], [/время|^time/, 0.6]],
};

function loadAliases(): Record<string, Field> {
  try { return JSON.parse(globalThis.localStorage?.getItem(ALIASES_KEY) ?? '{}') ?? {}; } catch { return {}; }
}

/** Насколько заголовок похож на поле: −1…1 (−1 — точно не оно, например «№ п/п» для номера). */
export function headerScore(field: Field, header: string, aliases = loadAliases()): number {
  const h = norm(header);
  if (!h) return 0;
  const learned = aliases[h];
  if (learned) return learned === field ? 1 : 0;
  for (const [rx, s] of HEADER_RX[field]) if (rx.test(h)) return s;
  return 0;
}

/** Выучить заголовки после принятого импорта: в следующий раз такие колонки определятся сразу. */
export function learnAliases(headers: string[], map: Partial<Record<Field, number>>) {
  try {
    const ls = globalThis.localStorage;
    if (!ls) return;
    const a = loadAliases();
    for (const [f, i] of Object.entries(map) as [Field, number | undefined][]) {
      const h = i != null ? norm(headers[i] ?? '') : '';
      if (h && !/^колонка \d+$/.test(h)) a[h] = f;
    }
    ls.setItem(ALIASES_KEY, JSON.stringify(a));
  } catch { /* приватный режим, квота — не критично */ }
}

// ── классификаторы значений: доля «подходящих» непустых значений, 0…1 ──
const str = (v: unknown) => (v instanceof Date ? '' : String(v ?? '').trim());
const nonEmpty = (col: unknown[]) => col.filter((v) => v instanceof Date || str(v) !== '');
const frac = (vals: unknown[], ok: (v: unknown) => boolean) => (vals.length ? vals.filter(ok).length / vals.length : 0);
const uniqRatio = (vals: unknown[]) => (vals.length ? new Set(vals.map((v) => str(v).toLowerCase())).size / vals.length : 0);
const asInt = (v: unknown) => (typeof v === 'number' ? v : /^\d+$/.test(str(v)) ? +str(v) : NaN);
const THIS_YEAR = new Date().getFullYear();
const isYear = (v: unknown) => { if (v instanceof Date) return true; const n = asInt(v); return Number.isInteger(n) && n >= 1930 && n <= THIS_YEAR; };
const LETTERS = 'A-Za-zА-Яа-яЁёӘәҒғҚқҢңӨөҰұҮүҺһІі';
const NAME_RX = new RegExp(`^[${LETTERS}][${LETTERS}'’\\-]+(\\s+[${LETTERS}][${LETTERS}'’.\\-]*){1,3}$`);
const isName = (v: unknown) => { const s = str(v); return NAME_RX.test(s) && s !== s.toUpperCase(); };
const isText = (v: unknown) => typeof v === 'string' && new RegExp(`[${LETTERS}]`).test(v);
const TEAM_KW = /дюсш|сдюш|сш|клуб|школ|ск |^ск|фк|цоп|олимп|академ|колледж|лицей|гимназ|team|club|динамо|спартак|кайрат/i;
const REGION_KW = /^(вко|ско|зко|юко|ско|рк|кз|kz)$|област|обл\.?|район|р-н|^г\.|город|алматы|астана|нур-султан|караганд|шымкент|усть-камен|риддер|семей|павлодар|петропавл|костанай|кокшет|актоб|атырау|актау|тараз|талдык|туркест|кызылорд|жезказ|экибаст|алтай|зыряновск|россия|казахстан/i;
const OOC_RX = /^(вк|в\/к|в\.к\.?|вне конкурса|\+|да|x|х|\*|ooc)$/i;
const CLS_RX = /^(м|ж|ю|д|юн|дев|муж|жен|мал|мальчики|девочки|юноши|девушки|мужчины|женщины|юниоры|юниорки|m|w|f|men|women)\.?$/i;
/** «Юноши», «Д 15-16», «Девушки 2019 и мл.»: первое слово — пол */
const isCls = (x: unknown) => CLS_RX.test(str(x).split(/[\s,]+/)[0] ?? '');
const GROUP_RX = /^(м|ж|мж|юн|дев|мал|муж|жен|юниор|ветер|u|m|w|f)\S*\s*\d|^(мужчины|женщины|юноши|девушки|мальчики|девочки|юниоры|юниорки|ветераны)|\d{2,4}\s*[-–]\s*\d{2,4}|^[мжmwf]\s*\d{0,2}$/i;

function categorical(vals: unknown[]) {
  // текст, который повторяется (команды, регионы), но не похож на ФИО
  const rep = Math.min(1, (1 - uniqRatio(vals)) * 2);
  return frac(vals, isText) * (0.45 + 0.25 * rep) * (1 - 0.8 * frac(vals, isName));
}

const DATA_SCORERS: Record<Field, (vals: unknown[]) => number> = {
  bib: (v) => {
    const ints = frac(v, (x) => { const n = asInt(x); return Number.isInteger(n) && n >= 1 && n <= 9999; });
    return ints * (1 - frac(v, isYear)) * (uniqRatio(v) > 0.3 || v.length < 4 ? 1 : 0.5);
  },
  name: (v) => frac(v, isName) * (0.6 + 0.4 * uniqRatio(v)),
  year: (v) => frac(v, isYear),
  team: (v) => Math.min(0.85, categorical(v) + 0.3 * frac(v, (x) => TEAM_KW.test(str(x)))),
  region: (v) => Math.min(0.85, categorical(v) + 0.3 * frac(v, (x) => REGION_KW.test(str(x)))),
  group: (v) => frac(v, (x) => GROUP_RX.test(str(x)) && !isCls(x)) * (uniqRatio(v) < 0.8 || v.length < 4 ? 1 : 0.6),
  cls: (v) => (v.length && frac(v, isCls) === 1 && (uniqRatio(v) < 0.9 || v.length < 8) ? 0.85 : 0),
  start: (v) => frac(v, (x) => x instanceof Date || (typeof x === 'number' && x > 0 && x < 1) || (typeof x === 'string' && (parseTimeOfDay(x) != null || parseRel(x) != null))),
  ooc: (v) => (v.length && frac(v, (x) => OOC_RX.test(str(x))) === 1 ? 0.9 : 0),
};

/** Насколько значения столбца похожи на поле, 0…1. */
export function dataScore(field: Field, col: unknown[]): number {
  return DATA_SCORERS[field](nonEmpty(col).slice(0, 300));
}

export interface FieldGuess { field: Field; col: number; confidence: number; margin: number; header: string; sample: string; basis: 'header' | 'data' | 'both' | 'learned' }
export interface MappingResult { map: Partial<Record<Field, number>>; guesses: FieldGuess[]; ambiguous: Field[]; unassigned: number[] }

export function guessLevel(g: FieldGuess): 'ok' | 'warn' | 'bad' {
  if (g.confidence < 0.4) return 'bad';
  if (g.confidence < AMBIGUOUS_CONF || g.margin < AMBIGUOUS_MARGIN) return 'warn';
  return 'ok';
}

export function analyzeMapping(sheet: Sheet): MappingResult {
  const aliases = loadAliases();
  const { headers, rows } = sheet;
  const width = Math.max(headers.length, ...rows.map((r) => r.length), 0);
  const hasRows = rows.length > 0;
  const cols = Array.from({ length: width }, (_, c) => rows.map((r) => r[c]));
  const filled = cols.map((c) => nonEmpty(c).length > 0);
  const H: Record<string, number[]> = {}, D: Record<string, number[]> = {}, S: Record<string, number[]> = {};
  for (const f of ORDER) {
    H[f] = cols.map((_, c) => headerScore(f, headers[c] ?? '', aliases));
    D[f] = cols.map((col, c) => (filled[c] ? dataScore(f, col) : Math.max(0, H[f][c]) * 0.5)); // пустая колонка: верим заголовку наполовину
    S[f] = cols.map((_, c) => (hasRows ? W_HEADER * H[f][c] + W_DATA * D[f][c] : H[f][c]));
  }
  // Глобальная раскладка: перебор по топ-4 кандидатам каждого поля, «не назначено» тоже вариант
  const cands = ORDER.map((f) => S[f].map((s, c) => [s, c] as const).filter(([s]) => s >= FLOOR).sort((a, b) => b[0] - a[0]).slice(0, 4).map(([, c]) => c));
  let best = -1, bestPick: (number | -1)[] = [];
  const pick: (number | -1)[] = [], used = new Set<number>();
  const dfs = (i: number, sum: number) => {
    if (i === ORDER.length) { if (sum > best + 1e-9) { best = sum; bestPick = [...pick]; } return; }
    for (const c of cands[i]) {
      if (used.has(c)) continue;
      used.add(c); pick.push(c); dfs(i + 1, sum + S[ORDER[i]][c]); pick.pop(); used.delete(c);
    }
    pick.push(-1); dfs(i + 1, sum); pick.pop();
  };
  dfs(0, 0);
  const map: Partial<Record<Field, number>> = {};
  const guesses: FieldGuess[] = [];
  ORDER.forEach((f, i) => {
    const c = bestPick[i];
    if (c == null || c < 0) return;
    map[f] = c;
    const s = S[f][c];
    const otherCol = Math.max(0, ...S[f].filter((_, j) => j !== c));
    const otherField = Math.max(0, ...ORDER.filter((g) => g !== f).map((g) => S[g][c]));
    const learned = aliases[norm(headers[c] ?? '')] === f;
    const h = H[f][c] > 0, d = hasRows && filled[c] && D[f][c] >= 0.5;
    guesses.push({
      field: f, col: c,
      confidence: Math.max(0, Math.min(1, s)),
      margin: Math.max(0, s - Math.max(otherCol, otherField)),
      header: headers[c] ?? '',
      sample: (() => { const v = nonEmpty(cols[c])[0]; return v instanceof Date ? v.toISOString().slice(0, 10) : str(v); })(),
      basis: learned ? 'learned' : h && d ? 'both' : h ? 'header' : 'data',
    });
  });
  const taken = new Set(Object.values(map));
  return {
    map, guesses,
    ambiguous: guesses.filter((g) => guessLevel(g) !== 'ok').map((g) => g.field),
    unassigned: cols.map((_, c) => c).filter((c) => !taken.has(c) && (filled[c] || (headers[c] ?? '').trim() !== '')),
  };
}

/** Старый API: только по заголовкам. */
export function guessMapping(headers: string[]): Partial<Record<Field, number>> {
  return analyzeMapping({ headers, rows: [] }).map;
}

const cellVal = (v: any): unknown => {
  if (v == null) return '';
  if (typeof v === 'object') {
    if (v instanceof Date) return v;
    if ('result' in v) return v.result;
    if ('richText' in v) return v.richText.map((r: any) => r.text).join('');
    if ('text' in v) return v.text;
  }
  return v;
};

/** Таблица → заголовки + строки. Строка заголовков — та, где узнаётся больше всего полей. */
export function sheetFromGrid(all: unknown[][]): Sheet {
  const aliases = loadAliases();
  const rowFields = (r: unknown[]) => ORDER.filter((f) => r.some((c) => typeof c === 'string' && headerScore(f, c, aliases) >= 0.6)).length;
  let hi = 0, bestScore = 0;
  for (let i = 0; i < Math.min(20, all.length); i++) {
    const s = rowFields(all[i]);
    if (s > bestScore) { bestScore = s; hi = i; }
  }
  // Заголовков не нашли, а первая строка уже с числами — значит, шапки нет вовсе
  const noHeader = bestScore === 0 && (all[0] ?? []).some((c) => typeof c === 'number');
  const headers = noHeader ? [] : (all[hi] ?? []).map((c) => String(c ?? '').trim());
  const body = noHeader ? all : all.slice(hi + 1);
  const width = Math.max(headers.length, ...body.map((r) => r.length), 0);
  for (let i = 0; i < width; i++) if (!headers[i]) headers[i] = `Колонка ${i + 1}`;
  return { headers, rows: body.filter((r) => r.some((c) => c instanceof Date || String(c ?? '').trim() !== '')) };
}

export async function readSheet(file: File): Promise<Sheet> {
  const ExcelJS = await loadExcel();
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await file.arrayBuffer());
  let best: Sheet | null = null;
  for (const ws of wb.worksheets) {
    const grid: unknown[][] = [];
    for (let r = 1; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const vals: unknown[] = [];
      for (let c = 1; c <= ws.columnCount; c++) vals.push(cellVal(row.getCell(c).value));
      while (vals.length && str(vals[vals.length - 1]) === '' && !(vals[vals.length - 1] instanceof Date)) vals.pop();
      if (vals.length) grid.push(vals);
    }
    // getCell(...).value у ExcelJS для части объединения отдаёт значение главной ячейки —
    // так объединённые «Команда»/«Группа» на несколько строк разворачиваются сами (есть тест)
    const s = sheetFromGrid(grid);
    if (!best || s.rows.length > best.rows.length) best = s;
  }
  if (!best) throw new Error('в файле нет листов');
  return best;
}

/** Формат колонки старта: время суток (10:00:30) или смещение от первого старта (00:30,0 / 1:30). */
function startFormat(vals: unknown[]): 'clock' | 'rel' {
  const str = vals.filter((v) => typeof v === 'string' && v.trim()).map((v) => String(v).trim());
  if (str.some((v) => /^\d{1,2}:\d{2}[.,]\d$/.test(v))) return 'rel'; // мм:сс,д
  const two = str.filter((v) => /^\d{1,2}:\d{2}$/.test(v));
  if (two.length && two.length === str.length && Math.min(...two.map((v) => +v.split(':')[0])) < 5) return 'rel'; // 00:30 … 21:30 — это минуты
  const nums = vals.filter((v): v is number => typeof v === 'number');
  if (nums.length && Math.max(...nums) < 0.125 && !str.length) return 'rel'; // доли суток меньше 3 ч
  return 'clock';
}
function parseRel(v: unknown): number | undefined {
  if (typeof v === 'number') return v < 1 ? Math.round(v * 86400000) : undefined;
  const m = String(v ?? '').trim().match(/^(?:(\d{1,2}):)?(\d{1,2}):(\d{2})(?:[.,](\d))?$/);
  if (!m) return undefined;
  return ((+(m[1] ?? 0) * 60 + +m[2]) * 60 + +m[3]) * 1000 + +(m[4] ?? 0) * 100;
}

export interface Built { athletes: Athlete[]; errors: string[]; relativeStart: boolean; waves: number }

export function buildAthletes(sheet: Sheet, map: Partial<Record<Field, number>>, defaultGroup = 'Общая'): Built {
  const errors: string[] = [];
  const athletes: Athlete[] = [];
  const get = (r: unknown[], f: Field) => (map[f] != null ? r[map[f]!] : undefined);
  const rel = map.start != null && startFormat(sheet.rows.map((r) => get(r, 'start'))) === 'rel';
  const hasGroups = map.group != null && sheet.rows.some((r) => String(get(r, 'group') ?? '').trim());
  // Если групп нет, а нумерация начинается заново — это отдельные забеги (свои номера и свой старт).
  let wave = 1, prevBib = 0;
  const seen = new Set<string>();
  sheet.rows.forEach((r, i) => {
    const bib = Number(String(get(r, 'bib') ?? '').replace(/\D/g, ''));
    const name = String(get(r, 'name') ?? '').trim();
    if (!bib && !name) return;
    if (!bib) { errors.push(`Строка ${i + 1}: нет номера (${name})`); return; }
    if (!hasGroups && bib <= prevBib) wave++;
    prevBib = bib;
    const group = hasGroups ? String(get(r, 'group') ?? '').trim() || defaultGroup : `Забег ${wave}`;
    const key = `${group}#${bib}`;
    if (seen.has(key)) { errors.push(`Номер ${bib} повторяется в «${group}»`); return; }
    seen.add(key);
    const raw = get(r, 'start');
    const start = rel ? parseRel(raw) : parseTimeOfDay(raw);
    if (map.start != null && raw !== '' && raw != null && start == null) errors.push(`№${bib}: не понял время старта «${String(raw)}»`);
    const y = get(r, 'year');
    const team = String(get(r, 'team') ?? '').trim() || String(get(r, 'region') ?? '').trim();
    athletes.push({
      bib, name: name || `№${bib}`,
      year: y instanceof Date ? String(y.getFullYear()) : String(y ?? '').trim() || undefined,
      team: team || undefined,
      group,
      cls: String(get(r, 'cls') ?? '').trim() || undefined,
      startMs: start,
      ooc: map.ooc != null && !!String(get(r, 'ooc') ?? '').trim() ? true : undefined,
    });
  });
  // Забегам без названия — подпись по годам рождения
  if (!hasGroups && wave > 1) {
    const rename = new Map<string, string>();
    for (let w = 1; w <= wave; w++) {
      const ys = athletes.filter((a) => a.group === `Забег ${w}`).map((a) => +String(a.year)).filter((x) => x > 1900);
      if (ys.length) { const lo = Math.min(...ys), hi = Math.max(...ys); rename.set(`Забег ${w}`, `Забег ${w} (${lo === hi ? lo : `${lo}–${hi}`} г.р.)`); }
    }
    athletes.forEach((a) => { a.group = rename.get(a.group) ?? a.group; });
  }
  if (!hasGroups && wave === 1) athletes.forEach((a) => { a.group = defaultGroup; });
  return { athletes, errors, relativeStart: rel, waves: hasGroups ? new Set(athletes.map((a) => a.group)).size : wave };
}

const download = (buf: ArrayBuffer, name: string) => {
  const url = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
};

export async function downloadTemplate() {
  const ExcelJS = await loadExcel();
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Стартовый протокол');
  ws.addRow(['Номер', 'ФИО', 'Год рожд.', 'Команда', 'Группа', 'Пол', 'Время старта']);
  ws.addRow([1, 'Иванов Иван', 2010, 'ДЮСШ-1', 'М 14-15', 'Юноши', '10:00:00']);
  ws.addRow([2, 'Петрова Анна', 2011, 'ДЮСШ-2', 'Ж 14-15', 'Девушки', '10:00:30']);
  ws.getRow(1).font = { bold: true };
  ws.columns.forEach((c, i) => (c.width = [8, 28, 10, 18, 12, 10, 14][i]));
  download(await wb.xlsx.writeBuffer() as ArrayBuffer, 'шаблон_стартового_протокола.xlsx');
}

const dayFrac = (ms: number) => ms / 86400000;
const TYPE_NAME = { ski: 'лыжная гонка', laps: 'биатлон, штрафные круги', time: 'биатлон, штрафное время' };

export async function exportProtocol(race: Race, events: RaceEvent[], approved = false) {
  const ExcelJS = await loadExcel();
  const c = compute(race, events);
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Протокол', { pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  const stages = race.type === 'ski' ? 0 : race.stages;
  const cols = ['Место', '№', 'ФИО', 'Г.р.', 'Команда', ...(stages ? ['Стрельба', 'Промахи'] : []), ...(race.type === 'laps' ? ['Штр. круги'] : []), ...(race.type !== 'ski' ? ['Штраф'] : []), 'Результат', 'Отставание', 'Примечание'];
  const stamp = new Date();
  const title = (t: string, size = 12, bold = false) => { const r = ws.addRow([t]); r.font = { size, bold }; ws.mergeCells(r.number, 1, r.number, cols.length); };
  title(race.name, 16, true);
  title(`${race.place} · ${race.date.split('-').reverse().join('.')} · ${TYPE_NAME[race.type]}${stages ? `, рубежей: ${stages}` : ''}`);
  title(`${approved ? 'УТВЕРЖДЁН' : 'ПРОЕКТ'} · сформирован ${stamp.toLocaleString('ru-RU')} · приложение «Судья. Биатлон»`, 10);
  ws.addRow([]);
  for (const g of c.groups) {
    const gr = ws.addRow([g]);
    gr.font = { bold: true, size: 13 };
    ws.mergeCells(gr.number, 1, gr.number, cols.length);
    const h = ws.addRow(cols);
    h.font = { bold: true };
    h.eachCell((cell) => { cell.border = { bottom: { style: 'medium' } }; cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE9ECEF' } }; });
    for (const r of c.rows.filter((x) => sectionOf(x.a) === g)) {
      const res = r.status === 'OK' ? (r.total != null ? dayFrac(r.total) : 'нет старта') : r.status === 'RUN' ? 'на трассе' : r.status;
      const row = ws.addRow([
        r.a.ooc ? 'ВК' : r.place ?? '', r.a.bib, r.a.name, r.a.year ?? '', r.a.team ?? '',
        ...(stages ? [shotsLine(r), r.misses] : []),
        ...(race.type === 'laps' ? [r.laps] : []),
        ...(race.type !== 'ski' ? [r.penaltyMs ? dayFrac(r.penaltyMs) : ''] : []),
        res, r.gap ? dayFrac(r.gap) : '', r.flags.join('; '),
      ]);
      const fmt = race.rounding === 'sec' ? '[h]:mm:ss' : '[h]:mm:ss.0';
      const ri = cols.indexOf('Результат') + 1, gi = cols.indexOf('Отставание') + 1, pi = cols.indexOf('Штраф') + 1;
      row.getCell(ri).numFmt = fmt; row.getCell(gi).numFmt = '+' + fmt; if (pi) row.getCell(pi).numFmt = '[m]:ss';
      if (r.flags.length) row.getCell(cols.length).font = { color: { argb: 'FFB00020' } };
    }
    ws.addRow([]);
  }
  ws.addRow([]);
  ws.addRow(['Главный судья', '', '______________________']);
  ws.addRow(['Главный секретарь', '', '______________________']);
  const widths: Record<string, number> = { 'Место': 7, '№': 6, 'ФИО': 28, 'Г.р.': 7, 'Команда': 18, 'Стрельба': 11, 'Промахи': 9, 'Штр. круги': 10, 'Штраф': 9, 'Результат': 12, 'Отставание': 12, 'Примечание': 40 };
  cols.forEach((n, i) => (ws.getColumn(i + 1).width = widths[n]));

  // Журнал: все события и правки — аргумент при протесте
  const log = wb.addWorksheet('Журнал');
  log.addRow(['Время записи', 'Судья', 'Роль', 'Тип', '№', 'Данные', 'Статус', 'ID', 'Исправляет']);
  log.getRow(1).font = { bold: true };
  const alive = new Set(aliveEvents(events).map((e) => e.id));
  [...events].sort((a, b) => a.capturedAt + a.clockOffset - (b.capturedAt + b.clockOffset)).forEach((e) => {
    const p = e.payload;
    const data = e.type === 'finish' ? `финиш ${fmtClock(p.t!)}` : e.type === 'shot' ? `рубеж ${p.stage}: ${p.misses} пр.` : e.type === 'penalty' ? penaltyText(e) : e.type === 'status' ? `${p.status}${p.reason ? ' — ' + p.reason : ''}` : e.type === 'start' ? `старт ${p.group ?? 'всех'} ${fmtClock(p.t!)}` : `отмена${p.reason ? ' — ' + p.reason : ''}`;
    const wave = e.type !== 'start' && e.type !== 'void' && p.group ? ` · ${p.group}${p.auto ? ' (забег определён автоматически)' : ''}` : '';
    log.addRow([fmtClock(e.capturedAt + e.clockOffset), e.judge || e.deviceId.slice(0, 6), roleName(e.role), e.type, e.bib ?? '', data + wave, e.type === 'void' ? '' : alive.has(e.id) ? 'действует' : 'отменено', e.id, e.supersedes ?? '']);
  });
  [14, 16, 16, 9, 6, 30, 11, 38, 38].forEach((w, i) => (log.getColumn(i + 1).width = w));

  const p2 = (n: number) => String(n).padStart(2, '0');
  const fname = `${race.date}_${race.name.replace(/[^\p{L}\p{N}]+/gu, '_').slice(0, 40)}_${approved ? 'утв' : 'проект'}_${p2(stamp.getHours())}${p2(stamp.getMinutes())}.xlsx`;
  download(await wb.xlsx.writeBuffer() as ArrayBuffer, fname);
}
