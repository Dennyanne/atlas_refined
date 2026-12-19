// Elixir: module names resolve through aliases to the file that defines them; Ecto schemas and migrations are tables.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const build = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "skills", "atlas", "build.mjs");

function buildOf(tree, root = { id: "world", name: "World", children: [{ id: "all", name: "All", paths: ["**"] }] }) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-ex-"));
  for (const [f, text] of Object.entries(tree)) {
    fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true });
    fs.writeFileSync(path.join(repo, f), text);
  }
  fs.mkdirSync(path.join(repo, ".atlas"));
  fs.writeFileSync(path.join(repo, ".atlas", "model.json"), JSON.stringify({ name: "ex", root }));
  const r = spawnSync(process.execPath, [build, path.join(repo, ".atlas", "model.json"), "--no-history", "--no-source", "--out", path.join(repo, "out.html")], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const data = JSON.parse(fs.readFileSync(path.join(repo, "out.html"), "utf8").match(/const DATA=(.*?)<\/script>/s)[1].trim().replace(/;$/, ""));
  fs.rmSync(repo, { recursive: true, force: true });
  return data;
}
const edgesOf = (tree) => new Set(buildOf(tree).edges.map((e) => `${e.s.replace(/^f:/, "")} -> ${e.t.replace(/^f:/, "")}`));

test("alias, multi-alias, as:, structs and remote calls each make an arrow", () => {
  const edges = edgesOf({
    "lib/app/rosters.ex": [
      "defmodule App.Rosters do",
      "  alias App.Teams.{Team, Coach}",
      "  alias App.Repo, as: R",
      "  import App.Query",
      "  def list(%Team{} = t), do: R.all(Coach.for(t))",
      "  def kids, do: App.Students.all() |> Enum.map(& &1)",
      "end",
    ].join("\n"),
    "lib/app/teams/team.ex": "defmodule App.Teams.Team do\nend\n",
    "lib/app/teams/coach.ex": "defmodule App.Teams.Coach do\nend\n",
    "lib/app/repo.ex": "defmodule App.Repo do\nend\n",
    "lib/app/query.ex": "defmodule App.Query do\nend\n",
    "lib/app/students.ex": "defmodule App.Students do\nend\n",
  });
  for (const t of ["teams/team", "teams/coach", "repo", "query", "students"]) assert.ok(edges.has(`lib/app/rosters.ex -> lib/app/${t}.ex`), `${t}: ${[...edges]}`);
});

test("the prefix of a multi-alias is not a use of that module", () => {
  const edges = edgesOf({
    "lib/app/rosters.ex": "defmodule App.Rosters do\n  alias App.Teams.{Team}\n  def x, do: Team\nend\n",
    "lib/app/teams.ex": "defmodule App.Teams do\nend\n",
    "lib/app/teams/team.ex": "defmodule App.Teams.Team do\nend\n",
  });
  assert.ok(edges.has("lib/app/rosters.ex -> lib/app/teams/team.ex"), [...edges].join(", "));
  assert.ok(!edges.has("lib/app/rosters.ex -> lib/app/teams.ex"), [...edges].join(", "));
});

test("module names in strings, docs and comments make no arrow", () => {
  const edges = edgesOf({
    "lib/app/flash.ex": [
      "defmodule App.Flash do",
      '  @moduledoc """',
      "  Wraps App.Mailer for the coach.",
      '  """',
      "  alias App.Teams.Team",
      "  # App.Payments is not used here",
      '  def saved, do: "Team saved for #{App.Clock.now()}"',
      "end",
    ].join("\n"),
    "lib/app/mailer.ex": "defmodule App.Mailer do\nend\n",
    "lib/app/payments.ex": "defmodule App.Payments do\nend\n",
    "lib/app/clock.ex": "defmodule App.Clock do\nend\n",
    "lib/app/teams/team.ex": "defmodule App.Teams.Team do\nend\n",
  });
  assert.ok(!edges.has("lib/app/flash.ex -> lib/app/mailer.ex"), [...edges].join(", "));
  assert.ok(!edges.has("lib/app/flash.ex -> lib/app/payments.ex"), [...edges].join(", "));
  assert.ok(edges.has("lib/app/flash.ex -> lib/app/clock.ex"), "interpolated code still counts");
  // the alias is unused in code but the compiler would warn, so it is still a real arrow
  assert.ok(edges.has("lib/app/flash.ex -> lib/app/teams/team.ex"));
});

test("an unknown module under a known root does not fall back to the root file", () => {
  const edges = edgesOf({
    "lib/app.ex": "defmodule App do\nend\n",
    "lib/app/web.ex": "defmodule App.Web do\n  def x, do: App.Generated.run()\nend\n",
  });
  assert.ok(!edges.has("lib/app/web.ex -> lib/app.ex"), [...edges].join(", "));
});

