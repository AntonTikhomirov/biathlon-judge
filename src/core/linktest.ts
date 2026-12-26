import { cloud, cloudConfig } from './cloud';

/**
 * Тест связи между телефонами. Общая «комната» в той же таблице events и под теми же
 * правилами доступа, что и настоящие отметки, поэтому проверяется весь путь данных.
 *  1. Телефон пишет «привет» и читает его обратно: запись и чтение работают.
 *  2. Увидев чужой «привет», телефон отвечает «получил» со ссылкой на его id.
 *  3. Ответ на СВОЙ «привет» доказывает доставку в обе стороны.
 * Код комнаты длиннее шести символов: войти в неё как в гонку нельзя.
 * Комната открыта всем, у кого есть приложение, поэтому фамилий в неё не пишем.
 */
export const ROOM = 'LINK-TEST';
const WINDOW_MS = 10 * 60000;

export interface TestRow { id: string; device_id: string; type: string; payload: any; received_at: string }
export interface Peer { device: string; no: number; mutual: boolean; at: number }
export type Problem = 'nocloud' | 'offline' | 'paused' | 'unreachable' | 'rejected';

export class LinkError extends Error {
  problem: Problem;
  constructor(problem: Problem, message = '') { super(message); this.problem = problem; }
}

export const newId = () => crypto.randomUUID();

/** Постоянный номер телефона для теста: иначе повторный тест принял бы сам себя за второй телефон. */
export function testDevice(): { id: string; no: number } {
  let id = localStorage.getItem('test_id');
  if (!id) { id = newId(); localStorage.setItem('test_id', id); }
  return { id, no: 100 + (parseInt(id.slice(0, 8), 16) % 900) };
}

/** Разбор комнаты: видна ли своя запись, кто ещё на связи, кому пора ответить. */
export function readRoom(rows: TestRow[], me: string, helloId: string): { echoed: boolean; peers: Peer[]; toAck: string[] } {
  const peers = new Map<string, Peer>();
  const acked = new Set<string>();
  const toAck: string[] = [];
  const refs = (r: TestRow): unknown[] => (Array.isArray(r.payload?.to) ? r.payload.to : []);
  for (const r of rows) if (r.device_id === me && r.type === 'test_ack') refs(r).forEach((id) => acked.add(String(id)));
  for (const r of rows) {
    if (r.device_id === me || (r.type !== 'test_hello' && r.type !== 'test_ack')) continue;
    const no = Number(r.payload?.no);
    if (!Number.isInteger(no)) continue;
    const at = Date.parse(r.received_at);
    const p = peers.get(r.device_id) ?? { device: r.device_id, no, mutual: false, at };
    p.at = Math.max(p.at, at);
    if (r.type === 'test_ack' && refs(r).includes(helloId)) p.mutual = true;
    if (r.type === 'test_hello' && !acked.has(r.id)) toAck.push(r.id);
    peers.set(r.device_id, p);
  }
  return {
    echoed: rows.some((r) => r.id === helloId),
    peers: [...peers.values()].sort((a, b) => Number(b.mutual) - Number(a.mutual) || b.at - a.at),
    toAck,
  };
}

/** Код ответа → причина. Статус 0: запрос не дошёл; 540: проект Supabase на паузе. */
export function problemOf(status: number, internet: boolean): Problem {
  if (status === 540) return 'paused';
  if (status === 0) return internet ? 'unreachable' : 'offline';
  return status >= 500 ? 'unreachable' : 'rejected';
}

/** Есть ли интернет вообще: просим у сайта приложения файл мимо кэша. */
async function hasInternet(): Promise<boolean> {
  if (!navigator.onLine) return false;
  try { return (await fetch(`icon-192.png?probe=${Date.now()}`, { cache: 'no-store', signal: AbortSignal.timeout(6000) })).ok; } catch { return false; }
}

async function ask<T>(q: PromiseLike<{ data: T; error: { message: string } | null; status: number }>): Promise<T> {
  const { data, error, status } = await q;
  if (error) throw new LinkError(problemOf(status, status === 0 ? await hasInternet() : true), `${status || ''} ${error.message}`.trim());
  return data;
}

function room() {
  const c = cloud(ROOM);
  if (!c) throw new LinkError('nocloud');
  return c;
}
const limit = () => AbortSignal.timeout(10000);

export async function serverTime(): Promise<number> {
  return Number(await ask(room().rpc('server_time').abortSignal(limit()).retry(false)));
}

/** Повтор с тем же id безопасен, как и у обычных отметок. */
export async function sendTest(id: string, type: 'test_hello' | 'test_ack', payload: { no: number; to?: string[] }): Promise<void> {
  await ask(room().from('events').upsert(
    { id, race_id: ROOM, device_id: testDevice().id, judge: null, role: 'test', type, bib: null, payload, captured_at: Date.now(), clock_offset: 0, supersedes: null },
    { onConflict: 'id', ignoreDuplicates: true },
  ).abortSignal(limit()).retry(false));
}

export async function pullRoom(serverNow: number): Promise<TestRow[]> {
  const rows = await ask(room().from('events').select('id,device_id,type,payload,received_at').eq('race_id', ROOM)
    .gte('received_at', new Date(serverNow - WINDOW_MS).toISOString()).order('seq', { ascending: false }).limit(300)
    .abortSignal(limit()).retry(false));
  return (rows ?? []) as TestRow[];
}

/** Ссылка на панель проекта: там снимается пауза. */
export function dashboardUrl(): string {
  const ref = /^https:\/\/([a-z0-9]+)\.supabase\.co/.exec(cloudConfig()?.url ?? '')?.[1];
  return ref ? `https://supabase.com/dashboard/project/${ref}` : 'https://supabase.com/dashboard';
}
