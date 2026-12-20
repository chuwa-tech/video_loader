"""Mini servidor con yt-dlp para la página de vídeos aleatorios.

Qué hace:
    /ping      -> comprueba clave, versión de yt-dlp y si ffmpeg está instalado
    /download  -> descarga un vídeo y te lo entrega como archivo (como antes)
    /resolve   -> NUEVO: yt-dlp averigua cómo reproducir un enlace y devuelve una dirección /stream
    /stream    -> NUEVO: entrega el vídeo al <video> de la página
                    · modo "proxy": reenvía el archivo tal cual (con saltos en la barra) y con las
                      cabeceras que pide el sitio de origen (Referer, User-Agent, cookies...)
                    · modo "mux":   usa ffmpeg (sin recodificar) para HLS (.m3u8) o cuando el sitio
                      da el vídeo y el audio por separado

Uso:
    pip install flask yt-dlp requests
    ffmpeg instalado y en el PATH (solo hace falta para el modo "mux")
    KEY=mi-clave-secreta python server.py        (en Windows: set KEY=mi-clave-secreta y luego python server.py)
    Opcional: MAX_ALTURA=720 (tope de resolución al reproducir; por defecto 1080, 0 = sin tope), PORT=8787

Pruebas en el navegador:
    http://localhost:8787/ping?key=mi-clave-secreta
    http://localhost:8787/resolve?url=https://ejemplo.com/video&key=mi-clave-secreta
    http://localhost:8787/download?url=https://ejemplo.com/video&key=mi-clave-secreta
"""
import collections
import glob
import os
import re
import secrets
import shutil
import subprocess
import tempfile
import threading
import time
from functools import lru_cache
from urllib.parse import urlsplit

import requests
import yt_dlp
from flask import Flask, Response, jsonify, request, send_file, stream_with_context
from yt_dlp.version import __version__ as YTDLP_VERSION

KEY = os.environ.get("KEY", "cambia-esta-clave")  # contraseña sencilla para que nadie más lo use
PORT = int(os.environ.get("PORT", "8787"))
ALTURA_MAX = int(os.environ.get("MAX_ALTURA", "1080"))  # tope de resolución al reproducir (0 = sin tope)
app = Flask(__name__)

# Para reproducir se prefiere un único archivo directo (sin ffmpeg); si no existe, HLS, y como último
# recurso vídeo+audio por separado (que ffmpeg une al vuelo).
_H = f"[height<=?{ALTURA_MAX}]" if ALTURA_MAX else ""  # "<=?" admite también formatos sin altura conocida
FORMATO_REPRODUCCION = (
    f"best{_H}[protocol=https][ext=mp4]/best{_H}[protocol=http][ext=mp4]/"
    f"best{_H}[protocol=https]/best{_H}[protocol=http]/"
    f"best{_H}/bv*{_H}+ba/best"
)

CACHE = {}  # id -> {"mode", "inputs", "ts"}: lo que /resolve averiguó, para que /stream lo use
CACHE_LOCK = threading.Lock()
CACHE_TTL = 3 * 3600  # las URLs firmadas de los sitios caducan; pasado este tiempo hay que volver a pedirlas


@app.after_request
def cors(resp):
    # Permite que tu página web hable con este servidor
    resp.headers["Access-Control-Allow-Origin"] = "*"
    # Chrome lo pide cuando una página pública habla con un servidor de tu red local
    resp.headers["Access-Control-Allow-Private-Network"] = "true"
    return resp


def check():
    """Devuelve una respuesta de error si la clave o la URL no son válidas."""
    if request.args.get("key") != KEY:
        return jsonify(error="clave incorrecta"), 403
    url = request.args.get("url", "")
    if request.endpoint != "ping" and not url.startswith(("http://", "https://")):
        return jsonify(error="URL no válida"), 400
    return None


def limpio(e):
    """Mensaje de error de yt-dlp sin códigos de color, recortado."""
    return re.sub(r"\x1b\[[0-9;]*m", "", str(e)).strip()[:300]


@app.get("/ping")
def ping():
    if request.args.get("key") != KEY:
        return jsonify(error="clave incorrecta"), 403
    return jsonify(ok=True, yt_dlp=YTDLP_VERSION, ffmpeg=bool(shutil.which("ffmpeg")),
                   hls_extension_picky=ffmpeg_admite_extension_picky())


