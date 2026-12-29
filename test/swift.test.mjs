// Swift: modules are SwiftPM targets (each Package.swift read as text, never run) and the folders beside an .xcodeproj
// (below the repo root when there is none). A file links to the files that declare the types it names and the top-level
// functions it calls: in its own module first, then in the modules it imports. Only code names things: comments, strings,
// import lines and #if conditions don't.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const build = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "skills", "atlas", "build.mjs");

const ALL = { name: "Swift", root: { id: "world", kind: "world", name: "World", children: [{ id: "all", name: "All", paths: ["**"] }] } };

function atlas(tree, model = ALL) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-swift-"));
  for (const [f, text] of Object.entries(tree)) {
    fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true });
    fs.writeFileSync(path.join(repo, f), text);
  }
  fs.mkdirSync(path.join(repo, ".atlas"));
  fs.writeFileSync(path.join(repo, ".atlas", "model.json"), JSON.stringify(model));
  const r = spawnSync(process.execPath, [build, path.join(repo, ".atlas", "model.json"), "--no-history", "--out", path.join(repo, "out.html")], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const data = JSON.parse(fs.readFileSync(path.join(repo, "out.html"), "utf8").match(/const DATA=(.*?)<\/script>/s)[1].trim().replace(/;$/, ""));
  fs.rmSync(repo, { recursive: true, force: true });
  const edges = new Set(data.edges.map((e) => `${e.s.replace(/^f:/, "")} -> ${e.t.replace(/^f:/, "")}`));
  const summary = (f) => data.nodes.find((n) => n.id === "f:" + f)?.summary;
  return { data, edges, summary, log: r.stdout };
}
const has = (edges, edge) => assert.ok(edges.has(edge), `missing ${edge} in: ${[...edges].join(", ")}`);
const lacks = (edges, edge) => assert.ok(!edges.has(edge), `unexpected ${edge}`);
const sw = (...lines) => [...lines, ""].join("\n");
const pkg = (targets, tools = "5.9") => sw(`// swift-tools-version: ${tools}`, "import PackageDescription", `let package = Package(name: "P", targets: [${targets}])`);

const repo = {
  "Package.swift": [
    "// swift-tools-version: 6.0",
    "import PackageDescription",
    "",
    "let package = Package(",
    '  name: "Shop",',
    "  dependencies: [",
    '    .package(url: "https://github.com/Alamofire/Alamofire.git", from: "5.0.0"),',
    "  ],",
    "  targets: [",
    '    .target(name: "Core"),',
    "    .executableTarget(",
    '      name: "App",',
    '      dependencies: [.target(name: "Core"), .product(name: "Alamofire", package: "Alamofire")],',
    '      path: "Sources/AppMain"',
    "    ),",
    '    .testTarget(name: "CoreTests", dependencies: ["Core"]),',
    "  ]",
    ")",
  ].join("\n"),
  "Sources/Core/Plan.swift": [
    "//",
    "//  Plan.swift",
    "//  Shop",
    "//",
    "//  Created by Jane Doe on 1/2/26.",
    "//",
    "",
    "import Foundation",
    "",
    "/// What the shop will do, step by step.",
    "public struct Plan {",
    "  public var steps: [Step]",
    "  public static let empty = Plan(steps: [])",
    "}",
  ].join("\n"),
  "Sources/Core/Step.swift": "/// One thing to do.\npublic enum Step { case send }\n",
  "Sources/Core/Hidden.swift": "fileprivate struct Hidden {}\n",
  "Sources/Core/Plan+Codec.swift": 'extension Plan {\n  func encode() -> String { "\\(steps.count)" }\n}\n',
  "Sources/Core/Helpers.swift": [
    "//===----------------------------------------------------------*- swift -*-===//",
    "//",
    "// This source file is part of the Shop open source project",
    "//",
    "// Copyright (c) 2026 the Shop project authors",
    "// Licensed under Apache License v2.0",
    "//",
    "//===----------------------------------------------------------------------===//",
    "",
    "/// Money helpers.",
    "func cents(_ x: Int) -> Int { x }",
  ].join("\n"),
  "Sources/Core/Uses.swift": [
    "// Step and Plan are only named in this comment.",
    "struct Uses {",
    "  let price = cents(1)",
    "  let hidden: Hidden? = nil // someone else's fileprivate type",
    "}",
  ].join("\n"),
  "Sources/Core/Strings.swift": [
    'let a = "Step"',
    "let b = #\"a raw \"Step\" string\"#",
    'let c = """',
    "  Step, in a multi-line string",
    '  """',
    "/* outer /* Step */ still a comment: Step */",
    'let d = "count: \\(Plan.empty.steps.count)"',
  ].join("\n"),
  "Sources/Core/Order.swift": "struct Order {\n  enum Step { case pack }\n  var next: Step\n}\n",
  "Sources/AppMain/main.swift": [
    "#if canImport(Darwin)",
    "import Darwin",
    "#endif",
    "import Core",
    "import Alamofire",
    "import struct Foundation.Date",
    "",
    "let plan = Plan(steps: [Core.Step.send])",
    "AF.request(plan)",
  ].join("\n"),
  "Sources/AppMain/Other.swift": "// No import of Core here, so its Plan isn't in view.\nstruct Other { let name = \"x\"; func plan() -> Int { 0 } }\nlet o = Other().plan()\nlet p: Plan? = nil\n",
  "Tests/CoreTests/PlanTests.swift": "@testable import Core\nimport Testing\n\n@Test func empty() { #expect(Plan.empty.steps.isEmpty) }\n",
  "MyApp.xcodeproj/project.pbxproj": "// !$*UTF8*$!\n{}\n",
  "MyApp/Theme.swift": [
    "//",
    "//  Theme.swift",
    "//  MyApp",
    "//",
    "//  Created by Jane Doe on 1/2/26.",
    "//  Copyright © 2026 Jane Doe. All rights reserved.",
    "//",
    "",
    "import SwiftUI",
    "",
    "/// Colours and fonts.",
    "@MainActor",
    "struct Theme { static let accent = Color.blue }",
  ].join("\n"),
  "MyApp/ContentView.swift": "import SwiftUI\n\nstruct ContentView: View {\n  var body: some View { Text(\"hi\").foregroundStyle(Theme.accent) }\n}\n",
  "MyAppTests/ThemeTests.swift": "@testable import MyApp\nimport Testing\n\n@Test func accent() { _ = Theme.accent }\n",
};
const model = {
  name: "Shop",
  root: { id: "world", kind: "world", name: "Shop", children: [
    { id: "shop", kind: "system", name: "Shop", children: [
      { id: "core", name: "Core", paths: ["Sources/Core/**"] },
      { id: "app", name: "App", paths: ["Sources/AppMain/**", "Package.swift"] },
      { id: "tests", name: "Tests", paths: ["Tests/**", "MyAppTests/**"] },
      { id: "ios", name: "iOS app", paths: ["MyApp/**"] },
    ] },
    { id: "outside", kind: "outside", name: "Outside", children: [
      { id: "ext-af", kind: "external", name: "Alamofire", detect: { packages: ["Alamofire"], label: "HTTPS" } },
    ] },
  ] },
};

