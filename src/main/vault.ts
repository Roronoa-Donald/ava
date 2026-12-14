import { readFileSync } from "node:fs";
import { profile } from "./profile";

/** The owner's notes index (profile.notesIndex, e.g. an Obsidian vault's Index.md), put in her prompt at the start of each conversation. */
const MAX_CHARS = 6000;

/** The index without its frontmatter, capped so a growing vault can't crowd out the rest of the prompt. "" when none is set. */
export const readVaultIndex = (): string => {
  const index = profile.notesIndex;
  if (!index) return "";
  try {
    const text = readFileSync(index, "utf8").replace(/^---[\s\S]*?---\s*/, "").trim();
    return text.length > MAX_CHARS ? `${text.slice(0, MAX_CHARS)}\n[index cut here; read ${index} for the rest]` : text;
  } catch {
    return `(The notes index ${index} could not be read.)`;
  }
};
