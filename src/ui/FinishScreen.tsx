import { useMemo, useRef, useState } from 'react';
import { aliveEvents, fmtClock } from '../core/compute';
import { addEvent, now, useStore } from '../core/store';
import type { RaceEvent } from '../core/types';
import { buzz, JudgeBar, Keypad, Sheet, useToast, useWakeLock } from './common';

/**
 * Финиш. Два сценария на одном экране:
 *  а) успел набрать номер → жмёт ФИНИШ: время и номер записаны вместе;
 *  б) толпа → жмёт ФИНИШ без номера столько раз, сколько людей, потом
 *     набирает номера по порядку и жмёт «✓»: номер уходит самой ранней отметке без номера.
 */
export function FinishScreen() {
  useWakeLock();
  const race = useStore((s) => s.race)!;
  const events = useStore((s) => s.events);
  const deviceId = useStore((s) => s.deviceId);
  const [buf, setBuf] = useState('');
  const [sel, setSel] = useState<RaceEvent | null>(null);
  const [menuFor, setMenuFor] = useState<RaceEvent | null>(null);
  const [flash, setFlash] = useState(false);
  const [toast, showToast] = useToast();
  const lastTap = useRef(0);

  const alive = useMemo(() => aliveEvents(events), [events]);
  const mine = useMemo(() => alive.filter((e) => e.type === 'finish' && e.deviceId === deviceId).sort((a, b) => b.payload.t! - a.payload.t!), [alive, deviceId]);
  const unassigned = mine.filter((e) => e.bib == null);
  const oldestUn = unassigned[unassigned.length - 1];
  const finishedBy = useMemo(() => {
    const m = new Map<number, number>();
    alive.forEach((e) => { if (e.type === 'finish' && e.bib != null) m.set(e.bib, e.payload.t!); });
    return m;
  }, [alive]);

  const bib = buf ? Number(buf) : null;
  const ath = bib != null ? race.athletes.find((a) => a.bib === bib) : undefined;
  const target = sel ?? oldestUn ?? null;

  const onFinish = async () => {
    const t = now();
    if (t - lastTap.current < 120) return; // защита от дребезга одного касания
    lastTap.current = t;
    buzz(60);
    setFlash(true);
    setTimeout(() => setFlash(false), 120);
    await addEvent({ type: 'finish', bib, payload: { t }, supersedes: null });
    setBuf('');
    setSel(null);
  };

  const onAssign = async () => {
    if (!target || bib == null) return;
    await addEvent({ type: 'finish', bib, payload: { t: target.payload.t }, supersedes: target.id });
    showToast(`№${bib} → ${fmtClock(target.payload.t!)}`);
    setBuf('');
    setSel(null);
  };

  const rowName = (b: number | null) => {
    if (b == null) return '';
    const a = race.athletes.find((x) => x.bib === b);
    return a ? `${a.name} · ${a.group}` : 'нет в протоколе!';
  };

  let info: React.ReactNode = <span className="muted">Наберите номер. Можно и после отметки.</span>;
  if (bib != null) {
    const done = finishedBy.get(bib);
    info = (
      <>
        {ath ? <>{ath.name}<small>{ath.group}{ath.team ? ` · ${ath.team}` : ''}</small></> : <span className="tag bad">Нет в протоколе</span>}
        {done != null && <span className="tag warn" style={{ marginTop: 4 }}>Уже финишировал {fmtClock(done)}</span>}
      </>
    );
  }

  return (
    <div className="judge">
      <JudgeBar title="Финиш" sub={race.name} />
      <div className="recent">
        <div className="hdr"><span>Отметки</span>{unassigned.length > 0 && <b>без номера: {unassigned.length}</b>}</div>
        {mine.length === 0 && <div className="row"><span className="n" style={{ whiteSpace: "normal" }}>Отметок пока нет. Жмите ФИНИШ в момент пересечения линии.</span></div>}
        {mine.slice(0, 8).map((e) => (
          <button key={e.id} className={`row ${e.bib == null ? 'empty' : ''} ${sel?.id === e.id || (target?.id === e.id && bib != null) ? 'sel' : ''}`} onClick={() => setMenuFor(e)}>
            <span className="t">{fmtClock(e.payload.t!)}</span>
            <span className="b">{e.bib ?? 'без №'}</span>
            <span className="n">{rowName(e.bib)}</span>
          </button>
        ))}
      </div>
      <div className="bibpanel">
        <div className={`num ${buf ? '' : 'placeholder'}`}>{buf || '№ —'}</div>
        <div className="info">{info}</div>
      </div>
      <Keypad value={buf} onChange={setBuf} onOk={onAssign} okDisabled={!target || bib == null}
        okLabel={target ? <>✓<br /><span style={{ fontSize: 15 }}>{fmtClock(target.payload.t!)}</span></> : '✓'} />
      <div className="action">
        <button className={`finishbtn ${flash ? 'flash' : ''}`} onPointerDown={(e) => { e.preventDefault(); onFinish(); }} onKeyDown={(e) => { if (e.key === ' ') onFinish(); }}>
          ФИНИШ<small>{bib != null ? `с номером ${bib}` : 'без номера'}</small>
        </button>
      </div>
      {menuFor && (
        <Sheet title={`Отметка ${fmtClock(menuFor.payload.t!)}`} onClose={() => setMenuFor(null)}>
          <p>{menuFor.bib != null ? <>Номер <b>{menuFor.bib}</b> · {rowName(menuFor.bib)}</> : 'Номер не присвоен.'}</p>
          <button className="big primary" onClick={() => { setSel(menuFor); setMenuFor(null); }}>
            {menuFor.bib == null ? 'Присвоить номер' : 'Исправить номер'}
          </button>
          <p className="muted" style={{ fontSize: 15 }}>Затем наберите номер и нажмите ✓.</p>
          <button className="big danger" onClick={async () => { await addEvent({ type: 'void', bib: menuFor.bib, payload: { reason: 'удалено судьёй финиша' }, supersedes: menuFor.id }); setMenuFor(null); showToast('Отметка удалена', true); }}>
            Удалить отметку (лишнее нажатие)
          </button>
        </Sheet>
      )}
      {toast}
    </div>
  );
}
