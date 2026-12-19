import { describe, expect, it } from 'vitest';
import { compute, dayStart } from '../compute';
import { WaveIndex } from '../resolve';
import type { Race, RaceEvent } from '../types';

const d0 = dayStart('2026-12-20');
const T1 = d0 + 10 * 3600000; // 10:00 — забег 1
const T2 = T1 + 30 * 60000; // 10:30 — забег 2
const T3 = T1 + 60 * 60000; // 11:00 — забег 3
const MIN = 60000;

/** три забега, в каждом номера 1 и 2; общий старт забега кнопкой СТАРТ */
const race = (p: Partial<Race> = {}): Race => ({
  id: 'T', name: 't', place: '', date: '2026-12-20', type: 'time', startMode: 'mass', stages: 2, penaltySec: 60, missedLapSec: 60, rounding: 'tenth', updatedAt: 0, relativeStart: true,
  athletes: ['З1', 'З2', 'З3'].flatMap((g) => [{ bib: 1, name: `A-${g}`, group: g }, { bib: 2, name: `B-${g}`, group: g }]), ...p,
});
let n = 0;
const ev = (type: RaceEvent['type'], bib: number | null, payload: RaceEvent['payload'], at?: number, supersedes: string | null = null): RaceEvent =>
  ({ id: 'r' + n++, raceId: 'T', deviceId: 'd', judge: '', role: type === 'shot' ? 'shooting' : 'finish', type, bib, payload, capturedAt: at ?? payload.t ?? 0, clockOffset: 0, supersedes });
const start = (g: string, t: number) => ev('start', null, { t, group: g });

