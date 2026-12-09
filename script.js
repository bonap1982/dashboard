// =====================================================================
// script.js — 대시보드 공통 기능 (2.0)
// 1) 화면 요소 만들기·날짜 계산 같은 공용 도구
// 2) 상단 헤더 (시계·인사말·주차·D-Day)
// 3) 테마 (라이트/다크/시스템)
// 4) 위젯 관리 (접기·숨기기·드래그 순서 변경)
// 5) 설정 창 · 백업 · 팝업 · 알림
// 6) 증시·뉴스용 데이터 중계 함수
// 각 위젯(weather.js 등)은 App.register("이름", { init }) 으로 등록됩니다.
// =====================================================================

const App = (() => {
  // ─────────────────────────────────────────────────────────────
  // 1. 공용 도구
  // ─────────────────────────────────────────────────────────────

  // 화면 요소 만들기: h("div", {class:"x", text:"글자", onclick: fn}, 자식...)
  // 글자는 항상 textContent로 넣으므로 사용자가 입력한 내용이 HTML로 실행되지 않습니다(XSS 방지).
  function h(tag, props, ...children) {
    const el = document.createElement(tag);
    if (props) {
      for (const [k, v] of Object.entries(props)) {
        if (v == null || v === false) continue;
        if (k === "class") el.className = v;
        else if (k === "text") el.textContent = v;
        else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
        else if (k === "dataset") Object.assign(el.dataset, v);
        else if (k === "value") el.value = v;
        else if (k === "checked" || k === "selected" || k === "disabled") el[k] = !!v;
        else el.setAttribute(k, v === true ? "" : String(v));
      }
    }
    for (const c of children.flat()) {
      if (c == null || c === false) continue;
      el.append(c instanceof Node ? c : String(c));
    }
    return el;
  }
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  // 링크 주소가 http/https인지 확인 (javascript: 같은 위험한 주소 차단)
  function safeUrl(u) {
    try {
      const url = new URL(String(u).trim());
      return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
    } catch {
      return null;
    }
  }

  // 숫자 표시 (1,234.56)
  function fmtNum(n, digits = 2) {
    if (typeof n !== "number" || !isFinite(n)) return "—";
    return n.toLocaleString("ko-KR", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  }

  // 고유 번호 만들기
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  // ── 날짜 계산 (모두 한국시간 기준, 날짜는 "2026-12-07" 글자로 다룸) ──
  const TZ = CONFIG.timeZone || "Asia/Seoul";
  const WEEK_KO = ["일", "월", "화", "수", "목", "금", "토"];
  const partsFmt = new Intl.DateTimeFormat("en-US", {
    timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  });
  const pad = (n) => String(n).padStart(2, "0");

  // 특정 시각을 한국시간 기준 연·월·일·시·분·초로
  function parts(d = new Date()) {
    const o = {};
    for (const p of partsFmt.formatToParts(d)) o[p.type] = p.value;
    return { y: +o.year, m: +o.month, d: +o.day, hh: +o.hour % 24, mi: +o.minute, ss: +o.second };
  }
  const makeKey = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
  const keyToUTC = (k) => { const [y, m, d] = k.split("-").map(Number); return Date.UTC(y, m - 1, d); };
  const utcToKey = (t) => { const x = new Date(t); return makeKey(x.getUTCFullYear(), x.getUTCMonth() + 1, x.getUTCDate()); };

  function today() { const p = parts(); return makeKey(p.y, p.m, p.d); }          // 오늘 날짜
  function keyOf(ms) { const p = parts(new Date(ms)); return makeKey(p.y, p.m, p.d); } // 시각 → 날짜
  const addDays = (k, n) => utcToKey(keyToUTC(k) + n * 864e5);
  const diffDays = (from, to) => Math.round((keyToUTC(to) - keyToUTC(from)) / 864e5); // to - from (일)
  const weekday = (k) => new Date(keyToUTC(k)).getUTCDay();                        // 0=일요일
  const weekStart = (k) => addDays(k, -((weekday(k) + 6) % 7));                      // 그 주 월요일
  function addMonths(k, n) {
    const [y, m, d] = k.split("-").map(Number);
    const first = new Date(Date.UTC(y, m - 1 + n, 1));
    const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
    return makeKey(first.getUTCFullYear(), first.getUTCMonth() + 1, Math.min(d, last)); // 31일 → 30일 등 보정
  }
  // ISO 주차 (월요일 시작, 1월 4일이 포함된 주가 1주차)
  function isoWeek(k) {
    const t = new Date(keyToUTC(k));
    const day = (t.getUTCDay() + 6) % 7;
    t.setUTCDate(t.getUTCDate() - day + 3); // 그 주의 목요일
    const year = t.getUTCFullYear();
    const jan4 = new Date(Date.UTC(year, 0, 4));
    const week = 1 + Math.round(((t - jan4) / 864e5 - 3 + ((jan4.getUTCDay() + 6) % 7)) / 7);
    return { year, week };
  }
  // "12월 7일 (월)" 형식
  function fmtDate(k, withYear = false) {
    const [y, m, d] = k.split("-").map(Number);
    return `${withYear ? y + "년 " : ""}${m}월 ${d}일 (${WEEK_KO[weekday(k)]})`;
  }
  // 시각 "09:05" 또는 "09:05:30" (한국시간)
  function fmtTime(ms, withSec = false) {
    const p = parts(new Date(ms));
    return `${pad(p.hh)}:${pad(p.mi)}${withSec ? ":" + pad(p.ss) : ""}`;
  }
  // "12/7 09:05" (오늘이면 시각만)
  function fmtDateTime(ms) {
    const k = keyOf(ms);
    if (k === today()) return fmtTime(ms);
    const [, m, d] = k.split("-").map(Number);
    return `${m}/${d} ${fmtTime(ms)}`;
  }
  // "3분 전" 형식
  function relTime(ms) {
    const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
    if (s < 60) return "방금";
    if (s < 3600) return Math.floor(s / 60) + "분 전";
    if (s < 86400) return Math.floor(s / 3600) + "시간 전";
    return Math.floor(s / 86400) + "일 전";
  }

  // ── 간단한 이벤트 전달 (위젯끼리 소식 주고받기) ──
  const listeners = {};
  const on = (name, fn) => (listeners[name] = listeners[name] || []).push(fn);
  const emit = (name, data) => (listeners[name] || []).forEach((fn) => { try { fn(data); } catch (e) { console.error(e); } });

  // ─────────────────────────────────────────────────────────────
  // 6. 데이터 중계 (증시·뉴스처럼 브라우저 직접 호출이 막힌 사이트용)
  // ─────────────────────────────────────────────────────────────
  const isLocalHost = location.protocol.startsWith("http") &&
    /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(location.hostname);

  // 제한 시간이 있는 fetch (오래 걸리면 포기)
  // opts: fetch 옵션(method, headers, body) + okOnly:false 이면 오류 응답도 그대로 돌려줌
  async function fetchWithTimeout(url, ms = 12000, opts = {}) {
    const { okOnly = true, ...init } = opts;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), ms);
    try {
      const res = await fetch(url, { ...init, signal: ctrl.signal, cache: "no-store" });
      if (okOnly && !res.ok) throw new Error("HTTP " + res.status);
      return res;
    } finally {
      clearTimeout(timer);
    }
  }

  // 대상 주소를 여러 경로로 차례대로 시도해 글자(text)로 돌려줌 → { text, via }
  // 내 Cloudflare 서버 주소 (⚙ 설정에 넣은 값 → config.js 의 proxyUrl 순)
  const serverUrl = () => (Store.get("server.url", "") || CONFIG.proxyUrl || "").trim().replace(/\/+$/, "");

  async function fetchRelay(targetUrl, timeout = 12000) {
    const enc = encodeURIComponent(targetUrl);
    const routes = [];
    if (isLocalHost) routes.push({ name: "내 PC 서버", url: "/api/proxy?url=" + enc });
    if (serverUrl()) routes.push({ name: "내 중계", url: serverUrl() + "/?url=" + enc });
    routes.push({ name: "공용 중계 A", url: "https://api.allorigins.win/get?url=" + enc, json: true });
    routes.push({ name: "공용 중계 B", url: "https://api.allorigins.win/raw?url=" + enc });

    let lastErr;
    for (const r of routes) {
      try {
        const res = await fetchWithTimeout(r.url, timeout);
        let text;
        if (r.json) {
          // allorigins /get 은 {contents: "원본 내용"} 형태로 돌려줌
          const j = await res.json();
          const code = j.status && j.status.http_code;
          if (code && code >= 400) throw new Error("원본 HTTP " + code);
          text = j.contents;
        } else {
          text = await res.text();
        }
        if (!text) throw new Error("빈 응답");
        // 데이터(JSON·RSS) 대신 웹페이지가 오면 실패로 처리 (예: 회사 보안 차단 안내 페이지)
        if (/^\s*<(!doctype html|html)/i.test(text)) throw new Error("차단 페이지 응답");
        return { text, via: r.name };
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr || new Error("모든 경로 실패");
  }

  // ─────────────────────────────────────────────────────────────
  // 5. 팝업 창 · 알림
  // ─────────────────────────────────────────────────────────────
  let lastFocus = null;
  function openModal(title, body, opts = {}) {
    lastFocus = document.activeElement;
    $("#modalTitle").textContent = title;
    const box = $("#modalBody");
    box.innerHTML = "";
    box.append(body);
    $("#modal").classList.toggle("wide", !!opts.wide);
    $("#modal").classList.remove("hidden");
    const first = box.querySelector("input, select, textarea, button");
    if (first && !opts.noFocus) first.focus();
  }
  function closeModal() {
    $("#modal").classList.add("hidden");
    $("#modalBody").innerHTML = "";
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }
  let toastTimer;
  function toast(msg) {
    const t = $("#toast");
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("show"), 2200);
  }
  // 확인 창 (브라우저 기본 confirm 사용 — 단순함 우선)
  const ask = (msg) => window.confirm(msg);

  // ─────────────────────────────────────────────────────────────
  // 3. 테마 (라이트 / 다크 / 시스템 설정 따름)
  // ─────────────────────────────────────────────────────────────
  const THEME_LABEL = { system: "시스템", light: "라이트", dark: "다크" };
  const darkQuery = window.matchMedia("(prefers-color-scheme: dark)");
  function themePref() { return Store.get("theme", "system"); }
  function applyTheme() {
    const pref = themePref();
    const dark = pref === "dark" || (pref === "system" && darkQuery.matches);
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    const btn = $("#themeBtn");
    btn.textContent = pref === "system" ? "◐" : dark ? "☾" : "☀";
    btn.title = `테마: ${THEME_LABEL[pref]} (눌러서 변경)`;
  }
  function setTheme(pref) {
    Store.set("theme", pref);
    applyTheme();
  }
  function initTheme() {
    applyTheme();
    // 시스템 설정이 바뀌면(밤에 자동 다크 등) 따라감
    darkQuery.addEventListener ? darkQuery.addEventListener("change", applyTheme) : darkQuery.addListener(applyTheme);
    $("#themeBtn").addEventListener("click", () => {
      const order = ["system", "light", "dark"];
      const next = order[(order.indexOf(themePref()) + 1) % order.length];
      setTheme(next);
      toast(`테마: ${THEME_LABEL[next]}`);
    });
  }

  // ─────────────────────────────────────────────────────────────
  // 2. 상단 헤더 (시계·인사말·날짜·주차·D-Day)
  // ─────────────────────────────────────────────────────────────
  function greetingFor(hour) {
    if (hour >= 5 && hour < 11) return "좋은 아침이에요";
    if (hour >= 11 && hour < 14) return "점심 맛있게 드세요";
    if (hour >= 14 && hour < 18) return "오후도 힘내세요";
    if (hour >= 18 && hour < 22) return "오늘 하루 수고 많으셨어요";
    return "편안한 밤 보내세요";
  }
  let lastDay = null;
  let lastHour = null;
  function tickHeader() {
    const p = parts();
    $("#clock").textContent = `${pad(p.hh)}:${pad(p.mi)}:${pad(p.ss)}`;
    const k = makeKey(p.y, p.m, p.d);
    if (p.hh !== lastHour || k !== lastDay) {
      const name = Store.get("userName", CONFIG.userName || "");
      const w = isoWeek(k);
      $("#greeting").textContent = `${name ? name + "님, " : ""}${greetingFor(p.hh)} · ${w.week}주차`;
      $("#todayText").textContent = `${p.y}년 ${p.m}월 ${p.d}일 ${WEEK_KO[weekday(k)]}요일`;
      lastHour = p.hh;
    }
    if (k !== lastDay) {
      if (lastDay !== null) emit("daychange", k); // 자정이 지나면 위젯들에 알림
      lastDay = k;
      renderHeroDdays();
    }
  }
  // 헤더의 D-Day 표시 (extras.js가 App.getDdays 를 채워 줌)
  function renderHeroDdays() {
    const box = $("#heroDdays");
    box.innerHTML = "";
    const list = typeof App.getDdays === "function" ? App.getDdays().slice(0, 3) : [];
    list.forEach((d) => {
      box.append(h("span", { class: "badge", title: fmtDate(d.date, true) },
        h("b", { text: d.days === 0 ? "D-Day" : `D-${d.days}` }), " " + d.title));
    });
  }

  // ─────────────────────────────────────────────────────────────
  // 4. 위젯 관리 (순서·접기·숨기기)
  // ─────────────────────────────────────────────────────────────
  // 적힌 순서가 기본 배치: 1행 날씨·증시·뉴스 / 2행 할 일·영어·건강
  const WIDGETS = {
    weather: "날씨", market: "증시", news: "뉴스",
    todo: "할 일", english: "영어 학습", health: "건강·운동", portfolio: "포트폴리오",
  };
  const LAYOUT_V = 2; // 기본 배치를 바꿀 때 올림 → 예전에 저장된 순서 대신 새 기본 순서를 한 번 적용
  function getLayout() {
    const saved = Store.get("layout", null) || {};
    const order = (saved.v === LAYOUT_V ? saved.order || [] : []).filter((id) => WIDGETS[id]);
    Object.keys(WIDGETS).forEach((id) => { if (!order.includes(id)) order.push(id); }); // 새 위젯 보충
    return { v: LAYOUT_V, order, hidden: saved.hidden || [], collapsed: saved.collapsed || [] };
  }
  function saveLayout(layout) {
    Store.set("layout", layout);
    applyLayout();
  }
  function card(id) { return $(`.card[data-widget="${id}"]`); }

  function applyLayout() {
    const layout = getLayout();
    const grid = $("#grid");
    layout.order.forEach((id) => {
      const c = card(id);
      if (!c) return;
      grid.append(c); // 순서대로 맨 뒤에 붙이면 원하는 순서가 됨
      c.classList.toggle("hidden", layout.hidden.includes(id));
      const collapsed = layout.collapsed.includes(id);
      c.classList.toggle("collapsed", collapsed);
      const btn = c.querySelector(".collapse-btn");
      if (btn) {
        btn.textContent = collapsed ? "▸" : "▾";
        btn.title = collapsed ? "펼치기" : "접기";
        btn.setAttribute("aria-expanded", String(!collapsed));
      }
    });
  }

  // 각 카드 머리에 [드래그 손잡이] [접기] [숨기기] 버튼 추가
  function decorateCards() {
    $$(".card[data-widget]").forEach((c) => {
      const id = c.dataset.widget;
      let tools = c.querySelector(".card-tools");
      if (!tools) {
        tools = h("div", { class: "card-tools" });
        c.querySelector(".card-head").append(tools);
      }
      const handle = h("button", { class: "tool-btn sys drag-handle", type: "button", title: "끌어서 순서 변경 (PC)", text: "⋮⋮" });
      const collapse = h("button", {
        class: "tool-btn sys collapse-btn", type: "button",
        onclick: () => {
          const l = getLayout();
          l.collapsed = l.collapsed.includes(id) ? l.collapsed.filter((x) => x !== id) : [...l.collapsed, id];
          saveLayout(l);
        },
      });
      const hide = h("button", {
        class: "tool-btn sys", type: "button", title: "숨기기 (설정에서 다시 표시)", text: "✕",
        onclick: () => {
          const l = getLayout();
          l.hidden = [...new Set([...l.hidden, id])];
          saveLayout(l);
          toast(`'${WIDGETS[id]}' 위젯을 숨겼습니다. ⚙ 설정에서 다시 켤 수 있어요.`);
        },
      });
      tools.append(handle, collapse, hide);

      // ── 드래그 앤 드롭 (PC 마우스용) ──
      handle.addEventListener("mousedown", () => { c.draggable = true; });
      c.addEventListener("dragstart", (e) => {
        c.classList.add("dragging");
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", id);
      });
      c.addEventListener("dragend", () => {
        c.draggable = false;
        c.classList.remove("dragging");
        $$(".card.drop-target").forEach((x) => x.classList.remove("drop-target"));
      });
      c.addEventListener("dragover", (e) => {
        e.preventDefault();
        $$(".card.drop-target").forEach((x) => x !== c && x.classList.remove("drop-target"));
        if (!c.classList.contains("dragging")) c.classList.add("drop-target");
      });
      c.addEventListener("drop", (e) => {
        e.preventDefault();
        const from = e.dataTransfer.getData("text/plain");
        if (!from || from === id) return;
        const l = getLayout();
        const order = l.order.filter((x) => x !== from);
        const fromIdx = getLayout().order.indexOf(from);
        const toIdx = getLayout().order.indexOf(id);
        const at = order.indexOf(id) + (fromIdx < toIdx ? 1 : 0); // 아래로 끌면 뒤에, 위로 끌면 앞에
        order.splice(at, 0, from);
        l.order = order;
        saveLayout(l);
      });
    });
  }

  // ─────────────────────────────────────────────────────────────
  // 5. 설정 창
  // ─────────────────────────────────────────────────────────────
  function openSettings() {
    const wrap = h("div");

    // 테마
    const seg = h("div", { class: "seg" });
    ["light", "dark", "system"].forEach((p) => {
      seg.append(h("button", {
        type: "button", class: themePref() === p ? "active" : "", text: THEME_LABEL[p],
        onclick: () => { setTheme(p); $$("button", seg).forEach((b) => b.classList.toggle("active", b.textContent === THEME_LABEL[p])); },
      }));
    });
    wrap.append(h("div", { class: "set-section" }, h("h4", { text: "테마" }), seg));

    // 이름
    const nameInput = h("input", { type: "text", maxlength: 20, placeholder: "예: 홍길동", value: Store.get("userName", CONFIG.userName || "") });
    wrap.append(h("div", { class: "set-section" }, h("h4", { text: "인사말 이름" }),
      h("div", { class: "inline-form" }, nameInput,
        h("button", { class: "btn primary", type: "button", text: "저장", onclick: () => {
          Store.set("userName", nameInput.value.trim()); lastHour = null; tickHeader(); toast("저장했습니다");
        } }))));

    // 위젯 표시·순서
    const list = h("ul", { class: "set-list" });
    const drawList = () => {
      list.innerHTML = "";
      const l = getLayout();
      l.order.forEach((id, i) => {
        const cb = h("input", { type: "checkbox", checked: !l.hidden.includes(id), onchange: () => {
          const ll = getLayout();
          ll.hidden = cb.checked ? ll.hidden.filter((x) => x !== id) : [...ll.hidden, id];
          saveLayout(ll);
        } });
        const move = (dir) => {
          const ll = getLayout();
          const j = i + dir;
          if (j < 0 || j >= ll.order.length) return;
          [ll.order[i], ll.order[j]] = [ll.order[j], ll.order[i]];
          saveLayout(ll);
          drawList();
        };
        list.append(h("li", null,
          h("label", null, cb, h("span", { text: WIDGETS[id] })),
          h("button", { class: "icon-btn small", type: "button", title: "위로", text: "▲", onclick: () => move(-1) }),
          h("button", { class: "icon-btn small", type: "button", title: "아래로", text: "▼", onclick: () => move(1) })));
      });
    };
    drawList();
    wrap.append(h("div", { class: "set-section" },
      h("h4", { text: "위젯 표시 · 순서" }),
      h("p", { class: "muted small", text: "체크를 끄면 숨겨집니다. PC에서는 카드 머리의 ⋮⋮ 를 끌어서도 순서를 바꿀 수 있습니다." }),
      list,
      h("button", { class: "btn", type: "button", text: "배치 기본값으로", onclick: () => { Store.remove("layout"); applyLayout(); drawList(); } })));

    // 백업 / 복원
    wrap.append(h("div", { class: "set-section" },
      h("h4", { text: "데이터 백업 · 복원" }),
      h("p", { class: "muted small", text: "할 일·링크·투자 현황(주식·퇴직연금·부동산·거래 기록) 등 모든 기록을 파일 하나로 내 PC에 저장합니다. 동기화 서버와 별개인 보관용이니 한 달에 한 번쯤 내려받아 두세요. (동기화 비밀번호는 파일에 넣지 않습니다)" }),
      h("p", { class: "small", text: lastBackupText() }),
      h("div", { class: "btn-row" },
        h("button", { class: "btn primary", type: "button", text: "백업 파일 내려받기", onclick: downloadBackup }),
        h("button", { class: "btn", type: "button", text: "백업 파일로 복원", onclick: restoreBackup }))));

    // 다른 파일이 추가한 설정 항목 (예: doodle.js의 기념일 로고)
    (App.settingsExtras || []).forEach((make) => { try { wrap.append(make()); } catch (e) { console.error(e); } });

    // 데이터 중계 상태
    wrap.append(h("div", { class: "set-section" },
      h("h4", { text: "증시·뉴스 데이터 경로" }),
      h("p", { class: "muted small", text:
        (isLocalHost ? "내 PC 서버(server.py) 사용 중. " : "") +
        (serverUrl() ? "내 중계 주소가 설정되어 있습니다. " : "내 중계 주소 없음 → 무료 공용 중계를 사용합니다(가끔 실패할 수 있음). ") +
        "설정 방법은 README.md를 참고하세요." })));

    // 초기화
    wrap.append(h("div", { class: "set-section" },
      h("h4", { text: "초기화" }),
      h("button", { class: "btn danger", type: "button", text: "모든 데이터 지우기", onclick: () => {
        if (!ask("할 일·일정·운동·영어 기록과 설정이 모두 지워집니다. 먼저 백업을 권장합니다. 정말 지울까요?")) return;
        if (!ask("되돌릴 수 없습니다. 한 번 더 확인합니다. 지울까요?")) return;
        Store.clearAll();
        location.reload();
      } })));

    openModal("설정", wrap);
  }

  // 백업 파일 내려받기
  function downloadBackup() {
    const data = Store.exportData();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const a = h("a", { href: URL.createObjectURL(blob), download: `dashboard-backup-${today().replace(/-/g, "")}.json` });
    document.body.append(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    Store.set("backup.last", Date.now()); // 마지막 백업 시각 (이 기기)
    toast("백업 파일을 내려받았습니다");
  }
  // 백업 파일로 복원: 파일 고르기 → 확인 → 덮어쓰기 → 새로 고침 (동기화가 켜져 있으면 다른 기기에도 전해짐)
  function restoreBackup() {
    const input = h("input", { type: "file", accept: "application/json,.json", class: "hidden" });
    input.addEventListener("change", async () => {
      const f = input.files[0];
      input.remove();
      if (!f) return;
      try {
        const obj = JSON.parse(await f.text());
        const when = obj.exportedAt ? new Date(obj.exportedAt).toLocaleString("ko-KR") : "날짜 모름";
        if (!ask(`백업 파일(${when})의 내용으로 지금 데이터를 덮어씁니다.\n동기화가 켜져 있으면 다른 기기에도 이 내용이 전해집니다. 계속할까요?`)) return;
        Store.importData(obj);
        toast("복원했습니다. 화면을 새로 고칩니다.");
        setTimeout(() => location.reload(), 800);
      } catch (err) {
        toast("복원 실패: " + err.message);
      }
    });
    document.body.append(input);
    input.click();
  }
  const lastBackupText = () => { const t = Store.get("backup.last", 0); return t ? `마지막 백업: ${fmtDateTime(t)} (이 기기)` : "이 기기에서 아직 백업한 적이 없습니다."; };

  // ─────────────────────────────────────────────────────────────
  // 시작
  // ─────────────────────────────────────────────────────────────
  const registry = {};
  function register(id, mod) { registry[id] = mod; }

  // 새 버전 확인: 서버의 최신 페이지를 캐시 없이 받아 파일 버전(?v=)을 비교, 다르면 한 번만 새로고침
  async function checkFresh() {
    try {
      const mine = (document.querySelector('script[src*="?v="]') || {}).src || "";
      const cur = (mine.match(/\?v=(\w+)/) || [])[1];
      if (!cur || location.protocol === "file:") return;
      const html = await (await fetch(location.pathname + "?fresh=" + Date.now(), { cache: "no-store" })).text();
      const latest = (html.match(/\?v=(\w+)/) || [])[1];
      const key = "dash.freshReload";
      if (latest && latest !== cur && sessionStorage.getItem(key) !== latest) {
        sessionStorage.setItem(key, latest); // 같은 버전으로는 한 번만 (무한 새로고침 방지)
        location.replace(location.pathname + "?v=" + latest + location.hash);
      }
    } catch { /* 인터넷이 끊겨도 그냥 지금 화면 사용 */ }
  }

  function start() {
    Store.migrate();
    initTheme();
    checkFresh();
    // 투자 규칙 페이지(invest.html): 테마·알림창·동기화 같은 공통 기능만 쓰고 대시보드 위젯은 그리지 않음
    if (document.body.dataset.page === "invest") {
      $("#modalClose").addEventListener("click", closeModal);
      $("#modal").addEventListener("click", (e) => { if (e.target.id === "modal") closeModal(); });
      document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#modal").classList.contains("hidden")) closeModal(); });
      document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") emit("resume"); });
      return;
    }
    decorateCards();
    applyLayout();
    tickHeader();
    setInterval(tickHeader, 1000);

    $("#settingsBtn").addEventListener("click", openSettings);
    $("#modalClose").addEventListener("click", closeModal);
    $("#modal").addEventListener("click", (e) => { if (e.target.id === "modal") closeModal(); });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#modal").classList.contains("hidden")) closeModal(); });

    // 각 위젯 실행 — 하나가 오류 나도 나머지는 계속 동작
    Object.keys(WIDGETS).forEach((id) => {
      const c = card(id);
      const body = c && c.querySelector(".card-body");
      if (!registry[id]) {
        if (body) body.innerHTML = '<p class="empty">이 위젯 파일을 불러오지 못했습니다.</p>';
        return;
      }
      try {
        registry[id].init();
      } catch (err) {
        console.error(id + " 위젯 오류:", err);
        if (body) body.prepend(h("p", { class: "status err", text: "위젯 오류: " + err.message }));
      }
    });
    renderHeroDdays();
    on("calendar-changed", renderHeroDdays);

    // 화면을 오래 꺼 두었다가 다시 보면 위젯들에 알림 (데이터 새로고침용)
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") emit("resume");
    });
  }
  window.addEventListener("DOMContentLoaded", start);

  return {
    h, $, $$, safeUrl, fmtNum, uid, pad,
    parts, today, keyOf, addDays, diffDays, weekday, weekStart, addMonths, isoWeek,
    fmtDate, fmtTime, fmtDateTime, relTime, WEEK_KO,
    on, emit, fetchRelay, fetchWithTimeout, isLocalHost, serverUrl,
    openModal, closeModal, toast, ask, register, downloadBackup, restoreBackup, lastBackupText,
    getDdays: null, // extras.js가 채움
  };
})();
