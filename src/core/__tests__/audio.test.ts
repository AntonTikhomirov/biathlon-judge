import { describe, expect, it } from 'vitest';
import { announceText, speechText } from '../audio';

describe('озвучка', () => {
  it('казахские буквы и ударение', () => {
    expect(speechText('Қасымов Әлібек')).toBe('Касымов Алибек');
    expect(speechText('Абен+ов')).toBe('Абено\u0301в');
  });
  it('текст объявления', () => {
    expect(announceText(12, 'Абенов Арман')).toBe('Номер 12. Абенов Арман');
    expect(announceText(12, 'Абенов Арман', 'Абен+ов')).toBe('Номер 12. Абен+ов');
  });
});
