---
name: flow
description: Draw one path through the code (a request, a turn, a job, a sync) as a step-by-step node graph, built from a real example and published as a private interactive page. Boxes are stages with their function bodies; numbered arrows are the calls and replies in order, each opening the payload it carries; arrow keys step through with the data moving. Use when the user types /flow, asks how a module or feature works end to end, asks to "show me the flow", "trace what happens when…", "walk me through a request/turn/job", or wants an existing flow refreshed after code changes.
argument-hint: "[flow or module] [with \"example input\"] | refresh [id] | (nothing: list flows)"
---

# Flow

Atlas shows what the code *is*. A flow shows what *happens*: one real input followed through the code, box by box,
in order, with what each step carries. As with atlas, your job is the **meaning** (which stages a person would name,
what each step carries and why). The builder does the **facts** (function bodies, checks, layout, fingerprints).

Files in this skill's folder (the base directory shown when this skill loads):
- `build.mjs`: checks the flow, pulls each box's functions from the repo, masks secret-looking values, and writes
  `index.html` (one self-contained page; ELK lays it out in the browser) plus `stamp.json` (the code's fingerprint).
- `viewer.html`: the page. **Don't restyle or edit it** for a single flow.
- `examples/borrow.json`: a complete flow for a made-up app. Read it before writing your first flow.

## Steps

1. **What was asked.**
   - `/flow` alone: run `node <skill dir>/build.mjs <repo> --status` and list the flows: current, out of date, never
     built. Offer to refresh the out-of-date ones. Stop there.
   - `/flow refresh <id>`, `/flow <id>` for an existing `.atlas/flows/<id>.json`, or a flow the status calls out of
     date: refresh (step 6).
   - Anything else is a new flow: "the checkout", "how a scheduled post gets published", or an atlas box path
     (`Server › Loans: `) followed by what to follow. If what to follow is unclear, ask one question.
2. **Pick a real example.** The input the person gave, or one from the repo's own tests, evals, fixtures or seed data.
   Prefer one that exercises the interesting path (a wrong answer, a retry, a failed payment). Never take one from
   logs, the database or production data, and never a real person's data.
3. **Trace it in the code.** Start at the entry point (route, socket handler, job, CLI) and follow the calls the
   example actually takes, reading as you go. If `.atlas/model.json` exists, read it first: reuse its group names for
   the flow's groups, and its notes. Note each function you'd show for each stage, with its file and name.
4. **Write `<repo>/.atlas/flows/<id>.json`** (schema below). This is the work. Get it right:
   - **10–25 boxes**, each a stage a person would name ("Turn contract", not "contractGap()"). Name 1–3 words; `line`
     a few words under it; `about` 1–2 plain sentences on what it does *in this flow*. List boxes in the order the
     flow first reaches them: the layout follows that order.
   - **Edges in the order they happen.** Every call gets its reply edge when the reply carries something
     (`"style": "reply"` when it returns to a model or caller). `label` is the payload's name in a few characters,
     `what` is one sentence, `payload` is what actually travels: the real format from the code (the JSON, the SQL, the
     prompt section, the event), with this example's values. Set `"sample": true` when values are illustrative.
   - **Kinds:** `entry` (where the input arrives, UI), `code`, `core` (the domain logic the flow is about; name it
     with `coreLabel`, e.g. "pedagogy"), `llm` (a large model call), `model` (a small classifier or decision model),
     `store` (database, queue, cache), `external` (outside service), `missing` (a stage that should exist and doesn't).
   - **What's missing or odd goes in the graph**, not in chat: a `missing` box with a dashed (`"style": "maybe"`,
     `"n": "–"`) edge saying what it would carry. Same for "only sometimes" steps.
   - **Groups** are modules (from the atlas where there is one). Mark the one the flow is about `"kind": "core"`.
   - **Code refs:** `"path#name"`, `"path#name:2"` (2nd declaration), `"path#Class.name"`, `"path#L10-40"`, or a bare
     path. `name` can be a function, method, class or a constant (`"db/schema.ts#loans"` for a Drizzle table).
     `Class.name` looks inside that type, not in a comment or a string that names it; for a Swift or Rust type, in
     every block of it in the file, in order (extensions, `impl` blocks). `Outer.Inner.name` is that `Outer`'s `Inner`
     (in Swift, also `extension Outer.Inner`). Two or three per box at most: the functions a reader would open first.
   - **No secrets:** never a key, token or password value in a payload; name env vars by key only. The build masks
     secret-looking values, but don't rely on it.
5. **Build and fix:**
   ```
   node <skill dir>/build.mjs <repo>/.atlas/flows/<id>.json
   ```
   It refuses a flow with unknown nodes, groups or kinds, or a code ref it can't find (fix the ref: a renamed
   function, a wrong `:n`). Read the warnings: a box with no code, an edge with no payload or sentence, a box no edge
   reaches. Repeat until it builds clean.
