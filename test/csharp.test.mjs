// C#: an index of the types each file declares, by namespace. A file reaches them by bare name inside its own namespace
// (and the ones above it), through `using` lines, aliases, `using static`, global usings (in code, the .csproj and
// Directory.Build.props), and qualified names. Only code names things: comments, strings and docs don't.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const build = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "skills", "atlas", "build.mjs");

function atlas(tree, extra = {}) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-cs-"));
  for (const [f, text] of Object.entries(tree)) {
    fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true });
    fs.writeFileSync(path.join(repo, f), text);
  }
  const model = { name: "cs", root: { id: "world", kind: "world", name: "World", children: [...(extra.before || []), { id: "all", name: "All", paths: ["**"] }, ...(extra.children || [])] } };
  fs.mkdirSync(path.join(repo, ".atlas"));
  fs.writeFileSync(path.join(repo, ".atlas", "model.json"), JSON.stringify(model));
  const r = spawnSync(process.execPath, [build, path.join(repo, ".atlas", "model.json"), "--no-history", "--out", path.join(repo, "out.html")], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const data = JSON.parse(fs.readFileSync(path.join(repo, "out.html"), "utf8").match(/const DATA=(.*?)<\/script>/s)[1].trim().replace(/;$/, ""));
  fs.rmSync(repo, { recursive: true, force: true });
  const edges = new Set(data.edges.map((e) => `${e.s.replace(/^f:/, "")} -> ${e.t.replace(/^f:/, "")}`));
  const summary = Object.fromEntries(data.nodes.filter((n) => n.kind === "file").map((n) => [n.path, n.summary]));
  return { data, edges, summary, log: r.stdout };
}
const has = (edges, edge) => assert.ok(edges.has(edge), `missing ${edge} in: ${[...edges].join(", ")}`);
const lacks = (edges, edge) => assert.ok(!edges.has(edge), `unexpected ${edge}`);
const cs = (...lines) => [...lines, ""].join("\n");
const outside = (id, ...packages) => ({ id, kind: "external", name: id, detect: { packages } });
const outsideOf = (...children) => ({ children: [{ id: "outside", kind: "outside", name: "Outside", children }] });

test("same namespace, a namespace above, using lines and qualified names link to the declaring file", () => {
  const { edges } = atlas({
    "src/Shop/Orders/OrderService.cs": cs(
      "using Shop.Billing;",
      "using Pay = Shop.Payments.Gateway;",
      "using static Shop.Util.Guards;",
      "",
      "namespace Shop.Orders;",
      "",
      "public sealed class OrderService(OrderRepo repo) : IOrderService",
      "{",
      "    private readonly Money _total = Money.Zero;",
      "    public Invoice Bill() => new Invoice(Pay.Charge(_total));",
      "    public Shop.Shipping.Label Ship() => new();",
      "    public Common.Clock Clock { get; } = new();",
      "}",
    ),
    "src/Shop/Orders/OrderRepo.cs": cs("namespace Shop.Orders;", "public class OrderRepo { }"),
    "src/Shop/Orders/IOrderService.cs": cs("namespace Shop.Orders;", "public interface IOrderService { }"),
    "src/Shop/Money.cs": cs("namespace Shop;", "public record Money(decimal Amount) { public static Money Zero => new(0); }"),
    "src/Shop/Billing/Invoice.cs": cs("namespace Shop.Billing;", "public class Invoice(object o);"),
    "src/Shop/Payments/Gateway.cs": cs("namespace Shop.Payments;", "public static class Gateway { public static object Charge(object m) => m; }"),
    "src/Shop/Util/Guards.cs": cs("namespace Shop.Util;", "public static class Guards { }"),
    "src/Shop/Shipping/Label.cs": cs("namespace Shop.Shipping;", "public class Label { }"),
    "src/Shop/Common/Clock.cs": cs("namespace Shop.Common;", "public class Clock { }"),
    "src/Shop/Billing/Unused.cs": cs("namespace Shop.Billing;", "public class Unused { }"),
  });
  for (const t of ["Orders/OrderRepo", "Orders/IOrderService", "Money", "Billing/Invoice", "Payments/Gateway", "Util/Guards", "Shipping/Label", "Common/Clock"])
    has(edges, `src/Shop/Orders/OrderService.cs -> src/Shop/${t}.cs`);
  lacks(edges, "src/Shop/Orders/OrderService.cs -> src/Shop/Billing/Unused.cs"); // a using imports a namespace, not every file in it
});

