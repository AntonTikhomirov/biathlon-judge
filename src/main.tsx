import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { init } from './core/store';
import './styles.css';

// После выкладки новой версии service worker удаляет старые файлы, а уже открытая
// страница ещё ссылается на них (ленивый exceljs) → «Failed to fetch dynamically imported module».
// Перезагружаемся один раз: данные лежат в IndexedDB и не теряются.
const reloadForUpdate = () => {
  const last = Number(sessionStorage.getItem('chunk_reload') ?? 0);
  if (Date.now() - last < 30000) return false; // не зацикливаемся, если файла нет и на сервере
  sessionStorage.setItem('chunk_reload', String(Date.now()));
  location.reload();
  return true;
};
window.addEventListener('vite:preloadError', (e) => { if (reloadForUpdate()) e.preventDefault(); });
window.addEventListener('unhandledrejection', (e) => {
  if (/dynamically imported module|Importing a module script failed|error loading dynamically imported/i.test(String(e.reason?.message ?? e.reason))) reloadForUpdate();
});

init();
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