test("a file links to the files that declare what it names, in its module and the ones it imports", () => {
  const { edges } = atlas(repo, model);
  has(edges, "Sources/Core/Plan+Codec.swift -> Sources/Core/Plan.swift"); // an extension links to its type
  has(edges, "Sources/Core/Uses.swift -> Sources/Core/Helpers.swift"); // a call to a top-level function
  has(edges, "Sources/AppMain/main.swift -> Sources/Core/Plan.swift"); // through import Core
  has(edges, "Sources/AppMain/main.swift -> Sources/Core/Step.swift"); // a qualified name: Core.Step
  has(edges, "Tests/CoreTests/PlanTests.swift -> Sources/Core/Plan.swift"); // @testable import
  has(edges, "MyApp/ContentView.swift -> MyApp/Theme.swift"); // same Xcode target folder, no import needed
  has(edges, "MyAppTests/ThemeTests.swift -> MyApp/Theme.swift"); // @testable import of the app's module
  has(edges, "Sources/Core/Plan.swift -> Sources/Core/Step.swift");
});

test("comments, strings, nested types, fileprivate types and modules out of view make no arrow", () => {
  const { edges } = atlas(repo, model);
  lacks(edges, "Sources/Core/Uses.swift -> Sources/Core/Step.swift"); // named only in a comment
  lacks(edges, "Sources/Core/Uses.swift -> Sources/Core/Plan.swift");
  lacks(edges, "Sources/Core/Strings.swift -> Sources/Core/Step.swift"); // strings (raw, multi-line) and nested comments
  has(edges, "Sources/Core/Strings.swift -> Sources/Core/Plan.swift"); // but an interpolation is code
  lacks(edges, "Sources/Core/Order.swift -> Sources/Core/Step.swift"); // its own nested Step
  lacks(edges, "Sources/AppMain/Other.swift -> Sources/Core/Plan.swift"); // Core isn't imported there
  lacks(edges, "Sources/Core/Uses.swift -> Sources/Core/Hidden.swift"); // Hidden is fileprivate to its file
});

test("an import of a module the repo doesn't have is an outside service", () => {
  const { edges } = atlas(repo, model);
  has(edges, "Sources/AppMain/main.swift -> ext-af");
  lacks(edges, "Sources/Core/Plan.swift -> ext-af");
});

test("summaries skip Xcode's file header and the swift.org licence block", () => {
  const { summary } = atlas(repo, model);
  assert.equal(summary("MyApp/Theme.swift"), "Colours and fonts.");
  assert.equal(summary("Sources/Core/Plan.swift"), "What the shop will do, step by step.");
  assert.equal(summary("Sources/Core/Step.swift"), "One thing to do.");
  assert.equal(summary("Sources/Core/Helpers.swift"), "Money helpers.", "below the swift.org licence block");
  assert.ok(!summary("Package.swift"), "a swift-tools-version line isn't a summary");
});

test("each folder beside the .xcodeproj is its own module, and a module name has _ for other characters", () => {
  const { edges } = atlas({
    "Package.swift": pkg('.target(name: "My-Lib")'),
    "Sources/My-Lib/Parser.swift": sw("public struct Parser {}"),
    "MyApp.xcodeproj/project.pbxproj": "{}\n",
    "MyApp/Theme.swift": sw("struct Theme { static let accent = 1 }"),
    "MyApp/Root.swift": sw("import My_Lib", "import Widget_Kit", "import _D", "", "struct Root { let p = Parser(); let s = Style(); let m = Mesh(); let t = Theme.accent }"),
    "MyWidget/Theme.swift": sw("struct Theme {}"),
    "Widget-Kit/Style.swift": sw("public struct Style {}"),
    "3D/Mesh.swift": sw("public struct Mesh {}"),
  });
  has(edges, "MyApp/Root.swift -> MyApp/Theme.swift");
  lacks(edges, "MyApp/Root.swift -> MyWidget/Theme.swift"); // another target's folder
  has(edges, "MyApp/Root.swift -> Sources/My-Lib/Parser.swift"); // target My-Lib is module My_Lib
  has(edges, "MyApp/Root.swift -> Widget-Kit/Style.swift");
  has(edges, "MyApp/Root.swift -> 3D/Mesh.swift"); // folder 3D is module _D, as in Xcode and SwiftPM
});

