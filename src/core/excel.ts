import type ExcelJSType from 'exceljs';
import { aliveEvents, compute, fmtClock, parseTimeOfDay, roleName, shotsLine } from './compute';
import type { Athlete, Race, RaceEvent } from './types';

const loadExcel = async (): Promise<typeof ExcelJSType> => ((await import('exceljs')) as any).default ?? (await import('exceljs'));

export type Field = 'bib' | 'name' | 'year' | 'team' | 'group' | 'start';
export const FIELD_NAMES: Record<Field, string> = { bib: 'Номер', name: 'ФИО', year: 'Год рожд.', team: 'Команда', group: 'Группа', start: 'Время старта' };
const GUESS: Record<Field, RegExp> = {
  bib: /^(№|ном|ст\.?\s*№|bib|nr|no\b|n$)/i,
  name: /(фио|фамил|участник|спортсмен|name|ф\.и\.о)/i,
  year: /(г\.?\s*р|год|рожд|year|born)/i,
  team: /(команд|клуб|регион|город|организ|team|club|ДЮСШ)/i,
  group: /(групп|катег|класс|возраст|group|cat)/i,
  start: /(старт|start|время)/i,
};

export interface Sheet { headers: string[]; rows: unknown[][] }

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

export async function readSheet(file: File): Promise<Sheet> {
  const ExcelJS = await loadExcel();
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await file.arrayBuffer());
  const ws = wb.worksheets[0];
  const all: unknown[][] = [];
  ws.eachRow({ includeEmpty: false }, (row) => {
    const vals = (row.values as any[]).slice(1).map(cellVal);
    all.push(vals);
  });
  // строка заголовков — первая из первых 15, где угадывается ≥2 поля
  let hi = 0, bestScore = -1;
  for (let i = 0; i < Math.min(15, all.length); i++) {
    const score = (Object.keys(GUESS) as Field[]).filter((f) => all[i].some((c) => GUESS[f].test(String(c ?? '').trim()))).length;
    if (score > bestScore) { bestScore = score; hi = i; }
  }
  const headers = (all[hi] ?? []).map((c) => String(c ?? '').trim());
  const width = Math.max(headers.length, ...all.slice(hi + 1).map((r) => r.length));
  while (headers.length < width) headers.push(`Колонка ${headers.length + 1}`);
  return { headers, rows: all.slice(hi + 1).filter((r) => r.some((c) => String(c ?? '').trim() !== '')) };
}

export function guessMapping(headers: string[]): Partial<Record<Field, number>> {
  const m: Partial<Record<Field, number>> = {};
  const used = new Set<number>();
  (['bib', 'name', 'year', 'group', 'team', 'start'] as Field[]).forEach((f) => {
    const i = headers.findIndex((h, j) => !used.has(j) && GUESS[f].test(h));
    if (i >= 0) { m[f] = i; used.add(i); }
  });
  return m;
}

