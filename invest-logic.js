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

  // ── 3-1. 대시보드·투자 페이지 공통 매도 시그널 (두 화면이 같은 코드·같은 숫자를 씀) ──
  //   숫자 기준은 config.js 의 portfolio (stopLevels·takeLevels·rsiHot)

  // 지표: 종가 배열의 마지막 값을 현재가로 맞춘 뒤 20·60일 이동평균, RSI(14), 20일 최고가, 60일 수익률
  function dashIndicators(closes, price) {
    const series = (closes || []).filter((c) => typeof c === "number");
    if (typeof price !== "number" || series.length < 20) return null; // 데이터 부족
    series[series.length - 1] = price;
    const avg = (n) => (series.length >= n ? series.slice(-n).reduce((a, b) => a + b, 0) / n : null);
    return {
      price, sma20: avg(20), sma60: avg(60), rsi: rsi14(series, 14),
      high20: Math.max(...series.slice(-20)),
      ret60: series.length > 60 ? (price / series[series.length - 61] - 1) * 100 : null,
    };
  }
  // RSI(14) — 와일더 방식: 최근 상승폭 평균 ÷ 하락폭 평균 (0~100)
  function rsi14(s, n) {
    if (s.length <= n) return null;
    let up = 0, dn = 0;
    for (let i = 1; i <= n; i++) { const d = s[i] - s[i - 1]; if (d > 0) up += d; else dn -= d; }
    up /= n; dn /= n;
    for (let i = n + 1; i < s.length; i++) {
      const d = s[i] - s[i - 1];
      up = (up * (n - 1) + Math.max(d, 0)) / n;
      dn = (dn * (n - 1) + Math.max(-d, 0)) / n;
    }
    return dn === 0 ? 100 : 100 - 100 / (1 + up / dn);
  }

  // 시그널: lv = sell(매도) / warn(주의·익절) / hold(보유), label = 짧은 판정, why = 이유
  //   단계별 손절·익절 (config.js portfolio 의 stopLevels·takeLevels)
  //   각 단계에서 '원래 수량의 1/3'씩 → 앞 단계를 실행했다고 보고 지금 수량 기준 1차 1/3, 2차 1/2, 3차 전량
  //   P = 가격을 글자로 바꾸는 함수 (원·달러 표시), qty = 지금 보유 수량
  function dashSignal(cost, q, C, P, qty) {
    const f1 = (v) => (Math.round(v * 10) / 10).toLocaleString("ko-KR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    const pl = Math.round((q.price / cost - 1) * 10000) / 100; // 소수 둘째 자리 반올림 (-9.9999…%가 -10%를 놓치지 않게)
    const stops = (C.stopLevels || [-10, -20, -25]).slice().sort((a, b) => b - a);   // -10, -20, -25
    const takes = (C.takeLevels || [30, 50, 100]).slice().sort((a, b) => a - b);     // 30, 50, 100
    const priceAt = (lv) => cost * (1 + lv / 100);
    const stopStage = stops.filter((lv) => pl <= lv).length;   // 닿은 손절 단계 수 (0~3)
    const takeStage = takes.filter((lv) => pl >= lv).length;   // 닿은 익절 단계 수 (0~3)
    const nextStop = stops[stopStage] != null ? { n: stopStage + 1, lv: stops[stopStage], price: priceAt(stops[stopStage]) } : null;
    const nextTake = takes[takeStage] != null ? { n: takeStage + 1, lv: takes[takeStage], price: priceAt(takes[takeStage]) } : null;
    const firstStop = { n: 1, lv: stops[0], price: priceAt(stops[0]) };
    // 팔 수량: 앞 단계를 실행했다고 보고 지금 수량의 1/3 → 1/2 → 전량
    const share = (stage, total) => {
      if (!(qty > 0)) return null;
      const left = total - stage + 1;              // 남은 단계 수 (3단계 중 1차면 3)
      if (left <= 1) return qty;                   // 마지막 단계 = 전량
      const v = qty / left;
      return qty >= 1 ? Math.max(1, Math.round(v)) : Math.round(v * 100) / 100;
    };
    const qtyText = (n) => (n == null ? "" : ` (지금 수량 기준 약 ${n.toLocaleString("ko-KR")}주)`);
    const nextText = (o, kind) => (o ? ` 다음 ${o.n}차 ${kind}선은 ${o.lv > 0 ? "+" : ""}${o.lv}% (${P(o.price)})입니다.` : "");
    const base = { pl, stopStage, takeStage, nextStop, nextTake, firstStop, stop: firstStop.price };

    // 1) 손절 단계 (가장 깊이 닿은 단계)
    if (stopStage > 0) {
      const lv = stops[stopStage - 1], last = stopStage === stops.length;
      const n = share(stopStage, stops.length);
      return { ...base, lv: "sell", label: `${stopStage}차 손절`, sell: n,
        why: `평단 대비 ${f1(pl)}%로 ${stopStage}차 손절선(${lv}%)에 닿았습니다. ${last ? "남은 수량을 모두 정리하세요" : "원래 수량의 1/3을 정리하세요"}${qtyText(n)}.${nextText(nextStop, "손절")}` };
    }
    // 2) 익절 단계 (가장 높이 닿은 단계)
    if (takeStage > 0) {
      const lv = takes[takeStage - 1], last = takeStage === takes.length;
      const n = share(takeStage, takes.length);
      const trend = q.sma60 && q.price < q.sma60 && q.sma20 < q.sma60 ? " 추세도 꺾여 서두르는 것이 좋습니다." : q.rsi >= C.rsiHot ? ` RSI ${Math.round(q.rsi)}로 과열입니다.` : "";
      return { ...base, lv: "warn", label: `${takeStage}차 익절`, sell: n,
        why: `수익 +${f1(pl)}%로 ${takeStage}차 익절선(+${lv}%)에 닿았습니다. ${last ? "남은 수량을 모두 익절하세요" : "원래 수량의 1/3을 익절하세요"}${qtyText(n)}.${trend}${nextText(nextTake, "익절")}` };
    }
    // 3) 추세 판단 (손절·익절선 사이)
    if (q.sma60 && q.price < q.sma60 && q.sma20 < q.sma60 && pl > 0)
      return { ...base, lv: "warn", label: "익절 검토", why: `수익 +${f1(pl)}% 중이지만 60일선(${P(q.sma60)}) 아래로 내려와 하락 추세로 바뀌었습니다. 1차 익절선 전이라도 일부 이익 확정을 검토하세요.${nextText(nextStop, "손절")}` };
    if (q.sma60 && q.price < q.sma60 && q.sma20 < q.sma60)
      return { ...base, lv: "sell", label: "매도 검토", why: `주가가 60일선(${P(q.sma60)}) 아래이고 20일선도 60일선 밑 — 하락 추세입니다. 반등 때 비중 축소를 검토하세요.${nextText(nextStop, "손절")}` };
    if (q.sma20 && q.price < q.sma20)
      return { ...base, lv: "warn", label: "주의", why: `20일선(${P(q.sma20)}) 아래로 내려왔습니다. 60일선(${P(q.sma60)})을 깨면 비중 축소를 검토하세요.${nextText(nextStop, "손절")}` };
    if (q.rsi >= C.rsiHot)
      return { ...base, lv: "hold", label: "보유 · 과열", why: `상승 추세지만 RSI ${Math.round(q.rsi)}로 과열입니다. 추가 매수는 쉬세요.${nextText(nextTake, "익절")}${nextText(nextStop, "손절")}` };
    return { ...base, lv: "hold", label: "보유", why: `20일선(${P(q.sma20)}) 위 상승 추세가 유지되고 있습니다.${nextText(nextTake, "익절")}${nextText(nextStop, "손절")}` };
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

  // ── 오늘의 추천 종목 점수 ──
  //   60일선 위(+2), 20일선>60일선(+2), RSI 40~60 눌림(+2), 20일선 ±3% 이내(+2), 60일 상승률 가산(-1~+2)
  //   과열(RSI 기준 이상)·60일선 아래(하락 추세)는 제외 → null
  function pickScore(q, rsiHot = 70) {
    if (!q || !q.sma20 || !q.sma60 || q.rsi == null || typeof q.price !== "number") return null;
    if (q.rsi >= rsiHot || q.price < q.sma60) return null;
    let score = 2;
    const why = ["60일선 위 상승 추세"];
    if (q.sma20 > q.sma60) { score += 2; why.push("20일선이 60일선 위 (정배열)"); }
    if (q.rsi >= 40 && q.rsi <= 60) { score += 2; why.push(`RSI ${q.rsi.toFixed(0)} — 과열 없이 숨 고르는 중`); }
    const gap = (q.price / q.sma20 - 1) * 100;
    if (Math.abs(gap) <= 3) { score += 2; why.push(`20일선과 ${gap.toFixed(1)}% 차이 — 눌림목 매수 자리`); }
    if (q.ret60 != null) score += Math.max(-1, Math.min(2, q.ret60 / 20));
    return { score, why };
  }

  // ═════════ 퇴직연금 (주식 규칙과 섞지 않음: 리밸런싱·위험자산 한도만) ═════════

  // 자산군별 합계·비중 (평가금액 기준). classes 순서대로, 상품이 없는 자산군도 0으로 포함
  function pensionClasses(products, classes) {
    const list = (products || []).filter((p) => p.value > 0);
    const total = list.reduce((a, p) => a + p.value, 0);
    const principal = list.reduce((a, p) => a + (p.principal || 0), 0);
    const names = [...(classes || [])];
    list.forEach((p) => { if (!names.includes(p.asset_class)) names.push(p.asset_class || "기타"); });
    const rows = names.map((cls) => {
      const v = list.filter((p) => (p.asset_class || "기타") === cls).reduce((a, p) => a + p.value, 0);
      return { cls, value: v, weight: total ? (v / total) * 100 : 0 };
    });
    return { total, principal, plPct: principal ? (total / principal - 1) * 100 : null, rows };
  }

  // 리밸런싱: 목표 비중과 현재 비중 차이(%p)
  //   |차이| ≥ 위반 기준 → 'violate'(리밸런싱 필요), ≥ 경고 기준 → 'warn'(리밸런싱 검토)
  //   amount: 목표에 맞추려면 사야(+) / 팔아야(−) 할 금액 (총액은 그대로 둔다고 가정)
  //   목표가 비어 있으면(null) 현재 비중을 목표로 봄 → 차이 0
  function rebalance(rows, targets, total, warnPp = 5, violatePp = 10) {
    return rows.map((r) => {
      const t = targets && targets[r.cls] != null && targets[r.cls] !== "" ? Number(targets[r.cls]) : r.weight;
      const diffPp = Math.round((r.weight - t) * 100) / 100;
      const a = Math.abs(diffPp);
      const level = a >= violatePp ? "violate" : a >= warnPp ? "warn" : "ok";
      return { ...r, target: t, diffPp, level, amount: (t / 100) * total - r.value };
    });
  }
  // 목표 비중 합계 (100%가 아니면 화면에서 알림)
  const targetSum = (rows, targets) => rows.reduce((a, r) => a + (targets && targets[r.cls] != null && targets[r.cls] !== "" ? Number(targets[r.cls]) : r.weight), 0);

  // 위험자산 한도: 계좌 종류(DC·IRP 등)별로 따로 계산
  //   위험자산 = 자산군이 riskClasses 에 있는 상품 (상품에 risk:true/false 가 있으면 그걸 우선)
  //   한도 초과 → 'violate', 한도 -5%p 이상 → 'warn'
  function riskByAccount(products, riskClasses, limitPct = 70, accounts = ["DC", "IRP"]) {
    return accounts.map((acc) => {
      const list = (products || []).filter((p) => p.account === acc && p.value > 0);
      const total = list.reduce((a, p) => a + p.value, 0);
      const isRisk = (p) => (typeof p.risk === "boolean" ? p.risk : (riskClasses || []).includes(p.asset_class));
      const risk = list.filter(isRisk).reduce((a, p) => a + p.value, 0);
      const pct = total ? Math.round((risk / total) * 10000) / 100 : 0;
      const level = !total ? "ok" : pct > limitPct ? "violate" : pct >= limitPct - 5 ? "warn" : "ok";
      return { account: acc, total, risk, pct, limit: limitPct, level, room: total ? (limitPct / 100) * total - risk : 0 };
    }).filter((x) => x.total > 0);
  }

  // KPI 진행률: 목표 금액 대비 현재 금액 (%)
  const kpiProgress = (current, goal) => (goal > 0 ? (current / goal) * 100 : null);

  return { pensionClasses, rebalance, targetSum, riskByAccount, kpiProgress, pickScore, toKRW, positions, accountStatus, updateHigh, stopLines, stopStatus, dashIndicators, dashSignal, distancePct, lossAtStop, isLowering, sellToLimit, weightChecks, signalVerdict, simulate, reviewStatus, compliance };
})();
