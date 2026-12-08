// ─────────────────────────────────────────────────────────────
// invest.js — 투자 규칙 점검 페이지 (invest.html)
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
    // 자동 손절 규칙 (모든 종목 공통). 손절선 = 평단 기준과 최근 고점 기준 중 높은 쪽
    auto_stop: { loss_pct: -8, loss_warn_pct: -5, trail_pct: -15, trail_warn_pct: -10, high_days: 60, rsi_hot: 70, take_profit_pct: 20 },
    weight_limits: { themes: { "메모리": { max_pct: 50 } }, single_max_pct: 25, per_symbol: {} },
    memory_signals: {
      theme: "메모리",
      weak: ["DRAM 가격 하락 전환", "고객 재고 증가", "HBM 재계약가 인하"],
      broken: ["빅테크 CapEx 삭감", "HBM 단가 하락", "삼성 HBM 점유율 악화"],
      weak_threshold: 2, broken_threshold: 1,
    },
    review_cycles: [
      { id: "weekly", title: "주 1회 · 계좌 손실률·비중 점검", every_days: 7 },
      { id: "monthly", title: "월 1회 · 메모리 신호표 점검", every_days: 30 },
      { id: "quarterly", title: "분기 실적 발표 때 · 논리 재확인", every_days: 92 },
    ],
    principles: [
      "손절선은 주문이나 알림으로 미리 걸어 둔다",
      "손절선을 아래로 옮기지 않는다",
      "평단 회복 목적의 물타기는 하지 않는다 (근거가 강화된 경우만 예외)",
      "연속 손실이 나면 비중을 줄이고 쉰다",
      "정리한 자금을 같은 테마에 바로 재투입하지 않는다",
    ],
    simulator_presets: [-20, -30, -50],
    price_cache_minutes: 5,
    notify: { enabled: false, email: false, telegram: false },
  };

  // ─────────────────────────────────────────────────────────────
  // 1. 저장소 읽기·쓰기
  // ─────────────────────────────────────────────────────────────
  const rules = () => {
    const saved = (Store.get("invest.rules", []) || []).find((x) => x.id === "rules");
    const r = Object.assign({}, DEFAULT_RULES, saved ? saved.data : {});
    r.auto_stop = Object.assign({}, DEFAULT_RULES.auto_stop, r.auto_stop || {}); // 빠진 값은 기본값으로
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
      price, open, active: open || inWin(p.pre) || inWin(p.post), state, closes: confirmed,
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
    const key = [...syms, fxSym].join(",");
    const cache = Store.get("cache.invest.prices", null);
    // 장이 열려 있으면 1분, 닫혀 있으면 규칙의 캐시 시간(기본 5분)
    const ttl = (cache && cache.active ? 1 : r.price_cache_minutes) * 60000;
    const fresh = cache && cache.key === key && Date.now() - cache.at < ttl;
    if (!force && fresh) { market = { data: cache.data, fx: cache.fx, at: cache.at, err: "", active: cache.active }; return; }
    if (!syms.length) { market = { data: {}, fx: null, at: 0, err: "" }; return; }
    try {
      const ask = [...new Set([...syms.flatMap(candidates), fxSym])];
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
      const active = syms.some((s) => data[s] && data[s].active);
      market = { data, fx, at: Date.now(), err: "", active };
      Store.set("cache.invest.prices", { key, at: market.at, data, fx, active });
    } catch (e) {
      // 통째로 실패: 마지막으로 받은 값이 있으면 그걸 쓰고 '갱신 실패' 표시
      market = cache ? { data: cache.data, fx: cache.fx, at: cache.at, err: e.message || "연결 오류" } : { data: {}, fx: null, at: 0, err: e.message || "연결 오류" };
    }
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
    const cfg = r.auto_stop;
    const stops = pos.list.map((x) => {
      const q = prices[x.symbol] || {};
      const closes = q.closes || [];
      const hd = r.holdings.find((y) => y.symbol === x.symbol) || {};
      const lines = L.autoStop(x.avg_price, closes, cfg, hd.buy_date || null);
      const status = q.manual || !closes.length ? { level: "unknown", label: "판정 불가 · 시세 이력 없음" } : L.stopStatus(lines, x.lastClose, x.price, x.open);
      const ind = L.indicators(closes, x.price);
      const overWeight = weights.find((w) => w.symbol === x.symbol && w.level !== "ok");
      const op = L.opinion({ status, plPct: x.plPct, price: x.price, ind, cfg, overWeight });
      return { pos: x, lines, status, ind, op, dist: L.distancePct(lines.violate, x.price), lossAt: L.lossAtStop(lines.violate, x, fx) };
    });
    const checks = Object.fromEntries([...(r.memory_signals.weak || []), ...(r.memory_signals.broken || [])].map((s) => [s, st("sig:" + s) || {}]));
    const signal = L.signalVerdict(r.memory_signals, checks);
    const reviews = (r.review_cycles || []).map((c) => ({ c, s: L.reviewStatus(c, (st("review:" + c.id) || {}).date, todayKey()) }));

    // 위반·경고 목록 (배너용)
    const alerts = [];
    if (!fx) alerts.push({ lv: "warn", text: "환율을 불러오지 못했습니다 — 요약 탭에서 환율을 직접 입력하세요", tab: "summary" });
    pos.missing.forEach((s) => alerts.push({ lv: "warn", text: `${s} 시세 없음 — 요약 탭에서 현재가를 직접 입력하세요`, tab: "summary" }));
    if (acct.stage) alerts.push({ lv: acct.level, text: `계좌 손실률 ${pct(acct.lossPct)} — ${acct.stage.title}(기준 ${acct.stage.loss_pct}%): ${acct.stage.action}`, tab: "account" });
    stops.filter((s) => ["violate", "warn", "caution"].includes(s.status.level))
      .forEach((s) => alerts.push({ lv: s.status.level, text: `${s.pos.name} 손절 ${s.status.label} (손절선 ${px(s.lines.violate, s.pos.currency)}) — 의견: ${s.op.title}`, tab: "stops" }));
    weights.filter((w) => w.level !== "ok")
      .forEach((w) => alerts.push({ lv: w.level, text: `${w.title} 비중 ${fmtNum(w.weight, 1)}% (${w.level === "violate" ? "상한" : "경고선"} ${w.level === "violate" ? w.max : w.warn}%)${w.sell ? ` — 약 ${won(w.sell)} 매도 필요` : ""}`, tab: "weights" }));
    if (signal.level !== "ok") alerts.push({ lv: signal.level, text: `메모리 신호표: ${signal.label} (약화 ${signal.nWeak} · 훼손 ${signal.nBroken})`, tab: "weights" });
    reviews.filter((x) => x.s.overdue).forEach((x) => alerts.push({ lv: "warn", text: `${x.c.title} — ${x.s.label}`, tab: "log" }));
    const rank = { violate: 3, warn: 2, caution: 1 };
    alerts.sort((a, b) => (rank[b.lv] || 0) - (rank[a.lv] || 0));
    return { r, prices, fx, fxManual, pos, principal, acct, stops, weights, checks, signal, reviews, alerts };
  }

  // ─────────────────────────────────────────────────────────────
  // 4. 화면 그리기
  // ─────────────────────────────────────────────────────────────
  let E = null; // 마지막 판정 결과
  function renderAll() {
    E = evaluate();
    renderHeader();
    renderAlerts();
    if (!E.r.holdings.length) { renderEmpty(); return; }
    renderSummary(); renderAccount(); renderStops(); renderWeights(); renderLog();
  }

  function renderHeader() {
    const t = market.at ? `시세 ${fmtDateTime(market.at)} 기준 · ${market.active ? "장 중 1분마다 갱신" : E.r.price_cache_minutes + "분마다 갱신"}` : "시세 없음";
    $("#ivSub").textContent = market.err ? `⚠ 시세 갱신 실패 (${market.err}) · 마지막 ${market.at ? fmtDateTime(market.at) : "—"}` : t + " · 지연 시세";
    $("#ivSub").classList.toggle("err", !!market.err);
  }

  function renderAlerts() {
    const box = $("#ivAlerts");
    box.replaceChildren();
    if (!E.r.holdings.length) return;
    const nV = E.alerts.filter((a) => a.lv === "violate").length;
    const nW = E.alerts.filter((a) => a.lv === "warn" || a.lv === "caution").length;
    const lv = nV ? "violate" : nW ? "warn" : "ok";
    box.className = "iv-alerts lv-" + lv;
    box.append(h("div", { class: "iv-alert-head" },
      h("b", { text: lv === "ok" ? "✓ 모든 규칙 정상" : lv === "violate" ? "규칙 위반이 있습니다" : "확인할 경고가 있습니다" }),
      h("span", { text: `위반 ${nV} · 경고 ${nW}` })));
    if (E.alerts.length) {
      box.append(h("ul", null, E.alerts.map((a) => h("li", null, chip(a.lv === "caution" ? "caution" : a.lv),
        h("button", { class: "iv-link", type: "button", text: a.text, onclick: () => showTab(a.tab) })))));
    }
  }

  // 보유 종목이 없을 때 (처음 실행)
  function renderEmpty() {
    ["account", "stops", "weights", "log"].forEach((t) => $("#tab-" + t).replaceChildren(h("p", { class: "muted", text: "먼저 '⚙ 규칙 설정'에서 보유 종목과 규칙을 입력하세요." })));
    $("#tab-summary").replaceChildren(h("div", { class: "iv-empty" },
      h("h2", { text: "처음 오셨네요" }),
      h("p", { text: "보유 종목, 평단, 투자원금, 손절선 같은 개인 정보는 공개 코드에 넣지 않고, 이 화면에서 한 번 입력하면 브라우저와 내 동기화 서버에만 저장됩니다." }),
      h("p", { class: "muted", text: "규칙 설정에서 보유 종목(이름·코드·수량·평단)과 손절 방식을 칸에 입력하고 저장하면 바로 점검이 시작됩니다. 동기화가 켜진 기기라면 다른 기기에도 자동으로 들어갑니다." }),
      h("button", { class: "btn primary", type: "button", text: "⚙ 규칙 설정 열기", onclick: openRules })));
  }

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
  function priceBlock(x) {
    const q = E.prices[x.symbol];
    if (!q) return h("span", { class: "iv-pb" }, h("small", { class: "lv-text-warn", text: "시세를 불러오지 못했습니다" }), manualInput(x.symbol, x.currency));
    if (q.manual) return h("span", { class: "iv-pb" }, h("b", { text: px(q.price, x.currency) }), h("small", { class: "muted", text: "수동 입력값" }));
    const arrow = q.chg > 0 ? "▲" : q.chg < 0 ? "▼" : "";
    return h("span", { class: "iv-pb" },
      h("b", { text: px(q.price, x.currency) }),
      q.chgPct != null ? h("small", { class: updown(q.chg), text: `${arrow} ${px(Math.abs(q.chg), x.currency)} (${q.chgPct > 0 ? "+" : ""}${fmtNum(q.chgPct, 2)}%)` }) : null,
      h("small", { class: "muted", text: `${q.state} · ${q.quality} · ${fmtDateTime(q.time)} 기준` }));
  }
  // 종목 이름 (누르면 그래프)
  const nameBtn = (x) => h("button", { class: "iv-name", type: "button", title: "그래프 보기", onclick: () => openChart(x) }, h("b", { text: x.name }), h("span", { class: "iv-chart-ico", text: " 📈" }));

  // ── 탭1. 요약 ──
  function renderSummary() {
    const { pos, acct, r, stops, fx, fxManual, principal } = E;
    const pl = pos.total - r.account.principal_krw;
    const p = $("#tab-summary");
    p.replaceChildren();
    const stageVal = acct.stage ? `${acct.stage.title} (기준 ${acct.stage.loss_pct}%)` : "점검선 위";
    p.append(h("div", { class: "iv-cards" },
      card("평가금액", won(pos.total), pos.missing.length ? `시세 없는 ${pos.missing.length}종목 제외` : `${pos.list.length}종목 · 원화 환산`),
      card("투자원금 (매수 합산)", principal.total == null ? "환율 필요" : won(principal.total),
        `원화 ${won(principal.krw)}${principal.usd ? ` + $${fmtNum(principal.usd, 2)} × ${principal.fx ? fmtNum(principal.fx, 2) : "?"}원${principal.fxFromRule ? "(매수 환율)" : "(현재 환율)"}` : ""}`),
      card("평가손익", `${pl >= 0 ? "+" : ""}${won(pl)}`, `투자원금 대비 ${pct(acct.lossPct, 2)}`, null, updown(pl)),
      card("계좌 단계", stageVal, `현재 ${pct(acct.lossPct, 1)}` + (acct.next ? ` · 다음 ${acct.next.title}(${acct.next.loss_pct}%)까지 ${pct(acct.next.extraDropPct)}` : " · 모든 점검선 도달"), acct.level)));

    // 종목별 표
    const tb = h("tbody");
    pos.list.forEach((x) => {
      const s = stops.find((y) => y.pos.symbol === x.symbol);
      const plAmt = x.value != null && x.cost != null ? x.value - x.cost : null;
      tb.append(h("tr", null,
        h("td", null, nameBtn(x), h("br"), h("small", { class: "muted", text: `${x.symbol} · ${fmtNum(x.qty, x.qty % 1 ? 2 : 0)}주${x.theme ? " · " + x.theme : ""}` })),
        h("td", { class: "num" }, priceBlock(x)),
        h("td", { class: "num", text: px(x.avg_price, x.currency) }),
        h("td", { class: "num" }, h("b", { class: updown(x.plPct), text: pct(x.plPct, 2) }), h("br"), h("small", { class: updown(plAmt), text: plAmt == null ? "" : `${plAmt > 0 ? "+" : ""}${won(plAmt)}` })),
        h("td", { class: "num", text: won(x.value) }),
        h("td", { class: "num", text: x.weight == null ? "—" : fmtNum(x.weight, 1) + "%" }),
        h("td", null, s ? chip(s.status.level, s.status.level === "ok" ? "정상" : s.status.label.split(" · ")[0]) : null),
        h("td", null, s ? h("span", { class: "iv-op op-" + s.op.action, title: s.op.text, text: s.op.title }) : null)));
    });
    p.append(h("div", { class: "iv-grid2" },
      h("div", { class: "iv-box" }, h("h3", { text: "종목별 현황" }),
        h("div", { class: "iv-scroll" }, h("table", { class: "iv-table" },
          h("thead", null, h("tr", null, ["종목 (누르면 그래프)", "현재가", "평단", "수익률", "평가금액", "비중", "손절 판정", "의견"].map((t) => h("th", { text: t })))), tb)),
        h("p", { class: "muted small" }, fx ? `환율 ${fmtNum(fx, 2)}원${fxManual ? " (수동 입력)" : ""} 기준 원화 환산 · 장 중 1분마다 자동 갱신` : "환율을 불러오지 못했습니다: ", fx ? null : manualInput("FX", "KRW", "환율(원)"))),
      h("div", { class: "iv-box" }, h("h3", { text: "비중" }), donut(pos))));

    // 시나리오 시뮬레이터
    p.append(simulator());
  }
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
        area.replaceChildren(lineChart(pts, x, range, sv ? sv.lines : {}));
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
  function donut(pos) {
    const items = pos.list.filter((x) => x.value > 0);
    const R = 60, r0 = 38, C = 80;
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 160 160");
    svg.setAttribute("class", "iv-donut");
    let a0 = -Math.PI / 2;
    items.forEach((x, i) => {
      const frac = x.value / pos.total;
      const a1 = a0 + frac * Math.PI * 2;
      const big = frac > 0.5 ? 1 : 0;
      const pt = (rad, a) => `${C + rad * Math.cos(a)} ${C + rad * Math.sin(a)}`;
      const path = document.createElementNS(svg.namespaceURI, "path");
      path.setAttribute("d", frac >= 0.9999
        ? `M ${pt(R, 0)} A ${R} ${R} 0 1 1 ${pt(R, Math.PI)} A ${R} ${R} 0 1 1 ${pt(R, 0)} M ${pt(r0, 0)} A ${r0} ${r0} 0 1 0 ${pt(r0, Math.PI)} A ${r0} ${r0} 0 1 0 ${pt(r0, 0)}`
        : `M ${pt(R, a0)} A ${R} ${R} 0 ${big} 1 ${pt(R, a1)} L ${pt(r0, a1)} A ${r0} ${r0} 0 ${big} 0 ${pt(r0, a0)} Z`);
      path.setAttribute("fill", PALETTE[i % PALETTE.length]);
      path.setAttribute("stroke", "var(--card)");
      path.setAttribute("stroke-width", "2");
      const t = document.createElementNS(svg.namespaceURI, "title");
      t.textContent = `${x.name} ${fmtNum(x.weight, 1)}% · ${won(x.value)}`;
      path.append(t);
      svg.append(path);
      a0 = a1;
    });
    const legend = h("ul", { class: "iv-legend" }, items.map((x, i) => h("li", null,
      h("span", { class: "sw", style: `background:${PALETTE[i % PALETTE.length]}` }), h("span", { text: x.name }), h("b", { text: fmtNum(x.weight, 1) + "%" }))));
    return h("div", { class: "iv-donut-wrap" }, svg, legend);
  }

  function simulator() {
    const { r, pos } = E;
    const theme = r.memory_signals.theme || "메모리";
    const box = h("div", { class: "iv-box" }, h("h3", { text: "시나리오 시뮬레이터" }));
    const a = h("input", { type: "range", min: "-70", max: "0", step: "1", value: "0", "aria-label": theme + " 하락률" });
    const b = h("input", { type: "range", min: "-70", max: "0", step: "1", value: "0", "aria-label": "나머지 하락률" });
    const la = h("b"), lb = h("b"), out = h("div", { class: "iv-sim-out" });
    const calc = () => {
      la.textContent = a.value + "%"; lb.textContent = b.value + "%";
      const s = L.simulate(pos, theme, Number(a.value), Number(b.value), r.account.principal_krw, r.account_checkpoints);
      out.replaceChildren(
        card("예상 평가금액", won(s.value), `지금보다 ${won(s.value - pos.total)}`),
        card("투자원금 대비", pct(s.lossPct, 2), "손실률"),
        card("걸리는 점검선", s.stage ? s.stage.title : "없음", s.stage ? s.stage.action : "점검선 위", s.level));
    };
    a.oninput = calc; b.oninput = calc;
    box.append(
      h("label", { class: "iv-slider" }, h("span", { text: `${theme} 종목 일괄 ` }), la, a),
      h("label", { class: "iv-slider" }, h("span", { text: "나머지 종목 " }), lb, b),
      h("div", { class: "chips" }, (r.simulator_presets || []).map((v) => h("button", { class: "chip", type: "button", text: `${theme} ${v}%`, onclick: () => { a.value = v; b.value = 0; calc(); } }))),
      out);
    calc();
    return box;
  }

  // ── 탭2. 계좌 점검선 ──
  function renderAccount() {
    const { acct, pos, r } = E;
    const p = $("#tab-account");
    p.replaceChildren();
    // 게이지: 0% ~ -60% 가로 막대, 점검선 눈금
    const MIN = Math.min(-60, ...r.account_checkpoints.map((c) => c.loss_pct - 5));
    const xOf = (v) => Math.min(100, Math.max(0, (v / MIN) * 100));
    const cur = Math.min(0, acct.lossPct);
    const gauge = h("div", { class: "iv-gauge" },
      h("div", { class: "iv-gauge-fill lv-" + acct.level, style: `width:${xOf(cur)}%` }),
      ...acct.rows.map((c) => h("span", { class: "iv-tick" + (c.reached ? " on" : ""), style: `left:${xOf(c.loss_pct)}%` }, h("small", { text: `${c.loss_pct}%` }))),
      h("span", { class: "iv-now", style: `left:${xOf(cur)}%` }, h("small", { text: `현재 ${pct(acct.lossPct, 1)}` })));
    p.append(h("div", { class: "iv-box" }, h("h3", { text: "투자원금 대비 손실률" }), gauge,
      h("p", { class: "muted small", text: acct.lossPct > 0 ? `현재는 이익 구간입니다 (+${fmtNum(acct.lossPct, 2)}%).` : `왼쪽 0%에서 오른쪽으로 갈수록 손실이 커집니다.` })));

    // 현재 단계 (크게)
    p.append(h("div", { class: "iv-stage lv-" + acct.level },
      h("small", { text: "현재 단계" }),
      h("h2", { text: acct.stage ? `${acct.stage.title} (기준 손실률 ${acct.stage.loss_pct}%)` : "점검선 위 — 정상" }),
      h("p", { class: "iv-stage-action", text: acct.stage ? acct.stage.action : "정해 둔 점검선에 닿지 않았습니다. 규칙대로 보유합니다." }),
      acct.next ? h("small", { text: `다음 ${acct.next.title}(${acct.next.loss_pct}%)까지: 평가금액 ${won(acct.next.gapKRW)} 감소 · 추가 하락 ${pct(acct.next.extraDropPct)}` }) : null));

    const tb = h("tbody");
    acct.rows.forEach((c) => tb.append(h("tr", { class: c.reached ? "iv-reached" : "" },
      h("td", null, h("b", { text: c.title }), h("br"), h("small", { class: "muted", text: `${c.loss_pct}%` })),
      h("td", { class: "num", text: won(c.lineValue) }),
      h("td", { class: "num", text: c.reached ? "도달" : won(c.gapKRW) }),
      h("td", { class: "num", text: c.reached ? "도달" : pct(c.extraDropPct) }),
      h("td", { text: c.action }))));
    p.append(h("div", { class: "iv-box" }, h("h3", { text: "점검선까지 남은 거리" }),
      h("div", { class: "iv-scroll" }, h("table", { class: "iv-table" },
        h("thead", null, h("tr", null, ["점검선", "그 선의 평가금액", "(a) 남은 금액", "(b) 추가 하락률", "행동"].map((t) => h("th", { text: t })))), tb)),
      h("p", { class: "muted small", text: `현재 평가금액 ${won(pos.total)} · 투자원금 ${won(r.account.principal_krw)}` })));
  }

  // ── 탭3. 종목별 손절 ──
  function renderStops() {
    const p = $("#tab-stops");
    p.replaceChildren();
    const c = E.r.auto_stop;
    p.append(h("div", { class: "iv-box iv-rulebox" },
      h("h3", { text: "자동 손절 규칙 (모든 종목 공통)" }),
      h("ul", { class: "iv-rule-list" },
        h("li", null, h("b", { text: "손절선" }), ` = 평단 ${c.loss_pct}% 와 최근 ${c.high_days}거래일 최고 종가 ${c.trail_pct}% 중 높은 가격 → 종가가 이 아래면 '위반'`),
        h("li", null, h("b", { text: "경고선" }), ` = 평단 ${c.loss_warn_pct}% 와 최고 종가 ${c.trail_warn_pct}% 중 높은 가격 → 종가가 이 아래면 '경고'`),
        h("li", null, "장 중에만 선 아래로 내려오면 '주의'(종가 확인 후 판단)"),
        h("li", null, `손실 중에는 평단 기준이, 크게 오른 뒤에는 고점 기준이 적용돼 이익을 지킵니다. 숫자는 ⚙ 규칙 설정에서 바꿀 수 있지만, 손절선을 낮추는 변경은 '규칙 위반'으로 기록됩니다.`))));
    E.stops.forEach((s) => {
      const x = s.pos;
      const bd = (E.r.holdings.find((y) => y.symbol === x.symbol) || {}).buy_date;
      const basis = s.lines.basis === "high" ? `${bd ? "매수 후" : "최근"} 고점 ${px(s.lines.high, x.currency)} 기준 ${c.trail_pct}%` : s.lines.basis === "avg" ? `평단 기준 ${c.loss_pct}%` : "—";
      const broken = s.dist != null && s.dist > 0; // 현재가가 이미 손절선 아래
      const nowPL = x.value != null && x.cost != null ? x.value - x.cost : null;
      const body = h("div", { class: "iv-stop-grid" },
        kv("현재가", px(x.price, x.currency) + (x.open ? " (장중)" : "")),
        kv("직전 확정 종가", px(x.lastClose, x.currency)),
        kv("손절선", px(s.lines.violate, x.currency)),
        kv("경고선", px(s.lines.warn, x.currency)),
        kv("적용 기준", basis),
        kv("손절선까지", s.dist == null ? "—" : broken ? `이미 이탈 (손절선이 ${fmtNum(s.dist, 1)}% 위)` : `${pct(s.dist, 2)} 더 내리면 닿음`),
        broken
          ? kv("지금 정리 시 손익(평단 대비)", nowPL == null ? "—" : (nowPL >= 0 ? "+" : "") + won(nowPL))
          : kv("손절선에서 정리 시 손익", s.lossAt == null ? "—" : (s.lossAt >= 0 ? "+" : "") + won(s.lossAt)),
        kv("수익률", pct(x.plPct, 2)));
      const op = s.op;
      p.append(h("div", { class: "iv-box iv-stop lv-" + s.status.level },
        h("div", { class: "iv-stop-head" }, nameBtn(x), h("small", { class: "muted", text: x.symbol }), chip(s.status.level, s.status.label)),
        body,
        h("div", { class: "iv-opinion op-" + op.action },
          h("div", null, h("small", { class: "muted", text: "트레이더 의견 " }), h("b", { text: op.title })),
          h("p", { text: op.text }),
          op.why.length ? h("small", { class: "muted", text: "근거: " + op.why.join(" · ") }) : null)));
    });
    p.append(h("p", { class: "muted small", text: "트레이더 의견은 정해 둔 규칙과 이동평균·RSI·수익률·비중으로 자동 계산한 참고 의견이며 투자 자문이 아닙니다." }));
    // 변경 이력
    const log = stoplog().slice().sort((a, b) => b.at - a.at);
    p.append(h("div", { class: "iv-box" }, h("h3", { text: "손절 규칙 변경 이력" }),
      log.length ? h("ul", { class: "iv-history" }, log.map((l) => h("li", { class: l.lowered ? "lv-text-violate" : "" },
        h("small", { class: "muted", text: fmtDateTime(l.at) + " · " }),
        `${l.name} ${l.field}: ${l.from} → ${l.to}`,
        l.lowered ? h("b", { text: l.applied ? " · 손절선 하향 (규칙 위반, 적용됨)" : " · 손절선 하향 시도 (규칙 위반, 취소)" }) : " · 상향"))) : h("p", { class: "muted small", text: "변경 이력이 없습니다." })));
  }
  const kv = (k, v) => h("div", { class: "iv-kv" }, h("small", { class: "muted", text: k }), h("b", { text: v }));

  // ── 탭4. 비중 상한 · 메모리 신호표 ──
  function renderWeights() {
    const p = $("#tab-weights");
    p.replaceChildren();
    const box = h("div", { class: "iv-box" }, h("h3", { text: "비중 상한" }));
    E.weights.forEach((w) => {
      const scale = Math.max(100, w.weight);
      box.append(h("div", { class: "iv-wrow" },
        h("div", { class: "iv-wrow-head" }, h("b", { text: w.title }), h("span", { text: `${fmtNum(w.weight, 1)}% / 상한 ${w.max}%${w.warn != null ? ` (경고 ${w.warn}%)` : ""}` }), chip(w.level)),
        h("div", { class: "iv-bar" },
          h("span", { class: "iv-bar-fill lv-" + w.level, style: `width:${(w.weight / scale) * 100}%` }),
          h("span", { class: "iv-bar-limit", style: `left:${(w.max / scale) * 100}%`, title: `상한 ${w.max}%` }),
          w.warn != null ? h("span", { class: "iv-bar-limit warn", style: `left:${(w.warn / scale) * 100}%`, title: `경고 ${w.warn}%` }) : null),
        w.sell ? h("small", { class: "lv-text-violate", text: `상한까지 줄이려면 약 ${won(w.sell)} 매도 필요 (매도 대금은 계좌 평가금액에서 빠진다고 보고 계산)` }) : null));
    });
    p.append(box);

    // 신호표
    const cfg = E.r.memory_signals;
    const sig = h("div", { class: "iv-box" },
      h("div", { class: "iv-stop-head" }, h("h3", { text: `${cfg.theme || "메모리"} 논리 신호표` }), chip(E.signal.level, E.signal.label)),
      h("p", { class: "muted small", text: `약화 신호 ${cfg.weak_threshold}개 이상 → 비중 축소 검토 · 훼손 신호 ${cfg.broken_threshold}개 이상 → 가격 무관 정리` }));
    [["약화 신호", cfg.weak], ["훼손 신호", cfg.broken]].forEach(([title, list]) => {
      sig.append(h("h4", { text: title }));
      (list || []).forEach((s) => {
        const cur = st("sig:" + s) || {};
        const memo = h("input", { type: "text", value: cur.memo || "", placeholder: "메모", maxlength: "200", "aria-label": s + " 메모" });
        memo.onchange = () => { setSt("sig:" + s, { ...(st("sig:" + s) || {}), memo: memo.value.slice(0, 200) }); App.toast("메모 저장"); };
        sig.append(h("div", { class: "iv-sig" },
          h("label", null, h("input", { type: "checkbox", checked: !!cur.checked, onchange: (e) => {
            setSt("sig:" + s, { ...(st("sig:" + s) || {}), checked: e.target.checked, date: todayKey() }); renderAll(); showTab("weights");
          } }), h("span", { text: s })),
          h("small", { class: "muted", text: cur.date ? `마지막 점검 ${cur.date}` : "점검 기록 없음" }),
          h("button", { class: "tool-btn", type: "button", text: "오늘 점검함", title: "체크는 그대로 두고 점검 날짜만 기록", onclick: () => {
            setSt("sig:" + s, { ...(st("sig:" + s) || {}), date: todayKey() }); renderAll(); showTab("weights");
          } }),
          memo));
      });
    });
    p.append(sig);
  }

  // ── 탭5. 규칙 · 기록 ──
  function renderLog() {
    const p = $("#tab-log");
    p.replaceChildren();
    p.append(h("div", { class: "iv-box" }, h("h3", { text: "실행 원칙" }), h("ol", { class: "iv-principles" }, E.r.principles.map((t) => h("li", { text: t })))));

    // 점검 주기
    const rv = h("div", { class: "iv-box" }, h("h3", { text: "점검 주기" }));
    E.reviews.forEach(({ c, s }) => {
      const last = (st("review:" + c.id) || {}).date;
      rv.append(h("div", { class: "iv-sig" },
        h("b", { text: c.title }),
        h("small", { class: "muted", text: last ? `마지막 완료 ${last}` : "완료 기록 없음" }),
        chip(s.level, s.label),
        h("button", { class: "tool-btn", type: "button", text: "오늘 완료", onclick: () => { setSt("review:" + c.id, { date: todayKey() }); renderAll(); showTab("log"); } })));
    });
    p.append(rv);

    // 매매 기록
    const list = trades().slice().sort((a, b) => (b.date + b.id).localeCompare(a.date + a.id));
    const comp = L.compliance(list);
    const f = {
      date: h("input", { type: "date", value: todayKey(), "aria-label": "날짜" }),
      sym: h("select", { "aria-label": "종목" }, E.r.holdings.map((x) => h("option", { value: x.name, text: x.name })), h("option", { value: "기타", text: "기타" })),
      side: h("select", { "aria-label": "매수/매도" }, h("option", { text: "매수" }), h("option", { text: "매도" })),
      qty: numInput("", { placeholder: "수량", "aria-label": "수량" }),
      price: numInput("", { placeholder: "가격", "aria-label": "가격" }),
      reason: h("input", { type: "text", placeholder: "사유", maxlength: "200", "aria-label": "사유" }),
      ok: h("select", { "aria-label": "원칙 준수 여부" }, h("option", { value: "예", text: "원칙 준수: 예" }), h("option", { value: "아니오", text: "원칙 준수: 아니오" })),
    };
    const add = (e) => {
      e.preventDefault();
      if (!f.date.value || !(Number(unc(f.qty.value)) > 0) || !(Number(unc(f.price.value)) > 0)) { App.toast("날짜, 수량, 가격을 입력하세요"); return; }
      Store.set("invest.trades", [...trades(), { id: uid(), date: f.date.value, name: f.sym.value, side: f.side.value, qty: Number(unc(f.qty.value)), price: Number(unc(f.price.value)), reason: f.reason.value.slice(0, 200), followed: f.ok.value }]);
      renderAll(); showTab("log"); App.toast("매매 기록 추가");
    };
    const tb = h("tbody");
    list.forEach((t) => tb.append(h("tr", null,
      h("td", { text: t.date }), h("td", { text: t.name }), h("td", { text: t.side }),
      h("td", { class: "num", text: fmtNum(t.qty, t.qty % 1 ? 2 : 0) }), h("td", { class: "num", text: fmtNum(t.price, t.price % 1 ? 2 : 0) }),
      h("td", { text: t.reason || "" }), h("td", null, chip(t.followed === "예" ? "ok" : "violate", t.followed)),
      h("td", null, h("button", { class: "icon-btn small", type: "button", title: "삭제", text: "✕", onclick: () => {
        if (!App.ask("이 매매 기록을 삭제할까요?")) return;
        Store.set("invest.trades", trades().filter((x) => x.id !== t.id)); renderAll(); showTab("log");
      } })))));
    p.append(h("div", { class: "iv-box" },
      h("div", { class: "iv-stop-head" }, h("h3", { text: "매매 기록" }),
        h("span", { class: "iv-comp", text: comp.pct == null ? "원칙 준수율 —" : `원칙 준수율 ${fmtNum(comp.pct, 0)}% (${comp.yes}/${comp.n})` })),
      h("form", { class: "iv-trade-form", onsubmit: add }, f.date, f.sym, f.side, f.qty, f.price, f.reason, f.ok, h("button", { class: "btn primary", type: "submit", text: "기록" })),
      list.length ? h("div", { class: "iv-scroll" }, h("table", { class: "iv-table" },
        h("thead", null, h("tr", null, ["날짜", "종목", "구분", "수량", "가격", "사유", "원칙 준수", ""].map((t) => h("th", { text: t })))), tb))
        : h("p", { class: "muted small", text: "매매 기록이 없습니다." })));
  }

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
      auto: clone(cur.auto_stop),
      themes: Object.entries((cur.weight_limits || {}).themes || {}).map(([name, c]) => ({ name, max: c.max_pct, warn: c.warn_pct ?? "" })),
      single: (cur.weight_limits || {}).single_max_pct ?? "",
      singleWarn: (cur.weight_limits || {}).single_warn_pct ?? "",
      per: Object.entries((cur.weight_limits || {}).per_symbol || {}).map(([symbol, c]) => ({ symbol, max: c.max_pct, warn: c.warn_pct ?? "" })),
      cps: clone(cur.account_checkpoints || []),
      sig: clone(cur.memory_signals),
      cycles: clone(cur.review_cycles || []),
      principles: (cur.principles || []).join("\n"),
      presets: (cur.simulator_presets || []).join(", "),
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
      const hold = sec("② 보유 종목", "한국 주식은 6자리 숫자만 적어도 됩니다(예: 005930). 미국은 MU처럼 영문 코드. 손절선은 아래 '자동 손절 규칙'으로 모든 종목에 똑같이 계산합니다.");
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
            field("매수일 (선택 · 적으면 그날 이후 고점만 손절 기준에 씀)", r.buy_date || "", (v) => (r.buy_date = v || null), { type: "date" }))));
      });
      hold.append(addBtn("+ 종목 추가", () => D.rows.push({ name: "", symbol: "", qty: "", avg_price: "", currency: "KRW", theme: null })));
      body.append(hold);

      // ②-1 자동 손절 규칙 (모든 종목 공통)
      const A = D.auto;
      body.append(sec("②-1 자동 손절 규칙 (모든 종목 공통)", "손절선 = 평단 기준과 최근 고점 기준 중 높은 가격. % 는 음수로 적습니다. 숫자를 더 작게(예: -8 → -10) 바꾸면 손절선을 낮추는 것이라 '규칙 위반'으로 기록됩니다.",
        h("div", { class: "iv-frow" },
          field("평단 기준 손절 (%)", A.loss_pct, (v) => (A.loss_pct = v), { type: "number" }),
          field("평단 기준 경고 (%)", A.loss_warn_pct, (v) => (A.loss_warn_pct = v), { type: "number" }),
          field("고점 기준 손절 (%)", A.trail_pct, (v) => (A.trail_pct = v), { type: "number" }),
          field("고점 기준 경고 (%)", A.trail_warn_pct, (v) => (A.trail_warn_pct = v), { type: "number" })),
        h("div", { class: "iv-frow" },
          field("고점을 찾는 기간 (최근 거래일 수)", A.high_days, (v) => (A.high_days = v), { type: "number" }),
          field("과열로 보는 RSI", A.rsi_hot, (v) => (A.rsi_hot = v), { type: "number" }),
          field("일부 익절을 검토할 수익률 (%)", A.take_profit_pct, (v) => (A.take_profit_pct = v), { type: "number" }))));

      // ③ 비중 상한
      const wt = sec("③ 비중 상한", "계좌 평가금액 중 비중이 상한을 넘으면 '위반', 경고선을 넘으면 '경고'입니다.",
        h("div", { class: "iv-frow" },
          field("모든 종목 공통 상한 (%)", D.single, (v) => (D.single = v), { type: "number", step: "any" }),
          field("공통 경고선 (%, 비우면 없음)", D.singleWarn, (v) => (D.singleWarn = v), { type: "number", step: "any" })));
      wt.append(h("p", { class: "small", text: "테마 합산 상한" }));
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

      // ④ 계좌 점검선
      const cp = sec("④ 계좌 점검선", "투자원금 대비 손실률이 이 선에 닿으면 해당 행동을 크게 보여 줍니다. 손실률은 음수로 적습니다 (예: -25).");
      D.cps.forEach((c, i) => cp.append(h("div", { class: "iv-frow" },
        field("손실률 (%)", c.loss_pct, (v) => (c.loss_pct = v), { type: "number", step: "any", max: "0" }),
        field("이름", c.title, (v) => (c.title = v), { maxlength: "30" }),
        field("행동", c.action, (v) => (c.action = v), { maxlength: "100", wide: true }),
        select("등급", c.level || "warn", [["warn", "경고 (노랑)"], ["violate", "위반 (빨강)"]], (v) => (c.level = v)),
        delBtn(() => D.cps.splice(i, 1)))));
      cp.append(addBtn("+ 점검선 추가", () => D.cps.push({ loss_pct: -30, title: "", action: "", level: "warn" })));
      body.append(cp);

      // ⑤ 신호표
      const area = (label, value, set) => { const t = h("textarea", { rows: "3", "aria-label": label }); t.value = value; t.oninput = () => set(t.value); return h("label", { class: "iv-f wide" }, h("small", { text: label }), t); };
      body.append(sec("⑤ 논리 신호표", "한 줄에 신호 하나씩 적습니다.",
        h("div", { class: "iv-frow" },
          field("신호표 이름(테마)", D.sig.theme || "", (v) => (D.sig.theme = v.trim()), { maxlength: "20" }),
          field("약화 신호 몇 개 이상이면 '비중 축소 검토'", D.sig.weak_threshold, (v) => (D.sig.weak_threshold = v), { type: "number", min: "1", step: "1" }),
          field("훼손 신호 몇 개 이상이면 '가격 무관 정리'", D.sig.broken_threshold, (v) => (D.sig.broken_threshold = v), { type: "number", min: "1", step: "1" })),
        h("div", { class: "iv-frow" },
          area("약화 신호", (D.sig.weak || []).join("\n"), (v) => (D.sig.weak = v.split("\n").map((s) => s.trim()).filter(Boolean))),
          area("훼손 신호", (D.sig.broken || []).join("\n"), (v) => (D.sig.broken = v.split("\n").map((s) => s.trim()).filter(Boolean))))));

      // ⑥ 점검 주기 · 원칙 · 기타
      const cy = sec("⑥ 점검 주기", "마지막 완료일로부터 이 일수가 지나면 '점검 지연'으로 표시합니다.");
      D.cycles.forEach((c, i) => cy.append(h("div", { class: "iv-frow" },
        field("이름", c.title, (v) => (c.title = v), { maxlength: "50", wide: true }),
        field("주기 (일)", c.every_days, (v) => (c.every_days = v), { type: "number", min: "1", step: "1" }),
        delBtn(() => D.cycles.splice(i, 1)))));
      cy.append(addBtn("+ 점검 주기 추가", () => D.cycles.push({ id: "c" + uid(), title: "", every_days: 30 })));
      body.append(cy);
      body.append(sec("⑦ 실행 원칙 · 기타", null,
        area("실행 원칙 (한 줄에 하나)", D.principles, (v) => (D.principles = v)),
        h("div", { class: "iv-frow" },
          field("시뮬레이터 버튼 (%, 쉼표로 구분)", D.presets, (v) => (D.presets = v)),
          field("시세 캐시 (분)", D.cache, (v) => (D.cache = v), { type: "number", min: "1", step: "1" }))));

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
        auto_stop: Object.fromEntries(Object.entries(D.auto).map(([k, v]) => [k, num(v)])),
        weight_limits: { themes, single_max_pct: num(D.single), ...(num(D.singleWarn) != null ? { single_warn_pct: num(D.singleWarn) } : {}), per_symbol },
        account_checkpoints: D.cps.map((c) => ({ ...c, loss_pct: num(c.loss_pct) })),
        memory_signals: { ...D.sig, weak_threshold: num(D.sig.weak_threshold) || 2, broken_threshold: num(D.sig.broken_threshold) || 1 },
        review_cycles: D.cycles.filter((c) => c.title).map((c) => ({ ...c, every_days: num(c.every_days) || 7 })),
        principles: D.principles.split("\n").map((s) => s.trim()).filter(Boolean),
        simulator_presets: D.presets.split(",").map((s) => num(s.trim())).filter((v) => v != null),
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
  function showTab(id) {
    $$(".iv-tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === id));
    $$(".iv-panel").forEach((p) => p.classList.toggle("hidden", p.id !== "tab-" + id));
    Store.set("invest.tab", id);
  }

  let timer = null;
  async function refresh(force) {
    const btn = $("#ivRefresh");
    btn.disabled = true;
    await loadPrices(force);
    renderAll();
    btn.disabled = false;
    clearTimeout(timer);
    // 장이 열려 있으면 대시보드처럼 1분마다, 닫혀 있으면 캐시 시간마다 다시 받기
    timer = setTimeout(() => (document.hidden ? null : refresh()), (market.active ? 1 : rules().price_cache_minutes) * 60000);
  }

  window.addEventListener("DOMContentLoaded", () => {
    $$(".iv-tab").forEach((b) => b.addEventListener("click", () => showTab(b.dataset.tab)));
    $("#ivRefresh").addEventListener("click", () => refresh(true));
    $("#ivRulesBtn").addEventListener("click", openRules);
    App.on("resume", () => refresh());
    App.on("sync-updated", () => renderAll()); // 다른 기기에서 바뀐 규칙·기록 반영
    showTab(Store.get("invest.tab", "summary"));
    renderAll();
    refresh();
  });
})();
