import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { aliveEvents, fmtClock } from '../core/compute';
import { stateText, WaveIndex, waveLabel, type Cand, type Kind, type Resolution } from '../core/resolve';
import type { Athlete, Race, RaceEvent, Role } from '../core/types';
import { soundPref, unlockAudio, confirmSound } from '../core/audio';
import { clockOk, getState, now, refreshUsage, setRace, setRole, syncClock, useStore } from '../core/store';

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
  return <span className={`clock ${bad ? 'bad' : ''}`} title={bad ? 'Часы не сверены с сервером' : 'Часы сверены'}>{fmtClock(now(), false)}</span>;
}

/**
 * Системная кнопка «Назад» Android (жест или кнопка) работает как «Назад» в приложении.
 * Каждый открытый экран/лист регистрирует обработчик; срабатывает самый верхний.
 * В истории браузера держим одну «пустую» запись, чтобы жест не закрывал приложение.
 */
const backStack: (() => void)[] = [];
let armed = false;
const arm = () => { if (!armed && typeof history !== 'undefined') { history.pushState({ judgeBack: 1 }, ''); armed = true; } };
if (typeof window !== 'undefined') {
  window.addEventListener('popstate', () => {
    armed = false;
    const h = backStack[backStack.length - 1];
    if (h) { arm(); h(); }
  });
}
export function useBack(handler: (() => void) | null) {
  const ref = useRef(handler);
  ref.current = handler;
  const on = handler != null;
  useEffect(() => {
    if (!on) return;
    const fn = () => ref.current?.();
    backStack.push(fn);
    arm();
    return () => { const i = backStack.indexOf(fn); if (i >= 0) backStack.splice(i, 1); };
  }, [on]);
}

