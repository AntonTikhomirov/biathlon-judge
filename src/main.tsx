import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { init } from './core/store';
import './styles.css';

init();
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