6. **Refresh** (an existing flow): run `--status`, read the changed functions it names, and update what they changed:
   the `about`, a payload, an edge that no longer happens, a new stage. Then build. Keep ids, so people's arranged
   layouts survive; a changed set of boxes resets them.
7. **Publish**, unless the person asked to keep it local: publish `<repo>/.atlas/flows/<id>/index.html` as a private
   artifact titled with the flow's title, icon `flow`. On the first publish, write the result's `url` into the flow
   as `"artifact"` and its slug as `"artifactSlug"`, and rebuild (the atlas links to it from there). A refresh
   republishes to `artifactSlug`. The page carries the function bodies it shows: say so the first time.
8. **Atlas:** if `.atlas/model.json` exists, rebuild the atlas page (`node <atlas skill dir>/build.mjs
   <repo>/.atlas/model.json`). The boxes the flow passes through get a "flow" badge, a menu link to the page, and an
   "old" mark once the code under it changes. Publishing the atlas still happens only through `/atlas`.
9. **Reply in three lines or fewer:** the link, the story in one sentence, and anything you weren't sure of.

## flow.json

```jsonc
{
  "title": "Borrowing a book",                // the page title and h1
  "coreLabel": "lending rules",               // legend name for "core" boxes (default "core logic")
  "example": {                                 // shown above the graph
    "context": { "label": "Book page", "text": "Dune · on Ana's shelf, 400 m away" },
    "input": "Borrow for 2 weeks",
    "note": "A seeded book from the demo data."
  },
  "groups": [{ "id": "rules", "name": "Loan rules", "kind": "core" }, { "id": "web", "name": "Website" }],
  "nodes": [
    { "id": "page", "name": "Book page", "line": "Borrow button", "kind": "entry", "group": "web",
      "about": "The member asks to borrow. The page posts the request and waits.",
      "code": ["app/books/[id]/page.tsx#BorrowButton"] },
    { "id": "limit", "name": "Loan limit", "line": "max 3 open loans", "kind": "core", "group": "rules",
      "about": "Counts the member's open loans and refuses a fourth.", "code": ["lib/loans.ts#canBorrow"] },
    { "id": "remind", "name": "Due reminder", "line": "missing", "kind": "missing",
      "about": "Missing. Nothing reminds the borrower before the due date." }
  ],
  "edges": [                                   // in the order they happen; numbered 1, 2, … unless "n" is given
    { "from": "page", "to": "limit", "label": "POST /loans", "what": "The request, with the member from the session.",
      "payload": { "bookId": "b_812", "weeks": 2 }, "sample": true },
    { "from": "limit", "to": "page", "label": "409 · limit", "style": "reply", "what": "…", "payload": "…" },
    { "from": "limit", "to": "remind", "label": "due date", "n": "–", "style": "maybe", "what": "Would schedule it.",
      "payload": "would carry: { loanId, dueAt }" }
  ],
  "footer": "The *rules column* decides; the page only asks.",   // optional closing line; *word* is highlighted
  "direction": "DOWN",                         // optional: DOWN (default) or RIGHT
  "groupLayout": "drawn",                      // optional: "drawn" (default: outlines drawn round boxes laid out freely,
                                               // split where they'd cover others) or "boxes" (ELK keeps each group together)
  "artifact": "https://claude.ai/artifact/…", "artifactSlug": "…"   // written after the first publish
}
```

`payload` can be a string (shown as is) or JSON (pretty-printed). `"shadow": true` on a node fades it (a stage that
runs but whose result isn't used yet).
