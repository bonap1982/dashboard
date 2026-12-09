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

  // ─────────────────────────────────────────────────────────────
  // 세금·비용 계산 (지금 시세로 판다고 가정한 참고용 추정, 실제 신고는 세무사 확인)
  // ─────────────────────────────────────────────────────────────
  // 양도소득세 누진세율: [과세표준 상한, 세율, 누진공제]
  const BRACKETS = [[14e6, 0.06, 0], [50e6, 0.15, 1.26e6], [88e6, 0.24, 5.76e6], [150e6, 0.35, 15.44e6],
    [300e6, 0.38, 19.94e6], [500e6, 0.40, 25.94e6], [1e9, 0.42, 35.94e6], [Infinity, 0.45, 65.94e6]];
  const BASIC_DED = 2500000; // 양도소득 기본공제 (1인 1년)
  const TAX_MODES = [["일반", "일반 과세"], ["1주택", "1세대 1주택 (비과세 요건 충족)"], ["중과20", "다주택 중과 +20%p"], ["중과30", "다주택 중과 +30%p"]];
  // 취득세 자동 계산 (주택 1채 일반 세율 + 지방교육세 + 85㎡ 초과 농어촌특별세)
  function acqTaxAuto(p, area) {
    const r = p <= 6e8 ? 0.01 : p <= 9e8 ? (p / 1e8 * 2 / 3 - 3) / 100 : 0.03;
    const acq = p * r, edu = acq * 0.1, farm = area > 85 ? p * 0.002 : 0;
    return { total: acq + edu + farm, rate: r };
  }
  // 중개보수 자동 계산 (매매 상한요율, 부가세 10% 포함)
  function feeAuto(p) {
    if (!p) return 0;
    const r = p < 5e7 ? 0.006 : p < 2e8 ? 0.005 : p < 9e8 ? 0.004 : p < 12e8 ? 0.005 : p < 15e8 ? 0.006 : 0.007;
    let f = p * r;
    if (p < 5e7) f = Math.min(f, 25e4); else if (p < 2e8) f = Math.min(f, 80e4);
    return f * 1.1;
  }
  const pc = (r, d = 2) => `${fmtNum(r * 100, d).replace(/\.?0+$/, "")}%`;
  // 취득세 요율 문구
  function acqRateTxt(p, area) {
    const r = acqTaxAuto(p, area).rate;
    const band = p <= 6e8 ? "6억 이하 1%" : p <= 9e8 ? `6억 초과~9억 이하 (가액×2/3억 − 3)% = ${pc(r)}` : "9억 초과 3%";
    return `${band} + 지방교육세 (취득세의 10%)${area > 85 ? " + 농어촌특별세 0.2% (85㎡ 초과)" : ""}`;
  }
  // 중개보수 요율 문구
  function feeRateTxt(p) {
    const t = p < 5e7 ? "5천만원 미만 0.6% (한도 25만원)" : p < 2e8 ? "5천만~2억 미만 0.5% (한도 80만원)" : p < 9e8 ? "2억~9억 미만 0.4%"
      : p < 12e8 ? "9억~12억 미만 0.5%" : p < 15e8 ? "12억~15억 미만 0.6%" : "15억 이상 0.7%";
    return `${t} + 부가세 10% (상한요율)`;
  }
  // 재산세 추정 (공시가격 ≈ 시세 69%, 공정시장가액비율 60%, 재산세 + 도시지역분 + 지방교육세)
  function propTaxAuto(price) {
    const base = price * 0.69 * 0.6;
    const t = base <= 6e7 ? base * 0.001 : base <= 1.5e8 ? base * 0.0015 - 3e4 : base <= 3e8 ? base * 0.0025 - 18e4 : base * 0.004 - 63e4;
    return t + base * 0.0014 + t * 0.2;
  }
  const fullYears = (a, b) => { const A = new Date(a), B = new Date(b); let y = B.getFullYear() - A.getFullYear(); if (B.getMonth() < A.getMonth() || (B.getMonth() === A.getMonth() && B.getDate() < A.getDate())) y--; return Math.max(0, y); };
  // 6월 1일에 갖고 있던 해 수 (재산세를 낸 횟수)
  function june1Count(buy, sell) {
    if (!buy) return 0;
    let n = 0;
    for (let y = +buy.slice(0, 4); y <= +sell.slice(0, 4); y++) { const j = `${y}-06-01`; if (buy <= j && sell > j) n++; }
    return n;
  }
  // 매도했을 때의 세후 순이익
  function saleCalc(x, day) {
    const sale = n0(x.price), buyP = n0(x.buy_price), sellDay = x.sell_date || day;
    const acqTax = x.acq_tax != null ? n0(x.acq_tax) : acqTaxAuto(buyP, n0(x.area)).total;
    const buyFee = x.buy_fee != null ? n0(x.buy_fee) : feeAuto(buyP);
    const other = n0(x.costs), sellFee = feeAuto(sale);
    const gain = sale - buyP - acqTax - buyFee - other - sellFee; // 양도차익 (필요경비 뺀 값)
    const yrs = x.buy_date ? fullYears(x.buy_date, sellDay) : 0, mode = x.tax_mode || "일반", owners = Math.max(1, Math.round(n0(x.owners)) || 1);
    // 과세 대상 차익과 장기보유특별공제
    let taxable = Math.max(0, gain), ltRate = 0, note = "";
    if (mode === "1주택" && yrs >= 2) {
      if (sale <= 12e8) { taxable = 0; note = "1세대 1주택 비과세 (12억 이하)"; }
      else { taxable = taxable * (sale - 12e8) / sale; ltRate = yrs >= 3 ? Math.min(0.4, 0.04 * yrs) : 0; note = "12억 초과분만 과세 (거주기간 공제는 미반영)"; }
    } else {
      if (mode === "1주택") note = "보유 2년 미만이라 비과세 아님";
      ltRate = mode.startsWith("중과") ? 0 : yrs >= 3 ? Math.min(0.3, 0.02 * yrs) : 0;
    }
    const ltDed = taxable * ltRate, income = taxable - ltDed;
    // 1인당 과세표준 → 세율
    const base1 = Math.max(0, income / owners - (income > 0 ? BASIC_DED : 0));
    const sur = mode === "중과20" ? 0.2 : mode === "중과30" ? 0.3 : 0;
    let tax1, rateTxt;
    if (yrs < 1) { tax1 = base1 * 0.7; rateTxt = "보유 1년 미만 주택: 단일세율 70% (누진공제 없음)"; }
    else if (yrs < 2) { tax1 = base1 * 0.6; rateTxt = "보유 1년 이상~2년 미만 주택: 단일세율 60% (누진공제 없음)"; }
    else { const b = BRACKETS.find(([lim]) => base1 <= lim); tax1 = base1 * (b[1] + sur) - b[2]; const i = BRACKETS.indexOf(b), lo = i ? BRACKETS[i - 1][0] : 0;
      rateTxt = `과세표준 ${eok(lo)} 초과${b[0] === Infinity ? "" : `~${eok(b[0])} 이하`}: 세율 ${Math.round(b[1] * 100)}%${sur ? ` + 중과 ${Math.round(sur * 100)}%p` : ""}, 누진공제 ${eok(b[2])}`; }
    const cgt = Math.max(0, tax1) * owners, local = cgt * 0.1;
    const yearsPaid = june1Count(x.buy_date, sellDay), holdAnnual = x.hold_tax != null ? n0(x.hold_tax) : propTaxAuto(sale), holdTax = holdAnnual * yearsPaid;
    const pb = sale * 0.69 * 0.6;
    const holdTxt = x.hold_tax != null ? `직접 입력 연 ${won(holdAnnual)} × ${yearsPaid}회 (6월 1일 보유 기준)`
      : `추정: 공시가격(시세×69%) × 공정시장가액비율 60% = 과세표준 ${eok(pb)} → ${pb <= 6e7 ? "0.1%" : pb <= 1.5e8 ? "0.15% − 3만원" : pb <= 3e8 ? "0.25% − 18만원" : "0.4% − 63만원 (3억 초과)"} + 도시지역분 0.14% + 지방교육세 (재산세의 20%) = 연 ${won(holdAnnual)} × ${yearsPaid}회 (6월 1일 보유 기준)`;
    const net = sale - buyP - acqTax - buyFee - other - sellFee - cgt - local - holdTax;
    return { sale, buyP, sellDay, acqTax, acqAuto: x.acq_tax == null, buyFee, feeAutoB: x.buy_fee == null, other, sellFee, gain, yrs, mode, owners,
      taxable, ltRate, ltDed, income, base1, rateTxt, cgt, local, yearsPaid, holdAnnual, holdAuto: x.hold_tax == null, holdTax, net, note,
      costAll: acqTax + buyFee + other + sellFee + cgt + local + holdTax, holdTxt,
      acqTxt: x.acq_tax != null ? "직접 입력" : acqRateTxt(buyP, n0(x.area)), buyFeeTxt: x.buy_fee != null ? "직접 입력" : feeRateTxt(buyP), sellFeeTxt: feeRateTxt(sale) };
  }
  // 단지 표시: '지역 단지명 · 평형' (칸이 비어 있으면 예전 단지명 그대로)
  const place = (x) => [x.region, x.complex].filter(Boolean).join(" ").trim() || x.name;
  const label = place; // 알림·확인 창에 쓰는 이름
  const tenureTxt = (x) => (x.tenant ? (n0(x.my_rent) ? "월세" : "전세") : "자가");
  const subOf = (x) => [x.unit, x.tenant ? `${tenureTxt(x)} 거주(세입자)` : ""].filter(Boolean).join(" · ");
  const areaTxt = (x) => (x.area ? `${fmtNum(x.area, x.area % 1 ? 2 : 0)}㎡` : "—");
  const pyTxt = (x) => (Number(x.pyeong) > 0 ? `${fmtNum(Number(x.pyeong), 0)}평` : "—");

  // ─────────────────────────────────────────────────────────────
  // 1. 계산
  //   순자산 = 시세 − 대출 − 보증금(세입자에게 돌려줄 돈)
  //   평가손익 = 시세 − (매입가 + 부대비용) · 실투자금 = 매입가 + 부대비용 − 대출 − 보증금
  // ─────────────────────────────────────────────────────────────
  function evaluate() {
    const d = read(), day = keyOf(today());
    const hist = d.items.filter((x) => x.history); // 지난 거주 이력 (합계·알림 제외)
    const items = d.items.filter((x) => !x.history).map((x) => {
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
      const sale = inv && price ? saleCalc(x, day) : null; // 매도 가정 세후 계산
      return { ...x, sale, tenant, myDep, myRent, tLeft, hasNext, switched, leftDays, price, buy, loan, dep, rent, equity, pl, plPct: pl != null ? (pl / buy) * 100 : null, cash,
        roe: pl != null && cash > 0 ? (pl / cash) * 100 : null, // 내 돈 대비 수익률
        ltv: price ? (loan / price) * 100 : null, jeonse: price && dep ? (dep / price) * 100 : null,
        interest, netMonthly: rent - interest, yieldPct: cash > 0 && rent ? ((rent - interest) * 12 / cash) * 100 : null, ageDays };
    });
    const sum = (list, k) => list.reduce((a, x) => a + (x[k] || 0), 0);
    const group = (p) => { const l = items.filter((x) => x.purpose === p); return { list: l, price: sum(l, "price"), equity: sum(l, "equity"), buy: sum(l, "buy"), loan: sum(l, "loan"), dep: sum(l, "dep"), pl: sum(l, "pl"), myDep: sum(l, "myDep"), myRent: sum(l, "myRent"), net: l.reduce((a, x) => a + (x.sale ? x.sale.net : 0), 0), tax: l.reduce((a, x) => a + (x.sale ? x.sale.costAll : 0), 0) }; };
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
    return { d, items, hist, inv, live, total, alerts, nV, nW: alerts.length - nV };
  }

  // ─────────────────────────────────────────────────────────────
  // 2. 화면 그리기
  // ─────────────────────────────────────────────────────────────
  function render(el) {
    const R = evaluate();
    el.replaceChildren();
    if (!R.items.length && !R.hist.length) {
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
      card("투자 · 순이익(세후)", `${R.inv.net >= 0 ? "+" : ""}${eok(R.inv.net)}`, `${R.inv.list.length}채 · 지금 팔면 · 세금·비용 ${eok(R.inv.tax)}`, updown(R.inv.net)),
      card("거주", eok(R.live.equity), `${R.live.list.length}채${R.live.price ? ` · 시세 ${eok(R.live.price)}` : ""}${R.live.myRent ? ` · 월세 ${won(R.live.myRent)} 지출` : ""}`)));
    const todo = Pension.todoBox("realestate", "오늘 할 일 · 부동산", R.nV, R.nW);
    todo.append(todoList(R.alerts));
    el.append(todo);
    if (R.inv.list.length) el.append(table("투자", R.inv, true));
    if (R.live.list.length) el.append(table("거주", R.live, false));
    if (R.hist.length) el.append(histBox(R.hist));
    el.append(monthBox());
    el.append(h("p", { class: "muted small", text: "시세는 직접 넣은 값입니다(기준일이 오래되면 알림). 투자 순이익은 지금 시세로 판다고 가정한 세후 추정입니다(취득세·중개보수·양도세·지방소득세·재산세 반영, 세법 변경·감면은 미반영). 실제 신고 전에는 세무사와 확인하세요." }));
  }
  function todoList(alerts) {
    if (!alerts.length) return h("p", { class: "muted", text: "✓ 확인할 것이 없습니다." });
    return h("ul", null, alerts.map((t) => h("li", null,
      h("div", { class: "iv-todo-row" }, h("span", { class: "iv-todo-tags" }, chip(t.lv, t.tag)), h("b", { text: t.title }), h("span", { class: "iv-todo-act", text: t.action })))));
  }
  // 단지 | 전용면적 | 평형 세 칸 (단지 칸 아래 작은 글씨는 동·호)
  const nameCell = (x) => { const top = x.complex || x.name, sub = [x.complex ? x.region : "", x.unit].filter(Boolean).join(" · "); // 거주 형태는 보증금·월세 칸에
    return [h("td", { class: "re-name", title: [place(x), subOf(x)].filter(Boolean).join(" · ") }, h("b", { text: top }), sub ? [h("br"), h("small", { class: "muted", text: sub })] : null),
    h("td", { class: "num", text: areaTxt(x) }), h("td", { class: "num", text: pyTxt(x) })]; };
  // 투자 / 거주 표: 두 표의 칸 순서·너비를 똑같이 맞춤
  const COLS = [18, 8, 5, 11, 9, 6, 11, 9, 17, 6]; // 칸 너비(%): 단지·면적·평형·시세·매입가·대출·보증금·월세·순이익·확인 (합 100)
  const sm = (text, cls = "muted") => h("small", { class: cls, text });
  const cell = (main, sub, cls = "") => h("td", { class: "num " + cls }, main == null ? h("span", { class: "muted", text: "—" }) : typeof main === "string" ? h("span", { text: main }) : main, sub ? [h("br"), typeof sub === "string" ? sm(sub) : sub] : null);
  function table(title, g, isInv) {
    const heads = ["단지", "전용면적", "평형", "시세", "매입가", "대출", "보증금", "월세", isInv ? "순이익(세후)" : "순자산", "시세 확인"];
    const body = g.list.map((x) => {
      const loanCell = cell(x.loan ? eok(x.loan) : null, x.loan ? (x.tenant ? (x.loan_rate ? `${fmtNum(x.loan_rate, 2)}%` : "") : `LTV ${fmtNum(x.ltv, 0)}%`) : "");
      const linkCell = h("td", null, h("a", { class: "tool-btn", href: linkOf(x), target: "_blank", rel: "noopener", title: `${label(x)} 시세 확인`, text: "🔗" }));
      if (x.tenant) return h("tr", null, ...nameCell(x), // 월세로 거주(세입자)
        cell(null), cell(null), loanCell,
        cell(eok(x.myDep), "내가 맡긴 보증금"),
        cell(x.myRent ? `월 ${fmtNum(x.myRent / 1e4, 0)}만` : null, x.lease_end ? `${x.lease_end.slice(2).replace(/-/g, ".")} 만료` : "주거비 지출"),
        cell(h("b", { text: eok(x.equity) }), "보증금 − 대출"), linkCell);
      const buyCell = cell(eok(n0(x.buy_price)), x.buy_date ? x.buy_date.slice(0, 7).replace("-", ".") + " 매입" : "");
      if (!isInv) return h("tr", null, ...nameCell(x), // 거주 (자가)
        cell(eok(x.price)), buyCell, loanCell, cell(null), cell(null),
        cell(h("b", { text: eok(x.equity) }), x.pl != null ? sm(`평가손익 ${x.pl >= 0 ? "+" : ""}${eok(x.pl)}`, updown(x.pl)) : ""), linkCell);
      const S = x.sale;
      return h("tr", null, ...nameCell(x), // 투자
        cell(eok(x.price)), buyCell, loanCell,
        cell(x.dep ? eok(x.dep) : null, x.leftDays != null ? sm(`${x.lease_end.slice(2).replace(/-/g, ".")} → ${eok(n0(x.next_deposit ?? x.deposit))}`, "lv-text-warn") : x.jeonse ? `전세가율 ${fmtNum(x.jeonse, 0)}%` : ""),
        cell(x.rent ? `월 ${fmtNum(x.rent / 1e4, 0)}만` : x.leftDays != null && x.next_rent ? sm(`→ 월 ${fmtNum(x.next_rent / 1e4, 0)}만`, "lv-text-warn") : null,
          x.rent && x.interest ? `이자 빼면 ${won(x.netMonthly)}` : ""),
        h("td", { class: "num" }, S ? [h("b", { class: updown(S.net), text: `${S.net >= 0 ? "+" : ""}${eok(S.net)}` }), h("br"),
          h("button", { class: "link-btn small", type: "button", title: "세금·비용 계산 단계 보기", text: `세금·비용 ${eok(S.costAll)} ▸`, onclick: () => showCalc(x) })] : h("span", { class: "muted", text: "—" })),
        linkCell);
    });
    const sumCell = (v, b) => h("td", { class: "num" }, b ? h("b", { class: isInv ? updown(v) : "", text: `${isInv && v > 0 ? "+" : ""}${eok(v)}` }) : h("span", { text: v ? eok(v) : "—" }));
    const foot = [h("td", null, h("b", { text: "합계" })), h("td"), h("td"), sumCell(g.price), sumCell(g.list.reduce((a, x) => a + n0(x.buy_price), 0)), sumCell(g.loan),
      sumCell(isInv ? g.dep : g.myDep), h("td"), sumCell(isInv ? g.net : g.equity, true), h("td")];
    return h("div", { class: "iv-box" },
      h("div", { class: "iv-box-head" }, h("h3", { text: `${title} (${g.list.length}채)` }), h("button", { class: "tool-btn", type: "button", text: "✎ 시세 고치기", onclick: openSettings })),
      h("div", { class: "iv-scroll" }, h("table", { class: "iv-table re-table" },
        h("colgroup", null, COLS.map((w) => h("col", { style: `width:${w}%` }))),
        h("thead", null, h("tr", null, heads.map((t, i) => h("th", { class: i && i < heads.length - 1 ? "num" : "", text: t })))),
        h("tbody", null, body), g.list.length > 1 ? h("tfoot", null, h("tr", null, foot)) : null)));
  }
  // 거주 이력 (지난 거주지, 최근 순) — 처음엔 접혀 있고 제목 줄을 누르면 펼침
  let histOpen = false;
  function histBox(list) {
    const dt = (v) => (v ? v.replace(/-/g, ".") : "?");
    const rows = list.slice().sort((a, b) => ((a.lease_end || "") < (b.lease_end || "") ? 1 : -1)).map((x) => h("tr", null, ...nameCell(x),
      cell(tenureTxt(x)), cell(x.tenant ? eok(n0(x.my_deposit)) : n0(x.buy_price) ? eok(n0(x.buy_price)) : null, x.tenant ? "보증금" : "매입가"),
      cell(n0(x.my_rent) ? `월 ${fmtNum(x.my_rent / 1e4, 0)}만` : null),
      h("td", { class: "num" }, h("span", { text: `${dt(x.lease_start)} ~ ${dt(x.lease_end)}` }), x.lease_start && x.lease_end ? [h("br"), sm(`${Math.round((new Date(x.lease_end) - new Date(x.lease_start)) / 864e5 / 30.44)}개월`)] : null)));
    const box = h("div", { class: "iv-box" });
    const head = h("button", { class: "iv-box-head re-fold", type: "button", "aria-expanded": String(histOpen),
      onclick: () => { histOpen = !histOpen; box.replaceWith(histBox(list)); } },
      h("h3", { text: `거주 이력 (${list.length}곳)` }), h("small", { class: "muted", text: histOpen ? "접기 ▴" : `${list.length}곳 보기 ▾` }));
    box.append(head);
    if (!histOpen) return box;
    box.append(h("p", { class: "small muted", text: "지난 거주지 기록 · 순자산·합계에는 들어가지 않음" }));
    box.append(h("div", { class: "iv-scroll" }, h("table", { class: "iv-table re-table" },
        h("colgroup", null, [22, 7, 6, 9, 17, 9, 30].map((w) => h("col", { style: `width:${w}%` }))),
        h("thead", null, h("tr", null, ["단지", "전용면적", "평형", "형태", "보증금·매입가", "월세", "거주 기간"].map((t, i) => h("th", { class: i ? "num" : "", text: t })))),
        h("tbody", null, rows))));
    return box;
  }
  // 세후 순이익 계산 단계 (계산 보기 창)
  function timing(x) {
    const today0 = keyOf(today()), plusY = (d, n) => `${+d.slice(0, 4) + n}${d.slice(4)}`;
    const sc = [{ k: "지금 팔면", d: today0 }];
    if (x.buy_date) [1, 2, 3].forEach((n) => { const d = plusY(x.buy_date, n); if (d > today0) sc.push({ k: `보유 ${n}년`, d, why: n === 1 ? "세율 70% → 60%" : n === 2 ? "단기 세율 끝 → 누진세율" : "장기보유특별공제 시작(6%)" }); });
    if (x.buy_date && (x.tax_mode || "일반") !== "1주택") { const d = plusY(x.buy_date, 2) > today0 ? plusY(x.buy_date, 2) : today0; sc.push({ k: "1세대 1주택이면", d, mode: "1주택", why: "보유 2년 이상 비과세 (12억 이하)" }); }
    const rows = sc.map((c) => ({ ...c, S: saleCalc({ ...x, sell_date: c.d, ...(c.mode ? { tax_mode: c.mode } : {}) }, c.d) }));
    const best = rows.reduce((a, r) => (r.S.net > a.S.net ? r : a), rows[0]), base = rows[0].S.net;
    return { rows, best, base };
  }
  function showCalc(x) {
    const S = x.sale, row = (k, v, note, strong) => h("tr", null, h("td", null, strong ? h("b", { text: k }) : k), h("td", { class: "num" }, strong ? h("b", { text: v }) : v), h("td", { class: "muted small", text: note || "" }));
    const minus = (v) => (v ? "−" + won(v) : "0원"), auto = (b) => (b ? "자동 계산" : "직접 입력");
    const box = h("div", null,
      h("p", { class: "small muted", text: `${S.sellDay}에 시세 ${eok(S.sale)}로 판다고 가정 · 보유 ${S.yrs}년 · ${TAX_MODES.find((m) => m[0] === S.mode)[1]} · 명의 ${S.owners}명` }),
      h("div", { class: "iv-scroll" }, h("table", { class: "iv-table re-calc" }, h("colgroup", null, [26, 18, 56].map((w) => h("col", { style: `width:${w}%` }))), h("tbody", null,
        row("① 매도가 (현재 시세)", won(S.sale)),
        row("매입가", minus(S.buyP)),
        row("취득세 (지방교육세 등 포함)", minus(S.acqTax), S.acqTxt),
        row("매수 중개보수", minus(S.buyFee), S.buyFeeTxt),
        row("기타 필요경비", minus(S.other), "인테리어·확장 등 직접 입력"),
        row("매도 중개보수", minus(S.sellFee), S.sellFeeTxt),
        row("② 양도차익", won(S.gain), "", true),
        row("과세 대상 차익", won(S.taxable), S.note),
        row("장기보유특별공제", minus(S.ltDed), S.mode === "1주택" && S.ltRate ? `1세대 1주택: 보유 연 4% (최대 40%) → ${Math.round(S.ltRate * 100)}% (보유 ${S.yrs}년)` : S.ltRate ? `보유 3년 이상 연 2% (최대 30%) → ${Math.round(S.ltRate * 100)}% (보유 ${S.yrs}년)` : S.mode.startsWith("중과") ? "다주택 중과는 공제 없음" : `보유 3년 이상부터 연 2% (지금 ${S.yrs}년 → 0%)`),
        row("양도소득금액", won(S.income)),
        row("기본공제", minus(S.income > 0 ? BASIC_DED * S.owners : 0), `양도소득 기본공제 1인 연 250만원 × ${S.owners}명`),
        row("과세표준 (1인당)", won(S.base1), S.owners > 1 ? "공동명의는 지분(균등 가정)별로 따로 계산" : ""),
        row("③ 양도소득세", minus(S.cgt), S.rateTxt, true),
        row("지방소득세", minus(S.local), "양도소득세의 10%"),
        row("재산세 (보유 중 낸 세금)", minus(S.holdTax), S.holdTxt),
        row("④ 세후 순이익", `${S.net >= 0 ? "+" : ""}${won(S.net)}`, "① − 비용·세금 전부", true)))),
      (() => { const T = timing(x); // ⑤ 언제 팔면 얼마 남나
        return h("div", { class: "re-timing" }, h("h4", { text: "언제 팔면 얼마 남나 (시세는 지금과 같다고 가정)" }),
          h("div", { class: "iv-scroll" }, h("table", { class: "iv-table" },
            h("thead", null, h("tr", null, ["시점", "매도일", "세금 (양도세+지방세)", "재산세", "세후 순이익", "지금 대비"].map((t, i) => h("th", { class: i > 1 ? "num" : "", text: t })))),
            h("tbody", null, T.rows.map((r) => h("tr", { class: r === T.best ? "re-best" : "" },
              h("td", null, h("b", { text: r.k }), r.why ? [h("br"), h("small", { class: "muted", text: r.why })] : null),
              h("td", { text: r.d.replace(/-/g, ".") }),
              h("td", { class: "num", text: won(r.S.cgt + r.S.local) }),
              h("td", { class: "num", text: won(r.S.holdTax) }),
              h("td", { class: "num" }, h("b", { class: updown(r.S.net), text: `${r.S.net >= 0 ? "+" : ""}${eok(r.S.net)}` }), r === T.best ? h("small", { class: "re-best-tag", text: " 가장 많음" }) : null),
              h("td", { class: "num" }, r === T.rows[0] ? h("span", { class: "muted", text: "—" }) : h("span", { class: updown(r.S.net - T.base), text: `${r.S.net - T.base >= 0 ? "+" : ""}${eok(r.S.net - T.base)}` }))))))),
          h("p", { class: "small muted", text: "1세대 1주택 비과세는 세대 전체가 이 집 1채만 가진 경우입니다. 취득 당시 조정대상지역이면 2년 거주 요건도 필요하니 세무사와 확인하세요." })); })(),
      h("p", { class: "small muted", text: "참고용 추정입니다. 단기 보유 세율(1년 미만 70%·2년 미만 60%), 누진세율·누진공제, 장기보유특별공제(일반 연 2%, 최대 30%)를 현재 세법대로 넣었고, 감면·조정대상지역 특례·세법 변경은 반영하지 않았습니다. 세금 구분·명의 수·예상 매도일은 ⚙ 부동산 설정에서 바꿉니다." }));
    App.openModal(`🧾 ${label(x)} · 세후 순이익 계산`, box, { wide: true });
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
    // 세금 구분: 일반 / 1세대 1주택 / 다주택 중과
    const taxMode = (x) => {
      const s = h("select", { "aria-label": "세금 구분" }, TAX_MODES.map(([v, t]) => h("option", { value: v, text: t, selected: (x.tax_mode || "일반") === v })));
      s.onchange = () => { x.tax_mode = s.value; };
      return h("label", { class: "iv-f" }, h("small", { text: "세금 구분" }), s);
    };
    // 상태: 지금 사는 곳 / 지난 거주 이력
    const histSel = (x) => {
      const s = h("select", { "aria-label": "상태" }, [["", "지금 사는 곳"], ["1", "지난 거주 이력"]].map(([v, t]) => h("option", { value: v, text: t, selected: (x.history ? "1" : "") === v })));
      s.onchange = () => { x.history = s.value === "1"; draw(); };
      return h("label", { class: "iv-f" }, h("small", { text: "상태" }), s);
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
            x.purpose === "거주" ? histSel(x) : null,
            x.history ? field("거주 시작일", x.lease_start, (v) => (x.lease_start = v), { type: "date" }) : null,
            field("전용면적 (㎡)", x.area, (v) => (x.area = v), { num: true }),
            ten ? field("내가 맡긴 보증금 (원)", x.my_deposit, (v) => (x.my_deposit = v), { num: true }) : null,
            ten ? field("내가 내는 월세 (원)", x.my_rent, (v) => (x.my_rent = v), { num: true }) : null,
            ten || x.history ? field(x.history ? "거주 종료일" : "거주 계약 만료일 (선택)", x.lease_end, (v) => (x.lease_end = v), { type: "date" }) : null,
            ten ? null : field("현재 시세 (원)", x.price, (v) => (x.price = v), { num: true }),
            ten ? null : field("시세 기준일", x.price_date, (v) => (x.price_date = v), { type: "date" }),
            ten ? null : field("매입가 (원)", x.buy_price, (v) => (x.buy_price = v), { num: true }),
            ten ? null : field("매입일", x.buy_date, (v) => (x.buy_date = v), { type: "date" }),
            ten ? null : field("기타 필요경비 (인테리어·확장 등, 선택)", x.costs, (v) => (x.costs = v), { num: true }),
            inv ? field("취득세 (원, 비우면 자동)", x.acq_tax, (v) => (x.acq_tax = v), { num: true }) : null,
            inv ? field("매수 중개보수 (원, 비우면 자동)", x.buy_fee, (v) => (x.buy_fee = v), { num: true }) : null,
            inv ? field("연 재산세 (원, 비우면 추정)", x.hold_tax, (v) => (x.hold_tax = v), { num: true }) : null,
            inv ? field("예상 매도일 (비우면 오늘)", x.sell_date, (v) => (x.sell_date = v), { type: "date" }) : null,
            inv ? field("명의 수 (공동명의면 2)", x.owners, (v) => (x.owners = v), { num: true }) : null,
            inv ? taxMode(x) : null,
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
        ...(x.purpose === "투자" ? { acq_tax: num(x.acq_tax), buy_fee: num(x.buy_fee), hold_tax: num(x.hold_tax), sell_date: x.sell_date || "", owners: num(x.owners), tax_mode: x.tax_mode || "일반" } : {}),
        loan: num(x.loan), loan_rate: num(x.loan_rate), deposit: x.purpose === "투자" ? num(x.deposit) : null, rent: x.purpose === "투자" ? num(x.rent) : null,
        tenant: x.purpose === "거주" && !!x.tenant, my_deposit: x.purpose === "거주" && x.tenant ? num(x.my_deposit) : null, my_rent: x.purpose === "거주" && x.tenant ? num(x.my_rent) : null,
        history: x.purpose === "거주" && !!x.history, lease_start: x.purpose === "거주" && x.history ? x.lease_start || "" : "",
        lease_end: x.purpose === "투자" || x.tenant || x.history ? x.lease_end || "" : "", next_deposit: x.purpose === "투자" ? num(x.next_deposit) : null, next_rent: x.purpose === "투자" ? num(x.next_rent) : null,
        link: String(x.link || "").trim() }));
      const bad = items.find((x) => !x.name || (!x.history && !(x.tenant ? x.my_deposit > 0 || x.my_rent > 0 : x.price > 0)));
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
      const noPrice = add.filter((x) => !x.merge && !x.history && !(x.tenant ? Number(x.my_deposit) > 0 || Number(x.my_rent) > 0 : Number(x.price) > 0));
      if (noPrice.length) throw new Error(`시세가 없는 아파트는 넣을 수 없습니다: ${noPrice.map((x) => x.name).join(", ")}`);
      const key = (v) => String(v || "").replace(/\s/g, "");
      const sameHome = (x, y) => y.name === x.name || (x.history && !y.history && key(x.complex) && (key(y.complex) === key(x.complex) || key(y.name).includes(key(x.complex))));
      const lines = add.map((x) => { const old = cur.items.find((y) => sameHome(x, y));
        return `· [${x.history ? "거주 이력" : x.purpose}] ${label(x)}${old ? (x.history && !old.history ? " (지금 사는 곳 → 지난 이력으로 바꿈)" : " (고침)") : " (추가)"}`; });
      if (!window.confirm("부동산 탭에 아래 내용을 넣을까요?\n\n" + lines.join("\n"))) return false;
      const merged = add.map((x) => { const old = cur.items.find((y) => y.name === x.name); const { merge, ...v } = x; return merge && old ? { ...old, ...v } : v; });
      const items = cur.items.filter((y) => !add.some((x) => sameHome(x, y))).concat(merged);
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
