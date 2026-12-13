import { useSyncExternalStore } from 'react';
import { openStore, type Store } from './db';
import * as cloudApi from './cloud';
import type { Race, RaceEvent, Role } from './types';

export interface State {
  ready: boolean;
  storage: 'indexeddb' | 'memory';
  race: Race | null;
  events: RaceEvent[];
  role: Role | null;
  judge: string;
  deviceId: string;
  cloud: boolean;
  online: boolean;
  pending: number;
  lastSyncAt: number | null;
  syncError: string | null;
  clockOffset: number;
  clockRtt: number | null;
  clockAt: number | null;
  clockJump: boolean; // системные часы прыгнули после последней сверки
  /** занято на телефоне (оценка браузера) и сколько гонок хранится */
  usage: { bytes: number | null; races: number; cleaned: number } | null;
}

const ls = localStorage;
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => { const r = (Math.random() * 16) | 0; return (c === 'x' ? r : (r & 3) | 8).toString(16); }));
if (!ls.getItem('device_id')) ls.setItem('device_id', uuid());

let state: State = {
  ready: false,
  storage: 'memory',
  race: null,
  events: [],
  role: (ls.getItem('role') as Role) || null,
  judge: ls.getItem('judge') || '',
  deviceId: ls.getItem('device_id')!,
  cloud: !!cloudApi.cloudConfig(),
  online: navigator.onLine,
  pending: 0,
  lastSyncAt: null,
  syncError: null,
  clockOffset: Number(ls.getItem('clock_offset') || 0),
  clockRtt: null,
  clockAt: Number(ls.getItem('clock_at')) || null,
  clockJump: false,
  usage: null,
};
const subs = new Set<() => void>();
function set(p: Partial<State>) {
  state = { ...state, ...p };
  subs.forEach((f) => f());
}
export const getState = () => state;
export function useStore<T>(sel: (s: State) => T): T {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => sel(state));
}

let db: Store;

/** текущее время по часам сервера */
export const now = () => Date.now() + state.clockOffset;

export async function init() {
  db = await openStore();
  const raceId = ls.getItem('race_id');
  let race: Race | null = null;
  let events: RaceEvent[] = [];
  if (raceId) {
    race = (await db.getRace(raceId)) ?? null;
    events = race ? await db.eventsOf(raceId) : [];
  }
  set({ ready: true, storage: db.kind, race, events, pending: events.filter((e) => !e.synced).length });
  window.addEventListener('online', () => { set({ online: true }); kick(); syncClock(); });
  setInterval(() => { if (navigator.onLine) syncClock(); }, 5 * 60000);
  watchClockJumps();
  window.addEventListener('offline', () => set({ online: false }));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) kick(); });
  loop();
  syncClock();
  housekeeping();
}

/** Уборка при запуске: старые полностью отправленные гонки удаляются с телефона (в облаке остаются) */
async function housekeeping() {
  try {
    const cleaned = await db.cleanup(ls.getItem('race_id'), Date.now());
    await refreshUsage(cleaned);
  } catch { /* не мешаем работе */ }
}
export async function refreshUsage(cleaned = state.usage?.cleaned ?? 0) {
  const est = await navigator.storage?.estimate?.().catch(() => null);
  set({ usage: { bytes: est?.usage ?? null, races: await db.raceCount(), cleaned } });
}

export async function setRace(race: Race | null, opts: { publish?: boolean } = {}) {
  if (race) {
    await db.putRace(race);
    ls.setItem('race_id', race.id);
    const events = await db.eventsOf(race.id);
    set({ race, events, pending: events.filter((e) => !e.synced).length });
    if (opts.publish && state.cloud && !isDemo(race.id)) cloudApi.pushRace(race).catch((e) => set({ syncError: String(e.message ?? e) }));
  } else {
    ls.removeItem('race_id');
    set({ race: null, events: [], pending: 0 });
  }
}

export function setRole(role: Role | null, judge?: string) {
  if (role) ls.setItem('role', role); else ls.removeItem('role');
  if (judge !== undefined) ls.setItem('judge', judge);
  set({ role, judge: judge ?? state.judge });
}

export async function joinRace(code: string): Promise<Race> {
  const id = code.trim().toUpperCase();
  const local = await db.getRace(id);
  if (state.cloud) {
    const r = await cloudApi.pullRace(id).catch(() => null);
    if (r) { await setRace(r); return r; }
  }
  if (local) { await setRace(local); return local; }
  throw new Error(state.cloud ? 'Гонка с таким кодом не найдена' : 'Облако не настроено, а на этом устройстве такой гонки нет');
}

