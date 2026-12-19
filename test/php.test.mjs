// PHP: an index of declared classes; `use` lines, same-namespace names, qualified names and require/include become
// arrows between files, and the class docblock is the summary.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const build = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "skills", "atlas", "build.mjs");

function atlas(tree, extra = {}) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-php-"));
  for (const [f, text] of Object.entries(tree)) {
    fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true });
    fs.writeFileSync(path.join(repo, f), text);
  }
  const model = { name: "php", root: { id: "world", kind: "world", name: "World", children: [{ id: "all", name: "All", paths: ["**"] }, ...(extra.children || [])] } };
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
const php = (...lines) => ["<?php", ...lines, ""].join("\n");

const shop = {
  "composer.json": '{ "autoload": { "psr-4": { "Acme\\\\Shop\\\\": "src/" } } }\n',
  "src/Jobs/UpdateProducts.php": php(
    "declare( strict_types=1 );",
    "",
    "namespace Acme\\Shop\\Jobs;",
    "",
    "use Acme\\Shop\\Product\\Syncer;",
    "use Acme\\Shop\\Product\\Helper as ProductHelper;",
    "use Acme\\Shop\\Value\\{ Money, Sku as ProductSku };",
    "use Acme\\Shop\\Models;",
    "use Acme\\Shop\\Unused;",
    "use function Acme\\Shop\\Support\\tally;",
    "use Stripe\\Charge;",
    "",
    "defined( 'ABSPATH' ) || exit;",
    "",
    "/**",
    " * Class UpdateProducts",
    " *",
    " * Submits products in batches. Runs until the queue is empty.",
    " *",
    " * @package Acme\\Shop\\Jobs",
    " */",
    "class UpdateProducts extends AbstractJob implements \\Acme\\Shop\\Contracts\\Runnable {",
    "	use LogsProgress;",
    "",
    "	// Notifier is only named in this comment, and 'Mailer' only in a string.",
    "	public function run( Syncer $syncer, Models\\Order $order ): ?Money {",
    "		$note = 'Mailer';",
    "		$this->Mailer = ProductHelper::label( ProductSku::class );",
    "		return new \\WP_Error( \\strlen( $note ) ) ?: null;",
    "	}",
    "}",
  ),
  "src/Jobs/AbstractJob.php": php("namespace Acme\\Shop\\Jobs;", "", "/** Base class for a background job. */", "abstract class AbstractJob {}"),
  "src/Jobs/LogsProgress.php": php("namespace Acme\\Shop\\Jobs;", "trait LogsProgress {}"),
  "src/Jobs/Notifier.php": php("namespace Acme\\Shop\\Jobs;", "class Notifier {}"),
  "src/Jobs/Mailer.php": php("namespace Acme\\Shop\\Jobs;", "class Mailer {}"),
  "src/Contracts/Runnable.php": php("namespace Acme\\Shop\\Contracts;", "interface Runnable {}"),
  "src/Product/Syncer.php": php("namespace Acme\\Shop\\Product;", "", "/**", " * Class Syncer", " */", "class Syncer {}"),
  "src/Product/Helper.php": php("namespace Acme\\Shop\\Product;", "final class Helper {}"),
  "src/Value/Money.php": php("namespace Acme\\Shop\\Value;", "class Money {}"),
  "src/Value/Sku.php": php("namespace Acme\\Shop\\Value;", "enum Sku: string {}"),
  "src/Models/Order.php": php("namespace Acme\\Shop\\Models;", "class Order {}"),
  "src/Unused.php": php("namespace Acme\\Shop;", "class Unused {}"),
  "src/Support/functions.php": php("namespace Acme\\Shop\\Support;", "function tally() {}"),
};

test("use lines, aliases, groups, same-namespace and qualified names become arrows", () => {
  const { edges, log } = atlas(shop);
  const from = "src/Jobs/UpdateProducts.php";
  for (const to of [
    "src/Product/Syncer.php", // use
    "src/Product/Helper.php", // use ... as
    "src/Value/Money.php", "src/Value/Sku.php", // grouped use, one with an alias
    "src/Models/Order.php", // a name relative to an imported namespace
    "src/Unused.php", // imported but never named: the import is still real
    "src/Jobs/AbstractJob.php", // same namespace, no use line
    "src/Jobs/LogsProgress.php", // a trait pulled in inside the class body
    "src/Contracts/Runnable.php", // fully qualified
  ]) has(edges, `${from} -> ${to}`);
  assert.equal(edges.size, 9, [...edges].join(", ")); // not Notifier (a comment), Mailer (a string and a property), or the function file
  assert.match(log, /13 files \(13 php\)/);
});

