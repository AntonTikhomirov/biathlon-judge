import type { Athlete, Race, RaceEvent } from './types';

/**
 * Автоопределение забега по номеру.
 *
 * На местных стартах номера повторяются: несколько комплектов 1–50, по одному на забег.
 * Судья финиша, стрельбища и штрафного круга набирает только номер, а приложение
 * само находит, чей это номер, по состоянию каждой пары «номер + забег» на момент отметки:
 *
 *   ждёт старта → на трассе → финишировал;  DNS / DNF / DSQ — выбыл.
 *
 * Если на трассе ровно один спортсмен с этим номером — забег подставляется сам.
 * Если ни одного или несколько — приложение НЕ угадывает: судья выбирает забег сам
 * (самый правдоподобный стоит первым), а неразобранная запись уходит главному судье.
 */

export const akey = (a: Athlete) => `${a.group}#${a.bib}`;
export const eventTime = (e: RaceEvent) => e.payload.t ?? e.capturedAt + e.clockOffset;

export function dayStart(date: string): number {
  return new Date(`${date}T00:00:00`).getTime();
}

export function latestEv<T extends RaceEvent>(arr: T[]): T | undefined {
  return arr.reduce<T | undefined>((b, e) => (!b || e.capturedAt + e.clockOffset >= b.capturedAt + b.clockOffset ? e : b), undefined);
}

/**
 * Время старта участника. Ноль — нажатие СТАРТ (своего забега или общее);
 * при раздельном старте прибавляется интервал протокола от первого в забеге/гонке.
 * Пока СТАРТ не нажимали: время суток из протокола, а если в протоколе смещения — неизвестно.
 */
export function startTimeFn(race: Race, starts: RaceEvent[]): (a: Athlete) => number | null {
  const d0 = dayStart(race.date);
  const anchorFor = (group: string) => latestEv(starts.filter((s) => s.payload.group === group)) ?? latestEv(starts.filter((s) => !s.payload.group));
  const firstCache = new Map<string, number>();
  const firstMs = (group: string | null) => {
    const k = group ?? '\u0000';
    let v = firstCache.get(k);
    if (v === undefined) {
      v = Math.min(...race.athletes.filter((a) => (group == null || a.group === group) && a.startMs != null).map((a) => a.startMs!));
      firstCache.set(k, v);
    }
    return v;
  };
  return (a) => {
    const anc = anchorFor(a.group);
    if (race.startMode === 'individual') {
      if (a.startMs == null) return null;
      if (!anc) return race.relativeStart ? null : d0 + a.startMs;
      return anc.payload.t! + (a.startMs - firstMs(anc.payload.group ?? null));
    }
    return anc?.payload.t ?? null;
  };
}

/** короткое имя забега для узкого экрана: «Забег 2 (2012 г.р.)» → «Забег 2», если так не спутать с другим */
export function waveLabel(race: Race, g: string): string {
  const short = g.replace(/\s*\(.*\)\s*$/, '');
  if (short === g || !short) return g;
  const clash = new Set(race.athletes.map((a) => a.group)).size !== new Set(race.athletes.map((a) => a.group.replace(/\s*\(.*\)\s*$/, ''))).size;
  return clash ? g : short;
}

export type Kind = 'finish' | 'shot' | 'penalty' | 'other';
export type WaveState = 'wait' | 'run' | 'done' | 'out';

export interface Cand {
  a: Athlete;
  state: WaveState;
  startT: number | null;
  /** сколько на трассе к моменту отметки, мс */
  elapsed: number | null;
  finishT: number | null;
  /** статус DNS/DNF/DSQ, если выбыл */
  out?: string;
  /** сколько огневых рубежей уже внесено */
  stages: number;
}

