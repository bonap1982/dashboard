// =====================================================================
// doodle.js — 상단 기념일 로고 (구글 두들처럼 특별한 날에만 그림 로고 표시)
//   · 명절·공휴일: 신정, 설날(음력), 삼일절, 어린이날, 부처님오신날(음력), 현충일,
//                  광복절, 추석(음력), 개천절, 한글날, 크리스마스, 연말 시즌
//   · 개인 기념일: ⚙ 설정 → "기념일 로고"에서 생일·결혼기념일 등 등록 (음력 가능)
//   · 그림은 모두 이 파일 안에서 직접 그린 SVG(벡터 그림)입니다. 외부 이미지 사용 안 함.
//   · 미리보기: 주소 뒤에 ?doodleDate=2027-09-15 처럼 붙이면 그 날짜의 로고를 볼 수 있습니다.
// =====================================================================

(() => {
  const { h, $ } = App;

  // ── 음력 날짜 계산 (브라우저에 들어 있는 한국 음력 달력 사용) ──
  const LUNAR = (() => {
    try {
      const f = new Intl.DateTimeFormat("ko-KR-u-ca-dangi", { timeZone: "UTC", month: "numeric", day: "numeric" });
      return f.resolvedOptions().calendar === "dangi" ? f : null; // 지원 안 하는 브라우저면 음력 기념일은 건너뜀
    } catch { return null; }
  })();
  // "2026-09-25" → { m: 8, d: 15, leap: false }  (음력)
  function lunarOf(k) {
    if (!LUNAR) return null;
    const ps = LUNAR.formatToParts(new Date(k + "T00:00:00Z"));
    const mv = (ps.find((p) => p.type === "month") || {}).value || "";
    const dv = (ps.find((p) => p.type === "day") || {}).value || "";
    return { m: parseInt(mv.replace(/\D/g, ""), 10), d: parseInt(dv, 10), leap: /윤|bis|leap/i.test(mv) };
  }
  const isLunar = (k, m, d) => { const l = lunarOf(k); return !!l && !l.leap && l.m === m && l.d === d; };
  const mdOf = (k) => { const [, m, d] = k.split("-").map(Number); return { m, d }; };

  // ─────────────────────────────────────────────────────────────
  // 1. 그림 (SVG). 가로 360 × 세로 84 기준, 글자는 그림 위에 따로 얹음
  // ─────────────────────────────────────────────────────────────
  const W = 360, H = 84;
  const COLORS = ["#ff5a5f", "#ffb400", "#3ecf8e", "#3d8bfd", "#b46cff", "#ff8a3d"];

  // 반짝이는 전구 줄 (크리스마스·연말) — 위·아래 가장자리에 늘어진 전선과 전구
  function artLights() {
    let s = `<defs><radialGradient id="dgGlow"><stop offset="0" stop-color="#fff" stop-opacity=".9"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient></defs>`;
    [[3, 1]].forEach(([y0, dir], row) => {
      // 전선: 아래로 처진 곡선 여러 개
      let path = `M -10 ${y0}`;
      for (let x = -10; x < W + 10; x += 60) path += ` Q ${x + 30} ${y0 + dir * 12} ${x + 60} ${y0}`;
      s += `<path d="${path}" fill="none" stroke="#2f3b33" stroke-width="1.6" opacity=".75"/>`;
      // 전구: 곡선 위의 점마다
      for (let i = 0; i < 12; i++) {
        const x = 5 + i * 30 + (row ? 15 : 0);
        const t = ((x + 10) % 60) / 60;
        const y = y0 + dir * 24 * t * (1 - t);                          // 곡선 위 높이 (2차 곡선 공식)
        const c = COLORS[(i + row * 3) % COLORS.length];
        const by = y + dir * 7.5;
        s += `<circle cx="${x}" cy="${by}" r="9" fill="${c}" opacity=".28" class="dg-twinkle" style="animation-delay:${(i * 0.37) % 2}s"/>`;
        s += `<rect x="${x - 2.5}" y="${y + (dir > 0 ? 0 : -4)}" width="5" height="4" rx="1" fill="#4a5a4f"/>`;
        s += `<ellipse cx="${x}" cy="${by}" rx="4" ry="5.6" fill="${c}"/>`;
        s += `<ellipse cx="${x - 1.4}" cy="${by - dir * 2}" rx="1.4" ry="2.2" fill="url(#dgGlow)"/>`;
      }
    });
    return s;
  }

  // 해돋이 (신정·설날) — 붉은 해와 물결, 연
  function artSunrise() {
    let s = `<defs><linearGradient id="dgSky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffe3c2"/><stop offset="1" stop-color="#fff6ea"/></linearGradient></defs>`;
    s += `<rect width="${W}" height="${H}" fill="url(#dgSky)"/>`;
    s += `<circle cx="300" cy="62" r="26" fill="#ff5a3c" opacity=".9"/>`;
    s += `<path d="M0 66 Q 45 56 90 66 T 180 66 T 270 66 T 360 66 V84 H0Z" fill="#7fb3ff" opacity=".55"/>`;
    s += `<path d="M0 74 Q 45 66 90 74 T 180 74 T 270 74 T 360 74 V84 H0Z" fill="#3d7be0" opacity=".55"/>`;
    // 방패연
    s += `<g transform="translate(40 14) rotate(-12)"><rect width="26" height="32" rx="2" fill="#fff" stroke="#d84a3a" stroke-width="2"/><circle cx="13" cy="16" r="5" fill="#d84a3a"/><path d="M13 32 q -6 14 4 26 q 8 10 -2 22" fill="none" stroke="#d84a3a" stroke-width="1.4"/></g>`;
    return s;
  }

  // 보름달 (추석·정월) — 밤하늘, 보름달, 별, 송편
  function artMoon() {
    let s = `<defs><linearGradient id="dgNight" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#1f2d55"/><stop offset="1" stop-color="#3a4f8f"/></linearGradient>
      <radialGradient id="dgMoon"><stop offset="0" stop-color="#fff8d6"/><stop offset=".7" stop-color="#ffe58a"/><stop offset="1" stop-color="#ffd24d"/></radialGradient></defs>`;
    s += `<rect width="${W}" height="${H}" fill="url(#dgNight)"/>`;
    s += `<circle cx="306" cy="34" r="34" fill="#ffe58a" opacity=".18"/><circle cx="306" cy="34" r="23" fill="url(#dgMoon)"/>`;
    [[20, 14], [64, 30], [110, 10], [250, 70], [200, 18], [30, 62], [150, 72], [340, 76]].forEach(([x, y], i) =>
      s += `<circle cx="${x}" cy="${y}" r="${i % 3 ? 1.2 : 1.8}" fill="#fff" class="dg-twinkle" style="animation-delay:${i * 0.3}s"/>`);
    // 송편 세 개
    [["#f6d9e4", 22], ["#d9f0d3", 44], ["#fff3c9", 66]].forEach(([c, x]) =>
      s += `<path d="M${x - 11} 78 Q ${x} 58 ${x + 11} 78 Z" fill="${c}" stroke="#00000020"/>`);
    return s;
  }

  // 무궁화와 빨강·파랑 물결 (삼일절·광복절)
  function artNation() {
    let s = `<rect width="${W}" height="${H}" fill="#f7f9ff"/>`;
    s += `<path d="M0 70 Q 60 52 120 66 T 240 64 T 360 58 V84 H0Z" fill="#cd2e3a" opacity=".16"/>`;
    s += `<path d="M0 78 Q 70 62 140 74 T 260 72 T 360 68 V84 H0Z" fill="#0047a0" opacity=".16"/>`;
    s += flower(40, 36, 18, "#e17bb0", "#b8326f");
    s += flower(78, 58, 9, "#f0a9cd", "#b8326f");
    s += flower(318, 36, 16, "#e17bb0", "#b8326f");
    s += flower(286, 60, 9, "#f0a9cd", "#b8326f");
    return s;
  }
  // 무궁화 한 송이
  function flower(x, y, r, petal, heart) {
    let s = "";
    for (let i = 0; i < 5; i++) {
      const a = (i * 72 - 90) * Math.PI / 180;
      s += `<circle cx="${x + Math.cos(a) * r * 0.55}" cy="${y + Math.sin(a) * r * 0.55}" r="${r * 0.52}" fill="${petal}" opacity=".9"/>`;
    }
    return s + `<circle cx="${x}" cy="${y}" r="${r * 0.28}" fill="${heart}"/>`;
  }

  // 풍선 (어린이날)
  function artBalloons() {
    let s = `<rect width="${W}" height="${H}" fill="#f2fbff"/>`;
    [[26, 30, 0], [52, 22, 1], [78, 36, 2], [282, 26, 3], [310, 36, 4], [336, 20, 5]].forEach(([x, y, i]) => {
      s += `<path d="M${x} ${y + 16} q -4 14 2 26 q 5 10 -1 20" fill="none" stroke="#8892a6" stroke-width="1"/>`;
      s += `<ellipse cx="${x}" cy="${y}" rx="12" ry="15" fill="${COLORS[i]}" class="dg-float" style="animation-delay:${i * 0.4}s"/>`;
      s += `<ellipse cx="${x - 4}" cy="${y - 6}" rx="2.6" ry="4" fill="#fff" opacity=".55"/>`;
    });
    return s;
  }

  // 연등 (부처님오신날)
  function artLanterns() {
    let s = `<rect width="${W}" height="${H}" fill="#fff8ef"/>`;
    s += `<path d="M -5 6 Q 180 22 365 6" fill="none" stroke="#9a7b5a" stroke-width="1.2"/>`;
    [20, 62, 104, 256, 298, 340].forEach((x, i) => {
      const y = 6 + 16 * (1 - Math.pow((x - 180) / 185, 2)) * 0.9;
      const c = ["#ff7aa2", "#ffb84d", "#7ccf8a", "#ff7aa2", "#8fb5ff", "#ffb84d"][i];
      s += `<line x1="${x}" y1="${y}" x2="${x}" y2="${y + 14}" stroke="#9a7b5a"/>`;
      s += `<g class="dg-float" style="animation-delay:${i * 0.5}s"><ellipse cx="${x}" cy="${y + 30}" rx="15" ry="17" fill="${c}"/>`;
      for (let k = -1; k <= 1; k++) s += `<path d="M${x + k * 7} ${y + 14} q ${k * 6} 16 0 33" fill="none" stroke="#ffffff90" stroke-width="1.4"/>`;
      s += `<line x1="${x}" y1="${y + 47}" x2="${x}" y2="${y + 58}" stroke="${c}" stroke-width="2"/></g>`;
    });
    return s;
  }

  // 한글 자모 (한글날)
  function artHangul() {
    let s = `<rect width="${W}" height="${H}" fill="#fbfaf5"/>`;
    [["ㄱ", 18, 34, 26], ["ㄴ", 52, 66, 22], ["ㅎ", 78, 30, 20], ["ㅏ", 300, 34, 24], ["ㄹ", 330, 64, 26], ["ㅇ", 274, 70, 18]].forEach(([t, x, y, f], i) =>
      s += `<text x="${x}" y="${y}" font-size="${f}" font-weight="800" fill="${COLORS[i]}" opacity=".85" font-family="Pretendard, sans-serif">${t}</text>`);
    return s;
  }

  // 하늘과 해 (개천절)
  function artSky() {
    let s = `<defs><linearGradient id="dgBlue" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#bfe3ff"/><stop offset="1" stop-color="#eef8ff"/></linearGradient></defs>`;
    s += `<rect width="${W}" height="${H}" fill="url(#dgBlue)"/><circle cx="40" cy="30" r="16" fill="#ffc93c"/>`;
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4;
      s += `<line x1="${40 + Math.cos(a) * 21}" y1="${30 + Math.sin(a) * 21}" x2="${40 + Math.cos(a) * 27}" y2="${30 + Math.sin(a) * 27}" stroke="#ffc93c" stroke-width="2.4" stroke-linecap="round"/>`;
    }
    s += `<g fill="#fff"><circle cx="300" cy="44" r="12"/><circle cx="316" cy="38" r="15"/><circle cx="334" cy="46" r="11"/><rect x="294" y="44" width="46" height="13" rx="6"/></g>`;
    return s;
  }

  // 차분한 꽃 한 송이 (현충일)
  function artMemorial() {
    let s = `<rect width="${W}" height="${H}" fill="#f3f5f8"/>`;
    s += `<line x1="40" y1="50" x2="40" y2="82" stroke="#6b8f71" stroke-width="2"/>`;
    s += `<path d="M40 66 q 10 -6 16 -2 q -8 6 -16 2" fill="#6b8f71"/>`;
    s += flower(40, 38, 15, "#ffffff", "#c9ccd6");
    return s;
  }

  // 생일 케이크
  function artCake() {
    let s = `<rect width="${W}" height="${H}" fill="#fff6fa"/>` + confetti(1);
    s += `<rect x="18" y="48" width="56" height="28" rx="6" fill="#ffd1e0"/><rect x="18" y="48" width="56" height="9" rx="4" fill="#fff"/>`;
    s += `<rect x="12" y="74" width="68" height="5" rx="2.5" fill="#e3b7c6"/>`;
    [30, 46, 62].forEach((x, i) => {
      s += `<rect x="${x - 2}" y="32" width="4" height="16" rx="1.5" fill="${COLORS[i + 2]}"/>`;
      s += `<ellipse cx="${x}" cy="27" rx="3" ry="5" fill="#ffb400" class="dg-twinkle" style="animation-delay:${i * 0.3}s"/>`;
    });
    return s;
  }

  // 반지와 하트 (결혼기념일)
  function artRings() {
    let s = `<rect width="${W}" height="${H}" fill="#fff8f6"/>`;
    s += `<circle cx="36" cy="46" r="15" fill="none" stroke="#e0b44c" stroke-width="5"/><circle cx="58" cy="46" r="15" fill="none" stroke="#c9ccd6" stroke-width="5"/>`;
    s += `<path d="M36 20 l -3.5 -4 h 7 z" fill="#9fd8ff"/>`;
    [[296, 30, 1], [322, 52, 1.4], [340, 22, 0.8]].forEach(([x, y, k], i) =>
      s += `<path transform="translate(${x} ${y}) scale(${k})" d="M0 6 C -10 -2 -6 -10 0 -5 C 6 -10 10 -2 0 6 Z" fill="#ff6b8b" class="dg-float" style="animation-delay:${i * 0.5}s"/>`);
    return s;
  }

  // 색종이 (기타 기념일)
  function confetti(seed) {
    let s = "";
    for (let i = 0; i < 26; i++) {
      const r = (n) => { const v = Math.sin(seed * 99 + i * 12.9898 + n * 78.233) * 43758.5453; return v - Math.floor(v); };
      const x = r(1) < 0.5 ? r(2) * 95 : W - r(2) * 95;
      s += `<rect x="${x}" y="${r(3) * (H - 8)}" width="5" height="9" rx="1.5" fill="${COLORS[i % COLORS.length]}" opacity=".75" transform="rotate(${r(4) * 180} ${x} 40)"/>`;
    }
    return s;
  }
  const artConfetti = () => `<rect width="${W}" height="${H}" fill="#fbfbff"/>` + confetti(7);

  const ART = {
    lights: artLights, sunrise: artSunrise, moon: artMoon, nation: artNation, balloons: artBalloons,
    lanterns: artLanterns, hangul: artHangul, sky: artSky, memorial: artMemorial,
    cake: artCake, rings: artRings, confetti: artConfetti,
  };
  // 테마별 글자 색 (어두운 그림 위에는 흰 글자)
  const DARK_ART = new Set(["moon"]);

  // ─────────────────────────────────────────────────────────────
  // 2. 오늘의 기념일 찾기
  // ─────────────────────────────────────────────────────────────
  const TYPES = { birthday: ["생일", "cake"], wedding: ["결혼기념일", "rings"], etc: ["기념일", "confetti"] };

  // 명절·공휴일·시즌 (위에 있을수록 우선)
  function holidayOf(k) {
    const { m, d } = mdOf(k);
    const prev = App.addDays(k, -1), next = App.addDays(k, 1);
    const xmas = `${k.slice(0, 4)}-12-25`;
    const list = [
      [m === 1 && d === 1, { title: "새해 복 많이 받으세요", sub: "신정 · 1월 1일", art: "sunrise", info: "새해 첫날입니다. 올해 목표를 할 일·일정에 적어 보세요." }],
      [isLunar(k, 1, 1), { title: "설날", sub: "새해 복 많이 받으세요 · 음력 1월 1일", art: "sunrise", info: "음력 새해 첫날입니다. 가족과 따뜻한 명절 보내세요." }],
      [isLunar(next, 1, 1) || isLunar(prev, 1, 1), { title: "설 연휴", sub: "즐거운 명절 보내세요", art: "sunrise", info: "설날 앞뒤 하루도 공휴일입니다." }],
      [m === 3 && d === 1, { title: "삼일절", sub: "대한독립 만세 · 3월 1일", art: "nation", info: "1919년 3·1 운동을 기념하는 날입니다. 태극기를 달아 주세요." }],
      [m === 5 && d === 5, { title: "어린이날", sub: "5월 5일", art: "balloons", info: "어린이를 위한 날입니다." }],
      [isLunar(k, 4, 8), { title: "부처님오신날", sub: "음력 4월 8일", art: "lanterns", info: "부처님이 태어나신 날을 기념하는 날입니다." }],
      [m === 6 && d === 6, { title: "현충일", sub: "순국선열과 호국영령을 기립니다 · 6월 6일", art: "memorial", info: "오전 10시 추모 사이렌에 맞춰 1분간 묵념합니다. 태극기는 조기로 답니다." }],
      [m === 8 && d === 15, { title: "광복절", sub: "8월 15일", art: "nation", info: "1945년 광복과 1948년 정부 수립을 기념하는 날입니다." }],
      [isLunar(k, 8, 15), { title: "추석", sub: "한가위만 같아라 · 음력 8월 15일", art: "moon", info: "풍성한 한가위 보내세요. 오늘 밤엔 보름달이 뜹니다." }],
      [isLunar(next, 8, 15) || isLunar(prev, 8, 15), { title: "추석 연휴", sub: "풍성한 한가위 보내세요", art: "moon", info: "추석 앞뒤 하루도 공휴일입니다." }],
      [m === 10 && d === 3, { title: "개천절", sub: "10월 3일", art: "sky", info: "하늘이 열린 날, 단군이 고조선을 세운 것을 기념하는 날입니다." }],
      [m === 10 && d === 9, { title: "한글날", sub: "10월 9일", art: "hangul", info: "세종대왕의 훈민정음 반포를 기념하는 날입니다." }],
      [m === 12 && d === 24, { title: "크리스마스 이브", sub: "따뜻한 밤 보내세요", art: "lights", info: "내일은 크리스마스입니다." }],
      [m === 12 && d === 25, { title: "메리 크리스마스", sub: "12월 25일", art: "lights", info: "즐거운 성탄절 보내세요." }],
      [m === 12 && d === 31, { title: "올해도 수고 많으셨어요", sub: "12월 31일 · 한 해의 마지막 날", art: "lights", info: "한 해를 돌아보고 새해 계획을 세워 보세요." }],
      [m === 12, { title: "즐거운 연말 보내세요", sub: `크리스마스까지 D-${App.diffDays(k, xmas)}`, art: "lights", info: "연말 시즌입니다. 크리스마스와 새해까지 남은 날을 세어 보세요." }],
    ];
    const hit = list.find(([ok]) => ok);
    return hit ? { kind: "holiday", ...hit[1] } : null;
  }

  // 개인 기념일 (설정에서 등록한 것)
  const personal = () => Store.get("doodle.personal", []);
  function personalOf(k) {
    const { m, d } = mdOf(k);
    const leapYear = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
    const hit = personal().find((p) => p.lunar ? isLunar(k, p.m, p.d)
      : (p.m === m && p.d === d) || (p.m === 2 && p.d === 29 && m === 2 && d === 28 && !leapYear(+k.slice(0, 4))));
    if (!hit) return null;
    const [label, art] = TYPES[hit.type] || TYPES.etc;
    const title = hit.type === "birthday" ? `${hit.name} 생일 축하해요` : hit.type === "wedding" ? `${hit.name}` : hit.name;
    const years = hit.year ? +k.slice(0, 4) - hit.year : 0;
    const sub = `${label}${years > 0 ? ` · ${years}${hit.type === "wedding" ? "주년" : "번째"}` : ""} · ${hit.lunar ? "음력 " : ""}${hit.m}월 ${hit.d}일`;
    return { kind: "personal", title, sub, art, info: "설정에서 등록한 개인 기념일입니다." };
  }

  // 오늘 보여줄 기념일 (개인 기념일이 명절보다 우선)
  function doodleOf(k) { return personalOf(k) || holidayOf(k); }

  // ─────────────────────────────────────────────────────────────
  // 3. 화면 그리기
  // ─────────────────────────────────────────────────────────────
  // 미리보기용 날짜 (?doodleDate=YYYY-MM-DD)
  function dayKey() {
    const q = new URLSearchParams(location.search).get("doodleDate");
    return q && /^\d{4}-\d{2}-\d{2}$/.test(q) ? q : App.today();
  }

  function render() {
    const box = $("#doodle");
    if (!box) return;
    const k = dayKey();
    const dd = Store.get("doodle.on", true) && Store.get("doodle.hideDay", "") !== k ? doodleOf(k) : null;
    box.innerHTML = "";
    box.classList.toggle("hidden", !dd);
    if (!dd) return;

    const btn = h("button", { type: "button", class: `doodle-btn art-${dd.art}` + (DARK_ART.has(dd.art) ? " on-dark" : ""), title: `${dd.title} — 눌러서 자세히 보기`, onclick: () => openInfo(dd, k) });
    // 그림: 이 파일에서 만든 고정 SVG만 넣음 (사용자가 입력한 글자는 아래 텍스트로만 표시 → 안전)
    const art = document.createElement("div");
    art.className = "doodle-art";
    art.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${ART[dd.art]()}</svg>`;
    btn.append(art, h("div", { class: "doodle-text" },
      h("b", { text: dd.title }),
      h("span", { text: dd.sub })));
    box.append(btn);
  }

  // 로고를 눌렀을 때: 설명 + 오늘 숨기기
  function openInfo(dd, k) {
    const body = h("div", null,
      h("p", { text: dd.sub }),
      h("p", { class: "muted", text: dd.info }),
      h("div", { class: "btn-row" },
        dd.kind === "holiday" ? h("a", { class: "btn", href: "https://doodles.google/", target: "_blank", rel: "noopener noreferrer", text: "구글 두들 보기 ↗" }) : null,
        h("button", { class: "btn", type: "button", text: "오늘은 숨기기", onclick: () => { Store.set("doodle.hideDay", k); App.closeModal(); render(); } }),
        h("button", { class: "btn", type: "button", text: "기념일 관리", onclick: () => { App.closeModal(); document.getElementById("settingsBtn").click(); } })));
    App.openModal(dd.title, body);
  }

  // ─────────────────────────────────────────────────────────────
  // 4. 설정 창에 "기념일 로고" 항목 추가
  // ─────────────────────────────────────────────────────────────
  function settingsSection() {
    const sec = h("div", { class: "set-section" });
    const draw = () => {
      sec.innerHTML = "";
      const on = h("input", { type: "checkbox", checked: Store.get("doodle.on", true), onchange: () => { Store.set("doodle.on", on.checked); render(); } });
      sec.append(h("h4", { text: "기념일 로고" }),
        h("label", { class: "check-row" }, on, " 명절·공휴일과 개인 기념일에 상단 로고 표시"),
        h("p", { class: "muted small", text: LUNAR ? "음력 날짜도 자동으로 계산합니다." : "이 브라우저는 음력 계산을 지원하지 않아 음력 기념일(설날·추석 등)은 표시되지 않습니다." }));

      // 등록된 개인 기념일 목록
      const list = h("ul", { class: "doodle-list" });
      personal().forEach((p) => list.append(h("li", null,
        h("span", { text: `${(TYPES[p.type] || TYPES.etc)[0]} · ${p.name} · ${p.lunar ? "음력 " : ""}${p.m}월 ${p.d}일${p.year ? ` (${p.year}년~)` : ""}` }),
        h("button", { class: "icon-btn small", type: "button", title: "삭제", text: "✕", onclick: () => {
          Store.set("doodle.personal", personal().filter((x) => x.id !== p.id)); draw(); render();
        } }))));
      if (!personal().length) list.append(h("li", { class: "muted small", text: "등록된 개인 기념일이 없습니다." }));
      sec.append(list);

      // 추가 양식
      const name = h("input", { type: "text", placeholder: "이름 (예: 엄마, 우리)", maxlength: "20" });
      const type = h("select", null, ...Object.entries(TYPES).map(([v, [t]]) => h("option", { value: v, text: t })));
      const mon = h("select", null, ...Array.from({ length: 12 }, (_, i) => h("option", { value: i + 1, text: `${i + 1}월` })));
      const day = h("select", null, ...Array.from({ length: 31 }, (_, i) => h("option", { value: i + 1, text: `${i + 1}일` })));
      const year = h("input", { type: "number", placeholder: "시작 연도(선택)", min: "1900", max: "2100" });
      const lunar = h("input", { type: "checkbox" });
      const add = h("button", { class: "btn primary", type: "button", text: "추가", onclick: () => {
        const n = name.value.trim();
        if (!n) { App.toast("이름을 입력해 주세요"); name.focus(); return; }
        const y = parseInt(year.value, 10);
        Store.set("doodle.personal", [...personal(), {
          id: App.uid(), name: n, type: type.value, m: +mon.value, d: +day.value,
          lunar: lunar.checked, year: y >= 1900 && y <= 2100 ? y : null,
        }]);
        draw(); render(); App.toast("기념일을 추가했습니다");
      } });
      sec.append(h("div", { class: "doodle-form" }, name, type, mon, day, year,
        h("label", { class: "check-row" }, lunar, " 음력"), add));
    };
    draw();
    return sec;
  }

  // ── 시작 ──
  App.settingsExtras = [...(App.settingsExtras || []), settingsSection];
  window.addEventListener("DOMContentLoaded", () => {
    try { render(); } catch (e) { console.error("기념일 로고 오류:", e); }
  });
  App.on("daychange", render); // 자정이 지나면 다시 확인
})();