test("names in comments, docs and every kind of string make no arrow; code inside interpolation does", () => {
  const { edges } = atlas({
    "src/App/Report.cs": cs(
      "namespace App;",
      "/// <summary>Uses <see cref=\"InDoc\"/>.</summary>",
      "public class Report",
      "{",
      "    // InLineComment",
      "    /* InBlock */",
      "    string a = \"InString \\\" InEscaped\";",
      "    string b = @\"InVerbatim \"\" InVerbatimQuote\";",
      "    string c = \"\"\"",
      "        InRaw \"quoted\" \"\" still raw",
      "        \"\"\";",
      "    string d = $\"{Hole.Name} InInterp {{InBraces}}\";",
      "    string e = $$\"\"\"{InRawInterp} {{RawHole.Name}}\"\"\";",
      "    char q = '\"', s = '\\'';",
      "    string f = $@\"{VerbatimHole.Name} InVerbatimInterp\";",
      "}",
    ),
    ...Object.fromEntries(["InDoc", "InLineComment", "InBlock", "InString", "InEscaped", "InVerbatim", "InVerbatimQuote", "InRaw", "InInterp", "InBraces", "InRawInterp", "InVerbatimInterp", "Hole", "RawHole", "VerbatimHole"]
      .map((n) => [`src/App/${n}.cs`, cs("namespace App;", `public class ${n} { public static string Name = ""; }`)])),
  });
  for (const n of ["Hole", "RawHole", "VerbatimHole"]) has(edges, `src/App/Report.cs -> src/App/${n}.cs`);
  for (const n of ["InDoc", "InLineComment", "InBlock", "InString", "InEscaped", "InVerbatim", "InVerbatimQuote", "InRaw", "InInterp", "InBraces", "InRawInterp", "InVerbatimInterp"])
    lacks(edges, `src/App/Report.cs -> src/App/${n}.cs`);
});

test("code that ends inside a string, a char or a comment does not crash the build", () => {
  for (const tail of ['"open', '@"open', '$"{x', '"""', '$$"""{{', "'", "'\\", "/* open", "$", "@", "#if"]) {
    const { edges } = atlas({ "src/A.cs": cs("namespace App;", "class A { B b; }") + tail, "src/B.cs": cs("namespace App;", "class B { }") });
    has(edges, "src/A.cs -> src/B.cs");
  }
});

test("a type declared only in a comment or string is not indexed", () => {
  const { edges } = atlas({
    "src/A_Docs.cs": cs("namespace App;", "// class Repo { }", "class Docs { string s = \"class Repo { }\"; }"),
    "src/Z/Repo.cs": cs("namespace App;", "public class Repo { }"),
    "src/User.cs": cs("namespace App;", "class User { Repo r; }"),
  });
  has(edges, "src/User.cs -> src/Z/Repo.cs");
  lacks(edges, "src/User.cs -> src/A_Docs.cs");
});

test("block namespaces nest, nested types are reached by their outer type, and partial types link every part", () => {
  const { edges } = atlas({
    "src/Legacy.cs": cs("namespace Outer", "{", "    namespace Inner", "    {", "        public class Box { public class Lid { } }", "    }", "}"),
    "src/Widget.cs": cs("namespace App;", "public partial class Widget { }"),
    "src/Widget.Render.cs": cs("namespace App;", "public partial class Widget { void Render() { } }"),
    "src/Use.cs": cs("using Outer.Inner;", "namespace App;", "class Use { Box.Lid lid; Widget w; }"),
    "src/Qualified.cs": cs("namespace Other;", "class Qualified { Outer.Inner.Box b; }"),
  });
  has(edges, "src/Use.cs -> src/Legacy.cs");
  has(edges, "src/Qualified.cs -> src/Legacy.cs");
  has(edges, "src/Use.cs -> src/Widget.cs");
  has(edges, "src/Use.cs -> src/Widget.Render.cs");
});

