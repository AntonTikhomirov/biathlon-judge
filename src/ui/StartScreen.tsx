import { useEffect, useMemo, useState } from 'react';
import { aliveEvents, dayStart, fmtClock, fmtDur } from '../core/compute';
import { addEvent, now, useStore } from '../core/store';
import type { RaceEvent } from '../core/types';
import { buzz, JudgeBar, Sheet, useToast, useWakeLock } from './common';

/**
 * Старт. Одно нажатие СТАРТ = ноль гонки (или группы).
 * Раздельный старт: остальным прибавляется интервал по протоколу от первого.
 * Экран после старта — секундомер и отсчёт до следующего участника.
 */
export function StartScreen() {
  useWakeLock();
  const race = useStore((s) => s.race)!;
  const race0 = race;
  const events = useStore((s) => s.events);
  const [group, setGroup] = useState<string | null>(() => (race0.relativeStart && new Set(race0.athletes.map((a) => a.group)).size > 1 ? race0.athletes[0]?.group ?? null : null));
  const [confirmVoid, setConfirmVoid] = useState<RaceEvent | null>(null);
  const [, tick] = useState(0);
  const [toast, showToast] = useToast();
  useEffect(() => { const i = setInterval(() => tick((x) => x + 1), 100); return () => clearInterval(i); }, []);

  const groups = useMemo(() => [...new Set(race.athletes.map((a) => a.group))], [race.athletes]);
  const starts = aliveEvents(events).filter((e) => e.type === 'start').sort((a, b) => b.payload.t! - a.payload.t!);
  const anchor = starts.find((s) => (s.payload.group ?? null) === group) ?? (group ? starts.find((s) => !s.payload.group) : undefined);
  const scope = race.athletes.filter((a) => (group == null || a.group === group) && a.startMs != null).sort((a, b) => a.startMs! - b.startMs!);
  const first = scope[0];
  const t = now();

  // кто стартует следующим (раздельный старт)
  let next: { bib: number; name: string; in: number }[] = [];
  if (anchor && race.startMode === 'individual' && first) {
    next = scope.map((a) => ({ bib: a.bib, name: a.name, in: anchor.payload.t! + (a.startMs! - first.startMs!) - t }))
      .filter((x) => x.in > -2000).slice(0, 4);
  }
  const plannedFirst = first ? dayStart(race.date) + first.startMs! : null;

  const doStart = async () => {
    const at = now();
    buzz([80, 40, 80]);
    await addEvent({ type: 'start', bib: null, payload: { t: at, group }, supersedes: null }, Date.now());
    showToast(`СТАРТ ${fmtClock(at)}`);
  };

  return (
    <div className="judge">
      <JudgeBar title="Старт" sub={race.name} />
      {groups.length > 1 && (
        <div className="seg" style={{ padding: '8px 8px 0' }}>
          <button className={group == null ? 'on' : ''} onClick={() => setGroup(null)}>Все</button>
          {groups.map((g) => <button key={g} className={group === g ? 'on' : ''} onClick={() => setGroup(g)}>{g}</button>)}
        </div>
      )}
      <div className="startinfo">
        {!anchor ? (
          <>
            <div className="lbl">{race.startMode === 'individual' ? 'Первый участник' : group ? `Общий старт: ${group}` : 'Общий старт'}</div>
            {race.startMode === 'individual' && first ? (
              <div className="big1">№{first.bib} <span>{first.name}</span></div>
            ) : <div className="big1">{group ?? 'все группы'}</div>}
            {race.startMode === 'individual' && plannedFirst && !race.relativeStart && <div className="lbl">по протоколу {fmtClock(plannedFirst, false)}, сейчас {fmtClock(t, false)}</div>}
            <p className="hint">Нажмите СТАРТ в момент старта{race.startMode === 'individual' ? ' первого участника. Остальные стартуют по интервалам протокола' : ''}.</p>
          </>
        ) : (
          <>
            <div className="lbl">От старта {fmtClock(anchor.payload.t!)}</div>
            <div className="stopwatch">{fmtDur(t - anchor.payload.t!)}</div>
            {next.length > 0 && (
              <div className="nextlist">
                {next.map((n, i) => (
                  <div key={n.bib} className={`row ${i === 0 ? 'sel' : ''}`}>
                    <span className="b">{n.bib}</span><span className="n">{n.name}</span>
                    <span className="t" style={{ minWidth: 0, color: n.in < 10000 ? 'var(--warn)' : undefined }}>{n.in > 0 ? fmtDur(n.in, false) : 'старт!'}</span>
                  </div>
                ))}
              </div>
            )}
            {race.startMode === 'individual' && next.length === 0 && <p className="hint">Все участники стартовали.</p>}
          </>
        )}
      </div>
      <div className="action">
        {!anchor ? (
          <button className="finishbtn" onPointerDown={(e) => { e.preventDefault(); doStart(); }}>СТАРТ<small>{group ?? (race.startMode === 'individual' ? `№${first?.bib ?? '—'}` : 'все группы')}</small></button>
        ) : (
          <button className="big" style={{ width: '100%' }} onClick={() => setConfirmVoid(anchor)}>Ошибочный старт — отменить</button>
        )}
      </div>
      {confirmVoid && (
        <Sheet title="Отменить старт?" onClose={() => setConfirmVoid(null)}>
          <p>Старт {fmtClock(confirmVoid.payload.t!)} будет отменён. Результаты пересчитаются от нового нажатия СТАРТ (до него — по времени протокола).</p>
          <button className="big danger" onClick={async () => { await addEvent({ type: 'void', bib: null, payload: { reason: 'ошибочный старт' }, supersedes: confirmVoid.id }); setConfirmVoid(null); }}>Да, отменить старт</button>
        </Sheet>
      )}
      {toast}
    </div>
  );
}