test("a scoped import (import struct Foundation.Date) declares nothing", () => {
  const { edges } = atlas({
    "Package.swift": pkg('.target(name: "Core"), .target(name: "App", dependencies: ["Core"])'),
    "Sources/Core/Clock.swift": sw("import struct Foundation.Date", "", "public struct Clock { public var now: Date { Date() } }"),
    "Sources/Core/A.swift": sw("import Foundation", "", "public struct A {}"),
    "Sources/Core/Step.swift": sw("public enum Step { case send }"),
    "Sources/App/One.swift": sw("import struct Core.Step", "", "let s: Step = .send"),
    "Sources/App/Two.swift": sw("import Core", "", "let t = Core.Step.send"),
  });
  lacks(edges, "Sources/Core/A.swift -> Sources/Core/Clock.swift"); // Foundation isn't declared by Clock.swift
  lacks(edges, "Sources/App/Two.swift -> Sources/App/One.swift"); // nor Core by One.swift
  has(edges, "Sources/App/One.swift -> Sources/Core/Step.swift");
  has(edges, "Sources/App/Two.swift -> Sources/Core/Step.swift");
});

test("a type named like its module links from the files that import the module", () => {
  const { edges } = atlas({
    "Package.swift": pkg('.target(name: "Account"), .target(name: "App", dependencies: ["Account"])'),
    "Sources/Account/Account.swift": sw("public final class Account { public static let shared = Account() }"),
    "Sources/App/Screen.swift": sw("import Account", "", "struct Screen { let account: Account = .shared }"),
    "Sources/App/OnlyImport.swift": sw("import Account", "", "struct OnlyImport {}"),
  });
  has(edges, "Sources/App/Screen.swift -> Sources/Account/Account.swift");
  lacks(edges, "Sources/App/OnlyImport.swift -> Sources/Account/Account.swift"); // the import names the module
});

test("Swift files in a .docc catalog or a playground are not module sources", () => {
  const { edges } = atlas({
    "Package.swift": pkg('.target(name: "Core"), .executableTarget(name: "Demo", dependencies: ["Core"])'),
    "Sources/Core/Store.swift": sw("public final class Store { public init() {} }"),
    "Sources/Core/Core.docc/Tutorials/App-01.swift": sw("import SwiftUI", "import Core", "", "struct App { let store = Store() }"),
    "Sources/Core/Try.playground/Contents.swift": sw("import Core", "", "struct App { let store = Store() }"),
    "Sources/Demo/DemoApp.swift": sw("import SwiftUI", "import Core", "", "@main", "struct DemoApp: App { let store = Store() }"),
  });
  has(edges, "Sources/Demo/DemoApp.swift -> Sources/Core/Store.swift");
  lacks(edges, "Sources/Demo/DemoApp.swift -> Sources/Core/Core.docc/Tutorials/App-01.swift"); // a tutorial listing declares nothing
  lacks(edges, "Sources/Demo/DemoApp.swift -> Sources/Core/Try.playground/Contents.swift");
  lacks(edges, "Sources/Core/Core.docc/Tutorials/App-01.swift -> Sources/Core/Store.swift"); // and links nothing
});

test("Carthage checkouts are third-party code, like Pods", () => {
  const { edges, data } = atlas({
    "Package.swift": pkg('.executableTarget(name: "App")'),
    "Sources/App/main.swift": sw("import Kit", "", "let v = Vendored()"),
    "Carthage/Checkouts/Kit/Package.swift": pkg('.target(name: "Kit")'),
    "Carthage/Checkouts/Kit/Sources/Kit/Vendored.swift": sw("public struct Vendored {}"),
  });
  lacks(edges, "Sources/App/main.swift -> Carthage/Checkouts/Kit/Sources/Kit/Vendored.swift");
  assert.ok(!data.nodes.some((n) => n.path?.startsWith("Carthage/")), "not on the map");
});

test("SwiftPM targets are found in the first predefined folder the package has (Source/), tests in Tests/", () => {
  const { edges } = atlas({
    "Package.swift": pkg('.target(name: "Core"), .target(name: "Rules", dependencies: ["Core"]), .testTarget(name: "RulesTests", dependencies: ["Rules"])'),
    "Source/Core/Config.swift": sw("public struct Config { public init() {} }"),
    "Source/Rules/Config.swift": sw("struct Config {}"),
    "Source/Rules/Trailing.swift": sw("import Core", "", "struct Trailing { let c = Config() }"),
    "Tests/RulesTests/TrailingTests.swift": sw("@testable import Rules", "", "let t = Trailing()"),
  });
  lacks(edges, "Source/Rules/Trailing.swift -> Source/Core/Config.swift"); // Rules' own Config comes first
  has(edges, "Source/Rules/Trailing.swift -> Source/Rules/Config.swift");
  has(edges, "Tests/RulesTests/TrailingTests.swift -> Source/Rules/Trailing.swift");
});

test("since tools 5.9 a package's only target of its kind may be its whole folder", () => {
  const tree = (tools) => ({
    "Package.swift": pkg('.executableTarget(name: "Tool"), .testTarget(name: "ToolTests", dependencies: ["Tool"])', tools),
    "Sources/main.swift": sw("let p = Parser()"),
    "Sources/Parser.swift": sw("struct Parser {}"),
    "Tests/ParserTests.swift": sw("@testable import Tool", "", "let p = Parser()"),
  });
  has(atlas(tree("5.9")).edges, "Tests/ParserTests.swift -> Sources/Parser.swift");
  lacks(atlas(tree("5.8")).edges, "Tests/ParserTests.swift -> Sources/Parser.swift");
  const { edges } = atlas({
    "Package.swift": pkg('.target(name: "Kit"), .target(name: "Extras")', "5.9"),
    "Sources/Kit/Use.swift": sw("import Extras", "", "let l = Loose()"),
    "Sources/Loose.swift": sw("public struct Loose {}"),
  });
  lacks(edges, "Sources/Kit/Use.swift -> Sources/Loose.swift"); // Extras has no folder, and isn't the only plain target
});

