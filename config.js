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
  proxyUrl: "https://dash-proxy.bonap1982.workers.dev",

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
  // ── ⑨ 포트폴리오 (portfolio.js) ──
  //   보유 종목·단가·수량은 여기 적지 않습니다 (개인 정보) → 화면에서 입력, 브라우저와 내 동기화 서버에만 저장
  portfolio: {
    refreshOpenSec: 60,     // 장이 열려 있을 때 시세 갱신 주기(초) — 1분
    refreshClosedMin: 15,   // 장이 닫혀 있을 때 갱신 주기(분) — 불필요한 호출 줄이기
    // 매도 시그널 기준 (30년차 트레이더의 기본 원칙)
    stopLevels: [-10, -20, -25], // 1·2·3차 손절선 (평단 대비 %) — 단계마다 원래 수량의 1/3, 3차는 남은 전량
    takeLevels: [30, 50, 100],   // 1·2·3차 익절선 (평단 대비 %) — 단계마다 원래 수량의 1/3, 3차는 남은 전량
    rsiHot: 70,             // RSI 70 이상 = 과열
    // 오늘의 추천 종목 후보 (여기서 매일 점수가 가장 높은 1개씩)
    picksKR: [
      ["005930.KS", "삼성전자"], ["000660.KS", "SK하이닉스"], ["373220.KS", "LG에너지솔루션"], ["207940.KS", "삼성바이오로직스"],
      ["005380.KS", "현대차"], ["000270.KS", "기아"], ["068270.KS", "셀트리온"], ["005490.KS", "POSCO홀딩스"],
      ["035420.KS", "NAVER"], ["035720.KS", "카카오"], ["105560.KS", "KB금융"], ["055550.KS", "신한지주"],
      ["012450.KS", "한화에어로스페이스"], ["034020.KS", "두산에너빌리티"], ["329180.KS", "HD현대중공업"], ["006400.KS", "삼성SDI"],
      ["051910.KS", "LG화학"], ["028260.KS", "삼성물산"], ["012330.KS", "현대모비스"], ["042660.KS", "한화오션"],
    ],
    picksUS: [
      ["AAPL", "애플"], ["MSFT", "마이크로소프트"], ["NVDA", "엔비디아"], ["AMZN", "아마존"], ["GOOGL", "알파벳"],
      ["META", "메타"], ["TSLA", "테슬라"], ["AVGO", "브로드컴"], ["AMD", "AMD"], ["MU", "마이크론"],
      ["PLTR", "팔란티어"], ["NFLX", "넷플릭스"], ["COST", "코스트코"], ["LLY", "일라이릴리"], ["JPM", "JP모건"],
      ["V", "비자"], ["ORCL", "오라클"], ["CRM", "세일즈포스"], ["UNH", "유나이티드헬스"], ["XOM", "엑슨모빌"],
    ],
  },

  market: {
    refreshMinutes: 5,        // 장이 열려 있을 때 갱신 주기 (분)
    closedRefreshMinutes: 60, // 모든 장이 닫혀 있을 때 갱신 주기 (분)
    groups: [
      // col: 화면에서 놓일 칸 ("지수" = 왼쪽, "종목" = 오른쪽)
      // rep: 장 상태(정규장·휴장 등)를 판단할 대표 지수
      {
        id: "kr", title: "한국 지수", col: "주요 지수", rep: "^KS11",
        items: [
          { name: "KOSPI", symbol: "^KS11" },
        ],
      },
      {
        id: "us", title: "미국 지수", col: "주요 지수", rep: "^GSPC",
        items: [
          { name: "S&P 500", symbol: "^GSPC" },
          { name: "나스닥 종합", symbol: "^IXIC" },
          { name: "나스닥100 선물", symbol: "NQ=F" },
          { name: "필라델피아 반도체", symbol: "^SOX" },
        ],
      },
      {
        id: "stk-kr", title: "한국 종목", col: "주요 종목", rep: "^KS11",
        items: [
          { name: "삼성전자", symbol: "005930.KS", digits: 0, unit: "원" },
          { name: "SK하이닉스", symbol: "000660.KS", digits: 0, unit: "원" },
        ],
      },
      {
        id: "stk-us", title: "미국 종목", col: "주요 종목", rep: "^GSPC",
        items: [
          { name: "마이크론", symbol: "MU", unit: "$" },
          { name: "팔란티어", symbol: "PLTR", unit: "$" },
        ],
      },
      {
        id: "crypto", title: "가상자산 (24시간)", col: "주요 종목",
        items: [
          { name: "비트코인", symbol: "BTC-USD", digits: 0, unit: "$" },
        ],
      },
      {
        id: "fx", title: "원·달러 환율", col: "환율",
        items: [
          { name: "USD/KRW", symbol: "KRW=X", unit: "원", note: "1달러 기준" },
        ],
      },
      // 다른 항목을 다시 보고 싶으면 아래처럼 그룹을 추가하세요. (코드는 Yahoo Finance 기준)
      //   지수: ^DJI(다우) ^RUT(러셀2000) ^KQ11(코스닥)
      //   지표: KRW=X(원·달러, unit:"원") DX-Y.NYB(달러인덱스) ^TNX(미 10년물, unit:"%") ^VIX CL=F(WTI) GC=F(금)
      //   관심 종목 그룹은 id를 "watch"로 하면 화면의 "+ 종목" 추가 기능이 켜집니다.
      //   { id: "watch", title: "관심 종목", items: [ { name: "삼성전자", symbol: "005930.KS", digits: 0, unit: "원" } ] },
    ],
  },

  // ── 뉴스 ──────────────────────────────────────────────────
  // RSS(언론사가 공개하는 제목·링크 목록)만 사용합니다. 본문은 가져오지 않습니다.
  news: {
    refreshMinutes: 30,
    itemsPerCategory: 5, // 탭마다 보여줄 뉴스 최대 개수
    categories: [
      // 목적별 분류: 주요뉴스 = 정치·사회·국제 (경제 기사는 '경제·금융' 탭으로)
      // exclude: 다른 탭에 이미 있는 기사는 이 탭에서 빼기 (중복 방지)
      {
        id: "top", title: "주요뉴스", exclude: ["econ", "posco"],
        feeds: [
          { name: "연합뉴스 정치", url: "https://www.yna.co.kr/rss/politics.xml" },
          { name: "연합뉴스 사회", url: "https://www.yna.co.kr/rss/society.xml" },
          { name: "연합뉴스 국제", url: "https://www.yna.co.kr/rss/international.xml" },
          { name: "구글 뉴스 국내", url: "https://news.google.com/rss/headlines/section/topic/NATION?hl=ko&gl=KR&ceid=KR:ko" },
          { name: "구글 뉴스 세계", url: "https://news.google.com/rss/headlines/section/topic/WORLD?hl=ko&gl=KR&ceid=KR:ko" },
        ],
        links: [
          { name: "네이버 뉴스", url: "https://news.naver.com/" },
          { name: "연합뉴스", url: "https://www.yna.co.kr/" },
          { name: "BBC 코리아", url: "https://www.bbc.com/korean" },
        ],
      },
      {
        id: "econ", title: "경제·금융", exclude: ["posco"], // 경제·시장·금융 (포스코 기사는 '포스코' 탭으로)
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
        match: "포스코|POSCO", // 제목에 이 단어가 들어간 기사만 표시
        feeds: [
          { name: "Bing 뉴스 '포스코'", url: "https://www.bing.com/news/search?q=%ED%8F%AC%EC%8A%A4%EC%BD%94&format=rss&setlang=ko-KR&cc=KR" },
          { name: "구글 뉴스 '포스코'", url: "https://news.google.com/rss/search?q=%ED%8F%AC%EC%8A%A4%EC%BD%94%20OR%20POSCO&hl=ko&gl=KR&ceid=KR:ko" },
          { name: "포스코 뉴스룸", url: "https://newsroom.posco.com/kr/feed/" },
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
    businessWords: 1, // 오늘의 단어 중 업무 단어 수 (0이면 모두 일상 단어) → 일상 4 + 업무 1
    phrasesPerDay: 4,
    businessPhrases: 1, // 오늘의 회화 중 업무 회화 문장 수 (0이면 모두 일상 회화) → 일상 3 + 업무 1
    quizPerDay: 3,
    speechRate: 0.9, // 발음 속도 (1이 보통)
  },

  // ── 구글 캘린더 (상단 달력) ─────────────────────────────────
  // 클라이언트 ID는 ⚙ 설정 → 구글 캘린더에서 넣는 것을 권장 (여기에 넣어도 됨, 비밀 값 아님)
  googleCalendar: {
    clientId: "427017097555-r7lhk2s5hf7e9o5amdt3ll7nfdqi1tpn.apps.googleusercontent.com", // 공개돼도 안전한 식별 번호 (테스트 사용자 계정만 로그인 가능)
  },

  // ── 증시 브리핑 바로가기 ───────────────────────────────────
  briefing: {
    chatgptUrl: "https://chatgpt.com/", // 브리핑 대화를 열 주소
  },
};