test("generic arity tells Result from Result<T>", () => {
  const { edges } = atlas({
    "src/Result.cs": cs("namespace App;", "public class Result { }"),
    "src/ResultOfT.cs": cs("namespace App;", "public class Result<T> : Result { }"),
    "src/Pair.cs": cs("namespace App;", "public record Pair<TA, TB>(TA A, TB B);"),
    "src/UsesGeneric.cs": cs("namespace App;", "class UsesGeneric { Result<int> r; Pair<int, Dictionary<string, int>> p; }"),
    "src/UsesPlain.cs": cs("namespace App;", "class UsesPlain { Result r; }"),
  });
  has(edges, "src/UsesGeneric.cs -> src/ResultOfT.cs");
  lacks(edges, "src/UsesGeneric.cs -> src/Result.cs");
  has(edges, "src/UsesGeneric.cs -> src/Pair.cs");
  has(edges, "src/UsesPlain.cs -> src/Result.cs");
  lacks(edges, "src/UsesPlain.cs -> src/ResultOfT.cs");
  has(edges, "src/ResultOfT.cs -> src/Result.cs");
});

test("global usings apply to their own project: in code, in the .csproj, and in Directory.Build.props", () => {
  const { edges } = atlas({
    "Directory.Build.props": '<Project><ItemGroup><Using Include="Lib.Props" /></ItemGroup></Project>',
    "src/Api/Api.csproj": '<Project Sdk="Microsoft.NET.Sdk"><ItemGroup><Using Include="Lib.Proj" /><Using Include="Lib.Static.Helpers" Static="true" /></ItemGroup></Project>',
    "src/Api/GlobalUsings.cs": cs("global using Lib.Code;"),
    "src/Api/Handler.cs": cs("namespace Api;", "class Handler { FromCode a; FromProj b; FromProps c; Nested d; }"),
    "src/Worker/Worker.csproj": '<Project Sdk="Microsoft.NET.Sdk"></Project>',
    "src/Worker/Job.cs": cs("namespace Worker;", "class Job { FromCode a; FromProps c; }"),
    "src/Lib/FromCode.cs": cs("namespace Lib.Code;", "public class FromCode { }"),
    "src/Lib/FromProj.cs": cs("namespace Lib.Proj;", "public class FromProj { }"),
    "src/Lib/FromProps.cs": cs("namespace Lib.Props;", "public class FromProps { }"),
    "src/Lib/Helpers.cs": cs("namespace Lib.Static;", "public static class Helpers { public class Nested { } }"),
  });
  has(edges, "src/Api/Handler.cs -> src/Lib/FromCode.cs");
  has(edges, "src/Api/Handler.cs -> src/Lib/FromProj.cs");
  has(edges, "src/Api/Handler.cs -> src/Lib/FromProps.cs");
  has(edges, "src/Api/Handler.cs -> src/Lib/Helpers.cs");
  has(edges, "src/Worker/Job.cs -> src/Lib/FromProps.cs"); // props apply to every project below them
  lacks(edges, "src/Worker/Job.cs -> src/Lib/FromCode.cs"); // another project's global using doesn't
});

