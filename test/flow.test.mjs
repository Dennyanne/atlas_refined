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

test("the extractor finds Swift declarations: protocols, actors, extensions, computed properties, requirements; not parameters", () => {
  const repo = repoWith({
    "Sources/Shop/Checkout.swift": [
      "import Foundation",
      "",
      "/// Takes an order to payment.",
      "@MainActor",
      "public final class Checkout {",
      "    public init(gateway: Gateway) { self.gateway = gateway }",
      "    var total: Int { items.count }",
      "    public func pay(",
      "        _ order: Order",
      "    ) async throws",
      "        -> Receipt",
      "    {",
      "        try await gateway.charge(order)",
      "    }",
      "}",
      "",
      "extension Checkout {",
      "    func summary() -> String { \"\\(total)\" }",
      "}",
      "",
      "public protocol Gateway: Sendable {",
      "    func charge(_ order: Order) async throws -> Receipt",
      "    var name: String { get }",
      "}",
      "",
      "actor Ledger {",
      "    func record() {}",
      "}",
      "",
      "fileprivate struct Helper {}",
      "nonisolated enum Mode { case live, test }",
    ].join("\n"),
    "Sources/Shop/Request.swift": [
      "final class Request {",
      "    public var monitor: (any Monitor)? {",
      "        nil",
      "    }",
      "",
      "    init(id: Int,",
      "         monitor: (any Monitor)?,",
      "         retrier: (any Retrier)?) {",
      "        progress = (0, 0)",
      "    }",
      "",
      "    public func monitor(_ monitor: any Monitor) -> Self {",
      "        self",
      "    }",
      "",
      "    var progress: (done: Int, total: Int) = (0, 1)",
      "}",
    ].join("\n"),
  });
  const f = (n) => extract(repo, "Sources/Shop/Checkout.swift#" + n);
  assert.match(f("Checkout").code, /^\/\/\/ Takes an order to payment\.\n@MainActor\npublic final class Checkout \{[\s\S]*\n\}$/);
  assert.equal(f("Checkout.pay").line, 8);
  assert.match(f("Checkout.pay").code, /try await gateway\.charge\(order\)\n\}$/, "a signature over several lines, the brace on its own line");
  assert.equal(f("Checkout.total").code, "var total: Int { items.count }");
  assert.equal(f("Checkout.summary").line, 18, "a method in an extension of the type");
  assert.equal(f("Gateway").line, 21);
  assert.equal(f("Gateway.charge").code, "func charge(_ order: Order) async throws -> Receipt", "a requirement has no body");
  assert.equal(f("Gateway.name").code, "var name: String { get }");
  assert.equal(f("Ledger.record").line, 27);
  assert.equal(f("Helper").line, 30);
  assert.equal(f("Mode").line, 31);
  const r = (n) => extract(repo, "Sources/Shop/Request.swift#" + n);
  assert.equal(r("Request.monitor:2").line, 12, "a parameter (`monitor: (any Monitor)?,`) declares nothing");
  assert.equal(r("Request.progress").line, 16, "nor does an assignment (`progress = (0, 0)`)");
});

