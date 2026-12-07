import Dexie, { type Table } from 'dexie';
import type { Race, RaceEvent } from './types';

class JudgeDB extends Dexie {
  events!: Table<RaceEvent, string>;
  races!: Table<Race, string>;
  constructor() {
    super('biathlon-judge');
    this.version(1).stores({ events: 'id, raceId, [raceId+synced], seq', races: 'id' });
  }
}

/** Хранилище: IndexedDB, а если она недоступна (песочница, приватный режим) — память. */
interface Store {
  kind: 'indexeddb' | 'memory';
  putEvents(e: RaceEvent[]): Promise<void>;
  eventsOf(raceId: string): Promise<RaceEvent[]>;
  markSynced(ids: string[]): Promise<void>;
  putRace(r: Race): Promise<void>;
  getRace(id: string): Promise<Race | undefined>;
  /** удалить с телефона старые гонки, где всё отправлено; возвращает число удалённых */
  cleanup(keepId: string | null, now: number): Promise<number>;
  /** сколько гонок лежит на телефоне */
  raceCount(): Promise<number>;
}

const DAY = 86400000;
/** Гонка в облаке и без неотправленного — через 30 дней с последней активности можно убрать с телефона */
export const KEEP_DAYS = 30;
export const KEEP_DEMO_DAYS = 1;
export function shouldDelete(race: Race, events: RaceEvent[], keepId: string | null, now: number): boolean {
  if (race.id === keepId) return false;
  if (events.some((e) => !e.synced)) return false; // неотправленное не трогаем никогда
  const last = Math.max(race.updatedAt || 0, ...events.map((e) => e.capturedAt));
  const days = race.id.startsWith('DEMO') ? KEEP_DEMO_DAYS : KEEP_DAYS;
  return now - last > days * DAY;
}

function memoryStore(): Store {
  const ev = new Map<string, RaceEvent>();
  const races = new Map<string, Race>();
  return {
    kind: 'memory',
    async putEvents(e) { e.forEach((x) => ev.set(x.id, { ...x })); },
    async eventsOf(id) { return [...ev.values()].filter((x) => x.raceId === id); },
    async markSynced(ids) { ids.forEach((i) => { const x = ev.get(i); if (x) x.synced = 1; }); },
    async putRace(r) { races.set(r.id, r); },
    async getRace(id) { return races.get(id); },
    async cleanup() { return 0; },
    async raceCount() { return races.size; },
  };
}

export async function openStore(): Promise<Store> {
  try {
    const db = new JudgeDB();
    await db.open();
    await db.events.count();
    if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
    return {
      kind: 'indexeddb',
      async putEvents(e) { await db.events.bulkPut(e); },
      async eventsOf(id) { return db.events.where('raceId').equals(id).toArray(); },
      async markSynced(ids) { await db.events.where('id').anyOf(ids).modify({ synced: 1 }); },
      async putRace(r) { await db.races.put(r); },
      async getRace(id) { return db.races.get(id); },
      async cleanup(keepId, now) {
        let n = 0;
        for (const r of await db.races.toArray()) {
          const ev = await db.events.where('raceId').equals(r.id).toArray();
          if (!shouldDelete(r, ev, keepId, now)) continue;
          await db.transaction('rw', db.races, db.events, async () => {
            await db.events.where('raceId').equals(r.id).delete();
            await db.races.delete(r.id);
          });
          n++;
        }
        return n;
      },
      async raceCount() { return db.races.count(); },
    };
  } catch {
    return memoryStore();
  }
}
export type { Store };
