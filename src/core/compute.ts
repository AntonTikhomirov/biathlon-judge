import type { Athlete, Race, RaceEvent, Status } from './types';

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
  const m = String(v).trim().match(/^(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?(?:[.,](\d))?$/);
  if (!m) return undefined;
  return ((+m[1] * 60 + +m[2]) * 60 + +(m[3] ?? 0)) * 1000 + +(m[4] ?? 0) * 100;
}

export function dayStart(date: string): number {
  return new Date(`${date}T00:00:00`).getTime();
}

export interface ResultRow {
  a: Athlete;
  status: Status | 'RUN';
  startT: number | null;
  finishT: number | null;
  shots: (number | null)[];
  laps: (number | null)[];
  misses: number;
  penaltyMs: number;
  total: number | null;
  place: number | null;
  gap: number | null;
  flags: string[];
}

export interface Problem {
  key: string;
  level: 'error' | 'warn';
  bib: number | null;
  text: string;
  eventIds: string[];
}

export interface Computed {
  rows: ResultRow[];
  groups: string[];
  problems: Problem[];
  unassigned: RaceEvent[];
  finishedBibs: Set<number>;
}

function latest<T extends RaceEvent>(arr: T[]): T | undefined {
  return arr.reduce<T | undefined>((b, e) => (!b || e.capturedAt + e.clockOffset >= b.capturedAt + b.clockOffset ? e : b), undefined);
}

