# server.py —— 本地静态服务器（禁用浏览器缓存，避免旧版 JS 导致白屏）
import http.server
import os

PORT = 8765


class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0')
        self.send_header('Pragma', 'no-cache')
        self.send_header('Expires', '0')
        super().end_headers()


if __name__ == '__main__':
    os.chdir(os.path.dirname(os.path.abspath(__file__)))
    # 多线程：浏览器会并发加载多个 JS 模块，单线程服务器会导致连接被拒
    server = http.server.ThreadingHTTPServer(("0.0.0.0", PORT), NoCacheHandler)
    server.daemon_threads = True
    print(f"题库刷题已启动: http://127.0.0.1:{PORT}/index.html")
    server.serve_forever()
