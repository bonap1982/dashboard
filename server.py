# =====================================================================
# server.py — 대시보드용 로컬 서버 (파이썬 기본 기능만 사용, 설치 필요 없음)
#
# 하는 일 2가지:
#  1) 이 폴더의 index.html 등을 http://localhost:8000 으로 보여줌
#  2) 브라우저가 직접 못 가져오는 증시·뉴스 데이터를 대신 받아서 전달
#     (해당 사이트들이 다른 사이트에서의 직접 호출(CORS)을 막아 두었기 때문)
#     → /api/proxy?url=주소  (아래 ALLOWED_HOSTS 에 있는 사이트만 허용)
#
# 실행:  python server.py   → 브라우저에서 http://localhost:8000 열기
# 종료:  터미널에서 Ctrl + C
# =====================================================================

import http.server
import os
import socketserver
import urllib.parse
import urllib.request
import webbrowser

PORT = 8000

# 중계를 허용할 사이트 (그 외 주소는 거절 → 엉뚱한 용도로 쓰이는 것 방지)
ALLOWED_HOSTS = {
    "query1.finance.yahoo.com",
    "query2.finance.yahoo.com",
    "www.yna.co.kr",
    "news.google.com",
    "newsroom.posco.com",
    "www.bing.com",
}

# 서버가 이 파일이 있는 폴더를 기준으로 파일을 찾도록 이동
os.chdir(os.path.dirname(os.path.abspath(__file__)))


class Handler(http.server.SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path.startswith("/api/proxy"):
            query = urllib.parse.urlparse(self.path).query
            target = urllib.parse.parse_qs(query).get("url", [""])[0]
            self.proxy(target)
        else:
            # 그 외에는 일반 파일(index.html, style.css 등)을 보여줌
            super().do_GET()

    def proxy(self, target):
        # 주소 검사: https 이고 허용된 사이트인지
        parsed = urllib.parse.urlparse(target)
        if parsed.scheme != "https" or parsed.hostname not in ALLOWED_HOSTS:
            self.reply(400, b"not allowed", "text/plain; charset=utf-8")
            return
        try:
            req = urllib.request.Request(target, headers={"User-Agent": "Mozilla/5.0"})
            with urllib.request.urlopen(req, timeout=12) as res:
                body = res.read()
                ctype = res.headers.get("Content-Type", "text/plain; charset=utf-8")
            self.reply(200, body, ctype)
        except Exception as e:  # 인터넷 끊김, 상대 사이트 오류 등
            self.reply(502, str(e).encode("utf-8"), "text/plain; charset=utf-8")

    def reply(self, status, body, ctype):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, fmt, *args):
        # 터미널에 요청 기록이 너무 많이 찍히지 않도록 조용히 처리
        pass


if __name__ == "__main__":
    # 127.0.0.1 = 내 컴퓨터에서만 접속 가능 (외부 공개 안 됨)
    with socketserver.ThreadingTCPServer(("127.0.0.1", PORT), Handler) as httpd:
        print(f"대시보드 실행 중: http://localhost:{PORT}  (종료: Ctrl + C)")
        webbrowser.open(f"http://localhost:{PORT}")
        httpd.serve_forever()