export async function addEvent(e: Omit<RaceEvent, 'id' | 'raceId' | 'deviceId' | 'judge' | 'capturedAt' | 'clockOffset' | 'synced' | 'role'> & { role?: Role }, capturedAt = Date.now()): Promise<RaceEvent> {
  if (!state.race) throw new Error('no race');
  const full: RaceEvent = {
    id: uuid(),
    raceId: state.race.id,
    deviceId: state.deviceId,
    judge: state.judge,
    role: e.role ?? state.role ?? 'chief',
    capturedAt,
    clockOffset: state.clockOffset,
    synced: 0,
    ...e,
  };
  await db.putEvents([full]); // сначала на диск, потом в интерфейс
  set({ events: [...state.events, full], pending: state.pending + 1 });
  kick();
  return full;
}

export const isDemo = (id?: string) => !!id?.startsWith('DEMO');

export async function importEvents(list: RaceEvent[], keepSynced = false) {
  const known = new Set(state.events.map((e) => e.id));
  const fresh = list.filter((e) => e.raceId === state.race?.id && !known.has(e.id)).map((e) => ({ ...e, synced: keepSynced ? e.synced : (0 as const) }));
  if (!fresh.length) return 0;
  await db.putEvents(fresh);
  set({ events: [...state.events, ...fresh], pending: state.pending + fresh.filter((e) => !e.synced).length });
  kick();
  return fresh.length;
}

export function reloadCloud() {
  set({ cloud: !!cloudApi.cloudConfig() });
  kick();
  syncClock();
}

// ---------- синхронизация ----------
let timer: number | undefined;
let busy = false;
let backoff = 2000;
let lastRacePull = 0;
function kick() { if (timer) clearTimeout(timer); timer = window.setTimeout(loop, 150); }

async function loop() {
  if (timer) clearTimeout(timer);
  let delay = 3000;
  if (!busy && state.cloud && state.race && !isDemo(state.race.id)) {
    busy = true;
    try {
      const race = state.race;
      // 1. отправка пакетами
      const unsent = state.events.filter((e) => !e.synced);
      for (let i = 0; i < unsent.length; i += 100) {
        const batch = unsent.slice(i, i + 100);
        await cloudApi.pushEvents(batch);
        const ids = new Set(batch.map((b) => b.id));
        await db.markSynced([...ids]);
        set({ events: state.events.map((e) => (ids.has(e.id) ? { ...e, synced: 1 } : e)) });
      }
      // 2. приём чужих событий
      const afterSeq = state.events.reduce((m, e) => Math.max(m, e.seq ?? 0), 0);
      const got = await cloudApi.pullEvents(race.id, afterSeq);
      if (got.length) {
        const byId = new Map(state.events.map((e) => [e.id, e]));
        for (const g of got) byId.set(g.id, { ...(byId.get(g.id) ?? {}), ...g });
        const merged = [...byId.values()];
        await db.putEvents(got.map((g) => byId.get(g.id)!));
        set({ events: merged });
      }
      // 3. обновление стартового протокола у судей
      if (state.role !== 'chief' && Date.now() - lastRacePull > 20000) {
        lastRacePull = Date.now();
        const r = await cloudApi.pullRace(race.id);
        if (r && r.updatedAt > race.updatedAt) { await db.putRace(r); set({ race: r }); }
      }
      set({ pending: state.events.filter((e) => !e.synced).length, lastSyncAt: Date.now(), syncError: null, online: true });
      backoff = 2000;
    } catch (err: any) {
      set({ syncError: String(err?.message ?? err), pending: state.events.filter((e) => !e.synced).length });
      delay = backoff;
      backoff = Math.min(backoff * 2, 30000);
    } finally {
      busy = false;
    }
  }
  timer = window.setTimeout(loop, delay);
}

let clockBusy = false;
export async function syncClock() {
  if (!state.cloud || clockBusy) return;
  clockBusy = true;
  const r = await cloudApi.measureOffset().catch(() => null);
  clockBusy = false;
  if (r) {
    ls.setItem('clock_offset', String(r.offset));
    ls.setItem('clock_at', String(Date.now()));
    set({ clockOffset: r.offset, clockRtt: r.rtt, clockAt: Date.now(), clockJump: false });
  }
}

/** Ловим перевод системных часов Android посреди гонки: сравниваем ход Date.now с монотонным performance.now. */
function watchClockJumps() {
  let wall = Date.now(), mono = performance.now();
  setInterval(() => {
    const w = Date.now(), m = performance.now();
    const drift = (w - wall) - (m - mono);
    wall = w; mono = m;
    // при видимой вкладке оба счётчика идут одинаково; расхождение > 0,5 с — часы перевели
    if (!document.hidden && Math.abs(drift) > 500) {
      set({ clockJump: true });
      syncClock();
    }
  }, 2000);
}

/** Часы сверены и сверка свежая (до 30 мин) */
export function clockOk(s: State): boolean {
  return !!s.clockAt && !s.clockJump && Date.now() - s.clockAt < 30 * 60000;
}

export function newRaceId(): string {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  // Код — единственный ключ доступа к гонке в облаке: берём криптослучайный (32^6 ≈ 1 млрд вариантов)
  return Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => abc[b % abc.length]).join('');
}
