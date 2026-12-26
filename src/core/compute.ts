import type { Athlete, Race, RaceEvent, Status } from './types';
import { closedAt, waveRuns } from './waves';

export function aliveEvents(events: RaceEvent[]): RaceEvent[] {
  const bySup = new Map<string, RaceEvent[]>();
  for (const e of events) if (e.supersedes) {
    const a = bySup.get(e.supersedes) ?? [];
    a.push(e);
    bySup.set(e.supersedes, a);
  }
  const memo = new Map<string, boolean>();
  const alive = (e: RaceEvent, depth = 0): boolean => {
    const m = memo.get(e.id);
    if (m !== undefined) return m;
    if (depth > 50) return true;
    const killers = bySup.get(e.id) ?? [];
    const r = !killers.some((k) => alive(k, depth + 1));
    memo.set(e.id, r);
    return r;
  };
  return events.filter((e) => e.type !== 'void' && alive(e));
}

export const pad = (n: number, l = 2) => String(n).padStart(l, '0');

/** время суток HH:MM:SS.d по местному времени */
export function fmtClock(t: number, tenths = true): string {
  const d = new Date(t);
  const s = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  return tenths ? `${s}.${Math.floor(d.getMilliseconds() / 100)}` : s;
}

/** длительность: m:ss.d или h:mm:ss.d */
export function fmtDur(ms: number | null | undefined, tenths = true): string {
  if (ms == null || !isFinite(ms)) return '';
  const neg = ms < 0;
  ms = Math.abs(ms);
  const tot = Math.floor(ms / 100);
  const d = tot % 10;
  const s = Math.floor(tot / 10) % 60;
  const m = Math.floor(tot / 600) % 60;
  const h = Math.floor(tot / 36000);
  const core = h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
  return (neg ? '−' : '') + core + (tenths ? `.${d}` : '');
}

/** '10:00:30' | '10:00' | число долей суток (Excel) → мс от полуночи */
export function parseTimeOfDay(v: unknown): number | undefined {
  if (v == null || v === '') return undefined;
  if (typeof v === 'number') {
    if (v < 1) return Math.round(v * 86400000);
    return undefined;
  }
  if (v instanceof Date) {
    return ((v.getUTCHours() * 60 + v.getUTCMinutes()) * 60 + v.getUTCSeconds()) * 1000;
  }
  const m = String(v).trim().match(/^(\d{1,2})[:.-](\d{2})(?:[:.-](\d{2}))?(?:[.,](\d))?$/);
  if (!m) return undefined;
  return ((+m[1] * 60 + +m[2]) * 60 + +(m[3] ?? 0)) * 1000 + +(m[4] ?? 0) * 100;
}

export function dayStart(date: string): number {
  return new Date(`${date}T00:00:00`).getTime();
}

export const akey = (a: Athlete) => `${a.group}#${a.bib}`;
export const eventTime = (e: RaceEvent) => e.payload.t ?? e.capturedAt + e.clockOffset;

/**
 * Участник по номеру. Номера могут повторяться в разных забегах: тогда берём
 * забег из события (судья выбрал), иначе — забег, стартовавший последним до момента записи.
 */
export function pickAthlete(race: Race, aliveStarts: RaceEvent[], bib: number, group: string | null | undefined, t: number): { a: Athlete | null; cands: Athlete[] } {
  const cands = race.athletes.filter((x) => x.bib === bib);
  if (cands.length <= 1) return { a: cands[0] ?? null, cands };
  if (group) { const g = cands.find((x) => x.group === group); if (g) return { a: g, cands }; }
  let best: Athlete | null = null, bestT = -Infinity;
  for (const c of cands) {
    for (const st of aliveStarts) if (st.payload.group === c.group && st.payload.t! <= t && st.payload.t! > bestT) { bestT = st.payload.t!; best = c; }
  }
  return { a: best, cands };
}

