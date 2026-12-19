// Records the README screenshots and GIFs from a built demo atlas, in headless Chrome.
// Needs: npm i puppeteer-core, ffmpeg. Usage: node demo/capture.mjs <dir with atlas.html> <out dir> [scene,...]

import puppeteer from "puppeteer-core";
import http from "node:http";
import { readFileSync, mkdirSync } from "node:fs";
import { join, extname } from "node:path";

const ROOT = process.argv[2], OUT = process.argv[3], ONLY = process.argv[4];
mkdirSync(OUT, { recursive: true });
const server = http.createServer((q, r) => {
  const p = q.url === "/" ? "atlas.html" : decodeURIComponent(q.url.slice(1));
  let b; try { b = readFileSync(join(ROOT, p)); } catch { r.writeHead(404); return r.end(); }
  r.writeHead(200, { "content-type": extname(p) === ".json" ? "application/json" : "text/html" }); r.end(b);
  return;
  try {}
  catch { r.writeHead(404); r.end(); }
}).listen(0);
const URL = `http://127.0.0.1:${server.address().port}/`;

const browser = await puppeteer.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  headless: true, args: ["--force-dark-mode", "--hide-scrollbars"] });
const W = 1280, Hh = 760;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fresh() {
  const page = await browser.newPage();
  await page.setViewport({ width: W, height: Hh, deviceScaleFactor: 2 });
  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
  await page.goto(URL, { waitUntil: "networkidle0" });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: "networkidle0" });
  await sleep(1500);
  return page;
}
const center = async (page, id) => page.evaluate((id) => {
  const el = document.querySelector(`.n[data-id="${CSS.escape(id)}"]`); if (!el) return null;
  const r = el.getBoundingClientRect(); return { x: r.x + Math.min(r.width / 2, 80), y: r.y + Math.min(r.height / 2, 18) };
}, id);
async function dbl(page, id, wait = 1300) {
  const c = await center(page, id); if (!c) throw new Error("no box " + id + " — visible: " + (await page.$$eval(".n", (a) => a.map((e) => e.dataset.id).join(" "))));
  await page.mouse.move(c.x, c.y, { steps: 8 }); await sleep(250);
  await page.mouse.click(c.x, c.y, { count: 2, clickCount: 2 }); await sleep(wait);
}
async function hover(page, id, wait = 1200) { const c = await center(page, id); await page.mouse.move(c.x, c.y, { steps: 10 }); await sleep(wait); }
const click = async (page, sel, wait = 1000) => { await page.click(sel); await sleep(wait); };
const shot = async (page, name) => { await page.mouse.move(W - 5, 120); await sleep(700); return page.screenshot({ path: join(OUT, name + ".png") }); };
const tick = async (page, text) => page.$$eval("#ticks button", (a, t) => +a.find((b) => b.getAttribute("aria-label").startsWith(t)).dataset.i, text);
async function clickTick(page, i, wait = 1200) {
  const r = await page.$eval(`#ticks button[data-i="${i}"]`, (b) => { const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  await page.mouse.move(r.x, r.y, { steps: 10 }); await sleep(300); await page.mouse.click(r.x, r.y); await sleep(wait); return r;
}
async function record(page, name, fn) {
  const rec = await page.screencast({ path: join(OUT, name + ".webm") });
  await sleep(400); await fn(); await sleep(600); await rec.stop();
}

const scenes = {
  async overview() {
    const page = await fresh();
    await shot(page, "01-top");
    await record(page, "drill", async () => {
      await hover(page, "shelf", 1400);
      await dbl(page, "shelf", 1600);
      await hover(page, "server", 1200);
      await dbl(page, "server", 1600);
      await hover(page, "srv-loans", 1400);
      await dbl(page, "srv-loans", 1600);
      await page.keyboard.press("f"); await sleep(1400);
    });
    await shot(page, "02-open");
    await page.close();
  },
  async tables() {
    const page = await fresh();
    await dbl(page, "shelf", 1500); await dbl(page, "db", 1500);
    await dbl(page, "t:loans", 1400);
    await page.keyboard.press("f"); await sleep(1300);
    await click(page, ".n[data-id='t:loans']", 900);
    await shot(page, "03-tables");
    await page.close();
  },
  async history() {
    const page = await fresh();
    const i = await tick(page, "Yearly membership");
    await record(page, "history", async () => {
      await clickTick(page, i, 1600);
      await click(page, "#openChg", 2200);
      await dbl(page, "f:app/api/stripe/route.ts", 2600);
      await click(page, "#diffX", 800);
    });
    await shot(page, "04-commit");
    await page.close();
    const p2 = await fresh();
    const a = await tick(p2, "Admin: reports"), b = await tick(p2, "Fix: reminders");
    const ra = await p2.$eval(`#ticks button[data-i="${a}"]`, (x) => { const r = x.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    const rb = await p2.$eval(`#ticks button[data-i="${b}"]`, (x) => { const r = x.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    await p2.mouse.move(ra.x, ra.y); await p2.mouse.down(); await p2.mouse.move(rb.x, rb.y, { steps: 12 }); await p2.mouse.up(); await sleep(1200);
    await dbl(p2, "shelf", 1800);
    await p2.keyboard.press("f"); await sleep(1300);
    await shot(p2, "05-range");
    await click(p2, "#openChg", 2200);
    await dbl(p2, "f:lib/loans/request.ts", 1800);
    await shot(p2, "06-diff");
    await p2.close();
  },
  async menu() {
    const page = await fresh();
    await dbl(page, "shelf", 1500);
    const c = await center(page, "server");
    await page.mouse.click(c.x, c.y, { button: "right" }); await sleep(800);
    await shot(page, "07-menu");
    await page.close();
  },
  // The flow scenes need the example flow built first (see "Try it on the demo" in the README). The README's GIF:
  //   ffmpeg -i <out>/flow.webm -vf "fps=12,scale=1100:-1:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4" docs/flow.gif
  async flow() {
    const page = await browser.newPage();
    await page.setViewport({ width: 1760, height: 1080, deviceScaleFactor: 1 }); // wide enough for the graph beside the panel
    await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
    await pointer(page);
    await page.goto(URL + "flows/borrow/index.html", { waitUntil: "networkidle0" });
    await page.evaluate(() => localStorage.clear()); await page.reload({ waitUntil: "networkidle0" }); await sleep(1500);
    const at = (sel) => page.$eval(sel, (e) => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    const go = async (sel, wait) => { const p = await at(sel); await page.mouse.move(p.x, p.y, { steps: 20 }); await sleep(300); await page.mouse.click(p.x, p.y); await sleep(wait); };
    await page.mouse.move(900, 300);
    await record(page, "flow", async () => {
      await sleep(800);
      await go('.edge[data-i="0"] .chip', 1600);                 // step 1 and its payload
      for (let i = 0; i < 10; i++) { await page.keyboard.press("ArrowRight"); await sleep(1100); } // → through the steps
      await go('.node[data-k="borrow"]', 1300);                  // the decision box: what it does, its code
      await go("#body details summary", 2600);
    });
    await page.close();
  },
  async flowtag() {
    const page = await fresh();
    await dbl(page, "shelf", 1500);
    await page.keyboard.press("f"); await sleep(1300);
    // Website, Server and Database carry the borrow flow. Open the menu from Server's lower-left corner, so it drops
    // below the row of boxes instead of covering their badges.
    const r = await page.$eval('.n[data-id="server"]', (e) => { const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, b: b.bottom }; });
    await page.mouse.click(r.x + 24, r.b - 10, { button: "right" }); await sleep(800);
    const s = await page.$eval('.n[data-id="shelf"]', (e) => { const b = e.getBoundingClientRect(); return { y: b.y, b: b.bottom }; });
    await page.screenshot({ path: join(OUT, "08-flow-badge.png"), clip: { x: 0, y: s.y - 40, width: W, height: s.b - s.y + 190 } });
    await page.close();
  },
};
// A visible pointer and click ripple for recordings (headless Chrome draws none)
async function pointer(page) {
  await page.evaluateOnNewDocument(() => addEventListener("DOMContentLoaded", () => {
    const c = document.createElement("div");
    c.innerHTML = '<svg width="26" height="30" viewBox="0 0 26 30"><path d="M3 2 L3 24 L9 18.5 L13 27.5 L17 25.8 L13 17 L21 17 Z" fill="#fff" stroke="#111" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    Object.assign(c.style, { position: "fixed", left: "0", top: "0", zIndex: 99999, pointerEvents: "none", transform: "translate(-200px,-200px)" });
    document.body.appendChild(c);
    addEventListener("mousemove", (e) => (c.style.transform = `translate(${e.clientX - 3}px,${e.clientY - 2}px)`), true);
    addEventListener("mousedown", (e) => {
      const r = document.createElement("div");
      Object.assign(r.style, { position: "fixed", left: e.clientX - 18 + "px", top: e.clientY - 18 + "px", width: "36px", height: "36px", borderRadius: "50%", border: "2px solid #7fd3ff", zIndex: 99998, pointerEvents: "none", transition: "transform .45s ease-out, opacity .45s ease-out", transform: "scale(.3)" });
      document.body.appendChild(r); requestAnimationFrame(() => { r.style.transform = "scale(1.3)"; r.style.opacity = "0"; }); setTimeout(() => r.remove(), 500);
    }, true);
  }));
}
for (const [k, f] of Object.entries(scenes)) if (!ONLY || ONLY.split(",").includes(k)) { await f(); console.log("done", k); }
await browser.close(); server.close();
