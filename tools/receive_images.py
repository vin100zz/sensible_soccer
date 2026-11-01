"""Petit récepteur local : enregistre les images envoyées en POST par l'onglet ChatGPT.

Usage : python tools/receive_images.py <dossier> [port]
POST http://127.0.0.1:<port>/<nom_fichier.png>  (corps = octets de l'image)
"""
import re
import sys
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

OUT = Path(sys.argv[1])
PORT = int(sys.argv[2]) if len(sys.argv) > 2 else 8765
OUT.mkdir(parents=True, exist_ok=True)


class Handler(BaseHTTPRequestHandler):
    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "https://chatgpt.com")
        self.send_header("Access-Control-Allow-Methods", "POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Private-Network", "true")

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.end_headers()

    def do_POST(self):
        name = Path(self.path.strip("/")).name
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}\.(png|webp)", name):
            self.send_response(400)
            self._cors()
            self.end_headers()
            return
        size = int(self.headers.get("Content-Length", 0))
        if size > 20_000_000:
            self.send_response(413)
            self._cors()
            self.end_headers()
            return
        (OUT / name).write_bytes(self.rfile.read(size))
        self.send_response(200)
        self._cors()
        self.end_headers()
        self.wfile.write(b"ok")
        print("reçu", name, size, flush=True)


HTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
