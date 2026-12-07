// =====================================================================
// script.js — 대시보드 동작 코드
// 구성: 공통 도구 → 테마 → ①시계 → ②날씨 → ③증시 → ④할 일 → ⑤영어 → 위젯 설정 → 시작
// 데이터 저장은 모두 브라우저의 localStorage(브라우저 안의 작은 저장 공간)를 씁니다.
// =====================================================================

// ─────────────────────────────────────────────────────────────
// 공통 도구
// ─────────────────────────────────────────────────────────────

// 화면 요소를 id로 찾는 짧은 함수
const $ = (id) => document.getElementById(id);

// localStorage 읽기/쓰기 (JSON 형태로 저장, 읽기 실패 시 기본값 반환)
const store = {
  get(key, fallback) {
    try {
      const v = localStorage.getItem("dash." + key);
      return v === null ? fallback : JSON.parse(v);
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    localStorage.setItem("dash." + key, JSON.stringify(value));
  },
};

// 새 HTML 요소를 만드는 도우미 (글자는 textContent로 넣어 안전하게 처리)
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// 날짜를 "2026-12-07" 형식 문자열로 (내 컴퓨터 시간 기준)
function dateKey(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

// 시:분(:초) 형식 문자열
function timeText(d, withSec = false) {
  return d.toLocaleTimeString("ko-KR", {
    hour: "2-digit", minute: "2-digit", second: withSec ? "2-digit" : undefined, hour12: false,
  });
}

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

// ─────────────────────────────────────────────────────────────
// 테마 (다크/라이트)
// ─────────────────────────────────────────────────────────────
function initTheme() {
  const btn = $("themeBtn");
  const update = () => {
    btn.textContent = document.documentElement.dataset.theme === "dark" ? "☀️" : "🌙";
  };
  btn.addEventListener("click", () => {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    localStorage.setItem("dash.theme", next); // 다음에 열어도 유지
    update();
  });
  update();
}

// ─────────────────────────────────────────────────────────────
// ① 날짜·시간 + 인사말
// ─────────────────────────────────────────────────────────────
function greetingFor(hour) {
  if (hour >= 5 && hour < 11) return "좋은 아침이에요 ☀️";
  if (hour >= 11 && hour < 14) return "점심 맛있게 드세요 🍚";
  if (hour >= 14 && hour < 18) return "오후도 힘내세요 💪";
  if (hour >= 18 && hour < 22) return "오늘 하루 수고 많으셨어요 🌇";
  return "편안한 밤 보내세요 🌙";
}

function updateClock() {
  const now = new Date();
  const name = CONFIG.userName ? `${CONFIG.userName}님, ` : "";
  $("greeting").textContent = name + greetingFor(now.getHours());
  $("clockTime").textContent = timeText(now, true);
  $("clockDate").textContent =
    `${now.getFullYear()}년 ${now.getMonth() + 1}월 ${now.getDate()}일 (${WEEKDAYS[now.getDay()]})`;
}

// ─────────────────────────────────────────────────────────────
// ② 날씨 (Open-Meteo, API 키 필요 없음)
// ─────────────────────────────────────────────────────────────

// 날씨 코드(WMO) → [아이콘, 한글 설명]
function weatherInfo(code, isDay = 1) {
  const map = {
    0: [isDay ? "☀️" : "🌙", "맑음"],
    1: [isDay ? "🌤️" : "🌙", "대체로 맑음"],
    2: ["⛅", "구름 조금"],
    3: ["☁️", "흐림"],
    45: ["🌫️", "안개"], 48: ["🌫️", "짙은 안개"],
    51: ["🌦️", "약한 이슬비"], 53: ["🌦️", "이슬비"], 55: ["🌧️", "강한 이슬비"],
    56: ["🌧️", "어는 이슬비"], 57: ["🌧️", "어는 이슬비"],
    61: ["🌦️", "약한 비"], 63: ["🌧️", "비"], 65: ["🌧️", "강한 비"],
    66: ["🌧️", "어는 비"], 67: ["🌧️", "어는 비"],
    71: ["🌨️", "약한 눈"], 73: ["🌨️", "눈"], 75: ["❄️", "많은 눈"], 77: ["🌨️", "싸락눈"],
    80: ["🌦️", "소나기"], 81: ["🌧️", "소나기"], 82: ["⛈️", "강한 소나기"],
    85: ["🌨️", "눈 소나기"], 86: ["❄️", "강한 눈 소나기"],
    95: ["⛈️", "뇌우"], 96: ["⛈️", "우박 동반 뇌우"], 99: ["⛈️", "강한 우박 뇌우"],
  };
  return map[code] || ["🌡️", "알 수 없음"];
}

async function loadWeather() {
  const w = CONFIG.weather;
  const btn = $("weatherRefresh");
  $("weatherCity").textContent = w.cityName;
  btn.classList.add("spinning");

  const url =
    "https://api.open-meteo.com/v1/forecast" +
    `?latitude=${w.latitude}&longitude=${w.longitude}` +
    "&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,is_day" +
    "&daily=weather_code,temperature_2m_max,temperature_2m_min" +
    "&wind_speed_unit=ms&timezone=auto&forecast_days=4";

  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error("HTTP " + res.status);
    const data = await res.json();
    store.set("weatherCache", { data, time: Date.now() }); // 마지막 성공 값 저장
    renderWeather(data);
  } catch (err) {
    console.warn("날씨 불러오기 실패:", err);
    const cache = store.get("weatherCache", null);
    if (cache) {
      renderWeather(cache.data);
      const note = el("p", "muted small status-line error",
        `데이터를 불러오지 못했습니다 (마지막 성공: ${timeText(new Date(cache.time))})`);
      $("weatherBody").appendChild(note);
    } else {
      $("weatherBody").innerHTML = "";
      $("weatherBody").appendChild(el("p", "status-line error", "데이터를 불러오지 못했습니다"));
    }
  } finally {
    btn.classList.remove("spinning");
  }
}

function renderWeather(data) {
  const c = data.current;
  const d = data.daily;
  const [icon, desc] = weatherInfo(c.weather_code, c.is_day);
  const body = $("weatherBody");
  body.innerHTML = "";

  // 현재 날씨 (아이콘 + 기온 + 설명)
  const now = el("div", "weather-now");
  now.appendChild(el("div", "weather-icon", icon));
  const tempBox = el("div");
  tempBox.appendChild(el("div", "weather-temp", `${Math.round(c.temperature_2m)}°`));
  tempBox.appendChild(el("div", "weather-desc",
    `${desc} · 최고 ${Math.round(d.temperature_2m_max[0])}° / 최저 ${Math.round(d.temperature_2m_min[0])}°`));
  now.appendChild(tempBox);
  body.appendChild(now);

  // 체감·습도·풍속
  const meta = el("div", "weather-meta");
  const items = [
    ["체감온도", `${Math.round(c.apparent_temperature)}°`],
    ["습도", `${c.relative_humidity_2m}%`],
    ["풍속", `${c.wind_speed_10m.toFixed(1)} m/s`],
    ["기준 시각", c.time.slice(11, 16)],
  ];
  items.forEach(([label, value]) => {
    const row = el("div");
    row.appendChild(el("span", "muted", label + " "));
    row.appendChild(el("b", "", value));
    meta.appendChild(row);
  });
  body.appendChild(meta);

  // 향후 3일 예보 (daily 배열의 1~3번째 = 내일부터)
  const fc = el("div", "forecast");
  for (let i = 1; i <= 3; i++) {
    const day = new Date(d.time[i] + "T00:00:00");
    const [fIcon, fDesc] = weatherInfo(d.weather_code[i]);
    const box = el("div", "forecast-day");
    box.title = fDesc;
    box.appendChild(el("div", "", `${day.getMonth() + 1}/${day.getDate()} (${WEEKDAYS[day.getDay()]})`));
    box.appendChild(el("div", "icon", fIcon));
    const temps = el("div");
    temps.appendChild(el("span", "hi", `${Math.round(d.temperature_2m_max[i])}°`));
    temps.appendChild(document.createTextNode(" / "));
    temps.appendChild(el("span", "lo", `${Math.round(d.temperature_2m_min[i])}°`));
    box.appendChild(temps);
    fc.appendChild(box);
  }
  body.appendChild(fc);
}

// ─────────────────────────────────────────────────────────────
// ③ 주요 증시 (Yahoo Finance)
//   1순위: 로컬 서버(server.py)의 /api/chart  → 가장 안정적
//   2순위: 무료 중계 서비스(allorigins)       → 더블클릭 실행 시 사용
// ─────────────────────────────────────────────────────────────

// 종목 하나의 원본 데이터(JSON)를 가져오는 함수
async function fetchYahoo(symbol) {
  const yahooUrl =
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=5d&interval=1d`;

  const sources = [];
  // 내 PC(server.py)나 같은 내부망 주소로 열었을 때만 로컬 서버를 먼저 시도
  // (GitHub Pages 같은 인터넷 주소에서는 바로 중계 서비스 사용)
  const isLocal = /^(localhost|127\.|10\.|192\.168\.)/.test(location.hostname);
  if (location.protocol.startsWith("http") && isLocal) {
    sources.push(`/api/chart?symbol=${encodeURIComponent(symbol)}`);
  }
  sources.push(`https://api.allorigins.win/raw?url=${encodeURIComponent(yahooUrl)}`);

  let lastError;
  for (const url of sources) {
    try {
      // 10초 안에 응답이 없으면 포기하고 다음 방법으로
      const res = await fetch(url, { signal: AbortSignal.timeout(10000), cache: "no-store" });
      if (!res.ok) throw new Error("HTTP " + res.status);
      return await res.json();
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError;
}

// 원본 데이터에서 현재가·전일 대비만 뽑아내는 함수
function parseQuote(json) {
  const result = json.chart.result[0];
  const closes = (result.indicators.quote[0].close || []).filter((v) => v !== null);
  const price = result.meta.regularMarketPrice ?? closes[closes.length - 1];
  const prev = closes.length >= 2 ? closes[closes.length - 2] : result.meta.chartPreviousClose;
  const change = price - prev;
  return {
    price,
    change,
    pct: (change / prev) * 100,
    marketTime: result.meta.regularMarketTime * 1000, // 시세 기준 시각
  };
}

// 숫자를 1,234.56 형식으로
const fmt = (n, digits = 2) =>
  n.toLocaleString("ko-KR", { minimumFractionDigits: digits, maximumFractionDigits: digits });

async function loadMarkets() {
  const btn = $("marketRefresh");
  btn.classList.add("spinning");
  $("marketStatus").textContent = "불러오는 중…";
  $("marketStatus").classList.remove("error");

  const cache = store.get("marketCache", {}); // { 심볼: {price, change, pct, savedAt} }

  // 모든 종목을 동시에 요청 (하나가 실패해도 나머지는 표시)
  const results = await Promise.allSettled(
    CONFIG.markets.map((m) => fetchYahoo(m.symbol).then(parseQuote))
  );

  let failCount = 0;
  results.forEach((r, i) => {
    const sym = CONFIG.markets[i].symbol;
    if (r.status === "fulfilled") {
      cache[sym] = { ...r.value, savedAt: Date.now(), stale: false };
    } else {
      failCount++;
      console.warn(`${sym} 불러오기 실패:`, r.reason);
      if (cache[sym]) cache[sym].stale = true; // 예전 값이 있으면 "오래된 값" 표시
    }
  });
  store.set("marketCache", cache);
  renderMarkets(cache);

  // 상태 문구
  const status = $("marketStatus");
  if (failCount === 0) {
    status.textContent = `업데이트: ${timeText(new Date(), true)} · ${CONFIG.marketRefreshMinutes}분마다 자동 갱신`;
  } else {
    const savedTimes = Object.values(cache).map((c) => c.savedAt).filter(Boolean);
    const last = savedTimes.length ? timeText(new Date(Math.max(...savedTimes))) : "없음";
    status.textContent = `데이터를 불러오지 못했습니다 (${failCount}개 항목, 마지막 성공: ${last})`;
    status.classList.add("error");
  }
  btn.classList.remove("spinning");
}

function renderMarkets(cache) {
  const body = $("marketBody");
  body.innerHTML = "";
  let currentGroup = null;

  CONFIG.markets.forEach((m) => {
    // 그룹(한국/미국/환율) 제목
    if (m.group !== currentGroup) {
      currentGroup = m.group;
      body.appendChild(el("div", "market-group-title", m.group));
    }
    const q = cache[m.symbol];
    const row = el("div", "market-row" + (q && q.stale ? " stale" : ""));
    row.appendChild(el("span", "market-name", m.name));

    if (!q) {
      row.appendChild(el("span", "market-price muted", "—"));
      row.appendChild(el("span", "market-change muted", "데이터 없음"));
    } else {
      // 상승=빨강(▲), 하락=파랑(▼)
      const dir = q.change > 0 ? "up" : q.change < 0 ? "down" : "flat";
      const arrow = q.change > 0 ? "▲" : q.change < 0 ? "▼" : "-";
      const priceEl = el("span", "market-price", fmt(q.price));
      priceEl.title = "시세 기준: " + new Date(q.marketTime).toLocaleString("ko-KR");
      row.appendChild(priceEl);
      row.appendChild(el("span", "market-change " + dir,
        `${arrow} ${fmt(Math.abs(q.change))} (${q.pct >= 0 ? "+" : ""}${q.pct.toFixed(2)}%)`));
    }
    body.appendChild(row);
  });
}

// ─────────────────────────────────────────────────────────────
// ④ 할 일 (To-do)
// ─────────────────────────────────────────────────────────────
let todos = store.get("todos", []);   // [{id, text, cat, done, star}]
let todoFilter = "전체";

function saveTodos() {
  store.set("todos", todos);
  renderTodos();
}

function renderTodos() {
  const list = $("todoList");
  list.innerHTML = "";

  // 정렬: 미완료 먼저 → 중요(★) 먼저 → 최근 추가 먼저
  const shown = todos
    .filter((t) => todoFilter === "전체" || t.cat === todoFilter)
    .sort((a, b) => a.done - b.done || b.star - a.star || b.id - a.id);

  if (shown.length === 0) {
    list.appendChild(el("li", "empty", "할 일이 없습니다. 위에서 추가해 보세요!"));
  }

  shown.forEach((t) => {
    const li = el("li", "todo-item" + (t.done ? " done" : ""));

    // 완료 체크
    const check = document.createElement("input");
    check.type = "checkbox";
    check.checked = t.done;
    check.addEventListener("change", () => { t.done = check.checked; saveTodos(); });

    // 중요 표시
    const star = el("button", "star-btn" + (t.star ? " on" : ""), t.star ? "★" : "☆");
    star.title = "중요 표시";
    star.addEventListener("click", () => { t.star = !t.star; saveTodos(); });

    // 삭제
    const del = el("button", "del-btn", "✕");
    del.title = "삭제";
    del.addEventListener("click", () => {
      todos = todos.filter((x) => x.id !== t.id);
      saveTodos();
    });

    li.append(check, el("span", "tag " + t.cat, t.cat), el("span", "todo-text", t.text), star, del);
    list.appendChild(li);
  });

  // 진행률 (현재 필터에 보이는 항목 기준)
  const doneCount = shown.filter((t) => t.done).length;
  const percent = shown.length ? Math.round((doneCount / shown.length) * 100) : 0;
  $("todoPercent").textContent = `${percent}% (${doneCount}/${shown.length})`;
  $("todoBar").style.width = percent + "%";
}

function initTodos() {
  // 추가
  $("todoForm").addEventListener("submit", (e) => {
    e.preventDefault(); // 페이지 새로고침 막기
    const text = $("todoInput").value.trim();
    if (!text) return;
    todos.push({ id: Date.now(), text, cat: $("todoCategory").value, done: false, star: false });
    $("todoInput").value = "";
    saveTodos();
  });

  // 카테고리 필터 버튼
  document.querySelectorAll("#todoFilters .chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      todoFilter = chip.dataset.filter;
      document.querySelectorAll("#todoFilters .chip").forEach((c) => c.classList.toggle("active", c === chip));
      renderTodos();
    });
  });
  renderTodos();
}

