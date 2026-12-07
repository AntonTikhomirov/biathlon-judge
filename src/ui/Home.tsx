import { useState } from 'react';
import { demoRace } from '../core/demo';
import { importEvents, joinRace, newRaceId, setRace, setRole, useStore } from '../core/store';
import type { Race, RaceType, Role } from '../core/types';

const ROLES: { role: Role; ic: string; name: string; desc: string }[] = [
  { role: 'start', ic: '🚦', name: 'Старт', desc: 'одно нажатие — ноль гонки для всех' },
  { role: 'finish', ic: '🏁', name: 'Финиш', desc: 'отметки времени и номера' },
  { role: 'shooting', ic: '🎯', name: 'Стрельбище', desc: 'промахи на каждом рубеже' },
  { role: 'penalty', ic: '🔁', name: 'Штрафной круг', desc: 'пройденные штрафные круги' },
];

export function Home() {
  const race = useStore((s) => s.race);
  const cloud = useStore((s) => s.cloud);
  const qs = new URLSearchParams(location.search);
  const [mode, setMode] = useState<'start' | 'join' | 'create'>(qs.get('race') || race ? 'join' : 'start');
  const [code, setCode] = useState(qs.get('race') ?? race?.id ?? '');
  const [judge, setJudge] = useState(useStore((s) => s.judge));
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const pick = async (role: Role) => {
    setErr('');
    setBusy(true);
    try {
      if (!race || race.id !== code.trim().toUpperCase()) await joinRace(code);
      setRole(role, judge.trim());
      document.documentElement.requestFullscreen?.().catch(() => {});
    } catch (e: any) { setErr(e.message ?? String(e)); }
    setBusy(false);
  };

  if (mode === 'create') return <CreateRace onBack={() => setMode('start')} />;

  if (mode === 'join') {
    const raceOk = !!race && race.id === code.trim().toUpperCase();
    return (
      <div className="page">
        <h1>Подключиться к гонке</h1>
        <div className="field"><label htmlFor="code">Код гонки (у главного судьи)</label>
          <input id="code" className="codeinput" maxLength={6} autoCapitalize="characters" autoComplete="off" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} />
        </div>
        <div className="field"><label htmlFor="jn">Ваша фамилия (для журнала)</label>
          <input id="jn" value={judge} onChange={(e) => setJudge(e.target.value)} autoComplete="family-name" />
        </div>
        {err && <div className="err">{err}</div>}
        <h2>Ваша точка</h2>
        <div className="tiles">
          {ROLES.map((r) => (
            <button key={r.role} className="tile" disabled={busy || code.trim().length < 4 || (r.role !== 'finish' && r.role !== 'start' && raceOk && race!.type === 'ski') || (r.role === 'penalty' && raceOk && race!.type !== 'laps')} onClick={() => pick(r.role)}>
              <span className="ic" aria-hidden>{r.ic}</span><div><b>{r.name}</b><span>{r.desc}</span></div>
            </button>
          ))}
        </div>
        {!cloud && <div className="note">Облако не настроено: подключиться можно только к гонке, созданной на этом же устройстве.</div>}
        <button className="big" onClick={() => setMode('start')}>Назад</button>
      </div>
    );
  }

  return (
    <div className="page">
      <h1>Судья. Биатлон</h1>
      <p className="sub">Электронный дубль бумажного протокола: результаты сразу после финиша.</p>
      <div className="tiles">
        <button className="tile dark" onClick={() => setMode('join')}><span className="ic" aria-hidden>📱</span><div><b>Я судья на точке</b><span>старт, финиш, стрельбище, штрафной круг</span></div></button>
        <button className="tile" onClick={() => { if (race) setRole('chief'); else setMode('create'); }}><span className="ic" aria-hidden>📋</span><div><b>Главный судья</b><span>{race ? `продолжить: ${race.name}` : 'создать гонку, протокол, результаты'}</span></div></button>
        {race && <button className="tile" onClick={() => setMode('create')}><span className="ic" aria-hidden>＋</span><div><b>Новая гонка</b><span>создать другую</span></div></button>}
        <button className="tile" onClick={async () => { const { race: r, events } = demoRace('DEMO' + newRaceId().slice(0, 2)); await setRace(r); await importEvents(events, true); setMode('join'); setCode(r.id); }}>
          <span className="ic" aria-hidden>🧪</span><div><b>Демо-гонка</b><span>20 участников, часть уже на финише</span></div>
        </button>
      </div>
    </div>
  );
}

const TYPES: { t: RaceType; name: string }[] = [
  { t: 'time', name: 'Штрафное время' },
  { t: 'laps', name: 'Штрафные круги' },
  { t: 'ski', name: 'Лыжная, без стрельбы' },
];

export function CreateRace({ onBack }: { onBack: () => void }) {
  const today = new Date().toISOString().slice(0, 10);
  const [r, setR] = useState<Race>({ id: newRaceId(), name: '', place: '', date: today, type: 'time', startMode: 'individual', stages: 2, penaltySec: 60, missedLapSec: 60, rounding: 'tenth', athletes: [], updatedAt: Date.now() });
  return (
    <div className="page">
      <h1>Новая гонка</h1>
      <RaceForm r={r} onChange={setR} />
      <button className="big go" disabled={!r.name.trim()} onClick={async () => { await setRace({ ...r, updatedAt: Date.now() }, { publish: true }); setRole('chief'); }}>Создать и перейти к протоколу</button>
      <button className="big" onClick={onBack}>Назад</button>
    </div>
  );
}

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
          {r.type === 'time' && <div className="field"><label>Штраф за промах, сек</label><input type="number" inputMode="numeric" value={r.penaltySec} onChange={(e) => up({ penaltySec: +e.target.value })} /></div>}
          {r.type === 'laps' && <div className="field"><label>Штраф за непройденный круг, сек</label><input type="number" inputMode="numeric" value={r.missedLapSec} onChange={(e) => up({ missedLapSec: +e.target.value })} /></div>}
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
