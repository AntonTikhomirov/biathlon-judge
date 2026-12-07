import { useStore } from './core/store';
import { Chief } from './ui/Chief';
import { EntryScreen } from './ui/EntryScreen';
import { FinishScreen } from './ui/FinishScreen';
import { Home } from './ui/Home';
import { PenaltyScreen } from './ui/PenaltyScreen';
import { StartScreen } from './ui/StartScreen';

export default function App() {
  const ready = useStore((s) => s.ready);
  const race = useStore((s) => s.race);
  const role = useStore((s) => s.role);
  if (!ready) return <div className="page"><h1>Загрузка…</h1></div>;
  if (!race || !role) return <Home />;
  if (role === 'start') return <StartScreen />;
  if (role === 'finish') return <FinishScreen />;
  if (role === 'shooting') return <EntryScreen kind="shot" />;
  if (role === 'penalty') return <PenaltyScreen />;
  return <Chief />;
}
