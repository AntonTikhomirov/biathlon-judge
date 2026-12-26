import { useEffect, useRef, useState } from 'react';
import { demoRace } from '../core/demo';
import { getState, importEvents, joinRace, newRaceId, setRace, setRole, useStore } from '../core/store';
import type { Race, RaceType } from '../core/types';
import { LinkTest } from './LinkTest';
import { RoleGrid, Sheet, TopBar } from './common';

/**
 * Навигация:
 *  Главная (нет гонки) → «Подключиться» (код + фамилия) → Выбор роли → экран роли
 *                      → «Создать гонку» → Главный судья
 *                      → «Тест» → проверка связи между телефонами
 *  Гонка выбрана, роль нет → Выбор роли (отсюда же — выход из гонки)
 *  С любого экрана роли: кнопка с названием роли в шапке → смена роли в один тап.
 */
export function Home() {
  const race = useStore((s) => s.race);
  const qs = new URLSearchParams(location.search);
  const linkCode = qs.get('race')?.toUpperCase() ?? null;
  const [mode, setMode] = useState<'start' | 'join' | 'create' | 'test'>(linkCode && race?.id !== linkCode ? 'join' : 'start');

  if (mode === 'create') return <CreateRace onBack={() => setMode('start')} />;
  if (mode === 'join') return <JoinPage initialCode={linkCode ?? ''} onBack={() => setMode('start')} onJoined={() => setMode('start')} />;
  if (mode === 'test') return <LinkTest onBack={() => setMode('start')} />;
  if (race) return <RolePage onNewRace={() => setMode('create')} />;

  return (
    <div className="page">
      <h1>Судья. Биатлон</h1>
      <p className="sub">Электронный дубль бумажного протокола: результаты сразу после финиша.</p>
      <div className="tiles">
        <button className="tile test" onClick={() => setMode('test')}><span className="ic" aria-hidden>📡</span><div><b>Тест. Сначала нажми сюда</b><span>проверить связь между телефонами</span></div></button>
        <button className="tile dark" onClick={() => setMode('join')}><span className="ic" aria-hidden>📱</span><div><b>Подключиться к гонке</b><span>по коду или QR от главного судьи</span></div></button>
        <button className="tile" onClick={() => setMode('create')}><span className="ic" aria-hidden>📋</span><div><b>Создать гонку</b><span>для главного судьи</span></div></button>
        <button className="tile" onClick={async () => { const { race: r, events } = demoRace('DEMO' + newRaceId().slice(0, 2)); await setRace(r); await importEvents(events, true); }}>
          <span className="ic" aria-hidden>🧪</span><div><b>Демо-гонка</b><span>попробовать все роли без интернета</span></div>
        </button>
      </div>
    </div>
  );
}

function JoinPage({ initialCode, onBack, onJoined }: { initialCode: string; onBack: () => void; onJoined: () => void }) {
  const cloud = useStore((s) => s.cloud);
  const [code, setCode] = useState(initialCode);
  const [judge, setJudge] = useState(getState().judge);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setErr(''); setBusy(true);
    try { await joinRace(code); setRole(null, judge.trim()); onJoined(); } catch (e: any) { setErr(e.message ?? String(e)); }
    setBusy(false);
  };
  return (
    <div className="page withbar">
      <TopBar back="Назад" onBack={onBack} title="Подключиться к гонке" />
      <div className="field"><label htmlFor="code">Код гонки (у главного судьи)</label>
        <input id="code" className="codeinput" maxLength={6} autoCapitalize="characters" autoComplete="off" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} onKeyDown={(e) => e.key === 'Enter' && go()} />
      </div>
      <div className="field"><label htmlFor="jn">Ваша фамилия (для журнала)</label>
        <input id="jn" value={judge} onChange={(e) => setJudge(e.target.value)} autoComplete="family-name" onKeyDown={(e) => e.key === 'Enter' && go()} />
      </div>
      {err && <div className="err">{err}</div>}
      <button className="big primary" disabled={busy || code.trim().length < 4} onClick={go}>{busy ? 'Подключаюсь…' : 'Подключиться'}</button>
      {!cloud && <div className="note">Облако не настроено: подключиться можно только к гонке, созданной на этом же устройстве.</div>}
      <p className="sub">Проще всего навести камеру телефона на QR-код у главного судьи: код подставится сам.</p>
    </div>
  );
}

/** Выбор роли: все роли одним экраном, без прокрутки */
function RolePage({ onNewRace }: { onNewRace: () => void }) {
  const race = useStore((s) => s.race)!;
  const judge = useStore((s) => s.judge);
  const pending = useStore((s) => s.pending);
  const [leave, setLeave] = useState(false);
  const [editName, setEditName] = useState(false);
  const [name, setName] = useState(judge);
  return (
    <div className="page withbar">
      <TopBar back="Выйти" onBack={() => setLeave(true)} title={race.name || 'Гонка'} sub={`код ${race.id}`} />
      <h2 style={{ marginTop: 0 }}>Кем вы работаете?</h2>
      <RoleGrid onPick={(r) => { setRole(r); if (r !== 'chief') document.documentElement.requestFullscreen?.().catch(() => {}); }} />
      <button className="linkbtn" onClick={() => setEditName(true)}>Судья: <b>{judge || 'не указан'}</b> ✎</button>
      {leave && (
        <Sheet title="Выйти из гонки?" onClose={() => setLeave(false)}>
          {pending > 0 && <div className="note">Не отправлено записей: <b>{pending}</b>. Они сохранятся в телефоне и уйдут, когда вы снова откроете эту гонку.</div>}
          <button className="big danger" onClick={() => { setRace(null); setLeave(false); }}>Выйти, подключиться к другой</button>
          <button className="big" onClick={() => { setLeave(false); onNewRace(); }}>Создать новую гонку</button>
        </Sheet>
      )}
      {editName && (
        <Sheet title="Ваша фамилия" onClose={() => setEditName(false)}>
          <div className="field"><input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></div>
          <button className="big primary" onClick={() => { setRole(null, name.trim()); setEditName(false); }}>Сохранить</button>
        </Sheet>
      )}
    </div>
  );
}

