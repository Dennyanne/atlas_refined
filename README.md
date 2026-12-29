# Atlas

**See a codebase as boxes you open in place, and see what changed.**

Atlas is a Claude Code plugin. Run `/atlas` in a repo. Claude reads the code and groups it by what it *does*,
then a builder adds the facts (real imports, database tables, outside services, git history). The result is a
single interactive page: the app as one box, which opens into frontend / backend / database, then meaningful
groups, then files.

![Opening the app, then the server, then one group](docs/drill.gif)

## What you can do

**Drill down.** Double-click a box to open it in place. Arrows attach to the deepest open box, and arrows
leaving an open box merge at a gateway dot on its border, labelled with how they talk (HTTPS, SQL, actions).
Hover for one line about any box. Drag boxes wherever you like; Atlas remembers where you put them.

**See the database.** The datastore holds the real tables: columns, primary and foreign keys, and arrows from
the code that uses each table. Reads Drizzle, JPA `@Entity`, SQL `CREATE TABLE`, Prisma, and Ecto schemas and
migrations, and `CREATE TABLE` in JS and Python strings (apps that create their tables from code). Raw SQL in JS,
Python, Rust, Elixir and C# strings (`FROM loans`) links that file to the table. Rust code also links to its tables through
SeaORM `table_name`.

![Database box with tables and foreign keys](docs/tables.png)

**See what changed.** A timeline of recent commits runs along the bottom. Pick a commit, or drag across several,
and the boxes that changed light up with `+added −removed` counts, brighter for bigger changes. New arrows show
in green, removed ones dashed. "Open changes" opens just the boxes needed to show the changed files.

![Picking a commit, opening the changes, reading a diff](docs/history.gif)

![A range of five commits, one level open](docs/range.png)

**See what Claude did.** With the plugin installed, every Claude turn that changes code becomes a mark on a
second, purple row above the commits, labelled with what you asked. Pick one (or drag across several) to see what
Claude touched, including work that isn't committed yet, edits made from the shell, and new arrows. The page
rebuilds itself after each turn. Your prompts stay inside `.git/atlas/`, so they're never committed or pushed.

**Read the diff when you want it.** Diffs stay hidden until you ask. Double-click a changed file to see its diff,
then open it in your editor at the changed line (VS Code by default; set `editorUrl` in the model), copy the
`git` command, or ask Claude about it. `"editorUrl": ""` hides that button and keeps your local path out of the page.

![Diff card for one file](docs/diff.png)

**Ask Claude.** Right-click any box: *Explain this*, *How does it connect?*, *What's risky here?*, or your own
question. On changed boxes: *Explain this change*. Claude reads the code under the box you ask about, within limits: about 60 KB per
question (whole files for the most connected, outlines for the rest), with secret-looking values masked. Anyone you
share the page with can read that code too. Build with `--no-source` to leave it out. Asking inside the page works when it's published as a
Claude artifact (`/atlas` does this for you); anywhere else, "Copy for Claude Code" gives you a prompt to paste.

