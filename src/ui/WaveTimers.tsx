import { useEffect, useMemo, useState } from 'react';
import { aliveEvents, compute, fmtClock, fmtDur } from '../core/compute';
import { addEvent, now, useStore } from '../core/store';
import { waveName, waveRuns, type WaveRun } from '../core/waves';
import { buzz, Sheet } from './common';

/** сколько показывать остановленный забег на финише (чтобы успеть вернуть ошибочный стоп) */
const KEEP_CLOSED_MS = 10 * 60000;
const hm = (t: number) => fmtClock(t, false).slice(0, 5);

/**
 * Секундомеры забегов с кнопкой «Стоп». Когда забег отбежал, судья останавливает его:
 * секундомер встаёт, у главного судьи оставшиеся без финиша — «нет финиша» с подсказкой в «Проверить».
 * Ошибочный стоп отменяется кнопкой «Вернуть» (запись void).
 */
export function WaveTimers({ compact }: { compact?: boolean }) {
  const race = useStore((s) => s.race)!;
  const events = useStore((s) => s.events);
  const [, tick] = useState(0);
  useEffect(() => { const i = setInterval(() => tick((x) => x + 1), 100); return () => clearInterval(i); }, []);
  const [ask, setAsk] = useState<WaveRun | null>(null);
  const runs = useMemo(() => waveRuns(race, aliveEvents(events)), [race, events]);
  const rows = useMemo(() => compute(race, events).rows, [race, events]);
  const t = now();
  const shown = runs.filter((w) => !w.close || (!compact || t - w.close.payload.t! < KEEP_CLOSED_MS));
  if (!shown.length) return null;

  const left = (w: WaveRun) => leftOf(rows, w);
  const resume = (w: WaveRun) => addEvent({ type: 'void', bib: null, payload: { reason: 'стоп забега отменён' }, supersedes: w.close!.id });

  return (
    <div className={`wavetimers ${compact ? 'compact' : ''}`}>
      {shown.map((w) => {
        const n = left(w).length;
        return (
          <div key={w.start.id} className={`wavet ${w.close ? 'closed' : ''}`}>
            <div className="wn">
              <b>{waveName(w)}</b>
              <small>{w.close ? `стоп ${hm(w.close.payload.t!)}` : `старт ${hm(w.start.payload.t!)}`}{n > 0 && <><br />{w.close ? `нет финиша: ${n}` : `на трассе: ${n}`}</>}</small>
            </div>
            <span className="wt">{fmtDur((w.close?.payload.t ?? t) - w.start.payload.t!)}</span>
            {w.close
              ? <button className="sbtn" onClick={() => resume(w)}>Вернуть</button>
              : <button className="sbtn stopbtn" onClick={() => setAsk(w)} aria-label={`Остановить: ${waveName(w)}`}>■ Стоп</button>}
          </div>
        );
      })}
      {ask && <StopWaveSheet w={ask} onClose={() => setAsk(null)} />}
    </div>
  );
}

type Rows = ReturnType<typeof compute>['rows'];
const leftOf = (rows: Rows, w: WaveRun) => rows.filter((r) => r.status === 'RUN' && w.groups.includes(r.a.group));

/** Подтверждение стопа: кто ещё без финиша */
export function StopWaveSheet({ w, onClose }: { w: WaveRun; onClose: () => void }) {
  const race = useStore((s) => s.race)!;
  const events = useStore((s) => s.events);
  const l = useMemo(() => leftOf(compute(race, events).rows, w), [race, events, w]);
  const stop = async () => {
    buzz([60, 40, 60]);
    await addEvent({ type: 'close', bib: null, payload: { t: now(), group: w.group }, supersedes: null });
    onClose();
  };
  return (
    <Sheet title={`Остановить: ${waveName(w)}?`} onClose={onClose}>
      <p>Секундомер забега встанет, гонка для него закончена.</p>
      {l.length > 0 ? (
        <p><span className="tag warn">Без финиша: {l.length}</span><br />
          {l.slice(0, 12).map((r) => `№${r.a.bib}`).join(', ')}{l.length > 12 ? ' …' : ''}<br />
          <span className="muted" style={{ fontSize: 15 }}>Отметки без номера можно присвоить и после стопа. Остальных главный судья увидит в «Проверить» как «нет финиша».</span></p>
      ) : <p><span className="tag ok">Все финишировали</span></p>}
      <button className="big danger" onClick={stop}>■ Да, остановить</button>
      <p className="muted" style={{ fontSize: 15 }}>Ошиблись — нажмите «Вернуть», секундомер пойдёт дальше.</p>
    </Sheet>
  );
}
