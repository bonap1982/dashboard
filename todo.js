// =====================================================================
// todo.js — ④ 나만의 할 일 관리
// · 추가/수정/삭제, 완료 체크(취소선), 중요(★), 우선순위, 카테고리, 마감일, 반복(매일·매주·매월)
// · 필터: 오늘 / 예정 / 완료 / 전체 + 카테고리
// · 날짜가 지나도 미완료 항목은 그대로 남고 '기한 초과'로 강조됩니다.
// 저장: localStorage "dash.todos"
// =====================================================================

(() => {
  const { h, $ } = App;
  const CATS = ["업무", "개인", "가족", "건강", "영어", "투자"];
  const PRI = ["높음", "보통", "낮음"];
  const REPEAT = { none: "반복 없음", daily: "매일", weekly: "매주", monthly: "매월" };
  const PRI_ORDER = { 높음: 0, 보통: 1, 낮음: 2 };

  let todos = Store.get("todos", []);
  let view = Store.get("todo.view", "today");   // today | upcoming | done | all
  let catFilter = Store.get("todo.cat", "전체");
  let editingId = null;

  function save() {
    Store.set("todos", todos);
    render();
    App.emit("todo-changed");
  }

  // 마감일 상태 글자: "기한 3일 지남" / "오늘 마감" / "D-2"
  function dueInfo(t) {
    if (!t.due) return null;
    const d = App.diffDays(App.today(), t.due);
    if (t.done) return { cls: "", text: `마감 ${t.due.slice(5).replace("-", "/")}` };
    if (d < 0) return { cls: "overdue", text: `기한 ${-d}일 지남` };
    if (d === 0) return { cls: "due-today", text: "오늘 마감" };
    return { cls: "", text: `D-${d} (${t.due.slice(5).replace("-", "/")})` };
  }
  const isOverdue = (t) => !t.done && t.due && t.due < App.today();
  // '오늘 할 일' = 미완료이면서 (마감일 없음 또는 오늘까지 마감)
  const isToday = (t) => !t.done && (!t.due || t.due <= App.today());

  // 반복 일정 완료 시 다음 회차 만들기
  function nextDue(t) {
    const step = (k) => t.repeat === "daily" ? App.addDays(k, 1) : t.repeat === "weekly" ? App.addDays(k, 7) : App.addMonths(k, 1);
    let k = step(t.due || App.today());
    while (k < App.today()) k = step(k); // 오래 밀린 경우 오늘 이후로 맞춤
    return k;
  }
  function toggleDone(t, done) {
    t.done = done;
    t.doneAt = done ? Date.now() : null;
    if (done && t.repeat !== "none" && !t.spawned) {
      t.spawned = true; // 같은 항목에서 다음 회차가 두 번 생기지 않도록
      todos.push({ ...t, id: App.uid(), done: false, doneAt: null, spawned: false, due: nextDue(t), created: Date.now() });
      App.toast(`다음 ${REPEAT[t.repeat]} 일정이 추가되었습니다`);
    }
    save();
  }

  // ── 화면 ──
  function render() {
    const body = $("#todoBody");
    body.innerHTML = "";
    const today = App.today();

    // 오늘 진행률 = 오늘 완료 / (오늘 완료 + 오늘까지 남은 일)
    const doneToday = todos.filter((t) => t.done && t.doneAt && App.keyOf(t.doneAt) === today).length;
    const pending = todos.filter(isToday).length;
    const overdue = todos.filter(isOverdue).length;
    const pct = doneToday + pending ? Math.round((doneToday / (doneToday + pending)) * 100) : 0;
    $("#todoSummary").textContent = `오늘 ${doneToday}/${doneToday + pending} 완료 · ${pct}%` + (overdue ? ` · 기한 초과 ${overdue}` : "");
    body.append(h("div", { class: "progress", title: `오늘 진행률 ${pct}%` }, h("div", { style: `width:${pct}%` })));

    // 입력 양식
    const text = h("input", { type: "text", maxlength: 120, placeholder: "할 일을 입력하고 Enter", "aria-label": "할 일" });
    const cat = h("select", { "aria-label": "카테고리" }, ...CATS.map((c) => h("option", { value: c, text: c, selected: c === (catFilter !== "전체" ? catFilter : "업무") })));
    const pri = h("select", { "aria-label": "우선순위" }, ...PRI.map((p) => h("option", { value: p, text: "우선 " + p, selected: p === "보통" })));
    const due = h("input", { type: "date", "aria-label": "마감일", title: "마감일 (선택)" });
    const rep = h("select", { "aria-label": "반복" }, ...Object.entries(REPEAT).map(([v, t]) => h("option", { value: v, text: t })));
    body.append(h("form", { onsubmit: (e) => {
      e.preventDefault();
      const v = text.value.trim();
      if (!v) return;
      todos.push({
        id: App.uid(), text: v, cat: cat.value, priority: pri.value, due: due.value,
        repeat: rep.value, star: false, done: false, doneAt: null, created: Date.now(),
      });
      save();
      $("#todoBody input[type=text]").focus();
    } },
      h("div", { class: "todo-quick" }, text, h("button", { class: "btn primary", type: "submit", text: "추가" })),
      h("div", { class: "todo-more" }, cat, pri, due, rep)));

    // 보기 필터
    const counts = {
      today: todos.filter(isToday).length,
      upcoming: todos.filter((t) => !t.done && t.due > today).length,
      done: todos.filter((t) => t.done).length,
      all: todos.length,
    };
    const tabs = h("div", { class: "tabs" });
    [["today", "오늘"], ["upcoming", "예정"], ["done", "완료"], ["all", "전체"]].forEach(([v, label]) => {
      tabs.append(h("button", { class: "tab" + (view === v ? " active" : ""), type: "button", text: `${label} ${counts[v]}`,
        onclick: () => { view = v; Store.set("todo.view", v); render(); } }));
    });
    body.append(tabs);
    const chips = h("div", { class: "chips scroll" });
    ["전체", ...CATS].forEach((c) => chips.append(h("button", { class: "chip" + (catFilter === c ? " active" : ""), type: "button", text: c,
      onclick: () => { catFilter = c; Store.set("todo.cat", c); render(); } })));
    body.append(chips);

    // 목록
    const shown = todos.filter((t) => {
      if (catFilter !== "전체" && t.cat !== catFilter) return false;
      if (view === "today") return isToday(t);
      if (view === "upcoming") return !t.done && t.due > today;
      if (view === "done") return t.done;
      return true;
    }).sort((a, b) =>
      a.done - b.done || b.star - a.star || PRI_ORDER[a.priority] - PRI_ORDER[b.priority] ||
      (a.due || "9999").localeCompare(b.due || "9999") || b.created - a.created);

    const ul = h("ul", { class: "todo-list" });
    if (!shown.length) {
      const msg = { today: todos.length ? "오늘 할 일을 모두 끝냈어요! 🎉" : "할 일이 없습니다. 위에서 추가해 보세요.", upcoming: "예정된 할 일이 없습니다.", done: "완료한 항목이 없습니다.", all: "할 일이 없습니다. 위에서 추가해 보세요." }[view];
      ul.append(h("li", { class: "empty", text: msg }));
    }
    shown.forEach((t) => ul.append(t.id === editingId ? editRow(t) : itemRow(t)));
    body.append(ul);
  }

  function itemRow(t) {
    const di = dueInfo(t);
    const meta = h("div", { class: "todo-meta" }, h("span", { text: t.cat }));
    if (t.priority !== "보통") meta.append(h("span", { class: "pri-" + t.priority, text: "우선 " + t.priority }));
    if (di) meta.append(h("span", { class: di.cls, text: di.text }));
    if (t.repeat !== "none") meta.append(h("span", { text: "↻ " + REPEAT[t.repeat] }));
    return h("li", { class: "todo-item" + (t.done ? " done" : "") + (isOverdue(t) ? " is-overdue" : "") },
      h("input", { type: "checkbox", checked: t.done, "aria-label": "완료", onchange: (e) => toggleDone(t, e.target.checked) }),
      h("div", { class: "todo-main" }, h("div", { class: "todo-text", text: t.text }), meta),
      h("div", { class: "todo-btns" },
        h("button", { class: "mini-icon" + (t.star ? " star-on" : ""), type: "button", title: "중요 표시", text: t.star ? "★" : "☆",
          onclick: () => { t.star = !t.star; save(); } }),
        h("button", { class: "mini-icon", type: "button", title: "수정", text: "✎", onclick: () => { editingId = t.id; render(); } }),
        h("button", { class: "mini-icon", type: "button", title: "삭제", text: "✕", onclick: () => {
          if (!App.ask(`'${t.text}' 을(를) 삭제할까요?`)) return;
          todos = todos.filter((x) => x.id !== t.id);
          save();
        } })));
  }

  // 수정 중인 항목: 입력 양식으로 표시
  function editRow(t) {
    const text = h("input", { type: "text", maxlength: 120, value: t.text });
    const cat = h("select", null, ...CATS.map((c) => h("option", { value: c, text: c, selected: c === t.cat })));
    const pri = h("select", null, ...PRI.map((p) => h("option", { value: p, text: "우선 " + p, selected: p === t.priority })));
    const due = h("input", { type: "date", value: t.due || "" });
    const rep = h("select", null, ...Object.entries(REPEAT).map(([v, l]) => h("option", { value: v, text: l, selected: v === t.repeat })));
    return h("li", { class: "todo-item" }, h("form", { class: "todo-edit todo-main", onsubmit: (e) => {
      e.preventDefault();
      if (!text.value.trim()) return;
      Object.assign(t, { text: text.value.trim(), cat: cat.value, priority: pri.value, due: due.value, repeat: rep.value });
      editingId = null;
      save();
    } },
      text, h("div", { class: "todo-more" }, cat, pri, due, rep),
      h("div", { class: "btn-row" },
        h("button", { class: "btn primary", type: "submit", text: "저장" }),
        h("button", { class: "btn", type: "button", text: "취소", onclick: () => { editingId = null; render(); } }))));
  }

  // 달력에서 쓸 수 있도록: 미완료 할 일의 마감일 목록
  App.getTodoDues = () => todos.filter((t) => !t.done && t.due).map((t) => ({ date: t.due, title: t.text, cat: t.cat, star: t.star }));

  App.register("todo", {
    init() {
      render();
      App.on("daychange", render); // 자정이 지나면 '오늘' 목록 다시 계산
    },
  });
})();