test("HEEx: remote component tags and {code} make arrows, markup words and comments do not", () => {
  const edges = edgesOf({
    "lib/app_web/live/team_live.ex": [
      "defmodule AppWeb.TeamLive do",
      "  def render(assigns) do",
      '    ~H"""',
      "    <%!-- AppWeb.Old.card is gone --%>",
      "    <AppWeb.Nav.bar title=\"Team\" />",
      "    <p>Coach {AppWeb.Format.name(@coach)}</p>",
      '    """',
      "  end",
      "end",
    ].join("\n"),
    "lib/app_web/nav.ex": "defmodule AppWeb.Nav do\nend\n",
    "lib/app_web/format.ex": "defmodule AppWeb.Format do\nend\n",
    "lib/app_web/old.ex": "defmodule AppWeb.Old do\nend\n",
    "lib/app/teams/team.ex": "defmodule Team do\nend\n",
  });
  assert.ok(edges.has("lib/app_web/live/team_live.ex -> lib/app_web/nav.ex"), [...edges].join(", "));
  assert.ok(edges.has("lib/app_web/live/team_live.ex -> lib/app_web/format.ex"));
  assert.ok(!edges.has("lib/app_web/live/team_live.ex -> lib/app_web/old.ex"));
  assert.ok(!edges.has("lib/app_web/live/team_live.ex -> lib/app/teams/team.ex"));
});

test("a module links to its colocated template and to embedded templates", () => {
  const edges = edgesOf({
    "lib/app_web/live/roster_live.ex": "defmodule AppWeb.RosterLive do\nend\n",
    "lib/app_web/live/roster_live.html.heex": "<AppWeb.Nav.bar />\n",
    "lib/app_web/nav.ex": "defmodule AppWeb.Nav do\nend\n",
    "lib/app_web/controllers/page_html.ex": 'defmodule AppWeb.PageHTML do\n  embed_templates "page_html/*"\nend\n',
    "lib/app_web/controllers/page_html/home.html.heex": "<p>Hi</p>\n",
  });
  assert.ok(edges.has("lib/app_web/live/roster_live.ex -> lib/app_web/live/roster_live.html.heex"), [...edges].join(", "));
  assert.ok(edges.has("lib/app_web/live/roster_live.html.heex -> lib/app_web/nav.ex"));
  assert.ok(edges.has("lib/app_web/controllers/page_html.ex -> lib/app_web/controllers/page_html/home.html.heex"));
});

const dbModel = { id: "world", name: "World", children: [
  { id: "server", name: "Server", paths: ["lib/app/rosters.ex"] },
  { id: "db", kind: "datastore", tables: true, name: "Database", paths: ["lib/app/**", "priv/**"] },
] };

test("Ecto schemas and migrations become tables with foreign keys, and code that names a schema uses its table", () => {
  const data = buildOf({
    "lib/app/teams/team.ex": [
      "defmodule App.Teams.Team do",
      "  use Ecto.Schema",
      '  schema "teams" do',
      "    field :name, :string",
      "    field :label, :string, virtual: true",
      "    timestamps()",
      "  end",
      "end",
    ].join("\n"),
    "lib/app/students/student.ex": [
      "defmodule App.Students.Student do",
      "  use Ecto.Schema",
      "  alias App.Teams.Team",
      "  @primary_key {:id, :binary_id, autogenerate: true}",
      '  schema "students" do',
      "    field :first_name, :string",
      "    belongs_to :team, Team",
      "  end",
      "end",
    ].join("\n"),
    "lib/app/rosters.ex": "defmodule App.Rosters do\n  alias App.Students.Student\n  def all, do: Student\nend\n",
    "priv/repo/migrations/20260101000000_create_teams.exs": [
      "defmodule App.Repo.Migrations.CreateTeams do",
      "  use Ecto.Migration",
      "  def change do",
      "    create table(:teams) do",
      "      add :name, :string",
      "      add :fax, :string",
      "    end",
      "    create table(:guardians) do",
      "      add :team_id, references(:teams, on_delete: :delete_all)",
      "    end",
      "  end",
      "end",
    ].join("\n"),
    "priv/repo/migrations/20260201000000_drop_fax.exs": [
      "defmodule App.Repo.Migrations.DropFax do",
      "  use Ecto.Migration",
      "  def up do",
      "    alter table(:teams) do",
      "      remove :fax",
      "    end",
      "  end",
      "  def down do",
      "    drop table(:guardians)",
      "  end",
      "end",
    ].join("\n"),
  }, dbModel);
  const tables = Object.fromEntries(data.nodes.filter((n) => n.kind === "table").map((n) => [n.name, n.columns.map((c) => c.n + (c.k ? ":" + c.k : ""))]));
  assert.deepEqual(Object.keys(tables).sort(), ["guardians", "students", "teams"]);
  assert.deepEqual(tables.teams.sort(), ["id:pk", "inserted_at", "name", "updated_at"]);
  assert.deepEqual(tables.students.sort(), ["first_name", "id:pk", "team_id:fk"]);
  const has = (s, t) => data.edges.some((e) => e.s === s && e.t === t);
  assert.ok(has("t:students", "t:teams"), "belongs_to is a foreign key");
  assert.ok(has("t:guardians", "t:teams"), "references() is a foreign key");
  assert.ok(has("f:lib/app/rosters.ex", "t:students"), "code that names the schema uses the table");
});

