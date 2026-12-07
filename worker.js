// =====================================================================
// worker.js — 나만의 데이터 중계 서버 (Cloudflare Workers, 무료)  ※ 선택 사항
//
// 왜 필요한가요?
//   증시(야후)·뉴스 사이트는 다른 사이트에서 브라우저로 직접 가져가는 것(CORS)을 막아 둡니다.
//   그래서 GitHub Pages에서는 무료 공용 중계(allorigins)를 쓰는데, 가끔 실패합니다.
//   이 파일을 Cloudflare에 올리면 나만 쓰는 안정적인 중계가 생깁니다. (하루 10만 회 무료)
//
// 설치 방법 (README.md의 "내 중계 만들기"에 그림 없이 순서대로 정리되어 있습니다)
//   1) https://dash.cloudflare.com 가입 → Workers & Pages → Create → "Hello World" 워커 생성
//   2) Edit code 에서 기존 코드를 모두 지우고 이 파일 내용을 붙여 넣은 뒤 Deploy
//   3) 생성된 주소(https://이름.아이디.workers.dev)를 config.js 의 proxyUrl 에 넣기
//
// 사용법: https://이름.아이디.workers.dev/?url=https://www.yna.co.kr/rss/news.xml
// =====================================================================

// 중계를 허용할 사이트 (그 외는 거절 → 남이 엉뚱한 용도로 쓰지 못하게)
const ALLOWED_HOSTS = [
  "query1.finance.yahoo.com",
  "query2.finance.yahoo.com",
  "www.yna.co.kr",
  "news.google.com",
  "newsroom.posco.com",
  "www.bing.com",
];

// 이 중계를 쓸 수 있는 내 대시보드 주소 (다른 사이트의 브라우저 요청은 거절)
const ALLOWED_ORIGINS = [
  "https://bonap1982.github.io",
  "http://localhost:8000",
  "http://127.0.0.1:8000",
  "null", // index.html 더블클릭(file://)으로 열었을 때
];

export default {
  async fetch(request) {
    const origin = request.headers.get("Origin") || "";
    const allowOrigin = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
    const cors = {
      "Access-Control-Allow-Origin": allowOrigin,
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Vary": "Origin",
    };
    if (request.method === "OPTIONS") return new Response(null, { headers: cors });
    if (origin && !ALLOWED_ORIGINS.includes(origin)) {
      return new Response("origin not allowed", { status: 403, headers: cors });
    }

    // ?url= 로 받은 주소 검사
    const target = new URL(request.url).searchParams.get("url") || "";
    let t;
    try { t = new URL(target); } catch { return new Response("bad url", { status: 400, headers: cors }); }
    if (t.protocol !== "https:" || !ALLOWED_HOSTS.includes(t.hostname)) {
      return new Response("host not allowed", { status: 400, headers: cors });
    }

    // 원본 사이트에서 받아 그대로 전달 (1분간 캐시해 호출 수 절약)
    const res = await fetch(t.toString(), {
      headers: { "User-Agent": "Mozilla/5.0" },
      cf: { cacheTtl: 60, cacheEverything: true },
    });
    const headers = new Headers(cors);
    headers.set("Content-Type", res.headers.get("Content-Type") || "text/plain; charset=utf-8");
    headers.set("Cache-Control", "no-store");
    return new Response(res.body, { status: res.status, headers });
  },
};
