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
    };
  } catch {
    return memoryStore();
  }
}
export type { Store };