# ---------------------------------------------------------------------------
# Descarga (sin cambios)
# ---------------------------------------------------------------------------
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
        return jsonify(error=limpio(e)), 502

    files = glob.glob(os.path.join(tmp, "*"))
    if not files:
        shutil.rmtree(tmp, ignore_errors=True)
        return jsonify(error="no se generó ningún archivo"), 502

    resp = send_file(files[0], as_attachment=True)
    resp.call_on_close(lambda: shutil.rmtree(tmp, ignore_errors=True))  # borra el temporal al terminar
    return resp


# ---------------------------------------------------------------------------
# Reproducción: /resolve + /stream
# ---------------------------------------------------------------------------
def cache_put(entry):
    ahora = time.time()
    with CACHE_LOCK:
        for k in [k for k, v in CACHE.items() if ahora - v["ts"] > CACHE_TTL]:
            del CACHE[k]
        sid = secrets.token_urlsafe(9)
        CACHE[sid] = {**entry, "ts": ahora}
    return sid


@lru_cache(maxsize=1)
def ffmpeg_admite_extension_picky():
    """Las versiones recientes de ffmpeg rechazan por seguridad los segmentos HLS con extensiones 'raras'
    (.tar, .html...), como hace Rumble. Se desactiva con -extension_picky 0, pero solo si esta ffmpeg
    conoce la opción (en versiones anteriores pasarla provoca un error)."""
    ff = shutil.which("ffmpeg")
    if not ff:
        return False
    try:
        r = subprocess.run([ff, "-hide_banner", "-h", "demuxer=hls"], capture_output=True, text=True, timeout=10)
        return "extension_picky" in (r.stdout + r.stderr)
    except Exception:
        return False


def elegir_fuente(info):
    """Decide cómo servir el vídeo: 'proxy' (reenviar tal cual) o 'mux' (pasar por ffmpeg)."""
    cabeceras = info.get("http_headers") or {}

    formatos = info.get("requested_formats")
    if formatos:  # vídeo y audio por separado: ffmpeg los une sin recodificar (el vídeo va primero)
        formatos = sorted(formatos, key=lambda f: (f.get("vcodec") or "none") == "none")
        return "mux", [
            {"url": f["url"], "headers": f.get("http_headers") or cabeceras,
             "hls": str(f.get("protocol") or "").startswith("m3u8")}
            for f in formatos
        ]

    url = info.get("url")
    if not url:
        raise ValueError("yt-dlp no devolvió una URL directa para este vídeo")
    proto = info.get("protocol") or ""
    if proto.startswith("m3u8") or urlsplit(url).path.endswith(".m3u8"):
        return "mux", [{"url": url, "headers": cabeceras, "hls": True}]
    if proto in ("http", "https"):
        return "proxy", [{"url": url, "headers": cabeceras, "hls": False}]
    raise ValueError("protocolo no soportado: " + (proto or "desconocido"))


@app.get("/resolve")
def resolve():
    bad = check()
    if bad:
        return bad
    opts = {
        "quiet": True,
        "no_warnings": True,
        "noplaylist": True,
        "playlist_items": "1",  # si el enlace es una lista, solo el primero
        "format": FORMATO_REPRODUCCION,
    }
    try:
        with yt_dlp.YoutubeDL(opts) as ydl:
            info = ydl.extract_info(request.args["url"], download=False)
        if info.get("_type") == "playlist":
            info = next(iter(info.get("entries") or []), None) or {}
        modo, entradas = elegir_fuente(info)
    except Exception as e:  # sitio no soportado, vídeo privado, sin URL directa...
        return jsonify(error=limpio(e)), 502

    if modo == "mux" and not shutil.which("ffmpeg"):
        return jsonify(error="este vídeo necesita ffmpeg en el servidor y no está instalado"), 501

    sid = cache_put({"mode": modo, "inputs": entradas})
    w, h = info.get("width"), info.get("height")
    print(f"[resolve] {request.args['url'][:90]} -> formato {info.get('format_id')} {h or '?'}p modo {modo}", flush=True)
    return jsonify(
        ok=True,
        mode=modo,
        stream="/stream?id=" + sid,  # la página le añade &key=...
        title=info.get("title") or "",
        duration=info.get("duration"),
        height=h,
        vertical=bool(w and h and h > w),
    )


