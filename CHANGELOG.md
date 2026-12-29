# Changelog

Atlas follows the `version` in `.claude-plugin/plugin.json`. Claude Code uses it to decide whether there's an
update, so raise it with every release (see "Releasing" in the README).

## Unreleased

## 0.9.1 - 2026-12-29

- **/flow:** the side panel can be resized: drag its left edge, or focus it and use ← →; double-click puts it
  back. The browser remembers the width. (#67, by dankicode)
- **/flow:** long code lines in the side panel wrap instead of scrolling sideways, indented past where the line
  starts. (#68, by dankicode)
- **Fix:** the diff card hid real edits that look like file headers, such as a removed SQL comment (`--- old note`)
  or an added `++count`. Headers are now hidden only before the first hunk. (#69, by amShivRai)

## 0.9.0 - 2026-12-27

- **Swift.** Arrows from type names and top-level function calls, matched to each declaration by module: SwiftPM
  targets (read from `Package.swift` as text, never run) and the folders beside an `.xcodeproj`. A file sees its own
  module, then what it imports (`import`, `@testable import`, `import struct Core.Plan`, and what those modules
  `@_exported import`), and qualified names (`Core.Plan`). `extension Plan` links to `Plan`, and types declared in
  extensions are found as `Editor.Toolbar`. Summaries come from the comment that opens the file, below Xcode's header
  and licence blocks. `Carthage/` is now always skipped, like `Pods/`. (#58, by edward-kim-dev)
- **/flow:** Swift protocols, actors, extensions and computed properties are declarations. `Type.name` looks in the
  type's block in code, not in a comment or a string that names it, and for Swift and Rust in every block of the type
  (extensions, `impl` blocks). A Rust call like `Type::new()` that ends a body is no longer taken for a declaration.
  (#58, by edward-kim-dev)
- **Fix:** files with non-ASCII names (`café.js`) were missing from the history: git quoted their names, so no
  change matched a file on the map. (#59, by kolinabir)
- **Fix:** the history had no diffs when git config set `diff.noprefix`, other diff prefixes or an external diff
  tool. (#60, by kolinabir)
- **Faster Rust and Go builds:** `Cargo.toml` and `go.mod` are found in git's file list instead of a second walk of
  the folder, so ignored output such as `target/` is never read. (#62, by nurhikam)

## 0.8.1 - 2026-12-27

- **Fix:** hovering a box on the atlas page showed no card. Since 0.7.0 the card read a box's flows from a variable
  that only existed in the drawing code, so every hover threw `fl is not defined`. (#61, by nurhikam)

## 0.8.0 - 2026-12-23

- **Elixir.** Arrows from `alias`, `import`, `use`, `require`, `%Struct{}` and `Mod.fun()`, matched to each
  `defmodule` (nested modules included), with names in strings, docs, comments and `quote` blocks skipped. HEEx
  remote components count, and templates expand names through the aliases of the module that renders them. Ecto
  schemas and migrations become tables (multi-line `create table(...)`, `timestamps()` options, several schemas on
  one table), and summaries come from `@moduledoc`. (#45, by abhisharma2)
- **C#.** Arrows from type names, matched to each declaration by namespace and generic arity: the file's own
  namespace and the ones around it, `using` lines in the order C# reads them (a using inside a namespace block comes
  before the namespaces around it), `using static`, aliases, global usings (in code, `<Using>` in the `.csproj` and
  `Directory.Build.props`), qualified names, `[Audit]` → `AuditAttribute`, and extension method calls. Raw SQL in
  C# strings links to tables, and summaries come from `/// <summary>`. (#52, by abhisharma2)
- **Fix:** a Python, Java or Kotlin import with something after it on the line (`import app.a  # noqa`,
  `import a.B; // why`, `import app.c; app.c.go()`, Kotlin's `import a.B as C`) makes its arrow again; it was
  dropped without a warning. (#54, #55, by rafiferdos)

## 0.7.0 - 2026-12-19

- **`/flow`: one path through the code, step by step.** A second skill follows one real input (a request, a button
  press, a job) through the code and draws it as a node graph: stages with the function bodies behind them, numbered
  calls and replies with the payload each carries, ← → stepping with the data moving, missing pieces as dashed boxes,
  draggable boxes. Function bodies come from Java, Kotlin, JS/TS, Python, Go, Rust and other brace languages, with
  secrets masked. Atlas boxes a flow passes through get a *flow* badge and an *Open flow* menu item, marked *old* when
  a function under the flow changes. `/flow` alone lists your flows and which are out of date. See "Flows" in the
  README.
- **Live atlas.** `/atlas live` (`skills/atlas/serve.mjs`) serves the page on 127.0.0.1, rebuilds it when files
  change, and the open page reloads with the same boxes open and the same view. Only `.atlas/` is served.
- **PHP** (#44, by epeicher). Classes, interfaces, traits and enums are found by the name they declare, so PSR-4,
  classmaps and WordPress `class-foo.php` files resolve without `composer.json`. Arrows come from `use` lines, names
  in the same namespace, fully qualified names and `require` / `include` paths. Class docblocks and WordPress plugin
  headers become summaries. Outside classes such as `WP_*` and `Stripe\**` reach outside services.
- **OpenCode** (#27, by kanalia7355). The atlas skill and a plugin that records OpenCode's turns on the second row.
  Ported to OpenCode's V2 plugin API (#32, by LoyVanBeek), and sessions are marked open before the lookup (#35,
  by shiwng).
- **Groovy** (#39, by vpatel85). `.groovy` files get arrows the way Java and Kotlin do.
- **Tables from code** (#34, by marospekarik). `CREATE TABLE` in JS and Python strings becomes a table, and raw SQL
  in those files (`FROM loans`) links them to it.
- **Files come from git** (#33, by marospekarik). In a git repo, `.gitignore` decides what's build output, so a
  tracked `scripts/build/` folder is mapped.
- **`jsconfig.json` aliases** (#43, by epeicher). A JavaScript project's path aliases resolve like `tsconfig.json`'s.
- **Turning off the Claude row** (#37). Set `"turns": false` in `.atlas/model.json` (shared with the repo) or run
  `git config atlas.turns false` (one clone, or `--global`) and the hook stops keeping snapshots and prompts. The page
  shows no turns. Plugin updates keep the setting.
- **Contributors in the README.** Everyone whose pull request was merged, with their PRs.
- **Fix:** turns are recorded in repos that ignore the whole `.atlas` folder (#36, by stevenw1).
- **Fix:** a turn that changed a file without changing its size, in the same second as the last commit or `git add`,
  is recorded again. It could be dropped when the turn ended in a later second (#29).
- Secret masking moved to `skills/atlas/redact.mjs`, shared by both builders.

## 0.6.0 - 2026-12-12

- **Rust** (#17, by zdcthomas). `.rs` files get arrows from real `use` trees and `crate::` / `super::` / `self::` paths, with one module
  index per Cargo package, across workspace crates and through `pub use x::*`. Outside crates match `detect.packages`
  by the name the code uses (`aws_sdk_s3`). SeaORM entities and SQL in strings link Rust code to tables. Opening
  `//!` comments become file summaries.
- **Better file summaries** (#3). Legal banners are skipped whatever their first word (`ACME CONFIDENTIAL … Copyright
  (c) …`), and so are tool directives (`eslint-disable`, `deno-lint-ignore-file`) and `=====` rules. An `@description`,
  `@file` or `@fileoverview` tag wins over the plain comment. `"summaryIgnore"` in the model drops anything
  project-specific. A description that credits ported code mid-sentence is kept.
- **The turns row is named after the agent:** "Claude", "Pi", or "Agents" when turns come from more than one
  (suggested by codeslinger in #12).
- **Contributing:** tests run on every pull request, and there's a CONTRIBUTING guide with issue and PR templates.

## 0.5.0 - 2026-12-11

- **Turns are recorded only where you ran `/atlas`.** The hook used to act in any repo with `.atlas/model.json`,
  including one you'd just cloned that shipped its own. Now a build leaves `.git/atlas/enabled` (git never clones
  it), and the hook does nothing without it. **After updating, run `/atlas` once in each repo** to keep its Claude row.
- **Keep it local.** `/atlas local`, or `"publish": false` in the model, skips publishing and gives you the file path.
- **Published pages leave out your local path.** `/atlas` publishes a copy built with `--share`: no repo path and no
  editor button.
- **Editor link** (#16, reported by sebastientaggart). The diff card's "Open in editor" button follows `"editorUrl"` in
  the model (default `vscode://file/{path}:{line}`). `""` hides the button and leaves the local path out of the page.
- **Fix:** "Copy git command" quotes file names, so a file named like `x;curl …|sh;.ts` can't run a command
  when you paste it into a terminal.

## 0.4.0 - 2026-12-11

- **Go** (#13, by icholy). Imports resolve through `go.mod` (one or several), and a file links to the files that
  declare the names it uses (`store.Open` → `store.go`), not the whole package. `testdata/` is skipped.
- **C/C++** (#10, by brtmax). Arrows come from `#include`, resolved the way the compiler does. Include roots default
  to the repo root, `include` and `src`; set `"includeRoots"` in the model for anything else.
- **JS/TS monorepos** (#15, by felipelube). Each file resolves through its nearest `tsconfig.json` (with `extends`
  and `baseUrl`), imports by a workspace package's name reach that package's source, and `./util.js` reaches
  `util.ts`. A tsconfig `"@/*"` now wins over the built-in default.
- **Python** (#14, by felipelube; fixes #11). Every `from … import` line is read (one could swallow the next), and
  projects in a subfolder with a `src/` layout resolve their own package.
- **Pi** (#12, by codeslinger). The repo is also a [Pi](https://pi.dev) package: `pi install git:github.com/papapitufo/atlas`,
  then `/skill:atlas`. Its extension records agent turns with the same hook.

## 0.3.1 - 2026-12-10

- **Short file names for long paths** (#8, by moshethebeadle). File boxes keep their path inside the group, as
  before, when it's short (up to 4 parts, 32 characters). Longer paths shrink: Java/Kotlin/Apex files show the class
  name, others their folder + name, and only clashing names reach further up (`rest/ErrorMapper`, `core/…/Startup`).
  JVM layout folders (`src/main/java`) and a prefix every module shares (`OrderService-`) never count. A lone
  generic name keeps its folder (`billing/page`, `db/index`). The full path is still in the tooltip.
- File boxes size to their real text width (up to ~38 characters), and longer names lose their middle, not their
  end (#8).
- Java/Kotlin/Apex files in one group share one naming style: if one shrinks to its class name, they all do.
- **Fix:** a name or summary containing `` $` ``, `$'`, `$&` or `$$` no longer breaks the page (#6, by vpatel85).
- **Fix:** extensions Atlas has no import reader for (Go, C#, Ruby…) no longer crash the build. Their files are
  placed, counted and in the history, just without arrows (#9, by dh1011; fixes #2).

## 0.3.0 - 2026-12-10

- **Ask Claude reads the code.** Answers no longer stop at "I only have the map". The page sends Claude the code under
  the box you ask about, within limits: about 60 KB per question. A file comes with the files it talks to. A group
  comes in full when it fits. Big areas come as outlines of their most connected files.
- **Limits.** Files over 100 KB go as outlines only, and `source.json` stops at 3 MB (`--source-kb N`).
  Secret-looking values (API keys, tokens, passwords, private keys) are masked, in diffs too.
- **Off switch.** `--no-source`, or `"source": false` in the model, leaves the code out of a map you want to share.

## 0.2.0 - 2026-12-08

- **Claude row.** The plugin's hook records what each Claude turn changes. Turns show on a purple row above the
  commits, labelled with your prompt, and the page rebuilds itself after each turn. Prompts stay in `.git/atlas/`.
- **Colour themes.** Auto, Light, Dark, Pastel, Blueprint and Neon. Pick one in the toolbar or press `T`. A
  model can set a default with `"theme"`.
- **Mouse zoom.** The wheel zooms on a mouse, and a trackpad still pans. Also new: `+`/`−` buttons and the
  `+`, `−` and `0` keys.
- The timeline's Now button no longer hides behind the toolbar.

## 0.1.0 - 2026-12-07

First public version: nested boxes you open in place, arrows and gateways, database tables, Ask Claude, and a
commit timeline with diffs.
