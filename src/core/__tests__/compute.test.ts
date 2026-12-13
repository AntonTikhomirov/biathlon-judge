import { describe, expect, it } from 'vitest';
import { compute, dayStart, parseTimeOfDay } from '../compute';
import type { Race, RaceEvent } from '../types';

const race = (p: Partial<Race> = {}): Race => ({ id: 'T', name: 't', place: '', date: '2026-12-20', type: 'time', startMode: 'individual', stages: 2, penaltySec: 60, missedLapSec: 60, rounding: 'tenth', updatedAt: 0,
  athletes: [{ bib: 1, name: 'A', group: 'G', startMs: 36000000 }, { bib: 2, name: 'B', group: 'G', startMs: 36030000 }], ...p });
let n = 0;
const ev = (type: RaceEvent['type'], bib: number | null, payload: RaceEvent['payload'], supersedes: string | null = null, deviceId = 'd'): RaceEvent =>
  ({ id: 'e' + n++, raceId: 'T', deviceId, judge: '', role: 'finish', type, bib, payload, capturedAt: n, clockOffset: 0, supersedes });
const d0 = dayStart('2026-12-20');

describe('compute', () => {
  it('штрафное время и места', () => {
    const r = compute(race(), [
      ev('shot', 1, { stage: 1, misses: 1 }), ev('shot', 1, { stage: 2, misses: 0 }),
      ev('shot', 2, { stage: 1, misses: 0 }), ev('shot', 2, { stage: 2, misses: 0 }),
      ev('finish', 1, { t: d0 + 36000000 + 600000 }), ev('finish', 2, { t: d0 + 36030000 + 630000 }),
    ]);
    const a = r.rows.find((x) => x.a.bib === 1)!, b = r.rows.find((x) => x.a.bib === 2)!;
    expect(a.total).toBe(660000);
    expect(b.total).toBe(630000);
    expect(b.place).toBe(1);
    expect(a.gap).toBe(30000);
  });
  it('отмена и переприсвоение номера', () => {
    const m = ev('finish', null, { t: d0 + 36600000 });
    const fix = ev('finish', 1, { t: m.payload.t }, m.id);
    const r = compute(race({ type: 'ski' }), [m, fix]);
    expect(r.unassigned).toHaveLength(0);
    expect(r.rows[0].total).toBe(600000);
    const r2 = compute(race({ type: 'ski' }), [m, fix, ev('void', 1, {}, fix.id)]);
    expect(r2.unassigned).toHaveLength(1);
  });
  it('расхождение промахов и недобег штрафного круга', () => {
    const r = compute(race({ type: 'laps', stages: 1 }), [
      ev('shot', 1, { stage: 1, misses: 2 }, null, 'x'), ev('shot', 1, { stage: 1, misses: 3 }, null, 'y'),
      ev('penalty', 2, { stage: 1, laps: 1 }), ev('shot', 2, { stage: 1, misses: 3 }),
      ev('finish', 2, { t: d0 + 36030000 + 600000 }),
    ]);
    expect(r.problems.some((p) => p.key.startsWith('shc') && p.bib === 1)).toBe(true);
    expect(r.rows.find((x) => x.a.bib === 2)!.total).toBe(600000 + 120000);
  });
  it('дубль финиша и неизвестный номер', () => {
    const r = compute(race({ type: 'ski' }), [ev('finish', 1, { t: d0 + 36600000 }), ev('finish', 1, { t: d0 + 36700000 }), ev('finish', 99, { t: d0 + 36700000 })]);
    expect(r.problems.filter((p) => p.level === 'error')).toHaveLength(2);
  });
  it('время из Excel', () => {
    expect(parseTimeOfDay('10:00:30')).toBe(36030000);
    expect(parseTimeOfDay(0.5)).toBe(43200000);
    expect(parseTimeOfDay('9.05')).toBe(32700000);
  });
});

describe('единое стартовое время', () => {
  it('раздельный старт считается от нажатия СТАРТ плюс интервал протокола', () => {
    const T0 = d0 + 36000000 + 2500; // стартёр нажал на 2,5 с позже протокольного 10:00:00
    const r = compute(race({ type: 'ski' }), [
      { ...ev('start', null, { t: T0, group: null }), role: 'start' },
      ev('finish', 2, { t: T0 + 30000 + 600000 }),
    ]);
    expect(r.rows.find((x) => x.a.bib === 2)!.total).toBe(600000);
  });
  it('без нажатия СТАРТ — время по протоколу', () => {
    const r = compute(race({ type: 'ski' }), [ev('finish', 1, { t: d0 + 36000000 + 500000 })]);
    expect(r.rows.find((x) => x.a.bib === 1)!.total).toBe(500000);
  });
});

