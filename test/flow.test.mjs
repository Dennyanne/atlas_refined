// /flow: the function extractor across languages, the flow build (checks, code, masking, stamp), and staleness as the
// atlas build sees it.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { extract, parseRef } from "../skills/flow/extract.mjs";
import { flowStatus } from "../skills/flow/status.mjs";

const skills = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "skills");
const flowBuild = path.join(skills, "flow", "build.mjs"), atlasBuild = path.join(skills, "atlas", "build.mjs");

function repoWith(files) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-flow-"));
  for (const [f, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true }); fs.writeFileSync(path.join(repo, f), t); }
  return repo;
}

const JAVA = `package shop;
public class Orders {
    private final Store store;
    /** Places an order once stock is checked. */
    @Transactional
    public Receipt place(Order o) throws Exception {
        if (o == null) { throw new IllegalArgumentException("{"); }
        check(o); // calls check(o)
        return store.save(o);
    }
    void check(Order o) {
        String s = "}";
    }
    static class Inner {
        void check(Order o) { log("inner"); }
    }
}
`;
const TS = `// boot
export async function sendAsk(text: string, at: { seq: number }, kind?: string): Promise<void> {
  const body = { text, at };
  await fetch(\`/ask?\${kind}\`, { method: "POST", body: JSON.stringify(body) });
}
sendAsk('Go on', { seq: 1 }, 'continue');
export const play = async (e: Entry) => {
  draw(e);
};
const twice = (n: number) => n * 2;
class Board {
  render(): void {
    this.draw();
  }
}
`;
const PY = `import os

class Grader:
    @staticmethod
    def grade(answer, expected):
        """Compare an answer with the expected one."""
        if answer == expected:
            return "correct"

        return "incorrect"

    def other(self):
        pass
`;
const GO = `package hub

// Post keeps a beat and sends it on.
func (h *Hub) Post(b Beat) error {
	if b.Seq == 0 { return nil }
	return h.send(b)
}

func Post(x int) {}
`;

test("the extractor finds declarations, not calls, in Java, TS, Python and Go", () => {
  const repo = repoWith({ "Orders.java": JAVA, "main.ts": TS, "grader.py": PY, "hub.go": GO });
  const j = extract(repo, "Orders.java#place");
  assert.equal(j.line, 6);
  assert.match(j.code, /^\/\*\* Places an order/);
  assert.match(j.code, /@Transactional/);
  assert.match(j.code, /return store\.save\(o\);\n\}$/, "braces in strings don't end the body early");
  assert.equal(extract(repo, "Orders.java#check").line, 11, "the comment and the call naming check() are skipped");
  assert.equal(extract(repo, "Orders.java#check:2").line, 15);
  assert.equal(extract(repo, "Orders.java#Inner.check").line, 15);
  assert.match(extract(repo, "Orders.java#nope").error, /no declaration/);
  assert.match(extract(repo, "Orders.java#check:3").error, /only 2/);
  assert.match(extract(repo, "Missing.java#x").error, /file not found/);

  const s = extract(repo, "main.ts#sendAsk");
  assert.equal(s.line, 2, "the call on line 6 is not the declaration");
  assert.match(s.code, /JSON\.stringify\(body\) \}\);\n\}$/);
  assert.match(extract(repo, "main.ts#play").code, /^export const play[\s\S]*draw\(e\);\n\};$/);
  assert.equal(extract(repo, "main.ts#twice").code, "const twice = (n: number) => n * 2;");
  assert.equal(extract(repo, "main.ts#Board.render").line, 12);

  const p = extract(repo, "grader.py#grade");
  assert.match(p.code, /^@staticmethod\ndef grade/);
  assert.match(p.code, /return "incorrect"$/, "a blank line inside the body doesn't end it");
  assert.doesNotMatch(p.code, /def other/);

  const g = extract(repo, "hub.go#Hub.Post");
  assert.equal(g.line, 4);
  assert.match(g.code, /^\/\/ Post keeps a beat/);
  assert.equal(extract(repo, "hub.go#Post:2").line, 9);

  const r = extract(repo, "Orders.java#L2-3");
  assert.equal(r.code, "public class Orders {\n    private final Store store;");
  assert.deepEqual(parseRef("a/b.ts"), { file: "a/b.ts" });
  assert.equal(extract(repo, "main.ts").wholeFile, true);
  fs.rmSync(repo, { recursive: true, force: true });
});

