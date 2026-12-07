import { useEffect, useRef, useState, type ReactNode } from 'react';
import { aliveEvents, eventTime, fmtClock, pickAthlete, roleName } from '../core/compute';
import type { Athlete, RaceEvent } from '../core/types';
import { clockOk, getState, now, setRace, setRole, syncClock, useStore } from '../core/store';

export const buzz = (ms: number | number[] = 40) => { try { navigator.vibrate?.(ms); } catch { /* нет вибро */ } };

export function Keypad({ value, onChange, max = 3, okLabel, onOk, okDisabled }: {
  value: string; onChange: (v: string) => void; max?: number; okLabel?: ReactNode; onOk?: () => void; okDisabled?: boolean;
}) {
  const press = (d: string) => { buzz(15); onChange(value.length >= max ? value : (value + d).replace(/^0+(?=\d)/, '')); };
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      if (/^\d$/.test(e.key)) press(e.key);
      else if (e.key === 'Backspace') onChange(value.slice(0, -1));
      else if (e.key === 'Enter' && onOk && !okDisabled) onOk();
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  });
  return (
    <div className="keypad">
      {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
        <button key={d} className="key" onClick={() => press(d)}>{d}</button>
      ))}
      <button className="key fn" aria-label="Стереть" onClick={() => { buzz(15); onChange(value.slice(0, -1)); }} onContextMenu={(e) => { e.preventDefault(); onChange(''); }}>⌫</button>
      <button className="key" onClick={() => press('0')}>0</button>
      {onOk ? <button className="key ok" disabled={okDisabled} onClick={() => { buzz(30); onOk(); }}>{okLabel ?? '✓'}</button> : <button className="key fn" onClick={() => onChange('')}>C</button>}
    </div>
  );
}

export function SyncPill({ onClick }: { onClick?: () => void }) {
  const demo = useStore((s) => s.race?.id.startsWith('DEMO'));
  const s = { cloud: useStore((s) => s.cloud), pending: useStore((s) => s.pending), err: useStore((s) => s.syncError), online: useStore((s) => s.online) };
  // коротко, чтобы влезало в шапку телефона 360 px
  let cls = 'ok', txt = '✓ ушло';
  if (demo) { cls = 'local'; txt = 'демо'; }
  else if (!s.cloud) { cls = 'local'; txt = 'локально'; }
  else if (!s.online || (s.err && s.pending)) { cls = 'off'; txt = `нет сети ${s.pending}`; }
  else if (s.pending) { cls = 'wait'; txt = `↑ ${s.pending}`; }
  return <button className={`pill ${cls}`} onClick={onClick} aria-label="Статус отправки">{txt}</button>;
}

export function Clock() {
  const [, setT] = useState(0);
  useEffect(() => { const i = setInterval(() => setT((x) => x + 1), 250); return () => clearInterval(i); }, []);
  const s = getState();
  const bad = s.cloud && !s.race?.id.startsWith('DEMO') && !clockOk(s);
  return <span className={`clock ${bad ? 'bad' : ''}`} title={bad ? 'Часы не сверены с сервером' : 'Часы сверены'}>{bad && '⚠ '}{fmtClock(now(), false)}</span>;
}

export function Sheet({ title, children, onClose }: { title?: string; children: ReactNode; onClose: () => void }) {
  return (
    <div className="scrim" onClick={onClose}>
      <div className="sheet" role="dialog" aria-label={title} onClick={(e) => e.stopPropagation()}>
        {title && <h3>{title}</h3>}
        {children}
        <button className="big" onClick={onClose}>Закрыть</button>
      </div>
    </div>
  );
}

export function useToast() {
  const [t, setT] = useState<{ text: string; bad?: boolean } | null>(null);
  const ref = useRef<number | undefined>(undefined);
  const show = (text: string, bad = false) => {
    setT({ text, bad });
    clearTimeout(ref.current);
    ref.current = window.setTimeout(() => setT(null), 1600);
  };
  const el = t ? <div className={`toast ${t.bad ? 'bad' : ''}`} role="status">{t.text}</div> : null;
  return [el, show] as const;
}

/** экран не гаснет, пока открыт режим судейства */
export function useWakeLock() {
  useEffect(() => {
    let lock: any = null;
    const get = async () => { try { lock = await (navigator as any).wakeLock?.request('screen'); } catch { /* не поддерживается */ } };
    get();
    const v = () => { if (!document.hidden) get(); };
    document.addEventListener('visibilitychange', v);
    return () => { document.removeEventListener('visibilitychange', v); lock?.release?.(); };
  }, []);
}

