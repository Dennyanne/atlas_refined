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
