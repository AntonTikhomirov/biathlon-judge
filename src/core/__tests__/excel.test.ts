import { describe, expect, it } from 'vitest';
import { buildAthletes, guessMapping } from '../excel';

// Формат как у реальных протоколов: группы пустые, нумерация заново в каждом забеге,
// старт — интервал «мм:сс,д», колонка «Вне конкурса».
const headers = ['Группа', 'Номер', 'Фамилия Имя', 'Год рожд.', 'Разряд', 'Регион/город', 'Команда', 'Старт', 'Вне конкурса'];
const rows = [
  ['', 1, 'Иванов А', 2015, '1р', 'ВКО', 'СДЮШОР', '00:30,0', ''],
  ['', 2, 'Петров Б', 2014, '1р', 'ВКО', '', '01:00,0', 'ВК'],
  ['', 1, 'Сидоров В', 2011, '1р', 'ВКО', 'ДЮСШ', '00:30,0', ''],
  ['', 2, 'Козлов Г', 2012, '1р', 'ВКО', 'ДЮСШ', '01:00,0', ''],
];

describe('импорт стартового протокола', () => {
  it('угадывает колонки', () => {
    const m = guessMapping(headers);
    expect(m).toMatchObject({ group: 0, bib: 1, name: 2, year: 3, region: 5, team: 6, start: 7, ooc: 8 });
  });
  it('забеги по сбросу нумерации, интервалы старта, ВК', () => {
    const r = buildAthletes({ headers, rows }, guessMapping(headers));
    expect(r.errors).toEqual([]);
    expect(r.athletes).toHaveLength(4);
    expect(r.waves).toBe(2);
    expect(r.relativeStart).toBe(true);
    expect(r.athletes[0].startMs).toBe(30000);
    expect(r.athletes[1].ooc).toBe(true);
    expect(r.athletes[1].team).toBe('ВКО'); // команды нет — подставлен регион
    expect(r.athletes[0].group).toBe('Забег 1 (2014–2015 г.р.)');
    expect(r.athletes[2].group).toBe('Забег 2 (2011–2012 г.р.)');
  });
  it('время суток остаётся временем суток', () => {
    const h = ['Номер', 'ФИО', 'Старт'];
    const r = buildAthletes({ headers: h, rows: [[1, 'А', '10:00:00'], [2, 'Б', '10:00:30']] }, guessMapping(h));
    expect(r.relativeStart).toBe(false);
    expect(r.athletes[1].startMs).toBe(36030000);
  });
});
