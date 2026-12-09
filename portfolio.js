// ─────────────────────────────────────────────────────────────
// portfolio.js — ⑨ 포트폴리오 위젯
//   · 내가 입력한 종목·수량·평균단가로 평가금액, 수익률, 비중 계산
//   · 30년차 트레이더의 기본 원칙(손절선·추세·과열·이익 지키기)을 규칙으로 만들어 매도 시그널 표시
//   · 맨 아래: 오늘의 추천 종목 (한국 1, 미국 1) — 후보 중 '상승 추세 + 눌림목' 점수가 가장 높은 종목
//   · 시세: 야후 일괄 조회(6개월 일봉). 장 중 1분, 장 마감 후 15분마다 갱신
//   ※ 실제 시세로 계산한 규칙 기반 참고 정보이며 투자 권유가 아닙니다.
// ─────────────────────────────────────────────────────────────
(() => {
  const { h, $, fmtNum, uid, fmtTime } = App;
  const C = Object.assign({ refreshOpenSec: 60, refreshClosedMin: 15, stopLevels: [-10, -20, -25], takeLevels: [30, 50, 100], rsiHot: 70, picksKR: [], picksUS: [] }, CONFIG.portfolio || {});
  const KNOWN = new Map([...C.picksKR, ...C.picksUS]); // 종목코드 → 한글 이름

  // ── 보유 종목: 투자 규칙 페이지(invest.html)와 같은 목록을 씀 (Store "invest.rules" 의 holdings) ──
  //   화면 계산용으로 { id, sym, name, qty, cost, currency } 모양으로 바꿔서 사용
  const rulesData = () => { const r = (Store.get("invest.rules", []) || []).find((x) => x.id === "rules"); return (r && r.data) || {}; };
  const readItems = () => (rulesData().holdings || []).map((hd) => ({ id: hd.symbol, sym: hd.symbol, name: hd.name, qty: hd.qty, cost: hd.avg_price, currency: hd.currency }));
  function saveHoldings(fn) { // fn: 지금 목록 → 새 목록
    const data = rulesData();
    Store.set("invest.rules", [{ id: "rules", data: { ...data, holdings: fn((data.holdings || []).slice()) } }]);
    items = readItems();
  }
  // 한국 6자리 코드(예: 005930)는 코스피(.KS)·코스닥(.KQ)을 모두 물어봄
  const candidates = (sym) => (/^\d{6}$/.test(sym) ? [sym + ".KS", sym + ".KQ"] : [sym]);
  const bare = (sym) => String(sym).replace(/\.(KS|KQ)$/, ""); // 같은 종목 비교용
  let items = readItems();
  // 예전에 대시보드에만 저장했던 종목 (Store "portfolio") — 투자 목록에 없는 것만 안내
  const legacyOnly = () => {
    if (Store.get("portfolio.legacyDone", false)) return [];
    const have = new Set(items.map((x) => bare(x.sym)));
    return (Store.get("portfolio", []) || []).filter((x) => x && x.sym && !have.has(bare(x.sym)));
  };
  let quotes = {};                                  // 종목코드 → 시세·지표
  let fx = null;                                    // 원·달러 환율
  let lastOk = 0, lastErr = "", timer = null, anyOpen = false;

  // ─────────────────────────────────────────────────────────────
  // 1. 시세 받기 (6개월 일봉 → 이동평균·RSI 계산용)
  // ─────────────────────────────────────────────────────────────
  async function fetchDaily(symbols) {
    const out = {};
    for (let i = 0; i < symbols.length; i += 20) {   // 한 번에 20개씩
      const part = symbols.slice(i, i + 20);
      const url = "https://query1.finance.yahoo.com/v7/finance/spark?symbols=" + part.map(encodeURIComponent).join(",") + "&range=6mo&interval=1d";
      const { text } = await App.fetchRelay(url);
      const j = JSON.parse(text);
      ((j.spark && j.spark.result) || []).forEach((r) => {
        try { out[r.symbol] = analyze(r.response[0]); } catch { /* 이 종목만 건너뜀 */ }
      });
    }
    return out;
  }

  // 지표 계산: 현재가, 전일 대비, 20일·60일 이동평균, RSI(14), 20일 최고가, 60일 수익률
  function analyze(resp) {
    const m = resp.meta;
    const closes = (resp.indicators && resp.indicators.quote && resp.indicators.quote[0].close) || [];
    const ind = InvestLogic.dashIndicators(closes, m.regularMarketPrice); // 투자 페이지와 같은 계산
    if (!ind) throw new Error("데이터 부족");
    const p = m.currentTradingPeriod || {};
    const now = Date.now() / 1000;
    const inWin = (w) => w && now >= w.start && now < w.end;
    return {
      sym: m.symbol, name: m.shortName || m.longName || m.symbol, currency: m.currency,
      chg: m.regularMarketChangePercent, time: m.regularMarketTime * 1000,
      open: inWin(p.regular) || inWin(p.pre) || inWin(p.post),
      ...ind,
    };
  }

  // ─────────────────────────────────────────────────────────────
  // 2. 매도 시그널 규칙 (위에서부터 먼저 걸리는 것 하나)
  // ─────────────────────────────────────────────────────────────
  // 투자 규칙 페이지와 같은 규칙 (invest-logic.js 의 dashSignal)
  const signalOf = (it, q) => InvestLogic.dashSignal(it.cost, q, C, (v) => money(v, q.currency), it.qty);

  // ─────────────────────────────────────────────────────────────
  // 3. 오늘의 추천 종목 (하루 한 번 계산해 저장)
  //    점수: 60일선 위(+2), 20일선>60일선(+2), RSI 40~60 눌림(+2), 20일선 ±3% 이내(+2), 60일 상승률 가산
  //    과열(RSI 70 이상)·하락 추세는 제외
  // ─────────────────────────────────────────────────────────────
  function scorePick(q) {
    if (!q || !q.sma20 || !q.sma60 || q.rsi == null) return null;
    if (q.rsi >= C.rsiHot || q.price < q.sma60) return null;
    let s = 2;
    const why = ["60일선 위 상승 추세"];
    if (q.sma20 > q.sma60) { s += 2; why.push("20일선이 60일선 위 (정배열)"); }
    if (q.rsi >= 40 && q.rsi <= 60) { s += 2; why.push(`RSI ${fmtNum(q.rsi, 0)} — 과열 없이 숨 고르는 중`); }
    const gap = (q.price / q.sma20 - 1) * 100;
    if (Math.abs(gap) <= 3) { s += 2; why.push(`20일선과 ${fmtNum(gap, 1)}% 차이 — 눌림목 매수 자리`); }
    if (q.ret60 != null) s += Math.max(-1, Math.min(2, q.ret60 / 20));
    return { score: s, why };
  }
  async function getPicks(force) {
    const key = App.keyOf(App.today());
    const cached = Store.get("cache.portfolio.picks", null);
    if (!force && cached && cached.date === key && cached.kr !== undefined) return cached;
    const all = await fetchDaily([...C.picksKR, ...C.picksUS].map((x) => x[0]));
    const held = new Set(items.map((x) => x.sym));
    const best = (list) => list
      .filter(([sym]) => !held.has(sym))
      .map(([sym, name]) => ({ sym, name, q: all[sym], r: scorePick(all[sym]) }))
      .filter((x) => x.r)
      .sort((a, b) => b.r.score - a.r.score)[0] || null;
    const pick = (x) => x && { sym: x.sym, name: x.name, price: x.q.price, currency: x.q.currency, chg: x.q.chg, why: x.r.why, stop: Math.max(x.q.sma60, x.q.price * (1 + C.stopLevels[0] / 100)) };
    const out = { date: key, at: Date.now(), kr: pick(best(C.picksKR)), us: pick(best(C.picksUS)) };
    Store.set("cache.portfolio.picks", out);
    return out;
  }

  // ─────────────────────────────────────────────────────────────
  // 4. 화면
  // ─────────────────────────────────────────────────────────────
  const isKRW = (cur) => cur === "KRW";
  const money = (v, cur) => isKRW(cur) ? fmtNum(v, 0) + "원" : "$" + fmtNum(v, 2);
  const cls = (v) => (v > 0 ? "up" : v < 0 ? "down" : "");
  const sign = (v) => (v > 0 ? "+" : "");
  const toKRW = (v, cur) => (isKRW(cur) ? v : fx ? v * fx : null);

  function render(picks) {
    const body = $("#pfBody");
    body.replaceChildren();

    // ① 입력 줄: 종목코드 · 수량 · 평균단가
    const sym = h("input", { type: "text", placeholder: "종목코드 (예: 005930, PLTR)", "aria-label": "종목코드" });
    const qty = h("input", { type: "number", min: "0", step: "any", placeholder: "수량", "aria-label": "수량" });
    const cost = h("input", { type: "number", min: "0", step: "any", placeholder: "평균단가 (원 또는 $)", "aria-label": "평균단가" });
    const form = h("form", { class: "pf-form", onsubmit: (e) => { e.preventDefault(); add(sym.value, qty.value, cost.value); } },
      sym, qty, cost, h("button", { class: "btn", type: "submit", text: "추가" }));
    body.append(form);
    body.append(h("p", { class: "muted small pf-share", text: "보유 종목은 투자 페이지(빠른 링크 '투자')와 같은 목록입니다. 한쪽에서 고치면 다른 쪽도 바뀝니다." }));

    // 예전에 대시보드에만 저장했던 종목이 있으면 한 번 안내
    const old = legacyOnly();
    if (old.length) {
      body.append(h("div", { class: "pf-legacy" },
        h("p", null, h("b", { text: "예전 대시보드 목록에만 있는 종목: " }), old.map((x) => `${x.name || x.sym}(${x.sym}) ${x.qty}주 · 평단 ${x.cost}`).join(", ")),
        h("div", { class: "pf-legacy-btns" },
          h("button", { class: "btn", type: "button", text: "투자 목록에 추가", onclick: () => {
            saveHoldings((hs) => [...hs, ...old.map((x) => ({ name: x.name || x.sym, symbol: x.sym, qty: x.qty, avg_price: x.cost, currency: /\.(KS|KQ)$/.test(x.sym) || /^\d{6}$/.test(x.sym) ? "KRW" : "USD", theme: null }))]);
            Store.set("portfolio.legacyDone", true); App.toast("투자 목록에 추가했습니다"); refresh();
          } }),
          h("button", { class: "btn", type: "button", text: "추가하지 않음", onclick: () => { Store.set("portfolio.legacyDone", true); render(Store.get("cache.portfolio.picks", null)); } }))));
    }

    // ② 합계
    let tv = 0, tc = 0, missing = 0;
    items.forEach((it) => {
      const q = quotes[it.sym];
      const cur = q ? q.currency : (/\.(KS|KQ)$/.test(it.sym) ? "KRW" : "USD");
      const v = q ? toKRW(q.price * it.qty, cur) : null, c = toKRW(it.cost * it.qty, cur);
      if (v == null || c == null) { missing++; return; }
      tv += v; tc += c;
    });
    const tpl = tv - tc, tpp = tc ? (tpl / tc) * 100 : 0;
    $("#pfSummary").textContent = items.length ? `${items.length}종목` : "";
    if (items.length) {
      body.append(h("div", { class: "pf-total" },
        h("div", null, h("small", { class: "muted", text: "평가금액" }), h("b", { text: fmtNum(tv, 0) + "원" })),
        h("div", null, h("small", { class: "muted", text: "투자원금" }), h("b", { text: fmtNum(tc, 0) + "원" })),
        h("div", null, h("small", { class: "muted", text: "평가손익" }), h("b", { class: cls(tpl), text: `${sign(tpl)}${fmtNum(tpl, 0)}원 (${sign(tpp)}${fmtNum(tpp, 2)}%)` })),
        fx ? h("small", { class: "muted pf-fx", text: `미국 주식은 환율 ${fmtNum(fx, 2)}원으로 환산${missing ? ` · 시세 없는 ${missing}종목 제외` : ""}` }) : null));
    } else {
      body.append(h("p", { class: "muted", text: "보유 종목을 추가하면 수익률과 매도 시그널이 나옵니다. 한국 주식은 6자리 숫자, 미국 주식은 영문 코드로 입력하세요." }));
    }

    // ③ 종목별 줄
    const list = h("div", { class: "pf-list" });
    items.forEach((it) => {
      const q = quotes[it.sym];
      const del = h("button", { class: "icon-btn small", type: "button", title: "삭제", text: "✕", onclick: () => remove(it.id) });
      if (!q) {
        list.append(h("div", { class: "pf-row" }, h("div", { class: "pf-name" }, h("b", { text: it.name || it.sym }), h("small", { class: "muted", text: it.sym })),
          h("div", { class: "muted small", text: lastErr ? "시세를 불러오지 못했습니다" : "시세 불러오는 중…" }), del));
        return;
      }
      const pl = (q.price / it.cost - 1) * 100;
      const plAmt = (q.price - it.cost) * it.qty;
      const v = toKRW(q.price * it.qty, q.currency);
      const w = tv && v != null ? (v / tv) * 100 : 0;
      const sg = signalOf(it, q);
      list.append(h("div", { class: "pf-row" },
        h("div", { class: "pf-name" }, h("b", { text: it.name || q.name }), h("small", { class: "muted", text: `${it.sym} · ${fmtNum(it.qty, it.qty % 1 ? 2 : 0)}주 · 평단 ${money(it.cost, q.currency)}` })),
        h("div", { class: "pf-num" },
          h("b", { text: money(q.price, q.currency) }),
          h("small", { class: cls(q.chg), text: `오늘 ${sign(q.chg)}${fmtNum(q.chg, 2)}%` })),
        h("div", { class: "pf-num" },
          h("b", { class: cls(pl), text: `${sign(pl)}${fmtNum(pl, 2)}%` }),
          h("small", { class: cls(plAmt), text: (plAmt < 0 ? "-" : "+") + money(Math.abs(plAmt), q.currency) })),
        h("div", { class: "pf-weight", title: `비중 ${fmtNum(w, 1)}%` }, h("span", { style: `width:${Math.min(100, w).toFixed(1)}%` }), h("small", { class: "muted", text: `${fmtNum(w, 1)}%` })),
        h("div", { class: "pf-sig " + sg.lv }, h("span", { class: "pf-badge", text: sg.label }), h("small", { text: sg.why })),
        del));
    });
    body.append(list);

    // ④ 오늘의 추천 종목
    const pk = h("div", { class: "pf-picks" }, h("h3", { class: "mk-col-title", text: "오늘의 추천 종목" }));
    const box = h("div", { class: "pf-pick-grid" });
    [["한국", picks && picks.kr], ["미국", picks && picks.us]].forEach(([lab, p]) => {
      if (!picks) { box.append(h("div", { class: "pf-pick muted", text: `${lab}: 계산 중…` })); return; }
      if (!p) { box.append(h("div", { class: "pf-pick muted", text: `${lab}: 오늘은 조건(상승 추세 + 눌림목)에 맞는 종목이 없습니다. 쉬는 것도 투자입니다.` })); return; }
      box.append(h("div", { class: "pf-pick" },
        h("div", { class: "pf-pick-head" }, h("span", { class: "badge", text: lab }), h("b", { text: p.name }), h("small", { class: "muted", text: p.sym }),
          h("span", { class: "pf-pick-price" }, money(p.price, p.currency), " ", h("small", { class: cls(p.chg), text: `${sign(p.chg)}${fmtNum(p.chg, 2)}%` }))),
        h("ul", null, p.why.map((t) => h("li", { text: t }))),
        h("small", { class: "muted", text: `손절 기준: ${money(p.stop, p.currency)} 아래로 마감하면 정리` })));
    });
    pk.append(box);
    body.append(pk);

    // ⑤ 상태 줄
    body.append(h("p", { class: "status" + (lastErr ? " err" : "") },
      lastErr ? `⚠ 갱신 실패 (${lastErr})${lastOk ? " · 마지막 성공 " + fmtTime(new Date(lastOk)) : ""}` : lastOk ? `업데이트 ${fmtTime(new Date(lastOk))} · ${anyOpen ? "장 중 1분마다" : `장 마감 · ${C.refreshClosedMin}분마다`} 갱신 · 시세는 지연될 수 있음(한국 약 20분)` : "불러오는 중…"));
    body.append(h("p", { class: "muted small pf-note", text: `※ 시그널과 추천은 실제 시세에 정해진 규칙(단계별 손절 ${C.stopLevels.join("/")}%·익절 +${C.takeLevels.join("/+")}%, 이동평균, RSI)을 적용한 참고 정보입니다. 투자 판단과 책임은 본인에게 있습니다.` }));
  }

  // ─────────────────────────────────────────────────────────────
  // 5. 종목 추가·삭제
  // ─────────────────────────────────────────────────────────────
  async function add(rawSym, rawQty, rawCost) {
    let s = String(rawSym || "").trim().toUpperCase();
    const qty = Number(rawQty), cost = Number(rawCost);
    if (!s || !(qty > 0) || !(cost > 0)) { App.toast("종목코드, 수량, 평균단가를 모두 입력하세요"); return; }
    if (!/^[0-9A-Z.\-^=]{1,15}$/.test(s)) { App.toast("종목코드 형식이 올바르지 않습니다"); return; }
    // 한국 6자리 → 코스피(.KS) 먼저, 없으면 코스닥(.KQ)
    const tries = /^\d{6}$/.test(s) ? [s + ".KS", s + ".KQ"] : [s];
    App.toast("종목 확인 중…");
    let found = null;
    for (const t of tries) {
      try { const r = await fetchDaily([t]); if (r[t]) { found = r[t]; s = t; break; } } catch { /* 다음 후보 */ }
    }
    if (!found) { App.toast("시세를 찾지 못했습니다. 종목코드를 확인하세요"); return; }
    quotes[s] = found;
    if (items.some((x) => bare(x.sym) === bare(s))) { App.toast("이미 있는 종목입니다. 수량·평단은 투자 페이지의 ⚙ 규칙 설정에서 고치세요"); return; }
    saveHoldings((hs) => [...hs, { name: KNOWN.get(s) || found.name, symbol: s, qty, avg_price: cost, currency: found.currency === "KRW" ? "KRW" : "USD", theme: null }]);
    App.toast(`${KNOWN.get(s) || found.name} 추가됨`);
    render(Store.get("cache.portfolio.picks", null));
  }
  function remove(id) {
    const it = items.find((x) => x.id === id);
    if (!it || !App.ask(`${it.name || it.sym}을(를) 포트폴리오에서 삭제할까요?`)) return;
    saveHoldings((hs) => hs.filter((x) => x.symbol !== id));
    render(Store.get("cache.portfolio.picks", null));
  }

  // ─────────────────────────────────────────────────────────────
  // 6. 갱신 (장 중 1분 / 장 마감 15분, 화면이 안 보이면 쉬기)
  // ─────────────────────────────────────────────────────────────
  async function refresh(forcePicks) {
    const btn = $("#pfRefresh");
    btn.disabled = true;
    try {
      const syms = [...new Set(items.map((x) => x.sym))];
      const r = await fetchDaily([...new Set([...syms.flatMap(candidates), "KRW=X"])]);
      if (r["KRW=X"]) fx = r["KRW=X"].price;
      quotes = Object.assign(quotes, r);
      syms.forEach((s) => { const hit = candidates(s).find((c) => r[c]); if (hit) quotes[s] = r[hit]; });
      anyOpen = syms.some((s) => quotes[s] && quotes[s].open);
      lastOk = Date.now(); lastErr = "";
    } catch (e) {
      lastErr = e.message || "연결 오류";
    }
    render(Store.get("cache.portfolio.picks", null));
    try { render(await getPicks(forcePicks)); } catch { /* 추천은 다음 갱신 때 다시 */ }
    btn.disabled = false;
    schedule();
  }
  function schedule() {
    clearTimeout(timer);
    const ms = anyOpen ? C.refreshOpenSec * 1000 : C.refreshClosedMin * 60000;
    timer = setTimeout(() => (document.hidden ? schedule() : refresh()), ms);
  }

  App.register("portfolio", {
    init() {
      $("#pfRefresh").addEventListener("click", () => refresh(true));
      // 다른 기기에서 바뀐 포트폴리오가 동기화로 들어오면 다시 계산
      App.on("sync-updated", () => { items = readItems(); refresh(); });
      // 같은 PC의 다른 탭(투자 페이지)에서 보유 종목을 고치면 바로 반영
      window.addEventListener("storage", (e) => { if (e.key && e.key.endsWith("invest.rules")) { items = readItems(); refresh(); } });
      document.addEventListener("visibilitychange", () => { if (!document.hidden && Date.now() - lastOk > 60000) refresh(); });
      render(null);
      refresh();
    },
  });
})();
