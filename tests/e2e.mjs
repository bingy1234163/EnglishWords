// Dependency-free browser checks for EnglishWords (DEV-2 acceptance criteria).
// Needs Node 22+ and a local Chrome/Chromium. Run: node tests/e2e.mjs
// Set CHROME_PATH if Chrome is not in a standard location.
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const TYPES = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript" };
const CHROME = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser",
].find((p) => p && existsSync(p));
if (!CHROME) {
  console.error("Chrome not found; set CHROME_PATH.");
  process.exit(2);
}

// ---------- static server ----------
const server = createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replace(/^\/+/, "") || "index.html";
  const file = join(ROOT, path);
  if (!file.startsWith(ROOT) || !existsSync(file)) return res.writeHead(404).end();
  res.writeHead(200, { "Content-Type": TYPES[extname(file)] || "application/octet-stream" }).end(readFileSync(file));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const ORIGIN = `http://127.0.0.1:${server.address().port}`;

// ---------- Chrome + CDP ----------
const profile = mkdtempSync(join(tmpdir(), "ew-chrome-"));
const chrome = spawn(CHROME, [
  "--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`,
  "--no-first-run", "--no-default-browser-check", "--disable-gpu", "about:blank",
], { stdio: ["ignore", "ignore", "pipe"] });
const wsUrl = await new Promise((resolve, reject) => {
  let buf = "";
  chrome.stderr.on("data", (d) => {
    buf += d;
    const m = buf.match(/DevTools listening on (ws:\/\/\S+)/);
    if (m) resolve(m[1]);
  });
  chrome.on("exit", () => reject(new Error("Chrome exited:\n" + buf)));
});
const ws = new WebSocket(wsUrl);
await new Promise((r) => ws.addEventListener("open", r));
let msgId = 0;
const pending = new Map();
const listeners = new Set();
ws.addEventListener("message", (e) => {
  const msg = JSON.parse(e.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
  } else listeners.forEach((l) => l(msg));
});
const send = (method, params = {}, sessionId) =>
  new Promise((resolve, reject) => {
    const id = ++msgId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });

// Page-side helpers, installed before app.js runs.
const INIT = ({ noTTS, storage }) => `
  (() => {
    // Seed storage once per tab; later reloads keep what the app saved.
    if (!sessionStorage.getItem("__seeded")) {
      localStorage.clear();
      const seed = ${JSON.stringify(storage ?? null)};
      if (seed) localStorage.setItem("englishwords.v1", JSON.stringify(seed));
      sessionStorage.setItem("__seeded", "1");
    }
    const st = window.setTimeout;
    window.setTimeout = (f, ms, ...a) => st(f, Math.min(ms || 0, 5), ...a);
    window.__spoken = [];
    if (${!!noTTS}) { delete window.speechSynthesis; return; }
    speechSynthesis.speak = (u) => __spoken.push({ text: u.text, rate: u.rate });
    speechSynthesis.cancel = () => {};
  })();`;

