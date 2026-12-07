// =====================================================================
// market.js — ③ 주요 증시 위젯 (주요 지수 + 주요 종목)
// 데이터: Yahoo Finance 비공식 일괄 조회(spark) — 한 번에 여러 종목
//   · 브라우저 직접 호출이 막혀 있어 App.fetchRelay(중계)를 거칩니다.
//   · 확인할 수 없는 수치는 만들지 않습니다. 실패하면 마지막 성공 값 + 시각을 표시.
//   · 장이 열려 있으면 5분, 모두 닫혀 있으면 60분마다 갱신 (config.js에서 변경)
// 나중에 다른 금융 API로 바꾸려면 fetchQuotes() 함수만 교체하면 됩니다.
// =====================================================================

(() => {
  const { h, $, fmtNum } = App;
  const CHUNK = 10; // 한 번에 요청할 종목 수
  let timer = null;
  let loading = false;

  // ── 종목 목록 (config.js + 화면에서 추가한 관심 종목) ──
  const customItems = () => Store.get("market.custom", []);
  function groups() {
    return CONFIG.market.groups.map((g) => g.id === "watch"
      ? { ...g, items: [...g.items, ...customItems().map((x) => ({ ...x, custom: true }))] }
      : g);
  }
  const allItems = () => groups().flatMap((g) => g.items);

  // ── Yahoo 응답 1개 → 필요한 값만 정리 ──
  function parse(resp) {
    const m = resp.meta;
    const closes = (resp.indicators && resp.indicators.quote && resp.indicators.quote[0].close) || [];
    const rows = (resp.timestamp || []).map((t, i) => ({ t, c: closes[i] })).filter((x) => typeof x.c === "number");
    const price = typeof m.regularMarketPrice === "number" ? m.regularMarketPrice : rows.length ? rows[rows.length - 1].c : null;
    if (price == null) throw new Error("가격 없음");

    // 전일(직전 거래일) 종가 찾기: 마지막 일봉이 오늘 것이면 그 앞, 아니면 마지막 일봉
    const off = m.gmtoffset || 0;
    const dayOf = (sec) => Math.floor((sec + off) / 86400); // 거래소 현지 날짜 번호
    let prev = m.chartPreviousClose;
    if (rows.length) {
      const last = rows[rows.length - 1];
      if (dayOf(last.t) >= dayOf(m.regularMarketTime) && rows.length >= 2) prev = rows[rows.length - 2].c;
      else if (dayOf(last.t) < dayOf(m.regularMarketTime)) prev = last.c;
    }
    const change = price - prev;
    return {
      price, prev, change, pct: prev ? (change / prev) * 100 : 0,
      marketTime: m.regularMarketTime * 1000, // 데이터 기준 시각
      type: m.instrumentType, gmtoffset: off, ctp: m.currentTradingPeriod,
      exchange: m.fullExchangeName || m.exchangeName || "",
    };
  }

  // ── 데이터 받아오기 (여기만 바꾸면 다른 API로 교체 가능) ──
  async function fetchQuotes(symbols) {
    const url = "https://query1.finance.yahoo.com/v7/finance/spark?symbols=" +
      symbols.map(encodeURIComponent).join(",") + "&range=5d&interval=1d";
    const { text, via } = await App.fetchRelay(url);
    const j = JSON.parse(text);
    const out = {};
    ((j.spark && j.spark.result) || []).forEach((r) => {
      try {
        if (r.response && r.response[0]) out[r.symbol] = parse(r.response[0]);
      } catch { /* 이 종목만 건너뜀 */ }
    });
    return { out, via };
  }

  // ── 장 상태 판단 (정규장·장전·장후·장 마감·주말 휴장) ──
  function stateOf(q, nowMs = Date.now()) {
    const now = nowMs / 1000;
    // 환율·선물은 거의 24시간 거래 → 최근 30분 안에 시세가 있으면 '거래 중'
    if (q.type === "CURRENCY" || q.type === "FUTURE" || q.type === "CRYPTOCURRENCY") {
      return now - q.marketTime / 1000 < 30 * 60 ? { key: "open", label: "거래 중" } : { key: "closed", label: "거래 쉼" };
    }
    const local = new Date((now + q.gmtoffset) * 1000);
    if (local.getUTCDay() === 0 || local.getUTCDay() === 6) return { key: "closed", label: "주말 휴장" };
    const p = q.ctp;
    if (p && p.regular && now >= p.regular.start && now < p.regular.end) return { key: "open", label: "정규장" };
    if (p && p.pre && now >= p.pre.start && now < p.pre.end) return { key: "pre", label: "장전" };
    if (p && p.post && now >= p.post.start && now < p.post.end) return { key: "post", label: "장후" };
    return { key: "closed", label: "장 마감·휴장" };
  }
  // 가격의 성격: 실시간이 아님을 분명히 표시
  function qualityOf(q, st) {
    // 4일 넘게 새 시세가 없으면 오래된 데이터로 경고 (거래가 뜸한 선물 등)
    if (Date.now() - q.marketTime > 4 * 864e5) return "⚠ 오래된 데이터";
    // 최근 30분 안의 시세면 거래 중인 '지연 시세' (DXY처럼 거의 24시간 거래되는 지수 포함)
    if (st.key === "open" || Date.now() - q.marketTime < 30 * 60 * 1000) return "지연 시세";
    if (q.type === "CURRENCY" || q.type === "FUTURE") return "최근 시세";
    return "종가";
  }

  // ── 숫자 모양 ──
  function priceText(item, v) {
    const d = item.digits ?? 2;
    const n = fmtNum(v, d);
    if (item.unit === "$") return "$" + n;
    if (item.unit === "원") return n + "원";
    if (item.unit === "%") return n + "%";
    return n;
  }
  function changeText(item, q) {
    const d = item.digits ?? 2;
    const arrow = q.change > 0 ? "▲" : q.change < 0 ? "▼" : "-";
    const unit = item.unit === "%" ? "%p" : "";
    return `${arrow} ${fmtNum(Math.abs(q.change), d)}${unit} (${q.pct >= 0 ? "+" : ""}${q.pct.toFixed(2)}%)`;
  }
  const dirClass = (q) => (q.change > 0 ? "up" : q.change < 0 ? "down" : "flat");

  // ── 불러오기 ──
  async function load() {
    if (loading) return;
    loading = true;
    const btn = $("#marketRefresh");
    btn.classList.add("spin");

    const cache = Store.get("cache.market", { quotes: {} });
    const symbols = [...new Set(allItems().map((x) => x.symbol))];
    const chunks = [];
    for (let i = 0; i < symbols.length; i += CHUNK) chunks.push(symbols.slice(i, i + CHUNK));

    // 중계 서버에 부담을 덜 주도록 묶음을 하나씩 차례로 요청, 실패하면 2초 뒤 한 번 더 시도
    const results = [];
    for (const c of chunks) {
      try {
        results.push({ status: "fulfilled", value: await fetchQuotes(c) });
      } catch {
        await new Promise((r) => setTimeout(r, 2000));
        try { results.push({ status: "fulfilled", value: await fetchQuotes(c) }); }
        catch (err) { results.push({ status: "rejected", reason: err }); }
      }
    }
    const now = Date.now();
    let okCount = 0;
    const vias = new Set();
    results.forEach((r) => { if (r.status === "fulfilled") vias.add(r.value.via); });
    symbols.forEach((sym) => {
      const got = results.map((r) => r.status === "fulfilled" && r.value.out[sym]).find(Boolean);
      if (got) {
        cache.quotes[sym] = { ...got, savedAt: now, failed: false };
        okCount++;
      } else if (cache.quotes[sym]) {
        cache.quotes[sym].failed = true; // 이번에 실패 → 예전 값을 흐리게 표시
      }
    });
    cache.lastTry = now;
    if (okCount) { cache.okTime = now; cache.via = [...vias].join(", "); }
    cache.failCount = symbols.length - okCount;

    render(cache);
    schedule(cache);                 // 다음 갱신 시각(nextAt)을 정한 뒤
    Store.set("cache.market", cache); // 저장
    btn.classList.remove("spin");
    loading = false;
  }

  // 다음 갱신 예약: 장이 하나라도 열려 있으면 짧게, 아니면 길게 (불필요한 호출 줄이기)
  function schedule(cache) {
    clearTimeout(timer);
    const anyOpen = allItems().some((it) => {
      const q = cache.quotes[it.symbol];
      if (!q || q.type === "CURRENCY" || q.type === "FUTURE") return false;
      return stateOf(q).key !== "closed";
    });
    const min = anyOpen ? CONFIG.market.refreshMinutes : CONFIG.market.closedRefreshMinutes;
    cache.nextAt = Date.now() + min * 60000;
    timer = setTimeout(load, min * 60000);
    const st = $("#marketStatusNext");
    if (st) st.textContent = ` · 다음 갱신 ${App.fmtTime(cache.nextAt)}${anyOpen ? "" : " (장 마감 중이라 간격을 늘림)"}`;
  }

  // ── 화면 그리기 ──
  function render(cache) {
    const body = $("#marketBody");
    body.innerHTML = "";
    const wrap = h("div", { class: "mk-groups" });
    const cols = new Map(); // 칸 이름 → 칸 상자 (주요 지수 | 주요 종목)
    const colOf = (g) => {
      const name = g.col || "";
      if (!cols.has(name)) {
        const c = h("div", { class: "mk-col" + (name === "환율" ? " mk-col-fx" : "") }, name ? h("h3", { class: "mk-col-title", text: name }) : null);
        cols.set(name, c); wrap.append(c);
      }
      return cols.get(name);
    };

    groups().forEach((g) => {
      const box = h("div");
      // 그룹 제목 + 대표 지수의 장 상태 (config의 rep, 없으면 미국: S&P500, 한국: KOSPI)
      const repSym = g.rep || (g.id === "us" ? "^GSPC" : g.id === "kr" ? "^KS11" : null);
      const rep = repSym && cache.quotes[repSym];
      const st = rep ? stateOf(rep) : null;
      box.append(h("div", { class: "mk-group-title" }, h("span", { text: g.title }),
        st ? h("span", { class: "mk-state " + st.key, text: st.label }) : null));

      g.items.forEach((it) => {
        const q = cache.quotes[it.symbol];
        const row = h("div", { class: "mk-row" + (q && q.failed ? " stale" : "") });
        const name = h("div", { class: "mk-name" }, h("span", { text: it.name }));
        if (it.custom) {
          name.append(h("button", { class: "mk-del", type: "button", title: "관심 종목에서 삭제", text: "✕", onclick: () => removeCustom(it.symbol) }));
        }
        row.append(name);
        if (!q) {
          row.append(h("div", { class: "mk-right" }, h("div", { class: "mk-price muted", text: "—" }), h("div", { class: "mk-chg muted", text: "데이터 없음" })));
          row.append(h("div", { class: "mk-sub", text: it.note || it.symbol }));
        } else {
          const s = stateOf(q);
          const sub = q.failed
            ? `갱신 실패 · ${App.fmtDateTime(q.savedAt)} 받은 값`
            : `${qualityOf(q, s)} · ${App.fmtDateTime(q.marketTime)} 기준${it.note ? " · " + it.note : ""}`;
          row.append(h("div", { class: "mk-right" },
            h("div", { class: "mk-price", text: priceText(it, q.price), title: `${it.symbol} · ${q.exchange}` }),
            h("div", { class: "mk-chg " + dirClass(q), text: changeText(it, q) })));
          row.append(h("div", { class: "mk-sub" + (q.failed ? " down" : ""), text: sub }));
        }
        box.append(row);
      });
      colOf(g).append(box);
    });
    body.append(wrap);

    // 상태 줄: 출처·업데이트 시각·실패 여부
    const status = h("p", { class: "status" });
    if (!cache.okTime) {
      status.classList.add("err");
      status.append("데이터를 불러오지 못했습니다. 잠시 후 ↻ 를 눌러 주세요.");
    } else if (cache.failCount) {
      status.classList.add("err");
      status.append(`데이터를 불러오지 못했습니다 (${cache.failCount}개 항목) · 마지막 성공 ${App.fmtDateTime(cache.okTime)}`);
    } else {
      status.append(`출처 Yahoo Finance (${cache.via}) · 업데이트 ${App.fmtDateTime(cache.okTime)}`);
    }
    status.append(h("span", { id: "marketStatusNext" }));
    body.append(status);
  }

  // ── 관심 종목 추가 / 삭제 ──
  function removeCustom(symbol) {
    if (!App.ask(`'${symbol}' 을(를) 관심 종목에서 뺄까요?`)) return;
    Store.set("market.custom", customItems().filter((x) => x.symbol !== symbol));
    render(Store.get("cache.market", { quotes: {} }));
  }
  function openAdd() {
    const sym = h("input", { type: "text", placeholder: "종목 코드 (예: 005490.KS, AAPL)", autocapitalize: "characters" });
    const name = h("input", { type: "text", placeholder: "표시 이름 (예: POSCO홀딩스)", maxlength: 20 });
    const unit = h("select", null, ...[["", "단위 없음"], ["$", "달러($)"], ["원", "원"], ["%", "%"]].map(([v, t]) => h("option", { value: v, text: t })));
    const msg = h("p", { class: "muted small" });
    const presets = [["POSCO홀딩스", "005490.KS", "원"], ["포스코퓨처엠", "003670.KS", "원"], ["애플", "AAPL", "$"], ["마이크로소프트", "MSFT", "$"]];
    const chips = h("div", { class: "chips" }, ...presets.map(([n, s, u]) => h("button", { class: "chip", type: "button", text: n, onclick: () => {
      sym.value = s; name.value = n; unit.value = u;
    } })));
    const form = h("form", { onsubmit: async (e) => {
      e.preventDefault();
      const s = sym.value.trim().toUpperCase();
      if (!/^[\w.^=\-]{1,20}$/.test(s)) { msg.textContent = "종목 코드 형식이 올바르지 않습니다."; return; }
      if (allItems().some((x) => x.symbol === s)) { msg.textContent = "이미 목록에 있는 종목입니다."; return; }
      msg.textContent = "Yahoo Finance에서 확인 중…";
      try {
        const { out } = await fetchQuotes([s]);
        if (!out[s]) throw new Error("데이터 없음");
        const item = { name: name.value.trim() || s, symbol: s, unit: unit.value };
        if (unit.value === "원") item.digits = 0;
        Store.set("market.custom", [...customItems(), item]);
        const cache = Store.get("cache.market", { quotes: {} });
        cache.quotes[s] = { ...out[s], savedAt: Date.now(), failed: false };
        Store.set("cache.market", cache);
        render(cache);
        App.closeModal();
        App.toast(`'${item.name}' 을(를) 추가했습니다`);
      } catch {
        msg.textContent = "이 코드로 시세를 찾지 못했습니다(상장되지 않았거나 지원하지 않는 종목, 또는 일시적 연결 실패). 코드를 확인해 주세요.";
      }
    } },
      h("div", { class: "form-grid" },
        h("label", { class: "field full" }, h("span", { text: "종목 코드" }), sym),
        h("label", { class: "field" }, h("span", { text: "표시 이름" }), name),
        h("label", { class: "field" }, h("span", { text: "가격 단위" }), unit)),
      h("p", { class: "muted small", text: "한국 주식은 6자리 코드 뒤에 .KS(코스피) 또는 .KQ(코스닥)를 붙입니다. 코드는 Yahoo Finance 검색에서 확인할 수 있습니다." }),
      chips, msg,
      h("div", { class: "form-actions" }, h("button", { class: "btn primary", type: "submit", text: "확인 후 추가" })));
    App.openModal("관심 종목 추가", form);
  }

  // ── 상세 브리핑 창 ──
  function briefingText(cache) {
    const lines = [`[시장 브리핑] ${App.fmtDate(App.today(), true)} ${App.fmtTime(Date.now())} 기준 (한국시간)`];
    groups().forEach((g) => {
      const parts = g.items.map((it) => {
        const q = cache.quotes[it.symbol];
        if (!q) return `${it.name} 데이터 없음`;
        return `${it.name} ${priceText(it, q.price)} (${q.pct >= 0 ? "+" : ""}${q.pct.toFixed(2)}%${q.failed ? ", 갱신 실패" : ""})`;
      });
      const rep = cache.quotes[g.id === "us" ? "^GSPC" : g.id === "kr" ? "^KS11" : ""];
      const tag = rep ? ` - ${stateOf(rep).label}, ${App.fmtDateTime(rep.marketTime)} 기준` : "";
      lines.push(`■ ${g.title}${tag}\n  ${parts.join(", ")}`);
    });
    lines.push("※ 출처: Yahoo Finance(비공식, 지연 시세일 수 있음). 등락은 직전 거래일 종가 대비.");
    return lines.join("\n");
  }
  function openBriefing() {
    const cache = Store.get("cache.market", { quotes: {} });
    const wrap = h("div");
    if (!cache.okTime) {
      wrap.append(h("p", { class: "status err", text: "아직 받은 데이터가 없어 브리핑을 만들 수 없습니다." }));
      App.openModal("증시 상세 브리핑", wrap);
      return;
    }
    // 표: 그룹별 전 종목
    const table = h("table", { class: "brief-table" },
      h("thead", null, h("tr", null, ...["종목", "현재가", "등락", "등락률", "상태", "기준 시각", "차트"].map((t) => h("th", { text: t })))));
    const tb = h("tbody");
    groups().forEach((g) => {
      tb.append(h("tr", null, h("td", { colspan: 7, class: "sub-title", text: g.title })));
      g.items.forEach((it) => {
        const q = cache.quotes[it.symbol];
        const link = h("a", { href: `https://finance.yahoo.com/quote/${encodeURIComponent(it.symbol)}`, target: "_blank", rel: "noopener noreferrer", text: "Yahoo ↗" });
        if (!q) { tb.append(h("tr", null, h("td", { text: it.name }), h("td", { colspan: 5, class: "muted", text: "데이터 없음" }), h("td", null, link))); return; }
        const s = stateOf(q);
        tb.append(h("tr", null,
          h("td", { text: it.name }),
          h("td", { class: "num", text: priceText(it, q.price) }),
          h("td", { class: "num " + dirClass(q), text: (q.change >= 0 ? "+" : "") + fmtNum(q.change, it.digits ?? 2) }),
          h("td", { class: "num " + dirClass(q), text: (q.pct >= 0 ? "+" : "") + q.pct.toFixed(2) + "%" }),
          h("td", { text: q.failed ? "갱신 실패" : `${s.label} · ${qualityOf(q, s)}` }),
          h("td", { class: "num", text: App.fmtDateTime(q.marketTime) }),
          h("td", null, link)));
      });
    });
    table.append(tb);

    const text = briefingText(cache);
    const prompt = text + "\n\n위 데이터를 바탕으로 미국·한국 증시 브리핑을 해 주세요. 주요 등락 원인으로 거론되는 이슈와 오늘 주목할 일정도 알려 주세요. 데이터에 없는 수치는 추정하지 말아 주세요.";
    const chatUrl = (CONFIG.briefing.chatgptUrl || "https://chatgpt.com/") + "?q=" + encodeURIComponent(prompt);

    wrap.append(
      h("p", { class: "muted small", text: `출처 Yahoo Finance (${cache.via || "-"}) · 마지막 성공 ${App.fmtDateTime(cache.okTime)} · 실시간이 아닌 지연 시세/종가입니다.` }),
      h("div", { class: "scroll-x" }, table),
      h("div", { class: "sub-title", text: "요약 (복사해서 쓰기)" }),
      h("div", { class: "brief-text", text }),
      h("div", { class: "btn-row" },
        h("button", { class: "btn", type: "button", text: "요약 복사", onclick: () => copy(text) }),
        h("a", { class: "btn primary", href: chatUrl, target: "_blank", rel: "noopener noreferrer", text: "ChatGPT 브리핑 대화 열기 ↗" }),
        h("a", { class: "btn", href: "https://finance.naver.com/", target: "_blank", rel: "noopener noreferrer", text: "네이버 증권 ↗" }),
        h("a", { class: "btn", href: "https://finance.yahoo.com/markets/", target: "_blank", rel: "noopener noreferrer", text: "Yahoo Finance ↗" })),
      h("p", { class: "muted small", text: "ChatGPT 버튼은 위 요약을 질문으로 넣은 새 대화를 엽니다(로그인 필요). 질문이 자동으로 들어가지 않으면 '요약 복사' 후 붙여 넣으세요." }));
    App.openModal("증시 상세 브리핑", wrap, { wide: true, noFocus: true });
  }
  async function copy(text) {
    try {
      await navigator.clipboard.writeText(text);
      App.toast("복사했습니다");
    } catch {
      // 클립보드를 못 쓰는 환경: 임시 입력칸으로 복사
      const ta = h("textarea", { style: "position:fixed;opacity:0" });
      ta.value = text;
      document.body.append(ta);
      ta.select();
      try { document.execCommand("copy"); App.toast("복사했습니다"); } catch { App.toast("복사하지 못했습니다"); }
      ta.remove();
    }
  }

  App.register("market", {
    init() {
      const cache = Store.get("cache.market", null);
      if (cache && cache.quotes) render(cache); // 저장된 값 먼저
      load();
      $("#marketRefresh").addEventListener("click", load);
      // 관심 종목(watch) 그룹이 있을 때만 "+ 종목" 버튼 표시
      if (CONFIG.market.groups.some((g) => g.id === "watch")) $("#marketAddBtn").addEventListener("click", openAdd);
      else $("#marketAddBtn").classList.add("hidden");
      $("#marketBriefBtn").addEventListener("click", openBriefing);
      App.on("resume", () => {
        const c = Store.get("cache.market", null);
        if (!c || !c.nextAt || Date.now() >= c.nextAt) load();
      });
    },
  });
})();