export function CreateRace({ onBack }: { onBack: () => void }) {
  const today = new Date().toLocaleDateString('sv-SE');
  const [r, setR] = useState<Race>({ id: newRaceId(), name: '', place: '', date: today, type: 'time', startMode: 'individual', stages: 2, penaltySec: 60, missedLapSec: 60, rounding: 'tenth', athletes: [], updatedAt: Date.now() });
  return (
    <div className="page withbar withaction">
      <TopBar back="Назад" onBack={onBack} title="Новая гонка" />
      <RaceForm r={r} onChange={setR} />
      <div className="stickyaction">
        <button className="big go" disabled={!r.name.trim()} onClick={async () => { await setRace({ ...r, updatedAt: Date.now() }, { publish: true }); setRole('chief'); }}>
          {r.name.trim() ? 'Создать гонку' : 'Введите название'}
        </button>
      </div>
    </div>
  );
}

/**
 * Числовое поле для перчаток и экранной клавиатуры: значение можно стереть целиком
 * (нет «030»), при фокусе всё выделяется, поле прокручивается над клавиатурой.
 * Частые значения — кнопками, чтобы клавиатура не понадобилась вовсе.
 */
export function NumField({ label, value, onChange, presets, unit }: { label: string; value: number; onChange: (n: number) => void; presets?: number[]; unit?: string }) {
  const [txt, setTxt] = useState(String(value));
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (document.activeElement !== ref.current) setTxt(String(value)); }, [value]);
  return (
    <div className="field">
      <label>{label}</label>
      {presets && (
        <div className="seg">
          {presets.map((p) => <button key={p} type="button" className={value === p ? 'on' : ''} onClick={() => { onChange(p); setTxt(String(p)); }}>{p}{unit ? ` ${unit}` : ''}</button>)}
        </div>
      )}
      <input
        ref={ref}
        type="text"
        inputMode="numeric"
        pattern="[0-9]*"
        enterKeyHint="done"
        value={txt}
        placeholder={presets ? 'другое значение' : ''}
        onFocus={(e) => { e.target.select(); setTimeout(() => e.target.scrollIntoView({ block: 'center', behavior: 'smooth' }), 350); }}
        onChange={(e) => { const t = e.target.value.replace(/\D/g, '').replace(/^0+(?=\d)/, '').slice(0, 4); setTxt(t); if (t !== '') onChange(+t); }}
        onBlur={() => { if (txt === '') setTxt(String(value)); }}
        onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
      />
    </div>
  );
}

const TYPES: { t: RaceType; name: string }[] = [
  { t: 'time', name: 'Штрафное время' },
  { t: 'laps', name: 'Штрафные круги' },
  { t: 'ski', name: 'Лыжная, без стрельбы' },
];

export function RaceForm({ r, onChange }: { r: Race; onChange: (r: Race) => void }) {
  const up = (p: Partial<Race>) => onChange({ ...r, ...p });
  return (
    <>
      <div className="field"><label>Название</label><input value={r.name} onChange={(e) => up({ name: e.target.value })} placeholder="Первенство города, спринт" /></div>
      <div className="grid2">
        <div className="field"><label>Место</label><input value={r.place} onChange={(e) => up({ place: e.target.value })} /></div>
        <div className="field"><label>Дата</label><input type="date" value={r.date} onChange={(e) => up({ date: e.target.value })} /></div>
      </div>
      <div className="field"><label>Вид гонки</label>
        <div className="seg">{TYPES.map((t) => <button key={t.t} className={r.type === t.t ? 'on' : ''} onClick={() => up({ type: t.t })}>{t.name}</button>)}</div>
      </div>
      <div className="field"><label>Старт</label>
        <div className="seg">
          <button className={r.startMode === 'individual' ? 'on' : ''} onClick={() => up({ startMode: 'individual' })}>Раздельный (время из протокола)</button>
          <button className={r.startMode === 'mass' ? 'on' : ''} onClick={() => up({ startMode: 'mass' })}>Общий (кнопка «Старт»)</button>
        </div>
      </div>
      {r.type !== 'ski' && (
        <div className="grid2">
          <div className="field"><label>Огневых рубежей</label>
            <div className="seg">{[1, 2, 3, 4].map((n) => <button key={n} className={r.stages === n ? 'on' : ''} onClick={() => up({ stages: n })}>{n}</button>)}</div>
          </div>
          {r.type === 'time' && <NumField label="Штраф за промах, сек" value={r.penaltySec} onChange={(n) => up({ penaltySec: n })} presets={[30, 45, 60, 120]} />}
          {r.type === 'laps' && <NumField label="Штраф за непройденный круг, сек" value={r.missedLapSec} onChange={(n) => up({ missedLapSec: n })} presets={[30, 60, 120]} />}
        </div>
      )}
      <div className="field"><label>Точность результата</label>
        <div className="seg">
          <button className={r.rounding === 'tenth' ? 'on' : ''} onClick={() => up({ rounding: 'tenth' })}>до 0,1 с</button>
          <button className={r.rounding === 'sec' ? 'on' : ''} onClick={() => up({ rounding: 'sec' })}>до 1 с</button>
        </div>
      </div>
    </>
  );
}
