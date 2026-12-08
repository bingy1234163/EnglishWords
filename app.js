(() => {
  const STORE_KEY = "englishwords.v1";
  const ROUND_SIZE = 8;
  const DAY = 24 * 60 * 60 * 1000;
  // Leitner box -> days until the word is due again.
  const INTERVALS = [0, 1, 2, 4, 7, 14];
  const LEARNED_BOX = 2;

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
    try {
      const s = JSON.parse(localStorage.getItem(STORE_KEY));
      if (s && s.progress) return s;
    } catch (_) {}
    return { stars: 0, progress: {} };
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

  let voice = null;
  function pickVoice() {
    const voices = speechSynthesis.getVoices();
    voice = voices.find((v) => v.lang === "en-US" && /female|samantha|google us/i.test(v.name)) ||
      voices.find((v) => v.lang === "en-US") || voices.find((v) => v.lang.startsWith("en")) || null;
  }
  if ("speechSynthesis" in window) {
    pickVoice();
    speechSynthesis.onvoiceschanged = pickVoice;
  }
  function speak(text) {
    if (!("speechSynthesis" in window)) return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "en-US";
    u.rate = 0.85;
    if (voice) u.voice = voice;
    speechSynthesis.speak(u);
  }

  let toastTimer;
  function toast(msg) {
    const t = document.getElementById("toast");
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.hidden = true), 1400);
  }
  function confetti() {
    const bits = ["⭐", "🎉", "✨", "🌟", "🎈"];
    for (let i = 0; i < 18; i++) {
      const s = document.createElement("span");
      s.className = "confetti";
      s.textContent = bits[i % bits.length];
      s.style.left = Math.random() * 100 + "vw";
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

  // ---------- home ----------
  const MODES = [
    { id: "learn", icon: "🃏", name: "Learn", desc: "Flip picture cards" },
    { id: "quiz", icon: "🎯", name: "Quiz", desc: "Pick the right answer" },
    { id: "spell", icon: "🔤", name: "Spell", desc: "Build the word" },
  ];

  function home() {
    keyHandler = null;
    roundId++;
    const dueCount = ALL_WORDS.filter(isDue).length;
    app.innerHTML = `
      <h1>Hi! What do you want to do today?</h1>
      <div class="modes">
        ${MODES.map((m) => `
          <button class="mode ${m.id === mode ? "active" : ""}" data-mode="${m.id}">
            <span class="big">${m.icon}</span><b>${m.name}</b><small>${m.desc}</small>
          </button>`).join("")}
      </div>
      <h2>Pick a topic</h2>
      <div class="cats">
        <button class="cat" data-cat="review">
          <div class="icon">🔁</div><b>Review</b>
          <small class="muted">${dueCount ? `${dueCount} word${dueCount > 1 ? "s" : ""} ready to review` : "Words you practiced before"}</small>
        </button>
        ${CATEGORIES.map((c) => {
          const words = ALL_WORDS.filter((w) => w.cat === c.id);
          const learned = words.filter(isLearned).length;
          return `
          <button class="cat" data-cat="${c.id}">
            <div class="icon">${c.icon}</div><b>${c.name}</b>
            <small class="muted">${learned} / ${words.length} learned</small>
            <div class="bar"><i style="width:${(learned / words.length) * 100}%"></i></div>
          </button>`;
        }).join("")}
      </div>`;
    app.querySelectorAll("[data-mode]").forEach((b) =>
      b.addEventListener("click", () => { mode = b.dataset.mode; home(); })
    );
    app.querySelectorAll("[data-cat]").forEach((b) =>
      b.addEventListener("click", () => start(b.dataset.cat))
    );
  }

  function start(catId) {
    let pool = catId === "review" ? ALL_WORDS.filter((w) => !isNew(w)) : ALL_WORDS.filter((w) => w.cat === catId);
    if (!pool.length) {
      toast("Learn some words first!");
      return;
    }
    const round = pickRound(pool);
    const ctx = { id: ++roundId, catId, round, i: 0, correct: 0, stars: 0 };
    ({ learn: learnCard, quiz: quizCard, spell: spellCard })[mode](ctx);
  }

  function header(ctx) {
    return `
      <div class="progress-row">
        <button class="link" data-go="home">← Topics</button>
        <span class="muted">${ctx.i + 1} / ${ctx.round.length}</span>
      </div>
      <div class="bar"><i style="width:${(ctx.i / ctx.round.length) * 100}%"></i></div>`;
  }
  function next(ctx, render) {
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
        <div class="flash" id="flash" tabindex="0" role="button" aria-label="Flip card">
          <div class="flash-inner">
            <div class="face front">
              <div class="pic">${w.pic}</div>
              <div class="word">${w.word}</div>
              <button class="speak" data-say="word" title="Listen">🔊</button>
              <div class="hint">Tap the card to see it in a sentence</div>
            </div>
            <div class="face back">
              <div class="pic" style="font-size:3.5rem">${w.pic}</div>
              <div class="sentence">${highlight(w.sentence, w.word)}</div>
              <button class="speak" data-say="sentence" title="Listen">🔊</button>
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
      flash.classList.toggle("flipped");
      if (flash.classList.contains("flipped")) speak(w.sentence);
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
    app.querySelectorAll("[data-say]").forEach((b) =>
      b.addEventListener("click", () => speak(b.dataset.say === "word" ? w.word : w.sentence))
    );
    document.getElementById("know").onclick = () => {
      grade(w, true);
      ctx.correct++;
      ctx.stars++;
      addStars(1);
      next(ctx, learnCard);
    };
    document.getElementById("again").onclick = () => {
      grade(w, false);
      if (!w.retry) ctx.round.push({ ...w, retry: true });
      next(ctx, learnCard);
    };
    speak(w.word);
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
        <button class="speak" id="say" title="Listen">🔊</button>
        <div class="choices">
          ${options.map((o) => `
            <button class="choice ${showPic ? "" : "pic-choice"}" data-word="${o.word}">${showPic ? o.word : o.pic}</button>`).join("")}
        </div>
      </div>`;
    document.getElementById("say").onclick = () => speak(w.word);
    let answered = false;
    app.querySelectorAll(".choice").forEach((b) =>
      b.addEventListener("click", () => {
        if (answered) return;
        answered = true;
        const ok = b.dataset.word === w.word;
        b.classList.add(ok ? "right" : "wrong");
        if (!ok) app.querySelector(`.choice[data-word="${w.word}"]`).classList.add("right");
        grade(w, ok);
        if (ok) {
          ctx.correct++;
          ctx.stars++;
          addStars(1);
          confetti();
          toast(praise());
        } else {
          toast(`It's "${w.word}"`);
        }
        speak(w.word);
        setTimeout(() => next(ctx, quizCard), ok ? 1100 : 1900);
      })
    );
    if (!showPic) speak(w.word);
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
        <button class="speak" id="say" title="Listen">🔊</button>
        <div class="sentence">${blankOut(w.sentence, w.word)}</div>
        <div class="slots">${letters.map(() => `<div class="slot"></div>`).join("")}</div>
        <div class="tiles">${tiles.map((c, i) => `<button class="tile" data-i="${i}">${c}</button>`).join("")}</div>
        <div class="btns"><button class="btn ghost" id="hint">💡 Hint</button></div>
      </div>`;
    const slots = app.querySelectorAll(".slot");
    const tileEls = [...app.querySelectorAll(".tile")];
    document.getElementById("say").onclick = () => speak(w.word);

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
      grade(w, perfect);
      if (perfect) {
        ctx.correct++;
        ctx.stars += 2;
        addStars(2);
        confetti();
        toast(praise() + " +2 ⭐");
      } else {
        ctx.stars++;
        addStars(1);
        toast("Nice! Keep practicing.");
      }
      speak(w.word);
      setTimeout(() => next(ctx, spellCard), 1300);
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
    speak(w.word);
  }

  // ---------- finish ----------
  function finish(ctx) {
    const total = ctx.round.length;
    const great = ctx.correct >= total * 0.8;
    app.innerHTML = `
      <div class="panel done">
        <div class="pic">${great ? "🏆" : "🌱"}</div>
        <h1>${great ? "Amazing work!" : "Good practice!"}</h1>
        <p class="sentence">You got <b>${ctx.correct}</b> of <b>${total}</b> and earned <b>${ctx.stars}</b> ⭐</p>
        <div class="btns" style="margin-top:20px">
          <button class="btn ghost" data-go="home">🏠 Topics</button>
          <button class="btn green" id="again">▶️ Play again</button>
        </div>
      </div>`;
    if (great) confetti();
    document.getElementById("again").onclick = () => start(ctx.catId);
  }

  document.addEventListener("click", (e) => {
    if (e.target.closest("[data-go='home']")) {
      if ("speechSynthesis" in window) speechSynthesis.cancel();
      home();
    }
  });

  renderStats();
  home();
})();