test("the extractor reads Swift headers over several lines: closers, where clauses, optional returns, trailing comments", () => {
  const repo = repoWith({
    "Sources/Shop/Store.swift": [
      "@MainActor final class Store {", // 1
      "    func load() -> Result<",
      "        Int,",
      "        Error",
      "    > {",
      "        .success(1)",
      "    }",
      "    func pair() -> (",
      "        Int,",
      "        String",
      "    )? {",
      "        nil",
      "    }",
      "    func both<T, U>(_ t: T, _ u: U) -> (T, U)",
      "    where",
      "        T: Sendable,",
      "        U: Sendable",
      "    {",
      "        (t, u)",
      "    }",
      "}", // 21
      "",
      "public struct Pair<",
      "    A: Sendable,",
      "    B: Sendable",
      "> {",
      "    func first() -> A? { nil }",
      "}", // 28
      "",
      "protocol Cache {",
      "    func value(forKey key: String) -> Data?",
      "    func log() // Writes one line.",
      "    func sorted<T>(_ xs: [T]) -> [T] where",
      "        T: Comparable",
      "    func merge<T>(_ a: T, _ b: T) -> T",
      "        where T: Sendable",
      "    func fetch() async",
      "        throws -> Int",
      "}", // 39
      "",
      "struct Box<T> {}",
      "extension Box",
      "where",
      "    T: Equatable",
      "{",
      "    func same() {}",
      "}",
      "",
      "actor Ledger {",
      "    func record() {}",
      "}",
      "",
      "struct Counter {",
      "    @State private var count = 0",
      "    var body: some View { Text(\"\\(count)\") }",
      "    @discardableResult",
      "    func save() -> Bool { true }",
      "    /// Every count so far.",
      "    @Builder<Array<Set<Int>>> @available(*, deprecated, message: \"use (count)\") // for now",
      "    var history: [Int] { [] }",
      "}",
      "",
      "struct Maker {",
      "    func handler() -> (Int) ->",
      "        Void {",
      "        { _ in }",
      "    }",
      "    func block(_ x: Int) -> Int",
      "    // Allman, with a note",
      "    {",
      "        x + 1",
      "    }",
      "    func noted(_ x: Int) -> Int",
      "    /* a block note */",
      "    {",
      "        x",
      "    }",
      "    func pair<T, U>(_ t: T, _ u: U) -> Bool where T: Equatable,// why",
      "        U: Hashable {",
      "        true",
      "    }",
      "    @MainActor /* UI only */",
      "    func tap() {}",
      "    @available(*, deprecated, message: \"path is C:\\\\\")",
      "    func close() {}",
      "    @available(*, deprecated, message: \"use tap() :)\")",
      "    func poke() {}",
      "}",
    ].join("\n"),
  });
  const f = (n) => extract(repo, "Sources/Shop/Store.swift#" + n);
  assert.equal(f("Store").line, 1, "an attribute on the declaration's own line");
  assert.match(f("Store.load").code, /\.success\(1\)\n\}$/, "a > that closes the generic arguments on its own line");
  assert.match(f("Store.pair").code, /nil\n\}$/, "an optional tuple: the ) and ? on the next line");
  assert.match(f("Store.both").code, /\(t, u\)\n\}$/, "where on a line of its own");
  assert.match(f("Pair").code, /func first\(\) -> A\? \{ nil \}\n\}$/);
  assert.equal(f("Pair.first").line, 27);
  assert.equal(f("Cache.value").code, "func value(forKey key: String) -> Data?", "a requirement that returns an optional ends on its line");
  assert.equal(f("Cache.log").code, "func log() // Writes one line.");
  assert.equal(f("Cache.sorted").code, "func sorted<T>(_ xs: [T]) -> [T] where\n    T: Comparable");
  assert.equal(f("Cache.merge").code, "func merge<T>(_ a: T, _ b: T) -> T\n    where T: Sendable");
  assert.equal(f("Cache.fetch").code, "func fetch() async\n    throws -> Int");
  assert.equal(f("Box.same").line, 46, "an extension whose where clause runs over several lines");
  assert.equal(f("Ledger").line, 49, "an actor is a type");
  assert.match(f("Store.load").code, /^func load\(\)/, "the class line above, attributes and all, isn't the method's");
  assert.match(f("Counter.body").code, /^var body/, "nor is a property with a wrapper");
  assert.equal(f("Counter.save").code, "@discardableResult\nfunc save() -> Bool { true }", "a line of attributes is");
  assert.match(f("Counter.history").code, /^\/\/\/ Every count so far\.\n@Builder<Array<Set<Int>>> @available/, "with nested generic arguments, a ( in a string and a comment");
  assert.match(f("Maker.handler").code, /\{ _ in \}\n\}$/, "a -> that ends the line");
  assert.match(f("Maker.block").code, /x \+ 1\n\}$/, "a comment line between the header and its {");
  assert.match(f("Maker.noted").code, /^func noted[\s\S]*\n\}$/, "a block comment there too");
  assert.match(f("Maker.pair").code, /true\n\}$/, "a comment after the , of a where clause");
  assert.equal(f("Maker.tap").code, "@MainActor /* UI only */\nfunc tap() {}");
  assert.equal(f("Maker.close").code, '@available(*, deprecated, message: "path is C:\\\\")\nfunc close() {}', "a string that ends in an escaped \\");
  assert.equal(f("Maker.poke").code, '@available(*, deprecated, message: "use tap() :)")\nfunc poke() {}', "a ) in a string");
});