test("an @_exported import reaches the files that import its module, and every file of that module", () => {
  const { edges } = atlas({
    "Package.swift": pkg('.target(name: "Base"), .target(name: "Kit", dependencies: ["Base"]), .target(name: "App", dependencies: ["Kit"])'),
    "Sources/Base/Money.swift": sw("public struct Money {}"),
    "Sources/Kit/Exports.swift": sw("@_exported import Base"),
    "Sources/Kit/Wallet.swift": sw("public struct Wallet { public var total: Money }"),
    "Sources/App/Screen.swift": sw("import Kit", "", "struct Screen { let wallet: Wallet; let cash: Money }"),
  });
  has(edges, "Sources/App/Screen.swift -> Sources/Kit/Wallet.swift");
  has(edges, "Sources/App/Screen.swift -> Sources/Base/Money.swift"); // through Kit
  has(edges, "Sources/Kit/Wallet.swift -> Sources/Base/Money.swift"); // Kit's other files see Base too
});

test("modules of the same name in two packages or two projects stay apart", () => {
  const { edges } = atlas({
    "PkgA/Package.swift": pkg('.target(name: "Core")'),
    "PkgA/Sources/Core/Plan.swift": sw("public struct Plan {}"),
    "PkgB/Package.swift": pkg('.target(name: "Core"), .executableTarget(name: "App", dependencies: ["Core"])'),
    "PkgB/Sources/Core/Plan.swift": sw("public struct Plan {}"),
    "PkgB/Sources/App/main.swift": sw("import Core", "", "let p = Plan()"),
    "Shared/Package.swift": pkg('.target(name: "Models")'),
    "Shared/Sources/Models/User.swift": sw("public struct User {}"),
    "Client/Package.swift": pkg('.executableTarget(name: "Client")'),
    "Client/Sources/Client/main.swift": sw("import Models", "", "let u = User()"),
    "ios/Runner.xcodeproj/project.pbxproj": "{}\n",
    "ios/Runner/Channel.swift": sw("struct Channel {}"),
    "ios/Runner/AppDelegate.swift": sw("class AppDelegate { let c = Channel() }"),
    "macos/Runner.xcodeproj/project.pbxproj": "{}\n",
    "macos/Runner/Channel.swift": sw("struct Channel {}"),
    "macos/Runner/AppDelegate.swift": sw("class AppDelegate { let c = Channel() }"),
  });
  has(edges, "PkgB/Sources/App/main.swift -> PkgB/Sources/Core/Plan.swift"); // its own package's Core
  lacks(edges, "PkgB/Sources/App/main.swift -> PkgA/Sources/Core/Plan.swift");
  has(edges, "Client/Sources/Client/main.swift -> Shared/Sources/Models/User.swift"); // a local package elsewhere in the repo
  has(edges, "ios/Runner/AppDelegate.swift -> ios/Runner/Channel.swift");
  lacks(edges, "ios/Runner/AppDelegate.swift -> macos/Runner/Channel.swift");
  lacks(edges, "macos/Runner/AppDelegate.swift -> ios/Runner/Channel.swift");
});

test("a commented-out target and a ) in a Package.swift string don't change the targets", () => {
  const { edges } = atlas({
    "Package.swift": sw(
      "// swift-tools-version: 6.0",
      "import PackageDescription",
      "let package = Package(",
      '  name: "Shop",',
      "  targets: [",
      '    // .target(name: "Old", path: "Sources/Core"),',
      '    .target(name: "Core"),',
      '    .executableTarget(name: "App", dependencies: ["Core"], path: "Sources/AppMain"),',
      '    .plugin(name: "Fmt", capability: .command(intent: .custom(verb: "fmt", description: "Formats code :)")), path: "Tools/Fmt"),',
      "  ]",
      ")",
    ),
    "Sources/Core/Plan.swift": sw("public struct Plan {}"),
    "Sources/AppMain/Checkout.swift": sw("import Core", "", "struct Checkout { let plan: Plan }"),
    "Tools/Fmt/Plugin.swift": sw("func formatAll() {}"),
    "Tools/Other/Script.swift": sw("let done = formatAll()"),
  });
  has(edges, "Sources/AppMain/Checkout.swift -> Sources/Core/Plan.swift");
  lacks(edges, "Tools/Other/Script.swift -> Tools/Fmt/Plugin.swift"); // Fmt is its own module (path: "Tools/Fmt")
});

test("a member, the tail of a qualified name and an argument label are not references", () => {
  const { edges } = atlas({
    "Package.swift": pkg('.target(name: "Core")'),
    "Sources/Core/Step.swift": sw("public enum Step { case send }"),
    "Sources/Core/Order.swift": sw("struct Order {", "  enum Step { case pack }", "}"),
    "Sources/Core/Packing.swift": sw("let s = Order.Step.pack"),
    "Sources/Core/Helpers.swift": sw("func cents(_ x: Int) -> Int { x }", "func make(Step: Int) -> Int { 0 }"),
    "Sources/Core/Wallet.swift": sw("struct Wallet {", "  func total(_ m: Meter, cents: Int) -> Int { m.cents(cents) }", "}"),
    "Sources/Core/Labels.swift": sw("let n = make(Step: 1)"),
  });
  has(edges, "Sources/Core/Packing.swift -> Sources/Core/Order.swift");
  lacks(edges, "Sources/Core/Packing.swift -> Sources/Core/Step.swift"); // Order.Step is Order's
  lacks(edges, "Sources/Core/Wallet.swift -> Sources/Core/Helpers.swift"); // m.cents(…) is a member, the cents parameter no call
  has(edges, "Sources/Core/Labels.swift -> Sources/Core/Helpers.swift");
  lacks(edges, "Sources/Core/Labels.swift -> Sources/Core/Step.swift"); // a label, not the type
});