// ─────────────────────────────────────────────────────────────
// ⑤ 영어 일일 학습
// ─────────────────────────────────────────────────────────────

// 오늘이 1970-01-01부터 며칠째인지 (매일 1씩 증가 → 매일 다른 단어)
function dayNumber(d = new Date()) {
  return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000);
}

// 항상 같은 결과가 나오는 "섞기" (같은 seed면 같은 순서 → 모든 단어가 고르게 돌아가며 나옴)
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

// 오늘 보여줄 항목 고르기: 섞인 순서에서 날짜만큼 이동해 n개
function pickToday(list, n, seed) {
  const order = seededShuffle(list.length, seed);
  const start = (dayNumber() * n) % list.length;
  return Array.from({ length: Math.min(n, list.length) }, (_, i) => list[order[(start + i) % list.length]]);
}

// 발음 듣기 (브라우저 내장 음성 합성)
function speak(text) {
  if (!("speechSynthesis" in window)) {
    alert("이 브라우저는 음성 기능을 지원하지 않습니다. 크롬이나 엣지를 사용해 주세요.");
    return;
  }
  speechSynthesis.cancel(); // 이전 음성 중단
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "en-US";
  u.rate = CONFIG.english.speechRate;
  const voice = speechSynthesis.getVoices().find((v) => v.lang === "en-US") ||
                speechSynthesis.getVoices().find((v) => v.lang.startsWith("en"));
  if (voice) u.voice = voice;
  speechSynthesis.speak(u);
}