export interface ResultRow {
  a: Athlete;
  status: Status | 'RUN';
  startT: number | null;
  finishT: number | null;
  shots: (number | null)[];
  /** штрафные круги: сколько раз судья отметил проезд номера (сумма всех отметок) */
  laps: number;
  misses: number;
  penaltyMs: number;
  total: number | null;
  /** забег остановлен судьёй (кнопка «Стоп»): RUN тогда значит «нет финиша» */
  closedT: number | null;
  place: number | null;
  gap: number | null;
  flags: string[];
}

export interface Problem {
  key: string;
  level: 'error' | 'warn';
  bib: number | null;
  ak?: string;
  text: string;
  eventIds: string[];
}

export interface Computed {
  rows: ResultRow[];
  groups: string[];
  problems: Problem[];
  unassigned: RaceEvent[];
}

function latest<T extends RaceEvent>(arr: T[]): T | undefined {
  return arr.reduce<T | undefined>((b, e) => (!b || e.capturedAt + e.clockOffset >= b.capturedAt + b.clockOffset ? e : b), undefined);
}

/** Раздел протокола: забег, а при заданном зачёте — «забег · зачёт». Места считаются внутри раздела. */
export function sectionOf(a: Athlete): string {
  const g = a.group || '—';
  return a.cls ? `${g} · ${a.cls}` : g;
}

