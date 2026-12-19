/**
 * Pure helpers for the assistant's voice mode: turning a chat reply into
 * something worth saying out loud, and picking the language to say it in.
 */

/** Languages the voice is set up for (ISO 639-1, as ElevenLabs TTS takes). */
export type VoiceLanguage = 'ru' | 'tg' | 'uz';

const TAJIK_LETTERS = /[ӣӯҷ]/i;
const UZBEK_CYRILLIC = /[ў]/i;
const UZBEK_LATIN = /\b\w+(o'|g'|o‘|g‘|oʻ|gʻ)\w*/i;
const LATIN_WORD = /\b[a-z]{3,}\b/gi;
const CYRILLIC_WORD = /[а-яёқғҳӣӯҷў]{3,}/gi;

/** The language a reply is written in. The detected language of the
 * question is not enough: speech recognition can take Tajik for Kazakh. */
export function detectVoiceLanguage(text: string): VoiceLanguage {
  if (TAJIK_LETTERS.test(text)) return 'tg';
  if (UZBEK_CYRILLIC.test(text) || UZBEK_LATIN.test(text)) return 'uz';
  const latin = text.match(LATIN_WORD)?.length ?? 0;
  const cyrillic = text.match(CYRILLIC_WORD)?.length ?? 0;
  if (latin > cyrillic) return 'uz';
  // Қ/ғ/ҳ alone are shared by Tajik and Cyrillic Uzbek; Tajik is the one
  // the owner writes in.
  if (/[қғҳ]/i.test(text)) return 'tg';
  return 'ru';
}

const CURRENCY_WORDS: Record<VoiceLanguage, { uzs: string; usd: string }> = {
  ru: { uzs: 'сум', usd: 'долларов' },
  tg: { uzs: 'сӯм', usd: 'доллар' },
  uz: { uzs: "so'm", usd: 'dollar' },
};

/** Currency codes said as words — a voice reads "UZS" letter by letter. */
export function spokenUnits(text: string, language: VoiceLanguage): string {
  const words = CURRENCY_WORDS[language];
  return text
    .replace(/\bUZS\b/g, words.uzs)
    .replace(/\$\s?(\d+(?:[ \u00a0]\d{3})*(?:[.,]\d+)?)/g, `$1 ${words.usd}`)
    .replace(/\bUSD\b/g, words.usd);
}

const TABLE_RULE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const TABLE_ROW = /^\s*\|.*\|\s*$/;

/** A reply as plain speech: no markdown marks, table rows read as
 * "cell, cell, cell." and the header row dropped. Cut at `maxLength` on a
 * sentence boundary so a long reply never becomes a long bill. */
export function toSpeechText(markdown: string, maxLength = 1500): string {
  const lines: string[] = [];
  let headerPending = false;
  const all = markdown.split('\n');
  for (let i = 0; i < all.length; i++) {
    const line = all[i];
    if (TABLE_RULE.test(line)) continue;
    if (TABLE_ROW.test(line)) {
      // The row right above a rule is the header: skip it.
      headerPending = i + 1 < all.length && TABLE_RULE.test(all[i + 1]);
      if (headerPending) continue;
      const cells = line
        .trim()
        .replace(/^\||\|$/g, '')
        .split('|')
        .map((c) => c.trim())
        .filter(Boolean);
      lines.push(`${cells.join(', ')}.`);
      continue;
    }
    lines.push(
      line
        .replace(/^\s*#{1,6}\s+/, '')
        .replace(/^\s*[-•*]\s+/, '')
        .replace(/^\s*(\d+)[.)]\s+/, '$1. '),
    );
  }
  const text = lines
    .join('\n')
    .replace(/\*\*/g, '')
    .replace(/[_`]/g, '')
    .replace(/\n{2,}/g, '\n')
    .trim();
  if (text.length <= maxLength) return text;
  const cut = text.slice(0, maxLength);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('.\n'));
  return (end > maxLength / 2 ? cut.slice(0, end + 1) : cut).trim();
}