export function Sheet({ title, children, onClose }: { title?: string; children: ReactNode; onClose: () => void }) {
  useBack(onClose);
  return (
    <div className="scrim" onClick={onClose}>
      <div className="sheet" role="dialog" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="sheethead">
          <h3>{title}</h3>
          <button className="xbtn" aria-label="Закрыть" onClick={onClose}>✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** Шапка обычных экранов: большая кнопка «‹ Назад» всегда слева сверху */
export function TopBar({ back, onBack, title, sub, right }: { back?: string; onBack?: () => void; title: ReactNode; sub?: ReactNode; right?: ReactNode }) {
  useBack(onBack ?? null);
  return (
    <div className="topbar">
      {onBack && <button className="backbtn" onClick={onBack}><span aria-hidden>‹</span> {back ?? 'Назад'}</button>}
      <div className="tt">{title}{sub && <small>{sub}</small>}</div>
      {right}
    </div>
  );
}

export const ROLES: { r: Role; ic: string; name: string; short?: string; hint: string }[] = [
  { r: 'start', ic: '🚦', name: 'Старт', hint: 'кнопка СТАРТ, отсчёт' },
  { r: 'finish', ic: '🏁', name: 'Финиш', hint: 'время + номер' },
  { r: 'shooting', ic: '🎯', name: 'Стрельбище', short: 'Стрельба', hint: 'промахи по рубежам' },
  { r: 'penalty', ic: '🔁', name: 'Штрафной круг', short: 'Круги', hint: 'пройдено кругов' },
  { r: 'chief', ic: '📋', name: 'Главный судья', short: 'Гл. судья', hint: 'протокол, проверка, Excel' },
];
export const rolesFor = (race: Race | null) => ROLES.filter((x) =>
  (x.r !== 'shooting' || race?.type !== 'ski') && (x.r !== 'penalty' || race?.type === 'laps'));
export const roleInfo = (r: Role | null) => ROLES.find((x) => x.r === r);

/** Плитки ролей: 2 колонки, главный судья — во всю ширину */
export function RoleGrid({ onPick, current, compact }: { onPick: (r: Role) => void; current?: Role | null; compact?: boolean }) {
  const race = useStore((s) => s.race);
  const roles = rolesFor(race);
  return (
    <div className={`rolegrid ${compact ? 'compact' : ''}`}>
      {roles.map((x) => (
        <button key={x.r} className={`roletile ${x.r === 'chief' && roles.length % 2 ? 'wide' : ''} ${current === x.r ? 'on' : ''}`} onClick={() => { buzz(20); onPick(x.r); }} aria-current={current === x.r}>
          <span className="ic" aria-hidden>{current === x.r ? '✓' : x.ic}</span>
          <b>{compact ? x.short ?? x.name : x.name}</b>
          {!compact && <small>{current === x.r ? 'вы здесь' : x.hint}</small>}
        </button>
      ))}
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

/**
 * Шапка экрана судьи. Слева — кнопка с названием роли: это и «меню», и «сменить роль».
 * Системный «Назад» тоже открывает это меню (случайно уйти с финиша нельзя).
 */
export function JudgeBar(_: { title?: string; sub?: string }) {
  const role = useStore((s) => s.role);
  const [menu, setMenu] = useState(false);
  const info = roleInfo(role);
  useBack(menu ? null : () => setMenu(true));
  return (
    <>
      <div className="bar">
        <button className="rolechip" onClick={() => setMenu(true)} aria-label={`${info?.name}. Меню и смена роли`}>
          <span className="ic" aria-hidden>{info?.ic}</span>
          <span className="nm">{info?.short ?? info?.name}</span>
          <span className="car" aria-hidden>▾</span>
        </button>
        <SyncPill onClick={() => setMenu(true)} />
        <Clock />
      </div>
      {menu && <JudgeMenu onClose={() => setMenu(false)} />}
    </>
  );
}

export function JudgeMenu({ onClose }: { onClose: () => void }) {
  const s = useStore((s) => s);
  const [confirmExit, setConfirmExit] = useState(false);
  const [details, setDetails] = useState(false);
  const [clicks, setClicks] = useState(() => soundPref.get('clicks'));
  const demo = !!s.race?.id.startsWith('DEMO');
  const age = s.clockAt ? Math.round((Date.now() - s.clockAt) / 60000) : null;
  const badClock = s.cloud && !demo && !clockOk(s);
  return (
    <Sheet title={`${s.race?.name || 'Гонка'} · ${s.race?.id}`} onClose={onClose}>
      <div className="sheetlbl">Сменить роль</div>
      <RoleGrid compact current={s.role} onPick={(r) => { if (r !== s.role) setRole(r); onClose(); }} />
      {badClock && <div className="err">Часы не сверены{s.clockJump ? ' (на телефоне перевели время)' : ''}. Нажмите «Сверить часы», когда есть сеть.</div>}
      <div className="grid2btn">
        {s.cloud && !demo && <button className="big" onClick={() => syncClock()}>Сверить часы</button>}
        <button className="big" onClick={() => { document.documentElement.requestFullscreen?.().catch(() => {}); onClose(); }}>Во весь экран</button>
        {s.role !== 'start' && s.role !== 'chief' && (
          <button className={`big ${clicks ? '' : 'off'}`} aria-pressed={clicks} onClick={() => { const on = !clicks; soundPref.set('clicks', on); setClicks(on); unlockAudio(); if (on) confirmSound(); }}>
            {clicks ? '🔔 Звук нажатий: вкл' : '🔕 Звук нажатий: выкл'}
          </button>
        )}
      </div>
      <button className="linkbtn" onClick={() => { if (!details) refreshUsage(); setDetails(!details); }}>{details ? '▴ Скрыть' : '▾ Связь, часы, хранилище'}</button>
      {details && (
        <p className="muted" style={{ fontSize: 15 }}>
          Судья: <b>{s.judge || 'не указан'}</b><br />
          {demo ? 'Демо-гонка: данные только на этом телефоне.' : s.cloud ? <>Не отправлено: <b>{s.pending}</b>{s.lastSyncAt && <> · связь {fmtClock(s.lastSyncAt, false)}</>}{s.syncError && <> · ошибка: {s.syncError}</>}</> : 'Облако не настроено: данные только на этом телефоне.'}<br />
          Часы: поправка {s.clockOffset > 0 ? '+' : ''}{(s.clockOffset / 1000).toFixed(2)} с{age != null ? `, замер ${age} мин назад` : ', замера ещё не было'}{s.clockRtt != null && `, задержка ${s.clockRtt} мс`}<br />
          Хранилище: {s.storage === 'indexeddb' ? 'память телефона (переживёт выключение)' : 'ВРЕМЕННОЕ (данные пропадут при закрытии!)'}
          {s.usage && <><br />Занято: {s.usage.bytes != null ? `${(s.usage.bytes / 1048576).toFixed(1)} МБ` : 'н/д'}, гонок на телефоне: {s.usage.races}{s.usage.cleaned > 0 && `, при запуске убрано старых: ${s.usage.cleaned}`}<br /><span style={{ fontSize: 13 }}>Гонки старше 30 дней, где всё отправлено, удаляются с телефона сами (в облаке остаются). Неотправленное не удаляется.</span></>}
        </p>
      )}
      {!confirmExit ? <button className="big ghostdanger" onClick={() => setConfirmExit(true)}>Выйти из гонки</button> : (
        <>
          <p><b>{getState().pending ? `Не отправлено ${getState().pending} записей. Они останутся в телефоне и уйдут при следующем входе в эту гонку.` : 'Все записи отправлены.'}</b></p>
          <button className="big danger" onClick={() => { setRole(null); setRace(null); onClose(); }}>Да, выйти из гонки</button>
        </>
      )}
    </Sheet>
  );
}

/**
 * Участник по набранному номеру. Номер может повторяться в разных забегах:
 * тогда забег определяется сам по статусам (кто с этим номером сейчас на трассе).
 * Если однозначно не получается — судья выбирает забег кнопкой «забег».
 * at — момент отметки (по умолчанию сейчас), kind — что отмечаем.
 */
export function useAthletePick(bib: number | null, kind: Kind, at?: number) {
  const race = useStore((s) => s.race)!;
  const events = useStore((s) => s.events);
  const [ov, setOv] = useState<string | null>(null);
  useEffect(() => setOv(null), [bib]);
  const idx = useMemo(() => new WaveIndex(race, aliveEvents(events)), [race, events]);
  const r: Resolution = bib == null ? { a: null, mode: 'none', cands: [], best: null, warn: null } : idx.resolve(bib, at ?? now(), kind);
  const chosen = ov != null ? r.cands.find((c) => c.a.group === ov) : undefined;
  const a = chosen?.a ?? r.a;
  const cand: Cand | undefined = r.cands.find((c) => c.a === a);
  const multi = r.cands.length > 1;
  return {
    a, r, cand, idx,
    cands: r.cands.map((c) => c.a),
    multi,
    /** забег выбран судьёй вручную */
    manual: !!chosen,
    /** забег подставлен автоматически */
    auto: multi && !chosen && r.mode === 'auto',
    choose: (g: string | null) => setOv(g),
    group: multi ? a?.group : undefined,
    /** что записать в событие: забег и как он выбран */
    wave: (): { group?: string; auto?: boolean } => (multi && a ? { group: a.group, auto: !chosen } : {}),
    /** то же для отметки в другой момент (присвоение номера ранней отметке финиша); null — забег не определён */
    waveAt: (t: number, exclude?: string): { group?: string; auto?: boolean } | null => {
      if (!multi || bib == null) return {};
      if (chosen) return { group: chosen.a.group, auto: false };
      const r2 = idx.resolve(bib, t, kind, exclude);
      return r2.mode === 'auto' && r2.a ? { group: r2.a.group, auto: true } : null;
    },
    owns: (e: RaceEvent) => bib != null && a != null && e.bib === bib && idx.ownerOf(e) === a,
  };
}
export type Pick = ReturnType<typeof useAthletePick>;

/** Список забегов с этим номером и что с каждым сейчас происходит */
export function WaveChooser({ title, cands, best, current, onPick, onClose }: { title: string; cands: Cand[]; best?: Athlete | null; current?: Athlete | null; onPick: (g: string) => void; onClose: () => void }) {
  return (
    <Sheet title={title} onClose={onClose}>
      {cands.map((c) => (
        <button key={c.a.group} className={`big wavebtn ${c.state === 'run' ? 'run' : ''} ${current === c.a ? 'on' : ''}`} onClick={() => { buzz(20); onPick(c.a.group); onClose(); }}>
          <b>{c.a.group}</b>
          <span>{c.a.name} · {stateText(c)}{best === c.a ? ' · вероятнее всего' : ''}</span>
        </button>
      ))}
    </Sheet>
  );
}

export function WaveSwitch({ pick }: { pick: Pick }) {
  const [open, setOpen] = useState(false);
  if (!pick.multi) return null;
  const need = !pick.a;
  return (
    <>
      <button className={`stagebtn ${need ? 'need' : ''}`} aria-label="Выбрать забег" onClick={() => setOpen(true)}>
        забег<b>{need ? '?' : '⇄'}</b>
      </button>
      {open && <WaveChooser title={`№${pick.cands[0].bib}: какой забег?`} cands={pick.r.cands} best={pick.r.best} current={pick.a} onPick={pick.choose} onClose={() => setOpen(false)} />}
    </>
  );
}

/** Строка про участника на панели номера: фамилия, забег крупно и сколько он на трассе */
export function AthleteLine({ pick }: { pick: Pick }) {
  const { r, a, cand } = pick;
  if (!r.cands.length) return <span className="tag bad">Нет в протоколе</span>;
  if (!a) {
    const running = r.cands.filter((c) => c.state === 'run').length;
    return <span className="tag warn">{running ? `На трассе ${running} с этим №` : 'С этим № никого на трассе'}: выберите забег</span>;
  }
  const odd = pick.multi && cand && cand.state !== 'run';
  if (pick.multi) return (
    <>
      <span className={`wavetag ${odd ? 'warn' : pick.auto ? 'ok' : 'man'}`}>{waveLabel(pick.idx.race, a.group)} · {pick.auto ? 'авто' : 'вручную'}</span>
      {a.name}{a.ooc ? ' (ВК)' : ''}
      <small>{cand ? stateText(cand) : ''}</small>
      {r.warn && a === r.a && <span className="tag warn" style={{ marginTop: 2 }}>{r.warn}</span>}
    </>
  );
  return (
    <>
      {a.name}{a.ooc ? ' (ВК)' : ''}
      <small>{a.group}{a.team ? ` · ${a.team}` : ''}</small>
      {r.warn && <span className="tag warn" style={{ marginTop: 2 }}>{r.warn}</span>}
    </>
  );
}