test("Swift types whose names start with _ link like any type", () => {
  const { edges } = atlas({
    "Package.swift": pkg('.target(name: "Core")'),
    "Sources/Core/Scope.swift": sw("public protocol _StoreScope {}"),
    "Sources/Core/Ext.swift": sw("extension Optional: _StoreScope where Wrapped: _StoreScope {}"),
  });
  has(edges, "Sources/Core/Ext.swift -> Sources/Core/Scope.swift");
});

test("a call with only a trailing closure links; a condition before a block doesn't", () => {
  const { edges } = atlas({
    "Package.swift": pkg('.target(name: "Core")'),
    "Sources/Core/WithApp.swift": sw("public func withApp(_ body: () -> Void) { body() }"),
    "Sources/Core/Flags.swift": sw("public var verbose = false", "public var running = false", "public var mode = 0", "public var items = [1]"),
    "Sources/Core/UseIt.swift": sw("func run() {", "  withApp { print(1) }", "  if verbose {", "    print(2)", "  }", "  while running { }", "  switch mode { default: break }", "  for x in items { print(x) }", "}"),
  });
  has(edges, "Sources/Core/UseIt.swift -> Sources/Core/WithApp.swift"); // withApp { }
  lacks(edges, "Sources/Core/UseIt.swift -> Sources/Core/Flags.swift"); // if verbose {, while, switch and for … in are not calls
});

test("a one-line raw string that holds a quote (#\"\"\"#) ends on its line", () => {
  const { edges } = atlas({
    "Package.swift": pkg('.target(name: "Core")'),
    "Sources/Core/Plan.swift": sw("public struct Plan { public init() {} }"),
    "Sources/Core/Quotes.swift": sw('let quote = #"""#', "let p = Plan()"),
  });
  has(edges, "Sources/Core/Quotes.swift -> Sources/Core/Plan.swift");
});

test("#if conditions and the attributes of an import line name no types", () => {
  const { edges } = atlas({
    "Package.swift": pkg('.target(name: "Core"), .target(name: "App", dependencies: ["Core"])'),
    "Sources/Core/Linux.swift": sw("public enum Linux { public static let epoll = 1 }"),
    "Sources/Core/RawThing.swift": sw("public struct RawThing {}"),
    "Sources/App/OnlyCondition.swift": sw("import Core", "", "#if os(Linux)", "let a = 1", "#elseif canImport(RawThing)", "let b = 2", "#endif"),
    "Sources/App/InBody.swift": sw("import Core", "", "#if os(Linux)", "let e = Linux.epoll", "#endif"),
    "Sources/App/Spi.swift": sw("@_spi(RawThing) import Core", "", "let x = 1"),
  });
  lacks(edges, "Sources/App/OnlyCondition.swift -> Sources/Core/Linux.swift");
  lacks(edges, "Sources/App/OnlyCondition.swift -> Sources/Core/RawThing.swift");
  has(edges, "Sources/App/InBody.swift -> Sources/Core/Linux.swift"); // the code inside the #if is read
  lacks(edges, "Sources/App/Spi.swift -> Sources/Core/RawThing.swift");
});

test("a raw identifier with spaces (`Plan starts empty`) names nothing", () => {
  const { edges } = atlas({
    "Package.swift": pkg('.target(name: "Core"), .testTarget(name: "CoreTests", dependencies: ["Core"])'),
    "Sources/Core/Plan.swift": sw("public struct Plan { public init() {} }"),
    "Tests/CoreTests/PlanTests.swift": sw("@testable import Core", "import Testing", "", "@Test func `Plan starts empty`() {}"),
    "Tests/CoreTests/OtherTests.swift": sw("@testable import Core", "", "let p = Plan()"),
  });
  has(edges, "Tests/CoreTests/OtherTests.swift -> Sources/Core/Plan.swift");
  lacks(edges, "Tests/CoreTests/OtherTests.swift -> Tests/CoreTests/PlanTests.swift"); // the test's name doesn't declare Plan
  lacks(edges, "Tests/CoreTests/PlanTests.swift -> Sources/Core/Plan.swift");
});

test("a type declared in an extension is found as Outer.Inner, bare in another extension of Outer, and by extension Outer.Inner", () => {
  const { edges } = atlas({
    "Package.swift": pkg('.target(name: "Core"), .target(name: "App", dependencies: ["Core"])'),
    "Sources/Core/Editor.swift": sw("public enum Editor {}"),
    "Sources/Core/Editor+Toolbar.swift": sw("extension Editor {", "  public struct Toolbar { public init() {} }", "}"),
    "Sources/Core/Editor+Menu.swift": sw("extension Editor {", "  struct Menu { let bar = Toolbar() }", "}"),
    "Sources/Core/Toolbar+Count.swift": sw("extension Editor.Toolbar {", "  var count: Int { 0 }", "}"),
    "Sources/Core/Other.swift": sw("struct Other { let bar: Toolbar? = nil }"),
    "Sources/App/Screen.swift": sw("import Core", "", "let bar = Editor.Toolbar()"),
    "Sources/App/Qualified.swift": sw("import Core", "", "let bar = Core.Editor.Toolbar()"),
  });
  has(edges, "Sources/App/Screen.swift -> Sources/Core/Editor+Toolbar.swift");
  has(edges, "Sources/App/Screen.swift -> Sources/Core/Editor.swift");
  has(edges, "Sources/App/Qualified.swift -> Sources/Core/Editor+Toolbar.swift");
  has(edges, "Sources/Core/Editor+Menu.swift -> Sources/Core/Editor+Toolbar.swift");
  has(edges, "Sources/Core/Toolbar+Count.swift -> Sources/Core/Editor+Toolbar.swift");
  has(edges, "Sources/Core/Toolbar+Count.swift -> Sources/Core/Editor.swift");
  lacks(edges, "Sources/Core/Other.swift -> Sources/Core/Editor+Toolbar.swift"); // a bare Toolbar elsewhere isn't Editor's
});