**Follow one path.** `/flow the checkout` has Claude follow one real input through the code and draw it step by
step, with what each step carries. New in 0.7.0: see [Flows](#flows-follow-one-path-through-the-code) below.

**Watch it live.** `/atlas live` (or `node skills/atlas/serve.mjs <repo>`) opens the map from a small server on your
machine. Save a file, or let Claude finish a turn, and the map rebuilds itself a moment later; the open page reloads
with the same boxes open and the same view. The server only answers this machine and only serves `.atlas/`.

**Keep it local.** `/atlas` publishes the page as a private Claude artifact. The published copy holds the code for Ask,
the diffs and your prompts on the Claude row, but never your local folder path. To keep everything on your machine, run
`/atlas local` or set `"publish": false` in `.atlas/model.json`: you get the path to `atlas.html` instead.

## Flows: follow one path through the code

The atlas shows what the code *is*. A flow shows what *happens*. Claude takes one real input (a button press, a
request, a scheduled job, a sync), follows it through the code in order, and draws every step with what it carries.
Reach for one when you need to know how a feature works end to end: before changing it, while reviewing a change that
crosses several modules, when a request ends up somewhere it shouldn't, or to show a new teammate around.

![Stepping through a flow: each numbered step lights up with its payload, then the decision's code](docs/flow.gif)

**Make one.** In Claude Code, inside a repo:

```
/flow the checkout
/flow how a scheduled post gets published
/flow the signup with "an email that's already registered"
```

Claude picks a real example: the one you give, or one from the repo's own tests, fixtures or seed data (never logs or
production data). It reads the code the example actually goes through, writes `.atlas/flows/<id>.json`, builds the page
and publishes it as a private Claude artifact, the same way `/atlas` does. Say you want it local and you get the path
to the page instead. A flow works with or without an atlas; with one, Claude reuses the atlas's group names.

**Read it.**

- **Boxes** are the stages, named the way a person would ("Loan limits", not `checkLimit()`). Their colour says what
  they are: entry or UI, code, the core logic the flow is about, a model call, a data store, an outside service.
- **Numbered arrows** are the calls and replies, in the order they happen. Click a number to see its payload: the real
  shape from the code (the JSON, the SQL, the event, the prompt), with this example's values.
- **← →** step through the flow. A dot carries the data along each arrow.
- **Click a box** to see what it does in this flow, its files, and the bodies of the functions behind it. Long
  lines wrap, indented past where the line starts.
- **Drag the side panel's left edge** to make it wider or narrower; double-click the edge to put it back. The browser
  remembers the width.
- **Dashed boxes** are pieces that should exist and don't, and dotted arrows are steps that only happen sometimes.
  Drag boxes to rearrange them; *Reset layout* puts them back.

**On the atlas.** Boxes a flow passes through get a *flow ↗* badge that opens it, and their right-click menu lists
*Open flow*. When a function under the flow changes, the badge turns into *flow · old*.

![Atlas boxes with flow badges, and the right-click menu's Open flow item](docs/flow-badge.png)

**Keep it current.** `/flow` on its own lists your flows: current, out of date, or never built. `/flow refresh <id>`
has Claude read what changed in the functions under it and update the flow. Your arrangement of the boxes is kept
as long as the boxes stay the same.

**What a flow page holds.** The example, the payloads, and the bodies of the functions it shows, with secret-looking
values masked. Anyone you share a published flow with can read that code. Flows live beside the model in
`.atlas/flows/`: `<id>.json` is what Claude wrote, and `<id>/index.html` with `stamp.json` is what the build makes.
In Pi the skill is `/skill:flow`; in OpenCode, link `skills/flow` as shown below. Neither publishes, so you get the
path to the page.

## Install

```
/plugin marketplace add papapitufo/atlas
/plugin install atlas@atlas
```

Then run `/atlas` in any repo (JS/TS, Java/Kotlin/Groovy, Python, C/C++, Go, Rust, PHP, Elixir, C#, Swift, Salesforce
Apex and LWC), and `/flow` to follow one path through it. Run `/atlas` again later to refresh the map and history.

Installing the plugin also turns on the Claude row. Start a new session afterwards, because hooks load when a
session starts. From then on, each turn that changes code in a repo with an atlas (`.atlas/model.json`) is
recorded, and the local `atlas.html` rebuilds itself. Repos without an atlas are ignored, and so is a cloned repo
that ships its own `.atlas/model.json`, until you run `/atlas` in it yourself. To update the published copy, run
`/atlas` again.

To stop recording turns, set `"turns": false` in `.atlas/model.json` (for everyone who uses the repo), or run
`git config atlas.turns false` in one clone (add `--global` for every repo). Plugin updates keep the setting. The page
then shows no turns and still rebuilds when HEAD moves. Turns already recorded stay in `.git` until you delete them:
`rm .git/atlas/turns.jsonl` and
`git for-each-ref --format='delete %(refname)' refs/atlas/turns | git update-ref --stdin`.

**From a local clone.** Point Claude Code at the folder instead:

```
git clone https://github.com/papapitufo/atlas ~/atlas
/plugin marketplace add ~/atlas
/plugin install atlas@atlas
```

**Skill only, without the plugin.** You can link `skills/atlas` into `~/.claude/skills/atlas` (and `skills/flow`
into `~/.claude/skills/flow`) instead. You get `/atlas` and `/flow` but no hooks, so add them yourself with `/hooks`, or in `~/.claude/settings.json`:

```json
"hooks": {
  "UserPromptSubmit": [{ "hooks": [{ "type": "command", "command": "node ~/atlas/skills/atlas/turn-hook.mjs start" }] }],
  "Stop":             [{ "hooks": [{ "type": "command", "command": "node ~/atlas/skills/atlas/turn-hook.mjs stop" }] }]
}
```

Don't install both the plugin and the linked skill, or `/atlas` will show up twice.

**In Pi.** The repo is also a [Pi](https://pi.dev) package (`package.json` → `pi`): the skill, plus an extension
(`extensions/atlas.ts`) that does what the hooks do, so agent turns show up on the second row too.

```
pi install git:github.com/papapitufo/atlas     # or a local clone: pi install ~/src/atlas
```

Then run `/skill:atlas` in a repo (and `/skill:flow` to draw a flow). Start a new session (or `/reload`) after installing. Pi has no artifact
publishing, so you get the path to `.atlas/atlas.html`; "Ask Claude" in the page falls back to copying a prompt you
can paste into Pi. The extension runs the hook with Pi's own Node; set `ATLAS_NODE` to use another one. Don't also
link `skills/atlas` into `~/.agents/skills`, or the skill loads twice.

**In OpenCode** (2.x; the plugin uses OpenCode's V2 plugin API). Link the skill and the plugin into OpenCode's config folder:

```
git clone https://github.com/papapitufo/atlas ~/atlas
mkdir -p ~/.config/opencode/skills ~/.config/opencode/plugins
ln -s ~/atlas/skills/atlas ~/.config/opencode/skills/atlas
ln -s ~/atlas/skills/flow ~/.config/opencode/skills/flow
ln -s ~/atlas/extensions/opencode.ts ~/.config/opencode/plugins/atlas.ts
```

Then start OpenCode in a repo and ask it to map the codebase with the atlas skill. The plugin
(`extensions/opencode.ts`) does what the hooks do for Claude Code, so agent turns show up on the second row too,
labelled "OpenCode". OpenCode has no artifact publishing, so you get the path to `.atlas/atlas.html`; "Ask Claude"
in the page falls back to copying a prompt you can paste into OpenCode. The plugin runs the hook with Node from
PATH, so Node 20 or newer must be on PATH; set `ATLAS_NODE` to use another runtime.

**What gets stored.** Snapshots are git trees under `refs/atlas/turns/`, and the log is `.git/atlas/turns.jsonl`.
Neither is pushed, and your branch, staged files and stash are never touched. Running `/atlas` also leaves
`.git/atlas/enabled`, which turns recording on for that clone. To stop recording in one repo, delete that file. To clear
everything: `rm -r .git/atlas && git for-each-ref --format='%(refname)' refs/atlas | xargs -n1 git update-ref -d`.

## Privacy and safety

**What runs on your machine.** The plugin's hooks run on every prompt in every Claude Code session, because that's how
plugin hooks work. Outside a repo with an atlas, they check for `.atlas/model.json` and stop. They read nothing and
send nothing. In a repo where you ran `/atlas`, they snapshot the working tree with git and rebuild the local page.
A repo you cloned that ships its own `.atlas/model.json` is left alone until you run `/atlas` in it yourself, because
the opt-in marker lives in `.git`, which a clone never copies. Neither the hooks nor the builder run code from the repo;
they call `git` without a shell and read files as text.

**What leaves your machine.** Only what `/atlas` publishes, as a private Claude artifact that only you can open until
you share it:
the map, the code *Ask Claude* reads (secret-looking values masked), the diffs, and your prompts on the Claude row. Never
your local folder path. Leave out the code with `--no-source` or `"source": false`, the diffs with `--no-diffs`, and the
history with `--no-history`, and your prompts by turning off turns (`"turns": false`). To publish nothing at all, use `/atlas local` or `"publish": false`.
`/flow` publishes the same way: the flow page, with the bodies of the functions it shows (secret-looking values
masked). Ask for a local flow to keep it on your machine.

**Reporting a security problem.** Please don't open a public issue. Use
[Report a vulnerability](https://github.com/papapitufo/atlas/security/advisories/new) on the Security tab instead.


## What Atlas reads

Arrows come from the code itself, not from guesses. For each language:

| Language | Arrows from | Also |
|---|---|---|
| JS / TS | relative imports; `paths` and `baseUrl` from the nearest `tsconfig.json`, or `jsconfig.json` in a JavaScript project, and the configs they `extend`; workspace packages | Drizzle and Prisma tables; `CREATE TABLE` and raw SQL in strings; Next.js route summaries |
| Java / Kotlin / Groovy | `import`s, and classes of the same package named in the code | JPA `@Entity` tables |
| Python | `import` and `from … import`, including `src/` layouts | `CREATE TABLE` and raw SQL in strings |
| C / C++ | `#include`, beside the file first, then the include roots | |
| Go | imports, through each `go.mod`; names used from the same package | |
| Rust | `use` paths, `crate::` / `super::` / `self::`, per Cargo package and across workspace crates | SeaORM tables; SQL in strings |
| PHP | `use` lines, names in the same namespace, fully qualified names, `require` / `include` paths | class docblocks and WordPress plugin headers as summaries |
| Elixir | `alias` / `import` / `use` / `require`, `%Struct{}` and `Mod.fun()` calls, matched to each `defmodule`; remote components in HEEx; colocated and `embed_templates` templates | Ecto schemas and migrations; `@moduledoc` summaries |
| C# | type names, matched to each declaration by namespace: the file's own namespace and the ones above it, `using` / `using static` / aliases, global usings (in code, `<Using>` in the `.csproj` and `Directory.Build.props`), qualified names; `[Audit]` → `AuditAttribute`; extension method calls | raw SQL in strings; `/// <summary>` summaries |
| Swift | type names and top-level function calls, matched to each declaration by module: SwiftPM targets (read from `Package.swift`, never run) and the folders beside an `.xcodeproj` (below the repo root when there is none); the file's own module, then `import` / `@testable import` and what those modules `@_exported import`, qualified names (`Core.Plan`); `extension Plan`; types declared in extensions (`Editor.Toolbar`) | summaries from the comment that opens the file, usually a `///`, below Xcode's file header and licence blocks |
| Salesforce | Apex classes per package directory; LWC `c/…` and `@salesforce/apex/…` imports | |

Outside services (Stripe, an AI API, a WordPress core class) are matched by the packages, hosts or text you list in
the model. In a git repo, the files come from git: `.gitignore` decides what's build output, so a tracked
`scripts/build/` stays on the map. Other file types can be placed with `"extensions"` in the model; they get no
arrows. `skills/atlas/SKILL.md` has the details for each language.

## How it works

- Claude writes `<repo>/.atlas/model.json`: the **meaning**. Boxes, 1–3 word names, ≤10-word summaries,
  which files each group owns (globs), outside services, people, and links code can't show.
- `skills/atlas/build.mjs` adds the **facts**. It places every file, reads imports, finds tables and
  outside services, reads the last 100 commits, and writes `atlas.html` (the page), `index.json`
  (file → box), `diffs.json` (loaded only when you open a diff) and `source.json` (the code *Ask Claude* reads).
- `skills/atlas/viewer.html` is the page: ELK.js layout, hand-drawn bundled arrows, no framework.

```
node skills/atlas/build.mjs <repo>/.atlas/model.json --summary    # also: --commits N, --since DATE, --no-history, --no-source, --share
```

See `skills/atlas/SKILL.md` for the model schema, and `skills/atlas/examples/shelf.json` for a full example.

Flows work the same way: Claude writes `<repo>/.atlas/flows/<id>.json` (the stages, the steps in order, what each
carries, which functions to show), and `skills/flow/build.mjs` checks it, pulls those functions from the repo (secrets
masked), and writes `index.html` plus `stamp.json`, a fingerprint of each function that tells the atlas build when the
flow is out of date. See `skills/flow/SKILL.md` and `skills/flow/examples/borrow.json`.

```
node skills/flow/build.mjs <repo>/.atlas/flows/<id>.json    # build one flow
node skills/flow/build.mjs <repo> --status                  # list flows: current, out of date, not built
```

## Try it on the demo

The pictures above are of **Shelf**, a small made-up app (neighbours lending books) with a few weeks of history:

```
node demo/make-shelf.mjs /tmp/shelf
node skills/atlas/build.mjs /tmp/shelf/.atlas/model.json
node skills/atlas/serve.mjs /tmp/shelf     # opens the map, and keeps it current as files change
```

And the flow in the picture above, which the atlas then marks on the boxes it passes through:

```
mkdir -p /tmp/shelf/.atlas/flows && cp skills/flow/examples/borrow.json /tmp/shelf/.atlas/flows/
node skills/flow/build.mjs /tmp/shelf/.atlas/flows/borrow.json
node skills/atlas/build.mjs /tmp/shelf/.atlas/model.json
```

You can also open `atlas.html` straight from disk; everything works except diffs, which browsers won't load
from a local file.

## Updating

Inside Claude Code, open `/plugin` and update Atlas there. From a terminal:

```
claude plugin marketplace update atlas
claude plugin update atlas@atlas
```

Then start a new session. See [CHANGELOG.md](CHANGELOG.md) for what changed.

**Updating from before 0.5.0:** run `/atlas` once in each repo that has an atlas. Until you do, its Claude row stops
recording, because the hook now only acts where `/atlas` has run in that clone.

In Pi: `pi update --extensions` (a local path install picks up changes on `/reload`).

## Releasing

1. Raise `version` in `.claude-plugin/plugin.json` (and the same `version` in `package.json`, for Pi). Without this, people who already installed Atlas won't get the changes.
2. Add an entry to `CHANGELOG.md`.
3. Commit, then tag and push: `git tag vX.Y.Z && git push origin main vX.Y.Z`.
4. Create the GitHub release from the changelog entry: `gh release create vX.Y.Z --title "Atlas X.Y.Z" --notes-file <entry>`.

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for how the code is laid out and what a
pull request needs. Report security problems privately, through
[Report a vulnerability](https://github.com/papapitufo/atlas/security/advisories/new).

## Contributors

<!-- contributors:start -->
Thank you to everyone whose pull request made it in:

<p>
<a href="https://github.com/vpatel85" title="vpatel85"><img src="https://github.com/vpatel85.png?size=96" width="48" height="48" alt="vpatel85"></a>
<a href="https://github.com/dh1011" title="dh1011"><img src="https://github.com/dh1011.png?size=96" width="48" height="48" alt="dh1011"></a>
<a href="https://github.com/moshethebeadle" title="moshethebeadle"><img src="https://github.com/moshethebeadle.png?size=96" width="48" height="48" alt="moshethebeadle"></a>
<a href="https://github.com/felipelube" title="felipelube"><img src="https://github.com/felipelube.png?size=96" width="48" height="48" alt="felipelube"></a>
<a href="https://github.com/brtmax" title="brtmax"><img src="https://github.com/brtmax.png?size=96" width="48" height="48" alt="brtmax"></a>
<a href="https://github.com/codeslinger" title="codeslinger"><img src="https://github.com/codeslinger.png?size=96" width="48" height="48" alt="codeslinger"></a>
<a href="https://github.com/icholy" title="icholy"><img src="https://github.com/icholy.png?size=96" width="48" height="48" alt="icholy"></a>
<a href="https://github.com/zdcthomas" title="zdcthomas"><img src="https://github.com/zdcthomas.png?size=96" width="48" height="48" alt="zdcthomas"></a>
<a href="https://github.com/kanalia7355" title="kanalia7355"><img src="https://github.com/kanalia7355.png?size=96" width="48" height="48" alt="kanalia7355"></a>
<a href="https://github.com/shiwng" title="shiwng"><img src="https://github.com/shiwng.png?size=96" width="48" height="48" alt="shiwng"></a>
<a href="https://github.com/marospekarik" title="marospekarik"><img src="https://github.com/marospekarik.png?size=96" width="48" height="48" alt="marospekarik"></a>
<a href="https://github.com/LoyVanBeek" title="LoyVanBeek"><img src="https://github.com/LoyVanBeek.png?size=96" width="48" height="48" alt="LoyVanBeek"></a>
<a href="https://github.com/stevenw1" title="stevenw1"><img src="https://github.com/stevenw1.png?size=96" width="48" height="48" alt="stevenw1"></a>
<a href="https://github.com/epeicher" title="epeicher"><img src="https://github.com/epeicher.png?size=96" width="48" height="48" alt="epeicher"></a>
<a href="https://github.com/abhisharma2" title="abhisharma2"><img src="https://github.com/abhisharma2.png?size=96" width="48" height="48" alt="abhisharma2"></a>
<a href="https://github.com/rafiferdos" title="rafiferdos"><img src="https://github.com/rafiferdos.png?size=96" width="48" height="48" alt="rafiferdos"></a>
<a href="https://github.com/nurhikam" title="nurhikam"><img src="https://github.com/nurhikam.png?size=96" width="48" height="48" alt="nurhikam"></a>
<a href="https://github.com/kolinabir" title="kolinabir"><img src="https://github.com/kolinabir.png?size=96" width="48" height="48" alt="kolinabir"></a>
<a href="https://github.com/edward-kim-dev" title="edward-kim-dev"><img src="https://github.com/edward-kim-dev.png?size=96" width="48" height="48" alt="edward-kim-dev"></a>
<a href="https://github.com/dankicode" title="dankicode"><img src="https://github.com/dankicode.png?size=96" width="48" height="48" alt="dankicode"></a>
<a href="https://github.com/amShivRai" title="amShivRai"><img src="https://github.com/amShivRai.png?size=96" width="48" height="48" alt="amShivRai"></a>
</p>

- [@vpatel85](https://github.com/vpatel85): [#6](https://github.com/papapitufo/atlas/pull/6) Keep $ patterns in page data as plain text · [#39](https://github.com/papapitufo/atlas/pull/39) Read Groovy files like Java and Kotlin
- [@dh1011](https://github.com/dh1011): [#9](https://github.com/papapitufo/atlas/pull/9) Keep custom extensions without import scanners
- [@moshethebeadle](https://github.com/moshethebeadle): [#8](https://github.com/papapitufo/atlas/pull/8) Short file-box names: class name first, folders only on clashes
- [@felipelube](https://github.com/felipelube): [#14](https://github.com/papapitufo/atlas/pull/14) Python: read every from-import line, and src/ packages in project folders · [#15](https://github.com/papapitufo/atlas/pull/15) Resolve JS/TS imports in monorepos: per-app tsconfig, workspace packages, ./x.js
- [@brtmax](https://github.com/brtmax): [#10](https://github.com/papapitufo/atlas/pull/10) Derive C/C++ arrows from #include
- [@codeslinger](https://github.com/codeslinger): [#12](https://github.com/papapitufo/atlas/pull/12) Pi package: skill + extension that records agent turns
- [@icholy](https://github.com/icholy): [#13](https://github.com/papapitufo/atlas/pull/13) Derive Go arrows from imports
- [@zdcthomas](https://github.com/zdcthomas): [#17](https://github.com/papapitufo/atlas/pull/17) Rust: arrows from `use` paths, per Cargo package
- [@kanalia7355](https://github.com/kanalia7355): [#27](https://github.com/papapitufo/atlas/pull/27) feat: add OpenCode support (skill + turn-recording plugin)
- [@shiwng](https://github.com/shiwng): [#35](https://github.com/papapitufo/atlas/pull/35) fix: mark OpenCode sessions open before the lookup
- [@marospekarik](https://github.com/marospekarik): [#33](https://github.com/papapitufo/atlas/pull/33) Build: list files with git so a tracked build/ folder is mapped · [#34](https://github.com/papapitufo/atlas/pull/34) Build: read CREATE TABLE and raw SQL from JS and Python strings
- [@LoyVanBeek](https://github.com/LoyVanBeek): [#32](https://github.com/papapitufo/atlas/pull/32) Port the OpenCode plugin to the V2 plugin API
- [@stevenw1](https://github.com/stevenw1): [#36](https://github.com/papapitufo/atlas/pull/36) Record turns in repos that ignore the whole .atlas folder
- [@epeicher](https://github.com/epeicher): [#43](https://github.com/papapitufo/atlas/pull/43) Read path aliases from jsconfig.json · [#44](https://github.com/papapitufo/atlas/pull/44) Read PHP: arrows, summaries and outlines
- [@abhisharma2](https://github.com/abhisharma2): [#45](https://github.com/papapitufo/atlas/pull/45) Elixir: module arrows, HEEx, Ecto tables, @moduledoc summaries · [#52](https://github.com/papapitufo/atlas/pull/52) C#: type arrows by namespace, global usings, SQL in strings, &lt;summary&gt; summaries
- [@rafiferdos](https://github.com/rafiferdos): [#55](https://github.com/papapitufo/atlas/pull/55) Python, Java and Kotlin: imports with a comment or alias after them make arrows
- [@nurhikam](https://github.com/nurhikam): [#61](https://github.com/papapitufo/atlas/pull/61) Show the hover card again · [#62](https://github.com/papapitufo/atlas/pull/62) Rust and Go: find manifests in git's file list
- [@kolinabir](https://github.com/kolinabir): [#59](https://github.com/papapitufo/atlas/pull/59) Keep files with non-ASCII names in the history · [#60](https://github.com/papapitufo/atlas/pull/60) Keep the history's diffs when git config changes the patch format
- [@edward-kim-dev](https://github.com/edward-kim-dev): [#58](https://github.com/papapitufo/atlas/pull/58) Swift: arrows by module (SwiftPM targets, Xcode folders), /// summaries, Swift declarations in /flow
- [@dankicode](https://github.com/dankicode): [#67](https://github.com/papapitufo/atlas/pull/67) flow: Make the side panel resizable · [#68](https://github.com/papapitufo/atlas/pull/68) flow: Wrap long code lines in the side panel
- [@amShivRai](https://github.com/amShivRai): [#69](https://github.com/papapitufo/atlas/pull/69) Keep edits that look like file headers in the diff card
<!-- contributors:end -->

Every merged pull request gets its author a place here, kept up to date by a workflow after each merge. Changes also
credit their authors in the [changelog](CHANGELOG.md).

## License

MIT. See [LICENSE](LICENSE).