export function compute(race: Race, events: RaceEvent[]): Computed {
  const ev = aliveEvents(events);
  const byBib = new Map<number, Athlete>(race.athletes.map((a) => [a.bib, a]));
  const problems: Problem[] = [];
  const finishes = new Map<number, RaceEvent[]>();
  const unassigned: RaceEvent[] = [];
  const shots = new Map<string, RaceEvent[]>();
  const pens = new Map<string, RaceEvent[]>();
  const statuses = new Map<number, RaceEvent[]>();
  const starts: RaceEvent[] = [];

  for (const e of ev) {
    if (e.type === 'start') { starts.push(e); continue; }
    if (e.bib == null) {
      if (e.type === 'finish') unassigned.push(e);
      continue;
    }
    if (!byBib.has(e.bib)) {
      problems.push({ key: 'unk' + e.id, level: 'error', bib: e.bib, text: `Номер ${e.bib} нет в стартовом протоколе (${roleName(e.role)})`, eventIds: [e.id] });
      continue;
    }
    const push = <K,>(m: Map<K, RaceEvent[]>, k: K) => { const a = m.get(k) ?? []; a.push(e); m.set(k, a); };
    if (e.type === 'finish') push(finishes, e.bib);
    else if (e.type === 'shot') push(shots, `${e.bib}:${e.payload.stage}`);
    else if (e.type === 'penalty') push(pens, `${e.bib}:${e.payload.stage}`);
    else if (e.type === 'status') push(statuses, e.bib);
  }
  unassigned.sort((a, b) => (a.payload.t ?? 0) - (b.payload.t ?? 0));
  for (const u of unassigned) problems.push({ key: 'ua' + u.id, level: 'warn', bib: null, text: `Финишная отметка ${fmtClock(u.payload.t!)} без номера`, eventIds: [u.id] });

  const d0 = dayStart(race.date);
  // Ноль гонки: нажатие СТАРТ (судья на старте или главный). Для раздельного старта
  // остальным прибавляется интервал по протоколу относительно первого в группе/гонке.
  const anchorFor = (group: string) => latest(starts.filter((s) => s.payload.group === group)) ?? latest(starts.filter((s) => !s.payload.group));
  const firstMs = (group: string | null) => Math.min(...race.athletes.filter((a) => (group == null || a.group === group) && a.startMs != null).map((a) => a.startMs!));
  const startFor = (a: Athlete): number | null => {
    const anc = anchorFor(a.group);
    if (race.startMode === 'individual') {
      if (a.startMs == null) return null;
      if (!anc) return d0 + a.startMs; // старта ещё не нажимали — по протоколу
      return anc.payload.t! + (a.startMs - firstMs(anc.payload.group ?? null));
    }
    return anc?.payload.t ?? null;
  };

  const stages = race.type === 'ski' ? 0 : race.stages;
  const rows: ResultRow[] = race.athletes.map((a) => {
    const flags: string[] = [];
    const st = latest(statuses.get(a.bib) ?? []);
    const fin = (finishes.get(a.bib) ?? []).sort((x, y) => x.payload.t! - y.payload.t!);
    if (fin.length > 1) {
      problems.push({ key: 'dupf' + a.bib, level: 'error', bib: a.bib, text: `№${a.bib}: ${fin.length} финишные отметки (${fin.map((f) => fmtClock(f.payload.t!)).join(', ')})`, eventIds: fin.map((f) => f.id) });
      flags.push('два финиша');
    }
    const finishT = fin.length ? fin[0].payload.t! : null;
    const shotArr: (number | null)[] = [];
    const lapArr: (number | null)[] = [];
    for (let s = 1; s <= stages; s++) {
      const sh = shots.get(`${a.bib}:${s}`) ?? [];
      const vals = new Set(sh.map((x) => x.payload.misses));
      if (vals.size > 1) {
        problems.push({ key: `shc${a.bib}:${s}`, level: 'error', bib: a.bib, text: `№${a.bib}, рубеж ${s}: разные промахи (${[...vals].join(' и ')})`, eventIds: sh.map((x) => x.id) });
        flags.push(`рубеж ${s}: расхождение`);
      }
      shotArr.push(sh.length ? latest(sh)!.payload.misses! : null);
      const pl = pens.get(`${a.bib}:${s}`) ?? [];
      lapArr.push(pl.length ? latest(pl)!.payload.laps! : null);
    }
    const misses = shotArr.reduce<number>((t, x) => t + (x ?? 0), 0);
    let penaltyMs = 0;
    if (race.type === 'time') penaltyMs = misses * race.penaltySec * 1000;
    if (race.type === 'laps') {
      shotArr.forEach((m, i) => {
        const l = lapArr[i];
        if (m == null) return;
        if (l == null) { if (m > 0 && finishT) flags.push(`рубеж ${i + 1}: нет данных штрафного круга`); return; }
        if (l < m) { penaltyMs += (m - l) * race.missedLapSec * 1000; flags.push(`рубеж ${i + 1}: недобег ${m - l} кр.`); }
        if (l > m) flags.push(`рубеж ${i + 1}: кругов больше, чем промахов`);
      });
    }
    let status: ResultRow['status'] = st && st.payload.status !== 'OK' ? st.payload.status! : finishT ? 'OK' : 'RUN';
    const startT = startFor(a);
    let total: number | null = null;
    if (status === 'OK' && finishT) {
      if (startT == null) flags.push('нет времени старта');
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
      if (fl.length) problems.push({ key: 'fl' + a.bib, level: 'warn', bib: a.bib, text: `№${a.bib} ${a.name}: ${fl.join('; ')}`, eventIds: [] });
    }
    if (status === 'RUN' && !finishT) status = 'RUN';
    return { a, status, startT, finishT, shots: shotArr, laps: lapArr, misses, penaltyMs, total, place: null, gap: null, flags };
  });

  const groups = [...new Set(race.athletes.map((a) => a.group || '—'))];
  const order = { OK: 0, RUN: 1, DNF: 2, DNS: 3, DSQ: 4 } as const;
  for (const g of groups) {
    const gr = rows.filter((r) => (r.a.group || '—') === g);
    gr.sort((x, y) => order[x.status] - order[y.status] || (x.total ?? Infinity) - (y.total ?? Infinity) || x.a.bib - y.a.bib);
    const best = gr.find((r) => r.total != null)?.total ?? null;
    let place = 0, prev: number | null = null, n = 0;
    for (const r of gr) {
      if (r.total == null) continue;
      n++;
      if (r.total !== prev) place = n;
      prev = r.total;
      r.place = place;
      r.gap = best != null ? r.total - best : null;
    }
  }
  rows.sort((x, y) => groups.indexOf(x.a.group || '—') - groups.indexOf(y.a.group || '—') || order[x.status] - order[y.status] || (x.total ?? Infinity) - (y.total ?? Infinity) || x.a.bib - y.a.bib);
  const finishedBibs = new Set([...finishes.keys()]);
  return { rows, groups, problems, unassigned, finishedBibs };
}

export function roleName(r: string): string {
  return ({ start: 'старт', finish: 'финиш', shooting: 'стрельбище', penalty: 'штрафной круг', chief: 'главный судья' } as Record<string, string>)[r] ?? r;
}

export function shotsLine(r: ResultRow): string {
  return r.shots.map((x) => (x == null ? '·' : String(x))).join('+');
}
