/**
 * What to do with words heard while she's talking (pure, so it can be tested
 * without a microphone: scripts/heard-test.mts). bargein.ts feeds it Whisper's text.
 *   - "stop", "wait", "gata", "taci" in a short phrase, or "Ava, stop" anywhere: stop;
 *   - her name and a real request after it ("Ava, make it Friday"): answer that;
 *   - her name with little or nothing after it: stop and listen (never send half a sentence);
 *   - anything else (TV, a video, people in the room, her own voice) is ignored.
 * Why the name: on the first test (8 Dec) a video playing on his PC counted as
 * him talking. Echo cancellation removes her own sound, not other apps or the TV.
 */

export type Interruption = { kind: "stop" } | { kind: "listen" } | { kind: "said"; text: string };

export const fold = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

const STOPS = "stop|wait|enough|shh+|quiet|stai|gata|taci|ajunge|opreste";
/** Her name as Whisper writes it (Ava, Eva, Ayva, Aiva). */
const NAME_WORD = "(?:a|e|ay|ai)vah?";

/** A short phrase with a stop word ("stop", "ok gata"). Short, so a TV line with "stop" in it rarely counts. */
const STOP_WORD = new RegExp(`(^| )(${STOPS})( |$)`);
/** "Ava, stop" / "stop, Ava" inside a longer stretch. */
const NAMED_STOP = new RegExp(`(^| )(${NAME_WORD} (\\S+ )?(${STOPS})|(${STOPS}) ${NAME_WORD})( |$)`);
const NAME = new RegExp(`(^| )${NAME_WORD}( |$)`);
/** Words after her name that make it a request she can act on. */
const MIN_REQUEST_WORDS = 3;

/** Mostly the words she's saying now: her own voice picked up by the microphone. */
const echoOf = (said: string, saying: string) => {
  const words = said.split(" ");
  const hers = new Set(fold(saying).split(" "));
  return words.filter((w) => hers.has(w)).length / words.length >= 0.6;
};

/**
 * Whole: a finished stretch of speech. Otherwise the last 3 s of one still going
 * on (a video talking in the room), which may start or end mid-sentence.
 * Returns what to do (null: carry on) and why, for the log.
 */
export const judge = (text: string, saying: string, whole: boolean): { act: Interruption | null; why: string } => {
  const said = fold(text);
  if (!said) return { act: null, why: "no words" };
  if ((STOP_WORD.test(said) && said.split(" ").length <= 4) || NAMED_STOP.test(said)) return { act: { kind: "stop" }, why: "stop" };
  if (echoOf(said, saying)) return { act: null, why: "her own voice, carrying on" };
  const name = NAME.exec(said);
  if (!name) return { act: null, why: "not for her, carrying on" };
  const after = said.slice(name.index + name[0].length).split(" ").filter(Boolean).length;
  if (whole && after >= MIN_REQUEST_WORDS) return { act: { kind: "said", text }, why: "interrupted" };
  return { act: { kind: "listen" }, why: "her name, stopping to listen" };
};