test("the class docblock is the summary, without its 'Class Foo' label", () => {
  const { summary } = atlas({
    ...shop,
    "src/Cache.php": php("// phpcs:disable WordPress.Security.EscapeOutput", "namespace Acme\\Shop;", "", "/**", " * Interface Cache.", " *", " * Keeps slow lookups for an hour.", " */", "interface Cache {}"),
    "plugin.php": php("/**", " * Loads the plugin once WooCommerce is ready.", " *", " * @package Acme", " */", "", "if ( ! defined( 'ABSPATH' ) ) {", "	exit;", "}", "require_once __DIR__ . '/src/Unused.php';"),
    "shop.php": php("/**", " * Plugin Name: Acme Shop", " * Plugin URI: https://example.com/shop", " * Description: Sells Acme products from a WordPress site.", " * Version: 1.2.0", " */", "", "defined( 'ABSPATH' ) || exit;"),
  });
  assert.equal(summary["shop.php"], "Sells Acme products from a WordPress site.");
  assert.equal(summary["src/Jobs/UpdateProducts.php"], "Submits products in batches.");
  assert.equal(summary["src/Jobs/AbstractJob.php"], "Base class for a background job.");
  assert.equal(summary["src/Product/Syncer.php"], ""); // only the label
  assert.equal(summary["src/Cache.php"], "Keeps slow lookups for an hour.");
  assert.equal(summary["plugin.php"], "Loads the plugin once WooCommerce is ready.");
});

test("outside classes are named as the code writes them", () => {
  const { edges } = atlas(shop, { children: [{ id: "outside", kind: "outside", name: "Outside", children: [
    { id: "stripe", kind: "external", name: "Stripe", detect: { packages: ["Stripe\\**"], label: "API" } },
    { id: "wp", kind: "external", name: "WordPress", detect: { packages: ["WP_*"] } },
    { id: "php", kind: "external", name: "PHP functions", detect: { packages: ["strlen", "Acme\\**"] } },
  ] }] });
  has(edges, "src/Jobs/UpdateProducts.php -> stripe"); // use Stripe\Charge;
  has(edges, "src/Jobs/UpdateProducts.php -> wp"); // new \WP_Error(
  assert.ok(![...edges].some((e) => e.endsWith("-> php")), [...edges].join(", ")); // \strlen( is a call; Acme\... is the repo's own
});

test("classes without a namespace, require and include, and templates with HTML", () => {
  const { edges } = atlas({
    "plugin.php": php(
      "require_once __DIR__ . '/includes/class-wc-gateway.php';",
      "require_once plugin_dir_path( __FILE__ ) . 'includes/helpers.php';",
      "// include 'templates/missing.php';",
      "add_action( 'init', array( 'WC_Gateway', 'boot' ) );",
    ),
    "includes/class-wc-gateway.php": php("class WC_Gateway extends WC_Payment_Gateway {", "	public function render() {", "		include dirname( __FILE__ ) . '/templates/form.php';", "		return WC_Gateway_Api::charge();", "	}", "}"),
    "includes/class-wc-gateway-api.php": php("class WC_Gateway_Api {}"),
    "includes/helpers.php": php("function gateway_label() { return 'WC_Gateway_Api'; }"),
    "templates/form.php": "<p class=\"note\">Don't close this page.</p>\n<?php echo WC_Gateway_Api::label(); ?>\n<p>It's almost done: class WC_Gateway is loading.</p>\n<?php if ( $x ) : ?>\n<b><?= WC_Gateway::NAME ?></b>\n<?php endif;\n",
    "templates/plain.php": "<p>class WC_Gateway_Api, in a file with no PHP at all</p>\n",
  });
  has(edges, "plugin.php -> includes/class-wc-gateway.php"); // require_once __DIR__ . '/…'
  has(edges, "plugin.php -> includes/helpers.php");
  has(edges, "includes/class-wc-gateway.php -> includes/class-wc-gateway-api.php"); // a bare class name
  has(edges, "includes/class-wc-gateway.php -> templates/form.php"); // found in a folder above the including file
  has(edges, "templates/form.php -> includes/class-wc-gateway-api.php"); // the apostrophes in the HTML open no string
  has(edges, "templates/form.php -> includes/class-wc-gateway.php");
  assert.equal(edges.size, 6, [...edges].join(", "));
});

const outside = (id, ...packages) => ({ id, kind: "external", name: id, detect: { packages } });
const outsideOf = (...children) => ({ children: [{ id: "outside", kind: "outside", name: "Outside", children }] });

