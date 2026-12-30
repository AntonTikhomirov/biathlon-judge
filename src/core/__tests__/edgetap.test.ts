import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EdgeTap, HOLD_MS } from '../edgetap';

const rect = { top: 500, height: 100 };
const LOW = 580, HIGH = 520;

describe('большая кнопка: нажатие или смахивание', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  const make = () => { const swipe = vi.fn(), fire = vi.fn(); return { t: new EdgeTap(swipe), swipe, fire }; };

  it('верхняя половина срабатывает сразу и один раз', () => {
    const { t, fire } = make();
    t.down(1, 100, HIGH, rect, fire);
    expect(fire).toHaveBeenCalledTimes(1);
    t.move(1, 100, HIGH - 100); t.up(1); vi.runAllTimers();
    expect(fire).toHaveBeenCalledTimes(1);
  });
  it('обычное нажатие внизу кнопки записывается, даже если палец немного съехал', () => {
    const { t, fire, swipe } = make();
    t.down(1, 100, LOW, rect, fire); t.move(1, 110, LOW - 15); t.up(1); vi.runAllTimers();
    expect(fire).toHaveBeenCalledTimes(1);
    expect(swipe).not.toHaveBeenCalled();
  });
  it('смахивание снизу вверх не записывается', () => {
    const { t, fire, swipe } = make();
    t.down(1, 100, LOW, rect, fire); t.move(1, 102, LOW - 30); t.up(1); vi.runAllTimers();
    expect(fire).not.toHaveBeenCalled();
    expect(swipe).toHaveBeenCalledTimes(1);
  });
  it('жест забрала система: с движением вверх отбрасываем, без движения сохраняем', () => {
    const { t, fire } = make();
    t.down(1, 100, LOW, rect, fire); t.move(1, 100, LOW - 10); t.cancel(1);
    expect(fire).not.toHaveBeenCalled();
    t.down(2, 100, LOW, rect, fire); t.cancel(2);
    expect(fire).toHaveBeenCalledTimes(1);
  });
  it('долгое удержание записывается без отпускания', () => {
    const { t, fire } = make();
    t.down(1, 100, LOW, rect, fire); vi.advanceTimersByTime(HOLD_MS);
    expect(fire).toHaveBeenCalledTimes(1);
    t.up(1);
    expect(fire).toHaveBeenCalledTimes(1);
  });
  it('два пальца подряд: обе отметки, по порядку', () => {
    const { t } = make(); const log: string[] = [];
    t.down(1, 50, LOW, rect, () => log.push('a')); t.down(2, 200, HIGH, rect, () => log.push('b')); t.up(1); t.up(2);
    expect(log).toEqual(['a', 'b']);
  });
});
