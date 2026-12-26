import { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import { akey, aliveEvents, compute, eventTime, fmtClock, fmtDur, parseTimeOfDay, penaltyText, roleName, sectionOf, shotsLine, type ResultRow } from '../core/compute';
import { analyzeMapping, buildAthletes, downloadTemplate, exportProtocol, FIELD_NAMES, guessLevel, learnAliases, readSheet, type Field, type MappingResult, type Sheet as XSheet } from '../core/excel';
import { addEvent, getState, importEvents, now, refreshUsage, reloadCloud, setRace, setRole, syncClock, useStore } from '../core/store';
import type { Athlete, Race, RaceEvent, Status } from '../core/types';
import { announceText, speak, unlockAudio } from '../core/audio';
import { Clock, Sheet, SyncPill, useBack } from './common';
import { WaveIndex } from '../core/resolve';
import { RaceForm } from './Home';

type Tab = 'res' | 'prob' | 'log' | 'ath' | 'race' | 'link';

export function Chief() {
  const race = useStore((s) => s.race)!;
  const events = useStore((s) => s.events);
  const [tab, setTab] = useState<Tab>(race.athletes.length ? 'res' : 'ath');
  const [open, setOpen] = useState<string | null>(null);
  const [startSheet, setStartSheet] = useState(false);
  const c = useMemo(() => compute(race, events), [race, events]);
  const errs = c.problems.filter((p) => p.level === 'error').length;
  const finished = c.rows.filter((r) => r.finishT).length;
  // системный «Назад»: сначала на «Протокол», оттуда — к выбору роли
  useBack(() => { if (tab !== 'res') setTab('res'); else setRole(null); });

  return (
    <div className="chief">
      <div className="chiefhead">
        <div className="top">
          <button className="backbtn" onClick={() => setRole(null)} aria-label="К выбору роли"><span aria-hidden>‹</span> Роли</button>
          <div className="title">{race.name || 'Гонка'} <small>код {race.id} · финиш {finished}/{race.athletes.length}</small></div>
          <div className="topright">
            <SyncPill onClick={() => setTab('link')} />
            <Clock />
            <button className="tbtn go" onClick={() => setStartSheet(true)}>СТАРТ</button>
          </div>
        </div>
        <div className="tabs" role="tablist">
          {([['res', 'Протокол'], ['prob', 'Проверить'], ['log', 'Журнал'], ['ath', 'Участники'], ['race', 'Настройки'], ['link', 'Судьи и QR']] as [Tab, string][]).map(([t, n]) => (
            <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
              {n}{t === 'prob' && c.problems.length > 0 && <span className="cnt-badge" style={{ background: errs ? 'var(--bad)' : 'var(--warn)' }}>{c.problems.length}</span>}
            </button>
          ))}
        </div>
      </div>
      <div className="panel">
        {tab === 'res' && (
          <>
            <div className="toolbar">
              <button className="big primary" onClick={() => exportProtocol(race, events)}>⬇ Скачать Excel</button>
              {c.problems.length > 0 && <button className="big" onClick={() => setTab('prob')}>Проверить: {c.problems.length}</button>}
            </div>
            <Results race={race} rows={c.rows} groups={c.groups} onOpen={setOpen} />
          </>
        )}
        {tab === 'prob' && <Problems c={c} events={events} onOpen={setOpen} />}
        {tab === 'log' && <Log events={events} race={race} />}
        {tab === 'ath' && <Athletes race={race} />}
        {tab === 'race' && <RaceSettings race={race} />}
        {tab === 'link' && <Link race={race} events={events} />}
      </div>
      {open != null && <AthleteSheet race={race} ak={open} row={c.rows.find((r) => akey(r.a) === open)} events={events} onClose={() => setOpen(null)} />}
      {startSheet && <StartSheet race={race} events={events} onClose={() => setStartSheet(false)} />}
    </div>
  );
}

function Results({ race, rows, groups, onOpen }: { race: Race; rows: ResultRow[]; groups: string[]; onOpen: (k: string) => void }) {
  if (!race.athletes.length) return <p>Стартовый протокол пуст. Загрузите его на вкладке «Участники».</p>;
  const tenths = race.rounding === 'tenth';
  return (
    <>
      {groups.map((g) => (
        <div key={g}>
          <div className="grouphdr">{g}</div>
          <table className="res">
            <thead><tr><th>Место</th><th>№</th><th>ФИО</th><th className="smhide">Команда</th>{race.type !== 'ski' && <th>Стрельба</th>}{race.type === 'laps' && <th>Круги</th>}{race.type !== 'ski' && <th className="smhide">Штраф</th>}<th className="smhide">Финиш</th><th>Результат</th><th>Отст.</th><th className="smhide">Замечания</th></tr></thead>
            <tbody>
              {rows.filter((r) => sectionOf(r.a) === g).map((r) => (
                <tr key={akey(r.a)} className={`click ${r.flags.length ? 'flag' : ''}`} onClick={() => onOpen(akey(r.a))}>
                  <td className="num">{r.a.ooc ? 'ВК' : r.place ?? ''}</td>
                  <td className="num">{r.a.bib}</td>
                  <td>{r.a.name}<div className="muted" style={{ fontSize: 13 }}>{r.a.year}</div></td>
                  <td className="smhide">{r.a.team}</td>
                  {race.type !== 'ski' && <td className="time">{shotsLine(r)}</td>}{race.type === 'laps' && <td className="time" style={{ color: r.finishT && r.laps !== r.misses ? 'var(--bad)' : undefined }}>{r.laps}</td>}
                  {race.type !== 'ski' && <td className="smhide">{r.penaltyMs ? fmtDur(r.penaltyMs, false) : ''}</td>}
                  <td className="smhide">{r.finishT ? fmtClock(r.finishT) : ''}</td>
                  <td className="time">{r.status === 'OK' ? fmtDur(r.total, tenths) : r.status === 'RUN' ? <span className="muted">на трассе</span> : <b>{r.status}</b>}</td>
                  <td>{r.gap ? '+' + fmtDur(r.gap, tenths) : ''}</td>
                  <td className="smhide" style={{ color: 'var(--bad)', fontWeight: 700, fontSize: 14 }}>{r.flags.join('; ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </>
  );
}

function Problems({ c, events, onOpen }: { c: ReturnType<typeof compute>; events: RaceEvent[]; onOpen: (k: string) => void }) {
  if (!c.problems.length) return <p style={{ fontSize: 18 }}>✓ Расхождений нет.</p>;
  const byId = new Map(events.map((e) => [e.id, e]));
  return (
    <>
      <p className="muted">Система ничего не исправляет сама. Сверьте с бумагой и решите: отменить лишнюю запись или открыть карточку участника.</p>
      {[...c.problems].sort((a, b) => (a.level === b.level ? 0 : a.level === 'error' ? -1 : 1)).map((p) => (
        <div key={p.key} className={`problem ${p.level}`}>
          <div className="tx">{p.level === 'error' ? '⛔ ' : '⚠️ '}{p.text}</div>
          {p.ak && <button className="sbtn" onClick={() => onOpen(p.ak!)}>Открыть №{p.bib}</button>}
          {p.eventIds.length > 1 && p.eventIds.map((id) => {
            const e = byId.get(id)!;
            return <button key={id} className="sbtn danger" onClick={() => voidEvent(e)}>Отменить {describe(e)}</button>;
          })}
          {p.bib == null && p.eventIds.length === 1 && <AssignBib e={byId.get(p.eventIds[0])!} />}
          {p.wave && byId.get(p.wave.eventId) && p.wave.groups.map((g) => (
            <button key={g} className="sbtn" onClick={() => setWave(byId.get(p.wave!.eventId)!, g)}>Это {g}</button>
          ))}
          {p.eventIds.length === 1 && <button className="sbtn danger" onClick={() => voidEvent(byId.get(p.eventIds[0])!)}>Отменить запись</button>}
        </div>
      ))}
    </>
  );
}

/** главный судья назначает забег записи: новая запись с тем же содержимым и явным забегом */
const setWave = (e: RaceEvent, group: string) => addEvent({ role: 'chief', type: e.type, bib: e.bib, payload: { ...e.payload, t: eventTime(e), group, auto: false, reason: 'забег назначен главным судьёй' }, supersedes: e.id });

const voidEvent = (e: RaceEvent, reason = 'отменено главным судьёй') => addEvent({ role: 'chief', type: 'void', bib: e.bib, payload: { reason }, supersedes: e.id });

function describe(e: RaceEvent): string {
  const p = e.payload;
  const w = e.type !== 'start' && e.type !== 'void' && p.group ? ` · ${p.group}${p.auto ? ' (авто)' : ''}` : '';
  return describe0(e) + w;
}
function describe0(e: RaceEvent): string {
  const p = e.payload;
  switch (e.type) {
    case 'finish': return `финиш ${fmtClock(p.t!)}${e.bib == null ? ' без №' : ''}`;
    case 'shot': return `рубеж ${p.stage}: ${p.misses} пр.`;
    case 'penalty': return penaltyText(e);
    case 'status': return `статус ${p.status}`;
    case 'start': return `старт ${p.group ?? 'всех'} ${fmtClock(p.t!)}`;
    default: return `отмена${p.reason ? ` (${p.reason})` : ''}`;
  }
}

function Log({ events, race }: { events: RaceEvent[]; race: Race }) {
  const alive = new Set(aliveEvents(events).map((e) => e.id));
  const sorted = [...events].sort((a, b) => b.capturedAt + b.clockOffset - (a.capturedAt + a.clockOffset));
  const [file, setFile] = useState('');
  return (
    <>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
        <button className="sbtn" onClick={() => exportJson(race, events)}>Сохранить журнал (JSON)</button>
        <label className="sbtn" style={{ display: 'inline-flex', alignItems: 'center' }}>Загрузить журнал с телефона
          <input type="file" accept=".json,application/json" hidden onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; const n = await importEvents(JSON.parse(await f.text()).events ?? []); setFile(`Добавлено записей: ${n}`); }} />
        </label>
        {file && <b>{file}</b>}
      </div>
      <table className="res">
        <thead><tr><th>Время</th><th>Судья</th><th>Точка</th><th>№</th><th>Запись</th><th>Отправлено</th><th></th></tr></thead>
        <tbody>
          {sorted.map((e) => (
            <tr key={e.id} style={{ opacity: e.type === 'void' || alive.has(e.id) ? 1 : 0.5 }}>
              <td>{fmtClock(e.capturedAt + e.clockOffset)}</td>
              <td>{e.judge || e.deviceId.slice(0, 6)}</td>
              <td>{roleName(e.role)}</td>
              <td className="num">{e.bib ?? '—'}</td>
              <td style={{ textDecoration: e.type !== 'void' && !alive.has(e.id) ? 'line-through' : undefined }}>{describe(e)}</td>
              <td>{e.synced ? '✓' : '…'}</td>
              <td>{e.type !== 'void' && alive.has(e.id) && <button className="sbtn danger" onClick={() => voidEvent(e)}>Отменить</button>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function exportJson(race: Race, events: RaceEvent[]) {
  const url = URL.createObjectURL(new Blob([JSON.stringify({ race: race.id, exportedAt: Date.now(), events })], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url; a.download = `журнал_${race.id}_${getState().deviceId.slice(0, 4)}.json`; document.body.appendChild(a); a.click(); a.remove();
}

function Athletes({ race }: { race: Race }) {
  const [sayFor, setSayFor] = useState<Athlete | null>(null);
  const [sheet, setSheet] = useState<XSheet | null>(null);
  const [map, setMap] = useState<Partial<Record<Field, number>>>({});
  const [auto, setAuto] = useState<MappingResult | null>(null);
  const [err, setErr] = useState('');
  const preview = sheet ? buildAthletes(sheet, map) : null;
  return (
    <>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
        <label className="big primary" style={{ display: 'inline-flex', alignItems: 'center' }}>Загрузить стартовый протокол (xlsx)
          <input type="file" accept=".xlsx" hidden onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; setErr(''); try { const s = await readSheet(f); const a = analyzeMapping(s); setSheet(s); setAuto(a); setMap(a.map); } catch (x: any) { setErr('Не удалось прочитать файл: ' + (x.message ?? x)); } e.target.value = ''; }} />
        </label>
        <button className="big" onClick={downloadTemplate}>Скачать шаблон</button>
      </div>
      {err && <div className="err">{err}</div>}
      {sheet && preview && (
        <div className="note" style={{ marginBottom: 12 }}>
          <ColumnMap key={sheet.headers.join("|") + sheet.rows.length} sheet={sheet} auto={auto} map={map} onChange={setMap} />
          <p>Найдено участников: <b>{preview.athletes.length}</b>{preview.waves > 1 && <>, групп/забегов: <b>{preview.waves}</b> ({[...new Set(preview.athletes.map((a) => a.group))].join('; ')})</>}{preview.athletes.some((a) => a.ooc) && <>, вне конкурса: <b>{preview.athletes.filter((a) => a.ooc).length}</b></>}{preview.errors.length > 0 && <>, замечаний: <b>{preview.errors.length}</b></>}</p>
          {preview.relativeStart && <p>Время старта в файле — интервалы от первого старта (00:30, 01:00…). Ноль гонки задаёт судья на старте кнопкой СТАРТ{preview.waves > 1 ? ', отдельно для каждого забега' : ''}.</p>}
          {preview.errors.slice(0, 10).map((e, i) => <div key={i} style={{ color: 'var(--bad)', fontWeight: 700 }}>{e}</div>)}
          {race.startMode === 'individual' && map.start == null && <div style={{ color: 'var(--bad)', fontWeight: 700 }}>Раздельный старт, но колонка времени старта не выбрана.</div>}
          <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
            <button className="big go" disabled={!preview.athletes.length} onClick={async () => { learnAliases(sheet.headers, map); await setRace({ ...race, athletes: keepSay(race.athletes, preview.athletes), relativeStart: preview.relativeStart, updatedAt: Date.now() }, { publish: true }); setSheet(null); }}>Принять и раздать судьям</button>
            <button className="big" onClick={() => setSheet(null)}>Отмена</button>
          </div>
        </div>
      )}
      <p className="muted">В протоколе: {race.athletes.length} участников, групп: {new Set(race.athletes.map((a) => a.group)).size}.</p>
      <table className="res">
        <thead><tr><th>№</th><th>ФИО</th><th>Озвучка</th><th className="smhide">Г.р.</th><th className="smhide">Команда</th><th className="smhide">Группа</th><th>Старт</th></tr></thead>
        <tbody>{race.athletes.map((a) => <tr key={akey(a)}><td className="num">{a.bib}</td><td>{a.name}</td><td><button className="sbtn" onClick={() => setSayFor(a)} aria-label={`Озвучка: ${a.name}`}>🔊{a.say ? ' ✓' : ''}</button></td><td className="smhide">{a.year}</td><td className="smhide">{a.team}</td><td className="smhide">{a.group}</td><td>{a.startMs != null ? fmtDur(a.startMs, false).padStart(8, '0') : ''}</td></tr>)}</tbody>
      </table>
      {sayFor && <SaySheet race={race} a={sayFor} onClose={() => setSayFor(null)} />}
    </>
  );
}

const LEVEL_UI = {
  ok: { text: 'авто', color: 'var(--go)' },
  warn: { text: 'проверьте', color: 'var(--warn)' },
  bad: { text: 'проверьте', color: 'var(--bad)' },
  need: { text: 'укажите', color: 'var(--bad)' },
  none: { text: 'нет', color: 'var(--muted)' },
} as const;

/** Колонки протокола: уверенные свёрнуты, спорные и ненайденные раскрыты для правки. */
function ColumnMap({ sheet, auto, map, onChange }: { sheet: XSheet; auto: MappingResult | null; map: Partial<Record<Field, number>>; onChange: (m: Partial<Record<Field, number>>) => void }) {
  const [open, setOpen] = useState<Set<Field>>(new Set());
  const fields = Object.keys(FIELD_NAMES) as Field[];
  const level = (f: Field): keyof typeof LEVEL_UI => {
    const g = auto?.guesses.find((x) => x.field === f);
    if (g && map[f] === g.col) return guessLevel(g);
    if (map[f] != null) return 'ok'; // выбрано вручную
    return f === 'bib' || f === 'name' ? 'need' : 'none';
  };
  const assigned = fields.filter((f) => map[f] != null);
  const sure = assigned.filter((f) => level(f) === 'ok').length;
  const taken = new Set(Object.values(map));
  const loose = sheet.headers.map((h, i) => [h, i] as const).filter(([, i]) => !taken.has(i) && sheet.rows.some((r) => String(r[i] ?? '').trim()));
  const sample = (i: number) => String(sheet.rows.find((r) => String(r[i] ?? '').trim())?.[i] ?? '');
  return (
    <>
      <b>Колонки определены автоматически: уверенно {sure} из {assigned.length}.</b>
      {sure < assigned.length && <span> Жёлтые и красные проверьте.</span>}
      <div className="grid2" style={{ marginTop: 8 }}>
        {fields.map((f) => {
          const lv = level(f), ui = LEVEL_UI[lv], i = map[f];
          const folded = lv === 'ok' && i != null && !open.has(f);
          return (
            <div className="field" key={f}>
              <label>{FIELD_NAMES[f]} <span style={{ color: ui.color, fontWeight: 700 }}>· {ui.text}</span></label>
              {folded ? (
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <span style={{ flex: 1 }}>«{sheet.headers[i]}» <span className="muted">напр. {sample(i)}</span></span>
                  <button className="sbtn" aria-label={`Изменить: ${FIELD_NAMES[f]}`} onClick={() => setOpen(new Set(open).add(f))}>✎</button>
                </div>
              ) : (
                <select value={i ?? ''} style={{ borderColor: ui.color }} onChange={(e) => onChange({ ...map, [f]: e.target.value === '' ? undefined : +e.target.value })}>
                  <option value="">— нет —</option>
                  {sheet.headers.map((h, j) => <option key={j} value={j}>{h} (напр. {sample(j)})</option>)}
                </select>
              )}
            </div>
          );
        })}
      </div>
      {loose.length > 0 && <p className="muted">Не используются: {loose.map(([h]) => `«${h}»`).join(', ')}.</p>}
    </>
  );
}

/** Повторная загрузка протокола не теряет поправленное произношение */
const keepSay = (old: Athlete[], next: Athlete[]) => next.map((a) => ({ ...a, say: a.say ?? old.find((o) => o.name === a.name && o.say)?.say }));

function SaySheet({ race, a, onClose }: { race: Race; a: Athlete; onClose: () => void }) {
  const [v, setV] = useState(a.say ?? a.name);
  const save = async (say: string | undefined) => {
    await setRace({ ...race, athletes: race.athletes.map((x) => (akey(x) === akey(a) ? { ...x, say } : x)), updatedAt: Date.now() }, { publish: true });
    onClose();
  };
  return (
    <Sheet title={`№${a.bib} ${a.name}`} onClose={onClose}>
      <p>Так стартёр услышит объявление. Если синтезатор ставит ударение не туда, поставьте <b>+</b> перед ударной гласной: <b>Абен+ов Арм+ан</b>. Можно написать и так, как слышится.</p>
      <div className="field"><label htmlFor="say">Как произносить</label><input id="say" value={v} onChange={(e) => setV(e.target.value)} autoComplete="off" /></div>
      <button className="big primary" onClick={() => { unlockAudio(); speak(announceText(a.bib, a.name, v)); }}>▶ Прослушать</button>
      <div className="grid2btn">
        <button className="big" onClick={() => save(undefined)}>Как в протоколе</button>
        <button className="big go" onClick={() => save(v.trim() && v.trim() !== a.name ? v.trim() : undefined)}>Сохранить</button>
      </div>
      <p className="muted" style={{ fontSize: 14 }}>Голос на этом устройстве может звучать иначе, чем на телефоне стартёра: проверьте там же.</p>
    </Sheet>
  );
}

function RaceSettings({ race }: { race: Race }) {
  const [r, setR] = useState(race);
  const dirty = JSON.stringify(r) !== JSON.stringify(race);
  return (
    <div className="withaction" style={{ maxWidth: 720, display: 'flex', flexDirection: 'column', gap: 12 }}>
      <RaceForm r={r} onChange={setR} />
      <p className="muted">Результаты пересчитываются из журнала, поэтому настройки можно менять и после старта.</p>
      {dirty && (
        <div className="stickyaction">
          <div className="grid2btn"><button className="big" onClick={() => setR(race)}>Отменить</button><button className="big go" onClick={() => setRace({ ...r, updatedAt: Date.now() }, { publish: true })}>Сохранить</button></div>
        </div>
      )}
    </div>
  );
}

function Link({ race, events }: { race: Race; events: RaceEvent[] }) {
  const s = useStore((s) => s);
  const [qr, setQr] = useState('');
  const url = `${location.origin}${location.pathname}?race=${race.id}`;
  useEffect(() => { refreshUsage(); }, []);
  useEffect(() => { QRCode.toDataURL(url, { width: 320, margin: 1 }).then(setQr).catch(() => {}); }, [url]);
  const [sbUrl, setSbUrl] = useState(localStorage.getItem('sb_url') ?? '');
  const [sbKey, setSbKey] = useState(localStorage.getItem('sb_key') ?? '');
  const devices = useMemo(() => {
    const m = new Map<string, { judge: string; role: string; n: number; last: number; pending: number; offset: number }>();
    for (const e of events) {
      const d = m.get(e.deviceId) ?? { judge: e.judge, role: e.role, n: 0, last: 0, pending: 0, offset: e.clockOffset };
      d.n++; if (e.capturedAt + e.clockOffset >= d.last) d.offset = e.clockOffset; d.last = Math.max(d.last, e.capturedAt + e.clockOffset); d.judge = e.judge || d.judge; d.role = e.role;
      if (!e.synced) d.pending++;
      m.set(e.deviceId, d);
    }
    return [...m.entries()];
  }, [events]);
  return (
    <div className="grid2">
      <div>
        <h3>Судьи подключаются так</h3>
        <p>Наведите камеру телефона на код или введите код гонки:</p>
        <div style={{ fontSize: 48, fontWeight: 900, letterSpacing: 8 }}>{race.id}</div>
        {qr && <img src={qr} alt={`QR-код гонки ${race.id}`} style={{ width: 280, maxWidth: '100%', border: '3px solid #fff', borderRadius: 12 }} />}
        <p className="muted" style={{ wordBreak: 'break-all' }}>{url}</p>
      </div>
      <div>
        <h3>Устройства</h3>
        {devices.length === 0 && <p className="muted">Записей от судей пока нет.</p>}
        <table className="res"><thead><tr><th>Судья</th><th>Точка</th><th>Записей</th><th>Последняя</th><th>Поправка часов</th></tr></thead>
          <tbody>{devices.map(([id, d]) => <tr key={id}><td>{d.judge || id.slice(0, 6)}{id === s.deviceId && ' (вы)'}</td><td>{roleName(d.role)}</td><td>{d.n}</td><td>{fmtClock(d.last, false)} <span className="muted">({Math.round((now() - d.last) / 60000)} мин)</span></td><td style={{ color: Math.abs(d.offset) > 2000 ? 'var(--bad)' : undefined }}>{d.offset === 0 ? 'не сверены?' : `${(d.offset / 1000).toFixed(2)} с`}</td></tr>)}</tbody>
        </table>
        <h3>Часы</h3>
        <p>Поправка этого устройства: {(s.clockOffset / 1000).toFixed(2)} с{s.clockRtt != null && `, задержка ${s.clockRtt} мс`}. {s.cloud && <button className="sbtn" onClick={() => syncClock()}>Сверить</button>}</p>
        <h3>Память этого устройства</h3>
        <p>{s.usage ? <>Занято {s.usage.bytes != null ? `${(s.usage.bytes / 1048576).toFixed(1)} МБ` : 'н/д'}, гонок: {s.usage.races}.{s.usage.cleaned > 0 && ` При запуске убрано старых: ${s.usage.cleaned}.`}</> : 'Считаю…'} <span className="muted">Гонки старше 30 дней, где всё отправлено, удаляются с устройства сами; в облаке они остаются.</span></p>
        <h3>Облако (Supabase)</h3>
        <p className="muted">{s.cloud ? 'Подключено.' : 'Не подключено: всё работает на одном устройстве, обмен с судьями только файлом журнала.'}</p>
        <div className="field"><label>URL проекта</label><input value={sbUrl} onChange={(e) => setSbUrl(e.target.value)} placeholder="https://xxxx.supabase.co" /></div>
        <div className="field"><label>Публичный ключ (anon / publishable)</label><input value={sbKey} onChange={(e) => setSbKey(e.target.value)} /></div>
        <button className="sbtn" style={{ marginTop: 8 }} onClick={() => { localStorage.setItem('sb_url', sbUrl.trim()); localStorage.setItem('sb_key', sbKey.trim()); reloadCloud(); setRace(race, { publish: true }); }}>Сохранить</button>
      </div>
    </div>
  );
}

function AthleteSheet({ race, ak, row, events, onClose }: { race: Race; ak: string; row?: ResultRow; events: RaceEvent[]; onClose: () => void }) {
  const a = race.athletes.find((x) => akey(x) === ak);
  const bib = a?.bib ?? 0;
  const alive = aliveEvents(events);
  const idx = new WaveIndex(race, alive);
  const mine = alive.filter((e) => e.bib === bib && e.type !== 'start' && idx.ownerOf(e) === a).sort((x, y) => x.capturedAt - y.capturedAt);
  const [ft, setFt] = useState('');
  const setStatus = (s: Status) => addEvent({ role: 'chief', type: 'status', bib, payload: { status: s, group: a?.group }, supersedes: null });
  return (
    <Sheet title={`№${bib} ${a?.name ?? ''}${a?.ooc ? ' (вне конкурса)' : ''}`} onClose={onClose}>
      {row && <p>{a?.group} · {row.status === 'OK' ? `результат ${fmtDur(row.total, race.rounding === 'tenth')}` : row.status === 'RUN' ? 'на трассе' : row.status}{race.type !== 'ski' && ` · стрельба ${shotsLine(row)}`}</p>}
      {row?.flags.length ? <div className="note">{row.flags.join('; ')}</div> : null}
      <div className="seg">
        {(['DNS', 'DNF', 'DSQ', 'OK'] as Status[]).map((s) => <button key={s} className={row?.status === s ? 'on' : ''} onClick={() => setStatus(s)}>{s === 'OK' ? 'снять статус' : s}</button>)}
      </div>
      <b>Записи</b>
      {mine.length === 0 && <p className="muted">Записей нет.</p>}
      {mine.map((e) => (
        <div key={e.id} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <span style={{ flex: 1 }}>{describe(e)} <span className="muted">· {roleName(e.role)}{e.judge ? `, ${e.judge}` : ''}</span></span>
          <button className="sbtn danger" onClick={() => voidEvent(e)}>Отменить</button>
        </div>
      ))}
      <div className="field"><label>Добавить финиш вручную (с секундомера), чч:мм:сс.д</label>
        <div style={{ display: 'flex', gap: 8 }}>
          <input value={ft} onChange={(e) => setFt(e.target.value)} placeholder="11:42:07.3" style={{ flex: 1 }} />
          <button className="sbtn" disabled={parseTimeOfDay(ft) == null} onClick={async () => { const ms = parseTimeOfDay(ft)!; await addEvent({ role: 'chief', type: 'finish', bib, payload: { t: new Date(`${race.date}T00:00:00`).getTime() + ms, reason: 'вручную', group: a?.group }, supersedes: null }); setFt(''); }}>Добавить</button>
        </div>
      </div>
    </Sheet>
  );
}

function StartSheet({ race, events, onClose }: { race: Race; events: RaceEvent[]; onClose: () => void }) {
  const groups = [...new Set(race.athletes.map((a) => a.group))];
  const starts = aliveEvents(events).filter((e) => e.type === 'start');
  const [manual, setManual] = useState('');
  const go = async (group: string | null, t = now()) => { await addEvent({ role: 'chief', type: 'start', bib: null, payload: { t, group }, supersedes: null }); };
  return (
    <Sheet title={race.startMode === 'mass' ? 'Общий старт' : 'Старт первого участника'} onClose={onClose}>
      <p>Нажмите в момент старта{race.startMode === 'individual' ? ' первого участника: остальным время старта считается по интервалам протокола' : ''}. Обычно это делает судья на старте со своего телефона. Время можно поправить: отмените и введите вручную.</p>
      <button className="big go" style={{ minHeight: 88, fontSize: 28 }} onClick={() => go(null)}>СТАРТ — все группы</button>
      {groups.length > 1 && groups.map((g) => <button key={g} className="big" onClick={() => go(g)}>Старт: {g}</button>)}
      <div className="field"><label>Или время старта вручную, чч:мм:сс</label>
        <div style={{ display: 'flex', gap: 8 }}><input value={manual} onChange={(e) => setManual(e.target.value)} placeholder="11:00:00" style={{ flex: 1 }} />
          <button className="sbtn" disabled={parseTimeOfDay(manual) == null} onClick={() => { go(null, new Date(`${race.date}T00:00:00`).getTime() + parseTimeOfDay(manual)!); setManual(''); }}>Записать</button></div>
      </div>
      {starts.map((s) => <div key={s.id} style={{ display: 'flex', gap: 8, alignItems: 'center' }}><span style={{ flex: 1 }}>{describe(s)}</span><button className="sbtn danger" onClick={() => voidEvent(s)}>Отменить</button></div>)}
    </Sheet>
  );
}

function AssignBib({ e }: { e: RaceEvent }) {
  const [v, setV] = useState('');
  return (
    <span style={{ display: 'inline-flex', gap: 6 }}>
      <input value={v} onChange={(x) => setV(x.target.value.replace(/\D/g, ''))} inputMode="numeric" placeholder="№" aria-label="Номер" style={{ width: 80, minHeight: 44, border: '2px solid var(--line)', background: 'var(--paper)', borderRadius: 10, fontSize: 18, padding: '0 8px' }} />
      <button className="sbtn" disabled={!v} onClick={() => addEvent({ role: 'chief', type: 'finish', bib: +v, payload: { t: e.payload.t }, supersedes: e.id })}>Присвоить</button>
    </span>
  );
}