test("Type.name looks in every block of the type (Swift extensions, extension Outer.Inner, Rust impl blocks), not in comments or strings", () => {
  const repo = repoWith({
    "Errors.swift": [
      "enum Failure: Error {",
      "    case network(Reason)",
      "    enum Reason { case offline }",
      "}",
      "",
      "extension Failure.Reason {",
      "    var message: String { \"offline\" }", // 7
      "}",
      "",
      "extension Failure {",
      "    var message: String { \"failure\" }", // 11
      "}",
      "",
      "struct Store {",
      "    func run() {}", // 15
      "}",
      "",
      "/// Like struct Store, but read-only.",
      "struct Snapshot {",
      "    func run() {}",
      "}",
    ].join("\n"),
    "Headers.swift": "extension Headers {\n    var count: Int { 0 }\n}\n\npublic struct Headers { // the extension above adds count\n    var items: [String] = []\n}\n",
    "Nested.swift": [
      "enum Storage {",
      "    enum Error {}",
      "}",
      "enum API {",
      "    enum Error {}",
      "}",
      "extension API.Error {",
      "    var message: String { \"api\" }", // 8
      "}",
      "extension Storage.Error {",
      "    var message: String { \"storage\" }", // 11
      "}",
      "struct WebView {",
      "    final class Coordinator {",
      "        func reload() {}", // 15
      "    }",
      "}",
      "struct MapView {",
      "    final class Coordinator {}",
      "}",
    ].join("\n"),
    "Hidden.swift": "final class Cart {\n    func add(_ n: Int) {}\n}\n\n/*\n class Cart {\n     func clear() {}\n }\n */\nlet template = \"extension Cart {\"\nstruct Copy {\n    func add(_ n: Int) {}\n}\n",
    "widget.ts": "export class Widget {\n  render() {}\n}\n\nconst sample = `\nclass Widget {\n  destroy() {}\n}\n`;\n",
    "Account.swift": "struct Account {\n    var name: String\n}\nextension Account: Identifiable { var id: String { name } }\nextension Account { func greet() -> String { \"Hi \\(name)\" } }\n",
    "Sample.cs": "class Sample {\n    string json = @\"{\n  \"\"Name\"\": \"\"\"\"\n}\";\n}\n\npublic class Resolver {\n    public void Create() {}\n}\n",
    "Cart.kt": "// class Cart used to live here\nclass Basket {\n    fun add() {}\n}\n\nclass Cart {\n    fun add() {}\n}\n",
    "name.rs": "pub struct Name(String);\n\nimpl Name {\n    pub fn from(s: &str) -> Self { Name(s.into()) }\n}\n\nimpl From<&str> for Name {\n    fn from(s: &str) -> Self { Name(s.into()) }\n}\n",
    "Later.swift": "extension Plan {}\n/*\nstruct Plan {}\n*/\nstruct Plan {}\n",
    "Shout.swift": "extension String {\n    func shout() -> String { uppercased() }\n}\n",
    "value.rs": "pub struct Value { n: i64 }\n\nimpl Value {\n    pub fn new() -> Self { Value { n: 0 } }\n}\n\nimpl Display for Value {\n    fn fmt(&self, f: &mut Formatter) -> fmt::Result { Ok(()) }\n}\n\nimpl Value {\n    pub fn is_null(&self) -> bool { self.n == 0 }\n}\n",
    "Shop.java": "class Cart {\n    void add(int n) {}\n}\nclass Wishlist {\n    // works like class Cart\n    void add(int n) {}\n}\n",
  });
  assert.equal(extract(repo, "Errors.swift#Failure.message").line, 11);
  assert.equal(extract(repo, "Errors.swift#Reason.message").line, 7);
  assert.equal(extract(repo, "Errors.swift#Failure.Reason.message").line, 7);
  assert.match(extract(repo, "Errors.swift#Failure.message:2").error, /only 1 declaration/, "Reason's extension isn't Failure's");
  assert.equal(extract(repo, "Errors.swift#Store.run").line, 15);
  assert.match(extract(repo, "Errors.swift#Store.run:2").error, /only 1 declaration/, "a doc comment that names the type is not a block");
  assert.equal(extract(repo, "Headers.swift#Headers").line, 5, "the type's declaration, not an extension that comes first");
  assert.equal(extract(repo, "Headers.swift#Headers.count").line, 2);
  assert.equal(extract(repo, "Later.swift#Plan").line, 5, "past its extension, and past one in a comment");
  assert.equal(extract(repo, "Shout.swift#String").line, 1, "a file with only an extension");
  assert.equal(extract(repo, "value.rs#Value.is_null").line, 12, "a second impl block");
  assert.equal(extract(repo, "value.rs#Value.fmt").line, 8, "a trait impl for the type");
  assert.match(extract(repo, "Shop.java#Cart.add:2").error, /only 1 declaration/, "a comment that names the class is not a block");
  assert.equal(extract(repo, "Nested.swift#Storage.Error.message").line, 11, "Outer.Inner: that Outer's Inner, not another's");
  assert.equal(extract(repo, "Nested.swift#API.Error.message").line, 8);
  assert.equal(extract(repo, "Nested.swift#WebView.Coordinator.reload").line, 15);
  assert.match(extract(repo, "Nested.swift#MapView.Coordinator.reload").error, /no declaration/);
  assert.match(extract(repo, "Hidden.swift#Cart.clear").error, /no declaration/, "a type in a block comment is not a block");
  assert.match(extract(repo, "Hidden.swift#Cart.add:2").error, /only 1 declaration/, "nor is one in a string");
  assert.match(extract(repo, "widget.ts#Widget.destroy").error, /no declaration/, "nor one in a template literal");
  assert.equal(extract(repo, "Cart.kt#Cart.add").line, 7, "a comment that names the class before it");
  assert.equal(extract(repo, "Sample.cs#Resolver.Create").line, 8, "a type only a misread string hides is still found");
  assert.equal(extract(repo, "Account.swift#Account.id").line, 4, "a block on one line");
  assert.equal(extract(repo, "Account.swift#Account.greet").line, 5);
  assert.equal(extract(repo, "name.rs#Name.from:2").line, 8, "impl From<&str> for Name");
});

