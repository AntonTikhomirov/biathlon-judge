import type { Race, RaceEvent } from './types';

/**
 * Забег «на ходу»: нажатый СТАРТ и, если судья уже остановил, — запись «стоп».
 * Несколько групп с одним общим СТАРТом (кнопка «все группы») — один забег с group = null.
 * Стоп забега = запись type 'close' { t, group }; group = null останавливает все забеги.
 * Отменяется как любая запись (void), после этого секундомер снова идёт.
 */
export interface WaveRun {
  /** группа СТАРТа (null — общий старт всех) */
  group: string | null;
  /** группы протокола, которые бегут от этого СТАРТа */
  groups: string[];
  start: RaceEvent;
  close: RaceEvent | null;
}

const latestBy = (arr: RaceEvent[]) => arr.reduce<RaceEvent | undefined>((b, e) => (!b || e.payload.t! >= b.payload.t! ? e : b), undefined);

/** alive — уже без отменённых записей (aliveEvents) */
export function waveRuns(race: Race, alive: RaceEvent[]): WaveRun[] {
  const starts = alive.filter((e) => e.type === 'start');
  const closes = alive.filter((e) => e.type === 'close');
  const groups = [...new Set(race.athletes.map((a) => a.group))];
  const anchorOf = (g: string) => latestBy(starts.filter((s) => s.payload.group === g)) ?? latestBy(starts.filter((s) => !s.payload.group));
  const byStart = new Map<string, WaveRun>();
  for (const g of groups) {
    const st = anchorOf(g);
    if (!st) continue;
    const w = byStart.get(st.id);
    if (w) { w.groups.push(g); continue; }
    byStart.set(st.id, { group: st.payload.group ?? null, groups: [g], start: st, close: null });
  }
  // протокол пуст, а СТАРТ нажат — всё равно показываем секундомер
  if (!groups.length) { const st = latestBy(starts); if (st) byStart.set(st.id, { group: st.payload.group ?? null, groups: [], start: st, close: null }); }
  const runs = [...byStart.values()];
  for (const w of runs) {
    w.close = latestBy(closes.filter((c) => c.payload.t! >= w.start.payload.t! && (c.payload.group == null || c.payload.group === w.group))) ?? null;
  }
  return runs.sort((a, b) => a.start.payload.t! - b.start.payload.t!);
}

/** когда остановлен забег этой группы протокола (null — ещё идёт или не стартовал) */
export function closedAt(runs: WaveRun[], group: string): number | null {
  const w = runs.find((x) => x.groups.includes(group));
  return w?.close?.payload.t ?? null;
}

export const waveName = (w: WaveRun) => w.group ?? (w.groups.length > 1 ? 'все группы' : w.groups[0] ?? 'гонка');
