import { dayStart } from './compute';
import type { Athlete, Race, RaceEvent } from './types';

const NAMES = ['Абенов Арман', 'Белова Алина', 'Ветров Илья', 'Галиева Дана', 'Дмитриев Олег', 'Ержанова Айгерим', 'Жуков Максим', 'Зайцева Мария', 'Исаев Тимур', 'Ким Виктория', 'Ли Сергей', 'Мухамеджанова Аружан', 'Нуриев Алихан', 'Орлова Полина', 'Петров Данияр', 'Рахимова Сабина', 'Сидоров Егор', 'Тулегенова Адель', 'Усенов Ерасыл', 'Фёдорова Ксения'];

export function demoRace(id: string, judge = 'демо'): { race: Race; events: RaceEvent[] } {
  const today = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  const date = `${today.getFullYear()}-${p(today.getMonth() + 1)}-${p(today.getDate())}`;
  const d0 = dayStart(date);
  const firstStart = Math.floor((Date.now() - d0 - 30 * 60000) / 30000) * 30000; // 30 мин назад
  const athletes: Athlete[] = NAMES.map((name, i) => ({
    bib: i + 1, name, year: String(2009 + (i % 4)), team: ['ДЮСШ-1', 'ДЮСШ-2', 'СДЮШОР', 'Клуб «Бурабай»'][i % 4],
    group: i % 2 ? 'Девушки 14–15' : 'Юноши 14–15', startMs: firstStart + i * 30000,
  }));
  const race: Race = { id, name: 'Первенство города, спринт', place: 'Щучинск', date, type: 'time', startMode: 'individual', stages: 2, penaltySec: 60, missedLapSec: 60, rounding: 'tenth', athletes, updatedAt: Date.now() };
  const events: RaceEvent[] = [];
  let k = 0;
  const ev = (role: RaceEvent['role'], type: RaceEvent['type'], bib: number | null, payload: RaceEvent['payload'], at: number): RaceEvent =>
    ({ id: `demo-${id}-${k++}`, raceId: id, deviceId: `demo-${role}`, judge: { start: 'Стартёр', finish: 'Сергеев', shooting: 'Ахметова', penalty: 'Ким', chief: judge }[role], role, type, bib, payload, capturedAt: at, clockOffset: 0, supersedes: null, synced: 1 });
  // первые 12 прошли обе стрельбы, 9 финишировали
  athletes.slice(0, 14).forEach((a, i) => {
    const s = d0 + a.startMs!;
    events.push(ev('shooting', 'shot', a.bib, { stage: 1, misses: (i * 7) % 4 === 3 ? 2 : (i * 3) % 3 }, s + 7 * 60000));
    if (i < 12) events.push(ev('shooting', 'shot', a.bib, { stage: 2, misses: (i * 5) % 4 === 0 ? 0 : (i % 3) }, s + 15 * 60000));
  });
  athletes.slice(0, 9).forEach((a, i) => {
    const s = d0 + a.startMs!;
    events.push(ev('finish', 'finish', a.bib, { t: s + 19 * 60000 + ((i * 37) % 90) * 1000 + (i * 130) % 1000 }, s + 21 * 60000));
  });
  // типичные проблемы, которые должен увидеть главный судья
  events.push(ev('finish', 'finish', null, { t: Date.now() - 40000 }, Date.now() - 40000));
  events.push(ev('shooting', 'shot', 77, { stage: 1, misses: 1 }, Date.now() - 300000));
  return { race, events };
}