export function buildAthletes(sheet: Sheet, map: Partial<Record<Field, number>>, defaultGroup = 'Общая'): { athletes: Athlete[]; errors: string[] } {
  const errors: string[] = [];
  const athletes: Athlete[] = [];
  const seen = new Set<number>();
  sheet.rows.forEach((r, i) => {
    const get = (f: Field) => (map[f] != null ? r[map[f]!] : undefined);
    const bib = Number(String(get('bib') ?? '').replace(/\D/g, ''));
    const name = String(get('name') ?? '').trim();
    if (!bib && !name) return;
    if (!bib) { errors.push(`Строка ${i + 1}: нет номера (${name})`); return; }
    if (seen.has(bib)) { errors.push(`Номер ${bib} повторяется`); return; }
    seen.add(bib);
    const start = parseTimeOfDay(get('start'));
    if (map.start != null && get('start') !== '' && start == null) errors.push(`№${bib}: не понял время старта «${String(get('start'))}»`);
    const y = get('year');
    athletes.push({
      bib, name: name || `№${bib}`,
      year: y instanceof Date ? String(y.getFullYear()) : String(y ?? '').trim() || undefined,
      team: String(get('team') ?? '').trim() || undefined,
      group: String(get('group') ?? '').trim() || defaultGroup,
      startMs: start,
    });
  });
  athletes.sort((a, b) => a.bib - b.bib);
  return { athletes, errors };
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
  ws.addRow(['Номер', 'ФИО', 'Год рожд.', 'Команда', 'Группа', 'Время старта']);
  ws.addRow([1, 'Иванов Иван', 2010, 'ДЮСШ-1', 'М 14-15', '10:00:00']);
  ws.addRow([2, 'Петрова Анна', 2011, 'ДЮСШ-2', 'Ж 14-15', '10:00:30']);
  ws.getRow(1).font = { bold: true };
  ws.columns.forEach((c, i) => (c.width = [8, 28, 10, 18, 12, 14][i]));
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
  const cols = ['Место', '№', 'ФИО', 'Г.р.', 'Команда', ...(stages ? ['Стрельба', 'Промахи'] : []), ...(race.type !== 'ski' ? ['Штраф'] : []), 'Результат', 'Отставание', 'Примечание'];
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
    for (const r of c.rows.filter((x) => (x.a.group || '—') === g)) {
      const res = r.status === 'OK' ? (r.total != null ? dayFrac(r.total) : 'нет старта') : r.status === 'RUN' ? 'на трассе' : r.status;
      const row = ws.addRow([
        r.place ?? '', r.a.bib, r.a.name, r.a.year ?? '', r.a.team ?? '',
        ...(stages ? [shotsLine(r), r.misses] : []),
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
  const widths: Record<string, number> = { 'Место': 7, '№': 6, 'ФИО': 28, 'Г.р.': 7, 'Команда': 18, 'Стрельба': 11, 'Промахи': 9, 'Штраф': 9, 'Результат': 12, 'Отставание': 12, 'Примечание': 40 };
  cols.forEach((n, i) => (ws.getColumn(i + 1).width = widths[n]));

  // Журнал: все события и правки — аргумент при протесте
  const log = wb.addWorksheet('Журнал');
  log.addRow(['Время записи', 'Судья', 'Роль', 'Тип', '№', 'Данные', 'Статус', 'ID', 'Исправляет']);
  log.getRow(1).font = { bold: true };
  const alive = new Set(aliveEvents(events).map((e) => e.id));
  [...events].sort((a, b) => a.capturedAt + a.clockOffset - (b.capturedAt + b.clockOffset)).forEach((e) => {
    const p = e.payload;
    const data = e.type === 'finish' ? `финиш ${fmtClock(p.t!)}` : e.type === 'shot' ? `рубеж ${p.stage}: ${p.misses} пр.` : e.type === 'penalty' ? `рубеж ${p.stage}: ${p.laps} кр.` : e.type === 'status' ? `${p.status}${p.reason ? ' — ' + p.reason : ''}` : e.type === 'start' ? `старт ${p.group ?? 'всех'} ${fmtClock(p.t!)}` : `отмена${p.reason ? ' — ' + p.reason : ''}`;
    log.addRow([fmtClock(e.capturedAt + e.clockOffset), e.judge || e.deviceId.slice(0, 6), roleName(e.role), e.type, e.bib ?? '', data, e.type === 'void' ? '' : alive.has(e.id) ? 'действует' : 'отменено', e.id, e.supersedes ?? '']);
  });
  [14, 16, 16, 9, 6, 30, 11, 38, 38].forEach((w, i) => (log.getColumn(i + 1).width = w));

  const p2 = (n: number) => String(n).padStart(2, '0');
  const fname = `${race.date}_${race.name.replace(/[^\p{L}\p{N}]+/gu, '_').slice(0, 40)}_${approved ? 'утв' : 'проект'}_${p2(stamp.getHours())}${p2(stamp.getMinutes())}.xlsx`;
  download(await wb.xlsx.writeBuffer() as ArrayBuffer, fname);
}
