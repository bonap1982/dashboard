// ─────────────────────────────────────────────────────────────
// realestate.js — 투자 현황 페이지의 [부동산] 탭
//   아파트를 '투자'와 '거주'로 나눠 시세·대출·보증금·순자산을 봄
//   시세는 자동이 아니라 KB시세·네이버 부동산을 보고 직접 고치는 방식 (기준일 표시)
//   개인 정보(단지명·금액)는 공개 코드에 넣지 않고 저장소("invest.realestate")에만 저장 (동기화됨)
// ─────────────────────────────────────────────────────────────
window.RealEstate = (() => {
  const { h, fmtNum, keyOf, today } = App;
  const PURPOSES = ["투자", "거주"];

  // ── 기본값 (개인 정보 없는 틀만) ──
  const DEFAULT = {
    items: [],               // { name, purpose, area, buy_price, buy_date, costs, price, price_date, loan, loan_rate, deposit, rent, link }
    stale_days: 90,          // 시세 기준일이 이만큼 지나면 '시세 업데이트' 경고
    ltv_warn_pct: 70,        // 대출 ÷ 시세 가 이 이상이면 경고
    jeonse_warn_pct: 80,     // (투자) 보증금 ÷ 시세 가 이 이상이면 경고 (역전세·깡통전세 위험)
  };

  // ── 저장소 ──
  const row = () => (Store.get("invest.realestate", []) || []).find((x) => x.id === "re");
  function read() { const d = (row() && row().data) || {}; return { ...DEFAULT, ...d, items: (d.items || []).filter((x) => x && x.name) }; }
  function save(d) { Store.set("invest.realestate", [{ id: "re", data: d }]); }
  // 월별 기록은 상태 저장소("invest.state")에: { id: "rm:2026-12", price, equity }
  const stateList = () => Store.get("invest.state", []) || [];
  const setSt = (id, obj) => Store.set("invest.state", [...stateList().filter((x) => x.id !== id), { id, ...obj }]);
  const delSt = (id) => Store.set("invest.state", stateList().filter((x) => x.id !== id));
  const months = () => stateList().filter((x) => /^rm:\d{4}-\d{2}$/.test(x.id)).map((x) => ({ ...x, month: x.id.slice(3), value: x.equity })).sort((a, b) => (a.month < b.month ? -1 : 1));

  // ── 숫자 표시 ──
  const won = (v) => (v == null ? "—" : fmtNum(Math.round(v), 0) + "원");
  const eok = (v) => { // 12억 3,400만원 처럼 짧게
    if (v == null) return "—";
    const s = v < 0 ? "-" : "", a = Math.abs(Math.round(v)), e = Math.floor(a / 1e8), m = Math.round((a % 1e8) / 1e4);
    return s + (e ? `${fmtNum(e, 0)}억` : "") + (m ? `${e ? " " : ""}${fmtNum(m, 0)}만` : e ? "" : "0") + "원";
  };
  const pct = (v, d = 1) => (v == null || !isFinite(v) ? "—" : (v > 0 ? "+" : "") + fmtNum(v, d) + "%");
  const updown = (v) => (v > 0 ? "up" : v < 0 ? "down" : "");
  const chip = (lv, text) => h("span", { class: "iv-chip lv-" + lv, text });
  const card = (label, value, sub, cls) => h("div", { class: "iv-card" }, h("small", { class: "muted", text: label }), h("b", { class: cls || "", text: value }), h("small", { text: sub || "" }));
  const n0 = (v) => (Number(v) > 0 ? Number(v) : 0);
  // 단지 표시: '지역 단지명 · 평형' (칸이 비어 있으면 예전 단지명 그대로)
  const place = (x) => [x.region, x.complex].filter(Boolean).join(" ").trim() || x.name;
  const label = place; // 알림·확인 창에 쓰는 이름
  const subOf = (x) => [x.unit, x.tenant ? "월세 거주(세입자)" : ""].filter(Boolean).join(" · ");
  const areaTxt = (x) => (x.area ? `${fmtNum(x.area, x.area % 1 ? 2 : 0)}㎡` : "—");
  const pyTxt = (x) => (Number(x.pyeong) > 0 ? `${fmtNum(Number(x.pyeong), 0)}평` : "—");

  // ─────────────────────────────────────────────────────────────
  // 1. 계산
  //   순자산 = 시세 − 대출 − 보증금(세입자에게 돌려줄 돈)
  //   평가손익 = 시세 − (매입가 + 부대비용) · 실투자금 = 매입가 + 부대비용 − 대출 − 보증금
  // ─────────────────────────────────────────────────────────────
  function evaluate() {
    const d = read(), day = keyOf(today());
    const items = d.items.map((x) => {
      // 임대 계약 만료일이 지나면 '만료 후 조건'으로 계산 (예: 전세 → 반전세 전환)
      const inv = x.purpose === "투자", hasNext = inv && x.lease_end && (x.next_deposit != null || x.next_rent != null);
      const switched = hasNext && day >= x.lease_end;
      const leftDays = hasNext && !switched ? Math.round((new Date(x.lease_end) - new Date(day)) / 864e5) : null;
      const tenant = x.purpose === "거주" && !!x.tenant; // 월세로 거주(세입자): 시세·매입가 없음, 내 보증금이 자산
      const price = tenant ? 0 : n0(x.price), buy = tenant ? 0 : n0(x.buy_price) + n0(x.costs), loan = n0(x.loan);
      const dep = inv ? n0(switched && x.next_deposit != null ? x.next_deposit : x.deposit) : 0;
      const rent = inv ? n0(switched && x.next_rent != null ? x.next_rent : x.rent) : 0;
      const myDep = tenant ? n0(x.my_deposit) : 0, myRent = tenant ? n0(x.my_rent) : 0; // 내가 맡긴 보증금·내가 내는 월세
      const equity = tenant ? myDep - loan : price - loan - dep, pl = price && buy ? price - buy : null, cash = buy - loan - dep;
      const tLeft = tenant && x.lease_end ? Math.round((new Date(x.lease_end) - new Date(day)) / 864e5) : null;
      const interest = loan * n0(x.loan_rate) / 100 / 12; // 월 이자
      const ageDays = x.price_date ? Math.floor((new Date(day) - new Date(x.price_date)) / 864e5) : null;
      return { ...x, tenant, myDep, myRent, tLeft, hasNext, switched, leftDays, price, buy, loan, dep, rent, equity, pl, plPct: pl != null ? (pl / buy) * 100 : null, cash,
        roe: pl != null && cash > 0 ? (pl / cash) * 100 : null, // 내 돈 대비 수익률
        ltv: price ? (loan / price) * 100 : null, jeonse: price && dep ? (dep / price) * 100 : null,
        interest, netMonthly: rent - interest, yieldPct: cash > 0 && rent ? ((rent - interest) * 12 / cash) * 100 : null, ageDays };
    });
    const sum = (list, k) => list.reduce((a, x) => a + (x[k] || 0), 0);
    const group = (p) => { const l = items.filter((x) => x.purpose === p); return { list: l, price: sum(l, "price"), equity: sum(l, "equity"), buy: sum(l, "buy"), loan: sum(l, "loan"), dep: sum(l, "dep"), pl: sum(l, "pl"), myDep: sum(l, "myDep"), myRent: sum(l, "myRent") }; };
    const inv = group("투자"), live = group("거주");
    const total = { price: inv.price + live.price, equity: inv.equity + live.equity, buy: inv.buy + live.buy, loan: inv.loan + live.loan, dep: inv.dep + live.dep, pl: inv.pl + live.pl, myDep: live.myDep };
    // 오늘 할 일 (판정)
    const alerts = [];
    items.forEach((x) => {
      if (x.tenant) {
        if (x.tLeft != null && x.tLeft >= 0 && x.tLeft <= 90)
          alerts.push({ lv: "warn", tag: `거주 계약 만료 D-${x.tLeft}`, title: label(x), action: `${x.lease_end} 만료 · 재계약 또는 이사, 보증금 ${eok(x.myDep)} 돌려받기 확인` });
        return;
      }
      if (!x.price || x.ageDays == null || x.ageDays > d.stale_days)
        alerts.push({ lv: "warn", tag: "시세 업데이트", title: label(x), action: x.price_date ? `시세 기준일 ${x.price_date} (${x.ageDays}일 지남) · KB시세·네이버 부동산 확인 후 고치기` : "시세·기준일 입력 필요" });
      if (x.ltv != null && x.ltv >= d.ltv_warn_pct)
        alerts.push({ lv: "warn", tag: `LTV ${fmtNum(x.ltv, 0)}%`, title: label(x), action: `대출이 시세의 ${d.ltv_warn_pct}% 이상 · 금리·상환 계획 점검` });
      if (x.purpose === "투자" && x.jeonse != null && x.jeonse >= d.jeonse_warn_pct)
        alerts.push({ lv: "warn", tag: `전세가율 ${fmtNum(x.jeonse, 0)}%`, title: label(x), action: `보증금이 시세의 ${d.jeonse_warn_pct}% 이상 · 시세 하락 시 보증금 반환 위험` });
      if (x.leftDays != null && x.leftDays <= 90) {
        const dd = n0(x.next_deposit) - n0(x.deposit);
        alerts.push({ lv: "warn", tag: `계약 만료 D-${x.leftDays}`, title: label(x),
          action: `${x.lease_end} 만료 → 보증금 ${eok(n0(x.next_deposit ?? x.deposit))}${x.next_rent ? ` · 월세 ${won(x.next_rent)}` : ""}${dd > 0 ? ` (보증금 ${eok(dd)} 더 받음)` : dd < 0 ? ` (보증금 ${eok(-dd)} 돌려줌)` : ""} · 계약서·확정일자·전입 확인` });
      }
      if (x.purpose === "투자" && x.rent && x.netMonthly < 0)
        alerts.push({ lv: "warn", tag: "월세 < 이자", title: label(x), action: `월세 ${won(x.rent)} < 월 이자 ${won(x.interest)} · 매달 ${won(-x.netMonthly)} 부족` });
    });
    const nV = alerts.filter((a) => a.lv === "violate").length;
    return { d, items, inv, live, total, alerts, nV, nW: alerts.length - nV };
  }

  // ─────────────────────────────────────────────────────────────
  // 2. 화면 그리기
  // ─────────────────────────────────────────────────────────────
  function render(el) {
    const R = evaluate();
    el.replaceChildren();
    if (!R.items.length) {
      el.append(h("div", { class: "iv-box iv-empty" },
        h("h3", { text: "부동산을 입력해 주세요" }),
        h("p", { text: "아파트를 '투자'와 '거주'로 나눠 시세·대출·보증금·순자산을 봅니다. 시세는 KB시세나 네이버 부동산을 보고 직접 넣습니다." }),
        h("p", { class: "muted", text: "단지명과 금액은 공개 코드에 들어가지 않고, 이 브라우저와 내 동기화 서버에만 저장됩니다." }),
        h("button", { class: "btn", type: "button", text: "⚙ 부동산 설정 열기", onclick: openSettings })));
      return;
    }
    const T = R.total;
    el.append(h("div", { class: "iv-cards" },
      card("부동산 순자산", eok(T.equity), `시세 ${eok(T.price)} − 대출 ${eok(T.loan)}${T.dep ? ` − 보증금 ${eok(T.dep)}` : ""}${T.myDep ? ` + 내 보증금 ${eok(T.myDep)}` : ""}`),
      card("평가손익", `${T.pl >= 0 ? "+" : ""}${eok(T.pl)}`, `${pct(T.buy ? (T.pl / T.buy) * 100 : null)} · 매입가(부대비용 포함) ${eok(T.buy)}`, updown(T.pl)),
      card("투자", eok(R.inv.equity), `${R.inv.list.length}채 · 시세 ${eok(R.inv.price)}`),
      card("거주", eok(R.live.equity), `${R.live.list.length}채${R.live.price ? ` · 시세 ${eok(R.live.price)}` : ""}${R.live.myRent ? ` · 월세 ${won(R.live.myRent)} 지출` : ""}`)));
    const todo = Pension.todoBox("realestate", "오늘 할 일 · 부동산", R.nV, R.nW);
    todo.append(todoList(R.alerts));
    el.append(todo);
    if (R.inv.list.length) el.append(table("투자", R.inv, true));
    if (R.live.list.length) el.append(table("거주", R.live, false));
    el.append(monthBox());
    el.append(h("p", { class: "muted small", text: "시세는 직접 넣은 값입니다(기준일이 오래되면 알림). 세금·중개수수료 등 팔 때 드는 비용은 빼지 않았습니다." }));
  }
  function todoList(alerts) {
    if (!alerts.length) return h("p", { class: "muted", text: "✓ 확인할 것이 없습니다." });
    return h("ul", null, alerts.map((t) => h("li", null,
      h("div", { class: "iv-todo-row" }, h("span", { class: "iv-todo-tags" }, chip(t.lv, t.tag)), h("b", { text: t.title }), h("span", { class: "iv-todo-act", text: t.action })))));
  }
  // 단지 | 전용면적 | 평형 세 칸 (단지 칸 아래 작은 글씨는 동·호)
  const nameCell = (x) => [h("td", null, h("b", { text: label(x) }), subOf(x) ? [h("br"), h("small", { class: "muted", text: subOf(x) })] : null),
    h("td", { class: "num", text: areaTxt(x) }), h("td", { class: "num", text: pyTxt(x) })];
  // 투자 / 거주 표
  function table(title, g, isInv) {
    const heads = isInv ? ["단지", "전용면적", "평형", "시세", "매입가", "평가손익", "대출", "보증금", "순자산", "월세 − 이자", "시세 확인"]
      : ["단지", "전용면적", "평형", "시세", "매입가", "평가손익", "대출", "순자산", g.list.some((x) => x.tenant) ? "LTV · 월세" : "LTV", "시세 확인"];
    const body = g.list.map((x) => {
      if (x.tenant) return h("tr", null, // 월세로 거주(세입자) 줄
        ...nameCell(x),
        h("td", { class: "num muted", text: "—" }), h("td", { class: "num muted", text: "—" }), h("td", { class: "num muted", text: "—" }),
        h("td", { class: "num", text: x.loan ? eok(x.loan) : "—" }),
        h("td", { class: "num" }, h("b", { text: eok(x.equity) }), h("br"), h("small", { class: "muted", text: `내 보증금 ${eok(x.myDep)}` })),
        h("td", { class: "num" }, h("span", { text: x.myRent ? `월 ${won(x.myRent)}` : "—" }), h("br"), h("small", { class: "muted", text: x.lease_end ? `${x.lease_end.slice(2).replace(/-/g, ".")} 만료` : "주거비" })),
        h("td", null, h("a", { class: "tool-btn", href: linkOf(x), target: "_blank", rel: "noopener", title: `${label(x)} 시세 확인`, text: "🔗" })));
      const cells = [
        ...nameCell(x),
        h("td", { class: "num", text: eok(x.price) }), // 시세 (기준일은 표에 표시하지 않음, 오래되면 알림)
        h("td", { class: "num" }, h("span", { text: eok(x.buy) }), h("br"), h("small", { class: "muted", text: x.buy_date ? x.buy_date.slice(0, 7).replace("-", ".") + " 매입" : "" })),
        h("td", { class: "num" }, h("b", { class: updown(x.pl), text: pct(x.plPct) }), h("br"), h("small", { class: updown(x.pl), text: x.pl == null ? "" : `${x.pl >= 0 ? "+" : ""}${eok(x.pl)}` })),
        h("td", { class: "num" }, h("span", { text: x.loan ? eok(x.loan) : "—" }), h("br"), h("small", { class: "muted", text: x.loan && x.loan_rate ? `${fmtNum(x.loan_rate, 2)}% · 월 ${won(x.interest)}` : "" })),
      ];
      if (isInv) cells.push(h("td", { class: "num" }, h("span", { text: x.dep ? eok(x.dep) : "—" }), h("br"),
        x.leftDays != null ? h("small", { class: "lv-text-warn", text: `${x.lease_end.slice(2).replace(/-/g, ".")} → ${eok(n0(x.next_deposit ?? x.deposit))}${x.next_rent ? ` · 월 ${fmtNum(x.next_rent / 1e4, 0)}만` : ""}` })
          : h("small", { class: "muted", text: x.jeonse ? `전세가율 ${fmtNum(x.jeonse, 0)}%` : "" })));
      cells.push(h("td", { class: "num" }, h("b", { text: eok(x.equity) }), h("br"), h("small", { class: "muted", text: isInv && x.roe != null ? `내 돈 대비 ${pct(x.roe)}` : "" })));
      if (isInv) cells.push(h("td", { class: "num" }, x.rent ? [h("span", { class: updown(x.netMonthly), text: `${x.netMonthly >= 0 ? "+" : ""}${won(x.netMonthly)}` }), h("br"), h("small", { class: "muted", text: x.yieldPct != null ? `연 ${fmtNum(x.yieldPct, 1)}%` : "" })] : h("span", { class: "muted", text: "—" })));
      else cells.push(h("td", { class: "num", text: x.ltv != null && x.loan ? fmtNum(x.ltv, 0) + "%" : "—" }));
      cells.push(h("td", null, h("a", { class: "tool-btn", href: linkOf(x), target: "_blank", rel: "noopener", title: `${label(x)} 시세 확인`, text: "🔗" })));
      return h("tr", null, ...cells);
    });
    const foot = isInv
      ? [h("td", null, h("b", { text: "합계" })), h("td"), h("td"), h("td", { class: "num", text: eok(g.price) }), h("td", { class: "num", text: eok(g.buy) }), h("td", { class: "num" }, h("b", { class: updown(g.pl), text: `${g.pl >= 0 ? "+" : ""}${eok(g.pl)}` })), h("td", { class: "num", text: eok(g.loan) }), h("td", { class: "num", text: eok(g.dep) }), h("td", { class: "num" }, h("b", { text: eok(g.equity) })), h("td"), h("td")]
      : [h("td", null, h("b", { text: "합계" })), h("td"), h("td"), h("td", { class: "num", text: eok(g.price) }), h("td", { class: "num", text: eok(g.buy) }), h("td", { class: "num" }, h("b", { class: updown(g.pl), text: `${g.pl >= 0 ? "+" : ""}${eok(g.pl)}` })), h("td", { class: "num", text: eok(g.loan) }), h("td", { class: "num" }, h("b", { text: eok(g.equity) })), h("td"), h("td")];
    return h("div", { class: "iv-box" },
      h("div", { class: "iv-box-head" }, h("h3", { text: `${title} (${g.list.length}채)` }), h("button", { class: "tool-btn", type: "button", text: "✎ 시세 고치기", onclick: openSettings })),
      h("div", { class: "iv-scroll" }, h("table", { class: "iv-table re-table" },
        h("thead", null, h("tr", null, heads.map((t, i) => h("th", { class: i && i < heads.length - 1 ? "num" : "", text: t })))),
        h("tbody", null, body), g.list.length > 1 ? h("tfoot", null, h("tr", null, foot)) : null)));
  }
  // 시세 확인 링크: 직접 넣은 주소가 있으면 그것, 없으면 네이버 검색
  function linkOf(x) {
    const u = String(x.link || "").trim();
    if (/^https:\/\//.test(u)) return u;
    return "https://search.naver.com/search.naver?query=" + encodeURIComponent(`${place(x)} 아파트 시세`);
  }
  // 월별 순자산 기록 (설정을 저장할 때 그달 값이 자동으로 남음)
  function monthBox() {
    const rows = months();
    const box = h("div", { class: "iv-box" }, h("div", { class: "iv-box-head" }, h("h3", { text: "월별 기록 · 부동산 순자산" }), h("small", { class: "muted", text: "시세를 고쳐 저장하면 그달 값이 자동으로 남습니다" })));
    if (!rows.length) { box.append(h("p", { class: "muted", text: "아직 기록이 없습니다." })); return box; }
    if (rows.length >= 2) box.append(Pension.monthChart(rows));
    box.append(h("div", { class: "iv-scroll" }, h("table", { class: "iv-table" },
      h("thead", null, h("tr", null, ["월", "시세 합계", "순자산", "전월 대비", ""].map((t, i) => h("th", { class: i && i < 4 ? "num" : "", text: t })))),
      h("tbody", null, rows.slice().reverse().map((x) => {
        const prev = rows[rows.indexOf(x) - 1], dd = prev ? x.equity - prev.equity : null;
        return h("tr", null, h("td", { text: x.month }), h("td", { class: "num", text: eok(x.price) }), h("td", { class: "num" }, h("b", { text: eok(x.equity) })),
          h("td", { class: "num" }, h("span", { class: updown(dd), text: dd == null ? "—" : `${dd > 0 ? "+" : ""}${eok(dd)}` })),
          h("td", null, h("button", { class: "icon-btn small", type: "button", title: "삭제", text: "✕", onclick: () => { if (App.ask(`${x.month} 기록을 지울까요?`)) { delSt(x.id); App.emit("realestate-updated"); } } })));
      })))));
    return box;
  }

  // ─────────────────────────────────────────────────────────────
  // 3. 설정 창: 아파트마다 칸을 채워 넣음
  // ─────────────────────────────────────────────────────────────
  const num = (v) => { const t = String(v ?? "").replace(/,/g, "").trim(); return t === "" || !isFinite(Number(t)) ? null : Number(t); };
  const comma = (v) => (v == null || v === "" ? "" : isFinite(Number(v)) ? fmtNum(Number(v), String(v).includes(".") ? 2 : 0) : String(v));
  function openSettings() {
    const D = JSON.parse(JSON.stringify(read()));
    const body = h("div", { class: "iv-rules" });
    const msg = h("p", { class: "small" });
    const field = (label, value, set, o = {}) => {
      const inp = h("input", { type: o.type || "text", value: o.num ? comma(value) : value ?? "", placeholder: o.ph || "", "aria-label": label, ...(o.num ? { inputmode: "decimal" } : {}) });
      inp.oninput = () => set(inp.value);
      if (o.num) inp.onblur = () => { inp.value = comma(num(inp.value)); };
      return h("label", { class: "iv-f" + (o.wide ? " wide" : "") }, h("small", { text: label }), inp);
    };
    const select = (label, value, set) => {
      const s = h("select", { "aria-label": label }, PURPOSES.map((v) => h("option", { value: v, text: v, selected: v === value })));
      s.onchange = () => { set(s.value); draw(); };
      return h("label", { class: "iv-f" }, h("small", { text: label }), s);
    };
    // 거주 형태: 자가 / 월세로 거주(세입자)
    const tenure = (x) => {
      const s = h("select", { "aria-label": "거주 형태" }, [["", "자가 (내 소유)"], ["1", "월세로 거주 (세입자)"]].map(([v, t]) => h("option", { value: v, text: t, selected: (x.tenant ? "1" : "") === v })));
      s.onchange = () => { x.tenant = s.value === "1"; draw(); };
      return h("label", { class: "iv-f" }, h("small", { text: "거주 형태" }), s);
    };
    function draw() {
      body.replaceChildren();
      body.append(h("p", { class: "small muted", text: "금액은 원 단위로 넣습니다(예: 850,000,000). 시세는 KB시세 일반가나 네이버 부동산 실거래가를 보고 넣고, 시세 기준일도 함께 고쳐 주세요." }));
      D.items.forEach((x, i) => {
        const inv = x.purpose === "투자", ten = x.purpose === "거주" && !!x.tenant;
        body.append(h("section", { class: "iv-fsec" },
          h("h4", { text: `${i + 1}. ${x.complex || x.name ? label(x) : "새 아파트"}` }),
          h("div", { class: "iv-frow" },
            field("지역 (예: 포항 북구)", x.region, (v) => (x.region = v)),
            field("단지명", x.complex ?? (x.region ? "" : x.name), (v) => (x.complex = v)),
            field("평형 (평, 공급면적 기준)", x.pyeong, (v) => (x.pyeong = v), { num: true }),
            field("동·호 (선택)", x.unit, (v) => (x.unit = v)),
            select("구분", x.purpose, (v) => (x.purpose = v)),
            x.purpose === "거주" ? tenure(x) : null,
            field("전용면적 (㎡)", x.area, (v) => (x.area = v), { num: true }),
            ten ? field("내가 맡긴 보증금 (원)", x.my_deposit, (v) => (x.my_deposit = v), { num: true }) : null,
            ten ? field("내가 내는 월세 (원)", x.my_rent, (v) => (x.my_rent = v), { num: true }) : null,
            ten ? field("거주 계약 만료일 (선택)", x.lease_end, (v) => (x.lease_end = v), { type: "date" }) : null,
            ten ? null : field("현재 시세 (원)", x.price, (v) => (x.price = v), { num: true }),
            ten ? null : field("시세 기준일", x.price_date, (v) => (x.price_date = v), { type: "date" }),
            ten ? null : field("매입가 (원)", x.buy_price, (v) => (x.buy_price = v), { num: true }),
            ten ? null : field("매입일", x.buy_date, (v) => (x.buy_date = v), { type: "date" }),
            ten ? null : field("부대비용 (취득세·중개·인테리어, 선택)", x.costs, (v) => (x.costs = v), { num: true }),
            field(ten ? "보증금 대출 잔액 (원, 선택)" : "대출 잔액 (원)", x.loan, (v) => (x.loan = v), { num: true }),
            field("대출 금리 (%, 선택)", x.loan_rate, (v) => (x.loan_rate = v), { num: true }),
            inv ? field("세입자 보증금 (원)", x.deposit, (v) => (x.deposit = v), { num: true }) : null,
            inv ? field("월세 (원, 선택)", x.rent, (v) => (x.rent = v), { num: true }) : null,
            inv ? field("임대 계약 만료일 (선택)", x.lease_end, (v) => (x.lease_end = v), { type: "date" }) : null,
            inv ? field("만료 후 보증금 (원, 선택)", x.next_deposit, (v) => (x.next_deposit = v), { num: true }) : null,
            inv ? field("만료 후 월세 (원, 선택)", x.next_rent, (v) => (x.next_rent = v), { num: true }) : null,
            field("시세 확인 링크 (선택, https://…)", x.link, (v) => (x.link = v), { wide: true, ph: "비우면 네이버 검색" })),
          h("button", { class: "tool-btn", type: "button", text: "✕ 이 아파트 삭제", onclick: () => { if (App.ask(`${x.complex || x.name ? label(x) : "이 아파트"}를 목록에서 지울까요?`)) { D.items.splice(i, 1); draw(); } } })));
      });
      body.append(h("button", { class: "tool-btn", type: "button", text: "+ 아파트 추가", onclick: () => { D.items.push({ name: "", purpose: "거주", price_date: keyOf(today()) }); draw(); } }));
      body.append(h("section", { class: "iv-fsec" }, h("h4", { text: "알림 기준" }),
        h("div", { class: "iv-frow" },
          field("시세 업데이트 알림 (기준일 후 며칠)", D.stale_days, (v) => (D.stale_days = v), { num: true }),
          field("LTV 경고 (%)", D.ltv_warn_pct, (v) => (D.ltv_warn_pct = v), { num: true }),
          field("전세가율 경고 (%, 투자)", D.jeonse_warn_pct, (v) => (D.jeonse_warn_pct = v), { num: true }))));
      body.append(msg, h("div", { class: "iv-row iv-sticky" },
        h("button", { class: "btn primary", type: "button", text: "저장", onclick: commit }),
        h("button", { class: "btn", type: "button", text: "취소", onclick: App.closeModal })));
    }
    function commit() {
      const items = D.items.map((x) => ({
        // name은 내부 구분용(링크로 고칠 때 찾는 이름): 있으면 그대로, 새 아파트면 지역+단지명+동호로 만듦
        name: String(x.name || [x.region, x.complex, x.unit].filter(Boolean).join(" ")).trim(),
        region: String(x.region || "").trim(), complex: String(x.complex ?? "").trim(), pyeong: num(x.pyeong), unit: String(x.unit || "").trim(),
        purpose: PURPOSES.includes(x.purpose) ? x.purpose : "거주",
        area: num(x.area), price: num(x.price), price_date: x.price_date || "", buy_price: num(x.buy_price), buy_date: x.buy_date || "", costs: num(x.costs),
        loan: num(x.loan), loan_rate: num(x.loan_rate), deposit: x.purpose === "투자" ? num(x.deposit) : null, rent: x.purpose === "투자" ? num(x.rent) : null,
        tenant: x.purpose === "거주" && !!x.tenant, my_deposit: x.purpose === "거주" && x.tenant ? num(x.my_deposit) : null, my_rent: x.purpose === "거주" && x.tenant ? num(x.my_rent) : null,
        lease_end: x.purpose === "투자" || x.tenant ? x.lease_end || "" : "", next_deposit: x.purpose === "투자" ? num(x.next_deposit) : null, next_rent: x.purpose === "투자" ? num(x.next_rent) : null,
        link: String(x.link || "").trim() }));
      const bad = items.find((x) => !x.name || !(x.tenant ? x.my_deposit > 0 || x.my_rent > 0 : x.price > 0));
      if (bad) { msg.className = "small lv-text-violate"; msg.textContent = `${bad.name || "이름 없는 아파트"}: 단지명과 ${bad.tenant ? "보증금 또는 월세" : "현재 시세"}를 넣어 주세요.`; return; }
      save({ ...D, items, stale_days: num(D.stale_days) || 90, ltv_warn_pct: num(D.ltv_warn_pct) || 70, jeonse_warn_pct: num(D.jeonse_warn_pct) || 80 });
      // 이번 달 값을 월별 기록으로 남김 (같은 달이면 최신 값으로 바뀜)
      const T = evaluate().total;
      if (items.length) setSt("rm:" + keyOf(today()).slice(0, 7), { price: T.price, equity: T.equity });
      App.closeModal(); App.toast("부동산 설정 저장됨");
      App.emit("realestate-updated");
    }
    draw();
    App.openModal("⚙ 부동산 설정", body, { wide: true, noFocus: true });
  }

  // ─────────────────────────────────────────────────────────────
  // 4. 링크로 넣기: invest.html#re=<base64url JSON {items:[...]}>
  //   같은 단지명이면 그 아파트를 고치고, 없으면 추가. 데이터는 '#' 뒤에만 있어 서버로 가지 않음
  // ─────────────────────────────────────────────────────────────
  function decode(code) {
    const b64 = code.replace(/-/g, "+").replace(/_/g, "/");
    const bytes = Uint8Array.from(atob(b64 + "===".slice((b64.length + 3) % 4)), (c) => c.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  }
  function importFromHash() {
    const m = location.hash.match(/^#re=([A-Za-z0-9_-]+)/);
    if (!m) return false;
    history.replaceState(null, "", location.pathname + location.search); // 주소창에서 데이터 지우기
    try {
      const src = decode(m[1]);
      const add = (Array.isArray(src.items) ? src.items : []).filter((x) => x && x.name && PURPOSES.includes(x.purpose));
      if (!add.length) throw new Error("넣을 아파트가 없습니다");
      const cur = read();
      // 일부 칸만 고치는 링크(merge)인데 이 기기에 그 아파트가 없으면 넣지 않음 (빈 아파트가 생겨 0원으로 덮이는 것 방지)
      const missing = add.filter((x) => x.merge && !cur.items.some((y) => y.name === x.name));
      if (missing.length) throw new Error(`이 기기에 아직 '${missing.map((x) => x.name).join(", ")}'이(가) 없습니다. 동기화가 끝난 뒤(잠시 후) 다시 열어 주세요`);
      const noPrice = add.filter((x) => !x.merge && !(x.tenant ? Number(x.my_deposit) > 0 || Number(x.my_rent) > 0 : Number(x.price) > 0));
      if (noPrice.length) throw new Error(`시세가 없는 아파트는 넣을 수 없습니다: ${noPrice.map((x) => x.name).join(", ")}`);
      const lines = add.map((x) => `· [${x.purpose}] ${label(x)}${cur.items.some((y) => y.name === x.name) ? " (고침)" : " (추가)"}`);
      if (!window.confirm("부동산 탭에 아래 내용을 넣을까요?\n\n" + lines.join("\n"))) return false;
      const merged = add.map((x) => { const old = cur.items.find((y) => y.name === x.name); const { merge, ...v } = x; return merge && old ? { ...old, ...v } : v; });
      const items = cur.items.filter((y) => !add.some((x) => x.name === y.name)).concat(merged);
      save({ ...cur, items });
      Store.set("invest.zone", "realestate");
      setTimeout(() => App.toast("부동산 내용을 넣었습니다"), 300);
      return true;
    } catch (e) {
      setTimeout(() => window.alert("부동산 링크를 읽지 못했습니다. 링크 전체를 주소창에 붙여넣어 다시 열어 주세요.\n(" + e.message + ")"), 300);
      return false;
    }
  }
  window.addEventListener("DOMContentLoaded", importFromHash); // 화면을 그리기 전에 먼저 처리
  window.addEventListener("hashchange", () => { if (/^#re=/.test(location.hash) && importFromHash()) setTimeout(() => location.reload(), 600); }); // 부동산 탭으로 다시 열기

  return { evaluate, render, openSettings, read };
})();
