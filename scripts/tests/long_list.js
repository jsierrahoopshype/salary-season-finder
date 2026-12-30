/* The results list in a real browser at 390px: every result is in the page,
 * 50 show at first, the search reaches a hidden one, and Back from a player's
 * page returns to the same rows at the same place.
 *
 * Usage: node scripts/tests/long_list.js   (needs Playwright)
 */
"use strict";

const fs = require("fs");
const http = require("http");
const path = require("path");
const { chromium } = require("playwright");

const REPO = path.join(__dirname, "..", "..");
const TYPES = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".json": "application/json" };
let failed = 0;
function ok(name, pass, detail) {
  console.log((pass ? "ok    " : "FAIL  ") + name + (pass ? "" : "  " + detail));
  if (!pass) failed++;
}

(async () => {
  const server = http.createServer((req, res) => {
    let file = path.join(REPO, decodeURIComponent(req.url.split("?")[0]));
    if (file.startsWith(REPO) && fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, "index.html");
    if (!file.startsWith(REPO) || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" });
    res.end(fs.readFileSync(file));
  });
  await new Promise((done) => server.listen(0, done));
  const base = "http://localhost:" + server.address().port;
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  // a player link is absolute on hoopsmatic.com: answer it with a stand-in page
  await page.route(/^https:/, (route) => route.request().isNavigationRequest()
    ? route.fulfill({ contentType: "text/html", body: "<h1>player page</h1>" }) : route.abort());
  await page.goto(base + "/");
  await page.waitForSelector("#tableBody tr", { state: "attached" });
  const list = () => page.evaluate(() => {
    const rows = [...document.querySelectorAll("#tableBody tr")];
    return { all: rows.length, shown: rows.filter((r) => !r.hidden).length, last: rows[rows.length - 1].querySelector(".player-name").textContent,
      total: Number(document.getElementById("resultsCount").textContent.replace(/\D/g, "")), y: Math.round(scrollY),
      button: document.getElementById("moreRows").textContent, open: rows.filter((r) => r.classList.contains("open")).length };
  });
  let now = await list();
  ok("every result is in the page", now.all === now.total && now.all > 400, JSON.stringify(now));
  ok("50 show, and the button says how many there are", now.shown === 50 && now.button === "Show 50 more of " + now.all.toLocaleString("en-US"), JSON.stringify(now));
  await page.click("#showResultsBtn");
  await page.waitForTimeout(400);
  await page.selectOption("#sortBy", "age");
  await page.click("#moreRows");
  await page.locator(".row-more button").nth(70).click();
  const before = await list();
  ok("one tap opens 50 more, one tap opens a row", before.shown === 100 && before.open === 1, JSON.stringify(before));
  ok("an open row shows its other stats", await page.locator("#tableBody tr").nth(70).locator(".col-gp").isVisible(), "gp");
  await page.locator("a.player-page-link").nth(71).click();
  await page.waitForSelector("text=player page");
  await page.goBack();
  await page.waitForSelector("#tableBody tr", { state: "attached" });
  await page.waitForTimeout(500);
  const after = await list();
  ok("Back: same rows, same order, same place", after.shown === 100 && after.open === 1 && after.last === before.last && after.y > 1000, JSON.stringify([before, after]));
  ok("no sideways scrolling", await page.evaluate(() => document.documentElement.scrollWidth) === 390, "wider than the window");
  await page.goto(base + "/#season_from=2026-27");
  await page.reload();
  await page.waitForSelector("#tableBody tr", { state: "attached" });
  now = await list();
  await page.fill("#playerSearch", now.last);
  await page.waitForTimeout(700);
  ok("the search finds a player whose row was hidden", (await page.textContent("#playerView")).includes(now.last) ||
    (await list()).last === now.last, now.last);
  await browser.close();
  server.close();
  process.exit(failed ? 1 : 0);
})();
