import { describe, expect, it } from 'vitest';
import { analyzeMapping, buildAthletes, guessLevel, guessMapping, learnAliases } from '../excel';
import { parseTimeOfDay } from '../compute';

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
  it('угадывает колонки по заголовкам', () => {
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

describe('автодетект колонок по значениям', () => {
  it('распознаёт колонки, даже если заголовки бессмысленные', () => {
    const weird = ['Кол1', 'Кол2', 'Кол3', 'Кол4', 'Кол5'];
    const m = analyzeMapping({ headers: weird, rows: [
      [1, 'Иванов Иван', 2010, 'ДЮСШ-1', '10:00:00'],
      [2, 'Петров Петр', 2010, 'ДЮСШ-1', '10:00:30'],
      [3, 'Сидоров Семён', 2011, 'СДЮШОР', '10:01:00'],
    ] });
    expect(m.map).toMatchObject({ bib: 0, name: 1, year: 2, team: 3, start: 4 });
  });

  it('отличает «№ п/п» от «Стартовый №»', () => {
    const m = analyzeMapping({ headers: ['№ п/п', 'Стартовый №', 'ФИО', 'Год'], rows: [
      [1, 12, 'Антонов Андрей', 2010],
      [2, 25, 'Белова Анна', 2011],
      [3, 7, 'Ветров Илья', 2010],
    ] });
    expect(m.map.bib).toBe(1);
    expect(m.map.name).toBe(2);
    expect(m.map.year).toBe(3);
    expect(m.unassigned).toContain(0); // «№ п/п» — порядковый номер, игнорируем
  });

  it('год рождения (4-значные числа) не путается с номером', () => {
    const m = analyzeMapping({ headers: ['a', 'b'], rows: [
      [1, 2008], [2, 2008], [3, 2009], [4, 2009],
    ] });
    expect(m.map.bib).toBe(0);
    expect(m.map.year).toBe(1);
  });

  it('сообщает уверенность и помечает спорные колонки', () => {
    // «Команда» и «Регион» похожи по значениям — должны быть помечены как спорные
    const m = analyzeMapping({ headers: ['№', 'ФИО', 'К', 'Р'], rows: [
      [1, 'Иванов Иван', 'ДЮСШ-1', 'ВКО'],
      [2, 'Петров Петр', 'ДЮСШ-1', 'ВКО'],
      [3, 'Сидоров Семён', 'СДЮШОР', 'Алматы'],
    ] });
    const g = m.guesses.find((x) => x.field === 'bib')!;
    expect(g.col).toBe(0);
    expect(guessLevel(g)).toBe('ok');
    expect(m.ambiguous.length).toBeGreaterThan(0);
  });

  it('learnAliases безопасен без localStorage (тестовая среда)', () => {
    expect(() => learnAliases(['a', 'b'], { bib: 0 })).not.toThrow();
  });
});

describe('разбор времени', () => {
  it('дефис как разделитель', () => {
    expect(parseTimeOfDay('10-00-30')).toBe(36030000);
  });
});
