// =====================================================================
// english.js — ⑥ 영어 일일 학습
// · 오늘의 단어 5개 (words.js) — 발음 듣기, 외웠어요, 복습 목록
// · 오늘의 회화 4문장 (일상 3: DAILY_PHRASES + 업무 1: PHRASES) — 듣기, 따라 말하기 체크
// · 오늘의 실전 문제 3개 (conversations.js QUIZ) — 4지선다, 해설, 정답률
// · 연속 학습일(streak), 누적 학습 단어 수
// 날짜(한국시간)를 기준으로 매일 다른 내용이 나오며, 전체를 한 바퀴 돌 때까지 겹치지 않습니다.
// 저장 이름은 1.0과 같아서 기존 기록이 그대로 이어집니다.
// =====================================================================

(() => {
  const { h, $ } = App;
  const E = CONFIG.english;
  let tab = Store.get("english.tab", "words");
  let hide = Store.get("english.hide", false); // 뜻 가리기 (단어 공부용)

  // 학습 기록
  let learned = Store.get("learned", []);
  let review = Store.get("review", []);
  let studyDays = Store.get("studyDays", []);
  const spokenKey = () => "spoken." + App.today();
  const quizKey = () => "quiz." + App.today();

  // ── 오늘의 항목 고르기 (항상 같은 순서로 섞고 날짜만큼 이동) ──
  const dayNumber = () => App.diffDays("1970-01-01", App.today());
  function seededShuffle(length, seed) {
    const order = [...Array(length).keys()];
    let s = seed;
    const rand = () => { s = (s * 9301 + 49297) % 233280; return s / 233280; };
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    return order;
  }
  function pickToday(list, n, seed) {
    if (!list || !list.length) return [];
    const order = seededShuffle(list.length, seed);
    const start = (dayNumber() * n) % list.length;
    return Array.from({ length: Math.min(n, list.length) }, (_, i) => list[order[(start + i) % list.length]]);
  }

  // ── 발음 듣기 (브라우저 내장 음성) ──
  function speak(text, rate = E.speechRate) {
    if (!("speechSynthesis" in window)) { App.toast("이 브라우저는 음성 기능을 지원하지 않습니다"); return; }
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "en-US";
    u.rate = rate;
    const voices = speechSynthesis.getVoices();
    const v = voices.find((x) => x.lang === "en-US") || voices.find((x) => x.lang && x.lang.startsWith("en"));
    if (v) u.voice = v;
    speechSynthesis.speak(u);
  }

  // ── 학습일·통계 ──
  function markStudied() {
    const t = App.today();
    if (!studyDays.includes(t)) { studyDays.push(t); Store.set("studyDays", studyDays); }
  }
  function streak() {
    const days = new Set(studyDays);
    let k = App.today();
    if (!days.has(k)) k = App.addDays(k, -1); // 오늘 아직 안 했으면 어제부터 계산
    let n = 0;
    while (days.has(k)) { n++; k = App.addDays(k, -1); }
    return n;
  }
  function updateStats() {
    const qs = Store.get("quizStats", { correct: 0, total: 0 });
    const rate = qs.total ? ` · 정답률 ${Math.round((qs.correct / qs.total) * 100)}%` : "";
    $("#englishStats").textContent = `🔥 ${streak()}일 연속 · 누적 ${learned.length}단어${rate}`;
  }

  const miniBtn = (text, onclick, on = false) => h("button", { class: "mini-btn" + (on ? " on" : ""), type: "button", text, onclick });

  // ── 화면 ──
  function render() {
    const body = $("#englishBody");
    body.innerHTML = "";
    updateStats();
    const tabs = h("div", { class: "tabs" });
    [["words", "오늘의 단어"], ["phrases", "오늘의 회화"], ["quiz", "실전 문제"], ["review", `복습 목록${review.length ? " " + review.length : ""}`]]
      .forEach(([v, label]) => tabs.append(h("button", { class: "tab" + (tab === v ? " active" : ""), type: "button", text: label,
        onclick: () => { tab = v; Store.set("english.tab", v); render(); } })));
    // 뜻 가리기 버튼: 켜면 한글 뜻·해석이 가려지고, 가려진 칸을 누르면 그 칸만 보임
    tabs.append(h("button", { class: "tab-tool" + (hide ? " on" : ""), type: "button", title: "한글 뜻을 가리고 영어만 보며 떠올리기",
      text: hide ? "🙈 뜻 가리는 중" : "🙈 뜻 가리기", onclick: () => { hide = !hide; Store.set("english.hide", hide); render(); } }));
    body.classList.toggle("en-hide", hide);
    body.append(tabs);
    ({ words: renderWords, phrases: renderPhrases, quiz: renderQuiz, review: renderReview })[tab](body);
  }

  function renderWords(body) {
    const grid = h("div", { class: "word-grid" });
    // 일상 단어 위주: 업무 단어는 config의 businessWords 개수만큼 (기본: 일상 4 + 업무 1)
    const nWorkW = Math.min(E.businessWords ?? 0, E.wordsPerDay);
    const dailyW = pickToday(typeof DAILY_WORDS !== "undefined" ? DAILY_WORDS : [], E.wordsPerDay - nWorkW, 11);
    const workW = nWorkW ? pickToday(typeof WORDS !== "undefined" ? WORDS : [], nWorkW, 7).map((x) => ({ ...x, biz: true })) : [];
    [...dailyW, ...workW].forEach((w) => {
      const isLearned = learned.includes(w.word);
      const inReview = review.includes(w.word);
      grid.append(h("div", { class: "word-card" + (isLearned ? " learned" : "") },
        h("div", { class: "word-top" }, h("span", { class: "word", text: w.word }), h("span", { class: "ipa", text: w.ipa }), w.biz ? h("span", { class: "biz-tag", text: "업무" }) : null, h("span", { class: "level " + w.level, text: w.level })),
        h("p", { class: "meaning masked", text: w.meaning }),
        h("p", { class: "example", text: w.example }),
        h("p", { class: "example-ko masked", text: w.exampleKo }),
        h("div", { class: "btn-row" },
          miniBtn("🔊 단어", () => speak(w.word)),
          miniBtn("🔊 예문", () => speak(w.example)),
          miniBtn(isLearned ? "✔ 외웠어요" : "외웠어요", () => {
            learned = isLearned ? learned.filter((x) => x !== w.word) : [...learned, w.word];
            Store.set("learned", learned);
            if (!isLearned) markStudied();
            render();
          }, isLearned),
          miniBtn(inReview ? "📌 복습 중" : "복습에 추가", () => {
            review = inReview ? review.filter((x) => x !== w.word) : [...review, w.word];
            Store.set("review", review);
            render();
          }, inReview))));
    });
    body.append(grid);
  }

  function renderPhrases(body) {
    const spoken = Store.get(spokenKey(), []);
    const list = h("div", { class: "phrase-list" });
    // 일상 회화 위주: 업무 문장은 config의 businessPhrases 개수만큼만 섞음 (기본 0)
    const nWork = Math.min(E.businessPhrases || 0, E.phrasesPerDay);
    const daily = pickToday(typeof DAILY_PHRASES !== "undefined" ? DAILY_PHRASES : [], E.phrasesPerDay - nWork, 5);
    // 업무 회화 목록에 섞여 있던 일상·운동 문장은 빼고 고름
    const workPool = (typeof PHRASES !== "undefined" ? PHRASES : []).filter((x) => !["일상", "운동"].includes(x.situation));
    const work = nWork ? pickToday(workPool, nWork, 3).map((x) => ({ ...x, situation: "업무 · " + x.situation })) : [];
    [...daily, ...work].forEach((p) => {
      const done = spoken.includes(p.en);
      list.append(h("div", { class: "phrase-card" },
        h("div", { class: "phrase-sit", text: "# " + p.situation }),
        h("p", { class: "phrase-en", text: p.en }),
        h("p", { class: "phrase-ko masked", text: p.ko }),
        h("div", { class: "btn-row" },
          miniBtn("🔊 듣기", () => speak(p.en)),
          miniBtn("🐢 천천히", () => speak(p.en, 0.6)),
          miniBtn(done ? "✔ 따라 말했어요" : "따라 말하기 완료", () => {
            Store.set(spokenKey(), done ? spoken.filter((x) => x !== p.en) : [...spoken, p.en]);
            if (!done) markStudied();
            render();
          }, done))));
    });
    body.append(list);
  }

  function renderQuiz(body) {
    const answers = Store.get(quizKey(), {}); // { 문제번호: 고른 보기 }
    const list = h("div", { class: "quiz-list" });
    const all = typeof QUIZ !== "undefined" ? QUIZ : [];
    pickToday(all, E.quizPerDay, 11).forEach((q) => {
      const id = String(all.indexOf(q));
      const picked = answers[id];
      const done = picked !== undefined;
      const card = h("div", { class: "quiz-card" },
        h("div", { class: "phrase-sit", text: "# " + q.situation }),
        h("p", { class: "quiz-q", text: q.q }),
        h("p", { class: "phrase-en", text: q.sentence }));
      const opts = h("div", { class: "quiz-opts" });
      q.choices.forEach((c, i) => {
        const cls = done ? (i === q.answer ? " correct" : i === picked ? " wrong" : "") : "";
        opts.append(h("button", { class: "quiz-opt" + cls, type: "button", disabled: done, text: `${i + 1}. ${c}`, onclick: () => {
          answers[id] = i;
          Store.set(quizKey(), answers);
          const qs = Store.get("quizStats", { correct: 0, total: 0 });
          qs.total++;
          if (i === q.answer) qs.correct++;
          Store.set("quizStats", qs);
          markStudied();
          App.toast(i === q.answer ? "정답입니다! 👏" : "아쉬워요. 해설을 확인해 보세요");
          render();
        } }));
      });
      card.append(opts);
      if (done) {
        card.append(h("p", { class: "quiz-explain", text: `${picked === q.answer ? "✔ 정답" : "✘ 오답"} · ${q.explain}` }),
          h("div", { class: "btn-row", style: "margin-top:8px" },
            miniBtn("🔊 문장 듣기", () => speak(q.sentence.replace("___", q.choices[q.answer])))));
      }
      list.append(card);
    });
    body.append(list);
  }

  function renderReview(body) {
    if (!review.length) {
      body.append(h("p", { class: "empty", text: "복습할 단어가 없습니다. 모르는 단어에서 '복습에 추가'를 눌러 보세요." }));
      return;
    }
    review.forEach((word) => {
      const w = [...(typeof DAILY_WORDS !== "undefined" ? DAILY_WORDS : []), ...(typeof WORDS !== "undefined" ? WORDS : [])].find((x) => x.word === word);
      if (!w) return;
      body.append(h("div", { class: "review-item" },
        h("span", { class: "word", text: w.word }),
        h("span", { class: "ipa", text: w.ipa }),
        h("p", { class: "meaning masked", text: w.meaning }),
        miniBtn("🔊", () => speak(w.word)),
        miniBtn("외웠어요 · 제거", () => {
          review = review.filter((x) => x !== word);
          if (!learned.includes(word)) { learned = [...learned, word]; Store.set("learned", learned); markStudied(); }
          Store.set("review", review);
          render();
        })));
    });
  }

  App.register("english", {
    init() {
      if ("speechSynthesis" in window) speechSynthesis.getVoices(); // 음성 목록 미리 불러오기
      // 가려진 뜻을 누르면 그 칸만 보이기/다시 가리기
      $("#englishBody").addEventListener("click", (e) => {
        const m = hide && e.target.closest(".masked");
        if (m) m.classList.toggle("peek");
      });
      render();
      App.on("daychange", render); // 자정이 지나면 새 단어·문장·문제
    },
  });
})();