export interface Resolution {
  /** чей номер: null — не определён (нужно выбрать) или нет в протоколе */
  a: Athlete | null;
  /** none — нет в протоколе; single — номер один на всю гонку; auto — однозначно по статусам; manual — выбрать */
  mode: 'none' | 'single' | 'auto' | 'manual';
  /** все забеги с этим номером: сначала те, кто на трассе (самый правдоподобный первым) */
  cands: Cand[];
  /** подсказка при ручном выборе */
  best: Athlete | null;
  /** предупреждение о неправдоподобном времени */
  warn: string | null;
}

/** допуск на рассинхрон часов телефонов: отметка чуть раньше расчётного старта всё ещё «на трассе» */
const START_SLACK = 5000;
/** быстрее этой доли от самого быстрого уже отмеченного — подозрительно рано */
const TOO_FAST = 0.6;

const kindOf = (e: RaceEvent): Kind => (e.type === 'finish' || e.type === 'shot' || e.type === 'penalty' ? e.type : 'other');

const mmss = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export const stateText = (c: Cand): string =>
  c.state === 'run' ? `на трассе${c.elapsed != null ? ` ${mmss(c.elapsed)}` : ''}`
    : c.state === 'done' ? 'уже финишировал'
      : c.state === 'out' ? `выбыл (${c.out})`
        : c.startT == null ? 'старт ещё не нажат' : 'ещё не стартовал';

/**
 * Индекс забегов по всему журналу. Строится по живым (неотменённым) событиям.
 * Явно выбранный забег в записи (payload.group) всегда главнее автоматики.
 * Записи без забега разбираются по времени, от ранних к поздним: каждая
 * опирается только на то, что произошло до неё.
 */
export class WaveIndex {
  readonly race: Race;
  readonly startOf: (a: Athlete) => number | null;
  private byBib = new Map<number, Athlete[]>();
  private evByBib = new Map<number, RaceEvent[]>();
  private owner = new Map<string, Athlete | null>();
  /** как была разобрана запись без забега (для журнала и «Проверить») */
  readonly how = new Map<string, Resolution>();

  constructor(race: Race, alive: RaceEvent[]) {
    this.race = race;
    this.startOf = startTimeFn(race, alive.filter((e) => e.type === 'start'));
    for (const a of race.athletes) this.byBib.set(a.bib, [...(this.byBib.get(a.bib) ?? []), a]);
    const own = alive.filter((e) => e.bib != null && e.type !== 'start' && e.type !== 'void').sort((x, y) => eventTime(x) - eventTime(y));
    for (const e of own) this.evByBib.set(e.bib!, [...(this.evByBib.get(e.bib!) ?? []), e]);
    const later: RaceEvent[] = [];
    for (const e of own) {
      const cands = this.byBib.get(e.bib!) ?? [];
      if (cands.length <= 1) { this.owner.set(e.id, cands[0] ?? null); continue; }
      const g = e.payload.group != null ? cands.find((c) => c.group === e.payload.group) : undefined;
      if (g) this.owner.set(e.id, g);
      else later.push(e);
    }
    for (const e of later) {
      const r = this.resolve(e.bib!, eventTime(e), kindOf(e), e.id);
      this.how.set(e.id, r);
      this.owner.set(e.id, r.mode === 'auto' || r.mode === 'single' ? r.a : null);
    }
  }

  candidates(bib: number): Athlete[] {
    return this.byBib.get(bib) ?? [];
  }

  /** чья это запись; null — номер не в протоколе или забег не определён */
  ownerOf(e: RaceEvent): Athlete | null {
    if (e.bib == null) return null;
    if (this.owner.has(e.id)) return this.owner.get(e.id)!;
    const cands = this.candidates(e.bib);
    if (cands.length <= 1) return cands[0] ?? null;
    return cands.find((c) => c.group === e.payload.group) ?? null;
  }