// 학습 기록 (localStorage)
let learned = store.get("learned", []);       // 외운 단어 목록 (누적)
let review = store.get("review", []);         // 복습할 단어 목록
let studyDays = store.get("studyDays", []);   // 공부한 날짜 목록
let spokenToday = store.get("spoken." + dateKey(), []); // 오늘 따라 말한 문장

// 오늘 공부한 날로 기록
function markStudied() {
  const today = dateKey();
  if (!studyDays.includes(today)) {
    studyDays.push(today);
    store.set("studyDays", studyDays);
  }
  updateEnglishStats();
}

// 연속 학습일 계산: 오늘(또는 아직 안 했다면 어제)부터 거꾸로 하루씩 확인
function calcStreak() {
  const days = new Set(studyDays);
  const d = new Date();
  if (!days.has(dateKey(d))) d.setDate(d.getDate() - 1);
  let streak = 0;
  while (days.has(dateKey(d))) {
    streak++;
    d.setDate(d.getDate() - 1);
  }
  return streak;
}

function updateEnglishStats() {
  $("streakDays").textContent = calcStreak();
  $("learnedCount").textContent = learned.length;
  $("reviewCount").textContent = review.length ? `(${review.length})` : "";
}

// 작은 버튼 만들기 도우미
function miniBtn(text, onClick, on = false) {
  const b = el("button", "mini-btn" + (on ? " on" : ""), text);
  b.addEventListener("click", onClick);
  return b;
}