export function compute(race: Race, events: RaceEvent[]): Computed {
  const ev = aliveEvents(events);
  const problems: Problem[] = [];
  const finishes = new Map<string, RaceEvent[]>();
  const unassigned: RaceEvent[] = [];
  const shots = new Map<string, RaceEvent[]>();
  const pens = new Map<string, RaceEvent[]>();
  const statuses = new Map<string, RaceEvent[]>();
  const starts: RaceEvent[] = ev.filter((e) => e.type === 'start');

  for (const e of ev) {
    if (e.type === 'start' || e.type === 'close') continue;
    if (e.bib == null) {
      if (e.type === 'finish') unassigned.push(e);
      continue;
    }
    const { a: who, cands } = pickAthlete(race, starts, e.bib, e.payload.group, eventTime(e));
    if (!who) {
      problems.push(cands.length
        ? { key: 'amb' + e.id, level: 'error', bib: e.bib, text: `Номер ${e.bib} есть в нескольких забегах (${cands.map((c) => c.group).join(', ')}), непонятно чей (${roleName(e.role)})`, eventIds: [e.id] }
        : { key: 'unk' + e.id, level: 'error', bib: e.bib, text: `Номер ${e.bib} нет в стартовом протоколе (${roleName(e.role)})`, eventIds: [e.id] });
      continue;
    }
    const k = akey(who);
    const push = (m: Map<string, RaceEvent[]>, kk: string) => { const a = m.get(kk) ?? []; a.push(e); m.set(kk, a); };
    if (e.type === 'finish') push(finishes, k);
    else if (e.type === 'shot') push(shots, `${k}:${e.payload.stage}`);
    else if (e.type === 'penalty') push(pens, k);
    else if (e.type === 'status') push(statuses, k);
  }
  unassigned.sort((a, b) => (a.payload.t ?? 0) - (b.payload.t ?? 0));
  for (const u of unassigned) problems.push({ key: 'ua' + u.id, level: 'warn', bib: null, text: `Финишная отметка ${fmtClock(u.payload.t!)} без номера`, eventIds: [u.id] });

  // Несколько действующих СТАРТов одной группы (стартёр и главный, повторное нажатие):
  // считаем от последнего, но показываем главному — пусть отменит лишний
  const startsBy = new Map<string, RaceEvent[]>();
  for (const s of starts) startsBy.set(s.payload.group ?? '', [...(startsBy.get(s.payload.group ?? '') ?? []), s]);
  for (const [g, arr] of startsBy) {
    if (arr.length < 2) continue;
    const sorted = [...arr].sort((x, y) => x.payload.t! - y.payload.t!);
    problems.push({ key: 'dups' + g, level: 'warn', bib: null, text: `СТАРТ${g ? ` «${g}»` : ''} нажат ${arr.length} раза (${sorted.map((x) => `${fmtClock(x.payload.t!)} — ${roleName(x.role)}`).join(', ')}). Считаем от последнего; лишний отмените.`, eventIds: sorted.map((x) => x.id) });
  }

  const d0 = dayStart(race.date);
  // Ноль гонки: нажатие СТАРТ (судья на старте или главный). Для раздельного старта
  // остальным прибавляется интервал по протоколу относительно первого в группе/гонке.
  const anchorFor = (group: string) => latest(starts.filter((s) => s.payload.group === group)) ?? latest(starts.filter((s) => !s.payload.group));
  const firstMs = (group: string | null) => Math.min(...race.athletes.filter((a) => (group == null || a.group === group) && a.startMs != null).map((a) => a.startMs!));
  const startFor = (a: Athlete): number | null => {
    const anc = anchorFor(a.group);
    if (race.startMode === 'individual') {
      if (a.startMs == null) return null;
      if (!anc) return race.relativeStart ? null : d0 + a.startMs; // старта ещё не нажимали — по протоколу
      return anc.payload.t! + (a.startMs - firstMs(anc.payload.group ?? null));
    }
    return anc?.payload.t ?? null;
  };

  const stages = race.type === 'ski' ? 0 : race.stages;
  const runs = waveRuns(race, ev);
  const rows: ResultRow[] = race.athletes.map((a) => {
    const flags: string[] = [];
    const k = akey(a);
    const st = latest(statuses.get(k) ?? []);
    const fin = (finishes.get(k) ?? []).sort((x, y) => x.payload.t! - y.payload.t!);
    if (fin.length > 1) {
      problems.push({ key: 'dupf' + k, level: 'error', bib: a.bib, ak: k, text: `№${a.bib}: ${fin.length} финишные отметки (${fin.map((f) => fmtClock(f.payload.t!)).join(', ')})`, eventIds: fin.map((f) => f.id) });
      flags.push('два финиша');
    }
    const finishT = fin.length ? fin[0].payload.t! : null;
    const shotArr: (number | null)[] = [];
    for (let s = 1; s <= stages; s++) {
      const sh = shots.get(`${k}:${s}`) ?? [];
      const vals = new Set(sh.map((x) => x.payload.misses));
      if (vals.size > 1) {
        problems.push({ key: `shc${k}:${s}`, level: 'error', bib: a.bib, ak: k, text: `№${a.bib}, рубеж ${s}: разные промахи (${[...vals].join(' и ')})`, eventIds: sh.map((x) => x.id) });
        flags.push(`рубеж ${s}: расхождение`);
      }
      shotArr.push(sh.length ? latest(sh)!.payload.misses! : null);
    }
    // Каждая отметка судьи на штрафном круге = один проезд (старые записи «рубеж: N кругов» считаются как N)
    const lapsDone = (pens.get(k) ?? []).reduce((t, e) => t + (e.payload.laps ?? 1), 0);
    const misses = shotArr.reduce<number>((t, x) => t + (x ?? 0), 0);
    let penaltyMs = 0;
    if (race.type === 'time') penaltyMs = misses * race.penaltySec * 1000;
    if (race.type === 'laps' && finishT) {
      // сверяем только после финиша: пока спортсмен на трассе, круги ещё набираются
      if (lapsDone < misses) { penaltyMs += (misses - lapsDone) * race.missedLapSec * 1000; flags.push(`недобег штрафных кругов: ${misses - lapsDone} (кругов ${lapsDone}, промахов ${misses})`); }
      if (lapsDone > misses) flags.push(`кругов ${lapsDone}, а промахов ${misses}`);
    }
    let status: ResultRow['status'] = st && st.payload.status !== 'OK' ? st.payload.status! : finishT ? 'OK' : 'RUN';
    const startT = startFor(a);
    let total: number | null = null;
    if (status === 'OK' && finishT) {
      if (startT == null) flags.push(race.relativeStart ? 'ждём нажатия СТАРТ' : 'нет времени старта');
      else {
        const net = finishT - startT;
        if (net <= 0) flags.push('финиш раньше старта');
        const q = race.rounding === 'sec' ? 1000 : 100;
        total = Math.floor((net + penaltyMs) / q) * q;
      }
      const missing = shotArr.map((x, i) => (x == null ? i + 1 : 0)).filter(Boolean);
      if (missing.length) flags.push(`нет стрельбы: рубеж ${missing.join(', ')}`);
    }
    if (status === 'OK' && flags.length) {
      const fl = flags.filter((f) => !f.startsWith('два финиша') && !f.includes('расхождение'));
      if (fl.length) problems.push({ key: 'fl' + k, level: 'warn', bib: a.bib, ak: k, text: `№${a.bib} ${a.name}: ${fl.join('; ')}`, eventIds: [] });
    }
    if (status === 'RUN' && !finishT) status = 'RUN';
    const closedT = closedAt(runs, a.group);
    if (closedT != null && status === 'RUN') {
      flags.push('нет финиша, забег остановлен');
      problems.push({ key: 'cl' + k, level: 'warn', bib: a.bib, ak: k, text: `№${a.bib} ${a.name}: забег остановлен в ${fmtClock(closedT, false)}, а финиша нет. Присвойте отметку без номера или поставьте DNF/DNS`, eventIds: [] });
    }
    if (closedT != null && finishT != null && finishT > closedT) {
      flags.push('финиш после остановки забега');
      problems.push({ key: 'clf' + k, level: 'warn', bib: a.bib, ak: k, text: `№${a.bib} ${a.name}: финиш ${fmtClock(finishT)} позже остановки забега (${fmtClock(closedT, false)}). Проверьте номер`, eventIds: fin.map((f) => f.id) });
    }
    return { a, status, startT, finishT, shots: shotArr, laps: lapsDone, misses, penaltyMs, total, closedT, place: null, gap: null, flags };
  });

  const groups = [...new Set(race.athletes.map(sectionOf))];
  const order = { OK: 0, RUN: 1, DNF: 2, DNS: 3, DSQ: 4 } as const;
  for (const g of groups) {
    const gr = rows.filter((r) => sectionOf(r.a) === g);
    gr.sort((x, y) => order[x.status] - order[y.status] || (x.total ?? Infinity) - (y.total ?? Infinity) || x.a.bib - y.a.bib);
    const best = gr.find((r) => r.total != null && !r.a.ooc)?.total ?? null;
    let place = 0, prev: number | null = null, n = 0;
    for (const r of gr) {
      if (r.total == null) continue;
      if (r.a.ooc) { r.gap = best != null ? r.total - best : null; continue; }
      n++;
      if (r.total !== prev) place = n;
      prev = r.total;
      r.place = place;
      r.gap = best != null ? r.total - best : null;
    }
  }
  rows.sort((x, y) => groups.indexOf(sectionOf(x.a)) - groups.indexOf(sectionOf(y.a)) || order[x.status] - order[y.status] || (x.total ?? Infinity) - (y.total ?? Infinity) || x.a.bib - y.a.bib);
  return { rows, groups, problems, unassigned };
}

export function roleName(r: string): string {
  return ({ start: 'старт', finish: 'финиш', shooting: 'стрельбище', penalty: 'штрафной круг', chief: 'главный судья' } as Record<string, string>)[r] ?? r;
}

/** Текст записи для журналов */
export function penaltyText(e: RaceEvent): string {
  return e.payload.stage != null && e.payload.laps != null ? `рубеж ${e.payload.stage}: ${e.payload.laps} кр.` : 'проезд штрафного круга';
}

export function shotsLine(r: ResultRow): string {
  return r.shots.map((x) => (x == null ? '·' : String(x))).join('+');
}