test("C# is case-sensitive, and members, calls, named arguments and declared names are not types", () => {
  const { edges } = atlas({
    "src/Tool.cs": cs("namespace App;", "public class Tool { public static Tool Create() => new(); }"),
    "src/Status.cs": cs("namespace App;", "public enum Status { On, Off }"),
    "src/NotTypes.cs": cs(
      "namespace App;",
      "class NotTypes",
      "{",
      "    object tool;",
      "    public int Status { get; set; }",
      "    public string Tool() => tool.Tool + Tool() + Run(Tool: 1);",
      "    object Make() => new Thing { Tool = 2 };",
      "    int Run(int Tool) => 0;",
      "}",
      "enum Kinds { Tool, Other }",
      "class Thing { public int Tool; }",
    ),
    "src/Types.cs": cs(
      "namespace App;",
      "class Types : IComparable<Tool>",
      "{",
      "    Tool a = new Tool();",
      "    object b = Tool.Create();",
      "    List<Tool> c;",
      "    Type d = typeof(Tool);",
      "    Status e = Status.On;",
      "    object f(object x) => (Tool)x;",
      "    bool g(object x) => x is Tool;",
      "}",
    ),
  });
  lacks(edges, "src/NotTypes.cs -> src/Tool.cs");
  lacks(edges, "src/NotTypes.cs -> src/Status.cs");
  has(edges, "src/Types.cs -> src/Tool.cs");
  has(edges, "src/Types.cs -> src/Status.cs");
});

test("attributes find their class with or without the Attribute suffix", () => {
  const { edges } = atlas({
    "src/AuditAttribute.cs": cs("namespace App;", "public class AuditAttribute : Attribute { public int Level { get; set; } }"),
    "src/Validate.cs": cs("namespace App;", "public class Validate : Attribute { }"),
    "src/Controller.cs": cs("namespace App;", "[Audit(Level = 1)]", "public class Controller", "{", "    [Validate, Audit]", "    public void Post([Audit] int x) { }", "}"),
    "src/Plain.cs": cs("namespace App;", "class Plain { int[] xs = [1, 2]; int y => xs[0]; }"),
  });
  has(edges, "src/Controller.cs -> src/AuditAttribute.cs");
  has(edges, "src/Controller.cs -> src/Validate.cs");
  assert.equal([...edges].filter((e) => e.startsWith("src/Plain.cs")).length, 0);
});

test("an extension method links the file that calls it through a namespace it imports", () => {
  const { edges } = atlas({
    "src/Setup/ServiceSetup.cs": cs("namespace App.Setup;", "public static class ServiceSetup", "{", "    public static IServiceCollection AddShop(this IServiceCollection s) => s;", "    public static T Tap<T>(this T x) => x;", "}"),
    "src/Program.cs": cs("using App.Setup;", "namespace App;", "class Program { void Main(IServiceCollection services) { services.AddShop().Tap(); } }"),
    "src/Elsewhere.cs": cs("namespace Other;", "class Elsewhere { void M(object services) { services.AddShop(); } }"),
  });
  has(edges, "src/Program.cs -> src/Setup/ServiceSetup.cs");
  lacks(edges, "src/Elsewhere.cs -> src/Setup/ServiceSetup.cs"); // no using App.Setup: someone else's AddShop
});

test("a call with the wrong number of arguments or type arguments is not the extension method", () => {
  const { edges } = atlas({
    "src/Entities/EntityExtensions.cs": cs("namespace App.Entities;", "public static class EntityExtensions", "{",
      "    public static Entity Remove<TC>(this Entity e) => e;",
      "    public static Entity Tag(this Entity e, string name, int weight = 1, params string[] more) => e;", "}"),
    "src/Entities/Entity.cs": cs("namespace App.Entities;", "public class Entity { }"),
    "src/Locks.cs": cs("using App.Entities;", "namespace App;", "class Locks { void M(HashSet<string> s) { s.Remove(\"k\"); s.Remove<int, int>(); } }"),
    "src/Tags.cs": cs("using App.Entities;", "namespace App;", "class Tags { void M(object e) { e.Tag(\"a\", 2, \"b\", \"c\"); } }"),
    "src/Prune.cs": cs("using App.Entities;", "namespace App;", "class Prune { void M(object e) { e.Remove<string>(); } }"),
    "src/Bare.cs": cs("using App.Entities;", "namespace App;", "class Bare { void M(object e) { e.Tag(); } }"),
  });
  lacks(edges, "src/Locks.cs -> src/Entities/EntityExtensions.cs");
  has(edges, "src/Tags.cs -> src/Entities/EntityExtensions.cs");
  has(edges, "src/Prune.cs -> src/Entities/EntityExtensions.cs");
  lacks(edges, "src/Bare.cs -> src/Entities/EntityExtensions.cs"); // Tag needs a name
});

