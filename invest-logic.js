// ─────────────────────────────────────────────────────────────
// invest-logic.js — 투자 규칙 판정 로직 (화면과 분리된 계산 함수만)
//   · 계좌 점검선, 트레일링 스톱, 종목별 손절 판정, 비중 상한, 메모리 신호 판정, 시나리오, 점검 주기, 원칙 준수율
//   · 모든 기준 숫자는 규칙(rules)에서 받아 씁니다 (여기에 숫자를 박아 두지 않음)
//   · tests/invest-test.html 이 이 함수들을 단위 테스트합니다
// 상태 등급: "ok"(정상) · "caution"(주의) · "warn"(경고) · "violate"(위반) · "unknown"(판정 불가)
// ─────────────────────────────────────────────────────────────
const InvestLogic = (() => {
  // 원화 환산 (원화 종목은 그대로, 달러 종목은 환율을 곱함. 환율이 없으면 계산 불가 = null)
  const toKRW = (v, currency, fx) => (v == null ? null : currency === "KRW" ? v : fx ? v * fx : null);

  // ── 1. 보유 종목 평가 ──
  // prices: { 종목코드: { price, lastClose, open } }
  function positions(rules, prices, fx) {
    const list = (rules.holdings || []).map((hd) => {
      const p = prices[hd.symbol] || {};
      const price = typeof p.price === "number" ? p.price : null;
      const value = price != null ? toKRW(price * hd.qty, hd.currency, fx) : null;
      const cost = toKRW(hd.avg_price * hd.qty, hd.currency, fx);
      return {
        ...hd, price, lastClose: p.lastClose ?? null, open: !!p.open, value, cost,
        plPct: price != null ? (price / hd.avg_price - 1) * 100 : null,
      };
    });
    const total = list.reduce((a, x) => a + (x.value || 0), 0);
    list.forEach((x) => { x.weight = total && x.value != null ? (x.value / total) * 100 : null; });
    return { list, total, missing: list.filter((x) => x.value == null).map((x) => x.symbol) };
  }

  // ── 2. 계좌 점검선: 투자원금 대비 손실률 ──
  // 점검선마다 (a) 그 선의 평가금액, (b) 지금 평가금액과의 차이, (c) 앞으로 몇 % 더 떨어지면 닿는지
  function accountStatus(principal, value, checkpoints) {
    const lossPct = principal ? (value / principal - 1) * 100 : 0;
    const rows = [...(checkpoints || [])]
      .sort((a, b) => b.loss_pct - a.loss_pct) // -25 → -35 → -45 → -50 순서
      .map((cp) => {
        const lineValue = principal * (1 + cp.loss_pct / 100);
        const reached = lossPct <= cp.loss_pct;
        return { ...cp, lineValue, reached, gapKRW: value - lineValue, extraDropPct: reached ? 0 : (lineValue / value - 1) * 100 };
      });
    const reachedRows = rows.filter((r) => r.reached);
    const stage = reachedRows.length ? reachedRows[reachedRows.length - 1] : null; // 가장 깊이 닿은 선
    return { lossPct, stage, rows, next: rows.find((r) => !r.reached) || null, level: stage ? stage.level || "warn" : "ok" };
  }

  // ── 3. 트레일링 스톱: 기준일 이후 최고 종가 (저장된 고점보다 내려가지 않음) ──
  // closes: [{ date: "YYYY-MM-DD", close }] — 확정된 종가만
  //   기준일 이후 종가가 아직 없으면(예: 미국 장이 아직 안 열림) 기준일 직전 마지막 종가를 출발 고점으로 씀
  function updateHigh(storedHigh, closes, baseDate) {
    const valid = (closes || []).filter((c) => typeof c.close === "number");
    const after = valid.filter((c) => c.date >= baseDate).map((c) => c.close);
    const before = valid.filter((c) => c.date < baseDate);
    const m = after.length ? Math.max(...after) : before.length ? before[before.length - 1].close : null;
    if (storedHigh == null) return m;
    if (m == null) return storedHigh;
    return Math.max(storedHigh, m);
  }

  // 손절선·경고선 가격 (고정형은 규칙의 가격, 트레일링형은 고점 × (1 + %))
  function stopLines(rule, high) {
    if (!rule) return { violate: null, warn: null };
    if (rule.type === "fixed") return { violate: rule.stop ?? null, warn: rule.warn ?? null };
    if (high == null) return { violate: null, warn: null };
    return {
      violate: rule.violate_pct != null ? high * (1 + rule.violate_pct / 100) : null,
      warn: rule.warn_pct != null ? high * (1 + rule.warn_pct / 100) : null,
    };
  }

  // 손절 판정: 종가 기준 이탈 = 위반 / 종가가 경고선 아래 = 경고 / 장중에만 이탈 = 주의
  function stopStatus(lines, lastClose, price, open) {
    if (lines.violate == null) return { level: "unknown", label: "판정 불가" };
    if (lastClose != null && lastClose < lines.violate) return { level: "violate", label: "위반 · 종가 이탈" };
    if (lines.warn != null && lastClose != null && lastClose < lines.warn) return { level: "warn", label: "경고 · 종가가 경고선 아래" };
    if (open && price != null && price < lines.violate) return { level: "caution", label: "주의 · 장중 손절선 이탈" };
    if (open && price != null && lines.warn != null && price < lines.warn) return { level: "caution", label: "주의 · 장중 경고선 이탈" };
    return { level: "ok", label: "정상" };
  }

  // ── 3-1. 자동 손절선 (모든 종목에 같은 규칙) ──
  //   손절선 = 평단 × (1 + loss_pct%)  과  최근 N일 최고 종가 × (1 + trail_pct%)  중 높은 쪽
  //   경고선 = 평단 × (1 + loss_warn_pct%) 과  최근 N일 최고 종가 × (1 + trail_warn_pct%) 중 높은 쪽
  //   → 손실 중이면 평단 기준, 많이 오른 뒤면 고점 기준(이익 지키기)이 자연스럽게 적용됨
  //   since(선택, 매수일 YYYY-MM-DD): 적으면 그날 이후 종가에서만 고점을 찾음 (사기 전 고점은 제외)
  function autoStop(avg, closes, cfg, since) {
    const recent = (closes || []).filter((c) => !since || c.date >= since).slice(-(cfg.high_days || 60)).map((c) => c.close).filter((v) => typeof v === "number");
    const high = recent.length ? Math.max(...recent) : null;
    const pick = (a, b) => (a == null ? b : b == null ? a : Math.max(a, b));
    const byAvg = avg > 0 && cfg.loss_pct != null ? avg * (1 + cfg.loss_pct / 100) : null;
    const byHigh = high != null && cfg.trail_pct != null ? high * (1 + cfg.trail_pct / 100) : null;
    const wAvg = avg > 0 && cfg.loss_warn_pct != null ? avg * (1 + cfg.loss_warn_pct / 100) : null;
    const wHigh = high != null && cfg.trail_warn_pct != null ? high * (1 + cfg.trail_warn_pct / 100) : null;
    const violate = pick(byAvg, byHigh);
    return {
      violate, warn: pick(wAvg, wHigh), high,
      basis: violate == null ? null : violate === byHigh && byHigh !== byAvg ? "high" : "avg", // 어느 기준이 적용됐는지
    };
  }

  // ── 3-2. 기술 지표 (종가 배열 + 현재가) ──
  const sma = (arr, n) => (arr.length >= n ? arr.slice(-n).reduce((a, b) => a + b, 0) / n : null);
  function rsi(arr, n = 14) { // 와일더 방식 RSI
    if (arr.length < n + 1) return null;
    let g = 0, l = 0;
    for (let i = 1; i <= n; i++) { const d = arr[i] - arr[i - 1]; if (d > 0) g += d; else l -= d; }
    g /= n; l /= n;
    for (let i = n + 1; i < arr.length; i++) { const d = arr[i] - arr[i - 1]; g = (g * (n - 1) + Math.max(d, 0)) / n; l = (l * (n - 1) + Math.max(-d, 0)) / n; }
    return l === 0 ? 100 : 100 - 100 / (1 + g / l);
  }
  function indicators(closes, price) {
    const arr = (closes || []).map((c) => c.close).filter((v) => typeof v === "number");
    if (typeof price === "number" && (!arr.length || arr[arr.length - 1] !== price)) arr.push(price); // 오늘 현재가 포함
    return { sma20: sma(arr, 20), sma60: sma(arr, 60), rsi: rsi(arr) };
  }

  // ── 3-3. 트레이더 의견 (규칙 판정 + 추세·과열·수익·비중을 보고 한 가지 행동 + 이유) ──
  //   action: sell(매도) / reduce(비중 축소) / trim(일부 익절) / hold(보유) / wait(판정 보류)
  function opinion(o) {
    const { status, plPct, price, ind, cfg, overWeight } = o;
    const why = [];
    const trend = ind.sma20 != null && ind.sma60 != null && price != null
      ? price > ind.sma20 && ind.sma20 > ind.sma60 ? "up" : price < ind.sma60 && ind.sma20 < ind.sma60 ? "down" : "side"
      : null;
    if (trend === "up") why.push("20일선이 60일선 위 · 상승 추세");
    if (trend === "down") why.push("60일선 아래 · 하락 추세");
    if (trend === "side") why.push("이동평균선 사이 · 방향 탐색");
    const hot = ind.rsi != null && ind.rsi >= (cfg.rsi_hot || 70);
    if (ind.rsi != null) why.push(`RSI ${Math.round(ind.rsi)}${hot ? " (과열)" : ind.rsi <= 30 ? " (과매도)" : ""}`);
    if (overWeight) why.push(`비중 상한 초과${overWeight.sell ? ` · 약 ${Math.round(overWeight.sell).toLocaleString("ko-KR")}원 줄이기` : ""}`);

    if (!status || status.level === "unknown") return { action: "wait", title: "판정 보류", text: "시세가 부족해 판단하지 않습니다.", why };
    if (status.level === "violate") {
      return { action: "sell", title: "매도 (규칙)", why,
        text: plPct != null && plPct < (cfg.loss_pct || -8) * 2
          ? "종가가 손절선 아래로 확정됐고 손실이 이미 큽니다. 규칙대로 정리하되, 한 번에 어렵다면 반등 때 나눠 줄이세요. 손절선을 내려 버티지 않습니다."
          : "종가가 손절선 아래로 확정됐습니다. 규칙대로 다음 거래일에 정리합니다." };
    }
    if (status.level === "caution") return { action: "wait", title: "종가 확인", why, text: "장중에 손절선 아래로 내려왔습니다. 종가가 손절선 위에서 끝나는지 확인한 뒤 판단합니다." };
    if (overWeight && overWeight.level === "violate") return { action: "reduce", title: "비중 축소", why, text: "비중이 상한을 넘었습니다. 초과분만큼 줄여 한 종목·한 테마에 쏠린 위험을 낮춥니다." };
    if (status.level === "warn") return { action: "reduce", title: "비중 축소 검토", why, text: "종가가 경고선 아래입니다. 추가 매수는 멈추고, 손절선에 닿기 전에 일부를 줄일지 정해 둡니다." };
    if (plPct != null && plPct >= (cfg.take_profit_pct || 20) && (hot || trend === "side" || trend === "down")) {
      return { action: "trim", title: "일부 익절", why, text: `수익 ${plPct.toFixed(1)}% 구간에서 ${hot ? "과열 신호" : "추세 둔화"}가 보입니다. 3분의 1 정도 이익을 확정하고 나머지는 손절선(고점 기준)으로 지킵니다.` };
    }
    if (hot) return { action: "hold", title: "보유 · 추가 매수 자제", why, text: "단기 과열입니다. 새로 사지 말고 보유만 합니다." };
    if (trend === "down") return { action: "reduce", title: "보유 · 반등 시 축소", why, text: "추세가 약합니다. 손절선은 그대로 지키고, 반등이 나오면 비중을 줄이는 쪽을 검토합니다." };
    if (trend === "up") return { action: "hold", title: "보유", why, text: "추세가 살아 있습니다. 보유하고, 고점이 올라가면 손절선도 함께 올라갑니다." };
    return { action: "hold", title: "보유", why, text: "뚜렷한 신호가 없습니다. 손절선을 지키며 보유합니다." };
  }

  // 손절선까지의 거리(%) — 음수 = 그만큼 더 떨어지면 닿음
  const distancePct = (stop, price) => (stop == null || !price ? null : (stop / price - 1) * 100);
  // 손절선에서 정리할 때 평단 대비 손익 (원화) — 음수 = 손실
  const lossAtStop = (stop, holding, fx) => (stop == null ? null : toKRW((stop - holding.avg_price) * holding.qty, holding.currency, fx));

  // 손절선을 '내리는' 수정인지 (고정형: 가격이 낮아짐 / 트레일링형: %가 더 커짐 = 더 깊게)
  const isLowering = (oldVal, newVal) => oldVal != null && newVal != null && Number(newVal) < Number(oldVal);

  // ── 4. 비중 상한 ──
  // 초과분을 줄이려면 얼마를 팔아야 하는지: 판 금액만큼 계좌 평가금액도 줄어든다고 보고 계산
  //   (v − x) / (T − x) = 상한  →  x = (v − 상한×T) / (1 − 상한)
  function sellToLimit(v, total, maxPct) {
    const m = maxPct / 100;
    if (m >= 1) return 0;
    const x = (v - m * total) / (1 - m);
    return x > 0 ? x : 0;
  }
  function weightChecks(pos, limits) {
    const T = pos.total;
    const mk = (title, v, max, warn, symbol) => {
      const w = T ? (v / T) * 100 : 0;
      const level = max != null && w > max ? "violate" : warn != null && w > warn ? "warn" : "ok";
      return { title, symbol: symbol || null, value: v, weight: w, max, warn: warn ?? null, level, sell: level === "violate" ? sellToLimit(v, T, max) : 0 };
    };
    const out = [];
    Object.entries(limits.themes || {}).forEach(([theme, cfg]) => {
      const v = pos.list.filter((x) => x.theme === theme).reduce((a, x) => a + (x.value || 0), 0);
      out.push(mk(`테마 합산 · ${theme}`, v, cfg.max_pct, cfg.warn_pct));
    });
    pos.list.forEach((x) => {
      const own = (limits.per_symbol || {})[x.symbol];
      const max = own ? own.max_pct : limits.single_max_pct;
      const warn = own ? own.warn_pct : limits.single_warn_pct;
      out.push(mk(x.name, x.value || 0, max, warn, x.symbol));
    });
    return out;
  }

  // ── 5. 메모리 논리 신호 판정 ──
  // checks: { 신호이름: { checked: true/false } }
  function signalVerdict(cfg, checks) {
    const on = (s) => !!(checks[s] && checks[s].checked);
    const nWeak = (cfg.weak || []).filter(on).length;
    const nBroken = (cfg.broken || []).filter(on).length;
    if (nBroken >= (cfg.broken_threshold ?? 1)) return { level: "violate", label: "가격 무관 정리", nWeak, nBroken };
    if (nWeak >= (cfg.weak_threshold ?? 2)) return { level: "warn", label: "비중 축소 검토", nWeak, nBroken };
    return { level: "ok", label: "보유", nWeak, nBroken };
  }

  // ── 6. 시나리오: 테마 종목 −X%, 나머지 −Y% 일 때 ──
  function simulate(pos, theme, themeDropPct, otherDropPct, principal, checkpoints) {
    const value = pos.list.reduce((a, x) => a + (x.value || 0) * (1 + (x.theme === theme ? themeDropPct : otherDropPct) / 100), 0);
    return { value, ...accountStatus(principal, value, checkpoints) };
  }

  // ── 7. 점검 주기: 마지막 완료일로부터 며칠 지났는지 ──
  const dayNum = (d) => { const [y, m, dd] = d.split("-").map(Number); return Date.UTC(y, m - 1, dd) / 864e5; };
  function reviewStatus(cycle, lastDone, today) {
    if (!lastDone) return { level: "warn", label: "기록 없음", overdue: true, daysLeft: null };
    const daysLeft = cycle.every_days - (dayNum(today) - dayNum(lastDone));
    return daysLeft < 0
      ? { level: "warn", label: `점검 지연 ${-daysLeft}일`, overdue: true, daysLeft }
      : { level: "ok", label: `다음 점검까지 ${daysLeft}일`, overdue: false, daysLeft };
  }

  // ── 8. 원칙 준수율 (매매 기록 중 '예'의 비율) ──
  function compliance(trades) {
    const n = (trades || []).length;
    const yes = (trades || []).filter((t) => t.followed === "예").length;
    return { n, yes, pct: n ? (yes / n) * 100 : null };
  }

  return { toKRW, positions, accountStatus, updateHigh, stopLines, stopStatus, autoStop, indicators, opinion, distancePct, lossAtStop, isLowering, sellToLimit, weightChecks, signalVerdict, simulate, reviewStatus, compliance };
})();