// 단어 탭
function renderWords() {
  const panel = $("tab-words");
  panel.innerHTML = "";
  const grid = el("div", "word-grid");

  pickToday(WORDS, CONFIG.english.wordsPerDay, 7).forEach((w) => {
    const isLearned = learned.includes(w.word);
    const inReview = review.includes(w.word);
    const card = el("div", "word-card" + (isLearned ? " learned" : ""));

    const top = el("div", "word-top");
    top.append(el("span", "word", w.word), el("span", "ipa", w.ipa), el("span", "level " + w.level, w.level));
    card.appendChild(top);
    card.appendChild(el("p", "meaning", w.meaning));
    card.appendChild(el("p", "example", w.example));
    card.appendChild(el("p", "example-ko", w.exampleKo));

    const actions = el("div", "word-actions");
    actions.append(
      miniBtn("🔊 단어", () => speak(w.word)),
      miniBtn("🔊 예문", () => speak(w.example)),
      miniBtn(isLearned ? "✔ 외웠어요" : "외웠어요", () => {
        learned = isLearned ? learned.filter((x) => x !== w.word) : [...learned, w.word];
        store.set("learned", learned);
        if (!isLearned) markStudied();
        updateEnglishStats();
        renderWords();
      }, isLearned),
      miniBtn(inReview ? "📌 복습 중" : "복습에 추가", () => {
        review = inReview ? review.filter((x) => x !== w.word) : [...review, w.word];
        store.set("review", review);
        updateEnglishStats();
        renderWords();
        renderReview();
      }, inReview)
    );
    card.appendChild(actions);
    grid.appendChild(card);
  });
  panel.appendChild(grid);
}

