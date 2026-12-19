"""Mini servidor de descargas con yt-dlp, para usar desde la página de vídeos aleatorios.

Uso:
    pip install flask yt-dlp
    KEY=mi-clave-secreta python server.py        (en Windows: set KEY=mi-clave-secreta y luego python server.py)

Pruebas en el navegador:
    http://localhost:8787/ping?key=mi-clave-secreta
    http://localhost:8787/download?url=https://ejemplo.com/video&key=mi-clave-secreta
"""
import glob
import os
import shutil
import tempfile

import yt_dlp
from flask import Flask, jsonify, request, send_file
from yt_dlp.version import __version__ as YTDLP_VERSION

KEY = os.environ.get("KEY", "cambia-esta-clave")  # contraseña sencilla para que nadie más lo use
app = Flask(__name__)


@app.after_request
def cors(resp):
    # Permite que tu página web hable con este servidor
    resp.headers["Access-Control-Allow-Origin"] = "*"
    return resp


def check():
    """Devuelve una respuesta de error si la clave o la URL no son válidas."""
    if request.args.get("key") != KEY:
        return jsonify(error="clave incorrecta"), 403
    url = request.args.get("url", "")
    if request.endpoint != "ping" and not url.startswith(("http://", "https://")):
        return jsonify(error="URL no válida"), 400
    return None


@app.get("/ping")
def ping():
    if request.args.get("key") != KEY:
        return jsonify(error="clave incorrecta"), 403
    return jsonify(ok=True, yt_dlp=YTDLP_VERSION)


@app.get("/download")
def download():
    bad = check()
    if bad:
        return bad
    url = request.args["url"]

    tmp = tempfile.mkdtemp()
    opts = {
        "quiet": True,
        "noplaylist": True,
        "format": "best[ext=mp4]/best",  # un solo archivo, no necesita ffmpeg
        "outtmpl": os.path.join(tmp, "%(title).80s.%(ext)s"),
        "restrictfilenames": True,
    }
    try:
        with yt_dlp.YoutubeDL(opts) as ydl:
            ydl.extract_info(url, download=True)
    except Exception as e:  # sitio no soportado, vídeo privado, etc.
        shutil.rmtree(tmp, ignore_errors=True)
        return jsonify(error=str(e)[:300]), 502

    files = glob.glob(os.path.join(tmp, "*"))
    if not files:
        shutil.rmtree(tmp, ignore_errors=True)
        return jsonify(error="no se generó ningún archivo"), 502

    resp = send_file(files[0], as_attachment=True)
    resp.call_on_close(lambda: shutil.rmtree(tmp, ignore_errors=True))  # borra el temporal al terminar
    return resp


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=8787)
