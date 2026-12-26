import { useMemo, useState } from 'react';
import { confirmSound } from '../core/audio';
import { aliveEvents } from '../core/compute';
import { addEvent, useStore } from '../core/store';
import type { RaceEvent } from '../core/types';
import { AthleteLine, buzz, JudgeBar, Keypad, Sheet, useAthletePick, useToast, useWakeLock, WaveSwitch } from './common';

const plural = (n: number, one: string, few: string, many: string) => {
  const m10 = n % 10, m100 = n % 100;
  return m10 === 1 && m100 !== 11 ? one : m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20) ? few : many;
};

/**
 * Стрельбище и штрафной круг: набрать номер → одна кнопка с количеством.
 * Нажатие на количество сразу сохраняет запись. Рубеж подставляется сам
 * (первый ещё не внесённый для этого номера), его можно поменять.
 */
export function EntryScreen({ kind }: { kind: 'shot' | 'penalty' }) {
  useWakeLock();
  const race = useStore((s) => s.race)!;
  const events = useStore((s) => s.events);
  const deviceId = useStore((s) => s.deviceId);
  const [buf, setBuf] = useState('');
  const [stageOverride, setStageOverride] = useState<number | null>(null);
  const [menuFor, setMenuFor] = useState<RaceEvent | null>(null);
  const [toast, showToast] = useToast();

  const alive = useMemo(() => aliveEvents(events), [events]);
  const mine = alive.filter((e) => e.type === kind && e.deviceId === deviceId).sort((a, b) => b.capturedAt - a.capturedAt);
  const bib = buf ? Number(buf) : null;
  const pick = useAthletePick(bib, kind);

  const done = bib != null ? new Set(alive.filter((e) => e.type === kind && pick.owns(e)).map((e) => e.payload.stage!)) : new Set<number>();
  let auto = 1;
  while (done.has(auto) && auto < race.stages) auto++;
  const allDone = bib != null && done.size >= race.stages;
  const stage = stageOverride ?? auto;
  const already = done.has(stage);

  const shotHint = kind === 'penalty' && bib != null
    ? alive.filter((e) => e.type === 'shot' && pick.owns(e) && e.payload.stage === stage).map((e) => e.payload.misses!).pop()
    : undefined;

  const save = async (n: number) => {
    if (bib == null || !pick.a) return;
    confirmSound();
    buzz([40, 40, 40]);
    await addEvent({ type: kind, bib, payload: kind === 'shot' ? { stage, misses: n, ...pick.wave() } : { stage, laps: n, ...pick.wave() }, supersedes: null });
    showToast(`№${bib}${pick.group ? ` (${pick.group})` : ''} · рубеж ${stage} · ${n} ${kind === 'shot' ? plural(n, 'промах', 'промаха', 'промахов') : plural(n, 'круг', 'круга', 'кругов')} ✓`);
    setBuf('');
    setStageOverride(null);
  };

  const label = (e: RaceEvent) => {
    const n = kind === 'shot' ? e.payload.misses! : e.payload.laps!;
    return kind === 'shot' ? (n === 0 ? 'чисто' : `${n} ${plural(n, 'промах', 'промаха', 'промахов')}`) : `${n} ${plural(n, 'круг', 'круга', 'кругов')}`;
  };

  return (
    <div className="judge">
      <JudgeBar title={kind === 'shot' ? 'Стрельба' : 'Штр. круг'} sub={`${race.name} · рубежей: ${race.stages}`} />
      <div className="recent">
        <div className="hdr"><span>Последние записи</span><span>всего: {mine.length}</span></div>
        {mine.length === 0 && <div className="row"><span className="n" style={{ whiteSpace: "normal" }}>Наберите номер и нажмите количество {kind === 'shot' ? 'промахов' : 'кругов'}.</span></div>}
        {mine.slice(0, 6).map((e) => (
          <button key={e.id} className="row" onClick={() => setMenuFor(e)}>
            <span className="b">{e.bib}</span>
            <span className="t" style={{ minWidth: 0 }}>р.{e.payload.stage}</span>
            <span className="n" style={{ fontWeight: 800, color: 'var(--ink)', fontSize: 18 }}>{label(e)}</span>
          </button>
        ))}
      </div>
      <div className="bibpanel">
        <div className={`num ${buf ? '' : 'placeholder'}`}>{buf || '№ —'}</div>
        <div className="info">
          {bib == null && <span className="muted">Наберите номер</span>}
          {bib != null && <AthleteLine pick={pick} />}
          {already && <span className="tag warn" style={{ marginTop: 4 }}>Рубеж {stage} уже внесён</span>}
          {!already && allDone && <span className="tag warn" style={{ marginTop: 4 }}>Все рубежи уже внесены</span>}
          {shotHint != null && <span className="tag warn" style={{ marginTop: 4 }}>Промахов на рубеже: {shotHint}</span>}
        </div>
        <WaveSwitch pick={pick} />
        <button className="stagebtn" aria-label="Сменить рубеж" onClick={() => setStageOverride((stage % race.stages) + 1)}>
          рубеж<b>{stage}</b>
        </button>
      </div>
      <Keypad value={buf} onChange={(v) => { setBuf(v); setStageOverride(null); }} />
      <div className="action">
        <div className="counts">
          <div className="lbl">{kind === 'shot' ? 'ПРОМАХОВ' : 'ПРОЙДЕНО КРУГОВ'} — нажатие сохраняет</div>
          {[0, 1, 2, 3, 4, 5].map((n) => (
            <button key={n} className={`cnt ${n === 0 ? 'zero' : ''} ${shotHint === n ? 'hint' : ''}`} disabled={bib == null || !pick.a} onClick={() => save(n)}>
              {n}{n === 0 && <small>{kind === 'shot' ? 'чисто' : 'нет'}</small>}
            </button>
          ))}
        </div>
      </div>
      {menuFor && (
        <Sheet title={`№${menuFor.bib}, рубеж ${menuFor.payload.stage}: ${label(menuFor)}`} onClose={() => setMenuFor(null)}>
          <p>Чтобы исправить: удалите запись и внесите заново.</p>
          <button className="big danger" onClick={async () => { await addEvent({ type: 'void', bib: menuFor.bib, payload: { reason: 'удалено судьёй' }, supersedes: menuFor.id }); setBuf(String(menuFor.bib)); setStageOverride(menuFor.payload.stage!); setMenuFor(null); showToast('Удалено. Внесите заново', true); }}>
            Удалить и внести заново
          </button>
        </Sheet>
      )}
      {toast}
    </div>
  );
}
