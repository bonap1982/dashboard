// ─────────────────────────────────────────────────────────────
// pension.js — 투자 현황 페이지의 [퇴직연금] 탭
//   주식 규칙(손절·익절)과 섞지 않음: 리밸런싱(목표 비중) · 위험자산 한도 · 월별 기록 · 점검 주기만
//   상품·금액은 공개 코드에 넣지 않고, 규칙 저장소("invest.rules")의 pension 항목에만 저장 (동기화됨)
//   평가금액은 자동 시세가 아니라 증권사 앱 값을 보고 직접 고치는 방식 (기준일 표시)
// ─────────────────────────────────────────────────────────────
window.Pension = (() => {
  const { h, $, fmtNum, keyOf, today } = App;
  const L = InvestLogic;

  // ── 기본값 (개인 정보 없는 틀만) ──
  const CLASSES = ["주식형", "채권형", "TDF", "현금성·원리금보장", "기타"];
  const DEFAULT = {
    as_of: "",                 // 평가금액 기준일 (예: 2026-10-31)
    products: [],              // { account, broker, name, asset_class, value, principal, return_pct }
    asset_classes: CLASSES,
    targets: {},               // 자산군 → 목표 비중(%). 비어 있으면 현재 비중을 목표로 봄
    rebalance: { warn_pp: 5, violate_pp: 10 },
    risk_limit_pct: 70,        // DC·IRP 위험자산 한도 (제도·상품에 따라 다름)
    risk_classes: ["주식형", "기타"],
    risk_accounts: ["DC", "IRP"],
    kpi: { goal: null, age: null },
    reviews: [
      { id: "p-quarter", title: "분기 1회 · 리밸런싱 점검", every_days: 92 },
      { id: "p-year", title: "연 1회 · 목표 비중 재검토", every_days: 365 },
    ],
  };
  const ACCOUNTS = ["DC", "IRP", "변액연금", "연금저축", "기타"];

  // ── 저장소 읽기·쓰기: 퇴직연금은 주식 규칙과 따로 저장("invest.pension") ──
  //   (예전에는 주식 규칙 묶음 안에 있었음 → 퇴직연금을 고치다 주식 목록을 덮어쓰는 일이 없게 분리)
  const rulesRow = () => (Store.get("invest.rules", []) || []).find((x) => x.id === "rules");
  const ownRow = () => (Store.get("invest.pension", []) || []).find((x) => x.id === "pension");
  function read() {
    const own = ownRow(), r = rulesRow();
    const p = (own && own.data) || (r && r.data && r.data.pension) || {}; // 새 칸이 없으면 예전 위치에서 읽음
    // 평가금액이 0인(미보유) 상품은 보이지 않게 뺌
    const products = (p.products || []).filter((x) => x && Number(x.value) > 0);
    return { ...DEFAULT, ...p, products, rebalance: { ...DEFAULT.rebalance, ...(p.rebalance || {}) }, kpi: { ...DEFAULT.kpi, ...(p.kpi || {}) } };
  }
  function save(p) {
    Store.set("invest.pension", [{ id: "pension", data: p }]);
  }
  // 월별 기록·점검 완료일은 상태 저장소("invest.state")에: { id: "pm:2026-10", value, return_pct } / { id: "review:p-quarter", date }
  const stateList = () => Store.get("invest.state", []) || [];
  const setSt = (id, obj) => Store.set("invest.state", [...stateList().filter((x) => x.id !== id), { id, ...obj }]);
  const delSt = (id) => Store.set("invest.state", stateList().filter((x) => x.id !== id));
  const months = () => stateList().filter((x) => /^pm:\d{4}-\d{2}$/.test(x.id)).map((x) => ({ ...x, month: x.id.slice(3) })).sort((a, b) => (a.month < b.month ? -1 : 1));

  // ── 숫자 표시 ──
  const won = (v) => (v == null ? "—" : fmtNum(Math.round(v), 0) + "원");
  const pct = (v, d = 2) => (v == null ? "—" : (v > 0 ? "+" : "") + fmtNum(v, d) + "%");
  const updown = (v) => (v > 0 ? "up" : v < 0 ? "down" : "");
  const LV = { ok: "정상", warn: "경고", violate: "위반" };
  const chip = (lv, text) => h("span", { class: "iv-chip lv-" + lv, text: text || LV[lv] });
  const card = (label, value, sub, lv, cls) => h("div", { class: "iv-card" + (lv ? " lv-" + lv : "") }, h("small", { class: "muted", text: label }), h("b", { class: cls || "", text: value }), h("small", { text: sub || "" }));
  // 상품 수익률: 투자원금이 있으면 계산, 없으면 입력값
  const mdOf = (d) => (d ? d.slice(5).replace("-", "/") : ""); // 2026-12-09 → 12/09
  const acctKey = (x) => [x.account, x.broker].filter(Boolean).join(" · ") || "기타"; // 계좌 = 종류 · 증권사
  const retOf = (x) => (x.principal > 0 && x.value > 0 ? (x.value / x.principal - 1) * 100 : x.return_pct ?? null);

  // ─────────────────────────────────────────────────────────────
  // 오늘 할 일 접는 상자: 처음엔 제목·건수만, 누르면 목록. 펼친 상태는 다시 그려도 유지(페이지를 새로 열면 접힘)
  // ─────────────────────────────────────────────────────────────
  const OPEN = {};
  function todoBox(id, title, nV, nW) {
    const n = nV + nW;
    const d = h("details", { class: "iv-box iv-todo iv-fold" });
    d.open = !!OPEN[id];
    d.addEventListener("toggle", () => { OPEN[id] = d.open; });
    d.append(h("summary", null,
      h("h3", { text: title }),
      h("span", { class: "iv-fold-chips" }, n ? [nV ? chip("violate", `위반 ${nV}`) : null, nW ? chip("warn", `경고 ${nW}`) : null] : chip("ok", "없음")),
      h("span", { class: "iv-fold-hint", text: n ? `${n}건 보기` : "보기" })));
    return d;
  }

  // ─────────────────────────────────────────────────────────────
  // 0. 실시간 시세 (ETF만): 기준일 종가와 현재가를 받아 둠 (이 기기에만 5분 캐시)
  //   평가금액 = 기준일 금액 × (현재가 ÷ 기준일 종가) → 기준일 이후 사고판 것은 반영 안 됨(추정)
  // ─────────────────────────────────────────────────────────────
  const PX_KEY = "cache.pension.px";
  let pxLoading = false;
  const pxCache = () => Store.get(PX_KEY, null);
  const dayKST = (t) => new Date((t + 9 * 3600) * 1000).toISOString().slice(0, 10); // 초 → 한국 날짜
  async function loadPx(force) {
    const p = read();
    const dayOf = {}; // 종목코드 → 그 상품의 기준일 (상품 기준일이 없으면 전체 기준일)
    p.products.filter((x) => x.symbol && (x.as_of || p.as_of)).forEach((x) => { dayOf[x.symbol] = x.as_of || p.as_of; });
    const syms = Object.keys(dayOf);
    if (!syms.length || pxLoading) return;
    const sig = "m2:" + syms.map((x) => x + "@" + dayOf[x]).sort().join(","); // m2: 전월말 종가 포함 형식
    const c = pxCache();
    if (!force && c && c.sig === sig && Date.now() - c.at < 5 * 60e3) return;
    pxLoading = true;
    try {
      const data = {};
      for (let i = 0; i < syms.length; i += 20) {
        const url = "https://query1.finance.yahoo.com/v7/finance/spark?symbols=" + syms.slice(i, i + 20).map(encodeURIComponent).join(",") + "&range=1y&interval=1d";
        const { text } = await App.fetchRelay(url);
        ((JSON.parse(text).spark || {}).result || []).forEach((r) => {
          const x = r.response && r.response[0];
          if (!x || !x.timestamp) return;
          const cl = ((x.indicators || {}).quote || [{}])[0].close || [];
          const rows = x.timestamp.map((t, k) => [dayKST(t), cl[k]]).filter((v) => v[1] > 0);
          const before = rows.filter((v) => v[0] <= dayOf[r.symbol]);
          const m1 = dayKST(Date.now() / 1000).slice(0, 7) + "-01"; // 이번 달 1일
          const prevM = rows.filter((v) => v[0] < m1); // 전월말까지
          const pm = prevM.length ? prevM[prevM.length - 1] : null;
          const m = x.meta || {};
          data[r.symbol] = { day: dayOf[r.symbol], pm: pm ? pm[1] : null, pmDay: pm ? pm[0] : null, base: before.length ? before[before.length - 1][1] : null, baseDay: before.length ? before[before.length - 1][0] : null,
            last: m.regularMarketPrice || (rows.length ? rows[rows.length - 1][1] : null), time: m.regularMarketTime ? m.regularMarketTime * 1000 : null };
        });
      }
      Store.set(PX_KEY, { at: Date.now(), sig, data });
      App.emit("pension-updated");
    } catch (e) { console.warn("퇴직연금 시세 실패", e); } finally { pxLoading = false; }
  }

  // ─────────────────────────────────────────────────────────────
  // 1. 판정
  // ─────────────────────────────────────────────────────────────
  function evaluate() {
    const p = read();
    const c = pxCache(), px = (c && c.data) || {};
    const prods = (p.products || []).filter((x) => x && x.name).map((x) => {
      const q = x.symbol && px[x.symbol] && px[x.symbol].day === (x.as_of || p.as_of) ? px[x.symbol] : null;
      // 보유수량이 있으면 앱과 같이 '수량 × 현재가'로 계산
      if (q && x.qty > 0 && q.last > 0) {
        const v = x.qty * q.last;
        return { ...x, day: x.as_of || p.as_of, base_value: x.value, value: v, live: { chg: q.pm > 0 ? (q.last / q.pm - 1) * 100 : null, pm: q.pm, base: q.base, pmDay: q.pmDay, time: q.time, qty: true } };
      }
      if (q && q.base > 0 && q.last > 0) return { ...x, day: x.as_of || p.as_of, base_value: x.value, value: (x.value * q.last) / q.base, live: { chg: q.pm > 0 ? (q.last / q.pm - 1) * 100 : null, pm: q.pm, base: q.base, pmDay: q.pmDay, time: q.time } };
      return { ...x, day: x.as_of || p.as_of, base_value: x.value, live: null };
    });
    const liveCount = prods.filter((x) => x.live).length;
    const pxTime = prods.reduce((a, x) => (x.live && x.live.time > a ? x.live.time : a), 0);
    const cls = L.pensionClasses(prods, p.asset_classes);
    const paid = p.paid || {}; // { "계좌종류 · 증권사": 납입원금 }
    if (Object.keys(paid).length) {
      const byAcct = {};
      prods.forEach((x) => { const k = acctKey(x); byAcct[k] = (byAcct[k] || 0) + (x.principal > 0 ? x.principal : 0); });
      Object.keys(paid).forEach((k) => { if (paid[k] > 0 && k in byAcct) byAcct[k] = paid[k]; });
      cls.principal = Object.values(byAcct).reduce((a, v) => a + v, 0);
      cls.plPct = cls.principal ? (cls.total / cls.principal - 1) * 100 : null;
    }
    const reb = L.rebalance(cls.rows.filter((r) => r.value > 0 || (p.targets && p.targets[r.cls] > 0)), p.targets, cls.total, p.rebalance.warn_pp, p.rebalance.violate_pp);
    const risk = L.riskByAccount(prods, p.risk_classes, p.risk_limit_pct, p.risk_accounts);
    const day = keyOf(today());
    const reviews = (p.reviews || []).map((c) => ({ c, s: L.reviewStatus(c, (stateList().find((x) => x.id === "review:" + c.id) || {}).date, day) }));
    const kpi = p.kpi && p.kpi.goal > 0 ? { ...p.kpi, pct: L.kpiProgress(cls.total, p.kpi.goal) } : null;
    // 오늘 할 일 (퇴직연금 규칙만)
    const alerts = [];
    risk.filter((x) => x.level !== "ok").forEach((x) => alerts.push({ lv: x.level, title: `${x.account} 위험자산`, tag: `${fmtNum(x.pct, 1)}% / 한도 ${x.limit}%`,
      action: x.level === "violate" ? `약 ${won(-x.room)} 안전자산으로 옮기기` : `한도까지 ${won(x.room)} 남음 · 위험자산 추가 매수 주의` }));
    reb.filter((x) => x.level !== "ok").forEach((x) => alerts.push({ lv: x.level, title: x.cls, tag: x.level === "violate" ? "리밸런싱 필요" : "리밸런싱 검토",
      action: `현재 ${fmtNum(x.weight, 1)}% / 목표 ${fmtNum(x.target, 1)}% → 약 ${won(Math.abs(x.amount))} ${x.amount > 0 ? "매수" : "매도"}` }));
    reviews.filter((x) => x.s.overdue).forEach((x) => alerts.push({ lv: "warn", title: "정기 점검", tag: x.s.label, action: x.c.title }));
    // 지난달 월말 기록: 없으면 알림. 값 = ETF는 보유수량(또는 기준금액) × 지난달 마지막 거래일 종가, 펀드는 저장된 기준 값
    const prevMonth = (() => { const d0 = new Date(); d0.setDate(1); d0.setMonth(d0.getMonth() - 1); return keyOf(d0).slice(0, 7); })();
    let meVal = 0, meLive = 0, meDay = "";
    prods.forEach((x) => {
      const L0 = x.live;
      if (L0 && L0.pm > 0 && L0.pmDay && L0.pmDay.slice(0, 7) === prevMonth) {
        meVal += L0.qty ? x.qty * L0.pm : L0.base > 0 ? (x.base_value * L0.pm) / L0.base : x.value;
        meLive++; if (L0.pmDay > meDay) meDay = L0.pmDay;
      } else meVal += x.value > 0 ? x.value : 0;
    });
    const monthEnd = { month: prevMonth, value: Math.round(meVal), ret: cls.principal > 0 ? (meVal / cls.principal - 1) * 100 : null, liveN: meLive, day: meDay,
      missing: prods.length > 0 && !stateList().some((x) => x.id === "pm:" + prevMonth) };
    if (monthEnd.missing) alerts.push({ lv: "warn", title: "월말 기록", tag: `${prevMonth} 기록 없음`, action: `아래 '월별 기록'에서 [${+prevMonth.slice(5)}월말 값으로 기록]을 누르세요 (약 ${won(monthEnd.value)})` });
    // 펀드 값 갱신: 실시간 시세가 없는 상품의 기준일이 지난달 말일보다 이전이면 알림 (현금성 제외)
    const pmEnd = (() => { const d0 = new Date(); d0.setDate(0); return keyOf(d0); })(); // 지난달 말일
    const stale = prods.filter((x) => !x.live && x.value > 0 && x.asset_class !== "현금성·원리금보장" && (x.day || "") < pmEnd);
    if (stale.length) alerts.push({ lv: "warn", title: "펀드 값 갱신", tag: `${+pmEnd.slice(5, 7)}월말 값 없음`,
      action: `${stale.length}개 (${[...new Set(stale.map((x) => acctKey(x)))].join(", ")}) 값을 ${pmEnd.slice(5).replace("-", "/")} 이후 기준으로 고치세요 · ⚙ 퇴직연금 설정`, stale: stale.map((x) => x.name) });
    const rank = { violate: 2, warn: 1, ok: 0 };
    alerts.sort((a, b) => rank[b.lv] - rank[a.lv]);
    return { p, prods, liveCount, pxTime, cls, reb, risk, reviews, kpi, alerts, monthEnd, nV: alerts.filter((a) => a.lv === "violate").length, nW: alerts.filter((a) => a.lv === "warn").length };
  }

  // ─────────────────────────────────────────────────────────────
  // 2. 그림 도우미: 도넛 · 꺾은선
  // ─────────────────────────────────────────────────────────────
  // 색은 순서대로 고정 (같은 항목은 항상 같은 색)
  const PALETTE = ["#1f4e9c", "#2f9e8f", "#d9822b", "#8a5cc2", "#c2477a", "#5b8c2a", "#6b7280", "#b08900"];
  // items: [{ name, value }] → 도넛 + 범례(이름·비중)
  function donut(items) {
    const list = items.filter((x) => x.value > 0);
    const total = list.reduce((a, x) => a + x.value, 0);
    const NS = "http://www.w3.org/2000/svg", R = 60, r0 = 38, C = 80;
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 160 160"); svg.setAttribute("class", "iv-donut"); svg.setAttribute("role", "img");
    let a0 = -Math.PI / 2;
    const pt = (rad, a) => `${C + rad * Math.cos(a)} ${C + rad * Math.sin(a)}`;
    list.forEach((x) => {
      const frac = x.value / total, a1 = a0 + frac * Math.PI * 2, big = frac > 0.5 ? 1 : 0;
      const path = document.createElementNS(NS, "path");
      path.setAttribute("d", frac >= 0.9999
        ? `M ${pt(R, 0)} A ${R} ${R} 0 1 1 ${pt(R, Math.PI)} A ${R} ${R} 0 1 1 ${pt(R, 0)} M ${pt(r0, 0)} A ${r0} ${r0} 0 1 0 ${pt(r0, Math.PI)} A ${r0} ${r0} 0 1 0 ${pt(r0, 0)}`
        : `M ${pt(R, a0)} A ${R} ${R} 0 ${big} 1 ${pt(R, a1)} L ${pt(r0, a1)} A ${r0} ${r0} 0 ${big} 0 ${pt(r0, a0)} Z`);
      path.setAttribute("fill", PALETTE[items.indexOf(x) % PALETTE.length]);
      path.setAttribute("stroke", "var(--card)"); path.setAttribute("stroke-width", "2");
      const tt = document.createElementNS(NS, "title");
      tt.textContent = `${x.name} ${fmtNum((x.value / total) * 100, 1)}% · ${won(x.value)}`;
      path.append(tt); svg.append(path);
      a0 = a1;
    });
    const legend = h("ul", { class: "iv-legend" }, list.map((x) => h("li", null,
      h("span", { class: "sw", style: `background:${PALETTE[items.indexOf(x) % PALETTE.length]}` }), h("span", { text: x.name }),
      h("b", { text: `${fmtNum((x.value / total) * 100, 1)}% · ${won(x.value)}` }))));
    return h("div", { class: "iv-donut-wrap" }, svg, legend);
  }
  // 월별 평가금액 꺾은선 (마우스를 올리면 그 달 값)
  function monthChart(rows) {
    const NS = "http://www.w3.org/2000/svg", W = 1000, H = 220, pl = 70, pr = 14, pt = 12, pb = 26;
    const vals = rows.map((r) => r.value);
    let lo = Math.min(...vals), hi = Math.max(...vals);
    if (lo === hi) { lo *= 0.95; hi *= 1.05; }
    const pad = (hi - lo) * 0.1; lo -= pad; hi += pad;
    const x = (i) => pl + (rows.length === 1 ? (W - pl - pr) / 2 : (i * (W - pl - pr)) / (rows.length - 1));
    const y = (v) => pt + (1 - (v - lo) / (hi - lo)) * (H - pt - pb);
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`); svg.setAttribute("class", "iv-line"); svg.setAttribute("role", "img");
    const el = (tag, attrs, text) => { const e = document.createElementNS(NS, tag); Object.entries(attrs).forEach(([k, v]) => e.setAttribute(k, v)); if (text) e.textContent = text; svg.append(e); return e; };
    [lo + (hi - lo) * 0.1, (lo + hi) / 2, hi - (hi - lo) * 0.1].forEach((v) => {
      el("line", { x1: pl, x2: W - pr, y1: y(v), y2: y(v), class: "grid" });
      el("text", { x: pl - 6, y: y(v) + 4, "text-anchor": "end", class: "ax" }, fmtNum(v / 1e6, 0) + "백만");
    });
    rows.forEach((r, i) => { if (rows.length <= 12 || i % Math.ceil(rows.length / 12) === 0) el("text", { x: x(i), y: H - 6, "text-anchor": "middle", class: "ax" }, r.month.slice(2).replace("-", ".")); });
    el("path", { d: rows.map((r, i) => `${i ? "L" : "M"}${x(i)} ${y(r.value)}`).join(" "), class: "ln" });
    rows.forEach((r, i) => {
      const c = el("circle", { cx: x(i), cy: y(r.value), r: 4, class: "dot" });
      const tt = document.createElementNS(NS, "title");
      tt.textContent = `${r.month} · ${won(r.value)}${r.return_pct != null ? ` · 수익률 ${pct(r.return_pct)}` : ""}`;
      c.append(tt);
      el("circle", { cx: x(i), cy: y(r.value), r: 12, fill: "transparent" }).append(tt.cloneNode(true)); // 누르기 쉬운 큰 영역
    });
    return svg;
  }

  // ─────────────────────────────────────────────────────────────
  // 3. 화면 그리기
  // ─────────────────────────────────────────────────────────────
  function render(el) {
    loadPx(false); // 오래됐으면 새로 받기 (받은 뒤 다시 그림)
    const P = evaluate();
    el.replaceChildren();
    if (!P.prods.length) {
      el.append(h("div", { class: "iv-box iv-empty" },
        h("h2", { text: "퇴직연금 상품을 입력하세요" }),
        h("p", { text: "증권사 앱의 상품별 평가금액·투자원금을 입력하면 자산군 비중, 리밸런싱, 위험자산 한도를 점검합니다. 금액은 공개 코드에 들어가지 않고 이 브라우저와 내 동기화 서버에만 저장됩니다." }),
        h("button", { class: "btn primary", type: "button", text: "⚙ 퇴직연금 설정 열기", onclick: openSettings })));
      return;
    }
    const { p, cls } = P;
    const pl = cls.total - cls.principal;

    // ① 핵심 숫자
    const worstRisk = P.risk.reduce((a, x) => (!a || x.pct > a.pct ? x : a), null);
    el.append(h("div", { class: "iv-cards" },
      card("총 평가금액", won(cls.total), P.liveCount
        ? `실시간 추정 · ETF ${P.liveCount}개 시세 ${App.fmtTime(P.pxTime)}${P.prods.length > P.liveCount ? ` · 펀드 ${P.prods.length - P.liveCount}개는 ${[...new Set(P.prods.filter((x) => !x.live).map((x) => mdOf(x.day)))].join("·")} 값` : ""}`
        : `${P.prods.length}개 상품${p.as_of ? ` · ${p.as_of} 기준` : ""}`),
      card("총 손익", `${pl >= 0 ? "+" : ""}${won(pl)}`, `${pct(cls.plPct)} · 투자원금 ${won(cls.principal)}`, null, updown(pl)),
      card("위험자산 비중", P.risk.length ? P.risk.map((x) => `${x.account} ${fmtNum(x.pct, 1)}%`).join(" · ") : "—", `한도 ${p.risk_limit_pct}% (계좌별)`, worstRisk ? worstRisk.level : null),
      P.kpi ? card(`목표${P.kpi.age ? ` (${P.kpi.age}세)` : ""}`, `${fmtNum(P.kpi.pct, 1)}%`, `${won(cls.total)} / ${won(P.kpi.goal)}`)
        : card("오늘 할 일", P.alerts.length ? `${P.alerts.length}건` : "없음", `위반 ${P.nV} · 경고 ${P.nW}`, P.nV ? "violate" : P.nW ? "warn" : "ok")));

    // ② 오늘 할 일 (퇴직연금)
    const todo = todoBox("pension", "오늘 할 일 · 퇴직연금", P.nV, P.nW);
    if (!P.alerts.length) todo.append(h("p", { class: "muted", text: "✓ 리밸런싱·위험자산 한도·정기 점검 모두 정상입니다." }));
    else todo.append(h("ul", null, P.alerts.map((t) => h("li", null, h("div", { class: "iv-todo-row static" },
      h("span", { class: "iv-todo-tags" }, chip(t.lv, t.tag)), h("b", { text: t.title }), h("span", { class: "iv-todo-act", text: t.action }), h("span"))))));
    el.append(todo);

    // ③ 계좌별 현황: 증권 계좌(계좌 종류 + 증권사)마다 합계. 줄을 누르면 아래 상품 표를 그 계좌로 거름
    const accts = [];
    P.prods.forEach((x) => {
      const k = acctKey(x);
      let g = accts.find((y) => y.key === k);
      if (!g) accts.push((g = { key: k, n: 0, value: 0, principal: 0, risk: 0 }));
      g.n++; g.value += x.value; g.principal += x.principal > 0 ? x.principal : 0;
      if (p.risk_classes.includes(x.asset_class)) g.risk += x.value;
    });
    accts.forEach((g) => { if ((p.paid || {})[g.key] > 0) g.principal = p.paid[g.key]; }); // 납입원금 기준
    accts.sort((a, b) => b.value - a.value);
    let filter = Store.get("pension.acctFilter", "");
    if (filter && !accts.some((g) => g.key === filter)) filter = "";
    const setFilter = (k) => { Store.set("pension.acctFilter", filter === k ? "" : k); render(el); };
    const at = h("tbody", null, accts.map((g) => {
      const pl = g.value - g.principal, r = g.principal > 0 ? (pl / g.principal) * 100 : null;
      return h("tr", { class: "iv-acct" + (filter === g.key ? " on" : ""), tabindex: "0", role: "button", title: "누르면 아래 상품 표에서 이 계좌 상품만 봅니다",
        onclick: () => setFilter(g.key), onkeydown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setFilter(g.key); } } },
        h("td", null, h("b", { text: g.key }), h("br"), h("small", { class: "muted", text: `${g.n}개 상품` })),
        h("td", { class: "num", text: won(g.value) }),
        h("td", { class: "num", text: g.principal ? won(g.principal) : "—" }),
        h("td", { class: "num" }, h("span", { class: updown(pl), text: g.principal ? `${pl >= 0 ? "+" : ""}${won(pl)}` : "—" })),
        h("td", { class: "num" }, h("b", { class: updown(r), text: pct(r) })),
        h("td", { class: "num", text: cls.total ? fmtNum((g.value / cls.total) * 100, 1) + "%" : "—" }),
        h("td", { class: "num", text: g.value ? fmtNum((g.risk / g.value) * 100, 1) + "%" : "—" }));
    }));
    const sum = h("tr", { class: "iv-acct-sum" }, h("td", null, h("b", { text: "합계" })), h("td", { class: "num" }, h("b", { text: won(cls.total) })),
      h("td", { class: "num", text: won(cls.principal) }), h("td", { class: "num" }, h("span", { class: updown(pl), text: `${pl >= 0 ? "+" : ""}${won(pl)}` })),
      h("td", { class: "num" }, h("b", { class: updown(cls.plPct), text: pct(cls.plPct) })), h("td", { class: "num", text: "100%" }), h("td"));
    el.append(h("div", { class: "iv-box" },
      h("div", { class: "iv-box-head" }, h("h3", { text: "계좌별 현황" }), h("small", { class: "muted", text: "줄을 누르면 아래 상품 표가 그 계좌만 보여 줍니다" })),
      h("div", { class: "iv-scroll" }, h("table", { class: "iv-table" },
        h("thead", null, h("tr", null, ["계좌", "평가금액", "투자원금", "손익", "수익률", "비중", "위험자산"].map((t, i) => h("th", { class: i ? "num" : "", text: t })))), at, h("tfoot", null, sum)))));

    // ④ 상품별 표 (계좌 칸 포함, 계좌로 거르기)
    const tb = h("tbody");
    const shown = filter ? P.prods.filter((x) => acctKey(x) === filter) : P.prods;
    const cashLast = (x) => (x.asset_class === "현금성·원리금보장" ? 1 : 0);
    accts.filter((g) => shown.some((x) => acctKey(x) === g.key)).forEach((g) => {
      // 계좌 구분 줄 (계좌 이름 · 상품 수 · 합계)
      tb.append(h("tr", { class: "iv-grp" }, h("td", { colspan: "8" }, h("b", { text: g.key }), h("small", { class: "muted", text: ` · ${g.n}개 상품 · ${won(g.value)}` }))));
      shown.filter((x) => acctKey(x) === g.key).map((x, i) => [x, i]).sort((a, b) => cashLast(a[0]) - cashLast(b[0]) || a[1] - b[1]).forEach(([x]) => {
      const r = retOf(x), w = cls.total && x.value > 0 ? (x.value / cls.total) * 100 : 0;
      tb.append(h("tr", { class: x.value > 0 ? "" : "iv-dim" },
        h("td", null, h("b", { text: x.name })),
        h("td", null, h("span", { text: x.account || "—" }), h("br"), h("small", { class: "muted", text: x.broker || "" })),
        h("td", { text: x.asset_class || "기타" }),
        h("td", { class: "num" }, h("span", { text: x.value > 0 ? won(x.value) : "미보유" }), h("br"),
          x.live ? h("small", { class: x.live.chg != null ? updown(x.live.chg) : "muted",
              text: x.live.chg != null ? `${+x.live.pmDay.slice(5, 7)}월말 대비 ${pct(x.live.chg)}` : "실시간" })
            : h("small", { class: "muted", text: x.symbol ? "시세 받는 중" : `${x.day ? mdOf(x.day) + " " : ""}기준 값` })),
        h("td", { class: "num", text: x.principal > 0 ? won(x.principal) : "—" }),
        h("td", { class: "num" }, h("b", { class: updown(r), text: pct(r) })),
        h("td", { class: "num", text: x.value > 0 ? fmtNum(w, 1) + "%" : "—" }),
        // 그래프: 시세 코드가 있는 ETF만 (주식 탭과 같은 그래프 창)
        h("td", { class: "num" }, x.symbol && App.openChart
          ? h("button", { class: "tool-btn", type: "button", title: `${x.name} 가격 그래프`, text: "📈", onclick: () => App.openChart({ symbol: x.symbol, name: x.name, currency: "KRW", avg_price: null }) })
          : h("span", { class: "muted", title: "펀드는 시세 그래프가 없습니다", text: "—" }))));
      });
    });
    el.append(h("div", { class: "iv-box" },
      h("div", { class: "iv-box-head" }, h("h3", { text: filter ? `상품별 현황 · ${filter}` : "상품별 현황" }),
        filter ? h("button", { class: "tool-btn", type: "button", text: "✕ 전체 보기", onclick: () => setFilter(filter) }) : null,
        h("small", { class: "muted", text: "ETF = 보유수량 × 현재가 · % = 전월말 대비, 펀드 = 기준일 값" }),
        h("button", { class: "tool-btn", type: "button", text: "✎ 금액 고치기", onclick: openSettings })),
      h("div", { class: "iv-scroll" }, h("table", { class: "iv-table" },
        h("thead", null, h("tr", null, ["상품", "계좌", "자산군", "평가금액", "투자원금", "수익률", "비중", "그래프"].map((t, i) => h("th", { class: i > 2 ? "num" : "", text: t })))), tb))));

    // ④ 자산군 비중 + 리밸런싱
    const rb = h("div", { class: "iv-box" },
      h("div", { class: "iv-box-head" }, h("h3", { text: "목표 비중 & 리밸런싱" }),
        h("small", { class: "muted", text: `목표에서 ±${p.rebalance.warn_pp}%p 검토 · ±${p.rebalance.violate_pp}%p 필요` })));
    P.reb.forEach((x) => {
      rb.append(h("div", { class: "iv-wrow" },
        h("div", { class: "iv-wrow-head" }, h("b", { text: x.cls }), h("span", { text: `현재 ${fmtNum(x.weight, 1)}% / 목표 ${fmtNum(x.target, 1)}% (${x.diffPp > 0 ? "+" : ""}${fmtNum(x.diffPp, 1)}%p)` }),
          chip(x.level, x.level === "violate" ? "리밸런싱 필요" : x.level === "warn" ? "리밸런싱 검토" : "정상")),
        h("div", { class: "iv-bar", title: `현재 ${fmtNum(x.weight, 1)}% · 목표 ${fmtNum(x.target, 1)}%` },
          h("div", { class: "iv-bar-fill lv-" + x.level, style: `width:${Math.min(100, x.weight).toFixed(1)}%` }),
          h("div", { class: "iv-bar-target", style: `left:${Math.min(100, x.target).toFixed(1)}%` })),
        Math.abs(x.amount) >= 10000 && x.level !== "ok" ? h("small", { class: "lv-text-" + x.level, text: `목표에 맞추려면 약 ${won(Math.abs(x.amount))} ${x.amount > 0 ? "매수" : "매도"}` }) : null));
    });
    const tsum = L.targetSum(P.reb, p.targets);
    if (Math.abs(tsum - 100) > 0.5) rb.append(h("p", { class: "lv-text-warn small", text: `⚠ 목표 비중 합계가 ${fmtNum(tsum, 1)}%입니다. 100%가 되도록 설정에서 고치세요.` }));
    rb.append(h("p", { class: "muted small", text: "막대 = 현재 비중, 세로선 = 목표 비중. 퇴직연금은 개별 손절이 아니라 장기 분산과 리밸런싱으로 관리합니다." }));
    el.append(h("div", { class: "iv-grid2" }, rb,
      h("div", { class: "iv-box" }, h("h3", { text: "자산군 비중" }), donut(cls.rows.map((r) => ({ name: r.cls, value: r.value }))))));

    // ⑤ 위험자산 한도
    const rk = h("div", { class: "iv-box" }, h("h3", { text: "위험자산 한도 (계좌별)" }));
    if (!P.risk.length) rk.append(h("p", { class: "muted", text: `한도를 점검할 계좌(${p.risk_accounts.join("·")})의 상품이 없습니다.` }));
    P.risk.forEach((x) => {
      rk.append(h("div", { class: "iv-wrow" },
        h("div", { class: "iv-wrow-head" }, h("b", { text: x.account }), h("span", { text: `위험자산 ${won(x.risk)} / 계좌 ${won(x.total)} = ${fmtNum(x.pct, 1)}%` }), chip(x.level, x.level === "violate" ? "한도 초과" : x.level === "warn" ? "한도 근접" : "정상")),
        h("div", { class: "iv-bar" },
          h("div", { class: "iv-bar-fill lv-" + x.level, style: `width:${Math.min(100, x.pct).toFixed(1)}%` }),
          h("div", { class: "iv-bar-limit", style: `left:${x.limit}%`, title: `한도 ${x.limit}%` })),
        h("small", { class: "muted", text: x.room >= 0 ? `한도까지 약 ${won(x.room)} 여유` : `한도를 약 ${won(-x.room)} 넘었습니다` })));
    });
    rk.append(h("p", { class: "muted small", text: `위험자산으로 보는 자산군: ${p.risk_classes.join(", ")}. ※ 한도는 제도·상품에 따라 다르니 증권사 안내로 확인하세요 (예: 적격 TDF는 보통 한도 계산에서 제외).` }));

    // ⑥ 점검 주기
    const rv = h("div", { class: "iv-box" }, h("h3", { text: "점검 주기" }));
    P.reviews.forEach(({ c, s }) => {
      const last = (stateList().find((x) => x.id === "review:" + c.id) || {}).date;
      rv.append(h("div", { class: "iv-wrow" },
        h("div", { class: "iv-wrow-head" }, h("b", { text: c.title }), h("span", { text: last ? `마지막 ${last}` : "기록 없음" }), chip(s.level, s.label)),
        h("div", null, h("button", { class: "tool-btn", type: "button", text: "오늘 완료", onclick: () => { setSt("review:" + c.id, { date: keyOf(today()) }); App.toast("점검 완료 기록"); App.emit && App.emit("pension-updated"); } }))));
    });
    el.append(h("div", { class: "iv-grid2" }, rk, rv));

    // ⑦ 월별 기록
    el.append(monthBox());
  }

  // 월별 기록: 월말 평가금액·수익률 입력 → 꺾은선
  function monthBox() {
    const rows = months();
    const box = h("div", { class: "iv-box" }, h("div", { class: "iv-box-head" }, h("h3", { text: "월별 기록" }), h("small", { class: "muted", text: "월말 평가금액을 남기면 추이를 봅니다" })));
    const P = evaluate();
    // 기본 월 = 지난달 (월말 기록이므로). 예전엔 기준일의 달이라 이미 있는 달을 덮어쓸 수 있었음
    const lastMonth = (() => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); return keyOf(d).slice(0, 7); })();
    const m = h("input", { type: "month", value: lastMonth, "aria-label": "월" });
    const v = h("input", { type: "text", inputmode: "numeric", placeholder: "월말 평가금액(원)", value: P.cls.total ? fmtNum(Math.round(P.cls.total), 0) : "", "aria-label": "월말 평가금액" });
    const r = h("input", { type: "text", inputmode: "decimal", placeholder: "수익률(%, 선택)", value: P.cls.plPct != null ? P.cls.plPct.toFixed(2) : "", "aria-label": "수익률" });
    const add = () => {
      const val = Number(String(v.value).replace(/,/g, "")), ret = r.value.trim() === "" ? null : Number(r.value);
      if (!/^\d{4}-\d{2}$/.test(m.value) || !(val > 0) || (ret != null && !isFinite(ret))) { App.toast("월, 평가금액(숫자)을 확인하세요"); return; }
      const old = rows.find((x) => x.month === m.value);
      if (old && !App.ask(`${m.value} 기록(${won(old.value)})이 이미 있습니다. ${won(val)}으로 바꿀까요?`)) return; // 덮어쓰기 확인
      setSt("pm:" + m.value, { value: val, return_pct: ret });
      App.toast(`${m.value} 기록 저장`); App.emit && App.emit("pension-updated");
    };
    const ME = P.monthEnd;
    if (ME.missing) {
      const mm = +ME.month.slice(5);
      const save1 = () => {
        if (!App.ask(`${ME.month} 월말 기록을 남길까요?\n\n평가금액 ${won(ME.value)}${ME.ret != null ? ` · 수익률 ${pct(ME.ret)}` : ""}\n(ETF ${ME.liveN}개는 ${ME.day || "지난달 마지막 거래일"} 종가, 나머지는 저장된 기준 값)`)) return;
        setSt("pm:" + ME.month, { value: ME.value, return_pct: ME.ret != null ? Math.round(ME.ret * 100) / 100 : null });
        App.toast(`${ME.month} 기록 저장`); App.emit && App.emit("pension-updated");
      };
      box.append(h("div", { class: "iv-month-miss" },
        h("span", null, h("b", { text: `${ME.month} 월말 기록이 없습니다.` }), ` 약 ${won(ME.value)}${ME.ret != null ? ` · ${pct(ME.ret)}` : ""} (ETF는 ${ME.day ? ME.day.slice(5).replace("-", "/") : "지난달 말"} 종가 기준)`),
        h("button", { class: "btn primary", type: "button", text: `${mm}월말 값으로 기록`, onclick: save1 })));
    }
    box.append(h("form", { class: "iv-month-form", onsubmit: (e) => { e.preventDefault(); add(); } }, m, v, r, h("button", { class: "btn", type: "submit", text: "기록" })));
    if (!rows.length) { box.append(h("p", { class: "muted small", text: "아직 기록이 없습니다. 위 칸에 이번 달 값(현재 합계로 채워져 있음)을 확인하고 '기록'을 누르세요." })); return box; }
    if (rows.length >= 2) box.append(monthChart(rows));
    box.append(h("div", { class: "iv-scroll" }, h("table", { class: "iv-table" },
      h("thead", null, h("tr", null, ["월", "평가금액", "전월 대비", "수익률", ""].map((t, i) => h("th", { class: i && i < 4 ? "num" : "", text: t })))),
      h("tbody", null, rows.slice().reverse().map((x) => {
        const prev = rows[rows.indexOf(x) - 1];
        const d = prev ? x.value - prev.value : null;
        return h("tr", null, h("td", { text: x.month }), h("td", { class: "num", text: won(x.value) }),
          h("td", { class: "num" }, h("span", { class: updown(d), text: d == null ? "—" : `${d > 0 ? "+" : ""}${won(d)}` })),
          h("td", { class: "num", text: pct(x.return_pct) }),
          h("td", null, h("button", { class: "icon-btn small", type: "button", title: "삭제", text: "✕", onclick: () => { if (App.ask(`${x.month} 기록을 지울까요?`)) { delSt(x.id); App.emit && App.emit("pension-updated"); } } })));
      })))));
    return box;
  }

  // ─────────────────────────────────────────────────────────────
  // 4. 퇴직연금 설정 (입력 칸 + 한꺼번에 붙여넣기)
  // ─────────────────────────────────────────────────────────────
  // 종목코드: 6자리(숫자·영문) 국내 코드는 뒤에 .KS 붙임
  const symOf = (v) => { const t = String(v || "").trim().toUpperCase(); return t ? { symbol: /^[0-9A-Z]{6}$/.test(t) ? t + ".KS" : t } : {}; };
  const num = (v) => { const t = String(v ?? "").replace(/,/g, "").trim(); return t === "" || !isFinite(Number(t)) ? null : Number(t); };
  const comma = (v) => (v == null || v === "" ? "" : isFinite(Number(v)) ? fmtNum(Number(v), String(v).includes(".") ? 2 : 0) : String(v));
  function openSettings() {
    const cur = read();
    const D = JSON.parse(JSON.stringify(cur));
    const body = h("div", { class: "iv-rules" });
    const msg = h("p", { class: "small" });
    const showMsg = (t, bad) => { msg.className = "small " + (bad ? "lv-text-violate" : ""); msg.textContent = t; msg.scrollIntoView({ block: "nearest" }); };
    // 입력 칸 도우미 (숫자 칸은 쉼표 표시)
    const field = (label, value, set, o = {}) => {
      const inp = h("input", { type: o.type || "text", value: o.num ? comma(value) : value ?? "", placeholder: o.ph || "", "aria-label": label, ...(o.num ? { inputmode: "decimal" } : {}) });
      inp.oninput = () => set(inp.value);
      if (o.num) inp.onblur = () => { inp.value = comma(num(inp.value)); };
      return h("label", { class: "iv-f" + (o.wide ? " wide" : "") }, h("small", { text: label }), inp);
    };
    const select = (label, value, options, set) => {
      const s = h("select", { "aria-label": label }, options.map((v) => h("option", { value: v, text: v, selected: v === value })));
      s.onchange = () => set(s.value);
      return h("label", { class: "iv-f" }, h("small", { text: label }), s);
    };
    const sec = (title, help, ...kids) => h("section", { class: "iv-fsec" }, h("h4", { text: title }), help ? h("p", { class: "small muted", text: help }) : null, ...kids);

    function draw() {
      body.replaceChildren(h("p", { class: "small muted", text: "증권사 앱 값을 보고 고친 뒤 맨 아래 '저장'을 누르세요. 이 내용은 공개 코드에 들어가지 않고 이 브라우저와 내 동기화 서버에만 저장됩니다." }));
      body.append(sec("① 기준일", "평가금액을 확인한 날짜", h("div", { class: "iv-frow" }, field("기준일", D.as_of, (v) => (D.as_of = v), { type: "date" }))));
      // 상품
      const pr = sec("② 상품", "평가금액이 0인(미보유) 상품은 저장할 때 지워집니다. 수익률은 투자원금이 있으면 자동 계산합니다.");
      D.products.forEach((x, i) => pr.append(h("div", { class: "iv-hold" },
        h("div", { class: "iv-hold-head" }, h("b", { text: `상품 ${i + 1}` }), h("button", { class: "icon-btn small", type: "button", title: "삭제", text: "✕", onclick: () => { D.products.splice(i, 1); draw(); } })),
        h("div", { class: "iv-frow" },
          select("계좌", x.account || "DC", ACCOUNTS, (v) => (x.account = v)),
          field("증권사", x.broker, (v) => (x.broker = v)),
          field("상품명", x.name, (v) => (x.name = v), { wide: true }),
          select("자산군", x.asset_class || "기타", D.asset_classes, (v) => (x.asset_class = v)),
          field("보유수량 (있으면 수량 × 현재가로 계산)", x.qty, (v) => (x.qty = v), { num: true }),
          field("이 상품 기준일 (비우면 ① 기준일)", x.as_of, (v) => (x.as_of = v), { type: "date" }),
          field("종목코드 (ETF 실시간, 선택)", x.symbol, (v) => (x.symbol = v), { ph: "6자리 종목코드" }),
          field("평가금액 (원)", x.value, (v) => (x.value = v), { num: true }),
          field("투자원금 (원, 선택)", x.principal, (v) => (x.principal = v), { num: true }),
          field("수익률 (%, 원금 없을 때)", x.return_pct, (v) => (x.return_pct = v), { num: true })))));
      pr.append(h("button", { class: "tool-btn", type: "button", text: "+ 상품 추가", onclick: () => { D.products.push({ account: "DC", broker: "", name: "", asset_class: "주식형", value: "", principal: "" }); draw(); } }));
      body.append(pr);
      // 목표 비중
      body.append(sec("③ 목표 비중 (%)", "비워 두면 현재 비중을 목표로 봅니다. 합계 100%가 되게 적으세요.",
        h("div", { class: "iv-frow" }, D.asset_classes.map((c) => field(c, D.targets[c], (v) => (D.targets[c] = v), { num: true }))),
        h("div", { class: "iv-frow" },
          field("리밸런싱 검토 (±%p)", D.rebalance.warn_pp, (v) => (D.rebalance.warn_pp = v), { num: true }),
          field("리밸런싱 필요 (±%p)", D.rebalance.violate_pp, (v) => (D.rebalance.violate_pp = v), { num: true }))));
      // 위험자산 한도
      const rc = h("div", { class: "iv-checks" }, D.asset_classes.map((c) => {
        const cb = h("input", { type: "checkbox", checked: D.risk_classes.includes(c) });
        cb.onchange = () => { D.risk_classes = cb.checked ? [...new Set([...D.risk_classes, c])] : D.risk_classes.filter((x) => x !== c); };
        return h("label", null, cb, " " + c);
      }));
      const ra = h("div", { class: "iv-checks" }, ACCOUNTS.map((a) => {
        const cb = h("input", { type: "checkbox", checked: D.risk_accounts.includes(a) });
        cb.onchange = () => { D.risk_accounts = cb.checked ? [...new Set([...D.risk_accounts, a])] : D.risk_accounts.filter((x) => x !== a); };
        return h("label", null, cb, " " + a);
      }));
      body.append(sec("④ 위험자산 한도", "한도는 제도·상품에 따라 다르니 증권사 안내로 확인하세요.",
        h("div", { class: "iv-frow" }, field("위험자산 한도 (%)", D.risk_limit_pct, (v) => (D.risk_limit_pct = v), { num: true })),
        h("small", { text: "위험자산으로 볼 자산군" }), rc, h("small", { text: "한도를 점검할 계좌 (계좌별로 따로 계산)" }), ra));
      // 목표 금액
      body.append(sec("⑤ 목표 금액 (선택)", "적으면 퇴직연금 합계의 목표 달성률을 보여 줍니다.",
        h("div", { class: "iv-frow" },
          field("목표 금액 (원)", D.kpi.goal, (v) => (D.kpi.goal = v), { num: true }),
          field("목표 나이 (세)", D.kpi.age, (v) => (D.kpi.age = v), { num: true }))));
      // 한꺼번에 붙여넣기
      const ta = h("textarea", { rows: "4", placeholder: '{"as_of": "...", "products": [...]} 형식의 설정 블록', "aria-label": "설정 블록 붙여넣기" });
      body.append(sec("⑥ 한꺼번에 붙여넣기", "받은 설정 블록을 붙여넣고 '적용'을 누르면 위 칸이 채워집니다(아직 저장 전).", ta,
        h("div", null, h("button", { class: "tool-btn", type: "button", text: "적용", onclick: () => {
          try {
            const j = JSON.parse(ta.value);
            const src = j.pension || j;
            if (!Array.isArray(src.products)) throw new Error("products(상품 목록)가 없습니다");
            Object.assign(D, JSON.parse(JSON.stringify({ ...DEFAULT, ...src, rebalance: { ...DEFAULT.rebalance, ...(src.rebalance || {}) }, kpi: { ...DEFAULT.kpi, ...(src.kpi || {}) } })));
            draw(); showMsg("적용했습니다. 내용을 확인하고 '저장'을 누르세요.");
          } catch (e) { showMsg("설정 블록을 읽지 못했습니다: " + e.message, true); }
        } }))));
      body.append(msg, h("div", { class: "iv-row iv-sticky" },
        h("button", { class: "btn primary", type: "button", text: "저장", onclick: commit }),
        h("button", { class: "btn", type: "button", text: "취소", onclick: App.closeModal })));
    }
    function commit() {
      const products = D.products.map((x) => ({ account: x.account || "DC", broker: String(x.broker || "").trim(), name: String(x.name || "").trim(), asset_class: x.asset_class || "기타",
        value: num(x.value) || 0, principal: num(x.principal), return_pct: num(x.return_pct), ...symOf(x.symbol), ...(x.as_of ? { as_of: x.as_of } : {}), ...(num(x.qty) > 0 ? { qty: num(x.qty) } : {}) }));
      const bad = products.findIndex((x) => !x.name || x.value < 0);
      if (bad >= 0) { showMsg(`상품 ${bad + 1}: 상품명과 평가금액을 확인하세요.`, true); return; }
      const removed = products.filter((x) => !(x.value > 0)).length;
      if (removed && !App.ask(`평가금액이 0인 상품 ${removed}개는 지워집니다. 저장할까요?`)) return;
      products.splice(0, products.length, ...products.filter((x) => x.value > 0)); // 미보유 상품 삭제
      const targets = {};
      D.asset_classes.forEach((c) => { const v = num(D.targets[c]); if (v != null) targets[c] = v; });
      const out = { ...D, products, targets, as_of: D.as_of || "",
        rebalance: { warn_pp: num(D.rebalance.warn_pp) || 5, violate_pp: num(D.rebalance.violate_pp) || 10 },
        risk_limit_pct: num(D.risk_limit_pct) || 70, kpi: { goal: num(D.kpi.goal), age: num(D.kpi.age) } };
      if (out.rebalance.warn_pp >= out.rebalance.violate_pp) { showMsg("'검토' 기준은 '필요' 기준보다 작아야 합니다 (예: 5, 10).", true); return; }
      save(out);
      App.closeModal(); App.toast("퇴직연금 설정 저장됨");
      App.emit && App.emit("pension-updated");
    }
    draw();
    App.openModal("⚙ 퇴직연금 설정", body, { wide: true, noFocus: true });
  }

  // ─────────────────────────────────────────────────────────────
  // 5. 링크로 한 번에 넣기: invest.html#pension=<base64url(JSON)>
  //   '#' 뒤 내용은 서버로 전송되지 않음. 확인을 받은 뒤 저장하고 주소창에서 지움
  // ─────────────────────────────────────────────────────────────
  function decode(code) {
    const b64 = code.replace(/-/g, "+").replace(/_/g, "/");
    const bytes = Uint8Array.from(atob(b64 + "===".slice((b64.length + 3) % 4)), (c) => c.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  }
  function importFromHash() {
    const m = location.hash.match(/^#(pension|setup)=([A-Za-z0-9_-]+)/); // 끝에 붙은 다른 글자는 무시
    if (!m) return;
    history.replaceState(null, "", location.pathname + location.search); // 주소창에서 데이터 지우기
    try {
      const src = decode(m[2]);
      const pen = m[1] === "setup" ? src.pension : src;
      const stock = m[1] === "setup" ? src.stock : null;
      const mons = m[1] === "setup" && Array.isArray(src.months) ? src.months.filter((x) => /^\d{4}-\d{2}$/.test(x.month) && x.value > 0) : null; // 월말 기록
      const syms = m[1] === "setup" && src.symbols && typeof src.symbols === "object" ? src.symbols : null; // 상품명 → 종목코드
      const upd = m[1] === "setup" && Array.isArray(src.update) ? src.update.filter((x) => x && x.name && x.value > 0) : null; // 상품 금액 갱신
      const paidIn = m[1] === "setup" && src.paid && typeof src.paid === "object" ? src.paid : null; // 계좌별 납입원금
      // 상품 추가 (같은 이름이 있으면 고침): 현금 등 새 상품
      const addP = m[1] === "setup" && Array.isArray(src.add) ? src.add.filter((x) => x && x.name && x.account && CLASSES.includes(x.asset_class) && x.value >= 0) : null;
      if (!pen && !stock && !(mons && mons.length) && !syms && !(upd && upd.length) && !paidIn && !(addP && addP.length)) throw new Error("넣을 내용이 없습니다");
      if (pen && (!Array.isArray(pen.products) || !pen.products.length)) throw new Error("퇴직연금 상품 목록이 없습니다");
      if (stock && (!Array.isArray(stock.holdings) || !stock.holdings.length)) throw new Error("주식 보유 종목이 없습니다");
      const lines = [];
      if (stock) lines.push(`· 주식 보유 종목 ${stock.holdings.length}개: ${stock.holdings.map((x) => x.name).join(", ")}`);
      if (pen) lines.push(`· 퇴직연금 상품 ${pen.products.length}개${pen.as_of ? ` (${pen.as_of} 기준)` : ""}`);
      if (upd && upd.length) {
        const have = new Set(read().products.map((x) => x.name));
        const miss = upd.filter((x) => !have.has(x.name));
        if (miss.length) throw new Error("저장된 상품 중에 없는 이름: " + miss.map((x) => x.name).join(", "));
        lines.push(`· 퇴직연금 상품 금액 갱신 ${upd.length}개: ${upd.map((x) => x.name).join(", ")}`);
      }
      if (addP && addP.length) lines.push(`· 퇴직연금 상품 추가 ${addP.length}개: ${addP.map((x) => `${x.account} · ${x.broker || ""} ${x.name} ${won(x.value)}`).join(", ")}`);
      if (paidIn) lines.push(`· 계좌별 납입원금: ${Object.entries(paidIn).map(([k, v]) => `${k} ${won(v)}`).join(", ")}`);
      if (syms) lines.push(`· 퇴직연금 ETF 실시간 시세 코드 ${Object.keys(syms).length}개`);
      if (mons && mons.length) lines.push(`· 퇴직연금 월말 기록 ${mons.length}개월 (${mons[0].month} ~ ${mons[mons.length - 1].month})`);
      if (!window.confirm("아래 내용으로 다시 설정할까요?\n\n" + lines.join("\n") + "\n\n지금 저장된 같은 항목은 이 내용으로 바뀝니다.")) return;
      if (stock) {
        const r = rulesRow();
        const data = { ...((r && r.data) || {}) };
        delete data.pension; // 예전 위치의 퇴직연금은 정리 (새 칸으로 옮김)
        Store.set("invest.rules", [{ id: "rules", data: { ...data, ...stock } }]);
      }
      if (pen) {
        const cur = read();
        save({ ...cur, as_of: pen.as_of || cur.as_of, products: pen.products, ...(pen.kpi ? { kpi: { ...cur.kpi, ...pen.kpi } } : {}) });
      }
      if (syms) {
        const cur = read();
        save({ ...cur, products: cur.products.map((x) => (syms[x.name] ? { ...x, symbol: syms[x.name] } : x)) });
        Store.set(PX_KEY, null); // 시세 새로 받기
      }
      if (upd && upd.length) {
        const cur = read(), by = Object.fromEntries(upd.map((x) => [x.name, x]));
        save({ ...cur, products: cur.products.map((x) => (by[x.name] ? { ...x, value: by[x.name].value, principal: by[x.name].principal ?? x.principal,
          ...(by[x.name].qty > 0 ? { qty: by[x.name].qty } : {}),
          ...(by[x.name].as_of ? { as_of: by[x.name].as_of } : {}) } : x)) });
      }
      if (addP && addP.length) {
        const cur = read(), names = new Set(addP.map((x) => x.name));
        let list = cur.products.filter((x) => !names.has(x.name));
        addP.forEach((a) => { // 같은 계좌(계좌 종류 + 증권사)의 마지막 상품 바로 뒤에 넣기
          const item = { principal: a.value, ...a }, k = acctKey(item);
          const last = list.map((x) => acctKey(x)).lastIndexOf(k);
          list = last < 0 ? list.concat(item) : [...list.slice(0, last + 1), item, ...list.slice(last + 1)];
        });
        save({ ...cur, products: list });
      }
      if (paidIn) { const cur = read(); save({ ...cur, paid: { ...(cur.paid || {}), ...paidIn } }); }
      if (mons) mons.forEach((x) => setSt("pm:" + x.month, { value: x.value, return_pct: x.return_pct ?? null }));
      Store.set("invest.zone", stock ? "total" : "pension");
      setTimeout(() => App.toast("다시 설정했습니다"), 300);
    } catch (e) {
      // 링크가 잘렸을 때 눈에 띄게 알림 (작은 알림은 놓치기 쉬움)
      setTimeout(() => window.alert("설정 링크를 읽지 못했습니다. 링크가 중간에 잘렸을 수 있으니 링크 전체를 주소창에 붙여넣어 다시 열어 주세요.\n(" + e.message + ")"), 300);
    }
  }
  // 화면을 그리기 전에 먼저 처리 (invest.js보다 먼저 등록됨)
  window.addEventListener("DOMContentLoaded", importFromHash);
  window.addEventListener("hashchange", () => {
    if (!/^#(pension|setup)=/.test(location.hash)) return;
    importFromHash();
    setTimeout(() => location.reload(), 600); // 주식 종목이 바뀌었을 수 있으니 시세부터 새로 받기
  });

  return { evaluate, render, openSettings, donut, read, loadPx, todoBox, monthChart };
})();