async function openPage({ storage = null, noTTS = false, width = 1000, reducedMotion = false } = {}) {
  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  const s = (m, p) => send(m, p, sessionId);
  const errors = [];
  const requests = [];
  listeners.add((msg) => {
    if (msg.sessionId !== sessionId) return;
    if (msg.method === "Runtime.exceptionThrown") errors.push(msg.params.exceptionDetails.text + " " + (msg.params.exceptionDetails.exception?.description || ""));
    if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") errors.push(msg.params.args.map((a) => a.value).join(" "));
    if (msg.method === "Log.entryAdded" && msg.params.entry.level === "error") errors.push(msg.params.entry.text);
    if (msg.method === "Network.requestWillBeSent") requests.push(msg.params.request.url);
  });
  await Promise.all([s("Runtime.enable"), s("Page.enable"), s("Log.enable"), s("Network.enable")]);
  await s("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: width < 500 });
  await s("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: reducedMotion ? "reduce" : "no-preference" }] });
  await s("Page.addScriptToEvaluateOnNewDocument", { source: INIT({ noTTS, storage }) });
  const page = {
    errors, requests,
    async eval(expr) {
      const r = await s("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    },
    async load() {
      const loaded = new Promise((res) => {
        const l = (msg) => { if (msg.sessionId === sessionId && msg.method === "Page.loadEventFired") { listeners.delete(l); res(); } };
        listeners.add(l);
      });
      await s("Page.navigate", { url: ORIGIN + "/index.html" });
      await loaded;
      await page.eval(DRIVER);
    },
    async reload() {
      const loaded = new Promise((res) => {
        const l = (msg) => { if (msg.sessionId === sessionId && msg.method === "Page.loadEventFired") { listeners.delete(l); res(); } };
        listeners.add(l);
      });
      await s("Page.reload");
      await loaded;
      await page.eval(DRIVER);
    },
    key: async (key, code, keyCode) => {
      await s("Input.dispatchKeyEvent", { type: "keyDown", key, code, windowsVirtualKeyCode: keyCode, text: key === "Enter" ? "\r" : undefined });
      await s("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: keyCode });
    },
    close: () => send("Target.closeTarget", { targetId }),
  };
  await page.load();
  return page;
}

// In-page driver: plays rounds and records what each screen showed.
const DRIVER = `
  window.__drv = (() => {
    const WORDS = CATEGORIES.flatMap((c) => c.words.map(([word, pic, sentence]) => ({ word, pic, sentence })));
    const blankOut = (s, w) => s.replace(new RegExp("\\\\b" + w + "(\\\\w*)", "i"), (_, r) => "_".repeat(w.length) + r);
    const $ = (q) => document.querySelector(q);
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const screen = () => $("#know") ? "learn" : $(".choice") ? "quiz" : $(".slots") ? "spell" : $(".done") ? "done" : "home";
    // Each card replaces #app's content, so a new first child means a new screen.
    const snapshot = () => document.getElementById("app").firstElementChild;
    async function changed(before) {
      for (let i = 0; i < 400; i++) { if (snapshot() !== before) return; await new Promise((r) => requestAnimationFrame(r)); }
      throw new Error("screen did not change");
    }
    const speakersOk = () => [...document.querySelectorAll(".speak:not(.slow)")].every((b) => b.nextElementSibling && b.nextElementSibling.matches(".speak.slow"))
      && document.querySelectorAll(".speak:not(.slow)").length === document.querySelectorAll(".speak.slow").length;
    // policy: { learnAgain:[], quizWrong:[], spellWrong:[], hint:[], stopAfter: n, leaveNow: bool (don't wait for the last answer's feedback), onScreen: fn-name }
    async function play(policy = {}) {
      const log = [];
      const has = (k, w) => (policy[k] || []).includes(w);
      while (screen() !== "done" && screen() !== "home") {
        if (policy.stopAfter !== undefined && log.length >= policy.stopAfter) break;
        const before = snapshot();
        const kind = screen();
        const stage = $(".stage") ? $(".stage").textContent : null;
        const entry = { kind, stage, speakersOk: speakersOk(), scrollWidth: document.documentElement.scrollWidth };
        if (kind === "learn") {
          entry.word = $(".face.front .word").textContent;
          (has("learnAgain", entry.word) ? $("#again") : $("#know")).click();
        } else if (kind === "quiz") {
          const word = $(".panel > .word") ? $(".panel > .word").textContent
            : [...document.querySelectorAll(".choice")].find((c) => WORDS.find((w) => w.word === c.dataset.word).pic === $(".panel > .pic").textContent).dataset.word;
          entry.word = word;
          const right = document.querySelector('.choice[data-word="' + word + '"]');
          const wrong = [...document.querySelectorAll(".choice")].find((c) => c !== right);
          (has("quizWrong", word) ? wrong : right).click();
        } else if (kind === "spell") {
          const n = document.querySelectorAll(".slot").length;
          const sentence = $(".panel > .sentence").textContent;
          const pic = $(".panel > .pic").textContent;
          const w = WORDS.find((x) => x.pic === pic && x.word.length === n && blankOut(x.sentence, x.word) === sentence);
          entry.word = w.word;
          if (has("hint", w.word)) $("#hint").click();
          const press = (k) => document.dispatchEvent(new KeyboardEvent("keydown", { key: k }));
          if (has("spellWrong", w.word)) { press(w.word[0] === "z" ? "q" : "z"); await sleep(1); }
          for (const c of w.word.slice(has("hint", w.word) ? 1 : 0)) press(c);
        }
        log.push(entry);
        if (policy.leaveNow && log.length === policy.stopAfter) break;
        await changed(before);
      }
      return log;
    }
    window.__confetti = 0;
    new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => n.classList && n.classList.contains("confetti") && __confetti++)))
      .observe(document.body, { childList: true });
    const store = () => JSON.parse(localStorage.getItem("englishwords.v1") || "null");
    return { play, screen, store, WORDS, speakersOk };
  })();`;

// ---------- tiny test harness ----------
const results = [];
async function test(name, fn) {
  try {
    await fn();
    results.push([true, name]);
    console.log("ok   " + name);
  } catch (e) {
    results.push([false, name]);
    console.log("FAIL " + name + "\n     " + (e.stack || e).toString().split("\n").slice(0, 3).join("\n     "));
  }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }
const eq = (a, b, msg) => assert(JSON.stringify(a) === JSON.stringify(b), `${msg}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);

const WORDS = Function(readFileSync(join(ROOT, "words.js"), "utf8") + "; return CATEGORIES;")()
  .flatMap((c) => c.words.map(([word]) => ({ word, cat: c.id })));
const DAYMS = 864e5;
const seen = (box, dueInDays) => ({ box, due: Date.now() + dueInDays * DAYMS });
const progressOf = (fn) => Object.fromEntries(WORDS.map((w, i) => [w.word, fn(w, i)]).filter(([, v]) => v));
const dateKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const dayOffset = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return dateKey(d); };
const sessionWords = (log) => [...new Set(log.filter((e) => e.kind === "quiz").map((e) => e.word))];

async function daily(page, policy) {
  await page.eval(`document.getElementById("daily").click()`);
  return page.eval(`__drv.play(${JSON.stringify(policy || {})})`);
}

// ---------- tests ----------
await test("AC1/AC2 empty storage: 6 new words, Learn(6) -> Quiz(6) -> Spell(6), Step n of 3", async () => {
  const p = await openPage({ storage: null });
  eq(await p.eval(`!!document.querySelector("#daily") && document.querySelector("#daily").compareDocumentPosition(document.querySelector(".modes")) === Node.DOCUMENT_POSITION_FOLLOWING`), true, "Daily Practice above mode picker");
  const log = await daily(p);
  eq(log.map((e) => e.kind).join(","), [..."llllll", ..."qqqqqq", ..."ssssss"].map((k) => ({ l: "learn", q: "quiz", s: "spell" })[k]).join(","), "stages");
  eq([...new Set(log.map((e) => e.stage))], ["Step 1 of 3: Learn", "Step 2 of 3: Quiz", "Step 3 of 3: Spell"], "stage labels");
  eq(sessionWords(log).sort(), WORDS.slice(0, 6).map((w) => w.word).sort(), "first 6 new words in CATEGORIES order");
  const store = await p.eval(`__drv.store()`);
  eq(Object.values(store.progress).map((x) => x.box), [1, 1, 1, 1, 1, 1], "each word graded once (+1)");
  eq(store.streak, { count: 1, lastDate: dayOffset(0) }, "streak");
  eq(await p.eval(`document.querySelector(".perfect")?.textContent`), "No missed words — perfect!", "perfect recap");
  eq(await p.eval(`!!document.getElementById("replay")`), false, "no replay button");
  await p.eval(`document.querySelector("[data-go=home]").click()`);
  const card = await p.eval(`document.getElementById("daily").textContent`);
  assert(card.includes("Today's practice done ✅") && card.includes("🔥 1-day streak"), "home card: " + card);
  eq(p.errors, [], "console errors");
  await p.close();
});

await test("AC2 1 due + new + seen: 1 due, 3 new, 2 seen; Learn shows only the new words", async () => {
  const due = WORDS[20].word;
  const p = await openPage({ storage: { stars: 0, progress: progressOf((w, i) => i === 20 ? seen(1, -1) : i >= 30 && i < 40 ? seen(3, 3) : null) } });
  const log = await daily(p);
  const words = sessionWords(log);
  const learn = log.filter((e) => e.kind === "learn").map((e) => e.word);
  eq(words.length, 6, "size");
  assert(words.includes(due), "has due word");
  eq(learn, WORDS.slice(0, 3).map((w) => w.word), "3 new words, Learn shows only them");
  eq(words.filter((w) => WORDS.findIndex((x) => x.word === w) >= 30).length, 2, "2 seen-not-due");
  await p.close();
});

await test("AC3 all seen, >=5 due: 4 lowest-box due + 2 seen-not-due, Step n of 2", async () => {
  const p = await openPage({ storage: { stars: 0, progress: progressOf((w, i) => i < 4 ? seen(0, -1) : i < 10 ? seen(3, -1) : seen(4, 5)) } });
  const log = await daily(p);
  const words = sessionWords(log);
  eq(words.filter((w) => WORDS.findIndex((x) => x.word === w) < 4).length, 4, "4 lowest due");
  eq(words.filter((w) => WORDS.findIndex((x) => x.word === w) >= 10).length, 2, "2 not-due");
  eq(log.some((e) => e.kind === "learn"), false, "no Learn");
  eq([...new Set(log.map((e) => e.stage))], ["Step 1 of 2: Quiz", "Step 2 of 2: Spell"], "labels");
  await p.close();
});

await test("AC3 all 88 due: 6 due words from the lowest boxes", async () => {
  const p = await openPage({ storage: { stars: 0, progress: progressOf((w, i) => seen(i < 6 ? 0 : 3, -1)) } });
  const words = sessionWords(await daily(p));
  eq(words.sort(), WORDS.slice(0, 6).map((w) => w.word).sort(), "6 lowest-box due words");
  await p.close();
});

await test("AC3 87 due + 1 seen-not-due: 5 due + that word; never a duplicate", async () => {
  const p = await openPage({ storage: { stars: 0, progress: progressOf((w, i) => i === 50 ? seen(4, 5) : seen(2, -1)) } });
  const log = await daily(p);
  const words = sessionWords(log);
  eq(words.length, 6, "size");
  assert(words.includes(WORDS[50].word), "has the not-due word");
  eq(log.filter((e) => e.kind === "quiz").length, 6, "no duplicate quiz cards");
  await p.close();
});

await test("AC4/AC7/AC8 one grade per word, recap lists each miss once, replay is a Quiz of exactly those", async () => {
  const p = await openPage({ storage: { stars: 0, progress: progressOf((w, i) => i < 4 ? seen(2, -1) : seen(5, 9)) } });
  const [a, b, c] = WORDS.slice(0, 3).map((w) => w.word);
  const words = sessionWords(await daily(p, { quizWrong: [a, c], spellWrong: [b, c] }));
  const store = await p.eval(`__drv.store()`);
  eq(WORDS.slice(0, 4).map((w) => store.progress[w.word].box), [1, 1, 1, 3], "box -1 for misses, +1 otherwise");
  eq(words.filter((w) => WORDS.findIndex((x) => x.word === w) >= 4).map((w) => store.progress[w].box), [5, 5], "+1 capped at box 5");
  eq(await p.eval(`[...document.querySelectorAll(".missed li b")].map((b) => b.textContent).sort()`), [a, b, c].sort(), "recap");
  eq(await p.eval(`__drv.speakersOk()`), true, "recap 🔊 has 🐢");
  await p.eval(`document.getElementById("replay").click()`);
  const log = await p.eval(`__drv.play({})`);
  eq(log.map((e) => e.kind), ["quiz", "quiz", "quiz"], "Quiz mode");
  eq(log.map((e) => e.word).sort(), [a, b, c].sort(), "exactly the missed words");
  await p.close();
});

await test("AC8 manual Spell replay keeps Spell mode; AC19 manual flows still grade per answer", async () => {
  const p = await openPage({ storage: null });
  await p.eval(`document.querySelector("[data-mode=spell]").click(); document.querySelector("[data-cat=home]").click()`);
  const log = await p.eval(`__drv.play({ hint: CATEGORIES[1].words.map((w) => w[0]).slice(0, 6) })`);
  eq(log.length, 8, "8 spell cards");
  const hinted = log.map((e) => e.word).filter((w) => WORDS.findIndex((x) => x.word === w) < 12 + 6);
  eq(await p.eval(`[...document.querySelectorAll(".missed li b")].map((b) => b.textContent)`), hinted, "hint counts as miss");
  await p.eval(`document.getElementById("replay").click()`);
  const again = await p.eval(`__drv.play({})`);
  eq([again.every((e) => e.kind === "spell"), again.map((e) => e.word).sort()], [true, hinted.sort()], "replay in Spell");
  // Learn: "Practice again" re-queues once and grades down; Quiz grades on each answer.
  await p.eval(`document.querySelector("[data-go=home]").click(); document.querySelector("[data-mode=learn]").click(); document.querySelector("[data-cat=school]").click()`);
  const learnLog = await p.eval(`__drv.play({ learnAgain: CATEGORIES[0].words.map((w) => w[0]) })`);
  const first = learnLog[0].word;
  eq([learnLog.length, learnLog.filter((e) => e.word === first).length], [16, 2], "Learn retry re-queues each word once");
  eq((await p.eval(`__drv.store()`)).progress[first].box, 0, "Learn grades per answer");
  await p.eval(`document.querySelector("[data-go=home]").click(); document.querySelector("[data-mode=quiz]").click(); document.querySelector("[data-cat=food]").click()`);
  const stars = await p.eval(`__drv.store().stars`);
  await p.eval(`__drv.play({ stopAfter: 1 })`);
  const s2 = await p.eval(`__drv.store()`);
  eq(s2.stars, stars + 1, "quiz star");
  eq(WORDS.filter((w) => w.cat === "food").some((w) => s2.progress[w.word]?.box === 1), true, "quiz graded immediately");
  eq(p.errors, [], "console errors");
  await p.close();
});

await test("AC5 streak: yesterday +1, same day unchanged, older/future -> 1", async () => {
  const run = async (streak) => {
    const p = await openPage({ storage: { stars: 0, progress: {}, streak } });
    await daily(p);
    const s = (await p.eval(`__drv.store()`)).streak;
    await p.close();
    return s;
  };
  eq(await run({ count: 3, lastDate: dayOffset(-1) }), { count: 4, lastDate: dayOffset(0) }, "yesterday");
  eq(await run({ count: 4, lastDate: dayOffset(0) }), { count: 4, lastDate: dayOffset(0) }, "same day");
  eq(await run({ count: 9, lastDate: dayOffset(-3) }), { count: 1, lastDate: dayOffset(0) }, "older");
  eq(await run({ count: 9, lastDate: dayOffset(2) }), { count: 1, lastDate: dayOffset(0) }, "future");
  eq(await run({ count: "x", lastDate: 5 }), { count: 1, lastDate: dayOffset(0) }, "corrupt");
});

await test("AC6 leaving mid-session changes neither streak nor ungraded words", async () => {
  const progress = progressOf((w, i) => i < 6 ? seen(2, -1) : seen(4, 9));
  const streak = { count: 2, lastDate: dayOffset(-1) };
  const p = await openPage({ storage: { stars: 0, progress, streak } });
  const log = await daily(p, { stopAfter: 7 }); // 6 quiz cards + 1 spell card
  await p.eval(`document.querySelector("[data-go=home]").click()`);
  const s = await p.eval(`__drv.store()`);
  eq(s.streak, streak, "streak unchanged");
  const changed = Object.keys(progress).filter((w) => s.progress[w].box !== progress[w].box);
  eq(changed, [log[6].word], "only the finished Spell word was graded");
  eq(await p.eval(`document.getElementById("daily").textContent.includes("done")`), false, "not done today");
  await p.close();
  const q = await openPage({ storage: { stars: 0, progress, streak } });
  await daily(q, { stopAfter: 12, leaveNow: true }); // Home during the last Spell answer's feedback
  await q.eval(`document.querySelector("[data-go=home]").click()`);
  eq((await q.eval(`__drv.store()`)).streak, { count: 3, lastDate: dayOffset(0) }, "all words graded -> streak credited");
  await q.close();
});

await test("AC9 See words: statuses, Learned count matches card, Esc closes and restores focus", async () => {
  const p = await openPage({ storage: { stars: 0, progress: { teacher: seen(2, 1), pencil: seen(3, 1), glue: seen(1, 1) } } });
  await p.eval(`document.querySelector("[data-words=school]").focus(); document.querySelector("[data-words=school]").click()`);
  eq(await p.eval(`document.querySelector("dialog").open`), true, "dialog open");
  const counts = await p.eval(`[...document.querySelectorAll(".counts b")].map((b) => +b.textContent)`);
  eq(counts, [9, 1, 2], "New / Practicing / Learned");
  eq(await p.eval(`[...document.querySelectorAll(".word-list .status")].map((s) => s.textContent.trim().split(" ").pop())`).then((a) => a.filter((x) => x === "Learned").length), 2, "text labels");
  eq(await p.eval(`document.querySelector("[data-cat=school] small").textContent`), "2 / 12 learned", "card count");
  await p.key("Escape", "Escape", 27);
  await p.eval(`new Promise((r) => setTimeout(r, 50))`);
  eq(await p.eval(`!!document.querySelector("dialog")`), false, "closed by Esc");
  eq(await p.eval(`document.activeElement.dataset.words`), "school", "focus returned");
  await p.eval(`document.querySelector("[data-words=food]").focus(); document.querySelector("[data-words=food]").click(); document.querySelector("[data-close]").click()`);
  await p.eval(`new Promise((r) => setTimeout(r, 50))`);
  eq(await p.eval(`document.activeElement.dataset.words`), "food", "focus returned after Close");
  await p.close();
});

await test("AC10/AC11 Auto-read Off: no automatic speech anywhere; 🔊 0.85 / 🐢 0.6 still speak; persists", async () => {
  const p = await openPage({ storage: null });
  eq(await p.eval(`document.getElementById("autoread").getAttribute("aria-pressed")`), "true", "default On");
  await p.eval(`document.getElementById("autoread").click()`);
  await p.reload();
  eq(await p.eval(`[document.getElementById("autoread").getAttribute("aria-pressed"), document.getElementById("autoread").textContent]`), ["false", "Auto-read: Off"], "persisted Off");
  const log = await daily(p, { quizWrong: [WORDS[0].word] });
  for (const m of ["learn", "quiz", "spell"]) {
    await p.eval(`document.querySelector("[data-go=home]").click(); document.querySelector("[data-mode=${m}]").click(); document.querySelector("[data-cat=animals]").click()`);
    log.push(...await p.eval(`__drv.play({})`));
  }
  eq(await p.eval(`__spoken.length`), 0, "no automatic speech");
  eq(log.every((e) => e.speakersOk), true, "every 🔊 has an adjacent 🐢");
  await p.eval(`document.querySelector("[data-go=home]").click(); document.querySelector("[data-mode=learn]").click(); document.querySelector("[data-cat=animals]").click();
    document.querySelector(".front .speak:not(.slow)").click(); document.querySelector(".front .speak.slow").click()`);
  eq(await p.eval(`__spoken.map((u) => +u.rate.toFixed(2))`), [0.85, 0.6], "rates");
  await p.eval(`document.getElementById("autoread").click(); document.querySelector("[data-go=home]").click(); document.querySelector("[data-cat=animals]").click()`);
  eq(await p.eval(`__spoken.length`), 3, "Auto-read On speaks again");
  await p.close();
});

await test("AC12 without speechSynthesis: notice, no audio controls, every mode completable, no errors", async () => {
  const p = await openPage({ storage: null, noTTS: true });
  eq(await p.eval(`"speechSynthesis" in window`), false, "TTS removed");
  assert((await p.eval(`document.querySelector(".notice")?.textContent`)).includes("Sound isn't available"), "notice");
  eq(await p.eval(`[document.getElementById("autoread").disabled, document.getElementById("autoread").getAttribute("aria-disabled")]`), [true, "true"], "toggle disabled");
  const log = await daily(p, { quizWrong: [WORDS[1].word] });
  eq(await p.eval(`__drv.screen()`), "done", "daily completable");
  for (const [m, cat] of [["learn", "home"], ["quiz", "home"], ["spell", "home"], ["quiz", "review"]]) {
    await p.eval(`document.querySelector("[data-go=home]").click(); document.querySelector("[data-mode=${m}]").click(); document.querySelector("[data-cat=${cat}]").click()`);
    log.push(...await p.eval(`__drv.play({})`));
    eq(await p.eval(`__drv.screen()`), "done", `${m}/${cat} completable`);
  }
  eq(await p.eval(`document.querySelectorAll(".speak").length`), 0, "no 🔊 on finish");
  eq(log.some((e) => e.speakersOk === false), false, "no orphan buttons");
  eq(p.errors, [], "console errors");
  await p.close();
});

await test("AC13 only same-origin static requests and a single localStorage key", async () => {
  const p = await openPage({ storage: null });
  await daily(p);
  await p.eval(`document.querySelector("[data-go=home]").click(); document.querySelector("[data-words=school]").click()`);
  const paths = [...new Set(p.requests.filter((u) => !u.startsWith("data:")).map((u) => (assert(u.startsWith(ORIGIN), "cross-origin " + u), new URL(u).pathname)))].sort();
  eq(paths, ["/app.js", "/index.html", "/styles.css", "/words.js"], "requests");
  eq(await p.eval(`Object.keys(localStorage)`), ["englishwords.v1"], "storage keys");
  await p.close();
});

await test("AC14 DEV-1 data loads without loss", async () => {
  const p = await openPage({ storage: { stars: 17, progress: { teacher: seen(2, 1), bed: seen(5, 3), dog: seen(1, -1) } } });
  eq(await p.eval(`[document.getElementById("stars").textContent, document.getElementById("learned").textContent]`), ["17", "2"], "counters");
  await p.eval(`document.getElementById("autoread").click()`);
  const s = await p.eval(`__drv.store()`);
  eq([s.stars, Object.keys(s.progress)], [17, ["teacher", "bed", "dog"]], "stars/progress kept");
  await p.close();
});

await test("AC15 accessible names, live region and keyboard activation", async () => {
  const p = await openPage({ storage: null });
  eq(await p.eval(`[document.getElementById("toast").getAttribute("aria-live"), document.getElementById("toast").hidden]`), ["polite", false], "live region in a11y tree");
  await p.eval(`document.getElementById("daily").focus()`);
  await p.key("Enter", "Enter", 13);
  await p.eval(`new Promise((r) => setTimeout(r, 30))`);
  eq(await p.eval(`__drv.screen()`), "learn", "Enter starts Daily Practice");
  eq(await p.eval(`document.getElementById("toast").textContent`), "Step 1 of 3: Learn", "stage announced");
  eq(await p.eval(`[...document.querySelectorAll(".speak")].every((b) => b.getAttribute("aria-label"))`), true, "icon buttons labelled");
  const tabbable = `[...document.querySelectorAll("#flash .speak")].filter((b) => !b.closest("[inert]")).map((b) => b.dataset.say)`;
  const word = await p.eval(`document.querySelector(".face.front .word").textContent`);
  eq(await p.eval(tabbable), [word, word], "only the visible face's audio is focusable");
  await p.eval(`document.getElementById("flash").click()`);
  eq((await p.eval(tabbable)).every((t) => t !== word && t.includes(word)), true, "after flip only the sentence audio is focusable");
  await p.eval(`document.querySelector("[data-go=home]").click(); document.activeElement.blur()`);
  await p.key("Tab", "Tab", 9);
  await p.key("Tab", "Tab", 9);
  eq(await p.eval(`[document.activeElement.tagName, getComputedStyle(document.activeElement).outlineStyle, parseFloat(getComputedStyle(document.activeElement).outlineWidth) >= 2]`), ["BUTTON", "solid", true], "visible focus ring");
  await p.eval(`document.querySelector("[data-mode=quiz]").focus()`);
  await p.key("Enter", "Enter", 13);
  eq(await p.eval(`[document.activeElement.dataset.mode, [...document.querySelectorAll("[data-mode]")].map((b) => [b.dataset.mode, b.getAttribute("aria-pressed"), b.classList.contains("active")])]`),
    ["quiz", [["learn", "false", false], ["quiz", "true", true], ["spell", "false", false]]], "selected mode card keeps focus");
  await p.key("Tab", "Tab", 9);
  eq(await p.eval(`document.activeElement.dataset.mode`), "spell", "Tab moves on from the selected mode");
  await p.close();
});

await test("AC16 WCAG AA contrast on touched screens", async () => {
  const p = await openPage({ storage: { stars: 0, progress: { teacher: seen(2, 1) }, streak: { count: 2, lastDate: dayOffset(0) } } });
  const check = `(() => {
    const rgb = (c) => c.match(/[\\d.]+/g).slice(0, 3).map(Number);
    const lum = (c) => { const [r, g, b] = rgb(c).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const bg = (el) => { while (el) { const c = getComputedStyle(el).backgroundColor; if (!/rgba\\(.*, 0\\)|transparent/.test(c)) return c; el = el.parentElement; } return "rgb(255,255,255)"; };
    return [...document.querySelectorAll(SEL)].filter((el) => el.offsetParent || el.closest("dialog")).map((el) => {
      const a = lum(getComputedStyle(el).color), b = lum(bg(el));
      return [el.className || el.tagName, +((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)).toFixed(2)];
    }).filter(([, r]) => r < 4.5);
  })()`;
  const sel = (s) => check.replace("SEL", JSON.stringify(s));
  eq(await p.eval(sel(".topbar span, .logo, .toggle, .daily b, .daily small, .mode small, .muted, .see-words, .cat b")), [], "home");
  await p.eval(`document.querySelector("[data-words=school]").click()`);
  eq(await p.eval(sel(".counts span, .word-list b, .status, .close")), [], "word list");
  await p.eval(`document.querySelector("[data-close]").click()`);
  await p.eval(`document.getElementById("daily").click()`);
  eq(await p.eval(sel(".link, .stage, .muted, .btn, .hint, .sentence")), [], "learn");
  await p.eval(`__drv.play({ quizWrong: ["pencil"] })`);
  eq(await p.eval(sel(".btn, .missed b, .streak, .sentence, h1, h2")), [], "finish");
  await p.close();
});

await test("AC17 reduced motion: no confetti, flip transition or shake", async () => {
  const p = await openPage({ storage: null, reducedMotion: true });
  await daily(p, { spellWrong: [WORDS[0].word] });
  eq(await p.eval(`__confetti`), 0, "no confetti");
  await p.eval(`document.querySelector("[data-go=home]").click(); document.querySelector("[data-mode=learn]").click(); document.querySelector("[data-cat=school]").click()`);
  eq(await p.eval(`getComputedStyle(document.querySelector(".flash-inner")).transitionDuration`), "0s", "no flip animation");
  await p.eval(`document.querySelector("[data-go=home]").click(); document.querySelector("[data-mode=spell]").click(); document.querySelector("[data-cat=school]").click();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "q" }))`);
  eq(await p.eval(`getComputedStyle(document.querySelector(".slot")).animationName`), "none", "no shake");
  await p.close();
  const m = await openPage({ storage: null });
  await m.eval(`document.querySelector("[data-mode=quiz]").click(); document.querySelector("[data-cat=school]").click(); __drv.play({ stopAfter: 1 })`);
  assert(await m.eval(`__confetti`) > 0, "confetti still shown when motion allowed");
  await m.close();
});

await test("AC18 320px: no horizontal scroll on touched screens; new buttons >= 44x44", async () => {
  const p = await openPage({ storage: null, width: 320, noTTS: false });
  const sw = () => p.eval(`document.documentElement.scrollWidth`);
  const size = (q) => p.eval(`[...document.querySelectorAll(${JSON.stringify(q)})].filter((b) => b.offsetParent).map((b) => { const r = b.getBoundingClientRect(); return r.width >= 44 && r.height >= 44; })`);
  assert((await sw()) <= 320, "home " + (await sw()));
  eq((await size("#autoread, .see-words")).every(Boolean), true, "home buttons >= 44");
  await p.eval(`document.querySelector("[data-words=school]").click()`);
  assert((await sw()) <= 320, "word list");
  eq((await size(".close")).every(Boolean), true, "close >= 44");
  await p.eval(`document.querySelector("[data-close]").click(); document.getElementById("daily").click()`);
  eq((await size(".speak")).every(Boolean), true, "🔊/🐢 >= 44");
  const log = await p.eval(`__drv.play({ quizWrong: ["teacher"] })`);
  const wide = log.filter((e) => e.kind !== "quiz" && e.scrollWidth > 320);
  eq(wide, [], "learn/spell stages");
  assert((await sw()) <= 320, "finish " + (await sw()));
  eq((await size("#replay, .missed .speak")).every(Boolean), true, "recap buttons >= 44");
  await p.close();
  const q = await openPage({ storage: null, width: 320, noTTS: true });
  assert((await q.eval(`document.documentElement.scrollWidth`)) <= 320, "home with TTS notice");
  await q.close();
});

// ---------- done ----------
ws.close();
chrome.kill();
server.close();
try { rmSync(profile, { recursive: true, force: true }); } catch (_) {}
const failed = results.filter(([ok]) => !ok).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
