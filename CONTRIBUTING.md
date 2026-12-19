# Contributing to Atlas

Thanks for helping. Atlas is a side project with one maintainer, so replies can take a few days.

## Before you start

- **Small fixes:** open a pull request straight away.
- **Bigger changes** (a new language, a new part of the page, anything that changes how the map looks): open an issue
  first and say what you have in mind, so you don't spend a weekend on something that won't fit.
- **Security problems:** don't open an issue. Use
  [Report a vulnerability](https://github.com/papapitufo/atlas/security/advisories/new) on the Security tab.

## How the code is laid out

- `skills/atlas/build.mjs` scans a repo and writes the page data. `skills/atlas/viewer.html` is the page.
  `skills/atlas/turn-hook.mjs` records agent turns. `SKILL.md` is what the agent follows when someone runs `/atlas`.
  `extensions/atlas.ts` (Pi) and `extensions/opencode.ts` (OpenCode) run the same hook for those hosts.
- **Node built-ins only.** No dependencies, no build step, no framework in the page.
- Each language's import reader lives in `build.mjs` (`jsImports`, `jvmImports`, `pyImports`, …) and returns
  `{ local: [files], external: [names] }`. A new language is a reader, an entry in `LANG` and `importsOf`, an outline
  pattern in `DECL`, and a test.

## Pull requests

- **Add a test** in `test/*.test.mjs` (`node:test`). For a bug, the test should fail before your fix and pass after.
  If you can, say in the PR what it did on a real repo before and after (files placed, arrows, anything that changed).
- **Run the tests:** `npm test` (Node 22.18 or newer). They also run on every pull request.
- **Docs:** if people will notice the change, update `README.md` and `skills/atlas/SKILL.md`.
- **Don't** bump the version or edit `CHANGELOG.md`. Both happen at release time, and you'll be credited there.
- **Don't** add yourself to the README's contributors list either: once your PR is merged, a workflow adds you.
- Keep a PR to one change. Two small PRs get merged faster than one big one.

## Issues

Pick the template that fits. For a wrong map, the most useful thing is a tiny example: a few files and the
`.atlas/model.json` that show the problem, plus what you expected.

## The foreman bot

You'll see `foreman` labels and comments. That's the maintainer's own automation, and it only works on the
maintainer's tickets. It ignores issues and comments from everyone else, so there's no need to mention it.