const flow = (over = {}) => ({
  title: "Placing an order",
  example: { input: "2 × Dune" },
  groups: [{ id: "srv", name: "Server", kind: "core" }],
  nodes: [
    { id: "ui", name: "Basket", kind: "entry", about: "The buyer presses Buy.", code: ["main.ts#sendAsk"] },
    { id: "orders", name: "Orders", kind: "core", group: "srv", about: "Checks stock and saves.", code: ["Orders.java#place", "Orders.java#check"] },
    { id: "audit", name: "Audit", kind: "missing", about: "Nothing records refunds yet." },
  ],
  edges: [
    { from: "ui", to: "orders", label: "POST /ask", what: "The order goes to the server.", payload: { text: "2 × Dune", apiKey: "sk-abcdefghijklmnopqrstuvwx" } },
    { from: "orders", to: "ui", label: "receipt", style: "reply", what: "Back to the basket.", payload: "{ ok: true }" },
    { from: "orders", to: "audit", label: "refund", n: "–", style: "maybe", what: "Would record it.", payload: "-" },
  ],
  ...over,
});

test("a flow builds into one page with its code, masks secrets, and stamps what it showed", () => {
  const repo = repoWith({ "Orders.java": JAVA, "main.ts": TS, ".atlas/flows/order.json": JSON.stringify(flow()) });
  const r = spawnSync(process.execPath, [flowBuild, path.join(repo, ".atlas/flows/order.json")], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const html = fs.readFileSync(path.join(repo, ".atlas/flows/order/index.html"), "utf8");
  assert.ok(html.includes("<title>Placing an order</title>"));
  assert.ok(!html.includes("/*__"), "every placeholder is filled");
  const data = JSON.parse(html.match(/const FLOW=(.*?)<\/script>/s)[1]);
  assert.equal(data.id, "order");
  assert.deepEqual(data.code.orders.fns.map((f) => f.name), ["place", "check"]);
  assert.equal(data.nodes[1].code, undefined, "refs stay out of the page; the code is under data.code");
  assert.ok(!html.includes("sk-abcdefghijklmnopqrstuvwx"), "a key in a payload is masked");
  const stamp = JSON.parse(fs.readFileSync(path.join(repo, ".atlas/flows/order/stamp.json"), "utf8"));
  assert.deepEqual(Object.keys(stamp.refs).sort(), ["Orders.java#check", "Orders.java#place", "main.ts#sendAsk"]);
  assert.deepEqual(flowStatus(repo).map((f) => [f.id, f.stale.length]), [["order", 0]]);

  // a change inside a function the flow shows makes it stale; a change elsewhere in the file doesn't
  fs.appendFileSync(path.join(repo, "main.ts"), "// unrelated\n");
  assert.equal(flowStatus(repo)[0].stale.length, 0);
  fs.writeFileSync(path.join(repo, "Orders.java"), JAVA.replace('String s = "}";', 'String s = "changed";'));
  assert.deepEqual(flowStatus(repo)[0].stale, ["Orders.java#check"]);
  fs.rmSync(repo, { recursive: true, force: true });
});

test("a flow with broken names or refs is not built, and says why", () => {
  const bad = flow();
  bad.edges.push({ from: "ui", to: "ghost", label: "x" });
  bad.nodes[1].code.push("Orders.java#missing");
  bad.nodes[1].group = "nowhere";
  const repo = repoWith({ "Orders.java": JAVA, "main.ts": TS, ".atlas/flows/order.json": JSON.stringify(bad) });
  const r = spawnSync(process.execPath, [flowBuild, path.join(repo, ".atlas/flows/order.json")], { encoding: "utf8" });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /to "ghost" is not a node/);
  assert.match(r.stderr, /group "nowhere" is not declared/);
  assert.match(r.stderr, /Orders\.java#missing: no declaration of missing/);
  assert.ok(!fs.existsSync(path.join(repo, ".atlas/flows/order/index.html")));
  fs.rmSync(repo, { recursive: true, force: true });
});

test("the atlas page lists the flows on the boxes they pass through, and which are out of date", () => {
  const repo = repoWith({ "web/main.ts": TS, "srv/Orders.java": JAVA });
  const f = flow();
  f.nodes[0].code = ["web/main.ts#sendAsk"]; f.nodes[1].code = ["srv/Orders.java#place"];
  f.artifact = "https://claude.ai/artifact/x";
  fs.mkdirSync(path.join(repo, ".atlas/flows"), { recursive: true });
  fs.writeFileSync(path.join(repo, ".atlas/flows/order.json"), JSON.stringify(f));
  fs.writeFileSync(path.join(repo, ".atlas/model.json"), JSON.stringify({ name: "Shop", root: { id: "w", kind: "world", name: "Shop", children: [
    { id: "web", name: "Web", summary: "pages", paths: ["web/**"] }, { id: "srv", name: "Server", summary: "orders", paths: ["srv/**"] }] } }));
  assert.equal(spawnSync(process.execPath, [flowBuild, path.join(repo, ".atlas/flows/order.json")]).status, 0);
  fs.writeFileSync(path.join(repo, "srv/Orders.java"), JAVA.replace("return store.save(o);", "return store.saveAll(o);"));
  const out = path.join(repo, "a.html");
  const r = spawnSync(process.execPath, [atlasBuild, path.join(repo, ".atlas/model.json"), "--no-history", "--out", out], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /flow "order" is out of date: 1 function changed/);
  const data = JSON.parse(fs.readFileSync(out, "utf8").match(/const DATA=(.*?)<\/script>/s)[1]);
  assert.deepEqual(data.flows, [{ id: "order", title: "Placing an order", url: path.relative(repo, path.join(repo, ".atlas/flows/order/index.html")), built: data.flows[0].built, stale: 1 }], "the local page links to the local flow");
  const shared = path.join(repo, "s.html");
  assert.equal(spawnSync(process.execPath, [atlasBuild, path.join(repo, ".atlas/model.json"), "--no-history", "--share", "--out", shared]).status, 0);
  assert.equal(JSON.parse(fs.readFileSync(shared, "utf8").match(/const DATA=(.*?)<\/script>/s)[1]).flows[0].url, "https://claude.ai/artifact/x", "the published page links to the artifact");
  const byId = new Map(data.nodes.map((n) => [n.id, n]));
  assert.deepEqual(byId.get("web").flows, [0]);
  assert.deepEqual(byId.get("srv").flows, [0]);
  assert.equal(byId.get("w").flows, undefined, "the canvas itself carries no badge");
  fs.rmSync(repo, { recursive: true, force: true });
});

test("both pages' scripts parse once the data is in", async () => {
  const vm = await import("node:vm");
  const repo = repoWith({ "Orders.java": JAVA, "main.ts": TS, ".atlas/flows/order.json": JSON.stringify(flow()) });
  fs.writeFileSync(path.join(repo, ".atlas/model.json"), JSON.stringify({ name: "Shop", root: { id: "w", kind: "world", name: "Shop", children: [{ id: "app", name: "App", summary: "all", paths: ["**"] }] } }));
  assert.equal(spawnSync(process.execPath, [flowBuild, path.join(repo, ".atlas/flows/order.json")]).status, 0);
  assert.equal(spawnSync(process.execPath, [atlasBuild, path.join(repo, ".atlas/model.json"), "--no-history"]).status, 0);
  for (const page of [".atlas/flows/order/index.html", ".atlas/atlas.html"]) {
    const html = fs.readFileSync(path.join(repo, page), "utf8");
    for (const m of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) assert.doesNotThrow(() => new vm.Script(m[1]), `${page} script parses`);
  }
  fs.rmSync(repo, { recursive: true, force: true });
});

test("the extractor finds constants and values, to the end of the statement", () => {
  const repo = repoWith({
    "db/schema.ts": `import { pgTable } from "x";\n// loans: one row per loan\nexport const loans = pgTable("loans", {\n  id: integer("id"), // ; inside a comment\n  note: text("a;b"),\n});\nexport const other = 1;\n`,
    "lib/limits.ts": `export const MAX = 5;\nexport const DAYS =\n  21;\nconst f = (x) => x + 1;\n`,
    "Config.kt": `object Config {\n    val retries: Int = listOf(1, 2)\n        .size\n    fun go() {}\n}\n`,
  });
  const t = extract(repo, "db/schema.ts#loans");
  assert.equal(t.line, 3);
  assert.match(t.code, /^\/\/ loans: one row per loan\nexport const loans/);
  assert.match(t.code, /\}\);$/);
  assert.doesNotMatch(t.code, /other/);
  assert.equal(extract(repo, "lib/limits.ts#MAX").code, "export const MAX = 5;");
  assert.equal(extract(repo, "lib/limits.ts#DAYS").code, "export const DAYS =\n  21;");
  assert.equal(extract(repo, "lib/limits.ts#f").code, "const f = (x) => x + 1;");
  assert.equal(extract(repo, "Config.kt#retries").code, "val retries: Int = listOf(1, 2)\n    .size");
});

test("the example flow builds against the Shelf demo", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-flow-demo-"));
  try {
    spawnSync(process.execPath, [path.join(skills, "..", "demo", "make-shelf.mjs"), dir], { encoding: "utf8" });
    fs.mkdirSync(path.join(dir, ".atlas", "flows"), { recursive: true });
    const f = path.join(dir, ".atlas", "flows", "borrow.json");
    fs.copyFileSync(path.join(skills, "flow", "examples", "borrow.json"), f);
    const r = spawnSync(process.execPath, [flowBuild, f], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.doesNotMatch(r.stdout + r.stderr, /warn/i);
    assert.ok(fs.existsSync(path.join(dir, ".atlas", "flows", "borrow", "index.html")));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