test("an outside class is found without a leading backslash, where the code can only mean a class", () => {
  const { edges, log } = atlas({
    "new.php": php("$e = new WP_Error( 'x' );"),
    "extends.php": php("class Gateway extends WC_Payment_Gateway {}"),
    "implements.php": php("class Both implements Countable, WC_Logger_Interface {}"),
    "instanceof.php": php("$ok = $e ? $e instanceof WP_Error : false;"),
    "static.php": php("WC_Admin_Settings::save();"),
    "typed.php": php("function total( ?WC_Order $order, int $n = 1 ) {}"),
    "returned.php": php("function order( $id ): ?WC_Order { return null; }"),
    "declared.php": php("interface Orders { public function get( array $ids = array() ): WC_Order; }"),
    "caught.php": php("try { run(); } catch ( LogicException | WC_Data_Exception $e ) {}"),
    "namespaced.php": php("namespace Acme;", "$e = new WP_Error( 'x' );"),
    // Constants, functions, variables and keywords are not classes.
    "nothing.php": php("if ( WP_DEBUG && WP_Filesystem() ) { echo $WP_Error; return ready() ? mode() : WC_VERSION; }", "function WC_Boot() { static $n; return self::class; }", "const WC_MODE = 'live';"),
  }, outsideOf(outside("wp", "WP_*"), outside("wc", "WC_*"), outside("words", "self", "static", "int", "echo", "return")));
  for (const f of ["new", "instanceof", "namespaced"]) has(edges, `${f}.php -> wp`);
  for (const f of ["extends", "implements", "static", "typed", "returned", "declared", "caught"]) has(edges, `${f}.php -> wc`);
  assert.equal(edges.size, 10, [...edges].join(", "));
  assert.match(log, /"words" is never used/);
  assert.doesNotMatch(log, /"w[pc]" is never used/);
});

test("class names ignore case, but a constant in capitals is not the class", () => {
  const { edges } = atlas({
    "helper.php": php("class Shop_Helper {}"),
    "page.php": php("$h = new shop_helper();"),
    "src/Order.php": php("namespace App\\Models;", "class Order {}"),
    "src/Cart.php": php("NAMESPACE App;", "Use App\\models\\order;", "Class Cart {}"),
    "src/Report.php": php("namespace App;", "use App\\Models as Data;", "class Report { function run( data\\ORDER $o ) {} }"),
    "src/Kinds.php": php("namespace App\\Models;", "const ORDER = 'order';", "enum Kind { case Order; }", "return [ ORDER => 1 ];"),
    "src/wp.php": php("$e = new wp_error();"),
  }, outsideOf(outside("wp", "wp_error"))); // an outside class keeps the spelling of the code
  has(edges, "page.php -> helper.php");
  has(edges, "src/Cart.php -> src/Order.php");
  has(edges, "src/Report.php -> src/Order.php");
  has(edges, "src/wp.php -> wp");
  assert.equal(edges.size, 4, [...edges].join(", "));
});

test("a function, method, call or named argument with a class's name is not that class", () => {
  const { edges } = atlas({
    "src/Tool.php": php("namespace App\\Lib;", "class Tool {}"),
    "src/Method.php": php("namespace App\\Lib;", "class Fmt { public function Tool() {} public function &tool2() {} }"),
    "src/Call.php": php("namespace App\\Lib;", "Tool(); \\App\\Lib\\Tool( 1 );"),
    "src/Named.php": php("namespace App\\Lib;", "run( Tool: 1 );"),
    "src/Made.php": php("namespace App\\Lib;", "$t = $x ? new Tool( 1 ) : null;"),
    "src/Ternary.php": php("namespace App\\Lib;", "$t = $x ? $x instanceof Tool : Tool::make();"),
    "src/Attribute.php": php("namespace App\\Lib;", "#[Other( [ 1, 2 ] ), Tool( 'x' )]", "class Marked {}"),
    "src/AfterAttribute.php": php("namespace App\\Lib;", "#[Other( Tool( 1 ) )]", "function marked() { Tool( 1 ); }"),
  });
  assert.deepEqual([...edges].sort(), ["src/Attribute.php -> src/Tool.php", "src/Made.php -> src/Tool.php", "src/Ternary.php -> src/Tool.php"]);
});

test("each namespace block has its own name, imports and classes", () => {
  const lib = {
    "lib/Tool.php": php("namespace App\\Lib;", "class Tool {}"),
    "lib/Other.php": php("namespace App\\Lib;", "class Other {}"),
    "useA.php": php("new \\App\\One\\A();"),
    "useB.php": php("new \\App\\Two\\B();"),
    "notB.php": php("new \\App\\One\\B();"),
    "useC.php": php("new C();"),
  };
  const braced = atlas({ ...lib, "both.php": php(
    "namespace App\\One { use App\\Lib\\Tool; class A { function a() { new Tool(); } } }",
    "namespace App\\Two { use App\\Lib\\Other; class B { function b() { return new Other(); } } }",
    "namespace { class C { function c() { return new namespace\\Missing(); } } }",
  ) });
  const plain = atlas({ ...lib, "both.php": php("namespace App\\One;", "use App\\Lib\\Tool;", "class A {}", "namespace App\\Two;", "use App\\Lib\\Other as Tool;", "class B extends Tool {}") });
  for (const { edges } of [braced, plain]) for (const e of ["both.php -> lib/Tool.php", "both.php -> lib/Other.php", "useA.php -> both.php", "useB.php -> both.php"]) has(edges, e);
  has(braced.edges, "useC.php -> both.php");
  assert.equal(braced.edges.size, 5, [...braced.edges].join(", "));
  assert.equal(plain.edges.size, 4, [...plain.edges].join(", "));
});

