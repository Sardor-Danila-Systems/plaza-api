import {
  detectVoiceLanguage,
  spokenUnits,
  toSpeechText,
} from './assistant-voice.js';

describe('assistant voice helpers', () => {
  describe('detectVoiceLanguage', () => {
    it('reads Russian, Tajik and Uzbek replies', () => {
      expect(detectVoiceLanguage('В кассе сейчас 0 UZS.')).toBe('ru');
      expect(
        detectVoiceLanguage('Ака, складба дидам. Йӯқ фақат Шпатель.'),
      ).toBe('tg');
      expect(detectVoiceLanguage('Камаш мондагӣ, яктаву дутта.')).toBe('tg');
      expect(
        detectVoiceLanguage("Omborda 57 xil material bor, qiymati to'qson"),
      ).toBe('uz');
      expect(detectVoiceLanguage('Омборда ўн хил материал бор')).toBe('uz');
    });
  });

  describe('toSpeechText', () => {
    it('drops markdown and reads tables row by row without the header', () => {
      const reply = [
        'Склад: **57 материалов**.',
        '',
        '| Материал | Количество | Сумма |',
        '|---|---|---|',
        '| Сим 1.2 | 3 375 кг | 33 007 500 UZS |',
        '| Пена | 119 шт | 5 355 000 UZS |',
        '',
        '- Бур 16: 2 шт',
        '1. Купить шпатель',
      ].join('\n');
      expect(toSpeechText(reply)).toBe(
        [
          'Склад: 57 материалов.',
          'Сим 1.2, 3 375 кг, 33 007 500 UZS.',
          'Пена, 119 шт, 5 355 000 UZS.',
          'Бур 16: 2 шт',
          '1. Купить шпатель',
        ].join('\n'),
      );
    });

    it('cuts a long reply on a sentence boundary', () => {
      const long = 'Первое предложение. '.repeat(200);
      const spoken = toSpeechText(long, 100);
      expect(spoken.length).toBeLessThanOrEqual(100);
      expect(spoken.endsWith('.')).toBe(true);
    });
  });

  describe('spokenUnits', () => {
    it('says currency codes as words in the reply language', () => {
      expect(spokenUnits('Долг 33 007 500 UZS и $46 200.', 'ru')).toBe(
        'Долг 33 007 500 сум и 46 200 долларов.',
      );
      expect(spokenUnits('97 766 628 UZS', 'tg')).toBe('97 766 628 сӯм');
      expect(spokenUnits('5 000 USD', 'uz')).toBe('5 000 dollar');
    });
  });
});
