// End-to-end smoke test: serves the production build from a sub-folder (like any static host),
// opens a host screen and a phone, and plays a whole campaign. The phone claims a hero, votes in
// scenes and takes its own combat turns; the host's autopilot plays the other heroes.
// Rooms use BroadcastChannel here (both tabs share one browser), so no server is involved.
//
// With E2E_URL set, it plays against that server instead (see online.mjs), and the phone gets its
// own browser profile, so the game server is the only way the two can talk. E2E_ROOMS names the
// room kind the host screen must report (for example "Neon realtime").
//
// With E2E_DICE=1 (npm run test:e2e:dice), everyone rolls real dice: the phone turns on 🎲 Real
// dice and the host screen plays its heroes with real dice too, and both tap in what they "rolled"
// on the d20 pad whenever one comes up.
//
// Usage: npm run test:e2e   (set CHROME_PATH if Chrome is not in a standard location)
import { existsSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dist = path.join(root, "dist");
const shots = path.join(root, "tests/e2e/screenshots");
const BASE = "/play/"; // a sub-folder proves the build only uses relative URLs
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function chromePath() {
  const found = [
    process.env.CHROME_PATH,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ].find((p) => p && existsSync(p));
  if (!found) throw new Error("Chrome not found; set CHROME_PATH");
  return found;
}

function serve() {
  const server = createServer(async (req, res) => {
    const { pathname } = new URL(req.url, "http://localhost");
    if (!pathname.startsWith(BASE)) return res.writeHead(404).end();
    const file = path.join(
      dist,
      path.normalize(decodeURIComponent(pathname.slice(BASE.length)) || "index.html"),
    );
    if (!file.startsWith(dist)) return res.writeHead(403).end();
    try {
      const body = await readFile(file);
      res
        .writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" })
        .end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

/**
 * Counts a page's game-server traffic: /api/room calls by operation, and frames received on
 * Neon Realtime WebSockets. It shows which transport actually carried the game.
 */
async function traffic(page) {
  const t = { ops: {}, frames: 0 };
  page.on("request", (req) => {
    if (req.method() !== "POST" || !req.url().endsWith("/api/room")) return;
    try {
      const op = JSON.parse(req.postData() ?? "{}").op;
      t.ops[op] = (t.ops[op] ?? 0) + 1;
    } catch {}
  });
  const sockets = new Set();
  const cdp = await page.createCDPSession();
  await cdp.send("Network.enable");
  cdp.on("Network.webSocketCreated", ({ requestId, url }) => {
    if (/\.rt\..*neon\.tech/.test(url)) sockets.add(requestId);
  });
  cdp.on("Network.webSocketFrameReceived", ({ requestId }) => {
    if (sockets.has(requestId)) t.frames++;
  });
  return t;
}
const describeTraffic = (t) =>
  `${Object.entries(t.ops)
    .map(([op, n]) => `${op} ${n}`)
    .join(", ")} · Realtime frames ${t.frames}`;

/** Clicks the first enabled, visible button whose trimmed text matches; returns its text or null. */
const clickButton = (page, re) =>
  page.evaluate((src) => {
    const rx = new RegExp(src);
    const b = [...document.querySelectorAll("button")].find(
      (x) => !x.disabled && x.offsetParent !== null && rx.test(x.textContent.trim()),
    );
    b?.click();
    return b ? b.textContent.trim() : null;
  }, re.source);

async function main() {
  const online = process.env.E2E_URL;
  if (!online && !existsSync(path.join(dist, "index.html")))
    throw new Error("No dist/ build: run `npm run build` first");
  await mkdir(shots, { recursive: true });
  const server = online ? null : await serve();
  const url = online ?? `http://127.0.0.1:${server.address().port}${BASE}`;
  const browser = await puppeteer.launch({
    executablePath: chromePath(),
    headless: true,
    args: [
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
      // Both "devices" are tabs of one browser: keep the background one running at full speed.
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
      "--disable-backgrounding-occluded-windows",
    ],
  });
  const errors = [];
  const watch = (page, who) => {
    page.on("pageerror", (e) => errors.push(`${who}: ${e.message}`));
    page.on("console", (m) => {
      // The static host has no Questloom server, so the /api/health probe 404s by design, and
      // only Vercel deployments serve the Web Analytics script (/_vercel/insights/script.js).
      if (m.type() === "error" && !/404|Failed to load resource|_vercel\/insights/.test(m.text()))
        errors.push(`${who}: ${m.text()}`);
    });
  };
  const seen = new Set();
  let front = null;
  // Both "devices" are tabs of one browser. The host animates with requestAnimationFrame, which
  // Chrome pauses in background tabs, so the host stays in front and the phone (which renders
  // directly on each update) is driven in the background; it only comes forward for screenshots.
  const shot = async (page, name) => {
    if (seen.has(name)) return;
    seen.add(name);
    if (page !== front) await page.bringToFront();
    await page.screenshot({ path: path.join(shots, `${name}.png`) });
    if (page !== front) await front.bringToFront();
  };

  try {
    const host = await browser.newPage();
    front = host;
    watch(host, "host");
    const hostTraffic = await traffic(host);
    await host.setViewport({ width: 1600, height: 900 });
    const dice = process.env.E2E_DICE === "1";
    // Real dice for the heroes the host screen plays: set before the page reads it.
    if (dice) await host.evaluateOnNewDocument(() => localStorage.setItem("questloom:dice", "1"));
    await host.goto(`${url}?host&speed=6`, { waitUntil: "load" });
    await host.waitForFunction(
      () => document.querySelector(".top .code")?.textContent?.length === 4,
      { timeout: 30_000 },
    );
    const code = await host.$eval(".top .code", (el) => el.textContent);
    await sleep(1500); // let the diorama fade in
    await shot(host, "1-host-designer");
    // The table code's chip says where the room lives ("Neon realtime", "this browser", …).
    const rooms = await host.$eval(".top .code", (el) => el.closest("[title]")?.title ?? "");
    console.log(`host: table ${code} · ${rooms}`);
    if (process.env.E2E_ROOMS && !rooms.includes(`(${process.env.E2E_ROOMS})`))
      throw new Error(`expected rooms "${process.env.E2E_ROOMS}", the host says "${rooms}"`);

    // Online, the phone is another "device": a separate profile shares nothing with the host.
    const phone = await (online ? await browser.createBrowserContext() : browser).newPage();
    front = phone;
    watch(phone, "phone");
    const phoneTraffic = await traffic(phone);
    await phone.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    await phone.goto(`${url}?join=${code}`, { waitUntil: "load" });
    await phone.waitForSelector('input[aria-label="Your name"]');
    await phone.type('input[aria-label="Your name"]', "Ada");
    await clickButton(phone, /^Join$/);
    await phone.waitForSelector(".party button.pick:not([disabled])", { timeout: 15_000 });
    await phone.click(".party button.pick:not([disabled])");
    await sleep(300);
    // Switch it on (offline, the phone shares the host's storage, so it may be on already).
    if (dice)
      await phone.evaluate(() =>
        [...document.querySelectorAll("button[aria-pressed]")]
          .find((b) => /Real dice/.test(b.textContent) && b.getAttribute("aria-pressed") !== "true")
          ?.click(),
      );
    await clickButton(phone, /^I’m ready$/);
    front = host;
    await host.bringToFront();
    await host.waitForFunction(() => /✓ Ada · /.test(document.body.textContent), {
      timeout: 15_000,
    });
    await shot(phone, "2-phone-lobby");

    let phoneVotes = 0;
    let phoneActs = 0;
    let phoneRolls = 0;
    let hostRolls = 0;
    let stalledSince = 0;
    const deadline = Date.now() + 8 * 60_000;
    while (Date.now() < deadline) {
      const phase = await host.evaluate(() => document.getElementById("app").dataset.phase);
      if (phase === "epilogue") break;

      // A d20 pad's first appearance, before it's tapped.
      const pads = async (page) =>
        page.evaluate(() => document.querySelectorAll(".d20pad .pad button").length === 20);
      if (dice && !phoneRolls && (await pads(phone))) await shot(phone, "dice-phone-pad");
      if (dice && !hostRolls && (await pads(host))) await shot(host, "dice-host-pad");
      // The phone answers whatever it is asked: a target, its combat action, or the scene vote.
      const did = await phone.evaluate(() => {
        // Real dice: tap in a number on the d20 pad (a check, or an attack roll).
        const pad = document.querySelectorAll(".d20pad .pad button");
        if (pad.length === 20) return (pad[13].click(), "roll");
        const heading = [...document.querySelectorAll("h3")].find((x) =>
          /choose a target$/.test(x.textContent),
        );
        const target = heading?.nextElementSibling?.querySelector("button.big:not([disabled])");
        if (target) return (target.click(), "target");
        const act = document.querySelector(".acts button.act:not([disabled])");
        if (act) return (act.click(), "act");
        const choice = document.querySelector(".approaches button.approach");
        if (choice && !document.querySelector(".approaches button.approach.on"))
          return (choice.click(), "vote");
        return null;
      });
      if (did === "vote") phoneVotes++;
      if (did === "act") phoneActs++;
      if (did === "roll") phoneRolls++;
      // The host screen's own pad, for the heroes it plays.
      if (dice) {
        const tapped = await host.evaluate(() => {
          const pad = document.querySelectorAll(".d20pad .pad button");
          return pad.length === 20 ? (pad[9].click(), true) : false;
        });
        if (tapped) hostRolls++;
      }
      if (did === "vote") await shot(phone, "4-phone-vote");
      if (did === "act") await shot(phone, "6-phone-combat");

      if (phase === "briefing") await shot(host, "3-host-briefing");
      if (phase === "scene") await shot(host, "5-host-scene");
      if (phase === "combat" && did === "act") await shot(host, "7-host-combat");
      // Like a real host, wait for the table's vote before rolling: the button reads
      // "🎲 Roll: <choice>" once a vote has arrived ("Roll the first choice" means none yet).
      const clicked = await clickButton(
        host,
        /^(✦ Weave the story|Begin ▶|⚔ Fight!|👑 Face the villain|🎲 Roll: .*|Continue ▶|To the epilogue ▶|Autopilot \(\d+\))$/,
      );
      // Safety valve: if the phone has been silent a long while, let the host move on.
      if (!clicked && !did) {
        stalledSince ||= Date.now();
        if (Date.now() - stalledSince > 20_000) {
          await clickButton(
            host,
            /^(Don't wait for phones.*|🎲 Roll the first choice|Roll for them)$/,
          );
          stalledSince = 0;
        }
      } else stalledSince = 0;
      await sleep(250);
    }

    const ending = await host.evaluate(
      () => document.querySelector(".ending h1")?.textContent ?? null,
    );
    await sleep(1200);
    await shot(host, "8-host-epilogue");
    await shot(phone, "9-phone-epilogue");
    const problems = [];
    if (!ending) problems.push("never reached the epilogue");
    if (!phoneVotes) problems.push("the phone never voted");
    if (!phoneActs) problems.push("the phone never took a combat turn");
    if (dice && !phoneRolls) problems.push("the phone never rolled real dice");
    if (process.env.E2E_ROOMS === "Neon realtime")
      for (const [who, t] of [
        ["host", hostTraffic],
        ["phone", phoneTraffic],
      ])
        if (!t.frames) problems.push(`the ${who} got no Neon Realtime updates`);
    problems.push(...errors);
    console.log(
      `ending: ${ending ?? "(none)"} · phone votes: ${phoneVotes} · phone combat turns: ${phoneActs}` +
        (dice ? ` · real dice: phone ${phoneRolls}, host ${hostRolls}` : ""),
    );
    if (online)
      console.log(
        `traffic: host ${describeTraffic(hostTraffic)}\n         phone ${describeTraffic(phoneTraffic)}`,
      );
    console.log(`screenshots: ${path.relative(root, shots)}/`);
    if (problems.length) {
      console.error(`FAILED:\n- ${problems.join("\n- ")}`);
      process.exitCode = 1;
    } else
      console.log(
        online
          ? `PASS: full campaign played through ${online}, host + phone in separate profiles`
          : "PASS: full campaign played from a static sub-folder build, host + phone",
      );
  } finally {
    await browser.close();
    server?.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