@app.get("/stream")
def stream():
    if request.args.get("key") != KEY:
        return jsonify(error="clave incorrecta"), 403
    with CACHE_LOCK:
        entry = CACHE.get(request.args.get("id", ""))
    if not entry:
        return jsonify(error="enlace caducado, vuelve a pedirlo"), 404
    if entry["mode"] == "proxy":
        return stream_proxy(entry["inputs"][0])
    return stream_mux(entry["inputs"])


def stream_proxy(src):
    """Reenvía el archivo con las cabeceras que exige el origen, respetando 'Range' (saltos en la barra)."""
    cabeceras = {k: v for k, v in src["headers"].items() if k.lower() != "accept-encoding"}
    cabeceras["Accept-Encoding"] = "identity"
    if request.headers.get("Range"):
        cabeceras["Range"] = request.headers["Range"]
    try:
        r = requests.get(src["url"], headers=cabeceras, stream=True, timeout=(10, 30))
    except requests.RequestException as e:
        return jsonify(error="el origen no responde: " + str(e)[:200]), 502

    pasar = ("content-type", "content-length", "content-range", "accept-ranges")
    salida = {k: v for k, v in r.headers.items() if k.lower() in pasar}

    def trozos():
        try:
            yield from r.iter_content(64 * 1024)
        finally:
            r.close()  # también se ejecuta si el navegador corta la conexión

    return Response(stream_with_context(trozos()), status=r.status_code, headers=salida)


def stream_mux(entradas):
    """ffmpeg lee el origen (HLS, o vídeo+audio separados) y lo entrega como MP4 fragmentado, sin recodificar."""
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        return jsonify(error="falta ffmpeg en el servidor"), 501
    try:
        inicio = max(0.0, float(request.args.get("t", "0")))
    except ValueError:
        inicio = 0.0

    cmd = [ffmpeg, "-hide_banner", "-loglevel", "error", "-nostdin"]
    for e in entradas:
        if inicio:
            cmd += ["-ss", str(inicio)]
        if e.get("hls") and ffmpeg_admite_extension_picky():
            cmd += ["-extension_picky", "0"]  # acepta segmentos con extensión no estándar (.tar, .html...)
        # ffmpeg no sabe descomprimir gzip: si se le pide, el servidor puede devolver una lista ilegible
        cab = "".join(f"{k}: {v}\r\n" for k, v in e["headers"].items() if k.lower() != "accept-encoding")
        if cab:
            cmd += ["-headers", cab]
        cmd += ["-i", e["url"]]
    if len(entradas) == 2:
        cmd += ["-map", "0:v:0", "-map", "1:a:0"]
    else:
        cmd += ["-bsf:a", "aac_adtstoasc"]  # el audio AAC de los .ts de HLS necesita esto para ir dentro de un MP4
    cmd += ["-c", "copy", "-movflags", "frag_keyframe+empty_moov+default_base_moof", "-f", "mp4", "pipe:1"]

    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    ultimas = collections.deque(maxlen=12)  # últimas líneas de error de ffmpeg

    def leer_errores():
        for linea in proc.stderr:
            texto = linea.decode("utf-8", "replace").rstrip()
            if texto:
                ultimas.append(texto)
                print("[ffmpeg]", texto, flush=True)

    hilo = threading.Thread(target=leer_errores, daemon=True)
    hilo.start()

    # Se espera al primer trozo: si ffmpeg falla antes de emitir nada, se devuelve el motivo (HTTP 502)
    primero = proc.stdout.read1(64 * 1024)
    if not primero:
        proc.wait()
        hilo.join(timeout=2)
        motivo = " | ".join(ultimas)[-400:] or "ffmpeg no produjo datos"
        print("[stream] ffmpeg falló:", motivo, flush=True)
        return jsonify(error="ffmpeg falló: " + motivo), 502

    def trozos():
        try:
            yield primero
            while True:
                datos = proc.stdout.read1(64 * 1024)
                if not datos:
                    break
                yield datos
        finally:
            proc.kill()  # si el navegador cierra la conexión, ffmpeg se detiene
            proc.wait()

    return Response(stream_with_context(trozos()), mimetype="video/mp4", headers={"Cache-Control": "no-store"})


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=PORT, threaded=True)