test("an open tag in capitals is still PHP", () => {
  const { edges, summary } = atlas({
    "a.php": "<?PHP\n/** Charges the card on file. */\nclass A extends B {}\n",
    "b.php": "<p>It's here</p>\n<?PHP class B {} ?>\n<p>Don't</p>\n<?Php new C();\n",
    "c.php": php("class C {}"),
  });
  assert.deepEqual([...edges].sort(), ["a.php -> b.php", "b.php -> c.php"]);
  assert.equal(summary["a.php"], "Charges the card on file.");
});

test("the direct-access guard never shows up in a summary", () => {
  const guards = [
    "defined( 'ABSPATH' ) || exit; // Exit if accessed directly.",
    "defined( 'ABSPATH' ) || exit; # Exit if accessed directly.",
    "defined( 'ABSPATH' ) || exit; /* Exit if accessed directly. */",
    "if ( ! defined( 'ABSPATH' ) ) exit;",
    "if ( ! defined( 'ABSPATH' ) ) exit; // Exit if accessed directly.",
    "if ( ! defined( 'ABSPATH' ) )\n\tdie( 'No direct access.' );",
    "if ( ! defined( 'ABSPATH' ) ) {\n\texit; // Exit if accessed directly.\n}",
    "if ( ! defined( 'ABSPATH' ) ) { exit; } // Exit if accessed directly.",
    "// Exit if accessed directly.\nif ( ! defined( 'ABSPATH' ) ) {\n\texit;\n}",
    "! defined( 'ABSPATH' ) && exit;",
  ];
  const { summary } = atlas(Object.fromEntries(guards.map((g, i) => [`g${i}.php`, php(g, "", "/** Sends the order emails. */", "class Mail {}")])));
  guards.forEach((g, i) => assert.equal(summary[`g${i}.php`], "Sends the order emails.", g));
  const { summary: bare } = atlas({ "a.php": php(guards[0], "run();"), "b.php": php("// Loads the order emails at boot.", guards[3], "run();") });
  assert.equal(bare["a.php"], "");
  assert.equal(bare["b.php"], "Loads the order emails at boot."); // a real comment above the guard stays
});

test("an attribute is not a summary, and the docblock around it still is", () => {
  const { summary } = atlas({
    "Order.php": php("namespace App\\Entity;", "use Doctrine\\ORM\\Mapping as ORM;", "#[ORM\\Entity(repositoryClass: OrderRepository::class)]", "class Order {}"),
    "Table.php": php("#[ORM\\Table(", "	name: 'a]b',", "	indexes: [ new ORM\\Index( columns: [ 'id' ] ) ],", ")] #[Final_]", "/** Holds the order lines. */", "class Table {}"),
    "Above.php": php("/** Lists the open orders. */", "#[Route( '/orders' )]", "class Above {}"),
    "Hash.php": php("# Ships the paid orders.", "#[Route( '/ship' )]", "class Hash {}"),
  });
  assert.equal(summary["Order.php"], "");
  assert.equal(summary["Table.php"], "Holds the order lines.");
  assert.equal(summary["Above.php"], "Lists the open orders.");
  assert.equal(summary["Hash.php"], "Ships the paid orders.");
});

test("a leading backslash doesn't turn a constant or a function into a class", () => {
  const ns = "namespace Acme;";
  const { edges } = atlas({
    "constant.php": php(ns, "if ( \\WP_DEBUG ) { echo \\WC_VERSION; }"),
    "function.php": php(ns, "\\Stripe\\boot(); return \\Stripe\\MODE;"),
    "new.php": php(ns, "throw new \\WP_Error();"),
    "typed.php": php(ns, "function f( ?\\WP_Post $p ): int|\\WC_Order { return 1; }"),
    "extends.php": php(ns, "class A extends \\Stripe\\Charge implements \\Countable, \\WC_Logger { use \\WP_Trait; }"),
    "src/Order.php": php("namespace Acme\\Models;", "class Order {}"),
    "own.php": php(ns, "return \\Acme\\Models\\ORDER;"),
  }, outsideOf(outside("wp", "WP_*"), outside("wc", "WC_*"), outside("stripe", "Stripe\\**")));
  assert.deepEqual([...edges].sort(), ["extends.php -> stripe", "extends.php -> wc", "extends.php -> wp", "new.php -> wp", "typed.php -> wc", "typed.php -> wp"]);
});