// 회화 탭
function renderPhrases() {
  const panel = $("tab-phrases");
  panel.innerHTML = "";
  const list = el("div", "phrase-list");

  pickToday(PHRASES, CONFIG.english.phrasesPerDay, 3).forEach((p) => {
    const done = spokenToday.includes(p.en);
    const card = el("div", "phrase-card");
    card.appendChild(el("div", "phrase-situation", "# " + p.situation));
    card.appendChild(el("p", "phrase-en", p.en));
    card.appendChild(el("p", "phrase-ko", p.ko));
    const actions = el("div", "word-actions");
    actions.append(
      miniBtn("🔊 듣기", () => speak(p.en)),
      miniBtn("🐢 천천히", () => {
        const original = CONFIG.english.speechRate;
        CONFIG.english.speechRate = 0.6;
        speak(p.en);
        CONFIG.english.speechRate = original;
      }),
      miniBtn(done ? "✔ 따라 말했어요" : "따라 말하기 완료", () => {
        spokenToday = done ? spokenToday.filter((x) => x !== p.en) : [...spokenToday, p.en];
        store.set("spoken." + dateKey(), spokenToday);
        if (!done) markStudied();
        renderPhrases();
      }, done)
    );
    card.appendChild(actions);
    list.appendChild(card);
  });
  panel.appendChild(list);
}

