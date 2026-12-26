import { useMemo, useState } from 'react';
import { confirmSound } from '../core/audio';
import { aliveEvents, eventTime, fmtClock, penaltyText } from '../core/compute';
import { addEvent, now, useStore } from '../core/store';
import type { RaceEvent } from '../core/types';
import { AthleteLine, buzz, JudgeBar, Keypad, Sheet, useAthletePick, useToast, useWakeLock, WaveSwitch } from './common';

/** Быстрее этого штрафной круг не пройти: повтор раньше — почти наверняка двойное нажатие */
const DOUBLE_TAP_SEC = 20;

/**
 * Штрафной круг. Судья не считает круги: на круге несколько спортсменов сразу.
 * Он набирает номер того, кто проехал мимо, и жмёт «+1 КРУГ». Каждая отметка — один проезд,
 * в протокол идёт сумма, а сверка с промахами делается автоматически после финиша.
 */
export function PenaltyScreen() {
  useWakeLock();
  const events = useStore((s) => s.events);
  const deviceId = useStore((s) => s.deviceId);
  const [buf, setBuf] = useState('');
  const [menuFor, setMenuFor] = useState<RaceEvent | null>(null);
  const [toast, showToast] = useToast();

  const alive = useMemo(() => aliveEvents(events), [events]);
  const allPens = alive.filter((e) => e.type === 'penalty');
  const mine = allPens.filter((e) => e.deviceId === deviceId).sort((a, b) => b.capturedAt - a.capturedAt);
  const bib = buf ? Number(buf) : null;
  const pick = useAthletePick(bib, 'penalty');

  const passes = bib != null ? allPens.filter((e) => pick.owns(e)) : [];
  const done = passes.reduce((t, e) => t + (e.payload.laps ?? 1), 0);
  const shots = bib != null ? alive.filter((e) => e.type === 'shot' && pick.owns(e)) : [];
  // промахи по последней записи каждого рубежа (если стрелковый судья уже внёс)
  const byStage = new Map<number, number>();
  [...shots].sort((a, b) => a.capturedAt - b.capturedAt).forEach((e) => byStage.set(e.payload.stage ?? 0, e.payload.misses ?? 0));
  const misses: number | null = shots.length ? [...byStage.values()].reduce((t, x) => t + x, 0) : null;
  const last = passes.length ? Math.max(...passes.map(eventTime)) : null;
  const ago = last != null ? Math.round((now() - last) / 1000) : null;
  const tooSoon = ago != null && ago < DOUBLE_TAP_SEC;

  // номер проезда для строки списка: какой это по счёту круг у этого спортсмена
  const passNo = (e: RaceEvent) => { const o = pick.idx.ownerOf(e); return allPens.filter((x) => x.bib === e.bib && pick.idx.ownerOf(x) === o && eventTime(x) <= eventTime(e)).length; };

  const save = async () => {
    if (bib == null || !pick.a) return;
    confirmSound();
    buzz([40, 40, 40]);
    await addEvent({ type: 'penalty', bib, payload: { ...pick.wave() }, supersedes: null });
    showToast(`№${bib}${pick.group ? ` (${pick.group})` : ''} · круг ${done + 1} ✓`);
    setBuf('');
  };

  return (
    <div className="judge">
      <JudgeBar />
      <div className="recent">
        <div className="hdr"><span>Отметки (нажать — удалить)</span><span>всего: {mine.length}</span></div>
        {mine.length === 0 && <div className="row"><span className="n" style={{ whiteSpace: 'normal' }}>Спортсмен проехал мимо — наберите его номер и нажмите «+1 КРУГ». Каждая отметка — один круг, считать ничего не нужно.</span></div>}
        {mine.slice(0, 6).map((e) => (
          <button key={e.id} className="row" onClick={() => setMenuFor(e)}>
            <span className="b">{e.bib}</span>
            <span className="t" style={{ minWidth: 0 }}>{fmtClock(eventTime(e), false)}</span>
            <span className="n" style={{ fontWeight: 800, color: 'var(--ink)', fontSize: 18 }}>{e.payload.laps != null ? penaltyText(e) : `круг ${passNo(e)}`}</span>
          </button>
        ))}
      </div>
      <div className="bibpanel">
        <div className={`num ${buf ? '' : 'placeholder'}`}>{buf || '№ —'}</div>
        <div className="info">
          {bib == null && <span className="muted">Наберите номер</span>}
          {bib != null && <AthleteLine pick={pick} />}
          {bib != null && pick.a && (
            <span className={`tag ${misses != null && done >= misses ? 'warn' : 'ok'}`} style={{ marginTop: 4 }}>
              кругов {done}{misses != null ? ` из ${misses}` : ''}
            </span>
          )}
          {tooSoon && <span className="tag bad" style={{ marginTop: 4, marginLeft: 4 }}>отмечен {ago} с назад</span>}
        </div>
        <WaveSwitch pick={pick} />
      </div>
      <Keypad value={buf} onChange={setBuf} />
      <div className="action">
        <button className={`finishbtn ${tooSoon ? 'warnbtn' : ''}`} disabled={bib == null || !pick.a} onClick={save}>
          +1 КРУГ
          <small>{bib == null ? 'сначала номер' : !pick.a ? (pick.multi ? 'выберите забег' : 'проверьте номер') : tooSoon ? `ещё раз? №${bib} был ${ago} с назад` : `№${bib} · будет круг ${done + 1}`}</small>
        </button>
      </div>
      {menuFor && (
        <Sheet title={`№${menuFor.bib} · ${fmtClock(eventTime(menuFor), false)}`} onClose={() => setMenuFor(null)}>
          <p>Отметили не тот номер или нажали дважды? Удалите отметку. Если номер перепутан, после удаления отметьте правильный.</p>
          <button className="big danger" onClick={async () => { await addEvent({ type: 'void', bib: menuFor.bib, payload: { reason: 'удалено судьёй' }, supersedes: menuFor.id }); setMenuFor(null); showToast('Отметка удалена', true); }}>
            Удалить эту отметку
          </button>
        </Sheet>
      )}
      {toast}
    </div>
  );
}
