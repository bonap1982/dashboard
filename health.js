// =====================================================================
// health.js — ⑧ 건강 및 운동 관리
// · 주간 목표(기본): 웨이트 4회 + 러닝 1회 (config.js에서 변경)
// · 기록: 날짜, 운동 부위, 종목, 중량·횟수·세트 / 러닝 시간·거리, 체중
// · 주간 달성률, 이전 기록 조회, 주간·월간 비교, 체중 추이
// 저장: localStorage "dash.health.workouts", "dash.health.weights"
// =====================================================================

(() => {
  const { h, $ } = App;
  const GOAL_W = CONFIG.health.weeklyWeightGoal ?? 4;
  const GOAL_R = CONFIG.health.weeklyRunGoal ?? 1;
  // 부위별 자주 쓰는 종목 (입력 시 추천 목록, 직접 입력도 가능)
  const PARTS = {
    가슴: ["벤치프레스", "인클라인 벤치프레스", "덤벨 프레스", "딥스", "케이블 플라이"],
    등: ["데드리프트", "랫풀다운", "바벨 로우", "풀업", "시티드 로우"],
    하체: ["스쿼트", "레그 프레스", "런지", "레그 익스텐션", "레그 컬"],
    어깨: ["오버헤드 프레스", "사이드 레터럴 레이즈", "리어 델트 플라이"],
    팔: ["바벨 컬", "덤벨 컬", "트라이셉스 푸시다운", "라잉 익스텐션"],
    코어: ["플랭크", "행잉 레그 레이즈", "크런치"],
    전신: ["케틀벨 스윙", "버피", "클린"],
  };

  let workouts = Store.get("health.workouts", []);
  let weights = Store.get("health.weights", []); // [{date, kg}]
  let tab = Store.get("health.tab", "week");      // week | log | compare
  let partFilter = "전체";

  function save() {
    Store.set("health.workouts", workouts);
    Store.set("health.weights", weights);
    render();
  }

  // ── 계산 도우미 ──
  const inRange = (k, a, b) => k >= a && k <= b;
  const volume = (w) => (w.type === "weight" ? (w.kg || 0) * (w.reps || 0) * (w.sets || 0) : 0); // 총 볼륨(kg)
  function stats(from, to) {
    const list = workouts.filter((w) => inRange(w.date, from, to));
    const wDays = new Set(list.filter((w) => w.type === "weight").map((w) => w.date)).size;
    const rDays = new Set(list.filter((w) => w.type === "run").map((w) => w.date)).size;
    const km = list.filter((w) => w.type === "run").reduce((s, w) => s + (w.km || 0), 0);
    const vol = list.reduce((s, w) => s + volume(w), 0);
    const bw = weights.filter((x) => inRange(x.date, from, to));
    const avgBw = bw.length ? bw.reduce((s, x) => s + x.kg, 0) / bw.length : null;
    return { wDays, rDays, km, vol, avgBw };
  }
  const monthStart = (k) => k.slice(0, 8) + "01";
  const monthEnd = (k) => App.addDays(App.addMonths(monthStart(k), 1), -1);

  // ── 화면 ──
  function render() {
    const body = $("#healthBody");
    body.innerHTML = "";
    const today = App.today();
    const ws = App.weekStart(today);
    const week = stats(ws, App.addDays(ws, 6));
    const achieved = Math.min(week.wDays, GOAL_W) + Math.min(week.rDays, GOAL_R);
    const pct = Math.round((achieved / (GOAL_W + GOAL_R)) * 100);

    // 탭
    const tabs = h("div", { class: "tabs" });
    [["week", `이번 주 ${pct}%`], ["log", "기록"], ["compare", "비교"]].forEach(([v, label]) =>
      tabs.append(h("button", { class: "tab" + (tab === v ? " active" : ""), type: "button", text: label,
        onclick: () => { tab = v; Store.set("health.tab", v); render(); } })));
    body.append(tabs);

    if (tab === "week") renderWeek(body, ws, week, pct);
    else if (tab === "log") renderLog(body);
    else renderCompare(body);
  }

  // 이번 주: 요일별 운동 표시 + 목표 달성 막대 + 체중
  function renderWeek(body, ws, week, pct) {
    const today = App.today();
    const days = h("div", { class: "hl-week" });
    for (let i = 0; i < 7; i++) {
      const k = App.addDays(ws, i);
      const list = workouts.filter((w) => w.date === k);
      const icon = [list.some((w) => w.type === "weight") && "🏋", list.some((w) => w.type === "run") && "🏃"].filter(Boolean).join("") || "·";
      days.append(h("div", { class: "hl-day" + (k === today ? " today" : "") + (list.length ? " has" : ""), title: App.fmtDate(k) },
        "월화수목금토일"[i], h("b", { text: icon })));
    }
    body.append(days);

    const meter = (label, n, goal) => h("div", { class: "meter-row" },
      h("span", { text: label }),
      h("div", { class: "meter", role: "progressbar", "aria-valuenow": n, "aria-valuemax": goal }, h("div", { style: `width:${Math.min(100, (n / goal) * 100)}%` })),
      h("b", { class: "num", text: `${n}/${goal}회` }));
    body.append(meter("웨이트", week.wDays, GOAL_W), meter("러닝", week.rDays, GOAL_R));
    body.append(h("p", { class: "muted small", text:
      pct >= 100 ? "이번 주 목표를 달성했어요! 💪" : `주간 달성률 ${pct}% · 웨이트 ${Math.max(0, GOAL_W - week.wDays)}회, 러닝 ${Math.max(0, GOAL_R - week.rDays)}회 남음` }));

    // 체중 입력 + 추이
    body.append(h("div", { class: "sub-title", text: "체중" }));
    const kgInput = h("input", { type: "number", step: "0.1", min: "20", max: "300", placeholder: "오늘 체중 (kg)", inputmode: "decimal" });
    body.append(h("form", { class: "inline-form", onsubmit: (e) => {
      e.preventDefault();
      const kg = parseFloat(kgInput.value);
      if (!(kg > 20 && kg < 300)) { App.toast("체중을 kg 단위 숫자로 입력해 주세요"); return; }
      weights = weights.filter((x) => x.date !== today).concat({ date: today, kg: Math.round(kg * 10) / 10 }).sort((a, b) => a.date.localeCompare(b.date));
      save();
      App.toast("체중을 기록했습니다");
    } }, kgInput, h("button", { class: "btn primary", type: "submit", text: "기록" })));
    body.append(weightTrend());
  }

  // 체중 추이 (최근 30개 기록, 선 1개)
  function weightTrend() {
    const box = h("div", { style: "margin-top:10px" });
    const pts = weights.slice(-30);
    if (!pts.length) {
      box.append(h("p", { class: "empty", text: "체중을 기록하면 추이가 표시됩니다." }));
      return box;
    }
    const last = pts[pts.length - 1];
    // 7일 전쯤의 기록과 비교
    const ref = [...weights].reverse().find((x) => App.diffDays(x.date, last.date) >= 7);
    const diff = ref ? last.kg - ref.kg : null;
    box.append(h("p", { class: "small", style: "margin:0 0 4px" },
      h("b", { class: "num", text: `${last.kg.toFixed(1)}kg` }),
      h("span", { class: "muted", text: ` (${last.date.slice(5).replace("-", "/")})` }),
      diff != null ? h("span", { class: "muted", text: ` · ${ref.date.slice(5).replace("-", "/")} 대비 ${diff > 0 ? "+" : ""}${diff.toFixed(1)}kg` }) : null));

    if (pts.length >= 2) {
      // 실제 화면 크기에 맞춰 선 그래프 그리기
      const svgNS = "http://www.w3.org/2000/svg";
      const svg = document.createElementNS(svgNS, "svg");
      svg.setAttribute("class", "spark");
      svg.setAttribute("role", "img");
      svg.setAttribute("aria-label", `체중 추이 최근 ${pts.length}개 기록`);
      const draw = () => {
        const W = svg.clientWidth || 300, H = svg.clientHeight || 60, P = 6;
        const min = Math.min(...pts.map((p) => p.kg)), max = Math.max(...pts.map((p) => p.kg));
        const span = max - min || 1;
        const x = (i) => P + (i / (pts.length - 1)) * (W - P * 2);
        const y = (v) => H - P - ((v - min) / span) * (H - P * 2);
        svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
        svg.innerHTML = "";
        const line = document.createElementNS(svgNS, "polyline");
        line.setAttribute("class", "spark-line");
        line.setAttribute("points", pts.map((p, i) => `${x(i).toFixed(1)},${y(p.kg).toFixed(1)}`).join(" "));
        svg.append(line);
        pts.forEach((p, i) => {
          // 마우스를 올리면 날짜·값 표시 (작은 점 + 넓은 투명 영역)
          const g = document.createElementNS(svgNS, "g");
          const hit = document.createElementNS(svgNS, "circle");
          hit.setAttribute("cx", x(i)); hit.setAttribute("cy", y(p.kg)); hit.setAttribute("r", 9); hit.setAttribute("fill", "transparent");
          const dot = document.createElementNS(svgNS, "circle");
          dot.setAttribute("class", "spark-dot");
          dot.setAttribute("cx", x(i)); dot.setAttribute("cy", y(p.kg)); dot.setAttribute("r", i === pts.length - 1 ? 4 : 2.5);
          const t = document.createElementNS(svgNS, "title");
          t.textContent = `${p.date}: ${p.kg.toFixed(1)}kg`;
          g.append(t, hit, dot);
          svg.append(g);
        });
      };
      const ro = new ResizeObserver(draw);
      ro.observe(svg);
      box.append(svg);
      box.append(h("p", { class: "muted small", style: "margin:2px 0 0", text: `최근 ${pts.length}개 기록 · 최저 ${Math.min(...pts.map((p) => p.kg)).toFixed(1)} / 최고 ${Math.max(...pts.map((p) => p.kg)).toFixed(1)}kg` }));
    }
    return box;
  }

  // 기록 목록 (부위별 필터, 삭제)
  function renderLog(body) {
    const chips = h("div", { class: "chips scroll" });
    ["전체", ...Object.keys(PARTS), "러닝"].forEach((p) => chips.append(h("button", { class: "chip" + (partFilter === p ? " active" : ""), type: "button", text: p,
      onclick: () => { partFilter = p; render(); } })));
    body.append(chips);
    const list = workouts.filter((w) => partFilter === "전체" || (partFilter === "러닝" ? w.type === "run" : w.part === partFilter))
      .sort((a, b) => b.date.localeCompare(a.date) || b.created - a.created).slice(0, 60);
    const ul = h("ul", { class: "hl-log", style: "margin-top:8px" });
    if (!list.length) ul.append(h("li", { class: "empty", text: "기록이 없습니다. '+ 기록'으로 추가해 보세요." }));
    list.forEach((w) => ul.append(h("li", null,
      h("span", { class: "badge gray", text: w.date.slice(5).replace("-", "/") }),
      h("div", null,
        h("div", { text: w.type === "run" ? `🏃 러닝 ${w.km || 0}km · ${w.minutes || 0}분${w.km && w.minutes ? ` (페이스 ${pace(w)})` : ""}` : `🏋 ${w.part} · ${w.exercise}` }),
        h("div", { class: "muted small", text: w.type === "run" ? w.memo || "" : `${w.kg}kg × ${w.reps}회 × ${w.sets}세트 · 볼륨 ${App.fmtNum(volume(w), 0)}kg${w.memo ? " · " + w.memo : ""}` })),
      h("button", { class: "mini-icon", type: "button", title: "삭제", text: "✕", onclick: () => {
        if (!App.ask("이 기록을 삭제할까요?")) return;
        workouts = workouts.filter((x) => x.id !== w.id);
        save();
      } }))));
    body.append(ul);
  }
  function pace(w) {
    const p = w.minutes / w.km; // 1km당 분
    return `${Math.floor(p)}'${String(Math.round((p % 1) * 60)).padStart(2, "0")}"/km`;
  }

  // 주간·월간 비교 표
  function renderCompare(body) {
    const today = App.today();
    const ws = App.weekStart(today);
    const lastWs = App.addDays(ws, -7);
    const ms = monthStart(today);
    const lastMs = App.addMonths(ms, -1);
    const cols = [
      ["이번 주", stats(ws, App.addDays(ws, 6))],
      ["지난 주", stats(lastWs, App.addDays(lastWs, 6))],
      ["이번 달", stats(ms, monthEnd(today))],
      ["지난 달", stats(lastMs, monthEnd(lastMs))],
    ];
    const rows = [
      ["웨이트 (일)", (s) => s.wDays],
      ["러닝 (회)", (s) => s.rDays],
      ["러닝 거리", (s) => s.km.toFixed(1) + "km"],
      ["총 볼륨", (s) => App.fmtNum(s.vol, 0) + "kg"],
      ["평균 체중", (s) => (s.avgBw ? s.avgBw.toFixed(1) + "kg" : "—")],
    ];
    body.append(h("div", { class: "scroll-x" }, h("table", { class: "cmp-table" },
      h("thead", null, h("tr", null, h("th", { text: "" }), ...cols.map(([t]) => h("th", { text: t })))),
      h("tbody", null, ...rows.map(([label, f]) => h("tr", null, h("td", { text: label }), ...cols.map(([, s]) => h("td", { class: "num", text: String(f(s)) }))))))));
    body.append(h("p", { class: "muted small", text: "총 볼륨 = 중량 × 횟수 × 세트의 합. 주는 월요일부터 일요일까지입니다." }));
  }

  // ── 운동 기록 추가 창 ──
  function openAdd() {
    let type = "weight";
    const date = h("input", { type: "date", value: App.today(), required: true });
    const part = h("select", null, ...Object.keys(PARTS).map((p) => h("option", { value: p, text: p })));
    const listId = "exList";
    const exercise = h("input", { type: "text", list: listId, maxlength: 30, placeholder: "종목 (선택 또는 입력)" });
    const datalist = h("datalist", { id: listId });
    const kg = h("input", { type: "number", step: "0.5", min: "0", placeholder: "kg", inputmode: "decimal" });
    const reps = h("input", { type: "number", min: "1", placeholder: "회", inputmode: "numeric" });
    const sets = h("input", { type: "number", min: "1", placeholder: "세트", inputmode: "numeric" });
    const minutes = h("input", { type: "number", min: "1", placeholder: "분", inputmode: "numeric" });
    const km = h("input", { type: "number", step: "0.01", min: "0", placeholder: "km", inputmode: "decimal" });
    const memo = h("input", { type: "text", maxlength: 60, placeholder: "메모 (선택)" });
    const hint = h("p", { class: "muted small" });
    const msg = h("p", { class: "status err" });

    // 부위를 바꾸면 추천 종목 목록 교체
    const fillList = () => {
      datalist.innerHTML = "";
      PARTS[part.value].forEach((x) => datalist.append(h("option", { value: x })));
    };
    // 종목을 고르면 지난 기록을 보여주고 값 채워 넣기 (이전 기록 조회)
    const showPrev = () => {
      const prev = workouts.filter((w) => w.type === "weight" && w.exercise === exercise.value.trim()).sort((a, b) => b.date.localeCompare(a.date))[0];
      hint.textContent = prev ? `지난 기록 ${prev.date.slice(5).replace("-", "/")}: ${prev.kg}kg × ${prev.reps}회 × ${prev.sets}세트` : "";
      if (prev && !kg.value) { kg.value = prev.kg; reps.value = prev.reps; sets.value = prev.sets; }
    };
    part.addEventListener("change", fillList);
    exercise.addEventListener("change", showPrev);
    fillList();

    const weightBox = h("div", { class: "form-grid" },
      h("label", { class: "field" }, h("span", { text: "운동 부위" }), part),
      h("label", { class: "field" }, h("span", { text: "종목" }), exercise, datalist),
      h("div", { class: "field full" }, h("span", { text: "중량 · 횟수 · 세트" }), h("div", { class: "todo-more", style: "grid-template-columns:repeat(3,minmax(0,1fr));margin:0" }, kg, reps, sets)),
      h("div", { class: "full" }, hint));
    const runBox = h("div", { class: "form-grid hidden" },
      h("label", { class: "field" }, h("span", { text: "시간 (분)" }), minutes),
      h("label", { class: "field" }, h("span", { text: "거리 (km)" }), km));
    const seg = h("div", { class: "seg" });
    [["weight", "🏋 웨이트"], ["run", "🏃 러닝"]].forEach(([v, t]) => seg.append(h("button", { type: "button", class: v === type ? "active" : "", text: t, onclick: () => {
      type = v;
      Array.from(seg.children).forEach((b, i) => b.classList.toggle("active", (i === 0) === (v === "weight")));
      weightBox.classList.toggle("hidden", v !== "weight");
      runBox.classList.toggle("hidden", v !== "run");
    } })));

    App.openModal("운동 기록 추가", h("form", { onsubmit: (e) => {
      e.preventDefault();
      const rec = { id: App.uid(), date: date.value, type, memo: memo.value.trim(), created: Date.now() };
      if (type === "weight") {
        if (!exercise.value.trim() || !(+reps.value > 0) || !(+sets.value > 0)) { msg.textContent = "종목, 횟수, 세트를 입력해 주세요."; return; }
        Object.assign(rec, { part: part.value, exercise: exercise.value.trim(), kg: +kg.value || 0, reps: +reps.value, sets: +sets.value });
      } else {
        if (!(+minutes.value > 0) && !(+km.value > 0)) { msg.textContent = "시간이나 거리를 입력해 주세요."; return; }
        Object.assign(rec, { minutes: +minutes.value || 0, km: +km.value || 0 });
      }
      workouts.push(rec);
      App.closeModal();
      save();
      App.toast("운동을 기록했습니다");
    } },
      h("div", { style: "display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:12px" }, seg, h("label", { class: "field", style: "flex:1;min-width:140px" }, date)),
      weightBox, runBox,
      h("label", { class: "field", style: "margin-top:10px" }, h("span", { text: "메모" }), memo),
      msg,
      h("div", { class: "form-actions" }, h("button", { class: "btn primary", type: "submit", text: "저장" }))));
  }

  App.register("health", {
    init() {
      render();
      $("#healthAddBtn").addEventListener("click", openAdd);
      App.on("daychange", render);
    },
  });
})();
