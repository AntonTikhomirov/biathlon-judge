import { useEffect, useMemo, useRef, useState } from 'react';
import { announceText, beepAt, canSpeak, ruVoice, soundPref, speak, stopBeeps, unlockAudio } from '../core/audio';
import { aliveEvents, dayStart, fmtClock, fmtDur } from '../core/compute';
import { addEvent, now, useStore } from '../core/store';
import type { RaceEvent } from '../core/types';
import { buzz, JudgeBar, Sheet, useToast, useWakeLock } from './common';
import { StopWaveSheet } from './WaveTimers';
import { waveName, waveRuns, type WaveRun } from '../core/waves';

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
  const [askStop, setAskStop] = useState<WaveRun | null>(null);
  const [, tick] = useState(0);
  const [toast, showToast] = useToast();
  useEffect(() => { const i = setInterval(() => tick((x) => x + 1), 100); return () => clearInterval(i); }, []);

  const groups = useMemo(() => [...new Set(race.athletes.map((a) => a.group))], [race.athletes]);
  const starts = aliveEvents(events).filter((e) => e.type === 'start').sort((a, b) => b.payload.t! - a.payload.t!);
  const anchor = starts.find((s) => (s.payload.group ?? null) === group) ?? (group ? starts.find((s) => !s.payload.group) : undefined);
  const run = anchor ? waveRuns(race, aliveEvents(events)).find((w) => w.start.id === anchor.id) : undefined;
  const closed = run?.close ?? null;
  const scope = race.athletes.filter((a) => (group == null || a.group === group) && a.startMs != null).sort((a, b) => a.startMs! - b.startMs!);
  const first = scope[0];
  const t = now();

  // кто стартует следующим (раздельный старт)
  let next: { bib: number; name: string; in: number }[] = [];
  if (anchor && !closed && race.startMode === 'individual' && first) {
    next = scope.map((a) => ({ bib: a.bib, name: a.name, in: anchor.payload.t! + (a.startMs! - first.startMs!) - t }))
      .filter((x) => x.in > -2000).slice(0, 4);
  }
  const plannedFirst = first ? dayStart(race.date) + first.startMs! : null;

  // ---- звук: отсчёт 5 с и озвучка следующего участника ----
  const [beeps, setBeeps] = useState(() => soundPref.get('beeps'));
  const [voice, setVoice] = useState(() => soundPref.get('voice'));
  const [hasVoice, setHasVoice] = useState(() => !!ruVoice());
  useEffect(() => {
    if (!canSpeak()) return;
    const h = () => setHasVoice(!!ruVoice());
    speechSynthesis.addEventListener('voiceschanged', h);
    return () => speechSynthesis.removeEventListener('voiceschanged', h);
  }, []);
  useEffect(() => { const h = () => unlockAudio(); document.addEventListener('pointerdown', h); return () => document.removeEventListener('pointerdown', h); }, []);
  // кого ждём: после СТАРТ — всех по интервалам; до СТАРТ — первого по времени протокола (если оно не относительное)
  const targets = useMemo(() => {
    if (race.startMode !== 'individual' || !first) return [];
    if (anchor) return scope.map((a) => ({ key: `${anchor.id}:${a.group}#${a.bib}`, a, at: anchor.payload.t! + (a.startMs! - first.startMs!) }));
    if (!race.relativeStart && plannedFirst) return [{ key: `plan:${first.group}#${first.bib}`, a: first, at: plannedFirst }];
    return [];
  }, [race, anchor?.id, group, first?.bib]); // eslint-disable-line react-hooks/exhaustive-deps
  const fired = useRef(new Set<string>());
  const cfg = useRef({ beeps, voice, targets });
  cfg.current = { beeps, voice, targets };
  useEffect(() => () => { stopBeeps(); if (canSpeak()) speechSynthesis.cancel(); }, [anchor?.id]);
  useEffect(() => {
    const i = setInterval(() => {
      const { beeps, voice, targets } = cfg.current;
      const t0 = now();
      targets.forEach((x, k) => {
        const left = x.at - t0;
        if (left < -1000 || left > 20000) return;
        const prev = k > 0 ? targets[k - 1].at : -Infinity;
        const lead = Math.max(6500, Math.min(15000, x.at - prev - 3000)); // успеть сказать до сигналов
        if (voice && left <= lead && left > lead - 4000 && !fired.current.has('v' + x.key)) {
          fired.current.add('v' + x.key);
          speak(announceText(x.a.bib, x.a.name, x.a.say));
        }
        if (beeps && left <= 6000 && left > 0 && !fired.current.has('b' + x.key)) {
          fired.current.add('b' + x.key);
          for (let s = 5; s >= 0; s--) { const d = left - s * 1000; if (d > 30) beepAt(d, s === 0); }
        }
      });
    }, 100);
    return () => clearInterval(i);
  }, []);
  const toggle = (k: 'beeps' | 'voice', on: boolean) => {
    unlockAudio();
    soundPref.set(k, on);
    if (k === 'beeps') { setBeeps(on); if (!on) stopBeeps(); else beepAt(0); }
    else { setVoice(on); if (on) speak('Озвучка включена'); else if (canSpeak()) speechSynthesis.cancel(); }
  };

  const doStart = async () => {
    unlockAudio();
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
      {race.startMode === 'individual' && (
        <div className="soundrow">
          <button className={beeps ? 'on' : ''} aria-pressed={beeps} onClick={() => toggle('beeps', !beeps)}>{beeps ? '🔔' : '🔕'} Отсчёт 5 с</button>
          <button className={voice ? 'on' : ''} aria-pressed={voice} onClick={() => toggle('voice', !voice)}>{voice ? '🗣' : '🤐'} Имена{voice && canSpeak() && !hasVoice ? ' (нет голоса)' : ''}</button>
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
            <div className="lbl">{closed ? `Забег остановлен в ${fmtClock(closed.payload.t!, false)}` : `От старта ${fmtClock(anchor.payload.t!)}`}</div>
            <div className={`stopwatch ${closed ? 'stopped' : ''}`}>{fmtDur((closed?.payload.t ?? t) - anchor.payload.t!)}</div>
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
            {!closed && race.startMode === 'individual' && next.length === 0 && <p className="hint">Все участники стартовали.</p>}
          </>
        )}
      </div>
      <div className="action">
        {!anchor ? (
          <button className="finishbtn" onPointerDown={(e) => { e.preventDefault(); doStart(); }}>СТАРТ<small>{group ?? (race.startMode === 'individual' ? `№${first?.bib ?? '—'}` : 'все группы')}</small></button>
        ) : (
          <div className="grid2btn">
            {run && (closed
              ? <button className="big" onClick={() => addEvent({ type: 'void', bib: null, payload: { reason: 'стоп забега отменён' }, supersedes: closed.id })}>Вернуть секундомер</button>
              : <button className="big danger" onClick={() => setAskStop(run)} aria-label={`Остановить: ${waveName(run)}`}>■ Стоп забега</button>)}
            <button className="big" onClick={() => setConfirmVoid(anchor)}>Ошибочный старт</button>
          </div>
        )}
      </div>
      {confirmVoid && (
        <Sheet title="Отменить старт?" onClose={() => setConfirmVoid(null)}>
          <p>Старт {fmtClock(confirmVoid.payload.t!)} будет отменён. Результаты пересчитаются от нового нажатия СТАРТ (до него — по времени протокола).</p>
          <button className="big danger" onClick={async () => { await addEvent({ type: 'void', bib: null, payload: { reason: 'ошибочный старт' }, supersedes: confirmVoid.id }); setConfirmVoid(null); }}>Да, отменить старт</button>
        </Sheet>
      )}
      {askStop && <StopWaveSheet w={askStop} onClose={() => setAskStop(null)} />}
      {toast}
    </div>
  );
}
