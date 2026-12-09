// ─────────────────────────────────────────────────────────────
// invest.js — 투자 현황 페이지 (invest.html)
//   · 판정은 invest-logic.js(InvestLogic)가 하고, 이 파일은 데이터 읽기·저장과 화면 그리기만 합니다
//   · 보유 종목·평단·손절선 같은 개인 정보는 공개 코드에 넣지 않습니다
//       → '⚙ 규칙 설정'에서 입력, 브라우저와 내 동기화 서버(Cloudflare)에만 저장
//   · 저장 이름 (모두 기기 간 동기화 대상)
//       invest.rules   : 규칙 전체 (요구사항의 rules.json 역할)
//       invest.state   : 트레일링 고점, 신호 체크·메모, 점검 완료일 (요구사항의 state.json 역할)
//       invest.trades  : 매매 기록
//       invest.stoplog : 손절선 변경 이력
// ─────────────────────────────────────────────────────────────
(() => {
  const { h, $, $$, fmtNum, uid, keyOf, today, fmtDateTime } = App;
  const L = InvestLogic;
  // 매도 시그널 기준: 대시보드 포트폴리오와 같은 숫자 (config.js 의 portfolio)
  const SIG = Object.assign({ stopLevels: [-10, -20, -25], takeLevels: [30, 50, 100], rsiHot: 70 }, (typeof CONFIG !== "undefined" && CONFIG.portfolio) || {});

  // ── 기본 규칙 (개인 정보 없는 틀만. 보유 종목·원금·손절선은 비어 있음) ──
  const DEFAULT_RULES = {
    account: { fx: { symbol: "KRW=X" }, buy_fx: null }, // 투자원금은 보유 종목의 수량×평단 합산으로 자동 계산

    holdings: [],
    account_checkpoints: [
      { loss_pct: -25, title: "1단계 점검", level: "warn", action: "논리 신호 점검, 약화 시 메모리 비중 축소 검토" },
      { loss_pct: -35, title: "2단계 점검", level: "warn", action: "테마 합산 비중 상한 적용" },
      { loss_pct: -45, title: "3단계 점검", level: "violate", action: "사전에 정한 정리 계획 실행" },
      { loss_pct: -50, title: "감내 한도", level: "violate", action: "감내 한도 도달" },
    ],
    weight_limits: { themes: { "메모리": { max_pct: 50 } }, single_max_pct: 25, per_symbol: {} },
    price_cache_minutes: 5,
    notify: { enabled: false, email: false, telegram: false },
  };

  // ─────────────────────────────────────────────────────────────
  // 1. 저장소 읽기·쓰기
  // ─────────────────────────────────────────────────────────────
  const rules = () => {
    const saved = (Store.get("invest.rules", []) || []).find((x) => x.id === "rules");
    const r = Object.assign({}, DEFAULT_RULES, saved ? saved.data : {});
    return r;
  };
  const saveRules = (data) => Store.set("invest.rules", [{ id: "rules", data }]);
  const stateList = () => Store.get("invest.state", []) || [];
  const st = (id) => stateList().find((x) => x.id === id) || null;
  const setSt = (id, obj) => {
    const arr = stateList().filter((x) => x.id !== id);
    arr.push({ id, ...obj });
    Store.set("invest.state", arr);
  };
  const trades = () => Store.get("invest.trades", []) || [];
  const stoplog = () => Store.get("invest.stoplog", []) || [];
  const manual = () => Store.get("invest.manual", {}) || {}; // 시세 수동 입력 (이 기기에만)
  const todayKey = () => keyOf(today());

  // ── 숫자 표시 ──
  const won = (v) => (v == null ? "—" : fmtNum(Math.round(v), 0) + "원");
  const pct = (v, d = 1) => (v == null ? "—" : (v > 0 ? "+" : "") + fmtNum(v, d) + "%");
  const px = (v, cur) => (v == null ? "—" : cur === "KRW" ? fmtNum(v, 0) + "원" : "$" + fmtNum(v, 2));
  const LV_TEXT = { ok: "정상", caution: "주의", warn: "경고", violate: "위반", unknown: "판정 불가" };
  const chip = (lv, text) => h("span", { class: "iv-chip lv-" + lv, text: text || LV_TEXT[lv] });

  // ─────────────────────────────────────────────────────────────
  // 2. 시세 (야후 6개월 일봉, 장 중 1분·마감 5분 캐시, 실패 종목만 수동 입력)
  // ─────────────────────────────────────────────────────────────
  let market = { data: {}, fx: null, at: 0, err: "" };

  function parse(resp) {
    const m = resp.meta;
    const off = m.gmtoffset || 0;
    const cl = (resp.indicators && resp.indicators.quote && resp.indicators.quote[0].close) || [];
    const rows = (resp.timestamp || [])
      .map((t, i) => ({ date: new Date((t + off) * 1000).toISOString().slice(0, 10), close: cl[i] }))
      .filter((r) => typeof r.close === "number");
    const p = m.currentTradingPeriod || {};
    const now = Date.now() / 1000;
    const inWin = (w) => !!(w && now >= w.start && now < w.end);
    const open = inWin(p.regular);
    const localNow = new Date((now + off) * 1000);
    const localToday = localNow.toISOString().slice(0, 10);
    const confirmed = open ? rows.filter((r) => r.date < localToday) : rows; // 장 중이면 오늘 값은 아직 종가가 아님
    // 장 상태 (대시보드 주요 증시와 같은 기준)
    const wd = localNow.getUTCDay();
    const state = open ? "정규장" : inWin(p.pre) ? "장전" : inWin(p.post) ? "장후" : wd === 0 || wd === 6 ? "주말 휴장" : "장 마감·휴장";
    const time = (m.regularMarketTime || 0) * 1000;
    const price = m.regularMarketPrice;
    // 전일 종가: 마지막 일봉이 현재가와 같은 날이면 그 전날 종가, 아니면 마지막 종가
    const priceDay = new Date(((m.regularMarketTime || now) + off) * 1000).toISOString().slice(0, 10);
    const prevRow = rows.length && rows[rows.length - 1].date === priceDay ? rows[rows.length - 2] : rows[rows.length - 1];
    const prev = prevRow ? prevRow.close : null;
    const chgPct = prev ? (price / prev - 1) * 100 : typeof m.regularMarketChangePercent === "number" ? m.regularMarketChangePercent : null;
    return {
      price, open, active: open || inWin(p.pre) || inWin(p.post), state, closes: confirmed, series: rows.map((r) => r.close),
      lastClose: confirmed.length ? confirmed[confirmed.length - 1].close : null,
      chgPct, chg: prev ? price - prev : chgPct != null ? price - price / (1 + chgPct / 100) : null,
      quality: open || Date.now() - time < 30 * 60000 ? "지연 시세" : "종가", time, currency: m.currency,
    };
  }

  // 한국 6자리 코드(예: 005930)는 코스피(.KS)·코스닥(.KQ)을 모두 물어보고 시세가 있는 쪽을 씀
  const candidates = (sym) => (/^\d{6}$/.test(sym) ? [sym + ".KS", sym + ".KQ"] : [sym]);
  let resolved = Store.get("cache.invest.resolved", {}); // 보유 코드 → 실제 야후 코드
  const ysym = (sym) => resolved[sym] || candidates(sym)[0];

  async function loadPrices(force) {
    const r = rules();
    const syms = r.holdings.map((x) => x.symbol);
    const fxSym = (r.account.fx && r.account.fx.symbol) || "KRW=X";
    // 지난 달 주식 값 추정용: 지금은 없지만 최근 6개월 안에 거래한 종목
    const since = keyOf(new Date(Date.now() - 200 * 864e5));
    const gone = [...new Set(trades().filter((t) => t && t.v === 2 && t.date >= since).map((t) => t.symbol))].filter((x) => !syms.includes(x));
    const key = [...syms, ...gone.map((x) => "~" + x), fxSym].join(",");
    const cache = Store.get("cache.invest.prices", null);
    // 장이 열려 있으면 1분, 닫혀 있으면 규칙의 캐시 시간(기본 5분)
    const ttl = (cache && cache.active ? 1 : r.price_cache_minutes) * 60000;
    const fresh = cache && cache.key === key && cache.fxCloses && Date.now() - cache.at < ttl; // 예전 저장분(환율 이력 없음)은 새로 받음
    if (!force && fresh) { market = { data: cache.data, fx: cache.fx, fxCloses: cache.fxCloses || [], hist: cache.hist || {}, at: cache.at, err: "", active: cache.active }; return; }
    if (!syms.length) { market = { data: {}, fx: null, at: 0, err: "" }; return; }
    try {
      const ask = [...new Set([...syms.flatMap(candidates), ...gone, fxSym])];
      const raw = {};
      for (let i = 0; i < ask.length; i += 20) { // 한 번에 20개씩
        const url = "https://query1.finance.yahoo.com/v7/finance/spark?symbols=" + ask.slice(i, i + 20).map(encodeURIComponent).join(",") + "&range=6mo&interval=1d";
        const { text } = await App.fetchRelay(url);
        const j = JSON.parse(text);
        ((j.spark && j.spark.result) || []).forEach((x) => {
          try { const q = parse(x.response[0]); if (typeof q.price === "number") raw[x.symbol] = q; } catch { /* 이 종목만 실패 */ }
        });
      }
      const data = {};
      syms.forEach((s) => {
        const hit = candidates(s).find((c) => raw[c]);
        if (hit) { data[s] = raw[hit]; resolved[s] = hit; }
      });
      Store.set("cache.invest.resolved", resolved);
      const fx = raw[fxSym] ? raw[fxSym].price : null;
      const fxCloses = raw[fxSym] ? raw[fxSym].closes : [];
      const hist = Object.fromEntries(gone.filter((g) => raw[g]).map((g) => [g, raw[g].closes])); // 전량 매도 종목의 종가 이력
      const active = syms.some((s) => data[s] && data[s].active);
      market = { data, fx, fxCloses, hist, at: Date.now(), err: "", active };
      Store.set("cache.invest.prices", { key, at: market.at, data, fx, fxCloses, hist, active });
    } catch (e) {
      // 통째로 실패: 마지막으로 받은 값이 있으면 그걸 쓰고 '갱신 실패' 표시
      market = cache ? { data: cache.data, fx: cache.fx, fxCloses: cache.fxCloses || [], hist: cache.hist || {}, at: cache.at, err: e.message || "연결 오류" } : { data: {}, fx: null, fxCloses: [], hist: {}, at: 0, err: e.message || "연결 오류" };
    }
  }

  // ── 오늘의 추천 종목 (하루 한 번 계산해 저장, 보유 종목은 제외) ──
  //   후보 목록은 config.js 의 portfolio.picksKR · picksUS
  let picks = Store.get("cache.invest.picks", null);
  let picksBusy = false;
  async function loadPicks(force) {
    const P = CONFIG.portfolio || {}, KR = P.picksKR || [], US = P.picksUS || [];
    const day = keyOf(today());
    if (picksBusy || (!force && picks && picks.date === day)) return;
    picksBusy = true;
    try {
      const all = {};
      const ask = [...KR, ...US].map((x) => x[0]);
      for (let i = 0; i < ask.length; i += 20) {
        const url = "https://query1.finance.yahoo.com/v7/finance/spark?symbols=" + ask.slice(i, i + 20).map(encodeURIComponent).join(",") + "&range=6mo&interval=1d";
        const { text } = await App.fetchRelay(url);
        ((JSON.parse(text).spark || {}).result || []).forEach((x) => {
          try { const q = parse(x.response[0]); const ind = L.dashIndicators(q.series, q.price); if (ind) all[x.symbol] = { ...q, ...ind }; } catch { /* 이 종목만 건너뜀 */ }
        });
      }
      const bare = (s) => String(s).replace(/\.(KS|KQ)$/, "");
      const held = new Set(rules().holdings.map((x) => bare(x.symbol)));
      const best = (list) => list.filter(([sym]) => !held.has(bare(sym)))
        .map(([sym, name]) => ({ sym, name, q: all[sym], r: L.pickScore(all[sym], SIG.rsiHot) }))
        .filter((x) => x.r).sort((a, b) => b.r.score - a.r.score)[0] || null;
      const pick = (x) => x && { symbol: x.sym, name: x.name, price: x.q.price, currency: x.q.currency, chgPct: x.q.chgPct, why: x.r.why,
        stop: Math.max(x.q.sma60, x.q.price * (1 + SIG.stopLevels[0] / 100)) };
      picks = { date: day, at: Date.now(), kr: pick(best(KR)), us: pick(best(US)) };
      Store.set("cache.invest.picks", picks);
    } catch (e) {
      if (!picks) picks = { date: "", err: e.message || "연결 오류" };
    } finally { picksBusy = false; }
  }

  // 시세 + 수동 입력 합치기 → 판정에 쓸 가격표
  function priceTable() {
    const r = rules(), man = manual(), out = {};
    r.holdings.forEach((hd) => {
      const d = market.data[hd.symbol];
      if (d && typeof d.price === "number") out[hd.symbol] = { ...d, manual: false };
      else if (man[hd.symbol] > 0) out[hd.symbol] = { price: man[hd.symbol], lastClose: man[hd.symbol], open: false, closes: [], manual: true };
    });
    const fx = market.fx || (man.FX > 0 ? man.FX : null);
    return { prices: out, fx, fxManual: !market.fx && man.FX > 0 };
  }

  // 트레일링 고점 갱신 (내려가지 않음) — 실제 시세가 있을 때만
  function updateHighs(prices) {
    const r = rules();
    Object.entries(r.stop_rules || {}).forEach(([sym, rule]) => {
      if (rule.type !== "trailing" || !prices[sym] || prices[sym].manual) return;
      const old = st("high:" + sym);
      const nh = L.updateHigh(old ? old.value : null, prices[sym].closes, rule.base_date);
      if (nh != null && (!old || nh > old.value)) {
        const row = prices[sym].closes.filter((c) => c.close === nh).pop();
        setSt("high:" + sym, { value: nh, date: row ? row.date : todayKey() });
      }
    });
  }

  // ─────────────────────────────────────────────────────────────
  // 3. 전체 판정 (화면 여러 곳에서 같이 씀)
  // ─────────────────────────────────────────────────────────────
  // 투자원금 = 보유 종목의 수량 × 평단 합산 (달러 종목은 '달러 매수 환율', 비어 있으면 현재 환율로 원화 환산)
  function principalOf(r, fx) {
    const buyFx = Number(r.account.buy_fx) > 0 ? Number(r.account.buy_fx) : fx;
    let krw = 0, usd = 0;
    (r.holdings || []).forEach((x) => { if (x.currency === "KRW") krw += x.qty * x.avg_price; else usd += x.qty * x.avg_price; });
    return { krw, usd, fx: buyFx, fxFromRule: Number(r.account.buy_fx) > 0, total: usd && !buyFx ? null : krw + usd * (buyFx || 0) };
  }

  function evaluate() {
    const r = rules();
    const { prices, fx, fxManual } = priceTable();
    const pos = L.positions(r, prices, fx);
    const principal = principalOf(r, fx);
    r.account.principal_krw = principal.total || 0; // 아래 계산들이 같은 값을 쓰도록
    const acct = L.accountStatus(r.account.principal_krw, pos.total, r.account_checkpoints);
    const weights = L.weightChecks(pos, r.weight_limits || {});
    // 손절 판정 = 대시보드 포트폴리오와 같은 규칙·같은 숫자 (config.js portfolio)
    const stops = pos.list.map((x) => {
      const q = prices[x.symbol] || {};
      const ind = q.manual ? null : L.dashIndicators(q.series || (q.closes || []).map((c) => c.close), x.price);
      if (!ind) return { pos: x, sig: null, status: { level: "unknown", label: "판정 불가" }, lines: { violate: null }, dist: null, lossAt: null };
      const sig = L.dashSignal(x.avg_price, ind, SIG, (v) => px(v, x.currency), x.qty);
      const level = { sell: "violate", warn: "warn", hold: "ok" }[sig.lv];
      // 거리 계산은 아직 닿지 않은 다음 손절선 기준
      const line = sig.nextStop ? sig.nextStop.price : null;
      return { pos: x, sig, ind, status: { level, label: sig.label }, lines: { violate: line },
        dist: L.distancePct(line, x.price), lossAt: L.lossAtStop(line, x, fx) };
    });
    return { r, prices, fx, fxManual, pos, principal, acct, stops, weights };
  }

  // ─────────────────────────────────────────────────────────────
  // 4. 화면 그리기
  // ─────────────────────────────────────────────────────────────
  let E = null; // 마지막 판정 결과
  // ── 화면 구성 (한 페이지) ──
  //   ① 위: 핵심 숫자 4개 + 오늘 할 일(행동이 필요한 것만 한 줄씩)
  //   ② 보유 종목 표: 한 줄에 현재가·수익률·비중·판정·다음 단계, 누르면 이유·지표·그래프
  let openSym = null; // 펼쳐 둔 종목
  function renderAll() {
    E = evaluate();
    renderHeader();
    if (!E.r.holdings.length) renderEmpty();
    else { renderTop(); renderHoldings(); renderPicks(); }
    Pension.render($("#pensionBody"));
    RealEstate.render($("#reBody"));
    renderTotal();
  }

  function renderHeader() {
    const t = market.at ? `시세 ${fmtDateTime(market.at)} 기준 · ${market.active ? "장 중 1분마다 갱신" : E.r.price_cache_minutes + "분마다 갱신"}` : "시세 없음";
    $("#ivSub").textContent = market.err ? `⚠ 시세 갱신 실패 (${market.err}) · 마지막 ${market.at ? fmtDateTime(market.at) : "—"}` : t + " · 지연 시세";
    $("#ivSub").classList.toggle("err", !!market.err);
  }

  // 보유 종목이 없을 때 (처음 실행)
  function renderEmpty() {
    $("#ivHold").replaceChildren();
    $("#ivPicks").replaceChildren();
    $("#ivTop").replaceChildren(h("div", { class: "iv-box iv-empty" },
      h("h2", { text: "처음 오셨네요" }),
      h("p", { text: "보유 종목과 평단 같은 개인 정보는 공개 코드에 넣지 않고, 이 화면에서 한 번 입력하면 브라우저와 내 동기화 서버에만 저장됩니다." }),
      h("p", { class: "muted", text: "규칙 설정에서 보유 종목(이름·코드·수량·평단)을 입력하고 저장하면 바로 점검이 시작됩니다. 대시보드 포트폴리오에 넣은 종목도 여기와 같은 목록입니다." }),
      h("button", { class: "btn primary", type: "button", text: "⚙ 규칙 설정 열기", onclick: openRules }), " ",
      h("button", { class: "btn", type: "button", text: "＋ 새 종목 매수 기록", onclick: () => openTrade(null, "buy") })));
  }

  function openStock(sym) {
    openSym = sym; renderHoldings();
    const row = document.querySelector(`.iv-hrow[data-sym="${CSS.escape(sym)}"]`);
    if (row) row.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  // ── ① 핵심 숫자 + 오늘 할 일 ──
  const RANK = { violate: 3, warn: 2, caution: 1, ok: 0, unknown: 0 };
  function buildTodos() {
    const out = [];
    const ACTION = { "익절 검토": "일부 이익 확정 검토", "매도 검토": "반등 때 비중 축소", "주의": "20일선 아래 · 지켜보기" };
    if (!E.fx) out.push({ lv: "warn", title: "환율", tag: "없음", action: "아래 표에서 환율을 직접 입력", go: () => openStock(null) });
    E.pos.missing.forEach((s) => out.push({ lv: "warn", title: s, tag: "시세 없음", action: "현재가를 직접 입력", go: () => openStock(s) }));
    E.stops.filter((s) => RANK[s.status.level] > 0).forEach((s) => {
      const g = s.sig, x = s.pos;
      const act = g && g.sell != null ? `약 ${fmtNum(g.sell, g.sell % 1 ? 2 : 0)}주 ${/익절/.test(g.label) ? "익절" : "매도"}` : ACTION[s.status.label] || "";
      out.push({ lv: s.status.level, title: x.name, tag: s.status.label, action: act, go: () => openStock(x.symbol) });
    });
    if (E.acct.stage) out.push({ lv: E.acct.level, title: "계좌", tag: `${E.acct.stage.title} (${E.acct.stage.loss_pct}%)`, action: E.acct.stage.action, go: null });
    E.weights.filter((w) => w.level !== "ok").forEach((w) => out.push({ lv: w.level, title: w.title.replace("테마 합산 · ", "") + (w.symbol ? "" : " 합산"), tag: `비중 ${fmtNum(w.weight, 0)}% / 상한 ${w.level === "violate" ? w.max : w.warn}%`, action: w.sell ? `약 ${won(w.sell)} 줄이기` : "추가 매수 자제", go: w.symbol ? () => openStock(w.symbol) : null }));
    // 같은 대상은 한 줄로 합침 (가장 심각한 상태를 앞에)
    const byTitle = new Map();
    out.forEach((t) => {
      const g = byTitle.get(t.title);
      if (!g) { byTitle.set(t.title, { ...t, tags: [[t.lv, t.tag]], actions: [t.action].filter(Boolean) }); return; }
      g.tags.push([t.lv, t.tag]); if (t.action) g.actions.push(t.action);
      if (RANK[t.lv] > RANK[g.lv]) g.lv = t.lv;
      if (!g.go) g.go = t.go;
    });
    return [...byTitle.values()].map((g) => ({ ...g, tags: g.tags.sort((a, b) => RANK[b[0]] - RANK[a[0]]), action: g.actions.join(" · ") }))
      .sort((a, b) => RANK[b.lv] - RANK[a.lv]);
  }
  function renderTop() {
    const { pos, acct, r, principal } = E;
    const pl = pos.total - r.account.principal_krw;
    const todos = buildTodos();
    const nV = todos.filter((t) => t.lv === "violate").length, nW = todos.length - nV;
    const top = $("#ivTop");
    top.replaceChildren();
    top.append(h("div", { class: "iv-cards" },
      card("평가금액", won(pos.total), `${pos.list.length}종목${pos.missing.length ? ` · 시세 없는 ${pos.missing.length}종목 제외` : ""}`),
      card("평가손익", `${pl >= 0 ? "+" : ""}${won(pl)}`, `${pct(acct.lossPct, 2)} · 투자원금 ${principal.total == null ? "환율 필요" : won(principal.total)}`, null, updown(pl)),
      card("계좌 단계", acct.stage ? `${acct.stage.title} (${acct.stage.loss_pct}%)` : "정상", acct.next ? `다음 ${acct.next.title}(${acct.next.loss_pct}%)까지 ${pct(acct.next.extraDropPct)}` : "모든 점검선 도달", acct.stage ? acct.level : "ok"),
      card("오늘 할 일", todos.length ? `${todos.length}건` : "없음", todos.length ? `위반 ${nV} · 경고 ${nW}` : "규칙대로 보유", nV ? "violate" : nW ? "warn" : "ok")));
    const box = Pension.todoBox("stock", "오늘 할 일 · 주식", nV, nW);
    if (!todos.length) box.append(h("p", { class: "muted", text: "✓ 행동이 필요한 항목이 없습니다. 규칙대로 보유합니다." }));
    else box.append(h("ul", null, todos.map((t) => h("li", null,
      h(t.go ? "button" : "div", t.go ? { class: "iv-todo-row", type: "button", onclick: t.go } : { class: "iv-todo-row static" },
        h("span", { class: "iv-todo-tags" }, t.tags.map(([lv, tag]) => chip(lv, tag))), h("b", { text: t.title }), h("span", { class: "iv-todo-act", text: t.action }),
        h("span", { class: "iv-chev", "aria-hidden": "true", text: t.go ? "›" : "" }))))));
    top.append(box);
  }

  // ── ② 보유 종목 표 ──
  function renderHoldings() {
    const { pos, stops, fx, fxManual } = E;
    const wrap = $("#ivHold");
    wrap.replaceChildren();
    const head = h("div", { class: "iv-hline iv-hheadrow", "aria-hidden": "true" },
      h("div", { class: "iv-hhead" }, ["종목", "현재가", "수익률", "비중", "판정", "다음 단계", ""].map((t, i) => h("span", { class: "c" + i, text: t }))),
      h("span", { class: "iv-gcol", text: "그래프" }));
    const list = h("div", { class: "iv-hlist", role: "list" }, head);
    pos.list.forEach((x) => {
      const s = stops.find((y) => y.pos.symbol === x.symbol) || {};
      const g = s.sig, q = E.prices[x.symbol];
      const plAmt = x.value != null && x.cost != null ? x.value - x.cost : null;
      const open = openSym === x.symbol;
      const toPct = (price) => (price && x.price ? (price / x.price - 1) * 100 : null);
      const next = g ? [
        g.nextStop ? h("small", { class: "down", text: `▼ ${g.nextStop.n}차 손절까지 ${fmtNum(toPct(g.nextStop.price), 1)}%` }) : h("small", { class: "muted", text: "손절 단계 모두 도달" }),
        g.nextTake ? h("small", { class: "up", text: `▲ ${g.nextTake.n}차 익절까지 +${fmtNum(toPct(g.nextTake.price), 1)}%` }) : h("small", { class: "muted", text: "익절 단계 모두 도달" }),
      ] : [h("small", { class: "muted", text: "—" })];
      const price = !q ? manualInput(x.symbol, x.currency)
        : [h("b", { text: px(x.price, x.currency) }), q.chgPct != null ? h("small", { class: updown(q.chgPct), text: `${q.chgPct > 0 ? "▲" : q.chgPct < 0 ? "▼" : ""} ${fmtNum(Math.abs(q.chgPct), 2)}%${q.manual ? " (수동)" : ""}` }) : h("small", { class: "muted", text: q.manual ? "수동 입력" : "" })];
      const row = h("div", { class: "iv-hrow" + (open ? " open" : "") + " lv-" + (s.status ? s.status.level : "unknown"), role: "listitem", "data-sym": x.symbol },
        h("div", { class: "iv-hline" },
        h("button", { class: "iv-hmain", type: "button", "aria-expanded": String(open), onclick: () => { openSym = open ? null : x.symbol; renderHoldings(); } },
          h("span", { class: "c0" }, h("b", { text: x.name }), h("small", { class: "muted", text: `${x.symbol} · ${fmtNum(x.qty, x.qty % 1 ? 2 : 0)}주` })),
          h("span", { class: "c1" }, ...[].concat(price)),
          h("span", { class: "c2" }, h("b", { class: updown(x.plPct), text: pct(x.plPct, 1) }), h("small", { class: updown(plAmt), text: plAmt == null ? "" : `${plAmt > 0 ? "+" : ""}${won(plAmt)}` })),
          h("span", { class: "c3" }, h("b", { text: x.weight == null ? "—" : fmtNum(x.weight, 1) + "%" })),
          h("span", { class: "c4" }, s.status ? chip(s.status.level, s.status.label) : null),
          h("span", { class: "c5" }, ...next),
          h("span", { class: "c6 iv-chev", "aria-hidden": "true", text: open ? "⌃" : "⌄" })),
        h("span", { class: "iv-gcol" }, h("button", { class: "tool-btn", type: "button", title: `${x.name} 가격 그래프`, text: "📈", onclick: () => openChart(x) }))));
      if (open) {
        const i = s.ind || {};
        row.append(h("div", { class: "iv-hdetail" },
          g ? h("p", { class: "iv-why", text: g.why }) : h("p", { class: "muted", text: "시세 이력이 부족해 판정하지 않습니다." }),
          h("div", { class: "iv-facts" },
            fact("평단", px(x.avg_price, x.currency)),
            fact("평가금액", won(x.value)),
            fact("20일선", px(i.sma20, x.currency)),
            fact("60일선", px(i.sma60, x.currency)),
            fact("RSI(14)", i.rsi == null ? "—" : fmtNum(i.rsi, 0)),
            g && g.nextStop ? fact(`${g.nextStop.n}차 손절선`, `${px(g.nextStop.price, x.currency)} (${g.nextStop.lv}%)`) : null,
            g && g.nextTake ? fact(`${g.nextTake.n}차 익절선`, `${px(g.nextTake.price, x.currency)} (+${g.nextTake.lv}%)`) : null,
            g && g.sell != null ? fact("이번 단계 수량", `약 ${fmtNum(g.sell, g.sell % 1 ? 2 : 0)}주`) : null),
          h("div", { class: "iv-trade-btns" }, // 체결 내용을 적으면 수량·평단을 다시 계산
            h("button", { class: "btn", type: "button", text: "＋ 매수", onclick: () => openTrade(x.symbol, "buy") }),
            h("button", { class: "btn", type: "button", text: "− 매도", onclick: () => openTrade(x.symbol, "sell") }))));
      }
      list.append(row);
    });
    wrap.append(h("div", { class: "iv-box" },
      h("div", { class: "iv-box-head" }, h("h3", { text: "보유 종목" }), h("small", { class: "muted", text: "줄을 누르면 이유·지표·매수/매도, 📈는 가격 그래프" }),
        h("button", { class: "tool-btn", type: "button", text: "＋ 새 종목 매수", onclick: () => openTrade(null, "buy") })),
      list,
      h("p", { class: "muted small" }, fx ? `환율 ${fmtNum(fx, 2)}원${fxManual ? " (수동 입력)" : ""} 기준 원화 환산` : "환율을 불러오지 못했습니다: ", fx ? null : manualInput("FX", "KRW", "환율(원)"))),
      tradeBox(), taxBox());
  }
  // ── 매수/매도 기록 (체결 내용을 적으면 보유 수량·평단을 다시 계산) ──
  //   매수: 평단 = (기존 수량×평단 + 산 수량×가격) ÷ 합계 수량 / 매도: 평단 그대로, 확정 손익 = (판 가격 − 평단) × 판 수량
  const tradeList = () => trades().filter((t) => t && t.v === 2).sort((a, b) => (a.date === b.date ? a.at - b.at : a.date < b.date ? -1 : 1));
  const r6 = (v) => Math.round(v * 1e6) / 1e6;
  function applyTrade(hd, side, qty, price) {
    const q0 = hd ? hd.qty : 0, a0 = hd ? hd.avg_price : 0;
    if (side === "buy") { const q = r6(q0 + qty); return { qty: q, avg: r6((q0 * a0 + qty * price) / q), realized: null }; }
    return { qty: r6(q0 - qty), avg: a0, realized: (price - a0) * qty };
  }
  function openTrade(sym, side0) {
    const r = rules(), hd0 = sym ? r.holdings.find((x) => x.symbol === sym) : null;
    const F = { side: side0, date: todayKey(), name: "", symbol: "", currency: "KRW" };
    const qIn = numInput("", { placeholder: "수량" }), pIn = numInput("", { placeholder: "체결 가격" });
    const dIn = h("input", { type: "date", value: F.date, "aria-label": "날짜" });
    const msg = h("p", { class: "small iv-trade-prev" });
    const lab = (t, el) => h("label", { class: "iv-f" }, h("small", { text: t }), el);
    const cur = () => (hd0 ? hd0.currency : F.currency);
    const target = () => hd0 || r.holdings.find((x) => x.symbol === F.symbol.trim().toUpperCase()) || null; // 새 종목인데 이미 가진 코드면 그 종목에 더함
    const read = () => ({ qty: Number(unc(qIn.value)), price: Number(unc(pIn.value)) });
    const check = () => {
      const { qty, price } = read(), hd = target();
      if (!hd0 && (!F.name.trim() || !F.symbol.trim())) return "종목 이름과 시세 코드를 넣으세요";
      if (!(qty > 0) || !(price > 0)) return "수량과 가격을 넣으세요";
      if (F.side === "sell" && (!hd || qty > hd.qty + 1e-9)) return `보유 수량(${hd ? fmtNum(hd.qty, hd.qty % 1 ? 2 : 0) : 0}주)보다 많이 팔 수 없습니다`;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dIn.value)) return "날짜를 확인하세요";
      return "";
    };
    const preview = () => {
      const err = check(), hd = target(), c = hd ? hd.currency : cur();
      if (err) { msg.textContent = err; msg.className = "small iv-trade-prev muted"; return; }
      const { qty, price } = read(), res = applyTrade(hd, F.side, qty, price), q0 = hd ? hd.qty : 0, nq = (v) => fmtNum(v, v % 1 ? 2 : 0);
      msg.className = "small iv-trade-prev";
      msg.textContent = F.side === "buy"
        ? `${nq(q0)}주 → ${nq(res.qty)}주 · 평단 ${hd ? px(hd.avg_price, c) : "—"} → ${px(res.avg, c)}`
        : `${nq(q0)}주 → ${nq(res.qty)}주${res.qty <= 0 ? " (전량 매도: 보유 종목에서 빠짐)" : ""} · 평단 ${px(hd.avg_price, c)} 그대로 · 확정 손익 ${res.realized >= 0 ? "+" : "−"}${px(Math.abs(res.realized), c)}`;
    };
    [qIn, pIn, dIn].forEach((el) => el.addEventListener("input", preview));
    const sideSel = h("select", { "aria-label": "구분" }, [["buy", "매수"], ["sell", "매도"]].map(([v, t]) => h("option", { value: v, text: t, selected: v === F.side })));
    sideSel.onchange = () => { F.side = sideSel.value; preview(); };
    const newFields = hd0 ? [] : [
      lab("종목 이름", (() => { const i = h("input", { type: "text", placeholder: "예: 엔비디아" }); i.oninput = () => { F.name = i.value; preview(); }; return i; })()),
      lab("시세 코드", (() => { const i = h("input", { type: "text", placeholder: "예: NVDA, 005930.KS" }); i.oninput = () => { F.symbol = i.value; preview(); }; return i; })()),
      lab("통화", (() => { const i = h("select", null, [["KRW", "원 (한국)"], ["USD", "달러 (미국)"]].map(([v, t]) => h("option", { value: v, text: t }))); i.onchange = () => { F.currency = i.value; preview(); }; return i; })())];
    const save = () => {
      const err = check(); if (err) { App.toast(err); return; }
      const { qty, price } = read(), R = rules(), hs = R.holdings.map((x) => ({ ...x }));
      const sym1 = hd0 ? hd0.symbol : F.symbol.trim().toUpperCase();
      let hd = hs.find((x) => x.symbol === sym1);
      const before = hd ? { ...hd } : null, res = applyTrade(hd, F.side, qty, price);
      if (F.side === "sell" && res.qty <= 0 && !window.confirm(`${hd.name} ${fmtNum(qty, qty % 1 ? 2 : 0)}주 전량 매도로 기록할까요?\n보유 종목에서 빠지고 거래 기록에는 남습니다.`)) return;
      if (!hd) { hd = { name: F.name.trim(), symbol: sym1, qty: res.qty, avg_price: res.avg, currency: F.currency, theme: null, buy_date: dIn.value }; hs.push(hd); }
      else { hd.qty = res.qty; hd.avg_price = res.avg; }
      saveRules({ ...R, holdings: hs.filter((x) => x.qty > 0) });
      Store.set("invest.trades", [...trades(), { id: uid(), v: 2, at: Date.now(), date: dIn.value, symbol: sym1, name: hd.name, currency: hd.currency, side: F.side, qty, price,
        fx: hd.currency === "USD" ? E.fx || null : null, before, after: { qty: res.qty, avg_price: res.avg }, realized: res.realized }]);
      App.closeModal(); App.toast(`${hd.name} ${F.side === "buy" ? "매수" : "매도"} 기록됨`);
      tradeOpen = true; refresh(true);
    };
    const body = h("div", { class: "iv-rules" },
      hd0 ? h("p", { class: "small muted", text: `지금 ${fmtNum(hd0.qty, hd0.qty % 1 ? 2 : 0)}주 · 평단 ${px(hd0.avg_price, hd0.currency)}` }) : h("p", { class: "small muted", text: "처음 사는 종목입니다. 시세 코드는 야후 파이낸스 기준(한국 주식은 뒤에 .KS 또는 .KQ)입니다." }),
      h("div", { class: "iv-frow" }, ...newFields),
      h("div", { class: "iv-frow" }, hd0 ? lab("구분", sideSel) : null, lab("날짜", dIn), lab("수량 (주)", qIn), lab(`체결 가격 (${hd0 ? (hd0.currency === "KRW" ? "원" : "달러") : "원 또는 달러"})`, pIn)),
      msg,
      h("p", { class: "small muted", text: "수수료까지 반영하려면 증권사 앱의 '정산 단가'(수수료 포함 가격)를 넣으세요." }),
      h("div", { class: "iv-actions" }, h("button", { class: "btn primary", type: "button", text: "기록", onclick: save }), h("button", { class: "btn", type: "button", text: "취소", onclick: App.closeModal })));
    preview();
    App.openModal(hd0 ? `${hd0.name} 매수/매도 기록` : "새 종목 매수 기록", body, { noFocus: true });
  }
  // 가장 최근 기록 되돌리기: 그 거래 전 수량·평단으로
  function undoTrade(t) {
    const R = rules(), now = R.holdings.find((x) => x.symbol === t.symbol);
    const same = t.after.qty <= 0 ? !now : now && Math.abs(now.qty - t.after.qty) < 1e-6 && Math.abs(now.avg_price - t.after.avg_price) < 1e-6;
    if (!window.confirm(`${t.date} ${t.name} ${t.side === "buy" ? "매수" : "매도"} ${fmtNum(t.qty, t.qty % 1 ? 2 : 0)}주 기록을 되돌릴까요?\n${t.before ? `${fmtNum(t.before.qty, t.before.qty % 1 ? 2 : 0)}주 · 평단 ${px(t.before.avg_price, t.currency)}로 돌아갑니다.` : "보유 종목에서 빠집니다."}${same ? "" : "\n\n⚠ 그 뒤에 설정에서 수량·평단을 고친 적이 있어 그 변경도 함께 없어집니다."}`)) return;
    let hs = R.holdings.filter((x) => x.symbol !== t.symbol);
    if (t.before) { const i = R.holdings.findIndex((x) => x.symbol === t.symbol); hs.splice(i < 0 ? hs.length : i, 0, { ...t.before }); }
    saveRules({ ...R, holdings: hs });
    Store.set("invest.trades", trades().filter((x) => x.id !== t.id));
    App.toast("되돌렸습니다"); refresh(true);
  }
  // 해외주식 양도세 추정 (올해): (해외 확정 손익 합계 − 기본공제 250만원) × 22% (양도세 20% + 지방소득세 2%)
  const OVERSEAS_DED = 2500000, OVERSEAS_RATE = 0.22;
  function taxBox() {
    const y = String(new Date().getFullYear()), fx = E.fx || null;
    const sells = tradeList().filter((t) => t.currency === "USD" && t.side === "sell" && t.date.startsWith(y));
    const usdPos = E.pos.list.filter((x) => x.currency === "USD");
    if (!sells.length && !usdPos.length) return null;
    const real = sells.reduce((a, t) => a + t.realized * (t.fx || fx || 0), 0);
    const base = Math.max(0, real - OVERSEAS_DED), tax = base * OVERSEAS_RATE, left = Math.max(0, OVERSEAS_DED - Math.max(0, real));
    const unreal = usdPos.reduce((a, x) => a + (x.value != null && x.cost != null ? x.value - x.cost : 0), 0);
    const sg = (v) => `${v >= 0 ? "+" : "−"}${won(Math.abs(v))}`;
    return h("div", { class: "iv-box" },
      h("div", { class: "iv-box-head" }, h("h3", { text: `해외주식 양도세 (${y}년 추정)` }), h("small", { class: "muted", text: `다음 해 5월 확정신고 · 이익−손실 합산 후 기본공제 250만원, 세율 22%` })),
      h("div", { class: "iv-facts" },
        fact(`${y}년 해외 확정 손익`, sells.length ? sg(real) : "매도 없음"),
        fact("남은 기본공제", `${won(left)} / 250만원`),
        fact("과세표준", won(base)),
        fact("예상 세금", tax ? won(tax) : "0원"),
        fact("보유 중 해외 평가손익", sg(unreal))),
      h("p", { class: "small muted", text: (left > 0 && unreal > 0 ? `올해 안에 해외주식 이익을 약 ${won(Math.min(left, unreal))}까지는 세금 없이 실현할 수 있습니다. ` : "")
        + (real < 0 && unreal > 0 ? `올해 확정 손실 ${won(-real)}이 있어 그만큼 이익을 더 실현해도 세금이 늘지 않습니다. ` : "")
        + "참고용 추정입니다. 실제 세금은 매수일·매도일 환율로 각각 원화 환산하고 수수료를 빼서 계산합니다. 국내 상장주식(소액주주)은 양도세가 없습니다." }));
  }
  // 💾 백업: 메인 대시보드와 같은 백업 파일 (주식·퇴직연금·부동산·거래 기록 + 할 일·링크 등 전부)
  function openBackup() {
    App.openModal("💾 백업 · 복원", h("div", null,
      h("p", { class: "small", text: "주식·퇴직연금·부동산·거래 기록과 대시보드의 할 일·링크 등 모든 기록을 파일 하나로 내 PC에 저장합니다. 동기화 서버와 별개인 보관용이니 한 달에 한 번쯤 내려받아 두세요." }),
      h("p", { class: "small muted", text: App.lastBackupText() }),
      h("div", { class: "iv-actions" },
        h("button", { class: "btn primary", type: "button", text: "백업 파일 내려받기", onclick: () => { App.downloadBackup(); App.closeModal(); } }),
        h("button", { class: "btn", type: "button", text: "백업 파일로 복원", onclick: App.restoreBackup })),
      h("p", { class: "small muted", text: "복원하면 지금 데이터가 파일 내용으로 바뀌고, 동기화가 켜져 있으면 다른 기기에도 전해집니다. 동기화 비밀번호는 파일에 넣지 않습니다." })), { noFocus: true });
  }
  let tradeOpen = false;
  function tradeBox() {
    const list = tradeList(), last = list.reduce((a, t) => (!a || t.at > a.at ? t : a), null);
    const y = String(new Date().getFullYear()), real = list.filter((t) => t.side === "sell" && t.date.startsWith(y));
    const realKrw = real.reduce((a, t) => a + (t.currency === "KRW" ? t.realized : t.fx ? t.realized * t.fx : 0), 0);
    const box = h("div", { class: "iv-box" });
    box.append(h("button", { class: "iv-box-head re-fold", type: "button", "aria-expanded": String(tradeOpen), onclick: () => { tradeOpen = !tradeOpen; box.replaceWith(tradeBox()); } },
      h("h3", { text: `거래 기록 (${list.length}건)` }),
      h("small", { class: "muted", text: `${real.length ? `${y}년 매도 확정 손익 ${realKrw >= 0 ? "+" : "−"}${won(Math.abs(realKrw))} · ` : ""}${tradeOpen ? "접기 ▴" : "보기 ▾"}` })));
    if (!tradeOpen) return box;
    if (!list.length) { box.append(h("p", { class: "muted small", text: "아직 기록이 없습니다. 종목 줄을 펼쳐 [＋ 매수]·[− 매도]를 누르거나, 위 [＋ 새 종목 매수]를 누르세요." })); return box; }
    box.append(h("div", { class: "iv-scroll" }, h("table", { class: "iv-table" },
      h("thead", null, h("tr", null, ["날짜", "종목", "구분", "수량", "체결 가격", "거래 후", "확정 손익", ""].map((t, i) => h("th", { class: i > 2 && i < 7 ? "num" : "", text: t })))),
      h("tbody", null, list.slice().reverse().map((t) => h("tr", null,
        h("td", { text: t.date.slice(2).replace(/-/g, ".") }),
        h("td", null, h("b", { text: t.name })),
        h("td", null, h("span", { class: t.side === "buy" ? "up" : "down", text: t.side === "buy" ? "매수" : "매도" })),
        h("td", { class: "num", text: fmtNum(t.qty, t.qty % 1 ? 2 : 0) + "주" }),
        h("td", { class: "num", text: px(t.price, t.currency) }),
        h("td", { class: "num" }, t.after.qty > 0 ? [h("span", { text: `${fmtNum(t.after.qty, t.after.qty % 1 ? 2 : 0)}주` }), h("br"), h("small", { class: "muted", text: `평단 ${px(t.after.avg_price, t.currency)}` })] : h("span", { class: "muted", text: "전량 매도" })),
        h("td", { class: "num" }, t.realized == null ? h("span", { class: "muted", text: "—" }) : h("span", { class: updown(t.realized), text: `${t.realized >= 0 ? "+" : "−"}${px(Math.abs(t.realized), t.currency)}` })),
        h("td", null, t === last ? h("button", { class: "link-btn small", type: "button", text: "되돌리기", onclick: () => undoTrade(t) }) : null)))))));
    return box;
  }

  // ── 통합 요약 탭: 주식 + 퇴직연금 (규칙·판정은 섞지 않고 나란히 보여 줌) ──
  function zoneOf() { return Store.get("invest.zone", "total"); }
  function showZone(z) {
    Store.set("invest.zone", z);
    $$(".iv-tab").forEach((b) => b.classList.toggle("active", b.dataset.zone === z));
    $$(".iv-zone").forEach((p) => p.classList.toggle("hidden", p.id !== "zone-" + z));
    $("#ivRulesBtn").textContent = z === "pension" ? "⚙ 퇴직연금 설정" : z === "realestate" ? "⚙ 부동산 설정" : "⚙ 주식 설정";
  }
  function renderTotal() {
    const P = Pension.evaluate(), R = RealEstate.evaluate();
    const hasS = E.r.holdings.length > 0, hasP = P.prods.length > 0, hasR = R.items.length > 0;
    const sTodos = hasS ? buildTodos() : [];
    const sV = sTodos.filter((t) => t.lv === "violate").length, sW = sTodos.length - sV;
    const sVal = hasS ? E.pos.total : 0, sPrin = hasS ? E.principal.total || 0 : 0, sPl = sVal - sPrin;
    const pVal = P.cls.total, pPl = pVal - P.cls.principal;
    const rVal = R.total.equity, rPl = R.total.pl; // 부동산은 순자산(시세 − 대출 − 보증금)
    const total = sVal + pVal + rVal;
    const lvOf = (v, w) => (v ? "violate" : w ? "warn" : "ok");
    // 탭 버튼에 위반·경고 수
    const badge = (z, v, w) => { const b = document.querySelector(`.iv-tab[data-zone="${z}"] .iv-tab-n`); if (b) { b.textContent = v + w ? String(v + w) : ""; b.className = "iv-tab-n lv-" + lvOf(v, w); } };
    badge("stock", sV, sW); badge("pension", P.nV, P.nW); badge("realestate", R.nV, R.nW); badge("total", sV + P.nV + R.nV, sW + P.nW + R.nW);

    const el = $("#totalBody");
    el.replaceChildren();
    if (!hasS && !hasP && !hasR) { el.append(h("p", { class: "muted iv-box", text: "주식·퇴직연금·부동산 탭에서 보유 내역을 입력하면 합산해서 보여 줍니다." })); return; }
    const zcard = (label, val, pl, prin, v, w) => h("div", { class: "iv-card lv-" + lvOf(v, w) },
      h("small", { class: "muted", text: label }), h("b", { text: won(val) }),
      h("small", null, h("span", { class: updown(pl), text: `${pl >= 0 ? "+" : ""}${won(pl)} (${pct(prin ? (pl / prin) * 100 : null, 2)})` }), ` · 위반 ${v} · 경고 ${w}`));
    el.append(h("div", { class: "iv-cards" },
      card("총 자산", won(total), `주식 ${total ? fmtNum((sVal / total) * 100, 0) : 0}% · 퇴직연금 ${total ? fmtNum((pVal / total) * 100, 0) : 0}%${hasR ? ` · 부동산 ${fmtNum((rVal / total) * 100, 0)}%` : ""}`),
      zcard("주식", sVal, sPl, sPrin, sV, sW),
      zcard(`퇴직연금${P.liveCount ? " (실시간 추정)" : P.p.as_of ? ` (${P.p.as_of} 기준)` : ""}`, pVal, pPl, P.cls.principal, P.nV, P.nW),
      hasR ? h("div", { class: "iv-card lv-" + lvOf(R.nV, R.nW) }, h("small", { class: "muted", text: "부동산 (순자산)" }), h("b", { text: won(rVal) }),
        h("small", null, h("span", { class: updown(rPl), text: `${rPl >= 0 ? "+" : ""}${won(rPl)}` }), ` · 경고 ${R.nW}`)) : null,
      P.kpi ? card(`퇴직연금 목표${P.kpi.age ? ` (${P.kpi.age}세)` : ""}`, `${fmtNum(P.kpi.pct, 1)}%`, `${won(pVal)} / ${won(P.kpi.goal)}`)
        : card("총 손익", `${sPl + pPl >= 0 ? "+" : ""}${won(sPl + pPl)}`, "주식 + 퇴직연금", null, updown(sPl + pPl))));
    // 두 구역의 할 일을 합친 목록 (구역 표시, 누르면 그 탭으로)
    const all = [
      ...sTodos.map((t) => ({ ...t, zone: "stock", tags: t.tags })),
      ...P.alerts.map((t) => ({ ...t, zone: "pension", tags: [[t.lv, t.tag]] })),
      ...R.alerts.map((t) => ({ ...t, zone: "realestate", tags: [[t.lv, t.tag]] })),
    ].sort((a, b) => (RANK[b.lv] || 0) - (RANK[a.lv] || 0));
    const todo = Pension.todoBox("total", "오늘 할 일 · 전체", all.filter((t) => t.lv === "violate").length, all.filter((t) => t.lv !== "violate").length);
    if (!all.length) todo.append(h("p", { class: "muted", text: "✓ 주식·퇴직연금 모두 규칙대로 유지 중입니다." }));
    else todo.append(h("ul", null, all.map((t) => h("li", null,
      h("button", { class: "iv-todo-row", type: "button", onclick: () => { showZone(t.zone); if (t.zone === "stock" && t.go) t.go(); else window.scrollTo({ top: 0, behavior: "smooth" }); } },
        h("span", { class: "iv-todo-tags" }, h("span", { class: "iv-zone-tag " + t.zone, text: t.zone === "stock" ? "주식" : t.zone === "realestate" ? "부동산" : "연금" }), t.tags.map(([lv, tag]) => chip(lv, tag))),
        h("b", { text: t.title }), h("span", { class: "iv-todo-act", text: t.action }), h("span", { class: "iv-chev", "aria-hidden": "true", text: "›" }))))));
    el.append(h("div", { class: "iv-grid2" }, todo,
      h("div", { class: "iv-box" }, h("h3", { text: "구역별 비중" }), Pension.donut([{ name: "주식", value: sVal }, { name: "퇴직연금", value: pVal }, ...(hasR ? [{ name: "부동산(순자산)", value: Math.max(rVal, 0) }] : [])]),
        h("p", { class: "muted small", text: "주식은 손절·익절·비중 규칙, 퇴직연금은 리밸런싱·위험자산 한도, 부동산은 시세 갱신·대출·보증금으로 따로 판정합니다." }))));
    // 전체 자산 월별 기록: 시세가 다 들어왔을 때만 이번 달 값을 남김(3시간 간격으로 덮어씀 → 그달 마지막으로 본 값 = 월말 값)
    const okS = !hasS || (market.at && E.fx && !E.pos.missing.length), okP = !hasP || pVal > 0;
    if (okS && okP) saveTotalMonth(hasS ? sVal : 0, hasP ? pVal : 0, hasR ? rVal : 0);
    el.append(totalMonthBox(hasS, hasP, hasR));
  }
  // ── 전체 자산 월별 추이 ──
  //   이번 달부터: 화면을 열면 자동 기록("tm:YYYY-MM")
  //   그 전 달: 퇴직연금 월말 기록(pm:) · 부동산 월별 기록(rm:)으로 채우고, 주식은 기록이 없어 '—'
  function saveTotalMonth(sv, pv, rv) {
    const id = "tm:" + todayKey().slice(0, 7), old = st(id);
    if (old && Date.now() - (old.at || 0) < 3 * 36e5) return;
    setSt(id, { stock: Math.round(sv), pension: Math.round(pv), re: Math.round(rv), at: Date.now() });
  }
  // 지난 달 말 주식 평가금액 추정: 지금 수량에서 그 뒤 거래를 되돌린 수량 × 그달 마지막 거래일 종가 (달러는 그날 환율)
  //   종가 이력(최근 6개월)이 없으면 null
  function stockAtMonthEnd(month) {
    if (!market.at) return null;
    const end = keyOf(new Date(+month.slice(0, 4), +month.slice(5, 7), 0)); // 그달 말일
    const lastOn = (rows) => { const r = (rows || []).filter((x) => x.date <= end); return r.length ? r[r.length - 1] : null; };
    const fxRow = lastOn(market.fxCloses);
    const tl = trades().filter((t) => t && t.v === 2 && t.date > end);
    const pos = new Map();
    E.r.holdings.forEach((x) => pos.set(x.symbol, { qty: x.qty, currency: x.currency, rows: market.data[x.symbol] && market.data[x.symbol].closes }));
    tl.forEach((t) => {
      if (!pos.has(t.symbol)) pos.set(t.symbol, { qty: 0, currency: t.currency, rows: market.hist && market.hist[t.symbol] });
      pos.get(t.symbol).qty += t.side === "buy" ? -t.qty : t.qty; // 그 뒤에 산 건 빼고, 판 건 되돌림
    });
    let sum = 0;
    for (const [, x] of pos) {
      if (x.qty <= 1e-9) continue;
      const c = lastOn(x.rows);
      if (!c || (c.date.slice(0, 7) !== month && c.date < end.slice(0, 8) + "01")) return null; // 그달 종가 없음 (6개월보다 오래됨)
      if (x.currency === "USD" && !fxRow) return null;
      sum += x.qty * c.close * (x.currency === "USD" ? fxRow.close : 1);
    }
    return sum;
  }
  // 지난 달 말 부동산 순자산 추정 (월별 기록이 없을 때): 그달 말에 이미 갖고 있던(살던) 집만, 지금 순자산 기준
  function reAtMonthEnd(month) {
    const end = keyOf(new Date(+month.slice(0, 4), +month.slice(5, 7), 0));
    const list = RealEstate.evaluate().items.filter((x) => !(x.buy_date && x.buy_date > end) && !(x.tenant && x.lease_start && x.lease_start > end));
    return list.length ? list.reduce((a, x) => a + (x.equity || 0), 0) : null;
  }
  function totalMonths(hasS, hasP, hasR) {
    const all = stateList(), by = {};
    const get = (m) => (by[m] = by[m] || { month: m });
    all.forEach((x) => {
      const k = /^(tm|pm|rm):(\d{4}-\d{2})$/.exec(x.id || "");
      if (!k) return;
      const r = get(k[2]);
      if (k[1] === "tm") r.tm = x; else if (k[1] === "pm") r.pm = x.value; else r.rm = x.equity;
    });
    return Object.values(by).sort((a, b) => (a.month < b.month ? -1 : 1)).map((r) => {
      const est = !r.tm && hasS ? stockAtMonthEnd(r.month) : null;
      const estRe = !r.tm && r.rm == null && hasR ? reAtMonthEnd(r.month) : null;
      const stock = r.tm ? r.tm.stock : est, pension = r.tm ? r.tm.pension : r.pm ?? null, re = r.tm ? r.tm.re : r.rm ?? estRe;
      const parts = [hasS ? stock : 0, hasP ? pension : 0, hasR ? re : 0];
      return { month: r.month, stock, pension, re, auto: !!r.tm, est: est != null, estRe: estRe != null, full: parts.every((v) => v != null), value: parts.reduce((a, v) => a + (v || 0), 0) };
    });
  }
  function totalMonthBox(hasS, hasP, hasR) {
    const rows = totalMonths(hasS, hasP, hasR), cur = todayKey().slice(0, 7);
    const box = h("div", { class: "iv-box" }, h("div", { class: "iv-box-head" }, h("h3", { text: "전체 자산 월별 추이" }),
      h("small", { class: "muted", text: "이번 달부터 화면을 열 때 자동 기록 · 지난 달은 퇴직연금·부동산 월별 기록, 주식은 그달 말 종가로 추정" })));
    if (!rows.length) { box.append(h("p", { class: "muted small", text: "아직 기록이 없습니다. 시세를 다 불러오면 이번 달 값이 자동으로 남습니다." })); return box; }
    const full = rows.filter((r) => r.full);
    const estNote = rows.some((r) => r.est || r.estRe) ? h("p", { class: "small muted", text: "'추정' — 주식: 지금 보유 수량에서 그 뒤의 매수/매도 기록을 되돌린 수량 × 그달 마지막 거래일 종가(미국 주식은 그날 환율). 기록하지 않은 거래는 반영되지 않고, 6개월보다 오래된 달은 시세가 없어 '—'입니다. 부동산: 그달 월별 기록이 없으면 그달 말에 이미 보유·거주 중이던 집의 지금 순자산으로 채웁니다." }) : null;
    if (full.length >= 2) box.append(Pension.monthChart(full.map((r) => ({ month: r.month, value: r.value }))));
    else box.append(h("p", { class: "muted small", text: "그래프는 세 구역 값이 모두 있는 달이 두 달 이상 쌓이면 보여 줍니다." }));
    const cell = (v, on) => h("td", { class: "num" }, !on ? h("span", { class: "muted", text: "" }) : v == null ? h("span", { class: "muted", text: "—" }) : h("span", { text: won(v) }));
    box.append(h("div", { class: "iv-scroll" }, h("table", { class: "iv-table" },
      h("thead", null, h("tr", null, ["월", hasS ? "주식" : "", hasP ? "퇴직연금" : "", hasR ? "부동산 순자산" : "", "합계", "전월 대비"].map((t, i) => h("th", { class: i ? "num" : "", text: t })))),
      h("tbody", null, rows.slice().reverse().map((r) => {
        const prev = rows[rows.indexOf(r) - 1], d = prev && prev.full && r.full ? r.value - prev.value : null;
        return h("tr", null,
          h("td", null, h("b", { text: r.month }), r.month === cur ? h("small", { class: "muted", text: " (진행 중)" }) : null),
          r.est ? h("td", { class: "num" }, h("span", { text: won(r.stock) }), h("small", { class: "muted", text: " 추정" })) : cell(r.stock, hasS), cell(r.pension, hasP),
          r.estRe ? h("td", { class: "num" }, h("span", { text: won(r.re) }), h("small", { class: "muted", text: " 추정" })) : cell(r.re, hasR),
          h("td", { class: "num" }, h("b", { text: won(r.value) }), r.full ? null : h("small", { class: "muted", text: " 일부" })),
          h("td", { class: "num" }, h("span", { class: updown(d), text: d == null ? "—" : `${d >= 0 ? "+" : ""}${won(d)}` })));
      })))), estNote);
    return box;
  }

  // ── ③ 오늘의 추천 종목 ──
  function renderPicks() {
    const wrap = $("#ivPicks");
    if (!wrap) return;
    const box = h("div", { class: "iv-box" },
      h("div", { class: "iv-box-head" }, h("h3", { text: "오늘의 추천 종목" }), h("small", { class: "muted", text: "상승 추세 + 눌림목 · 하루 한 번 계산" })));
    const grid = h("div", { class: "iv-picks" });
    [["한국", picks && picks.kr], ["미국", picks && picks.us]].forEach(([lab, p]) => {
      if (!picks || picks.err) { grid.append(h("div", { class: "iv-pick muted", text: `${lab}: ${picks && picks.err ? "불러오지 못했습니다 (" + picks.err + ")" : "계산 중…"}` })); return; }
      if (!p) { grid.append(h("div", { class: "iv-pick muted", text: `${lab}: 오늘은 조건(상승 추세 + 눌림목)에 맞는 종목이 없습니다. 쉬는 것도 투자입니다.` })); return; }
      grid.append(h("div", { class: "iv-pick" },
        h("div", { class: "iv-pick-head" },
          h("span", { class: "badge", text: lab }), h("b", { text: p.name }), h("small", { class: "muted", text: p.symbol }),
          h("span", { class: "iv-pick-price" }, h("b", { text: px(p.price, p.currency) }), " ",
            p.chgPct != null ? h("small", { class: updown(p.chgPct), text: `${p.chgPct > 0 ? "▲" : p.chgPct < 0 ? "▼" : ""} ${fmtNum(Math.abs(p.chgPct), 2)}%` }) : null)),
        h("ul", null, p.why.map((t) => h("li", { text: t }))),
        h("div", { class: "iv-pick-foot" },
          h("small", { class: "muted", text: `손절 기준: ${px(p.stop, p.currency)} 아래로 마감하면 정리` }),
          h("button", { class: "tool-btn", type: "button", text: "📈 그래프", onclick: () => openChart({ symbol: p.symbol, name: p.name, currency: p.currency, avg_price: null, stopLine: p.stop }) }))));
    });
    box.append(grid, h("p", { class: "muted small", text: "※ 정해진 규칙(추세·RSI·이동평균)으로 고른 참고 정보이며 투자 자문이 아닙니다. 매수 판단과 책임은 본인에게 있습니다." }));
    wrap.replaceChildren(box);
  }
  const fact = (k, v) => h("div", { class: "iv-fact" }, h("small", { class: "muted", text: k }), h("b", { text: v }));

  // ── 숫자 입력 칸 (천 단위 쉼표 표시) ──
  //   입력 중에는 숫자만 받고, 칸을 벗어나면 1,234,567 처럼 쉼표를 붙여 보여 줌
  const unc = (v) => String(v ?? "").replace(/,/g, "").trim();
  function commaText(v) {
    const t = unc(v);
    if (t === "" || t === "-" || !/^-?\d*\.?\d*$/.test(t)) return t;
    const [i, d] = t.split(".");
    const sign = i.startsWith("-") ? "-" : "";
    const ip = i.replace("-", "").replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    return sign + ip + (d !== undefined ? "." + d : "");
  }
  function numInput(value, attrs = {}) {
    const inp = h("input", { type: "text", inputmode: "decimal", autocomplete: "off", ...attrs, value: commaText(value) });
    inp.addEventListener("input", () => { // 숫자·쉼표·소수점·음수 기호만 허용
      const clean = inp.value.replace(/[^0-9.,-]/g, "");
      if (clean !== inp.value) inp.value = clean;
    });
    inp.addEventListener("blur", () => { inp.value = commaText(inp.value); });
    inp.addEventListener("focus", () => { inp.value = unc(inp.value); });
    return inp;
  }
  const numOf = (inp) => { const t = unc(inp.value); return t === "" || !isFinite(Number(t)) ? null : Number(t); };

  // 대시보드 주요 증시와 같은 시세 표시: 현재가 · 전일 대비(빨강 상승/파랑 하락) · 장 상태·시세 성격·기준 시각
  const updown = (v) => (v > 0 ? "up" : v < 0 ? "down" : "");
  function card(label, value, sub, lv, valueCls) {
    return h("div", { class: "iv-card" + (lv ? " lv-" + lv : "") }, h("small", { class: "muted", text: label }), h("b", { class: valueCls || "", text: value }), h("small", { text: sub || "" }));
  }
  // 시세를 못 받았을 때만: 직접 입력칸 (쉼표 입력 가능)
  function manualInput(sym, cur, ph) {
    const inp = numInput("", { placeholder: ph || (cur === "KRW" ? "현재가(원)" : "현재가($)"), class: "iv-manual", "aria-label": sym + " 수동 입력" });
    const btn = h("button", { class: "tool-btn", type: "button", text: "입력", onclick: () => {
      const v = numOf(inp);
      if (!(v > 0)) { App.toast("0보다 큰 숫자를 입력하세요"); return; }
      const m = manual(); m[sym] = v; Store.set("invest.manual", m); renderAll();
    } });
    return h("span", { class: "iv-manual-wrap" }, inp, btn);
  }

  // ── 종목 그래프 (이름을 누르면 열림) ──
  //   기간 버튼: 1일(5분봉) · 1개월 · 3개월 · 6개월 · 1년 · 5년, 평단선·손절선을 함께 표시
  const RANGES = [["1d", "5m", "1일"], ["1mo", "1d", "1개월"], ["3mo", "1d", "3개월"], ["6mo", "1d", "6개월"], ["1y", "1d", "1년"], ["5y", "1wk", "5년"]];
  App.openChart = (x) => openChart(x); // 퇴직연금 탭(pension.js)에서도 같은 그래프 창을 씀
  async function openChart(x) {
    const box = h("div", { class: "iv-chart" });
    const tabs = h("div", { class: "iv-ranges", role: "tablist" });
    const area = h("div", { class: "iv-chart-area" }, h("p", { class: "muted small", text: "그래프 불러오는 중…" }));
    const info = h("p", { class: "muted small" });
    box.append(tabs, area, info);
    App.openModal(`📈 ${x.name} (${x.symbol})`, box, { wide: true, noFocus: true });
    let cur = Store.get("invest.chartRange", "3mo");
    const draw = async (range) => {
      cur = range; Store.set("invest.chartRange", range);
      tabs.replaceChildren(...RANGES.map(([r, , label]) => h("button", { class: "iv-range" + (r === range ? " on" : ""), type: "button", role: "tab", "aria-selected": String(r === range), text: label, onclick: () => draw(r) })));
      area.replaceChildren(h("p", { class: "muted small", text: "그래프 불러오는 중…" }));
      const [, interval] = RANGES.find((y) => y[0] === range);
      try {
        const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ysym(x.symbol))}?range=${range}&interval=${interval}`;
        const { text } = await App.fetchRelay(url);
        const res = JSON.parse(text).chart.result[0];
        const cl = res.indicators.quote[0].close;
        const pts = (res.timestamp || []).map((t, i) => ({ t: t * 1000, v: cl[i] })).filter((p) => typeof p.v === "number");
        if (pts.length < 2) throw new Error("데이터가 부족합니다");
        if (cur !== range) return; // 그새 다른 기간을 눌렀으면 무시
        const sv = E.stops.find((y) => y.pos.symbol === x.symbol);
        area.replaceChildren(lineChart(pts, x, range, sv ? sv.lines : x.stopLine ? { violate: x.stopLine } : {}));
        const first = pts[0].v, last = pts[pts.length - 1].v, ch = (last / first - 1) * 100;
        info.replaceChildren(
          h("span", null, `${RANGES.find((y) => y[0] === range)[2]} 동안 `),
          h("b", { class: updown(ch), text: `${ch > 0 ? "+" : ""}${fmtNum(ch, 2)}%` }),
          h("span", null, ` · 최고 ${px(Math.max(...pts.map((p) => p.v)), x.currency)} · 최저 ${px(Math.min(...pts.map((p) => p.v)), x.currency)} · 출처 야후 파이낸스(지연 시세)`));
      } catch (e) {
        if (cur !== range) return;
        area.replaceChildren(h("p", { class: "lv-text-warn small", text: "그래프를 불러오지 못했습니다: " + (e.message || "연결 오류") }));
      }
    };
    draw(cur);
  }

  // 선 그래프 (SVG): 가격 선 + 평단선(회색 점선) + 손절선(빨강 점선), 마우스를 올리면 날짜·가격 표시
  function lineChart(pts, x, range, lines) {
    const W = 760, H = 300, L = 8, R = 72, T = 12, B = 26;
    const ref = [
      x.avg_price ? { v: x.avg_price, label: "평단", cls: "avg" } : null,
      lines && lines.violate ? { v: lines.violate, label: "손절", cls: "stop" } : null,
    ].filter(Boolean);
    const vals = pts.map((p) => p.v);
    let lo = Math.min(...vals), hi = Math.max(...vals);
    // 기준선이 그래프 범위에서 너무 멀지 않으면 함께 보이도록 범위를 넓힘
    ref.forEach((r) => { if (r.v >= lo * 0.7 && r.v <= hi * 1.3) { lo = Math.min(lo, r.v); hi = Math.max(hi, r.v); } });
    const pad = (hi - lo) * 0.06 || hi * 0.02; lo -= pad; hi += pad;
    const xs = (i) => L + (i / (pts.length - 1)) * (W - L - R);
    const ys = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
    const up = pts[pts.length - 1].v >= pts[0].v;
    const NS = "http://www.w3.org/2000/svg";
    const el = (tag, at) => { const n = document.createElementNS(NS, tag); Object.entries(at).forEach(([k, v]) => n.setAttribute(k, v)); return n; };
    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, class: "iv-line", role: "img", "aria-label": `${x.name} 가격 그래프` });
    // 가로 눈금 4개 (연한 선 + 오른쪽 가격)
    for (let k = 0; k <= 3; k++) {
      const v = lo + ((hi - lo) * k) / 3, y = ys(v);
      svg.append(el("line", { x1: L, x2: W - R, y1: y, y2: y, class: "grid" }));
      const t = el("text", { x: W - R + 6, y: y + 4, class: "axis" }); t.textContent = px(v, x.currency); svg.append(t);
    }
    // 아래 날짜 3개
    const fmtD = (t) => { const d = new Date(t); return range === "1d" ? `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}` : range === "5y" ? `${d.getFullYear()}.${d.getMonth() + 1}` : `${d.getMonth() + 1}/${d.getDate()}`; };
    [0, Math.floor((pts.length - 1) / 2), pts.length - 1].forEach((i, k) => {
      const t = el("text", { x: xs(i), y: H - 6, class: "axis", "text-anchor": k === 0 ? "start" : k === 2 ? "end" : "middle" }); t.textContent = fmtD(pts[i].t); svg.append(t);
    });
    // 기준선 (평단·손절)
    ref.forEach((r) => {
      if (r.v < lo || r.v > hi) return;
      const y = ys(r.v);
      svg.append(el("line", { x1: L, x2: W - R, y1: y, y2: y, class: "ref " + r.cls }));
      const t = el("text", { x: L + 4, y: y - 4, class: "reflabel " + r.cls }); t.textContent = `${r.label} ${px(r.v, x.currency)}`; svg.append(t);
    });
    // 가격 선
    const d = pts.map((p, i) => `${i ? "L" : "M"}${xs(i).toFixed(1)},${ys(p.v).toFixed(1)}`).join("");
    svg.append(el("path", { d, class: "price " + (up ? "up" : "down") }));
    // 마우스 올리면 세로선 + 점 + 날짜·가격
    const cross = el("line", { y1: T, y2: H - B, class: "cross", visibility: "hidden" });
    const dot = el("circle", { r: 4.5, class: "dot " + (up ? "up" : "down"), visibility: "hidden" });
    svg.append(cross, dot);
    const tip = h("div", { class: "iv-tip hidden" });
    const wrap = h("div", { class: "iv-line-wrap" }, svg, tip);
    const move = (ev) => {
      const rc = svg.getBoundingClientRect();
      const cx = ((ev.touches ? ev.touches[0].clientX : ev.clientX) - rc.left) * (W / rc.width);
      const i = Math.max(0, Math.min(pts.length - 1, Math.round(((cx - L) / (W - L - R)) * (pts.length - 1))));
      const X = xs(i), Y = ys(pts[i].v);
      cross.setAttribute("x1", X); cross.setAttribute("x2", X); cross.setAttribute("visibility", "visible");
      dot.setAttribute("cx", X); dot.setAttribute("cy", Y); dot.setAttribute("visibility", "visible");
      const dt = new Date(pts[i].t);
      tip.textContent = `${dt.getFullYear()}.${dt.getMonth() + 1}.${dt.getDate()}${range === "1d" ? " " + fmtD(pts[i].t) : ""} · ${px(pts[i].v, x.currency)}`;
      tip.classList.remove("hidden");
      tip.style.left = Math.min(Math.max((X / W) * 100, 12), 82) + "%";
    };
    const leave = () => { cross.setAttribute("visibility", "hidden"); dot.setAttribute("visibility", "hidden"); tip.classList.add("hidden"); };
    svg.addEventListener("mousemove", move); svg.addEventListener("touchmove", move, { passive: true });
    svg.addEventListener("mouseleave", leave); svg.addEventListener("touchend", leave);
    return wrap;
  }

  // 비중 도넛 (SVG) — 색만으로 구분하지 않도록 옆에 이름·% 범례
  const PALETTE = ["#1f4e9c", "#2f9e8f", "#d9822b", "#8a5cc2", "#c2477a", "#5b8c2a", "#6b7280", "#b08900"];
  // ─────────────────────────────────────────────────────────────
  // 5. 규칙 설정 (JSON 편집) · 백업
  // ─────────────────────────────────────────────────────────────
  function validate(d) {
    if (!d || typeof d !== "object") return "JSON 객체가 아닙니다";
    if (!Array.isArray(d.holdings)) return "holdings(보유 종목) 목록이 필요합니다";
    for (const x of d.holdings) {
      if (!x.name || !x.symbol || !(x.qty > 0) || !(x.avg_price > 0) || !["KRW", "USD"].includes(x.currency)) return `보유 종목 항목이 올바르지 않습니다: ${JSON.stringify(x).slice(0, 80)}`;
      if (!/^[0-9A-Z.\-^=]{1,15}$/.test(x.symbol)) return `종목코드 형식 오류: ${x.symbol}`;
      if (x.buy_date && !/^\d{4}-\d{2}-\d{2}$/.test(x.buy_date)) return `${x.name}: 매수일은 날짜(YYYY-MM-DD)로 적습니다`;
    }
    if (!d.account) d.account = { fx: { symbol: "KRW=X" } };
    // 자동 손절 규칙: 손절·경고 %는 음수, 기간·RSI는 양수
    const A = d.auto_stop;
    if (A) {
      for (const f of ["loss_pct", "loss_warn_pct", "trail_pct", "trail_warn_pct"]) if (A[f] != null && !(A[f] < 0)) return "자동 손절 규칙의 % 는 음수로 적습니다 (예: -8)";
      if (A.loss_warn_pct != null && A.loss_pct != null && A.loss_warn_pct <= A.loss_pct) return "평단 기준 경고(%)는 손절(%)보다 덜 내려간 값이어야 합니다 (예: 경고 -5, 손절 -8)";
      if (A.trail_warn_pct != null && A.trail_pct != null && A.trail_warn_pct <= A.trail_pct) return "고점 기준 경고(%)는 손절(%)보다 덜 내려간 값이어야 합니다 (예: 경고 -10, 손절 -15)";
      if (A.high_days != null && !(A.high_days >= 5)) return "고점을 찾는 기간은 5거래일 이상으로 적습니다";
    }
    return null;
  }
  // 저장 전에 기존 손절선과 비교: 내려가는 값이 있으면 경고하고 이력에 기록
  const AUTO_FIELDS = [["loss_pct", "평단 기준 손절(%)"], ["loss_warn_pct", "평단 기준 경고(%)"], ["trail_pct", "고점 기준 손절(%)"], ["trail_warn_pct", "고점 기준 경고(%)"]];
  function stopChanges(oldR, newR) {
    const o = oldR.auto_stop || {}, n = newR.auto_stop || {};
    return AUTO_FIELDS.filter(([f]) => o[f] != null && n[f] != null && Number(o[f]) !== Number(n[f]))
      .map(([f, label]) => ({ symbol: "ALL", name: "자동 손절 규칙", field: label, from: o[f], to: n[f], lowered: Number(n[f]) < Number(o[f]) }));
  }
  const loweredStops = (oldR, newR) => stopChanges(oldR, newR).filter((c) => c.lowered);
  // 규칙 저장 공통: 검사 → 손절선 하향이면 경고·이력 → 상향도 이력 → 저장 (성공하면 true)
  function commitRules(d, cur, showMsg) {
    const err = validate(d);
    if (err) { showMsg(err, true); return false; }
    const low = loweredStops(cur, d);
    if (low.length) {
      const applied = App.ask("⚠ 손절선 하향 시도: 규칙 위반\n\n" + low.map((l) => `${l.name} ${l.field}: ${l.from} → ${l.to}`).join("\n") + "\n\n'손절선을 아래로 옮기지 않는다'는 원칙에 어긋납니다. 이 시도는 이력에 기록됩니다.\n그래도 저장할까요?");
      Store.set("invest.stoplog", [...stoplog(), ...low.map((l) => ({ id: uid(), at: Date.now(), ...l, lowered: true, applied }))]);
      if (!applied) { showMsg("저장을 취소했습니다 (하향 시도는 이력에 기록됨).", true); return false; }
    }
    // 올린(더 빡빡하게 한) 변경도 이력에 기록
    const raised = stopChanges(cur, d).filter((c) => !c.lowered);
    if (raised.length) Store.set("invest.stoplog", [...stoplog(), ...raised.map((c) => ({ id: uid(), at: Date.now(), ...c, applied: true }))]);
    saveRules(d);
    App.closeModal();
    App.toast("규칙 저장됨");
    refresh(true);
    return true;
  }

  // ── 규칙 설정 (입력 칸 화면) ──
  //   보유 종목 · 손절 방식 · 비중 상한 · 계좌 점검선 · 신호표 · 점검 주기 · 실행 원칙을 칸마다 입력
  function openRules() {
    const cur = rules();
    const clone = (o) => JSON.parse(JSON.stringify(o));
    const num = (v) => { const t = unc(v); return t === "" || !isFinite(Number(t)) ? null : Number(t); }; // 쉼표 제거 후 숫자로
    // 화면에서 고치는 임시 사본
    const D = {
      buyFx: cur.account.buy_fx ?? "",
      rows: (cur.holdings || []).map((x) => clone(x)),
      themes: Object.entries((cur.weight_limits || {}).themes || {}).map(([name, c]) => ({ name, max: c.max_pct, warn: c.warn_pct ?? "" })),
      single: (cur.weight_limits || {}).single_max_pct ?? "",
      singleWarn: (cur.weight_limits || {}).single_warn_pct ?? "",
      per: Object.entries((cur.weight_limits || {}).per_symbol || {}).map(([symbol, c]) => ({ symbol, max: c.max_pct, warn: c.warn_pct ?? "" })),
      cps: clone(cur.account_checkpoints || []),
      cache: cur.price_cache_minutes,
    };
    const body = h("div", { class: "iv-rules" });
    const msg = h("p", { class: "small" });
    const showMsg = (t, bad) => { msg.className = "small " + (bad ? "lv-text-violate" : ""); msg.textContent = t; msg.scrollIntoView({ block: "nearest" }); };

    // 작은 입력칸 도우미: 값이 바뀌면 바로 임시 사본에 반영
    const field = (label, value, set, attrs = {}) => {
      let inp;
      if (attrs.type === "number") { // 숫자 칸: 1,234,567 처럼 쉼표로 보여 줌
        const { type, min, max, step, ...rest } = attrs;
        inp = numInput(value, { ...rest, "aria-label": label });
        inp.addEventListener("input", () => set(unc(inp.value)));
      } else {
        inp = h("input", { type: attrs.type || "text", value: value ?? "", ...attrs, "aria-label": label });
        inp.oninput = () => set(inp.value);
      }
      return h("label", { class: "iv-f" + (attrs.wide ? " wide" : "") }, h("small", { text: label }), inp);
    };
    const select = (label, value, options, set) => {
      const s = h("select", { "aria-label": label }, options.map(([v, t]) => h("option", { value: v, text: t, selected: String(v) === String(value) })));
      s.onchange = () => set(s.value);
      return h("label", { class: "iv-f" }, h("small", { text: label }), s);
    };
    const sec = (title, help, ...kids) => h("section", { class: "iv-fsec" }, h("h4", { text: title }), help ? h("p", { class: "small muted", text: help }) : null, ...kids);
    const delBtn = (fn) => h("button", { class: "icon-btn small", type: "button", title: "삭제", text: "✕", onclick: () => { fn(); draw(); } });
    const addBtn = (text, fn) => h("button", { class: "tool-btn", type: "button", text, onclick: () => { fn(); draw(); } });

    function draw() {
      body.replaceChildren();
      body.append(h("p", { class: "small muted", text: "칸을 고친 뒤 맨 아래 '저장'을 누르세요. 이 내용은 공개 코드에 들어가지 않고 이 브라우저와 내 동기화 서버에만 저장됩니다." }));

      // ① 계좌
      // 투자원금 = 아래 보유 종목의 수량 × 평단 합산 (입력값이 바뀔 때마다 다시 계산)
      const prin = h("b", { class: "iv-prin" });
      const calcPrin = () => {
        const tmp = { account: { buy_fx: num(D.buyFx) }, holdings: D.rows.map((r) => ({ qty: num(r.qty) || 0, avg_price: num(r.avg_price) || 0, currency: r.currency })) };
        const pr = principalOf(tmp, E && E.fx);
        prin.textContent = pr.total == null ? "환율을 불러오면 계산됩니다" : `${won(pr.total)}  (원화 ${won(pr.krw)}${pr.usd ? ` + $${fmtNum(pr.usd, 2)} × ${fmtNum(pr.fx, 2)}원` : ""})`;
      };
      body.addEventListener("input", calcPrin);
      body.append(sec("① 계좌 · 투자원금", "투자원금은 아래 보유 종목의 '수량 × 평균단가'를 모두 더해 자동으로 계산합니다. 계좌 손실률은 이 금액 기준입니다.",
        h("p", null, h("small", { class: "muted", text: "투자원금 (자동 합산): " }), prin),
        h("div", { class: "iv-frow" }, field("달러 매수 환율 (원, 선택 · 비우면 현재 환율로 환산)", D.buyFx, (v) => (D.buyFx = v), { type: "number" }))));
      calcPrin();

      // ② 보유 종목 + 손절 방식
      const hold = sec("② 보유 종목", "한국 주식은 6자리 숫자만 적어도 됩니다(예: 005930). 미국은 MU처럼 영문 코드. 손절 판정은 대시보드 포트폴리오와 같은 규칙으로 자동 계산합니다.");
      D.rows.forEach((r, i) => {
        hold.append(h("div", { class: "iv-hold" },
          h("div", { class: "iv-hold-head" }, h("b", { text: `종목 ${i + 1}` }), delBtn(() => D.rows.splice(i, 1))),
          h("div", { class: "iv-frow" },
            field("이름", r.name, (v) => (r.name = v), { maxlength: "40" }),
            field("종목코드", r.symbol, (v) => (r.symbol = v.trim().toUpperCase()), { maxlength: "15" }),
            field("수량 (주)", r.qty, (v) => (r.qty = v), { type: "number", min: "0", step: "any" }),
            field("평균단가", r.avg_price, (v) => (r.avg_price = v), { type: "number", min: "0", step: "any" }),
            select("통화", r.currency, [["KRW", "원 (KRW)"], ["USD", "달러 (USD)"]], (v) => { r.currency = v; draw(); }),
            field("테마 (같은 테마끼리 비중 합산, 없으면 비움)", r.theme || "", (v) => (r.theme = v.trim() || null), { maxlength: "20" }),
            field("매수일 (선택 · 기록용)", r.buy_date || "", (v) => (r.buy_date = v || null), { type: "date" }))));
      });
      hold.append(addBtn("+ 종목 추가", () => D.rows.push({ name: "", symbol: "", qty: "", avg_price: "", currency: "KRW", theme: null })));
      body.append(hold);

      // ③ 비중 상한 (넘으면 '오늘 할 일'에 줄일 금액이 나옴)
      const wt = sec("③ 비중 상한", "계좌 평가금액 중 비중이 상한을 넘으면 '위반', 경고선을 넘으면 '경고'로 오늘 할 일에 나옵니다.",
        h("div", { class: "iv-frow" },
          field("모든 종목 공통 상한 (%)", D.single, (v) => (D.single = v), { type: "number", step: "any" }),
          field("공통 경고선 (%, 비우면 없음)", D.singleWarn, (v) => (D.singleWarn = v), { type: "number", step: "any" })));
      wt.append(h("p", { class: "small", text: "테마 합산 상한 (보유 종목의 '테마'가 같은 것끼리 더함)" }));
      D.themes.forEach((t, i) => wt.append(h("div", { class: "iv-frow" },
        field("테마 이름", t.name, (v) => (t.name = v.trim()), { maxlength: "20" }),
        field("상한 (%)", t.max, (v) => (t.max = v), { type: "number", step: "any" }),
        field("경고선 (%, 선택)", t.warn, (v) => (t.warn = v), { type: "number", step: "any" }),
        delBtn(() => D.themes.splice(i, 1)))));
      wt.append(addBtn("+ 테마 상한 추가", () => D.themes.push({ name: "", max: 50, warn: "" })));
      wt.append(h("p", { class: "small", text: "종목별 예외 상한 (공통 상한 대신 적용)" }));
      D.per.forEach((t, i) => wt.append(h("div", { class: "iv-frow" },
        select("종목", t.symbol, [["", "선택"], ...D.rows.filter((r) => r.symbol).map((r) => [r.symbol, `${r.name || r.symbol} (${r.symbol})`])], (v) => (t.symbol = v)),
        field("상한 (%)", t.max, (v) => (t.max = v), { type: "number", step: "any" }),
        field("경고선 (%, 선택)", t.warn, (v) => (t.warn = v), { type: "number", step: "any" }),
        delBtn(() => D.per.splice(i, 1)))));
      wt.append(addBtn("+ 종목별 예외 추가", () => D.per.push({ symbol: "", max: 10, warn: "" })));
      body.append(wt);

      // ④ 계좌 점검선 (위쪽 '계좌 단계' 카드에 표시)
      const cp = sec("④ 계좌 점검선", "투자원금 대비 손실률이 이 선에 닿으면 '계좌 단계' 카드와 오늘 할 일에 나옵니다. 손실률은 음수로 적습니다 (예: -25).");
      D.cps.forEach((c, i) => cp.append(h("div", { class: "iv-frow" },
        field("손실률 (%)", c.loss_pct, (v) => (c.loss_pct = v), { type: "number", step: "any", max: "0" }),
        field("이름", c.title, (v) => (c.title = v), { maxlength: "30" }),
        field("행동", c.action, (v) => (c.action = v), { maxlength: "100", wide: true }),
        select("등급", c.level || "warn", [["warn", "경고 (노랑)"], ["violate", "위반 (빨강)"]], (v) => (c.level = v)),
        delBtn(() => D.cps.splice(i, 1)))));
      cp.append(addBtn("+ 점검선 추가", () => D.cps.push({ loss_pct: -30, title: "", action: "", level: "warn" })));
      body.append(cp);

      // 저장 버튼 줄 (창 아래에 붙어 있음)
      body.append(msg, h("div", { class: "iv-row iv-sticky" },
        h("button", { class: "btn primary", type: "button", text: "저장", onclick: save }),
        h("button", { class: "btn", type: "button", text: "취소", onclick: App.closeModal }),
        h("button", { class: "btn", type: "button", text: "고급: 코드(JSON)로 보기 · 백업", onclick: openRulesJson })));
    }

    // 입력값 → 규칙 객체
    function build() {
      const themes = {};
      D.themes.filter((t) => t.name).forEach((t) => { themes[t.name] = { max_pct: num(t.max), ...(num(t.warn) != null ? { warn_pct: num(t.warn) } : {}) }; });
      const per_symbol = {};
      D.per.filter((t) => t.symbol).forEach((t) => { per_symbol[t.symbol] = { max_pct: num(t.max), ...(num(t.warn) != null ? { warn_pct: num(t.warn) } : {}) }; });
      return {
        ...cur,
        account: { fx: cur.account.fx || { symbol: "KRW=X" }, buy_fx: num(D.buyFx) }, // 투자원금은 저장하지 않고 매번 합산
        holdings: D.rows.map((r) => ({ name: r.name.trim(), symbol: r.symbol, qty: num(r.qty), avg_price: num(r.avg_price), currency: r.currency, theme: r.theme || null, ...(r.buy_date ? { buy_date: r.buy_date } : {}) })),
        stop_rules: {}, // 종목별 손절선은 쓰지 않음 (자동 규칙)
        weight_limits: { themes, single_max_pct: num(D.single), ...(num(D.singleWarn) != null ? { single_warn_pct: num(D.singleWarn) } : {}), per_symbol },
        account_checkpoints: D.cps.map((c) => ({ ...c, loss_pct: num(c.loss_pct) })),
        price_cache_minutes: num(D.cache) || 5,
      };
    }
    function save() {
      const d = build();
      // 입력 칸 기준의 추가 검사 (쉬운 말 안내)
      const bad = D.rows.findIndex((r) => !r.name.trim() || !r.symbol || !(num(r.qty) > 0) || !(num(r.avg_price) > 0));
      if (bad >= 0) { showMsg(`종목 ${bad + 1}: 이름, 종목코드, 수량, 평균단가를 모두 입력하세요.`, true); return; }
      const dup = d.holdings.map((x) => x.symbol).find((s, i, a) => a.indexOf(s) !== i);
      if (dup) { showMsg(`종목코드 ${dup}가 두 번 들어 있습니다.`, true); return; }
      if (d.account_checkpoints.some((c) => !(c.loss_pct < 0) || !c.title)) { showMsg("계좌 점검선은 이름과 음수 손실률(예: -25)이 필요합니다.", true); return; }
      if (Object.values(d.weight_limits.themes).concat(Object.values(d.weight_limits.per_symbol)).some((c) => !(c.max_pct > 0)) || !(d.weight_limits.single_max_pct > 0)) { showMsg("비중 상한은 0보다 큰 숫자여야 합니다.", true); return; }
      commitRules(d, cur, showMsg);
    }
    draw();
    App.openModal("⚙ 규칙 설정", body, { wide: true, noFocus: true });
  }

  // ── 고급: 코드(JSON)로 보기 · 백업 내보내기/불러오기 ──
  function openRulesJson() {
    const cur = rules();
    const ta = h("textarea", { class: "iv-json", spellcheck: "false", "aria-label": "규칙 JSON" });
    ta.value = JSON.stringify(cur, null, 2);
    const msg = h("p", { class: "small" });
    const showMsg = (t, bad) => { msg.className = "small " + (bad ? "lv-text-violate" : ""); msg.textContent = t; };
    const save = () => {
      let d;
      try { d = JSON.parse(ta.value); } catch (e) { showMsg("JSON 형식 오류: " + e.message, true); return; }
      commitRules(d, cur, showMsg);
    };
    const exportAll = () => {
      const data = { exported: new Date().toISOString(), rules: rules(), state: stateList(), trades: trades(), stoplog: stoplog() };
      const a = h("a", { href: URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" })), download: `투자규칙_백업_${todayKey()}.json` });
      document.body.append(a); a.click(); a.remove();
    };
    const file = h("input", { type: "file", accept: "application/json,.json", class: "hidden" });
    file.onchange = async () => {
      try {
        const d = JSON.parse(await file.files[0].text());
        const r = d.rules || d; // 백업 파일 전체 또는 규칙만
        const err = validate(r);
        if (err) { showMsg("불러오기 실패: " + err, true); return; }
        ta.value = JSON.stringify(r, null, 2);
        if (d.rules && App.ask("백업의 기록(고점·신호·매매 기록·손절 이력)도 함께 불러올까요? 지금 기록은 백업 내용으로 바뀝니다.")) {
          Store.set("invest.state", d.state || []); Store.set("invest.trades", d.trades || []); Store.set("invest.stoplog", d.stoplog || []);
        }
        showMsg("불러왔습니다. 내용을 확인하고 '저장'을 누르세요.");
      } catch (e) { showMsg("파일을 읽지 못했습니다: " + e.message, true); }
    };
    App.openModal("⚙ 규칙 설정 · 고급 (코드)", h("div", { class: "iv-rules" },
      h("p", { class: "small muted", text: "같은 규칙을 코드(JSON) 형식으로 보여 줍니다. 한꺼번에 붙여넣거나 백업할 때 씁니다. 보통은 '쉬운 입력 화면'을 쓰세요." }),
      ta, msg,
      h("div", { class: "iv-row" },
        h("button", { class: "btn primary", type: "button", text: "저장", onclick: save }),
        h("button", { class: "btn", type: "button", text: "← 쉬운 입력 화면", onclick: openRules }),
        h("button", { class: "btn", type: "button", text: "백업 파일 내보내기", onclick: exportAll }),
        h("button", { class: "btn", type: "button", text: "파일 불러오기", onclick: () => file.click() }), file),
      h("p", { class: "small muted", text: "기기 간 동기화는 대시보드 ⚙ 설정 → 기기 간 동기화에서 켭니다. 켜져 있으면 규칙과 기록도 함께 동기화됩니다. 이메일·텔레그램 알림은 서버 기능이 필요해 아직 꺼져 있습니다." })), { wide: true });
  }

  // ─────────────────────────────────────────────────────────────
  // 6. 탭 전환 · 새로고침 · 시작
  // ─────────────────────────────────────────────────────────────
  let timer = null;
  async function refresh(force) {
    const btn = $("#ivRefresh");
    btn.disabled = true;
    await Promise.all([loadPrices(force), Pension.loadPx(force)]);
    renderAll();
    if (E.r.holdings.length) loadPicks(force).then(renderPicks);
    btn.disabled = false;
    clearTimeout(timer);
    // 장이 열려 있으면 대시보드처럼 1분마다, 닫혀 있으면 캐시 시간마다 다시 받기
    timer = setTimeout(() => (document.hidden ? null : refresh()), (market.active ? 1 : rules().price_cache_minutes) * 60000);
  }

  window.addEventListener("DOMContentLoaded", () => {
    $("#ivRefresh").addEventListener("click", () => refresh(true));
    $("#ivBackup").addEventListener("click", openBackup);
    $("#ivRulesBtn").addEventListener("click", () => (zoneOf() === "pension" ? Pension.openSettings() : zoneOf() === "realestate" ? RealEstate.openSettings() : openRules()));
    $$(".iv-tab").forEach((b) => b.addEventListener("click", () => showZone(b.dataset.zone)));
    showZone(zoneOf());
    App.on("pension-updated", () => renderAll()); // 퇴직연금 설정·기록이 바뀌면 다시 그림
    App.on("realestate-updated", () => renderAll()); // 부동산 설정·기록이 바뀌면 다시 그림
    // 같은 PC의 다른 탭(대시보드 포트폴리오)에서 보유 종목을 고치면 바로 반영
    window.addEventListener("storage", (e) => { if (e.key && (e.key.endsWith("invest.rules") || e.key.endsWith("invest.pension") || e.key.endsWith("invest.realestate"))) refresh(); });
    App.on("resume", () => refresh());
    App.on("sync-updated", () => renderAll()); // 다른 기기에서 바뀐 규칙·기록 반영
    renderAll();
    refresh();
  });
})();
