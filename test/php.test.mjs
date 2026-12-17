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
