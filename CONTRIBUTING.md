# Contributing to Ava

Thanks for helping. Ava is created and maintained by Matei Chebeleu ([@mchebeleu](https://github.com/mchebeleu)), and built with Claude Code by Anthropic.

- **Issues:** describe what you did, what you expected, and what happened. Include your Windows version, GPU and Ava's health message if there is one.
- **Pull requests:** keep them focused on one change. Run `npm run typecheck` and `npm run build` first, and say how you tested it.
- **Safety first:** a change must not weaken the approval cards or the path guard (`src/main/guard.ts`). New tools that change anything on the PC need an approval card.
- **No personal data:** never commit anything from `data/` (profile, memory, conversations, settings) or a `.env.local` file.
