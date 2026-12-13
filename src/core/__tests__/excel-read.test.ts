import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { analyzeMapping, buildAthletes, guessLevel, readSheet } from '../excel';

const fileOf = async (wb: ExcelJS.Workbook) => {
  const buf = (await wb.xlsx.writeBuffer()) as ArrayBuffer;
  return { arrayBuffer: async () => buf } as unknown as File;
};

describe('чтение xlsx', () => {
  it('шапка с названием, объединённые ячейки, лист с данными не первый', async () => {
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet('Титул').addRow(['Первенство области']);
    const ws = wb.addWorksheet('Протокол');
    ws.addRow(['Первенство ВКО по биатлону']);
    ws.mergeCells(1, 1, 1, 5);
    ws.addRow([]);
    ws.addRow(['№ п/п', 'Ст. №', 'Фамилия, имя', 'Г.р.', 'Команда']);
    ws.addRow([1, 12, 'Иванов Иван', 2012, 'ДЮСШ-1']);
    ws.addRow([2, 15, 'Петров Пётр', 2012, '']);
    ws.addRow([3, 21, 'Сидоров Семён', 2013, '']);
    ws.mergeCells(4, 5, 6, 5); // команда объединена на три строки
    const s = await readSheet(await fileOf(wb));
    expect(s.headers[1]).toBe('Ст. №');
    expect(s.rows).toHaveLength(3);
    const m = analyzeMapping(s);
    expect(m.map).toMatchObject({ bib: 1, name: 2, year: 3, team: 4 });
    expect(m.unassigned).toContain(0);
    const r = buildAthletes(s, m.map);
    expect(r.athletes.map((a) => a.team)).toEqual(['ДЮСШ-1', 'ДЮСШ-1', 'ДЮСШ-1']);
  });

  it('файл без строки заголовков', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('1');
    ws.addRow([1, 'Иванов Иван', 2010, '00:30,0']);
    ws.addRow([2, 'Петров Пётр', 2011, '01:00,0']);
    ws.addRow([3, 'Сидоров Семён', 2010, '01:30,0']);
    const s = await readSheet(await fileOf(wb));
    expect(s.rows).toHaveLength(3);
    expect(analyzeMapping(s).map).toMatchObject({ bib: 0, name: 1, year: 2, start: 3 });
  });
});

describe('реальный формат протокола (забеги, интервалы, ВК)', () => {
  it('заголовки + значения дают ту же раскладку, что и раньше, и уверенно', () => {
    const headers = ['Группа', 'Номер', 'Фамилия Имя', 'Год рожд.', 'Разряд', 'Регион/город', 'Команда', 'Старт', 'Вне конкурса'];
    const rows = [
      ['', 1, 'Иванов А', 2015, '1р', 'ВКО', 'СДЮШОР', '00:30,0', ''],
      ['', 2, 'Петров Б', 2014, '1р', 'ВКО', '', '01:00,0', 'ВК'],
      ['', 1, 'Сидоров В', 2011, '1р', 'ВКО', 'ДЮСШ', '00:30,0', ''],
      ['', 2, 'Козлов Г', 2012, '1р', 'ВКО', 'ДЮСШ', '01:00,0', ''],
    ];
    const m = analyzeMapping({ headers, rows });
    expect(m.map).toMatchObject({ bib: 1, name: 2, year: 3, region: 5, team: 6, start: 7, ooc: 8 });
    for (const f of ['bib', 'name', 'year', 'start'] as const) expect(guessLevel(m.guesses.find((g) => g.field === f)!)).toBe('ok');
    expect(m.unassigned).toContain(4); // «Разряд»
  });
});
