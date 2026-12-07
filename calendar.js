// =====================================================================
// calendar.js — ⑦ 일정 및 D-Day
// · 월간 캘린더, 선택한 날(기본: 오늘)의 일정, 다가오는 D-Day, 할 일 마감일 표시
// · 분류: 업무 / 개인 / 가족 / 여행 / 마감,  반복: 매일·매주·매월·매년
// · .ics 내보내기 → 구글 캘린더·아웃룩에서 '가져오기' 가능
//
// [나중에 구글·아웃룩 캘린더 연동을 위한 데이터 구조]
//  { id, title, start:"YYYY-MM-DD", end:"YYYY-MM-DD"(여러 날 일정, 선택), time:"HH:MM"(선택),
//    cat, repeat:"none|daily|weekly|monthly|yearly", dday:true/false, memo, source:"local" }
//  → 구글 캘린더 이벤트의 summary / start.date / end.date / recurrence(RRULE) 와 1:1로 대응
//    source 값으로 "google" 등을 구분해 동기화 기능을 붙일 수 있습니다.
// 저장: localStorage "dash.events"
// =====================================================================

(() => {
  const { h, $ } = App;
  const CATS = ["업무", "개인", "가족", "여행", "마감"];
  const REPEAT = { none: "반복 없음", daily: "매일", weekly: "매주", monthly: "매월", yearly: "매년" };

  let events = Store.get("events", []);
  let selected = App.today();
  let viewMonth = selected.slice(0, 7); // "2026-12"

  function save() {
    Store.set("events", events);
    render();
    App.emit("calendar-changed");
  }

  // ── 반복 일정 계산 ──
  // base(시작일 후보)가 이 일정의 반복 규칙에 맞는지
  function matchesStart(ev, base) {
    if (base < ev.start) return false;
    const [, sm, sd] = ev.start.split("-").map(Number);
    const [, bm, bd] = base.split("-").map(Number);
    switch (ev.repeat) {
      case "daily": return true;
      case "weekly": return App.diffDays(ev.start, base) % 7 === 0;
      case "monthly": return bd === sd;
      case "yearly": return bm === sm && bd === sd;
      default: return base === ev.start;
    }
  }
  const lengthOf = (ev) => (ev.end && ev.end > ev.start ? App.diffDays(ev.start, ev.end) : 0);
  // 이 날짜에 일정이 있는지 (여러 날 일정은 기간 전체)
  function occursOn(ev, k) {
    const len = lengthOf(ev);
    for (let o = 0; o <= len; o++) if (matchesStart(ev, App.addDays(k, -o))) return true;
    return false;
  }
  // from 날짜 이후 첫 시작일 (D-Day 계산용, 최대 400일 탐색)
  function nextStart(ev, from) {
    if (ev.repeat === "none") return ev.start >= from ? ev.start : null;
    let k = ev.start > from ? ev.start : from;
    for (let i = 0; i < 400; i++, k = App.addDays(k, 1)) if (matchesStart(ev, k)) return k;
    return null;
  }
  const eventsOn = (k) => events.filter((ev) => occursOn(ev, k)).sort((a, b) => (a.time || "").localeCompare(b.time || ""));
  const todoDuesOn = (k) => (typeof App.getTodoDues === "function" ? App.getTodoDues().filter((t) => t.date === k) : []);

  // 다가오는 D-Day 목록 (헤더에서도 사용)
  App.getDdays = () => {
    const today = App.today();
    return events.filter((ev) => ev.dday)
      .map((ev) => { const d = nextStart(ev, today); return d ? { title: ev.title, date: d, days: App.diffDays(today, d), id: ev.id } : null; })
      .filter(Boolean).sort((a, b) => a.days - b.days);
  };

  // ── 화면 ──
  function render() {
    const body = $("#calendarBody");
    body.innerHTML = "";
    const today = App.today();
    const wrap = h("div", { class: "cal-wrap" });

    // ◀ 2026년 12월 ▶
    const [y, m] = viewMonth.split("-").map(Number);
    const moveMonth = (n) => { viewMonth = App.addMonths(viewMonth + "-01", n).slice(0, 7); render(); };
    const left = h("div", null,
      h("div", { class: "cal-nav" },
        h("button", { class: "icon-btn small", type: "button", title: "이전 달", text: "◀", onclick: () => moveMonth(-1) }),
        h("strong", { text: `${y}년 ${m}월` }),
        h("div", { class: "btn-row" },
          h("button", { class: "btn", type: "button", text: "오늘", onclick: () => { selected = today; viewMonth = today.slice(0, 7); render(); } }),
          h("button", { class: "icon-btn small", type: "button", title: "다음 달", text: "▶", onclick: () => moveMonth(1) }))));

    // 달력 칸 (일요일 시작, 6주)
    const grid = h("div", { class: "cal-grid" });
    App.WEEK_KO.forEach((w) => grid.append(h("div", { class: "cal-wd", text: w })));
    const first = viewMonth + "-01";
    let k = App.addDays(first, -App.weekday(first));
    for (let i = 0; i < 42; i++, k = App.addDays(k, 1)) {
      const day = k;
      const wd = App.weekday(day);
      const evs = eventsOn(day);
      const dues = todoDuesOn(day);
      const cls = ["cal-day", day.slice(0, 7) !== viewMonth && "other", day === today && "today", day === selected && "selected",
        wd === 0 && "sun", wd === 6 && "sat"].filter(Boolean).join(" ");
      const dots = h("div", { class: "cal-dots" },
        ...evs.slice(0, 4).map((ev) => h("i", { class: "ev-cat-" + ev.cat })),
        ...(dues.length ? [h("i", { class: "ev-cat-할일" })] : []));
      grid.append(h("button", {
        class: cls, type: "button",
        title: [...evs.map((e) => e.title), ...dues.map((d) => "[할 일] " + d.title)].join("\n") || App.fmtDate(day),
        onclick: () => { selected = day; if (day.slice(0, 7) !== viewMonth) viewMonth = day.slice(0, 7); render(); },
      }, h("span", { class: "d", text: String(+day.slice(8)) }), dots));
    }
    left.append(grid);
    left.append(h("div", { class: "chips", style: "margin-top:8px" },
      ...[...CATS, "할일"].map((c) => h("span", { class: "badge gray ev-cat-" + c }, h("i", { style: "width:7px;height:7px;border-radius:50%;background:var(--c);display:inline-block" }), c === "할일" ? "할 일 마감" : c))));
    wrap.append(left);

    // 오른쪽: 선택한 날 일정 + D-Day + 이번 주 마감
    const right = h("div");
    const selEvs = eventsOn(selected);
    const selDues = todoDuesOn(selected);
    right.append(h("div", { class: "sub-title", text: selected === today ? `오늘의 일정 · ${App.fmtDate(selected)}` : App.fmtDate(selected, true) }));
    const ul = h("ul", { class: "ev-list" });
    if (!selEvs.length && !selDues.length) ul.append(h("li", { class: "empty", text: "일정이 없습니다." }));
    selEvs.forEach((ev) => ul.append(h("li", { class: "ev-item ev-cat-" + ev.cat },
      h("span", { class: "ev-bar" }),
      h("div", { class: "ev-main" },
        h("div", { class: "ev-title", text: ev.title }),
        h("div", { class: "ev-meta", text: [ev.cat, ev.time, ev.end && ev.end > ev.start ? `${ev.start.slice(5)}~${ev.end.slice(5)}` : "",
          ev.repeat !== "none" ? "↻ " + REPEAT[ev.repeat] : "", ev.memo].filter(Boolean).join(" · ") })),
      h("button", { class: "mini-icon", type: "button", title: "수정", text: "✎", onclick: () => openForm(ev) }))));
    selDues.forEach((t) => ul.append(h("li", { class: "ev-item ev-cat-할일" },
      h("span", { class: "ev-bar" }),
      h("div", { class: "ev-main" }, h("div", { class: "ev-title", text: (t.star ? "★ " : "") + t.title }), h("div", { class: "ev-meta", text: `할 일 마감 · ${t.cat}` })))));
    right.append(ul);
    right.append(h("button", { class: "btn", type: "button", style: "margin-top:8px", text: "+ 이 날 일정 추가", onclick: () => openForm(null, selected) }));

    // 다가오는 D-Day
    right.append(h("div", { class: "sub-title", text: "다가오는 D-Day" }));
    const dl = h("ul", { class: "ev-list" });
    const ddays = App.getDdays().slice(0, 6);
    if (!ddays.length) dl.append(h("li", { class: "empty", text: "일정 추가 시 'D-Day 표시'를 켜면 여기에 나옵니다." }));
    ddays.forEach((d) => dl.append(h("li", { class: "ev-item" },
      h("span", { class: "dday-num", text: d.days === 0 ? "D-Day" : `D-${d.days}` }),
      h("div", { class: "ev-main" }, h("div", { class: "ev-title", text: d.title }), h("div", { class: "ev-meta", text: App.fmtDate(d.date, true) })))));
    right.append(dl);

    // 7일 안에 마감되는 할 일
    const soon = (typeof App.getTodoDues === "function" ? App.getTodoDues() : [])
      .filter((t) => t.date >= today && App.diffDays(today, t.date) <= 7).sort((a, b) => a.date.localeCompare(b.date));
    if (soon.length) {
      right.append(h("div", { class: "sub-title", text: "7일 안에 마감되는 할 일" }));
      right.append(h("ul", { class: "ev-list" }, ...soon.slice(0, 6).map((t) => h("li", { class: "ev-item ev-cat-마감" },
        h("span", { class: "dday-num", text: t.date === today ? "오늘" : `D-${App.diffDays(today, t.date)}` }),
        h("div", { class: "ev-main" }, h("div", { class: "ev-title", text: t.title }), h("div", { class: "ev-meta", text: t.cat }))))));
    }
    right.append(h("div", { class: "btn-row", style: "margin-top:12px" },
      h("button", { class: "btn", type: "button", text: "캘린더 파일(.ics) 내보내기", title: "구글 캘린더·아웃룩에서 가져오기", onclick: exportIcs })));
    wrap.append(right);
    body.append(wrap);
  }

  // ── 일정 추가·수정 창 ──
  function openForm(ev, date) {
    const isNew = !ev;
    const title = h("input", { type: "text", maxlength: 80, required: true, placeholder: "예: 인니 출장, 견적 제출 마감", value: ev ? ev.title : "" });
    const cat = h("select", null, ...CATS.map((c) => h("option", { value: c, text: c, selected: ev ? ev.cat === c : c === "업무" })));
    const start = h("input", { type: "date", required: true, value: ev ? ev.start : date || App.today() });
    const end = h("input", { type: "date", value: ev ? ev.end || "" : "" });
    const time = h("input", { type: "time", value: ev ? ev.time || "" : "" });
    const rep = h("select", null, ...Object.entries(REPEAT).map(([v, t]) => h("option", { value: v, text: t, selected: ev ? ev.repeat === v : v === "none" })));
    const dday = h("input", { type: "checkbox", checked: ev ? ev.dday : false });
    const memo = h("input", { type: "text", maxlength: 100, placeholder: "메모 (선택)", value: ev ? ev.memo || "" : "" });
    // 마감·여행은 D-Day를 기본으로 켬
    cat.addEventListener("change", () => { if (isNew && (cat.value === "마감" || cat.value === "여행")) dday.checked = true; });
    const msg = h("p", { class: "status err" });

    const form = h("form", { onsubmit: (e) => {
      e.preventDefault();
      if (end.value && end.value < start.value) { msg.textContent = "종료일이 시작일보다 빠릅니다."; return; }
      const data = { title: title.value.trim(), cat: cat.value, start: start.value, end: end.value, time: time.value,
        repeat: rep.value, dday: dday.checked, memo: memo.value.trim() };
      if (isNew) events.push({ id: App.uid(), source: "local", ...data });
      else Object.assign(ev, data);
      selected = start.value;
      viewMonth = start.value.slice(0, 7);
      App.closeModal();
      save();
      App.toast(isNew ? "일정을 추가했습니다" : "일정을 수정했습니다");
    } },
      h("div", { class: "form-grid" },
        h("label", { class: "field full" }, h("span", { text: "제목" }), title),
        h("label", { class: "field" }, h("span", { text: "분류" }), cat),
        h("label", { class: "field" }, h("span", { text: "시간 (선택)" }), time),
        h("label", { class: "field" }, h("span", { text: "시작일" }), start),
        h("label", { class: "field" }, h("span", { text: "종료일 (여러 날 일정)" }), end),
        h("label", { class: "field" }, h("span", { text: "반복" }), rep),
        h("label", { class: "field", style: "flex-direction:row;align-items:center;gap:8px;padding-top:18px" }, dday, h("span", { text: "D-Day 표시" })),
        h("label", { class: "field full" }, h("span", { text: "메모" }), memo)),
      msg,
      h("div", { class: "form-actions" },
        !isNew && h("button", { class: "btn danger", type: "button", text: "삭제", onclick: () => {
          if (!App.ask(`'${ev.title}' 일정을 삭제할까요?`)) return;
          events = events.filter((x) => x.id !== ev.id);
          App.closeModal();
          save();
        } }),
        h("button", { class: "btn primary", type: "submit", text: isNew ? "추가" : "저장" })));
    App.openModal(isNew ? "일정 추가" : "일정 수정", form);
  }

  // ── .ics(표준 캘린더 파일) 내보내기 ──
  function exportIcs() {
    if (!events.length) { App.toast("내보낼 일정이 없습니다"); return; }
    const esc = (s) => String(s || "").replace(/[\\;,]/g, (c) => "\\" + c).replace(/\n/g, "\\n");
    const d8 = (k) => k.replace(/-/g, "");
    const rrule = { daily: "DAILY", weekly: "WEEKLY", monthly: "MONTHLY", yearly: "YEARLY" };
    const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//my-dashboard//KO", "CALSCALE:GREGORIAN"];
    events.forEach((ev) => {
      lines.push("BEGIN:VEVENT", `UID:${ev.id}@my-dashboard`, `SUMMARY:${esc(ev.title)}`);
      if (ev.time) {
        // 시간이 있는 일정: 한국시간 기준 1시간짜리로 표시
        const [hh, mm] = ev.time.split(":");
        lines.push(`DTSTART;TZID=Asia/Seoul:${d8(ev.start)}T${hh}${mm}00`, `DURATION:PT1H`);
      } else {
        lines.push(`DTSTART;VALUE=DATE:${d8(ev.start)}`, `DTEND;VALUE=DATE:${d8(App.addDays(ev.end && ev.end > ev.start ? ev.end : ev.start, 1))}`);
      }
      if (rrule[ev.repeat]) lines.push(`RRULE:FREQ=${rrule[ev.repeat]}`);
      lines.push(`CATEGORIES:${esc(ev.cat)}`);
      if (ev.memo) lines.push(`DESCRIPTION:${esc(ev.memo)}`);
      lines.push("END:VEVENT");
    });
    lines.push("END:VCALENDAR");
    const blob = new Blob([lines.join("\r\n")], { type: "text/calendar;charset=utf-8" });
    const a = h("a", { href: URL.createObjectURL(blob), download: `my-schedule-${App.today().replace(/-/g, "")}.ics` });
    document.body.append(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    App.toast("캘린더 파일을 내려받았습니다");
  }

  App.register("calendar", {
    init() {
      render();
      $("#calAddBtn").addEventListener("click", () => openForm(null, selected));
      App.on("todo-changed", render); // 할 일 마감일이 바뀌면 달력에도 반영
      App.on("daychange", (k) => { selected = k; viewMonth = k.slice(0, 7); render(); });
    },
  });
})();