test("outside namespaces are named as the code writes them, even beside a local namespace with the same root", () => {
  const { edges } = atlas({
    "src/Store.cs": cs("using Amazon.S3;", "using StackExchange.Redis;", "using System.Linq;", "using Shop.Local;", "namespace Shop;", "class Store { }"),
    "src/Mock.cs": cs("namespace Amazon.Mock;", "class FakeS3 { }"),
    "src/Local.cs": cs("namespace Shop.Local;", "class Thing { }"),
  }, outsideOf(outside("aws", "Amazon.*"), outside("redis", "StackExchange.Redis*"), outside("ours", "Shop.*")));
  has(edges, "src/Store.cs -> aws");
  has(edges, "src/Store.cs -> redis");
  lacks(edges, "src/Store.cs -> ours");
  lacks(edges, "src/Mock.cs -> aws");
});

test("the summary is the type's <summary>, past usings, attributes, directives and a licence header", () => {
  const { summary } = atlas({
    "src/Sender.cs": cs(
      "// Copyright (c) 2026 Acme. All rights reserved.",
      "#nullable enable",
      "using System;",
      "",
      "namespace App;",
      "",
      "/// <summary>",
      "/// Sends a <see cref=\"Message\"/> to the <c>outbox</c> queue.",
      "/// </summary>",
      "/// <remarks>Retries three times.</remarks>",
      "[Obsolete(\"use Sender2\")]",
      "[Serializable]",
      "public class Sender { }",
    ),
    "src/Message.cs": cs("namespace App;", "// A message on its way out.", "public class Message { }"),
  });
  assert.equal(summary["src/Sender.cs"], "Sends a Message to the outbox queue.");
  assert.equal(summary["src/Message.cs"], "A message on its way out.");
});

test("SQL in C# strings links to the table, and only strings count", () => {
  const { edges } = atlas({
    "db/001_init.sql": "CREATE TABLE entities (id uuid PRIMARY KEY, state jsonb);\nCREATE TABLE entity_edges (parent uuid REFERENCES entities(id), child uuid);\n",
    "src/EntityStore.cs": cs("namespace App;", "class EntityStore", "{", "    const string Q = \"\"\"", "        SELECT state FROM entities WHERE id = @id", "        \"\"\";", "}"),
    "src/Commented.cs": cs("namespace App;", "// SELECT * FROM entity_edges", "class Commented { }"),
  }, { before: [{ id: "db", kind: "datastore", tables: true, name: "Database", paths: ["db/**"] }] });
  has(edges, "src/EntityStore.cs -> t:entities");
  lacks(edges, "src/Commented.cs -> t:entity_edges");
});

// From review: each of these failed before its fix.
const db = { before: [{ id: "db", kind: "datastore", tables: true, name: "Database", paths: ["db/**"] }] };

test("a long generated file stays fast: the attribute check is not quadratic", () => {
  const t = Date.now();
  atlas({ "src/Gen.cs": cs("namespace App;", "class Gen { object xs = new List<int> {" + Array.from({ length: 80000 }, (_, i) => "x" + i).join(", ") + "}; }") });
  assert.ok(Date.now() - t < 5000, `took ${Date.now() - t} ms`);
});

test("a member named like a type is not the type (Color Color)", () => {
  for (const body of ["void Run() { Log(); Status = 1; }", "int Get() { return Status; }", "bool Get() => Status > 0;", "bool P(Job j) => j is { Status: 1 };", "bool Q() => Status == 0 && Status != 1;"]) {
    const { edges } = atlas({ "src/Status.cs": cs("namespace App;", "public enum Status { On }"), "src/Job.cs": cs("namespace App;", "class Job {", "  public int Status { get; set; }", "  void Log() {}", "  " + body, "}") });
    lacks(edges, "src/Job.cs -> src/Status.cs");
  }
  const { edges } = atlas({ "src/Status.cs": cs("namespace App;", "public enum Status { On }"), "src/Use.cs": cs("namespace App;", "class Use { bool M(object x) => x is Status; object N(object x) => x as Status; }") });
  has(edges, "src/Use.cs -> src/Status.cs");
});

