import { useEffect, useState } from 'react';
import { dashboardUrl, LinkError, newId, pullRoom, readRoom, sendTest, serverTime, testDevice, type Peer, type Problem } from '../core/linktest';
import { buzz, TopBar, useWakeLock } from './common';

const POLL_MS = 2000;
const STOP_MS = 10 * 60000; // забытый экран не должен опрашивать базу весь день

interface View { answered: boolean; echoed: boolean; peers: Peer[]; problem: Problem | null; detail: string; stopped: boolean }
const EMPTY: View = { answered: false, echoed: false, peers: [], problem: null, detail: '', stopped: false };

export function LinkTest({ onBack }: { onBack: () => void }) {
  const [run, setRun] = useState(0);
  const [v, setV] = useState<View>(EMPTY);
  const me = testDevice();
  useWakeLock();

  useEffect(() => {
    const { id: device, no } = testDevice();
    const helloId = newId();
    const began = Date.now();
    let alive = true, sent = false, clock: number | null = null, timer: number | undefined;
    let ack: { id: string; to: string[] } | null = null;
    const up = (p: Partial<View>) => { if (alive) setV((x) => ({ ...x, ...p })); };
    const step = async () => {
      if (Date.now() - began > STOP_MS) { up({ stopped: true }); return; }
      let wait = POLL_MS;
      if (!document.hidden) {
        try {
          if (clock == null) { clock = (await serverTime()) - Date.now(); up({ answered: true }); }
          if (!sent) { await sendTest(helloId, 'test_hello', { no }); sent = true; }
          const r = readRoom(await pullRoom(Date.now() + clock), device, helloId);
          up({ echoed: r.echoed, peers: r.peers, problem: null, detail: '' });
          if (r.toAck.length && alive) {
            // прошлый ответ не подтвердился: повторяем его с тем же id
            if (!ack) ack = { id: newId(), to: r.toAck };
            await sendTest(ack.id, 'test_ack', { no, to: ack.to });
            ack = null;
          }
        } catch (e) {
          const le = e instanceof LinkError ? e : new LinkError('rejected', String(e));
          up({ problem: le.problem, detail: le.message });
          wait = 4000;
        }
      }
      if (alive) timer = window.setTimeout(step, wait);
    };
    step();
    return () => { alive = false; clearTimeout(timer); };
  }, [run]);

  const mutual = v.peers.filter((p) => p.mutual).length;
  const works = mutual > 0 && !v.problem;
  useEffect(() => { if (works) buzz([60, 60, 60]); }, [works]);
  const again = () => { setV(EMPTY); setRun(run + 1); };

  return (
    <div className="page withbar">
      <TopBar back="Назад" onBack={onBack} title="Тест связи" sub={`этот телефон: № ${me.no}`} />
      <div className="checks">
        <Check ok={v.answered} bad={!!v.problem && !v.answered} text="База отвечает" />
        <Check ok={v.echoed} bad={!!v.problem && !v.echoed} text="Запись сохранилась и читается" />
        <Check ok={mutual > 0} text={mutual ? `Обмен с другими телефонами: ${mutual}` : 'Обмен с другим телефоном'} />
      </div>
      <Verdict v={v} works={works} />
      {v.peers.slice(0, 5).map((p) => (
        <div key={p.device} className="row">
          <span className="b">№ {p.no}</span>
          <span className={`tag ${p.mutual ? 'ok' : 'warn'}`}>{p.mutual ? '✓ в обе стороны' : 'ждём ответа'}</span>
        </div>
      ))}
      {v.peers.length > 5 && <p className="sub">И ещё телефонов: {v.peers.length - 5}</p>}
      <button className="big" onClick={again}>Проверить ещё раз</button>
    </div>
  );
}

function Check({ ok, bad, text }: { ok: boolean; bad?: boolean; text: string }) {
  return <div className={`check ${ok ? 'ok' : bad ? 'bad' : ''}`}><span aria-hidden>{ok ? '✓' : bad ? '✕' : '…'}</span>{text}</div>;
}

function Verdict({ v, works }: { v: View; works: boolean }) {
  if (v.problem) return <div className="err" role="status"><ProblemText problem={v.problem} detail={v.detail} /></div>;
  if (works) return <div className="okbox" role="status">Связь работает. Телефоны получают отметки друг друга.</div>;
  if (v.stopped) return <div className="note" role="status">Проверка остановлена через 10 минут. Нажмите «Проверить ещё раз».</div>;
  if (!v.echoed) return <div className="note" role="status">Проверяю базу…</div>;
  if (v.peers.length) return <div className="note" role="status">Сигнал другого телефона дошёл, ждём от него ответа. На нём должен быть открыт этот же экран.</div>;
  return <div className="note" role="status"><b>Этот телефон с базой работает.</b> Теперь нажмите ту же кнопку на втором телефоне и держите оба экрана открытыми: так проверится связь между ними.</div>;
}

function ProblemText({ problem, detail }: { problem: Problem; detail: string }) {
  const wake = <> Разбудить её может только владелец: <a href={dashboardUrl()} target="_blank" rel="noreferrer">открыть панель Supabase</a> и нажать Resume project. Данные не пропали.</>;
  if (problem === 'nocloud') return <>Облако не настроено: отметки останутся только на этом телефоне.</>;
  if (problem === 'offline') return <>На телефоне нет интернета. Отметки сохранятся в телефоне и уйдут, когда связь появится.</>;
  if (problem === 'paused') return <>База уснула.{wake}</>;
  if (problem === 'unreachable') return <>Интернет есть, но база не отвечает. Если так больше минуты, скорее всего она уснула.{wake}</>;
  return <>База отвечает, но запрос не прошёл. Покажите это главному судье: {detail}</>;
}
