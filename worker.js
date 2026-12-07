// =====================================================================
// worker.js — 나만의 Cloudflare 서버 (무료)  ※ 대시보드와 함께 사용
//
// 하는 일 두 가지
//   ① 데이터 중계:  /?url=주소   → 증시(야후)·뉴스 RSS를 대신 받아 전달 (공용 중계보다 빠르고 안정적)
//   ② 기기 간 동기화: /sync      → 할 일·개인 기념일을 저장/불러오기 (PC·휴대폰 같은 내용)
//
// Cloudflare에서 설정할 것 (README.md "7. 나만의 서버 만들기"에 순서대로 정리)
//   · KV 저장소 연결: 변수 이름 DASH_KV
//   · 비밀 값(Secret): 이름 SYNC_KEY, 값 = 내가 정한 동기화 비밀번호 (코드에 쓰지 않음)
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

// 이 서버를 쓸 수 있는 내 대시보드 주소 (다른 사이트의 브라우저 요청은 거절)
const ALLOWED_ORIGINS = [
  "https://bonap1982.github.io",
  "http://localhost:8000",
  "http://127.0.0.1:8000",
  "null", // index.html 더블클릭(file://)으로 열었을 때
];

const MAX_SYNC_BYTES = 512 * 1024; // 동기화 자료 최대 크기 (할 일 수천 개도 충분)

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const cors = {
      "Access-Control-Allow-Origin": ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
      "Access-Control-Allow-Methods": "GET, PUT, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, X-Sync-Key",
      "Access-Control-Max-Age": "86400",
      "Vary": "Origin",
    };
    const reply = (body, status = 200, type = "application/json; charset=utf-8") =>
      new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { ...cors, "Content-Type": type, "Cache-Control": "no-store" } });

    if (request.method === "OPTIONS") return new Response(null, { headers: cors });
    if (origin && !ALLOWED_ORIGINS.includes(origin)) return reply({ error: "origin not allowed" }, 403);

    const url = new URL(request.url);
    if (url.pathname === "/sync") return handleSync(request, env, reply);
    return handleRelay(url, cors);
  },
};

// ── ① 데이터 중계 ─────────────────────────────────────────────
async function handleRelay(url, cors) {
  let t;
  try { t = new URL(url.searchParams.get("url") || ""); } catch { return new Response("bad url", { status: 400, headers: cors }); }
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
}

// ── ② 기기 간 동기화 ─────────────────────────────────────────
//   GET /sync            → { rev, updatedAt, data }
//   PUT /sync {baseRev, data} → 저장 (baseRev가 최신이 아니면 409: 다시 받아 합친 뒤 저장)
async function handleSync(request, env, reply) {
  if (!env.DASH_KV || !env.SYNC_KEY) return reply({ error: "서버 설정 필요: DASH_KV 연결과 SYNC_KEY 비밀 값을 확인하세요" }, 500);
  if (!sameText(request.headers.get("X-Sync-Key") || "", env.SYNC_KEY)) {
    await new Promise((r) => setTimeout(r, 500)); // 비밀번호 무작위 대입을 느리게
    return reply({ error: "동기화 비밀번호가 맞지 않습니다" }, 401);
  }
  const cur = (await env.DASH_KV.get("doc", "json")) || { rev: 0, updatedAt: 0, data: null };
  if (request.method === "GET") return reply(cur);
  if (request.method !== "PUT") return reply({ error: "method not allowed" }, 405);

  const text = await request.text();
  if (text.length > MAX_SYNC_BYTES) return reply({ error: "자료가 너무 큽니다" }, 413);
  let body;
  try { body = JSON.parse(text); } catch { return reply({ error: "형식 오류" }, 400); }
  if (!body || typeof body.data !== "object" || body.data === null) return reply({ error: "형식 오류" }, 400);
  if (body.baseRev !== cur.rev) return reply({ error: "conflict", rev: cur.rev }, 409);

  const next = { rev: cur.rev + 1, updatedAt: Date.now(), data: body.data };
  await env.DASH_KV.put("doc", JSON.stringify(next));
  return reply({ rev: next.rev, updatedAt: next.updatedAt });
}

// 글자 비교 (길이·내용을 끝까지 비교해 비밀번호 추측을 어렵게)
function sameText(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