// 복습 목록 탭
function renderReview() {
  const panel = $("tab-review");
  panel.innerHTML = "";
  if (review.length === 0) {
    panel.appendChild(el("p", "empty", "복습할 단어가 없습니다. 모르는 단어에서 '복습에 추가'를 눌러 보세요."));
    return;
  }
  review.forEach((word) => {
    const w = WORDS.find((x) => x.word === word);
    if (!w) return;
    const row = el("div", "review-item");
    row.append(
      el("span", "word", w.word),
      el("span", "ipa", w.ipa),
      el("p", "meaning", w.meaning),
      miniBtn("🔊", () => speak(w.word)),
      miniBtn("제거", () => {
        review = review.filter((x) => x !== word);
        store.set("review", review);
        updateEnglishStats();
        renderReview();
        renderWords();
      })
    );
    panel.appendChild(row);
  });
}

function initEnglish() {
  // 탭 전환
  document.querySelectorAll(".tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t === tab));
      ["words", "phrases", "review"].forEach((name) => {
        $("tab-" + name).classList.toggle("hidden", name !== tab.dataset.tab);
      });
    });
  });
  // 일부 브라우저는 음성 목록을 늦게 불러오므로 미리 요청
  if ("speechSynthesis" in window) speechSynthesis.getVoices();

  renderWords();
  renderPhrases();
  renderReview();
  updateEnglishStats();
}

