# Security

Ava runs tools on your own PC, so safety reports matter.

Please report a vulnerability privately through GitHub's **Report a vulnerability** button
(Security tab of this repository) rather than in a public issue. Include the steps to reproduce
it and what an attacker could do.

Areas that matter most: the path guard (`src/main/guard.ts`), approval cards, prompt injection
through files, web pages or tool results, and the Claude Code handoff (`src/main/claudecode.ts`).
