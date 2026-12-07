// =====================================================================
// gcal.js — 상단 우측 미니 달력 + 구글 캘린더 일정 (읽기 전용)
//   · 달력: 오늘 강조, 일요일·공휴일 빨강, 토요일 파랑, 개인 기념일·구글 일정이 있는 날 점 표시
//   · 날짜를 누르면 그날 일정 목록, ‹ › 로 달 이동
//   · 구글 연동: 구글 로그인(Google Identity Services) → Google Calendar API로 일정 읽기
//     - 필요한 것: 구글 클라우드에서 만든 "클라이언트 ID" (비밀 값 아님, ⚙ 설정에 붙여넣기)
//     - 로그인 정보(토큰)는 이 브라우저 탭에만 1시간 보관, 일정 내용은 이 기기에만 저장
//     - 일정을 바꾸거나 지우는 권한은 요청하지 않습니다 (calendar.readonly)
// =====================================================================

(() => {
  const { h, $ } = App;
  const SCOPE = "https://www.googleapis.com/auth/calendar.readonly";
  const GIS_SRC = "https://accounts.google.com/gsi/client";

  let view = null;      // 보고 있는 달 "YYYY-MM"
  let selected = null;  // 선택한 날짜 "YYYY-MM-DD"
  let tokenClient = null;
  let busy = false;

  // ── 저장 값 ──
  const clientId = () => (Store.get("gcal.clientId", "") || (CONFIG.googleCalendar && CONFIG.googleCalendar.clientId) || "").trim();
  const cache = () => Store.get("gcal.cache", null);        // { events: [...], time, from, to }
  const connected = () => Store.get("gcal.connected", false);
  // 로그인 토큰: 탭을 닫으면 사라지는 sessionStorage에만 보관
  function getToken() {
    try { const t = JSON.parse(sessionStorage.getItem("dash.gcal.token") || "null"); return t && t.exp > Date.now() + 60000 ? t.value : null; } catch { return null; }
  }
  function setToken(value, sec) {
    try { sessionStorage.setItem("dash.gcal.token", JSON.stringify({ value, exp: Date.now() + (sec || 3600) * 1000 })); } catch {}
  }

  // ── 날짜 도우미 ──
  const ym = (k) => k.slice(0, 7);
  const firstOf = (m) => m + "-01";
  const daysIn = (m) => { const [y, mo] = m.split("-").map(Number); return new Date(Date.UTC(y, mo, 0)).getUTCDate(); };
  const shiftMonth = (m, n) => ym(App.addMonths(firstOf(m), n));

  // 구글 일정 1개 → { title, start: 날짜, end: 날짜(포함), time: "09:30" 또는 "" }
  function toEvent(it) {
    const allDay = !!(it.start && it.start.date);
    const s = allDay ? it.start.date : App.keyOf(Date.parse(it.start.dateTime));
    let e = allDay ? App.addDays(it.end.date, -1) : App.keyOf(Date.parse(it.end.dateTime) - 1);
    if (e < s) e = s;
    return { title: it.summary || "(제목 없음)", start: s, end: e, time: allDay ? "" : App.fmtTime(Date.parse(it.start.dateTime)), link: App.safeUrl(it.htmlLink || "") };
  }
  const eventsOn = (k) => ((cache() || {}).events || []).filter((e) => e.start <= k && k <= e.end)
    .sort((a, b) => (a.time || "").localeCompare(b.time || ""));

  // ─────────────────────────────────────────────────────────────
  // 1. 구글 로그인 · 일정 불러오기
  // ─────────────────────────────────────────────────────────────
  // 구글 로그인 도구를 필요할 때만 불러옴
  function loadGis() {
    if (window.google && google.accounts && google.accounts.oauth2) return Promise.resolve();
    return new Promise((ok, fail) => {
      const s = document.createElement("script");
      s.src = GIS_SRC; s.async = true; s.onload = ok; s.onerror = () => fail(new Error("구글 로그인 도구를 불러오지 못했습니다"));
      document.head.append(s);
    });
  }

  // 로그인 도구 준비: 페이지를 열 때 미리 만들어 둠
  // (휴대폰 브라우저는 버튼을 누른 "바로 그 순간"에 연 창만 허용하므로, 누른 뒤에 준비하면 창이 막힘)
  let tokenFor = "";
  async function prepare() {
    const id = clientId();
    if (!id || location.protocol === "file:") return false;
    if (tokenClient && tokenFor === id) return true;
    await loadGis();
    tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: id, scope: SCOPE,
      callback: (r) => {
        if (r.error) { App.toast("구글 연결 실패: " + r.error); return; }
        setToken(r.access_token, r.expires_in);
        Store.set("gcal.connected", true);
        sync();
      },
      error_callback: (e) => {
        const why = e && e.type === "popup_failed_to_open" ? "로그인 창이 막혔습니다. 브라우저의 팝업 차단을 해제해 주세요"
          : e && e.type === "popup_closed" ? "로그인 창이 닫혔습니다" : "구글 로그인이 취소되었습니다";
        App.toast(why);
      },
    });
    tokenFor = id;
    return true;
  }

  // 로그인 창 열기 (버튼을 누르면 곧바로 실행)
  function signIn() {
    if (!clientId()) { openSetup(); return; }
    if (location.protocol === "file:") { App.toast("구글 연동은 인터넷 주소나 내 PC 서버(localhost)에서만 됩니다"); return; }
    if (tokenClient && tokenFor === clientId()) {
      tokenClient.requestAccessToken({ prompt: connected() ? "" : "consent" }); // 기다림 없이 바로 창 열기
      return;
    }
    // 아직 준비 전이면 준비 후 열기 (PC는 대부분 열림, 휴대폰은 한 번 더 눌러야 할 수 있음)
    App.toast("구글 로그인 준비 중… 창이 안 뜨면 한 번 더 눌러 주세요");
    prepare().then((ok) => ok && tokenClient.requestAccessToken({ prompt: connected() ? "" : "consent" }))
      .catch((err) => App.toast(err.message));
  }

  // 일정 받아오기: 보고 있는 달 앞뒤 1달 (모든 '표시 중' 캘린더)
  async function sync() {
    const token = getToken();
    if (!token) { signIn(); return; }
    if (busy) return;
    busy = true; render();
    const from = firstOf(shiftMonth(view, -1)), to = firstOf(shiftMonth(view, 2));
    const q = (o) => new URLSearchParams(o).toString();
    const api = (path, params) => fetch(`https://www.googleapis.com/calendar/v3/${path}?${q(params)}`, { headers: { Authorization: "Bearer " + token } })
      .then((r) => { if (r.status === 401) throw new Error("로그인이 만료되었습니다. 다시 연결해 주세요"); if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); });
    try {
      // 내 캘린더 목록 중 구글 캘린더 화면에서 '표시'로 켜 둔 것만
      const list = await api("users/me/calendarList", { minAccessRole: "reader", maxResults: 50 });
      const cals = (list.items || []).filter((c) => c.selected !== false).slice(0, 10);
      const all = [];
      for (const c of cals) {
        const r = await api(`calendars/${encodeURIComponent(c.id)}/events`, {
          timeMin: from + "T00:00:00+09:00", timeMax: to + "T00:00:00+09:00",
          singleEvents: "true", orderBy: "startTime", maxResults: 250,
        });
        (r.items || []).filter((it) => it.status !== "cancelled" && it.start).forEach((it) => all.push(toEvent(it)));
      }
      Store.set("gcal.cache", { events: all, time: Date.now(), from, to });
      Store.set("gcal.error", "");
    } catch (err) {
      console.warn("구글 캘린더 오류:", err);
      Store.set("gcal.error", err.message);
      if (/만료/.test(err.message)) { try { sessionStorage.removeItem("dash.gcal.token"); } catch {} }
    }
    busy = false; render();
  }

  // 연결 해제: 저장한 일정·토큰 지우고 구글 권한도 반납
  function disconnect() {
    if (!App.ask("구글 캘린더 연결을 해제할까요? 이 기기에 저장된 구글 일정도 지워집니다.")) return;
    const t = getToken();
    if (t && window.google && google.accounts) google.accounts.oauth2.revoke(t, () => {});
    try { sessionStorage.removeItem("dash.gcal.token"); } catch {}
    ["gcal.cache", "gcal.connected", "gcal.error"].forEach((k) => Store.remove(k));
    render();
  }

  // ─────────────────────────────────────────────────────────────
  // 2. 화면 그리기
  // ─────────────────────────────────────────────────────────────
  function render() {
    const box = $("#miniCal");
    if (!box) return;
    const today = App.today();
    if (!view) view = ym(today);
    if (!selected) selected = today;
    box.innerHTML = "";

    // 머리: ‹ 2026년 12월 ›  (제목을 누르면 오늘로)
    const [y, m] = view.split("-").map(Number);
    box.append(h("div", { class: "mc-head" },
      h("button", { type: "button", class: "mc-nav", title: "이전 달", text: "‹", onclick: () => move(-1) }),
      h("button", { type: "button", class: "mc-title", title: "오늘로", text: `${y}년 ${m}월`, onclick: () => { view = ym(today); selected = today; render(); } }),
      h("button", { type: "button", class: "mc-nav", title: "다음 달", text: "›", onclick: () => move(1) })));

    // 요일 + 날짜 칸
    const grid = h("div", { class: "mc-grid" });
    ["일", "월", "화", "수", "목", "금", "토"].forEach((w, i) => grid.append(h("span", { class: "mc-wd" + (i === 0 ? " sun" : i === 6 ? " sat" : ""), text: w })));
    const first = firstOf(view), lead = App.weekday(first);
    for (let i = 0; i < lead; i++) grid.append(h("span"));
    for (let d = 1; d <= daysIn(view); d++) {
      const k = `${view}-${App.pad(d)}`, wd = App.weekday(k);
      const hol = App.holidayName ? App.holidayName(k) : "";
      const ann = App.anniversaryOn ? App.anniversaryOn(k) : "";
      const evs = eventsOn(k);
      const tip = [hol, ann, ...evs.map((e) => (e.time ? e.time + " " : "") + e.title)].filter(Boolean).join("\n");
      grid.append(h("button", {
        type: "button",
        class: "mc-day" + (wd === 0 || hol ? " sun" : wd === 6 ? " sat" : "") + (k === today ? " today" : "") + (k === selected ? " sel" : ""),
        title: tip || null, onclick: () => { selected = k; render(); },
      }, String(d), evs.length || ann ? h("i", { class: ann && !evs.length ? "ann" : "" }) : null));
    }
    box.append(grid);

    // 선택한 날의 일정 (공휴일·기념일·구글 일정)
    const list = h("ul", { class: "mc-list" });
    const hol = App.holidayName ? App.holidayName(selected) : "";
    const ann = App.anniversaryOn ? App.anniversaryOn(selected) : "";
    if (hol) list.append(h("li", { class: "hol" }, h("span", { text: "공휴일" }), h("b", { text: hol })));
    if (ann) list.append(h("li", { class: "ann" }, h("span", { text: "기념일" }), h("b", { text: ann })));
    const evs = eventsOn(selected);
    evs.slice(0, 4).forEach((e) => list.append(h("li", null,
      h("span", { text: e.time || "종일" }),
      e.link ? h("a", { href: e.link, target: "_blank", rel: "noopener noreferrer", text: e.title }) : h("b", { text: e.title }))));
    if (evs.length > 4) list.append(h("li", { class: "more", text: `외 ${evs.length - 4}건` }));
    const [, sm, sd] = selected.split("-").map(Number);
    box.append(h("div", { class: "mc-day-title", text: `${sm}월 ${sd}일 (${App.WEEK_KO[App.weekday(selected)]})` + (selected === today ? " · 오늘" : "") }));
    if (!list.children.length) list.append(h("li", { class: "none", text: connected() ? "일정 없음" : "구글 캘린더를 연결하면 일정이 표시됩니다" }));
    box.append(list);

    // 아래: 구글 연결 상태
    const c = cache(), err = Store.get("gcal.error", "");
    const foot = h("div", { class: "mc-foot" });
    if (!connected()) {
      foot.append(h("button", { type: "button", class: "mc-btn", text: clientId() ? "구글 캘린더 연결" : "구글 캘린더 연결 설정", onclick: signIn }));
    } else {
      foot.append(h("span", { class: "mc-status" + (err ? " err" : ""), text: busy ? "불러오는 중…" : err ? "⚠ " + err : c ? `구글 · ${App.fmtTime(c.time)} 업데이트` : "구글 연결됨" }),
        h("button", { type: "button", class: "mc-btn", title: "구글 일정 다시 받기", text: "↻", onclick: sync }));
    }
    box.append(foot);
  }

  // 달 이동: 저장된 범위를 벗어나면 (로그인 상태일 때) 새로 받아옴
  function move(n) {
    view = shiftMonth(view, n);
    selected = firstOf(view) <= App.today() && App.today() < firstOf(shiftMonth(view, 1)) ? App.today() : firstOf(view);
    render();
    const c = cache();
    if (connected() && getToken() && c && (firstOf(view) < c.from || firstOf(shiftMonth(view, 1)) > c.to)) sync();
  }

  // ─────────────────────────────────────────────────────────────
  // 3. 연결 설정 안내 + ⚙ 설정 항목
  // ─────────────────────────────────────────────────────────────
  function guideList() {
    const origin = location.origin.startsWith("http") ? location.origin : "https://bonap1982.github.io";
    const steps = [
      ["구글 클라우드 접속", "console.cloud.google.com 에 내 구글 계정으로 로그인 → 위쪽 프로젝트 선택 → '새 프로젝트' (이름 예: dashboard) → 만들기"],
      ["캘린더 API 켜기", "왼쪽 메뉴 'API 및 서비스' → '라이브러리' → 'Google Calendar API' 검색 → '사용' 클릭"],
      ["동의 화면 만들기", "'Google 인증 플랫폼'(또는 'OAuth 동의 화면') → 시작하기 → 앱 이름(예: 나의 대시보드)·내 이메일 입력 → 대상: '외부' → 만들기"],
      ["테스트 사용자 추가 (꼭 필요)", "'대상(Audience)' 메뉴 → 테스트 사용자 '+ Add users' → 달력을 볼 때 로그인할 Gmail 주소를 모두 입력 → 저장. 빠뜨리면 '액세스 차단됨 · 403 access_denied'가 나옵니다"],
      ["클라이언트 ID 만들기", `'클라이언트' 메뉴 → 클라이언트 만들기 → 유형 '웹 애플리케이션' → '승인된 자바스크립트 원본'에 ${origin} 추가 (PC 서버도 쓰면 http://localhost:8000 도 추가) → 만들기`],
      ["대시보드에 붙여넣기", "만들어진 클라이언트 ID(…apps.googleusercontent.com)를 복사 → 아래 칸에 붙여넣고 저장 → 달력의 '구글 캘린더 연결' 클릭"],
      ["처음 로그인할 때", "'Google에서 확인하지 않은 앱' 경고가 나오면 내가 만든 앱이므로 '고급' → '(앱 이름)으로 이동' → 허용"],
    ];
    return h("ol", { class: "gc-steps" }, ...steps.map(([t, d]) => h("li", null, h("b", { text: t }), h("span", { text: d }))));
  }
  function idForm(after) {
    const input = h("input", { type: "text", value: clientId(), placeholder: "123456-abc.apps.googleusercontent.com", "aria-label": "구글 클라이언트 ID" });
    const save = h("button", { class: "btn primary", type: "button", text: "저장", onclick: () => {
      const v = input.value.trim();
      if (v && !/^[\w.-]+\.apps\.googleusercontent\.com$/.test(v)) { App.toast("클라이언트 ID 형식이 아닙니다 (…apps.googleusercontent.com)"); return; }
      Store.set("gcal.clientId", v);
      if (v) prepare().catch(() => {});
      App.toast(v ? "저장했습니다. 달력의 '구글 캘린더 연결'을 눌러 주세요" : "클라이언트 ID를 지웠습니다");
      render(); after && after();
    } });
    return h("div", { class: "inline-form" }, input, save);
  }
  function openSetup() {
    App.openModal("구글 캘린더 연결 설정", h("div", null,
      h("p", { class: "muted small", text: "처음 한 번만 하면 됩니다 (무료, 10~15분). 클라이언트 ID는 비밀번호가 아니라서 저장해도 안전하며, 대시보드는 일정을 읽기만 합니다." }),
      guideList(), idForm(() => App.closeModal())), { wide: true });
  }
  function settingsSection() {
    const sec = h("div", { class: "set-section" },
      h("h4", { text: "구글 캘린더" }),
      h("p", { class: "muted small", text: connected() ? "연결됨 — 상단 달력에 구글 일정이 표시됩니다." : "상단 달력에 구글 캘린더 일정을 표시하려면 클라이언트 ID를 입력하고 연결하세요." }),
      idForm(),
      h("div", { class: "btn-row", style: "margin-top:8px" },
        h("button", { class: "btn", type: "button", text: "설정 방법 보기", onclick: () => { App.closeModal(); openSetup(); } }),
        connected() ? h("button", { class: "btn danger", type: "button", text: "연결 해제", onclick: () => { disconnect(); App.closeModal(); } }) : null));
    return sec;
  }

  // ── 시작 ──
  App.settingsExtras = [...(App.settingsExtras || []), settingsSection];
  window.addEventListener("DOMContentLoaded", () => {
    try {
      render();
      prepare().catch((e) => console.warn("구글 로그인 도구 준비 실패:", e));
      // 이 탭에서 아직 유효한 로그인이 있으면 조용히 최신 일정 받기 (팝업 없음)
      if (connected() && getToken()) sync();
    } catch (e) { console.error("달력 오류:", e); }
  });
  App.on("daychange", () => { view = null; selected = null; render(); });
  App.on("sync-updated", render); // 동기화로 기념일이 바뀌면 달력 점 다시 그리기
  App.on("resume", () => { const c = cache(); if (connected() && getToken() && (!c || Date.now() - c.time > 15 * 60000)) sync(); });
})();