export function JudgeBar({ title, sub }: { title: string; sub?: string }) {
  const [menu, setMenu] = useState(false);
  return (
    <>
      <div className="bar">
        <div className="title">{title}{sub && <small>{sub}</small>}</div>
        <SyncPill onClick={() => setMenu(true)} />
        <Clock />
        <button className="menu" aria-label="Меню" onClick={() => setMenu(true)}>⋮</button>
      </div>
      {menu && <JudgeMenu onClose={() => setMenu(false)} />}
    </>
  );
}

export function JudgeMenu({ onClose }: { onClose: () => void }) {
  const s = useStore((s) => s);
  const [confirmExit, setConfirmExit] = useState(false);
  const age = s.clockAt ? Math.round((Date.now() - s.clockAt) / 60000) : null;
  return (
    <Sheet title="Меню" onClose={onClose}>
      <p>Гонка <b>{s.race?.id}</b> · {s.race?.name}<br />Роль: <b>{roleName(s.role ?? '')}</b>{s.judge && <> · {s.judge}</>}</p>
      <p className="muted" style={{ fontSize: 15 }}>
        {s.cloud ? <>Не отправлено: <b>{s.pending}</b>{s.lastSyncAt && <> · связь {fmtClock(s.lastSyncAt, false)}</>}{s.syncError && <> · ошибка: {s.syncError}</>}</> : 'Облако не настроено: данные только на этом телефоне.'}<br />
        {s.cloud && !clockOk(s) && <b style={{ color: 'var(--bad)' }}>Часы не сверены{s.clockJump ? ' (системное время на телефоне перевели)' : ''}. Нажмите «Сверить часы», когда есть сеть.<br /></b>}
        Часы: поправка {s.clockOffset > 0 ? '+' : ''}{(s.clockOffset / 1000).toFixed(2)} с{age != null ? `, замер ${age} мин назад` : ', замера ещё не было'}{s.clockRtt != null && `, задержка ${s.clockRtt} мс`}<br />
        Хранилище: {s.storage === 'indexeddb' ? 'память телефона (переживёт выключение)' : 'ВРЕМЕННОЕ (данные пропадут при закрытии!)'}
      </p>
      {s.cloud && <button className="big" onClick={() => syncClock()}>Сверить часы с сервером</button>}
      <button className="big" onClick={() => document.documentElement.requestFullscreen?.().catch(() => {})}>Во весь экран</button>
      <button className="big" onClick={() => { setRole(null); onClose(); }}>Сменить роль</button>
      {!confirmExit ? <button className="big danger" onClick={() => setConfirmExit(true)}>Выйти из гонки</button> : (
        <>
          <p><b>{getState().pending ? `Не отправлено ${getState().pending} записей. Они останутся в телефоне и уйдут при следующем входе в эту гонку.` : 'Все записи отправлены.'}</b></p>
          <button className="big danger" onClick={() => { setRole(null); setRace(null); onClose(); }}>Да, выйти</button>
        </>
      )}
    </Sheet>
  );
}

/**
 * Участник по набранному номеру. Если номер есть в нескольких забегах, берётся забег,
 * стартовавший последним; судья может переключить кнопкой «забег ⇄».
 */
export function useAthletePick(bib: number | null) {
  const race = useStore((s) => s.race)!;
  const events = useStore((s) => s.events);
  const [ov, setOv] = useState<string | null>(null);
  useEffect(() => setOv(null), [bib]);
  const starts = aliveEvents(events).filter((e) => e.type === 'start');
  if (bib == null) return { a: null as Athlete | null, cands: [] as Athlete[], cycle: () => {}, group: undefined as string | undefined, owns: (_e: RaceEvent) => false };
  const { a, cands } = pickAthlete(race, starts, bib, ov, now());
  const cycle = () => { const i = a ? cands.indexOf(a) : -1; setOv(cands[(i + 1) % cands.length].group); };
  const owns = (e: RaceEvent) => e.bib === bib && (cands.length <= 1 || pickAthlete(race, starts, bib, e.payload.group, eventTime(e)).a === a);
  return { a, cands, cycle, group: cands.length > 1 ? a?.group : undefined, owns };
}

export function WaveSwitch({ pick }: { pick: ReturnType<typeof useAthletePick> }) {
  if (pick.cands.length < 2) return null;
  return (
    <button className="stagebtn" aria-label="Сменить забег" onClick={pick.cycle}>
      забег<b>⇄</b>
    </button>
  );
}

/** Строка про участника на панели номера */
export function AthleteLine({ pick }: { pick: ReturnType<typeof useAthletePick> }) {
  if (!pick.cands.length) return <span className="tag bad">Нет в протоколе</span>;
  if (!pick.a) return <span className="tag warn">Номер есть в {pick.cands.length} забегах — нажмите «забег ⇄»</span>;
  return <>{pick.a.name}{pick.a.ooc ? ' (ВК)' : ''}<small>{pick.a.group}{pick.a.team ? ` · ${pick.a.team}` : ''}</small></>;
}
