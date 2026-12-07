/**
 * Звук на старте: отсчёт последних 5 секунд (генерируется Web Audio, без файлов и сети)
 * и озвучка «Номер 12. Абенов Арман» встроенным синтезатором речи телефона (офлайн).
 */
let ctx: AudioContext | null = null;
const live = new Set<OscillatorNode>();

/** Браузер разрешает звук только после касания экрана: вызывать из обработчика нажатия */
export function unlockAudio() {
  try {
    ctx ??= new (window.AudioContext || (window as any).webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
  } catch { /* нет Web Audio */ }
  try { if ('speechSynthesis' in window) { const u = new SpeechSynthesisUtterance(''); u.volume = 0; speechSynthesis.speak(u); } } catch { /* нет синтеза */ }
}

/** Сигнал через `inMs` от текущего момента (точно по часам аудио, без задержек таймеров) */
export function beepAt(inMs: number, long = false, freq?: number, durMs?: number) {
  if (!ctx) return;
  if (ctx.state === 'suspended') ctx.resume();
  const at = ctx.currentTime + Math.max(0, inMs) / 1000;
  const dur = durMs ? durMs / 1000 : long ? 0.7 : 0.16;
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = 'square';
  o.frequency.value = freq ?? (long ? 1320 : 880);
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(0.6, at + 0.01);
  g.gain.setValueAtTime(0.6, at + dur - 0.03);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(g).connect(ctx.destination);
  o.start(at); o.stop(at + dur + 0.02);
  live.add(o); o.onended = () => live.delete(o);
}

export function stopBeeps() { live.forEach((o) => { try { o.stop(); } catch { /* уже */ } }); live.clear(); }

/** Казахские буквы русский голос не знает — заменяем на близкие русские */
const KZ: Record<string, string> = { ә: 'а', ө: 'о', ұ: 'у', ү: 'у', қ: 'к', ғ: 'г', ң: 'н', һ: 'х', і: 'и' };
/**
 * Текст для синтеза. Ударение: «+» перед ударной гласной (Абен+ов) → знак ударения U+0301.
 */
export function speechText(s: string): string {
  return s
    .replace(/[әөұүқғңһі]/gi, (ch) => { const r = KZ[ch.toLowerCase()]; return ch === ch.toLowerCase() ? r : r.toUpperCase(); })
    .replace(/\+([аеёиоуыэюяАЕЁИОУЫЭЮЯ])/g, '$1́');
}

export function ruVoice(): SpeechSynthesisVoice | null {
  if (!('speechSynthesis' in window)) return null;
  const vs = speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().startsWith('ru'));
  return vs.find((v) => v.localService) ?? vs[0] ?? null;
}
export const canSpeak = () => 'speechSynthesis' in window;

export function speak(text: string) {
  if (!canSpeak()) return;
  const u = new SpeechSynthesisUtterance(speechText(text));
  u.lang = 'ru-RU';
  const v = ruVoice();
  if (v) u.voice = v;
  u.rate = 0.95;
  u.volume = 1;
  speechSynthesis.cancel();
  speechSynthesis.speak(u);
}

export const announceText = (bib: number, name: string, say?: string) => `Номер ${bib}. ${say?.trim() || name}`;

/** Настройки звука — свои на каждом телефоне */
type SoundKey = 'beeps' | 'voice' | 'clicks';
export const soundPref = {
  get: (k: SoundKey) => localStorage.getItem('snd_' + k) !== '0',
  set: (k: SoundKey, on: boolean) => localStorage.setItem('snd_' + k, on ? '1' : '0'),
};

/** Короткий «пик» — подтверждение, что нажатие записано (финиш, круг, промахи). Вызывать из обработчика касания. */
export function confirmSound() {
  if (!soundPref.get('clicks')) return;
  unlockAudio();
  beepAt(0, false, 1760, 110);
}