test("a file summary comes from its @moduledoc", () => {
  const data = buildOf({
    "lib/app/rosters.ex": 'defmodule App.Rosters do\n  @moduledoc """\n  Who plays on which team, by season.\n\n  More detail.\n  """\nend\n',
    "lib/app/clock.ex": 'defmodule App.Clock do\n  @moduledoc "The time in the org time zone."\nend\n',
  });
  const sum = Object.fromEntries(data.nodes.filter((n) => n.kind === "file").map((n) => [n.path, n.summary]));
  assert.equal(sum["lib/app/rosters.ex"], "Who plays on which team, by season.");
  assert.equal(sum["lib/app/clock.ex"], "The time in the org time zone.");
});

test("a field marked primary_key: true under @primary_key false is the key", () => {
  const data = buildOf({
    "lib/app/sports/sport.ex": [
      "defmodule App.Sports.Sport do",
      "  use Ecto.Schema",
      "  @primary_key false",
      '  schema "sports" do',
      "    field :code, :string, primary_key: true",
      "    field :name, :string",
      "  end",
      "end",
    ].join("\n"),
  }, dbModel);
  const sports = data.nodes.find((n) => n.kind === "table" && n.name === "sports");
  assert.deepEqual(sports.columns.map((c) => c.n + (c.k ? ":" + c.k : "")), ["code:pk", "name"]);
});

test("~ and letters at the end of a piece of code are not a sigil, and do not stop the build", () => {
  const edges = edgesOf({
    "lib/t.ex": 'defmodule T do\n  def f(x), do: "#{~~~x}"\n  def g, do: App.Repo.all()\nend\n',
    "lib/t.html.heex": "<p>{~~~x}</p>",
    "lib/app/repo.ex": "defmodule App.Repo do\nend\n",
    "lib/end.ex": "defmodule End do\n  def h(x), do: x ~~~x",
  });
  assert.ok(edges.has("lib/t.ex -> lib/app/repo.ex"), [...edges].join(", "));
});

test("defmodule in a @moduledoc, a string or a quote block defines nothing", () => {
  const edges = edgesOf({
    "lib/a_docs.ex": [
      "defmodule App.Docs do",
      '  @moduledoc """',
      "defmodule App.Repo do",
      "end",
      '"""',
      '  def s, do: "defmodule App.Repo do end"',
      "  defmacro __using__(_) do",
      "    quote do",
      "      defmodule App.Repo do",
      "      end",
      "    end",
      "  end",
      "end",
    ].join("\n"),
    "lib/z/repo.ex": "defmodule App.Repo do\nend\n",
    "lib/user.ex": "defmodule App.User do\n  def all, do: App.Repo.all()\nend\n",
  });
  assert.ok(edges.has("lib/user.ex -> lib/z/repo.ex"), [...edges].join(", "));
  assert.ok(!edges.has("lib/user.ex -> lib/a_docs.ex"), [...edges].join(", "));
});

test("a nested module is named after the module around it, not the first one in the file", () => {
  const data = buildOf({
    "lib/two.ex": [
      "defmodule A.One do",
      "end",
      "",
      "defmodule B.Two do",
      "  defmodule Inner do",
      "    use Ecto.Schema",
      '    schema "inners" do',
      "      field :name, :string",
      "    end",
      "  end",
      "end",
    ].join("\n"),
    "lib/thing.ex": [
      "defmodule App.Thing do",
      "  use Ecto.Schema",
      '  schema "things" do',
      "    belongs_to :inner, B.Two.Inner",
      "  end",
      "end",
    ].join("\n"),
  }, dbModel);
  assert.ok(data.edges.some((e) => e.s === "t:things" && e.t === "t:inners"), "belongs_to B.Two.Inner is a foreign key");
});

