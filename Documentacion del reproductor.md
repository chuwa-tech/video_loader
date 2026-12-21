# Documentación técnica: reproductor de vídeos aleatorios + servidor yt-dlp

Documento de referencia para entender, depurar y modificar el código. Describe el proyecto, que ahora está **modularizado** (fase 1: solo la página; `server.py` sigue siendo un único archivo):

| Archivo / carpeta | Qué es |
|---|---|
| `index.html` | Cascarón de la página: solo el marcado (HTML). Carga `css/styles.css` y `js/main.js`. |
| `css/styles.css` | Estilos (antes dentro de `<style>`). |
| `js/**` | Lógica de la página dividida en módulos ES (ver [§4](#4-reproductor-indexhtml)). Sin dependencias, salvo SDKs externos que se cargan bajo demanda. |
| `server.py` | Servidor Flask (Python) con yt-dlp y ffmpeg. Lo usa la página para descargar y como «plan B» de reproducción. Sin cambios en esta fase. |

> **Importante:** los módulos ES **no funcionan abriendo `index.html` con doble clic (`file://`)**. Hay que servir la carpeta por http, p. ej. `python -m http.server 8000` dentro de la carpeta del proyecto y abrir `http://localhost:8000/`.
>
> Los nombres de función citados en este documento se buscan por nombre; la tabla de §4.1 indica en qué módulo vive cada una. Algunas descripciones de §4.2–§4.14 (y de los flujos de §5) hablan de «la IIFE» o del «archivo»: el comportamiento es el mismo, solo cambia el módulo.

---

## Índice

1. [Visión general y arquitectura](#1-visión-general-y-arquitectura)
2. [Puesta en marcha](#2-puesta-en-marcha)
3. [Servidor (`server.py`)](#3-servidor-serverpy)
4. [Reproductor (`index.html` + `js/`)](#4-reproductor-indexhtml)
5. [Flujos completos paso a paso](#5-flujos-completos-paso-a-paso)
6. [Almacenamiento local y ajustes](#6-almacenamiento-local-y-ajustes)
7. [Cómo ampliar el proyecto (recetas)](#7-cómo-ampliar-el-proyecto-recetas)
8. [Depuración y resolución de problemas](#8-depuración-y-resolución-de-problemas)
9. [Seguridad](#9-seguridad)
10. [Limitaciones conocidas y estado de las pruebas](#10-limitaciones-conocidas-y-estado-de-las-pruebas)
11. [Hoja de ruta sugerida (modularización, mpv)](#11-hoja-de-ruta-sugerida)
12. [Glosario](#12-glosario)

---

## 1. Visión general y arquitectura

### 1.1 Qué hace la aplicación

La página reúne una lista de **fuentes** (enlaces directos, YouTube, Dailymotion, Twitch, Odysee, Doodstream, listas `.txt/.json`, archivos locales…) y reproduce **vídeos al azar** sin repetir hasta agotar la lista. Cada tipo de fuente se reproduce con el mecanismo que mejor le encaja (`<video>`, iframe de YouTube, SDK de Dailymotion, iframe embebido…).

El servidor es **opcional** y cumple dos funciones:

1. **Descargar** el vídeo que se está viendo (botón ⬇).
2. **Plan B de reproducción**: cuando un vídeo no se puede reproducir con el método normal (bloqueo por Referer/cabeceras, no embebible, HLS que el navegador no abre…), yt-dlp averigua el stream real y el servidor lo entrega al `<video>` de la página (botón 🛠, prefijo `srv:` o fallback automático).

### 1.2 Por qué no hay «mpv incrustado»

mpv es un programa nativo; un navegador no puede alojar su ventana dentro de una página. Lo que se implementó es el equivalente práctico: **yt-dlp** resuelve el stream y **ffmpeg** (si hace falta) lo adapta para que el `<video>` del navegador lo reproduzca. Para tener mpv de verdad habría que pasar a una aplicación de escritorio (ver [§11](#11-hoja-de-ruta-sugerida)).

### 1.3 Diagrama de componentes

```
┌───────────────────────────── Navegador ─────────────────────────────┐
│  index.html                                                         │
│   ├─ <video id="v">      ← enlaces directos, HLS (hls.js), plan B   │
│   ├─ <div id="yt">       ← YouTube IFrame API                       │
│   ├─ <div id="dm">       ← SDK de Dailymotion                       │
│   └─ <iframe id="emb">   ← Doodstream, Pornhub, Twitch, Odysee*     │
└──────────┬───────────────────────────────┬──────────────────────────┘
           │ /ping /download               │ /resolve  →  /stream
           ▼                               ▼
┌─────────────────────────── server.py (Flask) ───────────────────────┐
│  check() / KEY      CACHE (id → fuente resuelta, TTL 3 h)           │
│  yt-dlp  ──────────► averigua URL directa + cabeceras               │
│  stream_proxy ─────► requests  ──► sitio de origen (archivo directo)│
│  stream_mux ───────► ffmpeg    ──► sitio de origen (HLS / V+A)      │
└─────────────────────────────────────────────────────────────────────┘
```

\* Odysee usa el iframe solo si su API falla.

### 1.4 Decisiones de diseño relevantes

- **Sin dependencias en el cliente**: todo en un archivo, scripts externos (YouTube API, SDK de Dailymotion, hls.js) se cargan solo cuando hacen falta.
- **El servidor solo se usa bajo demanda**: la reproducción normal no pasa por él (privacidad y ancho de banda).
- **El navegador nunca recibe la URL real del vídeo en el plan B**, solo una dirección `/stream?id=…` del propio servidor. Las cabeceras/cookies que exige el origen se quedan en el servidor.
- **`<video>` como «pantalla universal»**: el plan B reutiliza el mismo `<video>` y sus eventos (`ended`, `error`, `playing`, `loadedmetadata`), así que el paso automático al siguiente, el formato vertical y el registro funcionan igual que con un enlace directo.

---

## 2. Puesta en marcha

### 2.1 Requisitos

| Componente | Necesario para | Instalación |
|---|---|---|
| Python 3.9+ | Servidor | — |
| `flask`, `yt-dlp`, `requests` | Servidor | `pip install flask yt-dlp requests` |
| ffmpeg (en el `PATH`) | Modo `mux` (HLS y vídeo+audio separados) | Linux: `sudo apt install ffmpeg` · Windows: p. ej. `winget install Gyan.FFmpeg` o descargar y añadir al `PATH` |
| Navegador moderno | Página | — |

El modo `proxy` (archivos directos) **no** necesita ffmpeg.

### 2.2 Arrancar el servidor

Linux / macOS:
```bash
KEY=mi-clave-secreta python3 server.py
```
Windows (cmd):
```bat
set KEY=mi-clave-secreta
python server.py
```
Windows (PowerShell):
```powershell
$env:KEY="mi-clave-secreta"; python server.py
```

Variables de entorno:

| Variable | Por defecto | Efecto |
|---|---|---|
| `KEY` | `cambia-esta-clave` | Clave que deben enviar todas las peticiones (`?key=`). **Cámbiala.** |
| `PORT` | `8787` | Puerto de escucha. |
| `MAX_ALTURA` | `1080` | Tope de resolución al reproducir por el plan B (`0` = sin tope). Evita que se elija, p. ej., un HLS 4K. |

El servidor escucha en `0.0.0.0` (accesible desde la red local). Para limitarlo a tu equipo, cambia `host` en la última línea de `server.py` a `"127.0.0.1"`.

### 2.3 Comprobaciones rápidas

```text
http://localhost:8787/ping?key=mi-clave-secreta
→ {"ok": true, "yt_dlp": "2026.12.12", "ffmpeg": true}

http://localhost:8787/resolve?url=https://sitio.com/video&key=mi-clave-secreta
→ {"ok": true, "mode": "proxy", "stream": "/stream?id=…", "title": "…", "duration": 123, "vertical": false}
```

### 2.4 Configurar la página

1. Sirve la carpeta del proyecto por http (`python -m http.server 8000`) y abre `http://localhost:8000/`. Es obligatorio para los módulos ES y, además, Twitch y YouTube lo exigen (ver [§10](#10-limitaciones-conocidas-y-estado-de-las-pruebas)).
2. Despliega **«Descargas (tu servidor yt-dlp)»**, escribe la dirección (p. ej. `http://localhost:8787`) y la clave, pulsa **Guardar** y **Probar conexión**.
3. La prueba debe responder `Servidor conectado ✓ (yt-dlp X, ffmpeg ✓)`.

> Regla del navegador: si la página va por **https**, el servidor también debe ir por https (contenido mixto). `http://localhost` suele estar exento, pero no es una garantía en todos los navegadores.

---

## 3. Servidor (`server.py`)

### 3.1 Estructura del archivo

| Zona | Contenido |
|---|---|
| Docstring (líneas 1-21) | Resumen de endpoints y uso. |
| Importaciones y configuración (23-52) | `KEY`, `PORT`, `FORMATO_REPRODUCCION`, `CACHE`, `CACHE_LOCK`, `CACHE_TTL`. |
| Utilidades (55-86) | `cors()`, `check()`, `limpio()`, `/ping`. |
| Descarga (89-120) | `/download` (sin cambios funcionales respecto a la versión original). |
| Reproducción (124-264) | `cache_put`, `elegir_fuente`, `/resolve`, `/stream`, `stream_proxy`, `stream_mux`. |
| Arranque (266) | `app.run(host="0.0.0.0", port=PORT, threaded=True)`. |

### 3.2 Configuración y constantes

```python
KEY  = os.environ.get("KEY", "cambia-esta-clave")
PORT = int(os.environ.get("PORT", "8787"))

ALTURA_MAX = int(os.environ.get("MAX_ALTURA", "1080"))
_H = f"[height<=?{ALTURA_MAX}]" if ALTURA_MAX else ""
FORMATO_REPRODUCCION = (
    f"best{_H}[protocol=https][ext=mp4]/best{_H}[protocol=http][ext=mp4]/"
    f"best{_H}[protocol=https]/best{_H}[protocol=http]/"
    f"best{_H}/bv*{_H}+ba/best"
)
CACHE_TTL = 3 * 3600   # segundos
```

`[height<=?1080]` limita la altura (el `?` admite también formatos cuya altura se desconoce). Sin este tope, un sitio que ofrezca HLS en 4K (como Rumble) haría que se eligiera el 4K.

**`FORMATO_REPRODUCCION`** es un selector de formatos de yt-dlp, evaluado de izquierda a derecha (el primero que exista gana):

| Tramo | Significado | Resultado |
|---|---|---|
| `best[protocol=https][ext=mp4]` / `[protocol=http][ext=mp4]` | Mejor archivo **único** (vídeo+audio juntos) mp4 por http(s). | Modo `proxy`. Preferido: sin ffmpeg y con saltos. |
| `best[protocol=https]` / `[protocol=http]` | Igual, sin exigir mp4 (p. ej. webm). | Modo `proxy`. |
| `best` | Mejor archivo único de cualquier protocolo (aquí caen los HLS). | Modo `mux` si es `.m3u8`. |
| `bv*+ba` | Mejor vídeo + mejor audio por separado. | Modo `mux` (ffmpeg une ambos). |
| `best` (final, sin tope) | Último recurso si nada cumple el tope de altura. | Según el formato. |

Todos los tramos, salvo el último, llevan el tope de altura `MAX_ALTURA`.

Para cambiar la política de calidad, este es el único sitio (ver [§7.5](#75-cambiar-la-calidad-o-el-formato)).

### 3.3 Estructuras de datos

**`CACHE`** (diccionario en memoria, protegido por `CACHE_LOCK`):

```python
CACHE[id] = {
    "mode":   "proxy" | "mux",
    "inputs": [ {"url": "https://…", "headers": {"User-Agent": "…", …}, "hls": false}, … ],
    "ts":     1766228000.12      # time.time() al guardarlo
}
```

- `inputs` tiene 1 elemento (archivo directo o HLS) o 2 (vídeo, audio) en ese orden.
- Las entradas caducan a las 3 h (`CACHE_TTL`); `cache_put` purga las caducadas en cada alta.
- Se pierde al reiniciar el servidor: la página recibirá `404 enlace caducado` y habrá que volver a pedir `/resolve`.

### 3.4 Funciones auxiliares

#### `cors(resp)` — `@app.after_request`
Añade a **todas** las respuestas:
- `Access-Control-Allow-Origin: *` (cualquier origen puede llamar; la protección real es la clave).
- `Access-Control-Allow-Private-Network: true` (Chrome lo exige cuando una página «pública» habla con un servidor de red local/privada).

#### `check()`
Valida `key` y, salvo en `/ping`, que `url` empiece por `http://` o `https://`. Devuelve `None` si todo está bien, o una tupla `(json, código)` lista para devolver:

| Caso | Respuesta |
|---|---|
| Clave distinta | `403 {"error": "clave incorrecta"}` |
| `url` vacía o con otro esquema (`ftp://`, `file://`…) | `400 {"error": "URL no válida"}` |

Patrón de uso en los endpoints:
```python
bad = check()
if bad:
    return bad
```
`/stream` **no** usa `check()` (no recibe `url`), comprueba la clave a mano.

#### `limpio(e)`
Convierte una excepción en texto legible: quita los códigos de color ANSI que mete yt-dlp (`\x1b[0;31m`…) y recorta a 300 caracteres. Úsala siempre que devuelvas errores de yt-dlp al cliente.

#### `cache_put(entry)`
Purga entradas caducadas, genera un id aleatorio (`secrets.token_urlsafe(9)`, ~72 bits, no adivinable), guarda `entry + ts` y devuelve el id.

### 3.5 Endpoints

#### `GET /ping?key=…`
Comprueba clave y estado. Respuesta:
```json
{"ok": true, "yt_dlp": "2026.12.12", "ffmpeg": true, "hls_extension_picky": false}
```
`hls_extension_picky` indica si tu ffmpeg conoce la opción `-extension_picky` (ver §3.8). `ffmpeg` es `true` si `shutil.which("ffmpeg")` lo encuentra. La página lo usa en «Probar conexión».

#### `GET /download?url=…&key=…`
Sin cambios funcionales. Descarga a un directorio temporal con yt-dlp (`format: best[ext=mp4]/best`, `noplaylist`, `restrictfilenames`) y devuelve el archivo como adjunto (`send_file(..., as_attachment=True)`). El directorio temporal se borra al terminar la respuesta (`call_on_close`) o si falla.
Errores: `502 {"error": …}` (sitio no soportado, privado, etc.) o `502 no se generó ningún archivo`.

> Nota: usa `best[ext=mp4]/best` (un solo archivo) para no depender de ffmpeg. Descarga **toda** la pieza en el servidor antes de enviarla, por eso tarda.

#### `GET /resolve?url=…&key=…`
Pregunta a yt-dlp cómo reproducir un enlace. **No descarga nada.**

Pasos internos:
1. `check()`.
2. `yt_dlp.YoutubeDL({... "format": FORMATO_REPRODUCCION, "noplaylist": True, "playlist_items": "1"})` y `extract_info(url, download=False)`.
3. Si el resultado es una lista (`_type == "playlist"`), se toma el primer elemento.
4. `elegir_fuente(info)` decide el modo y las entradas.
5. Si el modo es `mux` y no hay ffmpeg → `501`.
6. `cache_put(...)` y respuesta.

Respuesta correcta (`200`):

| Campo | Tipo | Significado |
|---|---|---|
| `ok` | bool | Siempre `true`. |
| `mode` | `"proxy"` \| `"mux"` | Cómo se servirá. |
| `stream` | string | Ruta relativa `/stream?id=…`. **La página debe añadir `&key=…` y anteponer la dirección del servidor.** |
| `title` | string | Título del vídeo (`""` si no hay). |
| `duration` | number \| null | Segundos, si el sitio lo indica. |
| `height` | number \| null | Altura (px) del formato elegido, si se conoce. |
| `vertical` | bool | `true` si `height > width`. |

Errores: `403` clave, `400` URL, `501` falta ffmpeg, `502` error de yt-dlp (texto en `error`).

#### `GET /stream?id=…&key=…[&t=segundos]`
Entrega el vídeo. Se pide desde `<video src=…>`, por eso la clave va en la URL (un `<video>` no puede enviar cabeceras personalizadas).

- `404 {"error": "enlace caducado, vuelve a pedirlo"}` si el `id` no existe o caducó.
- `t` solo lo usa el modo `mux` (punto de inicio en segundos).
- Despacha a `stream_proxy` o `stream_mux` según `entry["mode"]`.

### 3.6 `elegir_fuente(info)` — la decisión proxy / mux

Entrada: el diccionario `info` de yt-dlp. Salida: `(modo, [entradas])`.

```text
¿info["requested_formats"] existe?      (yt-dlp eligió vídeo y audio separados)
 └─ sí → "mux", 2 entradas (se ordena: la que tiene vcodec ≠ "none" va primero)
¿info["url"] existe?                     (si no: ValueError)
 ├─ protocolo empieza por "m3u8" o la ruta acaba en ".m3u8" → "mux", 1 entrada (HLS)
 ├─ protocolo "http" o "https"                               → "proxy", 1 entrada
 └─ cualquier otro (p. ej. http_dash_segments, rtmp)         → ValueError("protocolo no soportado: …")
```

Las cabeceras de cada entrada salen de `format["http_headers"]` (si existe) o, si no, de `info["http_headers"]`. Son las que yt-dlp usaría él mismo (User-Agent, Referer, cookies…), y por eso funciona con sitios que bloquean peticiones «sin contexto».

> Los errores `ValueError` los captura `resolve()` y se devuelven como `502` con el mensaje.

### 3.7 `stream_proxy(src)` — modo proxy

Reenvía un archivo HTTP **tal cual**, con soporte de `Range` (saltos en la barra de progreso).

1. Copia las cabeceras de yt-dlp, **elimina** `Accept-Encoding` y fija `Accept-Encoding: identity` (evita gzip; así `Content-Length` y los rangos coinciden con lo que recibe el navegador).
2. Si el navegador envió `Range`, se reenvía.
3. `requests.get(url, headers=…, stream=True, timeout=(10, 30))` (10 s para conectar, 30 s sin recibir datos).
4. Copia solo estas cabeceras de la respuesta: `Content-Type`, `Content-Length`, `Content-Range`, `Accept-Ranges`.
5. Devuelve `Response(stream_with_context(generador), status=r.status_code, …)`. El **código de estado se propaga** (200, 206, 403, 404…).
6. El generador cierra `r` en un `finally`, también si el navegador corta la conexión.

Si el origen no responde → `502 {"error": "el origen no responde: …"}`.

### 3.8 `stream_mux(entradas)` — modo ffmpeg

Lanza ffmpeg, que lee el origen y escribe un **MP4 fragmentado** por la salida estándar; Flask lo reenvía al navegador a medida que llega. **No recodifica** (`-c copy`), así que consume poca CPU.

Orden de construcción de la orden (importante: las opciones de entrada van **antes** de su `-i`):

```text
ffmpeg -hide_banner -loglevel error -nostdin
  [por cada entrada:]  [-ss T]  [-extension_picky 0 (HLS)]  [-headers "K: V\r\n…"]  -i URL
  [si 2 entradas:]     -map 0:v:0 -map 1:a:0
  [si 1 entrada:]      -bsf:a aac_adtstoasc
  -c copy
  -movflags frag_keyframe+empty_moov+default_base_moof
  -f mp4  pipe:1
```

| Elemento | Por qué |
|---|---|
| `-nostdin` | Evita que ffmpeg lea la entrada estándar y se bloquee o consuma teclas. |
| `-ss T` (antes de cada `-i`) | Salta al punto `T` (parámetro `t` de `/stream`). Con `-c copy` solo puede empezar en un **fotograma clave** (en HLS, en la práctica en el inicio de un segmento), así que es aproximado. |
| `-headers` | Cabeceras HTTP de yt-dlp. Cada línea debe terminar en `\r\n`. Solo aplica a entradas http(s). |
| `-map 0:v:0 -map 1:a:0` | Con vídeo y audio separados: vídeo de la entrada 0, audio de la 1. |
| `-extension_picky 0` (solo en entradas HLS y solo si tu ffmpeg la conoce) | Las ffmpeg recientes rechazan por seguridad los segmentos HLS cuyas URLs tienen una extensión «rara» (`.tar`, `.html`…), con el error `is not in allowed_segment_extensions`. Rumble sirve así sus segmentos (`…/4lCmB.jaa.tar?r_file=media-0.ts`). `ffmpeg_admite_extension_picky()` comprueba una vez (`ffmpeg -h demuxer=hls`) si la opción existe, porque en versiones anteriores pasarla es un error. |
| `-bsf:a aac_adtstoasc` | **Imprescindible con HLS**: el audio AAC de los `.ts` está en formato ADTS y no cabe tal cual en un MP4 (sin esto el vídeo se corta a los ~0,3 s con «Malformed AAC bitstream»). Solo se añade con 1 entrada. Si el audio de un HLS no fuera AAC, este filtro fallaría. |
| `-c copy` | Copia las pistas sin recodificar. |
| `-movflags frag_keyframe+empty_moov+default_base_moof` | Produce un MP4 «en streaming» (cabecera vacía y fragmentos), que se puede emitir sin conocer el final ni poder retroceder en el archivo. |
| `-f mp4 pipe:1` | Formato de salida y destino: stdout. |

Consecuencias del streaming fragmentado:
- La respuesta **no tiene `Content-Length`** ni `Accept-Ranges`: el navegador no puede saltar con la barra y la duración puede mostrarse como desconocida.
- `Cache-Control: no-store`.
- **Diagnóstico de fallos**: el servidor espera al primer trozo de datos de ffmpeg. Si ffmpeg falla antes de emitir nada (403/404 del origen, playlist ilegible, filtro AAC…), responde `502 {"error": "ffmpeg falló: <últimas líneas>"}` y lo imprime en la consola con el prefijo `[ffmpeg]`. Si falla a mitad del vídeo, solo queda el rastro `[ffmpeg]` en la consola.
- Se elimina la cabecera `Accept-Encoding` antes de pasársela a ffmpeg: ffmpeg no descomprime gzip y una respuesta comprimida del origen rompería la lectura de la playlist.
- El generador lee con `proc.stdout.read1(65536)` (devuelve lo disponible sin esperar a llenar el búfer) y, en `finally`, hace `proc.kill()` + `proc.wait()`: si el navegador cierra la conexión, **ffmpeg se detiene** (sin procesos huérfanos).

> Códecs: al no recodificar, el navegador debe soportar los códecs originales (H.264/AAC siempre; VP9/AV1/Opus según navegador; HEVC normalmente no). Ver [§7.4](#74-añadir-modo-con-recodificación-ffmpeg-libx264).

### 3.9 Códigos de estado resumidos

| Código | Dónde | Causa |
|---|---|---|
| 400 | `/resolve`, `/download` | `url` ausente o no http(s). |
| 403 | todos | Clave incorrecta. |
| 404 | `/stream` | `id` desconocido o caducado. |
| 501 | `/resolve`, `/stream` | Hace falta ffmpeg y no está instalado. |
| 502 | `/resolve`, `/download`, `/stream` (proxy) | yt-dlp falló / protocolo no soportado / el origen no responde. |

### 3.10 Concurrencia

`app.run(..., threaded=True)`: cada petición va en su hilo, necesario porque `/stream` mantiene la conexión abierta mucho tiempo. El único estado compartido es `CACHE`, protegido con `CACHE_LOCK`. Para uso serio, sustituye el servidor de desarrollo de Flask por uno de producción (waitress en Windows, gunicorn en Linux).

---

## 4. Reproductor (`index.html` + `js/`)

### 4.1 Estructura de módulos

```
index.html              marcado (sin CSS ni JS en línea)
css/styles.css          variables CSS (--bg, --card, --line, --txt, --mut, --acc) y estilos
js/
  main.js               punto de entrada: conecta hooks, eventos de la interfaz, ajustes guardados
  dom.js                referencias a elementos ($, v, ytBox, emb, statusEl, …)
  state.js              estado compartido: objeto `state`
  hooks.js              next / skip / fail (rompe dependencias circulares)
  util.js               store, recall, shuffle, loadScript, niceErr
  ui.js                 log, say, updCount, layout, initErrorLogging
  sources.js            classify, build (fetchList interna)
  odysee.js             odyVideo, odyChannel (API pública de LBRY)
  navigation.js         next, prev, skipOnError (pickNext interna)
  playback.js           play(item): despachador por tipo
  fallback.js           pageOf, tryServer, playViaServer, fail  (plan B)
  server-api.js         srvBase, ping, resolveVideo, streamUrl, downloadUrl, diagStream
  players/
    native.js           <video> + hls.js: attach, nativePlayer, initNative
    youtube.js          youtubePlayer (IFrame API, listas)
    dailymotion.js      dailymotionPlayer (SDK; si falla, iframe) y stopDM
    embed.js            embedPlayer (Doodstream, Pornhub, Twitch, Odysee de reserva)
```

**Dónde está ahora cada función** (nombre en el antiguo archivo único → módulo):

| Antes (dentro de la IIFE) | Ahora |
|---|---|
| `store`, `recall`, `shuffle`, `loadScript`, `niceErr` | `util.js` |
| `log`, `say`, `updCount`, `layout`, listeners `error`/`unhandledrejection` | `ui.js` |
| `classify`, `fetchList`, `build` | `sources.js` |
| `lbry`, `claimToItem`, `odyVideo`, `odyChannel` | `odysee.js` |
| `pickNext`, `next`, `prev`, `skipOnError` | `navigation.js` |
| `play` | `playback.js` (cada rama por tipo pasa al `play` del reproductor correspondiente) |
| `attach`, listeners del `<video>` | `players/native.js` |
| `embedSrc` y la rama `embed` de `play` | `players/embed.js` |
| `dmAPI`, `dmInfo`, `stopDM`, `playDM` | `players/dailymotion.js` |
| `ytAPI`, `playYT`, `ytState`, `ytErr`, `stopYT` | `players/youtube.js` |
| `pageOf`, `tryServer`, `playViaServer` | `fallback.js` |
| `diagStream`, `srvBase`, y las llamadas `fetch` a `/ping`, `/resolve`, `/download` | `server-api.js` |
| `start`, botones, atajos, ajustes guardados, «Descargas» | `main.js` |

**Convenciones de la modularización**

- **Estado compartido en `state`** (`pool`, `bag`, `hist`, `pos`, `cur`, `errs`, `locals`): un módulo ES no puede reasignar una variable importada, por eso se muta `state.cur = …`, `state.pool = …`. En el código antiguo `cur`, `pool`, etc. eran variables sueltas (§4.3 describe su significado, que no cambia).
- **`hooks`** (`next`, `skip`, `fail`): los reproductores necesitan «pasar al siguiente» y «fallo → plan B o saltar», pero importar `navigation.js`/`fallback.js` crearía ciclos (`fallback` importa los reproductores). `main.js` asigna las funciones reales a `hooks` al arrancar.
- **Interfaz de reproductor**: cada reproductor exporta `{ play(item), stop() }`. `playback.js` apaga todos los demás y llama al elegido. El tipo `srv` no tiene reproductor propio: llama a `playViaServer`.
- **`fail(item, mensaje, retardo, sinServidor)`** (en `fallback.js`) centraliza el patrón que antes estaba repetido en tres sitios: intentar el plan B (`tryServer`) y, si no toma el relevo, mostrar el mensaje y `setTimeout(skipOnError, retardo)`. Las listas de YouTube pasan `sinServidor = true` (el plan B solo se probaba con vídeos sueltos).
- **Grafo de dependencias (sin ciclos):** `util`, `dom`, `state`, `hooks` (hojas) ← `ui` ← `odysee` ← `sources`; `server-api` ← `players/*` ← `fallback` ← `playback` ← `navigation` ← `main`.

### 4.2 Marcado: elementos y sus `id`

| `id` | Elemento | Función |
|---|---|---|
| `stage` | `div` 16:9 | Contenedor; la clase `vert` lo pasa a 9:16 (reels). |
| `v` | `<video controls>` | Reproductor nativo (enlaces directos, HLS vía hls.js, plan B). |
| `yt` / `ytp` | `div` | Contenedor y destino de la YouTube IFrame API. |
| `dm` | `div` | Contenedor del SDK de Dailymotion. |
| `emb` | `<iframe>` | Reproductores embebidos (Doodstream, Pornhub, Twitch, Odysee de reserva, Dailymotion sin SDK). |
| `idle` / `startBtn` / `idleHint` | | Pantalla inicial con el botón «Reproducir uno al azar». |
| `title`, `status` | `div` | Título del vídeo y mensajes (clase `err` = rojo). |
| `openLnk` | `<a>` | «Abrir en su web»: aparece en embebidos y Dailymotion. |
| `prevBtn`, `nextBtn` | botones | Anterior / Aleatorio. |
| `dlBtn` (⬇) | botón | Descargar vídeo actual con el servidor. |
| `srvPlayBtn` (🛠) | botón | Reproducir vídeo actual a través del servidor (plan B manual). |
| `auto` | checkbox | Pasar al siguiente al terminar. |
| `rnd` | checkbox | Empezar en punto aleatorio. |
| `viaSrv` | checkbox | Plan B automático cuando un vídeo falla. |
| `fmt` | select | Formato del escenario: `auto`, `h` (horizontal), `v` (vertical). |
| `dlBox`, `srvUrl`, `srvKey`, `srvSave`, `srvTest` | panel | Configuración del servidor. |
| `dmCfg`, `dmPid` | panel | ID de reproductor de Dailymotion (opcional). |
| `logBox`, `log` | panel | Registro de diagnóstico (textarea). |
| `srcBox`, `sources`, `count`, `loadBtn`, `files` | panel | Fuentes (una por línea), contador, cargar, añadir archivos locales. |

Solo **uno** de `v`, `yt`, `dm`, `emb` debe estar visible a la vez. `play()` y `playViaServer()` se encargan de ocultar los demás (ver [§4.8](#48-reproducción-play)).

### 4.3 Estado global (objeto `state` y variables de módulo)

| Variable | Tipo | Descripción |
|---|---|---|
| `pool` | `Item[]` | Todos los elementos reproducibles tras `build()`. |
| `bag` | `Item[]` | «Bolsa» barajada de la que se extrae sin repetición (ver §4.7). |
| `hist` | `Item[]` | Historial (máx. 60) para «Anterior». |
| `pos` | number | Índice actual dentro de `hist`. |
| `cur` | `Item \| null` | Elemento en reproducción. **Todas las operaciones asíncronas comprueban `cur!==item`** para descartar resultados obsoletos. |
| `errs` | number | Errores consecutivos (se pone a 0 al reproducir con éxito). |
| `locals` | `Item[]` | Archivos locales añadidos (URLs `blob:`). |
| `hls` | `Hls \| null` | Instancia de hls.js activa. *Variable privada de `players/native.js`.* |
| `dmLib`, `dmLibPid`, `dmPlayer` | | SDK de Dailymotion cargado, su `playerId` y el reproductor activo. *Privadas de `players/dailymotion.js`.* |
| `yt`, `ytReady`, `pendingList`, `needSeek` | | Reproductor de YouTube, promesa de carga, lista pendiente de expandir, «saltar a punto aleatorio al empezar». *Privadas de `players/youtube.js`.* |

> `pool`, `bag`, `hist`, `pos`, `cur`, `errs` y `locals` son ahora propiedades de `state` (`state.cur`, …); el resto son variables privadas de su módulo.

### 4.4 El objeto `Item`

Cada fuente interpretada se convierte en un objeto con `type`. Campos por tipo:

| `type` | Campos propios | Se reproduce con |
|---|---|---|
| `video` | `url`, `title`, `alts?` (URLs alternativas) | `<video>` (+ hls.js si es `.m3u8` y el navegador no lo soporta). |
| `yt` | `id`, `title`, `vertical?` | YouTube IFrame API. |
| `ytlist` | `list`, `title` | Se **expande** a varios `yt` en el primer `cuePlaylist` (ver `ytState`). |
| `dm` | `id`, `page`, `title` | SDK de Dailymotion; si falla, iframe. |
| `embed` | `src` **o** `twitch`, `page`, `title`, `why?` | `<iframe id="emb">`. |
| `srv` | `page`, `title` | **Plan B** desde el principio (`playViaServer`). Se crea con el prefijo `srv:`, con enlaces de Rumble o con URLs de página `.html/.php/.asp`. **Requiere servidor configurado.** |

Tipos **intermedios** (nunca llegan a `pool`): `list` (URL de `.txt/.json/.m3u` con más URLs), `odychannel` (canal completo de Odysee), `odyvideo` (vídeo suelto de Odysee, que se resuelve a `video` o a `embed`).

Campos que se añaden **en ejecución** (no los pongas tú en las fuentes):

| Campo | Quién lo pone | Para qué |
|---|---|---|
| `vertical` | `loadedmetadata`, `playDM`, `playViaServer`, `classify` (Shorts) | Activar el formato 9:16. |
| `_alts` | `play()` (copia de `alts`) / `playViaServer` (`[]`) | URLs alternativas que se prueban antes de dar error. |
| `srvTried` | `play()` (a `false`), `playViaServer` (a `true`) | Evita bucles: el plan B solo se intenta **una vez por reproducción**. |
| `page` | `playViaServer` | Recuerda el enlace web original (lo usa ⬇ y 🛠). |

### 4.5 Utilidades (líneas 110-125)

| Función | Qué hace |
|---|---|
| `$(sel)` | `document.querySelector`. |
| `store(k,v)` / `recall(k)` | `localStorage` con `try/catch` (puede lanzar en modo privado o desde `file://`). |
| `shuffle(a)` | Fisher-Yates **in situ**. |
| `log(m)` | Añade una línea con hora al textarea `#log`. |
| `say(t, err)` | Escribe en `#status`; `err=true` lo pone en rojo. |
| `updCount()` | Actualiza «· N elementos». |
| `loadScript(src)` | Inserta un `<script>` y devuelve una promesa (rechaza con `Error('script')`). |
| `niceErr(e)` | Traduce `Failed to fetch` a «bloqueado por CORS o sin conexión». |

Los listeners globales de `error` y `unhandledrejection` vuelcan cualquier fallo al registro.

### 4.6 Interpretar fuentes

#### `classify(line)` → `Item | null`
Recibe **una línea** (ya recortada y sin comentarios) y devuelve un `Item`, o `null` si no la entiende. Orden de evaluación:

1. **Prefijo `srv:`** → `{type:'srv', page, title: hostname}` (solo http/https).
2. Se parsea con `new URL()`; si no es http/https → `null`.
3. Por **hostname** (sin `www.`, `m.`, `music.`):
   - `rumble.com` (rutas `/v…-título.html` o `/embed/v…`) → `srv` (siempre por el servidor: el ID de la página no es el del reproductor incrustado, solo yt-dlp sabe pasar de uno a otro). Otras rutas (canales) → `null`.
   - `youtube.com` / `youtu.be` → lista (`?list=`) → `ytlist`; si no, extrae `id` de `?v=`, `/shorts/`, `/embed/`, `/live/` o `youtu.be/ID` → `yt` (los Shorts llevan `vertical:true`).
   - `dailymotion.com`, `dai.ly`, `geo.dailymotion.com`, `cdndirector.dailymotion.com` → extrae el id → `dm`.
   - `dood*`, `d0o0d`, `d000d`, `ds2play`, `doods` → `/d/ID` o `/e/ID` → `embed` con `src` `…/e/ID`.
   - `pornhub.*` → `viewkey` → `embed` con `https://www.pornhub.com/embed/KEY`.
   - `twitch.tv`, `clips.twitch.tv` → canal, vídeo (`videos/ID`) o clip → `embed` con campo `twitch` (la URL final se construye en `embedSrc`).
   - `odysee.com`, `lbry.tv` → canal (`/@Canal:x`) → `odychannel`; vídeo → `odyvideo`.
4. Ruta acabada en `.txt`, `.json` o `.m3u` → `{type:'list'}`.
5. Ruta acabada en `.html`, `.htm`, `.php` o `.asp(x)` → `srv` (una página web no es un archivo de vídeo: solo el servidor puede extraer el vídeo).
6. Cualquier otra → `{type:'video', url, title: último tramo de la ruta}` (se confía en que el navegador pueda reproducirlo).

#### `fetchList(url)`
Descarga una lista remota con `fetch` (el servidor debe permitir CORS). `.json` → array de strings u objetos con `url`/`src` (o `{videos:[…]}` / `{items:[…]}`); otros → una URL por línea.

#### `build()`
Recorre el textarea línea a línea y rellena `pool` (más `locals`):

- Ignora líneas vacías y las que empiezan por `#`.
- `list` → descarga y procesa recursivamente **un solo nivel** (profundidad > 0 se rechaza).
- `odychannel` → `odyChannel()` (hasta 6 páginas de 50 vídeos).
- `odyvideo` → `odyVideo()`; si la API falla, usa el reproductor embebido de Odysee como reserva.
- **Deduplicación** con un `Set`, clave `type|(url||id||list||src||twitch||page)`. *Si añades un tipo nuevo sin ninguno de esos campos, todos colisionarán en la misma clave*: añade tu campo identificador a esa expresión (esto ocurrió con `srv` y se resolvió añadiendo `page`).
- Las líneas no entendidas se acumulan en `fails` y se muestra la primera en `#status`.
- Al terminar: `pool = out.concat(locals); bag = []; updCount()`.

### 4.7 Odysee (API pública de LBRY)

- `ODY`: dos hosts de API (`api.na-backend.odysee.com`, `api.lbry.tv`). `lbry(method, params)` prueba cada host con dos `Content-Type` (`application/json` y `text/plain`, este último evita el *preflight* CORS) y **solo reintenta ante fallos de red**, no ante errores de la API.
- `claimToItem(c)`: de un *claim* construye `{type:'video', url, alts, title}`. URL principal: `https://player.odycdn.com/api/v3/streams/free/<nombre>/<claim_id>/<sd_hash[0:6]>.mp4`; alternativa: playlist HLS `v6/streams/<claim_id>/<sd_hash>/master.m3u8`.
- `odyVideo(c)`: `resolve` del enlace `lbry://…` (sigue reposts) → `claimToItem` → además pide `get` y, si devuelve `streaming_url`, la usa como URL principal (la más fiable).
- `odyChannel(channel)`: `claim_search` paginado, ordenado por fecha.

### 4.8 Selección aleatoria y navegación

```text
pickNext():   si la bolsa está vacía → bag = shuffle(copia de pool)
                 (si el último de la bolsa == vídeo actual, se intercambia para no repetir seguido)
              return bag.pop()
next():       it = pickNext(); hist.push(it) (máx. 60); pos = último; play(it)
prev():       si pos>0 → pos--; play(hist[pos]) ; si no → «No hay vídeo anterior.»
skipOnError(): errs++; si errs ≥ min(8, pool.length+1) → «Demasiados errores seguidos» ; si no → next()
```

Garantiza que no se repite ningún vídeo hasta recorrerlos todos. `errs` se reinicia a 0 al recibir `playing` (nativo), `VIDEO_START` (Dailymotion) o estado `1` (YouTube), y al pulsar «Aleatorio» o las flechas.

### 4.9 Reproducción: `play(item)`

Es el **despachador central**. Pasos:

1. `cur = item; item.srvTried = false` (nueva reproducción → el plan B vuelve a estar disponible); oculta `idle`; pone el título; limpia el estado.
2. `stopDM()` (siempre se destruye un posible reproductor de Dailymotion).
3. **Formato**: `layout(!!item.vertical)`, salvo en `video`/`dm`/`srv` con `vertical` aún desconocido (se mantiene el actual hasta saberlo).
4. Registra `Reproducir [tipo] …`. Para `embed` abre el panel de registro.
5. Quita el `src` del iframe si el elemento no es `embed`.
6. Despacha por tipo:

| Tipo | Acción |
|---|---|
| `video` | `_alts = alts.slice()`; apaga YouTube; oculta `yt` y `emb`; muestra `v`; `attach(url)`. |
| `embed` | Para el `<video>` (`pause`, destruir hls, `removeAttribute('src')`, `load()`, ocultar); muestra `emb` con `embedSrc(item)`. Mensajes especiales para Twitch sin dominio y para Odysee de reserva. |
| `dm` | `playDM(item)`. |
| `srv` | `playViaServer(item, item.page)`. |
| `yt` / `ytlist` (rama final) | muestra `yt`; `playYT(item)`. |

7. Gestiona el enlace «Abrir en su web» (`#openLnk`) para `embed` y `dm`.

> **Importante**: `v.removeAttribute('src'); v.load()` dispara un evento `error` en el `<video>`. Por eso el manejador de `error` empieza con `if(!v.getAttribute('src')&&!hls) return;`. Si tocas esa línea, aparecerán «errores fantasma» al cambiar de tipo.

#### `attach(url)` (vídeo + HLS)
Si la URL es `.m3u8` y el navegador **no** soporta HLS nativo (Chrome/Firefox/Edge de escritorio no; Safari sí) → carga **hls.js** desde jsDelivr y lo engancha al `<video>`. Un error fatal de HLS se convierte en un evento `error` del `<video>` para reutilizar el mismo manejador. En otro caso, `v.src = url; v.play()`.

#### Manejadores del `<video>`
| Evento | Efecto |
|---|---|
| `ended` | Si `auto` está marcado → `next()`. |
| `playing` | `errs = 0`, limpia el mensaje. |
| `loadedmetadata` | Detecta vertical (`videoHeight > videoWidth`) y aplica `layout`; si `rnd` está marcado y la duración es finita y > 30 s, salta a un punto aleatorio (0-80 %). |
| `error` | (1) Si hay `_alts`, prueba la siguiente URL; (2) si no, `tryServer(cur)` (plan B); (3) si tampoco, mensaje y `skipOnError()` tras 1,5 s. |

#### Formato vertical
`layout(vert)` alterna la clase `vert` en `#stage`: activo si el selector `fmt` es `v`, o si es `auto` y el vídeo es vertical. El CSS usa `aspect-ratio: 9/16` y `width: min(100%, calc(78vh*9/16))` para no salirse de la pantalla.

### 4.10 Dailymotion

- `dmAPI()`: carga (una vez por `playerId`) `https://geo.dailymotion.com/libs/player[/<pid>].js` y devuelve el objeto global `dailymotion`. Si hay `dmPid` lo usa (soluciona «Forbidden» del reproductor genérico).
- `dmInfo(id)`: llama a `api.dailymotion.com/video/<id>?fields=title,aspect_ratio,duration` con *timeout* de 5 s (para título, formato vertical y duración).
- `playDM(item)`: obtiene info → crea el reproductor con `createPlayer('dmp', {video, referrerPolicy, params:{startTime}})` → registra eventos `VIDEO_END` (siguiente), `VIDEO_START` (reinicia errores), `PLAYER_ERROR` (**plan B** y, si no, salto).
- Si el SDK no carga, **cae al iframe** `geo.dailymotion.com/player[/pid].html?video=ID&autoplay=1` (sin aviso de fin).
- `stopDM()`: pausa, destruye y oculta.

### 4.11 YouTube

- `ytAPI()`: carga `https://www.youtube.com/iframe_api` una vez y crea `new YT.Player('ytp', …)` con `origin` y `widget_referrer` si la página está en http(s). Devuelve una promesa.
- `playYT(item)`: `loadVideoById(id)` para `yt`; para `ytlist` guarda `pendingList` y hace `cuePlaylist`.
- `ytState(e)`:
  - `0` (terminado) → `next()` si `auto`.
  - `1` (reproduciendo) → reinicia `errs`, actualiza título, y salta a punto aleatorio si `needSeek`.
  - `5` (en cola) con `pendingList` → **expande la lista**: lee `getPlaylist()`, sustituye el `ytlist` en `pool`/`bag` por N elementos `yt`, y empieza por uno.
- `ytErr(e)`: registra el código (el 153 indica que la página se abrió como `file://`), intenta el **plan B** solo para `type==='yt'` y, si no, salta.

### 4.12 Plan B: reproducir con el servidor

```js
pageOf(it)        // enlace web original: it.page || (YouTube → watch?v=ID) || it.url
tryServer(it)     // fallos AUTOMÁTICOS; devuelve true si toma el relevo
playViaServer(item, page, manual)
```

**`tryServer(it)`** solo actúa si se cumplen **todas**: `it` existe, `!it.srvTried`, la casilla `viaSrv` está marcada, hay servidor configurado y el enlace es http(s). Si no, devuelve `false` y el llamador sigue con su comportamiento normal (saltar).

**`playViaServer(item, page, manual)`**:
1. `item.srvTried = true`. Sin servidor configurado → abre el panel y avisa.
2. `fetch(base + '/resolve?url=…&key=…')`. Si falla o no trae `stream` → error con el texto del servidor.
3. Si el usuario ya cambió de vídeo (`cur !== item`) → se descarta.
4. Apaga los demás reproductores (`stopYT`, `ytBox.hidden`, `stopDM`, `emb` oculto y sin `src`).
5. Aplica título, `item.page`, y formato vertical si el servidor lo indica.
6. Construye `url = base + d.stream + '&key=' + key`. En **modo `mux`**, con `rnd` marcado y duración > 30 s, añade `&t=<segundos>` (el servidor hace el salto, porque el flujo no admite `currentTime`).
7. `item._alts = []; v.hidden = false; attach(url)`. A partir de aquí rigen los manejadores normales del `<video>`.
8. **Diagnóstico**: la URL del flujo se guarda en `item._srvUrl`. Si el `<video>` da error en el plan B, el manejador de `error` llama a `diagStream(url)`, que vuelve a pedir `/stream` y escribe en el Registro el estado HTTP y el motivo (`ffmpeg falló: …`), o bien indica que el servidor sí entrega vídeo y que el problema es probablemente un códec no soportado. Se hace una sola vez por reproducción (`item._diag`).
9. Errores: si `manual` (botón 🛠) solo se muestra el mensaje y **no** se salta; si es automático, mensaje y `skipOnError()` tras 2 s.

**Puntos de enganche automáticos** (casilla `viaSrv`):

| Dónde | Condición |
|---|---|
| `v` evento `error` | Tras agotar `_alts`. |
| `ytErr` | Solo `cur.type === 'yt'`. |
| Dailymotion `PLAYER_ERROR` | Siempre que el item sea el actual. |

Los iframes (`embed`) **no emiten errores accesibles**; para ellos solo existe el botón 🛠 o el prefijo `srv:`.

### 4.13 Interfaz y atajos

- `start()` (botones «Reproducir uno al azar» y «Cargar y reproducir»): guarda las fuentes, `build()`, y si hay elementos cierra el panel de fuentes y `next()`.
- Botón «Aleatorio»: `next()` o `start()` si aún no hay `pool`.
- Archivos locales: `URL.createObjectURL(file)` → `video` con URL `blob:` (el plan B los ignora: `pageOf` no empieza por http).
- **Teclado** (fuera de inputs/textarea): `→` siguiente, `←` anterior.

### 4.14 Servidor desde la página

- `srvBase()`: valor de `#srvUrl` sin barras finales.
- **Guardar**: persiste dirección y clave.
- **Probar conexión**: `GET /ping`. Muestra versión de yt-dlp y si hay ffmpeg; avisa de que sin ffmpeg no funcionarán HLS ni vídeo+audio separados.
- **⬇**: construye `base/download?url=…&key=…` y dispara un `<a>` temporal. Sin servidor, abre el panel.
- **🛠**: `playViaServer(cur, pageOf(cur), true)`.

---

## 5. Flujos completos paso a paso

### 5.1 Reproducción normal de un enlace directo
```mermaid
sequenceDiagram
  participant U as Usuario
  participant P as index.html
  participant V as Elemento video
  U->>P: Cargar y reproducir
  P->>P: build() → classify() → pool
  P->>P: next() → play(item video)
  P->>V: attach(url) → v.src + play()
  V-->>P: loadedmetadata (vertical? salto aleatorio?)
  V-->>P: playing (errs=0) … ended
  P->>P: auto → next()
```

### 5.2 Fallo y plan B automático (enlace directo con Referer bloqueado)
```mermaid
sequenceDiagram
  participant V as Elemento video
  participant P as index.html
  participant S as server.py
  participant O as Origen
  V-->>P: error (403 del origen)
  P->>P: ¿_alts? no → tryServer(cur)
  P->>S: GET /resolve?url=&key=
  S->>O: yt-dlp extract_info
  S-->>P: {mode:"proxy", stream:"/stream?id=…"}
  P->>V: attach(base + stream + &key=)
  V->>S: GET /stream (Range: bytes=0-)
  S->>O: GET con cabeceras de yt-dlp
  O-->>S: 206 + datos
  S-->>V: 206 + datos
```

### 5.3 Plan B en modo `mux` (HLS)
```text
V → GET /stream?id=…&t=N     (sin Range útil)
S → lanza ffmpeg -ss N -headers … -i playlist.m3u8 -bsf:a aac_adtstoasc -c copy -movflags … pipe:1
ffmpeg → stdout → Flask → V     (MP4 fragmentado, sin Content-Length)
V cierra → finally: proc.kill()
```

### 5.4 Reglas para no entrar en bucles
- `srvTried` impide un segundo intento de plan B en la misma reproducción.
- `errs` + `skipOnError` limitan los saltos seguidos (máx. 8 o `pool.length+1`).
- `cur!==item` en cada continuación asíncrona evita que un resultado tardío pise al vídeo actual.

---

## 6. Almacenamiento local y ajustes

`localStorage` del navegador (por origen):

| Clave | Contenido | Se escribe en |
|---|---|---|
| `va_sources` | Texto del cuadro de fuentes. | `start()` |
| `va_auto` | `'1'`/`'0'` paso automático. | cambio de `auto` |
| `va_rnd` | `'1'`/`'0'` punto aleatorio. | cambio de `rnd` |
| `va_viasrv` | `'1'`/`'0'` plan B automático (por defecto activo). | cambio de `viaSrv` |
| `va_fmt` | `auto` / `h` / `v`. | cambio de `fmt` |
| `va_dmpid` | ID de reproductor de Dailymotion. | cambio de `dmPid` |
| `va_srv` | Dirección del servidor. | «Guardar» |
| `va_srvkey` | Clave del servidor (**en claro**). | «Guardar» |

Todo se restaura al cargar (líneas 638-645). Para «resetear» la página, borra el almacenamiento del sitio desde las herramientas del navegador.

---

## 7. Cómo ampliar el proyecto (recetas)

### 7.1 Añadir una plataforma nueva al cliente

Ejemplo: Vimeo con iframe.

1. **`classify()`** (en `js/sources.js`): añade un `if` por hostname que devuelva un item, p. ej.
   ```js
   if(h==='vimeo.com'){
     const m=u.pathname.match(/^\/(\d+)/);
     return m?{type:'embed',src:'https://player.vimeo.com/video/'+m[1]+'?autoplay=1',page:line,title:'Vimeo '+m[1]}:null;
   }
   ```
   Si encaja en `embed`, **ya funciona**: `play()` sabe pintarlo y ⬇/🛠 usarán `page`.
2. Comprueba que la clave de deduplicación de `build()` incluye un campo identificador de tu item (`src` en el ejemplo, ya incluido).
3. Actualiza el texto de ayuda de «Fuentes» si procede.

### 7.2 Añadir un tipo de reproductor completamente nuevo

1. Define un `type` nuevo en `classify()` con sus campos.
2. Crea `js/players/miplayer.js` que exporte `{ play(item), stop() }` (copia `embed.js` como plantilla). `stop()` debe dejar el reproductor parado y su contenedor oculto.
3. Regístralo en `BY_TYPE` y en `ALL` de `js/playback.js` (`BY_TYPE = { …, mitipo: miPlayer }`). `playback.js` ya apaga todos los demás antes de llamar a tu `play`.
4. Conecta los eventos: fin → `if (auto.checked) hooks.next()`; reproducción → `state.errs = 0`; error → `hooks.fail(item, 'mensaje. Saltando…')` (intenta el plan B y, si no, salta).
5. Si el formato puede ser vertical, rellena `item.vertical` y llama a `layout()`.
6. Incluye siempre la comprobación `if (state.cur !== item) return;` tras cada `await`.
7. Si el tipo debe poder reproducirse por plan B, asegúrate de que `pageOf(item)` devuelva un enlace web (usa `page`).

### 7.3 Añadir un endpoint al servidor

```python
@app.get("/miendpoint")
def miendpoint():
    bad = check()          # valida clave y url (o escribe tu propia validación)
    if bad:
        return bad
    ...
    return jsonify(ok=True, ...)
```
- Devuelve errores con `jsonify(error=limpio(e)), 502`.
- La cabecera CORS se añade sola (`after_request`).
- Si el endpoint no recibe `url`, comprueba solo la clave (como `/stream`).
- Si lo llamas desde `<video>`/`<img>`/`<a>`, la clave irá en la URL.

### 7.4 Añadir modo con recodificación (ffmpeg `libx264`)

Para vídeos cuyo códec el navegador no soporta (HEVC, etc.) —lo más parecido a lo que haría mpv—:

**Servidor** (`stream_mux`): acepta `tx=1` y cambia el bloque de salida.
```python
transcodificar = request.args.get("tx") == "1"
...
if transcodificar:
    cmd += ["-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-b:a", "160k"]
else:
    cmd += ["-c", "copy"]          # y el -bsf:a aac_adtstoasc solo si copias el audio
```
Detalles a tener en cuenta:
- Con recodificación **no** hace falta `-bsf:a aac_adtstoasc` (el audio se vuelve a codificar).
- Hay que permitir `mux` también cuando el modo era `proxy` (p. ej. un mp4 HEVC): `stream()` debería poder enviar `inputs` de `proxy` a `stream_mux` si llega `tx=1`.
- Consume CPU del servidor. `-preset veryfast` es un compromiso razonable; `ultrafast` baja la carga y empeora la calidad por bit.

**Cliente** (`playViaServer`): reintenta con `&tx=1` cuando el `<video>` dé `error.code === 4` (formato no soportado) estando ya en plan B.

### 7.5 Cambiar la calidad o el formato

Edita `FORMATO_REPRODUCCION` en `server.py`. Ejemplos (sintaxis de selección de formatos de yt-dlp):
- Limitar altura: `"best[height<=720][protocol=https]/best[height<=720]/best"`.
- Priorizar la máxima calidad aunque requiera ffmpeg: `"bv*+ba/best"` (siempre modo `mux`, sin saltos).
- Para depurar qué formatos ofrece un sitio: `yt-dlp -F "URL"` en una terminal.

### 7.6 Pasar cookies o ajustes de yt-dlp

En `resolve()` (y `download()` si quieres), amplía el diccionario `opts`:
```python
opts["cookiefile"] = "cookies.txt"                 # archivo en formato Netscape
# o bien
opts["cookiesfrombrowser"] = ("firefox",)          # lee las cookies del navegador del servidor
opts["proxy"] = "http://usuario:clave@host:puerto"  # salir por un proxy
opts["http_headers"] = {"Referer": "https://sitio.com/"}
```
Si el origen valida cookies, estas viajan en `info["http_headers"]["Cookie"]` y `stream_proxy`/`stream_mux` ya las reenvían.

### 7.7 Hacer persistente la caché

`CACHE` vive en memoria. Opciones: guardarla en SQLite/JSON al hacer `cache_put`, o **evitar la caché** devolviendo en `/resolve` un token firmado (HMAC con `KEY`) que contenga la URL y las cabeceras, y decodificarlo en `/stream`. Cuidado: las URLs firmadas de los sitios caducan igualmente.

### 7.8 Cambiar el sistema de autenticación

Hoy: `?key=` en la URL. Mejoras posibles:
- Cabecera `Authorization` para `/resolve` y `/ping` (requeriría `fetch` con cabeceras → *preflight* CORS: habría que manejar `OPTIONS`).
- Para `/stream` (`<video>`) la clave debe seguir en la URL, o usar un **token de un solo uso/corta duración** devuelto por `/resolve` (más seguro que reutilizar la clave maestra).

---

## 8. Depuración y resolución de problemas

### 8.1 Dónde mirar

| Qué | Dónde |
|---|---|
| Qué intenta hacer la página, errores del reproductor | Panel **Registro** de la página (se rellena sin abrir la consola). |
| Errores de JS, peticiones fallidas, CORS | Consola y pestaña Red de las herramientas del navegador. |
| Errores de yt-dlp y de ffmpeg | **Consola donde corre `server.py`**. |
| Comparar con lo que hace el navegador de verdad | **HTTP Toolkit** u otra herramienta de captura. |

### 8.2 Comandos útiles

```bash
# ¿qué formatos ve yt-dlp?
yt-dlp -F "URL"
# ¿qué URL y cabeceras elegiría?
yt-dlp -g "URL"          # solo la URL
yt-dlp -j "URL"          # JSON completo (http_headers, protocol, formats…)
# probar el servidor sin la página
curl "http://localhost:8787/resolve?url=URL&key=CLAVE"
curl -H "Range: bytes=0-99" -D - -o NUL "http://localhost:8787/stream?id=ID&key=CLAVE"   # Windows: -o NUL ; Linux: -o /dev/null
# ¿lo reproduce ffmpeg?
ffmpeg -headers "Referer: https://sitio.com/\r\n" -i "URL" -t 5 -f null -
# actualizar yt-dlp (lo primero ante cualquier fallo de un sitio)
pip install -U yt-dlp
```

### 8.3 Cómo usar HTTP Toolkit para depurar un sitio que falla

1. Con el vídeo funcionando en el navegador del sitio original, localiza la petición del **vídeo** (`.mp4`, `.m3u8`, segmentos `.ts`).
2. Anota sus cabeceras: `Referer`, `Origin`, `User-Agent`, `Cookie`, `Range`.
3. Compara con las que usa el servidor (`yt-dlp -j URL` → `http_headers`). Las que falten son candidatas a añadir en `opts["http_headers"]` (§7.6).
4. Mira también si la URL del vídeo contiene una **firma que caduca** (parámetros `expires`, `token`, `sig`): si caduca en segundos, el plan B debe usar la URL recién resuelta (es lo que hace `/resolve`).

### 8.4 Tabla de síntomas

| Síntoma | Causa probable | Qué hacer |
|---|---|---|
| «No se pudo conectar» al probar | Dirección errónea; http/https mezclados; servidor parado; firewall | Probar `/ping` en una pestaña; igualar esquema de página y servidor. |
| «clave incorrecta» | `KEY` del servidor ≠ clave guardada | Reiniciar servidor con `KEY=…` y re-guardar la clave. |
| `ERR_BLOCKED_BY_ADBLOCKER` en consola | Tu bloqueador de anuncios | Irrelevante para el reproductor (ver análisis previo); solo afecta a la web de origen. |
| `Unsupported URL` | yt-dlp no soporta el sitio o hace falta actualizarlo | `pip install -U yt-dlp`; probar `yt-dlp -F URL`. |
| `este vídeo necesita ffmpeg…` (501) | Sin ffmpeg en el `PATH` | Instalarlo y reiniciar el servidor. |
| El vídeo del plan B da `código 4` | (a) ffmpeg falló: el Registro mostrará `motivo: ffmpeg falló: …`; (b) el servidor sí entrega vídeo pero con un códec no soportado (HEVC…) | (a) leer el motivo y la consola del servidor (`[ffmpeg]`); (b) §7.4 (recodificar). |
| `ffmpeg falló: … is not in allowed_segment_extensions` (p. ej. Rumble) | ffmpeg reciente rechaza segmentos HLS con extensión `.tar`/`.html` | Ya se maneja con `-extension_picky 0`. Si tu ffmpeg es antiguo y no tiene esa opción, el problema no debería darse; si es muy nuevo y aun así falla, actualiza el servidor y revisa `/ping` (`hls_extension_picky`). |
| HLS por plan B: se corta a los ~0,3 s | Falta `-bsf:a aac_adtstoasc` | Ya incluido; si modificas `stream_mux`, no lo quites en HLS. |
| En modo `mux` la barra no salta | Es normal (MP4 fragmentado sin longitud) | Usar un formato directo (modo `proxy`) si existe. |
| `404 enlace caducado` | Servidor reiniciado o pasaron >3 h | Volver a pulsar 🛠 / recargar el vídeo. |
| YouTube error 153 | La página abierta como `file://` | Servirla por http(s) (p. ej. `python -m http.server`). |
| Twitch no carga | Exige dominio `parent` | Servir la página desde un host real, no `file://`. |
| Dailymotion «Forbidden» | Reproductor genérico bloqueado | Crear un reproductor en Dailymotion Studio y pegar su ID. |
| YouTube falla por plan B | yt-dlp puede requerir componentes adicionales (p. ej. un runtime de JavaScript) | Consultar la documentación actual de yt-dlp para YouTube; comprobar la consola del servidor. |
| Muchos errores seguidos y se detiene | Límite de `skipOnError` | Revisar las fuentes y el registro. |
| `Reproducir [video] https://…html` y luego `código 4 … Format error` | Se dio una **página web** al `<video>` | Debe ser `[srv]`; ahora `classify` lo detecta. Si usas una versión anterior, antepón `srv:`. |
| `Reproducir [srv]` y no pasa nada más en el registro | No hay servidor configurado en la página (o está parado) | «Descargas» → dirección + clave → Guardar → Probar conexión. El registro ahora lo indica. |
| Rumble elegía un HLS 4K | Selector sin tope de altura | `MAX_ALTURA` (por defecto 1080). |

---

## 9. Seguridad

- **Clave en la URL**: aparece en el historial, en los registros de proxies y en las herramientas de captura. Usa una clave larga y aleatoria, y no la reutilices.
- **Texto plano**: sin https, la clave viaja sin cifrar por la red. Si expones el servidor fuera de tu equipo/red local, ponlo detrás de https (proxy inverso o túnel).
- **El servidor descarga cualquier URL http(s) que reciba** (`/resolve`, `/download`). Con clave correcta, quien la tenga puede hacerle pedir URLs de tu red interna (**SSRF**). Si lo expones, valora bloquear destinos privados (127.0.0.0/8, 10.0.0.0/8, 192.168.0.0/16, 169.254.0.0/16…).
- **CORS abierto (`*`)**: cualquier web puede llamar al servidor si conoce la clave. Restringe `Access-Control-Allow-Origin` al origen de tu página si es posible.
- **Clave en `localStorage`**: la puede leer cualquier script que se ejecute en ese origen. No cargues scripts de terceros en esa página más allá de los ya incluidos (YouTube, Dailymotion, hls.js).
- **Procesos**: ffmpeg se lanza con una **lista de argumentos** (nunca con `shell=True`), de modo que una URL maliciosa no puede inyectar comandos. Mantén esa práctica si modificas `stream_mux`.
- `/stream` solo sirve ids de la caché (generados por yt-dlp), no URLs arbitrarias enviadas por el cliente.
- Servidor de desarrollo de Flask: no es apto para exposición a internet; usa waitress/gunicorn.

---

## 10. Limitaciones conocidas y estado de las pruebas

### 10.1 Qué se probó
En un entorno local, con un servidor de origen propio y vídeos generados con ffmpeg:

- `/ping` con clave correcta e incorrecta.
- `/resolve` y `/stream` en **modo proxy**: respuesta `206` con `Content-Range` correcto para `Range: bytes=100-199`, y descarga completa **idéntica byte a byte** al original.
- Clave ausente → 403; `id` inventado → 404; URL inexistente → 502 con mensaje; esquema `ftp://` → 400.
- **HLS por modo `mux`**: vídeo completo (8,09 s, H.264 + AAC) que decodifica sin errores; salto `t=4` que empieza más tarde (aprox.).
- **Vídeo y audio separados** por `mux`: MP4 válido con ambas pistas.
- Sintaxis de Python (`py_compile`) y del JavaScript de la página (`node --check`).

### 10.2 Qué NO se probó
- Contra plataformas reales (el entorno de pruebas no tenía acceso a internet).
- La interfaz en un navegador real: el flujo completo botón 🛠 → `<video>`, el fallback automático desde YouTube/Dailymotion y los textos de estado están revisados por lectura de código, pero no ejecutados.
- Funcionamiento en Windows (se esperan diferencias solo en la instalación de ffmpeg y la sintaxis de variables de entorno).
- HLS con audio que no sea AAC, DASH (`http_dash_segments`) y streams en directo.

### 10.3 Limitaciones de diseño
- Sin DRM (Netflix, etc.).
- Modo `mux`: sin barra de saltos, salto inicial aproximado (ffmpeg corta en fotogramas clave con `-c copy`), duración desconocida en la barra.
- Sin recodificación: un códec no soportado por el navegador no se reproducirá (§7.4).
- Los embebidos (iframes) no informan de fin ni de error: no hay paso automático ni fallback automático.
- Si el origen exige una cabecera que yt-dlp no conoce, habrá que añadirla (§7.6).
- La caché se pierde al reiniciar.
- Los enlaces con `srv:` y el plan B dependen de que el servidor esté accesible desde el navegador.
- Un `Item` se modifica en el sitio (`page`, `title`, `vertical`…): tras un plan B, el elemento del `pool` conserva esos valores.

---

## 11. Hoja de ruta sugerida

### 11.1 Modularizar la página (hecho)

La página ya está dividida en módulos ES (estructura y convenciones en §4.1). Verificación realizada: se ejecutaron 9 escenarios (enlaces directos y errores, Rumble con y sin servidor, prefijo `srv:`, fallos del servidor, plan B manual, embeds/Twitch/Dailymotion/YouTube sin red, ajustes guardados) contra el `index.html` original y contra la versión modular en jsdom, con `Math.random` y temporizadores deterministas, y se comparó el DOM tras cada paso, el registro y las peticiones `fetch`: resultados idénticos. **No** se pudieron ejercitar con SDK real los flujos de YouTube (listas) y Dailymotion (SDK), porque dependen de scripts externos; se portaron línea a línea.

Posibles pasos siguientes:
- Sustituir `hooks` por eventos (`EventTarget`) o por un `ctx` pasado a cada `play(item, ctx)` con `onEnd/onError/onStart/setVertical`.
- Pruebas unitarias de `classify()` (es una función pura, ya exportada).
- Fase 2 (pendiente): dividir `server.py` en `config.py`, `auth.py` (clave/CORS), `resolver.py` (`elegir_fuente`, caché), `streaming.py` (`stream_proxy`, `stream_mux`) y `app.py` (rutas).

### 11.2 mpv de verdad
Una aplicación de escritorio que reutilice esta misma página y el mismo servidor:
- **Python**: `pywebview` (ventana con la página) + `python-mpv` (libmpv) con mpv dentro de la ventana mediante su identificador de ventana (`wid`).
- **Electron**: la página tal cual + `node-mpv` / un addon de libmpv, o mpv en una ventana hija.
- mpv ya integra yt-dlp (*ytdl hook*), así que ni siquiera necesitaría `/resolve`: bastaría pasarle la URL original y opciones como `--ytdl-format`, `--ytdl-raw-options` y `--http-header-fields`.

### 11.3 Otras mejoras con buena relación esfuerzo/beneficio
- Recodificación opcional (§7.4).
- Botón/selector de calidad en el plan B (pedir al servidor `height` máxima).
- Token de corta duración para `/stream` (§7.8).
- Lista blanca de dominios en `/resolve` para reducir el riesgo SSRF.
- Reintentos automáticos en `/stream` cuando el origen devuelve 403 por URL caducada (volver a resolver).

---

## 12. Glosario

| Término | Significado |
|---|---|
| **yt-dlp** | Herramienta/biblioteca que extrae la URL real de vídeos de cientos de sitios. |
| **mpv** | Reproductor multimedia nativo; integra yt-dlp. |
| **ffmpeg** | Herramienta para leer, convertir y empaquetar audio/vídeo. |
| **HLS / `.m3u8`** | Streaming por segmentos descrito en una lista de reproducción. Chrome/Firefox no lo reproducen de forma nativa (de ahí hls.js). |
| **DASH** | Otro sistema de streaming por segmentos (no soportado por este servidor). |
| **MP4 fragmentado (fMP4)** | MP4 dividido en fragmentos independientes, apto para emitirse mientras se genera. |
| **Fotograma clave (keyframe)** | Fotograma que se puede decodificar por sí solo; los saltos con `-c copy` solo pueden empezar en uno. |
| **Range / 206** | Mecanismo HTTP para pedir un trozo de un archivo; permite saltar en la barra. |
| **CORS** | Regla del navegador que decide si una web puede leer respuestas de otro origen. |
| **SSRF** | Ataque en el que se engaña a un servidor para que haga peticiones a destinos que no debería. |
| **Hotlinking / Referer** | Bloqueo de vídeos si la petición no viene de la web «autorizada» (cabecera `Referer`). |
| **Plan B** | En este proyecto, reproducir un vídeo a través del servidor yt-dlp cuando el método normal falla. |
| **Item** | Objeto interno que representa una fuente reproducible (§4.4). |
| **`mux`** | Modo del servidor en el que ffmpeg une/adapta el origen. |
| **`proxy`** | Modo del servidor que reenvía el archivo tal cual con las cabeceras adecuadas. |
