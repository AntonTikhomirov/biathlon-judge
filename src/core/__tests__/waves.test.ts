import { describe, expect, it } from 'vitest';
import { aliveEvents, compute } from '../compute';
import { closedAt, waveRuns } from '../waves';
import type { Race, RaceEvent } from '../types';

const race: Race = { id: 'T', name: 't', place: '', date: '2026-12-20', type: 'ski', startMode: 'mass', stages: 0, penaltySec: 0, missedLapSec: 0, rounding: 'tenth', updatedAt: 0,
  athletes: [{ bib: 1, name: 'A', group: 'З1' }, { bib: 2, name: 'B', group: 'З1' }, { bib: 1, name: 'C', group: 'З2' }] };
let n = 0;
const ev = (type: RaceEvent['type'], bib: number | null, payload: RaceEvent['payload'], supersedes: string | null = null): RaceEvent =>
  ({ id: 'e' + n++, raceId: 'T', deviceId: 'd', judge: '', role: 'finish', type, bib, payload, capturedAt: n, clockOffset: 0, supersedes });

describe('стоп забега', () => {
  const s1 = ev('start', null, { t: 1000, group: 'З1' });
  const s2 = ev('start', null, { t: 500000, group: 'З2' });
  const f1 = ev('finish', 1, { t: 300000, group: 'З1' });
  const c1 = ev('close', null, { t: 400000, group: 'З1' });

  it('забеги по СТАРТам, стоп относится только к своему забегу', () => {
    const runs = waveRuns(race, aliveEvents([s1, s2, f1, c1]));
    expect(runs.map((w) => w.group)).toEqual(['З1', 'З2']);
    expect(runs[0].close?.id).toBe(c1.id);
    expect(runs[1].close).toBeNull();
    expect(closedAt(runs, 'З2')).toBeNull();
  });

  it('стоп раньше СТАРТа (прошлая попытка) не считается', () => {
    const late = ev('start', null, { t: 450000, group: 'З1' });
    const runs = waveRuns(race, aliveEvents([s1, c1, late]));
    expect(runs[0].start.id).toBe(late.id);
    expect(runs[0].close).toBeNull();
  });

  it('общий СТАРТ и общий стоп', () => {
    const s = ev('start', null, { t: 1000, group: null });
    const c = ev('close', null, { t: 9000, group: null });
    const runs = waveRuns(race, aliveEvents([s, c]));
    expect(runs).toHaveLength(1);
    expect(runs[0].groups).toEqual(['З1', 'З2']);
    expect(runs[0].close?.id).toBe(c.id);
  });

  it('без финиша после стопа — предупреждение; отмена стопа его снимает', () => {
    const r = compute(race, [s1, s2, f1, c1]);
    const b = r.rows.find((x) => x.a.name === 'B')!;
    expect(b.status).toBe('RUN');
    expect(b.closedT).toBe(400000);
    expect(r.problems.some((p) => p.key === 'clЗ1#2')).toBe(true);
    expect(r.rows.find((x) => x.a.name === 'A')!.status).toBe('OK');
    expect(r.rows.find((x) => x.a.name === 'C')!.closedT).toBeNull();
    const r2 = compute(race, [s1, s2, f1, c1, ev('void', null, {}, c1.id)]);
    expect(r2.rows.find((x) => x.a.name === 'B')!.closedT).toBeNull();
    expect(r2.problems.some((p) => p.key.startsWith('cl'))).toBe(false);
  });

  it('финиш после стопа помечается', () => {
    const late = ev('finish', 2, { t: 450000, group: 'З1' });
    const r = compute(race, [s1, s2, f1, c1, late]);
    expect(r.problems.some((p) => p.key === 'clfЗ1#2')).toBe(true);
  });
});