test("#if / #else branches with their own braces keep the types after them in the namespace", () => {
  const { edges } = atlas({
    "src/A.cs": cs("namespace App;", "#if NET8_0", "public class A : B {", "#else", "public class A : C {", "#endif", "}", "public class Other { }"),
    "src/B.cs": cs("namespace App;", "class B { }"), "src/C.cs": cs("namespace App;", "class C { }"), "src/User.cs": cs("namespace App;", "class User { Other o; }"),
  });
  has(edges, "src/User.cs -> src/A.cs");
  has(edges, "src/A.cs -> src/B.cs"); // the first branch is read
});

test("extension method arguments are counted past generic commas", () => {
  let { edges } = atlas({ "src/Setup.cs": cs("namespace App.Setup;", "public static class Setup {", "  public static IServiceCollection AddShop(this IServiceCollection s, Action<Options, IServiceProvider> configure) => s;", "}"),
    "src/Program.cs": cs("using App.Setup;", "namespace App;", "class Program { void M(IServiceCollection s) { s.AddShop((o, sp) => { }); } }") });
  has(edges, "src/Program.cs -> src/Setup.cs");
  ({ edges } = atlas({ "src/Setup.cs": cs("namespace App.Setup;", "public static class Setup { public static object Put(this Dictionary<string, int> s, object v) => s; }"),
    "src/Program.cs": cs("using App.Setup;", "namespace App;", "class Program { void M(object s) { s.Put(new Dictionary<string, int>()); } }") }));
  has(edges, "src/Program.cs -> src/Setup.cs");
});

test("`this as X` and `this is X` in a call are not extension method declarations", () => {
  const { edges } = atlas({ "src/W.cs": cs("namespace App;", "class W { void M() { Notify(this as object); Check(this is W); } void Notify(object o) {} void Check(bool b) {} }"),
    "src/P.cs": cs("namespace App;", "class P { void M(dynamic x) { x.Notify(); x.Check(); } }") });
  lacks(edges, "src/P.cs -> src/W.cs");
});

test("file-local types don't link the files that each declare one", () => {
  const { edges } = atlas({ "src/A.cs": cs("namespace App;", "file class Helper { }", "class A { Helper h; }"), "src/B.cs": cs("namespace App;", "file sealed class Helper { }", "class B { Helper h; }") });
  lacks(edges, "src/A.cs -> src/B.cs");
  lacks(edges, "src/B.cs -> src/A.cs");
});

test("a name with no type of its arity links nothing: a local Result<T> doesn't capture an outside Result", () => {
  const { edges } = atlas({ "src/ResultT.cs": cs("namespace App;", "public class Result<T> { }"), "src/U.cs": cs("using FluentResults;", "namespace App;", "class U { Result Do() => Result.Ok(); }") });
  lacks(edges, "src/U.cs -> src/ResultT.cs");
});

test("a generic alias keeps its arity", () => {
  const { edges } = atlas({ "src/Result.cs": cs("namespace App;", "public class Result { }"), "src/ResultT.cs": cs("namespace App;", "public class Result<T> { }"), "src/U.cs": cs("using R = App.Result<int>;", "namespace Other;", "class U { R r; }") });
  has(edges, "src/U.cs -> src/ResultT.cs");
  lacks(edges, "src/U.cs -> src/Result.cs");
});

