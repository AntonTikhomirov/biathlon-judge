import { describe, expect, it } from 'vitest';
import { shouldDelete } from '../db';
import type { Race, RaceEvent } from '../types';

const DAY = 86400000, NOW = 100 * DAY;
const race = (id: string, updatedAt: number) => ({ id, updatedAt } as Race);
const ev = (capturedAt: number, synced: 0 | 1) => ({ capturedAt, synced } as RaceEvent);

describe('уборка старых гонок', () => {
  it('удаляет только старые и полностью отправленные', () => {
    expect(shouldDelete(race('ABC', NOW - 40 * DAY), [ev(NOW - 35 * DAY, 1)], null, NOW)).toBe(true);
    expect(shouldDelete(race('ABC', NOW - 40 * DAY), [ev(NOW - 35 * DAY, 0)], null, NOW)).toBe(false); // есть неотправленное
    expect(shouldDelete(race('ABC', NOW - 40 * DAY), [ev(NOW - 5 * DAY, 1)], null, NOW)).toBe(false); // недавняя активность
    expect(shouldDelete(race('ABC', NOW - 40 * DAY), [], 'ABC', NOW)).toBe(false); // открытая сейчас
    expect(shouldDelete(race('DEMO12', NOW - 2 * DAY), [ev(NOW - 2 * DAY, 1)], null, NOW)).toBe(true); // демо — через сутки
  });
});
