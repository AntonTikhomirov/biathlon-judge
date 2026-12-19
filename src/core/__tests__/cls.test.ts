import { describe, expect, it } from 'vitest';
import { compute, dayStart } from '../compute';
import { analyzeMapping, buildAthletes } from '../excel';
import type { Race, RaceEvent } from '../types';

const d0 = dayStart('2026-12-20');
let n = 0;
const fin = (bib: number, sec: number): RaceEvent =>
  ({ id: 'e' + n++, raceId: 'T', deviceId: 'd', judge: '', role: 'finish', type: 'finish', bib, payload: { t: d0 + 36000000 + sec * 1000 }, capturedAt: n, clockOffset: 0, supersedes: null });

describe('зачёт по полу внутри забега', () => {
  it('места считаются отдельно для юношей и девушек одного забега', () => {
    const race: Race = { id: 'T', name: 't', place: '', date: '2026-12-20', type: 'ski', startMode: 'individual', stages: 0, penaltySec: 60, missedLapSec: 60, rounding: 'tenth', updatedAt: 0,
      athletes: [
        { bib: 1, name: 'Ю1', group: 'Забег 1', cls: 'Юноши', startMs: 36000000 },
        { bib: 2, name: 'Ю2', group: 'Забег 1', cls: 'Юноши', startMs: 36000000 },
        { bib: 3, name: 'Д1', group: 'Забег 1', cls: 'Девушки', startMs: 36000000 },
        { bib: 4, name: 'Д2', group: 'Забег 1', cls: 'Девушки', startMs: 36000000 },
        { bib: 9, name: 'X', group: 'Забег 2', startMs: 36000000 },
      ] };
    const r = compute(race, [fin(3, 500), fin(1, 510), fin(4, 520), fin(2, 530)]);
    expect(r.groups).toEqual(['Забег 1 · Юноши', 'Забег 1 · Девушки', 'Забег 2']);
    const p = (name: string) => r.rows.find((x) => x.a.name === name)!;
    expect([p('Ю1').place, p('Ю2').place, p('Д1').place, p('Д2').place]).toEqual([1, 2, 1, 2]);
    expect(p('Ю2').gap).toBe(20000);
  });

  it('импорт находит колонку «Пол» и не путает её с забегом', () => {
    const headers = ['Номер', 'ФИО', 'Год рожд.', 'Команда', 'Пол', 'Время старта'];
    const rows = [
      [1, 'Иванов Иван', 2015, 'СДЮШОР', 'Юноши', '00:20,0'],
      [2, 'Петрова Анна', 2015, 'СДЮШОР', 'Девушки', '00:40,0'],
      [1, 'Сидоров Семён', 2013, 'СДЮШОР', 'Юноши', '00:20,0'],
      [2, 'Козлова Вера', 2013, 'СДЮШОР', 'Девушки', '00:40,0'],
    ];
    const m = analyzeMapping({ headers, rows });
    expect(m.map.cls).toBe(4);
    expect(m.map.group).toBeUndefined();
    const b = buildAthletes({ headers, rows }, m.map);
    expect(b.waves).toBe(2);
    expect(b.athletes.map((a) => a.cls)).toEqual(['Юноши', 'Девушки', 'Юноши', 'Девушки']);
  });

  it('колонка М/Ж без заголовка определяется как пол, а не как забег', () => {
    const headers = ['Колонка 1', 'Колонка 2', 'Колонка 3', 'Колонка 4'];
    const rows = [[1, 'Иванов Иван', 2015, 'М'], [2, 'Петрова Анна', 2015, 'Ж'], [3, 'Сидоров Семён', 2014, 'М'], [4, 'Козлова Вера', 2014, 'Ж']];
    const m = analyzeMapping({ headers, rows });
    expect(m.map.cls).toBe(3);
    expect(m.map.group).toBeUndefined();
  });

  it('пол с возрастом («Девушки 09-10») — зачёт, а не забег', () => {
    const headers = ['Номер', 'ФИО', 'Год рожд.', 'Забег', 'Пол', 'Время старта'];
    const rows = [
      [1, 'Иванова Анна', 2010, 'Забег 5 (2010–2014 г.р.)', 'Девушки 09-10', '00:20,0'],
      [2, 'Петрова Вера', 2011, 'Забег 5 (2010–2014 г.р.)', 'Девушки 11-12', '00:40,0'],
      [3, 'Сидорова Ольга', 2012, 'Забег 5 (2010–2014 г.р.)', 'Девушки 11-12', '01:00,0'],
      [4, 'Козлов Глеб', 2013, 'Забег 5 (2010–2014 г.р.)', 'Юноши 13-14', '01:20,0'],
    ];
    const m = analyzeMapping({ headers, rows });
    expect(m.map).toMatchObject({ group: 3, cls: 4 });
    expect(m.guesses.find((g) => g.field === 'cls')!.confidence).toBeGreaterThan(0.8);
  });
});
