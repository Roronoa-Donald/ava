import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { BriefingProject } from "@shared/types";
import { run } from "./exec";

import { offLimitsIn, profile } from "./profile";

/** From the private profile: the owner's projects folder and the ledger of their own script tools. */
export const PROJECTS_ROOT = profile.projectsRoot;
export const SKILLS_LEDGER = profile.skillsLedger;

interface Ledger {
  active_projects?: { name: string; path: string; status?: string }[];
  installed_skills?: { name: string; path: string; description?: string; interpreter?: string }[];
}

export const readLedger = (): Ledger => {
  try {
    return SKILLS_LEDGER ? (JSON.parse(readFileSync(SKILLS_LEDGER, "utf8")) as Ledger) : {};
  } catch {
    return {};
  }
};

export const listSkills = () =>
  (readLedger().installed_skills ?? []).filter((s) => s && typeof s.name === "string" && typeof s.path === "string");

/** Branch, uncommitted changes and last commit of one folder. */
export const projectStatus = async (name: string, path: string): Promise<BriefingProject> => {
  if (!existsSync(join(path, ".git"))) return { name, path, changed: 0, note: "not a git repository" };
  const [status, log] = await Promise.all([
    run("git", ["-C", path, "status", "--porcelain=v1", "--branch"], { timeoutMs: 20_000 }),
    run("git", ["-C", path, "log", "-1", "--format=%s%x1f%cr"], { timeoutMs: 20_000 }),
  ]);
  if (status.code !== 0) return { name, path, changed: 0, note: "git status failed" };
  const lines = status.stdout.split(/\r?\n/).filter(Boolean);
  const head = lines[0]?.startsWith("## ") ? lines.shift()!.slice(3) : "";
  const branch = head.split("...")[0].replace(/^No commits yet on /, "");
  const [lastCommit, lastCommitAge] = log.code === 0 ? log.stdout.trim().split("\x1f") : [];
  return { name, path, branch, changed: lines.length, lastCommit, lastCommitAge };
};

/** Every folder in the projects folder, plus the ledger's active projects outside it. */
export const allProjectStatus = async (): Promise<BriefingProject[]> => {
  const targets = new Map<string, { name: string; path: string }>();
  try {
    for (const entry of PROJECTS_ROOT ? readdirSync(PROJECTS_ROOT) : []) {
      const full = join(PROJECTS_ROOT, entry);
      try {
        if (statSync(full).isDirectory()) targets.set(full.toLowerCase(), { name: entry, path: full });
      } catch {
        /* unreadable entry */
      }
    }
  } catch {
    /* no projects folder */
  }
  for (const p of readLedger().active_projects ?? []) {
    const key = p?.path?.toLowerCase();
    if (key && !offLimitsIn(p.path) && !targets.has(key) && existsSync(p.path)) targets.set(key, { name: p.name, path: p.path });
  }
  return Promise.all([...targets.values()].map((t) => projectStatus(t.name, t.path)));
};
