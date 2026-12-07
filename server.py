# =====================================================================
# server.py — 대시보드용 로컬 서버 (파이썬 기본 기능만 사용, 설치 필요 없음)
#
# 하는 일 2가지:
#  1) 이 폴더의 index.html 등을 http://localhost:8000 으로 보여줌
#  2) 브라우저가 직접 못 가져오는 Yahoo 증시 데이터를 대신 받아서 전달
#     (Yahoo는 다른 사이트에서의 직접 호출(CORS)을 막아 두었기 때문)
#
# 실행:  python server.py   → 브라우저에서 http://localhost:8000 열기
# 종료:  터미널에서 Ctrl + C
# =====================================================================

import http.server
import json
import os
import socketserver
import urllib.parse
import urllib.request
import webbrowser

PORT = 8000

# 서버가 이 파일이 있는 폴더를 기준으로 파일을 찾도록 이동
os.chdir(os.path.dirname(os.path.abspath(__file__)))


class Handler(http.server.SimpleHTTPRequestHandler):
    def do_GET(self):
        # /api/chart?symbol=^KS11 형태의 요청이면 Yahoo 데이터를 대신 받아옴
        if self.path.startswith("/api/chart"):
            query = urllib.parse.urlparse(self.path).query
            symbol = urllib.parse.parse_qs(query).get("symbol", [""])[0]
            self.send_chart(symbol)
        else:
            # 그 외에는 일반 파일(index.html, style.css 등)을 보여줌
            super().do_GET()

    def send_chart(self, symbol):
        # 종목 코드가 비었거나 이상하면 오류로 응답
        if not symbol or len(symbol) > 20:
            self.send_json(400, {"error": "symbol이 올바르지 않습니다"})
            return
        url = (
            "https://query1.finance.yahoo.com/v8/finance/chart/"
            + urllib.parse.quote(symbol)
            + "?range=5d&interval=1d"
        )
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
            with urllib.request.urlopen(req, timeout=10) as res:
                data = json.loads(res.read().decode("utf-8"))
            self.send_json(200, data)
        except Exception as e:  # 인터넷 끊김, Yahoo 오류 등
            self.send_json(502, {"error": str(e)})

    def send_json(self, status, obj):
        # 결과를 JSON 형태로 브라우저에 돌려줌
        body = json.dumps(obj).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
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
