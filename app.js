(() => {
  const STORE_KEY = "englishwords.v1";
  const ROUND_SIZE = 8;
  const DAILY_SIZE = 6;
  const DAY = 24 * 60 * 60 * 1000;
  // Leitner box -> days until the word is due again.
  const INTERVALS = [0, 1, 2, 4, 7, 14];
  const LEARNED_BOX = 2;
  const TTS = "speechSynthesis" in window;

  const ALL_WORDS = CATEGORIES.flatMap((c) =>
    c.words.map(([word, pic, sentence]) => ({ word, pic, sentence, cat: c.id }))
  );

  const app = document.getElementById("app");
  const state = load();
  let mode = "learn";
  let keyHandler = null;
  let roundId = 0;
  document.addEventListener("keydown", (e) => keyHandler && keyHandler(e));

  function load() {
    let s = null;
    try {
      s = JSON.parse(localStorage.getItem(STORE_KEY));
    } catch (_) {}
    if (!s || !s.progress) s = { stars: 0, progress: {} };
    const streak = s.streak || {};
    s.streak = {
      count: Number.isFinite(streak.count) && streak.count > 0 ? Math.floor(streak.count) : 0,
      lastDate: typeof streak.lastDate === "string" ? streak.lastDate : null,
    };
    s.settings = { autoRead: !(s.settings && s.settings.autoRead === false) };
    return s;
  }
  function save() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(state));
    } catch (_) {}
    renderStats();
  }

  const box = (w) => (state.progress[w.word] || { box: 0 }).box;
  const isNew = (w) => !state.progress[w.word];
  const isDue = (w) => !isNew(w) && state.progress[w.word].due <= Date.now();
  const isLearned = (w) => box(w) >= LEARNED_BOX;

  function grade(w, correct) {
    const b = correct ? Math.min(box(w) + 1, INTERVALS.length - 1) : Math.max(box(w) - 1, 0);
    state.progress[w.word] = { box: b, due: Date.now() + INTERVALS[b] * DAY };
    save();
  }
  function addStars(n) {
    state.stars += n;
    save();
  }

  function renderStats() {
    document.getElementById("stars").textContent = state.stars;
    document.getElementById("learned").textContent = ALL_WORDS.filter(isLearned).length;
  }

  // ---------- streak ----------
  const dateKey = (d) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const today = () => dateKey(new Date());
  function yesterday() {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    return dateKey(d);
  }
  const doneToday = () => state.streak.lastDate === today() && state.streak.count > 0;
  // A streak only counts while it can still be continued (done today or yesterday).
  const currentStreak = () =>
    [today(), yesterday()].includes(state.streak.lastDate) ? state.streak.count : 0;
  function completeDaily() {
    if (doneToday()) return;
    const s = state.streak;
    s.count = s.lastDate === yesterday() && s.count > 0 ? s.count + 1 : 1;
    s.lastDate = today();
    save();
  }

  // ---------- helpers ----------
  const shuffle = (a) => {
    a = a.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };
  const sample = (a, n) => shuffle(a).slice(0, n);
  const attr = (s) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
  const reducedMotion = () => window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;

  let voice = null;
  function pickVoice() {
    const voices = speechSynthesis.getVoices();
    voice = voices.find((v) => v.lang === "en-US" && /female|samantha|google us/i.test(v.name)) ||
      voices.find((v) => v.lang === "en-US") || voices.find((v) => v.lang.startsWith("en")) || null;
  }
  if (TTS) {
    pickVoice();
    speechSynthesis.onvoiceschanged = pickVoice;
  }
  function speak(text, slow) {
    if (!TTS) return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "en-US";
    u.rate = slow ? 0.6 : 0.85;
    if (voice) u.voice = voice;
    speechSynthesis.speak(u);
  }
  function autoSpeak(text) {
    if (state.settings.autoRead) speak(text);
  }
  function stopSpeech() {
    if (TTS) speechSynthesis.cancel();
  }
  // 🔊 and 🐢 buttons; clicks are handled by the delegated [data-say] listener below.
  const sayBtns = (text) => TTS ? `
    <span class="say">
      <button class="speak" data-say="${attr(text)}" aria-label="Listen" title="Listen">🔊</button>
      <button class="speak slow" data-say="${attr(text)}" data-slow aria-label="Listen slowly" title="Listen slowly">🐢</button>
    </span>` : "";

  const autoBtn = document.getElementById("autoread");
  function renderAutoRead() {
    const on = TTS && state.settings.autoRead;
    autoBtn.setAttribute("aria-pressed", String(on));
    autoBtn.textContent = `Auto-read: ${on ? "On" : "Off"}`;
    autoBtn.disabled = !TTS;
    if (!TTS) autoBtn.setAttribute("aria-disabled", "true");
  }
  autoBtn.addEventListener("click", () => {
    state.settings.autoRead = !state.settings.autoRead;
    if (!state.settings.autoRead) stopSpeech();
    save();
    renderAutoRead();
  });

  let toastTimer;
  function toast(msg) {
    const t = document.getElementById("toast");
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("show"), 1400);
  }
  function confetti() {
    if (reducedMotion()) return;
    const bits = ["⭐", "🎉", "✨", "🌟", "🎈"];
    for (let i = 0; i < 18; i++) {
      const s = document.createElement("span");
      s.className = "confetti";
      s.setAttribute("aria-hidden", "true");
      s.textContent = bits[i % bits.length];
      s.style.left = `calc((100% - 2.5rem) * ${Math.random()})`;
      s.style.animationDelay = Math.random() * 0.4 + "s";
      document.body.appendChild(s);
      setTimeout(() => s.remove(), 2000);
    }
  }
  const praise = () => sample(["Great job!", "Awesome!", "You got it!", "Super!", "Well done!"], 1)[0];
  const highlight = (sentence, word) =>
    sentence.replace(new RegExp(`\\b(${word}\\w*)`, "i"), "<mark>$1</mark>");
  const blankOut = (sentence, word) =>
    sentence.replace(new RegExp(`\\b${word}(\\w*)`, "i"), (_, rest) => "_".repeat(word.length) + rest);

  // Due words first (weakest first), then new words, then the rest.
  function pickRound(pool) {
    const due = shuffle(pool.filter(isDue)).sort((a, b) => box(a) - box(b));
    const fresh = shuffle(pool.filter(isNew));
    const rest = shuffle(pool.filter((w) => !isDue(w) && !isNew(w))).sort((a, b) => box(a) - box(b));
    return [...due, ...fresh, ...rest].slice(0, ROUND_SIZE);
  }

  // Exactly DAILY_SIZE words: <=4 weakest due, <=3 new (CATEGORIES order), seen-not-due,
  // then more new, then more due.
  function pickDaily() {
    const weakest = (list) => shuffle(list).sort((a, b) => box(a) - box(b));
    const due = weakest(ALL_WORDS.filter(isDue));
    const fresh = ALL_WORDS.filter(isNew);
    const seen = weakest(ALL_WORDS.filter((w) => !isNew(w) && !isDue(w)));
    const picked = [];
    const take = (list, max) => {
      for (const w of list) {
        if (picked.length >= DAILY_SIZE || max <= 0) break;
        if (!picked.includes(w)) {
          picked.push(w);
          max--;
        }
      }
    };
    take(due, 4);
    take(fresh, 3);
    take(seen, Infinity);
    take(fresh, Infinity);
    take(due, Infinity);
    return picked;
  }

  // ---------- home ----------
  const MODES = [
    { id: "learn", icon: "🃏", name: "Learn", desc: "Flip picture cards" },
    { id: "quiz", icon: "🎯", name: "Quiz", desc: "Pick the right answer" },
    { id: "spell", icon: "🔤", name: "Spell", desc: "Build the word" },
  ];
  const STAGE_NAMES = { learn: "Learn", quiz: "Quiz", spell: "Spell" };
  const STATUS = {
    new: { icon: "🆕", label: "New" },
    practicing: { icon: "🌱", label: "Practicing" },
    learned: { icon: "🏆", label: "Learned" },
  };
  const status = (w) => (isNew(w) ? "new" : isLearned(w) ? "learned" : "practicing");

  function home() {
    keyHandler = null;
    roundId++;
    const dueCount = ALL_WORDS.filter(isDue).length;
    const streak = currentStreak();
    app.innerHTML = `
      ${TTS ? "" : `<p class="notice" role="note"><span aria-hidden="true">🔇</span> Sound isn't available in this browser — you can still play by reading.</p>`}
      <h1>Hi! What do you want to do today?</h1>
      <button class="daily" id="daily">
        <span class="big" aria-hidden="true">🌟</span>
        <span class="daily-text">
          <b>Daily Practice</b>
          <small>${doneToday() ? "Today's practice done ✅ — practice again?" : `${DAILY_SIZE} words · Learn, Quiz and Spell`}</small>
          ${streak ? `<small class="streak">🔥 ${streak}-day streak</small>` : ""}
        </span>
      </button>
      <div class="modes">
        ${MODES.map((m) => `
          <button class="mode ${m.id === mode ? "active" : ""}" data-mode="${m.id}" aria-pressed="${m.id === mode}">
            <span class="big" aria-hidden="true">${m.icon}</span><b>${m.name}</b><small>${m.desc}</small>
          </button>`).join("")}
      </div>
      <h2>Pick a topic</h2>
      <div class="cats">
        <button class="cat" data-cat="review">
          <div class="icon" aria-hidden="true">🔁</div><b>Review</b>
          <small class="muted">${dueCount ? `${dueCount} word${dueCount > 1 ? "s" : ""} ready to review` : "Words you practiced before"}</small>
        </button>
        ${CATEGORIES.map((c) => {
          const words = ALL_WORDS.filter((w) => w.cat === c.id);
          const learned = words.filter(isLearned).length;
          return `
          <div class="cat-card">
            <button class="cat" data-cat="${c.id}">
              <div class="icon" aria-hidden="true">${c.icon}</div><b>${c.name}</b>
              <small class="muted">${learned} / ${words.length} learned</small>
              <div class="bar"><i style="width:${(learned / words.length) * 100}%"></i></div>
            </button>
            <button class="see-words" data-words="${c.id}" aria-label="See words in ${c.name}">📋 See words</button>
          </div>`;
        }).join("")}
      </div>`;
    document.getElementById("daily").addEventListener("click", startDaily);
    const modeButtons = app.querySelectorAll("[data-mode]");
    modeButtons.forEach((b) =>
      b.addEventListener("click", () => {
        mode = b.dataset.mode;
        modeButtons.forEach((x) => {
          x.classList.toggle("active", x === b);
          x.setAttribute("aria-pressed", x === b);
        });
      })
    );
    app.querySelectorAll("[data-cat]").forEach((b) =>
      b.addEventListener("click", () => start(b.dataset.cat))
    );
    app.querySelectorAll("[data-words]").forEach((b) =>
      b.addEventListener("click", () => showWords(b.dataset.words, b))
    );
  }

  function showWords(catId, opener) {
    stopSpeech();
    const c = CATEGORIES.find((x) => x.id === catId);
    const words = ALL_WORDS.filter((w) => w.cat === catId);
    const count = (s) => words.filter((w) => status(w) === s).length;
    const d = document.createElement("dialog");
    d.className = "words-dialog";
    d.setAttribute("aria-labelledby", "words-title");
    d.innerHTML = `
      <div class="dialog-head">
        <h2 id="words-title"><span aria-hidden="true">${c.icon}</span> ${c.name}</h2>
        <button class="btn ghost close" data-close>Close</button>
      </div>
      <p class="counts">${Object.keys(STATUS).map((s) =>
        `<span class="count-${s}"><span aria-hidden="true">${STATUS[s].icon}</span> ${STATUS[s].label}: <b>${count(s)}</b></span>`).join("")}</p>
      <ul class="word-list">
        ${words.map((w) => {
          const s = status(w);
          return `<li data-status="${s}"><span class="pic-sm" aria-hidden="true">${w.pic}</span><b>${w.word}</b>
            <span class="status status-${s}"><span aria-hidden="true">${STATUS[s].icon}</span> ${STATUS[s].label}</span></li>`;
        }).join("")}
      </ul>`;
    document.body.appendChild(d);
    d.addEventListener("close", () => {
      d.remove();
      opener.focus();
    });
    d.querySelector("[data-close]").addEventListener("click", () => d.close());
    d.showModal();
  }

  function startRound(round, roundMode, again) {
    const ctx = { id: ++roundId, mode: roundMode, round, i: 0, correct: 0, stars: 0, missed: new Set(), again };
    render(ctx);
  }
  function start(catId) {
    let pool = catId === "review" ? ALL_WORDS.filter((w) => !isNew(w)) : ALL_WORDS.filter((w) => w.cat === catId);
    if (!pool.length) {
      toast("Learn some words first!");
      return;
    }
    startRound(pickRound(pool), mode, () => start(catId));
  }
  function replay(words, roundMode) {
    startRound(shuffle(words), roundMode, () => replay(words, roundMode));
  }
  function startDaily() {
    const words = pickDaily();
    const fresh = words.filter(isNew);
    const stages = [fresh.length && ["learn", fresh], ["quiz", words], ["spell", words]].filter(Boolean);
    const round = [];
    const plan = [];
    stages.forEach(([stage, list], n) =>
      list.forEach((w) => {
        round.push(w);
        plan.push({ stage, step: n + 1 });
      })
    );
    const ctx = {
      id: ++roundId, daily: true, words, round, plan, steps: stages.length,
      i: 0, correct: 0, stars: 0, missed: new Set(), quizOk: {}, again: startDaily,
    };
    render(ctx);
  }

  const CARDS = { learn: learnCard, quiz: quizCard, spell: spellCard };
  const stageLabel = (ctx) => {
    const p = ctx.plan[ctx.i];
    return `Step ${p.step} of ${ctx.steps}: ${STAGE_NAMES[p.stage]}`;
  };
  function render(ctx) {
    if (!ctx.daily) return CARDS[ctx.mode](ctx);
    const stage = ctx.plan[ctx.i].stage;
    CARDS[stage](ctx);
    if (ctx.i === 0 || ctx.plan[ctx.i - 1].stage !== stage) toast(stageLabel(ctx));
  }

  function header(ctx) {
    return `
      <div class="progress-row">
        <button class="link" data-go="home">← Home</button>
        ${ctx.daily ? `<span class="stage">${stageLabel(ctx)}</span>` : ""}
        <span class="muted">${ctx.i + 1} / ${ctx.round.length}</span>
      </div>
      <div class="bar"><i style="width:${(ctx.i / ctx.round.length) * 100}%"></i></div>`;
  }
  function next(ctx) {
    if (ctx.id !== roundId) return;
    ctx.i++;
    if (ctx.i >= ctx.round.length) finish(ctx);
    else render(ctx);
  }

  // ---------- learn ----------
  function learnCard(ctx) {
    const w = ctx.round[ctx.i];
    app.innerHTML = `
      <div class="panel">
        ${header(ctx)}
        <div class="flash" id="flash" tabindex="0" title="Press Enter to flip">
          <div class="flash-inner">
            <div class="face front">
              <div class="pic">${w.pic}</div>
              <div class="word">${w.word}</div>
              ${sayBtns(w.word)}
              <div class="hint">Tap the card to see it in a sentence</div>
            </div>
            <div class="face back" inert>
              <div class="pic" style="font-size:3.5rem">${w.pic}</div>
              <div class="sentence">${highlight(w.sentence, w.word)}</div>
              ${sayBtns(w.sentence)}
            </div>
          </div>
        </div>
        <div class="btns">
          <button class="btn red" id="again">🔁 Practice again</button>
          <button class="btn green" id="know">✅ I know it</button>
        </div>
      </div>`;
    const flash = document.getElementById("flash");
    const flip = () => {
      const flipped = flash.classList.toggle("flipped");
      flash.querySelector(".front").inert = flipped;
      flash.querySelector(".back").inert = !flipped;
      if (flipped) autoSpeak(w.sentence);
    };
    flash.addEventListener("click", (e) => {
      if (!e.target.closest(".speak")) flip();
    });
    flash.addEventListener("keydown", (e) => {
      if (e.target === flash && (e.key === "Enter" || e.key === " ")) {
        e.preventDefault();
        flip();
      }
    });
    document.getElementById("know").onclick = () => {
      if (!ctx.daily) {
        grade(w, true);
        ctx.correct++;
      }
      ctx.stars++;
      addStars(1);
      next(ctx);
    };
    document.getElementById("again").onclick = () => {
      ctx.missed.add(w.word);
      if (!ctx.daily) {
        grade(w, false);
        if (!w.retry) ctx.round.push({ ...w, retry: true });
      }
      next(ctx);
    };
    autoSpeak(w.word);
  }

  // ---------- quiz ----------
  function quizCard(ctx) {
    const w = ctx.round[ctx.i];
    const showPic = Math.random() < 0.5;
    const pool = ALL_WORDS.filter((x) => x.word !== w.word && x.pic !== w.pic);
    const sameCat = pool.filter((x) => x.cat === w.cat);
    const distractors = sample(sameCat.length >= 3 ? sameCat : pool, 3);
    const options = shuffle([w, ...distractors]);
    app.innerHTML = `
      <div class="panel">
        ${header(ctx)}
        <p class="muted">${showPic ? "Which word matches the picture?" : "Which picture matches the word?"}</p>
        ${showPic ? `<div class="pic">${w.pic}</div>` : `<div class="word">${w.word}</div>`}
        ${sayBtns(w.word)}
        <div class="choices">
          ${options.map((o) => `
            <button class="choice ${showPic ? "" : "pic-choice"}" data-word="${o.word}">${showPic ? o.word : o.pic}</button>`).join("")}
        </div>
      </div>`;
    let answered = false;
    app.querySelectorAll(".choice").forEach((b) =>
      b.addEventListener("click", () => {
        if (answered) return;
        answered = true;
        const ok = b.dataset.word === w.word;
        b.classList.add(ok ? "right" : "wrong");
        if (!ok) app.querySelector(`.choice[data-word="${w.word}"]`).classList.add("right");
        if (ctx.daily) ctx.quizOk[w.word] = ok;
        else grade(w, ok);
        if (ok) {
          if (!ctx.daily) ctx.correct++;
          ctx.stars++;
          addStars(1);
          confetti();
          toast(praise());
        } else {
          ctx.missed.add(w.word);
          toast(`It's "${w.word}"`);
        }
        autoSpeak(w.word);
        setTimeout(() => next(ctx), ok ? 1100 : 1900);
      })
    );
    if (!showPic) autoSpeak(w.word);
  }

  // ---------- spell ----------
  function spellCard(ctx) {
    const w = ctx.round[ctx.i];
    const letters = w.word.split("");
    const extras = sample("abcdefghijklmnopqrstuvwxyz".split("").filter((c) => !letters.includes(c)), 2);
    const tiles = shuffle([...letters, ...extras]);
    let pos = 0;
    let mistakes = 0;
    app.innerHTML = `
      <div class="panel">
        ${header(ctx)}
        <p class="muted">Listen and spell the word</p>
        <div class="pic">${w.pic}</div>
        ${sayBtns(w.word)}
        <div class="sentence">${blankOut(w.sentence, w.word)}</div>
        <div class="slots">${letters.map(() => `<div class="slot"></div>`).join("")}</div>
        <div class="tiles">${tiles.map((c, i) => `<button class="tile" data-i="${i}">${c}</button>`).join("")}</div>
        <div class="btns"><button class="btn ghost" id="hint">💡 Hint</button></div>
      </div>`;
    const slots = app.querySelectorAll(".slot");
    const tileEls = [...app.querySelectorAll(".tile")];

    function tryLetter(c, tileEl) {
      if (pos >= letters.length) return;
      const slot = slots[pos];
      if (c === letters[pos]) {
        slot.textContent = c;
        slot.className = "slot ok";
        const t = tileEl || tileEls.find((t) => !t.disabled && t.textContent === c);
        if (t) t.disabled = true;
        pos++;
        if (pos === letters.length) done();
      } else {
        mistakes++;
        slot.textContent = c;
        slot.className = "slot bad";
        setTimeout(() => {
          if (slot.classList.contains("bad")) { slot.textContent = ""; slot.className = "slot"; }
        }, 450);
      }
    }
    function done() {
      keyHandler = null;
      const perfect = mistakes === 0;
      if (ctx.daily) {
        const ok = perfect && ctx.quizOk[w.word] === true;
        grade(w, ok);
        if (ok) ctx.correct++;
        if (ctx.i === ctx.round.length - 1) completeDaily();
      } else {
        grade(w, perfect);
        if (perfect) ctx.correct++;
      }
      if (perfect) {
        ctx.stars += 2;
        addStars(2);
        confetti();
        toast(praise() + " +2 ⭐");
      } else {
        ctx.missed.add(w.word);
        ctx.stars++;
        addStars(1);
        toast("Nice! Keep practicing.");
      }
      autoSpeak(w.word);
      setTimeout(() => next(ctx), 1300);
    }
    function onKey(e) {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (/^[a-z]$/i.test(e.key)) tryLetter(e.key.toLowerCase());
    }
    tileEls.forEach((t) => t.addEventListener("click", () => tryLetter(t.textContent, t)));
    document.getElementById("hint").onclick = () => {
      mistakes++;
      tryLetter(letters[pos]);
    };
    keyHandler = onKey;
    autoSpeak(w.word);
  }

  // ---------- finish ----------
  function finish(ctx) {
    keyHandler = null;
    const total = ctx.daily ? ctx.words.length : ctx.round.length;
    const great = ctx.correct >= total * 0.8;
    const missed = [...ctx.missed].map((word) => ALL_WORDS.find((w) => w.word === word));
    const streak = currentStreak();
    app.innerHTML = `
      <div class="panel done">
        <div class="pic" aria-hidden="true">${great ? "🏆" : "🌱"}</div>
        <h1>${great ? "Amazing work!" : "Good practice!"}</h1>
        <p class="sentence">You got <b>${ctx.correct}</b> of <b>${total}</b> and earned <b>${ctx.stars}</b> ⭐</p>
        ${ctx.daily ? `<p class="streak">Today's practice done ✅ · 🔥 ${streak}-day streak</p>` : ""}
        <div class="recap">
          ${missed.length ? `
            <h2>Words to practice</h2>
            <ul class="missed">
              ${missed.map((w) => `
                <li><span class="pic-sm" aria-hidden="true">${w.pic}</span><b>${w.word}</b>${sayBtns(w.word)}</li>`).join("")}
            </ul>` : `<p class="perfect">No missed words — perfect!</p>`}
        </div>
        <div class="btns" style="margin-top:20px">
          <button class="btn ghost" data-go="home">🏠 Home</button>
          ${missed.length ? `<button class="btn red" id="replay">🔁 Practice missed words</button>` : ""}
          <button class="btn green" id="again">▶️ Play again</button>
        </div>
      </div>`;
    if (great) confetti();
    document.getElementById("again").onclick = ctx.again;
    if (missed.length) {
      document.getElementById("replay").onclick = () => replay(missed, ctx.daily ? "quiz" : ctx.mode);
    }
  }

  document.addEventListener("click", (e) => {
    const say = e.target.closest("[data-say]");
    if (say) speak(say.dataset.say, "slow" in say.dataset);
    if (e.target.closest("[data-go='home']")) {
      stopSpeech();
      home();
    }
  });

  renderStats();
  renderAutoRead();
  home();
})();
