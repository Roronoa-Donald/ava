// Checks what she does with words heard while she talks, using transcripts
// Whisper produced in the 8 Dec tests. Run: node scripts/heard-test.mts
import { judge } from "../src/renderer/src/lib/heard.ts";

const saying = "Morning. Let me pull your day together. Nothing on the calendar yet because it isn't connected.";
type Want = "stop" | "listen" | "said" | null;
const cases: [string, boolean, Want][] = [
  // Him, stretch finished
  ["Ava, stop.", true, "stop"],
  ["Stop.", true, "stop"],
  ["Ava, wait.", true, "stop"],
  ["Gata.", true, "stop"],
  ["Ava, taci.", true, "stop"],
  ["Ava, actually, make it Friday.", true, "said"],
  ["EVA, actually, make it Friday.", true, "said"],
  ["Ava, Make it Friday.", true, "said"],
  ["Ava.", true, "listen"],
  ["Eva", true, "listen"],
  ["Ava, actually.", true, "listen"],
  ["Ava, Bye.", true, "listen"],
  // Him over a video (last 3 s of a long stretch)
  ["Ava, stop clearing by the afternoon.", false, "stop"],
  ["EVA, actually, make it Friday.", false, "listen"],
  // Not for her
  ["And now the weather for the weekend.", true, null],
  ["Expect clouds over the hills in the morning. Stop clearing.", false, null],
  ["Stop clearing by the afternoon.", false, null],
  ["Mă mă, ce poți poate viva...", true, null],
  ["Să ne vedem la următoarea mea rețetă.", true, null],
  ["Hi Evan, how are you?", true, null],
  ["I told you to be lonely.", true, null],
  ["", true, null],
  // Her own voice
  ["Let me pull your day together.", true, null],
];

let failed = 0;
for (const [text, whole, want] of cases) {
  const { act, why } = judge(text, saying, whole);
  const got = act?.kind ?? null;
  const ok = got === want;
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${JSON.stringify(text)}${whole ? "" : " (long)"} -> ${got} (${why})${ok ? "" : `, wanted ${want}`}`);
}
console.log(failed ? `${failed} failed` : `all ${cases.length} passed`);
process.exit(failed ? 1 : 0);
