// Which first listens get a second, hinted listen before she wakes.
// Transcripts are what Whisper produced from real clips (wake.log, 8 and 13 Dec).
// Run: node scripts/wakename-test.mts
import { mayBeHerNameMisheard, SAID_HER_NAME } from "../src/main/wakename.ts";

const cases: [string, boolean][] = [
  // A quick "Hi Ava" misheard: worth a second listen
  ["However", true],
  ["Herr Eber", true],
  ["Hey, Eva?", true],
  ["Abba.", true],
  // TV lines that the hinted listen turned into "Hi Ava" on 13 Dec
  ["acolo aplicația.", false],
  ["filmar.", false],
  ["Așa. Așa.", false],
  ["Creial dispositiv", false],
  // Other TV and room speech
  ["Yay, Gata.", false],
  ["Da, da, da.", false],
  ["What's that?", false],
  ["Ha ha ha ha.", false],
  ["", false],
  ["Thank you.", false],
  ["- It's very funny.", false],
];

let failed = 0;
for (const [said, want] of cases) {
  const got = mayBeHerNameMisheard(said);
  if (got !== want) failed++;
  console.log(`${got === want ? "ok  " : "FAIL"} ${JSON.stringify(said)} -> ${got}`);
}
for (const [said, want] of [["Hi Ava.", true], ["Hey, Eva.", true], ["Evangelion", false], ["Havana", false]] as [string, boolean][]) {
  const got = SAID_HER_NAME.test(said);
  if (got !== want) failed++;
  console.log(`${got === want ? "ok  " : "FAIL"} name in ${JSON.stringify(said)} -> ${got}`);
}
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
