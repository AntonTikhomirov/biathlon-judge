import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Race, RaceEvent } from './types';

/** Облако настраивается при сборке (VITE_SUPABASE_URL/KEY) или в настройках приложения. */
export function cloudConfig(): { url: string; key: string } | null {
  const url = localStorage.getItem('sb_url') || import.meta.env.VITE_SUPABASE_URL;
  const key = localStorage.getItem('sb_key') || import.meta.env.VITE_SUPABASE_KEY;
  return url && key ? { url, key } : null;
}

/**
 * Клиент на конкретную гонку. Код гонки уходит заголовком x-race-id, а политики RLS
 * в базе отдают и принимают строки только этой гонки: без кода ничего не прочитать
 * и не перечислить (см. supabase/schema.sql).
 */
const clients = new Map<string, SupabaseClient>();
export function cloud(raceId = ''): SupabaseClient | null {
  const c = cloudConfig();
  if (!c) return null;
  const k = `${c.url}|${c.key}|${raceId}`;
  let cl = clients.get(k);
  if (!cl) {
    cl = createClient(c.url, c.key, { auth: { persistSession: false }, global: { headers: raceId ? { 'x-race-id': raceId } : {} } });
    clients.set(k, cl);
  }
  return cl;
}

const toRow = (e: RaceEvent) => ({
  id: e.id, race_id: e.raceId, device_id: e.deviceId, judge: e.judge, role: e.role, type: e.type,
  bib: e.bib, payload: e.payload, captured_at: e.capturedAt, clock_offset: e.clockOffset, supersedes: e.supersedes,
});
const fromRow = (r: any): RaceEvent => ({
  id: r.id, raceId: r.race_id, deviceId: r.device_id, judge: r.judge, role: r.role, type: r.type, bib: r.bib,
  payload: r.payload, capturedAt: Number(r.captured_at), clockOffset: r.clock_offset, supersedes: r.supersedes, synced: 1, seq: Number(r.seq),
});

/** Пакетная отправка. Повтор безопасен: сервер игнорирует уже известные id. */
export async function pushEvents(batch: RaceEvent[]): Promise<void> {
  if (!batch.length) return;
  const raceId = batch[0].raceId;
  if (batch.some((e) => e.raceId !== raceId)) throw new Error('пакет из разных гонок');
  const c = cloud(raceId);
  if (!c) throw new Error('no cloud');
  const { error } = await c.from('events').upsert(batch.map(toRow), { onConflict: 'id', ignoreDuplicates: true });
  if (error) throw error;
}

export async function pullEvents(raceId: string, afterSeq: number): Promise<RaceEvent[]> {
  const c = cloud(raceId);
  if (!c) return [];
  const { data, error } = await c.from('events').select('*').eq('race_id', raceId).gt('seq', afterSeq).order('seq').limit(1000);
  if (error) throw error;
  return (data ?? []).map(fromRow);
}

export async function pushRace(r: Race): Promise<void> {
  const c = cloud(r.id);
  if (!c) return;
  const { error } = await c.from('races').upsert({ id: r.id, data: r, updated_at: r.updatedAt });
  if (error) throw error;
}

export async function pullRace(id: string): Promise<Race | null> {
  const c = cloud(id);
  if (!c) return null;
  const { data, error } = await c.from('races').select('data').eq('id', id).maybeSingle();
  if (error) throw error;
  return (data?.data as Race) ?? null;
}

/** Смещение часов устройства относительно сервера: лучший из 5 замеров по минимальной задержке. */
export async function measureOffset(): Promise<{ offset: number; rtt: number } | null> {
  const c = cloud();
  if (!c) return null;
  let best: { offset: number; rtt: number } | null = null;
  for (let i = 0; i < 5; i++) {
    const t0 = Date.now();
    const { data, error } = await c.rpc('server_time');
    const t1 = Date.now();
    if (error || data == null) continue;
    const rtt = t1 - t0;
    const offset = Number(data) - (t0 + t1) / 2;
    if (!best || rtt < best.rtt) best = { offset: Math.round(offset), rtt };
  }
  return best;
}