test("a using inside a namespace block resolves relative to that namespace", () => {
  const { edges } = atlas({ "src/Invoice.cs": cs("namespace Shop.Billing;", "public class Invoice { }"), "src/Order.cs": cs("namespace Shop", "{", "    using Billing;", "    public class Order { Invoice i; }", "}") }, outsideOf(outside("bill", "Billing*")));
  has(edges, "src/Order.cs -> src/Invoice.cs");
  lacks(edges, "src/Order.cs -> bill");
});

test("a namespace the repo only borrows is still outside: under an outside root, or outside every project", () => {
  let { edges } = atlas({ "src/Store.cs": cs("using Amazon;", "namespace Shop;", "class Store { }"), "src/Mock.cs": cs("namespace Amazon.Mock;", "class FakeS3 { }") }, outsideOf(outside("aws", "Amazon*")));
  has(edges, "src/Store.cs -> aws");
  ({ edges } = atlas({
    "src/Shop/Shop.csproj": '<Project Sdk="Microsoft.NET.Sdk"></Project>',
    "src/Shop/Store.cs": cs("using Microsoft.Extensions.DependencyInjection;", "namespace Shop;", "class Store { void M(IServiceCollection s) { s.AddShop(); } }"),
    "src/Shop/Ext.cs": cs("namespace Microsoft.Extensions.DependencyInjection;", "public static class ShopExt { public static IServiceCollection AddShop(this IServiceCollection s) => s; }"),
  }, outsideOf(outside("ms", "Microsoft.*"))));
  has(edges, "src/Shop/Store.cs -> ms");
  has(edges, "src/Shop/Store.cs -> src/Shop/Ext.cs");
});

test("a fully qualified outside type with no using line is outside", () => {
  const { edges } = atlas({ "src/Pay.cs": cs("namespace Shop;", "class Pay { void M() { var s = new Stripe.ChargeService(); Console.WriteLine(s); } }") }, outsideOf(outside("stripe", "Stripe*"), outside("console", "Console*")));
  has(edges, "src/Pay.cs -> stripe");
  lacks(edges, "src/Pay.cs -> console");
});

test("SQL Server [bracketed] table names, and SQL in an interpolation hole", () => {
  const { edges } = atlas({ "db/001.sql": "CREATE TABLE users (id int);\nCREATE TABLE audit (id int);\n",
    "src/Br.cs": cs("namespace App;", "class Br { const string Q = \"SELECT * FROM [dbo].[users]\"; string A(bool b) => $\"{(b ? \"SELECT * FROM audit\" : \"\")}\"; }") }, db);
  has(edges, "src/Br.cs -> t:users");
  has(edges, "src/Br.cs -> t:audit");
});

test("enum member attributes and initializers still name types; the members themselves don't", () => {
  const { edges } = atlas({ "src/Strings.cs": cs("namespace App;", "public static class Strings { public const string Red = \"r\"; }"), "src/LabelAttribute.cs": cs("namespace App;", "public class LabelAttribute : System.Attribute { public LabelAttribute(string s) {} }"),
    "src/Color.cs": cs("namespace App;", "public enum Color", "{", "    [Label(Strings.Red)]", "    Red,", "    Limits,", "}"), "src/Limits.cs": cs("namespace App;", "public static class Limits { public const int Max = 5; }"), "src/Size.cs": cs("namespace App;", "public enum Size { Big = Limits.Max }") });
  has(edges, "src/Color.cs -> src/LabelAttribute.cs");
  has(edges, "src/Color.cs -> src/Strings.cs");
  lacks(edges, "src/Color.cs -> src/Limits.cs"); // a member named Limits
  has(edges, "src/Size.cs -> src/Limits.cs");
});

test("a nested type used bare from another part of a partial class", () => {
  const { edges } = atlas({ "src/Outer.cs": cs("namespace App;", "public partial class Outer { public class Inner { } }"), "src/Outer.More.cs": cs("namespace App;", "public partial class Outer { Inner i; }") });
  has(edges, "src/Outer.More.cs -> src/Outer.cs");
});

