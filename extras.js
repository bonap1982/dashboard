// =====================================================================
// extras.js — D-Day 카운터 + 빠른 링크 모음
//   · D-Day: 상단 배너에 가까운 날 순서로 최대 3개 표시 (⚙ 설정에서 추가·삭제)
//   · 빠른 링크: 배너 아래 한 줄 버튼 (⚙ 설정에서 추가·삭제·순서 변경)
//   · 둘 다 sync.js로 기기 간 동기화됩니다 (저장 이름: "ddays", "links")
// =====================================================================

(() => {
  const { h, $ } = App;

  // ─────────────────────────────────────────────
  // 1. D-Day
  // ─────────────────────────────────────────────
  const ddays = () => Store.get("ddays", []); // [{ id, title, date: "YYYY-MM-DD" }]

  // 오늘 기준 남은 날 계산 → 지난 날은 빼고 가까운 순서로 (script.js의 상단 표시가 사용)
  App.getDdays = () => {
    const today = App.today();
    return ddays()
      .map((d) => ({ ...d, days: App.diffDays(today, d.date) }))
      .filter((d) => d.days >= 0)
      .sort((a, b) => a.days - b.days);
  };
  const refreshHero = () => App.emit("calendar-changed"); // 상단 D-Day 다시 그리기

  function ddaySection() {
    const sec = h("div", { class: "set-section" });
    const draw = () => {
      sec.innerHTML = "";
      sec.append(h("h4", { text: "D-Day" }),
        h("p", { class: "muted small", text: "상단 배너에 가까운 날 순서로 3개까지 표시됩니다. 지난 날짜는 자동으로 숨겨집니다." }));
      const list = h("ul", { class: "doodle-list" });
      const today = App.today();
      [...ddays()].sort((a, b) => a.date.localeCompare(b.date)).forEach((d) => {
        const n = App.diffDays(today, d.date);
        list.append(h("li", null,
          h("span", { text: `${d.title} · ${d.date} (${n > 0 ? "D-" + n : n === 0 ? "D-Day" : "지남"})` }),
          h("button", { class: "icon-btn small", type: "button", title: "삭제", text: "✕", onclick: () => {
            Store.set("ddays", ddays().filter((x) => x.id !== d.id)); draw(); refreshHero();
          } })));
      });
      if (!ddays().length) list.append(h("li", { class: "muted small", text: "등록된 D-Day가 없습니다." }));
      sec.append(list);

      const title = h("input", { type: "text", placeholder: "이름 (예: 나트랑 여행)", maxlength: "20" });
      const date = h("input", { type: "date", value: App.addDays(today, 30) });
      const add = h("button", { class: "btn primary", type: "button", text: "추가", onclick: () => {
        const t = title.value.trim();
        if (!t) { App.toast("이름을 입력해 주세요"); title.focus(); return; }
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date.value)) { App.toast("날짜를 선택해 주세요"); return; }
        Store.set("ddays", [...ddays(), { id: App.uid(), title: t, date: date.value }]);
        draw(); refreshHero(); App.toast("D-Day를 추가했습니다");
      } });
      sec.append(h("div", { class: "doodle-form" }, title, date, add));
    };
    draw();
    return sec;
  }

  // ─────────────────────────────────────────────
  // 2. 빠른 링크
  // ─────────────────────────────────────────────
  const DEFAULT_LINKS = [
    { id: "l1", name: "Gmail", url: "https://mail.google.com/" },
    { id: "l2", name: "구글 캘린더", url: "https://calendar.google.com/" },
    { id: "l3", name: "구글 드라이브", url: "https://drive.google.com/" },
    { id: "l4", name: "네이버", url: "https://www.naver.com/" },
    { id: "l5", name: "네이버 증권", url: "https://finance.naver.com/" },
    { id: "l6", name: "ChatGPT", url: "https://chatgpt.com/" },
    { id: "l7", name: "유튜브", url: "https://www.youtube.com/" },
    { id: "invest", name: "투자", url: "invest.html" },
  ];
  // 순서는 링크마다 순번(pos)으로 저장 → 순서도 기기 간 동기화됨 (예전엔 목록 자리만 바뀌어 동기화되지 않았음)
  const links = () => { const a = Store.get("links", null) || DEFAULT_LINKS;
    return a.map((x, i) => [x, i]).sort((p, q) => (p[0].pos ?? 1e3 + p[1]) - (q[0].pos ?? 1e3 + q[1])).map((v) => v[0]); };
  const withPos = (arr) => arr.map((x, i) => ({ ...x, pos: i }));
  // ── 대표 아이콘 ──
  // 자주 쓰는 사이트는 직접 그린 아이콘(회사 망에서도 항상 보임), 그 밖의 사이트는 로고를 받아오고
  // 못 받으면 이름 첫 글자 동그라미로 대신합니다. 아이콘 그림은 아래 고정된 문자열만 사용합니다.
  const SVG = (bg, inner) => `<svg viewBox="0 0 48 48" aria-hidden="true"><rect width="48" height="48" rx="12" fill="${bg}"/>${inner}</svg>`;
  const BUILTIN = {
    "mail.google.com": () => SVG("#ffffff", '<rect x="9" y="14" width="30" height="21" rx="3" fill="none" stroke="#ea4335" stroke-width="3"/><path d="M10 16l14 11 14-11" fill="none" stroke="#ea4335" stroke-width="3" stroke-linejoin="round"/>'),
    "calendar.google.com": () => SVG("#ffffff", `<rect x="10" y="11" width="28" height="27" rx="4" fill="none" stroke="#1a73e8" stroke-width="3"/><rect x="10" y="11" width="28" height="7" rx="3" fill="#1a73e8"/><text x="24" y="34" text-anchor="middle" font-size="14" font-weight="800" fill="#1a73e8" font-family="sans-serif">${App.parts(new Date()).d}</text>`),
    "drive.google.com": () => SVG("#ffffff", '<path d="M18 10h12l11 19h-12z" fill="#fbbc04"/><path d="M18 10L7 29l6 10 11-19z" fill="#34a853"/><path d="M13 39h23l6-10H19z" fill="#4285f4"/>'),
    "www.naver.com": () => SVG("#03c75a", '<path d="M14 13h7l7 11V13h6v22h-7l-7-11v11h-6z" fill="#fff"/>'),
    "finance.naver.com": () => SVG("#03c75a", '<path d="M11 33l9-9 6 5 11-13" fill="none" stroke="#fff" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M31 16h6v6" fill="none" stroke="#fff" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>'),
    "chatgpt.com": () => SVG("#000000", '<rect x="19" y="9" width="10" height="20" rx="5" fill="none" stroke="#fff" stroke-width="2.6" transform="rotate(0 24 24)"/><rect x="19" y="9" width="10" height="20" rx="5" fill="none" stroke="#fff" stroke-width="2.6" transform="rotate(60 24 24)"/><rect x="19" y="9" width="10" height="20" rx="5" fill="none" stroke="#fff" stroke-width="2.6" transform="rotate(120 24 24)"/><rect x="19" y="9" width="10" height="20" rx="5" fill="none" stroke="#fff" stroke-width="2.6" transform="rotate(180 24 24)"/><rect x="19" y="9" width="10" height="20" rx="5" fill="none" stroke="#fff" stroke-width="2.6" transform="rotate(240 24 24)"/><rect x="19" y="9" width="10" height="20" rx="5" fill="none" stroke="#fff" stroke-width="2.6" transform="rotate(300 24 24)"/>'),
    "www.youtube.com": () => SVG("#ff0000", '<path d="M20 15l14 9-14 9z" fill="#fff"/>'),
    "claude.ai": () => SVG("#d97757", '<rect x="22.5" y="9" width="3" height="11" rx="1.5" fill="#fff" transform="rotate(0 24 24)"/><rect x="22.5" y="9" width="3" height="11" rx="1.5" fill="#fff" transform="rotate(30 24 24)"/><rect x="22.5" y="9" width="3" height="11" rx="1.5" fill="#fff" transform="rotate(60 24 24)"/><rect x="22.5" y="9" width="3" height="11" rx="1.5" fill="#fff" transform="rotate(90 24 24)"/><rect x="22.5" y="9" width="3" height="11" rx="1.5" fill="#fff" transform="rotate(120 24 24)"/><rect x="22.5" y="9" width="3" height="11" rx="1.5" fill="#fff" transform="rotate(150 24 24)"/><rect x="22.5" y="9" width="3" height="11" rx="1.5" fill="#fff" transform="rotate(180 24 24)"/><rect x="22.5" y="9" width="3" height="11" rx="1.5" fill="#fff" transform="rotate(210 24 24)"/><rect x="22.5" y="9" width="3" height="11" rx="1.5" fill="#fff" transform="rotate(240 24 24)"/><rect x="22.5" y="9" width="3" height="11" rx="1.5" fill="#fff" transform="rotate(270 24 24)"/><rect x="22.5" y="9" width="3" height="11" rx="1.5" fill="#fff" transform="rotate(300 24 24)"/><rect x="22.5" y="9" width="3" height="11" rx="1.5" fill="#fff" transform="rotate(330 24 24)"/><circle cx="24" cy="24" r="4" fill="#fff"/>'),
    "www.daum.net": () => SVG("#ffffff", '<text x="24" y="30" text-anchor="middle" font-size="15" font-weight="800" font-family="sans-serif" letter-spacing="-0.5"><tspan fill="#3b6df0">D</tspan><tspan fill="#ea4335">a</tspan><tspan fill="#fbbc04">u</tspan><tspan fill="#34a853">m</tspan></text>'),
  };
  BUILTIN["m.daum.net"] = BUILTIN["www.daum.net"]; // 모바일 다음 주소도 같은 아이콘
  BUILTIN["chat.openai.com"] = BUILTIN["openai.com"] = BUILTIN["chatgpt.com"]; // 예전 ChatGPT 주소도 같은 아이콘
  const COLORS = ["#4f6bd8", "#16a085", "#e67e22", "#8e44ad", "#d6336c", "#2c3e50", "#0f8b8d"];
  // 투자 현황 아이콘: 네이비 방패 + 체크 표시
  // 투자 현황 페이지 아이콘: 동전 더미 + 원화(₩) 동전
  const INVEST_ICON = '<svg viewBox="0 0 48 48" aria-hidden="true"><rect width="48" height="48" rx="12" fill="#1f2d55"/>' +
    '<g fill="#e0a526" stroke="#1f2d55" stroke-width="1.6"><ellipse cx="17" cy="35" rx="9" ry="3.6"/><ellipse cx="17" cy="30.5" rx="9" ry="3.6"/><ellipse cx="17" cy="26" rx="9" ry="3.6"/></g>' +
    '<circle cx="30" cy="22" r="11" fill="#ffd166" stroke="#1f2d55" stroke-width="1.6"/><circle cx="30" cy="22" r="8.2" fill="none" stroke="#e0a526" stroke-width="1.4"/>' +
    '<path d="M25.4 17l2.3 10 2.3-7 2.3 7 2.3-10M24.6 21h10.8" fill="none" stroke="#1f2d55" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  function iconFor(href, name) {
    const box = h("span", { class: "ql-icon" });
    let host = "";
    try { host = new URL(href).hostname; } catch {}
    const make = BUILTIN[host] || BUILTIN[host.replace(/^www\./, "")] || BUILTIN["www." + host];
    if (make) { box.innerHTML = make(); return box; }
    if (/\/invest\.html$/.test(href)) { box.innerHTML = INVEST_ICON; return box; } // 투자 현황 페이지 전용 아이콘
    // 첫 글자 동그라미 (이름마다 같은 색)
    const ch = (name || "?").trim().charAt(0).toUpperCase();
    const color = COLORS[[...name].reduce((a, c) => a + c.charCodeAt(0), 0) % COLORS.length];
    box.append(h("span", { class: "ql-letter", text: ch, style: `background:${color}` }));
    // 사이트 로고 시도: 받아지면 글자 위에 덮고, 실패(차단·없음)하면 그대로 글자
    const img = h("img", { src: "https://www.google.com/s2/favicons?sz=64&domain=" + host, alt: "" });
    img.onload = () => { if (img.naturalWidth > 16) box.classList.add("has-img"); else img.remove(); };
    img.onerror = () => img.remove();
    box.append(img);
    return box;
  }

  function renderLinks() {
    const bar = $("#quickLinks");
    if (!bar) return;
    bar.innerHTML = "";
    const ls = links().slice();
    // '투자' 아이콘은 항상 표시 (동기화 중 저장 목록에서 빠져도 보이게)
    if (!ls.some((l) => /(^|\/)invest\.html$/.test(l.url || ""))) ls.push({ id: "invest", name: "투자", url: "invest.html" });
    ls.forEach((l) => {
      // http(s) 주소만 허용 (위험한 주소 차단). 같은 사이트의 페이지(예: invest.html)는 이 사이트 주소로 바꿔서 허용
      const href = App.safeUrl(l.url) || (/^[\w-]+\.html$/.test(l.url) ? new URL(l.url, location.href).href : null);
      if (!href) return;
      bar.append(h("a", { class: "ql", href, target: "_blank", rel: "noopener noreferrer", title: `${l.name} · ${href}` },
        iconFor(href, l.name), h("span", { class: "ql-name", text: l.name })));
    });
    bar.append(h("button", { class: "ql ql-edit", type: "button", title: "링크 편집 (⚙ 설정)" },
      h("span", { class: "ql-icon" }, h("span", { class: "ql-letter ql-plus", text: "✎" })), h("span", { class: "ql-name", text: "편집" })));
    bar.lastChild.onclick = () => $("#settingsBtn").click();
  }

  function linkSection() {
    const sec = h("div", { class: "set-section" });
    const save = (arr) => { Store.set("links", withPos(arr)); draw(); renderLinks(); };
    const draw = () => {
      sec.innerHTML = "";
      sec.append(h("h4", { text: "빠른 링크" }));
      const list = h("ul", { class: "doodle-list" });
      const arr = links();
      arr.forEach((l, i) => {
        const move = (dir) => {
          const a = [...links()]; const j = i + dir;
          if (j < 0 || j >= a.length) return;
          [a[i], a[j]] = [a[j], a[i]]; save(a);
        };
        list.append(h("li", null,
          h("span", { class: "ql-row", text: `${l.name} · ${l.url}` }),
          h("span", null,
            h("button", { class: "icon-btn small", type: "button", title: "위로", text: "↑", onclick: () => move(-1) }),
            h("button", { class: "icon-btn small", type: "button", title: "아래로", text: "↓", onclick: () => move(1) }),
            h("button", { class: "icon-btn small", type: "button", title: "삭제", text: "✕", onclick: () => save(links().filter((x) => x.id !== l.id)) }))));
      });
      if (!arr.length) list.append(h("li", { class: "muted small", text: "등록된 링크가 없습니다." }));
      sec.append(list);

      const name = h("input", { type: "text", placeholder: "이름 (예: 회사 메일)", maxlength: "16" });
      const url = h("input", { type: "url", placeholder: "주소 (https://...)" });
      const add = h("button", { class: "btn primary", type: "button", text: "추가", onclick: () => {
        const n = name.value.trim();
        let u = url.value.trim();
        if (u && !/^https?:\/\//i.test(u)) u = "https://" + u; // "naver.com"처럼 적어도 되게
        if (!n) { App.toast("이름을 입력해 주세요"); name.focus(); return; }
        if (!App.safeUrl(u)) { App.toast("올바른 주소를 입력해 주세요"); url.focus(); return; }
        save([...links(), { id: App.uid(), name: n, url: u }]);
        App.toast("링크를 추가했습니다");
      } });
      sec.append(h("div", { class: "doodle-form" }, name, url, add));
    };
    draw();
    return sec;
  }

  // ── 시작 ──
  App.settingsExtras = [...(App.settingsExtras || []), ddaySection, linkSection];
  // 이미 링크를 저장해 둔 기기에도 '투자' 아이콘을 한 번만 추가 (지우면 다시 넣지 않음)
  function addInvestLinkOnce() {
    const saved = Store.get("links", null);
    if (!saved || Store.get("links.investAdded", false)) return;
    if (!saved.some((l) => l.id === "invest" || /invest\.html$/.test(l.url || ""))) {
      saved.push({ id: "invest", name: "투자", url: "invest.html" });
      Store.set("links", saved);
    }
    Store.set("links.investAdded", true);
  }
  // 순번이 없는 예전 목록: PC(마우스 기기)에서 연 순서를 기준으로 한 번 매김 → 휴대폰은 동기화로 같은 순서를 받음
  function fixLinkOrder() {
    const saved = Store.get("links", null);
    if (!saved || !saved.some((x) => x.pos == null) || !matchMedia("(pointer: fine)").matches) return;
    Store.set("links", withPos(links()));
  }
  window.addEventListener("DOMContentLoaded", () => { addInvestLinkOnce(); fixLinkOrder(); renderLinks(); refreshHero(); });
  App.on("sync-updated", () => { fixLinkOrder(); renderLinks(); refreshHero(); }); // 다른 기기에서 바뀌면 다시 그림
  App.on("daychange", refreshHero);
})();
