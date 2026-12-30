/**
 * Отличает нажатие большой кнопки от смахивания снизу вверх (вызов системной панели телефона).
 *
 * Верхняя половина кнопки срабатывает сразу. Касание в нижней половине ждёт отпускания пальца
 * (не дольше HOLD_MS), но время отметки всегда берётся в момент касания, точность не страдает.
 * В спорных случаях отметка сохраняется: лишнюю можно удалить, а потерянное время финиша не вернуть.
 */
export const SWIPE_PX = 24;
/** Если касание забрала себе система, хватает и короткого движения вверх */
export const CANCEL_PX = 8;
export const HOLD_MS = 400;

interface Pending { x: number; y: number; dy: number; dx: number; fire: () => void; timer: ReturnType<typeof setTimeout> }

export class EdgeTap {
  private pending = new Map<number, Pending>();
  private onSwipe: () => void;
  constructor(onSwipe: () => void) { this.onSwipe = onSwipe; }

  down(id: number, x: number, y: number, rect: { top: number; height: number }, fire: () => void) {
    // второй палец: предыдущее касание уже не смахивание, записываем его первым
    [...this.pending.keys()].forEach((k) => this.commit(k));
    if (y < rect.top + rect.height / 2) { fire(); return; }
    this.pending.set(id, { x, y, dx: 0, dy: 0, fire, timer: setTimeout(() => this.commit(id), HOLD_MS) });
  }

  move(id: number, x: number, y: number) {
    const p = this.pending.get(id);
    if (!p) return;
    p.dx = Math.abs(x - p.x);
    p.dy = p.y - y;
    if (p.dy >= SWIPE_PX && p.dy > p.dx) this.drop(id);
  }

  up(id: number) { this.commit(id); }

  cancel(id: number) {
    const p = this.pending.get(id);
    if (!p) return;
    if (p.dy >= CANCEL_PX && p.dy > p.dx) this.drop(id);
    else this.commit(id);
  }

  private take(id: number) {
    const p = this.pending.get(id);
    if (p) { clearTimeout(p.timer); this.pending.delete(id); }
    return p;
  }
  private commit(id: number) { this.take(id)?.fire(); }
  private drop(id: number) { if (this.take(id)) this.onSwipe(); }
}
