// =====================================================================
// config.js — 내 대시보드 설정 파일 (2.0)
// 이 파일만 고치면 도시, 종목, 뉴스, 운동 목표 등을 바꿀 수 있습니다.
// ※ 비밀번호·API 키 같은 비밀 값은 절대 이 파일에 넣지 마세요.
//    (이 파일은 GitHub에 공개됩니다)
// =====================================================================

const CONFIG = {
  // 인사말에 들어갈 이름 (비워두면 이름 없이 인사) — 설정 화면에서도 변경 가능
  userName: "",

  // 날짜·시간 기준 시간대 (한국시간)
  timeZone: "Asia/Seoul",

  // ── 데이터 중계(프록시) 설정 ───────────────────────────────
  // 증시·뉴스 사이트는 브라우저 직접 호출을 막아 두었기 때문에 중계가 필요합니다.
  // 순서: ① 내 PC의 server.py → ② 아래 proxyUrl(내 Cloudflare 중계, 선택) → ③ 무료 공용 중계
  // Cloudflare 중계를 만들었다면 주소를 넣으세요. 예: "https://my-proxy.아이디.workers.dev"
  proxyUrl: "",

  // ── 날씨 ──────────────────────────────────────────────────
  // 날씨 카드의 "지역 변경" 버튼으로도 바꿀 수 있습니다 (그쪽 설정이 우선)
  weather: {
    cityName: "포항",
    latitude: 36.019,
    longitude: 129.343,
    refreshMinutes: 30, // 자동 갱신 주기 (분)
  },

  // ── 증시 ──────────────────────────────────────────────────
  // symbol = Yahoo Finance 종목 코드. digits = 소수점 자리수, unit = 단위 표시
  // 증시 카드의 "종목 추가"로 화면에서도 관심 종목을 더할 수 있습니다.
  market: {
    refreshMinutes: 5,        // 장이 열려 있을 때 갱신 주기 (분)
    closedRefreshMinutes: 60, // 모든 장이 닫혀 있을 때 갱신 주기 (분)
    groups: [
      {
        id: "us", title: "미국 지수",
        items: [
          { name: "다우존스", symbol: "^DJI" },
          { name: "S&P 500", symbol: "^GSPC" },
          { name: "나스닥 종합", symbol: "^IXIC" },
          { name: "필라델피아 반도체", symbol: "^SOX" },
          { name: "러셀 2000", symbol: "^RUT" },
        ],
      },
      {
        id: "kr", title: "한국 지수",
        items: [
          { name: "KOSPI", symbol: "^KS11" },
          { name: "KOSDAQ", symbol: "^KQ11" },
        ],
      },
      {
        id: "macro", title: "글로벌 경제지표",
        items: [
          { name: "원·달러 환율", symbol: "KRW=X", unit: "원" },
          { name: "달러인덱스 DXY", symbol: "DX-Y.NYB" },
          { name: "미국 2년물 금리", symbol: "2YY=F", unit: "%", digits: 3, note: "2년물 국채금리 선물 기준" },
          { name: "미국 10년물 금리", symbol: "^TNX", unit: "%", digits: 3 },
          { name: "VIX 변동성", symbol: "^VIX" },
          { name: "WTI 유가", symbol: "CL=F", unit: "$", note: "근월물 선물" },
          { name: "국제 금", symbol: "GC=F", unit: "$", note: "근월물 선물" },
        ],
      },
      {
        id: "watch", title: "관심 종목",
        items: [
          { name: "삼성전자", symbol: "005930.KS", digits: 0, unit: "원" },
          { name: "SK하이닉스", symbol: "000660.KS", digits: 0, unit: "원" },
          { name: "테슬라", symbol: "TSLA", unit: "$" },
          { name: "마이크론", symbol: "MU", unit: "$" },
          { name: "엔비디아", symbol: "NVDA", unit: "$" },
          { name: "SpaceX", symbol: "SPCX", unit: "$", note: "2026년 나스닥 상장 (SPCX)" },
          { name: "S&P500 ETF", symbol: "SPY", unit: "$" },
          { name: "나스닥100 ETF", symbol: "QQQ", unit: "$" },
        ],
      },
    ],
  },

  // ── 뉴스 ──────────────────────────────────────────────────
  // RSS(언론사가 공개하는 제목·링크 목록)만 사용합니다. 본문은 가져오지 않습니다.
  news: {
    refreshMinutes: 30,
    itemsPerCategory: 8,
    categories: [
      {
        id: "top", title: "국내외 주요뉴스",
        feeds: [
          { name: "연합뉴스", url: "https://www.yna.co.kr/rss/news.xml" },
          { name: "구글 뉴스", url: "https://news.google.com/rss?hl=ko&gl=KR&ceid=KR:ko" },
        ],
        links: [
          { name: "네이버 뉴스", url: "https://news.naver.com/" },
          { name: "연합뉴스", url: "https://www.yna.co.kr/" },
          { name: "BBC 코리아", url: "https://www.bbc.com/korean" },
        ],
      },
      {
        id: "econ", title: "경제·금융",
        feeds: [
          { name: "연합뉴스 경제", url: "https://www.yna.co.kr/rss/economy.xml" },
          { name: "연합뉴스 마켓", url: "https://www.yna.co.kr/rss/market.xml" },
          { name: "구글 뉴스 경제", url: "https://news.google.com/rss/headlines/section/topic/BUSINESS?hl=ko&gl=KR&ceid=KR:ko" },
        ],
        links: [
          { name: "한국경제", url: "https://www.hankyung.com/" },
          { name: "매일경제", url: "https://www.mk.co.kr/" },
          { name: "네이버 증권", url: "https://finance.naver.com/" },
        ],
      },
      {
        id: "posco", title: "포스코",
        feeds: [
          { name: "구글 뉴스 '포스코'", url: "https://news.google.com/rss/search?q=%ED%8F%AC%EC%8A%A4%EC%BD%94&hl=ko&gl=KR&ceid=KR:ko" },
        ],
        links: [
          { name: "포스코 뉴스룸", url: "https://newsroom.posco.com/kr/" },
          { name: "네이버 '포스코' 검색", url: "https://search.naver.com/search.naver?where=news&query=%ED%8F%AC%EC%8A%A4%EC%BD%94" },
        ],
      },
    ],
  },

  // ── 건강·운동 ──────────────────────────────────────────────
  health: {
    weeklyWeightGoal: 4, // 주간 웨이트 트레이닝 목표 (회)
    weeklyRunGoal: 1,    // 주간 러닝 목표 (회)
  },

  // ── 영어 학습 ──────────────────────────────────────────────
  english: {
    wordsPerDay: 5,
    phrasesPerDay: 3,
    quizPerDay: 3,
    speechRate: 0.9, // 발음 속도 (1이 보통)
  },

  // ── 증시 브리핑 바로가기 ───────────────────────────────────
  briefing: {
    chatgptUrl: "https://chatgpt.com/", // 브리핑 대화를 열 주소
  },
};