test("summaries skip a StyleCop <copyright> header, keep <see> text, and read /** */ docs", () => {
  const { summary } = atlas({
    "src/H.cs": cs("// <copyright file=\"InvoiceSenderService.cs\" company=\"Acme Corporation\">", "// Copyright (c) Acme Corporation. All rights reserved.", "// </copyright>", "namespace App;", "/// <summary>Sends invoices to the ledger.</summary>", "public class H { }"),
    "src/S.cs": cs("namespace App;", "/// <summary>Wraps <see cref=\"Foo\">the foo client</see> per <see href=\"https://docs.example.com/v2.api\">the docs</see>.</summary>", "public class S { }"),
    "src/B.cs": cs("namespace App;", "/**", " * <summary>Sends invoices to the ledger.</summary>", " * <remarks>Ignore this part.</remarks>", " */", "public class B { }"),
  });
  assert.equal(summary["src/H.cs"], "Sends invoices to the ledger.");
  assert.equal(summary["src/S.cs"], "Wraps the foo client per the docs.");
  assert.equal(summary["src/B.cs"], "Sends invoices to the ledger.");
});

test("outside git, bin/ and obj/ are skipped only beside a .csproj", () => {
  const { edges, data } = atlas({
    "bin/cli.js": "import { run } from '../src/run.js';\nrun();\n", "src/run.js": "export function run() {}\n",
    "app/App.csproj": "<Project />", "app/Program.cs": cs("namespace App;", "class Program { }"), "app/obj/Debug/Gen.cs": cs("namespace App;", "class Gen { Program p; }"), "app/bin/Old.cs": cs("namespace App;", "class Old { }"),
  });
  has(edges, "bin/cli.js -> src/run.js");
  const paths = data.nodes.filter((n) => n.kind === "file").map((n) => n.path);
  assert.ok(!paths.some((p) => p.startsWith("app/obj/") || p.startsWith("app/bin/")), paths.join(", "));
});

test("a <Using> in the .csproj of a namespace the repo doesn't own is outside for the project's files", () => {
  const { edges } = atlas({ "src/Api/Api.csproj": '<Project Sdk="Microsoft.NET.Sdk"><ItemGroup><Using Include="Stripe" /></ItemGroup></Project>', "src/Api/Pay.cs": cs("namespace Api;", "class Pay { ChargeService c; }") }, outsideOf(outside("stripe", "Stripe*")));
  has(edges, "src/Api/Pay.cs -> stripe");
});

test("a using inside a namespace block is looked at before the namespaces around it, as C# does", () => {
  const { edges } = atlas({
    "Shop/Api/Handler.cs": cs("namespace Shop.Api {", "  using Billing;", "  class Handler { Order o; }", "}"),
    "Shop/Api/Other.cs": cs("using Billing;", "namespace Shop.Api;", "class Other { Order o; }"),
    "Shop/Order.cs": cs("namespace Shop;", "public class Order {}"),
    "Billing/Order.cs": cs("namespace Billing;", "public class Order {}"),
  });
  has(edges, "Shop/Api/Handler.cs -> Billing/Order.cs");
  lacks(edges, "Shop/Api/Handler.cs -> Shop/Order.cs");
  // a file-level using comes after every namespace: Shop.Order wins
  has(edges, "Shop/Api/Other.cs -> Shop/Order.cs");
  lacks(edges, "Shop/Api/Other.cs -> Billing/Order.cs");
});

test("a file-level alias does not hide a type of the file's own namespace", () => {
  const { edges } = atlas({
    "Shop/Api/Handler.cs": cs("using Order = Billing.Invoice;", "namespace Shop.Api;", "class Handler { Order o; }"),
    "Shop/Api/Order.cs": cs("namespace Shop.Api;", "public class Order {}"),
    "Billing/Invoice.cs": cs("namespace Billing;", "public class Invoice {}"),
    "Web/Page.cs": cs("using Inv = Billing.Invoice;", "namespace Web;", "class Page { Inv i; }"),
  });
  has(edges, "Shop/Api/Handler.cs -> Shop/Api/Order.cs");
  has(edges, "Web/Page.cs -> Billing/Invoice.cs");
});