test("inside a type and its extensions, the types its extensions declare come before top-level ones of the same name", () => {
  const { edges } = atlas({
    "Package.swift": pkg('.target(name: "Core")'),
    "Sources/Core/Editor.swift": sw("public enum Editor {", "  static let bar = Toolbar()", "}"),
    "Sources/Core/Editor+Toolbar.swift": sw("extension Editor {", "  public typealias Toolbar = [String]", "}"),
    "Sources/Core/Editor+Menu.swift": sw("extension Editor {", "  static let menu = Toolbar()", "}"),
    "Sources/Core/Toolbar.swift": sw("public struct Toolbar { public init() {} }"),
    "Sources/Core/Other.swift": sw("let bar = Toolbar()"),
  });
  has(edges, "Sources/Core/Editor.swift -> Sources/Core/Editor+Toolbar.swift");
  lacks(edges, "Sources/Core/Editor.swift -> Sources/Core/Toolbar.swift");
  has(edges, "Sources/Core/Editor+Menu.swift -> Sources/Core/Editor+Toolbar.swift");
  lacks(edges, "Sources/Core/Editor+Menu.swift -> Sources/Core/Toolbar.swift");
  has(edges, "Sources/Core/Other.swift -> Sources/Core/Toolbar.swift");
  lacks(edges, "Sources/Core/Other.swift -> Sources/Core/Editor+Toolbar.swift");
});

test("extension Core.Editor is module Core's Editor, unless the file sees a type named Core", () => {
  const { edges } = atlas({
    "PkgA/Package.swift": pkg('.target(name: "Core"), .target(name: "App", dependencies: ["Core"])'),
    "PkgA/Sources/Core/Editor.swift": sw("public struct Editor { public init() {} }"),
    "PkgA/Sources/App/Toolbar.swift": sw("import Core", "", "extension Core.Editor {", "  public struct Toolbar { public init() {} }", "}"),
    "PkgA/Sources/App/Use.swift": sw("import Core", "", "let t = Editor.Toolbar()"),
    "PkgB/Package.swift": pkg('.target(name: "Other")'),
    "PkgB/Sources/Other/Core.swift": sw("public struct Core {}"), // out of PkgA's view
    "PkgC/Package.swift": pkg('.target(name: "Core"), .target(name: "Tool", dependencies: ["Core"])'),
    "PkgC/Sources/Core/Core.swift": sw("public struct Core {", "  public struct Editor {}", "}"),
    "PkgC/Sources/Tool/Bar.swift": sw("import Core", "", "extension Core.Editor {", "  public struct Bar {}", "}"),
    "PkgC/Sources/Tool/Use.swift": sw("import Core", "", "let b = Core.Editor.Bar()"),
  });
  has(edges, "PkgA/Sources/App/Use.swift -> PkgA/Sources/App/Toolbar.swift");
  has(edges, "PkgC/Sources/Tool/Use.swift -> PkgC/Sources/Tool/Bar.swift"); // the type Core hides the module
});

test("a local package's folder is no module of the project or the package around it", () => {
  const xcode = atlas({
    "MyApp.xcodeproj/project.pbxproj": "{}\n",
    "MyApp/ContentView.swift": sw("import Core", "", "let plan = Plan()"),
    "Core/Package.swift": pkg('.target(name: "Core")'),
    "Core/Sources/Core/Plan.swift": sw("public struct Plan { public init() {} }"),
  });
  has(xcode.edges, "MyApp/ContentView.swift -> Core/Sources/Core/Plan.swift");
  const nested = atlas({
    "Package.swift": pkg('.executableTarget(name: "App")'),
    "Sources/App/main.swift": sw("import Core", "", "let plan = Plan()", "let step = Step()"),
    "Core/Package.swift": pkg('.target(name: "Core")'),
    "Core/Sources/Core/Plan.swift": sw("public struct Plan { public init() {} }"),
    "Core/Scripts/gen.swift": sw("let step = Step()"), // in the package, in none of its targets
    "Core/Scripts/Step.swift": sw("struct Step {}"),
  });
  has(nested.edges, "Sources/App/main.swift -> Core/Sources/Core/Plan.swift");
  has(nested.edges, "Core/Scripts/gen.swift -> Core/Scripts/Step.swift"); // a folder's files see each other
  lacks(nested.edges, "Sources/App/main.swift -> Core/Scripts/Step.swift"); // and no import finds them
});

test("generic parameters and associated types are the file's own names", () => {
  const { edges } = atlas({
    "Package.swift": pkg('.target(name: "Core")'),
    "Sources/Core/Value.swift": sw("public struct Value {}"),
    "Sources/Core/Cache.swift": sw("struct Cache<Key: Hashable, Value> { var items: [Key: Value] = [:] }"),
    "Sources/Core/Store.swift": sw("protocol Store {", "  associatedtype Value", "  func get() -> Value", "}"),
    "Sources/Core/Box.swift": sw("func box<Value>(_ v: Value) -> [Value] { [v] }"),
    "Sources/Core/Uses.swift": sw("let v = Value()"),
  });
  for (const f of ["Cache", "Store", "Box"]) lacks(edges, `Sources/Core/${f}.swift -> Sources/Core/Value.swift`);
  has(edges, "Sources/Core/Uses.swift -> Sources/Core/Value.swift");
});

test("a name after a closed range (0...Limit) is not a member", () => {
  const { edges } = atlas({
    "Package.swift": pkg('.target(name: "Core")'),
    "Sources/Core/Limit.swift": sw("public enum Limit { public static let max = 9 }"),
    "Sources/Core/Loop.swift": sw("func run() { for i in 0...Limit.max { print(i) } }"),
  });
  has(edges, "Sources/Core/Loop.swift -> Sources/Core/Limit.swift");
});