test("Kotlin open classes are declarations, and a trailing comment declares nothing and opens no body", () => {
  const store = "struct Store {\n    var cache: [String: Int] // filled by load() {\n    func load() {}\n}\n\nprotocol Cache {\n    func log() // Writes one line.\n    func flush()\n}\n";
  const repo = repoWith({
    "Base.kt": "open class Base<T> {\n    fun hello() {}\n}\n\nclass Child : Base<Int>()\n",
    "app.ts": "function setup() {\n  let handler: Handler // {\n  handler = make();\n  return handler;\n}\n",
    "Store.swift": store,
    "Windows.swift": store.replace(/\n/g, "\r\n"),
    "Long.swift": "struct Store {\r\n    let note = 1" + " //".repeat(40000) + "\r\n    func load() {}\r\n}\r\n",
  });
  for (const f of ["Store.swift", "Windows.swift"]) {
    assert.equal(extract(repo, f + "#Store.load").code, "func load() {}", f + ": not the comment that names load()");
    assert.equal(extract(repo, f + "#Cache.log").code, "func log() // Writes one line.", f);
  }
  const t = Date.now();
  assert.equal(extract(repo, "Long.swift#Store.load").line, 3);
  assert.ok(Date.now() - t < 2000, `a long line of comments took ${Date.now() - t} ms`);
  assert.equal(extract(repo, "Base.kt#Base").line, 1, "the class, not the supertype call");
  assert.ok(extract(repo, "app.ts#handler").error, "TS: a variable with no value is not a function");
  assert.ok(!(extract(repo, "Store.swift#Store.cache").code || "").includes("func load"), "Swift: a stored property, not a computed one");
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

test("a Rust path call that ends a body (Type::new() in impl Default) is no declaration of new", () => {
  const repo = repoWith({
    "builder.rs": "pub struct Builder { n: u8 }\n\nimpl Default for Builder {\n    fn default() -> Builder {\n        Builder::new()\n    }\n}\n\nimpl Builder {\n    pub fn new() -> Builder {\n        Builder { n: 0 }\n    }\n}\n\nfn make() -> Builder {\n    Builder::new()\n}\n",
  });
  assert.equal(extract(repo, "builder.rs#Builder.new").line, 10, "the fn in the second impl block, not the call in the first");
  assert.equal(extract(repo, "builder.rs#new").line, 10, "the fn, not the Builder::new() call before it");
  fs.rmSync(repo, { recursive: true, force: true });
});