test("a .html.heex template expands names through its module's aliases", () => {
  const edges = edgesOf({
    "lib/w.ex": "defmodule W do\n  alias W.Nav\nend\n",
    "lib/w.html.heex": "<Nav.bar />",
    "lib/w/nav.ex": "defmodule W.Nav do\nend\n",
    "lib/v.ex": 'defmodule V do\n  alias W.Nav, as: Menu\n  embed_templates "v_html/*"\nend\n',
    "lib/v_html/page.html.heex": "<Menu.bar />",
  });
  assert.ok(edges.has("lib/w.html.heex -> lib/w/nav.ex"), [...edges].join(", "));
  assert.ok(edges.has("lib/v_html/page.html.heex -> lib/w/nav.ex"), [...edges].join(", "));
});

test("a local module under a package's root name does not hide the package", () => {
  const data = buildOf({
    "lib/pay.ex": "defmodule App.Pay do\n  def go, do: Stripe.Charge.create(%{})\nend\n",
    "test/support/stripe_mock.ex": "defmodule Stripe.Mock do\nend\n",
  }, { id: "world", name: "World", children: [
    { id: "all", name: "All", paths: ["**"] },
    { id: "stripe", kind: "external", name: "Stripe", detect: { packages: ["Stripe"] } },
  ] });
  assert.ok(data.edges.some((e) => e.s === "f:lib/pay.ex" && e.t === "stripe"), JSON.stringify(data.edges));
});

test("a migration whose create table(...) spans several lines keeps its columns", () => {
  const data = buildOf({
    "priv/repo/migrations/20260101000000_users.exs": [
      "defmodule App.Repo.Migrations.Users do",
      "  use Ecto.Migration",
      "  def change do",
      "    create table(:users,",
      "             primary_key: false",
      "           ) do",
      "      add :uuid, :binary_id, primary_key: true",
      "      add :email, :string",
      "    end",
      "  end",
      "end",
    ].join("\n"),
  }, dbModel);
  const users = data.nodes.find((n) => n.kind === "table" && n.name === "users");
  assert.deepEqual(users.columns.map((c) => c.n + (c.k ? ":" + c.k : "")), ["uuid:pk", "email"]);
});

test("timestamps() options rename or drop the columns, in schemas and migrations", () => {
  const data = buildOf({
    "lib/post.ex": [
      "defmodule App.Post do",
      "  use Ecto.Schema",
      '  schema "posts" do',
      "    field :title, :string",
      "    timestamps(inserted_at: :created_at, updated_at: false)",
      "  end",
      "end",
    ].join("\n"),
    "priv/repo/migrations/20260101000000_logs.exs": [
      "defmodule App.Repo.Migrations.Logs do",
      "  use Ecto.Migration",
      "  def change do",
      "    create table(:logs) do",
      "      timestamps(updated_at: :changed_at, type: :utc_datetime)",
      "    end",
      "  end",
      "end",
    ].join("\n"),
  }, dbModel);
  const cols = (name) => data.nodes.find((n) => n.kind === "table" && n.name === name).columns.map((c) => c.n);
  assert.deepEqual(cols("posts"), ["id", "title", "created_at"]);
  assert.deepEqual(cols("logs"), ["id", "inserted_at", "changed_at"]);
});

test("two schemas on one table: code naming either one uses the table", () => {
  const data = buildOf({
    "lib/user.ex": 'defmodule App.User do\n  use Ecto.Schema\n  schema "users" do\n    field :email, :string\n  end\nend\n',
    "lib/admin/user_view.ex": 'defmodule App.Admin.UserView do\n  use Ecto.Schema\n  schema "users" do\n    field :email, :string\n  end\nend\n',
    "lib/a.ex": "defmodule App.A do\n  def x, do: App.User\nend\n",
    "lib/b.ex": "defmodule App.B do\n  def x, do: App.Admin.UserView\nend\n",
    "lib/note.ex": 'defmodule App.Note do\n  use Ecto.Schema\n  schema "notes" do\n    belongs_to :user, App.Admin.UserView\n  end\nend\n',
  }, { id: "world", name: "World", children: [
    { id: "server", name: "Server", paths: ["lib/**"] },
    { id: "db", kind: "datastore", tables: true, name: "Database", paths: [] },
  ] });
  const has = (s, t) => data.edges.some((e) => e.s === s && e.t === t);
  assert.ok(has("f:lib/a.ex", "t:users"));
  assert.ok(has("f:lib/b.ex", "t:users"), "the second schema's users get the arrow too");
  assert.ok(has("f:lib/admin/user_view.ex", "t:users"), "the second schema maps the table");
  assert.ok(has("t:notes", "t:users"), "belongs_to the second schema is a foreign key");
});