describe('автоопределение забега по номеру', () => {
  it('пример Антона: №1 из 1-го финишировал, из 2-го на трассе, 3-й не стартовал → финиш за 2-м', () => {
    const evs = [start('З1', T1), start('З2', T2), ev('finish', 1, { t: T1 + 20 * MIN, group: 'З1' })];
    const r = new WaveIndex(race(), evs).resolve(1, T2 + 22 * MIN, 'finish');
    expect(r.mode).toBe('auto');
    expect(r.a?.group).toBe('З2');
    expect(r.cands.map((c) => c.state)).toEqual(['run', 'done', 'wait']);
  });

  it('два №1 на трассе одновременно — не угадываем, вероятный первым', () => {
    const evs = [start('З1', T1), start('З2', T2)];
    const r = new WaveIndex(race(), evs).resolve(1, T2 + 5 * MIN, 'finish');
    expect(r.mode).toBe('manual');
    expect(r.a).toBeNull();
    expect(r.best?.group).toBe('З1'); // без статистики — кто дольше на трассе
  });

  it('вероятный по типичному времени: уже финишировали за ~20 мин', () => {
    const evs = [start('З1', T1), start('З2', T2),
      ev('finish', 2, { t: T1 + 20 * MIN, group: 'З1' }), ev('finish', 2, { t: T2 + 21 * MIN, group: 'З2' })];
    // в 10:50 №1 забега 1 на трассе 50 мин, забега 2 — 20 мин: типично 20
    const r = new WaveIndex(race(), evs).resolve(1, T1 + 50 * MIN, 'finish');
    expect(r.mode).toBe('manual');
    expect(r.best?.group).toBe('З2');
  });

  it('старт забега не дошёл до телефона — никого на трассе, ручной выбор', () => {
    const evs = [start('З1', T1), ev('finish', 1, { t: T1 + 20 * MIN, group: 'З1' })];
    const r = new WaveIndex(race(), evs).resolve(1, T2 + 22 * MIN, 'finish');
    expect(r.mode).toBe('manual');
    expect(r.best).toBeNull();
  });

  it('DNF/DNS выбывают из кандидатов', () => {
    const evs = [start('З1', T1), start('З2', T2), ev('status', 1, { status: 'DNF', group: 'З1' }, T1 + 10 * MIN)];
    const r = new WaveIndex(race(), evs).resolve(1, T2 + 10 * MIN, 'finish');
    expect(r.mode).toBe('auto');
    expect(r.a?.group).toBe('З2');
  });

  it('стрельбище: прошедший все рубежи не кандидат', () => {
    const evs = [start('З1', T1), start('З2', T2),
      ev('shot', 1, { stage: 1, misses: 0, group: 'З1' }, T1 + 7 * MIN), ev('shot', 1, { stage: 2, misses: 1, group: 'З1' }, T1 + 15 * MIN)];
    const r = new WaveIndex(race(), evs).resolve(1, T2 + 7 * MIN, 'shot');
    expect(r.mode).toBe('auto');
    expect(r.a?.group).toBe('З2');
  });

  it('раздельный старт: участник своего забега ещё не ушёл со старта', () => {
    const rc = race({ startMode: 'individual', athletes: [
      { bib: 1, name: 'A', group: 'З1', startMs: 30000 }, { bib: 5, name: 'X', group: 'З1', startMs: 150000 },
      { bib: 5, name: 'Y', group: 'З2', startMs: 30000 },
    ] });
    // забег 2 стартовал позже, но №5 забега 1 уходит через 2 мин после первого
    const evs = [start('З1', T1), start('З2', T1 + 60000)];
    const r = new WaveIndex(rc, evs).resolve(5, T1 + 90000, 'shot');
    expect(r.a?.group).toBe('З2');
  });

  it('записи без забега разбираются по журналу: финиши трёх №1 по очереди', () => {
    const evs = [start('З1', T1), start('З2', T2), start('З3', T3),
      ev('finish', 1, { t: T1 + 20 * MIN }), ev('finish', 1, { t: T2 + 21 * MIN }), ev('finish', 1, { t: T3 + 19 * MIN })];
    const c = compute(race({ type: 'ski' }), evs);
    const tot = (g: string) => c.rows.find((x) => x.a.bib === 1 && x.a.group === g)!.total;
    expect([tot('З1'), tot('З2'), tot('З3')]).toEqual([20 * MIN, 21 * MIN, 19 * MIN]);
    expect(c.problems.filter((p) => p.level === 'error')).toHaveLength(0);
  });

  it('неразобранная запись уходит главному с кнопками забегов', () => {
    const evs = [start('З1', T1), start('З2', T2), ev('finish', 1, { t: T2 + 5 * MIN })];
    const c = compute(race({ type: 'ski' }), evs);
    const p = c.problems.find((x) => x.key.startsWith('amb'))!;
    expect(p.wave?.groups).toEqual(['З1', 'З2', 'З3']);
  });

  it('явный выбор судьи главнее автоматики', () => {
    const evs = [start('З1', T1), start('З2', T2), ev('finish', 1, { t: T2 + 22 * MIN, group: 'З1' })];
    const c = compute(race({ type: 'ski' }), evs);
    expect(c.rows.find((x) => x.a.bib === 1 && x.a.group === 'З1')!.finishT).toBe(T2 + 22 * MIN);
  });

  it('автоприсвоение, опровергнутое полным журналом, — ошибка главному', () => {
    // телефон финиша не знал о финише №1 забега 1 (не синхронизировалось) и записал авто в З1
    const evs = [start('З1', T1), start('З2', T2),
      ev('finish', 1, { t: T1 + 20 * MIN, group: 'З1' }, T1 + 20 * MIN),
      ev('finish', 1, { t: T2 + 22 * MIN, group: 'З1', auto: true })];
    const c = compute(race({ type: 'ski' }), evs);
    const p = c.problems.find((x) => x.key.startsWith('wv'))!;
    expect(p.level).toBe('error');
    expect(p.text).toContain('З2');
  });

  it('подтверждённое автоприсвоение проблем не даёт', () => {
    const evs = [start('З1', T1), start('З2', T2), ev('finish', 1, { t: T1 + 20 * MIN, group: 'З1' }), ev('finish', 1, { t: T2 + 22 * MIN, group: 'З2', auto: true })];
    expect(compute(race({ type: 'ski' }), evs).problems).toHaveLength(0);
  });

  it('подозрительно рано: предупреждение', () => {
    const evs = [start('З1', T1), start('З2', T2),
      ...[1, 2].flatMap((b) => [ev('finish', b, { t: T1 + 20 * MIN, group: 'З1' })]),
      ev('finish', 2, { t: T2 + 21 * MIN, group: 'З2' })];
    // №1 забега 1 уже финишировал; №1 забега 3 стартовал 2 мин назад
    const evs2 = [...evs, ev('finish', 1, { t: T1 + 21 * MIN, group: 'З1' }), start('З3', T3)];
    const r = new WaveIndex(race(), evs2).resolve(1, T3 + 2 * MIN, 'finish');
    expect(r.mode).toBe('manual'); // З2 и З3 оба на трассе
    const r2 = new WaveIndex(race(), [...evs2, ev('status', 1, { status: 'DNF', group: 'З2' }, T3)]).resolve(1, T3 + 2 * MIN, 'finish');
    expect(r2.a?.group).toBe('З3');
    expect(r2.warn).toContain('рано');
  });
});
