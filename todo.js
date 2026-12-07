// =====================================================================
// todo.js — ④ 나만의 할 일 관리
// · 할 일 입력 → 목록에 추가. 완료 체크(취소선), 중요(★), 수정, 삭제
// · 안 한 일이 위, 완료한 일이 아래. 날짜가 지나도 그대로 남습니다.
// · (예전 버전에서 만든 반복 할 일은 완료하면 다음 회차가 계속 생깁니다)
// 저장: localStorage "dash.todos"
// =====================================================================

(() => {
  const { h, $ } = App;
  const REPEAT = { none: "반복 없음", daily: "매일", weekly: "매주", monthly: "매월" };

  let todos = Store.get("todos", []);
  let editingId = null;

  function save() {
    Store.set("todos", todos);
    render();
    App.emit("todo-changed");
  }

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

  // ── 화면 ── (입력칸 + 내가 적은 할 일 목록만 단순하게 표시)
  function render() {
    const body = $("#todoBody");
    body.innerHTML = "";

    // 진행률 = 완료한 개수 / 전체 개수
    const done = todos.filter((t) => t.done).length;
    const pct = todos.length ? Math.round((done / todos.length) * 100) : 0;
    $("#todoSummary").textContent = todos.length ? `${todos.length}개 중 ${done}개 완료 · ${pct}%` : "";
    body.append(h("div", { class: "progress", title: `진행률 ${pct}%` }, h("div", { style: `width:${pct}%` })));

    // 입력칸: 글만 적고 Enter
    const text = h("input", { type: "text", maxlength: 120, placeholder: "할 일을 입력하고 Enter", "aria-label": "할 일" });
    body.append(h("form", { onsubmit: (e) => {
      e.preventDefault();
      const v = text.value.trim();
      if (!v) return;
      todos.push({
        id: App.uid(), text: v, cat: "개인", priority: "보통", due: "",
        repeat: "none", star: false, done: false, doneAt: null, created: Date.now(),
      });
      save();
      $("#todoBody input[type=text]").focus();
    } },
      h("div", { class: "todo-quick" }, text, h("button", { class: "btn primary", type: "submit", text: "추가" }))));

    // 목록: 안 한 일 먼저(★ 위로), 완료한 일은 아래로
    const shown = [...todos].sort((a, b) => a.done - b.done || b.star - a.star || a.created - b.created);
    const ul = h("ul", { class: "todo-list" });
    if (!shown.length) ul.append(h("li", { class: "empty", text: "할 일이 없습니다. 위에서 추가해 보세요." }));
    shown.forEach((t) => ul.append(t.id === editingId ? editRow(t) : itemRow(t)));
    body.append(ul);
  }

  // 할 일 한 줄: 체크 · 내용 · ★ 수정 삭제
  function itemRow(t) {
    return h("li", { class: "todo-item" + (t.done ? " done" : "") },
      h("input", { type: "checkbox", checked: t.done, "aria-label": "완료", onchange: (e) => toggleDone(t, e.target.checked) }),
      h("div", { class: "todo-main" }, h("div", { class: "todo-text", text: t.text })),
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

  // 수정 중인 항목: 글만 고치는 입력칸
  function editRow(t) {
    const text = h("input", { type: "text", maxlength: 120, value: t.text });
    return h("li", { class: "todo-item" }, h("form", { class: "todo-edit todo-main", onsubmit: (e) => {
      e.preventDefault();
      if (!text.value.trim()) return;
      t.text = text.value.trim();
      editingId = null;
      save();
    } },
      text,
      h("div", { class: "btn-row" },
        h("button", { class: "btn primary", type: "submit", text: "저장" }),
        h("button", { class: "btn", type: "button", text: "취소", onclick: () => { editingId = null; render(); } }))));
  }

  // 달력에서 쓸 수 있도록: 미완료 할 일의 마감일 목록
  App.getTodoDues = () => todos.filter((t) => !t.done && t.due).map((t) => ({ date: t.due, title: t.text, cat: t.cat, star: t.star }));

  App.register("todo", {
    init() {
      render();
      // 다른 기기에서 바뀐 할 일이 동기화로 들어오면 다시 읽어 그리기
      App.on("sync-updated", () => { todos = Store.get("todos", []); editingId = null; render(); });
    },
  });
})();