// ─────────────────────────────────────────────────────────────
// 위젯 설정 (순서 바꾸기·숨기기)
// ─────────────────────────────────────────────────────────────
const WIDGET_NAMES = { clock: "날짜·시간", weather: "날씨", market: "주요 증시", todo: "할 일", english: "오늘의 영어" };
const DEFAULT_LAYOUT = Object.keys(WIDGET_NAMES).map((id) => ({ id, visible: true }));

function getLayout() {
  const saved = store.get("layout", null);
  if (!saved) return DEFAULT_LAYOUT.map((x) => ({ ...x }));
  // 새 위젯이 추가된 경우를 대비해 빠진 항목 보충
  Object.keys(WIDGET_NAMES).forEach((id) => {
    if (!saved.find((x) => x.id === id)) saved.push({ id, visible: true });
  });
  return saved.filter((x) => WIDGET_NAMES[x.id]);
}

// 저장된 순서대로 카드를 다시 배치하고 숨김 처리
function applyLayout(layout) {
  const grid = $("grid");
  layout.forEach(({ id, visible }) => {
    const card = grid.querySelector(`[data-widget="${id}"]`);
    card.classList.toggle("hidden", !visible);
    grid.appendChild(card); // 맨 뒤로 옮기기를 순서대로 반복 → 원하는 순서가 됨
  });
}

function renderSettings() {
  const layout = getLayout();
  const list = $("settingsList");
  list.innerHTML = "";

  layout.forEach((item, i) => {
    const li = el("li");
    const label = el("label");
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = item.visible;
    cb.addEventListener("change", () => { item.visible = cb.checked; saveLayout(layout); });
    label.append(cb, el("span", "", WIDGET_NAMES[item.id]));

    // 위/아래 이동 버튼
    const move = (dir) => {
      const j = i + dir;
      if (j < 0 || j >= layout.length) return;
      [layout[i], layout[j]] = [layout[j], layout[i]];
      saveLayout(layout);
    };
    const up = el("button", "icon-btn small", "▲");
    up.addEventListener("click", () => move(-1));
    const down = el("button", "icon-btn small", "▼");
    down.addEventListener("click", () => move(1));

    li.append(label, up, down);
    list.appendChild(li);
  });
}

function saveLayout(layout) {
  store.set("layout", layout);
  applyLayout(layout);
  renderSettings();
}

function initSettings() {
  $("settingsBtn").addEventListener("click", () => {
    $("settingsPanel").classList.toggle("hidden");
    renderSettings();
  });
  $("settingsClose").addEventListener("click", () => $("settingsPanel").classList.add("hidden"));
  $("settingsReset").addEventListener("click", () => {
    localStorage.removeItem("dash.layout");
    applyLayout(getLayout());
    renderSettings();
  });
  applyLayout(getLayout());
}

// ─────────────────────────────────────────────────────────────
// 시작: 페이지가 열리면 모든 위젯 실행
// ─────────────────────────────────────────────────────────────
function start() {
  initTheme();
  initSettings();

  // ① 시계: 즉시 표시 후 1초마다 갱신
  updateClock();
  setInterval(updateClock, 1000);

  // ② 날씨
  loadWeather();
  setInterval(loadWeather, CONFIG.weatherRefreshMinutes * 60 * 1000);
  $("weatherRefresh").addEventListener("click", loadWeather);

  // ③ 증시: 저장된 값을 먼저 보여주고, 새 값 요청
  renderMarkets(store.get("marketCache", {}));
  loadMarkets();
  setInterval(loadMarkets, CONFIG.marketRefreshMinutes * 60 * 1000);
  $("marketRefresh").addEventListener("click", loadMarkets);

  // ④ 할 일
  initTodos();

  // ⑤ 영어
  initEnglish();

  // 자정이 지나면 영어 단어를 새로 뽑기 위해 날짜가 바뀌었는지 1분마다 확인
  let today = dateKey();
  setInterval(() => {
    if (dateKey() !== today) {
      today = dateKey();
      spokenToday = store.get("spoken." + today, []);
      renderWords();
      renderPhrases();
      updateEnglishStats();
    }
  }, 60 * 1000);
}

start();