  /** состояние пары «номер + забег» на момент t по уже разобранным записям */
  candState(a: Athlete, t: number, exclude?: string): Cand {
    const evs = (this.evByBib.get(a.bib) ?? []).filter((e) => e.id !== exclude && this.owner.has(e.id) && this.owner.get(e.id) === a);
    const st = latestEv(evs.filter((e) => e.type === 'status'));
    const fin = evs.filter((e) => e.type === 'finish' && eventTime(e) <= t).map(eventTime).sort((x, y) => x - y)[0] ?? null;
    const stages = new Set(evs.filter((e) => e.type === 'shot' && eventTime(e) <= t).map((e) => e.payload.stage)).size;
    const startT = this.startOf(a);
    const elapsed = startT != null ? t - startT : null;
    let state: WaveState;
    if (st && st.payload.status && st.payload.status !== 'OK') state = 'out';
    else if (fin != null) state = 'done';
    else if (startT == null || startT > t + START_SLACK) state = 'wait';
    else state = 'run';
    return { a, state, startT, elapsed, finishT: fin, stages, out: state === 'out' ? st!.payload.status : undefined };
  }

  /** сколько на трассе у уже разобранных отметок того же вида — для правдоподобия */
  private samples(kind: Kind, t: number, stage: number | undefined): number[] {
    if (kind !== 'finish' && kind !== 'shot') return [];
    const out: number[] = [];
    for (const [, evs] of this.evByBib) for (const e of evs) {
      if (e.type !== kind || eventTime(e) > t) continue;
      if (kind === 'shot' && stage != null && e.payload.stage !== stage) continue;
      const a = this.owner.get(e.id);
      const s = a ? this.startOf(a) : null;
      if (s != null && eventTime(e) > s) out.push(eventTime(e) - s);
    }
    return out.sort((x, y) => x - y);
  }

  /**
   * Чей номер bib в момент t для отметки вида kind.
   * exclude — сама разбираемая запись (чтобы её собственный финиш не делал спортсмена «финишировавшим»).
   */
  resolve(bib: number, t: number, kind: Kind, exclude?: string): Resolution {
    const all = this.candidates(bib);
    if (!all.length) return { a: null, mode: 'none', cands: [], best: null, warn: null };
    const cands = all.map((a) => this.candState(a, t, exclude));
    // кто реально может дать такую отметку
    const fits = (c: Cand) => c.state === 'run' && (kind !== 'shot' || c.stages < Math.max(1, this.race.stages));
    const live = cands.filter(fits);
    const stageFor = (c: Cand) => (kind === 'shot' ? c.stages + 1 : undefined);
    const memo = new Map<string, number[]>();
    const samplesFor = (c: Cand) => {
      const k = String(stageFor(c));
      let v = memo.get(k);
      if (!v) { v = this.samples(kind, t, stageFor(c)); memo.set(k, v); }
      return v;
    };
    // правдоподобие: ближе к типичному времени этого этапа; без данных — кто раньше стартовал
    const ref = (c: Cand) => {
      const s = samplesFor(c);
      return s.length ? Math.abs((c.elapsed ?? 0) - s[Math.floor(s.length / 2)]) : -(c.elapsed ?? 0);
    };
    live.sort((x, y) => ref(x) - ref(y));
    const rest = cands.filter((c) => !fits(c));
    const ordered = [...live, ...rest];
    const warnFor = (c: Cand | undefined): string | null => {
      if (!c || c.elapsed == null || (kind !== 'finish' && kind !== 'shot')) return null;
      const s = samplesFor(c);
      if (s.length < 3 || c.elapsed >= s[0] * TOO_FAST) return null;
      return `рано: на трассе ${mmss(c.elapsed)}, самый быстрый — ${mmss(s[0])}`;
    };
    if (all.length === 1) {
      // единственный номер: забег не нужен, но статус всё равно полезно показать
      return { a: all[0], mode: 'single', cands, best: all[0], warn: warnFor(cands[0]) };
    }
    if (live.length === 1) return { a: live[0].a, mode: 'auto', cands: ordered, best: live[0].a, warn: warnFor(live[0]) };
    return { a: null, mode: 'manual', cands: ordered, best: live[0]?.a ?? null, warn: null };
  }
}