test("an extended regex literal (#/…/#) is pattern, not code", () => {
  const { edges } = atlas({
    "Package.swift": pkg('.target(name: "Core")'),
    "Sources/Core/Plan.swift": sw("public struct Plan {}"),
    "Sources/Core/Rules.swift": sw("let open = #/[{]/#", "let plan = #/Plan: \\d+/#", "public struct After {}"),
    "Sources/Core/Use.swift": sw("let a = After()"),
  });
  has(edges, "Sources/Core/Use.swift -> Sources/Core/Rules.swift"); // the { in the pattern opens no block
  lacks(edges, "Sources/Core/Rules.swift -> Sources/Core/Plan.swift");
});

test("#/ opens a regex only where a value starts, and a bare /^#/ hides no code", () => {
  const { edges } = atlas({
    "Package.swift": pkg('.target(name: "Core")'),
    "Sources/Core/Plan.swift": sw("public struct Plan { public init() {} }"),
    "Sources/Core/Step.swift": sw("public struct Step { public init() {} }"),
    "Sources/Core/Heading.swift": sw("func isHeading(_ line: String) -> Bool { line.contains(/^#/) }", "func makePlan() -> Plan { Plan() }", "// See https://example.com/docs/#headings", "func makeStep() -> Step { Step() }"),
    "Sources/Core/InString.swift": sw('let s = "#/"', "// a comment with #/ in it", "func one() -> Plan { Plan() }", 'let t = "/#"'),
    "Sources/Core/Multi.swift": sw("let r = #/", "  (?<key> \\w+ ) \\s* = \\s* \" {", "/#", "struct Later { let s = Step() }"),
    "Sources/Core/SameLine.swift": sw('func check(_ line: String) { if line.contains(/^#/) { let p = Plan(); print("/#", p) } }'),
    "Sources/Core/Unclosed.swift": sw("let a = #/x", "let p = Plan()", "// see /#"),
    "Sources/Core/Use.swift": sw("let l = Later()"),
  });
  has(edges, "Sources/Core/Heading.swift -> Sources/Core/Plan.swift");
  has(edges, "Sources/Core/Heading.swift -> Sources/Core/Step.swift");
  has(edges, "Sources/Core/InString.swift -> Sources/Core/Plan.swift");
  has(edges, "Sources/Core/SameLine.swift -> Sources/Core/Plan.swift"); // ^#/ is no regex: a value doesn't start after ^
  has(edges, "Sources/Core/Unclosed.swift -> Sources/Core/Plan.swift"); // a #/ left open on its line is no regex either
  has(edges, "Sources/Core/Use.swift -> Sources/Core/Multi.swift"); // #/ at the end of a line: a pattern over several lines
  has(edges, "Sources/Core/Multi.swift -> Sources/Core/Step.swift");
});

test("Swift code that ends inside a string, a comment, an interpolation or a #if does not crash the build", () => {
  for (const tail of ['"open', '#"open', '"""', '#"""', '"\\(', '"\\(x', '"""\n\\(', "/* open", "/* /* open */", "#if", "#/open", "`open"]) {
    const { edges } = atlas({ "Sources/A.swift": sw("struct A { let b = B() }") + tail, "Sources/B.swift": sw("struct B {}") });
    has(edges, "Sources/A.swift -> Sources/B.swift");
  }
});

test("thousands of open interpolations cost only their own file's arrows", () => {
  const { edges } = atlas({
    "Package.swift": pkg('.target(name: "Core"), .target(name: "App", dependencies: ["Core"])'),
    "Sources/Core/Plan.swift": sw("public struct Plan { public init() {} }"),
    "Sources/Core/Lines.swift": 'print("\\(")\n'.repeat(5000) + "let p = Plan()\n", // a hole in a one-line string ends with its line
    "Sources/Core/Call.swift": 'let x = make(\n  "\\(",\n  1) ; let s = Plan()\n', // not at a ) on a later line
    "Sources/Core/Nested.swift": "let s = " + '"\\('.repeat(5000) + "x" + ')"'.repeat(5000) + "\nlet p = Plan()\n",
    "Sources/App/main.swift": sw("import Core", "", "let p = Plan()"),
  });
  has(edges, "Sources/App/main.swift -> Sources/Core/Plan.swift");
  has(edges, "Sources/Core/Lines.swift -> Sources/Core/Plan.swift");
  has(edges, "Sources/Core/Call.swift -> Sources/Core/Plan.swift");
  has(edges, "Sources/Core/Nested.swift -> Sources/Core/Plan.swift"); // what nests too deep names nothing, the next line does
});

test("a byte order mark and Windows line endings read like any other file", () => {
  const crlf = (s) => s.replace(/\n/g, "\r\n");
  const { edges, summary } = atlas({
    "Package.swift": pkg('.target(name: "Core"), .target(name: "App", dependencies: ["Core"])'),
    "Sources/Core/Plan.swift": crlf(sw("//", "//  Plan.swift", "//  Shop", "//", "//  Created by Jane Doe on 1/2/26.", "//", "", "import Foundation", "", "/// What the shop will do.", "public struct Plan { public init() {} }")),
    "Sources/App/Use.swift": "\uFEFF" + sw("import Core", "", "let p = Plan()"),
    "Sources/App/Clock.swift": "\uFEFF" + sw("#if canImport(Darwin)", "import Darwin", "#endif", "", "/// Clock helpers.", "public struct Clock {}"),
  });
  has(edges, "Sources/App/Use.swift -> Sources/Core/Plan.swift");
  assert.equal(summary("Sources/Core/Plan.swift"), "What the shop will do.");
  assert.equal(summary("Sources/App/Clock.swift"), "Clock helpers.");
});

