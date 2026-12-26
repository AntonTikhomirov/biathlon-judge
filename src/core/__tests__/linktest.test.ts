import { describe, expect, it } from 'vitest';
import { problemOf, readRoom, type TestRow } from '../linktest';

const row = (id: string, device_id: string, type: string, payload: any = { no: 200 }): TestRow => ({ id, device_id, type, payload, received_at: '2026-12-26T02:00:00Z' });

describe('тест связи', () => {
  it('один телефон: своя запись видна, но связь с другими не подтверждена', () => {
    const r = readRoom([row('h1', 'A', 'test_hello'), row('h0', 'A', 'test_hello')], 'A', 'h1');
    expect(r).toEqual({ echoed: true, peers: [], toAck: [] });
  });
  it('чужой сигнал: отвечаем, но двусторонней связью ещё не считаем', () => {
    const r = readRoom([row('h2', 'B', 'test_hello'), row('h1', 'A', 'test_hello')], 'A', 'h1');
    expect(r.toAck).toEqual(['h2']);
    expect(r.peers).toMatchObject([{ device: 'B', mutual: false }]);
  });
  it('ответ засчитывается только на текущий сигнал', () => {
    const ack = (to: string) => row('k', 'B', 'test_ack', { no: 200, to: [to] });
    expect(readRoom([ack('old')], 'A', 'h1').peers[0].mutual).toBe(false);
    expect(readRoom([ack('h1')], 'A', 'h1').peers[0].mutual).toBe(true);
  });
  it('на один сигнал отвечаем один раз, мусор в комнате не мешает', () => {
    const r = readRoom([row('k', 'A', 'test_ack', { no: 1, to: ['h2'] }), row('h2', 'B', 'test_hello'), row('x', 'C', 'test_hello', null), row('y', 'D', 'test_ack', { no: 5, to: 'h1' })], 'A', 'h1');
    expect(r.toAck).toEqual([]);
    expect(r.peers.every((p) => !p.mutual)).toBe(true);
  });
  it('причина отказа', () => {
    expect(problemOf(540, true)).toBe('paused');
    expect(problemOf(0, false)).toBe('offline');
    expect(problemOf(0, true)).toBe('unreachable');
    expect(problemOf(503, true)).toBe('unreachable');
    expect(problemOf(401, true)).toBe('rejected');
  });
});
