import type { Athlete, Race, RaceEvent, Status } from './types';
import { akey, eventTime, latestEv as latest, stateText, WaveIndex } from './resolve';

export { akey, dayStart, eventTime } from './resolve';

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
  /** запись, которой главный судья может назначить забег кнопкой */
  wave?: { eventId: string; groups: string[] };
}

export interface Computed {
  rows: ResultRow[];
  groups: string[];
  problems: Problem[];
  unassigned: RaceEvent[];
  /** кто чей: общий для экранов индекс забегов */
  waves: WaveIndex;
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
  const idx = new WaveIndex(race, ev);

  for (const e of ev) {
    if (e.type === 'start') continue;
    if (e.bib == null) {
      if (e.type === 'finish') unassigned.push(e);
      continue;
    }
    const who = idx.ownerOf(e);
    if (!who) {
      const cands = idx.candidates(e.bib);
      const how = idx.how.get(e.id);
      problems.push(cands.length
        ? { key: 'amb' + e.id, level: 'error', bib: e.bib, text: `Номер ${e.bib} есть в нескольких забегах, запись «${describeShort(e)}» (${roleName(e.role)}, ${fmtClock(eventTime(e), false)}) не удалось отнести ни к одному${how ? `: ${how.cands.map((c) => `${c.a.group} — ${stateText(c)}`).join('; ')}` : ''}. Выберите забег.`, eventIds: [e.id], wave: { eventId: e.id, groups: cands.map((a) => a.group) } }
        : { key: 'unk' + e.id, level: 'error', bib: e.bib, text: `Номер ${e.bib} нет в стартовом протоколе (${roleName(e.role)})`, eventIds: [e.id] });
      continue;
    }
    // Автоприсвоение на телефоне делалось по тому, что телефон знал в тот момент (старт мог ещё не дойти).
    // Перепроверяем по полному журналу: если картина другая — к главному судье.
    if (e.payload.auto && e.type !== 'status') {
      const r = idx.resolve(e.bib, eventTime(e), e.type === 'finish' || e.type === 'shot' || e.type === 'penalty' ? e.type : 'other', e.id);
      const groups = idx.candidates(e.bib).map((a) => a.group);
      if (r.mode === 'auto' && r.a !== who) problems.push({ key: 'wv' + e.id, level: 'error', bib: e.bib, ak: akey(who), text: `№${e.bib}: «${describeShort(e)}» (${roleName(e.role)}) записано в «${who.group}» автоматически, но по всем данным это «${r.a!.group}». Проверьте.`, eventIds: [e.id], wave: { eventId: e.id, groups } });
      else if (r.mode === 'manual') problems.push({ key: 'wv' + e.id, level: 'warn', bib: e.bib, ak: akey(who), text: `№${e.bib}: «${describeShort(e)}» (${roleName(e.role)}) записано в «${who.group}» автоматически, но на трассе в тот момент было несколько №${e.bib} (${r.cands.filter((c) => c.state === 'run').map((c) => c.a.group).join(', ') || 'ни одного'}). Подтвердите забег.`, eventIds: [e.id], wave: { eventId: e.id, groups } });
      else if (r.warn) problems.push({ key: 'wv' + e.id, level: 'warn', bib: e.bib, ak: akey(who), text: `№${e.bib} «${who.group}»: «${describeShort(e)}» — ${r.warn}. Может быть, это другой забег?`, eventIds: [e.id], wave: { eventId: e.id, groups } });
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

  const startFor = idx.startOf;

  const stages = race.type === 'ski' ? 0 : race.stages;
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
    return { a, status, startT, finishT, shots: shotArr, laps: lapsDone, misses, penaltyMs, total, place: null, gap: null, flags };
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
  return { rows, groups, problems, unassigned, waves: idx };
}

export function roleName(r: string): string {
  return ({ start: 'старт', finish: 'финиш', shooting: 'стрельбище', penalty: 'штрафной круг', chief: 'главный судья' } as Record<string, string>)[r] ?? r;
}

function describeShort(e: RaceEvent): string {
  const p = e.payload;
  return e.type === 'finish' ? `финиш ${fmtClock(p.t!)}` : e.type === 'shot' ? `рубеж ${p.stage}: ${p.misses} пр.` : e.type === 'penalty' ? penaltyText(e) : e.type === 'status' ? `статус ${p.status}` : e.type;
}

/** Текст записи для журналов */
export function penaltyText(e: RaceEvent): string {
  return e.payload.stage != null && e.payload.laps != null ? `рубеж ${e.payload.stage}: ${e.payload.laps} кр.` : 'проезд штрафного круга';
}

export function shotsLine(r: ResultRow): string {
  return r.shots.map((x) => (x == null ? '·' : String(x))).join('+');
}