test("summaries skip MARK lines, tool directives, the SwiftPM template line, generated banners and a licence after #if", () => {
  const { summary } = atlas({
    "Package.swift": sw("// swift-tools-version: 5.9", "// The swift-tools-version declares the minimum version of Swift required to build this package.", "", "import PackageDescription", "", 'let package = Package(name: "P", targets: [.target(name: "Core"), .testTarget(name: "CoreTests")])'),
    "Sources/Core/Marked.swift": sw("// MARK: - Plan", "", "/// What the shop will do.", "public struct Plan {}"),
    "Sources/Core/Linted.swift": sw("// swiftlint:disable file_length", "", "/// One thing to do.", "public enum Step {}"),
    "Sources/Core/Generated.swift": sw("// Automatically generated by gen-steps.", "// Do not edit directly!", "", "/// Every step, generated.", "public enum Steps {}"),
    "Sources/Core/Licensed.swift": sw(
      "//===----------------------------------------------------------------------===//",
      "// This source file is part of the Shop open source project",
      "//===----------------------------------------------------------------------===//",
      "",
      "#if !os(WASI)",
      "",
      "//===----------------------------------------------------------------------===//",
      "// This source file is part of the Shelf open source project",
      "//===----------------------------------------------------------------------===//",
      "",
      "/// Helpers for structured concurrency.",
      "func helper() {}",
      "#endif",
    ),
    "Tests/CoreTests/PlanTests.swift": sw("@testable", "import Core", "import Testing", "", "/// Checks the plan.", "struct PlanTests {}"),
    "Sources/Core/LintAbove.swift": sw("// swiftlint:disable all", "/// Formats prices for display.", "public struct Price {}"),
    "Sources/Core/Formatted.swift": sw("// swiftformat:disable all", "// periphery:ignore:all", "", "/// A big table of constants.", "enum Table {}"),
    "Sources/Core/Mocked.swift": sw("/// Loads orders.", "// sourcery: AutoMockable", "protocol OrderLoading {}"),
    "Sources/Core/Sourcery.swift": sw("// Generated using Sourcery 2.1.7 — https://github.com/krzysztofzablocki/Sourcery", "// DO NOT EDIT", "", "class OrderLoadingMock {}"),
    "Sources/Core/Upload.swift": sw("// Uploads the generated file to the CDN.", "", "import Foundation", "", "func upload() {}"),
    "Sources/Core/Manifest.swift": sw("// Reads the Package.swift manifest as text.", "", "func readManifest() {}"),
    "Sources/Core/Translated.swift": sw("// Translated from test/Parse/operators.swift", "", "func parseOperators() {}"),
    "Sources/Core/BlockLint.swift": sw("/* swiftlint:disable file_length */", "", "struct BlockLint {}"),
  });
  assert.equal(summary("Sources/Core/Marked.swift"), "What the shop will do.");
  assert.equal(summary("Sources/Core/Linted.swift"), "One thing to do.");
  assert.equal(summary("Sources/Core/Generated.swift"), "Every step, generated.");
  assert.equal(summary("Sources/Core/Licensed.swift"), "Helpers for structured concurrency.");
  assert.equal(summary("Tests/CoreTests/PlanTests.swift"), "Checks the plan."); // an attribute on its own line above the import
  assert.equal(summary("Sources/Core/LintAbove.swift"), "Formats prices for display."); // a directive just above the doc
  assert.equal(summary("Sources/Core/Formatted.swift"), "A big table of constants.");
  assert.equal(summary("Sources/Core/Mocked.swift"), "Loads orders.");
  assert.ok(!summary("Sources/Core/Sourcery.swift"), summary("Sources/Core/Sourcery.swift")); // the banner, all of it
  assert.equal(summary("Sources/Core/Upload.swift"), "Uploads the generated file to the CDN."); // generated, mid-sentence
  assert.equal(summary("Sources/Core/Manifest.swift"), "Reads the Package.swift manifest as text."); // not Xcode's header
  assert.equal(summary("Sources/Core/Translated.swift"), "Translated from test/Parse/operators.swift"); // nor this
  assert.ok(!summary("Sources/Core/BlockLint.swift"), summary("Sources/Core/BlockLint.swift"));
  assert.ok(!summary("Package.swift"), summary("Package.swift"));
});

test("long crafted Swift files stay fast", () => {
  const range = (n) => Array.from({ length: n }, (_, i) => i);
  let deep = "x";
  for (let i = 0; i < 2500; i++) deep = '"\\(' + deep + ')"';
  const t = Date.now();
  atlas({
    "Package.swift": pkg('.target(name: "Core")'),
    "Sources/Core/Regexes.swift": "#/x\n".repeat(40000),
    "Sources/Core/Hashes.swift": 'let x = "\\(' + "#".repeat(100000) + ')"\n',
    "Sources/Core/Deep.swift": ("let v = " + deep + "\n").repeat(40),
    "Sources/Core/Editors.swift": range(10000).map((i) => `enum E${i} {}\nextension E${i} { struct T${i} {} }\n`).join(""),
    "Sources/Core/Uses.swift": range(10000).map((i) => `extension E${i} {}\nlet x${i} = T${9999 - i}.self\n`).join(""),
    "Sources/Core/Attrs.swift": "@a(\n".repeat(25000),
    "Sources/Core/AttrLines.swift": "@a\n".repeat(33000),
    "Sources/Core/Rule.swift": "//" + "=".repeat(100000) + "\n",
    "Sources/Core/Spaces.swift": "//" + " ".repeat(200000) + "x\n",
    "Sources/Core/Mods.swift": "public ".repeat(40000) + "\n",
  });
  assert.ok(Date.now() - t < 5000, `took ${Date.now() - t} ms`);
});