describe('одинаковые номера в разных забегах', () => {
  const r2 = (): Race => race({ type: 'ski', relativeStart: true, athletes: [
    { bib: 1, name: 'A1', group: 'W1', startMs: 30000 }, { bib: 1, name: 'B1', group: 'W2', startMs: 30000 },
  ] });
  it('финиш относится к забегу, стартовавшему последним', () => {
    const T1 = d0 + 36000000, T2 = T1 + 3600000;
    const r = compute(r2(), [
      ev('start', null, { t: T1, group: 'W1' }), ev('start', null, { t: T2, group: 'W2' }),
      ev('finish', 1, { t: T1 + 600000 }), ev('finish', 1, { t: T2 + 700000 }),
    ]);
    expect(r.rows.find((x) => x.a.group === 'W1')!.total).toBe(600000);
    expect(r.rows.find((x) => x.a.group === 'W2')!.total).toBe(700000);
    expect(r.problems.filter((p) => p.level === 'error')).toHaveLength(0);
  });
  it('без стартов номер неоднозначен, но явный забег решает', () => {
    const r = compute(r2(), [ev('finish', 1, { t: d0 + 1 }), ev('finish', 1, { t: d0 + 2, group: 'W2' })]);
    expect(r.problems.some((p) => p.key.startsWith('amb'))).toBe(true);
    expect(r.rows.find((x) => x.a.group === 'W2')!.flags).toContain('ждём нажатия СТАРТ');
  });
});

describe('штрафной круг: отметки проездов', () => {
  it('каждая отметка = один круг, сумма сверяется с промахами после финиша', () => {
    const fin = d0 + 36000000 + 600000;
    const base = [ev('shot', 1, { stage: 1, misses: 2 }), ev('shot', 1, { stage: 2, misses: 1 })];
    const pass = () => ev('penalty', 1, {});
    const ok = compute(race({ type: 'laps' }), [...base, pass(), pass(), pass(), ev('finish', 1, { t: fin })]).rows[0];
    expect(ok.laps).toBe(3);
    expect(ok.total).toBe(600000);
    expect(ok.flags).toHaveLength(0);
    const short = compute(race({ type: 'laps' }), [...base, pass(), pass(), ev('finish', 1, { t: fin })]).rows[0];
    expect(short.total).toBe(600000 + 60000);
    expect(short.flags.join()).toContain('недобег');
    const onCourse = compute(race({ type: 'laps' }), [...base, pass()]).rows[0];
    expect(onCourse.flags).toHaveLength(0);
    const extra = compute(race({ type: 'laps' }), [...base, pass(), pass(), pass(), pass(), ev('finish', 1, { t: fin })]).rows[0];
    expect(extra.flags.join()).toContain('кругов 4');
  });
  it('удалённая отметка не считается', () => {
    const p = ev('penalty', 1, {});
    const r = compute(race({ type: 'laps' }), [p, ev('penalty', 1, {}), ev('void', 1, {}, p.id)]).rows[0];
    expect(r.laps).toBe(1);
  });
});

describe('двойной СТАРТ', () => {
  it('считаем от последнего и показываем главному', () => {
    const s1 = { ...ev('start', null, { t: d0 + 36000000 }), role: 'start' as const };
    const s2 = { ...ev('start', null, { t: d0 + 36001000 }), role: 'chief' as const };
    const r = compute(race({ type: 'ski', startMode: 'mass' }), [s1, s2, ev('finish', 1, { t: d0 + 36601000 })]);
    expect(r.rows.find((x) => x.a.bib === 1)!.total).toBe(600000);
    const p = r.problems.find((x) => x.key.startsWith('dups'))!;
    expect(p.eventIds).toEqual([s1.id, s2.id]);
    const after = compute(race({ type: 'ski', startMode: 'mass' }), [s1, s2, ev('void', null, {}, s1.id)]);
    expect(after.problems.some((x) => x.key.startsWith('dups'))).toBe(false);
  });
});
