// =====================================================================
// doodle.js — 상단 기념일 로고 (구글 두들처럼 특별한 날에만 그림 로고 표시)
//   · 명절·공휴일: 신정, 설날(음력), 삼일절, 어린이날, 부처님오신날(음력), 현충일,
//                  광복절, 추석(음력), 개천절, 한글날, 크리스마스, 연말 시즌
//   · 개인 기념일: ⚙ 설정 → "기념일 로고"에서 생일·결혼기념일 등 등록 (음력 가능)
//   · 그림은 모두 이 파일 안에서 직접 그린 SVG(벡터 그림)입니다. 외부 이미지 사용 안 함.
//   · 기념일에는 상단이 화면 높이 50%의 그림 배너가 되고, 시계·날짜가 그 안에 표시됩니다.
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
  // 1. 그림 (SVG) — 상단 큰 배너용
  //    세로는 항상 240, 가로(W)는 화면 비율에 맞춰 바뀝니다. (PC는 넓게, 휴대폰은 좁게)
  //    가운데는 날짜·시계가 들어가므로 장식은 주로 가장자리에 배치합니다.
  // ─────────────────────────────────────────────────────────────
  const H = 240;
  const COLORS = ["#ff5a5f", "#ffb400", "#3ecf8e", "#3d8bfd", "#b46cff", "#ff8a3d"];
  // 항상 같은 결과가 나오는 난수 (그림이 새로고침마다 바뀌지 않도록)
  const rnd = (seed, i) => { const v = Math.sin(seed * 99.13 + i * 12.9898) * 43758.5453; return v - Math.floor(v); };
  const bg = (id, c1, c2, vertical = true) =>
    `<defs><linearGradient id="${id}" x1="0" y1="0" x2="${vertical ? 0 : 1}" y2="${vertical ? 1 : 0}"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient></defs>`;
  const fill = (W, id) => `<rect width="${W}" height="${H}" fill="url(#${id})"/>`;

  // 무궁화 한 송이
  function flower(x, y, r, petal, heart) {
    let s = "";
    for (let i = 0; i < 5; i++) {
      const a = (i * 72 - 90) * Math.PI / 180;
      s += `<circle cx="${x + Math.cos(a) * r * 0.55}" cy="${y + Math.sin(a) * r * 0.55}" r="${r * 0.52}" fill="${petal}" opacity=".92"/>`;
    }
    return s + `<circle cx="${x}" cy="${y}" r="${r * 0.28}" fill="${heart}"/>`;
  }
  // 흩날리는 색종이
  function confetti(W, seed, n) {
    let s = "";
    for (let i = 0; i < n; i++) {
      const x = rnd(seed, i) * W, y = rnd(seed, i + 500) * H;
      s += `<rect x="${x}" y="${y}" width="8" height="15" rx="2" fill="${COLORS[i % COLORS.length]}" opacity=".7" transform="rotate(${rnd(seed, i + 900) * 180} ${x} ${y})"/>`;
    }
    return s;
  }
  // 반짝이는 별
  function stars(W, seed, n, maxY = H) {
    let s = "";
    for (let i = 0; i < n; i++)
      s += `<circle cx="${rnd(seed, i) * W}" cy="${rnd(seed, i + 300) * maxY}" r="${i % 4 ? 1.3 : 2.2}" fill="#fff" class="dg-twinkle" style="animation-delay:${(i * 0.37) % 3}s"/>`;
    return s;
  }

  // 반짝이는 전구 줄 (크리스마스·연말) — 밤하늘 위로 늘어진 전구 두 줄 + 눈
  function artLights(W) {
    let s = bg("dgL", "#121a35", "#26386e") + fill(W, "dgL") + stars(W, 3, Math.round(W / 9));
    s += `<defs><filter id="dgBlur" x="-1" y="-1" width="3" height="3"><feGaussianBlur stdDeviation="6"/></filter></defs>`;
    // [시작 높이, 처지는 방향, 처짐 깊이, 한 마디 길이]
    [[0, 1, 46, 160], [H, -1, 34, 200]].forEach(([y0, dir, sag, seg], row) => {
      let path = `M ${-seg / 2} ${y0}`;
      for (let x = -seg / 2; x < W + seg; x += seg) path += ` Q ${x + seg / 2} ${y0 + dir * sag * 2} ${x + seg} ${y0}`;
      s += `<path d="${path}" fill="none" stroke="#0b1022" stroke-width="2.4"/>`;
      const step = seg / 4;
      for (let i = 0, x = -seg / 2 + step / 2; x < W + step; i++, x += step) {
        const t = ((x + seg / 2) % seg) / seg;
        const y = y0 + dir * sag * 4 * t * (1 - t); // 2차 곡선 위 높이
        const c = COLORS[(i + row * 2) % COLORS.length];
        const by = y + dir * 13;
        s += `<circle cx="${x}" cy="${by}" r="16" fill="${c}" opacity=".75" filter="url(#dgBlur)" class="dg-twinkle" style="animation-delay:${(i * 0.41) % 2.4}s"/>`;
        s += `<rect x="${x - 4}" y="${dir > 0 ? y : y - 6}" width="8" height="6" rx="1.5" fill="#55606b"/>`;
        s += `<ellipse cx="${x}" cy="${by}" rx="7" ry="10" fill="${c}"/>`;
        s += `<ellipse cx="${x - 2.4}" cy="${by - dir * 3}" rx="2" ry="3.4" fill="#fff" opacity=".7"/>`;
      }
    });
    return s;
  }

  // 해돋이 (신정·설날) — 붉은 해, 물결, 방패연
  function artSunrise(W) {
    let s = bg("dgS", "#ffd9b0", "#fff4e6") + fill(W, "dgS");
    s += `<circle cx="${W * 0.82}" cy="${H - 58}" r="80" fill="#ffb37a" opacity=".35"/><circle cx="${W * 0.82}" cy="${H - 58}" r="56" fill="#ff5a3c" opacity=".9"/>`;
    const wave = (y, amp, c, op) => {
      let d = `M0 ${y}`;
      for (let x = 0; x < W + 120; x += 120) d += ` Q ${x + 30} ${y - amp} ${x + 60} ${y} T ${x + 120} ${y}`;
      return `<path d="${d} V${H} H0Z" fill="${c}" opacity="${op}"/>`;
    };
    s += wave(H - 52, 14, "#7fb3ff", 0.55) + wave(H - 30, 12, "#3d7be0", 0.6);
    const kite = (x, y, k, rot) => `<g transform="translate(${x} ${y}) rotate(${rot}) scale(${k})"><rect width="26" height="32" rx="2" fill="#fff" stroke="#d84a3a" stroke-width="2"/><circle cx="13" cy="16" r="5" fill="#d84a3a"/><path d="M13 32 q -6 14 4 26 q 8 10 -2 22" fill="none" stroke="#d84a3a" stroke-width="1.4"/></g>`;
    s += kite(W * 0.08, 30, 2.2, -12) + kite(W * 0.2, 70, 1.2, 10);
    return s;
  }

  // 보름달 (추석) — 밤하늘, 큰 보름달, 언덕, 송편
  function artMoon(W) {
    let s = bg("dgN", "#1a2650", "#3a4f8f") + fill(W, "dgN") + stars(W, 5, Math.round(W / 8), H - 60);
    s += `<defs><radialGradient id="dgMoon"><stop offset="0" stop-color="#fff8d6"/><stop offset=".7" stop-color="#ffe58a"/><stop offset="1" stop-color="#ffd24d"/></radialGradient></defs>`;
    s += `<circle cx="${W - 120}" cy="86" r="90" fill="#ffe58a" opacity=".12"/><circle cx="${W - 120}" cy="86" r="58" fill="url(#dgMoon)"/>`;
    s += `<path d="M0 ${H - 40} Q ${W * 0.25} ${H - 90} ${W * 0.5} ${H - 45} T ${W} ${H - 55} V${H} H0Z" fill="#14203f"/>`;
    [["#f6d9e4", 50], ["#d9f0d3", 92], ["#fff3c9", 134], ["#f6d9e4", 72]].forEach(([c, x], i) =>
      s += `<path d="M${x - 24} ${H - 14 - (i === 3 ? 20 : 0)} Q ${x} ${H - 58 - (i === 3 ? 20 : 0)} ${x + 24} ${H - 14 - (i === 3 ? 20 : 0)} Z" fill="${c}" stroke="#00000030"/>`);
    return s;
  }

  // 무궁화와 빨강·파랑 물결 (삼일절·광복절)
  function artNation(W) {
    let s = bg("dgF", "#ffffff", "#eef3ff") + fill(W, "dgF");
    const wave = (y, c) => `<path d="M0 ${y} Q ${W * 0.2} ${y - 40} ${W * 0.4} ${y - 8} T ${W * 0.8} ${y - 14} T ${W} ${y - 30} V${H} H0Z" fill="${c}" opacity=".16"/>`;
    s += wave(H - 40, "#cd2e3a") + wave(H - 14, "#0047a0");
    [[70, 70, 46], [150, 160, 24], [40, 190, 18]].forEach(([x, y, r]) => s += flower(x, y, r, "#e17bb0", "#b8326f"));
    [[W - 80, 76, 42], [W - 160, 168, 22], [W - 40, 190, 16]].forEach(([x, y, r]) => s += flower(x, y, r, "#f0a9cd", "#b8326f"));
    return s;
  }

  // 풍선 (어린이날)
  function artBalloons(W) {
    let s = bg("dgB", "#dff3ff", "#f7fcff") + fill(W, "dgB") + confetti(W, 11, Math.round(W / 40));
    const side = (x0, dirX) => {
      for (let i = 0; i < 5; i++) {
        const x = x0 + dirX * (i * 42 + (i % 2) * 10), y = 60 + (i % 3) * 38 + rnd(2, i) * 20;
        s += `<path d="M${x} ${y + 34} q -8 30 4 60 q 10 30 -2 ${H - y - 94}" fill="none" stroke="#8892a6" stroke-width="1.4"/>`;
        s += `<g class="dg-float" style="animation-delay:${i * 0.4}s"><ellipse cx="${x}" cy="${y}" rx="26" ry="33" fill="${COLORS[(i + (dirX > 0 ? 0 : 3)) % 6]}"/>`;
        s += `<ellipse cx="${x - 9}" cy="${y - 12}" rx="5" ry="9" fill="#fff" opacity=".55"/></g>`;
      }
    };
    side(40, 1); side(W - 40, -1);
    return s;
  }

  // 연등 (부처님오신날) — 위쪽 줄에 연등이 가로로 이어짐
  function artLanterns(W) {
    let s = bg("dgT", "#fff3e0", "#fffaf3") + fill(W, "dgT");
    const n = Math.max(3, Math.round(W / 110));
    s += `<path d="M -10 10 Q ${W / 2} 70 ${W + 10} 10" fill="none" stroke="#9a7b5a" stroke-width="2"/>`;
    for (let i = 0; i < n; i++) {
      const x = (i + 0.5) * W / n, t = x / W, y = 10 + 60 * 2 * t * (1 - t) * 1;
      const c = ["#ff7aa2", "#ffb84d", "#7ccf8a", "#8fb5ff"][i % 4];
      s += `<line x1="${x}" y1="${y}" x2="${x}" y2="${y + 24}" stroke="#9a7b5a" stroke-width="1.5"/>`;
      s += `<g class="dg-float" style="animation-delay:${i * 0.45}s"><ellipse cx="${x}" cy="${y + 56}" rx="30" ry="34" fill="${c}"/>`;
      for (let k = -1; k <= 1; k++) s += `<path d="M${x + k * 14} ${y + 24} q ${k * 12} 32 0 66" fill="none" stroke="#ffffffa0" stroke-width="2"/>`;
      s += `<line x1="${x}" y1="${y + 90}" x2="${x}" y2="${y + 112}" stroke="${c}" stroke-width="3"/></g>`;
    }
    return s;
  }

  // 한글 자모 (한글날) — 자음·모음이 화면에 흩어짐
  function artHangul(W) {
    let s = bg("dgK", "#fbfaf3", "#f3efe2") + fill(W, "dgK");
    const J = "ㄱㄴㄷㄹㅁㅂㅅㅇㅈㅊㅋㅌㅍㅎㅏㅑㅓㅕㅗㅛㅜㅠㅡㅣ";
    const n = Math.round(W / 34);
    for (let i = 0; i < n; i++) {
      const x = rnd(9, i) * W, y = 30 + rnd(9, i + 200) * (H - 30), f = 28 + rnd(9, i + 400) * 52;
      s += `<text x="${x}" y="${y}" font-size="${f}" font-weight="800" fill="${COLORS[i % 6]}" opacity=".45" font-family="Pretendard, sans-serif">${J[i % J.length]}</text>`;
    }
    return s;
  }

  // 하늘·해·구름·산 (개천절)
  function artSky(W) {
    let s = bg("dgSk", "#9fd3ff", "#e8f6ff") + fill(W, "dgSk");
    s += `<circle cx="90" cy="70" r="36" fill="#ffc93c"/>`;
    for (let i = 0; i < 12; i++) {
      const a = i * Math.PI / 6;
      s += `<line x1="${90 + Math.cos(a) * 46}" y1="${70 + Math.sin(a) * 46}" x2="${90 + Math.cos(a) * 58}" y2="${70 + Math.sin(a) * 58}" stroke="#ffc93c" stroke-width="4" stroke-linecap="round"/>`;
    }
    const cloud = (x, y, k) => `<g fill="#fff" transform="translate(${x} ${y}) scale(${k})"><circle cx="0" cy="0" r="16"/><circle cx="20" cy="-8" r="20"/><circle cx="42" cy="2" r="15"/><rect x="-8" y="0" width="58" height="16" rx="8"/></g>`;
    s += cloud(W - 180, 60, 1.6) + cloud(W * 0.3, 40, 1) + cloud(W * 0.62, 90, 1.2);
    s += `<path d="M0 ${H} L ${W * 0.18} ${H - 70} L ${W * 0.32} ${H - 30} L ${W * 0.55} ${H - 90} L ${W * 0.75} ${H - 40} L ${W * 0.9} ${H - 75} L ${W} ${H - 50} V${H}Z" fill="#7aa88a" opacity=".55"/>`;
    return s;
  }

  // 차분한 흰 꽃 (현충일)
  function artMemorial(W) {
    let s = bg("dgM", "#eef1f5", "#f8f9fb") + fill(W, "dgM");
    [[70, 1], [W - 70, -1]].forEach(([x, d]) => {
      s += `<path d="M${x} 110 Q ${x + d * 10} 170 ${x} ${H}" fill="none" stroke="#6b8f71" stroke-width="3"/>`;
      s += `<path d="M${x + d * 2} 170 q ${d * 24} -14 ${d * 38} -4 q ${d * -18} 14 ${d * -38} 4" fill="#6b8f71"/>`;
      s += flower(x, 90, 36, "#ffffff", "#c9ccd6");
    });
    return s;
  }

  // 생일 케이크 + 색종이
  function artCake(W) {
    let s = bg("dgC", "#ffe8f1", "#fff7fb") + fill(W, "dgC") + confetti(W, 1, Math.round(W / 22));
    s += `<g transform="translate(30 ${H - 150}) scale(1.9)">
      <rect x="6" y="30" width="56" height="34" rx="6" fill="#ffd1e0"/><rect x="6" y="30" width="56" height="10" rx="4" fill="#fff"/>
      <rect x="0" y="62" width="68" height="6" rx="3" fill="#e3b7c6"/>`;
    [18, 34, 50].forEach((x, i) => {
      s += `<rect x="${x - 2}" y="12" width="4" height="18" rx="1.5" fill="${COLORS[i + 2]}"/>`;
      s += `<ellipse cx="${x}" cy="7" rx="3" ry="5" fill="#ffb400" class="dg-twinkle" style="animation-delay:${i * 0.3}s"/>`;
    });
    s += `</g>`;
    // 오른쪽 선물 상자
    s += `<g transform="translate(${W - 150} ${H - 120}) scale(1.6)"><rect width="60" height="50" rx="4" fill="#8fb5ff"/><rect x="26" width="8" height="50" fill="#ff5a5f"/><rect y="18" width="60" height="8" fill="#ff5a5f"/><path d="M30 0 q -18 -20 -22 -4 q 4 6 22 4 q 18 2 22 -4 q -4 -16 -22 4" fill="#ff5a5f"/></g>`;
    return s;
  }

  // 반지와 하트 (결혼기념일)
  function artRings(W) {
    let s = bg("dgR", "#fff1ec", "#fffaf8") + fill(W, "dgR");
    s += `<g transform="translate(40 60) scale(2.2)"><circle cx="20" cy="30" r="15" fill="none" stroke="#e0b44c" stroke-width="5"/><circle cx="42" cy="30" r="15" fill="none" stroke="#c9ccd6" stroke-width="5"/><path d="M20 4 l -4 -5 h 8 z" fill="#9fd8ff"/></g>`;
    for (let i = 0; i < Math.round(W / 60); i++) {
      const x = W * 0.55 + rnd(4, i) * W * 0.42, y = 20 + rnd(4, i + 50) * (H - 40), k = 1.2 + rnd(4, i + 90) * 2;
      s += `<path transform="translate(${x} ${y}) scale(${k})" d="M0 6 C -10 -2 -6 -10 0 -5 C 6 -10 10 -2 0 6 Z" fill="#ff6b8b" opacity=".8" class="dg-float" style="animation-delay:${(i * 0.5) % 3}s"/>`;
    }
    return s;
  }

  // 색종이 (기타 기념일)
  const artConfetti = (W) => bg("dgO", "#f6f4ff", "#fdfcff") + fill(W, "dgO") + confetti(W, 7, Math.round(W / 14));

  const ART = {
    lights: artLights, sunrise: artSunrise, moon: artMoon, nation: artNation, balloons: artBalloons,
    lanterns: artLanterns, hangul: artHangul, sky: artSky, memorial: artMemorial,
    cake: artCake, rings: artRings, confetti: artConfetti,
  };
  // 배경이 어두운 그림 (글자를 흰색으로)
  const DARK_ART = new Set(["moon", "lights"]);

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
  // 3. 화면 그리기 — 기념일에는 상단 헤더가 화면 높이 50%의 큰 그림 배너로 바뀌고
  //    시계·날짜·인사말·기념일 이름이 그림 가운데에 함께 표시됩니다.
  // ─────────────────────────────────────────────────────────────
  // 미리보기용 날짜 (?doodleDate=YYYY-MM-DD)
  function dayKey() {
    const q = new URLSearchParams(location.search).get("doodleDate");
    return q && /^\d{4}-\d{2}-\d{2}$/.test(q) ? q : App.today();
  }

  let current = null;  // 오늘 표시 중인 기념일
  let drawnW = 0;      // 마지막으로 그린 그림 가로 길이 (창 크기가 바뀔 때만 다시 그림)

  // 배경 그림 그리기: 배너의 가로·세로 비율에 맞춰 SVG 가로 길이를 정함
  function drawArt(force) {
    const box = $("#doodle");
    if (!current || !box) return;
    const r = box.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const W = Math.round(H * r.width / r.height);
    if (!force && Math.abs(W - drawnW) < 8) return;
    drawnW = W;
    // 이 파일에서 만든 고정 SVG만 넣음 (사용자가 입력한 글자는 넣지 않음 → 안전)
    box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${ART[current.art](W)}</svg>`;
  }

  function render() {
    const hero = document.querySelector(".hero");
    const box = $("#doodle"), cap = $("#doodleCaption");
    if (!hero || !box || !cap) return;
    const k = dayKey();
    current = Store.get("doodle.on", true) && Store.get("doodle.hideDay", "") !== k ? doodleOf(k) : null;

    hero.classList.toggle("has-doodle", !!current);
    hero.classList.toggle("doodle-dark", !!current && DARK_ART.has(current.art));
    box.classList.toggle("hidden", !current);
    cap.classList.toggle("hidden", !current);
    if (!current) { box.innerHTML = ""; drawnW = 0; return; }

    // 기념일 이름 (누르면 설명 창)
    cap.innerHTML = "";
    cap.append(h("b", { text: current.title }), h("span", { text: current.sub }));
    cap.title = "눌러서 자세히 보기";
    cap.onclick = () => openInfo(current, k);
    drawArt(true);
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

  // ── 달력(gcal.js)에서 쓰도록: 그날의 공휴일 이름, 개인 기념일 ──
  App.holidayName = (k) => {
    const { m, d } = mdOf(k);
    const p = App.addDays(k, -1), n = App.addDays(k, 1);
    if (m === 1 && d === 1) return "신정";
    if (isLunar(k, 1, 1)) return "설날";
    if (isLunar(n, 1, 1) || isLunar(p, 1, 1)) return "설 연휴";
    if (m === 3 && d === 1) return "삼일절";
    if (m === 5 && d === 5) return "어린이날";
    if (isLunar(k, 4, 8)) return "부처님오신날";
    if (m === 6 && d === 6) return "현충일";
    if (m === 8 && d === 15) return "광복절";
    if (isLunar(k, 8, 15)) return "추석";
    if (isLunar(n, 8, 15) || isLunar(p, 8, 15)) return "추석 연휴";
    if (m === 10 && d === 3) return "개천절";
    if (m === 10 && d === 9) return "한글날";
    if (m === 12 && d === 25) return "크리스마스";
    return "";
  };
  App.anniversaryOn = (k) => { const x = personalOf(k); return x ? x.title : ""; };

  // ── 시작 ──
  App.settingsExtras = [...(App.settingsExtras || []), settingsSection];
  window.addEventListener("DOMContentLoaded", () => {
    try { render(); } catch (e) { console.error("기념일 로고 오류:", e); }
    // 창 크기가 바뀌면(휴대폰 회전 등) 그림 비율 다시 맞춤
    let timer = null;
    window.addEventListener("resize", () => { clearTimeout(timer); timer = setTimeout(() => drawArt(false), 150); });
  });
  App.on("daychange", render); // 자정이 지나면 다시 확인
  App.on("sync-updated", render); // 다른 기기에서 기념일이 바뀌면 다시 확인
})();
