import { existsSync, realpathSync } from "node:fs";
import { basename, dirname, resolve, sep } from "node:path";
import { DATA_DIR } from "./paths";
import { profile, profileError } from "./profile";

/**
 * Hard limits on what Ava's tools may touch. These are enforced here in code,
 * whatever the conversation says; the approval card is a second, separate gate.
 */

const norm = (p: string) => resolve(p).replace(/[\\/]+$/, "").toLowerCase();

/** Never read, list, write or run anything here: the owner's off-limits folders (data/profile.json) and her own keys. */
const BLOCKED_ROOTS = [
  ...profile.offLimits.map((o) => o.path),
  `${DATA_DIR}\\electron`,
  `${DATA_DIR}\\settings.json`,
  `${DATA_DIR}\\profile.json`,
].map(norm);

/** May be read, never written (from the profile): whole folders, and folders whose top level is read-only too. */
const READ_ONLY = profile.readOnly.map(norm);
const READ_ONLY_ROOTS = profile.readOnlyRoots.map(norm);
const SYSTEM_NO_WRITE = ["C:\\Windows", "C:\\Program Files", "C:\\Program Files (x86)", "C:\\ProgramData"].map(norm);

/** Files that usually hold secrets: Ava doesn't read or write them. */
const SECRET_NAME =
  /^(\.?env(\..*)?|.*\.env|credentials(\.json)?|\.git-credentials|\.npmrc|\.pypirc|[._]netrc|id_(rsa|dsa|ecdsa|ed25519).*|.*\.(pem|key|pfx|p12|ppk|kdbx|keystore|jks|ovpn)|secrets?\.(json|ya?ml|toml)|(client_secret|service[-_]?account).*\.json|tokens?\.json|wallet\.dat|seed\.txt)$/i;
/** Names that announce a secret, like "PASS PHRASE.txt" or "api keys.md". Source files are exempt, so PasswordForm.tsx stays readable. */
const SECRET_WORD = /pass\s*phrase|passwords?|passwd|parol[aeă]|seed\s*phrase|mnemonic|recovery\s*(phrase|codes?)|private\s*key|api[\s_-]*keys?|secret/i;
const SOURCE_FILE = /\.(ts|tsx|js|jsx|mjs|cjs|py|css|scss|html|vue|svelte|go|rs|java|kt|cs|cpp|c|h|rb|php|sh|ps1)$/i;

export const isSecretName = (name: string) => SECRET_NAME.test(name) || (SECRET_WORD.test(name) && !SOURCE_FILE.test(name));

const within = (path: string, root: string) => path === root || path.startsWith(root + sep);

/** Resolves junctions and symlinks for the part of the path that exists. */
const canonical = (p: string) => {
  let probe = resolve(p);
  const tail: string[] = [];
  while (!existsSync(probe)) {
    const parent = dirname(probe);
    if (parent === probe) break;
    tail.unshift(basename(probe));
    probe = parent;
  }
  try {
    probe = realpathSync.native(probe);
  } catch {
    /* keep the lexical path */
  }
  return norm([probe, ...tail].join(sep));
};

export class GuardError extends Error {}

const check = (raw: string) => {
  if (profileError) throw new GuardError(`I'm not touching any files: ${profileError}.`);
  if (typeof raw !== "string" || !raw.trim()) throw new GuardError("No path given.");
  if (!/^[a-zA-Z]:[\\/]/.test(raw.trim())) throw new GuardError("Use a full path that starts with a drive letter, like D:\\Projects.");
  const lexical = norm(raw.trim());
  const real = canonical(raw.trim());
  for (const p of [lexical, real]) {
    if (BLOCKED_ROOTS.some((root) => within(p, root))) throw new GuardError("That location is off limits to me.");
  }
  return { path: resolve(raw.trim()), real };
};

/** For listing and reading. Returns the resolved path. */
export const readablePath = (raw: string) => {
  const { path } = check(raw);
  if (isSecretName(basename(path))) throw new GuardError("That file looks like it holds secrets, so I don't open it.");
  return path;
};

/** For writing, moving and creating. Returns the resolved path. */
export const writablePath = (raw: string) => {
  const { path, real } = check(raw);
  for (const p of [norm(path), real]) {
    if (READ_ONLY.some((root) => within(p, root))) throw new GuardError("That folder is read-only for me.");
    if (READ_ONLY_ROOTS.some((root) => dirname(p) === root || p === root)) throw new GuardError("That folder's top level is read-only for me.");
    if (SYSTEM_NO_WRITE.some((root) => within(p, root))) throw new GuardError("I don't write into Windows system folders.");
  }
  if (isSecretName(basename(path))) throw new GuardError("I don't write files that hold secrets.");
  return path;
};

/** A folder to run a program in. */
export const workingDir = (raw?: string) => readablePath(raw || profile.projectsRoot || process.env.USERPROFILE || "C:\\");
