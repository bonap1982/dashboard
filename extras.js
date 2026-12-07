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
  ];
  const links = () => Store.get("links", null) || DEFAULT_LINKS;
  // 사이트 아이콘(파비콘): 구글 공개 아이콘 주소 사용, 실패하면 숨김
  const iconOf = (url) => { try { return "https://www.google.com/s2/favicons?sz=32&domain=" + new URL(url).hostname; } catch { return ""; } };

  function renderLinks() {
    const bar = $("#quickLinks");
    if (!bar) return;
    bar.innerHTML = "";
    links().forEach((l) => {
      const href = App.safeUrl(l.url); // http(s) 주소만 허용 (위험한 주소 차단)
      if (!href) return;
      const img = h("img", { src: iconOf(href), alt: "", width: 16, height: 16, loading: "lazy" });
      img.onerror = () => img.remove();
      bar.append(h("a", { class: "ql", href, target: "_blank", rel: "noopener noreferrer", title: href }, img, h("span", { text: l.name })));
    });
    bar.append(h("button", { class: "ql ql-edit", type: "button", title: "링크 편집 (⚙ 설정)", text: "✎ 편집",
      onclick: () => $("#settingsBtn").click() }));
  }

  function linkSection() {
    const sec = h("div", { class: "set-section" });
    const save = (arr) => { Store.set("links", arr); draw(); renderLinks(); };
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
  window.addEventListener("DOMContentLoaded", () => { renderLinks(); refreshHero(); });
  App.on("sync-updated", () => { renderLinks(); refreshHero(); }); // 다른 기기에서 바뀌면 다시 그림
  App.on("daychange", refreshHero);
})();
