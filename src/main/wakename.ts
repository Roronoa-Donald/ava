/**
 * Pure checks on what Whisper heard around a possible "Hi Ava" (tested without a
 * microphone: node scripts/wakename-test.mts).
 */

/** Her name as Whisper writes it: Ava, Eva, Ayva, Aiva, Avah. */
export const SAID_HER_NAME = /(^|[^\p{L}])(a|e|ay|ai)vah?(?=$|[^\p{L}])/iu;

const fold = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);

/**
 * One or two words that could be a quick "Hi Ava" misheard ("However", "Herr Eber"):
 * they start like a greeting (h or a vowel) and have a vowel followed by a v-like
 * sound. Only these get a second listen with her name as Whisper's hint: on 13 Dec
 * the hinted listen turned short TV lines ("acolo aplicația", "filmar", "Așa. Așa.",
 * "Creial dispositiv") into "Hi Ava" four times out of four.
 */
export const mayBeHerNameMisheard = (said: string) => {
  const words = fold(said);
  if (words.length < 1 || words.length > 2) return false;
  return /^[haeiy]/.test(words[0]) && words.some((w) => /[aeiouy][vbwf]/.test(w));
};
