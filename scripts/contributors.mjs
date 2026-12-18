#!/usr/bin/env node
// Writes the README's contributors section from the repo's merged pull requests: everyone whose PR was merged, with
// their avatar and the PRs that went in. The maintainer and bots are left out.
//
//   gh pr list --state merged --limit 1000 --json number,title,author,mergedAt | node scripts/contributors.mjs [README.md]
//
// Run by .github/workflows/contributors.yml after each merge. The section sits between the two markers below; the
// rest of the README is never touched.
import fs from "node:fs";

const START = "<!-- contributors:start -->", END = "<!-- contributors:end -->";
const readme = process.argv[2] || "README.md";
const repo = process.env.GITHUB_REPOSITORY || "papapitufo/atlas";
const owner = (process.env.MAINTAINER || repo.split("/")[0]).toLowerCase();

const prs = JSON.parse(fs.readFileSync(0, "utf8"));
const people = new Map();
for (const pr of prs.sort((a, b) => a.number - b.number)) {
  const login = pr.author?.login;
  if (!login || pr.author.is_bot || /^app\/|\[bot\]$/.test(login) || login.toLowerCase() === owner) continue;
  const p = people.get(login) || people.set(login, { login, prs: [], first: pr.mergedAt }).get(login);
  p.prs.push(pr);
}
// first merged contribution first, so a new contributor joins at the end
const list = [...people.values()].sort((a, b) => String(a.first).localeCompare(String(b.first)));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const url = (l) => `https://github.com/${encodeURIComponent(l)}`;

const avatars = list.map((p) => `<a href="${url(p.login)}" title="${esc(p.login)}"><img src="${url(p.login)}.png?size=96" width="48" height="48" alt="${esc(p.login)}"></a>`).join("\n");
const lines = list.map((p) => `- [@${p.login}](${url(p.login)}): ${p.prs.map((pr) => `[#${pr.number}](https://github.com/${repo}/pull/${pr.number}) ${esc(pr.title.replace(/[[\]]/g, ""))}`).join(" · ")}`).join("\n");
const section = `${START}\n${list.length ? `Thank you to everyone whose pull request made it in:\n\n<p>\n${avatars}\n</p>\n\n${lines}` : "No outside contributions yet: yours could be the first."}\n${END}`;

const text = fs.readFileSync(readme, "utf8");
const a = text.indexOf(START), b = text.indexOf(END);
if (a < 0 || b < a) { console.error(`${readme} has no ${START} … ${END} section`); process.exit(1); }
const next = text.slice(0, a) + section + text.slice(b + END.length);
if (next === text) { console.log("contributors: unchanged"); process.exit(0); }
fs.writeFileSync(readme, next);
console.log(`contributors: ${list.length} people, ${list.reduce((n, p) => n + p.prs.length, 0)} merged PRs`);
